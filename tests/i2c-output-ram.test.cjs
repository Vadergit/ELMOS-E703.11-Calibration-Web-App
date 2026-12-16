'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
for(const file of ['app.js','beta-runtime/app.js']){
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const block=source.slice(source.indexOf('async function aodoSdaRamTest('),source.indexOf('async function parameterRamWrite(',source.indexOf('async function aodoSdaRamTest(')));
 const run=new Function('initial','route','windowMode','badUid','archive',`return (async()=>{
 const port={transport:'usb'},uid='0020018985AC',session=1;
 const st={port,sessionIndex:1,uid:{hex:uid},chip:true,readerAlive:true,mode:'usb',programmerConfirmed:true,plcAddressVerified:true,adapterKind:'bridge',bridgeGenericRam:true,bridgeI2c:true,iface:initial,nvmBackup:Array(64).fill(0)};
 st.nvmBackup[18]=windowMode<<12;st.nvmBackup[19]=0x0800;
 let regs={4:0x0202,6:initial==='plc'?0x6c04:0x6c02,8:0,10:0x0800,12:0,48:123},writes=[],report=null,unavailable=false;
 const demoEnabled=false,programmerBusy=false,autoReconnectBusy=false,usbConnectBusy=false,postConnectProfileBusy=false,recoveryNeedsRefresh=false,autoRunLease=null;let autoReconnectSuppressed=false,aodoSdaQualification=null,aodoSdaDirectConsent=null;
 const nvmPendingWrite=()=>false,recoveryBlocked=()=>false,hasUnresolvedNvmJournal=()=>false,hasCurrentNvmBackup=()=>true,expert={archiveCurrentNvm:()=>true},window={confirm:()=>true,ELMOS_ARCHIVE:archive},stopLive=()=>{},renderStatus=()=>{},readCalibrationUid=async()=>badUid?'bad':uid,readReg=async a=>regs[a],ramGrant=async()=>{},ramLock=async()=>{},maintWrite=async(a,w)=>{if(st.aodoSdaExpected?.addr!==a||st.aodoSdaExpected?.word!==w||st.aodoSdaExpected?.iface!==st.iface)throw Error('bad permission');writes.push([st.iface,a,w]);regs[a]=w},selectChipInterface=async()=>{},$=()=>({value:''}),cancelAutoReconnect=()=>{},cancelBleRetry=()=>{},markSensorUnavailable=()=>{unavailable=true},logging=()=>{},download=(name,data)=>{report=JSON.parse(data)},h=a=>a.toString(16);
 ${block}
 try{await aodoSdaRamTest({uid,port,session,routeAodo:route});return {ok:true,writes,report,unavailable,iface:st.iface}}catch(e){return {ok:false,error:e.message,writes,report,unavailable,iface:st.iface}}})();`);
 test(file+' PLC to I2C, then optional AODO, boot unchanged',async()=>{
  const r=await run('plc',true,0,false);
  assert.equal(r.ok,true);assert.deepEqual(r.writes,[['plc',6,0x6c06],['i2c',6,0x6c02],['i2c',4,0x0e02],['i2c',12,0x0600]]);
  assert.equal(r.report.readback[8],0);assert.equal(r.report.readback[10],0x0800);assert.equal(r.report.nvmWrite,false);assert.equal(r.iface,'plc');assert.equal(r.unavailable,true);
 });
 test(file+' standard I2C only preserves PLC RAM and AODO',async()=>{const r=await run('plc',false,0,false);assert.equal(r.ok,true);assert.deepEqual(r.writes,[['plc',6,0x6c06]]);assert.equal(r.report.nvmWrite,false);});
 test(file+' permits own output task archive only',async()=>{
  const current={chipUID:'0020018985AC',type:'output'};
  const own=await run('plc',false,0,false,{active:true,current});assert.equal(own.ok,true);
  for(const disallowed of [{...current,type:'calibration'},{...current,chipUID:'different'}]){const r=await run('plc',false,0,false,{active:true,current:disallowed});assert.equal(r.ok,false);assert.deepEqual(r.writes,[]);}
 });
 test(file+' existing I2C AODO path',async()=>{const r=await run('i2c',true,0,false);assert.equal(r.ok,true);assert.deepEqual(r.writes,[['i2c',4,0x0e02],['i2c',12,0x0600]]);});
 test(file+' disabled startup or mismatched UID denies all routing writes',async()=>{for(const [w,b] of [[3,false],[0,true]]){const r=await run('plc',true,w,b);assert.equal(r.ok,false);assert.deepEqual(r.writes,[]);}});
}

test('I2C controls have a persistent host moved into guided and compact output views',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
 assert.match(read('index.html'),/id="aodoSdaTestHost" hidden/);
 assert.match(read('expert.js'),/host\.appendChild\(box\)/);
 assert.match(read('guided.js'),/moveId\('aodoSdaTestHost','gwOutputI2c'\)/);
 assert.match(read('compact.js'),/moveId\('aodoSdaTestHost','cpOutputI2c'\)/);
});

