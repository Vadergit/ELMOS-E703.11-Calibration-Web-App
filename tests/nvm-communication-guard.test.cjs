'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),C=require('../calibration.js'),fs=require('node:fs');
const seal=w=>{w[63]=C.crc16(w);return w};
const original=()=>{const w=Array(64).fill(0);w[16]=0x12d6;w[17]=0x6c06;w[18]=0x4000;w[19]=0x099f;w[22]=0x0880;return seal(w)};
const diff=(a,b)=>b.flatMap((to,index)=>to===a[index]?[]:[{index,address:index*2,from:a[index],to}]);
const check=(a,b,opts={},changes=diff(a,b))=>C.nvmCommunicationGuard(a,b,changes,{interfaceMode:'plc',...opts});
const analog={allowTimedOneWire:true,outputMode:'1',requireAnalogWindow:true};
test('verified permanent to 4ms analog, immutable exact write list',()=>{
 const a=original(),b=a.slice();b[17]&=~4;b[18]&=~0x3000;seal(b);
 const changes=check(a,b,analog);assert.deepEqual(changes,diff(a,b));assert.ok(Object.isFrozen(changes)&&changes.every(Object.isFrozen));
 assert.throws(()=>check(a,b,{requireAnalogWindow:true}),/CFG_SPI_I2C/);
 for(const mutate of [w=>w[17]=0x6c00,w=>w[18]|=0x3000,w=>w[18]|=0x1000,w=>w[19]^=0x0800,w=>w[20]^=1]){
  const bad=b.slice();mutate(bad);seal(bad);assert.throws(()=>check(a,bad,analog),/NVM Communication Guard/);
 }
});
test('recalibration preserves valid 4ms and permanent One Wire only is valid',()=>{
 const a=original();a[17]&=~4;seal(a);const b=a.slice();b[35]=1;seal(b);
 assert.doesNotThrow(()=>check(a,b,{requireAnalogWindow:true,outputMode:'1'}));
 const p=original();assert.doesNotThrow(()=>check(p,p,{outputMode:'onewire',requireAnalogWindow:true}));
 assert.throws(()=>check(a,a,{outputMode:'onewire'}),/permanentes PLC/);
 assert.throws(()=>check(p,p,{requireAnalogWindow:true,outputMode:'1'}),/4-ms/);
});
test('alarm-only masks preserve startup and I2C cannot modify PLC or startup bits',()=>{
 const a=original(),b=a.slice();b[18]^=1;seal(b);
 assert.doesNotThrow(()=>check(a,b,{allowAlarmMask:true}));
 assert.throws(()=>check(a,b));
 const bad=a.slice();bad[18]^=0x4000;seal(bad);
 assert.throws(()=>check(a,bad,{interfaceMode:'i2c',allowAlarmMask:true}));
 const i=a.slice();i[17]^=4;seal(i);assert.throws(()=>check(a,i,{interfaceMode:'i2c'}));
 assert.doesNotThrow(()=>check(a,a,{interfaceMode:'i2c'}));
});
test('reject altered addresses, values, omitted and duplicate writes even with valid CRC',()=>{
 const a=original(),b=a.slice();b[35]=1;seal(b);const d=diff(a,b);
 for(const bad of [d.slice(1),[...d,d[0]],d.map((c,i)=>i?c:{...c,address:34}),d.map((c,i)=>i?c:{...c,to:2})])
  assert.throws(()=>check(a,b,{},bad),/NVM Communication Guard/);
});
test('writer uses checked immutable diff and compares full readback to approved target',()=>{
 for(const path of ['app.js','beta-runtime/app.js']){
 const app=fs.readFileSync(require('node:path').join(__dirname,'..',path),'utf8');
 const writer=app.slice(app.indexOf(' async function nvmProgramOperation('),app.indexOf(' async function postBootCheck('));
 assert.ok(writer.indexOf('assertApprovedPlan();')<writer.indexOf('for(const x of [0x98BD'));
 assert.match(writer,/const changes=approvedChanges\.slice\(\)/);
 assert.match(writer,/if\(after\.some\(\(x,i\)=>x!==approvedAfter\[i\]\)\)/);
 }
});
