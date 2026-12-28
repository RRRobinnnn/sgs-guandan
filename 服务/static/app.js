'use strict';
const root = document.getElementById('root');
const dialog = document.getElementById('modal');
const $ = (q, el=document) => el.querySelector(q);
const $$ = (q, el=document) => Array.from(el.querySelectorAll(q));
const esc = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
ICONS['minus-circle']='<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>';
const icon = (name,size=18) => '<svg class="ico" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(ICONS[name]||'')+'</svg>';
const attr = data => Object.entries(data).map(([k,v])=>' data-'+k+'="'+esc(v)+'"').join('');
const btn = (action, inside, cls='', data={}, more='') => '<button type="button" class="btn '+cls+'" data-action="'+action+'"'+attr(data)+' '+more+'>'+inside+'</button>';
const a11y = label => 'aria-label="'+esc(label)+'" title="'+esc(label)+'"';
const tool = (action,ico,label,data={},cls='')=>btn(action,icon(ico),'tool '+cls,data,a11y(label));
const empty = (ico,title,caption,cta='')=>'<div class="blank"><span class="emptyIcon">'+icon(ico,27)+'</span><h3>'+esc(title)+'</h3><p>'+esc(caption)+'</p>'+cta+'</div>';
const pad = n=>String(n).padStart(2,'0');
const partner = {2:'二游',3:'三游',4:'末游'};
const uid = ()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
const week = day=>'星期'+'日一二三四五六'[new Date(day+'T12:00:00Z').getUTCDay()];
const shift = (day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const fmt = n=>n.toFixed(2);
const signed = n=>(n>0?'+':'')+fmt(n);
const seat = s=>s==='A'?'a':'b';
const active = m=>m.games.filter(g=>!g.void);
let state, T, day, tab='home', scope='term', order='points', sideScope='term', byId={};
let who={}, more={}, timer, loading=false, busy=false, connected=true, bump=0, previousFocus=null, currentInvite=null;
let historyFilter={day:'',a:'',b:'',show:'valid',take:60}, mobilePending=[], syncing=false, conflict='', sessionError='';
let availableStorage=true,confirmedDay='';
const phoneClockDay=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const dayCheck=m=>[m.id,m.day,state.today,phoneClockDay()].join('/');
const needsDayCheck=m=>mobile&&(m.day!==state.today||m.day!==phoneClockDay())&&confirmedDay!==dayCheck(m);
const native = !!window.SGSDevice && !!window.webkit?.messageHandlers?.sgs;
document.body.classList.toggle('native',native);
const params = new URLSearchParams(location.hash.slice(1));
const servedLeague=!!document.querySelector('meta[name="sgs-league"]');
let credential=servedLeague?'':params.get('table') ? 'table='+params.get('table') : params.get('admin')?'admin='+params.get('admin'):'';
try{
  if (credential) {
    sessionStorage.setItem('sgs-login',credential);
    history.replaceState(null,'',location.pathname);
  }else if(!servedLeague)credential=sessionStorage.getItem('sgs-login')||'';
}catch {availableStorage=false;}
const mobile=native?window.SGSDevice==='phone':credential.startsWith('table=');
const canLocalArchive=()=>!mobile&&!servedLeague&&!isClub()&&(native||state?.localArchive===1);
const token=credential.split('=')[1]||'';
const pendingKey='sgs-last-'+(window.SGSPhoneID||token.slice(-12));
if(mobile){
  document.body.classList.add('phone');
  try{const saved=JSON.parse(sessionStorage.getItem(pendingKey)||'[]'); if(Array.isArray(saved)) mobilePending=saved;}catch{availableStorage=false;}
}
window.addEventListener('hashchange',()=>{
  if(servedLeague){
    if(/^#join=/.test(location.hash))switchInvite();
    else if(location.hash)history.replaceState(null,'',location.pathname);
    return;
  }
  if(!/^#(table|admin)=/.test(location.hash))return;
  if(mobilePending.length || SGSLeague.hasReceipt() || busy || syncing){
    history.replaceState(null,'',location.pathname);
    show('暂未换桌','<p class="confirmText">当前页还有未确认的操作。请保留待交结果，核对完成后重新扫码。</p>'+btn('cancel','留在当前桌','dark wide'));
    return;
  }
  location.reload();
});
window.addEventListener('beforeunload',event=>{
  if(mobilePending.length||SGSLeague.hasReceipt()||isClub()&&(busy||cloudUnsent)&&!safeStorage(clubPending)){event.preventDefault();event.returnValue=true;}
});
const points = (r,f=T.first)=>{
  const mate=5-Number(r[1]), pair=[f+mate,6-mate];
  return r[0]==='A'?pair:pair.reverse();
};
const scoreLine = (r,f=T.first)=>points(r,f).join(' ∶ ');
const total = m=>active(m).reduce(([x,y],g)=>{const [a,b]=points(g.result);return [x+a,y+b]},[0,0]);
const roster = t=>esc(t.p1)+' <span class="sep">/</span> '+esc(t.p2);
const teamName = id=>esc(byId[id]?.name||'—');
const getDesk = id=>T.desks.find(m=>m.id===id);
const gameFor = (m,id)=>m.games.find(g=>g.id===id);
const stamp = m=>({id:m.id,v:m.version});
const sign = side=>'<span class="seat '+seat(side)+'">'+side+'</span>';
const scoreText = (a,b)=>'<span class="pair"><b class="aText">'+a+'</b><span>∶</span><b class="bText">'+b+'</b></span>';
function allGames(ds=T.desks){
  return ds.flatMap(m=>m.games.map((g,i)=>({m,g,i:i+1}))).sort((a,b)=>
    b.m.day.localeCompare(a.m.day)||Number(!!b.g.pending)-Number(!!a.g.pending)||b.g.time.localeCompare(a.g.time)||b.i-a.i||a.m.number-b.m.number);
}
function stats(ds){
  const items=T.teams.map(team=>({team,points:0,n:0,wins:0,losses:0,draws:0,days:new Set(),firsts:0,margin:0}));
  const index=Object.fromEntries(items.map(s=>[s.team.id,s]));
  for (const m of ds) for(const g of active(m)){
    const pair=points(g.result);
    for(const [side,j] of [['a',0],['b',1]]){
      const s=index[m[side]], p=pair[j], q=pair[1-j];
      s.points+=p; s.n++; s.days.add(m.day); s.margin+=p-q;
      s[p>q?'wins':p<q?'losses':'draws']++;
      if(seat(g.result[0])===side)s.firsts++;
    }
  }
  return items.filter(s=>s.n).map(s=>({...s,days:s.days.size}));
}
function rank(rows,metric='points'){
  const cmp=(a,b)=>metric==='points'?b.points-a.points:b.margin*a.n-a.margin*b.n;
  const out=[...rows].sort(cmp);
  out.forEach((s,i)=>s.rank=i && cmp(s,out[i-1])===0?out[i-1].rank:i+1);
  return out;
}
function checkTotals(ds,rows=stats(ds)){
  const n=ds.reduce((v,m)=>v+active(m).length,0), sum=rows.reduce((v,s)=>v+s.points,0), unit=T.first+6;
  const valid = n*unit===sum && rows.reduce((v,s)=>v+s.margin,0)===0 && rows.reduce((v,s)=>v+s.n,0)===2*n;
  return {n,sum,unit,valid};
}
function toast(message,bad=false){
  const target=$('#notice');
  if(projecting&&!bad)return;
  if(lastUndo&&bad)clearUndo();
  clearTimeout(timer); target.hidden=false; target.className=bad?'bad':'';
  target.textContent=message;
  timer=setTimeout(()=>target.hidden=true,bad?5400:2600);
}
function explain(message){
  if(dialog.open && $('.dialogError',dialog)){
    const e=$('.dialogError',dialog);e.textContent=message;e.hidden=false;e.scrollIntoView({block:'nearest'});
  } else toast(message,true);
}
function persistQueue(){
  try{sessionStorage.setItem(pendingKey,JSON.stringify(mobilePending));} catch {availableStorage=false;}
}
async function api(path,body,raw=false){
  if(isClub()&&!path.startsWith('native/'))return onlineRequest(path,body);
  if(clubWeb||(!localActive&&!path.startsWith('native/')))throw clubError('请先连接社团。',401);
  if(native){
    const answer=await window.webkit.messageHandlers.sgs.postMessage({path,body:body??null});
    if(!answer?.ok)throw Object.assign(new Error(answer?.error||'本机服务暂时无法使用。'),{status:answer?.status||503});
    return answer.data;
  }
  const abort=new AbortController(), timeout=setTimeout(()=>abort.abort(),path.startsWith('archive/')?60000:6400);
  const options={headers:{'X-SGS-Token':token},cache:'no-store',signal:abort.signal};
  if(body){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
  try{
    const answer=await fetch('/api/'+path,options);
    if(answer.ok && raw)return await answer.blob();
    const data=await answer.json();
    if(!answer.ok)throw Object.assign(new Error(data.error||'读取失败，请重试。'),{status:answer.status});
    return data;
  } catch(e){
    if(e.status)throw e;
    throw new Error('暂时连不到积分板。请确认 Mac 上的 SGS 仍在运行，网络恢复后重试。');
  } finally{clearTimeout(timeout);}
}
function accept(data){
  connected=true;sessionError='';
  if(mobile && state && data.today && state.today!==data.today){
    confirmedDay='';who={};more={};
  }
  if(!mobile && state && data.today && state.today!==data.today && day===state.today){
    day=data.today;who={};more={};
    toast('已经跨日，牌桌日期已切到 '+day+'。');
  }
  if(data.unchanged){
    if(!mobile){state.lan=data.lan;state.activity=data.activity||{}}
    state.today=data.today||state.today;
    return;
  }
  const changed=T?.id!==data.term.id;
  if(changed&&T&&isClub()&&!busy){
    const wasOpen=dialog.open;
    if(wasOpen){dialog.close();dialog.replaceChildren()}
    if(copySession&&!copySession.request)copySession=null;
    if(inCinema())stopCinema(false);
    toast('社团已切换到「'+data.term.name+'」'+(wasOpen?'，旧学期表单已关闭，请重新核对。':'。'));
  }
  state=data;T=data.term;byId=Object.fromEntries(T.teams.map(t=>[t.id,t]));
  SGSLeague.syncClock(data.serverTime);
  if(changed){
    resetLeagueView();
    const recent=T.desks.map(m=>m.day).sort().at(-1);
    day=mobile?(T.unified?.matches[0]||T.desks[0]).day:(T.demo && !T.desks.some(m=>m.day===data.today) && recent ? recent : data.today);
    who={};more={};historyFilter={day:'',a:'',b:'',show:'valid',take:60};
    tab=T.unified||isClub()&&state.clubRosterVersion===1&&(T.clubRoster?.length||!T.teams.length)?'unified':'home';scope='term';order='points';sideScope='term';
  }
  for(const [id,choice] of Object.entries(who)){
    if((mobile&&mobilePending.length&&!conflict?projected().version:getDesk(id)?.version)!==choice.v) delete who[id];
  }
  if(mobile)document.title=(T.unified?.matches[0]||T.desks[0]).number+' 号桌记分 · SGS';
}
function pendingList(){
  return mobilePending.map((p,i)=>(i===0||p.targetDay!==mobilePending[i-1].targetDay?(p.targetDay||'日期待核对')+'　':'')+'第 '+(i+1)+' 笔 '+p.result).join('，');
}
function niceFail(text){
  const saved=mobilePending.length?' 本机还有待交记录。'+pendingList()+'。请交给负责人，先在 Mac 核对是否已计入。':'';
  const resolve=mobilePending.length?btn('resolve','核对待交记录','outline'):SGSLeague.hasReceipt()?btn('un-inspect','核对待交记录','outline'):'';
  root.setAttribute('aria-busy','false');
  root.innerHTML='<main class="boot" id="content"><img src="logo.svg" alt="SGS" width="96">'+empty('wifi-off','暂时无法打开积分板',text+saved,'<div class="reconnectTools">'+btn('retry',icon('refresh-cw')+'重新连接','dark')+resolve+'</div>')+'</main>';
}
async function refresh(force=false){
  if(loading||busy||syncing||(!force && document.hidden))return;
  if(clubSwitching||(!isClub()&&!localActive))return;
  if(!token&&!native&&!isClub()){niceFail('请在 Mac 上打开 SGS 掼蛋积分板，或扫描对应桌码。');return;}
  if(mobile&&dialog.open&&$('[data-action=clearPending]',dialog))return;
  if(mobile && mobilePending.length && !conflict && state) return flushPhone();
  loading=true;
  const seq=bump;
  try{
    const q=new URLSearchParams();
    if(T && !mobile && (!isClub()||cloudPin))q.set('term',isClub()?cloudPin:T.id);
    if(state && !force)q.set('after',state.rev);
    const data=await api('read?'+q);
    if(seq!==bump||busy||syncing)return;
    const needs=!data.unchanged||!connected||state?.lan!==data.lan||(data.today&&state?.today!==data.today);
    accept(data);
    if(needs)render();
    if(!mobile&&!isClub())syncConnections();
    if(mobile && mobilePending.length && !conflict&&!dialog.open) void flushPhone();
  } catch(e){
    if(seq!==bump)return;
    if(isClub()&&cloudPin&&[404,409].includes(e.status)){cloudPin='';setTimeout(()=>refresh(true),20);return}
    const was=connected;
    connected=false;
    if(e.status===403)sessionError=e.message;
    if(!state)niceFail(e.message);
    else if(was || force)render();
  }finally{loading=false;}
}
async function write(fields,message,after,onConflict,onFailure){
  if(busy||syncing||clubSwitching||!T)return;
  if(isClub()&&dialog.open&&dialog.dataset.term&&T.id!==dialog.dataset.term){
    dialog.close();return explain('所在学期已变更，请重新打开表单。');
  }
  if(isClub()&&fields.op!=='select'&&viewing())return explain('你已用观众身份加入，需要记分员邀请码才能登记。');
  const body={req:uid(),term:T.id,...fields};
  busy=true;bump++;document.body.classList.add('writing');
  try{
    const data=await api('write',body);
    accept(data);
    if(dialog.open)dialog.close();
    if(after)after();
    if(fields.op==='open')selected=T.desks.at(-1).id;
    if(fields.op==='move')selected=fields.desk;
    if(fields.op==='add')rememberHand(fields.desk,fields.version,fields.result);
    render();
    if(message)toast(message);
    return true;
  }catch(e){
    if(onFailure)onFailure(e);
    if(!T)return false;
    if(e.status===409&&onConflict){
      try{accept(await api('read?term='+T.id));render();onConflict(e.message);return false;}catch{}
    }
    if(e.status===409){if(dialog.open)dialog.close();setTimeout(()=>refresh(true),10);}
    if(!e.status){connected=false;render();}
    explain(e.status?e.message:'未收到保存确认，请重新连接并核对最新记录后再操作。');
    return false;
  }finally{busy=false;document.body.classList.remove('writing');}
}
function awaitingReceipt(){
  return mobile&&mobilePending.length>0&&!conflict&&(!T||mobilePending[0].version!==T.desks[0].version||
    mobilePending[0].term!==T.id||mobilePending[0].desk!==T.desks[0].id);
}
function projected(){
  const m=T.desks[0];
  const virtual=(conflict||awaitingReceipt())?[]:mobilePending.map(p=>({id:p.req,result:p.result,void:false,pending:true,time:''}));
  return {...m,games:[...m.games,...virtual],version:m.version+virtual.length};
}
async function flushPhone(){
  if(syncing||busy||!mobilePending.length||conflict)return;
  syncing=true;bump++;
  try{
    while(mobilePending.length){
      const item=mobilePending[0],data=await api('write',item);
      mobilePending.shift();persistQueue();accept(data);
      if(!mobilePending.length)rememberHand(item.desk,item.version,item.result);
    }
    render();
    $('#announcer').textContent='已同步到 Mac';
  }catch(e){
    if(e.status){
      conflict=e.message;
      try{accept(await api('read'))}catch{connected=false;}
    }else connected=false;
    render();
  }finally{syncing=false;}
}
function submitHand(m,code,v){
  if(!m || m.closed || m.version!==Number(v))return explain('本桌已更新，请核对比分再选择。');
  delete who[m.id];delete more[m.id];
  const fields={op:'add',desk:m.id,version:m.version,result:code};
  if(mobile){
    if(needsDayCheck(m))return render();
    if(conflict||awaitingReceipt()||sessionError)return explain('请先核对待交的结果。');
    fields.targetDay=m.day;
    mobilePending.push({term:T.id,req:uid(),...fields});
    persistQueue();render();void flushPhone();
  }else void write(fields,'');
}

function dateControl(){
  return '<div class="dateSwitch">'+tool('day','chevron-left','前一天',{step:-1})+
    '<label class="dateLabel">'+icon('calendar-days',17)+'<span>'+esc(day)+' <span class="weekday">'+week(day)+'</span></span><input aria-label="活动日期" id="dayInput" type="date" min="2000-01-01" max="9999-12-31" value="'+day+'"></label>'+
    tool('day','chevron-right','后一天',{step:1})+'</div>'+(day!==state.today?btn('today','回到今天','textBtn'):'');
}
function networkBar(){
  if(isClub())return clubNotice();
  if(sessionError)return '<div class="alert" role="alert">'+icon('circle-alert')+esc(sessionError)+'</div>';
  if(!connected)return '<div class="alert" role="alert">'+icon('wifi-off')+'暂未连接 Mac，当前显示上次读取的数据。'+btn('retry','重新连接','textBtn')+'</div>';
  if(state.lan && !mobile)return connectionBar();
  if(localActive&&!mobile)return '<div class="localModeNote" role="status"><strong>本机备用</strong>这里的改动只保存在这台电脑。'+btn('clubPublic','返回社团','outline')+'</div>';
  return '';
}
function placement(n){
  return '<span class="place p'+(n<4?n:0)+'">'+pad(n)+'</span>';
}
function switcher(action,val,options){
  return '<div class="switcher">'+options.map(([v,t])=>btn(action,t,val===v?'on':'',{value:v},'aria-pressed="'+(val===v)+'"')).join('')+'</div>';
}
function summaryCheck(ds,label){
  const {n,sum,unit,valid}=checkTotals(ds);
  if(!n)return '';
  return '<div class="checks '+(valid?'':'warn')+'">'+icon(valid?'circle-check':'circle-alert',17)+'<span>'+label+' · '+n+' 局 × '+unit+' 分 = '+(n*unit)+' 分</span><span class="checkFlag">'+(valid?'核对一致':'实际 '+sum+' 分，请检查')+'</span></div>';
}
function logRows(list,showDate=true,withTeams=true){
  return '<div class="logs">'+list.map(({m,g,i})=>{
    const [a,b]=points(g.result), winner=m[seat(g.result[0])];
    const extra=g.pending?'待交':g.void?'已作废':g.changed?'已更正':'';
    return '<div class="logRow'+(g.void?' void':'')+'">'+
      '<div class="logIndex">'+(showDate?'<b>'+m.day+'</b>':'')+'<span>'+(!mobile?pad(m.number)+' 桌'+meetingTag(m)+' · ':'')+'第 '+i+' 局</span>'+clubRecord(g)+'</div>'+ 
      (withTeams?'<div class="opponents"><b>'+teamName(m.a)+'</b><small>VS</small><b>'+teamName(m.b)+'</b></div>':'')+
      '<div class="logResult"><b class="'+seat(g.result[0])+'Text">'+teamName(winner)+'</b><span>头游 + '+partner[g.result[1]]+'</span></div>'+
      '<div class="logScore">'+scoreText(a,b)+(extra?'<small>'+extra+'</small>':'')+'</div>'+
      (g.pending||mobile&&(mobilePending.length||m.closed)?'<i></i>':tool('edit','pen-line',(g.void?'恢复第 '+i+' 局':'更正第 '+i+' 局')+meetingTag(m),{id:m.id,game:g.id}))+'</div>';
  }).join('')+'</div>';
}

function ranking(){
  const ds=scope==='day'?T.desks.filter(m=>m.day===day):T.desks;
  const rows=rank(stats(ds),order);
  return '<div class="printContext">SGS 策略博弈社 · 掼蛋 · '+(scope==='day'?day+' 单日':'学期累计')+' · 按'+(order==='mean'?'局均净胜分':'总积分')+'排名 · '+T.first+' / 3 / 2 / 1</div>'+
    '<section class="surface full"><div class="rankHead"><div class="heading">'+switcher('scope',scope,[['term','学期累计'],['day','单日']])+
    (scope==='day'?dateControl():'')+'</div>'+switcher('order',order,[['points','按总积分'],['mean','按局均净胜分']])+'</div>'+
    (arena&&rows.length?podium(rows,order):'')+
    '<div class="preface">'+(order==='points'?(scope==='day'?'当日榜':'学期主榜')+'按总积分排序，同分并列。':'表现参考榜按每局平均分差排序。局数少时，偶然变化会更大。')+
    ' 点击队名查看对手与每局成绩。'+btn('rules','计分说明','inlineBtn')+'</div>'+
    (rows.length?'<div class="tableWrap" role="region" aria-label="积分明细，可横向滚动" tabindex="0"><table class="ranking"><thead><tr>'+
      ['名次','固定搭档','出勤天数','局数','胜 / 平 / 负','头游','胜率','局均分','局均净胜分','总积分'].map(s=>'<th>'+s+'</th>').join('')+'</tr></thead><tbody>'+
      rows.map(r=>'<tr><td>'+placement(r.rank)+'</td><td>'+btn('teamView','<span><b>'+esc(r.team.name)+'</b><small>'+roster(r.team)+'</small></span>','nameLink',{id:r.team.id})+'</td>'+
       '<td>'+r.days+'</td><td>'+r.n+'</td><td>'+r.wins+' / '+r.draws+' / '+r.losses+'</td><td>'+r.firsts+'</td><td>'+(100*r.wins/r.n).toFixed(1)+'%</td>'+
       '<td>'+fmt(r.points/r.n)+'</td><td class="'+(order==='mean'?'strong':'')+'">'+signed(r.margin/r.n)+'</td><td class="pointsCol">'+r.points+'</td></tr>').join('')+
      '</tbody></table></div>'+summaryCheck(ds,scope==='day'?day:'全学期'):empty('trophy','还没有上榜队伍','至少完成一局才会进入榜单。',btn('nav','去记分','dark',{to:'home'})))+'</section>'+
      '<div class="rankFoot"><span>局均净胜分 =（己方总分 − 对手总分）÷ 局数</span><span>胜率 = 获胜局数 ÷ 有效局数，平局不算胜局。</span></div>'+(scope==='term'&&rows.length?trendPanel(rows):'');
}
function options(teams,selected='',defaultLabel='请选择队伍'){
  return '<option value="">'+defaultLabel+'</option>'+teams.map(t=>'<option value="'+t.id+'" '+(t.id===selected?'selected':'')+'>'+esc(t.name)+' · '+esc(t.p1)+' / '+esc(t.p2)+'</option>').join('');
}
function historyPage(){
  const f=historyFilter;
  const matches=T.desks.filter(m=>(!f.day||m.day===f.day)&&(!f.a||m.a===f.a||m.b===f.a)&&(!f.b||m.a===f.b||m.b===f.b));
  const games=allGames(matches).filter(({g})=>f.show==='all'||(f.show==='void'?g.void:!g.void));
  const choices=selected=>T.teams.filter(t=>t.id!==selected);
  const summary=f.a?stats(matches).find(r=>r.team.id===f.a):null;
  return '<section class="surface historyPage"><div class="filterRow"><label>活动日期<input id="filter-day" type="date" min="2000-01-01" value="'+esc(f.day)+'"></label>'+
    '<label>队伍<select id="filter-a">'+options(choices(f.b),f.a,'全部队伍')+'</select></label><label>对手<select id="filter-b">'+options(choices(f.a),f.b,'所有对手')+'</select></label>'+
    '<label>记录状态<select id="filter-show">'+[['valid','有效小局'],['void','已作废'],['all','全部记录']].map(([k,s])=>'<option value="'+k+'" '+(f.show===k?'selected':'')+'>'+s+'</option>').join('')+'</select></label>'+btn('clearFilter','重置','outline')+'</div>'+
    '<div class="historySummary"><b>'+(f.day||'全部日期')+' · '+games.length+' 条记录</b>'+
    (summary&&f.show!=='void'?'<span>'+teamName(f.a)+' · 有效 '+summary.n+' 局 · '+summary.wins+' 胜 '+summary.draws+' 平 '+summary.losses+' 负 · '+summary.points+' 分</span>':'<span>比分按 A 队、B 队的顺序显示</span>')+'</div>'+
    (games.length?logRows(games.slice(0,f.take))+(f.take<games.length?btn('moreLogs','再看 '+Math.min(60,games.length-f.take)+' 条','bottomLink'):''):
    empty('history','没有符合条件的记录','试试其他日期或队伍。',btn('clearFilter','清除筛选','outline')))+'</section>';
}
function teamsPage(){
  const rows=stats(T.desks);
  const ts=T.teams.slice().sort((a,b)=>Number(a.retired)-Number(b.retired));
  return memberPanel()+rosterIntro(ts)+'<section class="surface rosterList"><div class="sectionHead"><h2>参赛名单 <span class="nudge">'+ts.filter(x=>!x.retired).length+' 队在用</span></h2>'+btn('bulk',icon('clipboard-list',16)+'批量建队','outline')+'</div>'+
    rosterToolbar(ts)+(ts.length?'<div class="people">'+ts.map(t=>{
      const r=rows.find(s=>s.team.id===t.id);
      return '<div data-team="'+t.id+'" class="personRow'+(t.retired?' retired':'')+'">'+btn('teamView',clubMark(t)+'<span><b>'+esc(t.name)+'</b><small>'+roster(t)+'</small></span>','nameLink',{id:t.id})+
        '<div class="personStats"><span>'+(t.retired?'已停用':(r?.n||0)+' 局')+'</span><b>'+(r?.points||0)+' 分</b></div><div class="tools">'+
        tool('team','pencil','编辑 '+t.name,{id:t.id})+btn('retire',t.retired?'恢复':'停用','miniText',{id:t.id})+'</div></div>';
    }).join('')+'</div><div id="noRoster" hidden>'+empty('search','没有匹配的队伍','尝试其他队名或队员。',btn('resetRoster','清除筛选','outline'))+'</div>':empty('users-round','还没有队伍','可以逐队添加，或把已有名单整批粘贴进来。',btn('team',icon('plus')+'添加第一队','dark')))+'</section>'+
    '<p class="preface">点铅笔可随时改队名或队员姓名。实际换人时选「更换搭档」，原队保留成绩，新队从零开始。</p>';
}
function phonePage(){
  const m=projected(), saved=active(T.desks[0]);
  const busyMsg=mobilePending.length?'<div class="queueBox"><b>'+(conflict?'两端记录有变化，请先核对':awaitingReceipt()?'正在和 Mac 核对上次提交':'还有 '+mobilePending.length+' 局等待 Mac 确认')+'</b>'+
    (conflict?'<p>'+esc(conflict)+'</p>':'<p>保持本页打开，恢复连接后会自动补交。</p>')+
    '<p>Mac 最近确认的顺序　'+(saved.map(g=>g.result).join(' ')||'暂无')+'</p><p>本机待交　'+mobilePending.map(p=>p.result).join(' ')+'</p>'+
    (availableStorage?'':'<p>当前浏览器无法暂存，请先抄下待交结果。</p>')+
    (conflict||sessionError?btn('resolve','核对待交记录','outline'):btn('retry','立即重试','outline'))+'</div>':'';
  return '<header class="mast"><div class="bar">'+brand()+themeButton()+btn('rules',icon('book-open',16)+'规则','nav')+'</div></header>'+
   '<main class="phonePage" id="content" tabindex="-1"><div class="phoneDay"><b>'+m.day+' · '+week(m.day)+'</b><span>'+(T.demo?'体验学期':esc(T.name))+'</span></div>'+
   networkBar()+busyMsg+matchCard(m)+'<section class="surface phoneHistory"><div class="sectionHead"><h2>本桌记录</h2>'+undoButton(m)+'<small>A ∶ B</small></div>'+
   (m.games.length?logRows(allGames([m]),false,false):'<p class="preface">先点头游队，再点搭档的名次。</p>')+
   (active(m).length?'<div class="codes"><small>本桌有效局序</small><strong>'+active(m).map(g=>g.result).join(' ')+'</strong></div>':'')+'</section>'+
   (!m.closed && !sessionError && !conflict && (active(m).length<4||more[m.id]||who[m.id])?btn('closeDesk',icon('flag',16)+'结束本桌并交表','outline wide',stamp(m),mobilePending.length?'disabled':''):'')+
   '<p class="phoneTip">A / B 表示头游队，2、3、4 表示搭档名次。请在离开前确认每局已同步。</p></main>';
}
function show(title,content,cls=''){
  if(!dialog.open)previousFocus=document.activeElement;
  dialog.dataset.term=isClub()&&T?T.id:'';
  dialog.className=cls;
  dialog.innerHTML='<div class="dialogHead"><h2 id="dialogTitle">'+esc(title)+'</h2>'+tool('cancel','x','关闭对话框')+'</div>'+
    '<div class="dialogBody">'+content+'<div role="alert" class="dialogError" hidden></div></div>';
  if(!dialog.open)dialog.showModal();
  clubPermissions();
  dialog.scrollTop=0;
  const el=$('[autofocus]',dialog)||$('input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea',dialog);
  if(el && !mobile)el.focus({preventScroll:true});
}
dialog.addEventListener('close',()=>{
  if(dialog.open)return;
  if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
  else if(previousFocus?.dataset?.action){
    const match=$$('[data-action]',root).find(el=>el.dataset.action===previousFocus.dataset.action&&el.dataset.id===previousFocus.dataset.id);
    match?.focus({preventScroll:true});
  }
});
function form(action,content,label,data={}){
 return '<form data-form="'+action+'"'+attr(data)+'>'+content+'<footer class="formBtns">'+btn('cancel','取消','outline')+'<button class="btn dark" type="submit">'+label+'</button></footer></form>';
}
function field(name,caption,value='',placeholder='',options=''){
  return '<label>'+caption+'<input name="'+name+'" value="'+esc(value)+'" placeholder="'+esc(placeholder)+'" autocomplete="off" '+options+'></label>';
}
function confirmBox(title,text,action,caption,data,warning=false){
  show(title,'<p class="confirmText">'+esc(text)+'</p><div class="formBtns">'+btn('cancel','取消','outline')+btn(action,caption,warning?'danger':'dark',data)+'</div>','compact');
}
function rules(first=T.first){
  const mutable=!mobile && !state.ruleLocked && (T.demo || !T.desks.some(m=>m.games.length));
  const sum=first+6;
  const sample=['A4','A4','A4','B3'].reduce(([x,y],r)=>{const [a,b]=points(r,first);return [x+a,y+b]},[0,0]);
  const [x,y]=sample;
  const activeInfo=checkTotals(T.desks);
  const hasAll=!mobile && state.standings && state.standings.reduce((n,r)=>n+r.points,0)===activeInfo.sum;
  const assertion=activeInfo.valid && (mobile||hasAll);
  const content='<div class="ruleTitle"><b>头游算几分？</b>'+switcher('tryRule',String(first),['4','5','6'].map(n=>[n,n+' 分']))+'</div>'+
    '<p class="hint">'+(first===T.first?'正在使用':'仅预览')+'　头游 '+first+' 分，二游 3 分，三游 2 分，末游 1 分。</p>'+
    '<div class="mathTable"><div class="mathHdr"><span>头游的搭档</span><span>头游队</span><span>另一队</span><span>分差</span></div>'+
    [2,3,4].map(j=>{const [p,q]=points('A'+j,first);return '<div><b>'+partner[j]+'</b><span>'+first+' + '+(5-j)+' = <b>'+p+'</b></span>'+
        '<span>'+({2:'2 + 1',3:'3 + 1',4:'3 + 2'}[j])+' = <b>'+q+'</b></span><b>'+(p>q?'+'+(p-q):'平局')+'</b></div>';}).join('')+'</div>'+
    '<div class="example"><span>同样的四局</span><p>甲队三次头游配末游，乙队一次头游配三游。</p>'+
    '<div class="exOutcome"><b>甲队</b>'+scoreText(x,y)+'<b>乙队</b><span>'+(x===y?'平局':(x>y?'甲队':'乙队')+'胜 '+Math.abs(x-y)+' 分')+'</span></div>'+
    '<small>甲队 3 × '+(first+1)+' + 4 = '+x+' 分，乙队 3 × 5 + '+(first+2)+' = '+y+' 分。</small></div>'+
    '<div class="mathCopy"><h3>怎样看榜单</h3><p>每局队分相加得到总积分，同分并列。每局两队共 '+sum+' 分，所以局均净胜分 = 2 × 局均分 − '+sum+'。用未取整的数据计算，榜单显示两位小数。</p>'+
    '<p>四局只是 16:30 到 17:10 的参考。只记打完的小局，缺席没有分。成绩相近时也要看局数和对手。</p></div>'+
    (first===T.first?'<div class="checks '+(assertion?'':'warn')+'">'+icon(assertion?'circle-check':'circle-alert',17)+
      '<span>'+(mobile?'本桌':'本学期')+' '+activeInfo.n+' 局 × '+sum+' = '+activeInfo.sum+' 分</span><b>'+(assertion?'核对一致':'请检查积分')+'</b></div>':'')+
    (mutable?'<p class="hint">'+(T.demo?'体验学期可以切换规则，全部示例与试记积分一起重算。':'空白学期记下第一局后锁定规则。')+'</p>'+
        btn('applyRule',first===T.first?'当前规则':'采用头游 '+first+' 分'+(T.demo?'并重算':''),'dark wide',{first},first===T.first?'disabled':''):
     '<p class="hint">'+(mobile?'这里只能查看规则。':'本学期有过记分，含回收站中的成绩，规则已锁定。上方切换仅作试算。')+'</p>');
  show('计分规则',content,'rules');
}
function termList(){
  show('切换学期','<div class="stack">'+state.terms.slice().reverse().map(t=>btn('selectTerm','<span>'+esc(t.name)+(t.demo?' <small>示例</small>':'')+'</span>'+icon(t.id===T.id?'check':'chevron-right'),'termItem',{id:t.id})).join('')+'</div>'+
    '<div class="termTools">'+btn('manageTerm',icon('settings-2',16)+'管理当前学期','textBtn')+btn('showBin',icon('history',15)+'回收站'+(state.bin?.length?' · '+state.bin.length:''),'textBtn')+'</div>'+btn('newTerm',icon('plus')+'新建空白学期','dark wide')+(cloudAdmin()?btn('clubFiles',icon('shield-check')+'在线学期备份与恢复','textBtn wide'):canLocalArchive()?btn('archive',icon('shield-check')+'本机数据与备份','textBtn wide'):''));
}
function newTerm(){
  const month=Number(state.today.slice(5,7)),y=Number(state.today.slice(0,4));
  const name=month<2? (y-1)+' 年秋季':y+(month<8?' 年春季':' 年秋季');
  const reuse=[T.members?.length&&'社员名册',T.teams.some(t=>!t.retired)&&'在用搭档',T.unified&&'综合赛名单与场次设置'].filter(Boolean);
  const share=state.publicPlayerNames===true&&T.members?.length;
  show('新建空白学期',form('newTerm',field('name','学期名称',state.terms.some(t=>t.name===name)?'':name,'例如 2027 年春季','required maxlength="32" autofocus')+
    '<label>本学期计分规则<select name="first">'+[5,4,6].map(f=>'<option value="'+f+'">'+f+' / 3 / 2 / 1　'+({5:'头游保胜 · 推荐',4:'允许平局',6:'加大头游权重'}[f])+'</option>').join('')+'</select></label>'+
    (!T.demo&&reuse.length?'<label class="tick"><input type="checkbox" name="copy" checked>沿用当前'+reuse.join('、')+'，积分从零开始</label>':'')+
    (share?'<p class="hint">沿用名册会一并沿用公开姓名的设置，任何人无需登录即可查看社员姓名。取消勾选会建立空白名单。</p>':'')+
    '<p class="hint">旧学期完整保留，第一局记入后锁定新学期规则。</p>','创建学期',{rev:state.rev}));
}
function teamForm(id){editDuo(id);}
function bulkTeams(){
  const one=$('form[data-form=team]',dialog);
  const draft=one?Object.fromEntries(new FormData(one)):null;
  const first=draft&&Object.values(draft).some(s=>s.trim())?[draft.name,draft.p1,draft.p2].join('，')+'\n':'';
  show('批量建队',form('bulk','<label>每行一队<textarea rows="7" name="pairs" placeholder="南风，小满，阿夏&#10;北辰，星河，小北&#10;青柠，阿蓝" required>'+esc(first)+'</textarea></label>'+
    '<p class="hint">从表格粘贴「队名、队员一、队员二」三列，或直接写两位搭档。也可以用中英文逗号分隔。</p>','批量添加'));
}
function openTable(m=null,rematch=null){
  const target=m?.day||rematch?.day||day;
  const taken=m?.closed?[]:T.desks.filter(x=>x.day===target && !x.closed&&x.id!==m?.id);
  const available=T.teams.filter(t=>!t.retired&&!taken.some(x=>[x.a,x.b].includes(t.id)));
  let num=m?.number||1;
  if(!m)while(taken.some(x=>x.number===num))num++;
  if(!m&&available.length<2){
    return show('开新桌', '<p class="confirmText">'+target+' 有 '+available.length+' 支空闲队伍。'+(taken.length?'可以先收桌，或添加新的固定搭档。':'至少需要两支双人队。')+'</p><div class="stack">'+taken.map(x=>btn('locate','<span>回到 '+caseLabel(x)+'</span><span>'+teamName(x.a)+' / '+teamName(x.b)+'</span>','termItem',{id:x.id})).join('')+'</div>'+btn('team',icon('plus')+'添加队伍','dark wide')+btn('bulk','批量建队','textBtn wide'));
  }
  const teams=T.teams.filter(t=>!t.retired||(m?.closed&&[m.a,m.b].includes(t.id)));
  if(rematch&&![rematch.a,rematch.b].every(id=>available.some(t=>t.id===id)))return explain('原队已停用或正在其他桌比赛，请先核对。');
  const a=m?.a||rematch?.a||available[0]?.id, b=m?.b||rematch?.b||available[1]?.id;
  show(m?'更正这桌信息':'开新桌',form('open','<div class="fields">'+field('day','活动日期',target,'','type="date" required min="2000-01-01" max="9999-12-31"')+
      field('number','桌号',num,'','type="number" required min="1" max="100" step="1"')+'</div>'+
      '<label>A 队<select name="a" required>'+options(teams,a)+'</select></label><label>B 队<select name="b" required>'+options(teams,b)+'</select></label>'+btn('swapTeams',icon('arrow-down-up',16)+'对调 A、B 两侧','textBtn swap')+
      '<p class="hint" id="deskHint"></p><p class="hint">'+(m?'每局会按当前 A、B 位置归入更正后的日期和队伍。更正后原桌码失效。':'按实际完成的局数累计，活动时间和局数不限。')+'</p>',
      m?'确认更正':'开始记分',m?stamp(m):{}));
  tuneDesk();
}
function tuneDesk(){
  const f=$('form[data-form=open]',dialog);
  if(!f)return;
  const d=f.elements.day.value;
  const closed=getDesk(f.dataset.id)?.closed;
  const taken=closed?[]:T.desks.filter(x=>x.day===d&&!x.closed&&x.id!==f.dataset.id);
  const busyIds=taken.flatMap(x=>[x.a,x.b]);
  const a=f.elements.a,b=f.elements.b;
  for(const [sel,opp] of [[a,b],[b,a]]){
    for(const op of sel.options)op.disabled=!!op.value&&(busyIds.includes(op.value)||op.value===opp.value);
    if(busyIds.includes(sel.value))sel.value='';
  }
  const text=closed?'只更正已收桌的记录，不影响当前各桌。':taken.length?'在用桌号 '+taken.map(m=>m.number).join('、')+'。同一支队伍不能同时在两桌。':'搭档坐对面，两队各用一个固定名称。';
  $('#deskHint').textContent=text;
}

function clubRecord(g){
  if(!isClub())return '';
  const a=g.latestChange,describe=v=>esc((v.at||v.time||'').slice(11,16))+' '+esc(v.by||v.source)+(v.signer?' · '+esc(v.signer):'');
  const change=a?'，'+describe(a)+' '+({edit:'更正',restore:'恢复',void:'作废'}[a.kind]||'修改')+(a.kind==='edit'?'（原 '+esc(a.previous)+'）':''):'';
  return '<small class="recordSource">'+describe(g)+change+'</small>';
}
function details(m){
  const [a,b]=total(m);
  show(m.day+'　'+caseLabel(m),
    '<div class="detailScore"><b>'+teamName(m.a)+'</b>'+scoreText(a,b)+'<b>'+teamName(m.b)+'</b></div>'+
    '<div class="detailRoster"><span>'+roster(byId[m.a])+'</span><span>'+roster(byId[m.b])+'</span></div>'+
    (m.games.length?logRows(allGames([m]),false,false)+summaryCheck([m],'本桌'):empty('history','还没有对局',viewing()?'比赛开始后可以在这里看每局记录。':'完成第一局后可以在这里改分。'))+
    '<div class="formBtns">'+(arena&&active(m).length&&!mobile?btn('watchDesk',icon('play',15)+'逐局回放','outline',{id:m.id,review:1}):'')+btn('move','更正日期或对手','outline',{id:m.id})+
     (m.closed?btn('reopen','重新开桌','dark',stamp(m)):btn('batch','补录赛果','dark',stamp(m)))+'</div>', 'detail');
}
function deskMenu(m){
  const list=[['detail','clipboard-list',isClub()&&!cloudAdmin()&&m.closed?'查看本桌明细':'查看明细与改分'],['move','calendar-clock','更正日期、桌号或对手']];
  if(!m.closed){
    list.unshift(['invite','smartphone','手机记分 / 本机模拟']);
    list.push(['batch','pencil','按顺序补录小局'],['closeDesk','flag','收桌']);
  }else list.push(['reopen','play','继续原来的比赛'],['again','circle-plus','相同对手再开一场']);
  if(arena&&!mobile)list.unshift(['watchDesk','monitor-up','本桌大屏与回放']);
  if(!byId[m.a].retired&&!byId[m.b].retired)list.push(['rehearse','spade','四局推演']);
  if(arena&&!mobile&&!matchMedia('(prefers-reduced-motion: reduce)').matches)list.push(['motion',manualStill?'play':'still',manualStill?'开启动画':'关闭动画，保留 3D 静景']);
  list.push(['archiveDesk','minus-circle',m.games.length?'移除整桌记录':'移除空桌']);
  show(caseLabel(m)+' · '+byId[m.a].name+' / '+byId[m.b].name,
    '<div class="stack">'+list.map(([action,ico,text])=>btn(action,'<span>'+icon(ico)+text+'</span>'+icon('chevron-right',16),'termItem',stamp(m))).join('')+'</div>');
}
function teamView(id){
  const t=byId[id], ds=T.desks.filter(m=>[m.a,m.b].includes(id)), r=stats(ds).find(s=>s.team.id===id);
  const ids=[...new Set(ds.filter(m=>active(m).length).map(m=>m.a===id?m.b:m.a))];
  show(t.name,'<p class="rosterBig">'+roster(t)+'</p>'+
    (r?'<div class="statStrip">'+[['总积分',r.points],['有效局',r.n],['胜率',(100*r.wins/r.n).toFixed(1)+'%'],['局均净胜分',signed(r.margin/r.n)]].map(([l,n])=>'<div><small>'+l+'</small><b>'+n+'</b></div>').join('')+'</div>'+
    teamTrail(id,ds)+'<div class="detailLabel">本学期交手记录</div><div class="stack">'+ids.map(other=>{
      const subset=ds.filter(m=>m.a===other||m.b===other), s=stats(subset).find(v=>v.team.id===id);
      return btn('versus','<span><small>对</small> '+teamName(other)+'</span><small>'+s.wins+' 胜 '+s.draws+' 平 '+s.losses+' 负 · '+s.points+' 分 '+icon('chevron-right',15)+'</small>','termItem',{id,other});
    }).join('')+'</div>':empty('history','还未参赛','固定搭档可以直接加入一桌。'))+
    '<div class="formBtns">'+(aiEnabled()&&r?btn('analyze',icon('sparkle',15)+'分析这支队','outline',{id,kind:'team'}):'')+btn('team','编辑队伍','outline',{id})+btn('versus','查看逐局记录','dark',{id})+'</div>');
}
function editor(m,g){
  if(mobile && (mobilePending.length||m.closed))return;
  const i=m.games.indexOf(g)+1;
  const cur=scoreLine(g.result);
  if(g.void)return confirmBox('恢复第 '+i+' 局','此局原比分 '+cur+'，恢复后当天榜和学期榜都会重算。','restoreNow','恢复计分',{...stamp(m),game:g.id});
  show('更正第 '+i+' 局','<p class="hint">'+m.day+'　'+caseLabel(m)+'　当前 '+cur+'</p>'+
   '<div class="editor">'+['A','B'].map(s=>'<div class="editLine">'+sign(s)+' <b>'+teamName(m[seat(s)])+'</b> 拿头游</div><div class="choices three">'+[2,3,4].map(v=>{
      const r=s+v;
      return btn('editResult','<strong>'+partner[v]+'</strong><small>'+scoreLine(r)+'</small>','rankChoice '+seat(s)+(g.result===r?' chosen':''),{code:r},'aria-pressed="'+(g.result===r)+'"');
    }).join('')+'</div>').join('')+'</div><div class="formBtns divided">'+
    btn('void',icon('undo-2',16)+'作废本局','warningText',{...stamp(m),game:g.id})+
    btn('editNow','保存更正','dark',{...stamp(m),game:g.id,code:g.result},'disabled')+'</div>');
}
function batch(m){
  const old=active(m).map(g=>g.result);
  show('补录 '+m.number+' 号桌',form('batch',
    '<p class="helpText">A = '+teamName(m.a)+'，B = '+teamName(m.b)+'。先写头游队，再写搭档名次。A2 表示 A 队包揽头游和二游。</p>'+
    '<label>从第一局起的全部有效结果<textarea rows="3" autocapitalize="characters" autocorrect="off" spellcheck="false" name="results" placeholder="A2 B3 A4 B2" required>'+old.join(' ')+'</textarea></label>'+
    '<p class="hint">已有 '+old.length+' 局，只会补入后面的新结果。更正旧局请用「明细与改分」。</p>'+
    (T.demo&&!old.length?btn('sampleBatch','填入四局示例','textBtn'):'')+
    '<div class="batchPreview" aria-live="polite"></div>','确认补录',stamp(m)));
  previewBatch();
}
function parseCodes(raw){
  const str=raw.toUpperCase().replace(/[\s,，;；、/]+/g,'');
  return /^(?:[AB][234]){1,64}$/.test(str)?str.match(/[AB][234]/g):null;
}
function previewBatch(){
  const f=$('form[data-form=batch]',dialog), m=getDesk(f.dataset.id);
  const codes=parseCodes(f.elements.results.value);
  const sum=codes?.reduce(([s,t],r)=>{const [a,b]=points(r);return [s+a,t+b];},[0,0]);
  const allowed=codes&&codes.length>active(m).length&&active(m).every((g,i)=>g.result===codes[i]);
  $('.batchPreview').textContent=allowed?'新增 '+(codes.length-active(m).length)+' 局 · 补录后 '+sum.join(' ∶ '):codes?'请核对原有顺序，再追加新结果。':'请按 A2、B3 这样的格式输入。';
  $('[type=submit]',f).disabled=!allowed;
}
function qrSVG(url){
  const rows=window.SGSQR(url);
  const n=rows.length+8;
  const path=rows.map((r,y)=>r.map((on,x)=>on?'M'+(x+4)+' '+(y+4)+'h1v1h-1z':'').join('')).join('');
  return '<svg class="qr" role="img" aria-label="本桌手机记分二维码" viewBox="0 0 '+n+' '+n+'" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path fill="#081929" d="'+path+'"/></svg>';
}
async function invite(m){
  const id=m.id,termId=T.id;
  currentInvite=null;
  show(m.number+' 号桌 · 手机记分','<div class="shortHint" id="waitInvite" role="status">正在准备本桌链接…</div>');
  const loadingPanel=$('#waitInvite',dialog);
  try{
    const data=await api('invite?term='+termId+'&desk='+id);
    if(!dialog.open||!loadingPanel.isConnected||T.id!==termId)return;
    currentInvite={...data,id,tid:termId,fingerprint:deskFingerprint(m)};
    inviteUI();
  }catch(e){if(dialog.open&&loadingPanel.isConnected&&T.id===termId)show('未能打开记分页','<p>'+esc(e.message)+'</p>'+btn('invite','重试','dark',{id}));}
}
async function network(ip){
  const panel=$('.dialogBody',dialog),original=currentInvite;
  const trigger=$('[data-action=enable],[data-action=disable]',dialog);
  if(trigger)trigger.disabled=true;
  try{
    const data=await api('network',{ip});
    if(state.lan!==data.lan)state.activity={};
    state.lan=data.lan;
    render();
    if(!dialog.open||!panel?.isConnected||currentInvite!==original)return;
    if(data.lan&&currentInvite){await invite(getDesk(currentInvite.id))}
    else{dialog.close();toast('手机接入已关闭，Mac 仍可记分。');}
  }catch(e){if(dialog.open&&panel?.isConnected)explain(e.message);else toast(e.message,true);}
  finally{if(trigger)trigger.disabled=false;}
}

function go(next){
  if(projecting){projecting=false;clearTimeout(rotateTimer);}
  if(dialog.open)dialog.close();
  tab=next;clearUndo();render();window.scrollTo(0,0);
}
function navigateHistory(a='',b='',date=''){
  historyFilter={day:date,a,b,show:'valid',take:60};
  go('history');
}
async function act(el){
  if(el.dataset.action.startsWith('un-')){
    if(!busy&&!syncing)return SGSLeague.action(el.dataset);
    return;
  }
  const d=el.dataset, action=d.action, id=d.id, m=id && T?(mobile?projected():getDesk(id)):null;
  const editFields={desk:id,version:Number(d.v),game:d.game};
  if(busy && action!=='cancel')return;
  if(action==='cancel')return dialog.close();
  if(action.startsWith('club')||action==='hostAccess'||action==='manageCode')return clubAction(action,d);
  if(action.startsWith('cine'))return cineAction(action,d);
  if(isClub()&&clubBlocked(action,d))return explain('当前身份不能进行此操作。');
  if(action==='retry')return refresh(true);
  if(action==='resolve'&&mobile&&mobilePending.length){
    if(syncing)return explain('正在核对上次提交，请稍后再试。');
    return confirmBox('核对待交记录',pendingList()+'。请先抄下这段顺序，在 Mac 上核对并补录缺少的小局。清除后不能自动补交，Mac 上的比分会保留。','clearPending','已核对，清除副本',{},true);
  }
  if(action==='clearPending'&&mobile){
    if(syncing)return explain('正在核对上次提交，请稍后再试。');
    mobilePending=[];persistQueue();conflict='';dialog.close();
    if(T)render();else niceFail('已清除本机待交副本。如原桌码已失效，请重新扫码。');
    return refresh(true);
  }
  if(action==='nav')return go(d.to);
  if(broadcastAction(action,d)||sceneAction(action,d)||posterAction(action,d)||hallAction(action,d)||trialAction(action,d)||manageAction(action,d,el)||advisorAction(action,d,el))return;
  if(await leagueAction(action,d,m,el))return;
  if(action==='rules')return tab==='unified'?SGSLeague.action({action:'un-rules'}):rules();
  if(action==='tryRule')return rules(Number(d.value));
  if(action==='applyRule')return write({op:'rule',first:Number(d.first)},'计分规则已更新，榜单已重算。');
  if(action==='term')return termList();
  if(action==='newTerm')return newTerm();
  if(action==='selectTerm')return write({op:'select',term:id},'已切换学期');
  if(action==='team')return teamForm(id);
  if(action==='bulk')return bulkTeams();
  if(action==='teamView')return teamView(id);
  if(action==='versus')return navigateHistory(id,d.other);
  if(action==='retire'){
    const t=byId[id];
    return confirmBox(t.retired?'恢复队伍':'停用队伍','「'+t.name+'」'+(t.retired?'将可以再次开桌。':'将退出开桌名单，已得积分和比赛记录保留。'),'toggleTeam',t.retired?'恢复队伍':'停用队伍',{id,before:JSON.stringify(t)});
  }
  if(action==='toggleTeam')return write({op:'retire',team:id,before:JSON.parse(d.before)},'队伍状态已更新');
  if(action==='open')return openTable();
  if(action==='swapTeams'){
    const f=$('form[data-form=open]',dialog),a=f.elements.a,b=f.elements.b;
    [a.value,b.value]=[b.value,a.value];return tuneDesk();
  }
  if(action==='move')return openTable(m);
  if(action==='day'){
    const next=shift(day,Number(d.step));
    if(next.length!==10||next<'2000-01-01')return;
    day=next;who={};more={};return render();
  }
  if(action==='today'){day=state.today;who={};more={};return render();}
  if(action==='side'){sideScope=d.value;return render();}
  if(action==='scope'){scope=d.value;return render();}
  if(action==='order'){order=d.value;return render();}
  if(action==='fullRank'){scope=sideScope;order='points';return go('rank');}
  if(action==='todayLogs')return navigateHistory('','',day);
  if(action==='moreLogs'){historyFilter.take+=60;return render();}
  if(action==='clearFilter')return navigateHistory();
  if(action==='export')return exportXlsx();
  if(action==='print')return native?api('native/print',{}):window.print();
  if(action==='invite')return m&&!m.closed?invite(m):explain('这张桌已收桌，请重新选桌。');
  if(action==='renewCode')return renewConfirm();
  if(action==='renewNow')return renewCode(el);
  if(action==='enable')return network($('#lanIP').value);
  if(action==='networkOff')return confirmBox('关闭手机接入','这会断开所有手机并使原桌码失效，重新开启后需再扫码。请先确认各桌均已同步，已交的成绩会保留。','disable','关闭接入',{});
  if(action==='disable')return network('');
  if(action==='copy'){
    try{await copyToBoard(currentInvite.lan+'/#table='+currentInvite.key);el.textContent='已复制本桌链接';}
    catch{explain('浏览器不允许复制，请直接用手机扫码。');}
    return;
  }
  if(action==='deskMenu')return deskMenu(m);
  if(action==='batch')return batch(m);
  if(action==='quickSample'){batch(m);$('[name=results]',dialog).value='A2 B3 A4 B2';return previewBatch();}
  if(action==='sampleBatch'){$('[name=results]',dialog).value='A2 B3 A4 B2';return previewBatch();}
  if(action==='detail')return details(m);
  if(action==='confirmDate'&&mobile&&m&&!m.closed){
    if(dayCheck(m)===d.check)confirmedDay=d.check;
    return render();
  }
  if(action==='continue'){more[id]=true;return render();}
  if(action==='winner'||action==='backPick'){
    if(action==='winner'){
      if(!m||m.version!==Number(d.v))return explain('本桌已更新，请重新选择。');
      if(needsDayCheck(m))return render();
      who[id]={side:d.side,v:m.version};
    }else delete who[id];
    render();
    const target=$('[data-desk="'+id+'"] .choices button',root);
    if(target)target.focus({preventScroll:true});
    return;
  }
  if(action==='result')return submitHand(m,d.code,d.v);
  if(action==='edit')return editor(m,gameFor(m,d.game));
  if(action==='editResult'){
    $$('[data-action=editResult]',dialog).forEach(b=>{b.classList.toggle('chosen',b===el);b.setAttribute('aria-pressed',String(b===el));});
    const save=$('[data-action=editNow]',dialog);
    save.dataset.code=d.code;
    save.disabled=gameFor(getDesk(save.dataset.id),save.dataset.game).result===d.code;
    return;
  }
  if(action==='editNow')return write({op:'edit',...editFields,result:d.code},'已更正，相关积分已重算。');
  if(action==='void')return confirmBox('作废这局','该局从两队的积分和局数中扣除。保留记录，可以恢复。','voidNow','作废本局',{id,v:d.v,game:d.game},true);
  if(action==='voidNow'||action==='restoreNow'){
    const undo=action==='voidNow';
    return write({op:undo?'void':'restore',...editFields},undo?'本局已作废，积分已扣回。':'本局已恢复计分。');
  }
  if(action==='closeDesk'){
    const [a,b]=total(m);
    return confirmBox(caseLabel(m)+' · '+(mobile?'交表':'收桌'),'共 '+active(m).length+' 局，'+byId[m.a].name+' '+a+' ∶ '+b+' '+byId[m.b].name+'。请确认所有手机都已同步。收桌后只有负责人能改分或重开。','closeNow',mobile?'确认交表':'确认收桌',stamp(m));
  }
  if(action==='closeNow')return write({op:'close',...editFields},'本桌已收桌，成绩已计入榜单。');
  if(action==='reopen')return write({op:'reopen',...editFields},'本桌已重开。手机请重新扫码。',()=>{day=m.day;selected=m.id;tab='home';window.scrollTo(0,0);});
}
let firstTap=null;
document.addEventListener('click',e=>{
  const el=e.target.closest('button[data-action]');
  if(el&&e.detail>0){
    // A second pointer event at the same location may land on a freshly mounted choice.
    const prev=firstTap;firstTap=null;
    if(el.dataset.action==='winner')firstTap={id:el.dataset.id,x:e.clientX,y:e.clientY,at:e.timeStamp};
    if(el.dataset.action==='result'&&prev&&prev.id===el.dataset.id&&e.timeStamp-prev.at<270&&
       Math.hypot(e.clientX-prev.x,e.clientY-prev.y)<6)return;
  }
  if(el&&!el.disabled)void act(el).catch(()=>explain('记录可能已变化，请先刷新并核对。'));
});
document.addEventListener('change',e=>{
  const x=e.target;
  if(x.id==='dayInput'){
    if(x.value&&x.validity.valid){day=x.value;who={};more={};}
    render();
  }
  if(x.classList.contains('trendSelect')){trendTeams[Number(x.dataset.index)]=x.value;render();}
  if(x.id.startsWith('filter-')){
    historyFilter[x.id.slice(7)]=x.value;historyFilter.take=60;render();
  }
  if(x.closest('form[data-form=open]'))tuneDesk();
});
document.addEventListener('input',e=>{
  if(e.target.name==='results')previewBatch();
});
dialog.addEventListener('submit',e=>{
  if(!dialog.open||!dialog.contains(e.target)||isClub()&&dialog.dataset.term&&dialog.dataset.term!==T?.id){e.preventDefault();return}
  e.preventDefault();
  const f=e.target,d=f.dataset,mode=d.form, values=Object.fromEntries(new FormData(f));
  if(busy)return;
  if(mode==='unified')return void SGSLeague.submit(f).catch(e=>explain(e.message));
  if(submitManage(mode,f,values)||submitAdvisor(mode,f,values)||submitLeagueForm(mode,f,values))return;
  if(mode==='team'){
    if(d.id)return void write({op:'rename',team:d.id,before:JSON.parse(d.before),values},'姓名和队名已更新，原积分保留。',()=>{rosterQuery='';});
    return void write({op:'teams',teams:[values]},'已添加固定搭档。',()=>{rosterQuery='';rosterMode='all';if(tab==='home'&&T.teams.filter(t=>!t.retired).length<2)tab='teams';});
  }
  if(mode==='bulk'){
    const pairs=values.pairs.split(/\n/).map(s=>s.trim()).filter(Boolean);
    const teams=[];
    for(let i=0;i<pairs.length;i++){
      const fields=pairs[i].split(/[,，\t、]/).map(s=>s.trim());
      if(fields.length===2)fields.unshift('');
      if(fields.length!==3||!fields[1]||!fields[2])return explain('第 '+(i+1)+' 行需要两位搭档，可选填队名。');
      teams.push({name:fields[0],p1:fields[1],p2:fields[2]});
    }
    return void write({op:'teams',teams},'已添加 '+teams.length+' 支固定队。');
  }
  if(mode==='newTerm'){
    const version=values.copy&&state.rosterVisibilityVersion===1?{rev:Number(d.rev)}:{};
    return void write({op:'newTerm',name:values.name,first:Number(values.first),copy:!!values.copy,...version},'已创建空白学期。');
  }
  if(mode==='open'){
    const data={op:d.id?'move':'open',...values,number:Number(values.number)};
    if(d.id){data.desk=d.id;data.version=Number(d.v);}
    return void write(data,d.id?'日期和对手已更正。':'开桌成功，可以开始记分。',()=>{day=values.day;tab='home';});
  }
  if(mode==='batch'){
    const results=parseCodes(values.results);
    if(!results)return explain('请核对顺序和格式。');
    return void write({op:'batch',desk:d.id,version:Number(d.v),results},'已补录并更新积分。');
  }
});
window.addEventListener('online',()=>{
  if(!T&&!localActive&&!clubSwitching&&!safeStorage(clubPending)&&!$('#joinCode')?.value)void startClubOrLocal();
  else void refresh(true);
});
window.addEventListener('offline',()=>{if(isClub()||mobile&&!native){connected=false;render();}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
window.addEventListener('pageshow',event=>{if(event.persisted&&isClub())void refresh(true)});
function downloadLocal(file,name){
  const url=URL.createObjectURL(file),a=document.createElement('a');
  try{a.href=url;a.download=name;document.body.append(a);a.click()}
  finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000)}
}
async function exportXlsx(){
  if(isClub())return exportClubXlsx();
  try{
    const chosen=T, file=await api('export?term='+chosen.id,null,true);
    const name=(chosen.unified?'SGS 综合赛 · ':'SGS 掼蛋 · ')+chosen.name.replace(/[\\/:*?"<>|]/g,'_')+'.xlsx';
    if(native){
      const response=await api('native/save',{base64:file.base64,name});
      if(response.done)toast(chosen.unified?'已保存 Excel，含固定搭档与综合赛共六张表。':'已保存 Excel，含榜单、逐局记录和队伍名单。');
      return;
    }
    downloadLocal(file,name);
  }catch(e){explain(e.message);}
}
