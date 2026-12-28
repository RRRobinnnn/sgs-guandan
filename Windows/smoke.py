"""Runs only with --self-test. No browser, real data folder or external requests."""
from http.client import HTTPConnection
from io import BytesIO
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import server
import updater


def request(hub, route, *, body=None, auth=None, status=200, raw=False, extra=None, headers_out=None):
    conn = HTTPConnection("127.0.0.1", hub.local.server_port, timeout=8)
    try:
        headers = {"X-SGS-Token": hub.admin if auth is None else auth, "Content-Type": "application/json"}
        headers.update(extra or {})
        data = json.dumps(body).encode() if body is not None else None
        conn.request("POST" if data else "GET", route, data, headers)
        response = conn.getresponse()
        assert response.status == status, f"HTTP {response.status}, expected {status}"
        if headers_out is not None:
            headers_out.update(response.headers)
        content = response.read()
        return content if raw else json.loads(content)
    finally:
        conn.close()


def resources(hub):
    headers = {}
    index = request(hub, "/", raw=True, headers_out=headers).decode()
    assert "SGS" in index and 'name="sgs-league"' not in index
    includes = set(re.findall(r'(?:src|href)="(?:\./)?([\w.-]+\.(?:css|js))"', index))
    required = {"app.js", "cloud.js", "cloud-export.js", "cloud.css", "live.js",
                "stadium.css", "frames.js", "tabletop.js", "advisor.js", "insights.js",
                "unified.js", "unified-score.js", "unified.css"}
    assert required <= includes <= server.FILES
    origin = "https://sgs-guandan-league.vastolive25.chatgpt.site"
    allowed = re.search(r"(?:^|;)\s*connect-src\s+([^;]+)", headers["Content-Security-Policy"])
    assert allowed and set(allowed[1].split()) == {"'self'", origin}
    assert headers["Referrer-Policy"] == "no-referrer"
    public = server.HERE / "static"
    assert {p.name for p in public.iterdir()} == server.FILES
    views = {f"score-{i:02}.webp" for i in range(33)}
    assert views | {"afternoon.jpg", "clubroom.jpg", "medals.jpg"} <= server.FILES
    kinds = {".js": "text/javascript", ".css": "text/css", ".webp": "image/webp",
             ".jpg": "image/jpeg", ".mp4": "video/mp4"}
    for name in sorted(server.FILES):
        path = public / name
        assert path.is_file() and path.stat().st_size > 0
        if path.suffix not in kinds:
            continue
        headers = {}
        data = request(hub, "/" + name, raw=True, headers_out=headers)
        assert headers["Content-Type"].split(";")[0] == kinds[path.suffix] and data == path.read_bytes()
        if name in views:
            assert data[:4] == b"RIFF" and data[8:12] == b"WEBP"
            assert int.from_bytes(data[4:8], "little") + 8 == len(data)
        elif name == "cutaway.mp4":
            assert data[4:8] == b"ftyp" and b"moov" in data and b"mdat" in data
        elif name == "cloud.js":
            for marker in (origin, "X-SGS-Invite", "clubBlocked", "onlineRequest", "cloudUnsent", "ai/analyze"):
                assert marker.encode() in data
        elif name == "cloud-export.js":
            assert b"exportClubXlsx" in data
        elif name == "frames.js":
            frames = json.JSONDecoder().raw_decode(data.decode().split("window.SGSFrames=", 1)[1].lstrip())[0]
            assert len(frames) == len(views) and all(len(frame["clip"]) == 16 for frame in frames)
    for name in ("server.py", "scorebook-v1.json", ".env"):
        request(hub, "/" + name, status=404)


def check_export(hub, term, phone):
    headers = {}
    data = request(hub, f"/api/export?term={term}", raw=True, headers_out=headers)
    assert headers["Content-Type"] == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    with ZipFile(BytesIO(data)) as z:
        assert z.testzip() is None
        for name in z.namelist():
            xml = z.read(name)
            assert hub.admin.encode() not in xml and phone.encode() not in xml
            assert ET.fromstring(xml).find(".//{*}f") is None and b'TargetMode="External"' not in xml
        names = [node.get("name") for node in ET.fromstring(z.read("xl/workbook.xml")).findall(".//{*}sheet")]
        assert names == ["学期积分榜", "每局明细", "固定搭档"]
        def cells(sheet):
            xml = ET.fromstring(z.read(f"xl/worksheets/sheet{sheet}.xml"))
            return {c.get("r"): "".join(c.itertext()) for c in xml.findall(".//{*}c")}
        standings, logs, teams = map(cells, range(1, 4))
        assert [standings[c] for c in ("B3", "E3", "B4", "E4")] == ["南队", "22", "北队", "18"]
        assert [logs[f"C{i}"] for i in range(3, 7)] == ["1", "2", "3", "4"] and "C7" not in logs
        assert [logs["J3"], logs["K3"], logs["J5"], logs["K5"]] == ["6", "4", "5", "5"]
        assert teams["A5"] == "=1+1" and teams["A6"] == "西队"


