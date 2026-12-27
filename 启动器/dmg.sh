#!/bin/bash
# Create a fresh distribution image. The Applications entry is a link, never an install target.
set -euo pipefail
if [ "$#" -ne 2 ]; then
    printf '%s\n' '用法: bash dmg.sh 服务源码目录或已构建的.app 新的.dmg路径' >&2
    exit 2
fi
here="$(cd "$(dirname "$0")" && pwd -P)"
case "$2" in /*) out="$2";; *) out="$PWD/$2";; esac
case "$out" in *.dmg) ;; *) echo '输出路径需要以 .dmg 结尾。' >&2; exit 2;; esac
if [ -e "$out" ] || [ -L "$out" ] || [ ! -d "$(dirname "$out")" ]; then
    echo '请指定已有目录中的全新 .dmg 文件名。' >&2
    exit 2
fi
work="$(/usr/bin/mktemp -d)"
cleanup() {
    /usr/bin/python3 -I -B -c 'import sys, shutil; shutil.rmtree(sys.argv[1])' "$work"
}
trap cleanup EXIT
stage="$work/image"
app="$stage/SGS 掼蛋积分板.app"
mkdir "$stage"
case "$1" in
    *.app) /usr/bin/ditto --norsrc --noextattr --noqtn "$1" "$app";;
    *) /bin/bash "$here/build.sh" "$1" "$app";;
esac
/usr/bin/codesign --verify --strict --deep "$app"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$(/usr/bin/plutil -extract version raw "$here/../package.json")"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app/Contents/Info.plist")" = "$(/usr/bin/plutil -extract macBuild raw "$here/../package.json")"
cmp "$here/../更新/public-key.txt" "$app/Contents/Resources/public-key.txt"
test -x "$app/Contents/Resources/runtime/bin/python3"
ln -s /Applications "$stage/Applications"
/usr/bin/hdiutil create -format UDZO -fs HFS+ -volname 'SGS 掼蛋积分板' \
    -srcfolder "$stage" "$work/release.dmg"
/usr/bin/hdiutil verify -quiet "$work/release.dmg"
/usr/bin/python3 -I -B -c 'from pathlib import Path
import shutil, sys
with Path(sys.argv[1]).open("rb") as source, Path(sys.argv[2]).open("xb") as dest:
    shutil.copyfileobj(source, dest)' "$work/release.dmg" "$out"
/usr/bin/shasum -a 256 "$out"
