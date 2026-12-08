const test=require('node:test');
const assert=require('node:assert/strict');
const CAL=require('../calibration.js');
const {suggestAnalogTargets}=require('../expert.js');
const base={s0:.5,s1:4.5,vdd:5,limit:30000};
test('valid 10–90% standard never triggers artificial voltage reserve',()=>{
 for(const vdd of [2.7,3.3,5,5.5])for(const limit of [24000,28500,30000,32000]){
  const x={s0:vdd*.1,s1:vdd*.9,vdd,limit};
  assert.equal(suggestAnalogTargets(CAL,x),null);
  assert.equal(suggestAnalogTargets(CAL,{...x,clipping:[vdd*.05,vdd*.95]}),null);
 }
 assert.equal(suggestAnalogTargets(CAL,{...base,clipping:[.5,4.5]}),null);
});
test('actual linearity clipping and gain conflicts still offer valid targets',()=>{
 const p=suggestAnalogTargets(CAL,{...base,s0:.1,s1:4.9});
 assert.equal(p.s0,.5);assert.equal(p.s1,4.5);
 const clip=suggestAnalogTargets(CAL,{...base,clipping:[.7,4.3]});
 assert.equal(clip.s0,.7);assert.equal(clip.s1,4.3);
 const small=suggestAnalogTargets(CAL,{...base,limit:1000});
 assert.ok(small.fit.gain<=32767/4096);assert.equal(small.fit.limit,1000);
 assert.equal(suggestAnalogTargets(CAL,{...base,s0:small.s0,s1:small.s1,limit:1000}),null);
});
test('valid and invalid references do not produce misleading proposals',()=>{
 assert.equal(suggestAnalogTargets(CAL,{...base,s0:1,s1:4}),null);
 assert.equal(suggestAnalogTargets(CAL,{...base,limit:32001}),null);
 assert.equal(suggestAnalogTargets(CAL,{...base,s0:4,s1:1}),null);
});
