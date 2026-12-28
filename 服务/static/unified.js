'use strict';
// Unified events are separate from the legacy fixed-pair desks. The same controls are used
// by the local admin, a scoped phone and a signed-in league scorekeeper.
const SGSLeague=(()=>{
  const {titles,status,mean,result,board,diagnostics}=SGSScore;
  const finalOps={uReview:'开始公示',uSeal:'双人封榜',uReopen:'重新开放'};
  const ops={uOpen:'开桌',uDraw:'随机分桌',uRound:'记分',uConfirm:'复核',uCorrect:'更正',uHold:'冻结',uResume:'解冻',uVoid:'作废',uRestore:'恢复',uPenalty:'纪律处理',...finalOps};
  const activeMatch=m=>['open','submitted','hold'].includes(m.status);
  const owner=()=>!mobile&&!state.public&&!viewing()&&(!isClub()||cloudAdmin());
  const term=()=>T.unified||{schema:1,target:8,players:[],matches:[]};
  // Roster-only ids are valid for the current revision's draw. They never enter the score projection.
  const clubList=()=>!mobile&&state.clubRosterVersion===1&&Array.isArray(T.clubRoster);
  const named=()=>clubList()&&state.publicPlayerNames===true;
  const canSetNames=()=>cloudAdmin()&&clubList()&&state.rosterVisibilityVersion===1;
  const entrants=()=>clubList()?T.clubRoster.filter(p=>p.role==='player'):term().players;
  const aliasTag=p=>p.alias&&p.alias!==p.name&&!(named()&&p.role==='teacher')?'<small class="u-alias">公开代号 '+esc(p.alias)+'</small>':'';
  const linkedMember=id=>clubList()&&T.clubRoster.some(p=>p.id===id&&p.role==='player'&&p.linked);
  const allowRename=id=>owner()&&writable()&&term().players.some(p=>p.id===id)&&
    (!clubList()||T.clubRoster.some(p=>p.id===id&&p.role==='player'));
  const phase=()=>SGSScore.phase(term());
  const seasonTools=()=>!mobile&&state.unifiedSeasonVersion===1;
  const writer=()=>!state.public&&!viewing()&&state.unifiedVersion===1&&!sessionError;
  const writable=()=>writer()&&!phase().locked;
  const canAct=op=>Object.hasOwn(finalOps,op)?seasonTools()&&owner()&&writer():op==='ai'?owner()&&writer():writable();
  const game=m=>titles[m.game];
  const match=id=>term().matches.find(m=>m.id===id);
  const name=id=>esc(term().players.find(p=>p.id===id)?.name||'已隐藏');
  const duo=(m,i)=>m.players.slice(i,i+2).map(name).join(' / ');
  const limit=m=>m.game==='gd'?4:2;
  const num=n=>n==null?'—':Number(n).toFixed(2);
  const plus=n=>(n>0?'+':'')+n;
  const tag=m=>'<span class="u-tag '+m.status+'">'+status[m.status]+'</span>';
  const actionBtn=(act,label,data={},cls='outline',opts='')=>btn('un-'+act,label,cls,data,opts);
  const stampFor=m=>({match:m.id,v:m.version});
  const pageTitle=m=>game(m)+' · '+m.number+' 号桌';
  const threshold=()=>term().target===4?'满 4 场定榜':'满 4 场暂排，满 '+term().target+' 场定榜';
  const nav=()=>btn('nav',icon('layers',17)+'<span>综合赛</span><span class="u-tagline">掼蛋 / 德州</span>',
    'sideNav u-link'+(tab==='unified'?' current':''),{to:'unified'},a11y('综合赛 · 掼蛋与德州')+(tab==='unified'?' aria-current="page"':''));
  ICONS.layers='<path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>';
  let section='tables',selectedID='',mode='all',listFilter='all',visible=40,screen=false,link=null,lastBy='',aiReply=null;
  let rankQuery='',wasNamed=false;
  const reset=()=>{section='tables';selectedID='';mode='all';listFilter='all';visible=40;screen=false;link=null;lastBy='';aiReply=null;rankQuery=''};
  function tip(text){return '<p class="u-tip">'+text+'</p>'}
  function panel(title,body,extra=''){
    return '<section class="u-panel"><div class="u-heading"><h2>'+title+'</h2>'+extra+'</div>'+body+'</section>';
  }
  const blank=(title,info,buttons='')=>'<div class="u-empty"><h3>'+title+'</h3>'+tip(info)+buttons+'</div>';
  const choices=(act,current,labels)=>'<div class="u-switch">'+Object.entries(labels).map(([key,label])=>
    actionBtn(act,label,{key},current===key?'u-on':'','aria-pressed="'+(current===key)+'"')).join('')+'</div>';
  const stat=(value,caption)=>'<div><strong>'+value+'</strong><small>'+caption+'</small></div>';
  function rules(){
    const t=term(),modern=seasonTools()||mobile&&!isClub();
    show('综合赛 · 计分与公平',[
      '<h3>一人一个编号，项目自由选</h3>',
      tip('正式赛先私下选项目、再公开名单。每人每天一场，开桌顺序决定前 '+t.target+' 场。交流赛只留记录。老掼蛋联赛照常记分，不追溯到个人榜。'),
      '<h3>掼蛋 · 抽签组队</h3>',tip((modern?'随机分桌，同桌优先轮换搭档。':'现场抽签组队。')+'四局内固定搭档，头游至末游为 5、3、2、1。团队总分合计 44，两位搭档各得 50 + 2.5 × 本队净胜分。'),
      '<h3>德州 · 每段 400 点</h3>',tip('4–8 人，盲注 10/20，不涨盲、不补码。'+(modern?'同一组人轮换首个大盲。':'随机第一大盲。')+'之后每手按顺时针找下一位有筹码者做大盲，逆推小盲和庄家。中场记完余额重发，所有人回桌，大盲顺延。'),
      tip('额外筹码留在盒内，禁止转赠或兑换。等值找零当众完成。退回无人跟进的投入，再按投入层级分池。零头从庄位左边第一位该池赢家起顺时针分。'),
      tip('净赢 x = 两段余额之和 − 800。P 为全桌正收益合计，M 为最大绝对输赢，D = 10 + max(60, (P + M) ÷ 2)，K = 12 + 4 × 人数。表现分 = 50 + K × x ÷ D。'),
      '<h3>复核与评奖</h3>',tip('另一位成员核对并署名后结算。署名是现场确认记录，不能证明真实身份。有争议先冻结，原顺序占位。故意破坏经核实者记纪律零分。更正留痕，积分按原值重算。'),
      tip('综合积分 = 1000 + 各计入场次的（表现分 − 50）之和 ÷ √已计场次。'+threshold()+'。之后的正式赛只计单项，单项按场均排名。同分并列。'),
      tip('30 分钟八人桌、少于 40 分钟的八人慢桌建议交流。到提醒时停止开新手，打完当前手。短暂离席照交盲注、自动弃新手。争议请留手次、底池与见证，由两名无利害关系者复核。'+
        (modern?'公示满 48 小时后才可封榜，有更正需重新公示。':'当前服务尚无自动轮换和期末锁榜功能，请由负责人另行公示。'))
    ].join(''),'u-dialog');
  }
  function page(){
    if(state.unifiedVersion!==1)return blank('当前服务尚未升级','本机与公网分别保存。这个联网服务仍使用旧版，请先在本机体验综合赛，管理员升级服务后再连接。',btn('nav','返回掼蛋现场','dark',{to:'home'}));
    const u=term(),b=board(u),stage=phase(),count=entrants().length;
    const on=u.matches.filter(activeMatch),done=u.matches.filter(m=>m.official&&m.status==='confirmed').length;
    if(screen)return '<div class="u-room u-cast"><div class="u-heading"><h1>'+esc(T.name)+' · 综合赛'+(stage.locked?' · '+stage.title:'')+'</h1>'+
      actionBtn('screen','退出大屏',{},'dark')+'</div>'+ranking(b,true)+'</div>';
    return '<div class="u-room"><div class="u-top"><div><small>SGS　/　'+esc(T.name)+(T.demo?'　·　仅供试记':'')+'</small><h1>综合赛</h1></div><div class="u-actions">'+
      actionBtn('rules',icon('book-open',16)+'计分规则')+actionBtn('screen',icon('monitor-up',16)+'大屏')+
      (clubList()?btn('clubShare','分享赛况','outline')+(cloudAdmin()?btn('club','邀请记分员','outline'):''):'')+
      (state.public?btn('club','登录记分','outline'):btn('export',icon('download',16)+'导出成绩','outline'))+'</div></div>'+
      choices('section',section,{tables:'比赛现场',rank:'个人榜',history:'比赛记录',people:'社员',stats:'公平性复盘',...(seasonTools()?{season:'期末结算'}:{})})+
      (stage.locked&&section!=='season'?stageNotice(stage):'')+
      (section==='tables'?(stage.locked?ranking(b):(on.length?tables(on):named()&&viewing()&&count?'':
        '<div class="u-hero"><div><small>掼蛋 × 德州　/　个人赛</small><h2>'+(clubList()&&!writable()?'综合赛现场':'今天，想打哪一场？')+'</h2>'+
        '<p>掼蛋四局，德州上下两段。每人每天一场正式赛。</p><div class="u-actions">'+openButtons(true)+
        '</div></div><div class="u-metrics">'+(clubList()?stat(T.clubRoster.length,'名册人数'):stat(count,'社员'))+stat(done,'已确认正式赛')+stat(u.target,'评奖场次')+'</div></div>'+start(count))+ranking(b,false,true)):
      section==='rank'?ranking(b):section==='history'?historyPage(u):section==='people'?peoplePage(u,b):
      section==='season'&&seasonTools()?seasonPage(u,b,stage):fairness(u))+'</div>';
  }
  function openButtons(hero=false){
    if(phase().locked)return actionBtn('section','查看结算',{key:'season'});
    const primary=hero?'u-main':'dark',secondary=hero?'u-ghost':'outline';
    if(!writable())return (clubList()?actionBtn('roster','查看社员名单',{},primary)+actionBtn('allRanks','个人榜',{},secondary):'')+'<b>观众席 · 只读</b>';
    if(entrants().length<4)return owner()?actionBtn('add','登记参赛社员',{},primary):'<b>等待管理员登记社员</b>';
    return actionBtn('draw','到场分桌',{},primary)+actionBtn('open','掼蛋开桌',{game:'gd'},secondary)+actionBtn('open','德州开桌',{game:'tx'},secondary);
  }
  function start(count){
    if(clubList()&&!writable())return '';
    if(count<4)return panel('开赛准备',tip('在「社员」里登记至少 4 位参赛者。原有队伍和历史积分保留。')+
      '<div class="u-actions">'+actionBtn('section','查看社员',{key:'people'})+btn('nav','原掼蛋联赛','outline',{to:'home'})+'</div>');
    return panel('按到场人数开桌',tip('只点选今天到场的人，4 人即可开一桌。掼蛋每桌 4 人，德州 4 至 8 人。例如 18 人到场，12 人开三桌掼蛋，6 人开一桌德州。')+
      '<div class="u-actions">'+actionBtn('roster','查看社员名单')+actionBtn('section','查看历史',{key:'history'})+btn('nav','原掼蛋联赛','outline',{to:'home'})+'</div>');
  }
  function filterRanks(input){
    rankQuery=input.value;
    const q=norm(rankQuery),panel=input.closest('.u-panel');
    let shown=0;
    for(const row of $$('.u-standing',panel)){
      row.hidden=!!q&&!norm($('.u-name',row).textContent).includes(q);
      if(!row.hidden)shown++;
    }
    $('[data-rank-empty]',panel).hidden=shown>0;
    $('[data-rank-count]',panel).textContent=q?'找到 '+shown+' 人':'共 '+shown+' 人';
  }
  root.addEventListener('input',e=>{
    if(e.target.matches('[data-rank-search]'))filterRanks(e.target);
  });
  function ranking(b,cast=false,compact=false){
    const kind=compact?'all':mode, single=kind!=='all';
    const list=single?b.singles(kind):b.rows.filter(p=>p.n||p.pending);
    const tabs=compact?actionBtn('section','全部榜单',{key:'rank'}):choices('mode',kind,{all:'综合',gd:'掼蛋',tx:'德州'});
    const lookup=named()&&!cast&&entrants().length>0;
    if(!list.length&&!lookup)return panel('个人榜',blank('等待第一份成绩','正式赛完成复核后自动更新。交流赛不计入排名。'),tabs);
    const title=single?titles[kind]+'个人榜':lookup&&!list.length?'社员与个人榜':'个人综合榜';
    const rows=(compact&&!lookup?list.slice(0,5):list).map(r=>{
      const score=single?mean(r[kind]):r.score,count=single?r[kind].length:r.n;
      return '<div class="u-standing" data-id="'+esc(r.id)+'"><span class="u-num">'+(r.rank||'·')+'</span>'+
        actionBtn('profile',esc(r.name),{id:r.id},'u-name')+'<span class="u-count">'+(single?'正式赛':r.group)+' · '+count+' 场'+
        (!single&&r.pending?' · '+r.pending+' 待核':'')+'</span><strong>'+num(lookup&&!count?null:score)+'</strong></div>';
    }).join('');
    const hint=single?'单项按全部正式赛的场均排列，含超额场次。少量比赛的场均波动大，评奖请看综合正式榜。':threshold()+'。每组独立排名，待核先占位，按未舍入分值排序。';
    if(!lookup)return panel(title,tip(hint)+rows,tabs);
    // Filter only the rendered rows. A search must never change a player's rank.
    const shown=new Set(list.map(p=>p.id));
    const others=entrants().filter(p=>!shown.has(p.id)).map(p=>{
      const events=b.people.get(p.id)?.events||[];
      const caption=events.length?actionBtn('profile',esc(p.name),{id:p.id},'u-name'):'<span class="u-name">'+esc(p.name)+'</span>';
      const note=!events.length?'尚未入赛':single&&events.some(e=>e.m.game===kind&&e.use==='待核')?'待核':'暂无'+(single?titles[kind]:'')+'正式成绩';
      return '<div class="u-standing u-unplayed" data-id="'+esc(p.id)+'">'+caption+'<small>'+note+'</small></div>';
    }).join('');
    const search='<div class="u-rank-filter"><label class="nameQuery">'+icon('search',16)+
      '<input id="uRankSearch" type="search" data-rank-search aria-label="按姓名查找社员" placeholder="输入姓名查排名" enterkeyhint="search" autocomplete="off" spellcheck="false" maxlength="32" value="'+esc(rankQuery)+'"></label>'+
      '<small data-rank-count role="status"></small></div>';
    return panel(title,search+tip(list.length?hint:'正式赛复核后自动更新。未参赛的社员不计分、不排名。')+rows+
      '<div class="u-waiting">'+others+'</div><p data-rank-empty hidden class="u-tip">没有匹配的社员，请核对姓名。</p>',tabs);
  }
  function profile(id){
    const p=board(term()).people.get(id);
    if(!p)return;
    show(p.name+' · 个人战绩','<div class="u-summary">'+stat(num(named()&&!p.n?null:p.score),'综合积分')+stat(num(mean(p.gd)),'掼蛋场均')+
      stat(num(mean(p.tx)),'德州场均')+'</div>'+tip(p.group+' · 计入 '+p.n+' 场 · 待核 '+p.pending+' 场')+
      p.events.slice().reverse().map(({m,value,use})=>'<div class="u-record">'+actionBtn('detail',m.day+'　'+pageTitle(m),stampFor(m),'u-name')+
      '<span>'+use+'</span><b>'+num(value)+'</b></div>').join('')+(allowRename(id)?actionBtn('rename',linkedMember(id)?'更正社员姓名':'修改昵称',{id}):''),'u-dialog');
  }
  function peoplePage(u,b){
    const roster=entrants(),teachers=clubList()?T.clubRoster.filter(p=>p.role==='teacher'):[];
    const rows=roster.map(p=>{
      const account=b.people.get(p.id),caption='<strong>'+esc(p.name)+'</strong>'+aliasTag(p);
      if(!account)return '<div class="u-member u-pending" data-id="'+esc(p.id)+'">'+caption+'<small>尚未入赛</small></div>';
      const info=account.n+' 场已计'+(account.pending?' · '+account.pending+' 场待核':'');
      return actionBtn('profile',caption+'<small>'+info+' · 查看战绩</small>',{id:p.id},'u-member u-player');
    }).join('');
    const controls=(writable()&&roster.length>=4?actionBtn('draw','到场分桌',{},'dark'):'')+
      (owner()&&writable()?actionBtn('add','登记社员')+(clubList()&&cloudAdmin()?btn('editMembers','编辑社团名单','outline'):''):'')+
      (canSetNames()?actionBtn('visibility',named()?'改用公开代号':'公开社员姓名',{term:T.id,rev:state.rev,show:named()?0:1}):'');
    const info=clubList()?'名册共 '+T.clubRoster.length+' 人，含 '+roster.length+' 名社员和 '+teachers.length+' 位指导老师。'+
      (named()?'本学期社员姓名和成绩无需登录即可查看。':viewing()?'凭公开代号查战绩，代号可向管理员查询。':'访客看到的是姓名下方的公开代号。')+
      (writable()?'到场分桌时可直接点选名单中的社员，首次开桌时自动登记。':'')+
      '未参赛的社员不计分。':'公开昵称不能重复。改名保留编号和历史成绩。';
    return panel('社员名单 · '+roster.length+' 人',tip(info)+
      '<div class="u-player-grid">'+rows+'</div>',controls?'<div class="u-actions">'+controls+'</div>':'')+
      (teachers.length?panel('指导老师 · '+teachers.length+' 人','<div class="u-player-grid">'+teachers.map(p=>
        '<div class="u-teacher" data-id="'+esc(p.id)+'"><strong>'+esc(p.name)+'</strong>'+aliasTag(p)+'</div>').join('')+'</div>'):'')+
      panel('本季评奖门槛',tip('前 '+u.target+' 场正式赛计入。首桌正式赛开出后本学期锁定。'),
        owner()&&writable()&&!u.matches.some(m=>m.official)?actionBtn('target','设置场数'):'');
  }
  function historyPage(u){
    const ms=u.matches.filter(m=>listFilter==='all'||listFilter===m.game||listFilter===m.status).reverse();
    return panel('比赛记录 · '+ms.length,choices('filter',listFilter,{all:'全部',gd:'掼蛋',tx:'德州',open:'进行中',submitted:'待复核',confirmed:'已确认',hold:'冻结',void:'作废'})+
      ms.slice(0,visible).map(m=>'<div class="u-record">'+actionBtn('detail',m.day+'　'+pageTitle(m),stampFor(m),'u-name')+
        '<span>'+m.players.map(name).join('、')+'</span>'+tag(m)+'</div>').join('')+
        (ms.length>visible?actionBtn('more','再看 40 场'):ms.length?'':tip('还没有符合筛选条件的比赛。')));
  }
  const beijing=ms=>new Date(ms+8*3600000).toISOString().slice(0,19).replace('T',' ');
  function stageNotice(s){
    return '<div class="u-stage"><div><b>综合赛 · '+s.title+'</b>'+
      tip(s.review?'公示至北京时间 '+beijing(s.due)+'。有异议请向负责人提供日期、桌号和记录。':'本学期综合赛已结算，成绩与名单已锁定。')+
      '</div>'+actionBtn('section','查看结算',{key:'season'})+'</div>';
  }
  function seasonPage(u,b,s){
    const incomplete=u.matches.filter(activeMatch);
    const settled=u.matches.filter(m=>m.official&&m.status==='confirmed').length;
    const qualified=b.rows.filter(p=>p.n===u.target),tied=qualified.filter(p=>p.rank===1);
    const short=b.rows.filter(p=>p.n>0&&p.n<u.target);
    const winners=tied.length?tied.map(p=>esc(p.name)).join('、')+'　'+num(tied[0].score)+' 分':'尚无人达到 '+u.target+' 场，本季没有正式榜第一名。';
    const heading=s.sealed?'本季正式榜':s.review?'公示名单':'结算前核对';
    let controls='';
    if(owner()&&writer()){
      if(!s.locked)controls=actionBtn('uReview','开始 48 小时公示',{},'dark',incomplete.length||!settled?'disabled':'');
      if(s.review)controls=actionBtn('uSeal','双人封榜',{},'dark','disabled data-seal="'+s.due+'"');
      if(s.locked)controls+=actionBtn('uReopen','重新开放',{},'outline');
    }
    const todo=incomplete.map(m=>'<div class="u-record">'+actionBtn('detail',m.day+'　'+pageTitle(m),stampFor(m),'u-name')+
      '<span>'+(m.official?'正式赛':'交流赛')+'</span>'+tag(m)+'</div>').join('');
    const history=(u.season||[]).slice().reverse().map(e=>'<div class="u-log"><b>'+finalOps[e.op]+'</b>'+
      (owner()&&e.by?'　'+esc(e.by)+(e.reviewer?' / '+esc(e.reviewer):''):'')+
      '<small>'+esc(e.at.slice(0,19).replace('T',' '))+' · 已登记 '+e.through+' 桌</small>'+
      (owner()?esc(e.reason||''):'')+'</div>').join('');
    return panel(heading+' · '+s.title,
      '<div class="u-summary">'+stat(settled,'正式赛已确认')+stat(incomplete.length,'未处理')+stat(qualified.length,'达到评奖场数')+'</div>'+
      '<div class="u-result"><b>'+(tied.length?(tied.length>1?'并列':'')+'第一名　':'')+winners+'</b></div>'+
      (short.length?'<details class="u-pack"><summary>未满 '+u.target+' 场的参赛者 · '+short.length+' 人</summary>'+
        short.map(p=>'<div class="u-record">'+actionBtn('profile',esc(p.name),{id:p.id},'u-name')+
          '<span>已计 '+p.n+' 场'+(p.pending?' · '+p.pending+' 场待核':'')+'</span><b>还差 '+(u.target-p.n)+' 场</b></div>').join('')+'</details>':'')+
      (s.sealed?tip('本学期综合赛已封榜。请导出 Excel，并另存本学期的完整 JSON 备份。'):
        s.review?tip('北京时间 '+beijing(s.due)+' 起可以封榜。<b data-appeal="'+s.due+'" role="status"></b>'):
        tip(incomplete.length?'先处理以下进行中、待复核和冻结的比赛，包括交流赛。':
          !settled?'至少有一桌正式赛通过复核后才能开始公示。':'所有牌桌均已处理。公示前请确认记分端没有待交记录，并通知社员核对成绩。'))+
      todo+'<div class="u-actions">'+controls+actionBtn('allRanks','查看综合榜')+(state.public?'':btn('export','导出成绩','outline'))+'</div>',
      '<span class="u-tag">'+u.target+' 场评奖</span>')+
      panel('公示与申诉',tip('公示期间，综合赛名单和成绩只读。社员可凭日期、桌号及原始记录向负责人提出申诉。公示满 48 小时后，两人署名封榜。')+
        tip('如需更正，管理员与另一位负责人署名重新开放，写明原因，处理争议后重新公示 48 小时。原固定搭档联赛可继续使用。')+history);
  }
  function seasonForm(op){
    const s=phase();
    if((op==='uReview'&&s.locked)||(op==='uSeal'&&!s.review)||(op==='uReopen'&&!s.locked))
      return explain('结算阶段已有变化，请刷新。');
    const message={
      uReview:'请核对全部赛果和参赛者场次。开始后综合赛将停止录入，本机原综合赛桌码失效。从现在起预留 48 小时接受申诉。',
      uSeal:'确认申诉均已处理、正式榜和并列名次无误后，两位负责人分别署名。封榜后请保留 JSON 备份。',
      uReopen:'将重新开放综合赛录入，原公示和封榜记录保留。处理后必须再次公示满 48 小时。'
    };
    const achieved=board(term()).rows.filter(p=>p.n===term().target).length;
    simpleForm(finalOps[op],op,tip(esc(T.name)+' · '+term().target+' 场评奖 · '+achieved+' 人达到门槛')+
      (!achieved?tip('目前无人获得正式排名。'):'')+tip(message[op])+(op==='uReopen'?reasonField():'')+byField()+
      (op==='uReview'?'':field('reviewer','第二位负责人署名','','与操作人不同','required maxlength="16"')),
      '确认'+finalOps[op]);
  }
  function tables(on){
    const m=on.find(x=>x.id===selectedID)||on.at(-1);
    return '<div class="u-heading u-table-head"><div class="u-match-tabs">'+on.map(x=>actionBtn('pick',(x.day!==state.today?x.day.slice(5)+' ':'')+pageTitle(x)+' · '+status[x.status],{match:x.id},x.id===m.id?'dark':'outline')).join('')+
      '</div><div class="u-actions">'+openButtons()+'</div></div>'+table(m);
  }
  function phone(){
    return '<main id="content" class="u-room u-mobile"><div class="u-top"><strong>SGS　/　'+esc(T.name)+'</strong>'+
      (connected?'本桌同步中':btn('retry','重新连接','outline'))+'</div>'+(sessionError?tip(esc(sessionError)):'')+localRetry()+table(term().matches[0])+actionBtn('rules','计分规则')+'</main>';
  }
  function table(m,detail=false){
    const calc=result(m),tx=m.game==='tx',st=stampFor(m);
    const ready=m.status==='open',full=m.version>=200,can=writable()&&(!full||seasonTools()||mobile&&!isClub());
    let main='';
    if(tx){
      const n=m.players.length;
      main=timerMarkup(m)+tip('小盲 10 / 大盲 20　·　每段 '+n*400+' 点　·　'+Math.min(n,6)+' 份 A'+(n>6?'、'+(n-6)+' 份 B':'')+'　·　首个大盲为 1 号位')+
        '<details class="u-pack"><summary>查看筹码分配和轮盲</summary>'+tip('A 包　10 × 4　20 × 3　50 × 2　100 × 2<br>B 包　10 × 3　20 × 1　50 × 1　100 × 3<br>每段 400，不补码。大盲顺时针轮转，输光者跳过，中场重发后所有人回桌，大盲顺延。')+'</details>'+
        (ready&&can?trackerHint(m):'')+
        '<div class="u-grid u-labels"><span>座位 / 社员</span><span>上段</span><span>下段</span><span>净赢</span><span>表现分</span></div>'+
        m.players.map((id,i)=>'<div class="u-grid"><b>'+ (i+1)+'　'+name(id)+'</b><span>'+(m.rounds[0]?.chips[i]??'—')+'</span><span>'+(m.rounds[1]?.chips[i]??'—')+'</span><span>'+(calc.net?plus(calc.net[i]):'—')+'</span><strong>'+scoreAt(m,calc,i)+'</strong></div>').join('')+
        (calc.net?tip('全桌 P = '+calc.P+'，M = '+calc.M+'，D = '+calc.D+'，K = '+calc.K+'。'+(m.status==='submitted'?'复核后才计入榜单。':'')):'')+
        m.rounds.map((r,i)=>tip((i?'下':'上')+'段 '+r.hands+' 手，最长等待 '+r.wait+' 分钟，漏大盲 '+r.missed+' 人。'+
          (r.duration?'时长 '+fmtClock(r.duration)+(r.firstOut?'，首次出局 '+fmtClock(r.firstOut):'')+'。':''))).join('');
    }else{
      main='<div class="u-duos">'+['A','B'].map((s,i)=>{
        const first=scoreAt(m,calc,2*i),second=scoreAt(m,calc,2*i+1);
        const individual=first===second?'个人表现分 '+first:
          name(m.players[2*i])+'　'+first+'<br>'+name(m.players[2*i+1])+'　'+second;
        return '<div><small>'+s+' 队</small><b>'+duo(m,2*i)+'</b><strong>'+(i?calc.b:calc.a)+'</strong><small>'+individual+'</small></div>';
      }).join('')+'</div>'+
        '<div class="u-hands">'+[0,1,2,3].map(i=>'<span>第 '+(i+1)+' 局<b>'+(m.rounds[i]?points(m.rounds[i],5).join(' ∶ '):'待记')+'</b></span>').join('')+'</div>';
    }
    const signInfo=m.signer?tip('记分 '+esc(m.signer)+(m.reviewer?'　·　复核 '+esc(m.reviewer):'')):'';
    const actions=(can&&ready?actionBtn('round',tx?(m.rounds.length?'登记下段余额':'登记上段余额'):'记第 '+(m.rounds.length+1)+' 局',st,'dark'):'')+
      (can&&m.status==='submitted'?actionBtn('confirm','复核并结算',st,'dark'):'')+
      (can&&!mobile&&!isClub()&&['open','submitted'].includes(m.status)?actionBtn('invite',icon('smartphone',16)+'本桌扫码',st):'')+
      (!detail&&!mobile?actionBtn('detail',owner()&&can&&!full?'详情与更正':'查看详情',st):'')+
      (can&&!full&&(['open','submitted'].includes(m.status)||owner()&&m.status==='confirmed')?actionBtn('hold','冻结',st):'')+
      (owner()&&can&&detail?management(m):'');
    return panel(pageTitle(m),tip(m.day+'　/　第 '+m.sequence+' 场　/　'+(m.official?'正式赛':'交流赛')+'　/　'+m.rounds.length+' / '+limit(m)+(tx?' 段':' 局'))+main+signInfo+
      (full?tip(!activeMatch(m)?'本桌操作已达上限，记录只读。':can?'操作已达上限，只可完成本桌或由管理员双人作废。':'本桌操作已达上限，请联系管理员。'):'')+
      (m.penalties.length?tip('纪律零分　'+m.penalties.map(name).join('、')):'')+'<div class="u-actions">'+actions+'</div>',tag(m));
  }
  function scoreAt(m,c,i){
    if(m.penalties.includes(m.players[i])&&['confirmed','void'].includes(m.status))return '0.00';
    return m.status==='void'?'—':num(c.scores?.[i]);
  }
  let clockOffset=0;
  function syncClock(iso){
    const value=Date.parse(iso);
    clockOffset=Number.isFinite(value)?value-Date.now():0;
  }
  const fmtClock=sec=>pad(Math.floor(sec/60))+':'+pad(sec%60);
  function deadlines(minutes,slow){
    const end=minutes*60-360-(slow?90:0);
    return [(end-60)/2,end];
  }
  function timerMarkup(m){
    if(m.status!=='open')return '';
    const cuts=deadlines(m.minutes,m.slow);
    return '<div class="u-clock"><div><b data-clock="'+m.id+'"></b><small>'+(m.rounds.length?'下':'上')+'半场 · 停止开新手倒计时</small></div><span>'+m.minutes+' 分钟'+(m.slow?' · 慢桌':'')+'<br>第 '+cuts.map(fmtClock).join(' / ')+' 停开</span></div>';
  }
  function tick(){
    if(!T?.unified)return;
    const now=Date.now()+clockOffset;
    for(const el of $$('[data-appeal]')){
      const mins=Math.ceil((Number(el.dataset.appeal)-now)/60000);
      el.textContent=mins>0?' 还剩 '+Math.floor(mins/60)+' 小时 '+mins%60+' 分钟。':' 公示期已满。';
    }
    for(const el of $$('[data-seal]'))el.disabled=now<Number(el.dataset.seal);
    for(const label of $$('[data-clock]')){
      const m=match(label.dataset.clock);
      if(!m||m.status!=='open'){label.textContent='记录已更新';continue}
      const cut=deadlines(m.minutes,m.slow)[m.rounds.length];
      const remaining=Math.ceil(cut-(Date.now()+clockOffset-Date.parse(m.started))/1000);
      label.textContent=remaining>0?fmtClock(remaining):'停止开新手';
      label.parentNode.classList.toggle('u-warn',remaining<=60);
    }
  }
  let clockTimer;
  function mounted(){
    clearInterval(clockTimer);
    if(wasNamed&&!named()){
      rankQuery='';
      if(viewing()){
        if(dialog.open)dialog.close();
        dialog.replaceChildren();
      }
    }
    wasNamed=named();
    const search=$('[data-rank-search]',root);
    if(search)filterRanks(search);
    const displaying=tab==='unified'&&!projecting;
    if(!displaying)screen=false;
    document.body.classList.toggle('u-full',displaying&&screen);
    if(displaying){tick();clockTimer=setInterval(tick,1000)}
  }
  function management(m){
    const s=stampFor(m);
    if(m.version>=200)return activeMatch(m)?(m.status==='hold'?actionBtn('resume','解冻',s):'')+actionBtn('void','作废比赛',s):'';
    if(m.status==='void')return actionBtn('restore','恢复到冻结',s);
    return (m.status==='hold'?actionBtn('resume','解冻',s):'')+
      actionBtn('correct','更正记录',s)+(m.official&&m.status==='confirmed'?actionBtn('penalty','纪律处理',s):'')+
      actionBtn('void','作废比赛',s);
  }
  function recordDetails(m){
    const history=m.log.slice().reverse().map((a,i)=>{
      const before=a.before?'<details><summary>查看操作前记录</summary><pre>'+esc(JSON.stringify(a.before,null,2))+'</pre></details>':'';
      return '<div class="u-log"><b>第 '+(m.version-i)+' 版　'+esc(ops[a.op]||a.op)+'</b>　'+esc(a.by)+(a.reviewer?' / '+esc(a.reviewer):'')+
        '<small>'+esc(a.at.slice(0,19).replace('T',' '))+'</small>'+esc(a.reason||'')+before+'</div>';
    }).join('');
    show('比赛详情',table(m,true)+(history?'<h3>操作记录</h3>'+history:''),'u-dialog u-wide');
    tick();
  }
  function fairness(u){
    const r=diagnostics(u);
    const v=r.validation,both=r.gd>=30&&r.tx>=30;
    const check=v?'<h3>用之后的比赛检验</h3>'+
      tip('仅用 '+v.day+' 及以前的记录，算出 K 乘数 '+v.k.toFixed(3)+'。之后 '+v.gd+' 桌掼蛋、'+v.tx+' 桌德州未参与这次试算。')+
      tip('后期两项标准差之差从 '+num(v.before)+' 变为 '+num(v.after)+' 分。'+
        (v.after+0.005<v.before?'差距缩小，仍需结合人数和桌速判断。':'未见明确改善，建议保持现行公式。')):
      tip('按活动日分组。前期两项各需至少 20 桌，后期各需至少 10 桌，并且两项均有波动。不能在同一天内拆开样本。');
    const review=u.matches.filter(m=>m.official&&m.game==='tx'&&m.status==='confirmed'&&!m.penalties.length&&
      m.rounds.some(x=>x.wait>10||x.missed>0)).reverse();
    const findings=review.slice(0,10).map(m=>{
      const notes=m.rounds.flatMap((x,i)=>{
        const segment=i?'下段':'上段';
        return [x.missed?segment+'漏大盲 '+x.missed+' 人':'',x.wait>10?segment+'等待 '+x.wait+' 分钟':''].filter(Boolean);
      });
      return '<div class="u-record">'+actionBtn('detail',m.day+'　'+pageTitle(m),stampFor(m),'u-name')+
        '<span>'+notes.join('，')+'</span><strong>'+m.players.length+' 人</strong></div>';
    }).join('');
    const audit=r.groups.map(g=>'<div class="u-grid"><strong>'+(g.size?'德州 '+g.size+' 人':'掼蛋')+'</strong><span>'+g.count+'</span><span>'+(g.count?num(g.spread):'—')+'</span><span>'+(g.size?g.missed:'—')+'</span><span>'+(g.size?g.longWait:'—')+'</span></div>').join('');
    return panel('两项表现分的波动',tip('只统计已复核、无纪律分的正式桌。查看标准差能判断某个项目是否更容易拉开分差。后两列按有记录的桌次统计。')+
      '<div class="u-grid u-labels"><span>项目</span><span>桌次</span><span>标准差</span><span>漏大盲</span><span>等超 10 分</span></div>'+audit+
      tip('掼蛋同一搭档最多一起打了 '+r.repeat+' 场。等待指单段最长连续旁观时间。漏大盲按段核对，指该段始终有筹码却没轮到大盲。')+
      (findings?'<h3>可回看 '+review.length+' 桌'+(review.length>10?' · 最近 10 桌':'')+'</h3>'+findings:'')+
      (aiReply?.tid===T.id&&aiReply.rev===state.rev?'<div class="u-log"><b>AI 复盘 · '+esc(aiReply.model)+'</b><pre>'+esc(aiReply.text)+'</pre></div>':''),
      aiEnabled()?actionBtn('ai',aiBusy?'分析中…':'AI 公平性分析',{},'dark',aiBusy?'disabled':''):'')+
      panel('下一季权重试算',tip('掼蛋 '+r.gd+' 桌，德州 '+r.tx+' 桌。每人每次出场等权。'+
        (r.gd&&r.tx?'实测标准差分别为 '+num(r.full.gd)+'、'+num(r.full.tx)+' 分。':''))+
        tip(r.factor===null?(both?'有项目的标准差为零，暂停试算。':'两个项目各积累 30 桌再初查。'):
          '全样本 K 乘数试算为 '+r.factor.toFixed(3)+'。用掼蛋实测标准差除以德州实测标准差，上限 50/44。')+
        check+tip('只供下季验证，不修改本季积分。波动相近仍不代表机会完全相同，异常结果需要核实。'));
  }
  async function previewAI(){
    if(!aiEnabled()||aiBusy)return;
    const tid=T.id,epoch=cloudEpoch;
    if(isClub())await loadClubAdvisor();else await readAIConfig();
    if(epoch!==cloudEpoch||T?.id!==tid||!aiEnabled())return;
    const cfg=isClub()?clubAI:aiConfig;
    const ready=Object.keys(providers).filter(p=>isClub()?cfg?.available?.[p]:serviceKey(p));
    if(!ready.length)return apiSettings();
    const payload=diagnostics(term()).payload;
    if(!payload.groups.some(g=>g[1]))return explain('至少需要一桌已复核、未处罚的正式成绩。');
    const options=ready.map(id=>'<option value="'+id+'" '+(id===cfg.provider?'selected':'')+'>'+providerName[id]+' / '+esc(serviceTitles[cfg.models[id]]||cfg.models[id])+'</option>').join('');
    simpleForm('AI 公平性分析','ai',tip('只发送下列汇总数字，不含姓名、编号、时间或原始筹码。按所选服务计费，不会更改任何积分。')+
        '<label>使用已配置的服务<select name="uProvider">'+options+'</select></label>'+
        tip('各行依次为人数（0 表示掼蛋）、桌数、标准差 × 100、漏盲桌数、等待超十分钟桌数。repeat 为重复搭档最高场次。')+
        '<pre>'+esc(JSON.stringify(payload))+'</pre>','发送汇总并分析');
  }
  async function askAI(provider){
    if(!aiEnabled()||aiBusy)return;
    const tid=T.id,rev=state.rev,epoch=cloudEpoch,analysis=diagnostics(term()).payload;
    const model=(isClub()?clubAI:aiConfig).models[provider];
    aiBusy=true;dialog.close();render();
    try{
      const reply=isClub()?await onlineRequest('ai/analyze',{provider,analysis}):
        await api('native/ai',{provider,model,key:'',analysis});
      if(epoch!==cloudEpoch||!T)return;
      if(tid!==T.id||rev!==state.rev)return toast('比分已变化，已忽略过期复盘。');
      if(!reply.text||secretIn(reply.text))return explain('复盘内容异常，未显示。');
      aiReply={tid,rev,model:serviceTitles[model]||model,text:String(reply.text)};
      toast('公平性分析已完成。');
    }finally{aiBusy=false;if(T&&tab==='unified')render()}
  }
  function simpleForm(title,op,html,label,m=null,wide=false){
    show(title,form('unified',html,label,{op,term:T.id,rev:state.rev,...(m?stampFor(m):{})}),'u-dialog'+(wide?' u-wide':''));
  }
  const norm=s=>s.normalize('NFKC').toUpperCase().toLowerCase().replace(/\s+/gu,'');
  function addPlayers(){
    const u=term(),seen=new Set(u.players.map(p=>norm(p.name)));
    if(clubList())for(const p of T.clubRoster)seen.add(norm(p.name));
    const offered=[];
    for(const p of [...(T.teams||[]).filter(t=>!t.retired).flatMap(t=>[t.p1,t.p2]),...(T.members||[]).filter(p=>p.role==='player').map(p=>p.name)]){
      if(!seen.has(norm(p))){offered.push(p);seen.add(norm(p))}
    }
    simpleForm('登记参赛社员','uPlayers',
      tip(clubList()?'已有社员开桌时直接点选。这里仅增加未在名单中的参赛者，同名请用不同昵称区分。':'综合赛使用独立的公开昵称，记分员可看到名单，参赛后观众也可看到。核对同名人员，避免一人多号。')+
      '<label>新增昵称，每行一人<textarea name="names" rows="4" maxlength="1800" placeholder="每个昵称不超过 16 字"></textarea></label>'+
      (offered.length?'<details open><summary>从原名单选取 · '+offered.length+'</summary>'+tip('只登记下方勾选的昵称，原名单与固定搭档不变。')+
        '<div class="u-picks">'+offered.map(p=>checkBox('import',p,esc(p))).join('')+'</div></details>':''),
      '登记到综合赛');
  }
  function checkBox(key,value,caption,on=false){
    return '<label class="u-check"><input type="checkbox" name="'+key+'" value="'+esc(value)+'" '+(on?'checked':'')+'><span>'+caption+'</span></label>';
  }
  const byField=(blank=false)=>field('by',blank?'复核人署名':'操作人署名',blank?'':lastBy||deskSigner,'现场昵称，最多 16 字','required maxlength="16"');
  const reasonField=()=>field('reason','处理原因','','填写已核实的情况，不含隐私或凭据','required maxlength="100"');
  function attendanceSearch(count){
    return count>8?'<div class="u-filter"><input type="search" data-person-search aria-label="查找社员" placeholder="'+
      (clubList()&&!named()?'姓名或代号':'查找社员')+'" autocomplete="off" maxlength="32"><label class="tick"><input type="checkbox" data-only-checked>只看已选</label></div>':'';
  }
  function filterAttendance(f){
    const search=$('[data-person-search]',f);
    if(!search)return;
    const query=norm(search.value),selected=$('[data-only-checked]',f).checked;
    let shown=0;
    for(const row of $$('[data-member-list] > *',f)){
      row.hidden=selected&&!$('input[type=checkbox]',row).checked||query!==''&&!norm($('[data-person-name]',row).textContent).includes(query);
      if(!row.hidden)shown++;
    }
    $('.u-no-results',f).hidden=shown>0;
  }
  const noResults='<p class="u-no-results u-tip" hidden>没有符合条件的社员。请清空搜索或取消「只看已选」。</p>';
  const picked=(count,all,busy)=>'已选 '+count+' 人 · 未选 '+(all-count-busy)+' 人'+(busy?' · 已占用 '+busy+' 人':'');
  function openForm(gameType='gd'){
    const roster=entrants();
    if(roster.length<4){
      if(owner())return addPlayers();
      return explain('需要管理员先登记至少 4 名参赛社员。');
    }
    const tx=gameType==='tx',u=term();
    let number=1;
    while(u.matches.some(m=>m.day===state.today&&m.number===number&&activeMatch(m)))number++;
    simpleForm(tx?'德州开桌':'掼蛋开桌','uOpen',
      '<input type="hidden" name="game" value="'+gameType+'">'+
      '<div class="u-fields">'+field('day','活动日期',state.today,'','required type="date" min="2000-01-01" max="'+state.today+'"')+
      field('number','桌号',number,'','required type="number" min="1" max="99"')+
      '<label>类型<select name="official"><option value="1">正式赛 · 锁定名单</option><option value="0">交流赛 · 不计排名</option></select></label>'+
      (tx?'<label>时长<select name="minutes"><option value="30">30 分钟</option><option selected value="35">35 分钟</option><option value="40">40 分钟</option></select></label>':'')+'</div>'+
      (tx?checkBox('slow','1','慢桌 · 末手多留 90 秒'):'')+
      tip(tx?'请确定 4–8 人。正式赛随机座位，首座大盲。每段 400，盲注 10/20。':'请选择 4 人。正式赛现场抽搭档，同桌四局。')+
      attendanceSearch(roster.length)+'<div class="u-picks" data-member-list>'+roster.map(p=>checkBox('players',p.id,
        '<span data-person-name>'+esc(p.name)+aliasTag(p)+'</span>')).join('')+'</div>'+noResults+
      '<div id="uSelection" class="u-checksum" role="status"></div>'+byField()+
      tip('请先收齐报名再登记。开桌后不能重新抽签或切换项目。每天最多计一场，待核也占用名额。'),
      '确认名单并开桌',null,true);
    updateOpen($('form',dialog));
  }
  function updateOpen(f){
    const official=f.elements.official.value==='1';
    dateRights(f,official);
    const formData=new FormData(f),date=formData.get('day'),tx=formData.get('game')==='tx';
    const blocked=new Set();
    for(const m of term().matches.filter(m=>m.day===date)){
      if(activeMatch(m)||official&&m.official){
        for(const id of m.status==='void'?m.penalties:m.players)blocked.add(id);
      }
    }
    const selected=[],boxes=$$('input[name="players"]',f);
    for(const box of boxes){
      box.disabled=blocked.has(box.value);
      if(box.disabled)box.checked=false;
      if(box.checked)selected.push(box.value);
    }
    const n=selected.length,slow=formData.has('slow'),minutes=Number(formData.get('minutes'));
    const caution=(tx?timeAdvice(n,minutes,slow):'')+(official&&date<state.today?' · 历史补录仍按登记顺序占用评奖场次。':'');
    const full=official?selected.filter(id=>term().matches.filter(m=>m.official&&(m.status==='void'?m.penalties:m.players).includes(id)).length>=term().target):[];
    $('#uSelection',f).textContent=picked(n,boxes.length,boxes.filter(x=>x.disabled).length)+
      (n<4?' · 还差 '+(4-n)+' 人开桌。':n>(tx?8:4)?' · 超出 '+(n-(tx?8:4))+' 人。':' · 可开一桌。')+
      (full.length?' · '+full.length+' 人已满额，补位只记单项。':'')+
      caution+(tx?inventoryNotice(date,n):'');
    $('button[type=submit]',f).disabled=(tx?n<4||n>8:n!==4);
    filterAttendance(f);
  }
  function dateRights(f,official){
    const day=f.elements.day;
    day.readOnly=official&&seasonTools()&&!owner();
    if(day.readOnly)day.value=state.today;
  }
  function timeAdvice(n,minutes,slow){
    if(n===8){
      if(minutes===30||slow&&minutes<40)return ' · 八人桌建议留 40 分钟，时间不够可改交流赛。';
      if(slow)return ' · 八人慢桌即使 40 分钟也可能漏大盲，建议先试打一场。';
      if(minutes!==40)return ' · 八人桌建议 40 分钟。';
    }
    return n===7&&minutes===30?' · 七人桌建议至少 35 分钟。':'';
  }
  function inventoryNotice(date,n){
    if(!n)return '';
    const others=term().matches.filter(m=>m.game==='tx'&&m.day===date&&m.status==='open');
    if(!others.length)return '';
    return others.length===1&&others[0].players.length===4&&n===4?
      ' · 同时开两张四人桌时，一套筹码各桌分 3 份 A、1 份 B。':
      ' · 当天已有德州进行中。只有一套筹码请等它结束，并开需要额外筹码。';
  }
  function drawForm(){
    const u=term(),b=board(u),roster=entrants(),flexible=seasonTools()||clubList();
    if(roster.length<4)return explain('至少需要 4 位社员才能开桌。');
    const rows=roster.map(p=>'<div class="u-assignment"><label><input type="checkbox" name="present" value="'+esc(p.id)+'">'+
      '<span><span data-person-name>'+esc(p.name)+aliasTag(p)+'</span>'+
      (b.people.get(p.id)?.slots>=u.target?'<small>已满额 · 补位</small>':'')+'</span></label>'+
      '<select aria-label="'+esc(p.name)+' 的项目" data-seat="'+esc(p.id)+'"><option value="">未选</option><option value="gd">掼蛋</option><option value="tx">德州</option>'+
      (flexible?'<option value="flex">两项都可</option>':'')+'</select></div>').join('');
    simpleForm('到场分桌 · 正式赛','uDraw',
      '<div class="u-fields">'+field('day','活动日期',state.today,'','type="date" min="2000-01-01" max="'+state.today+'" required')+
      '<label>德州时长<select name="minutes"><option value="30">30 分钟</option><option value="35" selected>35 分钟</option><option value="40">40 分钟</option></select></label></div>'+
      checkBox('slow','1','德州慢桌 · 末手多留 90 秒')+
      '<div class="u-quick">'+choices('assign','gd',{gd:'掼蛋',tx:'德州',...(flexible?{flex:'两项都可'}:{})})+
      tip('点姓名加入所选项目，切换项目保留已选。'+(flexible?'自愿调剂才选「两项都可」。':''))+'</div>'+
      attendanceSearch(roster.length)+
      '<div class="u-draw-grid" data-member-list>'+rows+'</div>'+noResults+
      '<label id="uMix" hidden>选择分桌方案<select name="txSeats"></select></label>'+
      '<div id="uSelection" class="u-checksum" role="status"></div>'+byField()+
      tip((!owner()&&seasonTools()?'记分员只能登记当天正式赛。':'')+
        '确认后按所选名单随机开桌，不能换人或重抽。'+(clubList()?'首次入赛的社员将自动登记。':'')),
      '锁定选择并随机开桌',null,true);
    updateDraw($('form',dialog));
  }
  function drawChoices(f){
    const groups={gd:[],tx:[],flex:[]};
    for(const box of $$('select[data-seat]',f)){
      if(box.value&&!box.disabled)groups[box.value].push(box.dataset.seat);
    }
    if(groups.flex.length)groups.txSeats=Number(f.elements.txSeats.value);
    else delete groups.flex;
    return groups;
  }
  function drawPlan(total,n){
    return [total>n?'掼蛋 '+(total-n)/4+' 桌':'',n?'德州 1 桌（'+n+' 人）':''].filter(Boolean).join('、');
  }
  function drawAdvice(gd,tx,flex){
    const total=gd+tx+flex;
    if(total<4)return '还差 '+(4-total)+' 人才能开桌。';
    // A suggestion only. Never move someone to an unchosen game.
    const plans=SGSScore.txOptions(0,0,total).map(n=>({n,move:Math.max(tx-n,gd-(total-n))}));
    const best=plans.sort((a,b)=>a.move-b.move)[0];
    const why=tx>8?'德州最多 8 人。':'当前选择无法全部入座。';
    if(best&&best.move<=3){
      const direction=tx>best.n?'德州改打掼蛋':'掼蛋改打德州';
      return why+'若有 '+best.move+' 人自愿从'+direction+'，可开'+drawPlan(total,best.n)+'。也可安排轮候。';
    }
    if(tx>8)return why+'若无人转项，请先安排至少 '+(tx-8)+' 人轮候。';
    const missing=[1,2,3,4,5,6].find(k=>SGSScore.txOptions(gd,tx,flex+k).length);
    return why+'可再找 '+missing+' 位两项都可的社员，或安排轮候。';
  }
  function updateDraw(f,changed){
    dateRights(f,true);
    const data=new FormData(f),blocked=new Set();
    for(const m of term().matches){
      if(m.day!==data.get('day')||(!activeMatch(m)&&!m.official))continue;
      for(const id of m.status==='void'?m.penalties:m.players)blocked.add(id);
    }
    const boxes=$$('select[data-seat]',f);
    for(const el of boxes){
      const check=$('[name=present]',el.parentElement);
      el.disabled=check.disabled=blocked.has(el.dataset.seat);
      if(el.disabled)el.value='';
      else if(changed===check)el.value=check.checked?f.dataset.assign||'gd':'';
      check.checked=!!el.value;
      el.parentElement.classList.toggle('u-picked',check.checked);
      el.parentElement.classList.toggle('u-busy',check.disabled);
    }
    filterAttendance(f);
    const {gd,tx,flex=[]}=drawChoices(f),total=gd.length+tx.length+flex.length;
    const options=SGSScore.txOptions(gd.length,tx.length,flex.length);
    const pick=f.elements.txSeats;
    $('#uMix',f).hidden=!flex.length||options.length<2;
    const signature=total+'/'+options.join();
    if(pick.dataset.options!==signature){
      const proposed=options.find(x=>x>=4&&x<=6)??options[0];
      pick.dataset.options=signature;
      pick.innerHTML=options.map(n=>'<option value="'+n+'" '+(proposed===n?'selected':'')+'>掼蛋 '+(total-n)/4+' 桌 · 德州 '+n+' 人</option>').join('');
    }
    const n=flex.length&&options.length?Number(pick.value):tx.length;
    let msg='';
    if(!total)msg='4 人即可开桌。常见安排为三桌掼蛋加一桌 4 至 6 人德州。';
    else if(!options.length)msg=drawAdvice(gd.length,tx.length,flex.length);
    else msg='将开'+drawPlan(total,n)+'。'+(flex.length?'调剂者中 '+(n-tx.length)+' 人打德州，'+(total-n-gd.length)+' 人打掼蛋。':'');
    const summary=$('#uSelection',f),busy=boxes.filter(x=>x.disabled).length;
    summary.classList.toggle('u-invalid',!!total&&!options.length);
    summary.textContent=picked(total,boxes.length,busy)+'\n掼蛋 '+gd.length+' 人 · 德州 '+tx.length+' 人'+(flex.length?' · 两项都可 '+flex.length+' 人':'')+'。'+msg+
      (busy?'灰色为当日已占用。':'')+(data.get('day')<state.today?'历史补录按登记顺序计入。':'')+
      timeAdvice(n,Number(data.get('minutes')),data.has('slow'))+inventoryNotice(data.get('day'),n);
    $('button[type=submit]',f).disabled=!options.length;
  }

  function roundEditor(m,i){
    const old=m.rounds[i];
    if(m.game==='gd'){
      const options=['A2','A3','A4','B2','B3','B4'].map(code=>
        '<option value="'+code+'" '+(old===code?'selected':'')+'>'+code[0]+' 队头游，搭档'+partner[code[1]]+'　'+scoreLine(code,5)+'</option>').join('');
      return '<fieldset class="u-entry" data-index="'+i+'"><label>第 '+(i+1)+' 局<select name="gd'+i+'" required><option value="">选择头游队与搭档名次</option>'+options+'</select></label></fieldset>';
    }
    const n=m.players.length;
    const count=(key,label,min,max)=>field(key+i,label,old?.[key]??'','','required inputmode="numeric" type="number" min="'+min+'" max="'+max+'" step="1"');
    return '<fieldset class="u-entry" data-index="'+i+'" data-unit="balance"><legend>'+(i?'下':'上')+'段 · '+(400*n)+' 点</legend>'+
      '<div class="u-unit"><label>录入方式<select name="unit'+i+'"><option value="balance">本段结束余额</option><option value="net">本段净赢</option></select></label>'+
      actionBtn('counter','按枚数清点',{i})+'</div>'+
      '<div class="u-counter" hidden><label>选择座位<select data-to-seat>'+m.players.map((id,j)=>'<option value="'+j+'">'+(j+1)+'　'+name(id)+'</option>').join('')+'</select></label>'+
      '<div class="u-fields">'+[10,20,50,100].map(v=>'<label>'+v+' 点枚数<input data-chip-value="'+v+'" type="text" inputmode="numeric" maxlength="2" placeholder="0" autocomplete="off"></label>').join('')+'</div>'+
      '<div class="u-heading"><span role="status">两种 10 点合计。</span>'+actionBtn('putCount','填入该座余额',{i},'dark')+'</div></div>'+
      '<p class="u-tip u-unit-tip" hidden>本段净赢 = 本段余额 − 400。输了填负数，输光填 −400，持平填 0。点 ± 可切换正负。</p>'+
      '<div class="u-fields">'+m.players.map((id,j)=>'<div class="u-amount">'+field('chip'+i,(j+1)+'　'+name(id),old?.chips[j]??'','输光填 0',
        'type="number" min="0" max="'+(400*n)+'" step="10" inputmode="numeric" required')+
        actionBtn('sign','±',{i,seat:j},'outline',a11y('切换第 '+(j+1)+' 座净赢的正负')+' hidden')+'</div>').join('')+'</div>'+
      '<div class="u-checksum" role="status"></div><div class="u-fields u-observations">'+
      count('hands','已完成手数',1,100)+count('wait','最长等待（分）',0,40)+count('missed','漏大盲人数',0,n)+'</div>'+
      tip('最长等待按整分钟记。漏大盲只数本段始终有筹码却没轮到大盲的人。没有等待或漏盲时填 0。')+
      '<details '+(old?.duration?'open':'')+'><summary>本段计时记录 · 有实测再填</summary><div class="u-fields">'+
      field('duration'+i,'本段时长',old?.duration?fmtClock(old.duration):'','分:秒，例如 12:30','maxlength="6"')+
      field('firstOut'+i,'首次出局时刻',old?.firstOut?fmtClock(old.firstOut):'','分:秒，例如 08:10','maxlength="6"')+
      '</div>'+tip('都从本段第一手开始算。首次出局限本段出现零余额时填写，未记录请留空。')+'</details></fieldset>';
  }
  // The hand counter is an optional, per-tab aid. It never changes a match on its own.
  // Store seat indices only, scoped to one term and one table. The server owns all scores.
  const notes=new Map();
  const noteKey=(m,kind)=>'sgs-note/'+T.id+'/'+m.id+'/'+kind;
  function readNote(m,kind){
    const key=noteKey(m,kind);
    if(notes.has(key))return notes.get(key);
    try{return JSON.parse(sessionStorage.getItem(key))}catch{return null}
  }
  function writeNote(m,kind,entry){
    const key=noteKey(m,kind);
    notes.set(key,entry);
    try{
      if(entry)sessionStorage.setItem(key,JSON.stringify(entry));
      else sessionStorage.removeItem(key);
    }catch{return false}
    return true;
  }
  function forgetNotes(){
    notes.clear();
    try{
      for(const key of Object.keys(sessionStorage))if(key.startsWith('sgs-note/'))sessionStorage.removeItem(key);
    }catch{}
  }
  function saveAmounts(f,m){
    if(f.dataset.term!==T.id||Number(f.dataset.v)!==m.version||m.status!=='open')return;
    const i=m.rounds.length;
    const fields=$$('.u-entry input[name],.u-entry select[name]',f).map(e=>e.value);
    const {first,rows}=tracker(m),trace=JSON.stringify([first,rows]);
    const recheck=!!f.elements.checkAfterHand;
    if(!writeNote(m,'amounts',{v:m.version,i,fields,trace,recheck})){
      const info=$('.u-draft-note',f);
      if(info)info.textContent='此浏览器无法保存草稿，请保持页面打开。';
    }
  }
  function restoreAmounts(f,m){
    const data=readNote(m,'amounts'),i=m.rounds.length;
    const controls=$$('.u-entry input[name],.u-entry select[name]',f);
    const saved=data?.v===m.version&&data.i===i&&Array.isArray(data.fields)&&
      data.fields.length===controls.length&&['net','balance'].includes(data.fields[0])&&
      data.fields.every(x=>typeof x==='string'&&x.length<=16);
    const {first,rows}=tracker(m);
    const changed=saved&&data.trace!==JSON.stringify([first,rows]);
    const recheck=saved&&(changed||data.recheck);
    if(saved){
      controls[0].value=data.fields[0];
      updateEntries(f,m);
      controls.slice(1).forEach((el,j)=>{
        if(!changed||el.name.startsWith('chip'))el.value=data.fields[j+1];
      });
      if(f.elements['duration'+i].value||f.elements['firstOut'+i].value)$('details',f).open=true;
    }
    if(!saved||changed)prefillHands(f,m);
    const note=recheck?'已恢复草稿，轮盲记录有变化。旧余额可能已过期，请重新核对手数、计时和每人余额。':
      saved?'已恢复上次未提交的数字，请按座位复核。':'本页临时保存未提交的数字，关闭标签页可能丢失。';
    $('.u-entry',f).insertAdjacentHTML('beforebegin','<div class="u-draft"><span class="u-draft-note">'+note+'</span>'+
      (saved?actionBtn('clearAmounts','清除草稿',stampFor(m),'outline'):'')+'</div>');
    if(recheck)$('.u-entry',f).insertAdjacentHTML('afterend',
      '<label class="u-check"><input type="checkbox" name="checkAfterHand" required>已按最后一手重新清点并核对</label>');
  }
  function tracker(m){
    const v=m.version,n=m.players.length,half=m.rounds.length;
    const saved=readNote(m,'blinds');
    let first=half?null:0,rows=[];
    if(saved&&Array.isArray(saved.rows))try{
      const prev=SGSScore.blinds(n,saved.first,saved.rows);
      if(saved.v===v&&saved.half===half&&(half||saved.first===0)){
        first=saved.first;rows=saved.rows;
      }else if(half===1&&saved.half===0&&saved.v+1===v&&saved.first===0&&m.log.at(-1)?.op==='uRound'&&
        m.rounds[0].hands===saved.rows.length&&m.rounds[0].chips.every((x,j)=>(x>0)===prev.alive.includes(j))){
        first=prev.nextFirst;
      }
    }catch{}
    const layout=first===null?null:SGSScore.blinds(n,first,rows);
    return {v,n,half,first,rows,layout};
  }
  const seatCaption=(m,i)=>(i+1)+' 号 '+name(m.players[i]);
  function trackerHint(m){
    const {rows,layout}=tracker(m);
    const msg=!layout?'请确认下段首个大盲':layout.big===null?'本段仅余一人，请清点余额':
      '第 '+(rows.length+1)+' 手 · 大盲 '+seatCaption(m,layout.big);
    return '<div class="u-stage u-tracker"><b>'+msg+'</b>'+actionBtn('blinds','轮盲助手',stampFor(m))+'</div>';
  }
  function blindForm(m){
    const {n,half,first,rows,layout}=tracker(m),st=stampFor(m);
    let body=timerMarkup(m);
    if(half&&rows.length===0){
      body+=tip('中场全员重新领 400。下段从上段最后一个大盲的下一席开始，请按实况核对。')+
        '<label>下段首个大盲<select id="nextBlind"><option value="">选择座位</option>'+
        m.players.map((id,i)=>'<option value="'+i+'" '+(i===first?'selected':'')+'>'+seatCaption(m,i)+'</option>').join('')+'</select></label>';
    }
    if(layout){
      const {big,small,dealer,alive}=layout;
      if(big===null||rows.length===100)body+=tip('本段结束，请核对手数与余额。');
      else body+='<h3>第 '+(rows.length+1)+' 手</h3><div class="u-seats">'+
        [[big,'大盲 20'],[small,alive.length===2?'小盲 10 · 庄家':'小盲 10'],...(alive.length>2?[[dealer,'庄家']]:[])].map(
          ([i,role])=>'<div><small>'+role+'</small><strong>'+seatCaption(m,i)+'</strong></div>').join('')+'</div>'+
        tip('这手结束后，勾选本手新出局者。弃牌但还有筹码的人不勾。')+
        '<div class="u-picks">'+alive.map(i=>checkBox('out',i,seatCaption(m,i))).join('')+'</div>'+
        '<div class="u-actions">'+actionBtn('hand','本手完成',st,'dark')+'</div>';
      if(rows.length){
        body+=tip('已记 '+rows.length+' 手，'+alive.length+' 人仍有筹码。此时结束本段，'+layout.missed+' 人未轮到大盲。')+
          '<div class="u-actions">'+actionBtn('undoHand','撤回上一手',st)+actionBtn('round','核账并填手数',st)+'</div>';
      }
    }
    show(pageTitle(m)+' · '+(half?'下':'上')+'段轮盲',body+
      tip('只在当前标签页辅助记手。请由同一人全程记录，切换设备后需手动核对。余额提交前不会写入积分册。'),'u-dialog');
    const sel=$('#nextBlind',dialog);
    if(sel)sel.addEventListener('change',()=>{
      if(m.version!==match(m.id)?.version)return explain('本桌记录已有更新，请重新打开。');
      writeNote(m,'blinds',{v:m.version,half,rows:[],first:sel.value===''?null:Number(sel.value)});
      blindForm(m);render();
    });
    tick();
  }
  function trackHand(m,undo){
    const {v,n,half,first,rows}=tracker(m);
    const out=$$('input[name="out"]:checked',dialog).map(e=>Number(e.value));
    const next=undo?rows.slice(0,-1):[...rows,out];
    try{SGSScore.blinds(n,first,next)}catch(e){return explain(e.message)}
    const saved=writeNote(m,'blinds',{v,half,first,rows:next});
    blindForm(m);
    if(!saved)explain('浏览器未允许临时保存，请保持此页打开并手工留底。');
    render();
  }
  function prefillHands(f,m){
    const i=m.rounds.length,{layout,rows}=tracker(m);
    if(!rows.length)return;
    f.elements['hands'+i].value=String(rows.length);
    f.elements['missed'+i].value=String(layout.missed);
    $('.u-observations',f).insertAdjacentHTML('beforebegin',tip('已按本页轮盲记录填入手数和漏盲人数，请按实际情况复核。'));
  }
  function roundForm(m,correct=false){
    const n=m.rounds.length,tx=m.game==='tx';
    const howMany=correct?'<label>更正后已完成的'+(tx?'段数':'局数')+'<select name="count">'+
      Array.from({length:limit(m)+1},(_,j)=>'<option value="'+j+'" '+(j===n?'selected':'')+'>'+j+' '+(tx?'段':'局')+'</option>').join('')+'</select></label>'+
      tip('减少数量将撤回末尾记录。原值保存在操作记录，新结果须重新复核。'):'';
    const content=(tx?tip('逐座复点，可切换余额与本段净赢。'+(n===0&&!correct?'看到保存成功后再收码重发。':'')):
      tip('A 队　'+duo(m,0)+'<br>B 队　'+duo(m,2)))+howMany+
      (correct?Array.from({length:limit(m)},(_,i)=>roundEditor(m,i)).join(''):roundEditor(m,n))+
      (correct?reasonField():'')+byField();
    simpleForm(pageTitle(m)+(correct?' · 更正':' · 记分'),correct?'uCorrect':'uRound',content,
      correct?'保留原值并更正':n===limit(m)-1?'保存并交复核':'核对并保存',m,tx);
    if(tx&&!correct)restoreAmounts($('form',dialog),m);
    updateEntries($('form',dialog),m);
  }
  function updateCounter(counter){
    const values=$$('[data-chip-value]',counter),status=$('[role=status]',counter);
    const valid=values.every(e=>/^[0-9]{0,2}$/.test(e.value)&&Number(e.value)<=(e.dataset.chipValue==='10'?40:20));
    const amount=values.reduce((v,e)=>v+Number(e.value)*Number(e.dataset.chipValue),0);
    status.textContent=valid?'余额 '+amount+' 点 · 两种 10 点合计':'两种 10 合计最多 40 枚，其余面值各最多 20 枚。';
    return valid&&values.some(e=>e.value!=='')?amount:null;
  }
  function chipAction(k,d){
    const f=$('form[data-form=unified]',dialog);
    if(!f||!['uRound','uCorrect'].includes(f.dataset.op))return;
    const m=match(f.dataset.match),item=$('.u-entry[data-index="'+d.i+'"]',f);
    if(!item||!m||m.version!==Number(f.dataset.v))return explain('本桌有新记录，请重新核对。');
    const counter=$('.u-counter',item),inputs=$$('.u-amount input',item),pick=$('[data-to-seat]',counter);
    if(k==='counter'){
      counter.hidden=!counter.hidden;
      if(!counter.hidden){
        pick.value=String(Math.max(0,inputs.findIndex(el=>el.value==='')));
        $('[data-chip-value]',counter).focus();
      }
      return;
    }
    if(k==='sign'){
      const e=inputs[d.seat];
      if(item.dataset.unit==='net'&&e.value!=='')e.value=String(-Number(e.value));
      e.focus();
    }else{
      const amount=updateCounter(counter);
      if(amount===null||amount>400*m.players.length)return explain('请核对枚数，余额不能超过本桌全部筹码。');
      const e=inputs[Number(pick.value)];
      e.value=String(amount-(item.dataset.unit==='net'?400:0));
      for(const el of $$('[data-chip-value]',counter))el.value='';
      updateCounter(counter);
      const next=inputs.findIndex(el=>el.value==='');
      if(next<0){counter.hidden=true;e.focus()}
      else{pick.value=String(next);$('[data-chip-value]',counter).focus()}
      $('.dialogError',dialog).hidden=true;
    }
    updateEntries(f,m);
    if(f.dataset.op==='uRound')saveAmounts(f,m);
  }
  function updateEntries(f,m){
    const count=f.elements.count?Number(f.elements.count.value):limit(m);
    let valid=true;
    for(const item of $$('.u-entry',f)){
      const i=Number(item.dataset.index);
      item.hidden=item.disabled=i>=count;
      if(item.disabled||m.game!=='tx')continue;
      const unit=f.elements['unit'+i].value,net=unit==='net';
      const fields=$$('input[name="chip'+i+'"]',item);
      if(unit!==item.dataset.unit){
        for(const el of fields){
          if(el.value!=='')el.value=String(Number(el.value)+(net?-400:400));
          el.min=String(net?-400:0);el.max=String(400*(fields.length-(net?1:0)));
          el.placeholder=net?'输光填 −400':'输光填 0';
        }
        item.dataset.unit=unit;
        $('.u-unit-tip',item).hidden=!net;
        for(const el of $$('[data-action="un-sign"]',item))el.hidden=!net;
      }
      const amounts=fields.map(el=>el.value);
      const output=$('.u-checksum',item);
      try{
        if(amounts.includes(''))throw Error('已录 '+amounts.filter(Boolean).length+' / '+m.players.length+' 位，合计 '+amounts.reduce((a,b)=>a+Number(b),0)+' 点。');
        SGSScore.readChips(amounts.map(Number),m.players.length,net);
        output.textContent='已对平 · '+(net?'净赢合计 0，余额 ':'')+(m.players.length*400)+' 点。请按座位复核。';
        output.classList.remove('u-invalid');
      }catch(e){valid=false;output.textContent=e.message;output.classList.add('u-invalid')}
    }
    $('button[type=submit]',f).disabled=!valid;
  }
  function readRound(data,m,i){
    if(m.game==='gd')return data.get('gd'+i);
    const chips=SGSScore.readChips(data.getAll('chip'+i).map(Number),m.players.length,data.get('unit'+i)==='net');
    const r={chips,hands:Number(data.get('hands'+i)),wait:Number(data.get('wait'+i)),missed:Number(data.get('missed'+i))};
    for(const key of ['duration','firstOut']){
      const t=String(data.get(key+i)||'').trim().replace('：',':');
      if(!t)continue;
      const mmss=/^(\d{1,3}):([0-5]\d)$/.exec(t);
      const s=mmss?Number(mmss[1])*60+Number(mmss[2]):0;
      if(s<1||s>7200)throw Error('请用 分:秒 填写计时，例如 12:30，最长 120 分钟。');
      r[key]=s;
    }
    if(r.firstOut&&(!r.duration||r.firstOut>r.duration||!chips.includes(0)))throw Error('首次出局需有零余额，且不能晚于本段时长。');
    return r;
  }
  function changeForm(op,m){
    const second=['uVoid','uPenalty'].includes(op);
    const text={
      uHold:'争议期间成绩暂停计入，原来的场次顺序保留。管理员处理后才能继续。',
      uResume:'已录内容保留。完整的比赛退回待复核，未完成的比赛回到记分中。计时沿用开桌时间。',
      uVoid:'整桌作废后，无过错成员可另排补赛。经核实的纪律零分仍占用名额。请由两名无利害关系者核准。',
      uRestore:'恢复后先冻结，撤销本次作废时的处分，保留作废前已核准的纪律零分。存在同日冲突时会阻止恢复，解冻后需重新复核。',
      uPenalty:'只勾选经核实须记零分的成员，取消勾选可撤销原处分。其他人的原始成绩保留。'
    };
    const people=second&&m.official?'<h3>纪律零分 · 可不选</h3><div class="u-picks">'+
      m.players.map(id=>checkBox('penalties',id,name(id),m.penalties.includes(id))).join('')+'</div>':'';
    simpleForm(ops[op]+' · '+pageTitle(m),op,tip(m.day+'　'+m.players.map(name).join('、'))+
      tip(text[op])+people+reasonField()+byField()+(second?field('reviewer','第二位负责人署名','','与操作人不同','required maxlength="16"'):''),
      '确认'+ops[op],m);
  }
  function confirmForm(m){
    const r=result(m),tx=m.game==='tx';
    const rows=m.players.map((id,i)=>'<div class="u-record"><b>'+name(id)+'</b><span>'+(tx?
      m.rounds[0].chips[i]+' / '+m.rounds[1].chips[i]+'　净赢 '+plus(r.net[i]):(i<2?'A':'B')+' 队　'+(i<2?r.a:r.b)+' 分')+'</span><strong>'+scoreAt(m,r,i)+'</strong></div>').join('');
    simpleForm('复核 · '+pageTitle(m),'uConfirm',tip(m.day+' · '+(m.official?'正式赛':'交流赛')+'　记分员 '+esc(m.signer))+
      (!tx?tip('四局顺序　'+m.rounds.join('　')):'')+rows+
      tip('请另一位成员对照现场记录复算，复核后结算。')+byField(true),'核对无误并结算',m);
  }
  function onInput(e){
    const f=e.target.closest('form[data-form="unified"]');
    if(!f||!T)return;
    if(f.dataset.op==='uOpen')return updateOpen(f);
    if(f.dataset.op==='uDraw')return updateDraw(f,e.target);
    if(e.target.matches('[data-chip-value]'))updateCounter(e.target.closest('.u-counter'));
    const m=match(f.dataset.match);
    if(m&&['uRound','uCorrect'].includes(f.dataset.op)){
      updateEntries(f,m);
      if(f.dataset.op==='uRound'&&m.game==='tx'&&e.target.closest('.u-entry'))saveAmounts(f,m);
    }
  }
  dialog.addEventListener('input',onInput);
  dialog.addEventListener('change',onInput);
  dialog.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.isComposing&&e.target.matches('[data-person-search]'))e.preventDefault();
  });

  const phoneKey=pendingKey+'/unified';
  let receipt=null;
  if(mobile){
    try{const p=JSON.parse(sessionStorage.getItem(phoneKey));if(p?.term&&p.req&&p.match)receipt=p}catch{}
  }
  function saveReceipt(body){
    receipt=body;
    try{if(body)sessionStorage.setItem(phoneKey,JSON.stringify(body));else sessionStorage.removeItem(phoneKey)}
    catch{availableStorage=false}
  }
  function localRetry(){
    if(!receipt)return '';
    return '<div class="queueBox"><b>上一次提交还没收到回执</b>'+tip('请用原编号重试。网络恢复前请保留本页。')+
      '<div class="u-actions">'+actionBtn('retry','原编号重试',{},'dark')+actionBtn('inspect','核对待交记录')+'</div></div>';
  }
  async function send(body,retry=false){
    if(busy||syncing||!T||body.term!==T.id)return;
    if(mobile){
      if(receipt&&!retry)return explain('请先核对上次提交。');
      if(body.match!==term().matches[0]?.id)return explain('本桌已变更，请核对原记录。');
      saveReceipt(body);
    }
    const label=ops[body.op]||({uTarget:'评奖场次设置',uRename:'昵称修改',uPlayers:'登记'})[body.op];
    const success=await write(body,label+'已保存。',()=>{
      if(mobile)saveReceipt(null);
      if(body.match){
        const updated=match(body.match);
        if(updated?.game==='tx'){
          writeNote(updated,'amounts',null);
          if(body.op!=='uRound'||updated.rounds.length===2)writeNote(updated,'blinds',null);
        }
      }
      if(body.by&&body.op!=='uConfirm')lastBy=body.by;
      if(body.op==='uOpen'||body.op==='uDraw'){selectedID=term().matches.at(-1)?.id;section='tables'}
      if(body.op==='uPlayers')section='tables';
    },null,e=>{
      if(mobile&&!retry&&e.status>=400&&e.status<500)saveReceipt(null);
    });
    if(mobile&&!success&&T){
      if(receipt&&dialog.open)dialog.close();
      render();
    }
  }
  async function inviteTable(m){
    if(isClub()||mobile)return;
    const tid=T.id,desk='u.'+tid+'.'+m.id;
    link=null;
    show('本桌扫码',tip('正在准备记分链接…'),'u-dialog');
    const anchor=$('.dialogBody',dialog);
    const info=await api('invite?term='+tid+'&desk='+desk);
    if(!anchor.isConnected||!dialog.open||T?.id!==tid)return;
    const {key,lan,ips}=info,address='/#table='+key;
    link={desk,key,lan,tid,match:m.id};
    const options=ips.map(ip=>'<option value="'+esc(ip)+'" '+(lan.startsWith('http://'+ip+':')?'selected':'')+'>'+esc(ip)+'</option>').join('');
    const st=stampFor(m);
    show(pageTitle(m)+' · 手机记分',tip('只在可信局域网使用。链接持有人可查看本桌、记分、冻结和复核，请只交给记分员。')+
      (lan?'<div class="qrFrame">'+qrSVG(lan+address)+'</div>'+tip('连接同一个 Wi-Fi，用系统相机扫码。'+statusWord(desk))+
        '<div class="u-actions">'+actionBtn('copy','复制链接',st)+actionBtn('renew','更换桌码',st)+btn('networkOff','关闭全部接入','outline')+'</div>':'')+
      (ips.length&&(!lan||ips.length>1)?'<div class="joinControls"><label>局域网地址<select id="uAddress">'+options+'</select></label>'+
        actionBtn('enable',lan?'切换地址':'开启手机接入',st,'dark')+'</div>':!lan?tip('未找到可用的局域网地址。可在本机模拟本桌手机。'):'')+
      '<div class="inviteSim">'+(native?actionBtn('simulate','在本机模拟本桌手机',st):
        '<a class="btn outline" target="_blank" rel="noopener noreferrer" href="'+esc(location.origin+address)+'">在本机模拟本桌手机</a>')+'</div>','u-dialog');
  }
  async function phoneAction(key,m){
    const prior=link;
    if(!prior||prior.match!==m.id||prior.tid!==T.id||mobile||isClub())return;
    if(key==='copy'){
      await copyToBoard(prior.lan+'/#table='+prior.key);return toast('已复制本桌链接。');
    }
    if(key==='simulate'){await api('native/phone',{key:prior.key});return dialog.close()}
    if(key==='renew')return show('更换桌码',tip('原链接会立即失效，请先核对手机待交记录。')+actionBtn('renewNow','已核对，更换本桌码',stampFor(m),'dark'),'u-dialog');
    if(key==='renewNow')await api('change-code',{term:T.id,desk:prior.desk,version:m.version,key:prior.key});
    if(key==='enable'){
      const data=await api('network',{ip:$('#uAddress',dialog).value});
      if(state.lan!==data.lan)state.activity={};
      state.lan=data.lan;render();
    }
    if(T?.id===prior.tid&&dialog.open&&prior===link)return inviteTable(m);
  }


  async function action(d){
    const k=d.action.slice(3);
    if(k==='rules')return rules();
    if(k==='inspect'&&receipt){
      return show('核对待交记录',tip('请对照主机上的本桌记录，缺失的部分交由负责人补录。清除仅影响本机的待交副本。')+
        '<pre>'+esc(JSON.stringify(receipt,null,2))+'</pre>'+actionBtn('clear','已核对，清除待交副本',{},'dark'),'u-dialog');
    }
    if(k==='clear'&&mobile){saveReceipt(null);dialog.close();return T?render():niceFail('请重新扫码连接。')}
    if(!T)return;
    if(k==='retry'&&mobile&&receipt)return send(receipt,true);
    if(k==='screen'){screen=!screen;mode='all';return go('unified')}
    if(k==='section'){section=d.key;visible=40;return go('unified')}
    if(k==='roster'){section='people';return go('unified')}
    if(k==='allRanks'){mode='all';section='rank';return go('unified')}
    if(k==='mode'){mode=d.key;return render()}
    if(k==='filter'){listFilter=d.key;visible=40;return render()}
    if(k==='more'){visible+=40;return render()}
    if(k==='pick'){selectedID=d.match;return render()}
    if(k==='profile')return profile(d.id);
    if(k==='visibility'||k==='visibilityConfirm'){
      if(!canSetNames())return explain('只有管理员可更改姓名显示范围。');
      const publish=!named();
      if(d.term!==T.id||Number(d.rev)!==state.rev||d.show!==(publish?'1':'0')){
        if(dialog.open)dialog.close();
        return explain('学期或名单已更新，请重新核对后再操作。');
      }
      if(k==='visibility')return confirmBox(publish?'公开社员姓名？':'改回公开代号？',
        '「'+T.name+'」'+(publish?'的社员姓名和战绩将对所有打开链接的人可见，无需登录。请先核对名单和公开范围。指导老师不公开姓名。':
        '的公开页面将改用代号。管理员和记分员仍能看到社员姓名，已有成绩不变。'),
        'un-visibilityConfirm',publish?'确认公开姓名':'确认改用代号',{term:T.id,rev:state.rev,show:d.show},publish);
      if(!dialog.open||!$('[data-action=un-visibilityConfirm]',dialog))return;
      return write({op:'rosterVisibility',publicPlayerNames:publish,rev:Number(d.rev)},publish?'已公开本学期社员姓名。':'已改用公开代号。');
    }
    const m=match(d.match);
    if(d.match&&(!m||m.version!==Number(d.v))){
      if(dialog.open)dialog.close();
      return explain('本桌有新记录，请重新核对。');
    }
    if(k==='detail')return recordDetails(m);
    if(!canAct(k))return explain('当前为只读状态。');
    if(['counter','putCount','sign'].includes(k))return chipAction(k,d);
    if(Object.hasOwn(finalOps,k))return seasonForm(k);
    if(k==='ai')return previewAI();
    if(k==='add'&&owner())return addPlayers();
    if(k==='choose'&&!mobile)return show('综合赛 · 开桌',tip('先确认所有人的选择，再锁定名单。')+
      '<div class="u-actions">'+openButtons()+'</div>','u-dialog');
    if(k==='open'&&!mobile)return openForm(d.game);
    if(k==='draw'&&!mobile)return drawForm();
    if(k==='assign'&&!mobile){
      const f=$('form[data-op="uDraw"]',dialog);
      if(!f||!dialog.open)return;
      for(const button of $$('[data-action=un-assign]',f)){
        const active=button.dataset.key===d.key;
        if(active)f.dataset.assign=d.key;
        button.classList.toggle('u-on',active);
        button.setAttribute('aria-pressed',String(active));
      }
      return;
    }
    if(k==='rename'&&allowRename(d.id)){
      const p=term().players.find(p=>p.id===d.id);
      if(linkedMember(d.id))return simpleForm('更正社员姓名','uRename','<input type="hidden" name="player" value="'+p.id+'">'+
        field('name','名册姓名',p.name,'','required maxlength="16"')+
        tip('同步更新名册和综合赛。保留原编号、历史成绩与当天参赛限制。'+(named()?'更正后的社员姓名无需登录即可查看。':'公开代号会更新，请单独告知本人。')+'固定搭档的历史姓名保持原样。'),'确认更正');
      if(p)simpleForm('修改参赛昵称','uRename','<input type="hidden" name="player" value="'+p.id+'">'+
        field('name','公开昵称',p.name,'','required maxlength="16"')+tip('编号与历史成绩保留，所有比赛同步更新昵称。'),'保存昵称');
      return;
    }
    if(k==='target'&&owner())return simpleForm('设置评奖场次','uTarget',
      field('target','统一评奖场次 · 4 至 12',term().target,'','type="number" required min="4" max="12"')+
      tip('默认计最先登记的 8 场。首桌正式赛开出后锁定。'),'保存场数');
    if(!m)return;
    if(k==='invite')return inviteTable(m);
    if(k==='clearAmounts'&&m.game==='tx'&&m.status==='open'){
      writeNote(m,'amounts',null);
      return roundForm(m);
    }
    if(['copy','enable','renew','renewNow','simulate'].includes(k))return phoneAction(k,m);
    if(['blinds','hand','undoHand'].includes(k)&&m.game==='tx'&&m.status==='open'){
      return k==='blinds'?blindForm(m):trackHand(m,k==='undoHand');
    }
    if(k==='round')return roundForm(m);
    if(k==='confirm')return confirmForm(m);
    if(k==='hold')return changeForm('uHold',m);
    if(!owner())return;
    if(k==='correct')return roundForm(m,true);
    const op={resume:'uResume',void:'uVoid',restore:'uRestore',penalty:'uPenalty'}[k];
    if(op)return changeForm(op,m);
  }
  async function submit(f){
    const d=f.dataset,op=d.op,data=new FormData(f);
    if(!T||T.id!==d.term||!canAct(op)||!f.isConnected||!dialog.open)return explain('学期或当前权限已变更。');
    const val=k=>String(data.get(k)??'').trim();
    const body={op,req:uid(),term:d.term};
    if(!d.match){
      if(String(state.rev)!==d.rev)return explain('积分册已更新，请重新打开表单核对。');
      body.rev=state.rev;
    }
    if(op==='ai')return askAI(val('uProvider'));
    if(Object.hasOwn(finalOps,op)){
      body.by=val('by');
      if(op!=='uReview'){
        body.reviewer=val('reviewer');
        if(norm(body.reviewer)===norm(body.by))return explain('请由另一位负责人复核。');
        if(op==='uReopen')body.reason=val('reason');
      }
    }else if(op==='uTarget')body.target=Number(val('target'));
    else if(op==='uRename'){
      if(!allowRename(val('player')))return explain('请在社团名单中核对该成员。');
      Object.assign(body,{name:val('name'),player:val('player')});
      if(linkedMember(body.player))body.syncMember=true;
    }
    else if(op==='uPlayers'){
      body.names=[...data.getAll('import'),...val('names').split(/\r?\n/).map(n=>n.trim()).filter(Boolean)];
      if(!body.names.length)return explain('请填写或选择至少一名社员。');
    }else if(op==='uDraw'){
      Object.assign(body,drawChoices(f),{day:val('day'),minutes:Number(val('minutes')),slow:data.has('slow'),by:val('by')});
    }else if(op==='uOpen'){
      Object.assign(body,{day:val('day'),game:val('game'),number:Number(val('number')),players:data.getAll('players'),
        official:val('official')==='1',minutes:Number(val('minutes')||35),slow:data.has('slow'),by:val('by')});
    }else{
      const m=match(d.match);
      if(!m||m.version!==Number(d.v))return explain('本桌有新记录，请关闭并核对，避免覆盖他人的记分。');
      Object.assign(body,{match:m.id,version:m.version,by:val('by')});
      if(op==='uRound'){
        if(f.elements.checkAfterHand&&!data.has('checkAfterHand'))return explain('请按最后一手重新清点。');
        body.round=readRound(data,m,m.rounds.length);
      }
      if(op==='uCorrect')body.rounds=Array.from({length:Number(val('count'))},(_,i)=>readRound(data,m,i));
      if(data.has('reason'))body.reason=val('reason');
      if(data.has('reviewer'))Object.assign(body,{reviewer:val('reviewer'),penalties:data.getAll('penalties')});
      if(op==='uConfirm'&&norm(m.signer)===norm(body.by)||body.reviewer&&norm(body.reviewer)===norm(body.by))return explain('请由另一位成员复核。');
    }
    await send(body);
  }
  document.addEventListener('keydown',e=>{
    if(screen&&tab==='unified'&&e.key==='Escape'&&!dialog.open){screen=false;render()}
  });
  return {reset,nav,page,phone,mounted,action,submit,syncClock,forgetNotes,hasReceipt:()=>!!receipt};
})();
