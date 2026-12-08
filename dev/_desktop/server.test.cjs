'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {start}=require('./server.cjs');
test('local assets, host restriction, traversal and write protection',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'elmos-desktop-'));
 fs.writeFileSync(path.join(dir,'index.html'),'<html>ELMOS</html>');fs.writeFileSync(path.join(dir,'test.js'),'export const ok=1;');
 const s=await start(dir,0),port=s.address().port,base='http://127.0.0.1:'+port;
 const raw=(p,host='127.0.0.1:'+port)=>new Promise((resolve,reject)=>http.get({hostname:'127.0.0.1',port,path:p,headers:{Host:host}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject));
 try{
  assert.match(await (await fetch(base+'/')).text(),/ELMOS/);
  assert.match((await fetch(base+'/test.js?v=1')).headers.get('content-type'),/javascript/);
  const h=await fetch(base+'/test.js',{method:'HEAD'});assert.equal(h.status,200);assert.equal(await h.text(),'');
  assert.equal((await fetch(base+'/missing')).status,404);
  assert.equal((await fetch(base+'/',{method:'POST'})).status,405);
  assert.equal(await raw('/','evil.invalid'),403);assert.equal(await raw('/%2e%2e/secret'),403);assert.equal(await raw('/%2e%2e%5csecret'),403);
 }finally{await new Promise(r=>s.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
