/* Automation preview: clear entry points on existing task screens. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
let task='verify',dialog;
function launch(mode){
 if(!window.ELMOS_AUTO_CAL?.isEnabled()){alert('Automatisierung zuerst in den App-Einstellungen aktivieren.');return}
 if(window.ELMOS_ARCHIVE?.active||window.ELMOS_TEST_LOGGER?.isBusy()||window.ELMOS_AUTO_TEST?.isBusy()||window.ELMOS_CLIMATE?.isBusy()){alert('Bitte zuerst den laufenden Vorgang abschliessen.');return}
 task=mode;for(const b of dialog.querySelectorAll('[data-axis]'))b.hidden=!window.ELMOS_BETA.task(mode,b.dataset.axis);dialog.querySelector('h2').textContent=mode==='logging'?'Automatisches Test / Logging':'Automatische Nachmessung';
 dialog.querySelector('p').textContent=mode==='logging'?'Prüfprofil automatisch abfahren und Rohdaten als Testaufzeichnung speichern.':'Prüfprofil automatisch abfahren und Sensorabweichungen bewerten.';
 window.ELMOS_GUIDED_API?.closeSettings?.();
 if(!dialog.open)dialog.showModal()
}
function choose(axis){if(!window.ELMOS_BETA.task(task,axis))return;dialog.close();if(axis==='pressure')window.ELMOS_AUTO_TEST?.open(task);else window.ELMOS_CLIMATE?.open(task,axis)}

/* Explicit allowlist: confirmation and warning dialogs are never light-dismissed. */
const installedDialogs=new WeakSet();
const dialogSpecs=[
 ['autoTaskChooser','autoTaskClose',true],
 ['acDialog','acClose',true,()=>window.ELMOS_AUTO_RUN?.snapshot?.()],
 ['atDialog','atClose',true,()=>window.ELMOS_AUTO_TEST?.snapshot?.()],
 ['clDialog','clClose',true,()=>window.ELMOS_CLIMATE?.snapshot?.()],
 // Stable lab dialog remains untouched.
];
function outside(d,e){
 const r=d.getBoundingClientRect();
 return e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom);
}
function setupDialog(id,closeId,header,snapshot){
 const d=$(id),close=$(closeId);
 if(!d||!close||installedDialogs.has(d))return;
 installedDialogs.add(d);
 if(header){
  const title=d.querySelector('h2');
  if(title){
   const row=document.createElement('div');row.className='automation-dialog-header';
   title.before(row);row.append(title,close);close.textContent='Schliessen';
  }
 }
 function canDismiss(){
  const r=snapshot?.();
  return d.open&&!close.disabled&&!r?.ventError&&!r?.pressureError&&!r?.ctsStopError;
 }
 let startedOutside=false;
 d.addEventListener('pointerdown',e=>{startedOutside=e.isPrimary&&e.button===0&&outside(d,e)});
 d.addEventListener('pointercancel',()=>{startedOutside=false});
 d.addEventListener('click',e=>{
  const dismiss=startedOutside&&outside(d,e);startedOutside=false;
  if(dismiss){e.preventDefault();e.stopPropagation();if(canDismiss())close.click()}
 });
 d.addEventListener('cancel',e=>{e.preventDefault();if(canDismiss())close.click()});
 d.addEventListener('close',()=>{startedOutside=false});
}
// Move only when necessary: preserve manual order, focus and keyboard tab order.
function prioritizeAutomationCards(){
 const grid=document.querySelector('#gwPage0 .gw-columns');
 if(!grid||grid.closest('.gw-task-group'))return;
 const cards=['acTile','autoVerifyHome','autoLoggingHome','clTile']
  .map(id=>$(id)).filter(el=>el&&el.parentElement===grid);
 cards.forEach((card,index)=>{
  const current=grid.children[index];
  if(current!==card)grid.insertBefore(card,current||null);
 });
}
function markAutomation(id){
 const el=$(id);if(!el||el.classList.contains('automation-marked'))return;
 el.classList.add('automation-marked');
 const tag=document.createElement('span');tag.className='automation-tag';tag.textContent='AUTOMATISIERT · BETA';
 if(el.classList.contains('gw-choice')&&el.querySelector('strong')){tag.textContent='BETA';el.querySelector('strong').append(' ',tag)}else el.prepend(tag);
}

