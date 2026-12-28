'use strict';
// Exercise the downloaded, single-file tool with synthetic snapshots and no network.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {runInNewContext}=require('node:vm');
const {chromium}=require('playwright');

const file=p=>resolve(__dirname,'..',p);
const source=p=>readFileSync(file(p),'utf8');
const html='云服务/迁移/离线核账.html';
const page=source(html),engine=source('联机引擎/engine.mjs');
for(const [start,end] of [['function canonical(','function matches('],['function unifiedSeats(','function changeUnified(']]){
  assert(page.includes(engine.slice(engine.indexOf(start),engine.indexOf(end))),'更新离线校验 '+start);
}
assert(page.includes(source('服务/static/unified-score.js')),'同步综合赛计分算法');
const {unifiedMatch,unifiedAdvance,snapshotTerm}=runInNewContext(
  engine.replace(/^export /gm,'')+source('云服务/snapshot.mjs')+
  '\n({unifiedMatch,unifiedAdvance,snapshotTerm})',{TextEncoder,crypto:globalThis.crypto});
function sample(){
  const id=i=>String(i).padStart(16,'0');
  const players=Array.from({length:8},(_,i)=>({id:id(i+1),name:'W'.repeat(15)+i}));
  const ids=players.map(p=>p.id),matches=[];
  for(let i=0;i<5;i++){
    const day='2028-02-0'+(i+1),at=day+'T15:30:00+08:00',tx=i<4;
    const m=unifiedMatch({day,number:2,game:tx?'tx':'gd',official:true,players:ids.slice(0,tx?8:4),
      minutes:40,slow:false,by:'负责人'},new Set(ids),id(11+i),at,false,i+1);
    const act=(op,b)=>unifiedAdvance(m,{op,by:'记分人',version:m.version,...b},at);
    if(tx){
      const segment=chips=>({hands:5,wait:3,missed:0,chips});
      const even=segment(Array(8).fill(400));
      const upper=segment([500,300,...Array(6).fill(400)]);
      if(!i){
        act('uRound',{round:even});
        act('uCorrect',{reason:'上段误录',rounds:[upper]});
      }else act('uRound',{round:upper});
      act('uRound',{round:even});
    }else for(const round of ['A2','A3','B4','A2'])act('uRound',{round});
    act('uConfirm',{by:'裁判员'});
    matches.push(m);
  }
  const term={id:id(100),name:'合成学期',demo:false,first:4,teams:[],desks:[],
    unified:{schema:1,target:4,players,matches}};
  return {format:'sgs-guandan-term',version:1,term:snapshotTerm(term,false)};
}

async function run(){
  const original=sample(),restored={...original,term:snapshotTerm(original.term,true)};
  restored.term.name='合成恢复副本';
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
  try{
    const p=await browser.newPage(),errors=[],requests=[];
    p.setDefaultTimeout(5000);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    p.on('request',r=>{if(!r.url().startsWith('file:'))requests.push(r.resourceType())});
    await p.context().setOffline(true);
    await p.goto(pathToFileURL(file(html)).href);
    const put=async(i,v)=>{
      const buffer=Buffer.from(JSON.stringify(v));
      await p.locator('#file'+i).setInputFiles({name:'sample.json',mimeType:'application/json',buffer});
      await p.waitForFunction(i=>!document.getElementById('state'+i).textContent.includes('核对中'),i);
    };
    const get=s=>p.locator(s).innerText();
    await put(0,original);
    assert.match(await get('#games'),/8 人 · 掼蛋 1 桌 · 德州 4 桌 · 评奖取前 4 场/);
    assert.match(await get('#progress'),/已确认 5/);
    // 8 players, K=44, D=110. Four identical +100, -100 results give +/-80.
    assert.deepEqual(await p.locator('#persons td:last-child').allTextContents(),
      ['1080.00',...Array(6).fill('1000.00'),'920.00']);
    assert.doesNotMatch(await get('body'),/合成学期|WWWW|记分人|裁判员|上段误录/);
    await put(1,restored);
    assert.match(await get('#status'),/内容一致/);
    await p.locator('#names').check();
    assert.match(await get('body'),/WWWW/);
    assert.doesNotMatch(await get('body'),/记分人|裁判员|上段误录/);
    for(const width of [320,375,768,1280]){
      await p.setViewportSize({width,height:800});
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width);
    }
    await p.locator('#names').uncheck();
    for(const [edit,expected] of [
      [u=>u.target=5,/评奖场次/],
      [u=>u.players[0].name='变化',/综合赛名单/],
      [u=>u.matches[0].log[2].reason='另行重录',/变更记录/],
      [u=>u.matches[0].rounds[0].chips.reverse(),/筹码/],
      [u=>u.matches[4].rounds[2]='A4',/逐局赛果/],
      [u=>u.matches.pop(),/桌次数量/],
      [(u,t)=>delete t.unified,/数据缺失/]
    ]){
      const copy=structuredClone(restored);
      edit(copy.term.unified,copy.term);
      await put(1,copy);
      assert.match(await get('#matches'),expected);
      assert.doesNotMatch(await get('#status'),/内容一致/);
    }
    for(const edit of [m=>m.rounds[0].chips[0]++,m=>m.log[2].before.rounds[0].chips[0]++,
      m=>m.log[1].op='invalid',m=>m.log[1].by='<svg>',m=>m.score=100]){
      const copy=structuredClone(restored);
      edit(copy.term.unified.matches[0]);
      await put(1,copy);
      assert.match(await get('#state1'),/无法/);
      assert.doesNotMatch(await get('#status'),/内容一致/);
    }
    const closed=structuredClone(restored);
    closed.term.unified.season=[
      {op:'uReview',by:'公示审批人',reviewer:'',reason:'',through:5,at:'2028-02-28T12:00:10+08:00'},
      {op:'uSeal',by:'公示审批人',reviewer:'封榜审批人',reason:'',through:5,at:'2028-03-01T12:00:10+08:00'}];
    await put(1,closed);assert.match(await get('#matches'),/封榜/);
    await put(0,closed);await put(1,closed);
    assert.match(await get('#games'),/已封榜/);assert.match(await get('#status'),/内容一致/);
    assert.doesNotMatch(await get('body'),/公示审批人|封榜审批人/);
    closed.term.unified.season[1].at='2028-03-01T12:00:09+08:00';
    await put(1,closed);assert.match(await get('#state1'),/无法/);
    await p.locator('#erase').click();
    assert.equal(await p.locator('#persons tr').count(),0);
    assert.equal(await p.locator('#individual').isVisible(),false);
    assert.deepEqual(requests,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS offline dual-game scores, audit replay, damaged backups, private aliases, mobile layouts and no requests');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
