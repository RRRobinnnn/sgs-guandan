"""Portable archives with synthetic data only, without opening a listener."""
from base64 import b64decode
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "服务"))
import archives
from league import Book, Problem, uid, today


class LocalBackups(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.book = Book(directory.name)
        self.tid = self.book.term()["id"]

    def record(self, op, **values):
        self.book.act(dict(op=op, term=self.tid, rev=self.book.data["rev"], req=uid(), **values))

    def test_platform_sources_and_legacy_packet(self):
        term = self.book.term()
        packet = archives.export_bytes(term)
        self.assertEqual(packet, b64decode(archives.export_term(term)["base64"]))
        obj = json.loads(packet)
        self.assertEqual(obj["format"], archives.FORMAT)
        sources = ["Mac", "Windows", "补录", "记分页"]
        for g, label in zip(obj["term"]["desks"][0]["games"], sources):
            g["source"] = label
        original = self.book.file.read_bytes()
        preview = archives.preview(self.book, {"file": json.dumps(obj)})
        self.assertEqual(original, self.book.file.read_bytes())
        copy = archives.recover(self.book, dict(id=preview["id"], name="独立副本"))["term"]
        self.assertEqual([g["source"] for g in copy["desks"][0]["games"]], sources)
        self.assertEqual(self.book.term(self.tid), term)
        self.assertTrue(all(d["closed"] for d in copy["desks"]))

    def test_invalid_preview_discards_candidate_and_never_writes(self):
        original = self.book.file.read_bytes()
        file = archives.export_bytes(self.book.term()).decode()
        bad = [file[:-1], file.replace('"first":5', '"first":4,"first":5'),
               file.replace('"示例"', '"未知平台"'), file.replace(archives.FORMAT, "sgs-guandan-term")]
        for damaged in bad:
            p = archives.preview(self.book, {"file": file})
            with self.assertRaises(Problem):
                archives.preview(self.book, {"file": damaged})
            with self.assertRaises(Problem):
                archives.recover(self.book, {"id": p["id"], "name": "不应写入"})
        with patch.object(archives, "LIMIT", len(file.encode()) - 1):
            with self.assertRaises(Problem):
                archives.preview(self.book, {"file": file})
            with self.assertRaises(Problem):
                archives.export_bytes(self.book.term())
        self.assertEqual(self.book.file.read_bytes(), original)

    def test_season_preserved_without_replacing_prior_edition(self):
        self.record("uPlayers", names=["甲", "乙", "丙", "丁"])
        players = [p["id"] for p in self.book.term()["unified"]["players"]]
        self.record("uOpen", players=players, by="负责人", day=today(), minutes=35,
                    game="gd", slow=False, official=True, number=1)
        match = self.book.term()["unified"]["matches"][0]["id"]
        for i, result in enumerate(("A2", "B4", "A3", "B3"), 1):
            self.record("uRound", match=match, version=i, by="记录者", round=result)
        self.record("uConfirm", match=match, version=5, by="复核人")
        self.record("uReview", by="负责人")
        prior = self.book.term()
        packet = archives.export_bytes(prior).decode()
        self.assertEqual(json.loads(packet)["format"], archives.UNIFIED_FORMAT)
        preview = archives.preview(self.book, {"file": packet})
        self.assertEqual(preview["phase"], "公示中")
        copy = archives.recover(self.book, {"id": preview["id"], "name": "公示副本"})["term"]
        restarted = Book(self.book.file.parent)
        self.assertNotEqual(copy["id"], self.tid)
        self.assertEqual(restarted.term(self.tid), prior)
        self.assertEqual(restarted.term()["unified"], prior["unified"])
        self.assertEqual(restarted.term()["unified"]["season"][-1]["op"], "uReview")


if __name__ == "__main__":
    unittest.main()
