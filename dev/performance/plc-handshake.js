'use strict';
(()=>{
const $=id=>document.getElementById(id),P=window.HandshakeTrace,S=window.HandshakeStress,enc=new TextEncoder();
let port,reader,writer,pending,buffer='',dec=new TextDecoder(),broken=false,busy=false,selected=0,frame=null,zoom=1,pan=0,marks=[],layout=null;
let activeModes=[2],hover=null,drag=null,suppressClick=false;
let report={schema:'ELMOS-HANDSHAKE-TRACE-v2',createdAt:new Date().toISOString(),nvmWrites:0,runs:[]};
function status(s){$('status').textContent=s}
function preferredFrame(r){if(!r||r.mode!==2)return null;const has=f=>P.tracks(r,f).some(t=>t.edges.length>0),fs=r.frames||[];for(const test of [f=>decodeReply(r,f).kind==='ok',f=>f.rx>1,f=>f.rx>0,()=>true]){const i=fs.findIndex(f=>test(f)&&has(f));if(i>=0)return i}return null}
// Offline reconstruction of PLC Manchester replies, following v0.41.3 plc_read.h.
// Firmware baud is half-bit rate, i.e. 125 kHz => 16 us per Manchester bit.
const VIEWER_VERSION='1.7.1';
const embedded=new URLSearchParams(location.search).get('embedded')==='1';
let releaseBlocked=false;
const parentLogger=()=>{if(!embedded)return null;try{return window.parent!==window?window.parent.ELMOS_PLC_SIGNAL_LOGGER:null}catch{return null}};
window.ELMOS_LOGGER_BUSY=()=>busy;
let protocolEnabled=true;
const replyCache=new WeakMap();
const HEX=(n,w=2)=>Number(n).toString(16).toUpperCase().padStart(w,'0');
const liveRegisters={0x26:['ADC_TC','Temperaturkanal TC · ADC-Rohwert',true],0x28:['ADC_T','Temperaturkanal T · ADC-Rohwert',true],0x2A:['ADC_S','Druck-/Sensorsignal · ADC-Rohwert',true],0x38:['VERSION','Chipversion · oberes Wort der 48-Bit-UID',false]};
function registerInfo(addr,value){
 const live=liveRegisters[addr];if(live)return {name:live[0],description:live[1],fields:[],signed:live[2]&&Number.isInteger(value)?(value&0x8000?value-65536:value):null};
 const help=typeof ELMOS_EEPROM_HELP!=='undefined'?ELMOS_EEPROM_HELP:null;
 if(help)for(let i=0;i<64;i++){if(help.knownRam(i)!==addr)continue;const d=help.describe(i,Number.isInteger(value)?value:0);return {name:d.name,description:d.short+' · '+d.description,fields:Number.isInteger(value)?d.fields:[],interpreted:Number.isInteger(value)?d.interpreted:null,format:d.format}}
 return {name:'Unbekanntes Register',description:'Für diese RAM-Registeradresse liegt keine bestätigte Zuordnung vor.',fields:[]};
}
function headerCrc(slave,addr){let state=15;for(const [byte,bits] of [[slave,8],[addr,8],[0,4]])for(let i=0;i<bits;i++)state=((state<<1)^((((state>>3)^(byte>>(7-i)))&1)?3:0))&15;return state}
const handshakePurposes={
 0x06:'PLC-Schnittstellenfreigabe prüfen (plc_en, Bit 2). Der Registername bedeutet nicht, dass I²C verwendet wird.',
 0x1C:'Analog-Frontend prüfen: PGA1, Offset und PGA2; die Firmware prüft unter anderem Pflichtbit 11.',
 0x2A:'Digitalen Druck-/Sensorsignal-Rohwert lesen und den Registerzugriff prüfen. Kein kalibrierter Druckwert.',
 0x38:'VERSION lesen: oberes Wort der Chipkennung; Identität des E703.11 prüfen.',
 0x52:'SER1 lesen: mittleres Wort der 48-Bit-Chipkennung.',
 0x50:'SER0 lesen: unteres Wort der 48-Bit-Chipkennung.',
 0x0E:'Messbetrieb über CFG_PERIOD kontrollieren.'
};
function explainFrame(r,f){
 const b=(f.bytes.match(/../g)||[]).map(x=>parseInt(x,16)),reply=decodeReply(r,f);
 if(![4,7].includes(b.length)||b[0]!==2)return {title:'Unbekannter Telegrammtyp',tx:'Keine verifizierte Interpretation verfügbar.',rx:reply.text,fields:[],bytes:[]};
 const read=!!(b[1]&1),write=!read,addr=b[2],word=write&&b.length===7?b[4]*256+b[5]:null,consistent=(read&&b.length===4)||(write&&b.length===7),value=read&&reply.kind==='ok'?reply.word:word;
 const info=registerInfo(addr,value),broadcast=(b[1]&254)===254,slave= broadcast?'Broadcast (0xFE)':'Sensoradresse 0x'+HEX(b[1]&254);
 const fixedHeader=broadcast&&write&&((addr===0xAC&&word===0x2B42&&b[3]===0x1C)||(addr===0x0E&&word===0x5CFD&&b[3]===0x1A)||(addr===0x06&&(word===0x6C04||word===0x6C05)&&b[3]===0x07));const headerOk=fixedHeader||b[3]===headerCrc(b[1],addr);let crc=0xF3;if(write&&word!==null)for(const v of b.slice(2,6))crc=crc8(crc,v);
 const checksumOk=consistent&&headerOk&&(read||crc===b[6]);
 let title=(read?'Lesen':'Schreiben')+' · '+info.name+' (0x'+HEX(addr)+')',tx=read?'Registerwert anfordern.':word===null?'Schreibdaten fehlen.':'Wert 0x'+HEX(word,4)+' senden.',special=false;
 if(consistent&&checksumOk&&broadcast&&write){
  if(addr===0xAC&&word===0x2B42){title='Magic Cookie · 1/2';tx='Erstes Freigabetelegramm für den PLC-/1-Wire-Zugriff.';special=true}
  else if(addr===0x0E&&word===0x5CFD){title='Magic Cookie · 2/2';tx='Zweites Freigabetelegramm der Startsequenz; nicht als normaler Periodenwert interpretieren.';special=true}
  else if(addr===0x06&&(word===0x6C04||word===0x6C05)){title='PSSC · RAM-Zugriff / PLC-Freigabe';tx='Bekanntes Recovery-/Freigabetelegramm an CFG_SPI_I2C mit Wert 0x'+HEX(word,4)+'.';special=true}
 }
 if(!consistent){title='Inkonsistentes Telegramm';tx='Lese-/Schreibbit passt nicht zur Länge.'}else if(!checksumOk){tx+=' Achtung: TX-Prüfsumme oder Header nicht bestätigt.'}
 let rx=reply.kind==='ok'?'Gültige Sensorantwort: Registerwert 0x'+HEX(reply.word,4)+' ('+reply.word+' unsigned).':write&&consistent?'Bei diesem Schreibtelegramm wird keine RX-Antwort erwartet. Aus TX allein ist die Ausführung nicht bestätigt.':reply.text;
 if(read&&reply.kind==='ok'&&info.signed!==null&&info.signed!==undefined)rx+=' Vorzeichenbehafteter Rohwert: '+info.signed+'.';
 if(read&&reply.kind==='ok'&&info.interpreted!==null&&info.interpreted!==undefined)rx+=' '+info.format+': '+info.interpreted+'.';
 if(addr===0x0E&&!special&&Number.isInteger(value)){const periods={0:'Keine Messung',1:'Kontinuierliche Messung',2:'Einzelmessung nach CMD.start'};if(periods[value]){if(read)rx+=' '+periods[value]+'.';else tx+=' '+periods[value]+'.'}}
 const labels=['Präambel','Adresse + R/W','Register','Header / CRC4', 'Daten HIGH','Daten LOW','CRC8'];
 const purpose=special?tx:read?(handshakePurposes[addr]||'Registerwert über PLC/1-Wire abfragen.'):word!==null?'Schreibwert an das adressierte Register übertragen.':'Schreibtelegramm prüfen.';
 const outcome=write&&consistent?(!checksumOk?'TX nicht bestätigt':'Keine Antwort erwartet'):reply.kind==='ok'?'CRC-geprüfte Antwort':reply.kind==='none'?'Keine RX-Flanken':reply.kind==='crc'?'CRC-Fehler':reply.kind==='ambiguous'?'Mehrdeutige Antwort':reply.kind==='partial'?'RX vorhanden, nicht dekodierbar':'Nicht auswertbar';
 const highlights=[];
 if(read&&reply.kind==='ok'&&checksumOk){
  if(addr===0x06)highlights.push('plc_en (Bit 2): '+(reply.word&4?'aktiv · permanenter 1-Wire-Betrieb freigegeben':'inaktiv · permanenter 1-Wire-Betrieb nicht freigegeben'));
  if(addr===0x1C){highlights.push('Pflichtbit 11: '+(reply.word&0x800?'gesetzt':'nicht gesetzt'));for(const field of info.fields.filter(x=>['PGA1','PGA2','Offset-DAC'].includes(x.name)))highlights.push(field.name+': '+field.meaning)}
  if(addr===0x2A||addr===0x26||addr===0x28)highlights.push('ADC-Rohwert: '+info.signed+' Digits');
  if([0x38,0x52,0x50].includes(addr)&&r.uid)highlights.push('UID gemäss Gesamtaufnahme: '+r.uid);
 }
 return {title,tx,rx,slave,purpose,outcome,highlights,read,write,value:checksumOk?value:null,description:special?'Bekannte Startsequenz gemäss Firmware. Wirkung erst durch nachfolgende gültige Registerlesungen bestätigen.':info.description,fixedHeader,fields:checksumOk&&!special&&consistent&&(write||reply.kind==='ok')?info.fields:[],checksumOk,bytes:b.map((v,i)=>({hex:HEX(v),label:labels[i]}))};
}
let protocolMoreOpen=false;
function dom(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el}
function detailLine(parent,label,value){if(value===undefined||value===null||value==='')return;const p=dom('p');p.append(dom('strong','',label+': '),document.createTextNode(String(value)));parent.append(p)}
function byteRow(parent,label,bytes,cls){parent.append(dom('h4','',label));const row=dom('div','protocol-bytes '+cls);for(const b of bytes){const cell=dom('div');cell.append(dom('strong','',b.hex),dom('small','',b.label));row.append(cell)}parent.append(row)}
function renderProtocol(r,f){
 const el=$('protocolDetails');if(!el)return;el.hidden=!protocolEnabled;el.replaceChildren();if(!protocolEnabled)return;
 if(!f){el.textContent=r?'Telegramm auswählen, um seine Bedeutung zu sehen.':'Noch keine Aufnahme.';return}
 const d=explainFrame(r,f),reply=decodeReply(r,f);
 const head=dom('div','protocol-head');head.append(dom('h3','',d.title),dom('span','protocol-result',d.outcome||'Nicht auswertbar'));el.append(head);
 if(d.purpose)el.append(dom('p','protocol-purpose',d.purpose));
 const concise=dom('div','protocol-brief');
 const tx=dom('div','protocol-tx'),rx=dom('div','protocol-rx');
 tx.append(dom('strong','','TX · Anfrage'),dom('p','',d.tx));rx.append(dom('strong','','RX · Antwort'),dom('p','',d.rx));concise.append(tx,rx);el.append(concise);
 if(d.highlights?.length){const list=dom('div','protocol-highlights');for(const v of d.highlights)list.append(dom('span','',v));el.append(list)}
 const more=dom('details','logger-extra protocol-more');more.open=protocolMoreOpen;more.ontoggle=()=>{protocolMoreOpen=more.open};more.append(dom('summary','','Technische Details · Bytes, Register, Bitfelder und Timing'));
 detailLine(more,'Protokoll','PLC / 1-Wire · GPIO4 (digital)');
 detailLine(more,'Adressierung',d.slave);
 detailLine(more,'Registerfunktion',d.description);
 detailLine(more,'TX-Prüfung',d.checksumOk===undefined?'Nicht verfügbar':d.checksumOk?(d.fixedHeader?'Bekannter Firmware-Header · CRC8 gültig':'CRC gültig (Firmware-Bytes)'):'CRC oder Format ungültig');
 byteRow(more,'TX · Firmware-Bytes',d.bytes||[],'tx-bytes');
 if(reply.kind==='ok')byteRow(more,'RX · aus GPIO4-Flanken rekonstruiert',reply.hex.map((hex,i)=>({hex,label:['Präambel','Daten HIGH','Daten LOW','CRC8'][i]})),'rx-bytes');
 if(Number.isInteger(d.value)){detailLine(more,'Registerwert (hex / unsigned / signed)','0x'+HEX(d.value,4)+' / '+d.value+' / '+(d.value&0x8000?d.value-65536:d.value));detailLine(more,'Binär',d.value.toString(2).padStart(16,'0').replace(/(.{4})(?=.)/g,'$1 '))}
 if(d.fields?.length){more.append(dom('h4','','Dokumentierte Bitfelder'));for(const field of d.fields)detailLine(more,'Bit '+field.bits+' · '+field.name,field.raw+' · '+field.meaning)}
 more.append(dom('h4','','Zeitmessung'));
 detailLine(more,'Zeit seit Aufnahmestart',fmt(f.tx/1000,3)+' ms');
 detailLine(more,'Vorlauf / TX / RX-Fenster',[f.tx-f.begin,f.release-f.tx,f.end-f.release].map(v=>fmt(v,1)+' µs').join(' / '));
 detailLine(more,'Nominale Manchester-Bitzeit',fmt(2e6/f.baud,3)+' µs · Halbbit '+fmt(1e6/f.baud,3)+' µs');
 if(reply.kind==='ok'){const start=reply.times[0]-reply.dt/2,end=reply.times[31]+reply.dt/2;detailLine(more,'RX-Start nach Busfreigabe (rekonstruiert)',fmt(start-(f.release-f.begin),3)+' µs');detailLine(more,'RX-Bitzeit / Datenrate (rekonstruiert)',fmt(reply.dt,3)+' µs / '+fmt(1000/reply.dt,2)+' kbit/s');detailLine(more,'RX-Telegrammdauer (rekonstruiert)',fmt(end-start,3)+' µs')}
 detailLine(more,'RX-Flanken laut Firmware',f.rx);
 more.append(dom('p','muted','TX-Bytes stammen aus den Firmware-Metadaten. RX-Bytes werden aus den digitalen Flanken rekonstruiert. Eine gültige CRC belegt nicht allein die Ausführung eines Schreibbefehls. Nicht dokumentierte Felder bleiben Rohwerte.'));
 el.append(more);
}
function crc8(state,byte){for(let i=0;i<8;i++)state=((state<<1)^((((state>>7)^(byte>>(7-i)))&1)?7:0))&255;return state}
function decodeReply(r,f){
 if(replyCache.has(f))return replyCache.get(f);
 const result=decodeReplyRaw(r,f);replyCache.set(f,result);return result;
}
function decodeReplyRaw(r,f){
 const request=(f.bytes.match(/../g)||[]).map(x=>parseInt(x,16));
 if(request.length===7&&!(request[1]&1))return {kind:'write',text:'Schreibtelegramm · keine Antwort erwartet'};
 if(request.length!==4||!(request[1]&1)||request[0]!==2)return {kind:'unknown',text:'Unbekannter Telegrammtyp'};
 if(!f.rx)return {kind:'none',text:'Keine RX-Flanken gemeldet'};
 if(r.f?.TRACE!=='GPIO_POLL'||r.mode!==2||!f.baud)return {kind:'unknown',text:'RX-Dekodierung nicht verfügbar'};
 const edges=(P.tracks(r,f).find(t=>t.label.startsWith('GPIO4'))?.edges||[]).filter(e=>e.t>=f.release-f.begin&&e.t<=f.end-f.begin);
 const bt=2e6/f.baud,tol=bt/4,valid=new Map();let bad=false;
 for(let i=0;i<edges.length;i++){if(!edges[i].l)continue;const first=edges[i].t;let last=first,n=0;
  for(let j=i+1;j<edges.length&&n<5;j++){const e=edges[j];if(!e.l)continue;if(Math.abs(e.t-last-bt)>tol)break;last=e.t;n++}
  if(n!==5)continue;const dt=(last-first)/5,bytes=[0,0,0,0],times=[];let k=i,expected=first,bit=0;
  for(;bit<32;bit++){while(k<edges.length&&edges[k].t<expected-tol)k++;if(k===edges.length||edges[k].t>expected+tol)break;const e=edges[k++];bytes[bit>>3]=(bytes[bit>>3]<<1)|Number(!e.l);times.push(e.t);expected=e.t+dt;if(bit===7&&bytes[0]!==2)break}
  if(bit!==32)continue;let crc=0xF3;for(const b of [request[2],request[3],...bytes.slice(0,3)])crc=crc8(crc,b);if(crc!==bytes[3]){bad=true;continue}
  const hex=bytes.map(b=>b.toString(16).padStart(2,'0').toUpperCase());valid.set(hex.join(''),{kind:'ok',hex,word:bytes[1]*256+bytes[2],times,dt,text:hex.join(' ')});
 }
 if(valid.size===1)return valid.values().next().value;
 return {kind:valid.size>1?'ambiguous':bad?'crc':'partial',text:valid.size>1?'Mehrdeutige Antwort':bad?'CRC ungültig':'RX-Aktivität · keine gültige Antwort dekodiert'};
}
function spacedHex(s){return (String(s||'').match(/.{1,2}/g)||[]).join(' ')}
function normalSummary(r){return !r?.ok?'Handshake fehlgeschlagen. Signalverlauf prüfen.':r.complete?'Handshake erfolgreich · Aufzeichnung vollständig gemeldet.':'Handshake erfolgreich · Aufzeichnung unvollständig.'}
function controls(){$('readTest').disabled=busy||releaseBlocked;$('run').disabled=busy||releaseBlocked;$('record').disabled=busy||releaseBlocked;$('disconnect').disabled=embedded||busy||!port;$('export').disabled=busy||!report.runs.length;$('importBtn').disabled=busy;$('png').disabled=busy||!report.runs.length;}
async function exchange(cmd,timeout=90000){if(broken||!reader||!writer)throw Error('USB nicht synchron');const deadline=performance.now()+timeout;try{await writer.write(enc.encode(cmd+'\r'));while(true){const m=/(?:^|\n):\r?\n/.exec(buffer);if(m){const n=m.index+m[0].length,out=buffer.slice(0,n);buffer=buffer.slice(n);return out}if(!pending)pending=reader.read();let timer;try{const r=await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('USB-Timeout')),Math.max(0,deadline-performance.now()))})]);pending=null;if(r.done)throw Error('USB getrennt');buffer+=dec.decode(r.value,{stream:true});if(buffer.length>2000000)throw Error('Antwort zu gross')}finally{clearTimeout(timer)}}}catch(e){broken=true;throw e}}
async function disconnect(){
 try{await reader?.cancel()}catch{}try{await pending}catch{}try{reader?.releaseLock()}catch{}try{writer?.releaseLock()}catch{}
 let error=null;try{await port?.close()}catch(e){error=e}
 port=reader=writer=pending=null;buffer='';broken=false;
 if(embedded&&error){releaseBlocked=true;status(String(error.message||error));controls();return false}
 controls();return true;
}
async function connect(){
 if(releaseBlocked)throw Error('USB-Ende nicht bestätigt. ESP32 neu starten und Kalibrator neu laden.');
 if(port&&!broken)return;if(port&&!(await disconnect()))throw Error('USB-Ende nicht bestätigt.');
 if(embedded){const host=parentLogger();if(!host)throw Error('Kalibrator-Verbindung nicht verfügbar. Seite im Kalibrator neu öffnen.');port=await host.acquire();}
 else{if(!navigator.serial)throw Error('Chrome oder Edge mit Web Serial erforderlich');port=await navigator.serial.requestPort();await port.open({baudRate:115200});}
 reader=port.readable.getReader();writer=port.writable.getWriter();dec=new TextDecoder();buffer='';pending=null;broken=false;
}
function failure(mode,raw,error){return {mode,ok:false,complete:false,frames:[],power:[],raw,error:String(error.message||error)}}
async function runModes(modes,readTest=false){if(busy||releaseBlocked)return;if(embedded){const host=parentLogger(),reason=host?host.eligibility():'Kalibrator-Verbindung nicht verfügbar.';if(reason){status(reason);return}}if(!window.confirm((embedded?'Abgleichdaten gesichert? Der bestehende USB-Port wird exklusiv übernommen; Live-Abfragen pausieren. ':'Abgleichdaten gesichert und Programmer im Kalibrator getrennt? ')+(modes.length===1?'Die Aufnahme führt eine PLC-Startsequenz mit Sensor-Neustart aus; intern sind weitere Neustarts möglich.':'Die Validierung führt vier Startsequenzen aus; jede kann mehrere Sensor-Neustarts enthalten.')))return;busy=true;activeModes=readTest?[0,2]:modes.slice();controls();status(embedded?'Vorhandene USB-Verbindung und Firmware werden geprüft …':'USB-Verbindung und Firmware werden geprüft …');try{await connect();const version=await exchange('.VERSION',10000),caps=await exchange('BRIDGE_INFO',10000);if(!/\bv0\.(?:41\.3|42\.0|42\.1)\b/.test(version)||!caps.includes('PLC_HANDSHAKE_TRACE_V3'))throw Error('Bitte kompatible V0.41.3, V0.42.0 oder V0.42.1 Testfirmware installieren.');if(readTest&&(!/\bv0\.42\.1\b/.test(version)||!caps.includes('PLC_READ_TRACE_V1')))throw Error('Einzel-Lesetest benötigt V0.42.1.');const info=await exchange('PLC LAB HS INFO',10000);if(!info.includes('HS V3')||!info.includes('USB_ONLY'))throw Error('Handshake-Protokoll fehlt');if(!embedded){const io=await exchange('PLC IO GPIO4',10000);if(!io.includes('# PLC IO GPIO4'))throw Error('GPIO4-Modus nicht verfügbar');}report={schema:'ELMOS-HANDSHAKE-TRACE-v2',createdAt:new Date().toISOString(),nvmWrites:0,firmware:version.trim(),capabilities:caps.trim(),runs:[]};$('progress').max=readTest?2:modes.length;$('progress').value=0;render();
for(const m of modes){status(P.names[m]+' · normaler PLC START läuft');let raw='',r;try{raw=await exchange('PLC LAB HS RUN '+m);r=P.parse(raw,m)}catch(e){r=failure(m,raw,e)}report.runs.push(r);selected=report.runs.length-1;frame=modes.length===1?preferredFrame(r):null;hover=null;zoom=1;pan=0;marks=[];$('pan').value=0;$('progress').value=report.runs.length;render();if(broken||raw.includes('HS_REBOOT_REQUIRED')||!r.f||r.f.RESTORED!=='1'||r.f.CLEANUP!=='ESP_OK'){const released=await disconnect();if(released)status('Test aus Sicherheitsgründen gestoppt. Bericht exportieren und ESP32 neu starten.');return}}
if(readTest){
 const base=report.runs[0];if(!base?.ok||!base.complete){await disconnect();status('Referenzstart fehlgeschlagen. Einzel-Lesetest nicht ausgeführt; Bericht exportieren.');return;}
 const address=/ADDR=(6C|7C)\b/.exec(base.result)?.[1];if(!address)throw Error('Sensoradresse nicht bestätigt.');
 const slave=parseInt(address,16)|1;const crc=(state,byte,bits)=>{for(let k=0;k<bits;k++){const fb=((state>>3)^(byte>>(7-k)))&1;state=((state<<1)^(fb?3:0))&15}return state};
 const header=crc(crc(crc(15,slave,8),0x2A,8),0,4);
 const req=[2,slave,0x2A,header].map(v=>v.toString(16).padStart(2,'0').toUpperCase()).join('');
 let raw='',result;try{raw=await exchange('PLC LAB TRACE READ '+req+'.',10000);result=P.parse(raw,2)}catch(e){result=failure(2,raw,e)}
 report.runs.push(result);report.test='ISOLATED_READ';selected=1;frame=preferredFrame(result);$('progress').value=2;render();
 const good=result.ok&&result.complete&&result.f?.KIND==='READ'&&result.frames.length===1&&result.frames[0].bytes===req&&result.edges.length>0;
 if(!(await disconnect()))return;status(good?'Einzel-Lesetest erfolgreich · Bericht exportieren. Vor Abgleich Sensor neu initialisieren.':'Einzel-Lesetest fehlgeschlagen oder unvollständig · Bericht exportieren, Programmer neu verbinden.');return;
}
if(!(await disconnect()))return;status((modes.length===1?'Aufzeichnung':'Validierung')+' abgeschlossen · '+(modes.length===1?normalSummary(report.runs[0]):P.summary(report.runs))+(embedded?' USB bleibt verbunden. Vor dem Abgleich Sensor am selben Anschluss neu initialisieren.':' Bericht exportieren. Vor Abgleich normale Verbindung neu initialisieren.'))}catch(e){status(e.message);await disconnect()}finally{busy=false;controls()}}
$('readTest').onclick=()=>runModes([0],true);$('run').onclick=()=>runModes([0,2,0,2]);$('record').onclick=()=>runModes([2]);
$('disconnect').onclick=async()=>{await disconnect();status('USB getrennt; Bericht bleibt erhalten.')};
function download(name,content,type){const u=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
$('export').onclick=()=>download('ELMOS_GPIO4_DIAGNOSE_'+Date.now()+'.json',JSON.stringify({...report,viewerVersion:VIEWER_VERSION,validation:report.runs.map(S.assess),summary:S.summarize(report.runs.map(S.assess))},null,2),'application/json');
function importReport(v){
 if(busy||releaseBlocked)throw Error('Aufzeichnung läuft oder USB-Ende nicht bestätigt.');
 if(v.schema!=='ELMOS-HANDSHAKE-TRACE-v2'||!Array.isArray(v.runs)||v.runs.length>4||v.runs.some(r=>![0,2].includes(r.mode)))throw Error('Unbekanntes Berichtformat');
 const runs=v.runs.map((r,i)=>r.error&&!r.raw?failure(r.mode??i,'',r.error):P.parse(r.raw,r.mode??i));
 report={...v,runs};activeModes=runs.map(r=>r.mode);selected=0;frame=runs.length===1?preferredFrame(runs[0]):null;hover=null;zoom=1;pan=0;marks=[];$('pan').value=0;render();status(v.kind==='READ_RETRY'?'GPIO4-Lesewiederholung geladen · ursprünglicher Fehler ist im Fehlerlogger dokumentiert. Kein Sensor-Neustart.':'Aufzeichnung geladen.');
}
window.ELMOS_LOGGER_IMPORT=importReport;
$('importBtn').onclick=()=>$('importFile').click();$('importFile').onchange=async()=>{try{const file=$('importFile').files[0];if(!file||file.size>30e6)throw Error('Datei fehlt oder zu gross');importReport(JSON.parse(await file.text()))}catch(e){status('Import: '+e.message)}finally{$('importFile').value='';controls()}};
$('png').onclick=()=>{const a=document.createElement('a');a.href=$('scope').toDataURL('image/png');a.download='ELMOS_HANDSHAKE_'+Date.now()+'.png';a.click()};
function option(v,l){return new Option(l,v)}
function fmt(n,d=2){return Number.isFinite(n)?n.toFixed(d):'–'}
function selectAttempt(i){selected=i;frame=preferredFrame(report.runs[i]);hover=null;zoom=1;pan=0;marks=[];$('pan').value=0;render()}
function selectFrame(i){const r=report.runs[selected];frame=Number.isInteger(i)&&r?.frames[i]?i:null;hover=null;zoom=1;pan=0;marks=[];$('pan').value=0;render()}
function render(){const r=report.runs[selected];$('matrix').replaceChildren(...((activeModes.length?activeModes:[2]).map((mode,idx)=>{const x=report.runs[idx],i=x?.mode??mode,name=(idx+1)+' · '+P.names[i],d=document.createElement('div');d.className='mode-card'+(idx>=0&&idx===selected?' current':'');d.tabIndex=0;const t=document.createElement('strong');t.textContent=name;const s=document.createElement('p');s.className='result';s.textContent=x?(x.ok?(x.f?.KIND==='READ'?'✓ Lesewiederholung OK':'✓ Handshake OK'):'✕ '+(x.error||x.result||'Kommunikation fehlgeschlagen')):'Noch nicht geprüft';const p=document.createElement('p');p.textContent=x?(fmt(x.duration/1000,1)+' ms · '+(i===0?'Referenz ohne Trace':x.complete?'Trace vollständig gemeldet':'Trace unvollständig')):'';d.append(t,s,p);d.onclick=()=>{if(x)selectAttempt(idx)};d.onkeydown=e=>{if(x&&(e.key==='Enter'||e.key===' ')){e.preventDefault();selectAttempt(idx)}};return d})));
$('verdict').textContent=P.summary(report.runs);if(report.runs.length){const checks=report.runs.map(S.assess);const s=S.summarize(checks);$('verdict').textContent+=' · '+checks.filter(x=>x.ok).length+'/'+checks.length+' vollständig geprüfte Läufe · '+(s.pairedMaxAbsoluteDeltaUs===null?'kein vergleichbares Timing-Paar':'max. Timing-Abweichung '+s.pairedMaxAbsoluteDeltaUs+' µs')+' · Flankenverlust nicht unabhängig messbar.';}$('attempt').replaceChildren(...report.runs.map((x,i)=>option(i,(i+1)+' · '+P.names[x.mode])));$('attempt').value=selected;const attemptLabel=$('attempt').closest('label');if(attemptLabel)attemptLabel.hidden=report.runs.length<2;if($('singleSummary')){const f=r?.f||{},overflowKeys=['FRAME_OVERFLOW','EDGE_OVERFLOW','POWER_OVERFLOW'];const overflow=overflowKeys.some(k=>f[k]==='1')?'Erkannt':overflowKeys.every(k=>f[k]==='0')?'Kein Überlauf gemeldet':'Nicht bestätigt';const rows=[[r?.f?.KIND==='READ'?'Lesewiederholung':'Handshake',r?(r.ok?'Erfolgreich':'Fehlgeschlagen'):'Noch keine Aufnahme'],['Telegramme',r?String(r.frames?.length||0)+(r.f?.TOTAL_FRAMES?' / '+r.f.TOTAL_FRAMES:''):'–'],['Flanken',r?String(r.edges?.length||0):'–'],['Dauer',r?fmt(r.duration/1000,1)+' ms':'–'],['Aufzeichnung',r?(r.mode===0?'Referenz ohne Trace':r.complete?'Vollständig gemeldet':'Unvollständig'):'–'],['Buffer-Überlauf',r?overflow:'–']];$('singleSummary').replaceChildren(...rows.map(([label,value])=>{const d=document.createElement('div');d.className='stat';const l=document.createElement('span');l.textContent=label;const v=document.createElement('strong');v.textContent=value;d.append(l,v);return d}));}if($('validationDetails')&&activeModes.length>1)$('validationDetails').open=true;
$('frame').replaceChildren(option('',r?.f?.KIND==='READ'?'Gesamte Lesewiederholung':'Gesamter Handshake'),...(r?.frames||[]).map((f,i)=>option(i,(i+1)+' · '+spacedHex(f.bytes)+' · '+f.rx+' RX-Flanken'+(protocolEnabled?' · '+explainFrame(r,f).title:''))));$('frame').value=frame===null?'':String(frame);
$('fit').disabled=!r;$('plus').disabled=!r;$('minus').disabled=!r;$('pan').disabled=!r;$('frame').disabled=!r?.frames.length;$('previous').disabled=!r?.frames.length||frame===0;$('next').disabled=!r?.frames.length||frame===r.frames.length-1;
const table=document.createElement('table'),h=table.createTHead().insertRow();for(const s of ['#','Zeit [ms]','TX Bytes (Firmware)',...(protocolEnabled?['Bedeutung','Antwortstatus']:[]),'RX Bytes (Flanken)','Registerwert','Rate','RX-Flanken','GPIO4-Erfassung']){const th=document.createElement('th');th.textContent=s;h.append(th)}
const b=table.createTBody();for(const f of r?.frames||[]){const tr=b.insertRow();tr.tabIndex=0;tr.classList.toggle('selected-frame',f.id===frame);const reply=decodeReply(r,f);for(const v of [f.id+1,fmt(f.tx/1000,3),spacedHex(f.bytes),...(protocolEnabled?[explainFrame(r,f).title,explainFrame(r,f).outcome||'Nicht auswertbar']:[]),reply.text,reply.kind==='ok'?'0x'+reply.hex.slice(1,3).join('')+' · '+reply.word:'–',f.baud,f.rx,r.f?.TRACE==='GPIO_POLL'?(r.mode&2?(P.tracks(r,f).find(t=>t.label.startsWith('GPIO4'))?.edges.length||0)+' Flanken':'–'):(r.mode&2)?f.capture<0?'Lücke':r.caps[f.capture]?.overlap?'Überlappung':r.caps[f.capture]?.done?'Erfasst':'Unvollständig':'–'])tr.insertCell().textContent=v;tr.onclick=()=>selectFrame(f.id);tr.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectFrame(f.id)}}}$('frames').replaceChildren(table);
$('raw').textContent=r?.raw||'';const di=[];if(r){di.push(...S.assess(r).issues);di.push(r.result||r.error||'Kein Ergebnis');if(r.f){di.push('UID: '+r.uid+' · Rate: '+r.f.BAUD+' · Zeit: '+fmt(r.duration/1000,1)+' ms');di.push('Frames: '+r.f.FRAMES+' / '+r.f.TOTAL_FRAMES+' · RMT-Lücken: '+r.f.MISSED+' · RMT-Armfehler: '+r.f.ARM_ERRORS+' · GPIO-Konfigurationsfehler: '+r.f.CONFIG_ERRORS);if(r.f.FRAME_OVERFLOW==='1'||r.f.EDGE_OVERFLOW==='1'||r.f.POWER_OVERFLOW==='1')di.push('Puffergrenze erreicht. Der Trace ist unvollständig.');if(r.captureIssues)di.push(r.captureIssues+' Telegramme mit unvollständiger Flankenerfassung.');if(r.f.HEAP_FREE)di.push('Heap vor Test: '+r.f.HEAP_FREE+' Bytes · grösster Block: '+r.f.HEAP_LARGEST+' Bytes');if(r.f.RESTORED!=='1')di.push('GPIO-Konfiguration nicht bestätigt; ESP32 neu starten.');}if(r.pins?.length)di.push(...r.pins)}$('diagnosis').replaceChildren(...di.map(s=>{const p=document.createElement('p');p.textContent=s;return p}));renderDecoded(r);renderProtocol(r,frame===null?null:r?.frames[frame]);draw();controls()}
function renderDecoded(r){const f=frame===null?null:r?.frames[frame];const box=$('decodedTelegram');if(!box)return;box.replaceChildren();if(!r){box.textContent='Noch keine Aufnahme.';return}if(!f){const counts={ok:0,write:0,none:0,other:0};for(const q of r.frames||[]){const k=decodeReply(r,q).kind;counts[k in counts?k:'other']++}for(const [label,value] of [['CRC-geprüfte Antworten',counts.ok],['Schreibtelegramme ohne erwartete Antwort',counts.write],['Lesen ohne RX-Flanken',counts.none],['Sonstige / nicht dekodierbar',counts.other]]){const d=dom('div','stat');d.append(dom('span','',label),dom('strong','',String(value)));box.append(d)}return}const reply=decodeReply(r,f),req=f.bytes.match(/../g)||[];for(const [label,value] of [['TX · Programmer',spacedHex(f.bytes)],['RX · Sensor',reply.text],['Registeradresse',req.length>=4?'0x'+req[2]:'–'],['Registerwert',reply.kind==='ok'?'0x'+reply.hex.slice(1,3).join('')+' · '+reply.word:req.length===7?'0x'+req.slice(4,6).join('')+' (TX)':'–'],['RX-Prüfsumme',reply.kind==='ok'?'CRC gültig':reply.kind==='crc'?'CRC ungültig':reply.kind==='write'?'Keine Antwort erwartet':'Nicht bestätigt']]){const d=document.createElement('div');d.className='stat';const l=document.createElement('span');l.textContent=label;const v=document.createElement('strong');v.textContent=value;d.append(l,v);box.append(d)}}
function draw(){const c=$('scope'),ctx=c.getContext('2d'),w=c.width,h=c.height,r=report.runs[selected];ctx.fillStyle='#111b2a';ctx.fillRect(0,0,w,h);ctx.font='14px system-ui';ctx.fillStyle='#c6d4e5';layout=null;if(!r){if($('scopeReadout'))$('scopeReadout').textContent='';ctx.fillText('Noch keine Aufnahme.',30,55);$('detail').textContent='Noch keine Aufnahme.';$('cursor').textContent='';return}const f=frame===null?null:r.frames[frame];let tracks=f?P.tracks(r,f):[],cmp=tracks.length===2?P.compare(tracks[0],tracks[1]):null;
 if(r.f?.TRACE==='GPIO_POLL'){cmp=null;tracks=tracks.map(t=>({...t,shift:0}))}else if(cmp){tracks[1]={...tracks[1],shift:cmp.offset,relative:false}}else tracks=tracks.map(t=>({...t,shift:0}));
 const start=f?Math.min(0,...tracks.map(t=>t.shift||0)):0,end=f?Math.max(1,f.end-f.begin,...tracks.map(t=>t.end+(t.shift||0))):Math.max(1,r.duration||0),span=(end-start)/zoom,lo=start+pan*Math.max(0,end-start-span),hi=lo+span,left=175,right=w-28,x=t=>left+(t-lo)/span*(right-left);
 layout={lo,hi,left,right,w,start,end,tracks,f};ctx.textAlign='center';const unit=span>10000?1000:1;for(let i=0;i<=10;i++){const t=lo+span*i/10,q=x(t);ctx.strokeStyle='#334155';ctx.beginPath();ctx.moveTo(q,25);ctx.lineTo(q,h-40);ctx.stroke();ctx.fillStyle='#aabbd0';ctx.fillText(fmt(t/unit,span<100?2:1),q,h-15)}ctx.fillText(unit===1000?'Zeit [ms]':'Zeit [µs]',75,h-15);ctx.save();ctx.beginPath();ctx.rect(left,10,right-left,h-47);ctx.clip();ctx.textAlign='left';
 if(!f){ctx.fillStyle='#c6d4e5';ctx.fillText('Power',12,65);ctx.fillText('TX / RX',12,135);for(const p of r.power){ctx.strokeStyle=p.on?'#67bf91':'#f6bd60';ctx.beginPath();ctx.moveTo(x(p.t),36);ctx.lineTo(x(p.t),82);ctx.stroke();}let last=-1e6;for(const q of r.frames){const tx=x(q.tx),release=x(q.release),end=x(q.end);ctx.fillStyle='#67b7f6';ctx.fillRect(tx,105,Math.max(1,release-tx),36);ctx.fillStyle=q.rx?'#67bf91':'#d68a4d';ctx.fillRect(release,145,Math.max(1,end-release),27);if(tx>last+50&&tx>=left&&tx<right-30){ctx.fillStyle='#d5e0ed';ctx.fillText('#'+(q.id+1),tx,99);last=tx}}$('detail').textContent=!r.frames.length&&r.error?'Keine Aufzeichnung: '+r.error:r.mode===0?'Referenz ohne Aufzeichnung · Handshake-Ergebnis und Dauer':'Übersicht: '+r.frames.length+' gespeicherte Telegramme · Blau: TX, Grün: RX-Flanken erkannt, Orange: keine RX-Flanken gemeldet.';}
 else{
 const tx=f.tx-f.begin,rx=f.release-f.begin,finish=f.end-f.begin,absolute=tracks.some(t=>!t.relative);
 if(absolute){
  const bands=[[0,tx,'Vorlauf','#64748b'],[tx,rx,'TX · Programmer','#2563eb'],[rx,finish,'RX-Fenster · Bus frei','#b45309']];if(protocolEnabled){const title=explainFrame(r,f).title;const l=Math.max(lo,tx),rr=Math.min(hi,rx);if(rr>l&&x(rr)-x(l)>ctx.measureText(title).width+12){ctx.fillStyle='#dbeafe';ctx.fillText(title,x(l)+6,78)}}
  for(const [a,b,label,color] of bands){const l=Math.max(lo,a),rr=Math.min(hi,b);if(rr<=l)continue;ctx.fillStyle=color;ctx.globalAlpha=.20;ctx.fillRect(x(l),35,x(rr)-x(l),h-86);ctx.globalAlpha=1;ctx.fillStyle='#e2e8f0';if(x(rr)-x(l)>ctx.measureText(label).width+12)ctx.fillText(label,x(l)+6,52)}
 }
 for(const [i,t] of tracks.entries()){const shift=t.shift||0,high=tracks.length===1?112:85+i*100,low=high+(tracks.length===1?92:43),y=l=>l?high:low;ctx.strokeStyle=i?'#f6bd60':'#67d4ff';ctx.lineWidth=2;let l=t.initial;ctx.beginPath();ctx.moveTo(x(shift),y(l));for(const e of t.edges){ctx.lineTo(x(e.t+shift),y(l));ctx.lineTo(x(e.t+shift),y(e.l));l=e.l}ctx.lineTo(x(t.end+shift),y(l));ctx.stroke();}
 if(absolute&&protocolEnabled){const bs=f.bytes.match(/../g)||[],duration=16e6/f.baud;ctx.fillStyle='#a9d8ff';ctx.strokeStyle='#67b7f6';if(Number.isFinite(duration)&&duration>0)for(let i=0;i<bs.length;i++){const a=tx+i*duration,b=Math.min(rx,a+duration),l=Math.max(lo,a),rr=Math.min(hi,b);if(rr<=l)continue;ctx.strokeRect(x(l),240,x(rr)-x(l),30);if(x(rr)-x(l)>22)ctx.fillText(bs[i],x(l)+4,260)}}
 if(absolute){const decoded=decodeReply(r,f);if(protocolEnabled&&decoded.kind==='ok'){ctx.fillStyle='#f6bd60';for(let i=0;i<4;i++){const a=decoded.times[i*8]-decoded.dt/2,b=decoded.times[i*8+7]+decoded.dt/2,l=Math.max(lo,a),rr=Math.min(hi,b);if(rr<=l)continue;ctx.strokeStyle='#f6bd60';ctx.strokeRect(x(l),240,x(rr)-x(l),30);if(x(rr)-x(l)>22)ctx.fillText(decoded.hex[i],x(l)+4,260)}}}
 if(absolute){for(const [time,label] of [[tx,'TX'],[rx,'RX'],[finish,'Ende']]){const q=x(time);ctx.setLineDash([4,5]);ctx.strokeStyle='#94a3b8';ctx.beginPath();ctx.moveTo(q,30);ctx.lineTo(q,h-50);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#d4dfeb';if(q>=left&&q<=right)ctx.fillText(label,Math.min(q+5,right-ctx.measureText(label).width-2),20)}}
 if(hover!==null&&hover>=lo&&hover<=hi){ctx.strokeStyle='#e2e8f0';ctx.setLineDash([2,4]);ctx.beginPath();ctx.moveTo(x(hover),55);ctx.lineTo(x(hover),h-42);ctx.stroke();ctx.setLineDash([])}
 $('detail').textContent='Telegramm '+(f.id+1)+' · TX '+spacedHex(f.bytes)+' · '+f.rx+' RX-Flanken · '+(cmp?cmp.match+' Flanken zugeordnet, max. '+fmt(cmp.max,3)+' µs, nicht zugeordnet GPIO3/GPIO4 '+cmp.missing+'/'+cmp.extra+' (vorläufiger Abgleich)':r.f?.TRACE==='GPIO_POLL'?'Digitale Flanken · gemeinsame Zeitbasis je Telegramm.':'Kein gesicherter Dual-Abgleich; RMT-Zeit relativ zur Aufnahme.');}
 for(const [i,m] of marks.entries()){ctx.strokeStyle='#fff';ctx.beginPath();ctx.moveTo(x(m),25);ctx.lineTo(x(m),h-40);ctx.stroke();ctx.fillStyle='#fff';ctx.fillText(i?'B':'A',x(m)+4,h-48)}ctx.restore();ctx.textAlign='left';ctx.fillStyle='#c6d4e5';
 if(!f){ctx.fillText('Power',12,65);ctx.fillText('TX / RX',12,135)}else for(const [i,t] of tracks.entries()){ctx.fillText(t.label,12,75+i*100);ctx.fillText(t.relative?'relative Zeit':t.suspect?'unvollständig':'Frame-Zeit',12,94+i*100);ctx.fillText('1',left-22,tracks.length===1?117:90+i*100);ctx.fillText('0',left-22,tracks.length===1?209:133+i*100)}
 if($('scopeReadout')){const parts=f?['TX '+fmt(f.release-f.tx,1)+' µs','RX-Fenster '+fmt(f.end-f.release,1)+' µs','Bitzeit nominal '+fmt(2e6/f.baud,3)+' µs']:['Gesamter Handshake · Zeit seit Start · Klick auf Telegramm für Flanken'];if(f&&hover!==null){const t=tracks.find(t=>t.label.startsWith('GPIO4'))||tracks[0],local=hover-(t?.shift||0),edges=t?.edges||[],next=edges.findIndex(e=>e.t>local);parts.push('Cursor '+fmt(hover,3)+' µs');if(next>0){const a=edges[next-1],b=edges[next];parts.push((a.l?'HIGH':'LOW')+' '+fmt(b.t-a.t,3)+' µs (zwischen Flanken)')}}$('scopeReadout').textContent=parts.join(' · ')}
 $('cursor').textContent=marks.length===2?'Δt = '+fmt(Math.abs(marks[1]-marks[0]),3)+' µs':marks.length?'Zweiten Cursor setzen.':'Zwei Punkte anklicken für Δt.'}
function setZoom(z,ratio=.5){if(!layout)return;const {lo,hi,start,end}=layout,anchor=lo+(hi-lo)*ratio;zoom=Math.max(1,Math.min(4096,z));const span=(end-start)/zoom,room=end-start-span;pan=room>0?Math.max(0,Math.min(1,(anchor-span*ratio-start)/room)):0;$('pan').value=Math.round(pan*1000);draw()}
function point(e){if(!layout)return null;const b=$('scope').getBoundingClientRect(),x=(e.clientX-b.left)/b.width*layout.w,ratio=(x-layout.left)/(layout.right-layout.left);return {ratio,t:layout.lo+ratio*(layout.hi-layout.lo)}}
function snapped(t){if(!layout?.f)return t;const edges=layout.tracks.flatMap(k=>k.edges.map(e=>e.t+(k.shift||0)));let closest=t,distance=(layout.hi-layout.lo)*8/(layout.right-layout.left);for(const e of edges){const d=Math.abs(e-t);if(d<distance){distance=d;closest=e}}return closest}
$('attempt').onchange=()=>selectAttempt(+$('attempt').value);$('frame').onchange=()=>selectFrame($('frame').value===''?null:+$('frame').value);$('previous').onclick=()=>selectFrame(frame===null?report.runs[selected].frames.length-1:frame-1);$('next').onclick=()=>selectFrame(frame===null?0:frame+1);$('fit').onclick=()=>selectFrame(null);$('plus').onclick=()=>setZoom(zoom*2);$('minus').onclick=()=>setZoom(zoom/2);$('pan').oninput=()=>{pan=+$('pan').value/1000;hover=null;draw()};
const scope=$('scope');scope.addEventListener('wheel',e=>{const p=point(e);if(!p||p.ratio<0||p.ratio>1)return;e.preventDefault();hover=null;if(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY)){pan=Math.max(0,Math.min(1,pan+(e.deltaX||e.deltaY)/500));$('pan').value=Math.round(pan*1000);draw()}else setZoom(zoom*(e.deltaY<0?1.5:1/1.5),p.ratio)},{passive:false});
scope.onpointerdown=e=>{suppressClick=false;if(e.button!==0||!layout)return;drag={id:e.pointerId,x:e.clientX,pan,lo:layout.lo,hi:layout.hi,start:layout.start,end:layout.end,width:scope.getBoundingClientRect().width*(layout.right-layout.left)/layout.w,moved:false};scope.setPointerCapture?.(e.pointerId)};
scope.onpointermove=e=>{if(drag&&drag.id===e.pointerId){const dx=e.clientX-drag.x;if(Math.abs(dx)>4)drag.moved=true;if(drag.moved){if(zoom<=1){scope.style.cursor='grab';return}scope.style.cursor='grabbing';const room=drag.end-drag.start-(drag.hi-drag.lo);pan=room>0?Math.max(0,Math.min(1,drag.pan-dx/drag.width*(drag.hi-drag.lo)/room)):0;$('pan').value=Math.round(pan*1000);hover=null;draw();return}}const p=point(e);hover=p&&p.ratio>=0&&p.ratio<=1&&layout?.f?snapped(p.t):null;draw()};
function endDrag(e){if(drag?.id===e.pointerId){suppressClick=drag.moved;drag=null;scope.style.cursor='crosshair'}}scope.onpointerup=endDrag;scope.onpointercancel=endDrag;scope.onpointerleave=()=>{hover=null;draw()};
function shiftView(dir){if(!layout)return;if(zoom<=1)setZoom(2);const room=layout.end-layout.start-(layout.hi-layout.lo);if(room>0){pan=Math.max(0,Math.min(1,pan+dir*(layout.hi-layout.lo)*.65/room));$('pan').value=Math.round(pan*1000);hover=null;draw()}}
if($('slideLeft'))$('slideLeft').onclick=()=>shiftView(-1);if($('slideRight'))$('slideRight').onclick=()=>shiftView(1);
scope.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();shiftView(e.key==='ArrowLeft'?-1:1)}};
scope.onclick=e=>{if(suppressClick){suppressClick=false;return}const p=point(e);if(!p||p.ratio<0||p.ratio>1)return;if(frame===null){const r=report.runs[selected],hit=r?.frames.find(f=>p.t>=f.begin&&p.t<=f.end);if(hit){selectFrame(hit.id);return}}if(marks.length===2)marks=[];marks.push(snapped(p.t));draw()};
if($('protocolToggle')){try{protocolEnabled=localStorage.getItem('elmos.logger.protocol')!=='off'}catch{}$('protocolToggle').checked=protocolEnabled;$('protocolToggle').onchange=()=>{protocolEnabled=$('protocolToggle').checked;try{localStorage.setItem('elmos.logger.protocol',protocolEnabled?'on':'off')}catch{}render()}}
if($('viewerVersion'))$('viewerVersion').textContent='Viewer v'+VIEWER_VERSION;
if(embedded){document.body.classList.add('logger-embedded');const hint=$('embeddedHint');if(hint)hint.hidden=false;const reason=parentLogger()?.eligibility()||(!parentLogger()?'Kalibrator-Verbindung nicht verfügbar.':'');status(reason||'Bereit · vorhandene USB-Verbindung wird beim Start übernommen.');}
render();
})();