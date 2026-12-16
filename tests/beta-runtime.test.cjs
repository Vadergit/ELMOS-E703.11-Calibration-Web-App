'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
function run(master,flags={},failed=false,search=''){
 const writes=[],keys=[],window={location:{search},localStorage:{getItem:key=>{keys.push(key);return JSON.stringify({master,flags})}}};
 const document={readyState:'loading',addEventListener:()=>{},write:x=>writes.push(x)};
 const ctx=vm.createContext({window,document,URLSearchParams,sessionStorage:{getItem:key=>{keys.push(key);return failed?'1':null}}});
 for(const file of ['feature-flags.js','beta-runtime.js'])vm.runInContext(fs.readFileSync(file,'utf8'),ctx);
 for(const m of html.matchAll(/<script>(if\(window\.ELMOS_BETA[^]*?)<\/script>/g))vm.runInContext(m[1],ctx);
 return {writes,keys,api:window.ELMOS_BETA}
}
const all=Object.fromEntries(['autoCalibration','pressureVerify','pressureLog','climateCal','climateVerify','climateLog','dpi','pace','cts'].map(k=>[k,true]));
test('master off loads only original application scripts',()=>{const r=run(false,all);assert.equal(r.api.active,false);assert.equal(r.writes.length,6);assert.ok(r.writes.every(x=>!x.includes('beta-runtime/')));assert.ok(r.writes.some(x=>x.includes('src="app.js?')));assert.match(html,/<script src="guided\.js\?v=/);assert.match(html,/<script src="guided-auto-afe\.js\?v=/)});
test('individual feature dependencies and isolation',()=>{for(const [flag,device,filename] of [['autoCalibration','dpi','auto-calibration.js'],['pressureVerify','pace','automatic-pressure-test.js'],['pressureLog','dpi','automatic-pressure-test.js'],['climateCal','cts','climate-automation.js'],['climateVerify','cts','climate-automation.js'],['climateLog','cts','climate-automation.js']]){const flags={[flag]:true,...(device?{[device]:true}:{})};const r=run(true,flags);assert.equal(r.api.on(flag),true);assert.ok(r.writes.some(x=>x.includes(filename)));for(const f of ['auto-calibration.js','automatic-pressure-test.js','climate-automation.js'])if(f!==filename)assert.ok(!r.writes.some(x=>x.includes('src="'+f+'?')));if(device)assert.equal(run(true,{[flag]:true}).api.active,false)}});
test('all features, unknown flags, fallback',()=>{assert.equal(run(true,{unknown:true,autoAfe:true}).api.active,false);assert.equal(run(true,{autoAfe:true}).api.on('autoAfe'),false);const r=run(true,all);assert.ok(r.api.active);for(const f of ['auto-calibration.js','automatic-pressure-test.js','climate-automation.js'])assert.ok(r.writes.some(x=>x.includes('src="'+f+'?')));assert.equal(run(true,all,true).api.active,false)});

test('beta script requests have a shared revision and report the failing URL',()=>{const r=run(true,{autoCalibration:true,dpi:true});const beta=r.writes.filter(x=>x.includes('onerror='));assert.ok(beta.length>0);for(const s of beta){assert.ok(s.includes('betaLoad='+fs.readFileSync('beta-runtime.js','utf8').match(/loadRevision='([^']+)'/)[1]));assert.match(s,/ELMOS_BETA\.fail\(this\.src\)/)}});


test('both Main runtimes expose the guided AFE checkpoint and progress API',()=>{
 for(const file of ['app.js','beta-runtime/app.js']){
  const src=fs.readFileSync(file,'utf8');
  const api=src.slice(src.indexOf('window.ELMOS_GUIDED_API=Object.freeze({'));
  assert.match(api,/\bsaveGuidedAfeCheckpoint\s*,/);
  assert.match(api,/\bsaveGuidedProgress\s*:/);
  const start=src.indexOf(' async function saveGuidedAfeCheckpoint('),end=src.indexOf('\n }',start)+3;
  assert.ok(start>=0&&end>start);
  const f=src.slice(start,end);
  assert.match(f,/hasCurrentNvmBackup\(\)/);assert.match(f,/readCalibrationUid\(\)/);assert.match(f,/readCalibrationProfile\(\)/);assert.match(f,/persistCalibrationDraft\(/);
 }
});


test('AFE-only checkpoint permits first measurement; actual saved points require explicit recovery',()=>{
 for(const file of ['app.js','beta-runtime/app.js']){
  const src=fs.readFileSync(file,'utf8');
  const guard=src.match(/if\(([^\n]+)\)throw Error\('Gesicherte Messpunkte vorhanden\./);
  assert.ok(guard,file);
  const blocked=(saved,points=[],restoringDraft=false)=>vm.runInNewContext(guard[1],{saved,st:{calpoints:points},restoringDraft});
  assert.equal(!!blocked(null),false);
  assert.equal(!!blocked({points:[],guided:{stage:4,plan:{}}}),false);
  assert.equal(!!blocked({points:[{adc_s:123}]}),true);
  assert.equal(!!blocked({points:[{adc_s:123}]},[],true),false);
  assert.equal(!!blocked({points:[{adc_s:123}]},[{adc_s:123}]),false);
  assert.match(src,/const available=!demoEnabled&&!!st\.uid\?\.hex&&!!storedCalibrationCheckpoint\(st\.uid\.hex\)\?\.points\?\.length;/);
  assert.match(src,/R\.matchingOriginal\(indexed\.found,st\.nvmBackup\)/);
  assert.match(src,/retireCalibrationRecovery\(id,'nvm-verified'\)/);
 }
});


test('both guided runtimes expose the session-bound NVM proof required by output-only entry',()=>{
 const guided=fs.readFileSync('guided.js','utf8');
 assert.match(guided,/await window\.ELMOS_GUIDED_API\.prepareStandaloneOutput\(\)/);
 assert.match(guided,/!current\.currentNvmBackup\)throw Error/);
 assert.match(guided,/if\(task==='output'\)\{goto\(7\);return\}/);
 for(const file of ['app.js','beta-runtime/app.js']){
  const src=fs.readFileSync(file,'utf8');
  const api=src.slice(src.indexOf('window.ELMOS_GUIDED_API=Object.freeze({'));
  const state=api.slice(api.indexOf('state:()=>({'),api.indexOf('navigate:n=>step(n)'));
  const proof=state.match(/currentNvmBackup:\s*([^,]+),/);
  assert.ok(proof,file);
  assert.equal(proof[1],'hasCurrentNvmBackup()');
  for(const verified of [true,false]){
   assert.equal(vm.runInNewContext(proof[1],{hasCurrentNvmBackup:()=>verified}),verified,file);
  }
  assert.match(api,/prepareStandaloneOutput:async\(\)=>\{[^]*?if\(!await nvmScan\(\{expertRead:true\}\)\|\|!hasCurrentNvmBackup\(\)\)throw Error/);
 }
});


test('new standalone output proposal clears previous write completion without invalidating original NVM',()=>{
 const expert=fs.readFileSync('expert.js','utf8');
 // Match the normal output-only staging block, not the earlier SDA-specific paths.
 const blocks=[...expert.matchAll(/^[ \t]*st\.outputOnlyPlan=plan;st\.restorePlan=null;st\.calImage=plan;[ \t]*\r?\n(?:[ \t]*\/\/[^\r\n]*\r?\n)*[ \t]*st\.nvmDone=false;st\.postBootProof=null;st\.programmedSnapshot=null;[ \t]*\r?\n[ \t]*st\.expertOutputPlan=values;/gm)];
 assert.equal(blocks.length,1,'normal output-only staging block must be unique');
 const block=blocks[0];
 const original=Array(64).fill(0),proof={uid:'sensor'},plan={uid:'sensor',outputOnly:true,changes:[{index:59}]},values={mode:'1',clipping:true};
 for(const completed of [false,true]){
  const st={nvmDone:completed,postBootProof:{uid:'sensor'},programmedSnapshot:{session:1},nvmBackup:original,nvmBackupVerified:true,nvmBackupProof:proof};
  vm.runInNewContext(block[0],{st,plan,values});
  assert.equal(st.nvmDone,false);
  assert.equal(st.postBootProof,null);
  assert.equal(st.programmedSnapshot,null);
  assert.equal(st.nvmBackup,original);
  assert.equal(st.nvmBackupVerified,true);
  assert.equal(st.nvmBackupProof,proof);
  assert.equal(st.calImage,plan);
  assert.equal(st.outputOnlyPlan,plan);
 }
 const guided=fs.readFileSync('guided.js','utf8');
 assert.match(guided,/page\.classList\.toggle\('gw-nvm-done',!!s\.nvmDone&&!busy\)/);
 assert.match(guided,/if\(stage===9\)\{if\(!s\.nvmDone\)/);
});


test('DEV flags and fallback state are separate from Main',()=>{
 const main=run(false),dev=run(false,{},false,'?dev=1&demo=1');
 assert.ok(main.keys.includes('elmos.beta.flags.v1'));
 assert.ok(main.keys.includes('elmos.beta.startup-failed.v1'));
 assert.ok(dev.keys.includes('elmos.dev.beta.flags.v1'));
 assert.ok(dev.keys.includes('elmos.dev.beta.startup-failed.v1'));
 assert.ok(!dev.keys.some(k=>k.startsWith('elmos.beta.')));
 assert.equal(dev.api.active,false);
});
