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
          m.rounds[0]?.duration,m.rounds[0]?.firstOut,m.rounds[1]?.duration,m.rounds[1]?.firstOut]);
      });
      m.log.forEach((a,i)=>audit.push([m.id,i+1,a.at,a.op,a.by,a.reviewer||'',a.reason]));
    }
    const all=[...people.values()];
    for(const p of all){
      p.n=p.points.length;
      p.score=p.n?1000+sum(p.points.map(s=>s-50))/Math.sqrt(p.n):1000;
      p.group=p.n===u.target?'正式榜':p.n>=4?'暂排名':'未上榜';
    }
    const rows=['正式榜','暂排名','未上榜'].flatMap(group=>
      ranked(all.filter(p=>p.group===group),p=>p.score).map(p=>group==='未上榜'?{...p,rank:null}:p));
    const singles=game=>ranked(all.filter(p=>p[game].length),p=>mean(p[game]));
    return {rows,details,audit,people,singles};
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
    const factor=gd.count>=30&&tx>=30&&gd.spread>0?Math.min(50/44,gd.spread/Math.sqrt(875/3)):null;
    const pairs=new Map();
    for(const m of sample.filter(m=>m.game==='gd')){
      for(const ids of [m.players.slice(0,2),m.players.slice(2)]){
        const pair=ids.sort().join('/');
        pairs.set(pair,1+(pairs.get(pair)||0));
      }
    }
    const repeat=Math.max(0,...pairs.values());
    return {groups,tx,gd:gd.count,factor,repeat,
      payload:{kind:'unified',groups:groups.map(g=>[g.size,g.count,Math.round(100*g.spread),g.missed,g.longWait]),repeat}};
  }
  return {titles,status,mean,checkChips,guandan,texas,result,board,diagnostics};
})();
