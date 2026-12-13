'use strict';
const net=require('node:net');
function privateIP(ip){if(typeof ip!=='string'||net.isIP(ip)!==4)return false;const [a,b]=ip.split('.').map(Number);return a===10||a===172&&b>=16&&b<=31||a===192&&b===168||a===169&&b===254}
function permitted(cmd){return typeof cmd==='string'&&/^(?:S|P|F|O|T|Aa|[AGURE][0-9:;<=>?]|a[0-9:;<=>?] (?:\d{3}|-\d{2})\.\d|s1 [01])$/.test(cmd)}
function length(cmd){if(cmd==='S')return 10;if(cmd==='P')return 4;if(cmd==='F')return 33;if(cmd==='T')return 13;if(/^[AGU][0-9:;<=>?]$/.test(cmd))return 14;if(/^E[0-9:;<=>?]$/.test(cmd))return 8;if(/^R[0-9:;<=>?]$/.test(cmd))return 30;if(cmd.startsWith('a'))return 1;if(cmd.startsWith('s'))return 2;return null}
function exchange(ip,cmd,timeout=700,signal){
 if(!privateIP(ip)||!permitted(cmd)||!Number.isInteger(timeout)||timeout<100||timeout>4000)return Promise.reject(Error('Ungültige CTS LAN Anfrage'));
 return new Promise(resolve=>{
  const started=Date.now(),events=[],chunks=[];let total=0,finished=false,idle=null,timer=null;
  const socket=new net.Socket(),record=(kind,data)=>events.push({kind,ms:Date.now()-started,data});
  function finish(error=null){if(finished)return;finished=true;clearTimeout(timer);clearTimeout(idle);signal?.removeEventListener('abort',abort);socket.destroy();resolve({ok:!error,error,reply:Buffer.concat(chunks).toString('latin1'),events,ms:Date.now()-started})}
  const abort=()=>finish('Abgebrochen');if(signal?.aborted)return abort();
  signal?.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>finish('LAN Antwort-Timeout'),timeout);
  socket.on('error',e=>{record('socket-error',{code:e.code,message:e.message});finish(e.code||e.message)});
  socket.on('connect',()=>{record('tcp-connected',{ip,port:1080});const b=Buffer.from(cmd,'ascii');record('tx',{bytes:[...b],hex:b.toString('hex'),ascii:cmd});socket.write(b,e=>{if(e)finish(e.message)})});
  socket.on('data',b=>{total+=b.length;if(total>8192)return finish('RX-Limit');chunks.push(b);record('rx',{bytes:[...b],hex:b.toString('hex'),ascii:b.toString('latin1')});const expected=length(cmd);if(expected&&total>=expected){if(total!==expected)return finish('Unerwartete Antwortlänge');return finish()}clearTimeout(idle);if(!expected||total===1&&/^[0-9:;<=>?]$/.test(b.toString('latin1')))idle=setTimeout(()=>finish(),100)});
  socket.on('end',()=>finish(total?null:'Verbindung ohne Antwort beendet'));socket.connect(1080,ip);
 });
}
module.exports={privateIP,permitted,length,exchange};