test('direct SDA menu choice routes to canonical I2C and checks AODO without writing',()=>{
 const source=fs.readFileSync(path.join(__dirname,'..','expert.js'),'utf8');
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 assert.match(html,/<option value="i2c-aodo-test">SDA \(AODO \/ Pin 14\)/);
 const start=source.indexOf('function normalizeI2cOutputChoice('),end=source.indexOf('function renderOutputMode()',start);
 const funcs=source.slice(start,end);
 const listenerStart=source.indexOf("$('expertOutputMode').addEventListener('change',()=>{",end);
 const listenerEnd=source.indexOf("$('psscDefaultScaling').addEventListener",listenerStart);
 const listener=source.slice(listenerStart,listenerEnd);
 const setup=new Function(`
 const nodes={},options={};
 function elem(){return {hidden:false,disabled:false,checked:false,style:{},events:{},append(...children){for(const c of children)if(c?.id)nodes[c.id]=c},appendChild(c){if(c?.id)nodes[c.id]=c;return c},addEventListener(n,fn){this.events[n]=fn}}}
 const select=nodes.expertOutputMode=elem();
 Object.assign(select,{value:'1',querySelector(s){return options[s.split('"')[1]]}});
 for(const id of ['i2c','i2c-standard-test','i2c-aodo-test'])options[id]=elem();
 nodes.aodoSdaTestHost=elem();
 nodes.expertOutputStage=elem();nodes.psscVdd={value:'5'};nodes.psscS0={value:''};nodes.psscS1={value:''};nodes.expertScaleEnable={checked:false};
 const document={createElement:elem,createTextNode:t=>t};
 const $=id=>nodes[id]||null,port={transport:'usb'},uid='0020018985AC',session=1;
 const st={uid:{hex:uid},port,sessionIndex:session,chip:true,iface:'plc',mode:'usb',adapterKind:'bridge',bridgeI2c:true,bridgeGenericRam:true,nvmBackup:Array(64).fill(0),nvmBackupVerified:true};
 st.nvmBackup[19]=0x0800;st.nvmBackupProof={uid,port,session,words:st.nvmBackup};
 const outputReadback={uid,port,session,pads2:0,spi:0},window={confirm:()=>false,ELMOS_ARCHIVE:{active:true,current:{chipUID:uid,type:'output'}}};
 let aodoSdaPreviewSession=null,aodoSdaTestBusy=false,aodoSdaPostBusy=false,modeChoiceEdited=false,manualScaling=false,outputEdited=false,writes=0,invalidations=0;
 let record=null;
 const isAnalog=mode=>['1','2','3'].includes(mode),valid=()=>true,existingOutputMode=()=>'1',readNvm=async()=>{},show=()=>{},aodoSdaRamTest=async()=>{writes++},aodoSdaNvmStatus=()=>({proof:false,ready:false,record}),aodoSdaPostBootCheck=null,stageAodoSdaOutput=()=>{};
 const invalidateOutputPlan=()=>{invalidations++;if(select.value.includes('-test'))throw Error('Transient alias reached downstream guard')};
 function renderOutputMode(){renderAodoSdaPreview()}
 ${funcs}
 ${listener}
 renderOutputMode();
 function choose(value){select.value=value;select.events.change();return snapshot()}
 function snapshot(){return {mode:select.value,checked:nodes.aodoSdaPreviewCheck.checked,hostHidden:nodes.aodoSdaTestHost.hidden,runDisabled:nodes.aodoSdaRamTest.disabled,runText:nodes.aodoSdaRamTest.textContent,label:options.i2c.textContent,aodoHidden:options['i2c-aodo-test'].hidden,standardHidden:options['i2c-standard-test'].hidden,stageText:nodes.expertOutputStage.textContent,s0:nodes.psscS0.value,s1:nodes.psscS1.value,writes,invalidations}}
 return {choose,snapshot,renderOutputMode,st,nodes,setRecord:v=>{record=v}};
 `);
 const ui=setup();
 assert.equal(ui.snapshot().hostHidden,true);
 const aodo=ui.choose('i2c-aodo-test');
 assert.equal(aodo.mode,'i2c');assert.equal(aodo.checked,true);assert.equal(aodo.hostHidden,false);assert.equal(aodo.runDisabled,false);assert.match(aodo.label,/SDA \(AODO \/ Pin 14\)/);assert.equal(aodo.aodoHidden,true);assert.equal(aodo.standardHidden,false);assert.equal(aodo.writes,0);
 ui.renderOutputMode();assert.equal(ui.snapshot().checked,true);
 ui.st.nvmBackup[18]=0x3000;ui.renderOutputMode();assert.equal(ui.snapshot().runDisabled,true);
 ui.st.nvmBackup[18]=0;
 const standard=ui.choose('i2c-standard-test');
 assert.equal(standard.mode,'i2c');assert.equal(standard.checked,false);assert.equal(standard.aodoHidden,false);assert.equal(standard.standardHidden,true);assert.equal(standard.writes,0);
 ui.choose('i2c-aodo-test');ui.setRecord({postBoot:{i2c:null,plc:null}});ui.renderOutputMode();
 assert.equal(ui.snapshot().stageText,'SDA-NVM-Ziel prüfen und vormerken');
 const analog=ui.choose('1');assert.equal(analog.hostHidden,true);assert.equal(analog.checked,false);assert.equal(analog.stageText,'Ausgang berechnen, prüfen und vormerken');assert.equal(analog.s0,'0.5');assert.equal(analog.s1,'4.5');assert.equal(analog.writes,0);
 ui.renderOutputMode();assert.equal(ui.snapshot().hostHidden,true);
 ui.nodes.psscS0.value='0.7';ui.nodes.psscS1.value='4.3';ui.choose('i2c-aodo-test');
 const custom=ui.choose('2');assert.equal(custom.s0,'0.7');assert.equal(custom.s1,'4.3');assert.equal(custom.hostHidden,true);
 ui.nodes.psscVdd.value='3.3';ui.nodes.psscS0.value='';ui.nodes.psscS1.value='';ui.choose('i2c-aodo-test');const lowVdd=ui.choose('1');assert.equal(lowVdd.s0,'0.33');assert.equal(lowVdd.s1,'2.97');
 ui.choose('i2c-aodo-test');assert.equal(ui.snapshot().hostHidden,false);assert.equal(ui.snapshot().writes,0);
});

