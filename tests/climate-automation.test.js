const test=require('node:test'),assert=require('node:assert/strict');
const CTS=require('../temperature-controller.js'),climate=require('../climate-automation.js'),core=require('../beta-runtime/archive-core.js');
test('CTS manufacturer frames, reply checksum and address',()=>{
 assert.deepEqual(Array.from(CTS.frame(1,'A0')),[2,129,193,176,240,3]);
 assert.deepEqual(Array.from(CTS.frame(1,'a0 -14.5')),[2,129,225,176,160,173,177,180,174,181,195,3]);
 assert.equal(CTS.decode(CTS.frame(1,'A0 -14.5 -13.8'),1),'A0 -14.5 -13.8');
 assert.deepEqual(CTS.analog('A0 -14.5 -13.8','A0'),{first:-14.5,second:-13.8});
 const b=CTS.frame(1,'S');b[3]^=1;assert.throws(()=>CTS.decode(b,1),/XOR/);assert.throws(()=>CTS.decode(CTS.frame(2,'S'),1),/Adresse/);
});
test('CTS mock: bounds, start, soak, stop and reject foreign program',async()=>{
 let running=false,set=20,program='P000';
 const io={query:async cmd=>{if(cmd==='P')return program;if(cmd==='S')return 'S'+(running?1:0)+'01000000';if(cmd==='G0')return 'G0 -40.0 125.0';if(cmd==='A0')return 'A0 '+CTS.temperatureField(set)+' '+CTS.temperatureField(set);if(cmd.startsWith('a0 ')){set=Number(cmd.slice(3));return 'a'}if(cmd==='s1 1'){running=true;return 's1'}if(cmd==='s1 0'){running=false;return 's1'}throw Error(cmd)}};
 const d=new CTS.CTS(io,{channel:0,min:15,max:35});await d.init();await assert.rejects(d.setTemperature(40),/Grenzen/);await d.setTemperature(30);
 assert.equal((await CTS.stable(d,30,{holdMs:1,soakMs:1,timeoutMs:1000,interval:1})).c,30);
 await d.stop();assert.equal(running,false);program='P001';await assert.rejects(d.init(),/Fremdprogramm/);
});
const base={axis:'temperature',task:'verify',min:15,max:35,span:6,fixed:0,temps:'20,30,20',pressures:'0,25,50,75,100,75,50,25,0',cycles:2,repeats:2,samples:12,fit:'full'};
test('temperature alone, combined curves and distinct TK0/TKE plans',()=>{
 assert.equal(climate.buildPlan(base,core).steps.length,6);assert.equal(climate.buildPlan({...base,axis:'combined'},core).steps.length,54);
 assert.equal(climate.buildPlan({...base,axis:'combined',task:'calibrate',temps:'20,30',fit:'tk0'},core).steps.length,3);
 assert.equal(climate.buildPlan({...base,axis:'combined',task:'calibrate',temps:'20,30'},core).steps.length,4);
 assert.throws(()=>climate.buildPlan({...base,temps:'20,40'},core));assert.throws(()=>climate.buildPlan({...base,axis:'combined',pressures:'0,110'},core));
});
test('independent host temperature reference fit without pressure coefficients',()=>{
 const fit=climate.linearTemperature([{adc:100,c:20},{adc:200,c:30},{adc:300,c:40}]);
 assert.equal(fit.slopeCPerDigit,.1);assert.equal(fit.offsetC,10);assert.equal(fit.maxResidualC,0);
 assert.throws(()=>climate.linearTemperature([{adc:100,c:20},{adc:100,c:30}]));
});
test('partial climate measurement retained in archive',()=>assert.equal(core.hasMeaningfulData({events:[{kind:'climate_measurement_group',data:{adcT:123}}]}),true));

