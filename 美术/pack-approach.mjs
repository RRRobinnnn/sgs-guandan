// Tile 30 camera exposures in six transparent sheets. Print live scores through each physical projection.
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const sharp=createRequire(import.meta.url)('sharp');
const source=resolve(process.argv[2]),dest=resolve(process.argv[3]||fileURLToPath(new URL('../服务/static',import.meta.url)));
let size=0;
const frames=[];
for(let set=0;set<6;set++){
 const sheet=[];
 for(let i=0;i<5;i++){
  const base=join(source,'approach-'+String(set*5+i).padStart(2,'0'));
  const {clip,leaves,names}=JSON.parse(await readFile(base+'.json','utf8'));
  frames.push({clip,leaves,names});
  const {data,info:{width,height}}=await sharp(base+'.png').ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if(width!==1480||height!==730)throw Error('Expected 1480×730');
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const v=Math.min(x/(width*.125),(width-1-x)/(width*.117),y/(height*.082),(height-1-y)/(height*.068));
   if(v>=1)continue;
   const pos=(y*width+x)*4+3;
   if(data[pos]>191&&v<.93)throw Error('Shadow edge overlaps geometry '+base);
   data[pos]=Math.round(data[pos]*v*v*(3-2*v));
  }
  sheet.push(data);
 }
 const buf=await sharp(Buffer.concat(sheet),{raw:{width:1480,height:3650,channels:4}}).webp({quality:89,alphaQuality:72,smartSubsample:true,effort:5}).toBuffer();
 size+=buf.length;
 await writeFile(join(dest,'dolly-'+set+'.webp'),buf);
}
await writeFile(join(dest,'dolly.js'),"/* Projection of 30 consecutive Cycles camera positions. */\nwindow.SGSDolly="+JSON.stringify(frames)+";\n");
console.log(frames.length,'dolly frames,',size,'bytes');
