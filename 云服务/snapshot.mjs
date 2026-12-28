// Concatenated after engine.mjs. A snapshot is a portable copy, never a replacement.
const clubSnapshotFormat='sgs-guandan-term';
const clubSnapshotLimit=2_000_000;
const snapshotId=v=>typeof v==='string'&&/^[a-f0-9]{16}$/.test(v);

function snapshotFields(value,required,optional=[],strict=true){
  check(object(value)&&required.every(k=>Object.hasOwn(value,k))&&
    (!strict||Object.keys(value).every(k=>required.includes(k)||optional.includes(k))),
    '备份字段缺失或包含不支持的内容。');
}
function snapshotLabel(v,max){
  const s=label(v,max);
  check(v===s,'备份中的名称或署名格式不正确。');
  return s;
}
function snapshotTime(v){
  check(typeof v==='string'&&/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+08:00$/.test(v),
    '对局录入时间无效。');
  activityDay(v.slice(0,10));
  return v;
}

function snapshotSeason(raw,matches){
  const error='公示、封榜和重开的历史与比赛记录不一致。';
  check(Array.isArray(raw),error);
  const times=[],through=[],releases=[],season=[];
  for(const entry of raw){
    snapshotFields(entry,['op','by','at','through','reviewer','reason']);
    check(int(entry.through,1,matches.length),error);
    const item=unifiedSeasonEntry(entry,season.at(-1),snapshotTime(entry.at),entry.through);
    check(equal(item,entry),error);
    if(item.op==='uReview'){
      times.push(item.at);
      through.push(item.through);
    }else if(item.op==='uReopen')releases.push(item.at);
    season.push(item);
  }
  if(!times.length)return season;
  if(releases.length<times.length){
    check(through.at(-1)===matches.length,error);
    unifiedReviewable(matches,times.at(-1));
  }
  // A later correction after reopening must not invalidate a settled review.
  // Timestamps have one-second precision, so either boundary can coincide.
  function bound(xs,value,after=false){
    let lo=0,hi=xs.length;
    while(lo<hi){
      const i=(lo+hi)>>1;
      if(xs[i]<value||(after&&xs[i]===value))lo=i+1;
      else hi=i;
    }
    return lo;
  }
  const confirmed=new Array(times.length+1).fill(0);
  for(const m of matches){
    const first=bound(through,m.sequence);
    check(first===times.length||m.started<=times[first],error);
    check(!first||releases[first-1]<=m.started,error);
    let covered=first;
    for(const [i,entry] of m.log.entries()){
      const cut=bound(times,entry.at);
      check(!cut||releases[cut-1]<=entry.at,error);
      if(!['uConfirm','uPenalty','uVoid'].includes(entry.op))continue;
      const start=Math.max(first,cut);
      const end=m.log[i+1]?bound(times,m.log[i+1].at,true):times.length;
      if(end<=start)continue;
      check(start<=covered,error);
      covered=Math.max(covered,end);
      if(m.official&&entry.op!=='uVoid'){
        confirmed[start]++;
        confirmed[end]--;
      }
    }
    check(covered===times.length,error);
  }
  let count=0;
  for(let i=0;i<times.length;i++){
    count+=confirmed[i];
    check(count>0,error);
  }
  return season;
}

