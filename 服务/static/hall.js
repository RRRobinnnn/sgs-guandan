'use strict';
// A podium is a projection of the same ordered rows as the table. A tie is one place.
let showArrival=false,awardScope='term',awardMetric='points',savedPodium=null;
function listFor(who,metric){
  return rank(stats(who==='day'?todayDesks():T.desks),metric);
}
const honorValue=(r,metric)=>metric==='mean'?signed(r.margin/r.n):r.points+' 分';
const honorId=n=>'第'+['','一','二','三'][n]+'名';
const honorTitle=(list,n)=>list.length>1?'并列'+honorId(n):honorId(n);
function honorGroup(rows,n){return rows.filter(r=>r.rank===n)}
function namesOf(list){
  if(!list.length)return '';
  if(list.length>=3)return list[0].team.name+' 等 '+list.length+' 队';
  return list.map(v=>v.team.name).join('、');
}
function podium(rows,metric,stage=false){
  if(!rows.length)return '';
  const places=[2,1,3].map(n=>{
    const group=honorGroup(rows,n);
    const title=honorTitle(group,n);
    const holder='podPlace site'+n;
    if(!group.length)return '<div class="'+holder+' emptyPlace"><span>'+(rows.length<n?'虚位以待':'因并列空缺')+'</span></div>';
    const value=honorValue(group[0],metric),label=namesOf(group),all=group.map(t=>t.team.name).join('、');
    const desc=title+' · '+all+' · '+(metric==='mean'?'局均净胜分 ':'')+value;
    return btn('honorGroup','<b>'+esc(label)+'</b><strong>'+value+'</strong>',holder+(group.length>1?' tied':''),
      {n},a11y(desc+' · 查看详情'));
  }).join('');
  return '<section class="podiumArt'+(stage?' grand':'')+'" aria-label="积分榜前三名"><img class="podiumImage" width="2172" height="724" src="medals.jpg" alt="">'+
    '<div class="podSlots">'+places+'</div></section>';
}
function openPodiumGroup(n){
  const list=honorGroup(listFor(projecting?awardScope:scope,projecting?awardMetric:order),n);
  if(!list.length)return;
  if(list.length===1)return teamView(list[0].team.id);
  show(honorTitle(list,n)+' · '+list.length+' 支队伍',
    '<div class="stack">'+list.map(r=>btn('teamView','<span><b>'+esc(r.team.name)+'</b><small>'+roster(r.team)+'</small></span><strong>'+
      honorValue(r,projecting?awardMetric:order)+'</strong>'+icon('chevron-right',15),'termItem podiumItem',{id:r.team.id})).join('')+'</div>');
}
function enteringHonors(){
  if(!arena||mobile)return;
  if(!projecting){
    awardScope=tab==='rank'?scope:sideScope;
    awardMetric=tab==='rank'?order:'points';
  }else if(showMode!=='honors'){
    awardScope=showMode==='day'?'day':'term';awardMetric='points';
  }
  clearUndo();clearTimeout(rotateTimer);showOffset=0;
  $('#notice').hidden=true;
  showMode='honors';projecting=true;showArrival=!minimalMotion();
  render();window.scrollTo(0,0);
  $('.hallExit')?.focus({preventScroll:true});
}
function hallAction(action,d){
  if(!arena||mobile)return false;
  if(action==='honorGroup')openPodiumGroup(Number(d.n));
  else if(action==='honors')enteringHonors();
  else if(action==='playHonors')awardMovie();
  else if(action==='skipHonors')finishCeremony();
  else if(action==='projectScope'&&d.value==='honors')enteringHonors();
  else return false;
  return true;
}
function projectionOptions(){
  const options=[['term','学期榜'],['day','当日榜'],['tables','各桌比分']];
  if(arena)options.push(['honors','颁奖台']);
  return switcher('projectScope',showMode,options);
}
let awardFinish=0;
function finishCeremony(){
  clearTimeout(awardFinish);
  const owner=$('.awardScreen.rolling');
  if(!owner)return;
  owner.classList.remove('rolling');
  if(document.activeElement===$('.skipCeremony',owner))$('.hallExit',owner)?.focus({preventScroll:true});
}
function awardMovie(){
  if(!arena||!projecting||showMode!=='honors'||minimalMotion()||mobile)return;
  const owner=$('.awardScreen');if(!owner||!$('.podiumArt.grand',owner))return;
  finishCeremony();
  owner.classList.add('rolling');
  awardFinish=setTimeout(finishCeremony,2820);
}
function mountHall(){
  if(!showArrival)return;
  showArrival=false;
  if(projecting&&showMode==='honors')awardMovie();
}
function awardScreen(){
  const rows=listFor(awardScope,awardMetric);
  const matches=rows.reduce((sum,r)=>sum+r.n,0)/2;
  const title=awardScope==='day'?day+' · 当日':'学期';
  const metric=awardMetric==='mean'?'局均净胜分榜':'总积分榜';
  const groups=[2,1,3].map(n=>{
    const list=honorGroup(rows,n);
    return '<div class="honorDetail site'+n+'"><small>'+honorTitle(list,n)+'</small>'+
      (list.length?list.map(r=>'<div><b>'+esc(r.team.name)+'</b><span>'+roster(r.team)+'</span></div>').join(''):'<div class="vacancy">'+(n<=rows.length?'并列顺延':'暂无队伍')+'</div>')+'</div>';
  }).join('');
  return '<main class="bigScreen awardScreen" id="content" tabindex="-1"><header>'+brand()+
    '<div class="screenTools">'+projectionOptions()+btn('dismissProject',icon('x',16)+'退出','glass hallExit',{},a11y('退出颁奖台 Esc'))+'</div></header>'+
    '<section class="awardStage"><div class="awardTitle"><p>'+esc(T.name)+(T.demo?' · 示例':'')+'</p><h1>'+title+metric+'</h1></div>'+
    (rows.length?podium(rows,awardMetric,true)+'<div class="honorDetails">'+groups+'</div>':
       empty('trophy','等待首局成绩','记分后将自动显示获奖队伍。'))+'</section>'+
    '<footer><span>'+rows.length+' 支队伍 · '+matches+' 局'+((awardScope==='day'?todayDesks():T.desks).some(d=>!d.closed)?' · 暂列':'')+'</span>'+
    '<span class="saved '+(connected?'':'lost')+'"><i></i>'+(connected?'实时更新':'已离线 · 显示上次成绩')+'</span>'+
    (rows.length&&!minimalMotion()?btn('playHonors',icon('play',15)+'重播颁奖','glass replayCeremony')+btn('skipHonors','跳过动画','glass skipCeremony'):'')+'</footer></main>';
}

