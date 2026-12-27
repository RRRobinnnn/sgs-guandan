// Browser harness for cloud-export.py. Use only a blank document and synthetic inputs.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const chrome=process.env.CHROME||undefined;
const terms=JSON.parse(readFileSync(0,'utf8'));
const source=name=>readFileSync(new URL('../服务/static/'+name,import.meta.url),'utf8');
const app=source('app.js');
function snippet(begin,end){
  const i=app.indexOf(begin),j=end?app.indexOf(end,i):app.length;
  assert.ok(i>=0&&j>i,begin);
  return app.slice(i,j);
}
const browser=await chromium.launch({executablePath:chrome,headless:true});
try{
  const page=await browser.newPage({acceptDownloads:true,offline:true});
  page.setDefaultTimeout(4000);
  const outbound=[],errors=[];
  await page.route('**/*',route=>{outbound.push(route.request().url());return route.abort();});
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<button onclick="exportXlsx()">导出</button>');
  await page.addScriptTag({content:[
    "let T,state,native=false,clubWeb=true,cloudUnsent=null,connected=true,mode='save',saved=null;",
    "const isClub=()=>true,notices=[],toast=x=>notices.push(x),explain=x=>notices.push('error:'+x);",
    "const cloudCode='TEST_PRIVATE_CODE',cloudIssued='TEST_PRIVATE_INVITE';",
    "window.webkit={messageHandlers:{sgs:{postMessage:async message=>{saved=message;",
    "return mode==='fail'?{ok:false,error:'TEST_PRIVATE_ERROR'}:{ok:true,data:{done:mode==='save'}};}}}};",
    snippet('const partner =','const uid ='),snippet('const seat =','let state,'),
    snippet('const points =','function toast('),snippet('async function api(','function accept('),
    snippet('async function exportXlsx(')
  ].join('\n')});
  await page.addScriptTag({content:source('cloud-export.js')});
  const results=[];
  for(const term of terms){
    await page.evaluate(value=>{
      native=false;clubWeb=true;T=value;state={term:T,bin:['TEST_PRIVATE_BIN']};
      notices.length=0;saved=null;
    },term);
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('button')]);
    const data=readFileSync(await download.path());
    assert.doesNotMatch(download.suggestedFilename(),/[\\/:*?"<>|]/);
    assert.match(download.suggestedFilename(),/\.xlsx$/);
    const messages=await page.evaluate(async()=>{
      native=true;clubWeb=false;
      await exportXlsx();
      return {saved,notices};
    });
    assert.deepEqual(Object.keys(messages.saved.body).sort(),['base64','name']);
    assert.equal(messages.saved.path,'native/save');
    assert.equal(messages.saved.body.name,download.suggestedFilename());
    assert.equal(messages.saved.body.base64,data.toString('base64'));
    assert.equal(messages.notices.length,2);
    assert.match(messages.notices[0],/下载/);
    assert.match(messages.notices[1],/已保存/);
    results.push(messages.saved.body.base64);
  }
  const issue=await page.evaluate(async()=>{
    notices.length=0;mode='cancel';await exportXlsx();
    mode='fail';await exportXlsx();
    saved=null;cloudUnsent={};await exportXlsx();
    cloudUnsent=null;T=null;await exportXlsx();
    return {notices,saved};
  });
  assert.equal(issue.saved,null);
  assert.equal(issue.notices.length,3);
  assert.ok(issue.notices.every(x=>x.startsWith('error:')&&!x.includes('TEST_PRIVATE')));
  assert.deepEqual(errors,[]);
  assert.deepEqual(outbound,[]);
  process.stdout.write(JSON.stringify(results));
}finally{await browser.close();}
