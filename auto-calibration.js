/* Auto calibration Beta 5. Supervised bench, opt-in protected NVM write. */
(function(){
'use strict';
function buildPlan(p){
 const {max,min=0,low=0,high=100,temp}=p;
 if(![min,max,low,high,temp].every(Number.isFinite)||min<0||max<=min||low<0||high>100||low>=high||temp< -40||temp>125)throw Error('Ungültiges Sensorprofil');
 return [['Sensoridentität und NVM-Sicherung prüfen',null],['Druck entlasten, Nullpunkt messen',0],['Brückenhub ermitteln',max],['AFE optimieren und rücklesen',null],['Messpunkt 1 aufnehmen',min+(max-min)*low/100],['Messpunkt 2 aufnehmen',min+(max-min)*high/100],['DSP berechnen und im RAM prüfen',null],['Unabhängige Kontrolle bei 50 %',(min+max)/2],['Endwert prüfen',max],['NVM-Freigabe bestätigen',null],['Neustart, Abschlussprüfung, Druck entlasten',0]];
}
function verificationPath(mode){switch(String(mode)){case '3':return [0,50,100];case '5':return [0,25,50,75,100];case '5h':return [0,50,100,50,0];case '9h':return [0,25,50,75,100,75,50,25,0];default:throw Error('Unbekannte Prüfkurve')}}
function nextId(id,success){return success&&Number.isInteger(id)&&id>=0&&id<65535?id+1:null}
function pressureAtPercent(min,max,percent){return min+(max-min)*percent/100}
if(typeof module!=='undefined'&&module.exports){module.exports={buildPlan,verificationPath,nextId,pressureAtPercent,measurementModel,verificationTemperatures};return}
let enabled=true,busy=false,aborted=false,record=null,transport=null,driver=null,seq=0,selectedPort=null,selectedProfile=null,connecting=false,controllerInfo=null,sensorConnecting=false;
window.ELMOS_AUTO_RUN=Object.freeze({snapshot:()=>record,isBusy:()=>busy||connecting||sensorConnecting||semiHeld||semiSwapBusy,canNextSemi:()=>semiMode&&!semiHandover&&!semiHeld&&!busy&&!semiSwap&&record?.mode==='semi-guided'&&record.status==='nvm-and-postboot-verified'&&api()?.autoSession?.()?.uid===record.session.uid&&api()?.autoSession?.()?.session===record.session.session&&semiSafe(),nextSemi:()=>prepareSemiSwap()});
const $=id=>document.getElementById(id),api=()=>window.ELMOS_GUIDED_API,P=()=>window.ELMOS_PRESSURE;
function log(kind,data){if(!record)return;const e={seq:++seq,at:new Date().toISOString(),kind,data};if(record.trace.length>=20000){record.trace.shift();record.dropped++}record.trace.push(e)}
function status(s){$('acStatus').textContent=s;log('step',s);if($('acProgress')){$('acProgress').textContent=s;phaseDetail=s;drawProcess()}}
function check(){if(aborted)throw Error('Abbruch angefordert');if(record?.session){const now=api()?.autoSession?.();if(!now?.chip||now.uid!==record.session.uid||now.session!==record.session.session)throw Error('Sensorverbindung geändert')}}
function number(id){const v=$(id).value.trim();return v===''?NaN:Number(v)}
function measurementModel(mode,pCount=2,tCount=2){
 if(mode==='pressure')return {mode,pressureCount:Number(pCount),temperatureCount:1,fit:'full',total:Number(pCount)};
 if(mode==='tk0')return {mode,pressureCount:2,temperatureCount:2,fit:'tk0',total:3};
 if(mode==='tke')return {mode,pressureCount:2,temperatureCount:2,fit:'full',total:4};
 if(mode==='temperature')return {mode,pressureCount:2,temperatureCount:3,fit:'full',total:6};
 if(mode==='custom')return {mode,pressureCount:Number(pCount),temperatureCount:Number(tCount),fit:'full',total:Number(pCount)*Number(tCount)};
 throw Error('Unbekanntes Abgleichverfahren');
}
function currentMeasurement(){
 const m=measurementModel($('acMeasureMode')?.value||'pressure',$('acMeasurePressureCount')?.value||2,$('acMeasureTempCount')?.value||2);
 if(!Number.isInteger(m.pressureCount)||m.pressureCount<2||m.pressureCount>5||![1,2,3].includes(m.temperatureCount)||m.total>10)throw Error('Messmatrix: maximal 10 Punkte');
 return m;
}
function thermalSelection(){return ($('acMeasureMode')?.value||'pressure')!=='pressure'}
function selectedTemperatures(m){
 const ts=[$('acTemp').value,$('acTemp2').value,$('acTemp3').value].slice(0,m.temperatureCount).map(v=>v.trim()===''?NaN:Number(v));
 if(ts.some((t,j)=>!Number.isFinite(t)||t< -40||t>125||j>0&&t-ts[j-1]<10))throw Error('Temperaturen −40 bis 125 °C, aufsteigend mit mindestens 10 °C Abstand');
 return ts;
}
function verificationTemperatures(calTemps,text){
 if(!String(text).trim())return [...calTemps].reverse();
 const temps=String(text).split(',').map(v=>v.trim()===''?NaN:Number(v));
 if(temps.length>10||temps.some(t=>!Number.isFinite(t)||t< -40||t>125||Math.abs(t*10-Math.round(t*10))>1e-7)||new Set(temps).size!==temps.length)throw Error('Prüftemperaturen: 1–10 unterschiedliche Werte, −40 bis 125 °C, 0.1 °C Auflösung, durch Komma getrennt');
 return temps;
}
// The existing SSC fit is symmetric about DSP zero; percentages refer to
// the full signed digital scale, not to the measured sensor's % FS.
function digitalDspLimit(low){
 if(!Number.isFinite(low)||low<=0||low>=50)throw Error('Digitaler Ausgang: Untergrenze zwischen 0 und 50 % eingeben.');
 const limit=Math.round(32768*(1-low/50));
 if(limit<1000||limit>30000)throw Error('Digitaler Ausgang: DSP-Zielbereich muss ±1’000 bis ±30’000 Digits betragen (ca. 4.224–48.474 % Untergrenze).');
 return limit;
}
function syncDigitalOutput(){
 const input=$('acDigitalLow');if(!input)return;
 const digital=$('acOutput').value==='i2c';
 input.closest('label').hidden=!digital;
 $('acLimit').readOnly=digital;
 if(digital)try{const low=input.value.trim()===''?NaN:Number(input.value),limit=digitalDspLimit(low);$('acLimit').value=String(limit);$('acDigitalHint').textContent=low+'–'+Number((100-low).toFixed(6))+' % · DSP ±'+limit.toLocaleString('de-CH')+' Digits';input.setCustomValidity('')}catch(e){input.setCustomValidity(e.message);$('acDigitalHint').textContent=e.message}
 else input.setCustomValidity('');
}
function settings(){
 syncDigitalOutput();if($('acOutput').value==='i2c')digitalDspLimit($('acDigitalLow').value.trim()===''?NaN:Number($('acDigitalLow').value));
 const p={min:number('acMin'),max:number('acMax'),temp:number('acTemp'),limit:number('acLimit'),samples:number('acSamples'),curve:$('acCount').value,tolPct:number('acTol'),pressureTolPct:number('acPressureTol'),hold:number('acHold'),stabilityMode:$('acStabilityMode')?.value||'device',timeout:number('acTimeout'),device:$('acDevice').value,addressed:addressedMode(),baudRate:number('acBaud'),dataBits:number('acBits'),parity:$('acParity').value,stopBits:number('acStop'),flowControl:$('acFlow').value,term:$('acTerm').value,output:$('acOutput').value,vdd:number('acVdd'),s0:number('acS0'),s1:number('acS1'),userId:$('acUserId').value.trim()===''?null:number('acUserId'),autoId:$('acAutoId').checked,programNvm:$('acNvm').checked,postBootMode:$('acPostBootMode')?.value||'zero',fastAfe:!!$('acFastAfe')?.checked,fastDirection:!!$('acFastDirection')?.checked,clipMode:$('acClipMode').value,clipLow:number('acClipLow'),clipHigh:number('acClipHigh')};
 if(!p.addressed||p.stabilityMode!=='device')p.stabilityMode='hold';else p.hold=0;
 p.pressureCount=currentMeasurement().pressureCount;if(p.pressureCount>2&&p.programNvm)throw Error('Erweiterter Druckabgleich: für die ersten Tests NVM deaktivieren (RAM)');
 p.path=verificationPath(p.curve);p.count=new Set(p.path).size;p.span=p.max-p.min;
 p.svdd=semiMode?$('acCompactSvdd')?.value||'keep':'keep';p.filter=semiMode?$('acCompactFilter')?.value||'keep':'keep';
 if(!['keep','0','1','2'].includes(p.svdd)||p.filter!=='keep'&&(!/^\d+$/.test(p.filter)||!ELMOS_SETTINGS.filterProfiles[Number(p.filter)]))throw Error('Ungültiges SVDD-/Filterprofil');
 if(!window.ELMOS_BETA.device(p.device))throw Error('Druckregler in Beta-Einstellungen nicht aktiviert');buildPlan(p);if(p.min!==0)throw Error('Autoabgleich unterstützt derzeit 0 bar als unteren Druckwert');if(p.addressed&&([...p.path,...Array.from({length:p.pressureCount},(_,j)=>100*j/(p.pressureCount-1))].some(x=>Math.abs(p.max*x*10-Math.round(p.max*x*10))>1e-6)||p.span*p.pressureTolPct/100<0.001-1e-12))throw Error('DPI 520: 0.001 bar Sollwertauflösung; Druckfenster mindestens 0.001 bar');if(![p.limit,p.samples,p.count,p.tolPct,p.pressureTolPct,p.hold,p.timeout].every(Number.isFinite)||!Number.isInteger(p.limit)||p.limit<1000||p.limit>30000||!Number.isInteger(p.samples)||p.samples<3||p.samples>100||![3,5].includes(p.count)||p.tolPct<=0||p.tolPct>5||p.pressureTolPct<=0||p.pressureTolPct>p.tolPct/2||p.hold<(p.stabilityMode==='device'?0:1)||p.hold>30||p.timeout<10||p.timeout>180)throw Error('Ungültige Toleranz, DSP-Grenze oder Zeitparameter');
 if(p.userId!==null&&(!Number.isInteger(p.userId)||p.userId<0||p.userId>65535))throw Error('Sensor-ID: 0 bis 65535');if(p.output==='analog'&&(![p.vdd,p.s0,p.s1].every(Number.isFinite)||p.vdd<2.7||p.vdd>5.5||p.s0<0||p.s1<=p.s0||p.s1>p.vdd))throw Error('Ungültige Ausgangsspannungen');if(p.output==='analog'&&p.clipMode==='on'&&(![p.clipLow,p.clipHigh].every(Number.isFinite)||p.clipLow<0||p.clipHigh>p.vdd||p.clipLow>=p.clipHigh||p.clipLow>p.s0||p.clipHigh<p.s1))throw Error('Clipping muss den Messbereich S0/S1 einschliessen und innerhalb VDD liegen');p.tol=p.span*p.tolPct/100;p.pressureTol=p.span*p.pressureTolPct/100;return p
}
function controllerReady(info,tol){return !!(info&&typeof info.state==='string'&&info.state.includes('C0I')&&Number.isFinite(info.bar)&&Number.isFinite(tol)&&tol>0&&Math.abs(info.bar)<=Math.min(tol,0.005))}
function preparationTolerance(){return (number('acMax')-number('acMin'))*number('acPressureTol')/100}
function missingApi(a,nvm=false){return ['isSensorPort','autoDraftInfo','autoArchiveDraft','autoBeginRun','autoEndRun','autoCommunicationDebug','autoBackup','autoCheckOutput','autoFreshSample','autoSetGain','autoSetPlan','autoCapture','autoFitRam','autoVerify',...(nvm?['autoStageOutput','autoProgramNvm','autoPostBoot']:[])].filter(k=>typeof a?.[k]!=='function')}

const phases=[['prepare','Verbindung & Sicherung'],['afe','AFE optimieren'],['capture','Kalibrierpunkte'],['fit','DSP / RAM'],['verify','Nachmessung'],['nvm','NVM / Neustart'],['finish','Druckabbau & Abschluss']];
let phase='',phaseDetail='',phaseStates={},runStarted=0,pressureTrace=[],adcTrace=[],trials=[],targetPressure=null,lastActual=null,lastStable=null,issue=null;
function diagnosis(message){
 const s=String(message);
 if(/Gesicherte Messpunkte|Entwurf/.test(s))return ['Gespeicherter Messpunktentwurf','Bei einem neuen Abgleich den Entwurf in der Startmaske ausdrücklich zur Sicherung bestätigen. Keine alten Messpunkte automatisch übernehmen.'];
 if(/Geführte Startseite|Geführte Ansicht|Autoabgleich:/.test(s))return ['Geführte Ansicht nicht startbereit','Vorhandene Messungen bleiben erhalten. Aktiven Sensorvorgang abschliessen oder bei freiem Sensor erneut starten. Kein Druckzyklus gestartet, sofern der Fehler bei der Startvorbereitung auftrat.'];
 if(/API-Funktionen fehlen/.test(s))return ['Softwareintegration unvollständig','Die Sensor-Schnittstelle dieser Version enthält die aufgeführten Funktionen noch nicht. Kein Druckzyklus gestartet. Diagnose-JSON exportieren.'];
 if(/Restdruck|Druckzustand|Entlast|Druckfreiheit|Schreibzustand unklar/i.test(s))return ['Druckzustand prüfen','Anlage unabhängig sicher entlasten und Regler-Aus prüfen. Bei unklarem NVM-Schreibzustand nicht erneut programmieren.'];
 if(/antwortet nicht auf PLC|ESP32 meldet Fehler|SSP3 antwortet nicht|CRC8-Prüfung fehlgeschlagen|Sensoridentität|AFE-Rücklesefehler/i.test(s))return ['SSC / Programmer-Kommunikation','Sensor-UID, Versorgung, One-Wire-Leitung und Programmer kontrollieren. Der Fehler ist ein Kommunikations- bzw. Rücklesefehler, kein Nachweis für ungeeigneten Signalhub. Diagnose mit beiden Kommunikationslogs exportieren. Keine NVM-Programmierung bei unklarem Zustand.'];
 if(/ADC|AFE|Offset|Brücke|Polarität|Hub|gesättigt/i.test(s))return ['AFE / Brückensignal prüfen','Rohsignal, Brückenversorgung, Polarität und Offset kontrollieren. Bei Sättigung oder zu geringem Hub nicht einfach Grenzwerte erhöhen.'];
 if(/Sensorverbindung|Sensoradapter|UID|Programmer|Chipantwort/i.test(s))return ['Sensorverbindung prüfen','Programmer statt DPI-Port auswählen. Sensorversorgung, Verkabelung und 1-Wire/I²C prüfen. Bei druckloser Anlage erneut verbinden.'];
 if(/Parity|Framing|Timeout|RS232|Prüfsumme|DPI|Druckregler|Port/i.test(s))return ['Druckregler / Kommunikation','Richtigen COM-Port, Addressed Mode, 9600 Baud, 8O1 und bar rel. prüfen. Bei druckloser Anlage Status erneut prüfen.'];
 if(/instabil|stabil|Toleranz|Referenz/i.test(s))return ['Messung ausserhalb der Vorgaben','Druckverlauf, Leckage, Einschwingzeit und Sensorrauschen prüfen. Toleranzen nur nach fachlicher Beurteilung ändern.'];
 if(/Prüfplatz bestätigen/i.test(s))return ['Prüfplatz bestätigen','Sensorbereich, Druckbegrenzung und unabhängige Entlastung prüfen und bestätigen.'];
 if(/Abbruch/i.test(s))return ['Abgleich abgebrochen','Abschlusszustand und Druckfreiheit prüfen. Diagnose sichern.'];
 return ['Abgleich nicht möglich','Originalmeldung und letzten erfolgreichen Schritt prüfen; Diagnose-JSON sichern. Bei Druckbetrieb Druckfreiheit unabhängig prüfen.'];
}
function showIssue(message,source='Fehler'){
 const [title,fix]=diagnosis(message);issue={title,fix,message:String(message),source,phase};drawIssue();
}
function drawIssue(){if(!$('acIssue'))return;$('acIssue').hidden=!issue;if(!issue)return;$('acIssueTitle').textContent=issue.title;$('acIssueRaw').textContent=issue.message;$('acIssueFix').textContent=issue.fix;$('acIssueWhere').textContent=issue.source+(issue.phase?' · '+(phases.find(x=>x[0]===issue.phase)?.[1]||issue.phase):'')}
let semiMode=false,semiMounted=false,semiHeld=false,semiStage=1,semiHandover=false,semiSwap=null,semiSwapBusy=false;
function semiStep(n,options={}){
 if(!semiMounted)return;
 window.ELMOS_GUIDED.autoShowStage(n,options);semiStage=n;log('guided-tab',{stage:n,...options});drawSemi();
}
function startSemi(p){
 const root=window.ELMOS_GUIDED?.beginAutoPresentation?.(p);if(!root)throw Error('Geführte Automatik nicht geladen');
 semiMounted=true;semiHeld=true;semiHandover=false;semiStage=1;
 const old=$('acSemiBar');if(old)old.remove();
 const bar=document.createElement('section');bar.id='acSemiBar';bar.className='gw-tile ac-semi-bar';
 bar.innerHTML='<div class="ac-semi-head"><div><small>AUTOMATISCHER SENSORABGLEICH</small><h3 id="acSemiTitle">Abgleich läuft</h3><span id="acSemiStatus" role="status"></span></div><div class="ac-semi-actions"><button type="button" id="acSemiAbort">Automatik stoppen / entlasten</button><button type="button" id="acSemiExport">Diagnose exportieren</button><button type="button" id="acSemiDismiss" hidden>Anzeige schliessen</button></div></div><div class="ac-semi-metrics"><span id="acSemiSensor"></span><span id="acSemiRegulator"></span><span id="acSemiPressure"></span><span id="acSemiElapsed"></span></div><div id="acSemiError" hidden role="alert"></div><div id="acSemiManual" hidden><p id="acSemiManualHint"></p><label id="acSemiSafetyLabel" hidden><input type="checkbox" id="acSemiSafety"> Anlage unabhängig drucklos, Regler aus und sicher für manuelle Bedienung bestätigt.</label> <button type="button" id="acSemiTakeover">Manuell übernehmen</button></div><progress id="acSemiProgress" max="7" value="0" aria-label="Abgleichfortschritt"></progress>';
 root.prepend(bar);
 $('acSemiAbort').onclick=()=>{if(busy){aborted=true;status('Abbruch angefordert · Druck wird sicher abgebaut.')}};
 $('acSemiExport').onclick=exportDebug;
 $('acSemiDismiss').onclick=()=>{if(!busy&&!semiHeld){bar.remove();semiMounted=false;if(['#auto-calibration','#semi-auto-calibration'].includes(location.hash))history.replaceState(history.state,'',location.pathname+location.search);document.title='ELMOS E703.11 – Kalibrierassistent';}};
 $('acSemiTakeover').onclick=()=>{if(busy||!semiHeld)return;const confirmed=semiSafe();if(!confirmed&&!$('acSemiSafety').checked)return;semiHeld=false;semiHandover=true;log('manual-takeover',{stage:semiStage,pressureConfirmed:confirmed,externalConfirmation:!confirmed,nvmWritten:record?.nvmWritten});window.ELMOS_GUIDED.endAutoPresentation({resetAfe:semiStage===3&&!record?.afe,diagnostic:record?.nvmWritten==='pending-or-uncertain'||!api()?.autoSession?.()?.chip});drawSemi();};
 $('acDialog').hidden=true;$('acDialog').removeAttribute('open');document.body.classList.remove('ac-page-active');
 document.title='Automatischer Sensorabgleich';history.replaceState(history.state,'',location.pathname+location.search+'#auto-calibration');
 drawSemi();
}
function semiSafe(){
 const v=record?.finalVent;
 return !!(v&&Number.isFinite(v.bar)&&Math.abs(v.bar)<=record.settings.pressureTol&&v.controllerOff===true&&!record.ventError&&!record.closeError);
}
function finishSemi(){
 if(!semiMounted)return;
 const full=record.status==='nvm-and-postboot-verified',ram=record.status==='ram-verified';
 if((full||ram)&&semiSafe()){
  try{semiStep(full?10:6);semiHeld=false;window.ELMOS_GUIDED.endAutoPresentation();}catch(e){log('guided-presentation-error',e.message);semiHeld=true;showIssue('Abschlussanzeige: '+e.message,'Geführte Ansicht');}
 }
 drawSemi();
}
function drawSemi(){
 if(!semiMounted||!$('acSemiBar'))return;
 const ss=api()?.autoSession?.(),success=record?.status==='ram-verified'||record?.status==='nvm-and-postboot-verified';
 $('acSemiBar').dataset.flowState=busy?'running':semiHeld?(issue||record?.error||record?.ventError||record?.closeError?'failed':'waiting'):'idle';
 const title=busy?(aborted?'Abbruch / Druckabbau läuft':'Automatik läuft'):semiHandover?'Manuelle Bedienung aktiv':success&&!semiHeld?'Automatik abgeschlossen':'Automatik angehalten';
 $('acSemiTitle').textContent=busy?title+' · keine Eingabe nötig':title;$('acSemiStatus').textContent=busy?phaseDetail:semiHandover?'Originale Bedienelemente sind freigegeben. Keine automatische Fortsetzung.':record?.error||record?.ventError||(success?'Prüfergebnis siehe aktueller Tab.':'Manuelle Übernahme erforderlich.');
 $('acSemiSensor').textContent=ss?.chip&&ss.uid?'Sensor · '+ss.uid:'Sensor nicht verbunden';$('acSemiSensor').dataset.ok=String(!!(ss?.chip&&ss.uid));
 $('acSemiRegulator').textContent=busy?(driver?.verified?'Druckregler · aktiv':'Druckregler · Vorbereitung'):semiSafe()?'Druckregler · aus / drucklos':'Druckregler · Zustand prüfen';$('acSemiRegulator').dataset.ok=String(busy?!!driver?.verified:semiSafe());
 const actual=busy?lastActual:record?.finalVent?.bar;
 $('acSemiPressure').textContent='Ist '+(Number.isFinite(actual)?fmt(actual,4)+' bar':'—')+' · Soll '+(busy&&Number.isFinite(targetPressure)?fmt(targetPressure,4)+' bar':'—');
 $('acSemiElapsed').textContent=runStarted?Math.floor(((record?.finishedAt?Date.parse(record.finishedAt):Date.now())-runStarted)/1000)+' s':'—';
 $('acSemiAbort').disabled=!busy||aborted;$('acSemiDismiss').hidden=busy||semiHeld;
 const e=$('acSemiError');e.hidden=!issue;e.textContent=issue?issue.title+' · '+issue.message+' · '+issue.fix:'';
 const m=$('acSemiManual');m.hidden=busy||!semiHeld;
 if(!m.hidden){$('acSemiSafetyLabel').hidden=semiSafe();$('acSemiTakeover').textContent=record?.nvmWritten==='pending-or-uncertain'?'Diagnose öffnen': 'Manuell übernehmen';$('acSemiManualHint').textContent=(semiSafe()?'Druckabbau bestätigt. Originalen Tab zur Fehlerbehebung freigeben.':'Druckzustand nicht bestätigt. Vor Freigabe Anlage extern sicher entlasten und Regler ausschalten.')+(record?.nvmWritten==='pending-or-uncertain'?' NVM-Schreibzustand unklar: nicht erneut programmieren, zuerst NVM diagnostizieren.':'')+(record?.afeRestoreError?' Ursprüngliches AFE nicht bestätigt; vor Messung erneut prüfen.':'');}
 const stages=phases.filter(x=>x[0]!=='nvm'||record?.settings?.programNvm),done=stages.filter(x=>phaseStates[x[0]]==='done').length;
 $('acSemiProgress').max=stages.length;$('acSemiProgress').value=success&&!busy&&!semiHeld?stages.length:done;
 $('acSemiProgress').setAttribute('aria-valuetext',done+' von '+stages.length+' Schritten abgeschlossen');
}
function setPhase(next,detail=''){
 if(phase&&phase!==next&&phaseStates[phase]==='active')phaseStates[phase]='done';phase=next;phaseDetail=detail;phaseStates[next]='active';log('process-phase',{phase,detail});if(semiMounted&&next!=='finish'){const stage={prepare:2,afe:3,capture:4,fit:5,verify:6,nvm:9}[next];if(stage)semiStep(stage,{syncPlan:next==='capture'});}drawProcess();
}
function drawProcess(){
 drawSemi();if(!$('acSteps')||$('acDialog').hidden)return;const success=record?.status==='ram-verified'||record?.status==='nvm-and-postboot-verified';
 const mode=busy?(aborted?'Abbruch läuft':phase==='finish'?'Abschluss läuft':'Abgleich läuft'):connecting||sensorConnecting?'Verbindung läuft':record?.finishedAt?(success?'Erfolgreich':record.status==='aborted'?'Abgebrochen':'Nicht bestanden'):issue?'Prüfung erforderlich':'Bereit';
 $('acProcess').dataset.mode=busy?'running':record?.finishedAt?(success?'success':'failed'):issue?'failed':'idle';
 $('acRunState').textContent=busy?mode+' · keine Eingabe nötig':mode;$('acPhaseName').textContent=phases.find(x=>x[0]===phase)?.[1]||'Vorbereitung';$('acPhaseDetail').textContent=phaseDetail||'Sensor und Druckregler verbinden';
 const active=phases.filter(x=>x[0]!=='nvm'||(record?.settings?.programNvm??$('acNvm').checked)),done=active.filter(x=>phaseStates[x[0]]==='done').length;
 $('acStageProgress').max=active.length;$('acStageProgress').value=done;$('acStageCount').textContent=done+' / '+active.length+' Schritte abgeschlossen';
 const nodes=active.map(([key,label],i)=>{const el=document.createElement('li'),state=phaseStates[key]||'pending';el.dataset.state=state;const n=document.createElement('span');n.className='ac-stepnum';n.textContent=state==='done'?'✓':state==='failed'?'!':String(i+1);const t=document.createElement('span');t.textContent=label;el.append(n,t);return el});
 $('acSteps').replaceChildren(...nodes);$('acElapsed').textContent=runStarted?Math.floor(((record?.finishedAt?Date.parse(record.finishedAt):Date.now())-runStarted)/1000)+' s':'—';
 $('acPointCount').textContent=(record?.results?.length||0)+' / '+(record?.postBootPath?.length||record?.settings?.path?.length||verificationPath($('acCount').value).length);
 $('acActualMetric').textContent=Number.isFinite(lastActual)?fmt(lastActual,4)+' bar':'—';$('acTargetMetric').textContent=Number.isFinite(targetPressure)?fmt(targetPressure,4)+' bar':'—';$('acStableMetric').textContent=lastStable===null?'—':lastStable?'In-Limits':'Regelt';
}
function svgEl(tag,attrs={},text=''){const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));if(text)el.textContent=text;return el}
function plot(id,series,min,max,unit,xLabel,band=null){
 const svg=$(id);if(!svg)return;const W=620,H=215,L=70,R=15,T=15,B=34,all=series.flatMap(s=>s.data).filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y));
 const xmin=all.length?Math.min(0,...all.map(p=>p.x)):0,xmax=Math.max(xmin+1,...all.map(p=>p.x));min=Math.min(min,...all.map(p=>p.y));max=Math.max(max,min+1,...all.map(p=>p.y));const X=x=>L+(x-xmin)/(xmax-xmin)*(W-L-R),Y=y=>T+(max-y)/(max-min)*(H-T-B);
 svg.replaceChildren();if(band){svg.append(svgEl('rect',{x:L,y:Y(band[1]),width:W-L-R,height:Y(band[0])-Y(band[1]),fill:'#168461',opacity:.09}))}
 for(let i=0;i<=4;i++){const v=min+(max-min)*i/4,y=Y(v);svg.append(svgEl('line',{x1:L,y1:y,x2:W-R,y2:y,stroke:'currentColor',opacity:.13}),svgEl('text',{x:L-8,y:y+4,'text-anchor':'end',fill:'currentColor','font-size':11},Number(v.toFixed(unit==='bar'?3:2)).toLocaleString('de-CH')));const xx=xmin+(xmax-xmin)*i/4;svg.append(svgEl('text',{x:X(xx),y:H-19,'text-anchor':'middle',fill:'currentColor','font-size':10},Number(xx.toFixed(1)).toString()))}
 svg.append(svgEl('text',{x:8,y:12,fill:'currentColor','font-size':10},unit),svgEl('text',{x:W-R,y:H-5,'text-anchor':'end',fill:'currentColor','font-size':11},xLabel));
 for(const s of series){const valid=s.data.filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y));if(valid.length>1)svg.append(svgEl('polyline',{points:valid.map(p=>X(p.x)+','+Y(p.y)).join(' '),fill:'none',stroke:s.color,'stroke-width':2.4,'stroke-linejoin':'round'}));for(const p of valid.slice(-160))svg.append(svgEl('circle',{cx:X(p.x),cy:Y(p.y),r:2.5,fill:s.color}))}
 if(!all.length)svg.append(svgEl('text',{x:(L+W-R)/2,y:H/2,'text-anchor':'middle',fill:'currentColor',opacity:.6,'font-size':13},'Noch keine Messdaten'));
}
function drawGraphs(){
 if($('acDialog')?.hidden)return;
 const p=record?.settings,range=(p?.max??number('acMax'));
 plot('acPressureGraph',[{color:'#2875a8',data:pressureTrace.map(v=>({x:v.t,y:v.actual}))},{color:'#b5792a',data:pressureTrace.map(v=>({x:v.t,y:v.target}))}],0,Number.isFinite(range)&&range>0?range:1,'bar','Zeit [s]');
 plot('acAfeGraph',[{color:'#2875a8',data:adcTrace}],-32768,32767,'Digits','Messung',[-25000,25000]);
 const tol=p?.tolPct??number('acTol'),rows=record?.results||[],t=Number.isFinite(tol)&&tol>0?tol:.5;
 plot('acErrorGraph',[{color:'#2875a8',data:rows.map((v,i)=>({x:i+1,y:v.errorFs}))}],-t,t,'% FS','Prüfpunkt',[-t,t]);
 const last=trials[trials.length-1];$('acAfeLive').textContent=last?'PGA1-Code '+last.pga1+' · PGA2-Code '+last.pga2+' · Offset-Code '+last.offset: 'Noch keine AFE-Einstellung gemessen';
 $('acAfeMeasured').textContent=adcTrace.length?'Letzter ADC_S: '+adcTrace[adcTrace.length-1].y+' Digits · '+adcTrace.length+' Messungen':'Zielbereich ±25’000 Digits';
}
let lastGraphDraw=0;
function pressureSample(s){if(!Number.isFinite(s?.bar))return;lastActual=s.bar;lastStable=!!s.inLimits;if(Number.isFinite(targetPressure)&&runStarted){pressureTrace.push({t:(Date.now()-runStarted)/1000,actual:s.bar,target:targetPressure});if(pressureTrace.length>1500)pressureTrace.shift()}if(Date.now()-lastGraphDraw>=250){lastGraphDraw=Date.now();drawProcess();drawGraphs()}}

