'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const app=read('app.js'),guided=read('guided.js'),css=read('guided.css'),html=read('index.html');

// The guarded beta exception already exists on the original Main baseline.
function assertRecoveryPolicy(source){
 assert.match(source,/const recoveryAllowed=!autoProbe\|\|\(nvmSessionBetaSupported\(\)&&power&&!shouldConfirmPageLeave\(st\)\);/);
 assert.match(source,/if\(!labVariant&&recoveryAllowed&&!earlyRecoveryTried&&power&&st\.bridgePsscRam&&st\.bridgeBoard==='ESP32-C3 SuperMini'&&noEdges&&last\.error\?\.includes\('PLC_NO_VALID_FRAME'\)\)/);
}
function makeGuidedConnect(overrides={}){
 const first=app.indexOf(' async function connectGuided(');
 const last=app.indexOf(' async function guidedDiagnostic(',first);
 assert.ok(first>=0&&last>first);
 const source=app.slice(first,last);
 const events=[],fields={adapterType:{value:'ssp3'},iface:{value:'plc'},connMsg:{textContent:'E703.11 antwortet nicht'}};
 const st={port:{label:'original'},chip:false,adapterKind:'ssp3',iface:'plc',uid:{hex:'AABBCCDDEEFF'},...overrides.state};
 const archive=overrides.archive||{active:false};
 const window={ELMOS_ARCHIVE:archive,ELMOS_TEST_LOGGER:{isBusy:()=>false},ELMOS_GUIDED:{onSensorReset:()=>events.push('guided-reset')}};
 const navigator={serial:{requestPort:()=>{events.push('port-picker');return Promise.resolve({label:'selected'})}}};
 const disconnect=async()=>{events.push('disconnect');st.port=null;return true};
 const connect=async port=>{events.push('connect-'+port.label);st.port=port;st.chip=true;st.uid={hex:'111122223333'}};
 const auto=async()=>{events.push('auto')};
 const names=['st','window','navigator','demoEnabled','webSerialAvailable','webSerialMessage','finishSensorArchive','disconnect','erasePoints','lsSet','renderStatus','connect','auto','$','setPreferredTransport','cancelBleRetry','bleRetryBusy','autoReconnectSuppressed','cancelAutoReconnect','reconnectSsp3OnUsb'];
 const args=[st,window,navigator,false,()=>true,()=>'',async()=>events.push('finish-archive'),disconnect,()=>events.push('erase-points'),(key,value)=>events.push('save-'+key+'='+value),()=>{},connect,auto,id=>fields[id],()=>{},()=>{},false,false,()=>{},false];
 const fn=new Function(...names,source+';return connectGuided;')(...args);
 return {fn,st,fields,events,window};
}
test('guided connection is available on any step, including sensor-swap and communication recovery',()=>{
 // Evaluate the actual UI template: several diagnostic controls now use
 // double-quoted JS strings and the same top button opens and closes the page.
 const from=guided.indexOf(' function UI(){'),to=guided.indexOf('\n }',from);
 assert.ok(from>=0&&to>from);
 const markup=new Function('steps','seriesOptionMarkup',guided.slice(from,to+3)+';return UI();')([['Aufgabe']],()=>'<div></div>');
 for(const id of ['gwConnectionToggle','gwConnectionPage','gwConnectionAdapter','gwConnectionInterface',
  'gwConnectionApply','gwConnectionChoose','gwConnectionReinit','gwConnectionDiagnose',
  'gwConnectionStartup','gwConnectionLog','gwConnectionMagic','gwConnectionMagicConfirm',
  'gwConnectionDiagnostics','gwConnectionDebug']){
  assert.equal(markup.split('id="'+id+'"').length,2,id+' must be present exactly once');
 }
 assert.match(guided,/gwConnectionToggle'\)\.addEventListener\('click',[^\n]+connectionOpen\?closeConnectionPanel\(\):openConnectionPanel\(\)/);
 assert.match(guided,/if\(connectionOpen\)\{renderConnectionStatus\(\);return;\}/);
 assert.match(guided,/if\(swapping\)/);
 assert.match(guided,/\$\('gwConnectionPage'\)\.hidden=!connectionOpen/);
 assert.match(guided,/\$\('gwSwapPage'\)\.hidden=!swapping\|\|connectionOpen/);
 // Exercise the current panel entry/exit without invoking hardware functions.
 const first=guided.indexOf(' function openConnectionPanel(){'),last=guided.indexOf(' function renderConnectionStatus(){',first);
 assert.ok(first>=0&&last>first);
 const source=guided.slice(first,last);
 const fields=new Map(),field=id=>{if(!fields.has(id))fields.set(id,{dataset:{},checked:true,open:true});return fields.get(id)};
 for(const mode of [false,true]){
  let renders=0,choices=0;
  const panel=new Function('mode','state','$','updateConnectionChoices','msg','render',
    'let connectionOpen=false;'+source+';return {openConnectionPanel,closeConnectionPanel,isOpen:()=>connectionOpen};')(
    mode,()=>({usbConnected:true,chip:false,preferredTransport:'usb',adapterAuto:false,adapter:'ssp3',iface:'plc'}),
    field,()=>choices++,()=>{},()=>renders++);
  panel.openConnectionPanel();
  assert.equal(panel.isOpen(),mode);
  assert.equal(renders,mode?1:0);
  assert.equal(choices,mode?1:0);
  if(mode){
   assert.equal(field('gwConnectionMagicConfirm').checked,false);
   assert.equal(field('gwConnectionDiagnostics').open,false);
   assert.equal(field('gwConnectionDiagnostics').dataset.fault,'true');
   assert.equal(field('gwConnectionInterface').value,'plc');
   panel.closeConnectionPanel();
   assert.equal(panel.isOpen(),false);
   assert.equal(renders,2);
  }
 }
 assert.match(css,/gw-connection-page/);
 assert.match(html,/guided\.js\?v=0\.7\.\d+/);
});
test('switching protocol on same authorised USB port closes old session and rereads a new UID',async()=>{
 const m=makeGuidedConnect();
 const result=await m.fn({adapter:'ssp3',iface:'i2c'});
 assert.equal(result.iface,'i2c');
 assert.equal(result.uid,'111122223333');
 assert.deepEqual(m.events.slice(0,3),['disconnect','erase-points','guided-reset']);
 assert.ok(m.events.includes('save-elmos8-iface=i2c'));
 assert.ok(m.events.includes('connect-original'));
 assert.equal(m.fields.iface.value,'i2c');
});
test('adapter changes require explicit port selection; chooser runs before disconnect',async()=>{
 const m=makeGuidedConnect();
 await assert.rejects(m.fn({adapter:'bridge',iface:'plc'}),/Anderen USB-Port/);
 assert.equal(m.events.length,0);
 const result=await m.fn({adapter:'bridge',iface:'i2c',choosePort:true});
 assert.equal(result.adapter,'bridge');
 assert.deepEqual(m.events.slice(0,3),['port-picker','disconnect','erase-points']);
 assert.ok(m.events.includes('connect-selected'));
});
test('unfinished archive is persisted as incomplete before changing sensor, never reused for new UID',async()=>{
 const archive={active:true,current:{chipUID:'AABBCCDDEEFF',type:'calibration'},finalise:async(status,options)=>{archive.closed={status,options};archive.active=false}};
 const m=makeGuidedConnect({archive});
 // A real interface change, not an unchanged-settings reinitialization.
 await m.fn({adapter:'ssp3',iface:'i2c'});
 assert.deepEqual(archive.closed,{status:'incomplete',options:{snapshot:null}});
});
test('busy hardware operations prevent reconnection before modifying port or sensor settings',async()=>{
 for(const flag of ['nvmWorking','writing','calTask','powerCycleRunning','diagRunning']){
  const m=makeGuidedConnect({state:{[flag]:true}});
  await assert.rejects(m.fn({adapter:'ssp3',iface:'i2c'}),/laufenden Sensor-/);
  assert.deepEqual(m.events,[]);
 }
 const m=makeGuidedConnect();
 await assert.rejects(m.fn({adapter:'bridge',iface:'spi'}),/Ungültige Kombination/);
 assert.deepEqual(m.events,[]);
});
test('connection helpers reuse read-only diagnostic and protected 1-wire start-test operations',async()=>{
 const start=app.indexOf(' async function guidedDiagnostic(');
 const end=app.indexOf('\n // Orchestrate the existing manual calculation',start);
 assert.ok(start>=0&&end>start);
 const body=app.slice(start,end);
 assert.doesNotMatch(body,/nvmWriteWord|nvmProgram\(/);
 const api=app.slice(app.indexOf(' window.ELMOS_GUIDED_API=Object.freeze('));
 for(const name of ['connectGuided','guidedDiagnostic'])
  assert.match(api,new RegExp('\\b'+name+'\\b'));
 const fields={plcStartupLogExport:{click:()=>calls.push('export')},plcStartupState:{textContent:'startup'},
  plcMagicState:{textContent:'magic'},plcMagicConfirm:{checked:false},plcPowerHelpOutput:{textContent:'help'}};
 const calls=[],st={adapterKind:'ssp3',iface:'plc',port:{},chip:false};
 let fail=false;
 const run=new Function('st','window','$','runChipDiagnostics','formatChipDiag','recoverOneWireStartup','testPlcMagicCookie','readSsp3PowerHelp',
  body+';return guidedDiagnostic;')(st,{ELMOS_ARCHIVE:{active:true,finalise:async(status,options)=>{assert.equal(status,'incomplete');assert.deepEqual(options,{snapshot:null});calls.push('archive')}}},
  id=>fields[id],async()=>{calls.push('diagnose');return 'registers'},x=>x,async()=>calls.push('startup'),
  async()=>{assert.equal(fields.plcMagicConfirm.checked,true);calls.push('magic');if(fail)throw Error('test failure')},async()=>calls.push('help'));
 assert.match(await run('export'),/bereitgestellt/);
 assert.equal(await run('diagnose'),'registers');
 assert.equal(await run('startup'),'startup');
 assert.equal(await run('ssp3help'),'help');
 assert.deepEqual(calls,['export','diagnose','startup','help']);
 calls.length=0;
 await assert.rejects(run('magic'),/ausdrücklich bestätigen/);
 for(const override of [{adapterKind:'bridge'},{iface:'i2c'},{port:null},{chip:true}]){
  const original={...st};Object.assign(st,override);
  await assert.rejects(run('magic',{magicConfirmed:true}),/nur bei nicht erkanntem Chip/);
  Object.assign(st,original);
 }
 assert.deepEqual(calls,[]);
 assert.equal(fields.plcMagicConfirm.checked,false);
 assert.equal(await run('magic',{magicConfirmed:true}),'magic');
 assert.deepEqual(calls,['archive','magic']);
 assert.equal(fields.plcMagicConfirm.checked,false);
 fail=true;
 await assert.rejects(run('magic',{magicConfirmed:true}),/test failure/);
 assert.equal(fields.plcMagicConfirm.checked,false,'Consent must be cleared even on failure');
 await assert.rejects(run('unknown'),/Unbekannte Diagnosefunktion/);
 // The original low-level hardware guards still apply: real SSP3/PLC,
 // connected port, no recognised chip, explicit consent and no busy operation.
 const low=app.slice(app.indexOf(' async function testPlcMagicCookie(){'));
 const guard=low.slice(0,low.indexOf('const port=st.port;'));
 assert.match(guard,/demoEnabled\|\|st\.adapterKind!=='ssp3'\|\|st\.iface!=='plc'\|\|!st\.port\|\|st\.closing/);
 assert.match(guard,/if\(st\.chip\)throw Error/);
 assert.match(guard,/if\(!\$\('plcMagicConfirm'\)\.checked\)throw Error/);
 for(const flag of ['magicRunning','powerCycleRunning','startupRunning','diagRunning','writing','nvmWorking','calTask','afeWriteActive'])
  assert.match(guard,new RegExp('st\\.'+flag+'\\b'));
 // Check the current UI gate and its explicit consent, not the obsolete
 // source spelling of the API export. Expert-mode policy is tested separately.
 assert.match(guided,/gwConnectionMagic'\)\.disabled=working\|\|!usb\|\|connected\|\|s\.iface!=='plc'\|\|s\.adapter!=='ssp3'\|\|!\$\('gwConnectionMagicConfirm'\)\.checked/);
 assert.match(guided,/\$\('gwSsp3Tools'\)\.hidden=!ssp3/);
 assert.match(guided,/const ssp3=programmerReady&&!bleActive&&s\.adapter==='ssp3'&&s\.iface==='plc'/);
});

test('connection navigation is always available, including during USB recovery',()=>{
 const from=guided.indexOf(' function closeConnectionPanel(){');
 const end=guided.indexOf(' function renderConnectionStatus(){',from);
 assert.ok(from>0&&end>from);
 const fn=new Function('render','connectionBusy','connectionOpen',guided.slice(from,end)+';return closeConnectionPanel;');
 let renderCount=0;
 const close=fn(()=>renderCount++,true,true);
 close();
 assert.equal(renderCount,1,'Returning to the assistant must not depend on USB activity');
 assert.match(guided,/id="gwConnectionBackTop"/);
 assert.match(guided,/gwConnectionBackTop'\)\.addEventListener\('click',closeConnectionPanel\)/);
 assert.match(guided,/connectionOpen\?'← Zurück zum Assistenten'/);
 assert.doesNotMatch(guided,/gwConnectionLog','gwConnectionMagic','gwConnectionClose'\]/);
});
// The original Main 0.7.516 already exposes advanced connection diagnostics
// without expert mode. Keep their per-operation guards and explicit RAM consent;
// SPI and ESP32 power settings remain expert-only. v0.7.545 additionally hides
// the session logger and protocol export behind expert mode.
function checkConnectionExpertPolicy(guided,app,loggerRestricted){
 const extract=(source,first,last)=>{
  const begin=source.indexOf(first),end=source.indexOf(last,begin);
  assert.ok(begin>=0&&end>begin,first);
  return source.slice(begin,end);
 };
 const choices=extract(guided,' function updateConnectionChoices(){',' function openConnectionPanel(){');
 const status=extract(guided,' function renderConnectionStatus(){',' async function reinitializeExistingGuidedSensor(){');
 let count=0;
 for(const expert of [false,true])for(const transport of ['usb','ble'])for(const adapter of ['auto','ssp3','bridge']){
  const spi={disabled:false},fields=new Map();
  const $=id=>{if(!fields.has(id))fields.set(id,{value:'',setAttribute(){},querySelector(){return spi}});return fields.get(id)};
  $('expertMode').checked=expert;
  $('plcPowerCycle').checked=true;
  $('gwConnectionTransport').value=transport;
  $('gwConnectionAdapter').value=adapter;
  $('gwConnectionInterface').value='spi';
  new Function('$',choices+';updateConnectionChoices();')($);
  const disabled=transport==='ble'||adapter==='bridge'||!expert;
  assert.equal(spi.disabled,disabled);
  assert.equal($('gwConnectionInterface').value,disabled?'plc':'spi');
  assert.equal($('gwConnectionPowerWrap').hidden,!(transport==='usb'&&adapter==='bridge'&&expert));
  assert.equal($('gwConnectionPowerHint').hidden,$('gwConnectionPowerWrap').hidden);
  assert.equal($('gwConnectionPowerCycle').checked,true);
  count++;
 }
 // Exercise the real render routine without any hardware operations.
 for(const expert of [false,true])for(const usb of [false,true])for(const chip of [false,true])
 for(const busy of [false,true])for(const adapter of ['ssp3','bridge'])for(const iface of ['plc','i2c'])for(const consent of [false,true]){
  const fields=new Map(),logger={hidden:false};
  const $=id=>{if(!fields.has(id))fields.set(id,{value:'',dataset:{},disabled:false,hidden:false,open:true,querySelector:()=>logger,querySelectorAll:()=>[]});return fields.get(id)};
  $('expertMode').checked=expert;
  $('gwConnectionTransport').value='usb';
  $('gwConnectionMagicConfirm').checked=consent;
  const s={usbConnected:usb,chip,connectionBusy:busy,usbReady:true,programmerConfirmed:true,programmerInfo:{status:'confirmed'},transport:'usb',adapter,iface};
  const deps={$,state:()=>s,updateConnectionChoices:()=>{},connectionOpen:true,connectionBusy:false,stage:1,
   bleConfigSession:null,bleConfigLoaded:false,bleLoadAttempt:null,bleConfigBusy:false,
   window:{},document:{documentElement:{dataset:{}}}};
  new Function(...Object.keys(deps),status+';renderConnectionStatus();')(...Object.values(deps));
  const ssp3=usb&&adapter==='ssp3'&&iface==='plc';
  assert.equal($('gwConnectionDiagnose').disabled,busy||!usb);
  assert.equal($('gwConnectionStartup').disabled,busy||!usb||chip||!ssp3);
  assert.equal($('gwConnectionMagic').disabled,busy||!usb||chip||!ssp3||!consent);
  if(!ssp3){
   assert.equal($('gwConnectionAdvanced').open,false);
   assert.equal($('gwConnectionMagicConfirm').checked,false);
  }
  assert.equal($('gwConnectionLog').disabled,false,'Buffered export remains available during a blocked operation');
  if(loggerRestricted){
   assert.equal($('gwConnectionLog').hidden,!expert);
   assert.equal(logger.hidden,!expert);
  }
  count++;
 }
 assert.match(app,/if\(iface==='spi'&&!\$\('expertMode'\)\.checked\)/);
 const connect=extract(app,' async function connectGuided(',' async function guidedDiagnostic(');
 const events=[];
 const deps={setPreferredTransport:()=>{},cancelBleRetry:()=>{},bleRetryBusy:false,demoEnabled:false,
  $:id=>{assert.equal(id,'expertMode');return {checked:false}},st:{port:{}},
  disconnect:()=>{events.push('disconnect')},connect:()=>{events.push('connect')},navigator:{serial:{requestPort:()=>{events.push('picker')}}}};
 const fn=new Function(...Object.keys(deps),connect+';return connectGuided;')(...Object.values(deps));
 return {count,spiRejection:fn({adapter:'ssp3',iface:'spi'}),events};
}
test('diagnostics retain guarded access while SPI and logger respect expert settings',async()=>{
 const result=checkConnectionExpertPolicy(guided,app,true);
 assert.equal(result.count,140);
 await assert.rejects(result.spiRejection,/SPI-Testmodus benötigt aktivierte Expertenparameter/);
 assert.deepEqual(result.events,[]);
});

test('chip loss preserves the active guided page; physical COM loss opens connection diagnostics',()=>{
 const from=guided.indexOf(' function onSensorReset(');
 const to=guided.indexOf(' function init(){',from);
 assert.ok(from>0&&to>from);
 const source=guided.slice(from,to);
 const simulate=(portDisconnected,preserveView=false)=>{
  const js=`
   let autoPresentation=false,taskOpening=false,recoveryProgressKey=null,captureHighFirst=false;
   let mode=true,nextSensorPending=null,pendingCapture=null,chipResetPending=false,
    connectionOpen=false,plan={points:[]},signature='old',seriesPointFields=null,
    selectedPoint=2,latestCapture='old',lastCaptureRenderKey='old',
    stage=7,visited=new Set([0,7]);
   let rendered=0,updated=0,notices=[];
   const render=()=>rendered++,updateUI=()=>updated++,msg=message=>notices.push(message),
    renderConnectionStatus=()=>{};
   ${source}
   onSensorReset({portDisconnected:${portDisconnected},preserveView:${preserveView}});
   return {connectionOpen,stage,rendered,updated,chipResetPending,notices,hasPlan:!!plan};
  `;
  return new Function('window',js)({clearInterval(){}});
 };
 const loss=simulate(false);
 assert.equal(loss.connectionOpen,false);
 assert.equal(loss.stage,7);
 assert.equal(loss.updated,1);
 assert.equal(loss.rendered,0);
 assert.equal(loss.chipResetPending,true);
 const unplug=simulate(true);
 assert.equal(unplug.connectionOpen,true);
 assert.equal(unplug.stage,0);
 assert.equal(unplug.rendered,1);
 assert.equal(unplug.hasPlan,false);
 for(const disconnected of [false,true]){
  const ble=simulate(disconnected,true);
  assert.equal(ble.connectionOpen,false);
  assert.equal(ble.stage,7);
  assert.equal(ble.updated,1);
  assert.equal(ble.rendered,0);
  assert.equal(ble.chipResetPending,'ble-reconnect');
  assert.equal(ble.hasPlan,true);
  assert.ok(ble.notices.some(message=>message.includes('Schreibfreigaben sind ungültig')));
 }
});
test('auto reconnect is opt-in, uses authorised ports, and never auto-programs the NVM',()=>{
 assert.match(html,/id="settingsAutoReconnect" type="checkbox"/);
 assert.doesNotMatch(html,/id="settingsAutoReconnect"[^>]+checked/);
 assert.match(app,/const autoReconnectKey='elmos-auto-reconnect-v1'/);
 assert.match(app,/autoReconnectEnabled=lsGet\(autoReconnectKey\)==='1'/);
 assert.match(app,/autoReconnectSuppressed=true;cancelAutoReconnect\(\)/);
 assert.match(app,/navigator\.serial\.addEventListener\('disconnect'/);
 assert.match(app,/onSensorReset\?\.\(\{portDisconnected:true\}\)/);
 assert.match(app,/onSensorReset\?\.\(\{portDisconnected:false,preserveView:st\.port\?\.transport==='ble'\}\)/);
 const start=app.indexOf(' async function attemptAutoReconnect(){');
 const end=app.indexOf(' const HELP=',start);
 const source=app.slice(start,end);
 assert.ok(start>0&&end>start);
 assert.match(source,/await detect\(\{requireUid:true,verifyPlcAddress:st\.adapterKind==='ssp3'&&st\.iface==='plc'\}\)/);
 assert.match(source,/if\(!st\.chip\|\|!st\.uid\?\.hex\)throw Error/);
 assert.match(source,/if\(matches\.length===1\)await connect\(matches\[0\]\)/);
 assert.match(source,/navigator\.serial\.getPorts\(\)/);
 assert.match(source,/await connect\(matches\[0\]\)/);
 assert.doesNotMatch(source,/nvmProgram\(|writeReg\(|testPlcMagicCookie\(|startSsp3WithBoundedRetry\(/);
});

test('auto-connect shares the ESP32-C3 manual bridge initialization sequence',async()=>{
 const start=app.indexOf(' async function attemptAutoReconnect(){');
 const end=app.indexOf(' const HELP=',start);
 assert.ok(start>0&&end>start);
 const code=app.slice(start,end);
 const simulate=adapter=>{
  const calls=[],st={port:{},readerAlive:true,chip:false,uid:null,adapterKind:adapter,iface:'plc'};
  const deps={st,mayAutoReconnect:()=>true,autoReconnectBlocked:()=>false,renderStatus:()=>calls.push('render'),
   firmware:async()=>calls.push('firmware'),
   selectChipInterface:async()=>calls.push('interface'),
   stopLive:()=>calls.push('stop-live'),
   bridgeHello:async()=>{calls.push('hello');return true},
   connectBridgeChip:async(...args)=>{assert.equal(args.length,0,'Auto uses same no-argument bridge path as manual');calls.push('recover-capable');st.chip=true;st.uid={hex:'0020011DBBE7'}},
   detect:async opts=>{assert.deepEqual(opts,{requireUid:true,verifyPlcAddress:true});calls.push('read');st.chip=true;st.uid={hex:'0020011DBBE7'}},
   logging:()=>{},activeTransportLabel:()=> 'USB',scheduleAutoReconnect:()=>calls.push('retry'),
   navigator:{serial:{getPorts:async()=>[]}},connect:async()=>{},autoReconnectBusy:false,autoReconnectAttempts:0,autoReconnectLastAt:0,autoReconnectLastError:''};
  const fn=new Function(...Object.keys(deps),code+';return attemptAutoReconnect;')(...Object.values(deps));
  return {fn,calls,st};
 };
 const bridge=simulate('bridge');
 await bridge.fn();
 assert.deepEqual(bridge.calls,['render','stop-live','firmware','interface','hello','recover-capable','render']);
 assert.equal(bridge.st.uid?.hex,'0020011DBBE7');
 const ssp3=simulate('ssp3');
 await ssp3.fn();
 assert.deepEqual(ssp3.calls,['render','read','render']);
 assert.equal(ssp3.st.uid?.hex,'0020011DBBE7');
});
test('automatic ESP32-C3 access honours selected VDD control without implicit RAM recovery',()=>{
 const from=app.indexOf(' async function connectBridgeChip(');
 const to=app.indexOf(' // CRC8 verification follows DS',from);
 assert.ok(from>0&&to>from);
 const implementation=app.slice(from,to);
 assert.match(implementation,/power=!!st\.sensorPowerEnabled&&\(!autoProbe\|\|st\.iface==='plc'\)/);
 assertRecoveryPolicy(implementation);
 assert.match(implementation,/if\(!labVariant&&!found&&recoveryAllowed&&power&&st\.bridgePsscRam&&st\.bridgePlcAttempts\.some\(a=>a\.error\?\.includes\('PLC_NO_VALID_FRAME'\)\)\)/);
 assert.match(implementation,/detect\(\{requireUid:autoProbe\|\|st\.bridgeBoard==='ESP32-C3 SuperMini'\}\)/);
 assert.match(app,/if\(st\.port===port&&!st\.closing&&\(!st\.chip\|\|!st\.uid\?\.hex\)\)\{\s*if\(port\.transport==='ble'&&\(st\.adapterNoReply\|\|!st\.readerAlive\|\|!st\.programmerConfirmed\)\)\{if\(!bleRetryBusy&&bleRetrySafe\(\)\)scheduleBleRetry\(port\);\}\s*else scheduleAutoReconnect\(2800\);/);
});

test('failed bridge auto-connect remains retryable without triggering write operations',async()=>{
 const from=app.indexOf(' async function attemptAutoReconnect(){');
 const to=app.indexOf(' const HELP=',from);
 assert.ok(from>0&&to>from);
 const calls=[],st={port:{},readerAlive:true,chip:false,uid:null,adapterKind:'bridge'};
 const deps={st,mayAutoReconnect:()=>true,autoReconnectBlocked:()=>false,renderStatus:()=>calls.push('render'),
  firmware:async()=>calls.push('firmware'),
  selectChipInterface:async()=>calls.push('interface'),
  stopLive:()=>calls.push('stop-live'),
  bridgeHello:async()=>{calls.push('hello');return true},
  connectBridgeChip:async()=>{calls.push('recover-capable');throw Error('PLC_NO_VALID_FRAME')},
  detect:async()=>{throw Error('Should not read chip registers before ACCESS')},
  logging:()=>calls.push('log'),scheduleAutoReconnect:()=>calls.push('retry'),
  navigator:{serial:{getPorts:async()=>[]}},connect:async()=>{},autoReconnectBusy:false,autoReconnectAttempts:0,autoReconnectLastAt:0,autoReconnectLastError:''};
 const attempt=new Function(...Object.keys(deps),app.slice(from,to)+';return attemptAutoReconnect;')(...Object.values(deps));
 await attempt();
 assert.equal(st.chip,false);
 assert.deepEqual(calls,['render','stop-live','log','firmware','interface','hello','recover-capable','log','stop-live','render','render','retry']);
});

test('auto PLC reconnect honours configured VDD switch to reopen short startup windows',()=>{
 const first=app.indexOf(' async function connectBridgeChip(');
 const end=app.indexOf(' if(st.iface===\'i2c\'){',first);
 assert.ok(first>0&&end>first);
 const snippet=app.slice(first,end);
 assert.match(snippet,/power=!!st\.sensorPowerEnabled&&\(!autoProbe\|\|st\.iface==='plc'\)/);
 assert.match(app,/await attemptAccess\(rate,false\)/);
 const bridge=app.slice(first,app.indexOf(' // CRC8 verification follows DS',first));
 assertRecoveryPolicy(bridge);
 assert.match(bridge,/if\(!labVariant&&!found&&recoveryAllowed&&power&&st\.bridgePsscRam&&st\.bridgePlcAttempts\.some\(a=>a\.error\?\.includes\('PLC_NO_VALID_FRAME'\)\)\)/);
});
test('sensor banner shows a stable auto-connect state while detailed retries stay in the log',()=>{
 assert.match(html,/id="sensorAutoReconnectStatus"/);
 assert.match(app,/Auto-Connect: Aus/);
 assert.match(app,/Auto-Connect: Aktiv · Sensorerkennung über /);
 const from=app.indexOf(' function renderSensorReconnect(){');
 const to=app.indexOf(' const runningOperations=',from);
 assert.doesNotMatch(app.slice(from,to),/autoReconnectAttempts|autoReconnectLastError/);
 assert.match(app,/autoReconnectAttempts\+\+/);
 assert.match(app,/autoReconnectLastError=String\(error\.message\|\|error\)/);
 assert.match(html,/data-app-version="0\.7\.\d+"/);
});

test('manual reinitialization retains bridge recovery and is independent of auto-probe',()=>{
 const start=app.indexOf(' async function reinitializeSensorOperation(');
 const end=app.indexOf(' // Reopen the SAME previously authorised Web Serial port',start);
 assert.ok(start>0&&end>start);
 const manual=app.slice(start,end);
 assert.match(manual,/await bridgeHello\(\)/);
 assert.match(manual,/await connectBridgeChip\(\{directI2c:newCalibrationStart==='bridge-v2-i2c-power',forceCold:!!newCalibrationStart,ramOnlyRecovery\}\)/);
 assert.doesNotMatch(manual,/connectBridgeChip\(\{autoProbe:true\}\)/);
 const bridgeStart=app.indexOf(' async function connectBridgeChip(');
 const bridgeEnd=app.indexOf(' // CRC8 verification follows DS',bridgeStart);
 const bridge=app.slice(bridgeStart,bridgeEnd);
 assertRecoveryPolicy(bridge);
 assert.match(bridge,/if\(!labVariant&&!found&&recoveryAllowed&&power&&st\.bridgePsscRam&&st\.bridgePlcAttempts\.some\(a=>a\.error\?\.includes\('PLC_NO_VALID_FRAME'\)\)\)/);
 assert.match(bridge,/await attemptAccess\(rate,true\)/);
 assert.match(html,/data-app-version="0\.7\.\d+"/);
});

test('manual reconnect is not disabled by an in-flight auto probe and cancels future retries',()=>{
 const begin=app.indexOf(' async function reinitializeSensorOperation(');
 const end=app.indexOf(' // Reopen the SAME previously authorised Web Serial port',begin);
 assert.ok(begin>=0&&end>begin,'manual operation boundaries');
 const code=app.slice(begin,end);
 assert.match(code,/cancelAutoReconnect\(\)/);
 assert.match(code,/if\(autoReconnectPromise\)await Promise\.race/);
 assert.match(code,/await connectBridgeChip\(\{directI2c:newCalibrationStart==='bridge-v2-i2c-power',forceCold:!!newCalibrationStart,ramOnlyRecovery\}\)/);
 assert.doesNotMatch(code,/connectBridgeChip\([^\n]*autoProbe\s*:\s*true/);
 assert.match(app,/const working=!autoReconnectBusy&&\(st\.reinitRunning\|\|st\.powerCycleRunning/);
 assert.match(app,/autoReconnectPromise=task/);
 // Retain the actual guards surrounding the wait and before hardware actions.
 assert.match(code,/if\(hasUnresolvedNvmJournal\(\)\)/);
 assert.match(code,/if\(st\.nvmArmUnsafePort&&st\.nvmArmUnsafePort===st\.port\)throw Error/);
 assert.match(code,/if\(st\.port!==port\|\|st\.sessionIndex!==attemptSession\|\|st\.closing\|\|sensorSearchStopped\(\)\)return/);
 assert.match(code,/if\(st\.reinitRunning\|\|st\.calTask\|\|st\.writing\|\|st\.nvmWorking/);
});
test('the damaged auto-connect state is reset once on upgrading to v0.7.130',()=>{
 assert.match(app,/elmos-auto-reconnect-v130-safety-reset/);
 assert.match(app,/lsSet\(autoReconnectKey,'0'\)/);
 assert.match(app,/let autoReconnectEnabled=lsGet\(autoReconnectKey\)==='1'/);
});

test('auto bridge path now uses manual PLC RECOVER fallback and never calls autoProbe:true',()=>{
 const start=app.indexOf(' async function attemptAutoReconnect(){');
 const end=app.indexOf(' const HELP=',start);
 const attempt=app.slice(start,end);
 assert.match(attempt,/await firmware\(\)/);
 assert.match(attempt,/await selectChipInterface\(\)/);
 assert.match(attempt,/await bridgeHello\(\)/);
 assert.match(attempt,/await connectBridgeChip\(\)/);
 assert.doesNotMatch(attempt,/connectBridgeChip\(\{autoProbe:true\}\)/);
 const bridgeStart=app.indexOf(' async function connectBridgeChip(');
 const bridgeEnd=app.indexOf(' // CRC8 verification follows DS',bridgeStart);
 const bridge=app.slice(bridgeStart,bridgeEnd);
 assert.match(bridge,/await attemptAccess\(rate,true\)/);
 assertRecoveryPolicy(bridge);
 assert.match(bridge,/if\(!labVariant&&!found&&recoveryAllowed&&power&&st\.bridgePsscRam&&st\.bridgePlcAttempts\.some\(a=>a\.error\?\.includes\('PLC_NO_VALID_FRAME'\)\)\)/);
 assert.match(html,/temporäre RAM-Freigabe/);
 assert.doesNotMatch(attempt,/writeReg\(|nvmProgram\(|nvmWrite\(/);
});


test('background reconnect probes keep the disconnected UI stable until the UID is confirmed',()=>{
 const begin=app.indexOf(' function confirmedSensorForUi(){');
 const end=app.indexOf(' const runningOperations=',begin);
 assert.ok(begin>=0&&end>begin,'isolated connection UI logic remains testable');
 const code=app.slice(begin,end);
 const render=(overrides={},busy=true)=>{
  const elements={
   sensorReconnectBanner:{hidden:false},
   sensorReconnectButton:{disabled:false,textContent:''},
   sensorReconnectMessage:{textContent:'',},
   sensorAutoReconnectStatus:{textContent:''}
  };
  const st={port:{},sessionIndex:1,plcNoEdgeHold:null,readerAlive:true,programmerConfirmed:true,chip:false,uid:null,readOnlySensor:null,closing:false,
   reinitRunning:false,powerCycleRunning:false,magicRunning:false,startupRunning:false,
   diagRunning:false,writing:false,nvmWorking:false,calTask:false,afeWriteActive:false,
   adapterKind:'bridge',bridgeBoard:'ESP32-C3 SuperMini',iface:'plc',
   sensorPowerEnabled:true,sensorLost:true,adapterNoReply:false,...overrides};
  const fn=new Function('st','autoReconnectBusy','autoReconnectEnabled',
   'autoReconnectSuppressed','demoEnabled','$','stabilityReconnectHold','programmerAwaitingFirmware','usbConnectBusy',
   app.slice(app.indexOf(' function plcNoEdgeHoldActive(){'),app.indexOf(' function mayAutoReconnect(){'))+code+';return {renderSensorReconnect,confirmedSensorForUi};');
  const ui=fn(st,busy,true,false,false,id=>elements[id],false,()=>false,false);
  ui.renderSensorReconnect();
  return {elements,ready:ui.confirmedSensorForUi()};
 };
 const idle=render({chip:false},false);
 const interim=render({chip:true,uid:null},true);
 const failed=render({chip:false,uid:null},true);
 const success=render({chip:true,uid:{hex:'0020011DBBE7'}},true);
 const held=render({plcNoEdgeHold:1},false);
 assert.match(held.elements.sensorAutoReconnectStatus.textContent,/GPIO4 LOW/);
 assert.equal(held.ready,false);
 assert.equal(held.elements.sensorReconnectBanner.hidden,false);
 assert.equal(idle.ready,false);
 assert.equal(interim.ready,false,'Provisional AFE result is not a confirmed connection');
 assert.equal(failed.ready,false);
 assert.equal(idle.elements.sensorReconnectBanner.hidden,false);
 assert.equal(interim.elements.sensorReconnectBanner.hidden,false,'Banner does not disappear halfway through a probe');
 assert.equal(failed.elements.sensorReconnectBanner.hidden,false);
 assert.equal(success.ready,true);
 assert.equal(success.elements.sensorReconnectBanner.hidden,true);
 assert.equal(idle.elements.sensorAutoReconnectStatus.textContent,
  interim.elements.sensorAutoReconnectStatus.textContent,'Retries keep the same on-screen auto-connect label');
 assert.equal(interim.elements.sensorReconnectMessage.textContent,
  failed.elements.sensorReconnectMessage.textContent,'Retries do not alternate detailed error messages');
 assert.doesNotMatch(interim.elements.sensorAutoReconnectStatus.textContent,/Versuch|Fehler:|zuletzt/);
 assert.match(html,/html\.archive-active #sensorReconnectBanner\{display:none!important\}/);
 assert.match(app,/const connected=!!st\.port&&confirmedSensorForUi\(\);/);
 assert.match(app,/\$\('status'\)\.textContent=demoEnabled\?'Demo · Simulation':[^\n]*confirmedSensorForUi\(\)\?/);
});

test('dual baud access before recovery, explicit auto-probe never recovers RAM',async()=>{
 const start=app.indexOf(' async function connectBridgeChip('),end=app.indexOf(' // CRC8 verification follows DS',start);
 assert.ok(start>=0&&end>start);
 const extract=name=>{
  const start=app.indexOf(' function '+name+'(');
  assert.ok(start>=0,name);
  const lineEnd=app.indexOf('\n',start);
  if(app.slice(start,lineEnd).trimEnd().endsWith('}'))return app.slice(start,lineEnd);
  const end=app.indexOf('\n }',start);
  assert.ok(end>start,name);
  return app.slice(start,end+3);
 };
 const source=['sensorSearchStopped','checkSensorSearchStop','nvmSessionBetaSupported','shouldConfirmPageLeave','blankFirmwareHandoff','startRecoveredPlcMonitor','aodoSdaRecoveryActive'].map(extract).join('\n')+'\n'+app.slice(start,end);
 const simulate=(autoProbe,succeedAt,{power=true,blank=false,beta=false,dirty=false,cancel=false,supported=true,ram=true}={})=>{
  const calls=[],port={},st={port,sessionIndex:1,iface:'plc',sensorPowerEnabled:power,
    adapterKind:'bridge',bridgeBoard:'ESP32-C3 SuperMini',bridgePsscRam:ram,plcAddress:0x6c,
    bridgePlcIo:beta?'GPIO4':null,bridgeSinglePin:beta,calpoints:dirty?[{pressure:1}]:[]};
  let rate,setStopSession;
  const deps={st,$:id=>({checked:id==='plcGpio4Mode'&&beta,value:id==='plcBaud'?'25000':''}),logging:()=>{},h:n=>n.toString(16),
   window:{ELMOS_NVM_SESSION:beta?{}:null},demoEnabled:false,owLabBusy:false,owLabVariant:null,
   debugTrace:{versionReply:{raw:beta&&supported?'v0.41.4':'v0.42.11'}},hasUnresolvedNvmJournal:()=>false,performanceBlankAccess:null,
   debugAppend:()=>{},aodoSdaTrialRecord:()=>null,
   exchange:async cmd=>{if(cmd.startsWith('PLC IO ')){calls.push(['io',cmd]);return ''}rate=Number(cmd.split(' ')[1]);calls.push(['baud',rate]);return ''},
   bridgeAccess:async opts=>{
    calls.push(['access',rate,opts.power,opts.recover]);
    if(cancel)setStopSession(st.sessionIndex);
    if(!succeedAt(rate,opts.recover)){
     const e=Error('PLC_NO_VALID_FRAME');
     if(blank)e.adapterReply='!BRIDGE PLC_NO_VALID_FRAME\n# PLC_BLANK_AFE CRC_OK UID=002001004044 BAUD='+rate+' HOST_RAM_INIT_REQUIRED=1 NVM_ARMED=0 NVM_WRITES=0';
     throw e;
    }
    return opts.recover;
   },
   noteBridgeRx:async()=>{},startEsp32BlankSensor:async attempt=>{
    if(!blank)return false;
    assert.equal(attempt.result,'blank-handoff');
    calls.push(['blank',attempt.requestedBaud]);
    st.chip=true;st.uid={hex:'002001004044'};
    return true;
   },readReg:async()=>1,detect:async opts=>{calls.push(['detect',opts.requireUid]);st.chip=true;st.uid={hex:'002000010002'}},
   bridgeColdStartVerified:()=>false,show:()=>{},renderStatus:()=>{}};
  const fixture=new Function(...Object.keys(deps),'let sensorSearchStopSession=null;\n'+source+';return {connectBridgeChip,setStopSession:value=>{sensorSearchStopSession=value}};')(...Object.values(deps));
  setStopSession=fixture.setStopSession;
  return {calls,st,run:()=>fixture.connectBridgeChip({autoProbe})};
 };
 const access=x=>x.calls.filter(y=>y[0]==='access');
 const ordinary=simulate(false,(rate,recover)=>rate===100000&&!recover);
 await ordinary.run();
 assert.deepEqual(access(ordinary),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(ordinary.st.psscRamRecovery,false);
 const recovered=simulate(false,(_rate,recover)=>recover);
 await recovered.run();
 assert.deepEqual(access(recovered),[['access',25000,true,false],['access',100000,true,false],['access',25000,true,true]]);
 assert.equal(recovered.st.psscRamRecovery,true);
 const unpowered=simulate(false,(_rate,recover)=>recover,{power:false});
 await assert.rejects(unpowered.run(),/PLC-Erkennung fehlgeschlagen/);
 assert.deepEqual(access(unpowered),[['access',25000,false,false],['access',100000,false,false]]);
 assert.equal(unpowered.st.psscRamRecovery,false);
 const auto=simulate(true,(_rate,recover)=>recover);
 await assert.rejects(auto.run(),/PLC-Erkennung fehlgeschlagen/);
 assert.deepEqual(access(auto),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(auto.st.psscRamRecovery,false);
 // Only the explicitly supported legacy beta with power control and no
 // unsaved calibration may run the guarded volatile recovery.
 const betaAuto=simulate(true,(_rate,recover)=>recover,{beta:true});
 await betaAuto.run();
 assert.deepEqual(access(betaAuto),[['access',25000,true,false],['access',100000,true,false],['access',25000,true,true]]);
 assert.equal(betaAuto.st.psscRamRecovery,true);
 for(const opts of [{beta:true,dirty:true},{beta:true,power:false},{beta:true,supported:false},{beta:true,ram:false}]){
  const blocked=simulate(true,(_rate,recover)=>recover,opts);
  await assert.rejects(blocked.run(),/PLC-Erkennung fehlgeschlagen/);
  assert.deepEqual(access(blocked),[['access',25000,opts.power!==false,false],['access',100000,opts.power!==false,false]]);
  assert.equal(blocked.st.psscRamRecovery,false);
 }
 const unsupportedManual=simulate(false,(_rate,recover)=>recover,{ram:false});
 await assert.rejects(unsupportedManual.run(),/PLC-Erkennung fehlgeschlagen/);
 assert.deepEqual(access(unsupportedManual),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(unsupportedManual.st.psscRamRecovery,false);
 const cancelled=simulate(false,()=>false,{cancel:true});
 await assert.rejects(cancelled.run(),/Sensor-Suche abgebrochen/);
 assert.deepEqual(access(cancelled),[['access',25000,true,false]]);
 assert.equal(cancelled.st.psscRamRecovery,false);
 const blank=simulate(false,()=>false,{blank:true});
 await blank.run();
 assert.deepEqual(blank.calls,[['baud',25000],['access',25000,true,false],['blank',25000]]);
 assert.equal(blank.st.bridgeColdStart,null);
});
