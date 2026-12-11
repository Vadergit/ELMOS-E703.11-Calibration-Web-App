'use strict';
const ELMOSMultiSensorCore=(function makeCore(){
  const fields=['baud','startUs','gapUs','offMs','form','ram','holdMs','tap','strategy'];
  const standard=[100000,500,50,100,0,0,0,0,5];
  const reference=[125000,1500,50,100,0,0,4,0,0];
  const rates=[100000,125000,187500];
  const key=p=>p.join(' ');
  function valid(p){return Array.isArray(p)&&p.length===9&&p.every(Number.isInteger)&&rates.includes(p[0])&&p[1]>=100&&p[1]<=2000&&p[2]>=25&&p[2]<=400&&p[3]>=100&&p[3]<=8000&&p[4]>=0&&p[4]<=2&&p[5]>=0&&p[5]<=1&&p[6]>=0&&p[6]<=1000&&p[7]>=0&&p[7]<=1&&p[8]>=0&&p[8]<=5}
  function profiles(mode,ram,tap){
    if(!['screen','deep','cold'].includes(mode))throw Error('Unbekannte Matrix');
    let a=[];const add=(p)=>a.push(p.slice());const vary=(i,values)=>{for(const v of values){const p=reference.slice();p[i]=v;add(p)}};
    const delays=mode==='deep'?[100,200,350,500,750,1000,1250,1500,1750,2000]:[100,350,750,1250,1500,2000];
    const gaps=mode==='deep'?[25,50,100,200,400]:[25,50,250];
    for(const baud of rates)for(const start of delays)for(const gap of gaps)if(mode!=='cold')add([baud,start,gap,100,0,0,4,0,0]);
    for(const baud of rates)for(const start of [350,750,1500])for(const strategy of [0,1,3,4])add([baud,start,50,100,0,0,strategy===0?4:0,0,strategy]);
    if(mode!=='cold'){vary(3,[250,500,1000,3000,8000]);vary(4,[1,2]);vary(6,[0,20,100,500,1000]);}
    if(mode==='deep')for(const baud of rates)for(const start of [100,500,1500,2000])for(const form of [1,2])for(const gap of [25,100,400])add([baud,start,gap,100,form,0,4,0,0]);
    if(ram){const extra=a.filter(p=>p[4]!==2&&p[8]!==5).map(p=>p.map((v,i)=>i===5?1:v));a.push(...extra);for(const baud of rates)for(const start of [100,350,750,1500])add([baud,start,50,100,0,1,0,0,2]);}
    a=a.map(p=>p.map((v,i)=>i===7&&tap?1:v));a=[...new Map(a.map(p=>[key(p),p])).values()];
    if(!a.every(valid))throw Error('Ungültiges Profil');return a;
  }
  function plan(mode,ram,tap,repeats,seed){
    if(!Number.isInteger(repeats)||repeats<1||repeats>10)throw Error('Wiederholungen: 1–10');
    const base=profiles(mode,ram,tap),out=[];let state=seed>>>0;
    const rnd=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296};
    const ctl=standard.map((v,i)=>i===7&&tap?1:v);
    for(let rep=1;rep<=repeats;rep++){const list=base.slice();for(let i=list.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[list[i],list[j]]=[list[j],list[i]]}out.push({p:ctl.slice(),rep,control:true});list.forEach((p,i)=>{out.push({p:p.slice(),rep,control:false});if((i+1)%12===0)out.push({p:ctl.slice(),rep,control:true})});out.push({p:ctl.slice(),rep,control:true})}
    return out;
  }
  function pairs(s){return Object.fromEntries([...s.matchAll(/([A-Z_]+)=([^\s]+)/g)].map(m=>[m[1],m[2]]))}
  const integer=s=>/^\d+$/.test(s||'')?Number(s):NaN;
  function line(raw,prefix){return raw.split(/\r?\n/).find(x=>x.startsWith(prefix))}
  function parseRun(raw,p){
    const h=line(raw,'# LAB RUN ID='),w=line(raw,'# LAB WALL_US ');
    if(!h||!w||!line(raw,'# LAB RUN END'))throw Error('RUN-Kopf oder Abschluss fehlt');
    const f=pairs(h),wall=pairs(w);const id=integer(f.ID),edges=integer(f.EDGES),frames=integer(f.FRAMES),reads=integer(f.READS);
    if(!Number.isSafeInteger(id)||id<1||!Number.isInteger(edges)||edges<0||edges>8192||!Number.isInteger(frames)||frames<0||frames>1024||!Number.isInteger(reads)||reads<0||reads>64||f.NVM_WRITES!=='0'||f.TAP!==String(p[7])||!['0','1'].includes(f.PASS)||!['0','1'].includes(f.IDENTITY)||!['0','1'].includes(f.FIRST)||!['0','1'].includes(f.LATE)||!['0','1'].includes(f.OVERFLOW)||!['0','1'].includes(f.FRAME_OVERFLOW)||!Number.isInteger(integer(f.LIVE))||integer(f.LIVE)>5||wall.STRATEGY!==String(p[8])||!rates.includes(integer(wall.ACTUAL_RATE))||!Number.isInteger(integer(wall.POWER_COUNT)))throw Error('RUN-Felder unvollständig oder ungültig');
    if(f.IDENTITY==='1'&&(!/^[0-9A-F]{12}$/.test(f.UID)||/^0{12}$|^F{12}$/.test(f.UID)))throw Error('Ungültige UID');
    return {id,edges,frames,reads,fields:f,wall,uid:f.IDENTITY==='1'?f.UID:null,firmwarePass:f.PASS==='1',powerCount:integer(wall.POWER_COUNT),live:integer(f.LIVE)};
  }
  function parseMeta(raw,head){
    if(!line(raw,'# LAB META END'))throw Error('META-Abschluss fehlt');
    const rows=raw.split(/\r?\n/),f=rows.filter(x=>x.startsWith('# F ')),w=rows.filter(x=>x.startsWith('# W ')),r=rows.filter(x=>x.startsWith('# R '));
    for(const [a,n] of [[f,head.frames],[w,head.frames],[r,head.reads]])if(a.length!==n||a.some((x,i)=>integer(x.split(' ')[2])!==i))throw Error('META-Datensätze fehlen');
    return {frames:f,walls:w,reads:r,crcErrors:r.filter(x=>x.includes('PLC_BAD_CRC')).length,noFrame:r.filter(x=>x.includes('PLC_NO_VALID_FRAME')).length};
  }
  function classify(head,meta,expectedUid,p,traceComplete){
    if(head.uid&&expectedUid&&head.uid!==expectedUid)return 'UID_CHANGED';
    if(head.powerCount<1)return 'NO_POWER_EVENT';
    if(p[8]!==5&&head.powerCount!==1)return 'UNEXPECTED_POWER_COUNT';
    if(head.fields.OVERFLOW!=='0'||head.fields.FRAME_OVERFLOW!=='0'||!traceComplete)return 'INCOMPLETE';
    const r=meta.reads;const uidRegs=['38','52','50','38','52','50'];
    const verifiedUid=r.slice(2,8).length===6&&r.slice(2,8).every((l,i)=>{const a=l.split(' ');return a[6]===uidRegs[i]&&a[7]===head.uid?.slice((i%3)*4,(i%3)*4+4)&&l.endsWith(' CRC_OK')});
    if(head.firmwarePass&&head.uid&&head.live===5&&head.fields.FIRST==='1'&&head.fields.LATE==='1'&&verifiedUid&&meta.reads.length===23&&meta.crcErrors===0&&meta.noFrame===0)return 'PASS';
    if(head.firmwarePass)return 'INCONSISTENT_PASS';
    return 'FAIL';
  }
  function parseBlock(raw,id,offset,total){
    const h=/# LAB BLOCK (\d+) (\d+) (\d+) (\d+)/.exec(raw),hash=/# LAB HASH ([0-9A-F]{8})/.exec(raw),part=[...raw.matchAll(/^# E (\d+) (\d+) ([01])\r?$/gm)].map(m=>[+m[1],+m[2],+m[3]]);
    if(!h||!hash||!line(raw,'# LAB BLOCK END')||+h[1]!==id||+h[2]!==offset||+h[3]!==Math.min(offset+64,total)||+h[4]!==total||part.length!==+h[3]-offset||part.some((e,i)=>e[0]!==offset+i))throw Error('Trace-Block unvollständig');
    let a=2166136261;for(const e of part){a=Math.imul(a^e[1],16777619);a=Math.imul(a^e[2],16777619)}if((a>>>0)!==parseInt(hash[1],16))throw Error('Trace-Prüfsumme falsch');return part;
  }
  function command(p){if(!valid(p))throw Error('Profil ausserhalb Firmware-Grenzen');return 'PLC LAB RUN '+key(p)}
  function automaticPlan(seed){
    // Identical coverage on every DUT, randomized order; standard control every 12 profiles.
    const base=[...new Map([...profiles('deep',true,false),...profiles('screen',true,false),...profiles('cold',true,false)].map(p=>[key(p),p])).values()];
    let state=seed>>>0;for(let i=base.length-1;i>0;i--){state=(Math.imul(1664525,state)+1013904223)>>>0;const j=Math.floor(state/4294967296*(i+1));[base[i],base[j]]=[base[j],base[i]]}
    const out=[{p:standard.slice(),rep:1,control:true}];base.forEach((p,i)=>{out.push({p:p.slice(),rep:1,control:false});if((i+1)%12===0)out.push({p:standard.slice(),rep:1,control:true})});out.push({p:standard.slice(),rep:1,control:true});return out;
  }
  return {fields,standard,reference,profiles,plan,automaticPlan,valid,parseRun,parseMeta,classify,parseBlock,command,key};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOSMultiSensorCore;
if(typeof document!=='undefined')(function browserMain(C){
 const $=id=>document.getElementById(id), now=()=>new Date().toISOString();
 const version='1.1.1',storageKey='active',enc=new TextEncoder();let dec=new TextDecoder(),port=null,reader=null,writer=null,pending=null,buffer='',busy=false,connecting=false,stop=false,broken=false,finished=false,device=null,db=null,active=null,saveError=false,restoring=true,finishRequested=false;
 let report={schema:'ELMOS-PLC-MULTISENSOR-v1',toolVersion:version,createdAt:now(),sessionId:crypto.randomUUID(),profileFields:C.fields,powerMeasurement:'GPIO10 command evidence only; no measured VDD',nvmPolicy:'No NVM programming commands. Volatile startup/RAM writes and resets are permitted.',runs:[],connections:[],events:[]};
 const status=s=>{$('status').textContent=s};
 function controls(){
  const locked=restoring||busy||connecting;
  $('start').hidden=busy||finished;$('start').disabled=locked;
  $('start').textContent=connecting?'ESP32 verbinden …':report.runs.length?'Nächsten Sensor testen':'Test starten';
  $('stop').hidden=!busy;$('stop').disabled=!busy||stop;
  $('download').hidden=!report.runs.length||busy;$('download').disabled=locked;
  $('new').hidden=!finished;$('new').disabled=locked;
  $('prompt').textContent=finished?'Serie abgeschlossen – JSON erneut laden oder neue Serie starten.':busy?'Sensor angeschlossen lassen – Test läuft.':report.runs.length?'Nächsten Sensor oder Print anschliessen. Danach erneut testen oder JSON herunterladen.':'Sensor anschliessen und Test starten.';
  $('preview').textContent=C.automaticPlan(1).length+' automatische Versuche pro Sensor · inkl. volatiler RAM-Profile und Referenzstarts';
 }
 function cell(tr,v){const td=document.createElement('td');td.textContent=String(v??'–');tr.append(td)}
 function render(){
  let count=0,pass=0,fail=0,incomplete=0;const uids=new Set(),body=$('runs');body.replaceChildren();
  for(const run of report.runs){const a=run.attempts||[],ok=a.filter(t=>t.outcome==='PASS').length,bad=a.filter(t=>t.outcome==='FAIL').length;count+=a.length;pass+=ok;fail+=bad;incomplete+=a.length-ok-bad;if(run.uid)uids.add(run.uid);
   const tr=document.createElement('tr');[run.number,run.uid||'nicht erkannt',a.length+'/'+run.plan.length,ok,bad,a.length-ok-bad,run.status].forEach(v=>cell(tr,v));body.append(tr);
  }
  $('kRuns').textContent=report.runs.length;$('kUids').textContent=uids.size;$('kTotal').textContent=count;$('kPass').textContent=pass;$('kFail').textContent=fail;$('kOther').textContent=incomplete;
  const run=active||report.runs.at(-1);if(!run){$('results').replaceChildren();$('window').replaceChildren();$('progress').max=1;$('progress').value=0;$('progressText').textContent='0 / 0';return}
  $('progress').max=Math.max(1,run.plan.length);$('progress').value=run.attempts.length;$('progressText').textContent=run.attempts.length+' / '+run.plan.length;
  const rows=$('results');rows.replaceChildren();for(const a of run.attempts.slice(-100).reverse()){const tr=document.createElement('tr');tr.dataset.result=a.outcome;[a.index,a.control?'Referenz':C.key(a.profile),a.outcome,a.head?.uid||'–',a.head?a.head.fields.FIRST+'/'+a.head.fields.LATE:'–',a.head?.live,a.head?.powerCount,a.error||'',Math.round(a.durationMs||0)].forEach(v=>cell(tr,v));rows.append(tr)}
  const groups=new Map();for(const a of run.attempts){if(a.control||a.profile[8]!==0||a.profile[4]!==0||a.profile[3]!==100||a.profile[6]!==4)continue;const k=a.profile.slice(0,3).join('/')+' · RAM '+a.profile[5];const g=groups.get(k)||{p:a.profile,n:0,ok:0,bad:0,other:0};g.n++;if(a.outcome==='PASS')g.ok++;else if(a.outcome==='FAIL')g.bad++;else g.other++;groups.set(k,g)}
  const win=$('window');win.replaceChildren();for(const g of [...groups.values()].sort((a,b)=>a.p[5]-b.p[5]||a.p[0]-b.p[0]||a.p[1]-b.p[1]||a.p[2]-b.p[2])){const tr=document.createElement('tr');tr.dataset.result=g.other?'INCOMPLETE':g.ok===g.n?'PASS':g.bad===g.n?'FAIL':'MIXED';[g.p[0],g.p[1],g.p[2],g.p[5],g.ok,g.bad,g.other,g.n].forEach(v=>cell(tr,v));win.append(tr)}
 }
 function openDb(){return new Promise((resolve,reject)=>{const r=indexedDB.open('ELMOS-PLC-MULTISENSOR-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('records');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
 function dbGet(key){return new Promise((resolve,reject)=>{const r=db.transaction('records').objectStore('records').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
 function persist(entries){if(!db||saveError)return Promise.resolve();return new Promise(resolve=>{try{const tx=db.transaction('records','readwrite'),s=tx.objectStore('records');for(const [k,v] of entries)s.put(v,k);tx.oncomplete=()=>resolve();tx.onerror=tx.onabort=()=>{storageFailed();resolve()}}catch{storageFailed();resolve()}})}
 function storageFailed(){saveError=true;$('storage').textContent='Lokale Sicherung nicht verfügbar – JSON jetzt exportieren. Daten bleiben bis zum Schliessen im Speicher.'}
 function header(){const {runs,...rest}=report;return {...rest,runNumbers:runs.map(r=>r.number),finished}}
 function runHeader(r){const {attempts,...rest}=r;return {...rest,attemptCount:attempts.length}}
 function saveRun(r,a){const prefix=report.sessionId+'/'+r.number;const entries=[[storageKey,header()],[prefix,runHeader(r)]];if(a)entries.push([prefix+'/'+a.index,a]);return persist(entries)}
 async function restore(){try{db=await openDb();const previous=await dbGet(storageKey);if(previous?.sessionId&&previous.schema===report.schema){const {runNumbers,finished:done,...rest}=previous;report={...rest,toolVersion:version,runs:[]};finished=!!done;
   for(const n of runNumbers||[]){const prefix=report.sessionId+'/'+n,r=await dbGet(prefix);if(!r)throw Error('Lokaler Lauf fehlt');const {attemptCount,...meta}=r;const attempts=[];for(let i=1;i<=attemptCount;i++){const a=await dbGet(prefix+'/'+i);if(!a)throw Error('Lokaler Versuch fehlt');attempts.push(a)}report.runs.push({...meta,attempts,status:r.status==='running'?'unterbrochen (Seite neu geladen)':r.status})}status('Gesicherte Serie geladen – bei Bedarf ESP32 neu verbinden.')}
   $('storage').textContent='Lokale Sicherung nach jedem Versuch aktiv';
  }catch(e){storageFailed();status('Lokales Laden nicht vollständig: '+e.message)}restoring=false;render();controls()}
 async function exchange(cmd,timeout=25000){
  if(broken||!writer||!reader)throw Error('USB nicht bereit');
  const started=performance.now(),deadline=started+timeout;
  try{
   let writeTimer;try{await Promise.race([writer.write(enc.encode(cmd+'\r')),new Promise((_,reject)=>{writeTimer=setTimeout(()=>reject(Error('USB Schreibtimeout')),5000)})])}finally{clearTimeout(writeTimer)}
   for(;;){const end=/(?:^|\n):\r?\n/.exec(buffer);if(end){const at=end.index+end[0].length,raw=buffer.slice(0,at);buffer=buffer.slice(at);return raw}
    if(!pending)pending=reader.read();let timer;try{const x=await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('USB Antworttimeout')),Math.max(0,deadline-performance.now()))})]);pending=null;if(x.done)throw Error('USB getrennt');buffer+=dec.decode(x.value,{stream:true});if(buffer.length>300000)throw Error('USB Antwort zu gross')}finally{clearTimeout(timer)}
   }
  }catch(e){broken=true;report.events.push({at:now(),type:'transportError',command:cmd,partial:buffer,error:String(e.message||e)});throw e}
 }
 async function checked(cmd,expected,timeout){const raw=await exchange(cmd,timeout);if(!raw.includes(expected))throw Error('Firmwareantwort für '+cmd+' unerwartet: '+raw.slice(0,250));return raw}
 async function close(){try{await reader?.cancel()}catch{}try{reader?.releaseLock()}catch{}try{writer?.releaseLock()}catch{}try{await port?.close()}catch{}port=reader=writer=pending=null;buffer='';device=null;controls()}
 async function connect(){
   if(!navigator.serial)throw Error('Web Serial: Chrome oder Edge auf Desktop erforderlich');
   // Called directly from a user click before the first await, for Web Serial permission.
   port=await navigator.serial.requestPort();await port.open({baudRate:115200});reader=port.readable.getReader();writer=port.writable.getWriter();dec=new TextDecoder();pending=null;buffer='';broken=false;
   const fw=await checked('.VERSION','ESP32-C3'),caps=await checked('BRIDGE_INFO','PLC_LAB_V3');if(!caps.includes('POWER_GPIO_10'))throw Error('Firmware ohne GPIO10-Power-Capability');if(!/\bv0\.41\.11\b/.test(fw))throw Error('Für dieses Labor ist v0.41.11 erforderlich. Gefunden: '+fw.trim());
   const disarm=await checked('NVM DISARM','# NVM DISARMED');const io=await checked('PLC IO GPIO4','# PLC IO GPIO4');device={at:now(),firmware:fw,capabilities:caps,usb:port.getInfo(),disarm,io};report.connections.push(device);$('connection').textContent=fw.trim();await persist([[storageKey,header()]]);
 }
 async function attempt(run,item){
  const p=item.p,a={index:run.attempts.length+1,at:now(),profile:p,control:item.control,repeat:item.rep,outcome:'INCOMPLETE',commands:[],trace:[],traceBlocks:[],durationMs:null};run.attempts.push(a);const start=performance.now();
  async function cmd(command,timeout){const r={command,at:now()};a.commands.push(r);try{r.raw=await exchange(command,timeout);return r.raw}catch(e){r.error=String(e.message||e);r.partial=buffer;throw e}}
  try{
   a.head=C.parseRun(await cmd(C.command(p),p[8]===5?60000:25000),p);
   const previous=run.uid;
   if(a.head.uid&&previous&&a.head.uid!==previous){a.outcome='UID_CHANGED';a.error='Sensor-UID geändert: '+previous+' → '+a.head.uid;stop=true;return}
   a.meta=C.parseMeta(await cmd('PLC LAB META '+a.head.id),a.head);
   if(a.head.uid&&!run.uid)run.uid=a.head.uid;
   const capture=run.trace==='all'||(run.trace==='fail'&&(!a.head.firmwarePass||a.head.fields.OVERFLOW!=='0'||a.head.fields.FRAME_OVERFLOW!=='0'));let complete=true;
   if(capture&&p[7]){if(a.head.edges===0)complete=false;for(let offset=0;offset<a.head.edges;){let part=null;for(let retry=0;retry<3&&!part;retry++){try{part=C.parseBlock(await cmd('PLC LAB DUMP '+a.head.id+' '+offset),a.head.id,offset,a.head.edges)}catch(e){a.traceBlocks.push({offset,retry,error:e.message});if(broken)throw e}}if(!part){complete=false;break}a.trace.push(...part);offset+=part.length}}
   a.tracePolicy={requested:run.trace,captured:capture&&!!p[7],complete:capture?complete:null};
   a.outcome=C.classify(a.head,a.meta,previous,p,complete);
   if(['NO_POWER_EVENT','UNEXPECTED_POWER_COUNT','INCONSISTENT_PASS','UID_CHANGED'].includes(a.outcome)){a.error='Sicherheits-/Konsistenzprüfung: '+a.outcome;stop=true}
  }catch(e){a.error=String(e.message||e);a.outcome=broken?'USB_ERROR':'INCOMPLETE';if(broken)stop=true}
  finally{a.durationMs=performance.now()-start;a.endedAt=now();await saveRun(run,a);render()}
 }
 $('start').onclick=async()=>{
  if(restoring||busy||connecting||finished)return;
  connecting=true;controls();
  try{
   if(!port||!device){await connect()}
   else if(broken)throw Error('USB nicht synchron; Verbindung neu öffnen.');
  }catch(e){report.events.push({at:now(),type:'connectionError',error:String(e.message||e)});await close();$('connection').textContent='Nicht verbunden';status('Verbindung nicht möglich: '+String(e.message||e)+'. Erneut starten.');connecting=false;controls();return}
  connecting=false;
  const seed=crypto.getRandomValues(new Uint32Array(1))[0],plan=C.automaticPlan(seed),number=report.runs.length+1;
  const run={number,toolVersion:version,startedAt:now(),fixture:'Sensor '+number,print:null,condition:null,pressurePercentFS:null,temperatureC:null,externalVddV:null,notes:null,mode:'automatic-full-v1',repeats:1,ramExtra:true,trace:'none',seed,plan,device,physicalPowerConfirmedByOperator:null,startConsent:'Start action acknowledges displayed test setup and RAM reset conditions; actual supply not measured',uid:null,status:'running',attempts:[]};
  active=run;report.runs.push(run);busy=true;stop=false;controls();render();await saveRun(run);
  try{for(const item of plan){if(stop)break;status('Sensor '+run.number+' · Versuch '+(run.attempts.length+1)+' / '+plan.length+' · '+(item.control?'Referenzstart':C.key(item.p)));await attempt(run,item)}}
  catch(e){stop=true;run.error=String(e.message||e)}
  finally{
   run.status=stop?'gestoppt':'abgeschlossen';run.endedAt=now();
   if(!broken){try{run.finalDisarm=await checked('NVM DISARM','# NVM DISARMED')}catch(e){run.cleanupError=e.message;broken=true}}
   if(broken){await close();$('connection').textContent='USB getrennt – beim nächsten Start neu verbinden'}
   active=null;await saveRun(run);busy=false;render();controls();
   status(run.cleanupError?'Test beendet; USB-Abschluss nicht bestätigt. JSON enthält den Fehler.':run.attempts.some(a=>a.outcome==='USB_ERROR')?'USB-Fehler. Bisherige Daten bleiben erhalten.':stop?'Test gestoppt. Bisherige Daten bleiben erhalten.':('Sensor '+run.number+' fertig · '+run.attempts.filter(a=>a.outcome==='PASS').length+' erfolgreiche Versuche. '+(run.uid?'UID '+run.uid:'Keine UID erkannt.')))
  }
 };
 $('stop').onclick=()=>{stop=true;controls();status('Stopp nach dem laufenden Firmwareversuch und dessen Datentransfer.')};
 function download(){const payload={...report,exportedAt:now(),seriesFinished:finished,physicalPowerVerifiedByFirmware:false,summary:{runs:report.runs.length,attempts:report.runs.reduce((n,r)=>n+r.attempts.length,0)}};const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));a.href=url;a.download='ELMOS_PLC_Multisensor_'+report.sessionId+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 $('download').onclick=async()=>{if(busy||connecting||restoring)return;finished=true;report.finishedAt=now();try{download()}catch(e){finished=false;delete report.finishedAt;status('JSON-Export fehlgeschlagen: '+e.message);controls();return}controls();await persist([[storageKey,header()]]);status('Serie abgeschlossen. JSON-Download ausgelöst.');};
 $('new').onclick=async()=>{if(busy||connecting||restoring||!finished)return;const old=report;report={schema:old.schema,toolVersion:version,createdAt:now(),sessionId:crypto.randomUUID(),profileFields:C.fields,powerMeasurement:'GPIO10 command evidence only; no measured VDD',nvmPolicy:old.nvmPolicy,runs:[],connections:device?[device]:[],events:[]};finished=false;active=null;await persist([[storageKey,header()]]);render();controls();status('Neue Serie bereit.')};
 window.addEventListener('beforeunload',e=>{if(busy){e.preventDefault();e.returnValue=''}});
 controls();restore();
})(ELMOSMultiSensorCore);
