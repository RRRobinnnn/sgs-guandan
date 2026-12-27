#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work="$(/usr/bin/mktemp -d)"
/usr/bin/swiftc -swift-version 5 -warnings-as-errors -D SGS_UPDATE_TEST -D SGS_INSTALL_FIXTURE \
    -module-cache-path "${CLANG_MODULE_CACHE_PATH:-$work/cache}" \
    启动器/UpdateCore.swift 启动器/UpdateTransfer.swift 启动器/Updates.swift 启动器/InstallUpdate.swift \
    测试/CheckUpdateWindow.swift -o "$work/SGS"
cd "$work"
/usr/bin/python3 -I -B - <<'PY'
import os, pathlib, plistlib, shutil, subprocess, time
from pathlib import Path
root=Path.cwd()
def fixture(folder, version):
    app=folder/'SGS 掼蛋积分板.app'
    data=app/'Contents'
    (data/'MacOS').mkdir(parents=True)
    (data/'Resources').mkdir()
    shutil.copy(root/'SGS',data/'MacOS'/'SGS')
    info=dict(CFBundleExecutable='SGS',CFBundlePackageType='APPL',
              CFBundleIdentifier='local.sgs.guandan.install.fixture',
              CFBundleShortVersionString=version,CFBundleVersion='3',
              LSMultipleInstancesProhibited=True,LSUIElement=True)
    (data/'Info.plist').write_bytes(plistlib.dumps(info))
    return app
def sign(app):
    subprocess.run(['/usr/bin/codesign','--sign','-','--timestamp=none',app],check=True)
new=fixture(root/'new','1.1.0')
sign(new)
subprocess.run(['/usr/bin/hdiutil','create','-quiet','-format','UDZO','-fs','HFS+','-volname','更新菜单演练',
                '-srcfolder',new.parent,root/'fixture.dmg'],check=True,timeout=60)
subprocess.run([root/'SGS','create',root],check=True)
old=fixture(root,'1.0.9')
shutil.copy(root/'public-key.txt',old/'Contents/Resources')
sign(old)
subprocess.run([old/'Contents/MacOS/SGS','-SGSAutomaticUpdates','YES'],check=True,timeout=105)
for _ in range(300):
    if (root/'new-version').exists() and not list(root.glob('.sgs-update-*')): break
    time.sleep(.1)
assert (root/'new-version').read_text()=='1.1.0'
assert not list(root.glob('.sgs-update-*'))
print('PASS startup check, pending protection, defer, cancellation, signed DMG and restart through the actual Mac update UI')
time.sleep(1)
os.chdir(root.parent)
shutil.rmtree(root)
PY
