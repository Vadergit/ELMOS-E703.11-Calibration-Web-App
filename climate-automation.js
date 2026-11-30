/* Modular temperature and combined workflows; pressure-only flows remain separate. */
(function(){
'use strict';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function buildPlan(o,core){
 if(!['temperature','combined'].includes(o.axis)||!['verify','calibrate','logging'].includes(o.task)||!Number.isFinite(o.min)||!Number.isFinite(o.max)||o.min>=o.max||o.min< -40||o.max>125||!Number.isFinite(o.span)||o.span<=0||!Number.isFinite(o.fixed)||o.fixed<0||o.fixed>o.span)throw Error('Prüflingsgrenzen ungültig');
 const temps=core.points(o.temps,'Temperaturreihe');if(temps.some(t=>t<o.min||t>o.max||Math.abs(t*10-Math.round(t*10))>1e-7))throw Error('Temperatur ausserhalb Profilgrenze / 0.1 °C Auflösung');
 if(o.task==='calibrate'&&o.axis==='combined'){
  if(temps.length!==2||Math.abs(temps[1]-temps[0])<10||!['tk0','full'].includes(o.fit))throw Error('TK0/TKE benötigt zwei Temperaturen mit mindestens 10 °C Abstand');
  return {mode:'combined',temps,steps:[{temperature:temps[0],pressure:0,slot:'lo'},{temperature:temps[0],pressure:o.span,slot:'hi'},{temperature:temps[1],pressure:0,slot:1},...(o.fit==='full'?[{temperature:temps[1],pressure:o.span,slot:2}]:[])]}
 }
 if(o.task==='calibrate'&&new Set(temps).size<2)throw Error('Temperaturreferenz benötigt mindestens zwei Temperaturen');
 const pressure=o.axis==='temperature'?[o.fixed]:core.points(o.pressures,'Druckreihe').map(x=>x*o.span/100);
 if(pressure.some(p=>p<0||p>o.span))throw Error('Druckpunkte ausserhalb Profilgrenze');
 const p=core.makePlan({mode:o.axis==='temperature'?'temperature':'combined',pressure,temperature:temps,fixedPressure:o.fixed,cycles:o.cycles});
 if(p.steps.length*o.repeats>3000||p.steps.length*o.repeats*o.samples>100000)throw Error('Prüfplan zu gross');
 return p
}
function verificationMatrix(temps,span){
 if(!Array.isArray(temps)||temps.length!==2||!temps.every(Number.isFinite)||Math.abs(temps[1]-temps[0])<10||!Number.isFinite(span)||span<=0)throw Error('Ungültige Verifikationsmatrix');
 return [...temps].reverse().flatMap(temperature=>[0,span/2,span].map(pressure=>({temperature,pressure})))
}
function verificationResult({raw,rawT,actualT,limit,span,referenceP,referenceT,pTolerance,tTolerance,postBoot=false,status}){
 const actualP=Number.isFinite(raw)&&Number.isFinite(limit)&&limit>0?(raw+limit)/(2*limit)*span:null;
 const pressureError=Number.isFinite(actualP)&&Number.isFinite(referenceP)?actualP-referenceP:null;
 const tempError=Number.isFinite(actualT)&&Number.isFinite(rawT)&&Number.isFinite(referenceT)?actualT-referenceT:null;
 const pass=Number.isFinite(pressureError)&&Math.abs(pressureError)<=pTolerance&&Number.isFinite(tempError)&&Math.abs(tempError)<=tTolerance&&(!postBoot||(Number.isFinite(status)&&!!(status&8)&&!(status&0x0400)));
 return {actualP,pressureError,tempError,pass};
}
function linearTemperature(points){
 const p=points.filter(x=>Number.isFinite(x.adc)&&Number.isFinite(x.c));if(p.length<2)throw Error('Zu wenig gültige Temperaturmesswerte');
 const mx=p.reduce((s,x)=>s+x.adc,0)/p.length,my=p.reduce((s,x)=>s+x.c,0)/p.length;
 const v=p.reduce((s,x)=>s+(x.adc-mx)**2,0);if(v<1)throw Error('Temperatur-ADC-Hub zu klein');
 const slope=p.reduce((s,x)=>s+(x.adc-mx)*(x.c-my),0)/v,offset=my-slope*mx;
 return {slopeCPerDigit:slope,offsetC:offset,hubDigits:Math.max(...p.map(x=>x.adc))-Math.min(...p.map(x=>x.adc)),maxResidualC:Math.max(...p.map(x=>Math.abs(slope*x.adc+offset-x.c))),points:p.length,scope:'Hostseitiger Temperaturreferenz-Fit, keine SSC-Registerprogrammierung'}
}
if(typeof module!=='undefined'&&module.exports){module.exports={buildPlan,linearTemperature,verificationMatrix,verificationResult};return}
const $=id=>document.getElementById(id),A=()=>window.ELMOS_ARCHIVE,B=()=>window.ELMOS_ARCHIVE_BRIDGE,S=()=>window.ELMOS_GUIDED_API,C=()=>window.ELMOS_CTS,P=()=>window.ELMOS_PRESSURE,Core=()=>window.ELMOS_ARCHIVE_CORE;
let busy=false,cancel=false,record=null,saved=null,ctsPort=null,pressurePort=null,ctsIO=null,pressureIO=null,cts=null,pressure=null,ownsSensor=false,archiveId=null;
window.ELMOS_CLIMATE=Object.freeze({snapshot:()=>record,isBusy:()=>busy,open:(task='verify',axis='temperature')=>{if(busy||!window.ELMOS_AUTO_CAL?.isEnabled())return;$('clTask').value=task;$('clAxis').value=axis;S()?.closeSettings?.();$('clDialog').showModal();update();preview()}});
const log=(kind,data)=>{if(!record)return;if(record.trace.length>=30000){record.trace.shift();record.dropped++}record.trace.push({at:new Date().toISOString(),kind,data})};
function status(text){$('clStatus').textContent=text;log('step',text)}
const val=id=>$(id).value.trim(),n=id=>val(id)===''?NaN:Number(val(id)),fmt=(v,d=3)=>Number.isFinite(v)?v.toFixed(d):'—';
function options(){
 const o={task:val('clTask'),axis:val('clAxis'),fit:val('clFit'),min:n('clMin'),max:n('clMax'),span:n('clSpan'),fixed:n('clFixed'),temps:val('clTemps'),pressures:val('clPressures'),cycles:n('clCycles'),repeats:n('clRepeats'),samples:n('clSamples'),hold:n('clHold'),soak:n('clSoak'),tempTol:n('clTempTol'),tempTimeout:n('clTempTimeout'),pressureTol:n('clPressureTol'),pressureHold:n('clPressureHold'),pressureTimeout:n('clPressureTimeout'),dwell:n('clDwell'),address:n('clAddress'),channel:n('clChannel'),device:val('clDevice'),baudRate:n('clBaud'),parity:val('clParity'),dataBits:n('clBits'),stopBits:n('clStopBits'),flowControl:val('clFlow'),term:val('clTerm'),tempScale:n('clTempScale'),tempOffset:n('clTempOffset'),tempConfirmed:$('clTempConfirmed').checked,pressureConfirmed:$('clPressureConfirmed').checked,assess:val('clTask')==='verify'&&$('clAssess').checked,pressureError:n('clPTol'),temperatureError:n('clTTol'),name:val('clName'),operator:val('clOperator'),dut:val('clDut'),project:val('clProject'),notes:val('clNotes'),limit:n('clLimit'),programNvm:$('clNvm').checked,optimizeAfe:$('clAfe').checked,output:val('clOutput'),vdd:n('clVdd'),s0:n('clS0'),s1:n('clS1'),userId:val('clUserId')===''?null:n('clUserId')};
 if(![o.hold,o.soak,o.tempTol,o.tempTimeout,o.pressureTol,o.pressureHold,o.pressureTimeout,o.dwell,o.pressureError,o.temperatureError,o.samples,o.repeats,o.cycles].every(Number.isFinite)||o.hold<1||o.hold>3600||o.soak<0||o.soak>7200||o.tempTol<.1||o.tempTol>5||o.tempTimeout<60||o.tempTimeout>86400||o.pressureTol<=0||o.pressureTol>1||o.pressureHold<1||o.pressureHold>60||o.pressureTimeout<10||o.pressureTimeout>600||o.dwell<0||o.dwell>3600||o.pressureError<=0||o.temperatureError<=0||!Number.isInteger(o.samples)||o.samples<1||o.samples>100||!Number.isInteger(o.repeats)||o.repeats<1||o.repeats>20||!Number.isInteger(o.cycles)||o.cycles<1||o.cycles>30)throw Error('Zeit-/Toleranz-/Sampleparameter ungültig');
 if(o.tempConfirmed&&(!Number.isFinite(o.tempScale)||o.tempScale===0||!Number.isFinite(o.tempOffset)))throw Error('Temperaturskalierung ungültig');
 if(o.task==='calibrate'&&o.axis==='combined'&&(!Number.isInteger(o.limit)||o.limit<1000||o.limit>30000))throw Error('DSP-Endwert ungültig');
 if(o.task==='calibrate'&&o.axis==='combined'&&o.output==='analog'&&(![o.vdd,o.s0,o.s1].every(Number.isFinite)||o.vdd<2.7||o.vdd>5.5||o.s0<0||o.s1<=o.s0||o.s1>o.vdd))throw Error('Ausgangsspannungen ungültig');
 if(o.userId!==null&&(!Number.isInteger(o.userId)||o.userId<0||o.userId>65535))throw Error('Sensor-ID ungültig');
 return {o,p:buildPlan(o,Core())}
}
function update(){
 for(const el of $('clDialog').querySelectorAll('input,select,textarea,button'))if(!['clAbort','clDebug'].includes(el.id))el.disabled=busy;
 $('clAbort').disabled=!busy;$('clDebug').disabled=!record;$('clJson').disabled=!record;$('clPdf').disabled=busy||!saved;$('clCsv').disabled=busy||!saved;
 $('clPorts').textContent='CTS: '+(ctsPort?'ausgewählt':'nicht gewählt')+' · Druck: '+(pressurePort?'ausgewählt':'nicht gewählt');
}
function preview(){const combined=val('clAxis')==='combined',cal=val('clTask')==='calibrate';$('clAssess').closest('label').hidden=val('clTask')==='logging';$('clPressure').hidden=!combined;$('clFitBox').hidden=!(combined&&cal);$('clFixedBox').hidden=combined;$('clHint').textContent=cal?(combined?'TK0/TKE: AFE optimieren (optional), Kalibrierpunkte erfassen, DSP berechnen, bei zwei Temperaturen prüfen, optional NVM schreiben und nach Neustart erneut prüfen.':'Temperaturreferenz aus ADC_T und CTS-Referenz berechnen; nur hostseitiger Fit, keine SSC-Registeränderung.'):'Messung / Nachmessung ohne Änderung von AFE, DSP oder NVM.';try{const {p}=options();$('clPreview').textContent=p.steps.length+' geplante Druck-/Temperaturpunkte'}catch(e){$('clPreview').textContent=e.message}}
async function pick(role){try{if(!navigator.serial||!window.isSecureContext)throw Error('Chrome/Edge über HTTPS oder localhost erforderlich');const p=await navigator.serial.requestPort();if(p=== (role==='cts'?pressurePort:ctsPort))throw Error('Druck und CTS benötigen getrennte USB-Ports');window.ELMOS_AUTO_CAL.reservePressurePort(p);if(role==='cts')ctsPort=p;else pressurePort=p;update()}catch(e){status(e.message)}}
function check(){if(cancel)throw Error('Abbruch angefordert');const s=S()?.autoSession?.();if(!s?.chip||s.uid!==record.session.uid||s.session!==record.session.session)throw Error('Sensor gewechselt oder getrennt');if(archiveId&&A()?.current?.id!==archiveId)throw Error('Archivprotokoll unterbrochen')}
async function readCts(o,target){check();const r=await cts.read();log('temperature',r);$('clTempLive').textContent=fmt(r.c,1)+' °C';if(!r.running||Math.abs(r.c-target)>o.tempTol||Math.abs(r.setpoint-target)>.11||r.c<o.min-o.tempTol||r.c>o.max+o.tempTol)throw Error('CTS Temperatur nicht stabil');return r}
async function readPressure(o,target){if(!pressure)return null;check();const r=await pressure.read();log('pressure',r);$('clPressureLive').textContent=fmt(r.bar,6)+' bar';const tol=o.span*o.pressureTol/100;if(!r.inLimits||Math.abs(r.bar-target)>tol||r.bar< -tol||r.bar>o.span+tol)throw Error('Druck nicht stabil');return r}
async function zero(o){if(!pressure)return null;const r=await pressure.vent(o.pressureTimeout*1000,o.span*o.pressureTol/100);if(Math.abs(r.bar)>o.span*o.pressureTol/100)throw Error('Druckfreiheit nicht bestätigt');return r}
async function thermal(o,target){check();if(pressure)await zero(o);status('CTS '+target+' °C anfahren und durchwärmen');await cts.setTemperature(target);return C().stable(cts,target,{tolerance:o.tempTol,holdMs:o.hold*1000,soakMs:o.soak*1000,timeoutMs:o.tempTimeout*1000,check,onRead:async r=>{log('temperature',r);$('clTempLive').textContent=fmt(r.c,1)+' °C';if(pressure){const p=await pressure.read();log('pressure-during-soak',p);if(Math.abs(p.bar)>o.span*o.pressureTol/100)throw Error('Druck während Temperaturänderung nicht entlastet')}}})}
async function pressureAt(o,target,temp){if(!pressure)return;check();await pressure.setPressure(target);await P().stable(pressure,target,{tolerance:o.span*o.pressureTol/100,holdMs:o.pressureHold*1000,timeoutMs:o.pressureTimeout*1000,maximum:o.span,abort:()=>{check();return false},onRead:r=>{log('pressure',r);$('clPressureLive').textContent=fmt(r.bar,6)+' bar'}});await readCts(o,temp)}
async function bracket(o,step,action){
 const t0=await readCts(o,step.temperature),p0=await readPressure(o,step.pressure);const end=Date.now()+o.dwell*1000;
 while(Date.now()<end){await readCts(o,step.temperature);await readPressure(o,step.pressure);await sleep(Math.min(1000,Math.max(0,end-Date.now())))}
 const v=await action({t:t0,p:p0});const t1=await readCts(o,step.temperature),p1=await readPressure(o,step.pressure);
 if(Math.abs(t1.c-t0.c)>o.tempTol||p0&&Math.abs(p1.bar-p0.bar)>o.span*o.pressureTol/100)throw Error('Referenzen während Sensoraufnahme verändert');
 return {value:v,c:(t0.c+t1.c)/2,bar:p0?(p0.bar+p1.bar)/2:null,before:{t:t0,p:p0},after:{t:t1,p:p1}}
}
async function optimizeAfe(o,session,temp){
 const api=S(),g1=[3.5,6,8.5,11],g2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10];
 const at=async target=>{await pressureAt(o,target,temp);return bracket(o,{temperature:temp,pressure:target},()=>api.autoFreshSample(session))};
 const set=async g=>{check();await pressureAt(o,0,temp);const actual=await api.autoSetGain(session,g);log('afe-candidate',actual);return actual};
 let g=await set({...api.autoSession().afe,pga1:0,pga2:0});
 let lo=await at(0),hi=await at(o.span);
 const ok=(a,b)=>[a,b].every(x=>Number.isFinite(x)&&Math.abs(x)<31500)&&Math.abs(b-a)>=10;
 if(!ok(lo.value.adc,hi.value.adc))throw Error('AFE: minimaler Gain bereits gesättigt oder kein Signalhub');
 if(hi.value.adc<lo.value.adc){g=await set({...g,bridgeInvert:g.bridgeInvert?0:1});lo=await at(0);hi=await at(o.span)}
 if(!ok(lo.value.adc,hi.value.adc)||hi.value.adc<=lo.value.adc)throw Error('AFE Polarität nicht bestätigt');
 const span=hi.value.adc-lo.value.adc;let best={g,score:Math.max(Math.abs(lo.value.adc),Math.abs(hi.value.adc))};
 for(const offset of [g.offset-1,g.offset+1].filter(x=>x>=-8&&x<=8)){const trial=await set({...g,offset}),z=await at(0),score=Math.max(Math.abs(z.value.adc),Math.abs(z.value.adc+span));if(Number.isFinite(score)&&score<best.score)best={g:trial,score}}
 g=await set(best.g);lo=await at(0);hi=await at(o.span);
 const peak=Math.max(Math.abs(lo.value.adc),Math.abs(hi.value.adc));
 if(!ok(lo.value.adc,hi.value.adc))throw Error('AFE Offset ungültig');
 const candidates=[];for(let i=0;i<g1.length;i++)for(let j=0;j<g2.length;j++)if(peak*g1[i]*g2[j]/7<=22000)candidates.push({pga1:i,pga2:j,gain:g1[i]*g2[j]});
 candidates.sort((a,b)=>b.gain-a.gain);if(!candidates.length)candidates.push({pga1:0,pga2:0});
 for(const c of candidates.slice(0,8)){g=await set({...best.g,pga1:c.pga1,pga2:c.pga2});lo=await at(0);hi=await at(o.span);if(ok(lo.value.adc,hi.value.adc)&&hi.value.adc-lo.value.adc>=4000&&Math.max(Math.abs(lo.value.adc),Math.abs(hi.value.adc))<=25000){const result={settings:g,pga1:g1[g.pga1],pga2:g2[g.pga2],min:lo.value.adc,max:hi.value.adc,hub:hi.value.adc-lo.value.adc,referenceTemperature:temp};await A().event('climate_afe',result);return result}}
 throw Error('Keine geeignete AFE-Aussteuerung bei Referenztemperatur gefunden')
}
function row(r){const tr=document.createElement('tr');for(const x of [r.cycle??1,r.repeat??1,fmt(r.targetC,1),fmt(r.c,1),fmt(r.targetBar),fmt(r.bar,6),fmt(r.adcT,1),fmt(r.dspT,1),fmt(r.pressureError,6),fmt(r.tempError,3),r.pass===true?'OK':r.pass===false?'FEHLER':'—']){const td=document.createElement('td');td.textContent=String(x);tr.append(td)}$('clRows').append(tr)}
function confirmedPressure(o,ref){const r=ref.physicalRange;if(r){const factor={bar:1,mbar:.001,kPa:.01,psi:.0689475729}[r.unit];if(!factor||Math.abs(r.min*factor)>1e-7||Math.abs(r.max*factor-o.span)>o.span*1e-6)return false;return ['ram','profile'].includes(ref.source)&&!ref.assumedStandard||o.pressureConfirmed}return !!ref.source&&o.pressureConfirmed}
async function start(){
 if(busy)return;let o,p,session;
 try{({o,p}=options());session=S()?.autoSession?.();if(!session?.uid||!session.chip||session.demo||S().state().connectionBusy||A()?.active)throw Error('Freien realen Sensor verbinden; Archivvorgänge abschliessen');if(!ctsPort||o.axis==='combined'&&!pressurePort)throw Error('Benötigte USB-Ports auswählen');if(!$('clSafe').checked)throw Error('Prüflingsgrenzen, Kanal und sichere Abschaltung bestätigen');if(o.task==='calibrate'&&o.axis==='combined'&&(S().state().points.length||S().state().calStaged||S().state().nvmDone))throw Error('Neuen freien Sensor für kombinierten Abgleich vorbereiten');if(o.task==='calibrate'&&o.axis==='temperature'&&!['ADC_T','ADC_TC'].includes(session.temperatureChannel))throw Error('Interner SSC-Temperaturkanal nicht eindeutig bestätigt');if(o.task==='verify'&&o.assess&&!o.tempConfirmed)throw Error('Temperaturumrechnung unabhängig bestätigen oder Toleranzbewertung ausschalten')}catch(e){status(e.message);return}
 busy=true;cancel=false;saved=null;archiveId=null;ownsSensor=false;record={schema:'elmos-climate-automation-v1',session,settings:o,plan:p,trace:[],dropped:0,rows:[],status:'running',startedAt:new Date().toISOString(),nvmWritten:false};$('clRows').replaceChildren();update();
 try{
  const calibration=o.task==='calibrate'&&o.axis==='combined';
  const metadata={label:o.name||'CTS '+o.axis+' '+o.task,operator:o.operator,dut:o.dut,project:o.project,notes:o.notes};
  if(calibration){const a=await A().begin('calibration',null,{label:metadata.label});archiveId=a.id;await A().event('climate_calibration_metadata',metadata);record.backup=await S().autoBackup(session);if(o.programNvm&&o.output==='keep'&&[1,2,3].includes((record.backup.words[16]>>9)&7))throw Error('Für NVM-Analogabgleich Ausgangsskalierung explizit vorgeben')}
  else{const begin=o.task==='logging'?A().beginAutomaticLogging:A().beginAutomaticVerification;const a=await begin(p,{automatic:true,climate:true,samples:o.samples,sampleSpacingMs:40,pressureUnit:'bar',calibrationMin:0,calibrationMax:o.span,pressureSpan:o.span,sensorType:'gauge',referenceKind:'gauge',toleranceEnabled:o.task==='verify'&&o.assess,pressureTolerancePercent:o.pressureError,temperatureTolerance:o.temperatureError,temperatureReference:'CTS chamber',ambientTemperature:null},metadata);archiveId=a.id}
  record.archiveId=archiveId;check();
  const ref=B().measurementReference();record.reference=ref;const pressureConfirmed=confirmedPressure(o,ref);
  if(!calibration&&o.axis==='combined'&&o.assess&&!pressureConfirmed)throw Error('DSP-Druckskalierung nicht bestätigt');
  if(!calibration){await B().startTelemetry();ownsSensor=true}
  ctsIO=new (C().Serial)(ctsPort,o.address,log);await ctsIO.open();cts=new (C().CTS)(ctsIO,{channel:o.channel,min:o.min,max:o.max});record.cts=await cts.init();
  if(o.axis==='combined'){pressureIO=new (P().Transport)(pressurePort,{baudRate:o.baudRate,dataBits:o.dataBits,parity:o.parity,stopBits:o.stopBits,flowControl:o.flowControl},log);await pressureIO.open();pressure=o.device==='pace'?new (P().Pace)(pressureIO,o.term==='cr'?'\r':o.term==='crlf'?'\r\n':'\n'):new (P().Dpi)(pressureIO);record.pressure=await pressure.init(o.span);await zero(o)}
  await A().event('climate_devices',{cts:record.cts,pressure:record.pressure??null,settings:o});
  if(calibration){
   // Existing calibration preflight binds all points to one plan. Nominal references
   // are used, with bounded actual deviations recorded before and after acquisition.
   let temp=p.temps[0];await thermal(o,temp);
   if(o.optimizeAfe){status('AFE bei Referenztemperatur optimieren');record.afe=await optimizeAfe(o,session,temp)}else record.afe={settings:S().autoSession().afe};
   await S().autoClimatePlan(session,{lo:0,hi:o.span,temps:p.temps,limit:o.limit,samples:o.samples,tolerance:o.span*o.pressureError/100,fitMode:o.fit,verifyCount:6,output:o.output,vdd:o.vdd,s0:o.s0,s1:o.s1,userId:o.userId});
   for(const step of p.steps){if(step.temperature!==temp){await thermal(o,step.temperature);temp=step.temperature}await pressureAt(o,step.pressure,temp);const r=await bracket(o,step,()=>typeof step.slot==='string'?S().autoCapture(session,step.slot):S().autoClimateExtra(session,step.slot));const item={targetC:step.temperature,c:r.c,targetBar:step.pressure,bar:r.bar,adcT:r.value.adc_t,adcS:r.value.adc_s,point:r.value};record.rows.push(item);row(item);await A().event('climate_calibration_reference',{step,...r});if(!Number.isFinite(item.adcS)||Math.abs(item.adcS)>=30000)throw Error('ADC_S zu nahe Sättigung bei Temperatur '+temp+' °C; AFE mit mehr Reserve einstellen und neu kalibrieren')}
   const values=record.rows.map(r=>r.adcS);record.afe={...record.afe,matrixMin:Math.min(...values),matrixMax:Math.max(...values),matrixHub:Math.max(...values)-Math.min(...values)};
   check();record.fit=await S().autoFitRam(session);
   const verifyPoints=verificationMatrix(p.temps,o.span);
   async function verifyMatrix(postBoot=false){
    const results=[];let i=0;
    for(const step of verifyPoints){
     if(step.temperature!==temp){await thermal(o,step.temperature);temp=step.temperature}
     await pressureAt(o,step.pressure,temp);check();
     const r=await bracket(o,step,async before=>{
      const ref=Math.max(0,Math.min(o.span,before.p.bar));
      if(!postBoot)return S().autoVerify(session,i,ref,before.t.c);
      return S().autoFreshSample(session)
     });
     const raw=postBoot?r.value.dsp:r.value.actual,rawT=postBoot?r.value.dspT:r.value.measuredTemp;
     const actualT=S().autoClimateTemperature(rawT),ev=verificationResult({raw,rawT,actualT,limit:o.limit,span:o.span,referenceP:r.bar,referenceT:r.c,pTolerance:o.span*o.pressureError/100,tTolerance:o.temperatureError,postBoot,status:r.value.status});
     const {actualP,pressureError:errP,tempError:errT,pass}=ev;
     const item={phase:postBoot?'post-boot':'ram',slot:i,targetC:step.temperature,c:r.c,targetBar:step.pressure,bar:r.bar,dspT:rawT,dspS:raw,measuredT:actualT,measuredP:actualP,tempError:errT,pressureError:errP,pass,details:r};
     results.push(item);record.rows.push(item);row(item);await A().event('climate_ram_verification',item);
     if(!pass)throw Error('Unabhängige Druck-/Temperaturprüfung fehlgeschlagen bei '+step.temperature+' °C / '+step.pressure+' bar');i++
    }
    return results
   }
   record.verification=await verifyMatrix();
   record.status='ram-verified';
   if(o.programNvm){
    check();record.preWriteVent=await zero(o);check();status('NVM programmieren (bestehende Schutzprüfungen)');record.nvmWritten='pending-or-uncertain';record.nvm=await S().autoProgramNvm(session);record.nvmWritten=true;
    if(cancel)throw Error('Abbruch nach NVM-Schreiben');record.postBoot=await S().autoPostBoot(session);
    const next=S().autoSession();if(next.uid!==session.uid)throw Error('UID nach Neustart geändert');record.initialSession=record.session;record.session=next;session=next;
    record.postBootVerification=await verifyMatrix(true);record.status='nvm-and-postboot-verified'
   }
   status(record.status==='ram-verified'?'DSP-RAM geprüft; NVM unverändert':'NVM und erneute Druck-/Temperaturprüfung bestätigt')
  }else{
   let temp=null,cycle=null;
   for(const step of p.steps){
    check();if(temp!==step.temperature||cycle!==step.cycle){await thermal(o,step.temperature);temp=step.temperature;cycle=step.cycle}
    if(pressure)await pressureAt(o,step.pressure,temp);
    const groups=[];
    for(let repeat=1;repeat<=o.repeats;repeat++){
     status('Zyklus '+step.cycle+' · Messpunkt '+(step.index+1)+'/'+p.steps.length+' · Messgruppe '+repeat);
     const startedAt=new Date().toISOString();const r=await bracket(o,step,()=>B().measure(o.samples,{testLogger:true,automaticPressure:true,expectedSession:session,reference:ref,cancelled:()=>cancel,sampleSpacingMs:40}));
     const v=r.value,channel=session.temperatureChannel==='ADC_TC'?'adcTC':'adcT',valid=v.samples?.length===o.samples&&v.samples.every(s=>Number.isFinite(s[channel])&&Number.isFinite(s.statusSync)&&!(s.statusSync&0x0400)&&s[channel]!==32767&&s[channel]!==-32768);
     const measuredT=o.tempConfirmed&&Number.isFinite(v.dspT)?(v.dspT-o.tempOffset)/o.tempScale:null;
     const measuredP=pressureConfirmed&&Number.isFinite(v.sensorPercent)?v.sensorPercent*o.span/100:null;
     const errT=measuredT===null?null:measuredT-r.c,errP=r.bar===null||measuredP===null?null:measuredP-r.bar;
     const pass=!valid?false:o.task==='verify'&&o.assess?(errT!==null&&Math.abs(errT)<=o.temperatureError&&(o.axis==='temperature'||errP!==null&&Math.abs(errP)<=o.span*o.pressureError/100)):null;
     const item={cycle:step.cycle,step:step.index,repeat,targetC:step.temperature,c:r.c,targetBar:step.pressure,bar:r.bar,adcT:v.adcT,adcTC:v.adcTC,temperatureAdc:v[channel],temperatureChannel:channel,dspT:v.dspT,adcS:v.adcS,pressureError:errP,tempError:errT,measuredT,measuredP,pass,sample:v,valid};groups.push(item);record.rows.push(item);row(item);if(o.task==='logging'){await A().appendTelemetry(window.ELMOS_AUTO_TEST.loggingPoint(v,{index:record.rows.length,startedAt,endedAt:new Date().toISOString(),reference:{pressure:r.bar,temperature:r.c,source:'CTS'+(pressure?' / '+record.pressure.id:'')},profile:{cycle:step.cycle,step:step.index,repeat,targetC:step.temperature,targetBar:step.pressure,referenceC:r.c,referenceBar:r.bar},spacing:40},window.ELMOS_TEST_LOGGER_CORE))}else if(!await A().event('climate_measurement_group',item))throw Error('Messgruppe nicht im Archiv bestätigt')
    }
    const last=groups.at(-1),pass=groups.some(x=>x.pass===false)?false:groups.every(x=>x.pass===true)?true:null;
    const sample={...last.sample,sensorPressure:last.measuredP,pressureUnit:last.measuredP!==null?'bar':null,pressureConfidence:last.measuredP!==null?'confirmed':'unverified',sensorTempC:last.measuredT,temperatureConfidence:last.measuredT!==null?'confirmed':'unverified',individualGroups:groups};
    if(o.task!=='logging')await A().event('measurement',{stepIndex:step.index,attempt:1,setpoint:step,referencePressure:last.bar,referenceTemperature:last.c,pressureUnit:'bar',referenceSource:'CTS'+(pressure?' / '+record.pressure.id:''),pressureError:last.pressureError,temperatureError:last.tempError,pressureTolerance:o.span*o.pressureError/100,temperatureTolerance:o.temperatureError,pressureTolerancePercent:o.pressureError,pressureFullScaleSpan:o.span,toleranceApplied:o.task==='verify'&&o.assess,pass,sample})
   }
   if(o.task==='calibrate'){record.temperatureFit=linearTemperature(record.rows.filter(x=>x.valid).map(x=>({adc:x.temperatureAdc,c:x.c})));await A().event('temperature_reference_fit',record.temperatureFit);$('clFitResult').textContent='Temperaturreferenz: '+fmt(record.temperatureFit.slopeCPerDigit,8)+' °C/Digit · Offset '+fmt(record.temperatureFit.offsetC,4)+' °C · max. Fitfehler '+fmt(record.temperatureFit.maxResidualC,4)+' °C (keine SSC-Programmierung)'}
   record.status=record.rows.some(x=>x.pass===false)?'failed':'completed'
  }
 }catch(e){record.status=cancel?'aborted':'failed';record.error=e.message;log('error',{message:e.message,rawSamples:e.rawSamples,stack:e.stack});if(archiveId&&A()?.current?.id===archiveId)try{await A().event('error',{stage:'climate',message:e.message,rawSamples:e.rawSamples||null})}catch(_){}}
 finally{
  if(pressure?.verified)try{record.finalPressure=await zero(o)}catch(e){record.pressureError=e.message;record.status='failed';log('vent-error',e.message)}
  if(cts?.owned)try{record.ctsStop=await cts.stop()}catch(e){record.ctsStopError=e.message;record.status='failed';log('cts-stop-error',e.message)}
  for(const io of [pressureIO,ctsIO])if(io)try{await io.close()}catch(e){log('close-error',e.message)}
  if(ownsSensor){B().stopTelemetry();ownsSensor=false}
  if(archiveId&&A()?.current?.id===archiveId)try{await A().event('climate_summary',{status:record.status,cts:record.cts,pressure:record.pressure,fit:record.fit,afe:record.afe,verification:record.verification,postBootVerification:record.postBootVerification,nvmWritten:record.nvmWritten,temperatureFit:record.temperatureFit,error:record.error,ctsStopError:record.ctsStopError,pressureError:record.pressureError});saved=await A().finalise(record.status==='ram-verified'?'incomplete':record.status==='nvm-and-postboot-verified'?'completed':record.status)}catch(e){record.archiveError=e.message}
  record.finishedAt=new Date().toISOString();cts=null;pressure=null;ctsIO=null;pressureIO=null;archiveId=null;busy=false;update();status('Ergebnis: '+record.status+(record.error?' · '+record.error:'')+(record.ctsStopError?' · CTS STOPP UNBESTÄTIGT: '+record.ctsStopError:'')+(record.pressureError?' · DRUCK UNBESTÄTIGT: '+record.pressureError:'')+(record.archiveError?' · Archiv: '+record.archiveError:'')+' · NVM: '+(record.nvmWritten===true?'geschrieben/rückgelesen':record.nvmWritten?'Schreibzustand unklar':'unverändert')+'. Temperatur und Druck unabhängig prüfen.')
 }
}
async function probe(){if(busy)return;if(!ctsPort){status('CTS USB zuerst auswählen');return}busy=true;update();let io;try{io=new (C().Serial)(ctsPort,n('clAddress'),()=>{});await io.open();const command='A'+n('clChannel'),s=C().state(await io.query('S')),a=C().analog(await io.query(command),command),p=await io.query('P');status('CTS Lesetest: '+a.first+' °C · Soll '+a.second+' °C · '+(s.running?'läuft':'gestoppt')+' · Fehlercode '+s.code+' · '+p+' · keine Sollwerte geändert')}catch(e){status('CTS Lesetest: '+e.message)}finally{if(io)try{await io.close()}catch(e){status('CTS Port: '+e.message)}busy=false;update()}}
function download(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));a.download='ELMOS_CTS_'+record.session.uid+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function mount(){
 const d=document.createElement('dialog');d.id='clDialog';d.innerHTML='<h2>Temperatur / kombinierte Automatisierung · Beta 4</h2><p>CTS unabhängig vom Druckregler betreiben. Reiner Druckabgleich und Druckprüfung bleiben separat.</p><section><div class="clGrid"><label>Aufgabe<select id="clTask"><option value="verify">Nachmessung</option><option value="logging">Test / Logging</option><option value="calibrate">Kalibrierung</option></select></label><label>Achsen<select id="clAxis"><option value="temperature">Nur Temperatur (CTS)</option><option value="combined">Druck + Temperatur (CTS + DPI/PACE)</option></select></label><label>Prüfname<input id="clName"></label><label>Prüfling<input id="clDut"></label><label>Prüfer / Kürzel<input id="clOperator"></label><label>Auftrag<input id="clProject"></label></div><label>Bemerkungen<textarea id="clNotes"></textarea></label><p id="clHint"></p><button id="clFolder">Archivordner wählen</button> <button id="clGrant">Archivzugriff freigeben</button></section><section><h3>Temperaturprofil / CTS</h3><div class="clGrid"><label>Min. zulässige Temperatur [°C]<input id="clMin" type="number" value="15"></label><label>Max. zulässige Temperatur [°C]<input id="clMax" type="number" value="35"></label><label>Temperaturreihe [°C]<input id="clTemps" value="20,30,20"></label><label>Stabilitätsfenster [°C]<input id="clTempTol" type="number" step="any" value="0.5"></label><label>Stabilitätsdauer [s]<input id="clHold" type="number" value="60"></label><label>Durchwärmzeit [s]<input id="clSoak" type="number" value="900"></label><label>Temperaturtimeout [s]<input id="clTempTimeout" type="number" value="7200"></label><label>CTS Adresse<input id="clAddress" type="number" value="1" min="1" max="32"></label><label>Temperaturkanal<input id="clChannel" type="number" value="0" min="0" max="9"></label></div><p>19’200 Baud · 8O1 · CTS ASCII, ITC-Grenzwertabfrage Gx erforderlich. Temperaturkanal und Geräteversion am Prüfstand prüfen.</p><button id="clPickCts">CTS USB auswählen</button> <button id="clProbe">CTS Lesetest (ohne Sensor)</button></section><section><h3>Sensor / Druck</h3><label>Sensorbereich 0 bis [bar rel.]<input id="clSpan" type="number" value="6" step="any"></label><label id="clFixedBox">Manuell eingestellter konstanter Druck [bar] (nicht gemessen)<input id="clFixed" type="number" value="0" step="any"></label><div id="clPressure"><div class="clGrid"><label>Druckreihe [% FS]<input id="clPressures" value="0,25,50,75,100,75,50,25,0"></label><label>Regler<select id="clDevice"><option value="dpi">DPI 520</option><option value="pace">PACE 5000 / 6000</option></select></label><label>Baudrate<input id="clBaud" type="number" value="9600"></label><label>Datenbits<select id="clBits"><option>7</option><option selected>8</option></select></label><label>Parität<select id="clParity"><option value="none">Keine</option><option value="even">Gerade</option><option value="odd">Ungerade</option></select></label><label>Stopbits<select id="clStopBits"><option>1</option><option>2</option></select></label><label>Flusskontrolle<select id="clFlow"><option value="none">Keine</option><option value="hardware">RTS/CTS</option></select></label><label>PACE Terminator<select id="clTerm"><option value="lf">LF</option><option value="cr">CR</option><option value="crlf">CRLF</option></select></label><label>Druckstabilität [% FS]<input id="clPressureTol" type="number" step="any" value="0.02"></label><label>Druck stabil [s]<input id="clPressureHold" type="number" value="2"></label><label>Drucktimeout [s]<input id="clPressureTimeout" type="number" value="60"></label></div><button id="clPickPressure">Druckregler USB auswählen</button></div><div id="clFitBox" class="clGrid"><label>Kompensation<select id="clFit"><option value="tk0">TK0 · 3 Punkte</option><option value="full" selected>TK0 + TKE · 4 Punkte</option></select></label><label>DSP-Endwert ±Digits<input id="clLimit" type="number" value="28000"></label><label>Ausgang<select id="clOutput"><option value="keep">Bestehender Ausgang</option><option value="analog">Analogausgang neu skalieren</option></select></label><label>VDD [V]<input id="clVdd" type="number" step="any" value="5"></label><label>S0 [V]<input id="clS0" type="number" step="any" value="0.5"></label><label>S1 [V]<input id="clS1" type="number" step="any" value="4.5"></label><label>Sensor-ID (optional)<input id="clUserId" type="number" min="0" max="65535"></label><label class="clCheck"><input id="clAfe" type="checkbox" checked> AFE automatisch optimieren</label><label class="clCheck"><input id="clNvm" type="checkbox"> Nach bestandener Prüfung NVM programmieren, Neustart und erneute Prüfung.</label></div></section><section><h3>Messung und Auswertung</h3><div class="clGrid"><label>Zyklen<input id="clCycles" type="number" value="1"></label><label>Wiederholungen je Punkt<input id="clRepeats" type="number" value="1"></label><label>Samples pro Gruppe<input id="clSamples" type="number" value="12"></label><label>Zusätzliche Wartezeit [s]<input id="clDwell" type="number" value="0"></label><label>Drucktoleranz [% FS]<input id="clPTol" type="number" step="any" value="0.2"></label><label>Temperaturtoleranz [°C]<input id="clTTol" type="number" step="any" value="1"></label><label>DSP_T Digits / °C<input id="clTempScale" type="number" step="any"></label><label>DSP_T Offset Digits<input id="clTempOffset" type="number" step="any"></label></div><label class="clCheck"><input id="clTempConfirmed" type="checkbox"> Temperaturumrechnung unabhängig bestätigt.</label><label class="clCheck"><input id="clPressureConfirmed" type="checkbox"> Druckskalierung unabhängig bestätigt.</label><label class="clCheck"><input id="clAssess" type="checkbox"> Toleranz bewerten (sonst Rohdatenprüfung).</label><p id="clPreview"></p><p id="clPorts"></p><label class="clCheck"><input id="clSafe" type="checkbox"> Prüflingsgrenzen, CTS-Kanal, unabhängige Temperatur-/Druckbegrenzung, Abschaltung und beaufsichtigter Betrieb geprüft. Bei reiner Temperaturprüfung Druck manuell konstant halten.</label><button id="clStart" class="primary">Automatischen Ablauf starten</button> <button id="clAbort">Abbrechen / stoppen</button><p><strong id="clTempLive">— °C</strong> · <strong id="clPressureLive">— bar</strong></p><p id="clStatus" role="status">Bereit</p></section><section><h3>Messwerte</h3><p id="clFitResult"></p><div class="clScroll"><table><thead><tr><th>Zyklus</th><th>Gruppe</th><th>Soll °C</th><th>CTS °C</th><th>Soll bar</th><th>Ref. bar</th><th>ADC_T</th><th>DSP_T</th><th>Δ bar</th><th>Δ °C</th><th>Status</th></tr></thead><tbody id="clRows"></tbody></table></div><button id="clPdf">Archiv-PDF</button> <button id="clJson">JSON Messdaten</button> <button id="clCsv">Archiv CSV</button> <button id="clDebug">Komplettes Diagnosepaket</button></section><button id="clClose">Schliessen</button>';
 document.body.append(d);const style=document.createElement('style');style.textContent='#clDialog{width:min(1000px,95vw);max-height:90vh;overflow:auto;padding:20px;border-radius:14px;border:1px solid #8196aa;background:Canvas;color:CanvasText}#clDialog::backdrop{background:#0007}#clDialog section{padding:14px;margin:12px 0;border:1px solid #8196aa55;border-radius:9px}#clDialog .clGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}#clDialog label{display:grid;gap:4px}#clDialog .clCheck{display:flex;align-items:flex-start;gap:8px;margin:10px 0}#clDialog .clCheck input{width:auto}#clDialog .clScroll{overflow:auto}#clDialog table{font-size:12px;width:100%}#clDialog th,#clDialog td{padding:5px;text-align:right}#clStatus{white-space:pre-wrap}#clTempLive,#clPressureLive{font-size:20px}';document.head.append(style);
 $('clPickCts').onclick=()=>pick('cts');$('clProbe').onclick=probe;$('clPickPressure').onclick=()=>pick('pressure');$('clStart').onclick=start;$('clAbort').onclick=()=>{cancel=true;status('Abbruch angefordert. Bei Gefahr extern abschalten / entlasten.')};$('clClose').onclick=()=>d.close();d.addEventListener('cancel',e=>{if(busy)e.preventDefault()});$('clDebug').onclick=()=>S().exportFullDebug();$('clJson').onclick=download;$('clPdf').onclick=()=>saved?.type==='calibration'?A().exportCalibrationPdf(saved):saved?.type==='testlog'?A().exportLoggingPdf(saved):A().exportVerificationPdf(saved);$('clCsv').onclick=()=>A().download(saved,'csv');$('clFolder').onclick=()=>A().chooseFolder().catch(e=>status(e.message));$('clGrant').onclick=()=>A().grantFolderAccess().catch(e=>status(e.message));
 $('clTask').onchange=()=>{if(val('clTask')==='calibrate')$('clTemps').value='20,30';preview()};for(const el of d.querySelectorAll('input,select'))el.addEventListener('input',preview);
 function tile(){const host=document.querySelector('#gwPage0 .gw-columns');if(!host)return;let b=$('clTile');if(!b){b=document.createElement('button');b.id='clTile';b.className='gw-choice';b.type='button';b.textContent='Temperatur / kombinierte Automatisierung';b.onclick=()=>{S()?.closeSettings?.();d.showModal();update();preview()};host.append(b)}b.hidden=!window.ELMOS_AUTO_CAL?.isEnabled();if($('clSettings'))$('clSettings').hidden=b.hidden}
 const settings=document.querySelector('#settingsPanel .settings-body');if(settings){const b=document.createElement('button');b.id='clSettings';b.textContent='Temperatur / kombinierte Automatisierung öffnen';b.onclick=()=>{S()?.closeSettings?.();d.showModal();update();preview()};settings.append(b)}
 tile();new MutationObserver(tile).observe(document.body,{childList:true,subtree:true});$('acEnabled')?.addEventListener('change',tile);update();preview()
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();