// Full generated Worker, three isolated browser contexts and a fresh SQLite D1 binding.
// No credentials or network. AI and the optional pre-2.0 response are synthetic.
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
const temp=execFileSync('mktemp',['-d',join(tmpdir(),'sgs-dual-online.XXXXXXXX')],{encoding:'utf8'}).trim();
const builder=fileURLToPath(new URL('../云服务/package-site.mjs',import.meta.url));
execFileSync(process.execPath,[builder,temp]);
copyFileSync(join(temp,'worker/index.js'),join(temp,'worker.mjs'));
const {default:worker}=await import(pathToFileURL(join(temp,'worker.mjs')));
const {env,sql}=isolated();
for(const name of readdirSync(join(temp,'drizzle')).sort()){
  const text=readFileSync(join(temp,'drizzle',name),'utf8');
  for(const s of text.split('--> statement-breakpoint'))if(s.trim())sql.exec(s);
}
const owner='SGS-OWNER-'+randomBytes(24).toString('hex');
env.SGS_OWNER_HASH=createHash('sha256').update(owner).digest('hex');
const site='https://board.invalid',errors=[],aiCalls=[],writes=[];
const clean=msg=>msg.replace(/SGS-OWNER-[\da-f]+|sgs[ev]-[\da-f]+/gi,'<test>');
async function issue(role){
  const r=await worker.fetch(new Request(site+'/api/invites',{method:'POST',headers:{'Content-Type':'application/json','X-SGS-Invite':owner},body:JSON.stringify({op:'issue',role})}),env);
  assert.equal(r.status,200);return (await r.json()).code;
}
const browser=await chromium.launch({executablePath:process.env.CHROME||undefined,headless:true,
  args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-first-run']});
let closing=false;
async function seat(role,code,width,old=false){
  const c=await browser.newContext({viewport:{width,height:900},locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block',reducedMotion:'reduce'});
  const p=await c.newPage();
  p.setDefaultTimeout(11000);p.on('pageerror',e=>errors.push(role+' '+clean(e.message)));
  p.drop=false;
  await c.route('**/*',async route=>{
    const q=route.request(),url=new URL(q.url());
    try{
      if(url.origin!==site)throw Error('Attempted external request');
      if(url.pathname==='/api/ai/status')return route.fulfill({json:{provider:'openai',available:{openai:true,deepseek:true},models:{openai:'gpt-6.2-sol',deepseek:'deepseek-flash'}}});
      if(url.pathname==='/api/ai/analyze'){
        if(role!=='owner')throw Error('Non-owner AI');
        aiCalls.push(q.postDataJSON());
        return route.fulfill({json:{text:'抽查漏盲与计时记录。'}});
      }
      const body=q.postData()??undefined;
      const result=await worker.fetch(new Request(url,{method:q.method(),headers:q.headers(),body}),env);
      let bytes=Buffer.from(await result.arrayBuffer());
      if(old&&url.pathname==='/api/read'){
        const data=JSON.parse(bytes);delete data.unifiedVersion;delete data.term?.unified;
        bytes=Buffer.from(JSON.stringify(data));
      }
      if(url.pathname==='/api/write'){
        const {op,req}=q.postDataJSON();writes.push({op,req,role,status:result.status});
        if(p.drop===op){p.drop=false;return route.abort('connectionreset')}
      }
      await route.fulfill({body:bytes,status:result.status,headers:Object.fromEntries(result.headers)});
    }catch(e){if(!closing)errors.push(clean(e.message));await route.abort().catch(()=>{})}
  });
  await p.goto(site+'/#login');
  await p.locator('#joinCode').fill(code);
  await p.locator('#leagueJoin button[type=submit]').click();
  await p.locator('body[data-club="'+role+'"] #root[aria-busy=false]').waitFor();
  return p;
}
const click=(p,action,more='')=>p.locator('[data-action="'+action+'"]'+more+':visible').first().click();
const hit=(p,key,more='')=>click(p,'un-'+key,more);
const field=(p,k)=>p.locator('dialog[open] [name="'+k+'"]');
const submit=p=>p.locator('dialog[open] button[type=submit]');
const section=(p,k)=>hit(p,'section','[data-key="'+k+'"]');
const close=p=>click(p.locator('dialog[open]'),'cancel');
const idle=p=>p.locator('body:not(.writing)').waitFor();
const waitFor=(p,test)=>p.waitForFunction(test);
const sync=async p=>{await p.evaluate(()=>refresh(true));await idle(p)};
async function save(p){
  await submit(p).click();await p.locator('dialog[open]').waitFor({state:'detached'});await idle(p);
}
async function record(p,card){
  await hit(p,'round');
  await p.locator('dialog[open] select[name^=gd]').selectOption(card);
  await field(p,'by').fill('桌甲');
}
async function download(p,label){
  const [d]=await Promise.all([p.waitForEvent('download'),click(p,'export')]);
  const file=join(temp,label+'.xlsx');await d.saveAs(file);return file;
}
try{
  const a=await seat('owner',owner,1440);
  const editor=await issue('editor'),viewer=await issue('viewer');
  const old=await seat('owner',owner,1250,true);
  await click(old,'nav','[data-to=unified]');
  await old.getByText('当前服务尚未升级').waitFor();
  assert.equal(await old.locator('[data-action=un-add]').count(),0);
  await click(old,'nav','[data-to=home]');await old.close();
  await click(a,'nav','[data-to=unified]');
  await hit(a,'add');
  await field(a,'names').fill(Array.from({length:15},(_,i)=>'测试席'+(i+1)).concat('未下场').join('\n'));
  await save(a);
  const [e,v]=await Promise.all([seat('editor',editor,390),seat('viewer',viewer,320)]);
  assert.equal(await v.evaluate(()=>T.unified.players.length),0);
  assert.equal(await e.evaluate(()=>T.unified.players.length),16);
  await hit(e,'draw');
  const select=e.locator('dialog[open] select[data-seat]');
  assert.equal(await field(e,'day').getAttribute('readonly')!==null,true);
  for(let i=0;i<14;i++)await select.nth(i).selectOption(i<8?'gd':'tx');
  await select.nth(0).selectOption('');
  assert.equal(await submit(e).isDisabled(),true);
  await select.nth(0).selectOption('gd');await field(e,'by').fill('排桌员');
  await select.nth(0).selectOption('flex');
  assert.match(await e.locator('#uSelection').innerText(),/调剂者中 0 人打德州，1 人打掼蛋/);
  e.drop='uDraw';await save(e);
  await click(e,'clubRepeat');await idle(e);
  const batch=writes.filter(x=>x.op==='uDraw');
  assert.equal(batch.length,2);assert.equal(batch[0].req,batch[1].req);
  for(const q of [a,e,v]){
    await sync(q);
    await waitFor(q,()=>T.unified.matches.length===3);
    const seats=await q.evaluate(()=>T.unified.matches.map(m=>m.players.length));
    assert.deepEqual(seats,[4,4,6]);
  }
  await section(v,'people');
  assert.equal(await v.locator('.u-player').count(),14);
  assert.ok(!await v.evaluate(()=>JSON.stringify(T).includes('未下场')));
  await section(v,'tables');
  for(const act of ['add','rename','open','draw','round','hold','confirm','void','correct','penalty','invite']){
    assert.equal(await v.locator('[data-action=un-'+act+']:visible').count(),0);
  }
  assert.equal(await e.locator('[data-action=un-invite]:visible').count(),0);
  await hit(e,'round');
  const chips=[900,500,400,300,300,0];
  for(let j=0;j<6;j++)await field(e,'chip0').nth(j).fill(String(chips[j]));
  for(const [name,n] of Object.entries({hands0:7,wait0:12,missed0:1,by:'记分乙'}))await field(e,name).fill(String(n));
  await e.locator('dialog .u-entry summary').click();
  await field(e,'duration0').fill('13:00');await field(e,'firstOut0').fill('14:30');
  await submit(e).click();await e.locator('dialog .dialogError:visible').waitFor();
  await field(e,'firstOut0').fill('01:00');await save(e);
  const observed=await e.evaluate(()=>T.unified.matches[2].rounds[0]);
  assert.equal(observed.duration,780);assert.equal(observed.firstOut,60);
  await hit(e,'round');
  for(let i=0;i<6;i++)await field(e,'chip1').nth(i).fill('400');
  for(const [name,n] of Object.entries({hands1:5,wait1:0,missed1:0,by:'记分乙'}))await field(e,name).fill(String(n));
  await save(e);await sync(a);await hit(a,'confirm');await field(a,'by').fill('总复核');await save(a);
  await sync(v);await section(v,'rank');await hit(v,'mode','[data-key=tx]');
  assert.equal(await v.locator('.u-standing').count(),6);
  assert.ok(!await v.evaluate(()=>JSON.stringify(T).includes('总复核')));
  await sync(e);
  for(const q of [e,a])await q.locator('[data-action=un-pick]').first().click();
  await record(a,'B3');await record(e,'A2');await save(e);
  await sync(a);
  await submit(a).click();
  await a.locator('.dialogError:visible').waitFor();assert.match(await a.locator('.dialogError').innerText(),/新记录/);
  await close(a);
  for(const result of ['A3','A4','B3']){await record(e,result);await save(e)}
  await sync(a);await hit(a,'confirm');await field(a,'by').fill('裁判');await save(a);
  await sync(v);
  assert.equal(await v.evaluate(()=>T.unified.matches[0].rounds.join(',')),'A2,A3,A4,B3');
  assert.ok(await v.evaluate(()=>T.unified.matches.every(m=>m.log.length===0&&!m.signer&&!m.reviewer)));
  await section(a,'stats');
  assert.match(await a.locator('.u-record').first().innerText(),/漏大盲/);
  await hit(a,'detail');
  await a.locator('dialog[open]').getByText(/上段 .*漏大盲/).first().waitFor();
  await close(a);await hit(a,'ai');
  await field(a,'uProvider').selectOption('deepseek');
  assert.equal(aiCalls.length,0);await save(a);
  await a.getByText('抽查漏盲与计时记录。').waitFor();
  assert.equal(aiCalls.length,1);
  assert.equal(aiCalls[0].provider,'deepseek');
  const payload=aiCalls[0].analysis;
  assert.deepEqual(Object.keys(payload).sort(),['groups','kind','repeat']);
  assert.equal(payload.groups[0][1],1);assert.equal(payload.groups[3][1],1);
  assert.deepEqual(payload.groups[3].slice(3),[1,1]);
  assert.ok(payload.groups.flat().every(Number.isInteger));
  assert.doesNotMatch(JSON.stringify(payload),/记分乙|总复核|测试席|未下场|chips/);
  const fa=await download(a,'owner'),fv=await download(v,'viewer');
  execFileSync(process.env.SGS_QA_PY||'python3',['-IB','-c',[
    'import openpyxl,sys',
    'a,v=[openpyxl.load_workbook(f) for f in sys.argv[1:]]',
    'assert len(a.worksheets)==len(v.worksheets)==6',
    'assert a.worksheets[3].max_row==18 and v.worksheets[3].max_row==16',
    'assert a.worksheets[5].max_row>10 and v.worksheets[5].max_row==2',
    'assert a.worksheets[4]["S11"].value==780 and a.worksheets[4]["T11"].value==60',
    'assert a.worksheets[4].max_column==29 and v.worksheets[4].max_column==29',
    'assert [cell.value for cell in a.worksheets[4]["W11:AC11"][0]]==[7,12,1,5,0,0,3]',
    'assert a.worksheets[3]["M3"].value=="进行中" and v.worksheets[3]["M3"].value=="进行中"',
    'assert all(x is None for row in list(v.worksheets[4].values)[2:] for x in row[14:16])',
    'assert all(r[3] is not None for r in list(a.worksheets[3].values)[2:])'
  ].join('\n'),fa,fv]);
  await click(a,'clubFiles');await a.locator('#modal .clubArchive').getByText(/综合赛 16 人 3 场/).waitFor();
  const [d]=await Promise.all([a.waitForEvent('download'),click(a,'clubDownload')]);
  const file=join(temp,'copy.json');await d.saveAs(file);
  if(!await a.locator('#sharedArchive').isVisible())await click(a,'clubFiles');
  await a.locator('#sharedArchive').setInputFiles(file);
  await a.locator('#copyCounts').getByText(/综合赛 16 人 3 场/).waitFor();
  const tid=await a.evaluate(()=>T.id);
  await click(a,'clubRestore');
  await a.waitForFunction(original=>T.id!==original&&T.unified?.matches.length===3,tid);
  assert.equal(await v.evaluate(()=>T.id),tid);
  assert.equal(await a.evaluate(()=>T.unified.matches[2].rounds[0].duration),780);
  const restored=await a.evaluate(()=>T.unified);
  await click(a,'term');await click(a,'manageTerm');
  await a.locator('dialog[open]').getByText(/综合赛 16 人 · 3 场/).waitFor();
  await click(a,'restartTerm');await click(a,'archiveConfirm');
  await a.waitForFunction(()=>T.unified?.matches.length===0);
  assert.deepEqual(await a.evaluate(()=>T.unified.players),restored.players);
  await click(a,'term');await click(a,'showBin');
  const bin=a.locator('.binList li').filter({hasText:'综合赛 3 场'}).first();
  await click(bin,'restoreAsk');await save(a);
  await a.waitForFunction(()=>T.unified?.matches.length===3);
  assert.deepEqual(await a.evaluate(()=>T.unified),restored);
  await section(a,'season');
  assert.ok(await a.locator('[data-action=un-uReview]').isDisabled());
  await section(a,'tables');
  for(const code of ['A4','B3','A3','B4']){await record(a,code);await save(a)}
  await hit(a,'confirm');await field(a,'by').fill('第二位裁判');await save(a);
  await section(a,'season');await hit(a,'uReview');
  await field(a,'by').fill('公示经办');await save(a);
  assert.ok(await a.locator('[data-action=un-uSeal]').isDisabled());
  for(const q of [e,v]){
    await sync(q);await section(q,'season');
    assert.equal(await q.locator('[data-action=un-uSeal],[data-action=un-uReopen]').count(),0);
    assert.equal(await q.evaluate(()=>JSON.stringify(T).includes('公示经办')),false);
    assert.equal(await q.evaluate(()=>T.unified.season.at(-1).op),'uReview');
    await section(q,'tables');
    assert.equal(await q.locator('[data-action=un-open]').count(),0);
  }
  // Advance only this process's synthetic service clock. The client still uses its actual clock.
  const originalNow=Date.now;
  try{
    Date.now=()=>originalNow()+48*3600000+1000;
    await sync(a);
    await a.locator('[data-action=un-uSeal]:enabled').waitFor();
    await hit(a,'uSeal');await field(a,'by').fill('公示经办');await field(a,'reviewer').fill('封榜见证');await save(a);
    for(const q of [a,e,v]){
      await sync(q);
      assert.equal(await q.evaluate(()=>T.unified.season.at(-1).op),'uSeal');
      assert.equal(await q.evaluate(()=>JSON.stringify(T).includes('封榜见证')),q===a);
    }
    const ownerFile=await download(a,'sealed-owner'),viewerFile=await download(v,'sealed-viewer');
    execFileSync(process.env.SGS_QA_PY||'python3',['-IB','-c',[
      'import sys,openpyxl','a,v=[openpyxl.load_workbook(f) for f in sys.argv[1:]]',
      'assert a.worksheets[3]["M3"].value==v.worksheets[3]["M3"].value=="已封榜"',
      'assert list(a.worksheets[5].values)[-1][3:6]==("uSeal","公示经办","封榜见证")',
      'assert v.worksheets[5].max_row==2'
    ].join('\n'),ownerFile,viewerFile]);
    await hit(a,'uReopen');await field(a,'by').fill('核查甲');await field(a,'reviewer').fill('核查乙');
    await field(a,'reason').fill('核查公开榜单');await save(a);
    await hit(a,'uReview');await field(a,'by').fill('核查甲');await save(a);
    assert.ok(await a.locator('[data-action=un-uSeal]').isDisabled());
  }finally{Date.now=originalNow}
  console.log('PASS voluntary draw, editor date, public review, 48-hour host clock, double seal, redacted workbook, reopening and restart of the appeal window');
  assert.deepEqual(errors,[]);
  console.log('PASS hosted 3 roles, legacy fallback, 14-seat draw, lost receipt, two simultaneous games, timer, stale write, masked AI, viewer Excel, restore');
}finally{
  closing=true;await browser.close();sql.close();
  if(errors.length)console.error(errors);
}
