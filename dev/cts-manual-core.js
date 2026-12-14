(function(root){
'use strict';
const C=typeof module!=='undefined'&&module.exports?require('../temperature-controller.js'):root.ELMOS_CTS;
const signalProfiles=[{name:'DTR/RTS an',dataTerminalReady:true,requestToSend:true},{name:'DTR an / RTS aus',dataTerminalReady:true,requestToSend:false},{name:'DTR aus / RTS an',dataTerminalReady:false,requestToSend:true},{name:'DTR/RTS aus',dataTerminalReady:false,requestToSend:false}];
const channels=Array.from({length:16},(_,i)=>String.fromCharCode(48+i));
const readOnly=/^(?:S|P|F|O|T|C|Aa|[AGURE][0-9:;<=>?])$/;
function isRead(cmd){return readOnly.test(cmd)&&!cmd.includes(' ')}
function parse(cmd,reply){
 if(cmd==='S')return C.state(reply);
 if(cmd==='C'){if(!/^C[^;]*;[^;]*;[^;]*;?$/.test(reply))throw Error('Versionsantwort ungültig');return reply}
 if(/^[AG][0-9:;<=>?]$/.test(cmd)&&reply===cmd[1])return {absent:true};
 if(cmd==='P'){if(!/^P\d{3}$/.test(reply))throw Error('Programmantwort ungültig');return Number(reply.slice(1))}
 if(/^[AGU][0-9:;<=>?]$/.test(cmd)){const m=reply.match(/^([AGU][0-9:;<=>?]) ([+-]?\d{2,3}\.\d) ([+-]?\d{2,3}\.\d)$/);if(!m||m[1]!==cmd)throw Error('Kanal nicht bestätigt: '+JSON.stringify(reply));return {first:Number(m[2]),second:Number(m[3])}}
 if(cmd==='F'){if(!reply.startsWith('F')||reply.length!==33)throw Error('Fehlertext nicht bestätigt');return reply.slice(1).trim()}
 if(cmd==='O'){if(!/^O[01]{3,}$/.test(reply))throw Error('Digitalstatus nicht bestätigt');return reply.slice(1)}
 if(cmd==='T'){if(!/^T\d{12}$/.test(reply))throw Error('Uhrzeit nicht bestätigt');return reply.slice(1)}
 if(cmd==='Aa'){if(!/^A.{2,}/.test(reply))throw Error('Sammelantwort nicht bestätigt');return reply}
 if(/^[RE][0-9:;<=>?]$/.test(cmd)){if(!reply.startsWith(cmd+' '))throw Error('Rampenstatus nicht bestätigt');return reply}
 if(/^a[0-9:;<=>?] /.test(cmd)&&reply==='a')return true;
 if(/^s1 [01]$/.test(cmd)&&/^s1$/i.test(reply))return true;
 throw Error('Unerwartete Antwort: '+JSON.stringify(reply))
}
function candidates(cfg,wide=false){
 const a=[],seen=new Set();function add(baudRate,parity,stopBits,address){const v={...cfg,baudRate,parity,stopBits,address};const k=[baudRate,parity,stopBits,address].join('/');if(!seen.has(k)){seen.add(k);a.push(v)}}
 add(cfg.baudRate,cfg.parity,cfg.stopBits,cfg.address);add(19200,'odd',1,cfg.address);add(19200,'odd',1,1);
 for(const b of [19200,9600,38400,4800,2400,1200])for(const p of ['odd','even','none'])add(b,p,1,cfg.address);
 for(const b of [19200,9600,38400,4800,2400,1200])for(const p of ['odd','even','none'])add(b,p,2,cfg.address);
 if(wide)for(let i=1;i<=32;i++)add(19200,'odd',1,i);
 return a
}
function checkedValue(channel,value,limits,operator,humidity=false){
 if(!channels.includes(channel)||!limits||!operator||![value,limits.first,limits.second,operator.min,operator.max].every(Number.isFinite)||operator.min>=operator.max||limits.first>=limits.second||operator.min<limits.first||operator.max>limits.second||value<operator.min||value>operator.max||Math.abs(value*10-Math.round(value*10))>1e-7||(humidity&&(operator.min<0||operator.max>100)))throw Error('Sollwert oder bestätigte Prüfgrenzen ungültig');
 return 'a'+channel+' '+C.temperatureField(value)
}
async function guard(io,owned,allowManualRunning=false){const p=parse('P',await io.query('P'));const s=parse('S',await io.query('S'));if(p!==0||s.fault||s.running&&!owned&&allowManualRunning!==true)throw Error('Fremdprogramm, Fremdbetrieb oder Gerätestörung – Bedienung gesperrt');return s}
function validHumidity(a){return !!a&&!a.absent&&[a.first,a.second].every(v=>Number.isFinite(v)&&v>=0&&v<=100)}
function localBounds(operator){if(!operator||![operator.min,operator.max].every(Number.isFinite)||operator.min>=operator.max)throw Error('Vor Ort bestätigte Prüfgrenzen fehlen');return {first:operator.min,second:operator.max}}
async function verifiedLimits(io,c){if(c.manualLimits===true)return localBounds(c.operator);return parse('G'+c.channel,await io.query('G'+c.channel))}
async function setValue(io,{channel,value,operator,humidity,owned=false,manualLimits=false,allowManualRunning=false}){
 const bounds=localBounds(operator);checkedValue(channel,value,bounds,operator,humidity);
 await guard(io,owned,allowManualRunning);const limits=await verifiedLimits(io,{channel,operator,manualLimits});const before=parse('A'+channel,await io.query('A'+channel));if(before.absent)throw Error('Kanal nicht vorhanden');if(humidity&&!validHumidity(before))throw Error('Feuchtekanal unplausibel');if(!Number.isFinite(before.first)||before.first<operator.min||before.first>operator.max)throw Error('Istwert ausserhalb bestätigter Prüfgrenzen');
 const cmd=checkedValue(channel,value,limits,operator,humidity);
 parse(cmd,await io.query(cmd));const after=parse('A'+channel,await io.query('A'+channel));if(after.absent||!Number.isFinite(after.second)||humidity&&!validHumidity(after))throw Error('Sollwert nach Schreiben nicht bestätigt');
 return {before,after,verified:Math.abs(after.second-value)<.11}
}
async function waitRunning(io,wanted,{onStatus,attempts=9,delay=500}={}){for(let i=0;i<attempts;i++){if(i)await new Promise(r=>setTimeout(r,delay));const s=parse('S',await io.query('S'));onStatus?.(s);if(s.running===wanted&&(!wanted||!s.fault))return true;if(wanted&&s.fault)throw Error('Gerätestörung nach Start')}throw Error((wanted?'Start':'Stopp')+' nach Statusprüfung nicht rückbestätigt')}
async function start(io,checks,options={}){if(!checks.length)throw Error('Keine bestätigten Kanäle');const s=await guard(io,false);if(s.running)throw Error('Gerät läuft bereits');for(const c of checks){const g=await verifiedLimits(io,c),a=parse('A'+c.channel,await io.query('A'+c.channel));if(a.absent)throw Error('Kanal nicht vorhanden');if(c.humidity&&!validHumidity(a))throw Error('Feuchtekanal unplausibel');checkedValue(c.channel,a.second,g,c.operator,c.humidity);if(!Number.isFinite(a.first)||a.first<c.operator.min||a.first>c.operator.max)throw Error('Istwert ausserhalb Prüfgrenzen')}
 parse('s1 1',await io.query('s1 1'));options.onAcknowledged?.();return waitRunning(io,true,options)}
async function stop(io,owned,options={}){if(!owned&&options.allowManualRunning!==true)throw Error('Keine bestätigte manuelle Sitzung – lokal am Gerät stoppen');if(parse('P',await io.query('P'))!==0)throw Error('Fremdprogramm – lokal stoppen');if(!owned&&!parse('S',await io.query('S')).running)return true;parse('s1 0',await io.query('s1 0'));return waitRunning(io,false,options)}
const hex=b=>Array.from(b,n=>n.toString(16).padStart(2,'0').toUpperCase()).join(' ');
const ascii=b=>Array.from(b,n=>{const c=n&127;return c>=32&&c<=126?String.fromCharCode(c):'['+n.toString(16)+']'}).join('');
class Link{
 constructor(port,cfg,log,signal){this.port=port;this.cfg=cfg;this.log=log;this.signal=signal;this.dead=false;this.pending=null;this.buf=[];this.evidence={rx:0,echo:0,noise:0,invalid:0,unexpected:0,lastError:null}}
 async open(){if(this.signal?.aborted)throw Error('Abgebrochen');this.log('open',this.cfg);const opening=this.port.open({baudRate:this.cfg.baudRate,dataBits:8,parity:this.cfg.parity,stopBits:this.cfg.stopBits,flowControl:'none'});let timer;try{await Promise.race([opening,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Port öffnen: Zeitlimit')),2000))])}catch(e){this.openUncertain=true;void opening.then(()=>this.port.close()).catch(()=>{});throw e}finally{clearTimeout(timer)}this.opened=true;this.reader=this.port.readable.getReader();this.writer=this.port.writable.getWriter();this.loop=this.read();this.log('opened',{});if(this.cfg.signalProfile&&this.cfg.mode==='RS-232'){const {name,dataTerminalReady,requestToSend}=this.cfg.signalProfile;try{if(!this.port.setSignals)throw Error('setSignals nicht verfügbar');await this.port.setSignals({dataTerminalReady,requestToSend});this.log('output-signals',{name,dataTerminalReady,requestToSend})}catch(e){this.log('output-signals-error',{name,error:String(e)});throw e}}try{if(this.port.getSignals)this.log('signals',await this.port.getSignals())}catch(e){this.log('signals-error',String(e))}await new Promise(r=>setTimeout(r,150));if(this.signal?.aborted)throw Error('Abgebrochen')}
 async read(){try{while(!this.dead){const r=await this.reader.read();if(r.done)throw Error('Port getrennt');this.evidence.rx+=r.value.length;this.log('rx',{hex:hex(r.value),ascii:ascii(r.value),bytes:Array.from(r.value)});for(const b of r.value){if(b===2){this.buf=[2];continue}if(!this.buf.length){this.evidence.noise++;this.log('noise',{byte:b});continue}this.buf.push(b);if(this.buf.length>4096)throw Error('RX-Limit');if(b===3){const data=this.buf;this.buf=[];let reply;try{reply=C.decode(data,this.cfg.address)}catch(e){this.evidence.invalid++;this.evidence.lastError=e.message;this.log('frame-error',{message:e.message,hex:hex(data)});continue}const p=this.pending;if(!p){this.log('unsolicited',reply);continue}if(reply===p.cmd){this.evidence.echo++;this.log('echo',reply);continue}try{parse(p.cmd,reply)}catch(e){this.evidence.unexpected++;this.log('unexpected',{command:p.cmd,reply,error:e.message});if(isRead(p.cmd))continue;this.finish(e);continue}this.finish(null,reply)}}}}catch(e){if(!this.dead){this.dead=true;this.finish(e);this.log('read-error',String(e))}}}
 finish(e,r){const p=this.pending;if(!p)return;this.pending=null;clearTimeout(p.timer);this.signal?.removeEventListener('abort',p.abort);if(e){this.dead=true;p.reject(e);this.log('query-error',{command:p.cmd,error:String(e),ms:Math.round(performance.now()-p.start)})}else{p.resolve(r);this.log('reply',{command:p.cmd,reply:r,ms:Math.round(performance.now()-p.start)})}}
 async query(cmd,timeout=this.cfg.timeout){if(this.dead||this.pending||!this.writer||this.signal?.aborted)throw Error('Verbindung geschlossen, belegt oder abgebrochen');const bytes=C.frame(this.cfg.address,cmd);const result=new Promise((resolve,reject)=>{const p={cmd,resolve,reject,start:performance.now(),abort:()=>this.finish(Error('Abgebrochen'))};this.pending=p;p.timer=setTimeout(()=>{const e=this.evidence;this.finish(Error('Antwort-Timeout: '+(!e.rx?'keine RX-Daten':e.invalid?'ungültiger Frame / Adresse / XOR ('+e.lastError+')':e.unexpected?'unerwartete Antwort / Kanal nicht bestätigt':e.echo?'nur Echo oder keine passende Antwort':e.noise?'RX-Störbytes':'unvollständiger Frame')))},timeout);this.signal?.addEventListener('abort',p.abort,{once:true})});this.log('tx',{command:cmd,hex:hex(bytes),ascii:ascii(bytes),bytes:Array.from(bytes)});this.evidence={rx:0,echo:0,noise:0,invalid:0,unexpected:0,lastError:null};this.writePromise=this.writer.write(bytes);this.writePromise.then(()=>this.log('tx-complete',{command:cmd,bytes:bytes.length}),e=>{this.log('tx-error',{command:cmd,error:String(e)});this.finish(e)});const reply=await result;let sendTimer;try{await Promise.race([this.writePromise,new Promise((_,reject)=>sendTimer=setTimeout(()=>reject(Error('Sendeabschluss-Timeout')),timeout))]);return reply}finally{clearTimeout(sendTimer)}}
 async close(){let cleanupError=null;this.dead=true;this.finish(Error('Verbindung geschlossen'));if(this.reader){let t;try{const cancel=this.reader.cancel().catch(e=>this.log('read-cancel-error',String(e)));await Promise.race([Promise.all([cancel,this.loop]),new Promise((_,reject)=>t=setTimeout(()=>reject(Error('Reader-Abbruch: Zeitlimit')),1000))])}catch(e){cleanupError=e;this.log('read-cleanup-error',String(e))}finally{clearTimeout(t);try{this.reader.releaseLock()}catch{}}}if(this.writer){if(this.writePromise){let timer;try{await Promise.race([this.writePromise,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Sendeabschluss blockiert')),500))])}catch(e){this.log('write-cleanup-error',String(e));void this.writer.abort(e).catch(()=>{})}finally{clearTimeout(timer)}}try{this.writer.releaseLock()}catch{}}if(this.openUncertain)throw Error('Portöffnung nicht bestätigt – erneut wählen');if(this.opened){let t;try{await Promise.race([this.port.close(),new Promise((_,reject)=>t=setTimeout(()=>reject(Error('Port schliessen: Zeitlimit')),1500))]);this.log('closed',{})}finally{clearTimeout(t)}}if(cleanupError)throw cleanupError}
}
class LanLink{
 constructor(api,cfg,log,signal){this.api=api;this.cfg=cfg;this.log=log;this.signal=signal;this.dead=false}
 async open(){if(this.signal?.aborted)throw Error('Abgebrochen');this.log('lan-open',{ip:this.cfg.ip,port:1080})}
 async query(cmd,timeout=this.cfg.timeout){if(this.dead||this.signal?.aborted)throw Error('LAN getrennt');const abort=()=>{this.dead=true;this.api.cancel().catch(()=>{})};this.signal?.addEventListener('abort',abort,{once:true});try{const r=await this.api.query(this.cfg.ip,cmd,timeout);for(const e of r.events||[])this.log('lan-'+e.kind,e);if(!r.ok)throw Error(r.error||'LAN Fehler');parse(cmd,r.reply);this.log('reply',{command:cmd,reply:r.reply,ms:r.ms});return r.reply}catch(e){this.dead=true;this.log('lan-error',String(e));throw e}finally{this.signal?.removeEventListener('abort',abort)}}
 async close(){this.dead=true}
}
function profileSignature(p){return JSON.stringify([p.mode,p.ip,p.address,p.baudRate,p.parity,p.stopBits,p.signal,p.port?.usbVendorId??null,p.port?.usbProductId??null,p.humidityChannel,p.humidityState,p.bounds])}
const api={LanLink,signalProfiles,validHumidity,profileSignature,channels,isRead,parse,candidates,checkedValue,guard,setValue,start,stop,Link,hex,ascii};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CTS_MANUAL=api
})(typeof window==='undefined'?globalThis:window);
