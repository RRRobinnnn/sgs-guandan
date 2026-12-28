"""Black-box restore with two independent local D1 stores and a real process restart."""
from contextlib import contextmanager
import hashlib
from http.client import HTTPConnection, HTTPException
import json
import os
import secrets
import signal
import socket
import subprocess
import time


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


def query(port, path, headers, body=None, status=200):
    conn = HTTPConnection("127.0.0.1", port, timeout=8)
    try:
        data = json.dumps(body).encode() if body is not None else None
        conn.request("POST" if data else "GET", path, data, headers)
        response = conn.getresponse()
        check(response.status == status, f"{path.split('?')[0]} 期望 {status}，实际 {response.status}。")
        return response.headers, response.read()
    finally:
        conn.close()


def client(port, code, origin):
    def api(path, body=None, status=200):
        headers = {"Origin": origin, "Content-Type": "application/json"}
        if code:
            headers["X-SGS-Invite"] = code
        response, data = query(port, "/api/" + path, headers, body, status)
        check(response.get("Access-Control-Allow-Origin") == origin, "跨端访问响应缺少来源。")
        check("no-store" in response["Cache-Control"], "数据请求不应被缓存。")
        return json.loads(data)
    return api


def uid():
    return secrets.token_hex(12)


def verify(book, games, points):
    desk = book["term"]["desks"][0]
    table = {r["team"]["id"]: (r["points"], r["n"]) for r in book["standings"]}
    check(len(desk["games"]) == games and [table[desk[x]] for x in "ab"] == [(p, games) for p in points],
          "有效局数、对手或积分与预期不符。")
    check(desk["number"] == 2 and desk["day"] == "2026-12-20", "桌号或日期有变化。")


