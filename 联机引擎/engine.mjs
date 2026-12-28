// One society per D1 binding. All dates shown by the club use China Standard Time.
const encoder = new TextEncoder();
const now = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19) + '+08:00';
const today = () => now().slice(0, 10);
const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
const uid = (n = 8) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async text => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))));
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const int = (x, a, b) => Number.isInteger(x) && x >= a && x <= b;
const available = t => !t.retired;
const valid = g => !g.void;
const played = m => m.games.filter(valid);
const MAX_BODY = 128 * 1024;
const EDITS_PER_MINUTE = 360;
const unifiedEditOps = ['uOpen','uDraw','uRound','uConfirm','uHold'];
const seasonOps = ['uReview','uSeal','uReopen'];
const unifiedOps = new Set([...unifiedEditOps,...seasonOps,'uPlayers','uRename','uTarget','uResume','uCorrect','uVoid','uRestore','uPenalty']);
const editOps = new Set([...unifiedEditOps,'teams','open','quickPair','round','add','batch','edit','void','restore','close']);
const ownerOps = new Set([...editOps,...unifiedOps, 'members','rosterVisibility','newTerm','select','renameTerm','rule','restartTerm','archiveTerm',
  'rename','retire','replacePair','archiveTeam','archiveDesk','restoreItem','plan','reopen','move']);

class Refusal extends Error {
  constructor(message, status) { super(message); this.status = status; }
}
function check(test, message, status = 400) {
  if (!test) throw new Refusal(message, status);
}
function reply(data, status = 200) {
  return new Response(JSON.stringify(data), {status, headers: {
    'content-type':'application/json; charset=utf-8', 'cache-control':'private, no-store',
    'vary':'Authorization', 'x-content-type-options':'nosniff', 'referrer-policy':'no-referrer'
  }});
}
async function input(request,cap=MAX_BODY) {
  check(/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || ''), '请使用 JSON 提交。', 415);
  check(Number(request.headers.get('content-length') || 0) <= cap, '这次提交过长，请分批提交。', 413);
  check(request.body, '提交内容不能为空。');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let text = '', size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        void reader.cancel().catch(()=>{});
        throw new Refusal('这次提交过长，请分批提交。', 413);
      }
      text += decoder.decode(value, {stream:true});
    }
    const data = JSON.parse(text + decoder.decode());
    check(object(data), '提交格式不正确。');
    return data;
  } catch (e) {
    if (e instanceof Refusal) throw e;
    throw new Refusal('提交内容不是有效的 JSON。', 400);
  } finally { reader.releaseLock(); }
}

