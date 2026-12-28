"""Individual SGS league. All changes are made to the host's private transaction copy."""
from bisect import bisect_left, bisect_right
from collections import Counter
from copy import deepcopy
from datetime import date, datetime, timedelta
from math import sqrt
import re
import secrets
import unicodedata

from league import CST, check, current, get, label, score, uid

SETUP = ("uPlayers", "uTarget", "uRename", "uOpen", "uDraw")
MUTATIONS = ("uHold", "uResume", "uCorrect", "uVoid", "uRestore", "uPenalty")
SEASON = ("uReview", "uSeal", "uReopen")
ACTIONS = SETUP + MUTATIONS + ("uRound", "uConfirm") + SEASON
STATES = {"open": "进行中", "submitted": "待复核", "confirmed": "已确认", "hold": "冻结", "void": "已作废"}
STATE_FIELDS = ("status", "rounds", "signer", "reviewer", "penalties")
INVALID = "综合联赛备份字段、编号或比赛记录有误。"
UNSAFE = re.compile(
    r"sgs-owner-|sgs[ev]-[a-f0-9]{16}|#(?:join|admin|table)=|(?:bearer|github_pat_|ghp_)[a-z0-9._-]{8,}"
    r"|(?:api[_-]?key|password|token|密钥|邀请码)[:=]|javascript:|</?(?:script|iframe|img|svg|object|embed)", re.I)


def number(x, low, high):
    return type(x) is int and low <= x <= high


def normal(s):
    return "".join(unicodedata.normalize("NFKC", s).upper().lower().split())


def text(value, limit=16):
    value = label(value, limit)
    norm = unicodedata.normalize("NFKC", value)
    check(not any(unicodedata.category(c) == "Cf" for c in value) and
          not UNSAFE.search(normal(value)) and
          not re.search(r"(?:^|[^a-z0-9])s\s*k\s*[-_](?:\s*[a-z0-9_-]){8}", norm, re.I),
          "名字、署名或原因中不能包含凭证或不可见内容。")
    return value


def roster_copy(source, target):
    if "unified" in source:
        old = source["unified"]
        target["unified"] = dict(schema=1, target=old["target"], players=deepcopy(old["players"]), matches=[])


def identities(rows):
    check(type(rows) is list and all(isinstance(r, dict) and isinstance(r.get("id"), str)
          and re.fullmatch("[0-9a-f]{16}", r["id"]) for r in rows), INVALID)
    ids = {r["id"] for r in rows}
    check(len(ids) == len(rows), INVALID)
    return ids


def roster(players):
    ids = identities(players)
    check(len(ids) <= 500, "综合联赛每学期至多登记 500 人。")
    names = set()
    for p in players:
        check(set(p) == {"id", "name"} and p["name"] == text(p["name"]), INVALID)
        name = normal(p["name"])
        check(name not in names, "名单中已有这个名字，请用不同昵称区分。")
        names.add(name)
    return ids


def setup(m, roster_ids):
    day = m.get("day")
    try:
        valid_day = isinstance(day, str) and date.fromisoformat(day).isoformat() == day and day >= "2000-01-01"
    except ValueError:
        valid_day = False
    check(valid_day and number(m.get("number"), 1, 99), "请核对活动日期和 1 至 99 的桌号。")
    check(m.get("game") in ("gd", "tx") and type(m.get("official")) is bool and
          type(m.get("slow")) is bool and type(m.get("minutes")) is int and
          m["minutes"] in (30, 35, 40), "请核对项目、场次类型和时长。")
    seats = m.get("players")
    check(type(seats) is list and 4 <= len(seats) <= (4 if m["game"] == "gd" else 8) and
          all(isinstance(i, str) and i in roster_ids for i in seats) and len(set(seats)) == len(seats),
          "掼蛋请选 4 人，德州请选 4 至 8 人，名单不可重复。")


