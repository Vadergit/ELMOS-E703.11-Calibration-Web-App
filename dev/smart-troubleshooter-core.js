'use strict';
const SmartTroubleshooter=(function core(){
 const validUid=x=>/^[0-9A-F]{12}$/.test(x||'')&&!/^(?:0{12}|F{12})$/.test(x);
 const fields=s=>Object.fromEntries([...s.matchAll(/\b([A-Z][A-Z0-9_]*)=([^\s]+)/g)].map(m=>[m[1],m[2]]));
 const hasError=s=>/^!/m.test(s);
 const parseAccess=s=>{const line=s.split(/\r?\n/).find(x=>x.startsWith('# PLC ACCESS ADDR='));const f=fields(line||'');return !hasError(s)&&/^(6C|7C|6D|7D)$/.test(f.ADDR||'')&&[25000,100000].includes(+f.BAUD)?{baud:+f.BAUD,addr:f.ADDR,ram:f.RAM_RECOVERY==='1'}:null};
 const parseDiag=s=>s.split(/\r?\n/).filter(x=>x.startsWith('# RX ')).map(x=>{const f=fields(x);return {rate:+(x.match(/RX (\d+) kBd/)||[])[1]*1000,addr:f.ADDR,level:+f.GPIO4,edges:+f.EDGES,result:f.RESULT,echo:f.ECHO,word:f.WORD}});
 const profiles=[[125000,1500,50,100,0,1,100,0,3],[125000,1500,50,1000,0,1,100,0,3],[100000,1000,100,1000,0,1,100,0,3],[187500,1000,50,1000,0,1,100,0,3]];
 async function diagnose(io,{cold=false,reference=false,lab=false}={}){
  const steps=[];let access=null,uid=null,labEvidence=null;
  const run=async(cmd,timeout)=>io.command(cmd,timeout);
  const check=async(rate,mode)=>{
   await run('PLC_BAUD '+rate,3000);
   const raw=await run(mode,30000),a=parseAccess(raw);
   const diag=parseDiag(await run('PLC RX DIAG',6000));
   steps.push({requested:rate,mode,actual:a?.baud??null,observedDiagnosticRates:[...new Set(diag.map(d=>d.rate).filter(Number.isFinite))],diag});
   io.note('Startversuch',steps.at(-1));
   if(!a)return null;
   const ids=[];
   for(let i=0;i<3;i++){const r=await run('PLC_UID '+a.baud,6000);const u=(r.match(/# E70311 UID=([0-9A-F]{12})/)||[])[1];ids.push(!hasError(r)&&validUid(u)?u:null);}
   if(ids[0]&&ids.every(x=>x===ids[0]))return {...a,uid:ids[0],mode};
   io.note('UID nicht stabil',{ids});return null;
  };
  const normal=cold?'PLC START':'PLC ACCESS';
  for(const rate of [100000,25000]){access=await check(rate,normal);if(access)break}
  if(!access&&!reference&&cold){
   const edges=steps.flatMap(s=>s.diag).some(d=>d.edges>0);
   for(const rate of edges?[25000,100000]:[100000,25000]){access=await check(rate,'PLC RECOVER START');if(access)break}
   if(!access&&lab){
    for(const p of profiles){const raw=await run('PLC LAB RUN '+p.join(' '),45000);const h=fields(raw.split(/\r?\n/).find(x=>x.startsWith('# LAB RUN ID='))||'');
     const result={profile:p,header:h};io.note('Alternatives Startprofil',result);
     if(h.ID&&/^\d+$/.test(h.ID))await run('PLC LAB META '+h.ID,15000);
     if(!hasError(raw)&&h.NVM_WRITES==='0'&&h.PASS==='1'&&h.IDENTITY==='1'&&h.LIVE==='5'&&validUid(h.UID)){labEvidence=result;break}
    }
    if(labEvidence){for(const rate of [100000,25000]){access=await check(rate,'PLC RECOVER START');if(access)break}}
   }
  }
  uid=access?.uid||null;
  return {access,uid,steps,labEvidence,classification:access?'uid-confirmed':labEvidence?'lab-only':steps.flatMap(s=>s.diag).some(d=>d.edges>0)?'edges-without-verified-uid':'no-verified-reply'};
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
  return {verified:reads[0].every((x,i)=>x===reads[1][i]),reads,scope:'64 Wörter zweimal identisch und UID je Block geprüft; keine unabhängige Image-CRC-Prüfung'};
 }
 return {validUid,parseAccess,parseDiag,diagnose,backup,profiles};
})();
if(typeof module==='object')module.exports=SmartTroubleshooter;else window.SmartTroubleshooter=SmartTroubleshooter;
