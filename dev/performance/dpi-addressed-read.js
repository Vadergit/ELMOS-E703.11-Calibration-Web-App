/* DPI520 addressed read-only path, based on bench capture perf.22. */
(function(root){
'use strict';
const checksum=s=>s+'|'+String([...s].reduce((n,c)=>n+c.charCodeAt(0),0)%100).padStart(2,'0');
function payload(raw){const m=raw.match(/^\{([^{}|]+)\|(\d{2})\}$/);if(!m||checksum(m[1])!==m[1]+'|'+m[2])throw Error('Adressierte Antwort / Prüfsumme ungültig: '+raw);return m[1]}
function reading(raw){const m=raw.trim().match(/^([+-]?\d+(?:\.\d+)?)(?:@([0-9A-F]{2}))?$/i);if(!m)throw Error('Druckformat ungültig: '+raw);const flags=m[2]?parseInt(m[2],16):null;return {value:Number(m[1]),flags,valid:flags!==null&&!(flags&0xd7)}}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
class ReadOnly {
 constructor(io){this.io=io;this.address=null;this.identified=false}
 async exchange(cmd,kind='echo',withChecksum=true){const text=withChecksum?checksum(cmd):cmd;const line=await this.io.query(text+'\r',{addressed:kind});if(kind==='echo'&&line!==text)throw Error('Befehlsecho abweichend');return kind==='frame'?payload(line):line}
 async identify(){
  const addr=await this.exchange('#(ADD)','frame',false);const m=addr.match(/^ADD(1[0-6]|[1-9])$/);if(!m)throw Error('Controller-Adresse ungültig: '+addr);
  this.address=Number(m[1]);await pause(100);await this.exchange('#(UNL)');await this.exchange('#L'+this.address);await pause(100);
  const id=await this.exchange('#(DPI)','frame');if(!/^DPI520\s+[A-Z]\d\s+.+:\d+\.$/i.test(id))throw Error('DPI 520 Identität nicht bestätigt: '+id);
  this.identified=true;return id
 }
 async cmd(cmd){if(!this.identified||!['D0','D1'].includes(cmd))throw Error('Nur lesende Anzeigewahl erlaubt');return this.exchange(cmd)}
 async notation(n){if(!this.identified||![1,2,3,4].includes(n))throw Error('Nur lesende Notation erlaubt');await this.exchange('N'+n);await pause(100);try{return await this.exchange('#T'+this.address,'frame')}finally{if(!this.io.readError)await this.exchange('#(UNT)')}}
 async cleanup(){if(this.address===null||this.io.readError)return;await this.exchange('#(UNT)');await this.exchange('#(UNL)')}
}
const api={ReadOnly,checksum,payload,reading};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ELMOS_DPI_ADDRESSED=Object.freeze(api);
})(typeof window==='undefined'?globalThis:window);