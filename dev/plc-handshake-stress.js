'use strict';
(()=>{
const $=id=>document.getElementById(id),P=window.HandshakeTrace,S=window.HandshakeStress;
let port,reader,writer,report,stop=false,busy=false,buffer='',pending=null,decoder;
const status=s=>$('status').textContent=s;
async function exchange(cmd,timeout=90000){
 await writer.write(new TextEncoder().encode(cmd+'\r'));
 const deadline=performance.now()+timeout;
 for(;;){const m=/(?:^|\n):\r?\n/.exec(buffer);if(m){const n=m.index+m[0].length,out=buffer.slice(0,n);buffer=buffer.slice(n);return out}
 let timer;if(!pending)pending=reader.read();try{const x=await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('USB-Timeout')),Math.max(0,deadline-performance.now()))})]);pending=null;if(x.done)throw Error('USB getrennt');buffer+=decoder.decode(x.value,{stream:true});if(buffer.length>2e6)throw Error('Antwort zu gross')}finally{clearTimeout(timer)}}
}
async function close(){try{await reader?.cancel()}catch{}try{await pending}catch{}try{reader?.releaseLock()}catch{}try{writer?.releaseLock()}catch{}try{await port?.close()}catch{}port=reader=writer=pending=null;}
function render(){if(!report)return;report.summary=S.summarize(report.rows);$('stats').textContent=JSON.stringify({...report.summary,last:report.rows.at(-1)?Object.fromEntries(Object.entries(report.rows.at(-1)).filter(([k])=>k!=='raw')):null},null,2);$('progress').value=report.rows.length;$('export').disabled=false;}
function verifyBle(raw,condition){if(!raw.includes('# BLE STATUS'))throw Error('BLE-Status unbekannt');if(condition==='off'&&!raw.includes('ENABLED=0'))throw Error('BLE ist nicht deaktiviert');if(condition==='advertising'&&(!raw.includes('ENABLED=1')||!raw.includes('ADVERTISING=1')))throw Error('BLE-Advertising nicht bestätigt');if(condition==='connected-idle'&&(!raw.includes('ENABLED=1')||!raw.includes('ADVERTISING=0')))throw Error('BLE-Zustand passt nicht; Peer-Verbindung extern bestätigen');}
$('start').onclick=async()=>{
 if(busy)return;if(!$('ack').checked){status('Bitte zuerst Prüfaufbau bestätigen.');return}busy=true;stop=false;$('start').disabled=true;$('stop').disabled=false;$('export').disabled=true;
 const count=Number($('count').value),condition=$('condition').value;report={schema:'ELMOS-HANDSHAKE-STRESS-v1',createdAt:new Date().toISOString(),countPerMode:count,condition,rows:[],bleChecks:[],errors:[],completed:false};$('progress').max=count*2;$('progress').value=0;
 try{if(!navigator.serial)throw Error('Chrome/Edge mit Web Serial erforderlich');port=await navigator.serial.requestPort();await port.open({baudRate:115200});reader=port.readable.getReader();writer=port.writable.getWriter();buffer='';decoder=new TextDecoder();pending=null;
 report.firmware=await exchange('.VERSION',10000);report.caps=await exchange('BRIDGE_INFO',10000);if(!report.firmware.includes('v0.41.3')||!report.caps.includes('PLC_HANDSHAKE_TRACE_V3'))throw Error('V0.41.3 erforderlich');
 const check=async()=>{const raw=await exchange('BLE STATUS',10000);report.bleChecks.push({at:report.rows.length,raw});verifyBle(raw,condition)};
 await check();const io=await exchange('PLC IO GPIO4',10000);if(!io.includes('# PLC IO GPIO4'))throw Error('GPIO4-Modus nicht verfügbar');
 for(let i=0;i<count&&!stop;i++){if(i&&i%10===0)await check();for(const mode of (i%2?[2,0]:[0,2])){if(stop)break;status('Paar '+(i+1)+' / '+count+' · '+(mode===0?'Referenz':'GPIO4'));let raw='';try{raw=await exchange('PLC LAB HS RUN '+mode);const r=P.parse(raw,mode),a=S.assess(r);a.pair=i+1;report.rows.push(a);render();if(raw.includes('HS_REBOOT_REQUIRED')||!r.f||r.f.RESTORED!=='1'||r.f.NVM_WRITES!=='0'||raw.includes('HS_MEMORY')||!report.summary.uidConsistent&&report.summary.uids.length>1)throw Error('Sicherheitsabbruch: '+a.issues.join(', '));}catch(e){if(report.rows.at(-1)?.raw!==raw||!raw){report.rows.push({mode,pair:i+1,ok:false,issues:[String(e.message)],raw});render()}throw e}await new Promise(resolve=>setTimeout(resolve,100));}}
 await check();report.completed=!stop&&report.rows.length===count*2;status(report.completed?'Prüfung abgeschlossen. JSON exportieren; vor Abgleich neu initialisieren.':'Gestoppt. Teilbericht exportieren.');
 }catch(e){report.errors.push(String(e.message));status('Abbruch: '+e.message+' · Teilbericht exportieren. ESP32 vor erneutem Abgleich neu initialisieren.')}finally{await close();busy=false;$('start').disabled=false;$('stop').disabled=true;render()}
};
$('stop').onclick=()=>{stop=true;status('Stopp nach aktuellem Versuch angefordert.')};
$('export').onclick=()=>{if(!report)return;const u=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='ELMOS_HANDSHAKE_STRESS_'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
})();