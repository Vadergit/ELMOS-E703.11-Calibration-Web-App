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
 const f=new Function('$','st','outputProposalBusy','inferredOutputReference','currentLimit','canRefitOutputDsp','currentAnalogProposal','Event','show','isAnalog','calculateAnalogScaling','let manualOutputReference=null,outputEdited=false,manualScaling=false;const invalidateOutputPlan=()=>{};const renderOutputPreview=()=>{};'+block+'return {requestOutputPopup,finishOutputPopup}')($,st,()=>false,()=>candidate,()=>limit,()=>refit,()=>analog,class{},()=>{},()=>true,()=>{applied++;limit=Number($('outputManualDspLimit').value);candidate=null;});
 assert.ok(f.requestOutputPopup());assert.ok($('outputRiskDialog').open);
 assert.equal($('outputRiskTitle').textContent,'Scaling neu berechnen');
 assert.equal($('outputRiskApply').textContent,'Neu berechnen und weiter');
 assert.match($('outputRiskDescription').textContent,/Bestehende/);
 f.finishOutputPopup(true);assert.equal(limit,30000);assert.equal(applied,1);
 analog={s0:.55,s1:4.45};assert.ok(f.requestOutputPopup(()=>resumed++));
 f.finishOutputPopup(false);assert.equal(resumed,1);assert.equal(f.requestOutputPopup(),false);
 $('psscS0').value='.49';assert.ok(f.requestOutputPopup());st.sessionIndex=2;f.finishOutputPopup(true);assert.equal($('outputAnalogProposalApply').clicked,undefined);
 limit=32000;analog=null;assert.equal(f.requestOutputPopup(),false);
 st.calStaged=true;st.calfit={outputLimit:32000};refit=true;assert.equal(f.requestOutputPopup(),false);
});
test('output proposal has actual modal markup and both explicit triggers',()=>{
 const html=read('index.html'),src=read('expert.js');
 assert.match(html,/<dialog id="outputRiskDialog"/);
 assert.ok(src.includes('requestOutputPopup(()=>preset(true))'));
 assert.ok(src.includes('requestOutputPopup(()=>propose(event,true))'));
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
