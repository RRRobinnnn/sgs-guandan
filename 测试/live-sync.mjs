// node --no-warnings 测试/live-sync.mjs
// No listening socket. Every browser request is intercepted before dispatch and passed
// to the packaged Worker in memory. Only synthetic records are written to SQLite.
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
const chrome=process.env.CHROME||undefined;
const temp=execFileSync('mktemp',['-d',join(tmpdir(),'sgs-live.XXXXXXXX')],{encoding:'utf8'}).trim();
const builder=fileURLToPath(new URL('../云服务/package-site.mjs',import.meta.url));
execFileSync(process.execPath,[builder,temp]);
copyFileSync(join(temp,'worker/index.js'),join(temp,'app.mjs'));
const {default:worker}=await import(pathToFileURL(join(temp,'app.mjs')));
const {env,sql}=isolated();
for(const f of readdirSync(join(temp,'drizzle')).sort()){
  const migration=readFileSync(join(temp,'drizzle',f),'utf8');
  for(const statement of migration.split('--> statement-breakpoint'))if(statement.trim())sql.exec(statement);
}
const owner='SGS-OWNER-'+randomBytes(24).toString('hex');
env.SGS_OWNER_HASH=createHash('sha256').update(owner).digest('hex');
const origin='https://league.invalid';
const events=[],errors=[],pages=[];
let stage='启动',closing=false;
const clean=s=>String(s).replace(/SGS-OWNER-[\w-]+|sgs[ev]-[a-z0-9]+/gi,'[test-code]').slice(0,700);
const begin=s=>{stage=s; console.log('检查',stage);};
globalThis.fetch=async()=>{errors.push('Worker tried to fetch');throw Error('Offline test');};
const browser=await chromium.launch({executablePath:chrome,headless:true,args:[
  '--disable-webgl','--disable-webgl2','--disable-3d-apis','--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND'
]});
const act=(p,key,attributes='')=>p.locator('button[data-action="'+key+'"]'+attributes+':visible').first();
const modal=(p,key,attributes='')=>act(p.locator('#modal[open]'),key,attributes);
const nav=(p,to)=>act(p,'nav','[data-to="'+to+'"]').click();
const submit=(p,key)=>p.locator('dialog[open] form[data-form="'+key+'"] [type=submit]').click();
const once=(p,type)=>p.waitForResponse(r=>r.url()===origin+'/api/write'&&
  r.request().method()==='POST'&&r.request().postDataJSON().op===type);
const idle=p=>p.locator('body:not(.writing)').waitFor();

async function seat(label,width,height) {
  const small=width<600;
  const context=await browser.newContext({viewport:{width,height},isMobile:small,hasTouch:small,
    timezoneId:'Asia/Shanghai',locale:'zh-CN',serviceWorkers:'block',reducedMotion:'reduce'});
  const p=await context.newPage();
  p.setDefaultTimeout(18000);
  // Capture what the production canvas actually printed; keep the accessible fallback in sync.
  await p.addInitScript(()=>{
    const ctx=CanvasRenderingContext2D.prototype,clear=ctx.clearRect,paint=ctx.fillText;
    ctx.clearRect=function(...args){if(this.canvas.classList.contains('venueCanvas'))this.canvas.painted=[];return clear.call(this,...args)};
    ctx.fillText=function(...args){this.canvas.painted?.push(String(args[0]));return paint.call(this,...args)};
  });
  const user={p,label,network:'online',drop:null};
  pages.push(user);
  p.on('pageerror',e=>errors.push(label+' '+clean(e.message)));
  await context.route('**/*',async route=>{
    const incoming=route.request(),u=new URL(incoming.url());
    try{
      if(u.origin!==origin){
        errors.push('Unexpected origin');
        return await route.abort();
      }
      if(user.network==='offline'&&u.pathname.startsWith('/api/'))return await route.abort('internetdisconnected');
      const method=incoming.method();
      const body=method==='POST'?incoming.postData():undefined;
      const args=u.pathname==='/api/write'&&body?JSON.parse(body):null;
      if(args&&user.arrive)await user.arrive(args);
      const response=await worker.fetch(new Request(u,{method,body,headers:incoming.headers()}),env);
      const bytes=Buffer.from(await response.arrayBuffer());
      if(args){
        const event={label,status:response.status,op:args.op,req:args.req,version:args.version,result:args.result};
        events.push(event);
        if(user.drop===args.op){
          user.drop=null;
          user.network='offline';
          return await route.abort('internetdisconnected');
        }
      }
      if(response.status>=400&&!u.pathname.startsWith('/api/'))errors.push('Missing asset '+u.pathname);
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:bytes});
    }catch(e){
      if(!closing)errors.push(label+' route '+clean(e.message));
      await route.abort().catch(()=>{});
    }
  });
  await p.goto(origin+'/#login',{waitUntil:'domcontentloaded'});
  await p.locator('#joinCode').waitFor();
  return user;
}

