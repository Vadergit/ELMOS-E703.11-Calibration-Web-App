'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../guided-plan.js'),C=require('../calibration.js');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b);
test('Generic signed 2/3/5-point plans',()=>{
 const p=P.create({pmin:-100,pmax:100,unit:'%'});
 assert.deepEqual(p.pressureValues,[-100,100]);assert.equal(p.zeroPercent,50);assert.equal(p.verificationPressure,0);
 for(const n of [3,5]){
  const q=P.create({pmin:-100,pmax:100,unit:'%',pCount:n});
  assert.equal(q.pressureValues[(n-1)/2],0);
  assert.equal(q.points[0].slot,'lo');assert.equal(q.points.at(-1).slot,'hi');
 }
});
test('Reference zero is not necessarily midpoint; ordinary ranges unchanged',()=>{
 const p=P.create({pmin:-1,pmax:5,unit:'bar'});
 near(p.zeroPercent,100/6);assert.equal(p.verificationPressure,0);
 assert.equal(P.create().verificationPressure,50);
 assert.equal(P.create({pmin:-1,pmax:0,unit:'bar'}).verificationPressure,-0.5);
 assert.equal(P.create({pmin:-20,pmax:100,unit:'%'}).verificationPressure,0);
 assert.throws(()=>P.create({pmin:1,pmax:-1}));
});
test('DSP targets and fixed-point fit across physical zero',()=>{
 for(const [min,max,unit] of [[-100,100,'%'],[-100,100,'mbar'],[-1,5,'bar'],[-1,0,'bar'],[0,10,'bar']]){
  for(const n of [2,3,5]){
   const p=P.create({pmin:min,pmax:max,pCount:n,unit});
   const points=p.points.map(x=>({pressure:x.pressure,temperature:25,adc_t:1000,adc_s:Math.round(-24000+48000*(x.pressure-min)/(max-min))}));
   const f=C.fit(points,{pmin:min,pmax:max,orderS:p.orderS,orderT:0,outputLimit:30000});
   assert.ok(f.stats.maxDigits<5,JSON.stringify(f.stats));
   assert.equal(C.elmosDspTarget(min,min,max,30000),-30000);
   assert.equal(C.elmosDspTarget(max,min,max,30000),30000);
  }
 }
 assert.equal(C.elmosDspTarget(0,-100,100,30000),0);
 near(C.elmosDspTarget(0,-1,5,30000),-20000);
});
test('Signed temperature matrix retains both pressure limits',()=>{
 const p=P.create({pmin:-100,pmax:100,unit:'mbar',pCount:2,tCount:2,temperatures:[25,75]});
 const pts=p.points.map(x=>({pressure:x.pressure,temperature:x.temperature,adc_s:240*x.pressure+4*(x.temperature-25),adc_t:1000+140*(x.temperature-25)}));
 const f=C.fit(pts,{pmin:p.pmin,pmax:p.pmax,orderS:1,orderT:1,outputLimit:30000});
 assert.ok(f.stats.maxDigits<5);
});

test('Measured signed three-point hardware dataset reproduces quadratic correction',()=>{
 const pts=[[-100,-15389],[0,4576],[100,16112.5]].map(([pressure,adc_s])=>({pressure,adc_s,adc_t:2630,temperature:25}));
 const f=C.fit(pts,{pmin:-100,pmax:100,orderS:2,orderT:0,outputLimit:30000});
 assert.ok(f.stats.maxDigits<2,JSON.stringify(f.stats));
 assert.ok(f.registers.coeffs[8]>8000);
});
