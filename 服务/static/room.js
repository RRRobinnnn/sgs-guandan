'use strict';
// View state belongs to a window. The shared term is selected by the server.
let selected='', roundAt=-1, lastUndo=null, undoTimer=null, reportScope='term', reportResult=null, aiBusy=false;
let projecting=false, showMode='term', showOffset=0, rotate=true, rotateTimer=null, trendTeams=['',''],trendDay='';
let dealt=false, rollBefore={}, podiumBefore={}, activePlan='';
const minimalMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches||arena&&manualStill;
const todayDesks=()=>T.desks.filter(m=>m.day===day).sort((a,b)=>Number(a.closed)-Number(b.closed)||a.number-b.number);
const strength=n=>Math.round(n*1000)/10+'%';
const nonRetired=()=>T.teams.filter(t=>!t.retired);
const resultsFor=m=>m.games.map((g,i)=>({m,g,i:i+1})).reverse();
const headTitles={unified:'综合赛',home:'牌桌现场',fixtures:'联赛赛程',rank:'积分榜',history:'对局记录',teams:'固定搭档',review:'联赛复盘'};
const pages=[['home','layout-dashboard'],['fixtures','calendar-days'],['rank','trophy'],['history','history'],['teams','users-round'],['review','chart-line']];
function resetLeagueView(){
  SGSLeague.reset();
  rosterQuery='';rosterMode='all';rosterDraft=null;clearAdvisor();
  projecting=false;clearTimeout(rotateTimer);showOffset=0;trendTeams=['',''];trendDay='';
  selected='';roundAt=-1;activePlan='';rollBefore={};podiumBefore={};reportResult=null;reportScope='term';dealt=false;
  clearUndo();
}
function selectedDesk(){
  const ds=todayDesks();
  if(!ds.find(m=>m.id===selected))selected=ds[0]?.id||'';
  return getDesk(selected);
}
function leagueStatus(){
  if(isClub())return '<span class="saved '+(connected?'':'lost')+'"><i></i>'+(connected?'已同步 · '+cloudLabel[cloudRole]:'正在重连')+'</span>';
  return '<span class="saved '+(connected?'':'lost')+'"><i></i>'+(connected?(state.lan?'手机接入已开':canLocalArchive()?'保存与备份':'本机自动保存'):'未连接')+'</span>';
}
function brand(){
  return '<div class="brand"><img src="logo.svg" alt="SGS" class="logo"><span></span><strong>策略博弈社</strong></div>';
}
function sidebar(){
  return '<aside class="rail"><div class="railTop">'+brand()+
    btn('term','<span><small>'+(T.demo?'试记 · 虚构队伍':'当前赛季')+'</small><b>'+esc(T.name)+'</b></span>'+icon('chevron-down',16),'seasonButton',{},a11y('切换或新建学期'))+'</div>'+
    '<nav aria-label="主导航">'+SGSLeague.nav()+pages.map(([to,symbol],i)=>btn('nav',icon(symbol,19)+'<span>'+headTitles[to]+'</span>'+
      (to==='home'&&todayDesks().some(m=>!m.closed)?'<em>'+todayDesks().filter(m=>!m.closed).length+'</em>':''),
      'sideNav'+(to===tab?' current':''),{to},(to===tab?'aria-current="page" ':'')+(i<6?'title="'+headTitles[to]+'  ⌘'+(i+1)+'"':''))).join('')+'</nav>'+
    '<div class="railFoot">'+(tab!=='home'?btn('scene',icon('cube',18)+'3D 赛场','railLink',{},a11y('切换到 3D 赛场')):'')+(T.demo?btn('newTerm',icon('plus',17)+'新建空白学期','railLink fresh'):'')+
     (aiEnabled()?btn('apiSettings',icon('settings-2',18)+(isClub()?'联赛 AI 服务':'API 设置'),'railLink',{},a11y('API 设置 ⌘,')):'')+
     clubButton()+btn('rules',icon('book-open',18)+'计分规则','railLink')+
     btn('export',icon('download',18)+'导出成绩','railLink',{},a11y('导出完整学期 Excel'))+
     '<div class="saveHint">'+(cloudAdmin()?btn('clubFiles',icon('shield-check',16)+'学期备份与恢复','archiveLink'):canLocalArchive()?btn('archive',leagueStatus()+icon('shield-check',16),'archiveLink',{},a11y('本机数据与备份')):leagueStatus())+'</div></div></aside>';
}
function startBar(){
  if(tab==='unified')return '';
  if(arena&&tab==='home')return '';
  const tools={
    home:themeButton()+btn('open',icon('plus',18)+'开新桌','gold',{},'title="开新桌  ⌘N"'),
    rank:tool('print','printer','打印当前榜单')+btn('poster',icon('image',16)+'成绩海报','outline')+btn('export',icon('file-spreadsheet')+'导出 Excel','outline')+(arena?btn('honors',icon('trophy',17)+'颁奖台','outline'):'')+btn('project',icon('monitor-up',17)+'大屏展示','gold'),
    teams:btn('team',icon('plus',18)+'添加队伍','gold'),
    fixtures:(T.calendar?btn('plan',icon('refresh-cw',16)+'重新排赛','outline'):'')+(nonRetired().length>=2?btn('pairing',icon('table-2',17)+'按到场配桌','gold'):''),
    history:btn('export',icon('file-spreadsheet')+'导出全学期','outline'),
    review:(report().n?btn('copyReport',icon('copy',16)+'复制简报','outline'):'')
  };
  const label=tab==='home'?(T.calendar?' · 单循环':''):'';
  return '<div class="titlebar"><div class="heading"><h1>'+headTitles[tab]+'</h1>'+
    '<span class="headingTerm">'+esc(T.name)+label+'</span></div><div class="titleActs">'+(tab==='home'?dateControl():'')+
    (tools[tab]||'')+'</div></div>';
}
function chooseWinner(m,locked){
  const choice=who[m.id]?.side,gs=active(m);
  if(m.closed)return '<div class="closedLine">'+icon('circle-check',17)+'已收桌 · '+gs.length+' 局 · 共 '+gs.length*(T.first+6)+' 分'+(!mobile?btn('reopen','重新开桌','glass',stamp(m)):'')+
    (arena&&!mobile&&gs.length?btn('watchDesk',icon('play',15)+'逐局回放','light',{id:m.id,review:1}):'')+'</div>';
  if(awaitingReceipt())return '<div class="closedLine">'+icon('refresh-cw',16)+' 正在核对上一局，请稍候</div>';
  if(mobile&&(conflict||sessionError))return '<div class="closedLine">'+(conflict?'请先核对待交结果':'本桌链接已失效')+'</div>';
  if(needsDayCheck(m))return '<div class="dayGuard"><strong>这桌记入 '+m.day+'</strong>'+
    '<small>现在是 '+(m.day===state.today?phoneClockDay():state.today)+'。今天新开的桌，请重新扫码。</small>'+
    btn('confirmDate','继续记到 '+m.day,'light',{id:m.id,check:dayCheck(m)})+'</div>';
  if(!choice && gs.length>=4 && !more[m.id]){
    return '<div class="afterFour"><span>'+icon('circle-check',18)+(total(m)[0]===total(m)[1]?'本桌暂时平分':teamName(total(m)[0]>total(m)[1]?m.a:m.b)+' 暂领先 '+Math.abs(total(m)[0]-total(m)[1])+' 分')+'</span>'+
      btn('continue',icon('plus',16)+'再记一局','glass',stamp(m))+btn('closeDesk',mobile?'交表':'收桌'+icon('flag',15),'light',stamp(m),locked?'disabled':'')+'</div>';
  }
  if(choice){
    const t=byId[m[seat(choice)]];
    return '<div class="prompt"><span><b>'+esc(t.name)+'</b> 拿头游，搭档第几？</span>'+btn('backPick',icon('undo-2',15)+'重选','miniText',{id:m.id},a11y('重选头游队 Esc'))+'</div>'+
     '<div class="choices three">'+[2,3,4].map(n=>{
       const code=choice+n;
       return btn('result','<strong>'+partner[n]+'</strong><small>'+scoreLine(code)+'</small>'+
        (!mobile?'<kbd>'+n+'</kbd>':''),'rankChoice '+seat(choice),{...stamp(m),code},a11y(t.name+'头游，搭档'+partner[n]+'，A 比 B '+scoreLine(code)));
     }).join('')+'</div>';
  }
  return '<div class="prompt"><span>哪队拿了头游？</span>'+(gs.length>=4?btn('cancelContinue','取消续局','miniText',stamp(m)):'<span class="progressMarks" aria-label="已完成 '+gs.length+' 局">'+[0,1,2,3].map(i=>'<i class="'+(gs[i]?seat(gs[i].result[0]):'')+'"></i>').join('')+'</span>')+'</div>'+
    '<div class="choices">'+['A','B'].map(s=>btn('winner',icon(s==='A'?'spade':'heart',18)+'<span>'+teamName(m[seat(s)])+(arena?'<small>'+roster(byId[m[seat(s)]])+'</small>':'')+'</span><kbd>'+s+'</kbd>',
        'choose '+seat(s),{...stamp(m),side:s},a11y(byId[m[seat(s)]].name+'拿头游'))).join('')+'</div>';
}
function scoreSide(m,k,value){
  const t=byId[m[k]], key=m.id+k,old=rollBefore[key];rollBefore[key]=value;
  const diff=old!==undefined&&old!==value;
  return '<div class="competitor '+k+'">'+
    '<div class="teamLine">'+sign(k.toUpperCase())+'<b>'+esc(t.name)+'</b></div>'+
    '<div class="names">'+roster(t)+'</div>'+
    '<div class="digitSlot"><div aria-label="'+esc(t.name)+' '+value+' 分" class="scoreNum'+(diff?' pulse':'')+(value>99?' tight':'')+'">'+value+'</div>'+
    (diff?'<span class="scoreDelta">'+(value>old?'+':'')+(value-old)+'</span>':'')+'</div></div>';
}
function fanMarkup(){
  const motion=!mobile&&!dealt&&!minimalMotion();
  if(!mobile)dealt=true;
  return '<div class="fanArt" aria-hidden="true"><img src="'+(motion?'deal.png':'fan.png')+'" alt="" draggable="false"><span class="versus">VS</span></div>';
}
function matchCard(m){
  const [a,b]=total(m), games=active(m), pending=mobile && mobilePending.length>0;
  const verbose=[byId[m.a],byId[m.b]].some(t=>t.name.length>6||t.p1.length+t.p2.length>11);
  const stateLabel=m.closed?'已结算':games.length>=4&&!more[m.id]?'已记 '+games.length+' 局':m.games.length!==games.length?'有效 '+games.length+' 局':'第 '+(games.length+1)+' 局';
  return '<article class="desk '+(arena?'arenaDesk':'felt')+(m.closed?' closed':'')+'" aria-label="'+m.number+' 号桌" data-desk="'+m.id+'">'+
    (arena?arenaArt(m):'<div class="feltBorder" aria-hidden="true"><i></i><i></i><i></i><i></i></div>')+
    '<div class="deskHead"><div class="deskLabel"><span class="deskId">'+pad(m.number)+'</span><span>号桌'+meetingTag(m)+'</span><span class="countTag">'+stateLabel+'</span>'+(arena&&!mobile?scoreStatus(m):'')+'</div>'+
    (mobile?'<span class="sync '+(pending||!connected?'unsynced':'')+'">'+icon(pending||!connected?'clock-3':'check-check',16)+(pending?'待交 '+mobilePending.length+' 局':connected?'已同步':'未连接')+'</span>':
    '<div class="tools">'+undoButton(m)+(arena?((games.length?tool('cinePhoto','image','本桌纪念照'):'')+paperSoundButton())+((!m.closed||games.length)&&!minimalMotion()?tool('replayIntro','play','重播入场镜头并回正视角'):'')+tool('focusTable',focusTable?'x':'maximize-2',focusTable?'退出专注模式 Esc':'专注记分'):'')+(!m.closed?btn('invite',icon('qr-code',17)+'<span>同网记分</span>','miniText',{id:m.id},a11y(m.number+' 号桌手机记分')):'')+tool('deskMenu','ellipsis',m.number+' 号桌选项',{id:m.id})+'</div>')+'</div>'+
    '<div class="scoreZone'+(verbose?' verbose':'')+'">'+scoreSide(m,'a',a)+(arena?viewControl(m):fanMarkup())+scoreSide(m,'b',b)+'</div>'+
    '<div class="playZone">'+chooseWinner(m,pending)+'</div></article>';
}
function deskTabs(ds){
  return '<div class="deskTabs" role="group" aria-label="切换牌桌">'+ds.map(m=>{
    const [a,b]=total(m),side=who[m.id]?.side;
    return btn('seatTab','<span class="tabNumber">'+pad(m.number)+' 桌'+meetingTag(m)+'</span><strong>'+a+'<i>∶</i>'+b+'</strong>'+
      (m.closed?icon('check',14):side?'<span class="waiting" aria-label="正在选搭档名次"></span>':''),
      'deskTab '+(m.id===selected?'on':''),{id:m.id},'aria-pressed="'+(m.id===selected)+'" '+a11y(caseLabel(m)+' '+byId[m.a].name+' 对 '+byId[m.b].name+(m.closed?'，已收桌':side?'，正在记分':'')));
  }).join('')+'</div>';
}
function liveRanking(ds){
  const rows=rank(stats(sideScope==='day'?ds:T.desks));
  const previous=podiumBefore;podiumBefore={};
  const entries=rows.slice(0,8).map(r=>{
    const key=sideScope+r.team.id;
    const changed=previous[key]!==undefined && previous[key]!==r.rank;
    podiumBefore[key]=r.rank;
    return btn('teamView',placement(r.rank)+'<span class="miniTeam"><b>'+esc(r.team.name)+'</b>'+
      '<small>'+r.n+' 局 · '+r.wins+' 胜'+(r.draws?' '+r.draws+' 平':'')+' '+r.losses+' 负</small></span><strong>'+r.points+'</strong>',
      'miniRow'+(changed?' newRank':'')+(r.rank===1?' lead':''),{id:r.team.id});
  }).join('');
  return '<section class="liveRanking"><div class="sectionHead"><h2>积分榜</h2>'+switcher('side',sideScope,[['day','当天'],['term','学期']])+'</div>'+
    (rows.length?'<div class="leaders">'+entries+'</div>'+'<div class="leaderLinks">'+btn('fullRank','完整榜单'+icon('arrow-up-right',16),'bottomLink')+
      btn('project',icon('monitor-up',16)+'大屏展示','bottomLink')+'</div>':
      empty('trophy','等待第一局','有成绩后，排名会自动更新。'))+'</section>';
}
function sideSummary(){
  const all=stats(T.desks), c=checkTotals(T.desks,all);
  return '<section class="seasonInk"><img src="cup.png" alt="" draggable="false">'+
    '<div class="sideEb">'+(T.demo?'体验学期':'学期进度')+'</div>'+
    '<div class="statHero"><strong>'+nonRetired().length+'</strong> 队 <i></i> <strong>'+c.n+'</strong> 局</div>'+
    '<p>'+(T.demo?'示例成绩与真实学期分开':c.n?'累计 '+c.sum+' 分':'等待首场对局')+'</p></section>';
}
function smallRules(){
  return btn('rules','<span>计分规则</span><strong>'+[T.first,3,2,1].join(' · ')+'</strong>'+icon('chevron-right',15),'ruleAccess');
}
function scoreboardLog(m){
  const gs=active(m);
  const canTry=T.demo && !m.closed && !m.games.length;
  return '<section class="scoreLog"><div class="sectionHead"><h2>本桌记录 <span class="nudge">'+gs.length+' 局</span></h2>'+
    '<div class="tools">'+(!m.closed?btn('batch',icon('clipboard-list',15)+'补录','miniText',stamp(m)):'')+
    btn('detail',icon('square-pen',15)+(viewing()||isClub()&&!cloudAdmin()&&m.closed?'本桌明细':'明细与改分'),'miniText',{id:m.id})+
    (!m.closed&&(gs.length<4||more[m.id])?btn('closeDesk',icon('flag',15)+'收桌','miniText',stamp(m)):'')+'</div></div>'+
    (m.games.length?logRows(resultsFor(m).slice(0,8),false,false)+summaryCheck([m],'本桌'):
    '<div class="startHint"><div><b>'+(canTry?'试记一场四局赛':'还没有成绩')+'</b><p>'+(canTry?'榜单含上周的示例成绩。填入四局，看看累计分怎么变。':'选头游队和搭档名次就能记一局，记完会自动保存。')+'</p></div>'+
      (canTry?btn('quickSample','试填 '+pad(m.number)+' 桌四局'+icon('arrow-right',15),'outline',stamp(m)):'')+'</div>')+'</section>';
}
function newSession(){
  const enough=nonRetired().length>=2;
  const planned=!!T.calendar&&enough;
  return '<div class="freshBoard felt"><div class="feltBorder" aria-hidden="true"><i></i><i></i><i></i><i></i></div>'+
   '<img src="fan.png" alt="" draggable="false"><h2>'+(enough?'这一天还没开桌':'组建你的第一桌')+'</h2>'+
   '<p>'+(enough?(planned?'从赛程选择到场队伍，也可以直接指定对手。':'先排出单循环赛程，或手动指定两队。'):'两人一队，先添加两组固定搭档。')+'</p><div class="actions">'+
   (enough?btn('open','手动开桌','glass')+(planned?btn('nav','查看赛程'+icon('arrow-right',16),'light',{to:'fixtures'}):btn('plan','一键排赛','light')):
     btn('bulk','批量建队','glass')+btn('team',icon('plus',16)+'添加队伍','light'))+'</div></div>';
}
function dashboard(){
  if(arena)return arenaDashboard();
  const ds=todayDesks(), m=selectedDesk();
  return (day!==state.today?'<div class="alert dateNotice">'+icon('calendar-days',17)+'你正在查看 '+day+'，新成绩将记在这一天。'+btn('today','切回今天','textBtn')+'</div>':'')+
    '<div class="dashboard"><div class="mainCol">'+(m?deskTabs(ds)+matchCard(m)+scoreboardLog(m):newSession())+
    (ds.length>1&&ds.some(d=>active(d).length)?'<div class="dayLine">'+summaryCheck(ds,'当日全部桌')+btn('todayLogs','所有对局'+icon('arrow-right',15),'miniText')+'</div>':'')+'</div>'+
    '<aside class="statsRail">'+sideSummary()+liveRanking(ds)+smallRules()+'</aside></div>';
}