ICONS.image='<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m4 18 5-5 3 3 5-7 4 5"/><circle cx="8" cy="8" r="1.4"/>';
let sheet=null,graphic=null;
const perPoster=12;
const sheetTitle=(a)=> (a.scope==='day'?a.day+' · 当日':'学期')+(a.order==='mean'?'局均净胜分榜':'总积分榜');
const posterName=(a,r)=>a.hide?codeName(a.ids.indexOf(r.team.id)+1):r.team.name;
function posterAction(action,d){
  if(mobile)return false;
  if(action==='poster')void previewPoster();
  else if(action==='savePoster')void storePoster();
  else if(action==='posterStep'&&sheet){
    sheet.page=Math.min(sheet.pages-1,Math.max(0,sheet.page+Number(d.step)));paintPoster();
  }else return false;
  return true;
}
dialog.addEventListener('close',()=>{if(!dialog.open){sheet=null;graphic=null;}});
dialog.addEventListener('change',e=>{
  if(e.target.id==='posterHide'&&sheet){sheet.hide=e.target.checked;paintPoster()}
});
async function previewPoster(prior=null){
  const rows=listFor(scope,order);
  if(!rows.length)return explain('至少完成一局才能生成成绩海报。');
  const hide=prior?.hide??rows.some(({team:t})=>[t.p1,t.p2].some(n=>t.name.includes(n)));
  const pages=Math.ceil(rows.length/perPoster),page=Math.min(pages-1,prior?.page??0);
  graphic=null;
  const a=sheet={rows,scope,order,day,first:T.first,term:T.name,id:T.id,rev:state.rev,ids:T.teams.map(t=>t.id),
    hide,page,pages,n:rows.reduce((v,r)=>v+r.n,0)/2,demo:T.demo};
  show('成绩海报','<div class="posterToolbar"><label class="tick"><input id="posterHide" type="checkbox" '+(hide?'checked':'')+'>只显示队号，隐藏队名和学期名</label>'+
    (a.pages>1?'<div class="posterPager">'+tool('posterStep','chevron-left','上一张海报',{step:-1})+'<span id="posterNumber"></span>'+tool('posterStep','chevron-right','下一张海报',{step:1})+'</div>':'')+
    btn('savePoster',icon('download',15)+'保存 PNG','gold',{},'disabled')+'</div>'+
    '<div class="posterPaper"><div id="posterLoad" role="status">正在排版…</div><canvas aria-label="'+esc(sheetTitle(a))+'，'+a.rows.length+' 队，'+a.n+' 局" hidden></canvas></div>'+
    '<p class="hint">保存当前预览，不会自动发送。'+(a.pages>1?'每张最多 12 队，按页保存。':'')+'导出前请检查队名中是否含有姓名。</p>','posterPreview');
  if(prior)explain('保存前有新记录，已刷新预览。请核对后再次点保存。');
  try{
    const image=new Image();
    if(native){
      const {base64}=await api('native/award-art');
      if(!base64)throw Error();
      image.src='data:image/jpeg;base64,'+base64;
    }else image.src='medals.jpg';
    await image.decode();
    if(sheet!==a||!dialog.open)return;
    graphic=image;paintPoster();
  }catch{if(sheet===a&&dialog.open){const note=$('#posterLoad');if(note)note.textContent='图片未能加载，请稍后重新打开。'}}
}
function paintPoster(){
  const a=sheet,canvas=$('canvas',dialog);
  if(!a||!canvas||!graphic)return;
  const start=a.page*perPoster,chunk=a.rows.slice(start,start+perPoster),W=2160,H=1260+112*chunk.length;
  canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d'),gold='#735221',muted='#596859',ivory='#203c30';
  function rect(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h)}
  function label(value,x,y,size,color=ivory,align='left',weight=580,limit=1560){
    const str=String(value);
    const font=v=>weight+' '+v+'px -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif';
    ctx.font=font(size);
    const width=ctx.measureText(str).width;
    if(width>limit)ctx.font=font(Math.max(28,size*limit/width));
    ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillText(str,x,y,limit);
  }
  rect(0,0,W,H,'#faf9f1');
  label('SGS    /    掼蛋双人联赛',100,91,45,gold,'left',730);
  label((a.hide?'策略博弈社':a.term)+(a.demo?'   ·   示例数据':''),2060,91,43,'#445c4e','right',520,1330);
  label(sheetTitle(a),98,202,82,ivory,'left',710,1480);
  label(a.rows.length+' 队    /    '+a.n+' 局',2060,211,46,muted,'right',610,456);
  ctx.drawImage(graphic,88,290,1984,661);
  for(const [n,x,top,color] of [[2,482,869,ivory],[1,1080,869,ivory],[3,1678,869,ivory]]){
    const group=honorGroup(a.rows,n);
    const title=!group.length?(a.rows.length<n?'虚位以待':'因并列空缺'):
        group.length===1?posterName(a,group[0]):group.length+' 队并列';
    const txt=title+(group.length?'   ·   '+honorValue(group[0],a.order):'');
    ctx.save();ctx.fillStyle='#fffdf2f5';ctx.beginPath();ctx.roundRect(x-262,821,524,96,13);ctx.fill();
    label(txt,x,top,n===1?48:44,color,'center',650,480);
    ctx.restore();
  }
  const cols=[143,246,1077,1410,1734,2014];
  const aligns=['center','left','right','right','right','right'];
  const heads=['名次','固定队','局数','胜 / 平 / 负','局均净胜','总积分'];
  heads.forEach((name,i)=>label(name,cols[i],1053,37,muted,aligns[i],520));
  rect(90,1103,1980,2,'#a2ab9890');
  chunk.forEach((r,i)=>{
    const y=1161+i*112,medal=['',gold,'#395340','#685337'][r.rank];
    if(medal)rect(92,y-48,1976,96,medal+'0b');
    label(pad(r.rank),cols[0],y,47,medal||muted,'center',710,90);
    const name=posterName(a,r);
    if(Array.from(name).length>17){
      const parts=Array.from(name),cut=Math.ceil(parts.length/2);
      [parts.slice(0,cut),parts.slice(cut)].forEach((p,j)=>label(p.join(''),cols[1],y-21+j*43,37,ivory,'left',600,682));
    }else label(name,cols[1],y,46,ivory,'left',630,682);
    label(r.n,cols[2],y,43,ivory,'right',530,141);
    label(r.wins+' / '+r.draws+' / '+r.losses,cols[3],y,41,ivory,'right',530,300);
    label(signed(r.margin/r.n),cols[4],y,46,a.order==='mean'?gold:ivory,'right',640,278);
    label(r.points,cols[5],y,51,a.order==='points'?gold:ivory,'right',730,238);
    rect(90,y+55,1980,1,'#34501421');
  });
  rect(94,H-134,1972,2,'#cdb68a44');
  label('头游 '+a.first+' 分     二游 3 分     三游 2 分     末游 1 分',98,H-70,37,muted,'left',500);
  label('同分并列    ·    '+(a.page+1)+' / '+a.pages,2062,H-70,36,muted,'right',520,555);
  $('#posterLoad').hidden=true;canvas.hidden=false;$('[data-action=savePoster]',dialog).disabled=false;
  for(const b of $$('[data-action=posterStep]',dialog))b.disabled=Number(b.dataset.step)<0?!a.page:a.page===a.pages-1;
  const num=$('#posterNumber',dialog);if(num)num.textContent=(a.page+1)+' / '+a.pages;
}
async function storePoster(){
  const a=sheet,b=$('[data-action=savePoster]',dialog),canvas=$('canvas',dialog);
  if(!b||b.disabled||!a||!canvas||!graphic)return;
  if(a.rev!==state.rev||a.id!==T.id){
    if(a.id!==T.id)return explain('学期已切换，请重新打开成绩海报。');
    return previewPoster(a);
  }
  b.disabled=true;
  try{
    const png=canvas.toDataURL('image/png');
    if(!png.startsWith('data:image/png;base64,'))throw Error();
    const name='SGS 掼蛋 · '+sheetTitle(a)+(a.pages>1?' · 第'+(a.page+1)+'页':'')+'.png';
    if(!native){
      const item=document.createElement('a');item.download=name;item.href=png;
      dialog.append(item);item.click();item.remove();toast('已请求下载这张海报。');return;
    }
    const result=await api('native/save',{name,base64:png.split(',')[1]});
    if(result.done){
      if(a.pages===1&&dialog.open&&a===sheet)dialog.close();
      toast('海报已保存到 Mac。');
    }
  }catch{explain('海报未能保存，请检查所选文件夹。')}
  finally{b.disabled=false}
}
