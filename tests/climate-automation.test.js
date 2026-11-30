const test=require('node:test'),assert=require('node:assert/strict');
const CTS=require('../temperature-controller.js'),climate=require('../climate-automation.js'),core=require('../archive-core.js');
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
