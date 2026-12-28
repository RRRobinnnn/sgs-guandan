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
  let clock;
  const setDate=value=>{clock=Date.parse(value+'T12:00:00+08:00');};
  const advance=seconds=>{clock+=seconds*1000;};
  setDate(day);
  t.mock.method(Date,'now',()=>clock);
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
  return {env,sql,call,read,start,term,write,backup,restore,owner,editor,viewer,saved,setDate,advance};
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
  const {open,write,ids,editor,viewer,read,saved,setDate}=await setup(t);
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
  setDate('2028-03-01');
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
  const {open,ids,read,write,backup,restore,setDate}=await setup(t);
  setDate('2028-03-12');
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
  const {env,start,ids,open,call,term,write,read,editor,viewer,saved,backup,restore,setDate}=await setup(t);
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
  setDate(next.day);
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
  const {write,start,editor,saved,setDate}=await session(t);
  let s=start;
  for(let i=0;i<4;i++)s=await write({op:'uPlayers',rev:s.rev,names:Array.from({length:100},(_,j)=>'席'+(i*100+j))});
  const ids=s.term.unified.players.map(p=>p.id);
  const draw={op:'uDraw',day,gd:ids.slice(0,396),tx:[],minutes:35,slow:false,by:'主持'};
  await write({...draw,tx:ids.slice(396),rev:s.rev},editor,409);
  for(let i=1;i<=10;i++){
    draw.day='2028-03-'+String(i).padStart(2,'0');
    setDate(draw.day);
    s=await write({...draw,rev:s.rev},editor);
    assert.equal(last(s).number,99);
  }
  draw.day='2028-03-11';
  setDate(draw.day);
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

test('creation enforces the server date and allows only owners to backfill official dates',async t=>{
  const {open,write,read,editor,saved,backup,restore}=await setup(t);
  const draw={op:'uDraw',day,rev:open.rev,gd:open.players,tx:[],by:'主持',minutes:35,slow:false};
  const prior=saved();
  for(const cmd of [open,draw]){
    for(const role of [undefined,editor])await write({...cmd,day:'2028-03-01'},role,400);
    await write({...cmd,day:'2028-02-28'},editor,403);
  }
  assert.equal(saved(),prior);
  const backfill=await write({...open,day:'2028-02-28'});
  const practice=await write({...open,day:'2028-02-27',official:false,rev:backfill.rev},editor);
  const current=await write({...draw,rev:practice.rev},editor);
  const old=await backup();
  old.term.unified.matches[0].day='2028-03-01';
  const copy=await restore(old,current.rev);
  assert.deepEqual(copy.term.unified,old.term.unified);
  assert.equal((await read()).term.unified.matches.length,3);
});

test('only consenting volunteers can switch games, retries preserve the draw',async t=>{
  const {open,ids,write,editor,saved,backup,restore,setDate}=await setup(t);
  const draw={op:'uDraw',day,rev:open.rev,gd:ids.slice(0,3),tx:ids.slice(3,6),flex:ids.slice(6,10),
    txSeats:6,by:'主持',minutes:40,slow:false};
  const prior=saved();
  for(const bad of [{flex:undefined},{txSeats:undefined},{flex:null},{flex:[]},{flex:ids.slice(5,9)},
    {flex:[...ids.slice(6,9),'absent']},{txSeats:0},{txSeats:true},{txSeats:4},{txSeats:7},{txSeats:8},
    {gd:[],tx:[],flex:ids,txSeats:12}])await write({...draw,...bad},editor,400);
  assert.equal(saved(),prior);
  const cmd={...draw,req:req()};
  let state=await write(cmd,editor);
  assert.deepEqual((await write(cmd,editor)).term.unified,state.term.unified);
  const [a,b]=state.term.unified.matches;
  assert.ok(draw.gd.every(x=>a.players.includes(x)));
  assert.ok(draw.tx.every(x=>b.players.includes(x)));
  assert.deepEqual([a.players.length,b.players.length],[4,6]);
  assert.deepEqual([...a.players,...b.players].sort(),ids.slice(0,10).sort());
  for(const seats of [0,4,8]){
    const next='2028-03-0'+(seats/4+1);
    setDate(next);
    const start=state.term.unified.matches.length;
    state=await write({...draw,day:next,rev:state.rev,gd:[],tx:[],flex:ids.slice(0,8),txSeats:seats},editor);
    const tables=state.term.unified.matches.slice(start);
    assert.equal(tables.find(m=>m.game==='tx')?.players.length??0,seats);
    assert.deepEqual(tables.flatMap(m=>m.players).sort(),ids.slice(0,8).sort());
  }
  assert.deepEqual((await restore(await backup(),state.rev)).term.unified,state.term.unified);
});