// Compare the submitted operation, not the order the browser serialized object properties.
function canonical(x, depth = 0) {
  check(depth < 12, '提交内容嵌套过深。');
  if (Array.isArray(x)) return '[' + x.map(y=>canonical(y, depth+1)).join(',') + ']';
  if (object(x)) return '{' + Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k], depth+1)).join(',') + '}';
  return JSON.stringify(x);
}
const equal = (x, y) => canonical(x) === canonical(y);
function matches(a,b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i=0; i<a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function authenticate(request, env) {
  const owner = env.SGS_OWNER_HASH;
  const bearer = /^Bearer ([^\s\x00-\x1f\x7f]{1,512})$/i.exec(request.headers.get('Authorization') || '');
  if (!bearer || typeof owner !== 'string' || !/^[a-f0-9]{64}$/.test(owner)) return null;
  const code = bearer[1], digest = await sha(code);
  if (matches(digest, owner)) return {scope:'owner', digest};
  // Reject unrelated strings without a database read. The prefix does not grant the role.
  const prefix = /^sgs([ev])-[a-f0-9]{32}$/.exec(code);
  if (!prefix) return null;
  const scope = prefix[1]==='e' ? 'editor' : 'viewer';
  const row = await env.DB.prepare('SELECT digest FROM sgs_invites WHERE scope=?').bind(scope).first();
  return row?.digest && matches(digest, row.digest) ? {scope, digest} : null;
}
export async function role(request, env) {
  try { return (await authenticate(request, env))?.scope || null; }
  catch { return null; }
}

async function invitations(db, request) {
  if (request.method === 'GET') {
    const state = {editor:{active:false,updated:null},viewer:{active:false,updated:null}};
    const {results} = await db.prepare('SELECT scope, digest IS NOT NULL AS active, updated FROM sgs_invites').all();
    for (const row of results) state[row.scope] = {active:!!row.active, updated:row.updated};
    return state;
  }
  const {op,role} = await input(request);
  check(['editor','viewer'].includes(role) && ['issue','rotate','revoke'].includes(op), '请选择邀请码类型和操作。');
  const updated = now();
  if (op === 'revoke') {
    await db.prepare('UPDATE sgs_invites SET digest=NULL,updated=? WHERE scope=? AND digest IS NOT NULL')
      .bind(updated,role).run();
    return {role,active:false};
  }
  const code = 'sgs' + role[0] + '-' + uid(16), digest = await sha(code);
  const change = op === 'issue'
    ? db.prepare('INSERT INTO sgs_invites(scope,digest,updated) VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET digest=excluded.digest,updated=excluded.updated WHERE sgs_invites.digest IS NULL')
      .bind(role,digest,updated)
    : db.prepare('UPDATE sgs_invites SET digest=?,updated=? WHERE scope=? AND digest IS NOT NULL')
      .bind(digest,updated,role);
  const result = await change.run();
  check(result.meta.changes === 1, op === 'issue' ? '已有有效邀请码，请使用更换功能。' : '尚无有效邀请码，请先发放。', 409);
  return {role,code};
}

function get(rows, id) {
  const row = rows.find(x=>x.id===id);
  check(row, '找不到该记录，请刷新后核对。', 404);
  return row;
}
// Names and signatures must also be safe to carry into a portable semester.
// Match short key prefixes at token boundaries, not inside names such as Ask-Players9.
function unsafeLabel(s) {
  const normalized=s.normalize('NFKC'), compact=normalized.replace(/\s+/gu,'');
  return /(?:^|[^a-z0-9])s\s*k\s*[-_](?:\s*[a-z0-9_-]){8}/i.test(normalized)||
    /sgs-owner-|sgs[ev]-[a-f0-9]{16}|#(?:join|admin|table)=|(?:bearer|github_pat_|ghp_)[a-z0-9._-]{8,}|(?:api[_-]?key|password|token|密钥|邀请码)[:=]|javascript:|<\/?(?:script|iframe|img|svg|object|embed)/i.test(compact);
}
function label(raw, limit) {
  check(typeof raw === 'string', '请填写名称。');
  const s = raw.trim().replace(/\s+/gu,' ');
  check(s && Array.from(s).length<=limit, '名称请填 1 到 '+limit+' 个字符。');
  check(!/[\p{Cc}\p{Cf}\p{Cs}\ufffe\uffff]/u.test(s), '名称中有无法显示的字符。');
  check(!unsafeLabel(s), '名称或署名包含疑似凭证或不安全内容，请换用昵称。');
  return s;
}
const key = s => s.normalize('NFKC').toUpperCase().toLowerCase().replace(/\s+/gu,'');
function memberList(rows) {
  check(Array.isArray(rows)&&rows.length<=500,'每个学期最多登记 500 人。');
  const names=new Set();
  return rows.map(row=>{
    check(object(row)&&Object.keys(row).length===2&&['player','teacher'].includes(row.role),'请核对成员身份。');
    const name=label(row.name,16),id=key(name);
    check(!names.has(id),'名单里有重名，请用不同昵称区分。');
    names.add(id);
    return {name,role:row.role};
  });
}
// A roster row is a name, never a free-form school record. Check on both
// publication and projection so an older malformed row cannot expose its text.
function publishablePlayer(name) {
  if(typeof name!=='string'||!name.trim()||Array.from(name).length>16||unsafeLabel(name))return false;
  const value=name.normalize('NFKC');
  return /^[\p{L}\p{M} .·・'’-]+$/u.test(value)&&/\p{L}/u.test(value)&&
    !/(?:学号|班级|年级|电话|手机|身份[证證]|联系方[式法]|[初高][一二三四].*班)/u.test(key(name));
}
function checkPublicRoster(t) {
  check((t.members||[]).every(p=>p.role!=='player'||publishablePlayer(p.name)),
    '请核对社员姓名，只填姓名，不要填写学号、班级或联系方式。');
}
function updateMembers(t,rows) {
  const members=memberList(rows);
  // A roster edit has no player IDs. It cannot distinguish a correction from
  // a replacement, so only uRename may change an existing linked identity.
  const old=new Map((t.members||[]).map(p=>[key(p.name),p]));
  const next=new Map(members.map(p=>[key(p.name),p]));
  for(const player of t.unified?.players||[]){
    const k=key(player.name),before=old.get(k),after=next.get(k);
    check(after?.role!=='teacher','综合赛选手不能登记为指导老师。');
    if(before?.role==='player'){
      check(after?.name===before.name,'已绑定综合赛的社员不能删除或直接更名，请在综合赛选手名单中同步更名。');
    }else if(!before){
      check(!after,'与独立综合赛选手重名，请先核对身份并使用不同姓名。');
    }
  }
  t.members=members;
}
function team(v, id = uid()) {
  check(object(v) && (v.name == null || typeof v.name==='string'), '队伍资料不完整。');
  const p1 = label(v.p1,16), p2 = label(v.p2,16);
  const name = label(v.name?.trim() || p1+' · '+p2,36);
  return {id,name,p1,p2,retired:false};
}
function verifyRoster(teams) {
  const names = new Set(), people = new Set();
  check(teams.filter(available).length <= 200 && teams.length <= 500, '每个学期最多 200 支在用队、500 支历史队。');
  for (const t of teams) {
    check(!names.has(key(t.name)), '同一学期不能有两支同名队伍。');
    names.add(key(t.name));
    check(key(t.p1)!==key(t.p2), '两个队员姓名重复，请用昵称或班级区分。');
    if (t.retired) continue;
    for (const p of [t.p1,t.p2]) {
      check(!people.has(key(p)), '「'+p+'」已有搭档。同名可加班级或昵称。');
      people.add(key(p));
    }
  }
}
function activityDay(s) {
  check(typeof s==='string' && /^[2-9]\d{3}-\d{2}-\d{2}$/.test(s)
    && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s, '请选有效的活动日期。');
  return s;
}
function score(first,result) {
  check([4,5,6].includes(first), '头游只能选 4、5 或 6 分。');
  check(typeof result==='string' && /^[AB][234]$/.test(result), '请选择头游队和搭档名次。');
  const partner = Number(result[1]);
  const a = result[0]==='A' ? first+5-partner : partner+1;
  return [a,first+6-a];
}
function standings(t) {
  const rows = new Map(t.teams.map(team=>[team.id,{team,points:0,n:0,wins:0,draws:0,losses:0,days:new Set(),firsts:0}]));
  for (const m of t.desks) for (const game of m.games) {
    if (game.void) continue;
    const [a,b]=score(t.first,game.result);
    for (const [id,p,q,side] of [[m.a,a,b,'A'],[m.b,b,a,'B']]) {
      const r=rows.get(id);
      r.points+=p; r.n++; r.days.add(m.day);
      if (side===game.result[0]) r.firsts++;
      r[p>q?'wins':p===q?'draws':'losses']++;
    }
  }
  const list=[...rows.values()].filter(r=>r.n).sort((a,b)=>b.points-a.points);
  list.forEach((r,i)=>{r.days=r.days.size; r.rank=i && r.points===list[i-1].points ? list[i-1].rank : i+1;});
  return list;
}
function position(t, data, prior = null) {
  const {number,a,b}=data, day=activityDay(data.day);
  check(int(number,1,100),'桌号应为 1 至 100。');
  check(a!==b,'同一支队伍不能与自己对局。');
  for (const id of [a,b]) {
    const tm = get(t.teams,id);
    check(!tm.retired || (prior?.closed && [prior.a,prior.b].includes(id)), '不能将停用队伍加入牌桌。');
  }
  if (!prior?.closed) for (const m of t.desks) {
    if (m===prior || m.closed || m.day!==day) continue;
    check(m.number!==number, number+' 号桌正在记分，请换桌号。',409);
    check(![a,b].includes(m.a) && ![a,b].includes(m.b), '其中一队已在 '+m.number+' 号桌记分。',409);
  }
  return {number,a,b,day};
}
function open(t,values) {
  check(t.desks.length<4000,'本学期牌桌已达上限，请新建学期。');
  t.desks.push({id:uid(),version:0,closed:false,games:[],...position(t,values)});
}
function add(t,m,result,source,signer='') {
  score(t.first,result);
  check(m.games.length<256,'本桌已满，请收桌后再开一场。');
  m.games.push({id:uid(),result,void:false,changed:false,source,time:now(),...(signer?{signer}:{})});
}
function calendar(teams,start) {
  activityDay(start);
  const roster=teams.filter(available).map(t=>t.id);
  check(int(roster.length,2,200),'请用 2 至 200 支在用队伍排赛。');
  const ids=roster.concat(roster.length%2?[null]:[]);
  const ring=ids.filter((_,i)=>!(i%2)).concat(ids.filter((_,i)=>i%2).reverse());
  const rounds=[];
  for (let i=0;i<ring.length-1;i++) {
    const day=activityDay(new Date(Date.parse(start)+i*604800000).toISOString().slice(0,10));
    const pairs=[];
    let bye=null;
    for (let j=0;j<ring.length/2;j++) {
      const a=ring[j],b=ring[ring.length-1-j];
      if (a && b) pairs.push([a,b]); else bye=a||b;
    }
    rounds.push({day,pairs,bye});
    ring.push(ring.splice(1,1)[0]);
  }
  return {id:uid(),roster,rounds};
}
function current(rev,body) {
  check(rev===body.rev,'确认期间有新记录，请核对后重试。',409);
}
function openPairs(t,body,rev) {
  const {op,pairs,day,attending}=body;
  activityDay(day);
  check(Array.isArray(pairs)&&int(pairs.length,1,100),'请至少选择一组对阵，最多 100 桌。');
  const busy=t.desks.filter(m=>m.day===day && !m.closed);
  const occupied=new Set(busy.map(m=>m.number));
  let allowed=null, schedule=null;
  if (op==='round') {
    check(t.calendar && t.calendar.id===body.calendar, '赛程已更新。',409);
    check(int(body.round,0,t.calendar.rounds.length-1),'请选择有效轮次。');
    schedule=t.calendar.rounds[body.round].pairs;
  } else if (attending!==undefined) {
    check(Array.isArray(attending) && int(attending.length,2*pairs.length,2*pairs.length+1),'请核对到场名单。');
    allowed=new Set();
    const byId=new Map(t.teams.filter(available).map(x=>[x.id,x]));
    const used=new Set(busy.flatMap(m=>[m.a,m.b]));
    for (const x of attending) {
      check(object(x) && !allowed.has(x.id) && !used.has(x.id) && equal(x,byId.get(x.id)),
        '有到场队伍更名、停用或已经开桌，请重新核对。',409);
      allowed.add(x.id);
    }
  } else current(rev,body);
  for (const item of pairs) {
    if (schedule) check(int(item,0,schedule.length-1),'该对阵不存在。');
    const pair=schedule?schedule[item]:item;
    check(Array.isArray(pair) && pair.length===2 && pair.every(x=>typeof x==='string'),'对阵名单格式不正确。');
    const [a,b]=pair;
    if (allowed) check(allowed.has(a)&&allowed.has(b),'配桌队伍不在到场名单内。');
    if (schedule) check(!t.desks.some(m=>pair.includes(m.a)&&pair.includes(m.b)&&(!m.closed||m.games.some(valid))),
      '这组对阵已经开桌或完成。重赛请手动开新桌。',409);
    let number=1;
    while (occupied.has(number)) number++;
    check(number<=100,'当天没有足够空桌。',409);
    open(t,{a,b,day,number});occupied.add(number);
  }
}

const summary = t => ({id:t.id, name:t.name, demo:false});
const fresh = (name, first=5) => ({id:uid(),name,first,demo:false,teams:[],desks:[]});
function ruleLocked(t) {
  return t.desks.some(m=>m.games.length) || t._bin?.some(x=>x.kind==='desk' && x.record.games.length) || false;
}
function uniqueTerm(catalog,name,exclude) {
  check(!catalog.terms.some(x=>x.id!==exclude && key(x.name)===key(name)), '学期名称已存在。');
}
function copyTerm(old,name,first,copy) {
  score(first,'A2');
  const result=fresh(name,first);
  if (copy) result.teams=old.teams.filter(available).map(t=>team(t));
  if (copy && old.members) result.members=memberList(old.members);
  if (copy && old.unified) result.unified={schema:1,target:old.unified.target,
    players:old.unified.players.map(({id,name})=>({id,name})),matches:[]};
  return result;
}
function removeRecord(t,kind,record,name) {
  const collection=t[kind+'s'];
  // Preserve chronological order even if several records are removed and restored out of order.
  const order=((t._order??={})[kind]??=[]), seen=new Set(order);
  for (const item of collection) if (!seen.has(item.id)) order.push(item.id);
  const entry={id:uid(),term:t.id,kind,when:now(),name,games:kind==='desk'?played(record).length:0,record};
  (t._bin??=[]).push(entry);
  collection.splice(collection.indexOf(record),1);
  return entry;
}
function restoreRecord(t,body) {
  const item=get(t._bin||[],body.item),{kind,record}=item;
  if (kind==='desk') {
    for (const id of [record.a,record.b])
      check(t.teams.some(x=>x.id===id),'这桌的队伍已移除，请先从回收站恢复原队。');
    record.closed=true;
    record.version++;
    t.desks.push(record);
  } else {
    if (body.values!=null) Object.assign(record,team(body.values,record.id));
    t.teams.push(record);
    verifyRoster(t.teams);
    if (item.calendar && t.calendar?.id===item.nextPlan
      && item.calendar.roster.every(id=>t.teams.some(x=>x.id===id))) {
      const {id,roster,start}=item.calendar;
      t.calendar={...calendar(roster.map(id=>({id})),start),id};
    }
  }
  t._bin.splice(t._bin.indexOf(item),1);
  const order=new Map(t._order[kind].map((id,index)=>[id,index]));
  t[kind+'s'].sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
  if (!t._bin.some(x=>x.kind===kind)) delete t._order[kind];
}
function changeTeam(t,b,rev) {
  const target=get(t.teams,b.team);
  check(equal(b.before,target), '名单已更新，请重新确认。',409);
  const linked=t.desks.filter(m=>m.a===target.id||m.b===target.id);
  const live=linked.filter(m=>!m.closed);
  if (b.op==='rename') {
    const next=team(b.values,target.id);
    if (next.name===target.name && target.name===target.p1+' · '+target.p2)
      next.name=label(next.p1+' · '+next.p2,36);
    next.retired=target.retired;
    Object.assign(target,next);
    for (const m of linked) m.labels=(m.labels||0)+1;
  } else if (b.op==='replacePair') {
    if (b.linked===undefined) current(rev,b);
    else check(equal(b.linked,live.map(m=>[m.id,m.version])), '原队的牌桌已有新进展，请先核对。',409);
    check(!target.retired, '请从在用队伍中更换搭档。');
    const next=team(b.values);
    const members=x=>[key(x.p1),key(x.p2)].sort();
    check(!equal(members(next),members(target)),'两位队员没变。调换顺序请直接编辑原队。');
    check(!live.length || b.close===true,'原队仍在记分，请先收桌或确认同时收桌。',409);
    for (const m of live) {m.closed=true;m.version++;}
    target.retired=true;
    t.teams.push(next);
  } else if (b.op==='archiveTeam') {
    current(rev,b);
    check(!linked.length, '已有相关牌桌。有成绩的队伍可以停用。');
    check(!t._bin?.some(x=>x.kind==='desk' && x.record.games.length
      && [x.record.a,x.record.b].includes(target.id)), '请先恢复回收站里这支队的成绩，或停用这支队。');
    const item=removeRecord(t,'team',target,target.name);
    if (t.calendar?.roster.includes(target.id)) {
      // A full 200-team draw is nearly 1 MB. Keep its deterministic inputs in the bin.
      const {id,roster,rounds}=t.calendar;
      item.calendar={id,roster,start:rounds[0].day};
      delete t.calendar;
      if (t.teams.filter(available).length>=2) {
        t.calendar=calendar(t.teams,item.calendar.start);
        item.nextPlan=t.calendar.id;
      }
    }
  } else {
    check(!live.length,'这支队仍在牌桌上，请先收桌。');
    target.retired=!target.retired;
  }
  verifyRoster(t.teams);
}
function changeDesk(t,b,rev,scope) {
  const m=get(t.desks,b.desk);
  check(b.version===m.version, '本桌记录已变化，这次没有写入。请核对最新比分。',409);
  check(scope==='owner' || !m.closed, '这桌已收桌，只有负责人可以修改。',403);
  if (b.op==='reopen') {
    check(m.closed,'本桌已在记分。',409);
    position(t,m);
    m.closed=false;
  } else if (b.op==='close') {
    check(!m.closed,'本桌已经收桌。',409);
    m.closed=true;
  } else if (b.op==='archiveDesk') {
    current(rev,b);
    const scores=played(m).map(g=>score(t.first,g.result));
    const total=i=>scores.reduce((v,r)=>v+r[i],0);
    const middle=scores.length?total(0)+' ∶ '+total(1):'未记分';
    const title=m.day+' · '+m.number+' 号桌 · '+get(t.teams,m.a).name+' '+middle+' '+get(t.teams,m.b).name;
    removeRecord(t,'desk',m,title);
  } else if (b.op==='move') {
    Object.assign(m,position(t,b,m));
  } else if (b.op==='add'||b.op==='batch') {
    check(!m.closed,'请先重开本桌。',409);
    check(b.targetDay===undefined || b.targetDay===m.day,'这桌记入 '+m.day+'，请确认日期后再记分。',409);
    const signer=b.signer?label(b.signer,12):'';
    if (b.op==='add') add(t,m,b.result,scope==='owner'?'负责人':'记分员',signer);
    else {
      const seq=b.results, existing=played(m);
      check(Array.isArray(seq) && int(seq.length,1,64),'每次最多补录 64 局。');
      check(seq.length>existing.length && existing.every((g,i)=>g.result===seq[i]),
        '请在已有的有效局序后补录，至少新增一局。',409);
      for (const code of seq.slice(existing.length)) add(t,m,code,'补录',signer);
    }
  } else {
    const g=get(m.games,b.game);
    check(g.void===(b.op==='restore'), '这局状态已变化，请核对。',409);
    const modified={kind:b.op,previous:g.result,at:now(),by:scope==='owner'?'负责人':'记分员'};
    if(b.signer)modified.signer=label(b.signer,12);
    if (b.op==='edit') {
      score(t.first,b.result);
      g.result=b.result;g.changed=true;
    } else g.void=b.op==='void';
    g.latestChange=modified;
  }
  m.version++;
}
// These references exist only at the requested revision. A selected directory
// member gets a normal 16-hex player ID at commit time, never an array index.
// Keep a namespace for private signups so removing a member does not publish
// their old name to invited users. The prefix grants no authorization.
const privateSignup='c1ab';
function clubEntries(t){
  const people=t.unified?.players||[],byName=new Map(people.map(p=>[key(p.name),p]));
  const rows=(t.members||[]).map(({name,role},i)=>{
    const k=key(name),p=byName.get(k);
    byName.delete(k);
    return {id:p?.id??'m-'+i,name,role,linked:true};
  });
  for(const {id,name} of byName.values())rows.push({id,name,role:'player',linked:false});
  return rows;
}
function registerClubPlayer(u,name,privateName){
  check(u.players.length<500,'个人联赛每个学期最多 500 人。');
  let id=privateName?privateSignup+uid(6):uid();
  while(!privateName&&id.startsWith(privateSignup))id=uid();
  check(!u.players.some(p=>p.id===id),'编号分配失败，请重新提交。',409);
  u.players.push({id,name:label(name,16)});
  return id;
}
function bindClubEntries(t,b){
  const roster=new Map(clubEntries(t).map(p=>[p.id,p])),seen=new Set(),bound={...b};
  const fields=b.op==='uOpen'?['players']:Object.hasOwn(b,'flex')?['gd','tx','flex']:['gd','tx'];
  for(const field of fields){
    check(Array.isArray(b[field]),'请核对参赛人员。');
    bound[field]=b[field].map(ref=>{
      const row=roster.get(ref);
      check(row?.role==='player'&&!seen.has(ref),'请核对社员，不能重复、代填或选择指导老师。');
      seen.add(ref);
      return ref.startsWith('m-')?registerClubPlayer(t.unified,row.name,true):ref;
    });
  }
  return bound;
}
function drawUnifiedTables(b,matches,roster) {
  check(Array.isArray(b.gd)&&Array.isArray(b.tx),'请核对参赛人员。');
  const hasFlex=Object.hasOwn(b,'flex')||Object.hasOwn(b,'txSeats');
  if(hasFlex)check(Array.isArray(b.flex)&&b.flex.length&&int(b.txSeats,b.tx.length,b.tx.length+b.flex.length),
    '德州人数不符合自愿调剂范围。');
  const flex=hasFlex?[...b.flex]:[],seats=hasFlex?b.txSeats:b.tx.length,ids=[...b.gd,...b.tx,...flex];
  check(ids.length&&(ids.length-seats)%4===0&&(!seats||int(seats,4,8)),
    '至少开一桌。掼蛋每桌 4 人，德州限一桌 4 至 8 人。');
  check(ids.every(id=>roster.has(id))&&new Set(ids).size===ids.length,'请核对参赛人员，同一人不可重复报名。');
  const busy=new Set(matches.filter(m=>m.day===b.day&&['open','submitted','hold'].includes(m.status)).map(m=>m.number));
  const free=Array.from({length:99},(_,i)=>i+1).filter(n=>!busy.has(n));
  check((ids.length-seats)/4+Number(!!seats)<=free.length,'当日没有足够的空闲桌号。',409);
  // Shuffle the full pool before grouping, never the request retained for a retry.
  drawSeats(flex);
  const split=seats-b.tx.length;
  const gd=b.gd.concat(flex.slice(split)),tx=b.tx.concat(flex.slice(0,split)),tables=[];
  drawSeats(gd);drawSeats(tx);
  function add(game,players){
    tables.push({game,players,official:true,number:free[tables.length],day:b.day,minutes:b.minutes,slow:b.slow,by:b.by});
  }
  for(let i=0;i<gd.length;i+=4)add('gd',gd.slice(i,i+4));
  if(tx.length)add('tx',tx);
  return tables;
}
function unifiedSeats(ids,game,roster) {
  check(['gd','tx'].includes(game)&&Array.isArray(ids)&&int(ids.length,4,game==='gd'?4:8),
    '掼蛋须为 4 人，德州须为 4 到 8 人。');
  check(new Set(ids).size===ids.length && ids.every(id=>roster.has(id)),'请核对参赛人员，不能重复或缺失。');
  return [...ids];
}
function drawSeats(ids) {
  const draw=new Uint32Array(1);
  for(let i=ids.length-1;i>0;i--){
    const bound=2**32-2**32%(i+1);
    do {crypto.getRandomValues(draw);} while (draw[0]>=bound);
    const j=draw[0]%(i+1);
    [ids[i],ids[j]]=[ids[j],ids[i]];
  }
}
function unifiedRotation(matches) {
  const pairs=new Map(),partner=new Map(),firsts=new Map(),previous=new Map();
  const pair=(a,b)=>a<b?a+b:b+a;
  const groupOf=ids=>[...ids].sort().join('/');
  const increment=(map,k)=>map.set(k,(map.get(k)||0)+1);
  for(const m of matches){
    if(!m.official||m.status==='void')continue;
    const ids=m.players;
    if(m.game==='gd'){
      for(const [a,b] of [ids.slice(0,2),ids.slice(2)]){
        increment(pairs,pair(a,b));
        partner.set(a,b);partner.set(b,a);
      }
    }else{
      const group=groupOf(ids);
      increment(firsts,group+':'+ids[0]);
      previous.set(group,ids[0]);
    }
  }
  // Keep random table membership. Minimize repeated partnerships within each table.
  const repeat=(a,b)=>Number(partner.get(a)===b||partner.get(b)===a);
  function weigh(ids){
    const [a,b,c,d]=ids,x=pairs.get(pair(a,b))||0,y=pairs.get(pair(c,d))||0;
    return {ids,peak:Math.max(x,y),sum:x+y,same:repeat(a,b)+repeat(c,d)};
  }
  const compare=(x,y)=>x.peak-y.peak||x.sum-y.sum||x.same-y.same;
  return m=>{
    const ids=m.players;
    if(m.game==='gd'){
      const [a,b,c,d]=ids;
      const options=[ids,[a,c,b,d],[a,d,b,c]].map(weigh).sort(compare);
      if(compare(options[0],options[2])!==0){
        const best=options.filter(x=>compare(x,options[0])===0);
        drawSeats(best);
        m.players=best[0].ids;
      }
    }else{
      const group=groupOf(ids);
      if(!previous.has(group))return;
      const count=p=>firsts.get(group+':'+p)||0;
      const least=Math.min(...ids.map(count));
      const candidates=ids.filter(p=>count(p)===least);
      const best=candidates.length===1?candidates:candidates.filter(p=>p!==previous.get(group));
      // Choosing the next eligible seat by rotating the table would bias the small blind.
      drawSeats(best);
      const i=ids.indexOf(best[0]);
      [ids[0],ids[i]]=[ids[i],ids[0]];
    }
  };
}
function unifiedMatch(b,roster,id,started,shuffle,sequence) {
  const {number,game,official,minutes,slow}=b;
  const day=activityDay(b.day),players=unifiedSeats(b.players,game,roster),by=label(b.by,16);
  check(int(number,1,99)&&typeof official==='boolean'&&[30,35,40].includes(minutes)&&typeof slow==='boolean',
    '请核对桌号、比赛类型和时长。');
  if(official&&shuffle)drawSeats(players);
  return {id,sequence,day,number,game,official,players,minutes,slow,started,version:1,status:'open',
    rounds:[],signer:'',reviewer:'',penalties:[],log:[{at:started,op:'uOpen',by,reason:''}]};
}
function unifiedRound(m,r) {
  if(m.game==='gd'){
    score(5,r);
    return r;
  }
  const n=m.players.length;
  check(object(r)&&Object.keys(r).every(k=>['chips','hands','wait','missed','duration','firstOut'].includes(k))&&
    Array.isArray(r.chips)&&r.chips.length===n&&
    r.chips.every(c=>int(c,0,400*n)&&c%10===0)&&r.chips.reduce((s,c)=>s+c,0)===400*n,
    '请逐人核账，每人筹码须为非负的 10 倍数，全桌合计 '+n*400+' 点。');
  check(int(r.hands,1,100)&&int(r.wait,0,40)&&int(r.missed,0,n),
    '每段至少一手，请核对总手数、等待分钟和漏大盲人数。');
  const row={chips:[...r.chips],hands:r.hands,wait:r.wait,missed:r.missed};
  if(Object.hasOwn(r,'duration')){
    check(int(r.duration,1,7200),'每段时长须为 1 至 7200 秒的整数。');
    row.duration=r.duration;
  }
  if(Object.hasOwn(r,'firstOut')){
    check(Object.hasOwn(row,'duration')&&int(r.firstOut,1,row.duration)&&r.chips.includes(0),
      '首次出局需有人余额为零，秒数须在 1 和该段时长之间。');
    row.firstOut=r.firstOut;
  }
  return row;
}
function unifiedSlots(matches) {
  const official=new Set(),active=new Set(),tables=new Set();
  for(const m of matches){
    const day=m.day+'/';
    if(m.official)for(const id of m.status==='void'?m.penalties:m.players){
      check(!official.has(day+id),'一人同一天只能登记一场正式赛，请核对日期和名单。',409);
      official.add(day+id);
    }
    if(m.status==='confirmed'||m.status==='void')continue;
    check(!tables.has(day+m.number),'当日该桌尚未完成，请核对桌号。',409);
    tables.add(day+m.number);
    for(const id of m.players){
      check(!active.has(day+id),'有人正在另一桌参赛或等待复核，请核对名单。',409);
      active.add(day+id);
    }
  }
}
function unifiedAdvance(m,b,at) {
  check(m.version===b.version,'本桌记录已有变化，请刷新核对。',409);
  // A legacy full log can still finish: resume, at most four rounds, confirm.
  check(m.log.length<200||(['open','submitted','hold'].includes(m.status)&&
    ['uResume','uRound','uConfirm','uVoid'].includes(b.op)),'已达操作上限，只能完成本桌或双人作废。',409);
  const {op}=b,by=label(b.by,16),limit=m.game==='gd'?4:2;
  const {status,rounds,signer,reviewer,penalties}=m;
  const entry={at,op,by,reason:''};
  if(op!=='uRound'&&op!=='uConfirm'){
    entry.reason=label(b.reason,100);
    entry.before={status,rounds,signer,reviewer,penalties};
  }
  if(op==='uVoid'||op==='uPenalty'){
    entry.reviewer=label(b.reviewer,16);
    check(key(by)!==key(entry.reviewer),'操作和复核需要两位不同的署名。');
    check(Array.isArray(b.penalties)&&(m.official||op==='uVoid'&&!b.penalties.length)&&
      new Set(b.penalties).size===b.penalties.length&&b.penalties.every(id=>m.players.includes(id)),
      '纪律处理只能选择本桌正式参赛者。');
  }
  switch(op){
    case 'uRound':
      check(status==='open'&&rounds.length<limit,'请先核对当前记分进度。',409);
      m.rounds=[...rounds,unifiedRound(m,b.round)];
      if(m.rounds.length===limit){m.status='submitted';m.signer=by;}
      break;
    case 'uConfirm':
      check(status==='submitted','只可复核已交表的比赛。',409);
      check(key(by)!==key(signer),'请由另一位成员署名复核。');
      m.status='confirmed';m.reviewer=by;
      break;
    case 'uHold':
      check(['open','submitted','confirmed'].includes(status),'这桌目前不能暂停。',409);
      m.status='hold';
      break;
    case 'uResume':
      check(status==='hold','这桌没有暂停。',409);
      m.status=rounds.length===limit?'submitted':'open';m.reviewer='';
      break;
    case 'uCorrect':
      check(status!=='void','请先恢复作废的比赛。',409);
      check(Array.isArray(b.rounds)&&b.rounds.length<=limit,'请核对更正的局数或段数。');
      m.rounds=b.rounds.map(r=>unifiedRound(m,r));
      m.signer=by;m.reviewer='';m.status=m.rounds.length===limit?'submitted':'open';
      break;
    case 'uVoid':
      check(status!=='void','本桌已经作废。',409);
      m.status='void';m.signer=by;m.reviewer=entry.reviewer;m.penalties=[...b.penalties];
      break;
    case 'uRestore':
      check(status==='void','只能恢复已作废的比赛。',409);
      m.status='hold';m.penalties=[...m.log.at(-1).before.penalties];m.signer=m.log.at(-1).before.signer;m.reviewer='';
      break;
    case 'uPenalty':
      check(m.official&&status==='confirmed','只有已确认的正式赛能登记纪律处理。',409);
      m.penalties=[...b.penalties];
      break;
    default: check(false,'无效的个人赛操作。');
  }
  m.version++;m.log.push(entry);
}
function unifiedReviewable(matches,at) {
  check(matches.every(m=>m.status==='confirmed'||m.status==='void'),
    '请先处理所有进行中、待复核和冻结的比赛，交流赛也需结清。',409);
  check(matches.some(m=>m.official&&m.status==='confirmed'),'至少确认一桌正式赛后才能公示。',409);
  check(matches.every(m=>m.log.every(e=>e.at<=at)),'比赛记录晚于公示时间，请检查主机时间。',409);
}
function unifiedSeasonEntry(b,previous,at,through) {
  const {op}=b;
  check(!previous||previous.at<=at&&previous.through<=through,'公示时间或场次顺序有误。');
  if(op==='uReview'){
    check(!previous||previous.op==='uReopen','本季已进入公示或封榜。',409);
  }else{
    check(op==='uReopen'||op==='uSeal','请核对期末操作。');
    check(['uReview','uSeal'].includes(previous?.op)&&through===previous.through,'请先公示本季榜单。',409);
    if(op==='uSeal'){
      check(previous.op==='uReview','本季已封榜。',409);
      check(Date.parse(at)-Date.parse(previous.at)>=48*3600000,'公示满 48 小时才能封榜。',409);
    }
  }
  const by=label(b.by,16),reviewer=op==='uReview'?'':label(b.reviewer,16);
  check(key(by)!==key(reviewer),'请另一位负责人复核并署名。');
  return {op,at,through,by,reviewer,reason:op==='uReopen'?label(b.reason,100):''};
}
function changeUnified(t,b,rev,scope) {
  const u=t.unified??={schema:1,target:8,players:[],matches:[]};
  const previous=u.season?.at(-1),at=now();
  if(seasonOps.includes(b.op)||['uPlayers','uRename','uTarget','uOpen','uDraw'].includes(b.op))current(rev,b);
  check(!previous||previous.at<=at,'主机时间早于期末操作，请校准时间后重试。',409);
  if(seasonOps.includes(b.op)){
    if(b.op==='uReview')unifiedReviewable(u.matches,at);
    const entry=unifiedSeasonEntry(b,previous,at,u.matches.length);
    (u.season??=[]).push(entry);
    return;
  }
  check(!previous||previous.op==='uReopen','本季正在公示或已封榜，请先由管理员重开。',409);
  if(b.op==='uTarget'){
    check(int(b.target,4,12),'正式榜要求 4 至 12 场。');
    check(!u.matches.some(m=>m.official),'已登记正式赛，本学期不能再调整场数。',409);
    u.target=b.target;
  }else if(b.op==='uPlayers'||b.op==='uRename'){
    const directory=new Map((t.members||[]).map(p=>[key(p.name),p.role]));
    if(b.op==='uPlayers'){
      check(Array.isArray(b.names)&&int(b.names.length,1,100)&&u.players.length+b.names.length<=500,
        '一次可加入 1 至 100 人，个人联赛总人数上限为 500。');
      for(const raw of b.names){
        const name=label(raw,16),role=directory.get(key(name));
        check(role!=='teacher','指导老师不能作为参赛社员。');
        registerClubPlayer(u,name,role==='player');
      }
    }else{
      const player=get(u.players,b.player),name=label(b.name,16);
      const oldKey=key(player.name),newKey=key(name);
      const member=t.members?.find(p=>key(p.name)===oldKey);
      check(!directory.has(newKey)||oldKey===newKey,'姓名与其他社团成员重复。');
      if(member){
        check(member.role==='player','指导老师与选手重名，请先核对社团成员身份。');
        check(b.syncMember===true,'此选手已关联社团成员，请确认同步更名。');
        member.name=name;
      }else{
        check(!b.syncMember,'此选手没有关联社团成员，请重新核对。');
      }
      player.name=name;
    }
    check(new Set(u.players.map(p=>key(p.name))).size===u.players.length,'公开名单有重名，请使用不同的昵称。');
  }else{
    if(b.op==='uOpen'||b.op==='uDraw'){
      // Rev was checked before resolving m-* references. Never mutate the
      // request retained for a concurrent commit retry or receipt replay.
      b=bindClubEntries(t,b);
      const roster=new Set(u.players.map(p=>p.id));
      const tables=b.op==='uDraw'?drawUnifiedTables(b,u.matches,roster):[b];
      check(u.matches.length+tables.length<=1000,'本学期个人赛记录已满，请新建学期。');
      const ids=new Set(u.matches.map(m=>m.id)),today=at.slice(0,10);
      check(activityDay(b.day)<=today,'活动日期不能晚于北京时间今天。');
      if(scope==='editor'&&(b.op==='uDraw'||b.official===true)){
        check(b.day===today,'记分员只能开今天的正式赛。补录请联系管理员。',403);
      }
      const arrange=unifiedRotation(u.matches);
      for(const table of tables){
        const id=uid();
        check(!ids.has(id),'比赛编号分配失败，请重新提交。',409);
        ids.add(id);
        const m=unifiedMatch(table,roster,id,at,b.op==='uOpen',u.matches.length+1);
        if(m.official)arrange(m);
        u.matches.push(m);
      }
    }else unifiedAdvance(get(u.matches,b.match),b,at);
    unifiedSlots(u.matches);
  }
}

async function change(db,book,b,scope) {
  const {catalog,rev,term:t}=book, op=b.op;
  const entry=get(catalog.terms,t.id);
  const select=term=>{
    book.term=term;
    book.selected=term.id;
  };
  const append=(term,copyNames=false)=>{
    check(catalog.terms.length+catalog.archived.length<100,'学期存储已满，请联系负责人。',409);
    const next=summary(term);
    if(copyNames&&entry.publicPlayerNames===true)next.publicPlayerNames=true;
    catalog.terms.push(next);
    select(term);
  };
  if (unifiedOps.has(op)) {
    if(op==='uHold'&&scope!=='owner'&&t.unified?.matches.find(m=>m.id===b.match)?.status==='confirmed'){
      throw new Refusal('只有管理员可以冻结已确认的比赛。',403);
    }
    changeUnified(t,b,rev,scope);
  }
  else if (op==='newTerm') {
    const name=label(b.name,32);
    check(b.copy===undefined||typeof b.copy==='boolean','复制选项不正确。');
    if(b.copy&&Object.hasOwn(b,'rev'))current(rev,b);
    uniqueTerm(catalog,name);
    append(copyTerm(t,name,b.first,b.copy),b.copy);
  } else if (op==='select') select(t);
  else if (op==='renameTerm') {
    check(b.before===t.name,'这个学期已改名，请重新确认。',409);
    const name=label(b.name,32);
    uniqueTerm(catalog,name,t.id);
    get(catalog.terms,t.id).name=t.name=name;
    for (const m of t.desks) m.labels=(m.labels||0)+1;
  } else if (op==='archiveTerm'||op==='restartTerm') {
    current(rev,b);
    const index=catalog.terms.findIndex(x=>x.id===t.id);
    catalog.archived.push({id:uid(),term:t.id,kind:'term',name:t.name,index,when:now(),
      games:t.desks.reduce((n,m)=>n+played(m).length,0),...(t.unified?{individual:t.unified.matches.length}:{})});
    catalog.terms.splice(index,1);
    if (op==='restartTerm') {
      const next=copyTerm(t,t.name,t.first,true);
      if (t.calendar && next.teams.length>=2) next.calendar=calendar(next.teams,t.calendar.rounds[0].day);
      append(next,true);
    } else if (!catalog.terms.length) append(fresh('新学期'));
    else {
      book.selected=catalog.terms.at(-1).id;
      book.term=null; // Retain the archived payload. No active row references it until a restore.
    }
  } else if (op==='restoreItem') {
    current(rev,b);
    const record=catalog.archived.find(x=>x.id===b.item);
    if (!record) restoreRecord(t,b);
    else {
      const name=label(b.name||record.name,32);
      uniqueTerm(catalog,name);
      const old=await db.prepare('SELECT payload FROM sgs_terms WHERE id=?').bind(record.term).first();
      check(old,'原来的学期数据不可读，请联系负责人。',503);
      const restored=JSON.parse(old.payload);
      restored.name=name;
      for (const m of restored.desks) {m.closed=true;m.version++;}
      catalog.terms.splice(record.index,0,summary(restored));
      catalog.archived.splice(catalog.archived.indexOf(record),1);
      select(restored);
    }
  } else if (op==='rule') {
    score(b.first,'A2');
    check(!ruleLocked(t),'本学期已经记过分，不能修改规则。另建学期可更换分值。',409);
    t.first=b.first;
    for (const m of t.desks) m.version++;
  } else if (op==='rosterVisibility') {
    current(rev,b);
    check(typeof b.publicPlayerNames==='boolean','请选择是否公开本学期的社员姓名。');
    // Keep publication consent out of term snapshots and restored copies.
    if(b.publicPlayerNames)entry.publicPlayerNames=true;
    else delete entry.publicPlayerNames;
  } else if (op==='members') {
    current(rev,b);
    updateMembers(t,b.members);
  } else if (op==='teams') {
    check(Array.isArray(b.teams)&&int(b.teams.length,1,100),'一次请添加 1 至 100 支队。');
    t.teams.push(...b.teams.map(x=>team(x)));
    verifyRoster(t.teams);
  } else if (['rename','retire','replacePair','archiveTeam'].includes(op)) changeTeam(t,b,rev);
  else if (op==='open') open(t,b);
  else if (op==='quickPair'||op==='round') openPairs(t,b,rev);
  else if (op==='plan') {
    check((b.prior??null)===(t.calendar?.id??null),'已有新的赛程，请重新打开。',409);
    check(equal(b.roster,t.teams.filter(available).map(x=>x.id)),'名单有变化，请重新核对。',409);
    t.calendar=calendar(t.teams,b.day);
  } else changeDesk(t,b,rev,scope);
  if(entry.publicPlayerNames===true&&['members','uRename','rosterVisibility'].includes(op))checkPublicRoster(t);
}

// Initialization is parameterized and atomic. Two first-time visits select only one initial term.
async function initialize(db) {
  const t=fresh('新学期');
  const catalog={terms:[summary(t)],archived:[]};
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO sgs_club(singleton,rev,selected,catalog) VALUES (1,1,?,?)')
      .bind(t.id,JSON.stringify(catalog)),
    db.prepare('INSERT OR IGNORE INTO sgs_terms(id,payload) SELECT selected,? FROM sgs_club WHERE singleton=1 AND selected=?')
      .bind(JSON.stringify(t),t.id)
  ]);
}

