'use strict';
(function(){
 const C=window.ELMOS_MODULAR_CORE, api=()=>window.ELMOS_MODULAR_API, $=id=>document.getElementById(id), prefix='elmos-dev-modular-v1:';
 let project=null,snapshot=null,busy=false;
 const text=(id,v)=>{$(id).textContent=v;};
 function message(v,error=false){text('mcStatus',v);$('mcStatus').className=error?'callout error':'callout';}
 function save(){const p=C.validate(project),data=JSON.stringify(p);localStorage.setItem(prefix+p.id,data);if(localStorage.getItem(prefix+p.id)!==data)throw Error('Lokale Speicherung fehlgeschlagen – JSON herunterladen.');list();}
 function list(){const select=$('mcProjects'),chosen=project?.id||select.value;select.replaceChildren(new Option('Projekt auswählen',''));for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!k?.startsWith(prefix))continue;try{const p=C.validate(JSON.parse(localStorage.getItem(k)));select.add(new Option('User-ID '+p.userId+' · UID '+p.uid+' · '+p.stage+' · '+p.updated.slice(0,16),p.id));}catch(_){}}select.value=chosen||'';}
 const attached=()=>{try{return project&&snapshot&&C.assertSensor(project,snapshot)}catch(_){return false;}};
 function render(){
  text('mcIdentity',project?'Projekt '+project.id+' · Chip-UID '+project.uid+' · User-ID '+project.userId+' (0x'+project.userId.toString(16).toUpperCase().padStart(4,'0')+')'+(project.demo?' · DEMO':''):'Noch kein Projekt gewählt.');
  text('mcConnection',snapshot?'Verbunden: '+snapshot.uid+(attached()?' · Zuordnung bestätigt':' · Projekt nicht bestätigt'):'Sensor noch nicht geprüft.');
  if(project)$('mcStage').value=project.stage;
  const refs=api()?.refs(),active=api()?.points()||[], body=$('mcPoints');body.replaceChildren();
  const n=Number(refs?.calPointCount)||0, keys=['lo',...Array.from({length:Math.max(0,n-2)},(_,i)=>'extra'+(i+1)),'hi'];
  for(const k of keys){const extra=k.startsWith('extra'),p=extra?refs['calExtra'+k.slice(5)+'Pressure']:refs?.[k==='lo'?'pmin':'pmax'],t=extra?refs['calExtra'+k.slice(5)+'Temp']:refs?.[k==='lo'?'calLoTemp':'calHiTemp'];const saved=project?.draft?.points.find(x=>C.key(x)===k),live=active.find(x=>C.key(x)===k);
   const tr=document.createElement('tr');for(const val of [p+' '+(refs?.calUnit||''),t+' °C',live&&saved&&live.at===saved.at?'Aufgenommen':saved?'Gesichert / laden':'Offen',saved?String(saved.adc_s):'—']){const td=document.createElement('td');td.textContent=val;tr.append(td);}
   const td=document.createElement('td'),b=document.createElement('button');b.type='button';b.textContent=saved?'Neu messen':'Aufnehmen';b.disabled=busy||!attached();b.onclick=()=>run(async()=>{await check();if(project.draft)await api().restore(project.draft);else if(api().points().length)throw Error('Fremde aktive Messpunkte zuerst sichern oder verwerfen.');const result=await api().capture(k);C.saveDraft(project,result.snapshot,result.draft);save();message('Messpunkt gespeichert.');});td.append(b);tr.append(td);body.append(tr);
  }
  const therm=$('mcThermal');therm.replaceChildren();for(const t of project?.thermal||[]){const li=document.createElement('li');li.textContent=t.temperature+' °C · ADC_T '+t.adc_t+' · '+t.stage+' · '+C.thermalStatus(t,snapshot,project.stage);therm.append(li);}
  text('mcProgress',String(project?.draft?.points.length||0)+' / '+n+' Druck-/TK-Messpunkte · '+(project?.thermal.length||0)+' separate Temperaturreferenzen');
  for(const id of ['mcCaptureTemp','mcConfigure','mcRestore','mcFit','mcChangeStage','mcAfe','mcFinish'])$(id).disabled=busy||!attached();
  $('mcExport').disabled=busy||!project;$('mcNew').disabled=busy;$('mcCheck').disabled=busy;$('mcLoad').disabled=busy;$('mcImport').disabled=busy;$('mcClose').disabled=busy;
 }
 async function check(){if(!api())throw Error('Modularer Abgleich benötigt die aktuelle DEV-Runtime.');snapshot=await api().snapshot();if(project)C.assertSensor(project,snapshot);return snapshot;}
 async function run(fn){if(busy)return;busy=true;render();try{await fn()}catch(e){message(e.message,true)}finally{busy=false;render();}}
 function open(){list();render();$('mcDialog').showModal();}
 function navigate(n){$('mcDialog').close();if(window.ELMOS_GUIDED?.isOpen())window.ELMOS_GUIDED.close({preservePreference:true});if(window.ELMOS_GUIDED?.isOpen())throw Error('Geführten Vorgang zuerst beenden.');window.ELMOS_GUIDED_API.navigate(n);}
 function init(){
  $('mcLaunch').onclick=open;$('mcClose').onclick=()=>{if(!busy)$('mcDialog').close();};$('mcDialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  $('mcNew').onclick=()=>run(async()=>{if(project&&!confirm('Neues Projekt anlegen? Das bisherige Projekt bleibt gespeichert.'))return;if(api().points().length)throw Error('Aktive Messpunkte zuerst sichern oder verwerfen.');snapshot=await api().snapshot();project=C.create(snapshot,crypto.randomUUID(),$('mcStage').value);save();message('Projekt angelegt. AFE und Messplan einstellen.');});
  $('mcCheck').onclick=()=>run(async()=>{await check();message('Chip-UID, User-ID und Original-NVM geprüft.');});
  $('mcLoad').onclick=()=>run(async()=>{const id=$('mcProjects').value;if(!id)throw Error('Projekt auswählen.');project=C.validate(JSON.parse(localStorage.getItem(prefix+id)));snapshot=null;message('Projekt geladen. Sensor prüfen.');});
  $('mcImport').onchange=()=>run(async()=>{const f=$('mcImport').files[0];if(!f)return;if(f.size>5e6)throw Error('Projektdatei zu gross.');const p=C.validate(JSON.parse(await f.text())),old=localStorage.getItem(prefix+p.id);if(old&&old!==JSON.stringify(p)&&!confirm('Projekt-ID bereits vorhanden. Lokalen Stand durch diese Datei ersetzen?'))return;project=p;snapshot=null;save();message('Importiert. Vor Verwendung Sensor prüfen.');$('mcImport').value='';});
  $('mcExport').onclick=()=>run(async()=>{const a=document.createElement('a'),u=URL.createObjectURL(new Blob([JSON.stringify(C.validate(project),null,2)],{type:'application/json'}));a.href=u;a.download=C.filename(project);a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);});
  $('mcConfigure').onclick=()=>run(async()=>{await check();if(project.draft)throw Error('Messplan enthält gesicherte Punkte. Erst Fertigungszustand wechseln oder bestehende Punkte verwenden.');api().configure($('mcModel').value,...['mcPmin','mcPmax','mcT1','mcT2'].map(id=>Number($(id).value)));message('Messplan übernommen. Messpunkte sind frei wählbar.');});
  $('mcCaptureTemp').onclick=()=>run(async()=>{await check();const result=await api().temperature(Number($('mcTemperature').value));C.thermal(project,result.snapshot,result.record);save();message('Separate ADC_T-Referenz gespeichert (keine Druckkompensation berechnet).');});
  $('mcRestore').onclick=()=>run(async()=>{await check();if(!project.draft)throw Error('Keine gesicherten Druck-/TK-Punkte.');await api().restore(project.draft);message('Messpunkte wiederhergestellt; keine Schreibfreigabe übernommen.');});
  $('mcChangeStage').onclick=()=>run(async()=>{await check();const next=$('mcStage').value;if(next===project.stage)return;if(!confirm('Mechanischer Zustand geändert? Druck-/TK-Punkte werden als Historie behalten und müssen neu aufgenommen werden. Temperaturreferenzen werden als prüfpflichtig markiert.'))return;const current=api().points();if(current.length&&(!project.draft||!C.eq(current,project.draft.points)))throw Error('Andere aktive Messpunkte vorhanden.');const nextProject=C.clone(project);C.stage(nextProject,next);const old=project;project=nextProject;try{save();api().clear();}catch(e){project=old;save();throw e;}message('Fertigungszustand geändert. Neue Druck-/TK-Messung erforderlich.');});
  $('mcAfe').onclick=()=>run(async()=>{await check();navigate(1);});
  $('mcFit').onclick=()=>run(async()=>{await check();if(!project.draft)throw Error('Keine Messpunkte.');await api().restore(project.draft);api().fit();message('Berechnet. Bestehende DSP-/NVM-Prüfungen sind weiterhin Pflicht.');navigate(3);});
  $('mcFinish').onclick=()=>run(async()=>{await check();if(!project.draft)throw Error('Keine Messpunkte.');await api().restore(project.draft);if(!api().ready())throw Error('Messmatrix unvollständig.');navigate(3);});
  window.ELMOS_MODULAR={open};
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();