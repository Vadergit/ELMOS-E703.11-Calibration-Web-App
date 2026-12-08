const test=require('node:test');
const assert=require('node:assert/strict');
const {paceInLimits,dpiReading,dpiStatus,gaugeRange,checks,checkTarget,stable,Pace,Dpi}=require('../pressure-controller.js');
test('strict reply formats and fault rejection',()=>{
 assert.deepEqual(paceInLimits(':SENS:PRES:INL 5.00001, 1'),{bar:5.00001,inLimits:true});
 assert.equal(dpiReading(' 5.0000@08'),5);
 assert.equal(dpiStatus('1@08').inLimits,true);
 assert.equal(gaugeRange('DPI520 A1 70.0000 barg: 2222.'),70);
 assert.equal(gaugeRange(':SOUR:PRES:RANG "3.50barg"'),3.5);
 assert.throws(()=>dpiReading('5@10'));
 assert.throws(()=>dpiStatus('1@40'));
 assert.throws(()=>gaugeRange('70 bara'));
 assert.throws(()=>paceInLimits('5,2'));
 assert.throws(()=>checkTarget(7,6));
 assert.deepEqual(checks(3),[0,50,100]);
 assert.deepEqual(checks(5),[0,25,50,75,100]);
});
test('stable only after three in-limit samples; abort and overpressure reject',async()=>{
 const result=await stable({read:async()=>({bar:3,inLimits:true})},3,{tolerance:.001,holdMs:1,timeoutMs:1000,maximum:6,interval:1});
 assert.equal(result.bar,3);assert.ok(result.samples.length>=3);
 await assert.rejects(stable({read:async()=>({bar:3,inLimits:true})},3,{tolerance:.001,holdMs:1,timeoutMs:1000,maximum:6,interval:1,abort:()=>true}),/Abgebrochen/);
 await assert.rejects(stable({read:async()=>({bar:7,inLimits:false})},3,{tolerance:.001,holdMs:1,timeoutMs:1000,maximum:6,interval:1}),/ausserhalb/);
});
test('PACE commands: identify, demand readback, in-limits, vent',async()=>{
 let demand=0,vent=0;
 const io={send:async s=>{s=s.trim();if(s.startsWith(':SOUR:PRES '))demand=Number(s.split(' ').at(-1));if(s.startsWith(':SOUR:VENT '))vent=Number(s.split(' ').at(-1));},query:async s=>{switch(s.trim()){case '*IDN?':return 'Druck,PACE5000,001,1.0';case ':SOUR:PRES:RANG?':return ':SOUR:PRES:RANG "10.00barg"';case ':UNIT:PRES?':return ':UNIT:PRES BAR';case ':SYST:ERR?':return ':SYST:ERR 0,"No error"';case ':SOUR:PRES?':return ':SOUR:PRES:LEV:IMM:AMPL '+demand;case ':SENS:PRES:INL?':return ':SENS:PRES:INL '+demand+',1';case ':SOUR:VENT?':return ':SOUR:VENT '+(vent?2:0);case ':SENS:PRES:CONT?':return ':SENS:PRES:CONT 0';default:throw Error(s)}}};
 const p=new Pace(io);assert.equal((await p.init(6)).fullScale,10);await p.setPressure(3);assert.equal((await p.read()).bar,3);assert.equal((await p.vent(1000)).ventComplete,true);await assert.rejects(p.setPressure(7));
});
test('DPI commands: identify, demand readback, in-limits, zero and off',async()=>{
 let notation=0,source=0,controller=0,demand=0;
 const io={send:async s=>{if(s[0]==='N')notation=Number(s.slice(1));if(s[0]==='D')source=Number(s.slice(1));if(s[0]==='C')controller=Number(s.slice(1));if(s.startsWith('P='))demand=Number(s.slice(2));},query:async()=>{switch(notation){case 5:return 'DPI520 A1 10.0000 barg: 2222.';case 4:return '@1E1J0V+000001.U bar';case 2:return 'REMR1S3D'+source+'C'+controller+'I0F21';case 1:return demand.toFixed(5);case 3:return '1@08';default:throw Error('bad notation')}}};
 const p=new Dpi(io);assert.equal((await p.init(6)).fullScale,10);await p.setPressure(3);assert.equal((await p.read()).bar,3);const v=await p.vent(1000,.001);assert.equal(v.bar,0);assert.equal(v.controllerOff,true);await assert.rejects(p.setPressure(7));
});
