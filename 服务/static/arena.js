'use strict';
// Every view of the wooden scorer is rendered in Cycles and calibrated to its own camera.
ICONS.cube='<path d="M12 2 3 7v10l9 5 9-5V7L12 2Zm0 10L3 7m9 5 9-5m-9 5v10"/>';
ICONS.curtain='<path d="M9 3H3v6m12-6h6v6M9 21H3v-6m12 6h6v-6M3 9l4-2m14 2-4-2"/>';
ICONS.orbit='<path d="M9 9 5 5m4 4L5 12M5 7C13 3 22 7 22 12s-9 8-15 5s-6-7-3-8"/><circle cx="12" cy="12" r="2"/>';
let arena=false,focusTable=false,animationRequested=false,viewIndex=16,dragHandle=null,sceneIdentity='';
const arenaStorage=mobile?'sgs-phone-arena':'sgs-desk-arena';
try{arena=localStorage.getItem(arenaStorage)!=='no';animationRequested=arena&&!mobile}catch{}
let priorScene=null,manualStill=false;
try{manualStill=localStorage.getItem('sgs-arena-stills')==='yes'}catch{}
ICONS.still='<circle cx="12" cy="12" r="9"/><path d="M9 8v8M15 8v8"/>';
const plate=()=> 'afternoon.jpg';
function themeButton(){
  const text=arena?'经典版':'3D 赛场';
  return btn('scene',icon(arena?'layout-dashboard':'cube',17)+'<span>'+text+'</span>',
       'themeButton'+(arena?' classicMode':''),{},'aria-pressed="'+arena+'" '+a11y('切换到'+text));
}
function sceneAction(action,d){
  if(action==='scene'){
    arena=!arena;focusTable=false;viewIndex=16;animationRequested=arena&&!mobile;
    try{localStorage.setItem(arenaStorage,arena?'yes':'no')}catch{}
    render();
    $('#announcer').textContent=arena?'已切到 3D 赛场':'已切到经典版';
    return true;
  }
  if(action==='focusTable'){
    focusTable=!focusTable;render();window.scrollTo(0,0);return true;
  }
  if(action==='replayIntro'){startEntrance();return true}
  if(action==='motion'){
    manualStill=!manualStill;
    try{localStorage.setItem('sgs-arena-stills',manualStill?'yes':'no')}catch{}
    if(dialog.open)dialog.close();
    render();
    toast(manualStill?'动态镜头已关闭。仍可手动转动画面。':'动态镜头已开启。');
    return true;
  }
  return false;
}
function arenaNavigation(){
  return '<header class="arenaBar"><div class="arenaNav">'+
    btn('term',brand()+'<b>'+esc(T.name)+'</b>'+icon('chevron-down',14),'arenaBrand',{},a11y('切换或新建学期'))+
    '<nav aria-label="主导航">'+SGSLeague.nav()+pages.map(([to,symbol],i)=>btn('nav',icon(symbol,17)+'<span>'+headTitles[to]+'</span>',
     'sideNav'+(tab===to?' current':''),{to},(tab===to?'aria-current="page" ':'')+a11y(headTitles[to]+' ⌘'+(i+1)))).join('')+'</nav>'+
    '<div class="arenaUtilities">'+clubButton()+(aiEnabled()?btn('apiSettings',icon('sparkle',17)+'<span>'+(isClub()?'AI 服务':'API 设置')+'</span>','tool apiShortcut',{},a11y('API 设置 ⌘,')):'')+
    tool('rules','book-open','计分规则')+tool('export','download','导出整个学期')+
    (cloudAdmin()?tool('clubFiles','shield-check','在线学期备份与恢复'):native&&!isClub()?tool('archive','shield-check','本机数据与备份'):'')+themeButton()+'</div></div></header>';
}
function arenaDashboard(){
  const ds=todayDesks(),m=selectedDesk();
  const notice=day===state.today?'':'<div class="alert dateNotice">'+icon('calendar-days',17)+'现在查看 '+day+'，新成绩将记在这一天。'+btn('today','切回今天','textBtn')+'</div>';
  const history=ds.length>1&&ds.some(d=>active(d).length)?'<div class="dayLine">'+summaryCheck(ds,'当日全部桌')+btn('todayLogs','查看全部'+icon('arrow-right',15),'miniText')+'</div>':'';
  const head='<div class="stadiumTools"><div class="arenaTables">'+(m?'<h1 class="fieldTitle">牌桌现场 · '+m.number+' 号桌</h1>'+deskTabs(ds):'<h1>牌桌现场</h1>')+'</div>'+
    '<div class="arenaToolsRight">'+cinemaButton()+dateControl()+btn('open',icon('plus',17)+'开新桌','gold')+'</div></div>';
  const emptyStage='<section class="idleStage"><div class="stageSet" aria-hidden="true"><img draggable="false" src="afternoon.jpg" alt=""></div>'+newSession()+'</section>';
  return notice+head+(m?matchCard(m):emptyStage)+
    '<div class="lowerStage"><div class="mainCol">'+(m?scoreboardLog(m)+history:sideSummary())+smallRules()+'</div>'+liveRanking(ds)+'</div>';
}
function arenaArt(){
  return '<div class="stageSet" aria-hidden="true"><img class="stageStill" src="afternoon.jpg" draggable="false" alt=""></div><div class="stageLenses" aria-hidden="true"></div>';
}
function viewControl(m){
  return '<div class="angleControl" tabindex="0" role="slider" aria-label="方向键转动视角，回车键回正" title="点分牌选头游，左右拖动转视角，双击空白处回正" aria-valuemin="-18" aria-valuemax="18" aria-valuenow="'+Math.round((viewIndex-16)*1.125)+'">'+
    '<div>'+icon('chevron-left',15)+'<span>左右拖动转视角</span>'+icon('chevron-right',15)+'</div></div>';
}
function scoreStatus(m){
  const [a,b]=total(m);
  if(!active(m).length)return '';
  const leading=a===b?'双方平分':(a>b?'A 队':'B 队')+(m.closed?'胜出 ':'领先 ')+Math.abs(a-b)+' 分';
  return '<span class="arenaMargin">'+leading+'</span>';
}
function setFrame(index){
  const slider=$('.angleControl');
  if(!slider)return;
  const step=clubWeb?4:1;
  viewIndex=Math.min(32,Math.max(0,Math.round(index/step)*step));
  slider.setAttribute('aria-valuenow',String(Math.round((viewIndex-16)*1.125)));
  liveFrame(viewIndex);
}
function playScene(cue){
  if(!mobile&&arena&&!minimalMotion())liveEvent(cue);
}
function startEntrance(){
  const m=selectedDesk();
  if(m?.closed&&!active(m).length)return;
  setFrame(16);
  playScene(m?.closed?'final':'entrance');
}
function prepareScene(){
  if(mobile||projecting||tab!=='home'||!arena||!selectedDesk())focusTable=false;
  document.body.classList.toggle('arenaMode',arena&&!projecting);
  document.body.classList.toggle('stillScene',arena&&minimalMotion());
  document.body.classList.toggle('arenaFocused',focusTable);
  document.body.classList.toggle('arenaHome',tab==='home'&&arena&&!projecting);
}
function mountScene(){
  const desk=$('.arenaDesk'),id=desk?.dataset.desk||'';
  if(sceneIdentity!==id){sceneIdentity=id;viewIndex=16;dragHandle=null}
  if(!arena){priorScene=null;return}
  const m=desk&&getDesk(id),last=priorScene;
  priorScene=m?{id,closed:m.closed,length:m.games.length,version:m.version}:null;
  if(!m)viewIndex=16;
  if(viewIndex!==16)setFrame(viewIndex);
  if(animationRequested){animationRequested=false;startEntrance();return}
  if(!desk||minimalMotion()||!last||id!==last.id)return;
  if(m.closed&&!last.closed&&active(m).length){playScene('final');return}

}
root.addEventListener('pointerdown',e=>{
  const slider=e.target.closest('.angleControl');if(!slider||e.button!==0||!e.isPrimary)return;
  e.preventDefault();slider.focus({preventScroll:true});slider.setPointerCapture(e.pointerId);
  dragHandle={start:e.clientX,y:e.clientY,from:viewIndex,target:slider,id:e.pointerId,moved:false};
});
root.addEventListener('pointermove',e=>{
  if(dragHandle&&e.pointerId===dragHandle.id){
    if(Math.hypot(e.clientX-dragHandle.start,e.clientY-dragHandle.y)>6)dragHandle.moved=true;
    if(!dragHandle.moved)return;
    const requested=Math.round(dragHandle.from+16*(e.clientX-dragHandle.start)/Math.max(120,dragHandle.target.clientWidth*.57));
    if(requested!==viewIndex)setFrame(requested);
  }
});
root.addEventListener('pointerup',e=>{
  const start=dragHandle;dragHandle=null;
  if(!start||start.id!==e.pointerId||start.moved||!start.target.isConnected)return;
  const side=venue?.hit(e.clientX,e.clientY);
  if(!side)return;
  const pick=$('[data-action="winner"][data-side="'+side+'"]',start.target.closest('.arenaDesk'));
  if(pick&&!pick.disabled&&pick.getClientRects().length)pick.click();
});
for(const name of ['lostpointercapture','pointercancel'])root.addEventListener(name,e=>{
 if(dragHandle?.id===e.pointerId)dragHandle=null;
});
root.addEventListener('dblclick',e=>{if(e.target.closest('.angleControl'))setFrame(16)});
document.addEventListener('keydown',e=>{
  if(!arena||mobile||dialog.open||inCinema()||e.isComposing||e.defaultPrevented)return;
  if(e.key==='Escape'&&focusTable&&!who[selected]){
    e.preventDefault();focusTable=false;render();return;
  }
  if(!e.target.closest('.angleControl'))return;
  if(['ArrowLeft','ArrowRight','Home','End','Enter',' '].includes(e.key)){
    e.preventDefault();
    setFrame(({ArrowLeft:viewIndex-(clubWeb?4:1),ArrowRight:viewIndex+(clubWeb?4:1),Home:0,End:32})[e.key]??16);
  }
});
