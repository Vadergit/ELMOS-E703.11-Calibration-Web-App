const test=require('node:test'),assert=require('node:assert/strict'),C=require('../dev/smart-troubleshooter-core.js');
test('actual baud and valid response are mandatory',()=>{assert.equal(C.parseAccess('# PLC ACCESS ADDR=6C RAM_RECOVERY=0 BAUD=100000\r\n:\r\n').baud,100000);assert.equal(C.parseAccess('!BRIDGE PLC_NO_VALID_FRAME'),null);assert.equal(C.parseAccess('# PLC ACCESS ADDR=6C RAM_RECOVERY=0'),null);assert.equal(C.validUid('000000000000'),false);});
test('healthy reference requires three identical UIDs, never recovery',async()=>{const calls=[];const r=await C.diagnose({note(){},async command(x){calls.push(x);return x.startsWith('PLC_BAUD')?'# PLC BAUD\n:\n':x==='PLC START'?'# PLC ACCESS ADDR=6C RAM_RECOVERY=0 BAUD=100000\n:\n':x==='PLC_UID 100000'?'# E70311 UID=002112345678\n:\n':'# OK\n:\n'}},{cold:true,reference:true});assert.equal(r.uid,'002112345678');assert.equal(calls.filter(x=>x==='PLC_UID 100000').length,3);assert.ok(!calls.some(x=>x.includes('RECOVER')));});
test('Jürg no-edge case is bounded and never claims recovery',async()=>{const calls=[];const r=await C.diagnose({note(){},async command(x){calls.push(x);return x.startsWith('PLC_BAUD')?'# PLC BAUD\n:\n':x==='PLC RX DIAG'?'# RX 100 kBd ADDR=6C GPIO4=1 ECHO=BOTH EDGES=0 RESULT=PLC_NO_VALID_FRAME WORD=0000\n:\n':'!BRIDGE PLC_NO_VALID_FRAME\n:\n'}},{cold:true,lab:true});assert.equal(r.classification,'no-verified-reply');assert.equal(calls.filter(x=>x.startsWith('PLC LAB RUN')).length,C.profiles.length);assert.ok(!calls.some(x=>/NVM ARM|REPAIR|NVM WRITE/.test(x)));});
test('NVM backup fails closed on mismatched UID',async()=>{const r=await C.backup({note(){},async command(){return '# NVM READ BLOCK START=0 COUNT=8 UID=111111111111 WORDS=0000,0000,0000,0000,0000,0000,0000,0000'}},'002112345678');assert.equal(r.verified,false);});
test('without configured power switching no cold or lab commands',async()=>{const calls=[];await C.diagnose({note(){},async command(x){calls.push(x);return '!BRIDGE PLC_NO_VALID_FRAME'}},{cold:false,lab:true});assert.ok(!calls.some(x=>/START|LAB RUN/.test(x)));});

test('dev entry and safe lease are wired',()=>{const fs=require('node:fs'),path=require('node:path');const read=f=>fs.readFileSync(path.join(__dirname,'../dev',f),'utf8');const app=read('app.js'),html=read('legacy-index.html');assert.match(read('index.html'),/url=\.\.\/\?dev=1/);assert.ok(html.includes('data-smart-troubleshooter'));assert.ok(html.includes('smart-troubleshooter-core.js?v=beta7b'));assert.ok(app.includes('window.ELMOS_SMART_USB=Object.freeze'));assert.ok(app.includes("if(l.kind==='smart-troubleshooter')"));const hook=app.slice(app.indexOf(' // Guided USB troubleshooter:'),app.indexOf(' function recoveryReceive(bytes){'));assert.ok(!hook.includes('sessionSnapshot()'));assert.ok(hook.includes('NVM DISARM'));assert.ok(!hook.includes('NVM ARM'));assert.ok(hook.includes('st.port.transport===\'ble\''));});

