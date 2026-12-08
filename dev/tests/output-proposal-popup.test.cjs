const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('output proposal modal supports missing reference, accept, keep and stale-session rejection',()=>{
 const s=read('expert.js');
 const block=s.slice(s.indexOf('  let outputPopupContext=null'),s.indexOf('  function preset(skipPopup=false)'));
 const fields=new Map(),$=id=>{if(!fields.has(id))fields.set(id,{value:'',checked:false,hidden:false,open:false,showModal(){this.open=true},close(){this.open=false},click(){this.clicked=(this.clicked||0)+1},setCustomValidity(){},reportValidity(){},get valueAsNumber(){return this.value===''?NaN:Number(this.value)}});return fields.get(id)};
 $('expertOutputMode').value='1';$('psscS0').value='.5';$('psscS1').value='4.5';
 const st={uid:{hex:'A'},port:{},sessionIndex:1,calStaged:false};
 let limit,candidate=30000,analog=null,refit=false,resumed=0,applied=0;let manualOutputReference=null,outputEdited=false,manualScaling=false;
 const f=new Function('$','st','outputProposalBusy','inferredOutputReference','currentLimit','canRefitOutputDsp','currentAnalogProposal','reuseExistingAnalogReference','applyAnalogProposal','Event','show','isAnalog','calculateAnalogScaling','let manualOutputReference=null,outputEdited=false,manualScaling=false;const invalidateOutputPlan=()=>{};const renderOutputPreview=()=>{};'+block+'return {requestOutputPopup,finishOutputPopup}')($,st,()=>false,()=>candidate,()=>limit,()=>refit,()=>analog,()=>false,()=>{analog=null;return true},class{},()=>{},()=>true,()=>{applied++;limit=Number($('outputManualDspLimit').value);candidate=null;});
 assert.ok(f.requestOutputPopup());assert.ok($('outputRiskDialog').open);
 assert.equal($('outputRiskTitle').textContent,'DSP-Referenz prüfen');
 assert.equal($('outputRiskApply').textContent,'Übernehmen und neu berechnen');
 assert.match($('outputRiskDescription').textContent,/Bestehende/);
 f.finishOutputPopup(true);assert.equal(limit,30000);assert.equal(applied,1);
 analog={s0:.55,s1:4.45};assert.ok(f.requestOutputPopup(()=>resumed++));
 f.finishOutputPopup(false);assert.equal(resumed,0);assert.equal(f.requestOutputPopup(()=>resumed++),true);f.finishOutputPopup(true);assert.equal(resumed,1);analog={s0:.55,s1:4.45};
 $('psscS0').value='.49';assert.ok(f.requestOutputPopup());st.sessionIndex=2;f.finishOutputPopup(true);assert.equal($('outputAnalogProposalApply').clicked,undefined);
 limit=32000;analog=null;assert.equal(f.requestOutputPopup(),false);
 st.calStaged=true;st.calfit={outputLimit:32000};refit=true;assert.equal(f.requestOutputPopup(),false);
});
test('output proposal has actual modal markup and both explicit triggers',()=>{
 const html=read('index.html'),src=read('expert.js');
 assert.match(html,/<dialog id="outputRiskDialog"/);
 assert.ok(src.includes('requestOutputPopup(()=>preset(true))'));
 assert.ok(src.includes('requestOutputPopup(()=>propose(event))'));
 assert.ok(!src.includes('if(event.isTrusted)requestOutputPopup()'));
 assert.doesNotMatch(src,/\n\s+requestOutputPopup\(\);/);
});

