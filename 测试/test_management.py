from copy import deepcopy
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from zipfile import ZipFile
sys.path.insert(0,os.environ.get("SGS_TEST_SOURCE",str(Path(__file__).resolve().parents[1]/"服务")))
from league import Book,Problem,standings,score,uid,today,excel
import archives

class Management(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.b=Book(self.temp.name)
        self.act("newTerm",name="验收",first=5)
        self.act("teams",teams=[dict(name="",p1=f"甲{i}",p2=f"乙{i}") for i in range(6)])
        self.ids=[t["id"] for t in self.t["teams"]]
        self.act("plan",roster=self.ids,day=today())
        self.sit(0,1)

    @property
    def t(self):
        return self.b.term()

    @property
    def rev(self):
        return self.b.data["rev"]

    @property
    def recycled(self):
        return self.b.view()["bin"][0]["id"]

    def act(self,op,secret=None,**params):
        payload=dict(op=op,term=self.t["id"],req=uid())
        payload.update(params)
        return self.b.act(payload,secret)

    def at(self,op,i=0,secret=None,**fields):
        m=self.t["desks"][i]
        return self.act(op,secret,desk=m["id"],version=m["version"],**fields)

    def sit(self,i,j,n=1):
        self.act("open",day=today(),a=self.ids[i],b=self.ids[j],number=n)

    def throws(self,op,**data):
        before=deepcopy(self.b.data)
        with self.assertRaises(Problem):self.act(op,**data)
        self.assertEqual(before,self.b.data)
        self.assertEqual(before,Book(self.temp.name).data)

    def test_rename_all_states_conflicts_and_auto(self):
        m=self.t["desks"][0]
        secret=self.b.link(self.t["id"],m["id"])
        a=self.t["teams"][0]
        self.act("rename",before=a,team=a["id"],values=dict(name=a["name"],p1="阿青",p2="南川"))
        self.assertEqual(self.t["teams"][0]["name"],"阿青 · 南川")
        self.assertEqual(self.b.view(secret=secret,after="0")["term"]["teams"][0]["p1"],"阿青")
        self.act("add",secret,desk=m["id"],version=0,result="A2")
        a1=self.t["teams"][0]
        self.throws("rename",before=a,team=a["id"],values=a)
        self.throws("rename",before=a1,team=a["id"],values=dict(p1="甲１",p2="新"))
        self.act("rename",before=a1,team=a["id"],values=dict(name="测试队",p1="南川",p2="阿青"))
        self.assertEqual(standings(self.t)[0]["points"],8)
        self.assertEqual(self.t["calendar"]["roster"],self.ids)
        self.assertEqual(self.b.view(secret=secret)["term"]["desks"][0]["version"],1)
        self.at("close",secret=secret)
        self.act("rename",before=self.t["teams"][0],team=a["id"],values=dict(name="测试队",p1="南",p2="青"))
        with self.assertRaises(Problem):self.b.view(secret=secret)
        self.assertEqual(self.t,Book(self.temp.name).term())
        self.assertEqual(sum(x["points"] for x in standings(self.t)),11)

    def test_partner_ignores_other_desk_and_requires_current_scores(self):
        a=self.t["teams"][0]
        m=self.t["desks"][0]
        draft=dict(team=a["id"],before=a,linked=[[m["id"],0]],close=True,
                   values=dict(p1=a["p1"],p2="新社员"))
        self.sit(2,3,2)
        self.at("add",0,result="A2")
        self.throws("replacePair",**draft)
        draft["linked"][0][1]=1
        self.at("add",1,result="B3")
        self.act("replacePair",**draft)
        self.assertEqual([d["closed"] for d in self.t["desks"]],[True,False])
        self.assertEqual(sum(s["points"] for s in standings(self.t)),22)

    def test_partner_atomic_and_historical_corrections(self):
        m=self.t["desks"][0]
        secret=self.b.link(self.t["id"],m["id"])
        self.at("batch",results=["A2","B3","A4","B2"])
        a=self.t["teams"][0]
        case=dict(before=a,team=a["id"],rev=self.rev)
        self.throws("replacePair",**case,values=dict(p1="甲0",p2="新社员"))
        self.throws("replacePair",**case,close=True,values=dict(p1="乙0",p2="甲0"))
        self.throws("replacePair",**case,close=True,values=dict(p1="甲0",p2="甲1"))
        self.act("replacePair",**case,close=True,values=dict(p1="甲0",p2="新社员"))
        self.assertTrue(self.t["teams"][0]["retired"])
        self.assertTrue(self.t["desks"][0]["closed"])
        self.assertEqual([s["points"] for s in standings(self.t)],[23,21])
        self.assertNotEqual(self.t["teams"][-1]["id"],a["id"])
        with self.assertRaises(Problem):self.b.view(secret=secret)
        self.sit(1,2)
        self.at("move",a=self.ids[0],b=self.ids[1],day=today(),number=9)
        self.assertEqual(self.t["desks"][0]["number"],9)
        with self.assertRaises(Problem):self.at("reopen")
        self.assertEqual(len(standings(self.t)),2)
        self.assertTrue(archives.duplicate(self.t)["teams"][0]["retired"])

    def test_archive_desk_undo_and_rule_safety(self):
        m=self.t["desks"][0]
        secret=self.b.link(self.t["id"],m["id"])
        rev=self.rev
        self.at("add",secret=secret,result="A2")
        with self.assertRaises(Problem):self.at("archiveDesk",rev=rev)
        self.at("archiveDesk",rev=self.rev)
        with self.assertRaises(Problem):self.b.view(secret=secret)
        self.assertEqual(standings(self.t),[])
        removed=self.recycled
        self.assertTrue(self.b.view()["ruleLocked"])
        self.throws("rule",first=4)
        self.throws("rule",first=6)
        self.assertIn("8 ∶ 3",self.b.view()["bin"][0]["name"])
        self.act("restoreItem",item=removed,rev=self.rev)
        self.assertEqual([x["points"] for x in standings(self.t)],[8,3])
        self.assertTrue(self.t["desks"][0]["closed"])
        self.throws("restoreItem",item=removed,rev=self.rev)
        self.assertEqual(self.b.data,Book(self.temp.name).data)

    def test_clear_and_restore_without_leaking(self):
        self.at("add",result="B3")
        old=self.t["id"]
        secret=self.b.link(old,self.t["desks"][0]["id"])
        self.act("restartTerm",rev=self.rev)
        self.assertEqual(len(self.t["teams"]),6)
        self.assertNotEqual(old,self.t["id"])
        self.assertTrue(set(self.t["calendar"]["roster"]).isdisjoint(self.ids))
        self.assertEqual(self.t["desks"],[])
        with self.assertRaises(Problem):self.b.view(secret=secret)
        item=self.recycled
        self.throws("restoreItem",item=item,rev=self.rev)
        self.act("restoreItem",item=item,rev=self.rev,name="旧成绩")
        self.assertEqual(self.t["id"],old)
        self.assertEqual(sum(x["points"] for x in standings(self.t)),11)
        self.assertTrue(self.t["desks"][0]["closed"])
        self.assertNotIn(secret,self.b.file.read_text())
        self.act("archiveTerm",rev=self.rev)
        self.assertNotEqual(self.t["id"],old)
        self.act("restoreItem",item=self.recycled,rev=self.rev)
        self.assertEqual(self.t["id"],old)
        self.assertNotIn("bin",self.t)
        self.assertNotIn("bin",archives.duplicate(self.t))

    def test_restore_team_replan_after_removal(self):
        calendar=deepcopy(self.t["calendar"])
        t=self.t["teams"][0]
        self.throws("archiveTeam",team=t["id"],before=t,rev=self.rev)
        self.at("archiveDesk",rev=self.rev)
        empty=self.recycled
        self.act("archiveTeam",team=t["id"],before=t,rev=self.rev)
        self.assertEqual(len(self.t["calendar"]["roster"]),5)
        self.assertNotIn(t["id"],self.t["calendar"]["roster"])
        archived=self.recycled
        self.throws("restoreItem",item=empty,rev=self.rev)
        self.act("restoreItem",item=archived,rev=self.rev)
        self.act("restoreItem",item=empty,rev=self.rev)
        self.assertEqual(self.t["calendar"],calendar)
        self.assertEqual(self.t["teams"][0],t)
        self.assertEqual(len(self.b.view()["bin"]),0)
        self.assertTrue(archives.duplicate(self.t))

    def test_phones_cannot_admin_or_see_private_content(self):
        m=self.t["desks"][0]
        secret=self.b.link(self.t["id"],m["id"])
        for op in ("archiveDesk","rename","archiveTerm","restartTerm","restoreItem","replacePair","quickPair","archiveTeam","renameTerm"):
            self.throws(op,secret=secret,desk=m["id"],rev=self.rev,version=0)
        self.assertEqual(set(self.b.view(secret=secret)),{"term","rev","today"})
        self.assertTrue(self.b.view(secret=secret,after="0")["unchanged"])
        self.act("renameTerm",name="正式学期",before=self.t["name"])
        self.assertEqual(self.b.view(secret=secret,after="0")["term"]["name"],"正式学期")
        self.act("add",secret,desk=m["id"],version=0,result="A3")
        self.assertEqual(sum(x["points"] for x in standings(self.t)),11)

    def test_rematches_keep_official_result(self):
        self.at("add",result="A2")
        self.at("close")
        self.sit(0,1)
        self.at("add",1,result="B2")
        self.at("close",1)
        original = [m["id"] for m in self.t["desks"]]
        self.at("archiveDesk",rev=self.rev)
        first=self.recycled
        self.at("archiveDesk",rev=self.rev)
        second=self.recycled
        self.sit(0,1)
        self.at("add",result="A3")
        self.act("restoreItem",item=first,rev=self.rev)
        self.act("restoreItem",item=second,rev=self.rev)
        self.assertEqual([m["id"] for m in self.t["desks"][:2]],original)
        self.assertEqual([m["games"][0]["result"] for m in self.t["desks"]],["A2","B2","A3"])
        self.assertNotIn("savedOrder",self.t)

    def test_phone_across_midnight(self):
        from unittest.mock import patch
        from datetime import date,timedelta
        m=self.t["desks"][0]
        tomorrow=(date.fromisoformat(m["day"])+timedelta(days=1)).isoformat()
        secret=self.b.link(self.t["id"],m["id"])
        with patch('league.today',return_value=tomorrow):
            self.assertEqual(self.b.view(secret=secret,after="0"),{"unchanged":True,"today":tomorrow})
            self.act("open",day=tomorrow,a=self.ids[0],b=self.ids[1],number=1)
            fields=dict(desk=m["id"],version=0,result="B3")
            self.throws("add",secret=secret,**fields)
            self.throws("add",secret=secret,targetDay=tomorrow,**fields)
            self.act("add",secret,targetDay=m["day"],**fields)
            self.assertEqual(standings(self.t,tomorrow),[])
            self.assertEqual([x["points"] for x in standings(self.t,m["day"])],[7,4])

    def test_unrelated_table_does_not_invalidate_pairing(self):
        m=self.t["desks"][0]
        rev=self.rev
        attending=self.t["teams"][2:5]
        secret=self.b.link(self.t["id"],m["id"])
        self.at("add",secret=secret,result="A4")
        self.act("quickPair",rev=rev,day=today(),attending=attending,pairs=[self.ids[2:4]])
        self.assertEqual(len(self.t["desks"]),2)
        self.throws("quickPair",rev=rev,day=today(),attending=attending,pairs=[self.ids[2:4]])
        others=self.t["teams"][4:]
        self.act("rename",team=others[0]["id"],before=others[0],values=dict(p1="新",p2="更正"))
        self.throws("quickPair",day=today(),attending=others,pairs=[self.ids[4:6]])
        self.throws("quickPair",day=today(),attending=self.t["teams"][4:],pairs=[self.ids[:2]])
        self.assertEqual(len(self.t["desks"]),2)

    def test_new_pairing_is_atomic(self):
        ids=self.ids
        self.throws("quickPair",day=today(),rev=self.rev,pairs=[ids[2:4],ids[1:3]])
        self.assertEqual(len(self.t["desks"]),1)
        self.throws("quickPair",day=today(),rev=self.rev,pairs=[ids[2:4],ids[3:5]])
        self.act("quickPair",day=today(),rev=self.rev,pairs=[ids[2:4],ids[4:6]])
        self.assertEqual([m["number"] for m in self.t["desks"]],[1,2,3])
        self.assertEqual(standings(self.t),[])
        self.assertIsNone(ZipFile(BytesIO(excel(self.t))).testzip())

if __name__=="__main__":unittest.main()
