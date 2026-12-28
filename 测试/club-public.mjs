// All fixtures run against disposable SQLite and the concatenated Worker. No external services.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {isolated} from '../联机引擎/test-db.mjs';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const bundle=[source('联机引擎/engine.mjs'),source('云服务/snapshot.mjs'),source('云服务/advisor.mjs'),
  'const files={};',source('云服务/worker.mjs')].join('\n');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(bundle).toString('base64'));
const S=runInNewContext(source('服务/static/unified-score.js')+'\nSGSScore;');
const req=()=>randomBytes(12).toString('hex');
const directory=Array.from({length:26},(_,i)=>({name:'合成甲'+String(i+1).padStart(2,'0'),role:'player'}))
  .concat({name:'合成私有导师',role:'teacher'});
const dataOf=sql=>['sgs_club','sgs_terms','sgs_receipts','sgs_invites'].map(tab=>
  JSON.stringify(sql.prepare('SELECT * FROM '+tab).all()));

function local(t){
  const s=isolated();
  t.after(()=>s.sql.close());
  async function call(route,body,code,status=200){
    const response=await worker.fetch(new Request('https://offline.invalid/api/'+route,{
      headers:{'Content-Type':'application/json',...(code?{'X-SGS-Invite':code}:{})},
      method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body)
    }),s.env);
    const data=await response.json();
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.match(response.headers.get('x-robots-tag'),/noindex/);
    if(status)assert.equal(response.status,status,[route,body?.op,data.error].join(' '));
    if(response.status!==200)assert.deepEqual(Object.keys(data),['error']);
    return status?data:{status:response.status,data};
  }
  return {...s,call};
}

async function room(t){
  const {call,owner,...s}=local(t);
  const read=(code=owner)=>call('read',undefined,code);
  const first=await read(),term=first.term.id;
  const invite=async role=>(await call('invites',{op:'issue',role},owner)).code;
  const editor=await invite('editor'),viewer=await invite('viewer');
  const write=(body,code=owner,status=200)=>call('write',{req:req(),term,...body},code,status);
  const state=await write({op:'members',rev:first.rev,members:directory});
  const rows=state.term.clubRoster;
  assert.equal(state.clubRosterVersion,1);
  assert.equal(rows.length,27);
  const ids=rows.map(p=>p.id);
  const open={op:'uOpen',day:first.today,number:1,game:'gd',official:true,by:'排桌员',minutes:35,
    slow:false,rev:state.rev,players:ids.slice(0,4)};
  const draw={op:'uDraw',day:first.today,by:'抽签员',minutes:40,slow:false,rev:state.rev,
    gd:ids.slice(0,12),tx:ids.slice(12,18)};
  return {...s,call,owner,read,write,term,state,editor,viewer,ids,open,draw};
}

test('public is read-only before initialization and cannot enter existing privileged routes',async t=>{
  const {env,sql,call,owner}=local(t);
  const before=dataOf(sql);
  await call('public',undefined,undefined,404);
  await call('public',undefined,owner,404);
  await call('public',{op:'select'},undefined,405);
  for(const [route,body] of [['read'],['write',{}],['invites'],['receipt?req='+req()],['snapshot'],
    ['snapshot',{}],['ai/settings'],['ai/analyze',{}]])await call(route,body,undefined,401);
  assert.deepEqual(dataOf(sql),before);
  const state=await call('read',undefined,owner),id=state.term.id;
  const initialized=dataOf(sql);
  const page=await call('public');
  assert.equal(page.public,true);
  assert.equal(page.role,'viewer');
  assert.equal(page.term.name,'新学期');
  assert.deepEqual(page.term.clubRoster,[]);
  assert.deepEqual(await call('public',undefined,owner),page);
  for(const suffix of ['?term=','?after=','?after=-1','?term=oops','?after=0&after=1','?x=1','?term='+id+'&term='+id]){
    await call('public'+suffix,undefined,undefined,400);
  }
  const same=await call('public?term='+id+'&after='+page.rev);
  assert.equal(same.unchanged,true);
  assert.equal(same.public,true);
  assert.equal(same.role,'viewer');
  assert.ok(!same.term&&!same.terms);
  delete env.SGS_OWNER_HASH;
  await call('public',undefined,undefined,503);
  assert.deepEqual(dataOf(sql),initialized);
});

