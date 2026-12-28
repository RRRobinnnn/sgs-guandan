// node --no-warnings 测试/online-transitions.mjs
// Same in-process Worker and synthetic SQLite book as live-sync.mjs. No server or external routes.
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFileSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {isolated} from '../联机引擎/test-db.mjs';

const {chromium}=createRequire(import.meta.url)('playwright');
const origin='https://league.invalid', errors=[], writes=[], checks=[], downloads=[];
globalThis.fetch=async()=>{errors.push('unexpected external fetch');throw Error('Offline fixture')};
const temp=execFileSync('mktemp',['-d',join(tmpdir(),'sgs-transitions.XXXXXXXX')],{encoding:'utf8'}).trim();
execFileSync(process.execPath,[fileURLToPath(new URL('../云服务/package-site.mjs',import.meta.url)),temp]);
copyFileSync(join(temp,'worker/index.js'),join(temp,'app.mjs'));
const {default:worker}=await import(pathToFileURL(join(temp,'app.mjs')));
const {env,sql}=isolated();
for(const name of readdirSync(join(temp,'drizzle')).sort()){
  const migration=readFileSync(join(temp,'drizzle',name),'utf8');
  for(const stmt of migration.split('--> statement-breakpoint'))if(stmt.trim())sql.exec(stmt);
}
const owner='SGS-OWNER-'+randomBytes(24).toString('hex');
env.SGS_OWNER_HASH=createHash('sha256').update(owner).digest('hex');
const term=()=>JSON.parse(sql.prepare('SELECT payload FROM sgs_terms JOIN sgs_club ON id=selected').get().payload);
const games=()=>term().desks[0].games.map(g=>g.result);
const receipts=req=>sql.prepare('SELECT count(*) AS n FROM sgs_receipts WHERE req=?').get(req).n;
const browser=await chromium.launch({executablePath:process.env.CHROME||undefined,headless:true,args:[
  '--disable-background-networking','--disable-webgl','--disable-webgl2','--disable-3d-apis',
  '--host-resolver-rules=MAP * ~NOTFOUND'
]});
let closing=false,stage='初始化';
const clean=s=>String(s).replace(/SGS-OWNER-[\w-]+|sgs[ev]-[a-z0-9]+/gi,'[synthetic]').slice(0,350);
const begin=s=>{stage=s;console.log('检查',s)};
const action=(p,key,suffix='')=>p.locator('button[data-action="'+key+'"]'+suffix+':visible').first();
const modal=(p,key,attrs='')=>action(p.locator('dialog[open]'),key,attrs);
const form=(p,key)=>p.locator('dialog[open] form[data-form="'+key+'"]');
const submit=(p,key)=>form(p,key).locator('[type=submit]').click();
const idle=p=>p.locator('body:not(.writing)').waitFor();
const closed=p=>p.locator('dialog[open]').waitFor({state:'hidden'});
const pending=p=>p.evaluate(()=>JSON.parse(sessionStorage.getItem('sgs/online-pending/1')));
const role=(p,key)=>p.locator('body[data-club="'+key+'"] #root[aria-busy=false]').waitFor();
const ready=(p,name)=>action(p,'term').filter({hasText:name}).waitFor();
async function seat(label){
  const context=await browser.newContext({viewport:{width:1410,height:890},locale:'zh-CN',
    timezoneId:'Asia/Shanghai',serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:false});
  const p=await context.newPage(),user={p,label,offline:false};
  p.setDefaultTimeout(12000);
  p.on('pageerror',e=>errors.push(label+' '+clean(e.message)));
  p.on('download',()=>downloads.push(label));
  // The transition tests do not depend on the optional 3D artwork.
  await p.addInitScript(()=>localStorage.setItem('sgs-desk-arena','no'));
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    try{
      if(url.origin!==origin){errors.push('external browser route');return await route.abort()}
      if(user.offline&&path.startsWith('/api/'))return await route.abort('internetdisconnected');
      const method=req.method(),body=method==='POST'?req.postData():undefined;
      const event=path==='/api/write'?JSON.parse(body):null;
      if(event&&user.drop==='before'){
        user.drop=null;user.offline=true;return await route.abort('internetdisconnected');
      }
      const r=await worker.fetch(new Request(url,{method,body,headers:req.headers()}),env);
      const bytes=Buffer.from(await r.arrayBuffer());
      if(event)writes.push({label,status:r.status,body:event});
      if(path==='/api/receipt')checks.push({req:url.searchParams.get('req'),status:r.status,
        method,answer:JSON.parse(bytes.toString()),key:req.headers()['x-sgs-invite']});
      if(event&&user.drop==='after'){
        user.drop=null;user.offline=true;return await route.abort('internetdisconnected');
      }
      if(user.hold?.path===path){
        const hold=user.hold;user.hold=null;
        hold.seen.resolve({event,status:r.status});await hold.release.promise;
        if(hold.abandoned)return await route.abort('aborted').catch(()=>{});
      }
      if(r.status>=400&&!path.startsWith('/api/')&&!/\.(jpe?g|webp|png|mp4)$/.test(path))errors.push('missing '+path);
      await route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:bytes});
    }catch(e){
      if(!closing)errors.push(label+' route '+clean(e.message));
      await route.abort().catch(()=>{});
    }
  });
  await p.goto(origin+'/#login',{waitUntil:'domcontentloaded'});
  await p.locator('#joinCode').waitFor();
  return user;
}
function holdResponse(user,path){
  const hold={path,seen:Promise.withResolvers(),release:Promise.withResolvers()};
  user.hold=hold;
  const limit=setTimeout(()=>hold.seen.reject(Error('No intercepted response at '+path)),11000);
  hold.seen.promise.then(()=>clearTimeout(limit),()=>clearTimeout(limit));
  return hold;
}
async function login(p,code,as){
  await p.locator('#joinCode').fill(code);
  await p.locator('#leagueJoin [type=submit]').click();
  await role(p,as);
  await action(p,'nav','[data-to=home]').click();
  assert.ok(!new URL(p.url()).hash);
}
async function invitation(p,kind,op='issue'){
  await action(p,'club').click();
  await modal(p,'manageCode','[data-role='+kind+'][data-op='+op+']').click();
  if(op==='rotate')await modal(p,'clubConfirm').click();
  const code=await p.locator('dialog[open] .cloudInviteQr code').innerText();
  assert.ok(code.startsWith('sgs'+kind[0]+'-')&&code.length===37);
  await modal(p,'club').click();await modal(p,'cancel').click();
  await closed(p);return code;
}
async function fragment(p,code){
  await p.evaluate(key=>{location.hash='join='+key},code);
  await p.waitForFunction(()=>!location.hash);
}
async function record(p,result){
  await action(p,'winner','[data-side='+result[0]+']').click();
  await action(p,'result','[data-code='+result+']').click();
}
async function write(p,op,click){
  const [r]=await Promise.all([p.waitForResponse(r=>r.url()===origin+'/api/write'&&r.request().postDataJSON().op===op),click()]);
  assert.equal(r.status(),200);await idle(p);await closed(p);
}
async function signer(p,name){
  await action(p,'club').click();await p.locator('#signerName').fill(name);
  await p.locator('#clubSigner [type=submit]').click();await closed(p);
}
async function verifyViewer(p,viewer){
  await role(p,'viewer');
  assert.ok(await p.evaluate(key=>sessionStorage.getItem('sgs/online-session/1')===key&&
    !sessionStorage.getItem('sgs/signer')&&!sessionStorage.getItem('sgs/online-pending/1')&&!location.hash,viewer));
  for(const key of ['winner','result','team','open','newTerm','clubFiles','manageCode','edit','clubReceipt'])
    assert.equal(await action(p,key).count(),0,key);
  await action(p,'club').click();
  assert.equal(await p.locator('dialog[open] #clubSigner,dialog[open] #inviteRoles,dialog[open] [data-action=clubFiles]').count(),0);
  await modal(p,'cancel').click();
}

