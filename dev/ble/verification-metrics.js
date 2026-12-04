'use strict';
// Read-only metrology from the latest recorded attempt at each planned point.
const ELMOS_VERIFICATION_METRICS=(()=>{
 const finite=x=>typeof x==='number'&&Number.isFinite(x);
 const maxAbs=a=>Math.max(...a.map(Math.abs));
 const groups=(rows,key)=>{const m=new Map();for(const r of rows){const k=key(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r)}return [...m.values()]};
 function calculate(record){
  const plan=record?.plan, cfg=record?.verificationConfig||{}, span=cfg.pressureSpan;
  const latest=new Map();
  for(const event of record?.events||[]){if(event.kind==='measurement'){const v=event.data||event;latest.set(v.stepIndex,v)}}
  const points=(plan?.steps||[]).map((s,i)=>({s,v:latest.get(s.index??i)})).filter(r=>r.v);
  const out=[];
  const add=(key,value,unit,count,detail)=>{if(finite(value))out.push({key,value,unit,count,detail})};
  const temp=points.filter(({v})=>v.sample?.temperatureConfidence==='confirmed'&&finite(v.temperatureError));
  if(plan?.mode!=='pressure'&&temp.length)add('temperatureError',maxAbs(temp.map(r=>r.v.temperatureError)),'°C',temp.length);
  if(plan?.mode==='temperature'||!finite(span)||span<=0||!cfg.pressureUnit)return out;
  const p=points.filter(({v})=>v.sample?.pressureConfidence==='confirmed'&&finite(v.referencePressure)&&finite(v.pressureError)&&
   (v.pressureUnit||v.sample?.pressureUnit)===cfg.pressureUnit&&(!finite(v.pressureFullScaleSpan)||Math.abs(v.pressureFullScaleSpan-span)<=span*1e-9))
   .map(({s,v})=>({s,x:v.referencePressure,e:v.pressureError,y:v.referencePressure+v.pressureError,t:finite(v.referenceTemperature)?v.referenceTemperature:null}));
  // A constant-pressure series has useful descriptive statistics even without a verified physical mapping.
  // Never interpret a raw percentage as a confirmed pressure error.
  const planned=plan?.steps||[];
  const constantPlan=planned.length>=2&&planned.every(s=>finite(s.pressure)&&Math.abs(s.pressure-planned[0].pressure)<=span*0.0001);
  const fixed=points.filter(({v})=>finite(v.referencePressure));
  const sameConditions=fixed.length>=2&&fixed.every(({v})=>Math.abs(v.referencePressure-fixed[0].v.referencePressure)<=span*0.0001&&
   (finite(v.referenceTemperature)&&finite(fixed[0].v.referenceTemperature)?Math.abs(v.referenceTemperature-fixed[0].v.referenceTemperature)<=0.2:
    plan.mode==='pressure'&&!finite(v.referenceTemperature)&&!finite(fixed[0].v.referenceTemperature)));
  if(constantPlan&&sameConditions){
   const confirmed=p.length===fixed.length;
   const raw=fixed.map(({v})=>finite(v.sample?.sensorPercent)?v.sample.sensorPercent:v.sample?.sensorUnit==='%'&&finite(v.sample?.sensorValue)?v.sample.sensorValue:null);
   const sourceKeys=new Set(fixed.map(({v})=>JSON.stringify([v.sample?.dspReference?.source||null,v.sample?.dspReference?.limit??null])));
   const values=confirmed?p.map(r=>100*(r.y-cfg.calibrationMin)/span):sourceKeys.size===1?raw:[];
   if(values.length>=2&&values.every(finite)&&finite(cfg.calibrationMin)){
    const mean=values.reduce((sum,x)=>sum+x,0)/values.length;
    const unit=confirmed?'% FS':'% Signal';
    add(confirmed?'constantMean':'signalMean',mean,unit,values.length);
    add(confirmed?'constantRange':'signalRange',Math.max(...values)-Math.min(...values),unit,values.length);
    if(values.length>=3)add(confirmed?'constantStd':'signalStd',Math.sqrt(values.reduce((sum,x)=>sum+(x-mean)**2,0)/(values.length-1)),unit,values.length);
    if(Math.abs(cfg.calibrationMin)<=span*1e-9&&Math.abs(fixed[0].v.referencePressure)<=span*0.0001)
     add(confirmed?'zeroError':'zeroSignal',confirmed?p.reduce((sum,r)=>sum+r.e,0)/p.length/span*100:mean,unit,values.length);
   }
  }
  if(!p.length)return out;
  const pct=x=>100*x/span, xTol=span*0.0001;
  const sameTemp=(a,b)=>a.t===null&&b.t===null?plan.mode==='pressure':finite(a.t)&&finite(b.t)&&Math.abs(a.t-b.t)<=0.2;
  const sameRef=(a,b)=>Math.abs(a.x-b.x)<=xTol&&sameTemp(a,b);
  add('maxError',pct(maxAbs(p.map(r=>r.e))),'% FS',p.length);
  if(p.length>=3)add('rmsError',pct(Math.sqrt(p.reduce((sum,r)=>sum+r.e*r.e,0)/p.length)),'% FS',p.length);
  const sweeps=groups(p,r=>JSON.stringify([r.s.cycle,r.s.temperatureIndex,r.s.temperature,r.s.pressureDirection]));
  const linear=[];
  for(const sweep of sweeps){
   if(!['up','down'].includes(sweep[0].s.pressureDirection))continue;
   const ordered=sweep.slice().sort((a,b)=>a.x-b.x);
   const distinct=ordered.filter((r,i)=>i===0||r.x-ordered[i-1].x>xTol);
   if(distinct.length<3||!distinct.every(r=>sameTemp(r,distinct[0])))continue;
   const first=distinct[0],last=distinct.at(-1),range=last.x-first.x;
   if(range<span*0.8)continue;
   const slope=(last.y-first.y)/range;
   linear.push({value:pct(maxAbs(distinct.map(r=>r.y-(first.y+slope*(r.x-first.x))))),count:distinct.length,coverage:100*range/span});
  }
  if(linear.length){const worst=linear.reduce((a,b)=>a.value>=b.value?a:b);add('linearity',worst.value,'% FS',worst.count,{sweeps:linear.length,coverage:worst.coverage})}
  const pairs=[];
  for(const g of groups(p,r=>JSON.stringify([r.s.cycle,r.s.temperatureIndex,r.s.temperature,r.s.pressure]))){
   const up=g.filter(r=>r.s.pressureDirection==='up'),down=g.filter(r=>r.s.pressureDirection==='down');
   for(const a of up)for(const b of down)if(sameRef(a,b))pairs.push(Math.abs(a.e-b.e));
  }
  if(pairs.length)add('hysteresis',pct(Math.max(...pairs)),'% FS',pairs.length);
  const repeat=[];
  for(const g of groups(p,r=>JSON.stringify([r.s.temperatureIndex,r.s.temperature,r.s.pressure,r.s.pressureDirection]))){
   if(!['up','down','constant'].includes(g[0].s.pressureDirection))continue;
   const cycles=new Map();for(const r of g)if(r.s.cycle!=null)cycles.set(r.s.cycle,r);
   const list=[...cycles.values()];
   // Compare only cycles with matching actual pressure and temperature, not repeated retries.
   if(list.length>=2&&list.every(a=>list.every(b=>sameRef(a,b))))repeat.push(Math.max(...list.map(r=>r.e))-Math.min(...list.map(r=>r.e)));
  }
  if(repeat.length)add('repeatability',pct(Math.max(...repeat)),'% FS',repeat.length);
  return out;
 }
 function rows(record,en=false){
  const names={constantMean:['Mittelwert (konstanter Druck)','Mean (constant pressure)'],constantRange:['Schwankungsbreite','Peak-to-peak variation'],constantStd:['Standardabweichung (Stichprobe)','Standard deviation (sample)'],zeroError:['Mittlere Nullpunktabweichung','Mean zero error'],signalMean:['Digitaler Mittelwert (Skalierung offen)','Digital mean (scaling unconfirmed)'],signalRange:['Digitale Schwankungsbreite','Digital peak-to-peak variation'],signalStd:['Digitale Standardabweichung','Digital standard deviation'],zeroSignal:['Digitales Signal bei 0 bar','Digital signal at zero pressure'],maxError:['Max. Druckabweichung','Max. pressure error'],rmsError:['RMS-Druckabweichung','RMS pressure error'],linearity:['Linearitätsabweichung (Endpunktmethode)','Linearity error (endpoint method)'],hysteresis:['Druckhysterese (max.)','Pressure hysteresis (max.)'],repeatability:['Wiederholabweichung (max.)','Repeatability error (max.)'],temperatureError:['Max. Temperaturabweichung','Max. temperature error']};
  return calculate(record).map(m=>({label:names[m.key][en?1:0],value:m.value.toLocaleString(en?'en-US':'de-CH',{maximumFractionDigits:4})+' '+m.unit,
   detail:m.key==='linearity'?m.count+(en?' points · ':' Punkte · ')+m.detail.coverage.toFixed(1)+(en?' % FS covered':' % FS abgedeckt')+' · '+m.detail.sweeps+(en?' sweeps':' Rampen'):
   m.count+' '+(m.key==='hysteresis'?(en?'matched pairs':'Messpaare'):m.key==='repeatability'?(en?'comparable setpoints':'vergleichbare Sollpunkte'):(en?'points':'Punkte'))}));
 }
 return {calculate,rows};
})();
if(typeof window!=='undefined')window.ELMOS_VERIFICATION_METRICS=ELMOS_VERIFICATION_METRICS;
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_VERIFICATION_METRICS;
