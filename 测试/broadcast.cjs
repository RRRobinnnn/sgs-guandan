'use strict';
module.exports=async({p,build,tap,it,modal,cancel,nav,confirm,field,settle,snap,call,assert,log,fs,path,work,args})=>{
  await tap(p,'scene');
  await p.evaluate(async()=>{
    const ds=todayDesks();
    await write({op:'batch',desk:ds[0].id,version:0,results:['A2','A4','B3','A4','B2']});
    const m=selectedDesk();
    await write({op:'void',desk:m.id,version:m.version,game:m.games[1].id});
    await write({op:'batch',desk:ds[1].id,version:0,results:['A2','B2']});
  });
  const snapshot=()=>p.evaluate(()=>JSON.stringify([state.rev,T]));
  const before=await snapshot();
  const scene=async(name)=>snap(p,'stage-'+name);
  const score=async(a,b)=>{
    await p.locator('.castRoom').waitFor();
    assert.deepEqual(await p.locator('.castSide strong').allTextContents(),[String(a),String(b)]);
    assert.equal(await p.locator('.castRoom .stageSet video').count(),0);
    assert.equal(await p.locator('[data-action=edit],[data-action=winner],.inviteNames,.names,.rosterBig').count(),0);
  };
  const goto=(at)=>tap(p,'projectScope','[data-value='+at+']');
  await tap(p,'project');await p.locator('.theatreView').waitFor();await scene('ranking');
  await goto('tables');await scene('tables');await tap(p,'watchDesk');await score(21,23);
  assert.equal(await p.locator('.castStop').count(),4);
  assert.match(await p.locator('.castSign b').innerText(),/B 队反超 2 分/);
  await scene('live');await tap(p,'castMovie');await score(8,3);
  await p.keyboard.press('ArrowRight');await score(12,10);
  await tap(p,'castJump','[data-step="3"]');await score(18,15);
  await p.setViewportSize({width:1030,height:680});await scene('compact');
  await p.keyboard.press('ArrowRight');await score(21,23);
  await p.setViewportSize({width:1420,height:900});await scene('review');
  await tap(p,'castLive');await score(21,23);await goto('tables');
  await p.locator('.castLink').nth(1).click();await score(11,11);
  assert.match(await p.locator('.castSign b').innerText(),/追平/);
  await p.keyboard.press('Escape');
  await tap(p,'deskMenu');await tap(modal(p),'watchDesk');await score(21,23);
  assert.equal(await snapshot(),before);
  await tap(p,'castJump','[data-step="2"]');await score(12,10);
  await p.evaluate(async()=>{
    const m=getDesk(broadcast.id);
    const r=await api('write',{term:T.id,req:uid(),op:'edit',desk:m.id,version:m.version,game:m.games[4].id,result:'A2'});
    accept(r);render();
  });
  await score(26,18);assert.match(await p.locator('.castSign span').innerText(),/更新/);
  assert.equal(await it(p,'castLive').isVisible(),false);
  await p.keyboard.press('Escape');await tap(p,'closeDesk');await tap(modal(p),'closeNow');
  await settle(p);await tap(p,'watchDesk');
  await score(8,3);await tap(p,'castLive');await score(26,18);
  await p.keyboard.press('Escape');await tap(p,'scene');await p.locator('.rail').waitFor();
  assert.equal(await p.locator('[data-action=watchDesk]').count(),0);
  if(args.includes('--movie')){
    const live=await build(1420,900,false,true);
    await tap(live,'scene');await tap(live,'project');await tap(live,'projectScope','[data-value=tables]');
    await live.locator('.castLink').first().click();
    await live.locator('.castTable .scorerReady .venueCanvas').waitFor();
    await tap(live,'castMovie');
    await live.waitForFunction(()=>broadcast.cursor===1&&!!document.querySelector('.castTable .scorerReady canvas'));
    await tap(live,'castMovie');assert.match(await live.locator('.onAir').innerText(),/暂停/);
    await tap(live,'castMovie');
    await live.waitForFunction(()=>broadcast.cursor>=2&&!!document.querySelector('.castTable .scorerReady canvas'));
    await live.waitForFunction(()=>document.querySelector('.onAir').textContent.includes('结束'),null,{timeout:7200});
    await live.close();
  }
};
