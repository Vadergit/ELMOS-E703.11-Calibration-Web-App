'use strict';
const assert=require('node:assert/strict');
const C=require('../calibration.js'),M=require('../dev/nvm-matrix-core.js');
const uid='0020018B39FA',w=Array(64).fill(0);
Object.assign(w,{0:0x39fa,1:0x018b,16:0x13d6,17:0x6c02,18:0xc000,19:0x081f,20:0x000f,28:0x1c4b});
w[15]=C.crc8(w)<<8;w[63]=C.crc16(w);
const rows=M.variants(C,w,uid);
assert.equal(rows.length,60);assert.equal(new Set(rows.map(r=>r.words.join(','))).size,60);
for(const r of rows){
 assert.equal(C.oneWireStartupStatus(r.words).ok,true);
 assert.equal(M.plan(C,w,w,r.words,uid).changes.every(c=>[17,18,19,20,63].includes(c.index)),true);
 const target=M.repairTarget(C,r.words,uid);
 assert.equal(M.same(M.plan(C,w,target,w,uid).after,w),true);
 const changes=target.flatMap((after,index)=>after===r.words[index]?[]:[{index,before:r.words[index],after}]);
 const hx=v=>v.toString(16).toUpperCase().padStart(4,'0');
 const ready={uid,crc:hx(r.words[63]),targetCrc:hx(target[63])};
 assert.deepEqual(M.verifyRecovery(C,r.words,uid,r.words,r.words,ready,changes),target);
 assert.throws(()=>M.verifyRecovery(C,r.words,uid,r.words,r.words,{...ready,uid:'0020018B39FB'},changes));
}
const bad=w.slice();bad[30]=3;bad[63]=C.crc16(bad);assert.throws(()=>M.plan(C,w,w,bad,uid));
console.log('60 valid variants, recovery plans and exact restore passed');

const banner='ELMOS ESP32-C3 Recovery Lab 0.19-R5 NVM_PROGRAMMING=EXPLICIT_REPAIR_ONLY TROUBLESHOOTING_ONLY COMBINED=0.21';
assert.equal(M.recoveryBanner(banner),'0.21');
assert.equal(M.recoveryBanner('ELMOS ESP32-C3 Recovery Lab 0.19-R5 COMBINED=0.30 TROUBLESHOOTING_ONLY NVM_PROGRAMMING=EXPLICIT_REPAIR_ONLY'),'0.30');
assert.equal(M.recoveryBanner(banner.replace('EXPLICIT_REPAIR_ONLY','AUTO')),null);
assert.equal(M.recoveryBanner(banner.replace('0.21','0.99')),null);
assert.equal(M.recoveryBanner(banner+' COMBINED=0.30'),null);
console.log('R5 actual banner and rejection cases passed');
