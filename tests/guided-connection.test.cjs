'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const app=read('app.js'),guided=read('guided.js'),css=read('guided.css'),html=read('index.html');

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
 for(const id of ['gwConnectionToggle','gwConnectionPage','gwConnectionAdapter','gwConnectionInterface',
  'gwConnectionApply','gwConnectionChoose','gwConnectionReinit','gwConnectionDiagnose',
  'gwConnectionStartup','gwConnectionLog','gwConnectionMagic','gwConnectionMagicConfirm','gwConnectionClose']){
  assert.match(guided,new RegExp('id="'+id+'"'));
 }
 assert.match(guided,/if\(connectionOpen\)\{renderConnectionStatus\(\);return;/);
 assert.match(guided,/connectionOpen=true;render\(\);/);
 assert.match(guided,/if\(swapping\)/);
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
 await m.fn({adapter:'ssp3',iface:'plc'});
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
test('connection helpers reuse read-only diagnostic and protected 1-wire start-test operations',()=>{
 const start=app.indexOf(' async function guidedDiagnostic(');
 const end=app.indexOf(' window.ELMOS_GUIDED_API=Object.freeze(',start);
 const body=app.slice(start,end);
 assert.match(body,/runChipDiagnostics/);
 assert.match(body,/recoverOneWireStartup/);
 assert.match(body,/testPlcMagicCookie/);
 assert.match(body,/if\(!magicConfirmed\)throw Error/);
 assert.match(body,/plcStartupLogExport/);
 assert.doesNotMatch(body,/nvmWriteWord|nvmProgram\(/);
 assert.match(app,/connectGuided,guidedDiagnostic/);
 assert.match(guided,/gwConnectionMagic'\)\.disabled=!expert\|\|working\|\|!usb\|\|connected/);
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
test('expert-only diagnostics and SPI are hidden and guarded without enabling expert settings',()=>{
 for(const id of ['gwConnectionAdvanced','gwConnectionDiagnose','gwConnectionStartup'])
  assert.match(guided,new RegExp('id="'+id+'"[^>]*data-gw-expert hidden'));
 assert.match(guided,/spi\.disabled=adapter==='bridge'\|\|!\$\('expertMode'\)\.checked/);
 assert.match(guided,/\$\('gwConnectionMagic'\)\.disabled=!expert\|\|working/);
 assert.match(guided,/\$\('gwConnectionAdvanced'\)\.open=false/);
 assert.match(app,/if\(action!=='export'&&!\$\('expertMode'\)\.checked\)/);
 assert.match(app,/if\(iface==='spi'&&!\$\('expertMode'\)\.checked\)/);
});

test('chip loss preserves the active guided page; physical COM loss opens connection diagnostics',()=>{
 const from=guided.indexOf(' function onSensorReset(');
 const to=guided.indexOf(' function init(){',from);
 assert.ok(from>0&&to>from);
 const source=guided.slice(from,to);
 const simulate=portDisconnected=>{
  const js=`
   let mode=true,nextSensorPending=null,pendingCapture=null,chipResetPending=false,
    connectionOpen=false,plan={points:[]},signature='old',seriesPointFields=null,
    selectedPoint=2,latestCapture='old',lastCaptureRenderKey='old',
    stage=7,visited=new Set([0,7]);
   let rendered=0,updated=0,notices=[];
   const render=()=>rendered++,updateUI=()=>updated++,msg=message=>notices.push(message),
    renderConnectionStatus=()=>{};
   ${source}
   onSensorReset({portDisconnected:${portDisconnected}});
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
});
test('auto reconnect is opt-in, uses authorised ports, and never auto-programs the NVM',()=>{
 assert.match(html,/id="settingsAutoReconnect" type="checkbox"/);
 assert.doesNotMatch(html,/id="settingsAutoReconnect"[^>]+checked/);
 assert.match(app,/const autoReconnectKey='elmos-auto-reconnect-v1'/);
 assert.match(app,/autoReconnectEnabled=lsGet\(autoReconnectKey\)==='1'/);
 assert.match(app,/autoReconnectSuppressed=true;cancelAutoReconnect\(\)/);
 assert.match(app,/navigator\.serial\.addEventListener\('disconnect'/);
 assert.match(app,/onSensorReset\?\.\(\{portDisconnected:true\}\)/);
 assert.match(app,/onSensorReset\?\.\(\{portDisconnected:false\}\)/);
 const start=app.indexOf(' async function attemptAutoReconnect(){');
 const end=app.indexOf(' const HELP=',start);
 const source=app.slice(start,end);
 assert.ok(start>0&&end>start);
 assert.match(source,/await detect\(\{requireUid:true\}\)/);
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
  const calls=[],st={port:{},readerAlive:true,chip:false,uid:null,adapterKind:adapter};
  const deps={st,mayAutoReconnect:()=>true,autoReconnectBlocked:()=>false,renderStatus:()=>calls.push('render'),
   firmware:async()=>calls.push('firmware'),
   selectChipInterface:async()=>calls.push('interface'),
   stopLive:()=>calls.push('stop-live'),
   bridgeHello:async()=>{calls.push('hello');return true},
   connectBridgeChip:async(...args)=>{assert.equal(args.length,0,'Auto uses same no-argument bridge path as manual');calls.push('recover-capable');st.chip=true;st.uid={hex:'0020011DBBE7'}},
   detect:async opts=>{assert.deepEqual(opts,{requireUid:true});calls.push('read');st.chip=true;st.uid={hex:'0020011DBBE7'}},
   logging:()=>{},scheduleAutoReconnect:()=>calls.push('retry'),
   navigator:{serial:{getPorts:async()=>[]}},connect:async()=>{},autoReconnectBusy:false,autoReconnectAttempts:0,autoReconnectLastAt:0,autoReconnectLastError:''};
  const fn=new Function(...Object.keys(deps),code+';return attemptAutoReconnect;')(...Object.values(deps));
  return {fn,calls,st};
 };
 const bridge=simulate('bridge');
 await bridge.fn();
 assert.deepEqual(bridge.calls,['render','stop-live','firmware','interface','hello','recover-capable','render']);
 const ssp3=simulate('ssp3');
 await ssp3.fn();
 assert.deepEqual(ssp3.calls,['render','read','render']);
});
test('automatic ESP32-C3 access honours selected VDD control without implicit RAM recovery',()=>{
 const from=app.indexOf(' async function connectBridgeChip(');
 const to=app.indexOf(' // CRC8 verification follows DS',from);
 assert.ok(from>0&&to>from);
 const implementation=app.slice(from,to);
 assert.match(implementation,/power=!!st\.sensorPowerEnabled&&\(!autoProbe\|\|st\.iface==='plc'\)/);
 assert.match(implementation,/if\(!found&&!autoProbe&&st\.bridgePsscRam&&/);
 assert.match(implementation,/detect\(\{requireUid:autoProbe\|\|st\.bridgeBoard==='ESP32-C3 SuperMini'\}\)/);
 assert.match(app,/if\(st\.port===port&&!st\.closing&&\(!st\.chip\|\|!st\.uid\?\.hex\)\)scheduleAutoReconnect\(2800\)/);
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
 assert.match(app,/if\(!found&&!autoProbe&&st\.bridgePsscRam&&/);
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
 const start=app.indexOf(' async function reinitializeSensorOperation(){');
 const end=app.indexOf(' // Reopen the SAME previously authorised Web Serial port',start);
 assert.ok(start>0&&end>start);
 const manual=app.slice(start,end);
 assert.match(manual,/await bridgeHello\(\)/);
 assert.match(manual,/await connectBridgeChip\(\)/);
 assert.doesNotMatch(manual,/connectBridgeChip\(\{autoProbe:true\}\)/);
 const bridgeStart=app.indexOf(' async function connectBridgeChip(');
 const bridgeEnd=app.indexOf(' // CRC8 verification follows DS',bridgeStart);
 const bridge=app.slice(bridgeStart,bridgeEnd);
 assert.match(bridge,/if\(!found&&!autoProbe&&st\.bridgePsscRam&&/);
 assert.match(bridge,/await attemptAccess\(rate,true\)/);
 assert.match(html,/data-app-version="0\.7\.\d+"/);
});

test('manual reconnect is not disabled by an in-flight auto probe and cancels future retries',()=>{
 const begin=app.indexOf(' async function reinitializeSensorOperation(){');
 const end=app.indexOf(' // Reopen the SAME previously authorised Web Serial port',begin);
 const code=app.slice(begin,end);
 assert.match(code,/cancelAutoReconnect\(\)/);
 assert.match(code,/if\(autoReconnectPromise\)await Promise\.race/);
 assert.match(code,/await connectBridgeChip\(\)/);
 assert.match(app,/const working=!autoReconnectBusy&&\(st\.reinitRunning\|\|st\.powerCycleRunning/);
 assert.match(app,/autoReconnectPromise=task/);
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
 assert.match(bridge,/if\(!found&&!autoProbe&&st\.bridgePsscRam&&/);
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
  const st={port:{},chip:false,uid:null,readOnlySensor:null,closing:false,
   reinitRunning:false,powerCycleRunning:false,magicRunning:false,startupRunning:false,
   diagRunning:false,writing:false,nvmWorking:false,calTask:false,afeWriteActive:false,
   adapterKind:'bridge',bridgeBoard:'ESP32-C3 SuperMini',iface:'plc',
   sensorPowerEnabled:true,sensorLost:true,adapterNoReply:false,...overrides};
  const fn=new Function('st','autoReconnectBusy','autoReconnectEnabled',
   'autoReconnectSuppressed','demoEnabled','
  const ui=fn(st,busy,true,false,false,id=>elements[id],false,()=>false);
  ui.renderSensorReconnect();
  return {elements,ready:ui.confirmedSensorForUi()};
 };
 const idle=render({chip:false},false);
 const interim=render({chip:true,uid:null},true);
 const failed=render({chip:false,uid:null},true);
 const success=render({chip:true,uid:{hex:'0020011DBBE7'}},true);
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
 assert.match(app,/\$\('status'\)\.textContent=demoEnabled\?'Demo · Simulation':confirmedSensorForUi\(\)/);
});

test('dual baud access before recovery, explicit auto-probe never recovers RAM',async()=>{
 const start=app.indexOf(' async function connectBridgeChip('),end=app.indexOf(' // CRC8 verification follows DS',start);
 const source=app.slice(start,end);
 const simulate=(autoProbe,succeedAt,power=true,blank=false)=>{
  const calls=[],port={},st={port,sessionIndex:1,iface:'plc',sensorPowerEnabled:power,
    bridgeBoard:'ESP32-C3 SuperMini',bridgePsscRam:true,plcAddress:0x6c};
  let rate;
  const deps={st,$:id=>({checked:false,value:id==='plcBaud'?'25000':''}),logging:()=>{},h:n=>n.toString(16),
   exchange:async cmd=>{rate=Number(cmd.split(' ')[1]);calls.push(['baud',rate]);return ''},
   bridgeAccess:async opts=>{calls.push(['access',rate,opts.power,opts.recover]);if(!succeedAt(rate,opts.recover))throw Error('PLC_NO_VALID_FRAME')},
   noteBridgeRx:async()=>{},startEsp32BlankSensor:async attempt=>{
    if(!blank)return false;
    calls.push(['blank',attempt.requestedBaud]);
    st.chip=true;st.uid={hex:'002001004044'};
    return true;
   },readReg:async()=>1,detect:async opts=>{calls.push(['detect',opts.requireUid]);st.chip=true;st.uid={hex:'002000010002'}},
   bridgeColdStartVerified:()=>false,show:()=>{},renderStatus:()=>{}};
  const fn=new Function(...Object.keys(deps),source+';return connectBridgeChip;')(...Object.values(deps));
  return {calls,st,run:()=>fn({autoProbe})};
 };
 const ordinary=simulate(false,(rate,recover)=>rate===100000&&!recover);
 await ordinary.run();
 assert.deepEqual(ordinary.calls.filter(x=>x[0]==='access'),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(ordinary.st.psscRamRecovery,undefined);
 const recovered=simulate(false,(_rate,recover)=>recover,false);
 await recovered.run();
 assert.deepEqual(recovered.calls.filter(x=>x[0]==='access'),[['access',25000,false,false],['access',100000,false,false],['access',25000,false,true]]);
 assert.equal(recovered.st.psscRamRecovery,true);
 const auto=simulate(true,(_rate,recover)=>recover);
 await assert.rejects(auto.run(),/PLC-Erkennung fehlgeschlagen/);
 assert.deepEqual(auto.calls.filter(x=>x[0]==='access'),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(auto.st.psscRamRecovery,undefined);
 const blank=simulate(false,()=>false,true,true);
 await blank.run();
 assert.deepEqual(blank.calls,[['baud',25000],['access',25000,true,false],['blank',25000]]);
 assert.equal(blank.st.bridgeColdStart,null);

});
,'stabilityReconnectHold','programmerAwaitingFirmware',
   code+'return {renderSensorReconnect,confirmedSensorForUi};');
  const ui=fn(st,busy,true,false,false,id=>elements[id]);
  ui.renderSensorReconnect();
  return {elements,ready:ui.confirmedSensorForUi()};
 };
 const idle=render({chip:false},false);
 const interim=render({chip:true,uid:null},true);
 const failed=render({chip:false,uid:null},true);
 const success=render({chip:true,uid:{hex:'0020011DBBE7'}},true);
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
 assert.match(app,/\$\('status'\)\.textContent=demoEnabled\?'Demo · Simulation':confirmedSensorForUi\(\)/);
});

test('dual baud access before recovery, explicit auto-probe never recovers RAM',async()=>{
 const start=app.indexOf(' async function connectBridgeChip('),end=app.indexOf(' // CRC8 verification follows DS',start);
 const source=app.slice(start,end);
 const simulate=(autoProbe,succeedAt,power=true,blank=false)=>{
  const calls=[],port={},st={port,sessionIndex:1,iface:'plc',sensorPowerEnabled:power,
    bridgeBoard:'ESP32-C3 SuperMini',bridgePsscRam:true,plcAddress:0x6c};
  let rate;
  const deps={st,$:id=>({checked:false,value:id==='plcBaud'?'25000':''}),logging:()=>{},h:n=>n.toString(16),
   exchange:async cmd=>{rate=Number(cmd.split(' ')[1]);calls.push(['baud',rate]);return ''},
   bridgeAccess:async opts=>{calls.push(['access',rate,opts.power,opts.recover]);if(!succeedAt(rate,opts.recover))throw Error('PLC_NO_VALID_FRAME')},
   noteBridgeRx:async()=>{},startEsp32BlankSensor:async attempt=>{
    if(!blank)return false;
    calls.push(['blank',attempt.requestedBaud]);
    st.chip=true;st.uid={hex:'002001004044'};
    return true;
   },readReg:async()=>1,detect:async opts=>{calls.push(['detect',opts.requireUid]);st.chip=true;st.uid={hex:'002000010002'}},
   bridgeColdStartVerified:()=>false,show:()=>{},renderStatus:()=>{}};
  const fn=new Function(...Object.keys(deps),source+';return connectBridgeChip;')(...Object.values(deps));
  return {calls,st,run:()=>fn({autoProbe})};
 };
 const ordinary=simulate(false,(rate,recover)=>rate===100000&&!recover);
 await ordinary.run();
 assert.deepEqual(ordinary.calls.filter(x=>x[0]==='access'),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(ordinary.st.psscRamRecovery,undefined);
 const recovered=simulate(false,(_rate,recover)=>recover,false);
 await recovered.run();
 assert.deepEqual(recovered.calls.filter(x=>x[0]==='access'),[['access',25000,false,false],['access',100000,false,false],['access',25000,false,true]]);
 assert.equal(recovered.st.psscRamRecovery,true);
 const auto=simulate(true,(_rate,recover)=>recover);
 await assert.rejects(auto.run(),/PLC-Erkennung fehlgeschlagen/);
 assert.deepEqual(auto.calls.filter(x=>x[0]==='access'),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(auto.st.psscRamRecovery,undefined);
 const blank=simulate(false,()=>false,true,true);
 await blank.run();
 assert.deepEqual(blank.calls,[['baud',25000],['access',25000,true,false],['blank',25000]]);
 assert.equal(blank.st.bridgeColdStart,null);

});
,'stabilityReconnectHold','programmerAwaitingFirmware',code+';return {renderSensorReconnect,confirmedSensorForUi};');
  const ui=fn(st,busy,true,false,false,id=>elements[id],false,()=>false);
  ui.renderSensorReconnect();
  return {elements,ready:ui.confirmedSensorForUi()};
 };
 const idle=render({chip:false},false);
 const interim=render({chip:true,uid:null},true);
 const failed=render({chip:false,uid:null},true);
 const success=render({chip:true,uid:{hex:'0020011DBBE7'}},true);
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
 assert.match(app,/\$\('status'\)\.textContent=demoEnabled\?'Demo · Simulation':confirmedSensorForUi\(\)/);
});

test('dual baud access before recovery, explicit auto-probe never recovers RAM',async()=>{
 const start=app.indexOf(' async function connectBridgeChip('),end=app.indexOf(' // CRC8 verification follows DS',start);
 const source=app.slice(start,end);
 const simulate=(autoProbe,succeedAt,power=true,blank=false)=>{
  const calls=[],port={},st={port,sessionIndex:1,iface:'plc',sensorPowerEnabled:power,
    bridgeBoard:'ESP32-C3 SuperMini',bridgePsscRam:true,plcAddress:0x6c};
  let rate;
  const deps={st,$:id=>({checked:false,value:id==='plcBaud'?'25000':''}),logging:()=>{},h:n=>n.toString(16),
   exchange:async cmd=>{rate=Number(cmd.split(' ')[1]);calls.push(['baud',rate]);return ''},
   bridgeAccess:async opts=>{calls.push(['access',rate,opts.power,opts.recover]);if(!succeedAt(rate,opts.recover))throw Error('PLC_NO_VALID_FRAME')},
   noteBridgeRx:async()=>{},startEsp32BlankSensor:async attempt=>{
    if(!blank)return false;
    calls.push(['blank',attempt.requestedBaud]);
    st.chip=true;st.uid={hex:'002001004044'};
    return true;
   },readReg:async()=>1,detect:async opts=>{calls.push(['detect',opts.requireUid]);st.chip=true;st.uid={hex:'002000010002'}},
   bridgeColdStartVerified:()=>false,show:()=>{},renderStatus:()=>{}};
  const fn=new Function(...Object.keys(deps),source+';return connectBridgeChip;')(...Object.values(deps));
  return {calls,st,run:()=>fn({autoProbe})};
 };
 const ordinary=simulate(false,(rate,recover)=>rate===100000&&!recover);
 await ordinary.run();
 assert.deepEqual(ordinary.calls.filter(x=>x[0]==='access'),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(ordinary.st.psscRamRecovery,undefined);
 const recovered=simulate(false,(_rate,recover)=>recover,false);
 await recovered.run();
 assert.deepEqual(recovered.calls.filter(x=>x[0]==='access'),[['access',25000,false,false],['access',100000,false,false],['access',25000,false,true]]);
 assert.equal(recovered.st.psscRamRecovery,true);
 const auto=simulate(true,(_rate,recover)=>recover);
 await assert.rejects(auto.run(),/PLC-Erkennung fehlgeschlagen/);
 assert.deepEqual(auto.calls.filter(x=>x[0]==='access'),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(auto.st.psscRamRecovery,undefined);
 const blank=simulate(false,()=>false,true,true);
 await blank.run();
 assert.deepEqual(blank.calls,[['baud',25000],['access',25000,true,false],['blank',25000]]);
 assert.equal(blank.st.bridgeColdStart,null);

});
,'stabilityReconnectHold','programmerAwaitingFirmware',
   code+'return {renderSensorReconnect,confirmedSensorForUi};');
  const ui=fn(st,busy,true,false,false,id=>elements[id]);
  ui.renderSensorReconnect();
  return {elements,ready:ui.confirmedSensorForUi()};
 };
 const idle=render({chip:false},false);
 const interim=render({chip:true,uid:null},true);
 const failed=render({chip:false,uid:null},true);
 const success=render({chip:true,uid:{hex:'0020011DBBE7'}},true);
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
 assert.match(app,/\$\('status'\)\.textContent=demoEnabled\?'Demo · Simulation':confirmedSensorForUi\(\)/);
});

test('dual baud access before recovery, explicit auto-probe never recovers RAM',async()=>{
 const start=app.indexOf(' async function connectBridgeChip('),end=app.indexOf(' // CRC8 verification follows DS',start);
 const source=app.slice(start,end);
 const simulate=(autoProbe,succeedAt,power=true,blank=false)=>{
  const calls=[],port={},st={port,sessionIndex:1,iface:'plc',sensorPowerEnabled:power,
    bridgeBoard:'ESP32-C3 SuperMini',bridgePsscRam:true,plcAddress:0x6c};
  let rate;
  const deps={st,$:id=>({checked:false,value:id==='plcBaud'?'25000':''}),logging:()=>{},h:n=>n.toString(16),
   exchange:async cmd=>{rate=Number(cmd.split(' ')[1]);calls.push(['baud',rate]);return ''},
   bridgeAccess:async opts=>{calls.push(['access',rate,opts.power,opts.recover]);if(!succeedAt(rate,opts.recover))throw Error('PLC_NO_VALID_FRAME')},
   noteBridgeRx:async()=>{},startEsp32BlankSensor:async attempt=>{
    if(!blank)return false;
    calls.push(['blank',attempt.requestedBaud]);
    st.chip=true;st.uid={hex:'002001004044'};
    return true;
   },readReg:async()=>1,detect:async opts=>{calls.push(['detect',opts.requireUid]);st.chip=true;st.uid={hex:'002000010002'}},
   bridgeColdStartVerified:()=>false,show:()=>{},renderStatus:()=>{}};
  const fn=new Function(...Object.keys(deps),source+';return connectBridgeChip;')(...Object.values(deps));
  return {calls,st,run:()=>fn({autoProbe})};
 };
 const ordinary=simulate(false,(rate,recover)=>rate===100000&&!recover);
 await ordinary.run();
 assert.deepEqual(ordinary.calls.filter(x=>x[0]==='access'),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(ordinary.st.psscRamRecovery,undefined);
 const recovered=simulate(false,(_rate,recover)=>recover,false);
 await recovered.run();
 assert.deepEqual(recovered.calls.filter(x=>x[0]==='access'),[['access',25000,false,false],['access',100000,false,false],['access',25000,false,true]]);
 assert.equal(recovered.st.psscRamRecovery,true);
 const auto=simulate(true,(_rate,recover)=>recover);
 await assert.rejects(auto.run(),/PLC-Erkennung fehlgeschlagen/);
 assert.deepEqual(auto.calls.filter(x=>x[0]==='access'),[['access',25000,true,false],['access',100000,true,false]]);
 assert.equal(auto.st.psscRamRecovery,undefined);
 const blank=simulate(false,()=>false,true,true);
 await blank.run();
 assert.deepEqual(blank.calls,[['baud',25000],['access',25000,true,false],['blank',25000]]);
 assert.equal(blank.st.bridgeColdStart,null);

});
