'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const os = require('node:os');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const home = os.homedir();
const chrome=process.env.CHROME||undefined;
const target = process.env.SGS_QA||path.resolve(__dirname,'../核验');
const source = path.resolve(__dirname,'../服务/server.py');
const appPath=process.argv.includes('--app')?process.argv[process.argv.indexOf('--app')+1]:path.join(home,'Applications','SGS 掼蛋积分板.app');
const bundle = path.join(appPath,'Contents/Resources/score/server.py');
const work = cp.execFileSync('/usr/bin/mktemp',['-d','/private/tmp/sgs-browser.XXXXXXXX'],{encoding:'utf8'}).trim();
const dataDir = path.join(work,'desk');
const errors=[];
function report(e){console.error(String(e?.stack||e).replace(/#(admin|table)=[A-Za-z0-9_-]+/g,'#[private]'));process.exitCode=1;}
function start(python=process.env.SGS_QA_PY||'python3'){
  const srv = cp.spawn(python,['-I','-B','-u',process.argv.includes('--bundle')?bundle:source,'--data-dir',dataDir,'--port','0'],{stdio:['ignore','pipe','pipe']});
  srv.stderr.on('data',s=>errors.push('service '+s.toString().slice(-400)));
  return new Promise((resolve,reject)=>{
   srv.stdout.once('data',chunk=>{const url=chunk.toString().trim(); if(!url.startsWith('http://127.0.0.1:'))return reject(Error('unexpected server'));resolve({srv,url});});
   srv.once('exit',(status)=>reject(Error('service startup failed '+status)));
  });
}
const stop = proc=>new Promise(resolve=>{if(proc.exitCode!==null||proc.signalCode!==null)return resolve();proc.once('exit',resolve);proc.kill('SIGTERM');});
function attach(page){
 page.setDefaultTimeout(6000);
 page.on('pageerror',e=>errors.push('page: '+e.message));
 page.on('console',msg=>{if(msg.type()==='error'&&!/Failed to load resource/.test(msg.text()))errors.push('console: '+msg.text().slice(0,180));});
}
const click=(p,action)=>p.locator('[data-action="'+action+'"]:visible').first().click();
const shot=(p,file)=>p.screenshot({path:path.join(target,file+'.png'),fullPage:true,animations:'disabled'});
async function mobileURL(page,i){
 await page.locator('.deskTab').nth(i).click();
 const m=page.locator('.desk').first();
 await click(m,'invite');
 const url=await page.locator('dialog a[target="_blank"]').getAttribute('href');
 await click(page.locator('dialog'),'cancel');
 return url;
}
async function checkSize(p,name){
 const data=await p.evaluate(()=>({width:innerWidth,doc:document.documentElement.scrollWidth,
  overflow:[...document.querySelectorAll('.btn:not(.termControl),.desk:not(:has(.scorerReady)) :is(.scoreNum,.names,.teamLine),.logRow,.sectionHead,.desk,.miniTeam,.desk>.scoreZone,.dialogBody')].filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+3).map(x=>x.className+' '+x.clientWidth+'/'+x.scrollWidth)}));
 console.log(name,data);
 assert(data.doc<=data.width+1);assert.deepEqual(data.overflow,[]);
}
(async()=>{
 let session, browser;
 try{
   session=await start();
   browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--no-first-run','--disable-extensions','--disable-sync']});
   const c=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1440,height:900},reducedMotion:'reduce'});
   await c.addInitScript(()=>sessionStorage.setItem('sgs/local-window/1','1'));
   const p=await c.newPage();
   attach(p);
   await p.goto(session.url);
   await p.locator('.desk').first().waitFor();
   await shot(p,'desktop');
   await checkSize(p,'home');
   const url1=await mobileURL(p,0), url2=await mobileURL(p,1);
   await p.locator('.deskTab').first().click();
   const pc=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
   const m=await pc.newPage();attach(m);
   await m.goto(url1);await m.locator('.desk').waitFor();
   await click(m,'winner');await shot(m,'phone');await checkSize(m,'phone');
   await m.setViewportSize({width:320,height:700});
   await shot(m,'small');await checkSize(m,'small');
   await m.setViewportSize({width:390,height:844});
   await click(p,'rules');await shot(p,'rules');await checkSize(p,'rules');
   await click(p.locator('dialog'),'cancel');
   await p.setViewportSize({width:768,height:1024});await shot(p,'tablet');await checkSize(p,'tablet');
   await p.setViewportSize({width:1440,height:900});
   if(process.argv.includes('--full')){
      const run=require('./journeys.cjs');
      session=await run({fs,path,cp,assert,target,work,session,stop,start,attach,checkSize,click,shot,mobileURL,browser,c,p,m,pc,url1,url2});
   }
   if(process.argv.includes('--full')||process.argv.includes('--interaction')){
     await require('./display.cjs')({fs,path,cp,assert,work,entry:process.argv.includes('--bundle')?bundle:source,session,browser,shot,attach,checkSize});
   }
   assert.deepEqual(errors,[]);
   console.log('PASS | '+work);
 }catch(e){report(e); if(errors.length)report(errors.join(' | '))}
 finally{if(browser)await browser.close();if(session)await stop(session.srv);}
})().catch(report);