async function login(user,code,role){
  const {p}=user;
  await p.locator('#joinCode').fill(code);
  await p.locator('#leagueJoin button[type=submit]').click();
  await p.locator('body[data-club="'+role+'"] #root[aria-busy=false]').waitFor();
  await p.waitForFunction(()=>!guest());
  await nav(p,'home');
  assert.ok(!p.url().includes(code));
}
async function leave(user){
  const {p}=user;
  await act(p,'club').click();
  await modal(p,'clubLeave').click();
  await p.waitForFunction(()=>guest()&&state.public);
  await act(p,'club').click();
  await p.locator('#joinCode').waitFor();
  assert.ok(await p.evaluate(()=>!sessionStorage.getItem('sgs/online-session/1')&&!sessionStorage.getItem('sgs/online-pending/1')));
}
async function issue(p,role){
  await modal(p,'manageCode','[data-role="'+role+'"][data-op=issue]').click();
  const code=await p.locator('dialog[open] .cloudInviteQr code').innerText();
  assert.ok(code.startsWith('sgs'+role[0]+'-')&&code.length===37);
  await modal(p,'club').click();
  await modal(p,'manageCode','[data-role="'+role+'"][data-op=rotate]').waitFor();
  assert.equal(await p.locator('.cloudInviteQr code').count(),0);
  return code;
}

// Align both HTTP requests before either goes into the Worker. UI clicks and payloads are real.
async function simultaneous(op,first,second,work){
  let resolve;
  const gate=new Promise(done=>{resolve=done;});
  const before=events.length;
  let arrived=0;
  first.arrive=second.arrive=async body=>{
    assert.equal(body.op,op);
    if(++arrived===2)resolve();
    await gate;
  };
  try{
    const [r1,r2]=await Promise.all([once(first.p,op),once(second.p,op),work()]);
    assert.equal(arrived,2);
    await Promise.all([idle(first.p),idle(second.p)]);
    return {statuses:[r1.status(),r2.status()],submissions:events.slice(before)};
  }finally{
    resolve();delete first.arrive;delete second.arrive;
  }
}

