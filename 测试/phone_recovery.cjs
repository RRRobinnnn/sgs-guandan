'use strict';
// node phone_recovery.cjs [--app "/absolute/path/SGS 掼蛋积分板.app"]
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {once} = require('node:events');
const {chromium} = require('playwright');
const chrome=process.env.CHROME||undefined;
const args = process.argv.slice(2);
if (args.length && !(args.length === 2 && args[0] === '--app' && path.isAbsolute(args[1])))
  throw Error('Expected --app and an absolute .app path');
const entry = args.length ? path.join(args[1],'Contents/Resources/score/server.py') : path.resolve(__dirname,'../服务/server.py');
const codes = ['A2','B3','A4','B2','A3'];
const action = (p,key,extra='') => p.locator('[data-action="'+key+'"]'+extra+':visible').first();
const submitted = m => m.games.filter(g=>!g.void).map(g=>g.result);
const safe = error => String(error.message||error).replace(/#(?:admin|table)=[\w-]+/g,'#[private]').replace(/[\w-]{20,}/g,'[private]').slice(0,550);
const pending = p => p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sgs-last-'))
  .flatMap(k=>JSON.parse(sessionStorage.getItem(k))).map(x=>x.result));

async function play(p,i) {
  const code = codes[i];
  await action(p,'winner','[data-side="'+code[0]+'"]').tap();
  await action(p,'result','[data-code="'+code+'"]').tap();
}

async function confirmed(p,n) {
  await p.waitForFunction(k=> document.querySelector('.sync')?.textContent.includes('已同步')
    && !document.querySelector('.queueBox') && document.querySelectorAll('.logRow').length===k,n);
  assert.deepEqual(await pending(p),[]);
  assert.equal(await p.locator('.codes strong').innerText(), codes.slice(0,n).join(' '));
}

async function droppedReceipt(p,readDesk) {
  // Forward the actual POST, lose only its reply, then hold the idempotent retry's reply.
  const lost = Promise.withResolvers(), hold = Promise.withResolvers(), retried = Promise.withResolvers();
  let attempts = 0, first, reloaded = false;
  p.on('framenavigated',frame=>{ if (frame===p.mainFrame()) reloaded=true; });
  await p.route('**/api/write',async route=>{
    const request=route.request().postDataJSON();
    if (request.op!=='add' || request.result!==codes[3]) return route.continue();
    try {
      if (first && !reloaded) return route.abort();
      const reply=await route.fetch({maxRedirects:0,maxRetries:0});
      assert.equal(reply.status(),200);
      const m=(await reply.json()).term.desks[0];
      assert.deepEqual(submitted(m),codes.slice(0,4));
      assert.equal(m.version,4);
      attempts++;
      if (!first) {
        first=request;
        await route.abort('failed');
        lost.resolve();
      } else {
        assert.ok(first.req && first.req===request.req,'retry changed the request ID');
        assert.equal(request.version,3);
        retried.resolve();
        await hold.promise;
        await route.fulfill({response:reply});
      }
    } catch (e) {
      (first?retried:lost).reject(e);
      await route.abort().catch(()=>{});
    }
  });
  try {
    const failed = p.waitForEvent('requestfailed',{predicate:r=>r.url().endsWith('/api/write')});
    await play(p,3);
    await Promise.all([failed,lost.promise]);
    assert.deepEqual(submitted(await readDesk()), codes.slice(0,4));
    assert.deepEqual(await pending(p),['B2']);
    // Also catch a transient bad frame before the delayed retry reaches this test.
    await p.addInitScript(()=>{
      const issues=new Set();
      window.recoveryIssues=issues;
      new MutationObserver(()=>{
        if(!document.querySelector('.queueBox'))return;
        if(/5\s*局/.test(document.querySelector('.countTag')?.textContent)
          || document.querySelectorAll('.logRow').length>4) issues.add('phantom fifth hand');
        const picks=document.querySelectorAll(':is([data-action=winner],[data-action=result],[data-action=continue]):enabled');
        if([...picks].some(x=>x.getClientRects().length))issues.add('premature scoring controls');
      }).observe(document,{subtree:true,childList:true});
    });
    p.once('dialog',alert=>alert.accept());
    await p.reload({waitUntil:'domcontentloaded'});
    const timeout=setTimeout(()=>retried.reject(Error('No fourth-hand retry after reload')),4800);
    try {await retried.promise;} finally {clearTimeout(timeout);}
    await p.locator('.desk').waitFor();
    // Give the delayed-receipt UI time to paint. No mutation of page state.
    await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(true)))));
    const status=await p.locator('.countTag').innerText();
    const history=await p.locator('.logRow').count();
    const controls=await p.locator(':is([data-action=winner],[data-action=result],[data-action=continue]):enabled:visible').count();
    const displayed=await p.locator('.scoreNum').allTextContents();
    const phoneCodes=await p.locator('.codes strong').allTextContents();
    console.log('during retry',JSON.stringify({status,history,controls,displayed,phoneCodes}));
    assert.deepEqual(await pending(p),['B2']);
    assert.equal(attempts,2);
    assert.ok(!/5\s*局/.test(status) && history<=4 && controls===0,'phantom hand or available score controls while retry outstanding');
    assert.deepEqual(await p.evaluate(()=>[...window.recoveryIssues]),[]);
    assert.deepEqual(displayed,['21','23']);
    assert.deepEqual(phoneCodes,['A2 B3 A4 B2']);
  } finally {hold.resolve();}
  await confirmed(p,4);
  await action(p,'continue').tap();
  await play(p,4);
  await confirmed(p,5);
  const desk=await readDesk();
  assert.deepEqual(submitted(desk),codes);
  assert.equal(desk.version,5);
  assert.equal(desk.games.length,5);
  assert.equal(attempts,2);
  assert.deepEqual(await p.locator('.scoreNum').allTextContents(),['28','27']);
  console.log('PASS | committed 4th, lost reply, reload, delayed retry, 5th | 28:27, five games, no queue');
}

