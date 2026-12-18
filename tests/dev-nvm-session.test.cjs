'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),S=require('../dev/nvm-session.js'),C=require('../dev/calibration.js');
const UID='002112345678';
function image(){const w=Array(64).fill(0);w[0]=0x5678;w[1]=0x1234;w[16]=0x0202;w[17]=0x6C06;w[18]=0x4000;w[19]=0x0980;w[21]=1;w[28]=0x0800;w[15]=C.crc8(w)<<8;w[63]=C.crc16(w);return w;}
test('original immutable, serial bound, both CRCs mandatory',()=>{const w=image(),p=S.verifyOriginal(C,UID,w);assert.ok(Object.isFrozen(p.words));w[28]=0;assert.equal(p.words[28],0x0800);assert.throws(()=>S.verifyOriginal(C,UID,w),/CRC16/);assert.throws(()=>S.verifyOriginal(C,'002199995678',image()),/Seriennummer/);assert.throws(()=>S.verifyOriginal(C,UID,image().slice(1)),/64/);});
test('normal and recovery use identical NVM comparison, document only known communication differences',()=>{const w=image(),o=S.verifyOriginal(C,UID,w),ram=Object.fromEntries(S.map.map(([a,i])=>[a,w[i]]));const opts={identityBefore:UID,identityAfter:UID,startupAccess:true};const direct=S.inspect(C,o,ram,{...opts,method:'direct'});assert.equal(direct.assessment,'baseline-compared');ram[6]=0x6C05;const recovered=S.inspect(C,o,ram,{...opts,method:'recovery',psscRecovery:true});assert.equal(recovered.unexpected,0);assert.equal(recovered.rows.find(r=>r.address===6).status,'documented-communication');assert.equal(recovered.writePermission,false);ram[0x6C]=1;assert.equal(S.inspect(C,o,ram,opts).unexpected,1);assert.equal(S.inspect(C,o,ram,{...opts,identityAfter:'002100000001'}).identity,false);delete ram[0x1C];assert.equal(S.inspect(C,o,ram,opts).missing,1);});
test('target derived from original, reject leaked communication bits and protected changes',()=>{const w=image(),o=S.verifyOriginal(C,UID,w),target=w.slice();target[17]=0x6C05;target[63]=C.crc16(target);assert.throws(()=>S.verifyTarget(C,o,target),/Temporäre/);target[17]=0x6C02;target[63]=C.crc16(target);assert.throws(()=>S.verifyTarget(C,o,target),/Temporäre/);assert.equal(S.verifyTarget(C,o,target,{allowTimedOneWire:true}).changes.length,2);target[0]=1;target[15]=C.crc8(target)<<8;target[63]=C.crc16(target);assert.throws(()=>S.verifyTarget(C,o,target,{allowTimedOneWire:true}),/Factory/);});
test('read stress is bounded and identity checked before/after each sample',async()=>{let uidCalls=0,reads=[];const r=await S.stress({uid:async()=>{uidCalls++;return UID},read:async a=>{reads.push(a);return a===0x1C?0x0800:123}},{uid:UID,count:10});assert.equal(r.verified,true);assert.equal(uidCalls,20);assert.equal(reads.length,30);assert.ok(reads.every(a=>[0x1C,0x2A,0x30].includes(a)));let i=0;const bad=await S.stress({uid:async()=>++i===2?'002199995678':UID,read:async()=>0x0800},{uid:UID,count:10});assert.equal(bad.identityLost,true);assert.equal(bad.completed,1);assert.equal(bad.verified,false);});
test('CRC failure and cancellation never produce verified status',async()=>{let n=0;const r=await S.stress({uid:async()=>UID,read:async()=>{if(++n===1)throw Error('CRC8');return 0x0800;}},{uid:UID,count:2});assert.equal(r.failed,1);assert.equal(r.verified,false);const stop=await S.stress({uid:async()=>UID,read:async()=>0,cancelled:()=>true},{uid:UID,count:10});assert.equal(stop.completed,0);assert.equal(stop.verified,false);});
test('Dev integration preserves firmware and NVM guards',()=>{const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8'),h=fs.readFileSync(p.join(__dirname,'../dev/legacy-index.html'),'utf8'),u=fs.readFileSync(p.join(__dirname,'../dev/smart-troubleshooter.js'),'utf8');assert.match(fs.readFileSync(p.join(__dirname,'../dev/index.html'),'utf8'),/url=\.\.\/\?dev=1/);assert.match(fs.readFileSync(p.join(__dirname,'../index.html'),'utf8'),/nvm-session\.js\?v=/);assert.ok(h.includes('nvm-session.js?v=beta7b'));assert.ok(a.includes('nvmSessionOriginalCurrent()'));assert.ok(a.includes('NVM ARM HOST'));assert.ok(a.includes('window.ELMOS_NVM_SESSION.verifyTarget'));assert.ok(a.includes('Object.freeze(words)'));assert.ok(u.includes('window.ELMOS_NVM_SESSION.stress'));assert.ok(u.includes('reference:false,lab:false'));assert.ok(a.includes('nvmSessionTimedRamMatches(words,ram)'));});

test('recovery exact CFG_SPI_I2C value accepted only with authenticated switched-start proof',()=>{
 const w=image();w[18]=0;w[63]=C.crc16(w);
 assert.equal(S.communicationMatches(C,w,0x6C05,6,{startupAccess:true,psscRecovery:true}),true);
 assert.equal(S.communicationMatches(C,w,0x6C05,6,{startupAccess:true,psscRecovery:false}),false);
 assert.equal(S.communicationMatches(C,w,0x6C05,6,{startupAccess:false,psscRecovery:true}),false);
 assert.equal(S.communicationMatches(C,w,0x7C05,6,{startupAccess:true,psscRecovery:true}),false);
});
test('normalization plans only documented mutable groups, preserves communication and refuses unknown boot differences',()=>{
 const w=image(),o=S.verifyOriginal(C,UID,w),ram=Object.fromEntries(S.map.map(([a,i])=>[a,w[i]])),opts={identityBefore:UID,identityAfter:UID,startupAccess:true,psscRecovery:true};
 ram[6]=0x6C05;ram[0x14]=5;ram[0x6C]=9;ram[0xA2]=0x9999;
 const p=S.normalizationPlan(C,o,ram,opts);assert.equal(p.eligible,true);assert.deepEqual(p.changes.map(x=>x.address),[0x14,0x6C,0xA2]);assert.ok(!p.changes.some(x=>[4,6,8,10,12,16,0x4A,0x4E].includes(x.address)));
 ram[8]^=0x4000;const blocked=S.normalizationPlan(C,o,ram,opts);assert.equal(blocked.eligible,false);assert.equal(blocked.blocked[0].address,8);
});
test('normalization verifies UID and every write, only idle/start and exact RAM plan',async()=>{
 const w=image(),o=S.verifyOriginal(C,UID,w),ram=Object.fromEntries(S.map.map(([a,i])=>[a,w[i]])),opts={identityBefore:UID,identityAfter:UID};
 ram[0x6C]=9;const plan=S.normalizationPlan(C,o,ram,opts),calls=[];
 const io={uid:async()=>UID,read:async a=>ram[a],idle:async()=>calls.push('idle'),write:async(a,v)=>{calls.push([a,v]);ram[a]=v;},start:async()=>calls.push('start')};
 const r=await S.applyNormalization(io,plan,UID);assert.equal(r.verified,true);assert.deepEqual(calls,['idle',[0x6C,w[31]],'start']);
 ram[0x6C]=9;await assert.rejects(()=>S.applyNormalization({...io,write:async()=>{}},plan,UID),/Rücklesung/);
 await assert.rejects(()=>S.applyNormalization(io,{...plan,eligible:true,changes:[{address:6,from:ram[6],to:0}]},UID),/nicht freigegeben/);
});
test('cold reconnect stress accepts repeated RAM recovery and stops on wrong UID',async()=>{
 let calls=0;const r=await S.reconnectStress({reconnect:async()=>{calls++;return {uid:UID,access:{uid:UID,ram:true,baud:125000,mode:'PLC RECOVER START'}}}},{uid:UID,count:20});assert.equal(r.verified,true);assert.equal(calls,20);
 const bad=await S.reconnectStress({reconnect:async()=>({uid:'002199995678',access:{ram:true}})},{uid:UID,count:5});assert.equal(bad.verified,false);assert.equal(bad.completed,1);
});
test('firmware v0.41 and v0.41.3 arm host use same UID-bound proof after normal/recovery switched starts',()=>{
 const fs=require('node:fs'),p=require('node:path');
 for(const file of ['../firmware/esp32c3_combined_v041_ble/esp32c3_combined_v041_ble.ino','../dev/firmware/esp32c3_combined_v0413_ble/esp32c3_combined_v0413_ble.ino']){
 const a=fs.readFileSync(p.join(__dirname,file),'utf8'),body=a.slice(a.indexOf('static void establishAccess'),a.indexOf('static void diagnoseRx'));
 assert.match(body,/if \(powerCycle\) \{[\s\S]*?coldStartVerified = readActiveUid\(coldStartUid\)/);assert.match(a,/strcmp\(command, "NVM ARM HOST"\) == 0\) \{[\s\S]*?!coldStartMatches\(\) \|\| probe\(activeSlave\)/);
 }
});

test('writer change list must match exact original-to-target differences and preserve pads',()=>{
 const w=image(),o=S.verifyOriginal(C,UID,w),t=w.slice();t[31]=15;t[63]=C.crc16(t);
 const list=t.flatMap((to,index)=>to===w[index]?[]:[{index,address:index*2,from:w[index],to}]);
 assert.equal(S.verifyTarget(C,o,t,{declaredChanges:list}).changes.length,list.length);
 assert.throws(()=>S.verifyTarget(C,o,t,{declaredChanges:list.slice(1)}),/Änderungsliste/);
 t[19]^=1;t[63]=C.crc16(t);assert.throws(()=>S.verifyTarget(C,o,t),/Kommunikations/);
});
test('UID read exceptions stop stress test immediately',async()=>{
 const r=await S.stress({uid:async()=>{throw Error('CRC8');},read:async()=>0},{uid:UID,count:10});assert.equal(r.identityLost,true);assert.equal(r.completed,1);assert.equal(r.verified,false);
});
test('actual Dev 4-ms gate allows verified recovery only and keeps firmware proof mandatory',()=>{
 const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8'),body=a.slice(a.indexOf(' function nvmSessionTimedRamMatches('),a.indexOf(' function timedBridgeBlockReason('));
 const w=image();w[18]=0;w[63]=C.crc16(w);
 const st={iface:'plc',nvmBackup:w,plcAddressVerified:true,plcAddress:0x6C,regs:{6:0x6C05},adapterKind:'bridge',psscRamRecovery:true,coldStartAfeRestored:false,sensorPowerEnabled:true};
 const run=(proof=true,original=true,beta=true)=>new Function('CAL','P','st','window','hasCurrentNvmBackup','nvmSessionBetaSupported','nvmSessionOriginalCurrent','bridgeColdStartVerified','bridgeCombinedRecoveryReady',body+'return timedOneWireReady(st.nvmBackup);')(C,{plcAddressFromConfig:()=>0x6C},st,{ELMOS_NVM_SESSION:S},()=>true,()=>beta,()=>original,()=>proof,()=>proof);
 assert.equal(run(),true);assert.equal(run(false),false);assert.equal(run(true,false),false);assert.equal(run(true,true,false),false);
 st.regs[6]=0x7C05;assert.equal(run(),false);
});

 test('reconnect proof distinguishes recovery and rejects incomplete access',async()=>{const good=await S.reconnectStress({reconnect:async()=>({uid:UID,access:{uid:UID,ram:false,mode:'PLC RECOVER START',baud:100000}})},{uid:UID,count:1});assert.equal(good.verified,true);assert.equal(good.recoveryCycles,1);const bad=await S.reconnectStress({reconnect:async()=>({uid:UID,access:{uid:UID,ram:false,baud:100000}})},{uid:UID,count:5});assert.equal(bad.verified,false);assert.equal(bad.completed,1);});
 test('normalization rejects plan for a different UID',async()=>{const w=image(),o=S.verifyOriginal(C,UID,w),ram=Object.fromEntries(S.map.map(([a,i])=>[a,w[i]])),p=S.normalizationPlan(C,o,ram,{identityBefore:UID,identityAfter:UID});await assert.rejects(()=>S.applyNormalization({},p,'002199995678'),/nicht freigegeben/);});

test('actual prewrite diagnosis continues only for exact CRC-valid original and unchanged session/plan',async()=>{
 const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8');
 const body=a.slice(a.indexOf(' async function diagnoseOriginalNvmMismatch('),a.indexOf(' function nvmPendingKey('));
 const original=image(),target=original.slice();target[31]=12;target[63]=C.crc16(target);
 const changes=target.flatMap((to,index)=>to===original[index]?[]:[{index,address:index*2,from:original[index],to}]);
 const first=original.slice();first[31]^=1;
 const run=async(repeat,uid=UID)=>{
  const st={port:{},sessionIndex:1,uid:{hex:UID},chip:true,readerAlive:true,nvmWorking:true,calTask:true,writing:true,ramWriteScope:'nvm',nvmBackup:original,nvmBackupVerified:true,nvmBackupProof:{},calImage:{before:original,after:target,changes},nvmSessionOriginal:{original:S.verifyOriginal(C,UID,original)}};
  const diagnose=new Function('st','CAL','window','nvmWordMismatch','nvmMismatchText','readCalibrationUid','readProgramNvmImage','nvmWriteFeedback','logging','nvmSessionBetaSupported','hasCurrentNvmBackup',body+'return diagnoseOriginalNvmMismatch;')(st,C,{ELMOS_NVM_SESSION:S},(index,expected,actual)=>({index,expected,actual}),(d)=>String(d.index),async()=>uid,async()=>repeat,()=>{},()=>{},()=>true,()=>true);
  try{await diagnose(original,target,first,{update(){}});return {ok:true,st};}catch(error){return {ok:false,st,error};}
 };
 const healed=await run(original);assert.equal(healed.ok,true);assert.ok(healed.st.calImage);assert.equal(healed.st.nvmBackup,original);
 const different=await run(target);assert.equal(different.ok,false);assert.equal(different.st.calImage,null);
 const badUid=await run(original,'002199995678');assert.equal(badUid.ok,false);assert.equal(badUid.st.nvmBackupVerified,false);
 const corrupt=await run(first);assert.equal(corrupt.ok,false);
});
test('actual recovery journal persists before arm, blocks alternate writers and gates auto-restart',()=>{
 const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8');
 const b=a.slice(a.indexOf(' function nvmPendingKey('),a.indexOf(' // Read-only recovery:'));
 const store=new Map(),storage={get length(){return store.size},key:i=>[...store.keys()][i],getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 const api=new Function('localStorage','demoEnabled',b+'return {nvmPendingWrite,persistNvmPending,hasUnresolvedNvmJournal};')(storage,false);
 assert.equal(api.nvmPendingWrite(UID),null);assert.equal(api.hasUnresolvedNvmJournal(),false);
 const record={schema:1,uid:UID,original:image(),target:image()};api.persistNvmPending(UID,record);assert.deepEqual(api.nvmPendingWrite(UID),record);assert.equal(api.hasUnresolvedNvmJournal(),true);
 assert.equal(api.nvmPendingWrite('002199995678'),null);api.persistNvmPending(UID,null);assert.equal(api.hasUnresolvedNvmJournal(),false);
 const broken=new Function('localStorage','demoEnabled',b+'return {persistNvmPending};')({...storage,setItem(){}},false);
 assert.throws(()=>broken.persistNvmPending(UID,record),/Journal/);
 const writer=a.slice(a.indexOf(' async function nvmProgramOperation('),a.indexOf(' async function postBootCheck('));
 assert.ok(writer.indexOf('persistNvmPending(id,{')<writer.indexOf('const armCommand='));
 assert.ok(writer.indexOf('persistNvmPending(id,{')<writer.indexOf('0xA300|c.address'));
 assert.match(a,/!hasUnresolvedNvmJournal\(\)&&!stabilityReconnectHold/);
 assert.match(a,/if\(nvmPendingWrite\(st.uid\?\.hex\)\)throw Error\('Ungeklärtes NVM-Journal/);
 assert.match(a,/if\(result\?\.verified&&st.nvmDone&&!st.nvmArmUnsafePort&&!nvmPendingWrite/);
});
test('actual read-only interrupted-write diagnosis never sends persistent write commands',async()=>{
 const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8');
 const body=a.slice(a.indexOf(' async function checkPendingNvmWrite('),a.indexOf(' async function nvmProgramOperation('));
 const original=image(),target=original.slice();target[31]=12;target[32]=34;target[63]=C.crc16(target);
 const record={schema:1,uid:UID,original,target};
 const run=async(first,second=first,uid=UID)=>{
  let count=0,cleared=false,exported=null,commands=[];
  const st={uid:{hex:UID},port:{},sessionIndex:1,chip:true,readerAlive:true};
  const names=['st','nvmPendingWrite','cancelAutoReconnect','stopLive','renderFlowState','nvmSessionBetaSupported','window','CAL','readCalibrationUid','exchange','ramGrant','nvmWaitIdle','nvmReadWord','show','persistNvmPending','debugAppend','download','renderStatus','startLive','stabilityReconnectHold'];
  const values=[st,()=>record,()=>{},()=>{},()=>{},()=>true,{ELMOS_NVM_SESSION:S},C,async()=>uid,async cmd=>{commands.push(cmd);return '# NVM DISARMED';},async()=>{},async()=>{},async addr=>(count++<64?first:second)[addr/2],()=>{},()=>{cleared=true},()=>{},(name,data)=>{exported=JSON.parse(data)},()=>{},()=>{},false];
  await new Function(...names,body+'return checkPendingNvmWrite;')(...values)();
  return {cleared,exported,commands,count};
 };
 const old=await run(original);assert.equal(old.cleared,true);assert.equal(old.exported.classification,'original');assert.equal(old.count,128);
 const complete=await run(target);assert.equal(complete.cleared,false);assert.equal(complete.exported.classification,'target');
 const mixed=original.slice();mixed[31]=12;const partial=await run(mixed);assert.equal(partial.exported.classification,'mixed');assert.equal(partial.cleared,false);
 const unstable=await run(original,target);assert.equal(unstable.exported.classification,'unknown');assert.equal(unstable.cleared,false);
 const foreign=await run(original,original,'002199995678');assert.equal(foreign.count,0);assert.equal(foreign.cleared,false);
 assert.deepEqual(old.commands,['NVM DISARM']);assert.deepEqual(partial.commands,['NVM DISARM']);
});

test('NVM recovery directs to the affected step without granting write permission',()=>{
 const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8');
 const code=a.slice(a.indexOf(' function nvmRecoveryActionFor('),a.indexOf(' function renderNvmRecoveryAction('));
 const route=new Function(code+'return nvmRecoveryActionFor;')();
 const healthy={connected:true,fitReady:true,ramStaged:true,verified:true};
 assert.equal(route({...healthy,pending:true}),'journal');
 assert.equal(route({...healthy,connected:false}),'connection');
 assert.equal(route({...healthy,failure:'Archivordner und Schreibberechtigung prüfen'}),'archive');
 assert.equal(route({...healthy,failure:'DEV Temperaturprofil im RAM verändert'}),'afe');
 assert.equal(route({...healthy,ramStaged:false}),'fit');
 assert.equal(route({...healthy,verified:false}),'dsp');
 assert.equal(route({...healthy,outputRequired:true}),'output');
 assert.equal(route({...healthy,reason:'Magic-Cookie Kaltstart fehlt'}),'connection');
 assert.equal(route(healthy),'recheck');
 const guided=fs.readFileSync(p.join(__dirname,'../dev/guided.js'),'utf8');
 assert.match(guided,/targets=\{afe:3,fit:5,dsp:6,output:7\}/);
});
test('open journal reconnect uses only non-power-cycle PLC access and requires matching UID',async()=>{
 const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8');
 const body=a.slice(a.indexOf(' async function connectPendingNvmReadOnly('),a.indexOf(' async function connectBridgeChip('));
 const run=async(matching=true)=>{
  const port={},st={port,readerAlive:true,programmerConfirmed:true,sessionIndex:2,adapterKind:'bridge',iface:'plc',bridgePlcIo:'GPIO4'};
  const commands=[],access=[];
  const names=['st','stopLive','cancelAutoReconnect','renderStatus','$','nvmSessionBetaSupported','exchange','bridgeAccess','readCalibrationUid','nvmPendingWrite','detect','show','stabilityReconnectHold'];
  const values=[st,()=>{},()=>{},()=>{},id=>id==='plcGpio4Mode'?{checked:true}:{value:'100000'},()=>true,async cmd=>{commands.push(cmd);return '# NVM DISARMED';},async opts=>access.push(opts),async()=>UID,uid=>matching&&uid===UID?{}:null,async()=>{st.chip=true;st.uid={hex:UID}},()=>{},false];
  let result=false;try{result=await new Function(...names,body+'return connectPendingNvmReadOnly;')(...values)();}catch(_){}
  return {st,commands,access,result};
 };
 const ok=await run();assert.equal(ok.result,true);assert.equal(ok.st.reinitRunning,false);assert.equal(ok.st.bridgeColdStart,null);assert.equal(ok.st.manualLivePause,true);
 assert.deepEqual(ok.access,[{power:false,recover:false}]);assert.ok(ok.commands.includes('NVM DISARM'));assert.ok(!ok.commands.some(c=>/ARM HOST|PWR_|PLC START|RECOVER START/.test(c)));
 const wrong=await run(false);assert.equal(wrong.result,false);assert.equal(wrong.st.chip,false);assert.equal(wrong.st.reinitRunning,false);
});
test('fully written target recovery requires locked controller, exact boot proof and durable completion receipt',async()=>{
 const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8');
 const body=a.slice(a.indexOf(' async function checkPendingNvmWrite('),a.indexOf(' async function nvmProgramOperation('));
 const original=image(),target=original.slice();target[31]=12;target[63]=C.crc16(target);
 const record={schema:1,uid:UID,original,target,beforeBoot:{4:123},operation:'calibration',archiveId:'archive1'};
 const run=async({status=0,bootOK=true,storageOK=true}={})=>{
  let cleared=false,exported=null,count=0,archiveCalls=0;const store=new Map(),commands=[];
  const st={uid:{hex:UID},port:{},sessionIndex:1,chip:true,readerAlive:true};
  const storage={setItem:(k,v)=>{if(storageOK)store.set(k,v)},getItem:k=>store.get(k)??null};
  const names=['st','nvmPendingWrite','cancelAutoReconnect','stopLive','renderFlowState','nvmSessionBetaSupported','window','CAL','readCalibrationUid','exchange','ramGrant','nvmWaitIdle','nvmReadWord','show','persistNvmPending','debugAppend','download','renderStatus','startLive','stabilityReconnectHold','readReg','bootSnapshot','sameBoot','localStorage','lsSet','lsGet','nvmWriteFeedback'];
  const values=[st,()=>record,()=>{},()=>{},()=>{},()=>true,{ELMOS_NVM_SESSION:S,ELMOS_ARCHIVE:{active:true,current:{id:'archive1',chipUID:UID},event:async()=>{archiveCalls++;return true}}},C,async()=>UID,async cmd=>{commands.push(cmd);return '# NVM DISARMED';},async()=>{},async()=>{},async addr=>{count++;return target[addr/2]},()=>{},()=>{cleared=true},()=>{},(name,data)=>{exported=JSON.parse(data)},()=>{},()=>{},false,async()=>status,async()=>({4:123}),()=>bootOK,storage,(k,v)=>storage.setItem(k,v),k=>storage.getItem(k),()=>{}];
  await new Function(...names,body+'return checkPendingNvmWrite;')(...values)();
  return {cleared,exported,commands,count,archiveCalls,st,store};
 };
 const ok=await run();assert.equal(ok.cleared,true);assert.equal(ok.st.nvmDone,true);assert.equal(ok.exported.finalized,true);assert.equal(ok.archiveCalls,1);assert.equal(ok.count,128);assert.deepEqual(ok.commands,['NVM DISARM']);assert.equal(JSON.parse(ok.store.get('elmos-dev-nvm-receipt-v1:'+UID)).physicalVerification,false);
 for(const cfg of [{status:8},{status:64},{bootOK:false},{storageOK:false}]){const result=await run(cfg);assert.equal(result.cleared,false);assert.notEqual(result.st.nvmDone,true);assert.equal(result.archiveCalls,0);}
});
