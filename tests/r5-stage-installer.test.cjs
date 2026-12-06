'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const js=read('programmer-integrated.js');
test('R5 trace is selectable only after release checks, not a standard firmware',()=>{
 assert.match(js,/'0\.41\.7':'v0\.41\.7-r5-trace'/);
 assert.match(js,/<option value="0\.41\.7" disabled>/);
 assert.match(js,/espReleaseAvailable\('0\.41\.7'\)/);
 assert.match(js,/r5Trace\.disabled=!r5TraceReady/);
 assert.match(js,/const standard=ble41Ready\?'0\.41':/);
 assert.match(js,/\['0\.41\.4','0\.41\.5','0\.41\.6','0\.41\.7','0\.41\.8'\]\.includes\(v\)/);
 assert.ok(read('index.html').includes('programmer-integrated.js?v=0.7.438'));
});
test('R5 trace package validates release availability and CRC protocol',async()=>{
 const manifest=JSON.parse(read('firmware/releases/esp32-c3/v0.41.7-r5-trace/manifest.json'));
 const src=js.slice(js.indexOf('async function espReleaseAvailable('),js.indexOf('async function prepareEsp('));
 for(const mode of ['ok','missing','wrong-protocol']){
  const calls=[];
  const fetch=async(url,options)=>{calls.push(url);return {ok:!(mode==='missing'&&url.endsWith('application.bin')),json:async()=>({...manifest,r5_record_protocol:mode==='wrong-protocol'?'bad':manifest.r5_record_protocol})}};
  const check=new Function('fetch','versions',src+';return espReleaseAvailable;')(fetch,{'0.41.7':'v0.41.7-r5-trace'});
  assert.equal(await check('0.41.7'),mode==='ok');
  assert.ok(calls.every(u=>u.includes('/v0.41.7-r5-trace/')));
 }
 assert.equal((js.match(/'0\.41\.6','0\.41\.7','0\.41\.8','0\.42\.0'/g)||[]).length,2);
});
