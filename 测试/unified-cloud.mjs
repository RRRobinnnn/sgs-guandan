// Isolated D1 adapter and real Worker dispatch; never calls the public league.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {isolated} from '../联机引擎/test-db.mjs';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const bundle=[source('联机引擎/engine.mjs'),source('云服务/snapshot.mjs'),
  'const files={};',source('云服务/worker.mjs')].join('\n');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(bundle).toString('base64'));
const req=()=>randomBytes(12).toString('hex');
const day='2028-02-29';
const aliases=Array.from({length:12},(_,i)=>'测试席'+(i+1));
const tx=chips=>({chips,hands:6,wait:2,missed:0});
const upper=tx([520,440,360,280]),lower=tx([460,420,380,340]);
const detail={by:'负责人',reason:'复核纸质记录'};
const both={...detail,reviewer:'监督员',penalties:[]};

async function session(t){
  const {env,sql,owner}=isolated();
  t.after(()=>sql.close());
  async function call(path,body,code=owner,status=200){
    const request=new Request('https://offline.invalid/api/'+path,{
      headers:{'X-SGS-Invite':code,'Content-Type':'application/json'},
      method:body===undefined?'GET':'POST',body:JSON.stringify(body)
    });
    const response=await worker.fetch(request,env),data=await response.json();
    if(status)assert.equal(response.status,status,[path,body?.op,data.error].join(' '));
    if(response.status!==200)assert.deepEqual(Object.keys(data),['error']);
    return status?data:{data,status:response.status};
  }
  const read=code=>call('read',undefined,code);
  const start=await read();
  const term=start.term.id;
  const write=(body,code,status)=>call('write',{term,req:req(),...body},code,status);
  const backup=()=>call('snapshot?term='+term);
  const restore=(snapshot,rev,status=200,extras={})=>
    call('snapshot',{snapshot,rev,name:'恢复副本',req:req(),...extras},owner,status);
  const invite=async role=>(await call('invites',{role,op:'issue'})).code;
  const editor=await invite('editor'),viewer=await invite('viewer');
  const saved=()=>sql.prepare('SELECT payload FROM sgs_terms WHERE id=?').get(term).payload;
  return {env,sql,call,read,start,term,write,backup,restore,owner,editor,viewer,saved};
}
async function setup(t){
  const s=await session(t);
  const current=await s.write({op:'uPlayers',rev:s.start.rev,names:aliases});
  const ids=current.term.unified.players.map(x=>x.id);
  const open={op:'uOpen',by:'记录员',day,number:1,game:'tx',official:true,players:ids.slice(0,4),
    minutes:35,slow:false,rev:current.rev};
  return {...s,ids,current,open};
}
const action=(m,op,extra={})=>({match:m.id,version:m.version,op,by:'记录员',...extra});
const last=s=>s.term.unified.matches.at(-1);
function synchronize(db,n){
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  db.before=async()=>{if(--n===0){delete db.before;release();}await gate;};
}

test('v1 data and private directory coexist with opt-in aliases, canonical names and immutable target',async t=>{
  const {start,write,read,editor,viewer,backup,saved}=await session(t);
  assert.equal(start.unifiedVersion,1);
  assert.ok(!Object.hasOwn(start.term,'unified'));
  const prior=await write({op:'members',rev:start.rev,members:[{name:'未公开老师',role:'teacher'}]});
  const legacy=await write({op:'teams',teams:[{p1:'原甲',p2:'原乙'},{p1:'原丙',p2:'原丁'}]});
  const desk=(await write({op:'open',day,number:1,a:legacy.term.teams[0].id,b:legacy.term.teams[1].id})).term.desks[0];
  const old=await write({op:'add',desk:desk.id,version:0,result:'B4'});
  const v1=await backup();
  assert.equal(v1.version,1);assert.ok(!v1.term.unified);
  const add={op:'uPlayers',names:aliases,rev:old.rev};
  for(const c of [editor,viewer])await write(add,c,403);
  const raw=saved();
  await write({...add,rev:prior.rev},undefined,409);
  for(const names of [null,[],[' Ｔest','t Est'],['#join=private'],['\u200b'],['甲'.repeat(17)],
    Array.from({length:101},(_,i)=>String(i))])await write({...add,names},undefined,400);
  assert.equal(saved(),raw);
  const listed=await write(add),player=listed.term.unified.players[0].id;
  const rename={op:'uRename',player,rev:listed.rev,name:'新昵称'};
  await write(rename,editor,403);
  await write({...rename,name:aliases[1]},undefined,400);
  const renamed=await write(rename);
  assert.deepEqual(renamed.term.unified.players[0],{id:player,name:'新昵称'});
  assert.deepEqual(renamed.term.desks,old.term.desks);
  assert.deepEqual(renamed.standings,old.standings);
  const publicRead=await read(viewer);
  assert.deepEqual(publicRead.term.unified.players,[]);
  for(const c of [editor,viewer])assert.ok(!JSON.stringify(await read(c)).includes('未公开老师'));
  assert.equal((await read(editor)).term.unified.players.length,12);
  const target={op:'uTarget',target:4,rev:renamed.rev};
  await write(target,editor,403);
  for(const n of [true,3,8.5,13])await write({...target,target:n},undefined,400);
  assert.equal((await write(target)).term.unified.target,4);
});

