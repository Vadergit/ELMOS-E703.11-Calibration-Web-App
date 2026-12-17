'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const html=read('index.html'),guided=read('guided.js'),app=read('app.js');
test('settings keep only the DEV entry in the central list',()=>{
 const links=html.slice(html.indexOf('id="newFeaturesLinks"'),html.indexOf('id="settingsMsg"'));
 assert.equal(links.split('<a ').length,2);
 assert.ok(links.includes('id="devVersionLink" href="./dev/"'));
 assert.doesNotMatch(links,/cts-fast-diagnostic|plc-multisensor-lab/);
 assert.doesNotMatch(html+guided,/plc-diagnostic-lab(?:-advanced)?\.html|data-plc-stability|dev\/(?:plc-handshake-stress|plc-signal-logger|nvm-matrix|performance\/)|gwConnectionLab|id="owLabOpen"/);
});
test('one recovery action under advanced diagnostics, one assisted path in the banner',()=>{
 assert.equal(guided.split('data-ssc-recovery').length,2);
 assert.ok(guided.indexOf('data-ssc-recovery')>guided.indexOf('gwConnectionDiagnostics'));
 assert.doesNotMatch(app,/sensorSmartRecoveryButton/);
 assert.match(html,/data-smart-troubleshooter/);
 assert.match(read('smart-troubleshooter.js'),/host\(\)\.openR5\(/);
});
test('SSP3, ESP32 and USB port diagnostics are context dependent',()=>{
 const code=guided.slice(guided.indexOf('const ssp3=programmerReady'),guided.indexOf("$('gwConnectionSsp3Help').disabled"));
 assert.ok(code.length);
 const run=new Function('s','programmerReady','bleActive','bleSelected','usb','connected','working','document','window','$',code);
 for(const [adapter,transport,iface,failed,expected] of [
  ['bridge','usb','plc',false,'gwConnectionPlcTools'],['ssp3','usb','plc',false,'gwSsp3Tools'],
  ['bridge','ble','plc',false,null],['bridge','usb','i2c',false,null],
  ['auto',null,'plc',false,null],['auto',null,'plc',true,'gwPortTools']
 ]){
  const nodes={},get=id=>nodes[id]??={dataset:{},querySelectorAll:()=>[]};
  run({adapter,iface,programmerInfo:{name:'ESP32-C3 SuperMini'}},!!transport,transport==='ble',transport==='ble',!!transport,false,false,{documentElement:{dataset:{usbOpenFailed:failed?'1':undefined}}},{ELMOS_SSC_RECOVERY:{}},get);
  for(const id of ['gwConnectionPlcTools','gwSsp3Tools','gwPortTools'])assert.equal(get(id).hidden,id!==expected,id);
 }
});
test('normal users get a full report with the automatic log, extra controls require expert mode',()=>{
 const report=html.slice(html.indexOf('<h3>Fehlerbericht</h3>'),html.indexOf('</section>',html.indexOf('<h3>Fehlerbericht</h3>')));
 assert.match(report,/id="fullDebugExport">Fehlerbericht herunterladen/);
 assert.doesNotMatch(report,/V0\.42\.1/);
 for(const source of [html,guided])assert.deepEqual(source.match(/data-session-logger[^>]*>/g)?.filter(x=>x.startsWith('data-session-logger ')),['data-session-logger data-expert-area hidden>']);
 assert.match(app,/sessionCommandLog:sessionSnapshot\(\)/);
 assert.match(app,/sessionLogEnabled=true/);
});
