// Manual network acceptance only, against one empty, generated two-team test term.
// The second seat uses a separate GitHub-hosted machine. No site owner or real roster is required.
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const {chromium}=createRequire(import.meta.url)(process.env.SGS_PLAYWRIGHT||'playwright-core');
const url='https://sgs-guandan-league.vastolive25.chatgpt.site/';
const code=process.env.SGS_TRIAL_EDITOR||'',probe=process.env.SGS_TRIAL_ID||'';
const first=process.argv[2]==='start';
delete process.env.SGS_TRIAL_EDITOR;
const side=first?'host':'guest';
const names=['松林试队','晚风试队'];
const check=(condition,note)=>{if(!condition)throw new Error('trial: '+note)};
const log=(...parts)=>console.log(side,new Date().toISOString(),...parts);
let phase='launch',browser;
const keyDigest=value=>createHash('sha256').update(value).digest('hex');
const act=(page,id,extra='')=>page.locator('button[data-action="'+id+'"]'+extra+':visible').first();
const nav=(page,tab)=>act(page,'nav','[data-to="'+tab+'"]').click();
function sum(hands){
 return hands.reduce(([a,b],r)=>{
  const h={A2:[8,3],B3:[4,7],A3:[7,4],B2:[3,8],A4:[6,5],B4:[5,6]}[r];
  return [a+h[0],b+h[1]];
 },[0,0]);
}
export async function run(desktop=null){
 check(/^[0-9a-f]{10}$/.test(probe)&&/^sgse-[a-f0-9]{32}$/.test(code),'missing temporary trial authorization');
 const win=process.platform==='win32';
 if(!desktop)browser=await chromium.launch({headless:true,...(win?{channel:'msedge'}:process.env.CHROME?{executablePath:process.env.CHROME}:{})});
 const ctx=desktop?.context()||await browser.newContext({viewport:first?{width:1410,height:900}:{width:390,height:844},hasTouch:!first,
   locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
 const p=desktop||await ctx.newPage();p.setDefaultTimeout(20000);
 const local=desktop?await p.evaluate(()=>location.origin):null;
 if(desktop)check(/^http:\/\/127\.0\.0\.1:\d+$/.test(local)&&await p.evaluate(()=>T&&!T.demo&&!isClub()&&!!document.getElementById('joinCode')),'not an isolated desktop fixture');
 const scriptErrors=[];p.on('pageerror',e=>scriptErrors.push(e.name));
 let fixture;
 const planned=first?{0:'A2',2:'A3'}:{1:'B3',2:'B3',3:'B2'};
 const writes=[];let releaseAt=0,dropNext=false,interruptRead=false,seenAck=0,dropId='',retained=null;
 await p.route('**/*',async route=>{
  const rq=route.request(),t=new URL(rq.url());
  if(local&&t.origin===local&&['GET','HEAD'].includes(rq.method()))return route.continue();
  if(t.origin!==new URL(url).origin)return route.abort('blockedbyclient');
  if(interruptRead&&t.pathname==='/api/read'){
   interruptRead=false;
   return route.abort('internetdisconnected');
  }
  if(rq.method()!=='GET'&&rq.method()!=='HEAD'&&rq.method()!=='OPTIONS'){
   if(t.pathname!=='/api/write'||rq.method()!=='POST'||!fixture)return route.abort('blockedbyclient');
   const data=rq.postDataJSON();
   if(data.op!=='add'||data.term!==fixture.id||data.desk!==fixture.desk||!Number.isInteger(data.version)||
      !Object.hasOwn(planned,data.version)||data.result!==planned[data.version])return route.abort('blockedbyclient');
   const event={req:data.req,result:data.result,v:data.version,issued:Date.now()};
   writes.push(event);
   if(releaseAt&&event.v===2){
    await delay(Math.max(0,releaseAt-Date.now()));event.sent=Date.now();
    log('releasing UI submission',event.result,'revision',event.v,'UTC ms',event.sent);
   }
   if(dropNext){
    dropNext=false;dropId=event.req;
    // Let the actual service commit, then make the response unavailable to the UI.
    const a=await route.fetch({maxRedirects:0,timeout:19500});
    seenAck=a.status();await a.dispose();return route.abort('connectionreset');
   }
  }
  return route.continue();
 });
 if(!desktop){
  phase='reach public HTTPS entry';
  const base=await p.goto(url+'#login',{waitUntil:'domcontentloaded',timeout:50000});
  check(base.status()===200,'gateway status '+base.status());
  await p.locator('#joinCode').waitFor();
  check(p.url()===url,'unexpected redirect');
  log('HTTPS entry',base.status(),process.platform,process.arch,browser.version());
 }else log('EXE opened Edge; joining through built-in desktop control',process.platform,process.arch);
 phase='join as editor';
 await p.locator('#joinCode').fill(code);
 await p.locator('#leagueJoin button[type=submit]').click();
 await p.locator('body[data-club=editor] #root[aria-busy=false]').waitFor();
 const term='异网验收 '+probe;
 const safe=await p.evaluate(({term,names})=>T.name===term&&T.first===5&&T.desks.length===1&&T.teams.length===2&&
   T.teams.every((x,i)=>x.name===names[i]&&x.p1==='试员'+i+'甲'&&x.p2==='试员'+i+'乙')&&
   T.desks[0].number===1&&!T.desks[0].closed&&T.desks[0].a===T.teams[0].id&&T.desks[0].b===T.teams[1].id&&T.desks[0].games.length<=1?{id:T.id,desk:T.desks[0].id}:null,{term,names});
 check(safe,'not a clean generated trial term');fixture=safe;
 log('same synthetic term verified',probe);
 const count=async n=>p.waitForFunction(n=>!!T&&T.desks.length===1&&T.desks[0].games.length===n&&!busy&&connected,n,{timeout:150000});
 const hands=async()=>p.evaluate(()=>T.desks[0].games.filter(g=>!g.void).map(g=>g.result));
 async function visibleScore(a,b){
  for(const [s,n] of [['a',a],['b',b]])await p.locator('.desk .competitor.'+s+' .scoreNum').filter({hasText:new RegExp('^'+n+'$')}).waitFor({state:'attached'});
  await p.locator('.desk .scorerReady canvas.venueCanvas').waitFor();
 }
 async function ranking(a,b,stay=false){
  await nav(p,'rank');
  const rows=p.locator('table.ranking tbody tr');
  for(const [i,n] of [a,b].entries())await rows.filter({hasText:names[i]}).locator('.pointsCol').filter({hasText:new RegExp('^'+n+'$')}).waitFor();
  check(await rows.count()===2,'ranking row count');
  check((await rows.first().innerText()).includes(names[Number(a<b)]),'ranking order');
  check(await p.evaluate(({a,b,fixture})=>T.id===fixture.id&&T.desks[0].id===fixture.desk&&state.standings.length===2&&
    T.teams.every((team,i)=>{
     const row=state.standings.find(x=>x.team.id===team.id);
     const n=i?b:a;
     return !!row&&row.points===n&&row.n===(a+b)/11&&row.rank===(n===Math.max(a,b)?1:2);
    }),{a,b,fixture}),'server ranking, game count or shared position disagrees');
  log('matching rendered and server semester standings',a,b);
  if(!stay)await nav(p,'home');
 }
 const clickResult=async r=>{
   await act(p,'winner','[data-side='+r[0]+']').click();
   await act(p,'result','[data-code='+r+']').click();
 };
 async function submit(r,expected){
   const response=p.waitForResponse(resp=>resp.url()===url+'api/write'&&resp.request().method()==='POST',{timeout:59000});
   const [,reply]=await Promise.all([clickResult(r),response]);
   const status=reply.status();log('submitted',r,'HTTP',status);
   check(expected.includes(status),'unexpected status '+status);return status;
 }
 phase='opening hand and cross-read';
 if(first)await submit('A2',[200]);
 await count(1);await visibleScore(8,3);await ranking(8,3);
 if(first)log('waiting for returning score');
 else await submit('B3',[200]);
 phase='return score and shared ranking';
 await count(2);await visibleScore(12,10);await ranking(12,10);
 const serverClock=await p.evaluate(()=>Date.parse(T.desks[0].games[1].time));
 releaseAt=serverClock+21000;
 check(releaseAt-Date.now()>2200&&releaseAt-Date.now()<41000,'clock skew or join delay');
 // Wait outside the request so the synchronization barrier cannot consume the UI's network timeout.
 await delay(Math.max(0,releaseAt-Date.now()-2400));
 phase='same table synchronized race';
 const status=await submit(first?'A3':'B3',[200,409]);
 await count(3);
 const current=await hands();
 check(current.length===3&&current[0]==='A2'&&current[1]==='B3'&&current[2]===((status===200)===first?'A3':'B3'),'concurrent winner mismatch');
 await visibleScore(...sum(current));await ranking(...sum(current));
 log('two requests at revision 2 produced one hand',current[2]);
 if(!first){
  phase='offline write and same receipt retry';
  await delay(3600);
  // Go offline before sending. No server write may have succeeded, even if the UI is reloaded.
  await ctx.setOffline(true);
  await clickResult('B2');
  const retry=act(p,'clubRepeat');
  await retry.waitFor();
  retained=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('sgs/online-pending/1')).req);
  check(retained&&typeof retained==='string','missing pending id');
  await ctx.setOffline(false);
  // First retry commits, but the response is lost; second retry must be idempotent.
  dropNext=true;
  await retry.click();
  await p.waitForFunction(()=>!busy&&!!cloudUnsent);
  check(seenAck===200&&dropId===retained,'first reconnect did not commit with original id');
  // The page can load but its initial read can fail. The same editor must be able
  // to log back in without losing the already committed operation's receipt.
  interruptRead=true;
  await p.reload({waitUntil:'domcontentloaded'});
  await act(p,'clubRetry').waitFor();
  check(!interruptRead,'initial read was not interrupted');
  if(desktop)await act(p,'clubRetry').click();
  else{
   await p.locator('#joinCode').fill(code);
   await p.locator('#leagueJoin button[type=submit]').click();
  }
  await p.locator('body[data-club=editor] #root[aria-busy=false]').waitFor();
  await retry.waitFor();
  check(await p.evaluate(({id,req})=>T.id===id&&cloudUnsent?.req===req,{id:fixture.id,req:retained}),'editor rejoin lost the original request id');
  log('interrupted first read on reload / '+(desktop?'desktop reconnect':'rejoined by code')+' / retained original request id');
  const retried=p.waitForResponse(r=>r.url()===url+'api/write'&&r.request().method()==='POST');
  await retry.click();check((await retried).status()===200,'idempotent ack missing');
  await retry.waitFor({state:'hidden'});
  check(writes.at(-1).req===retained,'retry request id changed');
  log('offline / commit then lost reply / reload / same receipt acknowledged');
 }
 phase='final four hands';
 await count(4);await visibleScore(...sum([...current,'B2']));
 if(first)await delay(11000);
 const final=await hands();
 check(final.join(',')===[...current,'B2'].join(','),'duplicate or missing game');
 const values=sum(final);check(values[0]+values[1]===44,'point conservation');
 await ranking(...values,true);
 const table=await p.evaluate(()=>[T.teams.map(x=>x.name),T.desks[0].games.map(g=>[g.id,g.result,g.time]),state.standings.map(x=>x.points)]);
 const race=writes.find(x=>x.v===2);
 check(!!race?.sent&&!scriptErrors.length,'page errors or no request at revision two');
 log('PASS',JSON.stringify({trial:probe,platform:process.platform,results:final,points:values,race:status,sent:race.sent,comparison:keyDigest(JSON.stringify(table)).slice(0,24)}));
}
if(pathToFileURL(process.argv[1]).href===import.meta.url)try{await run()}catch(e){
 const reason=e.message?.startsWith('trial: ')?e.message.slice(7,120):e.name;
 const type=String(e.message).match(/net::ERR_[A-Z_]+/)?.[0]||'';
 console.error('FAILED',phase,reason,type);
 process.exitCode=1;
}finally{if(browser)await browser.close()}