const SDA=require('../i2c-output-nvm.js'),CAL=require('../calibration.js');
function fixture(){
 const uid='0020018985AC',words=Array(64).fill(0);words[0]=0x85ac;words[1]=0x0189;words[16]=0x0202;words[17]=0x6c00;words[19]=0x0800;words[20]=0x000c;
 words[15]=CAL.crc8(words)<<8;words[63]=CAL.crc16(words);
 const readback={4:0x0e02,6:0x6c02,8:0,10:0x0980,12:0x060c};
 const proof={uid,state:'verified',routeAodo:true,nvmWrite:false,i2cPin11:{uid,dsp:123},dsp:123,originalNvm:words.slice(),readback,target:{...readback}};
 return {uid,words,proof};
}
test('SDA NVM target only changes required routing and fixed I2C boot selection, preserves 4 ms and PLC downstream',()=>{
 const {uid,words,proof}=fixture(),p=SDA.qualify(CAL,words,proof,uid);
 assert.deepEqual(p.changes.map(x=>x.index),[16,17,18,20,63]);
 assert.equal(p.after[16],0x0e02);assert.equal(p.after[17],0x6c02);assert.equal(p.after[18],0xc000);assert.equal(p.after[19],words[19]);assert.equal(p.after[20],0x060c);assert.equal(CAL.crc16(p.after),p.after[63]);
 assert.equal(CAL.oneWireStartupStatus(p.after).ok,false);
 assert.throws(()=>CAL.protectStartupCommunication(words,p.after)); // normal NVM path remains protected
 for(const bad of [null,{...proof,uid:'bad'},{...proof,state:'unconfirmed'},{...proof,routeAodo:false},{...proof,readback:{...proof.readback,12:0}}])assert.throws(()=>SDA.qualify(CAL,words,bad,uid));
 const newWords=words.slice();newWords[30]=1;newWords[63]=CAL.crc16(newWords);assert.throws(()=>SDA.qualify(CAL,newWords,proof,uid));
 const tampered={...p,uid,aodoSdaTrial:true,after:p.after.slice()};tampered.after[31]=3;tampered.after[63]=CAL.crc16(tampered.after);assert.throws(()=>SDA.validate(CAL,words,proof,uid,tampered));
});
for(const file of ['app.js','beta-runtime/app.js']){
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const runtime=source.slice(source.indexOf('let aodoSdaQualification=null;'),source.indexOf('async function aodoSdaRamTest('));
 const run=new Function('CAL','SDA','fixture','fault','priorPause',`return(async()=>{
 const {uid,words,proof}=fixture(),port={transport:'usb'},session=2;
 const returning=typeof fault==='string'&&fault.startsWith('return');
 const converting=typeof fault==='string'&&fault.startsWith('convert');
 if(converting){words[16]=0x0242;words[34]=0x1000;words[39]=0x7000;words[58]=Math.floor(26214/30000*4096);words[63]=CAL.crc16(words);proof.originalNvm=words.slice();}
 const standardPressureReference=()=>({limit:30000});
 const forward=returning?{schema:1,uid,state:'written',crcVerified:true,original:words.slice(),target:SDA.target(CAL,words).after,postBoot:{i2c:null,plc:null}}:null;
 const initial=returning?forward.target:words;
 const fit=CAL.analogScaling(.5,4.5,5,30000),returnConfig={settings:{mode:'1',scaleEnabled:true,timedOneWire:false,gain:fit.gain,offset:fit.offset,clipping:{mode:'keep'}},limit:30000,analogTarget:{s0:.5,s1:4.5,vdd:5}};
 const st={uid:{hex:uid},port,sessionIndex:session,mode:'usb',iface:'plc',chip:true,readerAlive:true,programmerConfirmed:true,plcAddressVerified:true,plcAddress:0x6c,adapterKind:'bridge',bridgeGenericRam:true,bridgeUserNvm:true,bridgeCalibrationNvm:true,sensorPowerEnabled:true,nvmBackup:initial.slice(),nvmBackupVerified:true};
 st.manualLivePause=!!priorPause;
 const demoEnabled=false,programmerBusy=false,autoReconnectBusy=false,usbConnectBusy=false,postConnectProfileBusy=false;
 const nodes={expertOutputMode:{value:returning?'1':'i2c'},aodoSdaPreviewCheck:{checked:!returning},nvmAutoBackup:{checked:true}};
 const $=id=>nodes[id],store=new Map(),operations=[],persisted=initial.slice(),boot={4:initial[16],6:initial[17]|4,8:initial[18],10:initial[19],12:initial[20],16:initial[22]};
 const localStorage={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k)??null,removeItem:k=>store.delete(k)};
 const lsGet=k=>localStorage.getItem(k),lsSet=(k,v)=>localStorage.setItem(k,v);
 let journal=null,data=0,unlocked=false,disarmed=true,started=false,status='';
 const window={confirm:()=>!['cancel','direct-cancel','return-cancel'].includes(fault),ELMOS_I2C_OUTPUT_NVM:SDA,ELMOS_ARCHIVE:{active:true,current:{type:'output',chipUID:uid,id:'archive'},event:async()=>true,begin:async()=>{}}};
 const hasCurrentNvmBackup=()=>true,hasUnresolvedNvmJournal=()=>!!journal,recoveryBlocked=()=>false,psscRecoveryProven=()=>true,bridgeColdStartVerified=()=>true;
 const expert={archiveCurrentNvm:()=>true,exportCurrent:()=>{}},readCalibrationUid=async()=>uid,bootSnapshot=async()=>({...boot}),sameBoot=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const profiles=[],carryCalibrationDisplayProfile=(...args)=>profiles.push(args);
 const stopLive=()=>{},renderStatus=()=>{},logging=()=>{},download=()=>{},ca=(id,msg)=>{status=msg},nvmWriteFeedback=()=>{},ramGrant=async()=>{},startLive=()=>{};
 const persistNvmPending=(id,r)=>{journal=r;operations.push(r?'journal':'journal-closed')};
 const exchange=async cmd=>{operations.push(cmd);if(cmd==='NVM ARM HOST'){if(!journal)throw Error('journal missing');disarmed=false;return '# NVM HOST ARMED'}if(cmd==='NVM DISARM'){disarmed=true;return '# NVM DISARMED'}throw Error(cmd)};
 const ram=Object.fromEntries(initial.slice(31,55).map((w,i)=>[0x6c+i*2,w]));let corrupt=false;
 const maintWrite=async(a,w)=>{operations.push([a,w]);if(a>=0x6c&&a<=0x9a){ram[a]=w;if(fault==='convert-ram-fail'&&!corrupt){ram[a]^=1;corrupt=true;}}if(a===0x4a)data=w;if(a===0x4e){if(w===0x36d8)unlocked=true;else if(w===0)unlocked=false;else if((w&0xff00)===0xa300){if(!journal||!unlocked||disarmed)throw Error('unsafe write');started=true;persisted[(w&255)/2]=data;if(fault==='word'||fault==='direct-word'||fault==='return-word')throw Error('lost ACK');}}};
 const readReg=async a=>a===0x46?(unlocked?8:0):a===0x32?0:ram[a]??boot[a];
 const nvmReadWord=async addr=>persisted[addr/2],nvmWaitIdle=async()=>0;
 const readProgramNvmImage=async(cb)=>{const p=persisted.slice();if(fault==='readback'&&started)p[30]^=1;p.forEach((v,i)=>cb(i,v));return p};
 ${runtime}
 const direct=typeof fault==='string'&&fault.startsWith('direct');aodoSdaQualification=returning||direct||fault==='proof'?null:proof;
 if(returning&&fault!=='return-no-record')saveAodoSdaTrial(forward);
 let plan;try{plan=aodoSdaNvmPlan(returning?{returnConfig}:{direct})}catch(e){return {ok:false,operations,error:e.message}}
 st.outputOnlyPlan=plan;st.calImage=plan;st.expertOutputPlan={mode:'i2c',aodoSdaTrial:true};
 if(fault==='direct-no-consent'||fault==='return-no-consent')aodoSdaDirectConsent=null;
 if(fault==='tamper'||fault==='direct-tamper'||fault==='return-tamper'){plan.after[31]=1;plan.after[63]=CAL.crc16(plan.after);}
 if(fault==='original'||fault==='direct-original'||fault==='return-original'){persisted[30]=1;}
 const result=await aodoSdaTrialOperation({update:()=>{}});
 const pausedBeforeProof=st.manualLivePause,wrongUid=releaseSdaMaintenancePause(port,session,'wrong'),wrongSession=releaseSdaMaintenancePause(port,session+1,uid);
 const hold=st.sdaMaintenancePause;st.nvmArmUnsafePort=port;const unsafe=releaseSdaMaintenancePause(port,session,uid);st.nvmArmUnsafePort=null;
 const releasedPause=releaseSdaMaintenancePause(port,session,uid);
 return {ok:!!result?.verified,operations,journal,disarmed,persisted,plan,status,receipt:JSON.parse(lsGet(aodoSdaTrialKey(uid))||'null'),profiles,pausedBeforeProof,wrongUid,wrongSession,unsafe,releasedPause,manualPause:st.manualLivePause,hold};
 })()`);
 test(file+' permanent SDA NVM transaction requires proof, writes exact words, verifies and disarms',async()=>{
  for(const fault of ['proof','tamper','original','cancel']){const r=await run(CAL,SDA,fixture,fault);assert.equal(r.ok,false,fault);assert.equal(r.operations.some(x=>Array.isArray(x)&&x[0]===0x4e&&(x[1]&0xff00)===0xa300),false,fault);}
  const r=await run(CAL,SDA,fixture,null);assert.equal(r.ok,true,r.status);assert.equal(r.journal,null);assert.equal(r.disarmed,true);assert.deepEqual(r.persisted,r.plan.after);assert.equal(r.receipt.postBoot.i2c,null);assert.equal(r.receipt.postBoot.plc,null);
  const committed=r.operations.filter(x=>Array.isArray(x)&&x[0]===0x4e&&(x[1]&0xff00)===0xa300).map(x=>(x[1]&0xff)/2);
  assert.deepEqual(committed,[16,18,20,17,63]);
  for(const fault of ['word','readback']){const failed=await run(CAL,SDA,fixture,fault);assert.equal(failed.ok,false);assert.ok(failed.journal);assert.equal(failed.receipt,null);assert.equal(failed.disarmed,true);}
 });
 test(file+' SDA maintenance pause releases only verified matching session and keeps genuine manual pause',async()=>{
  for(const prior of [false,true]){const r=await run(CAL,SDA,fixture,'return',prior);assert.equal(r.ok,true,r.status);assert.equal(r.pausedBeforeProof,true);assert.equal(r.hold.verified,true);assert.equal(r.wrongUid,false);assert.equal(r.wrongSession,false);assert.equal(r.unsafe,false);assert.equal(r.releasedPause,true);assert.equal(r.manualPause,prior);assert.equal(r.profiles.length,2);}
  const bad=await run(CAL,SDA,fixture,'return-word',false);assert.equal(bad.releasedPause,false);assert.equal(bad.manualPause,true);
  const converted=await run(CAL,SDA,fixture,'convert',false);assert.equal(converted.profiles[0][3],26214);
 });
 test(file+' converted DSP RAM checked before any NVM command and rollback on mismatch',async()=>{
  const ok=await run(CAL,SDA,fixture,'convert');assert.equal(ok.ok,true,ok.status);assert.equal(ok.receipt.conversion.to,26214);
  const arm=ok.operations.indexOf('NVM ARM HOST');assert.ok(arm>0);assert.ok(ok.operations.slice(0,arm).some(x=>Array.isArray(x)&&x[0]===0x7c));
  const bad=await run(CAL,SDA,fixture,'convert-ram-fail');assert.equal(bad.ok,false);assert.ok(!bad.operations.includes('NVM ARM HOST'));assert.equal(bad.journal,null);
 });
 test(file+' explicitly confirmed direct NVM trial without RAM proof, keeps physical checks open',async()=>{
  const r=await run(CAL,SDA,fixture,'direct');assert.equal(r.ok,true,r.status);assert.equal(r.receipt.qualification,'coldstart-direct');assert.equal(r.receipt.ramProof,null);assert.deepEqual(r.receipt.postBoot,{i2c:null,plc:null,plcRecovery:null});assert.deepEqual(r.persisted,r.plan.after);assert.equal(r.journal,null);
  for(const fault of ['direct-cancel','direct-tamper','direct-original','direct-no-consent']){const r=await run(CAL,SDA,fixture,fault);assert.equal(r.ok,false,fault);assert.equal(r.operations.some(x=>Array.isArray(x)&&x[0]===0x4e&&(x[1]&0xff00)===0xa300),false,fault);}
  const lost=await run(CAL,SDA,fixture,'direct-word');assert.equal(lost.ok,false);assert.ok(lost.journal);assert.equal(lost.receipt,null);assert.equal(lost.disarmed,true);
 });
 test(file+' exact SDA return restores original routing with requested output, never changes DSP',async()=>{
  const r=await run(CAL,SDA,fixture,'return');assert.equal(r.ok,true,r.status||r.error);assert.equal(r.receipt.state,'returned');assert.equal(r.receipt.returnReceipt.operation,'aodo-sda-return');assert.equal(r.journal,null);assert.equal(r.disarmed,true);assert.deepEqual(r.persisted,r.plan.after);assert.equal(CAL.oneWireStartupStatus(r.persisted).ok,true);
  const {words}=fixture();for(const i of [17,18,19,20])assert.equal(r.persisted[i],words[i]);for(let i=0;i<64;i++)if(![16,17,18,20,22,57,58,59,60,63].includes(i))assert.equal(r.persisted[i],words[i]);
  const status=CAL.analogOutputStatus(r.persisted,.5,4.5,5,30000);assert.equal(status.ok,true);
  for(const fault of ['return-no-record','return-cancel','return-no-consent','return-tamper','return-original']){const bad=await run(CAL,SDA,fixture,fault);assert.equal(bad.ok,false,fault);assert.equal(bad.operations.some(x=>Array.isArray(x)&&x[0]===0x4e&&(x[1]&0xff00)===0xa300),false,fault);}
  const lost=await run(CAL,SDA,fixture,'return-word');assert.equal(lost.ok,false);assert.ok(lost.journal);assert.equal(lost.receipt.state,'written');assert.equal(lost.disarmed,true);
 });
}

