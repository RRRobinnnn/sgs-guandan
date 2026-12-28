"""Create synthetic data with v1.1.0, then reopen with the current source or app."""
import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile


def record(book, op, **fields):
    from league import uid
    book.act(dict(op=op, req=uid(), term=book.term()["id"], rev=book.data["rev"], **fields))


def old_writer(folder):
    from archives import export_term
    from league import Book, standings
    book = Book(folder)
    record(book, "newTerm", name="旧版合成学期", first=4)
    record(book, "teams", teams=[dict(p1="一", p2="二"), dict(p1="三", p2="四")])
    a, b = book.term()["teams"]
    record(book, "open", day="2026-10-18", number=1, a=a["id"], b=b["id"])
    for result in ("A4", "A2", "B3", "A3"):
        desk = book.term()["desks"][0]
        record(book, "add", desk=desk["id"], version=desk["version"], result=result)
    backup = base64.b64decode(export_term(book.term())["base64"])
    assert json.loads(backup)["format"] == "SGS-guandan-term-1"
    (folder / "old.json").write_bytes(backup)
    (folder / "points.json").write_text(json.dumps(standings(book.term())), encoding="utf-8")
    if (Path(sys.argv[2]) / "unified.py").is_file():
        record(book, "uPlayers", names=["选手" + str(i) for i in range(8)])
        u = book.term()["unified"]
        record(book, "uOpen", game="tx", official=True, players=[p["id"] for p in u["players"]],
               day="2026-10-19", by="上段录入", minutes=40, number=3, slow=False)
        m = book.term()["unified"]["matches"][0]
        record(book, "uRound", match=m["id"], version=m["version"], by="上段录入",
               round=dict(chips=[600, 200] + [400]*6, hands=5, wait=0, missed=3))
        (folder / "half.json").write_bytes(base64.b64decode(export_term(book.term())["base64"]))


def continue_session(folder, book, original, points):
    from archives import export_bytes, preview, recover
    from league import Book, standings, Problem
    from unified import scores
    first = original["unified"]["matches"][0]
    assert first["status"] == "open" and len(first["rounds"]) == 1
    keep = book.file.read_bytes()
    staged = preview(book, {"file": (folder / "half.json").read_text(encoding="utf-8")})
    assert staged["matches"] == 1 and keep == book.file.read_bytes()
    record(book, "uRound", match=first["id"], version=first["version"], by="下段录入",
           round=dict(chips=[400]*8, hands=8, wait=0, missed=0))
    record(book, "uConfirm", match=first["id"], version=first["version"]+1, by="见证员")
    record(book, "uReview", by="负责人")
    reopened = Book(folder)
    term = reopened.term()
    event = term["unified"]["matches"][0]
    assert event["rounds"][0] == first["rounds"][0] and event["players"] == first["players"]
    assert abs(scores(event)[first["players"][0]]-(50+44*200/210)) < 1e-9
    assert term["desks"] == original["desks"] and standings(term) == points
    locked = reopened.file.read_bytes()
    try:
        record(reopened, "uRename", player=first["players"][0], name="越权")
    except Problem as e:
        assert e.status == 409
    else:
        raise AssertionError("public review lock was bypassed")
    assert locked == reopened.file.read_bytes()
    duplicate = preview(reopened, {"file": export_bytes(term).decode("utf-8")})
    recovered = recover(reopened, dict(id=duplicate["id"], name="独立还原"))["term"]
    assert recovered["unified"] == term["unified"] and recovered["id"] != term["id"]
    assert Book(folder).term(term["id"]) == term
    print("PASS v2.0 writer and JSON, no rewrite, eight seats midway, continuation, review lock and independent recovery")


def compare(folder):
    import archives
    from league import Book, standings
    from unified import scores
    path = folder / "scorebook-v1.json"
    raw = path.read_bytes()
    before = json.loads(raw)
    original = next(t for t in before["terms"] if t["id"] == before["selected"])
    points = json.loads((folder / "points.json").read_bytes())
    book = Book(folder)
    assert book.view()["term"] == original and standings(original) == points
    archive = (folder / "old.json").read_text(encoding="utf-8")
    preview = archives.preview(book, {"file": archive})
    assert preview["games"] == 4 and preview["first"] == 4
    assert path.read_bytes() == raw
    if "unified" in original:
        return continue_session(folder, book, original, points)
    record(book, "uPlayers", names=["新" + str(i) for i in range(8)])
    ids = [p["id"] for p in book.term()["unified"]["players"]]
    record(book, "uOpen", game="tx", official=True, players=ids, by="录入", minutes=40,
           day="2026-10-25", number=2, slow=False)
    for chips in ([800, 0] + [400] * 6, [400] * 8):
        m = book.term()["unified"]["matches"][0]
        record(book, "uRound", match=m["id"], version=m["version"], by="录入",
               round=dict(chips=chips, hands=9, wait=2, missed=0))
    m = book.term()["unified"]["matches"][0]
    record(book, "uConfirm", match=m["id"], version=m["version"], by="复核")
    book = Book(folder)
    current = dict(book.term())
    event = current.pop("unified")["matches"][0]
    assert event["status"] == "confirmed" and abs(sum(scores(event).values()) - 400) < 1e-9
    assert current == original and standings(book.term()) == points
    assert [t for t in book.data["terms"] if t["id"] != current["id"]] == [
        t for t in before["terms"] if t["id"] != original["id"]]
    preview = archives.preview(book, {"file": archive})
    archives.recover(book, {"id": preview["id"], "name": "独立还原"})
    again = Book(folder)
    assert [r["points"] for r in standings(again.term())] == [r["points"] for r in points]
    assert again.term(original["id"])["unified"]["matches"] == [event]
    print("PASS v1.1.0 actual writer, no startup rewrite, 4-point rule, eight-seat TX, restart and old JSON restore")


if __name__ == "__main__":
    if sys.argv[1] == "--old-writer":
        sys.path.insert(0, sys.argv[2])
        old_writer(Path(sys.argv[3]))
    else:
        legacy = Path(sys.argv[1]).resolve()
        new = Path(sys.argv[2]) if len(sys.argv) == 3 else Path(__file__).resolve().parents[1] / "服务"
        assert (legacy / "league.py").is_file() and (new / "unified.py").is_file()
        with tempfile.TemporaryDirectory(prefix="sgs-legacy-") as data:
            subprocess.run([sys.executable, "-IBS", __file__, "--old-writer", str(legacy), data], check=True)
            sys.path.insert(0, str(new.resolve()))
            compare(Path(data))
