'use strict';
(function(){
 const C=window.ELMOS_MODULAR_CORE, api=()=>window.ELMOS_MODULAR_API, $=id=>document.getElementById(id), prefix='elmos-dev-modular-v1:';
 let project=null,snapshot=null,busy=false,page=0;
 const pages=[["Modularer Abgleich","Module in beliebiger Reihenfolge bearbeiten."],["Kalibrierprojekt","Sensor eindeutig zuordnen, Projekt erstellen oder fortsetzen."],["Messplan & AFE","Referenzpunkte und Frontend für diesen Sensor definieren."],["Temperaturreferenz","ADC_T unabhängig vom Druck bei stabilen Temperaturen aufnehmen."],["Druck & TK","Druck- und TK-Messpunkte in frei wählbarer Reihenfolge aufnehmen."],["Berechnen & Abschluss","Messmatrix prüfen und im geführten Ablauf abschliessen."]];
 const text=(id,v)=>{$(id).textContent=v;};
 function message(v,error=false){text('mcStatus',v);$('mcStatus').hidden=!v;$('mcStatus').className='gw-alert'+(error?' error':'');}
 function save(){const p=C.validate(project),data=JSON.stringify(p);localStorage.setItem(prefix+p.id,data);if(localStorage.getItem(prefix+p.id)!==data)throw Error('Lokale Speicherung fehlgeschlagen – JSON herunterladen.');list();}
 function list(){const select=$('mcProjects'),chosen=project?.id||select.value;select.replaceChildren(new Option('Projekt auswählen',''));for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!k?.startsWith(prefix))continue;try{const p=C.validate(JSON.parse(localStorage.getItem(k)));select.add(new Option('User-ID '+p.userId+' · UID '+p.uid+' · '+p.stage+' · '+p.updated.slice(0,16),p.id));}catch(_){}}select.value=chosen||'';}
 const attached=()=>{try{return project&&snapshot&&window.ELMOS_GUIDED_API?.state?.()?.uid===snapshot.uid&&C.assertSensor(project,snapshot)}catch(_){return false;}};
 const isOpen=()=>!$('modularWorkspace').hidden;
 function setPage(n){if(busy||!Number.isInteger(n)||n<0||n>=pages.length)return false;page=n;message('');render();window.scrollTo({top:0,behavior:'auto'});return true;}
 function render(){
  text('mcTitle',pages[page][0]);text('mcDesc',pages[page][1]);text('mcKicker',page?'Modularer Abgleich · '+pages[page][0]:'Modularer Abgleich · Übersicht');
  for(const el of $('modularWorkspace').querySelectorAll('[data-mc-page]'))el.hidden=Number(el.dataset.mcPage)!==page;
  for(const el of $('modularWorkspace').querySelectorAll('[data-mc-go]')){const selected=Number(el.dataset.mcGo)===page;el.classList.toggle('is-active',selected);el.setAttribute('aria-current',selected?'page':'false');el.disabled=busy;}
  text('mcChip',attached()?'Sensor bestätigt':window.ELMOS_GUIDED_API?.state?.()?.chip?'Sensor verbunden · prüfen':'Kein Sensor bestätigt');$('mcChip').classList.toggle('is-offline',!attached());
  text('mcIdentity',project?'Projekt '+project.id+' · Chip-UID '+project.uid+' · User-ID '+project.userId+' (0x'+project.userId.toString(16).toUpperCase().padStart(4,'0')+')'+(project.demo?' · DEMO':''):'Noch kein Projekt gewählt.');
  text('mcConnection',snapshot?'Verbunden: '+snapshot.uid+(attached()?' · Zuordnung bestätigt':' · Projekt nicht bestätigt'):'Sensor noch nicht geprüft.');
  if(project&&$('mcStage').dataset.project!==project.id){$('mcStage').dataset.project=project.id;$('mcStage').value=project.stage;$('mcTargetId').value=project.targetUserId??project.userId;const r=project.draft?.reference||project.plan;if(r){$('mcModel').value=r.calFitMode==='tk0'?'tk0':Number(r.calTOrder)>0?'tke':'pressure';$('mcPmin').value=r.pmin;$('mcPmax').value=r.pmax;$('mcT1').value=r.calLoTemp;$('mcT2').value=Number(r.calTOrder)>0?r.calExtra1Temp:60;}}
  const refs=project?.draft?.reference||project?.plan||api()?.refs(),active=api()?.points()||[], body=$('mcPoints');body.replaceChildren();
  const n=Number(refs?.calPointCount)||0, keys=['lo',...Array.from({length:Math.max(0,n-2)},(_,i)=>'extra'+(i+1)),'hi'];
  for(const k of keys){const extra=k.startsWith('extra'),p=extra?refs['calExtra'+k.slice(5)+'Pressure']:refs?.[k==='lo'?'pmin':'pmax'],t=extra?refs['calExtra'+k.slice(5)+'Temp']:refs?.[k==='lo'?'calLoTemp':'calHiTemp'];const saved=project?.draft?.points.find(x=>C.key(x)===k),live=active.find(x=>C.key(x)===k);
   const tr=document.createElement('tr');for(const val of [p+' '+(refs?.calUnit||''),t+' °C',live&&saved&&live.at===saved.at?'Aufgenommen':saved?'Gesichert / laden':'Offen',saved?String(saved.adc_s):'—']){const td=document.createElement('td');td.textContent=val;tr.append(td);}
   const td=document.createElement('td'),b=document.createElement('button');b.type='button';b.textContent=saved?'Neu messen':'Aufnehmen';b.disabled=busy||!attached();b.onclick=()=>run(async()=>{await check();if(project.draft)await api().restore(project.draft);else if(api().points().length)throw Error('Fremde aktive Messpunkte zuerst sichern oder verwerfen.');else if(project.plan)api().applyReference(project.plan);const result=await api().capture(k);C.saveDraft(project,result.snapshot,result.draft);save();message('Messpunkt gespeichert.');});td.append(b);tr.append(td);body.append(tr);
  }
  const therm=$('mcThermal');therm.replaceChildren();for(const t of project?.thermal||[]){const li=document.createElement('li');li.textContent=t.temperature+' °C · ADC_T '+t.adc_t+' · '+t.stage+' · '+C.thermalStatus(t,snapshot,project.stage);therm.append(li);}
  text('mcProgress',String(project?.draft?.points.length||0)+' / '+n+' Druck-/TK-Messpunkte · '+(project?.thermal.length||0)+' separate Temperaturreferenzen · '+(project?.history.length||0)+' historische Datensätze');$('mcMeter').max=Math.max(n,1);$('mcMeter').value=project?.draft?.points.length||0;
  const count=project?.draft?.points.length||0, pct=n?Math.round(100*count/n):0; $('mcOverallBar').style.width=pct+'%';$('mcOverallProgress').setAttribute('aria-valuenow',String(pct));
  text('mcProjectState',project?(attached()?'Bestätigt':'Gespeichert · Sensor prüfen'):'Offen');text('mcPlanState',project?.plan||project?.draft?'Definiert':'Offen');text('mcTempState',(project?.thermal.length||0)+' Referenzen');text('mcPressureState',count+' / '+n+' Messpunkte');text('mcFinishState',count&&count===n?'Messmatrix vollständig':'Messpunkte fehlen');text('mcFinishSummary',count+' von '+n+' Messpunkten gespeichert. '+(count&&count===n?'Messprofil und Sensor werden vor Übergabe erneut geprüft.':'Zuerst fehlende Messpunkte aufnehmen.'));
  $('mcFit').disabled=busy||!attached()||!count||count!==n;$('mcFinish').disabled=$('mcFit').disabled;
  for(const id of ['mcCaptureTemp','mcConfigure','mcRestore','mcChangeStage','mcAfe'])$(id).disabled=busy||!attached();
  $('mcExport').disabled=busy||!project; $('mcTargetId').disabled=busy||!attached();$('mcApplyId').disabled=busy||!attached();$('mcNew').disabled=busy;$('mcCheck').disabled=busy;$('mcLoad').disabled=busy;$('mcImport').disabled=busy;$('mcClose').disabled=busy;$('mcOverview').disabled=busy||page===0;$('mcNext').disabled=busy||page===5;for(const el of $('modularWorkspace').querySelectorAll('input:not([type=file]),select'))el.disabled=busy;
 }
 async function check(){if(!api())throw Error('Modularer Abgleich benötigt die aktuelle DEV-Runtime.');snapshot=await api().snapshot();if(project)C.assertSensor(project,snapshot);return snapshot;}
 async function run(fn){if(busy)return;busy=true;render();try{await fn()}catch(e){message(e.message,true)}finally{busy=false;render();}}
 function show(n=0){
  const g=window.ELMOS_GUIDED;if(!g?.isOpen?.())g?.open?.();if(!g?.isOpen?.())throw Error('Geführte Ansicht nicht verfügbar.');
  $('guidedWorkspace').hidden=true;$('modularWorkspace').hidden=false;document.documentElement.classList.add('modular-active','guided-task-open');
  page=n;list();render();window.scrollTo({top:0,behavior:'auto'});return true;
 }
 function open(){
  if(busy||isOpen())return false;
  const g=window.ELMOS_GUIDED;
  if(g?.hasPendingOperation?.()||g?.hasUnfinishedTask?.()||window.ELMOS_TEST_LOGGER?.isBusy?.()||window.ELMOS_ARCHIVE?.isFinishing)return false;
  snapshot=null;const opened=show(0);if(project&&window.ELMOS_GUIDED_API?.state?.()?.chip)void run(async()=>{await check();message('Gespeichertes Projekt und Sensor bestätigt.');});return opened;
 }
 function hide(){ $('modularWorkspace').hidden=true;$('guidedWorkspace').hidden=false;document.documentElement.classList.remove('modular-active'); }
 function home(target='guided'){
  if(!isOpen()||busy||window.ELMOS_GUIDED_API?.navigationSafety?.()?.critical||window.ELMOS_GUIDED_API?.navigationSafety?.()?.measuring)return false;
  hide();const g=window.ELMOS_GUIDED;g.resetForHome();if(target==='classic')g.close();return true;
 }
 function navigate(n){
  const g=window.ELMOS_GUIDED;
  if(!g?.openModularStage)throw Error('Geführte DEV-Seite nicht verfügbar.');
  if(!g.openModularStage(n))throw Error('Geführte Seite konnte nicht sicher geöffnet werden.');
  hide();window.scrollTo({top:0,behavior:'auto'});
 }
 function returnFromAfe(){snapshot=null;show(2);void run(async()=>{await check();message('AFE-Einstellungen geprüft. Sensor bestätigt; Temperatur und Druck können aufgenommen werden.');});}

 function init(){
  $('mcClose').onclick=()=>home();$('mcOverview').onclick=()=>setPage(0);$('mcNext').onclick=()=>setPage(Math.min(page+1,5));
  for(const el of $('modularWorkspace').querySelectorAll('[data-mc-go]'))el.addEventListener('click',()=>setPage(Number(el.dataset.mcGo)));
  $('mcApplyId').onclick=()=>run(async()=>{await check();const v=$('mcTargetId').value.trim();if(!/^\d{1,5}$/.test(v)||Number(v)>65535)throw Error('User-ID 0 bis 65535 eingeben.');api().targetId(Number(v));project.targetUserId=Number(v);save();message('User-ID für den finalen NVM-Abgleich vorgemerkt, nicht geschrieben.');});
  $('mcNew').onclick=()=>run(async()=>{if(project&&!confirm('Neues Projekt anlegen? Das bisherige Projekt bleibt gespeichert.'))return;if(api().points().length)throw Error('Aktive Messpunkte zuerst sichern oder verwerfen.');snapshot=await api().snapshot();project=C.create(snapshot,crypto.randomUUID(),$('mcStage').value);save();message('Projekt angelegt. AFE und Messplan einstellen.');});
  $('mcCheck').onclick=()=>run(async()=>{await check();message('Chip-UID, User-ID und Original-NVM geprüft.');});
  $('mcLoad').onclick=()=>run(async()=>{const id=$('mcProjects').value;if(!id)throw Error('Projekt auswählen.');project=C.validate(JSON.parse(localStorage.getItem(prefix+id)));snapshot=null;message('Projekt geladen. Sensor prüfen.');});
  $('mcImport').onchange=()=>run(async()=>{const f=$('mcImport').files[0];if(!f)return;if(f.size>5e6)throw Error('Projektdatei zu gross.');const p=C.validate(JSON.parse(await f.text())),old=localStorage.getItem(prefix+p.id);if(old&&old!==JSON.stringify(p)&&!confirm('Projekt-ID bereits vorhanden. Lokalen Stand durch diese Datei ersetzen?'))return;project=p;snapshot=null;save();message('Importiert. Vor Verwendung Sensor prüfen.');$('mcImport').value='';});
  $('mcExport').onclick=()=>run(async()=>{const a=document.createElement('a'),u=URL.createObjectURL(new Blob([JSON.stringify(C.validate(project),null,2)],{type:'application/json'}));a.href=u;a.download=C.filename(project);a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);});
  $('mcConfigure').onclick=()=>run(async()=>{await check();if(project.draft)throw Error('Messplan enthält gesicherte Punkte. Erst Fertigungszustand wechseln oder bestehende Punkte verwenden.');api().configure($('mcModel').value,...['mcPmin','mcPmax','mcT1','mcT2'].map(id=>Number($(id).value)));C.setPlan(project,snapshot,api().refs());save();message('Messplan übernommen. Messpunkte sind frei wählbar.');});
  $('mcCaptureTemp').onclick=()=>run(async()=>{await check();if(!$('mcTemperature').value.trim())throw Error('Referenztemperatur eingeben.');const result=await api().temperature(Number($('mcTemperature').value));C.thermal(project,result.snapshot,result.record);save();message('Separate ADC_T-Referenz gespeichert (keine Druckkompensation berechnet).');});
  $('mcRestore').onclick=()=>run(async()=>{await check();if(!project.draft)throw Error('Keine gesicherten Druck-/TK-Punkte.');await api().restore(project.draft);message('Messpunkte wiederhergestellt; keine Schreibfreigabe übernommen.');});
  $('mcChangeStage').onclick=()=>run(async()=>{await check();const next=$('mcStage').value;if(next===project.stage)return;if(!confirm('Mechanischer Zustand geändert? Druck-/TK-Punkte werden als Historie behalten und müssen neu aufgenommen werden. Temperaturreferenzen werden als prüfpflichtig markiert.'))return;const current=api().points();if(current.length&&(!project.draft||!C.eq(current,project.draft.points)))throw Error('Andere aktive Messpunkte vorhanden.');const nextProject=C.clone(project);C.stage(nextProject,next);const old=project;project=nextProject;try{save();api().clear();$('mcStage').value=project.stage;}catch(e){project=old;save();throw e;}message('Fertigungszustand geändert. Neue Druck-/TK-Messung erforderlich.');});
  $('mcAfe').onclick=()=>run(async()=>{await check();if(project.draft)throw Error('AFE darf bei gespeicherten Druck-/TK-Punkten nicht geändert werden.');if(project.plan)api().applyReference(project.plan);navigate(3);});
  $('mcFit').onclick=()=>run(async()=>{await check();if(!project.draft)throw Error('Keine Messpunkte.');await api().restore(project.draft);if(Number.isInteger(project.targetUserId))api().targetId(project.targetUserId);api().fit();message('Berechnet. Bestehende DSP-/NVM-Prüfungen sind weiterhin Pflicht.');navigate(5);});
  $('mcFinish').onclick=()=>run(async()=>{await check();if(!project.draft)throw Error('Keine Messpunkte.');await api().restore(project.draft);if(!api().ready())throw Error('Messmatrix unvollständig.');if(Number.isInteger(project.targetUserId))api().targetId(project.targetUserId);navigate(5);});
  window.ELMOS_MODULAR={open,isOpen,home,returnFromAfe,isBusy:()=>busy};
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();