test('failure banner exposes guided troubleshooting only for supported USB and retains export',()=>{
 const fs=require('node:fs'),app=fs.readFileSync(require('node:path').join(__dirname,'../dev/app.js'),'utf8'),html=fs.readFileSync(require('node:path').join(__dirname,'../dev/legacy-index.html'),'utf8');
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
 for(const prefix of ['','dev/']){const a=fs.readFileSync(path.join(__dirname,'../'+prefix+'app.js'),'utf8'),h=fs.readFileSync(path.join(__dirname,'../'+prefix+(prefix?'legacy-index.html':'index.html')),'utf8'),u=fs.readFileSync(path.join(__dirname,'../'+prefix+'smart-troubleshooter.js'),'utf8');assert.match(h,/Geführte Problemlösung starten \(Beta\)/);assert.match(a,/lease\.referenceOnly&&!\(referenceFrame/);assert.match(a,/beginTarget\(\)/);assert.match(u,/C\.checkReference/);assert.match(u,/if\(b\.skipped\|\|b\.cancelled\|\|stop\)/);assert.ok(a.includes("PROTOCOL.plcRead(reg,1,slave)"));assert.ok(!u.includes("report.reference=await C.diagnose"));}
});

test('optional trace uses only v0.41.3, target sensor and safe cleanup',()=>{
 const fs=require('node:fs'),p=require('node:path');
 for(const prefix of ['','dev/']){
  const app=fs.readFileSync(p.join(__dirname,'../'+prefix+'app.js'),'utf8'),ui=fs.readFileSync(p.join(__dirname,'../'+prefix+'smart-troubleshooter.js'),'utf8');
  const fn=app.slice(app.indexOf(' function smartBannerSupported(){'),app.indexOf(' async function smartPauseForOpen(){'));
  const supported=new Function('st','debugTrace','demoEnabled',fn+'return smartBannerSupported();');
  const st={port:{},readerAlive:true,programmerConfirmed:true,bridgeBoard:'ESP32-C3 SuperMini',iface:'plc',bridgeSinglePin:true};
  for(const [version,ok] of [['0.41',true],['0.41.3',true],['0.42.0',false],['0.42.1',false],['0.41.2',false]])assert.equal(supported(st,{versionReply:{raw:'ESP32 v'+version}},false),ok);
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

test('Dev Smart USB hands off to exclusive R5 only after current safety gates, without automatic repair',()=>{
 const fs=require('node:fs'),p=require('node:path'),read=n=>fs.readFileSync(p.join(__dirname,'../dev',n),'utf8');
 const a=read('app.js'),u=read('smart-troubleshooter.js'),r=read('recovery.html');
 const gate=a.slice(a.indexOf(' function smartR5Eligibility'),a.indexOf(' function smartResumeAfterClose'));
 assert.match(gate,/hasUnresolvedNvmJournal/);assert.match(gate,/recoveryEligibility\(\)/);assert.match(gate,/shouldConfirmPageLeave/);assert.match(gate,/st.sensorPowerEnabled/);
 assert.ok(gate.indexOf('openSscRecovery()')<gate.indexOf("$('smartTroubleshooterDialog').close()"));
 const handoff=u.slice(u.indexOf('function openR5'),u.indexOf('function ask'));
 assert.match(handoff,/window.confirm/);assert.match(handoff,/consent/);assert.match(handoff,/host\(\).openR5/);assert.doesNotMatch(handoff,/command\(|REPAIR PLAN|REPAIR START/);
 assert.match(r,/uid===hostBridge\?\.forbiddenUid\?\.\(\)/);assert.match(a,/command.split\(' '\)\[1\]===smartR5ReferenceUid/);
});

test('Main compact troubleshooter keeps consent and optional diagnostics, with one GPIO4 trace',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const ui=fs.readFileSync(path.join(__dirname,'../smart-troubleshooter.js'),'utf8');
 assert.ok(ui.includes('Erweiterte Einstellungen (optional)'));
 assert.ok(ui.includes("el('consent').checked"));
 assert.ok(ui.includes("el('settings').open=false"));
 assert.ok(ui.includes("el('reference').value='no'"));
 assert.ok(ui.includes("el('trace').checked=true"));
 assert.ok(ui.includes("el('measure').checked=false"));
 assert.ok(ui.includes('report.input.manualMeasurement'));
 assert.equal((ui.match(/command\('PLC LAB HS RUN 2'/g)||[]).length,1);
 assert.ok(ui.includes("host().openR5(report?.reference?.uid||null,automatic===true)"));
 assert.ok(ui.includes("command('NVM DISARM'"));
 assert.ok(ui.includes("if(b.skipped||b.cancelled||stop)"));
});

test('Main automatic R5 is one-shot, requires a synchronized failed diagnosis, and never auto-repairs',()=>{
 const fs=require('node:fs'),path=require('node:path'),read=n=>fs.readFileSync(path.join(__dirname,'../',n),'utf8');
 const ui=read('smart-troubleshooter.js'),app=read('app.js'),r=read('recovery.html');
 assert.match(ui,/if\(!stop&&!broken&&currentRun&&el\('consent'\)\.checked&&!report\.target\?\.uid&&\['unresolved','lab-only'\]\.includes\(report\.status\).*openR5\(true\)/);
 assert.match(ui,/einschliesslich experimenteller R5-Suche/);
 const consume=app.slice(app.indexOf(' function consumeSmartAutoSearch'),app.indexOf(' function smartResumeAfterClose'));
 assert.match(consume,/smartR5AutoSearch=null/);assert.match(consume,/proof\.port===st\.port/);assert.match(consume,/proof\.session===st\.sessionIndex/);assert.match(consume,/!smartR5Eligibility\(\)/);
 const auto=r.slice(r.indexOf('// Only a one-shot authorization'));
 assert.match(auto,/hostBridge\?\.consumeSmartAutoSearch\?\.\(\)/);assert.match(auto,/void startRecovery\(\)/);assert.doesNotMatch(auto,/issue\(['"]REPAIR |send\(['"]REPAIR |repairApply['"]\)\.click\(/);
 assert.match(r,/\$\('repairApply'\)\.onclick=/);
});

test('Main R5 counts compact firmware trial lines and cancels only the search on stalled USB',()=>{
 const fs=require('node:fs'),path=require('node:path'),read=n=>fs.readFileSync(path.join(__dirname,'../',n),'utf8');
 const app=read('app.js'),html=read('recovery.html');
 const match=html.match(/line\.match\((\/\^TRIAL n=[^\n]+?\/)\)\)\)\{trial=/);
 assert.ok(match);
 const pattern=new RegExp(match[1].slice(1,-1));
 assert.equal(Number(pattern.exec('TRIAL n=45 rate=100000 startup_us=500 off_ms=100 cfg=6C05 form=0 order=0 first_probe_us=5952 early_cfg=0000 result=NO_UID')[1]),45);
 assert.equal(Number(pattern.exec('TRIAL n=2 rate=125000 off_ms=100 startup_us=1500 gap_us=50 cfg=6C06')[1]),2);
 assert.match(html,/if\(phase!=='search'\|\|!port\|\|writeSent\|\|unsafe\|\|cancelRequestedAt\)return/);
 assert.match(html,/if\(cancelRequestedAt\)\{finishWithoutWrite/);
 assert.match(html,/now-Math\.max\(lastLineAt\|\|0,phaseAt\)>=30000/);
 assert.match(app,/!lease\.entered\|\|lease\.repairSent\|\|lease\.exit\|\|lease\.cancelSent/);
 assert.match(app,/writer\.write\(new Uint8Array\(\[33\]\)\)/);
});

test('Main activity indicators distinguish work, user input and stalled R5',()=>{
 const fs=require('node:fs'),path=require('node:path'),read=n=>fs.readFileSync(path.join(__dirname,'../',n),'utf8');
 const ui=read('smart-troubleshooter.js'),r=read('recovery.html');
 assert.match(ui,/function activity\(state\)/);
 assert.match(ui,/activity\('running'\)/);
 assert.match(ui,/activity\('manual'\)/);
 assert.match(ui,/activity\('stopping'\)/);
 assert.match(ui,/busy=false;activity\('idle'\)/);
 assert.match(ui,/prefers-reduced-motion/);
 assert.match(r,/activity-track/);
 assert.match(r,/position:sticky/);
 assert.match(r,/phase==='review'\)\{state='review';label='Benutzeraktion erforderlich'/);
 assert.match(r,/state=stalled\?'stalled':'waiting'/);
 assert.match(r,/prefers-reduced-motion/);
});
