"""Local v2 regression fixtures. Never read or write a live scorebook."""
import base64
from collections import Counter
from copy import deepcopy
from datetime import datetime, timedelta
from io import BytesIO
import itertools
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "服务"))
import archives
from league import Book, Problem, excel, standings, uid
import unified


def segment(*chips):
    return dict(chips=list(chips), hands=6, wait=3, missed=0)


class Unified(unittest.TestCase):
    def setUp(self):
        self.instant = datetime(2027, 3, 8, 12, tzinfo=unified.CST)
        host = self

        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return host.instant.astimezone(tz)

        clock = patch.object(unified, "datetime", Clock)
        clock.start()
        self.addCleanup(clock.stop)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.book = Book(temp.name)
        self.act("newTerm", name="本地联赛", first=4)
        self.act("teams", teams=[dict(p1="旧甲", p2="旧乙"), dict(p1="旧丙", p2="旧丁")])
        self.act("uPlayers", names=["合成" + str(i) for i in range(8)] + ["=1+1"])
        self.ids = [p["id"] for p in self.data["players"]]

    @property
    def term(self):
        return self.book.term()

    @property
    def data(self):
        return self.term["unified"]

    def act(self, op, secret=None, **args):
        payload = dict(op=op, rev=self.book.data["rev"], req=uid(), term=self.term["id"])
        payload.update(args)
        return self.book.act(payload, secret)

    def open(self, game="gd", day="2027-01-12", **args):
        p = dict(by="主办", game=game, day=day, number=1, official=True, players=self.ids[:4],
                 slow=False, minutes=35)
        p.update(args)
        self.act("uOpen", **p)
        return self.data["matches"][-1]

    def edit(self, op, at=-1, **args):
        m = self.data["matches"][at]
        params = dict(version=m["version"], match=m["id"], by="甲", reason="核对")
        params.update(args)
        self.act(op, **params)
        return self.data["matches"][at]

    def fails(self, fn, *args, status=None, **kwargs):
        before, saved = deepcopy(self.book.data), self.book.file.read_bytes()
        with self.assertRaises(Problem) as exc:
            fn(*args, **kwargs)
        if status is not None:
            self.assertEqual(exc.exception.status, status)
        self.assertEqual(before, self.book.data)
        self.assertEqual(saved, self.book.file.read_bytes())

    def test_opt_in_and_legacy_unchanged(self):
        demo = self.book.data["terms"][0]
        self.assertNotIn("unified", demo)
        self.assertEqual(self.book.view()["unifiedVersion"], 1)
        teams = self.term["teams"]
        self.act("open", day="2027-01-12", number=1, a=teams[0]["id"], b=teams[1]["id"])
        desk = self.term["desks"][0]
        self.act("add", desk=desk["id"], version=0, result="A4")
        old = deepcopy(self.term["desks"])
        self.open()
        for code in ["A2", "A3", "B2", "A3"]:
            self.edit("uRound", round=code)
        m = self.edit("uConfirm", by="乙")
        self.assertEqual(list(unified.scores(m).values()), [65, 65, 35, 35])
        self.assertEqual(self.term["desks"], old)
        self.assertEqual([r["points"] for r in standings(self.term)], [5, 5])
        self.assertEqual(self.term, Book(self.book.file.parent).term())
        with ZipFile(BytesIO(excel(demo))) as z:
            self.assertEqual(len([f for f in z.namelist() if f.startswith("xl/worksheets/")]), 3)
        with ZipFile(BytesIO(excel(self.term))) as z:
            self.assertIsNone(z.testzip())
            names = [s.attrib["name"] for s in ElementTree.fromstring(z.read("xl/workbook.xml")).findall(".//{*}sheet")]
            self.assertEqual(names, ["学期积分榜", "每局明细", "固定搭档", "个人综合榜", "个人比赛明细", "变更记录"])
            self.assertIn(b"=1+1", z.read("xl/worksheets/sheet4.xml"))
            for name in z.namelist():
                self.assertIsNone(ElementTree.fromstring(z.read(name)).find(".//{*}f"))

    def test_registration_constraints_and_copy(self):
        for names in [[], ["合 成０"], ["Ｆ", "f"], ["=" * 17], ["a\u200db"], ["#join=abc"], ["X"] * 101]:
            self.fails(self.act, "uPlayers", names=names)
        self.fails(self.act, "uRename", name="合成1", player=self.ids[0])
        self.fails(self.act, "uPlayers", rev=1, names=["甲"], status=409)
        self.act("uTarget", target=4)
        self.act("uRename", name="改名", player=self.ids[0])
        for field, val in [("game", "holdem"), ("minutes", 20), ("slow", 1), ("official", 1),
                           ("players", self.ids[:5]), ("players", self.ids[:3] + [self.ids[0]]),
                           ("number", True), ("number", 100), ("day", "2027-02-29")]:
            self.fails(self.open, **{field: val})
        self.open()
        self.fails(self.act, "uTarget", target=8, status=409)
        self.fails(self.open, number=2, official=False, status=409)
        self.fails(self.open, players=self.ids[4:8], status=409)
        self.open(number=2, players=self.ids[4:8])
        original = deepcopy(self.term)
        self.act("newTerm", name="下一季", first=5, copy=True)
        self.assertEqual(self.data, dict(original["unified"], matches=[]))
        self.open()
        self.act("restartTerm")
        self.assertEqual(self.data, dict(original["unified"], matches=[]))
        self.assertEqual(original, self.book.term(original["id"]))

    def test_poker_validation_and_atomicity(self):
        self.open("tx", official=False)
        self.assertEqual(self.data["matches"][0]["players"], self.ids[:4])
        first = segment(520, 440, 360, 280)
        for bad in [None, "A2", segment(500, 300, 400), segment(500, 300, 400, 390),
                    segment(405, 395, 400, 400), segment(-10, 410, 400, 800), segment(0, 0, 0, True),
                    dict(first, wait=-1), dict(first, hands=False), dict(first, hands=0),
                    dict(first, missed=5), dict(first, note=1)]:
            self.fails(self.edit, "uRound", round=bad)
        self.edit("uRound", round=first)
        self.fails(self.edit, "uRound", version=1, round=first, status=409)
        self.fails(self.edit, "uConfirm", status=409)
        self.edit("uRound", round=segment(460, 420, 380, 340), by="Amy")
        self.fails(self.edit, "uConfirm", by="Ａ m y")
        m = self.edit("uConfirm", by="乙")
        self.assertEqual([round(y, 2) for y in unified.scores(m).values()], [72.91, 57.64, 42.36, 27.09])
        self.fails(self.edit, "uRound", round=first)
        self.fails(self.edit, "uPenalty", reviewer="乙", penalties=[self.ids[0]])
        self.assertTrue(all(row[3] == 1000 and not row[9] for row in unified.summaries(self.data)[0]))

    def test_draw_one_revision_or_no_tables(self):
        self.act("uPlayers", names=[f"抽签{i}" for i in range(7)])
        ids = [p["id"] for p in self.data["players"]]
        busy = self.open(number=2, official=False, players=ids[12:])
        draw = dict(day=busy["day"], gd=ids[:8], tx=ids[8:12], minutes=35, slow=False, by="抽签员")
        tid = self.term["id"]
        token = self.book.link(tid, f'u.{tid}.{busy["id"]}')
        self.fails(self.act, "uDraw", **draw, secret=token, status=403)
        self.fails(self.act, "uDraw", **draw, rev=1, status=409)
        for bad in [dict(gd=[], tx=[]), dict(gd=None), dict(tx=ids[:3]), dict(gd=ids[:6]),
                    dict(tx=ids[:9]), dict(tx=ids[:4]), dict(gd=ids[:4]*2), dict(tx=ids[8:11]+[{}]),
                    dict(gd=ids[:3]+["missing"]), dict(minutes=45), dict(slow=1),
                    dict(day="2028-02-30"), dict(by="")]:
            self.fails(self.act, "uDraw", **{**draw, **bad}, status=400)
        # A conflict at the last (Texas) table must roll back both earlier tables.
        self.fails(self.act, "uDraw", **dict(draw, tx=ids[12:]), status=409)
        req, rev = uid(), self.book.data["rev"]
        self.act("uDraw", req=req, rev=rev, **draw)
        self.act("uDraw", req=req, rev=rev, **draw)
        self.assertEqual(self.book.data["rev"], rev+1)
        m = self.data["matches"][1:]
        self.assertEqual([(x["game"], x["number"]) for x in m], [("gd", 1), ("gd", 3), ("tx", 4)])
        self.assertEqual(len({x["started"] for x in m}), 1)
        self.assertEqual(len({x["id"] for x in m}), 3)
        self.assertCountEqual(m[0]["players"] + m[1]["players"], ids[:8])
        self.assertCountEqual(m[2]["players"], ids[8:12])
        for x in m:
            self.assertTrue(x["official"])
            self.assertEqual(x["log"], [dict(at=x["started"], by=draw["by"], op="uOpen", reason="")])
        self.fails(self.act, "uDraw", **draw, status=409)
        self.act("uDraw", **dict(draw, day="2027-01-13", gd=[]))
        self.act("uDraw", **dict(draw, day="2027-01-13", tx=[]))
        self.assertEqual([x["number"] for x in self.data["matches"][-3:]], [1, 2, 3])
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])
        self.assertEqual(self.term, Book(self.book.file.parent).term())

    def test_draw_table_limit(self):
        ids = [f"{i:016x}" for i in range(400)]
        request = dict(day="2027-01-12", gd=ids[:396], tx=[])
        self.assertEqual(len(unified.draw_tables(request, [], set(ids))), 99)
        self.fails(unified.draw_tables, dict(request, tx=ids[396:]), [], set(ids), status=409)
        busy = [dict(number=1, day=request["day"], status="hold")]
        self.fails(unified.draw_tables, request, busy, set(ids), status=409)

    def test_flexible_seats_only_move_volunteers(self):
        draw = dict(day="2027-01-12", gd=self.ids[:3], tx=self.ids[3:6], flex=self.ids[6:],
                    txSeats=5, minutes=40, slow=True, by="甲")
        for key in ("flex", "txSeats"):
            self.fails(self.act, "uDraw", **{k: v for k, v in draw.items() if k != key})
        for bad in [dict(txSeats=True), dict(txSeats=0), dict(txSeats=3), dict(txSeats=4),
                    dict(txSeats=6), dict(txSeats=7), dict(flex=[]), dict(flex=None),
                    dict(flex=self.ids[5:8]), dict(flex=["missing"]+self.ids[7:])]:
            self.fails(self.act, "uDraw", **dict(draw, **bad))
        before, req, rev = deepcopy(draw), uid(), self.book.data["rev"]
        self.act("uDraw", req=req, rev=rev, **draw)
        self.act("uDraw", req=req, rev=rev, **draw)
        self.assertEqual(draw, before)
        a, b = self.data["matches"]
        self.assertTrue(set(draw["gd"]) <= set(a["players"]))
        self.assertTrue(set(draw["tx"]) <= set(b["players"]))
        self.assertEqual([len(a["players"]), len(b["players"])], [4, 5])
        self.assertCountEqual(a["players"] + b["players"], self.ids)
        self.act("uDraw", **dict(draw, day="2027-01-13", tx=[], flex=self.ids[3:8], txSeats=0))
        self.assertEqual([m["game"] for m in self.data["matches"][-2:]], ["gd", "gd"])
        self.act("uDraw", **dict(draw, day="2027-01-14", gd=[], tx=[], flex=self.ids[:8], txSeats=8))
        self.assertEqual(len(self.data["matches"][-1]["players"]), 8)
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])

    def test_open_date_checks_are_live_only(self):
        for official in (True, False):
            self.fails(self.open, day="2027-03-09", official=official, status=400)
        self.fails(self.act, "uDraw", day="2027-03-09", gd=self.ids[:4], tx=[], minutes=35,
                   slow=False, by="甲", status=400)
        self.open(day="2027-03-08")
        self.open(day="2027-02-28")
        legacy = deepcopy(self.term)
        legacy["unified"]["matches"][0]["day"] = "2028-02-29"
        self.assertEqual(legacy["unified"], archives.duplicate(legacy)["unified"])

    def test_partner_and_blind_rotation_with_fixed_random_source(self):
        # Force a repeating draw to expose whether history actually participates.
        with patch.object(unified.secrets.SystemRandom, "shuffle", lambda self, items: None):
            self.open(official=False)
            self.edit("uVoid", penalties=[], reviewer="乙")
            self.open()
            self.edit("uVoid", penalties=[], reviewer="乙")
            pairs, blinds = [], []
            for i in range(8):
                day = f"2027-02-{i+1:02}"
                gd, tx = self.ids[:4], self.ids[4:8]
                if i % 2:
                    self.act("uDraw", day=day, gd=gd, tx=tx, minutes=35, slow=False, by="甲")
                else:
                    self.open(day=day, players=gd)
                    self.open(game="tx", day=day, players=tx, number=2)
                a, b = self.data["matches"][-2:]
                pairs.append(frozenset(a["players"][:2]))
                blinds.append(b["players"][0])
                self.assertCountEqual(a["players"], gd)
                self.assertCountEqual(b["players"], tx)
            self.assertEqual(pairs[0], frozenset(self.ids[:2]))
            for cycle in (pairs[:3], pairs[3:6], blinds[:4], blinds[4:]):
                self.assertEqual(len(set(cycle)), len(cycle))
            for cycle in (pairs, blinds):
                self.assertTrue(all(x != y for x, y in zip(cycle, cycle[1:])))
            self.assertEqual(self.open(official=False, day="2027-02-09")["players"], gd)
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])

    def test_rotation_is_uniform_over_equivalent_seat_orders(self):
        def verify(game, ids, history, choices, valid):
            past = [dict(game=game, players=order, official=True, status="confirmed") for order in history]
            arrange = unified.rotation(past)
            all_orders = list(itertools.permutations(ids))
            counts = Counter()
            for offset in range(choices):
                with patch.object(unified.secrets, "choice", lambda options: options[offset]):
                    for seats in all_orders:
                        m = dict(game=game, players=list(seats))
                        arrange(m)
                        counts[tuple(m["players"])] += 1
            self.assertEqual(set(counts), {seats for seats in all_orders if valid(seats)})
            self.assertEqual(len(set(counts.values())), 1)

        ids = self.ids[:4]
        verify("gd", ids, [ids], 2, lambda s: s.index(ids[0]) // 2 != s.index(ids[1]) // 2)
        for n in range(4, 7):
            ids = self.ids[:n]
            for used in range(1, n):
                history = [ids[i:] + ids[:i] for i in range(used)]
                verify("tx", ids, history, n-used, lambda s: s[0] not in ids[:used])

    def test_season_appeals_lock_restart_and_history(self):
        review = dict(by="甲")
        seal = dict(by="甲", reviewer="乙")
        reopen = dict(**seal, reason="复查记录")
        self.fails(self.act, "uReview", **review, status=409)
        self.open()
        self.fails(self.act, "uReview", **review, status=409)
        self.edit("uCorrect", rounds=["A2", "B2", "A4", "B4"])
        self.fails(self.act, "uReview", **review, status=409)
        self.edit("uConfirm", by="乙")
        self.open(official=False, number=2)
        self.fails(self.act, "uReview", **review, status=409)
        self.edit("uHold")
        self.fails(self.act, "uReview", **review, status=409)
        self.edit("uVoid", penalties=[], reviewer="乙")
        self.fails(self.act, "uReview", **review, rev=1, status=409)
        self.fails(self.act, "uSeal", **seal, status=409)
        req, rev = uid(), self.book.data["rev"]
        for _ in range(2):
            self.act("uReview", req=req, rev=rev, **review)
        self.assertEqual(self.data["season"], [dict(op="uReview", by="甲", reviewer="", reason="",
                                                    at="2027-03-08T12:00:00+08:00", through=2)])
        self.assertEqual(unified.summaries(self.data)[0][0][12], "公示中")
        self.fails(self.act, "uReview", **review, status=409)
        self.fails(self.act, "uPlayers", names=["追加"], status=409)
        self.fails(self.act, "uRename", name="换人", player=self.ids[0], status=409)
        self.fails(self.open, official=False, day="2027-01-21", status=409)
        self.fails(self.edit, "uHold", at=0, status=409)
        self.fails(self.edit, "uRestore", status=409)
        self.fails(self.act, "uReopen", **seal)
        self.fails(self.act, "uReopen", by="AB", reviewer="Ａ b", reason="重查")
        self.instant += timedelta(hours=48, seconds=-1)
        self.fails(self.act, "uSeal", **seal, status=409)
        self.instant += timedelta(seconds=1)
        self.fails(self.act, "uSeal", by="Ａ B", reviewer="Ab")
        self.act("uSeal", **seal)
        self.fails(self.act, "uSeal", **seal, status=409)
        self.fails(self.edit, "uCorrect", at=0, rounds=[], status=409)
        self.assertEqual(self.term, Book(self.book.file.parent).term())
        rows, _, audit = unified.summaries(self.data)
        self.assertTrue(all(r[12] == "已封榜" for r in rows))
        self.assertEqual(audit[-1], ["学期", 2, "2027-03-10T12:00:00+08:00", "uSeal", "甲", "乙", ""])
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])
        for index, patch_data in [(0, dict(through=True)), (0, dict(through=1)), (0, dict(op="uReopen")),
                                  (1, dict(at="2027-03-10T11:59:59+08:00")), (1, dict(extra=1)),
                                  (1, dict(reviewer="甲")), (1, dict(through=3))]:
            bad = deepcopy(self.term)
            bad["unified"]["season"][index].update(patch_data)
            self.fails(archives.duplicate, bad)
        self.act("uReopen", **reopen)
        self.assertEqual(unified.summaries(self.data)[0][0][12], "进行中")
        self.edit("uHold", at=0)
        self.fails(self.act, "uReview", **review, status=409)
        self.edit("uResume", at=0)
        self.edit("uConfirm", at=0, by="乙")
        self.act("uReview", **review)
        self.act("uReopen", **reopen)
        self.instant += timedelta(days=1)
        self.act("uReview", **review)
        self.instant += timedelta(days=1)
        self.fails(self.act, "uSeal", **seal, status=409)
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])
        self.act("newTerm", name="下一学期", first=5, copy=True)
        self.assertNotIn("season", self.data)
        self.assertEqual(self.data["matches"], [])

    def test_review_clock_rollback_preserves_readability_and_prior_timeline(self):
        self.open()
        self.edit("uCorrect", rounds=["A2"] * 4)
        self.edit("uConfirm", by="乙")
        self.act("uReview", by="甲")
        self.instant -= timedelta(hours=1)
        self.fails(self.act, "uSeal", by="甲", reviewer="乙", status=409)
        self.assertEqual(Book(self.book.file.parent).term(), self.term)
        self.assertEqual(archives.duplicate(self.term)["unified"], self.data)
        self.instant += timedelta(hours=49)
        self.act("uSeal", by="甲", reviewer="乙")
        self.instant += timedelta(hours=1)
        self.act("uReopen", by="甲", reviewer="乙", reason="请复核")
        self.instant -= timedelta(seconds=1)
        self.fails(self.edit, "uHold", status=409)
        self.assertEqual(archives.duplicate(self.term)["unified"], self.data)
        self.instant += timedelta(seconds=1)
        self.edit("uHold")
        self.assertEqual(archives.duplicate(self.term)["unified"], self.data)
        self.edit("uVoid", penalties=[], reviewer="乙")
        self.fails(self.act, "uReview", by="甲", status=409)
        self.open("tx", day="2027-01-13")
        self.edit("uCorrect", rounds=[segment(400, 400, 400, 400)] * 2)
        self.edit("uConfirm", by="乙")
        self.act("uReview", by="甲")
        self.assertEqual(self.data["season"][-1]["through"], 2)
        self.assertEqual(Book(self.book.file.parent).term(), self.term)
        self.assertEqual(archives.duplicate(self.term)["unified"], self.data)
        for index in (0, 1):
            bad = deepcopy(self.term)
            log = bad["unified"]["matches"][index]["log"]
            log[-1]["at"] = "2027-03-09T12:00:00+08:00"
            self.fails(archives.duplicate, bad)

    def test_segment_timing_is_optional_and_preserved_by_correction_restore_and_excel(self):
        self.open("tx")
        out = segment(800, 400, 400, 0)
        even = segment(400, 400, 400, 400)
        for bad in [dict(out, duration=d) for d in [0, -1, True, 1.5, 7201, None]] + [
                dict(out, firstOut=1), dict(out, duration=1, firstOut=2), dict(even, duration=5, firstOut=3),
                dict(out, duration=1, firstOut=0), dict(out, duration=5, firstOut=True),
                dict(out, duration=5, firstOut=1.1), dict(out, duration=5, firstOut=None)]:
            self.fails(self.edit, "uRound", round=bad)
            self.fails(self.edit, "uCorrect", rounds=[bad])
        self.edit("uRound", round=out)
        self.assertEqual(unified.summaries(self.data)[1][0][18:], [None]*4 + [6, 3, 0, None, None, None, 1])
        self.edit("uRound", round=dict(even, duration=7200))
        self.assertEqual(unified.summaries(self.data)[1][0][18:22], [None, None, 7200, None])
        self.edit("uCorrect", rounds=[dict(out, duration=1, firstOut=1), dict(out, duration=7200, firstOut=7200)])
        self.edit("uConfirm", by="乙")
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])
        sheet = unified.worksheets(self.data)[1]
        self.assertEqual([col[0] for col in sheet["columns"][18:]],
                         ["上段时长秒", "上段首次出局秒", "下段时长秒", "下段首次出局秒",
                          "上段手数", "上段最长等待分", "上段漏大盲人数", "下段手数", "下段最长等待分",
                          "下段漏大盲人数", "登记顺序"])
        self.assertTrue(all(row[18:] == [1, 1, 7200, 7200, 6, 3, 0, 6, 3, 0, 1] for row in sheet["rows"]))
        with ZipFile(BytesIO(excel(self.term))) as z:
            cells = ElementTree.fromstring(z.read("xl/worksheets/sheet5.xml"))
            for col, value in zip("STUV", [1, 1, 7200, 7200]):
                self.assertEqual(cells.find(f'.//{{*}}c[@r="{col}3"]/{{*}}v').text, str(value))
            for col, value in zip(["W", "X", "Y", "Z", "AA", "AB", "AC"], [6, 3, 0, 6, 3, 0, 1]):
                self.assertEqual(cells.find(f'.//{{*}}c[@r="{col}3"]/{{*}}v').text, str(value))
        bad = deepcopy(self.term)
        bad["unified"]["matches"][0]["log"][3]["before"]["rounds"][1]["duration"] = 8000
        self.fails(archives.duplicate, bad)

    def test_first_slots_hold_and_discipline(self):
        self.act("uTarget", target=4)
        for i in range(5):
            self.open(day=f"2027-02-{i+1:02}")
            self.edit("uCorrect", rounds=["A2", "B2", "A4", "B4"])
            self.edit("uConfirm", by="乙")
        def person(index):
            return next(r for r in unified.summaries(self.data)[0] if r[11] == self.ids[index])
        self.assertEqual(person(0)[:2], ["正式榜", 1])
        self.edit("uHold", at=0)
        self.assertEqual(person(0)[4:8], [3, 1, 4, 4])
        self.fails(self.open, day="2027-02-01", number=2)
        self.edit("uResume", at=0)
        self.edit("uConfirm", at=0, by="乙")
        self.edit("uPenalty", at=0, reviewer="乙", penalties=self.ids[:1])
        self.assertEqual(person(0)[3], 975)
        self.assertEqual(person(0)[1], 4)
        self.fails(self.edit, "uVoid", at=0, penalties=[], reviewer="甲")
        self.edit("uVoid", at=0, penalties=self.ids[:1], reviewer="乙")
        self.assertEqual(person(0)[3], 975)
        self.assertEqual(person(1)[3:8], [1000, 4, 0, 4, 4])
        self.fails(self.open, day="2027-02-01")
        self.open(day="2027-02-01", players=self.ids[1:5])
        self.fails(self.edit, "uRestore", at=0, status=409)
        self.edit("uVoid", penalties=[], reviewer="乙")
        self.edit("uRestore", at=0)
        self.assertEqual(person(0)[4:6], [3, 1])
        self.edit("uResume", at=0)
        self.edit("uConfirm", at=0, by="乙")
        self.assertEqual(person(0)[3], 975)
        self.edit("uPenalty", at=0, penalties=[], reviewer="乙")
        self.assertEqual(person(0)[3], 1000)
        changed = deepcopy(self.term)
        changed["unified"]["matches"].reverse()
        with self.assertRaises(Problem):
            archives.duplicate(changed)
        self.assertEqual(self.term, Book(self.book.file.parent).term())
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])

    def test_scope_renew_retry_and_recovery(self):
        m = self.open()
        other = self.open(number=2, players=self.ids[4:8])
        tid = self.term["id"]
        desk = f'u.{tid}.{m["id"]}'
        token = self.book.link(tid, desk)
        self.assertEqual(self.book.mobile(token), (tid, desk))
        self.fails(self.act, "uCorrect", secret=token, match=m["id"], rounds=[], version=1, by="甲", reason="核对", status=403)
        self.fails(self.act, "uRound", secret=token, match=other["id"], version=1, by="甲", round="A2", status=403)
        snap = self.book.view(secret=token)
        self.assertEqual(snap["term"]["desks"], [])
        self.assertEqual(snap["term"]["teams"], [])
        self.assertEqual(len(snap["term"]["unified"]["players"]), 4)
        self.assertNotIn(other["id"], json.dumps(snap))
        self.assertTrue(self.book.view(secret=token, after=str(snap["rev"]))["unchanged"])
        req = uid()
        self.edit("uRound", at=0, secret=token, req=req, round="A3")
        self.edit("uRound", at=0, secret=token, version=1, rev=snap["rev"], req=req, round="A3")
        self.assertEqual(self.data["matches"][0]["rounds"], ["A3"])
        token2 = self.book.renew_link(dict(term=tid, desk=desk, key=token, version=2))
        self.fails(self.book.view, secret=token, status=403)
        self.edit("uHold", at=0, secret=token2)
        self.fails(self.edit, "uRound", at=0, secret=token2, round="A3", status=409)
        self.edit("uResume", at=0)
        self.fails(self.book.view, secret=token2, status=403)
        token3 = self.book.link(tid, desk)
        content = base64.b64decode(archives.export_term(self.term)["base64"]).decode()
        self.assertNotIn(token3, content)
        preview = archives.preview(self.book, {"file": content})
        self.assertEqual((preview["players"], preview["matches"]), (9, 2))
        restored = archives.recover(self.book, dict(id=preview["id"], name="新副本"))["term"]
        self.assertEqual(restored["unified"], self.book.term(tid)["unified"])
        self.assertNotEqual(restored["id"], tid)
        self.fails(self.book.link, restored["id"], desk, status=403)
        self.fails(self.edit, "uRound", at=0, secret=token3, round="A2", status=403)
        self.assertEqual(self.book.view(secret=token3)["term"]["id"], tid)

    def test_full_old_log_can_finish_and_pass_review_without_unbounded_edits(self):
        m = self.open()
        for _ in range(198):
            unified.record(m, dict(op="uCorrect", by="甲", rounds=[], reason="核对"))
        m = self.edit("uHold")
        self.assertEqual(m["version"], 200)
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])
        self.fails(self.edit, "uCorrect", rounds=[], status=409)
        alternate = deepcopy(m)
        unified.record(alternate, dict(op="uVoid", by="甲", reviewer="乙", penalties=[], reason="核对"))
        unified.validate_history(alternate, 1)
        self.assertEqual(alternate["status"], "void")
        self.edit("uResume")
        self.fails(self.edit, "uHold", status=409)
        for code in ["A2", "B3", "A4", "B2"]:
            self.edit("uRound", round=code)
        self.fails(self.edit, "uConfirm")
        m = self.edit("uConfirm", by="乙")
        self.assertEqual((m["version"], m["status"]), (206, "confirmed"))
        self.fails(self.edit, "uVoid", reviewer="乙", penalties=[], status=409)
        self.act("uReview", by="甲")
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])

    def test_backup_rejects_invalid_log_and_raw_results(self):
        self.open("tx")
        self.edit("uRound", round=segment(500, 300, 400, 400))
        self.edit("uCorrect", rounds=[segment(400, 400, 400, 400)])
        self.edit("uRound", round=segment(0, 0, 0, 1600))
        self.edit("uConfirm", by="乙")
        self.assertEqual(self.data, archives.duplicate(self.term)["unified"])
        for field, value in [("score", 999), ("version", 2), ("signer", "乙"), ("status", "hold"),
                             ("players", self.ids[:3]), ("rounds", [segment(0, 0, 0, 0)]),
                             ("penalties", self.ids[:1]), ("started", "yesterday")]:
            candidate = deepcopy(self.term)
            candidate["unified"]["matches"][0][field] = value
            self.fails(archives.duplicate, candidate)
        for action in [lambda m: m["log"][2]["before"]["rounds"][0]["chips"].pop(),
                       lambda m: m["log"].pop(), lambda m: m["log"][1].update(extra=0),
                       lambda m: m["log"][0].update(by="#join=xx")]:
            candidate = deepcopy(self.term)
            action(candidate["unified"]["matches"][0])
            self.fails(archives.duplicate, candidate)

    def test_all_guandan_margins_and_poker_sizes(self):
        m = dict(players=self.ids[:4], game="gd", status="confirmed", penalties=[])
        for seq in itertools.product(("A2", "A3", "A4", "B2", "B3", "B4"), repeat=4):
            values = list(unified.scores(dict(m, rounds=seq)).values())
            margin = sum((1 if c[0] == "A" else -1) * {"2": 5, "3": 3, "4": 1}[c[1]] for c in seq)
            self.assertEqual(values, [50 + 2.5*margin]*2 + [50 - 2.5*margin]*2)
        for n in range(4, 9):
            raw = self.open("tx", players=self.ids[:n], day=f"2027-02-{n:02}")
            self.assertCountEqual(raw["players"], self.ids[:n])
            self.edit("uRound", round=segment(*([400]*n)))
            self.edit("uRound", round=segment(400*n, *([0]*(n-1))))
            values = list(unified.scores(self.edit("uConfirm", by="乙")).values())
            self.assertAlmostEqual(sum(values), n*50)
            self.assertGreater(values[0], 50)
            self.assertTrue(all(0 < x < 50 for x in values[1:]))
