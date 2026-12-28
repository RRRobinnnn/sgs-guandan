// node --no-warnings --test 测试/advisor-worker.mjs
// The Worker and UI run against synthetic fixtures. No environment secrets or external services.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,createHash} from 'node:crypto';
import {sealOpenAI} from '../云服务/迁移/seal-openai.mjs';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {isolated} from '../联机引擎/test-db.mjs';
import LeagueFacts from '../服务/static/insights.js';

const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const migration=read('云服务/advisor.sql');
const client=read('服务/static/advisor.js');
const snippet=client.slice(client.indexOf('function anonymize('),client.indexOf('function dataHint('));
const source=[read('联机引擎/engine.mjs'),read('云服务/advisor.mjs'),'const files={};',read('云服务/worker.mjs')].join('\n');
let handler;
globalThis.fetch=async(...args)=>{
  if(!handler)throw Error('No outbound calls allowed');
  return handler(...args);
};
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const origin='https://league.invalid';
const models={openai:'gpt-6.2-sol',deepseek:'deepseek-flash'};
const endpoints={openai:'https://api.openai.com/v1/responses',deepseek:'https://api.deepseek.com/chat/completions'};
const mock=(text='T01 得分。',model=models.openai)=>Response.json({model,status:'completed',output:[
  {type:'reasoning',content:[{type:'output_text',text:'ignore'}]},
  {type:'message',content:[{type:'output_text',text},{type:'other',text:'ignore'}]}
]});
const deep=(text='T02 得分。')=>Response.json({choices:[{finish_reason:'stop',message:{content:text,reasoning_content:'ignore'}}]});
function session(t){
  const {owner,sql,env}=isolated(),calls=[];
  sql.exec(migration);
  const keys={openai:randomBytes(24).toString('hex'),deepseek:randomBytes(24).toString('hex')};
  env.OPENAI_API_KEY=keys.openai;env.DEEPSEEK_API_KEY=keys.deepseek;
  let respond=url=>url===endpoints.openai?mock():deep();
  handler=async(url,options)=>{
    calls.push({url,options});
    return respond(url,options);
  };
  t.after(()=>{handler=null;sql.close();});
  async function call(path,body=undefined,status=200,auth=owner,contentType='application/json'){
    const request=new Request(origin+'/api/'+path,{method:body===undefined?'GET':'POST',
      headers:{'X-SGS-Invite':auth,'content-type':contentType,'origin':origin},
      body:body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body)});
    const response=await worker.fetch(request,env);
    assert.equal(response.status,status,path+' '+status);
    assert.match(response.headers.get('cache-control'),/no-store/);
    const text=await response.text();
    for(const token of [...Object.values(keys),owner,env.SGS_OWNER_HASH,'PRIVATE_MARKER']){
      assert.ok(!text.includes(token),'no secret in browser response');
    }
    const value=JSON.parse(text);
    if(status>=400){
      assert.deepEqual(Object.keys(value),['error']);
      assert.match(value.error,/[\u3400-\u9fff]/u);
    }
    return value;
  }
  const analyze=(analysis,provider='openai',status=200)=>call('ai/analyze',{analysis,provider},status);
  const usage=()=>sql.prepare('SELECT * FROM sgs_advisor_usage').get();
  return {owner,keys,sql,env,call,analyze,calls,usage,respond:fn=>{respond=fn;}};
}

