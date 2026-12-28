"""Desktop first launch and upgrades, in disposable local scorebooks."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCORE = Path(__file__).resolve().parents[1] / "服务"
sys.path.insert(0, str(SCORE))
from league import Book, uid
from server import Hub


class FreshBook(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)

    def pipe(self, *flags):
        response = subprocess.run(
            [sys.executable, "-I", "-B", "-S", "-u", str(SCORE / "local.py"),
             "--data-dir", str(self.directory), *flags],
            input=b'{"path":"read"}\n', stdout=subprocess.PIPE, check=True, timeout=15,
        )
        return json.loads(response.stdout)["data"]

    def test_fresh_desktop(self):
        with patch("league.experience", side_effect=AssertionError("unexpected demo")):
            hub = Hub(self.directory, None, demo=False)
        self.addCleanup(hub.close)
        view = hub.book.view()
        self.assertEqual(len(view["terms"]), 1)
        self.assertFalse(view["term"]["demo"])
        self.assertEqual(view["term"]["teams"], [])
        self.assertEqual(view["term"]["desks"], [])
        self.assertNotIn("unified", view["term"])
        self.assertFalse(view["standings"] or view["bin"])
        self.assertFalse((self.directory / "snapshots").exists())

    def test_first_entry_survives_relaunch(self):
        view = self.pipe("--blank")
        self.assertFalse(view["term"]["demo"])
        self.assertFalse(view["term"]["teams"] or view["term"]["desks"])
        book = Book(self.directory, demo=False)
        book.act(dict(op="uPlayers", term=view["term"]["id"], req=uid(), rev=view["rev"],
                      names=["测试甲", "测试乙", "测试丙", "测试丁"]))
        snapshot = book.file.read_bytes()
        self.assertEqual(self.pipe("--blank")["term"], book.term())
        self.assertEqual(book.file.read_bytes(), snapshot)

    def test_existing_fixture_is_not_replaced(self):
        original = self.pipe()
        self.assertTrue(original["term"]["demo"] and original["term"]["desks"])
        file = self.directory / "scorebook-v1.json"
        snapshot = file.read_bytes()
        self.assertEqual(self.pipe("--blank")["term"], original["term"])
        self.assertEqual(file.read_bytes(), snapshot)

    def test_snapshot_recovery_precedes_first_launch(self):
        backup = self.directory / "snapshots" / "previous.json"
        backup.parent.mkdir()
        old = Book(backup.parent)
        backup.write_bytes(old.file.read_bytes())
        restored = self.pipe("--blank")
        self.assertTrue(restored["warning"])
        self.assertEqual(restored["term"], old.term())
        self.assertFalse((self.directory / "scorebook-v1.json").exists())

    def test_existing_invalid_file_is_never_reset(self):
        file = self.directory / "scorebook-v1.json"
        file.write_bytes(b"{")
        with self.assertRaises(ValueError):
            Book(self.directory, demo=False)
        self.assertEqual(file.read_bytes(), b"{")


if __name__ == "__main__":
    unittest.main()
