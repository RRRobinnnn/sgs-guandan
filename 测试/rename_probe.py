"""Old and new service on exactly the same four hands, or on a disposable local copy."""
import sys
from pathlib import Path
import json
import shutil
import tempfile
from io import BytesIO
from zipfile import ZipFile

sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
from league import Book, Problem, uid, standings, excel

def main(tmp):
    if len(sys.argv) > 2:
        shutil.copyfile(sys.argv[2], Path(tmp)/"scorebook-v1.json")
    b = Book(tmp)
    tid = b.term()["id"]
    def act(op, **body):
        return b.act(dict(req=uid(),op=op,term=tid,**body))
    if len(sys.argv) < 3:
        tid = act("newTerm",first=5,name="更名对照")
        act("teams",teams=[dict(p1="甲",p2="乙",name="甲乙"),dict(p1="丙",p2="丁",name="丙丁")])
        a,c = b.term()["teams"]
        act("open",a=a["id"],b=c["id"],day="2026-10-31",number=1)
        act("batch",desk=b.term()["desks"][0]["id"],version=0,results=["A2","B3","A4","B2"])
    original = b.term()
    m = next(x for x in original["desks"] if not x["closed"] and x["games"])
    a = next(t for t in original["teams"] if t["id"]==m["a"])
    secret=b.link(tid,m["id"])
    def scores(t):
        return [(r["team"]["id"],r["n"],r["points"],r["rank"]) for r in standings(t)]
    checks={}
    def rename(t):
        try:
            act("rename",team=t["id"],before=t,values=dict(name=t["name"],p1="测试青禾",p2="测试西川"))
            return True
        except Problem:
            return False
    checks["open_edit"]=rename(a)
    checks["same_score"]=scores(b.term())==scores(original)
    checks["same_games_dates_opponents"]=all(b.term()["desks"][i][k]==x[k] for i,x in enumerate(original["desks"]) for k in ("a","b","id","games","number","day"))
    checks["same_version"]=next(x for x in b.term()["desks"] if x["id"]==m["id"])["version"]==m["version"]
    try:
        new=b.view(secret=secret,after=str(m["version"]))
        checks["live_refresh"]=any(t["p1"]=="测试青禾" and t["p2"]=="测试西川" for t in new.get("term",{}).get("teams",[]))
    except Problem:
        checks["live_refresh"]=False
    try:
        act("rename",team=a["id"],before=a,values=dict(name=a["name"],p1="过期更正",p2="乙"))
        checks["stale_rejected"]=False
    except Problem:
        checks["stale_rejected"]=True
    try:
        act("rename",team=a["id"],before=next(t for t in b.term()["teams"] if t["id"]==a["id"]),values=dict(name=a["name"],p1="重名",p2="重名"))
        checks["duplicates_rejected"]=False
    except Problem:
        checks["duplicates_rejected"]=True
    reopened=Book(tmp).term()
    checks["relaunch"]=any(t["id"]==a["id"] and t["p1"]=="测试青禾" and t["p2"]=="测试西川" for t in reopened["teams"])
    with ZipFile(BytesIO(excel(reopened))) as doc:
        sheets = (1,2,3) if any(r["team"]["id"]==a["id"] for r in standings(reopened)) else (2,3)
        checks["excel"]=all(all(s.encode() in doc.read("xl/worksheets/sheet%d.xml"%i) for s in ("测试青禾","测试西川")) for i in sheets)
    act("close",desk=m["id"],version=next(x for x in reopened["desks"] if x["id"]==m["id"])["version"])
    changed=next(t for t in b.term()["teams"] if t["id"]==a["id"])
    try:
        act("rename",team=a["id"],before=changed,values=dict(name=changed["name"],p1="封桌甲",p2="封桌乙"))
        checks["closed_edit"]=True
    except Problem:
        checks["closed_edit"]=False
    print(json.dumps({"checks":checks},ensure_ascii=False))

with tempfile.TemporaryDirectory() as tmp:
    main(tmp)
