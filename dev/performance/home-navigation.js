'use strict';
/* One clear route back to the guided task chooser. No USB disconnect, RAM/NVM
 * write or hard cancellation of an in-flight serial request is allowed here. */
const ELMOS_HOME_NAVIGATION=(()=>{
 const $=id=>document.getElementById(id);
 let navigating=false;
 let targetView='guided';
 const api=()=>window.ELMOS_GUIDED_API;
 const archive=()=>window.ELMOS_ARCHIVE;
 const logger=()=>window.ELMOS_TEST_LOGGER;
 const guided=()=>window.ELMOS_GUIDED;
 function situation(){
  const safety=api()?.navigationSafety?.()||{};
  const recording=!!logger()?.isBusy?.();
  const measuring=!!safety.measuring||!!archive()?.isMeasuring;
  const automationBusy=!!window.ELMOS_AUTO_RUN?.isBusy?.()||!!window.ELMOS_AUTO_TEST?.isBusy?.()||!!window.ELMOS_CLIMATE?.isBusy?.();
  const critical=!!safety.critical||!!archive()?.isFinishing||!!guided()?.hasPendingOperation?.()||automationBusy;
  const record=archive()?.current;
  // An open archive record can belong to an already verified, finished
  // calibration. Never treat that record as an abortable draft.
  const completed=!critical&&!recording&&!measuring&&!!guided()?.hasVerifiedCompletion?.()&&
   (!archive()?.active||(['calibration','output'].includes(record?.type)&&!!record?.chipUID&&record.chipUID===api()?.state?.()?.uid));
  const unfinished=!!archive()?.active||!!guided()?.hasUnfinishedTask?.()||recording||measuring;
  return {critical,recording,measuring,unfinished,completed,archiveType:record?.type||null};
 }
 function displayProblem(message){
  const e=$('guidedHomeConfirmMessage');
  if(e)e.textContent=message;
  const status=$('guidedHomeConfirmStatus');
  if(status){status.textContent='';status.hidden=true}
 }
 function closeDialog(){
  const dialog=$('guidedHomeConfirm');
  if(dialog?.open)dialog.close();
 }
 function homeNow(){
  api()?.closeSettings?.();
  archive()?.close?.();
  const g=guided();
  if(!g?.open||!g?.resetForHome)throw Error('Geführte Startseite nicht verfügbar. Bitte Webseite aktualisieren.');
  if(!g.isOpen?.())g.open();
  if(!g.isOpen?.()||!g.resetForHome())throw Error('Geführte Startseite konnte nicht geöffnet werden.');
  if(location.hash==='#nvm-rechner')history.replaceState(history.state,'',location.pathname+location.search);
  document.title='ELMOS E703.11 – Kalibrierassistent';
  window.scrollTo({top:0,behavior:'auto'});
  closeDialog();
  return true;
 }
 function classicNow(){
  api()?.closeSettings?.();
  archive()?.close?.();
  const g=guided();
  if(!g?.isOpen?.()){
   // A shared tool can be displayed while the guided workspace is unmounted.
   g?.close?.();closeDialog();return true;
  }
  // Pending sensor-swap selection is a UI state, not an active chip command.
  // Reset only after the existing navigation safety checks have passed.
  g.resetForHome?.();
  g.close?.();
  if(g.isOpen?.())throw Error('Die geführte Aufgabe konnte nicht sicher verlassen werden.');
  document.title='ELMOS E703.11 – Kalibrierassistent';
  window.scrollTo({top:0,behavior:'auto'});
  closeDialog();
  return true;
 }
 async function completeAndNavigate(target){
  if(navigating||!situation().completed)return false;
  navigating=true;
  try{
   api()?.closeSettings?.();
   // Same regular finalisation as the former footer task-overview button:
   // persist the completed archive before clearing local calibration inputs.
   if(!await guided()?.returnToTasks?.())return false;
   return target==='classic'?classicNow():homeNow();
  }catch(error){
   window.alert('Abgleich konnte nicht abgeschlossen werden: '+String(error.message||error));
   return false;
  }finally{navigating=false;}
 }
 function requestTarget(target){
  if(navigating||api()?.state?.()?.connectionPreparing)return false;
  targetView=target;
  const s=situation(),dialog=$('guidedHomeConfirm');
  if(s.completed){void completeAndNavigate(target);return false;}
  if(!s.critical&&!s.unfinished)return target==='classic'?classicNow():homeNow();
  if(!dialog)return false;
  const abort=$('guidedHomeAbort'),stay=$('guidedHomeStay'),save=$('guidedHomeSave');
  const recoverable=!s.critical&&s.archiveType==='calibration'&&!!api()?.recoveryAvailable?.();
  if(save){save.hidden=!recoverable;save.disabled=!recoverable;}
  abort?.classList?.toggle('primary',!recoverable);
  const title=$('guidedHomeConfirmTitle');if(title)title.textContent=recoverable?'Abgleich wirklich verlassen?':'Zur geführten Startseite?';
  const destination=target==='classic'?'klassischen Ansicht':'geführten Aufgabenauswahl';
  if(stay)stay.textContent='Vorgang fertig machen';
  if(abort){
   abort.hidden=s.critical;
   abort.disabled=s.critical;
   abort.textContent=target==='classic'?'Vorgang abbrechen & zu Klassisch':
    'Vorgang abbrechen & zur Aufgabenauswahl';
  }
  if(s.critical){
   displayProblem('Ein Sensor- oder Schreibvorgang ist noch aktiv. Dieser darf zum Schutz der NVM-/RAM-Daten und des USB-Protokolls nicht unterbrochen werden. Bitte den Vorgang fertig machen und danach zur '+destination+' wechseln.');
  }else{
   const kind=s.recording?'Testaufzeichnung':s.archiveType==='verification'?'Nachmessung':
    s.archiveType==='calibration'?'Kalibrierung':s.archiveType==='output'?'Ausgangskonfiguration':
    s.measuring?'Messung':'angefangener Vorgang';
   displayProblem('Aktive Aufgabe: '+kind+'. Möchtest du den Vorgang abbrechen und zur '+destination+' wechseln? Bereits gespeicherte Messwerte bleiben im Archiv. Eine laufende Leseantwort wird sicher beendet; der Sensor wird nicht getrennt. Temporäre DSP-/AODO-Werte werden nach Möglichkeit verifiziert wiederhergestellt. Andere RAM-Einstellungen (z. B. AFE) bleiben bestehen. Es erfolgt kein neues NVM-Schreiben.'+(api()?.navigationSafety?.()?.nvmDone?' Bereits programmierte NVM-Daten im Sensor bleiben unverändert.':''));
  }
  if(recoverable){
   if(stay)stay.textContent='Abbrechen';
   if(abort)abort.textContent='Ohne Speichern verlassen';
   displayProblem('Der Abgleich ist noch nicht abgeschlossen. Möchtest du den aktuellen Stand für eine spätere Wiederherstellung sichern? Die Datei wird der Hardware-UID zugeordnet. Es erfolgt kein NVM-Schreiben.');
  }
  if(!dialog.open)dialog.showModal();
  return false;
 }
 function requestHome(){return requestTarget('guided')}
 function requestClassic(){return requestTarget('classic')}
 async function waitForMeasurement(){
  // Abort between read operations, never terminate a Web Serial command mid-frame.
  for(let i=0;i<1200;i++){
   const s=situation();
   if(s.critical)throw Error('Ein geschützter Chipvorgang ist gestartet. Navigation abgebrochen.');
   if(!s.measuring&&!archive()?.isMeasuring)return;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Die aktuelle Leseoperation ist noch nicht beendet. Bitte die Messung prüfen und erneut versuchen.');
 }
 async function abortAndGoHome(saveRecovery=false){
  if(navigating)return false;
  if(situation().critical)return requestHome();
  const abort=$('guidedHomeAbort'),stay=$('guidedHomeStay'),status=$('guidedHomeConfirmStatus'),save=$('guidedHomeSave');
  navigating=true;
  if(abort)abort.disabled=true;
  if(stay)stay.disabled=true;
  if(save)save.disabled=true;
  if(status){status.hidden=false;status.textContent='Vorgang wird sicher beendet und archiviert …'}
  try{
   if(logger()?.isBusy?.()){
    if(!logger()?.active)throw Error('Testaufzeichnung wird gerade gestartet oder gespeichert. Bitte den Vorgang zuerst abschliessen.');
    await logger().abortForHome();
   }else if(situation().measuring){
    api()?.abortActiveMeasurementForHome?.();
    await waitForMeasurement();
   }
   if(situation().critical||situation().measuring||logger()?.isBusy?.())
    throw Error('Ein Vorgang ist noch aktiv. Es wurde nichts verworfen.');
   if(saveRecovery){
    if(!api()?.recoveryAvailable?.()||!api()?.saveRecoverySnapshot)throw Error('Recovery nicht verfügbar. Der Abgleich wurde nicht verworfen.');
    if(status)status.textContent='Recovery-Datei wird gesichert …';
    await api().saveRecoverySnapshot(guided()?.recoveryState?.()||null);
   }
   const abortedType=archive()?.active?archive().current?.type:null;
   if(archive()?.active)await archive().finalise('aborted',{snapshot:null});
   // Also clear classic-mode calibration points: the guided view may have
   // been closed while the same sensor's archive session stayed active.
   if(guided()?.hasUnfinishedTask?.()||abortedType==='calibration'||abortedType==='output')
    await api()?.clearHomeDraft?.({preserveRecovery:saveRecovery});
   return targetView==='classic'?classicNow():homeNow();
  }catch(error){
   if(status){status.hidden=false;status.textContent='Rückkehr nicht möglich: '+String(error.message||error)}
   return false;
  }finally{
   api()?.clearHomeMeasurementAbort?.();
   navigating=false;
   if(abort)abort.disabled=false;
   if(stay)stay.disabled=false;
   if(save)save.disabled=false;
  }
 }
 function requestDialogHome(button){
  const close=$(button.dataset.taskHomeClose),dialog=button.closest('dialog');
  if(!close||!dialog?.open)return false;
  if(situation().critical)return requestHome();
  if(close.disabled){window.alert('Ein Vorgang läuft noch. Bitte zuerst sicher abschliessen.');return false;}
  close.click();
  if(dialog.open)return false;
  return requestHome();
 }
 function init(){
  document.addEventListener('click',event=>{
   const button=event.target.closest?.('[data-task-home-close]');
   if(button){event.preventDefault();requestDialogHome(button);return;}
   if(event.target.closest?.('[data-workspace-home]')){event.preventDefault();requestHome();}
  });
  $('guidedHomeTop')?.addEventListener('click',()=>requestHome());
  $('guidedHomeStay')?.addEventListener('click',closeDialog);
  $('guidedHomeAbort')?.addEventListener('click',()=>{void abortAndGoHome()});
  $('guidedHomeSave')?.addEventListener('click',()=>{void abortAndGoHome(true)});
  $('guidedHomeConfirm')?.addEventListener('cancel',event=>{
   if(navigating)event.preventDefault();
  });
 }
 return {init,requestHome,requestClassic,requestDialogHome,situation,abortAndGoHome};
})();
if(typeof window!=='undefined')window.ELMOS_HOME_NAVIGATION=ELMOS_HOME_NAVIGATION;
if(typeof document!=='undefined'){
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ELMOS_HOME_NAVIGATION.init);
 else ELMOS_HOME_NAVIGATION.init();
}
