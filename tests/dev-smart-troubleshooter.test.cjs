const test=require('node:test'),assert=require('node:assert/strict'),C=require('../dev/smart-troubleshooter-core.js');
test('actual baud and valid response are mandatory',()=>{assert.equal(C.parseAccess('# PLC ACCESS ADDR=6C RAM_RECOVERY=0 BAUD=100000\r\n:\r\n').baud,100000);assert.equal(C.parseAccess('!BRIDGE PLC_NO_VALID_FRAME'),null);assert.equal(C.parseAccess('# PLC ACCESS ADDR=6C RAM_RECOVERY=0'),null);assert.equal(C.validUid('000000000000'),false);});
test('healthy reference requires three identical UIDs, never recovery',async()=>{const calls=[];const r=await C.diagnose({note(){},async command(x){calls.push(x);return x==='PLC START'?'# PLC ACCESS ADDR=6C RAM_RECOVERY=0 BAUD=100000\n:\n':x==='PLC_UID 100000'?'# E70311 UID=123456789ABC\n:\n':'# OK\n:\n'}},{cold:true,reference:true});assert.equal(r.uid,'123456789ABC');assert.equal(calls.filter(x=>x==='PLC_UID 100000').length,3);assert.ok(!calls.some(x=>x.includes('RECOVER')));});
test('Jürg no-edge case is bounded and never claims recovery',async()=>{const calls=[];const r=await C.diagnose({note(){},async command(x){calls.push(x);return x==='PLC RX DIAG'?'# RX 100 kBd ADDR=6C GPIO4=1 ECHO=BOTH EDGES=0 RESULT=PLC_NO_VALID_FRAME WORD=0000\n:\n':'!BRIDGE PLC_NO_VALID_FRAME\n:\n'}},{cold:true,lab:true});assert.equal(r.classification,'no-verified-reply');assert.equal(calls.filter(x=>x.startsWith('PLC LAB RUN')).length,4);assert.ok(!calls.some(x=>/NVM ARM|REPAIR|NVM WRITE/.test(x)));});
test('NVM backup fails closed on mismatched UID',async()=>{const r=await C.backup({note(){},async command(){return '# NVM READ BLOCK START=0 COUNT=8 UID=111111111111 WORDS=0000,0000,0000,0000,0000,0000,0000,0000'}},'123456789ABC');assert.equal(r.verified,false);});
test('without configured power switching no cold or lab commands',async()=>{const calls=[];await C.diagnose({note(){},async command(x){calls.push(x);return '!BRIDGE PLC_NO_VALID_FRAME'}},{cold:false,lab:true});assert.ok(!calls.some(x=>/START|LAB RUN/.test(x)));});

test('dev entry and safe lease are wired',()=>{const fs=require('node:fs'),path=require('node:path');const read=f=>fs.readFileSync(path.join(__dirname,'../dev',f),'utf8');const app=read('app.js'),html=read('index.html');assert.ok(html.includes('data-smart-troubleshooter'));assert.ok(html.includes('smart-troubleshooter-core.js?v=dev1'));assert.ok(app.includes('window.ELMOS_SMART_USB=Object.freeze'));assert.ok(app.includes("l.kind==='smart-troubleshooter'&&line===':'"));const hook=app.slice(app.indexOf(' // Guided USB troubleshooter:'),app.indexOf(' function recoveryReceive(bytes){'));assert.ok(!hook.includes('sessionSnapshot()'));assert.ok(hook.includes('NVM DISARM'));assert.ok(!hook.includes('NVM ARM'));assert.ok(hook.includes('st.port.transport===\'ble\''));});

test('failure banner exposes guided troubleshooting only for supported USB and retains export',()=>{
 const fs=require('node:fs'),app=fs.readFileSync(require('node:path').join(__dirname,'../dev/app.js'),'utf8'),html=fs.readFileSync(require('node:path').join(__dirname,'../dev/index.html'),'utf8');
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
