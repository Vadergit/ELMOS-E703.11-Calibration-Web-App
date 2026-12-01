'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('programmer is a settings action, not a new window',()=>{
 const html=read('index.html');
 assert.match(html,/<button[^>]+id="programmerOpen"/);
 assert.match(html,/programmer-integrated\.js\?v=1/);
 assert.doesNotMatch(html,/<a href="firmware-update\.html"[^>]*class="settings-resource-link"/);
});
test('exclusive firmware handover closes original port before installer and restores same port',()=>{
 const app=read('app.js'),run=app.slice(app.indexOf('async run({board,port,version,install,report})'),app.indexOf('function recoveryEligibility'));
 assert.match(run,/programmerBusy=true;cancelAutoReconnect/);
 assert.ok(run.indexOf('await st.cmdQueue')<run.indexOf('await disconnect()'));
 assert.ok(run.indexOf('await disconnect()')<run.indexOf('await install(port)'));
 assert.match(run,/ports\.includes\(port\)/);
 assert.match(run,/await connect\(port\)/);
 assert.match(run,/exchange\('\.VERSION'/);
 assert.match(run,/finally\{\s*programmerBusy=false/);
 assert.match(app,/return !programmerBusy&&!recoveryBlocked/);
});
test('flasher checks chip, avoids eraseAll, and offers bootloader permission only when needed',()=>{
 const js=read('programmer-integrated.js');
 assert.match(js,/ESP32-C3/);
 assert.match(js,/eraseAll:false/);
 assert.match(js,/calculateMD5Hash/);
 assert.match(js,/if\(!boot\)boot=await requestBoot\(\)/);
 assert.match(js,/host\.info\(\)\.port\|\|await navigator\.serial\.requestPort/);
 assert.match(js,/await flashCaterina/);
});