for(const file of ['app.js','beta-runtime/app.js']){
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const runtime=source.slice(source.indexOf('let aodoSdaQualification=null;'),source.indexOf('async function aodoSdaRamTest('));
 const run=new Function('CAL','SDA','fixture','mode',`return(async()=>{
 const {uid,words}=fixture(),port={transport:'usb'},session=3,p=SDA.target(CAL,words),target=p.after;
 const iface=mode==='i2c'?'i2c':'plc',recovery=['recovery','recovery-no-cold','changed-nvm','uid','cancel','bad-address'].includes(mode);
 const st={uid:{hex:uid},port,sessionIndex:session,chip:true,readerAlive:true,iface,adapterKind:'bridge',plcAddressVerified:true,plcAddress:mode==='bad-address'?0x7c:0x6c,psscRamRecovery:recovery,bridgeEffectiveBaud:125000,nvmBackup:target.slice(),nvmDone:false,postBootProof:{stale:true}};
 if(mode==='changed-nvm'){st.nvmBackup[30]=1;st.nvmBackup[63]=CAL.crc16(st.nvmBackup)}
 const boot={4:target[16],6:iface==='plc'?target[17]|4:target[17],8:target[18],10:target[19],12:target[20]};
 if(recovery)boot[8]^=0x4000; // RAM differs, persistent target remains authoritative
 const old={uid,state:'written',original:words,target,postBoot:{i2c:{uid},plc:{uid}}},store=new Map(),events=[];
 const localStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)},lsGet=k=>localStorage.getItem(k);
 const window={ELMOS_I2C_OUTPUT_NVM:SDA,confirm:()=>mode!=='cancel'};
 let scans=0,downloaded=null;
 const nvmScan=async options=>{if(!options.expertRead||!options.skipDisplayProfile||!options.aodoSdaReadOnly)throw Error('read-only options missing');scans++;return true};
 const hasCurrentNvmBackup=()=>true,hasUnresolvedNvmJournal=()=>false,psscRecoveryProven=()=>false,bridgeColdStartVerified=()=>mode!=='recovery-no-cold'&&mode!=='unverified';
 let liveStarts=0;st.sdaMaintenancePause={port,session,uid,priorPause:false,verified:true};st.manualLivePause=true;
 const stopLive=()=>{},startLive=()=>{liveStarts++},renderStatus=()=>{},debugAppend=(kind,data)=>events.push(data);
 const readCalibrationUid=async()=>mode==='uid'?'another':uid,bootSnapshot=async()=>({...boot}),readReg=async()=>12345,download=(name,payload)=>{downloaded=JSON.parse(payload)};
 ${runtime}
 saveAodoSdaTrial(old);
 let message,error;try{message=await aodoSdaPostBootCheck()}catch(e){error=e.message}
 return {message,error,record:aodoSdaTrialRecord(),postBootProof:st.postBootProof,scans,downloaded,events,liveStarts,manualPause:st.manualLivePause};
 })()`);
 test(file+' SDA recovery is read-only and never qualifies normal One-Wire start',async()=>{
  for(const mode of ['recovery','recovery-no-cold']){const r=await run(CAL,SDA,fixture,mode);assert.equal(r.error,undefined,r.error);assert.match(r.message,/Normaler One-Wire-Start NICHT/);assert.equal(r.record.postBoot.plc,null);assert.equal(r.postBootProof,null);assert.equal(r.record.postBoot.plcRecovery.method,'ram-assisted');assert.equal(r.record.postBoot.plcRecovery.nvmWrites,0);assert.equal(r.record.postBoot.plcRecovery.baud,125000);assert.ok(r.record.postBoot.plcRecovery.ramDifferences.length);assert.equal(r.record.postBoot.plcRecovery.programmerColdStartVerified,mode==='recovery');assert.equal(r.scans,1);assert.equal(r.events[0].nvmWrites,0);assert.ok(r.downloaded);assert.equal(r.liveStarts,0);assert.equal(r.manualPause,true);}
  for(const mode of ['changed-nvm','uid','bad-address','unverified']){const r=await run(CAL,SDA,fixture,mode);assert.ok(r.error,mode);assert.equal(r.downloaded,null);assert.equal(r.events.length,0);}
  const cancel=await run(CAL,SDA,fixture,'cancel');assert.equal(cancel.scans,0);assert.equal(cancel.downloaded,null);
 });
 test(file+' SDA direct cold-start proof stays independent of recovery',async()=>{
  const direct=await run(CAL,SDA,fixture,'plc');assert.equal(direct.error,undefined,direct.error);assert.equal(direct.record.postBoot.plc.method,'direct-or-cookie');assert.ok(direct.postBootProof);assert.equal(direct.liveStarts,1);assert.equal(direct.manualPause,false);
  const i2c=await run(CAL,SDA,fixture,'i2c');assert.equal(i2c.error,undefined,i2c.error);assert.equal(i2c.record.postBoot.i2c.method,'i2c');assert.ok(i2c.postBootProof);assert.equal(i2c.liveStarts,1);assert.equal(i2c.manualPause,false);
 });
}

