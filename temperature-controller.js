/* CTS ASCII serial protocol, manufacturer sections 2.1, 3.3, 3.5, 3.7, 3.8, 3.11, 3.20. */
(function(root){
'use strict';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function frame(address,command){
 if(!Number.isInteger(address)||address<1||address>32||!command||[...command].some(c=>c.charCodeAt(0)>127))throw Error('CTS Adresse/Befehl ungültig');
 const data=[0x80+address,...[...command].map(c=>c.charCodeAt(0)|128)];
 return Uint8Array.from([2,...data,data.reduce((a,b)=>a^b,0)|128,3]);
}
function decode(bytes,address){
 if(bytes.length<5||bytes[0]!==2||bytes.at(-1)!==3||bytes[1]!==128+address||bytes.slice(1,-1).some(b=>!(b&128)))throw Error('CTS Frame/Adresse ungültig');
 const data=bytes.slice(1,-2);if((data.reduce((a,b)=>a^b,0)|128)!==bytes.at(-2))throw Error('CTS XOR-Prüfsumme ungültig');
 return String.fromCharCode(...data.slice(1).map(b=>b&127));
}
function analog(reply,cmd){const m=reply.match(/^([AG][0-9]) ([+-]?\d{2,3}\.\d) ([+-]?\d{2,3}\.\d)$/);if(!m||m[1]!==cmd)throw Error('CTS Kanalantwort ungültig: '+reply);return {first:Number(m[2]),second:Number(m[3])}}
function state(reply){if(!/^S[01]{8}[\x00-\x7f]$/.test(reply))throw Error('CTS Status ungültig: '+reply);return {running:reply[1]==='1',fault:reply[2]==='1',channels:reply.slice(3,9),code:reply.charCodeAt(9),raw:reply}}
function temperatureField(t){if(!Number.isFinite(t)||t< -99.9||t>999.9)throw Error('CTS Temperaturformat ungültig');return (t<0?'-':'')+Math.abs(t).toFixed(1).padStart(t<0?4:5,'0')}
class Serial{
 constructor(port,address,log=()=>{}){this.port=port;this.address=address;this.log=log;this.pending=null;this.dead=false;this.buffer=[];this.error=null}
 async open(options={}){await this.port.open({baudRate:19200,dataBits:8,parity:'odd',stopBits:1,flowControl:'none',...options});this.reader=this.port.readable.getReader();this.writer=this.port.writable.getWriter();this.loop=this.readLoop()}
 fail(e){this.error=e;this.log('cts-error',e.message);if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);p.reject(e)}}
 async readLoop(){try{while(!this.dead){const r=await this.reader.read();if(r.done)throw Error('CTS USB getrennt');this.log('cts-rx-bytes',Array.from(r.value));for(const byte of r.value){if(byte===2){if(this.buffer.length)throw Error('CTS verschachtelter Frame');this.buffer=[2];continue}if(!this.buffer.length)throw Error('CTS unerwartetes Byte');this.buffer.push(byte);if(this.buffer.length>1024)throw Error('CTS Frame zu lang');if(byte===3){const msg=decode(this.buffer,this.address);this.buffer=[];this.log('cts-rx',msg);if(!this.pending)throw Error('CTS unerwartete Antwort');const p=this.pending;this.pending=null;clearTimeout(p.timer);p.resolve(msg)}}}}catch(e){if(!this.dead)this.fail(e)}}
 async query(command){if(this.dead||this.error||this.pending)throw this.error||Error('CTS Port belegt/geschlossen');const data=frame(this.address,command);this.log('cts-tx',{command,bytes:Array.from(data)});const result=new Promise((resolve,reject)=>{this.pending={resolve,reject,timer:setTimeout(()=>this.fail(Error('CTS Antwort-Timeout')),4000)}});result.catch(()=>{});let timer;try{await Promise.race([this.writer.write(data),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('CTS Sende-Timeout')),2000))]);return await result}catch(e){this.fail(e);throw e}finally{clearTimeout(timer)}}
 async close(){this.dead=true;if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(Error('CTS geschlossen'));this.pending=null}if(this.reader){try{await this.reader.cancel()}catch{}try{await this.loop}catch{}try{this.reader.releaseLock()}catch{}}if(this.writer){if(this.error){try{await this.writer.abort(this.error)}catch{}}try{this.writer.releaseLock()}catch{}}await this.port.close()}
}
class CTS{
 constructor(io,{channel=0,min,max}={}){if(!Number.isInteger(channel)||channel<0||channel>9||!Number.isFinite(min)||!Number.isFinite(max)||max<=min)throw Error('CTS Prüfgrenzen/Kanal ungültig');this.io=io;this.channel=channel;this.min=min;this.max=max;this.verified=false;this.owned=false}
 async status(){return state(await this.io.query('S'))}
 async read(){const s=await this.status();if(s.fault)throw Error('CTS Sammelstörung: '+s.code);const a=analog(await this.io.query('A'+this.channel),'A'+this.channel);return {c:a.first,setpoint:a.second,...s}}
 async init(){const prog=await this.io.query('P');if(prog!=='P000')throw Error('CTS Fremdprogramm aktiv/Antwort ungültig: '+prog);const s=await this.read();if(s.running)throw Error('CTS läuft bereits; zuerst am Gerät stoppen');if(s.c<this.min||s.c>this.max)throw Error('CTS Isttemperatur ausserhalb bestätigter Prüflingsgrenzen');const g=analog(await this.io.query('G'+this.channel),'G'+this.channel);if(g.first>this.min||g.second<this.max)throw Error('Prüfgrenzen ausserhalb CTS Gerätegrenzen');this.verified=true;return {protocol:'CTS ASCII',channel:this.channel,limits:g,initial:s}}
 async setTemperature(c){if(!this.verified||c<this.min||c>this.max||!Number.isFinite(c)||Math.abs(c*10-Math.round(c*10))>1e-7)throw Error('CTS Sollwert ausserhalb bestätigter Grenzen/Auflösung');if(await this.io.query('P')!=='P000')throw Error('CTS Fremdprogramm aktiv');const before=await this.read();if(before.running&&!this.owned)throw Error('CTS Fremdbetrieb');this.owned=true;if(await this.io.query('a'+this.channel+' '+temperatureField(c))!=='a')throw Error('CTS Sollwert nicht bestätigt');if(!before.running){if(!/^s1$/i.test(await this.io.query('s1 1')))throw Error('CTS Start nicht bestätigt')}const after=await this.read();if(!after.running)throw Error('CTS nicht gestartet');return after}
 async stop(){if(!this.owned)return null;if(!/^s1$/i.test(await this.io.query('s1 0')))throw Error('CTS Stopp nicht bestätigt');const s=await this.status();if(s.running)throw Error('CTS läuft weiterhin');this.owned=false;return s}
}
async function stable(device,target,{tolerance=.5,holdMs=60000,soakMs=900000,timeoutMs=7200000,interval=2000,check=()=>{},onRead=()=>{}}={}){
 const start=Date.now();let since=null,values=[];
 while(Date.now()-start<timeoutMs){check();const r=await device.read();await onRead(r);if(!r.running||r.c<device.min-tolerance||r.c>device.max+tolerance)throw Error('CTS ausserhalb Betriebsgrenzen oder gestoppt');if(Math.abs(r.c-target)<=tolerance&&Math.abs(r.setpoint-target)<=.11){if(since===null)since=Date.now();values.push(r.c);if(Math.max(...values)-Math.min(...values)>tolerance){since=null;values=[]}else if(values.length>=3&&Date.now()-since>=holdMs+soakMs)return {c:values.reduce((a,b)=>a+b,0)/values.length,elapsedMs:Date.now()-start,spread:Math.max(...values)-Math.min(...values)}}else{since=null;values=[]}await sleep(interval)}
 throw Error('CTS Temperaturstabilisierung Timeout')
}
const api={frame,decode,analog,state,temperatureField,Serial,CTS,stable};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ELMOS_CTS=Object.freeze(api)
})(typeof window==='undefined'?globalThis:window);