'use strict';
// Credentials are write-only from JS. Only provider names, model IDs and source labels come back.
const providerName={deepseek:'DeepSeek',openai:'OpenAI'};
const serviceTitles={'gpt-6.2-sol':'GPT-6.2 Sol','gpt-6.3-astra':'GPT-6.3 Astra','gpt-6-luna':'GPT-6 Luna','deepseek-flash':'DeepSeek V4.1 Flash','deepseek-v4-pro':'DeepSeek V4 Pro'};
const providers={deepseek:['deepseek-flash','deepseek-v4-pro'],openai:['gpt-6.2-sol','gpt-6.3-astra','gpt-6-luna']};
const keySources={session:'本次打开可用',environment:'来自启动环境',keychain:'已存入 Mac 钥匙串',none:'未配置密钥',invalid:'环境密钥无效或与另一家重复，请重新填写'};
let aiConfig={provider:'openai',models:{deepseek:'deepseek-flash',openai:'gpt-6.2-sol'},sources:{deepseek:'none',openai:'none'},stored:[]};
const serviceKey=p=>['session','environment','keychain'].includes(aiConfig.sources[p]);
const modelsFor=p=>providers[p].map(id=>'<option '+(id===aiConfig.models[p]?'selected':'')+' value="'+id+'">'+serviceTitles[id]+'</option>').join('');
const serviceSelect=p=>'<div class="fields serviceFields"><label>服务商<select name="provider">'+Object.keys(providers).map(id=>'<option value="'+id+'" '+(id===p?'selected':'')+'>'+providerName[id]+'</option>').join('')+'</select></label>'+
  '<label>模型<select name="model">'+modelsFor(p)+'</select></label></div>';
