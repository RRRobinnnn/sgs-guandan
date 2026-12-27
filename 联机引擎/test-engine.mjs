import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {league,role} from './engine.mjs';
import {isolated,migrations} from './test-db.mjs';

const day='2027-01-08';
const req=()=>randomBytes(12).toString('hex');
const roster=n=>Array.from({length:n},(_,i)=>({name:'队伍'+(i+1),p1:'甲'+i,p2:'乙'+i}));
const request=(code,path,body)=>new Request('https://offline.invalid/api/'+path,{
  headers:{'Content-Type':'application/json',...(code?{authorization:'Bearer '+code}:{})},
  method:body===undefined?'GET':'POST', body:body===undefined?undefined:JSON.stringify(body)
});

// Finish all initial reads before allowing the first write. Fast local SQLite otherwise
// sometimes processes the whole first request before another Web Crypto digest completes.
function synchronize(db,count) {
  let release;
  const waiting=new Promise(resolve=>{release=resolve;});
  db.before=async()=>{
    if(--count===0){delete db.before;release();}
    await waiting;
  };
}
function session(t) {
  const {owner,env,sql}=isolated();
  t.after(()=>sql.close());
  const get=async(code,path,body,status=200)=>{
    const response=await league(request(code,path,body),env);
    const data=await response.json();
    assert.equal(response.status,status,path+' '+(body?.op||'')+' '+(data.error||''));
    assert.match(response.headers.get('cache-control'),/no-store/);
    if(status>=400) {
      assert.deepEqual(Object.keys(data),['error']);
      assert.ok(/[\u3400-\u9fff]/u.test(data.error));
    }
    return data;
  };
  const read=(code=owner,params='',status)=>get(code,'read'+params,undefined,status);
  const write=(id,b,status=200,code=owner)=>get(code,'write',{req:req(),term:id,...b},status);
  const invite=(role,op='issue',status=200)=>get(owner,'invites',{op,role},status);
  async function setup(n=4) {
    const id=(await read()).term.id;
    const state=await write(id,{op:'teams',teams:roster(n)});
    const ids=state.term.teams.map(t=>t.id);
    const opened=await write(id,{op:'open',a:ids[0],b:ids[1],number:1,day});
    return {id,ids,m:opened.term.desks[0],opened};
  }
  return {owner,env,sql,get,read,write,invite,setup};
}

test('schema-only migration, simultaneous first visits, authorization and rev polling',async t=>{
  const {sql,owner,env,get,read}=session(t);
  assert.equal(migrations.length,4);
  assert.ok(migrations.every(s=>/^CREATE TABLE/i.test(s)&&!/\bINSERT|DELETE|UPDATE\b/i.test(s)));
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sgs_club').get().n,0);
  assert.equal(await role(request(null,'read'),env),null);
  await read('', '',401);
  await read('bogus', '',401);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sgs_terms').get().n,0);
  synchronize(env.DB,12);
  const replies=await Promise.all(Array.from({length:12},()=>read()));
  assert.ok(replies.every(r=>r.rev===1 && r.role==='owner' && r.term.id===replies[0].term.id));
  const r=replies[0];
  assert.equal(r.term.first,5);assert.equal(r.term.demo,false);
  assert.deepEqual([r.term.teams,r.term.desks,r.bin,r.standings],[[],[],[],[]]);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sgs_terms').get().n,1);
  for(const statement of migrations) sql.exec(statement);
  assert.deepEqual(await read(owner,'?after=1'),{unchanged:true,role:'owner',rev:1,today:r.today,selected:r.term.id,lan:''});
  await get(owner,'read',{},405);await get(owner,'does-not-exist',undefined,404);
  await read(owner,'?term=incorrect',400);await read(owner,'?after=notANumber',400);
});