function fixtureIndex(){
  const key=(a,b)=>[a,b].sort().join('|'), seen=new Map();
  for(const m of T.desks){
    const k=key(m.a,m.b);if(m.closed&&!active(m).length)continue;
    if(!seen.has(k))seen.set(k,[]);
    seen.get(k).push(m);
  }
  return T.calendar.rounds.map(r=>({...r, matches:r.pairs.map(([a,b],i)=>{
    const meetings=seen.get(key(a,b))||[],m=meetings[0],retired=byId[a].retired||byId[b].retired;
    return {a,b,i,m,meetings,retired,ready:!m&&!retired};
  })}));
}
function fixtures(){
  const size=nonRetired().length,c=T.calendar;
  if(!c){
    return '<section class="freshBoard '+(arena?'daylightDraw':'felt')+'"><img src="'+(arena?'clubroom.jpg':'cup.png')+'" alt=""><h2>'+(size<2?'先确定参赛搭档':'安排一轮单循环')+'</h2><p>'+
      (size<2?'至少需要两支在用队伍。':'共 '+size+' 队，'+(size-1+size%2)+' 轮，'+size*(size-1)/2+' 场。每两队恰好交手一次。')+'</p><div class="actions">'+
      (size<2?btn('nav','管理队伍','light',{to:'teams'}):btn('plan',icon('calendar-days',17)+'生成赛程','light'))+'</div></section>';
  }
  const rounds=fixtureIndex();
  if(roundAt<0||activePlan!==c.id){
    const pending=rounds.findIndex(r=>r.matches.some(x=>x.ready||x.m&&!x.m.closed));
    roundAt=pending<0?rounds.length-1:pending;activePlan=c.id;
  }
  const current=rounds[roundAt], all=rounds.flatMap(r=>r.matches), done=all.filter(x=>x.m?.closed).length;
  const ready=current.matches.filter(x=>x.ready);
  const changed=nonRetired().map(t=>t.id).join()!==c.roster.join();
  const teamCell=id=>'<span class="matchTeam"><b>'+teamName(id)+'</b><small>'+roster(byId[id])+'</small></span>';
  return '<section class="drawHead surface"><img src="medal.png" alt=""><div><h2>单循环联赛</h2><p>'+c.roster.length+' 支固定队 · '+rounds.length+' 轮 · 每两队交手一次</p></div>'+
    '<div class="drawTotal"><strong>'+done+' <i>/ '+all.length+'</i></strong><span>场已完成</span><progress max="'+all.length+'" value="'+done+'"></progress></div></section>'+
    (changed?'<div class="alert">在用队伍有变化。重新排赛可更新对阵，已记成绩保留。'+btn('plan','重新排赛','textBtn')+'</div>':'')+
    '<div class="rounds" role="group" aria-label="选择轮次">'+rounds.map((r,i)=>{
      const complete=r.matches.every(x=>x.m?.closed);
      return btn('roundTab',(complete?icon('circle-check',15):'')+'第 '+(i+1)+' 轮<small>'+r.day.slice(5).replace('-',' / ')+'</small>',
      'roundTab'+(roundAt===i?' on':''),{i},'aria-pressed="'+(i===roundAt)+'"');
    }).join('')+'</div>'+
    '<section class="surface fixtureRows"><div class="sectionHead"><h2>第 '+(roundAt+1)+' 轮 <span class="nudge">计划于 '+current.day+' · '+week(current.day)+'</span></h2>'+
    (ready.length?btn('startRound','选择到场队伍'+icon('arrow-right',16),'gold',{i:roundAt}):'')+'</div>'+
    current.matches.map(({a,b,m,retired,meetings})=>{
      const pair=m?(m.a===a?total(m):total(m).reverse()):[];
      return '<div class="fixture">'+teamCell(a)+'<strong class="vsPair">'+(m?pair.join(' ∶ '):'VS')+'</strong>'+teamCell(b)+
       '<div class="matchState">'+(m?'<b>'+(m.closed?'已完成':'记分中')+' · '+active(m).length+' 局</b>'+(meetings.length>1?btn('rematches','共 '+meetings.length+' 场，查看全部','inlineBtn',{id:a,other:b}):'<small>'+m.day+'　'+m.number+' 桌</small>'):'<b>'+(retired?'队伍已停用':current.day<state.today?'待补赛':'待开桌')+'</b>')+'</div>'+
       (m?btn(m.closed?'detail':'locate',m.closed?'明细':'记分','outline',{id:m.id}):retired?'<span></span>':btn('startRound','开桌','outline',{i:roundAt,index:current.matches.findIndex(x=>x.a===a)}))+'</div>';
    }).join('')+(current.bye?'<div class="bye">'+icon('clock-3',16)+'本轮轮空　'+teamName(current.bye)+'</div>':'')+'</section>'+
    '<p class="preface">按两队配对识别已开的牌桌。至少完成一局并收桌才算完成一场。缺席可以补赛，重赛可手动开桌，每局照常累计。</p>';
}
function planDialog(){
  const roster=nonRetired().map(t=>t.id),n=roster.length;
  if(n<2)return show('先添加参赛队伍','<p class="helpText">排赛至少需要两支队伍。</p>'+btn('nav','管理固定搭档','dark wide',{to:'teams'}));
  show(T.calendar?'重新安排单循环赛程':'安排单循环赛程',form('plan',
    '<p class="helpText">'+n+' 支队伍，共 '+(n-1+n%2)+' 轮、'+n*(n-1)/2+' 场。默认每周一轮'+(n%2?'，每队轮空一次':'')+'。开桌时可以改实际日期。</p>'+
    '<label>首轮日期<input type="date" min="2000-01-01" max="9999-12-31" name="day" required value="'+day+'"></label>'+
    (T.calendar?'<p class="hint">将替换当前赛程，保留已开牌桌、成绩和交手记录，自动匹配已完成的对阵。</p>':''),
    T.calendar?'确认重新排赛':'生成赛程',{roster:roster.join(','),prior:T.calendar?.id||''}));
}
function drawDialog(i,only){
  const r=fixtureIndex()[i], picks=r.matches.filter(x=>x.ready);
  show('第 '+(i+1)+' 轮 · 确认到场',form('round',
    '<label>实际比赛日期<input name="day" type="date" min="2000-01-01" max="9999-12-31" value="'+(r.day<state.today?state.today:r.day)+'" required></label>'+
    '<p class="helpText">勾选已经到场的对阵。未勾选的可以以后补赛，不扣分。</p>'+
    '<div class="drawList">'+picks.map(x=>'<label><input type="checkbox" name="pairs" value="'+x.i+'" '+(only===undefined||Number(only)===x.i?'checked':'')+'><span>'+teamName(x.a)+' <small>对</small> '+teamName(x.b)+'</span></label>').join('')+'</div>',
    '确认开桌',{i,calendar:T.calendar.id}));
}

