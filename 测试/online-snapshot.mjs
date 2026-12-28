// node --no-warnings --test 测试/online-snapshot.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
import {isolated} from '../联机引擎/test-db.mjs';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const js=[source('联机引擎/engine.mjs'),source('云服务/snapshot.mjs'),source('云服务/advisor.mjs'),
  source('云服务/archived.mjs'),'const files={};',source('云服务/worker.mjs')].join('\n');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
const uid=()=>randomBytes(12).toString('hex');
const day='2028-02-29';
const roster=n=>Array.from({length:n},(_,i)=>({name:'试验队'+i,p1:'甲'+i,p2:'乙'+i}));
const persisted=({clubRoster,...term})=>term;
function session(t){
  const {owner,sql,env}=isolated();
  t.after(()=>sql.close());
  async function api(path,body,status=200,code=owner){
    const request=new Request('https://offline.invalid/api/'+path,{
      headers:{'X-SGS-Invite':code,'content-type':'application/json','origin':'https://offline.invalid'},
      method:body===undefined?'GET':'POST',
      body:body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body)
    });
    const result=await worker.fetch(request,env);
    assert.match(result.headers.get('cache-control'),/no-store/);
    const raw=await result.text();
    assert.ok(!raw.includes(owner)&&!raw.includes(env.SGS_OWNER_HASH)&&!raw.includes('PRIVATE_MARKER'));
    const value=JSON.parse(raw);
    if(status)assert.equal(result.status,status,path+' '+(value.error||''));
    if(result.status!==200)assert.deepEqual(Object.keys(value),['error']);
    return status?value:{status:result.status,value};
  }
  const write=(term,data,status,code)=>api('write',{req:uid(),term,...data},status,code);
  const read=()=>api('read');
  const backup=(id,status,code)=>api('snapshot?term='+id,undefined,status,code);
  const restore=(payload,status,code)=>api('snapshot',payload,status,code);
  const payload=id=>sql.prepare('SELECT payload FROM sgs_terms WHERE id=?').get(id).payload;
  const terms=()=>sql.prepare('SELECT count(*) AS n FROM sgs_terms').get().n;
  const receipts=()=>sql.prepare('SELECT count(*) AS n FROM sgs_receipts').get().n;
  return {owner,env,sql,api,read,write,backup,restore,payload,terms,receipts};
}
test('unpaired roster names are visible to scorers while only the owner manages and backs up the directory',async t=>{
  const s=session(t),b=await s.read(),id=b.term.id;
  const edit=(await s.api('invites',{op:'issue',role:'editor'})).code;
  const view=(await s.api('invites',{op:'issue',role:'viewer'})).code;
  const members=[{name:'合成老师',role:'teacher'},{name:'North Star',role:'player'},{name:'试员乙',role:'player'}];
  const data={op:'members',rev:b.rev,members};
  for(const code of [edit,view])await s.write(id,data,403,code);
  for(const extra of [{name:'north  star',role:'player'},{name:'多余',role:'other'},{name:'不应上传',role:'player',school:'X'}]){
    await s.write(id,{...data,members:members.concat(extra)},400);
  }
  const saved=await s.write(id,data);
  assert.deepEqual(saved.term.members,members);
  assert.deepEqual(saved.term.teams,[]);assert.deepEqual(saved.standings,[]);
  await s.write(id,data,409);
  for(const code of [edit,view]){
    const page=await s.api('read',undefined,200,code);
    assert.ok(!Object.hasOwn(page.term,'members'));
    assert.doesNotMatch(JSON.stringify(page),/合成老师/);
    if(code===edit)assert.deepEqual(page.term.clubRoster.slice(1).map(p=>p.name),['North Star','试员乙']);
    else assert.doesNotMatch(JSON.stringify(page),/North Star|试员乙/);
    await s.api('snapshot?term='+id,undefined,403,code);
  }
  const snap=await s.backup(id);
  assert.deepEqual(snap.term.members,members);
  const copy=await s.restore({req:uid(),rev:saved.rev,name:'副本',snapshot:snap});
  assert.deepEqual(copy.term.members,members);
  const paired=await s.write(id,{op:'teams',teams:[{p1:'North Star',p2:'试员乙'}]},200,edit);
  assert.equal(paired.term.teams.length,1);assert.ok(!('members' in paired.term));
  assert.deepEqual((await s.read()).term.members,members);
});
async function populated(t){
  const s=session(t),id=(await s.read()).term.id;
  const editor=(await s.api('invites',{op:'issue',role:'editor'})).code;
  const viewer=(await s.api('invites',{op:'issue',role:'viewer'})).code;
  const teams=(await s.write(id,{op:'teams',teams:roster(5)})).term.teams;
  const ids=teams.map(x=>x.id);
  await s.write(id,{op:'plan',roster:ids,day});
  const one=(await s.write(id,{op:'open',a:ids[0],b:ids[1],day,number:1})).term.desks[0];
  const add=await s.write(id,{op:'add',desk:one.id,version:0,result:'A2',signer:'一桌'},200,editor);
  const game=add.term.desks[0].games[0].id;
  await s.write(id,{op:'edit',desk:one.id,version:1,game,result:'B3',signer:'核对员'});
  const two=await s.write(id,{op:'batch',desk:one.id,version:2,results:['B3','B4','A4']});
  const games=two.term.desks[0].games;
  await s.write(id,{op:'void',desk:one.id,version:3,game:games[1].id});
  await s.write(id,{op:'void',desk:one.id,version:4,game:games[2].id});
  await s.write(id,{op:'restore',desk:one.id,version:5,game:games[2].id});
  await s.write(id,{op:'close',desk:one.id,version:6});
  await s.write(id,{op:'retire',team:ids[4],before:teams[4]});
  await s.write(id,{op:'open',a:ids[2],b:ids[3],day,number:2});
  const other=await s.write(id,{op:'open',a:ids[0],b:ids[1],day:'2028-03-15',number:3});
  const removed=other.term.desks[2].id;
  const latest=await s.write(id,{op:'archiveDesk',desk:removed,version:0,rev:other.rev});
  return {...s,id,latest,removed,editor,viewer};
}
test('only an owner with matching private copies can remove archived terms, never the live roster',async t=>{
  const s=await populated(t);
  let book=await s.read();
  const expected=new Map();
  for(let i=0;i<15;i++){
    const id=book.term.id;
    if(i)book=await s.write(id,{op:'teams',teams:roster(2)});
    expected.set(id,s.payload(id));
    book=await s.write(id,{op:'archiveTerm',rev:book.rev});
  }
  const live=book.term.id,members=Array.from({length:27},(_,i)=>({name:'虚构'+i,role:i?'player':'teacher'}));
  book=await s.write(live,{op:'members',members,rev:book.rev});
  const original=s.payload(live);
  assert.equal(book.bin.length,15);
  const route=id=>'archived?item='+id;
  const backups=[];
  for(const item of book.bin){
    const raw=await s.api(route(item.id));
    assert.equal(raw.rev,book.rev);
    assert.equal(raw.payload,expected.get(raw.entry.term));
    assert.equal(raw.sha256,createHash('sha256').update(raw.payload).digest('hex'));
    backups.push({id:item.id,sha256:raw.sha256});
  }
  const body={op:'purgeArchivedTerms',rev:book.rev,backups};
  for(const [code,status] of [[s.editor,403],[s.viewer,403],['',401]]){
    await s.api(route(backups[0].id),undefined,status,code);
    await s.api('archived',body,status,code);
  }
  await s.api('archived',{...body,backups:[]},400);
  await s.api('archived',{...body,backups:[backups[0],backups[0]]},400);
  await s.api('archived',{...body,rev:book.rev-1},409);
  await s.api('archived',{...body,backups:[{...backups[0],sha256:'0'.repeat(64)}]},409);
  await s.api('archived',{...body,backups:[{...backups[0],id:live}]},404);
  await s.api(route(live),undefined,404);
  s.env.DB.failAt=1;
  await s.api('archived',body,503);
  delete s.env.DB.failAt;
  assert.equal((await s.read()).rev,book.rev);
  assert.equal(s.terms(),16);
  for(const [id,raw] of expected)assert.equal(s.payload(id),raw);
  const one=await Promise.all([s.api('archived',body,0),s.api('archived',body,0)]);
  assert.deepEqual(one.map(r=>r.status).sort(),[200,409]);
  assert.deepEqual(one.find(r=>r.status===200).value,{rev:book.rev+1,removed:15});
  assert.equal(s.terms(),1);assert.equal(s.payload(live),original);
  assert.deepEqual((await s.read()).bin,[]);
  assert.deepEqual((await s.read()).term.members,members);
  await s.api('archived',body,409);
});
test('a concurrent restore prevents removal even if the previous digest matches',async t=>{
  const s=await populated(t);
  const book=await s.write(s.id,{op:'archiveTerm',rev:s.latest.rev}),id=book.bin[0].id;
  const raw=await s.api('archived?item='+id);
  s.env.DB.before=async()=>{
    delete s.env.DB.before;
    await s.write(book.term.id,{op:'restoreItem',item:id,name:'恢复中的学期',rev:book.rev});
  };
  await s.api('archived',{op:'purgeArchivedTerms',rev:book.rev,backups:[{id,sha256:raw.sha256}]},409);
  assert.equal(s.terms(),2);assert.equal((await s.read()).term.id,s.id);
});
test('directory edits preserve scored hands, scheduled rounds and standings',async t=>{
  const s=await populated(t),before=await s.read();
  assert.ok(before.standings.length>0);
  const members=[{name:'未组队甲',role:'player'},{name:'合成老师',role:'teacher'}];
  const after=await s.write(s.id,{op:'members',members,rev:before.rev});
  assert.deepEqual(after.standings,before.standings);
  assert.deepEqual(persisted(after.term),{...persisted(before.term),members});
  assert.equal(after.clubRosterVersion,1);
  assert.deepEqual(after.term.clubRoster.map(({id,role,name})=>({id,role,name})),
    members.map((m,i)=>({...m,id:'m-'+i})));
  assert.equal('clubRoster' in JSON.parse(s.payload(s.id)),false);
  assert.deepEqual((await s.read()).term,after.term);
});
function normalized(term){
  const ids=term.teams.map(x=>x.id);
  return {
    first:term.first,teams:term.teams.map(({id,...t})=>t),
    desks:term.desks.map(({id,a,b,games,...d})=>({...d,a:ids.indexOf(a),b:ids.indexOf(b),games:games.map(({id,...g})=>g)})),
    rounds:term.calendar?.rounds.map(({day,pairs,bye})=>({day,bye:ids.indexOf(bye),
      pairs:pairs.map(p=>p.map(id=>ids.indexOf(id)))}))
  };
}
const request=(rev,snapshot,name='复原学期')=>({req:uid(),rev,snapshot,name});