test('partners and first big blinds rotate across both single and whole-room draws',async t=>{
  const {open,ids,write,backup,restore,setDate}=await setup(t);
  let state,rev=open.rev;
  const gd=ids.slice(0,4),tx=ids.slice(4),mates=[],first=[];
  for(let i=0;i<16;i++){
    const date='2028-03-'+String(i+1).padStart(2,'0');
    setDate(date);
    if(i%2)state=await write({op:'uDraw',gd,tx,day:date,rev,by:'甲',minutes:40,slow:false});
    else{
      state=await write({...open,rev,game:'gd',players:gd,day:date});
      state=await write({...open,rev:state.rev,number:2,players:tx,day:date});
    }
    rev=state.rev;
    const [a,b]=state.term.unified.matches.slice(-2);
    mates.push(a.players[a.players.indexOf(gd[0])^1]);
    first.push(b.players[0]);
    assert.deepEqual([...a.players].sort(),[...gd].sort());
    assert.deepEqual([...b.players].sort(),[...tx].sort());
  }
  for(const [list,n] of [[mates,3],[first,8]]){
    for(let i=0;i+n<=list.length;i+=n)assert.equal(new Set(list.slice(i,i+n)).size,n);
    assert.ok(list.every((x,i)=>!i||x!==list[i-1]));
  }
  assert.deepEqual((await restore(await backup(),state.rev)).term.unified,state.term.unified);
});

test('all equally preferred seat permutations remain equiprobable, including the small blind',()=>{
  let offset,k;
  const crypto={getRandomValues(row){row[0]=k===offset?0:k;k--;return row;}};
  const engine=source('联机引擎/engine.mjs');
  const rotate=runInNewContext(engine.slice(engine.indexOf('function drawSeats('),engine.indexOf('function unifiedMatch('))+
    '\nunifiedRotation;',{crypto});
  function orders(ids){
    if(!ids.length)return [[]];
    return ids.flatMap((x,i)=>orders(ids.filter((_,j)=>i!==j)).map(s=>[x,...s]));
  }
  function verify(game,ids,history,choices,valid){
    const arrange=rotate(history.map(players=>({game,players,official:true,status:'confirmed'})));
    const counts=new Map(),seats=orders(ids);
    for(offset=0;offset<choices;offset++)for(const order of seats){
      const m={game,players:[...order]};
      // Force each possible first choice of the independent Fisher–Yates draw once.
      k=choices-1;
      arrange(m);
      const key=m.players.join('/');
      counts.set(key,(counts.get(key)||0)+1);
    }
    assert.deepEqual(new Set(counts.keys()),new Set(seats.filter(valid).map(x=>x.join('/'))));
    assert.equal(new Set(counts.values()).size,1);
  }
  const players=Array.from({length:6},(_,i)=>String(i).padStart(16,'0'));
  const four=players.slice(0,4);
  verify('gd',four,[four],2,s=>Math.floor(s.indexOf(four[0])/2)!==Math.floor(s.indexOf(four[1])/2));
  for(let n=4;n<=6;n++){
    const ids=players.slice(0,n);
    for(let used=1;used<n;used++){
      const history=ids.slice(0,used).map((_,i)=>ids.slice(i).concat(ids.slice(0,i)));
      verify('tx',ids,history,n-used,s=>!ids.slice(0,used).includes(s[0]));
    }
  }
});

