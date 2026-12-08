'use strict';
/* Pure, tested guide-planning utilities. No hardware I/O and no NVM writes.
 * A temperature level is a physical reference condition, NOT merely a new DSP order.
 */
const ELMOS_GUIDED_PLAN=(()=>{
 const number=(value,label)=>{const n=Number(value);if(!Number.isFinite(n))throw Error(label+' muss eine gültige Zahl sein');return n};
 const rounded=x=>Number(x.toFixed(6));
 const presets=Object.freeze({
  quick:{label:'Schnellabgleich',pCount:2,tCount:1,pmin:0,pmax:100,unit:'%',complex:false,tempComp:false},
  temperature:{label:'Mit Temperatur',pCount:2,tCount:3,pmin:0,pmax:100,unit:'%',complex:false,tempComp:true},
   tk0:{label:'TK0 · 3 Punkte',pCount:2,tCount:2,pmin:0,pmax:100,unit:'%',complex:false,tempComp:true,fitMode:'tk0',temperatures:[25,75]},
   tke:{label:'TK0 + TKE · 4 Punkte',pCount:2,tCount:2,pmin:0,pmax:100,unit:'%',complex:false,tempComp:true,fitMode:'full',temperatures:[25,75]},
   fixedTke:{label:'Typischer TK E · 3 Punkte',pCount:2,tCount:2,pmin:0,pmax:100,unit:'%',complex:false,tempComp:true,fitMode:'fixed-tke',temperatures:[25,75]},
  custom:{label:'Individuell',pCount:3,tCount:2,pmin:0,pmax:100,unit:'%',complex:true,tempComp:true}
 });
 // Reference zero is distinct from 0 % FS, even when the reference unit is percent.
 function pressureReference(min,max,unit){
  if(!Number.isFinite(min)||!Number.isFinite(max)||max<=min||!Number.isFinite(max-min))throw Error('Druckbereich ungültig');
  const bipolar=min<0&&max>0;
  return {bipolar,zeroPercent:bipolar?100*(-min)/(max-min):null,
   verificationPressure:bipolar?0:min+(max-min)/2};
 }
 function create(spec={}){
  const pCount=Number(spec.pCount??2),tCount=Number(spec.tCount??1),pmin=number(spec.pmin??0,'Unterer Druck'),pmax=number(spec.pmax??100,'Oberer Druck');
   const fitMode=spec.fitMode??'full';
   if(!['full','tk0','fixed-tke'].includes(fitMode))throw Error('Unbekanntes Temperaturmodell');
   const reduced=fitMode==='tk0'||fitMode==='fixed-tke';
   if(reduced&&(pCount!==2||tCount!==2))throw Error('TK0 mit 3 Punkten benötigt 2 Drücke und 2 Temperaturen');
  if(!Number.isInteger(pCount)||pCount<2||pCount>5)throw Error('2 bis 5 Druckpunkte wählen');
  if(!Number.isInteger(tCount)||tCount<1||tCount>3)throw Error('1 bis 3 Temperaturstufen wählen');
  if(pCount*tCount>10)throw Error('Diese Kombination ergibt '+pCount*tCount+' Messpunkte. Der bestehende Assistent unterstützt höchstens 10. Druck-/Temperaturstufen reduzieren.');
  if(!(pmax>pmin))throw Error('Der obere Druck muss grösser als der untere Druck sein');
  const tInput=Array.isArray(spec.temperatures)?spec.temperatures:[25];
  if(tInput.length!==tCount)throw Error('Für '+tCount+' Temperaturstufen genau '+tCount+' Solltemperaturen angeben');
  const temperatures=tInput.map(t=>number(t,'Referenztemperatur'));
  if(temperatures.some(t=>t< -40||t>125))throw Error('Temperaturen müssen zwischen −40 und 125 °C liegen');
  if(tCount>1&&temperatures.some((t,i)=>i>0&&t<=temperatures[i-1]))throw Error('Temperaturstufen müssen streng aufsteigend sein');
  const pressureValues=Array.from({length:pCount},(_,i)=>rounded(pmin+(pmax-pmin)*i/(pCount-1)));
  const points=[];
  for(let j=0;j<tCount;j++)for(let i=0;i<pCount;i++){
   // TK0 intentionally omits the upper-pressure / upper-temperature corner.
   if(reduced&&j===1&&i===1)continue;
   const position=points.length;
   const slot=reduced?(position===0?'lo':position===1?'hi':'extra1'):
    position===0?'lo':position===pCount*tCount-1?'hi':'extra'+position;
   points.push({index:position,slot,extraSlot:reduced&&position===2?1:null,pressureIndex:i,temperatureIndex:j,
    pressure:pressureValues[i],temperature:temperatures[j],
    label:(tCount===1?'P'+(i+1):'T'+(j+1)+' / P'+(i+1)),title:(tCount===1?'Druck '+(i+1):'Temperatur '+(j+1)+' · Druck '+(i+1))});
  }
  const requestedS=spec.orderS===undefined?Math.min(3,pCount-1):Number(spec.orderS);
  const requestedT=spec.orderT===undefined?tCount-1:Number(spec.orderT);
  if(!Number.isInteger(requestedS)||requestedS<1||requestedS>Math.min(3,pCount-1))throw Error('Druckpolynomordnung muss zwischen 1 und '+Math.min(3,pCount-1)+' liegen');
  if(!Number.isInteger(requestedT)||requestedT<0||requestedT>Math.min(3,tCount-1))throw Error('Temperaturpolynomordnung muss zwischen 0 und '+(tCount-1)+' liegen');
  if(reduced&&(requestedS!==1||requestedT!==1))
    throw Error('TK0 mit 3 Punkten benötigt Druck linear und Temperatur linear');
   if((reduced?3:(requestedS+1)*(requestedT+1))>points.length)
    throw Error('Zu wenig Messpunkte für die gewählte Polynomordnung');
  let tkeSettings={};
  if(fitMode==='fixed-tke'){
   if(typeof spec.tkePercentPerK!=='number'||!Number.isFinite(spec.tkePercentPerK))throw Error('Produktspezifischen TK E eingeben');
   const tkeUnit=spec.tkeUnit??'%/K';
   if(!['%/K','ppm/K','%/10 K','%/100 K','1/K'].includes(tkeUnit))throw Error('Ungültige TK E Einheit');
   if(1+spec.tkePercentPerK/100*(temperatures[1]-temperatures[0])<=0)throw Error('TK E ergibt keinen positiven Empfindlichkeitsfaktor');
   tkeSettings={tkePercentPerK:spec.tkePercentPerK,tkeUnit};
  }
  const n=Number(spec.samples??12);
  if(!Number.isInteger(n)||n<1||n>100)throw Error('Pro Messpunkt 1 bis 100 Samples zulässig');
  const outputLimit=Number(spec.outputLimit??30000);
  if(!Number.isInteger(outputLimit)||outputLimit<1000||outputLimit>32000)throw Error('DSP-Zielbereich zwischen ±1’000 und ±32’000 Digits wählen');
  const unit=String(spec.unit??'%');
  if(!['bar','mbar','kPa','psi','%','custom'].includes(unit))throw Error('Ungültige Druckeinheit');
  return Object.freeze({pCount,tCount,total:points.length,pmin,pmax,unit,...pressureReference(pmin,pmax,unit),
   tempComp:requestedT>0,fitMode,...tkeSettings,temperatures,pressureValues,orderS:requestedS,orderT:requestedT,
   samples:n,outputLimit,points:Object.freeze(points)});
 }
 /** Classic cards and guided measurements use the same physical capture order:
  * all pressure points at one temperature, then the next temperature level.
  * Keep slot identity unchanged; this function only sorts display references. */
 // Presentation order only: preserve the original physical slots, including extras.
 function guidedCaptureOrder(points,startHigh=false){
  if(!startHigh)return points;
  const first=points[0]?.temperatureIndex;
  const ordered=points.slice().sort((a,b)=>a.temperatureIndex===first&&b.temperatureIndex===first?b.pressureIndex-a.pressureIndex:0);
  return ordered.map((p,index)=>({...p,index,extraSlot:p.slot.startsWith('extra')?(p.extraSlot??p.index):p.extraSlot}));
 }
 // Format the actual editable reference inputs, not a stale draft plan.
 function captureReferenceDisplay(pressure,temperature,unit,thermal=false){
  const fmt=(v,u)=>v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(v))?Number(v).toLocaleString('de-CH',{maximumFractionDigits:10})+' '+u:'—';
  return {pressure:fmt(pressure,unit),temperature:fmt(temperature,'°C'),thermal:!!thermal};
 }
 function sortReferences(items){
  if(!Array.isArray(items))throw Error('Messpunktliste fehlt');
  const cmp=(a,b)=>{
   const av=Number.isFinite(Number(a))?Number(a):Infinity;
   const bv=Number.isFinite(Number(b))?Number(b):Infinity;
   return av===bv?0:av<bv?-1:1;
  };
  return items.slice().sort((a,b)=>cmp(a.temperature,b.temperature)||cmp(a.pressure,b.pressure)||(a.originalIndex??0)-(b.originalIndex??0));
 }
 /** Compare two actually recorded references. Never confuse a temperature
  * drift at fixed pressure with the pressure span at fixed temperature. */
 function captureDelta(entries,index){
  const entry=entries[index],value=Number(entry?.record?.adc_s);
  if(!entry?.record||!Number.isFinite(value))return null;
  const sameTemperature=(a,b)=>Math.abs(Number(a.temperature)-Number(b.temperature))<=0.5;
  const samePressure=(a,b)=>Math.abs(Number(a.pressure)-Number(b.pressure))<=1e-6;
  for(const kind of ['pressure','temperature']){
   for(let j=index-1;j>=0;j--){
    const previous=entries[j];
    if(!previous?.record||!Number.isFinite(previous.record.adc_s))continue;
    const valid=kind==='pressure'?
     sameTemperature(entry.point,previous.point)&&!samePressure(entry.point,previous.point):
     samePressure(entry.point,previous.point)&&!sameTemperature(entry.point,previous.point);
    if(!valid)continue;
    return {kind,fromIndex:j,toIndex:index,
     digits:value-previous.record.adc_s,
     adcTDelta:Number.isFinite(entry.record.adc_t)&&Number.isFinite(previous.record.adc_t)?
      entry.record.adc_t-previous.record.adc_t:null,
     fromPressure:previous.point.pressure,toPressure:entry.point.pressure,
     fromTemperature:previous.point.temperature,toTemperature:entry.point.temperature};
   }
  }
  return null;
 }
 // Calculate end-to-end raw ADC spans from measured references only.
 function captureSpans(entries){
  const valid=entries.map((e,index)=>({index,record:e.record}))
   .filter(e=>e.record&&Number.isFinite(e.record.pressure)&&Number.isFinite(e.record.temperature));
  const out=[];
  for(const kind of ['pressure','temperature']){
   const fixed=kind==='pressure'?'temperature':'pressure',vary=kind==='pressure'?'pressure':'temperature';
   const channel=kind==='pressure'?'adc_s':'adc_t',tolerance=kind==='pressure'?0.5:1e-6;
   const groups=[];
   for(const e of valid){
    if(!Number.isFinite(e.record[channel]))continue;
    let group=groups.find(g=>g.every(x=>Math.abs(x.record[fixed]-e.record[fixed])<=tolerance));
    if(!group){group=[];groups.push(group)}
    group.push(e);
   }
   for(const group of groups){
    // Duplicate physical references use the latest successful capture (timestamp, then slot).
    const epsilon=kind==='pressure'?1e-6:0.5;
    const ordered=group.slice().sort((a,b)=>a.record[vary]-b.record[vary]||a.index-b.index);
    const distinct=[];
    for(const item of ordered){
     let bucket=distinct.find(b=>b.every(x=>Math.abs(x.record[vary]-item.record[vary])<=epsilon));
     if(!bucket){bucket=[];distinct.push(bucket)}bucket.push(item);
    }
    const latest=b=>b.reduce((x,y)=>{
     const xt=Date.parse(x.record.at||''),yt=Date.parse(y.record.at||'');
     return Number.isFinite(xt)&&Number.isFinite(yt)&&xt!==yt?(yt>xt?y:x):y.index>x.index?y:x;
    });
    const lo=latest(distinct[0]),hi=latest(distinct[distinct.length-1]);
    if(hi.record[vary]-lo.record[vary]<=(kind==='pressure'?1e-6:0.5))continue;
    const delta=hi.record[channel]-lo.record[channel];
    out.push({kind,channel,fixed:lo.record[fixed],from:lo.record[vary],to:hi.record[vary],fromIndex:lo.index,toIndex:hi.index,delta,span:Math.abs(delta),rawMin:Math.min(lo.record[channel],hi.record[channel]),rawMax:Math.max(lo.record[channel],hi.record[channel])});
   }
  }
  return out;
 }
 // Compare spans only over equal physical intervals, not incomplete ranges.
 function summarizeSpans(spans){
  const groups=[];
  for(const s of spans){
   const tolerance=s.kind==='pressure'?1e-6:0.5;
   let group=groups.find(g=>g.kind===s.kind&&g.items.every(x=>Math.abs(x.from-s.from)<=tolerance&&Math.abs(x.to-s.to)<=tolerance));
   if(!group){group={kind:s.kind,from:s.from,to:s.to,items:[]};groups.push(group)}
   group.items.push(s);
  }
  return groups.filter(g=>g.items.length>1).map(g=>{
   const values=g.items.map(x=>x.span),min=Math.min(...values),max=Math.max(...values);
   return {kind:g.kind,from:g.from,to:g.to,count:values.length,min,max,delta:max-min};
  });
 }
 // Only automate a unique model within the explicitly chosen calibration intent.
 function fixedFitModel(plan){
  if(!plan||plan.pCount!==2||plan.orderS!==1)return false;
  if(plan.fitMode==='fixed-tke')return false; // explicitly review assumed coefficient before writing
  if(plan.fitMode==='tk0')return plan.tCount===2&&plan.orderT===1&&plan.total===3;
  if(plan.fitMode!=='full')return false;
  return (plan.tCount===1&&plan.orderT===0&&plan.total===2)||
   (plan.tCount===2&&plan.orderT===1&&plan.tempComp===true&&plan.total===4);
 }
 // Pure geometry for a signed deviation plot; scale expands to include
 // a failed point rather than clipping it to the tolerance boundary.
 function verificationPlot(tolerance,error){
  if(!Number.isFinite(tolerance)||tolerance<=0)return null;
  const extent=Math.max(tolerance*1.5,Number.isFinite(error)?Math.abs(error)*1.15:0);
  const x=v=>24+352*(v/extent+1)/2;
  return {extent,left:x(-tolerance),right:x(tolerance),zero:x(0),point:Number.isFinite(error)?x(error):null};
 }
 // One common signed-error axis, measurement slots left to right.
 function verificationSeriesPlot(tolerance,points){
  if(!Number.isFinite(tolerance)||tolerance<=0||!Array.isArray(points)||!points.length)return null;
  const width=Math.max(440,80+points.length*58),height=240,left=76,right=width-18,top=16,bottom=195;
  const maxError=Math.max(0,...points.map(p=>Number.isFinite(p.error)?Math.abs(p.error):0));
  const extent=Math.max(tolerance*1.35,maxError*1.12);
  const y=v=>top+(1-v/extent)*(bottom-top)/2;
  const marks=points.map((p,i)=>({x:left+(right-left)*(i+.5)/points.length,y:Number.isFinite(p.error)?y(p.error):null}));
  return {width,height,left,right,top,bottom,extent,zero:y(0),upper:y(tolerance),lower:y(-tolerance),marks};
 }
 // Real SSP3: programming readback is sufficient for software completion.
 // Demo retains simulated reboot coverage; DIY retains the existing extra check.
 function skipsPostBoot(s){return s.adapter==='ssp3'&&!s.demo;}
 function finishPresentation(s){
  if(skipsPostBoot(s)){
   const verified=!!(s.nvmDone&&s.chip);
   return {verified,showRestart:false,status:verified?'NVM gespeichert und vollständig verifiziert.':s.nvmDone?'NVM gespeichert; Sensor nicht verbunden.':'NVM-Schreibbestätigung fehlt. Keine Hardwarefreigabe.',warning:'Elektrischen Ausgang im normalen Betriebsmodus vor Freigabe extern messen.'};
  }
  const verified=!!(s.nvmDone&&s.postBootVerified&&s.chip);
  return {verified,showRestart:!verified,status:verified?'NVM und Kaltstartprüfung erfolgreich.':s.nvmDone?'NVM gespeichert. Kaltstartprüfung ausstehend.':'NVM-Schreibbestätigung fehlt. Keine Hardwarefreigabe.',warning:verified?'Elektrischen Ausgang vor Freigabe extern messen.':'Kaltstart bestätigen und Ausgang extern messen.'};
 }
 return {create,presets,pressureReference,guidedCaptureOrder,captureReferenceDisplay,captureDelta,captureSpans,summarizeSpans,sortReferences,fixedFitModel,verificationPlot,verificationSeriesPlot,skipsPostBoot,finishPresentation};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_GUIDED_PLAN;