test('six independent pressure checks at both temperatures and strict temperature verdict',()=>{
 const matrix=climate.verificationMatrix([20,80],6);
 assert.deepEqual(matrix.map(x=>[x.temperature,x.pressure]),[[80,0],[80,3],[80,6],[20,0],[20,3],[20,6]]);
 assert.throws(()=>climate.verificationMatrix([20,21],6));
 const base={raw:0,rawT:1234,actualT:80.1,limit:28000,span:6,referenceP:3.0001,referenceT:80,pTolerance:.012,tTolerance:.5};
 assert.equal(climate.verificationResult(base).pass,true);
 assert.equal(climate.verificationResult({...base,actualT:82}).pass,false);
 assert.equal(climate.verificationResult({...base,raw:null}).pass,false);
 assert.equal(climate.verificationResult({...base,referenceP:null}).pass,false);
 assert.equal(climate.verificationResult({...base,postBoot:true,status:0}).pass,false);
 assert.equal(climate.verificationResult({...base,postBoot:true,status:8}).pass,true);
 assert.equal(climate.verificationResult({...base,postBoot:true,status:0x408}).pass,false);
});

test('expanded CTS calibration matrices match SSC slot order and verification limits',()=>{
 const opts={...base,axis:'combined',task:'calibrate',min:15,max:60,temps:'20,40',fit:'full'};
 const p=climate.buildPlan({...opts,pressureCount:3},core);
 assert.equal(p.steps.length,6);assert.equal(p.orderS,2);assert.equal(p.orderT,1);
 assert.deepEqual(p.steps.map(x=>x.slot),['lo',1,'hi',2,3,4]);
 assert.deepEqual(p.steps.map(x=>x.pressure),[0,3,6,0,3,6]);
 assert.equal(climate.buildPlan({...opts,pressureCount:5},core).steps.length,10);
 const three=climate.buildPlan({...opts,pressureCount:3,temps:'20,40,60'},core);
 assert.equal(three.steps.length,9);assert.equal(three.orderT,2);
 assert.equal(climate.verificationMatrix(three.temps,6).length,9);
 assert.throws(()=>climate.buildPlan({...opts,pressureCount:4,temps:'20,40,60'},core),/max. 10/);
 assert.throws(()=>climate.buildPlan({...opts,pressureCount:3,fit:'tk0'},core));
});

test('legacy CTS timeout requires local approval and fresh read-only connection',async()=>{let opens=0;const calls=[];const io={query:async cmd=>{calls.push(cmd);if(cmd==='P')return 'P000';if(cmd==='S')return 'S000000000';if(cmd==='A0')return 'A0 024.6 025.0';if(cmd==='G0'){const e=Error('no RX');e.code='CTS_NO_RX_TIMEOUT';throw e}throw Error(cmd)},reopen:async()=>{opens++}};await assert.rejects(new CTS.CTS(io,{min:20,max:30}).init());assert.equal(opens,0);const d=new CTS.CTS(io,{min:20,max:30,allowLegacyLimits:true});assert.equal((await d.init()).limitSource,'locally-confirmed');assert.equal(opens,1);assert.ok(calls.every(c=>/^(P|S|A0|G0)$/.test(c)))});
test('ramp endpoint is distinct from current setpoint and no write is repeated',async()=>{let running=true,goal=25,current=25,actual=24.6;const calls=[];const io={query:async cmd=>{calls.push(cmd);if(cmd==='P')return 'P000';if(cmd==='S')return running?'S100000000':'S000000000';if(cmd==='G0')return 'G0 000.0 080.0';if(cmd==='A0')return 'A0 '+CTS.temperatureField(actual)+' '+CTS.temperatureField(current);if(cmd==='E0')return 'E0 '+CTS.temperatureField(goal);if(cmd.startsWith('a0 ')){goal=Number(cmd.slice(3));return 'a'}if(cmd==='s1 0'){running=false;return 's1'}throw Error(cmd)}};const d=new CTS.CTS(io,{min:20,max:30,allowManualRunning:true});await d.init();assert.equal((await d.setTemperature(30)).targetVerification,'ramp');assert.equal(calls.filter(c=>c==='a0 030.0').length,1);await assert.rejects(CTS.stable(d,30,{holdMs:0,soakMs:0,timeoutMs:10,interval:1}),/Timeout/);current=actual=30;assert.equal((await CTS.stable(d,30,{holdMs:1,soakMs:1,timeoutMs:100,interval:1})).c,30);await d.stop();assert.equal(running,false)});
test('invalid G response never falls back to local bounds',async()=>{let reopen=0;const io={query:async c=>{if(c==='P')return 'P000';if(c==='S')return 'S000000000';if(c==='A0')return 'A0 025.0 025.0';return 'bad'},reopen:async()=>{reopen++}};await assert.rejects(new CTS.CTS(io,{min:20,max:30,allowLegacyLimits:true}).init());assert.equal(reopen,0)});

