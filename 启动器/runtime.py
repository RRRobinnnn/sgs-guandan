"""Relocate only PSF Python's standard library, never site-packages or user configuration."""
from hashlib import sha256
from pathlib import Path
import plistlib
import subprocess

# python.org macOS universal2, Python 3.15.2. Recheck both pins before upgrading.
FRAMEWORK = Path('/Library/Frameworks/Python.framework/Versions/3.15')
LIBRARY_HASH = '020aed5774ec6ccba7b4522e32c9d11958e6ef83e89030890d04053e443fc2e4'
MANIFEST_HASH = '6e9c9634d31e077dcad1e06a3a836ff1dc985db7eff874d0243911de43786896'
PACKAGES = set('collections compression email encodings html http importlib json logging pathlib '
               're string urllib xml zipfile'.split())
EXTENSIONS = set('_bisect _blake2 _bz2 _codecs_cn _codecs_hk _codecs_jp _codecs_kr _codecs_tw '
                 '_codecs_iso2022 _csv _decimal _elementtree _heapq _hmac _json _lzma _math_integer '
                 '_md5 _multibytecodec _pickle _posixsubprocess _queue _random _scproxy _sha1 _sha2 '
                 '_sha3 _socket _struct _uuid array binascii fcntl grp math mmap pyexpat select '
                 'termios unicodedata zlib'.split())


def verified(path, digest):
    if not path.is_file() or path.is_symlink():
        raise RuntimeError(f'需要 python.org 的 macOS universal2 Python 3.15.2，缺少 {path.name}')
    data = path.read_bytes()
    if sha256(data).hexdigest() != digest:
        raise RuntimeError(f'打包用的 Python 运行库与预期版本不符：{path.name}')
    return data


def selected(path):
    if path.name == 'LICENSE.txt' and len(path.parts) == 1:
        return True
    if path.suffix == '.py':
        return (len(path.parts) == 1 and not path.name.startswith('_sysconfigdata')
                or path.parts[0] in PACKAGES and 'tests' not in path.parts)
    return (path.suffix == '.so' and path.parts[0] == 'lib-dynload'
            and path.name.split('.')[0] in EXTENSIONS)


def install(resources):
    manifest = plistlib.loads(verified(FRAMEWORK / '_CodeSignature/CodeResources', MANIFEST_HASH))['files2']
    root = resources / 'runtime'
    (root / 'bin').mkdir(parents=True)
    (root / 'lib').mkdir()
    library = root / 'lib/libpython.dylib'
    library.write_bytes(verified(FRAMEWORK / 'Python', LIBRARY_HASH))
    exe = root / 'bin/python3'
    # The framework's bin/python3 is a stub that only launches the bundled interpreter.
    interpreter = 'Resources/Python.app/Contents/MacOS/Python'
    exe.write_bytes(verified(FRAMEWORK / interpreter, manifest[interpreter]['hash2'].hex()))
    exe.chmod(0o755)
    binaries = [library, exe]
    for name, meta in sorted(manifest.items()):
        if not name.startswith('lib/python3.15/'):
            continue
        rel = Path(name).relative_to('lib/python3.15')
        if not selected(rel):
            continue
        target = root / name
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(verified(FRAMEWORK / name, meta['hash2'].hex()))
        if target.suffix == '.so':
            binaries.append(target)
    # Change only the two install names on our private copies, then sign inside out.
    for path in (exe, library):
        subprocess.run(['/usr/bin/codesign', '--remove-signature', path], check=True)
    subprocess.run(['/usr/bin/install_name_tool', '-id', '@loader_path/libpython.dylib', library], check=True)
    subprocess.run(['/usr/bin/install_name_tool', '-change', FRAMEWORK / 'Python',
                    '@loader_path/../lib/libpython.dylib', exe], check=True)
    links = subprocess.check_output(['/usr/bin/otool', '-L', *binaries], text=True)
    for line in links.splitlines():
        if line.startswith('\t') and not line.strip().startswith(('/System/Library/', '/usr/lib/', '@loader_path/')):
            raise RuntimeError('运行库仍依赖外部组件：' + line.strip())
    for path in binaries:
        archs = subprocess.check_output(['/usr/bin/lipo', '-archs', path], text=True).split()
        if not {'arm64', 'x86_64'} <= set(archs):
            raise RuntimeError(f'运行库缺少所需架构：{path.name}')
    for path in (library, exe):
        subprocess.run(['/usr/bin/codesign', '-s', '-', '--timestamp=none', path], check=True)
    (root / 'NOTICE.txt').write_text(
        'Includes CPython 3.15.2 from the Python Software Foundation. See lib/python3.15/LICENSE.txt.\n'
        'The Python executable and library were relocated for this bundle. Only a subset of the '
        'standard library is included. No Python source was modified.\n', encoding='utf-8')
    return exe


def check(resources):
    exe = resources / 'runtime/bin/python3'
    script = """
from pathlib import Path
import sys
root = Path(sys.executable).resolve().parents[1]
assert Path(sys.prefix).resolve() == root and Path(sys.exec_prefix).resolve() == root
assert all(Path(p).resolve().is_relative_to(root) for p in sys.path)
sys.path.insert(0, str(root.parent / 'score'))
import local, server, league, archives
assert league.excel(league.experience()).startswith(b'PK')
assert all((server.HERE / 'static' / name).is_file() for name in server.FILES)
"""
    subprocess.run([exe, '-I', '-B', '-S', '-c', script], check=True,
                   cwd=resources, env={'PATH': '/usr/bin:/bin'}, timeout=25)