test('scorekeepers see player names and public codes while observers only see codes',async t=>{
  const {call,read,write,editor,viewer,state,open,term}=await room(t);
  const roster=state.term.clubRoster;
  assert.deepEqual(roster.map(p=>p.name),directory.map(p=>p.name));
  assert.equal(new Set(roster.map(p=>p.alias)).size,27);
  for(const [i,p] of roster.entries()){
    assert.equal(p.id,'m-'+i);
    assert.equal(p.linked,true);
    assert.equal(p.role,directory[i].role);
  }
  assert.match(roster.at(-1).alias,/指导老师/);
  const before=await call('public');
  const scoring=await read(editor);
  assert.equal(scoring.role,'editor');
  assert.equal(scoring.clubRosterVersion,1);
  assert.ok(!scoring.term.members);
  assert.deepEqual(scoring.term.clubRoster,roster.map(p=>p.role==='player'?p:{...p,name:p.alias}));
  assert.doesNotMatch(JSON.stringify(scoring),/合成私有导师/);
  for(const page of [before,await read(viewer),await call('public',undefined,editor)]){
    assert.equal(page.clubRosterVersion,1);
    assert.deepEqual(page.term.clubRoster,roster.map(p=>({...p,name:p.alias})));
    assert.ok(!page.term.members);
    assert.doesNotMatch(JSON.stringify(page),/合成甲|合成私有导师/);
  }
  const swapped=await write({op:'members',members:directory.toReversed(),rev:state.rev});
  assert.deepEqual(swapped.term.clubRoster.map(x=>x.alias),roster.map(x=>x.alias).reverse());
  assert.deepEqual((await read(editor)).term.clubRoster,
    swapped.term.clubRoster.map(p=>p.role==='player'?p:{...p,name:p.alias}));
  await write(open,editor,409);
  const batch=await write({op:'uPlayers',names:['合成甲０１','独立公开昵称'],rev:swapped.rev});
  assert.equal(batch.term.clubRoster.length,28);
  const [bound,independent]=batch.term.unified.players;
  const linked=batch.term.clubRoster.find(x=>x.id===bound.id);
  assert.ok(linked.linked);
  assert.equal(linked.name,directory[0].name);
  assert.equal(linked.alias,roster[0].alias);
  assert.equal(batch.term.clubRoster.at(-1).linked,false);
  assert.doesNotMatch(JSON.stringify(await read(viewer)),/独立公开昵称|合成甲|合成私有导师/);
  assert.equal((await read(editor)).term.unified.players[1].name,'独立公开昵称');
  assert.equal((await read(viewer)).term.clubRoster.length,28);
  for(const [player,name] of [[bound.id,'第二身份'],[independent.id,directory[2].name]]){
    await write({op:'uRename',rev:batch.rev,player,name},undefined,400);
  }
  await write({op:'members',members:directory.slice(1),rev:batch.rev},undefined,400);
  const removed=await write({op:'members',members:directory.slice(0,-1),rev:batch.rev});
  assert.equal(removed.term.clubRoster.length,27);
  const active=await read(editor);
  assert.deepEqual(active.term.clubRoster,removed.term.clubRoster);
  assert.doesNotMatch(JSON.stringify(active),/合成私有导师/);
  assert.doesNotMatch(JSON.stringify(await call('public')),/合成甲|合成私有导师|独立公开昵称/);
  const snap=await call('snapshot?term='+term,undefined,undefined,401);
  assert.ok(snap.error);
});

test('revoking a scoring invitation removes access to the named roster even on an unchanged poll',async t=>{
  const {call,term,state,editor,viewer,owner}=await room(t);
  const url='read?term='+term+'&after='+state.rev;
  assert.equal((await call(url,undefined,editor)).unchanged,true);
  await call('invites',{role:'editor',op:'revoke'},owner);
  for(const path of ['read',url])await call(path,undefined,editor,401);
  for(const page of [await call('read',undefined,viewer),await call('public',undefined,editor)]){
    assert.doesNotMatch(JSON.stringify(page),/合成甲|合成私有导师/);
    assert.deepEqual(page.term.clubRoster.map(p=>p.name),state.term.clubRoster.map(p=>p.alias));
  }
});

