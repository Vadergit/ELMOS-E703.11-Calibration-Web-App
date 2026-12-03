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
 async function list(storage,expected,digest=sha256){
  const start=prefix(expected),found=[],invalid=[];
  for(let i=0;i<storage.length;i++){
   const key=storage.key(i);
   if(!key||!key.startsWith(start))continue;
   try{
    const raw=storage.getItem(key),body=await open(raw,expected,digest);
    if(key!==start+body.calibrationUuid+':'+body.savedAt)throw Error('Recovery-Index stimmt nicht.');
    found.push({key,raw,body});
   }catch(error){invalid.push({key,error:String(error.message||error)});}
  }
  found.sort((a,b)=>b.body.savedAt.localeCompare(a.body.savedAt));
  return {found,invalid};
 }
 // Compare validated JSON values, not insertion order of object properties.
 function sameValue(a,b){try{checkJson(a);checkJson(b);return canonical(a)===canonical(b)}catch(_){return false}}
 return Object.freeze({SCHEMA,seal,open,store,list,filename,sameValue});
});
