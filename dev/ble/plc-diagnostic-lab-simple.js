'use strict';
(()=>{
const $=id=>document.getElementById(id);
let port,reader,writer,pending,buffer='',busy=false,stop=false,broken=false,identity=null;
const decoder=new TextDecoder(),encoder=new TextEncoder();
const report={schema:'ELMOS-PLC-LAB-v3',testPlanVersion:'100pct-focus-1',profileFields:['baud','startUs','gapUs','offMs','form','ram','holdMs','tap','strategy'],strategyNames:['V2 reference','immediate follow-up','renew CFG after first reply','continuous init / short gap','continuous init / normal gap','actual standard cold start'],createdAt:new Date().toISOString(),nominalSupplyV:3.3,vddFlankMeasured:false,analogMeasuredByFirmware:false,nvmWrites:0,runs:[],transport:[]};
const timestamp=()=>new Date().toISOString();
function note(dir,value){report.transport.push({at:timestamp(),dir,value});const el=$('log');el.textContent=(el.textContent+dir+' '+value+'\n').slice(-18000);}
function setStatus(s){$('status').textContent=s;}
function controls(){ $('start').disabled=busy&&stop;$('start').textContent=busy?'Nach aktuellem Versuch stoppen':'100-%-Test starten';$('download').disabled=busy||!report.runs.length;}
async function exchange(cmd,timeout=25000){
 if(broken)throw Error('Transport nicht synchron; neu verbinden');
 const deadline=performance.now()+timeout;note('TX',cmd);
 try{await writer.write(encoder.encode(cmd+'\r'));
  for(;;){const m=/(?:^|\n):\r?\n/.exec(buffer);if(m){const end=m.index+m[0].length,raw=buffer.slice(0,end);buffer=buffer.slice(end);return raw;}
   if(!pending)pending=reader.read();let timer;
   try{const p=await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('USB-Timeout')),Math.max(0,deadline-performance.now()));})]);pending=null;if(p.done)throw Error('USB getrennt');const chunk=decoder.decode(p.value,{stream:true});buffer+=chunk;note('RX',chunk);if(buffer.length>250000)throw Error('USB-Antwort zu gross');}finally{clearTimeout(timer);}
  }
 }catch(e){broken=true;note('ERROR',String(e));throw e;}
}
function fields(s){return Object.fromEntries([...s.matchAll(/([A-Z_]+)=([0-9A-F]+)/g)].map(m=>[m[1],m[2]]));}
function required(raw,marker){if(!raw.includes(marker))throw Error('Unvollständige Antwort: '+marker);return raw;}
const reference=[125000,1500,50,100,0,0,4,1];
const key=p=>p.join(' ');
// Fixed paired test plan: real production command first, Lab comparison,
 // then isolated RAM/timing variants. All register accesses are reads except
 // existing, whitelisted volatile startup operations inside firmware.
