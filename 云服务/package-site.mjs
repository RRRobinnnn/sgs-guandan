import {readFile,writeFile,mkdir,readdir,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const sharp=require('sharp');
const here=path.dirname(fileURLToPath(import.meta.url)), root=path.dirname(here);
const source=path.join(root,'服务/static'),engine=path.join(root,'联机引擎');
const dest=path.resolve(process.argv[2] || path.join(root,'在线赛场'));
const files=Object.create(null), types={'.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.js':'text/javascript','.txt':'text/plain'};
const read=n=>readFile(n,'utf8');
const resources=execFileSync(process.env.PYTHON||'python3',['-I','-B','-c',
  'import sys;sys.path.insert(0, ".");import server;print(*sorted(server.FILES),sep=chr(10))'],
  {cwd:path.dirname(source),encoding:'utf8'}).trim().split(/\r?\n/);
for(const name of resources){
 if(!/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(name))throw Error('Unknown client resource');
 const file=path.join(source,name), ext=path.extname(name);
 if(types[ext]){
  let body=await read(file);
  if(name==='index.html')body=body.replace('<head>','<head>\n  <meta name="sgs-league" content="hosted">');
  files[name]=[types[ext]+'; charset=utf-8',body,0];
 }else if(name==='cutaway.mp4'){
   files[name]=['video/mp4',(await readFile(path.join(here,'cutaway.web.mp4'))).toString('base64'),1];
 }else if(ext==='.webp'&&name.startsWith('dolly-')){
   const data=await sharp(file).resize({width:840,height:2070,fit:'fill'}).webp({quality:80,alphaQuality:57}).toBuffer();
   files[name]=['image/webp',data.toString('base64'),1];
 }else if(ext==='.webp'&&name.startsWith('score-')){
   const n=Number(name.slice(6,8));
   if(n%4===0){
    const data=n===16?await readFile(file):await sharp(file).resize({width:1180}).webp({quality:85,alphaQuality:64}).toBuffer();
    files[name]=['image/webp',data.toString('base64'),1];
   }
 }else if(['.png','.jpg'].includes(ext)){
  const w=['afternoon.jpg','clubroom.jpg','medals.jpg'].includes(name)?2048:850;
  const img=await sharp(file,{page:0,pages:1}).resize({width:w,withoutEnlargement:true}).webp({quality:['afternoon.jpg','clubroom.jpg','medals.jpg'].includes(name)?94:84}).toBuffer();
  files[name]=['image/webp',img.toString('base64'),1];
 }
}
const sql=await read(path.join(engine,'schema.sql'));
if(!sql.split('--> statement-breakpoint').every(x=>x.trim().startsWith('CREATE ')))throw Error('Only schema changes allowed');
const dir=path.join(dest,'drizzle');await mkdir(dir,{recursive:true});
async function migration(filename,content){
 const m=path.join(dir,filename);
 let existing=await read(m).catch(e=>{if(e.code!=='ENOENT')throw e;return null});
 if(existing!==null&&existing!==content)throw Error('Create a separate migration for '+filename);
 if(!existing)await writeFile(m,content,{flag:'wx'});
}
await migration('0000_league.sql',sql);
if((await readdir(here)).includes('advisor.sql'))await migration('0001_advisor.sql',await read(path.join(here,'advisor.sql')));
const sections=[await read(path.join(engine,'engine.mjs'))];
if((await readdir(here)).includes('snapshot.mjs'))sections.push(await read(path.join(here,'snapshot.mjs')));
if((await readdir(here)).includes('archived.mjs'))sections.push(await read(path.join(here,'archived.mjs')));
if((await readdir(here)).includes('advisor.mjs'))sections.push(await read(path.join(here,'advisor.mjs')));
sections.push('const files='+JSON.stringify(files)+';',await read(path.join(here,'worker.mjs')));
const worker=sections.join('\n');
if(/sk-[A-Za-z0-9_-]{24,}|SGS-OWNER-[A-Za-z0-9_-]{24,}|\/Users\/[^/]+\//.test(worker))throw Error('Private configuration must not be distributed');
await mkdir(path.join(dest,'worker'),{recursive:true});
await writeFile(path.join(dest,'worker/index.js'),worker);
console.log('Worker',Buffer.byteLength(worker),'bytes,',Object.keys(files).length,'client resources');
