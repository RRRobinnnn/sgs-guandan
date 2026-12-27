'use strict';
// Projection follows a single table. A replay cursor can never submit a score.
let broadcast=null,castTimer=null;
function castLine(m){
  let a=0,b=0;
  const games=active(m);
  return games.map((g,i)=>{
    const [x,y]=points(g.result),before=a-b;
    a+=x;b+=y;
    const signNow=Math.sign(a-b);
    const changed=signNow*Math.sign(before)===-1;
    const status=a===b? (before?'双方追平':'双方平分'):
        (a>b?'A':'B')+' 队'+(changed?'反超 ':m.closed&&i===games.length-1?'胜出 ':'领先 ')+Math.abs(a-b)+' 分';
    return {i:i+1,game:g,a,b,x,y,status,changed,movie:x>y?'teal':x<y?'ruby':''};
  });
}
function watchDesk(m,review){
  if(!m)return explain('这张桌已移走，请重新选桌。');
  if(dialog.open)dialog.close();
  clearUndo();clearTimeout(rotateTimer);clearTimeout(castTimer);
  const n=active(m).length;
  projecting=true;showMode='cast';showOffset=0;$('#notice').hidden=true;
  broadcast={id:m.id,term:T.id,version:m.version,codes:active(m).map(g=>g.result),
    live:true,playing:false,cursor:n,closed:m.closed,updated:false,identity:deskFingerprint(m),
    cue:m.closed&&n?'final':'entrance'};
  if(review&&n){
    broadcast.live=false;broadcast.cursor=1;
    broadcast.playing=!minimalMotion()&&n>1;broadcast.cue=castLine(m)[0].movie;broadcast.nextAt=performance.now()+2300;
  }
  render();window.scrollTo(0,0);$('.castExit')?.focus({preventScroll:true});
}
function castSelect(index,play=false){
  if(!broadcast||!projecting||showMode!=='cast')return;
  const b=broadcast,m=getDesk(b.id);
  if(!m||!active(m).length)return;
  const line=castLine(m);
  b.cursor=Math.min(line.length,Math.max(0,index));
  b.playing=play&&b.cursor<line.length;b.live=false;b.updated=false;b.nextAt=performance.now()+2300;
  b.cue=m.closed&&b.cursor===line.length?'final':b.cursor?line[b.cursor-1].movie:'entrance';
  clearTimeout(castTimer);render();
}
function castStep(n){
  if(broadcast)castSelect(broadcast.cursor+n);
}
function broadcastAction(action,d){
  if(!arena||mobile)return false;
  if(action==='watchDesk'){watchDesk(getDesk(d.id),!!d.review);return true}
  const b=broadcast;
  if(!b||!projecting||showMode!=='cast')return false;
  if(action==='castJump')castSelect(Number(d.step));
  else if(action==='castStep')castStep(Number(d.by));
  else if(action==='castMovie'){
    if(b.playing){clearTimeout(castTimer);b.playing=false;render()}
    else if(b.live||b.cursor===b.codes.length)castSelect(1,true);
    else castSelect(b.cursor+1,true);
  }else if(action==='castLive')watchDesk(getDesk(b.id),false);
  else return false;
  return true;
}
function castScreen(){
  const b=broadcast,m=b&&getDesk(b.id);
  if(!m||!arena||T.id!==b.term||deskFingerprint(m)!==b.identity)return '';
  const list=castLine(m),n=list.length,tail=list.at(-1);
  if(b.version!==m.version){
    const single=n===b.codes.length+1&&b.codes.every((v,i)=>v===list[i].game.result);
    const updated=!b.live;
    const cue=m.closed&&!b.closed&&n?'final':single&&tail.game.source!=='补录'?tail.movie:'';
    Object.assign(b,{playing:false,live:true,updated,cursor:n,closed:m.closed,version:m.version,codes:list.map(x=>x.game.result),cue});
    clearTimeout(castTimer);
  }
  const current=list[b.cursor-1],atEnd=b.cursor===n;
  const caption=b.live?(m.closed?'已收桌':'现场比分'):b.playing?'逐局回放':atEnd?'回放结束':'回放暂停';
  const status=!connected?'连接中断 · 显示上次成绩':b.updated?'记录已更新，已回到最新比分':
    !b.live?(b.cursor?'回放第 '+b.cursor+' / '+n+' 局':'开局前 · 共 '+n+' 局'):n?n+' 局 · '+n*(T.first+6)+' 分':'等待首局';
  const pair=(s,t,score,add)=>'<div class="castSide '+s+'"><div>'+sign(s.toUpperCase())+'<b>'+teamName(t)+'</b></div>'+
    '<strong>'+score+'</strong>'+(current?'<small>本局 +'+add+'</small>':'')+'</div>';
  const review=btn('castMovie',icon(b.playing?'still':'play',16)+(b.playing?'暂停':b.live||atEnd?'逐局回放':'继续回放'),'light',{},n?'':'disabled');
  const progress=list.map(row=>{
    const line='第 '+row.i+' 局',a=seat(row.game.result[0]);
    const hint=line+' · '+row.game.result[0]+' 头游配'+partner[row.game.result[1]]+' · 本局 '+row.x+' 比 '+row.y+' · 累计 '+row.a+' 比 '+row.b;
    return btn('castJump','<span>'+line+(row.changed?'<em>反超</em>':row.a===row.b?'<em>平分</em>':'')+'</span><b>'+row.a+' ∶ '+row.b+'</b>'+
      '<small>'+row.game.result[0]+' 头游 · '+partner[row.game.result[1]]+'</small>',
      'castStop '+a+(row.i===b.cursor?' current':''),{step:row.i},a11y(hint)+' aria-pressed="'+(row.i===b.cursor)+'"');
  }).join('');
  const closed=m.closed&&atEnd&&n>0;
  return '<main class="bigScreen castRoom" id="content" tabindex="-1"><header>'+brand()+
    '<div class="screenTools">'+projectionOptions()+btn('dismissProject',icon('x',16)+'退出','glass castExit',{},a11y('退出本桌大屏 Esc'))+'</div></header>'+
    '<section class="castTable"><div class="stageSet" aria-hidden="true"><img src="'+plate(closed)+'" alt=""></div><div class="stageLenses"></div>'+
      '<div class="castLabel"><b>'+esc(caseLabel(m))+'</b><span>'+m.day+'</span><span class="onAir '+(b.live&&connected?'':'paused')+'"><i></i>'+caption+'</span></div>'+
      '<div class="castSides">'+pair('a',m.a,current?.a||0,current?.x)+pair('b',m.b,current?.b||0,current?.y)+'</div>'+
      '<div class="castSign"><b>'+esc(current?.status||'准备开局')+'</b><span>'+esc(status)+'</span></div></section>'+
    '<footer><div class="castTools">'+review+
      btn('castStep',icon('chevron-left'), 'glass',{by:-1},a11y('上一局 ←')+(!b.cursor?' disabled':''))+
      btn('castStep',icon('chevron-right'),'glass',{by:1},a11y('下一局 →')+(atEnd?' disabled':''))+
      (!b.live?btn('castLive',icon('radio',15)+(m.closed?'最终比分':'回到现场'),'glass'):'')+'</div>'+
      '<div class="castRail" role="group" aria-label="按有效局回看累计比分">'+(progress||'<small>各桌手机提交后，这里会自动更新。</small>')+'</div></footer></main>';
}
function mountBroadcast(){
  const b=broadcast;
  if(!projecting||showMode!=='cast'||!b){clearTimeout(castTimer);broadcast=null;return}
  const current=$('.castStop.current'),rail=$('.castRail');
  if(rail&&current)rail.scrollLeft=Math.max(0,current.offsetLeft-(rail.clientWidth-current.offsetWidth)/2);
  if(b.cue){playScene(b.cue);b.cue=''}
  if(b.playing){
    clearTimeout(castTimer);
    castTimer=setTimeout(()=>{
      if(projecting&&showMode==='cast'&&broadcast===b&&b.playing)castSelect(b.cursor+1,true);
    },Math.max(0,b.nextAt-performance.now()));
  }
}