const profiles=[
 {name:'Normaler PLC START · 100 kBd',host:100000},
 {name:'Lab Standardstart ohne Tap',p:[100000,500,50,100,0,0,0,0,5]},
 {name:'Normaler PLC START · 25 kBd',host:25000},
 {name:'Lab Standardstart mit Tap',p:[100000,500,50,100,0,0,0,1,5]},
 {name:'125 kBd / 1500 µs / ohne RAM',p:[125000,1500,50,100,0,0,0,1,1]},
 {name:'125 kBd / 1500 µs / RAM',p:[125000,1500,50,100,0,1,0,1,1]},
 {name:'125 kBd / 1500 µs / RAM / Initialisierung',p:[125000,1500,50,100,0,1,0,1,4]},
 {name:'125 kBd / 1500 µs / RAM / ohne Tap',p:[125000,1500,50,100,0,1,0,0,4]},
 {name:'125 kBd / 350 µs / ohne RAM',p:[125000,350,50,100,0,0,0,1,1]},
 {name:'125 kBd / 350 µs / RAM',p:[125000,350,50,100,0,1,0,1,1]},
 {name:'125 kBd / 350 µs / RAM / Initialisierung',p:[125000,350,50,100,0,1,0,1,4]},
 {name:'125 kBd / 350 µs / RAM erneuern',p:[125000,350,50,100,0,1,0,1,2]},
 {name:'125 kBd / 1500 µs / RAM / OFF 1000 ms',p:[125000,1500,50,1000,0,1,0,1,4]},
 {name:'187,5 kBd / 350 µs / RAM / Initialisierung',p:[187500,350,50,100,0,1,0,1,4]},
 {name:'187,5 kBd / 1500 µs / ohne RAM',p:[187500,1500,50,100,0,0,0,1,1]},
 {name:'187,5 kBd / 1500 µs / RAM / Initialisierung',p:[187500,1500,50,100,0,1,0,1,4]},
 {name:'125 kBd / 350 µs / RAM / 20 ms Pause',p:[125000,350,50,100,0,1,20,1,4]},
 {name:'125 kBd / 350 µs / RAM / Adresse 6D',p:[125000,350,50,100,1,1,0,1,4]}
];
const hx=n=>n.toString(16).toUpperCase().padStart(2,'0');
const crc=(data,bits,width,seed,poly)=>{let c=seed;for(let k=0;k<bits;k++){const a=(c>>(width-1))&1,b=(data[Math.floor(k/8)]>>(7-k%8))&1;c=(c<<1)^((a^b)?poly:0)}return c&((1<<width)-1)};
const crc4=(data,bits)=>crc(data,bits,4,0xF,3);
const crc8=data=>crc(data,data.length*8,8,0xF3,7);
if(crc4([0x6D,0x1C,0],20)!==0x0C||crc8([0x06,0x07,0x02,0x6C,0x05])!==0x42)throw Error('Interner CRC-Selbsttest fehlgeschlagen');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function addRow(run,t){const tr=document.createElement('tr');for(const v of [run.attempts.length,t.name,t.error||(!t.complete?'Unvollständig':t.pass?'Bestanden':'Fehlgeschlagen'),t.result?.UID||'–']){const td=document.createElement('td');td.textContent=String(v);tr.append(td);}$('results').append(tr);}
function recordIdentity(t,uid){if(identity&&identity!==uid){stop=true;t.pass=false;t.error='Sensoridentität geändert; weitere Tests gestoppt';}else identity=uid;}
async function hostAttempt(profile,run){
 const t={at:timestamp(),name:profile.name,kind:'normal-host-start',requestedBaud:profile.host,complete:false,pass:false,commands:[],reads:[]};run.attempts.push(t);
 const command=async(cmd,timeout)=>{const item={at:timestamp(),command:cmd};t.commands.push(item);try{item.raw=await exchange(cmd,timeout);return item.raw;}catch(e){item.error=String(e.message||e);throw e;}};
 const ok=(raw,marker)=>{if(/(?:^|\n)!/.test(raw)||!raw.includes(marker))throw Error('Unerwartete Antwort: '+raw.trim());return raw;};
 try{
  ok(await command('BRIDGE_INFO'),'PLC_GPIO4_IO');ok(await command('.VERSION'),'ESP32-C3');ok(await command('IF_CFG 7 0 0'),'# PLC');
  ok(await command('PLC IO GPIO4'),'# PLC IO GPIO4');
  const baudReply=await command('PLC_BAUD '+profile.host);if(/(?:^|\n)!/.test(baudReply))throw Error('Baudrate abgelehnt: '+baudReply);
  const raw=await command('PLC START',60000);t.startReply=raw;
  const m=/^# PLC ACCESS ADDR=(6C|7C) RAM_RECOVERY=([01]) BAUD=(\d+)/m.exec(raw);
  if(!m||/(?:^|\n)!/.test(raw)){
   t.stage='firmware-start-failed';t.complete=true;t.error='PLC START ohne bestätigten Zugriff';
   t.rxDiagnostic=await command('PLC RX DIAG',12000);
  }else{
   t.stage='host-readback';t.address=m[1];t.effectiveBaud=+m[3];t.ramRecovery=m[2]==='1';
   const read=async reg=>{
    const slave=parseInt(m[1],16)|1,header=crc4([slave,reg,0],20);
    const row={reg: hx(reg),at:timestamp()};t.reads.push(row);
    try{
     const raw=await command('PLC 02'+hx(slave)+hx(reg)+hx(header)+'.',5000);row.raw=raw;
     const bytes=/^([0-9A-F]{2}) +([0-9A-F]{2}) +([0-9A-F]{2})\r?$/m.exec(raw);
     if(!bytes||/(?:^|\n)!/.test(raw))throw Error('Keine gültige Registerantwort');
     const [hi,lo,check]=bytes.slice(1).map(s=>parseInt(s,16));row.word=(hi<<8)|lo;row.crc=check;row.expected=crc8([reg,header,2,hi,lo]);row.ok=row.crc===row.expected;
     if(!row.ok)throw Error('CRC-Fehler');return row.word;
    }catch(e){row.ok=false;row.error=String(e.message||e);if(broken)throw e;return null;}
   };
   // Match the initial production read sequence; then double UID and repeated
   // host reads, with browser round trips and a deliberately idle interval.
   const afe=await read(0x1C),adc=await read(0x2A);
   for(const reg of [0x0E,0x06,0x1A,0x1E,0x2C,0x30])await read(reg);
   const uidA=[],uidB=[];for(const reg of [0x38,0x52,0x50])uidA.push(await read(reg));
   for(const reg of [0x38,0x52,0x50])uidB.push(await read(reg));
   const uidOK=uidA.every(Number.isInteger)&&uidB.every(Number.isInteger)&&uidA.every((v,i)=>v===uidB[i])&&(uidA[0]&0xFFF8)===0x20&&!!(uidA[1]||uidA[2])&&!(uidA[1]===65535&&uidA[2]===65535);
   const uid=uidOK?uidA.map(v=>v.toString(16).toUpperCase().padStart(4,'0')).join(''):null;
   if(uid)recordIdentity(t,uid);
   await sleep(1000);
   let live=0;for(let i=0;i<5;i++){const a=await read(0x1C),b=await read(0x2A),c=await read(0x06);if(a!==null&&(a&0x0800)&&b!==null&&c!==null&&(c&4))live++;await sleep(50);}
   t.result={UID:uid,LIVE:String(live),FIRST:afe!==null&&adc!==null?'1':'0',IDENTITY:uidOK?'1':'0'};
   t.complete=true;t.pass=!t.error&&afe!==null&&(afe&0x0800)!==0&&adc!==null&&uidOK&&live===5;
   t.stage=t.pass?'host-verified':'host-readback-failed';if(!t.pass&&!t.error)t.error='Firmwarezugriff bestätigt, Browser-Leseprüfung fehlgeschlagen';
  }
 }catch(e){t.error=String(e.message||e);if(broken)stop=true;}
 finally{if(!broken){try{ok(await command('NVM DISARM'),'# NVM DISARMED');}catch(e){t.cleanupError=String(e.message||e);stop=true;}}}
 addRow(run,t);
}
async function attempt(p,run,name){
 const t={at:timestamp(),name,kind:'lab-profile',profile:p.slice(),complete:false,pass:false,edges:[],blocks:[],raw:null,meta:null};run.attempts.push(t);
 try{
  t.raw=await exchange('PLC LAB RUN '+key(p),p[8]===5?60000:25000);required(t.raw,'# LAB RUN END');
  const line=t.raw.split(/\r?\n/).find(x=>x.startsWith('# LAB RUN ID='));if(!line)throw Error('Startkopf fehlt');
  const f=fields(line);t.result=f;const id=Number(f.ID),total=Number(f.EDGES);
  if(!Number.isInteger(id)||id<1||!Number.isInteger(total)||total<0||total>8192||f.NVM_WRITES!=='0'||f.NOMINAL_MV!=='3300')throw Error('Ungültiger Trace-Kopf');
  t.meta=required(await exchange('PLC LAB META '+id),'# LAB META END');
  const wall=t.raw.split(/\r?\n/).find(x=>x.startsWith('# LAB WALL_US '));if(!wall)throw Error('Monotone Zeitmessung fehlt');t.wall=fields(wall);const walls=t.meta.split(/\r?\n/).filter(x=>x.startsWith('# W '));
  const frames=t.meta.split(/\r?\n/).filter(x=>x.startsWith('# F ')),reads=t.meta.split(/\r?\n/).filter(x=>x.startsWith('# R '));
  if(walls.length!==Number(f.FRAMES)||walls.some((x,i)=>Number(x.split(' ')[2])!==i)||frames.length!==Number(f.FRAMES)||reads.length!==Number(f.READS)||frames.some((x,i)=>Number(x.split(' ')[2])!==i)||reads.some((x,i)=>Number(x.split(' ')[2])!==i))throw Error('Metadaten fehlen');
  for(let offset=0;offset<total;){
   let valid=null;
   for(let retry=0;retry<3&&!valid;retry++){
    const raw=await exchange('PLC LAB DUMP '+id+' '+offset);t.blocks.push({offset,retry,raw});
    const head=/# LAB BLOCK (\d+) (\d+) (\d+) (\d+)/.exec(raw),hash=/# LAB HASH ([0-9A-F]{8})/.exec(raw),part=[...raw.matchAll(/^# E (\d+) (\d+) ([01])\r?$/gm)].map(m=>[+m[1],+m[2],+m[3]]);
    if(!head||!hash||!raw.includes('# LAB BLOCK END')||+head[1]!==id||+head[2]!==offset||+head[3]!==Math.min(offset+64,total)||+head[4]!==total||part.length!==+head[3]-offset||part.some((e,i)=>e[0]!==offset+i))continue;
    let h=2166136261;for(const e of part){h=Math.imul(h^e[1],16777619);h=Math.imul(h^e[2],16777619);}if((h>>>0)!==parseInt(hash[1],16))continue;valid=part;
   }
   if(!valid)throw Error('Trace-Block nach drei Versuchen unvollständig');t.edges.push(...valid);offset+=valid.length;
  }
  t.complete=f.OVERFLOW==='0'&&f.FRAME_OVERFLOW==='0'&&(p[7]===0||total>0);
  t.pass=t.complete&&f.PASS==='1';
  if(f.IDENTITY==='1')recordIdentity(t,f.UID);
 }catch(e){t.error=String(e.message||e);if(broken)stop=true;}
 addRow(run,t);
}