function keyField(provider,setup=false){
  const configured=serviceKey(provider);
  return '<label class="tokenLine"><span>API Key <small data-secret-hint>'+keySources[aiConfig.sources[provider]]+'</small></span>'+
    '<input name="key" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" minlength="8" maxlength="512" placeholder="'+
    (configured?'已配置，留空沿用当前密钥':setup?'粘贴此服务商的密钥，或先只选模型':'仅本次请求使用')+'" '+(!setup&&!configured?'required':'')+'></label>';
}
async function readAIConfig(){
  if(!native||mobile)return false;
  try{
    const cfg=await api('native/ai-settings',{op:'status'});
    if(!cfg?.sources||!cfg?.models)return false;
    aiConfig=cfg;return true;
  }catch{return false;}
}
function providerButtons(p){
  return '<div class="providerCards">'+Object.keys(providers).map(id=>btn('chooseProvider','<span><b>'+providerName[id]+'</b><small>'+serviceTitles[aiConfig.models[id]]+'</small></span>'+
    '<i class="'+(serviceKey(id)?'ready':'')+'">'+(serviceKey(id)?icon('circle-check',16):icon('circle-dashed',16))+'</i>','providerCard '+(id===p?'chosen':''),{provider:id},'aria-pressed="'+(p===id)+'"')).join('')+'</div>';
}
function drawAPISettings(p){
  const available=serviceKey(p),deleteable=available&&aiConfig.sources[p]!=='environment';
  const fields=providerButtons(p)+'<input type="hidden" name="provider" value="'+p+'">'+
   '<label>默认模型<select name="model">'+modelsFor(p)+'</select><small class="endpoint">'+
     (p==='deepseek'?'api.deepseek.com/chat/completions':'api.openai.com/v1/responses')+' · <span id="modelID">'+aiConfig.models[p]+'</span></small></label>'+
   keyField(p,true)+'<label class="tick"><input type="checkbox" name="save" checked>将新密钥存到这台 Mac 的钥匙串</label>'+
   '<div class="providerActions">'+btn('checkAPI',icon('radio',16)+'验证连接','outline')+
    (deleteable?btn('clearAPI','移除密钥','warningText',{provider:p}):'')+'</div>'+
   '<div id="apiCheckStatus" class="connectionNote" role="status" hidden></div>'+
   '<p class="hint">两家密钥分开保存。切换服务商会清空未保存的输入。取消勾选后，新密钥只在本次打开期间使用。验证连接只读取模型列表，不发成绩。保存不会联网。</p>';
  show('API 设置',form('apiSettings',fields,'保存设置'),'aiDialog configDialog');
}
async function apiSettings(){
  if(isClub())return showClubServices();
  if(!native||mobile)return;
  const current=dialog.open?dialog.firstElementChild:null;
  if(!(await readAIConfig()))return explain('暂时读不到 Mac 的 API 设置。请重新打开新版应用。');
  if((dialog.open?dialog.firstElementChild:null)!==current)return;
  drawAPISettings(aiConfig.provider);
}
async function saveSettings(f,values){
  const {provider,model}=values,key=values.key.trim();
  values.key='';f.elements.key.value='';
  const button=$('[type=submit]',f);button.disabled=true;
  try{
    const cfg=await api('native/ai-settings',{op:'set',provider,model,key,save:!!values.save});
    aiConfig=cfg;
    if(f.isConnected&&dialog.open)dialog.close();
    toast(serviceTitles[model]+' 已选用。'+(cfg.configured?'密钥已配置。':'填入密钥后即可使用。'));
    if(tab==='review')render();
  }catch(err){explain(err.message)}finally{button.disabled=false}
}
async function checkConnection(el){
  const f=el.closest('form'),{provider,model,key}=f.elements;
  const target=$('#apiCheckStatus',f);
  if(!key.value.trim()&&!serviceKey(provider.value)){key.focus();return explain('请先填写所选服务商的 API Key。')}
  if(!f.reportValidity()||el.disabled)return;
  el.disabled=true;
  const selected=model.value;
  target.hidden=false;target.className='connectionNote';
  target.textContent='正在读取 '+providerName[provider.value]+' 的可用模型…';
  try{
    const reply=await api('native/ai-check',{provider:provider.value,model:selected,key:key.value.trim()});
    if(!f.isConnected||!dialog.open)return;
    target.textContent=reply.available?'已连接，模型列表中有 '+serviceTitles[selected]+'。':'已连接，但列表里没有 '+serviceTitles[selected]+'。请核对模型权限。';
    target.classList.toggle('ok',reply.available);
  }catch(err){target.textContent=err.message;target.classList.add('error')}
  finally{el.disabled=false}
}
function changeService(f,p){
  if(isClub()){if(f.dataset.form==='analysis'){renderOutbound(f);$('[type=submit]',f).textContent='发送给 '+providerName[p]+' 并分析'}return}
  f.elements.key.value='';
  f.elements.model.innerHTML=modelsFor(p);
  f.elements.key.required=!serviceKey(p);
  f.elements.key.placeholder=serviceKey(p)?'留空沿用已配置的密钥':'仅本次请求使用';
  $('[data-secret-hint]',f).textContent=keySources[aiConfig.sources[p]];
  $('[type=submit]',f).textContent='发送给 '+providerName[p]+(f.dataset.form==='analysis'?' 并分析':' 并生成');
  if(f.dataset.form==='analysis')renderOutbound(f);
}
dialog.addEventListener('change',e=>{
  const x=e.target,f=x.form;
  if(x.name==='provider'&&f)changeService(f,x.value);
  if(f?.dataset.form==='apiSettings'&&x.name==='model')$('#modelID').textContent=x.value;
  if(f?.dataset.form==='analysis'&&['focusA','focusB'].includes(x.name))renderOutbound(f);
  if(f?.dataset.form==='pairing'&&x.name==='attend')previewPairs(f);
  if(f?.dataset.form==='pairing'&&x.name==='day'&&x.validity.valid)pairingForm(x.value);
});
dialog.addEventListener('input',e=>{
  const x=e.target,f=x.form;
  if(f?.dataset.form==='analysis'&&x.name==='question')renderOutbound(f);
  if(f?.dataset.form==='apiSettings'){
    const target=$('#apiCheckStatus',f);if(target)target.hidden=true;
  }
});