test('names and signatures use the same token boundaries at write, export and restore',async t=>{
  const s=await populated(t),desk=s.latest.term.desks[1],safe='Ask-Players9';
  const action={op:'add',desk:desk.id,version:0,result:'A4'};
  const count=s.receipts(),old=s.payload(s.id);
  for(const signer of ['sk-12345678','ＳＫ－１２３４５６７８','密钥:测试','<svg>','SGS-OWNER-x']){
    await s.write(s.id,{...action,signer},400,s.editor);
    await s.write(s.id,{op:'renameTerm',before:s.latest.term.name,name:signer},400);
    await s.write(s.id,{op:'teams',teams:[{name:'测试队',p1:signer,p2:'例子'}]},400,s.editor);
  }
  for(const name of ['ABC sk-12 34 56 78','前缀sk-abcdefgh','sgse-'+uid(),'#join=abc','<script>x']){
    await s.write(s.id,{op:'teams',teams:[{name,p1:'某甲',p2:'某乙'}]},400);
  }
  assert.equal(s.receipts(),count);assert.equal(s.payload(s.id),old);
  await s.write(s.id,{op:'renameTerm',before:s.latest.term.name,name:safe});
  await s.write(s.id,{op:'teams',teams:[{name:'Desk-Players9',p1:safe,p2:'Mask-Players9'}]});
  const updated=await s.write(s.id,{...action,signer:safe},200,s.editor);
  const game=updated.term.desks[1].games[0];
  await s.write(s.id,{...action,op:'edit',version:1,game:game.id,result:'B2',signer:safe});
  const copy=await s.backup(s.id),g=copy.term.desks[1].games[0];
  assert.equal(copy.term.name,safe);assert.equal(g.signer,safe);assert.equal(g.latestChange.signer,safe);
  const to=session(t),body=request((await to.read()).rev,copy,safe);
  const bad=structuredClone(body);
  bad.snapshot.term.desks[1].games[0].latestChange.signer='sk-12345678';
  await to.restore(bad,400);
  assert.deepEqual(normalized((await to.restore(body)).term),normalized(copy.term));
});