async function snapshot(db, scope, tid, after=null, req=null) {
  // Resolve a saved receipt before resolving the requested term. A reset may have archived that term.
  const statement=db.prepare(
    'SELECT c.rev,c.selected,c.catalog,c.editor_minute,c.editor_count,r.proof,r.tid AS replay, '+
    'CASE WHEN c.rev=? THEN NULL ELSE t.payload END AS payload FROM sgs_club c '+
    'LEFT JOIN sgs_receipts r ON r.req=? LEFT JOIN sgs_terms t ON t.id=coalesce(r.tid,?,c.selected) WHERE c.singleton=1'
  ).bind(after,req,tid);
  let row=await statement.first();
  if (!row && scope==='owner') {
    await initialize(db);
    row=await statement.first();
  }
  check(row,'请先由负责人初始化联赛。',scope==='public'?404:503);
  const catalog=JSON.parse(row.catalog);
  const id=row.replay||tid||row.selected;
  if (row.replay) check(catalog.terms.some(x=>x.id===id),'这个学期已移入回收站。',409);
  else get(catalog.terms,id);
  if (row.rev===after) return {unchanged:true,today:today(),rev:row.rev,role:scope,selected:row.selected,lan:''};
  check(row.payload,'学期数据暂时不可读，请联系负责人。',503);
  return {rev:row.rev,catalog,selected:row.selected,term:JSON.parse(row.payload),proof:row.proof,
    minute:row.editor_minute,count:row.editor_count};
}