test('DSP proposal uses inferred value, configured target or 30000; never confirms unknown calibration',()=>{
 const source=fs.readFileSync(path.join(__dirname,'..','expert.js'),'utf8');
 const a=source.indexOf('function proposedOutputReference('),b=source.indexOf('function renderOutputReference(',a);
 const c=source.indexOf('function outputPopupChoice('),d=source.indexOf('function outputPopupKey(',c);
 const code=source.slice(a,b)+source.slice(c,d);
 const check=new Function('inferred','configured','confirmed',`
  const $=id=>({value:id==='calDspLimit'?configured:'1'}),inferredOutputReference=()=>inferred,currentLimit=()=>confirmed,outputProposalBusy=()=>false,currentAnalogProposal=()=>null,st={calStaged:false};
  ${code}
  return {proposal:proposedOutputReference(),popup:outputPopupChoice(),current:currentLimit()};
 `);
 for(const [inferred,configured,expected,source] of [[null,'30000',30000,'default'],[null,'24000',24000,'default'],[null,'',30000,'default'],[28000,'30000',28000,'inferred']]){
  const r=check(inferred,configured,undefined);assert.deepEqual(r.proposal,{limit:expected,source});assert.deepEqual(r.popup,{kind:'reference',limit:expected,source});assert.equal(r.current,undefined);
 }
 assert.equal(check(null,'30000',29000).popup,null);
});

