'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const chrome=process.env.CHROME||undefined;
const args=process.argv.slice(2);
const score=args.includes('--app')?path.join(args[args.indexOf('--app')+1],'Contents/Resources/score'):path.resolve(__dirname,'../服务');
const work=cp.execFileSync('/usr/bin/mktemp',['-d','/private/tmp/sgs-journey.XXXXXXXX'],{encoding:'utf8'}).trim();
const qa=process.env.SGS_QA||path.resolve(__dirname,'../核验');
const local=cp.spawn('/usr/bin/python3',['-I','-B','-u',path.join(score,'local.py'),'--data-dir',path.join(work,'data')],{stdio:['pipe','pipe','inherit']});
const lines=require('node:readline').createInterface({input:local.stdout}),callbacks=[];
const log=[];
lines.on('line',s=>callbacks.shift()(JSON.parse(s)));
const send=msg=>new Promise(resolve=>{callbacks.push(resolve);local.stdin.write(JSON.stringify(msg)+'\n')});
const saved={provider:'deepseek',model:'deepseek-flash',models:{openai:'gpt-6.2-sol',deepseek:'deepseek-flash'},sources:{deepseek:'none',openai:'none'},stored:[]};
let secret,failures=[],b,issued=0;
async function call({path,body},phone,tableKey=secret){
  if(path.startsWith('native/')){
    if(phone)return {ok:false,status:403};
    if(args.includes('--extra')&&path==='native/ai-check'){
      assert.deepEqual(Object.keys(body).sort(),['key','model','provider']);
      log.push({check:body.provider,model:body.model,typed:!!body.key});
      return {ok:true,data:{available:!!body.key||saved.sources[body.provider]!=='none'}};
    }
    if(path==='native/award-art')return {ok:true,data:{base64:fs.readFileSync(score+'/static/medals.jpg').toString('base64')}};
    if(args.includes('--hall')&&path==='native/save'&&body.name.endsWith('.png')){
      const blob=Buffer.from(body.base64,'base64');
      assert.equal(blob.readUInt32BE(16),2160);
      const count=log.filter(x=>x.png).length;
      fs.writeFileSync(work+'/poster-'+count+'.png',blob);
      log.push({png:true,height:blob.readUInt32BE(20),length:blob.length});
      if(!count)fs.writeFileSync(qa+'/poster.png',blob);
      return {ok:true,data:{done:true}};
    }
    if(path==='native/ai-settings'){
      if(body.op==='set'){
        saved.provider=body.provider;saved.models[body.provider]=body.model;saved.model=body.model;
        if(body.key)saved.sources[body.provider]=body.save?'keychain':'session';
      }
      if(body.op==='clear')saved.sources[body.provider||saved.provider]='none';
      if(args.includes('--extra')){
        saved.stored=Object.keys(saved.sources).filter(k=>saved.sources[k]==='keychain');
        if(body.op!=='status')log.push({settings:body.op,provider:body.provider,save:body.save,model:body.model});
      }
      return {ok:true,data:{...saved,configured:saved.sources[saved.provider]!=='none'}};
    }
    if(path==='native/ai'){
      issued++;
      if(args.includes('--extra')){
        const {key,...outbound}=body;
        log.push({...outbound,typed:!!key});
        return {ok:true,data:{text:'T01 和 T02 的交手记录可以逐局复核。请结合出场局数比较总分和局均分。\nT03 的记录还需复核。'+(body.analysis?.kind==='question'?'<b>仅文本</b>':'')}};
      }
      log.push(body);
      return {ok:true,data:{text:'T01 与 T02 的交手可以按有效局数复核。\nT03 <b>请核对数字</b>。'}};
    }
    return {ok:true,data:{done:true}};
  }
  if(args.includes('--extra')&&phone&&path==='write')log.push({phone:body.op,targetDay:body.targetDay,result:body.result});
  const result=await send({path,body,...(phone?{secret:tableKey}:{})});
  if(path.startsWith('invite?'))secret=result.data.key;
  return result;
}
async function build(width,height,phone=false,live=false){
  const c=await b.newContext({viewport:{width,height},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:live?'no-preference':'reduce',hasTouch:phone,
    deviceScaleFactor:args.includes('--showcase')?1.5:1});
  const p=await c.newPage();p.setDefaultTimeout(16000);
  const tableKey=secret;
  if(!phone)await p.addInitScript(()=>sessionStorage.setItem('sgs/local-window/1','1'));
  if(args.includes('--extra')||args.includes('--showcase'))await c.route(/^https?:\/\//,route=>route.abort());
  await p.exposeBinding('bridge',(_,msg)=>call(msg,phone,args.includes('--extra')?tableKey:secret));
  await p.addInitScript(phone=>{const key=phone?'sgs-phone-arena':'sgs-desk-arena';if(!localStorage.getItem(key))localStorage.setItem(key,'no');window.SGSDevice=phone?'phone':'desktop';window.webkit={messageHandlers:{sgs:{postMessage:m=>window.bridge(m)}}}},phone);
  p.on('pageerror',e=>failures.push(e.message));
  p.on('request',req=>{if(/^https?:/.test(req.url()))failures.push('remote access')});
  await p.goto(require('node:url').pathToFileURL(path.join(score,'static/index.html')).href);
  await p.locator('.desk').waitFor();
  return p;
}
const it=(p,a,ext='')=>p.locator('[data-action="'+a+'"]'+ext+':visible').first();
const tap=(p,a,ext='')=>it(p,a,ext).click();
const modal=p=>p.locator('dialog[open]');
const cancel=p=>tap(modal(p),'cancel');
const settle=p=>p.waitForFunction(()=>!document.body.classList.contains('writing')&&!document.querySelector('.unsynced'));
const confirm=async p=>{await modal(p).locator('[type=submit]').click();await modal(p).waitFor({state:'hidden'});await settle(p);};
const field=(p,k,v)=>modal(p).locator('[name='+k+']').fill(v);
const nav=(p,to)=>tap(p,'nav','[data-to='+to+']');
async function snap(p,file,full=false){
  await p.evaluate(async()=>{
    for(const section of document.querySelectorAll('.arenaMode :is(.rosterIntro,.drawHead,.advisorPanel)')){
      const css=getComputedStyle(section,'::before').backgroundImage;
      for(const [,url] of css.matchAll(/url\("([^"]+\.jpg)"\)/g)){
        const image=new Image();image.src=url;await image.decode();
      }
    }
    await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
  });
  await p.evaluate(()=>Promise.all([...document.images].filter(i=>!i.hidden&&i.src).map(i=>i.decode().catch(()=>false))));
  await p.screenshot({path:path.join(qa,file+'.png'),fullPage:full,animations:'disabled'});
  const data=await p.evaluate(()=>({
    width:document.documentElement.scrollWidth-innerWidth,
    items:[...document.querySelectorAll('.btn:not(.arenaBrand,.seasonButton),.desk:not(:has(.scorerReady)) :is(.scoreNum,.names,.teamLine),.arenaDesk,.dialogBody,.logRow,.miniTeam')].filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+3).map(e=>[e.className,e.clientWidth,e.scrollWidth]).slice(0,6),
    buttons:[...document.querySelectorAll('.choices .btn')].map(x=>Math.round(x.getBoundingClientRect().bottom))
  }));
  console.log(file,JSON.stringify(data));if(data.width>1||data.items.length)failures.push(file);
}
async function main(){
  b=await chromium.launch({executablePath:chrome,headless:true,args:['--no-first-run','--disable-extensions','--disable-background-networking']});
  if(args.includes('--showcase')){
    console.log('isolated',work);
    const p=await build(1440,900,false,true);
    // Older production workspaces can still opt into their local film capture.
    const archive=!args.includes('--current')&&fs.existsSync(path.join(__dirname,'showcase.cjs'));
    await require(archive?'./showcase.cjs':'./showcase-current.cjs')({p,tap,it,modal,nav,assert,fs,path,cp,work,args});
    assert.deepEqual(failures,[]);assert.equal(issued,0);
    console.log('PASS · 4 hands, final standings, captured without network access');return;
  }
  const p=await build(1420,900);
  console.log('isolated',work);
  if(args.includes('--broadcast')){
    await require('./broadcast.cjs')({p,build,tap,it,modal,cancel,nav,confirm,field,settle,snap,call,assert,log,fs,path,work,args});
    assert.deepEqual(failures,[]);assert.equal(issued,0);console.log('broadcast, replays, corrections and interruptions PASS');return;
  }
  if(args.includes('--practice')){
    await require('./practice.cjs')({p,build,tap,it,modal,cancel,nav,confirm,field,settle,snap,call,assert,log,fs,path,work,args});
    assert.deepEqual(failures,[]);assert.equal(issued,0);console.log('practice, projection math, anonymity PASS');return;
  }
  if(args.includes('--hall')){
    await require('./honors.cjs')({p,build,tap,it,modal,cancel,nav,confirm,field,settle,snap,call,assert,log,fs,path,work,args});
    assert.deepEqual(failures,[]);assert.equal(issued,0);console.log('awards, ties, PNG and projection PASS');return;
  }
  if(args.includes('--extra')){
    await require('./manage.cjs')({p,build,tap,it,modal,cancel,nav,confirm,field,settle,snap,call,assert,log,fs,path,work});
    assert.deepEqual(failures,[]);console.log('management and assistance PASS');return;
  }
  await tap(p,'invite');await modal(p).locator('[data-action=simulate]').waitFor();await cancel(p);
  const phone=await build(390,844,true);
  await tap(p,'winner','[data-side=A]');await tap(p,'scene');
  await it(p,'result','[data-code=A2]').waitFor();
  assert.equal(await p.evaluate(()=>T.desks.find(m=>m.id===selected).games.length),0);
  await snap(p,'arena-choice');
  await tap(p,'result','[data-code=A2]');await settle(p);
  assert.deepEqual(await p.locator('.scoreNum').allTextContents(),['8','3']);
  await snap(p,'arena');
  await tap(phone,'scene');await phone.evaluate(()=>refresh(true));
  await phone.waitForFunction(()=>document.querySelector('.scoreNum').textContent==='8');
  await snap(phone,'arena-phone');await tap(phone,'winner','[data-side=B]');await snap(phone,'arena-phone-pick');
  await phone.setViewportSize({width:320,height:700});await snap(phone,'arena-phone-small');
  await tap(phone,'result','[data-code=B3]');await settle(phone);await p.evaluate(()=>refresh(true));
  await p.waitForFunction(()=>document.querySelector('.scoreNum').textContent==='12');
  await snap(p,'arena-live');
  await tap(p,'focusTable');await snap(p,'arena-focus');await p.keyboard.press('Escape');
  await p.setViewportSize({width:1030,height:680});await snap(p,'arena-compact');
  await p.setViewportSize({width:768,height:1024});await snap(p,'arena-tablet');
  await p.setViewportSize({width:1420,height:900});
  await p.reload();await p.locator('.arenaDesk').waitFor();
  await tap(p,'scene');await p.locator('.fanArt img').waitFor();
  await snap(p,'classic-new');
  await tap(p,'scene');
  if(args.includes('--media')){
    const slider=p.locator('.angleControl');
    await slider.focus();await p.keyboard.press('ArrowRight');
    await p.waitForFunction(()=>viewIndex===17&&document.querySelector('.scorerReady .venueCanvas')?.width>320);
    await p.keyboard.press('Home');await p.waitForFunction(()=>viewIndex===0);await p.waitForTimeout(370);
    await snap(p,'arena-turn');
    await p.keyboard.press('Enter');await slider.dblclick();
    assert.equal(await slider.getAttribute('aria-valuenow'),'0');
  }
  await tap(p,'closeDesk');await tap(modal(p),'closeNow');await settle(p);
  await snap(p,'arena-finish');
  await p.waitForFunction(()=>document.querySelector('#notice').hidden,{},{timeout:7000});
  for(const to of ['teams','fixtures','history','rank','review']){await nav(p,to);await snap(p,'arena-'+to);}
  await nav(p,'teams');await tap(p.locator('.personRow').first(),'team');
  assert.ok(await modal(p).locator('input[name=p1]').isEditable());
  await snap(p,'duo-edit');await cancel(p);
  await nav(p,'home');await tap(p,'seatTab','[data-id="'+await p.evaluate(()=>T.desks.at(-2).id)+'"]');
  await tap(p,'reopen');await settle(p);
  assert.deepEqual(await p.locator('.scoreNum').allTextContents(),['12','10']);
  assert.equal(issued,0);assert.deepEqual(failures,[]);
  console.log('PASS two views, mid-hand toggle, phone, score, reopen, focus, media and navigation');
}
main().catch(e=>{console.error(String(e.stack||e).slice(0,1500));if(failures.length)console.error(failures);process.exitCode=1}).finally(async()=>{if(b)await b.close();local.stdin.end()});