function report(){
  const ds=reportScope==='day'?todayDesks():T.desks, rows=rank(stats(ds)), {n,sum}=checkTotals(ds,rows);
  const title=(reportScope==='term'?T.name+' · 学期简报':day+' · 当日简报');
  const key=JSON.stringify([T.id,reportScope,reportScope==='day'?day:'',T.first,rows.map(s=>[s.team.id,s.team.name,s.points,s.n,s.wins,s.draws,s.firsts,s.days])]);
  if(!rows.length)return {ds,rows,n,title,key,text:''};
  const lead=rows.filter(s=>s.rank===1), best=rank(rows.map(s=>({...s})),'mean').filter(s=>s.rank===1);
  const group=items=>items.slice(0,4).map(s=>s.team.name).join('、')+(items.length>4?'等 '+items.length+' 队':'');
  const counts=rows.map(s=>s.n),low=Math.min(...counts),high=Math.max(...counts);
  const gap=rows[0].points-rows[1].points;
  const text=title+'\n'+rows.length+' 队打完 '+n+' 局，共 '+sum+' 分。'+group(lead)+'以 '+lead[0].points+' 分'+(lead.length>1?'并列第一。':'领跑，领先第二名 '+gap+' 分。')+
    '\n'+(low===high?'每队均打了 '+low+' 局。':'各队出场 '+low+' 至 '+high+' 局，比较总分时也要考虑出勤。')+
    group(best)+'的局均净胜分'+(best.length>1?'并列':'')+'最高，为 '+signed(best[0].margin/best[0].n)+'。'+(low<4?'有队伍还没打满四局，暂时不宜据此判断实力。':'');
  return {ds,rows,n,sum,title,key,text};
}
function outcomeChart(data){
  const results=data.ds.flatMap(active),options=[2,3,4];
  return '<section class="surface outcomes"><div class="sectionHead"><h2>头游的搭档</h2><span class="nudge">'+data.n+' 局</span></div>'+
    options.map(i=>{
      const amount=results.filter(g=>Number(g.result[1])===i).length;
      return '<div class="outcome"><span>'+partner[i]+'</span><progress value="'+amount+'" max="'+data.n+'"></progress><b>'+amount+' 局</b><small>'+strength(amount/data.n)+'</small></div>';
    }).join('')+'<p class="hint">每局两队合计 '+(T.first+6)+' 分。搭档每提前一名，头游队多得 1 分，对方少得 1 分。</p></section>';
}
function review(){
  const data=report(), shown=reportResult?.key===data.key, rows=data.rows;
  const controls='<div class="reviewControls">'+switcher('reportScope',reportScope,[['term','学期累计'],['day','单日']])+(reportScope==='day'?dateControl():'')+'</div>';
  if(!data.n)return controls+advisorPanel(false)+'<section class="surface">'+empty('chart-line','还没有可复盘的成绩','记完一局后会自动生成本地简报。',btn('nav','回到牌桌','dark',{to:'home'}))+'</section>';
  const max=Math.max(...rows.map(s=>Math.abs(s.margin/s.n)),1);
  return controls+advisorPanel(true)+'<div class="reviewGrid"><div><section class="surface reviewCard">'+
    '<div class="sectionHead"><h2>赛况简报</h2><span class="nudge">本机生成</span></div>'+
    '<p class="reviewText">'+esc(data.text.split('\n').slice(1).join('\n'))+'</p>'+summaryCheck(data.ds,'积分核对')+'</section>'+
    '<section class="surface performance"><div class="sectionHead"><h2>总分与局均表现</h2>'+btn('fullStats','看榜单'+icon('arrow-up-right',15),'miniText')+'</div>'+
    '<div class="perfRow hdr"><span>队伍</span><span>出场</span><span>总分</span><span>局均净胜分</span><span></span></div>'+
    rows.map(s=>{
      const v=s.margin/s.n;
      return btn('teamView','<b>'+esc(s.team.name)+'</b><span>'+s.n+' 局</span><strong>'+s.points+'</strong><span class="marginPlot"><i class="'+(v<0?'negative':'positive')+'" style="width:'+Math.abs(v/max)*50+'%"></i></span><span>'+signed(v)+'</span>','perfRow',{id:s.team.id});
    }).join('')+'<p class="hint">中线为 0。每局多得 1 分，局均净胜分增加 2 分。点击队名可看交手记录。</p></section></div>'+
    '<div>'+outcomeChart(data)+'<section class="surface aiCard"><div class="sectionHead"><h2>'+icon('sparkle',18)+'AI 战报</h2><span class="nudge">可选</span></div>'+
    (shown?'<p class="reviewText">'+esc(reportResult.text)+'</p><p class="hint">'+esc(reportResult.model)+' 生成，发布前请核对数字。</p>'+btn('copyAI',icon('copy',16)+'复制战报','textBtn'):'<p class="hint">'+(reportResult?'统计范围或成绩已更新。':'')+(isClub()?'联赛管理员可选择 OpenAI 或 DeepSeek。':'在 Mac 上可选择 OpenAI 或 DeepSeek。')+'只发送匿名统计，名次由积分规则决定。</p>')+
    (isClub()?(cloudAdmin()?btn('analyze',icon('sparkle',16)+'生成联赛战报','outline wide',{kind:'overview'},aiBusy?'disabled':''):'<p class="hint">联赛管理员可生成 AI 战报。你可以直接复制按比分计算的赛况简报。</p>'):native?btn('askAI',aiBusy?'战报生成中…':shown?'重新生成':'选择模型与预览数据','outline wide',{},aiBusy?'disabled':''):'<p class="hint">请在 Mac 应用中使用联网战报。</p>')+'</section></div></div>';
}
let reviewPreview=null;
function aiDialog(){
  if(isClub())return analyze('overview');
  if(!native||mobile||aiBusy)return;
  const data=report();
  if(!data.n)return explain('先记下至少一局。');
  const rows=data.rows.map((s,i)=>[i+1,s.rank,s.points,s.n,s.wins,s.draws,s.losses,s.firsts,s.days]);
  reviewPreview={...data,fields:{first:T.first,scope:reportScope,rows}};
  show('生成 AI 战报',form('generate',
    '<p class="helpText">本次用 '+(reportScope==='day'?'单日':'全学期')+'的 '+data.n+' 局生成简报。不会发送队名、成员姓名、日期或逐局记录。</p>'+
    serviceSelect(aiConfig.provider)+keyField(aiConfig.provider)+
    '<details class="payload"><summary>预览发送的统计数据 · '+data.rows.length+' 队</summary><small>头游 '+T.first+' 分，每局共 '+(T.first+6)+' 分</small><pre>编号　名次　总分　局数　胜　平　负　头游　出勤天数　局均分\n'+rows.map(r=>'T'+pad(r[0])+'　'+r.slice(1).join('　')+'　'+fmt(r[2]/r[3])).join('\n')+'</pre></details>'+
    '<p class="hint">点击后将通过网络发送给所选服务商，可能产生 API 费用。临时填写的密钥用后清空，战报只在本次打开期间显示。</p>','发送给 '+providerName[aiConfig.provider]+' 并生成'),'aiDialog');
}
async function aiGenerate(f,values){
  const preview=reviewPreview;
  if(aiBusy||!native||mobile||!preview)return;
  if(preview.key!==report().key)return explain('成绩已变化，请重新打开预览。');
  const {provider,model}=values,key=values.key.trim();
  f.elements.key.value='';values.key='';
  aiBusy=true;dialog.close();render();
  try{
    const reply=await api('native/ai',{provider,model,key,...preview.fields});
    if(preview.key!==report().key)return toast('范围或比分已变动，旧战报未采用。');
    const text=String(reply.text).replace(/T(\d{2,3})(?!\d)/g,(match,n)=>preview.rows[Number(n)-1]?.team.name||match);
    reportResult={key:preview.key,text,model};
    toast('战报已生成，可在联赛复盘中查看。');
  }catch(e){toast(e.status?e.message:'战报未能生成，请检查网络和所选服务商。',true);}
  finally{aiBusy=false;if(tab==='review')render();}
}
async function copyToBoard(text){
  if(!text)throw new Error('暂无内容');
  if(native)return api('native/copy',{text});
  return navigator.clipboard.writeText(text);
}
dialog.addEventListener('close',()=>{
  if(!dialog.open){const input=$('input[type=password]',dialog);if(input)input.value='';reviewPreview=null;}
});