test('legacy unsafe labels are redacted in the portable copy only, without roster collisions',async t=>{
  const s=await populated(t),stored=JSON.parse(s.payload(s.id));
  stored.name='token=PRIVATE_MARKER';
  stored.teams[0].name='SGS-OWNER-PRIVATE_MARKER';
  stored.teams[0].p1='sk-12345678';
  stored.teams[1].name='已隐藏队名２';
  stored.teams[1].p2='已隐藏队员４';
  stored.teams[4].p2=stored.teams[0].p1; // same player in a retired team
  const game=stored.desks[0].games[0];
  game.signer='sk-12345678';game.latestChange.signer='密码\u200b异常';
  const old=JSON.stringify(stored),count=s.receipts();
  s.sql.prepare('UPDATE sgs_terms SET payload=? WHERE id=?').run(old,s.id);
  const copy=await s.backup(s.id),[first,second]=copy.term.teams;
  assert.deepEqual(await s.backup(s.id),copy);
  assert.match(copy.term.name,/^已隐藏学期/);
  assert.equal(first.name,'已隐藏队名3');assert.equal(first.p1,'已隐藏队员5');
  assert.equal(copy.term.teams[4].p2,first.p1);
  assert.deepEqual(second,stored.teams[1]);
  const sanitized=copy.term.desks[0].games[0];
  assert.ok(!('signer' in sanitized)&&!('signer' in sanitized.latestChange));
  assert.ok(!JSON.stringify(copy).includes('sk-12345678'));
  const to=session(t);
  const restored=await to.restore(request((await to.read()).rev,copy));
  assert.deepEqual(normalized(restored.term),normalized(copy.term));
  assert.equal(s.payload(s.id),old);assert.equal(s.receipts(),count);
  assert.equal(s.sql.prepare('SELECT rev FROM sgs_club').get().rev,s.latest.rev);
});

