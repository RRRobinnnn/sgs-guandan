'use strict';
// Unified events are separate from the legacy fixed-pair desks. The same controls are used
// by the local admin, a scoped phone and a signed-in league scorekeeper.
const SGSLeague=(()=>{
  const {titles,status,mean,result,board,diagnostics}=SGSScore;
  const ops={uOpen:'开桌',uDraw:'随机分桌',uRound:'记分',uConfirm:'复核',uCorrect:'更正',uHold:'冻结',uResume:'解冻',uVoid:'作废',uRestore:'恢复',uPenalty:'纪律处理'};
  const activeMatch=m=>['open','submitted','hold'].includes(m.status);
  const owner=()=>!mobile&&(!isClub()||cloudAdmin());
  const writable=()=>!viewing()&&state.unifiedVersion===1&&!sessionError;
  const term=()=>T.unified||{schema:1,target:8,players:[],matches:[]};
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
  const reset=()=>{section='tables';selectedID='';mode='all';listFilter='all';visible=40;screen=false;link=null;lastBy='';aiReply=null};
  function tip(text){return '<p class="u-tip">'+text+'</p>'}
  function panel(title,body,extra=''){
    return '<section class="u-panel"><div class="u-heading"><h2>'+title+'</h2>'+extra+'</div>'+body+'</section>';
  }
  const blank=(title,info,buttons='')=>'<div class="u-empty"><h3>'+title+'</h3>'+tip(info)+buttons+'</div>';
  const choices=(act,current,labels)=>'<div class="u-switch">'+Object.entries(labels).map(([key,label])=>
    actionBtn(act,label,{key},current===key?'u-on':'','aria-pressed="'+(current===key)+'"')).join('')+'</div>';
  const stat=(value,caption)=>'<div><strong>'+value+'</strong><small>'+caption+'</small></div>';
  function rules(){
    const t=term();
    show('综合赛 · 计分与公平',[
      '<h3>一人一个编号，项目自由选</h3>',
      tip('正式赛先私下选项目、再公开名单。每人每天一场，开桌顺序决定前 '+t.target+' 场。交流赛只留记录。老掼蛋联赛照常记分，不追溯到个人榜。'),
      '<h3>掼蛋 · 抽签组队</h3>',tip('四局内固定搭档，头游至末游为 5、3、2、1。团队总分合计 44，两位搭档各得 50 + 2.5 × 本队净胜分。'),
      '<h3>德州 · 每段 400 点</h3>',tip('4–8 人，盲注 10/20，不涨盲、不补码。随机第一大盲。之后每手按顺时针找下一位有筹码者做大盲，逆推小盲和庄家。中场记完余额重发，所有人回桌，大盲顺延。'),
      tip('额外筹码留在盒内，禁止转赠或兑换。等值找零当众完成。退回无人跟进的投入，再按投入层级分池。零头从庄位左边第一位该池赢家起顺时针分。'),
      tip('净赢 x = 两段余额之和 − 800。P 为全桌正收益合计，M 为最大绝对输赢，D = 10 + max(60, (P + M) ÷ 2)，K = 12 + 4 × 人数。表现分 = 50 + K × x ÷ D。'),
      '<h3>复核与评奖</h3>',tip('另一位成员核对并署名后结算。署名是现场确认记录，不能证明真实身份。有争议先冻结，原顺序占位。故意破坏经核实者记纪律零分。更正留痕，积分按原值重算。'),
      tip('综合积分 = 1000 + 各计入场次的（表现分 − 50）之和 ÷ √已计场次。'+threshold()+'。之后的正式赛只计单项，单项按场均排名。同分并列。'),
      tip('30 分钟八人桌、少于 40 分钟的八人慢桌建议交流。到提醒时停止开新手，打完当前手。短暂离席照交盲注、自动弃新手。争议请留手次、底池与见证，由两名无利害关系者复核，期末预留 48 小时申诉。')
    ].join(''),'u-dialog');
  }
  function page(){
    if(state.unifiedVersion!==1)return blank('当前服务尚未升级','本机与公网分别保存。这个联网服务仍使用旧版，请先在本机体验综合赛，管理员升级服务后再连接。',btn('nav','返回掼蛋现场','dark',{to:'home'}));
    const u=term(),b=board(u);
    const on=u.matches.filter(activeMatch),done=u.matches.filter(m=>m.official&&m.status==='confirmed').length;
    if(screen)return '<div class="u-room u-cast"><div class="u-heading"><h1>'+esc(T.name)+' · 综合赛</h1>'+
      actionBtn('screen','退出大屏',{},'dark')+'</div>'+ranking(b,true)+'</div>';
    return '<div class="u-room"><div class="u-top"><div><small>SGS　/　'+esc(T.name)+(T.demo?'　·　仅供试记':'')+'</small><h1>综合赛</h1></div><div class="u-actions">'+
      actionBtn('rules',icon('book-open',16)+'计分规则')+actionBtn('screen',icon('monitor-up',16)+'大屏')+
      btn('export',icon('download',16)+'导出成绩','outline')+'</div></div>'+
      choices('section',section,{tables:'比赛现场',rank:'个人榜',history:'比赛记录',people:'社员',stats:'公平性复盘'})+
      (section==='tables'?(on.length?tables(on):
        '<div class="u-hero"><div><small>掼蛋 × 德州　/　个人赛</small><h2>今天，想打哪一场？</h2>'+
        '<p>掼蛋四局，德州上下两段。每人每天一场正式赛。</p><div class="u-actions">'+openButtons(true)+
        '</div></div><div class="u-metrics">'+stat(u.players.length,'社员')+stat(done,'已确认正式赛')+stat(u.target,'评奖场次')+'</div></div>'+start(u))+ranking(b,false,true):
      section==='rank'?ranking(b):section==='history'?historyPage(u):section==='people'?peoplePage(u,b):fairness(u))+'</div>';
  }
  function openButtons(hero=false){
    if(!writable())return '<b>观众席 · 只读</b>';
    const primary=hero?'u-main':'dark',secondary=hero?'u-ghost':'outline';
    if(term().players.length<4)return owner()?actionBtn('add','登记参赛社员',{},primary):'<b>等待管理员登记社员</b>';
    return actionBtn('open','掼蛋开桌',{game:'gd'},primary)+actionBtn('open','德州开桌',{game:'tx'},secondary)+
      (term().players.length>=8?actionBtn('draw','多人随机分桌',{},secondary):'');
  }
  function start(u){
    if(u.players.length<4)return panel('开赛准备',tip('在「社员」里登记至少 4 个公开昵称。可从原固定队中选择，不会改动原有队伍、历史积分或私有名单。')+
      '<div class="u-actions">'+actionBtn('section','查看社员',{key:'people'})+btn('nav','原掼蛋联赛','outline',{to:'home'})+'</div>');
    return panel('下一场',tip('先收齐报名，再开桌抽签。掼蛋 4 人一桌，德州 4–8 人一桌。正式赛开桌后锁定项目与座位。')+
      '<div class="u-actions">'+actionBtn('section','查看历史',{key:'history'})+btn('nav','原掼蛋联赛','outline',{to:'home'})+'</div>');
  }
  function ranking(b,cast=false,compact=false){
    const kind=compact?'all':mode, single=kind!=='all';
    const list=single?b.singles(kind):b.rows.filter(p=>p.n||p.pending);
    const tabs=compact?actionBtn('section','全部榜单',{key:'rank'}):choices('mode',kind,{all:'综合',gd:'掼蛋',tx:'德州'});
    if(!list.length)return panel('个人榜',blank('等待第一份成绩','正式赛完成复核后自动更新。交流赛不计入排名。'),tabs);
    const title=single?titles[kind]+'个人榜':'个人综合榜';
    const rows=(compact?list.slice(0,5):list).map(r=>{
      const score=single?mean(r[kind]):r.score,count=single?r[kind].length:r.n;
      return '<div class="u-standing"><span class="u-num">'+(r.rank||'·')+'</span>'+
        actionBtn('profile',esc(r.name),{id:r.id},'u-name')+'<span class="u-count">'+(single?'正式赛':r.group)+' · '+count+' 场'+
        (!single&&r.pending?' · '+r.pending+' 待核':'')+'</span><strong>'+num(score)+'</strong></div>';
    }).join('');
    return panel(title,tip(single?'正式单项赛按场均表现分排列，含评奖场次以外的成绩。':threshold()+'。每组独立排名，待核先占位。')+rows,tabs);
  }
  function profile(id){
    const p=board(term()).people.get(id);
    if(!p)return;
    show(p.name+' · 个人战绩','<div class="u-summary">'+stat(num(p.score),'综合积分')+stat(num(mean(p.gd)),'掼蛋场均')+
      stat(num(mean(p.tx)),'德州场均')+'</div>'+tip(p.group+' · 计入 '+p.n+' 场 · 待核 '+p.pending+' 场')+
      p.events.slice().reverse().map(({m,value,use})=>'<div class="u-record">'+actionBtn('detail',m.day+'　'+pageTitle(m),stampFor(m),'u-name')+
        '<span>'+use+'</span><b>'+num(value)+'</b></div>').join('')+(owner()?actionBtn('rename','修改昵称',{id}):''),'u-dialog');
  }
  function peoplePage(u,b){
    const rows=u.players.map(p=>actionBtn('profile','<strong>'+esc(p.name)+'</strong><small>'+b.people.get(p.id).n+' 场 · 查看战绩</small>',{id:p.id},'u-player')).join('');
    return panel('参赛社员 · '+u.players.length,tip('这里使用公开昵称。同一人不要重复登记。改名保留编号和成绩，姓名相同可加班级。')+
      '<div class="u-player-grid">'+rows+'</div>',owner()?actionBtn('add','登记社员',{},'dark'):'')+
      panel('本季评奖门槛',tip('前 '+u.target+' 场正式赛计入。首桌正式赛开出后本学期锁定。'),
        owner()&&!u.matches.some(m=>m.official)?actionBtn('target','设置场数'):'');
  }
  function historyPage(u){
    const ms=u.matches.filter(m=>listFilter==='all'||listFilter===m.game||listFilter===m.status).reverse();
    return panel('比赛记录 · '+ms.length,choices('filter',listFilter,{all:'全部',gd:'掼蛋',tx:'德州',submitted:'待复核',hold:'冻结',void:'作废'})+
      ms.slice(0,visible).map(m=>'<div class="u-record">'+actionBtn('detail',m.day+'　'+pageTitle(m),stampFor(m),'u-name')+
        '<span>'+m.players.map(name).join('、')+'</span>'+tag(m)+'</div>').join('')+
        (ms.length>visible?actionBtn('more','再看 40 场'):ms.length?'':tip('还没有符合筛选条件的比赛。')));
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
    const ready=m.status==='open',can=writable();
    let main='';
    if(tx){
      const n=m.players.length;
      main=timerMarkup(m)+tip('小盲 10 / 大盲 20　·　每段 '+n*400+' 点　·　'+Math.min(n,6)+' 份 A'+(n>6?'、'+(n-6)+' 份 B':'')+'　·　首个大盲为 1 号位')+
        '<details class="u-pack"><summary>查看筹码分配和轮盲</summary>'+tip('A 包　10 × 4　20 × 3　50 × 2　100 × 2<br>B 包　10 × 3　20 × 1　50 × 1　100 × 3<br>每段 400，不补码。大盲顺时针轮转，输光者跳过，中场重发后所有人回桌，大盲顺延。')+'</details>'+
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
      (!mobile&&!isClub()&&['open','submitted'].includes(m.status)?actionBtn('invite',icon('smartphone',16)+'本桌扫码',st):'')+
      (!detail&&!mobile?actionBtn('detail',owner()?'详情与更正':'查看详情',st):'')+
      (can&&(['open','submitted'].includes(m.status)||owner()&&m.status==='confirmed')?actionBtn('hold','冻结',st):'')+
      (owner()&&detail?management(m):'');
    return panel(pageTitle(m),tip(m.day+'　/　第 '+m.sequence+' 场　/　'+(m.official?'正式赛':'交流赛')+'　/　'+m.rounds.length+' / '+limit(m)+(tx?' 段':' 局'))+main+signInfo+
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
    const displaying=tab==='unified'&&!projecting;
    if(!displaying)screen=false;
    document.body.classList.toggle('u-full',displaying&&screen);
    if(displaying){tick();clockTimer=setInterval(tick,1000)}
  }
  function management(m){
    const s=stampFor(m);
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
      panel('下一季权重试算',tip(r.factor===null?'两个项目各积累 30 桌再初查。掼蛋 '+r.gd+' 桌，德州 '+r.tx+' 桌。掼蛋零波动时不提供系数。':
        '供下季验证的 K 乘数为 '+r.factor.toFixed(3)+'。取掼蛋实际标准差与理论值 17.08 之比，上限 50/44。')+
        tip('先按时间分开校准期和验证期，再检查人数、固定搭档和时长。此页不改积分。异常结果需当桌核对，不能据此认定违规。'));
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
    const offered=[];
    for(const p of [...T.teams.filter(t=>!t.retired).flatMap(t=>[t.p1,t.p2]),...(T.members||[]).filter(p=>p.role==='player').map(p=>p.name)]){
      if(!seen.has(norm(p))){offered.push(p);seen.add(norm(p))}
    }
    simpleForm('登记参赛社员','uPlayers',
      tip('综合赛使用独立的公开昵称，记分员可看到名单，参赛后观众也可看到。核对同名人员，避免一人多号。')+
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
  function openForm(gameType='gd'){
    if(term().players.length<4){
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
      '<div class="u-picks">'+u.players.map(p=>checkBox('players',p.id,esc(p.name))).join('')+'</div>'+
      '<div id="uSelection" class="u-checksum" role="status"></div>'+byField()+
      tip('请先收齐报名再登记。开桌后不能重新抽签或切换项目。每天最多计一场，待核也占用名额。'),
      '确认名单并开桌',null,true);
    updateOpen($('form',dialog));
  }
  function updateOpen(f){
    const formData=new FormData(f),date=formData.get('day'),official=formData.get('official')==='1',tx=formData.get('game')==='tx';
    const blocked=new Set();
    for(const m of term().matches.filter(m=>m.day===date)){
      if(activeMatch(m)||official&&m.official){
        for(const id of m.status==='void'?m.penalties:m.players)blocked.add(id);
      }
    }
    const selected=[];
    for(const box of $$('input[name="players"]',f)){
      box.disabled=blocked.has(box.value);
      if(box.disabled)box.checked=false;
      if(box.checked)selected.push(box.value);
    }
    const n=selected.length,slow=formData.has('slow'),minutes=Number(formData.get('minutes'));
    const caution=tx?timeAdvice(n,minutes,slow):'';
    const full=official?selected.filter(id=>term().matches.filter(m=>m.official&&(m.status==='void'?m.penalties:m.players).includes(id)).length>=term().target):[];
    $('#uSelection',f).textContent='已选 '+n+' 人'+(blocked.size?' · 灰色表示已占用':'')+
      (full.length?' · '+full.length+' 人已满额，补位只记单项。':'')+
      caution+(tx?inventoryNotice(date,n):'');
    $('button[type=submit]',f).disabled=(tx?n<4||n>8:n!==4);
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
    const u=term(),b=board(u);
    const rows=u.players.map(p=>'<label class="u-assignment"><span>'+esc(p.name)+
      (b.people.get(p.id).slots>=u.target?'<small>已满额 · 补位</small>':'')+
      '</span><select data-seat="'+p.id+'"><option value="">未参加</option><option value="gd">掼蛋</option><option value="tx">德州</option></select></label>').join('');
    simpleForm('多人随机分桌 · 正式赛','uDraw',
      tip('先私下收齐每个人的选择和调剂意愿。只填最终同意的项目，未同意换项的成员可以轮候。正式桌优先留给未满额成员。')+
      '<div class="u-fields">'+field('day','活动日期',state.today,'','type="date" min="2000-01-01" max="'+state.today+'" required')+
      '<label>德州时长<select name="minutes"><option value="30">30 分钟</option><option value="35" selected>35 分钟</option><option value="40">40 分钟</option></select></label></div>'+
      checkBox('slow','1','德州慢桌 · 末手多留 90 秒')+
      '<div class="u-draw-grid">'+rows+'</div><div id="uSelection" class="u-checksum" role="status"></div>'+byField()+
      tip('确认后同时开桌。系统随机分配掼蛋的桌次与搭档、德州座位和首个大盲。开桌提交仅生效一次。'),
      '锁定选择并随机开桌',null,true);
    updateDraw($('form',dialog));
  }
  function drawChoices(f){
    const groups={gd:[],tx:[]};
    for(const box of $$('select[data-seat]',f)){
      if(box.value&&!box.disabled)groups[box.value].push(box.dataset.seat);
    }
    return groups;
  }
  function updateDraw(f){
    const data=new FormData(f),blocked=new Set();
    for(const m of term().matches){
      if(m.day!==data.get('day')||(!activeMatch(m)&&!m.official))continue;
      for(const id of m.status==='void'?m.penalties:m.players)blocked.add(id);
    }
    for(const el of $$('select[data-seat]',f)){
      el.disabled=blocked.has(el.dataset.seat);
      if(el.disabled)el.value='';
    }
    const {gd,tx}=drawChoices(f),n=tx.length;
    const msg=!gd.length&&!n?'选择本次报名者的项目。':
      gd.length%4?'掼蛋还缺 '+(4-gd.length%4)+' 人凑齐一桌。':
      n>8?'一套筹码只开一桌德州，请安排 '+(n-8)+' 人调剂或轮候。':
      n>0&&n<4?'德州还缺 '+(4-n)+' 人。':'将开 '+(gd.length/4+Number(n>0))+' 桌。';
    $('#uSelection',f).textContent='掼蛋 '+gd.length+' 人 · 德州 '+n+' 人。'+msg+
      (blocked.size?'灰色为当日已占用。':'')+timeAdvice(n,Number(data.get('minutes')),data.has('slow'))+
      inventoryNotice(data.get('day'),n);
    $('button[type=submit]',f).disabled=!(gd.length+n)||gd.length%4!==0||n>8||n>0&&n<4;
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
    return '<fieldset class="u-entry" data-index="'+i+'"><legend>'+(i?'下':'上')+'段余额 · '+(400*n)+' 点</legend>'+
      '<div class="u-fields">'+m.players.map((id,j)=>field('chip'+i,(j+1)+'　'+name(id),old?.chips[j]??'','输光填 0',
        'type="number" min="0" max="'+(400*n)+'" step="10" inputmode="numeric" required')).join('')+'</div>'+
      '<div class="u-checksum" role="status"></div><div class="u-fields u-observations">'+
      count('hands','已完成手数',1,100)+count('wait','最长等待（分）',0,40)+count('missed','漏大盲人数',0,n)+'</div>'+
      tip('最长等待按整分钟记。漏大盲只数本段始终有筹码却没轮到大盲的人。没有等待或漏盲时填 0。')+
      '<details '+(old?.duration?'open':'')+'><summary>本段计时记录 · 有实测再填</summary><div class="u-fields">'+
      field('duration'+i,'本段时长',old?.duration?fmtClock(old.duration):'','分:秒，例如 12:30','maxlength="6"')+
      field('firstOut'+i,'首次出局时刻',old?.firstOut?fmtClock(old.firstOut):'','分:秒，例如 08:10','maxlength="6"')+
      '</div>'+tip('都从本段第一手开始算。首次出局限本段出现零余额时填写，未记录请留空。')+'</details></fieldset>';
  }
  function roundForm(m,correct=false){
    const n=m.rounds.length,tx=m.game==='tx';
    const howMany=correct?'<label>更正后已完成的'+(tx?'段数':'局数')+'<select name="count">'+
      Array.from({length:limit(m)+1},(_,j)=>'<option value="'+j+'" '+(j===n?'selected':'')+'>'+j+' '+(tx?'段':'局')+'</option>').join('')+'</select></label>'+
      tip('减少数量将撤回末尾记录。原值保存在操作记录，新结果须重新复核。'):'';
    const content=(tx?tip('只录本段结束时的余额，逐座复点。'+(n===0&&!correct?'看到保存成功后再收码重发。':'')):
      tip('A 队　'+duo(m,0)+'<br>B 队　'+duo(m,2)))+howMany+
      (correct?Array.from({length:limit(m)},(_,i)=>roundEditor(m,i)).join(''):roundEditor(m,n))+
      (correct?reasonField():'')+byField();
    simpleForm(pageTitle(m)+(correct?' · 更正':' · 记分'),correct?'uCorrect':'uRound',content,
      correct?'保留原值并更正':n===limit(m)-1?'保存并交复核':'核对并保存',m,tx);
    updateEntries($('form',dialog),m);
  }
  function updateEntries(f,m){
    const count=f.elements.count?Number(f.elements.count.value):limit(m);
    let valid=true;
    for(const item of $$('.u-entry',f)){
      const i=Number(item.dataset.index);
      item.hidden=item.disabled=i>=count;
      if(item.disabled||m.game!=='tx')continue;
      const amounts=$$('input[name="chip'+i+'"]',item).map(el=>el.value);
      const output=$('.u-checksum',item);
      try{
        if(amounts.includes(''))throw Error('已录 '+amounts.filter(Boolean).length+' / '+m.players.length+' 位，合计 '+amounts.reduce((a,b)=>a+Number(b),0)+' 点。');
        SGSScore.checkChips(amounts.map(Number),m.players.length);
        output.textContent='已对平 · '+(m.players.length*400)+' 点。请按座位复核。';
        output.classList.remove('u-invalid');
      }catch(e){valid=false;output.textContent=e.message;output.classList.add('u-invalid')}
    }
    $('button[type=submit]',f).disabled=!valid;
  }
  function readRound(data,m,i){
    if(m.game==='gd')return data.get('gd'+i);
    const chips=data.getAll('chip'+i).map(Number);
    SGSScore.checkChips(chips,m.players.length);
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
    if(f.dataset.op==='uDraw')return updateDraw(f);
    const m=match(f.dataset.match);
    if(m&&['uRound','uCorrect'].includes(f.dataset.op))updateEntries(f,m);
  }
  dialog.addEventListener('input',onInput);
  dialog.addEventListener('change',onInput);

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
    if(k==='mode'){mode=d.key;return render()}
    if(k==='filter'){listFilter=d.key;visible=40;return render()}
    if(k==='more'){visible+=40;return render()}
    if(k==='pick'){selectedID=d.match;return render()}
    if(k==='profile')return profile(d.id);
    const m=match(d.match);
    if(d.match&&(!m||m.version!==Number(d.v))){
      if(dialog.open)dialog.close();
      return explain('本桌有新记录，请重新核对。');
    }
    if(k==='detail')return recordDetails(m);
    if(!writable())return explain('当前为只读状态。');
    if(k==='ai')return previewAI();
    if(k==='add'&&owner())return addPlayers();
    if(k==='choose'&&!mobile)return show('综合赛 · 开桌',tip('先确认所有人的选择，再锁定名单。')+
      '<div class="u-actions">'+openButtons()+'</div>','u-dialog');
    if(k==='open'&&!mobile)return openForm(d.game);
    if(k==='draw'&&!mobile)return drawForm();
    if(k==='rename'&&owner()){
      const p=term().players.find(p=>p.id===d.id);
      if(p)simpleForm('修改参赛昵称','uRename','<input type="hidden" name="player" value="'+p.id+'">'+
        field('name','公开昵称',p.name,'','required maxlength="16"')+tip('编号与历史成绩保留，所有比赛同步更新昵称。'),'保存昵称');
      return;
    }
    if(k==='target'&&owner())return simpleForm('设置评奖场次','uTarget',
      field('target','统一评奖场次 · 4 至 12',term().target,'','type="number" required min="4" max="12"')+
      tip('默认计最先登记的 8 场。首桌正式赛开出后锁定。'),'保存场数');
    if(!m)return;
    if(k==='invite')return inviteTable(m);
    if(['copy','enable','renew','renewNow','simulate'].includes(k))return phoneAction(k,m);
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
    if(!T||T.id!==d.term||!writable()||!f.isConnected||!dialog.open)return explain('学期或当前权限已变更。');
    const val=k=>String(data.get(k)??'').trim();
    const body={op,req:uid(),term:d.term};
    if(!d.match){
      if(String(state.rev)!==d.rev)return explain('积分册已更新，请重新打开表单核对。');
      body.rev=state.rev;
    }
    if(op==='ai')return askAI(val('uProvider'));
    if(op==='uTarget')body.target=Number(val('target'));
    else if(op==='uRename')Object.assign(body,{name:val('name'),player:val('player')});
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
      if(op==='uRound')body.round=readRound(data,m,m.rounds.length);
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
  return {reset,nav,page,phone,mounted,action,submit,syncClock,hasReceipt:()=>!!receipt};
})();
