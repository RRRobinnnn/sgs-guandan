'use strict';
/* A four-hand scratchpad. Original records are never touched. */
const fourCodes=['A2','A3','A4','B2','B3','B4'];
function trialResult(book,a,b,codes,unit){
  if(a===b||!Number.isInteger(unit)||unit<4||unit>6||codes.length>4||codes.some(c=>!fourCodes.includes(c)))throw Error('invalid trial');
  const row=id=>book.find(v=>v.team.id===id)||{points:0,n:0,rank:0};
  const ra=row(a),rb=row(b),base=[ra.points,rb.points];
  const others=book.filter(v=>v.team.id!==a&&v.team.id!==b);
  const history=[base];
  for(const code of codes){
    const pair=points(code,unit);
    history.push(history.at(-1).map((p,i)=>p+pair[i]));
  }
  const total=history.at(-1),added=total.map((v,i)=>v-base[i]);
  const ranks=total.map((v,i)=>v?1+Number(v<total[1-i])+others.filter(x=>x.points>v).length:0);
  const remaining=4-codes.length;
  let deltas=new Set([total[0]-total[1]]);
  const one=fourCodes.map(c=>{const [x,y]=points(c,unit);return x-y;});
  for(let i=0;i<remaining;i++)deltas=new Set([...deltas].flatMap(d=>one.map(v=>d+v)));
  const margins=[...deltas].sort((x,y)=>x-y);
  const split=ra.n&&rb.n?[
    (ra.n-rb.n)*(ra.points/ra.n+rb.points/rb.n)/2,
    (ra.points/ra.n-rb.points/rb.n)*(ra.n+rb.n)/2
  ]:null;
  return {base,added,total,ranks,remaining,history,margins,split,startRanks:[ra.rank,rb.rank],n:[ra.n,rb.n]};
}
const signedInt=n=>n>0?'+'+n:String(n);
const trialRank=n=>n?'第 '+n+' 名':'未上榜';
let trial=null;
function trialBegin(a,b){
  const activeTeams=nonRetired();
  if(activeTeams.length<2)return explain('请先添加两支在用的固定队。');
  const ids=activeTeams.map(t=>t.id),m=selectedDesk();
  if(!ids.includes(a))a=ids.includes(m?.a)?m.a:ids[0];
  if(!ids.includes(b)||b===a)b=ids.includes(m?.b)&&m.b!==a?m.b:ids.find(t=>t!==a);
  trial={id:T.id,rev:state.rev,a,b,first:T.first,codes:[],rows:rank(stats(T.desks)),teams:activeTeams};
  const selectors=['a','b'].map(k=>'<label><span>'+sign(k.toUpperCase())+'固定队</span><select name="trial-'+k+'">'+
    activeTeams.map(t=>'<option value="'+t.id+'" '+(trial[k]===t.id?'selected':'')+'>'+esc(t.name)+'</option>').join('')+'</select></label>');
  show('四局推演','<div class="trialSetup">'+selectors[0]+btn('trialSwap',icon('arrow-left-right',17),'outline',{},a11y('交换双方和已有推演结果'))+selectors[1]+'</div>'+
    '<div id="trialLive"></div><div class="trialTools">'+
    btn('trialUndo',icon('undo-2',16)+'上一步','outline')+btn('trialClear','重新推演','textBtn')+
    (aiEnabled()&&trial.rows.length?btn('trialExplain',icon('sparkle',16)+'预览 AI 问题','outline'):'')+
    btn('cancel','完成','gold')+'</div>','trialDialog');
  paintTrial();
}
function trialAction(action,d){
  if(mobile)return false;
  if(action==='rehearse'){const m=d.id&&getDesk(d.id);trialBegin(m?.a||d.a,m?.b||d.b);return true}
  if(!trial||!$('#trialLive')||!action.startsWith('trial'))return false;
  if(action==='trialRefresh'){
    const {a,b,id,codes}=trial;
    if(nonRetired().length<2){dialog.close();toast('在用队伍不足两支，推演已关闭。');return true}
    trialBegin(a,b);
    if(id===T.id&&trial.a===a&&trial.b===b){trial.codes=codes;paintTrial()}
    return true;
  }
  if(action==='trialSwap'){
    [trial.a,trial.b]=[trial.b,trial.a];
    trial.codes=trial.codes.map(c=>(c[0]==='A'?'B':'A')+c[1]);
  }else if(action==='trialClear')trial.codes=[];
  else if(action==='trialUndo')trial.codes.pop();
  else if(action==='trialPick'){
    if(trial.codes.length>=4||Number(d.step)!==trial.codes.length)return true;
    trial.codes.push(d.code);
  }else if(action==='trialExplain'){
    if(trial.id!==T.id||trial.rev!==state.rev){paintTrial();return true}
    const {a,b,codes,rows,first}=trial;
    const data=trialResult(rows,a,b,codes,first),ids=T.teams.map(t=>t.id);
    const q='只做假设推演，不要把以下赛果写成实际记录。A 是 '+codeName(ids.indexOf(a)+1)+'，B 是 '+codeName(ids.indexOf(b)+1)+
     '。本学期实际积分 A、B 为 '+data.base.join('、')+' 分。假设下一场同桌打四局，目前试填 '+codes.length+' 局'+
     (codes.length?'（'+codes.map((c,i)=>(i+1)+' 局 '+c[0]+' 头游配'+partner[c[1]]).join('，')+'）':'')+'。其他队分数暂时不变。四局结束时学期积分差 A − B 可以是 '+
     data.margins.join('、')+' 分。';
    analyze('question',false,a,q);
    return true;
  }else return false;
  paintTrial();
  if(action==='trialPick'){
    const next=$('[data-action=trialPick][data-code='+d.code+']:not(:disabled)',dialog)||$('[data-action=trialUndo]',dialog);
    next?.focus({preventScroll:true});
  }
  return true;
}
dialog.addEventListener('change',e=>{
  const name=e.target.name;
  if(!trial||!['trial-a','trial-b'].includes(name))return;
  const key=name.at(-1),other=key==='a'?'b':'a';
  if(e.target.value===trial[other])trial[other]=trial[key];
  trial[key]=e.target.value;trial.codes=[];paintTrial();
});
dialog.addEventListener('close',()=>{if(!dialog.open)trial=null;});
function paintTrial(){
  const view=$('#trialLive',dialog);if(!trial||!view||!dialog.open)return;
  const {a,b,id,rev,codes,rows,first}=trial;
  const changed=id!==T.id||rev!==state.rev;
  view.dataset.rev=String(state.rev);
  const out=trialResult(rows,a,b,codes,first);
  const {total,base,added,ranks,remaining,margins,startRanks,split,n}=out;
  const diff=total[0]-total[1],max=margins.at(-1),min=margins[0];
  const lead=diff===0?'两队持平':(diff>0?'A':'B')+' 领先 '+Math.abs(diff)+' 分';
  const verdict=min>0?'A 必定领先 B':max<0?'B 必定领先 A':min===0&&max===0?'双方积分相同':
      min===0?'A 至少持平':max===0?'B 至少持平':margins.includes(0)?'两队都有机会领先或打平':'双方都能领先，无法打平';
  const side=(k,i)=>{
    $('[name=trial-'+k+']',dialog).value=trial[k];
    return '<div class="forecastSide '+k+'"><small>'+base[i]+' 分 '+(codes.length?'＋ '+added[i]+' 分':'· 当前')+'</small>'+
      '<strong>'+total[i]+'</strong><span>'+trialRank(startRanks[i])+(codes.length?' → '+trialRank(ranks[i]):'')+'</span></div>';
  };
  const choices=letter=>'<div class="trialHand"><b>'+letter+' 头游</b>'+[2,3,4].map(j=>btn('trialPick',
      '<b>'+partner[j]+'</b><span>'+scoreLine(letter+j,first)+'</span>',letter==='A'?'trialA':'trialB',
      {code:letter+j,step:codes.length},(!remaining?'disabled ':'')+a11y(letter+' 头游，搭档'+partner[j]+'，A 比 B '+scoreLine(letter+j,first)))).join('')+'</div>';
  const already=Array.from({length:4},(_,i)=>{
    const c=codes[i];
    return '<li class="'+(c?seat(c[0]):i===codes.length?'current':'')+'"><small>第 '+(i+1)+' 局</small><b>'+(c?c[0]+' 配'+partner[c[1]]:'待选')+'</b></li>';
  }).join('');
  const comparison=split?'<details class="compareSteps"><summary>实际积分差怎么来的？</summary><p>已赛 A '+n[0]+' 局，B '+n[1]+' 局。当前 A − B 为 '+signedInt(base[0]-base[1])+
      ' 分，其中局数差贡献 '+signed(split[0])+' 分，局均差贡献 '+signed(split[1])+' 分。</p>'+
      '<p>局数差 × 两队局均分的平均值 ＋ 局均分差 × 两队局数的平均值 = 总积分差。两项分别取两位小数。</p></details>':'';
  const opened=$('.compareSteps',view)?.open;
  view.innerHTML=(changed?'<div class="trialChanged">积分册已有更新。以下保留打开时的快照。'+btn('trialRefresh','用新成绩重算','miniText')+'</div>':'')+
    '<div class="forecastStage">'+side('a',0)+'<div class="forecastCaption"><small>学期总分 · 仅推演</small><b>'+lead+'</b><span>不记入成绩</span></div>'+side('b',1)+'</div>'+
    '<ol class="trialSequence">'+already+'</ol><div class="trialButtons">'+choices('A')+choices('B')+'</div>'+
    '<div class="trialReadout" aria-live="polite"><b>'+(remaining?'再打 '+remaining+' 局，':'四局后，')+verdict+'</b>'+
      '<span>最终学期分差 A − B '+(margins.length>1?'可为 '+margins.map(signedInt).join('、'):'为 '+signedInt(min))+' 分。</span></div>'+
    '<p class="hint">按头游 '+first+' 分推算。假设两队接着打完四局，其他队积分不变。各分差的出现概率不一定相同。</p>'+comparison;
  if(opened&&$('.compareSteps',view))$('.compareSteps',view).open=true;
  for(const key of ['trialUndo','trialClear'])$('[data-action='+key+']',dialog).disabled=!codes.length;
  const ask=$('[data-action=trialExplain]',dialog);if(ask)ask.disabled=changed||aiBusy;
}
ICONS['arrow-left-right']='<path d="M3 7h17l-5-5m6 15H4l5 5"/>';