test('SDA return rejects a different UID, changed persistent image, forged route and wrong analog scaling',()=>{
 const {uid,words}=fixture(),before=SDA.target(CAL,words).after,record={uid,state:'written',crcVerified:true,original:words,target:before};
 const fit=CAL.analogScaling(.5,4.5,5,30000),config={limit:30000,settings:{mode:'1',scaleEnabled:true,gain:fit.gain,offset:fit.offset,clipping:{mode:'keep'}},analogTarget:{s0:.5,s1:4.5,vdd:5}};
 const ok=SDA.returnTarget(CAL,before,record,uid,config);
 assert.equal(CAL.oneWireStartupStatus(ok.after).ok,true);
 assert.throws(()=>CAL.prepareOutputConfig(before,config.settings,config.limit,{interfaceMode:'plc'})); // standard guard still refuses mode 7
 const changed=before.slice();changed[30]=123;changed[63]=CAL.crc16(changed);
 for(const [b,r,u,c] of [[before,null,uid,config],[before,record,'002000000000',config],[changed,record,uid,config],[before,{...record,crcVerified:false},uid,config],[before,record,uid,{...config,settings:{...config.settings,timedOneWire:true}}],[before,record,uid,{...config,settings:{...config.settings,gain:.5}}]])assert.throws(()=>SDA.returnTarget(CAL,b,r,u,c));
});