// Anonymous reads project known, typed fields from scratch. The snapshot
// endpoint is owner-only, carries private data and must never be reused here.
function publicCheck(ok){
  check(ok,'暂时无法安全显示联赛，请联系负责人。',503);
}
function publicId(id){
  publicCheck(typeof id==='string'&&/^[a-f0-9]{16}$/.test(id));
  return id;
}
function publicTime(at){
  publicCheck(typeof at==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(at)&&Number.isFinite(Date.parse(at)));
  return at;
}
async function clubDirectory(t,scope,env,publicPlayerNames=false){
  const rows=clubEntries(t),names=new Set(rows.map(p=>key(p.name)));
  const extra=new Set(t.teams.flatMap(x=>[key(x.p1),key(x.p2)]).filter(name=>!names.has(name)));
  const aliases=new Map(),secret=env?.SGS_OWNER_HASH;
  publicCheck(typeof secret==='string'&&/^[a-f0-9]{64}$/.test(secret));
  // Unlisted people, teachers and private terms retain their opaque labels.
  if(names.size||scope==='public'&&extra.size){
    const signer=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    // Process the directory first so legacy-only names cannot displace an existing code.
    const keys=[...names].sort();
    if(scope==='public')keys.push(...[...extra].sort());
    const codes=await Promise.all(keys.map(async name=>{
      const bytes=await crypto.subtle.sign('HMAC',signer,encoder.encode('SGS roster alias v1\n'+name));
      // Avoid I/O and digits in labels read aloud or copied from the scoreboard.
      const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ';
      return Array.from(new Uint8Array(bytes,0,10),x=>alphabet[x%alphabet.length]).join('');
    }));
    const teachers=new Set(rows.filter(p=>p.role==='teacher').map(p=>key(p.name)));
    const used=new Set([...names,...extra]);
    keys.forEach((name,i)=>{
      const teacher=teachers.has(name),title=teacher?'指导老师':'社员';
      let length=teacher&&teachers.size===1?0:5;
      let alias=length?title+' '+codes[i].slice(0,length):title;
      while(used.has(key(alias))){
        length=length?length+1:5;
        publicCheck(length<=codes[i].length);
        alias=title+' '+codes[i].slice(0,length);
      }
      used.add(key(alias));
      aliases.set(name,alias);
    });
  }
  const played=scope==='viewer'?new Set((t.unified?.matches||[]).flatMap(m=>m.players)):null;
  const clubRoster=rows.map(({id,name,role,linked})=>{
    publicCheck(role==='player'||role==='teacher');
    if(!/^m-\d+$/.test(id))publicId(id);
    const alias=aliases.get(key(name));
    if(publicPlayerNames&&linked&&role==='player'&&publishablePlayer(name)){
      // Use the exact same approved spelling in legacy teams and personal rankings.
      aliases.set(key(name),name);
      return {id,name,role,linked};
    }
    // Scorers need the current roster for check-in, including players with no matches.
    const rosterPlayer=scope==='editor'&&linked&&role==='player';
    const nickname=!linked&&!id.startsWith(privateSignup)&&(scope==='editor'||played?.has(id));
    return {id,name:scope==='owner'||rosterPlayer||nickname?name:alias,alias,role,linked};
  });
  return {clubRoster,aliases,played};
}
function publicSemester(name,index,aliases){
  // Free-form term titles may contain names, student numbers or contact details.
  // Keep common academic labels and replace other titles with a neutral ordinal.
  const academic=/^(?:SGS\s*)?(?:新学期|体验学期|示例学期|(?:20\d{2}(?:\s*[-–至/]\s*20\d{2})?\s*(?:学年|年)?\s*)?(?:[春夏秋冬]季?|[上下]|第[一二三四1-4])(?:学期|赛季)?(?:联赛)?)$/u;
  if(typeof name==='string'&&name.length<=32&&academic.test(name)&&!unsafeLabel(name)&&
     ![...aliases.keys()].some(n=>key(name).includes(n)))return name;
  return '学期 '+String(index+1).padStart(2,'0');
}
function publicDesk(m,first){
  publicCheck(int(m.number,1,100)&&int(m.version,0,Number.MAX_SAFE_INTEGER)&&typeof m.closed==='boolean');
  const games=m.games.map(g=>{
    score(first,g.result);
    publicCheck(typeof g.void==='boolean'&&typeof g.changed==='boolean');
    const source=['负责人','记分员','补录'].includes(g.source)?g.source:'联赛';
    return {id:publicId(g.id),result:g.result,void:g.void,changed:g.changed,source,time:publicTime(g.time)};
  });
  return {id:publicId(m.id),a:publicId(m.a),b:publicId(m.b),day:activityDay(m.day),
    number:m.number,version:m.version,closed:m.closed,games};
}
function publicUnified(u,aliases){
  publicCheck(u.schema===1&&int(u.target,4,12));
  const players=u.players.map(p=>({id:publicId(p.id),name:aliases.get(key(p.name))}));
  const roster=new Set(players.map(p=>p.id));
  const matches=u.matches.map(m=>{
    const ids=unifiedSeats(m.players,m.game,roster);
    publicCheck(int(m.number,1,99)&&int(m.sequence,1,1000)&&int(m.version,1,206)&&
      typeof m.official==='boolean'&&typeof m.slow==='boolean'&&[30,35,40].includes(m.minutes)&&
      ['open','submitted','confirmed','hold','void'].includes(m.status)&&m.penalties.every(x=>ids.includes(x)));
    const rounds=m.rounds.map(r=>{
      if(m.game==='gd')return unifiedRound(m,r);
      const row={chips:r.chips,hands:r.hands,wait:r.wait,missed:r.missed};
      if(Object.hasOwn(r,'duration'))row.duration=r.duration;
      if(Object.hasOwn(r,'firstOut'))row.firstOut=r.firstOut;
      return unifiedRound(m,row);
    });
    return {id:publicId(m.id),sequence:m.sequence,day:activityDay(m.day),number:m.number,
      game:m.game,players:ids,official:m.official,minutes:m.minutes,slow:m.slow,started:publicTime(m.started),
      version:m.version,status:m.status,rounds,penalties:[...m.penalties],signer:'',reviewer:'',log:[]};
  });
  const result={schema:1,target:u.target,players,matches};
  if(u.season)result.season=u.season.slice(-1).map(({op,at,through})=>{
    publicCheck(['uReview','uSeal','uReopen'].includes(op)&&int(through,1,matches.length));
    return {op,at:publicTime(at),through};
  });
  return result;
}
async function publicView(book,env){
  const base={role:'viewer',public:true,clubRosterVersion:1,rev:book.rev,today:today(),selected:publicId(book.selected),lan:''};
  if(book.unchanged)return {...base,unchanged:true};
  const t=book.term;
  const publicPlayerNames=get(book.catalog.terms,t.id).publicPlayerNames===true;
  const {clubRoster,aliases}=await clubDirectory(t,'public',env,publicPlayerNames);
  const terms=book.catalog.terms.map(({id,name},i)=>({id:publicId(id),name:publicSemester(name,i,aliases),demo:false}));
  const active=get(terms,t.id);
  score(t.first,'A2');
  const teams=t.teams.map(x=>{
    const p1=aliases.get(key(x.p1)),p2=aliases.get(key(x.p2));
    publicCheck(typeof x.retired==='boolean');
    return {id:publicId(x.id),p1,p2,name:p1+' · '+p2,retired:x.retired};
  });
  const term={...active,first:t.first,teams,desks:t.desks.map(m=>publicDesk(m,t.first)),clubRoster};
  if(t.calendar){
    const c=t.calendar;
    term.calendar={id:publicId(c.id),roster:c.roster.map(publicId),rounds:c.rounds.map(r=>({
      day:activityDay(r.day),bye:r.bye===null?null:publicId(r.bye),
      pairs:r.pairs.map(pair=>[publicId(pair[0]),publicId(pair[1])])
    }))};
  }
  if(t.unified)term.unified=publicUnified(t.unified,aliases);
  return {...base,term,terms,publicPlayerNames,rosterVisibilityVersion:1,unifiedVersion:1,unifiedSeasonVersion:1,...(term.unified?{serverTime:now()}:{}),
    standings:standings(term),ruleLocked:ruleLocked(term),bin:[],warning:''};
}
async function readPublic(env,params){
  publicCheck(typeof env?.SGS_OWNER_HASH==='string'&&/^[a-f0-9]{64}$/.test(env.SGS_OWNER_HASH));
  const tid=params.get('term'),after=params.get('after');
  check([...params.keys()].every(k=>['term','after'].includes(k)&&params.getAll(k).length===1)&&
    (tid===null||/^[a-f0-9]{16}$/.test(tid))&&(after===null||/^\d{1,15}$/.test(after)),'请核对学期和版本号。');
  const book=await snapshot(env.DB,'public',tid,after===null?null:Number(after));
  return publicView(book,env);
}

