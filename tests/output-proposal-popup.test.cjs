const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('output proposal modal supports missing reference, accept, keep and stale-session rejection',()=>{
 const s=read('expert.js');
 const block=s.slice(s.indexOf('  let outputPopupContext=null'),s.indexOf('  function preset(skipPopup=false)'));
 const fields=new Map(),$=id=>{if(!fields.has(id))fields.set(id,{value:'',checked:false,hidden:false,open:false,showModal(){this.open=true},close(){this.open=false},click(){this.clicked=(this.clicked||0)+1}});return fields.get(id)};
 $('expertOutputMode').value='1';$('psscS0').value='.5';$('psscS1').value='4.5';
 const st={uid:{hex:'A'},port:{},sessionIndex:1,calStaged:false};
 let limit,candidate=30000,analog=null,refit=false,resumed=0,applied=0;
 const f=new Function('$','st','outputProposalBusy','inferredOutputReference','currentLimit','canRefitOutputDsp','currentAnalogProposal','Event','show','isAnalog','calculateAnalogScaling',block+'return {requestOutputPopup,finishOutputPopup}')($,st,()=>false,()=>candidate,()=>limit,()=>refit,()=>analog,class{},()=>{},()=>true,()=>{applied++});
 $('outputManualDspLimit').dispatchEvent=()=>{limit=Number($('outputManualDspLimit').value);candidate=null};
 assert.ok(f.requestOutputPopup());assert.ok($('outputRiskDialog').open);
 f.finishOutputPopup(true);assert.equal(limit,30000);assert.equal(applied,1);
 analog={s0:.55,s1:4.45};assert.ok(f.requestOutputPopup(()=>resumed++));
 f.finishOutputPopup(false);assert.equal(resumed,1);assert.equal(f.requestOutputPopup(),false);
 $('psscS0').value='.49';assert.ok(f.requestOutputPopup());st.sessionIndex=2;f.finishOutputPopup(true);assert.equal($('outputAnalogProposalApply').clicked,undefined);
 limit=32000;analog=null;assert.ok(f.requestOutputPopup());assert.equal($('outputRiskApply').hidden,true);f.finishOutputPopup(false);
 st.calStaged=true;st.calfit={outputLimit:32000};refit=true;assert.ok(f.requestOutputPopup());assert.equal($('outputRiskApply').hidden,false);f.finishOutputPopup(true);assert.equal($('outputDspHeadroomApply').clicked,1);
});
test('output proposal has actual modal markup and both explicit triggers',()=>{
 const html=read('index.html'),src=read('expert.js');
 assert.match(html,/<dialog id="outputRiskDialog"/);
 assert.ok(src.includes('requestOutputPopup(()=>preset(true))'));
 assert.ok(src.includes('requestOutputPopup(()=>propose(event,true))'));
 assert.ok(src.includes('if(event.isTrusted)requestOutputPopup()'));
});
