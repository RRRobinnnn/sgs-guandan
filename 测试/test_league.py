from concurrent.futures import ThreadPoolExecutor
import itertools
from io import BytesIO
from datetime import datetime
import json
from pathlib import Path
import sys
import tempfile
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "服务"))
from league import Book, Problem, uid, score, excel, standings, today


class Scoring(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.book = Book(self.temp.name)
        self.t = self.book.term()["id"]
        self.m = self.term["desks"][-2]["id"]
        self.alt = self.term["desks"][-1]["id"]

    @property
    def term(self):
        return self.book.term(self.t)

    def desk(self, mid=None):
        return next(m for m in self.term["desks"] if m["id"] == (mid or self.m))

    def apply(self, op, phone=None, **data):
        return self.book.act(dict(req=uid(), op=op, term=self.t, **data), phone)

    def do(self, op, mid=None, phone=None, **data):
        desk = self.desk(mid)
        return self.apply(op, phone, desk=desk["id"], version=desk["version"], **data)

    def test_all_orders(self):
        for first in [4, 5, 6]:
            pieces = [first, 3, 2, 1]
            for path in itertools.permutations("aAbB"):
                side = path[0].upper()
                mate = path.index(path[0].swapcase()) + 1
                expected = tuple(sum(p for p, member in zip(pieces, path) if member.upper() == s) for s in "AB")
                self.assertEqual(score(first, side + str(mate)), expected)
            for bad in ["A1", "B5", "a2", "B4\n", "", None, 2, [], {}]:
                with self.assertRaises(Problem):
                    score(first, bad)

    def test_examples_and_day(self):
        self.do("batch", results=["A2", "B3", "A4", "B2"])
        self.do("batch", self.alt, results=["A4", "A4", "A4", "B3"])
        for first, expected in [(4, [19,21,19,21]), (5, [21,23,22,22]), (6, [23,25,25,23])]:
            self.apply("rule", first=first)
            rows = standings(self.term, today())
            self.assertEqual([next(r["points"] for r in rows if r["team"]==t) for t in self.term["teams"]], expected)
            self.assertEqual(sum(r["points"] for r in standings(self.term)), 16*(6+first))
            for r in rows:
                self.assertEqual(r["rank"], 1+sum(other["points"]>r["points"] for other in rows))
                self.assertEqual(r["n"], r["wins"]+r["draws"]+r["losses"])
        self.assertEqual([r["days"] for r in standings(self.term)], [2]*4)
        with self.assertRaises(Problem):
            self.do("batch", results=["A2", "B3", "A4", "B2"])
        with self.assertRaises(Problem):
            self.do("batch", results=["A2", "B3", "A4", "B2", "A5"])
        self.assertEqual(len(self.desk()["games"]), 4)

    def test_dual_table(self):
        ids=[self.m,self.alt]
        keys=[self.book.link(self.t, i) for i in ids]
        def send(i):
            j=i%2
            try:
                self.book.act(dict(req=uid(),op="add",term=self.t,desk=ids[j],version=0,result=["A2","B3"][j]),keys[j])
                return 200
            except Problem as e:
                return e.status
        with ThreadPoolExecutor(max_workers=10) as jobs:
            outcomes=list(jobs.map(send,range(40)))
        self.assertEqual(outcomes.count(200),2)
        self.assertEqual(outcomes.count(409),38)
        for i in range(2):
            snap=self.book.view(secret=keys[i])
            self.assertEqual(len(snap["term"]["teams"]),2)
            self.assertEqual(len(snap["term"]["desks"]),1)
            self.assertNotIn("terms",snap)
            self.assertEqual(snap["term"]["desks"][0]["games"][0]["result"],["A2","B3"][i])
            with self.assertRaises(Problem):
                self.do("void",ids[1-i],keys[i],game=self.desk(ids[1-i])["games"][0]["id"])
            with self.assertRaises(Problem):
                self.apply("rule",keys[i],first=6)
        same=dict(req=uid(),term=self.t,desk=self.m,op="add",version=1,result="A3")
        self.book.act(same,keys[0])
        self.book.act(same,keys[0])
        self.assertEqual(len(self.desk()["games"]),2)
        with self.assertRaises(Problem):
            self.book.act(dict(same,result="B2"),keys[0])
        self.do("close",phone=keys[0])
        with self.assertRaises(Problem):
            self.do("add",phone=keys[0],result="B2")
        self.do("reopen")
        with self.assertRaises(Problem):
            self.book.view(secret=keys[0])
        self.assertNotIn(keys[0],self.book.file.read_text())

    def test_members_after_invite_and_valid_time(self):
        for desk in self.term["desks"][:2]:
            self.assertEqual([datetime.fromisoformat(g["time"]).strftime("%H:%M") for g in desk["games"]],
                             ["16:38","16:46","16:54","17:02"])
        self.t=self.apply("newTerm",name="空桌测试",first=5)
        self.apply("teams",teams=[dict(name="一",p1="甲",p2="乙"),dict(name="二",p1="丙",p2="丁")])
        a,b=self.term["teams"]
        self.apply("open",a=a["id"],b=b["id"],day=today(),number=3)
        self.m=self.term["desks"][0]["id"]
        old=self.book.link(self.t,self.m)
        self.apply("rename",team=a["id"],before=a,values=dict(name="一",p1="甲",p2="甲的搭档"))
        self.assertEqual(self.book.view(secret=old)["term"]["teams"][0]["p2"],"甲的搭档")
        self.do("close")
        self.apply("rename",team=a["id"],before=self.term["teams"][0],values=dict(name="一",p1="甲",p2="乙"))
        with self.assertRaises(Problem):
            self.book.view(secret=old)

    def test_fix_recover_rerank(self):
        self.do("add", result="B2")
        game=self.desk()["games"][0]["id"]
        self.do("edit",game=game,result="A4")
        self.assertEqual([r["points"] for r in standings(self.term,today())],[6,5])
        self.do("void",game=game)
        self.assertEqual(standings(self.term,today()),[])
        self.do("restore",game=game)
        self.assertEqual(standings(self.term,today())[0]["points"],6)
        reopened=Book(self.temp.name)
        self.assertEqual(self.book.data,reopened.data)
        self.assertFalse(self.book.file.with_suffix(".pending").exists())
        self.assertIsNone(ZipFile(BytesIO(excel(self.term))).testzip())

    def test_terms_opponents_and_lock(self):
        self.t=self.apply("newTerm",name="另一学期",first=5)
        self.assertFalse(self.term["demo"])
        self.assertFalse(self.term["teams"])
        self.apply("teams", teams=[dict(p1="Amy",p2="K",name="AB"),dict(p1="小白",p2="小黑",name="CD"),dict(p1="圆",p2="方",name="EF")])
        a,b,c=self.term["teams"]
        for p in ["Amy","ＡＭＹ","A   MY"]:
            with self.assertRaises(Problem):
                self.apply("teams",teams=[dict(name="D",p1="F",p2="G"),dict(name="C",p1=p,p2="B")])
        self.assertEqual(len(self.term["teams"]),3)
        def sit(x,y,num=1,day="2026-10-03"):
            self.apply("open",a=x["id"],b=y["id"],number=num,day=day)
        for invalid in ["2026-02-29","2026-09-31","01-01","1200-01-01","2026-1-1"]:
            with self.assertRaises(Problem):
                sit(a,b,day=invalid)
        with self.assertRaises(Problem):
            sit(a,a)
        sit(a,b)
        self.m=self.term["desks"][0]["id"]
        self.do("add",result="A4")
        with self.assertRaises(Problem):
            self.apply("rule",first=4)
        self.apply("rename",team=a["id"],before=a,values=dict(name="新名字",p1="小 Amy",p2="K"))
        with self.assertRaises(Problem):
            self.apply("rename",team=a["id"],before=a,values=dict(name="旧窗口",p1="Amy",p2="K"))
        self.assertEqual(self.term["teams"][0]["p1"], "小 Amy")
        with self.assertRaises(Problem):
            sit(a,c,2)
        self.do("close")
        sit(a,c)
        self.do("add",self.term["desks"][-1]["id"],result="B2")
        self.assertEqual([r["points"] for r in standings(self.term)],[9,8,5])
        self.assertEqual([r["team"]["name"] for r in standings(self.term)],["新名字","EF","CD"])
        new=self.apply("newTerm",name="又一学期",first=4,copy=True)
        self.assertEqual(len(self.book.term(new)["teams"]),3)
        self.assertFalse(standings(self.book.term(new)))
        self.assertEqual(len(self.term["desks"]),2)
        self.assertNotEqual(self.term["teams"][0]["id"],self.book.term(new)["teams"][0]["id"])

    def test_write_failure_rollback(self):
        data=self.book.data
        def fail(*args):
            raise OSError("synthetic disk full")
        self.book.save=fail
        with self.assertRaises(OSError):
            self.do("add",result="A2")
        self.assertEqual(self.book.data,data)
        self.assertEqual(Book(self.temp.name).data,data)


if __name__=="__main__":
    unittest.main()
