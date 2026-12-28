'use strict';
// Exercise the shipping WebP/canvas scorer and cutaway without the old recording workspace.
module.exports=async({p,tap,it,modal,nav,assert,path,work})=>{
  const snapshot=()=>p.evaluate(()=>JSON.stringify([state.rev,T]));
  const capture=name=>p.screenshot({path:path.join(work,name+'.png')});
  const before=await snapshot();
  await tap(p,'scene');await tap(p,'cineOpen');
  const reel=p.locator('.recruitReel');
  await reel.waitFor();
  await tap(reel,'cinePlay');
  await p.locator('.recruitReel.paused').waitFor();
  for(const [i,t] of [1,6,13,19,24].entries()){
    await reel.locator('input').evaluate((node,value)=>{
      node.value=String(value);node.dispatchEvent(new Event('input',{bubbles:true}));
    },t);
    assert.equal(await reel.getAttribute('data-act'),String(i));
    if(i===1)await p.waitForFunction(()=>document.querySelector('#cutaway')?.readyState>=2);
    if(i===2||i===3)await reel.locator('canvas.venueCanvas').waitFor();
    await capture('scene-'+i);
  }
  await tap(reel,'cineReset');
  assert.equal(await reel.getAttribute('data-act'),'0');
  await p.keyboard.press('Escape');await reel.waitFor({state:'detached'});
  const angle=p.locator('.angleControl');
  await angle.press('ArrowRight');assert.notEqual(await angle.getAttribute('aria-valuenow'),'0');
  await angle.press('Enter');assert.equal(await angle.getAttribute('aria-valuenow'),'0');
  assert.equal(await snapshot(),before);
  for(const [result,a,b] of [['A2',8,3],['B3',12,10],['A4',18,15],['B2',21,23]]){
    await tap(p,'winner','[data-side='+result[0]+']');
    await tap(p,'result','[data-code='+result+']');
    await p.waitForFunction(n=>!document.body.classList.contains('writing')&&active(selectedDesk()).length===n,
      (a+b)/11);
    assert.deepEqual(await p.locator('.scoreNum').allTextContents(),[String(a),String(b)]);
  }
  await tap(p,'closeDesk');await tap(modal(p),'closeNow');
  await it(p,'watchDesk').waitFor();const finished=await snapshot();
  await tap(p,'watchDesk');await tap(p,'castJump','[data-step="3"]');
  assert.deepEqual(await p.locator('.castSide strong').allTextContents(),['18','15']);
  await tap(p,'castJump','[data-step="4"]');
  assert.deepEqual(await p.locator('.castSide strong').allTextContents(),['21','23']);
  assert.match(await p.locator('.castSign b').innerText(),/反超 2 分/);
  await capture('reversal');
  await tap(p,'projectScope','[data-value=honors]');await p.locator('.podPlace.site1').waitFor();
  await capture('honors');await p.keyboard.press('Escape');
  await nav(p,'unified');await p.locator('.u-room').waitFor();
  await nav(p,'home');await p.locator('.desk').first().waitFor();
  assert.equal(await snapshot(),finished);
};
