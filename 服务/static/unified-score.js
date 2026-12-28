'use strict';
// A projection of the event log. Never persist a derived rank, total or displayed rounding.
const SGSScore=(()=>{
  const titles={gd:'掼蛋',tx:'德州'};
  const status={open:'进行中',submitted:'待复核',confirmed:'已确认',hold:'冻结',void:'已作废'};
  const sum=xs=>xs.reduce((a,b)=>a+b,0);
  const mean=xs=>xs.length?sum(xs)/xs.length:null;
  function guard(test,reason){if(!test)throw Error(reason)}
  function checkChips(chips,n){
    guard(Array.isArray(chips)&&chips.length===n&&n>=4&&n<=8,'请逐座核对，德州为 4–8 人。');
    guard(chips.every(c=>Number.isInteger(c)&&c>=0&&c<=400*n&&c%10===0),'余额必须是非负的 10 的倍数。输光填 0。');
    const delta=sum(chips)-400*n;
    guard(delta===0,'总计 '+sum(chips)+'，比应有的 '+400*n+(delta>0?' 多 ':' 少 ')+Math.abs(delta)+' 点。请先清点。');
  }
  function readChips(values,n,net=false){
    if(net)guard(values.every(x=>Number.isInteger(x)&&x>=-400&&x<=400*(n-1)&&x%10===0),
      '每人本段净赢须为 10 的倍数，输光填 −400。');
    const chips=values.map(x=>net?x+400:x);
    if(net&&sum(values)!==0)throw Error('本段净赢合计 '+sum(values)+'，应为 0。请先清点。');
    checkChips(chips,n);
    return chips;
  }
  // Only volunteers can be assigned to either game. No automatic substitution or waitlisting.
  function txOptions(gd,tx,flex){
    if(![gd,tx,flex].every(x=>Number.isInteger(x)&&x>=0)||gd+tx+flex===0)return [];
    return [0,4,5,6,7,8].filter(n=>n>=tx&&n<=tx+flex&&(gd+tx+flex-n)%4===0);
  }
  // Replay completed hands locally. Each row contains the seats eliminated at the end of that hand.
  function blinds(n,first,rows){
    guard(Number.isInteger(n)&&n>=4&&n<=8&&Number.isInteger(first)&&first>=0&&first<n&&
      Array.isArray(rows)&&rows.length<=100,'请核对首个大盲和手数。');
    const alive=new Set(Array.from({length:n},(_,i)=>i)),paid=new Set();
    function step(i,dir){
      do{i=(i+n+dir)%n}while(!alive.has(i));
      return i;
    }
    let big=first,last=null;
    for(const out of rows){
      guard(Array.isArray(out)&&alive.size>1&&out.length<alive.size&&
        new Set(out).size===out.length&&out.every(i=>alive.has(i)),'请核对本手出局人选，至少要有一人留在桌上。');
      last=big;paid.add(big);
      out.forEach(i=>alive.delete(i));
      big=alive.size>1?step(last,1):null;
    }
    const small=big===null?null:step(big,-1);
    return {big,small,dealer:alive.size>2?step(small,-1):small,
      nextFirst:last===null?null:(last+1)%n,alive:[...alive],missed:[...alive].filter(i=>!paid.has(i)).length};
  }
  function phase(u){
    const last=u.season?.at(-1),review=last?.op==='uReview',sealed=last?.op==='uSeal';
    return {review,sealed,locked:review||sealed,title:review?'公示中':sealed?'已封榜':'进行中',
      due:review?Date.parse(last.at)+48*3600000:null};
  }
  function guandan(rounds){
    guard(rounds.length<=4&&rounds.every(r=>/^[AB][234]$/.test(r)),'掼蛋赛果不完整。');
    const a=sum(rounds.map(r=>r[0]==='A'?10-Number(r[1]):Number(r[1])+1));
    const b=rounds.length*11-a,d=2.5*(a-b);
    return {a,b,scores:rounds.length===4?[50+d,50+d,50-d,50-d]:null};
  }
  function texas(upper,lower){
    const n=upper.length;
    checkChips(upper,n); checkChips(lower,n);
    const net=upper.map((x,i)=>x+lower[i]-800);
    const P=sum(net.filter(x=>x>0)),M=Math.max(...net.map(Math.abs));
    const D=10+Math.max(60,(P+M)/2),K=12+4*n;
    return {P,M,D,K,net,scores:net.map(x=>50+K*x/D)};
  }
  function result(m){
    if(m.game==='gd')return guandan(m.rounds);
    for(const r of m.rounds)checkChips(r.chips,m.players.length);
    return m.rounds.length===2?texas(m.rounds[0].chips,m.rounds[1].chips):{scores:null};
  }
  function ranked(rows,value){
    let rank=0,last;
    return rows.slice().sort((a,b)=>value(b)-value(a)).map((v,i)=>{
      if(!i||Math.abs(value(v)-last)>1e-9){rank=i+1;last=value(v)}
      return {...v,rank};
    });
  }
  function board(u){
    const people=new Map(u.players.map(p=>[p.id,{...p,events:[],gd:[],tx:[],slots:0,pending:0,points:[]}]));
    const details=[],audit=[];
    for(const m of u.matches){
      const calc=result(m);
      guard(m.status!=='confirmed'||!!calc.scores,'已确认的比赛缺少赛果。');
      m.players.forEach((id,i)=>{
        const p=people.get(id),penalty=m.penalties.includes(id);
        const value=penalty&&['void','confirmed'].includes(m.status)?0:m.status==='confirmed'?calc.scores[i]:null;
        let use='不计';
        if(m.official&&(m.status!=='void'||penalty)){
          const count=++p.slots<=u.target;
          use=!count?'超额':value===null?'待核':'计入';
          if(value!==null){
            p[m.game].push(value);
            if(count)p.points.push(value);
          }else if(count)p.pending++;
        }
        p.events.push({m,i,use,value});
        details.push([m.day,m.number,titles[m.game],m.official?'正式':'交流',status[m.status],i+1,p.name,value,use,
          penalty?'是':'',m.game==='gd'?m.rounds.join(' '):'',m.rounds[0]?.chips?.[i],m.rounds[1]?.chips?.[i],
          calc.net?.[i],m.signer,m.reviewer,m.id,id,
          m.rounds[0]?.duration,m.rounds[0]?.firstOut,m.rounds[1]?.duration,m.rounds[1]?.firstOut,
          m.rounds[0]?.hands,m.rounds[0]?.wait,m.rounds[0]?.missed,
          m.rounds[1]?.hands,m.rounds[1]?.wait,m.rounds[1]?.missed,m.sequence]);
      });
      m.log.forEach((a,i)=>audit.push([m.id,i+1,a.at,a.op,a.by,a.reviewer||'',a.reason]));
    }
    u.season?.forEach((a,i)=>{
      if(a.by)audit.push(['学期',i+1,a.at,a.op,a.by,a.reviewer||'',a.reason]);
    });
    const all=[...people.values()];
    for(const p of all){
      p.n=p.points.length;
      p.score=p.n?1000+sum(p.points.map(s=>s-50))/Math.sqrt(p.n):1000;
      p.group=p.n===u.target?'正式榜':p.n>=4?'暂排名':'未上榜';
    }
    const rows=['正式榜','暂排名','未上榜'].flatMap(group=>
      ranked(all.filter(p=>p.group===group),p=>p.score).map(p=>group==='未上榜'?{...p,rank:null}:p));
    const singles=game=>ranked(all.filter(p=>p[game].length),p=>mean(p[game]));
    return {rows,details,audit,people,singles,stage:phase(u).title};
  }
  // Each player's result has equal weight. Split only between activity days so that a
  // participant or a table from a single session cannot straddle the validation boundary.
  function calibration(sample){
    const days=new Map();
    for(const m of sample){
      const day=days.get(m.day)||{gd:0,tx:0,gd2:0,tx2:0,seats:0};
      day[m.game]++;day[m.game+'2']+=sum(result(m).scores.map(v=>(v-50)**2));
      if(m.game==='tx')day.seats+=m.players.length;
      days.set(m.day,day);
    }
    const total={gd:0,tx:0,gd2:0,tx2:0,seats:0},early={...total};
    const keys=Object.keys(total),spread=t=>({gd:t.gd?Math.sqrt(t.gd2/(4*t.gd)):0,tx:t.seats?Math.sqrt(t.tx2/t.seats):0});
    const coefficient=s=>s.gd&&s.tx?Math.min(50/44,s.gd/s.tx):null;
    for(const d of days.values())for(const k of keys)total[k]+=d[k];
    const full=spread(total),factor=total.gd>=30&&total.tx>=30?coefficient(full):null;
    let validation=null,best=Infinity;
    if(factor!==null)for(const day of [...days.keys()].sort()){
      for(const k of keys)early[k]+=days.get(day)[k];
      const late=Object.fromEntries(keys.map(k=>[k,total[k]-early[k]]));
      if(early.gd<20||early.tx<20||late.gd<10||late.tx<10)continue;
      // Choose the split using counts alone, never the performance in the held-out data.
      const distance=Math.abs(early.gd/total.gd-2/3)+Math.abs(early.tx/total.tx-2/3);
      if(distance>=best)continue;
      best=distance;
      const k=coefficient(spread(early)),test=spread(late);
      validation=k&&test.tx&&test.gd?{day,k,gd:late.gd,tx:late.tx,before:Math.abs(test.gd-test.tx),
        after:Math.abs(test.gd-k*test.tx)}:null;
    }
    return {factor,full,validation};
  }
  function diagnostics(u){
    const sample=u.matches.filter(m=>m.official&&m.status==='confirmed'&&!m.penalties.length);
    const groups=[0,4,5,6,7,8].map(size=>{
      const matches=sample.filter(m=>size?m.game==='tx'&&m.players.length===size:m.game==='gd');
      const values=matches.flatMap(m=>result(m).scores);
      const spread=values.length?Math.sqrt(mean(values.map(v=>(v-50)**2))):0;
      const missed=matches.filter(m=>m.rounds.some(x=>x.missed>0)).length;
      const longWait=matches.filter(m=>m.rounds.some(x=>x.wait>10)).length;
      return {size,count:matches.length,spread,missed,longWait};
    });
    const gd=groups[0],tx=sum(groups.slice(1).map(g=>g.count));
    const {factor,full,validation}=calibration(sample);
    const pairs=new Map();
    for(const m of sample.filter(m=>m.game==='gd')){
      for(const ids of [m.players.slice(0,2),m.players.slice(2)]){
        const pair=ids.sort().join('/');
        pairs.set(pair,1+(pairs.get(pair)||0));
      }
    }
    const repeat=Math.max(0,...pairs.values());
    return {groups,tx,gd:gd.count,factor,full,validation,repeat,
      payload:{kind:'unified',groups:groups.map(g=>[g.size,g.count,Math.round(100*g.spread),g.missed,g.longWait]),repeat}};
  }
  return {titles,status,mean,checkChips,readChips,txOptions,blinds,phase,guandan,texas,result,board,diagnostics};
})();