// Compute real client payloads, including the trial that changes the leader at 4, 5 and 6 points.
test('directory aliases are masked without replacing paired codes',()=>{
  const T={teams:[{name:'晨队',p1:'测试甲',p2:'测试乙'}],members:[{name:'测试甲'},{name:'测试丙（分组）'},{name:'试教师'},{name:'North Star'}]};
  const result=runInNewContext(snippet+'\nanonymize(question,{})',{T,codeName:()=>'T01',
    question:'测试甲与测试丙、测试丙（分组）、试教师、North Star'});
  assert.equal(result,'T01与[社团成员]、[社团成员]、[社团成员]、[社团成员]');
});
function fixture(kind='overview',first=5,scope='term',empty=false){
  const T={first,teams:['北风','南山','东海'].map((name,i)=>({name,id:'private-id-'+i,p1:'甲'+i,p2:'乙'+i}))};
  T.desks=empty?[]:[['A4','A4','A4'],['B3']].map((results,i)=>({
    a:T.teams[0].id,b:T.teams[1].id,number:1,day:'2027-01-0'+(i+1),
    games:results.map(result=>({result,void:false}))
  }));
  const facts=LeagueFacts.analyze(T,scope==='day'?T.desks[0].day:'');
  const currentAnalysis={kind,facts,scope,draw:kind==='pairing'?LeagueFacts.pair(T,facts.ids):null,
    follow:kind==='question',previous:{provider:'openai',history:[['上一问','T01 有 3 次头游。']]}};
  const elements={question:{value:'请比较北风和南山。'},provider:{value:'openai'}};
  if(['team','duel'].includes(kind))elements.focusA={value:1};
  if(kind==='duel')elements.focusB={value:2};
  const codeName=n=>'T'+String(n).padStart(2,'0');
  return structuredClone(runInNewContext(snippet+'\nanalysisData({elements})',{T,currentAnalysis,elements,codeName}));
}

test('schema-only setup, status priority, methods, role isolation, no unconfigured fallback',async t=>{
  const s=session(t);
  assert.ok(/^CREATE TABLE/i.test(migration)&&!/\b(INSERT|DELETE|UPDATE)\b/i.test(migration));
  assert.deepEqual(await s.call('ai/status'),{provider:'openai',available:{openai:true,deepseek:true},models});
  await s.call('ai/status',undefined,401,'invalid');
  for(const role of ['editor','viewer']){
    const {code}=await s.call('invites',{op:'issue',role});
    await s.call('ai/status',undefined,403,code);
    await s.call('ai/analyze',{provider:'openai',analysis:fixture()},403,code);
  }
  await s.call('ai/status',{},405);
  await s.call('ai/analyze',undefined,405);
  await s.call('ai/other',{},404);
  delete s.env.OPENAI_API_KEY;
  assert.deepEqual(await s.call('ai/status'),{provider:'deepseek',available:{openai:false,deepseek:true},models});
  await s.analyze(fixture(),'openai',503);
  s.env.DEEPSEEK_API_KEY='bad\nconfiguration';
  assert.deepEqual(await s.call('ai/status'),{provider:'',available:{openai:false,deepseek:false},models});
  await s.analyze(fixture(),'deepseek',503);
  assert.equal(s.calls.length,0);
  assert.equal(s.usage(),undefined);
});