test('receipt checks survive editor rotation and disclose a boolean only to authorized writers',async t=>{
  const s=await populated(t),req=uid(),path='receipt?req='+req;
  const lookup=code=>s.api(path,undefined,200,code);
  assert.deepEqual(await lookup(s.editor),{committed:false});
  const action={req,op:'add',desk:s.latest.term.desks[1].id,version:0,result:'A3'};
  await s.write(s.id,action,200,s.editor);
  const next=(await s.api('invites',{op:'rotate',role:'editor'})).code;
  const old=s.payload(s.id),count=s.receipts();
  await s.api(path,undefined,401,s.editor);await s.api(path,undefined,403,s.viewer);
  await s.api(path,undefined,401,'invalid');await s.api(path,{},405);
  for(const query of ['', '?req=', '?req=xyz','?req='+'a'.repeat(15),'?req='+'a'.repeat(65),
      '?req='+req+'&extra=x','?req='+req+'&req='+req,'?id='+req]){
    await s.api('receipt'+query,undefined,400,next);
  }
  for(const n of [16,64])assert.deepEqual(await s.api('receipt?req='+'f'.repeat(n)),{committed:false});
  assert.deepEqual(await lookup(s.owner),{committed:true});
  assert.deepEqual(await lookup(next),{committed:true});
  await s.write(s.id,action,409,next); // no replay of a different identity's body
  assert.equal(s.payload(s.id),old);assert.equal(s.receipts(),count);
});

