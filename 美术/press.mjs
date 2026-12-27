/* Original vector printing plates for the 63 × 88 mm cards in the tabletop film. */
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const sharp=createRequire(import.meta.url)('sharp');
const root=resolve(process.argv[2]);await mkdir(root,{recursive:true});
const plate=(name,body)=>sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1512" height="2112" viewBox="0 0 630 880">'+
  '<rect width="630" height="880" fill="#fbf8ed"/>'+body+'</svg>')).png().toFile(join(root,name+'.png'));
const red='#b12422',black='#172422',pine='#204e42';
const heart='M0 -32 C-33 -84 -98 -36 -46 14 L0 62 46 14 C98 -36 33 -84 0 -32Z';
const spade='M0 -65 C-14 -45 -61 -19 -61 11 A30 30 0 0 0 -4 23 C-6 40 -12 51 -28 56 L28 56 C12 51 6 40 4 23 A30 30 0 0 0 61 11 C61 -19 14 -45 0 -65Z';
const petal='M0 0Q-18 -14 -4 -47Q14 -31 0 0ZM0 0Q18 -14 4 -47Q-14 -31 0 0Z';
const two='M-39 -25 Q-36 -60 0 -60 Q39 -60 39 -30 Q39 -12 20 5 L-13 35 L25 35 L30 24 L40 24 L36 55 L-38 55 L-38 42 Q20 -10 20 -29 Q20 -48 -1 -48 Q-16 -48 -22 -35 Q-14 -17 -32 -17 Q-39 -17 -39 -25Z';
const ace='M-43 50 L-33 47 L-2 -56 L12 -56 L42 47 L52 50 L52 56 L8 56 L8 50 L20 47 L14 25 L-18 25 L-24 47 L-13 50 L-13 56 L-43 56ZM-15 14 L10 14 L-3 -32Z';
const suit=(d,x,y,z,c,rot=0)=>'<path fill-rule="evenodd" fill="'+c+'" transform="translate('+x+' '+y+') rotate('+rot+') scale('+z+')" d="'+d+'"/>';
const double=o=>o+'<g transform="rotate(180 315 440)">'+o+'</g>';
const rosette=(x,y,n,d,scale=1)=>'<g transform="translate('+x+' '+y+') scale('+scale+')" fill="none">'+Array.from({length:n},(_,j)=>'<path transform="rotate('+(360*j/n)+')" d="'+d+'"/>').join('')+'</g>';
const emboss=Array.from({length:5},(_,i)=>'<rect x="'+(29+i*4)+'" y="'+(29+i*4)+'" width="'+(572-8*i)+'" height="'+(822-8*i)+'" rx="16" stroke="'+(i===2?pine:'#ecdcb8')+'" fill="none" stroke-width="'+(i===2?1.8:1.3)+'"/>').join('');
const paisley='<g stroke="#fcf8df" stroke-width=".94">'+rosette(0,0,8,petal,.75)+'<circle r="29" fill="none"/><circle r="5" fill="none"/></g>';
const loops=Array.from({length:11},(_,i)=>'<ellipse cx="315" cy="440" rx="186" ry="299" transform="rotate('+(i-5)*4+' 315 440)" />').join('');
await plate('linen-back','<defs><pattern id="print" patternUnits="userSpaceOnUse" width="90" height="90">'+
 '<path stroke="#f4efd4" stroke-width="1.4" fill="none" d="M0 0L90 90M0 90L90 0M45 0L90 45L45 90L0 45Z"/>'+
 '<g transform="translate(45,45)">'+paisley+'</g>'+paisley+'</pattern></defs>'+
 '<rect x="24" y="24" width="582" height="832" rx="20" fill="'+pine+'"/>'+emboss+
 '<rect x="50" y="50" width="530" height="780" rx="13" fill="url(#print)"/>'+
 '<g fill="none" stroke="#f5eecd" stroke-width="1.68">'+loops+
 '<ellipse cx="315" cy="440" rx="159" ry="202" fill="'+pine+'" stroke-width="5"/>'+rosette(315,440,32,petal,3.74)+
 '<circle cx="315" cy="440" r="103" stroke-width="2" fill="'+pine+'"/><circle cx="315" cy="440" r="99"/></g>'+
 suit(spade,315,440,1.16,'#f9edce')+suit(heart,315,440,.42,pine));
await plate('heart-two',double(suit(two,62,86,.85,red)+suit(heart,62,178,.47,red)+suit(heart,315,215,1.42,red)));
await plate('spade-ace',double(suit(ace,61,86,.85,black)+suit(spade,63,178,.47,black))+
 '<g stroke="#7c6945" stroke-width="1.1">'+rosette(315,438,36,petal,3.93)+'</g>'+
 suit(spade,315,435,2.28,black)+suit(spade,315,434,1.89,'#c5ad78')+suit(spade,315,430,1.75,black)+
 '<g stroke="#c8b17f" stroke-width=".84">'+rosette(315,429,14,petal,1.51)+'</g>'+suit(heart,315,432,.32,'#e6d19d'));