def check_individual(hub, term, day, write, original):
    current = request(hub, "/api/read")
    people = write("uPlayers", term=term, rev=current["rev"], names=["虚构" + str(i) for i in range(8)])
    ids = [p["id"] for p in people["term"]["unified"]["players"]]
    draw = write("uDraw", term=term, rev=people["rev"], by="社长", day=day,
                 gd=ids[:4], tx=ids[4:], minutes=35, slow=False)
    gd, tx = draw["term"]["unified"]["matches"]
    assert gd["game"] == "gd" and tx["game"] == "tx" and tx["started"] == gd["started"]
    phone = request(hub, f"/api/invite?term={term}&desk=u.{term}." + tx["id"])["key"]
    base = dict(op="uRound", term=term, version=1, by="录入员", req=secrets.token_hex(12))
    request(hub, "/api/write", auth=phone, body=dict(base, match=gd["id"], round="A2"), status=403)
    for i, amounts in enumerate([[520, 440, 360, 280], [460, 420, 380, 340]]):
        half = dict(chips=amounts, hands=6, wait=0, missed=0, duration=700)
        body = dict(base, match=tx["id"], version=i+1, round=half, req=secrets.token_hex(12))
        view = request(hub, "/api/write", auth=phone, body=body)["term"]
        assert not view["teams"] and not view["desks"] and len(view["unified"]["matches"]) == 1
    final = write("uConfirm", term=term, match=tx["id"], version=3, by="复核员")
    assert final["term"]["desks"] == original and final["term"]["unified"]["matches"][1]["status"] == "confirmed"
    data = request(hub, f"/api/export?term={term}", raw=True)
    with ZipFile(BytesIO(data)) as z:
        assert z.testzip() is None and "xl/worksheets/sheet6.xml" in z.namelist()
        xml = ET.fromstring(z.read("xl/worksheets/sheet5.xml"))
        cells = {c.get("r"): "".join(c.itertext()) for c in xml.findall(".//{*}c")}
        assert round(float(cells["H7"]), 2) == 72.91 and cells["N7"] == "180" and cells["S7"] == "700"
    return final["term"]["unified"]


def check_archive(hub, term, phone):
    for action in ("list", "preview", "export", "recover"):
        request(hub, "/api/archive/" + action, auth=phone, body={"term": term}, status=403)
    assert "previous" in request(hub, "/api/archive/list", body={})["versions"]
    original = request(hub, "/api/read")["term"]
    data = request(hub, "/api/archive/export", body={"term": term}, raw=True)
    assert hub.admin.encode() not in data and phone.encode() not in data
    obj = json.loads(data)
    assert obj["term"] == original and obj["format"] == "SGS-unified-term-2"
    # Preserve both desktop labels, including on the Windows-localized build.
    logs = obj["term"]["desks"][0]["games"]
    for row, source in zip(logs, ("Mac", "Windows")):
        row["source"] = source
    # A normal API submission is limited to 200 kB. Valid larger files still round-trip.
    preview = request(hub, "/api/archive/preview", body={"file": " " * 200001 + json.dumps(obj)})
    assert request(hub, "/api/read")["term"] == original
    restore = {"id": preview["id"], "name": "独立核验"}
    clone = request(hub, "/api/archive/recover", body=restore)["term"]
    assert clone["id"] != term and clone["unified"] == original["unified"]
    assert [x["source"] for x in clone["desks"][0]["games"][:2]] == ["Mac", "Windows"]
    request(hub, "/api/archive/recover", body=restore, status=409)
    assert request(hub, f"/api/read?term={term}")["term"] == original