test('a review racing an appeal never closes over unresolved results',async t=>{
  const {open,write,read,env,backup}=await setup(t);
  let state=await write(open);
  state=await write(action(last(state),'uCorrect',{...detail,rounds:[upper,lower]}));
  state=await write(action(last(state),'uConfirm',{by:'见证员'}));
  const review={op:'uReview',by:'经办',rev:state.rev};
  synchronize(env.DB,2);
  const results=await Promise.all([write(review,undefined,0),write(action(last(state),'uHold',detail),undefined,0)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const current=await read();
  assert.equal(current.rev,state.rev+1);
  assert.equal(last(current).status,results[0].status===200?'confirmed':'hold');
  assert.equal(!!current.term.unified.season,results[0].status===200);
  assert.deepEqual((await backup()).term.unified,current.term.unified);
});

test('owners must resolve all tables, allow 48 hours, and restart the appeal period after reopening',async t=>{
  const {start,open,write,read,editor,viewer,saved,backup,restore,advance,ids}=await setup(t);
  assert.equal(start.unifiedSeasonVersion,1);
  const review={op:'uReview',by:'内部经办'};
  const seal={op:'uSeal',by:'内部经办',reviewer:'内部复核'};
  const reopen={...seal,op:'uReopen',reason:'内部复查'};
  let rev=open.rev;
  const reject=(body,status=409,role)=>write({rev,...body},role,status);
  async function change(body,role){
    const state=await write({rev,...body},role);
    rev=state.rev;
    return state;
  }
  for(const who of [editor,viewer])for(const cmd of [review,seal,reopen])await reject(cmd,403,who);
  await reject(review);
  let m=last(await change(open));
  await reject(review);
  m=last(await change(action(m,'uCorrect',{...detail,rounds:[upper,lower]})));
  await reject(review);
  m=last(await change(action(m,'uConfirm',{by:'见证员'})));
  const other=last(await change({...open,rev,official:false,number:2,players:ids.slice(4,8)}));
  await reject(review);
  await change(action(other,'uVoid',both));
  await reject(seal);
  await reject({...review,rev:1});
  const cmd={...review,rev,req:req(),at:'2001-01-01T00:00:00+08:00',through:999};
  const shown=await change(cmd);
  assert.deepEqual(await change(cmd),shown);
  const entry={op:'uReview',at:day+'T12:00:00+08:00',through:2};
  assert.deepEqual(shown.term.unified.season,[{...entry,by:review.by,reviewer:'',reason:''}]);
  for(const who of [viewer,editor])assert.deepEqual((await read(who)).term.unified.season,[entry]);
  const raw=saved();
  for(const body of [review,{...open,rev},{op:'uPlayers',names:['变更']},
    {op:'uRename',player:ids[0],name:'临时昵称'},action(m,'uPenalty',both),action(m,'uCorrect',{...detail,rounds:[]}),
    action(m,'uHold',detail),action(m,'uVoid',both)])await reject(body);
  await reject({...open,rev},409,editor);
  await reject({...reopen,reason:''},400);
  await reject({...reopen,reviewer:'内部 经办'},400);
  assert.equal(saved(),raw);
  advance(-1);
  await reject(seal);
  assert.deepEqual((await backup()).term.unified,shown.term.unified);
  advance(1);
  advance(48*3600-1);
  await reject(seal);
  advance(1);
  await reject({...seal,reviewer:'内部 经办'},400);
  const locked=await change(seal);
  await reject(seal);
  await reject(action(m,'uHold',detail));
  const final=await backup();
  assert.deepEqual(final.term.unified,locked.term.unified);
  for(const edit of [
    u=>u.season[0].through=true,u=>u.season[1].through=1,u=>u.season[0].extra=1,
    u=>u.season[0].op='uReopen',u=>u.season[1].reviewer=seal.by,u=>u.season[1].reason='修改',
    u=>u.season[1].at='2028-03-02T11:59:59+08:00',u=>u.season.reverse(),
    u=>u.matches[0].log.at(-1).at='2028-02-29T12:00:01+08:00']){
    const bad=structuredClone(final);
    edit(bad.term.unified);
    await restore(bad,rev,400);
  }
  const copy=await restore(final,rev);
  rev=copy.rev;
  assert.deepEqual(copy.term.unified,locked.term.unified);
  await reject({op:'uPlayers',term:copy.term.id,names:['额外成员']});
  await change({op:'teams',teams:[{p1:'甲',p2:'乙'}]});
  await change(reopen);
  advance(-1);
  await reject(action(m,'uHold',detail));
  assert.equal((await backup()).term.unified.season.at(-1).op,'uReopen');
  advance(1);
  for(const who of [viewer,editor]){
    const visible=(await read(who)).term.unified.season;
    assert.deepEqual(visible,[{op:'uReopen',at:'2028-03-02T12:00:00+08:00',through:2}]);
  }
  m=(await change(action(m,'uHold',detail))).term.unified.matches[0];
  await reject(review);
  m=(await change(action(m,'uResume',detail))).term.unified.matches[0];
  await change(action(m,'uConfirm',{by:'见证员'}));
  await change(review);
  advance(86400);
  await change(reopen);
  await change(review);
  advance(86400);
  await reject(seal);
  advance(86400);
  await change(seal);
  const snap=await backup();
  const again=await restore(snap,rev,200,{name:'复查后的副本'});
  rev=again.rev;
  assert.deepEqual(again.term.unified,snap.term.unified);
  const copied=await change({op:'newTerm',first:5,name:'下学期',copy:true});
  assert.deepEqual(copied.term.unified,{schema:1,target:8,matches:[],players:snap.term.unified.players});
});
