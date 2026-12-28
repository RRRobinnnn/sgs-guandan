'use strict';
// Every normal launch follows the same server-selected term. Only an explicit
// archive selection or a scoped LAN table link may read the local scorebook.
const clubURL=servedLeague?location.origin:'https://sgs-guandan-league.vastolive25.chatgpt.site';
const clubWeb=servedLeague;
const cloudLabel={owner:'管理员',editor:'记分员',viewer:'观众'};
const clubSession='sgs/online-session/1',clubPending='sgs/online-pending/1';
const localWindow='sgs/local-window/1',guestWindow='sgs/guest-window/1';
let cloudCode='',cloudRole='',cloudIssued='',cloudUnsent=null,clubSwitching=false,cloudPin='';
const previousReceipt='sgs/last-receipt/1';
let deskSigner='',receiptBusy=false;
let cloudAttempt=0,cloudEpoch=0,hostAvailable=false,localActive=mobile;
const isClub=()=>!!cloudRole&&!mobile;
const guest=()=>isClub()&&!cloudCode;
const canOpenLocal=()=>!mobile&&!clubWeb&&(native||!!token);
const cloudAdmin=()=>isClub()&&cloudRole==='owner';
const viewing=()=>isClub()&&cloudRole==='viewer';
const clubBase=()=>clubWeb?location.origin:clubURL;
const clubError=(message,status=0)=>Object.assign(new Error(message),{status});
const codeFormat=value=>/^sgs[ev]-[0-9a-f]{32}$|^SGS-OWNER-[A-Za-z0-9_-]{40,96}$/.test(value);
const safeStorage=(path,value)=>{
 try{if(value===undefined)return sessionStorage.getItem(path);if(value)sessionStorage.setItem(path,value);else sessionStorage.removeItem(path);}catch{}
};
ICONS.clubNet='<path d="M5 16a9 9 0 0 1 14 0M2 12a13 13 0 0 1 20 0M8 19a5 5 0 0 1 8 0"/><circle cx="12" cy="22" r=".75"/>';
function clubButton(){
 if(mobile)return '';
 const name=guest()?'登录记分':isClub()?'在线 · '+cloudLabel[cloudRole]:'返回社团';
 return btn('club',icon('clubNet',17)+'<span>'+name+'</span>','clubBtn'+(isClub()?' joined':''),{},a11y(name));
}
function cloudHello(reason=''){
 if(mobile)return;
 const key=(hostAvailable?btn('hostAccess',icon('shield-check',17)+'使用本机管理员身份','gold wide'):'')+
 '<form id="leagueJoin" autocomplete="off"><label for="joinCode">社团邀请码</label>'+
 '<div class="cloudInput"><input type="password" id="joinCode" spellcheck="false" autocapitalize="none" autocomplete="off" placeholder="粘贴邀请码或邀请链接" maxlength="420" required>'+
 '<button type="submit" class="btn gold">登录</button></div><small>登录仅在当前窗口有效。共用电脑请在结束后退出。</small></form>';
 const reconnect=codeFormat(safeStorage(clubSession)||'');
 const caption=reconnect?
  '<p class="clubNote">'+(safeStorage(clubPending)?'还有一笔提交待核对。原身份可重试，换码登录后只保留回执编号。':'本窗口暂时无法连接，可以重试。')+'</p>'+
   btn('clubRetry','用原身份重新连接','outline wide')+btn('clubLeave','退出并查看公开数据','outline wide'):
  '<p class="clubNote">查看全社名单、桌次、战绩和排名无需邀请码。记分员和管理员登录后可按权限操作。</p>'+
   (guest()?'':btn('clubPublic',reason?'重新连接社团':'浏览社团','outline wide'));
 const local=canOpenLocal()&&!localActive&&!safeStorage(clubPending)?btn('clubLocal','本机历史与离线备用','outline wide'):'';
 const error='<div class="joinError" role="alert">'+esc(reason)+'</div>';
 if(!T){
  document.body.classList.add('clubGate');
  root.setAttribute('aria-busy','false');
  root.innerHTML='<main class="clubCover" id="content"><header>'+brand()+(clubWeb?clubDownloadLink():'')+'</header>'+
   '<div class="coverArt" aria-hidden="true"><img src="clubroom.jpg" alt=""></div><section><div class="coverKicker">策略博弈社　·　掼蛋与德州</div><h1>'+(reason?'暂未连接社团':'下午四点半，<br>牌桌见。')+'</h1><div class="clubInvite">'+
   error+caption+local+key+'</div></section><footer>16:30 – 17:10　 /　 个人综合赛　 ·　 固定搭档联赛</footer></main>';
  if(typeof startCover==='function')startCover();
 }else{
  show(localActive?'返回社团':'登录记分','<div class="clubInvite">'+(localActive?caption+key:key+caption)+error+local+
    (clubWeb?clubDownloadLink():'')+'</div>','clubDialog');
 }
 $('#leagueJoin').onsubmit=event=>{
  event.preventDefault();
  let value=$('#joinCode').value.trim();
  if(value.startsWith(clubURL+'/#join='))value=value.slice(clubURL.length+7);
  void enterClub(value);
 };
}
function clubDownloadLink(){
 return '<a class="clubGet" href="https://github.com/RRRobinnnn/sgs-guandan/releases/latest" target="_blank" rel="noopener noreferrer">下载桌面版</a>';
}
async function cloudCall(path,body,key=cloudCode){
 if(!/^(?:read(?:\?.*)?|write|invites|receipt\?req=[a-f0-9]{16,64}|snapshot(?:\?term=[a-f0-9]{16})?|ai\/(?:status|analyze|models))$/.test(path))throw clubError('该操作只适用于本机积分册。',400);
 if(!key){
   if(body||!/^read(?:\?|$)/.test(path))throw clubError('请先登录记分。',403);
   path='public'+path.slice(4);
 }
 const url=new URL('/api/'+path,clubBase());
 if(url.origin!==clubBase())throw clubError('联赛地址不正确。',400);
 const controller=new AbortController(),cancel=setTimeout(()=>controller.abort(),path==='ai/analyze'?65000:path.startsWith('snapshot')?37000:15500);
 try{
  const headers=key?{'X-SGS-Invite':key}:{};
  if(body)headers['Content-Type']='application/json';
  const answer=await fetch(url.href,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
     credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',headers,signal:controller.signal});
  const data=await answer.json();
  if(!key&&answer.status===404)throw clubError('暂时无法读取社团数据，请稍后重连。',404);
  if(!answer.ok)throw clubError(data.error||'联赛暂时不可用。',answer.status);
  if(!key&&(data.role!=='viewer'||data.public!==true))throw clubError('社团数据格式不正确，请重试。',502);
  return data;
 }catch(e){
  if(e.status)throw e;
  throw clubError('没有收到在线联赛的确认，请检查网络后重试。');
 }finally{clearTimeout(cancel)}
}
function keepReceiptOnly(){
 let req=cloudUnsent?.req;
 try{req=req||JSON.parse(safeStorage(clubPending)||'null')?.req}catch{}
 if(/^[a-f0-9]{16,64}$/.test(req||''))safeStorage(previousReceipt,req);
 safeStorage(clubPending,null);safeStorage(clubSession,null);safeStorage('sgs/signer',null);
}
function switchInvite(incoming=new URLSearchParams(location.hash.slice(1)).get('join')){
 params.delete('join');params.delete('login');
 history.replaceState(null,'',location.pathname);
 if(!clubWeb||incoming===cloudCode&&isClub())return;
 if(!codeFormat(incoming||'')){
   const note='请使用管理员提供的完整邀请码。';
   if(!T)cloudHello(note);else explain(note);
   return;
 }
 if(busy||syncing||cloudUnsent||safeStorage(clubPending)){
   const note='当前窗口有待确认的操作，未切换身份。请核对完成后再打开邀请链接。';
   if(!T){cloudHello(note);const prior=safeStorage(clubSession);if(prior)void enterClub(prior,true)}
   else explain(note);
   return;
 }
 resetClubScreen();void enterClub(incoming);
}
async function verifyReceipt(){
 if(!isClub()||viewing()||receiptBusy)return;
 const req=safeStorage(previousReceipt);
 if(!req||!/^[a-f0-9]{16,64}$/.test(req))return;
 receiptBusy=true;
 try{
  const state=await onlineRequest('receipt?req='+req);
  if(typeof state.committed!=='boolean')throw Error();
  safeStorage(previousReceipt,null);render();
  show('上一笔提交核对结果','<p>'+ (state.committed?
    '服务器已收到这笔提交。请到对局记录核对，无需重复记分。':
    '服务器尚未找到这笔提交的回执。请刷新记录，与同桌核对后再决定是否补记。')+
   '</p><div class="formBtns">'+btn('cancel','知道了','gold')+'</div>','clubDialog');
 }catch{if(isClub())explain('暂时无法核对，请检查网络后重试。')}
 finally{receiptBusy=false}
}
function clearClub(){
 SGSLeague.forgetNotes();
 copySession=null;clubAI=null;cloudEpoch++;cloudCode='';cloudRole='';cloudIssued='';cloudUnsent=null;cloudPin='';
 safeStorage(clubSession,null);safeStorage(clubPending,null);safeStorage('sgs/signer',null);deskSigner='';
 document.body.removeAttribute('data-club');
}
function resetClubScreen(){
 if(dialog.open)dialog.close();
 if(inCinema())stopCinema(false);
 clearClub();bump++;cloudAttempt++;clubSwitching=false;
 clearTimeout(castTimer);clearTimeout(rotateTimer);clearTimeout(timer);
 T=null;state=null;byId={};who={};more={};connected=false;previousAnalysis=null;currentAnalysis=null;
 root.setAttribute('aria-busy','true');
 root.innerHTML='<main class="boot" id="content" role="status">正在同步社团数据…</main>';
 dialog.innerHTML='';$('#notice').hidden=true;$('#notice').textContent='';$('#announcer').textContent='';
 resetLeagueView();
 if(typeof releaseArena==='function')releaseArena();
 document.body.classList.remove('arenaMode','arenaFocused','arenaHome','stillScene','casting','projecting','clubGate');
}
function exitClub(message=''){
 if(message)keepReceiptOnly();
 resetClubScreen();
 safeStorage(guestWindow,'1');safeStorage(localWindow,null);
 localActive=false;
 if(message)return cloudHello(message);
 void enterClub('',false,true);
}
function openLocalBook(){
 if(!canOpenLocal()||mobile||busy||syncing||clubSwitching||cloudUnsent||safeStorage(clubPending))return;
 resetClubScreen();
 localActive=true;safeStorage(localWindow,'1');
 if(native)void readAIConfig();
 void refresh(true);
}
async function enterClub(code,restore=false,asGuest=false){
 const out=$('.joinError'),reply=text=>{if(out?.isConnected)out.textContent=text;else if(!T)cloudHello(text);else explain(text)};
 if(asGuest&&(code||safeStorage(clubPending)))return reply('还有一笔提交待核对，请先按原身份重连。');
 if(!asGuest&&!codeFormat(code))return reply('请使用管理员提供的完整邀请码。');
 if(clubSwitching||busy||mobile)return;
 // A reload can fetch HTML even when the first API read fails. Only a verified
 // change of identity or revocation may discard the previous request body.
 const prior=safeStorage(clubSession),same=code===prior;
 const n=++cloudAttempt;clubSwitching=true;
 if(out)out.textContent=asGuest?'正在同步社团数据…':'正在核对身份…';
 try{
  const data=await cloudCall('read',null,code);
  if(n!==cloudAttempt||out&&!out.isConnected||out&&dialog.contains(out)&&!dialog.open)return;
  if(!data.term||!cloudLabel[data.role])throw clubError('暂时无法读取联赛。');
  if(dialog.open)dialog.close();
  if(!same&&safeStorage(clubPending))keepReceiptOnly();
  if(!same)SGSLeague.forgetNotes();
  cloudEpoch++;bump++;cloudCode=code;cloudRole=data.role;cloudPin='';localActive=false;
  safeStorage(localWindow,null);
  safeStorage(guestWindow,asGuest?'1':null);
  safeStorage(clubSession,code);
  deskSigner=same?safeStorage('sgs/signer')||'':'';
  if(!same)safeStorage('sgs/signer',null);
  cloudUnsent=null;
  if(same){
   try{const p=JSON.parse(safeStorage(clubPending)||'null');if(p?.term&&p.req)cloudUnsent=p;}catch{}
  }else safeStorage(clubPending,null);
  if(clubWeb){try{arena=localStorage.getItem(arenaStorage)!=='no'}catch{arena=true}}
  document.body.classList.remove('clubGate');
  document.body.dataset.club=cloudRole;
  T=null;state=null;accept(data);render();
  $('#notice').hidden=true;window.scrollTo(0,0);
  if(cloudAdmin()&&typeof loadClubAdvisor==='function')void loadClubAdvisor();
 }catch(e){
  if(n!==cloudAttempt)return;
  if(e.status===401&&same)keepReceiptOnly();
  if(!T&&asGuest&&(!e.status||e.status>=500)){
    // A temporary server failure need not fire the browser's online event.
    setTimeout(()=>{
      if(n===cloudAttempt&&!T&&!localActive&&!safeStorage(clubPending)&&!$('#joinCode')?.value)
        void enterClub('',false,true);
    },5000);
  }
  if(!T&&(restore||!out))return cloudHello(e.message);
  reply(e.message);
 }finally{if(n===cloudAttempt)clubSwitching=false}
}
async function startClubOrLocal(){
 if(mobile)return void refresh(true);
 if(native){
   try{hostAvailable=!!(await api('native/club-available',{})).available}catch{}
 }
 if(clubWeb&&params.has('join'))return switchInvite(params.get('join'));
 const prior=safeStorage(clubSession);
 if(prior&&codeFormat(prior))return void enterClub(prior,true);
 if(safeStorage(clubPending))return cloudHello('还有一笔提交待核对，请用原身份登录。');
 if(canOpenLocal()&&safeStorage(localWindow)==='1')return openLocalBook();
 if(clubWeb&&params.has('login')){
   params.delete('login');history.replaceState(null,'',location.pathname);return cloudHello();
 }
 if(hostAvailable&&!safeStorage(guestWindow)){
   try{
     const identity=await api('native/club-identity',{});
     if(codeFormat(identity.code))return void enterClub(identity.code,true);
   }catch{hostAvailable=false}
 }
 void enterClub('',true,true);
}
async function onlineRequest(path,body){
 const epoch=cloudEpoch;
 if(path==='write'&&body?.op==='select'&&!cloudAdmin()){
   const result=await cloudCall('read?term='+encodeURIComponent(body.term));
   cloudPin=result.term.id===result.selected?'':result.term.id;return result;
 }
 if(path==='write'&&cloudUnsent&&cloudUnsent.req!==body.req)throw clubError('请先核对上一次未确认的提交。',409);
 try{
  if(path==='write'&&deskSigner&&['add','batch','edit','void','restore'].includes(body.op)&&body.req!==cloudUnsent?.req)body.signer=deskSigner;
  // Save the actual signed payload first, including the original request id. Reloads can now retry safely.
  if(path==='write')safeStorage(clubPending,JSON.stringify(body));
  const answer=await cloudCall(path,body);
  if(epoch!==cloudEpoch)throw clubError('联赛已切换。',409);
  if(path==='write'){
   cloudUnsent=null;safeStorage(clubPending,null);
   if(['newTerm','select','restartTerm','archiveTerm'].includes(body.op))cloudPin='';
  }
  return answer;
 }catch(error){
  if(epoch===cloudEpoch&&path==='write'&&(!error.status||error.status>=500)){
    cloudUnsent=body;safeStorage(clubPending,JSON.stringify(body));connected=false;
    if(dialog.open)dialog.close();render();
  }
  if(epoch===cloudEpoch&&path==='write'&&error.status&&error.status<500&&error.status!==401){
    const retry=!!cloudUnsent;
    cloudUnsent=null;safeStorage(clubPending,null);
    if(retry&&T)render();
  }
  if(epoch===cloudEpoch&&error.status===401){
    exitClub('邀请码已失效，请向负责人获取新码。');
  }
  throw error;
 }
}
function clubNotice(){
 if(!isClub())return '';
 if(!connected||cloudUnsent)return '<div class="clubWarning" role="status">'+
 (cloudUnsent?'提交回执未收到，已暂停新写入。'+btn('clubRepeat','用原编号重试','gold')+btn('clubInspect','核对记录','outline'):'网络中断，显示上一次同步结果。'+btn('retry','重新连接','outline'))+'</div>';
 if(!viewing()&&safeStorage(previousReceipt))return '<div class="clubWarning" role="status">换码前有一笔提交未确认。'+btn('clubReceipt','查询上次回执','gold')+'</div>';
 if(state.selected!==T.id)return '<div class="clubWarning">当前查看其他学期。'+btn('selectTerm','回到社团当前学期','outline',{id:state.selected})+'</div>';
 return '';
}
function clubInvitation(status){
 const groups=['editor','viewer'].map(key=>{
  const active=status[key]?.active;
  return '<div class="clubPermission"><div><strong>'+cloudLabel[key]+'</strong><p>'+(key==='viewer'?'看战绩、排名和回放':'登记队伍、开桌及提交赛果')+'</p><small>'+(active?'已启用 · 换码后旧码失效':'尚未启用')+'</small></div><div>'+
    (active?btn('manageCode','撤销','textBtn',{role:key,op:'revoke'}):'')+btn('manageCode',active?'换码':'生成邀请码','outline',{role:key,op:active?'rotate':'issue'})+'</div></div>';
 }).join('');
 return groups+'<p class="hint">多位记分员可同时使用同一组记分员码，各自署名、分桌、记分和交叉复核。只私下发给记分员，换码会让所有旧码失效。公开看赛请用「分享赛况」。</p>';
}
async function clubPanel(){
 if(!isClub()||guest())return cloudHello();
 const owner=cloudAdmin();
 show('社团与权限','<div class="clubConnected"><div><strong>'+esc(T.name)+'</strong><span>'+cloudLabel[cloudRole]+'</span></div>'+
  '<p>'+(connected?'已同步':'等待重连')+'　·　'+(T.clubRoster?T.clubRoster.length+' 名成员　·　':'')+(T.unified?.matches.length||0)+' 桌综合赛　·　固定搭档 '+checkTotals(T.desks).n+' 局</p></div>'+
  (!viewing()?'<form id="clubSigner"><label for="signerName">本窗口记分署名（可选）</label><div class="cloudInput"><input id="signerName" value="'+esc(deskSigner)+'" maxlength="12" autocomplete="off" placeholder="例如，一桌小林"><button type="submit" class="btn outline">保存署名</button></div><small>以后每局附带署名，同学可见。请用昵称，换人时可改。</small></form>':'')+
  (owner?'<div id="inviteRoles">正在读取邀请码状态…</div>'+btn('clubFiles',icon('shield-check',17)+'在线学期备份与恢复','outline wide'):'<p class="hint">你正在查看共享积分册。请不要把邀请码发到公开场合。</p>')+
  (canOpenLocal()?btn('clubLocal','本机历史与离线备用','outline wide'):clubDownloadLink())+
  '<div class="formBtns">'+btn('clubLeave','退出登录','outline')+btn('cancel','完成','gold')+'</div>','clubDialog');
 const f=$('#clubSigner');
 if(f)f.onsubmit=e=>{e.preventDefault();deskSigner=$('#signerName').value.trim().replace(/\s+/g,' ');safeStorage('sgs/signer',deskSigner);dialog.close();toast(deskSigner?'已保存本窗口署名。':'已取消署名。')};
 const r=$('#inviteRoles');if(r)try{const s=await cloudCall('invites');if(r.isConnected)r.innerHTML=clubInvitation(s)}catch(e){if(r.isConnected)r.textContent=e.message}
}
async function issueClubCode(op,role){
 if(!cloudAdmin()||busy)return;
 busy=true;
 try{
  const r=await onlineRequest('invites',{op,role});
  if(!dialog.open)return;
  if(!r.code)return void clubPanel();
  cloudIssued=r.code;
  const url=clubURL+'/#join='+r.code;
  show(cloudLabel[role]+'邀请码','<div class="cloudInviteQr">'+qrSVG(url).replace('本桌手机记分二维码','社团邀请二维码')+
   '<p>扫描加入 · '+cloudLabel[role]+'</p><code>'+esc(r.code)+'</code></div><p class="hint">关闭后不能再查看原码。请保存到安全位置，勿投到公开大屏。</p>'+
   btn('clubWindow',icon('arrow-up-right',17)+'在本机打开'+cloudLabel[role]+'窗口','gold wide')+
   '<div class="formBtns">'+btn('club','完成','outline')+btn('clubCopy','复制邀请码','outline')+btn('clubCopy','复制邀请链接','gold',{link:1})+'</div>','clubDialog');
 }catch(e){explain(e.message)}finally{busy=false}
}
async function clubAction(action,d){
 if(action==='clubShare'&&isClub()){
   const url=clubBase()+'/';
   return show('分享赛况','<div class="cloudInviteQr">'+qrSVG(url).replace('本桌手机记分二维码','社团公开赛况二维码')+
     '<p>扫码查看社员、比分和排名</p><code>'+esc(url)+'</code></div>'+
     '<p class="hint">'+(state.selected!==T.id?'链接打开社团当前学期，按该学期的设置显示姓名或代号。':
       state.publicPlayerNames===true?'任何人打开链接都能看到本学期社员姓名和成绩。':'任何人都可以查看。')+'链接仅含公开网址，不含登录身份或邀请码。</p>'+
     '<div class="formBtns">'+btn('cancel','关闭','outline')+btn('clubShareCopy','复制链接','gold')+'</div>','clubDialog');
 }
 if(action==='clubShareCopy'&&isClub()){
   try{await copyToBoard(clubBase()+'/');toast('已复制公开网址。')}catch{explain('请长按网址复制。')}
   return;
 }
 if(action==='clubPublic'){
   if(cloudUnsent||safeStorage(clubPending)||SGSLeague.hasReceipt())return explain('请先核对未确认的提交，再查看公开赛况。');
   return enterClub('',false,true);
 }
 if(action==='clubLocal'){
   if(cloudUnsent||safeStorage(clubPending)||SGSLeague.hasReceipt())return explain('请先核对未确认的提交，再打开本机历史。');
   return openLocalBook();
 }
 if(action==='clubReceipt')return verifyReceipt();
 if(action==='clubFiles')return showClubFiles();
 if(action==='clubDownload')return clubDownload();
 if(action==='clubRestore')return clubRestore();
 if(action==='clubVerify')return checkClubProvider(d.provider);
 if(action==='club'){cloudIssued='';return clubPanel()}
 if(action==='hostAccess'&&native&&!mobile){
   const el=$('.joinError');
   try{const x=await api('native/club-identity',{});if(el?.isConnected&&(!T||dialog.open))await enterClub(x.code)}
   catch(e){if(el)el.textContent=e.message}
   return;
 }
 if(action==='clubRetry')return enterClub(safeStorage(clubSession)||'',true);
 if(action==='clubLeave'){
   if(cloudUnsent)return explain('请先核对未确认的提交，再退出登录。');
   if(safeStorage(clubPending))return confirmBox('仍有一笔提交待确认','可以取消并重连，按原编号重试。离开将清除待交内容，仅保留原编号供再次登录时核对。','clubLeavePending','保留编号并离开',{},true);
   return exitClub();
 }
 if(action==='clubLeavePending'&&!T&&safeStorage(clubPending)){keepReceiptOnly();return exitClub()}
 if(action==='clubInspect'){
  if(!cloudUnsent)return;
  return show('核对未确认的提交','<p>请先比对最新名单或对局记录。重试会复用原编号，已入账的记录不再加分。</p>'+
    '<pre class="cloudPending">'+esc(JSON.stringify(cloudUnsent,null,2))+'</pre><div class="formBtns">'+btn('clubDiscard','已核对，放弃本机待交副本','outline')+btn('cancel','返回','gold')+'</div>');
 }
 if(action==='clubDiscard'){cloudUnsent=null;safeStorage(clubPending,null);dialog.close();render();return}
 if(action==='clubRepeat'&&cloudUnsent)return write(cloudUnsent,'已核对提交结果。');
 if(action==='manageCode'){
   if(d.op==='issue')return issueClubCode(d.op,d.role);
   show((d.op==='rotate'?'更换':'撤销')+cloudLabel[d.role]+'邀请码','<p>当前使用这组码的设备会被断开，已记分数保留。</p><div class="formBtns">'+btn('club','返回','outline')+btn('clubConfirm',d.op==='rotate'?'更换并生成新码':'确认撤销','gold',{op:d.op,role:d.role})+'</div>','clubDialog');
   return;
 }
 if(action==='clubConfirm')return issueClubCode(d.op,d.role);
 if(action==='clubWindow'&&cloudIssued&&cloudAdmin()){
   if(native){
     try{const r=await api('native/club-open',{code:cloudIssued});if(!r.done)throw Error()}
     catch{explain('未能打开系统浏览器。请复制邀请链接后在新窗口打开。')}
   }else window.open(clubURL+'/#join='+cloudIssued,'_blank','noopener,noreferrer');
   return;
 }
 if(action==='clubCopy'&&cloudIssued){
   try{await copyToBoard(d.link?clubURL+'/#join='+cloudIssued:cloudIssued);toast('已复制。')}catch{explain('请长按邀请码复制。')}
 }
}
function clubBlocked(action,d){
 if(!isClub())return false;
 if(['invite','archive','backup','networkOff','simulate','manageCloud','remind','phone','demo'].includes(action))return true;
 if(!cloudAdmin()){
   if(['clubFiles','clubDownload','clubRestore'].includes(action))return true;
   if(['manageTerm','showBin','newTerm','reopen','move','retire','archiveTeam','archiveDesk','applyRule','plan','apiSettings','replacePair','archiveTerm','restartTerm','archiveConfirm','renameTerm','restoreItem','toggleTeam'].includes(action))return true;
   if(action==='team'&&d.id)return true;
   if(['edit','restore','void'].includes(action)&&getDesk(d.id)?.closed)return true;
 }
 return viewing()&&['team','bulk','winner','result','open','batch','closeDesk','continue','cancelContinue','edit','restore','void','undo','undoHand','startRound','pairing','rematch','again','changeDesk','reopen','deskMenu','deal','quickPair','round'].includes(action);
}
function clubPermissions(){
 if(!isClub())return;
 for(const b of $$('[data-action]'))if(clubBlocked(b.dataset.action,b.dataset))b.hidden=true;
 if(viewing()){
   const play=$('.desk .playZone'),m=selectedDesk();
   if(play&&m)play.innerHTML='<div class="closedLine">'+(m.closed?'已收桌':'实时观赛 · 只读')+
     (arena?btn('watchDesk',icon('play',16)+'大屏观赛','light',{id:m.id}):btn('project','大屏观赛','light'))+'</div>';
   if(!m&&tab==='home'){
     const e=$('.freshBoard,.blank',root);if(e)e.innerHTML='<h3>等待比赛开始</h3><p>记分员开桌后，比分会自动出现在这里。</p>';
   }
 }
}
dialog.addEventListener('close',()=>{if(!dialog.open){cloudIssued='';if(dialog.classList.contains('clubDialog'))dialog.innerHTML=''}});

let clubAI=null;
const aiEnabled=()=>isClub()?cloudAdmin():native&&!mobile;
async function loadClubAdvisor(){
 const epoch=cloudEpoch;
 if(!cloudAdmin())return;
 try{
  const cfg=await cloudCall('ai/status');
  if(epoch!==cloudEpoch||!cloudAdmin())return;
  clubAI=cfg;
 }catch{if(epoch===cloudEpoch)clubAI=null}
}
async function checkClubProvider(provider){
 if(!cloudAdmin()||!['deepseek','openai'].includes(provider))return;
 const b=$('[data-action=clubVerify][data-provider="'+provider+'"]',dialog),tip=$('#confirm-'+provider,dialog);
 if(!tip||!b||b.disabled)return;
 b.disabled=true;
 tip.textContent='正在向服务商核对模型…';
 try{
  const result=await cloudCall('ai/models',{provider});
  if(tip.isConnected)tip.textContent=result.available?'已连接，模型在列表中。':'已连接，暂未在列表中找到这个模型。';
 }catch(e){if(tip.isConnected)tip.textContent=e.message}
 finally{b.disabled=false}
}
async function showClubServices(){
 if(!cloudAdmin())return;
 show('联赛 AI 服务','<div id="serviceStatus" class="hint">正在读取服务配置…</div>');
 const el=$('#serviceStatus');await loadClubAdvisor();
 if(!el?.isConnected)return;
 el.innerHTML=(clubAI?['openai','deepseek'].map(id=>
   '<div class="clubPermission"><div><strong>'+esc(providerName[id])+'</strong><p>'+esc(serviceTitles[clubAI.models[id]])+'</p></div>'+
   '<b>'+(clubAI.available[id]?(clubAI.provider===id?'优先使用':'可选择'):'未配置')+'</b>'+
   (clubAI.available[id]?btn('clubVerify','验证连接','outline',{provider:id}):'')+'</div>'+
   '<p id="confirm-'+id+'" role="status"></p>').join('')+
   '<p class="hint">验证连接只读取模型列表。付费分析仅限管理员发起。密钥保存在服务端，社员无需填写。每次发送前可查看匿名数据并选择服务商。每分钟限 4 次，每天限 60 次。</p>':
   '<p>暂时无法读取联赛 AI 配置。联网记分和本地统计不受影响。</p>')+
   '<div class="formBtns">'+btn('apiSettings','刷新配置','outline')+btn('cancel','完成','gold')+'</div>';
}
function clubAIFields(provider){
 const choices=['openai','deepseek'].filter(id=>clubAI?.available?.[id]);
 return '<label>本次使用的服务<select name="provider">'+choices.map(p=>'<option '+(p===provider?'selected':'')+
  ' value="'+p+'">'+providerName[p]+' · '+esc(serviceTitles[clubAI.models[p]])+'</option>').join('')+'</select></label>'+
  '<p class="hint">密钥由社团服务提供，只有点击发送才会调用所选模型。</p>';
}

// A restore is a separate write. Its id stays fixed if the server accepted it but our reply was lost.
let copySession=null;
function backupCounts(term){
 if(!Array.isArray(term?.desks)||!Array.isArray(term.teams)||typeof term.name!=='string'||![4,5,6].includes(term.first))throw Error();
 const n=term.desks.reduce((sum,m)=>sum+m.games.filter(g=>g&&!g.void).length,0);
 const u=term.unified;
 if(u&&(!Array.isArray(u.players)||!Array.isArray(u.matches)))throw Error();
 return (term.members?.length?term.members.length+' 名成员 · ':'')+term.teams.length+' 队 · '+term.desks.length+' 桌 · '+n+' 局 · '+n*(term.first+6)+' 分'+
   (u?' · 综合赛 '+u.players.length+' 人 '+u.matches.length+' 场':'');
}
function showClubFiles(){
 if(!cloudAdmin())return;
 if(cloudUnsent)return explain('有一笔记分未确认，请先核对记录。');
 if(copySession?.epoch!==cloudEpoch)copySession=null;
 show('在线学期备份与恢复',
   '<div class="clubArchive"><strong>'+esc(T.name)+'</strong><span>'+backupCounts(T)+'</span>'+
   btn('clubDownload',icon('download',17)+'导出当前学期 JSON','gold wide')+
   '<small>含搭档姓名、逐局记录、赛程与已有的综合赛名单和操作记录。文件未加密，请妥善保管。邀请码、密钥和回收站不会导出。</small>'+
   '<hr><strong>从文件恢复为新学期</strong><span>原学期和社团当前学期均保持不变。恢复后的名单和战绩对持码社员可见。</span>'+
   '<label class="archiveChoose">选择在线学期备份<input id="sharedArchive" type="file" accept=".json,application/json"></label>'+
   '<div class="copyPreview" hidden><span id="copyCounts"></span><label>新学期名称<input id="sharedCopy" maxlength="32" autocomplete="off" required></label>'+
   btn('clubRestore','恢复为新学期','gold wide')+'</div>'+
   '<small>仅支持 SGS 在线学期备份。恢复前请核对来源及总积分。</small></div>','clubDialog');
 const input=$('#sharedArchive'),preview=$('.copyPreview'),name=$('#sharedCopy'),submit=$('[data-action=clubRestore]',dialog);
 function showPreview(){
   const data=copySession,term=data.file.term;
   $('#copyCounts').textContent=term.name+' · '+backupCounts(term);
   name.value=data.request?.name||Array.from(term.name).slice(0,23).join('')+' · 恢复';
   name.disabled=!!data.request;
   submit.textContent=data.request?'按原编号核对恢复结果':'恢复为新学期';
   preview.hidden=false;
 }
 if(copySession)showPreview();
 input.onchange=async()=>{
   const f=input.files[0];if(!f)return;
   preview.hidden=true;copySession=null;
   $('.dialogError',dialog).hidden=true;
   if(!f.size||f.size>2000000)return explain('请选择 2 MB 以内的在线学期 JSON 文件。');
   try{
    const file=JSON.parse(await f.text());
    if(!input.isConnected||!dialog.open||input.files[0]!==f||!cloudAdmin())return;
    if(file?.format!=='sgs-guandan-term'||file.version!==1)throw Error();
    backupCounts(file.term);
    copySession={epoch:cloudEpoch,file};showPreview();
   }catch{if(input.isConnected)explain('无法读取该文件。请选择完整的 SGS 在线学期备份。')}
 };
}
async function clubDownload(){
 if(!cloudAdmin()||cloudUnsent||busy)return;
 const button=$('[data-action=clubDownload]',dialog);if(!button||button.disabled)return;
 const term=T.id;
 if(dialog.dataset.term!==term){dialog.close();return explain('学期已变化，请重新打开备份。')}
 button.disabled=true;
 try{
   const backup=await onlineRequest('snapshot?term='+term);
   if(!button.isConnected||!dialog.open||!cloudAdmin()||T.id!==term||backup.term.id!==term)return;
   const title=backup.term.name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_');
   const name='SGS 在线 · '+title+' · '+state.today+'.json';
   const file=new Blob([JSON.stringify(backup)],{type:'application/json'});
   if(native){
    const result=await api('native/save',{name,base64:await window.encodeClubFile(file)});
    if(!result.done)return;
   }else{
    const a=document.createElement('a'),url=URL.createObjectURL(file);
    try{a.href=url;a.download=name;document.body.append(a);a.click()}
    finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000)}
   }
   if(button.isConnected)button.textContent=(native?'已保存 · ':'已发起下载 · ')+backupCounts(backup.term);
 }catch(e){explain(e.message||'下载失败，请检查网络后重试。')}
 finally{button.disabled=false}
}
async function clubRestore(){
 const session=copySession,name=$('#sharedCopy'),submit=$('[data-action=clubRestore]',dialog),input=$('#sharedArchive');
 if(!cloudAdmin()||busy||!session||session.epoch!==cloudEpoch||!submit||!name||!input||cloudUnsent)return;
 if(!name.value.trim())return explain('请给新学期取一个未使用的名称。');
 if(!session.request)session.request={req:uid(),rev:state.rev,name:name.value.trim(),snapshot:session.file};
 busy=true;bump++;name.disabled=submit.disabled=input.disabled=true;
 submit.textContent='正在核对并恢复…';
 try{
   const data=await onlineRequest('snapshot',session.request);
   cloudPin=data.term.id;copySession=null;accept(data);
   if(dialog.open)dialog.close();
   render();toast('已打开「'+T.name+'」副本。社团当前学期未更改。');
 }catch(e){
   if(session.epoch!==cloudEpoch)return;
   if(e.status&&e.status<500){
    session.request=null;name.disabled=false;
    if(e.status===409)setTimeout(()=>refresh(true),15);
    explain(e.message);
   }else explain('暂未收到恢复确认。请用原编号重试，避免创建重复学期。');
 }finally{
   busy=false;submit.disabled=input.disabled=false;
   submit.textContent=session.request?'按原编号核对恢复结果':'恢复为新学期';
 }
}
dialog.addEventListener('close',()=>{if(!dialog.open&&!copySession?.request)copySession=null});
