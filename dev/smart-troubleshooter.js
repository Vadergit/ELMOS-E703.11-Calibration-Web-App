(function(){
'use strict';
const C=window.SmartTroubleshooter,host=()=>window.ELMOS_SMART_USB,key='elmos-smart-usb-report-v1';
let dialog,report,busy=false,stop=false,answer=null,port,reader,writer,buffer='',storageError='',broken=false;
const el=id=>dialog.querySelector('#smart-'+id),now=()=>new Date().toISOString();
function save(){try{localStorage.setItem(key,JSON.stringify(report));storageError='';}catch(e){storageError='Lokale Zwischenspeicherung fehlgeschlagen: '+e.message;}el('storage').textContent=storageError;}
function note(label,data={}){report.events.push({at:now(),label,data});el('stage').textContent=label;el('history').textContent=report.events.slice(-12).map(e=>e.at.slice(11,19)+'  '+e.label).join('\n');save();}
function init(){if(dialog)return;dialog=document.createElement('dialog');dialog.id='smartTroubleshooterDialog';dialog.style.cssText='width:min(780px,94vw);max-height:90vh;overflow:auto;padding:20px;color:var(--ink);background:var(--paper,#fff);border:1px solid var(--line,#888);border-radius:12px';
dialog.innerHTML='<h2>Smart Troubleshooter · USB</h2><p>ESP32-C3 v0.41 / E703.11 · Prüfplatz. Analogausgang kann während der Prüfung vorübergehend ungültig sein. Keine permanente NVM-Programmierung.</p><section id="smart-intake"><label>Sensor-ID (optional) <input id="smart-id"></label><p><label>Hat der Sensor früher funktioniert? <select id="smart-before"><option>Unbekannt</option><option>Ja</option><option>Nein</option></select></label></p><p><label>Analogausgang funktioniert? <select id="smart-analog"><option>Unbekannt</option><option>Ja</option><option>Nein</option></select></label></p><p><label>Referenzsensor vorhanden? <select id="smart-reference"><option value="no">Nein / überspringen</option><option value="yes">Ja</option></select></label></p><p><label>Vorgeschichte / Beobachtungen <textarea id="smart-notes" rows="3"></textarea></label></p><p><label>Vorherige Kalibrierungs- oder Logdatei (JSON, optional) <input id="smart-file" type="file" accept=".json,application/json" multiple></label></p><p><label><input type="checkbox" id="smart-consent"> Prüfplatz freigegeben, Abgleichdaten gesichert; Sensor-Neustarts und temporäre RAM-Änderungen erlaubt.</label></p></section><p id="smart-stage" role="status" aria-live="polite">Bereit.</p><p id="smart-storage" role="alert"></p><section id="smart-manual" hidden><p id="smart-instruction"></p><input id="smart-value" placeholder="Messwert oder Beobachtung (optional)"><button type="button" id="smart-next">Weiter</button><button type="button" id="smart-skip">Nicht möglich / überspringen</button></section><pre id="smart-history" style="white-space:pre-wrap;max-height:210px;overflow:auto"></pre><p id="smart-result"></p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" id="smart-start" class="primary">Diagnose starten</button><button type="button" id="smart-stop" disabled>Abbrechen</button><button type="button" id="smart-export">JSON exportieren</button><button type="button" id="smart-close">Schliessen</button></div>';
document.body.append(dialog);el('start').onclick=()=>void start();el('stop').onclick=()=>{stop=true;if(answer)answer({skipped:true,cancelled:true});el('stage').textContent='Abbruch nach laufendem USB-Befehl…';};el('next').onclick=()=>answer?.({value:el('value').value});el('skip').onclick=()=>answer?.({skipped:true});el('close').onclick=()=>{if(!busy)dialog.close()};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});dialog.addEventListener('close',()=>host()?.resumeAfterClose?.());el('export').onclick=()=>{if(!report)return;const a=document.createElement('a');const u=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));a.href=u;a.download='ELMOS_SMART_USB_'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
try{report=JSON.parse(localStorage.getItem(key)||'null');if(report)el('result').textContent='Letzte Sitzung gespeichert; exportierbar. Neue Diagnose startet mit neuer Hardwareprüfung.';}catch(_){}
}
function ask(instruction){if(stop)throw Error('Benutzerabbruch');el('manual').hidden=false;el('instruction').textContent=instruction;el('value').value='';return new Promise(resolve=>{answer=x=>{answer=null;el('manual').hidden=true;note('Benutzerhandlung',{instruction,...x});resolve(x);};});}
async function command(cmd,timeout=10000,cleanup=false){
 if(stop&&!cleanup)throw Error('Benutzerabbruch');if(broken)throw Error('USB nicht synchron');
 const event={command:cmd,startedAt:now(),rx:'',status:'running'};report.commands.push(event);save();const begin=performance.now();
 try{await writer.write(new TextEncoder().encode(cmd+'\r'));const dec=new TextDecoder();for(;;){const m=/(?:^|\n):\r?\n/.exec(buffer);if(m){const end=m.index+m[0].length;const raw=buffer.slice(0,end);buffer=buffer.slice(end);if(buffer.trim())throw Error('Unerwartete USB-Nachlaufdaten');event.rx=raw;event.status=/^!/m.test(raw)?'firmware-error':'reply';return raw;}let timer;try{const r=await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('USB-Timeout')),Math.max(0,timeout-(performance.now()-begin)))})]);if(r.done)throw Error('USB getrennt');buffer+=dec.decode(r.value,{stream:true});event.rx=buffer;if(buffer.length>2000000)throw Error('USB-Antwort zu gross');}finally{clearTimeout(timer);}}}
 catch(e){event.status='transport-error';event.error=e.message;broken=true;port.poison();throw e;}finally{event.durationMs=Math.round(performance.now()-begin);event.finishedAt=now();save();}
}
async function start(){
 if(busy)return;const reason=host()?.eligibility()||(!host()?'Funktion in dieser App-Version nicht verfügbar.':'');if(reason){el('stage').textContent=reason;return}if(!el('consent').checked){el('stage').textContent='Bitte Prüfplatz und Datensicherung bestätigen.';return}
 busy=true;stop=false;broken=false;buffer='';el('start').disabled=true;el('stop').disabled=false;el('close').disabled=true;el('result').textContent='';el('intake').querySelectorAll('input,select,textarea').forEach(x=>x.disabled=true);
 report={schema:'ELMOS-SMART-USB-v1',startedAt:now(),status:'running',input:{sensorId:el('id').value,previouslyWorked:el('before').value,analog:el('analog').value,reference:el('reference').value==='yes',notes:el('notes').value},attachments:[],events:[],commands:[],limitations:['Nur Firmware v0.41, USB, PLC GPIO4.','VDD physisch nicht automatisch gemessen.','Kein vollständiger GPIO4-Flankenlogger auf v0.41; RX-Diagnose und LAB-Metadaten statt Oszilloskop.','Keine automatische permanente Reparatur; R5-Spezialmodus bleibt separates Werkzeug.','NVM-Backup: zwei identische Lesungen, UID je Block, CRC8 und CRC16 nach Kalibrator-Algorithmus.','Nach Unterbrechung neue Hardwareprüfung; alter Report bleibt exportierbar.']};save();
 try{
  for(const f of el('file').files){if(f.size>500000){note('Datei nicht übernommen',{name:f.name,reason:'über 500 kB'});continue}try{report.attachments.push({name:f.name,json:JSON.parse(await f.text())});save()}catch(e){note('Datei ungültig',{name:f.name,error:e.message})}}
  note('USB-Verbindung exklusiv übernehmen');port=await host().acquire();report.context=port.context;reader=port.readable.getReader();writer=port.writable.getWriter();
  const v=await command('.VERSION'),caps=await command('BRIDGE_INFO');if(!/\bv0\.41\b(?!\.)/.test(v)||!caps.includes('PLC_GPIO4_IO')||!caps.includes('PLC_RX_DIAG'))throw Error('Firmware oder Fähigkeiten nicht bestätigt.');
  for(let i=0;i<3;i++){if(!(await command('BRIDGE_PING')).includes('# PONG'))throw Error('Programmer antwortet nicht eindeutig.');}
  if(!(await command('NVM DISARM')).includes('# NVM DISARMED'))throw Error('NVM-Sperre nicht bestätigt.');
  const cold=port.context.coldAllowed;
  if(report.input.reference){const a=await ask('Sensorversorgung ausschalten, Referenzsensor anschliessen, Versorgung einschalten. USB verbunden lassen.');if(a.cancelled)throw Error('Benutzerabbruch');if(!a.skipped){note('Referenzsensor prüfen');report.reference=await C.diagnose({command,note},{cold,reference:true});save();if(!report.reference.uid)note('Auch Referenzsensor nicht erreichbar',{hint:'Gemeinsamen Programmer, Versorgung und Verdrahtung prüfen; sensorspezifischer Defekt nicht belegt.'});}const b=await ask('Sensorversorgung ausschalten, Problemsensor anschliessen, Versorgung einschalten. USB verbunden lassen.');if(b.skipped)throw Error('Problemsensor nicht bestätigt; kein weiterer Zugriff.');}
  note('Problemsensor automatisch prüfen');report.target=await C.diagnose({command,note},{cold,lab:caps.includes('PLC_LAB_V3')});save();
  if(report.reference?.uid&&report.target.uid===report.reference.uid)throw Error('Referenz- und Problemsensor haben dieselbe UID. Sensorwechsel prüfen.');
  if(!report.target.uid&&!stop){
   const ready=await ask('Optional: Oszilloskop an VDD und GPIO4/AODO anschliessen, Masse korrekt verbinden und Trigger für den nächsten Start vorbereiten. Nur innerhalb der zulässigen Sensor- und Programmerpegel messen. Weiter startet einen erneuten normalen Kommunikationsversuch; USB bleibt verbunden.');
   if(!ready.skipped){note('Gezielter Messversuch am Problemsensor');report.measuredAttempt=await C.diagnose({command,note},{cold,reference:true});save();if(report.measuredAttempt.uid){report.initialTarget=report.target;report.target=report.measuredAttempt;}if(!stop)await ask('Messwerte des gerade ausgeführten Versuchs eintragen: VDD-Minimum, Ausschaltzeit, GPIO4-Ruhepegel und Antwortflanken.');}
  }
  if(report.reference?.uid&&report.target.uid===report.reference.uid)throw Error('Referenz- und Problemsensor haben dieselbe UID. Sensorwechsel prüfen.');
  if(report.target.uid){
   if(caps.includes('NVM_READ_BLOCK_USB_V1')){note('NVM zweimal lesen und vergleichen');report.backup=await C.backup({command,note},report.target.uid);if(report.backup.verified){report.backup.identical=true;report.backup.integrity=host().verifyNvm(report.backup.reads[0]);report.backup.verified=report.backup.integrity.crc8&&report.backup.integrity.crc16;note('NVM-Integrität und Startkonfiguration geprüft',report.backup.integrity);}save();}
   if(cold&&report.backup?.verified){note('Erneuter normaler Kaltstart zur Stabilitätsprüfung');report.recheck=await C.diagnose({command,note},{cold,reference:true});save();if(report.recheck.uid===report.target.uid){report.status=report.target.access.ram||report.recheck.access.ram?'ram-assisted-verified':'cold-start-verified';}else{report.status='temporary-recovery';}}
   else report.status='uid-confirmed-limited';
  }else{
   note('Zusätzliche elektrische Prüfung erforderlich');
   if(!stop)await ask('Weitere Beobachtungen: Verdrahtung, Lastschalter, externer Pull-up, Vergleich mit Referenzsensor. Falls keine Messung möglich war, überspringen.');
   report.status=report.target.labEvidence?'lab-only':'unresolved';
  }
  if(stop)throw Error('Benutzerabbruch');
 }catch(e){report.status=stop?'cancelled':'stopped';report.error=e.message;note('Diagnose beendet',{error:e.message});}
 finally{
  if(port&&!broken&&writer){try{if(!(await command('NVM DISARM',5000,true)).includes('# NVM DISARMED')){port.poison();broken=true;}}catch(_){}}
  if(port){try{await port.close()}catch(e){report.cleanupError=e.message;report.status='usb-restart-required';}try{await reader?.cancel()}catch(_){}try{reader?.releaseLock()}catch(_){}try{writer?.releaseLock()}catch(_){}}
  port=reader=writer=null;report.finishedAt=now();note('Abschlussbericht',{status:report.status});el('result').textContent=({'cold-start-verified':'UID, NVM-Doppellesung, CRC8/CRC16 und normaler Kaltstart bestätigt.','ram-assisted-verified':'Kommunikation mit RAM-Hilfe bestätigt; permanente Konfiguration nicht nachgewiesen.','temporary-recovery':'UID und NVM erreichbar, normaler Neustart nicht bestätigt. Backup exportieren.','uid-confirmed-limited':'UID stabil; NVM oder Kaltstart nicht vollständig bestätigt.','lab-only':'Diagnoseprofil erfolgreich, normale Verbindung nicht bestätigt.','unresolved':'Keine bestätigte UID. Bericht exportieren; weitere elektrische Diagnose oder SSC Recovery nötig.','usb-restart-required':'USB nicht synchron beendet; Bericht exportieren, ESP32 neu starten, Seite neu laden.'})[report.status]||report.error||report.status;
  busy=false;el('start').disabled=false;el('stop').disabled=true;el('close').disabled=false;el('intake').querySelectorAll('input,select,textarea').forEach(x=>x.disabled=false);save();
 }
}
document.addEventListener('DOMContentLoaded',()=>{if(!host())document.querySelectorAll('[data-smart-troubleshooter]').forEach(b=>{b.disabled=true;b.title='Nur im normalen Dev-Kalibrator verfügbar.';});});
let openGeneration=0;
async function openWizard(){
 init();if(dialog.open)return;
 const generation=++openGeneration;
 dialog.showModal();el('start').disabled=true;el('stage').textContent='Laufende Verbindungsprüfung wird abgeschlossen …';
 try{
  const reason=host()?await host().pauseForOpen():'Nur im normalen Dev-Kalibrator verfügbar.';
  if(!dialog.open||generation!==openGeneration)return;
  el('stage').textContent=reason||'Bereit. Prüfplatz bestätigen und Diagnose starten.';
 }catch(e){if(dialog.open&&generation===openGeneration)el('stage').textContent=e.message;}
 finally{if(dialog.open&&generation===openGeneration)el('start').disabled=false;}
}
document.addEventListener('click',e=>{const trigger=e.target.closest('[data-smart-troubleshooter]');if(trigger&&!trigger.disabled){e.preventDefault();void openWizard();}});
})();