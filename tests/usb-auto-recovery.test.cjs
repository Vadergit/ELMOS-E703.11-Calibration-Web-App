'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const from=app.indexOf(' async function attemptAutoReconnect(){'),to=app.indexOf(' const HELP=',from);
function harness({scenario='missing',state={}}={}){
 const port={},st={port,sessionIndex:7,adapterKind:'bridge',iface:'plc',bridgeBoard:'ESP32-C3 SuperMini',bridgeWaitSession:7,bridgeWaitIface:'plc',readerAlive:true,chip:false,uid:null,adapterNoReply:false,...state};
 const calls=[];
 const deps={st,mayAutoReconnect:()=>true,autoReconnectBlocked:()=>scenario==='blocked',renderStatus:()=>calls.push('render'),logging:()=>{},stopLive:()=>{},scheduleAutoReconnect:ms=>calls.push(['schedule',ms]),firmware:async()=>calls.push('firmware'),selectChipInterface:async()=>calls.push('interface'),bridgeHello:async()=>{calls.push('hello');if(scenario==='timeout')throw Error('USB timeout');return true;},connectBridgeChip:async opts=>{assert.deepEqual(opts,{autoProbe:true});calls.push('probe');if(scenario==='present'){st.chip=true;st.uid={hex:'uid'};return;}const e=Error('no sensor');e.sensorWait=scenario==='missing';throw e;},autoReconnectBusy:false,autoReconnectAttempts:0,autoReconnectLastAt:0,autoReconnectLastError:''};
 const run=new Function(...Object.keys(deps),app.slice(from,to)+';return attemptAutoReconnect;')(...Object.values(deps));return {st,calls,run};
}
test('20 missing DUT cycles stay on same USB session without handshake or reopen',async()=>{
 const m=harness(),port=m.st.port;for(let i=0;i<20;i++)await m.run();
 assert.equal(m.st.port,port);assert.equal(m.st.sessionIndex,7);assert.equal(m.st.adapterNoReply,false);
 assert.equal(m.calls.filter(x=>x==='probe').length,20);assert.ok(!m.calls.includes('hello')&&!m.calls.includes('firmware')&&!m.calls.includes('interface'));
 assert.equal(m.calls.filter(x=>Array.isArray(x)&&x[1]===12000).length,20);
});
test('timeout checks USB separately and resumes sensor probe when USB replies',async()=>{
 const m=harness({scenario:'timeout'});await m.run();assert.equal(m.st.adapterNoReply,false);await m.run();assert.equal(m.st.adapterNoReply,true);await m.run();assert.equal(m.calls.filter(x=>x==='probe').length,1);assert.equal(m.calls.filter(x=>x==='hello').length,2);
 const good=harness({scenario:'present',state:{adapterNoReply:true}});await good.run();assert.equal(good.st.adapterNoReply,false);assert.equal(good.st.chip,false);await good.run();assert.equal(good.st.chip,true);
});
test('dead reader or running task does not trigger USB commands',async()=>{
 const dead=harness({state:{readerAlive:false,adapterNoReply:true}});await dead.run();assert.deepEqual(dead.calls,[]);
 const busy=harness({scenario:'blocked'});await busy.run();assert.deepEqual(busy.calls,[['schedule',undefined]]);
});
test('adapter config only when missing',async()=>{
 const m=harness({scenario:'present',state:{bridgeWaitSession:null}});await m.run();assert.deepEqual(m.calls,['hello','firmware','interface','probe','render']);assert.equal(m.st.chip,true);
 assert.doesNotMatch(app.slice(from,to),/disconnect\(|reopenSsp3Port\(|recoverAutoBridgePort\(/);
});
test('reader end rejects orphan command; manual reopen remains',()=>{
 const reader=app.slice(app.indexOf(' async function readerLoop('),app.indexOf(' function serialize('));
 assert.match(reader,/waiter\.reject\(Error\('USB-Lesekanal beendet\.'\)\)/);
 assert.match(app,/if\(st.port&&st.adapterKind==='bridge'&&!st.readerAlive&&st.adapterNoReply\)return;/);
 assert.match(app,/sensorReconnectButton'\)\.addEventListener\('click',\(\)=>st.adapterNoReply\?reopenSsp3Port\(\)/);
});


test('page startup and USB connect events use silent automatic connection, not manual retry dialogs',()=>{
 assert.match(app,/setTimeout\(\(\)=>auto\(\{background:true\}\)\.catch/);
 assert.match(app,/if\(!st.port&&reconnectSsp3OnUsb\)await auto\(\{background:true\}\)/);
 const begin=app.indexOf(' async function auto('),end=app.indexOf(' function updateADC',begin);
 const source=app.slice(begin,end);
 return (async()=>{
  for(const scenario of ['startup','manual','already-open','busy','attempted','stopped']){
   const port={},st={port:scenario==='already-open'?port:null,adapterKind:'bridge'},calls=[];
   const deps={st,uiReady:true,usbConnectBusy:scenario==='busy',demoEnabled:false,autoReconnectSuppressed:scenario==='stopped',autoOpenAttemptedPort:scenario==='attempted'?port:null,webSerialAvailable:()=>true,navigator:{serial:{getPorts:async()=>[port]}},connect:async(p,o)=>{assert.equal(p,port);calls.push(o.background)},logging:()=>{},show:()=>{}};
   const fn=new Function(...Object.keys(deps),source+';return auto;')(...Object.values(deps));
   await fn({background:scenario!=='manual'});
   assert.deepEqual(calls,scenario==='startup'?[true]:scenario==='manual'?[false]:[],scenario);
  }
 })();
});
test('DIY manual and automatic opening never close and reopen repeatedly on failed handshake',async()=>{
 const begin=app.indexOf(' async function connect(port,'),end=app.indexOf(' async function connectOperation(',begin);
 const source=app.slice(begin,end);
 for(const background of [true,false]){
  const port={},st={port:null,adapterNoReply:false,chip:false},calls=[];
  const deps={st,usbConnectBusy:false,uiReady:true,demoEnabled:false,$:()=>({value:'bridge'}),initialProfilePort:null,autoOpenAttemptedPort:null,connectOperation:async p=>{calls.push('open');st.port=p;st.adapterNoReply=true;},withProgress:async(label,fn,blocking)=>{calls.push('modal');return fn()},disconnect:async()=>{calls.push('close');return true;},owLabBusy:false};
  await new Function(...Object.keys(deps),source+';return connect;')(...Object.values(deps))(port,{background});
  assert.deepEqual(calls,background?['open']:['modal','open']);
 }
});
test('open USB port without confirmed bridge does not claim programmer is connected',()=>{
 const begin=app.indexOf(' function confirmedSensorForUi'),end=app.indexOf(' const runningOperations=',begin);
 const elements=Object.fromEntries(['sensorReconnectBanner','sensorReconnectButton','sensorReconnectMessage','sensorReconnectTitle','sensorAutoReconnectStatus'].map(id=>[id,{}]));
 const st={port:{},adapterKind:'bridge',bridgeBoard:null,chip:false,adapterNoReply:false,readerAlive:true};
 const fn=new Function('st','demoEnabled','autoReconnectEnabled','autoReconnectSuppressed','autoReconnectBusy','$',app.slice(begin,end)+';return renderSensorReconnect;')(st,false,true,false,false,id=>elements[id]);
 fn();assert.equal(elements.sensorReconnectTitle.textContent,'Programmer wird geprüft');assert.match(elements.sensorReconnectMessage.textContent,/noch nicht bestätigt/);
 st.adapterNoReply=true;fn();assert.equal(elements.sensorReconnectTitle.textContent,'USB-Kommunikation nicht bestätigt');
 st.adapterNoReply=false;st.bridgeBoard='ESP32-C3 SuperMini';fn();assert.match(elements.sensorReconnectMessage.textContent,/Warte auf E703.11/);
});
