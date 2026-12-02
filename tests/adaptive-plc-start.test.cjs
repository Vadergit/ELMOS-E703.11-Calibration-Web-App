'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const fw=read('firmware/esp32c3_combined/esp32c3_combined.ino'),app=read('app.js');
test('adaptive start is cold-start-only and has bounded volatile profiles',()=>{
 const code=fw.slice(fw.indexOf('struct AdaptiveStartProfile'),fw.indexOf('static const char *openPlcAccess'));
 assert.match(code,/125000,1500,50,100,true/);
 assert.match(code,/100000,100,400,100,true/);
 assert.match(code,/adaptiveReadUid\(slave,p.baud,uid\).*adaptiveReadUid\(slave,p.baud,repeat\).*memcmp/);
 assert.match(code,/recoveryUsed=p.ramEnable/);
 assert.match(code,/probeAtRate\(slave,p.baud\)/);
 assert.doesNotMatch(code,/nvmReadWord|0x4E|0x4A|repair\(|recovery::run\(|recovery::scan\(/);
 assert.match(fw,/if \(error && powerCycle\) error = adaptiveColdStart\(\)/);
 assert.match(fw,/RAM_RECOVERY=%u BAUD=%u/);
 assert.match(app,/power&&adaptive\?18000/);
});