test('clipping must encompass dynamic S0/S1 limits without forbidding wider limits',()=>{
 const src=read('expert.js');
 const block=src.slice(src.indexOf('  function clippingInputError('),src.indexOf('  function syncClippingValidity('));
 const validate=new Function(block+'return clippingInputError')();
 for(const [vdd,s0,s1,lo,hi] of [[5,.5,4.5,.3,4.7],[5,.5,4.5,.5,4.5],[3.3,.4,2.8,.2,3.1]])assert.equal(validate(vdd,s0,s1,lo,hi),'');
 for(const [vdd,s0,s1,lo,hi] of [[5,.5,4.5,.6,4.7],[5,.5,4.5,.3,4.4],[5,.5,4.5,-.1,4.7],[5,.5,4.5,.3,5.1],[3.3,.4,2.8,.45,3.1],[5,.5,4.5,NaN,4.7]])assert.ok(validate(vdd,s0,s1,lo,hi));
 assert.match(src,/function preset\(skipPopup=false\)\{\s+const clippingError=syncClippingValidity\(\);\s+if\(clippingError\)return;/);
 assert.match(src,/function propose\(event,skipPopup=false\)\{\s+const clippingError=syncClippingValidity\(\);\s+if\(clippingError\)return;/);
});

test('clipping-only recalculation retains proven original AODO words without a modal',()=>{
 const src=read('expert.js');
 const block=src.slice(src.indexOf('  function unchangedAnalogFit('),src.indexOf('  // Only open a modal on committed user actions'));
 const port={},uid={hex:'A',ser0:1,ser1:2},words=Array(64).fill(0);
 words[0]=1;words[1]=2;words[16]=(1<<9)|64;words[22]=0x0880;words[58]=3579;
 const st={chip:true,port,uid,sessionIndex:1,nvmBackup:words,nvmBackupVerified:true,nvmBackupProof:{port,session:1,uid:'A',words}};
 const r={uid:'A',port,session:1,en:words[16],ao:words[22],gainRaw:words[58],offsetRaw:0};
 const values={expertOutputMode:{value:'1'},psscVdd:{valueAsNumber:5},psscS0:{valueAsNumber:.5},psscS1:{valueAsNumber:4.5},outputClippingMode:{value:'on'}};
 const CAL={analogScaling:(s0,s1,vdd,limit)=>({gain:Math.floor(26214/limit*4096)/4096,offset:0})};
 const f=new Function('$','st','CAL','outputReadback','isAnalog','outputProposalBusy','inferredOutputReference','currentLimit','proposalClipping','let manualScaling=false,manualOutputReference=null;'+block+'return {fit:unchangedAnalogFit,reuse:reuseExistingAnalogReference,ref:()=>manualOutputReference}')(id=>values[id],st,CAL,r,m=>String(m)==='1',()=>false,()=>30000,()=>undefined,()=>[.3,4.7]);
 assert.ok(f.fit(30000));assert.equal(f.reuse(),true);assert.equal(f.ref().limit,30000);
 values.psscS1.valueAsNumber=4.4;assert.equal(f.fit(30000),null);assert.equal(f.reuse(),false);
 values.psscS1.valueAsNumber=4.5;st.sessionIndex=2;assert.equal(f.reuse(),false);
 st.sessionIndex=1;words[58]=3580;assert.equal(f.reuse(),false);
 assert.match(src,/if\(!editReference&&resume\)reuseExistingAnalogReference\(\);/);
});

test('pending output preview is neutral while the real diagnostic remains available',()=>{
 const src=read('expert.js');
 const status=src.slice(src.indexOf('  const outputPendingText='),src.indexOf('  function invalidateOutputPlan('));
 const preview=src.slice(src.indexOf('  function renderOutputPreview('),src.indexOf('  function calculateAnalogScaling('));
 const fields=new Map(),$=id=>{if(!fields.has(id)){const classes=new Set();fields.set(id,{value:'',valueAsNumber:NaN,checked:true,textContent:'',classList:{add:(...a)=>a.forEach(x=>classes.add(x)),remove:(...a)=>a.forEach(x=>classes.delete(x)),toggle:(x,on)=>on?classes.add(x):classes.delete(x),contains:x=>classes.has(x)}})}return fields.get(id)};
 $('expertOutputMode').value='1';$('psscVdd').valueAsNumber=5;$('psscS0').valueAsNumber=.5;$('psscS1').valueAsNumber=4.5;
 const st={chip:true,port:{},uid:{hex:'A'},sessionIndex:1};let limit;
 const run=new Function('$','st','currentLimit','isAnalog','syncClippingValidity','renderOutputReference','refreshOutputReadback','renderOutputProposals','manualReferenceCurrent',status+preview+'return {renderOutputPreview,markOutputCheck,reset:()=>{outputPreviewCheck=null;renderPendingOutput()}}')($,st,()=>limit,()=>true,()=>{},()=>{},()=>{},()=>{},()=>false);
 const panel=$('psscScalingPreview');
 assert.equal(run.renderOutputPreview().kind,'error');assert.ok(panel.classList.contains('pending'));assert.ok(!panel.classList.contains('invalid'));
 run.markOutputCheck();assert.equal(run.renderOutputPreview().kind,'error');assert.ok(panel.classList.contains('invalid'));assert.ok(!panel.classList.contains('pending'));
 limit=30000;$('expertScaleGain').valueAsNumber=.873779296875;$('expertScaleOffset').valueAsNumber=0;
 assert.equal(run.renderOutputPreview().kind,'success');assert.ok(!panel.classList.contains('invalid'));
 run.reset();run.renderOutputPreview();assert.ok(panel.classList.contains('pending'));
 run.markOutputCheck();st.sessionIndex++;run.renderOutputPreview();assert.ok(panel.classList.contains('pending'));
 assert.match(src,/function invalidateOutputPlan\(\)\{\s*outputEdited=true;\s*outputPreviewCheck=null;\s*renderPendingOutput\(\)/);
});
