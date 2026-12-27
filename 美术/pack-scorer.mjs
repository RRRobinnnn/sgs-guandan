/* Package the independently rendered views and corresponding Blender camera matrices. */
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const sharp=createRequire(import.meta.url)('sharp');
const source=resolve(process.argv[2]),dest=resolve(process.argv[3]||fileURLToPath(new URL('../服务/static',import.meta.url)));
await mkdir(dest,{recursive:true});
const frame=[];
let size=0;
for(let i=0;i<33;i++){
 const f='score-'+String(i).padStart(2,'0');
 const meta=JSON.parse(await readFile(join(source,f+'.json'),'utf8'));
 if(meta.angle!==(i-16)*1.125||meta.clip.length!==16)throw Error('Bad camera '+f);
 frame.push({clip:meta.clip,leaves:meta.leaves,names:meta.names});
 // Cycles' shadow catcher runs past the camera crop. Feather the shadow only
 // in the empty margins measured across all 33 angles, away from the wooden feet.
 const {data,info:{width,height}}=await sharp(join(source,f+'.png')).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const smooth=x=>x>=1?1:x*x*(3-2*x);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const edge=Math.min(x/(.13*width),(width-1-x)/(.123*width),(height-1-y)/(.073*height),y/(.085*height));
   if(edge>=1)continue;
   const at=(y*width+x)*4+3;
   if(data[at]>186&&edge<.93)throw Error('Contact mask overlaps frame '+f);
   data[at]=Math.round(data[at]*smooth(edge));
 }
 // Reject incompatible colored stock before it reaches the dark ink version.
 for(const corners of meta.leaves){
   const [u,v]=[0,1].map(k=>corners.reduce((s,p)=>s+p[k],0)/4);
   const at=(Math.round(v*height)*width+Math.round(u*width))*4;
   if(Math.min(...data.subarray(at,at+3))<163||data[at+3]<245)throw Error('Expected light paper: '+f);
 }
 const img=await sharp(data,{raw:{width,height,channels:4}}).webp({quality:i===16?97:91,alphaQuality:83,effort:4,smartSubsample:true}).toBuffer();
 await writeFile(join(dest,f+'.webp'),img);size+=img.length;
}
await writeFile(join(dest,'frames.js'),"/* Camera calibration for 33 physical views */\nwindow.SGSFrames="+JSON.stringify(frame)+";\n");
console.log('33 views packaged,',size,'bytes');
