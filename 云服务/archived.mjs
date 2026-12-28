// Owner maintenance only. A backup is the original D1 payload, including the
// term's recycle bin. The regular portable snapshot deliberately omits that bin.
async function archivedTerms(request,env){
  try{
    const auth=await authenticate(request,env);
    check(auth,'请先登录。',401);
    check(auth.scope==='owner','只有管理员可以管理已归档学期。',403);
    check(['GET','POST'].includes(request.method),'此接口不支持这种请求方式。',405);
    const db=env.DB,query=new URL(request.url).searchParams;
    const row=await db.prepare('SELECT rev,selected,catalog FROM sgs_club WHERE singleton=1').first();
    check(row,'尚无联赛数据。',404);
    const catalog=JSON.parse(row.catalog);
    const active=new Set([...catalog.terms.map(t=>t.id),row.selected]);
    const retired=catalog.archived;
    const conflict='归档或学期已发生变化，请重新备份后核对。';
    check(retired.every(r=>r.kind==='term'&&!active.has(r.term))&&
      new Set(retired.map(r=>r.id)).size===retired.length&&new Set(retired.map(r=>r.term)).size===retired.length,conflict,409);
    async function copy(id){
      check(typeof id==='string'&&/^[a-f0-9]{16}$/.test(id),'归档编号无效。');
      const entry=get(retired,id);
      const saved=await db.prepare('SELECT payload FROM sgs_terms WHERE id=?').bind(entry.term).first();
      check(saved&&JSON.parse(saved.payload).id===entry.term,conflict,409);
      return {format:'sgs-archived-term',version:1,rev:row.rev,entry,payload:saved.payload,sha256:await sha(saved.payload)};
    }
    if(request.method==='GET'){
      check(query.has('item')&&[...query].length===1,'请指定一份归档。');
      return reply(await copy(query.get('item')));
    }
    const body=await input(request);
    check(![...query].length&&Object.keys(body).length===3&&body.op==='purgeArchivedTerms'&&
      Array.isArray(body.backups)&&int(body.backups.length,1,20),'每批请核对 1 至 20 个已备份学期。');
    check(body.rev===row.rev,conflict,409);
    const verified=new Set();
    for(const proof of body.backups){
      check(object(proof)&&Object.keys(proof).length===2&&!verified.has(proof.id),'请逐一核对归档编号和摘要。');
      const backup=await copy(proof.id);
      check(proof.sha256===backup.sha256,'备份摘要不一致，未执行清理。',409);
      verified.add(proof.id);
    }
    const ids=retired.filter(r=>verified.has(r.id)).map(r=>r.term);
    catalog.archived=retired.filter(r=>!verified.has(r.id));
    const tx=uid(16),placeholders=ids.map(()=>'?').join(',');
    // A concurrent restore changes rev. Both statements are gated on the
    // same catalog and transaction, so a restored term can never be removed.
    const gate=db.prepare('UPDATE sgs_club SET catalog=?,rev=rev+1,tx=? WHERE singleton=1 AND rev=? AND catalog=? '+
      'AND (SELECT count(*) FROM sgs_terms WHERE id IN ('+placeholders+'))=?')
      .bind(JSON.stringify(catalog),tx,row.rev,row.catalog,...ids,ids.length);
    const remove=db.prepare('DELETE FROM sgs_terms WHERE id IN ('+placeholders+
      ') AND EXISTS (SELECT 1 FROM sgs_club WHERE singleton=1 AND tx=?)').bind(...ids,tx);
    const [change,removed]=await db.batch([gate,remove]);
    check(change.meta.changes===1&&removed.meta.changes===ids.length,conflict,409);
    return reply({rev:row.rev+1,removed:ids.length});
  }catch(e){
    if(e instanceof Refusal)return reply({error:e.message},e.status);
    return reply({error:'暂时无法核对归档，请刷新后检查。'},503);
  }
}
