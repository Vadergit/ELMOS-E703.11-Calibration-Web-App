'use strict';
const assert=require('node:assert/strict');
const {afeModel}=require('./wiki-afe-limits.js');
const base={offset:-.5,span:3.7,drift:.2,tke:5,sv:2.4,aadc:.953854,target:25000,g1:0,g2:0,dir:1,tol:false};
let count=0;
for(const sv of [1.6,2,2.4])for(const g1 of [0,3.5,6,8.5,11])for(const g2 of [0,2,10])for(const dir of [-1,1])for(const tol of [false,true]){
 const p={...base,sv,g1,g2,dir,tol},q=afeModel(p);count++;
 assert.equal(Boolean(q.best),q.intervals.some(([l,h])=>p.offset>=l-1e-9&&p.offset<=h+1e-9));
 for(const x of q.profiles.filter(x=>x.ok)){assert.ok(x.peak<=q.lim+1e-9);assert.ok(p.offset+q.lo>=x.preL-1e-9&&p.offset+q.hi<=x.preH+1e-9);}
 if(q.maxSpan){const s=q.maxSpan.maxSpan;assert.ok(afeModel({...p,span:s}).best);assert.ok(!afeModel({...p,span:s+1e-5}).best);}
 if(q.maxDrift){const d=q.maxDrift.maxDrift;assert.ok(afeModel({...p,drift:d}).best);assert.ok(!afeModel({...p,drift:d+1e-5}).best);}
}
assert.ok(!afeModel({...base,offset:200}).best);
assert.ok(!afeModel({...base,span:1000}).best);
assert.throws(()=>afeModel({...base,span:-1}));
assert.throws(()=>afeModel({...base,aadc:0}));
assert.ok(Math.abs(afeModel({...base,g1:11,g2:10}).profiles.find(x=>x.k===0).H-700/(2.4*110))<1e-9);
console.log('AFE limits regression: '+count+' profile combinations + invalid inputs / datasheet example');