def exercise(wrangler, work, env, owner, origin):
    site = work / "site"

    @contextmanager
    def server(label, store, restart=False):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        local = ["--local", "--persist-to", work / store]
        with (work / (label + ".log")).open("xb") as log:
            options = dict(cwd=site, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
            if not restart:
                subprocess.run([wrangler, "d1", "migrations", "apply", "DB", *local],
                               check=True, timeout=90, **options)
            proc = subprocess.Popen([wrangler, "dev", *local, "--ip", "127.0.0.1", "--port", str(port),
                                     "--inspector-ip", "127.0.0.1", "--inspector-port", "0"],
                                    start_new_session=True, **options)
            try:
                end = time.monotonic() + 35
                while time.monotonic() < end and proc.poll() is None:
                    try:
                        _, raw = query(port, "/api/health", {})
                        if json.loads(raw).get("app") == "sgs":
                            break
                    except (HTTPException, OSError):
                        time.sleep(0.15)
                else:
                    raise RuntimeError("Wrangler 本机启动失败，请检查 " + label + ".log。")
                yield port
            finally:
                if proc.poll() is None:
                    os.killpg(proc.pid, signal.SIGTERM)
                    try:
                        proc.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        os.killpg(proc.pid, signal.SIGKILL)
                        proc.wait(timeout=5)

    # The two stores never share a database, plaintext identity or invite table.
    with server("source-test", "old-db") as port:
        admin = client(port, owner, f"http://127.0.0.1:{port}")
        initial = admin("read")["term"]["id"]
        old_editor = admin("invites", {"op": "issue", "role": "editor"})["code"]

        def write(op, **kw):
            return admin("write", {"req": uid(), "op": op, "term": initial, **kw})

        roster = [{"name": "合成队" + n, "p1": "甲" + n, "p2": "乙" + n} for n in "一二"]
        a, b = [t["id"] for t in write("teams", teams=roster)["term"]["teams"]]
        desk = write("open", day="2026-12-20", number=2, a=a, b=b)["term"]["desks"][0]
        scored = write("batch", desk=desk["id"], version=0, results=["A2", "B3"])
        verify(scored, 2, [12, 10])
        listed = write("uPlayers", names=[f"测试席{i}" for i in range(1, 9)], rev=scored["rev"])
        players = [p["id"] for p in listed["term"]["unified"]["players"]]
        opened = write("uOpen", day=desk["day"], game="tx", number=1, minutes=40, slow=False, by="甲",
                       official=True, players=players, rev=listed["rev"])
        match = opened["term"]["unified"]["matches"][0]
        upper = dict(chips=[500, 300] + [400] * 6, hands=5, wait=0, missed=0)
        playing = write("uRound", match=match["id"], version=1, by="甲", round=upper)
        backup = admin("snapshot?term=" + initial)
        check(backup["term"]["unified"] == playing["term"]["unified"], "未完赛的综合赛记录有变化。")
        check(owner not in json.dumps(backup) and old_editor not in json.dumps(backup), "备份含旧身份。")
        print("源库已导出合成学期。掼蛋 2 局，12 比 10。八人德州已记上段。", flush=True)

    previous, owner = owner, "SGS-OWNER-" + secrets.token_hex(32)
    (site / ".dev.vars").write_text("SGS_OWNER_HASH=" + hashlib.sha256(owner.encode()).hexdigest() + "\n")
    with server("destination", "new-db") as port:
        web = f"http://127.0.0.1:{port}"
        admin = client(port, owner, web)
        heads, html = query(port, "/", {})
        check(b'name="sgs-league"' in html and "connect-src 'self'" in heads["Content-Security-Policy"],
              "网页入口或 CSP 配置异常。")
        check(origin.encode() in query(port, "/cloud.js", {})[1], "联网地址未切换。")
        for asset in (site / "public").iterdir():
            headers, data = query(port, "/" + asset.name, {})
            expected = "video/mp4" if asset.suffix == ".mp4" else "image/webp"
            check(data == asset.read_bytes() and headers["Content-Type"] == expected, "媒体读取失败 " + asset.name)
        _, video = query(port, "/cutaway.mp4", {"Range": "bytes=0-15"}, status=206)
        check(video[4:8] == b"ftyp" and len(video) == 16, "视频分段播放异常。")
        for code in ("", previous, old_editor):
            client(port, code, web)("read", status=401)
        first = admin("read")
        payload = dict(req=uid(), rev=first["rev"], snapshot=backup, name="演练新学期")
        restored = admin("snapshot", payload)
        current = restored["term"]["id"]
        check(restored["selected"] == first["selected"] and current != initial and
              admin("snapshot", payload)["term"]["id"] == current and len(admin("read")["terms"]) == 2,
              "恢复没有隔离旧学期或重复恢复。")
        verify(restored, 2, [12, 10])
        check(restored["term"]["unified"] == backup["term"]["unified"], "综合赛上段、座位或署名丢失。")
        check(not any(v["active"] for v in admin("invites").values()), "旧邀请码残留。")
        admin("write", dict(op="select", req=uid(), term=current))
        editor = admin("invites", dict(op="issue", role="editor"))["code"]
        viewer = admin("invites", dict(op="issue", role="viewer"))["code"]
        edit = client(port, editor, "http://127.0.0.1:9822")
        watch = client(port, viewer, web)
        new = edit("read")["term"]["desks"][0]
        check(new["id"] != desk["id"], "桌次编号没有更新。")
        add = dict(op="add", req=uid(), term=current, desk=new["id"], version=new["version"], result="A4")
        watch("write", add, 403)
        edit("snapshot?term=" + current, status=403)
        verify(edit("write", add), 3, [18, 15])
        verify(edit("write", add), 3, [18, 15])
        edit("write", dict(add, req=uid()), 409)
        verify(watch("read"), 3, [18, 15])
        lower = dict(op="uRound", req=uid(), term=current, match=match["id"], version=2,
                     round=dict(upper, chips=[400] * 8), by="甲")
        watch("write", lower, 403)
        edit("write", lower)
        edit("write", lower)
        confirm = dict(op="uConfirm", req=uid(), term=current, match=match["id"], version=3, by="乙")
        final = edit("write", confirm)["term"]["unified"]
        completed = final["matches"][0]
        check(completed["rounds"] == [upper, lower["round"]] and completed["status"] == "confirmed"
              and completed["reviewer"] == "乙", "综合赛续记或复核失败。")
        public = watch("read")["term"]["unified"]["matches"][0]
        check(not public["log"] and not public["reviewer"] and not public["signer"], "观众可见内部复核记录。")
        print("新库恢复完成，旧身份失效。记分员提交、观众读取、拒绝越权和冲突均通过。", flush=True)

    with server("restart", "new-db", restart=True) as port:
        web = f"http://127.0.0.1:{port}"
        admin = client(port, owner, web)
        for user in (admin, client(port, editor, "null"), client(port, viewer, web)):
            check(user("read")["selected"] == current, "重启后默认学期有变化。")
            verify(user("read"), 3, [18, 15])
        verify(client(port, editor, web)("write", add), 3, [18, 15])
        check(admin("snapshot?term=" + current)["term"]["unified"] == final, "重启后综合赛记录有变化。")
        admin("invites", {"op": "revoke", "role": "editor"})
        client(port, editor, web)("read", status=401)
        print("重启后掼蛋 3 局，18 比 15。德州两段、复核和变更记录完整。原编号重试未重记，撤销邀请码生效。")