async function accidentalContinue(p,readDesk) {
  await play(p,3);
  await confirmed(p,4);
  await action(p,'continue').tap();
  await action(p,'winner').waitFor();
  const close=action(p,'closeDesk',':enabled');
  if (!await close.isVisible()) {
    const cancel=action(p,'cancelContinue',':enabled');
    assert.ok(await cancel.isVisible(),'no enabled closeDesk or cancelContinue after accidental continue');
    await cancel.tap();
  }
  await close.tap();
  assert.match(await p.locator('dialog').innerText(),/共\s*4\s*局/);
  await action(p,'closeNow').tap();
  await p.locator('.desk.closed').waitFor();
  assert.deepEqual(await pending(p),[]);
  const desk = await readDesk();
  assert.equal(desk.closed,true);
  assert.equal(desk.games.length,4);
  assert.deepEqual(submitted(desk),codes.slice(0,4));
  assert.deepEqual(await p.locator('.scoreNum').allTextContents(),['21','23']);
  console.log('PASS | accidental continue then close | 21:23, four games, no queue');
}

async function expiredWithQueue(p,desk,term,read,url) {
  await action(p,'continue').tap();
  const unposted=route=>route.abort();
  await p.route('**/api/write',unposted);
  await action(p,'winner','[data-side=A]').tap();
  await action(p,'result','[data-code=A2]').tap();
  await p.locator('.queueBox').waitFor();
  assert.deepEqual(await pending(p),['A2']);
  const update=await fetch(url.origin+'/api/write',{method:'POST',
    headers:{'X-SGS-Token':url.hash.slice(7),'Content-Type':'application/json','Origin':url.origin},
    body:JSON.stringify({req:require('node:crypto').randomBytes(16).toString('hex'),term:term.id,desk:desk.id,version:desk.version,
      op:'move',day:desk.day,number:96,a:desk.a,b:desk.b})});
  assert.equal(update.status,200);
  await p.unroute('**/api/write',unposted);
  p.once('dialog',d=>d.accept());
  await p.reload({waitUntil:'domcontentloaded'});
  await action(p,'resolve').waitFor();
  const page=await p.locator('#root').innerText();
  assert.ok(page.includes('失效')&&page.includes(desk.day)&&page.includes('A2'));
  const updated=await read('invite?term='+term.id+'&desk='+desk.id);
  const rescan=()=>p.evaluate(k=>{location.hash='table='+k;},updated.key);
  await rescan();await p.locator('dialog[open]').waitFor();
  await action(p,'cancel').tap();await action(p,'resolve').tap();
  assert.ok((await p.locator('dialog').innerText()).includes('第 1 笔 A2'));
  await action(p,'cancel').tap();assert.deepEqual(await pending(p),['A2']);
  await action(p,'resolve').tap();await action(p,'clearPending').tap();
  assert.deepEqual(await pending(p),[]);
  await rescan();await p.locator('.desk').waitFor();
  assert.deepEqual(await p.locator('.scoreNum').allTextContents(),['28','27']);
  assert.equal((await read('read')).term.desks.find(m=>m.id===desk.id).games.length,5);
  console.log('PASS | queued A2 + changed table + 403 after reload + cancel, confirm and rescan same phone | no duplicate');
}