function completeFixture(){const calls=[],session={uid:'u',chip:true,session:1},next={...session,session:2,nvmDone:true},plan=[{temperature:20,pressure:0},{temperature:30,pressure:6}],rows=phase=>plan.map(p=>({phase,pass:true,targetC:p.temperature,targetBar:p.pressure,c:p.temperature,bar:p.pressure,pressureError:0,tempError:0}));const record={settings:{output:'analog'},session,nvmWritten:false,status:'ram-verified',verificationPlan:plan,verification:rows('ram')};const api={autoStageOutput:async()=>{calls.push('output');return {}},autoProgramNvm:async()=>{calls.push('nvm');return {verified:true}},autoPostBoot:async()=>{calls.push('boot');return {verified:true}},autoSession:()=>next};return {calls,record,session,api,check:()=>{},vent:async()=>{calls.push('vent');return {bar:0}},verify:async()=>{calls.push('verify');return rows('post-boot')},adoptSession:()=>calls.push('session')}}
test('complete combined calibration stages output, writes NVM once, restarts and independently verifies',async()=>{const x=completeFixture();await climate.finishCombinedNvm(x);assert.deepEqual(x.calls,['vent','output','nvm','boot','session','verify']);assert.equal(x.record.nvmWritten,true);assert.equal(x.record.status,'nvm-and-postboot-verified')});
test('incomplete RAM matrix and output failure block NVM before writing',async()=>{const x=completeFixture();x.record.verification.pop();await assert.rejects(climate.finishCombinedNvm(x));assert.deepEqual(x.calls,[]);const y=completeFixture();y.api.autoStageOutput=async()=>{throw Error('output')};await assert.rejects(climate.finishCombinedNvm(y));assert.deepEqual(y.calls,['vent']);assert.equal(y.record.nvmWritten,false)});
test('post-boot failure never marks complete and retains NVM write state',async()=>{const x=completeFixture();x.verify=async()=>[];await assert.rejects(climate.finishCombinedNvm(x));assert.equal(x.record.nvmWritten,true);assert.notEqual(x.record.status,'nvm-and-postboot-verified');const y=completeFixture();y.api.autoProgramNvm=async()=>({verified:false});await assert.rejects(climate.finishCombinedNvm(y));assert.equal(y.record.nvmWritten,'pending-or-uncertain');assert.ok(!y.calls.includes('boot'))});

test('combined calibration supports internal or parallel PTC model and requires both ADC channels',()=>{assert.deepEqual(climate.climateTemperatureProfile({temperatureSource:'internal'}),{source:'internal'});const o={temperatureSource:'bridge',bridgeOhm:10000,parallelOhm:7000,ptcTcr:3000,min:20,max:80};assert.equal(climate.climateTemperatureProfile(o).source,'bridge');assert.equal(climate.climateTemperatureProfile(o).ptcTcr,3000);assert.throws(()=>climate.climateTemperatureProfile({...o,parallelOhm:0}));const p={temperatureSource:'bridge',adc_s:200,adc_t:400,adc_tc:100};climate.assertClimateCapture(p,'bridge');assert.throws(()=>climate.assertClimateCapture({...p,adc_tc:null},'bridge'));assert.throws(()=>climate.assertClimateCapture({...p,adc_t:32767},'bridge'));assert.throws(()=>climate.assertClimateCapture({...p,temperatureSource:'internal'},'bridge'))});
test('PTC full run verifies source after NVM and before postboot measurement',async()=>{const x=completeFixture();x.record.settings.temperatureSource='bridge';x.api.autoClimateCheckTemperature=async(s,source,options)=>{assert.equal(s.session,2);assert.equal(source,'bridge');assert.equal(options.postBoot,true);x.calls.push('ptc-proof');return {verified:true,temperatureSource:'bridge'}};await climate.finishCombinedNvm(x);assert.deepEqual(x.calls,['vent','output','nvm','boot','session','ptc-proof','verify']);const y=completeFixture();y.record.settings.temperatureSource='bridge';y.api.autoClimateCheckTemperature=async()=>{throw Error('wrong source')};await assert.rejects(climate.finishCombinedNvm(y));assert.ok(!y.calls.includes('verify'));assert.notEqual(y.record.status,'nvm-and-postboot-verified')});
