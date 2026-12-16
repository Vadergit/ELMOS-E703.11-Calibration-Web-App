'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
for(const file of ['app.js','beta-runtime/app.js']){
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const start=source.indexOf(' function usbProgrammerFamily('),end=source.indexOf(' function cancelAutoReconnect()',start);
 assert.ok(start>=0&&end>start);
 const {resolveProgrammer,programmerHandshakeMatches}=new Function(source.slice(start,end)+';return {resolveProgrammer,programmerHandshakeMatches};')();
 test(file+' auto detection and manual mismatch',()=>{
  const esp={usbVendorId:0x303a,usbProductId:0x1001},ftdi={usbVendorId:0x0403,usbProductId:0x6001},pro={usbVendorId:0x2341,usbProductId:0x8036};
  assert.deepEqual(resolveProgrammer(esp,true,'ssp3'),{adapter:'bridge',family:'esp'});
  assert.deepEqual(resolveProgrammer(ftdi,true,'bridge'),{adapter:'ssp3',family:'ssp3'});
  assert.deepEqual(resolveProgrammer(pro,true,'ssp3'),{adapter:'bridge',family:'pro'});
  assert.throws(()=>resolveProgrammer({},true,'ssp3'),/nicht eindeutig/);
  assert.throws(()=>resolveProgrammer(esp,false,'ssp3'),/passt nicht/);
  assert.throws(()=>resolveProgrammer(ftdi,false,'bridge'),/passt nicht/);
  assert.deepEqual(resolveProgrammer({},false,'bridge'),{adapter:'bridge',family:null});
 });
 test(file+' requires matching adapter handshake',()=>{
  assert.equal(programmerHandshakeMatches('ssp3','ssp3',null,'@02 08 02 04\r\n:'),true);
  assert.equal(programmerHandshakeMatches('ssp3','ssp3',null,'ESP32 v0.21'),false);
  assert.equal(programmerHandshakeMatches('ssp3','esp',null,'@02 08 02 04'),false);
  assert.equal(programmerHandshakeMatches('bridge','esp','ESP32-C3 SuperMini',''),true);
  assert.equal(programmerHandshakeMatches('bridge','esp','Arduino Pro Micro',''),false);
  assert.equal(programmerHandshakeMatches('bridge','pro','Arduino Pro Micro',''),true);
  assert.equal(programmerHandshakeMatches('bridge','esp',null,''),false);
  const conn=source.slice(source.indexOf(' async function connectOperation('),source.indexOf(' async function disconnect()'));
  assert.ok(conn.indexOf('st.programmerConfirmed=true')<conn.indexOf('await selectChipInterface()'));
  assert.ok(conn.indexOf('programmerHandshakeMatches')<conn.indexOf('st.programmerConfirmed=true'));
  if(file==='app.js'){
   assert.ok(source.includes("!st.programmerConfirmed&&!disarmRecovery&&!['.VERSION','BRIDGE_INFO'].includes(text)"));
   const disarm=source.match(/const disarmRecovery=([^;]+);/);assert.ok(disarm);
   // Exercise the actual predicate, including SDA journal recovery, without enabling any writes.
   const allowed=new Function('text','st','requestedPort','nvmSessionBetaSupported','nvmPendingWrite','return '+disarm[1]);
   const port={},uid='0020018A9778',state={nvmDisarmRecoveryPort:port,nvmArmUnsafePort:port,readerAlive:true,uid:{hex:uid}};
   const check=(command='NVM DISARM',s=state,beta=false,operation=null)=>allowed(command,s,port,()=>beta,id=>{assert.equal(id,uid);return operation?{operation}:null;});
   assert.equal(check(),false);assert.equal(check('NVM DISARM',state,true),true);
   for(const operation of ['aodo-sda-trial','aodo-sda-return']){
    assert.equal(check('NVM DISARM',state,false,operation),true);
    for(const command of ['NVM ARM','NVM ARM HOST','NVM WRITE','.VERSION','PLC START'])assert.equal(check(command,state,false,operation),false);
    for(const change of [{nvmDisarmRecoveryPort:{}},{nvmArmUnsafePort:{}},{readerAlive:false}])assert.equal(check('NVM DISARM',{...state,...change},false,operation),false);
   }
   assert.equal(check('NVM DISARM',state,false,'calibration'),false);
   assert.match(source,/if\(st\.nvmArmUnsafePort&&st\.nvmArmUnsafePort===st\.port&&!disarmRecovery\)throw Error/);
   assert.match(source,/if\(!requestedPort\|\|st\.port!==requestedPort\|\|st\.sessionIndex!==requestedSession/);
  }else assert.ok(source.includes("!st.programmerConfirmed&&!['.VERSION','BRIDGE_INFO'].includes(text)"));
 });
}

for(const file of ['app.js','beta-runtime/app.js']){
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 test(file+' reconnect keeps automatic adapter mode',()=>{
  assert.ok(source.includes('if(st.adapterAuto)return !!usbProgrammerFamily(info);'));
  assert.ok(source.includes("!st.port&&!autoReconnectBlocked()&&usbProgrammerFamily(event.target.getInfo?.()||{})"));
  assert.ok(source.includes("elmos-adapter-auto-v2"));
  assert.ok(source.includes("st.closing||st.adapterAuto;"));
 });
}
