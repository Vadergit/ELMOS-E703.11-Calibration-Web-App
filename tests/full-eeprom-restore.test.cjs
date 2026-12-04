'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),CAL=require('../calibration.js'),E=require('../expert.js'),fs=require('node:fs');
const uid='002000FDF6F5';
function backup(){const w=Array(64).fill(0);w[0]=0xF6F5;w[1]=0x00FD;w[16]=0x1256;w[17]=0x6C02;w[18]=0x4000;w[19]=0x099F;w[21]=1;w[22]=0x0880;w[24]=0x59A3;w[25]=0x319A;w[26]=0x01F4;w[27]=0x0C80;w[28]=0x1C13;w[29]=0x1154;w[30]=6;w[32]=0x1000;w[33]=42;w[34]=123;w[58]=3579;w[15]=CAL.crc8(w)<<8;w[63]=CAL.crc16(w);return w;}
test('full restore reverses factory reset including user boot and ADC settings, never factory',()=>{
 const w=backup(),reset=E.factoryResetPreview(CAL,w,'dual').after;
 const p=E.fullRestorePreview(CAL,reset,{uid,words:w},uid);
 assert.deepEqual(p.after,w);assert.ok(p.changes.some(c=>c.index===16));assert.ok(p.changes.some(c=>c.index===17));assert.ok(p.changes.some(c=>c.index===21));assert.ok(p.changes.every(c=>c.index>=16&&c.index<=63));
 assert.equal(E.fullRestorePreview(CAL,w,{uid,words:w},uid).changes.length,0);
});
test('restore refuses another UID, CRC corruption, factory changes, unsafe PLC and AFE',()=>{
 const w=backup(),reset=E.factoryResetPreview(CAL,w,'dual').after;
 assert.throws(()=>E.fullRestorePreview(CAL,reset,{uid:'002000FDF6F6',words:w},uid),/UID/);
 const broken=w.slice();broken[33]^=1;assert.throws(()=>E.fullRestorePreview(CAL,reset,{uid,words:broken},uid),/CRC/);
 const factory=w.slice();factory[2]=1;factory[15]=CAL.crc8(factory)<<8;factory[63]=CAL.crc16(factory);assert.throws(()=>E.fullRestorePreview(CAL,reset,{uid,words:factory},uid),/Factory/);
 const plc=w.slice();plc[18]|=0x3000;plc[63]=CAL.crc16(plc);assert.throws(()=>E.fullRestorePreview(CAL,reset,{uid,words:plc},uid),/One-Wire/);
 const afe=w.slice();afe[28]=0;afe[63]=CAL.crc16(afe);assert.throws(()=>E.fullRestorePreview(CAL,reset,{uid,words:afe},uid),/AFE/);
});
test('viewer uses independent guarded transaction with full readback and no calibration gating',()=>{
 const app=fs.readFileSync('app.js','utf8'),expert=fs.readFileSync('expert.js','utf8');
 assert.match(expert,/panel\.id=kind==='restore'\?'fullEepromRestore':'factoryResetMaintenance'/);assert.match(expert,/fullRestoreWrite\(\{uid:p.uid/);
 const body=app.slice(app.indexOf('async function userNvmImageWrite('),app.indexOf('async function fullRestoreVerify('));
 assert.match(body,/fullRestorePreview\(CAL,original,request.backup,uid\)/);assert.match(body,/factoryResetEligible\(\)/);
 assert.match(body,/i<16\|\|i>63/);assert.match(body,/const actual=await readProgramNvmImage\(/);assert.match(body,/actual\.every\(\(v,i\)=>v===record\.after\[i\]\)/);assert.match(body,/CAL\.crc8\(actual\)/);assert.match(body,/CAL\.crc16\(actual\)/);assert.match(body,/await readCalibrationUid\(\)!==uid/);const readback=app.slice(app.indexOf('async function readProgramNvmImage('),app.indexOf('async function nvmScan('));assert.match(readback,/for\(let i=0;i<64;i\+\+\)/);assert.match(readback,/for\(let start=0;start<64;start\+=8\)/);assert.match(readback,/m\[3\]!==uid/);assert.match(readback,/block\.length!==8/);assert.match(readback,/NVM DISARM/);assert.match(body,/NVM DISARM/);assert.doesNotMatch(body,/verificationComplete\(/);
});

test('default reset keeps SPI/I2C mode, address and startup_com; sets 4 ms',()=>{const w=backup();w[17]=0x7C01;w[18]=0x6123;w[63]=CAL.crc16(w);const p=E.factoryResetPreview(CAL,w);assert.equal(p.after[17],0x7C05);assert.equal(p.after[18],0x4123);assert.equal(p.after[63],CAL.crc16(p.after));});
test('communication restore changes only startup fields and CRC, preserves calibration',()=>{const w=backup(),current=w.slice();current[17]=0x6C06;current[18]=0xE000;current[33]=777;current[63]=CAL.crc16(current);const p=E.communicationRestorePreview(CAL,current,{uid,words:w},uid);assert.deepEqual(p.changes.map(c=>c.index),[17,18,63]);assert.equal(p.after[17],0x6C02);assert.equal(p.after[18],0x4000);assert.equal(p.after[33],777);assert.equal(p.after[63],CAL.crc16(p.after));assert.throws(()=>E.communicationRestorePreview(CAL,current,{uid:'002000FDF6F6',words:w},uid),/UID/);});

test('backup programmer provenance follows actual detected adapter',()=>{assert.equal(E.backupProgrammer({mode:'usb',adapterKind:'bridge',bridgeBoard:'ESP32-C3 SuperMini'}),'ESP32-C3');assert.equal(E.backupProgrammer({mode:'usb',adapterKind:'ssp3'}),'SSP3');assert.match(E.backupSourceLabel({source:'SSP3-EEPROM-Lesung'}),/nicht verifiziert/);assert.equal(E.backupSourceLabel({source:'SSP3-EEPROM-Lesung',programmer:'SSP3'}),'SSP3-EEPROM-Lesung');});
test('backup selection survives timestamp refresh only for identical UID and words',()=>{const words=backup(),old={entry:{uid,words,created:'old'}},fresh={key:'new',entry:{uid,words:words.slice(),created:'new'}},different={key:'other',entry:{uid,words:words.map((v,i)=>i===18?v^0x4000:v),created:'old'}},other={key:'otheruid',entry:{uid:'002000FDF6F6',words,created:'old'}};assert.equal(E.retainBackupSelection(old,[different,other,fresh]),fresh);assert.equal(E.retainBackupSelection(old,[different,other]),null);});

test('direct analog communication test changes only allowed bits and CRC, without backup argument',()=>{const w=backup();w[17]=0x6C06;w[18]=0xE123;w[63]=CAL.crc16(w);const p=E.directAnalogCommunicationPreview(CAL,w,uid);assert.deepEqual(p.changes.map(c=>c.index),[17,18,63]);assert.equal(p.after[17],0x6C00);assert.equal(p.after[18],0xC123);assert.equal(p.after[63],CAL.crc16(p.after));assert.deepEqual(p.after.filter((_,i)=>![17,18,63].includes(i)),w.filter((_,i)=>![17,18,63].includes(i)));assert.equal(E.directAnalogCommunicationPreview(CAL,p.after,uid).changes.length,0);assert.throws(()=>E.directAnalogCommunicationPreview(CAL,w,'002000FDF6F6'),/UID/);const bad=w.slice();bad[33]^=1;assert.throws(()=>E.directAnalogCommunicationPreview(CAL,bad,uid),/CRC/);});

test('I2C fault reproduction changes only bit 1 and CRC, never startup or calibration',()=>{const w=backup();w[17]=0x6C00;w[18]=0xC000;w[63]=CAL.crc16(w);const p=E.directAnalogCommunicationPreview(CAL,w,uid,true);assert.deepEqual(p.changes.map(c=>c.index),[17,63]);assert.equal(p.after[17],0x6C02);assert.equal(p.after[18],0xC000);assert.equal(p.after[63],CAL.crc16(p.after));assert.ok(p.after.every((v,i)=>[17,63].includes(i)||v===w[i]));assert.equal(E.directAnalogCommunicationPreview(CAL,p.after,uid,true).changes.length,0);const altered=w.slice();altered[18]=0x4000;altered[63]=CAL.crc16(altered);assert.throws(()=>E.directAnalogCommunicationPreview(CAL,altered,uid,true),/Reproduktion/);assert.deepEqual(E.directAnalogCommunicationPreview(CAL,p.after,uid).after,w);});
