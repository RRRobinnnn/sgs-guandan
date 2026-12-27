#!/bin/bash
set -eu
if [ "$#" -gt 1 ]; then
  printf '%s\n' '用法：test_analysis.sh [analysis.json]' >&2
  exit 2
fi
unset OPENAI_API_KEY DEEPSEEK_API_KEY
base="$(cd "$(dirname "$0")/.." && pwd)"
run="$(/usr/bin/mktemp -d)"
/usr/bin/swiftc -swift-version 5 -D SGS_OFFLINE_TEST -module-cache-path "$run/cache" \
  "$base/启动器/AI.swift" "$base/启动器/Analysis.swift" "$base/启动器/CredentialStore.swift" \
  "$base/测试/test_analysis.swift" -o "$run/analysis"
exec "$run/analysis" "$@"
