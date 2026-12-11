'use strict';
const SmartTroubleshooter=(function core(){
 const validUid=x=>/^[0-9A-F]{12}$/.test(x||'')&&(parseInt(x.slice(0,4),16)&0xFFF8)===0x0020&&!/^(?:0{8}|F{8})$/.test(x.slice(4));
 const fields=s=>Object.fromEntries([...s.matchAll(/\b([A-Z][A-Z0-9_]*)=([^\s]+)/g)].map(m=>[m[1],m[2]]));
 const hasError=s=>/^\s*!/m.test(s);
 const parseAccess=s=>{const line=s.split(/\r?\n/).find(x=>x.startsWith('# PLC ACCESS ADDR='));const f=fields(line||'');return !hasError(s)&&/^(6C|7C|6D|7D)$/.test(f.ADDR||'')&&/^[01]$/.test(f.RAM_RECOVERY||'')&&[25000,100000,125000,187500].includes(+f.BAUD)?{baud:+f.BAUD,addr:f.ADDR,ram:f.RAM_RECOVERY==='1'}:null};
 const parseDiag=s=>s.split(/\r?\n/).filter(x=>x.startsWith('# RX ')).map(x=>{const f=fields(x);return {rate:(+(x.match(/RX (\d+) kBd/)||[])[1]===187?187500:+(x.match(/RX (\d+) kBd/)||[])[1]*1000),addr:f.ADDR,level:+f.GPIO4,edges:+f.EDGES,result:f.RESULT,echo:f.ECHO,word:f.WORD}});
 const profiles=[[125000,1500,50,100,0,1,100,0,3],[125000,1500,50,1000,0,1,100,0,3],[100000,1000,100,1000,0,1,100,0,3],[187500,1000,50,1000,0,1,100,0,3],[125000,1500,25,1000,0,1,100,0,3],[125000,350,50,1000,0,1,100,0,3],[125000,1500,50,1000,0,0,100,0,3]];
 // Separate reference path: only programmer baud changes and CRC-protected register reads.
 const crc=(data,bits,width,seed,poly)=>{let c=seed;for(let k=0;k<bits;k++){const a=(c>>(width-1))&1,b=(data[Math.floor(k/8)]>>(7-k%8))&1;c=(c<<1)^((a^b)?poly:0);}return c&((1<<width)-1);};
 const hex=(v,n=2)=>v.toString(16).toUpperCase().padStart(n,'0');
 const header=(slave,reg)=>crc([slave|1,reg,0],20,4,0xF,3);
 const referenceRegisters=[0x38,0x52,0x50];
 const referenceFrame=(slave,reg)=>'PLC 02'+hex(slave|1)+hex(reg)+hex(header(slave,reg))+'.';
 const referenceFrames=[0x6C,0x7C].flatMap(slave=>referenceRegisters.map(reg=>referenceFrame(slave,reg)));
 const referenceCommandAllowed=cmd=>/^(?:\.VERSION|BRIDGE_INFO|BRIDGE_PING|NVM DISARM|PLC RX DIAG|PLC_BAUD (?:25000|100000))$/.test(cmd)||referenceFrames.includes(cmd);
 function referenceWord(raw,slave,reg){
  if(hasError(raw))return null;
  const line=raw.split(/\r?\n/).find(x=>/^[0-9A-F]{2} [0-9A-F]{2} [0-9A-F]{2}$/i.test(x.trim()));
  if(!line)return null;
  const [hi,lo,check]=line.trim().split(' ').map(x=>parseInt(x,16));
  return check===crc([reg,header(slave,reg),2,hi,lo],40,8,0xF3,7)?(hi<<8)|lo:null;
 }
 async function checkReference(io){
  const steps=[];
  for(const rate of [100000,25000]){
   const setup=await io.command('PLC_BAUD '+rate,3000);
   if(hasError(setup)||!setup.includes('# PLC BAUD')){io.note('Referenz: Baudrate nicht bestätigt',{rate});continue;}
   const diag=parseDiag(await io.command('PLC RX DIAG',6000));
   for(const slave of [0x6C,0x7C]){
    const ids=[];
    for(let repeat=0;repeat<3;repeat++){
     const words=[];
     for(const reg of referenceRegisters){const word=referenceWord(await io.command(referenceFrame(slave,reg),6000),slave,reg);if(word===null)break;words.push(word);}
     const uid=words.length===3&&(words[0]&0xFFF8)===0x0020&&((words[1]||words[2])!==0)&&!(words[1]===0xFFFF&&words[2]===0xFFFF)?words.map(w=>hex(w,4)).join(''):null;
     ids.push(uid);if(!uid)break;
    }
    const result={rate,addr:hex(slave),ids,diag};steps.push(result);io.note('Referenzsensor: reine Leseprüfung',result);
    if(ids.length===3&&validUid(ids[0])&&ids.every(x=>x===ids[0]))return {uid:ids[0],steps,classification:'read-only-reference-confirmed',readOnly:true};
   }
  }
  return {uid:null,steps,classification:'reference-not-readable-without-initialization',readOnly:true};
 }
 const identityRegisters=[0x38,0x52,0x50];
 const configRegisters=[0x00,0x02,0x04,0x06,0x08,0x0A,0x0C,0x0E,0x10,0x14,0x16,0x18,0x1A,0x1C,0x1E,0x2A,0x30,...Array.from({length:24},(_,i)=>0x6C+2*i),0x9C,0x9E,0xA0,0xA2,0xA4,0xA6,0xA8,0xAA];
 const decodeUid=words=>words.length===3&&(words[0]&0xFFF8)===0x0020&&(words[1]||words[2])&&!(words[1]===0xFFFF&&words[2]===0xFFFF)?words.map(w=>hex(w,4)).join(''):null;
 // Use the actual firmware-selected rate, never reset it to the requested
 // 25/100 kBd before reading a promoted 125/187.5 kBd connection.
 async function readUidCurrent(io,addr){
  const slave=parseInt(addr,16)&0xFE,words=[];
  for(const reg of identityRegisters){const w=referenceWord(await io.command(referenceFrame(slave,reg),6000),slave,reg);if(w===null)return null;words.push(w);}
  return decodeUid(words);
 }
 async function snapshot(io,access){
  if(!access?.uid||!access.addr)return {verified:false,reason:'identity missing'};
  const first=await readUidCurrent(io,access.addr);if(first!==access.uid)return {verified:false,reason:'UID before snapshot mismatch'};
  const slave=parseInt(access.addr,16)&0xFE,registers={};
  for(const reg of configRegisters)registers[hex(reg)]=referenceWord(await io.command(referenceFrame(slave,reg),6000),slave,reg);
  const last=await readUidCurrent(io,access.addr),verified=first===last&&first===access.uid;
  return {uid:verified?first:null,verified,complete:verified&&Object.values(registers).every(Number.isInteger),registers,baud:access.baud,addr:access.addr};
 }
 function parseElectrical(raw){
  const lines=String(raw||'').split(/\r?\n/),passive=[],probes=[],edges=[],cycles=[];
  let began=false,ended=false;
  for(const line of lines){
   if(line.startsWith('# ELECTRIC BEGIN '))began=true;
   if(line.startsWith('# ELECTRIC END '))ended=true;
   if(line.startsWith('# ELECTRIC PASSIVE '))passive.push(fields(line));
   if(line.startsWith('# ELECTRIC PROBE '))probes.push(fields(line));
   if(line.startsWith('# ELECTRIC EDGES '))edges.push(fields(line));
   if(line.startsWith('# ELECTRIC CYCLE '))cycles.push(fields(line));
  }
  const count=k=>probes.reduce((n,p)=>n+Number(p[k]||0),0);
  const valid=probes.length>0&&probes.every(p=>['TX_HI_EXPECT','TX_LO_EXPECT','TX_HI_SEEN','TX_LO_SEEN','TX_HI_MISS','TX_LO_MISS','RX_EDGES'].every(k=>/^\d+$/.test(p[k]||''))&&Number(p.TX_HI_EXPECT)+Number(p.TX_LO_EXPECT)===Number(p.TX_HI_SEEN)+Number(p.TX_LO_SEEN)&&Number(p.TX_HI_MISS)<=Number(p.TX_HI_EXPECT)&&Number(p.TX_LO_MISS)<=Number(p.TX_LO_EXPECT));
  const complete=began&&ended&&valid&&probes.length===8;
  const highMiss=count('TX_HI_MISS'),lowMiss=count('TX_LO_MISS'),rxEdges=count('RX_EDGES');
  const crc=probes.some(p=>p.LEGACY==='CRC_OK'||p.NATIVE==='CRC_OK');
  const decoderMismatch=probes.some(p=>p.LEGACY!==p.NATIVE||(p.LEGACY==='CRC_OK'&&p.LEGACY_WORD!==p.NATIVE_WORD));
  const classification=!complete?'incomplete':decoderMismatch?'decoder-disagreement':crc?'crc-valid-frame':highMiss===count('TX_HI_EXPECT')?'tx-high-not-observed':lowMiss===count('TX_LO_EXPECT')?'tx-low-not-observed':highMiss||lowMiss?'tx-readback-mismatch':rxEdges?'rx-edges-unverified':'tx-confirmed-no-rx';
  const message=({'incomplete':'Elektrische Diagnose unvollständig.','decoder-disagreement':'Empfangsdecoder liefern unterschiedliche Ergebnisse.','crc-valid-frame':'CRC-gültige Registerantwort; UID noch separat prüfen.','tx-high-not-observed':'Kein erwarteter HIGH-Pegel am GPIO-Eingang gesehen. Pin-Konfiguration, Leitung und mögliche Belastung prüfen.','tx-low-not-observed':'Kein erwarteter LOW-Pegel am GPIO-Eingang gesehen. Pin-Konfiguration und Leitung prüfen.','tx-readback-mismatch':'TX-Rücklesung weicht vom Sollpegel ab.','rx-edges-unverified':'Empfangsflanken vorhanden, noch keine gültige CRC-Antwort.','tx-confirmed-no-rx':'TX-Pegel am ESP32 bestätigt, aber keine Antwortflanken. Sensorversorgung, AODO und Startfenster prüfen.'})[classification];
  return {complete,classification,message,passive,probes,edges,cycles,highMiss,lowMiss,rxEdges,decoderMismatch,physicalVddVerified:false};
 }
 function signalEvidence(steps){
  const diag=steps.flatMap(s=>s.diag||[]),edges=diag.some(d=>d.edges>0),crc=diag.some(d=>d.result==='CRC_OK'),badCrc=diag.some(d=>/CRC/.test(d.result||'')&&d.result!=='CRC_OK'),zeroAfe=diag.some(d=>d.result==='CRC_OK'&&d.word==='0000');
  return {samples:diag.length,edges,crc,badCrc,zeroAfe,classification:zeroAfe?'valid-frame-zero-afe':crc?'valid-frame-identity-unconfirmed':badCrc?'crc-error':edges?'edges-unverified':diag.length?'no-response-edges':'no-rx-evidence'};
 }
 async function observe(io,{scan=false}={}){
  const steps=[];
  for(const rate of scan?[null,100000,25000]:[null]){
   if(rate!==null){const r=await io.command('PLC_BAUD '+rate,3000);if(hasError(r)||!r.includes('# PLC BAUD'))continue;}
   const diag=parseDiag(await io.command('PLC RX DIAG',6000));
   steps.push({mode:'read-only-observation',requested:rate,diag});
   for(const d of diag.filter(x=>x.result==='CRC_OK'&&/^(6C|7C|6D|7D)$/.test(x.addr||'')&&[25000,100000,125000,187500].includes(x.rate))){
    const ids=[];for(let i=0;i<3;i++)ids.push(await readUidCurrent(io,d.addr));
    if(ids[0]&&ids.every(x=>x===ids[0]))return {uid:ids[0],access:{uid:ids[0],addr:d.addr,baud:d.rate,ram:null,mode:'read-only-observation'},steps,signal:signalEvidence(steps),classification:'uid-confirmed-read-only'};
   }
  }
  return {uid:null,access:null,steps,signal:signalEvidence(steps),classification:'read-only-no-uid'};
 }
 function cookieAssessment(backup,snap){
  if(!backup?.verified||!backup?.integrity?.startup)return {classification:'nvm-not-verified',message:'Keine verifizierte NVM-Startkonfiguration verfügbar.'};
  const s=backup.integrity.startup,w=backup.reads[0].map(x=>parseInt(x,16)),r=snap?.verified?snap.registers:{};
  const pairs=[['CFG_EN','04',16],['CFG_SPI_I2C','06',17],['CFG_PADS0','08',18],['CFG_PADS1','0A',19],['CFG_PERIOD','0E',21]];
  const comparisons=pairs.map(([name,address,index])=>({name,address,index,nvm:hex(w[index],4),ram:Number.isInteger(r[address])?hex(r[address],4):null,different:Number.isInteger(r[address])?r[address]!==w[index]:null}));
  const ramPlc=Number.isInteger(r['06'])?!!(r['06']&4):null;
  const temporaryPlc=!s.permanent&&ramPlc===true;
  const analogMode=s.mode>=1&&s.mode<=3;
  let classification='stored-startup-valid',message='Gespeicherte Startkonfiguration plausibel; reale Start- und Analogfunktion separat prüfen.';
  if(!s.ok){classification='stored-startup-conflict';message='Gespeicherte One-Wire-Startkonfiguration enthält einen Konflikt: '+s.errors.join('; ');}
  else if(s.permanent&&analogMode){classification='permanent-plc-owns-aodo';message='Dauerhaftes PLC belegt AODO. Analogbetrieb nach Start ist damit nicht bestätigt.';}
  else if(temporaryPlc){classification='temporary-plc-after-cookie';message='NVM zeitbegrenztes Startfenster, RAM dauerhaftes PLC aktiv: temporäre Kommunikationsfreigabe, kein Nachweis für Analogausgang oder nächsten Kaltstart.';}
  else if(s.requiresCookie){classification='cookie-required';message='NVM erfordert die Magic-Cookie-Freigabe innerhalb des gespeicherten Startfensters.';}
  return {classification,message,startup:s,ramPlc,temporaryPlc,analogMode,comparisons,ramPeriod:Number.isInteger(r['0E'])?hex(r['0E'],4):null,physicalAnalogVerified:false};
 }
 function cookieMarkers(raw){return raw.split(/\r?\n/).filter(l=>/^# (PLC_(?:BROADCAST_START|SYNC_STAGE|R5_HANDOFF|ADAPTIVE_START|ADAPTIVE_EARLY|LAB_PROMOTE)|LAB RUN)/.test(l)).slice(0,100);}
 async function diagnose(io,{cold=false,reference=false,lab=false,expectedUid=null,forbiddenUid=null}={}){
  if(!cold)return observe(io,{scan:true});
  const steps=[];let access=null,uid=null,labEvidence=null,labTrials=[];
  const run=async(cmd,timeout)=>io.command(cmd,timeout);
  const check=async(rate,mode)=>{
   const setup=await run('PLC_BAUD '+rate,3000);
   if(hasError(setup)||!setup.includes('# PLC BAUD')){steps.push({requested:rate,mode,actual:null,diag:[],error:'baud-not-confirmed'});io.note('Baudrate nicht bestätigt',steps.at(-1));return null;}
   const raw=await run(mode,60000),a=parseAccess(raw);
   const diag=parseDiag(await run('PLC RX DIAG',6000));
   steps.push({requested:rate,mode,actual:a?.baud??null,cookieStages:cookieMarkers(raw),observedDiagnosticRates:[...new Set(diag.map(d=>d.rate).filter(Number.isFinite))],diag});
   io.note('Startversuch',steps.at(-1));
   if(!a)return null;
   const ids=[];
   for(let i=0;i<3;i++){if(a.baud===125000||a.baud===187500){ids.push(await readUidCurrent(io,a.addr));}else{const r=await run('PLC_UID '+a.baud,6000);const u=(r.match(/# E70311 UID=([0-9A-F]{12})/)||[])[1];ids.push(!hasError(r)&&validUid(u)?u:null);}}
   for(const id of ids.filter(Boolean)){if((expectedUid&&id!==expectedUid)||(forbiddenUid&&id===forbiddenUid))throw Error('Unerwartete Sensor-UID beim Start: '+id+'. Weitere Startversuche gestoppt.');}
   if(ids[0]&&ids.every(x=>x===ids[0]))return {...a,uid:ids[0],mode,cookieStages:cookieMarkers(raw)};
   io.note('UID nicht stabil',{ids});return null;
  };
  const normal='PLC START';
  for(const rate of [100000,25000]){access=await check(rate,normal);if(access)break}
  if(!access&&!reference&&cold){
   const edges=steps.flatMap(s=>s.diag).some(d=>d.edges>0);
   for(const rate of edges?[25000,100000]:[100000,25000]){access=await check(rate,'PLC RECOVER START');if(access)break}
   if(!access&&lab){
    const evidence=signalEvidence(steps);
    const order=evidence.badCrc||evidence.edges?[1,4,2,3,0,5,6]:[0,1,5,4,2,3,6];
    for(const i of order){const p=profiles[i];const raw=await run('PLC LAB RUN '+p.join(' '),45000);const h=fields(raw.split(/\r?\n/).find(x=>x.startsWith('# LAB RUN ID='))||'');
     if(h.ID&&h.NVM_WRITES!=='0')throw Error('Lab-Profil ohne bestätigte NVM-Schreibsicherheit.');
     if(validUid(h.UID)&&((expectedUid&&h.UID!==expectedUid)||(forbiddenUid&&h.UID===forbiddenUid)))throw Error('Unerwartete Sensor-UID im Lab-Profil.');
     const result={profile:p,header:h,oneTrialOnly:true};labTrials.push(result);io.note('Alternatives Magic-Cookie-Startprofil',result);
     if(h.ID&&/^\d+$/.test(h.ID))await run('PLC LAB META '+h.ID,15000);
     if(!hasError(raw)&&h.NVM_WRITES==='0'&&h.PASS==='1'&&h.IDENTITY==='1'&&h.LIVE==='5'&&validUid(h.UID)){labEvidence=result;break}
    }
    if(labEvidence){for(const rate of [100000,25000]){access=await check(rate,'PLC RECOVER START');if(access)break}}
   }
  }
  uid=access?.uid||null;
  return {access,uid,steps,labEvidence,labTrials,signal:signalEvidence(steps),classification:access?'uid-confirmed':labEvidence?'lab-only':steps.flatMap(s=>s.diag).some(d=>d.edges>0)?'edges-without-verified-uid':'no-verified-reply'};
 }
 async function studyCookieProfiles(io,uid,{repetitions=3}={}){
  if(!validUid(uid)||![1,3].includes(repetitions))throw Error('Magic-Cookie-Testparameter ungültig.');
  const rows=[];let wrongUid=false;
  for(const p of profiles){
   for(let i=0;i<repetitions;i++){
    if(io.cancelled?.())return {rows,cancelled:true,verified:false,wrongUid};
    const t=io.now?io.now():Date.now(),raw=await io.command('PLC LAB RUN '+p.join(' '),45000);
    const h=fields(raw.split(/\r?\n/).find(x=>x.startsWith('# LAB RUN ID='))||'');
    if(h.NVM_WRITES!=='0')throw Error('Lab-Profil ohne bestätigte NVM-Schreibsicherheit.');
    if(validUid(h.UID)&&h.UID!==uid){wrongUid=true;throw Error('Andere Sensor-UID im Magic-Cookie-Profil.');}
    const ok=!hasError(raw)&&h.PASS==='1'&&h.IDENTITY==='1'&&h.UID===uid&&h.LIVE==='5';
    const row={profile:p,repeat:i+1,ok,uid:h.UID||null,header:h,durationMs:Math.max(0,(io.now?io.now():Date.now())-t)};
    rows.push(row);io.note('Magic-Cookie-Profil '+rows.length+'/'+(profiles.length*repetitions),row);
   }
  }
  const ranked=profiles.map(p=>{const r=rows.filter(x=>x.profile===p),passed=r.filter(x=>x.ok).length;return {profile:p,passed,total:r.length,meanMs:Math.round(r.reduce((s,x)=>s+x.durationMs,0)/r.length)};}).sort((a,b)=>b.passed-a.passed||a.meanMs-b.meanMs);
  return {rows,ranked,bestObserved:ranked.find(x=>x.passed===repetitions)||null,verified:rows.length===profiles.length*repetitions,wrongUid,scope:'Vergleich am aktuellen Sensor; keine universelle Freigabe. Lab-Profil wird nicht dauerhaft gespeichert.'};
 }
 // Recovery-safe USB path: exact CM read opcodes only, no NVM ARM or programming.
 const cmReadFrame=(slave,index)=>{if(![0x6C,0x7C].includes(slave)||!Number.isInteger(index)||index<0||index>63)throw Error('Ungültiger NVM-Leseindex');const reg=0x4E,h=header(slave,reg),hi=0x4C,lo=index*2;return 'PLC 02'+hex(slave)+hex(reg)+hex(h)+hex(hi)+hex(lo)+hex(crc([reg,h,hi,lo],32,8,0xF3,7));};
 async function backupSingles(io,uid,addr){
  const slave=parseInt(addr,16)&0xFE,reads=[],order=[17,18,19,63,16,...Array.from({length:64},(_,i)=>i).filter(i=>![17,18,19,63,16].includes(i))];
  const pause=io.pause||((ms)=>new Promise(r=>setTimeout(r,ms)));
  const read=async reg=>{const word=referenceWord(await io.command(referenceFrame(slave,reg),3500),slave,reg);if(word===null)throw Error('PLC-Leseantwort ungültig: 0x'+hex(reg));return word;};
  if(!validUid(uid)||![0x6C,0x7C].includes(slave))throw Error('Ziel-UID oder Adresse ungültig');
  for(let pass=0;pass<2;pass++){
   const words=Array(64).fill(null);reads.push(words);
   for(const i of order){
    await pause(25);
    if(await readUidCurrent(io,addr)!==uid)throw Error('UID vor NVM-Lesung geändert');
    if((await read(0x46))&7)throw Error('CM beschäftigt');
    const reply=await io.command(cmReadFrame(slave,i),3500);
    if(hasError(reply)||!/^# PLC FRAME SENT\r?$/m.test(reply))throw Error('CM-Lesebefehl nicht bestätigt');
    await pause(12);let idle=0;
    for(let n=0;n<20&&idle<2;n++){idle=(await read(0x46))&7?0:idle+1;if(idle<2)await pause(15);}
    if(idle<2)throw Error('CM-Lesebefehl nicht abgeschlossen');
    const value=await read(0x48);
    if(await readUidCurrent(io,addr)!==uid)throw Error('UID nach NVM-Lesung geändert');
    words[i]=hex(value,4);io.note('NVM-Einzelwort bestätigt',{pass:pass+1,index:i,word:words[i],uid});
   }
   io.note('NVM gelesen',{pass:pass+1,words});
  }
  return {verified:reads[0].every((x,i)=>x===reads[1][i]),reads,scope:'64 Einzelwörter zweimal gelesen; UID vor/nach jedem Wort, PLC CRC8 je Frame; NVM CRC separat'};
 }
 async function backup(io,uid){
  const reads=[];
  for(let pass=0;pass<2;pass++){
   const words=[];
   for(let i=0;i<64;i+=8){
    const r=await io.command('NVM READ BLOCK '+i+' 8',20000);
    const f=fields(r.split(/\r?\n/).find(x=>x.startsWith('# NVM READ BLOCK '))||'');
    if(hasError(r)||+f.START!==i||+f.COUNT!==8||f.UID!==uid||!/^[0-9A-F]{4}(,[0-9A-F]{4}){7}$/.test(f.WORDS||'')){io.note('NVM-Lesefehler',{pass,i,words});return {verified:false,reads,partial:words};}
    words.push(...f.WORDS.split(','));
   }reads.push(words);io.note('NVM gelesen',{pass:pass+1,words});
  }
  return {verified:reads[0].every((x,i)=>x===reads[1][i]),reads,scope:'64 Wörter zweimal gelesen, UID je Block geprüft; CRC8/CRC16 werden separat im Kalibrator geprüft'};
 }
 return {validUid,parseAccess,parseDiag,parseElectrical,diagnose,backup,backupSingles,cmReadFrame,profiles,checkReference,referenceCommandAllowed,referenceFrame,referenceWord,readUidCurrent,snapshot,observe,signalEvidence,cookieAssessment,studyCookieProfiles};
})();
if(typeof module==='object')module.exports=SmartTroubleshooter;else window.SmartTroubleshooter=SmartTroubleshooter;
