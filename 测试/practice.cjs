'use strict';
module.exports=async({p,build,tap,it,modal,cancel,nav,confirm,field,settle,snap,call,assert,log,fs,path,work,args})=>{
  const before=await p.evaluate(()=>JSON.stringify(T));
  const tests=await p.evaluate(()=>{
    const rows=[{team:{id:'u'},points:24,n:4,rank:2},{team:{id:'v'},points:27,n:5,rank:1},{team:{id:'w'},points:20,n:4,rank:3}];
    let qty=0,nodes=0;
    for(const f of [4,5,6]){
      const earn={A2:[f+3,3],A3:[f+2,4],A4:[f+1,5],B2:[3,f+3],B3:[4,f+2],B4:[5,f+1]};
      function expand(events,x,y){
        const trial=trialResult(rows,'u','v',events,f);
        const ds=new Set();
        if(events.length===4){qty++;ds.add(x-y)}
        else for(const [k,v] of Object.entries(earn))for(const d of expand([...events,k],x+v[0],y+v[1]))ds.add(d);
        const r=[x,y].map(q=>1+[x,y,20].filter(j=>j>q).length);
        if(trial.margins.join()!=[...ds].sort((u,v)=>u-v).join()||trial.ranks.join()!=r.join()||
          trial.total.join()!=[x,y].join()||Math.abs(trial.split.reduce((a,b)=>a+b)+3)>1e-10)throw Error('independent arithmetic mismatch');
        nodes++;return ds;
      }
      expand([],24,27);
    }
    return {qty,nodes};
  });
  assert.equal(tests.qty,3888);assert.equal(tests.nodes,4665);console.log(tests);
  await tap(p,'scene');await tap(p,'deskMenu');await tap(modal(p),'rehearse');
  const d=modal(p);
  const choose=code=>tap(d,'trialPick','[data-code='+code+']');
  await choose('A2');await choose('B3');
  await snap(p,'trial-two');await d.locator('summary').click();await choose('A4');await choose('B2');
  const trialScore=()=>d.locator('.forecastSide strong').allTextContents();
  assert.deepEqual(await trialScore(),['47','43']);
  assert.equal(await d.locator('.trialButtons .btn:disabled').count(),6);
  await snap(p,'trial-math');
  await tap(d,'trialSwap');assert.deepEqual(await trialScore(),['43','47']);
  await tap(d,'trialUndo');await tap(d,'trialClear');
  assert.deepEqual(await trialScore(),['20','26']);
  await d.locator('[name=trial-b]').selectOption({index:1});
  assert.equal(await d.locator('[name=trial-a]').inputValue(),await p.evaluate(()=>T.teams[0].id));
  await p.setViewportSize({width:1030,height:680});
  await choose('A4');await snap(p,'trial-compact');
  await tap(d,'trialExplain');
  await d.locator('[data-payload]').waitFor({state:'attached'});
  const payload=JSON.parse(await d.locator('[data-payload]').textContent());
  assert.equal(payload.scope,'term');assert.equal(payload.kind,'question');
  assert.ok(payload.question.includes('A 头游配末游'));assert.ok(!JSON.stringify(payload).includes('南风'));
  await cancel(p);
  await nav(p,'review');await tap(p,'rehearse');await choose('A2');
  await cancel(p);
  assert.equal(await p.evaluate(()=>JSON.stringify(T)),before);
  for(const names of [['A','B','C','D'],['1','2','丙','丁']]){
    await p.evaluate(names=>{
      window.origNames=T.teams.map(x=>x.name);
      T.teams.forEach((t,i)=>t.name=names[i]);trialBegin(T.teams[2].id,T.teams[3].id);
    },names);
    await choose('A4');await choose('B3');await tap(d,'trialExplain');
    await d.locator('[name=question]').fill('解释一下 '+names[2]+' 的情况');
    const q=JSON.parse(await d.locator('[data-payload]').textContent()).question;
    assert.ok(q.includes('A 是 T03，B 是 T04')&&q.includes('试填 2 局')&&q.includes('1 局 A 头游配末游')&&q.includes('积分差 A − B')&&q.endsWith('解释一下 T03 的情况'),q);
    await cancel(p);
    await p.evaluate(()=>T.teams.forEach((t,i)=>t.name=window.origNames[i]));
  }
  console.log('PASS: protected trial arithmetic and team codes with A/B and numeric team names');
  await tap(p,'rehearse');await choose('B2');
  await p.evaluate(async()=>{
    const d=T.desks.at(-1); const fresh=await api('write',{req:uid(),term:T.id,op:'add',desk:d.id,version:0,result:'B3'});
    accept(fresh);render();
  });
  assert.ok(await d.locator('.trialChanged').isVisible());
  assert.ok(await it(d,'trialExplain').isDisabled());await tap(d,'trialRefresh');
  assert.deepEqual(await p.evaluate(()=>trial.codes),['B2']);await cancel(p);
  await p.setViewportSize({width:1420,height:900});
  await nav(p,'home');await tap(p,'scene');await nav(p,'review');
  await tap(p,'rehearse');await choose('A4');await snap(p,'trial-flat');
};
