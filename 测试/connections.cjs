'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const cp=require('node:child_process'),{once}=require('node:events');
const {chromium}=require('playwright');
const chrome=process.env.CHROME||undefined;
const work=cp.execFileSync('/usr/bin/mktemp',['-d','/private/tmp/sgs-links.XXXXXXXX'],{encoding:'utf8'}).trim();
const target=process.env.SGS_QA||path.resolve(__dirname,'../核验');
const args=process.argv.slice(2);
const source=args.includes('--app')?path.join(args[args.indexOf('--app')+1],'Contents/Resources/score'):path.resolve(__dirname,'../服务');
const server=cp.spawn('/usr/bin/python3',['-I','-B','-u',path.join(__dirname,'loopback.py'),source,'--data-dir',work],{stdio:['ignore','pipe','pipe']});
const tap=(p,a,x='')=>p.locator('[data-action="'+a+'"]'+x+':visible').first().click();
const eText=e=>String(e.stack||e).replace(/#(admin|table)=[\w-]+/g,'#hidden').replace(/\b[\w-]{20,}/g,'***').slice(0,660);
const fixture=async()=>{
 let b;
 try{
  const origin=new URL((await once(server.stdout,'data'))[0].toString().trim());
  assert.ok(origin.hostname==='127.0.0.1'&&origin.hash.startsWith('#admin='));
  b=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  let errors=[];
  async function screen(href,phone=false){
    const c=await b.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:phone?{width:390,height:844}:{width:1420,height:900},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'});
    await c.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
    const w=await c.newPage();w.setDefaultTimeout(7500);w.on('pageerror',e=>errors.push(eText(e)));
    if(!phone)await w.addInitScript(()=>sessionStorage.setItem('sgs/local-window/1','1'));
    await w.goto(href);await w.locator('.desk').waitFor();
    return w;
  }
  const p=await screen(origin.href),d=p.locator('dialog[open]');
  const getLink=()=>p.evaluate(()=>currentInvite.lan+'/#table='+currentInvite.key);
  const choose=async i=>{
    await d.locator('.stationRow').nth(i).click();
    await d.locator('.stationRow.picked').filter({hasText:'0'+(i+1)+' 号桌'}).waitFor();
    assert.equal(await d.locator('.qr').count(),1);
  };
  await tap(p,'scene');await tap(p.locator('.desk'),'invite');await tap(d,'enable');
  await d.locator('svg.qr').waitFor();
  assert.equal(await d.locator('[data-level=waiting]').count(),2);
  const one=await getLink();const a=await screen(one,true);
  await d.locator('[data-level=recent]').waitFor();
  await choose(1);
  const two=await getLink();assert.ok(two!==one);
  const q=await screen(two,true);
  await p.waitForFunction(()=>document.querySelectorAll('[data-level=recent]').length===2);
  async function play(t,code){
    await tap(t,'winner','[data-side='+code[0]+']');await tap(t,'result','[data-code='+code+']');
    await t.waitForFunction(()=>!document.querySelector('.unsynced')&&document.querySelector('.logRow'));
  }
  await Promise.all([play(a,'A2'),play(q,'B3')]);
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('[data-progress]')).every(e=>e.textContent.startsWith('1 局')));
  assert.equal(await d.locator('[data-level=recent]').count(),2);
  assert.equal(await a.evaluate(()=>T.desks.length===1&&T.teams.length===2&&!state.activity),true);
  assert.equal(await q.evaluate(()=>T.desks.length===1&&T.teams.length===2&&!state.activity),true);
  assert.ok(await d.locator('.stationRow.picked').innerText().then(x=>x.includes('4 ∶ 7')));
  console.log('PASS | two opt-in listener pages sent to two desks, one visible QR and live per-table stats');
  await p.setViewportSize({width:1030,height:680});
  const visible=await p.evaluate(()=>{
    const q=document.querySelector('dialog .qr'),r=q.getBoundingClientRect(),box=document.querySelector('dialog').getBoundingClientRect();
    return r.bottom<box.bottom&&r.top>box.top&&document.documentElement.scrollWidth<=innerWidth;
  });
  assert.ok(visible,'QR must be fully visible in a compact window');
  await p.setViewportSize({width:1420,height:900});
  await q.close();
  await d.locator('.picked [data-level=quiet]').waitFor({timeout:19000});
  assert.equal(await d.locator('[data-level=recent]').count(),1);
  // This URL belongs only to the temporary loopback listener and is revoked before the test returns.
  await p.screenshot({path:path.join(target,'connections.png')});
  await tap(d,'renewCode');await tap(d,'renewNow');
  await d.locator('.picked [data-level=waiting]').waitFor();
  const updated=await getLink();
  assert.ok(updated!==two);
  const request=async href=>{
    const x=new URL(href);
    const res=await fetch(x.origin+'/api/read',{headers:{'X-SGS-Token':x.hash.slice(7)},redirect:'error'});
    return res.status;
  };
  assert.equal(await request(two),403);
  assert.equal(await request(one),200);
  const after=await screen(updated,true);
  assert.deepEqual(await after.locator('.scoreNum').allTextContents(),['4','7']);
  assert.equal(await after.evaluate(async()=>{try{await api('change-code',{term:T.id,desk:T.desks[0].id});return 0}catch(e){return e.status}}),403);
  await tap(d,'networkOff');await tap(d,'disable');await d.waitFor({state:'hidden'});
  await tap(p.locator('.desk'),'invite');await tap(d,'enable');await d.locator('svg.qr').waitFor();
  const newer=await getLink();
  assert.equal(await request(new URL(newer).origin+'/'+new URL(one).hash),403);
  assert.equal(await request(new URL(newer).origin+'/'+new URL(updated).hash),403);
  assert.equal(await request(newer),200);
  assert.equal(await p.evaluate(()=>checkTotals(todayDesks()).sum),22);
  const stored=fs.readFileSync(path.join(work,'scorebook-v1.json'),'utf8');
  assert.ok(!stored.includes('"activity"')&&![one,two,updated,newer].some(y=>stored.includes(new URL(y).hash.slice(7))));
  assert.deepEqual(errors,[]);
  console.log('PASS | one phone paused, selective rotation, score retention, phone restriction, disable/reopen and no keys in scorebook');
 }finally{
  if(b)await b.close();
  if(server.exitCode==null&&server.signalCode==null){const end=once(server,'exit');server.kill('SIGTERM');await end}
 }
};
fixture().catch(e=>{console.error('Failed at',eText(e));process.exitCode=1;});
