// Run from 开发 with node --test 测试/season-verdict.mjs. No service or persistent database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import {league} from '../联机引擎/engine.mjs';
import {isolated} from '../联机引擎/test-db.mjs';

const source=name=>readFileSync(new URL('../服务/static/'+name+'.js',import.meta.url),'utf8');
const S=runInNewContext(source('unified-score')+'\nSGSScore;');

// Intercept only the save dialog. Reopen both XLSX files without writing either to disk.
async function exported(state){
  const app=source('app'),part=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b));
  let base64;
  const ctx={window:{},native:true,state,T:state.term,SGSScore:S,TextEncoder,Blob,btoa,toast:()=>{},
    explain:assert.fail,api:async(path,body)=>{assert.equal(path,'native/save');base64=body.base64;return {done:true}}};
  runInNewContext([part('const seat =','let state,'),part('const points =','function toast('),source('cloud-export')].join('\n'),ctx);
  await ctx.window.exportClubXlsx();
  const script=`
import base64, io, json, sys, zipfile, xml.etree.ElementTree as ET
sys.path.insert(0,'.')
from league import excel
def read(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as book:
        assert book.testzip() is None
        def sheet(n):
            rows=ET.fromstring(book.read(f'xl/worksheets/sheet{n}.xml')).findall('.//{*}row')
            return [[''.join(c.itertext()) for c in row] for row in rows[2:]]
        return [sheet(n) for n in (4,5,6)]
term, encoded=json.load(sys.stdin)
print(json.dumps([read(base64.b64decode(encoded)),read(excel(term))]))`;
  return JSON.parse(execFileSync(process.env.SGS_QA_PY||process.env.PYTHON||'python3',['-IB','-c',script],{
    cwd:new URL('../服务/',import.meta.url),input:JSON.stringify([state.term,base64]),encoding:'utf8'}));
}

for(const target of [4,8])test(target+' matches, corrected last hand breaks a tie in standings and XLSX',async t=>{
  const {env,sql,owner}=isolated();
  t.after(()=>sql.close());
  let clock=Date.parse('2028-03-08T12:00:00+08:00');
  t.mock.method(Date,'now',()=>clock);
  async function call(path,body,status=200){
    const headers={'Content-Type':'application/json'};
    if(path!=='public')headers.authorization='Bearer '+owner;
    const response=await league(new Request('https://offline.invalid/api/'+path,{
      headers,method:body?'POST':'GET',body:JSON.stringify(body)}),env);
    const data=await response.json();
    assert.equal(response.status,status,body?.op+' '+(data.error||''));
    return data;
  }
  let state=await call('read');
  const command=(op,data={})=>({op,term:state.term.id,rev:state.rev,
    req:randomBytes(12).toString('hex'),by:'录分甲',...data});
  const save=async body=>{state=await call('write',body)};
  const match=i=>state.term.unified.matches[i];
  const act=(i,op,data)=>command(op,{match:match(i).id,version:match(i).version,...data});
  await save(command('uPlayers',{names:['合成一','合成二','合成三','合成四']}));
  if(target===4)await save(command('uTarget',{target}));
  assert.equal(state.term.unified.target,target);
  const players=state.term.unified.players.map(p=>p.id);
  for(let i=0;i<target;i++)await save(command('uOpen',{game:i?'gd':'tx',day:'2028-03-0'+(i+1),players,
    number:1,official:true,minutes:35,slow:false}));

  // Track IDs across the actual shuffle. Final seats net 0,0,+10,-10 at TX (K=28, D=70).
  const final=target-1,seats=match(final).players;
  const tx=chips=>({chips,hands:6,wait:0,missed:0});
  const draw=['A2','B2','A3','B3'],original=['A2','B2','A4','A2'],changed=['A2','B2','A4','B2'];
  const txEnd=match(0).players.map(id=>[400,400,410,390][seats.indexOf(id)]);
  const games=[[tx([400,400,400,400]),tx(txEnd)],...Array(target-2).fill(draw),original];
  let oldHand;
  for(const [i,game] of games.entries()){
    for(const round of game){
      const hand=act(i,'uRound',{round});
      await save(hand);
      if(i===final)oldHand=hand;
    }
    await save(act(i,'uConfirm',{by:'复核乙'}));
  }
  async function seal(){
    await save(command('uReview'));
    clock+=48*3600*1000;
    await save(command('uSeal',{reviewer:'复核乙'}));
  }
  async function check(net,first,results,corrections){
    const scores=net.map(d=>1000+d/Math.sqrt(target));
    const b=S.board(state.term.unified);
    for(const view of [state,await call('public')]){
      const board=S.board(view.term.unified);
      assert.equal(board.stage,'已封榜');
      assert.deepEqual(seats.map(id=>board.people.get(id).score),scores);
      assert.deepEqual(new Set(board.rows.filter(p=>p.group==='正式榜'&&p.rank===1).map(p=>p.id)),new Set(first));
      assert.deepEqual(new Map(board.rows.map(p=>[p.id,p.rank])),new Map(b.rows.map(p=>[p.id,p.rank])));
    }
    for(const [rank,details,log] of await exported(state)){
      assert.equal(rank.length,4);
      for(const [i,p] of b.rows.entries()){
        const row=rank[i];
        assert.deepEqual([row[11],row[2],row[0],+row[1],+row[3],+row[4],row[5],row[12]],
          [p.id,p.name,'正式榜',p.rank,p.score,target,'0','已封榜']);
      }
      assert.equal(details.length,4*target);
      assert.deepEqual(details.filter(r=>r[16]===match(final).id).map(r=>[r[17],r[10],+r[7],r[8]]),
        seats.map((id,i)=>[id,results.join(' '),b.people.get(id).points[final],'计入']));
      assert.equal(log.filter(r=>r[3]==='uCorrect').length,corrections);
      assert.deepEqual(log.filter(r=>r[0]==='学期').map(r=>r[3]),corrections?
        ['uReview','uSeal','uReopen','uReview','uSeal']:['uReview','uSeal']);
    }
  }
  // Each intervening 22:22 draw contributes zero above baseline. The last hand changes 25:19 to 20:24.
  // TX offsets [0,0,4,-4] plus GD offsets [+15,+15,-15,-15] or [-10,-10,+10,+10].
  await seal();
  await check([15,15,-11,-19],seats.slice(0,2),original,0);
  await save(command('uReopen',{reviewer:'复核乙',reason:'核对末局'}));
  const correction=act(final,'uCorrect',{by:'更正丙',reason:'末局头游方录反',rounds:changed});
  await save(correction);
  assert.equal(match(final).status,'submitted');
  assert.equal(match(final).reviewer,'');
  assert.deepEqual(match(final).log.at(-1).before.rounds,original);
  const pending=S.board(state.term.unified).rows;
  assert.equal(pending.length,4);
  assert.ok(pending.every(p=>p.n===target-1&&p.pending===1&&p.group===(target===4?'未上榜':'暂排名')));
  await call('write',command('uReview'),409);
  const confirm=act(final,'uConfirm',{by:'复核乙'});
  await save(confirm);
  for(const body of [oldHand,correction,confirm])assert.deepEqual(await call('write',body),state);
  await call('write',{...correction,rounds:original},409);
  assert.deepEqual(await call('read'),state);
  await seal();
  await check([-10,-10,14,6],[seats[2]],changed,1);
});
