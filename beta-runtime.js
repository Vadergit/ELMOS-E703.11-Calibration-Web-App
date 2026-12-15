'use strict';
(function(){
 const dev=!!window.location&&new URLSearchParams(window.location.search).get('dev')==='1';
 const prefix=dev?'elmos.dev.beta.':'elmos.beta.';
 const key=prefix+'flags.v1',fallbackKey=prefix+'startup-failed.v1',detailKey=prefix+'startup-error.v1',loadRevision='0.7.504-r1';
 const labels={autoCalibration:'Automatischer Sensorabgleich',pressureVerify:'Automatisierte Druck-Nachmessung',pressureLog:'Automatisiertes Druck-Test / Logging',climateCal:'Temperatur- / kombinierter Abgleich',climateVerify:'Temperatur- / kombinierte Nachmessung',climateLog:'Temperatur- / kombiniertes Logging',dpi:'DPI 520',pace:'PACE 5000 / 6000',cts:'CTS Klimaschrank'};
 let storage;try{storage=window.localStorage}catch{storage={getItem:()=>null,setItem:()=>{throw Error('Browserspeicher nicht verfügbar')}}}
 const registry=window.ELMOS_FEATURE_FLAGS.createFeatureFlags(Object.fromEntries(Object.keys(labels).map(k=>[k,[]])),storage,key);
 let failed=false, failureDetail='', reloading=false;try{failed=sessionStorage.getItem(fallbackKey)==='1';failureDetail=sessionStorage.getItem(detailKey)||''}catch{}
 const raw=id=>!failed&&registry.enabled(id);
 const pressure=raw('dpi')||raw('pace');
 const on=id=>raw(id)&&(['autoCalibration','pressureVerify','pressureLog'].includes(id)?pressure:['climateCal','climateVerify','climateLog'].includes(id)?raw('cts'):true);
 const climate=(task,axis)=>on(({calibrate:'climateCal',verify:'climateVerify',logging:'climateLog'})[task])&&(axis==='temperature'||axis==='combined'&&pressure);
 const task=(mode,axis)=>axis==='pressure'?on(mode==='logging'?'pressureLog':'pressureVerify'):climate(mode,axis);
 const taskAvailable=mode=>['pressure','temperature','combined'].some(axis=>task(mode,axis));
 const pressureTasks=on('autoCalibration')||on('pressureVerify')||on('pressureLog');
 const climateTasks=['climateCal','climateVerify','climateLog'].some(on);
 const hardware=pressureTasks||climateTasks;
 const active=hardware;
 const device=id=>(id==='dpi'||id==='pace')&&raw(id);
 const otherBusy=owner=>!!((owner!=='verification'&&window.ELMOS_ARCHIVE?.isAutomaticBusy)||(owner!=='cal'&&window.ELMOS_AUTO_RUN?.isBusy?.())||(owner!=='test'&&window.ELMOS_AUTO_TEST?.isBusy?.())||(owner!=='climate'&&window.ELMOS_CLIMATE?.isBusy?.())||(owner!=='afe'&&window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.())||window.ELMOS_TEST_LOGGER?.isBusy?.());
 function fail(src){if(!active||reloading)return;reloading=true;try{sessionStorage.setItem(detailKey,typeof src==='string'?src:'Unbekannte Beta-Datei');sessionStorage.setItem(fallbackKey,'1')}catch{return}location.reload()}
 function filterDevices(select){if(!select)return;for(const o of Array.from(select.options))if(!device(o.value))o.remove()}
 function emit(src,beta=false){if(beta)src+=(src.includes('?')?'&':'?')+'betaLoad='+loadRevision;document.write('<script src="'+src+'"'+(beta?' onerror="window.ELMOS_BETA.fail(this.src)"':'')+'><'+'/script>')}
 function script(stable,beta,enabled=active){emit(enabled?beta:stable,enabled)}
 window.ELMOS_BETA=Object.freeze({on,active,hardware,pressure,pressureTasks,climateTasks,climate,task,taskAvailable,device,otherBusy,filterDevices,emit,script,fail});
 function mount(){
  const host=document.querySelector('#settingsPanel .settings-body');if(!host)return;
  const section=document.createElement('section');section.className='settings-group';section.id='betaFeatureSettings';
  const h=document.createElement('h3');h.textContent='Experimentelle Funktionen';section.append(h);
  const current=registry.snapshot();
  function toggle(label,checked){const row=document.createElement('div');row.className='settings-switch-row';const l=document.createElement('label');l.className='toggle';const i=document.createElement('input');i.type='checkbox';i.checked=checked;const s=document.createElement('span');s.textContent=label;l.append(i,s);row.append(l);return {row,i}}
  const master=toggle('Beta-Funktionen freischalten',current.master);section.append(master.row);
  const list=document.createElement('div');const controls={};
  for(const [id,label] of Object.entries(labels)){const t=toggle(label,current.flags[id]);controls[id]=t.i;list.append(t.row)}
  list.hidden=!master.i.checked;section.append(list);
  const note=document.createElement('p');note.className='settings-caption';note.setAttribute('role','status');section.append(note);
  const apply=document.createElement('button');apply.type='button';apply.className='primary';apply.textContent='Änderung übernehmen';apply.hidden=true;section.append(apply);
  let saved=current;
  const readSelection=()=>({master:master.i.checked,flags:Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.checked]))});
  const syncSelection=()=>{master.i.checked=saved.master;for(const [k,v] of Object.entries(controls))v.checked=saved.flags[k]===true;list.hidden=!master.i.checked};
  const running=()=>{const s=window.ELMOS_GUIDED_API?.state?.();return !s||s.connectionBusy||window.ELMOS_ARCHIVE?.active||window.ELMOS_GUIDED?.hasPendingOperation?.()||otherBusy('none')||document.querySelector('#acDialog[open],#atDialog[open],#clDialog[open]')};
  const connected=()=>{const s=window.ELMOS_GUIDED_API?.state?.();return !!(s?.usbConnected||s?.chip)};
  function updateNote(){
   const changed=JSON.stringify(saved)!==JSON.stringify(current);
   const retry=failed&&saved.master;
   apply.hidden=!(changed||retry);
   apply.textContent=retry?'Beta-Start erneut versuchen':'Änderung übernehmen';
   note.hidden=!(changed||retry||saved.master);
   if(retry){note.textContent='Beta-Start fehlgeschlagen. Deine Auswahl bleibt gespeichert; die Standardversion ist als Rückfall aktiv. Zum erneuten Versuch jetzt neu laden.'+(failureDetail?' Nicht geladene Datei: '+failureDetail:' Noch keine Dateidiagnose vorhanden.');return}
   const missing=saved.master&&(['autoCalibration','pressureVerify','pressureLog'].some(k=>saved.flags[k])&&!saved.flags.dpi&&!saved.flags.pace||['climateCal','climateVerify','climateLog'].some(k=>saved.flags[k])&&!saved.flags.cts);
   note.textContent=(changed?'Auswahl gespeichert. Wirksam nach dem nächsten Neuladen. ':'Auswahl gespeichert. ')+(missing?'Bitte benötigte Geräteanbindung auswählen. ':'')+(connected()?'Vor dem Neuladen Sensor trennen. ':'')+'Nur beaufsichtigte Prüfstände. Hardwarevalidierung ausstehend.';
  }
  function saveSelection(){
   if(running()){syncSelection();note.hidden=false;note.textContent='Während eines laufenden Vorgangs können Beta-Einstellungen nicht geändert werden.';return false}
   const next=readSelection();
   try{
    storage.setItem(key,JSON.stringify(next));
    const verified=JSON.parse(storage.getItem(key)||'null');
    if(JSON.stringify(verified)!==JSON.stringify(next))throw Error('Speicherung nicht bestätigt');
    saved=next;
    try{sessionStorage.removeItem(fallbackKey);sessionStorage.removeItem(detailKey)}catch{}
    list.hidden=!saved.master;updateNote();return true;
   }catch(e){syncSelection();note.hidden=false;note.textContent='Beta-Einstellungen konnten nicht gespeichert werden: '+e.message;return false}
  }
  master.i.addEventListener('change',saveSelection);
  for(const control of Object.values(controls))control.addEventListener('change',saveSelection);
  apply.onclick=()=>{
   if(apply.hidden)return;
   if(running()||connected()){note.hidden=false;note.textContent='Zuerst laufende Vorgänge abschliessen, Geräte sicher entlasten / stoppen und Sensorverbindung trennen.';return}
   if(saveSelection()){try{sessionStorage.removeItem(fallbackKey);sessionStorage.removeItem(detailKey)}catch{}location.reload()}
  };
  updateNote();
  const anchor=host.querySelector('.settings-resources');host.insertBefore(section,anchor||null);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
