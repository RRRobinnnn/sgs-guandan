"""Independent league and Mac archive checks with isolated, synthetic tables."""
from datetime import date, timedelta
import base64
import itertools
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"服务"))
from league import Book, Problem, draw_calendar, standings, today, uid
from local import perform
from server import Hub


def active_count(term):
    return sum(not g["void"] for m in term["desks"] for g in m["games"])


class Term(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.hub = Hub(self.temp.name,None)
        self.addCleanup(self.hub.close)
        self.book = self.hub.book
        self.id = self.book.term()["id"]

    def command(self, action, **data):
        return perform(self.hub, {"path":"archive/"+action,"body":data})

    def write(self, op, **data):
        self.id=self.book.act(dict(op=op,term=self.id,req=uid(),**data))

    def create(self,n):
        self.write("newTerm",name="联赛",first=5)
        for start in range(0,n,100):
            self.write("teams",teams=[dict(name=f"队伍{i}",p1=f"A{i}",p2=f"B{i}") for i in range(start,min(n,start+100))])
        self.identities=[x["id"] for x in self.book.term()["teams"]]
        self.write("plan",day="2026-08-01",prior=None,roster=self.identities)
        self.calendar=self.book.term()["calendar"]["id"]

    def test_all_pairings_and_byes(self):
        for n in range(2,201):
            ids=[str(j) for j in range(n)]
            teams=[dict(id=i,retired=False) for i in ids] + [dict(id="skipped",retired=True)]
            rounds=draw_calendar(teams,"2026-09-07")["rounds"]
            self.assertEqual(len(rounds),n-1+n%2)
            games=[]
            for i,r in enumerate(rounds):
                self.assertEqual(r["day"],(date(2026,9,7)+timedelta(weeks=i)).isoformat())
                participants=[j for pair in r["pairs"] for j in pair]
                self.assertEqual(len(participants),n-n%2)
                self.assertEqual(set(participants+([r["bye"]] if r["bye"] else [])),set(ids))
                games.extend(tuple(sorted(pair)) for pair in r["pairs"])
            self.assertEqual(sorted(games),sorted(itertools.combinations(sorted(ids),2)))
            self.assertEqual(sorted(r["bye"] for r in rounds if r["bye"]),sorted(ids) if n%2 else [])

    def test_delayed_and_atomic_fixtures(self):
        self.create(5)
        self.write("round",calendar=self.calendar,round=0,pairs=[0],day="2026-08-02")
        saved=self.book.file.read_bytes()
        for bad in [[1,0],[0],[1,1],[False],[],[2]]:
            with self.assertRaises(Problem):
                self.write("round",calendar=self.calendar,round=0,pairs=bad,day="2026-08-09")
            self.assertEqual(saved,self.book.file.read_bytes())
        self.write("round",calendar=self.calendar,round=0,pairs=[1],day="2026-08-09")
        self.assertEqual(len(self.book.term()["desks"]),2)
        self.assertEqual(standings(self.book.term()),[])
        for desk in self.book.term()["desks"]:
            self.write("batch",desk=desk["id"],version=0,results=["A2","B3","A4","B2"])
            self.write("close",desk=desk["id"],version=1)
        self.write("plan",day="2026-09-01",prior=self.calendar,roster=self.identities)
        with self.assertRaises(Problem):
            self.write("round",calendar=self.calendar,round=1,pairs=[0],day="2026-09-09")
        self.assertEqual(sum(t["points"] for t in standings(self.book.term())),88)
        a,b=self.book.term()["calendar"]["rounds"][0]["pairs"][0]
        self.write("open",day="2026-09-18",number=4,a=b,b=a)
        self.assertEqual(sum(t["n"] for t in standings(self.book.term())),16)
        with self.assertRaises(Problem):
            self.write("round",calendar=self.book.term()["calendar"]["id"],round=0,pairs=[0],day="2026-10-02")

    def test_large_round(self):
        self.create(200)
        self.write("round",calendar=self.calendar,round=0,pairs=list(range(100)),day=today())
        self.assertEqual([m["number"] for m in self.book.term()["desks"]],list(range(1,101)))

    def test_legacy_demo_and_renamed_team(self):
        data=json.loads(self.book.file.read_text())
        del data["terms"][0]["calendar"]
        for m in data["terms"][0]["desks"]: m["closed"]=True
        for t in data["terms"][0]["teams"][:3]:t["retired"]=True
        self.book.file.write_text(json.dumps(data))
        self.assertEqual(Book(self.temp.name).term()["id"],self.id)

    def test_backups_and_untrusted_fields(self):
        self.create(5)
        self.write("round",calendar=self.calendar,round=0,pairs=[0],day=today())
        m=self.book.term()["desks"][0]
        self.write("batch",desk=m["id"],version=0,results=["B2","A3","A4","B3"])
        link=self.book.link(self.id,m["id"])
        term=self.book.term()
        self.write("void",desk=m["id"],version=1,game=term["desks"][0]["games"][0]["id"])
        file=base64.b64decode(self.command("export",term=self.id)["base64"]).decode()
        self.assertNotIn(link,file)
        self.assertTrue({"previous",today()}<=set(self.command("list")["versions"]))
        for action in ("export","list","preview","recover"):
            with self.assertRaises(Problem):
                perform(self.hub,dict(path="archive/"+action,body={},secret=link))
        stored=self.command("preview",term=self.id,stored="previous")
        self.assertEqual(stored["games"],4)
        with self.assertRaises(Problem):self.command("preview",term=self.id,stored="../scorebook-v1")
        for bad in ["{}", "[]", '{"format":',file.replace('"result":"B2"','"result":"X0"'),file.replace('"source":"补录"','"source":"无效"')]:
            with self.assertRaises(Problem): self.command("preview",file=bad)
        manual=self.command("preview",file=file)
        self.assertEqual((manual["teams"],manual["desks"],manual["games"]),(5,1,3))
        with self.assertRaises(Problem): self.command("recover",id=stored["id"],name="过期")
        with self.assertRaises(Problem): self.command("recover",id=manual["id"],name="联赛")
        recovered=self.command("recover",id=manual["id"],name="联赛副本")["term"]
        with self.assertRaises(Problem): self.command("recover",id=manual["id"],name="重复")
        self.assertTrue(all(m["closed"] for m in recovered["desks"]))
        self.assertNotEqual(recovered["id"],self.id)
        self.assertNotEqual(recovered["desks"][0]["id"],m["id"])
        self.assertNotEqual(recovered["calendar"]["id"],self.calendar)
        self.assertEqual(sum(r["points"] for r in standings(recovered)),33)
        self.assertEqual(self.book.view(secret=link)["term"]["id"],self.id)
        self.assertEqual(active_count(self.book.term(self.id)),3)
        self.assertEqual(Book(self.temp.name).term(),recovered)

    def test_interrupted_storage(self):
        m=self.book.term()["desks"][-1]
        self.write("add",desk=m["id"],version=0,result="A4")
        self.write("add",desk=m["id"],version=1,result="B3")
        self.book.file.write_bytes(b'{"cut":')
        reopened=Book(self.temp.name)
        self.assertTrue(reopened.warning)
        self.assertEqual(active_count(reopened.term()),9)
        self.assertEqual(len(list((self.book.file.parent/"snapshots").glob("unreadable-*.json"))),1)
        reopened.act(dict(term=self.id,op="add",desk=m["id"],version=1,req=uid(),result="B3"))
        self.assertEqual(active_count(Book(self.temp.name).term()),10)


if __name__=="__main__":
    unittest.main()
