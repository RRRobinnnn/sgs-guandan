'use strict';
// No running service, user data or saved browser profile is needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const htmlPath = '云服务/迁移/离线核账.html';
const page = read(htmlPath);
const rules = read('联机引擎/engine.mjs');
const validator = read('云服务/snapshot.mjs').split('async function clubSnapshot')[0];
function fragment(a, b) {
  const from = rules.indexOf(a), to = rules.indexOf(b);
  assert(from >= 0 && to > from, 'missing validation code: '+a);
  assert(page.includes(rules.slice(from, to)), 'offline validator needs updating: '+a);
}
for (const [a,b] of [
  ['const hex =','const sha ='], ['const object =','const MAX_BODY'],
  ['class Refusal','function reply'], ['function unsafeLabel','function team('],
  ['function verifyRoster','function position'], ['function calendar','function current(']
]) fragment(a,b);
assert(page.includes(validator), 'offline import validator needs updating');

function sample(name, offset) {
  const id = i => (i + offset).toString(16).padStart(16,'0');
  const teams = ['甲','乙'].map((name,i) => ({
    name: name+'队', id:id(i+1), p1:name+'一', p2:name+'二', retired:false
  }));
  const games = ['A2','B3'].map((result,i) => ({
    id:id(i+3),result,void:false,changed:false,source:'记分员',time:'2026-12-20T16:3'+i+':00+08:00'
  }));
  const desks = [{id:id(5),version:2,closed:false,number:1,a:id(1),b:id(2),day:'2026-12-20',games}];
  return {format:'sgs-guandan-term',version:1,term:{id:id(0),name,teams,desks,first:5,demo:false}};
}

async function run() {
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
  try {
    const p = await browser.newPage({viewport:{width:1280,height:800}});
    const errors = [], requests = [];
    p.setDefaultTimeout(6500);
    p.on('request',r => {if(!r.url().startsWith('file:')) requests.push(r.resourceType())});
    p.on('console',m => {if(m.type()==='error') errors.push(m.text())});
    p.on('pageerror',e => errors.push(e.message));
    await p.context().setOffline(true);
    await p.goto(pathToFileURL(path.join(root,htmlPath)).href);
    assert.deepEqual(errors,[]);
    const get = s => p.locator(s).innerText();
    const put = async (i, obj) => {
      const buffer = Buffer.from(typeof obj==='string'?obj:JSON.stringify(obj));
      await p.locator('#file'+i).setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer});
      await p.waitForFunction(()=>![...document.querySelectorAll('.message')].some(x=>x.textContent.includes('核对中')));
    };
    const a = sample('演练',10), b = sample('恢复副本',20);
    await put(0,a);
    assert.equal(await p.locator('tbody tr').count(),2);
    assert.deepEqual(await p.locator('tbody tr td:last-child').allTextContents(),['12','10']);
    assert(!(await get('body')).includes('甲一'));
    await put(1,b);
    assert((await get('#status')).includes('内容一致'));
    // Renaming a restored term from the UI increments the label cache revision on every desk.
    const renamed = structuredClone(b);
    renamed.term.name = '秋季联赛';
    for (const desk of renamed.term.desks) desk.labels = (desk.labels || 0) + 1;
    await put(1,renamed);
    assert((await get('#status')).includes('内容一致'), 'a term rename after restore changed the comparison');
    renamed.term.teams[0].name = '队伍已改名';
    await put(1,renamed);
    assert((await get('#matches')).includes('队伍'), 'actual team names must still be checked');
    await put(1,b);
    await p.locator('#names').check();
    assert((await get('body')).includes('甲一'));
    await p.locator('#names').uncheck();
    const different = async (fn, expected) => {
      const copy = structuredClone(b);
      fn(copy.term,copy.term.desks[0].games[0]);
      await put(1,copy);
      assert((await get('#matches')).includes(expected), expected);
    };
    await different((t,g)=>g.time='2026-12-20T16:34:00+08:00','时间');
    await different((t,g)=>{
      g.changed=true;
      g.latestChange={kind:'edit',previous:'A3',by:'记分员',at:g.time};
    },'更正明细');
    await different((t,g)=>g.void=true,'作废状态');
    await different((t,g)=>g.signer='记分甲','记分署名');
    await different(t=>t.first=6,'头游分值');
    await different(t=>t.members=[{name:'待组队甲',role:'player'}],'社团成员名单');
    const fresh=structuredClone(b);
    fresh.term.desks=[];fresh.term.teams=[];
    fresh.term.members=[{name:'指导教师甲',role:'teacher'},...Array.from({length:26},(_,i)=>({name:'待组队'+i,role:'player'}))];
    await put(0,fresh);
    await put(1,fresh);
    assert((await get('#status')).includes('内容一致'));
    assert((await get('#count')).includes('27 名成员（含 1 名老师）'));
    assert(!(await get('body')).includes('指导教师甲'));
    fresh.term.members[0].role='player';
    await put(1,fresh);
    assert((await get('#matches')).includes('社团成员名单'));
    await put(0,a);
    await different(t=>t.teams[0].p1='测试甲','搭档');
    await different(t=>t.desks[0].version++,'版本');
    await different(t=>{
      const ids=t.teams.map(x=>x.id);
      t.calendar={id:'abcdef0011223344',roster:ids,rounds:[{day:'2026-12-20',pairs:[ids],bye:null}]};
    },'赛程');
    const invalid=structuredClone(b);
    invalid.term.desks[0].b=invalid.term.desks[0].a;
    const content=structuredClone(b);
    content.term.teams[0].name='<svg>';
    for(const file of [invalid,content,'{',' '.repeat(2000001)]){
      await put(1,file);
      assert((await get('#state1')).match(/无法|2 MB/));
      assert(!(await get('#status')).includes('内容一致'));
    }
    const tie=structuredClone(a);
    tie.term.teams[0].name='W'.repeat(36);
    tie.term.first=4;
    tie.term.desks[0].games[0].void=true;
    tie.term.desks[0].games[1].result='A4';
    await put(0,tie);
    assert((await get('#count')).includes('1 局　10 分'));
    await p.locator('#names').check();
    assert.deepEqual(await p.locator('tbody tr td:first-child').allTextContents(),['1','1']);
    for(const width of [320,390,768,1280]){
      await p.setViewportSize({width,height:790});
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width);
    }
    await p.locator('#erase').click();
    assert(!(await get('body')).includes('甲一'));
    assert.equal(await p.locator('tbody tr').count(),0);
    assert(await p.locator('#btn2').isDisabled());
    assert.deepEqual(requests,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS offline comparison, roundtrip semantics, invalid files, standings, phone layout and zero network requests');
  } finally {
    await browser.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
