#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work="$(/usr/bin/mktemp -d)"
trap '/usr/bin/python3 -I -B -c "import sys,shutil;shutil.rmtree(sys.argv[1])" "$work"' EXIT
/usr/bin/swiftc -swift-version 5 -warnings-as-errors -D SGS_UPDATE_TEST -module-cache-path "$work/cache" \
    启动器/UpdateCore.swift 启动器/UpdateTransfer.swift 测试/TestUpdates.swift -o "$work/offline"
"$work/offline" "$work"