let approvedDraftToken=null,displayedDraftToken=null;
function startBlocker(){
 if(busy||connecting||sensorConnecting||benchRestoreRunning||semiSwapBusy)return 'Verbindung oder Abgleich läuft';
 if(semiSwap)return 'Nächsten Sensor anschliessen und bestätigen';
 const ss=api()?.autoSession?.(),s=api()?.state?.();
 if(!ss?.chip||!ss.uid||ss.demo||!s?.usbReady)return 'Sensoradapter verbinden';
 if(s.connectionBusy)return 'Sensorverbindung wird vorbereitet';
 if(s.points?.length||s.calStaged||s.nvmDone)return 'Bestehenden Sensorabgleich zuerst abschliessen';
 if(thermalSelection()){
  if(!window.ELMOS_BETA.climate('calibrate','combined')||!window.ELMOS_CLIMATE?.open)return 'CTS und Temperatur-/kombinierten Abgleich in Beta-Einstellungen aktivieren';
  if(api()?.autoDraftInfo?.())return 'Vorhandenen Messpunktentwurf zuerst sichern/abschliessen';
  if(record?.ventError||record?.closeError||record?.afeRestoreError||record?.nvmWritten==='pending-or-uncertain')return 'Vorherigen Druck-/NVM-Fehler klären';
  if(window.ELMOS_BETA.otherBusy('cal'))return 'Anderen Vorgang beenden';
  try{verificationTemperatures(selectedTemperatures(currentMeasurement()),$('acVerifyTemps').value);if(!(number('acVerifyTempError')>0))return 'Positive Temperatur-Prüftoleranz eingeben';if(number('acMin')!==0||!(number('acMax')>0))return 'Kombinierter Abgleich benötigt 0 bar als Untergrenze';}catch(e){return e.message}
  return '';
 }
 const draft=api()?.autoDraftInfo?.();if(draft&&(!approvedDraftToken||approvedDraftToken!==draft.token))return 'Gespeicherten Entwurf vor neuem Abgleich bestätigen';
 if(!selectedPort||selectedProfile!==serialProfile())return 'Druckregler verbinden';
 if(addressedMode()&&!controllerReady(controllerInfo,preparationTolerance()))return 'Druckregler: Regler aus und Druck nahe null bestätigen';
 if(record?.ventError||record?.closeError||record?.afeRestoreError)return 'Vorherigen Druck-, AFE- oder Verbindungsfehler klären';
 if(window.ELMOS_BETA.otherBusy('cal'))return 'Anderen laufenden Vorgang beenden';
 try{const p=settings(),missing=missingApi(api(),p.programNvm);if(p.svdd!=='keep'&&typeof api()?.autoSetSupply!=='function')missing.push('autoSetSupply');if(p.filter!=='keep'&&typeof api()?.autoSetFilter!=='function')missing.push('autoSetFilter');if(p.pressureCount>2&&typeof api()?.autoCaptureExtra!=='function')missing.push('autoCaptureExtra');if(missing.length)return 'Softwareintegration unvollständig: API-Funktionen fehlen: '+missing.join(', ')}catch(e){return e.message}
 return '';
}
function ui(){
 const ss=api()?.autoSession?.(),s=api()?.state?.(),sensorReady=!!(ss?.chip&&ss.uid&&!ss.demo&&s?.usbReady);
 const locked=busy||connecting||sensorConnecting||benchRestoreRunning||semiSwapBusy;
 const draft=sensorReady?api()?.autoDraftInfo?.():null;if($('acDraftNotice')){const token=draft?.token||null;if(token!==displayedDraftToken){displayedDraftToken=token;approvedDraftToken=null;$('acDraftApprove').checked=false;}$('acDraftNotice').hidden=!draft||busy;$('acDraftText').textContent=draft?'Gespeicherter Entwurf · '+draft.uid+' · '+draft.count+' Messpunkte'+(draft.at?' · '+draft.at:'')+'. Bei einem neuen Abgleich werden diese Daten gesichert, nicht übernommen.':'';}
 $('acDialog').dataset.setup=String(!busy);$('acDialog').dataset.semi=String(semiMode);$('acDialog').dataset.hasResult=String(!!record?.finishedAt&&!semiSwap);$('acDialog').dataset.sensorReady=String(sensorReady);
 $('acSensor').textContent=sensorConnecting?'Sensorverbindung wird aufgebaut …':sensorReady?'Verbunden · UID '+ss.uid:s?.usbConnected?'Programmer verbunden · Sensor nicht erkannt':'Nicht verbunden';
 const regulatorReady=!!(selectedPort&&selectedProfile===serialProfile()&&(!addressedMode()||controllerReady(controllerInfo,preparationTolerance())));
 if($('acTopConnections')){$('acTopSensor').textContent=sensorReady?'Verbunden · '+ss.uid:sensorConnecting?'Verbindung läuft …':'Nicht verbunden';$('acTopSensor').dataset.ready=String(sensorReady);$('acTopPressure').textContent=connecting?'Verbindung wird geprüft …':!selectedPort?'Nicht verbunden':busy?'Abgleich läuft':regulatorReady?'Verbunden · bereit':'Status prüfen';$('acTopPressure').dataset.ready=String(regulatorReady);$('acTopPressureAction').disabled=locked;$('acTopSensorAction').disabled=locked||sensorReady;$('acTopSensorAction').hidden=sensorReady;$('acTopPressureAction').hidden=regulatorReady;
 if(semiMode){$('acTopPressureLabel').textContent=$('acDevice').selectedOptions[0]?.textContent||'Druckregler';$('acTopPressureAction').textContent=selectedPort?'Prüfen':'Verbinden';}}
 if($('acSemiSwap')){$('acSemiSwap').hidden=!semiSwap;$('acSemiSwapConnect').disabled=locked;$('acSemiSwapMessage').textContent=semiSwap?.message||'';}
 if($('acPostBootMode')){$('acPostBootMode').closest('label').hidden=!$('acNvm').checked;}
 if($('acStabilityMode')){$('acStabilityMode').disabled=locked||!addressedMode();$('acHold').closest('label').hidden=addressedMode()&&$('acStabilityMode').value==='device';}
 $('acPresetSummary').textContent=number('acMin')+'–'+number('acMax')+' bar rel. · '+($('acNvm').checked?'NVM nach Prüfung':'RAM-Test');
 $('acEnabled').checked=enabled;$('acOpen').hidden=!enabled;if($('acTile'))$('acTile').hidden=!enabled;
 for(const el of $('acDialog').querySelectorAll('input,select,button'))if(!['acAbort','acExport','acPrint'].includes(el.id))el.disabled=locked;
 $('acSensorConnect').hidden=sensorReady;
 $('acSensorConnect').disabled=locked||!!s?.connectionBusy||!!window.ELMOS_BETA.otherBusy('cal')||!!(record?.ventError||record?.closeError);
 $('acSensorOptions').hidden=sensorReady;
 if($('acConnectedSensorInfo')){const el=$('acConnectedSensorInfo');el.hidden=!sensorReady;el.textContent=sensorReady?[(s?.transport==='ble'?'Bluetooth':'USB'),s?.adapter==='ssp3'?'ELMOS SSP3':s?.bridgeBoard||'ESP32 / Pro Micro',s?.iface==='i2c'?'I²C':'1-Wire', 'UID '+ss.uid].join(' · '):'';}
 $('acSensorAdapter').disabled=locked||$('acSensorTransport').value==='ble';if($('acStabilityMode'))$('acStabilityMode').disabled=locked||!addressedMode();
 $('acAbort').disabled=!busy;
 const blocker=startBlocker();if($('acTopBlocker'))$('acTopBlocker').textContent=busy?'Abgleich läuft':blocker?'Start blockiert: '+blocker:'Startbereit';$('acStart').disabled=locked||semiHeld;$('acStart').setAttribute('aria-disabled',String(!!blocker));$('acStart').title=blocker;$('acStart').textContent=thermalSelection()?'CTS-Abgleich vorbereiten':'Autoabgleich starten';$('acStartHint').textContent=busy?'Abgleich läuft':blocker?'Start noch nicht möglich: '+blocker:'Alles bereit · Autoabgleich starten';
 $('acCheckController').hidden=!addressedMode()||!selectedPort;$('acCheckController').disabled=locked||!selectedPort;
 $('acStopController').hidden=!addressedMode()||!selectedPort||!controllerInfo?.state?.includes('C1I');$('acStopController').disabled=locked||!selectedPort;
 $('acConnect').disabled=locked;$('acDisconnect').disabled=locked||!selectedPort;
 $('acAnalogFields').hidden=$('acOutput').value!=='analog';$('acClipLow').disabled=$('acClipHigh').disabled=locked||$('acClipMode').value!=='on';
 $('acPrint').disabled=!record?.results?.length;$('acExport').disabled=false;
 $('acHomeButton').disabled=locked||semiHeld||!!s?.connectionBusy;
 if($('acExtraDebug'))$('acExtraDebug').disabled=locked;
 if($('acExtras')&&locked)setExtras(false);
 if(!locked&&blocker.includes('API-Funktionen fehlen')){if(!issue||issue.message!==blocker)showIssue(blocker,'Startprüfung')}drawProcess();compactRefresh()
}
async function connectSensor(){
 if(busy||connecting||sensorConnecting||window.ELMOS_BETA.otherBusy('cal'))return;
 const a=api(),s=a?.state?.();
 if(!a?.connectGuided){status('Sensor-Verbindungsfunktion noch nicht geladen.');return}
 if(s?.connectionBusy||s?.points?.length||s?.calStaged||s?.nvmDone||s?.activeArchive){status('Bestehenden Sensorvorgang zuerst abschliessen.');return}
 if(s?.chip&&s?.uid&&!s?.demo&&s?.usbReady){ui();return}
 if(s?.demo){status('Demo-Modus zuerst beenden.');return}
 if(addressedMode()&&selectedPort&&!controllerReady(controllerInfo,preparationTolerance())){status('Druckregler zuerst in drucklosen Zustand bringen.');return}
 sensorConnecting=true;$('acSensorMessage').textContent='Programmer auswählen · nicht den DPI-520-Port';ui();
 try{
  const transport=$('acSensorTransport').value;
  const adapter=transport==='ble'?'auto':$('acSensorAdapter').value,iface=$('acSensorInterface').value;
  const same=s?.usbConnected&&s.transport===transport&&s.iface===iface&&(adapter==='auto'||adapter===s.adapter);
  const result=same?await a.reinitializeGuidedConnection():await a.connectGuided({adapter,iface,choosePort:transport==='usb',transport:transport==='ble'?'ble':null});
  $('acSensorMessage').textContent='Sensor erkannt · '+result.uid;
 }catch(e){$('acSensorMessage').textContent='Sensorverbindung: '+e.message;showIssue(e.message,'Sensorverbindung')}
 finally{sensorConnecting=false;ui()}
}
function render(){
 syncDigitalOutput();
 const out=$('acPlan');out.replaceChildren();const lo=number('acMin'),hi=number('acMax'),s0=number('acS0'),s1=number('acS1'),cl=number('acClipLow'),ch=number('acClipHigh');$('acClipPressure').textContent=$('acClipMode').value==='on'&&[lo,hi,s0,s1,cl,ch].every(Number.isFinite)&&hi>lo&&s1>s0?'Rechnerische Druckgrenzen des Clippings: '+fmt(lo+(cl-s0)/(s1-s0)*(hi-lo),3)+' bis '+fmt(lo+(ch-s0)/(s1-s0)*(hi-lo),3)+' bar rel.':'';
 try{if(thermalSelection()){const m=currentMeasurement();for(const text of ['CTS und Druckregler vorbereiten','Temperaturen: '+selectedTemperatures(m).join(' / ')+' °C',m.total+' Kalibrierpunkte','DSP im RAM prüfen','Nachmessung an jeder Temperaturstufe']){const el=document.createElement('li');el.textContent=text;out.append(el)}return}const p=settings();for(const text of ['Entlasten und NVM sichern','AFE-Optimierung an beiden Druckgrenzen',p.pressureCount+'-Punktabgleich mit Referenzdruck','DSP-Koeffizienten und RAM-Rücklesung','Nachmessung: '+p.path.join(' / ')+' %','Druck entlasten, Protokoll erstellen',...(p.programNvm?['NVM speichern, Neustart und Nachmessung']:[])]){const el=document.createElement('li');el.textContent=text;out.append(el)}}catch(e){status(e.message)}
}
function fmt(v,n=4){return Number.isFinite(v)?v.toFixed(n):'—'}
function resultTable(){const body=$('acResults');body.replaceChildren();for(const r of [...(record?.ramResults||[]),...(record?.results||[])]){const tr=document.createElement('tr');for(const v of [r.phase==='post-boot'?'Neustart':'RAM',r.percent+' %',fmt(r.target),fmt(r.reference),fmt(r.indicated),fmt(r.errorBar,6),fmt(r.errorFs,4),fmt(r.stabilizationMs/1000,1),r.pass?'OK':'FEHLER']){const td=document.createElement('td');td.textContent=v;tr.append(td)}body.append(tr)}const a=record?.afe;if(a)$('acSummary').textContent='AFE: PGA1 '+a.pga1Gain+'× · PGA2 '+a.pga2Gain+'× · Offset '+a.offsetMvV+' mV/V'+' · Polarität '+(a.settings.bridgeInvert?'invertiert':'normal')+' · ADC min/max '+a.min+' / '+a.max+' · Hub '+a.hub+' Digits';else $('acSummary').textContent='';drawGraphs();ui()}
let heldTarget=null,initialPassiveZero=false;
async function stableAt(p,target){
 check();
 if(heldTarget===target&&targetPressure===target){const fresh=await driver.read();pressureSample(fresh);check();if(fresh.inLimits&&Math.abs(fresh.bar-target)<=p.pressureTol){const r={...fresh,stabilizationMs:0,reused:true};log('stable-reused',{target,...r});return r}}
 heldTarget=null;targetPressure=target;lastStable=null;drawProcess();
 if(target===0&&initialPassiveZero&&typeof driver.preparePassiveZero==='function'){
  initialPassiveZero=false;status('0 bar bestätigen · Regler bleibt aus');const zero=await driver.preparePassiveZero(p.pressureTol);log('passive-zero',zero);
 }else{initialPassiveZero=false;status('Druck anfahren: '+fmt(target)+' bar');await driver.setPressure(target);}
 const started=Date.now();const result=await P().stable(driver,target,{tolerance:p.pressureTol,holdMs:p.hold*1000,minSamples:p.addressed&&p.stabilityMode==='device'?1:3,timeoutMs:p.timeout*1000,maximum:p.max,abort:()=>{check();return false},interval:p.addressed?0:750,onRead:s=>{log('pressure',s);$('acLive').textContent=fmt(s.bar,6)+' bar · '+(s.inLimits?'In-Limits':'Regelt');pressureSample(s)}});heldTarget=target;log('stable',{target,...result,mode:p.stabilityMode,elapsedMs:Date.now()-started});return result
}
async function readSensor(session){check();const s=await api().autoFreshSample(session);log('ssc-sample',s);if(Number.isFinite(s.adc)){adcTrace.push({x:adcTrace.length+1,y:s.adc});drawGraphs()}return s}
async function bracket(p,session,target,action){
 const a=await stableAt(p,target);check();const value=await action();check();const b=await driver.read();pressureSample(b);log('pressure-after-ssc',b);
 if(!b.inLimits||Math.abs(b.bar-target)>p.pressureTol||Math.abs(b.bar-a.bar)>p.pressureTol)throw Error('Druck während SSC-Aufnahme instabil');
 return {reference:(a.bar+b.bar)/2,stabilizationMs:a.stabilizationMs,value,before:a,after:b}
}
async function endpoint(p,s,target){return bracket(p,s,target,()=>readSensor(s))}
async function setGain(s,g){check();const result=await api().autoSetGain(s,g);log('afe-applied',result);trials.push(result);drawGraphs();return result}
async function optimize(p,s){
 const M=typeof ELMOS_AUTO_AFE_MODEL!=='undefined'?ELMOS_AUTO_AFE_MODEL:null;
 if(!M)throw Error('AFE-Modell aus guided-auto-afe.js fehlt');
 const initial={...api().autoSession().afe},limit=28000,valid=v=>Number.isFinite(v)&&Math.abs(v)<31500;
 const trace=record.afeSearch={original:initial,attempts:[],modelError:null};
 const measure=async(g,stage)=>{check();log('afe-candidate-start',{stage,gain:g});const cfg=await setGain(s,g),value=await readSensor(s);const row={stage,gain:cfg,adc:value.adc};trace.attempts.push(row);log('afe-candidate',row);return {cfg,value}};
 let base,zero,slope,originalLow,originalHigh,plans=[],reuseOriginal=false;
 // Fast path: verify both endpoints with existing AFE before changing any gain.
 if(p.fastAfe){status('AFE: vorhandene Einstellung direkt prüfen');const a=await bracket(p,s,p.min,()=>measure(initial,'fast-original-low'));if(valid(a.value.value.adc)&&Math.abs(a.value.value.adc)<=25000){const b=await bracket(p,s,p.max,()=>measure(initial,'fast-original-high'));const lo=a.value.value.adc,hi=b.value.value.adc,cfg=b.value.cfg;if(valid(hi)&&hi-lo>=12000&&M.peak(lo,hi)<=25000){const chosen={settings:cfg,pga1Gain:M.g1[cfg.pga1],pga2Gain:M.g2[cfg.pga2],offsetMvV:cfg.offset*50,svddCode:api().autoSession().svdd,min:lo,max:hi,hub:hi-lo,low:{...a,value:a.value.value},high:{...b,value:b.value.value},reused:true};trace.selected=cfg;trace.reusedOriginal=true;record.afe=chosen;log('afe-fast-confirmed',{lo,hi,hub:hi-lo});resultTable();return chosen;}}log('afe-fast-fallback','Vorhandenes AFE nicht ausreichend; vollständige Suche');}
 status('AFE: bestehende Einstellung und Offset am unteren Druckpunkt');
 const initialLow=await bracket(p,s,p.min,async()=>{
  originalLow=await measure(initial,'original-low');
  const offsets=Array.from({length:17},(_,i)=>i-8).sort((a,b)=>Math.abs(a-initial.offset)-Math.abs(b-initial.offset));
  for(const offset of offsets){const t=await measure({...initial,pga1:0,pga2:0,offset},'base-low');if(valid(t.value.adc)&&Math.abs(t.value.adc)<30000){base=t.cfg;zero=t.value;break}}
  if(!base)return;
  for(const d of [-1,1]){if(base.offset+d< -8||base.offset+d>8)continue;const t=await measure({...base,offset:base.offset+d},'offset-slope');const v=(t.value.adc-zero.adc)/(d*M.g2[base.pga2]);if(valid(t.value.adc)&&Math.abs(v)>=10){slope=v;break}}
  const t=await measure(base,'base-low-confirm');
  if(!valid(t.value.adc)||Math.abs(t.value.adc-zero.adc)>Math.max(100,Math.abs(zero.adc)*.01)){trace.modelError='Basis-ADC nicht reproduzierbar';slope=null}else zero=t.value;
 });
 status('AFE: Brückenhub und Kandidaten am oberen Druckpunkt');
 const high=await bracket(p,s,p.max,async()=>{
  originalHigh=await measure(initial,'original-high');
  const originalHub=originalHigh.value.adc-originalLow.value.adc;
  if(p.fastAfe&&valid(originalLow.value.adc)&&valid(originalHigh.value.adc)&&originalHub>=12000&&M.peak(originalLow.value.adc,originalHigh.value.adc)<=25000){reuseOriginal=true;return [{plan:{gain:initial,hub:originalHub,original:true},t:originalHigh}]}
  if(base&&Number.isFinite(slope)){const t=await measure(base,'base-high');try{plans=M.candidates({lo:zero.adc,hi:t.value.adc,offsetSlope:slope,base,limit:25000,explainEmpty:true})}catch(e){trace.modelError=e.message;try{plans=M.candidates({lo:zero.adc,hi:t.value.adc,offsetSlope:slope,base,limit,explainEmpty:true})}catch(e2){trace.modelError=e2.message}}}else trace.modelError=trace.modelError||'Kein plausibles Offset-Modell';
  trace.modelCandidates=plans.length;log('afe-model',{count:plans.length,offsetSlope:slope,error:trace.modelError});
  const hub=originalHigh.value.adc-originalLow.value.adc,original=valid(originalLow.value.adc)&&valid(originalHigh.value.adc)&&hub>=4000&&M.peak(originalLow.value.adc,originalHigh.value.adc)<=limit;
  const fallback=original?{gain:initial,lo:originalLow.value.adc,hi:originalHigh.value.adc,hub,original:true}:null;
  const accepted=[];let n=0;
  for(const plan of plans.slice(0,12)){
   if(fallback&&M.same(plan.gain,initial))continue;
   status('AFE: Kandidat '+(++n)+' · PGA '+plan.gain.pga1+'/'+plan.gain.pga2+' · Offset '+plan.gain.offset);
   const t=await measure(plan.gain,'candidate-high'),ok=valid(t.value.adc)&&Math.abs(t.value.adc)<=limit&&Math.abs(t.value.adc-plan.hi)<=Math.max(500,plan.hub*.05);
   log('afe-candidate-high-result',{plan,actual:t.value.adc,ok});if(ok)accepted.push({plan,t});if(accepted.length>=3)break;
  }
  if(fallback)accepted.push({plan:fallback,t:originalHigh});return accepted;
 });
 if(reuseOriginal){const lo=originalLow.value.adc,hi=originalHigh.value.adc,cfg=originalHigh.cfg;const chosen={settings:cfg,pga1Gain:M.g1[cfg.pga1],pga2Gain:M.g2[cfg.pga2],offsetMvV:cfg.offset*50,svddCode:api().autoSession().svdd,min:lo,max:hi,hub:hi-lo,low:{...initialLow,value:originalLow.value},high:{...high,value:originalHigh.value},reused:true};trace.selected=cfg;trace.reusedOriginal=true;record.afe=chosen;log('afe-existing-confirmed',{gain:cfg,lo,hi,hub:hi-lo});resultTable();return chosen;}
 if(!high.value.length)throw Error('AFE: kein geeigneter oberer Endpunkt. '+(trace.modelError||'Modellkandidaten nicht bestätigt')+' · '+trace.attempts.length+' Messungen.');
 status('AFE: unteren Endpunkt real bestätigen');
 const low=await bracket(p,s,p.min,async()=>{
  for(const x of high.value.sort((a,b)=>b.plan.hub-a.plan.hub)){
   const t=await measure(x.plan.gain,'candidate-low-confirm'),lo=t.value.adc,hi=x.t.value.adc,hub=hi-lo;
   const ok=valid(lo)&&valid(hi)&&hub>=4000&&M.peak(lo,hi)<=limit&&Math.abs(lo-x.plan.lo)<=Math.max(500,x.plan.hub*.05);
   log('afe-candidate-result',{gain:t.cfg,lo,hi,hub,ok,reason:ok?'bestätigt':'Hub, ADC-Grenze oder Modellabweichung'});
   if(ok)return {cfg:t.cfg,low:t.value,high:x.t.value};
  }
  throw Error('AFE: kein real bestätigter Kandidat mit positivem Hub ≥ 4’000 Digits innerhalb ±28’000. Druck und Brücke prüfen.');
 });
 const q=low.value,lo=q.low.adc,hi=q.high.adc,cfg=q.cfg;
 const chosen={settings:cfg,pga1Gain:M.g1[cfg.pga1],pga2Gain:M.g2[cfg.pga2],offsetMvV:cfg.offset*50,svddCode:api().autoSession().svdd,min:lo,max:hi,hub:hi-lo,low:{...low,value:q.low},high:{...high,value:q.high}};
 trace.selected=cfg;record.afe=chosen;resultTable();return chosen;
}
function serialProfile(){return JSON.stringify(['acDevice','acProtocol','acBaud','acBits','acParity','acStop','acFlow','acTerm'].map(id=>$(id).value))}
function addressedMode(){return $('acDevice').value==='dpi'&&$('acProtocol').value==='addressed'}
function makeDriver(io,device,term,addressed){if(device==='pace')return new (P().Pace)(io,term==='cr'?'\r':term==='crlf'?'\r\n':'\n');if(addressed){if(!window.ELMOS_DPI_AUTO||!window.ELMOS_DPI_ADDRESSED)throw Error('DPI Addressed Treiber fehlt');return new window.ELMOS_DPI_AUTO(io,window.ELMOS_DPI_ADDRESSED.ReadOnly,P())}return new (P().Dpi)(io)}
function disconnectController(){selectedPort=null;selectedProfile=null;controllerInfo=null;$('acConnection').textContent='Nicht verbunden';$('acLive').textContent='— bar';ui()}
function showController(info){
 controllerInfo=info;if(issue?.source==='Druckreglerverbindung'||issue?.source==='Druckreglerstatus'||(issue?.source==='Verbindung'&&!busy&&!record?.ventError)){issue=null;drawIssue()}
 const on=info.state.includes('C1I');
 $('acLive').textContent=fmt(info.bar,3)+' bar';
 $('acConnection').textContent='Erkannt: '+info.id+' · Regler '+(on?'ein':'aus');
 status(on?'Regler noch ein. STOP drücken, danach Restdruck extern prüfen.':controllerReady(info,preparationTolerance())?'Druckregler bereit · Regler aus · Druck nahe null.':'Regler aus · Restdruck extern entlasten, dann Status prüfen.');
}
async function inspectController(port,{stop=false}={}){
 let io,probe;
 try{
  window.ELMOS_AUTO_CAL.reservePressurePort(port);
  io=new (P().Transport)(port,{baudRate:number('acBaud'),dataBits:number('acBits'),parity:$('acParity').value,stopBits:number('acStop'),flowControl:$('acFlow').value},()=>{});
  await io.open({addressedStartup:addressedMode()});
  const device=$('acDevice').value;if(!window.ELMOS_BETA.device(device))throw Error('Druckregler nicht aktiviert');
  probe=makeDriver(io,device,$('acTerm').value,addressedMode());
  if(addressedMode()){
   const info=await probe.probe();
   if(stop){if(!controllerInfo||controllerInfo.id!==info.id)throw Error('Druckregler-Identität geändert; neu verbinden');info.state=await probe.core.stop()}
   info.bar=await probe.core.requirePressure(0,true);
   await probe.cleanup();probe=null;
   return info;
  }
  const id=device==='pace'?await probe.q('*IDN?'):await probe.notation(5);
  if(device==='pace'?!/PACE\s*[- ]?(5000|6000)/i.test(id):!/^DPI520/i.test(id))throw Error('Druckregler nicht eindeutig erkannt: '+id);
  return {id};
 }finally{
  if(probe?.cleanup&&!io?.readError)try{await probe.cleanup()}catch(_){}
  if(io)await io.close();
 }
}
async function selectController(reuse=null){
 if(busy||connecting||sensorConnecting||window.ELMOS_BETA.otherBusy('cal'))return;
 if(!reuse){benchManualDisconnect=false;benchRetryCount=0;}
 connecting=true;ui();
 try{
  if(!navigator.serial||!window.isSecureContext)throw Error('Chrome oder Edge über HTTPS erforderlich');
  let port=reuse?.port;
  if(!port){
   try{port=await navigator.serial.requestPort()}catch(e){
    // Cancellation of the browser chooser is not a communication fault.
    if(e?.name==='NotFoundError'&&/no port selected|user cancel/i.test(String(e.message))){
     if(issue?.source==='Druckreglerverbindung'&&/no port selected|user cancel/i.test(issue.message)){issue=null;drawIssue()}
     status('Portauswahl abgebrochen. Druckregler kann erneut verbunden werden.');
     return;
    }
    throw e;
   }
  }
  const info=await inspectController(port);
  if(reuse?.identity&&String(info.id).trim()!==String(reuse.identity).trim())throw Error('DPI-Identität stimmt nicht mit dem gespeicherten Gerät überein. Bitte Gerät manuell auswählen.');
  selectedPort=port;selectedProfile=serialProfile();
  if(addressedMode()){window.ELMOS_AUTO_CAL.rememberDpi(port,{baudRate:number('acBaud'),dataBits:number('acBits'),parity:$('acParity').value,stopBits:number('acStop'),flowControl:$('acFlow').value},info.id);showController(info)}else{$('acConnection').textContent='Erkannt: '+info.id+' · bereit zum Start';status('Druckregler erkannt. Noch keine Druckvorgabe.')}
 }catch(e){if(reuse){selectedPort=null;selectedProfile=null;controllerInfo=null;$('acConnection').textContent='Gespeicherter DPI · nicht bestätigt';$('acLive').textContent='— bar'}status('Verbindung: '+e.message);showIssue(e.message,'Druckreglerverbindung')}finally{connecting=false;ui()}
}
async function prepareController(stop=false){
 if(busy||connecting||sensorConnecting||!selectedPort||!addressedMode()||window.ELMOS_BETA.otherBusy('cal'))return;
 connecting=true;ui();
 try{const info=await inspectController(selectedPort,{stop});const known=window.ELMOS_AUTO_CAL?.rememberedDpi?.();if(known?.port===selectedPort&&known.identity&&String(info.id).trim()!==String(known.identity).trim())throw Error('DPI-Identität geändert; Gerät manuell auswählen.');showController(info)}
 catch(e){controllerInfo=null;$('acLive').textContent='— bar';status('DPI Status nicht bestätigt: '+e.message+' · Druck extern prüfen.');showIssue(e.message,'Druckreglerstatus')}
 finally{connecting=false;ui()}
}
async function connectAndRun(){
 if(busy||!enabled||connecting||sensorConnecting||benchRestoreRunning||semiHeld)return;
 const blocker=startBlocker();if(blocker){status(blocker);showIssue(blocker,'Startprüfung');$('acStartHint').textContent='Start nicht möglich: '+blocker;return}
 if(thermalSelection()){openClimateCalibration();return}
 let p,session,draftToken;try{p=settings();draftToken=api().autoDraftInfo()?.token||null;if(draftToken&&draftToken!==approvedDraftToken)throw Error('Entwurf zuerst bestätigen');if(!selectedPort||selectedProfile!==serialProfile())throw Error('Druckregler zuerst verbinden');if(p.addressed&&!controllerReady(controllerInfo,p.pressureTol))throw Error('Regler-Aus und Druck nahe null zuerst bestätigen');session=api()?.autoSession?.();if(!session?.chip||!session.uid||session.demo)throw Error('Realen Sensoradapter zuerst separat verbinden');const state=api().state();if(state.points.length||state.calStaged||state.nvmDone||state.connectionBusy)throw Error('Neuen freien Sensor anschliessen; bestehende Kalibrierung zuerst abschliessen');if(!navigator.serial||!window.isSecureContext)throw Error('Web Serial benötigt Chrome/Edge über HTTPS')}catch(e){status(e.message);return}
 record={schema:'elmos-auto-calibration-beta5',mode:semiMode?'semi-guided':'automatic',startedAt:new Date().toISOString(),settings:p,session,trace:[],dropped:0,results:[],status:'running',nvmWritten:false};seq=0;aborted=false;busy=true;issue=null;drawIssue();phase='';phaseStates={};pressureTrace=[];adcTrace=[];trials=[];heldTarget=null;initialPassiveZero=false;targetPressure=lastActual=lastStable=null;runStarted=Date.now();setPhase('prepare','Geräte und Sicherung prüfen');drawGraphs();ui();let port=null;
 try{
  if(semiMode){startSemi(p);semiStep(2)}
  status('Sensor und Druckregler parallel vorbereiten');
  port=selectedPort;if(api()?.isSensorPort(port)||port.readable||port.writable)throw Error('Sensorport oder belegter Port gewählt');
  window.ELMOS_AUTO_CAL.reservePressurePort(port);
  // Start both independent ports immediately. Keep pressure at zero until
  // device identity, session and NVM prerequisites have been confirmed.
  const startup=await Promise.allSettled([
   (async()=>{transport=new (P().Transport)(port,{baudRate:p.baudRate,dataBits:p.dataBits,parity:p.parity,stopBits:p.stopBits,flowControl:p.flowControl},log);await transport.open({addressedStartup:p.addressed});driver=makeDriver(transport,p.device,p.term,p.addressed);record.controller=await driver.init(p.max);log('controller',record.controller);const expected=window.ELMOS_AUTO_CAL?.rememberedDpi?.()?.identity;if(p.addressed&&expected&&String(record.controller.id).trim()!==String(expected).trim())throw Error('DPI-Identität geändert');record.initialVent=typeof driver.confirmOffZero==='function'?await driver.confirmOffZero(p.pressureTol):null;if(!record.initialVent)record.initialVent=await driver.vent(p.timeout*1000,p.pressureTol);if(Math.abs(record.initialVent.bar)>p.pressureTol)throw Error('Druckfreiheit nicht bestätigt');})(),
   (async()=>{await api().autoBeginRun(session);record.livePaused=true;check();const archived=await api().autoArchiveDraft(session,draftToken);if(archived){record.previousDraft=archived;log('previous-draft-archived',{uid:archived.uid,archiveKey:archived.archiveKey});}check();record.backup=await api().autoBackup(session,{reuseSessionImage:!p.programNvm});log('nvm-backup',{reused:!!record.backup.reused,sessionImageOnly:!!record.backup.sessionImageOnly,checkedIndices:record.backup.checkedIndices})})()
  ]);
  const failedStartup=startup.find(x=>x.status==='rejected');if(failedStartup)throw failedStartup.reason;
  check();if(!record.initialVent){status('Druckfreiheit herstellen');record.initialVent=await driver.vent(p.timeout*1000,p.pressureTol);}
  if(Math.abs(record.initialVent.bar)>p.pressureTol)throw Error('Druckfreiheit nicht bestätigt');
  initialPassiveZero=!!(p.addressed&&record.initialVent.controllerOff&&record.initialVent.zeroReached&&typeof driver.preparePassiveZero==='function');check();
  const originalMode=(record.backup.words[16]>>9)&7;await api().autoCheckOutput(session,p.output,p.programNvm);if(p.programNvm&&p.output==='keep'&&[1,2,3].includes(originalMode))throw Error('Für dauerhaften Analogabgleich ratiometrischen Ausgang ausdrücklich wählen. Keine NVM-Änderung.');
  setPhase('afe','Brückenhub und Verstärkung ermitteln');
  if(p.svdd!=='keep'){check();status('Gewählte Brückenspannung im RAM einstellen und rücklesen');await api().autoSetSupply(session,Number(p.svdd));check();log('svdd-selected',p.svdd)}
  if(p.filter!=='keep'){check();status('Gewählten ADC-Tiefpass im RAM einstellen und rücklesen');await api().autoSetFilter(session,Number(p.filter));check();log('filter-selected',p.filter)}
  const afe=await optimize(p,session);
  // Use measured endpoint references. The existing SSC fit uses endpoints as
  // its calibrated range, so report the actual range separately from nominal FS.
  const lo=afe.low.reference,hi=afe.high.reference;
  if(hi-lo<=0||Math.abs(lo-p.min)>p.pressureTol||Math.abs(hi-p.max)>p.pressureTol)throw Error('Referenzendpunkte ausserhalb Toleranz');
  record.calibratedRange={lo,hi,nominalMin:p.min,nominalMax:p.max};
  const extraPoints=Array.from({length:p.pressureCount-2},(_,j)=>({pressure:Number((lo+(hi-lo)*(j+1)/(p.pressureCount-1)).toFixed(6)),temperature:p.temp,target:p.min+p.span*(j+1)/(p.pressureCount-1)}));
  await api().autoSetPlan(session,{lo,hi,extraPoints,temp:p.temp,limit:p.limit,samples:p.samples,tolerance:p.tol,count:p.count,output:p.output,vdd:p.vdd,s0:p.s0,s1:p.s1,userId:p.userId,clipMode:p.clipMode,clipLow:p.clipLow,clipHigh:p.clipHigh});
  setPhase('capture','Kalibrierpunkte aufnehmen');record.calibration=[];
  const capturePath=[['lo',p.min,lo],...extraPoints.map((pt,j)=>[j+1,pt.target,pt.pressure]),['hi',p.max,hi]];if(p.fastDirection&&heldTarget===p.max)capturePath.reverse();
  for(const [which,target,ref] of capturePath){
   if(semiMounted)semiStep(4,{point:typeof which==='number'?'extra'+which:which});
   const point=await bracket(p,session,target,()=>typeof which==='number'?api().autoCaptureExtra(session,which):api().autoCapture(session,which));
   if(Math.abs(point.reference-ref)>p.pressureTol)throw Error('Referenz seit Endpunktbestimmung verändert; Messung wiederholen');
   record.calibration.push({which,target,configuredReference:ref,...point});if(semiMounted)semiStep(4,{point:typeof which==='number'?'extra'+which:which});
  }
  setPhase('fit','Koeffizienten berechnen und RAM prüfen');check();
  const points=p.fastDirection&&['3','5'].includes(p.curve)&&heldTarget===p.max?[...p.path].reverse():p.path;
  status('DSP berechnen · ersten Prüfpunkt parallel vorbereiten');const firstTarget=pressureAtPercent(p.min,p.max,points[0]);
  const fitTasks=await Promise.allSettled([api().autoFitRam(session,{autoReduceDsp:true,check,onDspRetry:({requested,limit,maxCoefficient})=>{record.dspCorrection={requested,limit,maxCoefficient};log('dsp-limit-auto-correction',record.dspCorrection);if(semiMounted)semiStep(5,{syncPlan:true});status('DSP-Endwert automatisch von ±'+fmt(requested)+' auf ±'+fmt(limit)+' Digits angepasst · neu berechnen und prüfen');}}),(async()=>{const sample=await stableAt(p,firstTarget);return {sample,at:Date.now()}})()]);const fitError=fitTasks.find(x=>x.status==='rejected');if(fitError)throw fitError.reason;record.fit=fitTasks[0].value;const firstPrepared=fitTasks[1].value;check();
  setPhase('verify','Unabhängige Nachmessung');record.ramVerificationPath=points.slice();log('ram-verification-plan',{points});const seen=new Map();
  for(let slot=0;slot<points.length;slot++){
   const percent=points[slot],target=pressureAtPercent(p.min,p.max,percent);phaseDetail='Prüfpunkt '+(slot+1)+' / '+points.length+' · '+percent+' %';drawProcess();
   const st=slot===0&&target===firstTarget&&Date.now()-firstPrepared.at<=1500?firstPrepared.sample:await stableAt(p,target),reference=st.bar;if(slot===0&&st===firstPrepared.sample)log('parallel-first-point-used',{target,ageMs:Date.now()-firstPrepared.at});
   // Existing verification accepts only points within the actual calibrated span.
   const verifyRef=Math.max(lo,Math.min(hi,reference));
   check();let result,verificationError=null;
   const repeated=seen.has(percent);if(!repeated){const independentSlot=seen.size;seen.set(percent,independentSlot);try{result=await api().autoVerify(session,independentSlot,verifyRef,p.temp)}catch(e){verificationError=e.message;log('verify-error',verificationError)}}
   const raw=Number.isFinite(result?.actual)&&Number.isInteger(result?.statusSync)?{dsp:result.actual,status:result.statusSync,adc:null}:await readSensor(session);const after=await driver.read();pressureSample(after);log('pressure-after-ssc',after);
   if(!after.inLimits||Math.abs(after.bar-reference)>p.pressureTol||Math.abs(after.bar-target)>p.pressureTol)throw Error('Druck während Nachmessung instabil');
   const measured=(reference+after.bar)/2,dsp=Number.isFinite(result?.actual)?result.actual:raw.dsp,limit=record.fit.outputLimit;
   const indicated=lo+(dsp+limit)/(2*limit)*(hi-lo),errorBar=indicated-measured,errorFs=errorBar/p.span*100;
   const row={percent,target,reference:measured,indicated,errorBar,errorFs,stabilizationMs:st.stabilizationMs,dsp,adc:raw.adc,status:raw.status,verificationError,pass:!verificationError&&Number.isFinite(dsp)&&!!(raw.status&0x0008)&&!(raw.status&0x0400)&&Math.abs(errorBar)<=p.tol};record.results.push(row);resultTable();
   if(!row.pass)log('failed-point',row);
  }
  record.status=record.results.every(x=>x.pass)?'ram-verified':'verification-failed';
  if(record.status==='ram-verified'&&p.programNvm){
   if(semiMounted)semiStep(7);status('Ausgang vorbereiten und parallel Druck entlasten');check();heldTarget=null;initialPassiveZero=false;
   const beforeWrite=await Promise.allSettled([api().autoStageOutput(session,p.output),(async()=>{record.preWriteVent=typeof driver.confirmOffZero==='function'?await driver.confirmOffZero(p.pressureTol):null;if(!record.preWriteVent)record.preWriteVent=await driver.vent(p.timeout*1000,p.pressureTol);if(Math.abs(record.preWriteVent.bar)>p.pressureTol)throw Error('Druckfreiheit vor NVM nicht bestätigt')})()]);const preError=beforeWrite.find(x=>x.status==='rejected');if(preError)throw preError.reason;check();
   if(semiMounted){log('guided-alarms-skipped','Bestehende Alarme bleiben unverändert');}
   setPhase('nvm','NVM speichern und Neustart prüfen');
   check();if(!record.preWriteVent||Math.abs(record.preWriteVent.bar)>p.pressureTol)throw Error('Druckfreiheit vor NVM nicht bestätigt');
   status('NVM mit bestehenden Schutzprüfungen programmieren');record.nvmWritten='pending-or-uncertain';record.nvm=await api().autoProgramNvm(session);record.nvmWritten=true;record.status='nvm-verified';
   if(aborted)throw Error('Abbruch nach NVM-Schreiben; Neustartprüfung offen');
   status('Sensor neu starten und NVM rücklesen');record.postBoot=await api().autoPostBoot(session);const bootSession=api().autoSession();if(bootSession.uid!==session.uid)throw Error('Andere UID nach Neustart');record.initialSession=record.session;record.session=bootSession;session=bootSession;
   record.ramResults=record.results.slice();record.results=[];
   const postPoints=p.postBootMode==='full'?p.path:p.postBootMode==='three'?[0,50,100]:[0];record.postBootPath=postPoints.slice();record.postBootScope=p.postBootMode;log('postboot-plan',{points:postPoints,fullRamVerification:points});
   initialPassiveZero=!!(p.addressed&&record.preWriteVent?.controllerOff&&record.preWriteVent?.zeroReached);if(semiMounted&&postPoints.length>1){semiStep(6);window.ELMOS_GUIDED?.autoPostBootResults?.([],p.tol,postPoints.length);}
   for(const percent of postPoints){status('Nach Neustart · Prüfpunkt '+(record.results.length+1)+' / '+postPoints.length+' · '+percent+' %');const target=pressureAtPercent(p.min,p.max,percent);const measured=await bracket(p,session,target,()=>readSensor(session));const raw=measured.value,dsp=raw.dsp,limit=record.fit.outputLimit;const indicated=lo+(dsp+limit)/(2*limit)*(hi-lo),errorBar=indicated-measured.reference,errorFs=100*errorBar/p.span;const row={percent,target,reference:measured.reference,indicated,errorBar,errorFs,stabilizationMs:measured.stabilizationMs,dsp,adc:raw.adc,status:raw.status,pass:!!(raw.status&0x0008)&&!(raw.status&0x0400)&&Math.abs(errorBar)<=p.tol,phase:'post-boot'};record.results.push(row);if(semiMounted&&postPoints.length>1)window.ELMOS_GUIDED?.autoPostBootResults?.(record.results,p.tol,postPoints.length);resultTable()}
   record.status=record.results.every(x=>x.pass)?'nvm-and-postboot-verified':'postboot-verification-failed';
   if(p.autoId&&p.userId!==null&&record.status==='nvm-and-postboot-verified'){const next=nextId(p.userId,true);if(next!==null){$('acUserId').value=String(next);try{localStorage.setItem('elmos-auto-next-id-v1',String(next))}catch(_){}record.nextSensorId=next}else{ $('acUserId').value='';try{localStorage.removeItem('elmos-auto-next-id-v1')}catch(_){}record.idExhausted=true}}
  }
 }catch(e){record.status=aborted?'aborted':'failed';record.error=e.message;record.failedBeforeHardware=!transport&&!record.livePaused;log('failure-context',{failedBeforeHardware:record.failedBeforeHardware,semiMounted,phase});if(phase)phaseStates[phase]='failed';showIssue(e.message,'Abgleich');log('error',{message:e.message,stack:e.stack})}
 finally{
  if(record.status==='verification-failed'||record.status==='postboot-verification-failed'){phaseStates[phase]='failed';showIssue('Nachmessung ausserhalb Toleranz','Abgleich')}
  const restoreAfe=phase==='afe'&&!record.afe&&record.nvmWritten===false&&record.afeSearch?.original;
   setPhase('finish',record.failedBeforeHardware?'Start abgebrochen · kein Druckzyklus gestartet':'Druckabbau und Abschluss');heldTarget=null;
  if(driver?.verified){try{status('Druck entlasten');record.finalVent=typeof driver.confirmOffZero==='function'?await driver.confirmOffZero(p.pressureTol):null;if(!record.finalVent)record.finalVent=await driver.vent(p.timeout*1000,p.pressureTol);if(Math.abs(record.finalVent.bar)>p.pressureTol)throw Error('Restdruck ausserhalb Toleranz')}catch(e){record.ventError=e.message;record.status='pressure-unknown';log('vent-error',e.message)}}
  if(restoreAfe&&record.finalVent&&!record.ventError){
    try{const now=api()?.autoSession?.();if(!now?.chip||now.uid!==session.uid||now.session!==session.session)throw Error('Sensorverbindung geändert');const restored=await api().autoSetGain(session,restoreAfe);if(!ELMOS_AUTO_AFE_MODEL.same(restored,restoreAfe))throw Error('AFE-Rücklesung abweichend');record.afeRestored=true;log('afe-restored',restored)}
    catch(e){record.afeRestored=false;record.afeRestoreError=e.message;log('afe-restore-error',e.message);showIssue('Ursprüngliche AFE nicht bestätigt: '+e.message,'Abschluss')}
   }
   if(driver?.cleanup&&!record.ventError){try{await driver.cleanup()}catch(e){log('controller-cleanup-error',e.message)}}
  if(transport){try{await transport.close()}catch(e){record.closeError=e.message;log('close-error',e.message)}}
  if(record.livePaused){try{record.sensorCommunication=api().autoCommunicationDebug();api().autoEndRun()}catch(e){log('sensor-release-error',e.message);try{api().autoEndRun()}catch(_){}}}
  if(p.addressed&&transport){controllerInfo=null;if(record.finalVent?.controllerOff&&Number.isFinite(record.finalVent.bar)&&!record.ventError&&!record.closeError&&record.controller?.id){controllerInfo={id:record.controller.id,state:record.finalVent.state,bar:record.finalVent.bar};$('acConnection').textContent='Erkannt: '+controllerInfo.id+' · Regler aus';$('acLive').textContent=fmt(controllerInfo.bar,3)+' bar'}}driver=null;transport=null;record.finishedAt=new Date().toISOString();try{if(window.ELMOS_ARCHIVE?.active)await window.ELMOS_ARCHIVE.event('automatic_calibration_summary',{status:record.status,nvmWritten:record.nvmWritten,controller:record.controller,settings:record.settings,calibratedRange:record.calibratedRange,afe:record.afe,results:record.results,ramResults:record.ramResults,postBoot:record.postBoot,error:record.error,ventError:record.ventError});}catch(e){record.archiveError=e.message;log('archive-error',e.message)}if(record.ventError||record.closeError){phaseStates.finish='failed';showIssue(record.ventError||record.closeError,'Abschluss')}else phaseStates.finish='done';busy=false;resultTable();drawGraphs();finishSemi();status('Ergebnis: '+record.status+(record.error?' · '+record.error:'')+(record.ventError?' · DRUCKZUSTAND NICHT BESTÄTIGT: '+record.ventError:'')+' · NVM: '+(record.nvmWritten===true?'geschrieben und rückgelesen':record.nvmWritten?'Schreibzustand unklar – nicht erneut programmieren':'unverändert')+'. Druckfreiheit vor Sensorwechsel unabhängig prüfen.');
 }
}
function exportDebug(){{const data={record,issue,phase,phaseStates,sensorCommunication:api()?.autoCommunicationDebug?.(),missingApi:missingApi(api(),$('acNvm').checked),sensor:api()?.autoSession?.(),controller:controllerInfo,pressureTrace,adcTrace,trials,version:document.body.dataset.appVersion};const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.download='ELMOS_AUTO_DEBUG.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}}
function printReport(){
 if(!record?.results?.length)return;const w=window.open('','_blank');if(!w){status('Druckfenster blockiert');return}
 const d=w.document;d.title='Automatisiertes Abgleichprotokoll';const css=d.createElement('style');css.textContent='body{font:13px system-ui;margin:32px;color:#183047}h1{font-size:23px}h2{font-size:16px;margin-top:24px}table{border-collapse:collapse;width:100%;font-size:11px}td,th{border-bottom:1px solid #bac8d2;padding:7px;text-align:right}td:first-child,th:first-child{text-align:left}p{line-height:1.5}';d.head.append(css);
 const add=(tag,text)=>{const x=d.createElement(tag);x.textContent=text;d.body.append(x)};
 add('h1','Automatisiertes Abgleichprotokoll · ELMOS E703.11');
 add('p','Beta 5 · '+record.startedAt+' · Sensor-UID '+record.session.uid+' · '+record.status+' · NVM: '+String(record.nvmWritten));
 add('p','Druckregler: '+(record.controller?.id||'nicht bestätigt')+' · Nenndruck: '+record.settings.min+' bis '+record.settings.max+' bar rel. · Kalibrierbereich: '+fmt(record.calibratedRange?.lo,6)+' bis '+fmt(record.calibratedRange?.hi,6)+' bar · Temperaturreferenz '+record.settings.temp+' °C (vorgegeben)');
 add('h2','AFE / DSP');add('p',$('acSummary').textContent+' · DSP-Endwert ±'+(record.fit?.outputLimit??'—')+' Digits · SVDD-Code '+(record.afe?.svddCode??'—'));add('p','Sensor-ID '+(record.settings.userId??'bestehend')+' · Ausgang '+record.settings.output+(record.settings.output==='analog'?' · Soll '+record.settings.s0+'–'+record.settings.s1+' V bei VDD '+record.settings.vdd+' V':''));if(record.calibration?.length){add('h2','Kalibrierpunkte');for(const pt of record.calibration)add('p',pt.which+' · Referenz '+fmt(pt.configuredReference,6)+' bar · nachgemessen '+fmt(pt.reference,6)+' bar · ADC_S '+fmt(pt.value?.adc_s,1)+' Digits')}
 add('h2','Nachmessung · interner DSP, keine externe Spannungsmessung');if(record.postBootPath)add('p','RAM: vollständige gewählte Druckkurve · Neustart: '+(record.postBootScope==='zero'?'Funktionsprüfung bei 0 bar':record.postBootPath.join(' / ')+' % FS')+' · NVM-Rücklesung und Neustartprüfung separat.');d.body.append(d.importNode($('acTable'),true));
 add('p','Toleranz ±'+record.settings.tolPct+' % FS · Druckstabilität ±'+record.settings.pressureTolPct+' % FS · zusätzliche Haltezeit '+record.settings.hold+' s ('+(record.settings.stabilityMode==='device'?'DPI In-Limits':'zusätzliche Haltezeit')+')');
 add('p','Endstatus: '+(record.ventError||record.error||record.status)+' · Druckfreiheit unabhängig prüfen. NVM: '+String(record.nvmWritten)+' · Neustartprüfung: '+(record.postBoot?.verified?'bestätigt':'nicht bestätigt')+'.');
 const b=d.createElement('button');b.textContent='Drucken / als PDF speichern';b.onclick=()=>{b.style.display='none';w.print();b.style.display=''};d.body.append(b)
}
async function prepareSemiSwap(){
 if(semiSwapBusy||!window.ELMOS_AUTO_RUN.canNextSemi())return;
 semiSwapBusy=true;const previousUid=record.session.uid;try{
  await api().prepareNextSensor(window.ELMOS_GUIDED?.planForPreset?.());
  if(!window.ELMOS_GUIDED.resetForHome())throw Error('Geführte Ansicht konnte nicht zurückgesetzt werden');
  semiSwap={previousUid,message:'Fertigen Sensor abstecken, nächsten Sensor anschliessen und bestätigen. Profil und DPI-Zuordnung bleiben erhalten.'};
  openDialog();if($('acDialog').hidden)throw Error('Automatikansicht konnte nicht geöffnet werden');
 }catch(e){showIssue(e.message,'Sensorwechsel');drawSemi();}finally{semiSwapBusy=false;ui();}
}
async function connectSemiSwap(){
 if(!semiSwap||semiSwapBusy||busy)return;semiSwapBusy=true;ui();const swap=semiSwap;
 try{await api().connectNextSensor(false);const s=api().autoSession();if(!s?.chip||!s.uid)throw Error('Neuer Sensor nicht erkannt');if(s.uid===swap.previousUid&&!window.confirm('Gleiche UID wie zuvor. Diesen Sensor erneut abgleichen?'))throw Error('Bitte nächsten Sensor anschliessen');semiSwap=null;issue=null;drawIssue();status('Sensor '+s.uid+' bereit · Profil bestätigen und Automatik starten');}
 catch(e){swap.message=e.message;semiSwap=swap;}finally{semiSwapBusy=false;ui();if(!semiSwap)void restoreBenchConnections();}
}
function openDialog(){if(!enabled||window.ELMOS_BETA.otherBusy('cal')||semiHeld||busy||connecting||sensorConnecting){window.alert('Autoabgleich momentan nicht verfügbar: '+(semiHeld?'Vorherigen Abgleich sicher abschliessen oder manuell übernehmen.':'Laufenden Vorgang zuerst abschliessen.'));return;}try{benchRetryCount=0;benchRetryAt=0;benchManualDisconnect=false;semiMode=true;semiMounted=false;semiHandover=false;$('acSemiBar')?.remove();api()?.closeSettings?.();const d=$('acDialog');d.querySelector('h1').textContent='Automatischer Sensorabgleich';$('acStart').textContent='Autoabgleich starten';compactMode(semiMode);if(!semiSwap)compact?.loadDefault?.();setExtras(false);d.hidden=false;d.setAttribute('open','');document.body.classList.add('ac-page-active');document.title=d.querySelector('h1').textContent;history.replaceState(history.state,'',location.pathname+location.search+'#auto-calibration');window.scrollTo(0,0);render();ui();
 void restoreBenchConnections();
 }catch(e){console.error('Autoabgleich öffnen',e);window.alert('Autoabgleich konnte nicht geöffnet werden: '+e.message);}
}
let benchRestoreRunning=false,benchRestoreAgain=false,benchRetryAt=0,benchRetryCount=0,benchManualDisconnect=false;
async function restoreBenchConnections(){
 if(benchRestoreRunning){benchRestoreAgain=true;return}
 if(busy||connecting||sensorConnecting||semiHeld||semiSwap||$('acDialog')?.hidden||window.ELMOS_BETA.otherBusy('cal')||record?.ventError||record?.closeError||record?.nvmWritten==='pending-or-uncertain')return;
 benchRestoreRunning=true;ui();
 try{
  const s=api()?.state?.();if(s?.preferredTransport)$('acSensorTransport').value=s.preferredTransport;if(s?.iface)$('acSensorInterface').value=s.iface;if(s?.adapter)$('acSensorAdapter').value=s.adapterAuto?'auto':s.adapter;
  if(s?.chip&&s.uid&&s.usbReady){$('acSensorMessage').textContent='Bestehende Sensorverbindung übernommen';if(issue?.source==='Sensorverbindung'){issue=null;drawIssue();}}
  const saved=benchManualDisconnect?null:await window.ELMOS_AUTO_CAL?.restoreDpi?.();
  if($('acDialog').hidden||busy||semiHeld)return;
  if(saved&&$('acDevice').querySelector('option[value="dpi"]')){
   $('acDevice').value='dpi';$('acProtocol').value='addressed';
   for(const [id,key] of Object.entries({acBaud:'baudRate',acBits:'dataBits',acParity:'parity',acStop:'stopBits',acFlow:'flowControl'}))if(saved.settings[key]!=null)$(id).value=String(saved.settings[key]);
   // Same selected device: refresh read-only proof, without resetting assignment.
   if(selectedPort===saved.port&&selectedProfile===serialProfile())await prepareController(false);
   else await selectController(saved);
  }else if(addressedMode()&&!selectedPort){$('acConnection').textContent='Kein eindeutig zugeordneter DPI-Port · einmal manuell verbinden';}
  if($('acDialog').hidden||busy||semiHeld)return;
  const ss=api()?.autoSession?.(),state=api()?.state?.();
  if(ss?.chip&&ss.uid&&state?.usbReady){$('acSensorMessage').textContent='Bestehende Sensorverbindung übernommen';if(issue?.source==='Sensorverbindung'){issue=null;drawIssue()}return;}
  if(selectedPort&&addressedMode()&&!controllerReady(controllerInfo,preparationTolerance()))return;
  // No picker or guessed COM port. Use only the confirmed shared sensor role.
  sensorConnecting=true;ui();$('acSensorMessage').textContent='Bekannten Programmer automatisch verbinden …';
  try{const result=await api().autoEnsureSensor();$('acSensorMessage').textContent='Sensor erkannt · '+result.uid;}
  catch(e){$('acSensorMessage').textContent=e.message;}
  finally{sensorConnecting=false;ui()}
 }catch(e){status('Automatische Verbindungsprüfung: '+e.message)}
 finally{benchRestoreRunning=false;benchRetryAt=Date.now()+Math.min(30000,3000*++benchRetryCount);ui();if(benchRestoreAgain){benchRestoreAgain=false;void restoreBenchConnections();}}
}

function closePage(){
 if(busy||connecting||sensorConnecting||benchRestoreRunning||semiSwapBusy||semiHeld||api()?.state?.()?.connectionBusy)return;
 if((record?.ventError||record?.closeError)&&!window.confirm('Druck extern sicher entlastet, Regler aus und Verbindung geklärt?'))return;
 if(semiSwap)semiSwap=null;
 benchRestoreAgain=false;benchRetryAt=0;
 setExtras(false);compactOpen(null);const d=$('acDialog');d.hidden=true;d.removeAttribute('open');document.body.classList.remove('ac-page-active');
 if(location.hash==='#auto-calibration')history.replaceState(history.state,'',location.pathname+location.search);
 document.title='ELMOS E703.11 – Kalibrierassistent';window.scrollTo(0,0);
 // Return to the existing guided workspace, not a second independent navigation flow.
 // A pending calibration must never be discarded by the setup Home button.
 if(window.ELMOS_HOME_NAVIGATION?.requestHome)window.ELMOS_HOME_NAVIGATION.requestHome();
 else{const g=window.ELMOS_GUIDED;if(g&&!g.isOpen?.())g.open?.();}
 api()?.refresh?.();
}
function setExtras(open){
 const el=$('acExtras'),b=$('acExtrasToggle');if(!el||!b)return;
 el.hidden=!open;b.setAttribute('aria-expanded',String(open));
 if(!open){$('acExtraPlanList').hidden=true;$('acExtraPlan').setAttribute('aria-expanded','false')}
}
function showExtraConnection(which){
 setExtras(false);
 if(semiMode){
  const gear=$('acTopConnections').children[which].querySelector('.acc-connection-options');
  if(gear&&gear.getAttribute('aria-expanded')!=='true')gear.click();
 }else{
  const section=$('acDialog').querySelector(which===0?'.ac-overview':'.ac-run');
  if(section){section.querySelector('details')?.setAttribute('open','');section.scrollIntoView({block:'nearest'})}
 }
}
function setupHeaderActions(){
 const root=$('acDialog');
 $('acExtrasToggle').onclick=()=>setExtras($('acExtras').hidden);
 $('acExtraSensor').onclick=()=>showExtraConnection(0);
 $('acExtraPressure').onclick=()=>showExtraConnection(1);
 $('acExtraPlan').onclick=()=>{
  const list=$('acExtraPlanList'),open=list.hidden;
  if(open){list.replaceChildren(...Array.from($('acPlan').children,el=>el.cloneNode(true)));if(!list.children.length){const li=document.createElement('li');li.textContent='Abgleichparameter zuerst prüfen.';list.append(li)}}
  list.hidden=!open;$('acExtraPlan').setAttribute('aria-expanded',String(open));
 };
 $('acExtraDebug').onclick=()=>{setExtras(false);exportDebug()};
 document.addEventListener('pointerdown',e=>{if(!root.hidden&&!$('acExtras').hidden&&!e.target.closest?.('.ac-extras-wrap'))setExtras(false)});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!root.hidden&&!$('acExtras').hidden){setExtras(false);$('acExtrasToggle').focus()}});
 const info=document.createElement('p');info.id='acConnectedSensorInfo';info.className='muted small';info.hidden=true;$('acSensor').after(info);
}

