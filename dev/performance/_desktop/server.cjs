'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const PORT=18765,HOST='127.0.0.1',ORIGIN='http://'+HOST+':'+PORT;
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.pdf':'application/pdf','.wasm':'application/wasm','.md':'text/plain; charset=utf-8','.txt':'text/plain; charset=utf-8','.hex':'text/plain; charset=utf-8','.woff2':'font/woff2'};
function start(root,port=PORT){
 root=fs.realpathSync(root);
 const server=http.createServer((req,res)=>{
  const reply=(code)=>{res.writeHead(code,{'Content-Type':'text/plain','Cache-Control':'no-store'});res.end();};
  if(req.headers.host!==HOST+':'+server.address().port)return reply(403);
  if(!['GET','HEAD'].includes(req.method))return reply(405);
  try{
   const raw=req.url.split('?')[0],decoded=decodeURIComponent(raw);
   if(!decoded.startsWith('/')||decoded.includes('\\')||decoded.includes('\0')||decoded.split('/').some(x=>x==='..'||x.startsWith('.')))return reply(403);
   const rel=decoded.replace(/^\/+/,'')+(decoded.endsWith('/')?'index.html':'');
   let target=path.resolve(root,rel);
   if(!target.startsWith(root+path.sep))return reply(403);
   try{target=fs.realpathSync(target);}catch{return reply(404);}
   if(!target.startsWith(root+path.sep))return reply(403);
   const stat=fs.statSync(target);if(!stat.isFile())return reply(404);
   res.writeHead(200,{'Content-Type':MIME[path.extname(target).toLowerCase()]||'application/octet-stream','Content-Length':stat.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
   if(req.method==='HEAD')return res.end();
   const stream=fs.createReadStream(target);stream.on('error',()=>res.destroy());stream.pipe(res);
  }catch{if(!res.headersSent)return reply(400);res.destroy();}
 });
 return new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,HOST,()=>{server.removeListener('error',reject);resolve(server);});});
}
module.exports={start,ORIGIN,PORT,HOST};
