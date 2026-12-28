// Build embeds the exact static client shipped with the two desktop applications.
const securityHeaders={
 'X-Robots-Tag':'noindex, nofollow, noarchive, nosnippet, noimageindex',
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Permissions-Policy':'microphone=(), camera=(), geolocation=()',
 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; connect-src 'self'",
};
const returnError=(error,status)=>Response.json({error},{status,headers:{'cache-control':'no-store'}});
function localCaller(origin,site){
 return !origin || origin===site || origin==='null' || /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/.test(origin);
}
async function serveSGS(request,env) {
 const url=new URL(request.url),route=url.pathname;
 if(!route.startsWith('/api/')){
   const name=route==='/'?'index.html':route.slice(1);
   if(!['GET','HEAD'].includes(request.method)||!Object.hasOwn(files,name))return new Response('Not Found',{status:404});
   const [mime,body,encoded]=files[name];
   const head=request.method==='HEAD';
   const data=encoded?(Uint8Array.fromBase64?Uint8Array.fromBase64(body):Uint8Array.from(atob(body),c=>c.charCodeAt(0))):body;
   const headers={...securityHeaders,'Content-Type':mime,'Cache-Control':name.match(/\.(js|css|html)$/)?'no-cache':'public, max-age=3600'};
   if(mime==='video/mp4'){
     const n=data.length,range=request.headers.get('Range');
     headers['Accept-Ranges']='bytes';headers['Content-Length']=String(n);
     if(range&&!head){
       const m=/^bytes=(\d*)-(\d*)$/.exec(range);
       const a=m?.[1]?Number(m[1]):Math.max(0,n-Number(m?.[2]));
       const b=m?.[1]&&m[2]?Math.min(n-1,Number(m[2])):n-1;
       if(!Number.isSafeInteger(a)||a>b||a>=n)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+n}});
       headers['Content-Range']='bytes '+a+'-'+b+'/'+n;
       headers['Content-Length']=String(b-a+1);
       return new Response(data.subarray(a,b+1),{status:206,headers});
     }
   }
   return new Response(head?null:data,{headers});
 }
 const origin=request.headers.get('origin');
 if(!localCaller(origin,url.origin))return returnError('请从社团应用打开。',403);
 const headers={'Access-Control-Allow-Methods':'POST, GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type, X-SGS-Invite, Authorization',
   'Access-Control-Max-Age':'600','Vary':'Origin','Cache-Control':'private, no-store'};
 if(origin)headers['Access-Control-Allow-Origin']=origin;
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 let result;
 try{
   if(route==='/api/health')result=Response.json({app:'sgs',version:'2.2',unifiedVersion:1,unifiedSeasonVersion:1,clubRosterVersion:1});
   else{
    const incoming=new Headers(request.headers);
    if(incoming.has('X-SGS-Invite'))incoming.set('Authorization','Bearer '+incoming.get('X-SGS-Invite'));
    incoming.delete('X-SGS-Invite');
    const req=new Request(request,{headers:incoming});
    if(route.startsWith('/api/ai/')&&typeof clubAdvisor==='function')result=await clubAdvisor(req,env);
    else if(route==='/api/snapshot'&&typeof clubSnapshot==='function')result=await clubSnapshot(req,env);
    else if(route==='/api/archived'&&typeof archivedTerms==='function')result=await archivedTerms(req,env);
    else result=await league(req,env);
   }
 }catch{result=returnError('服务暂时不可用，请稍后再试。',503)}
 const outgoing=new Headers(result.headers);
 for(const [key,value] of Object.entries({...securityHeaders,...headers}))outgoing.set(key,value);
 return new Response(result.body,{status:result.status,headers:outgoing});
}
export default {fetch:serveSGS};