// Player and match IDs are local to a term. Preserve them when restoring the
// individual league into a fresh term, including references inside audit entries.
function snapshotUnified(raw){
  const error='综合联赛备份中的名单、赛果或复核记录不一致。';
  snapshotFields(raw,['schema','target','players','matches'],['season']);
  check(raw.schema===1&&int(raw.target,4,12)&&Array.isArray(raw.players)&&raw.players.length<=500&&
    Array.isArray(raw.matches)&&raw.matches.length<=1000,error);
  const roster=new Set(),names=new Set(),ids=new Set();
  const players=raw.players.map(p=>{
    snapshotFields(p,['id','name']);
    const name=snapshotLabel(p.name,16);
    check(snapshotId(p.id)&&!roster.has(p.id)&&!names.has(key(name)),error);
    roster.add(p.id);names.add(key(name));
    return {id:p.id,name};
  });
  const matches=raw.matches.map((m,i)=>{
    check(object(m)&&snapshotId(m.id)&&!ids.has(m.id)&&int(m.version,1,206)&&
      Array.isArray(m.log)&&m.log.length===m.version&&m.log[0]?.op==='uOpen',error);
    ids.add(m.id);
    check(m.sequence===i+1,'开桌顺序有误，请核对完整备份。');
    const replay=unifiedMatch({...m,by:m.log[0].by},roster,m.id,snapshotTime(m.started),false,i+1);
    // Strip later appends before reading a correction's replacement rounds. A correction
    // can deliberately return a match to an empty or half-complete table.
    const actions=[];
    let after=m;
    check(Array.isArray(m.rounds)&&m.rounds.length<=4,error);
    let remaining=m.rounds.length;
    for(let i=m.log.length-1;i>=1;i--){
      const entry=m.log[i];
      check(object(entry)&&typeof entry.op==='string',error);
      const {op,by,reason,reviewer}=entry;
      const action={op,by,reason,reviewer,version:i};
      if(op==='uRound'){
        check(remaining>0,error);
        action.round=after.rounds[--remaining];
      }
      if(op==='uCorrect')action.rounds=after.rounds.slice(0,remaining);
      if(op==='uPenalty'||op==='uVoid')action.penalties=after.penalties;
      if(op!=='uRound'&&op!=='uConfirm'){
        after=entry.before;
        check(object(after)&&Array.isArray(after.rounds)&&after.rounds.length<=4,error);
        remaining=after.rounds.length;
      }
      actions.push(action);
    }
    for(const a of actions.reverse())unifiedAdvance(replay,a,snapshotTime(m.log[a.version].at));
    check(equal(m,replay),error);
    return replay;
  });
  unifiedSlots(matches);
  const u={schema:1,target:raw.target,players,matches};
  if(Object.hasOwn(raw,'season'))u.season=snapshotSeason(raw.season,matches);
  return u;
}