const questions={
 overview:['赛季观察','chart-line','哪些队正在追近榜首，哪些成绩值得下一次活动复盘？'],
 duel:['交手对比','users-round','两队交手差距有多大？和各自平时表现比如何？'],
 team:['队伍诊断','target','这支队的优势来自头游次数，还是搭档名次？下一次值得记录什么？'],
 pivots:['排名转折','history','找出改变榜单的关键小局，说明是谁在第几局反超。'],
 equity:['出勤与公平','calculator','对照局数、出勤和局均净胜分。总分差里有多少来自多打的局数？'],
 whatif:['规则试算','shuffle','按头游 4、5、6 分重排，哪些队会换位？用公式解释原因。'],
 pairing:['解读配桌','table-2','逐组检查是否重复交手，比较局均表现，解释轮空原因。'],
 question:['自由提问','sparkle','']
};
let currentAnalysis=null,previousAnalysis=null,drawSuggestion=null;
function clearAdvisor(){currentAnalysis=null;previousAnalysis=null;drawSuggestion=null}
function advisorPanel(hasGames){
  const showAnswer=previousAnalysis&&previousAnalysis.tid===T.id;
  const isCurrent=showAnswer&&previousAnalysis.rev===state.rev&&previousAnalysis.scope===reportScope&&
   (reportScope==='term'||previousAnalysis.day===day);
  const choices=[['overview',reportScope==='day'?'当日观察':'赛季观察'],['duel','交手对比'],['team','队伍诊断'],['pivots','排名转折'],['equity','出勤与公平']];
  return '<section class="advisorPanel surface">'+
    '<div class="advisorTop"><div><h2>'+icon('sparkle',19)+'联赛助手</h2><p>'+(hasGames?'先看本机核算的依据，再决定是否发送给 AI。':'添加两队就能预排对阵。保存第一局后可以比较两队和试算规则。')+'</p></div>'+
    (aiEnabled()?'<div class="advisorActions">'+btn('apiSettings',icon('settings-2',15)+(isClub()?'AI 服务':'API 设置'),'outline')+
      (hasGames?btn('analyze',icon('send',16)+(aiBusy?'正在分析…':'问 AI'),'gold',{kind:'question'},aiBusy?'disabled':''):'')+'</div>':'')+'</div>'+
    '<div class="advisorTools">'+
    (hasGames&&aiEnabled()?choices.map(([kind,label])=>btn('analyze',icon(questions[kind][1],16)+label,'analysisChip',{kind},aiBusy?'disabled':'')).join(''):'')+
    (hasGames?btn('whatIf',icon('shuffle',16)+'规则试算','analysisChip'):'')+
    (nonRetired().length>=2?btn('rehearse',icon('spade',16)+'四局推演','analysisChip'):'')+
    btn('pairing',icon('table-2',16)+'按到场配桌','analysisChip')+'</div>'+
    (showAnswer?'<div class="advisorAnswer"><div class="answerHeading"><b>'+esc(previousAnalysis.title)+'</b><small>'+esc(previousAnalysis.service)+' · '+esc(previousAnalysis.range)+(isCurrent?'':' · 历史回答，统计已变化')+'</small></div>'+
      '<p>'+esc(previousAnalysis.answer)+'</p><div class="answerActions">'+btn('copyAnalysis',icon('copy',15)+'复制回答','textBtn')+
      (isCurrent?btn('analyze','继续追问'+icon('arrow-right',15),'textBtn',{kind:'question',follow:1},aiBusy?'disabled':''):'')+
      btn('forgetAnalysis','清除回答','textBtn')+'</div></div>':'')+'</section>';
}
const selectFacts=()=>LeagueFacts.analyze(T,reportScope==='day'?day:'');
const codeName=no=>'T'+pad(no);
const localName=(data,no)=>byId[data.ids[no-1]]?.name||codeName(no);
const focusOptions=(data,current)=>data.totals.map(r=>'<option value="'+r[0]+'" '+(r[0]===current?'selected':'')+'>'+codeName(r[0])+' · '+esc(localName(data,r[0]))+'</option>').join('');
function simulation(facts){
  const trials=[4,5,6].map(first=>{
    const pts=facts.totals.map(x=>x[2]+(first-T.first)*x[7]);
    return pts.map(p=>({p,r:1+pts.filter(z=>z>p).length}));
  });
  return '<div class="simSheet"><div><b>固定队</b>'+[4,5,6].map(n=>'<span class="'+(n===T.first?'official':'')+'">头游 '+n+' 分</span>').join('')+'</div>'+
    facts.totals.map((r,i)=>'<div><b>'+esc(localName(facts,r[0]))+'</b>'+trials.map((rows,k)=>'<span class="'+(4+k===T.first?'official':'')+'"><strong>'+rows[i].p+'</strong> <small>第 '+rows[i].r+'</small></span>').join('')+'</div>').join('')+'</div>';
}
function whatIf(){
  const data=selectFacts();
  if(!data.games)return explain('所选日期还没有有效小局。');
  show('规则试算','<p class="helpText">同一组 '+data.games+' 局，改变头游的分值，其余名次仍为 3、2、1 分。高亮列为实际规则。</p>'+
    simulation(data)+'<p class="hint">新总分 = 原总分 +（新头游分 − 原头游分）× 头游次数。模拟不写入积分册。</p>'+
    '<div class="formBtns">'+btn('cancel','完成','outline')+(aiEnabled()?btn('analyze',icon('sparkle',16)+'用 AI 解读','dark',{kind:'whatif'},aiBusy?'disabled':''):'')+'</div>','simDialog');
}

