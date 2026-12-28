'use strict';
// Run against the actual local service in a new scorebook. No live league or personal data.
const {chromium}=require('playwright');
const {execFileSync,spawn}=require('node:child_process');
const {once}=require('node:events');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const work=execFileSync('mktemp',['-d',path.join(os.tmpdir(),'sgs-unified.XXXXXXXX')],{encoding:'utf8'}).trim();
const out=process.env.SGS_QA||work;
const python=process.env.SGS_QA_PY||'python3';
const source=process.argv[2]||path.resolve(__dirname,'../服务/server.py');
fs.mkdirSync(out,{recursive:true});
let host,browser,p;
const errors=[];
async function launch(){
  host=spawn(python,['-I','-B','-u',source,'--port','0','--data-dir',path.join(work,'desk')],{stdio:['ignore','pipe','inherit']});
  const [url]=await Promise.race([once(host.stdout,'data'),once(host,'exit').then(()=>{throw Error('startup')})]);
  assert.ok(String(url).startsWith('http://127.0.0.1:'));return String(url).trim();
}
async function stop(){if(host?.exitCode===null&&host.signalCode===null){host.kill('SIGTERM');await once(host,'exit')}}
async function page(url,width=1440){
  const pc=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',viewport:{width,height:900},serviceWorkers:'block'});
  const q=await pc.newPage();
  q.setDefaultTimeout(6500);
  q.on('pageerror',e=>errors.push(e.message));
  await q.addInitScript(()=>sessionStorage.setItem('sgs/local-window/1','1'));
  await q.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await q.goto(url);
  await q.waitForFunction(()=>typeof T!=='undefined'&&T);
  return q;
}
const b=(q,k,x='')=>q.locator('[data-action="'+k+'"]'+x+':visible').first();
const hit=(q,k,x='')=>b(q,'un-'+k,x).click();
const modal=q=>q.locator('#modal[open]');
const field=(q,n)=>modal(q).locator('[name="'+n+'"]');
const fill=(q,n,v)=>field(q,n).fill(String(v));
const submit=q=>modal(q).locator('button[type=submit]');
const close=q=>b(modal(q),'cancel').click();
const ready=q=>q.locator('body:not(.writing)').waitFor();
const check=async q=>{await q.locator('#modal').waitFor({state:'hidden'});await ready(q)};
async function save(q){await submit(q).click();await check(q)}
async function show(q,key){await hit(q,'section','[data-key="'+key+'"]')}
const latest=q=>q.evaluate(()=>T.unified.matches.at(-1));
async function fit(q,label,width,shot=false){
  await q.setViewportSize({width,height:width<=430?850:950});
  await q.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const overflow=await q.evaluate(()=>[document.documentElement,...document.querySelectorAll('.u-room,.u-panel,.u-grid,.u-record,.u-standing,.u-fields,.u-top,.dialogBody,.btn:not(.termControl)')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+4).map(el=>[el.className,el.clientWidth,el.scrollWidth]));
  assert.deepEqual(overflow,[],label+' '+width+'px overflow '+JSON.stringify(overflow));
  if(shot)await q.screenshot({path:path.join(out,'dual-'+label+'-'+width+'.png'),animations:'disabled',fullPage:true,timeout:30000});
}
async function open(q,game,count,options={}){
  await hit(q,'open','[data-game="'+game+'"]');
  if(options.day)await fill(q,'day',options.day);
  if(options.friendly)await field(q,'official').selectOption('0');
  if(options.minutes)await field(q,'minutes').selectOption(String(options.minutes));
  for(let i=0;i<count;i++)await field(q,'players').nth(i).check();
  await fill(q,'by','开桌员');
  if(count===8){
    assert.match(await q.locator('#uSelection').innerText(),/八人桌/);
    await field(q,'minutes').selectOption('40');
    await field(q,'slow').check();
    await fit(q,'open',390,true);
  }
  await save(q);
  const m=await latest(q);
  assert.equal(m.players.length,count);assert.equal(m.game,game);
  return m;
}
async function chips(q,i,a,invalid=false){
  const boxes=field(q,'chip'+i);
  assert.equal(await boxes.count(),a.length);
  if(invalid)assert.equal(await submit(q).isDisabled(),true);
  for(const [j,n] of a.entries())await boxes.nth(j).fill(String(n));
  if(invalid){
    await boxes.last().fill(String(a.at(-1)+10));
    assert.equal(await submit(q).isDisabled(),true);
    assert.match(await modal(q).innerText(),/多 10/);
    await boxes.last().fill(String(a.at(-1)));
    assert.equal(await submit(q).isDisabled(),false);
  }
  await fill(q,'hands'+i,6);await fill(q,'wait'+i,1);await fill(q,'missed'+i,0);
}
async function confirm(q){
  await hit(q,'confirm');await fill(q,'by','记分员');
  await submit(q).click();
  await modal(q).locator('.dialogError:visible').waitFor();
  assert.match(await modal(q).innerText(),/另一位/);
  await fill(q,'by','复核员');await save(q);
  assert.equal((await latest(q)).status,'confirmed');
}
async function change(q,key,expected,fn){
  await show(q,'history');await hit(q,'detail');
  await hit(modal(q),key);
  await fill(q,'reason','隔离测试中复查');await fill(q,'by',key==='correct'?'记分员':'负责人');
  if(['penalty','void'].includes(key))await fill(q,'reviewer','监督员');
  if(fn)await fn();
  await save(q);assert.equal((await latest(q)).status,expected);
}
async function scoped(q){
  await hit(q,'invite');const url=await modal(q).locator('a[target="_blank"]').getAttribute('href');await close(q);
  const phone=await page(url,375);
  await phone.locator('.u-mobile').waitFor();
  assert.deepEqual(await phone.evaluate(()=>[T.teams.length,T.desks.length,T.unified.players.length,T.unified.matches.length]),[0,0,4,1]);
  return phone;
}
async function testSession(q){
  const day=await q.evaluate(()=>shift(state.today,-4));
  await show(q,'tables');await hit(q,'draw');await fill(q,'day',day);
  const selects=modal(q).locator('select[data-seat]');
  for(let j=0;j<8;j++)await selects.nth(j).selectOption('flex');
  assert.deepEqual(await field(q,'txSeats').locator('option').evaluateAll(ops=>ops.map(el=>el.value)),['0','4','8']);
  await field(q,'txSeats').selectOption('8');
  await selects.nth(0).selectOption('gd');await selects.nth(1).selectOption('tx');
  assert.equal(await field(q,'txSeats').inputValue(),'4');
  assert.match(await q.locator('#uSelection').innerText(),/调剂者中 3 人打德州，3 人打掼蛋/);
  await fill(q,'by','排桌员');await save(q);
  assert.ok(await q.evaluate(()=>{
    const {players,matches}=T.unified;
    return matches.at(-2).players.includes(players[0].id)&&matches.at(-1).players.includes(players[1].id)
      &&new Set(matches.slice(-2).flatMap(m=>m.players)).size===8;
  }));
  await show(q,'season');assert.ok(await b(q,'un-uReview').isDisabled());
  await show(q,'tables');
  const phone=await scoped(q);
  await hit(phone,'blinds');
  const mark=async (...ids)=>{
    for(const seat of ids)await modal(phone).locator('[name=out][value="'+seat+'"]').check();
    await hit(modal(phone),'hand');
  };
  await mark(0,1,2,3);
  assert.match(await modal(phone).innerText(),/至少要有一人/);
  await close(phone);await hit(phone,'blinds');
  await mark(1,3);
  assert.match(await modal(phone).innerText(),/小盲 10 · 庄家/);
  assert.match(await modal(phone).locator('.u-seats strong').first().innerText(),/3 号/);
  await fit(phone,'heads-up',320,true);
  await hit(modal(phone),'round');
  assert.equal(await field(phone,'hands0').inputValue(),'1');
  assert.equal(await field(phone,'missed0').inputValue(),'1');
  await field(phone,'chip0').first().fill('800');await fill(phone,'wait0',2);await close(phone);
  await hit(phone,'blinds');await mark(2);assert.equal(await modal(phone).locator('[data-action=un-hand]').count(),0);
  await hit(modal(phone),'undoHand');await mark(2);
  await hit(modal(phone),'round');
  assert.equal(await field(phone,'hands0').inputValue(),'2');
  assert.equal(await field(phone,'missed0').inputValue(),'0');
  assert.equal(await field(phone,'wait0').inputValue(),'');
  assert.equal(await field(phone,'chip0').first().inputValue(),'800');
  assert.match(await modal(phone).innerText(),/旧余额可能已过期/);
  assert.ok(await field(phone,'checkAfterHand').evaluate(el=>el.validity.valueMissing));
  await hit(modal(phone),'counter');
  await modal(phone).locator('[data-to-seat]').selectOption('0');
  const ten=modal(phone).locator('[data-chip-value="10"]');
  await ten.fill('41');await hit(modal(phone),'putCount');
  assert.match(await modal(phone).innerText(),/请核对枚数/);
  await ten.fill('16');
  for(const [value,count] of [[20,12],[50,8],[100,8]])
    await modal(phone).locator('[data-chip-value="'+value+'"]').fill(String(count));
  await hit(modal(phone),'putCount');
  const amounts=field(phone,'chip0');
  assert.equal(await amounts.nth(0).inputValue(),'1600');
  await hit(modal(phone),'counter');await field(phone,'unit0').selectOption('net');
  assert.equal(await amounts.nth(0).inputValue(),'1200');
  await amounts.nth(1).fill('400');await hit(modal(phone),'sign','[data-seat="1"]');
  assert.equal(await amounts.nth(1).inputValue(),'-400');
  await fit(phone,'net',320,true);
  await phone.reload();await hit(phone,'round');
  assert.match(await modal(phone).innerText(),/已恢复/);
  assert.equal(await field(phone,'unit0').inputValue(),'net');
  assert.equal(await amounts.nth(1).inputValue(),'-400');
  for(let j=2;j<=3;j++)await amounts.nth(j).fill('-400');
  await fill(phone,'wait0',5);await fill(phone,'by','记分甲');
  assert.ok(await field(phone,'checkAfterHand').evaluate(el=>el.validity.valueMissing));
  await field(phone,'checkAfterHand').check();await save(phone);
  assert.deepEqual((await latest(phone)).rounds[0],{chips:[1600,0,0,0],hands:2,wait:5,missed:0});
  await hit(phone,'blinds');assert.equal(await modal(phone).locator('#nextBlind').inputValue(),'3');
  await mark();await hit(modal(phone),'round');
  assert.equal(await field(phone,'missed1').inputValue(),'3');
  await field(phone,'chip1').first().fill('400');await close(phone);await hit(phone,'round');
  await hit(modal(phone),'clearAmounts');
  assert.equal(await field(phone,'chip1').first().inputValue(),'');
  for(let j=0;j<4;j++)await field(phone,'chip1').nth(j).fill('400');
  await fill(phone,'wait1',0);await fill(phone,'by','记分甲');await save(phone);
  await hit(phone,'confirm');await fill(phone,'by','复核乙');await save(phone);
  assert.equal((await latest(phone)).status,'confirmed');
  await q.evaluate(()=>refresh(true));await q.waitForFunction(()=>T.unified.matches.at(-1).status==='confirmed');
  for(const [j,r] of ['A2','B3','A3','B2'].entries()){
    await hit(q,'round');await field(q,'gd'+j).selectOption(r);await fill(q,'by','桌甲');await save(q);
  }
  await hit(q,'confirm');await fill(q,'by','桌乙');await save(q);
  await show(q,'season');await fit(q,'preflight',320,true);
  await hit(q,'uReview');await fill(q,'by','负责人');await save(q);
  assert.ok(await b(q,'un-uSeal').isDisabled());
  await phone.evaluate(()=>refresh(true));await phone.waitForFunction(()=>!!sessionError);
  await phone.close();
  await show(q,'people');assert.equal(await q.locator('[data-action=un-add]').count(),0);
  await show(q,'tables');assert.equal(await q.locator('[data-action=un-open]').count(),0);
  await show(q,'history');await hit(q,'detail');
  assert.equal(await modal(q).locator('[data-action=un-correct]').count(),0);await close(q);
  await show(q,'season');await hit(q,'uReopen');
  await fill(q,'by','检查员');await fill(q,'reviewer','检 查 员');await fill(q,'reason','收到遗漏申诉');
  await submit(q).click();assert.match(await modal(q).innerText(),/另一位/);
  await fill(q,'reviewer','旁证');await save(q);
  assert.equal(await q.evaluate(()=>T.unified.season.at(-1).op),'uReopen');
  await hit(q,'uReview');await fill(q,'by','负责人');await save(q);
  await q.reload();await q.locator('.u-stage').waitFor();
  await hit(q,'section','[data-key=season]');assert.ok(await b(q,'un-uSeal').isDisabled());
  await fit(q,'appeal',1440,true);
  const [d]=await Promise.all([q.waitForEvent('download'),b(q,'export').click()]);
  const file=path.join(work,'公示.xlsx');await d.saveAs(file);
  execFileSync(python,['-IB','-c',[
    'import openpyxl,sys','b=openpyxl.load_workbook(sys.argv[1])','assert b.worksheets[3]["M3"].value=="公示中"',
    'assert [r[3] for r in list(b.worksheets[5].values)[-3:]]==["uReview","uReopen","uReview"]'
  ].join('\n'),file]);
  console.log('PASS local voluntary split, forced choices, heads-up, undo, chip counter, signed net draft reload, blind carry, 48-hour review, scoped code invalidation and Excel audit');
}
async function run(){
  const url=await launch();
  browser=await chromium.launch({executablePath:process.env.CHROME||undefined,headless:true,args:['--disable-background-networking','--no-first-run','--disable-sync']});
  p=await page(url);
  const old=await p.evaluate(()=>JSON.stringify([T.teams,T.desks,T.members,T.first,T.calendar]));
  await b(p,'nav','[data-to="unified"]').click();
  await fit(p,'home',1440,true);await fit(p,'home',320,true);
  await hit(p,'add');
  const imports=field(p,'import');
  assert.ok(await imports.count()>=2);
  await imports.first().check();
  await fill(p,'names','社员二\n社员三\n社员四\n社员五\n社员六\n社员七\n社员八\n未参赛社员');
  await save(p);
  await show(p,'people');await hit(p,'target');await fill(p,'target',4);await save(p);
  await hit(p,'profile');await hit(modal(p),'rename');await fill(p,'name','0123456789ABCDEF');await save(p);
  await show(p,'tables');
  const tx=await open(p,'tx',4);
  assert.equal(tx.official,true);
  assert.match(await p.locator('.u-clock').innerText(),/14:00 \/ 29:00/);
  for(const w of [320,390,760,1024,1340,1440,1600])await fit(p,'tx',w,[390,1440].includes(w));
  await b(p,'scene').click();await fit(p,'classic',1280,true);await b(p,'scene').click();
  const phone=await scoped(p);
  await fit(phone,'phone',320,true);
  await hit(phone,'round');await chips(phone,0,[520,440,360,280],true);
  await fill(phone,'by','记分员');await fit(phone,'entry',320,true);
  // The server accepts this round, but its response never reaches the phone.
  const requests=[];
  await phone.route('**/api/write',async route=>{
    requests.push(route.request().postDataJSON().req);
    if(requests.length===1){const response=await route.fetch();assert.equal(response.status(),200);return route.abort('connectionreset')}
    return route.fallback();
  });
  await save(phone);
  await b(phone,'un-retry').waitFor();
  await phone.reload();await hit(phone,'retry');
  await phone.locator('.queueBox').waitFor({state:'hidden'});
  assert.equal(requests.length,2);assert.equal(requests[0],requests[1]);
  assert.equal((await latest(phone)).rounds.length,1);
  await hit(phone,'round');await chips(phone,1,[460,420,380,340]);await fill(phone,'by','记分员');await save(phone);
  assert.deepEqual(await phone.locator('.u-grid strong').allTextContents(),['72.91','57.64','42.36','27.09']);
  await confirm(phone);await phone.close();
  await p.evaluate(()=>refresh(true));
  await p.waitForFunction(()=>T.unified.matches.at(-1).status==='confirmed');
  await hit(p,'open','[data-game=gd]');
  assert.ok(await field(p,'players').nth(0).isDisabled());await close(p);
  console.log('PASS legacy opt-in, 320–1600px, desktop themes, scoped phone, invalid balance, lost response and confirmed 4-seat example');
  await change(p,'penalty','confirmed',()=>field(p,'penalties').first().check());
  assert.equal((await latest(p)).penalties.length,1);
  await change(p,'penalty','confirmed',()=>field(p,'penalties').first().uncheck());
  await change(p,'hold','hold');
  await change(p,'resume','submitted');
  await change(p,'correct','submitted',async()=>{await chips(p,0,[600,400,320,280])});
  await show(p,'tables');await confirm(p);
  await change(p,'void','void');await change(p,'restore','hold');await change(p,'resume','submitted');
  await show(p,'tables');await confirm(p);
  assert.equal((await latest(p)).log.length,14);
  const day=await p.evaluate(()=>state.today);
  const back=i=>new Date(Date.parse(day)-i*86400000).toISOString().slice(0,10);
  await open(p,'gd',4,{day:back(1)});
  for(const [i,code] of ['A2','A3','A4','B3'].entries()){
    await hit(p,'round');await field(p,'gd'+i).selectOption(code);await fill(p,'by','记分员');await save(p);
  }
  await confirm(p);
  assert.deepEqual(await p.evaluate(()=>SGSScore.result(T.unified.matches.at(-1)).scores),[65,65,35,35]);
  await open(p,'tx',8,{minutes:30,day:back(2)});
  assert.match(await p.locator('.u-clock').innerText(),/15:45 \/ 32:30/);
  for(const i of [0,1]){
    await hit(p,'round');await chips(p,i,i?[3200,0,0,0,0,0,0,0]:Array(8).fill(400));await fill(p,'by','记分员');await save(p);
  }
  await confirm(p);await fit(p,'rank',1440);
  await open(p,'gd',4,{day:back(3)});
  await change(p,'correct','submitted',async()=>{
    await field(p,'count').selectOption('4');
    for(let i=0;i<4;i++)await field(p,'gd'+i).selectOption('A2');
  });
  await show(p,'tables');await confirm(p);
  await show(p,'rank');assert.equal(await p.locator('.u-count').filter({hasText:'正式榜'}).count(),4);
  await fit(p,'rank',1440,true);await hit(p,'mode','[data-key=tx]');assert.equal(await p.locator('.u-standing').count(),8);
  await hit(p,'screen');await fit(p,'screen',1440,true);await p.keyboard.press('Escape');await p.locator('.u-cast').waitFor({state:'hidden'});
  await show(p,'stats');await fit(p,'audit',320,true);
  await show(p,'tables');await open(p,'tx',5,{friendly:true,day});
  await change(p,'void','void');
  await show(p,'history');await fit(p,'log',320);await hit(p,'detail');await fit(p,'detail',320);await close(p);
  await fit(p,'wide',1280);
  assert.equal(await p.evaluate(()=>JSON.stringify([T.teams,T.desks,T.members,T.first,T.calendar])),old);
  const [dl]=await Promise.all([p.waitForEvent('download'),b(p,'export').click()]);
  const file=path.join(work,'双项目.xlsx');await dl.saveAs(file);
  execFileSync(python,['-I','-B','-c','import openpyxl,sys; b=openpyxl.load_workbook(sys.argv[1]); assert len(b.worksheets)==6 and b.worksheets[3].max_row==11 and b.worksheets[4].max_row==27 and b.worksheets[5].max_row>20; assert sum(r[0]=="正式榜" for r in b.worksheets[3].values)==4; assert [cell.value for cell in b.worksheets[4]["W3:AC3"][0]]==[6,1,0,6,1,0,1]',file]);
  const whole=await p.evaluate(()=>JSON.stringify(T));await p.close();await stop();
  p=await page(await launch());
  assert.equal(await p.evaluate(()=>JSON.stringify(T)),whole);
  await p.locator('.u-room').waitFor();
  await testSession(p);
  await b(p,'nav','[data-to=home]').click();await p.locator('.desk').first().waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS GT/hold/resume/edit/penalty/void/restore, 8-seat extreme, 4-event rank, practice, projection, Excel and complete restart');
}
run().catch(async e=>{
  console.error(String(e.stack||e).replace(/#(admin|table)=[a-zA-Z0-9_-]+/g,'#[redacted]'),errors);
  if(p&&!p.isClosed())console.error((await p.locator('body').innerText()).slice(-500));
  process.exitCode=1;
}).finally(async()=>{await browser?.close();await stop()});
