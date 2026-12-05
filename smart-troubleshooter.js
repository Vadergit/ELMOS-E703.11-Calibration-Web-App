(function(){
'use strict';
const C=window.SmartTroubleshooter,host=()=>window.ELMOS_SMART_USB,key='elmos-smart-usb-report-v1';
let dialog,report,busy=false,stop=false,answer=null,port,reader,writer,buffer='',storageError='',broken=false;
const el=id=>dialog.querySelector('#smart-'+id),now=()=>new Date().toISOString();
function save(){try{localStorage.setItem(key,JSON.stringify(report));storageError='';}catch(e){storageError='Lokale Zwischenspeicherung fehlgeschlagen: '+e.message;}el('storage').textContent=storageError;}
function note(label,data={}){report.events.push({at:now(),label,data});el('stage').textContent=label;el('history').textContent=report.events.slice(-12).map(e=>e.at.slice(11,19)+'  '+e.label).join('\n');save();}
function init(){if(dialog)return;dialog=document.createElement('dialog');dialog.id='smartTroubleshooterDialog';dialog.style.cssText='width:min(780px,94vw);max-height:90vh;overflow:auto;padding:20px;color:var(--ink);background:var(--paper,#fff);border:1px solid var(--line,#888);border-radius:12px';
dialog.innerHTML='<h2>Smart Troubleshooter · USB (Beta)</h2><p>ESP32-C3 v0.41 / v0.41.3 · E703.11 · Prüfplatz. Analogausgang kann während der Prüfung vorübergehend ungültig sein. Keine permanente NVM-Programmierung in der Diagnose. R5-Reparatur nur nach separater Freigabe.</p><p id="smart-traceHint" class="muted small">Optional empfohlen: Firmware v0.41.3 im DIY-Programmer installieren. Sie ermöglicht eine digitale GPIO4-Aufzeichnung des fehlgeschlagenen Handshakes am Problemsensor. v0.41 bleibt Standard; v0.42.x wird hier nicht unterstützt. Keine zusätzliche Verdrahtung erforderlich. Das ist keine analoge Spannungsmessung.</p><section id="smart-intake"><label>Sensor-ID (optional) <input id="smart-id"></label><p><label>Hat der Sensor früher funktioniert? <select id="smart-before"><option>Unbekannt</option><option>Ja</option><option>Nein</option></select></label></p><p><label>Analogausgang funktioniert? <select id="smart-analog"><option>Unbekannt</option><option>Ja</option><option>Nein</option></select></label></p><p><label>Referenzsensor vorhanden? <select id="smart-reference"><option value="no">Nein / überspringen</option><option value="yes">Ja</option></select></label></p><p class="muted small">Referenzsensor: ausschliesslich lesende Prüfung von Programmer, Verkabelung und Kommunikation. Keine Start-, Recovery-, RAM- oder NVM-Schreibbefehle. Ein zeitlich begrenztes Startfenster kann eine lesende Prüfung verhindern; das allein beweist keinen Verkabelungsfehler.</p><p><label>Vorgeschichte / Beobachtungen <textarea id="smart-notes" rows="3"></textarea></label></p><p><label>Vorherige Kalibrierungs- oder Logdatei (JSON, optional) <input id="smart-file" type="file" accept=".json,application/json" multiple></label></p><p><label><input type="checkbox" id="smart-trace" checked> Bei fehlgeschlagener Verbindung zusätzlich GPIO4-Handshake aufzeichnen (nur v0.41.3, Problemsensor, zusätzlicher Neustart).</label></p><p><label>Wiederverbindungen nach Diagnose <select id="smart-reconnectCount"><option value="1">1 (Standard)</option><option value="5">5</option><option value="20">20 (Stresstest)</option></select></label></p><p><label><input type="checkbox" id="smart-cookieStudy"> Magic-Cookie-Profilvergleich (7 Profile × 3; zusätzlicher Prüfplatztest nur am Problemsensor)</label></p><p><label><input type="checkbox" id="smart-consent"> Prüfplatz freigegeben, Abgleichdaten gesichert; Sensor-Neustarts und temporäre RAM-Änderungen erlaubt.</label></p></section><p id="smart-stage" role="status" aria-live="polite">Bereit.</p><p id="smart-storage" role="alert"></p><section id="smart-manual" hidden><p id="smart-instruction"></p><input id="smart-value" placeholder="Messwert oder Beobachtung (optional)"><button type="button" id="smart-next">Weiter</button><button type="button" id="smart-skip">Nicht möglich / überspringen</button></section><pre id="smart-history" style="white-space:pre-wrap;max-height:210px;overflow:auto"></pre><p id="smart-result"></p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" id="smart-start" class="primary">Diagnose starten</button><button type="button" id="smart-stop" disabled>Abbrechen</button><button type="button" id="smart-export">JSON exportieren</button><button type="button" id="smart-traceExport" disabled>GPIO4-Trace exportieren</button><button type="button" id="smart-r5" hidden>Erweiterte SSC-Recovery (R5)</button><button type="button" id="smart-close">Schliessen</button></div>';
document.body.append(dialog);el('r5').onclick=openR5;el('start').onclick=()=>void start();el('stop').onclick=()=>{stop=true;if(answer)answer({skipped:true,cancelled:true});el('stage').textContent='Abbruch nach laufendem USB-Befehl…';};el('next').onclick=()=>answer?.({value:el('value').value});el('skip').onclick=()=>answer?.({skipped:true});el('close').onclick=()=>{if(!busy)dialog.close()};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});dialog.addEventListener('close',()=>host()?.resumeAfterClose?.());el('export').onclick=()=>{if(!report)return;const a=document.createElement('a');const u=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));a.href=u;a.download='ELMOS_SMART_USB_'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
el('traceExport').onclick=()=>{if(!report?.gpio4Trace?.runs?.length)return;const a=document.createElement('a'),u=URL.createObjectURL(new Blob([JSON.stringify(report.gpio4Trace,null,2)],{type:'application/json'}));a.href=u;a.download='ELMOS_HANDSHAKE_TRACE_'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
try{report=JSON.parse(localStorage.getItem(key)||'null');el('traceExport').disabled=!report?.gpio4Trace?.runs?.length;if(report)el('result').textContent='Letzte Sitzung gespeichert; exportierbar. Neue Diagnose startet mit neuer Hardwareprüfung.';}catch(_){}
}
function updateR5(){
 const b=el('r5');if(!b)return;
 b.hidden=busy||!host()?.openR5||!!report?.target?.uid;
 const reason=host()?.r5Eligibility?.()||'';
 b.disabled=busy||!!reason||report?.status==='usb-restart-required';b.title=reason;
}
function openR5(){
 if(busy||report?.status==='usb-restart-required')return;
 const reason=host()?.r5Eligibility?.();if(reason){el('stage').textContent=reason;return;}
 if(!el('consent').checked){el('stage').textContent='Bitte zuerst Prüfplatz und Datensicherung bestätigen.';return;}
 if(!window.confirm('Problemsensor angeschlossen? R5 sucht mit experimentellen Startprofilen und temporären RAM-Änderungen. Die Suche schreibt kein NVM. Eine dauerhafte Reparatur erfordert eine separate Freigabe und kann den alten Abgleich ungültig machen. Nur entbehrliche Testhardware verwenden.'))return;
 try{
  if(report){note('R5-Recovery als nächster Diagnoseschritt geöffnet',{referenceUid:report.reference?.uid||null});report.r5Handoff={at:now(),status:'opened',separateLog:true};save();}
  host().openR5(report?.reference?.uid||null);
 }catch(error){el('stage').textContent='R5 nicht gestartet: '+error.message;updateR5();}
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
 busy=true;updateR5();stop=false;broken=false;buffer='';el('start').disabled=true;el('stop').disabled=false;el('close').disabled=true;el('result').textContent='';el('traceExport').disabled=true;el('intake').querySelectorAll('input,select,textarea').forEach(x=>x.disabled=true);
 report={schema:'ELMOS-SMART-USB-v1',startedAt:now(),status:'running',input:{sensorId:el('id').value,previouslyWorked:el('before').value,analog:el('analog').value,reference:el('reference').value==='yes',notes:el('notes').value,trace:el('trace').checked,reconnectCount:Number(el('reconnectCount').value),cookieStudy:el('cookieStudy').checked},attachments:[],events:[],commands:[],limitations:['Beta: Firmware v0.41 oder v0.41.3, USB, PLC GPIO4.','Referenzsensor: reine Registerlesung ohne Start, Recovery oder Konfigurationsänderung; Nichtantwort kann auch am Startfenster liegen.','VDD physisch nicht automatisch gemessen.','v0.41.3: optionaler digitaler GPIO4-Handshake-Trace am Problemsensor; keine analoge Spannung oder Flankensteilheit messbar. v0.41: RX-Diagnose und LAB-Metadaten.','Keine automatische permanente Reparatur; R5 als integrierter Folgeschritt mit separatem Reparaturdialog und Log.','NVM-Backup: zwei identische Lesungen, UID je Block, CRC8 und CRC16 nach Kalibrator-Algorithmus.','Nach Unterbrechung neue Hardwareprüfung; alter Report bleibt exportierbar.']};save();
 try{
  for(const f of el('file').files){if(f.size>500000){note('Datei nicht übernommen',{name:f.name,reason:'über 500 kB'});continue}try{report.attachments.push({name:f.name,json:JSON.parse(await f.text())});save()}catch(e){note('Datei ungültig',{name:f.name,error:e.message})}}
  note('USB-Verbindung exklusiv übernehmen');port=await host().acquire({reference:report.input.reference});report.context=port.context;reader=port.readable.getReader();writer=port.writable.getWriter();
  const v=await command('.VERSION'),caps=await command('BRIDGE_INFO');if(!/\bv0\.41(?:\.3)?\b(?!\.)/.test(v)||!caps.includes('PLC_GPIO4_IO')||!caps.includes('PLC_RX_DIAG'))throw Error('Firmware oder Fähigkeiten nicht bestätigt.');
  for(let i=0;i<3;i++){if(!(await command('BRIDGE_PING')).includes('# PONG'))throw Error('Programmer antwortet nicht eindeutig.');}
  const locked=await command('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(locked)||/^\s*!/m.test(locked)){port.poison();broken=true;throw Error('NVM-Sperre nicht bestätigt.');}
  const cold=port.context.coldAllowed;
  const traceReady=/\bv0\.41\.3\b(?!\.)/.test(v)&&caps.includes('PLC_HANDSHAKE_TRACE_V3')&&cold&&!!window.HandshakeTrace;
  report.traceAvailability={supported:traceReady,requested:report.input.trace,reason:traceReady?'GPIO4-Handshake verfügbar': 'Benötigt v0.41.3, USB, GPIO4 und freigegebene geschaltete Sensorversorgung.'};
  if(report.input.reference){const a=await ask('Referenzsensor bei ausgeschalteter Sensorversorgung anschliessen, Versorgung einschalten. USB verbunden lassen. Es folgen ausschliesslich Leseversuche, keine Software-Neustarts oder Konfigurationsänderungen.');if(a.cancelled)throw Error('Benutzerabbruch');if(!a.skipped){note('Referenzsensor rein lesend prüfen');report.reference=await C.checkReference({command,note});save();if(!report.reference.uid)note('Referenzsensor ohne Initialisierung nicht erreichbar',{hint:'Startfenster, Programmer, Versorgung und Verdrahtung prüfen; kein Beweis für Verkabelungs- oder Sensorfehler.'});}const b=await ask('Sensorversorgung ausschalten, Problemsensor anschliessen, Versorgung einschalten. USB verbunden lassen.');if(b.skipped||b.cancelled||stop)throw Error('Problemsensor nicht bestätigt; kein weiterer Zugriff.');port.beginTarget();note('Problemsensor angeschlossen und bestätigt');}
  note('Problemsensor: vorhandene Kommunikation zuerst rein lesend prüfen');
  report.initialObservation=await C.observe({command,note});
  if(report.reference?.uid&&report.initialObservation.uid===report.reference.uid)throw Error('Referenzsensor noch angeschlossen. Keine Recovery ausgeführt.');
  if(report.initialObservation.uid){
   report.target=report.initialObservation;
   note('Kommunikation bereits vorhanden; keine zusätzlichen Recovery-Starts nötig',{uid:report.target.uid,baud:report.target.access.baud});
  }else{
   note('Problemsensor automatisch prüfen');report.target=await C.diagnose({command,note},{cold,lab:caps.includes('PLC_LAB_V3'),forbiddenUid:report.reference?.uid});
  }
  save();
  if(!report.target.uid&&!stop&&report.input.trace&&traceReady){
   note('Problemsensor: GPIO4-Handshake mitloggen (zusätzlicher Startversuch)');
   const raw=await command('PLC LAB HS RUN 2',90000);
   const lines=raw.split(/\r?\n/),header=window.HandshakeTrace.fields(lines.find(l=>l.startsWith('# HS MODE='))||'');
   const safe=header.MODE==='2'&&header.NVM_WRITES==='0'&&header.RESTORED==='1'&&header.CLEANUP==='ESP_OK'&&lines.includes('# HS END')&&!raw.includes('HS_REBOOT_REQUIRED');
   let run;try{run=window.HandshakeTrace.parse(raw,2);}catch(e){run={mode:2,ok:false,complete:false,error:e.message,raw,frames:[],edges:[],power:[]};}
   report.gpio4Trace={schema:'ELMOS-HANDSHAKE-TRACE-v2',createdAt:now(),nvmWrites:safe?0:null,version:v,capabilities:caps,runs:[run],source:'smart-troubleshooter-problem-sensor'};
   el('traceExport').disabled=false;note('GPIO4-Aufzeichnung beendet',{safe,ok:run.ok,complete:run.complete,frames:run.frames?.length||0,edges:run.edges?.length||0,error:run.error||null});
   if(!safe){port.poison();broken=true;throw Error('GPIO4-Logger-Ende nicht sicher bestätigt; Bericht exportieren, ESP32 neu starten und Seite neu laden.');}
   if(run.ok&&!stop){note('Handshake mit Logger erfolgreich; normale Verbindung erneut prüfen');report.traceRecheck=await C.diagnose({command,note},{cold,reference:true,forbiddenUid:report.reference?.uid});if(report.traceRecheck.uid){report.initialTarget=report.target;report.target=report.traceRecheck;}}
  }else if(!report.target.uid&&report.input.trace&&!traceReady)note('GPIO4-Aufzeichnung nicht verfügbar',report.traceAvailability);
  if(!report.target.uid&&!stop&&report.input.trace&&traceReady){
   note('Problemsensor: GPIO4-Handshake mitloggen (zusätzlicher Startversuch)');
   const raw=await command('PLC LAB HS RUN 2',90000);
   const lines=raw.split(/\r?\n/),header=window.HandshakeTrace.fields(lines.find(l=>l.startsWith('# HS MODE='))||'');
   const safe=header.MODE==='2'&&header.NVM_WRITES==='0'&&header.RESTORED==='1'&&header.CLEANUP==='ESP_OK'&&lines.includes('# HS END')&&!raw.includes('HS_REBOOT_REQUIRED');
   let run;try{run=window.HandshakeTrace.parse(raw,2);}catch(e){run={mode:2,ok:false,complete:false,error:e.message,raw,frames:[],edges:[],power:[]};}
   report.gpio4Trace={schema:'ELMOS-HANDSHAKE-TRACE-v2',createdAt:now(),nvmWrites:safe?0:null,version:v,capabilities:caps,runs:[run],source:'smart-troubleshooter-problem-sensor'};
   el('traceExport').disabled=false;note('GPIO4-Aufzeichnung beendet',{safe,ok:run.ok,complete:run.complete,frames:run.frames?.length||0,edges:run.edges?.length||0,error:run.error||null});
   if(!safe){port.poison();broken=true;throw Error('GPIO4-Logger-Ende nicht sicher bestätigt; Bericht exportieren, ESP32 neu starten und Seite neu laden.');}
   if(run.ok&&!stop){note('Handshake mit Logger erfolgreich; normale Verbindung erneut prüfen');report.traceRecheck=await C.diagnose({command,note},{cold,reference:true});if(report.traceRecheck.uid){report.initialTarget=report.target;report.target=report.traceRecheck;}}
  }else if(!report.target.uid&&report.input.trace&&!traceReady)note('GPIO4-Aufzeichnung nicht verfügbar',report.traceAvailability);
  if(report.reference?.uid&&report.target.uid===report.reference.uid)throw Error('Referenz- und Problemsensor haben dieselbe UID. Sensorwechsel prüfen.');
  if(!report.target.uid&&!stop){
   const ready=await ask('Optional: Oszilloskop an VDD und GPIO4/AODO anschliessen, Masse korrekt verbinden und Trigger für den nächsten Start vorbereiten. Nur innerhalb der zulässigen Sensor- und Programmerpegel messen. Weiter startet einen erneuten normalen Kommunikationsversuch; USB bleibt verbunden.');
   if(!ready.skipped){note('Gezielter Messversuch am Problemsensor');report.measuredAttempt=await C.diagnose({command,note},{cold,reference:true,forbiddenUid:report.reference?.uid});save();if(report.measuredAttempt.uid){report.initialTarget=report.target;report.target=report.measuredAttempt;}if(!stop)await ask('Messwerte des gerade ausgeführten Versuchs eintragen: VDD-Minimum, Ausschaltzeit, GPIO4-Ruhepegel und Antwortflanken.');}
  }
  if(report.reference?.uid&&report.target.uid===report.reference.uid)throw Error('Referenz- und Problemsensor haben dieselbe UID. Sensorwechsel prüfen.');
  if(report.target.uid){
   note('Aktuelle RAM-Kommunikations- und Ausgangsregister lesen');
   report.ramBefore=await C.snapshot({command,note},report.target.access);save();
   if(!report.ramBefore.verified)throw Error('Sensoridentität während RAM-Diagnose nicht bestätigt.');
   if(caps.includes('NVM_READ_BLOCK_USB_V1')){note('NVM zweimal lesen und vergleichen');report.backup=await C.backup({command,note},report.target.uid);if(report.backup.verified){report.backup.identical=true;report.backup.integrity=host().verifyNvm(report.backup.reads[0]);report.backup.verified=report.backup.integrity.crc8&&report.backup.integrity.crc16;note('NVM-Integrität und Startkonfiguration geprüft',report.backup.integrity);}save();}
   if(report.backup?.verified){
    const original=host().validateOriginal(report.target.uid,report.backup.reads[0]);
    report.originalNvm=original;
    const ram=Object.fromEntries(Object.entries(report.ramBefore.registers).map(([k,v])=>[parseInt(k,16),v]));
    report.sessionComparison=host().inspectOriginal(original,ram,{identityBefore:report.ramBefore.uid,identityAfter:report.ramBefore.uid,method:report.target.access.ram?'ram-assisted':'direct-or-cookie',startupAccess:report.target.access.mode.includes('START'),psscRecovery:report.target.access.ram===true,r5Handoff:report.target.access.cookieStages?.some(s=>s.startsWith('# PLC_R5_HANDOFF VERIFIED'))||false});
    const slave=parseInt(report.target.access.addr,16)&0xFE;
    note('Lesender Kommunikationsstresstest (10 Zyklen)');
    report.stress=await window.ELMOS_NVM_SESSION.stress({uid:()=>C.readUidCurrent({command},report.target.access.addr),read:async reg=>C.referenceWord(await command(C.referenceFrame(slave,reg),6000),slave,reg),cancelled:()=>stop,transportFailed:()=>broken,note:r=>note('Lesezyklus '+r.i+'/10',r)},{uid:report.target.uid,count:10});
    if(report.stress.identityLost)throw Error('Sensoridentität oder USB-Kommunikation im Stresstest verloren.');
    if(stop)throw Error('Benutzerabbruch');
   }
   report.cookieAssessment=C.cookieAssessment(report.backup,report.ramBefore);
   note('Magic Cookie / AODO / NVM ausgewertet',report.cookieAssessment);
   if(cold&&report.backup?.verified){
    if(report.input.cookieStudy&&caps.includes('PLC_LAB_V3')){
     note('Magic-Cookie-Profilvergleich startet');
     report.cookieStudy=await C.studyCookieProfiles({command,note,cancelled:()=>stop},report.target.uid,{repetitions:3});save();
     if(stop)throw Error('Benutzerabbruch');
    }
    note('Wiederverbindungsprüfung mit normalem Start oder RAM-Recovery');
    report.reconnectStress=await window.ELMOS_NVM_SESSION.reconnectStress({reconnect:()=>C.diagnose({command,note},{cold,reference:false,lab:false,expectedUid:report.target.uid}),cancelled:()=>stop,note:r=>note('Wiederverbindung '+r.i+'/'+report.input.reconnectCount,{ok:r.ok,uid:r.uid,method:r.method,durationMs:r.durationMs,baud:r.baud})},{uid:report.target.uid,count:report.input.reconnectCount});
    report.recheck=report.reconnectStress.last;save();
    if(stop)throw Error('Benutzerabbruch');
    if(report.reconnectStress.verified&&report.recheck?.uid===report.target.uid){
     report.ramAfter=await C.snapshot({command,note},report.recheck.access);
     report.cookieAfter=C.cookieAssessment(report.backup,report.ramAfter);
     report.afterBackup=await C.backup({command,note},report.target.uid);
     if(report.afterBackup.verified){report.afterBackup.integrity=host().verifyNvm(report.afterBackup.reads[0]);report.afterBackup.verified=report.afterBackup.integrity.crc8&&report.afterBackup.integrity.crc16;}
     report.sameNvmAfterCold=!!report.afterBackup.verified&&report.backup.reads[0].every((v,i)=>v===report.afterBackup.reads[0][i]);
     if(!report.sameNvmAfterCold||!report.ramAfter.complete||!report.ramBefore.complete||!report.cookieAfter.startup?.ok){report.status='cold-start-verification-incomplete';}
     else{report.status=report.stress?.verified!==true?'communication-stress-failed':report.target.access.ram||report.recheck.access.ram||report.reconnectStress.recoveryCycles>0||report.cookieAssessment.temporaryPlc||report.cookieAfter.temporaryPlc||report.cookieAssessment.startup?.requiresCookie?'ram-assisted-verified':'cold-start-verified';}
     note('RAM und NVM nach Kaltstart verglichen',{sameNvm:report.sameNvmAfterCold,cookie:report.cookieAfter});save();
    }else{report.status='temporary-recovery';}
   }
   else report.status='uid-confirmed-limited';
  }else{
   note('Zusätzliche elektrische Prüfung erforderlich',report.target.signal||{});
   if(!stop)await ask('Weitere Beobachtungen: Verdrahtung, Lastschalter, externer Pull-up, Vergleich mit Referenzsensor. Falls keine Messung möglich war, überspringen.');
   report.status=report.target.labEvidence?'lab-only':'unresolved';
  }
  if(stop)throw Error('Benutzerabbruch');
 }catch(e){report.status=stop?'cancelled':'stopped';report.error=e.message;note('Diagnose beendet',{error:e.message});}
 finally{
  if(port&&!broken&&writer){try{const locked=await command('NVM DISARM',5000,true);if(!/^# NVM DISARMED\r?$/m.test(locked)||/^\s*!/m.test(locked))throw Error('NVM-Sperre nicht eindeutig bestätigt.');}catch(e){port.poison();broken=true;report.cleanupError=e.message;report.status='usb-restart-required';}}
  if(port){try{await port.close()}catch(e){report.cleanupError=e.message;report.status='usb-restart-required';}try{await reader?.cancel()}catch(_){}try{reader?.releaseLock()}catch(_){}try{writer?.releaseLock()}catch(_){}}
  port=reader=writer=null;report.finishedAt=now();note('Abschlussbericht',{status:report.status});el('result').textContent=({'cold-start-verification-incomplete':'Kaltstart antwortet, aber RAM-Register, NVM-Vergleich oder gespeichertes Startprofil nicht vollständig bestätigt. Bericht prüfen.','cold-start-verified':'UID, NVM vor/nach Kaltstart, CRC8/CRC16 und normaler Kaltstart bestätigt. Analogspannung nicht gemessen.','ram-assisted-verified':'Wiederverbindung mit RAM-Freigabe bestätigt, NVM unverändert und Lesetest bestanden. Mindestens ein Start benötigte Recovery oder Cookie-Freigabe; kein Nachweis für direkten Start oder NVM-Schreibfreigabe.','communication-stress-failed':'NVM erreichbar, aber Lesestressprüfung nicht vollständig bestanden. Keine Freigabe.','temporary-recovery':'UID und NVM erreichbar, normaler Neustart nicht bestätigt. Backup exportieren.','uid-confirmed-limited':'UID stabil; NVM oder Kaltstart nicht vollständig bestätigt.','lab-only':'Diagnoseprofil erfolgreich, normale Verbindung nicht bestätigt.','unresolved':'Keine bestätigte UID. Bericht exportieren oder direkt erweiterte SSC-Recovery (R5) starten.','usb-restart-required':'USB nicht synchron beendet; Bericht exportieren, ESP32 neu starten, Seite neu laden.'})[report.status]||report.error||report.status;
  if(report.reconnectStress)el('result').textContent+=' · Wiederverbindungen: '+report.reconnectStress.passed+'/'+report.reconnectStress.requested+' (davon Recovery: '+report.reconnectStress.recoveryCycles+').';
  if(report.cookieStudy)el('result').textContent+=' · Magic Cookie: '+(report.cookieStudy.bestObserved?'Bestes beobachtetes Profil '+report.cookieStudy.bestObserved.profile.join('/')+' ('+report.cookieStudy.bestObserved.passed+'/3).':'Kein Profil 3/3 erfolgreich.');
  if(report.stress)el('result').textContent+=' · Lesetest: '+report.stress.passed+'/'+report.stress.requested+' bestanden.';
  if(report.sessionComparison)el('result').textContent+=' · RAM-Vergleich: '+report.sessionComparison.unexpected+' Abweichungen, '+report.sessionComparison.missing+' nicht gelesen.';
  if(report.cookieAssessment)el('result').textContent+=' · '+report.cookieAssessment.message;
  if(report.cookieAfter&&report.cookieAfter.classification!==report.cookieAssessment?.classification)el('result').textContent+=' Nach Kaltstart: '+report.cookieAfter.message;
  if(!report.target?.uid&&report.target?.signal)el('result').textContent+=' · RX-Diagnose: '+({'no-response-edges':'Keine Antwortflanken erkannt; Versorgung und Startfenster prüfen.','valid-frame-zero-afe':'Gültiger Frame, CFG_AFE1=0; keine sichere Initialisierung.','valid-frame-identity-unconfirmed':'Gültiger Frame, aber UID nicht bestätigt.','crc-error':'CRC-Fehler; Timing/Signalqualität prüfen.','edges-unverified':'Antwortflanken vorhanden, Identität nicht bestätigt.'}[report.target.signal.classification]||'Keine eindeutige Aussage möglich.');
  busy=false;el('start').disabled=false;el('stop').disabled=true;el('close').disabled=false;el('intake').querySelectorAll('input,select,textarea').forEach(x=>x.disabled=false);save();updateR5();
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
 finally{if(dialog.open&&generation===openGeneration){el('start').disabled=false;updateR5();}}
}
document.addEventListener('click',e=>{const trigger=e.target.closest('[data-smart-troubleshooter]');if(trigger&&!trigger.disabled){e.preventDefault();void openWizard();}});
})();