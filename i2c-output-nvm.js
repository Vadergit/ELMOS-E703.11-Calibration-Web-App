'use strict';
// One-off AODO SDA qualification. This module grants no write permission.
// DS §6.4.5.7 excludes AODO mode 7 from documented PLC conditions.
(function(root){
 const word=v=>Number.isInteger(v)&&v>=0&&v<=65535;
 const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===64&&b.length===64&&a.every((v,i)=>v===b[i]);
 const allowed=[16,17,18,20,63];
 function target(cal,before){
  if(!Array.isArray(before)||before.length!==64||!before.every(word)||cal.crc8(before)!==(before[15]>>>8)||cal.crc16(before)!==before[63])throw Error('Original-NVM/CRC ungültig.');
  if(!cal.oneWireStartupStatus(before).ok||(before[18]&0x3000)!==0||!(before[19]&0x0800)||((before[20]>>9)&3)!==0||((before[20]>>7)&3)===3||(before[17]&0x7e00)!==0x6c00)throw Error('Original benötigt bestätigten One-Wire-Start, 4 ms, Downstream, SDA Pin 11 und konfliktfreie Standardadresse 0x6C.');
  const after=before.slice();
  after[16]=(before[16]&~0x0e00)|0x0e00;
  after[17]=(before[17]&~7)|2;
  // startup_com=3: use stored fixed I2C selection, NOT external SPI/I2C pin selection.
  // startup_plc bits 13:12 and the entire CFG_PADS1 remain untouched.
  after[18]=(before[18]&~0xc000)|0xc000;
  after[20]=(before[20]&~0x0600)|0x0600;
  after[63]=cal.crc16(after);
  const changes=after.flatMap((to,index)=>to===before[index]?[]:[{index,address:index*2,from:before[index],to}]);
  if(!changes.length||changes.some(c=>!allowed.includes(c.index))||((after[18]^before[18])&0x3fff)!==0||after[19]!==before[19])throw Error('Unzulässiger AODO-NVM-Zielplan.');
  return {before:before.slice(),after,changes};
 }
 function qualify(cal,before,proof,uid){
  const p=target(cal,before),r=proof?.readback,t=proof?.target;
  if(!uid||proof?.uid!==uid||proof?.state!=='verified'||proof.routeAodo!==true||proof.nvmWrite!==false||proof.i2cPin11?.uid!==uid||!word(proof.dsp)||!same(proof.originalNvm,before)||!r||!t||![4,6,8,10,12].every(a=>word(r[a])&&r[a]===t[a])||(r[4]&0x0e00)!==0x0e00||(r[6]&7)!==2||(r[6]&0x7e00)!==(p.after[17]&0x7e00)||(r[8]&0x3000)!==0||(r[12]&0x0600)!==0x0600||((r[12]>>7)&3)===3)throw Error('Erfolgreicher SDA-RAM-Test mit derselben UID und unverändertem Original-NVM fehlt.');
  return p;
 }
 function validate(cal,before,proof,uid,plan){
  const expected=qualify(cal,before,proof,uid);
  if(!plan||plan.aodoSdaTrial!==true||plan.uid!==uid||!same(plan.before,expected.before)||!same(plan.after,expected.after)||JSON.stringify(plan.changes)!==JSON.stringify(expected.changes))throw Error('SDA-NVM-Änderungsplan ist nicht exakt der freigegebene Zielplan.');
  return expected;
 }
 function validateDirect(cal,before,uid,plan){
  const expected=target(cal,before);
  if(!uid||!plan||plan.aodoSdaTrial!==true||plan.qualification!=='coldstart-direct'||plan.uid!==uid||!same(plan.before,expected.before)||!same(plan.after,expected.after)||JSON.stringify(plan.changes)!==JSON.stringify(expected.changes))throw Error('SDA-NVM-Änderungsplan ist nicht exakt der freigegebene Zielplan.');
  return expected;
 }
 function verifyPersisted(cal,record,uid,words){
  const expected=target(cal,record?.original);
  if(record?.uid!==uid||!same(record.target,expected.after)||!same(words,expected.after))throw Error('SDA-NVM-Abbild stimmt nicht mit geprüftem Ziel überein.');
  return expected;
 }
 const api={target,qualify,validate,validateDirect,verifyPersisted,same};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.ELMOS_I2C_OUTPUT_NVM=api;
})(globalThis);
