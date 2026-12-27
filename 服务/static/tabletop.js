/* A real Cycles turntable. Print the score through the same camera projection
   used for the assembled frame. Moving sheets are flexible 3D paper strips. */
(() => {
'use strict';
const lerp=(a,b,v)=>a+(b-a)*v,unit=t=>Math.min(1,Math.max(0,t)),smooth=t=>{t=unit(t);return t*t*(3-2*t)};
const src=i=>'score-'+String(i).padStart(2,'0')+'.webp';
const stock=new Map(),inflight=new Map(),xCenters=[-2.072,-.739,.739,2.072];
const fetchView=idx=>{
 if(stock.has(idx))return Promise.resolve(stock.get(idx));
 if(inflight.has(idx))return inflight.get(idx);
 const job=new Promise((ok,no)=>{
  const image=new Image();image.decoding='async';
  image.onload=()=>{inflight.delete(idx);stock.set(idx,image);
   if(stock.size>10)for(const n of stock.keys()){if(n!==16&&n!==idx){stock.delete(n);break}}
   ok(image);
  };
  image.onerror=()=>{inflight.delete(idx);no(new Error('无法载入计分牌视角。'))};
  image.src=src(idx);
 });
 inflight.set(idx,job);return job;
};
let warm=null,tiles=null,discard=0;
function prepareCamera(){
 if(!window.SGSDolly||matchMedia('(prefers-reduced-motion: reduce)').matches||navigator.connection?.saveData)return Promise.resolve(null);
 clearTimeout(discard);
 // Store decoded sheets only while a camera move is likely. A stationary desk needs just one angle.
 discard=setTimeout(()=>{tiles=null;warm=null},19000);
 if(!warm)warm=Promise.all(Array.from({length:6},(_,i)=>new Promise((resolve,reject)=>{
   const im=new Image();im.decoding='async';
   im.onload=()=>im.decode().then(()=>resolve(im),()=>resolve(im));
   im.onerror=()=>reject(Error('camera'));im.src='dolly-'+i+'.webp';
 }))).then(rows=>tiles=rows).catch(()=>null);
 return warm;
}
const ink='#242f29';
const font='"Helvetica Neue",Helvetica,Arial,"PingFang SC","Microsoft YaHei",sans-serif';
function digits(value){
 const line=String(value).padStart(2,'0'),at=Math.ceil(line.length/2);
 return [line.slice(0,at),line.slice(at)];
}
function printDigit(c,str,w,h,color){
 c.fillStyle=color;c.textAlign='center';c.textBaseline='alphabetic';
 c.font='550 '+Math.round(h*(str.length>1?.66:.835))+'px '+font;
 const fm=c.measureText(str);
 const a=fm.actualBoundingBoxAscent||.63*h,b=fm.actualBoundingBoxDescent||.02*h;
 c.fillText(str,w/2,h*.532+(a-b)/2,w*.83);
}
function printLabel(c,name,w,h){
 const value=String(name||'').trim(),chars=Array.from(value);
 c.fillStyle='#243b33';c.textAlign='center';c.textBaseline='middle';
 c.font='600 '+h*.78+'px '+font;
 if(chars.length>15){
   c.font='600 '+h*.53+'px '+font;
   const i=Math.ceil(chars.length/2);c.fillText(chars.slice(0,i).join(''),w*.5,h*.25,w*.93);
   c.fillText(chars.slice(i).join(''),w*.5,h*.72,w*.93);
 }else c.fillText(value,w*.5,h*.52,w*.935);
}
function through(ctx,corners,w,h,cb){
 const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=corners;
 const a=((x1-x0)+(x2-x3))*.5,b=((y1-y0)+(y2-y3))*.5;
 const c=((x3-x0)+(x2-x1))*.5,d=((y3-y0)+(y2-y1))*.5;
 const x=(x0+x1+x2+x3)*.25-(a+c)*.5,y=(y0+y1+y2+y3)*.25-(b+d)*.5;
 ctx.save();ctx.transform(a/w,b/w,c/h,d/h,x,y);
 cb();ctx.restore();
}
function vertex(m,x,y,z){
 const n=m[12]*x+m[13]*y+m[14]*z+m[15];
 return [.5+.5*(m[0]*x+m[1]*y+m[2]*z+m[3])/n,.5-.5*(m[4]*x+m[5]*y+m[6]*z+m[7])/n];
}
const fronts=new Map();
function pageTexture(side,str,reverse){
 const key=side+':'+str+':'+reverse;
 if(fronts.has(key))return fronts.get(key);
 const el=document.createElement('canvas'),w=336,h=470;el.width=w;el.height=h;
 const c=el.getContext('2d');
 const grad=c.createLinearGradient(0,0,w*.6,h);
 if(reverse){grad.addColorStop(0,'#b7a88d');grad.addColorStop(1,'#f5ecd4')}
 else{grad.addColorStop(0,'#f4eddf');grad.addColorStop(.77,'#ece3d0');grad.addColorStop(1,'#ded3c0')}
 c.fillStyle=grad;c.beginPath();c.roundRect(0,0,w,h,12);c.fill();
 c.lineWidth=1.5;c.strokeStyle='#fff5d34f';c.stroke();
 if(!reverse)printDigit(c,str,w,h,ink);
 c.globalCompositeOperation='destination-out';
 for(const x of [.225,.775]){c.beginPath();c.arc(w*x,h*.072,12,0,2*Math.PI);c.fill()}
 c.globalCompositeOperation='source-over';
 if(fronts.size>17)fronts.delete(fronts.keys().next().value);
 fronts.set(key,el);return el;
}
function movingLeaf(c,frame,i,from,phase){
 const v=unit(phase);
 if(v>=1)return;
 const m=frame.clip,x=xCenters[i],n=25;
 // The holes slide along the two rings as the leaf rises. The free end lags
 // behind the spine, then settles behind the other leaves.
 const a=2*Math.PI*smooth(v),wave=Math.sin(Math.PI*v);
 const ry=-.074-.217*Math.cos(a*.5-.41),rz=2.432+.217*Math.sin(a*.5-.41);
 const shadow=Math.max(0,1-v*2.8);
 if(shadow>0){
  c.save();c.fillStyle='rgba(12,14,10,'+(.36*shadow)+')';c.beginPath();
  for(const [px,py] of frame.leaves[i])c.lineTo(px,py);
  c.closePath();c.fill();c.restore();
 }
 const L=[],R=[],angle=[],low=[];
 for(let k=0;k<=n;k++){
  const d=(k/n-.073)*1.778;
  const rot=a-.44*wave*(k/n)**1.16;
  const y=ry-d*Math.sin(rot),z=rz-d*Math.cos(rot);
  L.push(vertex(m,x-.637,y,z));R.push(vertex(m,x+.637,y,z));angle.push(rot);
  low.push(z<2.47&&a>Math.PI*1.12);
 }
 for(let k=0;k<n;k++){
  if(low[k]&&low[k+1])continue;
  const corners=[L[k],R[k],R[k+1],L[k+1]];
  const back=Math.cos(angle[k]+.11)<0,card=pageTexture(i>=2,from,back);
  const h=card.height/n;
  through(c,corners,card.width,h,()=>{
   c.drawImage(card,0,k*h,card.width,h,0,-.38,card.width,h+.76);
   const power=Math.sin(angle[k]-.18)*wave;
   c.fillStyle=power>0?'rgba(255,242,206,'+(.19*power)+')':'rgba(31,26,18,'+(-.3*power)+')';
   c.fillRect(0,0,card.width,h);
  });
 }
}
function drawBoard(c,view,img,scores,labels,old,elapsed,chosen=0,rate=1,lift=0,raised=null,approach=-1){
 const meta=approach<0?window.SGSFrames[view]:window.SGSDolly[approach];
 const to=scores.flatMap(digits),from=old?.flatMap(digits);
 if(approach<0)c.drawImage(img,0,0,1,1);
 else{
  const h=img.naturalHeight/5;
  c.drawImage(img,0,(approach%5)*h,img.naturalWidth,h,0,0,1,1);
 }
 const phases=[],rest=[];
 for(let i=0;i<4;i++){
   const flip=from&&from[i]!==to[i];
   const raisedHere=raised&&(i<2?raised.side<0:raised.side>0)?raised.amount:0;
   const delay=(i%2===0?46:0)+(raisedHere?0:i>=2?74:53);
   const start=.123*raisedHere;
   let progress=(elapsed*rate-delay)/592;
   if(start)progress=start+(1-start)*Math.max(0,progress);
   phases[i]=flip?progress:1;
   rest[i]=start*(1-smooth(elapsed/242));
   through(c,meta.leaves[i],360,502,()=>{
     printDigit(c,phases[i]<=0?from[i]:to[i],360,502,ink);
     if(chosen&&(chosen<0?i>=2:i<2)){
      c.fillStyle='rgba(35,31,20,'+(.115*lift)+')';c.beginPath();c.roundRect(0,0,360,502,14);c.fill();
     }
   });
 }
 for(let i=0;i<2;i++){
   through(c,meta.names[i],760,80,()=>printLabel(c,labels[i],760,80));
 }
 for(let i=0;i<4;i++){
   if(phases[i]>0&&phases[i]<1)movingLeaf(c,meta,i,from[i],phases[i]);
   else if(lift>0&&chosen&&(chosen<0?i<2:i>=2))movingLeaf(c,meta,i,to[i],.123*lift);
   else if(rest[i]>.001)movingLeaf(c,meta,i,to[i],rest[i]);
 }
}
function createScorer(canvas){
 const ctx=canvas.getContext('2d',{alpha:true});
 let current=null,stage=null,disp=16,want=16,last=null,at=0,raf=0,ready=false,focusAt=0,width=0,height=0;
 let killed=false,raised=null,move=null,onGlass=null;
 const reduced=()=>current?.quiet||matchMedia('(prefers-reduced-motion: reduce)').matches;
 const render=now=>{
   raf=0;
   if(!stage||!stage.isConnected||!current||!stock.size||killed)return;
   const i=stock.has(disp)?disp:16,elapsed=Math.max(0,now-at);
   if(elapsed>726||reduced())last=null;
   if(elapsed>742||reduced())raised=null;
   if(move&&(reduced()||now-move.at>=1000||!move.tiles&&!move.pending))move=null;
   if(move?.pending){
    if(now-move.at<145){schedule();return}
    move=null;
   }
   const idx=move?Math.max(0,Math.min(29,Math.floor((now-move.at)*.03))):-1;
   const img=move?move.tiles[Math.floor(idx/5)]:stock.get(i);if(!img)return;
   onGlass=move?window.SGSDolly[idx]:window.SGSFrames[i];
   const offset=height*.36;
   ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
   ctx.setTransform(width,0,0,height,0,offset);
   const lift=current.focus&&!reduced()?smooth((now-focusAt)/200):0;
   drawBoard(ctx,i,img,current.scores,current.labels,last,elapsed,current.focus,1,lift,raised,idx);
   if(!ready){stage.classList.add('scorerReady');ready=true}
   if(move||last||raised&&elapsed<249||current.focus&&lift<1&&!reduced())schedule();
 };
 function schedule(){if(!raf&&stage)raf=requestAnimationFrame(render)}
 // Background WebKit may suspend its frame clock before the initial image decodes.
 function paintNow(){
  if(!stage||!width||!height||killed)return;
  cancelAnimationFrame(raf);
  if(document.hidden)move=null;
  render(performance.now());
 }
 function resume(){
  if(!document.hidden&&stage&&stage.isConnected)paintNow();
 }
 document.addEventListener('visibilitychange',resume);
 function resize(){
  if(!stage)return;
  const box=stage.getBoundingClientRect(),compact=box.width<670;
  const w=Math.min(box.width*(compact?1.235:1.01),box.height*(current.type==='idle'?1.86:2.22));
  if(!w)return;
  const h=w/2.027972;
  const scale=Math.min(2.35,Math.max(1.2,window.devicePixelRatio||1),2300/w);
  width=Math.round(w*scale);height=Math.round(h*scale);
  if(canvas.width!==width||canvas.height!==Math.round(1.36*height)){canvas.width=width;canvas.height=Math.round(1.36*height)}
  canvas.style.width=w+'px';canvas.style.height=1.36*h+'px';
  canvas.style.left=(box.width-w)*.5+'px';
  const hor=(current.type==='idle'?.516:current.type==='cast'?.508:compact?.57:.536);
  canvas.style.top=(box.height*hor-h*.86)+'px';
  schedule();
 }
 const resizeWatch=new ResizeObserver(resize);
 function changeView(n){
  if(!stage||killed)return;
  n=Math.max(0,Math.min(32,n));
  if(document.querySelector('meta[name="sgs-league"]'))n=Math.round(n/4)*4;
  want=n;
  if(stock.has(n)){disp=n;schedule();return}
  fetchView(n).then(()=>{if(want===n){disp=n;schedule()}}).catch(()=>{if(want===n){disp=16;schedule()}});
 }
 function pause(){cancelAnimationFrame(raf);raf=0;move=raised=onGlass=null;resizeWatch.disconnect();stage=null}
 return {
  canvas,pause,
  mount(el,data){
    const same=current&&current.id===data.id,changed=same&&data.scores.join(':')!==current.scores.join(':');
    const now=performance.now();
    if(same&&current.focus&&(changed||!data.focus)){
     raised={side:current.focus,amount:smooth((now-focusAt)/200)};at=now;
    }
    if(changed){last=current.scores;at=now;if(!current.focus)raised=null}
    if(!same){last=null;raised=null}
    if(!same||changed||data.focus||data.quiet)move=null;
    if(!same||current.focus!==data.focus)focusAt=now;
    current=data;stage=el;ready=false;
    resizeWatch.disconnect();resizeWatch.observe(el);
    changeView(Math.round(data.frame*16)+16);resize();
    if(stock.has(16))paintNow();
    else fetchView(16).then(()=>{if(stage===el)paintNow()}).catch(()=>{el.classList.add('artUnavailable')});
  },
  orbit(amount){move=null;changeView(Math.round(amount*16+16))},
  hit(x,y){
    if(!stage||!ready||!width||!height)return '';
    const box=canvas.getBoundingClientRect(), X=(x-box.left)/box.width, Y=(y-box.top)/box.height*1.36-.36;
    const meta=onGlass||window.SGSFrames[stock.has(disp)?disp:16];
    const inside=quad=>quad.every(([u,v],j)=>{
      const [s,t]=quad[(j+1)%4];return (s-u)*(Y-v)-(t-v)*(X-u)>=0;
    });
    for(let j=0;j<4;j++)if(inside(meta.leaves[j]))return j<2?'A':'B';
    return inside(meta.names[0])?'A':inside(meta.names[1])?'B':'';
  },
  cue(name){
    if(!stage||reduced())return;
    if(name==='entrance'||name==='final'){
      const token=move={at:performance.now(),tiles,pending:!tiles};
      // Optical motion is incidental. Never delay scoring to wait for a slow network.
      prepareCamera().then(sheets=>{
       if(move!==token||killed||!stage)return;
       if(!sheets||performance.now()-token.at>146){move=null;schedule();return}
       token.tiles=sheets;token.pending=false;token.at=performance.now();schedule();
      });
      schedule();
    }
  },
  clear(){last=null;current=null;ctx.clearRect(0,0,canvas.width,canvas.height);canvas.width=0},
  dispose(){document.removeEventListener('visibilitychange',resume);pause();killed=true;current=last=null;canvas.width=0;canvas.remove()}
 };
}
window.Tabletop={fetchView,drawBoard,createScorer,prepareCamera};
})();
