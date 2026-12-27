"""Windows release policy. Only the native control window can request installation."""
import base64
from contextlib import contextmanager
import ctypes as c
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
import urllib.request

_bundle_version = Path(__file__).with_name("sgs-version.txt")
VERSION = (_bundle_version.read_text("ascii") if _bundle_version.is_file() else
           json.loads((Path(__file__).resolve().parent.parent / "package.json").read_bytes())["version"])
SOURCE = "https://github.com/RRRobinnnn/sgs-guandan/releases/"
FEED = SOURCE + "latest/download/sgs-update.json"
ASSET = "SGS-Guandan-Windows-x64.exe"
MAX_MANIFEST, MAX_FILE = 32768, 256 * 1024 * 1024
KEY = Path(__file__).with_name("public-key.txt")
READY = "SGS_UPDATE_READY"
READY_PREFIX = "Local\\SGS.Guandan.Ready."
P, U, S = c.c_void_p, c.c_uint, c.c_wchar_p


class UpdateError(Exception):
    pass


def require(ok, message="更新文件未通过验证，已停止安装。"):
    if not ok:
        raise UpdateError(message)


def api(dll, name, result, *args):
    fn = getattr(dll, name)
    fn.argtypes, fn.restype = args, result
    return fn


if os.name == "nt":
    kernel = c.WinDLL("kernel32", use_last_error=True)
    close = api(kernel, "CloseHandle", c.c_int, P)


def verify(public, payload, signature):
    """BCrypt accepts X and Y as big-endian bytes and a fixed-width r || s signature."""
    require(len(public) == 65 and public[0] == 4 and len(signature) == 64)
    dll = c.WinDLL("bcrypt", use_last_error=True)
    alg, key = P(), P()
    open_alg = api(dll, "BCryptOpenAlgorithmProvider", c.c_long, P, S, S, U)
    load_key = api(dll, "BCryptImportKeyPair", c.c_long, P, P, S, P, P, U, U)
    check = api(dll, "BCryptVerifySignature", c.c_long, P, P, P, U, P, U, U)
    blob = b"ECS1\x20\0\0\0" + public[1:]
    require(open_alg(c.byref(alg), "ECDSA_P256", None, 0) == 0)
    try:
        require(load_key(alg, None, "ECCPUBLICBLOB", c.byref(key), blob, len(blob), 0) == 0)
        require(check(key, None, hashlib.sha256(payload).digest(), 32, signature, 64, 0) == 0,
                "更新签名不匹配，已停止安装。")
    finally:
        if key:
            api(dll, "BCryptDestroyKey", c.c_long, P)(key)
        api(dll, "BCryptCloseAlgorithmProvider", c.c_long, P, U)(alg, 0)


