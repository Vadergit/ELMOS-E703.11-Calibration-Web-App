'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const CAL=require('../calibration.js');
const PLAN=require('../guided-plan.js');
const CONFIG=require('../config.js');
const points=[
 {pressure:0,temperature:25,adc_s:-9000,adc_t:-4000},
 {pressure:6,temperature:25,adc_s:9000,adc_t:-4000},
 {pressure:0,temperature:75,adc_s:-8800,adc_t:5000}
];
const settings={pmin:0,pmax:6,orderS:1,orderT:1,outputLimit:25000,fitMode:'fixed-tke'};
function output(solution,s,t){
 const r=solution.registers,x=CAL.fromQ(r.sf,12)*s/32768+CAL.fromQ(r.so,12),
 y=CAL.fromQ(r.tf,12)*t/32768+CAL.fromQ(r.to,12);
 return 32768*r.coeffs.reduce((sum,w,i)=>sum+CAL.fromQ(w,15)*x**Math.floor(i/4)*y**(i%4),0);
}
test('Known TKE predicts the omitted corner without storing a fake capture',()=>{
 for(const k of [-.025,0,.044444444444444446]){
  const fit=CAL.fit(points,{...settings,tkePercentPerK:k});
  const expected=-8800+18000*(1+k/100*50);
  assert.equal(fit.points,3);
  assert.equal(fit.recordedPoints,3);
  assert.equal(fit.tke.measured,false);
  assert.ok(Math.abs(fit.tke.predictedAdcS-expected)<1e-8);
  assert.ok(Math.abs(output(fit,expected,5000)-25000)<10);
  assert.ok(fit.stats.maxDigits<10);
 }
});
test('Known TKE applies to inverted pressure sensors and either sign',()=>{
 for(const k of [-.025,.025]){
  const inverted=points.map(p=>({...p,adc_s:-p.adc_s}));
  const fit=CAL.fit(inverted,{...settings,tkePercentPerK:k});
  assert.ok(Math.abs(output(fit,fit.tke.predictedAdcS,5000)-25000)<10);
 }
});
test('Changing TKE does not mutate measurements or change temperature coefficients',()=>{
 const before=JSON.stringify(points);
 const a=CAL.fit(points,{...settings,tkePercentPerK:-.025,tkeUnit:'ppm/K'});
 const b=CAL.fit(points,{...settings,tkePercentPerK:.025});
 assert.equal(JSON.stringify(points),before);
 assert.notEqual(a.registers.coeffs[5],b.registers.coeffs[5]);
 assert.deepEqual(a.registers.tcoeffs,b.registers.tcoeffs);
 assert.equal(a.tkeUnit,'ppm/K');
 assert.ok(Math.abs(output(a,9000,-4000)-25000)<10);
 assert.ok(Math.abs(output(b,9000,-4000)-25000)<10);
});
test('Strict unit conversion and missing value checks',()=>{
 for(const [unit,value] of [['%/K',-.025],['ppm/K',-250],['%/10 K',-.25],['%/100 K',-2.5],['1/K',-.00025]]){
  assert.equal(CAL.tkeToPercent(value,unit),-.025);
  assert.equal(CAL.tkeFromPercent(-.025,unit),value);
 }
 assert.equal(CAL.tkeToPercent('-0,025','%/K'),-.025);
 for(const v of ['',null,'abc',Infinity])assert.throws(()=>CAL.tkeToPercent(v,'%/K'));
 assert.throws(()=>CAL.tkeToPercent(2,'mV/V'));
});
test('Known TKE refuses missing reference, invalid slope, saturation and extra points',()=>{
 assert.throws(()=>CAL.fit(points,settings),/TK E/);
 assert.throws(()=>CAL.fit(points,{...settings,tkePercentPerK:-2}),/Empfindlichkeitsfaktor/);
 assert.throws(()=>CAL.fit(points,{...settings,tkePercentPerK:4}),/Messbereich/);
 assert.throws(()=>CAL.fit(points.map(p=>({...p,adc_t:10})),{...settings,tkePercentPerK:.025}),/ADC_T/);
 assert.throws(()=>CAL.fit([...points,{pressure:6,temperature:75,adc_s:9600,adc_t:5000}],{...settings,tkePercentPerK:.025}),/3 reale Messpunkte/);
});
test('Three point plan and product config preserve the canonical coefficient and units',()=>{
 const plan=PLAN.create({pCount:2,tCount:2,temperatures:[25,75],fitMode:'fixed-tke',pmin:0,pmax:6,unit:'bar',tkePercentPerK:-.025,tkeUnit:'ppm/K'});
 assert.equal(plan.total,3);
 assert.deepEqual(plan.points.map(p=>[p.pressure,p.temperature]),[[0,25],[6,25],[0,75]]);
 assert.equal(PLAN.create(JSON.parse(JSON.stringify(plan))).tkePercentPerK,-.025);
 assert.equal(PLAN.fixedFitModel(plan),false);
 const fields={label:'TKE Test',calibration:{sOrder:1,tOrder:1,fitMode:plan.fitMode,tkePercentPerK:plan.tkePercentPerK,tkeUnit:plan.tkeUnit,dspLimit:25000,pointCount:3,samples:12,matrix:{p:2,temp:2,temperatures:[25,75],fitMode:plan.fitMode,tkePercentPerK:plan.tkePercentPerK,tkeUnit:plan.tkeUnit},reference:{min:0,max:6,unit:'bar',customUnit:''}}};
 const profile=CONFIG.createSelective(fields,['measurement','dsp','reference']);
 assert.equal(profile.dsp.tkePercentPerK,-.025);
 assert.equal(profile.dsp.tkeUnit,'ppm/K');
 assert.equal(profile.measurement.matrix.tkePercentPerK,-.025);
 assert.throws(()=>CONFIG.createSelective({...fields,calibration:{...fields.calibration,tkePercentPerK:0}},['measurement','dsp','reference']),/stimmt nicht/);
});
test('Existing automatic full and TK0 models retain their behavior',()=>{
 const full=CAL.fit([...points,{pressure:6,temperature:75,adc_s:9600,adc_t:5000}],{...settings,fitMode:'full'});
 const tk0=CAL.fit(points,{...settings,fitMode:'tk0'});
 assert.equal(full.points,4);
 assert.notEqual(full.registers.coeffs[5],0);
 assert.equal(tk0.registers.coeffs[5],0);
 assert.equal(tk0.points,3);
 assert.equal(PLAN.create({pCount:2,tCount:2,temperatures:[25,75],fitMode:'full'}).total,4);
});