test('bound members can only change names by player ID without resetting the daily limit or the scores',async t=>{
  const {write,read,call,open,editor,viewer,sql,ids,owner,term}=await room(t);
  let saved=await write(open,editor);
  for(const step of [...['A2','A3','B2','B4'].map(round=>({op:'uRound',round})),{op:'uConfirm',by:'合成复核'}]){
    const m=saved.term.unified.matches[0];
    saved=await write({match:m.id,version:m.version,by:'合成记录',...step},editor);
  }
  const old=await read(),rev=old.rev,player=old.term.clubRoster[0].id;
  const name='合成更正名',rename={op:'uRename',syncMember:true,player,rev,name,req:req()};
  const prior=dataOf(sql);
  for(const members of [directory.slice(1),directory.with(0,{name,role:'player'}),
      directory.with(0,{name:directory[0].name,role:'teacher'}),directory.with(0,{name:'合成甲０１',role:'player'})]){
    await write({op:'members',rev,members},owner,400);
  }
  for(const code of [viewer,editor]){
    await write(rename,code,403);
    await write({op:'members',members:directory.slice(1),rev},code,403);
  }
  for(const invalid of [{name:'合成甲０２'},{name:directory.at(-1).name},{syncMember:1},{syncMember:false}]){
    await write({...rename,...invalid},owner,400);
  }
  assert.deepEqual(dataOf(sql),prior);
  const after=await write(rename);
  assert.equal(after.term.members[0].name,name);
  assert.equal(after.term.clubRoster.length,27);
  assert.equal(after.term.clubRoster[0].id,player);
  assert.equal(after.term.clubRoster[0].linked,true);
  assert.deepEqual(after.term.unified.players.find(x=>x.id===player),{id:player,name});
  assert.deepEqual(after.term.unified.matches,old.term.unified.matches);
  assert.equal(after.term.unified.matches[0].status,'confirmed');
  assert.deepEqual(await write(rename),after);
  await write({...rename,name:'伪造重放'},owner,409);
  await write({...rename,req:req()},owner,409);
  const valid=dataOf(sql);
  await write({...open,number:2,rev:after.rev,players:[player,...ids.slice(4,7)]},editor,409);
  await write({...open,number:2,rev:after.rev,players:[ids[0],...ids.slice(4,7)]},editor,400);
  assert.deepEqual(dataOf(sql),valid);
  const scoring=await read(editor);
  assert.deepEqual(scoring.term.clubRoster[0],after.term.clubRoster[0]);
  assert.deepEqual(scoring.term.unified.players,after.term.unified.players);
  for(const page of [await read(viewer),await call('public')]){
    assert.doesNotMatch(JSON.stringify(page),/合成甲|合成更正名/);
    assert.equal(page.term.unified.players.find(p=>p.id===player).name,after.term.clubRoster[0].alias);
  }
  const snap=await call('snapshot?term='+term,undefined,owner);
  assert.equal(snap.term.members[0].name,name);
  assert.deepEqual(snap.term.unified,after.term.unified);
});

test('members cannot silently absorb a standalone signup or turn one into a teacher',async t=>{
  const {write,state,sql}=await room(t);
  const added=await write({op:'uPlayers',names:['独立选手1'],rev:state.rev});
  const player=added.term.unified.players[0].id,rev=added.rev,prior=dataOf(sql);
  for(const role of ['teacher','player']){
    await write({op:'members',rev,members:[...directory,{name:'独立选手１',role}]},undefined,400);
  }
  await write({op:'uRename',rev,player,name:'变动',syncMember:true},undefined,400);
  assert.deepEqual(dataOf(sql),prior);
  assert.equal((await write({op:'uRename',rev,player,name:'变动'})).term.unified.players[0].name,'变动');
});