// On export project approved fields only. On import reject even unused extra fields.
// Never spread external objects into rows consumed by the league.
function snapshotTerm(raw,importing){
  const fields=(v,keys,optional)=>snapshotFields(v,keys,optional,importing);
  const seen=new Set(),assigned=new Set(),teams=new Map(),occupied=new Set();
  function identity(id){
    check(snapshotId(id)&&!seen.has(id),'备份编号无效或重复。');
    seen.add(id);
    if(!importing)return id;
    const newID=uid();
    check(!assigned.has(newID)&&newID!==id,'新编号分配失败，请稍后重试。',503);
    assigned.add(newID);
    return newID;
  }
  function reference(id){
    check(teams.has(id),'备份含没有对应队伍的记录。');
    return teams.get(id);
  }
  fields(raw,['id','name','first','demo','teams','desks'],['calendar','members','unified']);
  check(raw.demo===false&&[4,5,6].includes(raw.first)&&Array.isArray(raw.teams)&&raw.teams.length<=500&&
    Array.isArray(raw.desks)&&raw.desks.length<=4000,'备份中的学期、规则或记录数无效。');

  // Older versions allowed unsafe labels. Redact only in the outgoing copy, never on import.
  // Reserve even the names that appear later in the roster so valid labels remain unchanged.
  const reserved=new Set(),aliases=new Map();
  if(!importing)for(const team of raw.teams){
    for(const s of [team?.name,team?.p1,team?.p2])if(typeof s==='string')reserved.add(key(s));
  }
  let nextAlias=1;
  function portable(v,max,kind){
    try{return snapshotLabel(v,max);}
    catch(e){
      if(importing||!(e instanceof Refusal)||typeof v!=='string')throw e;
      if(!kind)return null;
      const original=kind+':'+key(v);
      if(!aliases.has(original)){
        let replacement;
        do{replacement='已隐藏'+kind+nextAlias++;}while(reserved.has(key(replacement)));
        reserved.add(key(replacement));
        aliases.set(original,replacement);
      }
      return aliases.get(original);
    }
  }
  function signer(item){
    const s=Object.hasOwn(item,'signer')?portable(item.signer,12):null;
    return s?{signer:s}:{};
  }
  const t={id:identity(raw.id),name:portable(raw.name,32,'学期'),first:raw.first,demo:false,teams:[],desks:[]};
  if(Object.hasOwn(raw,'members'))t.members=memberList(raw.members);
  if(Object.hasOwn(raw,'unified')){
    try{t.unified=snapshotUnified(raw.unified);}
    catch(e){
      if(e instanceof Refusal)throw new Refusal(e.message,400);
      throw e;
    }
  }
  for(const item of raw.teams){
    fields(item,['id','name','p1','p2','retired']);
    check(typeof item.retired==='boolean','队伍状态无效。');
    const row={id:identity(item.id),name:portable(item.name,36,'队名'),p1:portable(item.p1,16,'队员'),
      p2:portable(item.p2,16,'队员'),retired:item.retired};
    teams.set(item.id,row);
    t.teams.push(row);
  }
  verifyRoster(t.teams);
  for(const m of raw.desks){
    fields(m,['id','version','closed','games','number','a','b','day'],['labels']);
    const a=reference(m.a),b=reference(m.b),day=activityDay(m.day);
    check(typeof m.closed==='boolean'&&int(m.number,1,100)&&a!==b&&Array.isArray(m.games)&&m.games.length<=256&&
      int(m.version,Number(m.closed)+Number(m.games.length>0),2_000_000_000),'桌次、队伍或版本无效。');
    if(!m.closed){
      check(!a.retired&&!b.retired,'停用队伍不能在未收桌的对局中。');
      for(const label of ['desk/'+m.number,'team/'+a.id,'team/'+b.id]){
        const slot=day+'/'+label;
        check(!occupied.has(slot),'同一天未收桌的桌号或参赛队重复。');
        occupied.add(slot);
      }
    }
    const desk={id:identity(m.id),version:m.version,closed:m.closed,games:[],number:m.number,a:a.id,b:b.id,day};
    if(Object.hasOwn(m,'labels')){
      check(int(m.labels,0,2_000_000_000),'牌桌名称版本无效。');
      desk.labels=m.labels;
    }
    for(const g of m.games){
      fields(g,['id','result','void','changed','source','time'],['signer','latestChange']);
      score(t.first,g.result);
      check(typeof g.void==='boolean'&&typeof g.changed==='boolean'&&['负责人','记分员','补录'].includes(g.source),
        '小局状态或记分来源无效。');
      const game={id:identity(g.id),result:g.result,void:g.void,changed:g.changed,source:g.source,
        time:snapshotTime(g.time),...signer(g)};
      // Early versions recorded changed/void without modification metadata.
      if(Object.hasOwn(g,'latestChange')){
        const c=g.latestChange;
        fields(c,['kind','previous','at','by'],['signer']);
        score(t.first,c.previous);
        check(['负责人','记分员'].includes(c.by)&&['edit','void','restore'].includes(c.kind)&&
          (c.kind==='void')===g.void&&(c.kind==='edit'?g.changed:c.previous===g.result)&&
          snapshotTime(c.at)>=g.time,'小局的更正信息与当前状态不一致。');
        game.latestChange={kind:c.kind,previous:c.previous,at:c.at,by:c.by,...signer(c)};
      }
      desk.games.push(game);
    }
    t.desks.push(desk);
  }
  if(Object.hasOwn(raw,'calendar')){
    const plan=raw.calendar;
    fields(plan,['id','roster','rounds']);
    const id=identity(plan.id);
    check(Array.isArray(plan.roster)&&int(plan.roster.length,2,200)&&
      new Set(plan.roster).size===plan.roster.length&&Array.isArray(plan.rounds)&&
      plan.rounds.length===plan.roster.length-1+plan.roster.length%2,'赛程轮次或队伍数无效。');
    // A past draw can still contain retired teams. Verify it against its original roster,
    // not the current active roster. Rebuild the same draw under the new team IDs.
    const roster=plan.roster.map(ref=>({id:reference(ref).id}));
    const start=activityDay(plan.rounds[0]?.day);
    const expected=calendar(roster,start);
    for(let i=0;i<plan.rounds.length;i++){
      const round=plan.rounds[i],match=expected.rounds[i];
      fields(round,['day','pairs','bye']);
      check(round.day===match.day&&(round.bye===null?null:reference(round.bye).id)===match.bye&&
        Array.isArray(round.pairs)&&round.pairs.length===match.pairs.length,'赛程日期、轮空或桌数无效。');
      round.pairs.forEach((pair,j)=>{
        check(Array.isArray(pair)&&pair.length===2&&pair.every((v,k)=>reference(v).id===match.pairs[j][k]),
          '赛程对阵与原始名单不符。');
      });
    }
    t.calendar={id,roster:expected.roster,rounds:expected.rounds};
  }
  return t;
}

