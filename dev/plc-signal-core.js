'use strict';
(function(root){
function fields(line){return Object.fromEntries([...String(line).matchAll(/([A-Z_0-9]+)=([^\s]+)/g)].map(m=>[m[1],m[2]]))}
function numbered(raw,tag,n){const lines=raw.split(/\r?\n/).filter(l=>l.startsWith('# '+tag+' '));return lines.map((l,i)=>{const a=l.trim().split(/\s+/).slice(2).map(Number);if(a.length!==n||a[0]!==i||a.some(x=>!Number.isSafeInteger(x)||x<0))throw Error('Ungültige '+tag+'-Zeile '+i);return a})}
function track(edges,initial,end,label){return {edges,initial,end,label,start:0}}
function parse(raw){
const head=raw.split(/\r?\n/).find(l=>l.startsWith('# TRACE MODE='));
if(!head)throw Error(raw.includes('!BRIDGE')?raw.trim().slice(0,400):'TRACE-Kopf fehlt');
const f=fields(head),cpu=Number(f.CPU_HZ),hz=Number(f.RMT_HZ),mode=Number(f.MODE);
if(![0,1,2,3].includes(mode)||!(cpu>0&&hz>0))throw Error('Ungültiger Trace-Kopf');
const e=numbered(raw,'T3',3),s=numbered(raw,'T4',5),frames=numbered(raw,'TF',6);
if(e.length!==Number(f.LEGACY_EDGES)||s.length!==Number(f.RMT_SYMBOLS)||e.some((v,i)=>v[2]>1||(i&&v[1]<e[i-1][1]))||s.some(v=>v[2]>1||v[4]>1||v[1]>32767||v[3]>32767))throw Error('Trace-Zeilen fehlen oder sind ungültig');
const t3=e.map(v=>({t:v[1]*1e6/cpu,l:v[2]}));
const end3=frames.length?frames[frames.length-1][4]*1e6/cpu:(t3.at(-1)?.t||0);
let t=0,initial=s[0]?.[2]||0,last=initial,t4=[],terminated=false;
for(const v of s)for(const [d,l] of [[v[1],v[2]],[v[3],v[4]]]){if(!d){terminated=true;continue}if(terminated)throw Error('RMT-Daten nach Terminator');if(l!==last){t4.push({t,l});last=l}t+=d*1e6/hz}
const tracks=[];if(mode&1)tracks.push(track(t3,+f.LEGACY_INITIAL,end3,'GPIO3 · Legacy'));if(mode&2)tracks.push(track(t4,initial,t,'GPIO4 · RMT'));
const events=frames.flatMap(v=>[{t:v[1]*1e6/cpu,label:'Frame beginnt'},{t:v[2]*1e6/cpu,label:'TX beginnt'},{t:v[3]*1e6/cpu,label:'Bus freigegeben / RX'},{t:v[4]*1e6/cpu,label:'Frame endet · '+v[5]+' RX-Flanken'}]);
const complete=raw.includes('# TRACE END RAW_CAPTURE_ONLY')&&f.LEGACY_OVERFLOW==='0'&&(!(mode&2)||f.RMT_SUSPECT==='0')&&f.CONFIG_RESTORED==='1';
return {kind:'warm',f,mode,tracks,events,complete,ok:f.READ==='CRC_OK',raw}
}
function cold(raw,meta,edges){const line=raw.split(/\r?\n/).find(l=>l.startsWith('# LAB RUN ID='));if(!line)throw Error('LAB-Kopf fehlt');const f=fields(line),cpu=+f.CPU_HZ;if(!(cpu>0)||edges.length!==+f.EDGES)throw Error('Kaltstartdaten unvollständig');const es=edges.map(v=>({t:v[1]*1e6/cpu,l:v[2]}));if(es.some((v,i)=>![0,1].includes(v.l)||!Number.isFinite(v.t)||(i&&v.t<es[i-1].t)))throw Error('Kaltstartflanken ungültig');const events=[];let end=0;for(const l of meta.split(/\r?\n/)){const a=l.split(/\s+/);if(l.startsWith('# F ')){const q=a.slice(3,7).map(x=>+x*1e6/cpu);if(q.some(x=>!Number.isFinite(x)))throw Error('Frame-Metadaten ungültig');events.push({t:q[0],label:'Frame '+a[2]+' beginnt'},{t:q[1],label:'TX '+a[9]},{t:q[2],label:'Bus freigegeben / RX'},{t:q[3],label:'Frame endet'});end=Math.max(end,q[3])}}
const phase=fields(raw.split(/\r?\n/).find(l=>l.startsWith('# LAB PHASE'))||'');if(Number.isFinite(+phase.OFF_BEGIN))events.push({t:+phase.OFF_BEGIN*1e6/cpu,label:'Power Off / Startsequenz'});const complete=f.OVERFLOW==='0'&&f.FRAME_OVERFLOW==='0'&&es.length>0&&meta.includes('# LAB META END');
return {kind:'cold',mode:'cold',f,tracks:[track(es,+f.INITIAL,Math.max(end,es.at(-1)?.t||0),'GPIO3 · Legacy (Polling-Fenster)')],events,complete,ok:f.PASS==='1',raw:raw+'\n'+meta,legacyEdges:edges}}
function compare(r){if(r.tracks.length!==2)return null;const [a,b]=r.tracks;const x=a.edges,y=b.edges;if(!x.length||!y.length)return {valid:false,reason:'Keine gemeinsamen Flanken'};let best=null;
for(let i=0;i<Math.min(8,x.length);i++)for(let j=0;j<Math.min(8,y.length);j++){if(x[i].l!==y[j].l)continue;const offset=x[i].t-y[j].t;let p=i,q=j,matched=0,extra=0,missing=0,max=0;while(p<x.length&&q<y.length){const d=x[p].t-y[q].t-offset;if(Math.abs(d)<=1&&x[p].l===y[q].l){matched++;max=Math.max(max,Math.abs(d));p++;q++}else if(d<=0){missing++;p++}else{extra++;q++}}const score=matched-2*(extra+missing)-i-j;if(!best||score>best.score)best={score,offset,matched,missing,extra,max,prefix3:i,prefix4:j,tail3:x.length-p,tail4:y.length-q}}
if(!best||best.matched<4)return {valid:false,reason:'Keine belastbare Synchronisation'};return {...best,valid:true,full:best.prefix3===0&&best.prefix4===0&&best.tail3===0&&best.tail4===0&&best.missing===0&&best.extra===0&&r.complete};}
const api={fields,parse,cold,compare};if(typeof module==='object'&&module.exports)module.exports=api;else root.PlcTrace=api;
})(typeof globalThis!=='undefined'?globalThis:this);