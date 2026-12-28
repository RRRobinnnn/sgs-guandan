"""Fixed pairs, individual competitions and durable host transactions."""
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import threading
import unicodedata

from workbook import make_book

CST = timezone(timedelta(hours=8))
RANKS = {2: "二游", 3: "三游", 4: "末游"}


def today():
    return datetime.now(CST).date().isoformat()


def uid():
    return secrets.token_hex(8)


class Problem(Exception):
    def __init__(self, text, status=400):
        super().__init__(text)
        self.status = status


def check(test, message, status=400):
    if not test:
        raise Problem(message, status)


def label(value, limit=20):
    check(isinstance(value, str), "请填写名字。")
    value = " ".join(value.split())
    check(0 < len(value) <= limit, f"名字请填 1 到 {limit} 个字符。")
    check(not any(unicodedata.category(c) in ("Cc", "Cs") or c in "\u202a\u202b\u202d\u202e\u2066\u2067\u2068\u2069\uffff\ufffe" for c in value), "名字中有无法显示的字符。")
    return value


def key(s):
    return "".join(unicodedata.normalize("NFKC", s).casefold().split())


def get(rows, identity):
    for row in rows:
        if row["id"] == identity:
            return row
    raise Problem("找不到这条记录，请刷新后再试。", 404)


def score(first, result):
    check(type(first) is int and first in (4, 5, 6), "头游只能选 4、5 或 6 分。")
    check(isinstance(result, str) and re.fullmatch("[AB][234]", result), "请选择头游队和搭档名次。")
    mate = 5 - int(result[1])
    win, other = first + mate, 6 - mate
    return (win, other) if result[0] == "A" else (other, win)


def team(data, code=None):
    check(isinstance(data, dict), "队伍资料不完整。")
    p, q = label(data.get("p1"), 16), label(data.get("p2"), 16)
    name = data.get("name") or ""
    check(isinstance(name, str), "队名格式不正确。")
    return dict(id=code or uid(), name=label(name if name.strip() else p + " · " + q, 36),
                p1=p, p2=q, retired=False)


def verify_teams(teams):
    names, players = set(), {}
    for t in teams:
        check(key(t["name"]) not in names, "同学期内已有这支队名，请换一个。")
        names.add(key(t["name"]))
        check(key(t["p1"]) != key(t["p2"]), "队员一和队员二重复了。两人同名时可加班级或昵称。")
        if t["retired"]:
            continue
        for p in [t["p1"], t["p2"]]:
            check(key(p) not in players, f"「{p}」重复了，已在「{players.get(key(p), '')}」队。同名可加班级或昵称。")
            players[key(p)] = t["name"]


def position(term, values, exclude=None, historical=False):
    day, n = values.get("day"), values.get("number")
    try:
        valid = isinstance(day, str) and date.fromisoformat(day).isoformat() == day and day >= "2000-01-01"
    except ValueError:
        valid = False
    check(valid, "请选有效的活动日期。")
    check(type(n) is int and 1 <= n <= 100, "桌号应为 1 至 100。")
    a, b = [get(term["teams"], values.get(k)) for k in ("a", "b")]
    check(a != b, "两边要选不同的队伍。")
    if historical:
        prior = get(term["desks"], exclude)
        check(all(not t["retired"] or t["id"] in (prior["a"], prior["b"]) for t in (a, b)),
              "不能把其他已停用的队伍加入历史牌桌。")
        return dict(day=day, number=n, a=a["id"], b=b["id"])
    check(not a["retired"] and not b["retired"], "请先恢复已停用的队伍。")
    for m in term["desks"]:
        if m["id"] == exclude or m["day"] != day or m["closed"]:
            continue
        check(n != m["number"], f"{n} 号桌正在记分，请换一个桌号。", 409)
        for t in (a, b):
            check(t["id"] not in (m["a"], m["b"]), f'{t["name"]} 已在 {m["number"]} 号桌。', 409)
    return dict(day=day, number=n, a=a["id"], b=b["id"])


def new_desk(term, values):
    m = dict(id=uid(), version=0, closed=False, games=[], **position(term, values))
    term["desks"].append(m)
    return m


