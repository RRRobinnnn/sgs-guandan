#!/bin/bash
# Simulate loading and editing a format-1 scorebook, always under a private temporary folder.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
work="$(/usr/bin/mktemp -d)"
trap '/usr/bin/python3 -I -B -c "import sys,shutil;shutil.rmtree(sys.argv[1])" "$work"' EXIT
if [ "$#" = 1 ]; then
    app="$(cd "$1" && pwd -P)"
    /usr/bin/codesign --verify --strict --deep "$app"
    resources="$app/Contents/Resources"
    /usr/bin/python3 -I -B - "$app" "$here" <<'PY'
import sys,plistlib,json
from pathlib import Path
root=Path(sys.argv[1])/'Contents'
info=plistlib.loads((root/'Info.plist').read_bytes())
assert info['CFBundleIdentifier']=='local.sgs.guandan.scoreboard.preview'
release=json.loads((Path(sys.argv[2]).parent/'package.json').read_bytes())
assert (info['CFBundleShortVersionString'],info['CFBundleVersion'])==(release['version'],str(release['macBuild']))
assert (root/'Resources/public-key.txt').read_bytes()==(Path(sys.argv[2]).parent/'更新/public-key.txt').read_bytes()
parts=Path(sys.argv[2]).parts
markers=['/private/var/folders/', '/var/folders/']
if parts[1]=='Users':
    markers.append('/Users/'+parts[2]+'/')
needles=[t.encode(enc) for t in markers for enc in ('utf-8','utf-16-le','utf-16-be')]
count=0
for entry in root.rglob('*'):
    assert not entry.is_symlink(), 'unexpected symlink'
    if entry.is_file():
        assert entry.name not in ('owner.access','scorebook-v1.json','.env')
        assert not any(p in entry.parts for p in ('site-packages','__pycache__'))
        content=entry.read_bytes()
        assert not any(marker in content for marker in needles), 'local path found in packaged file'
        count+=1
print('PASS build ID, resource and personal path check:',count,'files')
PY
elif [ "$#" = 0 ]; then
    resources="$work/Resources"
    mkdir "$resources"
    cd "$here"
    /usr/bin/python3 -I -B - "$resources" <<'PY'
import sys
from pathlib import Path
sys.path.insert(0,str(Path.cwd()))
import runtime,package
root=Path(sys.argv[1])
package.copy_score(Path('../服务').resolve(),root/'score')
runtime.install(root)
PY
else
    echo "Usage: bash test-upgrade.sh [candidate.app]" >&2
    exit 2
fi
cd "$work"
/usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=zh_CN.UTF-8 \
    "$resources/runtime/bin/python3" -I -B -S - "$resources/score" <<'PY'
from pathlib import Path
import base64, json, subprocess, sys
score=Path(sys.argv[1])
runtime=score.parent/'runtime'
assert all(Path(p).resolve().is_relative_to(runtime.resolve()) for p in sys.path)
sys.path.insert(0,str(score))
import league
term=league.experience()
term.pop('calendar',None)
term.update(name='合成旧学期',demo=False)
for desk in term['desks']:
    desk.pop('labels',None)
term['desks'][-1]['closed']=False
legacy={'format':1,'terms':[term],'rev':57,'selected':term['id']}
data=Path.cwd()/'SGSGuandan/MVP'
data.mkdir(parents=True)
source=data/'scorebook-v1.json'
original=json.dumps(legacy,ensure_ascii=False).encode()
source.write_bytes(original)
def ask(*requests):
    p=subprocess.run([sys.executable,'-I','-B','-S','-u',str(score/'local.py'),'--data-dir',str(data)],
                     input=b''.join(json.dumps({'path':path,'body':body,'secret':None}).encode()+b'\n'
                                    for path,body in requests),
                     cwd=score,capture_output=True,check=True,timeout=20)
    replies=[json.loads(line) for line in p.stdout.splitlines()]
    assert len(replies)==len(requests) and all(r['ok'] for r in replies)
    return [r['data'] for r in replies]
view,export=ask(('read',None),('archive/export',{'term':term['id']}))
assert source.read_bytes()==original
assert view['rev']==57 and view['term']==term
archive=json.loads(base64.b64decode(export['base64']))
assert archive['format']=='SGS-guandan-term-1' and archive['term']==term
last=term['desks'][-1]
change=dict(op='add',result='B3',term=term['id'],desk=last['id'],version=last['version'],req='abcd'*8)
new,=ask(('write',change))
again,=ask(('read',None))
assert new['rev']==58 and again['term']==new['term']
assert again['term']['teams']==term['teams'] and again['term']['desks'][:-1]==term['desks'][:-1]
desk=again['term']['desks'][-1]
assert desk['games'][:-1]==last['games'] and desk['games'][-1]['result']=='B3'
assert json.loads((data/'snapshots/previous.json').read_bytes())==legacy
print('PASS isolated v1 read, no startup rewrite, archive, new score, snapshot and restart')
PY