function clearUndo(){
  clearTimeout(undoTimer);lastUndo=null;
  $$('.inlineUndo').forEach(x=>x.remove());
}
function rememberHand(id,v,code){
  const m=getDesk(id),g=m?.games.at(-1);
  if(!g||g.void||g.result!==code||m.version!==v+1||m.closed)return;
  clearUndo();lastUndo={desk:id,version:m.version,game:g.id};
  const pair=points(code);
  $('#announcer').textContent=pad(m.number)+' 桌第 '+m.games.length+' 局已保存，'+pair.join(' 比 ')+'。可以撤销。';
  $('#notice').hidden=true;
  undoTimer=setTimeout(clearUndo,12000);
}
function undoButton(m){
  if(!canUndo()||lastUndo.desk!==m.id)return '';
  return btn('undoHand',icon('undo-2',15)+(mobile?'撤销上一局':'撤销'),'miniText inlineUndo',{},a11y(mobile?'撤销刚记的一局':'撤销刚记的一局 ⌘Z'));
}
function canUndo(){
  if(!lastUndo||!T||mobilePending.length||conflict||sessionError||tab!=='home')return false;
  const m=getDesk(lastUndo.desk);
  return m && !m.closed && m.version===lastUndo.version && m.games.at(-1)?.id===lastUndo.game &&
    (mobile||day===m.day&&selected===m.id);
}
async function leagueAction(action,d,m,el){
  switch(action){
    case 'project':
      $('#notice').hidden=true;projecting=true;showMode=tab==='rank'?scope:sideScope;showOffset=0;rotate=true;
      clearUndo();render();scheduleRotation();window.scrollTo(0,0);break;
    case 'dismissProject':leaveScreen();break;
    case 'compareDay':trendDay=d.day;render();break;
    case 'projectScope':showMode=d.value;showOffset=0;render();scheduleRotation();break;
    case 'cycle':moveScreen(Number(d.step));break;
    case 'rotate':rotate=!rotate;render();scheduleRotation();break;
    case 'trail':navigateHistory(d.id,'',d.day);break;
    case 'archive':await archiveDialog();break;
    case 'saveArchive':await saveArchive();break;
    case 'stored':await previewArchive({stored:$('#saveVersion',dialog).value,term:T.id});break;
    case 'cancelContinue':delete who[m.id];delete more[m.id];render();break;
    case 'seatTab':
      selected=d.id;clearUndo();render();break;
    case 'undoHand':
      if(!canUndo())return clearUndo(),true;
      await write({op:'void',...lastUndo},'已撤销。可从对局记录恢复。',clearUndo);break;
    case 'simulate':
      if(native&&currentInvite?.key){await api('native/phone',{key:currentInvite.key});dialog.close();}
      break;
    case 'plan':planDialog();break;
    case 'roundTab':roundAt=Number(d.i);render();break;
    case 'startRound':drawDialog(Number(d.i),d.index);break;
    case 'locate':day=m.day;selected=m.id;go('home');break;
    case 'reportScope':reportScope=d.value;render();break;
    case 'fullStats':scope=reportScope;order='points';go('rank');break;
    case 'askAI':aiDialog();break;
    case 'copyReport':case 'copyAI':{
      const data=report(),value=action==='copyReport'?data.text:reportResult?.key===data.key?reportResult.text:'';
      if(!value){explain('当前还没有可复制的内容。');break;}
      try{await copyToBoard(value);toast('已复制到剪贴板。');}
      catch{explain('未能复制，请选中文字后手动复制。');}
      break;
    }
    default:return false;
  }
  return true;
}
function submitLeagueForm(mode,f,v){
  const d=f.dataset;
  if(mode==='recover'){void recoverArchive({name:v.name,id:d.id});return true;}
  if(mode==='plan'){
    void write({op:'plan',day:v.day,prior:d.prior||null,roster:d.roster.split(',')},'赛程已生成。',()=>{roundAt=-1;tab='fixtures';});return true;
  }
  if(mode==='round'){
    const pairs=new FormData(f).getAll('pairs').map(Number);
    if(!pairs.length){explain('请至少勾选一组对阵。');return true;}
    void write({op:'round',calendar:d.calendar,round:Number(d.i),day:v.day,pairs},
      '已开 '+pairs.length+' 桌。',()=>{tab='home';day=v.day;selected=T.desks.at(-pairs.length).id;window.scrollTo(0,0);});return true;
  }
  if(mode==='generate'){void aiGenerate(f,v);return true;}
  return false;
}
function scrollToChoice(box,choice){
  if(!box||!choice)return;
  const parent=box.getBoundingClientRect(), target=choice.getBoundingClientRect();
  if(target.left<parent.left)box.scrollLeft+=target.left-parent.left-5;
  if(target.right>parent.right)box.scrollLeft+=target.right-parent.right+5;
}
let renderedTab='', prevStage='';
function render(){
  if(!T)return;
  const before=document.activeElement, lastTab=renderedTab;
  const tracked=before&&root.contains(before)&&before!==root&&before!==document.body;
  const scrollers=['.deskTabs','.rounds','.tableWrap','.rail nav'];
  const offsets=scrollers.map(q=>$(q,root)?.scrollLeft||0);
  prepareScene();
  const stage=mobile?'phone':projecting?'screen':tab+':'+(tab==='home'?selectedDesk()?.id||'':'');
  const page={home:dashboard,fixtures,rank:ranking,history:historyPage,teams:teamsPage,review,unified:SGSLeague.page};
  const html=mobile?(T.unified?SGSLeague.phone():phonePage()):projecting?bigScreen():'<div class="appFrame">'+(arena?arenaNavigation():sidebar())+
    '<main class="page" id="content" tabindex="-1">'+startBar()+networkBar()+(state.warning?'<div role="alert" class="alert recovery">'+icon('circle-alert',18)+esc(state.warning)+'</div>':'')+
    '<div class="bodyPage '+(lastTab!==tab?'arriving':'')+'">'+page[tab]()+'</div></main></div>';
  root.setAttribute('aria-busy','false');
  const art=$('.fanArt img',root);
  root.innerHTML=html;
  SGSLeague.mounted();
  clubPermissions();mountImmersive();mountScene();mountHall();mountBroadcast();
  if(dialog.open&&trial&&$('#trialLive',dialog)?.dataset.rev!==String(state.rev))paintTrial();
  if(tab==='teams'&&!mobile&&!projecting)filterRoster();
  if(lastUndo&&!canUndo())clearUndo();
  if(stage!==prevStage&&lastTab===tab)$('.felt',root)?.classList.add('appear');
  if(stage===prevStage&&art&&$('.fanArt img',root))$('.fanArt img',root).replaceWith(art);
  renderedTab=tab;prevStage=stage;
  scrollers.forEach((q,i)=>{const box=$(q,root);if(box)box.scrollLeft=offsets[i];});
  for(const q of ['.deskTabs','.rounds','.rail nav'])scrollToChoice($(q,root),$(q+' .on,'+q+' .current',root));
  if(tracked&&!dialog.open){
    let replacement=before.id?document.getElementById(before.id):null;
    if(!replacement&&before.dataset.action){
      const attrs=Object.keys(before.dataset).filter(k=>k!=='v');
      replacement=$$('[data-action]',root).find(x=>attrs.every(k=>before.dataset[k]===x.dataset[k]));
    }
    if(!replacement&&['winner','result','backPick','continue'].includes(before.dataset.action))
      replacement=$('.choices button,.afterFour button',root);
    replacement?.focus({preventScroll:true});
    if(replacement&&before.id==='findTeam')replacement.setSelectionRange(before.selectionStart,before.selectionEnd);
  }
}
if(native)window.sgsScorebookReady=()=>Boolean(T&&state&&root.querySelector('.appFrame #content .bodyPage')||
  !T&&!clubSwitching&&root.querySelector('.clubCover [data-action="clubLocal"]'));
