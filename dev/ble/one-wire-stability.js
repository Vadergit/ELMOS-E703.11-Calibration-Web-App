'use strict';
(() => {
const $=id=>document.getElementById(id);
const phaseList=[['IDLE','Leerlauf 30 s'],['ADC','ADC_S autonom 60 s'],['I50','Intervall 50 ms'],['I100','Intervall 100 ms'],['I250','Intervall 250 ms'],['I500','Intervall 500 ms'],['I1000','Intervall 1 s'],['G500','IFG 500 µs'],['G1000','IFG 1 ms'],['G3500','IFG 3,5 ms'],['G7000','IFG 7 ms'],['LIVE','Live-Register autonom 60 s']];
const host=window.parent!==window?window.parent.ELMOS_PLC_STABILITY:null;
let port,reader,writer,buffer='',report=null,busy=false,stopRequested=false,commandRunning=false,sessionOpen=false,currentCommand='',identityConflict=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function log(dir,value){const t=new Date().toISOString();if(report)report.transport.push({at:t,dir,value});const el=$('log');el.textContent=(el.textContent+t.slice(11,23)+' '+dir+' '+value+'\n').slice(-28000);el.scrollTop=el.scrollHeight;}
let activityTimer=null,runStarted=0,phaseStarted=0,completedSteps=0,totalSteps=14,phaseDuration=0,activityHint='',lastRx=0,pendingRead=null,releasePending=false,commandDeadline=0,activeTest=null,testPlan=[];
function clock(ms){const s=Math.max(0,Math.floor(ms/1000));return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');}
function tickActivity(){
 if(!busy)return;
 const now=performance.now();$('elapsed').textContent=clock(now-runStarted);$('phaseElapsed').textContent=clock(now-phaseStarted);
 const parts=[activityHint];
 if(phaseDuration)parts.push('Vorgesehene Messzeit: '+clock(phaseDuration));
 if(commandRunning){parts.push(lastRx?'Letzte empfangene Daten vor '+clock(now-lastRx):'Warte auf Rückmeldung des Programmers');if(commandDeadline)parts.push('Antwortfrist: '+clock(commandDeadline-now));}
 $('activityDetail').textContent=parts.filter(Boolean).join(' · ');
}
function status(t,duration=0,hint=''){phaseStarted=performance.now();phaseDuration=duration;activityHint=hint;$('status').textContent=t;tickActivity();}
function progressStep(){completedSteps++;$('progress').value=completedSteps;$('stepCount').textContent=completedSteps+' / '+totalSteps;}
function beginActivity(){runStarted=phaseStarted=performance.now();lastRx=0;completedSteps=0;totalSteps=14+($('cold').checked?10:0);$('progress').max=totalSteps;$('progress').value=0;$('stepCount').textContent='0 / '+totalSteps;$('activityPanel').dataset.state='running';$('activityState').textContent='Diagnose läuft';status('Bestehende Verbindung übernehmen',0,'Live-Abfragen werden pausiert');clearInterval(activityTimer);activityTimer=setInterval(tickActivity,250);}
function noteTransport(command,error,kind='timeout'){
 const item={command,error:String(error),kind,at:new Date().toISOString()};
 (report.transportIssues||=[]).push(item);
 $('usbIssues').textContent=report.transportIssues.length+' · '+command+' · '+item.error;
}
function planned(name){activeTest=name;}
function completePlanned(){if(activeTest){activeTest=null;progressStep();}}
function skipPlanned(name,reason){planned(name);addResult(name,'SKIPPED',[],reason);completePlanned();}
function finishIncomplete(name,error){if(!report.phases.some(p=>p.name===name))addResult(name,'INCOMPLETE',[],String(error));completePlanned();report.testFailures++;}
function fillSkipped(){
 if(activeTest&&!report.phases.some(p=>p.name===activeTest)){
  addResult(activeTest,stopRequested?'CANCELLED':'INCOMPLETE',[],report.error||'Test nicht vollständig ausgeführt');
 }
 activeTest=null;
 for(const name of testPlan)if(!report.phases.some(p=>p.name===name))addResult(name,'SKIPPED',[],report.error?'Nicht durchgeführt: '+report.error:stopRequested?'Abbruch durch Benutzer':'Nicht durchgeführt');
 const plannedRows=report.phases.filter(p=>testPlan.includes(p.name));
 report.progress={finished:completedSteps,total:totalSteps,skipped:plannedRows.filter(p=>p.result==='SKIPPED').length,passed:plannedRows.filter(p=>['FOUND','COLD_OK','PASS'].includes(p.result)).length,failed:plannedRows.filter(p=>!['FOUND','COLD_OK','PASS','SKIPPED','CANCELLED'].includes(p.result)).length,cancelled:plannedRows.filter(p=>p.result==='CANCELLED').length};
 const confirmed=report.phases.some(p=>p.samples.some(x=>x.result==='NO_VALID_FRAME'||x.result==='BAD_CRC'))||report.faults.some(f=>f.sample&&f.sample.result!=='CRC_OK');
 if(!report.faults.length)$('faultText').textContent=confirmed?'SSC-Antwortfehler in Messdaten erkannt; keine separaten Rohflanken gesichert.':completedSteps===totalSteps?'Keine SSC-Antwortfehler in den erfassten Daten.':'Keine SSC-Antwortfehler in den bisher erfassten Daten; Diagnose unvollständig.';
 if(report.faults.length&&!report.faults.some(f=>f.sample&&f.sample.result!=='CRC_OK')&&!confirmed)$('faultText').textContent='Keine SSC-Antwortfehler in den erfassten Daten; keine separaten Rohflanken gesichert.';
}
function finishActivity(){
 tickActivity();clearInterval(activityTimer);activityTimer=null;
 const full=completedSteps===totalSteps, warnings=(report.transportIssues||[]).length>0;
 const p=report.progress||{}, issues=!!(report.testFailures||p.failed||p.skipped||warnings);
 const good=full&&!issues&&!releasePending&&report.outcome==='pass';
 $('activityPanel').dataset.state=good?'success':report.outcome==='cancelled'&&!releasePending?'cancelled':'error';
 $('activityState').textContent=report.outcome==='cancelled'?'Diagnose abgebrochen':releasePending?'Diagnose beendet · USB noch gesperrt':!full?'Diagnose vorzeitig beendet':good?'Diagnose abgeschlossen':'Diagnose abgeschlossen mit Auffälligkeiten';
 $('status').textContent=releasePending?'Sichere USB-Freigabe nicht bestätigt':report.error||(!full?'Nicht alle Testphasen konnten sicher abgearbeitet werden':good?'Alle Testphasen bestanden':'Alle Testphasen abgearbeitet oder begründet übersprungen');
 $('activityDetail').textContent=(p.passed||0)+' erfolgreich · '+(p.failed||0)+' fehlgeschlagen / unvollständig · '+(p.skipped||0)+' übersprungen'+(warnings?' · '+report.transportIssues.length+' USB-Warnungen':'')+(releasePending?' · Protokoll herunterladen; Freigabe erneut prüfen.':' · Diagnoseprotokoll herunterladen.');
 $('download').classList.add('primary');
}
async function nextChunk(deadline){
 if(!pendingRead)pendingRead=reader.read();
 let timer;
 try{const part=await Promise.race([pendingRead,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Antwortzeit überschritten')),Math.max(0,deadline-performance.now()));})]);pendingRead=null;if(part.done)throw Error('USB-Lesekanal beendet');lastRx=performance.now();const chunk=decoder.decode(part.value,{stream:true});buffer+=chunk;report.transport.push({at:new Date().toISOString(),dir:'RX_CHUNK',value:chunk});if(buffer.length>300000)throw Error('Antwort zu gross');tickActivity();}
 finally{clearTimeout(timer);}
}
function rows(text){return text.split(/\r?\n/).filter(Boolean);}
function response(text){return rows(text).filter(x=>x.startsWith('# DIAG ')).at(-1)?.slice(7)||'';}
function samples(text){return rows(text).map(l=>/^# S (\d+) (\d+) (\d+) ([0-9A-F]{2}) ([0-9A-F]{4}) (\d+) (\d+) (\d+) (\d+)$/.exec(l)).filter(Boolean).map(m=>({index:+m[1],atMs:+m[2],durationUs:+m[3],register:parseInt(m[4],16),word:parseInt(m[5],16),edges:+m[6],initial:+m[7],echo:+m[8],result:['CRC_OK','NO_VALID_FRAME','BAD_CRC'][+m[9]]||'UNKNOWN'}));}
async function exchange(cmd,timeout=12000,expectEnd=false){
 if(!writer||!reader||commandRunning)throw Error('Serieller Kanal nicht bereit');
 commandRunning=true;currentCommand=cmd;const started=performance.now(),deadline=started+timeout;commandDeadline=deadline;log('TX',cmd);tickActivity();
 try{
  await writer.write(new TextEncoder().encode(cmd+'\r'));
  let text;
  while(true){
   const m=/(?:^|\n):\r?\n/.exec(buffer);
   if(m){const end=m.index+m[0].length;text=buffer.slice(0,end);buffer=buffer.slice(end);log('RX',text);if(!expectEnd||(typeof expectEnd==='function'?expectEnd(response(text)):Array.isArray(expectEnd)?expectEnd.includes(response(text)):response(text)===(expectEnd===true?'END':expectEnd)))break;if(performance.now()>=deadline)throw Error('Erwartete USB-Abschlussmeldung fehlt');continue;}
   await nextChunk(deadline);
  }
  report.commands.push({command:cmd,elapsedMs:Math.round(performance.now()-started),response:text});
  const uid=/# UID ([0-9A-F]{12}) RATE=(\d+) ADDR=([0-9A-F]+) CPU_HZ=(\d+) GPIO=(\d+)/.exec(text);
  if(uid){if(report.identity?.uid&&report.identity.uid!==uid[1]){identityConflict=true;report.identityConflict={expected:report.identity.uid,observed:uid[1]};throw Error('Sensoridentität hat gewechselt; weitere Tests gesperrt.');}report.identity={uid:uid[1],rate:+uid[2],address:uid[3],cpuHz:+uid[4],gpio:+uid[5]};$('uid').textContent='Chip-ID '+uid[1]+' · Taktparameter '+uid[2]+' · Adresse 0x'+uid[3];}
  return text;
 }catch(e){const detail={command:cmd,elapsedMs:Math.round(performance.now()-started),error:String(e.message||e),partialResponse:buffer};report.commands.push(detail);throw Error(cmd+' · '+detail.error);}
 finally{commandRunning=false;currentCommand='';commandDeadline=0;tickActivity();}
}
const decoder=new TextDecoder();
async function dump(){
 let offset=0,all=[],total=null;
 do{
  const text=await exchange('DIAG DUMP '+offset,12000,'DUMP');const count=/# COUNT (\d+)/.exec(text);
  if(!count||response(text)!=='DUMP')throw Error('Diagnose-Dump unvollständig');
  const n=+count[1];if(total!==null&&n!==total)throw Error('Diagnosespeicher verändert');
  total=n;const part=samples(text);
  if(part.some((s,i)=>s.index!==offset+i)||(!part.length&&offset<total))throw Error('Fehlende Diagnosedaten');
  all.push(...part);offset+=part.length;activityHint='Messdaten übertragen: '+offset+' / '+total;tickActivity();
 }while(offset<total);
 if(all.length!==total)throw Error('Diagnose-Dump unvollständig');
 return all;
}
function resultLabel(result){return ({FOUND:'Zugriff bestätigt',COLD_OK:'Bestanden',PASS:'Bestanden',FAILED:'Fehlgeschlagen',NOT_FOUND:'Nicht erreichbar',COLD_FAILED:'Kaltstart fehlgeschlagen',NOT_VERIFIED:'Nicht bestätigt',INCOMPLETE:'Unvollständig',SKIPPED:'Übersprungen',CANCELLED:'Abgebrochen',PROBE_DONE:'Durchgeführt',PROBE_INCOMPLETE:'Unvollständig',BLOCKED_FIRST_FAILURE:'Firmware-Sperre nach Fehler',BLOCKED_NO_UID:'Keine bestätigte Chip-ID'})[result]||result;}
function addResult(name,result,list,raw){const entry={name,result,samples:list,summary:raw};report.phases.push(entry);const tr=document.createElement('tr');tr.dataset.result=['PASS','FOUND','COLD_OK','PROBE_DONE'].includes(result)?'pass':result==='SKIPPED'?'skip':'fail';tr.title=String(raw||'').slice(0,1000);for(const x of [name,resultLabel(result),list.length,list.filter(s=>s.result!=='CRC_OK').length]){const td=document.createElement('td');td.textContent=String(x);tr.append(td);}$('results').append(tr);return entry;}
// An exact completed-phase summary may arrive without the final CDC prompt.
function completedPhaseSummary(raw,cmd){
 const code=/^DIAG RUN ([A-Z0-9]+)$/.exec(cmd)?.[1];if(!code)return null;
 const matches=rows(raw).map(l=>/^# PHASE ([A-Z0-9]+) SAMPLES=(\d+) ELAPSED_MS=(\d+) GAP_US=(-?\d+) STATUS=(OK|FAILED|CANCELLED)$/.exec(l)).filter(Boolean);
 if(matches.length!==1||matches[0][1]!==code)return null;
 const m=matches[0],count=Number(m[2]),elapsed=Number(m[3]);
 if(!Number.isSafeInteger(count)||count<1||count>1300)return null;
 return {code,count,elapsed,gap:Number(m[4]),status:m[5]};
}
function verifyRecoveredPhase(summary,list,uid,duration){
 if(list.length!==summary.count)throw Error('Nachgeforderte Messdaten stimmen nicht mit Phasenzusammenfassung überein.');
 if(summary.status==='CANCELLED')return 'CANCELLED';
 if(summary.status==='FAILED')return 'FAILED';
 if(!uid||summary.elapsed<duration||list.length<12||list.some(s=>s.result!=='CRC_OK'))throw Error('Unvollständige oder fehlerhafte Messdaten nach USB-Timeout.');
 const words=[0,4,8].map(i=>parseInt(uid.slice(i,i+4),16));
 const validIdentity=items=>items.every((s,i)=>s.register===[0x38,0x52,0x50][i%3]&&s.word===words[i%3]);
 if(!validIdentity(list.slice(0,6))||!validIdentity(list.slice(-6)))throw Error('Sensoridentität im nachgeforderten Phasendatensatz nicht bestätigt.');
 return 'PASS';
}
async function phase(cmd,name,timeout){
 const duration=cmd==='DIAG RUN IDLE'?30000:/^DIAG RUN (ADC|LIVE)$/.test(cmd)?60000:cmd.startsWith('DIAG RUN ')?10000:0;
 status(name+' läuft …',duration,duration?'Autonomer Test: Rückmeldung folgt nach der Messphase.':'Warte auf Ergebnis');
 let raw,recovered=null,list,result;
 try{const expected=cmd==='DIAG FIND'?['FOUND','NOT_FOUND','UID_CHANGED','CANCELLED','BLOCKED_FIRST_FAILURE']:cmd.startsWith('DIAG COLD ')?r=>/^COLD_|^BLOCKED_|^(CANCELLED|UID_CHANGED)$/.test(r):['PASS','FAILED','CANCELLED','UID_CHANGED','BLOCKED_FIRST_FAILURE','BLOCKED_NO_UID'];raw=await exchange(cmd,duration?duration+8000:timeout,expected);}
 catch(e){
  const last=report.commands.at(-1);
  if(last?.command!==cmd||last.error!=='Antwortzeit überschritten')throw e;
  recovered=completedPhaseSummary(last.partialResponse||'',cmd);
  if(!recovered)throw e;
  raw=last.partialResponse;buffer='';
  status(name+' · Abschlussmeldung fehlt',0,'Messdaten werden ohne erneuten Test nachgefordert');
  log('WARN','USB-Abschluss fehlt; vollständige Phasenzusammenfassung vorhanden. Prüfe gespeicherte Daten.');
 }
 status(name+' · Daten werden ausgelesen',0,'Messdaten werden übertragen');
 result=response(raw);
 if(result==='UID_CHANGED'){identityConflict=true;throw Error('Sensoridentität hat gewechselt; weitere Tests gesperrt.');}
 list=result.startsWith('BLOCKED_')?[]:await dump();
 result=recovered?verifyRecoveredPhase(recovered,list,report.identity?.uid,duration):result;
 const entry=addResult(name,result,list,raw);
 if(recovered){noteTransport(cmd,'USB-Abschluss fehlte; Phasendaten separat verifiziert','missing_completion');$('results').lastElementChild.cells[1].textContent=resultLabel(result)+' · USB-Abschluss fehlte';entry.transportWarning='missing_completion_verified_from_dump';entry.recoveredSummary=recovered;log('INFO','Phasenergebnis '+result+' aus vollständig nachgeforderten Daten geprüft.');}
 if(cmd==='DIAG FIND'||cmd.startsWith('DIAG COLD ')||cmd.startsWith('DIAG RUN '))completePlanned();
 return result;
}
function renderFault(f){
 const m=/# FAULT RATE=(\d+) ADDR=([0-9A-F]+) GAP_US=(-?\d+) CPU_HZ=(\d+)/.exec(f.raw);
 const svg=$('wave');svg.replaceChildren();const a=f.edges;
 $('faultText').textContent=m?'Taktparameter '+m[1]+' · Adresse 0x'+m[2]+' · '+a.length+' Flanken · '+(f.sample?.result||'unbekannt'):'Keine Rohflanken gesichert (z. B. UID-Abweichung oder Abbruch vor Empfang).';
 if(!m||!a.length)return;
 const hz=+m[4],end=Math.max(1,a.at(-1).cycles),x=c=>45+c/end*900,y=v=>v?45:115;
 const ns='http://www.w3.org/2000/svg';function el(tag,attrs,txt){const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);if(txt)n.textContent=txt;svg.append(n);}
 el('line',{x1:45,y1:140,x2:945,y2:140,stroke:'#52667c'});
 for(let i=0;i<=4;i++){const pos=45+225*i;el('line',{x1:pos,y1:140,x2:pos,y2:146,stroke:'#52667c'});el('text',{x:pos,y:163,'text-anchor':'middle','font-size':13,fill:'#52667c'},(end*i/4/hz*1e6).toFixed(1)+' µs');}
 let d='M '+x(a[0].cycles)+' '+y(a[0].high);
 for(let i=1;i<a.length;i++)d+=' H '+x(a[i].cycles)+' V '+y(a[i].high);
 el('path',{d,stroke:'#23496c','stroke-width':2,fill:'none'});
}
async function fault(){
 status('Ersten Fehler sichern – keine Neuinitialisierung');
 const raw=await exchange('DIAG FAULT',20000,['FAULT_SAVED','NO_FAULT']);
 const f={raw,sample:samples(raw)[0]||null,edges:rows(raw).map(l=>/^# EDGE (\d+) (\d+) ([01])$/.exec(l)).filter(Boolean).map(m=>({index:+m[1],cycles:+m[2],high:+m[3]}))};
 report.faults.push(f);if(f.sample&&f.sample.result!=='CRC_OK'&&report.faults.filter(x=>x.sample&&x.sample.result!=='CRC_OK').length===1)renderFault(f);
}
async function noResetProbe(){
 status('Fehlerdiagnose ohne Reset',0,'Lesende Registerprüfung');
 let raw,result;
 try{raw=await exchange('DIAG PROBE',20000,['PROBE_DONE','CANCELLED']);result=response(raw);}
 catch(e){
  const last=report.commands.at(-1);if(last?.command!=='DIAG PROBE'||last.error!=='Antwortzeit überschritten')throw e;
  raw=last.partialResponse||'';result='PROBE_INCOMPLETE';buffer='';
  log('WARN','Diagnoseabschluss fehlt; sichere vorhandene Registerdaten.');
 }
 const list=await dump();
 const entry=addResult('Fehlerdiagnose ohne Reset',result,list,raw);
 if(result!=='PROBE_DONE'){entry.transportWarning='probe_completion_missing';noteTransport('DIAG PROBE','USB-Abschluss fehlte','missing_completion');}
}
// A phase error is not a global abort. Re-enter the read-only diagnostic session
// only after confirmed END; never power-cycle or change NVM during recovery.
async function recoverSession(){
 if(identityConflict)throw Error('Sensoridentität hat gewechselt; weitere Tests gesperrt.');
 if(stopRequested)return false;
 const expected=report.identity?.uid;
 for(let attempt=1;attempt<=3&&!stopRequested;attempt++){
  status('Diagnoseverbindung prüfen · '+attempt+'/3',0,'Kein Sensorneustart · kein NVM-Schreiben');
  try{
   if(sessionOpen)await endSession();
   sessionOpen=true;
   await exchange('DIAG BEGIN '+report.settings.io,12000,r=>r.startsWith('BEGIN '));
   const raw=await exchange('DIAG FIND',20000,['FOUND','NOT_FOUND','UID_CHANGED','CANCELLED']);
   if(response(raw)==='UID_CHANGED'){identityConflict=true;throw Error('Sensoridentität hat gewechselt.');}
   const list=await dump(),uid=report.identity?.uid;
   const words=uid?[0,4,8].map(i=>parseInt(uid.slice(i,i+4),16)):[];
   const found=response(raw)==='FOUND'&&!!uid&&(!expected||uid===expected)&&list.length>=6&&list.slice(-6).every((x,i)=>x.result==='CRC_OK'&&x.register===[0x38,0x52,0x50][i%3]&&x.word===words[i%3]);
   addResult('Wiederprüfung ohne Reset',found?'FOUND':'NOT_VERIFIED',list,raw);
   return found;
  }catch(e){
   if(identityConflict)throw e;
   noteTransport('Wiederprüfung',String(e.message||e),'recovery_error');
   if(attempt===3)throw Error('Diagnoseverbindung nicht sicher wiederherstellbar: '+String(e.message||e));
  }
 }
 return false;
}
async function captureFailure(){
 if(stopRequested||identityConflict)return;
 try{await fault();}catch(e){noteTransport('DIAG FAULT',String(e.message||e),'fault_error');return;}
 try{await noResetProbe();}catch(e){noteTransport('DIAG PROBE',String(e.message||e),'probe_error');}
}
// Return the phase verdict and whether subsequent identity-bound tests may run.
// Retry read-only commands only after a confirmed fresh session. Never replay an
// uncertain cold start; the next scheduled cold start is a separate test.
async function safePhase(cmd,name,timeout,allowRetry=true){
 planned(name);
 let found=!!report.identity?.uid;
 const attempts=[];
 for(let attempt=1;attempt<=(allowRetry?3:1)&&!stopRequested;attempt++){
  try{
   const result=await phase(cmd,name,timeout);
   return {result,found:result==='FOUND'||result==='COLD_OK'?true:found};
  }catch(e){
   if(identityConflict)throw e;
   const error=String(e.message||e);
   attempts.push({attempt,error});
   (report.phaseAttempts||=[]).push({name,command:cmd,attempt,error});
   noteTransport(cmd,error,'phase_error');
   if(stopRequested)break;
   // Preserve any partial serial response already recorded by exchange.
   // No new measurement until END and BEGIN have been acknowledged.
   found=await recoverSession();
   if(stopRequested)break;
   if(!allowRetry||attempt===3||(cmd.startsWith('DIAG RUN ')&&!found))break;
   if(cmd==='DIAG FIND'&&found){
    // Recovery itself has proved communication, but the original test was incomplete.
    break;
   }
   status(name+' · Wiederholung '+(attempt+1)+'/3');
  }
 }
 const result=stopRequested?'CANCELLED':'INCOMPLETE';
 if(stopRequested){addResult(name,result,[],'Abbruch durch Benutzer');completePlanned();}
 else{finishIncomplete(name,attempts.map(a=>a.error).join(' | ')||'Nicht vollständig bestätigt');}
 return {result,found};
}
async function continueAfterFailure(){return recoverSession();}
async function endSession(){
 try{await exchange('DIAG END',8000,true);}
 catch(e){
  const last=report.commands.at(-1);
  // A complete END line is also the parent lease's release proof. A missing
  // prompt must not cause a second END against the already inactive firmware.
  if(last?.command!=='DIAG END'||!/(?:^|\n)# DIAG END\r?\n/.test(last.partialResponse||''))throw e;
  noteTransport('DIAG END','Abschlusszeile bestätigt; USB-Prompt fehlte','missing_completion');
  buffer='';
 }
 sessionOpen=false;
}
async function close(){
 status('Diagnosemodus wird beendet',0,'Warte auf bestätigte Freigabe');
 try{
  if(commandRunning)throw Error('Diagnosebefehl noch aktiv');
  if(sessionOpen)await endSession();
  await port?.close();
 }catch(e){releasePending=true;report.releaseError=String(e.message||e);noteTransport('DIAG END',report.releaseError,'release');log('ERR',report.releaseError);$('retryEnd').hidden=false;return;}
 releasePending=false;$('retryEnd').hidden=true;delete report.releaseError;
 try{await reader?.cancel();}catch{}try{reader?.releaseLock();}catch{}try{writer?.releaseLock();}catch{}
 port=reader=writer=null;buffer='';pendingRead=null;
}
async function run(){
 if(busy||releasePending)return;busy=true;stopRequested=false;sessionOpen=false;identityConflict=false;buffer='';$('download').classList.remove('primary');$('start').disabled=true;$('stop').disabled=false;$('download').disabled=true;$('results').replaceChildren();$('log').textContent='';$('wave').replaceChildren();$('faultText').textContent='Noch kein Fehler erfasst.';$('uid').textContent='Chip-ID noch nicht bestätigt';$('progress').value=0;
 beginActivity();$('cold').disabled=true;$('usbIssues').textContent='Keine USB-Warnungen erfasst.';activeTest=null;testPlan=['Vorhandenen Zugriff suchen',...($('cold').checked?Array.from({length:10},(_,i)=>'Kaltstart '+(i+1)+'/10'):[]),...phaseList.map(x=>x[1]),'Browser ADC_S 60 s'];
 report={schema:'ELMOS-PLC-STABILITY-v1',startedAt:new Date().toISOString(),settings:{connection:'existing',coldAllowed:$('cold').checked},identity:null,phases:[],faults:[],commands:[],transport:[],transportIssues:[],testFailures:0,outcome:'running',vddMeasured:false,nvmWrites:0};
 try{
  if(!host)throw Error('PLC-Diagnose im Kalibrator öffnen.');
  port=await host.acquire();report.usb=port.info;report.settings.io=port.io;
  report.settings.coldAllowed=report.settings.coldAllowed&&port.coldAllowed;
  if(!report.settings.coldAllowed){testPlan=testPlan.filter(n=>!n.startsWith('Kaltstart '));totalSteps=testPlan.length;$('progress').max=totalSteps;$('stepCount').textContent='0 / '+totalSteps;}
  reader=port.readable.getReader();writer=port.writable.getWriter();
  const v=await exchange('.VERSION');report.firmware=v.trim();const caps=await exchange('BRIDGE_INFO');
  if(!caps.includes('PLC_STABILITY_DIAG_V1'))throw Error('ESP32-Firmware v0.23 mit Diagnosefunktion erforderlich.');
  sessionOpen=true;await exchange('DIAG BEGIN '+report.settings.io,12000,r=>r.startsWith('BEGIN '));
  sessionOpen=true;
  const first=await safePhase('DIAG FIND','Vorhandenen Zugriff suchen',20000);
  let found=first.result==='FOUND'||first.found;
  const initialFound=found;
  if(first.result!=='FOUND'&&first.result!=='INCOMPLETE'&&!stopRequested){report.testFailures++;await captureFailure();found=await recoverSession();}
  if(report.settings.coldAllowed){
   for(let i=0;i<10&&!stopRequested;i++){
    const name='Kaltstart '+(i+1)+'/10',mode=initialFound?'ADAPTIVE':i%2===0?'NORMAL':'ADAPTIVE';
    // If a known sensor was lost, never start another power-cycle without
    // confirming the same UID. Unknown sensors may use explicitly authorised cold tests.
    if(!found&&report.identity?.uid)found=await recoverSession();
    if(stopRequested)break;
    if(!found&&report.identity?.uid){skipPlanned(name,'Bekannte Sensoridentität nicht erneut bestätigt; kein Kaltstart.');continue;}
    const res=await safePhase('DIAG COLD '+mode,name,20000,false);
    const entry=report.phases.find(p=>p.name===name);if(entry)entry.coldMode=mode;
    if(res.result==='COLD_OK'){found=true;continue;}
    if(res.result==='CANCELLED'||stopRequested)break;
    if(res.result!=='INCOMPLETE'){report.testFailures++;await captureFailure();found=await recoverSession();}
    else found=res.found;
   }
  }
  if(stopRequested){report.outcome='cancelled';return;}
  for(const [code,name] of phaseList){
   if(stopRequested)break;
   if(!found)found=await recoverSession();
   if(stopRequested)break;
   if(!found){skipPlanned(name,'Keine bestätigte Sensoridentität; autonomer Test nicht freigegeben.');continue;}
   const res=await safePhase('DIAG RUN '+code,name,85000);
   if(res.result==='CANCELLED'||stopRequested)break;
   if(res.result!=='PASS'){
    if(res.result!=='INCOMPLETE'){report.testFailures++;await captureFailure();found=await recoverSession();}
    else found=res.found;
   }
  }
  if(stopRequested){report.outcome='cancelled';return;}
  if(!found)found=await recoverSession();
  if(stopRequested){report.outcome='cancelled';return;}
  if(!found){skipPlanned('Browser ADC_S 60 s','Keine bestätigte Sensoridentität; Browser-Abfragen nicht freigegeben.');report.outcome='completed_with_failures';return;}
  planned('Browser ADC_S 60 s');
  const attempts=[];report.browserAttempts=attempts;
  let list=[],failed=false,transportError=null,full=false;
  for(let attempt=1;attempt<=3&&!stopRequested;attempt++){
   list=[];failed=false;transportError=null;
   status('Browser-Einzelabfragen 60 s · Versuch '+attempt+'/3',60000,'Einzelabfragen über die bestehende USB-Verbindung');
   const start=performance.now();
   while(!stopRequested&&performance.now()-start<60000){
    const t=performance.now();
    try{
     let raw,missing=false;
     try{raw=await exchange('DIAG SAMPLE',12000,['PASS','FAILED','BLOCKED_FIRST_FAILURE','BLOCKED_NO_UID']);}
     catch(e){
      const last=report.commands.at(-1);
      if(last?.command!=='DIAG SAMPLE'||last.error!=='Antwortzeit überschritten'||!['PASS','FAILED'].includes(response(last.partialResponse||'')))throw e;
      raw=last.partialResponse;buffer='';missing=true;
      noteTransport('DIAG SAMPLE','USB-Abschluss fehlte; Messwert wird separat geprüft','missing_completion');
     }
     const data=await dump();
     list.push(...data.map(x=>({...x,browserElapsedMs:Math.round(t-start)})));
     if(response(raw)==='FAILED'||data.some(x=>x.result!=='CRC_OK')){failed=true;break;}
     if(response(raw)!=='PASS'||data.length!==1||data[0].register!==0x2A)throw Error('Browser-Abfrage nicht eindeutig bestätigt');
     if(missing)log('INFO','ADC_S durch vollständigen Dump bestätigt.');
    }catch(e){transportError=String(e.message||e);break;}
    await sleep(Math.max(0,250-(performance.now()-t)));
   }
   full=!stopRequested&&!failed&&!transportError&&list.length>0&&performance.now()-start>=60000;
   attempts.push({attempt,elapsedMs:Math.round(performance.now()-start),samples:list,result:full?'PASS':failed?'FAILED':stopRequested?'CANCELLED':'INCOMPLETE',error:transportError});
   if(!transportError||stopRequested)break;
   noteTransport('Browser ADC_S',transportError,'transport_error');
   if(attempt===3)break;
   status('USB-Timeout · Wiederverbindung '+attempt+'/2',0,'Diagnosemodus erneut bestätigen; kein Sensorneustart');
   try{
    if(!await continueAfterFailure()){log('WARN','Sensoridentität nicht sicher bestätigt; keine weiteren Messungen.');break;}
    log('INFO','Gleiche UID bestätigt. Browser-Test wird vollständig wiederholt.');
   }catch(e){noteTransport('Wiederprüfung',String(e.message||e),'recovery_error');break;}
  }
  if(stopRequested){addResult('Browser ADC_S 60 s','CANCELLED',list,'Abbruch durch Benutzer');activeTest=null;report.outcome='cancelled';return;}
  if(transportError||(!full&&!failed)){
   addResult('Browser ADC_S 60 s','INCOMPLETE · USB',list,transportError||'Messdauer nicht vollständig');
   completePlanned();report.testFailures++;report.outcome='completed_with_failures';return;
  }
  addResult('Browser ADC_S 60 s',failed?'FAILED':'PASS',list,'Browser-gesteuerte Einzelbefehle; Details aller Versuche im JSON');
  completePlanned();
  if(failed){report.testFailures++;await captureFailure();report.outcome='completed_with_failures';return;}
  report.outcome=report.testFailures||report.phases.some(p=>p.result==='SKIPPED')?'completed_with_failures':report.transportIssues.length?'completed_with_warnings':'pass';
 }catch(e){report.error=String(e.message||e);report.outcome=stopRequested?'cancelled':'error';if(!stopRequested)noteTransport(report.commands.at(-1)?.command||'Diagnose',report.error,'diagnostic_error');log('ERR',report.error);}
 finally{for(let attempt=1;attempt<=3;attempt++){await close();if(!releasePending)break;if(attempt<3){status('USB-Freigabe wird erneut geprüft · '+(attempt+1)+'/3');await sleep(300);}}fillSkipped();report.endedAt=new Date().toISOString();finishActivity();busy=false;$('start').disabled=releasePending;$('cold').disabled=releasePending||!host?.settings().coldAllowed;$('stop').disabled=true;$('download').disabled=false;}
}
if(host){const cfg=host.settings();$('cold').checked=false;$('cold').disabled=!cfg.coldAllowed;const fw=cfg.firmware.match(/\bv\d+(?:\.\d+)+\b/i)?.[0];$('connection').textContent='Bestehende USB-Verbindung'+(fw?' · Firmware '+fw:'')+' wird übernommen.';}else{$('start').disabled=true;$('cold').disabled=true;$('connection').textContent='Bitte PLC-Diagnose direkt im Kalibrator öffnen.';const a=document.createElement('a');a.href='./';a.textContent='Zum Kalibrator';$('connection').append(' ',a);}
$('start').onclick=run;
$('retryEnd').onclick=async()=>{if(busy||!releasePending)return;busy=true;$('retryEnd').disabled=true;$('activityPanel').dataset.state='running';$('activityState').textContent='Diagnoseende wird geprüft';clearInterval(activityTimer);activityTimer=setInterval(tickActivity,250);await close();report.endedAt=new Date().toISOString();finishActivity();busy=false;$('retryEnd').disabled=false;$('start').disabled=releasePending;$('cold').disabled=releasePending||!host?.settings().coldAllowed;};
$('stop').onclick=async()=>{stopRequested=true;status('Abbruch angefordert …');if(commandRunning&&writer&&/^DIAG (RUN |FIND$|PROBE$)/.test(currentCommand)){try{await writer.write(new TextEncoder().encode('!'));}catch(e){log('ERR',String(e));}}};
$('download').onclick=()=>{if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='ELMOS_PLC_Stability_'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
})();