let compact=null;
function openClimateCalibration(){
 if(busy||connecting||sensorConnecting||benchRestoreRunning||semiHeld||semiSwap||semiSwapBusy||window.ELMOS_BETA.otherBusy('cal'))return;
 if(!window.ELMOS_BETA.climate('calibrate','combined')||!window.ELMOS_CLIMATE?.open){status('CTS und Temperatur-/kombinierten Abgleich in den Beta-Einstellungen aktivieren.');return}
 if(record?.ventError||record?.closeError||record?.nvmWritten==='pending-or-uncertain'){status('Vorherigen Druck-/NVM-Fehler zuerst klären.');return}
 if(number('acMin')!==0){status('Kombinierter CTS-Abgleich unterstützt aktuell nur 0 bar als untere Druckgrenze.');return}
 let m,temps,verifyTemps;try{syncDigitalOutput();if($('acOutput').value==='i2c')digitalDspLimit($('acDigitalLow').value.trim()===''?NaN:Number($('acDigitalLow').value));m=currentMeasurement();temps=selectedTemperatures(m);verifyTemps=verificationTemperatures(temps,$('acVerifyTemps').value);if(!(number('acVerifyTempError')>0))throw Error('Positive Temperatur-Prüftoleranz eingeben')}catch(e){status(e.message);showIssue(e.message,'Startprüfung');return}
 const profile={measurement:m,temps,verifyTemps,verifyCurve:$('acCount').value,temperatureError:number('acVerifyTempError'),tempTol:number('acTempTolerance'),tempHold:number('acTempHold'),tempSoak:number('acTempSoak'),span:number('acMax'),temp:number('acTemp'),samples:number('acSamples'),limit:number('acLimit'),output:$('acOutput').value,digitalLow:number('acDigitalLow'),pressureError:number('acTol'),pressureTol:number('acPressureTol'),pressureHold:Math.max(1,number('acHold')),pressureTimeout:number('acTimeout'),device:$('acDevice').value,baudRate:number('acBaud'),dataBits:number('acBits'),parity:$('acParity').value,stopBits:number('acStop'),flowControl:$('acFlow').value,term:$('acTerm').value,addressed:addressedMode(),port:selectedProfile===serialProfile()?selectedPort:null};
 if(!window.ELMOS_CLIMATE.open('calibrate','combined',profile)){status('CTS-Dialog konnte nicht geöffnet werden. Laufenden Vorgang und Beta-Einstellungen prüfen.');showIssue('CTS-Dialog konnte nicht geöffnet werden.','Startprüfung');}
}
function setupCompact(){
 const d=$('acDialog'), root=document.createElement('section');root.id='acCompact';root.hidden=true;
 root.innerHTML='<div class="acc-head"><div><h3>Abgleicheinstellungen</h3><small id="accPresetName">1-bar-Testprofil</small></div><button type="button" id="accPresetToggle">▤ Presets ▾</button></div><div id="accPresets" hidden><div class="acc-preset-row"><label>Vorlage laden<select id="accPresetSelect"></select></label><button type="button" id="accLoad">Laden</button><label>Vorlage speichern<input id="accPresetInput" maxlength="80" placeholder="Vorlagenname"></label><button type="button" id="accSave">Speichern</button><button type="button" id="accDelete">Löschen</button></div><small id="accPresetMessage" role="status"></small></div><div id="accTiles" class="acc-tiles"></div><div id="accEditor" class="acc-editor" hidden><div class="acc-head"><h3 id="accEditorTitle"></h3><button type="button" id="accEditorClose">Fertig ✓</button></div></div><div class="acc-summary"><div class="acc-head"><h3>Gesamtübersicht · geplanter Abgleich</h3><small>Sensor-Sollwerte · keine Messresultate</small></div><div id="accSummary" class="acc-summary-grid"></div></div>';
 d.insertBefore(root,$('acStartPanel'));
 const defs=[
 ['measurement','Messung','◉',['acMin','acMax','acTemp']],
 ['afe','Brücke & AFE','ϟ',['acFastAfe']],
 ['filter','ADC-Tiefpass','∿',[]],
 ['stability','Messstabilität','⌁',['acSamples','acPressureTol','acStabilityMode','acHold','acTimeout','acFastDirection']],
 ['output','DSP & Ausgang','↗',['acLimit','acOutput','acDigitalLow','acAnalogFields']],
 ['verify','Nachmessung','✓',['acCount','acTol']],
 ['nvm','NVM & Neustart','▣',['acNvm','acPostBootMode']],
 ['id','Sensor-ID','#',['acUserId','acAutoId']]
 ];
 const fields=[],groups={};const editor=$('accEditor');
 for(const [key,title,icon,ids] of defs){
  const b=document.createElement('button');b.type='button';b.className='acc-tile';b.dataset.group=key;
  const name=document.createElement('strong');name.textContent=icon+'  '+title;const value=document.createElement('small');value.id='accValue-'+key;
  b.append(name,value);b.onclick=()=>compactOpen(key);$('accTiles').append(b);
  const panel=document.createElement('div');panel.className='acc-fields';panel.hidden=true;editor.append(panel);groups[key]={panel,b,title};
  for(const id of ids){const node=id==='acAnalogFields'?$(id):$(id).closest('label');const placeholder=document.createComment('compact '+id);node.before(placeholder);fields.push({node,placeholder,panel})}
 }
 const measure=groups.measurement.panel;
 const controls=document.createElement('div');controls.className='acc-fields';controls.style.gridColumn='1/-1';
 controls.innerHTML='<label>Abgleichverfahren<select id="acMeasureMode"><option value="pressure">Nur Druck · 2–5 Punkte</option><option value="tk0">TK0 · 3 Punkte (CTS)</option><option value="tke">TK0 + TKE · 4 Punkte (CTS)</option><option value="temperature">Mit Temperatur · 6 Punkte (CTS)</option><option value="custom">Individuell · Druck + Temperatur (CTS)</option></select></label><label id="acMeasurePressureLabel">Druckstufen<select id="acMeasurePressureCount"><option value="2">2 Druckpunkte · linear</option><option value="3">3 Druckpunkte · quadratisch</option><option value="4">4 Druckpunkte · kubisch</option><option value="5">5 Druckpunkte · kubischer Fit</option></select></label><label id="acMeasureTempLabel">Temperaturstufen<select id="acMeasureTempCount"><option value="2">2 Temperaturen</option><option value="3">3 Temperaturen</option></select></label><label id="acTemp2Label">Temperatur 2 [°C]<input type="number" id="acTemp2" value="50" min="-40" max="125" step="0.1"></label><label id="acTemp3Label">Temperatur 3 [°C]<input type="number" id="acTemp3" value="75" min="-40" max="125" step="0.1"></label><label id="acTempToleranceLabel">Temperaturfenster [°C]<input type="number" id="acTempTolerance" value="0.5" min="0.1" max="5" step="0.1"></label><label id="acTempHoldLabel">Temperatur stabil [s]<input type="number" id="acTempHold" value="60" min="1" max="3600"></label><label id="acTempSoakLabel">Durchwärmzeit [s]<input type="number" id="acTempSoak" value="900" min="0" max="7200"></label><p id="acMeasurePlan" class="acc-help" style="grid-column:1/-1" role="status"></p><button id="acCtsSetup" type="button" style="grid-column:1/-1">CTS / kombinierte Ausführung vorbereiten</button>';
 measure.prepend(controls);
 const verify=groups.verify.panel;
 const verificationFields=document.createElement('div');verificationFields.id='acThermalVerify';verificationFields.className='acc-fields';verificationFields.style.gridColumn='1/-1';
 verificationFields.innerHTML='<label title="Leer: Abgleichtemperaturen in umgekehrter Reihenfolge. Sonst eigene Prüftemperaturen, z. B. -20,25,50,85.">Prüftemperaturen [°C]<input id="acVerifyTemps" placeholder="Abgleichtemperaturen übernehmen"></label><label title="Maximal erlaubte Abweichung des Sensor-Temperaturwerts von der CTS-Referenz.">Temperatur-Prüftoleranz [°C]<input id="acVerifyTempError" type="number" min="0.1" step="0.1" value="1"></label><p id="acVerifyPlan" class="acc-help" style="grid-column:1/-1" role="status"></p>';
 verify.prepend(verificationFields);
 for(const e of verificationFields.querySelectorAll('input'))e.addEventListener('input',()=>{render();ui()});
 const hints={acTemp:'Erster Temperatur-Sollwert für den Abgleich. Bei reinem Druckabgleich Referenztemperatur.',acTemp2:'Zweiter Temperatur-Sollwert für den Abgleich; mindestens 10 °C Abstand zu Temperatur 1.',acTemp3:'Dritter Temperatur-Sollwert für den Abgleich; mindestens 10 °C Abstand zu Temperatur 2.',acTempTolerance:'Zulässige Abweichung vom CTS-Sollwert, z. B. ±0.5 °C. Zusätzlich wird die Schwankung überwacht.',acTempHold:'Die CTS-Temperatur muss während dieser Zeit ununterbrochen stabil im Temperaturfenster liegen.',acTempSoak:'Zusätzliche Zeit im stabilen Temperaturfenster, damit der Prüfling durchwärmt. Verlässt die Temperatur das Fenster, beginnt die Stabilitätszeit erneut.'};
 for(const [id,hint] of Object.entries(hints)){const e=$(id);e.title=hint;e.closest('label').title=hint}

 for(const e of controls.querySelectorAll('input,select'))e.addEventListener('input',()=>{if(e.id==='acMeasureMode'||e.id==='acMeasurePressureCount'||e.id==='acMeasureTempCount'){try{const m=currentMeasurement();if(m.total>4||m.mode==='pressure'&&m.pressureCount>2)$('acNvm').checked=false}catch(_){}}render();ui()});
 $('acCtsSetup').onclick=openClimateCalibration;
 const field=(id,title,options,panel)=>{
  const l=document.createElement('label');l.textContent=title;const s=document.createElement('select');s.id=id;
  for(const [v,t] of options)s.add(new Option(t,v));l.append(s);panel.prepend(l);
  s.onchange=()=>{render();ui()};return s;
 };
 field('acCompactSvdd','Brückenversorgung SVDD',[['keep','Sensorwert beibehalten'],['1','1.6 V'],['2','2.0 V'],['0','2.4 V']],groups.afe.panel);
 field('acCompactFilter','ADC-Tiefpass',[['keep','Sensorprofil beibehalten'],...ELMOS_SETTINGS.filterProfiles.map(([label],i)=>[String(i),label])],groups.filter.panel);
 for(const [key,help] of [['afe','ADC-Zielgrenze ±25’000 Digits. Vorhandene AFE wird nur nach Prüfung beider Endpunkte übernommen. SVDD ist nicht die Ausgangsversorgung.'],['filter','Originale Filterprofile. Änderungen werden erst nach Sicherung im RAM geschrieben und rückgelesen. Unterstützte Firmware erforderlich.'],['measurement','Abgleichverfahren wie im geführten Assistenten wählen. CTS-Verfahren verwenden den separaten, beaufsichtigten Temperaturablauf.'],['verify','Nachmessung über den internen DSP, keine externe Spannungsmessung.'],['nvm','Bestehende Schutzprüfungen und Neustartverifizierung bleiben aktiv.'],['output','Alarm- und Kommunikationsregister bleiben geschützt. VDD ist die Referenz des ratiometrischen Ausgangs.']]){
  const p=document.createElement('p');p.className='acc-help';p.textContent=help;groups[key].panel.append(p);
 }
 const profile=$('acMin').closest('section'),output=$('acOutput').closest('section'),overview=d.querySelector('.ac-overview'),run=d.querySelector('.ac-run');
 const settingsButtons=[['Sensor-Einstellungen',overview],['Druckregler-Einstellungen',run]];
 const connection=$('acTopConnections');
 for(let i=0;i<settingsButtons.length;i++){
  const [title,section]=settingsButtons[i];const b=document.createElement('button');b.type='button';b.className='acc-connection-options';b.textContent='⚙';b.title=title;b.setAttribute('aria-label',title);b.setAttribute('aria-expanded','false');b.hidden=true;
  connection.children[i].append(b);b.onclick=()=>{const open=!section.classList.contains('acc-open');for(const [,el] of settingsButtons)el.classList.remove('acc-open');for(const el of connection.querySelectorAll('.acc-connection-options'))el.setAttribute('aria-expanded','false');section.classList.toggle('acc-open',open);b.setAttribute('aria-expanded',String(open));if(open)section.querySelector('details')?.setAttribute('open','')};
 }
 const ids=[...new Set(defs.flatMap(x=>x[3]).filter(x=>x!=='acAnalogFields'&&x!=='acUserId').concat(['acVdd','acS0','acS1','acClipMode','acClipLow','acClipHigh','acCompactSvdd','acCompactFilter','acMeasureMode','acMeasurePressureCount','acMeasureTempCount','acTemp2','acTemp3','acTempTolerance','acTempHold','acTempSoak','acVerifyTemps','acVerifyTempError']))];
 const snapshot=()=>Object.fromEntries(ids.map(id=>{const e=$(id);return [id,e.type==='checkbox'?e.checked:e.value]}));
 const standardFilter=ELMOS_SETTINGS.filterProfiles.findIndex(([,words])=>words.length===3&&words[0]===0x59A3&&words[1]===0x319A&&words[2]===0x01F4);
 const defaults={...snapshot(),acCompactFilter:standardFilter>=0?String(standardFilter):'keep',acCount:'5',acOutput:'analog',acLimit:'28000',acDigitalLow:'10',acVdd:'5',acS0:'0.5',acS1:'4.5',acClipMode:'on',acClipLow:'0.25',acClipHigh:'4.75',acAutoId:true}, key='elmos-semi-auto-presets-v1';
 let saved={};try{const x=JSON.parse(localStorage.getItem(key)||'{}');if(x&&typeof x==='object'&&!Array.isArray(x))saved=Object.assign(Object.create(null),x)}catch(_){}
 const builtin={'1-bar-Testprofil':defaults,'Digital I²C · 10–90 %':{...defaults,acOutput:'i2c',acLimit:'26214',acDigitalLow:'10'},'Schnellprofil · 3 Prüfpunkte':{...defaults,acCount:'3',acHold:'1',acStabilityMode:'device',acPostBootMode:'zero',acFastAfe:true,acFastDirection:true}};
 let activeName='1-bar-Testprofil',activeSnapshot=JSON.stringify(defaults);
 const list=()=>{const s=$('accPresetSelect'),old=s.value;s.replaceChildren();for(const n of [...Object.keys(builtin),...Object.keys(saved)])s.add(new Option(n,n));s.value=[...s.options].some(o=>o.value===old)?old:activeName;};
 const persist=()=>{try{localStorage.setItem(key,JSON.stringify(saved));return true}catch(_){return false}};
 const message=t=>{$('accPresetMessage').textContent=t};
 $('accPresetToggle').onclick=()=>{const p=$('accPresets');p.hidden=!p.hidden;if(!p.hidden)list()};
 const loadPreset=(n,notify=true)=>{
  const stored=Object.hasOwn(builtin,n)?builtin[n]:saved[n];if(!stored)return;const values={...defaults,...stored};if(values.acOutput==='i2c'&&!Object.hasOwn(stored,'acDigitalLow')&&Number.isFinite(Number(stored.acLimit)))values.acDigitalLow=String(50*(1-Number(stored.acLimit)/32768));
  for(const id of ids){const e=$(id),v=values[id];if(e.type==='checkbox'){if(typeof v==='boolean')e.checked=v}else if(typeof v==='string'||typeof v==='number'){if(e.tagName!=='SELECT'||[...e.options].some(o=>!o.disabled&&o.value===String(v)))e.value=String(v)}}
  syncDigitalOutput();activeName=n;activeSnapshot=JSON.stringify(snapshot());if(notify)message('Vorlage geladen.');else message('');render();ui();$('accPresets').hidden=true;
 };
 $('accLoad').onclick=()=>loadPreset($('accPresetSelect').value);
 $('accSave').onclick=()=>{
  const n=$('accPresetInput').value.trim();if(!n||Object.hasOwn(builtin,n)||['__proto__','constructor','prototype'].includes(n)){message('Bitte einen eigenen Vorlagennamen eingeben.');return}
  if(Object.hasOwn(saved,n)&&!window.confirm('Vorlage überschreiben?'))return;
  const old=saved[n];saved[n]=snapshot();if(!persist()){if(old===undefined)delete saved[n];else saved[n]=old;message('Lokales Speichern fehlgeschlagen.');return}
  activeName=n;activeSnapshot=JSON.stringify(snapshot());list();$('accPresetSelect').value=n;message('Vorlage gespeichert.');compactRefresh();
 };
 $('accDelete').onclick=()=>{const n=$('accPresetSelect').value;if(!Object.hasOwn(saved,n)){message('Standardprofile können nicht gelöscht werden.');return}if(!window.confirm('Vorlage löschen?'))return;const old=saved[n];delete saved[n];if(!persist()){saved[n]=old;message('Löschen fehlgeschlagen.');return}if(activeName===n){activeName='Individuell';activeSnapshot=''}list();message('Vorlage gelöscht.');compactRefresh()};
 $('accEditorClose').onclick=()=>compactOpen(null);
 compact={root,fields,groups,profile,output,overview,run,connection,snapshot,loadDefault:()=>{loadPreset('1-bar-Testprofil',false);$('acUserId').value='';$('accPresetSelect').value='1-bar-Testprofil'},getName:()=>activeName+(JSON.stringify(snapshot())===activeSnapshot?'':' · geändert'),active:null};
 list();
}
function compactMode(on){
 if(!compact)return;
 const c=compact;c.root.hidden=!on;
 for(const el of [c.profile,c.output])el.classList.toggle('acc-replaced',on);
 for(const {node,placeholder,panel} of c.fields)if(on)panel.insertBefore(node,Array.from(panel.children).find(el=>el.classList.contains('acc-help'))||null);else {placeholder.after(node);if(node.contains($('acTemp')))node.firstChild.nodeValue='Referenztemperatur [°C]';}
 for(const b of c.connection.querySelectorAll('.acc-connection-options')){b.hidden=!on;b.setAttribute('aria-expanded','false')}
 c.overview.classList.remove('acc-open');c.run.classList.remove('acc-open');compactOpen(null);$('accPresets').hidden=true;compactRefresh();
}
function compactOpen(key){
 if(!compact)return;const c=compact;c.active=c.active===key?null:key;
 $('accEditor').hidden=!c.active;
 for(const [k,g] of Object.entries(c.groups)){g.panel.hidden=k!==c.active;g.b.setAttribute('aria-expanded',String(k===c.active))}
 if(c.active)$('accEditorTitle').textContent=c.groups[c.active].title;
}
function compactRefresh(){
 if(!compact||!semiMode)return;
 const v=id=>$(id).value, checked=id=>$(id).checked, label=id=>$(id).selectedOptions[0]?.textContent||'—';
 const svdd=v('acCompactSvdd')==='keep'?'Sensorwert beibehalten':label('acCompactSvdd'),filter=v('acCompactFilter')==='keep'?'Sensorprofil beibehalten':label('acCompactFilter');
 const afe=checked('acFastAfe')?'Vorhandene AFE bevorzugen · sonst Auto-AFE':'Auto-AFE';
 const analog=v('acOutput')==='analog',out=analog?'Ratiometrisch':v('acOutput')==='keep'?'Unverändert':label('acOutput'),voltage=analog?v('acS0')+'–'+v('acS1')+' V · VDD '+v('acVdd')+' V':v('acOutput')==='i2c'?$('acDigitalHint').textContent:'—';
 const clip=!analog?'—':v('acClipMode')==='on'?v('acClipLow')+'–'+v('acClipHigh')+' V':label('acClipMode');
 const path=verificationPath(v('acCount')).join(' / ')+' %',nvm=checked('acNvm')?'Nach bestandener Prüfung':'Nur RAM',boot=checked('acNvm')?(v('acPostBootMode')==='zero'?'Funktionsprüfung bei 0 bar':v('acPostBootMode')==='three'?'3 Punkte':'Vollständige zweite Druckkurve'):'—';
 const sid=v('acUserId')||'Bestehende ID';
 let m,mt,measureText,measurePoints;
 try{m=currentMeasurement();mt=m.temperatureCount>1;measureText=(m.mode==='pressure'?'Nur Druck':m.mode==='tk0'?'TK0':m.mode==='tke'?'TK0 + TKE':'Druck + Temperatur')+' · '+m.total+' Punkte';measurePoints=m.pressureCount+' Druckstufen · '+(mt?selectedTemperatures(m).join(' / '):v('acTemp'))+' °C'}catch(e){measureText='Messplan ungültig';measurePoints=e.message}
 const mode=v('acMeasureMode'),thermal=mode!=='pressure',ctsEnabled=window.ELMOS_BETA.climate('calibrate','combined');
 const first=$('acTemp').closest('label'), controls=$('acMeasureMode').closest('label').parentElement;
 first.firstChild.nodeValue=thermal?'Temperatur 1 / Referenz [°C]':'Referenztemperatur [°C]';
 if(thermal){if(first.parentElement!==controls||first.nextElementSibling!==$('acTemp2Label'))controls.insertBefore(first,$('acTemp2Label'))}
 else if(first.parentElement===controls){const panel=compact.groups.measurement.panel;panel.insertBefore(first,Array.from(panel.children).find(e=>e.classList.contains('acc-help'))||null)}
 $('acThermalVerify').hidden=!thermal;
 let verifyText=path,verifySummary=path;
 if(thermal)try{
  const calTemps=selectedTemperatures(m),vt=verificationTemperatures(calTemps,v('acVerifyTemps'));
  if(!(number('acVerifyTempError')>0))throw Error('Positive Temperatur-Prüftoleranz eingeben');
  const curve=verificationPath(v('acCount')),extra=calTemps.reduce((n,t)=>n+(vt.includes(t)?[0,50,100].filter(p=>!curve.includes(p)).length:3),0);
  verifyText=curve.length+' Druckpunkte × '+vt.length+' Temperaturen'+(extra?' + '+extra+' Schutzprüfpunkte':'');
  verifySummary=verifyText+' · '+vt.join(' / ')+' °C';
  $('acVerifyPlan').textContent=verifySummary+' · ±'+v('acVerifyTempError')+' °C. Bestehende 3-Punkt-Schutzprüfung an Abgleichtemperaturen bleibt erhalten.';
 }catch(e){verifyText='Prüfplan ungültig';verifySummary=e.message;$('acVerifyPlan').textContent=e.message}

 $('acMeasurePressureLabel').hidden=!['pressure','custom'].includes(mode);$('acMeasureTempLabel').hidden=mode!=='custom';
 for(const id of ['acTemp2Label','acTempToleranceLabel','acTempHoldLabel','acTempSoakLabel'])$(id).hidden=!thermal;
 $('acTemp3Label').hidden=!(thermal&&(mode==='temperature'||mode==='custom'&&v('acMeasureTempCount')==='3'));
 $('acCtsSetup').hidden=!thermal;$('acCtsSetup').disabled=!ctsEnabled||busy||connecting||sensorConnecting||benchRestoreRunning||semiSwapBusy;
 $('acMeasurePlan').textContent=measureText+' · '+measurePoints+(thermal?(ctsEnabled?' · CTS-Einstellungen und Sicherheitsfreigabe im nächsten Schritt.':' · CTS und Temperatur-/kombinierten Abgleich in den Beta-Einstellungen aktivieren.'):'')+(m&&m.total>4||m?.mode==='pressure'&&m.pressureCount>2?' · zunächst nur RAM.':'');
 const values={measurement:measureText+' · '+v('acMin')+'–'+v('acMax')+' bar',afe:svdd+' · '+(checked('acFastAfe')?'AFE bevorzugen':'Auto-AFE'),filter,stability:v('acSamples')+' Samples · '+(v('acStabilityMode')==='device'?'DPI In-Limits':'Haltezeit '+v('acHold')+' s'),output:out+(analog?' · '+v('acS0')+'–'+v('acS1')+' V':''),verify:verifyText+' · ±'+v('acTol')+' % FS',nvm:nvm,id:sid+(checked('acAutoId')?' · Auto-ID':'')};
 for(const [k,t] of Object.entries(values)){const el=$('accValue-'+k);el.textContent=t;el.title=t}
 $('accPresetName').textContent=compact.getName();
 const data=[
 ['Sensor & Signal',[['Abgleich',measureText+' · '+v('acMin')+'–'+v('acMax')+' bar','measurement'],['Messpunkte',measurePoints,'measurement'],['Brückenspannung',svdd,'afe'],['AFE',afe,'afe'],['ADC-Tiefpass',filter,'filter'],['Samples',v('acSamples'),'stability']]],
 ['DSP & Ausgang',[['DSP-Endwert','±'+v('acLimit')+' Digits','output'],['Ausgang',out,'output'],['Skalierung',voltage,'output'],['Clipping',clip,'output'],['Alarme / Fehler','Unverändert','output']]],
 ['Prüfung & Speicherung',[['Prüfpunkte',verifySummary,'verify'],['Fehlertoleranz','±'+v('acTol')+' % FS'+(thermal?' / ±'+v('acVerifyTempError')+' °C':''),'verify'],['NVM',thermal?'Separat bestätigen · standardmässig RAM':nvm,'nvm'],['Neustartprüfung',thermal?'Bei CTS-NVM erneut prüfen':boot,'nvm'],['Sensor-ID',sid,'id'],['Auto-Inkrement',checked('acAutoId')?'Aktiv nach erfolgreichem NVM-Abgleich':'Aus','id']]]
 ];
 const host=$('accSummary');host.replaceChildren();
 for(const [title,rows] of data){const col=document.createElement('div');col.className='acc-summary-col';const h=document.createElement('h4');h.textContent=title;col.append(h);for(const [k,val,group] of rows){const b=document.createElement('button');b.type='button';b.className='acc-summary-row';b.disabled=busy||connecting||sensorConnecting||benchRestoreRunning||semiSwapBusy;const a=document.createElement('span');a.textContent=k;const x=document.createElement('strong');x.textContent=val;b.append(a,x);b.onclick=()=>{compactOpen(group);if(compact.active)$('accEditor').scrollIntoView({block:'nearest'})};col.append(b)}host.append(col)}
}

