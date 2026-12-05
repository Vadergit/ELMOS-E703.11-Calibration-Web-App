'use strict';
(function(root){
function assess(r){
 const f=r.f||{},issues=[];
 if(!r.ok)issues.push(r.error||r.result||'Handshake fehlgeschlagen');
 if(!r.complete)issues.push('Aufzeichnung unvollständig');
 if(f.NVM_WRITES!=='0')issues.push('NVM-Sicherheit nicht bestätigt');
 if(f.RESTORED!=='1'||f.CLEANUP!=='ESP_OK')issues.push('GPIO-Rückkehr nicht bestätigt');
 if(f.TRACE!=='GPIO_POLL')issues.push('Falsches Trace-Verfahren');
 if(r.mode===2&&(!r.frames?.length||!r.edges?.length))issues.push('Keine GPIO4-Flanken');
 const pin=(r.pins||[]).map(x=>x.split(' ').slice(4).join(' '));
 if(pin.length<3||new Set(pin).size!==1)issues.push('GPIO-Registerabweichung');
 const heap=Number(f.HEAP_FREE),largest=Number(f.HEAP_LARGEST);
 if(!Number.isFinite(heap)||heap<=0||!Number.isFinite(largest)||largest<=0)issues.push('Heap unbekannt');
 const retry=Number(r.raw?.match(/PLC_R5_HANDOFF VERIFIED TRY=(\d+)/)?.[1])||null;
 return {mode:r.mode,ok:issues.length===0,issues,uid:r.uid||null,us:r.duration??null,baud:Number(f.BAUD)||null,retry,frames:r.frames?.length||0,edges:r.edges?.length||0,heap:Number.isFinite(heap)?heap:null,largest:Number.isFinite(largest)?largest:null,missedEdges:null,raw:r.raw||''};
}
function summarize(rows){
 const by=[0,2].map(mode=>{const a=rows.filter(r=>r.mode===mode),valid=a.filter(r=>r.ok),times=valid.map(r=>r.us).filter(Number.isFinite).sort((a,b)=>a-b),heaps=a.map(r=>r.heap).filter(Number.isFinite),blocks=a.map(r=>r.largest).filter(Number.isFinite);return {mode,total:a.length,passed:valid.length,failed:a.length-valid.length,minUs:times[0]??null,medianUs:times.length?times[Math.floor(times.length/2)]:null,p95Us:times.length?times[Math.ceil(times.length*.95)-1]:null,maxUs:times.at(-1)??null,minHeap:heaps.length?Math.min(...heaps):null,firstHeap:heaps[0]??null,lastHeap:heaps.at(-1)??null,minLargest:blocks.length?Math.min(...blocks):null,retries:valid.reduce((a,r)=>{const k=r.retry??'unknown';a[k]=(a[k]||0)+1;return a},{})}});
 const paired=[];for(let i=0;i+1<rows.length;i+=2){const a=rows.slice(i,i+2).find(r=>r.mode===0),c=rows.slice(i,i+2).find(r=>r.mode===2);if(a?.ok&&c?.ok&&a.retry!==null&&a.retry===c.retry&&a.baud===c.baud)paired.push(c.us-a.us)}
 const uids=[...new Set(rows.filter(r=>r.ok).map(r=>r.uid))];return {by,uidConsistent:uids.length===1&&!!uids[0],uids,pairedSameRetryCount:paired.length,pairedMaxAbsoluteDeltaUs:paired.length?Math.max(...paired.map(Math.abs)):null,edgeLossMeasurable:false,hardwareRelease:false};
}
const api={assess,summarize};if(typeof module==='object'&&module.exports)module.exports=api;else root.HandshakeStress=api;
})(globalThis);