async function view(book,scope,env) {
  if (book.unchanged) return book;
  const {_bin=[],_order,...term}=book.term;
  const publicPlayerNames=get(book.catalog.terms,term.id).publicPlayerNames===true;
  const {clubRoster,played}=await clubDirectory(term,scope,env,publicPlayerNames);
  term.clubRoster=clubRoster;
  if(scope!=='owner')delete term.members;
  if(scope!=='owner'&&term.unified){
    const labels=new Map(clubRoster.map(p=>[p.id,p.name]));
    const players=term.unified.players.filter(p=>!played||played.has(p.id)).map(p=>({id:p.id,name:labels.get(p.id)}));
    term.unified={...term.unified,players};
  }
  if(scope!=='owner'&&term.unified?.season){
    const season=term.unified.season.slice(-1).map(({op,at,through})=>({op,at,through}));
    term.unified={...term.unified,season};
  }
  if(scope==='viewer'&&term.unified){
    const u=term.unified;
    term.unified={...u,
      matches:u.matches.map(m=>({...m,signer:'',reviewer:'',log:[]}))};
  }
  const bin=scope==='owner' ? [...book.catalog.archived,..._bin]
    .map(({id,kind,name,when,games,individual})=>({id,kind,name,when,games,...(individual!=null?{individual}:{})}))
    .reverse().sort((a,b)=>b.when.localeCompare(a.when)) : [];
  return {role:scope,unifiedVersion:1,unifiedSeasonVersion:1,clubRosterVersion:1,today:today(),...(term.unified?{serverTime:now()}:{}),
    rev:book.rev,selected:book.selected,term,terms:book.catalog.terms,publicPlayerNames,rosterVisibilityVersion:1,
    standings:standings(term),bin,ruleLocked:ruleLocked(book.term),warning:'',lan:''};
}

