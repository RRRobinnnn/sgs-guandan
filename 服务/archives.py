"""Local desktop snapshots. Restoring a term always creates a separate copy."""
import base64
from copy import deepcopy
from datetime import date, datetime
from itertools import combinations
import json
import re

from league import Problem, check, key, label, score, team, uid, verify_teams
import unified

FORMAT = "SGS-guandan-term-1"
UNIFIED_FORMAT = "SGS-unified-term-2"
LIMIT = 24 * 1024 * 1024
INVALID = "文件内容有误，请使用由 SGS 生成的完整学期备份。"


def term_format(term):
    # Earlier clients would silently drop personal matches on v1 imports.
    return UNIFIED_FORMAT if "unified" in term else FORMAT


def export_bytes(term):
    content = json.dumps(dict(format=term_format(term), term=term), ensure_ascii=False,
                         separators=(",", ":"), allow_nan=False).encode("utf-8")
    check(len(content) <= LIMIT, "学期文件过大，请退出积分板后备份整个数据文件夹。")
    return content


def export_term(term):
    return dict(base64=base64.b64encode(export_bytes(term)).decode("ascii"))


def calendar_copy(old, ids):
    roster = old["roster"]
    count = len(roster)
    check(2 <= count <= 200 and len(set(roster)) == count and set(roster) <= ids.keys(), INVALID)
    check(len(old["rounds"]) == count - 1 + count % 2, INVALID)
    remaining = {frozenset(pair) for pair in combinations(roster, 2)}
    result = dict(id=uid(), roster=[ids[i] for i in roster], rounds=[])
    for r in old["rounds"]:
        bye = r["bye"]
        check((count % 2 and bye in roster) or (count % 2 == 0 and bye is None), INVALID)
        check(len(r["pairs"]) == count // 2, INVALID)
        on_day = {bye} if bye is not None else set()
        pairs = []
        for a,b in r["pairs"]:
            pair = frozenset([a,b])
            check(pair in remaining and on_day.isdisjoint(pair), INVALID)
            remaining.remove(pair)
            on_day.update(pair)
            pairs.append([ids[a],ids[b]])
        result["rounds"].append(dict(day=match_day(r["day"]), pairs=pairs, bye=ids.get(bye)))
    check(not remaining, INVALID)
    return result


def match_day(raw):
    day = date.fromisoformat(raw)
    check(day.isoformat() == raw and day.year >= 2000, INVALID)
    return raw


def duplicate(raw):
    """Copy only typed league fields. No stored identifiers or derived scores are trusted."""
    check(type(raw["demo"]) is bool, INVALID)
    first = raw["first"]
    score(first, "A2")
    copy = dict(id=uid(), name=label(raw["name"],32), demo=raw["demo"], first=first, teams=[], desks=[])
    mapping = {}
    check(isinstance(raw["teams"], list) and isinstance(raw["desks"], list), INVALID)
    for old in raw["teams"]:
        check(isinstance(old["id"],str) and old["id"] not in mapping and type(old["retired"]) is bool, INVALID)
        record = team(old)
        record["retired"] = old["retired"]
        mapping[old["id"]] = record["id"]
        copy["teams"].append(record)
    verify_teams(copy["teams"])
    if raw.get("calendar"):
        copy["calendar"] = calendar_copy(raw["calendar"],mapping)
    for old in raw["desks"]:
        check(type(old["number"]) is int and 1 <= old["number"] <= 100 and old["a"] != old["b"], INVALID)
        # Closed tables preserve history and cannot conflict with any current phone session.
        desk = dict(id=uid(), number=old["number"], day=match_day(old["day"]), closed=True,
                    version=0, a=mapping[old["a"]], b=mapping[old["b"]], games=[])
        check(isinstance(old["games"], list), INVALID)
        for g in old["games"]:
            score(first,g["result"])
            check(type(g["void"]) is bool and type(g["changed"]) is bool, INVALID)
            when = datetime.fromisoformat(g["time"]).isoformat(timespec="seconds")
            source = g["source"]
            check(source in ("示例","Mac","Windows","记分页","补录"), INVALID)
            desk["games"].append(dict(id=uid(),result=g["result"],time=when,source=source,
                                      void=g["void"],changed=g["changed"]))
        copy["desks"].append(desk)
    if "unified" in raw:
        unified.validate(raw["unified"])
        copy["unified"] = deepcopy(raw["unified"])
    return copy


def versions(book):
    folder = book.file.parent / "snapshots"
    return sorted([p.stem for p in folder.glob("*.json")
                   if re.fullmatch(r"previous|\d{4}-\d{2}-\d{2}",p.stem) and p.is_file()],reverse=True)


def unique_keys(pairs):
    record = dict(pairs)
    check(len(record) == len(pairs), "这份备份有重复字段，无法可靠还原。请重新导出。")
    return record


def preview(book, body):
    # A failed preview must not leave an older copy available for confirmation.
    book.candidate = None
    try:
        if "stored" in body:
            version = body["stored"]
            check(version in versions(book), "这份自动备份已更新，请重新选择。")
            path = book.file.parent / "snapshots" / (version+".json")
            old = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_keys)
            term = next((t for t in old["terms"] if t["id"]==body["term"]),None)
            check(term is not None, "这份备份中还没有这个学期。请换一份较新的备份。")
        else:
            content = body["file"]
            check(isinstance(content,str) and len(content.encode())<=LIMIT, INVALID)
            obj = json.loads(content, object_pairs_hook=unique_keys)
            term = obj["term"]
            check(obj["format"] == term_format(term), "请选择本机学期备份。在线学期请在联网联赛中恢复。")
        candidate = duplicate(term)
        check(candidate["id"] not in [t["id"] for t in book.data["terms"]], INVALID)
    except (KeyError, ValueError, TypeError, AttributeError, UnicodeError, OverflowError, RecursionError):
        raise Problem(INVALID)
    book.candidate = candidate
    extra = {}
    if "unified" in candidate:
        u = candidate["unified"]
        history = u.get("season", [])
        phase = {"uReview": "公示中", "uSeal": "已封榜"}.get(history[-1]["op"] if history else None, "进行中")
        extra = dict(players=len(u["players"]), matches=len(u["matches"]), phase=phase)
    return dict(id=candidate["id"], name=candidate["name"], demo=candidate["demo"],
                teams=len(candidate["teams"]), desks=len(candidate["desks"]), first=candidate["first"],
                games=sum(not g["void"] for m in candidate["desks"] for g in m["games"]), **extra)


def recover(book, body):
    candidate = getattr(book,"candidate",None)
    check(candidate and candidate["id"]==body.get("id"), "请先重新预览需要恢复的学期。",409)
    name = label(body.get("name"),32)
    check(all(key(t["name"])!=key(name) for t in book.data["terms"]), "该学期名已存在，请另起一个名字。")
    loaded = dict(candidate, name=name)
    current = book.data
    data = dict(current, terms=current["terms"]+[loaded], selected=loaded["id"], rev=current["rev"]+1)
    book.save(data)
    book.data = data
    book.candidate = None
    return book.view(loaded["id"])


def perform(book, action, body):
    with book.lock:
        if action == "list":
            return dict(versions=versions(book),warning=getattr(book,"warning",""))
        if action == "export":
            return export_term(book.term(body.get("term")))
        if action == "preview":
            return preview(book,body)
        if action == "recover":
            return recover(book,body)
        raise Problem("未知备份操作。")