async function run() {
  assert.ok(fs.existsSync(entry),'Missing score service');
  const work=cp.execFileSync('/usr/bin/mktemp',['-d','/private/tmp/sgs-recovery.XXXXXXXX'],{encoding:'utf8'}).trim();
  const srv=cp.spawn(process.env.SGS_QA_PY||'python3',
    ['-I','-B','-u',entry,'--data-dir',work,'--port','0'],{stdio:['ignore','pipe','pipe']});
  let browser;
  try {
    const url=await Promise.race([once(srv.stdout,'data').then(([b])=>new URL(b.toString().trim())),
      once(srv,'exit').then(([code])=>{throw Error('Local server exited '+code);})]);
    assert.ok(url.origin.startsWith('http://127.0.0.1:')&&url.hash.startsWith('#admin='));
    const read = async route=>{
      const response=await fetch(url.origin+'/api/'+route,{headers:{'X-SGS-Token':url.hash.slice(7)},redirect:'error'});
      assert.equal(response.status,200);
      return response.json();
    };
    const {term}=await read('read');
    assert.ok(term.demo && term.first===5);
    const desks=term.desks.filter(d=>!d.closed&&!d.games.length);
    assert.ok(desks.length>=2);
    browser=await chromium.launch({executablePath:chrome,headless:true,args:[
      '--disable-background-networking','--no-first-run','--disable-extensions','--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    for (const [i,test] of [droppedReceipt,accidentalContinue].entries()) {
      const context=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:390,height:844},
        isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
      try {
        const desk=desks[i], problems=[];
        const invitation=await read('invite?term='+term.id+'&desk='+desk.id);
        const get=async()=>{
          const live=(await read('read')).term.desks.find(d=>d.id===desk.id);
          const book=JSON.parse(fs.readFileSync(path.join(work,'scorebook-v1.json'),'utf8'));
          const disk=book.terms.find(t=>t.id===term.id).desks.find(d=>d.id===desk.id);
          assert.equal(disk.version,live.version);
          assert.equal(disk.closed,live.closed);
          assert.deepEqual(submitted(disk),submitted(live));
          return live;
        };
        await context.route('**/*',route=>new URL(route.request().url()).origin===url.origin?route.continue():route.abort());
        const page=await context.newPage();
        page.setDefaultTimeout(6000);
        page.on('pageerror',e=>problems.push(safe(e)));
        await page.goto(url.origin+'/#table='+invitation.key);
        for(let j=0;j<3;j++){await play(page,j);await confirmed(page,j+1);}
        await test(page,get);
        if(i===0)await expiredWithQueue(page,await get(),term,read,url);
        assert.deepEqual(problems,[]);
      } catch(error) {
        console.error('FAIL | '+test.name+' | '+safe(error));
        process.exitCode=1;
      } finally {await context.close();}
    }
  } finally {
    if (browser) await browser.close();
    if (srv.exitCode===null && srv.signalCode===null) {
      const exited=once(srv,'exit');
      srv.kill('SIGTERM');
      await exited;
    }
  }
}
run().catch(error=>{console.error('FAIL | '+safe(error));process.exitCode=1;});
