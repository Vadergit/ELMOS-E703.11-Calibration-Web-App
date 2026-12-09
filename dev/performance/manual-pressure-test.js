/* Manual DPI 520 bench diagnostics, perf only. No pressure command on connection. */
(function(){
'use strict';
const B=window.ELMOS_BETA;if(!B)return;const dpiEnabled=B.device('dpi');
const P=()=>window.ELMOS_PRESSURE;
const $=id=>document.getElementById('mdpi'+id);
let displayUnit='bar',deviceIsBar=false,displayValues={Actual:null,Setpoint:null};
let io=null,driver=null,addressed=false,busy=false,polling=false,live=false,timer=null,pendingAction=null,venting=false,commandPhase='',logRenderedAt=0,identified=false,armed=false,mayPressure=false,reliefRequired=false,disconnectRequested=false,fullScale=null,limit=null,events=[],last=null,fault=false;
const snapshot=()=>({device:'DPI 520',version:16,displayUnit,pressureValueUnit:'bar (when device confirms bar)',addressed,appVersion:document.body.dataset.appVersion,identityEcho:!!io?.identityEchoSeen,probe:$('Probe')?.value,settings:settings(),fullScale,limit,identified,armed,mayPressure,reliefRequired,disconnectRequested,last,events});
if(dpiEnabled)window.ELMOS_MANUAL_PRESSURE=Object.freeze({isBusy:()=>busy||!!io||!!window.ELMOS_DPI_DIAGNOSTIC?.isBusy(),snapshot,refreshUI:ui});
function settings(){return {baudRate:Number($('Baud')?.value||9600),dataBits:Number($('Bits')?.value||8),stopBits:Number($('StopBits')?.value||1),parity:$('Parity')?.value||'none',flowControl:$('Flow')?.value||'none'}}

// Shift decimal text exactly, rather than round a displayed limit on unit change.
function shiftDecimal(raw,power){
 const s=String(raw).trim(),m=s.match(/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i);
 if(!m||!Number.isFinite(Number(s)))throw Error('Druckwert ungültig');
 const whole=m[2]||'',frac=m[2]!==undefined?(m[3]||''):(m[4]||'');
 const digits=whole+frac,point=whole.length+Number(m[5]||0)+power;
 if(!Number.isFinite(point)||Math.abs(point)>400)throw Error('Druckwert ausserhalb Zahlenbereich');
 const result=point<=0?'0.'+'0'.repeat(-point)+digits:point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point);
 const clean=result.replace(/^0+(?=\d)/,'').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
 return (m[1]==='-'?'-':'')+(clean||'0');
}
function inputBar(id){const raw=$(id).value.trim();if(!raw)return NaN;try{return Number(shiftDecimal(raw,displayUnit==='mbar'?-3:0))}catch{return NaN}}
function pressureText(value){if(!Number.isFinite(value))return '—';if(!deviceIsBar)return String(value);return displayUnit==='mbar'?(value*1000).toFixed(0):value.toFixed(3)}
function limitText(value){return Number.isFinite(value)?shiftDecimal(String(value),displayUnit==='mbar'?3:0)+' '+displayUnit+' rel.':'—'}
function showPressure(id,value){displayValues[id]=Number.isFinite(value)?value:null;shown(id,pressureText(displayValues[id]))}
function updatePressureUnits(){
 shown('InputUnit',displayUnit);shown('MaxUnit',displayUnit);
 shown('UnitLabel',deviceIsBar?displayUnit:'Geräteeinheit');shown('TargetUnit',deviceIsBar?displayUnit:'Geräteeinheit');
 $('Target').step=displayUnit==='mbar'?'1':'0.001';
 shown('Range',limitText(fullScale));
 for(const id of ['Actual','Setpoint'])shown(id,pressureText(displayValues[id]));
}
function setDisplayUnit(next){
 if(!['bar','mbar'].includes(next)||next===displayUnit)return;
 if(busy&&!polling||pendingAction){$('DisplayUnit').value=displayUnit;return}
 const power=next==='mbar'?3:-3;
 try{
  const values=['Max','Target'].map(id=>{const el=$(id);if(el.validity?.badInput)throw Error('Druckeingabe zuerst vervollständigen');return [id,el.value.trim()?shiftDecimal(el.value,power):'']});
  for(const [id,value] of values)$(id).value=value;
  displayUnit=next;updatePressureUnits();ui();log('display-unit',{unit:next});
 }catch(e){$('DisplayUnit').value=displayUnit;shown('ActionStatus',e.message)}
}

function log(type,data){if(type==='rx-bytes'||type==='tx'){data={text:data,hex:Array.from(data,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join(' ')}}events.push({at:new Date().toISOString(),type,data});if(events.length>4000)events.shift();const out=$('Log');if(out?.closest('details')?.open&&Date.now()-logRenderedAt>=250)renderLog()}
function renderLog(){const out=$('Log');if(!out)return;logRenderedAt=Date.now();out.value=events.slice(-200).map(e=>e.at+' '+e.type+' '+JSON.stringify(e.data)).join('\n');out.scrollTop=out.scrollHeight}
function status(s,error=false,preserveSample=false){shown('Status',s);const cls=error?'callout error':'callout';if($('Status').className!==cls)$('Status').className=cls;if(error&&!preserveSample){for(const k of ['Actual','Setpoint'])$(k).classList.toggle('mdpi-stale',$(k).textContent!=='—');$('ActualHint').textContent='Keine aktuelle bestätigte Messung';$('TargetHint').textContent='Keine aktuelle bestätigte Messung'}log(error?'error':'info',s)}
function stopLive(){live=false;clearTimeout(timer);timer=null;ui()}
function setDisabled(id,value){const el=$(id);const next=!!value;if(el.disabled!==next)el.disabled=next}
let perfReport=null,perfRunning=false,perfAbort=false;
function ui(){
 if(!$('Root'))return;
 const diagnosing=!!window.ELMOS_DPI_DIAGNOSTIC?.isBusy();const connected=!!io,ready=connected&&identified&&!busy&&!fault,actionReady=connected&&identified&&(!busy||polling)&&!fault&&!diagnosing&&!pendingAction;
 $('HomeBack').disabled=(busy&&!polling)||diagnosing||!!pendingAction||(connected&&(!addressed||fault||mayPressure||!last?.actualReading?.valid||!last?.raw?.state?.includes('C0I')));
 $('Connection').textContent=identified&&!fault?'Verbunden':connected?'COM-Port offen':'Nicht verbunden';
 $('Connection').dataset.state=identified&&!fault?'connected':'offline';
 $('Connect').disabled=busy||connected||diagnosing;
 setDisabled('Disconnect',!connected||(!addressed&&(busy||mayPressure&&!$('Relieved').checked))||(addressed&&busy&&!polling)||diagnosing||!!pendingAction);
 $('Read').disabled=!ready;$('Live').disabled=!ready;$('Live').textContent=live?'Live-Abfrage stoppen':'Live-Abfrage starten';
 setDisabled('Arm',!(addressed?actionReady:ready)||armed||mayPressure||!$('Safe').checked);
 setDisabled('Apply',!(addressed?actionReady:ready)||!armed||mayPressure||!$('Safe').checked);
 const activeAdjust=armed&&driver?.verified&&last?.actualReading?.valid&&last?.targetReading?.valid&&last?.inLimits!==null&&/^REM.*C1I/.test(last?.raw?.state||'');
 setDisabled('Control',!addressed||!actionReady||!$('Safe').checked||(mayPressure&&!activeAdjust)||disconnectRequested);
 shown('Control',activeAdjust?'CONTROL · Sollwert ändern':'CONTROL');
 setDisabled('Zero',!(addressed?actionReady:ready)||!armed);
 setDisabled('Stop',!addressed||!connected||!identified||fault||diagnosing||pendingAction?.priority===true);
 shown('ActionStatus',pendingAction?pendingAction.label+' · wartet auf laufende RS232-Abfrage':venting?'Venten läuft · STOP möglich':commandPhase|| (busy&&!polling?'Befehl wird ausgeführt':''));
 if(addressed&&(armed||mayPressure)&&live)$('Live').disabled=true;
 // Polling must never disable an editable input or steal its focus.
 // Staging a target is independent of permission to transmit a command.
 const editingLocked=(busy&&!polling)||!!pendingAction;
 setDisabled('Max',editingLocked||armed||mayPressure||diagnosing);
 setDisabled('Target',editingLocked||diagnosing);
 setDisabled('DisplayUnit',editingLocked||diagnosing);
 setDisabled('Safe',editingLocked||armed||mayPressure||diagnosing);
 setDisabled('Relieved',editingLocked||(!mayPressure&&!reliefRequired)||diagnosing||(addressed&&!fault&&(!last?.raw?.state?.includes('C0I')||$('StateSimple').textContent!=='Aus')));
 if($('PerfStart')){const available=ready&&addressed&&deviceIsBar&&!armed&&!mayPressure&&!reliefRequired&&!pendingAction&&!diagnosing&&!window.ELMOS_BETA.otherBusy('manual');$('PerfStart').disabled=!available||!$('PerfSafe').checked||perfRunning;$('PerfStop').disabled=!perfRunning;$('PerfRounds').disabled=perfRunning;$('PerfSafe').disabled=perfRunning;$('PerfExport').disabled=!perfReport;}
 const recoveryNeeded=addressed&&mayPressure&&!armed&&!venting;
 $('ReleaseHint').hidden=addressed?!(disconnectRequested||recoveryNeeded):!mayPressure;
 $('CancelDisconnect').hidden=!addressed||!disconnectRequested;
 shown('ReleaseText',disconnectRequested?'Vor dem Trennen: Regler ausschalten und Anlage extern drucklos prüfen.':'Nach einem Fehler: Anlage extern drucklos prüfen und Regler ausschalten.');
 $('Arm').hidden=addressed;
 $('Apply').hidden=addressed;
 $('Setup').hidden=false;
 $('Setup').classList.toggle('mdpi-setup-ready',addressed&&armed);
 $('SafeRow').hidden=addressed&&armed;
 shown('SetupSummary',addressed&&armed?'Prüfplatz · max. '+limitText(limit):'Prüfplatz einrichten');
 for(const id of ['Baud','Bits','StopBits','Parity','Flow','Probe','Mode'])$(id).disabled=busy||connected;
 $('Export').disabled=!events.length;
 $('ControlNotice').hidden=!addressed;
 $('ControlFields').hidden=false;
 shown('ControlNotice',addressed?(armed?(mayPressure&&$('StateSimple').textContent==='Aus'?'Regler aus · VENT zum Druckabbau · max. ':'Bereit · max. ')+limitText(limit):mayPressure?($('StateSimple').textContent==='Ein'?'Regler noch ein · STOP drücken':'Regler aus · externe Druckfreiheit bestätigen'):'Einmal Prüfplatz bestätigen, dann CONTROL drücken.'):'Direct Mode · Beta');
 $('ProbeRow').hidden=addressed;
}
function schedule(){clearTimeout(timer);if(live&&!busy&&io&&identified&&!fault)timer=setTimeout(()=>run(()=>readAll({fast:addressed}),true),addressed?80:1200)}
function requestAction(fn,label,priority=false){
 if(!busy){run(fn);return}
 if(!addressed||(!polling&&!priority))return;
 if(pendingAction&&!priority)return;
 pendingAction={fn,label,priority,queuedAt:Date.now()};
 log('action-queued',{label,priority});ui();
}
function stopWaiting(){return pendingAction?.priority===true}
function pollStopCheckpoint(){return polling&&stopWaiting()}
async function run(fn,fromLive=false){if(busy)return;if(!fromLive)clearTimeout(timer);busy=true;polling=fromLive;let failed=false;ui();try{await fn()}catch(e){failed=true;fault=!!io?.readError;if(addressed&&armed&&mayPressure){armed=false;reliefRequired=true;$('Safe').checked=false;if(driver)driver.verified=false;}stopLive();if(addressed&&mayPressure&&identified&&!fault){live=true;log('recovery-monitoring',{reason:e.message});}if(e.controllerState){shown('State',e.controllerState);shown('StateSimple',e.controllerState.includes('C1I')?'Ein':'Aus')}status(e.message+(mayPressure?' · Druckzustand nicht als sicher bestätigt. Bei Gefahr extern entlasten.':''),true,!!e.completedSample&&!fault&&!mayPressure)}finally{
 busy=false;polling=false;const next=pendingAction;pendingAction=null;
 if(next&&io&&identified&&!fault&&(!failed||next.priority)){
  log('action-dispatch',{label:next.label,waitMs:Date.now()-next.queuedAt});ui();await run(next.fn);return
 }
 if(next){log('action-cancelled',{label:next.label,reason:'Abfragefehler oder Verbindung nicht verfügbar'});status('Vorgemerkter Befehl '+next.label+' nicht gesendet · '+$('Status').textContent,true)}
 ui();schedule()
}}
function shown(id,val){const el=$(id),next=val==null?'—':String(val);if(el.textContent!==next)el.textContent=next}
function parse(fn,raw){try{return fn(raw)}catch(e){log('parse-warning',e.message);return null}}
function showReading(r,k,h){showPressure(k,r.value);$(k).classList.toggle('mdpi-stale',!r.valid);shown(h,r.valid?'Gültig · '+new Date().toLocaleTimeString():'Ungültiger Rohwert · @'+(r.flags===null?'??':r.flags.toString(16).padStart(2,'0')))}
async function readAll({fast=false}={}){
 if(!identified||!driver)throw Error('DPI 520 nicht identifiziert');
 // D0/D1 select reported data only, not the pressure setpoint.
 if(addressed){
  const started=Date.now();
  const a=await driver.pressure(0,fast);showReading(a,'Actual','ActualHint');
  if(pollStopCheckpoint()){log('poll-yield-stop',{after:'actual'});return}
  let t;try{t=await driver.pressure(1,fast);showReading(t,'Setpoint','TargetHint')}finally{if(!io.readError)await driver.cmd('D0')}
  if(pollStopCheckpoint()){log('poll-yield-stop',{after:'target'});return}
  const stability=await driver.stability(fast);
  if(pollStopCheckpoint()){log('poll-yield-stop',{after:'stability'});return}
  const state=await driver.controllerState(),s=parse(P().dpiStatus,stability);
  const actual=a.raw,target=t.raw;
  last={at:new Date().toISOString(),actual:a.valid?a.value:null,target:t.valid?t.value:null,actualReading:a,targetReading:t,inLimits:s?.inLimits??null,raw:{actual,target,stability,state}};
  log('poll-duration',{ms:Date.now()-started,fast});
  shown('StateSimple',/C0I/i.test(state)?'Aus':/C1I/i.test(state)?'Ein':'Unbekannt');
  shown('Stable',s===null?'Ungültig · '+stability:s.inLimits?'Ja':'Nein');shown('State',state);log('sample',last);
  if(/C1I/.test(state)||a.valid&&Math.abs(a.value)>0.005){mayPressure=true;reliefRequired=true;}
  if(armed&&(!a.valid||!t.valid||s===null||a.value>limit+0.005||a.value< -0.005||t.value>limit||t.value<0)){
   const why=[!a.valid?'Ist-Druck ungültig: '+actual:null,!t.valid?'Soll-Druck ungültig: '+target:null,s===null?'In-Limits ungültig: '+stability:null,a.valid&&(a.value>limit+0.005||a.value< -0.005)?'Ist-Druck ausserhalb Grenze':null,t.valid&&(t.value>limit||t.value<0)?'Soll-Druck ausserhalb Grenze':null].filter(Boolean).join('; ');
   const wasRisk=mayPressure||!state.includes('C0I');
   armed=false;driver.verified=false;limit=null;$('Safe').checked=false;
   if(wasRisk){mayPressure=true;reliefRequired=true;try{await driver.stop()}catch(e){log('protective-stop-error',e.message)}}
   throw Error(why+' · Freigabe zurückgenommen'+(wasRisk?' · Druck extern prüfen':' · Regler war bereits aus'));
  }
  if(mayPressure&&!armed){status(state.includes('C1I')?'Regler noch ein · STOP drücken; bei Gefahr extern abschalten und entlasten.':'Regler aus · Druck extern sicher entlasten und bestätigen.',true,true)}else status('Adressiert verbunden · '+(armed?'Steuerung freigegeben':'Lesebetrieb')+(!a.valid||!t.valid?' · Druckdaten als ungültig markiert.':''));
  return;
 }
 await driver.cmd('D0');
 const actual=await driver.notation(1),stability=await driver.notation(3),state=await driver.notation(2);
 let target;try{await driver.cmd('D1');target=await driver.notation(1)}finally{await driver.cmd('D0')}
 const a=parse(P().dpiReading,actual),t=parse(P().dpiReading,target),s=parse(P().dpiStatus,stability);
 last={at:new Date().toISOString(),actual:a,target:t,inLimits:s?.inLimits??null,raw:{actual,target,stability,state}};
 showPressure('Actual',a);showPressure('Setpoint',t);shown('ActualHint',a===null?'Ungültige Antwort':'Gültig · '+new Date().toLocaleTimeString());shown('TargetHint',t===null?'Ungültige Antwort':'Gültig');$('Actual').classList.toggle('mdpi-stale',a===null);$('Setpoint').classList.toggle('mdpi-stale',t===null);shown('StateSimple',/C0I/i.test(state)?'Aus':/C1I/i.test(state)?'Ein':'Unbekannt');shown('Stable',s===null?stability:s.inLimits?'Ja':'Nein');shown('State',state);
 if(armed&&(a===null||t===null||s===null||a>limit+0.001||a< -0.001||t>limit||t<0)){mayPressure=true;armed=false;stopLive();throw Error('Messwert, Status oder Druckgrenze unplausibel; Steuerung gesperrt. Druck extern prüfen.')}
 if(!armed&&(/C1/i.test(state)||a===null||Math.abs(a)>0.001))mayPressure=true;
 log('sample',last);
}
async function connect(reuse=null){
 if(window.ELMOS_DPI_DIAGNOSTIC?.isBusy()||B.otherBusy('manual'))throw Error('Zuerst andere automatische Vorgänge abschliessen');
 if(!navigator.serial||!window.isSecureContext)throw Error('Web Serial benötigt Chrome/Edge über HTTPS');
 if(!P()||!window.ELMOS_AUTO_CAL)throw Error('Drucktransport nicht geladen');
 const port=reuse?.port||await navigator.serial.requestPort();window.ELMOS_AUTO_CAL.reservePressurePort(port);
 addressed=$('Mode').value==='addressed';if(addressed&&!window.ELMOS_DPI_ADDRESSED)throw Error('Adressiertes Lesemodul fehlt');
 if(addressed){
 identified=false;armed=false;mayPressure=false;reliefRequired=false;disconnectRequested=false;fault=false;limit=null;fullScale=null;last=null;$('Safe').checked=false;$('Relieved').checked=false;
 deviceIsBar=false;displayValues={Actual:null,Setpoint:null};updatePressureUnits();
 for(const id of ['Actual','Setpoint','Stable','State','StateSimple','Identity','Unit','Range','ActualHint','TargetHint'])shown(id,null);
 let lastError;
 for(let attempt=1;attempt<=3;attempt++){
  status('DPI 520 verbinden · Versuch '+attempt+'/3');
  const candidate=new (P().Transport)(port,settings(),log);io=candidate;
  log('serial-settings',settings());log('connect-attempt',attempt);
  try{
   await candidate.open({addressedStartup:true});
   try{log('modem-signals',await port.getSignals())}catch(e){log('modem-signals-unavailable',e.message)}
   driver=new window.ELMOS_DPI_ADDRESSED.ReadOnly(io);
   const id=await driver.identify();if(reuse?.identity&&String(id).trim()!==String(reuse.identity).trim())throw Error('Gespeicherte DPI-Identität nicht bestätigt. Gerät manuell wählen.');fullScale=P().gaugeRange(id);
   shown('Identity',id+' · Adresse '+driver.address);shown('Range',limitText(fullScale));identified=true;
   const unit=await driver.notation(4);driver.reporting=/^@1/.test(unit);shown('Unit',unit);deviceIsBar=/U\s*bar\s*$/i.test(unit);updatePressureUnits();
   await readAll();live=true;window.ELMOS_AUTO_CAL.rememberDpi(port,settings(),id);log('connect-success',{attempt,address:driver.address});return;
  }catch(e){
   lastError=e;identified=false;log('connect-attempt-error',{attempt,message:e.message,name:e.name,partial:io.buffer,queue:io.queue});
   if(driver?.cleanup&&!io.readError)try{await driver.cleanup()}catch(clean){log('address-cleanup-error',clean.message)}
   try{await candidate.close();io=null;driver=null;log('connect-attempt-port-closed',attempt)}catch(closeError){throw Error('COM-Port konnte nicht geschlossen werden: '+closeError.message)}
   if(attempt<3)await new Promise(r=>setTimeout(r,350));
  }
 }
 throw Error('DPI 520 nicht erkannt nach 3 Versuchen: '+(lastError?.message||'Unbekannter Fehler')+' · JSON exportieren');
 }
 const candidate=new (P().Transport)(port,settings(),log);log('serial-settings',settings());
 try{await candidate.open();io=candidate}catch(e){if(candidate.reader||candidate.writer)try{await candidate.close()}catch{}throw e}
 driver=new (P().Dpi)(io);identified=false;armed=false;mayPressure=false;fault=false;limit=null;fullScale=null;last=null;$('Safe').checked=false;$('Relieved').checked=false;
 deviceIsBar=false;displayValues={Actual:null,Setpoint:null};updatePressureUnits();
 for(const id of ['Actual','Setpoint','Stable','State','StateSimple','Identity','Unit','Range','ActualHint','TargetHint'])shown(id,null);
 try{log('modem-signals',await port.getSignals())}catch(e){log('modem-signals-unavailable',e.message)}
 let id;
 try{if($('Probe').value==='split'){await io.send('N5');await new Promise(r=>setTimeout(r,150));id=await io.query('\r',{identityEcho:true})}else{id=await io.query('N5\r',{identityEcho:true})}}catch(e){log('rx-partial',{text:io.buffer,hex:Array.from(io.buffer,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join(' '),unsolicited:io.queue});try{log('modem-signals-after',await port.getSignals())}catch{}const rx=events.filter(e=>e.type==='rx-bytes');throw Error(e.message+' · RX siehe Logger, auch unvollständige Antwort.');}shown('Identity',id);if(io.identityEchoSeen){log('identity-with-echo',id);throw Error('Geräteantwort mit Befehlsecho empfangen. Vor weiterer Kommunikation STACKING=0 und PC/Direct Mode prüfen; Drucksteuerung bleibt gesperrt.')}
 if(!/^DPI\s*520/i.test(id))throw Error('DPI 520 nicht eindeutig erkannt: '+id);
 identified=true;fullScale=parse(P().gaugeRange,id);shown('Range',limitText(fullScale));
 const unit=await driver.notation(4);shown('Unit',unit);deviceIsBar=/U\s*bar\s*$/i.test(unit);updatePressureUnits();log('identity',{id,unit,fullScale});
 await readAll();status('DPI 520 erkannt. Nur Diagnose; kein Drucksollwert gesendet.');live=true;
}
async function arm(){
 if(!identified||fault||!$('Safe').checked)throw Error('Prüfplatz und Druckgrenze bestätigen');
 const max=inputBar('Max');if(!$('Max').value||!Number.isFinite(max)||max<=0||!Number.isFinite(fullScale)||max>fullScale)throw Error('Positive Prüfplatzgrenze eingeben; maximal bestätigter Gerätebereich: '+limitText(fullScale));
 if(addressed){
  if(mayPressure)throw Error('Zuerst Druckzustand extern klären');
  const info=await driver.init(max,fullScale);
  try{
   await readAll();
   if(mayPressure||!last?.raw?.state?.includes('C0I')||last.actual===null||last.target===null||last.inLimits===null||Math.abs(last.actual)>0.005||last.target<0||last.target>max){
    const e=Error('Freigabe nicht möglich: Ist '+last?.raw?.actual+'; Soll '+last?.raw?.target+'; In-Limits '+last?.raw?.stability+'; Status '+last?.raw?.state);e.completedSample=true;for(const [k,r] of [['ActualHint',last?.actualReading],['TargetHint',last?.targetReading]])if(r?.valid)shown(k,'Letzter gültiger Wert · Live-Abfrage gestoppt');throw e;
   }
   limit=max;armed=true;live=true;$('Setup').open=false;log('control-enabled',info);status('Steuerung freigegeben · Regler aus · kein Druckbefehl gesendet');
  }catch(e){armed=false;driver.verified=false;limit=null;$('Safe').checked=false;throw e}
  return
 }
 const state=await driver.notation(2);if(!/C0/i.test(state))throw Error('Regler am Gerät zuerst ausschalten: '+state);
 const rawUnit=await driver.notation(4);if(!/U\s*bar\s*$/i.test(rawUnit))throw Error('DPI am Gerät auf bar einstellen: '+rawUnit);
 const reading=P().dpiReading(await (async()=>{await driver.cmd('D0');return driver.notation(1)})());
 if(Math.abs(reading)>0.001)throw Error('Vor Freigabe Druck extern auf 0 bar rel. entlasten');
 const info=await driver.init(max);limit=max;armed=true;mayPressure=false;log('control-enabled',info);status('Drucksteuerung freigegeben bis '+limitText(max)+'. Noch keine Druckvorgabe.');
}
async function apply(){
 if(!armed||!$('Safe').checked)throw Error('Drucksteuerung nicht freigegeben');
 if(!$('Target').value.trim())throw Error('Sollwert eingeben');
 const target=inputBar('Target');P().checkTarget(target,limit);
 if(addressed){if(mayPressure)throw Error('Zuerst Regler stoppen und Anlage extern prüfen');const got=await driver.setpoint(target);log('setpoint-verified',got);await readAll();return}
 mayPressure=true;$('Relieved').checked=false;await driver.setPressure(target);status('Sollwert '+limitText(target)+' gesendet; Ist-Druck beobachten.');await readAll();
}
function validatedTarget(){
 const target=inputBar('Target'),max=armed?limit:inputBar('Max');
 if(!Number.isFinite(max)||max<=0||!Number.isFinite(fullScale)||max>fullScale)throw Error('Prüfplatzgrenze prüfen');
 P().checkTarget(target,max);
 if(!Number.isFinite(target)||target<=0)throw Error('Positiven Sollwert eingeben. Für 0 bitte VENT verwenden.');
 if(Math.abs(Math.round(target*1000)/1000-target)>1e-8)throw Error('Auflösung: 1 mbar / 0.001 bar');
 return target;
}
function requestControl(){
 // Capture the actual requested value at the click, not a later display edit.
 let target;try{target=validatedTarget()}catch(e){shown('ActionStatus',e.message);log('target-input-rejected',e.message);return}
 const requestedAt=Date.now();
 log('control-request',{target,requestedAt});
 requestAction(()=>control(target,requestedAt),'CONTROL '+limitText(target));
}
async function control(target=validatedTarget(),requestedAt=Date.now()){
 if(!addressed||!$('Safe').checked||disconnectRequested)throw Error('Prüfplatz bestätigen');
 if(target!==validatedTarget())throw Error('Sollwert wurde zwischenzeitlich geändert');
 if(mayPressure){
  if(!armed||!driver?.verified||!last?.actualReading?.valid||!last?.targetReading?.valid||last?.inLimits===null||!/^REM.*C1I/.test(last?.raw?.state||''))throw Error('Aktive Regelung nicht eindeutig bestätigt');
  if(stopWaiting())return;
  try{
   commandPhase='Sollwert '+limitText(target)+' · Vorprüfung';ui();
   status('Sollwert ändern · '+limitText(target));
   const result=await driver.updateSetpoint(target,{shouldStop:stopWaiting,onSent:p=>{commandPhase='Sollwert '+limitText(p)+' gesendet · Rücklesung läuft';ui();log('control-sent',{target:p,ms:Date.now()-requestedAt})},onReadback:p=>{showPressure('Setpoint',p);$('Setpoint').classList.remove('mdpi-stale');shown('TargetHint','Sollwert rückgelesen · Reglerstatus wird geprüft');commandPhase='Sollwert rückgelesen · Statusprüfung';ui();log('control-readback',{target:p,ms:Date.now()-requestedAt})}});
   if(result?.interrupted||stopWaiting())return;
   log('active-setpoint-verified',{...result,msFromClick:Date.now()-requestedAt});showPressure('Setpoint',result.target);shown('TargetHint','Rücklesung bestätigt · '+new Date().toLocaleTimeString());live=true;
   commandPhase='Sollwert bestätigt · Live-Abfrage';ui();
   await readAll({fast:true});
  }catch(e){
   armed=false;driver.verified=false;$('Safe').checked=false;reliefRequired=true;
   if(!io.readError&&!stopWaiting())try{await driver.stop();log('active-change-protective-stop','C0 bestätigt')}catch(stopError){log('protective-stop-error',stopError.message)}
   throw e;
  }finally{commandPhase='';ui()}
  return;
 }
 if(!armed)await arm();
 if(stopWaiting())return;
 if(!armed||mayPressure||!$('Safe').checked)throw Error('Steuerung nicht freigegeben');
 P().checkTarget(target,limit);
 mayPressure=true;reliefRequired=true;$('Relieved').checked=false;
 const result=await driver.control(target,{shouldStop:stopWaiting});live=true;
 if(result?.interrupted||stopWaiting())return;
 await readAll();
}
function stoppedSessionValid(sample,max,range){
 return !!(sample?.actualReading?.valid&&sample?.targetReading?.valid&&Number.isFinite(sample.actual)&&Number.isFinite(sample.target)&&typeof sample.inLimits==='boolean'&&/^REM.*C0I/.test(sample.raw?.state||'')&&Number.isFinite(max)&&max>0&&max<=range&&sample.actual>=-0.005&&sample.actual<=max+0.005&&sample.target>=0&&sample.target<=max);
}
async function stopControl(){
 if(!addressed||!identified)throw Error('DPI nicht identifiziert');
 const sessionLimit=limit,retain=armed&&driver.verified&&$('Safe').checked&&!fault;
 mayPressure=true;reliefRequired=true;$('Relieved').checked=false;armed=false;driver.verified=false;$('Safe').checked=false;live=true;ui();
 status('STOP · Regler-Aus wird überprüft');
 const state=await driver.stop();log('stop-verified',state);shown('State',state);shown('StateSimple','Aus');
 if(retain)await driver.unit();
 await readAll();
 if(retain&&!fault&&stoppedSessionValid(last,sessionLimit,fullScale)){
  limit=sessionLimit;armed=true;driver.verified=true;$('Safe').checked=true;
  mayPressure=Math.abs(last.actual)>0.005;
  log('stop-session-retained',{limit,actual:last.actual,mayPressure});
  status(mayPressure?'Regler aus · VENT zum Druckabbau verfügbar.':'Regler aus · bereit für nächsten Sollwert.');
 }else status('Regler aus bestätigt. Restdruck möglich; extern entlasten und prüfen.');
}
async function zero(){
 if(addressed){
  if(!armed)throw Error('Steuerung nicht freigegeben; extern entlasten');
  mayPressure=true;reliefRequired=true;$('Relieved').checked=false;status('Venten auf 0 bar · beaufsichtigen');
  const sessionLimit=limit;venting=true;ui();let result;
  try{result=await driver.vent({shouldStop:stopWaiting,onProgress:bar=>{showPressure('Actual',bar);$('Actual').classList.remove('mdpi-stale');shown('ActualHint','Venten · '+new Date().toLocaleTimeString());log('vent-progress',{bar})}});log('zero-result',result)}catch(e){$('Safe').checked=false;throw e}finally{venting=false;armed=false;driver.verified=false}
  live=true;if(stopWaiting()){$('Safe').checked=false;status('Venten durch STOP unterbrochen · Restdruck möglich');return}
  await readAll();
  if(result?.zeroReached&&!result.interrupted&&last?.actualReading?.valid&&last?.targetReading?.valid&&Math.abs(last.actual)<=0.005&&last.target===0&&last.inLimits!==null&&/^REM.*C0I/.test(last.raw.state)&&Number.isFinite(sessionLimit)&&sessionLimit>0&&sessionLimit<=fullScale&&$('Safe').checked&&!stopWaiting()){
   limit=sessionLimit;armed=true;driver.verified=true;mayPressure=false;
   log('vent-cycle-ready',{actual:last.actual,limit,reliefRequired});
   status('0 bar angefahren · Regler aus · bereit für nächsten Sollwert');
  }else{$('Safe').checked=false;status('Venten beendet · Druckzustand extern prüfen und erneut freigeben',true)}
  return;
 }
 if(!armed)throw Error('Steuerung nicht freigegeben; extern entlasten');
 mayPressure=true;$('Relieved').checked=false;status('0 bar anfahren und Regler ausschalten. Druck extern überwachen.');
 const result=await driver.vent(60000,0.001);log('zero-result',result);armed=false;driver.verified=false;mayPressure=false;$('Safe').checked=false;
 status('0 bar gemessen, Regler aus bestätigt. Keine bestätigte physische Entlüftung; extern prüfen.');await readAll();
}
async function disconnect(){
 const previousPort=io?.port;
 if((mayPressure||reliefRequired)&&!$('Relieved').checked)throw Error('Druck zuerst auf 0 bringen bzw. externe Entlastung bestätigen');
 stopLive();if(addressed&&driver?.cleanup)try{await driver.cleanup()}catch(e){log('address-cleanup-error',e.message)}await io.close();window.ELMOS_AUTO_CAL.forgetDpi(previousPort);io=null;driver=null;identified=armed=mayPressure=reliefRequired=disconnectRequested=fault=false;limit=null;$('Setup').open=true;$('Safe').checked=false;$('Relieved').checked=false;$('Actual').classList.add('mdpi-stale');$('Setpoint').classList.add('mdpi-stale');shown('ActualHint','Letzter Wert · getrennt');shown('TargetHint','Letzter Wert · getrennt');status('COM-Port geschlossen. Keine automatische Druckänderung beim Trennen.');
}
function drawPerf(){
 const body=$('PerfResults');if(!body)return;body.replaceChildren();
 for(const p of perfReport?.profiles||[]){const s=p.stats||window.ELMOS_DPI_ADDRESSED.statistics(p.rows);const tr=document.createElement('tr');for(const x of [p.label,s.valid+' / '+s.count,s.medianMs===null?'—':s.medianMs.toFixed(0),s.p95Ms===null?'—':s.p95Ms.toFixed(0),s.validHz.toFixed(2),s.eoc,s.inLimitsFlags]){const td=document.createElement('td');td.textContent=x;tr.append(td)}body.append(tr)}
 const all=perfReport?.profiles||[],best=all.filter(p=>p.id.startsWith('stress-')&&p.stats?.valid===p.expected&&p.stats.count===p.expected).sort((a,b)=>b.stats.validHz-a.stats.validHz)[0],base=all.find(p=>p.id==='current')?.stats;
 $('PerfSummary').textContent=best?'Schnellster bestandener Dauertest: '+best.label+' · '+best.stats.validHz.toFixed(2)+' gültige Antworten/s · Median '+best.stats.medianMs.toFixed(0)+' ms. '+(base?.medianMs?'Bisheriger kompletter Abfragezyklus: '+base.medianMs.toFixed(0)+' ms. ':'')+'Antwortfrequenz ist nicht automatisch Konversionsfrequenz.':'Noch kein bestandener Dauertest. Die schnellsten Kandidaten werden nach der Matrix erneut geprüft.';
}
async function startPerf(){
 if(perfRunning||busy||!io||!identified||!addressed||!deviceIsBar||armed||mayPressure||reliefRequired||fault||pendingAction||!$('PerfSafe').checked||B.otherBusy('manual'))return;
 stopLive();perfRunning=true;perfAbort=false;const rounds=Number($('PerfRounds').value);perfReport={schema:'elmos-dpi520-performance-v2',appVersion:document.body.dataset.appVersion,serial:settings(),identity:$('Identity').textContent,events:[]};drawPerf();ui();
 const origLog=io.log;io.log=(type,data)=>{origLog?.(type,data);if(perfReport.events.length<30000)perfReport.events.push({tMs:performance.now(),type,data});else perfReport.eventsDropped=(perfReport.eventsDropped||0)+1};
 try{
  await run(async()=>{
   try{await window.ELMOS_DPI_ADDRESSED.benchmark(driver,{rounds,abort:()=>perfAbort,onProgress:({i,j,total,rounds,profile})=>{$('PerfProgress').max=total;$('PerfProgress').value=i+j/rounds;$('PerfStatus').textContent=(i+1)+' / '+total+' · '+profile.label+' · '+j+' / '+rounds;drawPerf()},report:perfReport});$('PerfStatus').textContent=perfReport.completed?'Test abgeschlossen · '+(perfReport.validation||[]).filter(v=>v.passed).length+' Dauertests bestanden · JSON exportieren.':'Test beendet · Wiederherstellung prüfen.';}
   catch(e){$('PerfStatus').textContent=e.message;throw e}
   finally{drawPerf();if(perfReport.restoreError){$('PerfStatus').textContent+=' · '+perfReport.restoreError;fault=true;}if(io?.readError)fault=true}
  });
 }finally{if(io)io.log=origLog;perfRunning=false;$('PerfSafe').checked=false;ui();}
}
function exportPerf(){if(!perfReport)return;const url=URL.createObjectURL(new Blob([JSON.stringify(perfReport,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='ELMOS_DPI520_Performance_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function exportLog(){const url=URL.createObjectURL(new Blob([JSON.stringify(snapshot(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='ELMOS_DPI520_Manual_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function openPage(){
 if(!$('Root'))return;
 window.ELMOS_GUIDED_API?.closeSettings?.();
 $('Root').hidden=false;document.body.classList.add('mdpi-page-active');
 history.replaceState(history.state,'',location.pathname+location.search+'#dpi520');
 document.title='DPI 520 – Druckregler';window.scrollTo(0,0);ui();
 void restoreKnownDpi();
}
async function restoreKnownDpi(){
 if(io||busy||$('Root').hidden||B.otherBusy('manual'))return;
 try{
  const saved=await window.ELMOS_AUTO_CAL?.restoreDpi?.();
  if(!saved||io||busy||$('Root').hidden||B.otherBusy('manual'))return;
  const cfg=saved.settings;$('Mode').value='addressed';
  for(const [id,key] of Object.entries({Baud:'baudRate',Bits:'dataBits',Parity:'parity',StopBits:'stopBits',Flow:'flowControl'}))if(cfg[key]!=null)$(id).value=String(cfg[key]);
  await run(()=>connect(saved));
 }catch(e){status('Automatische DPI-Verbindung: '+e.message,true);}
}
async function parkForNavigation(){
 if(!io){hidePage();return}
 if(!addressed||fault||mayPressure||pendingAction)throw Error('Vor dem Wechsel Regler ausschalten und Druck abbauen.');
 stopLive();
 await driver.unit();const state=await driver.controllerState(0),actual=await driver.requirePressure(0,true);
 if(!state.includes('C0I')||Math.abs(actual)>0.005)throw Error('Vor dem Wechsel Regler ausschalten und Anlage entlasten.');
 await driver.cleanup();await io.close();io=null;driver=null;identified=armed=mayPressure=reliefRequired=disconnectRequested=fault=false;limit=null;$('Safe').checked=false;$('Relieved').checked=false;
 log('navigation-port-parked',{actual,state});status('DPI-Port bleibt für die App gespeichert.');hidePage();
}
function closePage(){
 if(window.ELMOS_DPI_DIAGNOSTIC?.isBusy()||busy&&!polling||pendingAction)return;
 if(io){requestAction(parkForNavigation,'Seitenwechsel');return}
 hidePage()
}
function hidePage(){
 $('Root').hidden=true;document.body.classList.remove('mdpi-page-active');
 if(location.hash==='#dpi520')history.replaceState(history.state,'',location.pathname+location.search);
 document.title='ELMOS E703.11 – Kalibrierassistent';window.scrollTo(0,0);
}
function mountHomeTile(){
 const grid=document.querySelector('#gwPage0 .gw-task-diagnostics .gw-task-grid');
 if(!grid||$('Home'))return;
 const tile=document.createElement('button');tile.type='button';tile.id='mdpiHome';tile.className='gw-choice';
 tile.innerHTML='<span class="gw-choice-icon">↗</span><strong>DPI 520 · Manueller Test</strong><small>'+(dpiEnabled?'Druckregler verbinden, Live-Werte und manuelle Steuerung · ohne Sensor.':'DPI 520 in den Beta-Einstellungen aktivieren und neu laden.')+'</small>';
 tile.addEventListener('click',()=>{
  if(dpiEnabled){openPage();return}
  const root=document.getElementById('betaFeatureSettings'),panel=document.getElementById('settingsPanel'),open=document.getElementById('settingsOpen');
  if(!root||!panel||!open)return;
  if(panel.hidden)open.click();
  requestAnimationFrame(()=>root.scrollIntoView({block:'start',behavior:'smooth'}));
 });
 grid.append(tile);
}
function mount(){
 mountHomeTile();
 const observer=new MutationObserver(mountHomeTile);observer.observe(document.body,{childList:true,subtree:true});
 if(!dpiEnabled)return;
 const host=document.querySelector('body > .wrap');if(!host||$('Root'))return;
 const s=document.createElement('section');s.id='mdpiRoot';s.className='mdpi-page';s.hidden=true;
 s.innerHTML="<header class=\"mdpi-head\"><div><div class=\"eyebrow\">DPI 520 · MANUELLER BETRIEB · BETA · <span id=\"mdpiVersion\"></span></div><h1>Druckregler</h1><p class=\"muted\">Unabhängig vom ELMOS-Sensor</p></div><div class=\"mdpi-actions\"><span id=\"mdpiConnection\" class=\"mdpi-chip\">Nicht verbunden</span><button type=\"button\" id=\"mdpiHomeBack\">⌂ Home</button></div></header>\n<div class=\"mdpi-section mdpi-connect\"><div class=\"mdpi-actions\"><button class=\"primary\" id=\"mdpiConnect\">COM-Port verbinden</button><button id=\"mdpiDisconnect\">Trennen</button><button id=\"mdpiLive\">Live-Abfrage starten</button><button id=\"mdpiRead\">Einmal lesen</button></div><p id=\"mdpiActionStatus\" class=\"muted\" aria-live=\"polite\"></p><p id=\"mdpiStatus\" role=\"status\" aria-live=\"polite\" class=\"callout\">Nicht verbunden</p></div>\n<div class=\"mdpi-dashboard\"><article class=\"mdpi-section mdpi-value\"><small>Ist-Druck</small><div><strong id=\"mdpiActual\">—</strong> <span id=\"mdpiUnitLabel\">bar</span></div><p id=\"mdpiActualHint\" class=\"muted\">Noch keine Messung</p></article><article class=\"mdpi-section mdpi-value\"><small>Soll-Druck</small><div><strong id=\"mdpiSetpoint\">—</strong> <span id=\"mdpiTargetUnit\">bar</span></div><p id=\"mdpiTargetHint\" class=\"muted\">Noch keine Messung</p></article><article class=\"mdpi-section mdpi-state\"><small>Reglerstatus</small><strong id=\"mdpiStateSimple\">—</strong><span class=\"muted\">In-Limits: <b id=\"mdpiStable\">—</b></span><code id=\"mdpiState\">—</code></article><article class=\"mdpi-section mdpi-state\"><small>Messbereich</small><strong id=\"mdpiRange\">—</strong><span id=\"mdpiIdentity\">—</span><span class=\"muted\" id=\"mdpiUnit\">—</span></article></div>\n<section class=\"mdpi-section\"><div class=\"mdpi-loghead\"><h2>Drucksteuerung</h2><label class=\"mdpi-unit-choice\">Einheit <select id=\"mdpiDisplayUnit\" aria-label=\"Druckeinheit\"><option value=\"bar\">bar</option><option value=\"mbar\">mbar</option></select></label></div><p class=\"callout\" id=\"mdpiControlNotice\">Beta-Steuerung: zuerst Prüfplatz freigeben.</p><div id=\"mdpiControlFields\"><details id=\"mdpiSetup\" class=\"mdpi-details mdpi-setup\" open><summary id=\"mdpiSetupSummary\">Prüfplatz einrichten</summary><label class=\"mdpi-limit\"><span>Max. Prüfdruck [<span id=\"mdpiMaxUnit\">bar</span> rel.]</span><input id=\"mdpiMax\" type=\"number\" min=\"0\" step=\"any\" placeholder=\"Prüfplatzgrenze\"></label><label class=\"toggle\" id=\"mdpiSafeRow\"><input id=\"mdpiSafe\" type=\"checkbox\"> Prüfplatz, Prüfling und unabhängige mechanische Begrenzung / Entlastung geprüft.</label></details><label class=\"mdpi-target\"><span>Sollwert [<span id=\"mdpiInputUnit\">bar</span> rel.]</span><input id=\"mdpiTarget\" type=\"number\" min=\"0\" step=\"0.001\" placeholder=\"Sollwert\"></label><div class=\"mdpi-actions\"><button id=\"mdpiArm\">Steuerung freigeben</button><button id=\"mdpiApply\">Sollwert übernehmen</button><button class=\"primary mdpi-operate\" id=\"mdpiControl\">CONTROL</button><button class=\"mdpi-operate\" id=\"mdpiZero\">VENT</button><button class=\"mdpi-operate\" id=\"mdpiStop\">STOP</button></div></div><div class=\"mdpi-recovery\" id=\"mdpiReleaseHint\" hidden><p id=\"mdpiReleaseText\" class=\"muted\">Anlage extern drucklos prüfen.</p><div class=\"mdpi-actions\"><label class=\"toggle\"><input id=\"mdpiRelieved\" type=\"checkbox\"> Druckfreiheit und Regler-Aus bestätigt</label><button type=\"button\" id=\"mdpiCancelDisconnect\" hidden>Abbrechen</button></div></div><p class=\"muted mdpi-control-foot\">VENT und STOP sind kein Not-Aus.</p></section>\n<section class=\"mdpi-section\"><details class=\"mdpi-details\"><summary>RS232-Einstellungen</summary><div class=\"mdpi-fields\"><label>Protokoll<select id=\"mdpiMode\"><option value=\"addressed\" selected>Addressed · Beta</option><option value=\"direct\">Direct · Beta</option></select></label><label>Baudrate<select id=\"mdpiBaud\"><option>1200</option><option>2400</option><option>4800</option><option selected>9600</option><option>19200</option></select></label><label>Datenbits<select id=\"mdpiBits\"><option>7</option><option selected>8</option></select></label><label>Parität<select id=\"mdpiParity\"><option value=\"none\">Keine</option><option value=\"even\">Gerade</option><option value=\"odd\" selected>Ungerade</option></select></label><label>Stopbits<select id=\"mdpiStopBits\"><option>1</option><option>2</option></select></label><label>Flusskontrolle<select id=\"mdpiFlow\"><option value=\"none\">Keine</option><option value=\"hardware\">RTS/CTS</option></select></label><label id=\"mdpiProbeRow\">Identifikationsabfrage<select id=\"mdpiProbe\"><option value=\"combined\">N5 + CR zusammen</option><option value=\"split\">N5, 150 ms Pause, CR</option></select></label></div><p class=\"muted\">Standard: 9600 8O1 · Addressed · Adresse automatisch · Prüfsumme aktiv. Steuerbefehle zuerst bei physisch getrennter Druckversorgung testen.</p></details></section>\n<section class=\"mdpi-section\"><details class=\"mdpi-details\"><summary>Automatische Diagnose</summary><div id=\"mdpiDiagHost\"></div></details></section>\n<section class=\"mdpi-section\"><div class=\"mdpi-loghead\"><h2>Kommunikationsprotokoll</h2><button id=\"mdpiExport\">JSON exportieren</button></div><details class=\"mdpi-details\"><summary>TX/RX-Logger anzeigen</summary><textarea id=\"mdpiLog\" class=\"mono\" readonly rows=\"10\"></textarea><button id=\"mdpiClear\">Log leeren</button></details></section>";
 const perf=document.createElement('section');perf.className='mdpi-section';perf.innerHTML='<details class="mdpi-details"><summary>DPI 520 · Performance-Test</summary><p>Prüft bis zu 13 Wartezeiten, D0/N1 einzeln und zusammen, wiederholtes TALK, Format- und Quellenwechsel sowie N7/N8-Konfiguration. Die drei schnellsten fehlerfreien Profile werden im Dauertest bestätigt. Keine Sollwert-, Regler- oder Baudratenänderung. Nur bei Regler aus und physisch getrennter Druckversorgung.</p><label class="toggle"><input id="mdpiPerfSafe" type="checkbox"> Druckversorgung getrennt, Anlage drucklos und Regler aus bestätigt.</label><label>Wiederholungen pro Profil <select id="mdpiPerfRounds"><option value="5" selected>5 · Kurztest (34 Profile + Dauertests)</option><option value="20">20 · Volltest (66 Profile + Dauertests)</option></select></label><div class="mdpi-actions"><button type="button" class="primary" id="mdpiPerfStart">Performance-Test starten</button><button type="button" id="mdpiPerfStop" disabled>Abbrechen</button><button type="button" id="mdpiPerfExport" disabled>Performance-JSON exportieren</button></div><progress id="mdpiPerfProgress" max="1" value="0" style="width:100%"></progress><p id="mdpiPerfStatus" role="status">DPI verbinden, Live-Abfrage stoppen und Test freigeben.</p><p id="mdpiPerfSummary"></p><div style="overflow-x:auto"><table style="width:100%;font-size:12px;text-align:left"><thead><tr><th>Profil</th><th>Gültig</th><th>Median ms</th><th>P95 ms</th><th>Antworten/s</th><th>EOC</th><th>In-Limits Bit</th></tr></thead><tbody id="mdpiPerfResults"></tbody></table></div></details>';s.insertBefore(perf,s.lastElementChild);
 host.append(s);$('PerfStart').onclick=startPerf;$('PerfStop').onclick=()=>{perfAbort=true;$('PerfStatus').textContent='Abbruch angefordert'};$('PerfExport').onclick=exportPerf;$('PerfSafe').onchange=ui;$('DisplayUnit').onchange=()=>setDisplayUnit($('DisplayUnit').value);updatePressureUnits();shown('Version','v'+document.body.dataset.appVersion);$('HomeBack').onclick=closePage;
 $('Connect').onclick=()=>run(connect);$('Disconnect').onclick=()=>{
 if(addressed&&(mayPressure||reliefRequired)){
  disconnectRequested=true;ui();return
 }
 requestAction(disconnect,'Trennen')
};$('CancelDisconnect').onclick=()=>{disconnectRequested=false;$('Relieved').checked=false;ui()};$('Read').onclick=()=>run(readAll);
 $('Live').onclick=()=>{if(live)stopLive();else{live=true;ui();run(()=>readAll({fast:addressed}),true)}};
 $('Arm').onclick=()=>requestAction(arm,'Freigabe');$('Apply').onclick=()=>requestAction(apply,'Sollwert');$('Control').onclick=requestControl;$('Zero').onclick=()=>requestAction(zero,'VENT');$('Stop').onclick=()=>requestAction(stopControl,'STOP',true);$('Log').closest('details')?.addEventListener('toggle',renderLog);
 $('Mode').onchange=()=>{addressed=$('Mode').value==='addressed';$('Parity').value=addressed?'odd':'none';ui()};addressed=$('Mode').value==='addressed';$('Safe').onchange=ui;$('Relieved').onchange=()=>{
 if(!$('Relieved').checked||!addressed){ui();return}
 if(fault){if(disconnectRequested)run(disconnect);else ui();return}
 requestAction(async()=>{
  try{
   const state=await driver.controllerState(0);
   log('external-relief-confirmed',{state});
   mayPressure=false;reliefRequired=false;armed=false;driver.verified=false;$('Safe').checked=false;
   if(disconnectRequested){await disconnect();return}
   $('Relieved').checked=false;$('Setup').open=true;await readAll();status(mayPressure?'Druckzustand weiterhin unklar · extern prüfen':'Regler aus · Prüfplatz bestätigen und CONTROL drücken',mayPressure,true)
  }catch(e){$('Relieved').checked=false;throw e}
 },'Druckfreiheit prüfen')
};$('Export').onclick=exportLog;$('Clear').onclick=()=>{events=[];$('Log').value='';ui()};
 ui();if(location.hash==='#dpi520')openPage();
}
window.addEventListener('beforeunload',e=>{if(io&&(armed||mayPressure||reliefRequired)){e.preventDefault();e.returnValue=''}});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();