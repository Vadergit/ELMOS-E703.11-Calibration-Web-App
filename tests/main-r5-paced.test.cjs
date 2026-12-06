'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
const html=read('recovery.html'),app=read('app.js'),installer=read('programmer-integrated.js');
const fw=read('firmware/esp32c3_combined_v0414_ble/recovery_lab.h'),transport=read('firmware/esp32c3_combined_v0414_ble/ble_transport.h');
const ackCode=html.slice(html.indexOf("if(line.startsWith('R5_PACED_USB=1 ')",html.indexOf('function onLine')),html.indexOf("if((m=line.match(/^RECOVERED UID=",html.indexOf('function onLine')));
function scenario(extra={}){
 const ctx={adapterVersion:'0.41.4',r5Paced:false,lastTrialBegin:0,lastAckTrial:0,trial:0,lines:[],cancelRequestedAt:0,writeSent:false,unsafe:false,Date,sent:[],cancelSearch:()=>{},setStatus:()=>{},...extra};
 ctx.send=async c=>ctx.sent.push(c);vm.createContext(ctx);vm.runInContext('function feed(line){let m;'+ackCode+'}',ctx);return ctx;
}
test('ACK only once for the current profile and only with paced firmware',()=>{
 const s=scenario();s.feed('R5_NEXT n=1');assert.equal(s.sent.length,0);
 s.feed('R5_PACED_USB=1 PROFILES=71 ACK_TIMEOUT_MS=8000');s.feed('R5_TRIAL_BEGIN n=1 rate=125000');s.feed('R5_NEXT n=2');assert.equal(s.sent.length,0);
 s.feed('R5_NEXT n=1');s.feed('R5_NEXT n=1');assert.deepEqual(s.sent,['+']);assert.equal(s.lastAckTrial,1);
 s.feed('R5_TRIAL_BEGIN n=2 rate=125000');s.feed('R5_NEXT n=2');assert.deepEqual(s.sent,['+','+']);
});
test('ACK never sent after cancellation or write, and legacy V41 remains unchanged',()=>{
 for(const extra of [{cancelRequestedAt:1},{writeSent:true},{unsafe:true},{adapterVersion:'0.41'}]){
  const s=scenario(extra);s.feed('R5_PACED_USB=1 PROFILES=71 ACK_TIMEOUT_MS=8000');s.feed('R5_TRIAL_BEGIN n=1 rate=125000');s.feed('R5_NEXT n=1');assert.equal(s.sent.length,0);
 }
});
test('host lease accepts ACK only for explicitly advertised and pending search step',()=>{
 const guard=app.slice(app.indexOf("if(command==='+'){"),app.indexOf("if(command==='!'){",app.indexOf("if(command==='+'){")));
 assert.match(guard,/!lease\.paced\|\|!lease\.entered\|\|lease\.repairSent\|\|lease\.cancelSent\|\|lease\.searchEnd\|\|lease\.exit\|\|!lease\.ackPending/);
 assert.match(guard,/Uint8Array\(\[43\]\)/);assert.match(guard,/lease\.ackPending=false/);
});
test('firmware waits outside PLC timing and terminates on missing host ACK',()=>{
 const p=fw.slice(fw.indexOf('static bool scanTrial('),fw.indexOf('static bool scan(){'));
 assert.ok(p.indexOf('R5_TRIAL_BEGIN')<p.indexOf('const bool ok=attempt(t,true)'));
 assert.ok(p.indexOf('const bool ok=attempt(t,true)')<p.indexOf('R5_NEXT'));
 assert.match(p,/millis\(\)-started\)<8000/);assert.match(p,/hostAckTimeout=true;stopRequested=true/);
 assert.match(transport,/if\(!route&&!boundedUsb\)Serial\.flush/);
 assert.match(transport,/Serial\.availableForWrite/);
});
test('V41.4 is opt-in, checks availability and is not the standard',()=>{
 assert.match(installer,/'0\.41\.4':'v0\.41\.4-r5-paced'/);
 assert.match(installer,/paced\.disabled=!r5PacedReady/);assert.match(installer,/const standard=ble41Ready\?'0\.41'/);
});
