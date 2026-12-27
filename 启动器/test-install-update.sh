#!/bin/bash
# Exercise the release installer using a synthetic identifier and no real league or user settings.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
work=$(/usr/bin/mktemp -d)
work=$(cd "$work" && pwd -P)
cleanup() {
    /usr/bin/python3 -I -B - "$work" <<'PY'
import os, pathlib, shutil, sys
root = pathlib.Path(sys.argv[1])
if any(os.path.ismount(d) for d in root.rglob("image")):
    sys.exit("仍有已挂载的测试映像，保留临时目录。")
shutil.rmtree(root)
PY
}
trap cleanup EXIT
/usr/bin/swiftc -warnings-as-errors -swift-version 5 -D SGS_INSTALL_FIXTURE -module-cache-path "${CLANG_MODULE_CACHE_PATH:-$work/cache}" \
    "$here/InstallUpdate.swift" "$here/../测试/InstallUpdateTests.swift" -o "$work/SGS"
cd "$work"
/usr/bin/python3 -I -B - <<'PY'
import hashlib, os, pathlib, plistlib, shutil, subprocess, time
from pathlib import Path
root = Path.cwd()
def fixture(folder, mode, version):
    app = folder / 'SGS 掼蛋积分板.app'
    data = app / 'Contents'
    (data / 'MacOS').mkdir(parents=True)
    (data / 'Resources').mkdir()
    (data / 'Resources' / 'asset.txt').write_text('hello')
    shutil.copy(root/'SGS', data/'MacOS'/'SGS')
    info = dict(CFBundleExecutable='SGS', CFBundlePackageType='APPL',
        CFBundleIdentifier='local.sgs.guandan.install.fixture' if mode!='alien' else 'local.sgs.guandan.alien',
        CFBundleShortVersionString=version, CFBundleVersion='3', LSMultipleInstancesProhibited=True,
        SGSFixture=mode, LSUIElement=True)
    (data/'Info.plist').write_bytes(plistlib.dumps(info))
    subprocess.run(['/usr/bin/codesign', '--sign', '-', '--timestamp=none', app], check=True)
    return app
def image(mode):
    source = root/mode
    app = fixture(source, mode, '1.10.0')
    if mode=='broken': (app/'Contents/Resources/asset.txt').write_text('tampered')
    if mode=='link': (app/'Contents/Resources/shortcut').symlink_to('asset.txt')
    disk = root/(mode+'.dmg')
    subprocess.run(['/usr/bin/hdiutil','create','-quiet','-format','UDZO','-fs','HFS+',
                    '-volname','演练图像','-srcfolder',source,disk],check=True,timeout=60)
    return disk,hashlib.sha256(disk.read_bytes()).hexdigest()
good,digest=image('updated')
app0=fixture(root/'master','original','1.9.0')
assert subprocess.run([app0/'Contents/MacOS/SGS','--sgs-install-update'],timeout=5).returncode==11
def case(test, action, *bundle, version='1.10.0', expected=None):
    directory = root / ("积分板 升级 ' " + test)
    directory.mkdir()
    app = directory / 'SGS 改了名字.app'
    shutil.copytree(app0, app)
    marker = directory/'launched'
    sentinel = directory / '数据保留'
    sentinel.write_bytes(b'unchanged')
    disk,checksum = bundle or (good,digest)
    exe = app / 'Contents/MacOS/SGS'
    subprocess.run([exe, action, disk, version, checksum], check=True, timeout=40)
    if expected:
        for _ in range(200):
            if marker.exists() and not list(directory.glob('.sgs-update-*')): break
            time.sleep(.1)
        assert marker.exists(), (test, 'no restart', list(directory.iterdir()))
        assert marker.read_text() == expected
    assert not list(directory.glob('.sgs-update-*')), (test, 'stale stage')
    assert plistlib.loads((app/'Contents/Info.plist').read_bytes())['SGSFixture'] == (expected or 'original')
    assert sentinel.read_bytes() == b'unchanged'
    subprocess.run(['/usr/bin/codesign','--verify','--deep','--strict',app], check=True)
    print("PASS",test,flush=True)
case('restart','install',expected='updated')
case('cancel','discard')
case('digest','refuse',good,'0'*64)
case('version','refuse',version='1.10.1')
case('downgrade','refuse',version='1.8.0')
case('identifier','refuse',*image('alien'))
case('signature','refuse',*image('broken'))
case('symlink','refuse',*image('link'))
case('occupied','busy')
case('failed launch','install',*image('crash'),expected='original')
case('stage modified','tamper',expected='original')
PY
