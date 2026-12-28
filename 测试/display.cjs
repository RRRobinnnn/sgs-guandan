'use strict';
const readline = require('node:readline');
// Chromium emulates the WK message surface, passing real operations to a fresh local.py process.
// Only Save/Open panels, clipboard, phone window, and paid providers are substituted.
module.exports=async function({fs,path,cp,assert,work,entry,session,browser,shot,attach,checkSize}) {
 const temporary=path.join(work,'native-ui');
 const local=cp.spawn('/usr/bin/python3',['-I','-B','-u',path.join(path.dirname(entry),'local.py'),'--data-dir',temporary],{stdio:['pipe','pipe','inherit']});
 const replies=[];
 const lines=readline.createInterface({input:local.stdout});
 lines.on('line',s=>replies.shift()(JSON.parse(s)));
 const call=(path,body)=>new Promise(resolve=>{replies.push(resolve);local.stdin.write(JSON.stringify({path,body})+'\n')});
 const c=await browser.newContext({viewport:{width:1420,height:900},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
 const p=await c.newPage();attach(p);
 const state={saved:null,aiCalls:0,aiKeysOK:true,devices:[],clipboard:null};
 let pending=false,hold,request;
 const send=async({path,body})=>{
   switch(path){
     case 'native/save': state.saved=body; return {ok:true,data:{done:true}};
     case 'native/copy': state.clipboard=body.text; return {ok:true,data:{done:true}};
     case 'native/phone':return {ok:true,data:{done:true}};
     case 'native/ai-settings': return {ok:true,data:{provider:'deepseek',models:{openai:'gpt-6.2-sol',deepseek:'deepseek-flash'},sources:{openai:'none',deepseek:'none'},stored:[]}};
     case 'native/ai':
       state.aiCalls++;
       state.aiKeysOK=state.aiKeysOK&&body.key==='sgs-local-dummy-only'&&body.provider==='openai'&&body.model==='gpt-6.2-sol'&&
          Object.keys(body).sort().join('|')==='first|key|model|provider|rows|scope'&&body.rows.every(r=>r.length===9&&r.every(Number.isInteger));
       return {ok:true,data:{text:'T01 排名第一。T02 <b>验证纯文本</b>。'}};
   }
   if(path.startsWith('invite?')&&pending){
      pending=false;request=true;
      return new Promise(resolve=>{hold=async()=>resolve(await call(path,body))});
   }
   return call(path,body);
 };
 await p.exposeBinding('bridgeForTest',(_,msg)=>send(msg));
 await p.addInitScript(()=>{
   window.SGSDevice='desktop';
   sessionStorage.setItem('sgs/local-window/1','1');
   window.webkit={messageHandlers:{sgs:{postMessage:m=>window.bridgeForTest(m)}}};
 });
 const it=(action,extra='')=>p.locator('[data-action="'+action+'"]'+extra+':visible').first();
 const tap=(action,extra='')=>it(action,extra).click();
 const modal=p.locator('dialog[open]');
 const close=()=>modal.locator('[data-action=cancel]').click();
 const nav=to=>tap('nav','[data-to='+to+']');
 const confirm=async()=>{await modal.locator('[type=submit]').click();await modal.waitFor({state:'hidden'});};
 const waitScores=(pair)=>p.waitForFunction(expected=>[...document.querySelectorAll('.scoreNum')].map(x=>x.textContent).join('/')===expected,pair);
 try{
   await p.goto(new URL(session.url).origin+'/');await p.locator('.desk').waitFor();
   await p.setViewportSize({width:1030,height:680});await shot(p,'compact');await checkSize(p,'minimum_mac');
   await p.setViewportSize({width:1420,height:900});
   await p.keyboard.press('a');await it('result','[data-code=A2]').waitFor();
   await p.locator('.deskTab').nth(1).click();await p.keyboard.press('b');await it('result','[data-code=B2]').waitFor();
   await p.locator('.deskTab').first().click();await it('result','[data-code=A4]').waitFor();await p.keyboard.press('Escape');
   await it('winner').waitFor();await p.keyboard.press('b');await p.keyboard.press('4');await waitScores('5/6');
   await p.keyboard.press('Meta+z');await waitScores('0/0');
   await p.keyboard.press('a');await p.keyboard.press('2');await waitScores('8/3');
   await p.locator('.deskTab').nth(1).click();await it('result','[data-code=B3]').waitFor();
   await tap('backPick');await tap('winner','[data-side=B]');await tap('result','[data-code=B3]');await waitScores('4/7');
   await tap('undoHand');await waitScores('0/0');
   console.log('keyboard, reversible corrections, changing tables between choices PASS');
   pending=true;await tap('invite');await modal.locator('#waitInvite').waitFor();
   for(let i=0;i<80&&!request;i++)await p.waitForTimeout(8);
   assert.ok(request);await close();
   await p.locator('.deskTab').first().click();await tap('invite');await it('simulate').waitFor();
   const good=await p.evaluate(()=>currentInvite.id===selected);
   assert.ok(good);await hold();await p.waitForTimeout(100);
   assert.ok(await p.evaluate(()=>currentInvite.id===selected&&document.querySelector('dialog h2').textContent.includes('1 号桌')));
   const actualKey=await p.evaluate(()=>currentInvite.key);await close();
   console.log('delayed invite did not replace newer QR PASS');
   await tap('project');await p.locator('.showGrid').waitFor();await checkSize(p,'projector');await shot(p,'screen');
   assert.equal(await p.locator('[data-action=winner], [data-action=invite], .names, [data-action=edit]').count(),0);
   await tap('projectScope','[data-value=tables]');
   const info=await p.evaluate(()=>({term:T.id,desk:selected,version:getDesk(selected).version}));
   await p.evaluate(()=>{document.hidden;});
   const posted=await new Promise(resolve=>{
      replies.push(resolve);local.stdin.write(JSON.stringify({path:'write',secret:actualKey,body:{op:'add',req:'ffee0506100123affa51',result:'A4',...info}})+'\n');
   });
   assert.ok(posted.ok);await p.getByText('14 ∶ 8',{exact:true}).waitFor();
   await shot(p,'project-tables');await p.keyboard.press('Escape');await waitScores('14/8');
   await nav('fixtures');await checkSize(p,'fixtures');await shot(p,'fixtures');
   await nav('review');await checkSize(p,'review local');await shot(p,'review');
   await tap('copyReport');await p.waitForTimeout(60);assert.match(state.clipboard,/总|简报/);
   await tap('askAI');await modal.locator('details summary').click();await shot(p,'ai');await checkSize(p,'AI preview');
   assert.equal(state.aiCalls,0);
   await modal.locator('[name=key]').fill('not-a-credential');
   await modal.locator('[name=provider]').selectOption('openai');
   assert.equal(await modal.locator('[name=key]').inputValue(),'');
   assert.match(await modal.locator('[type=submit]').innerText(),/OpenAI/);
   assert.equal(await modal.locator('[name=model]').inputValue(),'gpt-6.2-sol');
   await modal.locator('[name=key]').fill('sgs-local-dummy-only');await confirm();
   await p.locator('.aiCard .reviewText').waitFor();assert.ok(state.aiKeysOK);assert.equal(state.aiCalls,1);
   assert.equal(await p.locator('.aiCard .reviewText b').count(),0);
   assert.match(await p.locator('.aiCard .reviewText').innerText(),/<b>验证纯文本/);
   assert.equal(await p.evaluate(()=>document.querySelector('input[type=password]')?.value||''),'');
   assert.ok(!fs.readFileSync(path.join(temporary,'scorebook-v1.json'),'utf8').includes('sgs-local-dummy-only'));
   await tap('reportScope','[data-value=day]');
   assert.equal(await p.locator('.aiCard .reviewText').count(),0);
   console.log('live projector and masked reports | native AI stub only PASS');
   await nav('home');await tap('term');await modal.locator('[data-action=newTerm]').click();
   await modal.locator('[name=name]').fill('秋季双人联赛');await confirm();
   await tap('bulk');await modal.locator('textarea').fill('南风，小满，阿夏\n海盐，青柠，阿蓝\n北辰，星河，小北\n红桃，阿橘，小七\n朝霞，晨星，丁丁');
   await confirm();await tap('plan');await confirm();await p.locator('.bye').waitFor();
   assert.equal(await p.locator('.roundTab').count(),5);await shot(p,'odd');await checkSize(p,'odd');
   await tap('startRound');await modal.locator('[name=pairs]').nth(1).uncheck();await confirm();
   assert.equal(await p.locator('.deskTab').count(),1);await tap('winner');await tap('result');await waitScores('8/3');
   await tap('closeDesk');await tap('closeNow');await p.locator('.desk.closed').waitFor();
   await nav('fixtures');assert.match(await p.locator('.drawTotal').innerText(),/1\s*\/ 10/);
   await tap('startRound');await confirm();
   assert.equal(await p.locator('.deskTab').count(),2);
   await tap('open');await confirm();
   await nav('fixtures');assert.match(await p.locator('.drawTotal').innerText(),/1\s*\/ 10/);
   await nav('home');await tap('archive');await it('saveArchive').waitFor();await shot(p,'backup');
   await tap('saveArchive');await modal.waitFor({state:'hidden'});
   assert.ok(state.saved.name.includes('秋季双人联赛'));
   const buffer=Buffer.from(state.saved.base64,'base64');
   assert.equal(JSON.parse(buffer.toString()).term.teams.length,5);
   await tap('archive');await modal.locator('#archiveFile').setInputFiles({name:'sgs.json',mimeType:'application/json',buffer});
   await modal.locator('[data-form=recover]').waitFor();await confirm();
   assert.deepEqual(await p.locator('.pointsCol').allTextContents(),['8','3']);
   assert.ok(await p.evaluate(()=>T.name.endsWith('副本')&&T.desks.every(x=>x.closed)));
   console.log('5-team timetable | absent pairing | rematch | JSON preview and separate recovery PASS');
 }finally{
   local.stdin.end();await c.close();
 }
};
