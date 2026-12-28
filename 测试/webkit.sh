#!/bin/bash
# bash 测试/webkit.sh [--display] [candidate.app]
# Omit the app to test current sources. --display uses WebKit's unmodified animation clock.
set -euo pipefail
mode="--hidden"
if [ "${1:-}" = "--display" ]; then mode="--display"; shift; fi
[ "$#" -le 1 ] || exit 2
unset OPENAI_API_KEY DEEPSEEK_API_KEY
bundle=""
if [ "$#" = 1 ]; then bundle="$(cd "$1" && pwd -P)"; fi
source_dir="$(cd "$(dirname "$0")/.." && pwd)"
run_dir="$(/usr/bin/mktemp -d)"
printf 'WebKit fixture directory %s\n' "$run_dir"
cd "$source_dir"
fixture="$run_dir/fixture.app"
# Serve only from an isolated copy. No scorebook, system Keychain or external origins.
/usr/bin/python3 -I -B - "$fixture" "$bundle" <<'PY'
from pathlib import Path
import shutil, sys
root=Path(sys.argv[1])/'Contents/Resources'
root.mkdir(parents=True)
sys.path.insert(0,str(Path('启动器').resolve()))
import package, runtime
if sys.argv[2]:
    original=Path(sys.argv[2])/'Contents/Resources'
    for folder in ('score','runtime'):
        shutil.copytree(original/folder,root/folder,copy_function=shutil.copy)
else:
    package.copy_score(Path('服务').resolve(),root/'score')
    runtime.install(root)
sys.path.insert(0,str(root/'score'))
from league import Book
data=Path(sys.argv[1]).parent/'fixture-book'
data.mkdir()
Book(data)
page=root/'score/static/index.html'
html=page.read_text('utf-8')
assert '<head>' in html
policy="""<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob:; connect-src 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'none'; form-action 'none'">"""
page.write_text(html.replace('<head>','<head>'+policy,1),encoding='utf-8')
with (root/'score/server.py').open('a',encoding='utf-8') as service:
    service.write('\n# No host network addresses in the invitation fixture.\naddresses = lambda: []\n')
PY
/usr/bin/swiftc -swift-version 5 -D SGS_OFFLINE_TEST -module-cache-path "$run_dir/cache" \
   启动器/AI.swift 启动器/Analysis.swift 启动器/CredentialStore.swift 启动器/ServiceCheck.swift \
   测试/原生窗口/main.swift 启动器/Board.swift 启动器/LocalService.swift -o "$run_dir/check"
exec "$run_dir/check" "$fixture" "$run_dir" "$mode"
