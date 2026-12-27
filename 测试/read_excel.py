from collections import defaultdict
from datetime import datetime
from pathlib import Path
import sys
import openpyxl
book=openpyxl.load_workbook(Path(sys.argv[1]))
assert book.sheetnames==['学期积分榜','每局明细','固定搭档']
rows=list(book.worksheets[1].iter_rows(min_row=3,values_only=True))
assert len(rows)==16
days={r[0] for r in rows}
assert len(days)==2
totals=defaultdict(int)
for r in rows:
    datetime.fromisoformat(r[13])
    assert r[9]+r[10]==11
    assert r[4] and r[6] and r[7] in (r[3],r[5])
    totals[r[3]]+=r[9]
    totals[r[5]]+=r[10]
assert dict(totals)==dict(南风=47,北辰=43,海盐=41,红桃=45),totals
for row in book.worksheets[0].iter_rows(min_row=3,values_only=True):
    assert totals[row[1]]==row[4]
    assert row[5]==2 and row[6]==8
    assert row[13]==(row[4]*2-8*11)/8
print("Excel independently read 16 games, 2 dates, 4 pairs, 176 total PASS")