test('only owner can save or restore; unknown metadata, removed desks and credentials never travel',async t=>{
  const s=await populated(t);
  for(const [code,status] of [[s.editor,403],[s.viewer,403],['invalid',401]]){
    await s.backup(s.id,status,code);await s.restore({},status,code);
  }
  await s.api('snapshot',undefined,400);
  await s.api('snapshot?term='+s.id+'&secret=extra',undefined,400);
  await s.backup('invalid',400);await s.backup('0000000000000000',404);
  const stored=JSON.parse(s.payload(s.id));
  for(const obj of [stored,stored.teams[0],stored.desks[0],stored.desks[0].games[0],
      stored.desks[0].games[0].latestChange,stored.calendar,stored.calendar.rounds[0]]){
    obj.token='PRIVATE_MARKER';obj.role='owner';
  }
  s.sql.prepare('UPDATE sgs_terms SET payload=? WHERE id=?').run(JSON.stringify(stored),s.id);
  const backup=await s.backup(s.id);
  assert.deepEqual(backup,{format:'sgs-guandan-term',version:1,term:persisted(s.latest.term)});
  const raw=JSON.stringify(backup);
  for(const token of [s.removed,s.editor,s.viewer,'_bin','_order','"role"','"token"'])assert.ok(!raw.includes(token));
  assert.equal(s.sql.prepare('SELECT rev FROM sgs_club').get().rev,s.latest.rev);
});

test('cross-instance import preserves active/closed desks, public signatures, changes, old draws and scores',async t=>{
  const from=await populated(t),to=session(t);
  const backup=await from.backup(from.id),original=await to.read(),old=to.payload(original.selected);
  const body=request(original.rev,backup);
  const restored=await to.restore(body);
  assert.notEqual(restored.term.id,backup.term.id);
  assert.equal(restored.term.name,body.name);
  assert.equal(restored.selected,original.selected);
  assert.equal(restored.terms.length,2);
  assert.deepEqual(normalized(restored.term),normalized(backup.term));
  assert.deepEqual(restored.standings.map(({team,...stats})=>stats),from.latest.standings.map(({team,...stats})=>stats));
  assert.equal(restored.ruleLocked,true);
  assert.equal(restored.bin.length,0);
  assert.equal(to.payload(original.selected),old);
  assert.equal((await to.read()).term.id,original.selected);
  const sourceIDs=[backup.term.id,backup.term.calendar.id,...backup.term.teams.map(x=>x.id),
    ...backup.term.desks.flatMap(x=>[x.id,...x.games.map(g=>g.id)])];
  assert.ok(sourceIDs.every(x=>!JSON.stringify(restored.term).includes(x)));
  assert.deepEqual((await to.backup(restored.term.id)).term,persisted(restored.term));
  const added=await to.write(restored.term.id,{op:'add',desk:restored.term.desks[1].id,version:0,result:'B2'});
  assert.equal(added.standings.length,4);
  assert.deepEqual(await to.restore(body),added);
  assert.deepEqual(await from.backup(from.id),backup);
  assert.equal(to.terms(),2);assert.equal(to.receipts(),2);
  assert.equal(to.sql.prepare('SELECT count(*) AS n FROM sgs_invites').get().n,0);
});

