const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {verificationSeries,temperatureVerificationWindow,demoTemperatureSample,demoVerification}=require('../temperature-only.js');
const sample=(overrides={})=>({elapsedMs:1000,actualC:25.2,modelC:25.1,dspS:105,expectedS:100,pressureProof:{ok:true},...overrides});
test('graph uses actual reference, model and pressure errors',()=>{
 const result=verificationSeries({referenceC:25,settling:{readings:[sample(),sample({elapsedMs:2000,modelC:null})]}});
 assert.equal(result.length,2);
 assert.ok(Math.abs(result[0].temperature-.2)<1e-9);
 assert.ok(Math.abs(result[0].model-.1)<1e-9);
 assert.equal(result[0].pressure,5);
 assert.equal(result[1].model,null);
});
test('failed verification diagnostic is plotted without manufacturing missing values',()=>{
 const result=verificationSeries({referenceC:25,diagnostic:{readings:[sample({actualC:27})]}});
 assert.equal(result[0].temperature,2);
 assert.deepEqual(verificationSeries(null),[]);
});
test('hardware limits unchanged; 5 consecutive fresh valid samples required',()=>{
 const valid=Array.from({length:5},()=>sample());
 assert.equal(temperatureVerificationWindow(valid,25).ok,true);
 assert.equal(temperatureVerificationWindow(valid.slice(1),25).ok,false);
 for(const change of [{actualC:26.01},{modelC:null},{dspS:201},{pressureProof:{ok:false}}])assert.equal(temperatureVerificationWindow([...valid.slice(1),sample(change)],25).ok,false);
 assert.equal(temperatureVerificationWindow([...valid.slice(1),sample({actualC:25.8})],25).ok,false);
});
test('resume state does not persist DSP write authorization and save requires current session',()=>{
 const src=fs.readFileSync(require.resolve('../temperature-only.js'),'utf8');
 const checkpoint=src.slice(src.indexOf('function persist()'),src.indexOf('function loadSnapshot'));
 assert.ok(checkpoint.includes('snapshotKey(uid)'));
 assert.ok(!checkpoint.includes('nvmVerification,'));
 assert.ok(src.includes('if(busy||!currentProof()||nvmVerification.nvmBlock||nvmSaved||completion?.phase==='pending')return;'));
 assert.ok(src.includes('s.connectionSession===proofSession'));
});

test('demo produces isolated sample data and can exercise pass and fail paths',()=>{
 const a=demoTemperatureSample(0,'internal',[]),b=demoTemperatureSample(60,'internal',[]);
 assert.equal(a.uid,'DEMO-TEMPERATURE');assert.equal(a.demo,true);assert.notEqual(a.adcT,b.adcT);
 assert.equal(demoVerification(15).window.ok,true);
 assert.equal(demoVerification(15,true).window.ok,false);
 assert.equal(verificationSeries({referenceC:15,settling:demoVerification(15)}).length,10);
});
test('demo routes away from hardware calls and stores its own snapshots',()=>{
 const src=fs.readFileSync(require.resolve('../temperature-only.js'),'utf8');
 assert.ok(src.includes('demoMode()?demoApi:root.ELMOS_TEMPERATURE_ONLY_SOURCE'));
 assert.ok(src.includes('elmos-temperature-demo-resume-v1:'));
 assert.ok(src.includes("phase:'pending'"));
 assert.ok(src.includes('completion.phase!==\'bootVerified\''));
});
