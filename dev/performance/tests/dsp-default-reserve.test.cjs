const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('saturation retry prefers 30000, 28500 and 25000 before smaller steps',()=>{
 const s=read('app.js');
 const block=s.slice(s.indexOf(' function saturationDspLimit('),s.indexOf(' function applySuggestedDspLimit('));
 const retry=new Function(block+'return saturationDspLimit')();
 for(const [v,x] of [[32000,30000],[31000,30000],[30000,28500],[28500,25000],[25000,23500],[1000,null]])assert.equal(retry(v),x);
});
test('new calibration default is 30000; output has no DSP reserve prompt',()=>{
 assert.match(read('index.html'),/id="calDspLimit"[^>]*value="30000"/);
 assert.ok(read('guided-plan.js').includes('spec.outputLimit??30000'));
 assert.ok(!read('expert.js').includes('outputDspHeadroom'));
 assert.ok(!read('index.html').includes('outputDspHeadroom'));
});
