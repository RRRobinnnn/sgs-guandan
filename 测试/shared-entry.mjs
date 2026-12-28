// The same live Worker answers a phone, a desktop file bridge and a loopback
// browser. No account, stored school record or external network is used.
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {copyFileSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {isolated} from '../联机引擎/test-db.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const work=execFileSync('mktemp',['-d',join(tmpdir(),'sgs-entry.XXXXXXXX')],{encoding:'utf8'}).trim();
const root=resolve(process.argv[2]||fileURLToPath(new URL('..',import.meta.url)));
const out=process.env.SGS_QA||work,comparison=process.env.SGS_COMPARE;
const score=process.env.SGS_SCORE||join(root,'服务');
const site='https://board.invalid',origin='https://sgs-guandan-league.vastolive25.chatgpt.site',win='http://127.0.0.1:58993';
const entry=pathToFileURL(join(score,'static/index.html')).href;
execFileSync(process.execPath,[join(root,'云服务/package-site.mjs'),work]);
copyFileSync(join(work,'worker/index.js'),join(work,'worker.mjs'));
const {default:worker}=await import(pathToFileURL(join(work,'worker.mjs')));
const {sql,env}=isolated(),key='SGS-OWNER-'+randomBytes(24).toString('hex');
env.SGS_OWNER_HASH=createHash('sha256').update(key).digest('hex');
const direct=async(path,body,who=key)=>{
 const res=await worker.fetch(new Request(site+'/api/'+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
   headers:{'Content-Type':'application/json',...(who?{'X-SGS-Invite':who}:{})}}),env);
 assert.equal(res.status,200,'fixture '+path+' returned '+res.status);
 return res.json();
};
const first=await direct('read');
const roster=Array.from({length:27},(_,i)=>({name:i?'虚构队员'+String.fromCharCode(64+i):'虚构导师',role:i?'player':'teacher'}));
const seed=(await direct('write',{term:first.term.id,rev:first.rev,req:randomBytes(12).toString('hex'),op:'members',members:roster}));
const access=(await direct('invites',{op:'issue',role:'editor'})).code;
const browser=await chromium.launch({executablePath:process.env.CHROME||undefined,headless:true,
   args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-first-run']});
let closing=false;
const errors=[],noises=[],writes=[],roles=[];
const button=(p,k,filter='')=>p.locator('button[data-action="'+k+'"]'+filter+':visible').first();
const click=(p,k,filter)=>button(p,k,filter).click();
const section=(p,k)=>click(p,'un-section','[data-key='+k+']');
const field=(p,k)=>p.locator('dialog[open] [name="'+k+'"]');
const submit=p=>p.locator('dialog[open] [type=submit]').first();
const measure=async(p,tag)=>{
 await p.waitForTimeout(150);
 const sizes=await p.evaluate(()=>[innerWidth,document.documentElement.scrollWidth,document.querySelector('dialog[open]')?.scrollWidth||0]);
 assert.ok(sizes.slice(1).every(v=>v<=sizes[0]+1),tag+' overflows '+sizes.join('/'));
 if(process.env.SGS_QA)await p.screenshot({path:join(out,'entry-'+tag+'.png')});
};
async function client(kind,width=1440,offline=false,invite=''){
 const native=kind==='host'||kind==='mac',windows=kind==='windows',desktop=native||windows;
 const context=await browser.newContext({viewport:{width,height:width<400?750:910},hasTouch:width<500,isMobile:width<500,
   serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
 const p=await context.newPage();
 p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(kind+' '+e.name+': '+e.message.slice(0,120)));
 const conn={p,kind,requests:[],offline,localReads:0};
 if(native){
  await p.exposeBinding('bridgeCall',(_,msg)=>{
    switch(msg.path){
      case 'native/club-available':return {ok:true,data:{available:kind==='host'}};
      case 'native/club-identity':return {ok:true,data:{code:key}};
      case 'native/ai-settings':return {ok:true,data:{}};
    }
    if(msg.path.startsWith('read'))conn.localReads++;
    return {ok:false,status:404,error:'未选择本机历史'};
  });
  await p.addInitScript(()=>{window.SGSDevice='desktop';window.webkit={messageHandlers:{sgs:{postMessage:m=>window.bridgeCall(m)}}}});
 }
 await context.route('**/*',async route=>{
  const q=route.request(),url=new URL(q.url());
  try{
   if(native&&url.protocol==='file:')return route.continue();
   if(windows&&url.origin===win){
     if(url.pathname.startsWith('/api/')){conn.localReads++;return route.fulfill({status:503,json:{error:'未选择本机历史'}})}
     const file=url.pathname==='/'?'index.html':url.pathname.slice(1);
     assert.match(file,/^[a-zA-Z0-9_.-]+$/);
     const path=join(score,'static',file);
     return existsSync(path)?route.fulfill({path}):route.fulfill({status:404});
   }
   if(url.origin!==(desktop?origin:site)){
     noises.push(kind+' unexpected origin');return route.abort('blockedbyclient');
   }
   if(url.pathname.startsWith('/api/')){
     conn.requests.push(url.pathname);
     if(conn.offline)return route.abort('connectionfailed');
     if(q.method()==='POST')writes.push([kind,url.pathname,q.postDataJSON()?.op]);
     if(url.pathname==='/api/public')assert.ok(!q.headers()['x-sgs-invite']&&!q.headers().authorization);
     if(url.pathname==='/api/ai/status')return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{available:{},models:{}}});
   }
   const r=await worker.fetch(new Request(url,{method:q.method(),headers:q.headers(),body:q.postData()??undefined}),env);
   const bytes=Buffer.from(await r.arrayBuffer());
   if(url.pathname==='/api/public'){
     assert.match(r.headers.get('x-robots-tag'),/noindex/);
     assert.doesNotMatch(bytes.toString(),/虚构导师|SGS-OWNER-|内部录入|现场复核|"members"/);
     if(!JSON.parse(bytes).publicPlayerNames)assert.doesNotMatch(bytes.toString(),/虚构队员/);
   }
   await route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:bytes});
  }catch(e){if(!closing)errors.push(kind+' '+url.pathname+' '+e.message.slice(0,120));await route.abort().catch(()=>{})}
 });
 const address=native?entry:windows?win+'/#admin='+randomBytes(18).toString('hex'):site+'/';
 await p.goto(address+(invite?'#join='+invite:''),{waitUntil:'domcontentloaded'});
 await p.waitForFunction(()=>document.querySelector('#root[aria-busy=false],.boot .blank,.clubCover'));
 roles.push(conn);
 return conn;
}
async function save(p){
 await submit(p).click();
 await p.locator('dialog[open]').waitFor({state:'detached'});
 await p.locator('body:not(.writing)').waitFor();
}
try{
 const clients=await Promise.all([client('web',390),client('mac',1300),client('windows',1260),client('host')]);
 const checks={};
 for(const c of clients){
   const {p,kind}=c;
   const sample=await p.evaluate(()=>({
     id:window.state?.term?.id||((typeof T!=='undefined'&&T)?T.id:''),
     role:document.body.dataset.club||'',
     roster:typeof T!=='undefined'&&T?T.clubRoster?.length:0,
     ui:!!document.querySelector('.u-room'),private:typeof T!=='undefined'&&!!T?.members
   }));
   checks[kind]=sample.id===seed.term.id&&sample.ui&&sample.roster===27&&!c.localReads&&
     sample.role===(kind==='host'?'owner':'viewer')&&sample.private===(kind==='host');
 }
 checks.readonly=writes.length===0&&sql.prepare('SELECT rev FROM sgs_club').get().rev===seed.rev;
 if(comparison)writeFileSync(comparison,JSON.stringify({checks}));
 console.log('Default entry',JSON.stringify(checks));
 assert.deepEqual(errors,[]);
 assert.deepEqual(noises,[]);
 if(!comparison||Object.values(checks).every(Boolean)){
   assert.ok(Object.values(checks).every(Boolean));
   const [mobile,mac,windows,admin]=clients.map(x=>x.p);
   for(const p of [mobile,admin,mac,windows]){
     assert.equal(await p.locator('#joinCode').count(),0);
     assert.equal(await button(p,'un-draw').count(),Number(p===admin));
     assert.equal(await p.evaluate(()=>T.unified?.matches?.length||0),0);
   }
   await measure(mobile,'phone');await measure(admin,'owner');await measure(windows,'visitor');
   for(const [p,label] of [[mobile,'names-visitor'],[admin,'names-owner']]){
    await click(p,'clubShare');
    assert.equal(await p.locator('dialog[open] .cloudInviteQr code').innerText(),(p===mobile?site:origin)+'/');
    assert.equal(await p.locator('dialog[open] svg[aria-label="社团公开赛况二维码"]').count(),1);
    await p.locator('dialog[open] [data-action=cancel]').last().click();
    await section(p,'people');
    assert.match(await p.locator('body').innerText(),/名册共 27 人，含 26 名社员和 1 位指导老师/);
    assert.equal(await p.locator('.u-member').count(),26);
    assert.equal(await p.locator('.u-teacher').count(),1);
    if(p===admin)assert.match(await p.locator('.u-member').first().innerText(),/虚构队员/);
    else assert.doesNotMatch(await p.locator('body').innerText(),/虚构队员|虚构导师/);
    await measure(p,label);
    await section(p,'tables');
   }
   const names=roster.slice(1).map(p=>p.name);
   const toggleNames=async enabled=>{
     await section(admin,'people');
     await click(admin,'un-visibility');
     await click(admin,'un-visibilityConfirm');
     await admin.waitForFunction(on=>state.publicPlayerNames===on&&!dialog.open,enabled);
     await Promise.all([mobile,mac,windows].map(p=>p.waitForFunction(on=>state.publicPlayerNames===on,enabled)));
   };
   await toggleNames(true);
   await click(admin,'term');
   await click(admin,'newTerm');
   assert.ok(await field(admin,'copy').isChecked());
   assert.match(await admin.locator('dialog[open]').innerText(),/社员名册/);
   assert.match(await admin.locator('dialog[open]').innerText(),/公开姓名/);
   await admin.locator('dialog[open] [data-action=cancel]').last().click();
   await section(admin,'tables');
   for(const [p,label] of [[mobile,'phone'],[mac,'mac'],[windows,'windows']]){
     await p.reload();
     await p.waitForFunction(()=>guest()&&state.public&&state.publicPlayerNames);
     assert.equal(await p.locator('#joinCode').count(),0);
     assert.deepEqual(await p.locator('.u-unplayed .u-name').allTextContents(),names);
     assert.equal(await p.locator('.u-unplayed .u-num,.u-unplayed strong,.u-alias').count(),0);
     assert.equal(await button(p,'un-visibility').count(),0);
     await measure(p,'public-names-'+label);
     const search=p.locator('[data-rank-search]');
     await search.fill('虚构 队员ｚ');
     assert.deepEqual(await p.locator('.u-standing:visible .u-name').allTextContents(),[names.at(-1)]);
     await search.fill('无匹配项');
     assert.ok(await p.locator('[data-rank-empty]').isVisible());
     await search.fill('');
     await section(p,'people');
     assert.equal(await button(p,'un-visibility').count(),0);
     assert.deepEqual(await p.locator('.u-member strong').allTextContents(),names);
     assert.doesNotMatch(await p.locator('body').innerText(),/虚构导师|公开代号/);
     await section(p,'tables');
   }
   console.log('PASS public names on fresh web, Mac and Windows without login, no invented ranks.');
   await click(admin,'un-draw');
   const seats=admin.locator('select[data-seat]');
   assert.equal(await seats.count(),26);
   assert.equal(await admin.locator('select[data-seat]:has(option:checked[value=""])').count(),26);
   assert.ok(await submit(admin).isDisabled());
   for(let i=0;i<18;i++)await seats.nth(i).selectOption(i<12?'gd':'tx');
   assert.match(await admin.locator('#uSelection').innerText(),/掼蛋 3 桌.*德州 1 桌/);
   await measure(admin,'attendance');
   await field(admin,'by').fill('内部录入');await save(admin);
   const since=Date.now();
   await Promise.all([mobile,mac,windows].map(p=>p.waitForFunction(()=>T?.unified?.matches.length===4)));
   console.log('Three spectator screens synchronized in',Date.now()-since,'ms');
   const shape=await admin.evaluate(()=>T.unified.matches.map(m=>[m.game,m.players.length]));
   assert.deepEqual(shape,[['gd',4],['gd',4],['gd',4],['tx',6]]);
   for(const {p} of clients){
     assert.equal(await p.evaluate(()=>new Set(T.unified.matches.flatMap(m=>m.players)).size),18);
     assert.equal(await p.evaluate(()=>T.unified.players.length),18);
     assert.equal(await p.evaluate(()=>T.clubRoster.length),27);
     assert.ok(await p.evaluate(()=>T.unified.matches.every(m=>m.players.every(id=>T.clubRoster.some(p=>p.role==='player'&&p.id===id)))));
   }
   assert.equal(await button(mobile,'un-round').count(),0);
   await click(windows,'club');await windows.locator('#joinCode').fill(access);await save(windows);
   await windows.waitForFunction(()=>cloudRole==='editor'&&!guest());
   const other=await client('web',390,false,access);
   await other.p.waitForFunction(()=>cloudRole==='editor'&&T.unified?.matches.length===4);
   assert.ok(await other.p.evaluate(()=>!params.has('join')&&!location.hash));
   assert.equal(await button(other.p,'un-draw').count(),1);
   const assigned=await admin.evaluate(()=>T.unified.players);
   const txNames=await admin.evaluate(()=>T.unified.matches.at(-1).players.map(id=>T.unified.players.find(p=>p.id===id).name));
   for(const p of [windows,other.p]){
     assert.ok(await p.evaluate(()=>!T.members));
     assert.doesNotMatch(await p.evaluate(()=>JSON.stringify(T)),/虚构导师/);
     assert.deepEqual(await p.evaluate(()=>T.unified.players),assigned);
     await section(p,'people');
     assert.deepEqual(await p.locator('.u-member strong').allTextContents(),names);
     assert.equal(await button(p,'editMembers').count(),0);
     await click(p,'un-draw');
     assert.equal(await p.locator('select[data-seat]').count(),26);
     await p.locator('[data-person-search]').fill(names.at(-1));
     const match=p.locator('.u-assignment:visible select');
     assert.equal(await match.count(),1);
     assert.equal(await match.getAttribute('aria-label'),names.at(-1)+' 的项目');
     await match.selectOption('gd');
     assert.match(await p.locator('#uSelection').innerText(),/已选 1 人/);
     await measure(p,p===windows?'scorer-search':'phone-scorer-search');
     await p.locator('dialog[open] [data-action=cancel]').last().click();
     await section(p,'tables');
   }
   await click(windows,'un-round');
   for(const [i,n] of txNames.entries())assert.ok((await windows.locator('.u-amount').nth(i).innerText()).includes(n));
   for(const [i,value] of [620,480,400,360,300,240].entries())await field(windows,'chip0').nth(i).fill(String(value));
   for(const [name,value] of Object.entries({by:'内部录入',hands0:7,wait0:0,missed0:0}))await field(windows,name).fill(String(value));
   await save(windows);
   await click(windows,'un-round');
   for(let i=0;i<6;i++)await field(windows,'chip1').nth(i).fill('400');
   for(const [name,value] of Object.entries({by:'内部录入',hands1:6,wait1:0,missed1:0}))await field(windows,name).fill(String(value));
   await save(windows);
   await other.p.waitForFunction(()=>T.unified.matches.at(-1).status==='submitted');
   await click(other.p,'un-confirm');
   assert.deepEqual(await other.p.locator('dialog[open] .u-record b').allTextContents(),txNames);
   await field(other.p,'by').fill('现场复核');await save(other.p);
   await Promise.all([mobile,mac,windows,admin].map(p=>p.waitForFunction(()=>T.unified.matches.at(-1).status==='confirmed')));
   const scores=async p=>p.evaluate(()=>SGSScore.board(T.unified).rows.map(({id,n,score})=>[id,n,score]).sort());
   const reference=await scores(admin);
   assert.equal(reference.filter(([,n])=>n).length,6);
   for(const p of [mobile,mac,windows])assert.deepEqual(await scores(p),reference);
   await section(mobile,'rank');await measure(mobile,'scores');
   await click(mobile,'un-mode','[data-key=tx]');
   const search=mobile.locator('[data-rank-search]');
   await search.fill(txNames[3]);
   const found=mobile.locator('.u-standing:visible');
   assert.equal(await found.count(),1);
   assert.equal(await found.locator('.u-num').innerText(),'4');
   await found.locator('.u-name').click();
   assert.ok((await mobile.locator('dialog[open]').innerText()).includes(txNames[3]));
   await mobile.locator('dialog[open] [data-action=cancel]').last().click();
   await search.fill('');
   await click(mobile,'un-mode','[data-key=all]');
   await section(mobile,'history');assert.equal(await mobile.locator('#root .u-record').count(),4);
   await section(mobile,'people');assert.equal(await mobile.locator('.u-member').count(),26);
   assert.equal(await mobile.locator('.u-pending').count(),8);
   await mobile.setViewportSize({width:320,height:680});await measure(mobile,'smallest');
   const noNames=async p=>assert.doesNotMatch(await p.evaluate(()=>
     JSON.stringify([T,document.body.textContent,sessionStorage,localStorage])),/虚构队员|虚构导师/);
   other.offline=true;
   await click(other.p,'club');await click(other.p,'clubLeave');
   await other.p.locator('.clubCover #joinCode').waitFor();
   assert.ok(await other.p.evaluate(()=>!cloudCode&&!safeStorage(clubSession)&&!T));
   await noNames(other.p);
   other.offline=false;
   await other.p.evaluate(()=>window.dispatchEvent(new Event('online')));
   await other.p.waitForFunction(()=>guest()&&state.public);
   assert.equal(await button(other.p,'un-round').count(),0);
   assert.deepEqual(await scores(other.p),reference);
   assert.deepEqual(await other.p.evaluate(()=>T.clubRoster.filter(p=>p.role==='player').map(p=>p.name)),names);
   assert.doesNotMatch(await other.p.evaluate(()=>JSON.stringify([T,sessionStorage,localStorage])),/虚构导师|内部录入|现场复核/);
   console.log('PASS names on two scorer screens, search by name, phone countersign and offline logout without replay.');
   const down=await client('windows',1240,true);
   assert.equal(down.localReads,0);
   assert.equal(await button(down.p,'clubLocal').count(),1);
   assert.equal(await down.p.locator('.arenaDesk').count(),0);
   down.offline=false;await down.p.waitForFunction(()=>guest()&&T?.unified?.matches.length===4);
   assert.equal(down.localReads,0);
   await section(admin,'people');
   const pid=await admin.evaluate(()=>T.unified.matches.at(-1).players[0]);
   await click(admin,'un-profile','[data-id="'+pid+'"]');
   await click(admin,'un-rename');
   await field(admin,'name').fill('虚构队员姓名更正');await save(admin);
   await admin.waitForFunction(id=>T.clubRoster.some(p=>p.id===id&&p.name==='虚构队员姓名更正'),pid);
   assert.equal(await admin.evaluate(()=>T.clubRoster.length),27);
   assert.deepEqual(await scores(admin),reference);
   await windows.waitForFunction(id=>T.unified.players.some(p=>p.id===id&&p.name==='虚构队员姓名更正'),pid);
   await section(windows,'people');
   assert.equal(await windows.locator('.u-member[data-id="'+pid+'"] strong').innerText(),'虚构队员姓名更正');
   assert.deepEqual(await scores(windows),reference);
   await click(windows,'club');await click(windows,'clubLeave');
   await windows.waitForFunction(()=>guest()&&state.public);
   assert.equal(await windows.evaluate(()=>sessionStorage.getItem('sgs/online-session/1')),null);
   assert.deepEqual(await scores(windows),reference);
   await mobile.waitForFunction(rev=>state.rev===rev,await admin.evaluate(()=>state.rev));
   assert.equal(await mobile.locator('.u-member[data-id="'+pid+'"] strong').innerText(),'虚构队员姓名更正');
   await click(mobile,'un-profile','[data-id="'+pid+'"]');
   await toggleNames(false);
   await mobile.locator('dialog[open]').waitFor({state:'detached'});
   for(const p of [mobile,mac,windows]){
     await noNames(p);
     assert.deepEqual(await scores(p),reference);
   }
   await click(admin,'club');await click(admin,'clubLeave');
   await admin.waitForFunction(()=>guest()&&state.public);
   await admin.reload();await admin.waitForFunction(()=>guest()&&state.public);
   assert.doesNotMatch(await admin.locator('body').innerText(),/虚构队员|虚构导师/);
   assert.deepEqual(writes.map(x=>x[2]),['rosterVisibility','uDraw','uRound','uRound','uConfirm','uRename','rosterVisibility']);
   assert.deepEqual(errors,[]);assert.deepEqual(noises,[]);
   console.log('PASS automatic read-only web, Mac, Windows and existing local admin. 18 of 26 played, no teacher or absent player scored. Roles, reload and reconnect passed.');
 }
}finally{
 closing=true;await browser.close();sql.close();
}