test('percent display uses recorded analog DSP target over SDA and after return, never mismatched UID, NVM or RAM',()=>{
 const Recon=require('../nvm-reconstruction.js');
 const {uid,words}=fixture(),before=SDA.target(CAL,words).after,record={uid,state:'written',crcVerified:true,original:words,target:before};
 // Use a non-zero analog gain and known, matching original configuration.
 const analog=words.slice(),fit=CAL.analogScaling(.5,4.5,5,30000);
 analog[57]=0;analog[58]=Math.round(fit.gain*4096);analog[16]|=64;analog[63]=CAL.crc16(analog);
 const current=SDA.target(CAL,analog).after,forward={...record,original:analog,target:current};
 const config={limit:30000,settings:{mode:'1',scaleEnabled:true,gain:fit.gain,offset:fit.offset,clipping:{mode:'keep'}},analogTarget:{s0:.5,s1:4.5,vdd:5}};
 const ram=Object.fromEntries(current.slice(31,55).map((v,i)=>[0x6c+2*i,v]));ram[4]=current[16];
 assert.deepEqual(SDA.displayTarget(CAL,Recon,forward,uid,current,ram),{limit:30000,kind:'output-target'});
 assert.deepEqual(SDA.displayTarget(CAL,Recon,forward,uid,current,{4:ram[4],108:ram[108]}),{limit:30000,kind:'output-target'}); // lightweight connect, no claim of a confirmed pressure calibration
 const target=SDA.returnTarget(CAL,current,forward,uid,config).after;
 const returned={uid,state:'written',crcVerified:true,operation:'aodo-sda-return',original:current,target,forwardTrial:forward,returnConfig:config};
 assert.deepEqual(SDA.displayTarget(CAL,Recon,returned,uid,target,ram),{limit:30000,kind:'output-target'}); // RAM can still have SDA pin routing
 assert.equal(SDA.displayTarget(CAL,Recon,returned,'002000000000',target,ram),null);
 assert.equal(SDA.displayTarget(CAL,Recon,returned,uid,current,ram),null);
 assert.equal(SDA.displayTarget(CAL,Recon,returned,uid,target,{...ram,108:ram[108]^1}),null);
 assert.equal(SDA.displayTarget(CAL,Recon,returned,uid,target,{...ram,4:ram[4]^0x4000}),null);
});

test('DSP range conversion keeps normalisation and temperature words, reverses exactly without drift',()=>{
 const {uid,words}=fixture();
 words[16]=0x0242;words[34]=0x1000;words[35]=0xff9c;words[36]=0x0020;words[39]=0x7000;words[40]=0xff09;words[51]=0x1234;words[52]=0x5678;
 words[57]=0;words[58]=Math.floor(26214/30000*4096);words[63]=CAL.crc16(words);
 const conversion={from:30000,to:26214};
 const p=SDA.target(CAL,words,conversion);
 const signed=w=>w&0x8000?w-65536:w;
 for(let i=35;i<=50;i++)assert.equal(signed(p.after[i]),Math.round(signed(words[i])*26214/30000));
 for(const i of [31,32,33,34,51,52,53,54])assert.equal(p.after[i],words[i]);
 assert.equal(p.after[63],CAL.crc16(p.after));
 const record={uid,state:'written',crcVerified:true,original:words,target:p.after,conversion};
 const fit=CAL.analogScaling(.5,4.5,5,30000);
 const config={settings:{mode:'1',scaleEnabled:true,timedOneWire:false,gain:fit.gain,offset:fit.offset,clipping:{mode:'keep'}},limit:30000,analogTarget:{s0:.5,s1:4.5,vdd:5}};
 const back=SDA.returnTarget(CAL,p.after,record,uid,config);
 assert.deepEqual(back.after.slice(31,55),words.slice(31,55));
 const again=SDA.target(CAL,back.after,conversion);
 assert.deepEqual(again.after.slice(31,55),p.after.slice(31,55));
 const bad=words.slice();bad[39]=32767;
 assert.throws(()=>SDA.rescalePressure(bad,bad.slice(),26214,32000),/Q0.15/);
 assert.throws(()=>SDA.target(CAL,words,{from:30000,to:32000}),/26/);
 const ram={4:p.after[16]};for(let i=31;i<=54;i++)ram[0x6c+2*(i-31)]=p.after[i];
 assert.equal(SDA.displayTarget(CAL,require('../nvm-reconstruction.js'),record,uid,p.after,ram).limit,26214);
});

