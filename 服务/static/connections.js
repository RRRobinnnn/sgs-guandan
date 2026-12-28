'use strict';
// Show one code at a time. Activity is independent of the revision of the scorebook.
const deskFingerprint=m=>JSON.stringify([m.day,m.number,m.a,m.b]);
const liveOn=date=>T.desks.filter(d=>d.day===date&&!d.closed).sort((a,b)=>a.number-b.number);
const phoneState=id=>state.activity?.[id]||'waiting';
const statusWord=id=>({recent:'近期有响应',quiet:'暂未响应',waiting:'等待扫码'})[phoneState(id)];
function connectionCount(){
  if(tab==='unified'&&T.unified){
    const active=T.unified.matches.filter(m=>['open','submitted'].includes(m.status));
    const responding=active.filter(m=>phoneState('u.'+T.id+'.'+m.id)==='recent').length;
    return '综合赛 · '+responding+' / '+active.length+' 桌近期有响应';
  }
  const ds=liveOn(day),recent=ds.filter(m=>phoneState(m.id)==='recent').length;
  return ds.length?'所选日期 · '+recent+' / '+ds.length+' 桌近期有响应':'所选日期暂无进行中的牌桌';
}
function connectionBar(){
  const desks=liveOn(day),m=desks.find(d=>d.id===selected)||desks[0];
  return '<div class="lanBar">'+icon('wifi',16)+'<span>手机接入已开启</span><span class="roomSummary">'+connectionCount()+'</span>'+
    (m&&tab!=='unified'?btn('invite','各桌接入'+icon('chevron-right',15),'textBtn',{id:m.id}):'')+btn('networkOff','关闭接入','textBtn')+'</div>';
}
function phoneLabel(m){
  return '<span class="linkPulse" data-pulse="'+m.id+'" data-level="'+phoneState(m.id)+'"><i></i>'+statusWord(m.id)+'</span>';
}
function stationIndex(m,ds){
  return '<aside class="stationIndex"><div><b>'+m.day+'</b><small>'+ds.length+' 桌</small></div>'+
    '<div class="stationRows" role="group" aria-label="选择要显示桌码的牌桌">'+ds.map(d=>{
      const label=pad(d.number)+' 号桌';
      const name=byId[d.a].name+' / '+byId[d.b].name;
      return btn('invite','<span><b>'+label+'</b>'+phoneLabel(d)+'</span>'+
        '<span class="stationDuo">'+esc(name)+'</span><small data-progress="'+d.id+'">'+deskProgress(d)+'</small>',
        'stationRow'+(m.id===d.id?' picked':''),{id:d.id},a11y(label+' '+name)+' aria-pressed="'+(m.id===d.id)+'"');
    }).join('')+'</div><p>最近 12 秒收到记分页请求即显示有响应。锁屏也可能暂停更新，请在手机上确认已同步。</p></aside>';
}
const deskProgress=d=>active(d).length+' 局　'+total(d).join(' ∶ ');
function inviteUI(){
  if(!currentInvite)return;
  const {key,id,ips,lan,fingerprint,tid}=currentInvite,m=getDesk(id), hash='/#table='+key;
  if(!m||m.closed||tid!==T.id||deskFingerprint(m)!==fingerprint){
    dialog.close();currentInvite=null;toast('本桌信息已更新，请重新打开手机记分。',true);return;
  }
  const ds=liveOn(m.day);
  const url=lan+hash, local=location.origin+hash;
  const list=ips.map(ip=>'<option value="'+esc(ip)+'" '+(lan.startsWith('http://'+ip+':')?'selected':'')+'>'+esc(ip)+'</option>').join('');
  const setup=ips.length?'<div class="joinControls"><label>Mac 局域网地址<select id="lanIP">'+list+'</select></label>'+
    btn('enable',icon('wifi',16)+(lan?'切换地址':'开启手机接入'),'dark')+'</div>':'<p class="hint">未找到可用的局域网地址。连接同一个 Wi-Fi 后重新打开。</p>';
  const qr=lan?'<div class="qrFrame">'+qrSVG(url)+'</div><p class="scanHint">连接同一 Wi-Fi，用系统相机扫码。只给本桌记分员。</p><div class="joinTools">'+
    btn('copy',icon('copy',16)+'复制链接','textBtn')+btn('renewCode',icon('refresh-cw',15)+'换本桌码','textBtn')+
    btn('networkOff','关闭全部接入','textBtn')+'</div>'+
    (ips.length>1?'<details><summary>切换局域网地址</summary><p class="hint">切换后，所有手机都要重新扫码。请先确认每桌已同步。</p>'+setup+'</details>':''):
    '<p class="helpText">每桌用一部手机记分。持有链接的人可以查看和更正本桌成绩，请只在可信局域网中开启。使用 AI 无需开启手机接入。</p>'+setup;
  const fallback='<div class="inviteSim">'+(native?btn('simulate',icon('smartphone',17)+'在 Mac 上模拟本桌手机'+icon('external-link',15),'outline wide'):'<a href="'+esc(local)+'" rel="noopener noreferrer" class="btn outline wide" target="_blank">'+icon('monitor',17)+'在 Mac 上模拟本桌手机'+icon('external-link',15)+'</a>')+
    '<p class="hint">若校园网不允许设备互访，先在手机上记下 A2、B3 等顺序，再回到 Mac '+btn('batch','补录','inlineBtn',stamp(m))+'。</p></div>';
  show(caseLabel(m)+' · 手机记分','<div class="joinStation">'+(lan?stationIndex(m,ds):'')+
    '<section class="stationDetail"><div class="inviteNames">'+sign('A')+teamName(m.a)+'<span> / </span>'+sign('B')+teamName(m.b)+'</div>'+
    qr+fallback+'</section></div>',lan?'phoneRoom':'inviteOne');
  const picked=$('.stationRow.picked',dialog);
  if(picked)picked.scrollIntoView({block:'nearest'});
}
function syncConnections(){
  if(!state||mobile)return;
  const summary=$('.roomSummary',root);
  if(summary&&summary.textContent!==connectionCount())summary.textContent=connectionCount();
  if(!dialog.open||!currentInvite||!$('.joinStation',dialog))return;
  const {id,tid,fingerprint,lan}=currentInvite,m=getDesk(id);
  if(!m||tid!==T.id||m.closed||deskFingerprint(m)!==fingerprint)return inviteUI();
  if(!lan)return;
  const ds=liveOn(m.day),rows=$$('.stationRow',dialog);
  if(ds.length!==rows.length||ds.some((d,i)=>d.id!==rows[i].dataset.id||
      byId[d.a].name+' / '+byId[d.b].name!==$('.stationDuo',rows[i]).textContent))return inviteUI();
  for(const d of ds){
    const pulse=$('[data-pulse="'+d.id+'"]',dialog);
    if(pulse.dataset.level!==phoneState(d.id)){
      pulse.dataset.level=phoneState(d.id);pulse.lastChild.nodeValue=statusWord(d.id);
    }
    const count=$('[data-progress="'+d.id+'"]',dialog);
    if(count.textContent!==deskProgress(d))count.textContent=deskProgress(d);
  }
  const supplement=$('[data-action=batch]',dialog);
  if(supplement)supplement.dataset.v=String(m.version);
}
function renewConfirm(){
  const d=currentInvite&&getDesk(currentInvite.id);
  if(!d||d.closed)return explain('本桌已收桌。');
  currentInvite.version=d.version;
  show('更换 '+caseLabel(d)+' 的桌码','<p class="confirmText">旧链接会立即失效，其他桌不受影响。请先核对手机待交结果，Mac 已记 '+active(d).length+' 局，比分 '+total(d).join(' ∶ ')+'。</p>'+
    '<div class="formBtns">'+btn('invite','返回','outline',{id:d.id})+btn('renewNow','已核对，换本桌码','dark')+'</div>','compact');
}
async function renewCode(button){
  const old=currentInvite;
  if(!old||!old.lan)return;
  const {tid:term,version,id:desk,key}=old;
  button.disabled=true;
  try{
    const next=await api('change-code',{term,version,desk,key});
    if(old!==currentInvite||!button.isConnected||!dialog.open)return;
    delete state.activity?.[desk];
    currentInvite={...old,key:next.key};
    inviteUI();syncConnections();toast('已换码，原链接已失效。请让本桌重新扫码。');
  }catch(e){if(button.isConnected)explain(e.message)}
  finally{button.disabled=false}
}
dialog.addEventListener('close',()=>{if(!dialog.open)currentInvite=null});
