'use strict';
/* Personal report defaults are browser-local; snapshot only when a new record starts. */
const ELMOS_PERSONAL_PROFILE=(()=>{
 const key='elmos-personal-profile-v1';
 const limits={firstName:60,lastName:60,initials:20,company:120,department:120,location:160,externalInstruments:3000,instrumentCertificate:200};
 function normalize(value){return Object.fromEntries(Object.entries(limits).map(([k,max])=>[k,typeof value?.[k]==='string'?value[k].trim().slice(0,max):'']))}
 function read(storage){try{return normalize(JSON.parse((storage||localStorage).getItem(key)||'{}'))}catch{return normalize({})}}
 function save(value,storage){const profile=normalize(value);(storage||localStorage).setItem(key,JSON.stringify(profile));return profile}
 function operator(p){return [p?.firstName,p?.lastName].filter(Boolean).join(' ')||p?.initials||''}
 const defaults=new WeakMap();
 function applyDefault(field,value){if(!field)return;if(!defaults.has(field)?!field.value:field.value===defaults.get(field)){field.value=value;defaults.set(field,value)}}
 function applyDefaults(){const p=read();applyDefault(document.getElementById('arVerificationOperator'),operator(p));applyDefault(document.getElementById('arVerificationLocation'),p.location);applyDefault(document.getElementById('tlOperator'),operator(p));applyDefault(document.getElementById('arVerificationInstruments'),p.externalInstruments);applyDefault(document.getElementById('arVerificationCertificate'),p.instrumentCertificate)}
 function mount(){
  const dialog=document.getElementById('personalProfilePage'),open=document.getElementById('personalProfileOpen'),form=document.getElementById('personalProfileForm'),status=document.getElementById('personalProfileStatus'),back=document.getElementById('personalProfileBack');
  if(!dialog||!open||!form||!status||!back)return;
  let baseline=read();
  const values=()=>normalize(Object.fromEntries(Object.keys(limits).map(k=>[k,form.elements.namedItem(k).value])));
  const dirty=()=>JSON.stringify(values())!==JSON.stringify(baseline);
  function feedback(message,state=''){status.textContent=message;status.dataset.state=state}
  function load(){baseline=read();for(const k of Object.keys(limits))form.elements.namedItem(k).value=baseline[k];feedback('')}
  form.addEventListener('input',()=>feedback(dirty()?'Ungespeicherte Angaben':'',dirty()?'dirty':''));
  function canClose(){return !dirty()||window.confirm(document.documentElement.lang==='en'?'Discard unsaved personal details?':'Ungespeicherte persönliche Angaben verwerfen?')}
  open.addEventListener('click',()=>{load();const gear=document.getElementById('settingsOpen');if(!document.getElementById('settingsPanel').hidden)gear.click();dialog.showModal()});
  form.addEventListener('submit',e=>{e.preventDefault();try{save(Object.fromEntries(Object.keys(limits).map(k=>[k,form.elements.namedItem(k).value])));applyDefaults();load();feedback('Persönliche Angaben gespeichert.','saved')}catch(e){feedback('Speichern fehlgeschlagen: '+(e.message||e),'error')}});
  back.addEventListener('click',()=>{if(canClose())dialog.close()});
  dialog.addEventListener('cancel',e=>{if(!canClose())e.preventDefault()});
  dialog.addEventListener('close',()=>{document.getElementById('settingsOpen')?.focus()});
  window.addEventListener('storage',e=>{if(e.key===key||e.key===null){applyDefaults();if(!dialog.open)load()}});
  applyDefaults();
 }
 return {normalize,read,save,operator,applyDefault,applyDefaults,mount};
})();
if(typeof window!=='undefined'){window.ELMOS_PERSONAL_PROFILE=ELMOS_PERSONAL_PROFILE;if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ELMOS_PERSONAL_PROFILE.mount,{once:true});else ELMOS_PERSONAL_PROFILE.mount()}
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_PERSONAL_PROFILE;