test('individual match admission, same-day limits and activity conflicts apply on status changes too',async t=>{
  const {open,write,ids,editor,viewer,read,saved}=await setup(t);
  const prior=saved();
  await write(open,viewer,403);
  for(const bad of [{day:'2027-02-29'},{minutes:32},{number:0},{number:100},{game:'invalid'},
    {official:1},{slow:null},{players:ids.slice(0,3)},{players:ids.slice(0,9)},{game:'gd',players:ids.slice(0,5)},
    {players:[ids[0],...ids.slice(0,3)]},{players:['missing',...ids.slice(0,3)]},{by:''}]){
    await write({...open,...bad},editor,400);
  }
  assert.equal(saved(),prior);
  const res=await write({...open,players:ids.slice(0,8)},editor),m=last(res);
  assert.deepEqual([...m.players].sort(),ids.slice(0,8).sort());
  assert.equal(m.version,1);
  assert.deepEqual(m.rounds,[]);
  const view=(await read(viewer)).term.unified;
  assert.equal(view.players.length,8);
  assert.deepEqual(view.matches[0].log,[]);
  await write({op:'uTarget',rev:res.rev,target:12},undefined,409);
  await write({...open,rev:res.rev,players:ids.slice(8)},editor,409);
  await write({...open,rev:res.rev,official:false,number:2},editor,409);
  await write({...open,rev:res.rev,number:2},editor,409);
  const a=last(await write(action(m,'uRound',{round:tx(Array(8).fill(400))}),editor));
  const b=last(await write(action(a,'uRound',{round:tx([3200,0,0,0,0,0,0,0])}),editor));
  const done=await write(action(b,'uConfirm',{by:'第二人'}),editor);
  await write({...open,rev:done.rev},editor,409);
  const practice=last(await write({...open,official:false,rev:done.rev},editor));
  assert.deepEqual(practice.players,open.players);
  await write(action(last(done),'uHold',detail),undefined,409);
  await write(action(practice,'uVoid',{...both,penalties:practice.players.slice(0,1)}),undefined,400);
  const cleared=await write(action(practice,'uVoid',both));
  await write({...open,rev:cleared.rev,day:'2028-03-01'},editor);
});

test('concurrent and repeated writes use the original receipt; different matches can progress independently',async t=>{
  const {env,sql,open,write,ids,editor,read,saved}=await setup(t);
  const initial={...open,req:req()};
  synchronize(env.DB,2);
  const [first,replay]=await Promise.all([write(initial,editor),write(initial,editor)]);
  assert.deepEqual(last(first),last(replay));
  assert.equal(first.term.unified.matches.length,1);
  await write({...initial,number:2},editor,409);
  const m=last(first);
  const m2=last(await write({...open,number:2,players:ids.slice(4,8),rev:first.rev},editor));
  const a=action(m,'uRound',{round:upper,req:req()});
  const b=action(m2,'uRound',{round:upper,req:req()});
  synchronize(env.DB,2);
  await Promise.all([write(a,editor),write(b,editor)]);
  const snapshot=await read();
  assert.deepEqual(snapshot.term.unified.matches.map(m=>m.rounds),[[upper],[upper]]);
  const replayed=await write(a,editor);
  assert.equal(replayed.rev,snapshot.rev);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sgs_receipts WHERE req=?').get(a.req).n,1);
  const next=action(snapshot.term.unified.matches[0],'uRound',{round:lower});
  synchronize(env.DB,2);
  const answers=await Promise.all([write(next,editor,0),write(next,editor,0)]);
  assert.deepEqual(answers.map(x=>x.status).sort(),[200,409]);
  const prior=saved();
  env.DB.failAt=2;
  await write(action(last(snapshot),'uRound',{round:lower}),editor,503);
  delete env.DB.failAt;
  assert.equal(saved(),prior);
});

