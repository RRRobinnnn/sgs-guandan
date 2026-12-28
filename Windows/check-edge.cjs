// Dedicated, disposable Edge profile. No login URL is read, printed or passed into Playwright.
'use strict';
const {writeFileSync,existsSync} = require('node:fs');
const {join,resolve} = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const assert=require('node:assert/strict');
const base=resolve(process.cwd()), {env}=process;
if(process.platform!=='win32'||env.RUNNER_ENVIRONMENT!=='github-hosted'||
   !base.startsWith(resolve(env.RUNNER_TEMP)+'\\SGS 窗口 ')||resolve(env.LOCALAPPDATA)!==base)throw Error('Isolated test runner required.');
const {chromium}=require(env.SGS_PLAYWRIGHT);
const profile=join(base,'Microsoft','Edge','User Data');
let context,step='fresh profile';
async function main(){
 // Import removes the ephemeral fixture credential from the process environment before Edge starts.
 const online=env.SGS_TRIAL_ID?await import('../测试/network-seat.mjs'):null;
 assert.ok(!existsSync(profile)&&!env.SGS_TRIAL_EDITOR);
 context=await chromium.launchPersistentContext(profile,{headless:false,channel:'msedge',viewport:{width:1410,height:890},timeout:32000,
    acceptDownloads:!online,serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai'});
 step='waiting for the application to open its shared dashboard';
 let publicReads=0;
 await context.route('https://sgs-guandan-league.vastolive25.chatgpt.site/api/public**',async route=>{
   const request=route.request();
   assert.equal(request.method(),'GET');
   assert.equal(request.headers()['x-sgs-invite'],undefined);
   const term={id:'a'.repeat(16),name:'新学期',demo:false},clubRoster=Array.from({length:27},(_,i)=>({
     id:'m-'+i,role:i?'player':'teacher',name:i?'测试社员'+String.fromCharCode(64+i):'指导老师',linked:true
   }));
   publicReads++;
   await route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{
     public:true,publicPlayerNames:true,rosterVisibilityVersion:1,role:'viewer',rev:4,selected:term.id,clubRosterVersion:1,unifiedVersion:1,unifiedSeasonVersion:1,
     today:'2026-12-27',lan:'',bin:[],standings:[],terms:[term],term:{...term,first:5,teams:[],desks:[],clubRoster}
   }});
 });
 writeFileSync('ready.txt','ready',{flag:'wx'});
 let app;
 for(let n=0;n<190&&!app;n++){
  for(const page of context.pages()){
   const own=await page.evaluate(()=>location.hostname==='127.0.0.1'&&
     ['SGS 掼蛋积分板','SGS 联赛积分板 · 掼蛋与德州'].includes(document.title)&&document.readyState!=='loading').catch(()=>false);
   if(own){app=page;break}
  }
  if(!app)await delay(100);
 }
 assert.ok(app);
 app.setDefaultTimeout(14000);
 await app.bringToFront();
 const errors=[];
 app.on('pageerror',e=>errors.push(e.name));
 const act=(name,extra='')=>app.locator('button[data-action="'+name+'"]'+extra+':visible').first();
 step='shared standings without a login';
 await app.locator('body[data-club=viewer] .u-room').waitFor();
 assert.ok(publicReads>0&&await app.evaluate(()=>guest()&&state.public&&!T.demo&&T.clubRoster.length===27));
 assert.equal(await app.locator('.u-standing.u-unplayed').count(),26);
 assert.equal(await app.locator('.u-standing strong,.u-standing .u-num,#joinCode').count(),0);
 await app.locator('[data-rank-search]').fill('社员ｚ');
 assert.deepEqual(await app.locator('.u-standing:visible .u-name').allTextContents(),['测试社员Z']);
 console.log('PASS Edge: public names and search on a clean start without login or invented scores.');
 await act('un-section','[data-key=people]').click();
 assert.equal(await app.locator('.u-member').count(),26);
 assert.equal(await app.locator('.u-teacher').count(),1);
 assert.equal(await act('un-visibility').count(),0);
 assert.equal(await act('un-draw').count(),0);
 console.log('PASS Edge: shared roster on default launch, 26 players and one teacher, anonymous read-only.');
 // Let the native panel check the untouched local file before the UI creates any teams.
 for(let n=0;n<900&&!existsSync('book-checked.txt');n++)await delay(100);
 assert.ok(existsSync('book-checked.txt'));
 step='switch explicitly to a blank, isolated local term';
 await act('club').click();
 await act('clubLocal').click();
 await app.waitForFunction(()=>T&&localActive&&!isClub());
 assert.ok(await app.evaluate(()=>!T.demo&&T.name==='新学期'&&T.first===5&&!T.teams.length&&!T.desks.length&&!T.unified));
 await act('nav','[data-to=home]').click();
 await act('bulk').click();
 const postLocal=async()=>{
   await app.locator('dialog[open] [type=submit]').click();
   await app.locator('dialog[open]').waitFor({state:'detached'});await app.locator('body:not(.writing)').waitFor();
 };
 await app.locator('textarea[name=pairs]').fill('甲队，测甲，测乙\n乙队，测丙，测丁');
 await postLocal();await act('open').click();await postLocal();
 await app.locator('.arenaDesk .scorerReady canvas.venueCanvas').first().waitFor();
 assert.ok(await app.evaluate(()=>!T.demo&&T.teams.length===2&&T.first===5&&active(selectedDesk()).length===0&&!isClub()));
 console.log('Edge opened from the normal EXE launch: local 3D scoreboard loaded.');
 step='first-place and partner buttons';
 for(const [result,count] of [['A2',1],['B3',2]]){
   await act('winner','[data-side='+result[0]+']').click();
   await act('result','[data-code='+result+']').click();
   await app.waitForFunction(n=>!busy&&active(selectedDesk()).length===n,count);
 }
 assert.deepEqual(await app.evaluate(()=>total(selectedDesk())),[12,10]);
 step='switch between classic and 3D';
 await act('scene').click();await app.locator('.rail').waitFor();
 await act('scene').click();await app.locator('.arenaDesk .scorerReady').waitFor();
 step='reload and rankings';
 await app.reload({waitUntil:'domcontentloaded'});
 await app.locator('.arenaDesk .scorerReady').waitFor();
 assert.ok(await app.evaluate(()=>!T.demo&&total(selectedDesk()).join(',')==='12,10'&&active(selectedDesk()).map(g=>g.result).join(',')==='A2,B3'));
 await act('nav','[data-to=rank]').click();
 await app.locator('.podiumArt').first().waitFor();
 if(!online&&await app.title()==='SGS 联赛积分板 · 掼蛋与德州'){
   step='open the individual league';
   const dialog=app.locator('dialog[open]');
   const field=k=>dialog.locator('[name="'+k+'"]');
   const save=async()=>{
     await dialog.locator('[type=submit]').click();
     await dialog.waitFor({state:'detached'});await app.locator('body:not(.writing)').waitFor();
   };
   const old=await app.evaluate(()=>JSON.stringify([T.teams,T.desks,T.first]));
   await act('nav','[data-to=unified]').click();await act('un-add').click();
   await field('names').fill('甲席\n乙席\n丙席\n丁席');await save();
   await act('un-section','[data-key=tables]').click();await act('un-open','[data-game=tx]').click();
   for(let i=0;i<4;i++)await field('players').nth(i).check();
   await field('by').fill('开桌员');await save();
   for(const [i,chips] of [[520,440,360,280],[460,420,380,340]].entries()){
     step='Texas balances for period '+(i+1);
     await act('un-round').click();
     for(const [j,n] of chips.entries())await field('chip'+i).nth(j).fill(String(n));
     await field('hands'+i).fill('6');await field('wait'+i).fill('0');
     await field('missed'+i).fill('0');await field('by').fill('记分员');await save();
   }
   assert.deepEqual(await app.locator('.u-grid strong').allTextContents(),['72.91','57.64','42.36','27.09']);
   step='countersign, reload, verify both leagues';
   await act('un-confirm').click();await field('by').fill('复核员');await save();
   await app.reload({waitUntil:'domcontentloaded'});await app.locator('.u-room').waitFor();
   assert.ok(await app.evaluate(()=>T.unified.matches[0].status==='confirmed'));
   assert.equal(await app.evaluate(()=>JSON.stringify([T.teams,T.desks,T.first])),old);
   console.log('PASS Edge: four seats, two balances, exact scores, second signature, reload and fixed teams unchanged.');
   step='start the appeal window, lock the standings and check the participant list';
   await act('un-section','[data-key=season]').click();
   await act('un-uReview').click();await field('by').fill('负责人');await save();
   assert.ok(await act('un-uSeal').isDisabled());
   await act('un-section','[data-key=people]').click();
   assert.equal(await app.locator('[data-action=un-add]').count(),0);
   step='download local JSON, preview and restore as a separate term';
   await require('../测试/portable-archive.cjs')(app,false);
   assert.equal(await app.evaluate(()=>T.unified.season.at(-1).op),'uReview');
   console.log('PASS Edge: downloaded local backup, restored as a new term, old book intact after reload.');
   await act('nav','[data-to=home]').click();
 }
 step='join form';
 await act('club').click();
 await app.locator('dialog[open] #leagueJoin').waitFor();
 assert.equal(await app.locator('dialog[open] [data-action=hostAccess]').count(),0);
 assert.equal(errors.length,0);
 console.log('Edge interface PASS: clicked A2 and B3, 12/10 after layout change and reload, standings, invitation gate, no private host control.');
 if(online){
   step='independent internet match using the installed app';
   await online.run(app);
   assert.equal(errors.length,0);
 }
}
main().catch(e=>{console.error('Edge UI check failed:',step,e.name);process.exitCode=1}).finally(async()=>{if(context)await context.close()});