test('invite lifecycle, one-time plaintext, editor/reader scope and immediate revocation',async t=>{
  const {invite,read,env,get,owner,sql,write}=session(t);
  const blank=await get(owner,'invites');
  assert.equal(blank.editor.active,false);assert.equal(blank.viewer.active,false);
  await invite('owner','issue',400);
  const [{code:editor},{code:viewer}]=await Promise.all([invite('editor'),invite('viewer')]);
  await invite('editor','issue',409);
  for(const [code,scope] of [[owner,'owner'],[editor,'editor'],[viewer,'viewer']]) {
    assert.equal(await role(request(code,'read'),env),scope);
    assert.equal((await read(code)).role,scope);
    const status=JSON.stringify(await get(owner,'invites'));
    assert.ok(!status.includes(code)&&!status.includes('digest'));
    assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM sgs_invites').all()).includes(code));
  }
  const id=(await read()).term.id;
  await get(editor,'invites',{role:'viewer',op:'revoke'},403);
  await get(viewer,'invites',undefined,403);
  await write(id,{op:'teams',teams:roster(2)},403,viewer);
  await write(id,{op:'teams',teams:roster(2)},200,editor);
  for(const op of ['rule','rename','newTerm','archiveTerm','replacePair','restoreItem','move','plan','select','reopen'])
    await write(id,{op},403,editor);
  const {code:fresh}=await invite('editor','rotate');
  assert.ok(fresh!==editor);
  assert.equal(await role(request(editor,'read'),env),null);await read(editor,'',401);
  await read(fresh);
  assert.deepEqual(await invite('viewer','revoke'),{role:'viewer',active:false});
  await read(viewer,'',401);await invite('viewer','rotate',409);
  assert.equal((await read((await invite('viewer')).code)).role,'viewer');
  const oldRev=(await read()).rev;
  env.DB.before=async()=>{delete env.DB.before;await invite('editor','revoke');};
  await write(id,{op:'teams',teams:[{p1:'福',p2:'喜'}]},401,fresh);
  assert.equal((await read()).rev,oldRev);
});

test('same-table exactly once, stale edits, closed desk ownership and target day',async t=>{
  const {setup,write,read,invite,env}=session(t);
  const {id,m}=await setup(), editor=(await invite('editor')).code;
  const score={op:'add',req:req(),version:0,desk:m.id,result:'A2',targetDay:day};
  synchronize(env.DB,8);
  const replies=await Promise.all(Array.from({length:8},()=>write(id,score,200,editor)));
  assert.ok(replies.every(r=>r.term.desks[0].games.length===1));
  assert.deepEqual(replies[0].standings.map(x=>x.points),[8,3]);
  await write(id,{...score,result:'B2'},409,editor);
  await write(id,score,409);
  await write(id,{...score,req:req(),version:1,targetDay:'2020-01-01'},409,editor);
  const game=replies[0].term.desks[0].games[0].id;
  await write(id,{op:'edit',desk:m.id,version:0,game,result:'B3'},409);
  let state=await write(id,{op:'edit',desk:m.id,version:1,game,result:'B3'},200,editor);
  assert.deepEqual(state.standings.map(r=>r.points),[7,4]);
  state=await write(id,{op:'void',desk:m.id,version:2,game},200,editor);
  assert.deepEqual(state.standings,[]);assert.ok(state.ruleLocked);
  await write(id,{op:'rule',first:4},409);
  state=await write(id,{op:'restore',desk:m.id,version:3,game},200,editor);
  assert.ok(state.term.desks[0].games[0].changed);
  await write(id,{op:'close',desk:m.id,version:4},200,editor);
  await write(id,{op:'void',desk:m.id,version:5,game},403,editor);
  await write(id,{op:'edit',desk:m.id,version:5,game,result:'A4'});
  await write(id,{op:'reopen',desk:m.id,version:6});
  await write(id,{...score,version:0},200,editor);
  const final=(await read()).term.desks[0];
  assert.equal(final.version,7);
  assert.deepEqual(final.games.map(x=>x.result),['A4']);
});

