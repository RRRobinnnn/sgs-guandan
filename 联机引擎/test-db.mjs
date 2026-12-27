// Node-only, disposable in-memory adapter. No Worker import depends on node:sqlite.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';

export const migrations=readFileSync(new URL('schema.sql',import.meta.url),'utf8')
  .split(/^--> statement-breakpoint$/m).map(s=>s.trim()).filter(Boolean);

export function isolated() {
  const sql=new DatabaseSync(':memory:');
  for(const statement of migrations)sql.exec(statement);
  function wrap(query,values=[]) {
    const statement=sql.prepare(query);
    return {
      bind:(...args)=>wrap(query,args),
      first:async()=>statement.get(...values)??null,
      all:async()=>({results:statement.all(...values)}),
      execute:()=>({meta:statement.run(...values)}),
      async run(){return this.execute();}
    };
  }
  const DB={
    prepare:query=>wrap(query),
    async batch(steps){
      // Yield once to expose stale snapshots from parallel Worker requests.
      await Promise.resolve();
      if(this.before)await this.before();
      sql.exec('BEGIN IMMEDIATE');
      try{
        const res=steps.map((step,i)=>{
          if(i===this.failAt)throw Error('fault injected by offline test');
          return step.execute();
        });
        sql.exec('COMMIT');
        return res;
      }catch(e){sql.exec('ROLLBACK');throw e;}
    }
  };
  const owner=randomBytes(24).toString('hex');
  const env={DB,SGS_OWNER_HASH:createHash('sha256').update(owner).digest('hex')};
  return {owner,env,sql};
}
