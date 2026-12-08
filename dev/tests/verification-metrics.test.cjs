const test=require('node:test');
const assert=require('node:assert/strict');
const metrics=require('../verification-metrics.js');
const core=require('../archive-core.js');
function fixture(){
 const plan=core.makePlan({mode:'pressure',pressure:[0,2.5,5,7.5,10,7.5,5,2.5,0],cycles:2});
 return {type:'verification',plan,verificationConfig:{pressureSpan:10,pressureUnit:'bar'},events:plan.steps.map(s=>({kind:'measurement',data:{stepIndex:s.index,referencePressure:s.pressure,pressureError:(s.pressure===5?.02:0)+(s.pressureDirection==='down'?.01:0)+(s.cycle===2?.005:0),pressureUnit:'bar',sample:{pressureConfidence:'confirmed'}}}))};
}
const keys=r=>metrics.calculate(r).map(x=>x.key);
test('endpoint linearity, hysteresis, repeatability and maximum error use confirmed readings',()=>{
 const values=Object.fromEntries(metrics.calculate(fixture()).map(x=>[x.key,x.value]));
 for(const [key,expected] of Object.entries({linearity:.2,hysteresis:.1,repeatability:.05,maxError:.35}))assert.ok(Math.abs(values[key]-expected)<1e-8,key);
});
test('insufficient or unconfirmed readings do not invent metrics',()=>{
 const r=fixture();r.events=r.events.slice(0,2);assert.deepEqual(keys(r),['maxError']);
 const q=fixture();for(const e of q.events)e.data.sample.pressureConfidence='unverified';assert.deepEqual(keys(q),[]);
});
test('latest attempt is authoritative and unmatched references are excluded',()=>{
 const r=fixture();r.events=r.events.filter(e=>[2,6].includes(e.data.stepIndex));
 assert.ok(keys(r).includes('hysteresis'));r.events[1].data.referencePressure+=.1;assert.ok(!keys(r).includes('hysteresis'));
 r.events.push({kind:'measurement',data:{...r.events[0].data,sample:{pressureConfidence:'unverified'}}});assert.equal(metrics.calculate(r)[0].count,1);
});
