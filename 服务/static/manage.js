'use strict';
// Roster corrections retain the pair ID. A new partner always has a new ID.
let rosterQuery='',rosterMode='all', rosterDraft=null;
const normalizeName=s=>String(s||'').normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase();
const duosFor=id=>T.desks.filter(m=>m.a===id||m.b===id);
function meetingTag(m){
  const group=T.desks.filter(x=>x.number===m.number&&x.day===m.day);
  return group.length>1?' · 第 '+(group.findIndex(x=>x.id===m.id)+1)+' 场':'';
}
const caseLabel=m=>m.number+' 号桌'+meetingTag(m);
const matchCount=t=>duosFor(t.id).reduce((n,d)=>n+active(d).length,0);
function memberPanel(){
  if(!cloudAdmin())return '';
  const rows=T.members||[],paired=new Set(T.teams.filter(t=>!t.retired).flatMap(t=>[t.p1,t.p2]).map(normalizeName));
  const players=rows.filter(x=>x.role==='player'),teachers=rows.filter(x=>x.role==='teacher');
  const waiting=players.filter(x=>!paired.has(normalizeName(x.name)));
  const hint=waiting.length>=2?'依次点选两位社员，再确认组队。':waiting.length?'还有一位社员待组队。':players.length?'所有社员均已组队。':'可以先登记姓名，定好搭档再建队。';
  return '<section class="surface memberBook"><div class="memberHead"><h2>社团成员 <small>'+rows.length+' 人</small></h2>'+
    btn('editMembers',rows.length?'编辑名单':'添加成员','outline')+'</div>'+
    '<p>待组队 <b>'+waiting.length+'</b>　已组队 '+(players.length-waiting.length)+'　指导老师 '+(teachers.map(t=>esc(t.name)).join('、')||'未登记')+'</p>'+
    '<div class="memberGrid">'+waiting.map(x=>btn('pickMember',esc(x.name),'memberPick',{index:rows.indexOf(x)},'aria-pressed="false"')).join('')+'</div>'+
    '<p class="hint" aria-live="polite" id="pairHint">'+hint+'</p><small>'+
    (state.publicPlayerNames===true?'本学期名册内的社员姓名和成绩无需登录即可查看。':'访客用社员代号查看名册和成绩。固定搭档的队员姓名对持码成员可见。')+'</small></section>';
}
function pickMember(el){
  if(!cloudAdmin())return;
  const a=$('.memberPick[aria-pressed=true]'),hint=$('#pairHint');
  if(a){
    a.setAttribute('aria-pressed','false');
    hint.textContent='依次点选两位社员，再确认组队。';
    if(a!==el)editDuo('',false,{p1:T.members[a.dataset.index].name,p2:T.members[el.dataset.index].name,name:''});
  }else{
    el.setAttribute('aria-pressed','true');
    hint.textContent='已选 '+el.textContent+'，点选搭档或再点一次取消。';
  }
}
function editMembers(){
  if(!cloudAdmin())return;
  const list=role=>esc((T.members||[]).filter(m=>m.role===role).map(m=>m.name).join('\n'));
  show('编辑社团成员',form('members','<p class="hint">每行一个姓名或昵称，可保留英文名中的空格。已参赛社员请在「综合赛 → 社员」点开战绩后更正姓名，不能直接删除或改为老师。已建固定队保持原样。</p>'+
    (state.publicPlayerNames===true?'<p class="hint">保存后，任何人打开链接都能看到社员姓名。请勿填写学号、班级或联系方式。指导老师姓名不公开。</p>':'')+
    '<label>社员<textarea name="player" spellcheck="false" rows="9">'+list('player')+'</textarea></label>'+
    '<label>指导老师<textarea name="teacher" spellcheck="false" rows="2">'+list('teacher')+'</textarea></label>',
    '保存名单',{rev:state.rev}),'memberEditor');
}
function rosterToolbar(ts){
  if(!ts.length)return '';
  const retired=ts.filter(t=>t.retired).length;
  return '<div class="rosterBar"><label class="nameQuery">'+icon('search',16)+'<input id="findTeam" type="search" autocomplete="off" aria-label="按队名或队员查找" placeholder="搜索队名或队员" value="'+esc(rosterQuery)+'"></label>'+
   (retired?switcher('rosterMode',rosterMode,[['all','全部'],['active','在用'],['retired','停用 '+retired]]):'')+
   '<small id="rosterMatches" aria-live="polite"></small></div>';
}
function filterRoster(){
  const field=$('#findTeam',root);if(!field)return;
  if(!T.teams.some(t=>t.retired))rosterMode='all';
  const q=normalizeName(field.value);let count=0;
  for(const row of $$('.personRow',root)){
    const t=byId[row.dataset.team];
    const shown=(rosterMode==='all'||t.retired===(rosterMode==='retired'))&&
      [t.name,t.p1,t.p2].some(s=>normalizeName(s).includes(q));
    row.hidden=!shown;
    if(shown)count++;
  }
  $('#rosterMatches').textContent=q?'找到 '+count+' 队':'';
  const empty=$('#noRoster');if(empty)empty.hidden=!!count;
}
function editDuo(id,replacing=false,initial=null){
  const t=byId[id]||{},ds=id?duosFor(id):[],live=ds.filter(m=>!m.closed);
  const n=ds.reduce((v,m)=>v+active(m).length,0);
  const pts=stats(ds).find(s=>s.team.id===id)?.points||0;
  const value=initial||(replacing?{p1:t.p1,p2:'',name:''}:t);
  const flags='required maxlength="16" spellcheck="false"';
  const info=id?'<div class="pairPreview">'+clubMark(t)+'<div><b id="pairLabel">'+esc(t.name)+'</b><small>'+
     (replacing?'原队保留 '+n+' 局 · '+pts+' 分':n+' 局 · '+pts+' 分'+(live.length?' · '+live.length+' 桌记分中':t.retired?' · 已停用':''))+
     '</small></div><span>'+icon(replacing?'shuffle':'shield-check',18)+(replacing?'新队 0 分':'保留积分')+'</span></div>':'';
  const inputs=field('name',replacing?'新队名（可选）':'队名（可选）',value.name,'留空后自动使用两位队员的名字','maxlength="36"')+
    '<div class="memberFields">'+field('p1','队员一',value.p1,'姓名或昵称',flags)+
    tool('swapMembers','arrow-down-up','交换两位队员的顺序',{},'swapMembers')+
    field('p2','队员二',value.p2,'姓名或昵称',flags+(replacing?' autofocus':''))+'</div>';
  const note=replacing?'<p class="hint">原队将停用，历史成绩留在原队。为新搭档另建一队，积分从零开始。已排赛程可以稍后重新安排。</p>'+
    (live.length?'<label class="tick sealPair"><input type="checkbox" name="close" required>确认所有手机已同步，同时收起原队的 '+live.length+' 张牌桌</label>':''):
    '<p class="hint">'+(id?'更正姓名会同步到牌桌、历史记录、赛程和成绩表。'+(t.retired?'':'实际换人请使用下方「更换搭档」。'):'同一位队员只能在一支在用队伍。同名可用昵称或班级区分。')+'</p>';
  const body=info+inputs+note;
  const extras=id&&!replacing?'<div class="minorActions">'+
    (!t.retired?btn('replacePair',icon('shuffle',16)+'更换搭档','textBtn',{id}):'')+
    (!ds.length?btn('archiveTeam',icon('minus-circle',16)+'移除队伍','warningText',{id}):
     live.length?btn('locate',icon('arrow-up-right',15)+'回到牌桌','textBtn',{id:live[0].id}):'')+'</div>':
    !id?btn('bulk','一次添加多队'+icon('arrow-right',15),'textBtn'):'';
  show(replacing?'更换搭档':id?'编辑队伍':'添加固定搭档',form(replacing?'replacePair':'team',body,
     replacing?'停用原队并建新队':id?'保存修改':'添加队伍',{id:id||'',before:JSON.stringify(t),rev:state.rev})+extras,'duoEditor');
  const f=$('form',dialog);
  if(replacing)f.linked=live.map(m=>[m.id,m.version]);
  if(!replacing&&id)f.elements.p1.focus({preventScroll:true});
  if(replacing||id)updateDuo(f);
}
function updateDuo(f){
  const {p1,p2,name}=f.elements;
  const value=[p1.value,p2.value].map(x=>x.trim()).filter(Boolean).join(' · ');
  const old=JSON.parse(f.dataset.before||'{}'),label=$('#pairLabel',dialog);
  if(label&&f.dataset.form==='team'){
    const generated=name.value===old.name&&old.name===old.p1+' · '+old.p2;
    label.textContent=(generated?'':name.value.trim())||value||'未命名队伍';
  }
  name.placeholder=value||'留空后自动使用两位队员的名字';
  const err=$('.dialogError',dialog);if(err)err.hidden=true;
}
function individualSummary(){
  if(!T.unified)return '';
  const u=T.unified,unfinished=u.matches.filter(m=>['open','submitted','hold'].includes(m.status)).length;
  return '综合赛 '+u.players.length+' 人 · '+u.matches.length+' 场'+(unfinished?' · '+unfinished+' 场未结算':'');
}
function manageTerm(){
  const games=checkTotals(T.desks).n, live=T.desks.filter(m=>!m.closed).length;
  const counts=nonRetired().length+' 队在用 · '+games+' 局'+(live?' · '+live+' 桌记分中':'');
  show('管理学期','<div class="pairPreview">'+icon('calendar-days',25)+'<div><b>'+esc(T.name)+'</b><small>'+counts+'</small>'+
    (T.unified?'<small>'+individualSummary()+'</small>':'')+'</div></div>'+
    '<div class="stack termManagement">'+[
     ['renameTerm','pencil','修改学期名称'],
     ...(!T.demo&&(T.desks.length||T.unified?.matches.length)?[['restartTerm','rotate-ccw','清空成绩，保留在用名单']]:[]),
     ['archiveTerm','minus-circle','移除这个学期'],
     ['showBin','history','回收站 · '+(state.bin?.length||0)+' 项']
    ].map(([a,i,t])=>btn(a,'<span>'+icon(i)+t+'</span>'+icon('chevron-right',15),'termItem')).join('')+'</div>'+
    '<p class="hint">移除的学期可以在回收站中恢复。其他学期各自独立。</p>'+btn('term',icon('arrow-left',15)+'学期列表','textBtn'));
}
function recycle(){
  const entries=state.bin||[];
  const rows=entries.map(x=>'<li><div><small>'+({term:'学期',desk:'牌桌',team:'队伍'}[x.kind])+' · '+x.when.slice(0,16).replace('T',' ')+(x.games?' · '+x.games+' 局':'')+(x.individual?' · 综合赛 '+x.individual+' 场':'')+'</small><b>'+esc(x.name)+'</b></div>'+
    btn('restoreAsk',icon('rotate-ccw',14)+'恢复','outline',{id:x.id})+'</li>').join('');
  show('回收站',(rows?'<p class="hint">这里保留全部已移除的学期，以及当前学期移除的牌桌和队伍。恢复后固定队牌桌保持收桌，综合赛保留原状态，旧桌码失效。</p><ul class="binList">'+rows+'</ul>':
    empty('history','回收站是空的','移除的牌桌、队伍和学期会出现在这里。'))+btn('manageTerm',icon('arrow-left',15)+'管理学期','textBtn'));
}
function restoreAsk(id){
  const item=state.bin.find(x=>x.id===id);
  if(!item)return recycle();
  const controls={item:id,rev:state.rev};
  if(item.kind==='term'){
    const used=n=>state.terms.some(x=>normalizeName(x.name)===normalizeName(n));
    let name=item.name,i=1;
    while(used(name))name=Array.from(item.name).slice(0,22).join('')+' · 恢复 '+i++;
    return show('恢复学期',form('restoreItem',field('name','学期名称',name,'','required maxlength="32"')+
      '<p class="hint">恢复固定搭档 '+item.games+' 局，牌桌将保持收桌。'+(item.individual?'综合赛 '+item.individual+' 场保留原状态。':'')+'不会覆盖现有学期。</p>','确认恢复',controls));
  }
  return confirmBox(item.kind==='desk'?'恢复牌桌':'恢复队伍','恢复「'+item.name+'」。'+(item.kind==='desk'?'恢复的 '+item.games+' 局会重新计入积分。':'原来的队员和队名会一起恢复。'),'restoreItem','确认恢复',controls);
}
function archiveConfirm(op,id){
  const data={op,rev:state.rev}, t=byId[id],m=getDesk(id);
  let title,body,caption='移入回收站';
  if(op==='archiveTeam'){
    title='移除队伍';data.team=id;data.before=JSON.stringify(t);
    body='移除「'+t.name+'」，两位队员可重新组队。'+(T.calendar?.roster.includes(id)?'未完成的赛程将按剩余队伍重排，已记成绩保留。':'');
  }else if(op==='archiveDesk'){
    title=active(m).length?'移除整桌成绩':'移除牌桌';data.desk=id;data.v=m.version;
    body=m.day+' · '+caseLabel(m)+'，'+byId[m.a].name+' 对 '+byId[m.b].name+'。'+(active(m).length?'本桌 '+active(m).length+' 局将从榜单扣除。':'本桌没有有效成绩。')+'原桌码将失效。';
  }else{
    const reset=op==='restartTerm';
    title=reset?'清空成绩，保留名单':'移除本学期';caption=reset?'确认重新开始':caption;
    body='「'+T.name+'」固定搭档有 '+checkTotals(T.desks).n+' 局，'+T.desks.filter(m=>!m.closed).length+' 桌正在记分。'+
      (T.unified?individualSummary()+'。':'')+
      (reset?'保留在用搭档、计分规则'+(T.members?.length?'、社员名册':'')+(T.unified?'、综合赛名单与评奖场次':'')+'，重新开始。'+
        (state.publicPlayerNames===true?'社员姓名仍会公开显示。':'')+'原学期整体移入回收站。':'这个学期会移入回收站。'+(state.terms.length===1?'将自动建立一个空白学期。':''))+'所有原桌码将失效。';
  }
  confirmBox(title,body+' 可以在「学期 → 回收站」恢复。','archiveConfirm',caption,data,true);
}
function manageAction(action,d,el){
  if(mobile)return false;
  const id=d.id;
  switch(action){
    case 'editMembers':editMembers();break;
    case 'pickMember':pickMember(el);break;
    case 'swapMembers':{
      const f=el.closest('form'),a=f.elements.p1,b=f.elements.p2;
      [a.value,b.value]=[b.value,a.value];updateDuo(f);a.focus();break;
    }
    case 'replacePair':editDuo(id,true);break;
    case 'rosterMode':rosterMode=d.value;render();break;
    case 'resetRoster':rosterQuery='';rosterMode='all';render();$('#findTeam')?.focus();break;
    case 'manageTerm':manageTerm();break;
    case 'showBin':recycle();break;
    case 'renameTerm':show('修改学期名称',form('renameTerm',field('name','学期名称',T.name,'','required maxlength="32" autofocus')+
      '<p class="hint">积分和赛程保持不变，已接入的手机会同步新名称。</p>','保存修改',{before:T.name}));break;
    case 'archiveTeam':case 'archiveDesk':case 'archiveTerm':case 'restartTerm':archiveConfirm(action,id);break;
    case 'archiveConfirm':{
      const fields={op:d.op,rev:Number(d.rev)};
      if(d.before)Object.assign(fields,{team:d.team,before:JSON.parse(d.before)});
      if(d.desk)Object.assign(fields,{desk:d.desk,version:Number(d.v)});
      void write(fields,d.op==='restartTerm'?'已重新开始，原学期可从回收站恢复。':'已移入回收站。',()=>{rosterQuery='';rosterMode='all';clearUndo();});break;
    }
    case 'restoreAsk':restoreAsk(id);break;
    case 'restoreItem':void write({op:action,item:d.item,rev:Number(d.rev)},'已恢复，积分已更新。',()=>{rosterQuery='';rosterMode='all';});break;
    case 'restoreEdit':editDuo(id,false,rosterDraft?.values);break;
    case 'rematches':{
      const meetings=T.desks.filter(m=>[m.a,m.b].includes(id)&&[m.a,m.b].includes(d.other));
      show('两队交手','<div class="stack">'+meetings.map(m=>btn(m.closed?'detail':'locate',
       '<span>'+m.day+' · '+caseLabel(m)+'</span><small>'+total(m).join(' ∶ ')+' · '+(m.closed?'已收桌':'记分中')+'</small>','termItem',{id:m.id})).join('')+'</div>'+
       btn('versus','查看全部交手记录','textBtn',{id,other:d.other}));break;
    }
    case 'again':{
      const m=getDesk(id);openTable(null,m);break;
    }
    default:return false;
  }
  return true;
}
function submitManage(mode,f,values){
  const d=f.dataset;
  if(mode==='members'){
    if(!cloudAdmin())return true;
    const members=['player','teacher'].flatMap(role=>values[role].split(/\r?\n/).map(s=>s.trim()).filter(Boolean).map(name=>({name,role})));
    if(!members.length){explain('请至少保留一位成员。');return true;}
    void write({op:mode,members,rev:Number(d.rev)},'已保存 '+members.length+' 名社团成员。');
  }
  else if(mode==='renameTerm')void write({op:mode,name:values.name,before:d.before},'学期名称已更新。');
  else if(mode==='restoreItem')void write({op:mode,item:d.item,rev:Number(d.rev),name:values.name},'已恢复学期。');
  else if(mode==='replacePair'){
    const {name,p1,p2}=values;
    void write({op:mode,team:d.id,before:JSON.parse(d.before),values:{name,p1,p2},close:!!values.close,linked:f.linked},
     '新组合从 0 分开始，原队历史已保留。',()=>{rosterMode='active';rosterQuery='';tab='teams';},message=>{
       if(!f.isConnected||!dialog.open)return;
       if(!byId[d.id]||byId[d.id].retired){dialog.close();toast('原队已移除或停用，请重新选队。',true);return}
       editDuo(d.id,true,{name,p1,p2});explain(message+' 新搭档的输入已保留。');
     });
  }else return false;
  return true;
}
document.addEventListener('input',e=>{
  const x=e.target;
  if(x.id==='findTeam'){rosterQuery=x.value;filterRoster();}
  if(x.closest('form[data-form=team], form[data-form=replacePair]'))updateDuo(x.form);
});

