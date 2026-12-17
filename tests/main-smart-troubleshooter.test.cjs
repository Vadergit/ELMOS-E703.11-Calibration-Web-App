const test=require('node:test'),assert=require('node:assert/strict'),C=require('../smart-troubleshooter-core.js');
test('actual baud and valid response are mandatory',()=>{assert.equal(C.parseAccess('# PLC ACCESS ADDR=6C RAM_RECOVERY=0 BAUD=100000\r\n:\r\n').baud,100000);assert.equal(C.parseAccess('!BRIDGE PLC_NO_VALID_FRAME'),null);assert.equal(C.parseAccess('# PLC ACCESS ADDR=6C RAM_RECOVERY=0'),null);assert.equal(C.validUid('000000000000'),false);});
test('healthy reference requires three identical UIDs, never recovery',async()=>{const calls=[];const r=await C.diagnose({note(){},async command(x){calls.push(x);return x.startsWith('PLC_BAUD')?'# PLC BAUD\n:\n':x==='PLC START'?'# PLC ACCESS ADDR=6C RAM_RECOVERY=0 BAUD=100000\n:\n':x==='PLC_UID 100000'?'# E70311 UID=002112345678\n:\n':'# OK\n:\n'}},{cold:true,reference:true});assert.equal(r.uid,'002112345678');assert.equal(calls.filter(x=>x==='PLC_UID 100000').length,3);assert.ok(!calls.some(x=>x.includes('RECOVER')));});
test('Jürg no-edge case is bounded and never claims recovery',async()=>{const calls=[];const r=await C.diagnose({note(){},async command(x){calls.push(x);return x.startsWith('PLC_BAUD')?'# PLC BAUD\n:\n':x==='PLC RX DIAG'?'# RX 100 kBd ADDR=6C GPIO4=1 ECHO=BOTH EDGES=0 RESULT=PLC_NO_VALID_FRAME WORD=0000\n:\n':'!BRIDGE PLC_NO_VALID_FRAME\n:\n'}},{cold:true,lab:true});assert.equal(r.classification,'no-verified-reply');assert.equal(calls.filter(x=>x.startsWith('PLC LAB RUN')).length,C.profiles.length);assert.ok(!calls.some(x=>/NVM ARM|REPAIR|NVM WRITE/.test(x)));});
test('NVM backup fails closed on mismatched UID',async()=>{const r=await C.backup({note(){},async command(){return '# NVM READ BLOCK START=0 COUNT=8 UID=111111111111 WORDS=0000,0000,0000,0000,0000,0000,0000,0000'}},'002112345678');assert.equal(r.verified,false);});
test('without configured power switching no cold or lab commands',async()=>{const calls=[];await C.diagnose({note(){},async command(x){calls.push(x);return '!BRIDGE PLC_NO_VALID_FRAME'}},{cold:false,lab:true});assert.ok(!calls.some(x=>/START|LAB RUN/.test(x)));});