test('26 students and one teacher can draw three GD tables plus 4–8 TX seats, with no phantom attendance',async t=>{
  for(let n=4;n<=8;n++){
    const {draw,editor,viewer,write,read,state,call,ids,sql,term,owner}=await room(t);
    const cmd={...draw,req:req(),gd:ids.slice(0,11),tx:ids.slice(12,12+n-1),
      flex:[ids[11],ids[12+n-1]],txSeats:n};
    const result=await write(cmd,editor);
    const again=await write(cmd,editor);
    assert.equal(again.rev,result.rev);
    assert.deepEqual(again.term,result.term);
    assert.equal(result.rev,state.rev+1);
    const {players,matches}=result.term.unified;
    assert.equal(players.length,12+n);
    assert.deepEqual(matches.map(m=>m.players.length),[4,4,4,n]);
    assert.deepEqual(matches.flatMap(m=>m.players).sort(),players.map(p=>p.id).sort());
    const registered=(await read()).term.unified.players;
    assert.deepEqual(players,registered);
    assert.deepEqual(result.term.clubRoster.slice(0,26).map(p=>p.name),directory.slice(0,26).map(p=>p.name));
    assert.doesNotMatch(JSON.stringify(result),/合成私有导师/);
    const names=group=>group.flatMap(m=>m.players.map(id=>registered.find(p=>p.id===id).name));
    assert.ok(directory.slice(0,11).every(x=>names(matches.slice(0,3)).includes(x.name)));
    assert.ok(directory.slice(12,12+n-1).every(x=>names(matches.slice(3)).includes(x.name)));
    const raw=sql.prepare('SELECT payload FROM sgs_terms WHERE id=?').get(term).payload;
    assert.doesNotMatch(raw,/clubRoster|"alias"|"linked"|"m-\d+"/);
    for(const page of [result,await read(viewer),await call('public')]){
      assert.equal(page.term.clubRoster.length,27);
      assert.deepEqual(page.term.clubRoster.map(p=>p.alias),state.term.clubRoster.map(p=>p.alias));
      assert.ok(page.term.clubRoster.slice(0,12+n).every(p=>/^[a-f0-9]{16}$/.test(p.id)));
      assert.ok(page.term.clubRoster.slice(12+n).every(p=>p.id.startsWith('m-')));
      assert.ok(!page.term.members);
      if(page!==result)assert.doesNotMatch(JSON.stringify(page),/合成甲|合成私有导师/);
    }
    const snap=await call('snapshot?term='+term,undefined,owner);
    assert.equal(snap.term.clubRoster,undefined);
    const payload={snapshot:snap,name:'新副本',req:req(),rev:result.rev};
    const copy=await call('snapshot',payload,owner);
    assert.deepEqual(copy.term.clubRoster,result.term.clubRoster.map((x,i)=>({...x,name:directory[i].name})));
    assert.deepEqual((await call('snapshot',payload,owner)).term,copy.term);
  }
});

function raceCommits(env){
  let resolve,count=2;
  const gate=new Promise(done=>{resolve=done;});
  env.DB.before=async()=>{if(--count===0){delete env.DB.before;resolve();}await gate;};
}

test('two scorer devices can save different desks, cannot overwrite one another or undo a roster correction',async t=>{
  const {write,read,draw,env,editor}=await room(t);
  const initial=await write({...draw,gd:draw.gd.slice(0,8),tx:[]},editor);
  const [a,b]=initial.term.unified.matches;
  const score=(m,round,by)=>({op:'uRound',match:m.id,version:m.version,round,by,req:req()});
  raceCommits(env);
  await Promise.all([write(score(a,'A2','记分甲'),editor),write(score(b,'B2','记分乙'),editor)]);
  const first=(await read()).term.unified.matches;
  assert.deepEqual(first.map(m=>m.rounds),[['A2'],['B2']]);
  raceCommits(env);
  const race=await Promise.all([write(score(first[0],'A3','记分甲'),editor,0),
    write(score(first[0],'B4','记分乙'),editor,0)]);
  assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);
  const ownerView=await read(),player=ownerView.term.clubRoster[0].id;
  const label='合成更正姓名',command=score(first[1],'A2','记分乙');
  // Run a roster correction between the scorer's validated read and commit.
  env.DB.before=async()=>{
    delete env.DB.before;
    await write({op:'uRename',player,name:label,syncMember:true,rev:ownerView.rev});
  };
  const saved=await write(command,editor);
  assert.equal(saved.term.clubRoster[0].name,label);
  assert.equal(saved.term.unified.players.find(p=>p.id===player).name,label);
  assert.doesNotMatch(JSON.stringify(saved),/合成甲01|合成私有导师/);
  assert.deepEqual(await write(command,editor),saved);
  const end=await read();
  assert.equal(end.term.clubRoster[0].id,player);
  assert.equal(end.term.members[0].name,label);
  assert.equal(end.term.unified.players.find(p=>p.id===player).name,label);
  assert.equal(end.term.unified.matches[0].rounds.length,2);
  assert.deepEqual(end.term.unified.matches[1].rounds,['B2','A2']);
});