try{
  begin('两个管理员窗口，暂存加队表单后由另一窗口新建学期');
  const [left,{p:b},desk]=await Promise.all(['A','B','editor'].map(seat)),p=desk.p,a=left.p;
  await Promise.all([login(a,owner,'owner'),login(b,owner,'owner')]);
  const original=term(),name='隔离试验春季';
  await action(a,'team').click();
  const old=form(a,'team');
  for(const [field,value] of [['name','过时表单'],['p1','试甲'],['p2','试乙']])
    await old.locator('input[name='+field+']').fill(value);
  const stale=await old.elementHandle();
  await action(b,'term').click();await modal(b,'newTerm').click();
  await form(b,'newTerm').locator('input[name=name]').fill(name);
  await write(b,'newTerm',()=>submit(b,'newTerm'));
  await ready(a,name);await closed(a);
  // A delayed submit from the old dialog must not reach the newly selected term.
  await stale.evaluate(f=>f.requestSubmit());
  await idle(a);
  assert.equal(term().teams.length,0);
  assert.equal(writes.filter(x=>x.label==='A').length,0);

  begin('备份回应暂缓，切回原学期，旧弹窗关闭且不得下载错误学期');
  await action(a,'club').click();await modal(a,'clubFiles').click();
  await a.locator('dialog[open] .clubArchive').filter({hasText:name}).waitFor();
  const archive=holdResponse(left,'/api/snapshot');
  await modal(a,'clubDownload').click();
  assert.equal((await archive.seen.promise).status,200);
  await action(b,'term').click();
  await write(b,'select',()=>modal(b,'selectTerm','[data-id="'+original.id+'"]').click());
  await ready(a,original.name);await closed(a);
  const released=a.waitForResponse(r=>r.url().startsWith(origin+'/api/snapshot?'));
  archive.release.resolve();
  await (await released).finished();
  await action(a,'club').click();await modal(a,'clubFiles').click();
  await a.locator('dialog[open] .clubArchive').filter({hasText:original.name}).waitFor();
  assert.equal(await a.locator('.copyPreview:visible').count(),0);
  await modal(a,'cancel').click();
  assert.equal(downloads.length,0);
  assert.equal(writes.filter(x=>x.label==='A').length,0);

  begin('建立双人桌，已提交但仍等待响应时刷新，同编号重试只记一局');
  let editor=await invitation(b,'editor');
  const viewer=await invitation(b,'viewer');
  await action(b,'nav','[data-to=home]').click();
  await action(b,'bulk').click();
  await form(b,'bulk').locator('textarea[name=pairs]').fill('榆树，试壹，试贰\n云杉，试叁，试肆');
  await write(b,'teams',()=>submit(b,'bulk'));
  await action(b,'open').click();
  const open=form(b,'open');
  await open.locator('input[name=number]').fill('1');
  for(const [index,side] of ['a','b'].entries())await open.locator('select[name='+side+']').selectOption(term().teams[index].id);
  await write(b,'open',()=>submit(b,'open'));
  await login(p,editor,'editor');await signer(p,'试验署名一');
  const delayed=holdResponse(desk,'/api/write');
  await record(p,'A2');
  const {event:first,status}=await delayed.seen.promise;
  assert.equal(status,200);assert.equal(first.signer,'试验署名一');
  assert.ok(await p.locator('body.writing').count());
  assert.deepEqual(await pending(p),first);
  assert.deepEqual(games(),['A2']);
  await fragment(p,viewer);await role(p,'editor');
  assert.deepEqual(await pending(p),first);
  delayed.abandoned=true;
  try{await p.reload({waitUntil:'domcontentloaded'})}finally{delayed.release.resolve()}
  await action(p,'clubRepeat').waitFor();
  assert.deepEqual(await pending(p),first);
  await fragment(p,viewer);await role(p,'editor');
  assert.ok(await p.evaluate(key=>sessionStorage.getItem('sgs/online-session/1')===key,editor));
  assert.deepEqual(await pending(p),first);
  await write(p,'add',()=>action(p,'clubRepeat').click());
  assert.deepEqual(writes.filter(x=>x.body.req===first.req).map(x=>x.body),[first,first]);
  assert.equal(receipts(first.req),1);
  assert.equal(await pending(p),null);
  assert.deepEqual(games(),['A2']);

  for(const sent of [true,false]){
    begin((sent?'回执丢失':'发送前离线')+'，轮换邀请码后清除旧正文，再用新码核对原编号');
    const author=sent?'虚构记分人乙':'虚构记分人丙';
    await signer(p,author);
    desk.drop=sent?'after':'before';
    await record(p,sent?'B3':'A3');await action(p,'clubRepeat').waitFor();
    const oldPost=await pending(p),req=oldPost.req;
    assert.equal(oldPost.signer,author);
    assert.equal(receipts(req),Number(sent));
    await action(p,'clubInspect').click();
    await p.locator('dialog[open] .cloudPending').filter({hasText:author}).waitFor();
    const replacement=await invitation(b,'editor','rotate');
    assert.ok(replacement!==editor);
    desk.offline=false;
    await p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await p.locator('#joinCode').waitFor();await closed(p);
    assert.equal(await p.locator('body[data-club]').count(),0);
    assert.equal(await p.locator('#joinCode').inputValue(),'');
    assert.ok(await p.evaluate(({old,req,author})=>{
      const stored=JSON.stringify([sessionStorage,localStorage]),html=document.body.innerHTML;
      return sessionStorage.getItem('sgs/last-receipt/1')===req&&
        !['sgs/online-pending/1','sgs/online-session/1','sgs/signer'].some(k=>sessionStorage.getItem(k))&&
        ![old,author,'榆树','云杉'].some(name=>stored.includes(name)||html.includes(name))&&
        !html.includes(req)&&!location.hash;
    },{old:editor,req,author}),'stale private state after invitation change');
    editor=replacement;
    await login(p,editor,'editor');
    const before=writes.length;
    await action(p,'clubReceipt').click();
    await p.locator('dialog[open]').filter({hasText:sent?'服务器已收到这笔提交':'尚未找到这笔提交'}).waitFor();
    const check=checks.at(-1);
    assert.ok(check.req===req&&check.key===editor&&check.method==='GET'&&check.status===200);
    assert.deepEqual(check.answer,{committed:sent});
    await modal(p,'cancel').click();
    assert.equal(await action(p,'clubReceipt').count(),0);
    assert.ok(await p.evaluate(()=>!sessionStorage.getItem('sgs/last-receipt/1')));
    assert.equal(writes.length,before);
    assert.deepEqual(games(),['A2','B3']);
  }

  begin('接口尚未恢复时刷新，再填原码仍能按原编号重试');
  await signer(p,'同码重新登录');
  desk.drop='before';
  await record(p,'A3');await action(p,'clubRepeat').waitFor();
  const recalled=await pending(p);
  assert.equal(recalled.signer,'同码重新登录');
  const reloadAtGate=async()=>{
    await p.reload({waitUntil:'domcontentloaded'});
    await p.locator('#joinCode').waitFor();
    desk.offline=false;
    assert.deepEqual(await pending(p),recalled);
  };
  await reloadAtGate();
  await p.setViewportSize({width:320,height:642});
  await action(p,'clubRetry').waitFor();
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await p.setViewportSize({width:1410,height:890});
  await login(p,editor,'editor');
  assert.deepEqual(await pending(p),recalled,'same code must preserve the original request');
  await action(p,'clubRepeat').waitFor();

  begin('刷新后输错码不影响待交，再从本窗口重连并找回原署名');
  desk.offline=true;await reloadAtGate();
  const wrong='sgse-'+randomBytes(16).toString('hex');
  await p.locator('#joinCode').fill(wrong);
  const [denied]=await Promise.all([p.waitForResponse(r=>r.url()===origin+'/api/read'),p.locator('#leagueJoin [type=submit]').click()]);
  assert.equal(denied.status(),401);
  await p.waitForFunction(()=>!clubSwitching);
  assert.deepEqual(await pending(p),recalled);
  await action(p,'clubRetry').click();await role(p,'editor');
  assert.deepEqual(await pending(p),recalled);
  assert.ok(await p.evaluate(()=>deskSigner==='同码重新登录'));
  await write(p,'add',()=>action(p,'clubRepeat').click());
  assert.equal(receipts(recalled.req),1);
  assert.deepEqual(games(),['A2','B3','A3']);
  assert.equal(await pending(p),null);

  begin('掉线后验证新身份，正文隔离并可查上次回执');
  desk.drop='after';
  await record(p,'B2');await action(p,'clubRepeat').waitFor();
  const switched=await pending(p);
  assert.equal(receipts(switched.req),1);
  await p.reload({waitUntil:'domcontentloaded'});
  await p.locator('#joinCode').waitFor();
  desk.offline=false;
  await login(p,viewer,'viewer');
  await verifyViewer(p,viewer);
  assert.ok(await p.evaluate(id=>sessionStorage.getItem('sgs/last-receipt/1')===id,switched.req));
  await fragment(p,editor);await role(p,'editor');
  await action(p,'clubReceipt').click();
  await p.locator('dialog[open]').filter({hasText:'服务器已收到这笔提交'}).waitFor();
  await modal(p,'cancel').click();
  assert.equal(checks.at(-1).req,switched.req);
  assert.deepEqual(games(),['A2','B3','A3','B2']);
  begin('同一标签由记分员和管理员分别改为观众，关闭原弹窗并清除链接片段');
  const before=writes.length;
  for(const page of [p,b]){
    await signer(page,'临时署名');
    await action(page,'club').click();
    await page.locator('dialog[open] #signerName').waitFor();
    await fragment(page,viewer);await closed(page);
    await verifyViewer(page,viewer);
    await page.reload({waitUntil:'domcontentloaded'});await verifyViewer(page,viewer);
  }
  assert.equal(writes.length,before);
  assert.equal(checks.length,3);assert.equal(downloads.length,0);
  begin('管理员登记未组队成员、确认搭档与观众隔离');
  const {p:admin}=await seat('directory');
  await login(admin,owner,'owner');
  await action(admin,'nav','[data-to=teams]').click();
  await action(admin,'editMembers').click();
  const list=['North Star',...Array.from({length:25},(_,i)=>'合成员'+i)];
  await form(admin,'members').locator('[name=player]').fill(list.join('\n'));
  await form(admin,'members').locator('[name=teacher]').fill('合成老师');
  await write(admin,'members',()=>submit(admin,'members'));
  const names=admin.locator('.memberPick');
  assert.equal(await names.count(),26);
  for(const width of [375,1410]){
    await admin.setViewportSize({width,height:840});
    assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  await names.first().click();await names.nth(1).click();
  assert.equal(await form(admin,'team').locator('[name=p1]').inputValue(),list[0]);
  await modal(admin,'cancel').click();assert.equal(await names.count(),26);
  await names.first().click();await names.nth(1).click();
  await write(admin,'teams',()=>submit(admin,'team'));
  assert.equal(await names.count(),24);
  assert.deepEqual(games(),['A2','B3','A3','B2']);
  await action(p,'nav','[data-to=teams]').click();
  assert.equal(await p.locator('.memberBook').count(),0);
  assert.ok(!(await p.locator('body').innerText()).includes('合成老师'));
  assert.deepEqual(errors,[]);
  console.log('通过，2 次学期变更、1 次等待中刷新、断网重登、输错码、3 次回执核对和权限降级，4 局无重记。');
}catch(e){
  console.error('未通过',stage,clean(e.message),errors.slice(0,3));
  process.exitCode=1;
}finally{
  closing=true;await browser.close();sql.close();
}