def conflicts(matches):
    official, tables, players = set(), set(), set()
    for m in matches:
        d = m["day"]
        if m["official"]:
            slots = {(d, i) for i in (m["penalties"] if m["status"] == "void" else m["players"])}
            check(official.isdisjoint(slots), "有人当天已经登记正式赛，每人每天限一场。", 409)
            official.update(slots)
        if m["status"] in ("open", "submitted", "hold"):
            table = (d, m["number"])
            check(table not in tables, "同日已有这张综合联赛牌桌，请换桌号。", 409)
            tables.add(table)
            seats = {(d, i) for i in m["players"]}
            check(players.isdisjoint(seats), "有人仍在同日其他综合牌桌，请先完成复核。", 409)
            players.update(seats)


def rounds(m, values):
    check(type(values) is list and len(values) <= (4 if m["game"] == "gd" else 2), "请核对比赛局数。")
    n = len(m["players"])
    for r in values:
        if m["game"] == "gd":
            score(5, r)
        else:
            check(isinstance(r, dict) and set(r) - {"duration", "firstOut"} == {"chips", "hands", "wait", "missed"} and
                  number(r["hands"], 1, 100) and number(r["wait"], 0, 40) and number(r["missed"], 0, n),
                  "每段至少完成一手，请核对手数、等待时间和漏交大盲人数。")
            chips = r["chips"]
            check(type(chips) is list and len(chips) == n and
                  all(number(c, 0, n * 400) and c % 10 == 0 for c in chips) and sum(chips) == n * 400,
                  f"筹码须为非负的 10 的倍数，每段合计应为 {n * 400}。")
            if "duration" in r:
                check(number(r["duration"], 1, 7200), "每段时长须为 1 至 7200 秒的整数。")
            if "firstOut" in r:
                check("duration" in r and number(r["firstOut"], 1, r["duration"]) and 0 in chips,
                      "首次出局需有人余额为零，秒数须在 1 和该段时长之间。")
    return deepcopy(values)


def result(m):
    return {k: deepcopy(m[k]) for k in STATE_FIELDS}


def record(m, body, at=None):
    op = body["op"]
    # Even an old, full log must be resolvable before review. At most one
    # resume, four hands and one confirmation can follow the ordinary limit.
    check(len(m["log"]) < 200 or (m["status"] in ("open", "submitted", "hold") and
          op in ("uResume", "uRound", "uConfirm", "uVoid")), "已达操作上限，只能完成本桌或双人作废。", 409)
    by = text(body.get("by"))
    entry = dict(op=op, by=by, at=at or datetime.now(CST).isoformat(timespec="seconds"), reason="")
    if op in MUTATIONS:
        entry.update(reason=text(body.get("reason"), 100), before=result(m))
    if op in ("uPenalty", "uVoid"):
        second = text(body.get("reviewer"))
        check(normal(by) != normal(second), "请另一人复核并署名。")
        entry["reviewer"] = second
        ids = body.get("penalties")
        check(type(ids) is list and all(i in m["players"] for i in ids) and
              len(ids) == len(set(ids)) and (m["official"] or (not ids and op == "uVoid")),
              "纪律处分只适用于本桌正式参赛者。")
    state = m["status"]
    check((op == "uRestore") == (state == "void"), "该操作与当前作废状态不符。", 409)
    count = 4 if m["game"] == "gd" else 2
    if op == "uRound":
        check(state == "open", "本桌不在记分中。", 409)
        m["rounds"] = rounds(m, m["rounds"] + [body.get("round")])
        if len(m["rounds"]) == count:
            m.update(status="submitted", signer=by)
    elif op == "uConfirm":
        check(state == "submitted", "请先记完本桌全部结果。", 409)
        check(normal(by) != normal(m["signer"]), "请由另一位成员复核。")
        m.update(status="confirmed", reviewer=by)
    elif op == "uHold":
        check(state != "hold", "本桌已冻结。", 409)
        m["status"] = "hold"
    elif op in ("uResume", "uCorrect"):
        if op == "uResume":
            check(state == "hold", "本桌尚未冻结。", 409)
        else:
            m.update(rounds=rounds(m, body.get("rounds")), signer=by)
        m.update(status="submitted" if len(m["rounds"]) == count else "open", reviewer="")
    elif op == "uVoid":
        m.update(status="void", signer=by, reviewer=second, penalties=ids[:])
    elif op == "uRestore":
        # Reverse only the void decision. Earlier, independently approved penalties still apply.
        before = m["log"][-1]["before"]
        m.update(status="hold", signer=before["signer"], reviewer="", penalties=before["penalties"][:])
    elif op == "uPenalty":
        check(state == "confirmed", "只能更改已确认正式比赛的纪律分。", 409)
        m["penalties"] = ids[:]
    else:
        check(op == "uOpen" and not m["log"], INVALID)
        entry["at"] = m["started"]
    m["log"].append(entry)
    m["version"] += 1


