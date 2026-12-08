'use strict';
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ELMOS_MODULAR_CORE=api})(typeof window==='object'?window:globalThis,function(){
 const schema='elmos-modular-calibration/1', clone=x=>JSON.parse(JSON.stringify(x)), eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const word=x=>Number.isInteger(x)&&x>=0&&x<=65535, uid=x=>typeof x==='string'&&/^[0-9a-f]{6,32}$/i.test(x);
 const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
 const stages=['raw','mounted','final'], key=p=>p.kind==='extra'?'extra'+p.slot:p.kind;
 const validProfile=p=>p&&p.ram&&Object.values(p.ram).length>=10&&Object.values(p.ram).every(word)&&p.gains&&typeof p.gains==='object';
 function validate(p){
  if(!p||p.schema!==schema||!uuid(p.id)||!uid(p.uid)||typeof p.demo!=='boolean'||!stages.includes(p.stage)||!Number.isInteger(p.revision)||p.revision<0||!Array.isArray(p.baseline)||p.baseline.length!==64||!p.baseline.every(word)||!word(p.userId)||!Array.isArray(p.history)||!Array.isArray(p.thermal)||p.history.length>1000||p.thermal.length>1000)throw Error('Ungültiges Kalibrierprojekt.');
  if(p.draft){const d=p.draft;if(d.uid!==p.uid||d.version!==1||!eq(d.words,p.baseline)||!validProfile(d)||!d.reference||!Array.isArray(d.points)||d.points.length>10||new Set(d.points.map(key)).size!==d.points.length||d.points.some(x=>!['lo','hi','extra'].includes(x.kind)||x.kind==='extra'&&(!Number.isInteger(x.slot)||x.slot<1||x.slot>8)||!Number.isFinite(x.pressure)||!Number.isFinite(x.temperature)||!Number.isFinite(x.adc_s)||!Number.isFinite(x.adc_t)||x.temperatureUid!==p.uid||!eq(x.gains,d.gains)))throw Error('Messpunktentwurf ungültig oder fremde UID.');}
  if(p.thermal.some(t=>!t||t.uid!==p.uid||!stages.includes(t.stage)||!Number.isFinite(t.temperature)||t.temperature< -40||t.temperature>125||!Number.isFinite(t.adc_t)||!validProfile(t.profile)||!Array.isArray(t.samples)||t.samples.length<3||t.samples.some(x=>!Number.isFinite(x)||x<=-32768||x>=32767)))throw Error('Temperaturreferenz ungültig.');
  return p;
 }
 function create(snapshot,id,stage='raw'){return validate({schema,id,uid:snapshot.uid,demo:snapshot.demo,userId:snapshot.userId,baseline:clone(snapshot.words),stage,revision:0,created:new Date().toISOString(),updated:new Date().toISOString(),draft:null,plan:null,thermal:[],history:[]});}
 function assertSensor(p,s){validate(p);if(p.uid!==s.uid||p.demo!==s.demo)throw Error('Falscher Sensor oder Demo-/Hardware-Modus.');if(!eq(p.baseline,s.words)||p.userId!==s.userId)throw Error('NVM oder gespeicherte User-ID wurde verändert. Projekt bleibt erhalten; neuen Abgleich anlegen.');return true;}
 function touch(p){p.revision++;p.updated=new Date().toISOString();return validate(p);}
 function saveDraft(p,s,d){assertSensor(p,s);if(d){p.plan=clone(d.reference);if(p.draft&&!eq(p.draft,d))p.history.push({type:'draft',stage:p.stage,at:new Date().toISOString(),draft:clone(p.draft)});p.draft=clone(d);}return touch(p);}
 function stage(p,next){validate(p);if(!stages.includes(next))throw Error('Fertigungszustand ungültig.');if(next===p.stage)return p;if(p.draft)p.history.push({type:'mechanical-change',stage:p.stage,at:new Date().toISOString(),draft:clone(p.draft)});p.draft=null;p.stage=next;return touch(p);}
 function setPlan(p,s,plan){assertSensor(p,s);if(p.draft)throw Error('Gesicherte Messpunkte vorhanden.');if(!plan||typeof plan!=='object'||Object.values(plan).some(v=>typeof v!=='string'))throw Error('Messplan ungültig.');p.plan=clone(plan);return touch(p);}
 function thermal(p,s,t){assertSensor(p,s);p.thermal.push({...clone(t),uid:p.uid,stage:p.stage});return touch(p);}
 function thermalStatus(t,s,stage){if(!s||t.uid!==s.uid)return 'nicht geprüft';if(t.stage!==stage)return 'Montage geändert – erneut prüfen';return eq(t.profile.ram,s.ram)?'Messprofil identisch':'Messprofil verändert – erneut prüfen';}
 function filename(p){validate(p);return 'ELMOS_UserID-'+String(p.userId).padStart(5,'0')+'_UID-'+p.uid+'_Projekt-'+p.id+'.json';}
 return {schema,validate,create,assertSensor,saveDraft,stage,setPlan,thermal,thermalStatus,filename,key,clone,eq};
});