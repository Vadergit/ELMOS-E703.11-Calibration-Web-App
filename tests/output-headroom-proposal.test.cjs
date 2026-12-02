const test=require('node:test');
const assert=require('node:assert/strict');
const CAL=require('../calibration.js');
const {suggestAnalogTargets}=require('../expert.js');
const base={s0:.5,s1:4.5,vdd:5,limit:30000};
test('voltage proposal preserves DSP reference and reserves 1% VDD',()=>{
 const p=suggestAnalogTargets(CAL,base);
 assert.equal(p.s0,.55);assert.equal(p.s1,4.45);assert.equal(p.fit.limit,30000);
 assert.equal(suggestAnalogTargets(CAL,{...base,s0:p.s0,s1:p.s1}),null);
});
test('clipping bounds and gain reserve are checked',()=>{
 const p=suggestAnalogTargets(CAL,{...base,clipping:[.7,4.3]});
 assert.equal(p.s0,.75);assert.equal(p.s1,4.25);
 const small=suggestAnalogTargets(CAL,{...base,limit:1000});
 assert.ok(small.fit.gain<=Math.floor(32767*.98)/4096);
 assert.equal(small.fit.limit,1000);
 assert.equal(suggestAnalogTargets(CAL,{...base,clipping:[2.49,2.51]}),null);
});
test('already safe and invalid references do not produce proposals',()=>{
 assert.equal(suggestAnalogTargets(CAL,{...base,s0:1,s1:4}),null);
 assert.equal(suggestAnalogTargets(CAL,{...base,limit:32001}),null);
 assert.equal(suggestAnalogTargets(CAL,{...base,s0:4,s1:1}),null);
});
