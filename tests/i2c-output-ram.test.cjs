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
 const demoEnabled=false,programmerBusy=false,autoReconnectBusy=false,usbConnectBusy=false,postConnectProfileBusy=false,recoveryNeedsRefresh=false,autoRunLease=null;let autoReconnectSuppressed=false;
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
 const document={createElement:elem,createTextNode:t=>t};
 const $=id=>nodes[id]||null,port={transport:'usb'},uid='0020018985AC',session=1;
 const st={uid:{hex:uid},port,sessionIndex:session,chip:true,iface:'plc',mode:'usb',adapterKind:'bridge',bridgeI2c:true,bridgeGenericRam:true,nvmBackup:Array(64).fill(0),nvmBackupVerified:true};
 st.nvmBackup[19]=0x0800;st.nvmBackupProof={uid,port,session,words:st.nvmBackup};
 const outputReadback={uid,port,session,pads2:0,spi:0},window={confirm:()=>false,ELMOS_ARCHIVE:{active:true,current:{chipUID:uid,type:'output'}}};
 let aodoSdaPreviewSession=null,aodoSdaTestBusy=false,modeChoiceEdited=false,manualScaling=false,outputEdited=false,writes=0,invalidations=0;
 const valid=()=>true,existingOutputMode=()=>'1',readNvm=async()=>{},show=()=>{},aodoSdaRamTest=async()=>{writes++};
 const invalidateOutputPlan=()=>{invalidations++;if(select.value.includes('-test'))throw Error('Transient alias reached downstream guard')};
 function renderOutputMode(){renderAodoSdaPreview()}
 ${funcs}
 ${listener}
 renderOutputMode();
 function choose(value){select.value=value;select.events.change();return snapshot()}
 function snapshot(){return {mode:select.value,checked:nodes.aodoSdaPreviewCheck.checked,hostHidden:nodes.aodoSdaTestHost.hidden,runDisabled:nodes.aodoSdaRamTest.disabled,runText:nodes.aodoSdaRamTest.textContent,label:options.i2c.textContent,aodoHidden:options['i2c-aodo-test'].hidden,standardHidden:options['i2c-standard-test'].hidden,writes,invalidations}}
 return {choose,snapshot,renderOutputMode,st};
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
 const analog=ui.choose('1');assert.equal(analog.hostHidden,true);assert.equal(analog.checked,false);
});
