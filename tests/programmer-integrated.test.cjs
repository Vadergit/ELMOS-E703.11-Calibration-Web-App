'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('programmer is a settings action, not a new window',()=>{
 const html=read('index.html');
 assert.match(html,/<button[^>]+id="programmerOpen"/);
 assert.match(html,/programmer-integrated\.js\?v=[0-9]+[\w.-]*(?:&amp;|")/);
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
 assert.match(app,/return !hasUnresolvedNvmJournal\(\)&&!stabilityReconnectHold[^;]*&&!programmerBusy&&!recoveryBlocked\(\)/);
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

const vm=require('node:vm');
function harness({busy=false,closeOk=true,missing=false,wrongVersion=false,flashFails=false,fresh=false,wrongUsb=false,selectedBoard='esp',noReply=false,versionTimeout=false}={}){
 const src=read('app.js'),start=src.indexOf(' function programmerUsbFamily(port)'),end=src.indexOf(' function recoveryEligibility(){',start);
 assert.ok(start>=0&&end>start);
 const events=[],port={readable:{},writable:{},getInfo:()=>wrongUsb?{usbVendorId:0x0403,usbProductId:0x6001}:{usbVendorId:0x303a,usbProductId:0x1001}};
 const st={port,adapterKind:'bridge',bridgeBoard:fresh?null:'ESP32-C3 SuperMini',chip:!fresh,adapterNoReply:fresh,readerAlive:true,cmdQueue:Promise.resolve(),manualLivePause:false};
 const context={window:{},st,demoEnabled:false,uiReady:true,programmerBusy:false,programmerProgressReporter:null,recoveryNeedsRefresh:false,
 webSerialAvailable:()=>true,recoveryBlocked:()=>false,recoveryBusy:()=>busy,shouldConfirmPageLeave:()=>false,
 cancelAutoReconnect:()=>events.push('cancelAuto'),clearTimeout:()=>{},postConnectProfileTimer:null,
 stopLive:()=>events.push('stop'),startLive:()=>events.push('live'),renderStatus:()=>{},logging:()=>{},
 disconnect:async()=>{events.push('disconnect');if(!closeOk)return false;st.port=null;port.readable=port.writable=null;st.chip=false;return true;},
 navigator:{serial:{getPorts:async()=>missing?[]:[port]}},sleep:async()=>{},$:()=>({}),
 connect:async p=>{assert.equal(p,port);events.push('connect');st.port=p;st.readerAlive=true;st.chip=true;st.adapterNoReply=noReply;st.bridgeBoard=noReply?null:'ESP32-C3 SuperMini';port.readable=port.writable={};},
 exchange:async cmd=>{assert.equal(cmd,'.VERSION');events.push('version');if(versionTimeout)throw Error('Timeout');return wrongVersion?'# ESP32-C3 v0.17':'# ESP32-C3 v0.20';},
 autoReconnectSuppressed:false};
 vm.runInNewContext(src.slice(start,end),context);
 const run=()=>context.window.ELMOS_PROGRAMMER.run({board:selectedBoard,port,version:'0.20',report:()=>{},install:async p=>{
  assert.equal(p,port);assert.equal(st.port,null);assert.equal(context.programmerBusy,true);events.push('flash');if(flashFails)throw Error('flash error');
 }});
 return {events,context,st,run};
}
test('simulated successful update releases, flashes, reconnects exact port and verifies version in order',async()=>{
 const h=harness();const result=await h.run();
 assert.equal(result.connected,true);assert.equal(result.version,'0.20');
 assert.deepEqual(h.events,['cancelAuto','stop','disconnect','flash','connect','version','live']);
 assert.equal(h.context.programmerBusy,false);
});
test('pending operation or failed port release never starts a flash',async()=>{
 for(const options of [{busy:true},{closeOk:false}]){
  const h=harness(options);await assert.rejects(h.run());
  assert.ok(!h.events.includes('flash'));assert.equal(h.context.programmerBusy,false);
 }
});
test('missing original port does not reconnect to another device or claim verified version',async()=>{
 const h=harness({missing:true});const result=await h.run();
 assert.equal(result.connected,false);assert.ok(!h.events.includes('connect'));
 assert.equal(h.context.autoReconnectSuppressed,true);
});
test('flash failure or mismatched version releases the busy state and does not report success',async()=>{
 for(const options of [{wrongVersion:true},{flashFails:true}]){
  const h=harness(options);await assert.rejects(h.run());
  assert.equal(h.context.programmerBusy,false);
 }
});

test('programmer redirects connection progress to one surface without opening a global modal',()=>{
 const app=read('app.js');
 const a=app.indexOf(' function renderOperationProgress(){'),b=app.indexOf(' async function withProgress(',a);
 const events=[],panel={hidden:false},dialog={open:true,close(){events.push('close');this.open=false;},showModal(){events.push('open');this.open=true;}};
 const dock={append(){events.push('dock');}};
 const context={runningOperations:[{label:'USB',blocking:true}],programmerViewOpen:true,programmerProgressReporter:(label,meta)=>events.push([label,meta.phase]),$:(id)=>({operationProgress:panel,operationProgressDialog:dialog,operationProgressDock:dock,operationProgressBar:{}}[id])};
 vm.runInNewContext(app.slice(a,b)+';renderOperationProgress();const op=beginOperation("USB reconnect",true);op.update("Handshake");op.finish();',context);
 assert.equal(panel.hidden,true);
 assert.equal(dialog.open,false);
 assert.deepEqual(events,['close','dock',['USB reconnect',4],['Handshake',4]]);
});
test('programmer has one persistent step panel, thicker progress and opaque stable backdrop',()=>{
 const js=read('programmer-integrated.js');
 assert.match(js,/#programmerDialog::backdrop\{background:color-mix\(in srgb,Canvas 82%,#6e8194\)/);
 assert.match(js,/height:16px/);
 assert.match(js,/id="programmerBar"/);
 assert.match(js,/Schritt '\+phase\+'\/5/);
 assert.match(js,/percent:total>0/);
 assert.doesNotMatch(js,/programmerProgress'\)\.hidden/);
});

test('integrated programmer shows original numbered pinout for selected board without expanding details',()=>{
 const js=read('programmer-integrated.js'),original=read('firmware-update.html');
 assert.doesNotMatch(js,/v0\.(20|17)[^<]*\(Labor\)/);
 assert.match(js,/Firmware noch nicht vollständig hardwarevalidiert/);
 for(const [name,id,asset] of [['esp32','Esp','esp32-c3-supermini'],['pro-micro','Pro','pro-micro']]){
  const start=original.indexOf('<section class="board" aria-labelledby="'+name+'">');
  const end=original.indexOf('</section>',start);
  const board=original.slice(start,end);
  const figure=board.match(/<figure>[\s\S]*?<\/figure>/)[0];
  const table=board.match(/<table[\s\S]*?<\/table>/)[0];
  assert.ok(js.includes(figure),'Original labelled board photo preserved');
  assert.ok(js.includes(table),'Original complete pin mapping preserved');
  assert.ok(fs.existsSync(path.join(__dirname,'..','assets','boards',asset+'.png')));
  assert.match(js,new RegExp('id="programmerPinout'+id+'"'));
 }
 assert.match(js,/\$\('programmerPinoutEsp'\)\.hidden=board\.value!=='esp'/);
 assert.match(js,/\$\('programmerPinoutPro'\)\.hidden=board\.value!=='pro'/);
 assert.match(js,/<aside class="programmer-pinouts"/);
 assert.doesNotMatch(js,/<details><summary>Anschlusspläne/);
});

test('new ESP32 without ELMOS firmware can flash the already-open USB port',async()=>{
 const h=harness({fresh:true});
 assert.equal(h.context.window.ELMOS_PROGRAMMER.info().awaitingFirmware,true);
 assert.equal(h.context.window.ELMOS_PROGRAMMER.eligibility('esp'),'');
 assert.equal((await h.run()).connected,true);
 assert.ok(h.events.includes('flash'));
});
test('unconfirmed incompatible port or wrong board selection cannot flash',async()=>{
 for(const options of [{fresh:true,wrongUsb:true},{fresh:true,selectedBoard:'pro'}]){
  const h=harness(options);await assert.rejects(h.run(),/passt nicht/);
  assert.ok(!h.events.includes('flash'));
 }
});
test('unprogrammed known USB board is excluded from background sensor retries',()=>{
 const app=read('app.js');
 assert.match(app,/!programmerViewOpen&&!programmerAwaitingFirmware\(\)/);
 assert.match(app,/n===3\|\|programmerBusy\|\|\(!retryableBridgeHandshake&&\(autoReconnectSuppressed\|\|programmerAwaitingFirmware\(\)\)\)\)break/);
 assert.match(app,/const retryableBridgeHandshake=!st\.programmerConfirmed&&st\.adapterKind==='bridge'&&port\.transport!=='ble'&&programmerUsbFamily\(port\)!=='esp'/);
 assert.match(app,/if\(programmerAwaitingFirmware\(\)\)\{\s*cancelAutoReconnect/);
 assert.match(app,/vid===0x303a&&pid===0x1001/);
 assert.match(app,/\[0x9203,0x9204,0x9205,0x9206\]/);
});
test('visible patch version and installer cache key advanced',()=>{
 const html=read('index.html');
 const version=html.match(/data-app-version="(0\.7\.\d+)"/)?.[1];
 assert.ok(version);
 assert.ok(Number(version.split('.')[2])>=349);
 assert.ok(html.includes('E703.11 · PSSC · v'+version));
 const installer=html.match(/<script\b[^>]*src="(programmer-integrated\.js\?[^"]+)"/);
 assert.ok(installer);
 const params=new URLSearchParams(installer[1].split('?')[1].replaceAll('&amp;','&'));
 assert.ok(params.get('v'));assert.equal(params.get('release'),version);
});

test('completed flash with missing USB port explicitly instructs physical USB power cycle, not another flash',()=>{
 const js=read('programmer-integrated.js');
 assert.match(js,/USB-Kabel ab- und wieder anstecken/);
 assert.match(js,/Firmware geschrieben\. USB-Kabel am Programmer abziehen, kurz warten und wieder einstecken/);
 assert.match(js,/Kein erneutes Flashen nötig\. Die Firmware-Versionsprüfung steht noch aus/);
});

test('after flash a failed adapter handshake is attempted only once',async()=>{
 const h=harness({noReply:true});
 const result=await h.run();
 assert.equal(result.connected,false);
 assert.equal(h.events.filter(e=>e==='connect').length,1);
 assert.equal(h.events.filter(e=>e==='flash').length,1);
 assert.equal(h.st.port,null);
});
test('version query timeout after flash returns the manual USB restart state',async()=>{
 const h=harness({versionTimeout:true});
 assert.equal((await h.run()).connected,false);
 assert.equal(h.events.filter(e=>e==='connect').length,1);
 assert.equal(h.st.port,null);
});
test('mandatory USB restart modal is shown after failed reconnect, not during flash',()=>{
 const js=read('programmer-integrated.js'),app=read('app.js');
 assert.match(app,/for\(let i=0;i<6;i\+\+\)/);
 assert.match(js,/restartDialog\.id='programmerRestartDialog'/);
 assert.match(js,/restartDialog\.addEventListener\('cancel',e=>e\.preventDefault\(\)\)/);
 assert.match(js,/if\(needsUsbRestart\)showRestartPrompt\(\)/);
 assert.match(js,/USB wieder eingesteckt – weiter/);
 assert.match(js,/if\(dialog\.open\)dialog\.close\(\)/);
});


test('ESP32 v0.28 and v0.24 remain available for rollback',()=>{
 const js=read('programmer-integrated.js');
 assert.match(js,/'0\.24':'v0\.24-combined'/);
 assert.match(js,/<option value="0\.28" selected>v0\.28 · Rückfallversion<\/option>/);
 assert.match(js,/<option value="0\.24">v0\.24 · Rückfallversion<\/option>/);
 const dir='firmware/releases/esp32-c3/v0.24-combined/';
 const fw=read('firmware/esp32c3_combined_v024/esp32c3_combined_v024.ino');
 assert.match(fw,/{100000,100,400,100,true}/);
 assert.match(fw,/bridge v0\.24"/);
 assert.doesNotMatch(js,/v0\.24-combined-test/);
 assert.match(read('firmware-update.html'),/v0\.24-combined\/manifest\.json/);
 // The initial build commit must not fall back to any previous v0.24 binary.
 if(!fs.existsSync(path.join(__dirname,'..',dir,'manifest.json'))){assert.notEqual(process.env.REQUIRE_V024_RELEASE,'1','compiled release is required during publication');return;}
 const manifest=JSON.parse(read(dir+'manifest.json'));
 assert.equal(manifest.version,'0.24');
 assert.equal(manifest.new_install_prompt_erase,false);
 const build=manifest.builds.find(b=>b.chipFamily==='ESP32-C3');
 assert.deepEqual(build.parts.map(p=>p.offset),[0,32768,57344,65536]);
 for(const part of build.parts)assert.ok(fs.statSync(path.join(__dirname,'..',dir,part.path)).size>0);
 assert.match(read('firmware-update.html'),/ESP32 v0\.24 installieren<\/button>/);
});

test('v0.28 rollback installer has all published files and matching SHA256',()=>{const dir='firmware/releases/esp32-c3/v0.28-combined/',html=read('firmware-update.html'),manifest=JSON.parse(read(dir+'manifest.json'));assert.match(html,/v0\.28 · Rückfallversion/);assert.equal(manifest.version,'0.28');assert.equal(manifest.new_install_prompt_erase,false);const parts=manifest.builds.find(b=>b.chipFamily==='ESP32-C3').parts;assert.deepEqual(parts.map(p=>p.offset),[0,32768,57344,65536]);const hashes=Object.fromEntries(read(dir+'SHA256SUMS.txt').trim().split(/\r?\n/).map(l=>l.trim().split(/\s+/).reverse()));for(const file of [...parts.map(p=>p.path),'manifest.json']){const data=fs.readFileSync(path.join(__dirname,'..',dir,file));assert.ok(data.length);assert.equal(require('node:crypto').createHash('sha256').update(data).digest('hex'),hashes[file]);if(file.endsWith('.bin'))assert.ok(html.includes('download href="'+dir+file+'"'));}});

test('SSC Recovery dialog pauses Auto-Connect before acquiring the serial lease',()=>{
 const app=read('app.js'),start=app.indexOf(' function mayAutoReconnect(){'),end=app.indexOf(' function autoReconnectBlocked(){',start);
 const evaluate=new Function('open','enabled','leased','busy','journal','manual','stopped',`
 const $=id=>({open:id==='sscRecoveryDialog'&&open});const st={port:{},programmerConfirmed:true};
 const manualSensorReinitPending=!!manual,stabilityReconnectHold=false,programmerBusy=busy,programmerViewOpen=false,recoveryNeedsRefresh=false,uiReady=true,autoReconnectEnabled=enabled,autoReconnectSuppressed=false,demoEnabled=false;
 const sensorSearchStopped=()=>!!stopped,plcNoEdgeHoldActive=()=>false,hasUnresolvedNvmJournal=()=>!!journal,recoveryBlocked=()=>leased,programmerAwaitingFirmware=()=>false,webSerialAvailable=()=>true,preferredTransport=()=> 'usb';
 ${app.slice(start,end)};return mayAutoReconnect();`);
 assert.equal(evaluate(false,true,false,false),true);
 assert.equal(evaluate(true,true,false,false),false);
 assert.equal(evaluate(false,false,false,false),false);
 assert.equal(evaluate(false,true,true,false),false);
 assert.equal(evaluate(false,true,false,true),false);
 assert.equal(evaluate(false,true,false,false,true),false);
 assert.equal(evaluate(false,true,false,false,false,true),false);
 assert.equal(evaluate(false,true,false,false,false,false,true),false);
 const dialog=app.slice(app.indexOf(' function openSscRecovery(){'),app.indexOf(' window.ELMOS_SSC_RECOVERY='));
 assert.match(dialog,/showModal\(\);[\s\S]*cancelAutoReconnect\(\);renderStatus\(\)/);
 assert.match(dialog,/dialog\.close\(\);[\s\S]*scheduleAutoReconnect\(\)/);
 assert.match(app,/if\(autoReconnectBusy\)return deny\('auto-draining'/);
});

test('ESP32 v0.31 is selectable in both installers with a complete checked release',()=>{
 const folder='firmware/releases/esp32-c3/v0.31-combined/';
 const js=read('programmer-integrated.js');
 const standalone=read('firmware-update.html');
 const manifest=JSON.parse(read(folder+'manifest.json'));
 assert.match(read('index.html'),/programmer-integrated\.js\?[^\"]*firmware=042/);
 assert.match(js,/'0\.31':'v0\.31-combined'/);
 assert.match(js,/espReleaseAvailable\('0\.31'\)/);
 assert.ok(standalone.includes('manifest="'+folder+'manifest.json"'));
 assert.equal(manifest.version,'0.31');
 assert.deepEqual(manifest.builds,[{chipFamily:'ESP32-C3',parts:[
  {path:'bootloader.bin',offset:0},{path:'partitions.bin',offset:32768},
  {path:'boot_app0.bin',offset:57344},{path:'application.bin',offset:65536}
 ]}]);
 const {createHash}=require('node:crypto');
 for(const name of [...manifest.builds[0].parts.map(part=>part.path),'manifest.json']){
  const bytes=fs.readFileSync(path.join(__dirname,'..',folder,name));
  assert.ok(bytes.length>0);
  assert.ok(read(folder+'SHA256SUMS.txt').includes(createHash('sha256').update(bytes).digest('hex')+'  '+name));
 }
 assert.ok(fs.readFileSync(path.join(__dirname,'..',folder,'application.bin')).includes(Buffer.from('bridge v0.31\0')));
});

test('post-calibration restart selects a requested rate and binds the R5 proof to the USB session',()=>{
 for(const name of ['app.js','beta-runtime/app.js']){
  const app=read(name);
  const access=app.slice(app.indexOf(' async function bridgeAccess('),app.indexOf(' async function noteBridgeRx('));
  const restart=app.slice(app.indexOf(' async function postBootCheckOperation('),app.indexOf(' function syncPointNames('));
  assert.match(access,/if\(power\|\|recover\)\{st\.bridgeR5Access=null/);
  assert.match(access,/PLC_R5_HANDOFF VERIFIED/);
  assert.ok(restart.indexOf("await exchange('PLC_BAUD '+")<restart.indexOf('await bridgeAccess({power:true})'));
  assert.match(restart,/r5\.port===st\.port&&r5\.session===st\.sessionIndex&&r5\.address===st\.plcAddress/);
  assert.ok(restart.indexOf('expected.words[index]!==word')<restart.indexOf('st.nvmDone=true'));
 }
});

test('ESP32 v0.42.11 is preferred only after verified package availability, with v0.42 and older fallbacks',()=>{
 const js=read('programmer-integrated.js'),html=read('firmware-update.html');
 for(const source of [js,html]){
  assert.ok(source.includes("const standard=smart2Ready?'0.42.11':stableReady?'0.42':ble41Ready?'0.41':ble36Ready?'0.36':oneWireReady?'0.31':ready?'0.29':'0.28'"));
 }
 assert.match(js,/smart2Check=espReleaseAvailable\('0\.42\.11'\)/);
 assert.match(js,/stableCheck=espReleaseAvailable\('0\.42'\)/);
 assert.match(js,/manifest\.release_channel!=='stable'/);
 assert.match(html,/manifest\.release_channel!=='stable'/);
 assert.match(js,/v0\.31 · Standard \(One-Wire-Kaltstart\)/);
 assert.match(js,/version\.value=standard/);
 assert.match(html,/v0\.31 · Aktuelle Standardversion/);
 assert.match(html,/espStandardVersion'\)\.textContent='v'\+standard/);
});


test('GPIO4 diagnostics require no additional tap wiring in either installer',()=>{
 const js=read('programmer-integrated.js'),html=read('firmware-update.html');
 for(const source of [js,html]){
  assert.doesNotMatch(source,/class="advanced-programmer-switch"/);
  assert.doesNotMatch(source,/GPIO3<\/th><td>Über 1 kΩ an GPIO4/);
  assert.match(source,/href="plc-signal-logger\.html"/);
  assert.match(source,/GPIO4/);
 }
});
