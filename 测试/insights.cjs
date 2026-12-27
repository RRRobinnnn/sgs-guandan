'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = require.resolve('../服务/static/insights.js');
const {analyze,pair} = require(source);
const sandbox = {window:{}};
vm.runInNewContext(fs.readFileSync(source,'utf8'),sandbox);
const team = n => 'team-'+n;
const make = (n,first=5) => ({teams:Array.from({length:n},(_,i)=>({id:team(i+1),name:'私有测试队名'})),first,desks:[]});
const date = i => '2026-09-'+String(i).padStart(2,'0');
function desk(day,number,a,b,results) {
  return {day:date(day),number,a:team(a),b:team(b),
    games:results.map((r,i)=>({result:r.replace('!',''),void:r.startsWith('!'),
      time:date(day)+'T16:30:'+String(i%60).padStart(2,'0')+'+08:00'}))};
}
const sample = make(5,4);
sample.teams[0].retired=true;
sample.desks.push(desk(2,2,3,1,['B3']),desk(1,1,1,3,['!A2','A4','B2']),
                  desk(2,1,2,4,['A4']),desk(3,2,2,1,['!B3']),desk(4,3,2,3,[]));
const original = structuredClone(sample);
const facts=analyze(sample);
assert.deepEqual(facts,{
  ids:[1,2,3,4,5].map(team),
  totals:[[3,1,16,3,1,1,1,1,2,1,0,0],[1,2,14,3,1,1,1,2,2,0,1,1],
          [2,3,5,1,0,1,0,1,1,0,0,1],[4,3,5,1,0,1,0,0,1,0,0,0]],
  meetings:[[1,3,3,1,1,1,14,16],[2,4,1,0,1,0,5,5]],
  chronology:[[1,1,2,8,8,2],[1,3,2,12,12,1],[2,1,1,6,14,2],[2,2,1,5,5,3],
              [2,3,1,4,16,1],[2,4,1,5,5,3]],
  swings:[[1,1,2,1,3,4,0,1,0,1],[1,1,3,1,3,-2,1,2,1,1],[2,1,1,2,4,4,0,3,0,3]],
  dates:[date(1),date(2)],games:4
});
assert.equal(JSON.stringify(facts),JSON.stringify(sandbox.window.LeagueFacts.analyze(sample)));
assert.ok(!JSON.stringify(facts).includes('私有测试队名'));
assert.deepEqual(analyze(sample,date(2)).swings,[[1,1,1,2,4,4,0,1,0,1],[1,2,1,3,1,-3,0,4,0,1]]);
assert.deepEqual(analyze(sample,date(3)),{ids:facts.ids,totals:[],meetings:[],chronology:[],swings:[],dates:[],games:0});
assert.deepEqual(pair(sample,[team(2),team(2),team(1),'unknown']),{pairs:[],bye:team(2)});
assert.deepEqual(pair(sample,[]),{pairs:[],bye:null});
assert.deepEqual(sample,original);
const tied = make(6);
tied.desks.push(desk(1,1,1,2,['A2']),desk(1,1,3,4,['B4']),desk(1,9,5,6,['A3']));
tied.desks[2].games[0].time=date(1)+'T08:29:59Z';
assert.deepEqual(analyze(tied).swings.map(s=>s.slice(3,6)),[[5,6,3],[1,2,2],[3,4,-4]]);
console.log('PASS | exact aggregate tables, original hand number, same-second order, browser export, no mutation');

