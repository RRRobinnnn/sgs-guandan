'use strict';
module.exports=async({p,build,tap,it,modal,cancel,nav,confirm,field,settle,snap,call,assert,log,fs,path,work,args})=>{
  async function poster(file,targets,close=true){
    await tap(p,'poster');
    const canvas=modal(p).locator('canvas');await canvas.waitFor({state:'visible'});
    await p.evaluate(()=>document.fonts.ready);
    if(file)await snap(p,file);
    const labels=await p.evaluate(()=>sheet.rows.map(r=>posterName(sheet,r)));
    if(targets)assert.deepEqual(labels,targets);
    const n=log.filter(x=>x.png).length;
    await tap(modal(p),'savePoster');
    if(close)await modal(p).waitFor({state:'hidden'});
    assert.ok(log.filter(x=>x.png).length===n+1);
    const image=path.join(work,'poster-'+n+'.png');
    assert.ok(fs.statSync(image).size>100000);
    const stats=await p.evaluate(async url=>{
      const img=new Image();img.src=url;await img.decode();
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
      const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
      const pixels=ctx.getImageData(92,1106,c.width-184,99).data;
      return {size:[img.width,img.height],bright:pixels.filter((n,i)=>i%4===0&&n<130).length};
    },'data:image/png;base64,'+fs.readFileSync(image).toString('base64'));
    assert.deepEqual(stats.size,[2160,1260+112*Math.min(12,labels.length)]);assert.ok(stats.bright>360);
  }
  await tap(p,'scene');await nav(p,'rank');
  assert.equal(await p.locator('.podPlace').count(),3);
  assert.equal(await p.locator('.podPlace.site1 b').innerText(),await p.locator('table.ranking .nameLink b').first().innerText());
  await tap(p,'honors');await p.locator('.awardScreen').waitFor();await snap(p,'honors');
  assert.equal(await p.locator('.awardScreen video').count(),0,'reduced motion');
  await tap(p,'projectScope','[data-value=tables]');await p.locator('.showTable').waitFor();
  await tap(p,'projectScope','[data-value=honors]');await p.locator('.awardScreen').waitFor();
  await p.keyboard.press('Escape');await p.locator('table.ranking').waitFor();
  await poster('poster-dialog');
  await tap(p,'order','[data-value=mean]');await snap(p,'mean-rank');
  await tap(p,'honors');await p.locator('.awardScreen').waitFor();
  assert.match(await p.locator('h1').textContent(),/局均净胜/);
  await tap(p,'dismissProject');
  await p.setViewportSize({width:1030,height:680});await snap(p,'rank-compact');
  await p.setViewportSize({width:768,height:980});await snap(p,'rank-tablet');
  await p.setViewportSize({width:1420,height:900});
  await tap(p,'order','[data-value=points]');
  await tap(p,'scope','[data-value=day]');
  assert.equal(await p.locator('.podiumArt').count(),0);
  await tap(p,'honors');await p.locator('.awardScreen').waitFor();
  assert.match(await p.locator('.awardScreen').textContent(),/等待首局/);
  await p.keyboard.press('Escape');
  await nav(p,'home');
  for(const code of ['A2','B2']){
    await tap(p,'winner','[data-side='+code[0]+']');await tap(p,'result','[data-code='+code+']');await settle(p);
  }
  await nav(p,'rank');
  assert.equal(await p.locator('.site1.tied').count(),1);
  assert.equal(await p.locator('.site2.emptyPlace').innerText(),'因并列空缺');
  await snap(p,'rank-tie');await tap(p,'honorGroup','[data-n="1"]');
  assert.equal(await modal(p).locator('.podiumItem').count(),2);
  await tap(modal(p),'teamView');await tap(modal(p),'cancel');
  await tap(p,'honors');await p.locator('.awardScreen').waitFor();
  assert.equal(await p.locator('.honorDetail.site1 div').count(),2);
  await snap(p,'honors-tie');
  await tap(p,'dismissProject');
  await nav(p,'home');await tap(p,'winner','[data-side=A]');await tap(p,'result','[data-code=A4]');await settle(p);
  await nav(p,'rank');await tap(p,'honors');await snap(p,'honors-two');
  await tap(p,'honorGroup','[data-n="1"]');await tap(modal(p),'versus');
  await p.locator('.historyPage').waitFor();
  if(args.includes('--movie')){
    const u=await build(1390,876,false,true);await tap(u,'scene');await nav(u,'rank');await tap(u,'honors');
    await u.locator('.rolling .podSlots').waitFor();
    await tap(u,'skipHonors');await u.locator('.awardScreen:not(.rolling) .replayCeremony').waitFor();
    await tap(u,'playHonors');await u.locator('.rolling .podSlots').waitFor();
    await u.locator('.rolling').waitFor({state:'detached',timeout:8000});assert.ok(await u.locator('.podSlots').isVisible());
    await u.close();
  }
  // Synthetic fixed pairs test paging, automatic privacy and out-of-date export prevention.
  await p.evaluate(async()=>{
    await write({op:'newTerm',name:'分页检查',first:5});
    await write({op:'teams',teams:Array.from({length:14},(_,i)=>({name:i===1?'掼蛋联赛固定队伍山高水长字数非常特别的队名三十六个字符长度联赛测试':"",p1:'甲'+(i+1),p2:'乙'+(i+1)}))});
    const pairs=Array.from({length:7},(_,i)=>T.teams.slice(i*2,i*2+2).map(t=>t.id));
    await write({op:'quickPair',day:day,rev:state.rev,attending:T.teams,pairs});
    for(const d of T.desks)await write({op:'batch',desk:d.id,version:0,results:['B2','A4']});
  });
  await nav(p,'rank');await snap(p,'rank-many');await poster('',null,false);
  assert.equal(await modal(p).locator('#posterHide').isChecked(),true);
  assert.deepEqual(await p.evaluate(()=>sheet.rows.slice(0,3).map(r=>posterName(sheet,r))),['T02','T04','T06']);
  await modal(p).locator('#posterHide').uncheck();
  await tap(modal(p),'savePoster');await tap(modal(p),'posterStep','[data-step="1"]');
  assert.equal(await modal(p).locator('#posterNumber').textContent(),'2 / 2');
  await tap(modal(p),'savePoster');assert.equal(log.filter(x=>x.png).at(-1).height,1484);
  await p.evaluate(async()=>{
    const d=T.desks[0];
    const data=await api('write',{req:uid(),term:T.id,op:'add',desk:d.id,version:d.version,result:'A2'});accept(data);render();
  });
  const n=log.length;
  await p.evaluate(()=>{
    const decode=HTMLImageElement.prototype.decode;
    const barrier=new Promise(r=>window.releasePoster=r);
    HTMLImageElement.prototype.decode=function(){
      HTMLImageElement.prototype.decode=decode;
      return Promise.all([decode.call(this),barrier]);
    };
  });
  await tap(modal(p),'savePoster');await modal(p).locator('.dialogError').waitFor();
  await modal(p).locator('#posterHide').check();
  assert.ok(await it(modal(p),'savePoster').isDisabled());
  await p.evaluate(()=>window.releasePoster());
  await modal(p).locator('canvas:visible').waitFor();
  assert.equal(await modal(p).locator('#posterNumber').textContent(),'2 / 2');
  assert.ok(await modal(p).locator('#posterHide').isChecked());
  assert.deepEqual(await p.evaluate(()=>[posterName(sheet,sheet.rows[0]),sheet.rows[0].points]),['T01',17]);
  assert.equal(log.length,n,'stale export blocked');await cancel(p);
  console.log('PASS: poster refresh kept page two and latest privacy choice while decoding');
};
