'use strict';
(function(){
 const target='0.41.12';
 function olderVersion(raw){const m=String(raw||'').match(/^v?(\d+)\.(\d+)(?:\.(\d+))?$/i);if(!m)return false;const a=m.slice(1).map(n=>Number(n||0)),b=target.split('.').map(Number);for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]<b[i]}return false}
 if(typeof module!=='undefined'&&module.exports){module.exports={olderVersion};return}
 const $=id=>document.getElementById(id),notice=$('firmwareRc4Notice');if(!notice)return;
 let dismissed=null,current=null;
 function update(){const state=window.ELMOS_GUIDED_API?.state?.();const info=state?.programmerInfo;const show=info?.status==='confirmed'&&info.name==='ESP32-C3 SuperMini'&&olderVersion(info.firmware);if(!show){notice.hidden=true;dismissed=null;current=null;return}
 const key=String(state.connectionSession)+'/'+info.firmware;
 current=key;notice.hidden=dismissed===key;
 const ble=state.transport==='ble';const message='Installiert: '+info.firmware+'. '+(ble?'Zum Flashen Bluetooth trennen und USB verbinden.':'Hardwaretest offen; v0.41 bleibt produktiver Standard.');
 if($('firmwareRc4Message').textContent!==message)$('firmwareRc4Message').textContent=message;
 $('firmwareRc4Open').disabled=ble;
 }
 $('firmwareRc4Dismiss').addEventListener('click',()=>{dismissed=current;notice.hidden=true});
 $('firmwareRc4Open').addEventListener('click',()=>{window.ELMOS_RC4_REQUESTED=true;$('programmerOpen')?.click()});
 update();setInterval(update,1000);
})();