test('eight real UI analysis tasks, all rule values, both providers, day scope and empty pairing',async t=>{
  const s=session(t);
  const tasks={overview:'前三名',team:'头游率',duel:'真实交手',pivots:'反超',equity:'出勤',
    question:'最后的问题',whatif:'试算表',pairing:'候选配桌'};
  const samples=[];
  for(const first of [4,5,6])for(const kind of Object.keys(tasks))samples.push(fixture(kind,first));
  samples.push(fixture('pairing',4,'term',true),fixture('overview',4,'day'));
  for(const sample of samples)for(const provider of Object.keys(models)){
    s.sql.exec('UPDATE sgs_advisor_usage SET minute_bucket=minute_bucket-1');
    const result=await s.analyze(sample,provider),open=provider==='openai';
    assert.deepEqual(result,{provider,model:models[provider],text:open?'T01 得分。':'T02 得分。',
      ...(open?{servedModel:models.openai}:{})});
    const {url,options}=s.calls.at(-1),wire=JSON.parse(options.body);
    assert.equal(url,endpoints[provider]);
    assert.equal(options.redirect,'error');
    assert.equal(options.method,'POST');
    assert.equal(options.credentials,'omit');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(Object.keys(options.headers).sort(),['Authorization','Cache-Control','Content-Type']);
    assert.ok(options.headers.Authorization==='Bearer '+s.keys[provider]);
    assert.equal(options.headers['Cache-Control'],'no-store');
    for(const secret of [...Object.values(s.keys),s.owner,'private-id-','2027-01-','北风','南山','甲0'])
      assert.ok(!options.body.includes(secret),'only anonymous facts go to the model');
    const prompt=open?wire.input:wire.messages[0].content;
    assert.deepEqual(wire,open?{model:models.openai,stream:false,input:prompt,store:false,max_output_tokens:4096}:
      {model:models.deepseek,stream:false,messages:[{role:'user',content:prompt}],thinking:{type:'disabled'},max_tokens:1800});
    assert.ok(prompt.includes(tasks[sample.kind]));
    assert.ok(prompt.includes('请比较T01和T02。'));
    if(sample.kind==='question')assert.ok(prompt.includes('上一问'));
    if(sample.kind==='whatif'&&sample.first===5){
      for(const trial of ['4 分试算，队号,总分,名次\n1,19,2\n2,21,1',
        '5 分试算，队号,总分,名次\n1,22,1\n2,22,1','6 分试算，队号,总分,名次\n1,25,1\n2,23,2'])
        assert.ok(prompt.includes(trial));
    }
  }
  assert.equal(s.calls.length,52);
  assert.equal(s.usage().day_count,52);
});

test('unified diagnostics send only approved numeric aggregates to either adapter',async t=>{
  const s=session(t);
  const base={official:true,status:'confirmed',penalties:[],signer:'PRIVATE_MARKER',day:'2027-04-01',
    players:Array.from({length:8},(_,i)=>'private-id-'+i)};
  const gd={...base,game:'gd',players:base.players.slice(0,4),rounds:['A2','A2','A2','A2']};
  const texas=[4,5,6,7,8].map(n=>{
    const upper=Array(n).fill(400),lower=Array(n).fill(400);
    if(n!==4){upper[0]+=160;upper[1]-=160}
    return {...base,game:'tx',players:base.players.slice(0,n),rounds:[
      {chips:upper,hands:10,wait:11,missed:0},{chips:lower,hands:10,wait:10,missed:1}]};
  });
  const matches=[gd,...texas,{...gd,penalties:[gd.players[0]]},{...gd,status:'hold'},{...gd,official:false}];
  const analysis=runInNewContext(read('服务/static/unified-score.js')+'\nSGSScore.diagnostics({matches}).payload',{matches});
  const groups=structuredClone(analysis.groups);
  assert.equal(analysis.repeat,1);
  assert.deepEqual(groups.slice(0,2),[[0,1,5000,0,0],[4,1,0,1,1]]);
  const changes=[[0,[0,1,5001,0,0]],[0,[0,1,0,1,0]],[0,[0,1,0,0,1]],[1,[4,1,0,0,0,1]],[1,[4,1]],
    [1,[4,1000,0,0,0]],[1,[4,1,0,2,1]],[1,[4,1,0,0,2]],[1,[4,1,1981,1,1]],[1,[4,true,0,0,0]],
    [1,[4,1,0.5,0,0]],[1,[4,1,'private',0,0]],[1,[5,1,0,0,0]],[2,[5,0,1,0,0]]];
  for(const bad of [{name:'PRIVATE_MARKER'},{question:'PRIVATE_MARKER'},{history:[]},{repeat:0},{repeat:2},
    {repeat:true},{groups:groups.slice(1)},{groups:groups.map(([n])=>[n,0,0,0,0]),repeat:0},
    ...changes.map(([i,row])=>({groups:groups.with(i,row)}))]){
    await s.analyze({...analysis,...bad},'openai',400);
  }
  assert.equal(s.usage(),undefined);
  assert.equal(s.calls.length,0);
  for(const provider of ['openai','deepseek']){
    await s.analyze(analysis,provider);
    const wire=JSON.parse(s.calls.at(-1).options.body);
    const prompt=wire.input||wire.messages[0].content;
    assert.match(prompt,/不能修改积分/);
    assert.match(prompt,/综合赛/);
    for(const row of groups)assert.ok(prompt.includes(row.join(',')));
    assert.doesNotMatch(prompt,/private-id|PRIVATE_MARKER|2027-04-01|用户提问|队号|chips/);
  }
  await s.analyze({...analysis,groups:groups.with(0,[0,0,0,0,0]),repeat:0});
  assert.equal(s.usage().day_count,3);
  assert.equal(s.sql.prepare('SELECT count(*) AS n FROM sgs_club').get().n,0);
});

