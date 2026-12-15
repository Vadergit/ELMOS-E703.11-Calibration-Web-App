/* Independent, read-only, automated pressure verification. Beta. */
(function(){
'use strict';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function plan(input,core){
 const {max,cycles,repeats,samples,dwell,repeatDelay,spacing,hold,timeout,pressureTol,tolerance}=input;
 const min=input.min??0;
 if(![min,max,cycles,repeats,samples,dwell,repeatDelay,spacing,hold,timeout,pressureTol,tolerance].every(Number.isFinite)||min!==0||max<=0||!Number.isInteger(cycles)||cycles<1||cycles>30||!Number.isInteger(repeats)||repeats<1||repeats>20||!Number.isInteger(samples)||samples<1||samples>100||dwell<0||dwell>3600||repeatDelay<0||repeatDelay>3600||!Number.isInteger(spacing)||spacing<0||spacing>60000||hold<1||hold>60||timeout<10||timeout>600||pressureTol<=0||pressureTol>1||tolerance<=0||tolerance>10)throw Error('Ungültige Prüfparameter');
 if(!['percent','bar'].includes(input.unit))throw Error('Ungültige Druckeinheit');
 const values=core.points(input.path,'Druckpunkte');
 if(values.some(v=>v<0||v>(input.unit==='percent'?100:max)))throw Error('Druckpunkt ausserhalb des Sensorbereichs');
 const pressure=values.map(v=>input.unit==='percent'?v*max/100:v);
 if(input.temp!==null&&(!Number.isFinite(input.temp)||input.temp< -40||input.temp>125))throw Error('Umgebungstemperatur ungültig');
 const result=core.makePlan({mode:'pressure',cycles,pressure,fixedTemperature:input.temp});
 if(result.steps.length*repeats>3000||result.steps.length*repeats*samples>100000)throw Error('Maximal 3000 Messgruppen bzw. 100’000 Einzelmessungen');
 return result
}
function median(a){const b=a.filter(Number.isFinite).sort((x,y)=>x-y);return !b.length?null:b.length%2?b[(b.length-1)/2]:(b[b.length/2-1]+b[b.length/2])/2}
function evaluate(group,ref,max,confirmed,tolerance){
 const percent=group.sensorPercent,valid=group.samples?.length>0&&group.samples.every(x=>Number.isFinite(x.dspS)&&Number.isFinite(x.statusSync)&&!(x.statusSync&0x0400)&&x.dspS!==32767&&x.dspS!==-32768)&&!(group.errors||[]).some(x=>/0x30|0x32/i.test(x.register||''));
 const sensor=valid&&confirmed&&Number.isFinite(percent)?percent*max/100:null;
 const error=Number.isFinite(sensor)?sensor-ref:null;
 return {sensor,error,errorFs:error===null?null:100*error/max,pass:!valid?false:!confirmed?null:error===null?false:Math.abs(error)<=tolerance,valid}
}
function metrics(rows,max){
 const pairs=[],returns=[],repeatability=[];const cycles=[...new Set(rows.map(r=>r.cycle))];
 for(const cycle of cycles){
 const rs=rows.filter(r=>r.cycle===cycle&&Number.isFinite(r.error));const targets=[...new Set(rs.map(r=>r.target))];
 for(const target of targets){const up=rs.filter(r=>r.target===target&&r.direction==='up'),down=rs.filter(r=>r.target===target&&r.direction==='down');if(up.length&&down.length){const delta=median(down.map(r=>r.error))-median(up.map(r=>r.error));pairs.push({cycle,target,delta,fs:100*delta/max})}}
 const zeros=rs.filter(r=>r.target===0);const zeroSteps=[...new Set(zeros.map(r=>r.step))];if(zeroSteps.length>1){const delta=median(zeros.filter(r=>r.step===zeroSteps.at(-1)).map(r=>r.error))-median(zeros.filter(r=>r.step===zeroSteps[0]).map(r=>r.error));returns.push({cycle,delta,fs:100*delta/max})}
 }
 for(const key of new Set(rows.map(r=>r.target+'|'+r.direction))){const rs=rows.filter(r=>r.target+'|'+r.direction===key&&Number.isFinite(r.error));const byCycle=new Map();for(const r of rs){const a=byCycle.get(r.cycle)||[];a.push(r.error);byCycle.set(r.cycle,a)}const med=[...byCycle.values()].map(median);if(med.length>1){const delta=Math.max(...med)-Math.min(...med);repeatability.push({target:rs[0].target,direction:rs[0].direction,delta,fs:100*delta/max})}}
 return {pairs,returns,repeatability,maxHysteresisFs:pairs.length?Math.max(...pairs.map(x=>Math.abs(x.fs))):null,maxRepeatabilityFs:repeatability.length?Math.max(...repeatability.map(x=>x.fs)):null}
}
function loggingPoint(raw,{index,startedAt,endedAt,reference,profile,spacing=0,aggregation='median'},core){
 if(!Array.isArray(raw?.samples)||!raw.samples.length||!Number.isInteger(index)||index<1)throw Error('Keine gültige Logging-Messgruppe');
 const durationMs=Math.max(0,Date.parse(endedAt)-Date.parse(startedAt));
 return {kind:'telemetry_point',index,manual:false,scheduledAt:startedAt,startedAt,endedAt,durationMs,lagMs:0,skippedIntervals:0,intervalMs:null,sampleSpacingMs:spacing,aggregation,samples:raw.samples,errors:raw.errors||[],aggregated:core.aggregate(raw.samples,aggregation),dspReference:raw.dspReference,sensorSnapshot:{adcS:raw.adcS,adcT:raw.adcT,adcTC:raw.adcTC,dspS:raw.dspS,dspT:raw.dspT,statusSync:raw.statusSync,sensorPercent:raw.sensorPercent,sensorPressure:raw.sensorPressure,pressureUnit:raw.pressureUnit,temperatureConversion:raw.temperatureConversion,AFE:raw.AFE,ramAFE0:raw.ramAFE0,ramAFE1:raw.ramAFE1,nvmCrc:raw.currentNvmCrc},supply:raw.supply,reference,automaticProfile:profile}
}
if(typeof module!=='undefined'&&module.exports){module.exports={plan,evaluate,metrics,median,loggingPoint};return}
const $=id=>document.getElementById(id),A=()=>window.ELMOS_ARCHIVE,B=()=>window.ELMOS_ARCHIVE_BRIDGE,S=()=>window.ELMOS_GUIDED_API,P=()=>window.ELMOS_PRESSURE,C=()=>window.ELMOS_ARCHIVE_CORE;
let launchMode='verify',busy=false,abort=false,record=null,saved=null,driver=null,transport=null,archiveId=null,ownsSensor=false,seq=0;
window.ELMOS_AUTO_TEST=Object.freeze({snapshot:()=>record,isBusy:()=>busy,open:(mode='verify')=>mode==='verify'?A()?.openAutomaticVerification?.('pressure'):openDialog(mode),loggingPoint});
const log=(kind,data)=>{if(!record)return;if(record.trace.length>=20000){record.trace.shift();record.dropped++}record.trace.push({seq:++seq,at:new Date().toISOString(),kind,data})};
function status(s){$('atStatus').textContent=s;log('step',s)}
const fmt=(n,d=4)=>Number.isFinite(n)?n.toFixed(d):'—';
const n=id=>$(id).value.trim()===''?NaN:Number($(id).value);
const val=id=>$(id).value.trim();
function options(){
 const o={task:launchMode,max:n('atMax'),min:0,cycles:n('atCycles'),repeats:n('atRepeats'),samples:n('atSamples'),dwell:n('atDwell'),repeatDelay:n('atRepeatDelay'),spacing:n('atSpacing'),hold:n('atHold'),timeout:n('atTimeout'),pressureTol:n('atPressureTol'),tolerance:n('atTolerance'),path:val('atPath'),unit:val('atUnit'),temp:val('atTemp')===''?null:n('atTemp'),assessed:launchMode==='verify'&&$('atAssess').checked,confirmed:$('atConfirmScale').checked,device:val('atDevice'),baudRate:n('atBaud'),dataBits:n('atBits'),parity:val('atParity'),stopBits:n('atStopBits'),flowControl:val('atFlow'),term:val('atTerm'),label:val('atName'),dut:val('atDut'),dutNumber:val('atDutNumber'),operator:val('atOperator'),project:val('atProject'),location:val('atLocation'),instrumentCertificate:val('atCertificate'),notes:val('atNotes')};
 return {o,p:plan(o,C())}
}
function update(){
 for(const el of $('atDialog').querySelectorAll('input,select,textarea,button'))if(!['atAbort','atDebug'].includes(el.id))el.disabled=busy;
 $('atAbort').disabled=!busy;$('atDebug').disabled=!record;$('atPdf').disabled=busy||!saved;$('atJson').disabled=!record;$('atCsv').disabled=busy||!saved;
}
function preview(){try{const {o,p}=options();$('atPreview').textContent=p.pressure.map(x=>fmt(x,3)).join(' → ')+' bar · '+p.steps.length+' Druckpunkte · '+p.steps.length*o.repeats+' Messgruppen · '+p.steps.length*o.repeats*o.samples+' Einzelmessungen';$('atStart').disabled=busy}catch(e){$('atPreview').textContent=e.message;$('atStart').disabled=true}}
function check(){
 if(abort)throw Error('Abbruch angefordert');
 const now=S()?.autoSession?.();
 if(!record?.session||!now?.chip||now.uid!==record.session.uid||now.session!==record.session.session)throw Error('Sensor/USB-Verbindung geändert');
 if(archiveId&&A()?.current?.id!==archiveId)throw Error('Archivprotokoll unterbrochen')
}
function pressureCheck(o,target,s){if(!s.inLimits||Math.abs(s.bar-target)>o.max*o.pressureTol/100||s.bar>o.max+o.max*o.pressureTol/100||s.bar< -o.max*o.pressureTol/100)throw Error('Druck ausserhalb Stabilitätsfenster: '+s.bar);return s}
async function readPressure(o,target){check();const s=await driver.read();log('pressure',s);$('atLive').textContent=fmt(s.bar,6)+' bar · '+(s.inLimits?'In-Limits':'Regelt');return pressureCheck(o,target,s)}
async function monitoredWait(o,target,seconds){const until=Date.now()+seconds*1000;while(Date.now()<until){check();await readPressure(o,target);await sleep(Math.min(500,Math.max(0,until-Date.now())))}}
function mappingConfirmed(o,ref){
 const physical=ref.physicalRange;
 if(physical){const factor={bar:1,mbar:0.001,kPa:0.01,psi:0.0689475729}[physical.unit];if(!factor||Math.abs(physical.min*factor)>1e-7||Math.abs(physical.max*factor-o.max)>Math.max(1e-7,o.max*1e-6))return false}
 return !!ref.source&&((!!physical&&['ram','profile'].includes(ref.source)&&!ref.assumedStandard)||o.confirmed)
}
function appendRow(row){
 const tr=document.createElement('tr');for(const v of [row.cycle,row.step+1,row.direction==='up'?'↑':row.direction==='down'?'↓':'—',row.repeat,fmt(row.target),fmt(row.reference,6),fmt(row.sensor,6),fmt(row.errorFs,4),fmt(row.temp,1),row.pass===true?'OK':row.pass===false?'FEHLER':'—']){const td=document.createElement('td');td.textContent=String(v);tr.append(td)}$('atRows').append(tr);
 if(record.rows.length%10===0)renderMetrics()
}
function renderMetrics(){const m=metrics(record.rows,record.settings.max);$('atMetrics').textContent='Hysterese max. '+fmt(m.maxHysteresisFs,4)+' % FS · Wiederholbarkeit max. '+fmt(m.maxRepeatabilityFs,4)+' % FS · Nullpunktrückkehr: '+(m.returns.length?m.returns.map(x=>'Z'+x.cycle+' '+fmt(x.fs,4)+' % FS').join(' · '):'—')
}
async function start(){
 if(busy||window.ELMOS_BETA.otherBusy('test')||!window.ELMOS_BETA.on(launchMode==='logging'?'pressureLog':'pressureVerify'))return;
 let o,p,session;
 try{
 ({o,p}=options());if(!window.ELMOS_BETA.device(o.device))throw Error('Druckregler nicht aktiviert');session=S()?.autoSession?.();if(!session?.chip||!session.uid||session.demo||S().state().connectionBusy||A()?.active||window.ELMOS_TEST_LOGGER?.isBusy())throw Error('Freien realen Sensor verbinden und laufende Aufzeichnungen abschliessen');
 if(!window.ELMOS_AUTO_CAL?.isEnabled())throw Error('Automatisierung in den App-Einstellungen aktivieren');
 if(!$('atSafe').checked)throw Error('Prüfplatz und Druckgrenzen bestätigen');
 if(!navigator.serial||!window.isSecureContext)throw Error('Web Serial benötigt Chrome/Edge über HTTPS oder localhost');
 }catch(e){status(e.message);return}
 record={schema:'elmos-automatic-pressure-test-v1',settings:o,plan:p,session,startedAt:new Date().toISOString(),trace:[],dropped:0,rows:[],status:'running',configurationWrites:false,nvmWrites:false,measurementTriggerMayWriteCommand:true};saved=null;seq=0;archiveId=null;abort=false;busy=true;ownsSensor=false;$('atRows').replaceChildren();$('atMetrics').textContent='';update();
 try{
  // Native picker must run in the original user gesture.
  const port=await navigator.serial.requestPort();window.ELMOS_AUTO_CAL.reservePressurePort(port);check();
  // Persist the normal verification record before allowing pressure commands.
  const config={automatic:true,pressureUnit:'bar',calibrationMin:0,calibrationMax:o.max,pressureSpan:o.max,toleranceEnabled:o.assessed,pressureTolerancePercent:o.assessed?o.tolerance:null,toleranceBasis:'percent_full_scale',sensorType:'gauge',referenceKind:'gauge',ambientTemperature:o.temp,pressureEntryMode:o.unit,inputPressurePath:o.path,cycles:o.cycles,samples:o.samples,repeats:o.repeats,stabilizationSeconds:o.hold,dwellSeconds:o.dwell,repeatDelaySeconds:o.repeatDelay,sampleSpacingMs:o.spacing,pressureToleranceForStabilityPercent:o.pressureTol};
  const metadata={label:o.label||'Automatische Druckprüfung',dut:o.dut||null,dutNumber:o.dutNumber||null,operator:o.operator||null,project:o.project||null,location:o.location||null,instrumentCertificate:o.instrumentCertificate||null,notes:[o.notes,o.dut?'Prüfling: '+o.dut:'','Automatische Druckprüfung · '+o.repeats+' Messgruppen je Druckpunkt'].filter(Boolean).join('\n')};
  const archive=o.task==='logging'?await A().beginAutomaticLogging(p,config,metadata):await A().beginAutomaticVerification(p,config,metadata);archiveId=archive.id;record.archiveId=archiveId;
  check();const ref=B().measurementReference();record.reference=ref;const confirmed=mappingConfirmed(o,ref);record.mappingConfirmed=confirmed;
  if(o.assessed&&!confirmed)throw Error('Druckskalierung nicht bestätigt oder widersprüchlich; ohne Toleranzbewertung messen oder gültige Skalierung bestätigen');
  await B().startTelemetry();ownsSensor=true;check();
  transport=new (P().Transport)(port,{baudRate:o.baudRate,dataBits:o.dataBits,parity:o.parity,stopBits:o.stopBits,flowControl:o.flowControl},log);await transport.open();driver=o.device==='pace'?new (P().Pace)(transport,o.term==='cr'?'\r':o.term==='crlf'?'\r\n':'\n'):new (P().Dpi)(transport);
  status('Druckregler identifizieren');record.controller=await driver.init(o.max);await A().event('automatic_pressure_controller',record.controller);
  check();record.initialVent=await driver.vent(o.timeout*1000,o.max*o.pressureTol/100);if(Math.abs(record.initialVent.bar)>o.max*o.pressureTol/100)throw Error('Druckfreiheit vor Prüfung nicht bestätigt');
  for(const step of p.steps){
   check();const target=step.pressure;status('Zyklus '+step.cycle+'/'+o.cycles+' · Punkt '+(step.index+1)+'/'+p.steps.length+' · '+fmt(target)+' bar');
   await driver.setPressure(target);
   const st=await P().stable(driver,target,{tolerance:o.max*o.pressureTol/100,holdMs:o.hold*1000,timeoutMs:o.timeout*1000,maximum:o.max,abort:()=>{check();return false},onRead:s=>{log('pressure',s);$('atLive').textContent=fmt(s.bar,6)+' bar · '+(s.inLimits?'In-Limits':'Regelt')}});
   await monitoredWait(o,target,o.dwell);
   const groups=[];
   for(let repeat=1;repeat<=o.repeats;repeat++){
    check();const before=await readPressure(o,target);const startedAt=new Date().toISOString();
    const sample=await B().measure(o.samples,{testLogger:true,automaticPressure:true,expectedSession:session,reference:ref,cancelled:()=>abort,sampleSpacingMs:o.spacing});
    check();const after=await readPressure(o,target);
    if(Math.abs(after.bar-before.bar)>o.max*o.pressureTol/100)throw Error('Druck während Einzelmessungen verändert');
    const actual=(before.bar+after.bar)/2,ev=evaluate(sample,actual,o.max,confirmed,o.max*o.tolerance/100);
    const row={step:step.index,cycle:step.cycle,direction:step.pressureDirection,repeat,target,reference:actual,sensor:ev.sensor,error:ev.error,errorFs:ev.errorFs,pass:ev.valid?(o.assessed?ev.pass:null):false,valid:ev.valid,temp:o.temp,stabilizationMs:st.stabilizationMs,at:new Date().toISOString(),sample};
    groups.push(row);record.rows.push(row);appendRow(row);
    if(o.task==='logging'){await A().appendTelemetry(loggingPoint(sample,{index:record.rows.length,startedAt,endedAt:row.at,reference:{pressure:actual,temperature:o.temp,source:record.controller.id},profile:{cycle:step.cycle,step:step.index,repeat,direction:step.pressureDirection,targetBar:target,referenceBar:actual},spacing:o.spacing},window.ELMOS_TEST_LOGGER_CORE));}else if(!await A().event('automatic_pressure_repeat',{...row,before,after}))throw Error('Messgruppe nicht im Archiv bestätigt');
    if(repeat<o.repeats)await monitoredWait(o,target,o.repeatDelay);
   }
   const reference=median(groups.map(g=>g.reference)),error=median(groups.map(g=>g.error)),sensor=Number.isFinite(error)?reference+error:null;
   const sample={...groups.at(-1).sample,individualGroups:groups.map(g=>({repeat:g.repeat,reference:g.reference,error:g.error,pass:g.pass,samples:g.sample.samples})),sensorPressure:sensor,pressureUnit:confirmed?'bar':null,pressureConfidence:confirmed?'confirmed':'unverified',sensorValueMapping:{sourceUnit:'%',pressureUnit:'bar',calibrationMin:0,calibrationMax:o.max,confirmed},sensorPercent:median(groups.map(g=>g.sample.sensorPercent)),sensorTempC:null,temperatureConfidence:'unverified',temperatureConversion:'Umgebungstemperatur manuell dokumentiert; ADC_T/DSP_T Rohwerte je Sample'};
   const pass=groups.some(g=>g.pass===false)?false:o.assessed&&groups.every(g=>g.pass===true)?true:null;
   if(o.task!=='logging'&&!await A().event('measurement',{stepIndex:step.index,attempt:1,toleranceApplied:o.assessed,referencePressure:reference,referencePressureInput:target,referenceTemperature:o.temp,referenceSource:record.controller.id,setpoint:step,pressureSensorType:'gauge',pressureReferenceKind:'gauge',pressureUnit:'bar',pressureTolerance:o.assessed?o.max*o.tolerance/100:null,pressureTolerancePercent:o.assessed?o.tolerance:null,pressureFullScaleSpan:o.max,pressureError:error,temperatureError:null,pressureVerdict:pass,temperatureVerdict:null,pass,sample,automatic:true,stabilizationMs:st.stabilizationMs,repeatCount:groups.length}))throw Error('Prüfpunkt nicht im Archiv bestätigt');
  }
  record.status=record.rows.some(r=>r.pass===false)?'failed':'completed';
 }catch(e){record.status=abort?'aborted':'failed';record.error=e.message;log('error',{message:e.message,stack:e.stack,rawSamples:e.rawSamples,partialReadErrors:e.partialReadErrors});if(archiveId&&A()?.current?.id===archiveId)try{await A().event('error',{stage:'automatic_pressure_test',message:e.message,rawSamples:e.rawSamples||null})}catch(_){}}
 finally{
  if(driver?.verified){try{status('Druck entlasten');record.finalVent=await driver.vent(o.timeout*1000,o.max*o.pressureTol/100);if(Math.abs(record.finalVent.bar)>o.max*o.pressureTol/100)throw Error('Restdruck nicht innerhalb Toleranz')}catch(e){record.ventError=e.message;record.status='failed';log('vent-error',e.message)}}
  if(transport){try{await transport.close()}catch(e){record.closeError=e.message;log('close-error',e.message)}}
  if(ownsSensor){B().stopTelemetry();ownsSensor=false}
  record.finishedAt=new Date().toISOString();record.metrics=metrics(record.rows,o.max);renderMetrics();
  if(archiveId&&A()?.current?.id===archiveId){try{await A().event('automatic_pressure_summary',{status:record.status,metrics:record.metrics,controller:record.controller,finalVent:record.finalVent,ventError:record.ventError,error:record.error});saved=await A().finalise(record.status);if(!saved&&record.rows.length)throw Error('Archivabschluss nicht bestätigt')}catch(e){record.archiveError=e.message;log('archive-error',e.message)}}
  driver=null;transport=null;busy=false;archiveId=null;update();preview();status('Prüfung: '+record.status+(record.error?' · '+record.error:'')+(record.ventError?' · DRUCKZUSTAND UNKLAR: '+record.ventError:'')+(record.archiveError?' · Archiv: '+record.archiveError:'')+' · Kein NVM-Schreiben. Druckfreiheit unabhängig prüfen.')
 }
}
function download(){if(!record)return;const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='ELMOS_Automatische_Druckpruefung_'+(record.session.uid||'')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function openDialog(mode='verify'){if(!window.ELMOS_AUTO_CAL?.isEnabled()||busy||!window.ELMOS_BETA.on(mode==='logging'?'pressureLog':'pressureVerify'))return;launchMode=mode==='logging'?'logging':'verify';$('atTitle').textContent=launchMode==='logging'?'Automatisches Test / Logging · Druck':'Automatische Nachmessung · Druck';$('atAssess').closest('label').hidden=launchMode==='logging';$('atStart').textContent=launchMode==='logging'?'USB auswählen und Aufzeichnung starten':'USB auswählen und Nachmessung starten';S()?.closeSettings?.();$('atDialog').showModal();update();preview()}
function mount(){
 const d=document.createElement('dialog');d.id='atDialog';d.innerHTML='<div class="task-dialog-header"><h2 id="atTitle">Automatische Nachmessung · Druck</h2><button type="button" class="guided-home-top task-dialog-home" data-task-home-close="atClose" title="Zur Aufgabenauswahl">↩ Aufgabenauswahl</button></div><p>Bestehenden Sensor prüfen, ohne AFE, DSP oder NVM umzuprogrammieren. Temperatur nicht geregelt.</p><section><h3>Prüfprotokoll</h3><div class="at-grid"><label>Prüfname<input id="atName" maxlength="120" placeholder="Endprüfung / Hysterese"></label><label>Sensor / Prüfling<input id="atDut" maxlength="160"></label><label>DUT-Nr. (optional)<input id="atDutNumber" maxlength="100" placeholder="z. B. DUT-0042"></label><label>Prüfer / Kürzel<input id="atOperator" maxlength="120"></label><label>Auftrag / Projekt<input id="atProject" maxlength="150"></label><label>Prüfort<input id="atLocation" maxlength="160"></label><label>Prüfmittel / Zertifikat<input id="atCertificate" maxlength="200"></label><label>Aktuelle Umgebungstemperatur [°C] (optional)<input id="atTemp" type="number" step="any"></label></div><label>Notizen<textarea id="atNotes" rows="2" maxlength="4000"></textarea></label><button type="button" id="atFolder">Archivordner wählen</button> <button type="button" id="atGrant">Archivzugriff freigeben</button></section><section><h3>Druckprofil und Wiederholungen</h3><div class="at-grid"><label>Sensor-Nenndruck 0 bis [bar rel.]<input id="atMax" type="number" value="6" step="any" min="0"></label><label>Eingabe der Druckpunkte<select id="atUnit"><option value="percent">% FS</option><option value="bar">bar</option></select></label><label>Zyklen<input id="atCycles" type="number" min="1" max="30" value="1"></label><label>Messgruppen pro Druckpunkt<input id="atRepeats" type="number" min="1" max="20" value="1"></label><label>Samples pro Messgruppe<input id="atSamples" type="number" min="1" max="100" value="12"></label><label>Sample-Abstand [ms]<input id="atSpacing" type="number" value="40"></label><label>Stabilitätsdauer [s]<input id="atHold" type="number" value="2"></label><label>Wartezeit nach Stabilität [s]<input id="atDwell" type="number" step="any" value="0"></label><label>Wartezeit zwischen Messgruppen [s]<input id="atRepeatDelay" type="number" step="any" value="0"></label><label>Max. Zeit pro Druckanfahrt [s]<input id="atTimeout" type="number" value="60"></label><label>Druckstabilität [% FS]<input id="atPressureTol" type="number" step="any" value="0.02"></label><label>Prüftoleranz [% FS]<input id="atTolerance" type="number" step="any" value="0.2"></label></div><label>Individuelle Druckreihe (kommagetrennt)<input id="atPath" value="0, 25, 50, 75, 100, 75, 50, 25, 0"></label><button type="button" id="atDefault">5-Punkt hin und zurück</button><p id="atPreview"></p><label class="at-check"><input type="checkbox" id="atAssess" checked> Toleranz bewerten</label><label class="at-check"><input type="checkbox" id="atConfirmScale"> DSP-Druckskalierung unabhängig bestätigt (falls nicht automatisch aus gültigem Profil ableitbar).</label></section><section><h3>Druckregler</h3><div class="at-grid"><label>Gerät<select id="atDevice"><option value="dpi">DPI 520</option><option value="pace">PACE 5000 / 6000</option></select></label><label>Baudrate<select id="atBaud"><option>1200</option><option>2400</option><option>4800</option><option selected>9600</option><option>19200</option><option>38400</option><option>115200</option></select></label><label>Datenbits<select id="atBits"><option>7</option><option selected>8</option></select></label><label>Parität<select id="atParity"><option value="none">Keine</option><option value="even">Gerade</option><option value="odd">Ungerade</option></select></label><label>Stopbits<select id="atStopBits"><option>1</option><option>2</option></select></label><label>Flusskontrolle<select id="atFlow"><option value="none">Keine</option><option value="hardware">RTS/CTS</option></select></label><label>PACE Terminator<select id="atTerm"><option value="lf">LF</option><option value="cr">CR</option><option value="crlf">CR/LF</option></select></label></div><label class="at-check"><input type="checkbox" id="atSafe"> Sensorbereich, geeignete mechanische Druckbegrenzung, unabhängige Entlastung und USB-Port geprüft; beaufsichtigter Test.</label><button type="button" class="primary" id="atStart">USB auswählen und Prüfung starten</button> <button type="button" id="atAbort" disabled>Abbrechen / entlasten</button><p id="atLive">— bar</p><p id="atStatus" role="status" aria-live="polite">Bereit.</p></section><section><h3>Messresultate</h3><p id="atMetrics"></p><div class="at-scroll"><table><thead><tr><th>Zyklus</th><th>Punkt</th><th>Richtung</th><th>Messung</th><th>Soll bar</th><th>Ref. bar</th><th>Sensor bar</th><th>Δ % FS</th><th>Umgebung °C</th><th>Status</th></tr></thead><tbody id="atRows"></tbody></table></div><button type="button" id="atPdf" disabled>Archiv-Prüfprotokoll / PDF</button> <button type="button" id="atJson" disabled>Messdaten JSON</button> <button type="button" id="atCsv" disabled>Archiv CSV</button> <button type="button" id="atDebug" disabled>Komplettes Diagnosepaket</button></section><button type="button" id="atClose">Schliessen</button>';
 document.body.append(d);const style=document.createElement('style');style.textContent='#atDialog{width:min(1050px,95vw);max-height:90vh;overflow:auto;padding:22px;border:1px solid #8196aa;border-radius:14px;background:Canvas;color:CanvasText}#atDialog::backdrop{background:#0007}#atDialog section{border:1px solid #8196aa55;border-radius:9px;padding:14px;margin:12px 0}#atDialog .at-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}#atDialog label{display:grid;gap:4px}#atDialog .at-check{display:flex;align-items:flex-start;gap:8px;margin:12px 0}#atDialog .at-check input{width:auto}#atDialog .at-scroll{overflow:auto}#atDialog table{width:100%;font-variant-numeric:tabular-nums;font-size:12px}#atDialog th,#atDialog td{padding:6px;text-align:right}#atLive{font-size:24px;font-weight:700}#atStatus{white-space:pre-wrap}';document.head.append(style);
 $('atFolder').onclick=()=>A().chooseFolder().then(()=>status('Archivordner bereit')).catch(e=>status(e.message));$('atGrant').onclick=()=>A().grantFolderAccess().then(()=>status('Archivzugriff bereit')).catch(e=>status(e.message));$('atStart').onclick=start;$('atAbort').onclick=()=>{abort=true;status('Abbruch angefordert. Bei Gefahr extern entlasten.')};$('atClose').onclick=()=>d.close();d.addEventListener('cancel',e=>{if(busy)e.preventDefault()});$('atDebug').onclick=()=>S().exportFullDebug();$('atJson').onclick=download;$('atPdf').onclick=()=>saved?.type==='testlog'?A().exportLoggingPdf(saved):A().exportVerificationPdf(saved);$('atCsv').onclick=()=>A().download(saved,'csv');
 window.ELMOS_BETA.filterDevices($('atDevice'));$('atDefault').onclick=()=>{$('atUnit').value='percent';$('atPath').value='0, 25, 50, 75, 100, 75, 50, 25, 0';preview()};
 for(const el of d.querySelectorAll('input,select,textarea'))el.addEventListener('input',()=>{if(!busy)preview()});
 function buttons(){
 const enabled=window.ELMOS_AUTO_CAL?.isEnabled()===true;
 const targets=[];
 for(const [id,host,cls,label] of targets){if(!host)continue;let b=$(id);if(!b){b=document.createElement('button');b.id=id;b.type='button';b.className=cls;b.textContent=label;b.onclick=()=>openDialog();host.append(b)}b.hidden=!enabled}
 }
 buttons();new MutationObserver(buttons).observe(document.body,{childList:true,subtree:true});$('acEnabled')?.addEventListener('change',buttons);
 window.addEventListener('elmos-archive-interrupted',()=>{if(busy)abort=true});update();preview()
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();