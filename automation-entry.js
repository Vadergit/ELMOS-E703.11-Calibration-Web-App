/* Automation preview: clear entry points on existing task screens. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
let task='verify',dialog;
function launch(mode){
 if(!window.ELMOS_AUTO_CAL?.isEnabled()){const toggle=$('acEnabled');if(toggle&&!toggle.checked)toggle.click()}
 if(!window.ELMOS_AUTO_CAL?.isEnabled()){alert('Automatisierung zuerst in den App-Einstellungen aktivieren.');return}
 if(window.ELMOS_ARCHIVE?.active||window.ELMOS_TEST_LOGGER?.isBusy()||window.ELMOS_AUTO_TEST?.isBusy()||window.ELMOS_CLIMATE?.isBusy()){alert('Bitte zuerst den laufenden Vorgang abschliessen.');return}
 task=mode;dialog.querySelector('h2').textContent=mode==='logging'?'Automatisches Test / Logging':'Automatische Nachmessung';
 dialog.querySelector('p').textContent=mode==='logging'?'Prüfprofil automatisch abfahren und Rohdaten als Testaufzeichnung speichern.':'Prüfprofil automatisch abfahren und Sensorabweichungen bewerten.';
 window.ELMOS_GUIDED_API?.closeSettings?.();
 if(!dialog.open)dialog.showModal()
}
function choose(axis){dialog.close();if(axis==='pressure')window.ELMOS_AUTO_TEST.open(task);else window.ELMOS_CLIMATE.open(task,axis)}
function mount(){
 dialog=document.createElement('dialog');dialog.id='autoTaskChooser';dialog.innerHTML='<h2></h2><p></p><div class="automation-choices"><button type="button" data-axis="pressure"><strong>Nur Druck</strong><small>DPI 520 / PACE</small></button><button type="button" data-axis="temperature"><strong>Nur Temperatur</strong><small>CTS Klimaschrank</small></button><button type="button" data-axis="combined"><strong>Druck + Temperatur</strong><small>DPI / PACE + CTS</small></button></div><button type="button" id="autoTaskClose">Zurück</button>';
 document.body.append(dialog);for(const b of dialog.querySelectorAll('[data-axis]'))b.onclick=()=>choose(b.dataset.axis);$('autoTaskClose').onclick=()=>dialog.close();
 const style=document.createElement('style');style.textContent='#autoTaskChooser{width:min(640px,94vw);border:1px solid #8196aa;border-radius:14px;padding:22px;background:Canvas;color:CanvasText}#autoTaskChooser::backdrop{background:#0007}.automation-choices{display:grid;gap:10px;margin:16px 0}.automation-choices button{display:grid;gap:4px;text-align:left}.automation-entry{margin:12px 0;padding:12px;border:1px solid #8196aa66;border-radius:9px;display:flex;flex-wrap:wrap;gap:12px;align-items:center}.automation-entry>div{flex:1;min-width:180px}.automation-entry small{display:block}.automation-entry button{flex-shrink:0}.automation-entry[hidden]{display:none!important}';document.head.append(style);
 function homeCard(id,mode,anchor){
  if(!anchor||$(id))return;
  const b=document.createElement('button');b.type='button';b.id=id;b.className='gw-choice';b.innerHTML='<span class="gw-choice-icon">'+(mode==='logging'?'◷':'↕')+'</span><strong>'+(mode==='logging'?'Automatisches Test / Logging':'Automatische Nachmessung')+'</strong><small>Druck · Temperatur · kombiniert</small>';b.onclick=()=>launch(mode);anchor.after(b)
 }
 function entry(id,mode,anchor){
  if(!anchor||$(id))return;
  const box=document.createElement('div');box.id=id;box.className='automation-entry';box.innerHTML='<div><strong>'+(mode==='logging'?'Automatisches Test / Logging':'Automatische Nachmessung')+'</strong><small>Druck, Temperatur oder beide automatisch anfahren.</small></div><button class="primary" type="button">Automatisch starten</button>';box.querySelector('button').onclick=()=>launch(mode);anchor.after(box)
 }
 function render(){
  homeCard('autoVerifyHome','verify',document.querySelector('#gwPage0 [data-gw-task="verification"]'));
  homeCard('autoLoggingHome','logging',document.querySelector('#gwPage0 [data-gw-task="testlog"]'));
  entry('autoVerifyEntry','verify',$('arViewSubtitle'));
  entry('autoLoggingEntry','logging',document.querySelector('#tlConfig h3'));
  const v=$('autoVerifyEntry');if(v){const hide=window.ELMOS_ARCHIVE?.view!=='verification'||window.ELMOS_ARCHIVE?.active;if(v.hidden!==!!hide)v.hidden=!!hide}
 }
 render();new MutationObserver(render).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','class']});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount()
})();