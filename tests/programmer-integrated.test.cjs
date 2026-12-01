'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('programmer is a settings action, not a new window',()=>{
 const html=read('index.html');
 assert.match(html,/<button[^>]+id="programmerOpen"/);
 assert.match(html,/programmer-integrated\.js\?v=2/);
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

const vm=require('node:vm');
function harness({busy=false,closeOk=true,missing=false,wrongVersion=false,flashFails=false}={}){
 const src=read('app.js'),start=src.indexOf(' function programmerEligibility(board)'),end=src.indexOf(' function recoveryEligibility(){',start);
 assert.ok(start>=0&&end>start);
 const events=[],port={readable:{},writable:{}};
 const st={port,adapterKind:'bridge',bridgeBoard:'ESP32-C3 SuperMini',chip:true,readerAlive:true,cmdQueue:Promise.resolve(),manualLivePause:false};
 const context={window:{},st,demoEnabled:false,uiReady:true,programmerBusy:false,programmerProgressReporter:null,recoveryNeedsRefresh:false,
 webSerialAvailable:()=>true,recoveryBlocked:()=>false,recoveryBusy:()=>busy,shouldConfirmPageLeave:()=>false,
 cancelAutoReconnect:()=>events.push('cancelAuto'),clearTimeout:()=>{},postConnectProfileTimer:null,
 stopLive:()=>events.push('stop'),startLive:()=>events.push('live'),renderStatus:()=>{},logging:()=>{},
 disconnect:async()=>{events.push('disconnect');if(!closeOk)return false;st.port=null;port.readable=port.writable=null;st.chip=false;return true;},
 navigator:{serial:{getPorts:async()=>missing?[]:[port]}},sleep:async()=>{},$:()=>({}),
 connect:async p=>{assert.equal(p,port);events.push('connect');st.port=p;st.readerAlive=true;st.chip=true;port.readable=port.writable={};},
 exchange:async cmd=>{assert.equal(cmd,'.VERSION');events.push('version');return wrongVersion?'# ESP32-C3 v0.17':'# ESP32-C3 v0.20';},
 autoReconnectSuppressed:false};
 vm.runInNewContext(src.slice(start,end),context);
 const run=()=>context.window.ELMOS_PROGRAMMER.run({board:'esp',port,version:'0.20',report:()=>{},install:async p=>{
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