test('12 concurrent tables, different results racing on the same version, rollback at last SQL statement',async t=>{
  const {setup,env,read,sql,write,owner}=session(t);
  const {id,ids,opened}=await setup(24);
  const pairs=Array.from({length:11},(_,i)=>ids.slice(2*i+2,2*i+4));
  const all=await write(id,{op:'quickPair',pairs,day,rev:opened.rev});
  const played=all.term.desks.map(d=>({op:'add',desk:d.id,version:0,result:'B4'}));
  synchronize(env.DB,12);
  await Promise.all(played.map(b=>write(id,b)));
  const s=await read();
  assert.ok(s.term.desks.every(d=>d.games.length===1 && d.version===1));
  assert.equal(s.standings.reduce((v,r)=>v+r.points,0),12*11);
  assert.deepEqual(s.standings.map(r=>r.rank),[...Array(12).fill(1),...Array(12).fill(13)]);
  synchronize(env.DB,2);
  const race=await Promise.all(['A2','B2'].map(result=>league(request(owner,'write',
    {...played[0],term:id,req:req(),result,version:1}),env)));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const before=await read(), retry={...played[0],req:req(),version:2};
  env.DB.failAt=2;
  await write(id,retry,503);
  delete env.DB.failAt;
  assert.deepEqual(await read(),before);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sgs_receipts WHERE req=?').get(retry.req).n,0);
  await write(id,retry);await write(id,retry);
  assert.equal((await read()).term.desks[0].games.length,3);
});

test('all point schemes, both seats and all partner placements, batch prefix, standings',async t=>{
  const {write,read}=session(t);
  let id=(await read()).term.id;
  for(const first of [4,5,6]) {
    const fresh=await write(id,{op:'newTerm',name:'学期'+first,first});
    id=fresh.term.id;
    const [a,b]=(await write(id,{op:'teams',teams:roster(2)})).term.teams.map(t=>t.id);
    const m=(await write(id,{op:'open',day,number:1,a,b})).term.desks[0];
    const results=['A2','A3','A4','B2','B3','B4'];
    const s=await write(id,{op:'batch',desk:m.id,version:0,results});
    assert.deepEqual(s.standings.map(r=>[r.rank,r.points,r.wins,r.draws,r.losses,r.firsts,r.n,r.days]),
      Array(2).fill(first===4?[1,30,2,2,2,3,6,1]:[1,first===5?33:36,3,0,3,3,6,1]));
    await write(id,{op:'batch',desk:m.id,version:1,results:['A4']},409);
    await write(id,{op:'batch',desk:m.id,version:1,results:[...results,'A2','bad']},400);
    assert.equal((await read()).term.desks[0].games.length,6);
    const extra=await write(id,{op:'batch',desk:m.id,version:1,results:[...results,'A2']});
    assert.equal(extra.standings[0].points,s.standings[0].points+first+3);
  }
  assert.equal((await read()).terms.length,4);
});

test('fixed partners, stale roster protection, real replacement, valid dates and seats',async t=>{
  const {write,read,setup}=session(t);
  const {id,ids,m,opened}=await setup(), target=opened.term.teams[0];
  for(const invalid of [{name:'其他',p1:'甲０',p2:'丙'}, {name:'队 伍１',p1:'丙',p2:'丁'},
    {p1:'Test',p2:'test'}, {p1:'\u200b',p2:'丁'}, {p1:'丙',p2:' '}])
    await write(id,{op:'teams',teams:[invalid]},400);
  const another={op:'open',day,number:2,a:ids[2],b:ids[3]};
  await write(id,{...another,day:'2026-02-29'},400);
  await write(id,{...another,number:1},409);
  await write(id,{...another,a:ids[0]},409);
  await write(id,{...another,a:ids[3]},400);
  await write(id,{...another,number:'50'},400);
  await write(id,{op:'retire',team:target.id,before:target},400);
  const replaced={op:'replacePair',team:target.id,linked:[[m.id,0]],before:target,values:{p1:target.p1,p2:'新搭档'}};
  await write(id,replaced,409);
  await write(id,{op:'add',desk:m.id,version:0,result:'A2'});
  await write(id,{...replaced,close:true},409);
  const s=await write(id,{...replaced,linked:[[m.id,1]],close:true});
  assert.ok(s.term.teams[0].retired && s.term.desks[0].closed);
  assert.equal(s.term.teams.length,5);assert.equal(s.standings[0].team.id,target.id);
  assert.equal(s.standings[0].points,8);
  await write(id,{op:'rename',team:target.id,before:target,values:{p1:'甲',p2:'乙'}},409);
  await write(id,{op:'reopen',version:2,desk:m.id},400);
  const m2=(await write(id,another)).term.desks[1];
  await write(id,{op:'move',desk:m.id,version:2,a:ids[2],b:ids[3],number:m2.number,day});
  const history=await read();
  assert.equal(history.standings[0].team.id,ids[2]);
  assert.equal(history.standings[0].points,8);
  await write(id,{op:'reopen',desk:m.id,version:3},409);
});

