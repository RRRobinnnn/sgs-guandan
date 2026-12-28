"""The local test controller and the opt-in phone listener are distinct."""
import argparse
import fcntl
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys
from time import monotonic
from threading import Event, RLock, Thread
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from league import Book, Problem, check, excel
import archives

FILES = {"index.html", "style.css", "room.css", "app.js", "manage.css", "manage.js", "insights.js", "room.js", "icons.js", "qrcode.js",
         "logo.svg", "mark.svg", "NOTICE.txt", "cup.png", "medal.png", "fan.png", "deal.png",
         "advisor.js", "advisor.css", "arena.js", "arena.css", "hall.js", "hall.css", "rehearse.js",
         "rehearse.css", "connections.js", "connections.css", "broadcast.js", "broadcast.css"}
FILES.update({"cloud.js","cloud-export.js","cloud.css","live.js","frames.js","tabletop.js","stadium.css","afternoon.jpg","clubroom.jpg","medals.jpg","cutaway.mp4"})
FILES.update({"dolly.js","dolly-0.webp","dolly-1.webp","dolly-2.webp","dolly-3.webp","dolly-4.webp","dolly-5.webp"})
FILES.update({"unified.js", "unified-score.js", "unified.css"})
FILES.update(f"score-{i:02}.webp" for i in range(33))
NETWORKS = tuple(ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16"))


def private(ip):
    try:
        return any(ipaddress.IPv4Address(ip) in net for net in NETWORKS)
    except ValueError:
        return False


def addresses():
    try:
        cfg = subprocess.run(["/sbin/ifconfig", "-a"], capture_output=True, text=True, timeout=4, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    entries = []
    device = ""
    for line in cfg.splitlines():
        if not line.startswith((" ", "\t")):
            device = line.split(":")[0]
        elif re.fullmatch(r"(en|bridge|vlan|bond)\d+", device):
            match = re.match(r"\s*inet\s+(\d+\.\d+\.\d+\.\d+)\s", line)
            if match and private(match[1]):
                entries.append((device, match[1]))
    return [ip for dev, ip in sorted(entries, key=lambda x: (x[1].startswith("169.254."), x[0] != "en0", x))]


class Handler(BaseHTTPRequestHandler):
    server_version = "SGS"
    sys_version = ""

    def setup(self):
        self.request.settimeout(10)
        super().setup()

    def log_message(self, *args):
        pass

    def respond(self, data, status=200, mime=None, dl=None):
        if mime is None:
            mime = "application/json; charset=utf-8"
            data = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        byte_range = None
        if mime == "video/mp4" and self.headers.get("Range"):
            n = len(data)
            match = re.fullmatch(r"bytes=(\d{0,16})-(\d{0,16})", self.headers["Range"])
            a, b = match.groups() if match else ("", "")
            start = int(a) if a else max(0, n - int(b or 0))
            end = min(n - 1, int(b)) if a and b else n - 1
            if start > end:
                byte_range, status, data = f"bytes */{n}", 416, b""
            else:
                byte_range, status, data = f"bytes {start}-{end}/{n}", 206, data[start:end + 1]
        self.send_response(status)
        if mime == "video/mp4":
            self.send_header("Accept-Ranges", "bytes")
        if byte_range:
            self.send_header("Content-Range", byte_range)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' https://sgs-guandan-league.vastolive25.chatgpt.site")
        if dl:
            self.send_header("Content-Disposition", 'attachment; filename="' + dl + '"')
        self.end_headers()
        self.wfile.write(data)

    def route(self):
        home = self.server.local
        hub = self.server.hub
        host = "%s:%d" % self.server.server_address
        check(self.headers.get("Host") == host, "请用积分板提供的地址访问。", 403)
        if not home:
            check(private(self.client_address[0]), "仅限本地网络。", 403)
        url = urlsplit(self.path)
        path = url.path
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        post = self.command == "POST"
        if not post and (path == "/" or path[1:] in FILES):
            file = HERE / "static" / (path[1:] or "index.html")
            mime = {".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".mp4":"video/mp4", ".jpg":"image/jpeg", ".webp":"image/webp", ".css": "text/css", ".html": "text/html"}.get(file.suffix, "text/plain")
            check(file.is_file(),"资源尚未就绪。",404)
            return self.respond(file.read_bytes(), mime=mime if mime.startswith(("image/","video/")) else mime + "; charset=utf-8")
        check(self.headers.get("Origin") in (None, "http://" + host), "请从积分板页面提交。", 403)
        token = self.headers.get("X-SGS-Token", "")
        check(re.fullmatch("[A-Za-z0-9_-]{16,100}", token), "链接无效，请从 Mac 重新打开积分板，或重新扫桌码。", 403)
        is_admin = home and secrets.compare_digest(hub.admin, token)
        book = hub.book
        phone = None if is_admin else token
        if post:
            check(self.headers.get_content_type() == "application/json", "只接受 JSON。")
            n = self.headers.get("Content-Length", "")
            # A JSON file embedded as a string can double in size through escaping.
            limit = 2 * archives.LIMIT + 128 if is_admin and path == "/api/archive/preview" else 200000
            check(n.isdigit() and 1 <= int(n) <= limit, "这次提交内容过长或为空。", 413)
            try:
                body = json.loads(self.rfile.read(int(n)).decode())
            except (ValueError, RecursionError):
                raise Problem("提交格式无效，请重试。")
            check(isinstance(body, dict), "提交格式无效。")
        if path == "/api/read" and not post:
            view = book.view(query.get("term"), phone, query.get("after"))
            if is_admin:
                hub.decorate(view, query.get("term"))
            else:
                hub.seen(self.server, phone)
            return self.respond(view)
        if path == "/api/write" and post:
            tid = book.act(body, phone)
            view = book.view(tid, phone)
            if is_admin:
                hub.decorate(view, tid)
            else:
                hub.seen(self.server, phone)
            return self.respond(view)
        check(is_admin, "本页仅供负责人使用。", 403)
        if path == "/api/archive/export" and post:
            with book.lock:
                content = archives.export_bytes(book.term(body.get("term")))
            return self.respond(content, mime="application/json; charset=utf-8", dl="SGS-term.json")
        if path in ("/api/archive/list", "/api/archive/preview", "/api/archive/recover") and post:
            result = archives.perform(book, path.rsplit("/", 1)[-1], body)
            if path == "/api/archive/recover":
                hub.decorate(result, result["term"]["id"])
            return self.respond(result)
        if path == "/api/invite" and not post:
            secret = book.link(query.get("term"), query.get("desk"))
            return self.respond(dict(key=secret, lan=hub.lan_base(), ips=addresses()))
        if path == "/api/change-code" and post:
            return self.respond(dict(key=book.renew_link(body)))
        if path == "/api/network" and post:
            hub.set_lan(body.get("ip"))
            return self.respond(dict(lan=hub.lan_base()))
        if path == "/api/export" and not post:
            with book.lock:
                term = book.term(query.get("term"))
            return self.respond(excel(term), mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                dl="SGS-Guandan.xlsx")
        raise Problem("没有找到这个页面。", 404)

    def do_GET(self):
        try:
            self.route()
        except Problem as e:
            self.respond(dict(error=str(e)), e.status)
        except (ConnectionError, TimeoutError):
            pass
        except OSError:
            self.respond(dict(error="文件读写失败，请检查 Mac 的磁盘空间和应用目录。"), 500)
        except Exception:
            self.respond(dict(error="这次操作未能完成，请先刷新并核对最新记录。"), 500)

    do_POST = do_GET


class LocalServer(ThreadingHTTPServer):
    request_queue_size = 48
    daemon_threads = True

    def handle_error(self, *_):
        pass


class Hub:
    def __init__(self, directory, port, *, demo=True):
        self.admin = secrets.token_urlsafe(30)
        self.book = Book(directory, demo=demo)
        self.lan = None
        self.pulses = {}
        self.lock = RLock()
        self.local = self.bind("127.0.0.1", port, True) if port is not None else None

    def bind(self, ip, port, local):
        srv = LocalServer((ip, port), Handler)
        srv.hub, srv.local = self, local
        Thread(target=srv.serve_forever, args=(0.15,), daemon=True).start()
        return srv

    def lan_base(self):
        with self.lock:
            return ("http://%s:%s" % self.lan.server_address) if self.lan else ""

    def seen(self, server, secret):
        # Only successful requests to the phone listener count. Never store an IP or device ID.
        with self.lock, self.book.lock:
            if server is None or server is not self.lan:
                return
            try:
                _, mid = self.book.mobile(secret)
            except Problem:
                return
            self.pulses[mid] = (secret, monotonic())

    def decorate(self, view, tid):
        with self.lock, self.book.lock:
            view["localArchive"] = 1
            view["lan"] = self.lan_base()
            now = monotonic()
            current = tid or self.book.data["selected"]
            view["activity"] = {
                mid: ("recent" if now - ts < 12 else "quiet")
                for mid, (secret, ts) in self.pulses.items()
                if self.book.links.get(mid) == (current, secret)
            }

    def set_lan(self, ip):
        with self.lock:
            if ip:
                check(ip in addresses(), "这台 Mac 的网络已切换，请关闭弹窗重新选择。", 409)
                if self.lan and self.lan.server_address[0] == ip:
                    return
                try:
                    other = self.bind(ip, 0, False)
                except OSError:
                    raise Problem("手机接入暂时无法启动。请检查本地网络权限，或用 Mac 代记。", 503)
            else:
                other = None
            if self.lan:
                self.lan.shutdown()
                self.lan.server_close()
                with self.book.lock:
                    self.book.links.clear()
                self.pulses.clear()
            self.lan = other

    def close(self):
        self.set_lan("")
        if self.local:
            self.local.shutdown()
            self.local.server_close()


def main():
    opts = argparse.ArgumentParser()
    opts.add_argument("--data-dir", type=Path, required=True)
    opts.add_argument("--port", type=int, default=0)
    opts.add_argument("--blank", action="store_true", help="Start a new scorebook without demo games")
    args = opts.parse_args()
    os.umask(0o077)
    args.data_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (args.data_dir / ".running").open("a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 9
        stopped = Event()
        signal.signal(signal.SIGTERM, lambda *_: stopped.set())
        signal.signal(signal.SIGINT, lambda *_: stopped.set())
        parent = os.getppid()
        hub = Hub(args.data_dir, args.port, demo=not args.blank)
        try:
            print("http://127.0.0.1:%s/#admin=%s" % (hub.local.server_port, hub.admin), flush=True)
            while not stopped.wait(2):
                if os.getppid() != parent:
                    break
        finally:
            hub.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