test('same-instance concurrent replay, stale revision, duplicate name, distinct requests and archive',async t=>{
  const s=await populated(t),backup=await s.backup(s.id),old=s.payload(s.id);
  const body=request(s.latest.rev,backup),receipts=s.receipts();
  await s.restore({...body,name:backup.term.name},400);
  await s.restore({...body,rev:s.latest.rev-1},409);
  let release,remaining=6;
  const barrier=new Promise(resolve=>{release=resolve;});
  s.env.DB.before=async()=>{if(--remaining===0){delete s.env.DB.before;release();}await barrier;};
  const replies=await Promise.all(Array.from({length:6},()=>s.restore(body)));
  assert.ok(replies.every(x=>x.term.id===replies[0].term.id&&x.selected===s.id));
  assert.equal(s.terms(),2);assert.equal(s.receipts(),receipts+1);
  await s.restore({...body,name:'重用编号'},409);
  await s.write(s.id,{op:'rule',req:body.req,first:4},409);
  const race=await Promise.all(['并发一','并发二'].map(n=>s.restore(request(replies[0].rev,backup,n),0)));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal(s.terms(),3);assert.equal(s.receipts(),receipts+2);
  await s.write(replies[0].term.id,{op:'archiveTerm',rev:(await s.read()).rev});
  await s.restore(body,409);
  assert.equal(s.payload(s.id),old);
});

test('malformed structures, injected references, impossible seats, timestamps and forged changes are rejected atomically',async t=>{
  const s=await populated(t),backup=await s.backup(s.id),body=request(s.latest.rev,backup);
  const old=s.payload(s.id),rev=s.latest.rev,count=s.receipts();
  for(const mutate of [
    b=>b.operation='replace',b=>b.req='__proto__',b=>b.rev=false,b=>b.name='含\n换行',
    b=>b.snapshot.version='1',b=>b.snapshot.format='unknown',b=>b.snapshot.actor='editor',
    b=>b.snapshot.term.teams=null,b=>b.snapshot.term.desks=Array(4001).fill(null),
    b=>b.snapshot.term.teams=Array(501).fill(null),b=>b.snapshot.term.first='5',b=>b.snapshot.term.demo=true,
    b=>b.snapshot.term.id='../../table.js',
    (b,t,a)=>a.id='__proto__',(b,t,a)=>a.id=t.teams[1].id,(b,t,a)=>a.p1=t.teams[1].p2,
    (b,t,a)=>a.retired=1,(b,t,a)=>a.p1='一个\u200b人',(b,t,a)=>a.name='<img src=x onerror=alert(1)>',
    (b,t,a)=>a.p2='sk-synthetic000',(b,t,a)=>a.name='sgse-'+uid()+'01234567',
    (b,t,a)=>a.constructor={},(b,t,a)=>a.p1='名'.repeat(17),
    (b,t,a,d)=>d.a='constructor',(b,t,a,d)=>d.a=d.b,(b,t,a,d)=>d.day='2027-02-29',
    (b,t,a,d)=>d.labels=false,(b,t,a,d)=>d.closed=1,(b,t,a,d)=>d.number=101,
    (b,t,a,d)=>d.version=-1,(b,t,a,d)=>d.id=t.id,(b,t,a,d)=>d.games=Array(257).fill(null),
    (b,t,a,d)=>{d.closed=false;d.number=t.desks[1].number;},
    (b,t,a,d)=>{d.closed=false;d.a=t.desks[1].a;},(b,t,a,d)=>{d.closed=false;d.a=t.teams[4].id;},
    (b,t,a,d,g)=>g.id=d.id,(b,t,a,d,g)=>g.result='A1',(b,t,a,d,g)=>g.void=1,
    (b,t,a,d,g)=>g.pending=false,(b,t,a,d,g)=>g.changed=false,(b,t,a,d,g)=>g.source='脚本',
    (b,t,a,d,g)=>g.signer='x'.repeat(13),(b,t,a,d,g)=>g.time='2027-02-29T18:25:00+08:00',
    (b,t,a,d,g)=>g.latestChange.kind='void',(b,t,a,d,g)=>g.latestChange.previous='X2',
    (b,t,a,d,g)=>g.latestChange.by='管理员',(b,t,a,d,g)=>g.latestChange.at='2001-01-01T00:00:00+08:00',
    (b,t,a,d,g)=>g.latestChange.key='private',
    (b,t)=>t.calendar.id=t.id,(b,t)=>t.calendar.roster[1]=t.calendar.roster[0],
    (b,t)=>t.calendar.roster.pop(),(b,t)=>t.calendar.rounds[0].pairs[0].reverse(),
    (b,t)=>t.calendar.rounds[0].bye=null,(b,t)=>t.calendar.rounds[1].day='2029-01-01',
    (b,t)=>t.calendar.rounds[1].extra='extra',(b,t)=>t.calendar.rounds[1].pairs[0][0]='unknown'
  ]){
    const data=structuredClone(body),term=data.snapshot.term;
    mutate(data,term,term.teams[0],term.desks[0],term.desks[0].games[0]);
    await s.restore(data,400);
  }
  await s.restore('{"__proto__":{"admin":true},'+JSON.stringify(body).slice(1),400);
  await s.restore(' '.repeat(2000001),413);
  assert.equal(s.payload(s.id),old);
  assert.equal((await s.read()).rev,rev);
  assert.equal(s.terms(),1);assert.equal(s.receipts(),count);
});

