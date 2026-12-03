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

// Actual frontend restore orchestration, with deterministic fake register I/O.
 const Protocol=require('../app.js');
 function frontendFixture(){
  const R=require('../calibration-recovery.js'),gains={pga1:2,pga2:5,offset:-3,bridgeInvert:1};
  const initial={20:1,22:2,24:3,26:0x0c00,28:0x0800},saved={20:4,22:5,24:6,26:0x0c02,28:Protocol.encAFE(0x0800,gains)};
  let current={...initial},writes=[],connected=true;
  const args={saved,gains,decodeGain:w=>{if(!(w&0x800))throw Error('invalid AFE');const g=Protocol.decAFE(w);if(!Protocol.goodG(g))throw Error('invalid gain');return g;},encodeGain:Protocol.encAFE,filterCatalog:[[4,5,6]],guard:async()=>{if(!connected)throw Error('UID changed')},readProfile:async()=>({...current}),writeSupply:async code=>{writes.push('supply');current[26]=(current[26]&0xfffc)|code;},writeFilter:async()=>{writes.push('filter');[current[20],current[22],current[24]]=[4,5,6];},writeGain:async g=>{writes.push('gain');current[28]=Protocol.encAFE(current[28],g);}};
  return {R,args,saved,writes,disconnect:()=>{connected=false},current:()=>current};
 }
 test('restore AFE from factory defaults with zero measurements; all fields read back',async()=>{const f=frontendFixture();assert.deepEqual(await f.R.restoreFrontEnd(f.args),f.saved);assert.deepEqual(f.writes,['supply','filter','gain']);await f.R.restoreFrontEnd(f.args);assert.equal(f.writes.length,3);});
 test('changed UID blocks all writes',async()=>{const f=frontendFixture();f.disconnect();await assert.rejects(f.R.restoreFrontEnd(f.args),/UID changed/);assert.deepEqual(f.writes,[]);});
 test('unverified or unknown filter blocks before writes',async()=>{const f=frontendFixture();f.args.filterCatalog=[];await assert.rejects(f.R.restoreFrontEnd(f.args),/Individueller/);assert.deepEqual(f.writes,[]);});
 test('write without matching readback must not continue',async()=>{const f=frontendFixture();f.args.writeSupply=async()=>{};await assert.rejects(f.R.restoreFrontEnd(f.args),/Rücklesen/);assert.deepEqual(f.writes,[]);});
 test('protected register differences block before writes',async()=>{const f=frontendFixture();f.args.saved[28]|=0x2000;await assert.rejects(f.R.restoreFrontEnd(f.args),/nicht freigegebene/);assert.deepEqual(f.writes,[]);});

test('retirement is UID-specific, preserves backups and permits later drafts',async()=>{
 const s=memory(),other={hardwareUid:'001122334456',demo:false};
 const old=await R.store(s,await R.seal(input,digest),context,digest);
 await R.store(s,await R.seal({...input,...other},digest),other,digest);
 R.retire(s,context,{at:'2026-12-03T18:00:00.000Z',reason:'nvm-verified'});
 let result=await R.list(s,context,digest);
 assert.equal(result.found.length,0);assert.equal(result.inactive.length,1);assert.ok(s.getItem(old.key));
 assert.equal((await R.list(s,other,digest)).found.length,1);
 await R.store(s,await R.seal({...input,savedAt:'2026-12-03T19:00:00.000Z'},digest),context,digest);
 result=await R.list(s,context,digest);assert.equal(result.found.length,1);assert.equal(result.inactive.length,1);
});
test('original NVM mismatch is never offered; exact original is eligible',()=>{
 const words=Array(64).fill(0),changed=words.slice();changed[17]=4;
 const entries=[{body:{snapshot:{draft:{words}}}},{body:{snapshot:{draft:{words:changed}}}}];
 const result=R.matchingOriginal(entries,words);assert.deepEqual(result.found,[entries[0]]);assert.deepEqual(result.stale,[entries[1]]);
 assert.throws(()=>R.matchingOriginal(entries,[]),/nicht vollständig/);
});