if(native)window.sgsUpdateStatus=()=>{
  if(cloudUnsent||safeStorage(clubPending)||safeStorage(previousReceipt)||mobilePending.length||SGSLeague.hasReceipt())return 'pending';
  if(busy||syncing||aiBusy||clubSwitching||receiptBusy)return 'busy';
  if(dialog.open||document.querySelector('[data-action="backPick"]'))return 'editing';
  if(projecting||inCinema()||document.body.classList.contains('u-full'))return 'presenting';
  if(!T||!state)return document.querySelector('.clubCover,.boot [data-action="retry"],.boot [data-action="clubRetry"]')?'offline':'loading';
  if(state.lan)return 'sharing';
  return 'ready';
};
window.sgsCommand=command=>{
  if(!T||mobile||dialog.open||busy)return;
  if(inCinema()||isClub()&&clubBlocked(command,{}))return;
  if(command==='project'&&!projecting&&tab==='unified')return SGSLeague.action({action:'un-screen'});
  if(command==='project'&&!projecting)return void leagueAction('project',{});
  if(command==='help')return clubGuide();
  if(command==='scene'&&!projecting)return sceneAction('scene',{});
  if(projecting)leaveScreen();
  if(Object.hasOwn(headTitles,command))go(command);
  else if(command==='open')tab==='unified'?SGSLeague.action({action:'un-choose'}):openTable();
  else if(command==='export')void exportXlsx();
  else if(command==='backup')void archiveDialog();
  else if(command==='apiSettings')void apiSettings();
  else if(command==='rules')tab==='unified'?SGSLeague.action({action:'un-rules'}):rules();
  else if(command==='undo'&&canUndo())$('[data-action=undoHand]')?.click();
};
document.addEventListener('keydown',e=>{
  if(!T||inCinema()||e.defaultPrevented||e.repeat||e.isComposing||dialog.open||busy||e.altKey)return;
  if(e.target.closest('input,textarea,select,[contenteditable=true]'))return;
  if(e.target.classList.contains('chartDay')&&['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();
    const dates=$$('.chartDay'), i=dates.indexOf(e.target)+(e.key==='ArrowLeft'?-1:1);
    if(dates[i]){
      dates[i].click();
      queueMicrotask(()=>$('.chartDay.selected')?.focus({preventScroll:true}));
    }
    return;
  }
  if(projecting){
    if(e.key==='Escape'){e.preventDefault();leaveScreen();}
    if(showMode==='cast'&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();castStep(e.key==='ArrowLeft'?-1:1);return;
    }
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();moveScreen(e.key==='ArrowLeft'?-1:1);}
    return;
  }
  if(e.metaKey||e.ctrlKey){
    if(!e.shiftKey&&e.key.toLowerCase()==='z'&&canUndo()){e.preventDefault();$('[data-action=undoHand]')?.click();}
    return;
  }
  if(tab!=='home'||viewing())return;
  const k=e.key.toUpperCase(), dest=k==='ESCAPE'?'backPick':/^[AB]$/.test(k)?'winner':/^[234]$/.test(k)?'result':'';
  if(!dest)return;
  const el=$$('.desk [data-action='+dest+']',root).find(b=>!b.disabled&&
   (dest==='backPick'||b.dataset.side===k||b.dataset.code?.at(-1)===k));
  if(el){e.preventDefault();el.click();}
});
startClubOrLocal();
setInterval(()=>refresh(),2300);

