'use strict';
(function(root){
const word=v=>Number.isInteger(v)&&v>=0&&v<=65535;
const hex=(v,n=4)=>Number.isInteger(v)?v.toString(16).toUpperCase().padStart(n,'0'):null;
const validUid=uid=>typeof uid==='string'&&/^[0-9A-F]{12}$/.test(uid)&&(parseInt(uid.slice(0,4),16)&0xFFF8)===0x0020&&!['00000000','FFFFFFFF'].includes(uid.slice(4));
const map=Object.freeze([[0x00,13,'CFG'],[0x02,14,'CFG'],[0x04,16,'CFG_EN'],[0x06,17,'CFG_SPI_I2C'],[0x08,18,'CFG_PADS0'],[0x0A,19,'CFG_PADS1'],[0x0C,20,'CFG_PADS2'],[0x0E,21,'CFG_PERIOD'],[0x10,22,'CFG_AODO'],[0x14,24,'Filter'],[0x16,25,'Filter'],[0x18,26,'Filter'],[0x1A,27,'CFG_AFE0'],[0x1C,28,'CFG_AFE1'],[0x1E,29,'CFG_AFE2'],...Array.from({length:24},(_,i)=>[0x6C+2*i,31+i,'DSP-Koeffizient']),[0x9C,55,'Alarm LO'],[0x9E,56,'Alarm HI'],[0xA0,57,'AODO Offset'],[0xA2,58,'AODO Gain'],[0xA4,59,'AODO Limit LO'],[0xA6,60,'AODO Limit HI'],[0xA8,61,'Alarm'],[0xAA,62,'Alarm']].map(Object.freeze));
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===64&&b.length===64&&a.every((v,i)=>word(v)&&v===b[i]);
function verifyOriginal(cal,uid,words){
 if(!validUid(uid))throw Error('Chip-UID nicht plausibel.');
 if(!Array.isArray(words)||words.length!==64||!words.every(word))throw Error('64 gültige NVM-Wörter erforderlich.');
 if(hex(words[1])+hex(words[0])!==uid.slice(4))throw Error('NVM-Seriennummer stimmt nicht mit Chip-UID überein.');
 if(cal.crc8(words)!==(words[15]>>>8))throw Error('Original-NVM CRC8 ungültig.');
 if(cal.crc16(words)!==words[63])throw Error('Original-NVM CRC16 ungültig.');
 const startup=cal.oneWireStartupStatus(words);if(Array.isArray(startup.errors))Object.freeze(startup.errors);
 return Object.freeze({uid,words:Object.freeze(words.slice()),crc8:true,crc16:true,startup:Object.freeze(startup)});
}
function communicationMatches(cal,words,actual,address,options={}){
 if(cal.oneWireBootRegisterMatches(words,actual,address,options))return true;
 // The v0.41/v0.41.3 firmware explicitly transmits CFG_SPI_I2C=0x6C05
 // in its documented recovery broadcast. Require a real UID-bound switched
 // startup and reported recovery; do not accept arbitrary changed bits.
 return address===6&&options.startupAccess===true&&options.psscRecovery===true&&[0x6C02,0x6C06].includes(words[17])&&actual===0x6C05;
}
function inspect(cal,original,ram,{identityBefore,identityAfter,method='unknown',startupAccess=false,psscRecovery=false,r5Handoff=false}={}){
 if(!original||!ram)throw Error('Original-NVM und RAM erforderlich.');
 const identity=identityBefore===original.uid&&identityAfter===original.uid;
 const rows=map.map(([address,index,name])=>{
  const saved=original.words[index],actual=ram[address];let status=!word(actual)?'missing':saved===actual?'equal':'different';
  if(status==='different'&&[6,10].includes(address)&&communicationMatches(cal,original.words,actual,address,{startupAccess,psscRecovery,r5Handoff}))status='documented-communication';
  if(status==='different'&&address===14&&saved===0&&actual===1&&cal.uncalibratedPressureBlank(original.words))status='documented-measurement';
  return {address,index,name,nvm:saved,ram:word(actual)?actual:null,status};
 });
 const unexpected=rows.filter(x=>x.status==='different'),missing=rows.filter(x=>x.status==='missing');
 return {schema:'ELMOS-NVM-SESSION-v1',uid:original.uid,method,identity,crc8:true,crc16:true,rows,unexpected:unexpected.length,missing:missing.length,
  comparisonComplete:identity&&!missing.length,communicationVerified:identity,measurementState:'not-verified-by-register-comparison',
  writePermission:false,assessment:!identity?'identity-mismatch':missing.length?'incomplete':unexpected.length?'differences-review':'baseline-compared'};
}
// Normalization never writes boot/communication/factory registers. In
// particular no CFG_EN, CFG_SPI_I2C, CFG_PADS*, CFG_AODO, CM or unlock words.
// First-calibration / single-shot / invalid profiles stay in their existing
// dedicated validated paths. The live ADC/DSP state is independently tested.
const writable=Object.freeze([0x0E,0x14,0x16,0x18,0x1A,0x1C,0x1E,...Array.from({length:24},(_,i)=>0x6C+2*i),0x9C,0x9E,0xA0,0xA2,0xA4,0xA6,0xA8,0xAA]);
function normalizationPlan(cal,original,ram,opts={}){
 const comparison=inspect(cal,original,ram,opts),w=original.words;
 const changes=comparison.rows.filter(r=>r.status==='different'&&writable.includes(r.address)).map(r=>({address:r.address,from:r.ram,to:r.nvm,index:r.index,name:r.name}));
 const blocked=comparison.rows.filter(r=>r.status==='different'&&!writable.includes(r.address));
 const errors=[];
 if(!comparison.comparisonComplete)errors.push('RAM-Vergleich oder UID unvollständig.');
 if(!original.startup.ok)errors.push('Original-NVM: '+original.startup.errors.join('; '));
 if(w[21]!==1||(w[16]&3)!==2||!(w[28]&0x0800)||(w[28]&0xE000)||(w[27]&cal.SVDD_MASK)===cal.SVDD_MASK)errors.push('Kein validiertes kontinuierliches Messprofil; bestehende Erstabgleich-/Messprofilaktivierung verwenden.');
 if(blocked.length)errors.push('Geschützte RAM-Abweichungen: '+blocked.map(x=>'0x'+hex(x.address,2)).join(', '));
 return {eligible:!errors.length,errors,changes,blocked,comparison,writePermission:false};
}
async function applyNormalization(io,plan,uid){
 if(!plan?.eligible||!validUid(uid)||plan.comparison?.uid!==uid||plan.comparison?.comparisonComplete!==true)throw Error('RAM-Normalisierungsplan nicht freigegeben.');
 const check=async()=>{if(await io.uid()!==uid)throw Error('Sensoridentität nicht bestätigt.');};
 const applied=[];
 if(!Array.isArray(plan.changes)||new Set(plan.changes.map(c=>c.address)).size!==plan.changes.length)throw Error('RAM-Plan enthält doppelte oder ungültige Register.');
 await check();
 for(const c of plan.changes)if(!writable.includes(c.address)||!word(c.from)||!word(c.to)||await io.read(c.address)!==c.from)throw Error('RAM vor Normalisierung geändert oder Register nicht freigegeben.');
 if(!plan.changes.length){await check();return {applied,verified:true};}
 await io.idle();
 for(const c of plan.changes){
  await check();
  if(await io.read(c.address)!==c.from)throw Error('RAM vor Schreiben geändert.');
  await io.write(c.address,c.to);
  if(await io.read(c.address)!==c.to)throw Error('RAM-Rücklesung fehlgeschlagen: 0x'+hex(c.address,2));
  applied.push(c);
 }
 await io.start();await check();
 for(const c of applied)if(await io.read(c.address)!==c.to)throw Error('RAM nach Messstart verändert.');
 await check();
 return {applied,verified:true};
}
async function reconnectStress(io,{uid,count=1}={}){
 if(!validUid(uid)||![1,5,20].includes(count))throw Error('Kaltstart-Testparameter ungültig.');
 const rows=[];let last=null;
 for(let i=0;i<count;i++){
  if(io.cancelled?.())break;
  const t=io.now?io.now():Date.now();
  last=await io.reconnect();
  const ok=last?.uid===uid&&!!last?.access&&last.access.uid===uid&&[25000,100000,125000,187500].includes(last.access.baud)&&['PLC START','PLC RECOVER START'].includes(last.access.mode);
  const row={i:i+1,ok,uid:last?.uid||null,baud:last?.access?.baud||null,method:last?.access?.ram?'ram-assisted':last?.access?.mode||null,cookieStages:last?.access?.cookieStages||[],durationMs:Math.max(0,(io.now?io.now():Date.now())-t),result:last};
  rows.push(row);io.note?.(row);
  if(!ok)break;
 }
 return {requested:count,completed:rows.length,passed:rows.filter(r=>r.ok).length,verified:rows.length===count&&rows.every(r=>r.ok),recoveryCycles:rows.filter(r=>r.ok&&(r.result.access.ram===true||r.result.access.mode==='PLC RECOVER START')).length,rows,last};
}
function verifyTarget(cal,original,target,{allowTimedOneWire=false,declaredChanges=null}={}){
 if(!original||!Array.isArray(target)||target.length!==64||!target.every(word))throw Error('NVM-Zielabbild ungültig.');
 if(!target.slice(0,16).every((v,i)=>v===original.words[i]))throw Error('Factory-/Identitätsbereich verändert.');
 if(cal.crc8(target)!==(target[15]>>>8)||cal.crc16(target)!==target[63])throw Error('Ziel-NVM CRC ungültig.');
 const changes=target.flatMap((v,i)=>v===original.words[i]?[]:[{index:i,from:original.words[i],to:v}]);
 if(changes.some(c=>[19,20].includes(c.index)))throw Error('Geschützte Kommunikations-/Pad-Konfiguration darf nicht verändert werden.');
 if(declaredChanges!==null){if(!Array.isArray(declaredChanges)||declaredChanges.length!==changes.length||changes.some(c=>declaredChanges.filter(d=>d.index===c.index&&d.from===c.from&&d.to===c.to&&d.address===2*c.index).length!==1))throw Error('NVM-Änderungsliste entspricht nicht exakt dem Zielabbild.');}
 if(changes.some(c=>c.index===17||c.index===18)){
  const a=original.words,b=target;
  // Alarm bits in word 18 are independent; never let startup_com change.
  if(((a[18]^b[18])&0xC000)!==0)throw Error('startup_com darf nicht verändert werden.');
  const startupChanged=a[17]!==b[17]||((a[18]^b[18])&0x3000)!==0;
  if(startupChanged&&(!allowTimedOneWire||!(a[17]&4)||b[17]!== (a[17]&~4)||((b[18]>>>12)&3)!==0))throw Error('Temporäre PLC-RAM-Konfiguration darf nicht ins Ziel-NVM übernommen werden.');
 }
 return {changes,crc8:true,crc16:true,writePermission:false};
}
async function stress(io,{uid,count=10}={}){
 if(!validUid(uid)||!Number.isInteger(count)||count<1||count>30)throw Error('Stresstestparameter ungültig.');
 const rows=[];let identityLost=false;
 for(let i=0;i<count;i++){
  if(io.cancelled?.())break;
  const t=io.now?io.now():Date.now();let row={i:i+1,ok:false};
  const checkIdentity=async()=>{try{if(await io.uid()!==uid)throw Error('UID nicht bestätigt – Test gestoppt.');}catch(e){identityLost=true;throw e;}};
  try{
   await checkIdentity();
   row.afe=await io.read(0x1C);row.adc=await io.read(0x2A);row.dsp=await io.read(0x30);
   await checkIdentity();
   if(![row.afe,row.adc,row.dsp].every(word))throw Error('Ungültiges Registerwort.');
   // CRC/UID and register reads prove communication, not a connected bridge.
   row.afeConfigured=!!(row.afe&0x0800)&&(row.afe&0xE000)===0;
   row.measurementVerified=false;
   row.ok=true;
  }catch(e){row.error=String(e.message||e);if(io.transportFailed?.())identityLost=true;}
  row.durationMs=Math.max(0,(io.now?io.now():Date.now())-t);rows.push(row);io.note?.(row);
  if(identityLost)break;
 }
 const passed=rows.filter(r=>r.ok).length;
 return {requested:count,completed:rows.length,passed,failed:rows.length-passed,identityLost,verified:rows.length===count&&passed===count&&!identityLost,rows,scope:'CRC-geprüfte Registerlesungen; keine analoge Spannungsmessung und kein Nachweis neuer ADC-Konversionen.',writePermission:false};
}
const api={map,writable,validUid,verifyOriginal,communicationMatches,inspect,normalizationPlan,applyNormalization,reconnectStress,verifyTarget,stress,same};
if(typeof module==='object'&&module.exports)module.exports=api;else root.ELMOS_NVM_SESSION=api;
})(globalThis);