function clubGuide(){
  if(mobile)return;
  const headings=[
    ['01','开桌前','点学期名，新建正式学期。到「固定搭档」录入名单，每行一队，可写成“队名，队员一，队员二”。学期首局记分后，头游分值锁定。'],
    ['02','按到场配桌','「联赛赛程」可以预排单循环，也能临时勾选到场的队。点「手机记分」，在可信局域网内按桌号切换二维码，每桌只交给一位记分员。'],
    ['03','每局点两次','先点头游队，再点搭档名次。A2 表示 A 队头游、搭档二游，这一局是 '+scoreLine('A2')+'。四局后可收桌或续局。校网不通时记下 A2、B3 等顺序，在桌边菜单按顺序补录。'],
    ['04','下课前核对','先让手机确认已同步，再收桌。总分应等于有效局数 × '+(T.first+6)+'。误记可更正或作废。改队员姓名会保留原分，实际换人用「更换搭档」，新组合从零开始。'],
    ['05','赛后复盘','用「积分榜」查看名次、导出海报。3D 赛场里从大屏的「各桌比分」点一桌回放。联赛复盘可比较出勤、推演四局。AI 单独在 API 设置中配置，发送前可先预览。']
  ];
  headings.push(['06','个人综合赛','到「综合赛」登记公开昵称。选择四局掼蛋或 4 至 8 人德州。多人可同时抽签，德州上下段各发 400。录完后由另一人复核。固定搭档榜独立保留。']);
  const keys=[['⌘ N','开新桌'],['A / B → 2 / 3 / 4','头游与搭档'],['⌘ Z','撤销刚记的一局'],['Esc','重选或退出大屏'],['⌘ 1 至 6','固定搭档联赛'],['⌘ 7','综合赛'],['⌘ J','切换 3D 与经典版'],['⌘ L','大屏展示'],['⌘ ,','API 设置'],['⌘ E','导出 Excel'],['⌘ /','活动指南']];
  show('活动指南与快捷键','<div class="guideCover"><span>掼蛋与德州</span><b>16:30 至 17:10</b><p>固定搭档联赛　/　个人综合赛</p></div>'+
    '<div class="guideBody">'+headings.map(([n,h,t])=>'<section><b>'+n+'</b><div><h3>'+h+'</h3><p>'+t+'</p></div></section>').join('')+'</div>'+
    '<div class="guideKeys">'+keys.map(([k,t])=>'<div><span>'+t+'</span><kbd>'+k+'</kbd></div>').join('')+'</div>'+
    '<div class="formBtns">'+btn('rules','计分规则','outline')+btn('cancel','完成','dark')+'</div>','clubGuide');
}
