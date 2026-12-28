"""Build a fresh, locally signed macOS application from the score service."""
import json
import os
import re
from pathlib import Path
import plistlib
import shutil
import struct
import subprocess
import sys


HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import runtime

NAME = 'SGS 掼蛋积分板'
RELEASE = json.loads((HERE.parent / 'package.json').read_bytes())
if (not re.fullmatch(r'(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}', RELEASE['version'])
        or type(RELEASE['macBuild']) is not int or RELEASE['macBuild'] <= 0):
    raise RuntimeError('请核对 package.json 的发行版本和 Mac 构建号。')
INFO = dict(
    CFBundleName=NAME, CFBundleDisplayName=NAME,
    CFBundleIdentifier='local.sgs.guandan.scoreboard.preview',
    CFBundleDevelopmentRegion='zh_CN', CFBundlePackageType='APPL',
    CFBundleVersion=str(RELEASE['macBuild']), CFBundleShortVersionString=RELEASE['version'],
    CFBundleLocalizations=['zh-Hans'],
    CFBundleInfoDictionaryVersion='6.0',
    CFBundleExecutable='SGS', CFBundleIconFile='SGS.icns',
    NSPrincipalClass='NSApplication', NSHighResolutionCapable=True,
    LSMultipleInstancesProhibited=True, LSMinimumSystemVersion='13.0',
    NSLocalNetworkUsageDescription='允许同一网络内各桌的手机向这台 Mac 提交掼蛋或德州成绩。',
)


def copy_score(source, target):
    target.mkdir()
    def copy(path, dest):
        if not path.is_file() or path.is_symlink():
            raise RuntimeError(f'缺少运行资源或该路径为符号链接：{path.name}')
        shutil.copyfile(path, dest)
    for name in ('local.py', 'server.py', 'archives.py', 'league.py', 'workbook.py', 'unified.py'):
        copy(source / name, target / name)
    static = source / 'static'
    if static.is_symlink():
        raise RuntimeError('静态目录不能是符号链接。')
    # Use the HTTP server's public allowlist, never copy a source folder wholesale.
    names = subprocess.check_output([sys.executable, '-I', '-B', '-c',
        'import sys; sys.path.insert(0, "."); import server; print(*sorted(server.FILES), sep=chr(10))'],
        cwd=target, text=True, env={'PATH': '/usr/bin:/bin'}).splitlines()
    (target / 'static').mkdir()
    for name in names:
        if (Path(name).name != name or name.startswith('.') or
                Path(name).suffix not in {'.css', '.html', '.js', '.svg', '.jpg', '.png', '.mp4',
                                          '.webp', '.woff2', '.glb', '.txt'}):
            raise RuntimeError('发现非公开界面资源。')
        copy(static / name, target / 'static' / name)


def chunk(tag, content):
    return struct.pack('>4sI', tag, 8 + len(content)) + content


def icon_set(work, resources):
    # Pack the ten PNG representations directly, without a window-server dependency.
    icons = work / 'images'
    icons.mkdir()
    subprocess.run([work / 'icon', resources / 'score/static/mark.svg', icons], check=True)
    kinds = [(16, b'icp4', b'ic11'), (32, b'icp5', b'ic12'), (128, b'ic07', b'ic13'),
             (256, b'ic08', b'ic14'), (512, b'ic09', b'ic10')]
    body = b''
    for size, regular, retina in kinds:
        for suffix, kind in [('', regular), ('@2x', retina)]:
            body += chunk(kind, (icons / f'icon_{size}x{size}{suffix}.png').read_bytes())
    (resources / 'SGS.icns').write_bytes(chunk(b'icns', body))


def build(source, output, work):
    app = work / output.name
    resources = app / 'Contents/Resources'
    tools = app / 'Contents/MacOS'
    resources.mkdir(parents=True)
    tools.mkdir()
    (app / 'Contents/Info.plist').write_bytes(plistlib.dumps(INFO))
    copy_score(source, resources / 'score')
    public_key = HERE.parent / '更新/public-key.txt'
    if public_key.is_symlink() or not public_key.is_file():
        raise RuntimeError('缺少更新验签公钥。')
    shutil.copyfile(public_key, resources / 'public-key.txt')
    runtime.install(resources)
    runtime.check(resources)
    swift = ['/usr/bin/swiftc', '-swift-version', '5', '-module-cache-path', work / 'cache']
    sources = [HERE / f for f in ('main.swift', 'Board.swift', 'LocalService.swift', 'AI.swift',
        'CredentialStore.swift', 'Analysis.swift', 'ServiceCheck.swift', 'UpdateCore.swift',
        'UpdateTransfer.swift', 'Updates.swift', 'InstallUpdate.swift')]
    slices = []
    for arch in ('arm64', 'x86_64'):
        slices.append(work / arch)
        subprocess.run(swift + ['-target', f'{arch}-apple-macosx13.0', '-O', *sources,
                                '-o', slices[-1]], check=True)
    subprocess.run(['/usr/bin/lipo', '-create', *slices, '-output', tools / 'SGS'], check=True)
    subprocess.run(swift + [HERE / 'icon.swift', '-o', work / 'icon'], check=True)
    icon_set(work, resources)
    subprocess.run(['/usr/bin/codesign', '--sign', '-', '--timestamp=none', app], check=True)
    subprocess.run(['/usr/bin/codesign', '--verify', '--strict', '--deep', app], check=True)
    # copytree creates the top-level folder exclusively and refuses existing destinations.
    shutil.copytree(app, output, copy_function=shutil.copy)
    subprocess.run(['/usr/bin/codesign', '--verify', '--strict', '--deep', output], check=True)
    runtime.check(output / 'Contents/Resources')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('用法：build.sh 服务源码目录 新的.app路径')
    source, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).absolute()
    if output.suffix != '.app' or os.path.lexists(output) or source in output.resolve().parents:
        sys.exit('请在服务源码目录外指定一个全新的 .app 路径。')
    required = [source / 'local.py', source / 'static/index.html', HERE / 'AI.swift', source / 'static/mark.svg']
    if not all(p.is_file() and not p.is_symlink() for p in required):
        sys.exit('缺少 local.py、static/index.html、AI.swift 或 static/mark.svg。')
    work = Path(subprocess.check_output(['/usr/bin/mktemp', '-d'], text=True).strip())
    try:
        build(source, output, work)
    finally:
        shutil.rmtree(work)
    print(output)