test('member references reject stale or invented identities, teacher aliases and conflicting commits atomically',async t=>{
  const {write,open,draw,editor,viewer,ids,sql,env,read}=await room(t);
  const prior=dataOf(sql);
  for(const value of ['m-26','m--1','m-000','m-27','m-1',null,{id:'m-4'},directory[9].name]){
    await write({...open,players:[value,...ids.slice(1,4)]},editor,400);
  }
  await write({...draw,gd:ids.slice(0,12),tx:[...ids.slice(12,15),ids[26]]},editor,400);
  await write({...draw,flex:[ids[0]],txSeats:7},editor,400);
  await write({...draw,flex:[ids[26]],txSeats:7},editor,400);
  await write({...draw,tx:ids.slice(12,21)},editor,400);
  await write(open,viewer,403);
  await write({op:'uPlayers',rev:open.rev,names:[directory.at(-1).name]},undefined,400);
  env.DB.failAt=2;
  await write(open,editor,503);
  delete env.DB.failAt;
  assert.deepEqual(dataOf(sql),prior);
  raceCommits(env);
  const replies=await Promise.all([write(open,editor,0),write({...open,number:2},editor,0)]);
  assert.deepEqual(replies.map(x=>x.status).sort(),[200,409]);
  const latest=await read(),current=dataOf(sql);
  assert.equal(latest.term.unified.players.length,4);
  assert.equal(latest.term.unified.matches.length,1);
  await write({...open,rev:latest.rev,number:3},editor,400);
  const mixed=[latest.term.unified.players[0].id,...ids.slice(4,7)];
  await write({...open,players:mixed,rev:latest.rev,number:3},editor,409);
  assert.deepEqual(dataOf(sql),current);
});