// The club row is the commit gate. A fresh transaction ID guards every other statement in the
// same D1 batch. A stale writer cannot change either the term or its idempotency receipt.
async function commit(db,book,auth,req,proof,insertOnly=false) {
  const tx=uid(16), minute=Math.floor(Date.now()/60000);
  const editor=auth.scope==='editor';
  const count=(book.minute===minute?book.count:0)+(editor?1:0);
  check(!editor || count<=EDITS_PER_MINUTE,'提交过于频繁，请稍后再试。',429);
  const statements=[
    db.prepare("UPDATE sgs_club SET rev=rev+1,selected=?,catalog=?,tx=?,editor_minute=?,editor_count=? "+
      "WHERE singleton=1 AND rev=? AND NOT EXISTS (SELECT 1 FROM sgs_receipts WHERE req=?) "+
      "AND (?='owner' OR EXISTS (SELECT 1 FROM sgs_invites WHERE scope='editor' AND digest=?))")
      .bind(book.selected,JSON.stringify(book.catalog),tx,minute,count,book.rev,req,auth.scope,auth.digest)
  ];
  if (book.term) {
    const payload=JSON.stringify(book.term);
    check(encoder.encode(payload).length<=1_900_000,'本学期记录已满，请为后续比赛新建学期。',413);
    statements.push(db.prepare('INSERT INTO sgs_terms(id,payload) SELECT ?,? FROM sgs_club WHERE singleton=1 AND tx=? '+
      (insertOnly?'':'ON CONFLICT(id) DO UPDATE SET payload=excluded.payload')).bind(book.term.id,payload,tx));
  }
  statements.push(db.prepare('INSERT INTO sgs_receipts(req,proof,tid,rev) SELECT ?,?,?,rev FROM sgs_club WHERE singleton=1 AND tx=?')
    .bind(req,proof,book.term?.id||book.selected,tx));
  const result=await db.batch(statements);
  return result[0].meta.changes===1;
}
async function write(db,auth,b,env) {
  check(typeof b.op==='string' && ownerOps.has(b.op),'找不到该操作。');
  check(auth.scope==='owner' || editOps.has(b.op),'此操作需要负责人权限。',403);
  check(typeof b.req==='string' && /^[a-f0-9]{16,64}$/.test(b.req),'缺少本次操作编号。');
  check(typeof b.term==='string' && /^[a-f0-9]{16}$/.test(b.term),'请先选择学期。');
  const proof=await sha(auth.digest+'\n'+canonical(b));
  for (let attempt=0;attempt<12;attempt++) {
    const book=await snapshot(db,auth.scope,b.term,null,b.req);
    if (book.proof) {
      check(book.proof===proof,'该操作编号已用于其他内容，请核对记录。',409);
      return view(book,auth.scope,env);
    }
    await change(db,book,b,auth.scope);
    if (await commit(db,book,auth,b.req,proof)) {
      book.rev++;
      return view(book.term ? book : await snapshot(db,auth.scope,book.selected),auth.scope,env);
    }
    if (auth.scope==='editor') {
      const active=await db.prepare("SELECT digest FROM sgs_invites WHERE scope='editor'").first();
      check(active?.digest===auth.digest,'邀请码已失效，请向负责人获取新码。',401);
    }
    // Concurrent desks may be unrelated. Replay the checked operation against the latest snapshot.
    if (attempt>0) await new Promise(done=>setTimeout(done,Math.floor(Math.random()*Math.min(64,4<<attempt))));
  }
  throw new Refusal('当前多人同时记分，请保持本次操作编号不变并稍后重试。',503);
}