function mount(){
 const focusStyle=document.createElement('style');focusStyle.id='acFlowFocusStyle';focusStyle.textContent="\n/* Automation focus: driven by the actual run state, not by the current tab. */\n#guidedWorkspace:has(> #acSemiBar[data-flow-state=\"running\"]) > .gw-shell,\n#guidedWorkspace:has(> #acSemiBar[data-flow-state=\"running\"]) .gw-shell,\n#acDialog:not([hidden]):has(#acProcess[data-mode=\"running\"]) #acProcess {\n outline:3px solid #287de2;outline-offset:2px;\n animation:acFlowPulse 1.8s ease-in-out infinite;\n}\n#guidedWorkspace:has(> #acSemiBar[data-flow-state=\"waiting\"]) .gw-shell {outline:3px solid #d99a26;outline-offset:2px}\n#guidedWorkspace:has(> #acSemiBar[data-flow-state=\"failed\"]) .gw-shell,\n#acDialog:not([hidden]) #acProcess[data-mode=\"failed\"] {outline:3px solid #c44242;outline-offset:2px}\n#acSemiBar[data-flow-state=\"running\"] #acSemiTitle,#acProcess[data-mode=\"running\"] #acRunState{color:#287de2}\n@keyframes acFlowPulse{0%,100%{outline-color:rgba(40,125,226,.42);box-shadow:0 0 0 2px rgba(40,125,226,.08),0 0 5px rgba(40,125,226,.10)}50%{outline-color:#087bff;box-shadow:0 0 0 7px rgba(40,125,226,.28),0 0 26px rgba(40,125,226,.48)}}\n@media(prefers-reduced-motion:reduce){#guidedWorkspace .gw-shell,#acDialog #acProcess{animation:none!important}}\n";document.head.append(focusStyle);
 const host=$('settingsPanel')?.querySelector('.settings-body');if(!host)return;
 const section=document.createElement('section');section.className='settings-group';section.innerHTML='<h3>Automatischer Sensorabgleich · Beta</h3><div class="settings-switch-row"><label class="toggle"><input type="checkbox" id="acEnabled"><span><strong>Automatischen Sensorabgleich aktivieren</strong><small>DPI 520 / PACE 5000 / 6000 · beaufsichtigter Autoabgleich</small></span></label></div><button type="button" id="acOpen" hidden>Autoabgleich öffnen</button>';host.append(section);
 const d=document.createElement('main');d.id='acDialog';d.hidden=true;d.innerHTML='<div class="ac-head"><div class="ac-head-title"><div class="eyebrow">E703.11 · AUTOMATISIERTER ABGLEICH · BETA · <span id="acVersion"></span></div><h1>Automatischer Sensorabgleich</h1><p id="acPresetSummary"></p></div><div class="ac-head-actions"><div class="ac-extras-wrap"><button type="button" id="acExtrasToggle" aria-expanded="false" aria-controls="acExtras">⚙ Extras ▾</button><div id="acExtras" hidden><button type="button" id="acExtraSensor">Sensor &amp; Schnittstelle</button><button type="button" id="acExtraPressure">Druckregler &amp; RS232</button><button type="button" id="acExtraPlan" aria-expanded="false">Abgleichablauf anzeigen ▾</button><ol id="acExtraPlanList" hidden></ol><button type="button" id="acExtraDebug">Diagnosepaket exportieren</button></div></div><button type="button" id="acHomeButton" title="Zur Aufgabenauswahl" aria-label="Home – zur Aufgabenauswahl" class="ac-home-button"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg><span>Home</span></button></div></div><section class="ac-overview"><div><small>Sensor</small><strong id="acSensor">Nicht verbunden</strong><div id="acSensorOptions"><div class="ac-grid"><label>Verbindung<select id="acSensorTransport"><option value="usb">USB</option><option value="ble">Bluetooth</option></select></label><label>Programmer<select id="acSensorAdapter"><option value="auto">Automatisch</option><option value="ssp3">ELMOS SSP3</option><option value="bridge">ESP32 / Pro Micro</option></select></label><label>Schnittstelle<select id="acSensorInterface"><option value="plc">1-Wire</option><option value="i2c">I²C</option></select></label></div></div><div class="ac-actions"><button type="button" class="primary" id="acSensorConnect">Sensoradapter verbinden</button></div><span id="acSensorMessage" class="muted" role="status"></span></div><div><small>Abgleichprofil</small><strong>Automatischer Druckabgleich</strong><span>Sensor und Druckregler bleiben separat zugeordnet.</span></div></section><section><h3>Sensorprofil und Nachmessung</h3><div class="ac-grid"><label>Unterer Druckwert [bar rel.]<input id="acMin" type="number" min="0" step="any" value="0"></label><label>Oberer Druckwert [bar rel.]<input id="acMax" type="number" min="0" step="any" value="1"></label><label>Referenztemperatur [°C]<input id="acTemp" type="number" value="25"></label><label>Einzelmessungen pro Punkt<input id="acSamples" type="number" value="12" min="3" max="100"></label><label>Prüfpunkte<select id="acCount"><option value="3">3 · 0 / 50 / 100 %</option><option value="5" selected>5 · einfache Kurve (25 %-Schritte)</option><option value="5h">5 · auf / ab (50 %-Schritte)</option><option value="9h">9 · auf / ab (25 %-Schritte)</option></select></label><label>Sensortoleranz [% FS]<input id="acTol" type="number" step="any" value="0.5"></label><label>Regler-Stabilitätsfenster [% FS]<input id="acPressureTol" type="number" step="any" value="0.2"></label><label>Stabilitätsdauer [s]<input id="acHold" type="number" value="2"></label><label>Timeout [s]<input id="acTimeout" type="number" value="60"></label><label>Sensor-ID (optional)<input id="acUserId" type="number" min="0" max="65535" step="1"></label></div><p class="muted small">FS = Messspanne. In-Limits übernimmt den Druck erst bei gültigem Messwert innerhalb des eingestellten Druckfensters. Die zusätzliche Haltezeit ist optional.</p><label class="ac-check"><input type="checkbox" id="acAutoId" checked> Sensor-ID nach erfolgreichem NVM-Abgleich automatisch um 1 erhöhen.</label><details><summary>Erweitert · digitaler Kalibrierbereich</summary><label>DSP-Endwert [± Digits]<input id="acLimit" type="number" value="28000" min="1000" max="30000"></label><p>Interner korrigierter Druckwert: 0 % = −Endwert, 100 % = +Endwert. Nicht der ADC-Rohwert. Reserve gegen DSP-Sättigung; Standard ±28’000.</p></details></section><section><h3>Sensorausgang</h3><label>Ausgangstyp<select id="acOutput"><option value="keep">Bestehenden Ausgang unverändert lassen</option><option value="analog" selected>Analog · ratiometrisch</option><option value="onewire">Digital · One-Wire (bereits dauerhaft aktiv)</option><option value="i2c">Digital · I²C (bereits aktiv)</option><option value="spi" disabled>Digital · SPI (noch nicht freigegeben)</option><option value="zigbee" disabled>Zigbee · externes Funkmodul, nicht SSC-Ausgang</option></select></label><p class="muted small">Die Programmierschnittstelle und der Sensorausgang sind nicht dasselbe. Keine automatische Umstellung geschützter Kommunikationsregister. Alarm unverändert.</p><label hidden>Digitaler Ausgang unten [%]<input id="acDigitalLow" type="number" min="4.224" max="48.474" step="any" value="10"><small id="acDigitalHint">10–90 % · DSP ±26’214 Digits; obere Grenze symmetrisch.</small></label><div id="acAnalogFields"><div class="ac-grid"><label>VDD [V]<input id="acVdd" type="number" step="0.1" value="5"></label><label>Ausgang bei unterer Druckgrenze S0 [V]<input id="acS0" type="number" step="0.001" value="0.5"></label><label>Ausgang bei oberer Druckgrenze S1 [V]<input id="acS1" type="number" step="0.001" value="4.5"></label><label>Clipping<select id="acClipMode"><option value="keep">Unverändert</option><option value="on" selected>Aktivieren</option><option value="off">Deaktivieren</option></select></label><label>Clipping unten [V]<input id="acClipLow" type="number" step="any" value="0.25"></label><label>Clipping oben [V]<input id="acClipHigh" type="number" step="any" value="4.75"></label></div><p id="acClipPressure" class="muted small"></p><p class="muted small">Clipping begrenzt die Ausgangsspannung unabhängig von S0/S1. Keine externe Spannungsmessung.</p></div><label class="ac-check"><input type="checkbox" id="acNvm" checked> Nach bestandener Prüfung dauerhaft im NVM speichern, Sensor neu starten und gewählte Neustartprüfung durchführen. Bestehende NVM-Schutzprüfungen bleiben aktiv.</label><ol id="acPlan"></ol></section><section><h3>Druckregler</h3><label>Gerät<select id="acDevice"><option value="dpi">DPI 520</option><option value="pace">PACE 5000 / 6000 · SCPI</option></select></label><div class="ac-actions"><button type="button" id="acConnect" class="primary">Verbinden</button><button type="button" id="acDisconnect">Trennen</button><button type="button" id="acCheckController" hidden>Status prüfen</button><button type="button" id="acStopController" hidden>STOP · Regler aus</button></div><p id="acConnection">Nicht verbunden</p><details><summary>Erweitert · RS232 bei Verbindungsproblemen</summary><div class="ac-grid"><label>DPI Protokoll<select id="acProtocol"><option value="addressed" selected>Addressed Mode</option><option value="direct">Direct Mode</option></select></label><label>Baudrate<select id="acBaud"><option>1200</option><option>2400</option><option>4800</option><option selected>9600</option><option>19200</option><option>38400</option><option>115200</option></select></label><label>Datenbits<select id="acBits"><option>7</option><option selected>8</option></select></label><label>Parität<select id="acParity"><option value="none">Keine</option><option value="even">Gerade</option><option value="odd" selected>Ungerade</option></select></label><label>Stopbits<select id="acStop"><option>1</option><option>2</option></select></label><label>Flusskontrolle<select id="acFlow"><option value="none">Keine</option><option value="hardware">RTS/CTS</option></select></label><label>PACE Terminator<select id="acTerm"><option value="lf">LF</option><option value="cr">CR</option><option value="crlf">CR/LF</option></select></label></div></details><p>DPI 520: 9600 Baud, 8O1, Addressed Mode, bar rel. · Sensoradapter und Druckregler separat verbinden. Vor Start druckloser Prüfplatz.</p><p id="acSafeNote" class="muted small">Mit dem Start bestätigst du den sicheren, beaufsichtigten Prüfplatz mit geeigneter mechanischer Druckbegrenzung und angeschlossenem Sensor für den gewählten Druckbereich.</p><div class="ac-actions"><button type="button" class="primary" id="acStart">Autoabgleich starten</button><button type="button" id="acAbort" disabled>Abbrechen / Entlastung anfordern</button></div><p id="acStartHint" class="muted" role="status"></p><p id="acLive">— bar</p><p id="acStatus" role="status" aria-live="polite">Bereit.</p></section><section><h3>Abgleichprotokoll</h3><p id="acSummary"></p><div class="ac-scroll"><table id="acTable"><thead><tr><th>Prüfung</th><th>Prüfpunkt</th><th>Soll bar</th><th>Referenz bar</th><th>Sensor bar</th><th>Δ bar</th><th>Δ % FS</th><th>Stabil s</th><th>Status</th></tr></thead><tbody id="acResults"></tbody></table></div><div class="ac-actions"><button type="button" id="acPrint" disabled>Protokoll / PDF</button><button type="button" id="acExport" disabled>Komplettes Diagnosepaket</button></div></section>';
 document.querySelector('body > .wrap').append(d);$('acVersion').textContent='v'+document.body.dataset.appVersion;const style=document.createElement('style');style.textContent="body.ac-page-active>.wrap>:not(#acDialog){display:none!important}#acDialog[hidden],#acDialog [hidden]{display:none!important}#acDialog{display:grid;gap:12px;width:100%;max-width:1220px;margin:0 auto;padding:16px 0 30px;color:var(--ink)}#acDialog .ac-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}#acDialog h1{margin:0;font-size:28px}#acDialog h3{font-size:17px;margin:0 0 12px}#acDialog p{margin:7px 0}#acDialog section{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:16px;min-width:0}#acDialog .ac-overview{display:grid;grid-template-columns:1fr 1fr;gap:12px}#acDialog .ac-overview>div{display:grid;gap:5px}#acDialog .ac-overview small{color:var(--muted)}#acDialog .ac-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}#acDialog label{display:grid;gap:5px}#acDialog .ac-grid input,#acDialog .ac-grid select{width:100%;min-width:0}#acDialog .ac-actions{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}#acDialog .ac-check{display:flex;align-items:flex-start;gap:8px;margin:12px 0}#acDialog .ac-check input{width:auto;flex:none}#acDialog .ac-scroll{overflow:auto}#acDialog table{width:100%;font-variant-numeric:tabular-nums;font-size:12px}#acDialog td,#acDialog th{padding:6px;text-align:right}#acLive{font-size:30px;font-weight:700}#acStatus{white-space:pre-wrap}#acDialog details{margin:12px 0}#acDialog summary{font-weight:650;cursor:pointer}#acDialog #acStart,#acDialog #acAbort{min-height:44px}#acDialog .ac-run{order:1}#acDialog .ac-profile{order:2}#acDialog .ac-output{order:3}#acDialog .ac-results{order:4}#acDialog #acHomeButton{min-height:40px}#acPreset{margin-bottom:12px}@media(max-width:650px){#acDialog .ac-overview{grid-template-columns:1fr}#acDialog section{padding:12px}}";style.textContent+="#acDialog .ac-process{order:0;border-left:4px solid var(--line)}#acDialog .ac-process[data-mode=running]{border-left-color:#2376a8}#acDialog .ac-process[data-mode=success]{border-left-color:#168461}#acDialog .ac-process[data-mode=failed]{border-left-color:#b13e45}#acDialog .ac-process-head{display:flex;justify-content:space-between;gap:16px}#acDialog .ac-process h2{margin:5px 0 10px;font-size:25px}#acDialog .ac-process-count{display:grid;gap:4px;text-align:right}#acDialog #acStageProgress{width:100%;height:10px;accent-color:#2376a8}#acDialog #acSteps{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(138px,1fr));gap:7px;margin:14px 0}#acDialog #acSteps li{display:flex;align-items:center;gap:7px;padding:9px;border:1px solid var(--line);border-radius:8px;font-size:12px}#acDialog #acSteps li[data-state=active]{border-color:#2376a8;font-weight:700;background:#2376a812}#acDialog #acSteps li[data-state=done]{border-color:#168461;color:#168461}#acDialog #acSteps li[data-state=failed]{border-color:#b13e45;color:#b13e45}#acDialog .ac-stepnum{display:grid;place-items:center;min-width:24px;height:24px;border:1px solid currentColor;border-radius:50%}#acDialog .ac-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}#acDialog .ac-metrics>div{display:grid;gap:6px;padding:10px;border:1px solid var(--line);border-radius:8px}#acDialog .ac-metrics strong{font-size:22px;font-variant-numeric:tabular-nums}#acDialog .ac-charts{order:1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;background:none;padding:0;border:0}#acDialog .ac-chart{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:14px;min-width:0}#acDialog .ac-chart:last-child{grid-column:1/-1}#acDialog .ac-chart svg{width:100%;max-height:260px;display:block}#acDialog .ac-legend span:first-child{color:#2875a8}#acDialog .ac-legend span:last-child{color:#b5792a}#acDialog .ac-issue{order:0;border-left:4px solid #b13e45}#acDialog .ac-error-raw{font-family:monospace;overflow-wrap:anywhere}#acDialog .ac-profile{order:2}#acDialog .ac-output{order:3}#acDialog .ac-results{order:4}@media(max-width:720px){#acDialog .ac-charts{grid-template-columns:1fr}#acDialog .ac-metrics strong{font-size:17px}}";document.head.append(style);
 $('acEnabled').disabled=true; $('acEnabled').closest('.settings-switch-row').hidden=true; window.ELMOS_BETA.filterDevices($('acDevice'));if($('acDevice').value==='pace')$('acParity').value='none';for(const id of ['acDevice','acProtocol'])$(id).addEventListener('change',()=>{$('acParity').value=addressedMode()?'odd':'none';if(selectedProfile&&serialProfile()!==selectedProfile)disconnectController();render();ui()});$('acOpen').addEventListener('click',openDialog);$('acHomeButton').addEventListener('click',closePage);$('acStart').addEventListener('click',()=>{void connectAndRun().catch(e=>{console.error('Autoabgleich Start',e);status(e.message);showIssue(e.message,'Startprüfung')})});$('acAbort').addEventListener('click',()=>{aborted=true;status('Abbruch angefordert. Bei Gefahr sofort extern entlasten.');});$('acExport').addEventListener('click',exportDebug);$('acPrint').addEventListener('click',printReport);
 $('acSensorConnect').onclick=connectSensor;$('acConnect').onclick=()=>selectController();$('acDisconnect').onclick=()=>{benchManualDisconnect=true;window.ELMOS_AUTO_CAL.forgetDpi();disconnectController()};$('acCheckController').onclick=()=>prepareController(false);$('acStopController').onclick=()=>prepareController(true);try{const id=localStorage.getItem('elmos-auto-next-id-v1');if(id!==null)$('acUserId').value=id}catch(_){};
 for(const el of d.querySelectorAll('input,select'))el.addEventListener('input',()=>{if(!busy&&!connecting&&!sensorConnecting){if(selectedProfile&&serialProfile()!==selectedProfile)disconnectController();ui();render()}});
 function tile(){const grid=document.querySelector('#gwPage0 .gw-task-configuration .gw-columns')||document.querySelector('#gwPage0 .gw-columns');if(!grid)return;if($('acTile'))return;const b=document.createElement('button');b.type='button';b.id='acTile';b.className='gw-choice automation-marked';b.innerHTML='<span class="gw-choice-icon" aria-hidden="true">⚙</span><strong>Automatischer Sensorabgleich <span class="automation-tag">BETA</span></strong><small>Druckabgleich · optional CTS für TK0 / TKE.</small>';b.hidden=!enabled;b.addEventListener('click',openDialog);grid.insertBefore(b,grid.querySelector('[data-gw-task="output"]')||null);}
 $('acHold').closest('label').insertAdjacentHTML('beforebegin','<label>Stabilität<select id="acStabilityMode"><option value="device" selected>DPI In-Limits · direkt übernehmen</option><option value="hold">Zusätzliche Haltezeit</option></select></label>');$('acStabilityMode').addEventListener('change',()=>{ui();render()});
 $('acNvm').closest('label').insertAdjacentHTML('afterend','<label>Prüfung nach NVM-Neustart<select id="acPostBootMode"><option value="zero" selected>Funktionsprüfung bei 0 bar · eine vollständige Druckkurve im RAM</option><option value="three">3 Punkte nach Neustart · zusätzliche Druckkurve</option><option value="full">Vollständige zweite Druckkurve</option></select></label>');
 $('acCount').closest('label').insertAdjacentHTML('afterend','<label class="ac-check"><input id="acFastAfe" type="checkbox" checked> Vorhandene AFE bevorzugen (Hub ≥ 12’000 Digits, beide Endpunkte geprüft)</label><label class="ac-check"><input id="acFastDirection" type="checkbox" checked> Druckwege optimieren (einfache Prüfkurve bei Bedarf abwärts)</label>');for(const id of ['acPostBootMode','acFastAfe','acFastDirection'])$(id).addEventListener('change',()=>{ui();render()});
 d.querySelector('.ac-head').insertAdjacentHTML('afterend','<section id="acSemiSwap" hidden><strong>Nächster Sensor · Autoabgleich</strong><p id="acSemiSwapMessage" role="status"></p><button id="acSemiSwapConnect" type="button" class="primary">Neuen Sensor verbinden</button></section>');$('acSemiSwapConnect').onclick=connectSemiSwap;
 d.querySelector('.ac-head').insertAdjacentHTML('afterend','<section id="acTopConnections" class="ac-top-connections" aria-label="Verbindungsstatus"><div class="ac-connection-row"><div class="ac-connection-copy"><span class="ac-connection-label">Sensor</span><strong id="acTopSensor" role="status"></strong></div><button id="acTopSensorAction" type="button">Verbinden</button></div><div class="ac-connection-row"><div class="ac-connection-copy"><span class="ac-connection-label" id="acTopPressureLabel">Druckregler</span><strong id="acTopPressure" role="status"></strong></div><button id="acTopPressureAction" type="button">Verbinden</button></div><p id="acTopBlocker" role="status"></p></section>');
 $('acTopSensorAction').onclick=()=>connectSensor();$('acTopPressureAction').onclick=()=>selectedPort&&addressedMode()?prepareController(false):selectController();
 style.textContent+='#acTopConnections{position:sticky;top:0;z-index:10;display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;box-shadow:0 3px 12px #0002}#acTopConnections strong[data-ready=false]{color:var(--bad,#c23b38)}#acTopConnections strong[data-ready=true]{color:var(--good,#168461)}#acTopConnections p{flex-basis:100%;margin:0;font-weight:600}';
 const overview=d.querySelector('.ac-overview'),profile=$('acMin').closest('section'),output=$('acNvm').closest('section'),run=$('acDevice').closest('section'),results=$('acResults').closest('section');overview.insertAdjacentHTML('afterend',"<section id=\"acProcess\" class=\"ac-process\"><div class=\"ac-process-head\"><div><small>PROZESSSTATUS</small><h2 id=\"acRunState\">Bereit</h2><strong id=\"acPhaseName\">Vorbereitung</strong><p id=\"acPhaseDetail\"></p><p id=\"acProgress\" class=\"muted\"></p></div><div class=\"ac-process-count\"><small>Vergangene Zeit</small><strong id=\"acElapsed\">—</strong><small>Prüfpunkte</small><strong id=\"acPointCount\">0 / 5</strong></div></div><progress id=\"acStageProgress\" max=\"6\" value=\"0\"></progress><p id=\"acStageCount\" class=\"muted\"></p><ol id=\"acSteps\"></ol><div class=\"ac-metrics\"><div><small>Ist-Druck</small><strong id=\"acActualMetric\">—</strong></div><div><small>Soll-Druck</small><strong id=\"acTargetMetric\">—</strong></div><div><small>Regelstatus</small><strong id=\"acStableMetric\">—</strong></div></div></section><section id=\"acIssue\" class=\"ac-issue\" hidden role=\"alert\"><small id=\"acIssueWhere\"></small><h3 id=\"acIssueTitle\"></h3><p id=\"acIssueRaw\" class=\"ac-error-raw\"></p><strong>So behebst du das Problem</strong><p id=\"acIssueFix\"></p></section><section class=\"ac-charts\"><div class=\"ac-chart\"><h3>Druckverlauf</h3><p class=\"ac-legend\"><span>● Ist-Druck</span> <span>● Soll-Druck</span></p><svg id=\"acPressureGraph\" viewBox=\"0 0 620 215\" role=\"img\" aria-label=\"Gemessener Druckverlauf\"></svg></div><div class=\"ac-chart\"><h3>AFE · ADC_S</h3><p id=\"acAfeLive\"></p><p class=\"muted\" id=\"acAfeMeasured\"></p><svg id=\"acAfeGraph\" viewBox=\"0 0 620 215\" role=\"img\" aria-label=\"Gemessene ADC-Werte\"></svg></div><div class=\"ac-chart\"><h3>Nachmessung · Fehlerkurve</h3><p class=\"muted\">Grünes Band: eingestellte Toleranz</p><svg id=\"acErrorGraph\" viewBox=\"0 0 620 215\" role=\"img\" aria-label=\"Gemessene Abweichung in Prozent FS\"></svg></div></section>");profile.classList.add('ac-profile');output.classList.add('ac-output');run.classList.add('ac-run');results.classList.add('ac-results');
 const reset=document.createElement('button');reset.type='button';reset.id='acPreset';reset.textContent='1-bar-Testprofil';reset.onclick=()=>{if(busy||connecting||sensorConnecting)return;for(const [id,value] of Object.entries({acMin:0,acMax:1,acTemp:25,acSamples:12,acCount:'5',acTol:0.5,acPressureTol:0.2,acHold:2,acTimeout:60,acLimit:28000,acOutput:'analog'}))$(id).value=String(value);$('acNvm').checked=true;render();ui()};profile.querySelector('h3').after(reset);const fast=document.createElement('button');fast.type='button';fast.textContent='Schnellprofil · 3 Prüfpunkte';fast.title='Druckbereich und Toleranzen unverändert; DPI-Stabilitätssignal und drei RAM-Prüfpunkte';fast.onclick=()=>{if(busy||connecting||sensorConnecting||semiSwapBusy)return;$('acCount').value='3';$('acHold').value='1';$('acStabilityMode').value='device';$('acPostBootMode').value='zero';$('acFastAfe').checked=true;$('acFastDirection').checked=true;render();ui()};reset.after(fast);
 // Keep original controls and listeners; arrange setup by purpose, not by insertion order.
 const group=(title,nodes)=>{const box=document.createElement('details');const head=document.createElement('summary');head.textContent=title;box.append(head);for(const node of nodes)if(node)box.append(node);return box};
 const grid=profile.querySelector('.ac-grid');const advancedGrid=document.createElement('div');advancedGrid.className='ac-grid';for(const id of ['acSamples','acPressureTol','acStabilityMode','acHold','acTimeout'])advancedGrid.append($(id).closest('label'));
 const advanced=group('Messstabilität & AFE',[advancedGrid,$('acFastAfe').closest('label'),$('acFastDirection').closest('label')]);profile.append(advanced);
 const presets=document.createElement('div');presets.className='ac-actions ac-presets';presets.append(reset,fast);profile.querySelector('h3').after(presets);
 const plan=group('Abgleichablauf im Detail',[$('acPlan')]);output.append(plan);
 const control=document.createElement('section');control.id='acStartPanel';const title=document.createElement('h3');title.textContent='Abgleich starten';control.append(title,$('acSafeNote'),$('acStart').closest('.ac-actions'),$('acStartHint'),$('acLive'),$('acStatus'));run.after(control);
 const draftNotice=document.createElement('div');draftNotice.id='acDraftNotice';draftNotice.className='callout';draftNotice.hidden=true;draftNotice.innerHTML='<strong>Vorhandener Messpunktentwurf</strong><p id="acDraftText"></p><label class="ac-check"><input type="checkbox" id="acDraftApprove"> Neuen Abgleich starten und alten Entwurf sichern</label><button type="button" id="acDraftDownload">Alten Entwurf exportieren</button>';control.insertBefore(draftNotice,control.children[1]);$('acDraftApprove').onchange=()=>{approvedDraftToken=$('acDraftApprove').checked?displayedDraftToken:null;ui()};$('acDraftDownload').onclick=()=>{const d=api()?.autoDraftInfo?.();if(!d||d.token!==displayedDraftToken)return;const url=URL.createObjectURL(new Blob([d.token],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='ELMOS_Messpunktentwurf_'+d.uid+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
 const deviceSettings=group('Druckregler & Kommunikation',Array.from(run.children).filter(x=>x.tagName!=='H3'));run.append(deviceSettings);run.querySelector('h3').hidden=true;
 const sensorSetup=group('Sensoradapter & Schnittstelle',[overview.firstElementChild]);sensorSetup.open=true;overview.replaceChildren(sensorSetup);
 style.textContent+='#acDialog[data-setup=true]{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}#acDialog[data-setup=true]>.ac-head,#acDialog[data-setup=true]>#acTopConnections,#acDialog[data-setup=true]>#acSemiSwap,#acDialog[data-setup=true]>.ac-overview,#acDialog[data-setup=true]>.ac-run,#acDialog[data-setup=true]>#acStartPanel,#acDialog[data-setup=true]>.ac-issue,#acDialog[data-setup=true]>.ac-results{grid-column:1/-1}#acDialog[data-setup=true]>.ac-head{order:-6}#acDialog[data-setup=true]>#acTopConnections{order:-5}#acDialog[data-setup=true]>#acSemiSwap{order:-4}#acDialog[data-setup=true]>.ac-profile{order:0}#acDialog[data-setup=true]>.ac-output{order:1}#acDialog[data-setup=true]>.ac-overview{order:2;display:block}#acDialog[data-setup=true]>.ac-run{order:3}#acDialog[data-setup=true]>#acStartPanel{order:4}#acDialog[data-setup=true]>.ac-results{order:5}#acDialog[data-setup=true]>.ac-process,#acDialog[data-setup=true]>.ac-charts{display:none}#acDialog[data-setup=true][data-has-result=false]>.ac-results,#acDialog[data-setup=true][data-semi=true]>.ac-results{display:none}#acDialog[data-setup=true][data-sensor-ready=true]>.ac-overview{display:none}#acDialog[data-setup=true] .ac-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 12px}#acDialog[data-setup=true] section{padding:12px}#acDialog[data-setup=true] h3{margin-bottom:8px}#acDialog[data-setup=true] details{margin:8px 0}#acDialog[data-setup=true] details>summary{padding:5px 0}#acDialog[data-setup=true] details>div{margin-top:8px}#acDialog[data-setup=true] .ac-presets{margin:0 0 8px}#acDialog[data-setup=true] #acPreset{margin:0}#acDialog[data-setup=true] #acLive{font-size:18px}#acDialog[data-setup=true] #acStatus{font-size:12px}#acDialog[data-setup=false] #acStartPanel{order:1}@media(max-width:800px){#acDialog[data-setup=true]{grid-template-columns:1fr}}';
 setupCompact();setupHeaderActions();style.textContent+="#acDialog[data-semi=true][data-setup=true]{gap:8px;padding:9px 0 18px}#acDialog[data-semi=true] .ac-head h1{font-size:23px}#acDialog[data-semi=true] #acPresetSummary{display:none}#acDialog[data-semi=true] .ac-head .eyebrow{font-size:10px}#acDialog[data-semi=true] #acTopConnections{display:grid;grid-template-columns:1fr 1fr;padding:7px 10px;gap:4px 14px;box-shadow:none;position:static}#acDialog[data-semi=true] #acTopConnections>div{display:flex;align-items:center;gap:6px;min-width:0}#acDialog[data-semi=true] #acTopConnections strong{font-size:12px;flex:1;overflow-wrap:anywhere}#acDialog[data-semi=true] #acTopConnections button{min-height:28px;padding:4px 8px;font-size:12px}#acDialog[data-semi=true] #acTopBlocker{grid-column:1/-1;font-size:11px;line-height:1.2}#acDialog[data-semi=true][data-setup=true]>.ac-overview,#acDialog[data-semi=true][data-setup=true]>.ac-run{display:none!important}#acDialog[data-semi=true][data-setup=true]>.ac-overview.acc-open,#acDialog[data-semi=true][data-setup=true]>.ac-run.acc-open{display:block!important;order:-4;padding:9px 12px}#acDialog[data-semi=true]>.acc-replaced{display:none!important}#acDialog #acCompact{grid-column:1/-1;order:0;padding:10px 12px;margin:0;min-width:0}#acDialog #acCompact[hidden],#acDialog[data-setup=false] #acCompact{display:none!important}#acCompact .acc-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:7px}#acCompact .acc-head h3{margin:0;font-size:15px}#acCompact small{font-size:11px;color:var(--muted)}#acCompact .acc-head button{min-height:28px;padding:4px 10px;font-size:12px}#acCompact .acc-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}#acCompact .acc-tile{display:flex;flex-direction:column;text-align:left;justify-content:center;align-items:flex-start;gap:3px;border:1px solid var(--line);border-radius:9px;padding:8px 10px;min-height:54px;min-width:0;background:var(--paper);color:var(--ink)}#acCompact .acc-tile strong{font-size:13px;line-height:1.15}#acCompact .acc-tile small{line-height:1.3;white-space:normal;text-align:left;overflow-wrap:anywhere}#acCompact .acc-tile[aria-expanded=true]{border-color:var(--blue,#2365b8);background:var(--blue-soft,#eaf2ff)}#acCompact .acc-editor,#accPresets{margin:8px 0;padding:10px;border:1px solid var(--line);border-radius:9px}#acCompact .acc-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;align-items:start}#acCompact .acc-fields label{font-size:12px;min-width:0;margin:0}#acCompact .acc-fields input:not([type=checkbox]),#acCompact .acc-fields select{width:100%;min-width:0}#acCompact .acc-fields #acAnalogFields,#acCompact .acc-help{grid-column:1/-1}#acCompact .acc-help{color:var(--muted);font-size:11px;margin:0}#acCompact .acc-summary{margin-top:10px;border-top:1px solid var(--line);padding-top:9px}#acCompact .acc-summary-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}#acCompact .acc-summary-col{min-width:0;border:1px solid var(--line);border-radius:8px;padding:7px 9px}#acCompact .acc-summary-col h4{font-size:12px;margin:0 0 4px;color:var(--blue,#2365b8)}#acCompact .acc-summary-row{display:grid;grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr);gap:5px;padding:4px 0;min-height:24px;text-align:left;border:0;border-bottom:1px solid var(--line);border-radius:0;background:transparent;color:var(--ink);width:100%;font-size:11px;line-height:1.3;align-items:start}#acCompact .acc-summary-row:last-child{border-bottom:0}#acCompact .acc-summary-row span{color:var(--muted);font-weight:400}#acCompact .acc-summary-row strong{font-weight:650;overflow-wrap:anywhere}#acCompact .acc-summary-row:hover{background:var(--blue-soft,#eaf2ff)}#acCompact .acc-preset-row{display:flex;gap:7px;align-items:end;flex-wrap:wrap}#acCompact .acc-preset-row label{font-size:12px;flex:1;min-width:130px}#acDialog[data-semi=true] #acStartPanel{padding:9px 12px}#acDialog[data-semi=true] #acStartPanel h3{margin:0 0 4px;font-size:15px}#acDialog[data-semi=true] #acStartPanel .ac-actions{margin:4px 0}#acDialog[data-semi=true] #acStartPanel p{margin:3px 0;font-size:11px}#acDialog[data-semi=true][data-setup=true] #acStartPanel #acLive{display:none}#acDialog[data-semi=true] #acStartPanel #acStart,#acDialog[data-semi=true] #acStartPanel #acAbort{min-height:34px}#acDialog[data-semi=true] #acSafeNote{line-height:1.3}@media(max-width:850px){#acCompact .acc-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}#acCompact .acc-summary-grid{grid-template-columns:1fr}#acCompact .acc-fields{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:580px){#acDialog[data-semi=true] #acTopConnections{grid-template-columns:1fr}#acCompact .acc-fields{grid-template-columns:1fr}}";
 style.textContent+="#acDialog>.ac-head{display:grid!important;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;overflow:visible;min-width:0}#acDialog .ac-head-title{min-width:0}#acDialog .ac-head-actions{display:flex!important;align-items:center;justify-content:flex-end;gap:7px;flex:none;visibility:visible!important}#acDialog #acHomeButton,#acDialog #acExtrasToggle{display:inline-flex!important;align-items:center;justify-content:center;gap:6px;min-height:30px;height:30px;padding:4px 10px;white-space:nowrap;font-size:12px;visibility:visible!important;flex:none}#acDialog #acHomeButton svg{flex:none}#acDialog .ac-extras-wrap{position:relative;z-index:21}#acDialog #acExtras{position:absolute;right:0;top:calc(100% + 5px);width:min(300px,85vw);max-height:60vh;overflow:auto;background:var(--paper,#fff);border:1px solid var(--line,#b9cadb);border-radius:9px;padding:6px;box-shadow:0 6px 20px #0002;display:grid;gap:3px}#acDialog #acExtras button{display:block;text-align:left;width:100%;padding:6px 8px;min-height:30px;font-size:12px}#acDialog #acExtraPlanList{font-size:12px;padding-left:25px;margin:3px 0 7px}#acDialog[data-semi=true] #acTopConnections{align-items:center}#acDialog[data-semi=true] #acTopConnections>div{min-height:30px}#acDialog[data-semi=true] #acTopConnections .acc-connection-options{width:30px;min-width:30px;padding:4px;flex:none}#acDialog[data-semi=true] #acIssue{padding:8px 12px}#acDialog[data-semi=true] #acIssue h3{font-size:14px;margin:3px 0}#acDialog[data-semi=true] #acIssue p,#acDialog[data-semi=true] #acIssue strong{font-size:12px;margin:3px 0;line-height:1.3}#acDialog[data-semi=true] #acIssue small{font-size:11px}@media(max-width:560px){#acDialog>.ac-head{grid-template-columns:minmax(0,1fr) auto;gap:4px}#acDialog[data-semi=true] .ac-head h1{font-size:16px;line-height:1.15}#acDialog #acHomeButton,#acDialog #acExtrasToggle{padding:4px 6px;font-size:11px}#acDialog .ac-head-actions{gap:4px}}";
 style.textContent+="#acDialog .ac-head-actions{width:auto!important;min-width:max-content!important;flex-wrap:nowrap!important;overflow:visible!important}#acDialog .ac-head-actions>#acHomeButton{position:static!important;z-index:2;display:inline-flex!important;visibility:visible!important;opacity:1!important;flex:0 0 auto!important;width:auto!important;min-width:34px!important;order:2;align-items:center;justify-content:center;gap:5px}#acDialog[data-semi=true] #acTopConnections{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 10px;padding:7px 9px;align-items:stretch}#acDialog[data-semi=true] #acTopConnections>.ac-connection-row{display:flex;align-items:center;min-width:0;gap:6px;padding:5px 8px;border:1px solid var(--line);border-radius:8px}#acDialog .ac-connection-copy{display:flex;align-items:baseline;gap:8px;flex:1;min-width:0;flex-wrap:wrap}#acDialog .ac-connection-label{font-size:12px;font-weight:650;color:var(--ink);white-space:nowrap}#acDialog[data-semi=true] #acTopConnections strong{font-size:12px;line-height:1.3;flex:0 1 auto;min-width:0;overflow-wrap:anywhere}#acDialog[data-semi=true] #acTopConnections button{flex:none;white-space:nowrap}#acDialog #acTopBlocker{padding:1px 4px;font-weight:500;color:var(--muted)}@media(max-width:700px){#acDialog[data-semi=true] #acTopConnections{grid-template-columns:minmax(0,1fr)}}@media(max-width:480px){#acDialog #acHomeButton span{display:none}#acDialog .ac-head-actions{gap:4px}#acDialog .ac-connection-copy{gap:3px 6px}}";
 navigator.serial?.addEventListener?.('disconnect',e=>{const port=e.port||e.target;if(port===selectedPort){if(busy){aborted=true;showIssue('Druckregler getrennt. Druck extern sicher entlasten.','Verbindung');$('acTopPressure').textContent='Getrennt';$('acTopPressure').dataset.ready='false'}else{disconnectController();showIssue('Druckregler getrennt. Gespeicherte Zuordnung bleibt erhalten.','Verbindung')}}});navigator.serial?.addEventListener?.('connect',()=>{if(!$('acDialog').hidden&&!busy&&!semiHeld)setTimeout(()=>void restoreBenchConnections(),750)});tile();new MutationObserver(tile).observe(document.body,{childList:true,subtree:true});style.textContent+='#acSemiBar{position:sticky;top:0;z-index:12;background:var(--paper,#fff);color:var(--ink,#213348);padding:7px 12px;margin-bottom:8px;border:1px solid var(--line,#d5e0ec);border-radius:12px;box-shadow:0 4px 14px #0001}#acSemiBar h3{margin:0;font-size:14px}#acSemiBar progress{width:100%;height:6px;display:block;margin:4px 0 0}#acSemiBar .ac-semi-head small{display:none}#acSemiBar #acSemiStatus{font-size:12px}#acSemiBar button{padding:4px 8px;font-size:12px}#acSemiBar .ac-semi-head,#acSemiBar .ac-semi-metrics,#acSemiBar .ac-semi-actions{display:flex;gap:8px 14px;align-items:center;flex-wrap:wrap}#acSemiBar .ac-semi-head{justify-content:space-between}#acSemiBar .ac-semi-metrics{font-size:11px;font-weight:600;margin:4px 0}#acSemiBar [data-ok=false]{color:var(--bad,#a83132)}#acSemiBar [data-ok=true]{color:var(--good,#176a53)}#acSemiError{border-left:3px solid #b23c3c;padding:7px 12px;margin:8px 0;background:var(--paper,#fff)}#acSemiGraph{display:block;max-height:160px;width:100%;max-width:620px}#acSemiBar details p{margin:3px 0}#acSemiBar [hidden]{display:none!important}';render();ui();drawGraphs();if(['#auto-calibration','#semi-auto-calibration'].includes(location.hash))openDialog();setInterval(()=>{if(semiMounted){drawSemi();}if(!d.hidden){if(!busy&&!connecting&&!sensorConnecting){ui();const roles=window.ELMOS_AUTO_CAL?.roleStatus?.(),s=api()?.state?.();if(!semiSwap&&!semiSwapBusy&&!benchRestoreRunning&&Date.now()>=benchRetryAt&&benchRetryCount<5&&!semiHeld&&((roles?.dpiRemembered&&!selectedPort&&!benchManualDisconnect)||(roles?.sensorRemembered||s?.preferredTransport==='ble')&&!s?.chip&&!s?.connectionBusy))void restoreBenchConnections();}else{drawProcess();const ss=api()?.autoSession?.();if($('acTopSensor')&&(!ss?.chip||!ss.uid)){$('acTopSensor').textContent='Nicht verbunden';$('acTopSensor').dataset.ready='false'}}}},500)
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();