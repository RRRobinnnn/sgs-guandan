#!/bin/bash
# Exercise production HTML, JS, images and isolated scoring service in an invisible window.
set -euo pipefail
cd "$(dirname "$0")"
work="$(/usr/bin/mktemp -d)"
trap '/usr/bin/python3 -I -B -c "import sys,shutil;shutil.rmtree(sys.argv[1])" "$work"' EXIT
unset OPENAI_API_KEY DEEPSEEK_API_KEY
/usr/bin/python3 -I -B - "$work" <<'PY'
from pathlib import Path
import sys
sys.path.insert(0, str(Path.cwd()))
import package, runtime
root=Path(sys.argv[1])
package.copy_score(Path('../服务').resolve(),root/'score')
runtime.install(root)
sys.path.insert(0,str(root/'score'))
from league import Book
(root/'data').mkdir()
Book(root/'data',demo=True)
page=root/'score/static/index.html'
html=page.read_text('utf-8')
policy="""<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob:; connect-src 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'none'; form-action 'none'">"""
assert '<head>' in html
page.write_text(html.replace('<head>','<head>'+policy,1),encoding='utf-8')
PY
/usr/bin/swiftc -swift-version 5 -warnings-as-errors -D SGS_OFFLINE_TEST -module-cache-path "$work/cache" \
    画布检查/main.swift Board.swift LocalService.swift AI.swift Analysis.swift CredentialStore.swift ServiceCheck.swift \
    -o "$work/check"
"$work/check" "$work"
/usr/bin/python3 -I -B - "$work" <<'PY'
from pathlib import Path
import sys, json, zipfile
root=Path(sys.argv[1])
for i in (2,3):
    with zipfile.ZipFile(root/f'out-{i}.xlsx') as book:
        assert 'xl/workbook.xml' in book.namelist() and book.testzip() is None
backup=json.loads((root/'out-4.json').read_text('utf-8'))
assert backup['format']=='SGS-guandan-term-1' and backup['term']['desks']
print('PASS local/online XLSX integrity and backup schema')
PY
