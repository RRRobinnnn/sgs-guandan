"""A full, deterministic semester with synthetic pairs, in an isolated scorebook."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from io import BytesIO
from itertools import combinations
from pathlib import Path
import random
import subprocess
import sys
import time

import openpyxl

root = Path(sys.argv[1]) / "Contents/Resources/score" if len(sys.argv)>1 else Path(__file__).resolve().parents[1]/"服务"
sys.path.insert(0,str(root))
from league import Book, excel, standings, uid


def main():
    folder = Path(subprocess.check_output(["/usr/bin/mktemp","-d","/private/tmp/sgs-season.XXXXXXXX"],text=True).strip())
    book = Book(folder)
    tid = book.act(dict(req=uid(),term=book.term()["id"],op="newTerm",name="测试联赛",first=5))
    def apply(op,secret=None,**values):
        return book.act(dict(req=uid(),term=tid,op=op,**values),secret)
    apply("teams",teams=[dict(name=f"队{i:02}",p1=f"学员{i}A",p2=f"学员{i}B") for i in range(16)])
    teamids=[t["id"] for t in book.term(tid)["teams"]]
    start=date(2026,9,1)
    apply("plan",roster=teamids,prior=None,day=start.isoformat())
    calendar=book.term(tid)["calendar"]
    assert len(calendar["rounds"])==15
    expected=Counter()
    attended=Counter()
    opponents=set()
    source=random.Random(53)
    began=time.monotonic()
    def play(m,results):
        secret=book.link(tid,m["id"])
        assert len(book.view(secret=secret)["term"]["teams"])==2
        for j,result in enumerate(results):
            event=dict(req=uid(),term=tid,op="add",desk=m["id"],version=j,result=result,targetDay=m["day"])
            book.act(event,secret)
            if j==2:book.act(event,secret)
        apply("close",secret,desk=m["id"],version=4)
    with ThreadPoolExecutor(max_workers=8) as pool:
        for week in range(15):
            day=(start+timedelta(weeks=week)).isoformat()
            apply("round",calendar=calendar["id"],round=week,pairs=list(range(8)),day=day)
            ds=[m for m in book.term(tid)["desks"] if m["day"]==day]
            assert len(ds)==8
            futures=[]
            for m in ds:
                opponents.add(tuple(sorted((m["a"],m["b"]))))
                results=[]
                for _ in range(4):
                    order=source.sample("AaBb",4)
                    results.append(order[0].upper()+str(order.index(order[0].swapcase())+1))
                    for letter,points in zip(order,(5,3,2,1)):
                        expected[m[letter.lower()]]+=points
                    attended[m["a"]]+=1
                    attended[m["b"]]+=1
                futures.append(pool.submit(play,m,results))
            for future in futures:future.result()
            assert sum(r["points"] for r in standings(book.term(tid),day))==352
    assert opponents==set(combinations(sorted(teamids),2))
    reread=Book(folder).term(tid)
    rows=standings(reread)
    assert len(rows)==16 and len(reread["desks"])==120
    assert all(m["closed"] and len(m["games"])==4 for m in reread["desks"])
    for s in rows:
        t=s["team"]["id"]
        assert s["points"]==expected[t] and s["days"]==15 and s["n"]==attended[t]==60
        assert s["rank"]==1+sum(p>expected[t] for p in expected.values())
    assert sum(expected.values())==5280
    book_xls=openpyxl.load_workbook(BytesIO(excel(reread)),read_only=True,data_only=True)
    detail=list(book_xls.worksheets[1].iter_rows(min_row=3,values_only=True))
    assert len(detail)==480 and len({g[0] for g in detail})==15
    assert sum(g[9]+g[10] for g in detail)==5280
    assert len(list(book_xls.worksheets[0].iter_rows(min_row=3,values_only=True)))==16
    book_xls.close()
    print("PASS 16 pairs | 15 weeks | 120 pairings | 8 concurrent writers | 120 retried deliveries | 480 games | 5280 points | 60 games/team | saved and XLSX read-back")
    print("Seconds",round(time.monotonic()-began,2),"fixture",folder)


if __name__=="__main__":
    main()
