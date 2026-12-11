const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=p=>fs.readFileSync(p,'utf8'),dir='firmware/esp32c3_smart_recovery_v04210/';
const app=read('app.js'),page=read('recovery.html'),fw=read(dir+'recovery_lab.h'),ino=read(dir+'esp32c3_smart_recovery_v04210.ino');
function verifier(s,limit){const start=s.indexOf('function createR5RecordVerifier('),end=s.indexOf('return {ingest,evidence,hasAck:',start);const close=s.indexOf('\n}',end);return vm.runInNewContext('('+s.slice(start,close+2)+')('+limit+')');}
test('capability gate and stable path',()=>{assert.match(ino,/SMART_RECOVERY_V1/);assert.doesNotMatch(read('firmware/esp32c3_stable_v042/esp32c3_stable_v042.ino'),/SMART_RECOVERY_V1/);assert.match(page,/smartRecovery\?'RECOVERY SMART':'RECOVERY START'/);assert.match(app,/command==='RECOVERY SMART'&&\(!lease.smart/);assert.match(read('programmer-integrated.js'),/const standard=smart2Ready\?'0.42.11':stableReady\?'0.42'/);});
test('prioritized profiles and complete R5 fallback',()=>{assert.match(fw,/LEGACY_PROFILE_LIMIT=71, PROFILE_LIMIT=79/);const fast=fw.slice(fw.indexOf('const Trial fast[]'),fw.indexOf('for(const auto &profile:fast)'));assert.equal((fast.match(/\{[0-9]+,/g)||[]).length,8);assert.ok(fw.indexOf('PHASE current-access')<fw.indexOf('PHASE smart-priority'));assert.ok(fw.indexOf('PHASE smart-priority')<fw.indexOf('PHASE smart-deep-fallback'));assert.ok(fw.indexOf('PHASE smart-deep-fallback')<fw.indexOf('PHASE bounded-start-profiles'));});
test('host and iframe accept CRC records for both modes',()=>{for(const s of [app,page])for(const limit of [71,79]){const v=verifier(s,limit),record=(kind,x)=>{const p=x.join(',');return 'R5_'+kind+' '+p+' '+v.crc(p);};for(let n=1;n<=limit;n++){const x=Array(24).fill(0);x[0]=123;x[1]=n;assert.ok(v.ingest(record('DATA',x)));}assert.ok(v.ingest(record('FINAL',[123,limit,limit,0,0,0,0])));assert.equal(v.evidence({trials:limit,crcValidReads:0,crcErrors:0,readsWithEdges:0,result:'NO_VERIFIED_UID'}).complete,true);}});
test('cancel suppresses retries and preserves USB',()=>{assert.match(app,/function requestSensorSearchStop\(\)/);assert.match(app,/!hasUnresolvedNvmJournal\(\)&&!stabilityReconnectHold&&!sensorSearchStopped\(\)/);assert.match(app,/if\(lease.cancelSent\)\{sensorSearchStopSession=/);assert.match(app,/st.readerAlive&&!sensorSearchStopped\(\)/);assert.match(page,/cancelSearch\('Suche manuell abgebrochen'\)/);assert.match(fw,/!smartMode\|\|!cancelCheck\(\)/);});

test('RC supports cooperative USB start cancellation; legacy never receives raw cancel',()=>{const ino=read('firmware/esp32c3_smart_recovery_v04211/esp32c3_smart_recovery_v04211.ino');assert.match(ino,/PLC_START_CANCEL_V1/);assert.match(ino,/Serial\.peek\(\)=='!'/);assert.match(ino,/PLC_START_CANCELLED/);assert.match(app,/sensorStartCancelable:.*PLC_START_CANCEL_V1/);assert.match(app,/st\.responseWait!==t/);assert.match(read('beta-runtime/app.js'),/function requestSensorSearchStop\(\)/);});


test('cancel closes only search progress, keeps the port and waits for the active command',async()=>{
 for(const path of ['app.js','beta-runtime/app.js']){
  const src=read(path),begin=src.indexOf(' let sensorSearchStopSession=null;'),end=src.indexOf(' function renderSensorReconnect(){',begin);
  assert.ok(begin>=0&&end>begin);
  const run=new Function('capability',`
   const st={port:{transport:'usb',writable:{locked:false,getWriter(){return {write:async bytes=>sent.push(...bytes),releaseLock(){}}}}},programmerConfirmed:true,sessionIndex:7,responseWait:{sensorStartCancelable:capability}};
   const port=st.port,sent=[],messages=[],runningOperations=[{sensorSearch:true},{sensorSearch:false}];
   let usbConnectBusy=true,autoReconnectBusy=false,manualSensorReinitPending=false,stabilityReconnectHold=false,autoReconnectSuppressed=false,manualSensorReinitFailedSession=null;
   let cancelled=0,rendered=0;
   const autoReconnectEnabled=true,demoEnabled=false,hasUnresolvedNvmJournal=()=>false,recoveryBlocked=()=>false,sleep=async()=>{},logging=()=>{};
   const cancelAutoReconnect=()=>cancelled++,cancelBleRetry=()=>cancelled++,show=(id,msg)=>messages.push(msg),renderStatus=()=>rendered++,renderOperationProgress=()=>rendered++;
   ${src.slice(begin,end)}
   return (async()=>{requestSensorSearchStop();await Promise.resolve();await Promise.resolve();const draining=sensorSearchDraining();usbConnectBusy=false;let blocked=false;try{checkSensorSearchStop()}catch(e){blocked=true}
   return {sent,draining,stopped:sensorSearchStopped(),finished:!sensorSearchDraining(),blocked,kept:st.port===port,searchCancelled:!!runningOperations[0].cancelled,otherCancelled:!!runningOperations[1].cancelled,cancelled,rendered,canRestart:sensorSearchCancellable(),suppressed:autoReconnectSuppressed}})()
  `);
  for(const capability of [false,true]){
   const r=await run(capability);
   assert.deepEqual(r.sent,capability?[33]:[]);
   for(const key of ['draining','stopped','finished','blocked','kept','searchCancelled','suppressed'])assert.equal(r[key],true,path+': '+key);
   assert.equal(r.otherCancelled,false);assert.equal(r.canRestart,false);assert.equal(r.cancelled,2);assert.equal(r.rendered,2);
  }
  assert.match(src,/visibleOperations=runningOperations\.filter\(item=>!item\.cancelled\)/);
  assert.match(src,/if\(searchCommand\)checkSensorSearchStop\(\)/);
 }
 assert.match(read('index.html'),/id="operationProgressActions"/);
});


test('indeterminate search has a visible spinner; determinate operations retain their bar',()=>{
 const page=read('index.html');
 assert.match(page,/id="operationProgressSpinner"/);
 assert.match(page,/@keyframes operation-spin/);
 for(const path of ['app.js','beta-runtime/app.js']){
  const src=read(path);
  const start=src.indexOf(' function renderOperationProgress(){'),end=src.indexOf(' function beginOperation(',start);
  const evaluate=new Function('total',`
   const nodes=new Map();
   const $=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,open:false,classList:{toggle(){}},getClientRects(){return []},append(){},showModal(){this.open=true},close(){this.open=false},removeAttribute(k){delete this[k]}});return nodes.get(id)};
   const runningOperations=[{blocking:true,label:'Schnittstelle bereit · Sensorerkennung läuft',sensorSearch:true,total,done:1}];
   const programmerViewOpen=false,renderSensorStopButton=()=>{};
   ${src.slice(start,end)}
   renderOperationProgress();
   return {spinner:$('operationProgressSpinner').hidden,bar:$('operationProgressBar').hidden,title:$('operationProgressText').textContent};
  `);
  assert.deepEqual(evaluate(undefined),{spinner:false,bar:true,title:'Sensor wird gesucht'});
  assert.deepEqual(evaluate(4),{spinner:true,bar:false,title:'Schnittstelle bereit · Sensorerkennung läuft · 1 / 4'});
 }
});
test('RC2 USB cancel uses the actual route flag and checks each deep fallback profile',()=>{
 const dir='firmware/esp32c3_smart_recovery_v04211/';
 const ino=read(dir+'esp32c3_smart_recovery_v04211.ino'),lab=read(dir+'plc_lab.h');
 assert.match(ino,/startCancelCheck\(\)\{if\(ble::route\)/);
 assert.doesNotMatch(ino,/ble::out\.route/);
 const promote=lab.slice(lab.indexOf('static const char *labPromoteColdStart(){'),lab.indexOf('static void labDump('));
 assert.ok((promote.match(/if\(startCancelCheck\(\)\)break;/g)||[]).length>=2);
});


test('search cancel exists only in the visible active search progress',()=>{
 for(const path of ['app.js','beta-runtime/app.js']){
  const src=read(path);assert.doesNotMatch(src,/renderSensorStopButton\(button\.parentElement/);
  const start=src.indexOf(' function renderSensorStopButton('),end=src.indexOf(' function renderSensorReconnect()',start);
  const evaluate=new Function('ops','active','hidden',`const runningOperations=ops,sensorSearchActive=()=>active,sensorSearchCancellable=()=>true,requestSensorSearchStop=()=>{};const nodes={operationProgressActions:{id:'operationProgressActions',append(b){nodes[b.id]=b}}};const $=id=>nodes[id];const document={createElement:()=>({addEventListener(){}})};${src.slice(start,end)};renderSensorStopButton({hidden},'operationSearchStopButton');return nodes.operationSearchStopButton.hidden;`);
  assert.equal(evaluate([],false,false),true);
  assert.equal(evaluate([{sensorSearch:true}],false,false),true);
  assert.equal(evaluate([{sensorSearch:true}],true,false),false);
  assert.equal(evaluate([{sensorSearch:true}],true,true),true);
  assert.equal(evaluate([{sensorSearch:true},{blocking:true,sensorSearch:false}],true,false),true);
  assert.equal(evaluate([{sensorSearch:true,cancelled:true}],true,false),true);
 }
});
