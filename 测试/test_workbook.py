"""Run using a Python environment with openpyxl. Workbook creation uses system Python."""

import datetime
from io import BytesIO
import json
from pathlib import Path
import subprocess
import unittest
from xml.etree import ElementTree as ET
import zipfile

try:
    import openpyxl
except ImportError:
    openpyxl = None


_SERVER = Path(__file__).resolve().parents[1] / "服务"
_PYTHON = """
import json, sys
sys.path.insert(0, sys.argv[1])
from workbook import make_book
sys.stdout.buffer.write(make_book(*json.load(sys.stdin)))
"""


def render(sheets):
    payload = json.dumps(["2026 秋季 <本学期> & SGS", sheets]).encode()
    return subprocess.check_output(["/usr/bin/python3", "-I", "-B", "-S", "-c",
                                    _PYTHON, str(_SERVER)], input=payload)


@unittest.skipUnless(openpyxl, "Independent Excel readback requires openpyxl")
class WorkbookTests(unittest.TestCase):
    def test_round_trip(self):
        labels = [("排名", 8, "integer"), ("队名", 20, "text"), ("场均", 12, "decimal"),
                  ("胜率", 11, "percent"), ("比赛日期", 14, "date"), ("对手", 22, "text")]
        special = "  星月 & <对家> ‘陆’ \"Ace\"\n" + "长队名" * 10
        formula = '=HYPERLINK("not-a-link","仅文本")'
        rows = [[1, special, 7.125, .625, "2026-12-26", formula],
                [2, "+1+1", 0, 0, "2024-02-29", "@SUM(A1)"],
                [None] * 6, [""] * 6, ["=1+1", "-1+1", 5, 1, "1900-01-01", "甲\x01乙"]]
        sheets = [{"name": "积分榜", "columns": labels, "rows": rows},
                  {"name": "对局 & '日程'", "columns": labels, "rows": []}]
        data = render(sheets)
        self.assertEqual(data, render(sheets))
        with zipfile.ZipFile(BytesIO(data)) as archive:
            self.assertIsNone(archive.testzip())
            for path in archive.namelist():
                xml = ET.fromstring(archive.read(path))
                self.assertIsNone(xml.find(".//{*}f"))
                self.assertNotIn(b'TargetMode="External"', archive.read(path))
        book = openpyxl.load_workbook(BytesIO(data))
        self.assertEqual(book.sheetnames, ["积分榜", "对局 & '日程"])
        tab = book.worksheets[0]
        self.assertEqual(tab.freeze_panes, "A3")
        self.assertEqual(tab.auto_filter.ref, "A2:F7")
        self.assertIn("A1:F1", tab.merged_cells)
        self.assertEqual(tab["A1"].fill.fgColor.rgb, "FF10294C")
        self.assertEqual(tab["A2"].fill.fgColor.rgb, "FFFFCF37")
        self.assertIn("2026 秋季 <本学期> & SGS", tab["A1"].value)
        self.assertEqual([cell.value for cell in tab[2]], [col[0] for col in labels])
        self.assertEqual([cell.value for cell in tab[3]], [
            1, special, 7.125, .625, datetime.datetime(2026, 12, 26), formula])
        self.assertEqual(tab["E4"].value, datetime.datetime(2024, 2, 29))
        self.assertEqual(tab["E7"].value, datetime.datetime(1900, 1, 1))
        self.assertEqual([cell.number_format for cell in tab[3]],
                         ["0", "General", "0.00", "0.00%", "yyyy-mm-dd", "General"])
        self.assertEqual([cell.value for cell in tab[4][2:4]], [0, 0])
        self.assertEqual([cell.value for row in (tab[5], tab[6]) for cell in row], [None] * 12)
        self.assertEqual(tab["F7"].value, "甲�乙")
        for ref in ("F3", "B4", "F4", "A7", "B7"):
            self.assertEqual(tab[ref].data_type, "s")
        self.assertTrue(tab["B3"].alignment.wrap_text)
        self.assertGreater(tab.row_dimensions[3].height, tab.row_dimensions[4].height)
        self.assertEqual(tab.column_dimensions["B"].width, 20)
        empty = book.worksheets[1]
        self.assertEqual(empty.max_row, 2)
        self.assertEqual(empty.auto_filter.ref, "A2:F2")

    def test_wide_and_duplicate_names(self):
        sheets = [{"name": "日期/桌号", "columns": [("日期", 12, "text")], "rows": [["123"]]},
                  {"name": "日期:桌号", "columns": [("分", 11, "integer")] * 28,
                   "rows": [list(range(28))]},
                  {"name": "到场队伍" * 15, "columns": [("队名", 20, "text")], "rows": []}]
        book = openpyxl.load_workbook(BytesIO(render(sheets)))
        self.assertEqual(len(set(book.sheetnames)), 3)
        self.assertTrue(all(len(name) <= 31 for name in book.sheetnames))
        self.assertEqual(book.worksheets[0]["A3"].value, "123")
        self.assertEqual(book.worksheets[1]["AB3"].value, 27)
        self.assertEqual(book.worksheets[1].auto_filter.ref, "A2:AB3")

    def test_term(self):
        rows = [[i + 1, "甲队", "乙队", 8 - i % 3, 3 + i % 3] for i in range(1200)]
        columns = [("局号", 9, "integer"), ("甲", 15, "text"), ("乙", 15, "text"),
                   ("甲队得分", 13, "integer"), ("乙队得分", 13, "integer")]
        data = render([{"name": "逐局明细", "columns": columns, "rows": rows}])
        book = openpyxl.load_workbook(BytesIO(data), read_only=True)
        self.assertEqual(list(book.active.iter_rows(min_row=3, values_only=True)),
                         [tuple(row) for row in rows])
        book.close()


if __name__ == "__main__":
    unittest.main()
