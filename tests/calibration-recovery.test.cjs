'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const R=require('../calibration-recovery.js');
const digest=async s=>createHash('sha256').update(s).digest('hex');
const context={hardwareUid:'001122334455',demo:false};
const input={...context,calibrationUuid:'12345678-1234-4123-8123-123456789abc',savedAt:'2026-12-03T17:00:00.000Z',appVersion:'0.7.371',snapshot:{points:[{adc:123}],nvmDone:false}};
const memory=()=>{const m=new Map();return {get length(){return m.size},key:i=>[...m.keys()][i]??null,getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)}};
test('UID-bound envelope and corruption rejection',async()=>{
 const raw=await R.seal(input,digest);
 assert.deepEqual((await R.open(raw,context,digest)).snapshot,input.snapshot);
 await assert.rejects(R.open(raw,{...context,hardwareUid:'001122334456'},digest),/gehört nicht/);
 await assert.rejects(R.open(raw,{...context,demo:true},digest),/gehört nicht/);
 const changed=JSON.parse(raw);changed.body.snapshot.points[0].adc++;
 await assert.rejects(R.open(JSON.stringify(changed),context,digest),/Prüfsumme/);
 assert.match(R.filename((await R.open(raw,context,digest))),/UID-001122334455/);
});
test('local index returns matching sensor and newest first, without deleting older copies',async()=>{
 const s=memory(),raw=await R.seal(input,digest);
 await R.store(s,raw,context,digest);
 await R.store(s,await R.seal({...input,savedAt:'2026-12-03T18:00:00.000Z'},digest),context,digest);
 const other={hardwareUid:'001122334456',demo:false};
 await R.store(s,await R.seal({...input,...other},digest),other,digest);
 const result=await R.list(s,context,digest);
 assert.equal(result.found.length,2);assert.equal(result.invalid.length,0);
 assert.equal(result.found[0].body.savedAt,'2026-12-03T18:00:00.000Z');
 assert.equal(s.length,3);
});
test('invalid identity, corrupt JSON and storage failures stop recovery',async()=>{
 await assert.rejects(R.seal({...input,hardwareUid:'6'},digest),/UID/);
 await assert.rejects(R.open('{',context,digest),/JSON/);
 await assert.rejects(R.seal({...input,snapshot:{point:NaN}},digest),/serialisierbare/);
 const raw=await R.seal(input,digest);
 await assert.rejects(R.store({...memory(),setItem(){throw Error('quota')}},raw,context,digest),/quota/);
});

test('recovery equality ignores object-key order but rejects changed data',()=>{const R=require('../calibration-recovery.js');assert.equal(R.sameValue({pga1:1,pga2:2,offset:3},{offset:3,pga2:2,pga1:1}),true);assert.equal(R.sameValue([{slot:'lo',pressure:0}],[{pressure:1,slot:'lo'}]),false);assert.equal(R.sameValue({x:[1,2]},{x:[2,1]}),false);assert.equal(R.sameValue({x:1},{x:1,y:2}),false);});