export async function league(request,env) {
  try {
    const {pathname,searchParams}=new URL(request.url);
    if(pathname==='/api/public'){
      check(request.method==='GET','此接口只支持读取。',405);
      return reply(await readPublic(env,searchParams));
    }
    const allowed={'/api/read':['GET'],'/api/write':['POST'],'/api/invites':['GET','POST'],'/api/receipt':['GET']}[pathname];
    check(allowed,'没有找到该接口。',404);
    check(allowed.includes(request.method),'此接口不支持这种请求方式。',405);
    const auth=await authenticate(request,env);
    check(auth,'邀请码无效或已撤销，请重新输入。',401);
    const db=env.DB;
    if (pathname==='/api/receipt') {
      check(auth.scope!=='viewer','观众不能核对提交回执。',403);
      const req=searchParams.get('req');
      check(/^[a-f0-9]{16,64}$/.test(req||'') && [...searchParams].length===1,'提交编号无效。');
      const receipt=await db.prepare('SELECT 1 AS saved FROM sgs_receipts WHERE req=?').bind(req).first();
      return reply({committed:!!receipt});
    }
    if (pathname==='/api/invites') {
      check(auth.scope==='owner','只有负责人可以管理邀请码。',403);
      if (!await db.prepare('SELECT rev FROM sgs_club WHERE singleton=1').first()) await initialize(db);
      return reply(await invitations(db,request));
    }
    if (pathname==='/api/write') {
      check(auth.scope!=='viewer','此邀请码仅供查看，不能修改成绩。',403);
      return reply(await write(db,auth,await input(request),env));
    }
    const tid=searchParams.get('term')||null, after=searchParams.get('after')||null;
    check(!tid || /^[a-f0-9]{16}$/.test(tid),'学期编号无效。');
    check(!after || /^\d{1,15}$/.test(after),'版本号无效。');
    return reply(await view(await snapshot(db,auth.scope,tid,after===null?null:Number(after)),auth.scope,env));
  } catch (error) {
    if (error instanceof Refusal) return reply({error:error.message},error.status);
    return reply({error:'联赛服务暂时不可用，请稍后重试并核对最新积分。'},503);
  }
}
