const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('manual output reference is sensor/session-bound, validated and never overrides staged calibration',()=>{
 const src=read('expert.js');
 const block=src.slice(src.indexOf('  let manualOutputReference=null;'),src.indexOf('  function renderOutputReference()'));
 const st={chip:true,port:{},uid:{hex:'A'},sessionIndex:1,calStaged:false,calfit:null};
 let automatic;
 const f=new Function('st','getActiveDSPRange',block+'return {currentLimit,set:v=>{manualOutputReference=v}}')(st,()=>automatic);
 const manual=(limit)=>({uid:'A',port:st.port,session:1,limit});
 assert.equal(f.currentLimit(),undefined);
 automatic={limit:32000};assert.equal(f.currentLimit(),32000);
 f.set(manual(30000));assert.equal(f.currentLimit(),30000);
 for(const value of [999,32001,1000.5,NaN]){f.set(manual(value));assert.equal(f.currentLimit(),undefined);}
 f.set(manual(30000));st.calStaged=true;st.calfit={outputLimit:28000};assert.equal(f.currentLimit(),28000);
 st.calStaged=false;st.sessionIndex=2;assert.equal(f.currentLimit(),32000);
 st.sessionIndex=1;st.uid={hex:'B'};assert.equal(f.currentLimit(),32000);
 st.uid={hex:'A'};st.chip=false;assert.equal(f.currentLimit(),32000);
});
test('output reference is only in the popup, with expert edit and final write guard',()=>{
 assert.match(read('index.html'),/id="outputManualDspLimit"/);
 assert.ok(!read('index.html').includes('id="outputDspReference"'));
 assert.ok(read('guided.js').includes("moveId('outputReferenceEdit','gwExpertOutputFields')"));
 assert.match(read('index.html'),/<div id="outputRiskReferenceField" hidden>/);
 assert.ok(read('app.js').includes('st.outputOnlyPlan.limit!==expert.currentOutputLimit()'));
});