test('desk archive locks the rule and hides records until a checked restoration',async t=>{
  const {write,read,setup,invite}=session(t);
  const {id,ids,m,opened}=await setup();
  const {code:viewer}=await invite('viewer');
  const scored=await write(id,{op:'add',desk:m.id,version:0,result:'A3'});
  const remove={op:'archiveDesk',desk:m.id,version:1};
  await write(id,{...remove,rev:opened.rev},409);
  const s=await write(id,{...remove,rev:scored.rev});
  assert.ok(s.ruleLocked);
  assert.deepEqual(s.standings,[]);
  assert.deepEqual(s.term.desks,[]);
  assert.equal(s.bin[0].games,1);
  assert.equal(s.bin[0].kind,'desk');
  const hidden=await read(viewer);
  assert.deepEqual(hidden.bin,[]);
  assert.ok(!JSON.stringify(hidden).includes(m.id));
  await write(id,{op:'rule',first:6},409);
  await write(id,{op:'archiveTeam',rev:s.rev,team:ids[0],before:s.term.teams[0]},400);
  const next=await write(id,{op:'open',day,a:ids[2],b:ids[3],number:1});
  const restore={op:'restoreItem',item:s.bin[0].id};
  await write(id,{...restore,rev:s.rev},409);
  const back=await write(id,{...restore,rev:next.rev});
  assert.deepEqual(back.bin,[]);
  assert.deepEqual(back.standings,scored.standings);
  assert.equal(back.term.desks[0].id,m.id);
  assert.ok(back.term.desks[0].closed);
  await write(id,{op:'reopen',desk:m.id,version:back.term.desks[0].version},409);
});

test('semester reset, lost receipt, restore, copy, select, rename and archive',async t=>{
  const {write,read,setup,owner}=session(t);
  const {id,m,opened}=await setup();
  const add={op:'add',desk:m.id,version:0,result:'A3',req:req()};
  const scored=await write(id,add);
  const reset={op:'restartTerm',rev:scored.rev,req:req()};
  const blank=await write(id,reset);
  assert.deepEqual(await write(id,reset),blank);
  assert.notEqual(blank.selected,id);
  assert.equal(blank.term.teams.length,opened.term.teams.length);
  assert.notEqual(blank.term.teams[0].id,opened.term.teams[0].id);
  assert.deepEqual(blank.term.desks,[]);
  assert.equal(blank.bin[0].kind,'term');
  await read(owner,'?term='+id,404);
  await write(id,add,409);
  const restore={op:'restoreItem',item:blank.bin[0].id,rev:blank.rev};
  await write(blank.term.id,restore,400);
  let state=await write(blank.term.id,{...restore,name:'往届'});
  assert.equal(state.selected,id);
  assert.ok(state.term.desks[0].closed);
  assert.deepEqual(state.standings,scored.standings);
  assert.deepEqual((await write(id,add)).standings,scored.standings);
  state=await write(id,{op:'newTerm',name:'下学期',first:4,copy:true});
  assert.equal(state.term.teams.length,4);
  assert.deepEqual(state.standings,[]);
  const copied=state.term.id;
  assert.equal((await read(owner,'?term='+id)).selected,copied);
  assert.equal((await write(id,{op:'select'})).selected,id);
  await write(id,{op:'renameTerm',before:'往届',name:'下 学 期'},400);
  state=await write(id,{op:'renameTerm',before:'往届',name:'秋季'});
  assert.equal(state.terms.find(x=>x.id===id).name,'秋季');
  state=await write(id,{op:'archiveTerm',rev:state.rev});
  assert.equal(state.term.id,copied);
  assert.equal(state.selected,copied);
  assert.equal(state.terms.length,2);
  await read(owner,'?term='+id,404);
});

test('quick pairing tolerates unrelated scores but rejects stale attendance and duplicate seats',async t=>{
  const {write,setup,read,invite}=session(t);
  const {id,m,ids,opened}=await setup(7);
  const {code:editor}=await invite('editor');
  const auto={op:'quickPair',day,attending:opened.term.teams.slice(2),pairs:[ids.slice(2,4),ids.slice(4,6)]};
  const newer=await write(id,{op:'add',desk:m.id,version:0,result:'A2'});
  await write(id,{...auto,pairs:[ids.slice(2,4),ids.slice(3,5)]},409,editor);
  const stale=structuredClone(auto);
  stale.attending[0].p1='改名';
  await write(id,stale,409,editor);
  assert.deepEqual(await read(),newer);
  const ok=await write(id,auto,200,editor);
  assert.deepEqual(ok.term.desks.map(m=>m.number),[1,2,3]);
  await write(id,auto,409,editor);
});

