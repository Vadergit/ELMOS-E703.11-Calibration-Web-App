'use strict';
(function(){
 const target='0.42.11';
 function olderVersion(raw){const m=String(raw||'').match(/^v?(\d+)\.(\d+)(?:\.(\d+))?$/i);if(!m)return false;const a=m.slice(1).map(n=>Number(n||0)),b=target.split('.').map(Number);for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]<b[i]}return false}
 if(typeof module!=='undefined'&&module.exports){module.exports={olderVersion};return}
 const $=id=>document.getElementById(id),notice=$('firmwareRc4Notice');if(!notice)return;
 let dismissed=null,current=null,available=false;
 async function verifyRelease(){try{const dir='./firmware/releases/esp32-c3/v0.42.11-smart-recovery-rc2/';const r=await fetch(dir+'manifest.json',{cache:'no-store'});if(!r.ok)return;const m=await r.clone().json();if(m.version!==target||m.release_channel!=='rc'||m.smart_recovery_protocol!=='smart-r6-v1'||m.lab_protocol!=='rc4-host-live-v1')return;const checks=await fetch(dir+'SHA256SUMS.txt',{cache:'no-store'});if(!checks.ok)return;const sums=Object.fromEntries((await checks.text()).trim().split(/\r?\n/).map(l=>{const [hash,name]=l.trim().split(/\s+/);return [name,hash?.toLowerCase()]}));const names=['bootloader.bin','partitions.bin','boot_app0.bin','application.bin','manifest.json'];available=(await Promise.all(names.map(async name=>{const f=name==='manifest.json'?r:await fetch(dir+name,{cache:'no-store'});if(!f.ok)return false;const data=await f.arrayBuffer();const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');return data.byteLength>0&&digest===sums[name]}))).every(Boolean);update();}catch{available=false}}
 function update(){const state=window.ELMOS_GUIDED_API?.state?.();const info=state?.programmerInfo;const show=available&&info?.status==='confirmed'&&info.name==='ESP32-C3 SuperMini'&&olderVersion(info.firmware);if(!show){notice.hidden=true;dismissed=null;current=null;return}
 const key=String(state.connectionSession)+'/'+info.firmware;
 current=key;notice.hidden=dismissed===key;
 const ble=state.transport==='ble';const message='Installiert: '+info.firmware+'. '+(ble?'Update auf v'+target+' empfohlen. Zum Flashen Bluetooth trennen und USB verbinden.':'Update auf v'+target+' empfohlen: Smart Recovery und abbrechbare USB-Sensorsuche. Sensor vor dem Flashen abstecken.');
 if($('firmwareRc4Message').textContent!==message)$('firmwareRc4Message').textContent=message;
 $('firmwareRc4Open').disabled=ble;
 }
 $('firmwareRc4Dismiss').addEventListener('click',()=>{dismissed=current;notice.hidden=true});
 $('firmwareRc4Open').addEventListener('click',()=>{window.ELMOS_STABLE_REQUESTED=true;$('programmerOpen')?.click()});
 update();void verifyRelease();setInterval(update,1000);setInterval(()=>{if(!available)void verifyRelease()},60000);
})();
