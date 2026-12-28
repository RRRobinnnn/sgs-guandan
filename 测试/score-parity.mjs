// No service, credentials or network. Exercise the exact browser scorer, D1 replay
// and local Python workbook projection against the same reproducible event streams.
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const {snapshotUnified,unifiedMatch,unifiedAdvance,SGSScore:S}=runInNewContext(
  read('联机引擎/engine.mjs').replace(/^export /gm,'')+read('云服务/snapshot.mjs')+read('服务/static/unified-score.js')+
  '\n({snapshotUnified,unifiedMatch,unifiedAdvance,SGSScore})',{TextEncoder,crypto:globalThis.crypto});
const random=seed=>n=>(seed=48271*seed%2147483647)%n;
const outcomes=['A2','B2','A3','B3','A4','B4'];
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,JSON.stringify({a,b}));

test('all 1,296 four-hand Guandan records have the expected distribution',()=>{
  const samples=[];
  for(let i=0;i<1296;i++){
    const r=Array.from({length:4},(_,j)=>outcomes[Math.floor(i/6**j)%6]);
    const sign={A2:5,A3:3,A4:1,B2:-5,B3:-3,B4:-1};
    const {a,b,scores}=S.guandan(r);
    assert.equal(a+b,44);
    assert.equal(scores[0],50+2.5*r.reduce((d,k)=>d+sign[k],0));
    assert.equal(scores[0],scores[1]);assert.equal(scores[2],scores[3]);
    assert.equal(S.mean(scores),50);samples.push(scores[0]);
  }
  close(S.mean(samples.map(v=>(v-50)**2)),875/3);
  assert.equal(Math.min(...samples),0);assert.equal(Math.max(...samples),100);
});
test('400 chips per player fit the club inventory, even with eight seats',()=>{
  for(let n=4;n<=8;n++){
    const inventory=[40,20,20,20];
    for(let i=0;i<n;i++){
      const pack=i<6?[4,3,2,2]:[3,1,1,3];
      assert.equal(pack.reduce((x,c,j)=>x+c*[10,20,50,100][j],0),400);
      pack.forEach((c,j)=>inventory[j]-=c);
    }
    assert.ok(inventory.every(x=>x>=0));
    if(n===8)assert.deepEqual(inventory,[10,0,6,2]);
  }
});
test('50,000 seeded chip-conserving tables, strict monotonicity, reference example and malformed totals',()=>{
  const next=random(85170492);
  const example=S.texas([520,440,360,280],[460,420,380,340]);
  assert.equal(example.D,220);
  assert.equal(example.scores.map(x=>x.toFixed(2)).join(','),'72.91,57.64,42.36,27.09');
  for(const bad of [[400,400,400,390],[401,399,400,400],[-10,410,400,400],[400,400,400],[400,400,400,400,0,0,0,0,0]]){
    assert.throws(()=>S.texas(bad,bad));
  }
  const row=nums=>S.texas(nums.map(x=>x+400),nums.map(()=>400)).scores[0];
  assert.ok(row([300,-200,-40,-30,-20,-10])>row([200,-100,-40,-30,-20,-10]));
  for(let n=4;n<=8;n++){
    const distribution=()=>{
      const chips=Array(n).fill(400);
      for(let j=0;j<4*n;j++){
        const a=next(n),b=next(n),step=10*next(1+chips[a]/10);
        chips[a]-=step;chips[b]+=step;
      }
      return chips;
    };
    for(let i=0;i<10000;i++){
      const a=distribution(),b=distribution();
      const {scores,net,D,K}=S.texas(a,b);
      close(S.mean(scores),50);
      assert.equal(K,12+4*n);
      assert.ok(scores.every((v,k)=>Math.abs(v-50)<K&&D>Math.abs(net[k])&&(net[k]!==0||v===50)));
      const pay=a.findIndex(x=>x>0),receive=(pay+1+next(n-1))%n;
      a[pay]-=10;a[receive]+=10;
      const changed=S.texas(a,b).scores;
      assert.ok(changed[pay]<scores[pay]&&changed[receive]>scores[receive]);
    }
  }
});
test('a held early match cannot be replaced by a better later match, ties and penalties survive',()=>{
  const players=['a','b','c','d'].map(id=>({id,name:id}));
  const matches=['hold','confirmed','confirmed','confirmed','confirmed'].map((status,i)=>({
    id:i,day:'2026-10-0'+(i+1),game:'gd',official:true,players:players.map(p=>p.id),
    rounds:Array(4).fill(i?'A2':'B2'),status,log:[],penalties:[]
  }));
  const board=()=>S.board({target:4,players,matches});
  let first=board().people.get('a');
  assert.equal(first.pending,1);assert.equal(first.n,3);assert.equal(first.gd.length,4);
  assert.equal(first.events.at(-1).use,'超额');
  matches[0].status='confirmed';first=board().people.get('a');
  assert.equal(first.score,1050);assert.equal(first.group,'正式榜');
  assert.equal(board().rows.map(r=>r.rank).join(','),'1,1,3,3');
  matches[0].status='void';matches[0].penalties=['a'];
  assert.equal(board().people.get('a').score,1050);assert.equal(board().people.get('b').score,1100);
  matches[0].penalties=[];matches[4].official=false;
  assert.equal(board().people.get('a').n,3);
});
test('9 seasons, 1,260 matches, every ranking, raw result, time and audit cell agrees between JS and Python',t=>{
  const next=random(113085),id=i=>i.toString(16).padStart(16,'0');
  const players=Array.from({length:50},(_,i)=>({id:id(i),name:'测试席'+i}));
  const roster=new Set(players.map(p=>p.id)),seasons=[];
  for(let k=0;k<9;k++){
    const u={schema:1,target:k+4,players,matches:[]};
    for(let i=0;i<140;i++){
      const day=new Date(Date.UTC(2028,1,28+i)).toISOString().slice(0,10),at=day+'T15:00:00+08:00';
      const game=next(2)?'gd':'tx',n=game==='gd'?4:4+next(5),start=next(50);
      const ids=Array.from({length:n},(_,j)=>id((j+start)%50)),official=next(10)!==0;
      const m=unifiedMatch({day,number:1,game,players:ids,official,minutes:40,slow:false,by:'甲'},roster,id(i+100),at,false,i+1);
      const act=(op,b={})=>unifiedAdvance(m,{op,version:m.version,by:'甲',reason:'核对',...b},at);
      const round=()=>{
        if(game==='gd')return outcomes[next(6)];
        const chips=Array(n).fill(0),seated=n-next(2);
        for(let j=0;j<40*n;j++)chips[next(seated)]+=10;
        const r={chips,hands:1+next(50),wait:next(41),missed:next(n+1)};
        if(next(2)){
          r.duration=1+next(1800);
          if(chips.includes(0))r.firstOut=1+next(r.duration);
        }
        return r;
      };
      const both={reviewer:'乙',penalties:official?ids.slice(0,next(n+1)):[]};
      act('uRound',{round:round()});
      if(next(10)!==0){
        if(next(3)===0)act('uCorrect',{rounds:next(2)?[]:[round()]});
        while(m.rounds.length<(game==='gd'?4:2))act('uRound',{round:round()});
        act('uConfirm',{by:'乙'});
        if(official&&next(4)===0)act('uPenalty',both);
        if(next(8)===0){
          act('uVoid',both);
          if(next(3)===0){act('uRestore');act('uResume');act('uConfirm',{by:'乙'})}
        }else if(next(5)===0){
          act('uHold');
          if(next(2)){act('uResume');if(next(2))act('uConfirm',{by:'乙'})}
        }
      }
      u.matches.push(m);
    }
    const restored=snapshotUnified(JSON.parse(JSON.stringify(u)));
    const {rows,details,audit}=S.board(restored);
    const summary=rows.map(p=>[p.group,p.rank,p.name,p.score,p.n,p.pending,u.target,p.gd.length,S.mean(p.gd),p.tx.length,S.mean(p.tx),p.id]);
    seasons.push([u,[summary,details,audit]]);
  }
  const script=fileURLToPath(new URL('score-parity.py',import.meta.url));
  const result=spawnSync(process.env.SGS_QA_PY||process.env.PYTHON||'python3',['-I','-B',script],{input:JSON.stringify(seasons),encoding:'utf8'});
  assert.equal(result.status,0,String(result.error||result.stderr));
  t.diagnostic(result.stdout.trim());
});
