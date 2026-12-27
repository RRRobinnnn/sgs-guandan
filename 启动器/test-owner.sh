#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
work="$(/usr/bin/mktemp -d)"
trap '/usr/bin/python3 -I -B -c "import sys,shutil;shutil.rmtree(sys.argv[1])" "$work"' EXIT
/usr/bin/swiftc -swift-version 5 -warnings-as-errors -D SGS_OFFLINE_TEST -module-cache-path "$work/cache" \
    检查/main.swift Board.swift LocalService.swift AI.swift Analysis.swift CredentialStore.swift ServiceCheck.swift \
    -o "$work/check"
mkdir "$work/fixture"
"$work/check" "$work/fixture" "$@"