async function clubSnapshot(request,env){
  try{
    const auth=await authenticate(request,env);
    check(auth,'邀请码无效或已撤销，请重新输入。',401);
    check(auth.scope==='owner','只有管理员可以备份或恢复共享联赛。',403);
    const db=env.DB,url=new URL(request.url);
    check(url.pathname==='/api/snapshot','没有找到该接口。',404);
    if(request.method==='GET'){
      const tid=url.searchParams.get('term');
      check(snapshotId(tid)&&[...url.searchParams].length===1,'请指定一个有效的学期。');
      const book=await snapshot(db,auth.scope,tid);
      return reply({format:clubSnapshotFormat,version:1,term:snapshotTerm(book.term,false)});
    }
    check(request.method==='POST','此接口不支持这种请求方式。',405);
    check(!url.search,'恢复参数请通过 JSON 提交。');
    const data=await input(request,clubSnapshotLimit);
    snapshotFields(data,['req','rev','name','snapshot']);
    const {req,rev,snapshot:backup}=data;
    check(typeof req==='string'&&/^[a-f0-9]{16,64}$/.test(req)&&int(rev,1,Number.MAX_SAFE_INTEGER),
      '操作编号或版本无效，请重新核对。');
    const name=snapshotLabel(data.name,32);
    snapshotFields(backup,['format','version','term']);
    check(backup.format===clubSnapshotFormat&&backup.version===1,'请选择联机积分册的学期备份。');
    const term=snapshotTerm(backup.term,true);
    term.name=name;
    // A Texas before-image nests chips one level deeper than a legacy draw.
    const proof=await sha(auth.digest+'\nsnapshot\n'+canonical(data,term.unified?-1:0));
    function replay(book){
      check(book.proof===proof,'操作编号已用于其他提交，请核对最新名单。',409);
      return view(book,auth.scope,env).then(value=>reply(value));
    }
    const book=await snapshot(db,auth.scope,null,null,req);
    if(book.proof)return replay(book);
    current(book.rev,data);
    uniqueTerm(book.catalog,name);
    check(book.catalog.terms.length+book.catalog.archived.length<100,'学期存储已满，请联系负责人。',409);
    book.catalog.terms.push(summary(term));
    book.term=term;
    // Preserve book.selected. A plain INSERT cannot update a pre-existing term, even on an ID collision.
    if(await commit(db,book,auth,req,proof,true)){
      book.rev++;
      return reply(await view(book,auth.scope,env));
    }
    const latest=await snapshot(db,auth.scope,null,null,req);
    check(latest.proof,'确认期间已有新记录，请重新核对并恢复。',409);
    return replay(latest);
  }catch(e){
    if(e instanceof Refusal)return reply({error:e.message},e.status);
    return reply({error:'暂时无法完成学期备份或恢复，请重新连接后核对学期列表。'},503);
  }
}
