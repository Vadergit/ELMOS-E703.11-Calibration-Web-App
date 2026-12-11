/* Pressure transport, K163 (DPI520) and K0472 (PACE). Experimental supervised bench use. */
(function(root){
'use strict';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const num='[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[Ee][+-]?\\d+)?';
function scpiValue(line){return line.trim().replace(/^:[A-Z0-9:]+\s+/i,'').trim()}
function number(s){if(!new RegExp('^'+num+'$').test(s.trim()))throw Error('Ungültiger numerischer Wert: '+s);const n=Number(s);if(!Number.isFinite(n))throw Error('Nicht endlicher Wert');return n}
function paceInLimits(s){const a=scpiValue(s).split(',');if(a.length!==2||!['0','1'].includes(a[1].trim()))throw Error('PACE In-Limits Antwort ungültig: '+s);return {bar:number(a[0]),inLimits:a[1].trim()==='1'}}
function dpiStatus(s){const m=s.trim().match(/^([01])(?:@([0-9a-f]{2}))?$/i);if(!m)throw Error('DPI Status ungültig: '+s);const flags=parseInt(m[2]||'00',16);if(flags&0xd7)throw Error('DPI Fehler 0x'+flags.toString(16));return {inLimits:m[1]==='1',flags}}
function dpiReading(s){const m=s.trim().match(new RegExp('^('+num+')(?:@([0-9A-Fa-f]{2}))?$'));if(!m)throw Error('DPI Druckantwort ungültig: '+s);const flags=parseInt(m[2]||'00',16);if(flags&0xd7)throw Error('DPI Fehler 0x'+flags.toString(16));return number(m[1])}
function gaugeRange(s){const m=s.match(new RegExp('('+num+')\\s*bar\\s*g(?:\\b|(?=["\\s:]))','i'));if(!m||number(m[1])<=0)throw Error('Positiver relativer bar-Messbereich nicht bestätigt: '+s);return number(m[1])}
function checkTarget(target,max){if(!Number.isFinite(target)||!Number.isFinite(max)||max<=0||target<0||target>max)throw Error('Drucksollwert ausserhalb Profilgrenze');}
function checks(count){if(count===3)return [0,50,100];if(count===5)return [0,25,50,75,100];throw Error('3 oder 5 Prüfpunkte erforderlich')}
class Transport{
 constructor(port,options,log){this.port=port;this.options=options;this.log=log;this.buffer='';this.dead=false;this.queue=[];this.decoder=new TextDecoder();this.pending=null;this.readError=null}
 async open({addressedStartup=false}={}){
 await this.port.open(this.options);this.opened=true;this.startup=addressedStartup;this.startupErrors=0;this.startupRecovering=false;
 this.reader=this.port.readable.getReader();this.writer=this.port.writable.getWriter();
 this.loop=addressedStartup?this.startupReadLoop():this.readLoop();
 if(addressedStartup){
  this.log('startup-settle',{ms:300});
  await sleep(300);
  const end=Date.now()+1200;
  while(this.startupRecovering&&Date.now()<end)await sleep(25);
  if(this.startupRecovering||this.readError)throw this.readError||Error('RS232 Startphase nicht stabil');
  this.log('startup-ready',{recovered:this.startupErrors,discardedLines:this.queue.slice(),partial:this.buffer});
  this.queue=[];this.buffer='';this.decoder=new TextDecoder();this.startup=false;
 }
}
 async startupReadLoop(){
  while(!this.dead){
   await this.readLoop();
   if(this.dead||!this.startup||this.pending||!this.readError||!/(parity|framing|break|buffer overrun)/i.test(this.readError.name+' '+this.readError.message)||this.startupErrors>=5)break;
   const e=this.readError;this.startupRecovering=true;this.startupErrors++;
   this.log('startup-recover',{attempt:this.startupErrors,name:e.name,message:e.message});
   try{this.reader.releaseLock();this.reader=null;await sleep(40);if(this.dead)break;if(!this.port.readable)throw Error('RS232 Empfangsstream nicht mehr verfügbar');this.reader=this.port.readable.getReader();this.buffer='';this.queue=[];this.decoder=new TextDecoder();this.readError=null;this.log('startup-reader-restored',this.startupErrors)}
   catch(err){this.readError=err;this.log('startup-recovery-failed',err.message);break}
   finally{this.startupRecovering=false}
  }
 }
 async readLoop(){try{while(!this.dead){const {value,done}=await this.reader.read();if(done)throw Error('RS232 getrennt');const chunk=this.decoder.decode(value,{stream:true});this.log('rx-bytes',chunk);this.buffer+=chunk;if(this.buffer.length>8192)throw Error('RS232 Antwort zu lang');let m;while((m=this.buffer.match(/[\r\n]+/))){let line=this.buffer.slice(0,m.index).trim();this.buffer=this.buffer.slice(m.index+m[0].length);if(!line)continue;if(this.pending){const p=this.pending;if(p.addressed){if(line===p.expectedEcho){this.log('command-echo',line);if(p.addressed==='frame')continue}else if(p.addressed==='echo'||!/^\{[^{}]+\}$/.test(line)){this.log('unexpected-addressed-rx',line);continue}}if(p.identityEcho&&line==='N5'){p.echoSeen=true;this.identityEchoSeen=true;this.log('command-echo',line);continue}if(p.identityEcho&&/^N5\s*DPI520/i.test(line)){p.echoSeen=true;this.identityEchoSeen=true;this.log('command-echo','N5');line=line.slice(2).trim()}this.pending=null;clearTimeout(p.timer);p.resolve(line)}else{this.log('unsolicited',line);this.queue.push(line);if(this.queue.length>20)this.queue.shift()}}}}catch(e){this.readError=e;if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);p.reject(e)}this.log('transport-error',e.message)}}
 async send(s){if(this.dead||this.readError)throw this.readError||Error('RS232 geschlossen');this.log('tx',s);let timer;try{await Promise.race([this.writer.write(new TextEncoder().encode(s)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('RS232 Sende-Timeout')),2000)})])}catch(e){this.readError=e;this.log('transport-error',e.message);throw e}finally{clearTimeout(timer)}}
 async query(s,{identityEcho=false,addressed=null}={}){if(this.pending)throw Error('Parallele RS232-Abfrage gesperrt');if(this.queue.length)throw Error('Unerwartete RS232-Daten vor Abfrage: '+this.queue.join(' | '));let p;const response=new Promise((resolve,reject)=>{p={resolve,reject,identityEcho,addressed,expectedEcho:s.trim(),echoSeen:false,timer:setTimeout(()=>{this.pending=null;this.readError=Error(p.echoSeen?'Nur N5-Befehlsecho, keine DPI520-Gerätekennung. STACKING auf 0, PC/Direct Mode und RS232-Kabel prüfen.':'RS232 Antwort-Timeout');reject(this.readError)},3500)};this.pending=p});response.catch(()=>{});try{await this.send(s);const line=await response;this.log('rx',line);return line}catch(e){if(this.pending===p){clearTimeout(p.timer);this.pending=null;p.reject(e)}throw e}}
 async close(){this.dead=true;if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(Error('RS232 geschlossen'));this.pending=null}if(this.reader){try{await this.reader.cancel()}catch{}}try{await this.loop}catch{}if(this.reader){try{this.reader.releaseLock()}catch{}this.reader=null}if(this.writer){if(this.readError){try{await this.writer.abort(this.readError)}catch{}}try{this.writer.releaseLock()}catch{}}if(this.opened){await this.port.close();this.opened=false}}
}
class Pace{
 constructor(io,term='\n'){this.io=io;this.term=term;this.verified=false}
 cmd(s){return this.io.send(s+this.term)}q(s){return this.io.query(s+this.term)}
 async error(){const raw=await this.q(':SYST:ERR?');const m=scpiValue(raw).match(/^([+-]?\d+)\s*,/);if(!m||Number(m[1])!==0)throw Error('PACE Fehler: '+raw);return raw}
 async init(max){const id=await this.q('*IDN?');if(!/PACE\s*[- ]?(5000|6000)/i.test(id))throw Error('PACE 5000/6000 Identität nicht bestätigt: '+id);const range=await this.q(':SOUR:PRES:RANG?');const fullScale=gaugeRange(range);checkTarget(max,fullScale);const unit=scpiValue(await this.q(':UNIT:PRES?'));if(unit.toUpperCase()!=='BAR')throw Error('PACE am Gerät auf bar einstellen (aktuell '+unit+')');await this.error();this.verified=true;this.max=max;return {id,range,unit,fullScale}}
 async setPressure(p){if(!this.verified)throw Error('PACE nicht identifiziert');checkTarget(p,this.max);await this.cmd(':SOUR:VENT 0');await this.cmd(':SOUR:PRES '+p.toFixed(8));const set=number(scpiValue(await this.q(':SOUR:PRES?')));if(Math.abs(set-p)>Math.max(1e-7,this.max*0.000001))throw Error('PACE Sollwert-Rücklesefehler');await this.cmd(':OUTP:STAT 1');await this.error()}
 async read(){const p=paceInLimits(await this.q(':SENS:PRES:INL?'));await this.error();return p}
 async vent(timeout=60000){if(!this.verified)throw Error('PACE nicht identifiziert');await this.cmd(':SOUR:VENT 1');const end=Date.now()+timeout;while(Date.now()<end){const state=number(scpiValue(await this.q(':SOUR:VENT?')));await this.error();if(state===2){const bar=number(scpiValue(await this.q(':SENS:PRES:CONT?')));return {bar,ventComplete:true}}if(state!==1)throw Error('PACE Vent Status '+state);await sleep(500)}throw Error('PACE Vent Timeout')}
}
class Dpi{
 constructor(io){this.io=io;this.verified=false}
 cmd(s){return this.io.send(s)}
 async notation(n){await this.cmd('N'+n);await sleep(100);return this.io.query('\r')}
 async init(max){const id=await this.notation(5);if(!/^DPI520/i.test(id))throw Error('DPI 520 Identität nicht bestätigt: '+id);const fullScale=gaugeRange(id);checkTarget(max,fullScale);const state=await this.notation(4);if(!/U\s*bar\s*$/i.test(state))throw Error('DPI auf bar einstellen; Status: '+state);await this.cmd('R1');await this.cmd('I0');await this.cmd('@1');await this.cmd('D0');const status=await this.notation(2);if(!/^REMR1S[0-3]D0C0I0F2[01]$/i.test(status))throw Error('DPI Remote-/Datenmodus nicht bestätigt: '+status);this.verified=true;this.max=max;return {id,range:id,unit:'bar',fullScale,state,status}}
 async setPressure(p){if(!this.verified)throw Error('DPI nicht identifiziert');checkTarget(p,this.max);await this.cmd('P='+p.toFixed(6));await this.cmd('D1');const got=dpiReading(await this.notation(1));await this.cmd('D0');if(Math.abs(got-p)>Math.max(1e-6,this.max*0.00001))throw Error('DPI Sollwert-Rücklesefehler');await this.cmd('C1')}
 async read(){const bar=dpiReading(await this.notation(1));const state=dpiStatus(await this.notation(3));return {bar,...state}}
 async vent(timeout=60000,tol=0.001){if(!this.verified)throw Error('DPI nicht identifiziert');await this.setPressure(0);const end=Date.now()+timeout;while(Date.now()<end){const {bar}=await this.read();if(Math.abs(bar)<=tol){await this.cmd('C0');const state=await this.notation(2);if(!/C0I0F2[01]$/i.test(state))throw Error('DPI Regler-Aus nicht bestätigt: '+state);const after=dpiReading(await this.notation(1));if(Math.abs(after)>tol)throw Error('DPI Restdruck nach C0: '+after);return {bar:after,ventComplete:false,zeroReached:true,controllerOff:true}}await sleep(750)}throw Error('DPI Nulldruck nicht erreicht; manuell entlasten')}
}
async function stable(driver,target,{tolerance,holdMs,timeoutMs,maximum,abort=()=>false,onRead=()=>{},interval=750,minSamples=3}){
 checkTarget(target,maximum);if(!Number.isInteger(minSamples)||minSamples<1||minSamples>3||!Number.isFinite(holdMs)||holdMs<0)throw Error('Ungültige Stabilitätsparameter');const start=Date.now();let first=null,values=[];
 while(Date.now()-start<timeoutMs){
 if(abort())throw Error('Abgebrochen');
 const sample=await driver.read();if(abort())throw Error('Abgebrochen');onRead(sample);if(!Number.isFinite(sample.bar)||sample.bar>maximum+tolerance||sample.bar< -tolerance)throw Error('Ist-Druck ausserhalb Profilgrenze: '+sample.bar);
 if(sample.inLimits&&Math.abs(sample.bar-target)<=tolerance){
 if(first===null)first=Date.now();values.push(sample.bar);
 if(values.length>=minSamples&&Date.now()-first>=holdMs&&Math.max(...values)-Math.min(...values)<=tolerance){return {bar:values.reduce((a,b)=>a+b,0)/values.length,stabilizationMs:Date.now()-start,spread:Math.max(...values)-Math.min(...values),samples:values}}
 if(Math.max(...values)-Math.min(...values)>tolerance){first=null;values=[]}
 }else{first=null;values=[]}
 if(interval>0)await sleep(interval)
 }throw Error('Druck nicht stabil: '+target+' bar')
}
const api={Transport,Pace,Dpi,stable,paceInLimits,dpiReading,dpiStatus,gaugeRange,checks,checkTarget};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ELMOS_PRESSURE=Object.freeze(api)
})(typeof window==='undefined'?globalThis:window);