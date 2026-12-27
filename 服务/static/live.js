'use strict';
// The same board and verified game list drive scoring, display and replay.
let venue=null,reel=null,dismissTimer=0;
const inCinema=()=>!!reel;
const releaseLink='https://github.com/RRRobinnnn/sgs-guandan/releases/latest';
const cinemaButton=()=>btn('cineOpen',icon('play',16)+'<span>招新放映</span>','cineLaunch',{},a11y('全屏招新放映'));
function releaseArena(){
 clearTimeout(dismissTimer);venue?.pause();
 if(reel)stopCinema(false);
 if(!T){venue?.clear();pastSignal=null;memoryPrint=null}
 dismissTimer=setTimeout(()=>{venue?.dispose();venue=null},25000);
}
function liveEvent(name){
 if(venue?.canvas.isConnected)venue.cue(name);
 return true;
}
function liveFrame(dest){
 if(venue?.canvas.isConnected)venue.orbit((dest-16)/16);
 return true;
}
function startCover(){releaseArena();if(!minimalMotion())void window.Tabletop.prepareCamera()}
function mountImmersive(){
 if(reel)return;
 const layer=arena&&$('.arenaDesk .stageSet,.idleStage .stageSet,.castTable .stageSet');
 if(!layer)return releaseArena();
 clearTimeout(dismissTimer);
 const card=$('.arenaDesk'),m=card?(mobile?projected():getDesk(card.dataset.desk)):projecting&&broadcast?getDesk(broadcast.id):null;
 const line=projecting&&m?castLine(m)[broadcast.cursor-1]:null;
 const scores=projecting?[line?.a||0,line?.b||0]:m?total(m):[0,0];
 const sig=m?{id:T.id+':'+m.id,score:scores.join(':')}:null;
 if(sig&&pastSignal?.id===sig.id&&pastSignal.score!==sig.score)playPage();
 pastSignal=sig;
 const config={type:projecting?'cast':card?'desk':'idle',
    id:T.id+':'+(m?.id||'empty'),scores,labels:m?[byId[m.a].name,byId[m.b].name]:['A 队','B 队'],
    quiet:minimalMotion(),focus:!projecting&&m?({'A':-1,'B':1}[who[m.id]?.side]||0):0,frame:(viewIndex-16)/16};
 if(!venue){
   const c=document.createElement('canvas');c.className='venueCanvas';c.setAttribute('aria-hidden','true');
   venue=window.Tabletop.createScorer(c);
 }
 layer.append(venue.canvas);layer.classList.add('realVenue');
 venue.mount(layer,config);
}
function startCinema(){
 if(reel||dialog.open||mobile)return;
 const node=document.createElement('section');node.className='recruitReel';
 node.setAttribute('role','dialog');node.setAttribute('aria-label','SGS 招新放映');node.setAttribute('aria-modal','true');
 node.innerHTML='<div class="reelCanvas"><img src="clubroom.jpg" alt=""><div class="onFilm"></div><video id="cutaway" aria-hidden="true" muted playsinline preload="auto" src="cutaway.mp4"></video></div><div class="reelCrest"><img src="logo.svg" alt="SGS"><span>策略博弈社</span></div>'+
  '<div class="reelText"><div class="reelTag"></div><h1></h1><p></p></div><div class="reelPass">'+qrSVG(releaseLink).replace('本桌手机记分二维码','下载公开版本')+'<b>扫码下载积分板</b><span>入社请联系现场社员</span></div>'+
  '<div class="reelControls">'+btn('cinePlay',icon('still',18),'glass',{},a11y('暂停放映'))+btn('cineReset',icon('rotate-ccw',18),'glass',{},a11y('从头播放'))+
  '<input aria-label="放映进度" type="range" min="0" max="26.99" step="0.01" value="0">'+btn('cineExit',icon('x',16)+'退出','glass',{},a11y('退出放映 Esc'))+'</div>';
 const last=document.activeElement;document.body.append(node);root.inert=true;document.body.classList.add('reelOn');
 reel={node,t:0,at:performance.now(),frame:0,running:!minimalMotion(),part:-1,last,hover:0};
 const macro=$('#cutaway',node);macro.muted=true;
 for(const event of ['loadeddata','seeked','canplay','error'])macro.addEventListener(event,()=>{
  if(reel?.node===node&&!reel.running)drawCutaway(reel.t);
 });
 const wake=()=>{if(!reel)return;node.classList.add('awake');clearTimeout(reel.hover);reel.hover=setTimeout(()=>node.classList.remove('awake'),2600)};
 node.addEventListener('pointermove',wake);node.addEventListener('pointerdown',wake);node.addEventListener('focusin',wake);
 $('input',node).oninput=e=>{if(!reel)return;reel.t=Number(e.target.value);reel.at=performance.now();drawCinema()};
 $('[data-action=cineExit]',node).focus({preventScroll:true});wake();
 if(!native&&node.requestFullscreen)node.requestFullscreen().catch(()=>{});
 venue?.pause();tickCinema(performance.now());
}
function drawCinema(){
 const {node,t,running}=reel;
 const scenes=[
 [0,'01　/　开局','这手，你怎么打？','掼蛋双人联赛'],
 [5,'02　/　搭档','两个人，一支队。','每次出牌，都给搭档留一个机会。'],
 [11,'03　/　示例对局','每一局，都算数。','头游 5　 二游 3　 三游 2　 末游 1'],
 [17,'04　/　示例对局','最后一局，反超。','两人搭档，打完整个学期。'],
 [22,'SGS　/　策略博弈社','来，坐下一起打。','16:30 – 17:10　·　带上你的搭档']
 ];
 const i=scenes.findLastIndex(s=>t>=s[0]);
 if(i!==reel.part){
  reel.part=i;node.dataset.act=String(i);
  const [,tag,title,desc]=scenes[i];
  $('.reelTag',node).textContent=tag;$('h1',node).textContent=title;
  $('p',node).textContent=i===2&&T?desc.replace('5',String(T.first)):desc;
  $('.reelCanvas img',node).src=i===0||i===4?'clubroom.jpg':'afternoon.jpg';
 }
 const span=(scenes[i+1]?.[0]||27)-scenes[i][0],u=t-scenes[i][0];
 const fade=minimalMotion()?1:Math.min(1,Math.max(.02,(u+.15)*1.7),Math.max(.02,(span-u)*2.75));
 const content=$('.reelText',node);content.style.opacity=String(fade);content.style.transform='translateY('+Math.round(16*(1-fade))+'px)';
 node.classList.toggle('paused',!running);$('input',node).value=String(t);
 const button=$('[data-action=cinePlay]',node);
 if(button.dataset.running!==String(running)){
  button.dataset.running=String(running);button.innerHTML=icon(running?'still':'play');
  button.title=running?'暂停放映':'继续放映';button.setAttribute('aria-label',button.title);
 }
 drawFilmBoard(t);drawCutaway(t);
}
function tickCinema(now){
 if(!reel)return;
 if(reel.running&&!document.hidden)reel.t=(reel.t+Math.max(0,Math.min(250,now-reel.at))/1000)%27;
 reel.at=now;drawCinema();
 if(reel.running)reel.frame=requestAnimationFrame(tickCinema);
}
function stopCinema(resume=true){
 if(!reel)return;
 const r=reel;reel=null;clearTimeout(r.hover);cancelAnimationFrame(r.frame);
 if(document.fullscreenElement===r.node)document.exitFullscreen().catch(()=>{});
 const video=$('#cutaway',r.node);video.pause();video.removeAttribute('src');video.load();
 r.film?.dispose();r.node.remove();root.inert=false;document.body.classList.remove('reelOn');
 if(resume){mountImmersive();if(r.last?.isConnected)r.last.focus({preventScroll:true})}
}
function cineAction(action){
 if(action==='cineOpen')return startCinema();
 if(action==='cinePhoto')return snapshotMatch(selectedDesk());
 if(action==='cineSave')return saveMatchPhoto();
 if(action==='cineSound')return togglePaperSound();
 if(action==='cineExit')return stopCinema();
 if(!reel)return;
 if(action==='cinePlay')reel.running=!reel.running;
 if(action==='cineReset')reel.t=0;
 cancelAnimationFrame(reel.frame);reel.at=performance.now();tickCinema(reel.at);
}
document.addEventListener('keydown',e=>{
 if(!reel)return;
 if(e.key==='Escape'){e.preventDefault();stopCinema()}
 else if(e.key===' '&&!e.target.closest('button,input')){e.preventDefault();cineAction('cinePlay')}
});
document.addEventListener('fullscreenchange',()=>{
 if(!reel)return;
 if(document.fullscreenElement===reel.node)reel.full=true;
 else if(reel.full)stopCinema();
});


