'use strict';
/* Pure, hardware-independent archive/verification utilities. */
const ELMOS_ARCHIVE_CORE=(()=>{
 const FORMAT='elmos-e70311-record', VERSION=1;
 const asNumber=v=>v===''||v==null?NaN:Number(v);
 function points(text,field){
  const list=Array.isArray(text)?text:String(text??'').trim().split(/[;,\s]+/);
  const arr=list.map(asNumber);
  if(!arr.length||arr.some(n=>!Number.isFinite(n)))throw Error(field+': Bitte Zahlen mit Punkt als Dezimaltrennzeichen eingeben.');
  if(arr.length>100)throw Error(field+': maximal 100 Werte pro Rampe.');
  return arr;
 }
 function direction(values,i){
  if(values.length<2)return 'constant';
  for(let k=i;k>0;k--){const delta=values[k]-values[k-1];if(delta)return delta>0?'up':'down'}
  for(let k=i+1;k<values.length;k++){const delta=values[k]-values[k-1];if(delta)return delta>0?'up':'down'}
  return 'constant';
 }
 function makePlan(input){
  const mode=input.mode||'combined';
  if(!['pressure','temperature','combined'].includes(mode))throw Error('Unbekannte Prüfart');
  const cycles=Number(input.cycles??1);
  if(!Number.isInteger(cycles)||cycles<1||cycles>30)throw Error('Zyklen: ganze Zahl von 1 bis 30');
  const pressure=mode==='temperature'?[asNumber(input.fixedPressure)]:points(input.pressure,'Druckrampe');
  // In a pressure-only check ambient temperature is optional metadata, not a required test setpoint.
  const temperature=mode==='pressure'?[input.fixedTemperature===''||input.fixedTemperature==null?null:asNumber(input.fixedTemperature)]:points(input.temperature,'Temperaturrampe');
  if(pressure.some(x=>!Number.isFinite(x))||temperature.some(x=>x!==null&&!Number.isFinite(x)))throw Error('Fixe Referenz ungültig');
  const steps=[];
  for(let cycle=0;cycle<cycles;cycle++){
   for(let ti=0;ti<temperature.length;ti++){
    for(let pi=0;pi<pressure.length;pi++){
     steps.push({index:steps.length,cycle:cycle+1,pressure:pressure[pi],temperature:temperature[ti],
      pressureDirection:mode==='temperature'?'constant':direction(pressure,pi),
      temperatureDirection:mode==='pressure'?'constant':direction(temperature,ti),
      temperatureIndex:ti,pressureIndex:pi});
    }
   }
  }
  if(steps.length>3000)throw Error('Maximal 3000 Messpunkte pro Prüfplan');
  return {mode,cycles,pressure,temperature,steps};
 }
 function valid(record){
  return !!record&&record.format===FORMAT&&record.schemaVersion===VERSION&&
   typeof record.id==='string'&&record.id.length>=8&&
   ['calibration','verification','output','testlog'].includes(record.type)&&
   Array.isArray(record.events)&&typeof record.startedAt==='string';
 }
 const filenameType={calibration:'Abgleich',verification:'Nachmessung',testlog:'Logging',output:'Ausgang'};
 function safeFilenameLabel(input){
  return String(input??'').trim().replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue')
   .replace(/Ä/g,'Ae').replace(/Ö/g,'Oe').replace(/Ü/g,'Ue').replace(/ß/g,'ss')
   .normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9]+/g,'_')
   .replace(/^_+|_+$/g,'').slice(0,45).replace(/_+$/,'');
 }
 function filename(record){
  const stamp=(record.startedAt||'').replace(/[-:]/g,'').replace(/[.Z]/g,'').replace('T','_').slice(0,15);
  const uid=String(record.chipUID||'UNKNOWN').replace(/[^a-z0-9]/gi,'').slice(0,24)||'UNKNOWN';
  const id=String(record.id||'').replace(/[^a-z0-9-]/gi,'').slice(0,36)||'NOID';
  const type=filenameType[record.type]||'Protokoll';
  const label=safeFilenameLabel(record.label); // fixed at begin(); later metadata must never rename an open file
  return 'ELMOS_'+type+'_'+stamp+'_'+uid+(label?'_'+label:'')+'_'+id+'.json';
 }
 const eventPayload=e=>e?.data&&typeof e.data==='object'?e.data:e;
 function lastAttempt(record,stepIndex){
  // Records store event details under .data; allow legacy flat events as well.
  const attempts=(record.events||[]).filter(e=>e.kind==='measurement'&&eventPayload(e)?.stepIndex===stepIndex);
  // Latest verification attempt is decisive: do not hide a later failed retest behind an older pass.
  return attempts.length?eventPayload(attempts.at(-1)):null;
 }
 function hysteresis(record){
  const plan=record.plan,steps=plan?.steps||[];
  const pairs=[],attempts=steps.map(s=>({step:s,result:lastAttempt(record,s.index)})).filter(x=>x.result?.sample);
  for(const axis of ['pressure','temperature']){
   const map=new Map();
   for(const {step,result} of attempts){
    const dir=axis==='pressure'?step.pressureDirection:step.temperatureDirection;
    if(dir!=='up'&&dir!=='down')continue;
    const other=axis==='pressure'?step.temperature:step.pressure;
    const value=axis==='pressure'?step.pressure:step.temperature;
    const key=String(step.cycle)+'|'+String(other)+'|'+String(value)+'|'+
     (axis==='pressure'?String(step.temperatureIndex):'all');
    const data=map.get(key)||{axis,cycle:step.cycle,temperatureStage:step.temperatureIndex,
     reference:value,other,up:[],down:[]};
    const sample=result.sample;
    const signal=axis==='pressure'?
       (sample.pressureConfidence==='confirmed'&&Number.isFinite(sample.sensorPressure)?{value:sample.sensorPressure,unit:sample.pressureUnit||'bar'}:
        Number.isFinite(sample.dspS)?{value:sample.dspS,unit:'DSP_S Digits'}:null):
       (sample.temperatureConfidence==='confirmed'&&Number.isFinite(sample.sensorTempC)?
         {value:sample.sensorTempC,unit:'°C'}:
        Number.isFinite(sample.dspT)?{value:sample.dspT,unit:'DSP_T Digits'}:
        Number.isFinite(sample.adcT)?{value:sample.adcT,unit:'ADC_T Digits'}:null);
    if(signal)data[dir].push(signal);
    map.set(key,data);
   }
   for(const item of map.values()){
    if(!item.up.length||!item.down.length)continue;
    const up=item.up.at(-1),down=item.down.at(-1);
    if(up.unit!==down.unit)continue;
    const delta=down.value-up.value;
    const specified=Number(record.verificationConfig?.pressureSpan);
    const span=axis==='pressure'?(Number.isFinite(specified)&&specified>0?specified:
      Math.max(...plan.pressure)-Math.min(...plan.pressure)):null;
    const percentTestSpan=axis==='pressure'&&up.unit!=='DSP_S Digits'&&span>0?
      Math.abs(delta)/span*100:null;
    pairs.push({axis,cycle:item.cycle,temperatureStage:item.temperatureStage,
      reference:item.reference,other:item.other,ascending:up.value,descending:down.value,
      delta,absolute:Math.abs(delta),unit:up.unit,percentTestSpan});
   }
  }
  return {pairs,maxPressure:pairs.filter(x=>x.axis==='pressure').reduce((m,p)=>Math.max(m,p.absolute),0),
   maxTemperature:pairs.filter(x=>x.axis==='temperature').reduce((m,p)=>Math.max(m,p.absolute),0)};
 }
 // A started record, automatic chip snapshot or transport log alone is not a
 // measurement. Keep actual calibration/verification data and hardware changes.
 function hasMeaningfulData(record){
  if(!record||!Array.isArray(record.events))return false;
  if(record.type==='testlog'&&
   ((Number(record.telemetry?.groups)||0)>0||(Number(record.telemetry?.individualSamples)||0)>0||
    (Array.isArray(record.telemetryFiles)&&record.telemetryFiles.length>0)))
   return true; // A referenced JSONL part may contain samples after a crash.
  const meaningful=new Set(['calibration_point','verification_attempt','measurement',
   'afe_ram_changed','bridge_ram_changed','calibration_ram_written','coefficient_fit',
   'nvm_before','nvm_after','post_boot_verified']);
  for(const event of record.events){
   const kind=event?.kind,data=eventPayload(event);
   if(meaningful.has(kind))return true;
   // A failed measurement with partial real samples must also be retained.
   if(kind==='error'&&((Array.isArray(data?.rawSamples)&&data.rawSamples.length>0)||
      (Array.isArray(data?.samples)&&data.samples.length>0)))return true;
  }
  return false;
 }
 // Completion describes the measurement workflow, not a tolerance verdict.
 // With tolerance disabled a captured point is complete even though pass is null.
 // Raw measurement transfer uses actual reference values, never silently snaps
 // to nominal plan levels. Repeated cycles are retained; only the last attempt
 // at each individual plan step is selected.
 function rawEvidence(sample,limit=30){
 const s=sample||{},issues=[],channels={};for(const k of ['adcS','adcT','adcTC','dspS','dspT']){
  const values=(s.samples||[]).map(x=>x[k]).filter(Number.isFinite);
  const mean=values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
  channels[k]={median:Number.isFinite(s[k])?s[k]:null,count:values.length,min:values.length?Math.min(...values):null,max:values.length?Math.max(...values):null,range:values.length?Math.max(...values)-Math.min(...values):null,stddev:values.length?Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/values.length):null};
  if(k==='adcS'||k==='adcT'){if(!Number.isFinite(s[k]))issues.push(k+' fehlt');if(values.some(x=>x<=-32768||x>=32767)||s[k]<=-32768||s[k]>=32767)issues.push(k+' übersteuert');if(values.length&&channels[k].range>limit)issues.push(k+' instabil');if(Array.isArray(s.samples)&&Number.isInteger(s.count)&&values.length!==s.count)issues.push(k+' unvollständig');}
 }
 return {channels,issues,usable:issues.length===0,registersConfirmed:s.registerSnapshot?.complete===true,limit};
 }
 function optimizationRows(record,kind='raw'){
  if(record?.type!=='verification'||!record.chipUID||!['raw','output'].includes(kind))throw Error('Kein gültiges Sensor-Prüfprotokoll');
  const cfg=record.verificationConfig||{},lo=cfg.calibrationMin,span=cfg.pressureSpan;
  if(!Number.isFinite(lo)||!Number.isFinite(span)||span<=0)throw Error('Druckmessspanne fehlt');
  const out=[],latest=new Map();let skipped=0;
  for(const [i,ev] of (record.events||[]).entries())if(ev.kind==='measurement'){const e=ev.data||ev;latest.set(e.stepIndex??i,{e,i})}
  for(const {e,i} of latest.values()){
   const s=e.sample||{},t=e.referenceTemperature,p=e.referencePressure,y=kind==='raw'?s.adcS:s.sensorPercent;
   if(![t,p,y].every(Number.isFinite)||(kind==='raw'&&!Number.isFinite(s.adcT))||(kind==='output'&&(cfg.characterization||s.sensorValueMapping?.confirmed===false))){skipped++;continue}
   const evidence=e.rawEvidence||rawEvidence(s,Number.isFinite(cfg.rawStabilityLimit)?cfg.rawStabilityLimit:30);
   if(kind==='raw'&&(!evidence.usable||(cfg.extendedRaw===true&&(!s.registerSnapshot?.complete||s.registerSnapshot.uid!==record.chipUID)))){skipped++;continue}
   out.push({id:record.chipUID,p:(p-lo)/span*100,t,y,a:Number.isFinite(s.adcT)?s.adcT:null,kind,
    profile:s.registerSnapshot?.complete?JSON.stringify(Object.fromEntries(Object.entries(s.registerSnapshot.words).filter(([k])=>['0x14','0x16','0x18','0x1A','0x1C','0x1E'].includes(k.toUpperCase().replace('0X','0x'))).sort(([a],[b])=>a.localeCompare(b)))):JSON.stringify({AFE:s.AFE,ramAFE0:s.ramAFE0,ramAFE1:s.ramAFE1,nvmCrc:s.currentNvmCrc}),
    samples:s.samples,dspS:s.dspS,dspT:s.dspT,adcTC:s.adcTC,sensorPercent:s.sensorPercent,measuredAt:s.at,sourceKey:record.id+':'+i+':'+kind,sourceRecord:record.id,
    originalOutputPercent:s.sensorValueMapping?.confirmed===true&&Number.isFinite(s.sensorPercent)?s.sensorPercent:null,
    nominalP:Number.isFinite(e.setpoint?.pressure)?(e.setpoint.pressure+(Number.isFinite(e.pressureCorrection)?e.pressureCorrection:0)-lo)/span*100:null,nominalT:Number.isFinite(e.setpoint?.temperature)?e.setpoint.temperature:null,product:String(record.verificationMetadata?.dutName||record.verificationMetadata?.dut||'').trim(),
    evidence,provenance:{referencePressure:p,referencePressureInput:e.referencePressureInput,referenceTemperature:t,pressureUnit:e.pressureUnit||cfg.pressureUnit,rangeMin:lo,rangeMax:lo+span,span,pressureCorrection:e.pressureCorrection,atmosphericPressure:e.atmosphericPressure,referenceSource:e.referenceSource,setpoint:e.setpoint,attempt:e.attempt,measurement:e.measurementEvidence||null,registerSnapshot:s.registerSnapshot||null,dspReference:s.dspReference||null,temperatureConversion:s.temperatureConversion||null,sensorValueMapping:s.sensorValueMapping||null,originalOutput:{sensorPressure:s.sensorPressure,pressureUnit:s.pressureUnit,sensorTempC:s.sensorTempC,physicalSensorPressure:s.physicalSensorPressure,physicalSensorUnit:s.physicalSensorUnit,unverified:s.unverifiedOutput},supply:s.supply,AFE:s.AFE,nvmCrc:s.currentNvmCrc,initialSnapshot:record.initial?{at:record.initial.at,nvm:record.initial.nvm,ram:record.initial.ram}:null,finalSnapshot:record.final?{at:record.final.at,nvm:record.final.nvm,ram:record.final.ram}:null}});
  }
  return {rows:out,skipped};
 }
 const optimizerInfoCache=new WeakMap();
 function optimizationInfo(record){
  if(!record||record.type!=='verification')return null;
  const cache=optimizerInfoCache.get(record),n=record.events?.length||0;if(cache&&cache.n===n)return cache.info;
  let rows=[],skipped=0,reason='';
  try{const d=optimizationRows(record,'raw');rows=d.rows;skipped=d.skipped}catch(e){reason=e.message}
  const cfg=record.verificationConfig||{},product=String(record.verificationMetadata?.dutName||record.verificationMetadata?.dut||'').trim();
  const units={Pa:1,kPa:1000,MPa:1000000,bar:100000,mbar:100,hPa:100,psi:6894.757293168};
  const factor=units[cfg.pressureUnit],rangeKey=Number.isFinite(factor)&&Number.isFinite(cfg.calibrationMin)&&Number.isFinite(cfg.pressureSpan)?
   [cfg.calibrationMin,cfg.calibrationMin+cfg.pressureSpan].map(x=>Math.round(x*factor*1e6)/1e6).join(':')+' Pa':JSON.stringify([cfg.calibrationMin,cfg.pressureSpan,cfg.pressureUnit]);
  const ps=new Set(rows.map(r=>Number.isFinite(r.nominalP)?r.nominalP:r.p)),ts=new Set(rows.map(r=>Number.isFinite(r.nominalT)?r.nominalT:r.t));
  const info={id:record.id,uid:record.chipUID,product,rangeKey,rangeLabel:[cfg.calibrationMin,cfg.calibrationMax??cfg.calibrationMin+cfg.pressureSpan,cfg.pressureUnit].join(' '),sensorType:cfg.sensorType||'',date:record.startedAt,label:record.label||record._archiveName||'Nachmessung',extended:cfg.extendedRaw===true||cfg.characterization===true,usable:rows.length,skipped,pressures:ps.size,temperatures:ts.size,fitReady:rows.length>=2&&ps.size>=2&&ts.size>=1,reason,profiles:new Set(rows.map(r=>r.profile).filter(Boolean)).size,confirmedOutput:rows.filter(r=>Number.isFinite(r.originalOutputPercent)).length,demo:record.software?.demo===true};
  optimizerInfoCache.set(record,{n,info});return info;
 }
 function rawCaptureQuality(sample,count,limit){
  if(!Number.isFinite(limit)||limit<=0||!Number.isInteger(count)||count<1)throw Error('Ungültige Messparameter');
  const a=sample?.samples||[];
  if(a.length!==count||!Number.isFinite(sample.adcS)||!Number.isFinite(sample.adcT))throw Error('Roh-ADC-Messung unvollständig');
  for(const k of ['adcS','adcT']){
   const v=a.map(s=>s[k]);
   if(v.some(x=>!Number.isFinite(x)||x<=-32768||x>=32767))throw Error(k+' fehlt oder übersteuert');
   if(Math.max(...v)-Math.min(...v)>limit)throw Error(k+' schwankt zu stark. Referenzen stabilisieren und erneut messen.');
  }
  return true;
 }
 function verificationCompletion(record){
  const steps=record?.plan?.steps;
  if(record?.type!=='verification'||!Array.isArray(steps)||steps.length===0)return 'incomplete';
  const latest=steps.map(step=>lastAttempt(record,step.index));
  if(latest.some(item=>item?.pass===false))return 'failed';
  if(latest.some(item=>!item?.sample||typeof item.sample!=='object'||
   !Object.keys(item.sample).length))return 'incomplete';
  const toleranceOff=record.verificationConfig?.toleranceEnabled===false;
  if(latest.some(item=>item.pass!==true&&item.toleranceApplied!==false&&!toleranceOff))
   return 'incomplete';
  return 'completed';
 }
 // Old read-only records were marked incomplete just because an optional
 // tolerance check was switched off. Correct their presentation without
 // silently rewriting the signed-off local JSON archive.
 function displayStatus(record){
  const stored=record?.status||'running';
  // A process without a finished event might have been interrupted by a reload.
  // If there are actual readings, report it as incomplete rather than "Open".
  if(stored==='running')return 'incomplete';
  if(stored!=='incomplete'||record?.type!=='verification'||!record.endedAt||
   record.verificationConfig?.toleranceEnabled!==false)return stored;
  const finished=(record.events||[]).some(e=>e.kind==='finished'&&
   (e.data?.status||e.status)==='incomplete');
  return finished&&verificationCompletion(record)==='completed'?'completed':stored;
 }
 function outcomes(record){
  const all=(record.events||[]).filter(e=>e.kind==='measurement');
  const failed=all.filter(e=>eventPayload(e)?.pass===false), errors=(record.events||[]).filter(e=>e.kind==='error');
  const latest=(record.plan?.steps||[]).map(s=>lastAttempt(record,s.index));
  return {total:all.length,failed:failed.length,errors:errors.length,repeated:Math.max(0,all.length-latest.filter(Boolean).length),
   measured:latest.filter(Boolean).length,planned:latest.length,
   status:record.status||'running'};
 }
 // USER is a 16-bit NVM word, not a substring of the report text.
 function parseUserId(value){
  if(typeof value!=='number'&&typeof value!=='string')return null;
  const s=String(value).trim();
  if(!/^(?:\d+|0x[0-9a-f]+)$/i.test(s))return null;
  const n=Number(s);
  return Number.isInteger(n)&&n>=0&&n<=65535?n:null;
 }
 function archiveUserIds(record){
  const fromSnapshot=s=>{
   const id=parseUserId(s?.configuredUserId);
   if(id!==null)return id;
   const words=s?.nvm?.words;
   return Array.isArray(words)&&words.length===64&&s.nvm.crc8Validated!==false&&s.nvm.crc16Validated!==false?parseUserId(words[30]):null;
  };
  const initial=fromSnapshot(record.initial),final=fromSnapshot(record.final);
  const saved=parseUserId(record.customUID);
  const after=(record.events||[]).filter(e=>e.kind==='nvm_after').at(-1);
  const words=(after?.data||after)?.words;
  const programmed=Array.isArray(words)&&words.length===64?parseUserId(words[30]):null;
  // Keep both documented ends of an ID change. Legacy customUID is a fallback,
  // not an additional unverified value when explicit NVM snapshots exist.
  const end=final??programmed;
  const ids=[initial,end].filter(v=>v!==null);
  if(!ids.length&&saved!==null)ids.push(saved);
  else if(end===null&&saved!==null&&saved!==initial)ids.push(saved);
  return [...new Set(ids)];
 }
 function matchesArchiveSearch(record,field,query,allText=''){
  const term=String(query??'').trim().toLowerCase();
  if(!term)return true;
  if(field==='userId'){
   const n=parseUserId(term);
   return n!==null&&archiveUserIds(record).includes(n);
  }
  const v=record.verificationMetadata||{},t=record.testConfiguration||{},e=record.equipment||{};
  const fields={
   chipUid:[record.chipUID],protocolId:[record.id],
   name:[record.label,record._archiveName,t.name,t.dutName,record.dutName,v.dutName,v.dutNumber,v.dut,v.project],
   date:[record.startedAt,record.endedAt,...[record.startedAt,record.endedAt].filter(Boolean).map(x=>{const date=new Date(x);return Number.isFinite(date.getTime())?date.toLocaleDateString('de-CH'):''})],
   board:[e.adapter,e.adapterFirmware,e.firmware,record.calibrationTool?.communicationAdapter],
   version:[record.software?.version],
   operator:[v.operator,t.operator]
  };
  if(field==='all'){
   const userIds=archiveUserIds(record);
   const ids=userIds.flatMap(n=>[String(n),'0x'+n.toString(16).padStart(4,'0')]);
   return [allText,...ids].join(' ').toLowerCase().includes(term);
  }
  return (fields[field]||[]).filter(x=>x!=null).some(x=>String(x).toLowerCase().includes(term));
 }

 // Search only documented identity/metadata fields, never arbitrary register digits.
 function comparisonFileMeta(x,variants,path,modified){
  x=x&&typeof x==='object'?x:{};
  const r=x.archiveRecord||x, v=r.verificationMetadata||{}, t=r.testConfiguration||{}, i=x.identification||{}, p=r.personalProfile||{};
  const strings=(...values)=>[...new Set(values.flat(Infinity).filter(a=>typeof a==='string'||typeof a==='number').map(a=>String(a).trim()).filter(Boolean))];
  const ids=[...new Set(variants.map(a=>parseUserId(a.words?.[30])).filter(n=>n!==null))];
  const uids=strings(variants.map(a=>a.uid),x.chipUID,i.chipUID,r.chipUID);
  const protocol=strings(x.recordId,r.id,x.uuid,r.uuid,x.protocolId);
  const dut=strings(x.dutNumber,r.dutNumber,v.dutNumber,t.dutNumber,i.dutNumber,x.sensorNumber,r.sensorNumber,v.sensorNumber,t.sensorNumber,i.sensorNumber);
  const name=strings(x.label,r.label,x.dutName,r.dutName,v.dutName,v.dut,t.dutName,t.name,i.dutName,v.project,x.sensorType,r.sensorType,i.sensorType);
  const tags=strings(x.tags,r.tags,i.tags,v.tags,t.tags,x.tag,r.tag,v.tag,t.tag);
  const addresses=strings(x.address,r.address,i.address,v.address,t.address,x.tagAddress,r.tagAddress,v.tagAddress,t.tagAddress);
  const operator=strings(v.operator,t.operator,r.operator,p.operator,p.initials);
  const version=strings(x.identification?.software?.version,r.software?.version);
  const date=[x.nvmProgrammedAt,r.endedAt,x.endedAt,x.created,x.createdAt,x.exportedAt,x.at,r.startedAt,x.startedAt,...variants.map(a=>a.at)].find(a=>typeof a==='string'&&Number.isFinite(Date.parse(a)))||null;
  const kind=x.format==='E70311-CALIBRATION-COMPLETE-v1'?'Kalibrierdatei komplett':r.format===FORMAT||r.schema===FORMAT?'Archiv · '+({calibration:'Abgleich',verification:'Nachmessung',output:'Ausgang',testlog:'Logging'}[r.type]||'Protokoll'):variants[0]?.kind||'Sensordatei';
  return {path,ids,uids,protocol,dut,name,tags,addresses,operator,version,date,modified,kind,states:variants.map(a=>a.kind)};
 }
 function matchesComparisonFile(m,field,query){
  const term=String(query??'').trim().toLowerCase();
  if(!term)return true;
  if(field==='userId'){const n=parseUserId(term);return n!==null&&m.ids.includes(n)}
  const normalUid=s=>String(s).trim().toLowerCase().replace(/^0x/,'').replace(/[:\s-]/g,'');
  if(field==='chipUid')return m.uids.some(a=>normalUid(a)===normalUid(term));
  if(field==='protocolId')return m.protocol.some(a=>a.toLowerCase()===term);
  if(field==='dut')return m.dut.some(a=>a.toLowerCase()===term);
  const dates=m.date?[m.date,new Date(m.date).toLocaleDateString('de-CH')]:[];
  const fields={name:[m.path,...m.name],tags:m.tags,addresses:m.addresses,date:dates,operator:m.operator,version:m.version};
  const contains=a=>String(a).toLowerCase().includes(term);
  if(field==='all'){
   // A standalone number/hex word is an exact NVM ID or DUT number, not a substring.
   if(/^(?:\d+|0x[0-9a-f]+)$/i.test(term))return (parseUserId(term)!==null&&m.ids.includes(parseUserId(term)))||m.dut.some(a=>a.toLowerCase()===term);
   return [...Object.values(fields).flat(),...m.uids,...m.protocol,...m.dut,m.kind].some(contains);
  }
  return (fields[field]||[]).some(contains);
 }
 return {optimizationRows,optimizationInfo,rawCaptureQuality,rawEvidence,comparisonFileMeta,matchesComparisonFile,FORMAT,VERSION,parseUserId,archiveUserIds,matchesArchiveSearch,points,direction,makePlan,valid,filename,safeFilenameLabel,lastAttempt,hysteresis,hasMeaningfulData,verificationCompletion,displayStatus,outcomes};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_ARCHIVE_CORE;
if(typeof window!=='undefined')window.ELMOS_ARCHIVE_CORE=ELMOS_ARCHIVE_CORE;