async function archiveDialog(){
  if(!canLocalArchive())return;
  const tid=T.id;
  show('本机数据与备份','<div id="backupWait" class="shortHint">正在查找本机副本…</div>');
  const waiting=$('#backupWait',dialog);
  try{
    const data=await api('archive/list',{});
    if(!waiting.isConnected||!dialog.open||!canLocalArchive()||T?.id!==tid)return;
    const versions=data.versions.map(x=>'<option value="'+esc(x)+'">'+(x==='previous'?'上一次修改前':esc(x)+' 首次修改前')+'</option>').join('');
    show('本机数据与备份','<div class="backupState">'+icon('shield-check',22)+'<div><b>'+esc(T.name)+'</b><p>本机自动保存 · '+T.teams.length+' 队 · '+checkTotals(T.desks).n+' 局</p>'+
      (T.unified?'<p>'+individualSummary()+'</p>':'')+'</div></div>'+
      '<p class="helpText">导出的 JSON 包含当前学期的名单、赛程、固定搭档和综合赛记录。可在另一台兼容的桌面版上恢复为独立副本。在线联赛请另行备份。</p>'+
      btn('saveArchive',icon('download',17)+'导出本学期备份','dark wide')+
      '<label class="btn outline wide restoreFile">'+icon('files',17)+'从备份文件恢复<input type="file" accept=".json,application/json" id="archiveFile" aria-label="从备份文件恢复"></label>'+
      '<div class="localBackups"><h3>本机历史副本</h3>'+
      (versions?'<div class="joinControls"><label>恢复当前学期的记录<select id="saveVersion">'+versions+'</select></label>'+btn('stored','预览副本','outline')+'</div>':'<p class="hint">首次修改后会生成自动副本。</p>')+
      '<p class="hint">只恢复所选学期，保留已有学期。备份不含桌码和 API Key。名单包含队员信息，请妥善保管。</p></div>');
  }catch(e){if(waiting.isConnected&&dialog.open)explain(e.message);}
}
async function saveArchive(){
  const button=$('[data-action=saveArchive]',dialog);
  if(!button||button.disabled||!canLocalArchive())return;
  const t=T,name=(t.unified?'SGS 综合赛 · ':'SGS 掼蛋 · ')+t.name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_')+' · '+state.today+'.json';
  button.disabled=true;
  try{
    const file=await api('archive/export',{term:t.id},!native);
    if(!button.isConnected||!dialog.open||!canLocalArchive()||T?.id!==t.id)return;
    if(native){
      const reply=await api('native/save',{base64:file.base64,name});
      if(!reply.done)return;
    }else downloadLocal(file,name);
    if(button.isConnected&&dialog.open)dialog.close();
    toast(native?'已保存学期备份。':'已发起备份下载，请在浏览器中确认保存。');
  }catch(e){if(button.isConnected)explain(e.message);}
  finally{button.disabled=false;}
}
async function previewArchive(body){
  if(!canLocalArchive())return;
  const owner=$('.dialogBody',dialog);
  try{
    const data=await api('archive/preview',body);
    if(!owner.isConnected||!dialog.open||!canLocalArchive())return;
    const base=Array.from(data.name).slice(0,23).join('')+' 副本';
    let name=base,num=2;
    while(state.terms.some(t=>t.name===name))name=base+' '+num++;
    show('确认恢复为新学期',form('recover','<p class="helpText">原学期「'+esc(data.name)+'」'+(data.demo?'为体验数据，恢复后仍属于体验学期。':'的成绩将保留在一个新学期中。')+'</p>'+
      '<div class="batchPreview">'+data.teams+' 队 · '+data.desks+' 桌 · '+data.games+' 局 · 头游 '+data.first+' 分</div>'+
      (data.players!=null?'<div class="batchPreview">综合赛 · '+data.players+' 人 · '+data.matches+' 场 · '+esc(data.phase||'保留原状态')+'</div>':'')+
      field('name','副本名称',name,'','required maxlength="32"')+
      '<p class="hint">固定搭档牌桌恢复为已收桌。需要继续记分时可以重开，并请手机重新扫码。现有成绩和牌桌不会改变。</p>',
      '恢复副本',{id:data.id}));
  }catch(e){if(owner.isConnected&&dialog.open)explain(e.message);}
}
async function recoverArchive(fields){
  if(!canLocalArchive()||busy)return;
  busy=true;bump++;document.body.classList.add('writing');
  try{
    const data=await api('archive/recover',fields);
    if(dialog.open)dialog.close();
    accept(data);tab=T.unified?'unified':'rank';render();window.scrollTo(0,0);toast('已恢复为新学期，原学期保留。');
  }catch(e){explain(e.message);}
  finally{busy=false;document.body.classList.remove('writing');}
}
dialog.addEventListener('change',async e=>{
  if(e.target.id!=='archiveFile'||!canLocalArchive())return;
  const item=e.target.files?.[0];
  if(!item)return;
  e.target.value='';
  if(item.size>24*1024*1024)return explain('请选择 24 MB 以内的 SGS 积分板备份。');
  try{
    const file=new TextDecoder('utf-8',{fatal:true}).decode(await item.arrayBuffer());
    if(e.target.isConnected&&dialog.open)await previewArchive({file});
  }catch{explain('文件无法读取，请重新选择备份。');}
});

