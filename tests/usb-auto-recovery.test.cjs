'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const from=app.indexOf(' async function attemptAutoReconnect(){'),to=app.indexOf(' const HELP=',from);
test('dead bridge reader and failed USB handshake actually attempt same-port recovery, not an endless no-op',async()=>{
 for(const scenario of ['reader-ended','handshake-failed','cooldown','blocked','healthy']){
  const port={},st={port,sessionIndex:7,adapterKind:'bridge',readerAlive:scenario!=='reader-ended',adapterNoReply:scenario==='handshake-failed'||scenario==='cooldown',chip:false,uid:null,autoUsbReopenAt:scenario==='cooldown'?Date.now():0};
  let recovered=0,initialized=0,scheduled=0;
  const deps={st,mayAutoReconnect:()=>true,autoReconnectBlocked:()=>scenario==='blocked',renderStatus:()=>{},logging:()=>{},stopLive:()=>{},scheduleAutoReconnect:()=>scheduled++,firmware:async()=>{},selectChipInterface:async()=>{},bridgeHello:async()=>true,connectBridgeChip:async()=>{initialized++;st.chip=true;st.uid={hex:'uid'}},recoverAutoBridgePort:async(p,s)=>{assert.equal(p,port);assert.equal(s,7);recovered++;},autoReconnectBusy:false,autoReconnectAttempts:0,autoReconnectLastAt:0,autoReconnectLastError:''};
  await new Function(...Object.keys(deps),app.slice(from,to)+';return attemptAutoReconnect;')(...Object.values(deps))();
  assert.equal(recovered,['reader-ended','handshake-failed'].includes(scenario)?1:0,scenario);
  assert.equal(initialized,scenario==='healthy'?1:0,scenario);
  assert.equal(scheduled,scenario==='healthy'?0:1,scenario);
 }
});
test('automatic reopen respects operation lock and manual disconnect, and uses only the existing port',async()=>{
 const begin=app.indexOf(' async function recoverAutoBridgePort('),end=app.indexOf(' async function reopenSsp3Port()',begin);
 for(const scenario of ['normal','blocked','manual-stop','wrong-session','sensor-present','close-failed']){
  const port={},st={port,sessionIndex:4,adapterKind:'bridge',chip:scenario==='sensor-present',closing:false,readerAlive:true};
  let enabled=true,closed=0,opened=0;
  const deps={st,mayAutoReconnect:()=>enabled,autoReconnectBlocked:()=>scenario==='blocked',debugValue:x=>x,debugTrace:{},logging:()=>{},cancelAutoReconnect:()=>{},disconnect:async()=>{closed++;if(scenario==='close-failed')return false;st.port=null;if(scenario==='manual-stop')enabled=false;return true;},connect:async(p,o)=>{assert.equal(p,port);assert.deepEqual(o,{background:true});opened++;st.port=p;},debugLimit:100,debugEventLimit:100};
  await new Function(...Object.keys(deps),app.slice(begin,end)+';return recoverAutoBridgePort;')(...Object.values(deps))(port,scenario==='wrong-session'?3:4);
  assert.equal(opened,scenario==='normal'?1:0,scenario);
  assert.equal(closed,['normal','manual-stop','close-failed'].includes(scenario)?1:0,scenario);
 }
});
test('reader termination rejects pending command and schedules recovery; background connect does not open a modal',()=>{
 const reader=app.slice(app.indexOf(' async function readerLoop('),app.indexOf(' function serialize('));
 assert.match(reader,/waiter\.reject\(Error\('USB-Lesekanal beendet\.'\)\)/);
 assert.match(reader,/scheduleAutoReconnect\(1600\)/);
 assert.match(app,/result=background\?await connectOperation\(port\):await withProgress/);
});
