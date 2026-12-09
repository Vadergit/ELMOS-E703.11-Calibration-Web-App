/* DPI520 addressed bench control, K163 sections 4.4, 4.5 and 3.8.3. */
(function(root){
'use strict';
const checksum=s=>s+'|'+String([...s].reduce((n,c)=>n+c.charCodeAt(0),0)%100).padStart(2,'0');
function payload(raw){const m=raw.match(/^\{([^{}|]+)\|(\d{2})\}$/);if(!m||checksum(m[1])!==m[1]+'|'+m[2])throw Error('Adressierte Antwort / Prüfsumme ungültig: '+raw);return m[1]}
function reading(raw,reporting=false){const m=raw.trim().match(/^([+-]?\d+(?:\.\d+)?)(?:@([0-9A-F]{2}))?$/i);if(!m)throw Error('Druckformat ungültig: '+raw);const flags=m[2]?parseInt(m[2],16):null;return {value:Number(m[1]),flags,valid:(flags!==null||reporting)&&!((flags||0)&0xd7)}}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
// Bench trace: most N1 replies are flagged 04 until about 0.9–1.45 s.
// Avoid premature polls; never accept a flagged/invalid reading.
const pressureWaits=fast=>fast?[950,200,250,350,400]:[800,300,300,300];
const stabilityWaits=fast=>fast?[100,150,150,200,250,350]:[300,300,300,300];
class ReadOnly {
 constructor(io){this.io=io;this.address=null;this.identified=false;this.reporting=false;this.verified=false;this.max=null}
 async exchange(cmd,kind='echo',withChecksum=true){const text=withChecksum?checksum(cmd):cmd;const line=await this.io.query(text+'\r',{addressed:kind});if(kind==='echo'&&line!==text)throw Error('Befehlsecho abweichend');return kind==='frame'?payload(line):line}
 async identify(){
  const addr=await this.exchange('#(ADD)','frame',false);const m=addr.match(/^ADD(1[0-6]|[1-9])$/);if(!m)throw Error('Controller-Adresse ungültig: '+addr);
  this.address=Number(m[1]);await pause(100);await this.exchange('#(UNL)');await this.exchange('#L'+this.address);await pause(100);
  const id=await this.exchange('#(DPI)','frame');if(!/^DPI520\s+[A-Z]\d\s+.+:\d+\.$/i.test(id))throw Error('DPI 520 Identität nicht bestätigt: '+id);
  this.identified=true;return id
 }
 async cmd(cmd){if(!this.identified||!['D0','D1'].includes(cmd))throw Error('Nur lesende Anzeigewahl erlaubt');return this.exchange(cmd)}
 async notation(n){if(!this.identified||![1,2,3,4].includes(n))throw Error('Nur lesende Notation erlaubt');await this.exchange('N'+n);await pause(n===1?800:150);try{return await this.exchange('#T'+this.address,'frame')}finally{if(!this.io.readError)await this.exchange('#(UNT)')}}
 async stability(fast=false){
  if(!this.identified)throw Error('DPI nicht identifiziert');
  await this.exchange('N3');
  let raw;
  const waits=stabilityWaits(fast);
  for(let i=0;i<waits.length;i++){
   await pause(waits[i]);
   try{raw=await this.exchange('#T'+this.address,'frame')}
   finally{if(!this.io.readError)await this.exchange('#(UNT)')}
   const m=raw.trim().match(/^([01])(?:@([0-9A-F]{2}))?$/i);
   const flags=m&&m[2]?parseInt(m[2],16):null;
   this.io.log?.('stability-read',{attempt:i+1,raw,flags});
   if(flags!==4)break;
  }
  return raw;
 }
 async unit(){const s=await this.notation(4);this.reporting=/^@1/.test(s);if(!this.reporting||!/U\s*bar\s*$/i.test(s))throw Error('DPI: bar und Fehlerausgabe @1 nicht bestätigt: '+s);return s}
 async controllerState(expected){
  let s;
  for(let attempt=1;attempt<=(expected===undefined?1:6);attempt++){
   if(attempt>1)await pause(200);
   s=await this.notation(2);
   if(!/^(LOC|REM)R[01]S[0-3]D[0-2]C[01]I[0-7]F\d{2}$/i.test(s))throw Error('Reglerstatus nicht eindeutig: '+s);
   this.io.log?.('controller-state-check',{expected,attempt,raw:s});
   if(expected===undefined||s.includes('C'+expected+'I'))return s;
  }
  const e=Error('Reglerzustand C'+expected+' nach 6 Abfragen nicht bestätigt: '+s);e.controllerState=s;throw e
 }
 async pressure(source,fast=false){await this.cmd('D'+source);await this.exchange('N1');let r;const waits=pressureWaits(fast);for(let i=0;i<waits.length;i++){await pause(waits[i]);let raw;try{raw=await this.exchange('#T'+this.address,'frame')}finally{if(!this.io.readError)await this.exchange('#(UNT)')}r={...reading(raw,this.reporting),raw,attempts:i+1};this.io.log?.('pressure-read',{source,attempt:i+1,...r});if(r.valid||r.flags!==4)break}return r}
 async requirePressure(source,fast=false){const r=await this.pressure(source,fast);if(!r.valid)throw Error('Druckmessung ungültig @'+(r.flags===null?'??':r.flags.toString(16).padStart(2,'0')));return r.value}
 async init(max,fullScale,{probe=null}={}){
  if(!this.identified||!Number.isFinite(max)||max<=0||!Number.isFinite(fullScale)||max>fullScale)throw Error('Prüfplatzgrenze ungültig');
  this.verified=false;
  // In automatic mode probe has just checked unit and controller state on
  // this same serial connection. Do not resend unchanged settings.
  if(!probe)await this.unit();
  let s=await this.controllerState(0);
  if(!probe||!s.startsWith('REM')){await this.exchange('R1');s=await this.controllerState(0);}
  if(!s.startsWith('REM'))throw Error('Remote-Modus nicht bestätigt: '+s);
  if(!probe||!s.includes('I0F'))await this.exchange('I0');
  if(!probe)await this.exchange('@1');
  await this.unit();s=await this.controllerState(0);
  if(!s.startsWith('REM')||!s.includes('I0F'))throw Error('Remote-/Reglerkonfiguration nicht bestätigt');
  const actual=await this.requirePressure(0,!!probe);if(Math.abs(actual)>0.005)throw Error('Vor Freigabe Anlage extern drucklos machen');
  this.max=max;this.verified=true;return {max,status:s,actual};
 }
 async setpoint(p){
  if(!this.verified||!Number.isFinite(p)||p<0||p>this.max)throw Error('Sollwert ausserhalb Freigabe');
  const value=Math.round(p*1000)/1000;if(value>this.max||Math.abs(value-p)>1e-8)throw Error('Sollwert muss in 0.001-bar-Schritten innerhalb der Grenze liegen');
  await this.unit();const state=await this.controllerState(0);if(!state.startsWith('REM'))throw Error('Remote-Modus fehlt');
  const actual=await this.requirePressure(0);if(actual>this.max||actual< -0.005)throw Error('Ist-Druck ausserhalb Freigabe');
  await this.exchange('P='+value.toFixed(3));const got=await this.requirePressure(1);await this.cmd('D0');
  if(Math.abs(got-value)>0.0005)throw Error('Sollwert-Rücklesefehler: '+got);return got;
 }
 async control(p,{shouldStop=()=>false}={}){if(!(p>0))throw Error('Für 0 bar bitte VENTEN verwenden');if(shouldStop())return {interrupted:true};await this.setpoint(p);if(shouldStop())return {interrupted:true};await this.exchange('C1');return this.controllerState(1)}
 async updateSetpoint(p,{shouldStop=()=>false,onSent=()=>{},onReadback=()=>{}}={}){
  if(!this.identified||!this.verified||!Number.isFinite(this.max)||!Number.isFinite(p)||p<=0||p>this.max)throw Error('Sollwert ausserhalb Freigabe');
  const value=Math.round(p*1000)/1000;
  if(value<=0||value>this.max||Math.abs(value-p)>1e-8)throw Error('Sollwert muss in 0.001-bar-Schritten innerhalb der Grenze liegen');
  if(shouldStop())return {interrupted:true};
  await this.unit();
  const state=await this.controllerState(1);
  if(!state.startsWith('REM'))throw Error('Remote-Modus fehlt');
  const actual=await this.requirePressure(0,true);
  if(actual>this.max||actual< -0.005)throw Error('Ist-Druck ausserhalb Freigabe');
  if(shouldStop())return {interrupted:true};
  await this.exchange('P='+value.toFixed(3));onSent(value);
  const got=await this.requirePressure(1,true);await this.cmd('D0');
  if(Math.abs(got-value)>0.0005)throw Error('Sollwert-Rücklesefehler: '+got);
  onReadback(got);
  if(shouldStop())return {interrupted:true};
  const confirmed=await this.controllerState(1);
  if(!confirmed.startsWith('REM'))throw Error('Remote-Modus nicht bestätigt');
  return {target:got,state:confirmed};
 }
 async stop(){if(!this.identified)throw Error('DPI nicht identifiziert');await this.exchange('C0');return this.controllerState(0)}
 async vent({onProgress=()=>{},shouldStop=()=>false,zeroTolerance=0.005,timeoutMs=25000}={}){
  if(!Number.isFinite(zeroTolerance)||zeroTolerance<=0||zeroTolerance>0.005||!Number.isFinite(timeoutMs)||timeoutMs<=0||timeoutMs>25000)throw Error('Ungültiges Vent-Fenster');
  if(!this.verified)throw Error('Venten nicht freigegeben; extern entlasten');
  await this.unit();const state=await this.controllerState();if(!state.startsWith('REM'))throw Error('Remote-Modus fehlt');
  let zero=false,off=false,bar=null,interrupted=false;
  try{
   await this.exchange('P=0.000');const got=await this.requirePressure(1);await this.cmd('D0');if(Math.abs(got)>0.0005)throw Error('Null-Sollwert nicht bestätigt');
   if(shouldStop()){interrupted=true;return {interrupted:true,zeroReached:false,ventComplete:false}}if(state.includes('C0I')){bar=await this.requirePressure(0);onProgress(bar);if(shouldStop()){interrupted=true;return {interrupted:true,zeroReached:false,ventComplete:false}}if(Math.abs(bar)<=zeroTolerance){zero=true;return {bar,zeroReached:true,ventComplete:false}}await this.exchange('C1');await this.controllerState(1)}
   const end=Date.now()+timeoutMs;
   while(Date.now()<end){if(shouldStop()){interrupted=true;break}bar=await this.requirePressure(0);onProgress(bar);if(shouldStop()){interrupted=true;break}if(Math.abs(bar)<=zeroTolerance){zero=true;break}if(bar>this.max+0.005||bar< -0.005)throw Error('Druck ausserhalb Freigabe');await pause(200)}
   if(!zero&&!interrupted)throw Error('Venten: Nulldruck nicht erreicht; extern entlasten');
  }finally{if(!this.io.readError){await this.stop();off=true}if(!off)throw Error('Regler-Aus nicht bestätigt; extern abschalten und entlasten')}
  return {bar,zeroReached:zero,controllerOff:off,ventComplete:false,interrupted};
 }
 async cleanup(){if(this.address===null||this.io.readError)return;await this.exchange('#(UNT)');await this.exchange('#(UNL)')}
}
const api={ReadOnly,checksum,payload,reading};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ELMOS_DPI_ADDRESSED=Object.freeze(api);
})(typeof window==='undefined'?globalThis:window);