def draw_calendar(teams, start, demo=False):
    ids = [t["id"] for t in teams if not t["retired"]]
    check(2 <= len(ids) <= 200, "请用 2 到 200 支在用队伍排赛程。")
    try:
        day = date.fromisoformat(start)
        check(day.isoformat() == start and day.year >= 2000, "请先选择首轮日期。")
        day + timedelta(weeks=len(ids))
    except (ValueError, OverflowError, TypeError):
        raise Problem("请换一个可用的首轮日期。")
    # Circle method. One placeholder rotates through all the teams when the field is odd.
    ring = ids + ([None] if len(ids) % 2 else [])
    ring = ring[::2] + ring[1::2][::-1]
    if demo and len(ids) == 4:
        ring = [ids[i] for i in (0,1,3,2)]
    rounds = []
    for i in range(len(ring)-1):
        pairs, bye = [], None
        for k in range(len(ring)//2):
            a, b = ring[k], ring[-1-k]
            if a and b:
                pairs.append([a, b])
            else:
                bye = a or b
        rounds.append(dict(day=(day + timedelta(weeks=i)).isoformat(), pairs=pairs, bye=bye))
        ring = [ring[0]] + ring[2:] + [ring[1]]
    return dict(id=uid(), roster=ids, rounds=rounds)


def open_fixtures(term, body):
    schedule = term.get("calendar")
    check(schedule and schedule["id"] == body.get("calendar"), "赛程已更新，请重新选择。",409)
    i, selected = body.get("round"), body.get("pairs")
    check(type(i) is int and 0 <= i < len(schedule["rounds"]), "轮次无效。")
    pairs = schedule["rounds"][i]["pairs"]
    check(isinstance(selected,list) and selected and all(type(j) is int and 0 <= j < len(pairs) for j in selected),
          "请至少勾选一组对阵。")
    day = body.get("day")
    occupied = {m["number"] for m in term["desks"] if not m["closed"] and m["day"] == day}
    for j in selected:
        a, b = pairs[j]
        for m in term["desks"]:
            if {m["a"],m["b"]} == {a,b}:
                check(m["closed"] and not any(not g["void"] for g in m["games"]),
                      "这组对阵已经开桌或完成。需要再赛时，请手动开新桌。",409)
        free = next((k for k in range(1,101) if k not in occupied),None)
        check(free, "当天已有 100 桌，请先收桌。")
        occupied.add(free)
        new_desk(term, dict(day=day, number=free, a=a, b=b))


def add_game(term, desk, result, source):
    score(term["first"], result)
    desk["games"].append(dict(id=uid(), result=result, void=False, changed=False, source=source,
                               time=datetime.now(CST).isoformat(timespec="seconds")))


def experience(name="体验学期"):
    pairs = [("南风", "小满", "阿夏"), ("北辰", "星河", "小北"),
             ("海盐", "青柠", "阿蓝"), ("红桃", "柚子", "小七")]
    teams = [team(dict(name=n, p1=p, p2=q)) for n, p, q in pairs]
    term = dict(id=uid(), name=name, demo=True, first=5, teams=teams, desks=[])
    current = today()
    past = (date.fromisoformat(current) - timedelta(days=7)).isoformat()
    term["calendar"] = draw_calendar(teams,past,demo=True)
    for d, n, i, j, results in [
        (past, 1, 0, 2, ["A2", "B4", "A3", "A4"]), (past, 2, 1, 3, ["B3", "A2", "B4", "B2"]),
        (current, 1, 0, 1, []), (current, 2, 2, 3, []),
    ]:
        m = new_desk(term, dict(day=d, number=n, a=teams[i]["id"], b=teams[j]["id"]))
        opened = datetime.fromisoformat(d + "T16:30:00+08:00")
        for code in results:
            add_game(term, m, code, "示例")
            m["games"][-1]["time"] = (opened + timedelta(minutes=8*len(m["games"]))).isoformat()
        m["closed"] = bool(results)
    return term


def standings(term, day=None):
    rows = {t["id"]: dict(team=t, points=0, n=0, wins=0, draws=0, losses=0, days=set(), firsts=0)
            for t in term["teams"]}
    for m in term["desks"]:
        if day and m["day"] != day:
            continue
        for g in m["games"]:
            if g["void"]:
                continue
            a, b = score(term["first"], g["result"])
            for side, p, q in (("a", a, b), ("b", b, a)):
                row = rows[m[side]]
                row["points"] += p
                row["n"] += 1
                row["days"].add(m["day"])
                row["firsts"] += int(g["result"][0].lower() == side)
                row["wins" if p > q else "losses" if p < q else "draws"] += 1
    result = sorted((s for s in rows.values() if s["n"]), key=lambda s: -s["points"])
    for i, row in enumerate(result):
        row["days"] = len(row["days"])
        row["rank"] = i + 1 if not i or row["points"] != result[i-1]["points"] else result[i-1]["rank"]
    return result


def excel(term):
    teams = {t["id"]: t for t in term["teams"]}
    rows = []
    for r in standings(term):
        t = r["team"]
        rows.append([r["rank"], t["name"], t["p1"], t["p2"], r["points"], r["days"], r["n"],
                     r["firsts"], r["wins"], r["draws"], r["losses"], r["points"] / r["n"], r["wins"] / r["n"],
                     (2 * r["points"] - (term["first"] + 6) * r["n"]) / r["n"]])
    one = dict(name="学期积分榜", columns=[
        ("排名", 9, "integer"), ("固定队", 21, "text"), ("队员一", 16, "text"), ("队员二", 16, "text"),
        ("总积分", 12, "integer"), ("活动日", 11, "integer"), ("小局", 10, "integer"), ("头游", 10, "integer"),
        ("胜", 9, "integer"), ("平", 9, "integer"), ("负", 9, "integer"), ("局均分", 12, "decimal"), ("胜率", 11, "percent"),
        ("局均净胜分", 16, "decimal")
    ], rows=rows)
    logs = []
    for m in sorted(term["desks"], key=lambda x: (x["day"], x["number"])):
        a, b = teams[m["a"]], teams[m["b"]]
        for i, g in enumerate(m["games"], 1):
            r = g["result"]
            x, y = score(term["first"], r)
            logs.append([m["day"], m["number"], i, a["name"], a["p1"] + " / " + a["p2"], b["name"],
                         b["p1"] + " / " + b["p2"], a["name"] if r[0] == "A" else b["name"], RANKS[int(r[1])],
                         0 if g["void"] else x, 0 if g["void"] else y,
                         "作废" if g["void"] else "已更正" if g["changed"] else "有效",
                         g["source"], g["time"][:19].replace("T", " "), m["id"], g["id"]])
    two = dict(name="每局明细", columns=[
        ("活动日期", 16, "date"), ("桌号", 9, "integer"), ("局号", 9, "integer"),
        ("A 队", 20, "text"), ("A 队搭档", 26, "text"), ("B 队", 20, "text"), ("B 队搭档", 26, "text"),
        ("头游队", 20, "text"), ("搭档名次", 15, "text"), ("A 队积分", 13, "integer"), ("B 队积分", 13, "integer"),
        ("状态", 13, "text"), ("录入来源", 14, "text"), ("录入时间（北京时间）", 25, "text"),
        ("场次编号", 23, "text"), ("小局编号", 23, "text")
    ], rows=logs)
    three = dict(name="固定搭档", columns=[("队名", 24, "text"), ("队员一", 20, "text"), ("队员二", 20, "text"), ("状态", 12, "text")],
                 rows=[[t["name"], t["p1"], t["p2"], "停用" if t["retired"] else "在用"] for t in term["teams"]])
    prefix = "【示例】" if term["demo"] else ""
    sheets = [one, two, three]
    if "unified" in term:
        import unified
        sheets.extend(dict(s, title=f'{prefix}{term["name"]}   ·   综合赛') for s in unified.worksheets(term["unified"]))
    return make_book(f'{prefix}{term["name"]}   ·   掼蛋 {term["first"]} / 3 / 2 / 1', sheets)

def changed_label(desk):
    # Correcting a label must refresh connected phones without invalidating queued results.
    desk["labels"] = desk.get("labels", 0) + 1


def rule_locked(book, term):
    if term["demo"]:
        return False
    return (any(m["games"] for m in term["desks"]) or
            any(item["record"]["games"] for item in book.get("bin", [])
                if item["term"] == term["id"] and item["kind"] == "desk"))


def original_order(term, kind):
    # Inserting by the index at removal reverses consecutive removals. Keep stable slots
    # while the bin is nonempty. Newly added records always follow existing records.
    ids = term.setdefault("savedOrder", {}).setdefault(kind, [])
    seen = set(ids)
    ids.extend(row["id"] for row in term[kind + "s"] if row["id"] not in seen)
    return {key: i for i, key in enumerate(ids)}


def archive_item(book, term, kind, record, title, index):
    if kind == "term":
        n = sum(not g["void"] for m in record["desks"] for g in m["games"])
    else:
        original_order(term, kind)
        n = sum(not g["void"] for g in record.get("games", []))
    item = dict(id=uid(), term=term["id"], kind=kind, when=datetime.now(CST).isoformat(timespec="seconds"),
                name=title, games=n, record=record, index=index, first=term["first"])
    if kind == "term" and "unified" in record:
        item["individual"] = len(record["unified"]["matches"])
    book.setdefault("bin", []).append(item)
    return item


def current(book, body):
    check(type(body.get("rev")) is int and body["rev"] == book["rev"],
          "确认期间有新记录。请查看最新成绩后再操作。", 409)


def restore_item(book, term, body):
    current(book, body)
    item = get(book.get("bin", []), body.get("item"))
    record = item["record"]
    kind = item["kind"]
    check(kind == "term" or item["term"] == term["id"], "请先切换到原来的学期。", 409)
    if kind == "term":
        name = label(body.get("name") or record["name"], 32)
        check(all(key(t["name"]) != key(name) for t in book["terms"]), "学期名称已存在，请换一个名字。")
        record["name"] = name
        for m in record["desks"]:
            m["closed"] = True
            m["version"] += 1
        book["terms"].insert(item["index"], record)
        book["selected"] = record["id"]
        term = record
    elif kind == "desk":
        check(term["demo"] or not record["games"] or item["first"] == term["first"], "请先恢复原计分规则，再恢复这桌成绩。")
        for k in ("a", "b"):
            check(any(t["id"] == record[k] for t in term["teams"]), "这桌的队伍已移除，请先从回收站恢复原队。")
        record["closed"] = True
        record["version"] += 1
        term["desks"].insert(item["index"], record)
    elif kind == "team":
        if body.get("values") is not None:
            record.update(team(body["values"], record["id"]))
        term["teams"].insert(item["index"], record)
        verify_teams(term["teams"])
        if "calendar" in item and (term.get("calendar") or {}).get("id") == item.get("nextPlan"):
            if set(item["calendar"]["roster"]) <= {x["id"] for x in term["teams"]}:
                term["calendar"] = item["calendar"]
    else:
        raise Problem("这条记录暂时不能恢复。")
    book["bin"].remove(item)
    if kind in ("team", "desk") and kind in term.get("savedOrder", {}):
        order = original_order(term, kind)
        term[kind + "s"].sort(key=lambda row: order[row["id"]])
        if not any(o["kind"] == kind and o["term"] == term["id"] for o in book["bin"]):
            del term["savedOrder"][kind]
            if not term["savedOrder"]:
                del term["savedOrder"]
    return term["id"]


def change(book, body, phone=None):
    """One action applies to a private copy. Commit only after full validation."""
    import unified

    op = body.get("op")
    terms = book["terms"]
    if phone is not None:
        if phone.startswith("u."):
            check(op in ("uRound", "uConfirm", "uHold") and
                  phone == f'u.{body.get("term")}.{body.get("match")}', "手机只可以给本桌记分。", 403)
            m = get(get(terms, body["term"])["unified"]["matches"], body.get("match"))
            check(m["status"] in ("open", "submitted"), "本桌已锁定，请联系负责人。", 409)
        else:
            check(op in ("add", "edit", "void", "restore", "close") and phone == body.get("desk"),
                  "手机只可以给本桌记分。", 403)
    if op == "newTerm":
        name, first = label(body.get("name"), 32), body.get("first")
        score(first, "A2")
        check(all(key(x["name"]) != key(name) for x in terms), "学期名称已存在。")
        ts = []
        if body.get("copy"):
            old = get(terms, body.get("term"))
            check(not old["demo"], "示例名单不能复制到空白学期。")
            ts = [team(t) for t in old["teams"] if not t["retired"]]
        term = dict(id=uid(), name=name, demo=False, first=first, teams=ts, desks=[])
        if body.get("copy"):
            unified.roster_copy(old, term)
        terms.append(term)
        book["selected"] = term["id"]
        return term["id"]
    term = get(terms, body.get("term"))
    teams, desks = term["teams"], term["desks"]
    if op in unified.ACTIONS:
        unified.change(book, term, body)
    elif op == "select":
        book["selected"] = term["id"]
    elif op == "restoreItem":
        return restore_item(book, term, body)
    elif op == "renameTerm":
        check(body.get("before") == term["name"], "这个学期已改名，请重新确认。", 409)
        name = label(body.get("name"), 32)
        check(all(t is term or key(t["name"]) != key(name) for t in terms), "学期名称已存在。")
        term["name"] = name
        for m in desks:
            changed_label(m)
    elif op in ("archiveTerm", "restartTerm"):
        current(book, body)
        archive_item(book, term, "term", term, term["name"], terms.index(term))
        terms.remove(term)
        if op == "restartTerm":
            check(not term["demo"], "请为正式比赛新建空白学期。")
            fresh = dict(id=uid(), name=term["name"], demo=False, first=term["first"],
                         teams=[team(t) for t in teams if not t["retired"]], desks=[])
            unified.roster_copy(term, fresh)
            if term.get("calendar") and len(fresh["teams"]) >= 2:
                fresh["calendar"] = draw_calendar(fresh["teams"], term["calendar"]["rounds"][0]["day"])
            terms.append(fresh)
        if not terms:
            terms.append(dict(id=uid(), name="新学期", demo=False, first=5, teams=[], desks=[]))
        book["selected"] = terms[-1]["id"]
        return book["selected"]
    elif op == "rule":
        first = body.get("first")
        score(first, "A2")
        check(not rule_locked(book, term), "本学期已记过分，回收站内成绩也保留原规则。如需更改，请另建学期。", 409)
        term["first"] = first
        for m in desks:
            m["version"] += 1
    elif op == "teams":
        items = body.get("teams")
        check(isinstance(items, list) and 1 <= len(items) <= 100, "一次请添加 1 至 100 支队。")
        teams.extend(team(item) for item in items)
        verify_teams(teams)
    elif op in ("rename", "retire", "replacePair", "archiveTeam"):
        t = get(teams, body.get("team"))
        check(body.get("before") == t, "名单已更新，请重新确认。", 409)
        involved = [m for m in desks if t["id"] in (m["a"], m["b"])]
        if op == "rename":
            changed = team(body.get("values"), t["id"])
            changed["retired"] = t["retired"]
            if changed["name"] == t["name"] == t["p1"] + " · " + t["p2"]:
                changed["name"] = changed["p1"] + " · " + changed["p2"]
            t.update(changed)
            for m in involved:
                changed_label(m)
        elif op == "replacePair":
            # Unrelated tables can continue scoring while a roster change is being checked.
            if "linked" in body:
                linked = [[m["id"], m["version"]] for m in involved if not m["closed"]]
                check(body["linked"] == linked, "原队的牌桌已有新进展，请先核对再更换搭档。", 409)
            else:
                current(book, body)
            check(not t["retired"], "请从在用队伍中更换搭档。")
            new = team(body.get("values"))
            check({key(t["p1"]),key(t["p2"])} != {key(new["p1"]),key(new["p2"])},
                  "两位队员没变。如需改名字或调换顺序，请直接编辑原队。")
            for m in involved:
                if not m["closed"]:
                    check(body.get("close") is True, "原队仍在记分，请先收桌或确认同时收桌。", 409)
                    m["closed"] = True
                    m["version"] += 1
            t["retired"] = True
            teams.append(new)
        elif op == "archiveTeam":
            current(book, body)
            check(not involved, "这支队有关联牌桌，请先移走空桌。有成绩的队伍可以停用。")
            check(not any(o["kind"] == "desk" and o["term"] == term["id"] and
                          o["record"].get("games") and t["id"] in (o["record"]["a"],o["record"]["b"])
                          for o in book.get("bin", [])), "回收站里还有这支队的成绩。请先恢复牌桌，或停用这支队。")
            item = archive_item(book, term, "team", t, t["name"], teams.index(t))
            teams.remove(t)
            if t["id"] in (term.get("calendar") or {}).get("roster", []):
                item["calendar"] = term.pop("calendar")
                if sum(not x["retired"] for x in teams) >= 2:
                    term["calendar"] = draw_calendar(teams, item["calendar"]["rounds"][0]["day"])
                    item["nextPlan"] = term["calendar"]["id"]
        else:
            check(not any(not m["closed"] for m in involved), "这支队仍在牌桌上，请先收桌。")
            t["retired"] = not t["retired"]
        verify_teams(teams)
    elif op == "open":
        new_desk(term, body)
    elif op == "quickPair":
        pairs = body.get("pairs")
        day = body.get("day")
        check(isinstance(pairs, list) and 1 <= len(pairs) <= 100, "请至少选择一组对手，最多 100 桌。")
        if "attending" in body:
            attending = body["attending"]
            check(isinstance(attending, list) and len(attending) in (2*len(pairs), 2*len(pairs)+1),
                  "请核对到场名单。")
            by_id = {t["id"]: t for t in teams if not t["retired"]}
            busy = {m[k] for m in desks if m["day"] == day and not m["closed"] for k in ("a","b")}
            checked = set()
            for t in attending:
                check(isinstance(t, dict) and isinstance(t.get("id"), str) and
                      t == by_id.get(t["id"]) and t["id"] not in checked | busy,
                      "有到场队伍更名、停用或已经开桌，请重新核对。", 409)
                checked.add(t["id"])
        else:
            current(book, body)
        occupied = {m["number"] for m in desks if m["day"] == day and not m["closed"]}
        for pair in pairs:
            check(isinstance(pair, list) and len(pair) == 2 and all(isinstance(x,str) for x in pair),
                  "请检查对阵名单。")
            if "attending" in body:
                check(set(pair) <= checked, "配桌队伍不在到场名单内。")
            n = next((n for n in range(1,101) if n not in occupied),None)
            check(n is not None, "这一天没有足够的空桌，请先收桌。")
            new_desk(term,dict(day=day, number=n, a=pair[0], b=pair[1]))
            occupied.add(n)
    elif op == "plan":
        check(body.get("prior") == (term.get("calendar") or {}).get("id"), "已有新的赛程，请重新打开。",409)
        check(body.get("roster") == [t["id"] for t in teams if not t["retired"]], "名单有变化，请检查并重新排赛。",409)
        term["calendar"] = draw_calendar(teams,body.get("day"))
    elif op == "round":
        open_fixtures(term,body)
    else:
        m = get(desks, body.get("desk"))
        check(type(body.get("version")) is int and body.get("version") == m["version"],
              "本桌记录已变化。这次没有写入，请核对最新比分。", 409)
        if phone is not None:
            check(not m["closed"], "本桌已收桌，请联系负责人。", 409)
        if op == "reopen":
            check(m["closed"], "本桌已在记分。")
            position(term, m, m["id"])
            m["closed"] = False
        elif op == "close":
            check(not m["closed"], "本桌已经收桌。")
            m["closed"] = True
        elif op == "archiveDesk":
            current(book, body)
            scores = [score(term["first"], g["result"]) for g in m["games"] if not g["void"]]
            middle = " ∶ ".join(str(sum(column)) for column in zip(*scores)) if scores else "未记分"
            title = f'{get(teams,m["a"])["name"]} {middle} {get(teams,m["b"])["name"]}'
            archive_item(book, term, "desk", m, f'{m["day"]} · {m["number"]} 号桌 · {title}', desks.index(m))
            desks.remove(m)
        elif op == "move":
            m.update(position(term, body, m["id"], historical=m["closed"]))
        elif op == "add":
            check(not m["closed"], "请先重开本桌。", 409)
            if phone is not None and (m["day"] != today() or "targetDay" in body):
                check(body.get("targetDay") == m["day"], f'这是 {m["day"]} 的牌桌，请确认日期后再记分。', 409)
            add_game(term, m, body.get("result"), "记分页" if phone else "Mac")
        elif op == "batch":
            check(not m["closed"], "请先重开本桌。", 409)
            results = body.get("results")
            check(isinstance(results, list) and 1 <= len(results) <= 64, "每次最多补录 64 局。")
            existing = [g["result"] for g in m["games"] if not g["void"]]
            check(results[:len(existing)] == existing and len(results) > len(existing),
                  "请按顺序填入本桌全部有效赛果。已记录的部分必须一致，且至少新增一局。", 409)
            for code in results[len(existing):]:
                add_game(term, m, code, "补录")
        elif op in ("edit", "void", "restore"):
            game = get(m["games"], body.get("game"))
            check(game["void"] == (op == "restore"), "这局状态已变化，请核对。", 409)
            if op == "edit":
                score(term["first"], body.get("result"))
                game["result"] = body["result"]
                game["changed"] = True
            else:
                game["void"] = (op == "void")
        else:
            raise Problem("找不到该操作。")
        m["version"] += 1
    return term["id"]


class Book:
    def __init__(self, directory, *, demo=True):
        self.file = Path(directory) / "scorebook-v1.json"
        self.lock = threading.RLock()
        self.links = {}
        self.recent = {}
        self.warning = ""
        latest = self.file.parent / "snapshots" / "previous.json"
        if self.file.exists() or latest.exists():
            try:
                self.data = json.loads(self.file.read_text(encoding="utf-8"))
            except (FileNotFoundError, ValueError, RecursionError):
                if not latest.is_file():
                    raise
                self.data = json.loads(latest.read_text(encoding="utf-8"))
                if self.file.is_file():
                    shutil.copyfile(self.file, latest.parent / ("unreadable-" + uid() + ".json"))
                self.warning = "积分册不能读取，已载入上一次修改前的副本。请核对最后一局，损坏的原文件已另存。"
            check(self.data.get("format") == 1 and self.data["terms"], "此积分册版本不兼容。")
            get(self.data["terms"], self.data["selected"])
            for term in self.data["terms"]:
                if "unified" in term:
                    import unified
                    unified.validate(term["unified"])
                if term.get("demo") and term.get("desks") and len(term.get("teams",[])) == 4 and not any(t["retired"] for t in term["teams"]) and "calendar" not in term:
                    term["calendar"]=draw_calendar(term["teams"],term["desks"][0]["day"],demo=True)
                for m in term["desks"]:
                    for g in m["games"]:
                        if g["source"]=="示例" and "T16:62:" in g["time"]:
                            g["time"]=g["time"].replace("T16:62:","T17:02:")
        else:
            first = experience() if demo else dict(id=uid(), name="新学期", demo=False, first=5, teams=[], desks=[])
            self.data = dict(format=1, terms=[first], rev=1, selected=first["id"])
            self.save(self.data)

    @staticmethod
    def _atomic(file, data):
        tmp = file.with_suffix(".pending")
        with tmp.open("w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, file)

    def save(self, data):
        if data is not self.data and self.data.get("rev"):
            # Keep yesterday's closing state on the first edit each day, as well as one-step recovery.
            folder = self.file.parent / "snapshots"
            folder.mkdir(mode=0o700, exist_ok=True)
            daily = folder / (today() + ".json")
            if not daily.exists():
                self._atomic(daily,self.data)
            self._atomic(folder / "previous.json",self.data)
        self._atomic(self.file,data)

    def term(self, tid=None):
        return get(self.data["terms"], tid or self.data["selected"])

    def _linkable(self, tid, mid):
        term = self.term(tid)
        if isinstance(mid, str) and mid.startswith("u."):
            # A restored term retains the original match ids, but never its links.
            check(mid.startswith(f'u.{term["id"]}.'), "请核对学期和桌码。", 403)
            m = get(term.get("unified", {}).get("matches", []), mid.split(".", 2)[-1])
            check(m["status"] in ("open", "submitted"), "本桌已锁定。", 409)
        else:
            m = get(term["desks"], mid)
            check(not m["closed"], "本桌已经收桌。", 409)
        return m

    def link(self, tid, mid):
        with self.lock:
            self._linkable(tid, mid)
            if mid not in self.links:
                self.links[mid] = (self.term(tid)["id"], secrets.token_urlsafe(20))
            return self.links[mid][1]

    def renew_link(self, request):
        with self.lock:
            tid, mid = request.get("term"), request.get("desk")
            m = self._linkable(tid, mid)
            check(type(request.get("version")) is int and m["version"] == request.get("version") and
                  self.links.get(mid) == (tid, request.get("key")),
                  "桌码或本桌成绩已更新，请重新核对。", 409)
            self.links.pop(mid)
            return self.link(tid, mid)

    def mobile(self, secret):
        for mid, (tid, token) in self.links.items():
            if token == secret:
                return tid, mid
        raise Problem("此桌码已失效。请在 Mac 上重新扫码。", 403)

    def act(self, body, secret=None):
        check(isinstance(body, dict) and type(body.get("op")) is str, "请求格式不正确。")
        req = body.get("req")
        check(type(req) is str and re.fullmatch("[a-f0-9]{16,64}", req), "缺少本次操作编号。")
        with self.lock:
            mid = None
            if secret is not None:
                tid, mid = self.mobile(secret)
                check(tid == body.get("term"), "桌码与学期不符。", 403)
            if req in self.recent:
                actor, prior, selected = self.recent[req]
                check(actor == mid and prior == body, "该操作编号已使用。", 409)
                check(any(t["id"] == selected for t in self.data["terms"]), "这个学期已移入回收站。", 409)
                return selected
            copy = deepcopy(self.data)
            tid = change(copy, body, mid)
            copy["rev"] += 1
            self.save(copy)
            self.data = copy
            self.recent[req] = mid, body, tid
            if len(self.recent) > 3000:
                self.recent.pop(next(iter(self.recent)))
            if body["op"] in ("reopen", "move", "archiveDesk"):
                self.links.pop(body["desk"], None)
            if body["op"] in ("uCorrect", "uResume", "uRestore", "uVoid", "uPenalty"):
                self.links.pop(f'u.{tid}.{body["match"]}', None)
            if body["op"] == "uReview":
                self.links = {k: v for k, v in self.links.items() if not k.startswith(f"u.{tid}.")}
            if body["op"] in ("archiveTerm", "restartTerm"):
                self.links = {k:v for k, v in self.links.items() if v[0] != body["term"]}
            if body["op"] in ("rename", "replacePair"):
                changed = get(self.term(tid)["teams"], body["team"])
                if body["op"] == "replacePair" or any(changed[k] != body["before"][k] for k in ("p1", "p2")):
                    for desk in self.term(tid)["desks"]:
                        if desk["closed"] and body["team"] in (desk["a"], desk["b"]):
                            self.links.pop(desk["id"], None)
            return tid

    def view(self, tid=None, secret=None, after=None):
        with self.lock:
            if secret is not None:
                tid, mid = self.mobile(secret)
                term = self.term(tid)
                if mid.startswith("u."):
                    u = term["unified"]
                    m = get(u["matches"], mid.split(".", 2)[-1])
                    rev = self.data["rev"]
                    if str(rev) == after:
                        return dict(unchanged=True, today=today())
                    public = dict(schema=1, target=u["target"], matches=[m],
                                  players=[p for p in u["players"] if p["id"] in m["players"]])
                    return dict(term=dict(id=tid, name=term["name"], demo=term["demo"], first=term["first"],
                                          teams=[], desks=[], unified=public), rev=rev, today=today(), unifiedVersion=1,
                                serverTime=datetime.now(CST).isoformat(timespec="milliseconds"))
                m = get(term["desks"], mid)
                revision = str(m["version"]) + "." + str(m["labels"]) if m.get("labels") else m["version"]
                if str(revision) == after:
                    return dict(unchanged=True, today=today())
                return dict(term={"id":tid, "name":term["name"], "first":term["first"], "demo":term["demo"],
                                  "teams": [t for t in term["teams"] if t["id"] in (m["a"], m["b"])],
                                  "desks": [m]}, rev=revision, today=today())
            term = self.term(tid)
            if str(self.data["rev"]) == after:
                return dict(unchanged=True, today=today(), selected=self.data["selected"])
            return dict(term=term, rev=self.data["rev"], today=today(), selected=self.data["selected"], warning=self.warning,
                        unifiedVersion=1, unifiedSeasonVersion=1,
                        terms=[dict(id=t["id"], name=t["name"], demo=t["demo"]) for t in self.data["terms"]],
                        bin=[{k:o[k] for k in ("id","kind","name","games","when","individual") if k in o} for o in reversed(self.data.get("bin",[]))
                             if o["kind"] == "term" or o["term"] == term["id"]],
                        ruleLocked=rule_locked(self.data, term), standings=standings(term),
                        **({"serverTime": datetime.now(CST).isoformat(timespec="milliseconds")} if "unified" in term else {}))