def version(value):
    require(isinstance(value, str) and re.fullmatch(r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}", value))
    return tuple(map(int, value.split(".")))


def unique(items):
    result = dict(items)
    require(len(result) == len(items))
    return result


def decode(text):
    require(isinstance(text, str))
    data = base64.b64decode(text, validate=True)
    require(base64.b64encode(data).decode() == text)
    return data


@dataclass(frozen=True)
class Release:
    number: str
    notes: str
    size: int
    digest: str

    @property
    def url(self):
        return f"{SOURCE}download/v{self.number}/{ASSET}"


def parse(raw):
    try:
        require(0 < len(raw) <= MAX_MANIFEST)
        envelope = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
        require(isinstance(envelope, dict) and set(envelope) == {"payload", "signature"})
        payload = decode(envelope["payload"])
        verify(decode(KEY.read_text("ascii").strip()), payload, decode(envelope["signature"]))
        data = json.loads(payload.decode("utf-8"), object_pairs_hook=unique)
        require(isinstance(data, dict) and set(data) == {"schema", "product", "version", "notes", "windows", "macos"})
        require(type(data["schema"]) is int and data["schema"] == 1 and data["product"] == "sgs-guandan")
        version(data["version"])
        notes = data["notes"]
        require(isinstance(notes, str) and notes.strip() and len(notes) <= 1200 and
                not re.search(r"[\x00-\x09\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ud800-\udfff]", notes))
        for section in ("macos", "windows"):
            file = data[section]
            require(isinstance(file, dict) and set(file) == {"size", "sha256"})
            require(type(file["size"]) is int and 0 < file["size"] <= MAX_FILE)
            require(isinstance(file["sha256"], str) and re.fullmatch("[a-f0-9]{64}", file["sha256"]))
        return Release(data["version"], notes, file["size"], file["sha256"])
    except (ValueError, KeyError, TypeError, RecursionError) as exc:
        raise UpdateError("更新清单格式无效，已停止安装。") from exc


def check_url(url):
    parts = urlsplit(url)
    require(parts.scheme == "https" and not parts.fragment and (
        (parts.netloc == "github.com" and url.startswith(SOURCE)) or
        parts.netloc in {"release-assets.githubusercontent.com", "objects.githubusercontent.com",
                         "github-releases.githubusercontent.com"}), "更新地址不属于官方发布渠道。")


class Redirect(urllib.request.HTTPRedirectHandler):
    max_redirections = 5

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


@contextmanager
def remote(url):
    check_url(url)
    req = urllib.request.Request(url, headers={"User-Agent": "SGS-Guandan-Windows/" + VERSION,
                                               "Cache-Control": "no-cache", "Accept-Encoding": "identity"})
    with urllib.request.build_opener(Redirect()).open(req, timeout=15) as response:
        check_url(response.geturl())
        require(response.status == 200)
        yield response


def latest():
    with remote(FEED) as stream:
        return parse(stream.read(MAX_MANIFEST + 1))


def current_image():
    """Use the real launcher process. Never take a destination from the network or a web page."""
    h = api(kernel, "OpenProcess", P, U, c.c_int, U)(0x1000, 0, os.getppid())
    require(h, "找不到正在运行的积分板，请重新打开。")
    try:
        buf, size = c.create_unicode_buffer(32768), U(32768)
        require(api(kernel, "QueryFullProcessImageNameW", c.c_int, P, U, S, P)(h, 0, buf, c.byref(size)))
        path = Path(buf.value)
        require(path.is_absolute() and path.suffix.lower() == ".exe" and
                not str(path).startswith("\\\\") and api(kernel, "GetDriveTypeW", U, S)(path.anchor) == 3,
                "请把积分板复制到可写的本机磁盘再更新。")
        # QueryFullProcessImageName can return the short spelling of an NTFS path.
        expand = api(kernel, "GetLongPathNameW", U, S, S, U)
        n = expand(str(path), buf, 32768)
        require(0 < n < 32768, "无法确认当前积分板的实际位置。")
        resolved = path.resolve(strict=True)
        require(resolved == Path(buf.value), "请直接打开本机磁盘中的积分板。")
        return resolved
    finally:
        close(h)


@contextmanager
def locked(path):
    """Keep write/delete sharing disabled through hashing and CreateProcess."""
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
            not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    if os.name != "nt":
        with path.open("rb") as f:
            yield f
        return
    import msvcrt
    create = api(kernel, "CreateFileW", P, S, U, U, P, U, U, P)
    h = create(str(path), 0x80000000, 1, None, 3, 0x00200000, None)
    if h == P(-1).value:
        raise c.WinError(c.get_last_error())
    try:
        fd = msvcrt.open_osfhandle(h, os.O_RDONLY | os.O_BINARY)
    except BaseException:
        close(h)
        raise
    with os.fdopen(fd, "rb") as f:
        require(os.path.samestat(info, os.fstat(fd)))
        yield f


def checksum(stream):
    result = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        result.update(block)
    return result.hexdigest()


@contextmanager
def authenticated(path, release):
    with locked(path) as stream:
        require(os.fstat(stream.fileno()).st_size == release.size and checksum(stream) == release.digest)
        yield


def preflight(exe, release):
    with tempfile.TemporaryDirectory(prefix="sgs-check-") as root:
        env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR") if k in os.environ}
        env.update({k: root for k in ("TEMP", "TMP", "APPDATA", "LOCALAPPDATA")})
        env["PATH"] = str(Path(env["SystemRoot"]) / "System32")
        env["SGS_SMOKE_CHALLENGE"] = secrets.token_hex(16)
        result = subprocess.run([str(exe), "--self-test"], cwd=root, env=env, timeout=90)
        require(result.returncode == 0, "新版自检未通过，仍使用原版。")
        report = json.loads((Path(root) / "sgs-smoke.json").read_bytes())
        require(report["challenge"] == env["SGS_SMOKE_CHALLENGE"] and report["version"] == release.number,
                "新版自检回执不匹配，仍使用原版。")


def download(dest, release, progress):
    require(version(release.number) > version(VERSION), "不会重复安装或降级。")
    size, last, deadline = 0, -1, time.monotonic() + 300
    with remote(release.url) as response, dest.open("xb") as f:
        while True:
            require(time.monotonic() < deadline, "下载超时，请稍后重试。")
            chunk = response.read(min(256 * 1024, release.size - size + 1))
            if not chunk:
                break
            size += len(chunk)
            require(size <= release.size)
            f.write(chunk)
            percent = 100 * size // release.size
            if percent != last:
                progress(percent)
                last = percent
        require(size == release.size, "下载不完整，仍使用原版。")
        f.flush()
        os.fsync(f.fileno())
    with authenticated(dest, release):
        preflight(dest, release)


def notify_ready():
    """Called only once the score service and native window have both loaded."""
    name = os.environ.pop(READY, "")
    if name.startswith(READY_PREFIX) and re.fullmatch("[0-9a-f]{48}", name[len(READY_PREFIX):]):
        event = api(kernel, "OpenEventW", P, U, U, S)(2, 0, name)
        require(event)
        try:
            require(api(kernel, "SetEvent", c.c_int, P)(event))
            return True
        finally:
            close(event)
    return False


def restart(path):
    name = READY_PREFIX + secrets.token_hex(24)
    event = api(kernel, "CreateEventW", P, P, U, U, S)(None, 1, 0, name)
    require(event)
    try:
        child = subprocess.Popen([str(path)], env={**os.environ, READY: name}, cwd=path.parent)
        wait = api(kernel, "WaitForSingleObject", U, P, U)
        for _ in range(300):
            if wait(event, 150) == 0:
                return child
            if child.poll() is not None:
                raise UpdateError("新版未能启动。")
        child.terminate()
        child.wait(timeout=10)
        raise UpdateError("新版启动超时。")
    finally:
        close(event)


@dataclass
class Prepared:
    release: Release
    original: Path
    old_hash: str
    directory: tempfile.TemporaryDirectory

    @property
    def candidate(self):
        return Path(self.directory.name) / ASSET

    def cancel(self):
        self.directory.cleanup()


def prepare(release, progress):
    target = current_image()
    with locked(target) as f:
        old_hash = checksum(f)
        f.seek(0)
        # A developer running dashboard.py from python.exe must never update their interpreter.
        source = Path(__file__).read_bytes().replace(b"\r\n", b"\n")
        original = f.read(MAX_FILE)
        require(source in original or source.replace(b"\n", b"\r\n") in original)
        del original
    folder = tempfile.TemporaryDirectory(prefix=".sgs-upgrade-", dir=target.parent)
    item = Prepared(release, target, old_hash, folder)
    try:
        download(item.candidate, release, progress)
        return item
    except BaseException:
        item.cancel()
        raise


def install(item):
    target, release = item.original, item.release
    require(version(release.number) > version(VERSION))
    with locked(target) as f:
        require(checksum(f) == item.old_hash)
    with authenticated(item.candidate, release):
        pass
    # Windows allows renaming a mapped EXE on local NTFS. Never overwrite a file
    # introduced by another process. Keep the old mapped image as a recovery copy.
    backup = target.with_name(f"SGS-{VERSION}-backup-{secrets.token_hex(5)}.exe")
    target.rename(backup)
    installed = False
    try:
        item.candidate.rename(target)
        installed = True
        with authenticated(target, release):
            restart(target)
        return backup
    except Exception as reason:
        try:
            if installed:
                target.rename(item.candidate)
            backup.rename(target)
            with locked(target) as f:
                require(checksum(f) == item.old_hash)
                restart(target)
        except Exception as recovery:
            preserved = backup if backup.exists() else target
            raise UpdateError("自动恢复未能完成，原版已保留。请手动打开：\n" + str(preserved)) from recovery
        raise UpdateError("更新未完成，已恢复并重启原版本。") from reason