function mount(){
 dialog=document.createElement('dialog');dialog.id='autoTaskChooser';dialog.innerHTML='<div class="task-dialog-header"><h2></h2><button type="button" class="guided-home-top task-dialog-home" data-task-home-close="autoTaskClose" title="Zur Aufgabenauswahl">↩ Aufgabenauswahl</button></div><p></p><div class="automation-choices"><button type="button" data-axis="pressure"><strong>Nur Druck</strong><small>DPI 520 / PACE</small></button><button type="button" data-axis="temperature"><strong>Nur Temperatur</strong><small>CTS Klimaschrank</small></button><button type="button" data-axis="combined"><strong>Druck + Temperatur</strong><small>DPI / PACE + CTS</small></button></div><button type="button" id="autoTaskClose">Zurück</button>';
 document.body.append(dialog);for(const b of dialog.querySelectorAll('[data-axis]'))b.onclick=()=>choose(b.dataset.axis);$('autoTaskClose').onclick=()=>dialog.close();
 const style=document.createElement('style');style.textContent='#autoTaskChooser{width:min(640px,94vw);border:1px solid #8196aa;border-radius:14px;padding:22px;background:Canvas;color:CanvasText}#autoTaskChooser::backdrop{background:#0007}.automation-choices{display:grid;gap:10px;margin:16px 0}.automation-choices button{display:grid;gap:4px;text-align:left}.automation-entry{margin:12px 0;padding:12px;border:1px solid #8196aa66;border-radius:9px;display:flex;flex-wrap:wrap;gap:12px;align-items:center}.automation-entry>div{flex:1;min-width:180px}.automation-entry small{display:block}.automation-entry button{flex-shrink:0}.automation-entry[hidden]{display:none!important}';style.textContent+=`
.gw-choice.automation-marked{border-color:var(--blue,#3578a6);border-inline-start:3px solid var(--blue,#3578a6);background:color-mix(in srgb,var(--blue,#3578a6) 5%,var(--paper,Canvas))}
.automation-tag{display:inline-flex;align-items:center;align-self:flex-start;width:max-content;max-width:100%;padding:3px 7px;border-radius:5px;border:1px solid color-mix(in srgb,var(--blue,#3578a6) 38%,transparent);color:var(--blue,#3578a6);background:color-mix(in srgb,var(--blue,#3578a6) 8%,var(--paper,Canvas));font-size:10px;font-weight:700;letter-spacing:.055em;line-height:1.4}
.automation-entry.automation-marked{border-inline-start:3px solid var(--blue,#3578a6)}
.automation-dialog-header{position:sticky;top:0;z-index:5;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:8px 0 12px;background:Canvas;border-bottom:1px solid color-mix(in srgb,CanvasText 15%,transparent)}
.automation-dialog-header h2{margin:0;min-width:0;overflow-wrap:anywhere}
.automation-dialog-header button{flex-shrink:0;margin:0}
@media(max-width:480px){.automation-dialog-header h2{font-size:16px}.automation-dialog-header button{padding:6px 9px}}
`;document.head.append(style);
 function homeCard(id,mode,anchor){
  if(!anchor||$(id)||!window.ELMOS_BETA.taskAvailable(mode))return;
  const b=document.createElement('button');b.type='button';b.id=id;b.className='gw-choice';b.innerHTML='<span class="gw-choice-icon" aria-hidden="true">'+(mode==='logging'?'◷':'↕')+'</span><strong>'+(mode==='logging'?'Automatisches Test / Logging':'Automatische Nachmessung')+'</strong><small></small>';b.querySelector('small').textContent=[['pressure','Druck'],['temperature','Temperatur'],['combined','Druck + Temperatur']].filter(([axis])=>window.ELMOS_BETA.task(mode,axis)).map(([,label])=>label).join(' · ')+' automatisch';b.onclick=()=>launch(mode);if(anchor.closest('.gw-task-group'))anchor.parentElement.append(b);else anchor.after(b)
 }
 function entry(id,mode,anchor){
  if(!anchor||$(id)||!window.ELMOS_BETA.taskAvailable(mode))return;
  const box=document.createElement('div');box.id=id;box.className='automation-entry';box.innerHTML='<div><strong>'+(mode==='logging'?'Automatisches Test / Logging':'Automatische Nachmessung')+'</strong><small>Druck, Temperatur oder beide automatisch anfahren.</small></div><button class="primary" type="button">Automatisch starten</button>';box.querySelector('button').onclick=()=>launch(mode);anchor.after(box)
 }
 function render(){
  homeCard('autoVerifyHome','verify',document.querySelector('#gwPage0 [data-gw-task="verification"]'));
  homeCard('autoLoggingHome','logging',document.querySelector('#gwPage0 [data-gw-task="testlog"]'));
  entry('autoVerifyEntry','verify',$('arViewSubtitle'));
  entry('autoLoggingEntry','logging',document.querySelector('#tlConfig h3'));
  for(const id of ['acTile','clTile','autoVerifyHome','autoLoggingHome','autoVerifyEntry','autoLoggingEntry'])markAutomation(id);
  prioritizeAutomationCards();
  for(const spec of dialogSpecs)setupDialog(...spec);
  const v=$('autoVerifyEntry');if(v){const hide=window.ELMOS_ARCHIVE?.view!=='verification'||window.ELMOS_ARCHIVE?.active;if(v.hidden!==!!hide)v.hidden=!!hide}
 }
 render();new MutationObserver(render).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','class']});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount()
})();