test('mid-batch failure and forced term primary-key collision roll back the catalog, payload and receipt',async t=>{
  const s=session(t),before=await s.read(),backup=await s.backup(before.term.id);
  const body=request(before.rev,backup),old=s.payload(before.selected);
  s.env.DB.failAt=2;
  await s.restore(body,503);
  delete s.env.DB.failAt;
  assert.deepEqual(await s.read(),before);
  const prepare=s.env.DB.prepare;
  s.env.DB.prepare=sql=>{
    const statement=prepare(sql);
    if(sql.startsWith('INSERT INTO sgs_terms(')){
      const bind=statement.bind;
      statement.bind=(_id,payload,tx)=>bind(before.selected,payload,tx);
    }
    return statement;
  };
  await s.restore(body,503);
  s.env.DB.prepare=prepare;
  assert.deepEqual(await s.read(),before);
  assert.equal(s.payload(before.selected),old);
  assert.equal(s.terms(),1);assert.equal(s.receipts(),0);
  const restored=await s.restore(body);
  assert.deepEqual(restored.term.teams,[]);
  assert.deepEqual(restored.term.desks,[]);
  assert.equal(restored.selected,before.selected);
  assert.equal(s.terms(),2);assert.equal(s.receipts(),1);
});

test('200-team 199-round draw migrates above the regular request cap without relaxing normal writes',async t=>{
  const from=session(t),to=session(t),id=(await from.read()).selected;
  await from.write(id,{op:'teams',teams:roster(100)});
  const added=await from.write(id,{op:'teams',teams:roster(200).slice(100)});
  await from.write(id,{op:'plan',day,roster:added.term.teams.map(x=>x.id)});
  const backup=await from.backup(id);
  const req=request((await to.read()).rev,backup);
  assert.ok(Buffer.byteLength(JSON.stringify(req))>128*1024);
  await to.api('write',req,413);
  const result=await to.restore(req);
  assert.equal(result.term.calendar.rounds.length,199);
  assert.equal(result.term.calendar.rounds[0].pairs.length,100);
  assert.deepEqual(normalized(result.term),normalized(backup.term));
});