function anonymize(question,facts){
  // NFKC, the same whitespace convention as roster validation, plus common class suffixes.
  const normalize=s=>s.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu,'');
  const names=new Map();
  let max=0;
  function add(name,id){
    const word=name.toLowerCase().replace(/\s+/gu,'');
    if(!word)return;
    names.set(word,names.has(word)&&names.get(word)!==id?'[同名队员]':id);
    max=Math.max(max,word.length);
  }
  T.teams.forEach((t,i)=>{
    const id=codeName(i+1);
    for(const k of [t.name,t.p1,t.p2]){
      const token=normalize(k);
      add(token,id);
      add(token.replace(/\s*(?:\([^()]+\)|【[^】]+】|\[[^\]]+\])\s*$/u,''),id);
    }
  });
  for(const member of [...(T.members||[]),...(T.unified?.players||[])]){
    const token=normalize(member.name);
    for(const part of [token,token.replace(/\s*(?:\([^()]+\)|【[^】]+】|\[[^\]]+\])\s*$/u,'')]){
      if(!names.has(part.toLowerCase().replace(/\s+/gu,'')))add(part,'[社团成员]');
    }
  }
  const chars=Array.from(normalize(question).trim());
  let result='';
  for(let i=0;i<chars.length;){
    if(/\s/u.test(chars[i])){result+=chars[i++];continue;}
    let word='',next=i,value='';
    for(let j=i;j<chars.length && word.length<max;j++){
      if(/\s/u.test(chars[j]))continue;
      word+=chars[j].toLowerCase();
      if(!names.has(word))continue;
      // Single-letter team names should not change "AI", "API" or a team code like T01.
      if(/^[a-z0-9]$/i.test(word)&&(/[a-z0-9]/i.test(chars[i-1]||'')||/[a-z0-9]/i.test(chars[j+1]||'')))continue;
      value=names.get(word);next=j+1;
    }
    if(next>i){result+=value;i=next;}else result+=chars[i++];
  }
  return result;
}
const secretIn=s=>/sk[-_][a-z0-9_-]{8,}|bearer\s+[a-z0-9._-]{8,}|(?:api[_ ]?key|password)\s*[=:]/i.test(s);
function analysisData(f){
  const a=currentAnalysis,data=a.facts,kind=a.kind;
  const focus=['focusA','focusB'].map(k=>Number(f.elements[k]?.value)).filter(Boolean);
  const entered=f.elements.question.value.trim();
  const draft=entered===a.template?entered:anonymize(entered,data);
  const question=[a.scenario,draft].filter(Boolean).join(' ');
  const history=a.follow&&a.previous?.provider===f.elements.provider.value?a.previous.history:[];
  const meetings=['duel','team'].includes(kind)?data.meetings.filter(r=>focus.every(id=>r[0]===id||r[1]===id)):
    ['whatif','pivots'].includes(kind)?[]:data.meetings.slice(-240);
  const chronology=['whatif','pairing','pivots'].includes(kind)?[]:
      data.chronology.filter(r=>!focus.length||focus.includes(r[1])).slice(-140);
  return {kind,scope:a.scope,first:T.first,size:data.ids.length,games:data.games,totals:data.totals,
    meetings:meetings.slice(-240),chronology,swings:['question','overview','pivots'].includes(kind)?data.swings:[],
    pairs:a.draw?a.draw.pairs.map(pair=>pair.map(id=>data.ids.indexOf(id)+1)):[],
    bye:a.draw?data.ids.indexOf(a.draw.bye)+1:0,focus,question,history};
}
function dataHint(payload,data){
  const label=no=>esc(localName(data,no));
  if(payload.kind==='duel'){
    const [n,o]=payload.focus;
    if(n===o)return '请选择不同的两支队伍。';
    const r=payload.meetings[0];if(!r)return '选中范围内，两队尚无直接交手。';
    return '交手 '+r[2]+' 局 · '+label(r[0])+' '+r[6]+' ∶ '+r[7]+' '+label(r[1])+' · 前者 '+r[3]+' 胜 '+r[4]+' 平 '+r[5]+' 负';
  }
  if(payload.kind==='team'){
    const r=payload.totals.find(v=>v[0]===payload.focus[0]);if(!r)return '';
    return label(r[0])+' · '+r[3]+' 局 · '+r[7]+' 次头游 · 搭档二游 '+r[9]+' 次，三游 '+r[10]+' 次，末游 '+r[11]+' 次';
  }
  if(payload.kind==='pivots')return '本机按活动日和录入顺序重放，列出最近 '+payload.swings.length+' 局名次变化。补录时间可能晚于实际比赛。';
  if(payload.kind==='pairing')return '本机候选 '+payload.pairs.length+' 桌'+(payload.bye?'，轮空队为 '+label(payload.bye):'')+'。分析不会开桌。';
  if(payload.kind==='whatif')return '试算只改变头游得分，名次变化由本机按原始头游次数计算。';
  const list=data.totals.map(x=>x[3]);
  return data.games+' 局 · '+data.totals.length+' 队 · 每队出场 '+Math.min(...list)+' 至 '+Math.max(...list)+' 局';
}
function renderOutbound(f){
  if(!currentAnalysis||!f?.isConnected)return;
  const p=analysisData(f),hasSecret=secretIn(f.elements.question.value)||secretIn(p.question);
  const badPair=p.kind==='duel'&&p.focus[0]===p.focus[1];
  const prior=$('[data-history]',f);
  if(prior)prior.hidden=!p.history.length;
  $('[data-source]',f).innerHTML=dataHint(p,currentAnalysis.facts);
  $('[data-sent]',f).textContent=hasSecret?'检测到疑似密钥，请从提问里删除。':p.question||'填写问题后可预览发送内容。';
  if(!hasSecret&&Array.from(p.question).length>600)$('[data-sent]',f).textContent='替换后超过 600 字，请缩短问题。';
  $('[data-payload]',f).textContent=hasSecret?'本次不会发送。':JSON.stringify(p,null,2);
  $('[type=submit]',f).disabled=badPair||hasSecret||!p.question||Array.from(p.question).length>600||aiBusy;
}
async function analyze(kind,follow=false,focusID=null,scenario=''){
  if(!aiEnabled()||mobile||aiBusy||!questions[kind])return;
  if(isClub()&&!clubAI?.provider){
    const epoch=cloudEpoch;
    await loadClubAdvisor();
    if(epoch!==cloudEpoch||!cloudAdmin())return;
    if(!clubAI?.provider)return showClubServices();
  }
  const draw=kind==='pairing'?drawSuggestion:null;
  const facts=draw||focusID?LeagueFacts.analyze(T):selectFacts();
  if(!facts.games&&!draw)return explain('当前范围内还没有有效对局。');
  if(facts.totals.length>200)return explain('当前分析最多覆盖 200 支有成绩的队，请选单日范围。');
  const scope=draw||focusID?'term':reportScope;
  const previous=follow?previousAnalysis:null;
  const provider=isClub()?(clubAI.available[previous?.provider]?previous.provider:clubAI.provider):(previous?.provider||aiConfig.provider);
  const title=follow?'继续追问':kind==='overview'&&scope==='day'?'当日观察':questions[kind][0];
  const a=facts.ids.indexOf(focusID)+1||facts.totals[0]?.[0];
  const pair=facts.meetings.find(r=>r.slice(0,2).includes(a));
  const b=pair?.slice(0,2).find(x=>x!==a)||facts.totals.find(r=>r[0]!==a)?.[0];
  const question=scenario?'请解释这个分差范围、能否追平，以及对榜单的影响。不要假定每种结果等可能。':questions[kind][2];
  const selectors=kind==='duel'||kind==='team'?'<div class="'+(kind==='duel'?'fields':'')+'">'+
    '<label>队伍<select name="focusA">'+focusOptions(facts,a)+'</select></label>'+
    (kind==='duel'?'<label>对手<select name="focusB">'+focusOptions(facts,b)+'</select></label>':'')+'</div>':'';
  currentAnalysis={tid:T.id,rev:state.rev,scope,day,title,kind,facts,draw,previous,follow,scenario,template:question};
  const text=selectors+'<div class="insightEvidence" data-source></div>'+
    (scenario?'<p class="hint">这次提问会附上四局推演的假设和数值，见下方发送预览。</p>':'')+
    '<label>你的问题<textarea name="question" rows="2" required maxlength="600" placeholder="例如，哪两队总分相近，但出场局数差距最大？" '+(question?'':'autofocus')+'>'+esc(question)+'</textarea></label>'+
    '<div class="anonymized"><small>发送前核对 · 已把识别到的队名和姓名替换成队号</small><p data-sent></p></div>'+
    (isClub()?clubAIFields(provider):serviceSelect(provider)+keyField(provider))+
    '<details class="payload"><summary>预览实际发送的提问和数据</summary><small>总表依次为队号、名次、积分、局数、胜、平、负、头游、出勤天数、头游配二游、三游和末游次数。日期用活动日序号替换。</small><pre data-payload></pre></details>'+
    '<p class="hint" data-history hidden>将附上当前范围内最近两次问答的节选。同一会话切换服务商后不附带历史。</p>'+
    '<p class="hint">请检查是否还含昵称、班级等个人信息，自动替换可能有遗漏。点击发送可能产生 API 费用。回答仅用于讨论，不会修改联赛数据。</p>';
  show(title,form('analysis',text,'发送给 '+providerName[provider]+' 并分析'),'aiDialog conversation');
  renderOutbound($('form[data-form=analysis]',dialog));
}
async function submitAnalysis(f,v){
  const a=currentAnalysis;
  if(aiBusy||!a||!aiEnabled()||mobile)return;
  if(a.tid!==T.id||a.rev!==state.rev||a.scope==='day'&&a.day!==day)return explain('数据已更新，请重新打开分析以使用最新成绩。');
  const payload=analysisData(f);
  if(!payload.question||Array.from(payload.question).length>600||secretIn(f.elements.question.value)||secretIn(payload.question)||payload.kind==='duel'&&payload.focus[0]===payload.focus[1])return explain('请检查问题和所选队伍。');
  const provider=v.provider,model=isClub()?clubAI?.models?.[provider]:v.model,key=isClub()?'':v.key.trim();
  if(isClub()&&!clubAI?.available?.[provider])return explain('请先在 AI 服务里检查可用的模型。');
  v.key='';if(f.elements.key)f.elements.key.value='';const epoch=cloudEpoch;
  aiBusy=true;
  dialog.close();
  if(a.kind!=='pairing'){reportScope=a.scope;go('review');}else render();
  try{
    const reply=isClub()?await onlineRequest('ai/analyze',{provider,analysis:payload}):await api('native/ai',{provider,model,key,analysis:payload});
    if(epoch!==cloudEpoch||!T)return;
    if(a.tid!==T.id||a.rev!==state.rev)return toast('分析期间比分已变化，已忽略过期回答。');
    const raw=String(reply.text||'').trim();
    if(!raw||secretIn(raw))throw Object.assign(new Error('回答格式异常，请检查服务商。'),{status:502});
    const answer=raw.replace(/T(\d{2,5})(?!\d)/g,(tag,id)=>localName(a.facts,Number(id))||tag);
    const history=[...payload.history,[payload.question,Array.from(anonymize(raw.replace(/\r\n?|\t/g,' '),a.facts)).slice(0,1100).join('')]].slice(-2);
    previousAnalysis={provider,tid:T.id,rev:state.rev,scope:a.scope,day:a.day,range:a.scope==='day'?a.day:'全学期',
      service:serviceTitles[model],answer,title:a.title,history};
    if(a.kind==='pairing'&&drawSuggestion===a.draw&&!dialog.open){
      showDrawPreview(a.draw,answer);
    }else if(tab==='review')toast('分析已完成，可继续追问。');
    else toast('分析已完成，请在「联赛复盘」查看。');
  }catch(err){
    if(epoch!==cloudEpoch||!T)return;
    toast(err.status?err.message:'未能完成分析，请检查网络和 API 设置。',true);
    if(a.kind==='pairing'&&a.tid===T.id&&a.rev===state.rev&&!dialog.open)showDrawPreview(a.draw,'',err.message);
  }finally{aiBusy=false;render()}
}
function stillPresent(attending,date){
  const busy=new Set(T.desks.filter(m=>m.day===date&&!m.closed).flatMap(m=>[m.a,m.b]));
  return attending.every(t=>t&&!t.retired&&!busy.has(t.id)&&byId[t.id]&&['name','p1','p2','retired'].every(k=>t[k]===byId[t.id][k]));
}
function pairingForm(date=day,selected=null,notice=''){
  const used=new Set(T.desks.filter(d=>d.day===date&&!d.closed).flatMap(d=>[d.a,d.b]));
  const present=nonRetired().filter(t=>!used.has(t.id));
  const boxes='<div class="presence">'+present.map(t=>'<label class="tick"><input type="checkbox" value="'+t.id+'" name="attend" '+(!selected||selected.includes(t.id)?'checked':'')+'><span><b>'+esc(t.name)+'</b><small>'+roster(t)+'</small></span></label>').join('')+'</div>';
  show('按到场配桌',form('pairing',field('day','活动日期',date,'','type="date" required min="2000-01-01" max="9999-12-31"')+
    (notice?'<p class="insightEvidence" role="alert">'+esc(notice)+'</p>':'')+
    '<p class="hint">勾选到场的固定队。当天已有 '+used.size+' 支队伍在记分，自动排除。配桌优先避免重复对手，再比较局均积分。单循环赛程保持不变。</p>'+
    (present.length?boxes:'<p class="hint">这一天还没有空闲队伍，可调整日期或先收桌。</p>')+
    '<div class="insightEvidence" id="drawCount"></div>','预览对阵',{tid:T.id}),'drawDialog');
  const formEl=$('form[data-form=pairing]',dialog);
  formEl.original=new Map(present.map(t=>[t.id,t]));previewPairs(formEl);
}
function previewPairs(f){
  if(!f)return;
  const n=$$('input[name=attend]:checked',f).length;
  $('#drawCount').textContent=n+' 支到场 · '+Math.floor(n/2)+' 桌'+(n%2?' · 1 队轮空':'');
  $('[type=submit]',f).disabled=n<2||n>200;
}
function proposePairs(f){
  if(f.dataset.tid!==T.id)return explain('已切换学期，请重新选择到场队伍。');
  const ids=new FormData(f).getAll('attend');
  if(ids.length<2||ids.length>200)return explain('请选择 2 到 200 支队伍。');
  const date=f.elements.day.value,attending=ids.map(id=>f.original.get(id));
  if(!stillPresent(attending,date))return pairingForm(date,ids,'到场队伍的资料或占桌情况有变化。已保留仍可用的选择，请重新核对。');
  const suggestion=LeagueFacts.pair(T,ids);
  drawSuggestion={...suggestion,rev:state.rev,tid:T.id,date,ids,attending};
  showDrawPreview(drawSuggestion);
}
function showDrawPreview(draw,analysis='',warning=''){
  if(!draw)return;
  const facts=LeagueFacts.analyze(T);
  const list=draw.pairs.map(([a,b],i)=>{
    const p=facts.ids.indexOf(a)+1,q=facts.ids.indexOf(b)+1;
    const previous=facts.meetings.find(r=>r[0]===Math.min(p,q)&&r[1]===Math.max(p,q));
    return '<div class="pairLine"><b>'+teamName(a)+'</b><span>VS</span><b>'+teamName(b)+'</b><small>'+(previous?'已交手 '+previous[2]+' 局':'首次交手')+'</small></div>';
  }).join('');
  show('确认对阵','<p class="helpText">'+esc(draw.date)+' · '+draw.ids.length+' 队到场 · '+draw.pairs.length+' 桌</p>'+
    '<div class="suggestions">'+list+'</div>'+
    (draw.bye?'<div class="insightEvidence">本次建议「'+teamName(draw.bye)+'」轮空。优先让已赛场次较少的队参赛。</div>':'')+
    (analysis?'<p class="analysisNote">'+esc(analysis)+'</p>':warning?'<p class="hint">'+esc(warning)+'</p>':'')+
    '<p class="hint">仅为本次到场安排，按顺序分配空桌号。确认后才会开桌，历史成绩全部保留。</p>'+
    '<div class="formBtns">'+btn('editPresent','调整到场名单','outline')+(aiEnabled()?btn('analyze',icon('sparkle',15)+'AI 解读','outline',{kind:'pairing'},aiBusy&&!analysis?'disabled':''):'')+
    btn('applyPairs','确认开 '+draw.pairs.length+' 桌','dark')+'</div>','drawDialog');
}
function advisorAction(action,d,el){
  if(mobile)return false;
  switch(action){
    case 'apiSettings':void apiSettings();break;
    case 'chooseProvider':if(d.provider!==el.closest('form').elements.provider.value)drawAPISettings(d.provider);break;
    case 'checkAPI':void checkConnection(el);break;
    case 'clearAPI':confirmBox('移除 '+providerName[d.provider]+' 密钥','会清除本次打开时填写的密钥和这台 Mac 上 SGS 为该服务保存的钥匙串项目。服务商账户不受影响。','clearAPINow','确认移除',{provider:d.provider},true);break;
    case 'clearAPINow':void api('native/ai-settings',{op:'clear',provider:d.provider}).then(cfg=>{aiConfig=cfg;drawAPISettings(d.provider)}).catch(e=>explain(e.message));break;
    case 'whatIf':whatIf();break;
    case 'analyze':analyze(d.kind,!!d.follow,d.id);break;
    case 'copyAnalysis':if(previousAnalysis)void copyToBoard(previousAnalysis.answer).then(()=>toast('回答已复制。')).catch(()=>explain('请手动选择回答文字。'));break;
    case 'forgetAnalysis':previousAnalysis=null;currentAnalysis=null;render();break;
    case 'pairing':pairingForm();break;
    case 'editPresent':{
      const draw=drawSuggestion;if(draw)pairingForm(draw.date,draw.ids);break;
    }
    case 'applyPairs':{
      const draw=drawSuggestion;
      if(!draw||draw.tid!==T.id){explain('已切换学期，请重新核对到场名单。');break}
      if(!stillPresent(draw.attending,draw.date)){
        pairingForm(draw.date,draw.ids,'到场队伍的资料或占桌情况有变化。已保留仍可用的选择，请重新核对。');break;
      }
      void write({op:'quickPair',day:draw.date,pairs:draw.pairs,rev:draw.rev,attending:draw.attending},'本次配桌已完成。',()=>{
        selected=T.desks.at(-draw.pairs.length).id;day=draw.date;tab='home';drawSuggestion=null;window.scrollTo(0,0);
      },message=>pairingForm(draw.date,draw.ids,message));break;
    }
    default:return false;
  }
  return true;
}
function submitAdvisor(mode,f,v){
  if(mode==='apiSettings')void saveSettings(f,v);
  else if(mode==='analysis')void submitAnalysis(f,v);
  else if(mode==='pairing')proposePairs(f);
  else return false;
  return true;
}
