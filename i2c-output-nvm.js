'use strict';
// One-off AODO SDA qualification. This module grants no write permission.
// DS §6.4.5.7 excludes AODO mode 7 from documented PLC conditions.
(function(root){
 const word=v=>Number.isInteger(v)&&v>=0&&v<=65535;
 const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===64&&b.length===64&&a.every((v,i)=>v===b[i]);
 const allowed=[16,17,18,20,63];
 const validLimit=n=>Number.isInteger(n)&&n>=1000&&n<=32000;
 const pressureIndices=Array.from({length:16},(_,i)=>35+i);
 const calibrated=w=>(w[16]&3)===2&&w[34]!==0&&pressureIndices.some(i=>w[i]!==0);
 const signed=w=>w&0x8000?w-65536:w;
 // Scale the complete pressure polynomial (including all cross-temperature terms)
 // from the immutable original, never from an already quantised conversion.
 function rescalePressure(original,out,from,to){
  if(!validLimit(from)||!validLimit(to)||!calibrated(original))throw Error('DSP: bestätigtes symmetrisches Druckziel und gültige Kalibrierung erforderlich.');
  if(original[16]&0x4000)throw Error('DSP: aktive Nachskalierung/Alarmreferenz muss separat geprüft werden.');
  if(original[16]&0x0100)throw Error('DSP: aktive Alarmfunktion; Grenzwerte müssen vor Änderung separat geprüft werden.');
  for(const i of pressureIndices){
   const n=Math.round(signed(original[i])*to/from);
   if(n< -32768||n>32767)throw Error('DSP-Koeffizient S'+(i-35)+' ausserhalb Q0.15.');
   out[i]=n&65535;
  }
  return out;
 }
 function target(cal,before,conversion=null){
  if(!Array.isArray(before)||before.length!==64||!before.every(word)||cal.crc8(before)!==(before[15]>>>8)||cal.crc16(before)!==before[63])throw Error('Original-NVM/CRC ungültig.');
  if(!cal.oneWireStartupStatus(before).ok||(before[18]&0x3000)!==0||!(before[19]&0x0800)||((before[20]>>9)&3)!==0||((before[20]>>7)&3)===3||(before[17]&0x7e00)!==0x6c00)throw Error('Original benötigt bestätigten One-Wire-Start, 4 ms, Downstream, SDA Pin 11 und konfliktfreie Standardadresse 0x6C.');
  const after=before.slice();
  after[16]=(before[16]&~0x0e00)|0x0e00;
  after[17]=(before[17]&~7)|2;
  // startup_com=3: use stored fixed I2C selection, NOT external SPI/I2C pin selection.
  // startup_plc bits 13:12 and the entire CFG_PADS1 remain untouched.
  after[18]=(before[18]&~0xc000)|0xc000;
  after[20]=(before[20]&~0x0600)|0x0600;
  if(conversion){
   if(conversion.to!==26214)throw Error('I²C-DSP-Ziel muss ±26’214 Digits betragen.');
   rescalePressure(before,after,conversion.from,conversion.to);
  }
  after[63]=cal.crc16(after);
  const changes=after.flatMap((to,index)=>to===before[index]?[]:[{index,address:index*2,from:before[index],to}]);
  if(!changes.length||changes.some(c=>!allowed.includes(c.index)&&!(conversion&&pressureIndices.includes(c.index)))||((after[18]^before[18])&0x3fff)!==0||after[19]!==before[19])throw Error('Unzulässiger AODO-NVM-Zielplan.');
  return {before:before.slice(),after,changes,...(conversion?{conversion:{from:conversion.from,to:conversion.to}}:{})};
 }
 function qualify(cal,before,proof,uid,conversion=null){
  const p=target(cal,before,conversion),r=proof?.readback,t=proof?.target;
  if(!uid||proof?.uid!==uid||proof?.state!=='verified'||proof.routeAodo!==true||proof.nvmWrite!==false||proof.i2cPin11?.uid!==uid||!word(proof.dsp)||!same(proof.originalNvm,before)||!r||!t||![4,6,8,10,12].every(a=>word(r[a])&&r[a]===t[a])||(r[4]&0x0e00)!==0x0e00||(r[6]&7)!==2||(r[6]&0x7e00)!==(p.after[17]&0x7e00)||(r[8]&0x3000)!==0||(r[12]&0x0600)!==0x0600||((r[12]>>7)&3)===3)throw Error('Erfolgreicher SDA-RAM-Test mit derselben UID und unverändertem Original-NVM fehlt.');
  return p;
 }
 function validate(cal,before,proof,uid,plan){
  const expected=qualify(cal,before,proof,uid,plan?.conversion);
  if(!plan||plan.aodoSdaTrial!==true||plan.uid!==uid||!same(plan.before,expected.before)||!same(plan.after,expected.after)||JSON.stringify(plan.changes)!==JSON.stringify(expected.changes))throw Error('SDA-NVM-Änderungsplan ist nicht exakt der freigegebene Zielplan.');
  return expected;
 }
 function validateDirect(cal,before,uid,plan){
  const expected=target(cal,before,plan?.conversion);
  if(!uid||!plan||plan.aodoSdaTrial!==true||plan.qualification!=='coldstart-direct'||plan.uid!==uid||!same(plan.before,expected.before)||!same(plan.after,expected.after)||JSON.stringify(plan.changes)!==JSON.stringify(expected.changes))throw Error('SDA-NVM-Änderungsplan ist nicht exakt der freigegebene Zielplan.');
  return expected;
 }
 // Inverse only of a recorded, exactly matching SDA trial. The normal
 // start-protection policy is applied to the original safe routing, not waived.
 function returnBase(cal,before,record,uid){
  if(!uid||record?.uid!==uid||record?.state!=='written'||record?.crcVerified!==true||
      !same(record.target,before)||!same(target(cal,record.original,record.conversion).after,before)||
      uid.slice(4)!==[before[1],before[0]].map(w=>w.toString(16).toUpperCase().padStart(4,'0')).join(''))
   throw Error('SDA-Rückumstellung benötigt den unveränderten, UID-/CRC-bestätigten SDA-Testbeleg mit Original-NVM.');
  return record.original.slice();
 }
 function returnTarget(cal,before,record,uid,config){
  const base=returnBase(cal,before,record,uid),s=config?.settings,limit=config?.limit;
  if(!s||!['1','2','3','4','5'].includes(String(s.mode))||s.timedOneWire===true||!Number.isInteger(limit)||limit<1000||limit>32000)
   throw Error('SDA-Rückumstellung: gültiger Analog-/PWM-/FM-Ausgang und bestätigter DSP-Zielwert erforderlich.');
  const after=cal.prepareOutputConfig(base,s,limit,{interfaceMode:'plc'});
  // All original communication words are restored verbatim. No new route.
  for(const i of [17,18,19,20])if(after[i]!==base[i])throw Error('SDA-Rückumstellung: Original-Startkonfiguration muss exakt erhalten bleiben.');
  if(!cal.oneWireStartupStatus(after).ok)throw Error('SDA-Rückumstellung: Ziel erfüllt One-Wire-Startschutz nicht.');
  if(['1','2','3'].includes(String(s.mode))){
   const a=config.analogTarget;
   if(!a)throw Error('Analog-Sollwerte fehlen.');
   const status=cal.analogOutputStatus(after,a.s0,a.s1,a.vdd,limit);
   if(!status.checked||!status.ok)throw Error('SDA-Rückumstellung: '+status.reason);
  }
  if(record.conversion)rescalePressure(base,after,record.conversion.from,limit);
  after[63]=cal.crc16(after);
  const changes=after.flatMap((to,index)=>to===before[index]?[]:[{index,address:index*2,from:before[index],to}]);
  if(!changes.length||changes.some(c=>![16,17,18,20,22,57,58,59,60,63].includes(c.index)&&!(record.conversion&&pressureIndices.includes(c.index))))throw Error('SDA-Rückumstellung: nicht erlaubte NVM-Wörter.');
  return {before:before.slice(),after,changes};
 }
 function validateReturn(cal,before,record,uid,plan){
  const expected=returnTarget(cal,before,record,uid,plan?.returnConfig);
  if(!plan||plan.aodoSdaTrial!==true||plan.qualification!=='sda-return'||plan.uid!==uid||!same(plan.before,expected.before)||!same(plan.after,expected.after)||JSON.stringify(plan.changes)!==JSON.stringify(expected.changes))throw Error('SDA-Rückumstellung: Zielplan nicht bestätigt.');
  return expected;
 }
 function verifyPersisted(cal,record,uid,words){
  const expected=record?.operation==='aodo-sda-return'?returnTarget(cal,record.original,record.forwardTrial,uid,record.returnConfig):target(cal,record?.original,record?.conversion);
  if(record?.uid!==uid||!same(record.target,expected.after)||!same(words,expected.after))throw Error('SDA-NVM-Abbild stimmt nicht mit geprüftem Ziel überein.');
  return expected;
 }
 // Display reference only; never grants calibration or NVM write proof.
 function displayTarget(cal,recon,record,uid,words,ram){
  try{
   if(!record||record.state!=='written'||record.crcVerified!==true||record.uid!==uid||!same(record.target,words)||
      !ram||!words.slice(31,55).every((w,i)=>ram[0x6c+2*i]===undefined||ram[0x6c+2*i]===w))return null;
   verifyPersisted(cal,record,uid,words);
   // DSP post-scaling must still match the verified image.
   if(!Number.isInteger(ram[4])||((ram[4]^words[16])&(1<<14)))return null;
   if((words[16]&(1<<14))&&(ram[0x9c]!==words[55]||ram[0x9e]!==words[56]))return null;
   if(record.operation==='aodo-sda-return')return record.returnConfig?.analogTarget?{limit:record.returnConfig.limit,kind:'output-target'}:null;
   if(record.conversion)return {limit:record.conversion.to,kind:'output-target'};
   const ref=recon.standardPressureReference(record.original);
   return ref?{limit:ref.limit,kind:'output-target'}:null;
  }catch(_){return null;}
 }
 // Fast reconnect: the stored receipt is historical, not a fresh NVM read.
 // Only show a provisional reference when the UID, routing and retained AODO
 // registers match. Any known DSP coefficient mismatch invalidates it.
 function displayPreview(cal,recon,record,uid,ram){
  const words=record?.target;
  if(!Array.isArray(words)||words.length!==64||!words.every(word)||typeof uid!=='string'||uid.slice(4)!==[words[1],words[0]].map(w=>w.toString(16).toUpperCase().padStart(4,'0')).join('')||!ram)return null;
  if(ram[4]!==words[16]||!word(ram[6])||((ram[6]^words[17])&~4)!==0||
     ram[12]!==words[20]||ram[16]!==words[22]||ram[0xa0]!==words[57]||ram[0xa2]!==words[58])return null;
  if(ram[8]!==undefined&&ram[8]!==words[18])return null;
  const result=displayTarget(cal,recon,record,uid,words,ram);
  return result?{limit:result.limit,kind:'output-preview'}:null;
 }
 const api={displayPreview,calibrated,rescalePressure,pressureIndices,target,qualify,validate,validateDirect,returnBase,returnTarget,validateReturn,verifyPersisted,displayTarget,same};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.ELMOS_I2C_OUTPUT_NVM=api;
})(globalThis);