async function connect(){
 if(!navigator.serial)throw Error('Chrome oder Edge mit Web Serial erforderlich');
 port=await navigator.serial.requestPort();await port.open({baudRate:115200});
 reader=port.readable.getReader();writer=port.writable.getWriter();buffer='';pending=null;broken=false;
 const version=await exchange('.VERSION'),info=await exchange('BRIDGE_INFO');
 report.firmware=version;report.capabilities=info;report.usb=port.getInfo();
 if(!info.includes('PLC_LAB_V3')||!info.includes('PLC_START_SYNC_V1'))throw Error('Firmware v0.27 oder neuer mit PLC_START_SYNC_V1 erforderlich');
 required(await exchange('IF_CFG 7 0 0'),'# PLC');required(await exchange('PLC IO GPIO4'),'# PLC IO GPIO4');
 $('connection').textContent=version.trim().split(/\r?\n/)[0];
}
async function disconnect(){try{await reader?.cancel();}catch{}try{reader?.releaseLock();}catch{}try{writer?.releaseLock();}catch{}try{await port?.close();}catch{}port=reader=writer=pending=null;buffer='';}
$('start').onclick=async()=>{
 if(busy){stop=true;controls();setStatus('Stopp nach aktuellem Versuch und Datenübertragung');return;}
 // The start button explicitly confirms the conditions shown above it.
 busy=true;stop=false;identity=null;broken=false;controls();
 const run={at:timestamp(),pressure:100,pressureSource:'operator-asserted-fixed',fixture:null,temperature:null,externalVdd:null,mode:'100pct-focus',profiles,repeat:3,attempts:[]};report.runs.push(run);
 const total=profiles.length*run.repeat;run.planned=total;$('progress').max=total;$('progress').value=0;$('results').replaceChildren();$('summary').textContent='';
 try{
  setStatus('USB-Port auswählen …');await connect();
  for(let round=0;round<run.repeat&&!stop;round++){
   // Keep normal host and Lab controls paired at the beginning of each round.
   const order=[...profiles.slice(0,4),...(round%2?profiles.slice(4).reverse():profiles.slice(4))];
   for(const p of order){if(stop)break;
    setStatus('Versuch '+(run.attempts.length+1)+' / '+total+' · '+p.name);
    if(p.host)await hostAttempt(p,run);else await attempt(p.p,run,p.name);
    $('progress').value=run.attempts.length;
    const normal=run.attempts.filter(x=>x.kind==='normal-host-start'),lab=run.attempts.filter(x=>x.kind==='lab-profile');
    $('summary').textContent='Normalstart: '+normal.filter(x=>x.pass).length+'/'+normal.length+' · Lab: '+lab.filter(x=>x.pass).length+'/'+lab.length+' · Unvollständig: '+run.attempts.filter(x=>!x.complete).length;
   }
  }
 }catch(e){run.error=String(e.message||e);note('ERROR',run.error);}
 finally{
  if(writer&&reader&&!broken){try{await exchange('NVM DISARM',5000);}catch(e){run.cleanupError=String(e.message||e);}}
  await disconnect();run.endedAt=timestamp();run.cancelled=stop;busy=false;controls();
  $('connection').textContent='USB freigegeben';
  setStatus(run.error?'Test nicht vollständig: '+run.error+' · Protokoll herunterladen':stop?'Test gestoppt · Protokoll herunterladen':'Test abgeschlossen · Protokoll herunterladen');
 }
};
$('download').onclick=()=>{const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ELMOS_PLC_100PCT_'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
controls();
})();