test('anonymous projections retain both rankings and table results without any private nested fields',async t=>{
  const {call,owner,term,write,read,sql,state,open,ids}=await room(t);
  const outsider='隐私乙13000123456';
  const teams=[{name:'隐藏队名示例',p1:'合成甲０１',p2:directory[1].name},
    {name:'隐藏校班11A',p1:directory[2].name,p2:outsider}];
  const semester='2026 年秋季';
  await write({op:'renameTerm',before:state.term.name,name:semester});
  const pair=(await write({op:'teams',teams})).term.teams;
  const day=state.today,roster=pair.map(x=>x.id);
  await write({op:'plan',roster,day});
  const desk=(await write({op:'open',number:1,a:roster[0],b:roster[1],day})).term.desks[0];
  const recorded=await write({op:'add',desk:desk.id,version:0,result:'A4',signer:'私有记分甲'});
  const edited=await write({op:'edit',desk:desk.id,game:recorded.term.desks[0].games[0].id,
    version:1,result:'B3',signer:'私有更正乙'});
  let result=edited;
  for(const [i,game] of ['gd','tx'].entries()){
    result=await write({...open,number:i+1,game,players:ids.slice(i*4,i*4+4),rev:result.rev});
    async function update(op,extra){
      const m=result.term.unified.matches.at(-1);
      result=await write({op,match:m.id,version:m.version,by:'私有记分员',...extra});
    }
    const segment=chips=>({chips,hands:6,missed:1,wait:3,duration:670});
    const scores=i?[segment([900,400,300,0]),segment([300,500,400,400])]:['A2','A3','B2','B4'];
    for(const round of scores)await update('uRound',{round});
    await update('uConfirm',{by:'私有复核员'});
    if(i)await update('uPenalty',{reason:'私有处分原因',reviewer:'私有见证人',penalties:[idsFor(result)[0]]});
  }
  function idsFor(result){return result.term.unified.matches.at(-1).players;}
  const approved=await write({op:'uReview',by:'私有公示人',rev:result.rev});
  const raw=JSON.parse(sql.prepare('SELECT payload FROM sgs_terms WHERE id=?').get(term).payload);
  const u=raw.unified;
  for(const obj of [raw,...raw.teams,raw.members[0],...raw.desks,raw.desks[0].games[0],
    raw.desks[0].games[0].latestChange,raw.calendar,raw.calendar.rounds[0],u,...u.players,
    ...u.matches,...u.matches[1].rounds,u.season[0]]){
    obj.token='PRIVATE_MARKER';
    obj.unknown={className:'班级原文',student:'学号原文'};
  }
  raw.teams[1].name='SGS-OWNER-PRIVATE_MARKER';
  raw.desks[0].games[0].source='PRIVATE_MARKER';
  raw._bin=[{name:'回收站私名',kind:'team'}];
  raw._order={team:['回收站顺序']};
  raw.clubRoster=[{name:'私有伪造名册'}];
  sql.prepare('UPDATE sgs_terms SET payload=? WHERE id=?').run(JSON.stringify(raw),term);
  const catalog=JSON.parse(sql.prepare('SELECT catalog FROM sgs_club').get().catalog);
  catalog.terms[0].name=semester;
  catalog.terms[0].private='PRIVATE_MARKER';
  catalog.archived.push({term:'ffffffffffffffff',name:'回收站旧学期'});
  sql.prepare('UPDATE sgs_club SET catalog=?').run(JSON.stringify(catalog));
  const prior=dataOf(sql);
  const page=await call('public?term='+term),text=JSON.stringify(page);
  assert.doesNotMatch(text,/私有|合成甲|合成私|隐私乙|隐藏|班级原文|学号原文|PRIVATE_MARKER|SGS-OWNER|回收站|_bin|_order|latestChange|unknown|token/);
  assert.equal(page.term.name,semester);
  assert.equal(page.terms[0].name,semester);
  assert.deepEqual(page.bin,[]);
  assert.equal(page.term.teams[0].p1,page.term.clubRoster[0].alias);
  assert.equal(page.term.unified.players[0].name,page.term.clubRoster[0].alias);
  assert.equal(page.standings[0].team.name,page.term.teams[1].name);
  assert.deepEqual(page.standings.map(x=>x.points),approved.standings.map(x=>x.points));
  assert.deepEqual(page.term.calendar,approved.term.calendar);
  assert.deepEqual(page.term.unified.season,[{op:'uReview',through:2,at:u.season[0].at}]);
  for(const m of page.term.unified.matches){
    assert.equal(m.signer,'');assert.equal(m.reviewer,'');assert.deepEqual(m.log,[]);
  }
  assert.deepEqual(page.term.unified.matches.map(m=>m.rounds),approved.term.unified.matches.map(m=>m.rounds));
  const points=value=>S.board(value).rows.map(p=>[p.id,p.score,p.n,p.pending,p.rank]);
  assert.deepEqual(points(page.term.unified),points(approved.term.unified));
  assert.deepEqual(dataOf(sql),prior);
  await call('public?term=ffffffffffffffff',undefined,undefined,404);
  for(const bad of ['新学期 合成甲02','高二班 13812345678','token=PRIVATE_MARKER','IBG015 张三']){
    catalog.terms[0].name=bad;
    sql.prepare('UPDATE sgs_club SET catalog=?').run(JSON.stringify(catalog));
    const visible=await call('public');
    assert.notEqual(visible.term.name,bad);
    assert.equal(visible.term.name,visible.terms[0].name);
  }
  raw.desks[0].games[0].time={secret:'PRIVATE_MARKER'};
  sql.prepare('UPDATE sgs_terms SET payload=? WHERE id=?').run(JSON.stringify(raw),term);
  const fail=await call('public',undefined,owner,503);
  assert.doesNotMatch(JSON.stringify(fail),/PRIVATE_MARKER/);
});

const namedMembers=directory.map((p,i)=>p.role==='player'?
  {name:i===0?'Test Member':'合成社员'+String.fromCharCode(65+i),role:'player'}:p);