// The shot is 104 frames, cut to the league clock. Leave the scorer underneath if decoding stalls.
function drawCutaway(t){
 const v=$('#cutaway',reel.node),panel=$('.onFilm',reel.node),u=t-5,span=104/24;
 const active=u>=0&&u<span&&!v.error&&!minimalMotion();
 const advancing=active&&reel.running&&!document.hidden;
 if(!advancing&&!v.paused)v.pause();
 if(!active){v.style.opacity='0';panel.style.opacity='1';return}
 if(v.readyState>0&&!v.seeking&&Math.abs(v.currentTime-u)>(advancing?.16:.045)){
   try{v.currentTime=u}catch{}
 }
 if(advancing&&v.paused&&!reel.starting&&!reel.blocked){
   const current=reel;current.starting=true;
   v.play().catch(e=>{if(e.name!=='AbortError')current.blocked=true}).finally(()=>{current.starting=false});
 }
 const opacity=v.readyState>=2&&!reel.blocked&&Math.abs(v.currentTime-u)<.43?Math.min(1,u*4.5,(span-u)*3.2):0;
 v.style.opacity=String(opacity);panel.style.opacity=String(1-opacity);
}
document.addEventListener('visibilitychange',()=>{
 if(!reel)return;
 reel.at=performance.now();drawCutaway(reel.t);
});
function drawFilmBoard(t){
 const slot=$('.onFilm',reel.node);
 if(t<5||t>=22){
  if(reel.film){reel.film.pause();slot.hidden=true}
  reel.shot=null;
  return;
 }
 const hand=t<9.45?0:t<12.42?1:t<14.75?2:t<17.15?3:4;
 // Both teams have two first finishes. The last hand wins by two under every variant.
 const results=['A2','B2','A3','B2'].slice(0,hand);
 const sum=results.reduce(([a,b],r)=>{const [x,y]=points(r);return [a+x,b+y]},[0,0]);
 const angle=Math.round((t<11?-10:8)*Math.cos((t-5)*.48));
 if(!reel.film){
  const panel=document.createElement('canvas');panel.className='venueCanvas';
  reel.film=window.Tabletop.createScorer(panel);slot.append(panel);
 }
 if(reel.shot!==hand){
  slot.hidden=false;reel.shot=hand;
  reel.film.mount(slot,{id:'sample',scores:sum,labels:['青杉','晚霞'],type:'cast',quiet:minimalMotion(),focus:0,frame:angle/16});
 }else if(!minimalMotion())reel.film.orbit(angle/16);
}
ICONS.rustle='<path d="M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8m3-11q7 7 0 14"/>';
ICONS.silent='<path d="M3 9h4l5-4v14l-5-4H3ZM16 9l6 6m0-6-6 6"/>';
let soundOn=false,foley=null,pastSignal=null;
try{soundOn=localStorage.getItem('sgs/paper')==='yes'}catch{}
function paperSoundButton(){return tool('cineSound',soundOn?'rustle':'silent',soundOn?'关闭翻页声':'开启翻页声')}
function togglePaperSound(){
 soundOn=!soundOn;
 try{localStorage.setItem('sgs/paper',soundOn?'yes':'no')}catch{}
 if(soundOn)primeSound();
 if(soundOn)playPage();
 render();toast(soundOn?'已开启翻页声。':'已关闭翻页声。');
}
// A short, non-musical paper rustle with a softer ring contact. Opt in per device.
function primeSound(){
 if(!soundOn)return;
 try{if(!foley)foley=new (window.AudioContext||window.webkitAudioContext)();if(foley.state==='suspended')void foley.resume()}catch{}
}
function playPage(){
 const a=foley;
 if(!soundOn||!a||a.state!=='running'||document.hidden||minimalMotion())return;
 const length=Math.ceil(a.sampleRate*.39);
 const b=a.createBuffer(1,length,a.sampleRate),wave=b.getChannelData(0);let prev=0;
 for(let i=0;i<length;i++){
  const t=i/a.sampleRate,r=Math.random()-.5;
  const body=Math.exp(-((t-.081)**2)/.0016)*.066+Math.exp(-((t-.153)**2)/.001)*.052+Math.exp(-((t-.259)**2)/.00018)*.12;
  const knock=t>.253?.047*Math.exp(-(t-.253)*56)*Math.sin(2*Math.PI*166*(t-.253)):0;
  prev=.68*prev+.32*r;wave[i]=body*(prev+.2*r)+knock;
 }
 const source=a.createBufferSource();source.buffer=b;source.connect(a.destination);source.start();
}
document.addEventListener('pointerdown',primeSound,{passive:true});
document.addEventListener('keydown',primeSound,{passive:true});
let memoryPrint=null;
async function snapshotMatch(m){
 if(!m||!active(m).length)return;
 const term=T.id,id=m.id,revision=m.version,epoch=cloudEpoch;
 const line=castLine(m),end=line.at(-1),score=[end.a,end.b],labels=[byId[m.a].name,byId[m.b].name];
 const date=m.day,round=m.number,termName=T.name,first=T.first;
 const selectedKey=()=>T?.id===term&&getDesk(id)?.version===revision&&epoch===cloudEpoch;
 show('本桌纪念照','<div class="photoSlot"><span>正在冲印…</span></div><p class="hint">包含桌号、日期、队名和有效局序。保存前请确认适合分享。</p>'+
  '<div class="formBtns">'+btn('cancel','关闭','outline')+btn('cineSave',icon('download',16)+'保存纪念照','gold',{},'disabled')+'</div>','keepsake');
 const slot=$('.photoSlot');memoryPrint=null;
 try{
  const base=new Image();let board;
  if(native){
    const {background,board:raw}=await api('native/match-art',{});
    base.src='data:image/jpeg;base64,'+background;
    board=new Image();board.src='data:image/webp;base64,'+raw;
    await Promise.all([base.decode(),board.decode()]);
  }else{
    base.src='afternoon.jpg';[,board]=await Promise.all([base.decode(),Tabletop.fetchView(16)]);
  }
  if(!slot.isConnected||!dialog.open)return;
  if(!selectedKey())return explain('本桌刚刚更新，请重新生成。');
  const c=document.createElement('canvas');c.width=2160;c.height=1632;c.setAttribute('aria-label',labels.join(' 对 ')+'，'+score.join(' 比 '));
  const g=c.getContext('2d');
  g.fillStyle='#fbf9f1';g.fillRect(0,0,c.width,c.height);
  g.drawImage(base,68,68,2024,924);
  g.save();g.translate(269,161);g.scale(1622,800);Tabletop.drawBoard(g,16,board,score,labels,null,9999);g.restore();
  const draw=(x,y,text,size,weight=500,tint='#263b32',align='left',limit=1900)=>{
    g.fillStyle=tint;g.font=weight+' '+size+'px "Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif';
    g.textBaseline='middle';g.textAlign=align;g.fillText(text,x,y,limit);
  };
  draw(98,1096,labels[0]+'    '+score[0]+' ∶ '+score[1]+'    '+labels[1],73,630,'#233b31','left',1530);
  draw(2060,1096,'第 '+String(round).padStart(2,'0')+' 桌',45,540,'#57695b','right',395);
  draw(99,1190,termName+'    /    '+date+'    /    '+line.length+' 局    /    头游 '+first+' 分',39,460,'#697769','left',1920);
  g.lineWidth=2;g.strokeStyle='#c5c8b7';g.beginPath();g.moveTo(100,1267);g.lineTo(2060,1267);g.stroke();
  const final=line.slice(-8),w=1960/final.length;
  final.forEach((h,i)=>{
    const x=99+i*w;draw(x,1340,'第 '+h.i+' 局',34,480,'#687366');
    draw(x,1409,h.a+' ∶ '+h.b,48,580,'#2d4035','left',w-12);
  });
  draw(98,1539,'SGS    /    策略博弈社',39,600);
  draw(2060,1539,line.length>8?'最近八局累计比分':'逐局累计比分',33,480,'#6b786b','right');
  slot.replaceChildren(c);memoryPrint={c,selectedKey,name:'SGS-'+date+'-'+round+'桌纪念照.png'};
  $('[data-action=cineSave]',dialog).disabled=false;
 }catch{if(slot.isConnected)explain('图片暂未加载完成。请检查连接再试。')}
}
async function saveMatchPhoto(){
 const item=memoryPrint;
 if(!item?.selectedKey()||!item.c.isConnected)return explain('比赛记录已更新，请重新生成。');
 let png;
 try{png=item.c.toDataURL('image/png');if(!png.startsWith('data:image/png;base64,'))throw Error()}
 catch{return explain('无法导出这张照片，请关闭后重新生成。')}
 if(native){
  const r=await api('native/save',{name:item.name,base64:png.split(',')[1]});
  if(r.done)toast('已保存 PNG。');return;
 }
 const link=document.createElement('a');link.download=item.name;link.href=png;
 dialog.append(link);link.click();link.remove();toast('已请求下载纪念照。');
}
dialog.addEventListener('close',()=>{if(!dialog.open)memoryPrint=null});
