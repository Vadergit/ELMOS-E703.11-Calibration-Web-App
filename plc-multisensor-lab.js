'use strict';
const ELMOSMultiSensorCore=(function makeCore(){
  const fields=['baud','startUs','gapUs','offMs','form','ram','holdMs','tap','strategy','readGapUsOptional'];
  const standard=[100000,500,50,100,0,0,0,0,5];
  const reference=[125000,1500,50,100,0,0,4,0,0];
  const rates=[100000,125000,187500];
  const key=p=>p.join(' ');
  function valid(p){return Array.isArray(p)&&(p.length===9||(p.length===10&&p[8]!==5&&p[9]>=0&&p[9]<=3500))&&p.every(Number.isInteger)&&rates.includes(p[0])&&p[1]>=100&&p[1]<=2000&&p[2]>=25&&p[2]<=400&&p[3]>=100&&p[3]<=8000&&p[4]>=0&&p[4]<=2&&p[5]>=0&&p[5]<=1&&p[6]>=0&&p[6]<=1000&&p[7]>=0&&p[7]<=1&&p[8]>=0&&p[8]<=5}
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
    const timing=line(raw,'# LAB TIMING ');const actualTiming=timing?Object.fromEntries([...timing.matchAll(/([A-Z_]+)=([^\s]+)/g)].map(m=>[m[1],m[2]])):null;if(p.length===10&&(!actualTiming||Number(actualTiming.READ_GAP_US)!==p[9]))throw Error('Lesetiming nicht bestätigt');
    return {id,edges,frames,reads,fields:f,wall,actualTiming,uid:f.IDENTITY==='1'?f.UID:null,firmwarePass:f.PASS==='1',powerCount:integer(wall.POWER_COUNT),live:integer(f.LIVE)};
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
  function command(p){if(!valid(p))throw Error('Profil ausserhalb Firmware-Grenzen');return (p.length===10?'PLC LAB RUNX ':'PLC LAB RUN ')+key(p)}
  function automaticPlan(seed){
    // Identical coverage on every DUT, randomized order; standard control every 12 profiles.
    const base=[...new Map([...profiles('deep',true,false),...profiles('screen',true,false),...profiles('cold',true,false)].map(p=>[key(p),p])).values()];
    let state=seed>>>0;for(let i=base.length-1;i>0;i--){state=(Math.imul(1664525,state)+1013904223)>>>0;const j=Math.floor(state/4294967296*(i+1));[base[i],base[j]]=[base[j],base[i]]}
    const out=[{p:standard.slice(),rep:1,control:true}];base.forEach((p,i)=>{out.push({p:p.slice(),rep:1,control:false});if((i+1)%12===0)out.push({p:standard.slice(),rep:1,control:true})});out.push({p:standard.slice(),rep:1,control:true});return out;
  }
  const candidate=[100000,750,50,100,0,1,0,0,3];
  const favorite=[100000,750,50,100,0,1,0,0,1];
  const sentinels=[favorite,candidate,[100000,750,50,500,0,1,0,0,3],[100000,1000,400,100,0,1,4,0,0],[100000,350,250,100,0,1,4,0,0],[125000,1500,50,100,0,1,0,0,4],[125000,1500,50,100,0,1,4,0,0],[187500,1500,50,100,0,1,4,0,0],[100000,750,50,100,0,0,0,0,1],[125000,1500,50,100,0,0,4,0,0]];
  function shuffle(items,seed){let s=seed>>>0;const out=items.slice();for(let i=out.length-1;i>0;i--){s=(Math.imul(1664525,s)+1013904223)>>>0;const j=Math.floor(s/4294967296*(i+1));[out[i],out[j]]=[out[j],out[i]]}return out}
  function fullPlan(seed){
    const out=[];for(let rep=1;rep<=30;rep++){out.push({p:standard.slice(),rep,control:true,phase:'host-start'},{p:standard.slice(),rep,control:true,phase:'baseline'});if(rep<=5)for(const p of shuffle(sentinels,seed+rep))out.push({p:p.slice(),rep,control:false,phase:'screen'})}
    // Include the observed addressed recovery candidate before the wide fallback.
    for(let rep=1;rep<=5;rep++)for(const p of [[125000,1500,400,100,1,1,4,0,0],[125000,1500,400,100,1,1,4,0,0,1000]])out.push({p,rep,control:false,phase:'screen'});
    return out;
  }
  const bestProfile=[100000,350,250,100,0,1,4,0,0,3500];
  function focusedPlan(seed){
    const out=[];
    for(let rep=1;rep<=30;rep++){
      out.push({p:standard.slice(),rep,control:true,phase:'host-start'},{p:bestProfile.slice(),rep,control:false,phase:'confirmation'});
      if(rep<=5)for(const p of shuffle([[...bestProfile.slice(0,9),2000],[...favorite,3500],[100000,750,50,500,0,1,0,0,3,3500]],seed+rep))out.push({p,rep,control:false,phase:'screen'});
    }
    out.push({p:standard.slice(),rep:1,control:true,phase:'host-soak',durationSec:60},{p:bestProfile.slice(),rep:1,control:false,phase:'soak',durationSec:180});
    for(const sec of [10,30,60])out.push({p:standard.slice(),rep:1,control:true,phase:'host-idle',idleSec:sec},{p:bestProfile.slice(),rep:1,control:false,phase:'idle',idleSec:sec});
    return out;
  }
  function refinementPlan(run){
    const seen=new Set(run.attempts.map(x=>key(x.profile))),base=[];
    const ranked=rankProfiles([run]).slice(0,3).map(g=>g.p);
    if(!ranked.length)return automaticPlan(run.seed).filter(x=>!x.control&&!seen.has(key(x.p))).map(x=>({...x,phase:'fallback-wide'}));
    const add=p=>{if(valid(p)&&!seen.has(key(p))){seen.add(key(p));base.push(p)}};
    for(const p of [favorite,...ranked]){for(const d of [-250,-150,-100,100,150,250]){let q=p.slice();q[1]+=d;add(q)}for(const gap of [25,50,75,100,150,250,400]){let q=p.slice();q[2]=gap;add(q)}for(const off of [100,250,500,1000]){let q=p.slice();q[3]=off;add(q)}}
    for(const t of [500,650,750,850,1000])for(const g of [25,50,75,100,150]){const q=favorite.slice();q[1]=t;q[2]=g;add(q)}
    for(const p of [favorite,...ranked])if(p[8]!==5)for(const g of [500,750,1000,1250,1500,2000,3500])add([...p.slice(0,9),g]);
    return shuffle(base,run.seed).map(p=>({p,rep:1,control:false,phase:'refinement'}));
  }
  function diagnose(a){
    if(['USB_ERROR','INCOMPLETE_TRANSPORT'].includes(a.outcome))return 'TRANSPORT_ERROR';if(a.outcome.startsWith('HOST_')||a.outcome.startsWith('LIVE_')||a.outcome.startsWith('IDLE_'))return a.outcome;
    const h=a.head;if(!h)return 'NO_EVIDENCE';
    if(['UID_CHANGED','NO_POWER_EVENT','UNEXPECTED_POWER_COUNT','INCONSISTENT_PASS'].includes(a.outcome))return a.outcome;
    const rows=(a.meta?.reads||[]).filter(l=>l.endsWith(' CRC_OK')).map(l=>l.split(/\s+/));
    const afe=rows.filter(r=>r[6]==='1C'),adc=rows.filter(r=>r[6]==='2A');
    if(h.uid&&h.live===5&&afe.length===5&&adc.length===5&&afe.every(r=>r[7]==='0000')&&adc.every(r=>r[7]==='0000'))return 'BLANK_EVIDENCE';
    if(h.fields.OVERFLOW!=='0'||h.fields.FRAME_OVERFLOW!=='0')return 'DIAG_OVERFLOW';
    if(a.outcome==='PASS')return 'VERIFIED';
    if(h.fields.FIRST==='0'&&h.uid&&h.live===5)return 'EARLY_READ_FAIL';
    if(h.fields.FIRST==='1'&&h.fields.LATE==='0')return 'CONNECTION_LOST';
    if(h.uid&&h.live<5)return 'LIVE_UNSTABLE';
    if(!rows.length)return 'NO_CONNECTION';
    return 'PARTIAL';
  }
  function crc32(s){let c=0xffffffff;for(let i=0;i<s.length;i++){c^=s.charCodeAt(i);for(let b=0;b<8;b++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0}
  function parsePage(raw,id,offset,total){
    const h=/# LAB META PAGE (\d+) (\d+) (\d+) (\d+)/.exec(raw),crc=/# LAB META CRC ([A-F0-9]{8})/.exec(raw);
    const rows=raw.split(/\r?\n/).filter(x=>/^# [FWR] /.test(x));const end=Math.min(offset+4,total);
    if(!h||!crc||!raw.includes('# LAB META PAGE END')||+h[1]!==id||+h[2]!==offset||+h[3]!==end||+h[4]!==total||rows.length!==end-offset||crc32(rows.join('\n')+(rows.length?'\n':''))!==parseInt(crc[1],16))throw Error('META-Seite ungültig (ID/Offset/CRC)');
    return rows;
  }
  function rankProfiles(runs){
    const all=new Map();
    for(const run of runs){
      const per=new Map();
      for(const a of run.attempts||[]){
        if(a.control||(a.phase==='soak'||a.phase==='idle')||!valid(a.profile)||!['PASS','FAIL'].includes(a.outcome))continue;
        const k=key(a.profile),g=per.get(k)||{p:a.profile.slice(),ok:0,bad:0};g[a.outcome==='PASS'?'ok':'bad']++;per.set(k,g);
      }
      for(const [k,g] of per){const t=all.get(k)||{p:g.p,ok:0,bad:0,runs:0,allPassRuns:0,uids:[],failedUids:[]};t.ok+=g.ok;t.bad+=g.bad;t.runs++;if(g.bad===0)t.allPassRuns++;if(run.uid&&g.ok&&!t.uids.includes(run.uid))t.uids.push(run.uid);if(run.uid&&g.bad&&!t.failedUids.includes(run.uid))t.failedUids.push(run.uid);all.set(k,t)}
    }
    const known=[...new Set(runs.map(r=>r.uid).filter(Boolean))];for(const t of all.values()){t.knownUids=known.length;t.testedUids=new Set([...t.uids,...t.failedUids]).size;t.allKnownUidsPassed=known.length>0&&t.uids.length===known.length&&t.failedUids.length===0;}
    return [...all.values()].filter(x=>x.ok>0).sort((a,b)=>(b.uids.length-b.failedUids.length)-(a.uids.length-a.failedUids.length)||b.allPassRuns-a.allPassRuns||b.ok/(b.ok+b.bad)-a.ok/(a.ok+a.bad)||b.ok-a.ok||key(a.p).localeCompare(key(b.p)));
  }
  function confirmationPlan(run,allRuns){
    const bases=[favorite,[100000,750,50,500,0,1,0,0,3],[100000,350,250,100,0,1,4,0,0],[125000,1500,50,100,0,1,0,0,4]];
    const fixed=bases.flatMap(p=>[500,1000,1500,2000,3500].map(g=>[...p,g]));
    const out=[];for(let rep=1;rep<=5;rep++)for(const p of shuffle(fixed,run.seed+rep))out.push({p:p.slice(),rep,control:false,phase:'confirmation'});return out;
  }
  function soakPlan(run){
    const ranked=rankProfiles([run]).filter(x=>x.ok>=3).sort((a,b)=>Number(b.bad===0)-Number(a.bad===0)||b.ok/(b.ok+b.bad)-a.ok/(a.ok+a.bad)||b.ok-a.ok);
    if(!ranked.length){const one=rankProfiles([run])[0];return one?[{p:one.p.slice(),rep:1,control:false,phase:'soak',limitedEvidence:true}]:[]}
    const chosen=[],add=g=>{if(g&&!chosen.some(p=>key(p)===key(g.p)))chosen.push(g.p)};
    add(ranked[0]);for(const gap of [1000,3500])add(ranked.find(g=>g.p[9]===gap&&g.bad===0)||ranked.find(g=>g.p[9]===gap));
    for(const g of ranked)if(chosen.length<3)add(g);
    return [...chosen.slice(0,3).map(p=>({p:p.slice(),rep:1,control:false,phase:'soak'})),{p:chosen[0].slice(),rep:1,control:false,phase:'idle'}];
  }
  function parseHost(raw,startRaw){
    const l=line(raw,'# LAB HOSTCHECK ');if(!l)throw Error('HOSTCHECK-Antwort fehlt');
    const f=pairs(l);if(f.NVM_WRITES!=='0'||!['0','1'].includes(f.NORMAL)||!['0','1'].includes(f.BLANK)||!['0','1'].includes(f.UID_OK)||f.NORMAL==='1'&&f.BLANK==='1')throw Error('HOSTCHECK inkonsistent');
    const uid=f.UID_OK==='1'&&/^[0-9A-F]{12}$/.test(f.UID)&&!/^0{12}$|^F{12}$/.test(f.UID)?f.UID:null;
    const normal=!!uid&&f.NORMAL==='1'&&/^# PLC ACCESS ADDR=/m.test(startRaw);
    const blank=!!uid&&f.BLANK==='1'&&startRaw.includes('# PLC_BLANK_AFE CRC_OK')&&f.AFE==='0000'&&f.ADC==='0000';
    return {uid,fields:f,outcome:normal?'HOST_PASS':blank?'HOST_BLANK':'HOST_FAIL'};
  }
  function parseLive(raw,id,uid,count){const l=line(raw,'# LAB LIVE ID=');if(!l)throw Error('LIVE-Antwort fehlt');const f=pairs(l);
    if(integer(f.ID)!==id||integer(f.COUNT)!==count||f.NVM_WRITES!=='0'||!['0','1'].includes(f.UID_OK)||!Number.isInteger(integer(f.OK))||!Number.isInteger(integer(f.BAD)))throw Error('LIVE-Antwort unvollständig');
    if(f.UID_OK==='1'&&(f.UID!==uid||integer(f.OK)+integer(f.BAD)!==count))throw Error('LIVE-Identität oder Zähler inkonsistent');
    const recovered=integer(f.RECOVERED),retryBad=integer(f.RETRY_BAD);if(!Number.isInteger(recovered)||!Number.isInteger(retryBad)||recovered+retryBad!==integer(f.BAD))throw Error('LIVE-Retry-Zähler inkonsistent');return {id,uid:f.UID,uidOk:f.UID_OK==='1',ok:integer(f.OK),bad:integer(f.BAD),recovered,retryBad,count};
  }
  function parseLiveRC4(raw,id,uid,count){
    const r=parseLive(raw,id,uid,count),f=pairs(line(raw,'# LAB LIVE ID='));
    for(const k of ['UID_CHANGED','BEFORE_VALID','AFTER_VALID'])if(!['0','1'].includes(f[k]))throw Error('LIVE-UID-Diagnose fehlt');
    for(const k of ['CRC_ERRORS','NO_FRAME','CFG_ERRORS'])if(!Number.isInteger(integer(f[k]))||integer(f[k])<0||integer(f[k])>3*count)throw Error('LIVE-Fehlerzähler ungültig');
    if(r.ok<0||r.bad<0||r.recovered<0||r.retryBad<0||r.ok+r.bad>count||r.uidOk&&(f.UID_CHANGED!=='0'||f.BEFORE_VALID!=='1'||f.AFTER_VALID!=='1'))throw Error('LIVE-Diagnose inkonsistent');
    return {...r,uidChanged:f.UID_CHANGED==='1',beforeValid:f.BEFORE_VALID==='1',afterValid:f.AFTER_VALID==='1',crcErrors:integer(f.CRC_ERRORS),noFrame:integer(f.NO_FRAME),cfgErrors:integer(f.CFG_ERRORS)};
  }
  function nextSlot(run){
    if(Number.isInteger(run.nextPlanIndex))return Math.max(0,Math.min(run.plan.length,run.nextPlanIndex));
    const last=run.attempts?.at(-1);return Math.min(run.plan.length,Math.max(0,(run.attempts?.length||0)-(last?.outcome==='USB_ERROR'?1:0)));
  }
  function retryable(outcome){return ['USB_ERROR','INCOMPLETE_TRANSPORT'].includes(outcome)}
  return {fields,standard,reference,profiles,plan,automaticPlan,fullPlan,focusedPlan,bestProfile,refinementPlan,soakPlan,parseHost,parseLive,parseLiveRC4,diagnose,crc32,parsePage,favorite,rankProfiles,confirmationPlan,candidate,nextSlot,retryable,valid,parseRun,parseMeta,classify,parseBlock,command,key};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOSMultiSensorCore;
if(typeof document!=='undefined')(function browserMain(C){
 const $=id=>document.getElementById(id), now=()=>new Date().toISOString();
 const version='1.6.0',storageKey='active',enc=new TextEncoder();let dec=new TextDecoder(),port=null,reader=null,writer=null,pending=null,buffer='',busy=false,connecting=false,stop=false,broken=false,finished=false,device=null,db=null,active=null,saveError=false,restoring=true,finishRequested=false,flashing=false,flashPreparing=false,traceTarget=null,lastPort=null;
 let report={schema:'ELMOS-PLC-MULTISENSOR-v1',toolVersion:version,createdAt:now(),sessionId:crypto.randomUUID(),profileFields:C.fields,powerMeasurement:'GPIO10 command evidence only; no measured VDD',nvmPolicy:'No NVM programming commands. Volatile startup/RAM writes and resets are permitted.',runs:[],connections:[],events:[]};
 const status=s=>{$('status').textContent=s};
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 function withTimeout(p,ms,msg){let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(msg)),ms)})]).finally(()=>clearTimeout(timer))}
 function log(type,data={}){const event={at:now(),type,...data};(traceTarget||report.events).push(event);return event}
 const paused=()=>{const r=report.runs.at(-1);return r?.status==='pausiert'?r:null};
 const critical=a=>['UID_CHANGED','NO_POWER_EVENT','UNEXPECTED_POWER_COUNT','INCONSISTENT_PASS'].includes(a?.outcome);
 function syncInfo(){return port?.getInfo?.()||null}
 function controls(){
  const locked=restoring||busy||connecting||flashing,p=paused();
  $('start').hidden=busy||finished||flashing;$('start').disabled=locked;
  $('start').textContent=connecting?'ESP32 verbinden …':p?'Gleichen Sensor fortsetzen':report.runs.length?'Nächsten Sensor testen':'Test starten';
  $('stop').hidden=!busy;$('stop').disabled=!busy||stop;
  $('download').hidden=!report.runs.length||busy||flashing;$('download').disabled=locked;
  $('new').hidden=!finished||flashing;$('new').disabled=locked;
  $('skip').hidden=!p||busy||finished||flashing;$('skip').disabled=locked;
  $('flashPrepare').disabled=locked||!!p;$('flashDone').disabled=!flashing||flashPreparing;$('flashPanel').hidden=!flashing;
  $('prompt').textContent=finished?'Serie abgeschlossen – JSON erneut laden oder neue Serie starten.':busy?'Sensor angeschlossen lassen – Test läuft.':p?'Test pausiert – gleichen Sensor angeschlossen lassen.':report.runs.length?'Nächsten Sensor oder Print anschliessen.':'Sensor anschliessen und Test starten.';
  $('preview').textContent='30 PLC START mit Live-Prüfung · 30 Recovery-Starts · 15 Vergleichsstarts · Dauer- und Leerlauftests';
 }
 function cell(tr,v){const td=document.createElement('td');td.textContent=String(v??'–');tr.append(td)}
 function render(){
  let count=0,pass=0,fail=0,incomplete=0,hostOk=0,hostBlank=0,hostFail=0,soakOk=0,soakTotal=0,idleOk=0,idleTotal=0;const uids=new Set(),body=$('runs');body.replaceChildren();
  for(const run of report.runs){const a=run.attempts||[],ok=a.filter(t=>t.outcome==='PASS').length,bad=a.filter(t=>t.outcome==='FAIL').length;count+=a.length;pass+=ok;fail+=bad;incomplete+=a.length-ok-bad;if(run.uid)uids.add(run.uid);hostOk+=a.filter(t=>t.phase==='host-start'&&t.outcome==='HOST_PASS').length;hostBlank+=a.filter(t=>t.phase==='host-start'&&t.outcome==='HOST_BLANK').length;hostFail+=a.filter(t=>t.phase==='host-start'&&!['HOST_PASS','HOST_BLANK','USB_ERROR','INCOMPLETE_TRANSPORT'].includes(t.outcome)).length;soakOk+=a.filter(t=>['soak','host-soak'].includes(t.phase)&&['LIVE_PASS','HOST_LIVE_PASS'].includes(t.outcome)).length;soakTotal+=a.filter(t=>['soak','host-soak'].includes(t.phase)).length;idleOk+=a.filter(t=>['idle','host-idle'].includes(t.phase)&&['IDLE_PASS','HOST_IDLE_PASS'].includes(t.outcome)).length;idleTotal+=a.filter(t=>['idle','host-idle'].includes(t.phase)).length;
   const tr=document.createElement('tr');[run.number,run.uid||'nicht erkannt',C.nextSlot(run)+'/'+run.plan.length,ok,bad,a.length-ok-bad,run.status].forEach(v=>cell(tr,v));body.append(tr);
  }
  $('kRuns').textContent=report.runs.length;$('kUids').textContent=uids.size;$('kTotal').textContent=count;$('kPass').textContent=pass;$('kFail').textContent=fail;$('kOther').textContent=incomplete;$('specialSummary').textContent='PLC START: '+hostOk+' OK · '+hostBlank+' blank erkannt · '+hostFail+' Fehler | Dauer: '+soakOk+'/'+soakTotal+' | Leerlauf: '+idleOk+'/'+idleTotal;
  const run=active||report.runs.at(-1);if(!run){$('results').replaceChildren();$('window').replaceChildren();$('best').replaceChildren();$('progress').max=1;$('progress').value=0;$('progressText').textContent='0 / 0';return}
  $('progress').max=Math.max(1,run.plan.length);$('progress').value=C.nextSlot(run);$('progressText').textContent=C.nextSlot(run)+' / '+run.plan.length+' Profile · '+run.attempts.length+' protokollierte Versuche';
  const rows=$('results');rows.replaceChildren();for(const a of run.attempts.slice(-100).reverse()){const tr=document.createElement('tr');tr.dataset.result=a.outcome;[a.index,a.phase?.startsWith('host-')?a.phase+' · PLC START':a.control?'Referenz':a.phase==='soak'||a.phase==='idle'?a.phase+' · '+C.key(a.profile):C.key(a.profile),a.outcome,a.head?.uid||a.host?.uid||'–',a.head?a.head.fields.FIRST+'/'+a.head.fields.LATE:'–',a.head?.live,a.head?.powerCount,(a.diagnosis||C.diagnose(a))+(a.error?' · '+a.error:''),Math.round(a.durationMs||0)].forEach(v=>cell(tr,v));rows.append(tr)}
  const groups=new Map();for(const a of run.attempts){if(a.control||a.phase==='soak'||a.phase==='idle'||a.profile[8]!==0||a.profile[4]!==0||a.profile[3]!==100||a.profile[6]!==4)continue;const k=a.profile.slice(0,3).join('/')+' · RAM '+a.profile[5]+' · Read '+(a.profile[9]??'default');const g=groups.get(k)||{p:a.profile,n:0,ok:0,bad:0,other:0};g.n++;if(a.outcome==='PASS')g.ok++;else if(a.outcome==='FAIL')g.bad++;else g.other++;groups.set(k,g)}
  const best=$('best');best.replaceChildren();for(const g of C.rankProfiles(report.runs.filter(r=>r.toolVersion===run.toolVersion&&r.device?.firmware===run.device?.firmware)).slice(0,12)){const tr=document.createElement('tr');[C.key(g.p),g.ok,g.bad,g.runs,g.allPassRuns,g.uids.length,g.failedUids.length,g.testedUids+'/'+g.knownUids].forEach(v=>cell(tr,v));best.append(tr)}
  const win=$('window');win.replaceChildren();for(const g of [...groups.values()].sort((a,b)=>a.p[5]-b.p[5]||a.p[0]-b.p[0]||a.p[1]-b.p[1]||a.p[2]-b.p[2])){const tr=document.createElement('tr');tr.dataset.result=g.other?'INCOMPLETE':g.ok===g.n?'PASS':g.bad===g.n?'FAIL':'MIXED';[g.p[0],g.p[1],g.p[2],g.p[9]??'Standard',g.p[5],g.ok,g.bad,g.other,g.n].forEach(v=>cell(tr,v));win.append(tr)}
 }
 function openDb(){return new Promise((resolve,reject)=>{const r=indexedDB.open('ELMOS-PLC-MULTISENSOR-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('records');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
 function dbGet(key){return new Promise((resolve,reject)=>{const r=db.transaction('records').objectStore('records').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
 function persist(entries){if(!db||saveError)return Promise.resolve();return new Promise(resolve=>{try{const tx=db.transaction('records','readwrite'),s=tx.objectStore('records');for(const [k,v] of entries)s.put(v,k);tx.oncomplete=()=>resolve();tx.onerror=tx.onabort=()=>{storageFailed();resolve()}}catch{storageFailed();resolve()}})}
 function storageFailed(){saveError=true;$('storage').textContent='Lokale Sicherung nicht verfügbar – JSON jetzt exportieren. Daten bleiben bis zum Schliessen im Speicher.'}
 function header(){const {runs,...rest}=report;return {...rest,runNumbers:runs.map(r=>r.number),finished}}
 function runHeader(r){const {attempts,...rest}=r;return {...rest,attemptCount:attempts.length}}
 function saveRun(r,a){const prefix=report.sessionId+'/'+r.number;const entries=[[storageKey,header()],[prefix,runHeader(r)]];if(a)entries.push([prefix+'/'+a.index,a]);return persist(entries)}
 async function restore(){try{db=await openDb();const previous=await dbGet(storageKey);if(previous?.sessionId&&previous.schema===report.schema){const {runNumbers,finished:done,...rest}=previous;report={...rest,toolVersion:version,runs:[]};finished=!!done;
   for(const n of runNumbers||[]){const prefix=report.sessionId+'/'+n,r=await dbGet(prefix);if(!r)throw Error('Lokaler Lauf fehlt');const {attemptCount,...meta}=r;const attempts=[];for(let i=1;i<=attemptCount;i++){const a=await dbGet(prefix+'/'+i);if(!a)throw Error('Lokaler Versuch fehlt');attempts.push(a)}const interrupted=r.status==='running'||(r.status==='gestoppt'&&attempts.at(-1)?.outcome==='USB_ERROR');report.runs.push({...meta,attempts,status:interrupted?'pausiert':r.status,nextPlanIndex:C.nextSlot({...meta,attempts})})}status(paused()?'Gesicherte Serie geladen. Gleichen Sensor angeschlossen lassen und fortsetzen.':'Gesicherte Serie geladen – bei Bedarf ESP32 neu verbinden.')}
   $('storage').textContent='Lokale Sicherung nach jedem Versuch aktiv';
  }catch(e){storageFailed();status('Lokales Laden nicht vollständig: '+e.message)}restoring=false;render();controls()}
 async function exchange(cmd,timeout=25000,expected=null){
  if(broken||!writer||!reader)throw Error('USB nicht bereit');
  const started=performance.now();let deadline=started+timeout,late=false;const tr=log('usbCommand',{command:cmd,timeoutMs:timeout,txBytes:enc.encode(cmd+'\r').length,txText:cmd+'\r',expectedMarker:expected,rxChunks:[],discarded:[]});
  try{
   await withTimeout(writer.write(enc.encode(cmd+'\r')),5000,'USB Schreibtimeout');tr.writeMs=performance.now()-started;
   for(;;){
    const end=/(?:^|\n):\r?\n/.exec(buffer);
    if(end){const at=end.index+end[0].length,raw=buffer.slice(0,at);buffer=buffer.slice(at);if(expected&&!raw.includes(expected)){tr.discarded.push(raw);continue}tr.raw=raw;tr.totalMs=performance.now()-started;tr.late=late;return raw}
    if(!pending)pending=reader.read();
    let x;try{x=await withTimeout(pending,Math.max(0,deadline-performance.now()),'USB Antworttimeout')}
    catch(e){if(!late&&String(e.message).includes('Antworttimeout')){late=true;deadline=performance.now()+(cmd.startsWith('PLC LAB PAGE ')?1000:10000);tr.lateRead={at:now(),partial:buffer};status('USB-Antwort verzögert – warte auf restliche Daten, ohne erneut zu senden.');continue}throw e}
    pending=null;if(x.done)throw Error('USB getrennt');
    const chunk=dec.decode(x.value,{stream:true});tr.rxChunks.push({ms:performance.now()-started,bytes:x.value.byteLength,chars:chunk.length,...(x.value.some(b=>b>127||b===0)?{rawHex:Array.from(x.value,b=>b.toString(16).padStart(2,'0')).join('')}:{} )});buffer+=chunk;if(buffer.length>300000)throw Error('USB Antwort zu gross');
   }
  }catch(e){broken=true;tr.error=String(e.message||e);tr.partial=buffer;tr.totalMs=performance.now()-started;log('transportError',{command:cmd,error:tr.error,partialLength:buffer.length});throw e}
 }
 async function checked(cmd,expected,timeout,scan=false){const raw=await exchange(cmd,timeout,scan?expected:null);if(!raw.includes(expected))throw Error('Firmwareantwort für '+cmd+' unerwartet: '+raw.slice(0,250));return raw}
 async function close(){
   const old=port;if(old)lastPort=old;
   try{if(reader)await withTimeout(reader.cancel(),2000,'read cancel timeout')}catch(e){log('closeError',{step:'reader.cancel',error:e.message})}
   try{reader?.releaseLock()}catch(e){log('closeError',{step:'reader.release',error:e.message})}
   if(broken&&writer){try{await withTimeout(writer.abort(),2000,'write abort timeout')}catch(e){log('closeError',{step:'writer.abort',error:e.message})}}
   try{writer?.releaseLock()}catch(e){log('closeError',{step:'writer.release',error:e.message})}
   try{if(old)await withTimeout(old.close(),3000,'port close timeout')}catch(e){log('closeError',{step:'port.close',error:e.message})}
   log('usbClosed',{usb:old?.getInfo?.()||null});port=reader=writer=pending=null;buffer='';device=null;controls()
 }
 async function connect(selected=null){
   if(!navigator.serial)throw Error('Web Serial: Chrome oder Edge auf Desktop erforderlich');
   port=selected||await navigator.serial.requestPort();lastPort=port;
   await withTimeout(port.open({baudRate:115200,bufferSize:65536}),5000,'USB open timeout');reader=port.readable.getReader();writer=port.writable.getWriter();dec=new TextDecoder();pending=null;buffer='';broken=false;
   log('usbOpened',{usb:syncInfo(),baudRate:115200,bufferSize:65536,userAgent:navigator.userAgent||null,platform:navigator.platform||null});
   if(port.getSignals){try{log('usbSignals',{signals:await withTimeout(port.getSignals(),1000,'USB signals timeout')})}catch(e){log('usbSignalsUnavailable',{error:e.message})}}
   // Ignore stale complete replies only during handshake; never accept them as LAB replies.
   await checked('BRIDGE_PING','# PONG ESP32-C3',15000,true);
   const fw=await checked('.VERSION','# ESP32-C3 SuperMini ELMOS PLC/I2C bridge',15000,true),caps=await checked('BRIDGE_INFO','PLC_LAB_V3',15000,true);
   if(!caps.includes('POWER_GPIO_10'))throw Error('Firmware ohne GPIO10-Power-Capability');if(!/\bv0\.41\.12 STABILITY RC4\b/.test(fw)||!caps.includes('PLC_LAB_RC4')||!caps.includes('PLC_LAB_HOSTLIVE_V1')||!caps.includes('PLC_LAB_HOSTCHECK_V1')||!caps.includes('PLC_LAB_LIVE_V1')||!caps.includes('PLC_LAB_READ_GAP_V1'))throw Error('Bitte unten zuerst Firmware v0.41.12 RC4 installieren. Gefunden: '+fw.trim());
   const disarm=await checked('NVM DISARM','# NVM DISARMED'),io=await checked('PLC IO GPIO4','# PLC IO GPIO4');
   device={at:now(),firmware:fw,capabilities:caps,usb:syncInfo(),disarm,io};report.connections.push(device);$('connection').textContent=fw.trim();
   await checked('BRIDGE_STATS','# BRIDGE_STATS');await persist([[storageKey,header()]]);
 }
 async function reopenMeta(){
   const old=port||lastPort,fw=device?.firmware,cap=device?.capabilities;
   if(!old||!fw||!cap?.includes('PLC_LAB_RC2'))throw Error('META-Recovery ohne eindeutigen Programmer nicht möglich');
   log('metaRecoveryStart',{usb:old.getInfo?.()||null});
   await close();await sleep(300);await connect(old);
   if(device.firmware!==fw||device.capabilities!==cap){broken=true;throw Error('Programmer/Firmware nach META-Recovery geändert')}
   log('metaRecoveryReopened',{usb:syncInfo(),cachedOnly:true});
 }
 async function readMeta(head,send){
   if(!device?.capabilities?.includes('PLC_LAB_META_CRC_V1'))return C.parseMeta(await send('PLC LAB META '+head.id,25000),head);
   const total=head.frames*2+head.reads,rows=[];
   for(let offset=0;offset<total;offset+=4){
    let block,last;
    for(let retry=0;retry<3;retry++){
     try{block=C.parsePage(await send('PLC LAB PAGE '+head.id+' '+offset,1500),head.id,offset,total);if(retry)log('metaPageRecovered',{id:head.id,offset,retry});break}
     catch(e){last=e;log('metaPageError',{id:head.id,offset,retry,error:e.message});
      if(broken&&retry<2&&!stop){try{await reopenMeta()}catch(re){broken=true;log('metaRecoveryFailed',{id:head.id,offset,error:re.message});throw re}}
      else if(broken)throw e;
     }
    }
    if(!block)throw last;rows.push(...block);
   }
   return C.parseMeta(rows.join('\n')+'\n# LAB META END\n',head);
 }
 async function verifyIdentity(run,allowUnknown=false){
   if(!run.uid){log('identityUnverified',{reason:'no previous UID',operatorConfirmed:allowUnknown});return allowUnknown}
   const good=(run.attempts||[]).filter(a=>a.outcome==='PASS'&&!a.control).map(a=>a.profile);
   const choices=[...new Map([...good.reverse().slice(0,3),C.bestProfile,C.candidate,C.standard].map(p=>[C.key(p),p])).values()];
   for(const p of choices){
    if(stop)return false;
    const h=C.parseRun(await exchange(C.command(p),p[8]===5?60000:25000),p);
    const m=await readMeta(h,exchange);
    const outcome=C.classify(h,m,run.uid,p,true);log('identityProbe',{expected:run.uid,actual:h.uid,profile:p,outcome});
    if(h.uid&&h.uid!==run.uid){run.identityConflict=true;throw Error('Sensor-UID geändert: '+h.uid+' statt '+run.uid)}
    if(outcome==='PASS')return true;
   }
   return false;
 }
 async function recover(run){
   const old=port||lastPort;let success=false;
   // Never choose another programmer silently. Only reopen the same browser port object.
   for(let retry=1;retry<=3&&!stop;retry++){
    const bucket=[];run.recovery=(run.recovery||[]);run.recovery.push({at:now(),retry,usb:old?.getInfo?.()||null,trace:bucket});traceTarget=bucket;
    try{status('USB-Recovery '+retry+' / 3 – Sensor angeschlossen lassen.');await close();await sleep(500*retry);if(stop)break;if(!old)throw Error('Kein zuvor gewählter Port');
     await connect(old);if(!await verifyIdentity(run,false)){log('identityNotConfirmed');break}success=true;log('recoverySuccess',{uid:run.uid});break;
    }catch(e){log('recoveryError',{error:e.message});if(run.identityConflict)break}
    finally{traceTarget=null;await saveRun(run)}
   }
   if(!success){await close();$('connection').textContent='USB nicht sicher wiederhergestellt';}return success;
 }
 async function attempt(run,item){
  const p=item.p,a={index:run.attempts.length+1,planIndex:item.planIndex,phase:item.phase||'matrix',at:now(),profile:p,control:item.control,repeat:item.rep,durationSec:item.durationSec??null,idleSec:item.idleSec??null,outcome:'INCOMPLETE',commands:[],usbTrace:[],trace:[],traceBlocks:[],durationMs:null};run.attempts.push(a);const start=performance.now();traceTarget=a.usbTrace;
  async function cmd(command,timeout){const r={command,at:now()};a.commands.push(r);try{r.raw=await exchange(command,timeout);return r.raw}catch(e){r.error=String(e.message||e);r.partial=buffer;throw e}}
  async function liveBatch(id,uid,host){
   const r=C.parseLiveRC4(await cmd('PLC LAB '+(host?'HOSTLIVE':'LIVE')+' '+id+' 20',10000),id,uid,20);
   if(r.uidChanged){run.identityConflict=true;a.error='Gültige abweichende UID während Live-Prüfung';a.outcome='UID_CHANGED'}
   return r;
  }
  async function performLive(id,uid,host,seconds,idleSec){
   const prefix=idleSec?'IDLE':'LIVE';let totalOk=0,totalBad=0,recovered=0,retryBad=0,crcErrors=0,noFrame=0,cfgErrors=0;
   a.liveBatches=[];
   if(idleSec){
    const t=performance.now();status('Sensor '+run.number+' · '+(host?'PLC START':'Recovery')+' · Leerlauf '+idleSec+' s');
    while(!stop&&performance.now()-t<idleSec*1000)await sleep(Math.min(250,Math.max(1,idleSec*1000-(performance.now()-t))));
    a.idleElapsedMs=performance.now()-t;
   }
   const started=performance.now();
   do{
    if(stop)return prefix+'_STOPPED';
    const r=await liveBatch(id,uid,host);r.elapsedMs=performance.now()-started;a.liveBatches.push(r);
    totalOk+=r.ok;totalBad+=r.bad;recovered+=r.recovered;retryBad+=r.retryBad;crcErrors+=r.crcErrors;noFrame+=r.noFrame;cfgErrors+=r.cfgErrors;
    a.liveSummary={elapsedMs:r.elapsedMs,ok:totalOk,bad:totalBad,recovered,retryBad,crcErrors,noFrame,cfgErrors};await saveRun(run,a);
    if(r.uidChanged)return 'UID_CHANGED';
    if(!r.uidOk)return prefix+'_UID_UNVERIFIED';
    if(!seconds)break;
    status('Sensor '+run.number+' · '+(host?'PLC START':'Recovery')+' · Dauerkommunikation '+Math.min(seconds,Math.floor(r.elapsedMs/1000))+' / '+seconds+' s · '+totalOk+' OK · '+totalBad+' Fehler');
   }while(performance.now()-started<seconds*1000);
   return stop?prefix+'_STOPPED':totalBad?prefix+'_FAIL':prefix+'_PASS';
  }
  try{
   if(item.phase.startsWith('host-')){
    const raw=await cmd('PLC START',60000);
    a.host=C.parseHost(await cmd('PLC LAB HOSTCHECK',15000),raw);
    if(a.host.uid&&run.uid&&a.host.uid!==run.uid){a.outcome='UID_CHANGED';a.error='Sensor-UID geändert';run.identityConflict=true;return}
    if(a.host.uid&&!run.uid)run.uid=a.host.uid;
    a.startOutcome=a.host.outcome;a.outcome=a.host.outcome;
    if(a.host.outcome==='HOST_PASS'){
     const id=Number(a.host.fields.HOST_ID);if(!Number.isInteger(id)||id<1)throw Error('HOST-LIVE-ID fehlt');
     const result=await performLive(id,a.host.uid,true,item.durationSec||0,item.idleSec||0);
     a.outcome=item.phase==='host-start'&&result==='LIVE_PASS'?'HOST_PASS':result==='UID_CHANGED'?result:'HOST_'+result;
    }
    return;
   }
   a.head=C.parseRun(await cmd(C.command(p),p[8]===5?60000:25000),p);
   const previous=run.uid;
   if(a.head.uid&&previous&&a.head.uid!==previous){a.outcome='UID_CHANGED';a.error='Sensor-UID geändert: '+previous+' → '+a.head.uid;run.identityConflict=true;return}
   a.meta=await readMeta(a.head,cmd);
   if(a.head.uid&&!run.uid)run.uid=a.head.uid;
   const capture=run.trace==='all'||(run.trace==='fail'&&(!a.head.firmwarePass||a.head.fields.OVERFLOW!=='0'||a.head.fields.FRAME_OVERFLOW!=='0'));let complete=true;
   if(capture&&p[7]){if(a.head.edges===0)complete=false;for(let offset=0;offset<a.head.edges;){let part=null;for(let retry=0;retry<3&&!part;retry++){try{part=C.parseBlock(await cmd('PLC LAB DUMP '+a.head.id+' '+offset),a.head.id,offset,a.head.edges)}catch(e){a.traceBlocks.push({offset,retry,error:e.message});if(broken)throw e}}if(!part){complete=false;break}a.trace.push(...part);offset+=part.length}}
   a.tracePolicy={requested:run.trace,captured:capture&&!!p[7],complete:capture?complete:null};
   a.outcome=C.classify(a.head,a.meta,previous,p,complete);
   if(['soak','idle','confirmation'].includes(item.phase)){
    a.startOutcome=a.outcome;
    if(a.outcome==='PASS'){
     const result=await performLive(a.head.id,a.head.uid,false,item.durationSec||0,item.idleSec||0);
     a.outcome=item.phase==='confirmation'&&result==='LIVE_PASS'?'PASS':result;
    }
   }
   if(item.control&&!critical(a)){try{a.bridgeStats=await cmd('BRIDGE_STATS',10000)}catch(e){a.statsError=e.message}}
   if(critical(a)){a.error='Sicherheits-/Konsistenzprüfung: '+a.outcome;if(a.outcome==='UID_CHANGED')run.identityConflict=true;}
  }catch(e){a.error=String(e.message||e);a.outcome=broken?'USB_ERROR':'INCOMPLETE_TRANSPORT';if(item.phase==='soak')run.soakStatus='transport interrupted'}
  finally{a.diagnosis=C.diagnose(a);traceTarget=null;a.durationMs=performance.now()-start;a.endedAt=now();await saveRun(run,a);render()}return a;
 }
 $('start').onclick=async()=>{
  if(restoring||busy||connecting||finished||flashing)return;
  let run=paused(),resume=!!run;connecting=true;stop=false;controls();
  try{
   if(!port||!device||broken){if(port)await close();await connect()}
   if(resume){
    if(run.device?.firmware!==device?.firmware||run.toolVersion!==version)throw Error('Alter Sensorlauf: bitte unvollständig abschliessen oder JSON exportieren und neue Serie starten.');
    if(run.identityConflict)throw Error('UID-Konflikt – Sensorlauf überspringen oder JSON herunterladen.');
    const bucket=[];run.recovery=run.recovery||[];run.recovery.push({at:now(),manual:true,trace:bucket});traceTarget=bucket;
    try{if(!await verifyIdentity(run,true))throw Error('UID nicht verifiziert. Gleichen Sensor prüfen.')}finally{traceTarget=null;await saveRun(run)}
   }
  }catch(e){log('connectionError',{error:String(e.message||e)});await close();$('connection').textContent='Nicht verbunden';status('Verbindung nicht möglich: '+String(e.message||e)+'. Daten bleiben erhalten.');connecting=false;await persist([[storageKey,header()]]);controls();return}
  connecting=false;
  if(!run){const seed=crypto.getRandomValues(new Uint32Array(1))[0],plan=C.focusedPlan(seed),number=report.runs.length+1;
   run={number,toolVersion:version,startedAt:now(),fixture:'Sensor '+number,print:null,condition:null,pressurePercentFS:null,temperatureC:null,externalVddV:null,notes:null,mode:'focused-v6',repeats:1,ramExtra:true,trace:'none',seed,plan,device,physicalPowerConfirmedByOperator:null,startConsent:'Start action acknowledges displayed test setup and RAM reset conditions; actual supply not measured',uid:null,status:'running',attempts:[],nextPlanIndex:0,confirmationAdded:true,refinementAdded:true,soakAdded:true,recovery:[]};report.runs.push(run);
  }
  run.status='running';run.nextPlanIndex=C.nextSlot(run);active=run;busy=true;controls();render();await saveRun(run);
  let pauseReason=null;
  try{
   while(!stop){
    if(run.nextPlanIndex>=run.plan.length){
     if(run.mode==='adaptive-v5'&&!run.refinementAdded){run.plan.push(...C.refinementPlan(run));run.refinementAdded=true;await saveRun(run);render();continue}
     if(!run.confirmationAdded){run.plan.push(...C.confirmationPlan(run,report.runs.filter(r=>r.device?.firmware===run.device?.firmware&&r.toolVersion===run.toolVersion)));run.confirmationAdded=true;await saveRun(run);render();continue}
     if(!run.soakAdded){const plan=C.soakPlan(run);run.soakAdded=true;run.soakStatus=plan.length?'pending':'no verified start profile';run.plan.push(...plan);await saveRun(run);render();continue}break;
    }
    if(broken){if(!await recover(run)){pauseReason='USB-Recovery oder UID-Verifikation nicht erfolgreich';break}}
    if(stop)break;
    const i=run.nextPlanIndex,item={...run.plan[i],planIndex:i};let done=false;
    for(let retry=0;retry<3&&!stop;retry++){
      status('Sensor '+run.number+' · Profil '+(i+1)+' / '+run.plan.length+' · '+(item.control?'Referenzstart':C.key(item.p))+(retry?' · Wiederholung '+retry:''));
      const result=await attempt(run,item),a=result||run.attempts.at(-1);
      if(critical(a)){pauseReason=a.error||a.outcome;break}
      if(!C.retryable(a.outcome)){run.nextPlanIndex=i+1;await saveRun(run);render();done=true;break}
      if(stop)break;
      if(broken&&!await recover(run)){pauseReason='USB-Recovery oder UID-Verifikation nicht erfolgreich';break}
      if(retry===2)pauseReason='Diagnoseprofil nach 3 Versuchen noch nicht vollständig';
    }
    if(!done&&!stop){pauseReason=pauseReason||'Profil noch nicht vollständig';break}
   }
  }catch(e){pauseReason=String(e.message||e);run.error=pauseReason}
  finally{
   run.status=pauseReason?'pausiert':stop?'gestoppt':'abgeschlossen';run.pauseReason=pauseReason;run.endedAt=now();
   if(!broken&&port){try{run.finalDisarm=await checked('NVM DISARM','# NVM DISARMED')}catch(e){run.cleanupError=e.message;broken=true;run.status='pausiert';run.pauseReason='USB-Abschluss nicht bestätigt'}}
   if(broken){await close();$('connection').textContent='USB getrennt – beim Fortsetzen neu verbinden'}
   active=null;await saveRun(run);busy=false;render();controls();
   status(run.status==='pausiert'?'Test pausiert: '+run.pauseReason+'. Gleichen Sensor fortsetzen oder JSON sichern.':stop?'Test gestoppt. Alle bisherigen Daten bleiben erhalten.':('Sensor '+run.number+' fertig · '+run.attempts.filter(a=>a.outcome==='PASS').length+' erfolgreiche Versuche. '+(run.uid?'UID '+run.uid:'Keine UID erkannt.')))
  }
 };
 $('stop').onclick=()=>{stop=true;controls();status('Stopp nach dem laufenden Firmwareversuch und dessen Datentransfer.')};
 $('skip').onclick=async()=>{const r=paused();if(!r||busy||connecting||!confirm('Diesen Sensorlauf bewusst unvollständig abschliessen? Alle Daten bleiben im JSON.'))return;r.status='übersprungen (unvollständig)';await saveRun(r);render();controls();status('Sensorlauf gespeichert. Nächsten Sensor anschliessen.')};
 function download(){const payload={...report,exportedAt:now(),seriesFinished:finished,physicalPowerVerifiedByFirmware:false,processWindowByFirmware:Object.fromEntries([...new Set(report.runs.map(r=>r.device?.firmware||'unknown'))].map(f=>[f,C.rankProfiles(report.runs.filter(r=>(r.device?.firmware||'unknown')===f))])),summary:{runs:report.runs.length,attempts:report.runs.reduce((n,r)=>n+r.attempts.length,0)}};const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));a.href=url;a.download='ELMOS_PLC_Multisensor_'+report.sessionId+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 $('download').onclick=async()=>{if(busy||connecting||restoring||flashing)return;finished=true;report.finishedAt=now();try{download()}catch(e){finished=false;delete report.finishedAt;status('JSON-Export fehlgeschlagen: '+e.message);controls();return}controls();await persist([[storageKey,header()]]);status('Serie abgeschlossen. JSON-Download ausgelöst.');};
 $('new').onclick=async()=>{if(busy||connecting||restoring||flashing||!finished)return;const old=report;report={schema:old.schema,toolVersion:version,createdAt:now(),sessionId:crypto.randomUUID(),profileFields:C.fields,powerMeasurement:'GPIO10 command evidence only; no measured VDD',nvmPolicy:old.nvmPolicy,runs:[],connections:device?[device]:[],events:[]};finished=false;active=null;await persist([[storageKey,header()]]);render();controls();status('Neue Serie bereit.')};
 // The firmware updater is intentionally manual and mutually exclusive with test USB ownership.
 $('flashPrepare').onclick=async()=>{
  if(busy||connecting||restoring||flashing||paused())return;
  if(!confirm('Sensor abstecken und Kalibrierassistent vom USB trennen. ESP32-Flash nur für Testhardware. Firmware v0.41.12 RC4 installieren, sofern das geprüfte Paket verfügbar ist?'))return;
  flashing=true;flashPreparing=true;controls();await close();$('connection').textContent='USB für Firmware-Installer freigegeben';const el=$('flashStatus'),installer=$('installer');
  try{
   el.textContent='Firmware-Paket und SHA-256 prüfen …';
   if(!isSecureContext||!navigator.serial)throw Error('Chrome oder Edge über HTTPS erforderlich');
   const dir='./firmware/releases/esp32-c3/v0.41.12-stability-rc4/',names=['bootloader.bin','partitions.bin','boot_app0.bin','application.bin','manifest.json'],offsets=[0,32768,57344,65536];
   const files=await Promise.all(names.map(async n=>{const r=await fetch(dir+n,{cache:'no-store'});if(!r.ok)throw Error(n+': HTTP '+r.status);return r.arrayBuffer()}));
   const m=JSON.parse(new TextDecoder().decode(files[4]));
   if(m.version!=='0.41.12'||m.native_plc_protocol!=='plcn-lab-v1'||m.electric_diag_protocol!=='gpio-tx-rx-v1'||m.meta_protocol!=='crc32-pages-v1'||m.lab_protocol!=='rc4-host-live-v1'||m.builds?.[0]?.chipFamily!=='ESP32-C3'||m.builds[0].parts?.length!==4||!m.builds[0].parts.every((p,i)=>p.path===names[i]&&p.offset===offsets[i]))throw Error('Manifest ungültig');
   const r=await fetch(dir+'SHA256SUMS.txt',{cache:'no-store'});if(!r.ok)throw Error('Prüfsummen fehlen');
   const sums=Object.fromEntries((await r.text()).trim().split(/\r?\n/).map(l=>{const [hash,name]=l.trim().split(/\s+/);return [name,hash]}));
   for(let i=0;i<names.length;i++){const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',files[i])),x=>x.toString(16).padStart(2,'0')).join('');if(!files[i].byteLength||hash!==sums[names[i]])throw Error(names[i]+': SHA-256 ungültig')}
   await import('https://unpkg.com/esp-web-tools@10.5.2/dist/web/install-button.js?module');if(!customElements.get('esp-web-install-button'))throw Error('Web-Installer nicht geladen');
   installer.hidden=false;installer.querySelector('button').disabled=false;el.textContent='Paket geprüft. Jetzt Installation manuell starten.';log('firmwarePackageVerified',{version:'0.41.12 RC3',sums});
  }catch(e){el.textContent='Nicht installierbar: '+e.message;log('firmwareInstallerError',{error:e.message})}
  flashPreparing=false;controls();await persist([[storageKey,header()]]);
 };
 $('flashDone').onclick=async()=>{if(!flashing||flashPreparing||!confirm('Installation beendet oder abgebrochen und Installer geschlossen?'))return;$('installer').hidden=true;$('installer').querySelector('button').disabled=true;flashing=false;await persist([[storageKey,header()]]);controls();status('Sensor anschliessen. Beim nächsten Test wird die Firmware erneut geprüft.')};
 if(navigator.serial){for(const type of ['connect','disconnect'])navigator.serial.addEventListener(type,e=>log('usbDeviceEvent',{event:type,usb:e.target?.getInfo?.()||e.port?.getInfo?.()||null}))}
 window.addEventListener('beforeunload',e=>{if(busy||flashing){e.preventDefault();e.returnValue=''}});
 controls();restore();
})(ELMOSMultiSensorCore);