test('site secret is owner-bound, works without a local API key and fails closed on rekey or damaged input',async t=>{
  const s=session(t),owner='SGS-OWNER-'+randomBytes(32).toString('hex');
  delete s.env.OPENAI_API_KEY;
  s.env.SGS_OWNER_HASH=createHash('sha256').update(owner).digest('hex');
  const sealed=sealOpenAI(s.keys.openai,owner);
  assert.notEqual(sealed,sealOpenAI(s.keys.openai,owner));
  assert.throws(()=>sealOpenAI(s.keys.openai,'short'));
  s.env.SGS_OPENAI_SEALED=sealed;
  const status=()=>s.call('ai/status',undefined,200,owner);
  assert.deepEqual(await status(),{provider:'openai',available:{openai:true,deepseek:true},models});
  const model=models.openai+'-2026-12-01';
  s.respond(()=>Response.json({model,status:'completed',usage:{input_tokens:513,output_tokens:93,internal:'PRIVATE_MARKER'},
    output:[{type:'message',content:[{type:'output_text',text:'复盘完成。'}]}]}));
  const run=status=>s.call('ai/analyze',{provider:'openai',analysis:fixture()},status,owner);
  assert.deepEqual(await run(200),{model:models.openai,provider:'openai',servedModel:model,inputTokens:513,
    outputTokens:93,text:'复盘完成。'});
  assert.ok(s.calls[0].options.headers.Authorization==='Bearer '+s.keys.openai);
  for(const secret of [sealed,owner,s.keys.openai,s.keys.deepseek])assert.ok(!s.calls[0].options.body.includes(secret));
  for(const role of ['editor','viewer']){
    const {code}=await s.call('invites',{op:'issue',role},200,owner);
    await s.call('ai/status',undefined,403,code);
    await s.call('ai/analyze',{provider:'openai',analysis:fixture()},403,code);
  }
  for(const bad of ['','bad',sealed.slice(0,-1),sealed.slice(0,-2)+(sealed.endsWith('ff')?'00':'ff'),
    sealOpenAI(s.keys.openai,'SGS-OWNER-'+randomBytes(32).toString('hex'))]){
    s.env.SGS_OPENAI_SEALED=bad;
    const warning=await status();
    assert.match(warning.openAIWarning,/重新绑定/);
    assert.deepEqual(warning.available,{openai:false,deepseek:true});
    assert.equal(warning.provider,'deepseek');
    await s.call('ai/models',{provider:'openai'},503,owner);
    await run(503);
  }
  assert.equal(s.calls.length,1);assert.equal(s.usage().day_count,1);
  s.respond(()=>deep());
  assert.equal((await s.call('ai/analyze',{provider:'deepseek',analysis:fixture()},200,owner)).provider,'deepseek');
  assert.equal(s.calls.at(-1).url,endpoints.deepseek);
  assert.equal(s.calls.length,2);assert.equal(s.usage().day_count,2);
});

