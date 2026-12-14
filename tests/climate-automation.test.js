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