test('check both segment totals, signatures, correction, suspension, void, penalty and restore',async t=>{
  const {open,write,read,viewer,editor,saved}=await setup(t);
  let m=last(await write(open));
  const prior=saved();
  for(const round of [null,[],{...upper,x:1},{...upper,hands:0},{...upper,hands:true},{...upper,missed:5},
    {...upper,wait:-1},tx([400,400,400,410]),tx([405,395,400,400]),tx([0,1600]),tx([-10,1610,0,0])])
    await write(action(m,'uRound',{round}),editor,400);
  assert.equal(saved(),prior);
  const update=async(op,extra,code)=>{m=last(await write(action(m,op,extra),code));};
  await update('uRound',{round:upper},editor);
  await update('uHold',detail,editor);
  await write(action(m,'uRound',{round:lower}),editor,409);
  for(const op of ['uResume','uCorrect','uVoid','uRestore','uPenalty'])await write(action(m,op,both),editor,403);
  await update('uResume',detail);
  await update('uRound',{round:lower,by:'Test'},editor);
  assert.equal(m.status,'submitted');
  await write(action(m,'uConfirm',{by:' Ｔ est'}),editor,400);
  await update('uConfirm',{by:'复核人'},editor);
  await write(action(m,'uHold',detail),editor,403);
  let publicState=(await read(viewer)).term.unified.matches[0];
  assert.equal(publicState.signer,'');assert.equal(publicState.reviewer,'');
  assert.deepEqual(publicState.rounds,[upper,lower]);
  await write(action(m,'uPenalty',{...both,reviewer:'负责人'}),undefined,400);
  await update('uPenalty',{...both,penalties:[m.players[1]]});
  assert.equal(m.signer,'Test');assert.equal(m.reviewer,'复核人');
  await update('uCorrect',{...detail,rounds:[upper,upper]});
  assert.deepEqual(m.log.at(-1).before.rounds,[upper,lower]);
  assert.equal(m.status,'submitted');assert.equal(m.reviewer,'');
  await write(action(m,'uConfirm',detail),undefined,400);
  await update('uConfirm',{by:'复核者'});
  await update('uHold',detail);
  await update('uResume',detail);
  assert.equal(m.status,'submitted');
  await update('uVoid',{...both,penalties:[m.players[0]]});
  await write({...open,rev:(await read()).rev},undefined,409);
  await update('uRestore',detail);
  assert.equal(m.status,'hold');assert.deepEqual(m.penalties,[m.players[1]]);
  await update('uCorrect',{...detail,rounds:[]});
  assert.equal(m.status,'open');assert.equal(m.rounds.length,0);
});

