'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const app=read('app.js'),g=read('guided.js');
function setup(){
 const st={port:{},sessionIndex:1,uid:{hex:'ABC'},chip:true,calpoints:[{pressure:0},{pressure:6}]};
 const fields={calDspLimit:{value:'32000'}};
 const section=app.slice(app.indexOf(' function dspRiskContext(){'),app.indexOf(' function guidedDspRetryAvailable(){'));
 const api=new Function('st','$','calibrationReferenceSnapshot',section+';return {dspRiskContext,dspRiskContextMatches}')(st,id=>fields[id],()=>({pmax:6}));
 return {st,fields,api};
}
test('DSP proposal rejects changed sensor, reference samples or limit',()=>{for(const change of [h=>h.st.sessionIndex++,h=>h.st.uid.hex='DEF',h=>h.st.calpoints.pop(),h=>h.fields.calDspLimit.value='30000',h=>h.st.port={}]){const h=setup(),saved=h.api.dspRiskContext();assert.equal(h.api.dspRiskContextMatches(saved),true);change(h);assert.equal(h.api.dspRiskContextMatches(saved),false);}});
// Guided automatic fitting was added before v0.7.516. Test the actual
// orchestrator, not the obsolete two-term model-gate expression. The RAM
// transaction is mocked; its own register/authorization tests remain separate.
async function checkGuidedFitRuntime(src){
 const start=src.indexOf(' async function runGuidedFixedFit(');
 const end=src.indexOf('\n }',start);
 assert.ok(start>=0&&end>start,'guided fit routine found');
 const routine=src.slice(start,end+3);
 const expected={orderS:1,orderT:0,fitMode:'standard',outputLimit:25000,total:2};
 let checks=0;
 async function scenario({retry=false,auto=false,fixed=false,change=()=>{},afterFit=()=>{},afterRam=()=>{},ready=false,writes=0,calcs=null}={}){
  const st={port:{},sessionIndex:1,uid:{hex:'ABC'},chip:true,calpoints:[{pressure:0},{pressure:6}]};
  const fields={calSOrder:{value:'1'},calTOrder:{value:'0'},calFitMode:{value:'standard'},calDspLimit:{value:'25000'},calRamStageMsg:{classList:{contains:k=>k==='success'&&!!st.calStaged}},dspRiskDialog:{open:false},calFitMsg:{classList:{contains:()=>false}},calTempFallback:{hidden:true},calDspProposal:{hidden:true},calApplyRam:{disabled:false}};
  const ctx={st,fields,reference:{pmax:6},onPage:true,endpoints:true,settingsCurrent:true};
  let applied=0,calculated=0;
  const initialPoints=JSON.stringify(st.calpoints);
  const fit={outputLimit:25000,stats:{maxDigits:1,lowSignalHubWarning:false},ignoredTemperaturePoints:0};
  const api=new Function('st','$','ELMOS_GUIDED_PLAN','calEndpointsReady','calibrationReadinessReason','coefficientSettingsCurrent','calibrationReferenceSnapshot','calcCoefficients','guidedFitArchivePromise','applyCalRam','sleep','currentProductTke',routine+';return runGuidedFixedFit')(
   st,id=>fields[id],{fixedFitModel:()=>fixed},()=>ctx.endpoints,()=> 'missing endpoints',()=>ctx.settingsCurrent,()=>ctx.reference,
   ()=>{calculated++;st.calfit=fit;afterFit(ctx,fit);},null,async()=>{applied++;st.calStaged=true;afterRam(ctx);},async()=>{throw Error('unexpected waiting in fixture');},()=>0);
  change(ctx);
  const result=await api(expected,()=>ctx.onPage,retry,auto);
  assert.equal(result.state,ready?'ready':'stopped',result.reason);
  assert.equal(applied,writes,'guarded RAM transaction count');
  if(calcs!==null)assert.equal(calculated,calcs,'calculation count');
  if(ready)assert.equal(JSON.stringify(st.calpoints),initialPoints,'reference sample matrix preserved');
  checks++;
 }
 await scenario({calcs:0});
 for(const mode of [{retry:true},{auto:true},{fixed:true}]){
  await scenario({...mode,ready:true,writes:1,calcs:1});
  for(const change of [
   c=>{c.onPage=false},c=>{c.st.chip=false},c=>{c.st.port=null},c=>{c.st.closing=true},
   c=>{c.st.nvmWorking=true},c=>{c.st.nvmAttempting=true},c=>{c.st.nvmRechecking=true},
   c=>{c.st.afeWriteActive=true},c=>{c.st.ramMeasurementStarting=true},c=>{c.st.diagRunning=true},
   c=>{c.fields.calDspLimit.value='24000'},c=>{c.fields.calSOrder.value='2'},
   c=>{c.st.calpoints.pop()},c=>{c.endpoints=false}
  ])await scenario({...mode,change,calcs:0});
  for(const afterFit of [
   c=>{c.st.uid.hex='DEF'},c=>{c.st.sessionIndex++},c=>{c.st.port={}},
   c=>{c.st.calpoints[0].pressure=1},c=>{c.reference.pmax=7},
   c=>{c.settingsCurrent=false},c=>{c.fields.calApplyRam.disabled=true},
   c=>{c.fields.dspRiskDialog.open=true},c=>{c.fields.calTempFallback.hidden=false},
   c=>{c.fields.calDspProposal.hidden=false},(c,f)=>{f.stats.maxDigits=101},
   (c,f)=>{f.stats.lowSignalHubWarning=true},(c,f)=>{f.ignoredTemperaturePoints=1},
   (c,f)=>{f.outputLimit=31000},c=>{c.st.nvmWorking=true}
  ])await scenario({...mode,afterFit,calcs:1});
  for(const afterRam of [
   c=>{c.st.calStaged=false},c=>{c.st.uid.hex='DEF'},c=>{c.fields.dspRiskDialog.open=true}
  ])await scenario({...mode,afterRam,writes:1,calcs:1});
 }
 return checks;
}
test('guided retry preserves existing reference matrix and uses guarded RAM path',async()=>{
 assert.match(g,/plan=Object.freeze\(\{\.\.\.previous,outputLimit:limit\}\)/);
 assert.match(g,/await runFixedFit\(expected,true\)/);
 assert.match(g,/result.state==='ready'&&state\(\).calStaged/);
 for(const runtime of ['app.js','beta-runtime/app.js'])await checkGuidedFitRuntime(read(runtime));
});