test('Fast reconnect legacy SDA receipt preserves ±30000 without fresh NVM, including temporary PLC transport',()=>{
 const Recon=require('../nvm-reconstruction.js');
 const {uid,words}=fixture();
 words[16]=0x13d6;words[22]=0x0880;words[34]=0x1000;words[39]=0x7000;
 words[58]=3579;words[63]=CAL.crc16(words);
 const target=SDA.target(CAL,words).after;
 const record={uid,state:'written',crcVerified:true,original:words,target};
 const ram={4:target[16],6:target[17]|4,12:target[20],16:target[22],160:target[57],162:target[58]};
 assert.deepEqual(SDA.displayPreview(CAL,Recon,record,uid,ram),{limit:30000,kind:'output-preview'});
 for(const changed of [{...ram,4:ram[4]^0x200},{...ram,162:3580},{...ram,6:0x6c04},{...ram,0x7c:0}])
  assert.equal(SDA.displayPreview(CAL,Recon,record,uid,changed),null);
 assert.equal(SDA.displayPreview(CAL,Recon,record,'002000000000',ram),null);
 const convertible=words.slice();convertible[16]&=~0x100;convertible[63]=CAL.crc16(convertible);
 const converted=SDA.target(CAL,convertible,{from:30000,to:26214}).after;
 assert.deepEqual(SDA.displayPreview(CAL,Recon,{...record,original:convertible,target:converted,conversion:{from:30000,to:26214}},uid,{...ram,4:converted[16]}),{limit:26214,kind:'output-preview'});
 for(const file of ['app.js','beta-runtime/app.js']){
  const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  const block=source.slice(source.indexOf(' function effectiveMeasurementReference('),source.indexOf(' function dspDisplayReading('));
  const percent=source.slice(source.indexOf(' function digitalPercent('),source.indexOf(' function chooseDisplayReference('));
  const measure=new Function('CAL','ELMOS_NVM_RECON','SDA','record','ram','uid','iface','words',`
   const window={ELMOS_I2C_OUTPUT_NVM:SDA},st={chip:true,port:{},uid:{hex:uid},sessionIndex:1,iface,regs:ram,nvmBackup:words},displayReferenceDiagnostic=null;
   const getActiveDSPRange=()=>null,activeStandardReference=()=>null,ramAodoDisplayReference=()=>null,hasCurrentNvmBackup=()=>!!words,autoStandardEnabled=()=>true,lsGet=()=>null,aodoSdaReturnReceipt=()=>null,aodoSdaTrialRecord=()=>record;
   ${block}${percent}
   const reference=effectiveMeasurementReference();return {reference,value:measurementValue(28365,reference)};`);
  for(const iface of ['plc','i2c']){
   const result=measure(CAL,Recon,SDA,record,ram,uid,iface,null);
   assert.equal(result.reference.source,'output-preview');assert.ok(Math.abs(result.value.sensorPercent-97.275)<1e-10);
   const verified=measure(CAL,Recon,SDA,record,ram,uid,iface,target);
   assert.equal(verified.reference.source,'output-target');assert.equal(verified.value.sensorPercent,result.value.sensorPercent);
   const conflict=measure(CAL,Recon,SDA,record,{...ram,162:3580},uid,iface,null);
   assert.equal(conflict.value.sensorPercent,null);
  }
 }
});

for(const file of ['app.js','beta-runtime/app.js']){
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const release=source.slice(source.indexOf('function releaseSdaMaintenancePause('),source.indexOf('async function aodoSdaTrialOperation('));
 const boot=source.slice(source.indexOf('async function postBootCheckOperation('),source.indexOf('function syncPointNames()',source.indexOf('async function postBootCheckOperation(')));
 const run=new Function('mode',`return(async()=>{
 const port={},session=1,uid='0020018985AC',words=Array(64).fill(0),expected={id:uid,words,aodoSdaReturn:true};
 const st={port,sessionIndex:session,uid:{hex:uid},chip:true,readerAlive:true,iface:'plc',nvmBackup:words.slice(),nvmDone:true,manualLivePause:true,sdaMaintenancePause:{port,session,uid,priorPause:mode==='manual',verified:true}};
 let liveStarts=0;
 const window={},demoEnabled=false,R_BRIDGE=0,R_AFE=1,CAL={SVDD_INDEX:27,oneWireBootRegisterMatches:()=>true};
 const $=()=>({checked:true}),show=()=>{},ca=()=>{},logging=()=>{},renderStatus=()=>{},stopLive=()=>{},startLive=()=>{liveStarts++},completeSeriesId=()=>{};
 const lsGet=()=>JSON.stringify(expected),expert={identify:async()=>{}},nvmPendingWrite=()=>false,hasUnresolvedNvmJournal=()=>false,bridgeColdStartVerified=()=>true,psscRecoveryProven=()=>true,aodoSdaRecoveryActive=()=>mode==='recovery',nvmSessionBetaSupported=()=>false;
 const nvmScan=async()=>{if(mode==='mismatch')st.nvmBackup[25]=1;return true},bootSnapshot=async()=>({4:0,6:0,8:0,10:0,12:0,16:0}),readReg=async()=>0,bridgeSupplyCode=x=>x,readADC=async()=>{},h=x=>String(x);
 ${release}
 ${boot}
 const result=await postBootCheckOperation(false);
 return {result,liveStarts,manualPause:st.manualLivePause,proof:st.postBootProof};
 })()`);
 test(file+' ordinary cold-start check after SDA return resumes polling only on success',async()=>{
  const ok=await run('success');assert.equal(ok.result,true);assert.equal(ok.liveStarts,1);assert.equal(ok.manualPause,false);assert.ok(ok.proof);
  const manual=await run('manual');assert.equal(manual.result,true);assert.equal(manual.liveStarts,0);assert.equal(manual.manualPause,true);
  for(const mode of ['mismatch','recovery']){const fail=await run(mode);assert.notEqual(fail.result,true);assert.equal(fail.liveStarts,0);assert.equal(fail.manualPause,true);assert.equal(fail.proof,null);}
 });
}
