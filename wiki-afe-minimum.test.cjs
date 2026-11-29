'use strict';
const assert=require('node:assert/strict');
const {afeModel,minimumModel}=require('./wiki-afe-limits.js');
const cal=require('./calibration.js');
const p={offset:-.5,span:1.75,drift:.2,tke:5,sv:2.4,aadc:.953854,target:25000,g1:0,g2:0,dir:1,tol:false};
const o={dsp:25000,window:.8,bits:12,noise:5,error:.2,reserve:2};
let count=0;
for(const sv of [1.6,2,2.4])for(const g1 of [0,3.5,11])for(const g2 of [0,2,10])for(const dir of [-1,1])for(const tol of [false,true])for(const tke of [0,5,100]){
 const a={...p,sv,g1,g2,dir,tol,tke},z=minimumModel(a,afeModel(a),o);count++;
 if(z.best){assert.ok(z.best.minimum<=z.best.maxSpan+1e-9);assert.ok(afeModel({...a,span:z.best.minimum}).profiles.some(x=>x.ok&&x.g1===z.best.g1&&x.g2===z.best.g2&&x.k===z.best.k));}
 if(tke===100)assert.equal(z.best,null);
 assert.equal(Boolean(z.actual),z.intervals.some(([l,h])=>a.span>=l-1e-9&&a.span<=h+1e-9));
}
const m=minimumModel(p,afeModel(p),o);assert.ok(Math.abs(m.best.minimum-1.0964912280701755)<1e-9);
assert.ok(m.actual);assert.ok(!minimumModel({...p,span:.1},afeModel({...p,span:.1}),o).actual);
const x=m.actual,k=p.sv*x.gain*p.aadc*32768/1000,start=(p.offset*x.g1+x.dac)*p.sv*x.g2*p.aadc*32768/1000;
const pts=[.1,.9].map(fr=>({pressure:fr*100,adc_s:Math.round(start+p.span*k*fr),temperature:25}));
assert.ok(cal.fit(pts,{orderS:1,orderT:0,pmin:0,pmax:100,outputLimit:o.dsp}).stats.maxDigits<2);
console.log('Minimum span: '+count+' cases plus synthetic fit');
