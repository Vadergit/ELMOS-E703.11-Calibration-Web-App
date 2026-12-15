'use strict';
/* Local-only E703.11 archive and freely configurable post-calibration inspection. */
const ELMOS_ARCHIVE=(()=>{
 const C=ELMOS_ARCHIVE_CORE,ANALYSIS=ELMOS_ARCHIVE_ANALYSIS;
 const $=id=>document.getElementById(id);
 const S={dir:null,record:null,records:[],filename:null,writeQueue:Promise.resolve(),selection:[],step:0,
  measuring:false,finishing:false,finishedReview:null,showDetails:null,lastError:'',folderName:'',draft:null,view:'archive',detailsToken:0,resultsCache:new Map(),debugLines:[],debugDropped:0,lastStreamMetaFlush:0,pressureEntryBefore:'percent',pressureUnitBefore:'bar',autoRangeUid:null,pendingPhotos:[],photoPanels:null,pathLabel:''};
 let folderSelectionRevision=0;
 let autoMode=false,autoBusy=false,autoCancel=false,autoPorts={pressure:null,cts:null},autoLease=null,autoPhase='prepare';
 const iso=()=>new Date().toISOString();
 const text=(id,value)=>{if($(id))$(id).textContent=String(value)};
 const note=(value,bad=false)=>{S.lastError=bad?String(value):'';text('archiveStatus',value);if($('archiveStatus'))$('archiveStatus').style.color=bad?'var(--red)':'var(--muted)'};
 const el=(tag,content,css)=>{const e=document.createElement(tag);if(content!=null)e.textContent=String(content);if(css)e.className=css;return e};
 const bridge=()=>window.ELMOS_ARCHIVE_BRIDGE;
 const statusWords={running:'Unvollständig',completed:'Abgeschlossen',failed:'Fehlerhaft',
  interrupted:'Unterbrochen',aborted:'Abgebrochen',incomplete:'Unvollständig'};
 const typeWords={calibration:'Kalibrierung',verification:'Nachmessung',output:'Ausgang',testlog:'Test / Logging'};
 const clone=x=>JSON.parse(JSON.stringify(x));
 const makeId=()=>typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():'id-'+Date.now()+'-'+Math.random().toString(36).slice(2);
 const safe=x=>x&&typeof x==='object'?clone(x):x;
 async function db(){
  return new Promise((resolve,reject)=>{
   if(!window.indexedDB)return reject(Error('IndexedDB nicht verfügbar'));
   const req=indexedDB.open('elmos-archive-settings',1);
   req.onupgradeneeded=()=>req.result.createObjectStore('settings');
   req.onerror=()=>reject(req.error||Error('Archiv-Einstellungen nicht lesbar'));
   req.onsuccess=()=>resolve(req.result);
  });
 }
 async function remembered(action,value,key='folder'){
  const d=await db();
  return new Promise((resolve,reject)=>{
   const t=d.transaction('settings',action==='read'?'readonly':'readwrite');
   const store=t.objectStore('settings');
   const r=action==='read'?store.get(key):store.put(value,key);
   r.onsuccess=()=>resolve(r.result);
   r.onerror=()=>reject(r.error);
   t.oncomplete=()=>d.close();
   t.onerror=()=>{d.close();reject(t.error)};
  });
 }
 async function permitted(ask=false){
  if(!S.dir)return false;
  try{
   if(await S.dir.queryPermission({mode:'readwrite'})==='granted')return true;
   if(ask&&await S.dir.requestPermission({mode:'readwrite'})==='granted')return true;
  }catch(_){}
  return false;
 }
 const folderBusy=()=>!!S.record||!!window.ELMOS_TEST_LOGGER?.isBusy?.();
 // Browsers expose a FileSystemDirectoryHandle.name, not its absolute OS path.
 // This user-entered label never controls file writes or permission grants.
 function syncFolderPathLabel(){
  const input=$('settingsArchivePathInput'),button=$('settingsArchivePathSave'),
   hint=$('settingsArchivePathStatus'),details=$('settingsArchivePathDetails'),
   summary=$('settingsArchivePathSummary'),choose=$('settingsArchiveChoose'),
   selected=!!S.dir,hasPath=!!S.pathLabel;
  if(input){
   input.disabled=!selected;
   if(!input.matches?.(':focus'))input.value=S.pathLabel||'';
  }
  if(button)button.disabled=!selected;
  if(choose)choose.textContent=selected?ui('Ändern','Change'):ui('Auswählen','Select');
  if(details){details.hidden=!selected;if(!selected)details.open=false}
  if(summary)summary.textContent=hasPath?ui('Pfad bearbeiten','Edit path'):ui('Pfad hinterlegen','Add full path');
  if(hint){
   hint.dataset.saved=hasPath?'true':'false';
   hint.hidden=!hasPath;
   hint.textContent=hasPath?
    ui('Pfad (manuell): ','Path (manual): ')+S.pathLabel:'';
   hint.title=hasPath?S.pathLabel:'';
  }
 }
 async function saveFolderPathLabel(){
  if(!S.dir)throw Error(ui('Bitte zuerst einen Archivordner auswählen.','Please select an archive folder first.'));
  const input=$('settingsArchivePathInput');
  const path=String(input?.value||'').trim().slice(0,500);
  const dir=S.dir,revision=folderSelectionRevision;
  // Persist the annotation separately from the selected directory handle.
  await remembered('write',{folderName:dir.name,path},'folder-display-path');
  if(dir!==S.dir||revision!==folderSelectionRevision)return false;
  S.pathLabel=path;
  syncFolderPathLabel();
  const details=$('settingsArchivePathDetails');
  if(details)details.open=false; // Saved value stays visible without the editor.
  text('settingsMsg',path?
   ui('Pfadbezeichnung lokal gespeichert. Der tatsächliche Speicherordner bleibt unverändert.','Display path saved locally. The actual storage folder remains unchanged.'):
   ui('Manuelle Pfadangabe entfernt. Der tatsächliche Speicherordner bleibt unverändert.','Manual path label cleared. The actual storage folder remains unchanged.'));
  return true;
 }
 async function loadFolderPathLabel(dir,revision){
  let entry=null;
  try{entry=await remembered('read',undefined,'folder-display-path')}catch(_){}
  if(S.dir!==dir||revision!==folderSelectionRevision)return;
  S.pathLabel=entry?.folderName===dir.name&&typeof entry.path==='string'?entry.path.slice(0,500):'';
  syncFolderPathLabel();
 }
 async function refreshFolderSettings(){
  syncFolderPathLabel();
  const label=$('settingsArchiveFolder'),accessLabel=$('settingsArchiveAccess');
  const choose=$('settingsArchiveChoose'),grant=$('settingsArchiveGrant');
  if(!label||!accessLabel)return;
  const dir=S.dir,busy=folderBusy();
  if(choose)choose.disabled=busy;
  if(!dir){
   label.textContent=ui('Kein Archivordner gewählt','No archive folder selected');
   accessLabel.textContent=ui('Bitte einen lokalen Ordner auswählen.','Please select a local folder.');
   accessLabel.dataset.state='none';
   if(grant)grant.hidden=true;
   return;
  }
  label.textContent=dir.name;
  accessLabel.textContent=ui('Berechtigung wird geprüft …','Checking permission …');
  let access='prompt';
  try{access=await dir.queryPermission({mode:'readwrite'})}catch(_){}
  if(S.dir!==dir)return; // Ignore stale permission checks after a directory change.
  accessLabel.dataset.state=access;
  accessLabel.textContent=busy?
   ui('Aufzeichnung aktiv – Speicherort kann derzeit nicht geändert werden.','Recording active – storage folder cannot be changed.'):
   access==='granted'?ui('Schreibzugriff aktiv · lokale Speicherung','Write permission granted · local storage'):
   access==='denied'?ui('Zugriff gesperrt – bitte erneut freigeben','Access denied – please grant access again'):
   ui('Ordner vorgemerkt – Schreibzugriff erneut freigeben','Folder remembered – please grant write permission again');
  if(grant){grant.hidden=access==='granted';grant.disabled=busy}
 }
 function folderError(error){
  if(error?.name==='AbortError')return; // Picker was cancelled; keep the old folder.
  const message=String(error?.message||error);
  note(message,true);text('settingsMsg',message);
 }
 async function chooseFolder(){
  if(folderBusy())throw Error(ui('Eine Aufzeichnung läuft. Bitte zuerst abschliessen, bevor du den Speicherort änderst.','Finish the active recording before changing the storage folder.'));
  if(!window.isSecureContext||typeof window.showDirectoryPicker!=='function')
   throw Error(ui('Ordnerzugriff benötigt Chrome oder Edge über HTTPS bzw. localhost.','Folder access requires Chrome or Edge over HTTPS or localhost.'));
  // Open the native folder picker immediately in the click gesture.
  const dir=await window.showDirectoryPicker({id:'elmos-archive',mode:'readwrite'});
  if(folderBusy())throw Error(ui('Während der Ordnerwahl wurde eine Messung gestartet. Der Speicherort bleibt unverändert.','Recording started during folder selection. The storage folder remains unchanged.'));
  ++folderSelectionRevision;
  S.dir=dir;S.folderName=dir.name;
  S.pathLabel=''; // A different directory must never inherit a stale path label.
  S.records=[];S.selection=[];S.showDetails=null;S.resultsCache.clear();
  renderList();
  text('archiveFolder',dir.name+' · '+ui('lokaler Ordner','local folder'));
  void refreshFolderSettings();
  try{
   await remembered('write',dir);
   await remembered('write',{folderName:dir.name,path:''},'folder-display-path');
  }catch(_){/* Persistence is optional; path label remains empty. */}
  note(ui('Archivordner ausgewählt. Andere Dateien bleiben unverändert.','Archive folder selected. Other files remain unchanged.'));
  text('settingsMsg',ui('Speicherort: ','Storage folder: ')+dir.name);
  await refresh();
  void refreshFolderSettings();
  return dir;
 }
 async function grantFolderAccess(){
  if(!S.dir)throw Error(ui('Zuerst einen Archivordner auswählen.','Select an archive folder first.'));
  if(folderBusy())throw Error(ui('Eine Aufzeichnung läuft. Bitte zuerst abschliessen.','Finish the active recording first.'));
  const dir=S.dir;
  const state=await dir.requestPermission({mode:'readwrite'});
  if(S.dir!==dir)return false;
  await refreshFolderSettings();
  if(state!=='granted')throw Error(ui('Schreibzugriff für den Archivordner nicht erteilt.','Write access to the archive folder was not granted.'));
  text('settingsMsg',ui('Schreibzugriff erteilt: ','Write access granted: ')+dir.name);
  await refresh();
  return true;
 }
 // The native picker must run directly from a user gesture, never after sensor I/O.
 function requestCalibrationFolder(){
  return new Promise((resolve,reject)=>{
   const dialog=document.createElement('dialog');
   dialog.id='calibrationArchiveFolderDialog';
   dialog.setAttribute('aria-labelledby','calibrationArchiveFolderTitle');
   dialog.style.cssText='max-width:460px;width:calc(100% - 32px);padding:24px;border:1px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink);box-sizing:border-box';
   dialog.innerHTML='<h2 id="calibrationArchiveFolderTitle">Archivordner erforderlich</h2><p>Wo sollen die Abgleich- und Prüfprotokolle gespeichert werden? Bitte einen Ordner auswählen oder den bestehenden Ordner freigeben.</p><p id="calibrationArchiveFolderError" role="alert" aria-live="polite"></p><div class="flex"><button type="button" class="primary" data-folder-action="choose">Ordner auswählen</button><button type="button" data-folder-action="grant">Bestehenden Ordner freigeben</button><button type="button" data-folder-action="cancel">Abbrechen</button></div>';
   const choose=dialog.querySelector('[data-folder-action="choose"]'),grant=dialog.querySelector('[data-folder-action="grant"]'),cancel=dialog.querySelector('[data-folder-action="cancel"]'),error=dialog.querySelector('#calibrationArchiveFolderError');
   grant.hidden=!S.dir;if(S.dir)grant.textContent='«'+S.dir.name+'» freigeben';
   let busy=false,settled=false;
   const finish=(ok)=>{if(settled)return;settled=true;dialog.close();dialog.remove();if(ok)resolve(true);else reject(Error('Archivordner nicht freigegeben. Vorgang wurde nicht gestartet.'));};
   const run=async(action)=>{if(busy)return;busy=true;choose.disabled=grant.disabled=cancel.disabled=true;error.textContent='';
    try{await action();if(!await permitted(false))throw Error('Schreibzugriff für den Archivordner fehlt.');finish(true);}
    catch(e){error.textContent=e?.name==='AbortError'?'Ordnerwahl abgebrochen. Bitte einen Ordner auswählen oder den Vorgang abbrechen.':String(e?.message||e);}
    finally{busy=false;choose.disabled=grant.disabled=cancel.disabled=false;grant.hidden=!S.dir;if(S.dir)grant.textContent='«'+S.dir.name+'» freigeben';}
   };
   choose.addEventListener('click',()=>run(chooseFolder));
   grant.addEventListener('click',()=>run(grantFolderAccess));
   cancel.addEventListener('click',()=>finish(false));
   dialog.addEventListener('cancel',e=>{e.preventDefault();if(!busy)finish(false);});
   document.body.append(dialog);dialog.showModal();
  });
 }
 async function prepareCalibrationFolder(){
  if(await permitted(false))return true;
  if(folderBusy())throw Error('Ein Prüfprotokoll läuft. Bitte zuerst abschliessen und den Archivordner freigeben.');
  return requestCalibrationFolder();
 }
 async function ensureFolder(){
  if(!S.dir)await chooseFolder();
  if(!await permitted(true))throw Error('Bitte Schreibberechtigung für den Archivordner erteilen.');
 }
 async function flush(){
  if(!S.record)return;
  // Empty calibration/verification sessions stay in memory until meaningful data.
  if(['calibration','verification'].includes(S.record.type)&&!C.hasMeaningfulData(S.record))return;
  const snapshot=clone(S.record),name=S.filename;
  S.writeQueue=S.writeQueue.catch(()=>{}).then(async()=>{
   if(!await permitted(false))throw Error('Archivordner ist nicht beschreibbar. Bitte erneut freigeben.');
   const file=await S.dir.getFileHandle(name,{create:true});
   const writer=await file.createWritable();
   try{await writer.write(JSON.stringify(snapshot,null,2));await writer.close()}
   catch(error){try{await writer.abort()}catch(_){}throw error}
  });
  try{await S.writeQueue}
  catch(e){note('Speichern fehlgeschlagen: '+e.message+'. Messvorgang nicht fortsetzen.',true);throw e}
 }
 async function setPhotos(record,images){
  if(!record?.id||!['verification','testlog'].includes(record.type))
   throw Error('Bilder können nur zu Nachmessungen und Test/Logging gespeichert werden.');
  if(!window.ELMOS_ARCHIVE_PHOTOS?.validate)throw Error('Bildmodul ist nicht geladen.');
  const photos=window.ELMOS_ARCHIVE_PHOTOS.validate(images);
  if(S.record?.id===record.id){
   const previous=S.record.photos;
   S.record.photos=clone(photos);
   try{await flush()}catch(error){S.record.photos=previous;throw error}
   return clone(S.record.photos);
  }
  if(!S.dir)throw Error('Bitte zuerst den lokalen Archivordner verbinden.');
  if(!await permitted(true))throw Error('Schreibberechtigung für das Archiv fehlt.');
  const filename=record._archiveName||C.filename(record);
  S.writeQueue=S.writeQueue.catch(()=>{}).then(async()=>{
   const file=await S.dir.getFileHandle(filename);
   const disk=JSON.parse(await (await file.getFile()).text());
   if(disk.id!==record.id||disk.type!==record.type)
    throw Error('Archivdatei stimmt nicht mit dem ausgewählten Protokoll überein.');
   disk.photos=clone(photos);
   const writer=await file.createWritable();
   try{await writer.write(JSON.stringify(disk,null,2));await writer.close()}
   catch(error){try{await writer.abort()}catch(_){}throw error}
  });
  await S.writeQueue;
  record.photos=clone(photos);
  for(const existing of S.records)if(existing.id===record.id)existing.photos=clone(photos);
  return clone(photos);
 }
 async function begin(type,plan=null,metadata={}){
  if(S.record)throw Error('Zuerst den laufenden Vorgang abschliessen.');
  await ensureFolder();
  if(!bridge()?.meta)throw Error('Sensordaten-Schnittstelle nicht bereit');
  const meta=bridge().meta();
  if(!meta.online)throw Error('Zuerst Sensor verbinden');
  const id=makeId();
  const label=String(metadata?.label||'').trim().slice(0,120)||null;
  const nearest=S.records.filter(r=>r.chipUID===meta.uid&&r.type==='calibration')
   .sort((a,b)=>b.startedAt.localeCompare(a.startedAt))[0];
  S.record={format:C.FORMAT,schemaVersion:C.VERSION,id,type,startedAt:iso(),endedAt:null,
   status:'running',label,chipUID:meta.uid||null,customUID:meta.customUID||null,
   linkedCalibrationId:type==='verification'?(nearest?.id||null):null,
   equipment:safe(meta.equipment),software:safe(meta.software),initial:null,final:null,plan:plan?clone(plan):null,
   personalProfile:window.ELMOS_PERSONAL_PROFILE?.read()||null,
   events:[{at:iso(),kind:'started',data:{type,plan:plan?{mode:plan.mode,cycles:plan.cycles,steps:plan.steps.length}:null}}]};
  S.filename=C.filename(S.record);
  if(type==='testlog'){
   S.record.telemetryFiles=[];
   S.record.telemetry={groups:0,individualSamples:0,durationMs:0,missedSlots:0,readErrors:0,lastSampleAt:null,
    storage:'append-only JSONL; ein Datensatz pro Messpunkt'};
  }
  S.step=0;S.finishedReview=null;S.debugLines=[];S.debugDropped=0;S.lastStreamMetaFlush=0;
  try{
   await flush(); // Actual measurements or hardware changes trigger persistence.
   if(bridge()?.initial){
    try{
     S.record.initial=await bridge().initial();
     S.record.events.push({at:iso(),kind:'initial_snapshot',data:{
      ramWords:Object.keys(S.record.initial?.ram?.words||{}).length,
      nvmWords:S.record.initial?.nvm?.words?.length||0,
      errors:S.record.initial?.errors||[]},});
    }catch(error){
     S.record.initial={errors:[String(error.message||error)],ram:{},nvm:{}};
     S.record.events.push({at:iso(),kind:'error',data:{stage:'initial_snapshot',message:String(error.message||error)}});
    }
    if(S.record.initial?.configuredUserId)S.record.customUID=S.record.initial.configuredUserId;
    await flush();
   }
  }catch(e){
   if(S.record){S.record.status='incomplete';S.record.events.push({at:iso(),kind:'error',data:{stage:'archive_write',message:e.message}})}
   throw e;
  }
  renderActive();
  return S.record;
 }
 async function beginAutomaticVerification(plan,config,metadata){
  if(!['pressure','temperature','combined'].includes(plan?.mode)||!Array.isArray(plan.steps)||!plan.steps.length)throw Error('Automatischer Druckprüfplan ungültig');
  const record=await begin('verification',plan,{label:metadata.label});
  record.verificationMetadata=safe({...metadata,dutName:String(metadata.dutName??metadata.dut??'').trim().slice(0,160)||null,dutNumber:String(metadata.dutNumber??'').trim().slice(0,100)||null,operator:metadata.operator||window.ELMOS_PERSONAL_PROFILE?.operator(record.personalProfile)||'',location:metadata.location||record.personalProfile?.location||'',externalInstruments:metadata.externalInstruments||record.personalProfile?.externalInstruments||'',instrumentCertificate:metadata.instrumentCertificate||record.personalProfile?.instrumentCertificate||''});
  record.calibrationTool=calibrationToolFromMeta(bridge()?.meta?.());
  record.verificationConfig=safe(config);
  await event('automatic_pressure_configuration',{config,metadata});
  return record;
 }
 async function beginAutomaticLogging(plan,config,metadata){
  if(!['pressure','temperature','combined'].includes(plan?.mode)||!Array.isArray(plan.steps)||!plan.steps.length)throw Error('Automatischer Loggingplan ungültig');
  const record=await begin('testlog',plan,{label:metadata.label});
  const opts={name:metadata.label,dutName:metadata.dut||'',description:metadata.notes||'',operator:metadata.operator||window.ELMOS_PERSONAL_PROFILE?.operator(record.personalProfile)||'',category:plan.mode==='pressure'?'pressure':plan.mode==='temperature'?'temperature':'general',manual:false,automatic:true,intervalMs:null,samplesPerPoint:config.samples||1,sampleSpacingMs:config.sampleSpacingMs||0,aggregation:'median',durationMs:null,profile:safe(config),metadata:safe(metadata)};
  record.testConfiguration=safe(opts);
  await event('test_configuration',opts);
  await event('automatic_logging_profile',{plan,config,metadata});
  return record;
 }
 async function ensureCalibration(){
  if(S.record){
   if(S.record.type!=='calibration')throw Error('Eine Nachmessung läuft. Zuerst abschliessen.');
   return S.record;
  }
  return begin('calibration');
 }
 async function event(kind,data={}){
  if(!S.record)return false;
  S.record.events.push({at:iso(),kind,data:safe(data)});
  if(kind==='test_configuration'&&S.record.type==='testlog')
   S.record.testConfiguration=safe(data);
  if(kind==='nvm_before')S.record.status='running';
  if(kind==='error'&&data.stage==='nvm_program')S.record.status='failed';
  if(kind==='nvm_after')S.record.status='running';
  if(kind==='nvm_after'&&Array.isArray(data.words)&&Number.isInteger(data.words[30]))
   S.record.customUID='0x'+data.words[30].toString(16).padStart(4,'0').toUpperCase();
  await flush();
  if(kind==='nvm_after'||kind==='post_boot_verified'){
   if(await saveCalibrationComplete(S.record))
    note('Vollständige Abgleichdatei automatisch im Archivordner gespeichert.');
  }
  renderActive();
  return true;
 }
 function trace(line){
  if(!S.record)return;
  if(S.record.type==='testlog'){
   if(!S.record.testConfiguration?.debug)return;
   if(S.debugLines.length<4000)S.debugLines.push({at:iso(),line:String(line).slice(0,6000)});
   else S.debugDropped++;
   return;
  }
  S.record.events.push({at:iso(),kind:'transport',data:{line:String(line).slice(0,6000)}});
 }
 async function appendTelemetry(entry){
  const record=S.record;
  if(!record||record.type!=='testlog')throw Error('Kein aktives Testprotokoll');
  const payload=safe(entry);
  if(!payload||payload.kind!=='telemetry_point')throw Error('Ungültiger Telemetriedatensatz');
  if(record.testConfiguration?.debug){
   payload.transport=S.debugLines.splice(0);
   if(S.debugDropped)payload.transportDropped=S.debugDropped;
   S.debugDropped=0;
  }
  // Rotate the append-only stream after 100 points; this avoids copying
  // an ever-growing single file each time createWritable() is opened.
  const part=Math.floor(record.telemetry.groups/100)+1;
  const name=S.filename.replace(/\.json$/i,'.part-'+String(part).padStart(4,'0')+'.samples.jsonl');
  if(!record.telemetryFiles.includes(name)){
   record.telemetryFiles.push(name);
   try {
    await flush(); // Save the new part reference before writing it.
   } catch(error) {
    record.telemetryFiles.pop();
    if(payload.transport?.length)S.debugLines.unshift(...payload.transport);
    S.debugDropped+=payload.transportDropped||0;
    throw error;
   }
  }
  const folder=S.dir;
  S.writeQueue=S.writeQueue.catch(()=>{}).then(async()=>{
   if(!await permitted(false))throw Error('Keine Schreibberechtigung für Telemetrie-Datei');
   const handle=await folder.getFileHandle(name,{create:true});
   const existing=await handle.getFile();
   const writer=await handle.createWritable({keepExistingData:true});
   try{
    await writer.seek(existing.size);
    await writer.write(JSON.stringify(payload)+'\n');
    await writer.close();
   }catch(e){try{await writer.abort()}catch(_){}throw e}
  });
  try{await S.writeQueue}
  catch(e){
   note('Rohdaten konnten nicht gespeichert werden: '+e.message,true);
   if(payload.transport?.length)S.debugLines.unshift(...payload.transport);
   S.debugDropped+=payload.transportDropped||0;
   throw e;
  }
  record.telemetry.groups++;
  record.telemetry.individualSamples+=(payload.samples?.length||0);
  record.telemetry.missedSlots+=(payload.skippedIntervals||0);
  record.telemetry.durationMs+=payload.durationMs||0;
  record.telemetry.readErrors+=(payload.errors?.length||0);
  record.telemetry.lastSampleAt=payload.endedAt||iso();
  if(record.telemetry.groups===1||record.telemetry.groups%10===0||Date.now()-S.lastStreamMetaFlush>5000){
   try {
    await flush();
    S.lastStreamMetaFlush=Date.now();
   } catch(error) {
    // The JSONL row is already durable. Keep its sequence number and retry
    // the metadata update with the next point or at the end of the session.
    note('Messpunkt gespeichert. Archivübersicht konnte noch nicht aktualisiert werden: '+error.message,true);
   }
  }
  return record.telemetry.groups;
 }
 async function streamRows(record){
  if(!record.telemetryFiles?.length&&!record.telemetryFile){
   if((record.telemetry?.groups||0)>0)
    throw Error('Zum vollständigen Export fehlen die zugehörigen .samples.jsonl-Messdateien.');
   return [];
  }
  if(!S.dir)throw Error('Kein lokaler Telemetrieordner verbunden');
  if(!await permitted(false))throw Error('Archivordner erneut freigeben');
  const result=[];
  for(const name of record.telemetryFiles?.length?record.telemetryFiles:[record.telemetryFile]){
   const handle=await S.dir.getFileHandle(name);
   const file=await handle.getFile();
   for(const line of (await file.text()).split(/\r?\n/)){
    if(!line.trim())continue;
    const row=JSON.parse(line);
    if(row.kind==='telemetry_point')result.push(row);
   }
  }
  // A previously interrupted write must never masquerade as a complete export.
  const declared=Number(record.telemetry?.groups);
  if(Number.isFinite(declared)&&declared>result.length)
   throw Error('Rohdaten unvollständig: '+result.length+' / '+declared+
    ' Messpunktgruppen gefunden. Fehlende JSONL-Dateien wiederherstellen.');
  return result;
 }
 async function saveCalibrationComplete(record){
  if(record?.type!=='calibration'||!window.ELMOS_CALIBRATION_COMPLETE?.eligible(record))return false;
  const content=window.ELMOS_CALIBRATION_COMPLETE.build(record);
  const filename=window.ELMOS_CALIBRATION_COMPLETE.filename(record);
  const folder=S.dir;
  if(!folder)throw Error('Archivordner fehlt: Komplettdatei konnte nicht gespeichert werden.');
  S.writeQueue=S.writeQueue.catch(()=>{}).then(async()=>{
   if(!await permitted(false))throw Error('Archivordner für die Komplettdatei nicht mehr beschreibbar.');
   const file=await folder.getFileHandle(filename,{create:true});
   const writer=await file.createWritable();
   try{await writer.write(JSON.stringify(content,null,2));await writer.close()}
   catch(error){try{await writer.abort()}catch(_){}throw error}
   // A successful close means the file has been committed to the selected folder.
  });
  try{await S.writeQueue}
  catch(error){note('Kompletter Abgleich konnte nicht gespeichert werden: '+error.message,true);throw error}
  return true;
 }
 async function finalise(status='incomplete',{snapshot}={}){
  if(!S.record)return;
  if(S.measuring||autoBusy&&autoLease)throw Error('Messung / Automatik läuft');
  // Discard empty sessions before unnecessary hardware reads or disk access.
  if(['calibration','verification'].includes(S.record.type)&&!C.hasMeaningfulData(S.record)){
   S.record=null;S.filename=null;S.step=0;
   renderActive();await refresh();
   return null;
  }
  if(snapshot!==undefined)S.record.final=snapshot;
  else if(bridge()?.final)try{S.record.final=await bridge().final()}catch(e){
   S.record.events.push({at:iso(),kind:'error',data:{stage:'final_snapshot',message:e.message}});
  }
  if(status==='completed'&&S.record.type==='testlog'&&!(S.record.telemetry?.groups>0))
   status='incomplete';
  // A read-only verification can pass without NVM snapshots; calibration/output writes still require them.
  if(status==='completed'&&['calibration','output'].includes(S.record.type)&&(!Array.isArray(S.record.initial?.nvm?.words)||
   S.record.initial.nvm.words.length!==64||!Array.isArray(S.record.final?.nvm?.words)||
   S.record.final.nvm.words.length!==64))status='incomplete';
  if(status==='completed'&&S.record.type==='verification')
   status=C.verificationCompletion(S.record);
  S.record.status=status;S.record.endedAt=iso();
  S.record.events.push({at:iso(),kind:'finished',data:{status}});
  if(S.record.type==='testlog'&&S.debugLines.length)
   S.record.events.push({at:iso(),kind:'debug_tail',data:{lines:S.debugLines.splice(0),dropped:S.debugDropped}});
  await flush();
  // Rewrite the SAME portable file at completion, now including the final
  // status, all later events and final NVM/RAM snapshot.
  if(S.record.type==='calibration')await saveCalibrationComplete(S.record);
  const finished=clone(S.record);finished._archiveName=S.filename;
  S.record=null;S.filename=null;S.step=0;
  renderActive();await refresh();return finished;
 }
 function interrupted(reason){
  if(!S.record)return;
  S.record.status='interrupted';S.record.endedAt=iso();
  S.record.events.push({at:iso(),kind:'error',data:{stage:'sensor_connection',message:reason}});
  if(S.record.type==='testlog'&&S.debugLines.length)
   S.record.events.push({at:iso(),kind:'debug_tail',data:{lines:S.debugLines.splice(0),dropped:S.debugDropped}});
  window.dispatchEvent(new CustomEvent('elmos-archive-interrupted',{detail:{reason}}));
  const interruptedRecord=S.record;
  void flush().then(()=>{if(S.record!==interruptedRecord)return;S.record=null;S.filename=null;renderActive();return refresh()}).catch(()=>{});
 }
 function downloadCalibrationComplete(record){
  if(!window.ELMOS_CALIBRATION_COMPLETE?.eligible(record))
   throw Error('Noch kein bestätigter vollständiger Sensorabgleich vorhanden.');
  const payload=window.ELMOS_CALIBRATION_COMPLETE.build(record);
  const name=window.ELMOS_CALIBRATION_COMPLETE.filename(record);
  const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
  const link=el('a');link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
 }
 async function download(record,format='json'){
  if(!record)throw Error('Kein Archivprotokoll ausgewählt');
  let data,mime,name;
  const base=record._archiveName||C.filename(record);
  const rows=record.type==='testlog'&&(format==='json'||format==='csv')?
   await streamRows(record):[];
  if(format==='csv'){
   if(!window.ELMOS_READABLE_CSV?.csvReport)
    throw Error('CSV-Exportmodul nicht geladen. Bitte Webseite neu laden.');
   data=window.ELMOS_READABLE_CSV.csvReport(record,rows);
   mime='text/csv;charset=utf-8';
   name=base.replace(/\.json$/i,'.csv');
  }else if(format==='json'){
   data=JSON.stringify(record.type==='testlog'?{...record,telemetryPoints:rows}:record,null,2);
   mime='application/json';name=base;
  }else throw Error('Unbekanntes Exportformat: '+format);
  const url=URL.createObjectURL(new Blob([data],{type:mime}));
  const link=el('a');link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
 }
 // Read only from the user-selected archive; never trigger a permission request on connect.
 async function findDisplayCalibration(uid,crc){
  let dir=S.dir;
  if(!dir){try{dir=await remembered('read')}catch(_){}}
  if(!dir)return null;
  try{
   if(await dir.queryPermission({mode:'read'})!=='granted')return null;
   const matches=[];
   for await(const [name,handle] of dir.entries()){
    if(handle.kind!=='file'||!/^ELMOS_Abgleich_Komplett_.*\.json$/i.test(name)||
       !name.toUpperCase().includes(uid.toUpperCase()))continue;
    try{
     const file=await handle.getFile();if(file.size>40*1024*1024)continue;
     const data=JSON.parse(await file.text()),nvm=data.nvm?.programmed;
     if(data.format!=='E70311-CALIBRATION-COMPLETE-v1'||data.chipUID!==uid||
        data.verifiedNvm!==true||nvm?.uid!==uid||nvm.crc16!==crc||
        !Array.isArray(nvm.words)||nvm.words.length!==64||nvm.words[63]!==crc||
        nvm.words.some(w=>!Number.isInteger(w)||w<0||w>65535)||
        ELMOS_CAL.crc16(nvm.words)!==crc||ELMOS_CAL.crc8(nvm.words)!==(nvm.words[15]>>>8))continue;
     const p=ELMOS_NVM_PROFILE.fromFile(data,name),fields=p.fields;
     if(!Number.isInteger(fields.limit)||!Number.isFinite(fields.pmin)||!Number.isFinite(fields.pmax)||
        fields.pmax<=fields.pmin||!fields.pressureUnit)continue;
     matches.push({uid,crc,nvmWords:nvm.words.slice(),min:fields.pmin,max:fields.pmax,
      unit:fields.pressureUnit,selected:fields.pressureUnit,limit:fields.limit,
      reference:fields,points:p.points,savedAt:p.recordedAt,sourceFile:name});
    }catch(_){/* Ignore unrelated, corrupt or incomplete files. */}
   }
   matches.sort((a,b)=>String(b.savedAt||'').localeCompare(String(a.savedAt||'')));
   return matches[0]||null;
  }catch(_){return null}
 }
 async function refresh(){
  if(!S.dir){renderList();return}
  try{
   if(!await permitted(false)){note('Archivordner erneut freigeben, um Dateien einzulesen.',true);return}
   const all=[];
   let corrupt=0,hiddenEmpty=0;
   for await(const [name,handle] of S.dir.entries()){
    if(handle.kind!=='file'||!name.toLowerCase().endsWith('.json'))continue;
    try{
     const file=await handle.getFile();
     if(file.size>12*1024*1024)continue;
     const parsed=JSON.parse(await file.text());
     if(C.valid(parsed)){
      // Preserve existing disk files; only hide empty old sessions.
      if(!C.hasMeaningfulData(parsed)){hiddenEmpty++;continue}
      parsed._archiveName=name;all.push(parsed);
     }
     else if(/^ELMOS_\d{8}_\d{6}_[A-Z0-9]+_[a-f0-9-]{8,}\.json$/i.test(name))corrupt++;
    }catch(_){if(/^ELMOS_\d{8}_\d{6}_[A-Z0-9]+_[a-f0-9-]{8,}\.json$/i.test(name))corrupt++}
   }
   S.records=all.sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
   S.resultsCache.clear();
   S.selection=S.selection.filter(id=>S.records.some(r=>r.id===id));
   renderList();
   note(all.length+' '+(all.length===1?ui('gültiges Prüfprotokoll','valid test report'):ui('gültige Prüfprotokolle','valid test reports'))+
    ' '+ui('geladen','loaded')+
    (hiddenEmpty?' · '+hiddenEmpty+' '+ui('leere Altprotokolle ausgeblendet (Dateien unverändert)','empty legacy records hidden (files unchanged)'):'')+
    (corrupt?' · '+corrupt+' '+ui('ungültige ELMOS-Dateien prüfen','invalid ELMOS files to review'):'')+'.');
  }catch(e){note('Archiv nicht lesbar: '+e.message,true)}
 }
 function readable(r){
  return [r.label,r._archiveName,r.verificationMetadata?.operator,r.verificationMetadata?.project,r.verificationMetadata?.dutName,r.verificationMetadata?.dutNumber,r.verificationMetadata?.dut,
   r.verificationMetadata?.location,r.verificationMetadata?.externalInstruments,
   r.calibrationTool?.communicationAdapter,r.chipUID,r.customUID,r.initial?.configuredUserId,r.final?.configuredUserId,
   r.type,C.displayStatus(r),r.startedAt,r.equipment?.adapter,r.equipment?.adapterFirmware,
   r.equipment?.firmware,
   r.software?.version,r.testConfiguration?.name,r.testConfiguration?.dutName,
   r.testConfiguration?.description,
   r.testConfiguration?.category,r.testConfiguration?.operator,r.id].filter(Boolean).join(' ').toLowerCase();
 }
 const num=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('de-CH',{maximumFractionDigits:d}):'–';
 const when=v=>v?new Date(v).toLocaleString('de-CH'):'–';
 const time=ms=>!Number.isFinite(ms)||ms<0?'–':ms>=3600000?
  Math.floor(ms/3600000)+' h '+Math.floor(ms%3600000/60000)+' min':
  ms>=60000?Math.floor(ms/60000)+' min '+Math.floor(ms%60000/1000)+' s':
  (ms/1000).toFixed(ms<1000?2:0)+' s';
 function section(title,subtitle){
  const root=el('div',null,'ar-section-title');
  root.append(el('h3',title));
  if(subtitle)root.append(el('p',subtitle,'ar-muted'));
  return root;
 }
 function kpi(label,value,hint){
  const root=el('div',null,'ar-kpi');
  root.append(el('small',label),el('strong',value),el('span',hint||''));
  return root;
 }
 function facts(summary){
  const box=el('div',null,'ar-data-grid');
  const info=[
   ...(summary.dutName?[['Produkt / DUT',summary.dutName]]:[]),
   ['Chip-UID',summary.chipUID],['USER-ID',summary.userID],
   ['Adapter / Board',summary.board],['Adapter-Firmware',summary.adapterFirmware],
   ['E703.11 Chip-Version (Reg. 0x38)',summary.chipVersionRegister],
   ['Web-App',summary.appVersion],['Start',when(summary.startedAt)],
   ['Ende',when(summary.endedAt)],['Dauer',time(summary.durationMs)]];
  for(const [key,val] of info){
   const item=el('div',null,'ar-data-pair');
   item.append(el('small',key),el('strong',val||'–'));box.append(item);
  }
  return box;
 }
 function outcome(summary){
  const box=el('div',null,'ar-kpi-grid');
  box.append(kpi('Messpunkte',num(summary.measurementPoints,0),'Aufgezeichnete Gruppen / Versuche'),
   summary.type==='verification'?kpi('Ausser Toleranz',num(summary.failedAttempts,0),
    'Fehlgeschlagene Prüfversuche'):kpi('Rohmessungen',num(summary.rawSamples,0),'Einzelne Sensorwerte'),
   kpi('Fehler',num(summary.errors,0),'Gemeldete Auffälligkeiten'),
   kpi('Dauer',time(summary.durationMs),summary.statusLabel));
  return box;
 }
 function syncArchiveSearchField(){
  const field=$('archiveSearchField').value,input=$('archiveSearch');
  const hints={all:'Name, UID, Datum, Board oder Softwareversion',userId:'z. B. 6 oder 0x0006 (exakt)',chipUid:'Chip-UID (48 Bit)',protocolId:'Protokoll-ID (UUID)',name:'Name, Produkt, DUT oder Dateiname',date:'z. B. 2026-12-03 oder 03.12.2026',board:'Adapter, Board oder Firmware',version:'z. B. 0.7.367',operator:'Prüfer / Kürzel'};
  input.placeholder=hints[field]||hints.all;
  const invalid=field==='userId'&&!!input.value.trim()&&C.parseUserId(input.value)===null;
  input.setAttribute('aria-invalid',String(invalid));
  const hint=$('archiveSearchHint');
  hint.hidden=field!=='userId';
  hint.textContent=invalid?'User-ID: ganze Zahl 0–65535 oder Hex mit 0x.':'Exakte NVM-User-ID, dezimal oder hex. Bei ID-Wechsel werden beide gespeicherten IDs gefunden.';
 }
 function filtered(){
  const term=$('archiveSearch')?.value||'';
  const field=$('archiveSearchField')?.value||'all';
  const type=$('archiveFilterType')?.value||'all';
  const status=$('archiveFilterStatus')?.value||'all';
  return S.records.filter(r=>(type==='all'||r.type===type)&&
   (status==='all'||C.displayStatus(r)===status)&&C.matchesArchiveSearch(r,field,term,field==='all'?readable(r):''));
 }
 function renderList(){
  const root=$('archiveRows');if(!root)return;
  const listScroll=root.scrollTop;
  root.replaceChildren();
  const list=filtered();
  text('archiveCount',list.length+' / '+S.records.length+' Dateien');
  const summary=$('archiveOverview');
  if(summary){
   summary.replaceChildren(
    kpi('Protokolle',num(S.records.length,0),'Im gewählten Ordner'),
    kpi('Abgleiche',num(S.records.filter(r=>r.type==='calibration').length,0),'Kalibrierungen'),
    kpi('Messungen',num(S.records.filter(r=>['testlog','verification'].includes(r.type)).length,0),'Tests / Nachmessungen'),
    kpi('Auffälligkeiten',num(S.records.filter(r=>{
     const x=ANALYSIS.overview(r);return x.errors||x.failedAttempts||
      ['failed','interrupted','incomplete'].includes(C.displayStatus(r));
    }).length,0),'Fehler oder unvollständig')
   );
  }
  for(const record of list){
   const info=ANALYSIS.overview(record);
   const card=el('div',null,'ar-file'+(S.showDetails===record.id?' is-active':''));
   const title=el('div',null,'ar-file-title');
   const checkbox=el('input');checkbox.type='checkbox';
   checkbox.checked=S.selection.includes(record.id);
   checkbox.title='Für direkten Vergleich auswählen';
   checkbox.setAttribute('aria-label','Datei für Vergleich auswählen: '+info.title);
   checkbox.addEventListener('change',()=>{
    S.selection=checkbox.checked?[...S.selection.filter(id=>id!==record.id),record.id].slice(-2):
     S.selection.filter(id=>id!==record.id);
    renderList();
   });
   const main=el('div',null,'ar-file-name');
   main.append(el('strong',info.title),el('small',when(info.startedAt)));
   const status=el('span',info.statusLabel,'ar-pill'+
    (info.status==='completed'?' ar-good':info.status==='failed'?' ar-bad':''));
   title.append(checkbox,main,status);
   const detail=el('div',null,'ar-file-meta');
   const userIds=C.archiveUserIds(record);
   detail.append(el('span',info.chipUID||'UID nicht verfügbar'),
    ...(userIds.length?[el('span','User-ID: '+userIds.join(' / '))]:[]),
    ...(info.dutName?[el('span','DUT: '+info.dutName)]:[]),
    el('span',info.board||'Board unbekannt'),el('span','Web '+(info.appVersion||'?')));
   const quick=el('div',null,'ar-file-quick');
   const opt=C.optimizationInfo(record);if(opt){const label=opt.fitReady?(opt.extended?'Advanced-Rohdaten':'Rohdaten (älteres Protokoll)')+' · '+opt.usable+' Punkte · '+opt.temperatures+' T / '+opt.pressures+' P':opt.usable?'Rohdaten · Messmatrix ergänzen':'Kein verwertbarer Rohdatenfit';quick.append(el('span',label,'ar-pill'+(opt.fitReady?' ar-good':'')));}
   quick.append(el('span',info.measurementPoints+' Punkte'),
    el('span',info.errors+' Fehler'),
    el('span',info.failedAttempts?info.failedAttempts+' ausser Toleranz':time(info.durationMs)));
   const actions=el('div',null,'ar-file-actions');
   const view=el('button','Ergebnisse prüfen','ar-small ar-view-button');
   view.addEventListener('click',()=>{void renderDetails(record)});
   const exportJSON=el('button','JSON','ar-small');
   exportJSON.addEventListener('click',()=>download(record).catch(e=>note(e.message,true)));
   const csv=el('button','CSV','ar-small');
   csv.addEventListener('click',()=>download(record,'csv').catch(e=>note(e.message,true)));
   actions.append(view,exportJSON,csv);
   if(opt?.fitReady&&!opt.demo){const fitButton=el('button','Zur Fit-/Serienanalyse','ar-small');fitButton.type='button';fitButton.addEventListener('click',()=>{if(S.record||S.measuring)return note('Laufende Messung zuerst abschliessen.',true);const api=window.ELMOS_ABGLEICHOPTIMIERUNG;if(!api?.openArchiveSelection)return note('Abgleichoptimierung nicht geladen.',true);close();api.openArchiveSelection(record)});actions.append(fitButton);}
   if(record.type==='testlog'){
    const pdf=el('button','PDF','ar-small');
    pdf.addEventListener('click',()=>exportLoggingPdf(record));
    actions.append(pdf);
   }else if(record.type==='verification'){
    const pdf=el('button','PDF','ar-small');
    pdf.addEventListener('click',()=>exportVerificationPdf(record));
    actions.append(pdf);
   }else if(record.type==='calibration'){
    const pdf=el('button','PDF','ar-small');
    pdf.addEventListener('click',()=>exportCalibrationPdf(record));
    actions.append(pdf);
   }
   card.append(title,detail,quick,actions);root.append(card);
  }
  if(!list.length){
   const blank=el('div',null,'ar-empty');
   blank.append(el('strong','Keine passenden Dateien'),
    el('p','Andere Filter wählen oder den Archivordner erneut einlesen.'));
   root.append(blank);
  }
  root.scrollTop=listScroll;
  $('archiveCompare').disabled=S.selection.length!==2;
  text('archiveCompare',S.selection.length===2?'2 Dateien vergleichen':
   S.selection.length+' von 2 Dateien markiert');
 }
 async function rowsFor(r){
  if(r.type!=='testlog')return null;
  if(S.resultsCache.has(r.id))return S.resultsCache.get(r.id);
  const rows=await streamRows(r);
  S.resultsCache.set(r.id,rows);
  while(S.resultsCache.size>2)S.resultsCache.delete(S.resultsCache.keys().next().value);
  return rows;
 }
 function chart(points){
  const root=el('div',null,'ar-graph');
  if(!points?.length){root.append(el('p','Keine DSP_S-Messwerte verfügbar.','ar-muted'));return root}
  const values=points.map(p=>p.value),lo=Math.min(...values),hi=Math.max(...values);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 800 160');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label','Verlauf von DSP_S');
  const poly=document.createElementNS('http://www.w3.org/2000/svg','polyline');
  const coords=points.map((p,i)=>{
   const x=12+i*776/Math.max(1,points.length-1);
   const y=148-(p.value-lo)/Math.max(1,hi-lo)*136;
   return x.toFixed(1)+','+y.toFixed(1);
  }).join(' ');
  poly.setAttribute('points',coords);poly.setAttribute('class','ar-trend');
  svg.append(poly);root.append(svg);
  const labels=el('div',null,'ar-graph-labels');
  labels.append(el('span','Min '+num(lo,3)+' Digits'),
   el('span','Max '+num(hi,3)+' Digits'));root.append(labels);
  return root;
 }
 function metrics(info){
  const box=el('div',null,'ar-metrics');
  if(!info.metrics)return box;
  for(const key of ['dspS','adcS','adcT','dspT']){
   const v=info.metrics[key];
   if(!v?.count)continue;
   const row=el('div',null,'ar-metric');
   row.append(el('strong',key),el('span','Ø '+num(v.mean,3)),
    el('span','Min '+num(v.min,3)),el('span','Max '+num(v.max,3)),
    el('span','σ '+num(v.stddev,3)));box.append(row);
  }
  return box;
 }
 function eventsView(r){
  const out=el('div',null,'ar-events');
  const events=(r.events||[]).filter(e=>e.kind!=='transport');
  const notable=events.filter(e=>e.kind==='error'||e.kind==='marker'||
   (e.kind==='measurement'&&e.data?.pass===false));
  out.append(section('Ereignisse & Notizen',
   notable.length?'Auffälligkeiten und manuelle Kommentare':'Letzte aufgezeichnete Ereignisse'));
  for(const event of (notable.length?notable:events.slice(-6)).slice(-20)){
   const item=el('details',null,'ar-event');
   item.append(el('summary',when(event.at)+' · '+event.kind),
    el('pre',JSON.stringify(event.data||{},null,2)));
   out.append(item);
  }
  const all=el('details',null,'ar-event');
  all.append(el('summary','Gesamtes Ereignisprotokoll ('+events.length+')'),
   el('pre',JSON.stringify(events,null,2)));out.append(all);
  return out;
 }
 async function renderDetails(r){
  S.showDetails=r.id;const token=++S.detailsToken;
  renderList();
  const root=$('archiveDetails');root.replaceChildren(section('Ergebnisse werden geladen …'));
  let rows;
  try{rows=await rowsFor(r)}
  catch(e){
   if(token===S.detailsToken)root.replaceChildren(section('Rohdaten fehlen',e.message));
   return;
  }
  if(token!==S.detailsToken)return;
  const info=ANALYSIS.overview(r,rows);
  root.replaceChildren();
  const top=el('div',null,'ar-detail-title');
  const heading=el('div');heading.append(el('small',info.typeLabel,'ar-overline'),
   el('h2',info.title));
  if(info.dutName)heading.append(el('p','Produkt / DUT: '+info.dutName,'ar-dut-line'));
  heading.append(el('p',info.description||info.chipUID||'–','ar-muted'));
  top.append(heading,el('span',info.statusLabel,'ar-pill'+
   (info.status==='completed'?' ar-good':info.status==='failed'?' ar-bad':'')));
  if(['calibration','verification','testlog'].includes(r.type)){
   const pdfBtn=el('button',ui('Prüfprotokoll als PDF speichern','Save report as PDF'),'ar-pdf-export');
   pdfBtn.type='button';
   pdfBtn.addEventListener('click',()=>{
    if(r.type==='calibration')exportCalibrationPdf(r);
    else if(r.type==='testlog')exportLoggingPdf(r);
    else exportVerificationPdf(r);
   });
   top.append(pdfBtn);
  }
  if(r.type==='calibration'&&window.ELMOS_CALIBRATION_COMPLETE?.eligible(r)){
   const full=el('button','Kompletten Abgleich als JSON herunterladen','ar-pdf-export');
   full.type='button';
   full.title='Original-NVM, programmiertes NVM, Messpunkte, AFE, DSP und vollständiges Archiv';
   full.addEventListener('click',()=>{try{downloadCalibrationComplete(r)}catch(error){note(error.message,true)}});
   top.append(full);
  }
  root.append(top,outcome(info),section('Geräte- und Aufzeichnungsdaten'),facts(info));
  const fitInfo=C.optimizationInfo(r);if(fitInfo){root.append(section('Abgleichoptimierung',fitInfo.usable+' verwendbare Rohdatenpunkte · '+fitInfo.skipped+' ausgeschlossen · '+fitInfo.temperatures+' Temperaturstufen · '+fitInfo.pressures+' Druckstufen'+(fitInfo.extended?' · Advanced-Erfassung':' · älteres Protokoll')));}
  if(r.type==='verification'){
   const meta=r.verificationMetadata||{},tool=r.calibrationTool||
    calibrationToolFromMeta({equipment:r.equipment,software:r.software});
   const details=[
    [ui('Name der Nachmessung','Verification name'),r.label],
    [ui('Kalibrierwerkzeug (automatisch erkannt)','Calibration tool (automatically detected)'),formatCalibrationTool(tool)],
    [ui('Prüfer','Examiner'),meta.operator],
    [ui('Auftrag / Projekt','Order / Project'),meta.project],
    [ui('Produkt / Prüfling','Product / DUT'),Object.hasOwn(meta,'dutName')?meta.dutName:meta.dut],
    [ui('DUT-Nr.','DUT No.'),meta.dutNumber],
    [ui('Prüfort / Prüfstand','Test location / Bench'),meta.location],
    [ui('Externe Messmittel','External instruments'),meta.externalInstruments],
    [ui('Zertifikat / Referenz','Certificate / Reference'),meta.instrumentCertificate],
    [ui('Zusätzliche Informationen','Additional information'),meta.notes]
   ].filter(([,v])=>v);
   const sectionBox=el('div',null,'ar-finished-metadata');
   for(const [key,value] of details){
    const item=el('div',null,'ar-finished-meta-item');
    item.append(el('small',key),el('strong',value));
    sectionBox.append(item);
   }
   root.append(section(ui('Prüfdokumentation','Verification documentation')),sectionBox);
   mountVerificationMetadataEditor(sectionBox,r,()=>{renderList();void renderDetails(r)});
  }
  if(['verification','testlog'].includes(r.type)&&window.ELMOS_ARCHIVE_PHOTOS?.mount){
   const photos=el('div');
   root.append(photos);
   window.ELMOS_ARCHIVE_PHOTOS.mount(photos,{
    getPhotos:()=>r.photos||[],
    onChange:next=>setPhotos(r,next)
   });
  }
  // Calibration records store independent DSP verification attempts with
  // pressure deviation, reference and tolerance; render these read-only.
  if(r.type==='calibration'){
   const historicalChart=el('div',null,'ar-archive-calibration-graph');
   root.append(historicalChart);
   if(window.ELMOS_CALIBRATION_GRAPH?.renderArchive){
    window.ELMOS_CALIBRATION_GRAPH.renderArchive(historicalChart,r);
   }else{
    historicalChart.append(el('p','Das Kalibrierdiagramm konnte nicht geladen werden. Bitte die Seite neu laden.','ar-warning'));
   }
  }
  // Reuse the live verification plot for stored results; this is read-only.
  // Keep it above hysteresis and event logs so results are visible at a glance.
  if(r.type==='verification'){
   root.append(section('Prüfergebnisse im Diagramm',
    'Messwerte, Toleranzgrenzen und Status aus dem gespeicherten Prüfprotokoll.'));
   const historicalChart=el('div',null,'ar-archive-verification-graph');
   root.append(historicalChart);
   if(window.ELMOS_VERIFICATION_GRAPH?.renderArchive){
    window.ELMOS_VERIFICATION_GRAPH.renderArchive(historicalChart,r);
   }else{
    historicalChart.append(el('p','Das Diagramm konnte nicht geladen werden. Bitte die Seite neu laden.','ar-warning'));
   }
  }
  if(r.type==='testlog'){
   root.append(section('Messresultate','Alle Rohsamples für Statistik und Verlauf ausgewertet.'),
    metrics(info),section('Signalverlauf · DSP_S'),chart(info.trend));
   root.append(el('p','Intervall: '+(info.intervalMs??'–')+' ms · '+
    (info.groupSize||1)+' Einzelmessungen / Messpunkt · '+
    (info.aggregation||'keine Mittelung'),'ar-muted'));
  }
  if(r.type==='verification'&&r.plan){
   const h=C.hysteresis(r);
   root.append(section('Hysterese','Vergleich identischer Prüfpunkte bei steigender und fallender Richtung.'));
   if(!h.pairs.length)root.append(el('p','Keine vollständigen Hysterese-Messpaare.','ar-muted'));
   for(const point of h.pairs.slice(0,40))
    root.append(el('div',point.axis+' · Zyklus '+point.cycle+' · Referenz '+point.reference+
     ' · Δ '+num(point.delta,4)+' '+point.unit,'ar-difference'));
  }
  root.append(eventsView(r));
  const exports=el('div',null,'ar-buttons');
  const btn=el('button','Protokoll als JSON herunterladen','ar-small ar-export');
  btn.addEventListener('click',()=>download(r).catch(e=>note(e.message,true)));
  const csv=el('button','CSV herunterladen','ar-small ar-export');
  csv.addEventListener('click',()=>download(r,'csv').catch(e=>note(e.message,true)));
  exports.append(btn,csv);
  root.append(exports);
 }
 async function compare(){
  if(S.selection.length!==2)return;
  const [a,b]=S.selection.map(id=>S.records.find(x=>x.id===id));
  if(!a||!b)return;
  S.showDetails=null;const token=++S.detailsToken;renderList();
  const root=$('archiveDetails');root.replaceChildren(section('Vergleich wird geladen …'));
  let ar,br;
  try{[ar,br]=await Promise.all([rowsFor(a),rowsFor(b)])}
  catch(e){if(token===S.detailsToken)root.replaceChildren(section('Vergleich nicht möglich',e.message));return}
  if(token!==S.detailsToken)return;
  const info=ANALYSIS.compare(a,b,ar,br);
  root.replaceChildren(section('Direktvergleich','Zwei Protokolle nebeneinander prüfen.'));
  if(!info.identicalUID)root.append(el('p',
   'Unterschiedliche Chip-UIDs: Messergebnisse nur bei vergleichbaren Bedingungen beurteilen.','ar-warning'));
  const cols=el('div',null,'ar-compare-cols');
  for(const [record,side] of [[a,info.left],[b,info.right]]){
   const col=el('div',null,'ar-compare-col');
   col.append(el('h3',side.title),
    ...(side.dutName?[el('p','DUT: '+side.dutName,'ar-dut-line')]:[]),
    el('p',when(side.startedAt)+' · '+side.statusLabel,'ar-muted'),
    outcome(side),facts(side));
   if(side.trend)col.append(section('DSP_S-Verlauf'),chart(side.trend));
   cols.append(col);
  }
  root.append(cols);
  root.append(section('Ergebnisunterschiede','Differenz: rechter Mittelwert minus linker Mittelwert.'));
  if(info.metrics){
   const diff=el('div',null,'ar-diff-table');
   diff.append(el('div','Kanal                 Datei A       Datei B       Differenz','ar-diff-header'));
   for(const metric of info.metrics){
    const row=el('div',null,'ar-diff-row');
    row.append(el('strong',metric.key),el('span',num(metric.left?.mean,3)),
     el('span',num(metric.right?.mean,3)),
     el('strong',metric.delta==null?'Nicht vergleichbar':
      (metric.delta>=0?'+':'')+num(metric.delta,3)+' Digits'));
    diff.append(row);
   }
   root.append(diff);
  }else{
   const diff=el('div',null,'ar-diff-row');
   for(const k of ['measurementPoints','errors','rawSamples','durationMs']){
    const val=k==='durationMs'?time(info.left[k])+' / '+time(info.right[k]):
     num(info.left[k],0)+' / '+num(info.right[k],0);
    diff.append(el('span',k+' · '+val));
   }
   root.append(diff);
  }
  root.append(section('NVM-Differenzen'));
  const changes=info.nvmChanges;
  if(changes===null)root.append(el('p','Mindestens ein vollständiges NVM-Abbild fehlt.','ar-muted'));
  else if(!changes.length)root.append(el('p','Keine Änderungen in den 64 NVM-Wörtern.','ar-muted'));
  else{
   root.append(el('p',changes.length+' NVM-Wörter unterscheiden sich.','ar-warning'));
   const list=el('div',null,'ar-nvm-diff');
   for(const p of changes)list.append(el('div','Wort '+p.index+' · 0x'+
    p.before.toString(16).padStart(4,'0')+' → 0x'+p.after.toString(16).padStart(4,'0'),
    'ar-difference'));root.append(list);
  }
 }

 const UNIT_TO_BAR={bar:1,mbar:0.001,kPa:0.01,MPa:10,psi:0.0689475729318};
 const pFmt=n=>String(Number(Number(n).toPrecision(11)));
 function calRange(){
  const min=Number($('arCalMin').value),max=Number($('arCalMax').value),unit=$('arPressureUnit').value;
  if(!UNIT_TO_BAR[unit]||!$('arCalMin').value.trim()||!$('arCalMax').value.trim()||
    !Number.isFinite(min)||!Number.isFinite(max)||max<=min)
   throw Error('Bitte einen gültigen kalibrierten Druckbereich und die Druckeinheit angeben.');
  return {min,max,unit,span:max-min};
 }

 function physicalRangeMatches(cfg,live){
  if(!live||!UNIT_TO_BAR[live.unit]||!UNIT_TO_BAR[cfg.pressureUnit]||
    !Number.isFinite(live.min)||!Number.isFinite(live.max))return false;
  const source=UNIT_TO_BAR[live.unit],target=UNIT_TO_BAR[cfg.pressureUnit];
  const eps=Math.max(1e-9,Math.abs(cfg.pressureSpan*target)*1e-7);
  return Math.abs(live.min*source-cfg.calibrationMin*target)<=eps&&
   Math.abs(live.max*source-cfg.calibrationMax*target)<=eps;
 }
 function sensorRangeMatches(cfg){
  const live=bridge()?.digitalRange?.();
  return ['ram','profile'].includes(live?.kind)&&physicalRangeMatches(cfg,live);
 }
 function characterizationMode(){return $('arPurpose')?.value==='characterization'}
 function extendedRawMode(){return characterizationMode()||$('arExtendedRaw')?.checked===true}

 // One shared planner and acquisition pipeline. Automation only supplies the
 // verified bench references and advances the existing verification steps.
 function dpiVerificationWindow(spanBar,percent,addressed){
  const requested=spanBar*percent/100;
  return {requested,effective:addressed?Math.max(requested,0.001):requested,limited:addressed&&requested<0.001-1e-12};
 }
 function refreshAutoPressureWindow(){
  if(!$('arAutoWindowHint'))return;
  const mode=$('arMode').value,addressed=$('arAutoDevice').value==='dpi'&&$('arAutoProtocol').value==='addressed';
  const span=(Number($('arCalMax').value)-Number($('arCalMin').value))*UNIT_TO_BAR[$('arPressureUnit').value],pct=Number($('arAutoPTol').value);
  if(mode==='temperature'||!Number.isFinite(span)||span<=0||!Number.isFinite(pct)||pct<=0){text('arAutoWindowHint','');return}
  const w=dpiVerificationWindow(span,pct,addressed),fmt=n=>String(Number(n.toPrecision(7)));
  text('arAutoWindowHint','Wirksames Druck-Stabilitätsfenster: ± '+fmt(w.effective*1000)+' mbar ('+fmt(w.effective/span*100)+' % FS).'+(w.limited?' DPI Addressed: Mindestfenster 1 mbar; die eingestellte Prüftoleranz bleibt unverändert.':''));
 }
 function availableVerificationModes(beta){
  return ['pressure','temperature','combined'].filter(mode=>beta?.task('verify',mode));
 }
 function chooseVerificationMode(mode,available){
  return available.includes(mode)?mode:available[0]||null;
 }
 function verificationBusyReason(){
  if(window.ELMOS_AUTO_RUN?.isBusy?.())return 'Automatischer Sensorabgleich läuft oder wartet auf Abschluss.';
  if(window.ELMOS_AUTO_TEST?.isBusy?.())return 'Automatisches Test / Logging läuft.';
  if(window.ELMOS_CLIMATE?.isBusy?.())return 'CTS-Automatisierung läuft oder ihr Dialog ist noch geöffnet.';
  if(window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.())return 'Automatische AFE-Optimierung läuft.';
  if(window.ELMOS_TEST_LOGGER?.isBusy?.())return 'Testaufzeichnung läuft.';
  if(window.ELMOS_BETA?.otherBusy('verification'))return 'Ein anderer automatischer Vorgang ist aktiv.';
  return '';
 }
 function mountVerificationAutomation(){
  if(!window.ELMOS_BETA?.taskAvailable('verify'))return;
  const head=$('arPlanner').querySelector('.ar-wizard-head');
  const toggle=el('button','Modus: Manuell');toggle.id='arAutoToggle';toggle.type='button';toggle.setAttribute('aria-pressed','false');head.append(toggle);
  const box=el('details',null,'ar-more');box.id='arAutoSetup';box.hidden=true;
  box.innerHTML='<summary>Automatik · Prüfstand und Stabilität</summary>'+
   '<div id="arAutoPressureSetup"><div class="ar-grid"><label>Druckregler<select id="arAutoDevice"><option value="dpi">DPI 520</option><option value="pace">PACE 5000 / 6000</option></select></label><label>DPI-Protokoll<select id="arAutoProtocol"><option value="addressed">Addressed</option><option value="direct">Direct</option></select></label><label>Druckstabilität (% FS)<input id="arAutoPTol" type="number" value="0.02" min="0.001" max="1" step="any"></label><label>Stabilitätsdauer (s)<input id="arAutoPHold" type="number" value="2" min="1" max="60"></label><label>Timeout Druck (s)<input id="arAutoPTimeout" type="number" value="60" min="10" max="600"></label></div>'+
   '<details><summary>Serielle Druckregler-Einstellungen</summary><div class="ar-grid"><label>Baudrate<input id="arAutoBaud" type="number" value="9600"></label><label>Datenbits<select id="arAutoBits"><option>7</option><option selected>8</option></select></label><label>Parität<select id="arAutoParity"><option value="odd">Ungerade</option><option value="none">Keine</option><option value="even">Gerade</option></select></label><label>Stopbits<select id="arAutoStopBits"><option>1</option><option>2</option></select></label><label>Flusskontrolle<select id="arAutoFlow"><option value="none">Keine</option><option value="hardware">RTS/CTS</option></select></label><label>PACE Terminator<select id="arAutoTerm"><option value="lf">LF</option><option value="cr">CR</option><option value="crlf">CR/LF</option></select></label></div></details>'+
   '<button type="button" id="arAutoPickPressure">Druckregler verbinden</button> <small id="arAutoPressurePort">Nicht gewählt</small></div>'+
   '<div id="arAutoCtsSetup"><div class="ar-grid"><label>CTS Adresse<input id="arAutoAddress" type="number" min="1" max="32" value="1"></label><label>Temperaturkanal<input id="arAutoChannel" type="number" min="0" max="9" value="0"></label><label>Bestätigte Untergrenze (°C)<input id="arAutoTMin" type="number" value="0" step="0.1"></label><label>Bestätigte Obergrenze (°C)<input id="arAutoTMax" type="number" value="85" step="0.1"></label><label>Temperaturstabilität (°C)<input id="arAutoTTol" type="number" value="0.5" min="0.1" max="5" step="0.1"></label><label>Stabilitätsdauer (s)<input id="arAutoTHold" type="number" value="60" min="1" max="3600"></label><label>Durchwärmzeit (s)<input id="arAutoSoak" type="number" value="900" min="0" max="7200"></label><label>Timeout Temperatur (s)<input id="arAutoTTimeout" type="number" value="7200" min="60" max="86400"></label></div>'+
   '<button type="button" id="arAutoPickCTS">CTS verbinden</button> <small id="arAutoCtsPort">Nicht gewählt</small><label class="ar-check"><input id="arAutoLegacy" type="checkbox"> CTS ohne auslesbare Gerätegrenzen: lokale Grenzwerte geprüft</label><label class="ar-check"><input id="arAutoAdopt" type="checkbox"> Laufenden manuellen CTS-Betrieb übernehmen</label></div>'+
   '<label class="ar-check"><input id="arAutoSafe" type="checkbox"> Prüfplatz, Prüflingsgrenzen und sichere Druckentlastung / Abschaltung geprüft.</label><p class="ar-inline-tip" id="arAutoHint"></p>';
  $('arMode').closest('label').after(box);
  const windowHint=el('p',null,'ar-inline-tip');windowHint.id='arAutoWindowHint';$('arAutoPressurePort').after(windowHint);
  for(const id of ['arCalMin','arCalMax','arPressureUnit','arAutoPTol','arAutoDevice','arAutoProtocol','arMode'])for(const type of ['input','change'])$(id).addEventListener(type,refreshAutoPressureWindow);
  for(const id of ['arAutoPressureSetup','arAutoCtsSetup']){const parent=$(id),advanced=el('details',null,'ar-more');advanced.append(el('summary',id==='arAutoPressureSetup'?'Druckregler · weitere Einstellungen':'CTS · weitere Einstellungen'));const grid=parent.querySelector('.ar-grid');parent.append(advanced);advanced.append(grid);if(id==='arAutoPressureSetup'){const serial=parent.querySelector(':scope > details:not(.ar-more)');if(serial)advanced.append(serial)}else{for(const field of ['arAutoLegacy','arAutoAdopt'])advanced.append($(field).closest('label'))}}
  $('arPlanner').addEventListener('input',e=>{if(e.target!==$('arAutoSafe'))$('arAutoSafe').checked=false});
  const status=el('p','', 'ar-inline-tip');status.id='arAutoStatus';status.hidden=true;status.setAttribute('role','status');status.setAttribute('aria-live','polite');$('arActiveState').after(status);
  const style=el('style');style.textContent='#arAutoToggle{margin-left:auto;white-space:nowrap}#arAutoToggle[aria-pressed="true"]{border-color:var(--blue);color:var(--blue)}#arAutoSetup[hidden],#arAutoStatus[hidden],#arAutoPressureSetup[hidden],#arAutoCtsSetup[hidden]{display:none!important}#archiveWorkspace #arActive .ar-wizard-card.ar-auto-running{outline:3px solid #287de2;outline-offset:2px;border-color:#287de2!important;animation:ar-auto-pulse 1.8s ease-in-out infinite!important}#archiveWorkspace #arAutoStatus{font-weight:600;color:#287de2}#archiveWorkspace #arMeasuredValue.ar-auto-reading{border-color:#287de2}#archiveWorkspace #arMeasuredValue.ar-auto-reading .ar-measured-label{color:#287de2}@keyframes ar-auto-pulse{0%,100%{outline-color:rgba(40,125,226,.6);box-shadow:0 0 0 2px rgba(40,125,226,.10),0 0 5px rgba(40,125,226,.12)}50%{outline-color:#087bff;box-shadow:0 0 0 7px rgba(40,125,226,.28),0 0 26px rgba(40,125,226,.48)}}@media(prefers-reduced-motion:reduce){#archiveWorkspace #arActive .ar-wizard-card.ar-auto-running{animation:none!important;outline-color:#287de2}}';document.head.append(style);
  window.ELMOS_BETA.filterDevices($('arAutoDevice'));
  if($('arAutoDevice').value!=='dpi')$('arAutoParity').value='none';
  const modeSelect=$('arMode'),baseOptions=Array.from(modeSelect.options).map(o=>({value:o.value,label:o.textContent}));
  const available=availableVerificationModes(window.ELMOS_BETA);
  let manualSelection=modeSelect.value,switchedAxis=false;
  const syncOptions=()=>{
   const before=modeSelect.value;
   const allowed=autoMode?available:baseOptions.map(o=>o.value);
   const signature=allowed.join(',');
   if(modeSelect.dataset.automationOptions!==signature){
    modeSelect.replaceChildren(...baseOptions.filter(o=>allowed.includes(o.value)).map(o=>{const option=el('option',o.label);option.value=o.value;return option}));
    modeSelect.dataset.automationOptions=signature;
   }
   const requested=!autoMode&&switchedAxis?manualSelection:before;
   const selected=chooseVerificationMode(requested,allowed);
   if(selected)modeSelect.value=selected;
   if(autoMode&&selected!==before)switchedAxis=true;
   if(!autoMode)switchedAxis=false;
   if(modeSelect.value!==before){modeUI();preview();$('arMode').dispatchEvent(new Event('change'));}
  };
  const sync=()=>{
   syncOptions();
   const mode=modeSelect.value;
   toggle.textContent=autoMode?'Modus: Automatisch':'Modus: Manuell';toggle.setAttribute('aria-pressed',String(autoMode));
   box.hidden=!autoMode; $('arAutoPressureSetup').hidden=mode==='temperature';$('arAutoCtsSetup').hidden=mode==='pressure';refreshAutoPressureWindow();
   $('arAutoProtocol').closest('label').hidden=$('arAutoDevice').value!=='dpi';
   const availability=available.length===3?'': ' Automatisch verfügbar: '+baseOptions.filter(o=>available.includes(o.value)).map(o=>o.label).join(', ')+'. Weitere Prüfarten bei Bedarf unter Einstellungen / Experimentelle Funktionen aktivieren.';
   text('arAutoHint',(mode==='temperature'?'CTS fährt die Temperaturpunkte an. Den konstanten Referenzdruck manuell sicherstellen.':'Die gewählten Prüfpunkte werden automatisch angefahren.')+availability);
   const intro=$('arPlanner').querySelector('.ar-plan-setup > section:last-child');
   const tips=intro?.querySelectorAll(':scope > .ar-inline-tip');if(tips?.length>=2){tips[0].textContent=autoMode?'1. Prüfgeräte verbinden und Prüfplan kontrollieren.':'1. Stelle Druck und Temperatur am Prüfstand ein.';tips[1].textContent=autoMode?'2. Automatik fährt die Punkte an, wartet auf Stabilität und misst.':'2. Wenn die Bedingungen stabil sind, nimm den Prüfpunkt auf.'}
   const foot=intro?.querySelector(':scope > .ar-muted-explain');if(foot)foot.textContent=autoMode?'Nachmessung ohne Änderung von AFE, DSP oder NVM.':'Druckkalibrator und Klimakammer werden nicht automatisch gesteuert. Die Sollwerte müssen manuell eingestellt werden.';
  };
  toggle.onclick=()=>{if(autoBusy||S.record)return;if(!autoMode){manualSelection=modeSelect.value;switchedAxis=false}autoMode=!autoMode;box.open=autoMode;sync();if(autoMode&&!autoPorts.pressure&&$('arAutoDevice').value==='dpi')void restoreAutoPressure()};
  $('arMode').addEventListener('change',()=>{$('arAutoSafe').checked=false;sync()});
  $('arAutoDevice').addEventListener('change',()=>{autoPorts.pressure=null;autoPorts.pressureIdentity=null;text('arAutoPressurePort','Nicht gewählt');$('arAutoParity').value=$('arAutoDevice').value==='dpi'&&$('arAutoProtocol').value==='addressed'?'odd':'none';$('arAutoSafe').checked=false;sync()});
  $('arAutoProtocol').addEventListener('change',()=>{$('arAutoParity').value=$('arAutoProtocol').value==='addressed'?'odd':'none';$('arAutoSafe').checked=false});
  $('arAutoPickPressure').onclick=()=>pickAutoPort('pressure');
  $('arAutoPickCTS').onclick=()=>pickAutoPort('cts');
  $('arAutoSafe').addEventListener('input',e=>e.stopPropagation());
  sync();
 }
 async function restoreAutoPressure(){
  try{const remembered=await window.ELMOS_AUTO_CAL?.restoreDpi?.();if(!remembered||!autoMode||autoBusy||autoPorts.pressure||$('arAutoDevice').value!=='dpi')return;
   autoPorts.pressure=remembered.port;autoPorts.pressureIdentity=remembered.identity||null;const p=remembered.settings||{};
   for(const [id,v] of Object.entries({arAutoBaud:p.baudRate,arAutoBits:p.dataBits,arAutoParity:p.parity,arAutoStopBits:p.stopBits,arAutoFlow:p.flowControl}))if(v!=null)$(id).value=String(v);
   text('arAutoPressurePort','DPI-Anschluss vorgemerkt · Geräteprüfung beim Start');$('arAutoSafe').checked=false;
  }catch(_){}
 }
 async function pickAutoPort(role){
  if(autoBusy||S.record)return;
  try{
   if(!navigator.serial||!window.isSecureContext)throw Error('Web Serial über HTTPS benötigt');
   const port=await navigator.serial.requestPort();
   if(port===autoPorts[role==='cts'?'pressure':'cts'])throw Error('Druckregler und CTS benötigen getrennte Ports.');
   window.ELMOS_AUTO_CAL.reservePressurePort(port);autoPorts[role]=port;if(role==='pressure')autoPorts.pressureIdentity=null;
   if(role==='cts'){try{const saved=JSON.parse(localStorage.getItem('elmos-cts-verified-connection-v1')||'null'),i=port.getInfo?.();if(saved?.config?.mode==='RS-232'&&saved.config.baudRate===19200&&saved.config.parity==='odd'&&saved.config.stopBits===1&&saved.config.signalProfile==null&&i?.usbVendorId===saved.port?.usbVendorId&&i?.usbProductId===saved.port?.usbProductId&&Number.isInteger(saved.config.address)&&saved.config.address>=1&&saved.config.address<=32)$('arAutoAddress').value=String(saved.config.address)}catch(_){}}
   text(role==='cts'?'arAutoCtsPort':'arAutoPressurePort','Anschluss gewählt · Geräteprüfung beim Start');$('arAutoSafe').checked=false;
  }catch(e){note(e.message,true)}
 }
 function automationOptions(){
  validatePlannerInputs();preview();const plan=S.draft;if(!plan)throw Error('Prüfplan ungültig.');
  const mode=plan.mode,hasP=mode!=='temperature',hasT=mode!=='pressure',range=calRange(),factor=UNIT_TO_BAR[range.unit];
  const get=id=>{const v=$(id).value.trim();return v===''?NaN:Number(v)};
  const bounded=(id,min,max,integer=false)=>{const n=get(id);if(!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n)))throw Error('Ungültige Einstellung: '+$(id).closest('label').firstChild.textContent);return n};
  if(!window.ELMOS_BETA.task('verify',mode))throw Error(mode==='pressure'?'Automatische Druck-Nachmessung und DPI/PACE in den experimentellen Funktionen aktivieren.':mode==='temperature'?'Automatische Temperatur-Nachmessung und CTS in den experimentellen Funktionen aktivieren.':'Für die kombinierte Nachmessung CTS, DPI/PACE und Temperatur- / kombinierte Nachmessung aktivieren.');
  const blocker=verificationBusyReason();if(blocker)throw Error(blocker);
  if(!$('arAutoSafe').checked)throw Error('Prüfplatz und sichere Gerätegrenzen bestätigen.');
  const session=window.ELMOS_GUIDED_API?.autoSession?.();if(!session?.chip||!session.uid||session.demo||window.ELMOS_GUIDED_API?.state?.()?.connectionBusy)throw Error('Freien realen Sensor verbinden.');
  const o={mode,hasP,hasT,factor,session,pressurePort:autoPorts.pressure,pressureIdentity:autoPorts.pressureIdentity,ctsPort:autoPorts.cts,device:$('arAutoDevice').value,source:[],range};
  if(!Number.isInteger(Number($('arSamples').value))||Number($('arSamples').value)<1||Number($('arSamples').value)>100)throw Error('Samples pro Versuch: 1 bis 100.');
  if(hasP){
   if(!o.pressurePort||!window.ELMOS_PRESSURE||!window.ELMOS_BETA.device(o.device))throw Error('Druckregler zuerst verbinden.');
   if($('arReferenceKind').value!=='gauge'||$('arSensorType').value!=='gauge'||Math.abs(range.min)>1e-12)throw Error('Automatik unterstützt Druckprüfungen ab 0 bar relativ; andere Druckbereiche manuell prüfen.');
   o.maximum=range.max*factor;o.pTolPct=bounded('arAutoPTol',0.001,1);o.pHold=bounded('arAutoPHold',1,60)*1000;o.pTimeout=bounded('arAutoPTimeout',10,600)*1000;
   if(!Number.isFinite(o.maximum)||o.maximum<=0||plan.steps.some(p=>!Number.isFinite(p.pressure)||p.pressure*factor<0||p.pressure*factor>o.maximum+1e-10))throw Error('Druckpunkte ausserhalb des bestätigten Prüflingsbereichs.');
   o.addressed=o.device==='dpi'&&$('arAutoProtocol').value==='addressed';
   const w=dpiVerificationWindow(o.maximum,o.pTolPct,o.addressed);o.pTol=w.effective;o.requestedPTol=w.requested;refreshAutoPressureWindow();
   if(o.addressed&&(typeof window.ELMOS_DPI_AUTO!=='function'||typeof window.ELMOS_DPI_ADDRESSED?.ReadOnly!=='function'))throw Error('DPI Addressed Treiber nicht geladen. Seite aktualisieren und Beta-Gerätefreigabe prüfen.');
   if(o.addressed){const invalid=plan.steps.find(p=>Math.abs(p.pressure*factor*1000-Math.round(p.pressure*factor*1000))>1e-6);if(invalid)throw Error('Prüfpunkt '+(invalid.index+1)+': '+invalid.pressure+' '+range.unit+' liegt nicht auf der DPI-Sollwertauflösung von 1 mbar. Druckreihe anpassen; Sollwerte werden nicht automatisch gerundet.');}
   o.serial={baudRate:bounded('arAutoBaud',1200,115200,true),dataBits:get('arAutoBits'),parity:$('arAutoParity').value,stopBits:get('arAutoStopBits'),flowControl:$('arAutoFlow').value};
   o.term=$('arAutoTerm').value==='cr'?'\r':$('arAutoTerm').value==='crlf'?'\r\n':'\n';o.source.push(o.device==='dpi'?'DPI 520':'PACE');
  }
  if(hasT){
   if(!o.ctsPort||!window.ELMOS_CTS)throw Error('CTS zuerst verbinden.');
   if(hasP&&o.ctsPort===o.pressurePort)throw Error('Getrennte USB-Ports für CTS und Druckregler erforderlich.');
   o.address=bounded('arAutoAddress',1,32,true);o.channel=bounded('arAutoChannel',0,9,true);
   o.min=bounded('arAutoTMin',-40,125);o.max=bounded('arAutoTMax',-40,125);
   if(o.min>=o.max||plan.steps.some(p=>!Number.isFinite(p.temperature)||p.temperature<o.min||p.temperature>o.max||Math.abs(p.temperature*10-Math.round(p.temperature*10))>1e-7))throw Error('Temperaturpunkte ausserhalb der bestätigten CTS-Grenzen / 0.1 °C Auflösung.');
   o.tTol=bounded('arAutoTTol',0.1,5);o.tHold=bounded('arAutoTHold',1,3600)*1000;o.soak=bounded('arAutoSoak',0,7200)*1000;o.tTimeout=bounded('arAutoTTimeout',60,86400)*1000;
   o.legacy=$('arAutoLegacy').checked;o.adopt=$('arAutoAdopt').checked;o.source.push('CTS');
  }
  for(const p of [hasP?o.pressurePort:null,hasT?o.ctsPort:null].filter(Boolean))if(window.ELMOS_GUIDED_API?.isSensorPort?.(p)||p.readable||p.writable)throw Error('Prüfgeräte-Port belegt oder Sensoradapter gewählt.');
  return o;
 }
 function automaticReadingState(record,phase){
  const labels={prepare:'Prüfstand vorbereiten …',pressure:'Druck wird angefahren …',pressureStable:'Druckstabilität prüfen …',temperature:'Temperatur wird angefahren …',temperatureStable:'Temperatur stabilisieren …',capture:'Messung läuft …',shutdown:'Prüfstand sicher beenden …'};
  const status=labels[phase]||labels.prepare;
  const event=(record?.events||[]).slice().reverse().find(e=>e.kind==='measurement'&&e.data?.sample);
  const entry=event?.data||null;
  return {status,entry,point:Number.isInteger(entry?.stepIndex)?entry.stepIndex+1:null};
 }
 function renderAutomaticReading(){
  const card=$('arMeasuredValue'),record=S.record;
  if(!card||!record||!autoBusy||record.type!=='verification')return;
  const state=automaticReadingState(record,autoPhase);
  card.className='ar-measured-value ar-auto-reading';
  text('arMeasuredNumber',state.entry?capturedValue(state.entry,record.plan.mode):state.status);
  const label=card.querySelector('.ar-measured-label');
  if(label)label.textContent=state.entry?'Letzter erfasster Sensorwert':'Messstatus';
  text('arMeasuredContext',state.entry?(state.point!==null?'Prüfpunkt '+state.point+' · ':'')+'Gespeicherter Messwert · '+state.status:'Der erste Sensorwert erscheint nach der Messwertaufnahme.');
  text('arAttemptNote',state.status);
  text('arEvaluationHint',record.verificationConfig?.characterization?'ADC-Rohdaten werden automatisch erfasst.':record.verificationConfig?.toleranceEnabled?'Die Prüftoleranz wird nach der Messwertaufnahme ausgewertet.':'Messwerte und Abweichungen werden ohne Toleranzbewertung erfasst.');
 }
 function autoStatus(message,phase){
  if(phase)autoPhase=phase;
  text('arAutoStatus',message);note(message);renderAutomaticReading();
 }
 function syncAutoActive(){
  const status=$('arAutoStatus');if(!status)return;
  status.hidden=!autoBusy;
  $('arMeasureControls').closest('.ar-wizard-card').classList.toggle('ar-auto-running',autoBusy&&S.record?.type==='verification');
  const manualBar=$('arMeasureControls').querySelector('.ar-point-actionbar');if(manualBar)manualBar.hidden=autoBusy;
  $('arMeasure').hidden=autoBusy;
  if(autoBusy)renderAutomaticReading();
  for(const id of ['arMeasure','arPrevious','arNext','arEndVerification','arRefPressure','arRefTemp','arSaveCurrent'])if(autoBusy)$(id).disabled=true;
  $('arRefPressure').readOnly=autoBusy;$('arRefTemp').readOnly=autoBusy;
  $('arRefPressure').disabled=autoBusy;$('arRefTemp').disabled=autoBusy;$('arSaveCurrent').disabled=autoBusy;
  $('arEvaluationSettings').inert=autoBusy;
  $('arAbort').textContent=autoBusy?(autoCancel?'Wird sicher beendet …':'Automatik abbrechen'):'Abbrechen und archivieren';
  $('arAbort').disabled=autoBusy&&autoCancel;
  const intro=$('arMeasureControls').querySelector('.ar-measure-intro');if(intro)intro.textContent=autoBusy?'Prüfpunkt wird automatisch angefahren, stabilisiert und aufgenommen.':'Stelle den Prüfdruck am Kalibrator ein und starte die Messung, sobald die Bedingungen stabil sind.';
 }
 async function runVerificationAutomation(){
  if(autoBusy||S.record)return;
  const o=automationOptions(),b=bridge(),pApi=window.ELMOS_PRESSURE,tApi=window.ELMOS_CTS;
  let pressure,cts,pIO,tIO,leased=false,r=null,error=null,cleanup=[],lastT=null,finished=false;
  autoBusy=true;autoCancel=false;autoPhase='prepare';$('arPlanner').inert=true;$('arStart').disabled=true;$('arAutoToggle').disabled=true;
  const check=()=>{const now=window.ELMOS_GUIDED_API?.autoSession?.();if(autoCancel)throw Error('Abbruch angefordert');if(!now?.chip||now.uid!==o.session.uid||now.session!==o.session.session)throw Error('Sensorverbindung geändert');if(r&&(S.record!==r||r.status!=='running'))throw Error('Archivprotokoll unterbrochen');};
  const zero=async()=>{if(!pressure?.verified)return;const v=await pressure.vent(o.pTimeout,o.pTol);if(!Number.isFinite(v.bar)||Math.abs(v.bar)>o.pTol)throw Error('Druckfreiheit nicht bestätigt');if(pressure.preparePassiveZero)await pressure.preparePassiveZero(o.pTol);return v};
  const readP=async target=>{check();const v=await pressure.read();if(!v.inLimits||!Number.isFinite(v.bar)||Math.abs(v.bar-target)>o.pTol||v.bar< -o.pTol||v.bar>o.maximum+o.pTol)throw Error('Druck nicht stabil: '+v.bar);return v};
  const readT=async target=>{check();const v=await cts.read();if(!v.running||!tApi.matchesTarget(v.setpoint,target)||!Number.isFinite(v.c)||Math.abs(v.c-target)>o.tTol)throw Error('CTS Temperatur nicht stabil: '+v.c);return v};
  try{
   autoStatus('Prüfprotokoll vorbereiten …');await startVerification();r=S.record;if(!r||r.type!=='verification'||r.status!=='running')throw Error('Prüfprotokoll nicht bereit.');
   r.verificationConfig.automatic=true;r.verificationConfig.samples=Number($('arSamples').value);r.verificationConfig.referenceSource=o.source.join(' + ');r.verificationConfig.automation={mode:o.mode,pressureToleranceBar:o.pTol??null,requestedPressureToleranceBar:o.requestedPTol??null,requestedPressureTolerancePercent:o.pTolPct??null,pressureHoldMs:o.pHold??null,temperatureToleranceC:o.tTol??null,temperatureHoldMs:o.tHold??null,soakMs:o.soak??null};
   $('arReferenceSource').value=o.source.join(' + ')+(o.mode==='temperature'?' / konstanter Referenzdruck manuell':'');
   const ref=b.measurementReference();if(!ref||ref.uid!==o.session.uid||ref.session!==o.session.session)throw Error('Sensorreferenz nicht bestätigt.');
   await b.startTelemetry();leased=true;check();
   autoLease={session:o.session,reference:ref,check,after:null};
   if(o.hasP){autoStatus('Druckregler identifizieren …');pIO=new pApi.Transport(o.pressurePort,o.serial,()=>{});await pIO.open({addressedStartup:o.addressed});pressure=o.addressed?new window.ELMOS_DPI_AUTO(pIO,window.ELMOS_DPI_ADDRESSED.ReadOnly,pApi):o.device==='pace'?new pApi.Pace(pIO,o.term):new pApi.Dpi(pIO);const id=await pressure.init(o.maximum);check();if(o.pressureIdentity&&String(id.id).trim()!==String(o.pressureIdentity).trim())throw Error('DPI-Identität geändert; Anschluss manuell neu wählen.');await event('automatic_pressure_controller',id);text('arAutoPressurePort','Gerät erkannt: '+id.id);await zero();if(o.addressed)window.ELMOS_AUTO_CAL.rememberDpi(o.pressurePort,o.serial,id.id)}
   if(o.hasT){autoStatus('CTS identifizieren …');tIO=new tApi.Serial(o.ctsPort,o.address,()=>{});await tIO.open();cts=new tApi.CTS(tIO,{channel:o.channel,min:o.min,max:o.max,allowLegacyLimits:o.legacy,allowManualRunning:o.adopt,check});const id=await cts.init();check();await event('automatic_cts_controller',id)}
   while(S.step<r.plan.steps.length){
    check();const index=S.step,step=r.plan.steps[index],target=step.pressure*o.factor;
    renderStep();syncAutoActive();
    if(cts&&lastT!==step.temperature){
     if(pressure)await zero();check();autoStatus('Punkt '+(index+1)+' · CTS '+step.temperature+' °C anfahren und durchwärmen','temperature');
     await cts.setTemperature(step.temperature);
     await tApi.stable(cts,step.temperature,{tolerance:o.tTol,holdMs:o.tHold,soakMs:o.soak,timeoutMs:o.tTimeout,check,onRead:async v=>{autoStatus('Punkt '+(index+1)+' · Temperatur '+v.c+' / '+step.temperature+' °C','temperatureStable');if(pressure){const x=await pressure.read();if(!Number.isFinite(x.bar)||Math.abs(x.bar)>o.pTol)throw Error('Druck während Temperaturänderung nicht entlastet')}}});lastT=step.temperature;
    }
    if(pressure){check();autoStatus('Punkt '+(index+1)+' · Druck '+target+' bar anfahren','pressure');await pressure.setPressure(target);await pApi.stable(pressure,target,{tolerance:o.pTol,holdMs:o.pHold,timeoutMs:o.pTimeout,maximum:o.maximum,abort:()=>{check();return false},onRead:v=>autoStatus('Punkt '+(index+1)+' · Druck '+v.bar+' / '+target+' bar','pressureStable')})}
    const beforeP=pressure?await readP(target):null,beforeT=cts?await readT(step.temperature):null;check();
    if(beforeP)$('arRefPressure').value=String(beforeP.bar/o.factor);
    if(beforeT)$('arRefTemp').value=String(beforeT.c);
    autoLease.after=async()=>{check();const afterP=pressure?await readP(target):null,afterT=cts?await readT(step.temperature):null;
     if(beforeP&&Math.abs(afterP.bar-beforeP.bar)>o.pTol||beforeT&&Math.abs(afterT.c-beforeT.c)>o.tTol)throw Error('Referenz während der Aufnahme verändert');
     return {beforePressure:beforeP,afterPressure:afterP,beforeTemperature:beforeT,afterTemperature:afterT};
    };
    autoStatus('Punkt '+(index+1)+' / '+r.plan.steps.length+' · Messpunkt aufnehmen …','capture');
    await measure();check();if(S.step!==index+1)throw Error(S.lastError||'Messpunkt nicht gespeichert.');autoLease.after=null;
   }
  }catch(e){error=e;if(!r&&S.record?.type==='verification')r=S.record;if(r&&S.record===r)try{await event('error',{stage:'automatic_verification',message:e.message})}catch(_){}}
  finally{
   autoStatus('Prüfstand sicher entlasten / stoppen …','shutdown');
   // Cleanup deliberately bypasses cancellation but never commands an unidentified device.
   if(pressure?.verified)try{await zero()}catch(e){cleanup.push('Druckzustand unklar: '+e.message)}
   if(cts?.owned)try{await cts.stop()}catch(e){cleanup.push('CTS-Stopp nicht bestätigt: '+e.message)}
   if(pressure?.cleanup&&!cleanup.some(x=>x.startsWith('Druckzustand unklar')))try{await pressure.cleanup()}catch(e){cleanup.push('DPI-Sitzung: '+e.message)}
   if(pIO)try{await pIO.close()}catch(e){cleanup.push('Druckport: '+e.message)}
   if(tIO)try{await tIO.close()}catch(e){cleanup.push('CTS-Port: '+e.message)}
   autoLease=null;if(leased)try{b.stopTelemetry()}catch(e){cleanup.push('Sensorfreigabe: '+e.message)}
   try{
    if(r&&S.record===r){await event('automatic_verification_end',{cancelled:autoCancel,error:error?.message||null,cleanup});
     if(!error&&!cleanup.length){await endVerification();finished=!!S.finishedReview;}
     else{const saved=await finalise(autoCancel&&!cleanup.length?'aborted':'incomplete');if(saved){S.finishedReview=saved;S.photoPanels?.finished.refresh();renderActive()}}
    }
   }catch(e){cleanup.push('Archiv: '+e.message)}
   autoBusy=false;autoCancel=false;$('arPlanner').inert=false;$('arStart').disabled=false;$('arAutoToggle').disabled=false;$('arAutoSafe').checked=false;renderActive();syncAutoActive();
   if(!finished&&!error&&!cleanup.length)error=Error('Prüfprotokoll nicht vollständig abgeschlossen.');
   if(error||cleanup.length)note([error?.message,...cleanup,cleanup.length?'Prüfstand vor weiterer Verwendung unabhängig kontrollieren.':''].filter(Boolean).join(' · '),true);
   else note('Automatische Nachmessung abgeschlossen. Prüfprotokoll gespeichert; Prüfstand kontrollieren.');
  }
 }

 function addPressureUI(){
  const group=$('arPressurePathLabel').closest('.ar-grid');
  const range=el('div',null,'ar-grid');
  range.innerHTML='<label>Kalibrierter Druckbereich von<input id="arCalMin" type="number" step="any" value="0"></label>'+
   '<label>Kalibrierter Druckbereich bis<input id="arCalMax" type="number" step="any" value="10"></label>';
  group.before(range);
  const purpose=el('div',null,'ar-wizard-card');purpose.style.margin='0 0 12px';purpose.innerHTML='<label>Messaufgabe<select id="arPurpose"><option value="verification">Nachmessung / Prüfung</option><option value="characterization">Charakterisierung (Roh-ADC)</option></select></label><p id="arPurposeHint" class="ar-inline-tip"></p><label class="ar-check"><input id="arExtendedRaw" type="checkbox" checked> Rohdaten für spätere Abgleichoptimierung vollständig sichern</label><small>ADC/DSP, Referenzwerte und Register je Messpunkt. Zusätzliche Lesezeit.</small><label id="arRawLimitLabel" hidden>Max. ADC-Schwankung pro Punkt (Digits)<input id="arRawLimit" type="number" min="1" step="1" value="30"></label>'; $('arMode').closest('label').before(purpose);
  const syncPurpose=()=>{const raw=characterizationMode();$('arExtendedRaw').disabled=raw;if(raw)$('arExtendedRaw').checked=true;$('arRawLimitLabel').hidden=!extendedRawMode();$('arEnableTolerance').disabled=raw;if(raw)$('arEnableTolerance').checked=false;$('arEnableTolerance').dispatchEvent(new Event('change'));text('arPurposeHint',raw?'Unabgeglichene oder abgeglichene Sensoren · ADC_S / ADC_T erfassen, keine Toleranzbewertung.':'Ausgang prüfen, Toleranz optional. Rohdaten werden ebenfalls gespeichert.');text('arStart',raw?'Charakterisierung starten':'Nachmessung starten');range.querySelectorAll('label').forEach((l,i)=>{if(i<2)l.firstChild.textContent=(extendedRawMode()?'Produkt-Messbereich (FS) ':'Kalibrierter Druckbereich ')+(i===0?'von':'bis')});modeUI();preview()};$('arPurpose').addEventListener('change',syncPurpose);$('arExtendedRaw').addEventListener('change',syncPurpose);
  const unit=$('arPressureUnit'),label=unit.closest('label');
  label.firstChild.textContent='Druckeinheit';
  unit.querySelector('option[value="%"]')?.remove();
  const mpa=el('option','MPa');mpa.value='MPa';unit.append(mpa);range.append(label);
  const row=el('div',null,'ar-grid');
  row.innerHTML='<label>Prüfpunkte eingeben als<select id="arPressureEntryMode"><option value="percent">% der Messspanne</option>'+
   '<option value="pressure">Druck</option></select></label>';
  group.before(row);
  const hint=el('p',null,'ar-inline-tip');hint.id='arDigitalRangeHint';row.after(hint);
  const toleranceToggle=el('label',null,'ar-check');
  toleranceToggle.innerHTML='<input type="checkbox" id="arEnableTolerance"> Toleranzbewertung aktivieren (optional)';
  $('arEvaluationSettings').querySelector('.ar-grid').before(toleranceToggle);
  const toleranceHint=el('p','Ohne aktivierte Toleranz werden nur Messwerte und Abweichungen erfasst. Es gibt keinen Bestanden-/Nicht-bestanden-Entscheid.','ar-inline-tip');
  toleranceToggle.after(toleranceHint);
  $('arToleranceP').disabled=true;$('arToleranceT').disabled=true;
  $('arPressurePathLabel').firstChild.textContent='Druckreihe (hin und zurück, % der Messspanne, kommagetrennt)';
  $('arPressurePath').value='0, 25, 50, 75, 100, 75, 50, 25, 0';
  $('arPressureSpan').readOnly=true;
  $('arPressureSpan').closest('label').firstChild.textContent='Druck-Messspanne (aus Kalibrierbereich)';
  $('arFixedPressure').closest('label').firstChild.textContent='Konstanter Prüfdruck (gewählte Einheit)';
  const assessment=el('section',null,'ar-tolerance-setup');
  assessment.append(el('h3',ui('Toleranzbewertung','Tolerance assessment')),toleranceToggle);
  const limits=el('div',null,'ar-grid');
  limits.append($('arToleranceP').closest('label'),$('arToleranceT').closest('label'));
  assessment.append(limits,toleranceHint);
  hint.after(assessment);
  const summary=el('p',null,'ar-inline-tip');summary.id='arActiveToleranceSummary';
  $('arEvaluationSettings').before(summary);
  $('arPressureSpan').closest('label').hidden=true;
  const toggleLimits=()=>{
   const enabled=$('arEnableTolerance').checked,mode=$('arMode').value;
   limits.hidden=!enabled;
   $('arToleranceP').closest('label').hidden=mode==='temperature';
   $('arToleranceT').closest('label').hidden=mode==='pressure';
   $('arToleranceP').disabled=!enabled||mode==='temperature';
   $('arToleranceT').disabled=!enabled||mode==='pressure';
  };
  $('arEnableTolerance').addEventListener('change',toggleLimits);
  $('arMode').addEventListener('change',toggleLimits);
  toggleLimits();
  // Remove the now redundant free-text calibration description entirely.
  // Also remove duplicate instrument lists while keeping the remaining optional metadata permanently visible.
  // Keep the editable test-equipment field and its saved personal default.
  const optional=$('arVerificationDocumentation');
  const fixed=el('section',null,optional.className);
  fixed.id=optional.id;
  optional.querySelector('summary').replaceWith(el('h3','Weitere Protokollangaben (optional)'));
  while(optional.firstChild)fixed.append(optional.firstChild);
  optional.replaceWith(fixed);
 }
 function scaleHint(){
  if(characterizationMode()){text('arDigitalRangeHint','Produkt-Messspanne für % FS angeben. Kein bestehender Abgleich erforderlich. AFE und Temperaturquelle müssen bereits messbereit sein.');return;}
  try{
   const c=calRange();
   const ok=sensorRangeMatches({calibrationMin:c.min,calibrationMax:c.max,pressureUnit:c.unit,pressureSpan:c.span});
   const ref=bridge()?.measurementReference?.();
   const reconstructed=['standard','ram-aodo'].includes(ref?.source)&&Number.isFinite(ref?.limit)&&ref.limit>0;
   const conflict=ref?.physicalRange&&!physicalRangeMatches({calibrationMin:c.min,calibrationMax:c.max,pressureUnit:c.unit,pressureSpan:c.span},ref.physicalRange);
   text('arDigitalRangeHint',conflict?ui('Der angegebene Druckbereich widerspricht dem Sensorprofil. Bitte den Bereich korrigieren.','The entered pressure range conflicts with the sensor profile. Correct the range.'):ok?
    ui('Druckskalierung automatisch bestätigt (passende Kalibrierung oder geprüftes Sensorprofil).',
     'Pressure scaling automatically confirmed (matching calibration or verified sensor profile).'):
    reconstructed?ui('AODO-Rekonstruktion aktiv. Der angegebene Druckbereich wird für die Auswertung verwendet.','AODO reconstruction active. The entered pressure range is used for evaluation.'):
    ui('Der angegebene kalibrierte Druckbereich wird automatisch für die Auswertung verwendet.',
     'The entered calibrated pressure range is used automatically for evaluation.'));
  }catch(e){text('arDigitalRangeHint',e.message)}
 }
 function autoCalibrationRange(){
  const meta=bridge()?.meta?.();
  if(!meta?.online||!meta.uid||S.autoRangeUid===meta.uid)return;
  S.autoRangeUid=meta.uid;
  const range=bridge()?.digitalRange?.();
  if(range&&UNIT_TO_BAR[range.unit]&&Number.isFinite(range.min)&&Number.isFinite(range.max)&&range.max>range.min){
   $('arCalMin').value=pFmt(range.min);$('arCalMax').value=pFmt(range.max);
   $('arPressureUnit').value=range.unit;S.pressureUnitBefore=range.unit;
  }
  modeUI();preview();
 }
 function onUnitChange(){
  const old=S.pressureUnitBefore,next=$('arPressureUnit').value;
  S.pressureUnitBefore=next;const factor=UNIT_TO_BAR[old]/UNIT_TO_BAR[next];
  if(Number.isFinite(factor)){
   for(const id of ['arCalMin','arCalMax','arFixedPressure','arAmbientPressure']){
    const field=$(id);if(field?.value.trim()&&Number.isFinite(Number(field.value)))field.value=pFmt(Number(field.value)*factor);
   }
   if($('arPressureEntryMode').value==='pressure'){
    try{$('arPressurePath').value=C.points($('arPressurePath').value,'Druckreihe').map(v=>pFmt(v*factor)).join(', ')}catch(_){}
   }
  }
  modeUI();preview();
 }
 function onEntryChange(){
  const old=S.pressureEntryBefore;S.pressureEntryBefore=$('arPressureEntryMode').value;
  try{
   const range=calRange();
   $('arPressurePath').value=C.points($('arPressurePath').value,'Druckreihe').map(v=>
    pFmt(old==='percent'?range.min+range.span*v/100:(v-range.min)/range.span*100)).join(', ');
  }catch(_){}
  preview();
 }
 function modeUI(){
  const mode=$('arMode').value;
  const hasPressure=mode!=='temperature'||extendedRawMode();
  $('arPressurePathLabel').hidden=mode==='temperature';
  $('arTempPathLabel').hidden=mode==='pressure';
  $('arFixedPressureLabel').hidden=mode!=='temperature';
  $('arFixedTempLabel').hidden=mode!=='pressure';
  $('arPressureReferenceSettings').hidden=!hasPressure;
  $('arPressurePath').disabled=mode==='temperature';
  $('arTempPath').disabled=mode==='pressure';
  $('arFixedPressure').disabled=mode!=='temperature';
  $('arFixedTemp').disabled=mode!=='pressure';
  let tempHint=$('arOptionalTempHint');if(!tempHint){tempHint=el('small');tempHint.id='arOptionalTempHint';$('arFixedTempLabel').append(tempHint)}
  tempHint.hidden=mode!=='pressure';tempHint.textContent=extendedRawMode()?'Optional: Ohne Referenztemperatur werden alle Rohdaten gespeichert, aber diese Messpunkte sind nicht für die temperaturabhängige Abgleichoptimierung geeignet.':'Optional: Nur für die Dokumentation der Umgebungstemperatur.';
  const correction=hasPressure&&$('arSensorType').value!==$('arReferenceKind').value;
  $('arAmbientPressureLabel').hidden=!correction;
  const unit=$('arPressureUnit')?.value||'bar';
  const supported=unit!=='%';
  $('arPressureFormula').textContent=!hasPressure?'':correction?
    (supported?ui('Für diese Kombination wird der gemessene Umgebungsdruck bei der Druckauswertung '+($('arSensorType').value==='absolute'?'addiert.':'subtrahiert.'),'The measured ambient pressure is '+($('arSensorType').value==='absolute'?'added':'subtracted')+' when evaluating this pressure reference.'):
    ui('Absolutdruckkorrektur ist mit Prozent als Druckeinheit nicht möglich. Bitte eine Druckeinheit wählen.','Absolute-pressure correction cannot use % as a pressure unit. Select a pressure unit.')):
    ui('Sensortyp und Kalibrator verwenden dieselbe Druckreferenz: keine Umgebungsdruck-Korrektur erforderlich.','Sensor and calibrator use the same pressure reference: no ambient-pressure correction is required.');
 }
 function effectivePressure(reference,mode){
  const sensorType=$('arSensorType')?.value||'gauge',referenceKind=$('arReferenceKind')?.value||'gauge';
  const pressureUnit=$('arPressureUnit')?.value||'bar';
  const needAmbient=(mode!=='temperature'||extendedRawMode())&&sensorType!==referenceKind;
  const ambient=Number($('arAmbientPressure')?.value);
  if(needAmbient&&(!Number.isFinite(ambient)||ambient<=0||pressureUnit==='%'))throw Error(ui('Für diesen Sensortyp ist ein gültiger gemessener Umgebungsdruck in derselben Druckeinheit erforderlich.','A valid measured ambient pressure in the same pressure unit is required for this sensor type.'));
  const delta=needAmbient?(sensorType==='absolute'?ambient:-ambient):0;
  return {value:reference+delta,ambientPressure:needAmbient?ambient:null,pressureUnit,
   sensorType,referenceKind,correctionApplied:needAmbient,correction:delta};
 }
 function clearPlannerError(id){
  const field=$(id);if(!field)return;
  field.classList.remove('ar-invalid-input');field.removeAttribute('aria-invalid');
  field.closest('label')?.querySelectorAll('.ar-field-error').forEach(node=>node.remove());
  if(!$('archiveWorkspace')?.querySelector('.ar-invalid-input')){
   const message=$('arStartValidationStatus');
   if(message){message.hidden=true;message.textContent=''}
  }
 }
 function validatePlannerInputs(){
  const mode=$('arMode').value,errors=[];
  const add=(id,message)=>{if(!errors.some(e=>e.id===id))errors.push({id,message})};
  const validNumber=id=>{
   const field=$(id);
   return !!field&&!field.validity?.badInput&&field.value.trim()!==''&&Number.isFinite(Number(field.value));
  };
  for(const id of ['arCalMin','arCalMax'])
   if(!validNumber(id))add(id,ui('Bitte eine gültige Zahl eingeben.','Enter a valid number.'));
  if(validNumber('arCalMin')&&validNumber('arCalMax')&&
    Number($('arCalMax').value)<=Number($('arCalMin').value))
   add('arCalMax',ui('Das Bereichsende muss grösser als der Anfang sein.','Range maximum must be greater than minimum.'));
  if(mode!=='temperature'){
   try{C.points($('arPressurePath').value,'Druckreihe')}
   catch(error){add('arPressurePath',ui('Ungültige Druckreihe: Werte mit Komma, Semikolon oder Leerzeichen trennen. Der Punkt ist nur als Dezimaltrennzeichen erlaubt.','Invalid pressure series: separate values with commas, semicolons or spaces. Use the dot only for decimals.'))}
  }else if(!validNumber('arFixedPressure'))
   add('arFixedPressure',ui('Bitte einen gültigen Prüfdruck eingeben.','Enter a valid reference pressure.'));
  if(mode!=='pressure'){
   try{C.points($('arTempPath').value,'Temperaturreihe')}
   catch(error){add('arTempPath',ui('Ungültige Temperaturreihe: Werte mit Komma, Semikolon oder Leerzeichen trennen.','Invalid temperature series: separate values with commas, semicolons or spaces.'))}
  }else if($('arFixedTemp').value.trim()!==''&&!validNumber('arFixedTemp'))
   add('arFixedTemp',ui('Bitte eine gültige Temperatur eingeben.','Enter a valid temperature.'));
  const cycles=Number($('arCycles').value);
  if(!validNumber('arCycles')||!Number.isInteger(cycles)||cycles<1||cycles>30)
   add('arCycles',ui('Ganze Zahl zwischen 1 und 30 erforderlich.','Enter a whole number from 1 to 30.'));
  if((mode!=='temperature'||extendedRawMode())&&$('arSensorType').value!==$('arReferenceKind').value&&
    (!validNumber('arAmbientPressure')||Number($('arAmbientPressure').value)<=0))
   add('arAmbientPressure',ui('Gemessener Umgebungsdruck grösser als 0 erforderlich.','Measured ambient pressure greater than zero required.'));
  if(extendedRawMode()&&(!validNumber('arRawLimit')||Number($('arRawLimit').value)<=0))add('arRawLimit','Positiven ADC-Schwankungsgrenzwert eingeben.');
  if($('arEnableTolerance').checked)
   for(const id of (mode==='pressure'?['arToleranceP']:mode==='temperature'?['arToleranceT']:['arToleranceP','arToleranceT']))
    if(!validNumber(id)||Number($(id).value)<0)
     add(id,ui('Gültige Toleranz ab 0 eingeben.','Enter a valid tolerance of 0 or more.'));
  if(!errors.length){
   try{C.makePlan(config())}
   catch(error){add(mode==='temperature'?'arTempPath':'arPressurePath',error.message)}
  }
  for(const id of ['arCalMin','arCalMax','arPressurePath','arTempPath','arFixedPressure',
   'arFixedTemp','arCycles','arAmbientPressure','arToleranceP','arToleranceT','arRawLimit'])clearPlannerError(id);
  if(!errors.length)return;
  for(const {id,message} of errors){
   const field=$(id);if(!field)continue;
   field.classList.add('ar-invalid-input');field.setAttribute('aria-invalid','true');
   field.closest('label')?.append(el('small',message,'ar-field-error'));
  }
  const first=$(errors[0].id),details=first?.closest('details');
  if(details)details.open=true;
  const message=$('arStartValidationStatus');
  if(message){message.hidden=false;message.textContent=ui('Bitte die rot markierten Eingaben korrigieren.','Please correct the highlighted fields.')}
  first?.scrollIntoView?.({behavior:'smooth',block:'center'});
  first?.focus?.({preventScroll:true});
  throw Error(ui('Bitte die rot markierten Eingabefelder korrigieren.','Please correct the highlighted input fields.'));
 }
 function config(){
  return {mode:$('arMode').value,
   pressure:$('arMode').value==='temperature'?[]:($('arPressureEntryMode').value==='percent'?
    C.points($('arPressurePath').value,'Druckreihe').map(v=>{const range=calRange();return range.min+range.span*v/100}):
    C.points($('arPressurePath').value,'Druckreihe')),temperature:$('arTempPath').value,
   fixedPressure:$('arFixedPressure').value,fixedTemperature:$('arFixedTemp').value.trim(),
   cycles:$('arCycles').value};
 }
 function preview(){
  try{
   const p=C.makePlan(config());S.draft=p;
   const range=calRange();
   p.calibrationRange={min:range.min,max:range.max,unit:range.unit};
   p.pressureEntryMode=$('arPressureEntryMode').value;
   p.originalPressurePath=$('arPressurePath').value;
   $('arPressureSpan').value=pFmt(range.span);
   $('arPressurePathLabel').firstChild.textContent='Druckreihe (hin und zurück, '+(p.pressureEntryMode==='percent'?'% der Messspanne':range.unit)+', kommagetrennt)';
   text('arPlanStatus',p.steps.length+' '+ui('Prüfpunkte','verification points')+' · '+p.cycles+
    ' '+ui('Zyklen','cycles')+
    (p.mode==='temperature'?'':' · '+p.pressure.length+' '+ui('Druckstufen','pressure levels'))+
    (p.mode==='pressure'?'':' · '+p.temperature.length+' '+ui('Temperaturstufen','temperature levels'))+'.');
   const nodes=p.steps.map(s=>(s.index+1)+'. '+
    (p.mode==='temperature'?'':ui('Druck ','Pressure ')+pFmt(s.pressure)+' '+range.unit+
     (p.pressureEntryMode==='percent'?' ('+pFmt((s.pressure-range.min)/range.span*100)+' %)':'')+' · ')+
    (s.temperature===null?'':ui('Temperatur ','Temperature ')+s.temperature+' °C')+
    (p.mode==='pressure'?'': ' · '+ui('Temperatur-Richtung ','Temperature direction ')+s.temperatureDirection));
   text('arPlanPreview',nodes.join('\n'));

  }catch(e){S.draft=null;text('arPlanStatus',e.message);text('arPlanPreview','')}
  scaleHint();
 }
 const ui=(de,en)=>document.documentElement.lang==='en'?en:de;
 function spanFromPlan(plan){
  if(!plan?.steps?.length)return 0;
  const values=plan.steps.map(p=>Number(p.pressure)).filter(Number.isFinite);
  return values.length?Math.max(...values)-Math.min(...values):0;
 }
 function chartSummary(record){
  return window.ELMOS_VERIFICATION_GRAPH?.summary?.(record)||{total:0,measured:0,passed:0,failed:0,unknown:0,pending:0,data:[]};
 }
 function renderStepStrip(info){
  const strip=$('arStepStrip');
  if(!strip)return;
  strip.replaceChildren();
  const record=S.record;
  if(!record?.plan)return;
  // For very long test plans show a focused window, with navigation through Next/Previous.
  const windowSize=36;
  const start=info.data.length<=windowSize?0:Math.min(info.data.length-windowSize,Math.max(0,S.step-Math.floor(windowSize/2)));
  const visible=info.data.slice(start,start+windowSize);
  if(info.data.length>windowSize)strip.append(el('small',ui('Punkte ','Points ')+(start+1)+'–'+(start+visible.length)+' / '+info.data.length));
  for(const item of visible){
   const button=el('button',String(item.index+1),'ar-step-chip '+item.status+(S.step===item.index?' current':''));
   button.type='button';
   const meaning=item.status==='pass'?ui('Bestanden','Passed'):item.status==='fail'?ui('Ausser Toleranz','Out of tolerance'):
    item.status==='recorded'?ui('Erfasst','Recorded'):item.status==='unknown'?ui('Skalierung offen','Scaling unconfirmed'):ui('Noch offen','Pending');
   button.title=ui('Prüfpunkt ','Verification point ')+(item.index+1)+' · '+meaning;
   button.setAttribute('aria-current',S.step===item.index?'step':'false');
   button.disabled=autoBusy;
   button.addEventListener('click',()=>{if(S.measuring||autoBusy)return;S.step=item.index;renderStep()});
   strip.append(button);
  }
 }

 const shownNumber=(value,places=4)=>Number.isFinite(value)?
  value.toLocaleString(document.documentElement.lang==='en'?'en-US':'de-CH',{maximumFractionDigits:places}):'–';
 const testStatus=(state)=>state==='pass'?ui('Bestanden','Passed'):state==='fail'?
  ui('Ausser Toleranz','Out of tolerance'):state==='recorded'?ui('Erfasst','Recorded'):state==='unknown'?
  ui('Skalierung offen','Scaling unconfirmed'):ui('Offen','Pending');
 function capturedValue(item,mode){
  const sample=item?.sample;
  if(!sample)return ui('Noch keine Messung','No measurement yet');
  if(item.characterization===true)return 'ADC_S '+shownNumber(sample.adcS,1)+' · ADC_T '+shownNumber(sample.adcT,1)+' Digits';
  if(mode==='temperature'){
   if(Number.isFinite(sample.sensorTempC))return shownNumber(sample.sensorTempC,3)+' °C';
   return Number.isFinite(sample.dspT)?'DSP_T '+shownNumber(sample.dspT,0)+' Digits':'–';
  }
  if(Number.isFinite(sample.sensorPercent))return shownNumber(sample.sensorPercent,5)+' %';
  if(Number.isFinite(sample.sensorPressure))
   return shownNumber(sample.sensorPressure,5)+' '+(sample.pressureUnit||'');
  return Number.isFinite(sample.dspS)?'DSP_S '+shownNumber(sample.dspS,0)+' Digits':'–';
 }
 function renderMeasuredValue(last,mode){
  const card=$('arMeasuredValue');if(!card)return;
  const entry=last?.item||null;
  const status=last?.status||'pending';
  card.className='ar-measured-value '+status;
  const label=card.querySelector('.ar-measured-label');if(label)label.textContent=ui('Gemessener Sensorwert','Measured sensor value');
  text('arMeasuredNumber',capturedValue(entry,mode));
  if(!entry){
   text('arMeasuredContext',ui('Der letzte Messwert erscheint direkt nach der Aufnahme.','The latest recorded reading appears here immediately after capture.'));
   return;
  }
  const sample=entry.sample||{};
  const raw=entry.characterization?'Rohdaten · keine Ausgangsbewertung':Number.isFinite(sample.sensorPercent)?
   (Number.isFinite(sample.sensorPressure)?shownNumber(sample.sensorPressure,5)+' '+(sample.pressureUnit||'')+' · ':'')+
   'DSP ±'+shownNumber(sample.dspReference?.limit,0)+' · '+(sample.dspReference?.source==='standard'?'AODO (10–90 % VDD)':sample.dspReference?.source==='ram'?'RAM':'Profil'):
   Number.isFinite(sample.sensorValue)?ui('Digitaler Sensorwert ','Digital sensor value ')+
   shownNumber(sample.sensorValue,5)+' '+(sample.sensorUnit||sample.pressureUnit||''):'';
  const at=sample.at?new Date(sample.at):null;
  const capturedAt=at&&!Number.isNaN(at.getTime())?
   ui(' · aufgenommen ',' · captured ')+at.toLocaleTimeString(document.documentElement.lang==='en'?'en-US':'de-CH'):'';
  const comparison=entry.toleranceApplied===false?ui('Messung erfasst','Measurement recorded'):
   (entry.pass===true?ui('Bestanden','Passed'):entry.pass===false?
   ui('Ausser Toleranz','Out of tolerance'):ui('Nicht bewertet','Not assessed'));
  text('arMeasuredContext',comparison+(raw?' · '+raw:'')+capturedAt);
 }

 // Software and USB calibration/programming adapter are detected from the active
 // connection. External pressure calibrators / climate chambers cannot be
 // identified via this interface and remain optional user-entered instruments.
 function calibrationToolFromMeta(meta){
  const equipment=meta?.equipment||{};
  const software=meta?.software||{};
  const adapter=String(equipment.adapter||'').trim()||null;
  const version=String(software.version||document.body?.dataset?.appVersion||'').trim()||null;
  return {
   application:'ELMOS E703.11 Calibration Assistant',
   applicationVersion:version,
   communicationAdapter:adapter,
   adapterKind:String(equipment.adapterKind||'').trim()||null,
   interface:String(equipment.interface||'').trim()||null,
   adapterFirmware:String(equipment.adapterFirmware||equipment.firmware||'').trim()||null,
   serialPort:String(equipment.serialPort||'').trim()||null,
   detectedAutomatically:!!adapter,
   detectedAt:iso()
  };
 }
 function communicationLabel(kind){
  const k=String(kind||'').trim().toLowerCase();
  return ['plc','onewire','one-wire','one_wire'].includes(k)?'One-Wire (AODO)':
   ['i2c','i²c'].includes(k)?'I²C':k==='spi'?'SPI':kind||null;
 }
 function formatCalibrationTool(tool){
  if(!tool)return ui('Kein Adapter erkannt','No adapter detected');
  const app=(tool.application||'ELMOS E703.11 Calibration Assistant')+
   (tool.applicationVersion?' v'+tool.applicationVersion:'');
  const adapter=tool.communicationAdapter||ui('Kein Adapter erkannt','No adapter detected');
  return app+' · '+adapter;
 }
 function refreshDetectedCalibrationTool(){
  const tool=calibrationToolFromMeta(bridge()?.meta?.());
  text('arDetectedCalibrationTool',formatCalibrationTool(tool));
  text('arDetectedCalibrationToolDetails',[
   tool.interface?ui('Schnittstelle: ','Interface: ')+communicationLabel(tool.interface):null,
   ui('Externe Prüfmittel können bei Bedarf unter den optionalen Protokollangaben erfasst werden.',
    'External test instruments may be recorded in the optional report fields.')
  ].filter(Boolean).join(' · '));
 }
 const trimInput=(id,max)=>{
  const value=String($(id)?.value||'').trim();
  return value?value.slice(0,max):null;
 };
 function optionalVerificationMetadata(){
  return {
   operator:trimInput('arVerificationOperator',120),
   project:trimInput('arVerificationProject',150),
   dutName:trimInput('arVerificationDutName',160),
   dutNumber:trimInput('arVerificationDutNumber',100),
   location:trimInput('arVerificationLocation',160),
   externalInstruments:trimInput('arVerificationInstruments',3000),
   instrumentCertificate:trimInput('arVerificationCertificate',200),
   notes:trimInput('arVerificationNotes',4000)
  };
 }
 function exportLoggingPdf(record){
  if(!record||record.type!=='testlog'){
   note(ui('Kein gespeichertes Logging-Protokoll ausgewählt.',
    'No saved logging report selected.'),true);
   return false;
  }
  if(!window.ELMOS_LOGGING_REPORT?.openReport){
   note(ui('Logging-PDF-Modul nicht geladen. Bitte Webseite neu laden.',
    'Logging PDF module not loaded. Refresh the page.'),true);
   return false;
  }
  try{
   // Open synchronously on user click, then load local JSONL asynchronously.
   const ok=window.ELMOS_LOGGING_REPORT.openReport(record,()=>rowsFor(record));
   if(!ok)note(ui('PDF-Fenster blockiert. Bitte Pop-ups erlauben.',
    'PDF popup blocked. Please allow popups.'),true);
   return ok;
  }catch(error){
   note(ui('Logging-PDF fehlgeschlagen: ','Logging PDF failed: ')+error.message,true);
   return false;
  }
 }
 function exportCalibrationPdf(record){
  if(!record||record.type!=='calibration'){
   note(ui('Kein gespeichertes Kalibrierprotokoll für den PDF-Export ausgewählt.',
    'No saved calibration report selected for PDF export.'),true);
   return false;
  }
  if(!window.ELMOS_CALIBRATION_REPORT?.print){
   note(ui('Kalibrier-PDF-Modul nicht geladen. Bitte Seite neu laden.',
    'Calibration PDF module not loaded. Please refresh the page.'),true);
   return false;
  }
  try{
   const ok=window.ELMOS_CALIBRATION_REPORT.print(record);
   if(!ok)note(ui('Der Browser hat das PDF-Fenster blockiert. Bitte Pop-ups für diese Webseite erlauben.',
    'The browser blocked the PDF report window. Please allow pop-ups.'),true);
   return ok;
  }catch(error){
   note(ui('Kalibrier-PDF fehlgeschlagen: ','Calibration PDF failed: ')+error.message,true);
   return false;
  }
 }
 function exportVerificationPdf(record){
  if(!record||record.type!=='verification'){
   note(ui('Kein gespeichertes Prüfprotokoll für den PDF-Export ausgewählt.',
    'No saved verification report selected for PDF export.'),true);
   return;
  }
  if(!window.ELMOS_VERIFICATION_REPORT?.print){
   note(ui('PDF-Bericht nicht geladen. Bitte Seite neu laden.',
    'PDF report module is not loaded. Please refresh the page.'),true);
   return;
  }
  try{
   const ok=window.ELMOS_VERIFICATION_REPORT.print(record);
   if(!ok)note(ui('Der Browser hat das PDF-Fenster blockiert. Bitte Pop-ups für diese Webseite erlauben.',
    'The browser blocked the PDF report window. Please allow pop-ups for this site.'),true);
  }catch(e){
   note(ui('PDF-Export fehlgeschlagen: ','PDF export failed: ')+e.message,true);
  }
 }

 async function updateStoredVerificationMetadata(record,values){
  if(!record?.id||record.type!=='verification'||S.record?.id===record.id)throw Error('Nur abgeschlossene Nachmessungen können hier bearbeitet werden.');
  if(!S.dir||!await permitted(true))throw Error('Bitte Schreibzugriff auf den Archivordner freigeben.');
  const filename=record._archiveName||C.filename(record);
  const label=String(values.label||'').trim().slice(0,120)||null;
  const patch={project:String(values.project||'').trim().slice(0,150)||null,dutName:String(values.dutName||'').trim().slice(0,160)||null,dutNumber:String(values.dutNumber||'').trim().slice(0,100)||null,operator:String(values.operator||'').trim().slice(0,120)||null,externalInstruments:String(values.externalInstruments||'').trim().slice(0,3000)||null,instrumentCertificate:String(values.instrumentCertificate||'').trim().slice(0,200)||null};
  let updated;
  S.writeQueue=S.writeQueue.catch(()=>{}).then(async()=>{
   const file=await S.dir.getFileHandle(filename);
   const disk=JSON.parse(await (await file.getFile()).text());
   if(disk.id!==record.id||disk.type!=='verification')throw Error('Archivdatei stimmt nicht mit dem ausgewählten Protokoll überein.');
   const previous={label:disk.label||null,...Object.fromEntries(Object.keys(patch).map(k=>[k,disk.verificationMetadata?.[k]||null]))};
   disk.label=label;disk.verificationMetadata={...disk.verificationMetadata,...patch};
   const next={label,...patch};
   if(JSON.stringify(previous)!==JSON.stringify(next))disk.events.push({at:iso(),kind:'verification_metadata_updated',data:{previous,next}});
   const writer=await file.createWritable();
   try{await writer.write(JSON.stringify(disk,null,2));await writer.close()}
   catch(error){try{await writer.abort()}catch(_){}throw error}
   updated=disk;
  });
  await S.writeQueue;
  for(const target of [record,S.finishedReview,...S.records].filter(x=>x?.id===record.id)){
   target._archiveName=filename;target.label=updated.label;target.verificationMetadata=clone(updated.verificationMetadata);target.events=clone(updated.events);
  }
 }
 function mountVerificationMetadataEditor(host,record,onSaved){
  const panel=el('details',null,'ar-metadata-editor');
  panel.append(el('summary',ui('Protokollangaben bearbeiten','Edit report details')));
  const form=el('form');const grid=el('div',null,'ar-grid');const fields={};
  const meta=record.verificationMetadata||{};
  for(const [key,label,value,max] of [
   ['label',ui('Name der Nachmessung','Verification name'),record.label,120],
   ['project',ui('Auftrag / Projekt','Order / Project'),meta.project,150],
   ['dutName',ui('Produkt / Prüfling','Product / DUT'),Object.hasOwn(meta,'dutName')?meta.dutName:meta.dut,160],
   ['dutNumber',ui('DUT-Nr.','DUT No.'),meta.dutNumber,100],
   ['operator',ui('Prüfer','Examiner'),meta.operator,120],
   ['externalInstruments',ui('Prüfmittel / externe Messmittel','Test equipment / external instruments'),meta.externalInstruments,3000],
   ['instrumentCertificate',ui('Zertifikatsreferenz','Certificate reference'),meta.instrumentCertificate,200]
  ]){
   const wrap=el('label',label);const input=el(key==='externalInstruments'?'textarea':'input');input.maxLength=max;input.value=value||'';if(key==='externalInstruments')input.rows=3;wrap.append(input);grid.append(wrap);fields[key]=input;
  }
  const save=el('button',ui('Änderungen speichern','Save changes'),'primary');save.type='submit';const status=el('p');status.setAttribute('role','status');
  form.append(grid,save,status);panel.append(form);host.append(panel);
  form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;try{
   await updateStoredVerificationMetadata(record,Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])));
   note(ui('Protokollangaben gespeichert. Messwerte unverändert.','Report details saved. Measurements unchanged.'));
   onSaved();
  }catch(error){status.textContent=error.message||String(error)}finally{save.disabled=false}});
 }
 function renderFinishedReview(record){
  if(!record?.plan)return;
  const summary=chartSummary(record);
  const mode=record.plan.mode;
  const unit=record.verificationConfig?.pressureUnit||'';
  const status=C.displayStatus(record);
  text('arFinishedTitle',(record.verificationConfig?.characterization?'Charakterisierung gespeichert':ui('Nachmessung gespeichert','Verification saved'))+(record.label?' · '+record.label:''));
  text('arFinishedSubtitle',ui('Prüfung am ','Test for ')+(record.chipUID||'–')+
   ' · '+ui('Archivstatus: ','Archive status: ')+(statusWords[status]||status)+
   ' · '+summary.measured+' / '+summary.total+' '+ui('Prüfpunkte gemessen','points measured'));
  const stats=$('arFinishedStats');stats.replaceChildren();
  for(const [count,label,css] of [
   [summary.total,ui('Prüfpunkte geplant','Points planned'),'total'],
   [summary.measured,ui('Prüfpunkte erfasst','Points recorded'),'total'],
   [summary.pending,ui('Noch offen','Remaining'),'pending']
  ]){
   const tile=el('div',null,'ar-finished-stat '+css);
   tile.append(el('strong',count),el('span',label));
   stats.append(tile);
  }

  const metaHost=$('arFinishedMetadata');metaHost.replaceChildren();
  const tool=record.calibrationTool||calibrationToolFromMeta({software:record.software,equipment:record.equipment});
  const operator=record.verificationMetadata||{};
  const entries=[
   [ui('Name der Nachmessung','Verification name'),record.label],
   [ui('Kalibrierwerkzeug (automatisch erkannt)','Calibration tool (automatically detected)'),formatCalibrationTool(tool)],
   [ui('Abgleichbereich','Calibrated pressure range'),Number.isFinite(record.verificationConfig?.calibrationMin)?shownNumber(record.verificationConfig.calibrationMin)+' – '+shownNumber(record.verificationConfig.calibrationMax)+' '+unit:null],
   [ui('Prüfpunkt-Eingabe','Point input unit'),record.verificationConfig?.pressureEntryMode==='percent'?'%':unit],
   [ui('Prüfer','Examiner'),operator.operator],
   [ui('Auftrag / Projekt','Order / Project'),operator.project],
   [ui('Produkt / Prüfling','Product / DUT'),Object.hasOwn(operator,'dutName')?operator.dutName:operator.dut],
   [ui('DUT-Nr.','DUT No.'),operator.dutNumber],
   [ui('Prüfort','Test location'),operator.location],
   [ui('Prüfmittel','Test equipment'),operator.externalInstruments],
   [ui('Zertifikat / Referenz','Certificate / Reference'),operator.instrumentCertificate],
   [ui('Bemerkungen','Notes'),operator.notes]
  ].filter(([key,val])=>val);
  for(const [name,value] of entries){
   const item=el('div',null,'ar-finished-meta-item');
   item.append(el('small',name),el('strong',value));
   metaHost.append(item);
  }
  mountVerificationMetadataEditor(metaHost,record,()=>{renderFinishedReview(record);renderList()});
  const chartHost=$('arFinishedChart');
  const rows=$('arFinishedRows');rows.replaceChildren();
  const selectPoint=index=>{
   window.ELMOS_VERIFICATION_GRAPH?.render?.(chartHost,record,index,selectPoint);
   for(const row of rows.querySelectorAll('tr'))row.classList.toggle('selected',Number(row.dataset.point)===index);
  };
  for(const data of summary.data){
   const row=el('tr',null,'ar-finished-row '+data.status);
   row.dataset.point=String(data.index);
   const step=data.step,attempt=data.item;
   const refParts=[];
   if(mode!=='temperature'||record.verificationConfig?.characterization){
    const reference=Number.isFinite(attempt?.referencePressureInput)?attempt.referencePressureInput:
     Number.isFinite(attempt?.referencePressure)?attempt.referencePressure:step.pressure;
    const changed=attempt&&Number.isFinite(step.pressure)&&Number.isFinite(reference)&&
     Math.abs(reference-step.pressure)>1e-9;
    refParts.push(shownNumber(reference,5)+' '+unit+
     (changed?' ('+ui('Soll','Target')+' '+shownNumber(step.pressure,5)+' '+unit+')':''));
   }
   if((mode!=='pressure'||record.verificationConfig?.characterization)&&step.temperature!==null){
    const referenceTemp=Number.isFinite(attempt?.referenceTemperature)?attempt.referenceTemperature:step.temperature;
    refParts.push(shownNumber(referenceTemp,2)+' °C'+
     (attempt&&Number.isFinite(referenceTemp)&&Math.abs(referenceTemp-step.temperature)>1e-9?
      ' ('+ui('Soll','Target')+' '+shownNumber(step.temperature,2)+' °C)':''));
   }
   const actual=capturedValue(attempt,mode);
   let deviation=ui('Nicht bewertet','Not assessed');
   if(mode==='temperature'&&Number.isFinite(data.tempError))
    deviation=(data.tempError>0?'+':'')+shownNumber(data.tempError,4)+' °C';
   else if(mode!=='temperature'&&Number.isFinite(data.pressurePct))
    deviation=(data.pressurePct>0?'+':'')+shownNumber(data.pressurePct,4)+' % FS';
   else if(mode!=='temperature'&&Number.isFinite(data.previewPercent))
    deviation=(data.previewPercent>0?'+':'')+shownNumber(data.previewPercent,4)+' % FS';
   for(const val of [String(data.index+1),refParts.join(' · ')||'–',actual,deviation,testStatus(data.status)]){
    row.append(el('td',val));
   }
   row.tabIndex=0;
   row.setAttribute('aria-label',ui('Ergebnis zu Prüfpunkt ','Result for verification point ')+(data.index+1));
   row.addEventListener('click',()=>selectPoint(data.index));
   row.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectPoint(data.index)}});
   rows.append(row);
  }
  selectPoint(0);
  text('arFinishedFootnote',ui(
   'Das Prüfprotokoll wurde im lokalen Archiv gespeichert. Protokollangaben können oben bearbeitet werden. Die Messwerte und Abweichungen bleiben unverändert.',
   'The verification report was saved to the selected local archive. Measurements remain unchanged; report details can be edited above.'));
 }
 function renderActive(){
  const r=S.record;
  const visible=!!r&&(S.view!=='archive'||r.type!=='verification');
  $('arActive').hidden=!visible;
  const finished=S.view==='verification'&&!!S.finishedReview&&!r;
  $('arFinishedSummary').hidden=!finished;
  $('arPlanner').hidden=!!r||finished||S.finishing||S.view!=='verification';
  if(finished){renderFinishedReview(S.finishedReview);if($('arToOptimizer')){try{const data=C.optimizationRows(S.finishedReview);$('arToOptimizer').disabled=!data.rows.length;$('arToOptimizer').textContent='Rohdaten übernehmen ('+data.rows.length+')';}catch{$('arToOptimizer').disabled=true}}}
  $('arResults').hidden=S.view!=='archive';
  $('archiveStartCalibration').hidden=S.view!=='archive';
  $('arEndCalibration').hidden=!r||r.type==='verification';
  $('arEndVerification').hidden=!r||r.type!=='verification';
  $('arResultChart').parentElement.hidden=!r||r.type!=='verification';
  $('arStepStrip').hidden=!r||r.type!=='verification';
  $('arGuideProgress').hidden=!r||r.type!=='verification';
  if(r){
   text('arActiveState',r.type==='verification'?
    (r.verificationConfig?.characterization?'Charakterisierung · ':ui('Prüfung · ','Verification · '))+(r.chipUID||'?'):
    S.view==='verification'?ui('Es läuft noch ein Kalibrierprotokoll. Bitte zuerst abschliessen oder archivieren.','A calibration log is still active. Finish or archive it before starting verification.'):
    (typeWords[r.type]||r.type)+' · '+(r.chipUID||'?')+' · '+(statusWords[r.status]||r.status));
  }
  if(r?.plan&&r.type==='verification')renderStep();
  else $('arMeasureControls').hidden=true;
  syncAutoActive();
 }
 function renderStep(){
  if($('arSkipInline'))$('arSkipInline').hidden=true;
  const r=S.record;
  if(!r?.plan||r.type!=='verification')return;
  const total=r.plan.steps.length;
  const tolerance=r.verificationConfig||{};
  text('arActiveToleranceSummary',tolerance.toleranceEnabled?[ui('Festgelegte Toleranz:','Specified tolerance:'),r.plan.mode!=='temperature'?'± '+tolerance.pressureTolerancePercent+' % FS':null,r.plan.mode!=='pressure'?'± '+tolerance.temperatureTolerance+' °C':null].filter(Boolean).join(' · '):ui('Toleranzbewertung deaktiviert.','Tolerance assessment disabled.'));
  S.step=Math.max(0,Math.min(S.step,total));
  const done=S.step>=total;
  const point=done?null:r.plan.steps[S.step];
  const overview=chartSummary(r);
  $('arMeasureControls').hidden=done;
  $('arEndVerification').hidden=!done;
  const progress=(overview.total>0?overview.measured/overview.total:0)*100;
  text('arOverallProgress',ui('Prüfablauf: ','Test progress: ')+overview.measured+' / '+overview.total);
  $('arProgressFill').style.width=progress.toFixed(1)+'%';
  text('arOverallVerdict',overview.measured+' '+ui('erfasst','recorded'));
  renderStepStrip(overview);
  if(!done){
   text('arStepHeading',ui('Prüfpunkt ','Point ')+(S.step+1)+' / '+total);
   const d1=point.pressureDirection==='up'?ui('steigend','increasing'):point.pressureDirection==='down'?ui('fallend','decreasing'):ui('konstant','constant');
   const d2=point.temperatureDirection==='up'?ui('steigend','increasing'):point.temperatureDirection==='down'?ui('fallend','decreasing'):ui('konstant','constant');
   const mode=r.plan.mode;
   const raw=tolerance.characterization===true;
   const temperatureShown=(mode!=='pressure'||raw||tolerance.extendedRaw===true)&&point.temperature!==null;
   $('arRefTempLabel').hidden=!temperatureShown;
   $('arRefPressureLabel').hidden=mode==='temperature'&&!raw&&tolerance.extendedRaw!==true;
   $('arTargetPressure').hidden=false;
   const unit=r.verificationConfig?.pressureUnit||$('arPressureUnit').value||'bar';
   $('arRefPressureLabel').firstChild.textContent=ui('Referenzdruck (','Reference pressure (')+unit+')';
   text('arTargetPressureValue',shownNumber(point.pressure,5)+' '+unit);
   const targetPressure=(r.verificationConfig?.correctionApplied?
    point.pressure+(r.verificationConfig?.sensorType==='absolute'?1:-1)*(r.verificationConfig?.ambientPressure||0):
    point.pressure);
   text('arStepDescription',ui('Soll: ','Target: ')+
    (mode==='temperature'?'':ui('Druck ','Pressure ')+point.pressure+' '+unit+' · ')+
    (temperatureShown?ui('Temperatur ','Temperature ')+point.temperature+' °C · ':'')+
    (r.verificationConfig?.correctionApplied&&mode!=='temperature'?ui('Korrigierter Sensor-Sollwert: ','Corrected sensor target: ')+Number(targetPressure.toFixed(5))+' '+unit+' · ':'')+
    (mode==='temperature'?'':ui('Druckrichtung ','Pressure direction ')+d1)+
    (mode==='pressure'?'':(mode==='temperature'?'':' · ')+ui('Temperaturrichtung ','Temperature direction ')+d2));
   if($('arPointKey').value!==String(S.step)){
    $('arRefPressure').value=String(point.pressure);
    $('arRefTemp').value=point.temperature===null?'':String(point.temperature);
    $('arPointKey').value=String(S.step);
   }
   const last=overview.data[S.step]||null;
   const attempts=last?.tries||0;
   const status=last?.status||'pending';
   renderMeasuredValue(last,mode);
   text('arAttemptNote',attempts?
     attempts+' '+ui('Versuch(e) gespeichert. Du kannst wiederholen oder weitergehen.','attempt(s) saved. You can repeat or continue.'):
     ui('Noch keine Messung. Stelle die Sollwerte ein und starte die Aufnahme.','No measurement yet. Set the target values and start capture.'));
   text('arEvaluationHint',raw?'ADC-Rohdaten erfassen. Keine Toleranzbewertung.':status==='recorded'?
    ui('Messwert erfasst. Es ist keine Toleranzbewertung aktiviert.','Reading recorded. Tolerance assessment is disabled.'):
    status==='fail'?
    ui('Ausserhalb der Toleranz: Bedingungen prüfen und bei Bedarf erneut messen.','Out of tolerance: check conditions and repeat if needed.'):
    status==='pass'?ui('Prüfpunkt bestanden. Du kannst mit dem nächsten Punkt fortfahren.','Point passed. You can continue to the next point.'):
    status==='unknown'?ui('Messwert erfasst. Für die Toleranzbewertung fehlt eine bestätigte Druck- oder Temperaturskalierung.','Reading recorded. Confirmed pressure or temperature scaling is required for the tolerance verdict.'):
    ui('Messwerte und Abweichungen werden ohne Toleranzbewertung erfasst.','Readings and deviations are recorded without tolerance assessment.'));
   $('arPrevious').disabled=S.measuring||S.finishing||S.step===0;
   $('arNext').disabled=S.measuring||S.finishing;
   $('arNext').textContent=S.step===total-1?
    (S.finishing?ui('Speichern …','Saving …'):ui('Prüfung abschliessen und speichern','Finish verification and save')):
    ui('Nächster Punkt →','Next point →');
   $('arNext').classList.toggle('primary',S.step===total-1);
   $('arMeasure').disabled=S.measuring||S.finishing;
   $('arMeasure').textContent=S.measuring?ui('Messung läuft …','Measuring …'):
    attempts?ui('Messung wiederholen','Repeat measurement'):ui('Messpunkt aufnehmen','Capture point');
  }else{
   text('arStepHeading',ui('Alle Punkte bearbeitet','All points processed'));
   text('arStepDescription',ui('Prüfe die Übersicht und schliesse die Nachmessung ab. Rot markierte oder nicht bewertete Punkte bleiben im Protokoll sichtbar.','Review the overview and finish verification. Failed and unassessed points remain visible in the log.'));
  }
  window.ELMOS_VERIFICATION_GRAPH?.render?.($('arResultChart'),r,S.step,(index)=>{
   if(!S.measuring&&!autoBusy){S.step=index;renderStep()}
  });
  syncAutoActive();
 }
 async function measure(){
  const r=S.record;
  if(!r||r.type!=='verification'||S.measuring||!r.plan)return;
  const step=r.plan.steps[S.step];if(!step)return;
  const rawMode=r.verificationConfig?.characterization===true,extended=r.verificationConfig?.extendedRaw===true;
  const p=Number($('arRefPressure').value);
  const tValue=$('arRefTemp').value.trim();
  const t=tValue===''?null:Number(tValue);
  const toleranceEnabled=r.verificationConfig?.toleranceEnabled===true;
  const tolerancePercent=toleranceEnabled&&r.plan.mode!=='temperature'?r.verificationConfig.pressureTolerancePercent:null;
  const toleranceT=toleranceEnabled&&r.plan.mode!=='pressure'?r.verificationConfig.temperatureTolerance:null;
  const pressureSpan=Number(r.verificationConfig?.pressureSpan),count=Number($('arSamples').value);
  const mode=r.plan.mode;
  // Pressure tolerance is expressed in % FS; a zero-pressure reference is valid.
  const toleranceP=mode==='temperature'||!toleranceEnabled?null:pressureSpan*tolerancePercent/100;
  let pressureReference;
  try{const cfg=r.verificationConfig||{};pressureReference=(rawMode||extended)?{value:p+(cfg.correctionApplied?(cfg.sensorType==='absolute'?1:-1)*cfg.ambientPressure:0),ambientPressure:cfg.ambientPressure,pressureUnit:cfg.pressureUnit,sensorType:cfg.sensorType,referenceKind:cfg.referenceKind,correctionApplied:cfg.correctionApplied,correction:cfg.correctionApplied?(cfg.sensorType==='absolute'?1:-1)*cfg.ambientPressure:0}:effectivePressure(p,mode)}
  catch(error){return note(error.message,true)}
  if(!$('arRefPressure').value.trim()||!Number.isFinite(p)||((mode!=='pressure'||t!==null)&&!Number.isFinite(t))||
   (toleranceEnabled&&((mode!=='temperature'&&(!Number.isFinite(tolerancePercent)||tolerancePercent<0))||
    (mode!=='pressure'&&(!Number.isFinite(toleranceT)||toleranceT<0))))||
   (mode!=='temperature'&&(!Number.isFinite(pressureSpan)||pressureSpan<=0))||
   !Number.isInteger(count)||count<1||count>100)
   return note(ui('Referenzen, Toleranz oder Messspanne ungültig. Bitte «Weitere Einstellungen» prüfen.','Invalid reference, tolerance or pressure span. Check Additional settings.'),true);
  const attempts=r.events.filter(e=>e.kind==='measurement'&&(e.data?.stepIndex??e.stepIndex)===S.step).length;
  S.measuring=true;$('arMeasure').disabled=true;
  if(autoBusy){autoPhase='capture';renderAutomaticReading()}else note('Messung '+(attempts+1)+' läuft …');
  try{
   if(bridge()?.meta?.()?.uid!==r.chipUID)throw Error('Anderer Sensor verbunden: Die Chip-UID stimmt nicht mit dem gestarteten Prüfprotokoll überein.');
   const sample=await bridge().measure(count,{rawCharacterization:rawMode||extended,captureRegisters:rawMode||extended,...(autoLease?{testLogger:true,automaticPressure:true,expectedSession:autoLease.session,reference:autoLease.reference,cancelled:()=>autoCancel}:{})});
   if(S.record!==r||r.status!=='running'||!bridge()?.meta?.()?.online||bridge()?.meta?.()?.uid!==r.chipUID)throw Error('Sensorverbindung während Messung unterbrochen.');
   const automaticReferences=autoLease?await autoLease.after():null;
   const cfg=r.verificationConfig||{};
   const evidence=C.rawEvidence(sample,Number.isFinite(cfg.rawStabilityLimit)?cfg.rawStabilityLimit:30);
   const originalReading={sensorPercent:sample.sensorPercent,sensorValue:sample.sensorValue,sensorUnit:sample.sensorUnit,sensorPressure:sample.sensorPressure,pressureUnit:sample.pressureUnit};
   if(rawMode){C.rawCaptureQuality(sample,count,cfg.rawStabilityLimit);const profile=JSON.stringify({AFE:sample.AFE,ramAFE0:sample.ramAFE0,ramAFE1:sample.ramAFE1,nvmCrc:sample.currentNvmCrc});const old=r.events.find(e=>e.kind==='measurement')?.data?.sample;if(old&&profile!==JSON.stringify({AFE:old.AFE,ramAFE0:old.ramAFE0,ramAFE1:old.ramAFE1,nvmCrc:old.currentNvmCrc}))throw Error('AFE-/NVM-Profil verändert. Neue Messreihe starten.');}
   // The bridge supplies the same unrounded % as the live display.
   const value=sample.sensorPercent,sourceKind=sample.dspReference?.source;
   const knownRange=sample.dspReference?.physicalRange;
   const compatible=knownRange?physicalRangeMatches(cfg,knownRange):true;
   const matched=['ram','profile'].includes(sourceKind)&&sample.dspReference?.uid===r.chipUID&&!!knownRange&&compatible;
   const reconstructed=['standard','ram-aodo'].includes(sourceKind)&&sample.dspReference?.uid===r.chipUID&&Number.isFinite(sample.dspReference?.limit)&&sample.dspReference.limit>0&&Number.isFinite(value);
   const confirmed=compatible&&Number.isFinite(value)&&(!sample.dspReference?.uid||sample.dspReference.uid===r.chipUID);
   let converted=null;
   if(Number.isFinite(value)&&compatible&&Number.isFinite(cfg.calibrationMin)&&Number.isFinite(cfg.pressureSpan)&&cfg.pressureSpan>0)
    converted=cfg.calibrationMin+cfg.pressureSpan*value/100;
   sample.physicalSensorPressure=sample.sensorPressure;
   sample.physicalSensorUnit=sample.pressureUnit;
   sample.sensorPressure=Number.isFinite(converted)?converted:null;
   sample.pressureUnit=Number.isFinite(converted)?cfg.pressureUnit:null;
   sample.pressureValueSource='digital-sensor-percent';
   const matchingUnit=Number.isFinite(converted);
   const pressureConfirmed=!rawMode&&confirmed&&matchingUnit;
   sample.pressureConversion=!compatible?'Prüfbereich widerspricht dem gespeicherten physikalischen Sensorbereich – keine Toleranzbewertung':
    matched?(sourceKind==='profile'?'Digitaler Prozentwert mit geprüftem Sensorprofil':'Digitaler Prozentwert mit passendem RAM-Abgleich'):
    reconstructed&&pressureConfirmed?'AODO-Rekonstruktion mit angegebenem kalibriertem Druckbereich':
    pressureConfirmed?'Digitaler Prozentwert mit angegebenem kalibriertem Druckbereich':
    'Kein gültiger digitaler Sensorwert oder Druckbereich – keine Toleranzbewertung';
   sample.sensorValueMapping={sourceUnit:'%',pressureUnit:cfg.pressureUnit,
    calibrationMin:cfg.calibrationMin,calibrationMax:cfg.calibrationMax,
    confirmed:pressureConfirmed,source:matched?(sourceKind==='profile'?'verified-profile':'current-ram'):reconstructed&&pressureConfirmed?'aodo-reconstructed-range':pressureConfirmed?'configured-range':'unknown'};
   sample.pressureConfidence=pressureConfirmed?'confirmed':'unverified';
   sample.pressureReferenceMismatch=!matchingUnit;
   sample.expectedPressureUnit=pressureReference.pressureUnit;
   sample.pressureTarget=pressureReference.value;
   const errP=mode!=='temperature'&&pressureConfirmed&&Number.isFinite(sample.sensorPressure)?
    sample.sensorPressure-pressureReference.value:null;
   // °C conversions require an operator-verified model. Always preserve DSP_T raw.
   const tempConfirmed=!rawMode&&mode!=='pressure'&&$('arTempConversionConfirmed').checked;
   const tempScale=Number($('arTempScale').value),tempOffset=Number($('arTempOffset').value);
   if(tempConfirmed&&(!Number.isFinite(tempScale)||tempScale===0||!Number.isFinite(tempOffset)))
    throw Error('Temperatur-Umrechnung benötigt gültige Skalierung und Offset');
   sample.sensorTempC=tempConfirmed&&Number.isFinite(sample.dspT)?(sample.dspT-tempOffset)/tempScale:null;
   sample.temperatureConfidence=tempConfirmed?'confirmed':'unverified';
   sample.temperatureConversion=tempConfirmed?{operatorConfirmed:true,dspTScaleDigitsPerC:tempScale,
    dspTOffsetDigits:tempOffset,source:'Manuelle Bestätigung, nicht vom System validiert'}:
    {operatorConfirmed:false,source:'Rohdaten ohne kalibrierte °C-Umrechnung'};
   if(rawMode){sample.unverifiedOutput={sensorPercent:sample.sensorPercent,sensorValue:sample.sensorValue,sensorUnit:sample.sensorUnit,sensorPressure:sample.sensorPressure,pressureUnit:sample.pressureUnit};sample.sensorPercent=null;sample.sensorValue=null;sample.sensorPressure=null;sample.sensorUnit=null;sample.pressureUnit=null;sample.pressureConversion='Charakterisierung: keine bestätigte Ausgangsgenauigkeit';}
   const errT=mode!=='pressure'&&Number.isFinite(sample.sensorTempC)&&Number.isFinite(t)?sample.sensorTempC-t:null;
   const pPass=!toleranceEnabled||errP===null?null:Math.abs(errP)<=toleranceP+1e-12;
   const tPass=!toleranceEnabled||errT===null?null:Math.abs(errT)<=toleranceT+1e-12;
   const pass=mode==='pressure'?pPass:mode==='temperature'?tPass:
    (pPass===false||tPass===false)?false:(pPass===null||tPass===null)?null:true;
   // Tolerances are fixed when the verification starts.
   if(!await event('measurement',{stepIndex:S.step,attempt:attempts+1,toleranceApplied:toleranceEnabled,characterization:rawMode,automatic:!!autoLease,automaticReferences,
    referencePressure:pressureReference.value,referencePressureInput:p,referenceTemperature:t,
    rawEvidence:evidence,measurementEvidence:{schema:1,reference:{pressureInput:p,pressureCorrected:pressureReference.value,pressureUnit:pressureReference.pressureUnit,temperatureC:t,nominalPressure:step.pressure,nominalTemperature:step.temperature,rangeMin:cfg.calibrationMin,rangeMax:cfg.calibrationMax,fullScaleSpan:pressureSpan,pressurePercentFS:100*(pressureReference.value-cfg.calibrationMin)/pressureSpan,source:$('arReferenceSource').value||'Manuelle Eingabe'},originalReading,convertedPressure:Number.isFinite(converted)?converted:null,convertedPressureUnit:cfg.pressureUnit,convertedTemperature:sample.sensorTempC,outputPressureConfirmed:pressureConfirmed,temperatureConfirmed:tempConfirmed,rawInputs:['adcS','adcT'],registersConfirmed:sample.registerSnapshot?.complete===true},
    referenceSource:$('arReferenceSource').value||'Manuelle Eingabe',setpoint:step,
    pressureSensorType:pressureReference.sensorType,pressureReferenceKind:pressureReference.referenceKind,
    atmosphericPressure:pressureReference.ambientPressure,
    pressureUnit:pressureReference.pressureUnit,pressureCorrection:pressureReference.correction,
    pressureTolerance:toleranceP,pressureTolerancePercent:tolerancePercent,
    pressureFullScaleSpan:mode==='temperature'&&!rawMode?null:pressureSpan,
    temperatureTolerance:toleranceT,
    pressureError:errP,temperatureError:errT,pressureVerdict:pPass,temperatureVerdict:tPass,
    pass,sample}))throw Error('Messpunkt nicht im Archiv bestätigt');
   const errPercent=Number.isFinite(errP)&&pressureSpan>0?errP/pressureSpan*100:null;
   note(ui('Prüfpunkt ','Point ')+(S.step+1)+' · '+
    (!toleranceEnabled?ui('Messung erfasst','Measurement recorded'):
     pass===true?ui('Bestanden','Passed'):pass===false?
     ui('Ausser Toleranz','Out of tolerance'):ui('Nicht bewertet','Not assessed'))+
    (rawMode?' · ADC_S '+sample.adcS+' · ADC_T '+sample.adcT:mode==='temperature'?' · '+ui('Temperaturabweichung ','Temperature deviation ')+(errT===null?'–':errT.toFixed(3)+' °C'):
    ' · '+ui('Druckabweichung ','Pressure deviation ')+(errPercent===null?'–':errPercent.toFixed(4)+' % FS')+
      (toleranceEnabled?' / '+tolerancePercent+' % FS':''))+
    (!matchingUnit&&mode!=='temperature'?' · '+ui('Einheiten nicht identisch: ','Units differ: ')+(sample.pressureUnit||'–')+' / '+(r.verificationConfig?.pressureUnit||'–'):''),
    pass===false);
   if(extended&&t===null)note('Messung gespeichert. Keine Referenztemperatur angegeben; nicht für die temperaturabhängige Abgleichoptimierung geeignet.');
   if(extended&&(!evidence.usable||!evidence.registersConfirmed))note('Messung gespeichert. Für die Abgleichoptimierung nicht geeignet: '+[...evidence.issues,...(!evidence.registersConfirmed?['RAM-Profil unvollständig']:[])].join(' · '),true);
   // Advance only after the measurement event was persisted successfully. Keep final save explicit.
   S.step=Math.min(S.step+1,r.plan.steps.length);
  }catch(e){
   try{await event('error',{stage:'verification_measurement',stepIndex:S.step,attempt:attempts+1,message:e.message,rawSamples:e.rawSamples||null,partialReadErrors:e.partialReadErrors||null})}
   catch(_){}
   note('Messung fehlgeschlagen: '+e.message,true);
  }finally{S.measuring=false;renderStep()}
 }
 async function advance(){
  if(!S.record?.plan||S.measuring||S.finishing)return;
  const current=S.step,total=S.record.plan.steps.length;
  const hasAttempt=S.record.events.some(e=>e.kind==='measurement'&&(e.data?.stepIndex??e.stepIndex)===current);
  if(current<total&&!hasAttempt){
   const prompt=current===total-1?
    ui('Den letzten Prüfpunkt ohne Messung abschliessen und als unvollständig speichern?','Finish without measuring the last point and save as incomplete?'):
    ui('Diesen Prüfpunkt ohne Messung überspringen? Er wird im Protokoll als offen markiert.','Skip this point without measuring? It will remain unassessed in the log.');
   if(!S.skipConfirmed){const box=$('arSkipInline');text('arSkipText',prompt);box.hidden=false;return;}S.skipConfirmed=false;
   await event('point_skipped',{stepIndex:current,reason:'Manuell übersprungen'});
  }
  if(current>=total-1){
   await endVerification();
   return;
  }
  S.step=current+1;
  renderStep();
 }
 function previous(){if(!S.record?.plan||S.measuring)return;S.step=Math.max(0,S.step-1);renderStep()}
 async function startVerification(){
  // Highlight invalid entries before creating any archive record.
  validatePlannerInputs();
  preview();
  if(!S.draft)throw Error(ui('Bitte den Prüfplan korrigieren.','Please correct the test plan.'));
  const calibrated=calRange(),span=calibrated.span;
  if(S.draft.mode!=='temperature'||extendedRawMode())effectivePressure(0,S.draft.mode);
  if(S.draft.mode!=='temperature'&&(!Number.isFinite(span)||span<=0))
   throw Error(ui('Eine positive Druck-Messspanne ist für die Prozenttoleranz erforderlich.','A positive full-scale pressure span is required for the percentage tolerance.'));
  refreshDetectedCalibrationTool();
  const rawMode=characterizationMode();
  const enabled=!rawMode&&$('arEnableTolerance').checked;
  const percent=enabled&&S.draft.mode!=='temperature'?Number($('arToleranceP').value):null;
  const temperatureTolerance=enabled&&S.draft.mode!=='pressure'?Number($('arToleranceT').value):null;
  if(enabled&&((S.draft.mode!=='temperature'&&(!Number.isFinite(percent)||percent<0))||
   (S.draft.mode!=='pressure'&&(!Number.isFinite(temperatureTolerance)||temperatureTolerance<0))))
   throw Error(ui('Ungültige Toleranz.','Invalid tolerance.'));
  await begin('verification',S.draft,{label:trimInput('arVerificationName',120)});
  if(!S.record)return;
  const correction=effectivePressure(0,S.draft.mode);
  if(S.pendingPhotos.length){
   await setPhotos(S.record,S.pendingPhotos);
   S.pendingPhotos=[];
   S.photoPanels?.setup.refresh();S.photoPanels?.active.refresh();
  }
  S.record.verificationMetadata=optionalVerificationMetadata();
  S.record.calibrationTool=calibrationToolFromMeta(bridge()?.meta?.());
  S.record.verificationConfig={characterization:rawMode,extendedRaw:extendedRawMode(),rawStabilityLimit:extendedRawMode()?Number($('arRawLimit').value):null,toleranceEnabled:enabled,pressureTolerancePercent:percent,pressureSpan:span,
   calibrationMin:calibrated.min,calibrationMax:calibrated.max,
   pressureEntryMode:S.draft.pressureEntryMode,inputPressurePath:S.draft.originalPressurePath,
   digitalReadout:rawMode?'ADC-Rohwerte (keine Ausgangsbewertung)':'Digitaler Sensorwert',
   digitalRangeAutoVerified:sensorRangeMatches({calibrationMin:calibrated.min,
    calibrationMax:calibrated.max,pressureSpan:span,pressureUnit:calibrated.unit}),
   toleranceBasis:'percent_full_scale',temperatureTolerance,
   pressureUnit:correction.pressureUnit,sensorType:correction.sensorType,
   referenceKind:correction.referenceKind,ambientPressure:correction.ambientPressure,
   correctionApplied:correction.correctionApplied,ambientTemperature:S.draft.mode==='pressure'?(S.draft.temperature[0]??null):null};
  await flush();
  renderActive();
  note(rawMode?'Charakterisierung gestartet. Druck und Temperatur stabilisieren, dann Rohdaten aufnehmen.':ui('Nachmessung gestartet. Referenzwerte manuell am Prüfstand einstellen.','Verification started. Apply the reference values manually at the test bench.'));
 }
 async function endVerification(){
  if(!S.record?.plan||S.record.type!=='verification'||S.finishing||S.measuring)return;
  S.finishing=true;
  $('arNext').disabled=true;
  $('arEndVerification').disabled=true;
  note(ui('Prüfung wird gespeichert …','Saving verification …'));
  try{
   const saved=await finalise('completed');
   if(!saved){
    S.finishedReview=null;renderActive();
    note(ui('Keine Messdaten erfasst – kein Prüfprotokoll gespeichert.','No measurement data recorded – no report saved.'));
    return;
   }
   if(!saved.id)throw Error(ui('Das Protokoll konnte nicht bestätigt werden.','The saved report could not be confirmed.'));
   S.finishedReview=saved;
   S.photoPanels?.finished.refresh();
   renderActive();
   note(ui('Prüfung im lokalen Archiv gespeichert. Du kannst alle Ergebnisse prüfen und danach zur Hauptseite zurückkehren.',
    'Verification saved to the local archive. Review all results, then return to the main page.'));
  }finally{
   S.finishing=false;
   $('arEndVerification').disabled=false;
   if(S.record?.type==='verification')renderStep();
  }
 }
 function UI(){
  return '<div class="ar-top"><div><h2 id="arViewTitle">Kalibrierarchiv</h2><p id="arViewSubtitle">Vollständig lokal · archivierte Abgleiche, Tests und Prüfprotokolle durchsuchen</p></div><button type="button" id="archiveClose" class="guided-home-top">↩ Aufgabenauswahl</button></div>'+
  '<div class="ar-bar"><button id="archiveChoose" class="primary">Archivordner auswählen</button><span id="archiveFolder">Noch kein Archivordner gewählt</span><button id="archiveRefresh">Ordner einlesen</button><button id="archiveStartCalibration">Abgleich protokollieren</button></div>'+
  '<p id="archiveStatus" role="status">Bitte einen lokalen Ordner auswählen. Fremde Dateien im Ordner werden ignoriert.</p>'+
  "\n<div class=\"ar-active\" id=\"arActive\" hidden>\n  <div class=\"ar-guide-progress\" id=\"arGuideProgress\" aria-live=\"polite\">\n    <strong id=\"arOverallProgress\">Prüffortschritt</strong><div class=\"ar-progress-track\"><span id=\"arProgressFill\"></span></div><span id=\"arOverallVerdict\">–</span>\n  </div>\n  <div class=\"ar-step-strip\" id=\"arStepStrip\" aria-label=\"Prüfpunkte direkt auswählen\"></div>\n  <div class=\"ar-workspace-grid\">\n    <section class=\"ar-wizard-card\">\n      <h3 id=\"arActiveState\"></h3>\n      <div id=\"arMeasureControls\" hidden>\n        <div class=\"ar-wizard-head\"><div><div class=\"ar-wizard-title\"><span class=\"ar-number-pill\">2</span><span id=\"arStepHeading\">Prüfpunkt</span></div>\n        <p class=\"ar-wizard-subtitle\" id=\"arStepDescription\"></p></div></div>\n        <input id=\"arPointKey\" type=\"hidden\" value=\"-1\">\n        <p class=\"ar-measure-intro\">Stelle den Prüfdruck am Kalibrator ein und starte die Messung, sobald die Bedingungen stabil sind.</p>\n        <div class=\"ar-target-pressure\" id=\"arTargetPressure\" role=\"status\" aria-live=\"polite\"><small>Solldruck am Prüfstand</small><strong id=\"arTargetPressureValue\">–</strong></div>\n        <div class=\"ar-ref-inputs\">\n          <label id=\"arRefPressureLabel\">Referenzdruck<input id=\"arRefPressure\" type=\"number\" step=\"any\"></label>\n          <label id=\"arRefTempLabel\">Referenztemperatur (°C)<input id=\"arRefTemp\" type=\"number\" step=\"any\"></label>\n        </div>\n        <div id=\"arMeasuredValue\" class=\"ar-measured-value pending\" role=\"status\" aria-live=\"polite\">\n          <span class=\"ar-measured-label\">Gemessener Sensorwert</span>\n          <strong id=\"arMeasuredNumber\">Noch keine Messung</strong>\n          <small id=\"arMeasuredContext\">Der letzte Messwert erscheint direkt nach der Aufnahme.</small>\n        </div>\n        <button id=\"arMeasure\" class=\"primary ar-action-primary\" type=\"button\">Messpunkt aufnehmen</button>\n        <p id=\"arAttemptNote\"></p>\n        <p id=\"arEvaluationHint\" class=\"ar-inline-tip\"></p>\n        <div class=\"ar-point-actionbar\"><button id=\"arPrevious\" type=\"button\">← Vorheriger Punkt</button><button id=\"arNext\" type=\"button\">Nächster Punkt →</button></div>\n        <details class=\"ar-more\" id=\"arEvaluationSettings\"><summary>Weitere Messeinstellungen</summary>\n          <p class=\"ar-inline-tip\">Die Toleranzen werden vor dem Prüfstart festgelegt.</p>\n          <div class=\"ar-grid\">\n            <label>Maximale Druckabweichung (% FS)<input id=\"arToleranceP\" type=\"number\" min=\"0\" step=\"0.01\" value=\"0.2\"></label>\n            <label>Druck-Messspanne (Full Scale)<input id=\"arPressureSpan\" type=\"number\" min=\"0\" step=\"any\" value=\"10\"></label><label>Einheit der Druckreferenz<select id=\"arPressureUnit\"><option value=\"bar\">bar</option><option value=\"mbar\">mbar</option><option value=\"kPa\">kPa</option><option value=\"psi\">psi</option><option value=\"%\">%</option></select></label>\n            <label>Temperaturtoleranz (°C)<input id=\"arToleranceT\" type=\"number\" min=\"0\" step=\"any\" value=\"1\"></label>\n            <label>Samples pro Versuch<input id=\"arSamples\" type=\"number\" min=\"1\" max=\"100\" value=\"12\"></label>\n            <label>Referenzquelle<input id=\"arReferenceSource\" placeholder=\"z. B. Druckkalibrator oder Klimakammer\"></label>\n          </div>\n          <label class=\"ar-check\"><input id=\"arTempConversionConfirmed\" type=\"checkbox\"> Temperaturumrechnung DSP_T → °C wurde unabhängig überprüft.</label>\n          <div class=\"ar-grid\">\n            <label>DSP_T-Skalierung (Digits / °C)<input id=\"arTempScale\" type=\"number\" step=\"any\" value=\"387.88\"></label>\n            <label>DSP_T-Offset (Digits)<input id=\"arTempOffset\" type=\"number\" step=\"any\" value=\"-16485\"></label>\n          </div>\n          <p class=\"ar-muted-explain\">Temperaturkoeffizienten sind Prüfstandsvorgaben und müssen vor einer Toleranzbewertung unabhängig validiert werden. Rohwerte werden immer gespeichert.</p>\n        </details>\n      </div>\n      <div class=\"ar-bottom-actions ar-buttons\">\n        <button id=\"arEndVerification\" hidden>Prüfung abschliessen und speichern</button>\n        <button id=\"arEndCalibration\">Vorgang abschliessen</button>\n        <button id=\"arAbort\">Abbrechen und archivieren</button>\n        <button id=\"arSaveCurrent\">Zwischenstand speichern</button>\n      </div>\n    </section>\n    <section class=\"ar-wizard-card\"><div id=\"arResultChart\"></div></section>\n  </div>\n</div>\n<section class=\"ar-finished-summary\" id=\"arFinishedSummary\" hidden>\n  <div class=\"ar-wizard-card\">\n    <div class=\"ar-finished-heading\"><div><span class=\"ar-finished-kicker\">PRÜFPROTOKOLL GESPEICHERT</span>\n    <h2 id=\"arFinishedTitle\">Zusammenfassung der Nachmessung</h2>\n    <p id=\"arFinishedSubtitle\"></p></div>\n    <div class=\"ar-finish-toolbar\">\n  <button type=\"button\" class=\"primary\" id=\"arExportPdf\">Prüfprotokoll als PDF speichern</button>\n  <button type=\"button\" id=\"arExportCsv\">CSV herunterladen</button>\n  <button type=\"button\" id=\"arReturnHome\">Zur Hauptseite</button>\n</div></div>\n    <div id=\"arFinishedStats\" class=\"ar-finished-stats\"></div>\n<div id=\"arFinishedMetadata\" class=\"ar-finished-metadata\"></div>\n    <div id=\"arFinishedChart\" class=\"ar-finished-chart\"></div>\n    <h3>Alle Prüfpunkte und Ergebnisse</h3>\n    <div class=\"ar-finished-table-scroll\"><table class=\"ar-finished-table\">\n      <thead><tr><th>Punkt</th><th>Referenz</th><th>Gemessen</th><th>Abweichung</th><th>Ergebnis</th></tr></thead>\n      <tbody id=\"arFinishedRows\"></tbody></table></div>\n    <p id=\"arFinishedFootnote\" class=\"ar-muted-explain\"></p>\n    <div class=\"ar-finished-actions\">\n  <button id=\"arExportPdfBottom\" type=\"button\" class=\"primary\">Prüfprotokoll als PDF speichern</button>\n  <button id=\"arReturnHomeBottom\" type=\"button\">Zur Hauptseite</button>\n</div>\n  </div>\n</section>\n<div class=\"ar-planner\" id=\"arPlanner\">\n  <div class=\"ar-wizard-head\"><div><div class=\"ar-wizard-title\"><span class=\"ar-number-pill\">1</span>Prüfablauf festlegen</div>\n  <p class=\"ar-plan-lead\">Wähle eine Prüfart. Du kannst die vorgegebenen Messpunkte übernehmen oder individuell anpassen.</p></div></div>\n  <div class=\"ar-plan-setup\">\n    <section class=\"ar-wizard-card ar-plan-main\">\n      <label>Name der Nachmessung (optional)\n        <input id=\"arVerificationName\" maxlength=\"120\" placeholder=\"z. B. Endprüfung Charge 104 oder Prüfung nach Temperaturzyklus\">\n        <small>Wird als PDF-Titel und im Archiv verwendet. Ohne Name wird die Prüfart als Titel angezeigt.</small>\n      </label>\n      <div class=\"ar-grid ar-identification-fields\">\n        <label>Auftrag / Projekt (optional)<input id=\"arVerificationProject\" maxlength=\"150\" placeholder=\"z. B. Projekt 104\"></label>\n        <label>Produkt / Prüfling (optional)<input id=\"arVerificationDutName\" maxlength=\"160\" placeholder=\"z. B. Drucksensor 10 bar\"></label>\n        <label>DUT-Nr. (optional)<input id=\"arVerificationDutNumber\" maxlength=\"100\" placeholder=\"z. B. DUT-0042\"></label>\n      </div>\n      <label>Was möchtest du prüfen?\n        <select id=\"arMode\"><option value=\"combined\">Druck und Temperatur</option><option value=\"pressure\">Nur Druck</option><option value=\"temperature\">Nur Temperatur</option></select>\n      </label>\n      <div class=\"ar-grid\">\n        <label id=\"arPressurePathLabel\">Druckreihe (hin und zurück, kommagetrennt)<input id=\"arPressurePath\" value=\"0, 2.5, 5, 7.5, 10, 7.5, 5, 2.5, 0\"></label>\n        <label id=\"arTempPathLabel\">Temperaturreihe (°C)<input id=\"arTempPath\" value=\"10, 40, 90, 40, 10\"></label>\n        <label>Wiederholungen (Zyklen)<input id=\"arCycles\" type=\"number\" min=\"1\" max=\"30\" value=\"1\"></label>\n      </div>\n      <div class=\"ar-grid ar-fixed-meta\">\n  <label id=\"arFixedPressureLabel\">Konstanter Prüfdruck<input id=\"arFixedPressure\" type=\"number\" step=\"any\" value=\"5\"></label>\n  <label id=\"arFixedTempLabel\">Umgebungstemperatur (optional, °C)<input id=\"arFixedTemp\" type=\"number\" step=\"any\" placeholder=\"optional\"></label>\n</div>\n<div class=\"ar-grid\" id=\"arPressureReferenceSettings\">\n  <label>Sensortyp<select id=\"arSensorType\"><option value=\"gauge\">Relativdrucksensor (Überdruck)</option><option value=\"absolute\">Absolutdrucksensor</option></select></label>\n  <label>Referenzdruck vom Kalibrator<select id=\"arReferenceKind\"><option value=\"gauge\">Relativdruck (gegen Umgebung)</option><option value=\"absolute\">Absolutdruck</option></select></label>\n</div>\n<label id=\"arAmbientPressureLabel\" class=\"ar-ambient-field\" hidden>Gemessener Umgebungsdruck (gleiche Einheit wie Prüfdruck)\n  <input id=\"arAmbientPressure\" type=\"number\" min=\"0.00001\" step=\"any\" value=\"1.01325\">\n  <small>Wird verwendet, wenn der Kalibrator Relativdruck und der Sensor Absolutdruck angibt (oder umgekehrt). 1,01325 bar ist nur ein Beispiel – den tatsächlichen Umgebungsdruck eingeben.</small>\n</label>\n<p id=\"arPressureFormula\" class=\"ar-inline-tip\"></p>\n      <div class=\"ar-plan-preview\"><p id=\"arPlanStatus\"></p><div class=\"ar-plan-always-visible\"><strong>Alle geplanten Prüfpunkte</strong><pre class=\"ar-plan\" id=\"arPlanPreview\"></pre></div></div>\n      \n    </section>\n    <section class=\"ar-wizard-card\">\n      <h3>So funktioniert die Nachmessung</h3>\n      <p class=\"ar-inline-tip\">1. Stelle Druck und Temperatur am Prüfstand ein.</p>\n      <p class=\"ar-inline-tip\">2. Wenn die Bedingungen stabil sind, nimm den Prüfpunkt auf.</p>\n      <p class=\"ar-inline-tip\">3. Prüfe die gemessenen Sensorwerte und Abweichungen im Diagramm. Eine Toleranzbewertung kann optional aktiviert werden.</p>\n      <p class=\"ar-inline-tip\">Danach führt dich die Anwendung zum nächsten Punkt. Alle Versuche werden im lokalen Archiv gespeichert.</p>\n      <p id=\"arStartValidationStatus\" class=\"ar-start-validation-status\" role=\"alert\" hidden></p>\n      <button id=\"arStart\" class=\"primary ar-action-primary\">Nachmessung starten</button>\n      <div class=\"ar-calibration-tool\">\n        <span class=\"ar-calibration-tool-kicker\">Kalibrierwerkzeug · automatisch erkannt</span>\n        <strong id=\"arDetectedCalibrationTool\">Wird beim Verbinden erkannt</strong>\n        <small id=\"arDetectedCalibrationToolDetails\">Web-App und angeschlossener Kommunikationsadapter werden automatisch protokolliert. Externe Druck- und Temperaturmessmittel bitte bei Bedarf unten ergänzen.</small>\n      </div>\n      <details class=\"ar-optional-documentation\" id=\"arVerificationDocumentation\">\n        <summary>Weitere Protokollangaben (optional)</summary>\n        <p>Alle Angaben sind freiwillig und werden zusammen mit den Messungen archiviert.</p>\n        <div class=\"ar-grid\">\n          <label>Prüfer<input id=\"arVerificationOperator\" maxlength=\"120\" placeholder=\"Name oder Kürzel\"></label>\n          <label>Prüfort / Prüfstand<input id=\"arVerificationLocation\" maxlength=\"160\" placeholder=\"z. B. Labor 1\"></label>\n          <label>Prüfmittel / Zertifikatsreferenz<input id=\"arVerificationCertificate\" maxlength=\"200\" placeholder=\"z. B. Zertifikat-ID\"></label>\n        </div>\n        <label>Verwendete externe Messmittel (ein Eintrag pro Zeile)\n          <textarea id=\"arVerificationInstruments\" rows=\"3\" maxlength=\"3000\" placeholder=\"Gerät, Hersteller, Modell, Seriennummer ...\"></textarea>\n        </label>\n        <label>Zusätzliche Informationen / Bemerkungen\n          <textarea id=\"arVerificationNotes\" rows=\"3\" maxlength=\"4000\" placeholder=\"Prüfaufbau, besondere Bedingungen, Abweichungen ...\"></textarea>\n        </label>\n      </details>\n      <p class=\"ar-muted-explain\">Druckkalibrator und Klimakammer werden nicht automatisch gesteuert. Die Sollwerte müssen manuell eingestellt werden.</p>\n    </section>\n  </div>\n</div>\n"+
  '<div class="ar-results" id="arResults"><div class="ar-overview" id="archiveOverview"></div><div class="ar-files-panel"><div class="ar-files-head"><h3>Messdateien</h3><small id="archiveCount"></small></div><div class="ar-grid">'+
  '<select id="archiveSearchField" aria-label="Suchfeld"><option value="all">Suchen in: Alle Felder</option><option value="userId">User-ID (NVM) · exakt</option><option value="chipUid">Chip-UID (48 Bit)</option><option value="protocolId">Protokoll-ID (UUID)</option><option value="name">Name / Produkt / Datei</option><option value="date">Datum</option><option value="board">Adapter / Board / Firmware</option><option value="version">Softwareversion</option><option value="operator">Prüfer / Kürzel</option></select>'+
  '<input id="archiveSearch" type="search" aria-label="Suchbegriff" placeholder="Name, UID, Datum, Board oder Softwareversion"><small id="archiveSearchHint" class="ar-muted" role="status" hidden></small>'+
  '<select id="archiveFilterType"><option value="all">Alle Protokolltypen</option><option value="testlog">Test / Logging</option><option value="calibration">Kalibrierung</option><option value="verification">Nachmessung</option><option value="output">Ausgang</option></select>'+
  '<select id="archiveFilterStatus"><option value="all">Alle Ergebnisse</option><option value="completed">Abgeschlossen</option><option value="failed">Fehlerhaft</option><option value="incomplete">Unvollständig</option><option value="interrupted">Unterbrochen</option><option value="aborted">Abgebrochen</option></select></div>'+
  '<p class="ar-file-hint">Zwei Messdateien mit den Auswahlfeldern markieren und direkt vergleichen.</p><div class="ar-buttons"><button id="archiveCompare" disabled>0 von 2 Dateien markiert</button></div>'+
  '<div id="archiveRows" class="ar-rows"></div></div><div id="archiveDetails" class="ar-details"><div class="ar-details-placeholder"><h3>Messdatei auswählen</h3><p>Rechts erscheinen Messresultate, Gerätedaten, Signalverlauf und wichtige Ereignisse. Für den Direktvergleich links zwei Dateien markieren.</p></div></div></div>';
 }
 function init(){
  if(!$('archiveWorkspace'))return;
  $('archiveWorkspace').innerHTML=UI();
  window.ELMOS_PERSONAL_PROFILE?.applyDefaults();
  addPressureUI();
  mountVerificationAutomation();
  $('arPurpose').dispatchEvent(new Event('change'));
  const finishedActions=$('arExportCsv').parentElement;
  const rawButton=el('button','Rohdaten zur Abgleichoptimierung');rawButton.type='button';rawButton.id='arToOptimizer';finishedActions.append(rawButton);const optimizerButton=el('button','Abgleichoptimierung öffnen');optimizerButton.type='button';finishedActions.append(optimizerButton);optimizerButton.addEventListener('click',()=>{if(!window.ELMOS_ABGLEICHOPTIMIERUNG?.open)return note('Abgleichoptimierung nicht geladen',true);const home=window.ELMOS_HOME_NAVIGATION;if(home?.requestHome?.()===true){window.ELMOS_ABGLEICHOPTIMIERUNG.open(false)}else note('Zuerst zur Hauptseite zurückkehren.',true)});
  const jsonButton=el('button','JSON mit Rohdaten');jsonButton.type='button';finishedActions.append(jsonButton);
  const nextButton=el('button','Weiteren Sensor messen');nextButton.type='button';finishedActions.append(nextButton);
  jsonButton.addEventListener('click',()=>download(S.finishedReview,'json').catch(e=>note(e.message,true)));
  rawButton.addEventListener('click',()=>{try{const record=S.finishedReview;if(!record)throw Error('Kein Prüfprotokoll');const api=window.ELMOS_ABGLEICHOPTIMIERUNG;if(!api?.acceptVerification)throw Error('Abgleichoptimierung nicht geladen');const outcome=api.acceptVerification(record);note(outcome)}catch(e){note(e.message,true)}});
  nextButton.addEventListener('click',()=>{S.finishedReview=null;$('arPointKey').value='-1';$('arVerificationDutNumber').value='';renderActive();note('Nächsten Sensor verbinden. Messplan bleibt erhalten; Druckbereich und Referenzen prüfen.');});
  if(window.ELMOS_ARCHIVE_PHOTOS?.mount){
   const mount=window.ELMOS_ARCHIVE_PHOTOS.mount;
   const setup=el('div');$('arVerificationDocumentation').append(setup);
   const setupPanel=mount(setup,{getPhotos:()=>S.pendingPhotos,
    onChange:async next=>{S.pendingPhotos=clone(next)}});
   const active=el('div');$('arMeasureControls').append(active);
   const activePanel=mount(active,{getPhotos:()=>S.record?.type==='verification'?S.record.photos||[]:[],
    onChange:next=>{
     if(S.record?.type!=='verification')throw Error('Keine laufende Nachmessung.');
     return setPhotos(S.record,next);
    }});
   const finished=el('div');$('arFinishedMetadata').after(finished);
   const finishedPanel=mount(finished,{getPhotos:()=>S.finishedReview?.photos||[],
    onChange:next=>{
     if(!S.finishedReview)throw Error('Kein abgeschlossenes Prüfprotokoll vorhanden.');
     return setPhotos(S.finishedReview,next);
    }});
   S.photoPanels={setup:setupPanel,active:activePanel,finished:finishedPanel};
  }
  $('archiveOpen').addEventListener('click',()=>open('archive'));
  $('verificationOpen').addEventListener('click',()=>open('verification'));
  $('classicArchiveOpen')?.addEventListener('click',()=>open('archive'));
  $('classicVerificationOpen')?.addEventListener('click',()=>open('verification'));
  $('archiveClose').addEventListener('click',()=>window.ELMOS_HOME_NAVIGATION?.requestHome?.());
  $('archiveChoose').addEventListener('click',()=>chooseFolder().catch(folderError));
  $('settingsArchiveChoose')?.addEventListener('click',()=>chooseFolder().catch(folderError));
  $('settingsArchiveGrant')?.addEventListener('click',()=>grantFolderAccess().catch(folderError));
  $('settingsArchivePathSave')?.addEventListener('click',()=>saveFolderPathLabel().catch(folderError));
  $('settingsArchivePathInput')?.addEventListener('keydown',event=>{
   if(event.key!=='Enter')return;
   event.preventDefault();
   void saveFolderPathLabel().catch(folderError);
  });
  $('archiveRefresh').addEventListener('click',()=>refresh());
  $('archiveStartCalibration').addEventListener('click',()=>ensureCalibration().then(()=>note('Kalibrierprotokoll gestartet. Jetzt wie gewohnt abgleichen.')).catch(e=>note(e.message,true)));
  $('arStart').addEventListener('click',()=>{if(autoBusy)return;void (autoMode?runVerificationAutomation():startVerification()).catch(e=>note(e.message,true))});
  for(const id of ['arCalMin','arCalMax','arPressurePath','arTempPath','arFixedPressure',
   'arFixedTemp','arCycles','arAmbientPressure','arToleranceP','arToleranceT']){
   $(id)?.addEventListener('input',()=>clearPlannerError(id));
   $(id)?.addEventListener('change',()=>clearPlannerError(id));
  }
  $('arReturnHome').addEventListener('click',close);
  $('arReturnHomeBottom').addEventListener('click',close);
  $('arExportPdf').addEventListener('click',()=>exportVerificationPdf(S.finishedReview));
  $('arExportPdfBottom').addEventListener('click',()=>exportVerificationPdf(S.finishedReview));
  $('arExportCsv').addEventListener('click',()=>
   download(S.finishedReview,'csv').catch(e=>note(e.message,true)));
  $('arMeasure').addEventListener('click',()=>{if(!autoBusy)void measure()});

  // Span always follows the calibration endpoints.
  $('arToleranceP').addEventListener('input',()=>{if(S.record?.type==='verification')renderStep()});
  $('arEnableTolerance').addEventListener('change',()=>{
   if(S.record?.type==='verification')renderStep();
  });
  const skip=el('div',null,'ar-inline-tip');skip.id='arSkipInline';skip.hidden=true;skip.innerHTML='<p id="arSkipText"></p><button type="button" id="arSkipYes">Überspringen</button> <button type="button" id="arSkipNo">Abbrechen</button>';$('arNext').parentElement.after(skip);$('arSkipYes').addEventListener('click',()=>{skip.hidden=true;S.skipConfirmed=true;advance().catch(e=>note(e.message,true)).finally(()=>S.skipConfirmed=false)});$('arSkipNo').addEventListener('click',()=>{skip.hidden=true;S.skipConfirmed=false});
  $('arNext').addEventListener('click',()=>{if(!autoBusy)void advance().catch(e=>note(e.message,true))});
  $('arPrevious').addEventListener('click',()=>{if(!autoBusy)previous()});
  $('arEndVerification').addEventListener('click',()=>{if(!autoBusy)void endVerification().catch(e=>note(e.message,true))});
  $('arEndCalibration').addEventListener('click',()=>{
   const m=bridge()?.meta?.(),complete=!!(m?.nvmDone&&(S.record?.type==='output'||m?.calVerified));
   finalise(complete?'completed':'incomplete').then(saved=>note(saved?
    'Kalibrierprotokoll archiviert: '+(complete?'NVM geschrieben':'unvollständig')+'.':
    'Keine Messdaten vorhanden – kein Kalibrierprotokoll gespeichert.')).catch(e=>note(e.message,true));
  });
  $('arAbort').addEventListener('click',()=>{if(autoBusy){autoCancel=true;syncAutoActive();autoStatus('Abbruch angefordert. Laufende Geräteantwort wird beendet.','shutdown');return}void finalise('aborted').then(saved=>
   note(saved?'Vorgang abgebrochen und archiviert.':'Leerer Vorgang verworfen – kein Protokoll gespeichert.')
  ).catch(e=>note(e.message,true))});
  $('arSaveCurrent').addEventListener('click',()=>flush().then(()=>note('Zwischenstand gespeichert.')).catch(e=>note(e.message,true)));
  $('arMode').addEventListener('change',()=>{modeUI();preview()});
  for(const id of ['arSensorType','arReferenceKind'])
   $(id).addEventListener('change',()=>{modeUI();preview()});
  $('arPressureUnit').addEventListener('change',onUnitChange);
  $('arPressureEntryMode').addEventListener('change',onEntryChange);
  for(const id of ['arCalMin','arCalMax'])$(id).addEventListener('input',preview);
  $('arAmbientPressure').addEventListener('input',modeUI);
  for(const id of ['arPressurePath','arTempPath','arCycles','arFixedPressure','arFixedTemp'])
   $(id).addEventListener('input',preview);

  $('archiveSearch').addEventListener('input',()=>{syncArchiveSearchField();renderList()});
  $('archiveSearchField').addEventListener('change',()=>{syncArchiveSearchField();renderList();$('archiveSearch').focus()});
  for(const id of ['archiveFilterType','archiveFilterStatus'])$(id).addEventListener('change',renderList);
  $('archiveCompare').addEventListener('click',compare);
  modeUI();preview();renderActive();renderList();refreshDetectedCalibrationTool();
  void refreshFolderSettings();
  const initialRevision=folderSelectionRevision;
  remembered('read').then(async dir=>{
   if(!dir||initialRevision!==folderSelectionRevision)return;
   S.dir=dir;S.folderName=dir.name;
   text('archiveFolder',dir.name+' · '+ui('Ordner vorgemerkt','folder remembered'));
   await loadFolderPathLabel(dir,initialRevision);
   if(initialRevision!==folderSelectionRevision)return;
   await refreshFolderSettings();
   if(initialRevision!==folderSelectionRevision)return;
   if(await permitted(false))await refresh();
   else note(ui('Archivordner vorgemerkt. Schreibzugriff in den Einstellungen erneut freigeben.','Archive folder remembered. Please re-authorize write access in Settings.'));
  }).catch(()=>{void refreshFolderSettings()});
 }
 function open(view='archive'){
  if(autoBusy){note('Automatik zuerst sicher beenden.',true);return}
  if(window.ELMOS_TEST_LOGGER?.isBusy()){
   window.ELMOS_TEST_LOGGER.warn('Testaufzeichnung läuft. Bitte zuerst beenden, bevor du die Ansicht wechselst.');
   return;
  }
  S.view=view==='verification'?'verification':'archive';
  $('archiveWorkspace').classList.toggle('ar-guided-verification',S.view==='verification');
  if(S.view==='verification'){if(!S.record)window.ELMOS_PERSONAL_PROFILE?.applyDefaults();refreshDetectedCalibrationTool();autoCalibrationRange();}
  text('arViewTitle',S.view==='verification'?'Nachmessung & Charakterisierung':'Kalibrierarchiv');
  text('arViewSubtitle',S.view==='verification'?
   'Druck- und Temperaturprüfpläne mit Hysterese und vollständigem lokalen Protokoll':
   'Abgleiche, Tests und Prüfergebnisse lokal durchsuchen, vergleichen und exportieren');
  document.documentElement.classList.add('archive-active');
  $('archiveWorkspace').hidden=false;
  renderActive();
 }
 function openAutomaticVerification(axis='pressure'){
  if(autoBusy||S.record||window.ELMOS_BETA.otherBusy('verification')||!window.ELMOS_BETA.task('verify',axis)||!$('arAutoToggle'))return false;
  open('verification');if(S.view!=='verification'||$('archiveWorkspace').hidden)return false;
  $('arMode').value=axis;$('arMode').dispatchEvent(new Event('change'));if(!autoMode)$('arAutoToggle').click();return true;
 }
 function close(){
  if(autoBusy){note('Automatik zuerst sicher beenden.',true);return}
  document.documentElement.classList.remove('archive-active');
  $('archiveWorkspace').hidden=true;
  S.finishedReview=null;
 }
 return {init,open,openVerification:()=>open('verification'),openAutomaticVerification,close,begin,beginAutomaticVerification,beginAutomaticLogging,ensureCalibration,event,trace,appendTelemetry,streamRows,download,exportLoggingPdf,exportVerificationPdf,exportCalibrationPdf,setPhotos,flush,finalise,interrupted,
  chooseFolder,grantFolderAccess,prepareCalibrationFolder,refreshFolderSettings,saveFolderPathLabel,loadFolderPathLabel,findDisplayCalibration,
  getComparisonReadFolder:()=>S.dir,
  optimizationCatalog:()=>S.records.filter(r=>r.type==='verification').map(r=>C.optimizationInfo(r)),
  optimizationRecord:id=>S.records.find(r=>r.id===id)||null,
  reloadOptimizationCatalog:async()=>{if(S.record||S.measuring)throw Error('Laufende Messung zuerst abschliessen.');if(!S.dir)throw Error('Noch kein Archivordner ausgewählt.');if(!await permitted(false))throw Error('Archivordner zuerst freigeben.');await refresh();return S.records.filter(r=>r.type==='verification').map(r=>C.optimizationInfo(r));},
  get active(){return !!S.record},get current(){return S.record},get view(){return S.view},
  get isMeasuring(){return S.measuring},get isFinishing(){return S.finishing||autoBusy},get isAutomaticBusy(){return autoBusy},refresh};
})();
if(typeof window!=='undefined'){
 window.ELMOS_ARCHIVE=ELMOS_ARCHIVE;
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ELMOS_ARCHIVE.init);
 else ELMOS_ARCHIVE.init();
}