// Independent literal scoring tables and a full ranking recomputation after each synthetic hand.
const prices = {4:[[7,3],[6,4],[5,5]],5:[[8,3],[7,4],[6,5]],6:[[9,3],[8,4],[7,5]]};
const variants = ['A2','A3','A4','B2','B3','B4'];
function points(first,result) {
  const p=prices[first][Number(result[1])-2];
  return result[0]==='A'?p:p.slice().reverse();
}
let seed=49;
const pick = n => (seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
function fill(term,count) {
  const n=term.teams.length;
  for(let i=0;i<count;i++) {
    const a=pick(n)+1,b=(a+pick(n-1))%n+1;
    const codes=Array.from({length:1+pick(5)},()=> (pick(9)===0?'!':'')+variants[pick(6)]);
    term.desks.push(desk(1+Math.floor(i/10),1+i%10,a,b,codes));
  }
  return term;
}
for(const first of [4,5,6]) {
  const term=fill(make(14,first),105), all=analyze(term);
  assert.equal(all.swings.length,16);
  const score=new Map(), expected=[], timeline=[];
  const place=no=>score.has(no)?[...score.values()].sort((a,b)=>b-a).indexOf(score.get(no))+1:0;
  const no=id=>term.teams.findIndex(t=>t.id===id)+1;
  let games=0;
  for(const [d,day] of all.dates.entries()){
    const local=analyze(term,day), desks=term.desks.filter(m=>m.day===day);
    const hands=desks.flatMap(desk=>desk.games.map((g,i)=>({g,i,desk}))).filter(x=>!x.g.void);
    hands.sort((x,y)=>x.i-y.i||x.desk.number-y.desk.number);
    assert.equal(local.games,hands.length);
    const today=new Map();
    games+=hands.length;
    for(const {g,i,desk:m} of hands){
      const a=no(m.a),b=no(m.b),r=place(a),s=place(b);
      const p=points(first,g.result);
      [a,b].forEach((k,j)=>{
        score.set(k,(score.get(k)||0)+p[j]);
        today.set(k,[...(today.get(k)||[]),p[j]]);
      });
      if(r!==place(a)||s!==place(b))
        expected.push([d+1,m.number,i+1,a,b,Number(g.result[1])*(g.result[0]==='A'?1:-1),r,place(a),s,place(b)]);
    }
    for(const k of [...today.keys()].sort((a,b)=>a-b)) {
      const values=today.get(k);
      timeline.push([d+1,k,values.length,values.reduce((a,b)=>a+b,0),score.get(k),place(k)]);
    }
  }
  assert.equal(all.games,games);
  assert.deepEqual(all.swings,expected.slice(-16));
  assert.deepEqual(all.chronology,timeline);
  for(const [k,r,p,n,w,d,l,h,days,h2,h3,h4] of all.totals) {
    assert.deepEqual([r,p,n,h,days],[place(k),score.get(k),w+d+l,h2+h3+h4,timeline.filter(t=>t[1]===k).length]);
    const meetings=all.meetings.filter(m=>m[0]===k||m[1]===k);
    assert.deepEqual([n,w,d,l,p],meetings.reduce((v,m)=>{
      const [i,,count,wins,draws,losses,small,big]=m;
      const values=i===k?[count,wins,draws,losses,small]:[count,losses,draws,wins,big];
      return v.map((x,j)=>x+values[j]);
    },[0,0,0,0,0]));
  }
  assert.equal(all.totals.reduce((v,r)=>v+r[2],0),games*(first+6));
}
console.log('PASS | independent replay across 315 desks, all score rules, latest 16 swings, day filter');

// Exhaust all partitions for small rosters without using the module's matching code or weights.
function* partitions(ids) {
  if (!ids.length) {yield [];return;}
  for(let j=1;j<ids.length;j++) {
    for(const tail of partitions(ids.filter((_,i)=>i!==0&&i!==j)))
      yield [[ids[0],ids[j]],...tail];
  }
}
function compare(a,b){
  for(let k=0;k<a.length;k++) if(Math.abs(a[k]-b[k])>1e-8)return a[k]-b[k];
  return 0;
}
function checkRoster(term){
  const ids=term.teams.map(t=>t.id), result=pair(term,ids);
  assert.deepEqual(pair(term,ids.slice().reverse()),result);
  const assigned=result.pairs.flat().concat(result.bye===null?[]:[result.bye]);
  assert.deepEqual(assigned.sort(),ids.slice().sort());
  assert.equal(result.pairs.length,Math.floor(ids.length/2));
  const active=term.desks.filter(m=>m.games.some(g=>!g.void));
  const stats=new Map(ids.map(id=>{
    const desks=active.filter(m=>[m.a,m.b].includes(id));
    const scores=desks.flatMap(m=>m.games.filter(g=>!g.void).map(g=>points(term.first,g.result)[m.a===id?0:1]));
    return [id,[desks.length,scores.length,scores.length?scores.reduce((a,b)=>a+b)/scores.length:5.5]];
  }));
  const byes=ids.length%2?ids:[null];
  if(result.bye) for(const id of byes)
    assert.ok(compare(stats.get(result.bye).slice(0,2),stats.get(id).slice(0,2))>=0);
  if(ids.length>9)return;
  function cost(bye,pairs){
    const v=bye?stats.get(bye):[0,0];
    let repeated=0,count=0,spread=0;
    for(const [a,b] of pairs){
      const x=active.filter(m=>(m.a===a&&m.b===b)||(m.a===b&&m.b===a)).length;
      if(x)repeated++;
      count+=x;
      spread+=Math.abs(stats.get(a)[2]-stats.get(b)[2]);
    }
    return [-v[0],-v[1],repeated,count,spread];
  }
  const actual=cost(result.bye,result.pairs);
  for(const bye of byes)for(const pairs of partitions(ids.filter(id=>id!==bye)))
    assert.ok(compare(actual,cost(bye,pairs))<=0);
}
for(let n=2;n<=9;n++)for(let i=0;i<8;i++)checkRoster(fill(make(n),i*4));
for(const n of [10,19,20,21,22,99,199,200])checkRoster(fill(make(n),104));
for(const n of [3,5,9,21]) {
  const term=make(n), ids=term.teams.map(t=>t.id);
  const byes=new Set();
  for(let i=0;i<n;i++) {
    const {pairs,bye}=pair(term,ids);
    byes.add(bye);
    for(const [a,b] of pairs)term.desks.push(desk(i+1,1,ids.indexOf(a)+1,ids.indexOf(b)+1,['A4']));
  }
  assert.equal(byes.size,n);
}
console.log('PASS | brute-force optimum in 64 small leagues, roster coverage through 200, bye rotation');
