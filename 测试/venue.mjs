/* Offline render review. Browser requests are served from the bundle in memory. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {isolated} from '../联机引擎/test-db.mjs';
import {league} from '../联机引擎/engine.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const {env,sql}=isolated();
const key='SGS-OWNER-'+randomBytes(24).toString('hex');
env.SGS_OWNER_HASH=createHash('sha256').update(key).digest('hex');
const origin='https://score.invalid';
const root=new URL('../服务/static/',import.meta.url),out=process.argv[2];
if(!out)throw Error('Supply a temporary output folder');
await mkdir(out,{recursive:true});
let book;
async function action(fields){
 const r=await league(new Request(origin+'/api/'+(fields?'write':'read'),{method:fields?'POST':'GET',
  headers:{Authorization:'Bearer '+key,'content-type':'application/json'},
  body:fields?JSON.stringify({term:book.term.id,req:randomBytes(12).toString('hex'),...fields}):undefined}),env);
 book=await r.json();if(!r.ok)throw Error(book.error);
}
await action();
await action({op:'renameTerm',before:book.term.name,name:'秋季联赛 · 体验'});
const browser=await chromium.launch({executablePath:process.env.CHROME||undefined,headless:true,
 args:['--disable-background-networking','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
const errors=[];
try{
 const p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',timezoneId:'Asia/Shanghai',deviceScaleFactor:1});
 p.on('pageerror',e=>errors.push(e.message));
 p.on('console',m=>{if(m.type()==='error'||m.type()==='warning'&&!m.text().startsWith('['))errors.push(m.text().slice(0,680))});
 p.setDefaultTimeout(16000);
 await p.route('**/*',async r=>{
   const q=r.request(),url=new URL(q.url()),f=url.pathname.slice(1)||'index.html';
   if(url.origin!==origin)throw Error('Network disallowed');
   if(f==='api/ai/status')return r.fulfill({json:{provider:'deepseek',models:{openai:'gpt-6.2-sol',deepseek:'deepseek-flash'},available:{openai:false,deepseek:true}}});
   if(f.startsWith('api/')){
    const h=await q.allHeaders();h.authorization='Bearer '+h['x-sgs-invite'];
    const result=await league(new Request(url,{method:q.method(),headers:h,body:q.postData()||undefined}),env);
    await r.fulfill({body:await result.text(),contentType:'application/json',status:result.status});return;
   }
   if(!/^[A-Za-z0-9_.-]+$/.test(f))return r.abort();
   let data=await readFile(new URL(f,root));
   if(f==='index.html')data=data.toString().replace('<head>','<head><meta name="sgs-league" content="hosted">');
   const mime={js:'text/javascript',jpg:'image/jpeg',webp:'image/webp',css:'text/css',svg:'image/svg+xml',html:'text/html',png:'image/png',mp4:'video/mp4'}[f.split('.').pop()];
   await r.fulfill({body:data,contentType:mime});
 });
 const stageSize=[];
 const view=async(name,wait=220)=>{
   await p.waitForTimeout(wait);
   const m=await p.evaluate(()=>({width:document.documentElement.scrollWidth,vw:innerWidth,live:!!document.querySelector('.realVenue canvas'),size:document.querySelector('.venueCanvas')?.width,mode:document.body.className}));
   console.log(name,m.width,m.vw,m.live,m.size);assert.ok(m.width<=m.vw+1,name+' horizontal overflow');
   if(['desk','pick','four','settle'].includes(name)){
    const r=await p.locator('.stageSet').first().boundingBox();stageSize.push(Math.round(r.height));assert.ok(Math.max(...stageSize)-Math.min(...stageSize)<3,'score clicked: stage jumped');
   }
   const contrasts=await p.evaluate(()=>{
     const lum=channels=>channels.slice(0,3).map(c=>c/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
       .reduce((n,c,i)=>n+c*[.2126,.7152,.0722][i],0)+.05;
     return [...document.querySelectorAll('button,a.btn')].flatMap(el=>{
       const c=getComputedStyle(el);
       if(!el.getClientRects().length||el.disabled||el.closest('[inert]')||c.opacity==='0'||c.backgroundImage!=='none')return [];
       const values=k=>c[k].match(/[0-9.]+/g)?.map(Number);
       const bg=values('backgroundColor'),fg=values('color');if(!bg||!fg||bg[3]<.84)return [];
       const ratio=lum(fg)/lum(bg);
       return Math.max(ratio,1/ratio)<3.5?[[el.dataset.action,c.color,c.backgroundColor]]:[];
     })
   });
   if(contrasts.length)console.log('low contrast',name,JSON.stringify(contrasts.slice(0,3)));
   await p.screenshot({path:path.join(out,name+'.png')});
 };
 const resize=(width,height)=>p.setViewportSize({width,height});
 await p.goto(origin+'/#login');
 await p.waitForSelector('.clubCover');
 await view('entrance',450);
 await p.fill('#joinCode',key);await p.locator('#leagueJoin button').click();
 await p.locator('.arenaNav [data-to=home]').click();await p.waitForSelector('.idleStage');
 await view('idle',800);
 await action({op:'teams',teams:[['星辰','北斗','银河'],['飞焰','赤羽','焰心'],['轻舟','风帆','远洋'],['听风','林间','落叶']].map(([name,p1,p2])=>({name,p1,p2}))});
 for(let i=0;i<2;i++){
   await action({op:'open',a:book.term.teams[i*2].id,b:book.term.teams[i*2+1].id,day:book.today,number:i+1});
   await action({op:'batch',desk:book.term.desks[i].id,version:0,results:i?['A2','A3','A4']:['A3','B4','A2']});
 }
 await p.evaluate(()=>refresh(true));await p.waitForSelector('.arenaDesk');
 const motion=await p.evaluate(async()=>{
   await Tabletop.prepareCamera();
   const draws=new Set(),hits=[],stamps=[],base=CanvasRenderingContext2D.prototype.drawImage;
   CanvasRenderingContext2D.prototype.drawImage=function(...args){
     const v=base.apply(this,args),u=args[0]?.src;
     if(this.canvas===venue.canvas&&u&&u.includes('dolly-')){
       const index=5*Number(u.at(-6))+Math.round(args[2]*5/args[0].naturalHeight);
       draws.add(index);stamps.push([index,Math.round(performance.now())]);
       const box=this.canvas.getBoundingClientRect();
       for(let i=0;i<4;i++){
        const q=SGSDolly[index].leaves[i],x=q.reduce((a,p)=>a+p[0]*.25,0),y=q.reduce((a,p)=>a+p[1]*.25,0);
        hits.push(venue.hit(box.x+x*box.width,box.y+(y+.36)*box.height/1.36)===(i<2?'A':'B'));
       }
     }
     return v;
   };
   startEntrance();await new Promise(r=>setTimeout(r,1380));
   CanvasRenderingContext2D.prototype.drawImage=base;
   return [draws.size,hits.length,hits.every(Boolean),JSON.stringify(stamps.slice(0,8)),JSON.stringify(stamps.slice(-3))];
 });
 console.log('calibrated live move, frames and targets',...motion);
 assert.ok(motion[0]>=9&&motion[2]);
 await view('desk',2300);
 const boardTarget=async index=>p.evaluate(index=>{
   const area=document.querySelector('.venueCanvas').getBoundingClientRect(),f=window.SGSFrames[viewIndex],quad=f.leaves[index];
   const center=quad.reduce(([x,y],[u,v])=>[x+.25*u,y+.25*v],[0,0]);
   return {x:area.left+center[0]*area.width,y:area.top+(center[1]+.36)/1.36*area.height};
 },index);
 const one=await boardTarget(0);await p.mouse.move(one.x,one.y);await p.mouse.down();
 await p.mouse.move(one.x+240,one.y,{steps:7});await p.mouse.up();await p.waitForTimeout(350);
 assert.ok(await p.evaluate(()=>viewIndex>16&&!who[selectedDesk().id]));
 await view('turned');
 const right=await boardTarget(3);await p.mouse.click(right.x,right.y);
 await p.waitForSelector('[data-code=B2]');await p.locator('[data-action=backPick]').first().click();
 await p.locator('.angleControl').focus();await p.keyboard.press('Enter');
 await p.waitForTimeout(500);
 assert.equal(await p.evaluate(()=>viewIndex),16);
 const left=await boardTarget(1);await p.mouse.click(left.x,left.y);await p.waitForSelector('[data-code=A2]');
 await view('pick',600);
 await p.locator('[data-action=result][data-code=A4]').click();await view('turning',203);await view('four',725);await p.locator('[data-action=cinePhoto]').click();await p.waitForSelector('.photoSlot canvas');await view('print');await p.locator('#modal [data-action=cancel]').last().click();
 await p.locator('.playZone [data-action=closeDesk]').click();
 if(await p.locator('dialog[open] .gold,dialog[open] .dark').count())await p.locator('dialog[open] .gold,dialog[open] .dark').last().click();
 await view('settle',1200);
 await p.locator('.playZone [data-action=watchDesk]').first().click();await view('cast',900);await p.keyboard.press('Escape');
 for(const to of ['rank','history','teams','fixtures','review','home']){
   await p.locator('.arenaNav [data-to='+to+']').click();await view(to,245);
   if(to==='rank'){
     await p.locator('[data-action=poster]').click();await p.waitForSelector('.posterPaper canvas:not([hidden])');
     await view('poster');await p.check('#posterHide');
     const hasPersonal=await p.evaluate(()=>!!sheet.hide&&!!graphic&&document.querySelector('.posterPaper canvas').toDataURL().length>100000);
     assert.ok(hasPersonal);await p.keyboard.press('Escape');
     await p.locator('[data-action=honors]').click();await p.waitForSelector('.rolling');
     await p.locator('[data-action=skipHonors]').click();await view('medals');
     await p.locator('[data-action=playHonors]').click();await p.waitForSelector('.awardScreen:not(.rolling)');await p.keyboard.press('Escape');
     await p.locator('[data-action=project]').first().click();await view('project');
     await p.locator('[data-action=projectScope][data-value=tables]').click();await view('tables');
     await p.keyboard.press('Escape');
   }
 }
 await p.locator('[data-action=cineOpen]').click();
 for(const t of [2,7.3,14,19.7,24]){
   await p.evaluate(t=>{if(reel.running)cineAction('cinePlay');reel.t=t;drawCinema()},t);
   await view('film'+Math.floor(t),300);
 }
 await p.locator('[data-action=cineExit]').click();
 for(const [a,w,h] of [['laptop',1100,700],['tablet',834,1112],['phone',390,844],['tiny',320,640]]){
   await resize(w,h);
   await p.locator('[data-action=seatTab]').last().click();await view(a);
 }
 await p.locator('[data-action=seatTab]').first().click();await view('tinyOpen');
 await p.locator('[data-action=scene]').first().click();await view('classicTiny');
 await resize(1440,900);await view('classic');
 await p.locator('[data-action=club]').first().click();await view('control');
 await p.locator('[data-action=clubLeave]').first().click();
 await resize(390,844);await view('mobile-join',500);
}finally{
 console.log('errors',errors.length,errors.slice(0,5));await browser.close();sql.close();
 if(errors.length)process.exitCode=1;
}
