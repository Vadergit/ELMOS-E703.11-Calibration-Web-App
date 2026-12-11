'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
function harness(file){
 const source=read(file);
 const start=source.indexOf(' let guidedConnectionRecovery=null;');
 const end=source.indexOf(' async function guidedDiagnostic(',start);
 assert.ok(start>=0&&end>start);
 const load=new Function('options',`
 const st={port:{},readerAlive:true,programmerConfirmed:true,chip:true,uid:{hex:'ABC'},sessionIndex:7,iface:'plc',adapterKind:'bridge',...options};
 let demoEnabled=false,autoReconnectBusy=false,autoReconnectPromise=null,usbConnectBusy=false,bleRetryBusy=false,postConnectProfileBusy=false,autoRunLease=null;
 let calls={recover:0,disconnect:0,reopen:0,schedule:0,picker:0};
 const sleep=()=>new Promise(()=>{});
 const cancelAutoReconnect=()=>{},scheduleAutoReconnect=()=>{calls.schedule++},setPreferredTransport=()=>{},cancelBleRetry=()=>{};
 const $=()=>({textContent:'Sensor nicht bestätigt',checked:true});
 const window={ELMOS_BLE:{available:()=>true},ELMOS_TEST_LOGGER:{isBusy:()=>false}};
 const recover=async()=>{calls.recover++;await Promise.resolve();st.chip=true;st.sensorLost=false;st.uid={hex:'ABC'};st.readerAlive=true;st.adapterNoReply=false;};
 const reinitializeSensor=recover;
 const reinitializeSensorFromBanner=async()=>{if(st.adapterNoReply)await reopenSsp3Port();else await recover();};
 const reopenSsp3Port=async()=>{calls.reopen++;await recover();};
 const disconnect=async()=>{calls.disconnect++;throw Error('Unexpected disconnect')};
 const navigator={serial:{requestPort:async()=>{calls.picker++;throw Error('Unexpected picker')}}};
 `+source.slice(start,end)+`
 return {st,calls,reinitializeGuidedConnection,connectGuided,background(p){autoReconnectBusy=true;autoReconnectPromise=p.then(()=>{autoReconnectBusy=false;});}};
 `);
 return load({});
}
for(const file of ['app.js','beta-runtime/app.js']){
 test(file+' healthy connection is reused without port selection, reconnect or session change',async()=>{
  const h=harness(file),port=h.st.port;
  const r=await h.connectGuided({adapter:'auto',iface:'plc'});
  assert.equal(r.reused,true);assert.equal(r.uid,'ABC');assert.equal(h.st.port,port);
  assert.equal(h.st.sessionIndex,7);assert.equal(h.calls.disconnect,0);assert.equal(h.calls.recover,0);assert.equal(h.calls.picker,0);
 });
 test(file+' concurrent recovery clicks share one operation',async()=>{
  const h=harness(file),port=h.st.port;h.st.chip=false;h.st.sensorLost=true;
  const a=h.reinitializeGuidedConnection(),b=h.reinitializeGuidedConnection();
  assert.equal(a,b);assert.equal((await a).reused,false);assert.equal(h.calls.recover,1);assert.equal(h.calls.disconnect,0);assert.equal(h.st.port,port);
 });
 test(file+' existing background recovery completes without a duplicate reinit',async()=>{
  const h=harness(file);h.st.chip=false;
  let done;const p=new Promise(r=>{done=r});h.background(p);
  const pending=h.reinitializeGuidedConnection();h.st.chip=true;done();
  assert.equal((await pending).reused,true);assert.equal(h.calls.recover,0);
 });
 test(file+' an active NVM write blocks recovery, without disconnecting',async()=>{
  const h=harness(file);h.st.chip=false;h.st.nvmWorking=true;
  await assert.rejects(h.reinitializeGuidedConnection(),/Chipvorgang/);
  assert.equal(h.calls.recover,0);assert.equal(h.calls.disconnect,0);
 });
 test(file+' missing port reports a failure instead of silently succeeding',async()=>{
  const h=harness(file);h.st.port=null;h.st.chip=false;
  await assert.rejects(h.reinitializeGuidedConnection(),/Kein Programmer-Port/);
  assert.equal(h.calls.recover,0);
 });
 test(file+' adapter failure uses existing guarded reopen path',async()=>{
  const h=harness(file);h.st.chip=false;h.st.adapterNoReply=true;h.st.readerAlive=false;
  assert.equal((await h.reinitializeGuidedConnection()).reused,false);assert.equal(h.calls.reopen,1);assert.equal(h.calls.recover,1);
 });
}
test('guided reinit and same-port automation use the shared recovery API',()=>{
 const guided=read('guided.js'),auto=read('auto-calibration.js');
 assert.match(guided,/gwConnectionReinit'\)\.addEventListener\('click',\(\)=>reinitializeExistingGuidedSensor\(\)\)/);
 assert.match(guided,/if\(sameConnection\)return reinitializeExistingGuidedSensor\(\)/);
 assert.match(auto,/same\?await a\.reinitializeGuidedConnection\(\):await a\.connectGuided/);
});
test('beta USB queue is bound to the original session as well as BLE',()=>{
 const s=read('beta-runtime/app.js');
 assert.match(s,/if\(!requestedPort\|\|st\.port!==requestedPort\|\|st\.sessionIndex!==requestedSession/);
 assert.match(s,/let writer;try\{writer=st\.port\.writable\.getWriter\(\)/);
});
test('Home does not call transport shutdown or sensor reinitialization',()=>{
 const s=read('home-navigation.js');
 assert.doesNotMatch(s,/\b(?:disconnect|reinitializeSensor|connectGuided)\s*\(/);
});
