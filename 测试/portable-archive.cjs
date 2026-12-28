'use strict';
// The same interactions run in isolated Chromium and the Windows EXE's Edge test.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {execFileSync,spawn}=require('node:child_process');

async function checkArchive(app,demo=true){
  const act=k=>app.locator('button[data-action="'+k+'"]:visible').first();
  const dialog=app.locator('dialog[open]'),form=dialog.locator('form[data-form=recover]');
  const original=await app.evaluate(()=>({term:T,rev:state.rev,count:state.terms.length}));
  assert.equal(original.term.demo,demo);
  assert.ok(original.term.unified);
  await act('archive').click();
  const [download]=await Promise.all([app.waitForEvent('download'),act('saveArchive').click()]);
  assert.match(download.suggestedFilename(),/\.json$/);
  const file=await download.path(),bytes=fs.readFileSync(file);
  const packet=JSON.parse(bytes.toString('utf8'));
  assert.equal(packet.format,'SGS-unified-term-2');
  assert.deepEqual(packet.term,original.term);
  await dialog.waitFor({state:'hidden'});
  await act('term').click();
  await dialog.locator('[data-action=archive]').click();
  await dialog.locator('#saveVersion').selectOption('previous');
  await act('stored').click();await form.waitFor();
  await dialog.locator('[data-action=cancel]').first().click();
  await act('archive').click();
  const picker=dialog.locator('#archiveFile');
  const choose=buffer=>picker.setInputFiles({name:'SGS.json',mimeType:'application/json',buffer});
  await choose(bytes.subarray(0,bytes.length-1));
  await dialog.locator('.dialogError:visible').waitFor();
  await choose(bytes);await form.waitFor();
  assert.deepEqual(await app.evaluate(()=>[state.rev,state.terms.length,T]),[original.rev,original.count,original.term]);
  await form.locator('[name=name]').fill('隔离备份副本');
  await form.locator('[type=submit]').click();
  await dialog.waitFor({state:'hidden'});
  await app.waitForFunction(()=>!busy&&T.name==='隔离备份副本');
  await app.reload({waitUntil:'domcontentloaded'});
  await app.locator('.u-room').waitFor();
  const copy=await app.evaluate(()=>({term:T,count:state.terms.length}));
  assert.equal(copy.count,original.count+1);
  assert.notEqual(copy.term.id,original.term.id);
  assert.equal(copy.term.name,'隔离备份副本');
  assert.deepEqual(copy.term.unified,original.term.unified);
  assert.ok(copy.term.desks.every(m=>m.closed));
  const results=t=>t.desks.map(m=>m.games.map(({id,...game})=>game));
  assert.deepEqual(results(copy.term),results(original.term));
  const old=await app.evaluate(async id=>(await api('read?term='+id)).term,original.term.id);
  assert.deepEqual(old,original.term);
}
module.exports=checkArchive;

async function run(){
  const folder=execFileSync('mktemp',['-d',path.join(os.tmpdir(),'sgs-portable.XXXXXXXX')],{encoding:'utf8'}).trim();
  const host=spawn(process.env.SGS_QA_PY||'python3',['-IBu',path.resolve(__dirname,'../服务/server.py'),'--data-dir',folder]);
  let browser;
  try{
    const [url]=await Promise.race([once(host.stdout,'data'),once(host,'exit').then(()=>{throw Error('Host failed')})]);
    assert.ok(String(url).startsWith('http://127.0.0.1:'));
    browser=await require('playwright').chromium.launch({executablePath:process.env.CHROME||undefined,headless:true});
    const app=await browser.newPage({locale:'zh-CN',acceptDownloads:true,viewport:{width:1410,height:890}});
    const errors=[];
    app.on('pageerror',e=>errors.push(e.name));
    app.setDefaultTimeout(9000);
    await app.addInitScript(()=>sessionStorage.setItem('sgs/local-window/1','1'));
    await app.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
    await app.goto(String(url).trim());
    await app.locator('.arenaNav').waitFor();
    await app.evaluate(async()=>{
      const record=async fields=>accept(await api('write',{term:T.id,rev:state.rev,req:uid(),...fields}));
      await record({op:'uPlayers',names:['甲','乙','丙','丁']});
      await record({op:'uOpen',day:state.today,number:1,minutes:35,slow:false,official:true,game:'tx',
        players:T.unified.players.map(p=>p.id),by:'负责人'});
      for(const chips of [[530,480,420,170],[420,550,180,450]]){
        const m=T.unified.matches[0];
        await record({op:'uRound',match:m.id,version:m.version,by:'记录员',round:{chips,hands:7,wait:0,missed:0}});
      }
      const m=T.unified.matches[0];
      await record({op:'uConfirm',match:m.id,version:m.version,by:'核对员'});
      go('unified');
    });
    await checkArchive(app);
    await app.locator('[data-action=scene]:visible').first().click();
    await app.locator('.rail [data-action=archive]:visible').click();
    await app.locator('dialog[open] #archiveFile').waitFor({state:'attached'});
    assert.deepEqual(errors,[]);
    console.log('PASS local JSON download, previous snapshot, damaged file refusal, no preview write, independent restore, reload and both layouts');
  }finally{
    if(browser)await browser.close();
    if(host.exitCode===null&&host.signalCode===null){host.kill('SIGTERM');await once(host,'exit')}
  }
}
if(require.main===module)run().catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1});
