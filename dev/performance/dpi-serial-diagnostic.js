/* DPI 520 K163 communication-only diagnostic; no pressure/control commands. */
(function(){
'use strict';
const checksum=s=>s+'|'+String([...s].reduce((n,c)=>n+c.charCodeAt(0),0)%100).padStart(2,'0');
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join(' ');
const ascii=b=>Array.from(b,x=>String.fromCharCode(x)).join('');
function classify(raw,commands=[]){
 const addresses=[...raw.matchAll(/\{(ADD(\d{1,2}))(?:\|(\d{2}))?\}/gi)].filter(m=>!m[3]||checksum(m[1])===m[1]+'|'+m[3]).map(m=>Number(m[2]));
 const identity=raw.match(/DPI\s*520\s+[A-Z]\d\s+[^{}\r\n|:]+:\s*[^{}\r\n|]+/i)?.[0]?.trim()||null;
 const echoes=commands.filter(c=>c.trim()&&raw.includes(c.trim()));
 const checksums=[...raw.matchAll(/(?:^|[\r\n{])([^{}\r\n|]+)\|(\d{2})(?=[}\r\n]|$)/g)].map(m=>({payload:m[1],received:m[2],valid:checksum(m[1]).endsWith('|'+m[2])}));
 return {identity,addresses:[...new Set(addresses)],echoes,checksums,kind:identity?'identity':addresses.length?'addresses':!raw?'silent':echoes.length?'echo-or-mixed':'other-rx'};
}
function profiles(full){
 const out=[];const add=(baudRate,dataBits,parity,stopBits,flowControl)=>out.push({baudRate,dataBits,parity,stopBits,flowControl});
 for(const flow of ['none','hardware'])add(9600,8,'odd',1,flow);
 const rates=full?[9600,4800,19200,2400,1200,600,300,150,110]:[9600,4800,19200,2400,1200];
 for(const rate of rates)for(const flow of ['none','hardware']){
  add(rate,8,'none',1,flow);
  if(full||rate===9600){for(const p of ['even','odd'])for(const bits of [7,8])add(rate,bits,p,1,flow);if(full){add(rate,7,'none',1,flow);add(rate,8,'none',2,flow);for(const p of ['even','odd'])add(rate,7,p,2,flow)}}
 }
 return out.filter((p,i)=>out.findIndex(q=>JSON.stringify(q)===JSON.stringify(p))===i);
}
if(typeof module!=='undefined'&&module.exports){module.exports={checksum,classify,profiles};return}
if(!window.ELMOS_BETA?.device('dpi'))return;
const $=id=>document.getElementById('dpiDiag'+id);
let running=false,stop=false,report=null,active=null;
window.ELMOS_DPI_DIAGNOSTIC=Object.freeze({isBusy:()=>running,snapshot:()=>report});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function deadline(p,ms,msg){let timer;return Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error(msg)),ms))]).finally(()=>clearTimeout(timer))}
function event(type,data){report.events.push({at:new Date().toISOString(),tMs:Math.round(performance.now()-report.clock),type,data});}
function status(s){$('Status').textContent=s}
function ui(){if(!$('Start'))return;const home=document.getElementById('mdpiHomeBack'),connect=document.getElementById('mdpiConnect');if(home&&running)home.disabled=true;if(connect&&running)connect.disabled=true;if(!running)window.ELMOS_MANUAL_PRESSURE?.refreshUI?.();$('Start').disabled=running;$('Stop').disabled=!running;$('Full').disabled=running;$('Focused').disabled=running;$('Safe').disabled=running;$('Export').disabled=!report}
function assert(){if(stop)throw Error('Abbruch angefordert')}
async function open(port,options){
 const s={port,options,reader:null,writer:null,loop:null,rx:[],dead:false,broken:false,opened:false};active=s;
 try{
 await port.open(options);s.opened=true;event('port-open',options);s.reader=port.readable.getReader();s.writer=port.writable.getWriter();
 s.loop=(async()=>{try{while(!s.dead){const {value,done}=await s.reader.read();if(done)break;if(value){const bytes=Array.from(value);s.rx.push(...bytes);event('rx',{hex:hex(bytes),ascii:ascii(bytes)});if(s.rx.length>262144)throw Error('RX-Limit erreicht')}}}catch(e){if(!s.dead){s.broken=true;event('read-error',{name:e.name,message:e.message,profile:s.options})}}})();
 try{event('signals',await port.getSignals())}catch(e){event('signals-error',e.message)}
 return s;
 }catch(e){await close(s);throw e}
}
async function close(s){
 if(!s)return;s.dead=true;
 // A rejected cancel on an already errored stream must not skip releasing its lock.
 const errors=[];
 const step=async(label,fn)=>{try{await fn()}catch(e){errors.push({step:label,name:e.name,message:e.message});event('cleanup-warning',errors[errors.length-1])}};
 if(s.reader){
  await step('reader-cancel',()=>deadline(s.reader.cancel(),2000,'Reader-Cancel-Timeout'));
  await step('reader-loop',()=>deadline(s.loop,2000,'Reader-Timeout'));
  await step('reader-release',()=>s.reader.releaseLock());
  s.reader=null;
 }
 if(s.writer){
  if(s.writeFailed)await step('writer-abort',()=>deadline(s.writer.abort(),2000,'Writer-Abort-Timeout'));
  await step('writer-release',()=>s.writer.releaseLock());
  s.writer=null;
 }
 if(s.opened){
  try{await deadline(s.port.close(),2500,'Port-Close-Timeout')}
  catch(e){event('close-error',e.message);throw Error('COM-Port konnte nicht sicher geschlossen werden: '+e.message)}
  s.opened=false;
 }
 event('port-close',{profile:s.options,cleanupWarnings:errors});active=null;
}
async function send(s,text){
 assert();const bytes=new TextEncoder().encode(text);event('tx',{hex:hex(bytes),ascii:text});
 try{await deadline(s.writer.write(bytes),Math.max(1600,Math.ceil(bytes.length*10000/s.options.baudRate)+800),'Sende-Timeout (Handshake?)')}catch(e){s.broken=true;s.writeFailed=true;throw e}
}
async function probe(s,label,commands,wait=650){
 assert();if(s.broken)throw Error('Transportfehler');const start=s.rx.length,t0=performance.now();
 for(let i=0;i<commands.length;i++){await send(s,commands[i]);if(i<commands.length-1)await delay(150)}
 const end=performance.now()+Math.max(wait,Math.ceil(50*10000/s.options.baudRate)+250);
 while(performance.now()<end){assert();if(s.broken)throw Error('Lesefehler');await delay(50)}
 const bytes=s.rx.slice(start),raw=ascii(bytes),result={profile:s.options,label,commands,durationMs:Math.round(performance.now()-t0),hex:hex(bytes),raw,...classify(raw,commands)};
 report.tests.push(result);event('probe-result',{label,kind:result.kind,bytes:bytes.length,addresses:result.addresses,identity:result.identity});
 $('Last').textContent=label+' · '+result.kind+' · '+bytes.length+' RX-Bytes';return result;
}
async function run(){
 if(running)return;if(!$('Safe').checked){status('Druckversorgung physisch trennen, Anlage drucklos machen und bestätigen.');return}
 if(!navigator.serial||!window.isSecureContext){status('Chrome/Edge mit Web Serial erforderlich.');return}
 if(window.ELMOS_MANUAL_PRESSURE?.isBusy()||window.ELMOS_BETA.otherBusy('diagnostic')){status('Manuellen COM-Port und andere Vorgänge zuerst trennen/beenden.');return}
 running=true;stop=false;report={schema:'elmos-dpi520-serial-diagnostic',version:3,appVersion:document.body.dataset.appVersion,startedAt:new Date().toISOString(),clock:performance.now(),full:$('Full').checked,focused:$('Focused').checked,tests:[],events:[],findings:[]};ui();
 let port;try{
 port=await navigator.serial.requestPort();window.ELMOS_AUTO_CAL.reservePressurePort(port);event('adapter',port.getInfo());const list=report.focused?profiles(false).slice(0,2):profiles(report.full);
 $('Progress').max=list.length;
 for(let i=0;i<list.length;i++){
 assert();const p=list[i];$('Progress').value=i;status('Profil '+(i+1)+'/'+list.length+' · '+p.baudRate+' Baud · '+p.dataBits+p.parity[0].toUpperCase()+p.stopBits+' · '+p.flowControl);
 let s;try{
 s=await open(port,p);await delay(180);event('passive-rx',{hex:hex(s.rx),ascii:ascii(s.rx)});
 let tests=[];
 for(const [label,commands] of [['CR allein',['\r']],['N5 + CR',['N5\r']],['N5, Pause, CR',['N5','\r']],['N5 mit Prüfsumme',[checksum('N5')+'\r']]]){
  const r=await probe(s,label,commands);tests.push(r);if(r.identity){report.findings.push({mode:'direct-candidate',profile:p,identity:r.identity,checksum:r.checksums});break}
 }
 if(!tests.some(r=>r.identity)){
  let addressResults=[];
  for(const command of ['#(ADD)',checksum('#(ADD)')]){
   const r=await probe(s,'Adressabfrage '+command,[command+'\r'],900);addressResults.push(r);if(r.addresses.length)break;
  }
  const addresses=[...new Set(addressResults.flatMap(r=>r.addresses))];
  if(addresses.length){for(const address of addresses){
   const checked=addressResults.some(r=>r.addresses.includes(address)&&r.checksums.some(c=>c.valid&&c.payload==='ADD'+address));
   report.findings.push({mode:'address-detected',address,profile:p,checksum:checked,identity:null});
   const frame=x=>(checked?checksum(x):x)+'\r';
   try{
    await probe(s,'Alle Listener abmelden',[frame('#(UNL)')],250);
    await probe(s,'Adresse '+address+' Listener',[frame('#L'+address)],250);
    const r=await probe(s,'Adresse '+address+' Identität',[frame('#(DPI)')],1200);
    if(r.identity&&!r.checksums.some(c=>!c.valid)){
     report.findings.push({mode:'addressed-candidate',address,profile:p,identity:r.identity,checksum:r.checksums});
     // Only notation/display selectors and TALK; no pressure or control settings.
     for(const [label,commands] of [['Ist-Druck',['D0','N1','#T'+address]],['Soll-Druck',['D1','N1','#T'+address]],['Reglerstatus',['D0','N2','#T'+address]],['In-Limits',['N3','#T'+address]],['Einheit',['N4','#T'+address]]]){
      const sample=await probe(s,'Adresse '+address+' '+label,commands.map(frame),1000);
      report.findings.push({mode:'addressed-reading',address,label,raw:sample.raw,checksums:sample.checksums});
      await probe(s,'Talker abmelden',[frame('#(UNT)')],200);
     }
    }
   }
   finally{if(!s.broken&&!stop){await probe(s,'Anzeige auf Ist-Druck',[frame('D0')],200);await probe(s,'Talker abmelden',[frame('#(UNT)')],200);await probe(s,'Listener abmelden',[frame('#(UNL)')],200)}}
  }}
 }
 if(report.findings.some(f=>f.identity)){event('identity-candidate-found',report.findings);break}
 }catch(e){event('profile-error',{profile:p,message:e.message});report.tests.push({profile:p,label:'Profil abgebrochen',error:e.message,hex:s?hex(s.rx):'',raw:s?ascii(s.rx):''});if(stop)throw e}
 finally{if(s)await close(s)}
 }
 report.completed=true;$('Progress').value=$('Progress').max;status(report.findings.some(f=>f.identity)?'Gerätekennung gefunden – keine Druckfreigabe. JSON exportieren.':report.findings.some(f=>f.mode==='address-detected')?'Controller-Adresse gefunden, Gerätekennung noch offen. JSON exportieren.':'Diagnoselauf beendet – keine eindeutige Gerätekennung. JSON exportieren.');
 }catch(e){report.error=e.message;status(e.message)}finally{if(active){try{await close(active)}catch(e){report.closeError=e.message}}report.finishedAt=new Date().toISOString();delete report.clock;running=false;ui()}
}
function download(){if(!report)return;const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ELMOS_DPI520_RS232_Diagnose_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function mount(){const root=document.getElementById('mdpiRoot');if(!root||$('Start'))return;const box=document.createElement('div');box.className='callout';box.innerHTML='<h3>Automatische RS232-Diagnose</h3><p class="small">Direct und Addressed Mode, Prüfsumme, Baudrate, Parität, Handshake. Keine Druckbefehle. Stopp bei gefundener Gerätekennung. Anzeigeformat / Listener können sich ändern. Kurztest zuerst empfohlen; für die gesamte Matrix Kurztest abwählen.</p><label class="toggle"><input id="dpiDiagSafe" type="checkbox"> Druckversorgung physisch getrennt, Anlage drucklos, RUI und andere Controller getrennt.</label><label class="toggle"><input id="dpiDiagFocused" type="checkbox" checked> Kurztest: 9600 Baud, 8O1 (bekanntes Profil)</label><label class="toggle"><input id="dpiDiagFull" type="checkbox" checked> Erweiterte Schnittstellenmatrix</label><div class="flex"><button class="primary" id="dpiDiagStart">Diagnose starten</button><button id="dpiDiagStop" disabled>Abbrechen</button><button id="dpiDiagExport" disabled>Diagnose-JSON</button></div><progress id="dpiDiagProgress" value="0" max="1" style="width:100%"></progress><p id="dpiDiagStatus" role="status">Bereit</p><p id="dpiDiagLast" class="small mono"></p>';(document.getElementById('mdpiDiagHost')||root).append(box);$('Start').onclick=run;$('Stop').onclick=()=>{stop=true;status('Abbruch angefordert')};$('Export').onclick=download;ui()}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
new MutationObserver(mount).observe(document.body,{childList:true,subtree:true});
})();