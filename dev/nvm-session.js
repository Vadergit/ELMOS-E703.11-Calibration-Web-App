'use strict';
(function(root){
const word=v=>Number.isInteger(v)&&v>=0&&v<=65535;
const hex=(v,n=4)=>Number.isInteger(v)?v.toString(16).toUpperCase().padStart(n,'0'):null;
const validUid=uid=>typeof uid==='string'&&/^[0-9A-F]{12}$/.test(uid)&&(parseInt(uid.slice(0,4),16)&0xFFF8)===0x0020&&!['00000000','FFFFFFFF'].includes(uid.slice(4));
const map=Object.freeze([[0x00,13,'CFG'],[0x02,14,'CFG'],[0x04,16,'CFG_EN'],[0x06,17,'CFG_SPI_I2C'],[0x08,18,'CFG_PADS0'],[0x0A,19,'CFG_PADS1'],[0x0C,20,'CFG_PADS2'],[0x0E,21,'CFG_PERIOD'],[0x10,22,'CFG_AODO'],[0x14,24,'Filter'],[0x16,25,'Filter'],[0x18,26,'Filter'],[0x1A,27,'CFG_AFE0'],[0x1C,28,'CFG_AFE1'],[0x1E,29,'CFG_AFE2'],...Array.from({length:24},(_,i)=>[0x6C+2*i,31+i,'DSP-Koeffizient'])].map(Object.freeze));
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===64&&b.length===64&&a.every((v,i)=>word(v)&&v===b[i]);
const communicationIndexes=Object.freeze([17,18]);
const mappedIndexes=Object.freeze([...new Set(map.map(([,index])=>index))]);
const percentile=(values,p)=>{const a=values.filter(Number.isFinite).slice().sort((x,y)=>x-y);if(!a.length)return null;return a[Math.min(a.length-1,Math.ceil(a.length*p)-1)];};
function verifyOriginal(cal,uid,words){
 if(!validUid(uid))throw Error('Chip-UID nicht plausibel.');
 if(!Array.isArray(words)||words.length!==64||!words.every(word))throw Error('64 gültige NVM-Wörter erforderlich.');
 if(hex(words[1])+hex(words[0])!==uid.slice(4))throw Error('NVM-Seriennummer stimmt nicht mit Chip-UID überein.');
 if(cal.crc8(words)!==(words[15]>>>8))throw Error('Original-NVM CRC8 ungültig.');
 if(cal.crc16(words)!==words[63])throw Error('Original-NVM CRC16 ungültig.');
 return Object.freeze({uid,words:Object.freeze(words.slice()),crc8:true,crc16:true,startup:cal.oneWireStartupStatus(words)});
}
function inspect(cal,original,ram,{identityBefore,identityAfter,method='unknown',startupAccess=false,psscRecovery=false,r5Handoff=false}={}){
 if(!original||!ram)throw Error('Original-NVM und RAM erforderlich.');
 const identity=identityBefore===original.uid&&identityAfter===original.uid;
 const rows=map.map(([address,index,name])=>{
  const saved=original.words[index],actual=ram[address];let status=!word(actual)?'missing':saved===actual?'equal':'different';
  if(status==='different'&&[6,10].includes(address)&&cal.oneWireBootRegisterMatches(original.words,actual,address,{startupAccess,psscRecovery,r5Handoff}))status='documented-communication';
  if(status==='different'&&address===14&&saved===0&&actual===1&&cal.uncalibratedPressureBlank(original.words))status='documented-measurement';
  return {address,index,name,nvm:saved,ram:word(actual)?actual:null,status};
 });
 const unexpected=rows.filter(x=>x.status==='different'),missing=rows.filter(x=>x.status==='missing');
 return {schema:'ELMOS-NVM-SESSION-v1',uid:original.uid,method,identity,crc8:true,crc16:true,rows,unexpected:unexpected.length,missing:missing.length,
  comparisonComplete:identity&&!missing.length,communicationVerified:identity,measurementState:'not-verified-by-register-comparison',
  writePermission:false,assessment:!identity?'identity-mismatch':missing.length?'incomplete':unexpected.length?'differences-review':'baseline-compared'};
}
function ramNormalizationPlan(original,comparison){
 if(!original||!comparison||comparison.uid!==original.uid)throw Error('Verifizierte Original-NVM-Sitzung erforderlich.');
 const byIndex=new Map((comparison.rows||[]).map(row=>[row.index,row]));
 const writes=[],preservedCommunication=[],blocked=[];
 for(const index of mappedIndexes){
  const row=byIndex.get(index);
  if(!row||row.status==='missing'){blocked.push({index,reason:'RAM-Register nicht lesbar'});continue;}
  if(communicationIndexes.includes(index)){if(row.status!=='equal')preservedCommunication.push({index,address:row.address,nvm:row.nvm,ram:row.ram,reason:'Kommunikation bleibt RAM-lokal'});continue;}
  if(row.status==='different')writes.push({index,address:row.address,from:row.ram,to:row.nvm,reason:'RAM aus verifiziertem Original-NVM normalisieren'});
 }
 return Object.freeze({uid:original.uid,readOnlyPlan:true,canApply:comparison.identity===true&&blocked.length===0,writes:Object.freeze(writes),preservedCommunication:Object.freeze(preservedCommunication),blocked:Object.freeze(blocked)});
}
function targetPlan(original,target,{purpose='calibration',allowedChanges=null}={}){
 if(!original||!Array.isArray(target)||target.length!==64)throw Error('NVM-Zielplan ungültig.');
 const changes=target.flatMap((to,index)=>to===original.words[index]?[]:[{index,from:original.words[index],to}]);
 const allowed=allowedChanges===null?null:new Set(allowedChanges);
 if(allowed&&changes.some(change=>!allowed.has(change.index)))throw Error('Ziel-NVM enthält nicht freigegebene Änderungen.');
 return Object.freeze({uid:original.uid,purpose,expected:Object.freeze(target.slice()),allowedChanges:allowed?Object.freeze([...allowed].sort((a,b)=>a-b)):null,changes:Object.freeze(changes)});
}
function verifyTarget(cal,original,target,{allowTimedOneWire=false,plan=null}={}){
 if(!original||!Array.isArray(target)||target.length!==64||!target.every(word))throw Error('NVM-Zielabbild ungültig.');
 if(plan){if(plan.uid!==original.uid||!same(plan.expected,target))throw Error('Ziel-NVM weicht vom bestätigten Zielplan ab.');if(plan.allowedChanges){const allowed=new Set(plan.allowedChanges);const illegal=target.some((v,i)=>v!==original.words[i]&&!allowed.has(i));if(illegal)throw Error('Ziel-NVM enthält nicht freigegebene Änderungen.');}}
 if(!target.slice(0,16).every((v,i)=>v===original.words[i]))throw Error('Factory-/Identitätsbereich verändert.');
 if(cal.crc8(target)!==(target[15]>>>8)||cal.crc16(target)!==target[63])throw Error('Ziel-NVM CRC ungültig.');
 const changes=target.flatMap((v,i)=>v===original.words[i]?[]:[{index:i,from:original.words[i],to:v}]);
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
 if(!validUid(uid)||!Number.isInteger(count)||count<1||count>100)throw Error('Stresstestparameter ungültig.');
 const rows=[];let identityLost=false;
 for(let i=0;i<count;i++){
  if(io.cancelled?.())break;
  const t=io.now?io.now():Date.now();let row={i:i+1,ok:false};
  try{
   if(await io.uid()!==uid){identityLost=true;throw Error('UID nicht bestätigt – Test gestoppt.');}
   row.afe=await io.read(0x1C);row.adc=await io.read(0x2A);row.dsp=await io.read(0x30);
   if(await io.uid()!==uid){identityLost=true;throw Error('UID nach Messregisterlesung geändert – Test gestoppt.');}
   if(![row.afe,row.adc,row.dsp].every(word)||!(row.afe&0x0800)||(row.afe&0xE000)!==0)throw Error('AFE oder Messregister nicht plausibel.');
   row.ok=true;
  }catch(e){row.error=String(e.message||e);if(io.transportFailed?.())identityLost=true;}
  row.durationMs=Math.max(0,(io.now?io.now():Date.now())-t);rows.push(row);io.note?.(row);
  if(identityLost)break;
 }
 const passed=rows.filter(r=>r.ok).length;
 const durations=rows.map(r=>r.durationMs);
 return {requested:count,completed:rows.length,passed,failed:rows.length-passed,identityLost,verified:rows.length===count&&passed===count&&!identityLost,rows,latencyMs:{min:durations.length?Math.min(...durations):null,p50:percentile(durations,.5),p95:percentile(durations,.95),max:durations.length?Math.max(...durations):null},scope:'CRC-geprüfte Registerlesungen; keine analoge Spannungsmessung und kein Nachweis neuer ADC-Konversionen.',writePermission:false};
}
const api={map,communicationIndexes,mappedIndexes,validUid,verifyOriginal,inspect,ramNormalizationPlan,targetPlan,verifyTarget,stress,same};
if(typeof module==='object'&&module.exports)module.exports=api;else root.ELMOS_NVM_SESSION=api;
})(globalThis);
