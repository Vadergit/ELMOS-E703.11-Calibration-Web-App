'use strict';
(function(root){
const names=['Referenz · ohne Logging','Nicht unterstützt','GPIO4 · direkt','Nicht unterstützt'];
function fields(s){return Object.fromEntries([...s.matchAll(/([A-Z_0-9]+)=([^\s]+)/g)].map(m=>[m[1],m[2]]))}
function parse(raw,mode){
 if(![0,2].includes(mode))throw Error('Nur Referenz und GPIO4 werden unterstützt.');
 const lines=raw.split(/\r?\n/),head=lines.find(l=>l.startsWith('# HS MODE='));
 if(!head)return {mode,ok:false,complete:false,error:lines.filter(l=>l.startsWith('!BRIDGE')).join(' ')||'HS-Kopf fehlt',frames:[],power:[],raw,pins:lines.filter(l=>l.startsWith('# HS PIN '))};
 const f=fields(head),poll=f.TRACE==='GPIO_POLL';if(+f.MODE!==mode||f.NVM_WRITES!=='0'||!(+f.CPU_HZ>0)||!(+f.RMT_HZ>0))throw Error('Ungültiger HS-Kopf');
 const frames=[],edges=[],caps=[],power=[],pins=[];
 for(const l of lines){const a=l.trim().split(/\s+/);
  if(l.startsWith('# HF ')){const v=a.slice(2,15).map(Number);if(v.length!==13||v[0]!==frames.length||v.some(x=>!Number.isSafeInteger(x))||v[1]>v[2]||v[2]>v[3]||v[3]>v[4]||v[6]>v[7]||!(poll?[0,1,2,3]:[0,1]).includes(v[9])||!/^[0-9A-F]+$/.test(a[15]||''))throw Error('Frame-Metadaten ungültig');frames.push({id:v[0],begin:v[1],tx:v[2],release:v[3],end:v[4],baud:v[5],first:v[6],last:v[7],rx:v[8],initial:v[9],capture:v[10],arm:v[11],startup:v[12],bytes:a[15]});}
  else if(l.startsWith('# HE ')){const v=a.slice(2).map(Number);if(v.length!==3||v[0]!==edges.length||!Number.isSafeInteger(v[1])||v[1]<0||!(poll?[0,1,2,3]:[0,1]).includes(v[2]))throw Error('GPIO-Flanke ungültig');edges.push({t:v[1]*1e6/+f.CPU_HZ,l:v[2]});}
  else if(l.startsWith('# HC ')){const v=a.slice(2).map(Number);if(v.length!==5||v[0]!==caps.length||v.some(x=>!Number.isSafeInteger(x)||x<0)||v[2]>96)throw Error('RMT-Kopf ungültig');caps.push({id:v[0],frame:v[1],n:v[2],done:v[3]===1,overlap:v[4]===1,s:[]});}
  else if(l.startsWith('# HR ')){const v=a.slice(2).map(Number),c=caps[v[0]];if(v.length!==6||!c||v[1]!==c.s.length||v.some(x=>!Number.isSafeInteger(x)||x<0)||v[2]>32767||v[4]>32767||![0,1].includes(v[3])||![0,1].includes(v[5]))throw Error('RMT-Symbol ungültig');c.s.push(v.slice(2));}
  else if(l.startsWith('# HP ')){const v=a.slice(2).map(Number);if(v.length!==3||v[0]!==power.length||!Number.isSafeInteger(v[1])||![0,1].includes(v[2]))throw Error('Power-Marker ungültig');power.push({t:v[1],on:!!v[2]});}
  else if(l.startsWith('# HS PIN '))pins.push(l);
 }
 if(frames.length!==+f.FRAMES||edges.length!==+f.EDGES||caps.length!==+f.RMT||power.length!==+f.POWER||caps.some(c=>c.s.length!==c.n||!frames[c.frame])||frames.some(v=>v.last>edges.length||v.first<0||(v.capture>=0&&caps[v.capture]?.frame!==v.id)))throw Error('Trace-Daten unvollständig');
 const captureIssues=poll?frames.filter(v=>{let changed=0,last=v.initial;for(const e of edges.slice(v.first,v.last)){changed|=last^e.l;last=e.l}return (changed&mode)!==mode}).length:frames.filter(v=>mode&2).filter(v=>v.capture<0||!caps[v.capture]?.done||caps[v.capture]?.overlap||!caps[v.capture]?.n||caps[v.capture]?.n>=96).length;
 const complete=lines.includes('# HS END')&&f.RESTORED==='1'&&f.CLEANUP==='ESP_OK'&&['MISSED','ARM_ERRORS','CONFIG_ERRORS','FRAME_OVERFLOW','EDGE_OVERFLOW','POWER_OVERFLOW'].every(k=>f[k]==='0')&&!captureIssues;
 const ok=f.OK==='1'&&lines.includes('# HS END')&&f.RESTORED==='1';
 return {mode,ok,complete,f,frames,edges,caps,power,pins,captureIssues,raw,result:lines.find(l=>l.startsWith('# HS RESULT '))?.slice(12)||'',duration:+f.ELAPSED_US,uid:f.UID};
}
function tracks(r,f){
 if(!r||!f)return [];
 const a=[];
 if(r.f?.TRACE==='GPIO_POLL'){for(const [mask,label] of [[1,'GPIO3 · Tap'],[2,'GPIO4 · direkt']]){if(!(r.mode&mask))continue;let last=!!(f.initial&mask);const initial=+last,e=[];for(const p of r.edges.slice(f.first,f.last)){const l=!!(p.l&mask);if(l!==last){e.push({t:p.t,l:+l});last=l}}a.push({label,initial,edges:e,start:0,end:Math.max(0,f.end-f.begin),relative:false,suspect:!e.length})}return a;}
 if(r.mode&1){const e=r.edges.slice(f.first,f.last);a.push({label:'GPIO3 · Legacy',initial:f.initial,edges:e,start:0,end:Math.max(0,f.end-f.begin),relative:false})}
 if(r.mode&2&&f.capture>=0){const c=r.caps[f.capture];if(c?.done&&c.n){let t=0,initial=c.s[0][1],last=initial;const e=[];let end=false,bad=false;for(const s of c.s){for(const [d,l] of [[s[0],s[1]],[s[2],s[3]]]){if(!d){end=true;continue}if(end){bad=true;continue}if(l!==last){e.push({t,l});last=l}t+=d*1e6/+r.f.RMT_HZ}}a.push({label:'GPIO4 · RMT',initial,edges:e,start:0,end:t,relative:true,suspect:bad||c.overlap||c.n>=96})}}
 return a;
}
function compare(a,b){
 if(!a||!b||a.suspect||b.suspect||a.edges.length<4||b.edges.length<4)return null;
 const x=a.edges,y=b.edges;let best=null;
 // Match a constant offset, never warp pulse widths. Report ambiguity and unmatched edges.
 for(let i=0;i<Math.min(12,x.length);i++)for(let j=0;j<Math.min(8,y.length);j++){if(x[i].l!==y[j].l)continue;let p=i,q=j,match=0,max=0,miss=0,extra=0;const offset=x[i].t-y[j].t;
  while(p<x.length&&q<y.length){const d=x[p].t-y[q].t-offset;if(Math.abs(d)<=1&&x[p].l===y[q].l){match++;max=Math.max(max,Math.abs(d));p++;q++}else if(d<=0){p++;miss++}else{q++;extra++}}
  const score=match-miss-extra-i-j-(x.length-p)-(y.length-q);if(!best||score>best.score)best={score,offset,match,max,missing:miss+i+x.length-p,extra:extra+j+y.length-q};}
 return best?.match>=4?best:null;
}
function summary(runs){
 if(runs.some(r=>![0,2].includes(r.mode)))return 'Ungültiger Diagnosemodus.';
 if(runs.length===1&&runs[0].mode===2)return runs[0].ok?(runs[0].complete?'GPIO4-Aufnahme erfolgreich; keine Hardwarefreigabe.':'Handshake OK, Aufzeichnung unvollständig.'):'GPIO4-Handshake fehlgeschlagen. Signalverlauf prüfen.';
 if(runs.length!==4)return 'Vergleich noch nicht vollständig.';
 if(runs.some(r=>r.mode===0&&!r.ok))return 'Referenz fehlgeschlagen: Einfluss des Loggers nicht zuverlässig bewertbar.';
 if(runs.some(r=>!r.ok))return 'Abweichung: Mindestens ein GPIO4-Handshake fehlgeschlagen.';
 if(!runs[0].uid||runs.some(r=>r.uid!==runs[0].uid))return 'Sensoridentität nicht konsistent – Vergleich ungültig.';
 if(runs.some(r=>!r.complete))return 'Handshakes erfolgreich; Aufzeichnung unvollständig. Keine Freigabe.';
 return 'Vier Handshakes erfolgreich; weitere Wiederholungen und externe Referenz zur Freigabe erforderlich.';
}
function legacySummary(runs){
 if(runs.length===1&&runs[0].mode===2)return runs[0].ok?(runs[0].complete?'GPIO4-Aufnahme erfolgreich.':'Handshake OK, Aufzeichnung unvollständig.'):'GPIO4-Handshake fehlgeschlagen. Signalverlauf prüfen; A/B/C/D zur Ursachenabgrenzung verwenden.';
 if(runs.length!==4)return 'Vergleich noch nicht vollständig.';
 const a=runs[0];if(!a.ok)return 'A fehlgeschlagen: Referenz ohne Logger nicht erfolgreich. Einfluss des Loggers nicht bewertbar.';
 if(runs.some(r=>!r.ok))return 'Abweichung: Mindestens ein Logging-Modus konnte den Handshake nicht erfolgreich abschliessen.';
 if(runs.some(r=>r.uid!==a.uid))return 'Sensoridentität weicht ab – Vergleich ungültig.';
 if(runs.some(r=>!r.complete))return 'Alle Handshakes erfolgreich; mindestens eine Aufzeichnung ist unvollständig. Keine Freigabe der Messmethode.';
 return 'Alle vier Handshakes erfolgreich. Weitere Wiederholungen und Oszilloskop-Referenz zur Freigabe erforderlich.';
}
const api={names,fields,parse,tracks,compare,summary};if(typeof module==='object'&&module.exports)module.exports=api;else root.HandshakeTrace=api;
})(globalThis);