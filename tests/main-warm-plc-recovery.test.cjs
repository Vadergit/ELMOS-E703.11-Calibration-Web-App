'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8'),C=require('../smart-troubleshooter-core.js');
const P=new Function(source.slice(source.indexOf('const PROTOCOL ='),source.indexOf('\n})();')+6)+';return PROTOCOL;')();
const warm=source.slice(source.indexOf(' async function tryWarmPlcAccess'),source.indexOf(' function startRecoveredPlcMonitor'));
function runWarm(scenario){
 const st={port:{},sessionIndex:1,readerAlive:true,bridgePlcAttempts:[]};const calls=[];
 const simulate=new Function('st','calls','scenario',"let autoReconnectSuppressed=false;const cancelAutoReconnect=()=>{},debugAppend=()=>{},logging=()=>{};const readRegOnce=async reg=>{calls.push(reg);if(scenario==='timeout')throw Error('ESP32 antwortet nicht auf PLC');if(scenario==='no-frame')throw Object.assign(Error('no frame'),{adapterReply:'!BRIDGE PLC_NO_VALID_FRAME'});return scenario==='disabled'?0x6C02:0x6C05;};const readCalibrationUid=async()=>scenario==='wrong'?'000000000000':'0020018A9778';"+warm+";return tryWarmPlcAccess();");
 return {st,calls,result:simulate(st,calls,scenario)};
}
test('warm probe preserves rate and never grants cold-start proof',async()=>{const x=runWarm('valid');assert.equal(await x.result,true);assert.equal(x.st.bridgeWarmAccess.uid,'0020018A9778');assert.equal(x.st.bridgeColdStart,undefined);assert.deepEqual(x.calls,[0x06]);});
test('completed sensor errors permit cold fallback; invalid PLC or UID do not count as success',async()=>{for(const mode of ['disabled','wrong','no-frame'])assert.equal(await runWarm(mode).result,false);});
test('missing prompt blocks further startup commands',async()=>{const x=runWarm('timeout');await assert.rejects(x.result,/antwortet nicht/);assert.equal(x.st.adapterNoReply,true);assert.equal(x.st.programmerConfirmed,false);});
test('exact CM read frame allowlist matches production CRC and never includes NVM programming opcode',()=>{for(const slave of [0x6C,0x7C])for(let i=0;i<64;i++){const cmd=C.cmReadFrame(slave,i);assert.equal(cmd,P.plcWrite(0x4E,0x4C00|i*2,slave));assert.equal(C.referenceCommandAllowed(cmd),false);}assert.throws(()=>C.cmReadFrame(0x6C,64));});
test('explicit new calibration bypasses warm; recovered display read is deferred',()=>{assert.match(source,/const warmEligible=!forceCold/);assert.match(source,/forceCold:!!newCalibrationStart/);assert.match(source,/if\(!ramOnlyRecovery&&!warm&&st\.bridgeCalibrationNvm&&power/);assert.match(source,/if\(st\.psscRamRecovery\|\|st\.bridgeWarmAccess\)logging/);});
test('single-word backup checks UID and returns two identical full images',async()=>{
 const uid='0020018A9778',words=Array.from({length:64},(_,i)=>i===17?0x6C02:i);let index=-1;const written=[];
 const io={pause:async()=>{},note(){},async command(cmd){
  if(cmd.startsWith('PLC 026C4E')){index=parseInt(cmd.slice(14,16),16)/2;written.push(index);return '# PLC FRAME SENT\r\n:\r\n';}
  const reg=parseInt(cmd.slice(8,10),16),h=parseInt(cmd.slice(10,12),16),v=reg===0x38?0x20:reg===0x52?0x18A:reg===0x50?0x9778:reg===0x46?0:words[index];return [v>>8,v&255,P.crc8PLC([reg,h,2,v>>8,v&255])].map(v=>P.hx(v)).join(' ')+'\r\n:\r\n';
 }};
 const r=await C.backupSingles(io,uid,'6C');assert.equal(r.verified,true);assert.equal(r.reads[0][17],'6C02');assert.equal(written.length,128);assert.deepEqual(written.slice(0,5),[17,18,19,63,16]);
 await assert.rejects(C.backupSingles(io,'0020018A9779','6C'),/UID/);
});