test('backup replays typed audit history without trusting standings, preserves IDs and rejects tampering atomically',async t=>{
  const {term,open,write,read,backup,restore,ids,saved}=await setup(t);
  let m=last(await write(open));
  for(const [op,extra] of [['uRound',{round:upper}],['uRound',{round:lower}],['uConfirm',{by:'记录乙'}],
    ['uPenalty',{...both,penalties:[ids[1]]}],['uHold',detail],['uResume',detail],
    ['uCorrect',{...detail,rounds:[lower,upper]}],['uVoid',both],['uRestore',detail],['uResume',detail],
    ['uConfirm',{by:'最终见证'}]])m=last(await write(action(m,op,extra)));
  m=last(await write({...open,rev:(await read()).rev,game:'gd',number:2,players:ids.slice(4,8)}));
  await write(action(m,'uRound',{round:'A1'}),undefined,400);
  for(const round of ['A2','B3','A4','B2'])m=last(await write(action(m,'uRound',{round})));
  assert.equal(m.status,'submitted');
  const current=await write(action(m,'uConfirm',{by:'乙'}));
  const snap=await backup(),prior=saved();
  assert.deepEqual(snap.term.unified,current.term.unified);
  for(const edit of [
    u=>u.players[0].name='bad\u200b',u=>u.players[0].name=u.players[1].name,
    u=>u.players[0].id=u.players[1].id,u=>u.matches[0].players[0]='ffffffffffffffff',
    u=>u.matches[0].score=88,u=>u.matches[0].log[2].op='uOpen',u=>u.matches[1].rounds[1]='XXX',
    u=>u.matches[0].rounds[0].chips[0]++,u=>u.matches[0].log[4].before.rounds[0].chips[0]++,
    u=>u.matches[0].log[4].reviewer=u.matches[0].log[4].by,u=>u.matches[0].log[1]=null,
    u=>u.matches[1].log[0].by='#admin=private',u=>u.matches[1].status='open',
    u=>u.matches[0].log[1].at='2029-02-29T04:11:40+08:00',u=>u.matches[0].version=1,
    u=>u.matches[1].players[0]=u.matches[0].players[0],u=>u.target=true,u=>u.matches[0].log[0].extra='bad'
  ]){
    const copy=structuredClone(snap);
    edit(copy.term.unified);
    await restore(copy,current.rev,400);
    assert.equal(saved(),prior);
  }
  const id=req(),copy=await restore(snap,current.rev,200,{req:id});
  assert.notEqual(copy.term.id,term);
  assert.deepEqual(copy.term.unified,snap.term.unified);
  assert.equal(copy.selected,term);
  assert.equal((await restore(snap,current.rev,200,{req:id})).term.id,copy.term.id);
  assert.equal(saved(),prior);
  const next=await write({op:'newTerm',first:6,name:'新赛季',copy:true});
  assert.deepEqual(next.term.unified,{...snap.term.unified,matches:[]});
  const restart=await write({op:'restartTerm',rev:next.rev});
  assert.deepEqual(restart.term.unified,next.term.unified);
  const archived=restart.bin.find(x=>x.kind==='term'&&x.name===current.term.name);
  const recovered=await write({op:'restoreItem',item:archived.id,name:'旧赛季',rev:restart.rev,term:restart.term.id});
  assert.deepEqual(recovered.term.unified,snap.term.unified);
});

test('4–8 seats: raw cloud results drive the shipped scoreboard and reserve held slots in registration order',async t=>{
  const {open,ids,read,write,backup,restore}=await setup(t);
  const S=runInNewContext(source('服务/static/unified-score.js')+'\nSGSScore;');
  const player=ids[0];
  let state=await write({op:'uTarget',target:4,rev:open.rev});
  for(let n=4;n<=8;n++){
    const seats=ids.slice(0,n);
    state=await write({...open,players:seats,day:'2028-03-0'+(9-n),rev:state.rev});
    const m=last(state),seat=m.players.indexOf(player);
    const chips=Array(n).fill(400);
    chips[seat]+=100;chips[(seat+1)%n]-=100;
    state=await write(action(last(state),'uRound',{round:tx(chips)}));
    state=await write(action(last(state),'uRound',{round:tx(Array(n).fill(400))}));
    state=await write(action(last(state),'uConfirm',{by:'复核者'}));
    const scores=S.result(last(state)).scores;
    assert.equal(scores[seat],50+(12+4*n)*100/110);
    assert.ok(Math.abs(scores.reduce((a,v)=>a+v,0)-n*50)<1e-10);
  }
  const matches=state.term.unified.matches;
  const board=s=>S.board(s.term.unified).people.get(player);
  const expected=[4,5,6,7].map(n=>50+(12+4*n)*100/110);
  assert.deepEqual([...board(state).points],expected);
  assert.equal(board(state).group,'正式榜');
  assert.equal(board(state).tx.length,5);
  state=await write(action(matches[0],'uHold',detail));
  assert.equal(board(state).group,'未上榜');
  assert.equal(board(state).pending,1);
  assert.deepEqual([...board(state).points],expected.slice(1));
  const copy=await restore(await backup(),state.rev);
  assert.equal(board(copy).score,board(state).score);
  state=await write(action(state.term.unified.matches[0],'uVoid',{...both,penalties:[player]}));
  assert.equal(board(state).group,'正式榜');
  assert.deepEqual([...board(state).points],[0,...expected.slice(1)]);
  const other=ids[1];
  const noPenalty=S.board(state.term.unified).people.get(other);
  assert.equal(noPenalty.n,4);
  assert.equal(noPenalty.events[4].use,'计入');
  const duplicate=await write({...open,day:matches[0].day,players:[...ids.slice(1,4),ids[8]],rev:state.rev});
  await write(action(duplicate.term.unified.matches[0],'uRestore',detail),undefined,409);
  assert.equal((await read()).rev,duplicate.rev);
});

