'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),S=require('../dev/nvm-session.js'),C=require('../dev/calibration.js');
const UID='002112345678';
function image(){const w=Array(64).fill(0);w[0]=0x5678;w[1]=0x1234;w[16]=0x0202;w[17]=0x6C06;w[18]=0x4000;w[19]=0x0980;w[21]=1;w[28]=0x0800;w[15]=C.crc8(w)<<8;w[63]=C.crc16(w);return w;}
test('original immutable, serial bound, both CRCs mandatory',()=>{const w=image(),p=S.verifyOriginal(C,UID,w);assert.ok(Object.isFrozen(p.words));w[28]=0;assert.equal(p.words[28],0x0800);assert.throws(()=>S.verifyOriginal(C,UID,w),/CRC16/);assert.throws(()=>S.verifyOriginal(C,'002199995678',image()),/Seriennummer/);assert.throws(()=>S.verifyOriginal(C,UID,image().slice(1)),/64/);});
test('normal and recovery use identical NVM comparison, document only known communication differences',()=>{const w=image(),o=S.verifyOriginal(C,UID,w),ram=Object.fromEntries(S.map.map(([a,i])=>[a,w[i]]));const opts={identityBefore:UID,identityAfter:UID,startupAccess:true};const direct=S.inspect(C,o,ram,{...opts,method:'direct'});assert.equal(direct.assessment,'baseline-compared');ram[6]=0x6C05;const recovered=S.inspect(C,o,ram,{...opts,method:'recovery',psscRecovery:true});assert.equal(recovered.unexpected,0);assert.equal(recovered.rows.find(r=>r.address===6).status,'documented-communication');assert.equal(recovered.writePermission,false);ram[0x6C]=1;assert.equal(S.inspect(C,o,ram,opts).unexpected,1);assert.equal(S.inspect(C,o,ram,{...opts,identityAfter:'002100000001'}).identity,false);delete ram[0x1C];assert.equal(S.inspect(C,o,ram,opts).missing,1);});
test('target derived from original, reject leaked communication bits and protected changes',()=>{const w=image(),o=S.verifyOriginal(C,UID,w),target=w.slice();target[17]=0x6C05;target[63]=C.crc16(target);assert.throws(()=>S.verifyTarget(C,o,target),/Temporäre/);target[17]=0x6C02;target[63]=C.crc16(target);assert.throws(()=>S.verifyTarget(C,o,target),/Temporäre/);assert.equal(S.verifyTarget(C,o,target,{allowTimedOneWire:true}).changes.length,2);target[0]=1;target[15]=C.crc8(target)<<8;target[63]=C.crc16(target);assert.throws(()=>S.verifyTarget(C,o,target,{allowTimedOneWire:true}),/Factory/);});
test('read stress is bounded and identity checked before/after each sample',async()=>{let uidCalls=0,reads=[];const r=await S.stress({uid:async()=>{uidCalls++;return UID},read:async a=>{reads.push(a);return a===0x1C?0x0800:123}},{uid:UID,count:10});assert.equal(r.verified,true);assert.equal(uidCalls,20);assert.equal(reads.length,30);assert.ok(reads.every(a=>[0x1C,0x2A,0x30].includes(a)));let i=0;const bad=await S.stress({uid:async()=>++i===2?'002199995678':UID,read:async()=>0x0800},{uid:UID,count:10});assert.equal(bad.identityLost,true);assert.equal(bad.completed,1);assert.equal(bad.verified,false);});
test('CRC failure and cancellation never produce verified status',async()=>{let n=0;const r=await S.stress({uid:async()=>UID,read:async()=>{if(++n===1)throw Error('CRC8');return 0x0800;}},{uid:UID,count:2});assert.equal(r.failed,1);assert.equal(r.verified,false);const stop=await S.stress({uid:async()=>UID,read:async()=>0,cancelled:()=>true},{uid:UID,count:10});assert.equal(stop.completed,0);assert.equal(stop.verified,false);});
test('Dev integration preserves firmware and NVM guards',()=>{const fs=require('node:fs'),p=require('node:path'),a=fs.readFileSync(p.join(__dirname,'../dev/app.js'),'utf8'),h=fs.readFileSync(p.join(__dirname,'../dev/index.html'),'utf8'),u=fs.readFileSync(p.join(__dirname,'../dev/smart-troubleshooter.js'),'utf8');assert.ok(h.includes('nvm-session.js?v=beta1'));assert.ok(a.includes('nvmSessionOriginalCurrent()'));assert.ok(a.includes('NVM ARM HOST'));assert.ok(a.includes('window.ELMOS_NVM_SESSION.verifyTarget'));assert.ok(a.includes('Object.freeze(words)'));assert.ok(u.includes('window.ELMOS_NVM_SESSION.stress'));assert.ok(u.includes('reference:false,lab:false'));assert.ok(a.includes('return !st.psscRamRecovery&&'));});

test('RAM normalization restores all mapped non-communication registers and preserves live communication',()=>{
 const w=image(),o=S.verifyOriginal(C,UID,w),ram=Object.fromEntries(S.map.map(([a,i])=>[a,w[i]]));
 ram[0x1C]=0x0801;ram[0x06]=0x6C05;ram[0x08]=0x7000;
 const comparison=S.inspect(C,o,ram,{identityBefore:UID,identityAfter:UID,method:'recovery',startupAccess:true,psscRecovery:true});
 const plan=S.ramNormalizationPlan(o,comparison);
 assert.equal(plan.canApply,true);
 assert.deepEqual(plan.writes.map(x=>x.index),[28]);
 assert.deepEqual(plan.preservedCommunication.map(x=>x.index),[17,18]);
 assert.equal(plan.writes[0].to,w[28]);
 assert.equal(plan.readOnlyPlan,true);
 delete ram[0x1C];
 const incomplete=S.inspect(C,o,ram,{identityBefore:UID,identityAfter:UID});
 assert.equal(S.ramNormalizationPlan(o,incomplete).canApply,false);
});
test('target plan binds exact approved image and rejects post-plan edits',()=>{
 const w=image(),o=S.verifyOriginal(C,UID,w),target=w.slice();
 target[28]=0x0801;target[15]=C.crc8(target)<<8;target[63]=C.crc16(target);
 const plan=S.targetPlan(o,target,{purpose:'calibration',allowedChanges:[15,28,63]});
 assert.equal(S.verifyTarget(C,o,target,{plan}).changes.length,2);
 const edited=target.slice();edited[29]=1;edited[15]=C.crc8(edited)<<8;edited[63]=C.crc16(edited);
 assert.throws(()=>S.verifyTarget(C,o,edited,{plan}),/bestätigten Zielplan/);
});
test('read stress publishes latency summary and allows an extended software-only run',async()=>{
 let clock=0;
 const result=await S.stress({uid:async()=>UID,read:async a=>{clock+=a===0x1C?1:2;return a===0x1C?0x0800:1},now:()=>clock},{uid:UID,count:40});
 assert.equal(result.verified,true);assert.equal(result.completed,40);assert.equal(result.latencyMs.min,5);assert.equal(result.latencyMs.p95,5);
 await assert.rejects(S.stress({uid:async()=>UID,read:async()=>0},{uid:UID,count:101}),/ungültig/);
});