HEADER = ("day", "number", "game", "official", "players", "minutes", "slow")


def empty_match(body, code, started, sequence):
    return dict(id=code, sequence=sequence, started=started, version=0, status="open", rounds=[], log=[],
                signer="", reviewer="", penalties=[], **{k: deepcopy(body.get(k)) for k in HEADER})


def draw_tables(body, matches, roster_ids):
    gd, tx, flex = body.get("gd"), body.get("tx"), body.get("flex", [])
    check(type(gd) is list and type(tx) is list and type(flex) is list, "请核对参赛人员。")
    seats = body.get("txSeats", len(tx))
    if "flex" in body or "txSeats" in body:
        check(flex and "txSeats" in body and number(seats, len(tx), len(tx)+len(flex)),
              "德州人数不符合自愿调剂范围。")
    ids = gd + tx + flex
    check(ids and (len(ids)-seats) % 4 == 0 and (seats == 0 or 4 <= seats <= 8),
          "至少开一桌。掼蛋每桌 4 人，德州限一桌 4 至 8 人。")
    check(all(isinstance(i, str) and i in roster_ids for i in ids) and len(set(ids)) == len(ids),
          "请核对参赛人员，同一人不可重复报名。")
    busy = {m["number"] for m in matches if m["day"] == body.get("day") and
            m["status"] in ("open", "submitted", "hold")}
    free = [i for i in range(1, 100) if i not in busy]
    check((len(ids)-seats) // 4 + bool(seats) <= len(free), "当日没有足够的空闲桌号。", 409)
    # Shuffle the entire pool before grouping. Keep the request intact for retries.
    rng = secrets.SystemRandom()
    flex = flex[:]
    rng.shuffle(flex)
    split = seats - len(tx)
    gd, tx = gd + flex[split:], tx + flex[:split]
    rng.shuffle(gd)
    rng.shuffle(tx)
    groups = [("gd", gd[i:i+4]) for i in range(0, len(gd), 4)]
    if tx:
        groups.append(("tx", tx))
    return [dict(op="uOpen", game=game, number=table, players=seats, official=True,
                 day=body.get("day"), minutes=body.get("minutes"), slow=body.get("slow"), by=body.get("by"))
            for table, (game, seats) in zip(free, groups)]


def rotation(matches):
    """Break history ties in shuffled order. Never move people across drawn tables."""
    pairs, firsts, partner, previous = Counter(), Counter(), {}, {}
    for m in matches:
        if not m["official"] or m["status"] == "void":
            continue
        ids = m["players"]
        if m["game"] == "gd":
            for a, b in (ids[:2], ids[2:]):
                pairs[frozenset((a, b))] += 1
                partner[a], partner[b] = b, a
        else:
            group = frozenset(ids)
            firsts[group, ids[0]] += 1
            previous[group] = ids[0]

    def weight(ids):
        teams = (ids[:2], ids[2:])
        a, b = (pairs[frozenset(team)] for team in teams)
        same = sum(partner.get(x) == y or partner.get(y) == x for x, y in teams)
        return max(a, b), a+b, same

    def arrange(m):
        ids = m["players"]
        if m["game"] == "gd":
            a, b, c, d = ids
            options = (ids, [a, c, b, d], [a, d, b, c])
            weights = [weight(option) for option in options]
            best = min(weights)
            if best != max(weights):
                m["players"] = secrets.choice([o for o, w in zip(options, weights) if w == best])
        else:
            group = frozenset(ids)
            if group not in previous:
                return
            weights = [(firsts[group, p], previous[group] == p) for p in ids]
            best = min(weights)
            # An independent draw, then a swap. Rotating to the first eligible
            # seat instead would disproportionately put last week's big blind in the small blind.
            i = secrets.choice([j for j, w in enumerate(weights) if w == best])
            ids[0], ids[i] = ids[i], ids[0]

    return arrange


def reviewable(matches, at):
    check(all(m["status"] in ("confirmed", "void") for m in matches),
          "请先处理所有进行中、待复核和冻结的比赛，交流赛也需结清。", 409)
    check(any(m["official"] and m["status"] == "confirmed" for m in matches),
          "至少确认一桌正式赛后才能公示。", 409)
    check(all(entry["at"] <= at for m in matches for entry in m["log"]),
          "比赛记录晚于公示时间，请检查主机时间。", 409)


def season_entry(body, previous, at, through):
    op = body.get("op")
    check(op in SEASON, INVALID)
    prior = previous["op"] if previous else None
    check(not previous or (previous["at"] <= at and previous["through"] <= through), INVALID)
    if op == "uReview":
        check(prior in (None, "uReopen"), "本季已进入公示或封榜。", 409)
    else:
        check(prior in ("uReview", "uSeal") and through == previous["through"],
              "请先公示本季榜单。", 409)
        if op == "uSeal":
            check(prior == "uReview", "本季已封榜。", 409)
            check(datetime.fromisoformat(at)-datetime.fromisoformat(previous["at"]) >= timedelta(hours=48),
                  "公示满 48 小时才能封榜。", 409)
    by = text(body.get("by"))
    reviewer = "" if op == "uReview" else text(body.get("reviewer"))
    check(normal(by) != normal(reviewer), "请另一位负责人复核并署名。")
    reason = text(body.get("reason"), 100) if op == "uReopen" else ""
    return dict(op=op, at=at, through=through, by=by, reviewer=reviewer, reason=reason)


def change(book, term, body):
    op = body["op"]
    u = term.setdefault("unified", dict(schema=1, target=8, players=[], matches=[]))
    players, matches = u["players"], u["matches"]
    season = u.get("season", [])
    previous = season[-1] if season else None
    if op in SETUP or op in SEASON:
        current(book, body)
    at = datetime.now(CST).isoformat(timespec="seconds")
    check(not previous or previous["at"] <= at, "主机时间早于期末操作，请校准时间后重试。", 409)
    if op in SEASON:
        if op == "uReview":
            reviewable(matches, at)
        entry = season_entry(body, previous, at, len(matches))
        u.setdefault("season", []).append(entry)
        return
    check(not previous or previous["op"] == "uReopen", "本季正在公示或已封榜，请先由管理员重开。", 409)
    if op == "uPlayers":
        names = body.get("names")
        check(type(names) is list and 1 <= len(names) <= 100, "每次可新增 1 至 100 人。")
        players.extend(dict(id=uid(), name=text(name)) for name in names)
        roster(players)
    elif op == "uRename":
        get(players, body.get("player"))["name"] = text(body.get("name"))
        roster(players)
    elif op == "uTarget":
        check(number(body.get("target"), 4, 12), "评奖场次应为 4 至 12。")
        check(not any(m["official"] for m in matches), "正式赛已开桌，评奖场次已锁定。", 409)
        u["target"] = body["target"]
    else:
        if op in ("uOpen", "uDraw"):
            roster_ids = {p["id"] for p in players}
            tables = draw_tables(body, matches, roster_ids) if op == "uDraw" else [body]
            check(len(matches) + len(tables) <= 1000, "每学期最多 1000 场综合比赛。")
            ids = {m["id"] for m in matches}
            arrange = rotation(matches)
            for table in tables:
                m = empty_match(table, uid(), at, len(matches) + 1)
                check(m["id"] not in ids, "比赛编号分配失败，请重新提交。", 409)
                ids.add(m["id"])
                setup(m, roster_ids)
                check(m["day"] <= at[:10], "活动日期不能晚于北京时间今天。")
                if m["official"]:
                    if op == "uOpen":
                        secrets.SystemRandom().shuffle(m["players"])
                    arrange(m)
                record(m, table, at)
                matches.append(m)
        else:
            m = get(matches, body.get("match"))
            check(type(body.get("version")) is int and m["version"] == body["version"],
                  "本桌记录已变化，请核对最新比分。", 409)
            record(m, body, at)
        conflicts(matches)


def valid_time(value):
    try:
        return (isinstance(value, str) and value >= "2000-01-01" and value.endswith("+08:00") and
                datetime.fromisoformat(value).isoformat(timespec="seconds") == value)
    except ValueError:
        return False


def validate_history(m, sequence):
    """Replay the compact log. Only destructive entries retain a before-image."""
    shadow = empty_match(m, m["id"], m["started"], sequence)
    log = m["log"]
    check(set(m) == set(shadow) and valid_time(m["started"]) and type(log) is list and
          number(m["version"], 1, 206) and len(log) == m["version"], INVALID)
    # Find each appended round by walking back from the next saved complete state.
    end = result(m)
    writes = []
    for e in reversed(log):
        check(isinstance(e, dict) and valid_time(e.get("at")) and "op" in e, INVALID)
        op = e["op"]
        b = dict(e)
        if op == "uRound":
            check(type(end["rounds"]) is list and end["rounds"], INVALID)
            b["round"] = end["rounds"].pop()
        if op == "uCorrect":
            b["rounds"] = end["rounds"]
        if op in ("uPenalty", "uVoid"):
            b["penalties"] = end["penalties"]
        if op in MUTATIONS:
            check(isinstance(e.get("before"), dict) and set(e["before"]) == set(STATE_FIELDS), INVALID)
            end = deepcopy(e["before"])
        writes.append(b)
    for i, b in enumerate(reversed(writes)):
        check((i == 0) == (b["op"] == "uOpen"), INVALID)
        record(shadow, b, b["at"])
    # JSON numeric and boolean fields must not compare equal (True == 1 in Python).
    check(_identical(m, shadow), INVALID)


def _identical(a, b):
    if type(a) is not type(b):
        return False
    if type(a) is dict:
        return a.keys() == b.keys() and all(_identical(a[k], b[k]) for k in a)
    if type(a) is list:
        return len(a) == len(b) and all(_identical(x, y) for x, y in zip(a, b))
    return a == b


def validate_season(season, matches):
    check(type(season) is list, INVALID)
    times, through, releases = [], [], []
    previous = None
    for entry in season:
        check(isinstance(entry, dict) and valid_time(entry.get("at")) and
              number(entry.get("through"), 1, len(matches)), INVALID)
        check(_identical(entry, season_entry(entry, previous, entry["at"], entry["through"])), INVALID)
        if entry["op"] == "uReview":
            times.append(entry["at"])
            through.append(entry["through"])
        elif entry["op"] == "uReopen":
            releases.append(entry["at"])
        previous = entry
    if not times:
        return
    if len(releases) < len(times):
        check(through[-1] == len(matches), INVALID)
        reviewable(matches, times[-1])

    # A settled table can belong to many reviews, then be corrected after reopening.
    # Count those ranges without rescanning every match for every review date.
    # Actions at either boundary can coincide at the stored one-second resolution.
    confirmed = [0] * (len(times)+1)
    for m in matches:
        first = bisect_left(through, m["sequence"])
        check(first == len(times) or m["started"] <= times[first], INVALID)
        check(not first or releases[first-1] <= m["started"], INVALID)
        covered = first
        log = m["log"]
        for i, entry in enumerate(log):
            start = bisect_left(times, entry["at"])
            check(not start or (start <= len(releases) and releases[start-1] <= entry["at"]), INVALID)
            if entry["op"] not in ("uConfirm", "uPenalty", "uVoid"):
                continue
            start = max(first, start)
            end = bisect_right(times, log[i+1]["at"]) if i+1 < len(log) else len(times)
            if end <= start:
                continue
            check(start <= covered, INVALID)
            covered = max(covered, end)
            if m["official"] and entry["op"] != "uVoid":
                confirmed[start] += 1
                confirmed[end] -= 1
        check(covered == len(times), INVALID)
    count = 0
    for delta in confirmed[:-1]:
        count += delta
        check(count > 0, INVALID)


def validate(u):
    check(isinstance(u, dict) and set(u) - {"season"} == {"schema", "target", "players", "matches"} and
          number(u["schema"], 1, 1) and number(u["target"], 4, 12), INVALID)
    ids = roster(u["players"])
    check(len(identities(u["matches"])) <= 1000, INVALID)
    for sequence, m in enumerate(u["matches"], 1):
        check(number(m.get("sequence"), sequence, sequence), "开桌顺序有误，请核对完整备份。")
        setup(m, ids)
        validate_history(m, sequence)
    conflicts(u["matches"])
    if "season" in u:
        validate_season(u["season"], u["matches"])


def scores(m):
    seats = m["players"]
    if m["status"] not in ("confirmed", "void"):
        return {}
    if m["status"] == "void":
        return {pid: 0 for pid in m["penalties"]}
    if m["game"] == "gd":
        diff = sum(a-b for a, b in (score(5, r) for r in m["rounds"]))
        values = [50 + 2.5 * diff] * 2 + [50 - 2.5 * diff] * 2
    else:
        a, b = m["rounds"]
        net = [x + y - 800 for x, y in zip(a["chips"], b["chips"])]
        pot = sum(x for x in net if x > 0)
        scale = 10 + max(60, (pot + max(map(abs, net))) / 2)
        values = [50 + (12 + 4 * len(seats)) * x / scale for x in net]
    return {pid: 0 if pid in m["penalties"] else x for pid, x in zip(seats, values)}


def summaries(u):
    # Reserve the first N registered slots even while results are under review.
    people = {p["id"]: dict(name=p["name"], id=p["id"], gd=[], tx=[], points=[], slots=0)
              for p in u["players"]}
    details, audit = [], []
    target = u["target"]
    season = u.get("season", [])
    phase = {"uReview": "公示中", "uSeal": "已封榜"}.get(season[-1]["op"] if season else None, "进行中")
    for m in u["matches"]:
        values = scores(m)
        gd = m["game"] == "gd"
        times = [r.get(k) for r in ([] if gd else m["rounds"]) for k in ("duration", "firstOut")]
        times += [None] * (4 - len(times))
        observations = [r[k] for r in ([] if gd else m["rounds"]) for k in ("hands", "wait", "missed")]
        observations += [None] * (6 - len(observations))
        for i, pid in enumerate(m["players"]):
            p, val = people[pid], values.get(pid)
            counted = "不计"
            if m["official"] and (m["status"] != "void" or pid in m["penalties"]):
                if val is not None:
                    p[m["game"]].append(val)
                if p["slots"] >= target:
                    counted = "超额"
                else:
                    p["slots"] += 1
                    counted = "待核" if val is None else "计入"
                    if val is not None:
                        p["points"].append(val)
            amounts = [] if gd else [r["chips"][i] for r in m["rounds"]]
            details.append([m["day"], m["number"], "掼蛋" if gd else "德州",
                            "正式" if m["official"] else "交流", STATES[m["status"]], i + 1,
                            p["name"], val, counted, "是" if pid in m["penalties"] else "",
                            " ".join(m["rounds"]) if gd else "", *amounts, *([None] * (2-len(amounts))),
                            sum(amounts)-800 if len(amounts) == 2 else None,
                            m["signer"], m["reviewer"], m["id"], pid, *times, *observations, m["sequence"]])
        for version, e in enumerate(m["log"], 1):
            audit.append([m["id"], version, e["at"], e["op"], e["by"], e.get("reviewer", ""), e["reason"]])
    for i, e in enumerate(season, 1):
        audit.append(["学期", i, e["at"], e["op"], e["by"], e["reviewer"], e["reason"]])
    groups = {"正式榜": [], "暂排名": [], "未上榜": []}
    for p in people.values():
        n = len(p["points"])
        points = 1000 + sum(x-50 for x in p["points"]) / sqrt(n) if n else 1000
        group = "正式榜" if n >= target else "暂排名" if n >= 4 else "未上榜"
        gd, tx = p["gd"], p["tx"]
        groups[group].append([group, None, p["name"], points, n, p["slots"]-n, target,
                              len(gd), sum(gd)/len(gd) if gd else None,
                              len(tx), sum(tx)/len(tx) if tx else None, p["id"], phase])
    rows = []
    for group, members in groups.items():
        members.sort(key=lambda r: -r[3])
        for i, row in enumerate(members):
            if not i or last - row[3] > 1e-9:
                rank, last = i + 1, row[3]
            if group != "未上榜":
                row[1] = rank
            rows.append(row)
    return rows, details, audit


def worksheets(u):
    rows, details, audit = summaries(u)
    return [
        dict(name="个人综合榜", rows=rows, columns=[
            ("组别", 14, "text"), ("排名", 9, "integer"), ("社员", 20, "text"), ("综合积分", 14, "decimal"),
            ("已计场次", 12, "integer"), ("占位待核", 12, "integer"), ("评奖场次", 12, "integer"),
            ("掼蛋场次", 12, "integer"), ("掼蛋场均", 12, "decimal"), ("德州场次", 12, "integer"),
            ("德州场均", 12, "decimal"), ("社员编号", 23, "text"), ("本季状态", 14, "text")]),
        dict(name="个人比赛明细", rows=details, columns=[
            ("活动日期", 16, "date"), ("桌号", 9, "integer"), ("项目", 12, "text"), ("类型", 12, "text"),
            ("状态", 12, "text"), ("座位", 9, "integer"), ("社员", 20, "text"), ("表现分", 13, "decimal"),
            ("综合榜", 12, "text"), ("纪律零分", 12, "text"), ("掼蛋赛果", 18, "text"),
            ("上段余额", 12, "integer"), ("下段余额", 12, "integer"), ("净赢", 12, "integer"),
            ("记分员", 20, "text"), ("复核人", 20, "text"), ("比赛编号", 23, "text"), ("社员编号", 23, "text"),
            ("上段时长秒", 14, "integer"), ("上段首次出局秒", 18, "integer"),
            ("下段时长秒", 14, "integer"), ("下段首次出局秒", 18, "integer"),
            ("上段手数", 12, "integer"), ("上段最长等待分", 18, "integer"), ("上段漏大盲人数", 18, "integer"),
            ("下段手数", 12, "integer"), ("下段最长等待分", 18, "integer"), ("下段漏大盲人数", 18, "integer"),
            ("登记顺序", 12, "integer")]),
        dict(name="变更记录", rows=audit, columns=[
            ("比赛编号", 23, "text"), ("版本", 9, "integer"), ("时间", 30, "text"),
            ("操作", 17, "text"), ("署名", 20, "text"), ("复核人", 20, "text"), ("原因", 48, "text")])]