test('reject unexpected fields, impossible statistics, suspicious credentials and oversized input before billing',async t=>{
  const s=session(t),a=fixture('overview');
  for(const b of [{analysis:a,provider:'fake'},{provider:'constructor',analysis:a},{provider:'openai'},
    {provider:'openai',analysis:a,key:'ignored'},{provider:'openai',analysis:a,model:'other'},
    {provider:'openai',analysis:a,url:'https://example.invalid/'},{provider:'deepseek',rows:[]},
    {provider:'openai',analysis:a,tools:[]}])await s.call('ai/analyze',b,400);
  await s.call('ai/analyze','{',400);
  await s.call('ai/analyze',' '.repeat(131073),413);
  await s.call('ai/analyze','{}',415,s.owner,'text/plain');
  const reject=fields=>s.analyze({...a,...fields},'openai',400);
  for(const change of [
    {kind:'__proto__'},{kind:'duel',focus:[1,1]},{kind:'team',focus:[3]},{scope:'day'},{first:true},
    {question:' '},{question:'多'.repeat(601)},{question:'x\tz'},{history:[['上问','回复'.repeat(601)]]},
    {history:[['a','b'],['c','d'],['e','f']]},{size:'3'},{games:0},{name:'禁止姓名'},
    {meetings:[[1,2,4,3,0,1,0,44]]},{meetings:[[1,2,4,3,1,0,22,22]]},
    {meetings:[...a.meetings,...a.meetings]},{meetings:[[1,2,1]]},
    {chronology:[[1,1,8,0,0,9999]]},{chronology:[a.chronology[0],a.chronology[0]]},
    {swings:[[1,1,1,1,2,-1,0,1,0,2]]},{swings:Array(17).fill(a.swings[0])},
    {kind:'pairing',pairs:[[1,2],[1,3]]},{kind:'pairing',pairs:[[1,2]],bye:1},
    {kind:'pairing',pairs:[[1,4]]},{bye:3},{pairs:[[1,2]]},{games:4.5},{totals:[...a.totals,a.totals[0]]}
  ])await reject(change);
  for(let i=0;i<12;i++){
    const totals=structuredClone(a.totals);
    totals[0][i]++;
    await reject({totals});
  }
  for(const secret of [s.owner,s.keys.openai,s.keys.deepseek,'sk-fake000000000','SK_fixture-token',
    'Bearer offline_012345','api_key: fake','PASSWORD = hidden','SGS-OWNER-'+randomBytes(24).toString('hex'),
    'sgsv-'+randomBytes(16).toString('hex'),'密钥：其他内容','ｓｋ－fakexxxxx','s\u200bk-fakexxxxx']){
    await reject({question:'请检查 '+secret});
    await reject({history:[['前一问',secret]]});
  }
  assert.equal(s.calls.length,0);
  assert.equal(s.usage(),undefined);
});

test('extract completed output only, mask provider errors, enforce caps and never retry or switch providers',async t=>{
  const s=session(t),a=fixture();
  const cases=[
    ['openai',()=>Response.json({model:models.openai,status:'incomplete',output:[{type:'message',content:[{type:'output_text',text:'部分'}]}]})],
    ['openai',()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'缺模型'}]}]})],
    ['openai',()=>mock('错模型','gpt-6-luna')],['openai',()=>mock('错模型','gpt-6.2-sol-test')],
    ['deepseek',()=>Response.json({choices:[{finish_reason:'length',message:{content:'部分'}}]})],
    ['deepseek',()=>Response.json({choices:[{message:{reasoning_content:'PRIVATE_MARKER'}}]})],
    ['openai',()=>mock('  ')],['openai',()=>mock('长'.repeat(12001))],['deepseek',()=>deep(s.owner)],
    ['openai',()=>mock(s.keys.openai)],['openai',()=>mock(s.keys.deepseek)],['deepseek',()=>deep(s.keys.openai)],
    ['openai',()=>new Response('PRIVATE_MARKER')],['openai',()=>new Response('x'.repeat(524289))],
    ['deepseek',()=>new Response('{}',{headers:{'Content-Length':'524289'}})],
    ['openai',()=>new Response(new Uint8Array([255]))],
    ['openai',()=>new Response('PRIVATE_MARKER',{status:401})],
    ['deepseek',()=>new Response('PRIVATE_MARKER',{status:429}),429],
    ['deepseek',()=>Response.redirect('https://other.invalid/',302)],
    ['openai',()=>{throw Error('PRIVATE_MARKER');}]
  ];
  for(const [provider,respond,status=502] of cases){
    const before=s.calls.length;
    s.sql.exec('UPDATE sgs_advisor_usage SET minute_bucket=minute_bucket-1');
    s.respond(respond);
    await s.analyze(a,provider,status);
    assert.equal(s.calls.length,before+1);
    assert.equal(s.calls.at(-1).url,endpoints[provider]);
  }
  s.respond(()=>Response.json({model:models.openai,status:'completed',output:[{type:'message',content:[
    {type:'output_text',text:'一段'},{type:'output_text',text:'二段'}]}]}));
  assert.equal((await s.analyze(a)).text,'一段\n二段');
  assert.equal(s.usage().day_count,cases.length+1);
});

