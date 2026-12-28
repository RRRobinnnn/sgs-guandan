"""Build a self-contained Windows x64 executable using Clang and LLVM lld-link."""
import argparse
import ast
import base64
from hashlib import sha256
import io
import json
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
                "CloseHandle GetCommandLineW "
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
    # Git on Windows can check out CRLF while macOS reads the same commit as LF.
    if path.suffix in {".py", ".html", ".css", ".js", ".txt", ".svg", ".json"}:
        data = data.replace(b"\r\n", b"\n")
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
    version = json.loads(application_bytes(HERE.parent / "package.json"))["version"]
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}",version):
        raise SystemExit("请核对 package.json 发行版本。")
    yield "sgs-version.txt", version.encode("ascii")
    key = application_bytes(HERE.parent / "更新" / "public-key.txt").strip()
    raw = base64.b64decode(key, validate=True)
    if len(raw) != 65 or raw[0] != 4 or base64.b64encode(raw) != key:
        raise SystemExit("Windows 更新公钥无效。")
    yield "public-key.txt", key
    for name in ("dashboard.py", "panel.py", "smoke.py", "updater.py", "sgs.ico"):
        data = application_bytes(HERE / name)
        if name.endswith(".py"):
            compile(data, name, "exec")
        yield name, data
    for name in ("league.py", "server.py", "workbook.py", "unified.py", "archives.py"):
        text = application_bytes(SERVICE / name).decode("utf-8")
        if name == "server.py":
            public = public_static(text)
            # Only the macOS CLI uses fcntl. The Windows entry point owns its lock.
            text, marker, _ = text.partition("\ndef main():")
            if not marker or text.count("\nimport fcntl\n") != 1:
                raise SystemExit("服务入口已调整，请复核 Windows 适配。")
            text = text.replace("\nimport fcntl\n", "\n")
        # Both original source labels must remain valid when moving a term between platforms.
        if name != "archives.py":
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
    # Keep the loader's manifest and icon directory small. The bundle is normal
    # mapped read-only data, without an executable bit or a file overlay.
    (folder / "bundle.bin").write_bytes(payload)
    (folder / "bundle.s").write_text(
        '.section .sgs,"dr"\n.globl payload\npayload:\n.incbin "bundle.bin"\n'
        '.globl payloadEnd\npayloadEnd:\n', encoding="ascii")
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
        "-fno-stack-protector", "-funwind-tables", "-Wall", "-Wextra", "-Werror",
        "-Os", "-c", "launcher.c", "-o", "launcher.obj")
    run(clang, "--target=x86_64-pc-windows-msvc", "-c", "bundle.s", "-o", "bundle.obj")
    run(lld, "/machine:x64", "/entry:entry", "/subsystem:windows,6.0", "/nodefaultlib",
        "/dynamicbase", "/nxcompat", "/timestamp:0", "/manifest:embed", "/out:SGS.exe",
        "launcher.obj", "bundle.obj", "bundle.res", *libs)
    return (folder / "SGS.exe").read_bytes()