test('owner can show registered players to everyone with no credentials or private fields, then revert live',async t=>{
  const {call,write,read,state,open,editor,viewer,term,sql}=await room(t);
  const roster=await write({op:'members',rev:state.rev,members:namedMembers});
  const settings={op:'rosterVisibility',rev:roster.rev,publicPlayerNames:true,req:req()};
  const prior=dataOf(sql);
  assert.equal(roster.publicPlayerNames,false);
  assert.equal(roster.rosterVisibilityVersion,1);
  for(const code of [editor,viewer])await write(settings,code,403);
  for(const v of [0,'false',null,{},undefined])await write({...settings,publicPlayerNames:v},undefined,400);
  await write({...settings,rev:roster.rev-1},undefined,409);
  await call('write',{...settings,term},undefined,401);
  await call('public?publicPlayerNames=true',undefined,undefined,400);
  assert.deepEqual(dataOf(sql),prior);
  const enabled=await write(settings);
  assert.equal(enabled.publicPlayerNames,true);
  assert.equal(enabled.rev,roster.rev+1);
  assert.deepEqual(enabled.term.members,roster.term.members);
  assert.deepEqual((await write(settings)).term,enabled.term);
  const page=await call('public?term='+term+'&after='+roster.rev);
  for(const result of [page,await read(editor),await read(viewer)]){
    assert.equal(result.publicPlayerNames,true);
    assert.deepEqual(result.term.clubRoster.slice(0,26).map(p=>p.name),namedMembers.slice(0,26).map(p=>p.name));
    assert.ok(result.term.clubRoster.slice(0,26).every(p=>!p.alias));
    assert.ok(!result.term.members);
    assert.doesNotMatch(JSON.stringify(result),/合成私有导师/);
  }
  assert.equal(page.role,'viewer');
  assert.deepEqual(page.term.teams,[]);
  const joined=await write({...open,rev:enabled.rev},editor);
  const pairs=await write({op:'teams',teams:[{name:'私有队名',p1:'test   member',p2:'私有补位'}]});
  const changed=await write({op:'uRename',player:joined.term.clubRoster[1].id,rev:pairs.rev,syncMember:true,name:'合成更正'});
  const current=await call('public');
  assert.equal(current.term.teams[0].p1,'Test Member');
  assert.equal(current.term.clubRoster[1].name,'合成更正');
  assert.deepEqual(current.term.unified.players,changed.term.unified.players);
  assert.doesNotMatch(JSON.stringify(current),/私有|合成社员B|排桌员/);
  const hidden=await write({...settings,rev:changed.rev,req:req(),publicPlayerNames:false});
  const back=await call('public?after='+current.rev);
  assert.equal(back.publicPlayerNames,false);
  assert.doesNotMatch(JSON.stringify(back),/Test Member|合成社员|合成更正|私有/);
  assert.deepEqual(hidden.term.unified,changed.term.unified);
  assert.equal((await read(editor)).term.clubRoster[1].name,'合成更正');
  assert.equal((await write(settings)).publicPlayerNames,false);
  assert.equal((await call('public')).rev,hidden.rev);
});

test('the name setting stays with the approved roster and is not imported from a backup',async t=>{
  const {write,call,owner,term,state}=await room(t);
  const members=await write({op:'members',rev:state.rev,members:namedMembers});
  const shown=await write({op:'rosterVisibility',rev:members.rev,publicPlayerNames:true});
  const snap=await call('snapshot?term='+term,undefined,owner);
  assert.doesNotMatch(JSON.stringify(snap),/publicPlayerNames|rosterVisibility/);
  const imported=await call('snapshot',{snapshot:snap,name:'恢复副本',req:req(),rev:shown.rev},owner);
  assert.equal(imported.publicPlayerNames,false);
  assert.doesNotMatch(JSON.stringify(await call('public?term='+imported.term.id)),/合成社员|Test Member/);
  assert.equal((await call('public?term='+term)).publicPlayerNames,true);
  await write({op:'newTerm',name:'过期副本',copy:true,first:5,rev:members.rev},undefined,409);
  const next=await write({op:'newTerm',name:'下一季',copy:true,first:5,rev:imported.rev});
  assert.equal(next.publicPlayerNames,true);
  assert.deepEqual(next.term.members,namedMembers);
  const restart=await write({op:'restartTerm',term:next.term.id,rev:next.rev});
  assert.equal(restart.publicPlayerNames,true);
  const empty=await write({op:'newTerm',name:'空白',copy:false,first:5});
  assert.equal(empty.publicPlayerNames,false);
});

