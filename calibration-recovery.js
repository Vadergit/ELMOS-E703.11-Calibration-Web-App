/* Recovery file envelope. No hardware access and no write authorisation. */
'use strict';
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.ELMOS_CALIBRATION_RECOVERY=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const SCHEMA='elmos-calibration-recovery/v1',PREFIX='elmos-recovery-v1:';
 const MAX_CHARS=4_000_000;
 function uid(v){
  if(typeof v!=='string'||!/^([0-9a-f]{12})$/i.test(v))throw Error('Ungültige Hardware-UID.');
  return v.toUpperCase();
 }
 function uuid(v){
  if(typeof v!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw Error('Ungültige Abgleich-UUID.');
  return v.toLowerCase();
 }
 function canonical(v){
  if(v===null||typeof v!=='object')return JSON.stringify(v);
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 }
 function object(v){return !!v&&typeof v==='object'&&!Array.isArray(v);}
 function checkJson(v,depth=0){
  if(depth>48)throw Error('Recovery-Datei zu tief verschachtelt.');
  if(v===null||typeof v==='string'||typeof v==='boolean')return;
  if(typeof v==='number'&&Number.isFinite(v))return;
  if(Array.isArray(v)){for(const x of v)checkJson(x,depth+1);return;}
  if(object(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)){
   for(const [k,x] of Object.entries(v)){
    if(['__proto__','constructor','prototype'].includes(k))throw Error('Unzulässiger Datenschlüssel.');
    checkJson(x,depth+1);
   }
   return;
  }
  throw Error('Recovery enthält nicht serialisierbare Daten.');
 }
 function checkBody(body){
  if(!object(body)||body.schema!==SCHEMA||body.hardwareUid!==uid(body.hardwareUid)||body.calibrationUuid!==uuid(body.calibrationUuid))throw Error('Recovery-Schema oder Identität ungültig.');
  if(typeof body.savedAt!=='string'||!Number.isFinite(Date.parse(body.savedAt))||new Date(body.savedAt).toISOString()!==body.savedAt)throw Error('Recovery-Zeitstempel ungültig.');
  if(typeof body.appVersion!=='string'||!body.appVersion.trim()||body.appVersion.length>80||typeof body.demo!=='boolean'||!object(body.snapshot))throw Error('Recovery-Metadaten ungültig.');
  checkJson(body);
 }
 async function sha256(s){
  if(!globalThis.crypto?.subtle||typeof TextEncoder==='undefined')throw Error('SHA-256 im Browser nicht verfügbar.');
  const hash=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
 }
 async function seal({hardwareUid,calibrationUuid,savedAt=new Date().toISOString(),appVersion,demo,snapshot},digest=sha256){
  const body={schema:SCHEMA,hardwareUid:uid(hardwareUid),calibrationUuid:uuid(calibrationUuid),savedAt,appVersion,demo,snapshot};
  checkBody(body);
  const payload=canonical(body);
  if(payload.length>MAX_CHARS)throw Error('Recovery-Datei zu gross.');
  const checksum=await digest(payload);
  if(!/^[a-f0-9]{64}$/.test(checksum))throw Error('Ungültige Prüfsumme.');
  return JSON.stringify({body:JSON.parse(payload),checksum},null,2);
 }
 async function open(raw,expected,digest=sha256){
  if(typeof raw!=='string'||raw.length>MAX_CHARS*3)throw Error('Recovery-Datei ungültig oder zu gross.');
  if(!expected||typeof expected.demo!=='boolean')throw Error('Zielkontext fehlt.');
  let file;try{file=JSON.parse(raw)}catch(_){throw Error('Recovery-Datei ist kein gültiges JSON.');}
  if(!object(file)||!object(file.body)||!(/^[a-f0-9]{64}$/.test(file.checksum||'')))throw Error('Recovery-Dateiformat ungültig.');
  checkBody(file.body);
  if(file.body.hardwareUid!==uid(expected.hardwareUid)||file.body.demo!==expected.demo)throw Error('Recovery gehört nicht zum verbundenen Sensor oder Betriebsmodus.');
  const payload=canonical(file.body);
  if(payload.length>MAX_CHARS||await digest(payload)!==file.checksum)throw Error('Recovery-Prüfsumme stimmt nicht.');
  return file.body; // Envelope only: a hardware-specific restore validator remains mandatory.
 }
 function prefix(expected){
  if(typeof expected.demo!=='boolean')throw Error('Betriebsmodus fehlt.');
  return PREFIX+(expected.demo?'demo:':'real:')+uid(expected.hardwareUid)+':';
 }
 function filename(body){
  checkBody(body);
  return 'ELMOS_RECOVERY_'+(body.demo?'DEMO_':'')+'UID-'+body.hardwareUid+'_'+body.calibrationUuid+'_'+body.savedAt.replace(/[:.]/g,'-')+'.json';
 }
 async function store(storage,raw,expected,digest=sha256){
  const body=await open(raw,expected,digest);
  const key=prefix(expected)+body.calibrationUuid+':'+body.savedAt;
  // Never silently overwrite a different backup at an identical key.
  const prior=storage.getItem(key);
  if(prior!==null&&prior!==raw)throw Error('Recovery-Schlüssel bereits belegt.');
  storage.setItem(key,raw);
  if(storage.getItem(key)!==raw)throw Error('Recovery konnte nicht lokal verifiziert werden.');
  return {key,filename:filename(body),body};
 }
 // Lifecycle metadata is separate from immutable, checksum-protected backups.
 function retiredKey(expected){return 'elmos-recovery-retired-v1:'+prefix(expected);}
 function retiredThrough(storage,expected){
  const raw=storage.getItem(retiredKey(expected));if(raw===null)return '';
  const meta=JSON.parse(raw);
  if(!object(meta)||typeof meta.at!=='string'||!Number.isFinite(Date.parse(meta.at))||new Date(meta.at).toISOString()!==meta.at)throw Error('Recovery-Lebenszyklus ungültig.');
  return meta.at;
 }
 function retire(storage,expected,{at=new Date().toISOString(),reason}={}){
  if(!['nvm-verified','new-calibration','discarded','points-invalidated'].includes(reason)||typeof at!=='string'||!Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at)throw Error('Ungültiger Recovery-Abschluss.');
  const previous=retiredThrough(storage,expected);
  if(previous>=at)return;
  const key=retiredKey(expected),raw=JSON.stringify({at,reason});
  storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw Error('Recovery-Abschluss konnte nicht gespeichert werden.');
 }
 // Keep the exact previous local draft, even if a new measurement later replaces it.
 function archiveLocalDraft(storage,hardwareUid,raw,{at=new Date().toISOString()}={}){
  const id=uid(hardwareUid),active='elmos-calibration-draft-v1:'+id;
  if(!raw)return null;
  if(storage.getItem(active)!==raw)throw Error('Messpunktentwurf wurde geändert. Kein neuer Abgleich gestartet.');
  if(typeof at!=='string'||!Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at)throw Error('Ungültiger Sicherungszeitpunkt.');
  const key='elmos-calibration-draft-archived-v1:'+id+':'+at;
  const existing=storage.getItem(key);
  if(existing!==null&&existing!==raw)throw Error('Entwurfssicherung existiert bereits. Bitte erneut versuchen.');
  if(existing===null)storage.setItem(key,raw);
  if(storage.getItem(key)!==raw||storage.getItem(active)!==raw)throw Error('Entwurfssicherung nicht bestätigt. Original bleibt erhalten.');
  return key;
 }
 async function list(storage,expected,digest=sha256){
  const start=prefix(expected),found=[],invalid=[],inactive=[],cutoff=retiredThrough(storage,expected);
  for(let i=0;i<storage.length;i++){
   const key=storage.key(i);
   if(!key||!key.startsWith(start))continue;
   try{
    const raw=storage.getItem(key),body=await open(raw,expected,digest);
    if(key!==start+body.calibrationUuid+':'+body.savedAt)throw Error('Recovery-Index stimmt nicht.');
    (cutoff&&body.savedAt<=cutoff?inactive:found).push({key,raw,body});
   }catch(error){invalid.push({key,error:String(error.message||error)});}
  }
  found.sort((a,b)=>b.body.savedAt.localeCompare(a.body.savedAt));
  return {found,invalid,inactive};
 }
 // Compare validated JSON values, not insertion order of object properties.
 function matchingOriginal(entries,words){
  const valid=w=>Array.isArray(w)&&w.length===64&&w.every(v=>Number.isInteger(v)&&v>=0&&v<=65535);
  if(!valid(words))throw Error('Aktuelles NVM nicht vollständig bestätigt.');
  const found=[],stale=[];for(const entry of entries){const original=entry.body.snapshot.draft?.words;(valid(original)&&original.every((v,i)=>v===words[i])?found:stale).push(entry);}return {found,stale};
 }
 function selectActive(entries,active){
  if(active)return [active];
  // No silent fallback to an earlier calibration if the latest fails validation.
  return entries.length?[entries[0]]:[];
 }
 function resumeStage({stage,complete,afeRestored=false,pointCount=0}){
  if(!pointCount)return afeRestored?4:Math.min(3,Math.max(1,Number(stage)||3));
  if(!complete)return 4;
  return Number(stage)>=5?5:4;
 }
 function validateDspEvidence(saved,current){
  if(!saved||saved.version!==1||!current)return null;
  for(const key of ['uid','words','points','fit','hardware','settings'])if(!sameValue(saved[key],current[key]))return null;
  const cfg=saved.settings,records=saved.records;
  if(!cfg||!Number.isInteger(cfg.count)||cfg.count<1||cfg.count>10||!Number.isFinite(cfg.tolerance)||cfg.tolerance<=0||
    !Number.isFinite(cfg.pmin)||!Number.isFinite(cfg.pmax)||cfg.pmax<=cfg.pmin||!Number.isFinite(cfg.limit)||cfg.limit<=0||
    !Array.isArray(cfg.refs)||cfg.refs.length!==cfg.count||!Array.isArray(records)||records.length>cfg.count)return null;
  const span=cfg.pmax-cfg.pmin,accepted=[];
  for(const p of records){
   if(!p||!Number.isInteger(p.slot)||p.slot<0||p.slot>=cfg.count||accepted.some(x=>x.slot===p.slot)||
      !Number.isFinite(p.pressure)||p.pressure<cfg.pmin||p.pressure>cfg.pmax||!Number.isFinite(p.temperature)||p.temperature< -40||p.temperature>125||
      !sameValue([p.pressure,p.temperature],cfg.refs[p.slot])||!Number.isInteger(p.actual)||p.actual< -32768||p.actual>32767||
      !Number.isInteger(p.statusSync)||!(p.statusSync&8)||(p.statusSync&0x400)||!Number.isFinite(p.expected)||!Number.isFinite(p.errorBar))return null;
   const target=2*cfg.limit*(p.pressure-cfg.pmin)/span-cfg.limit,deviation=(p.actual-target)/(2*cfg.limit)*span;
   if(Math.abs(target-p.expected)>1e-8||Math.abs(deviation-p.errorBar)>1e-8||Math.abs(deviation)>cfg.tolerance)return null;
   if(accepted.some(x=>Math.abs(x.pressure-p.pressure)<=span*.1&&Math.abs(x.temperature-p.temperature)<10))return null;
   if(cfg.temperatureCheck&&(!Number.isFinite(cfg.tempTolerance)||cfg.tempTolerance<=0||!Number.isInteger(p.measuredTemp)||p.measuredTemp<=-32768||p.measuredTemp>=32767||!Number.isFinite(p.temperatureErrorC)||Math.abs(p.temperatureErrorC)>cfg.tempTolerance))return null;
   accepted.push(p);
  }
  return accepted;
 }
 function outputResumeStage({stage,outputConfirmed,alarmSkipped}){
  if(!outputConfirmed||Number(stage)<8)return 7;
  if(Number(stage)>=9&&alarmSkipped)return 9;
  return 8;
 }
 function sameValue(a,b){try{checkJson(a);checkJson(b);return canonical(a)===canonical(b)}catch(_){return false}}
 // Only documented frontend controls, through existing guarded RAM methods.
 async function restoreFrontEnd({saved,gains,decodeGain,encodeGain,filterCatalog,guard,readProfile,writeGain,writeSupply,writeFilter,onProgress=()=>{}}){
  const word=v=>Number.isInteger(v)&&v>=0&&v<=65535;
  const addresses=[0x14,0x16,0x18,0x1A,0x1C];
  if(!saved||!addresses.every(a=>word(saved[a])))throw Error('Gesicherte AFE-/Filterregister fehlen oder sind ungültig.');
  const targetGain=decodeGain(saved[0x1C]),targetSupply=saved[0x1A]&3,targetFilter=addresses.slice(0,3).map(a=>saved[a]);
  if(!sameValue(targetGain,gains))throw Error('Gesicherte AFE-Stufen stimmen nicht mit dem rückgelesenen Register überein.');
  if((saved[0x1A]&0x0C00)!==0x0C00||targetSupply>2)throw Error('Gesicherte Brückenspannung ungültig.');
  const read=async()=>{await guard();const p=await readProfile();await guard();if(!addresses.every(a=>word(p?.[a])))throw Error('AFE-Rücklesung unvollständig.');return p;};
  let current=await read();decodeGain(current[0x1C]);
  if((current[0x1A]&0x0C00)!==0x0C00)throw Error('Aktuelle Brückenkonfiguration ungültig.');
  if(current[0x1C]!==saved[0x1C]&&encodeGain(current[0x1C],targetGain)!==saved[0x1C])throw Error('Gesicherte AFE-Konfiguration enthält nicht freigegebene Änderungen.');
  if(((current[0x1A]^saved[0x1A])&0xFFFC)!==0)throw Error('Gesicherte Brückenkonfiguration enthält nicht freigegebene Änderungen.');
  const filterSame=p=>targetFilter.every((v,i)=>v===p[addresses[i]]);
  const filterIndex=filterCatalog.findIndex(words=>sameValue(words,targetFilter));
  if(!filterSame(current)&&filterIndex<0)throw Error('Individueller gespeicherter ADC-Filter kann nicht automatisch übernommen werden.');
  const step=async(label,write,verify)=>{onProgress(label);await guard();if(await write()===false)throw Error(label+' fehlgeschlagen.');current=await read();if(!verify(current))throw Error(label+' nicht durch Rücklesen bestätigt.');};
  if((current[0x1A]&3)!==targetSupply)await step('Brückenspannung wiederherstellen',()=>writeSupply(targetSupply,current),p=>p[0x1A]===saved[0x1A]);
  if(!filterSame(current))await step('ADC-Filter wiederherstellen',()=>writeFilter(filterIndex,current),filterSame);
  if(current[0x1C]!==saved[0x1C])await step('AFE (PGA1, PGA2, Offset, Polarität) wiederherstellen',()=>writeGain(targetGain),p=>p[0x1C]===saved[0x1C]);
  current=await read();
  if(!addresses.every(a=>current[a]===saved[a]))throw Error('Gesamtes AFE-/Filterprofil nicht bestätigt.');
  return current;
 }
 return Object.freeze({SCHEMA,seal,open,store,list,filename,sameValue,restoreFrontEnd,retire,archiveLocalDraft,matchingOriginal,selectActive,resumeStage,retiredThrough,validateDspEvidence,outputResumeStage});
});