def run(serving, exclusive, in_use):
    if not __debug__:
        raise RuntimeError("Run self-test without Python optimization.")
    if os.name == "nt":
        import panel
        assert sys.flags.isolated and sys.maxsize > 2**32
        assert Path(sys.executable).parent.samefile(server.HERE)
        assert (server.HERE / "python314.zip").is_file()
        panel.run(None, None, hidden=True)
    with tempfile.TemporaryDirectory(prefix="sgs-score-") as folder:
        root = Path(folder) / "虚构学期"
        with serving(root) as hub:
            assert hub.local.server_address[0] == "127.0.0.1" and hub.lan is None
            try:
                with exclusive(root):
                    raise AssertionError("duplicate scorebook lock")
            except in_use:
                pass
            resources(hub)
            fresh = request(hub, "/api/read")
            assert len(fresh["terms"]) == 1 and not fresh["term"]["demo"]
            assert not fresh["term"]["teams"] and not fresh["term"]["desks"] and not fresh["standings"]
            assert not fresh["term"].get("unified") and not fresh["bin"]
            request(hub, "/api/read", auth="", status=403)
            request(hub, "/api/read", extra={"Host": "invalid.test"}, status=403)
            request(hub, "/api/read", extra={"Origin": "http://invalid.test"}, status=403)

            def write(op, **values):
                return request(hub, "/api/write", body=dict(op=op, req=secrets.token_hex(12), **values))

            view = write("newTerm", name="离线自测", first=4)
            term, day = view["term"]["id"], view["today"]
            pairs = write("teams", term=term, teams=[
                dict(name="北队", p1="测甲", p2="测乙"), dict(name="南队", p1="测丙", p2="测丁"),
                dict(name="=1+1", p1="测戊", p2="测己"), dict(name="西队", p1="测庚", p2="测辛")])
            a, b, c, d = (row["id"] for row in pairs["term"]["teams"])
            desk = write("open", term=term, day=day, number=1, a=a, b=b)["term"]["desks"][0]
            mid = desk["id"]
            other = write("open", term=term, day=day, number=2, a=c, b=d)["term"]["desks"][1]
            invite = request(hub, f"/api/invite?term={term}&desk={mid}")
            assert not invite["lan"] and hub.lan is None
            phone = invite["key"]
            request(hub, f"/api/export?term={term}", auth=phone, status=403)
            request(hub, f"/api/invite?term={term}&desk={mid}", auth=phone, status=403)
            request(hub, "/api/network", auth=phone, body={"ip": ""}, status=403)
            visible = request(hub, "/api/read", auth=phone)["term"]
            assert [row["id"] for row in visible["teams"]] == [a, b]
            assert [row["id"] for row in visible["desks"]] == [mid]
            phone_add = dict(op="add", req=secrets.token_hex(12), term=term, desk=mid,
                             version=desk["version"], result="A3", targetDay=day)
            request(hub, "/api/write", body={**phone_add, "desk": other["id"]}, auth=phone, status=403)
            request(hub, "/api/write", body={**phone_add, "op": "rule", "first": 5}, auth=phone, status=403)
            for _ in range(2):
                reply = request(hub, "/api/write", body=phone_add, auth=phone)
                assert len(reply["term"]["desks"][0]["games"]) == 1
            request(hub, "/api/write", body={**phone_add, "req": secrets.token_hex(12)}, status=409)
            version = reply["term"]["desks"][0]["version"]
            for result in ("B2", "A4", "B3"):
                updated = write("add", term=term, desk=mid, version=version, result=result)
                version = updated["term"]["desks"][0]["version"]
            assert updated["term"]["desks"][0]["day"] == day
            assert [(r["team"]["id"], r["rank"], r["points"], r["n"], r["draws"])
                    for r in updated["standings"]] == [(b, 1, 22, 4, 1), (a, 2, 18, 4, 1)]
            assert not updated["term"]["desks"][1]["games"]
            check_export(hub, term, phone)
            unified = check_individual(hub, term, day, write, updated["term"]["desks"])
            old = hub.admin
        with serving(root) as second:
            assert second.admin != old
            request(second, "/api/read", auth=old, status=403)
            request(second, "/api/read", auth=phone, status=403)
            saved = request(second, "/api/read")["term"]
            assert saved["id"] == term and saved["first"] == 4
            assert saved["unified"] == unified
            assert [g["result"] for g in saved["desks"][0]["games"]] == ["A3", "B2", "A4", "B3"]
            assert (root / "snapshots/previous.json").is_file()
            scoped = request(second, f"/api/invite?term={term}&desk={mid}")["key"]
            check_archive(second, term, scoped)
    # A challenge prevents an unrelated zero-exit binary or an older test from passing CI.
    challenge = os.environ.get("SGS_SMOKE_CHALLENGE") if os.name == "nt" else None
    if challenge:
        assert re.fullmatch("[a-f0-9]{32}", challenge)
        # Exercise path discovery and locking in the embedded runtime under the actual parent.
        with updater.locked(updater.current_image()) as binary:
            assert binary.read(2) == b"MZ"
        assert len(updater.decode(updater.KEY.read_text("ascii").strip())) == 65
        report = dict(challenge=challenge, version=updater.VERSION, python=sys.version.split()[0],
                      static=len(server.FILES), webp=33, games=4, points=[22, 18])
        with (Path(tempfile.gettempdir()) / "sgs-smoke.json").open("x", encoding="ascii") as stream:
            json.dump(report, stream)