test('shared quota is atomic under concurrency and rolls over at midnight in Beijing',async t=>{
  const s=session(t),analysis=fixture();
  let clock=Date.parse('2026-12-27T23:40:01+08:00');
  t.mock.method(Date,'now',()=>clock);
  const wave=await Promise.all(Array.from({length:12},(_,index)=>worker.fetch(new Request(origin+'/api/ai/analyze',{
    method:'POST',headers:{'X-SGS-Invite':s.owner,'content-type':'application/json'},
    body:JSON.stringify({provider:index%2?'openai':'deepseek',analysis})
  }),s.env)));
  assert.equal(wave.filter(r=>r.status===200).length,4);
  assert.equal(wave.filter(r=>r.status===429).length,8);
  assert.equal(s.calls.length,4);
  for(let minute=0;minute<14;minute++){
    clock+=60000;
    for(let i=0;i<4;i++)await s.analyze(analysis);
  }
  clock+=60000;
  await s.analyze(analysis,'deepseek',429);
  assert.equal(s.calls.length,60);
  assert.equal(s.usage().day_count,60);
  clock=Date.parse('2026-12-28T00:00:00+08:00');
  await s.analyze(analysis,'deepseek');
  assert.equal(s.usage().day_count,1);
  assert.equal(s.usage().minute_count,1);
  assert.equal(s.sql.prepare('SELECT count(*) AS n FROM sgs_advisor_usage').get().n,1);
  assert.equal(s.sql.prepare('SELECT count(*) AS n FROM sgs_club').get().n,0);
});

test('unavailable usage table stops the request before sending anything',async t=>{
  const s=session(t);
  s.env.DB={prepare:()=>{throw Error('PRIVATE_MARKER');}};
  await s.analyze(fixture(),'openai',503);
  assert.equal(s.calls.length,0);
});

test('connection checks list models only, never expose the catalog, never send scores',async t=>{
  const s=session(t);
  s.respond(()=>Response.json({data:[{id:'ignore me'},{id:'deepseek-flash'}]}));
  for(const id of ['openai','deepseek']){
    const result=await s.call('ai/models',{provider:id});
    assert.deepEqual(result,{provider:id,model:models[id],available:id==='deepseek'});
    const {url,options}=s.calls.at(-1);
    assert.equal(url,id==='openai'?'https://api.openai.com/v1/models':'https://api.deepseek.com/models');
    assert.equal(options.method,'GET');assert.equal(options.body,undefined);
    assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer '+s.keys[id]);
  }
  await s.call('ai/models',{provider:'openai',prompt:'blocked'},400);
  await s.call('ai/models',{provider:'openai'},401,'invalid');
  assert.equal(s.calls.length,2);
  s.respond(()=>new Response('untrusted body',{status:401}));
  await s.call('ai/models',{provider:'deepseek'},502);
  assert.equal(s.usage(),undefined);
});
