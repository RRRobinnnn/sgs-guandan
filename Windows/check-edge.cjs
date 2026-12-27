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
    acceptDownloads:false,serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai'});
 step='waiting for the application to open its local dashboard';
 writeFileSync('ready.txt','ready',{flag:'wx'});
 let app;
 for(let n=0;n<190&&!app;n++){
  for(const page of context.pages()){
   const own=await page.evaluate(()=>location.hostname==='127.0.0.1'&&document.title==='SGS 掼蛋积分板'&&document.readyState!=='loading').catch(()=>false);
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
 step='read demonstration term';
 await app.locator('.arenaDesk .scorerReady canvas.venueCanvas').first().waitFor();
 assert.ok(await app.evaluate(()=>T.demo&&T.name==='体验学期'&&T.first===5&&active(selectedDesk()).length===0&&!isClub()));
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
 assert.ok(await app.evaluate(()=>T.demo&&total(selectedDesk()).join(',')==='12,10'&&active(selectedDesk()).map(g=>g.result).join(',')==='A2,B3'));
 await act('nav','[data-to=rank]').click();
 await app.locator('.podiumArt').first().waitFor();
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