test('Main entry and safe lease are wired',()=>{const fs=require('node:fs'),path=require('node:path');const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');const app=read('app.js'),html=read('index.html');assert.ok(html.includes('data-smart-troubleshooter'));assert.ok(html.includes('smart-troubleshooter-core.js?v=0.7.417'));assert.ok(app.includes('window.ELMOS_SMART_USB=Object.freeze'));assert.ok(app.includes("if(l.kind==='smart-troubleshooter')"));const hook=app.slice(app.indexOf(' // Guided USB troubleshooter:'),app.indexOf(' function recoveryReceive(bytes){'));assert.match(hook,/priorErrors:sessionSnapshot\(\)/);assert.equal((hook.match(/sessionSnapshot\(\)/g)||[]).length,1);assert.ok(hook.includes('NVM DISARM'));assert.ok(!hook.includes('NVM ARM'));assert.ok(hook.includes('st.port.transport===\'ble\''));});

test('failure banner exposes guided troubleshooting only for supported USB and retains export',()=>{
 const fs=require('node:fs'),app=fs.readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8'),html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
 const banner=html.slice(html.indexOf('<div id="sensorReconnectBanner"'),html.indexOf('<div id="browserNotice"'));
 assert.match(banner,/id="sensorReconnectTroubleshooter"[^>]*data-smart-troubleshooter/);
 assert.match(banner,/id="sensorReconnectExport"/);
 const fn=app.slice(app.indexOf(' function smartBannerSupported(){'),app.indexOf(' async function smartPauseForOpen(){'));
 const supported=new Function('st','debugTrace','demoEnabled',fn+'return smartBannerSupported();');
 const st={port:{},readerAlive:true,programmerConfirmed:true,bridgeBoard:'ESP32-C3 SuperMini',iface:'plc',bridgeSinglePin:true};
 const dbg={versionReply:{raw:'# ESP32 v0.41 BLE TEST'}};
 assert.equal(supported(st,dbg,false),true);
 assert.equal(supported({...st,port:{transport:'ble'}},dbg,false),false);
 assert.equal(supported({...st,adapterNoReply:true},dbg,false),false);
 assert.equal(supported({...st,bridgeBoard:'SSP3'},dbg,false),false);
 assert.equal(supported(st,{versionReply:{raw:'# ESP32 v0.42'}},false),false);
 assert.equal(supported(st,dbg,true),false);
 assert.ok(app.includes("!$('smartTroubleshooterDialog')?.open"));
 assert.ok(app.includes("if(pending)await pending.catch"));
});

test('reference command whitelist is strictly read-only',()=>{
 for(const cmd of ['PLC START','PLC ACCESS','PLC RECOVER START','PLC RECOVER','PLC LAB RUN 125000 1500 50 100 0 1 100 0 3','NVM READ BLOCK 0 8','NVM ARM HOST','REPAIR PLAN','PLC 026C06006C0500'])assert.equal(C.referenceCommandAllowed(cmd),false,cmd);
 for(const addr of [0x6C,0x7C])for(const reg of [0x38,0x52,0x50])assert.equal(C.referenceCommandAllowed(C.referenceFrame(addr,reg)),true);
});
test('reference no-response runs only read commands, never startup or recovery',async()=>{
 const calls=[];const r=await C.checkReference({note(){},async command(cmd){calls.push(cmd);return cmd.startsWith('PLC_BAUD')?'# PLC BAUD\r\n:\r\n':'!BRIDGE PLC_NO_VALID_FRAME\r\n:\r\n';}});
 assert.equal(r.uid,null);assert.equal(r.readOnly,true);assert.ok(calls.every(C.referenceCommandAllowed));assert.ok(calls.includes(C.referenceFrame(0x7C,0x38)));
});
test('reference frames and independent reply CRC match production protocol',async()=>{
 const fs=require('node:fs'),path=require('node:path'),source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
 const end=source.indexOf('\n})();');assert.ok(end>0);const start=source.indexOf('const PROTOCOL =');const P=new Function(source.slice(start,end+6)+';return PROTOCOL;')();
 for(const addr of [0x6C,0x7C])for(const reg of [0x38,0x52,0x50])assert.equal(C.referenceFrame(addr,reg),P.plcRead(reg,1,addr));
 const calls=[];const r=await C.checkReference({note(){},async command(cmd){calls.push(cmd);if(cmd.startsWith('PLC_BAUD'))return '# PLC BAUD\r\n:\r\n';if(cmd==='PLC RX DIAG')return '# RX 100 kBd ADDR=6C GPIO4=1 ECHO=BOTH EDGES=10 RESULT=CRC_OK WORD=0800\r\n:\r\n';const reg=[0x38,0x52,0x50].find(x=>cmd===P.plcRead(x,1,0x6C));if(reg===undefined)return '!BRIDGE PLC_NO_VALID_FRAME';const word={56:0x0021,82:0x1234,80:0x5678}[reg];const hi=word>>8,lo=word&255,h=P.crc4([0x6D,reg,0],20),crc=P.crc8PLC([reg,h,2,hi,lo]);return [hi,lo,crc].map(x=>P.hx(x)).join(' ')+'\r\n:\r\n';}});
 assert.equal(r.uid,'002112345678');assert.equal(r.classification,'read-only-reference-confirmed');assert.ok(calls.every(C.referenceCommandAllowed));assert.equal(C.referenceWord('00 21 FF',0x6C,0x38),null);
});
test('main and dev enforce the reference lease and display beta banner',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const redirect=fs.readFileSync(path.join(__dirname,'../dev/index.html'),'utf8');assert.match(redirect,/url=\.\.\/\?dev=1/);assert.match(redirect,/href="\.\.\/\?dev=1"/);
 for(const prefix of ['','dev/']){const a=fs.readFileSync(path.join(__dirname,'../'+prefix+'app.js'),'utf8'),h=fs.readFileSync(path.join(__dirname,'../'+prefix+(prefix?'legacy-index.html':'index.html')),'utf8'),u=fs.readFileSync(path.join(__dirname,'../'+prefix+'smart-troubleshooter.js'),'utf8');assert.match(h,prefix?/id="sensorReconnectTroubleshooter"[^>]*data-smart-troubleshooter[^>]*hidden>Geführte Problemlösung starten \(Beta\)<\/button>/:/id="sensorReconnectTroubleshooter"[^>]*data-smart-troubleshooter[^>]*hidden>Automatische Fehlerbehebung starten \(Beta\)<\/button>/);assert.match(a,/lease\.referenceOnly&&!\(referenceFrame/);assert.match(a,/beginTarget\(\)/);assert.match(u,/C\.checkReference/);assert.match(u,/if\(b\.skipped\|\|b\.cancelled\|\|stop\)/);assert.ok(a.includes("PROTOCOL.plcRead(reg,1,slave)"));assert.ok(!u.includes("report.reference=await C.diagnose"));}
});

test('optional trace uses only v0.41.3, target sensor and safe cleanup',()=>{
 const fs=require('node:fs'),p=require('node:path');
 for(const prefix of ['','dev/']){
  const app=fs.readFileSync(p.join(__dirname,'../'+prefix+'app.js'),'utf8'),ui=fs.readFileSync(p.join(__dirname,'../'+prefix+'smart-troubleshooter.js'),'utf8');
  const fn=app.slice(app.indexOf(' function smartBannerSupported(){'),app.indexOf(' async function smartPauseForOpen(){'));
  const supported=new Function('st','debugTrace','demoEnabled',fn+'return smartBannerSupported();');
  const st={port:{},readerAlive:true,programmerConfirmed:true,bridgeBoard:'ESP32-C3 SuperMini',iface:'plc',bridgeSinglePin:true};
  for(const [version,ok] of [['0.41',true],['0.41.3',true],...(prefix===''?[['0.41.4',true],['0.41.5',true],['0.41.6',true]]:[]),['0.42.0',false],['0.42.1',false],['0.41.2',false]])assert.equal(supported(st,{versionReply:{raw:'ESP32 v'+version}},false),ok);
  assert.match(app,/const traceRun=cmd==='PLC LAB HS RUN 2\\r'.*!lease.referenceOnly/);
  assert.match(app,/l\.traceRun&&\(!l\.traceHeaderSafe\|\|!l\.traceEnd\)/);
  assert.match(ui,/!report\.target\.uid&&!stop&&report\.input\.trace&&traceReady/);
  assert.ok(ui.indexOf("port.beginTarget()")<ui.indexOf("command('PLC LAB HS RUN 2'"));
  assert.ok(!C.referenceCommandAllowed('PLC LAB HS RUN 2'));
  assert.match(ui,/ELMOS-HANDSHAKE-TRACE-v2/);
 }
});

test('promoted baud accepts 125 and 187.5 kBd and reads UID without baud reset',async()=>{
 const fs=require('node:fs'),p=require('node:path'),source=fs.readFileSync(p.join(__dirname,'../app.js'),'utf8'),start=source.indexOf('const PROTOCOL ='),end=source.indexOf('\n})();');const P=new Function(source.slice(start,end+6)+';return PROTOCOL;')();
 for(const rate of [125000,187500]){
  const calls=[];const r=await C.diagnose({note(){},async command(cmd){calls.push(cmd);if(cmd.startsWith('PLC_BAUD'))return '# PLC BAUD\n:\n';if(cmd==='PLC START')return '# PLC ACCESS ADDR=6C RAM_RECOVERY=1 BAUD='+rate+'\n:\n';if(cmd==='PLC RX DIAG')return '# RX '+Math.floor(rate/1000)+' kBd ADDR=6C GPIO4=1 ECHO=BOTH EDGES=12 RESULT=CRC_OK WORD=0800\n:\n';const reg=[0x38,0x52,0x50].find(x=>cmd===P.plcRead(x,1,0x6C));if(reg===undefined)return '!BRIDGE PLC_NO_VALID_FRAME';const word={56:0x0021,82:0x1234,80:0x5678}[reg];return [word>>8,word&255,P.crc8PLC([reg,P.crc4([0x6D,reg,0],20),2,word>>8,word&255])].map(x=>P.hx(x)).join(' ')+'\n:\n';}},{cold:true});
  assert.equal(r.uid,'002112345678');assert.equal(r.access.baud,rate);assert.deepEqual(calls.filter(x=>x.startsWith('PLC_BAUD')),['PLC_BAUD 100000']);assert.ok(!calls.some(x=>x.startsWith('PLC_UID')));
 }
});
test('without power control no PLC ACCESS or other potentially writing startup commands',async()=>{
 const calls=[];await C.diagnose({note(){},async command(x){calls.push(x);return x.startsWith('PLC_BAUD')?'# PLC BAUD\n:\n':'!BRIDGE PLC_NO_VALID_FRAME';}},{cold:false,lab:true});
 assert.ok(calls.every(x=>x==='PLC RX DIAG'||x.startsWith('PLC_BAUD')));assert.ok(!calls.includes('PLC ACCESS'));
});
test('RAM PLC bit and analog startup window are distinguished from stored NVM',()=>{
 const C0=require('../calibration.js'),words=Array(64).fill(0);words[16]=0x0200;words[17]=0x6C02;words[18]=0x4000;words[19]=0x0880;words[21]=1;
 const backup={verified:true,reads:[words.map(x=>x.toString(16).padStart(4,'0'))],integrity:{startup:C0.oneWireStartupStatus(words)}};
 const r=C.cookieAssessment(backup,{verified:true,registers:{'04':0x0200,'06':0x6C05,'08':0x4000,'0A':0x0980,'0E':1}});
 assert.equal(r.classification,'temporary-plc-after-cookie');assert.equal(r.startup.windowLabel,'4 ms');assert.equal(r.temporaryPlc,true);assert.equal(r.physicalAnalogVerified,false);assert.ok(r.comparisons.find(x=>x.name==='CFG_SPI_I2C').different);
});
test('RX evidence distinguishes zero AFE, CRC errors and no edges',()=>{
 const d=result=>C.signalEvidence([{diag:[{edges:result==='PLC_NO_VALID_FRAME'?0:10,result,word:result==='CRC_OK'?'0000':'FFFF'}]}]).classification;
 assert.equal(d('CRC_OK'),'valid-frame-zero-afe');assert.equal(d('PLC_BAD_CRC'),'crc-error');assert.equal(d('PLC_NO_VALID_FRAME'),'no-response-edges');
 assert.equal(C.signalEvidence([]).classification,'no-rx-evidence');
});

test('cookie profile study ranks repeated verified trials without NVM commands',async()=>{
 const uid='002112345678',calls=[];let clock=0;
 const r=await C.studyCookieProfiles({note(){},now:()=>clock,async command(cmd){calls.push(cmd);clock+=cmd.includes('125000 1500 50 1000')?10:100;return '# LAB RUN ID=1 PASS=1 FIRST=1 LATE=1 IDENTITY=1 UID='+uid+' LIVE=5 NVM_WRITES=0\n:\n';}},uid);
 assert.equal(r.verified,true);assert.equal(calls.length,C.profiles.length*3);assert.equal(r.bestObserved.passed,3);assert.ok(calls.every(c=>c.startsWith('PLC LAB RUN ')));
 await assert.rejects(()=>C.studyCookieProfiles({note(){},async command(){return '# LAB RUN ID=1 PASS=1 IDENTITY=1 UID=002199995678 LIVE=5 NVM_WRITES=0';}},uid),/Andere Sensor-UID/);
});

 test('malformed RAM recovery flag rejected and unexpected UID stops starts',async()=>{assert.equal(C.parseAccess('# PLC ACCESS ADDR=6C BAUD=100000\n:\n'),null);const calls=[];await assert.rejects(()=>C.diagnose({note(){},async command(x){calls.push(x);return x.startsWith('PLC_BAUD')?'# PLC BAUD\n:\n':x==='PLC START'?'# PLC ACCESS ADDR=6C RAM_RECOVERY=0 BAUD=100000\n:\n':x==='PLC_UID 100000'?'# E70311 UID=002199995678\n:\n':'# OK\n:\n';}},{cold:true,expectedUid:'002112345678'}),/Unerwartete Sensor-UID/);assert.equal(calls.filter(x=>x==='PLC START').length,1);assert.ok(!calls.some(x=>x.includes('RECOVER')));});
 test('profile study rejects syntactically valid but impossible UID',async()=>{await assert.rejects(()=>C.studyCookieProfiles({},'123456789ABC'),/ungültig/);});

test('Main Smart USB hands off to exclusive R5 only after current safety gates, without automatic repair',()=>{
 const fs=require('node:fs'),p=require('node:path'),read=n=>fs.readFileSync(p.join(__dirname,'..',n),'utf8');
 const a=read('app.js'),u=read('smart-troubleshooter.js'),r=read('recovery.html');
 const gate=a.slice(a.indexOf(' function smartR5Eligibility'),a.indexOf(' function smartResumeAfterClose'));
 assert.match(gate,/hasUnresolvedNvmJournal/);assert.match(gate,/recoveryEligibility\(\)/);assert.match(gate,/shouldConfirmPageLeave/);assert.match(gate,/st.sensorPowerEnabled/);
 assert.ok(gate.indexOf('openSscRecovery()')<gate.indexOf("$('smartTroubleshooterDialog').close()"));
 const handoff=u.slice(u.indexOf('function openR5'),u.indexOf('function ask'));
 assert.match(handoff,/window.confirm/);assert.match(handoff,/consent/);assert.match(handoff,/host\(\).openR5/);assert.doesNotMatch(handoff,/command\(|REPAIR PLAN|REPAIR START/);
 assert.match(r,/uid===hostBridge\?\.forbiddenUid\?\.\(\)/);assert.match(a,/command.split\(' '\)\[1\]===smartR5ReferenceUid/);
});


test('Smart USB offer is compatibility-gated; only manual failures retain it during work',async()=>{
 const fs=require('node:fs'),p=require('node:path'),app=fs.readFileSync(p.join(__dirname,'../app.js'),'utf8');
 const render=app.slice(app.indexOf(' let manualSensorReinitFailedSession='),app.indexOf(' const runningOperations=[];'));
 const wrapper=app.slice(app.indexOf(' async function reinitializeSensorFromBanner(){'),app.indexOf(' async function reinitializeSensorOperation('));
 const fixture=new Function('firmwareOK',`
 const st={port:{},sessionIndex:1,bridgeBoard:'ESP32-C3 SuperMini',adapterKind:'bridge',readerAlive:true,programmerConfirmed:true,iface:'plc',bridgeSinglePin:true,chip:false};
 const nodes=Object.fromEntries(['sensorReconnectBanner','sensorReconnectButton','sensorReconnectMessage','sensorAutoReconnectStatus','sensorReconnectTroubleshooter'].map(id=>[id,{}]));
 let autoReconnectSuppressed=false; const debugTrace={bridgeInfo:{capabilities:[]}};
 const $=id=>nodes[id],demoEnabled=false,autoReconnectEnabled=true,stabilityReconnectHold=false,programmerBusy=false,usbConnectBusy=false,postConnectProfileBusy=false;
 let autoReconnectBusy=false,attempt=async()=>{};
 const plcNoEdgeHoldActive=()=>false,programmerAwaitingFirmware=()=>false,recoveryBlocked=()=>false,smartBannerSupported=()=>firmwareOK,activeTransportLabel=()=>'USB',confirmedSensorForUi=()=>!!st.chip&&(!autoReconnectBusy||!!st.uid?.hex);
 const cancelAutoReconnect=()=>{},scheduleAutoReconnect=()=>{},reinitializeSensor=()=>attempt(),reopenSsp3Port=async()=>{};
 const renderStatus=()=>renderSensorReconnect();
 ${render}
 ${wrapper}
 return {st,nodes,render:renderSensorReconnect,click:reinitializeSensorFromBanner,setAttempt:f=>attempt=f,setAuto:v=>autoReconnectBusy=v,failedSession:()=>manualSensorReinitFailedSession,stop:()=>{sensorSearchStopSession=st.sessionIndex;}};
 `);
 for(const supported of [true,false]){
  const x=fixture(supported),button=x.nodes.sensorReconnectTroubleshooter;
  x.render();assert.equal(button.hidden,!supported);assert.equal(x.failedSession(),null);
  x.setAuto(true);x.render();assert.equal(button.hidden,!supported);assert.equal(x.failedSession(),null);
  x.setAttempt(async()=>{x.render();assert.equal(button.hidden,true);assert.equal(Boolean(button.disabled),true);});
  await x.click();assert.equal(button.hidden,!supported);assert.equal(Boolean(button.disabled),!supported);assert.equal(x.failedSession(),1);
  x.st.chip=true;x.st.uid=null;x.render();assert.equal(button.hidden,!supported);assert.equal(x.failedSession(),1);
  x.st.chip=false;x.setAuto(false);x.st.reinitRunning=true;x.render();
  assert.equal(button.hidden,!supported);assert.equal(Boolean(button.disabled),true);
  x.st.reinitRunning=false;x.st.chip=true;x.st.uid={hex:'002112345678'};x.render();assert.equal(x.failedSession(),null);
  x.st.chip=false;x.st.uid=null;x.st.reinitRunning=true;x.render();assert.equal(button.hidden,true);
  x.st.reinitRunning=false;x.setAttempt(async()=>{});await x.click();assert.equal(button.hidden,!supported);assert.equal(x.failedSession(),1);
  x.st.sessionIndex++;x.st.reinitRunning=true;x.render();assert.equal(button.hidden,true);assert.equal(x.failedSession(),null);
  x.st.reinitRunning=false;x.render();assert.equal(button.hidden,!supported);
  x.stop();x.render();assert.equal(button.hidden,true);
  await x.click();assert.equal(button.hidden,!supported);
  x.st.port={transport:'ble'};x.render();assert.equal(button.hidden,true);
 }
 const x=fixture(true);x.setAttempt(async()=>{x.st.chip=true;x.st.uid={hex:'002112345678'};});await x.click();
 x.st.chip=false;x.st.uid=null;x.st.reinitRunning=true;x.render();assert.equal(x.nodes.sensorReconnectTroubleshooter.hidden,true);assert.equal(x.failedSession(),null);
 const cancelled=fixture(true);cancelled.setAttempt(async()=>{cancelled.stop();});await cancelled.click();
 assert.equal(cancelled.failedSession(),null);assert.equal(cancelled.nodes.sensorReconnectTroubleshooter.hidden,true);
});

test('Main Smart USB handshake accepts real V41.4 reply only with paced capability',async()=>{
 const fs=require('node:fs'),p=require('node:path'),s=fs.readFileSync(p.join(__dirname,'../smart-troubleshooter.js'),'utf8');
 const line=s.split('\n').find(l=>l.includes("const v=await command('.VERSION'),caps=await command('BRIDGE_INFO')"));
 assert.ok(line);
 const check=new Function('command','return (async()=>{'+line+';return versionMatch[0];})()');
 const base='# E70311-BRIDGE V1 CAPS=PLC_GPIO4_IO,PLC_RX_DIAG,RECOVERY_R5_EXPLICIT';
 const fixture=(ver,caps=base)=>cmd=>Promise.resolve(cmd==='.VERSION'?'# ESP32-C3 SuperMini ELMOS PLC/I2C bridge v'+ver+' R5 PACED TEST\r\n:\r\n':caps+'\r\n:\r\n');
 assert.equal(await check(fixture('0.41.4',base+',R5_PACED_USB_V1')),'v0.41.4');
 assert.equal(await check(fixture('0.41.5',base+',R5_PACED_USB_V1,R5_USB_DRAIN_V1')),'v0.41.5');
 assert.equal(await check(fixture('0.41.6',base+',R5_PACED_USB_V1,R5_USB_DRAIN_V1,R5_RECORDS_CRC_V1')),'v0.41.6');
 await assert.rejects(check(fixture('0.41.6',base+',R5_PACED_USB_V1,R5_USB_DRAIN_V1')),/Firmware oder Fähigkeiten/);
 await assert.rejects(check(fixture('0.41.5',base+',R5_PACED_USB_V1')),/Firmware oder Fähigkeiten/);
 assert.equal(await check(fixture('0.41')),'v0.41');
 assert.equal(await check(fixture('0.41.3')),'v0.41.3');
 for(const ver of ['0.41.2','0.41.40','0.42.1'])await assert.rejects(check(fixture(ver,base+',R5_PACED_USB_V1')),/Firmware oder Fähigkeiten/);
 await assert.rejects(check(fixture('0.41.4')),/Firmware oder Fähigkeiten/);
 await assert.rejects(check(fixture('0.41.4',base.replace('PLC_RX_DIAG','PLC_RX_DIAG_FAKE')+',R5_PACED_USB_V1')),/Firmware oder Fähigkeiten/);
 assert.match(s,/const traceReady=\/\\bv0\\.41\\.3\\b/);
});
