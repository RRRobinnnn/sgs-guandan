// Scorebook in, plain values out. No team labels are copied into the numerical tables.
(function () {
  'use strict';

  function scan(term, day, visit) {
    const number = new Map(term.teams.map((t, i) => [t.id, i + 1]));
    if (number.size !== term.teams.length || ![4, 5, 6].includes(term.first))
      throw Error('队伍编号或计分规则异常，请先核对积分册。');
    term.desks.forEach((desk, index) => {
      if (day && desk.day !== day) return;
      const a = number.get(desk.a), b = number.get(desk.b);
      desk.games.forEach((game, i) => {
        if (game.void) return;
        if (!a || !b || a === b || !/^[AB][234]$/.test(game.result))
          throw Error('对局的队伍或赛果异常，请先核对对局记录。');
        const partner = Number(game.result[1]), headA = game.result[0] === 'A';
        const p = headA ? term.first + 5 - partner : 1 + partner;
        visit(a, b, p, term.first + 6 - p, desk, index, i + 1, game, headA ? partner : -partner);
      });
    });
  }

  function analyze(term, day = '') {
    const ids = term.teams.map(t => t.id);
    const rows = ids.map((_, i) => [i + 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const events = [], dates = [], chronology = [], swings = [], headToHead = new Map();
    scan(term, day, (a, b, pa, pb, desk, index, hand, game, signed) => {
      const time = Date.parse(game.time);
      events.push({a, b, pa, pb, date: desk.day, time: Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER,
                   table: desk.number, index, hand, signed});
    });
    // Original desk and hand positions break same-second ties, even with reused table numbers.
    events.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0)
      || x.time - y.time || x.table - y.table || x.index - y.index || x.hand - y.hand);

    const daily = new Map();
    function rank(no) {
      const row = rows[no - 1];
      if (!row[3]) return 0;
      let place = 1;
      for (const other of rows) if (other[2] > row[2]) place++;
      return place;
    }
    function credit(no, earned, other, partner) {
      const row = rows[no - 1];
      row[2] += earned;
      row[3]++;
      row[earned > other ? 4 : earned === other ? 5 : 6]++;
      if (partner > 0) {
        row[7]++;
        row[7 + partner]++;
      }
      if (!daily.has(no)) {
        row[8]++;
        daily.set(no, [0, 0]);
      }
      const today = daily.get(no);
      today[0]++;
      today[1] += earned;
    }
    function closeDay() {
      for (const no of [...daily.keys()].sort((a, b) => a - b))
        chronology.push([dates.length, no, ...daily.get(no), rows[no - 1][2], rank(no)]);
      daily.clear();
    }
    for (const {a, b, pa, pb, date, table, hand, signed} of events) {
      if (date !== dates[dates.length - 1]) {
        closeDay();
        dates.push(date);
      }
      const beforeA = rank(a), beforeB = rank(b);
      credit(a, pa, pb, signed);
      credit(b, pb, pa, -signed);
      const afterA = rank(a), afterB = rank(b);
      if (beforeA !== afterA || beforeB !== afterB) {
        swings.push([dates.length, table, hand, a, b, signed, beforeA, afterA, beforeB, afterB]);
        if (swings.length > 16) swings.shift();
      }
      const [lo, hi, p, q] = a < b ? [a, b, pa, pb] : [b, a, pb, pa];
      const key = lo + '/' + hi;
      if (!headToHead.has(key)) headToHead.set(key, [lo, hi, 0, 0, 0, 0, 0, 0]);
      const meeting = headToHead.get(key);
      meeting[2]++;
      meeting[p > q ? 3 : p === q ? 4 : 5]++;
      meeting[6] += p;
      meeting[7] += q;
    }
    closeDay();
    const meetings = [...headToHead.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const totals = rows.filter(row => row[3]).sort((a, b) => b[2] - a[2] || a[0] - b[0]);
    for (const row of totals) row[1] = rank(row[0]);
    return {ids, totals, meetings, chronology, swings, dates, games: events.length};
  }

  // Minimum-cost matching for ordinary club sessions. Each state fixes the first remaining team.
  function exact(cost) {
    const best = new Map([[0, 0]]), opponent = new Map();
    const first = mask => 31 - Math.clz32(mask & -mask);
    function solve(mask) {
      if (best.has(mask)) return best.get(mask);
      const i = first(mask), rest = mask ^ (1 << i);
      let min = Infinity;
      for (let options = rest; options; options &= options - 1) {
        const j = first(options);
        if (!Number.isFinite(cost[i][j])) continue;
        const score = cost[i][j] + solve(rest ^ (1 << j));
        if (score < min - 1e-9) {
          min = score;
          opponent.set(mask, j);
        }
      }
      best.set(mask, min);
      return min;
    }
    let mask = (1 << cost.length) - 1;
    solve(mask);
    const result = [];
    while (mask) {
      const i = first(mask), j = opponent.get(mask);
      result.push([i, j]);
      mask ^= (1 << i) | (1 << j);
    }
    return result;
  }

  // For larger events, seat constrained teams first, then improve by exchanging opponents.
  function large(cost, size) {
    const open = new Set(cost.map((_, i) => i)), pairs = [];
    while (open.size) {
      let a, b, hardest = -1;
      // Seat the dummy first so that one of the permitted byes is always available.
      for (const i of open.has(size) ? [size] : open) {
        let opponent, cheapest = Infinity;
        for (const j of open) if (i !== j && cost[i][j] < cheapest) {
          cheapest = cost[i][j];
          opponent = j;
        }
        if (cheapest > hardest) {
          hardest = cheapest;
          a = i; b = opponent;
        }
      }
      open.delete(a); open.delete(b);
      pairs.push([a, b]);
    }
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
        const [a, b] = pairs[i], [c, d] = pairs[j];
        const old = cost[a][b] + cost[c][d];
        const first = cost[a][c] + cost[b][d], second = cost[a][d] + cost[b][c];
        if (Math.min(first, second) >= old - 1e-9) continue;
        [pairs[i], pairs[j]] = first <= second ? [[a, c], [b, d]] : [[a, d], [b, c]];
        changed = true;
      }
      if (!changed) break;
    }
    return pairs;
  }

  function pair(term, availableIDs) {
    const available = new Set(availableIDs);
    const clubs = term.teams.map((t, i) => ({id: t.id, no: i + 1, retired: t.retired,
      games: 0, points: 0, matches: 0, met: new Map()}));
    let last = -1;
    scan(term, '', (a, b, pa, pb, desk, index) => {
      const x = clubs[a - 1], y = clubs[b - 1];
      x.games++; y.games++; x.points += pa; y.points += pb;
      // A desk with four hands is one encounter. Empty and fully voided desks do not count.
      if (index !== last) {
        last = index;
        x.matches++; y.matches++;
        x.met.set(b, (x.met.get(b) || 0) + 1);
        y.met.set(a, (y.met.get(a) || 0) + 1);
      }
    });
    const group = clubs.filter(x => !x.retired && available.has(x.id));
    const n = group.length;
    if (n < 2) return {pairs: [], bye: n ? group[0].id : null};
    for (const x of group) x.mean = x.games ? x.points / x.games : (term.first + 6) / 2;
    const maxMatches = Math.max(...group.map(x => x.matches));
    const maxGames = Math.max(...group.filter(x => x.matches === maxMatches).map(x => x.games));
    const full = n + n % 2;
    // A rematch costs more than all smaller tie breakers combined. Each mean gap is at most six.
    const cost = Array.from({length: full}, (_, i) => Array.from({length: full}, (_, j) => {
      if (i === j) return Infinity;
      if (i === n || j === n) {
        const x = group[Math.min(i, j)];
        return x.matches === maxMatches && x.games === maxGames ? 0 : Infinity;
      }
      const x = group[i], y = group[j], times = x.met.get(y.no) || 0;
      return (times ? term.desks.length + 1 + times : 0) * (3 * full + 1) + Math.abs(x.mean - y.mean);
    }));
    const chosen = full <= 20 ? exact(cost) : large(cost, n);
    const result = {pairs: [], bye: null};
    for (const [i, j] of chosen) {
      if (i === n || j === n) result.bye = group[Math.min(i, j)].id;
      else result.pairs.push([group[Math.min(i, j)].id, group[Math.max(i, j)].id]);
    }
    return result;
  }

  const api = Object.freeze({analyze, pair});
  if (typeof window !== 'undefined') window.LeagueFacts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
