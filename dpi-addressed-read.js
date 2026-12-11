/* DPI520 addressed bench control, K163 sections 4.4, 4.5 and 3.8.3. */
(function(root){
'use strict';
const checksum=s=>s+'|'+String([...s].reduce((n,c)=>n+c.charCodeAt(0),0)%100).padStart(2,'0');
function payload(raw){const m=raw.match(/^\{([^{}|]+)\|(\d{2})\}$/);if(!m||checksum(m[1])!==m[1]+'|'+m[2])throw Error('Adressierte Antwort / Prüfsumme ungültig: '+raw);return m[1]}
function reading(raw,reporting=false){const m=raw.trim().match(/^([+-]?\d+(?:\.\d+)?)(?:@([0-9A-F]{2}))?$/i);if(!m)throw Error('Druckformat ungültig: '+raw);const flags=m[2]?parseInt(m[2],16):null;return {value:Number(m[1]),flags,valid:(flags!==null||reporting)&&!((flags||0)&0xd7)}}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
// Bench trace: most N1 replies are flagged 04 until about 0.9–1.45 s.
// Avoid premature polls; never accept a flagged/invalid reading.
const pressureWaits=fast=>fast?[950,200,250,350,400]:[800,300,300,300];
const stabilityWaits=fast=>fast?[100,150,150,200,250,350]:[300,300,300,300];
class ReadOnly {
 constructor(io){this.io=io;this.address=null;this.identified=false;this.reporting=false;this.verified=false;this.max=null}
 async exchange(cmd,kind='echo',withChecksum=true){const text=withChecksum?checksum(cmd):cmd;const line=await this.io.query(text+'\r',{addressed:kind});if(kind==='echo'&&line!==text)throw Error('Befehlsecho abweichend');return kind==='frame'?payload(line):line}
 async identify(){
  const addr=await this.exchange('#(ADD)','frame',false);const m=addr.match(/^ADD(1[0-6]|[1-9])$/);if(!m)throw Error('Controller-Adresse ungültig: '+addr);
  this.address=Number(m[1]);await pause(100);await this.exchange('#(UNL)');await this.exchange('#L'+this.address);await pause(100);
  const id=await this.exchange('#(DPI)','frame');if(!/^DPI520\s+[A-Z]\d\s+.+:\d+\.$/i.test(id))throw Error('DPI 520 Identität nicht bestätigt: '+id);
  this.identified=true;return id
 }
 async cmd(cmd){if(!this.identified||!['D0','D1'].includes(cmd))throw Error('Nur lesende Anzeigewahl erlaubt');return this.exchange(cmd)}
 async notation(n){if(!this.identified||![1,2,3,4].includes(n))throw Error('Nur lesende Notation erlaubt');await this.exchange('N'+n);await pause(n===1?800:150);try{return await this.exchange('#T'+this.address,'frame')}finally{if(!this.io.readError)await this.exchange('#(UNT)')}}
 async stability(fast=false){
  if(!this.identified)throw Error('DPI nicht identifiziert');
  await this.exchange('N3');
  let raw;
  const waits=stabilityWaits(fast);
  for(let i=0;i<waits.length;i++){
   await pause(waits[i]);
   try{raw=await this.exchange('#T'+this.address,'frame')}
   finally{if(!this.io.readError)await this.exchange('#(UNT)')}
   const m=raw.trim().match(/^([01])(?:@([0-9A-F]{2}))?$/i);
   const flags=m&&m[2]?parseInt(m[2],16):null;
   this.io.log?.('stability-read',{attempt:i+1,raw,flags});
   if(flags!==4)break;
  }
  return raw;
 }
 async unit(){const s=await this.notation(4);this.reporting=/^@1/.test(s);if(!this.reporting||!/U\s*bar\s*$/i.test(s))throw Error('DPI: bar und Fehlerausgabe @1 nicht bestätigt: '+s);return s}
 async controllerState(expected){
  let s;
  for(let attempt=1;attempt<=(expected===undefined?1:6);attempt++){
   if(attempt>1)await pause(200);
   s=await this.notation(2);
   if(!/^(LOC|REM)R[01]S[0-3]D[0-2]C[01]I[0-7]F\d{2}$/i.test(s))throw Error('Reglerstatus nicht eindeutig: '+s);
   this.io.log?.('controller-state-check',{expected,attempt,raw:s});
   if(expected===undefined||s.includes('C'+expected+'I'))return s;
  }
  const e=Error('Reglerzustand C'+expected+' nach 6 Abfragen nicht bestätigt: '+s);e.controllerState=s;throw e
 }
 async pressure(source,fast=false){await this.cmd('D'+source);await this.exchange('N1');let r;const waits=pressureWaits(fast);for(let i=0;i<waits.length;i++){await pause(waits[i]);let raw;try{raw=await this.exchange('#T'+this.address,'frame')}finally{if(!this.io.readError)await this.exchange('#(UNT)')}r={...reading(raw,this.reporting),raw,attempts:i+1};this.io.log?.('pressure-read',{source,attempt:i+1,...r});if(r.valid||r.flags!==4)break}return r}
 async requirePressure(source,fast=false){const r=await this.pressure(source,fast);if(!r.valid)throw Error('Druckmessung ungültig @'+(r.flags===null?'??':r.flags.toString(16).padStart(2,'0')));return r.value}
 async init(max,fullScale,{probe=null}={}){
  if(!this.identified||!Number.isFinite(max)||max<=0||!Number.isFinite(fullScale)||max>fullScale)throw Error('Prüfplatzgrenze ungültig');
  this.verified=false;
  // In automatic mode probe has just checked unit and controller state on
  // this same serial connection. Do not resend unchanged settings.
  if(!probe)await this.unit();
  let s=await this.controllerState(0);
  if(!probe||!s.startsWith('REM')){await this.exchange('R1');s=await this.controllerState(0);}
  if(!s.startsWith('REM'))throw Error('Remote-Modus nicht bestätigt: '+s);
  if(!probe||!s.includes('I0F'))await this.exchange('I0');
  if(!probe)await this.exchange('@1');
  await this.unit();s=await this.controllerState(0);
  if(!s.startsWith('REM')||!s.includes('I0F'))throw Error('Remote-/Reglerkonfiguration nicht bestätigt');
  const actual=await this.requirePressure(0,!!probe);if(Math.abs(actual)>0.005)throw Error('Vor Freigabe Anlage extern drucklos machen');
  this.max=max;this.verified=true;return {max,status:s,actual};
 }
 async setpoint(p){
  if(!this.verified||!Number.isFinite(p)||p<0||p>this.max)throw Error('Sollwert ausserhalb Freigabe');
  const value=Math.round(p*1000)/1000;if(value>this.max||Math.abs(value-p)>1e-8)throw Error('Sollwert muss in 0.001-bar-Schritten innerhalb der Grenze liegen');
  await this.unit();const state=await this.controllerState(0);if(!state.startsWith('REM'))throw Error('Remote-Modus fehlt');
  const actual=await this.requirePressure(0);if(actual>this.max||actual< -0.005)throw Error('Ist-Druck ausserhalb Freigabe');
  await this.exchange('P='+value.toFixed(3));const got=await this.requirePressure(1);await this.cmd('D0');
  if(Math.abs(got-value)>0.0005)throw Error('Sollwert-Rücklesefehler: '+got);return got;
 }
 async control(p,{shouldStop=()=>false}={}){if(!(p>0))throw Error('Für 0 bar bitte VENTEN verwenden');if(shouldStop())return {interrupted:true};await this.setpoint(p);if(shouldStop())return {interrupted:true};await this.exchange('C1');return this.controllerState(1)}
 async updateSetpoint(p,{shouldStop=()=>false,onSent=()=>{},onReadback=()=>{}}={}){
  if(!this.identified||!this.verified||!Number.isFinite(this.max)||!Number.isFinite(p)||p<=0||p>this.max)throw Error('Sollwert ausserhalb Freigabe');
  const value=Math.round(p*1000)/1000;
  if(value<=0||value>this.max||Math.abs(value-p)>1e-8)throw Error('Sollwert muss in 0.001-bar-Schritten innerhalb der Grenze liegen');
  if(shouldStop())return {interrupted:true};
  await this.unit();
  const state=await this.controllerState(1);
  if(!state.startsWith('REM'))throw Error('Remote-Modus fehlt');
  const actual=await this.requirePressure(0,true);
  if(actual>this.max||actual< -0.005)throw Error('Ist-Druck ausserhalb Freigabe');
  if(shouldStop())return {interrupted:true};
  await this.exchange('P='+value.toFixed(3));onSent(value);
  const got=await this.requirePressure(1,true);await this.cmd('D0');
  if(Math.abs(got-value)>0.0005)throw Error('Sollwert-Rücklesefehler: '+got);
  onReadback(got);
  if(shouldStop())return {interrupted:true};
  const confirmed=await this.controllerState(1);
  if(!confirmed.startsWith('REM'))throw Error('Remote-Modus nicht bestätigt');
  return {target:got,state:confirmed};
 }
 async stop(){if(!this.identified)throw Error('DPI nicht identifiziert');await this.exchange('C0');return this.controllerState(0)}
 async vent({onProgress=()=>{},shouldStop=()=>false,zeroTolerance=0.005,timeoutMs=25000}={}){
  if(!Number.isFinite(zeroTolerance)||zeroTolerance<=0||zeroTolerance>0.005||!Number.isFinite(timeoutMs)||timeoutMs<=0||timeoutMs>25000)throw Error('Ungültiges Vent-Fenster');
  if(!this.verified)throw Error('Venten nicht freigegeben; extern entlasten');
  await this.unit();const state=await this.controllerState();if(!state.startsWith('REM'))throw Error('Remote-Modus fehlt');
  let zero=false,off=false,bar=null,interrupted=false;
  try{
   await this.exchange('P=0.000');const got=await this.requirePressure(1);await this.cmd('D0');if(Math.abs(got)>0.0005)throw Error('Null-Sollwert nicht bestätigt');
   if(shouldStop()){interrupted=true;return {interrupted:true,zeroReached:false,ventComplete:false}}if(state.includes('C0I')){bar=await this.requirePressure(0);onProgress(bar);if(shouldStop()){interrupted=true;return {interrupted:true,zeroReached:false,ventComplete:false}}if(Math.abs(bar)<=zeroTolerance){zero=true;return {bar,zeroReached:true,ventComplete:false}}await this.exchange('C1');await this.controllerState(1)}
   const end=Date.now()+timeoutMs;
   while(Date.now()<end){if(shouldStop()){interrupted=true;break}bar=await this.requirePressure(0);onProgress(bar);if(shouldStop()){interrupted=true;break}if(Math.abs(bar)<=zeroTolerance){zero=true;break}if(bar>this.max+0.005||bar< -0.005)throw Error('Druck ausserhalb Freigabe');await pause(200)}
   if(!zero&&!interrupted)throw Error('Venten: Nulldruck nicht erreicht; extern entlasten');
  }finally{if(!this.io.readError){await this.stop();off=true}if(!off)throw Error('Regler-Aus nicht bestätigt; extern abschalten und entlasten')}
  return {bar,zeroReached:zero,controllerOff:off,ventComplete:false,interrupted};
 }
 async cleanup(){if(this.address===null||this.io.readError)return;await this.exchange('#(UNT)');await this.exchange('#(UNL)')}
}
// Read-only performance benchmark. Never changes pressure, controller mode,
// units, interrupt selection, baud rate or persistent settings.
function combinedReading(raw,reporting){
 const m=raw.trim().match(/^([+-]?\d+(?:\.\d+)?)(LOC|REM)R([01])S([0-3])D([0-2])(?:@([0-9A-F]{2}))?$/i);
 if(!m)throw Error('N0 Format nicht erkannt: '+raw);
 return {...reading(m[1]+(m[6]?'@'+m[6]:''),reporting),mode:m[2],range:m[3],scale:m[4],source:Number(m[5])};
}
function statistics(rows){
 const valid=rows.filter(r=>r.valid),sorted=valid.map(r=>r.ms).sort((a,b)=>a-b),percentile=p=>sorted.length?sorted[Math.ceil(p*sorted.length)-1]:null;
 const total=rows.reduce((s,r)=>s+r.ms,0);
 return {count:rows.length,valid:valid.length,invalid:rows.length-valid.length,validPct:rows.length?100*valid.length/rows.length:0,medianMs:percentile(.5),p95Ms:percentile(.95),minMs:sorted[0]??null,maxMs:sorted.at(-1)??null,validHz:total?valid.length*1000/total:0,eoc:valid.filter(r=>r.flags!==null&&(r.flags&32)).length,inLimitsFlags:valid.filter(r=>r.flags!==null&&(r.flags&8)).length};
}
async function benchmark(d,{rounds=5,abort=()=>false,onProgress=()=>{},report={}}={}){
 if(!d.identified||!Number.isInteger(rounds)||rounds<3||rounds>20)throw Error('DPI nicht bereit / ungültige Wiederholungszahl');
 const check=()=>{if(abort())throw Error('Performance-Test abgebrochen')};
 const safe=async()=>{const state=await d.controllerState(0),bar=await d.requirePressure(0,true);if(!state.includes('C0I')||Math.abs(bar)>0.005)throw Error('Test nur bei Regler aus und Druck nahe null');return {state,bar}};
 const talk=async()=>{check();try{return await d.exchange('#T'+d.address,'frame')}finally{if(!d.io.readError)await d.exchange('#(UNT)')}};
 const flagsCheck=x=>{if(x.flags!==null&&(x.flags&0xd3))throw Error('DPI Fehler @'+x.flags.toString(16));return x};
 const pressureResult=(raw,n)=>{const x=flagsCheck(n===0?combinedReading(raw,d.reporting):reading(raw,d.reporting));if(n===0&&x.source!==0)throw Error('N0 meldet nicht Ist-Druck');if(!Number.isFinite(x.value))throw Error('Druckwert nicht endlich');if(x.valid&&Math.abs(x.value)>0.005)throw Error('Druckfreiheit verloren');return {...x,raw}};
 const statusResult=raw=>{const m=raw.trim().match(/^([01])(?:@([0-9A-F]{2}))?$/i);if(!m)throw Error('N3 Format nicht erkannt: '+raw);const flags=m[2]?parseInt(m[2],16):null;return flagsCheck({raw,flags,valid:!(flags&4),inLimits:m[1]==='1'})};
 const waits=rounds>=20?[0,25,50,100,150,200,300,400,500,650,800,950,1200]:[0,100,250,500,950];
 const profiles=[{id:'current',label:'Referenz: Druck + In-Limits + Reglerstatus'},
  ...['both','d0','n1','none'].flatMap(selector=>waits.map(wait=>({id:selector+'-'+wait,label:({both:'D0 + N1',d0:'Nur D0',n1:'Nur N1',none:'Nur TALK'})[selector]+' · '+wait+' ms',selector,n:1,wait}))),
  ...[0,100,250].flatMap(wait=>[0,3].map(n=>({id:'notation-'+n+'-'+wait,label:'N'+n+' beibehalten · '+wait+' ms',selector:'none',n,wait}))),
  ...[0,100,250,500].map(wait=>({id:'switch-'+wait,label:'N1 ↔ N3 · '+wait+' ms',selector:'switch',n:1,wait})),
  ...[0,100,250].map(wait=>({id:'source-'+wait,label:'D1 → D0 · '+wait+' ms',selector:'source',n:1,wait}))
 ];
 Object.assign(report,{schema:'elmos-dpi520-performance-v2',rounds,profiles:[],commandTimings:[],startedAt:new Date().toISOString(),notes:['Keine Sollwert- oder Reglerbefehle. D0/D1 und N0–N8 wählen nur die Ausgabe.','EOC markiert neue Daten laut K163; mehrfach gesetztes Bit ist kein Beweis für mehrere Konversionen.','Keine automatische Freigabe für Druckbetrieb; physischer Druckwechsel und In-Limits müssen separat validiert werden.']});
 const original=d.exchange;let active='setup',restoreError=null;
 d.exchange=async function(cmd,...args){const t=performance.now();let ok=false;try{const result=await original.call(this,cmd,...args);ok=true;return result}finally{report.commandTimings.push({profile:active,cmd,ms:performance.now()-t,ok})}};
 function summarize(stage){stage.stats=statistics(stage.rows);stage.stats.flagCounts={};let prev=false,edges=0;for(const r of stage.rows){const key=r.flags==null?'omitted':r.flags.toString(16).padStart(2,'0');stage.stats.flagCounts[key]=(stage.stats.flagCounts[key]||0)+1;const e=r.valid&&r.flags!==null&&!!(r.flags&32);if(e&&!prev)edges++;prev=e}stage.stats.eocRisingEdges=edges;}
 async function runProfile(p,index,count,total){
  check();active=p.id;const stage={...p,expected:count,rows:[]};report.profiles.push(stage);await safe();
  if(p.id!=='current'){await d.cmd('D0');await d.exchange('N'+p.n);await pause(950)}
  for(let k=0;k<count;k++){
   check();onProgress({i:index,j:k,total,rounds:count,profile:p,report});
   const t=performance.now();let x,intermediate=null;
   if(p.id==='current'){const a=flagsCheck(await d.pressure(0,true)),s=statusResult(await d.stability(true)),state=await d.controllerState(0);if(a.valid&&Math.abs(a.value)>0.005)throw Error('Druckfreiheit verloren');x={...a,valid:a.valid&&s.valid,stability:s,state}}
   else {
    if(p.selector==='both'||p.selector==='d0')await d.cmd('D0');
    if(p.selector==='both'||p.selector==='n1')await d.exchange('N1');
    if(p.selector==='switch'){await d.exchange('N3');if(p.wait)await pause(p.wait);intermediate=statusResult(await talk());await d.exchange('N1')}
    if(p.selector==='source'){await d.cmd('D1');if(p.wait)await pause(p.wait);const set=flagsCheck(reading(await talk(),d.reporting));if(!Number.isFinite(set.value))throw Error('Sollwertformat');intermediate=set;await d.cmd('D0')}
    if(p.wait)await pause(p.wait);const raw=await talk();
    try{x=p.n===3?statusResult(raw):pressureResult(raw,p.n)}catch(e){if(p.n===0&&e.message.startsWith('N0 Format')){stage.rows.push({raw,valid:false,flags:null,ms:performance.now()-t,error:e.message});stage.unsupportedFormat=true;break}throw e}
   }
   stage.rows.push({...x,valid:x.valid&&(!intermediate||intermediate.valid),intermediate,ms:performance.now()-t,tMs:performance.now()});check();
  }
  summarize(stage);onProgress({i:index,j:count,total,rounds:count,profile:p,report});await safe();return stage;
 }
 try{
  await d.unit();report.before=await safe();report.unit='bar';report.address=d.address;
  // Read configured wait/rate and notation, without changing them.
  report.configuration={};for(const n of [7,8]){check();await d.exchange('N'+n);await pause(150);report.configuration['N'+n]=await talk()}
  const total=profiles.length+3;
  for(let i=0;i<profiles.length;i++)await runProfile(profiles[i],i,rounds,total);
  const candidates=report.profiles.filter(p=>p.n===1&&['both','d0','n1','none'].includes(p.selector)&&p.stats?.valid===rounds).sort((a,b)=>b.stats.validHz-a.stats.validHz).slice(0,3);
  report.candidates=candidates.map(p=>p.id);report.validation=[];
  for(const [k,p] of candidates.entries()){const count=rounds>=20?100:30;const result=await runProfile({id:'stress-'+p.id,label:'Dauertest · '+p.label,selector:p.selector,n:1,wait:p.wait},profiles.length+k,count,total);report.validation.push({candidate:p.id,count,valid:result.stats.valid,p95Ms:result.stats.p95Ms,validHz:result.stats.validHz,passed:result.stats.valid===count})}
  report.after=await safe();report.completed=true;report.commandSummary={};for(const cmd of new Set(report.commandTimings.map(x=>x.cmd))){const rows=report.commandTimings.filter(x=>x.cmd===cmd).map(x=>({ms:x.ms,valid:x.ok,flags:null}));report.commandSummary[cmd]=statistics(rows)}
 }catch(e){report.error=e.message;throw e}
 finally{
  active='restore';
  if(!d.io.readError)try{await d.cmd('D0');await d.controllerState(0);await d.exchange('N1')}catch(e){restoreError=e.message}
  else restoreError='Transportfehler – Zustand am Gerät prüfen';
  d.exchange=original;
  if(restoreError){report.restoreError=restoreError;report.completed=false}
  for(const p of report.profiles)if(!p.stats)summarize(p);
  report.finishedAt=new Date().toISOString();
 }
 return report;
}
const api={ReadOnly,checksum,payload,reading,combinedReading,statistics,benchmark};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ELMOS_DPI_ADDRESSED=Object.freeze(api);
})(typeof window==='undefined'?globalThis:window);