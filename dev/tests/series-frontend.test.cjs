'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),P=require('../guided-plan.js');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8'),app=read('app.js'),guide=read('guided.js'),html=read('index.html');
const sig=new Function(guide.slice(guide.indexOf(' function seriesMatrixSignature'),guide.indexOf(' function readPointSettings'))+'return seriesMatrixSignature')();
test('DSP reset does not discard setpoints for any supported matrix',()=>{for(const [pCount,tCount,fitMode] of [[2,1,'full'],[2,2,'tk0'],[2,2,'full'],[2,3,'full'],[3,2,'full'],[5,2,'full']]){const p=P.create({pCount,tCount,fitMode,temperatures:[25,60,85].slice(0,tCount),outputLimit:28000});assert.equal(sig(p),sig({...p,outputLimit:32000}));assert.notEqual(sig(p),sig({...p,pmax:120}));}});
test('series capture resets offset and uses actual default, preserves safe restart and navigation',()=>{assert.match(app,/if\(!s.offset\)p\.afe\.offset=0/);assert.match(app,/Number\(\$\('calDspLimit'\)\.defaultValue\)/);assert.match(app,/if\(!s.dsp\)p\.dsp\.dspLimit=defaultLimit/);assert.match(html,/id="calDspLimit"[^>]*value="32000"/);assert.match(guide,/plan=applyPlan\(\);\s*visited\.add\(1\);visited\.add\(2\);\s*nextSensorPending=null;\s*goto\(3\)/);assert.match(guide,/seriesPointFields\?\.signature===seriesMatrixSignature\(p\)/);assert.match(guide,/requireAfe\?\.\(\)/);});
const transferSrc=app.slice(app.indexOf(' const seriesTransferDefaults'),app.indexOf(' async function connectGuided'));
function fixture({actual=[1,2,3],wanted=[4,5,6],disabled=false,verified=true,changed=false,fail=false}={}){
 const st={port:{},sessionIndex:1,chip:true,uid:{hex:'new'},filterWords:actual};let written=0,imported=0;
 const el={dataset:{},disabled,defaultValue:'32000'},deps={st,CAL:{},ELMOS_CONFIG:{validate:p=>p},hasCurrentNvmBackup:()=>verified,selectedTemperatureSource:()=> 'internal',applySeriesConfig:async()=>{imported++;if(changed)st.uid.hex='other'},configIncluded:()=>[],renderFilterProfile:()=>{},filterProfiles:[['known',[4,5,6]]],applyFilterProfile:async()=>{written++;if(!fail)st.filterWords=[4,5,6]},$:()=>el};
 const fn=new Function(...Object.keys(deps),transferSrc+'return applyNextSensorSettings')(...Object.values(deps));
 return {run:()=>fn({profile:{afe:{pga1:1,pga2:2,offset:3,bridgeInvert:1},dsp:{dspLimit:28000},output:{mode:'1'},alarm:{mode:'skip'}},filterWords:wanted,temperatureSource:'internal'}),counts:()=>[imported,written]};
}
test('documented ADC filter is transferred; identical filter needs no write',async()=>{let f=fixture();assert.equal((await f.run()).filterConfirmed,true);assert.deepEqual(f.counts(),[1,1]);f=fixture({actual:[4,5,6]});assert.equal((await f.run()).filterConfirmed,true);assert.deepEqual(f.counts(),[1,0]);});
test('unknown or unavailable filter is never blindly written; failed readback is not confirmed',async()=>{for(const opts of [{wanted:[7,8,9]},{disabled:true},{fail:true}]){const f=fixture(opts),result=await f.run();assert.equal(result.filterConfirmed,false);assert.ok(result.warning);assert.equal(f.counts()[1],opts.fail?1:0);}});
test('UID change and unverified original NVM block filter transfer',async()=>{for(const opts of [{verified:false},{changed:true}]){const f=fixture(opts);await assert.rejects(f.run(),/nicht bestätigt|geändert/);assert.equal(f.counts()[1],0);}});

const selectionSrc=app.slice(app.indexOf(' const seriesTransferDefaults'),app.indexOf(' // Use only the existing documented filter-write path'));
const selection=new Function(selectionSrc+'return {seriesTransferSelection,seriesTransferProfile}')();
test('all transfer choices preserve prior profile and reset only selected parameters',()=>{const previous={afe:{pga1:1,pga2:2,offset:3,bridgeSupply:1,bridgeInvert:1},dsp:{dspLimit:28000},output:{mode:'1'},alarm:{mode:'edit',settings:{limit:28000}}},current={pga1:0,pga2:0,bridgeInvert:0},defaults={mode:'keep'};const p=selection.seriesTransferProfile(previous,{},current,32000,defaults);assert.equal(p.afe.offset,0);assert.equal(p.dsp.dspLimit,32000);assert.equal(p.afe.pga1,1);assert.equal(previous.afe.offset,3);const q=selection.seriesTransferProfile(previous,{offset:true,dsp:true,pga1:false,pga2:false,bridgeSupply:false,bridgeInvert:false,output:false,alarm:false},current,32000,defaults);assert.deepEqual(q.afe,{pga1:0,pga2:0,offset:3,bridgeInvert:0});assert.equal(q.dsp.dspLimit,28000);assert.equal(q.output.mode,'keep');assert.equal(q.alarm.mode,'skip');});
test('series preferences persist and unchecked plan returns to planning; NVM uses real write button gate',()=>{assert.ok(guide.includes("localStorage.setItem(SERIES_PREFERENCE_KEY,JSON.stringify(values))"));assert.ok(guide.includes("if(pending.selection.plan&&pending.fields"));assert.ok(guide.includes("ready=!$('nvmProgram').disabled"));assert.ok(guide.includes("message.classList.contains('error')"));assert.ok(guide.includes("gwNvmMore"));});