test('empty corrections, practice results and void restoration survive each snapshot boundary',async t=>{
  const {open,write,backup,restore,viewer,editor}=await setup(t);
  let s=await write({...open,official:false},editor);
  const steps=[['uRound',{round:upper}],['uCorrect',{...detail,rounds:[]}],['uRound',{round:lower}],
    ['uHold',detail],['uResume',detail],['uCorrect',{...detail,rounds:[upper,lower]}],
    ['uConfirm',{by:'复核者'}],['uVoid',both],['uRestore',detail],['uResume',detail],['uConfirm',{by:'复核者'}]];
  for(const [op,extra] of steps){
    const change=action(last(s),op,extra);
    await write(change,viewer,403);
    s=await write(change);
    const snapshot=await backup(),copy=await restore(snapshot,s.rev,200,{name:'检查点'+s.rev});
    assert.deepEqual(copy.term.unified,s.term.unified);
    assert.equal(copy.term.unified.matches[0].version,copy.term.unified.matches[0].log.length);
  }
  await write(action(last(s),'uPenalty',both),undefined,400);
});

test('whole-room draw commits once, skips occupied tables and rolls back on a last-table conflict',async t=>{
  const {env,start,ids,open,call,term,write,read,editor,viewer,saved,backup,restore}=await setup(t);
  assert.ok(!Object.hasOwn(start,'serverTime'));
  const added=await write({op:'uPlayers',names:['补一','补二','补三','补四'],rev:open.rev});
  const others=added.term.unified.players.slice(-4).map(p=>p.id);
  const busy=await write({...open,official:false,number:2,players:others,rev:added.rev});
  const draw={op:'uDraw',rev:busy.rev,day,gd:ids.slice(0,8),tx:ids.slice(8),minutes:40,slow:false,by:'主持'};
  const prior=saved();
  await write(draw,viewer,403);
  await write({...draw,rev:added.rev},editor,409);
  for(const bad of [{gd:[],tx:[]},{gd:null},{tx:undefined},{gd:ids.slice(0,5)},{tx:ids.slice(0,3)},
      {tx:ids.slice(0,9)},{tx:ids.slice(0,4)},{gd:[...ids.slice(0,3),ids[0]]},
      {tx:[...ids.slice(8,11),{}]},{gd:[...ids.slice(0,3),'absent']},{minutes:45},{slow:0},
      {day:'2028-02-30'},{by:''}]){
    await write({...draw,...bad},editor,400);
  }
  await write({...draw,tx:others},editor,409);
  env.DB.failAt=2;
  await write(draw,editor,503);
  delete env.DB.failAt;
  assert.equal(saved(),prior);
  const request={...draw,req:req()};
  synchronize(env.DB,2);
  const [result,replay]=await Promise.all([write(request,editor),write(request,editor)]);
  assert.deepEqual(result.term.unified,replay.term.unified);
  assert.equal(result.rev,busy.rev+1);
  const tables=result.term.unified.matches.slice(1);
  assert.deepEqual(tables.map(m=>[m.game,m.number]),[['gd',1],['gd',3],['tx',4]]);
  assert.equal(new Set(tables.map(m=>m.started)).size,1);
  assert.equal(new Set(tables.map(m=>m.id)).size,3);
  assert.deepEqual(tables.slice(0,2).flatMap(m=>m.players).sort(),[...draw.gd].sort());
  assert.deepEqual([...tables[2].players].sort(),[...draw.tx].sort());
  for(const m of tables){
    assert.equal(m.official,true);
    assert.deepEqual(m.log,[{at:m.started,op:'uOpen',by:draw.by,reason:''}]);
  }
  for(const result of [await read(),await read(editor),await read(viewer)]){
    assert.match(result.serverTime,/\+08:00$/);
    assert.ok(Number.isFinite(Date.parse(result.serverTime)));
  }
  const same=await call('read?term='+term+'&after='+result.rev);
  assert.ok(same.unchanged&&!Object.hasOwn(same,'serverTime'));
  await write({...draw,rev:result.rev},editor,409);
  const next={...draw,day:'2028-03-01'};
  const txOnly=await write({...next,gd:[],rev:result.rev});
  const gdOnly=await write({...next,tx:[],rev:txOnly.rev});
  assert.deepEqual(gdOnly.term.unified.matches.slice(-3).map(m=>m.number),[1,2,3]);
  const reordered=await backup();
  reordered.term.unified.matches.reverse();
  await restore(reordered,gdOnly.rev,400);
  const restored=await restore(await backup(),gdOnly.rev);
  assert.deepEqual(restored.term.unified,gdOnly.term.unified);
});