function scheduleRotation(){
  clearTimeout(rotateTimer);
  if(projecting&&!['cast','honors'].includes(showMode)&&rotate)rotateTimer=setTimeout(()=>{
    if(!document.hidden&&projecting&&screenData().pages>1)moveScreen(1,false);
    else scheduleRotation();
  },10500);
}
function moveScreen(step,manual=true){
  if(showMode==='honors'||showMode==='cast')return;
  const count=screenData().pages;
  if(count<=1)return;
  showOffset=(showOffset+step+count)%count;
  if(manual)rotate=false;
  render();scheduleRotation();
}
function leaveScreen(){
  projecting=false;clearTimeout(rotateTimer);render();window.scrollTo(0,0);
  $('[data-action=project]',root)?.focus({preventScroll:true});
}
function screenData(){
  const ds=showMode==='term'?T.desks:todayDesks(),tables=showMode==='tables';
  const rows=tables?[...ds].sort((a,b)=>a.number-b.number):rank(stats(ds));
  const size=innerHeight<720?6:8;
  const pages=Math.max(1,Math.ceil(rows.length/size));
  const count=ds.reduce((acc,m)=>acc+active(m).length,0);
  return {ds,tables,rows,count,size,pages};
}
function bigScreen(){
  if(showMode==='honors')return awardScreen();
  if(showMode==='cast'){
    const cast=castScreen();
    if(cast)return cast;
    showMode='tables';showOffset=0;scheduleRotation();
  }
  const {tables,rows,count,size,pages}=screenData();
  showOffset=Math.min(showOffset,pages-1);
  const list=rows.slice(showOffset*size,(showOffset+1)*size),sub=showMode==='term'?'学期总积分':tables?'现场比分':'当日积分';
  const header=tables?['桌号','A 队','比分','B 队','进度']:['排名','双人队','局数','胜 / 平 / 负','总积分'];
  const match=m=>{
    const line='<span>'+pad(m.number)+(meetingTag(m)?'<small>'+meetingTag(m).replace(' · ','')+'</small>':'')+'</span><b>'+teamName(m.a)+'</b><strong>'+total(m).join(' ∶ ')+'</strong><b>'+teamName(m.b)+'</b><span>'+(m.closed?'已收桌':active(m).length+' 局')+'</span>';
    return arena?btn('watchDesk',line,'showLine matchScore castLink',{id:m.id},a11y(caseLabel(m)+' · 查看本桌大屏与回放')):'<div class="showLine matchScore">'+line+'</div>';
  };
  const team=r=>'<div class="showLine '+(r.rank===1?'champion':'')+'">'+placement(r.rank)+'<b>'+esc(r.team.name)+'</b><span>'+r.n+'</span><span>'+r.wins+' / '+r.draws+' / '+r.losses+'</span><strong>'+r.points+'</strong></div>';
  return '<main class="bigScreen'+(arena?' theatreView':'')+'" id="content" tabindex="-1"><header>'+brand()+
    '<div class="screenTools">'+projectionOptions()+
    btn('dismissProject',icon('x',16)+'退出','glass',{},a11y('退出大屏 Esc'))+'</div></header>'+
    '<div class="showGrid"><div class="showIntro">'+(arena?'<img class="theatreCover" src="'+(tables?'clubroom':'medals')+'.jpg" alt="">':'<div class="orb"><img src="'+(tables?'fan':'cup')+'.png" alt=""></div>')+'<div class="introText">'+
    '<span class="showTerm">'+esc(T.name)+'</span><h1>'+sub+'</h1><p>'+(tables?rows.length+' 桌':rows.length+' 支队伍')+'<i></i>'+count+' 局</p></div></div>'+
    '<section class="showTable" aria-label="'+sub+'">'+(list.length?
    '<div class="showLine hdr '+(tables?'matchScore':'')+'">'+header.map(s=>'<span>'+s+'</span>').join('')+'</div>'+list.map(tables?match:team).join(''):
    empty(tables?'spade':'trophy',tables?'等待开桌':'等待首局成绩','记分后这里会自动更新。'))+
    (pages>1?'<div class="pagePicker">'+tool('cycle','chevron-left','上一页',{step:-1})+'<span>'+(showOffset+1)+' / '+pages+'</span>'+
      tool('cycle','chevron-right','下一页',{step:1})+btn('rotate',rotate?'暂停轮播':'自动轮播','glass')+'</div>':'')+'</section></div>'+
    '<footer><span>'+(showMode==='term'?'学期累计':day+' · '+week(day))+(tables?(arena?' · 点一桌进入回放':' · 按桌号显示'):' · 总分相同并列')+'</span>'+
    '<span class="saved '+(connected?'':'lost')+'"><i></i>'+(connected?'实时更新':'已离线 · 显示上次成绩')+'</span><span>头游 '+T.first+'　 二游 3　 三游 2　 末游 1</span></footer></main>';
}
window.addEventListener('resize',()=>{
  if(projecting)render();
});