test('optional USER-ID is visible before NVM preparation and edits invalidate the old write plan',()=>{assert.ok(guide.includes("moveId('nvmUserIdField','gwNvmIdentification')"));assert.ok(guide.indexOf('id="gwNvmIdentification"')<guide.indexOf('id="gwNvmPrepare"'));assert.ok(app.includes("bridgeSupply,userId:requestedNvmUserId()"));assert.match(app,/\$\('nvmUserId'\)\.addEventListener\('input',\(\)=>\{[\s\S]*?st\.calImage=null/);assert.ok(app.includes("modified[30]!==(requestedNvmUserId()??initial[30])"));const fn=new Function('$',app.slice(app.indexOf(' function parseNvmUserId('),app.indexOf(' function refreshNvmUserIdPreview('))+'return requestedNvmUserId');assert.equal(fn(()=>({value:'',dataset:{format:'hex'}}))(),undefined);assert.equal(fn(()=>({value:'00AF',dataset:{format:'hex'}}))(),175);assert.throws(()=>fn(()=>({value:'NAME',dataset:{format:'hex'}}))(),/Hex/);assert.equal(fn(()=>({value:'175',dataset:{format:'decimal'}}))(),175);assert.throws(()=>fn(()=>({value:'65536',dataset:{format:'decimal'}}))(),/65535/);});

test('sensor swap separates instructions and all ten saved options without changing action IDs',()=>{const swap=guide.slice(guide.indexOf('<section id="gwSwapPage"'),guide.indexOf('</section>',guide.indexOf('<section id="gwSwapPage"')));assert.ok(swap.indexOf('gw-swap-instructions')<swap.indexOf('gw-swap-settings'));assert.ok(swap.indexOf('id="gwSwapConnect"')<swap.indexOf('gw-swap-settings'));assert.ok(swap.indexOf('seriesOptionMarkup()')>swap.indexOf('gw-swap-settings'));assert.ok(swap.includes('id="gwSwapChoose"'));assert.ok(swap.includes('id="gwSwapCancel"'));const css=read('guided.css');assert.ok(css.includes('#gwSwapPage[hidden]{display:none!important}'));assert.ok(css.includes('.gw-swap-settings .gw-series-grid{grid-template-columns:minmax(0,1fr)'));});

test('new calibration clears stale NVM feedback; success summary requires real NVM state',()=>{
 const panel={hidden:false,dataset:{state:'success'}},label={textContent:'old success'},bar={hidden:false,removeAttribute(k){this.removed=k}};
 const f=new Function('$',app.slice(app.indexOf(' function clearNvmWriteFeedback('),app.indexOf(' function nvmWriteFeedback('))+'return clearNvmWriteFeedback') (id=>({nvmWriteStatus:panel,nvmWriteStatusText:label,nvmWriteBar:bar})[id]);
 f();assert.equal(panel.hidden,true);assert.equal(panel.dataset.state,undefined);assert.equal(label.textContent,'');assert.equal(bar.hidden,true);assert.equal(bar.removed,'value');
 assert.match(app,/const erasePoints=\(\)=>\{\s*clearNvmWriteFeedback\(\)/);
 assert.match(app,/!st\.nvmDone&&\['success','warn'\]\.includes\(writeFeedback\?\.dataset\.state\)/);
 assert.match(guide,/s\.nvmDone\?'NVM erfolgreich verifiziert':ready\?/);
 assert.match(read('guided.css'),/#gwPage9 \.gw-nvm-compact\{max-width:760px/);
});

test('guided one-click NVM chains fresh preparation and existing write gate; failure never writes',async()=>{
 const src=app.slice(app.indexOf(' async function prepareAndProgramGuidedNvm('),app.indexOf(' async function nvmProgram(){'));
 for(const scenario of ['ok','prepare-fails','gate-blocked','uid-changed','inactive','busy']){
  const st={port:{},sessionIndex:1,uid:{hex:'A'},chip:true,calImage:{old:true},nvmAttempting:scenario==='busy'};let writes=0,prepares=0,errors=[];
  const els={nvmPrepare:{disabled:false},nvmProgram:{disabled:scenario==='gate-blocked'},nvmMsg:{textContent:'plan error'},nvmWritePrereq:{textContent:'blocked'}};
  const deps={st,window:{ELMOS_GUIDED:{wantsCombinedNvm:()=>scenario!=='inactive'}},$:id=>els[id],renderFlowState:()=>{},withProgress:async(l,fn)=>fn(),prepareNvmOperation:async()=>{prepares++;assert.equal(st.calImage,null);assert.equal(st.nvmAttempting,true);if(scenario!=='prepare-fails')st.calImage={fresh:true};if(scenario==='uid-changed')st.uid.hex='B'},nvmProgram:async()=>{assert.equal(st.nvmAttempting,false);assert.equal(st.calImage.fresh,true);writes++},nvmWriteFeedback:(m,state)=>{if(state==='error')errors.push(m)}};
  await new Function(...Object.keys(deps),src+'return prepareAndProgramGuidedNvm')(...Object.values(deps))();
  assert.equal(writes,scenario==='ok'?1:0,scenario);assert.equal(prepares,['inactive','busy'].includes(scenario)?0:1,scenario);
  if(['prepare-fails','gate-blocked','uid-changed'].includes(scenario)){assert.equal(st.calImage,null);assert.equal(errors.length,1);}
 }
});
