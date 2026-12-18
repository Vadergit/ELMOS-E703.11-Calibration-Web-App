'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const app=read('app.js'),html=read('index.html'),fw=read('firmware/esp32c3_performance_v0419/esp32c3_performance_v0419.ino');
test('performance module loads before app and correct version is selected',()=>{const v=html.match(/data-app-version="(0\.7\.\d+)"/)?.[1];assert.ok(v);assert.ok(html.includes('E703.11 · PSSC · v'+v));const core=html.indexOf('performance-core.js'),app=html.indexOf('app.js?v='+v);assert.ok(core>=0&&app>core);});
test('cache is limited to display and manual refresh uses live reads',()=>{assert.match(app,/displayOnly&&read===readReg/);assert.match(app,/perf\.generation\(\)!==epoch/);const openBridge=app.slice(app.indexOf(' async function openBridgeCalculatorRam('),app.indexOf(' async function readBridgeCalculationRam('));assert.match(openBridge,/await readBridgeCalculationRam\(false\)/);assert.match(app,/async function readBridgeCalculationRam\(allowCache=false\)/);const expert=read('expert.js'),openOverview=expert.slice(expert.indexOf(' async function openOverviewRam('),expert.indexOf(' const expandedEEPROM='));assert.match(openOverview,/return readOverviewRam\(true,false\)/);assert.match(expert,/async function readOverviewRam\(internal=false,allowCache=false\)/);assert.match(app,/perf\.invalidate\(\);cancelIdleProfile\(\);st\.reinitRunning/);});
test('USB fast paths have separate advertised capabilities and do not change program readback',()=>{assert.match(app,/perfUsbFeature\('RAM_READ_BATCH_USB_V1'/);assert.match(app,/perfUsbFeature\('AFE_SAMPLE_SERIES_USB_V1'/);assert.match(fw,/RAM_READ_BATCH_USB_V1/);assert.match(fw,/AFE_SAMPLE_SERIES_USB_V1/);assert.match(fw,/nvmReadTransportCurrent\(peer\)\|\|nvmArmed/);assert.match(app,/const readOriginal=\(\)=>readProgramNvmImage/);assert.match(app,/originalRead\.some\(\(v,i\)=>v!==initial\[i\]\)/);});
test('NVM cache reuse has nine physical checks and subsequent full RAM comparison',()=>{assert.match(app,/for\(const i of \[0,1,15,16,17,18,19,20,63\]\)/);assert.match(app,/if\(!freshCalibrationRamMatches\(words,ram,pairs/);assert.match(app,/NVM DISARM/);assert.match(app,/CAL\.crc16\(words\)/);});

test('USB batching opt-in only and never during NVM backup; BLE path independent',()=>{assert.match(app,/new URLSearchParams\(location.search\).get\(flag\)==='1'&&st.ramWriteScope!=='backup'/);assert.match(app,/st.port\?\.transport==='ble'\|\|\(perfUsbFeature/);});
test('restart only reuses fresh RAM-initialization proof, retains full backup fallback',()=>{const s=app.slice(app.indexOf(' async function prepareNewCalibration('),app.indexOf(' async function prepareNextSensor('));assert.match(s,/await reinitializeSensor\(\{newCalibrationStart:path\}\)/);assert.match(s,/hasCurrentNvmBackup\(\)&&st.nvmBackupProof\?\.source==='ram-initialization'/);assert.match(s,/if\(await readCalibrationUid\(\)!==priorUid\|\|!hasCurrentNvmBackup\(\)\)throw Error/);assert.match(s,/else\{\s*st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;\s*if\(!await nvmScan/);assert.match(app,/const readOriginal=\(\)=>readProgramNvmImage/);});

test('first-calibration startup proof permits exactly the mandatory AFE activation without second restart',()=>{const start=app.indexOf(' function freshCalibrationRamMatches('),end=app.indexOf(' async function tryReuseCalibrationStart(',start);const matches=new Function(app.slice(start,end)+';return freshCalibrationRamMatches')();const words=Array(64).fill(0);const pairs=[[0x1C,28],[4,16],[14,21]];const ram={28:0x0800,4:2,14:1};assert.equal(matches(words,ram,pairs,()=>false,true,true),true);assert.equal(matches(words,ram,pairs,()=>false,true,false),false);assert.equal(matches(words,{...ram,28:0x0801},pairs,()=>false,true,true),false);assert.match(app,/const firstProof=bridgeColdStartVerified\(\)&&st.bridgeColdStart\?\.first===true&&hasCurrentNvmBackup\(\)/);assert.match(app,/if\(!reusedRam\)\{[\s\S]*?await reinitializeSensor\(\{newCalibrationStart:path\}\)/);});

test('native PLC benchmark is explicit, verifies full block CRC against independent reads, never changes NVM',()=>{const s=app.slice(app.indexOf(' async function nativePlcBenchmark('),app.indexOf(' window.ELMOS_PERFORMANCE='));assert.match(s,/PLC_NATIVE_READ_LAB_V1/);assert.match(s,/single.push\(await readReg/);assert.match(s,/P\.crc8PLC/);assert.match(s,/values.some\(\(v,i\)=>v!==single\[i\]\)/);assert.match(s,/perfNativeTest/);assert.doesNotMatch(s,/writeReg\(|NVM ARM|nvmWrite/);assert.match(html,/id="perfNativeTest"/);});

test('native PLC firmware with NVM capabilities supports complete calibration without bypassing write gates',()=>{
 const start=app.indexOf(' function nvmTransportSupported('),end=app.indexOf(' function i2cNvmStartupBlock(',start);
 const gate=new Function('st','debugTrace','i2cNvmSupported',app.slice(start,end)+';return nvmTransportSupported()');
 const state={adapterKind:'bridge',iface:'plc',bridgeGenericRam:true,bridgeUserNvm:true,bridgeCalibrationNvm:true,bridgeReadOnly:false};
 const info={bridgeInfo:{capabilities:['PLC_NATIVE_READ_LAB_V1']}};
 assert.equal(gate(state,info,()=>false),true);
 for(const k of ['bridgeGenericRam','bridgeUserNvm','bridgeCalibrationNvm','bridgeReadOnly'])assert.equal(gate({...state,[k]:k==='bridgeReadOnly'},info,()=>false),false);
 assert.equal(gate({...state,iface:'i2c'},info,()=>true),true);
 assert.equal(gate({...state,iface:'i2c'},info,()=>false),false);
 assert.equal(gate({...state,adapterKind:'ssp3'},{bridgeInfo:{capabilities:[]}},()=>false),true);
 assert.match(app,/NVM ARM FIRST/);assert.match(app,/NVM ARM HOST/);
 assert.match(app,/if\(c.index<16\|\|c.index>63\)throw Error\('Werksbereich gesperrt'\)/);
});

test('blank first calibration reuses the recorded physical startup attempt without PLC START',()=>{const s=app.slice(app.indexOf(' async function initializeConnectedBlankForCalibration('),app.indexOf(' function resetNewCalibrationReference'));assert.match(s,/c\.port!==port\|\|c\.session!==session\|\|c\.uid!==uid/);assert.match(s,/blankPowerStartAcknowledged/);assert.match(s,/await readCalibrationUid\(\)!==uid/);assert.match(s,/initializeMeasurement:true,expectedUid:uid,onPhase/);assert.match(s,/hasCurrentNvmBackup\(\)/);assert.doesNotMatch(s,/await reinitializeSensor|st\.bridgeColdStart=/);assert.match(app,/if\(!reusedRam\)\{\s*reusedRam=await initializeConnectedBlankForCalibration/);});

test('fast NVM timing restricted to native lab blank read, repeats conservative, full CRC and bounded fallback',()=>{const s=app.slice(app.indexOf(' async function startRamMeasurementOperation('),app.indexOf(' async function probePlcAddresses('));assert.match(s,/nvmWaitIdle\(1200,fast\?0:12,fast\?3:15,read\)/);assert.match(s,/fastRead=esp32Blank&&port.transport!=='ble'/);assert.match(s,/CAL.crc16\(words\)!==words\[63\]\|\|CAL.crc8\(words\)/);assert.match(s,/await readWord\(i,false\)!==words\[i\]/);assert.match(s,/if\(!fastRead\|\|error.code!=='NVM_READ_VERIFY'\)throw error/);assert.match(s,/words=await readCheckedOriginal\(false\)/);assert.ok(s.indexOf('words=await readCheckedOriginal(false)')<s.indexOf('await send(0x22,0x7BBA)'));assert.match(app,/await maintWrite\(0x4E,0x4C00\|addr\);await nvmWaitIdle\(12000,12,15,read\)/);});

test('firmware blank handoff is positive only for a complete normal switched start',()=>{
 const start=app.indexOf(' function blankFirmwareHandoff('),end=app.indexOf(' let performanceBlankAccess',start);
 const parse=new Function(app.slice(start,end)+';return blankFirmwareHandoff')();
 const reply='# PLC_BLANK_AFE CRC_OK UID=0020018A9778 BAUD=100000 HOST_RAM_INIT_REQUIRED=1 NVM_ARMED=0 NVM_WRITES=0\r\n!BRIDGE PLC_NO_VALID_FRAME\r\n';
 const base={command:'PLC START',recover:false,vddSwitchConfigured:true,requestedBaud:100000,startReply:reply};
 assert.deepEqual(parse(base),{uid:'0020018A9778',baud:100000});
 for(const change of [{command:'PLC ACCESS'},{recover:true},{vddSwitchConfigured:false},{requestedBaud:25000},{startReply:'!BRIDGE PLC_NO_VALID_FRAME'},{startReply:reply.replace('NVM_ARMED=0','NVM_ARMED=1')},{startReply:reply.replace('0020018A9778','002000000000')},{startReply:reply+'!BRIDGE PLC_BAD_CRC\n'},{startReply:reply+reply}])assert.equal(parse({...base,...change}),null);
});
test('blank handoff skips diagnostic roundtrip but requires real CRC register and UID proof',()=>{
 const access=app.slice(app.indexOf(' const attemptAccess=async'),app.indexOf(' let found=false,earlyRecoveryTried=false;'));
 assert.ok(access.indexOf('if(blankFirmwareHandoff(attempt))')<access.indexOf('await noteBridgeRx(attempt)'));
 const blank=app.slice(app.indexOf(' async function startEsp32BlankSensor('),app.indexOf(' const bridgeV2LegacyI2c='));
 assert.match(blank,/afe!==0\|\|!\(cfg&4\)\|\|P\.plcAddressFromConfig/);
 assert.match(blank,/handoff&&uid!==handoff\.uid/);
 assert.ok(blank.indexOf('await readCalibrationUid(readEsp32StartupRegister)')<blank.indexOf("source:'host-register-read'"));
 assert.match(blank,/NVM VERIFY FIRST/);
 const detect=app.slice(app.indexOf(' async function detect('),app.indexOf(' async function recoverOneWireStartup('));
 assert.match(detect,/const s=g\?P\.sign16\(await readReg\(0x2A\)\):null/);
 assert.match(detect,/await readCalibrationUid\(\)!==uid/);
 const prepare=app.slice(app.indexOf(' async function prepareNewCalibration('),app.indexOf(' async function prepareNextSensor('));
 assert.match(prepare,/st\.afe===0&&!draft&&!st\.nvmDone&&!st\.calStaged&&!st\.calfit&&!st\.calpoints\.length&&blankFirmwareHandoff\(c\.attempt\)/);
 assert.match(prepare,/Kein automatischer Neustart; Verbindungsdiagnose prüfen/);
 assert.match(prepare,/await reinitializeSensor\(\{newCalibrationStart:path\}\)/);
});

test('series ID is opt-in, preserves existing IDs, reserves until verified boot and never wraps',()=>{
 const start=app.indexOf(' function seriesIdState('),end=app.indexOf(' function resetNvmUserId(',start);
 const storage=new Map(),api=new Function('lsGet','lsSet','logging',app.slice(start,end)+';return {seriesIdState,saveSeriesIdState,proposedSeriesId,reserveSeriesId,releaseSeriesId,completeSeriesId}')(
  k=>storage.get(k), (k,v)=>storage.set(k,v),()=>{});
 const uid='0020018A9778',other='002000FDBF96',image=Array(64).fill(0);image[30]=8;
 assert.equal(api.proposedSeriesId(api.seriesIdState(),0,uid),undefined);
 api.saveSeriesIdState({enabled:true,next:8,pending:null});
 assert.equal(api.proposedSeriesId(api.seriesIdState(),0,uid),8);
 assert.equal(api.proposedSeriesId(api.seriesIdState(),23,uid),23);
 assert.equal(api.reserveSeriesId(uid,9),false);
 assert.equal(api.reserveSeriesId(uid,8),true);
 assert.equal(api.reserveSeriesId(uid,8),false);
 assert.equal(api.proposedSeriesId(api.seriesIdState(),0,other),undefined);
 assert.equal(api.completeSeriesId({id:other,calibration:true,words:image}),false);
 assert.equal(api.completeSeriesId({id:uid,calibration:false,words:image}),false);
 assert.equal(api.seriesIdState().next,8);
 api.releaseSeriesId(uid);assert.equal(api.seriesIdState().pending,null);
 assert.equal(api.reserveSeriesId(uid,8),true);
 assert.equal(api.completeSeriesId({id:uid,calibration:true,words:image}),true);
 assert.equal(api.seriesIdState().next,9);
 assert.equal(api.completeSeriesId({id:uid,calibration:true,words:image}),false);
 api.saveSeriesIdState({enabled:true,next:65535,pending:null});
 image[30]=65535;api.reserveSeriesId(uid,65535);
 assert.equal(api.completeSeriesId({id:uid,calibration:true,words:image}),true);
 assert.equal(api.seriesIdState().next,65536);
 assert.equal(api.proposedSeriesId(api.seriesIdState(),0,other),undefined);
});
test('serial counter changes only after final boot proof, not after an unsuccessful write',()=>{
 const program=app.slice(app.indexOf(' async function nvmProgramOperation('),app.indexOf(' async function postBootCheck('));
 assert.ok(program.indexOf('reserveSeriesId(id,modified[30])')<program.indexOf('const armCommand='));
 assert.match(program,/if\(!tempOnly&&!restoring&&!outputOnly&&!alarmOnly\)seriesIdReserved=reserveSeriesId/);
 assert.match(program,/if\(seriesIdReserved&&!chipProgrammingStarted\)/);
 assert.doesNotMatch(program,/completeSeriesId\(expected\)/);
 const boot=app.slice(app.indexOf(' async function postBootCheckOperation('),app.indexOf(' function syncPointNames('));
 assert.ok(boot.indexOf('st.postBootProof={port:st.port,session:st.sessionIndex,uid:expected.id}')<boot.indexOf('completeSeriesId(expected)'));
 assert.match(html,/id="seriesIdEnabled"/);assert.match(html,/id="seriesIdNext"/);
 const guided=read('guided.js');
 assert.match(guided,/moveId\('seriesIdControls','gwSeriesIdHost'\)/);
 assert.match(guided,/saveCompletedSensorPreset\(\$\('gwCompletedPresetName'\).value,plan\)/);
 assert.match(app,/entries\.some\(p=>p.label===name\)/);
});

test('v0.41.10 guided diagnosis admits the actual capability set and R5 uses CRC records',()=>{
 const smart=read('smart-troubleshooter.js'),recovery=read('recovery.html');
 const gate=smart.split('\n').find(l=>l.includes('const versionMatch=v.match('));
 const source=gate.slice(gate.indexOf('const versionMatch=')); 
 const parse=new Function('v','caps',source+';return versionMatch[0];');
 const caps='CAPS=PLC_GPIO4_IO,PLC_RX_DIAG,R5_PACED_USB_V1,R5_USB_DRAIN_V1,R5_RECORDS_CRC_V1,NVM_READ_BLOCK_USB_V1';
 assert.equal(parse('# bridge v0.41.10 NATIVE PLC LAB',caps),'v0.41.10');
 assert.equal(parse('# bridge v0.41.9 PERFORMANCE DEV',caps),'v0.41.9');
 assert.equal(parse('# bridge v0.41.3','CAPS=PLC_GPIO4_IO,PLC_RX_DIAG'),'v0.41.3');
 assert.throws(()=>parse('# bridge v0.41.10',caps.replace(',R5_RECORDS_CRC_V1','')),/Firmware/);
 assert.throws(()=>parse('# bridge v0.41.100',caps),/Firmware/);
 assert.match(smart,/const recoverySingles=\['v0.41.6','v0.41.9','v0.41.10','v0.41.11'\]/);
 const start=app.indexOf(' function smartEligibility('),end=app.indexOf(' async function acquireSmartTroubleshooter(',start);
 const eligibility=new Function('st','demoEnabled','debugTrace','hasUnresolvedNvmJournal','programmerBusy','recoveryBlocked','recoveryNeedsRefresh','recoveryBusy','shouldConfirmPageLeave',app.slice(start,end)+';return smartEligibility()');
 const state={port:{transport:'usb'},readerAlive:true,programmerConfirmed:true,bridgeBoard:'ESP32-C3 SuperMini',iface:'plc',bridgeSinglePin:true};
 assert.equal(eligibility(state,false,{versionReply:{raw:'# bridge v0.41.10'}},()=>false,false,()=>false,false,()=>false,()=>false),'');
 assert.match(app,/recordMode:debugTrace\.bridgeInfo\?\.capabilities\?\.includes\('R5_RECORDS_CRC_V1'\)===true/);
 assert.match(app,/context:\{smartRecovery:lease\.smart,recordMode:lease\.recordMode,paced:lease\.paced/);
 assert.match(recovery,/recordMode=p\.context\?\.recordMode===true/);
 assert.match(recovery,/recordVerifier=createR5RecordVerifier\(smartRecovery\?79:71\)/);
 assert.match(recovery,/if\(!embedded\|\|!hostBridge\?\.eligibility\)return \{allowed:false/);
 assert.match(recovery,/if\(recordMode\|\|phase!=='search'/);
});

test('electrical diagnosis distinguishes missing TX high, receiver silence and decoder mismatch',()=>{
 const mod={exports:{}};new Function('module',read('smart-troubleshooter-core.js'))(mod);
 const parse=mod.exports.parseElectrical;
 const make=(highMiss=0,lowMiss=0,rx=0,legacy='NO_FRAME',native='NO_FRAME')=>{
  const probe='# ELECTRIC PROBE BAUD=100000 ADDR=6C WINDOW_BITS=192 TX_HI_EXPECT=32 TX_LO_EXPECT=32 TX_HI_SEEN='+(32-highMiss+lowMiss)+' TX_LO_SEEN='+(32+highMiss-lowMiss)+' TX_HI_MISS='+highMiss+' TX_LO_MISS='+lowMiss+' RX_EDGES='+rx+' LEGACY='+legacy+' NATIVE='+native+' LEGACY_WORD=0020 NATIVE_WORD=0020';
  return '# ELECTRIC BEGIN COLD=1\n'+Array(8).fill(probe).join('\n')+'\n# ELECTRIC END NVM_WRITES=0 VDD_MEASURED=0';
 };
 assert.equal(parse(make(32)).classification,'tx-high-not-observed');
 assert.equal(parse(make(0,32)).classification,'tx-low-not-observed');
 assert.equal(parse(make()).classification,'tx-confirmed-no-rx');
 assert.equal(parse(make(0,0,40)).classification,'rx-edges-unverified');
 assert.equal(parse(make(0,0,40,'NO_FRAME','CRC_OK')).classification,'decoder-disagreement');
 assert.equal(parse(make(0,0,40,'CRC_OK','CRC_OK')).classification,'crc-valid-frame');
 assert.equal(parse(make().split('\n').slice(0,-1).join('\n')).complete,false);
 assert.equal(parse(make()).physicalVddVerified,false);
 assert.match(app,/context\.capabilities\.includes\('PLC_ELECTRIC_DIAG_V1'\)/);
 assert.match(app,/!lease\.referenceOnly&&context\.capabilities\.includes\('PLC_ELECTRIC_DIAG_V1'\)/);
 assert.match(read('recovery.html'),/electricalEvidence:electricalEvidence\(\)/);
 const firmware=read('firmware/esp32c3_electric_diag_v04111/esp32c3_electric_diag_v04111.ino');
 assert.match(firmware,/v0\.41\.11 ELECTRIC DIAG DEV/);
 assert.match(firmware,/PLC_ELECTRIC_DIAG_V1/);
 assert.match(firmware,/if\(i2cMode\|\|nvmArmed\|\|!plc::singlePin\)/);
 const header=read('firmware/esp32c3_electric_diag_v04111/recovery_lab.h');
 assert.match(header,/electricalScan\(true,true\)/);
 assert.match(header,/electricalProbe\(baud,slave,192\)/);
 assert.match(header,/plc::decodeNative/);
 assert.match(read('firmware/esp32c3_electric_diag_v04111/plc_read.h'),/electrical->sample\(!one,/);
});