test('odd field has one bye per team, no repeat opponents, and atomic round opening',async t=>{
  const {write,read,invite}=session(t);
  const id=(await read()).term.id;
  const teams=(await write(id,{op:'teams',teams:roster(7)})).term.teams;
  const ids=teams.map(x=>x.id);
  await write(id,{op:'plan',roster:ids.slice(1),day},409);
  const r=await write(id,{op:'plan',roster:ids,day});
  const c=r.term.calendar;
  assert.equal(c.rounds.length,7);
  assert.deepEqual(c.rounds.map(x=>x.bye).sort(),[...ids].sort());
  assert.equal(new Set(c.rounds.flatMap(r=>r.pairs.map(p=>[...p].sort().join('-')))).size,21);
  assert.deepEqual(c.rounds[0].pairs,[ids.slice(0,2),ids.slice(2,4),ids.slice(4,6)]);
  assert.equal(c.rounds[1].day,'2027-01-15');
  await write(id,{op:'plan',roster:ids,day},409);
  const round={op:'round',day,pairs:[0,1,2],calendar:c.id,round:0};
  await write(id,{...round,pairs:[0,0]},409);
  assert.equal((await read()).term.desks.length,0);
  const opened=await write(id,round,200,(await invite('editor')).code);
  assert.equal(opened.term.desks.length,3);
  await write(id,{...round,day:'2027-01-09'},409);
});

test('200 teams can be scheduled, removed in sequence and restored without duplicating the entire draw',async t=>{
  const {write,read,sql}=session(t);
  const id=(await read()).term.id;
  await write(id,{op:'teams',teams:roster(100)});
  const teams=(await write(id,{op:'teams',teams:roster(200).slice(100)})).term.teams;
  const ids=teams.map(x=>x.id);
  const original=await write(id,{op:'plan',roster:ids,day});
  assert.equal(original.term.calendar.rounds.length,199);
  assert.ok(original.term.calendar.rounds.every(x=>x.pairs.length===100 && x.bye===null));
  let s=original;
  const undo=[];
  for(const team of teams.slice(0,3)){
    s=await write(id,{op:'archiveTeam',rev:s.rev,team:team.id,before:team});
    undo.push(s.bin[0].id);
  }
  assert.ok(sql.prepare('SELECT length(CAST(payload AS BLOB)) AS n FROM sgs_terms').get().n<1000000);
  for(const item of undo.reverse())s=await write(id,{op:'restoreItem',rev:s.rev,item});
  assert.deepEqual(s.term,original.term);
});

test('bounded request body, invalid encoding, fail-closed roles and editor throttle',async t=>{
  const {write,read,owner,env,invite,sql}=session(t);
  const {code}=await invite('editor');
  const id=(await read()).term.id;
  assert.equal(await role(request(code,'read'),{...env,DB:null}),null);
  assert.equal(await role(request(owner,'read'),{...env,SGS_OWNER_HASH:''}),null);
  for(const [value,type,status] of [['x','text/plain',415],['{','application/json',400],
      [new Uint8Array([255]),'application/json',400],[' '.repeat(131073),'application/json',413]]){
    const r=await league(new Request('https://offline.invalid/api/write',{method:'POST',body:value,
      headers:{'content-type':type,authorization:'Bearer '+owner}}),env);
    assert.equal(r.status,status);
  }
  await write(id,{op:'teams',teams:roster(101)},400);
  await write(id,{op:'teams',teams:roster(1),req:'bad'},400);
  sql.prepare('UPDATE sgs_club SET editor_count=360,editor_minute=?').run(Math.floor(Date.now()/60000));
  await write(id,{op:'teams',teams:roster(1)},429,code);
  assert.equal((await read()).rev,1);
  assert.equal((await write(id,{op:'teams',teams:roster(1)})).rev,2);
});
