'use strict';
(()=>{
const $=id=>document.getElementById(id);
let port,reader,writer,pending,buffer='',busy=false,stop=false,broken=false,identity=null;
const decoder=new TextDecoder(),encoder=new TextEncoder();
const report={schema:'ELMOS-PLC-LAB-v3',profileFields:['baud','startUs','gapUs','offMs','form','ram','holdMs','tap','strategy'],strategyNames:['V2 reference','immediate follow-up','renew CFG after first reply','continuous init / short gap','continuous init / normal gap','actual standard cold start'],createdAt:new Date().toISOString(),nominalSupplyV:3.3,vddFlankMeasured:false,analogMeasuredByFirmware:false,nvmWrites:0,runs:[],transport:[]};
const timestamp=()=>new Date().toISOString();
function note(dir,value){report.transport.push({at:timestamp(),dir,value});const el=$('log');el.textContent=(el.textContent+dir+' '+value+'\n').slice(-18000);}
function setStatus(s){$('status').textContent=s;}
function controls(){ $('connect').disabled=!!port||busy;$('disconnect').disabled=!port||busy;$('start').disabled=!port||busy||broken;$('stop').disabled=!busy;$('download').disabled=!report.runs.length;for(const id of ['pressure','fixture','temp','vdd','mode','repeat','ram','confirm'])$(id).disabled=busy;}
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
function matrix(mode,ram,pressure,fixture){
 const add=(arr,i,values)=>{for(const v of values){const p=reference.slice();p[i]=v;arr.push(p);}};
 let a=[reference.slice()];add(a,0,[100000,187500]);add(a,1,[100,350,500,750,1250,2000]);add(a,2,[25,100,250,400]);add(a,3,[500,1000,3000,8000]);add(a,4,[1,2]);add(a,6,[0,20,100,1000]);add(a,7,[0]);
 if(mode==='cold'){
  a=[[100000,500,50,100,0,0,0,0,5],[100000,500,50,100,0,0,0,1,5]];
  for(const [rate,start,gap] of [[125000,350,50],[125000,750,50],[187500,350,50],[187500,1500,50]])for(const strategy of [0,1,3,4])a.push([rate,start,gap,100,0,0,strategy===0?4:0,1,strategy]);
  if(ram)for(const [rate,start,gap] of [[125000,100,50],[125000,350,50],[125000,750,50],[187500,350,50],[187500,500,100]])for(const strategy of [1,2,3,4])a.push([rate,start,gap,100,0,1,0,1,strategy]);
  a.push([125000,350,50,100,0,0,0,0,3],[187500,350,50,100,0,0,0,0,3]);
  if(ram)a.push([125000,350,50,100,0,1,0,0,3],[187500,350,50,100,0,1,0,0,3]);
 }
 if(mode==='deep')for(const rate of [100000,125000,187500])for(const delay of [100,350,500,750,1500])for(const gap of [50,100,250])for(const form of [0,1,2])a.push([rate,delay,gap,100,form,0,4,1]);
 if(ram&&mode!=='cold')a.push(...a.filter(p=>p[4]!==2).map(p=>p.map((v,i)=>i===5?1:v)));
 if(mode==='best'){
  const groups=new Map();
  for(const run of report.runs.filter(x=>x.pressure===pressure&&x.fixture===fixture))for(const t of run.attempts.filter(x=>x.complete&&(!x.profile[5]||ram))){const k=key(t.profile),g=groups.get(k)||{p:t.profile,n:0,ok:0};g.n++;g.ok+=Number(t.pass);groups.set(k,g);}
  a=[...groups.values()].filter(g=>g.ok).sort((a,b)=>b.ok/b.n-a.ok/a.n||b.n-a.n).slice(0,3).map(g=>g.p);if(!a.length)throw Error('Noch keine erfolgreichen vollständigen Profile für diesen Druck / Prüfplatz');
 }
 return [...new Map(a.map(p=>[key(p),p])).values()];
}
async function attempt(p,run){
 const t={at:timestamp(),profile:p.slice(),complete:false,pass:false,edges:[],blocks:[],raw:null,meta:null};run.attempts.push(t);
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
  if(f.IDENTITY==='1'){if(identity&&identity!==f.UID){stop=true;t.pass=false;t.error='Sensoridentität geändert; weitere Tests gestoppt';}else identity=f.UID;}
 }catch(e){t.error=String(e.message||e);if(broken)stop=true;}
 const tr=document.createElement('tr');for(const v of [run.pressure+' %',key(p)+(p[8]===5?' · Standardstart':p[8]?' · Strategie '+p[8]:''),t.error||(!t.complete?'Trace unvollständig':t.pass?'Bestanden':'Fehlgeschlagen'),(t.result?.UID||'–')+' / '+(t.result?.LIVE||'0')+'/5']){const td=document.createElement('td');td.textContent=v;tr.append(td);}$('results').append(tr);
}
$('connect').onclick=async()=>{try{if(!navigator.serial)throw Error('Chrome/Edge mit Web Serial erforderlich');port=await navigator.serial.requestPort();await port.open({baudRate:115200});reader=port.readable.getReader();writer=port.writable.getWriter();buffer='';pending=null;broken=false;const version=await exchange('.VERSION');const info=await exchange('BRIDGE_INFO');if(!info.includes('PLC_LAB_V3'))throw Error('Firmware v0.26 mit PLC_LAB_V3 erforderlich');required(await exchange('PLC IO GPIO4'),'# PLC IO GPIO4');report.firmware=version;report.capabilities=info;report.usb=port.getInfo();$('connection').textContent=version.trim();}catch(e){$('connection').textContent=String(e.message||e);await disconnect();}controls();};
async function disconnect(){try{await reader?.cancel();}catch{}try{reader?.releaseLock();}catch{}try{writer?.releaseLock();}catch{}try{await port?.close();}catch{}port=reader=writer=pending=null;buffer='';controls();}
$('disconnect').onclick=async()=>{await disconnect();$('connection').textContent='Getrennt';};
$('start').onclick=async()=>{
 if(busy||!port||broken||!$('confirm').checked){setStatus('Kaltstart explizit bestätigen');return;}
 const pressure=Number($('pressure').value),repeat=Number($('repeat').value),fixture=$('fixture').value.trim();
 if(!$('pressure').value||pressure<0||pressure>100||!Number.isInteger(repeat)||repeat<1||repeat>100||!fixture){setStatus('Druck, Sensor-Kennzeichnung und 1–100 Wiederholungen angeben');return;}
 let profiles;try{profiles=matrix($('mode').value,$('ram').checked,pressure,fixture);}catch(e){setStatus(e.message);return;}
 const run={at:timestamp(),pressure,pressureSource:'manual',fixture,temperature:$('temp').value===''?null:Number($('temp').value),externalVdd:$('vdd').value===''?null:Number($('vdd').value),mode:$('mode').value,profiles,repeat,attempts:[]};report.runs.push(run);
 busy=true;stop=false;identity=null;controls();const total=profiles.length*repeat;$('progress').max=total;$('progress').value=0;
 for(let i=0;i<repeat&&!stop;i++){const order=profiles.slice();if(i%2)order.reverse();for(const p of order){if(stop)break;setStatus('Versuch '+(run.attempts.length+1)+' / '+total+' · '+key(p));await attempt(p,run);$('progress').value=run.attempts.length;const ok=run.attempts.filter(x=>x.pass).length;$('summary').textContent=ok+' / '+run.attempts.length+' bestanden · '+run.attempts.filter(x=>!x.complete).length+' unvollständig';}}
 run.endedAt=timestamp();run.cancelled=stop;run.planned=total;busy=false;controls();setStatus(stop?'Gestoppt; alle bisherigen Daten bleiben erhalten':'Testreihe abgeschlossen; JSON exportieren');
};
$('stop').onclick=()=>{stop=true;setStatus('Stopp nach aktuellem Versuch und Datenübertragung');};
$('download').onclick=()=>{const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ELMOS_PLC_LAB_'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
controls();
})();