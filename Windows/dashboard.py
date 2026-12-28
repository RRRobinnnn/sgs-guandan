"""Windows host. No API secrets, credentials or scores on the command line."""
import ctypes
import os
from pathlib import Path
import socket
import socketserver
import struct
import sys
from contextlib import contextmanager

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
import server


def private_addresses():
    """Enumerate local adapter addresses without DNS, shell output or Internet access."""
    get_table = ctypes.WinDLL("iphlpapi").GetIpAddrTable
    get_table.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ulong), ctypes.c_int]
    get_table.restype = ctypes.c_ulong
    size = ctypes.c_ulong()
    for _ in range(3):
        if size.value > 1024 * 1024:
            break
        table = ctypes.create_string_buffer(size.value) if size.value else None
        code = get_table(table, ctypes.byref(size), True)
        if code == 122:  # ERROR_INSUFFICIENT_BUFFER
            continue
        if code or table is None:
            break
        raw = table.raw
        # MIB_IPADDRTABLE has a DWORD count followed by 24-byte MIB_IPADDRROWs.
        count, = struct.unpack_from("<I", raw)
        found = set()
        for i in range(min(count, (len(raw) - 4) // 24)):
            row = 4 + 24 * i
            flags, = struct.unpack_from("<H", raw, row + 22)
            ip = socket.inet_ntoa(raw[row:row + 4])
            if not flags & (8 | 64) and server.private(ip):
                found.add(ip)
        return sorted(found, key=lambda ip: (ip.startswith("169.254."), ip))
    return []


class LocalServer(server.LocalServer):
    allow_reuse_address = False

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address


server.LocalServer = LocalServer
server.addresses = private_addresses if os.name == "nt" else lambda: []


class InUse(Exception):
    pass


@contextmanager
def exclusive(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / ".running").open("a+b") as lock:
        lock.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise InUse from exc
        try:
            yield
        finally:
            if os.name == "nt":
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)


@contextmanager
def serving(directory):
    with exclusive(directory):
        hub = server.Hub(directory, 0, demo=False)
        try:
            yield hub
        finally:
            hub.close()
            # Let an in-flight atomic score update finish before exiting.
            with hub.book.lock:
                pass


def main():
    if sys.argv[1:] == ["--self-test"]:
        import smoke
        smoke.run(serving, exclusive, InUse)
        return 0
    if sys.argv[1:] or os.name != "nt":
        return 10
    import panel
    import updater
    directory = Path(os.environ["LOCALAPPDATA"]) / "SGSGuandan" / "MVP"
    try:
        with serving(directory) as hub:
            pending = panel.run(f"http://127.0.0.1:{hub.local.server_port}/#admin={hub.admin}", directory)
        if pending:
            try:
                updater.install(pending)
            except updater.UpdateError as exc:
                panel.error(str(exc))
                return 20
            except Exception:
                panel.error("更新未能完成。请检查原程序是否可写、是否被其他软件占用，然后重新打开。")
                return 20
            finally:
                pending.cancel()
    except InUse:
        if updater.READY in os.environ:
            return 20
        panel.reopen()
    except Exception:
        if updater.READY in os.environ:
            return 20
        panel.error("未能打开本机积分板。请检查当前用户对下列文件夹的读写权限，保留其中的积分册再重试。\n\n" + str(directory))
        return 20
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
