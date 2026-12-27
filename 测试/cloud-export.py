"""Read the actual offline browser download and compare it with the local Python exporter."""
from base64 import b64decode
from datetime import datetime
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
from xml.etree import ElementTree
from zipfile import ZipFile

from openpyxl import load_workbook

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '服务'))
from league import excel


def synthetic(first):
    names = ['=SUM(1,2)', '+彩虹 & <火星>', '-银河', '@ABC', '合成' * 16]
    teams = [dict(id=str(i), name=name, p1='甲' + str(i), p2='乙' + str(i),
                  retired=i == 2, private='TEST_PRIVATE_ROSTER') for i, name in enumerate(names)]
    desks = []
    for j, day in enumerate(['2027-01-01', '2024-02-29', '2024-02-29']):
        games = []
        for i, code in enumerate(['A2', 'B2', 'A3', 'A4', 'B4', 'B3', 'A4']):
            games.append(dict(id=f'g{j}{i}', time=day + 'T17:02:15+08:00', source='记分员',
                              result=code, void=i == 2, changed=i in (2, 4), hidden='TEST_PRIVATE_GAME'))
        desks.append(dict(id='d' + str(j), a=str(j), b=str(j + 1), number=3-j, day=day, games=games))
    return dict(id='TEST_PRIVATE_TERM_ID', name='春/夏:期 & <合成>', teams=teams,
                desks=desks, first=first, demo=False, _bin=['TEST_PRIVATE_ARCHIVED'])


terms = [dict(id='test', name='空学期', first=5, desks=[], teams=[], demo=False)]
terms.extend(synthetic(first) for first in (4, 5, 6))
encoded = subprocess.check_output(['node', str(Path(__file__).with_suffix('.mjs'))],
                                  input=json.dumps(terms).encode(), timeout=45)
downloads = json.loads(encoded)
assert len(downloads) == len(terms)
for term, payload in zip(terms, downloads):
    raw = b64decode(payload, validate=True)
    original = excel(term)
    assert b'TEST_PRIVATE' not in raw
    with ZipFile(BytesIO(raw)) as archive, ZipFile(BytesIO(original)) as baseline:
        assert archive.testzip() is None
        assert sorted(archive.namelist()) == sorted(baseline.namelist())
        assert not archive.comment
        for entry in archive.infolist():
            assert not entry.comment and not entry.extra
            contents = archive.read(entry)
            assert b'TEST_PRIVATE' not in contents
            xml = ElementTree.fromstring(contents)
            assert xml.find('.//{*}f') is None and xml.find('.//{*}hyperlink') is None
            assert all(el.get('TargetMode') != 'External' for el in xml.iter())
    actual, expected = [load_workbook(BytesIO(data)) for data in (raw, original)]
    assert actual.sheetnames == expected.sheetnames == ['学期积分榜', '每局明细', '固定搭档']
    for sheet, reference in zip(actual.worksheets, expected.worksheets):
        assert sheet.freeze_panes == 'A3'
        assert sheet.auto_filter.ref == reference.auto_filter.ref
        assert list(sheet.values) == list(reference.values)
        assert sheet['A1'].fill.fgColor.rgb == 'FF10294C' and sheet['A2'].fill.fgColor.rgb == 'FFFFCF37'
        assert [(c.number_format, c.data_type) for r in sheet for c in r] == [
            (c.number_format, c.data_type) for r in reference for c in r]
    if not term['desks']:
        assert all(s.max_row == 2 for s in actual)
    else:
        assert len(raw) > 24576
        log = actual.worksheets[1]
        assert log['A3'].value == datetime(2024, 2, 29)
        assert log['L5'].value == '作废' and log['J5'].value == log['K5'].value == 0
        assert log['L7'].value == '已更正' and log['C7'].value == 5
        assert actual.worksheets[2]['A3'].data_type == 's'
    print('OK', term['first'], len(raw), 'bytes, rows', [s.max_row - 2 for s in actual])
