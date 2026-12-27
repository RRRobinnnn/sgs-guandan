"""Build a self-contained Windows x64 executable using Clang and LLVM lld-link."""
import argparse
import ast
from hashlib import sha256
import io
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
SERVICE = HERE.parent / "服务"
PRIVATE_MARKER = re.compile(
    rb"SGS-OWNER-[a-zA-Z0-9_-]{20,}|sgs[ev]-[a-f0-9]{32}|sk[-_][a-zA-Z0-9_-]{20,}|"
    rb"gh[pousr]_[a-zA-Z0-9]{24,}|github_pat_[a-zA-Z0-9_]{24,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"
    rb"/Users/[^/\r\n]+/|[A-Za-z]:\\Users\\[^\\\r\n]+\\|#(?:admin|table|join)=[a-zA-Z0-9_-]{16,}"
)
# https://www.python.org/downloads/release/python-31411/ — Windows embeddable package (64-bit)
URL = "https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip"
SHA256 = "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964"
IMPORTS = {
    "kernel32": "GetTempPathW CreateDirectoryW RemoveDirectoryW CreateFileW WriteFile DeleteFileW "
                "CloseHandle FindResourceW LoadResource LockResource SizeofResource GetCommandLineW "
                "CreateProcessW WaitForSingleObject GetExitCodeProcess ExitProcess",
    "user32": "MessageBoxW",
    "shell32": "CommandLineToArgvW",
    "ole32": "CoCreateGuid StringFromGUID2",
}


def linker():
    path = shutil.which("lld-link")
    if path:
        return path
    if shutil.which("rustc"):
        home = subprocess.check_output(["rustc", "--print", "sysroot"], text=True).strip()
        version = subprocess.check_output(["rustc", "-vV"], text=True)
        target = re.search(r"^host: (.+)$", version, re.M)[1]
        path = shutil.which(str(Path(home) / "lib/rustlib" / target / "bin/gcc-ld/lld-link"))
        if path:
            return path
    raise SystemExit("需要 LLVM lld-link，可以使用 rustc 自带的版本。")


def runtime(source):
    if source:
        raw = source.read_bytes()
    else:
        with urllib.request.urlopen(URL, timeout=60) as response:
            if response.url != URL:
                raise SystemExit("Python 下载地址发生变化，已停止。")
            raw = response.read(16 * 1024 * 1024)
    if sha256(raw).hexdigest() != SHA256:
        raise SystemExit("Python 嵌入包与官方 SHA-256 不符。")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        return {name: z.read(name) for name in sorted(z.namelist())}


def application_bytes(path):
    if path.is_symlink() or not path.is_file() or path.parent.is_symlink():
        raise SystemExit(f"缺少普通应用文件或发现链接，请复核 {path.name}。")
    data = path.read_bytes()
    if not data or PRIVATE_MARKER.search(data):
        raise SystemExit(f"应用文件为空或含疑似私密信息，已停止打包 {path.name}。")
    return data


def public_static(source):
    """Read only server.py's FILES declarations, never executing server code at build time."""
    names = set()
    frames = ast.parse('(f"score-{i:02}.webp" for i in range(33))', mode="eval").body
    for item in ast.parse(source).body:
        if isinstance(item, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "FILES" for t in item.targets):
            names = set(ast.literal_eval(item.value))
        elif isinstance(item, ast.Expr) and isinstance(item.value, ast.Call):
            call = item.value
            if not (isinstance(call.func, ast.Attribute) and isinstance(call.func.value, ast.Name)
                    and call.func.value.id == "FILES"):
                continue
            if call.func.attr == "add":
                names.add(ast.literal_eval(call.args[0]))
            elif call.func.attr == "update" and ast.dump(call.args[0]) == ast.dump(frames):
                names.update(f"score-{i:02}.webp" for i in range(33))
            elif call.func.attr == "update":
                names.update(ast.literal_eval(call.args[0]))
            else:
                raise SystemExit("公开资源清单格式已变化，请复核。")
    if "index.html" not in names or any(
            name not in {"NOTICE.txt", "cutaway.mp4"} and
            not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}\.(?:css|js|html|png|jpg|svg|webp)", name)
            for name in names):
        raise SystemExit("公开资源清单含意外文件名，请复核。")
    return names


def app_files():
    for name in ("dashboard.py", "panel.py", "smoke.py", "sgs.ico"):
        data = application_bytes(HERE / name)
        if name.endswith(".py"):
            compile(data, name, "exec")
        yield name, data
    for name in ("league.py", "server.py", "workbook.py"):
        text = application_bytes(SERVICE / name).decode("utf-8").replace("\r\n", "\n")
        if name == "server.py":
            public = public_static(text)
            # Only the macOS CLI uses fcntl. The Windows entry point owns its lock.
            text, marker, _ = text.partition("\ndef main():")
            if not marker or text.count("\nimport fcntl\n") != 1:
                raise SystemExit("服务入口已调整，请复核 Windows 适配。")
            text = text.replace("\nimport fcntl\n", "\n")
        text = text.replace("Mac", "Windows")
        compile(text, name, "exec")
        yield name, text.encode()
    for name in sorted(public):
        path = SERVICE / "static" / name
        data = application_bytes(path)
        if path.name in {"app.js", "connections.js", "room.js", "hall.js"}:
            text = data.decode().replace("请在 Mac 应用中使用联网战报。", "本机版可查看统计，联网战报需使用 Mac 应用。")
            data = re.sub(r"(?<![A-Za-z])Mac(?![a-zA-Z]| 应用)", "Windows", text).encode()
        yield "static/" + path.name, data