function rosterIntro(teams){
  const n=teams.filter(t=>!t.retired).length;
  if(!n)return '';
  return '<section class="rosterIntro"><img src="fan.png" alt=""><div><h2>'+n+' 支队伍 · '+(n*2)+' 名队员</h2><p>'+
    (n<2?'再加一对搭档就能开桌。':'两人固定一队，选择队名查看交手和出勤。')+'</p></div>'+
    '<div class="actions">'+(n>=2?btn('open','手动开桌','glass')+(T.calendar?btn('nav','查看赛程'+icon('arrow-right',16),'light',{to:'fixtures'}):btn('plan',icon('calendar-days',16)+'一键排赛','light')):'')+'</div></section>';
}
function clubMark(t){
  const at=T.teams.indexOf(t)%4;
  return '<i class="teamMark suit'+at+'" aria-hidden="true">'+icon(['spade','heart','diamond','club'][at],23)+'</i>';
}
function dailyNumbers(ds,id){
  const map=new Map();
  for(const m of ds){
    const side=m.a===id?0:m.b===id?1:-1;
    if(side<0)continue;
    const [a,b]=total(m), n=active(m).length;
    if(!n)continue;
    const p=map.get(m.day)||{n:0,sum:0};
    p.sum+=side===0?a:b;p.n+=n;
    map.set(m.day,p);
  }
  return map;
}
function teamTrail(id,ds){
  const daily=[...dailyNumbers(ds,id)].sort((a,b)=>b[0].localeCompare(a[0]));
  const high=Math.max(1,...daily.map(x=>x[1].sum));
  return '<div class="detailLabel">按活动日查看 · '+daily.length+' 天</div><div class="teamTrail">'+daily.map(([date,x])=>
    btn('trail','<span>'+date+'</span><progress value="'+x.sum+'" max="'+high+'"></progress><small>'+x.n+' 局</small><b>'+x.sum+' 分</b>'+icon('chevron-right',15),'trailRow',{id,day:date})).join('')+'</div>';
}
function trendPanel(rows){
  const dates=Array.from(new Set(T.desks.filter(m=>active(m).length).map(m=>m.day))).sort();
  if(dates.length<2||rows.length<2)return '';
  const choices=rows.map(s=>s.team);
  if(!choices.some(t=>t.id===trendTeams[0]))trendTeams[0]=choices[0].id;
  if(!choices.some(t=>t.id===trendTeams[1])||trendTeams[1]===trendTeams[0])
    trendTeams[1]=choices.find(t=>t.id!==trendTeams[0]).id;
  const programs=trendTeams.map(id=>{
    const map=dailyNumbers(T.desks,id);let running=0;
    return dates.map(d=>{const session=map.get(d);running+=session?.sum||0;return {running,session};});
  });
  const high=Math.max(...programs.map(p=>p.at(-1).running)), max=Math.ceil(high/10)*10;
  const w=920, len=dates.length, x=i=>Math.round((i+1)*w/len),y=v=>Math.round(157-140*v/max);
  const on=dates.indexOf(trendDay)<0?len-1:dates.indexOf(trendDay);
  const labels=trendTeams.map((id,i)=>{
    const rec=programs[i][on];
    return '<div class="teamSelect tint'+i+'"><span></span><select id="trend-'+i+'" aria-label="对比队伍 '+(i+1)+'" data-index="'+i+'" class="trendSelect">'+
       choices.filter(t=>t.id!==trendTeams[1-i]).map(t=>'<option value="'+t.id+'" '+(t.id===id?'selected':'')+'>'+esc(t.name)+'</option>').join('')+'</select>'+
       '<strong>'+rec.running+' 分</strong><small>'+(rec.session?'当天 +'+rec.session.sum+' 分 · '+rec.session.n+' 局':'当天未参赛')+'</small></div>';
  }).join('');
  const lines=programs.map((p,j)=>'<g class="trace tint'+j+'"><path d="M0 157 '+p.map((rec,i)=>'L'+x(i)+' '+y(rec.running)).join(' ')+'" />'+
    p.map((rec,i)=>'<circle cx="'+x(i)+'" cy="'+y(rec.running)+'" r="'+(i===on?(j===0?6:4):3)+'" '+(rec.session?'':'class="absent"')+'/>').join('')+'</g>').join('');
  return '<section class="surface trendPanel"><div class="sectionHead"><h2>累计积分走势</h2><span class="nudge">'+dates.length+' 个活动日</span></div>'+
    '<div class="trendSelectors">'+labels+'</div><div class="plot"><div class="plotScale"><span>'+max+'</span><span>'+(max/2)+'</span><span>0</span></div>'+
    '<svg viewBox="0 0 920 180" aria-hidden="true" preserveAspectRatio="none">'+[17,87,157].map(v=>'<path class="plotLine" d="M0 '+v+' H920"/>').join('')+
    '<path class="plotNow" d="M'+x(on)+' 10 V163"/>'+lines+'</svg><div class="plotControls">'+dates.map((d,i)=>{
      const location=(i+1)*100/len, start=i===0?0:(i+.5)*100/len;
      const end=i===len-1?'100% + 29px':(i+1.5)*100/len+'%';
      const minor=i%Math.max(1,Math.ceil(len/9))||Math.abs(i-on)*800/len<52;
      return btn('compareDay','','chartDay'+(i===on?' selected':'')+(minor?' minor':''),{day:d},
        a11y('查看 '+d+' 累计分')+' aria-pressed="'+(i===on)+'" style="left:'+start+'%;width:calc('+end+' - '+start+'%)"')+
        '<span aria-hidden="true" style="left:'+location+'%">'+d.slice(5).replace('-','/')+'</span>';
    }).join('')+'</div></div>'+
    '<p class="hint">截至 '+dates[on]+'。选择队伍和日期进行对比，空心点表示当天未参赛。</p></section>';
}