async function prepareOpen(p,number,names){
  await act(p,'open').click();
  const f=p.locator('form[data-form=open]');
  await f.locator('input[name=number]').fill(String(number));
  for(const [side,name] of [['a',names[0]],['b',names[1]]]){
    const select=f.locator('select[name='+side+']');
    const id=await select.locator('option').filter({hasText:name}).getAttribute('value');
    await select.selectOption(id);
  }
}
const winner=(p,side)=>act(p,'winner','[data-side="'+side+'"]').click();
const result=(p,value)=>act(p,'result','[data-code="'+value+'"]').click();
const desk=(p,number)=>p.locator('.deskTabs button').filter({hasText:String(number).padStart(2,'0')+' 桌'}).first();
async function seeTotals(p,a,b){
  for(const [side,value] of [['a',a],['b',b]]){
    await p.locator('.desk .competitor.'+side+' .scoreNum').filter({hasText:new RegExp('^'+value+'$')}).waitFor({state:'attached'});
  }
  if(await p.locator('.desk.arenaDesk').count()){
    await p.locator('.desk .scorerReady canvas.venueCanvas').waitFor();
    await p.waitForFunction(([a,b])=>{
      const c=document.querySelector('.desk .scorerReady canvas.venueCanvas');
      if(!c||c.width<220||!c.painted)return false;
      const values=c.painted;
      return values.slice(0,2).join('')===String(a).padStart(2,'0')&&values.slice(2,4).join('')===String(b).padStart(2,'0');
    },[a,b]);
  }else await p.locator('.desk.felt .competitor.a .scoreNum').waitFor();
}
async function verifyRanking(p,byTeam){
  for(const [name,n] of Object.entries(byTeam)){
    await p.locator('table.ranking tbody tr').filter({hasText:name}).locator('.pointsCol')
      .filter({hasText:new RegExp('^'+n+'$')}).waitFor();
  }
  assert.equal(await p.locator('table.ranking tbody tr').count(),Object.keys(byTeam).length);
}
async function readOnly(p){
  const actions=['open','bulk','team','result','winner','batch','reopen','closeDesk','edit','editNow',
    'void','restore','pairing','plan','manageCode','newTerm','undoHand','archiveTeam','move','deskMenu'];
  const visible=await p.locator(actions.map(a=>'button[data-action="'+a+'"]:visible').join(','))
    .evaluateAll(xs=>xs.map(x=>x.dataset.action));
  assert.deepEqual(visible,[]);
}
async function checkedAction(p,op,click){
  const [r]=await Promise.all([once(p,op),click()]);
  assert.equal(r.status(),200);
  await idle(p);
  await p.locator('dialog[open]').waitFor({state:'hidden'});
}
async function amendSecond(p,code){
  await p.locator('.scoreLog .logRow').filter({hasText:'第 2 局'}).locator('[data-action=edit]').click();
  await modal(p,'editResult','[data-code="'+code+'"]').click();
  await checkedAction(p,'edit',()=>modal(p,'editNow').click());
}
const termFromDB=()=>JSON.parse(sql.prepare('SELECT payload FROM sgs_terms JOIN sgs_club ON sgs_terms.id=sgs_club.selected').get().payload);
const at=n=>termFromDB().desks.find(m=>m.number===n).games.filter(g=>!g.void).map(g=>g.result);

