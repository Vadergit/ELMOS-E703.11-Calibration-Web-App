'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
for(const file of ['../temperature-only.js','../temperature-only-demo.js']){
 const {verificationDisplayMetrics,verificationDisplayChecks,temperatureVerificationWindow}=require(file);
 test(file+' display follows selected calibration mode',()=>{
  assert.deepEqual(verificationDisplayMetrics('temp').map(x=>x.key),['temperature']);
  assert.deepEqual(verificationDisplayMetrics('both').map(x=>x.key),['temperature','pressure']);
  assert.deepEqual(verificationDisplayMetrics('zero').map(x=>x.key),['pressure']);
 });
 test(file+' hidden diagnostics remain mandatory for acceptance',()=>{
  const good={actualC:25.1,modelC:25.0,dspS:100,expectedS:100,pressureProof:{ok:true}};
  const readings=Array.from({length:5},()=>({...good}));
  assert.equal(temperatureVerificationWindow(readings,25).ok,true);
  assert.deepEqual(verificationDisplayChecks({referenceC:25,readings}),{model:true,pressure:true,window:true,complete:true});
  for(const bad of [{modelC:23},{dspS:201},{pressureProof:{ok:false}}]){
   const invalid=[...readings.slice(1),{...good,...bad}];
   assert.equal(temperatureVerificationWindow(invalid,25).ok,false);
   const checks=verificationDisplayChecks({referenceC:25,readings:invalid});
   assert.equal(bad.modelC?checks.model:checks.pressure,false);
  }
 });
}