test('Extended bridge/external source supports typical TKE and retains real point count',()=>{
 const EXT=require('../temperature-beta/calibration.js');
 for(const temperatureSource of ['bridge','external']){
  const r=EXT.fit(points.map(p=>({...p,temperatureSource})),{...settings,tkePercentPerK:-.025});
  assert.equal(r.points,3);assert.equal(r.tke.measured,false);assert.ok(Math.abs(output(r,r.tke.predictedAdcS,5000)-25000)<10);
 }
});

test('RPGA transfer preserves pressure polynomial under affine temperature mapping',()=>{
 const T=require('../temperature-only.js'),orig=Array(16).fill(0);
 for(const [i,v] of [[0,.02],[1,.05],[2,-.01],[4,.65],[5,.04],[6,.015],[8,.02]])orig[i]=CAL.q(v,15);
 const xs=[-.75,0,.75],ys=xs.map(x=>.04+.8*x);
 const map=T.remapPressurePolynomial(orig,ys,xs,CAL);
 assert.ok(Math.abs(map.a-.04)<1e-8);assert.ok(Math.abs(map.b-.8)<1e-8);
 assert.equal(T.checkRpgaTransfer(orig,map,.04+.8*.33,.33,CAL),true);
 assert.throws(()=>T.checkRpgaTransfer(orig,map,.4,.33,CAL),/nicht bestätigt/);
 assert.throws(()=>T.remapPressurePolynomial(orig,[-.6,.08,.6],xs,CAL),/nicht eindeutig linear/);
});