test('whole-room draw respects the day and term capacity before committing any table',async t=>{
  const {write,start,editor,saved}=await session(t);
  let s=start;
  for(let i=0;i<4;i++)s=await write({op:'uPlayers',rev:s.rev,names:Array.from({length:100},(_,j)=>'席'+(i*100+j))});
  const ids=s.term.unified.players.map(p=>p.id);
  const draw={op:'uDraw',day,gd:ids.slice(0,396),tx:[],minutes:35,slow:false,by:'主持'};
  await write({...draw,tx:ids.slice(396),rev:s.rev},editor,409);
  for(let i=1;i<=10;i++){
    s=await write({...draw,day:'2028-03-'+String(i).padStart(2,'0'),rev:s.rev},editor);
    assert.equal(last(s).number,99);
  }
  const prior=saved();
  await write({...draw,gd:ids.slice(0,44),rev:s.rev},editor,400);
  assert.equal(saved(),prior);
  s=await write({...draw,gd:ids.slice(0,40),rev:s.rev},editor);
  assert.equal(s.term.unified.matches.length,1000);
  await write({...draw,gd:[],tx:ids.slice(396),rev:s.rev},editor,400);
});

test('optional segment timing survives edits and backup, rejects invalid first exits and bad audit data',async t=>{
  const {open,write,backup,restore,saved}=await setup(t);
  const m=last(await write(open)),out=tx([800,400,400,0]);
  const prior=saved();
  for(const round of [
    ...[0,-1,true,1.5,7201,null].map(duration=>({...out,duration})),
    ...[0,-1,true,1.5,61,null].map(firstOut=>({...out,duration:60,firstOut})),
    {...out,firstOut:1},{...upper,duration:10,firstOut:5}
  ]){
    await write(action(m,'uRound',{round}),undefined,400);
    await write(action(m,'uCorrect',{...detail,rounds:[round]}),undefined,400);
  }
  assert.equal(saved(),prior);
  const a=last(await write(action(m,'uRound',{round:out})));
  assert.deepEqual(a.rounds,[out]);
  const b=last(await write(action(a,'uRound',{round:{...upper,duration:7200}})));
  const corrected=[{...out,duration:1,firstOut:1},{...out,duration:7200,firstOut:7200}];
  const c=last(await write(action(b,'uCorrect',{...detail,rounds:corrected})));
  assert.deepEqual(c.rounds,corrected);
  const done=await write(action(c,'uConfirm',{by:'核对人'}));
  const snapshot=await backup();
  for(const edit of [m=>m.log[3].before.rounds[1].duration=7201,m=>m.rounds[1].firstOut=0,
    m=>delete m.rounds[0].duration]){
    const invalid=structuredClone(snapshot);
    edit(invalid.term.unified.matches[0]);
    await restore(invalid,done.rev,400);
  }
  assert.deepEqual(last(await restore(snapshot,done.rev)),last(done));
});
