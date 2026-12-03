'use strict';
const ELMOS_MATRIX=(()=>{
 const masks={17:0x0006,18:0x3000,19:0x0980,20:0x1000,63:0xffff};
 const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===64&&b.length===64&&a.every((v,i)=>v===b[i]);
 const hex=v=>v.toString(16).toUpperCase().padStart(4,'0');
 function valid(C,w,uid){
  return Array.isArray(w)&&w.length===64&&w.every(v=>Number.isInteger(v)&&v>=0&&v<=65535)&&/^002[0-7][0-9A-F]{8}$/.test(uid)&&hex(w[1])+hex(w[0])===uid.slice(4)&&C.crc8(w)===(w[15]>>>8)&&C.crc16(w)===w[63]&&C.oneWireStartupStatus(w).ok;
 }
 function plan(C,original,before,after,uid){
  if(![original,before,after].every(w=>valid(C,w,uid)))throw Error('UID, CRC oder One-Wire-Start nicht bestätigt.');
  if(![1,2,3].includes(C.oneWireStartupStatus(original).mode)||![0,2].includes(original[17]&3))throw Error('Referenz benötigt Analogausgang und SPI/I²C-Modus 00 oder 10.');
  for(const w of [before,after])if(w.some((v,i)=>((v^original[i])&~(masks[i]||0))!==0))throw Error('NVM ausserhalb der Labormaske verändert.');
  return {before:before.slice(),after:after.slice(),changes:after.flatMap((to,index)=>to===before[index]?[]:[{index,address:index*2,from:before[index],to}]),combination:true};
 }
 function variants(C,original,uid){
  plan(C,original,original,original,uid);
  const cases=[];
  for(const permanent of [false,true])for(const windowCode of [0,1,2])for(const i2c of [false,true])for(const filter of [true,false])for(const upstream of [true,false])for(const access of [true,false]){
   if(permanent&&(!upstream||!access))continue;
   const w=original.slice();
   w[17]=(w[17]&~6)|(i2c?2:0)|(permanent?4:0);
   w[18]=(w[18]&~0x3000)|(windowCode<<12);
   w[19]=(w[19]&~0x0180)|(upstream?0x80:0)|(access?0x100:0);
   w[20]=(w[20]&~0x1000)|(filter?0:0x1000);
   w[63]=C.crc16(w);plan(C,original,original,w,uid);
   cases.push({i2c,filter,permanent,windowMs:[4,10,200][windowCode],upstream,access,words:w});
  }
  const distance=w=>[17,18,19,20].reduce((n,i)=>n+((w[i]^original[i]).toString(2).match(/1/g)||[]).length,0);
  cases.sort((a,b)=>distance(a.words)-distance(b.words));
  return cases.map((v,i)=>({...v,id:i+1}));
 }
 function repairTarget(C,w,uid){
  if(!valid(C,w,uid))throw Error('Recovery-Original ungültig.');
  const t=w.slice();t[17]|=4;t[18]=(t[18]&~0x3000)|0x2000;t[19]|=0x0980;t[63]=C.crc16(t);return t;
 }
 function verifyRecovery(C,expected,uid,first,base,ready,changes){
  if(!valid(C,first,uid)||!same(expected,first)||!same(first,base)||ready.uid!==uid||ready.crc!==hex(first[63]))throw Error('Recovery-UID/NVM stimmt nicht mit Testabbild überein.');
  const target=repairTarget(C,expected,uid),diff=target.flatMap((to,index)=>to===expected[index]?[]:[{index,before:expected[index],after:to}]);
  if(ready.targetCrc!==hex(target[63])||diff.length!==changes.length||diff.some(d=>!changes.some(c=>c.index===d.index&&c.before===d.before&&c.after===d.after)))throw Error('Recovery-Plan weicht von erwarteter Reparatur ab.');
  return target;
 }
 // The R5 banner reports its own integration version, not the normal
 // bridge version. Require the exact capability tokens independently of order.
 function recoveryBanner(line){
  if(typeof line!=='string'||!/^ELMOS ESP32-C3 Recovery Lab 0\.19-R5\b/.test(line))return null;
  const tokens=line.trim().split(/\s+/),versions=tokens.filter(t=>/^COMBINED=/.test(t));
  if(versions.length!==1||!/^COMBINED=0\.(?:2[0-9]|30)$/.test(versions[0])||!tokens.includes('NVM_PROGRAMMING=EXPLICIT_REPAIR_ONLY')||!tokens.includes('TROUBLESHOOTING_ONLY'))return null;
  return versions[0].slice(9);
 }
 return {same,plan,variants,repairTarget,verifyRecovery,recoveryBanner};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_MATRIX;