def resource(kind, number, data):
    header = struct.pack("<IIHHHHIHHII", len(data), 32, 65535, kind, 65535, number,
                         0, 0x1030 if kind else 0, 0x409 if kind else 0, 0, 0)
    return header + data + bytes(-len(data) % 4)


def icons():
    icon = application_bytes(HERE / "sgs.ico")
    group = bytearray(icon[:6])
    count, = struct.unpack_from("<H", icon, 4)
    for i in range(count):
        start = 6 + 16 * i
        size, pos = struct.unpack_from("<II", icon, start + 8)
        group += icon[start:start + 12] + struct.pack("<H", i + 1)
        yield resource(3, i + 1, icon[pos:pos + size])
    yield resource(14, 1, group)


def stage(folder, files):
    entries = ["static const Entry entries[] = {"]
    payload = bytearray()
    for path, content in files.items():
        if not re.fullmatch(r"(?:static/)?[A-Za-z0-9_][A-Za-z0-9_.-]{0,95}", path):
            raise SystemExit("意外的运行文件路径。")
        name = path.replace("/", "\\\\")
        entries.append(f'    {{ L"{name}", {len(payload)}, {len(content)} }},')
        payload.extend(content)
    entries.extend(["};", f"static const DWORD payloadBytes = {len(payload)};"])
    (folder / "entries.h").write_text("\n".join(entries) + "\n", encoding="ascii")
    with (folder / "bundle.res").open("wb") as out:
        out.write(resource(0, 0, b""))
        out.writelines(icons())
        out.write(resource(10, 101, payload))
    return payload


def build(folder, clang, lld):
    def run(*args):
        subprocess.run(args, check=True, cwd=folder)
    libs = []
    for name, symbols in IMPORTS.items():
        lines = [f"LIBRARY {name}.dll", "EXPORTS", *symbols.split(), ""]
        (folder / (name + ".def")).write_text("\n".join(lines), encoding="ascii")
        run(lld, "/lib", "/machine:x64", "/def:" + name + ".def", "/out:" + name + ".lib")
        libs.append(name + ".lib")
    shutil.copyfile(HERE / "launcher.c", folder / "launcher.c")
    run(clang, "--target=x86_64-pc-windows-msvc", "-std=c11", "-ffreestanding", "-fno-builtin",
        "-fno-stack-protector", "-Wall", "-Wextra", "-Werror", "-Os", "-c", "launcher.c", "-o", "launcher.obj")
    run(lld, "/machine:x64", "/entry:entry", "/subsystem:windows,10.0", "/nodefaultlib",
        "/dynamicbase", "/nxcompat", "/timestamp:0", "/manifest:embed", "/out:SGS.exe",
        "launcher.obj", "bundle.res", *libs)
    return (folder / "SGS.exe").read_bytes()


def check_pe(raw, payload):
    def dword(i):
        return struct.unpack_from("<I", raw, i)[0]
    def word(i):
        return struct.unpack_from("<H", raw, i)[0]
    pe = dword(0x3c)
    opt = pe + 24
    if (raw[:2] != b"MZ" or raw[pe:pe + 4] != b"PE\0\0" or word(pe + 4) != 0x8664
            or word(opt) != 0x20b or word(opt + 68) != 2):
        raise SystemExit("未能生成 Windows x64 GUI 应用。")
    sections = opt + word(pe + 20)
    def offset(rva):
        for pos in range(sections, sections + 40 * word(pe + 6), 40):
            delta = rva - dword(pos + 12)
            if 0 <= delta < dword(pos + 16):
                return dword(pos + 20) + delta
        raise SystemExit("PE 节区损坏。")
    base = offset(dword(opt + 128))
    def items(directory):
        n = word(directory + 12) + word(directory + 14)
        return {dword(i): base + (dword(i + 4) & 0x7fffffff)
                for i in range(directory + 16, directory + 16 + n * 8, 8)}
    root = items(base)
    if not {3, 10, 14, 24}.issubset(root):
        raise SystemExit("PE 图标、清单或运行资源缺失。")
    entry = items(items(root[10])[101])[0x409]
    begin, size = offset(dword(entry)), dword(entry + 4)
    if raw[begin:begin + size] != payload:
        raise SystemExit("嵌入资源与构建输入不符。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new .exe path")
    parser.add_argument("--python-zip", type=Path, help="verified offline Python embeddable ZIP")
    parser.add_argument("--smoke", action="store_true", help="run loopback tests in a fresh temporary folder")
    args = parser.parse_args()
    if args.output.suffix.lower() != ".exe" or args.output.exists():
        parser.error("请使用全新的 .exe 输出路径。")
    clang = shutil.which("clang")
    if not clang:
        raise SystemExit("需要 Clang。")
    lld = linker()
    files = runtime(args.python_zip)
    files.update(app_files())
    with tempfile.TemporaryDirectory(prefix="sgs-win-") as name:
        folder = Path(name)
        payload = stage(folder, files)
        raw = build(folder, clang, lld)
        check_pe(raw, payload)
        if args.smoke:
            app = folder / "runtime"
            (app / "static").mkdir(parents=True)
            for path, data in files.items():
                (app / path).write_bytes(data)
            py = app / "python.exe" if sys.platform == "win32" else sys.executable
            subprocess.run([py, "-I", "-B", "dashboard.py", "--self-test"], cwd=app, timeout=60, check=True)
            print("Local scoring smoke test passed.")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("xb") as dest:
        dest.write(raw)
    print(f"{args.output}  {len(raw):,} bytes  SHA256 {sha256(raw).hexdigest()}")


if __name__ == "__main__":
    main()