test('public names never publish extra student details or independently registered private players',async t=>{
  const {call,write,state,term,sql}=await room(t);
  const flag={op:'rosterVisibility',publicPlayerNames:true};
  await write({...flag,rev:state.rev},undefined,400);
  const approved=await write({op:'members',rev:state.rev,members:namedMembers});
  const shown=await write({...flag,rev:approved.rev});
  for(const name of ['学号123456','班级高三','TestＸ１２３','电话 13000000000','ABC@example.com']){
    await write({op:'members',rev:shown.rev,members:namedMembers.with(0,{role:'player',name})},undefined,400);
  }
  await write({op:'uPlayers',rev:shown.rev,names:['名册外的备注']});
  const raw=JSON.parse(sql.prepare('SELECT payload FROM sgs_terms WHERE id=?').get(term).payload);
  raw.members[1].name='误填学号123456';
  raw.members[2].school='内部班级';
  raw.unified.players.push({id:'c1ab111100000000',name:'曾经登记的私有姓名'});
  sql.prepare('UPDATE sgs_terms SET payload=? WHERE id=?').run(JSON.stringify(raw),term);
  const visible=await call('public');
  assert.equal(visible.term.clubRoster[0].name,'Test Member');
  assert.doesNotMatch(JSON.stringify(visible),/合成私有导师|误填|123456|名册外|内部班级|私有姓名/);
});

test('public semester selection never changes the live selection or reveals an archived term',async t=>{
  const {term,call,state,write,sql}=await room(t);
  const next=await write({op:'newTerm',name:'2027 年春季',first:4,copy:true});
  const copy=next.term.id;
  assert.equal((await call('public')).term.id,copy);
  const prior=dataOf(sql);
  const other=await call('public?term='+term+'&after='+state.rev);
  assert.equal(other.term.id,term);
  assert.equal(other.selected,copy);
  assert.equal(other.terms.length,2);
  assert.deepEqual(dataOf(sql),prior);
  await write({op:'archiveTerm',rev:next.rev});
  const visible=await call('public');
  assert.equal(visible.terms.length,1);
  assert.ok(!JSON.stringify(visible).includes(term));
  await call('public?term='+term+'&after='+visible.rev,undefined,undefined,404);
});

test('the public board can show the last six permitted steps of a full 200-entry desk log',async t=>{
  const {call,write,sql,term,open,owner}=await room(t);
  const state=await write(open);
  const advance=runInNewContext(source('联机引擎/engine.mjs').replace(/^export /gm,'')+'\nunifiedAdvance;',
    {TextEncoder,crypto:globalThis.crypto});
  const stored=JSON.parse(sql.prepare('SELECT payload FROM sgs_terms WHERE id=?').get(term).payload);
  let match=stored.unified.matches[0];
  for(let i=1;i<200;i++)advance(match,{op:i%2?'uHold':'uResume',version:i,by:'示例甲',reason:'核查'},match.started);
  assert.equal(match.version,200);
  assert.equal(match.status,'hold');
  sql.prepare('UPDATE sgs_terms SET payload=? WHERE id=?').run(JSON.stringify(stored),term);
  assert.equal((await call('public')).term.unified.matches[0].version,200);
  for(const extra of [{op:'uResume',reason:'复核'},...['A2','B2','A3','B4'].map(round=>({op:'uRound',round})),
    {op:'uConfirm',by:'示例乙'}]){
    const saved=await write({match:match.id,version:match.version,by:'示例甲',...extra});
    match=saved.term.unified.matches[0];
    const visible=(await call('public')).term.unified.matches[0];
    assert.equal(visible.version,match.version);
    assert.equal(visible.status,match.status);
    assert.deepEqual(visible.log,[]);
  }
  assert.equal(match.version,206);
  assert.equal((await call('snapshot?term='+term,undefined,owner)).term.unified.matches[0].version,206);
  assert.equal(state.term.id,term);
});

test('duplicate short display codes are disambiguated in a stable order without storing labels',async()=>{
  // A stub, rather than real keys, makes the collision branch deterministic.
  const crypto={subtle:{importKey:async()=>({}),sign:async()=>new Uint8Array(32).buffer}};
  const directoryView=runInNewContext(source('联机引擎/engine.mjs').replace(/^export /gm,'')+'\nclubDirectory;',
    {TextEncoder,crypto});
  const env={SGS_OWNER_HASH:'0'.repeat(64)};
  const t={teams:[],members:directory.slice(0,3)};
  const first=await directoryView(t,'owner',env);
  const second=await directoryView({...t,members:t.members.toReversed()},'public',env);
  const codes=first.clubRoster.map(x=>x.alias);
  assert.equal(new Set(codes).size,3);
  assert.deepEqual([...second.clubRoster.map(x=>x.alias)].reverse(),[...codes]);
  assert.equal(codes[0].length,8);
  assert.ok(codes[1].length>codes[0].length);
  assert.ok(codes[2].length>codes[1].length);
});