try{
  begin('四个独立窗口，管理员生成两种邀请码');
  const [admin,first,second,spectator]=await Promise.all([
    seat('admin',1440,920),seat('first',390,844),seat('second',412,915),seat('spectator',1320,920)
  ]);
  const [a,p,q,v]=[admin.p,first.p,second.p,spectator.p];
  await login(admin,owner,'owner');
  await act(a,'club').click();
  const editor=await issue(a,'editor'),viewer=await issue(a,'viewer');
  await modal(a,'cancel').click();
  assert.ok(editor!==viewer);
  await Promise.all([login(first,editor,'editor'),login(second,editor,'editor'),login(spectator,viewer,'viewer')]);
  await readOnly(v);

  begin('录入名单后，两部手机同时开不同桌');
  await act(a,'bulk').click();
  await a.locator('textarea[name=pairs]').fill('风队，东一，东二\n山队，南一，南二\n林队，西一，西二\n海队，北一，北二');
  await submit(a,'bulk');
  await a.locator('#modal').waitFor({state:'hidden'});
  await Promise.all([p,q].map(x=>act(x,'bulk').waitFor({state:'hidden'})));
  await Promise.all([prepareOpen(p,1,['风队','山队']),prepareOpen(q,2,['林队','海队'])]);
  const opening=await simultaneous('open',first,second,()=>Promise.all([submit(p,'open'),submit(q,'open')]));
  assert.deepEqual(opening.statuses,[200,200]);
  assert.equal(termFromDB().desks.length,2);
  await Promise.all([a,p,q,v].flatMap(x=>[desk(x,1).waitFor(),desk(x,2).waitFor()]));
  await readOnly(v);
  await act(p,'winner','[data-side=A]').filter({hasText:'风队'}).waitFor();
  await act(q,'winner','[data-side=B]').filter({hasText:'海队'}).waitFor();
  await nav(v,'rank');

  begin('异桌同时提交，观众和管理员自动更新排名');
  await Promise.all([winner(p,'A'),winner(q,'B')]);
  const initial=await simultaneous('add',first,second,()=>Promise.all([result(p,'A2'),result(q,'B3')]));
  assert.deepEqual(initial.statuses,[200,200]);
  const start=performance.now();
  await Promise.all([seeTotals(p,8,3),seeTotals(q,4,7),verifyRanking(v,{风队:8,山队:3,林队:4,海队:7})]);
  console.log('观众等待首批积分',Math.round(performance.now()-start),'ms');
  await readOnly(v);
  await nav(a,'rank');
  await verifyRanking(a,{风队:8,山队:3,林队:4,海队:7});
  assert.deepEqual(at(1),['A2']);assert.deepEqual(at(2),['B3']);

  begin('同桌同版本提交两种赛果，只接受一份');
  await desk(q,1).click();
  await seeTotals(q,8,3);
  await Promise.all([winner(p,'B'),winner(q,'A')]);
  const conflict=await simultaneous('add',first,second,()=>Promise.all([result(p,'B2'),result(q,'A3')]));
  assert.deepEqual([...conflict.statuses].sort(),[200,409]);
  const rejected=conflict.statuses[0]===409?p:q;
  await rejected.locator('#notice.bad').filter({hasText:/变化|更新|核对/}).waitFor();
  const won=conflict.submissions.find(x=>x.status===200).result;
  assert.deepEqual(at(1),['A2',won]);
  const [wind,mountain]=won==='B2'?[11,11]:[15,7];
  await Promise.all([seeTotals(p,wind,mountain),seeTotals(q,wind,mountain),
    verifyRanking(v,{风队:wind,山队:mountain,林队:4,海队:7})]);

  begin('服务已入账但响应丢失，待交副本重载，按原编号确认');
  first.drop='add';
  await winner(p,'A');await result(p,'A4');
  await act(p,'clubRepeat').waitFor();
  const lost=events.at(-1);
  assert.equal(lost.status,200);assert.equal(lost.result,'A4');
  assert.deepEqual(at(1),['A2',won,'A4']);
  assert.ok(await p.evaluate(()=>!!sessionStorage.getItem('sgs/online-pending/1')));
  await verifyRanking(v,{风队:wind+6,山队:mountain+5,林队:4,海队:7});
  first.network='online';
  await p.reload({waitUntil:'domcontentloaded'});
  await act(p,'clubRepeat').waitFor();
  await act(p,'clubRepeat').click();
  await act(p,'clubRepeat').waitFor({state:'hidden'});
  await idle(p);
  const retry=events.at(-1);
  assert.equal(retry.status,200);
  assert.ok(retry.req===lost.req);
  assert.equal(events.filter(x=>x.req===lost.req).length,2);
  assert.deepEqual(at(1),['A2',won,'A4']);
  assert.ok(await p.evaluate(()=>!sessionStorage.getItem('sgs/online-pending/1')));

  begin('退出后以观众身份登录，检查只读与历史记录');
  await leave(first);
  await login(first,viewer,'viewer');
  await readOnly(p);
  await nav(p,'history');
  await p.locator('.historySummary').filter({hasText:/4 条记录/}).waitFor();
  await readOnly(p);
  assert.ok(!events.some(x=>x.label==='spectator'));
  await nav(v,'home');
  await desk(v,1).click();
  await seeTotals(v,wind+6,mountain+5);
  await readOnly(v);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sgs_receipts').get().n,7);
  assert.equal(events.length,9);

  begin('观众打开明细、名单和队伍页面，始终无记分与改分操作');
  await act(v,'detail').click();
  await v.locator('dialog[open] .detailScore').waitFor();
  await readOnly(v);
  await v.keyboard.press('Escape');
  await nav(v,'teams');
  await readOnly(v);
  await act(v,'teamView').click();
  await v.locator('dialog[open] .statStrip').waitFor();
  await readOnly(v);
  await v.keyboard.press('Escape');
  await nav(v,'rank');
  const scores=(x,y)=>({风队:wind+6,山队:mountain+5,林队:x,海队:y});
  await verifyRanking(v,scores(4,7));

  begin('第二桌在发送前断网，保留原请求，联网后重试');
  await desk(q,2).click();
  await seeTotals(q,4,7);
  second.network='offline';
  await winner(q,'B');await result(q,'B2');
  await act(q,'clubRepeat').waitFor();
  const unconfirmed=await q.evaluate(()=>JSON.parse(sessionStorage.getItem('sgs/online-pending/1'))?.req);
  assert.ok(unconfirmed&&events.every(e=>e.req!==unconfirmed));
  assert.deepEqual(at(2),['B3']);
  await act(q,'club').click();
  await modal(q,'clubLeave').click();
  await q.locator('dialog[open] .dialogError').filter({hasText:/核对/}).waitFor();
  await modal(q,'cancel').click();
  second.network='online';
  await checkedAction(q,'add',()=>act(q,'clubRepeat').click());
  assert.ok(events.at(-1).req===unconfirmed);
  await seeTotals(q,7,15);
  assert.deepEqual(at(2),['B3','B2']);
  await verifyRanking(v,scores(7,15));

  begin('第二桌更正、作废、恢复、收桌，验证观众自动重算');
  await amendSecond(q,'A4');
  await verifyRanking(v,scores(10,12));
  const row=q.locator('.scoreLog .logRow').filter({hasText:'第 2 局'});
  await row.locator('[data-action=edit]').click();
  await modal(q,'void').click();
  await checkedAction(q,'void',()=>modal(q,'voidNow').click());
  await verifyRanking(v,scores(4,7));
  await row.locator('[data-action=edit]').click();
  await checkedAction(q,'restore',()=>modal(q,'restoreNow').click());
  await verifyRanking(v,scores(10,12));
  await act(q,'closeDesk').click();
  await checkedAction(q,'close',()=>modal(q,'closeNow').click());
  await q.locator('.desk .closedLine').filter({hasText:/已收桌/}).waitFor();
  assert.equal(await act(q,'reopen').count(),0);
  assert.equal(await act(q,'edit').count(),0);
  await nav(a,'home');
  await desk(a,2).click();
  await a.locator('.desk .closedLine').filter({hasText:/已收桌/}).waitFor();
  await amendSecond(a,'B4');
  await verifyRanking(v,scores(9,13));
  assert.deepEqual(at(2),['B3','B4']);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sgs_receipts').get().n,13);
  assert.equal(events.length,15);

  begin('管理员撤销观众码，两个观看窗口自动退出，记分员保持在线');
  await act(a,'club').click();
  await modal(a,'manageCode','[data-role=viewer][data-op=revoke]').click();
  await modal(a,'clubConfirm').click();
  await modal(a,'manageCode','[data-role=viewer][data-op=issue]').waitFor();
  await Promise.all([v,p].map(x=>x.locator('#joinCode').waitFor()));
  await q.locator('body[data-club=editor]').waitFor();
  for(const x of [p,v]){
    assert.ok(await x.evaluate(()=>!sessionStorage.getItem('sgs/online-session/1')));
    assert.equal(await x.locator('#root').getByText('风队',{exact:true}).count(),0);
  }
  assert.equal(await v.locator('#joinCode').inputValue(),'');
  await v.locator('#joinCode').fill(viewer);
  await v.locator('#leagueJoin button[type=submit]').click();
  await v.locator('.joinError').filter({hasText:/无效|撤销|失效/}).waitFor();
  assert.equal(await v.locator('body[data-club]').count(),0);
  assert.ok(!events.some(x=>x.label==='spectator'));
  assert.deepEqual(errors,[]);
  console.log('通过，4 个隔离会话，2 桌，5 局，13 条成功操作回执，1 次冲突，2 种断网重试，2 个观众被撤销。');
}catch(e){
  console.error('未通过',stage,clean(e.message));
  console.error('页面错误',errors.slice(0,8));
  for(const {label,p} of pages){
    const details=await p.evaluate(()=>({
      role:document.body.dataset.club,
      error:document.querySelector('.joinError:not(:empty),.dialogError:not(:empty),#notice.bad:not([hidden])')?.textContent,
      actions:[...document.querySelectorAll('dialog[open] button,#root button')].filter(b=>b.getClientRects().length)
        .slice(0,35).map(b=>b.dataset.action||b.type)
    })).catch(()=>null);
    console.error(label,clean(JSON.stringify(details)));
  }
  process.exitCode=1;
}finally{
  closing=true;
  await browser.close();
  sql.close();
}