def check_pe(raw, payload, files):
    """Read the linked x64 image, including the exact table consumed by launcher.c."""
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
    image_base = struct.unpack_from("<Q", raw, opt + 24)[0]
    image_align, file_align = dword(opt + 32), dword(opt + 36)
    if (image_align != 4096 or file_align != 512 or dword(opt + 108) != 16
            or word(opt + 70) & 0x140 != 0x140):
        raise SystemExit("PE 对齐或装载标志错误。")
    table = {}
    physical_end, mapped_end = dword(opt + 60), image_align
    for pos in range(sections, sections + 40 * word(pe + 6), 40):
        name, vsize, rva, size, begin = struct.unpack_from("<8sIIII", raw, pos)
        name = name.rstrip(b"\0")
        flags = dword(pos + 36)
        if (name in table or rva != mapped_end or not vsize or size % file_align or
                (size and (begin != physical_end or begin + size > len(raw))) or
                flags & 0xa0000000 == 0xa0000000):
            raise SystemExit("PE 节区重叠、越界或权限异常。")
        table[name] = (rva, vsize, begin, size, flags)
        physical_end += size
        mapped_end = rva + (max(size, vsize) + image_align - 1) // image_align * image_align
    if mapped_end != dword(opt + 56) or physical_end != len(raw):
        raise SystemExit("PE 文件或装载镜像长度异常。")

    def offset(rva, length=1):
        for va, vsize, begin, size, _ in table.values():
            delta = rva - va
            if 0 <= delta and delta + length <= min(vsize, size):
                return begin + delta
        raise SystemExit("PE 节区损坏。")
    if not {b".text", b".rdata", b".pdata", b".sgs", b".rsrc", b".reloc"} <= table.keys():
        raise SystemExit("PE 缺少启动、展开、运行文件或资源节。")
    entry = dword(opt + 16)
    start, length, _, _, flags = table[b".text"]
    if not start <= entry < start + length or not flags & 0x20000000:
        raise SystemExit("PE 入口点错误。")
    unwind, length = dword(opt + 136), dword(opt + 140)
    if not length or length % 12 or unwind != table[b".pdata"][0]:
        raise SystemExit("x64 函数展开目录错误。")
    funcs = struct.iter_unpack("<III", raw[offset(unwind, length):offset(unwind) + length])
    if not any(first <= entry < last and raw[offset(info)] & 7 in (1, 2) for first, last, info in funcs):
        raise SystemExit("入口点缺少 x64 展开记录。")

    imports = {}
    pos = offset(dword(opt + 120))
    while any(raw[pos:pos + 20]):
        lookup, _, _, dll, iat = struct.unpack_from("<IIIII", raw, pos)
        name = raw[offset(dll):offset(dll)+64].split(b"\0")[0].decode("ascii").lower()
        functions = set()
        while True:
            addr, = struct.unpack_from("<Q", raw, offset(lookup, 8))
            if addr != struct.unpack_from("<Q", raw, offset(iat, 8))[0] or addr > 0xffffffff:
                raise SystemExit("导入地址表不一致。")
            if not addr:
                break
            address = offset(addr + 2)
            functions.add(raw[address:address+128].split(b"\0")[0].decode("ascii"))
            lookup += 8
            iat += 8
        imports[name] = functions
        pos += 20
    if imports != {dll + ".dll": set(names.split()) for dll, names in IMPORTS.items()}:
        raise SystemExit("启动器 DLL 依赖与构建清单不符。")
    base = offset(dword(opt + 128))
    def items(directory):
        n = word(directory + 12) + word(directory + 14)
        return {dword(i): base + (dword(i + 4) & 0x7fffffff)
                for i in range(directory + 16, directory + 16 + n * 8, 8)}
    root = items(base)
    if set(root) != {3, 14, 24} or dword(opt + 132) > 1024 * 1024:
        raise SystemExit("PE 图标或程序清单异常。")
    _, length, begin, _, flags = table[b".sgs"]
    if flags != 0x40000040 or length != len(payload) or raw[begin:begin + length] != payload:
        raise SystemExit("嵌入资源与构建输入不符。")
    # Match each compiled pointer, UTF-16 filename, offset and byte count against
    # its original file. Checking only the concatenated bytes misses table errors.
    _, length, start, _, _ = table[b".rdata"]
    marker = struct.pack("<II", 0, len(next(iter(files.values()))))
    cursor = raw.find(marker, start + 8, start + length) - 8
    if cursor < start or cursor + len(files) * 16 > start + length:
        raise SystemExit("未找到运行文件目录。")
    total = 0
    for name, data in files.items():
        pointer, index, size = struct.unpack_from("<QII", raw, cursor)
        encoded = (name.replace("/", "\\") + "\0").encode("utf-16le")
        loc = offset(pointer - image_base, len(encoded))
        if (raw[loc:loc + len(encoded)] != encoded or index != total or size != len(data)
                or raw[begin + index:begin + index + size] != data):
            raise SystemExit(f"运行文件目录与内容不符：{name}")
        if name.endswith((".exe", ".dll", ".pyd")):
            p, = struct.unpack_from("<I", data, 60)
            if (data[:2] != b"MZ" or data[p:p+6] != b"PE\0\0\x64\x86"
                    or data[p+24:p+26] != b"\x0b\x02"):
                raise SystemExit(f"运行组件不是 x64 PE32+：{name}")
        total += size
        cursor += 16
    if total != len(payload):
        raise SystemExit("文件目录未覆盖全部数据。")
    return table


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
        sections = check_pe(raw, payload, files)
        print(f"Verified PE header SHA256 {sha256(raw[:sections[b'.text'][2]]).hexdigest()}")
        for section in (b".text", b".rdata", b".pdata", b".sgs", b".rsrc", b".reloc"):
            _, size, pos, _, _ = sections[section]
            digest = sha256(memoryview(raw)[pos:pos+size]).hexdigest()
            print(f"Verified PE {section.decode()} {size} bytes SHA256 {digest}")
        print(f"Windows x64 image, imports, unwind info and {len(files)} embedded files verified.")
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
