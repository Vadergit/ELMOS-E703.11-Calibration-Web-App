'use strict';
(function(){
 const key='elmos.beta.flags.v1',fallbackKey='elmos.beta.startup-failed.v1';
 const labels={autoAfe:'Automatischer AFE-Abgleich',autoCalibration:'Automatischer Sensorabgleich',pressureVerify:'Automatisierte Druck-Nachmessung',pressureLog:'Automatisiertes Druck-Test / Logging',climateCal:'Temperatur- / kombinierter Abgleich',climateVerify:'Temperatur- / kombinierte Nachmessung',climateLog:'Temperatur- / kombiniertes Logging',dpi:'DPI 520',pace:'PACE 5000 / 6000',cts:'CTS Klimaschrank'};
 let storage;try{storage=window.localStorage}catch{storage={getItem:()=>null,setItem:()=>{throw Error('Browserspeicher nicht verfügbar')}}}
 const registry=window.ELMOS_FEATURE_FLAGS.createFeatureFlags(Object.fromEntries(Object.keys(labels).map(k=>[k,[]])),storage,key);
 let failed=false;try{failed=sessionStorage.getItem(fallbackKey)==='1'}catch{}
 const raw=id=>!failed&&registry.enabled(id);
 const pressure=raw('dpi')||raw('pace');
 const on=id=>raw(id)&&(['autoCalibration','pressureVerify','pressureLog'].includes(id)?pressure:['climateCal','climateVerify','climateLog'].includes(id)?raw('cts'):true);
 const climate=(task,axis)=>on(({calibrate:'climateCal',verify:'climateVerify',logging:'climateLog'})[task])&&(axis==='temperature'||axis==='combined'&&pressure);
 const task=(mode,axis)=>axis==='pressure'?on(mode==='logging'?'pressureLog':'pressureVerify'):climate(mode,axis);
 const taskAvailable=mode=>['pressure','temperature','combined'].some(axis=>task(mode,axis));
 const pressureTasks=on('autoCalibration')||on('pressureVerify')||on('pressureLog');
 const climateTasks=['climateCal','climateVerify','climateLog'].some(on);
 const hardware=pressureTasks||climateTasks;
 const active=hardware||on('autoAfe');
 const device=id=>(id==='dpi'||id==='pace')&&raw(id);
 const otherBusy=owner=>!!((owner!=='cal'&&window.ELMOS_AUTO_RUN?.isBusy?.())||(owner!=='test'&&window.ELMOS_AUTO_TEST?.isBusy?.())||(owner!=='climate'&&window.ELMOS_CLIMATE?.isBusy?.())||(owner!=='afe'&&window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.())||window.ELMOS_TEST_LOGGER?.isBusy?.());
 function fail(){if(!active)return;try{sessionStorage.setItem(fallbackKey,'1')}catch{return}location.reload()}
 function filterDevices(select){if(!select)return;for(const o of Array.from(select.options))if(!device(o.value))o.remove()}
 function emit(src,beta=false){document.write('<script src="'+src+'"'+(beta?' onerror="window.ELMOS_BETA.fail()"':'')+'><'+'/script>')}
 function script(stable,beta,enabled=active){emit(enabled?beta:stable,enabled)}
 window.ELMOS_BETA=Object.freeze({on,active,hardware,pressure,pressureTasks,climateTasks,climate,task,taskAvailable,device,otherBusy,filterDevices,emit,script,fail});
 function mount(){
  const host=document.querySelector('#settingsPanel .settings-body');if(!host)return;
  const section=document.createElement('section');section.className='settings-group';section.id='betaFeatureSettings';
  const h=document.createElement('h3');h.textContent='Experimentelle Funktionen';section.append(h);
  const current=registry.snapshot();
  function toggle(label,checked){const row=document.createElement('div');row.className='settings-switch-row';const l=document.createElement('label');l.className='toggle';const i=document.createElement('input');i.type='checkbox';i.checked=checked;const s=document.createElement('span');s.textContent=label;l.append(i,s);row.append(l);return {row,i}}
  const master=toggle('Beta-Funktionen freischalten',current.master&&!failed);section.append(master.row);
  const list=document.createElement('div');const controls={};
  for(const [id,label] of Object.entries(labels)){const t=toggle(label,current.flags[id]);controls[id]=t.i;list.append(t.row)}
  list.hidden=!master.i.checked;section.append(list);master.i.onchange=()=>{list.hidden=!master.i.checked};
  const note=document.createElement('p');note.className='settings-caption';note.textContent=failed?'Beta-Start fehlgeschlagen. Standardversion geladen. Einstellungen erneut anwenden, um Beta erneut zu versuchen.':'Änderungen gelten nach Neuladen. Druckfunktionen benötigen DPI oder PACE; Temperaturfunktionen benötigen CTS. Nur beaufsichtigte Prüfstände. Hardwarevalidierung ausstehend.';section.append(note);
  const apply=document.createElement('button');apply.type='button';apply.className='primary';apply.textContent='Übernehmen und neu laden';section.append(apply);
  apply.onclick=()=>{
   const s=window.ELMOS_GUIDED_API?.state?.();if(!s||s.usbConnected||s.chip||s.connectionBusy||window.ELMOS_ARCHIVE?.active||window.ELMOS_GUIDED?.hasPendingOperation?.()||otherBusy('none')||document.querySelector('#acDialog[open],#atDialog[open],#clDialog[open]')){note.textContent='Zuerst laufende Vorgänge abschliessen, Geräte sicher entlasten / stoppen und Sensorverbindung trennen.';return}
   const flags=Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.checked]));if(master.i.checked&&(['autoCalibration','pressureVerify','pressureLog'].some(k=>flags[k])&&!flags.dpi&&!flags.pace||['climateCal','climateVerify','climateLog'].some(k=>flags[k])&&!flags.cts)){note.textContent='Bitte benötigte Geräteanbindung aktivieren.';return}
   try{storage.setItem(key,JSON.stringify({master:master.i.checked,flags}));sessionStorage.removeItem(fallbackKey);location.reload()}catch(e){note.textContent='Beta-Einstellungen konnten nicht gespeichert werden: '+e.message}
  };
  const anchor=host.querySelector('.settings-resources');host.insertBefore(section,anchor||null);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
