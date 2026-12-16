'use strict';
/* Guided beta UI. It moves the EXISTING calibrated controls rather than creating
 * a second hardware implementation. All original NVM safety guards remain active.
 * No direct sensor/register operations are performed in this module.
 */
const ELMOS_GUIDED=(()=>{
 const $=id=>document.getElementById(id);
 const steps=[
  ['Aufgabe','Was möchtest du machen?','Wähle die gewünschte Aufgabe.'],
  ['Abgleich planen','Wie genau möchtest du abgleichen?','Lege zuerst fest, wie viele Druckpunkte und Temperaturstufen du benötigst.'],
  ['Sensor vorbereiten','Sensor und Referenzen definieren','Druckbereich, Referenzbedingungen und DSP-Endwert festlegen.'],
  ['Frontend einstellen','AFE optimal einstellen','Brückenpolarität, PGA1, Offset und PGA2 einstellen. Änderungen gehen nur ins RAM und werden rückgelesen.'],
  ['Messpunkte','Jetzt die Referenzen messen','Stelle die angezeigte Temperatur und den Druck ein. Nimm jeden Punkt erst nach dem Stabilisieren auf.'],
  ['Koeffizienten','Kalibrierung berechnen','Die Messwerte ergeben die DSP-Kennlinie. Zuerst berechnen, dann ins Chip-RAM übertragen.'],
  ['DSP verifizieren','Ergebnis unabhängig prüfen','Prüfe echte Druck- und Temperaturbedingungen. Erst erfolgreiche Prüfungen geben NVM frei.'],
  ['Ausgang','Ausgang und Skalierung','Kontrolliere AODO-Ausgangsart, Versorgungsspannung und Zielspannungen.'],
  ['Alarme','Alarme & Fehler (optional)','Ohne Änderungen weitergehen oder Alarme für diesen Sensor konfigurieren, anschliessend im RAM bestätigen.'],
  ['NVM','Sicher im Sensor speichern','Prüfe die Änderungsliste. Die App gleicht die Chip-UID vor dem Schreiben automatisch ab.'],
  ['Fertig','Abschlussprüfung','NVM-Verifikation kontrollieren. Den elektrischen Ausgang vor der Freigabe messen.']
 ];
 let stage=0,task='calibration',root=null,original=[],mode=false,plan=null,signature=null,taskOpening=false;
 let autoPresentation=false,autoPostBootData=null;
 let startWaitCancelled=false,startRecoveryMode=null,startPreparation=null,temperaturePlanning=false;
 let captureHighFirst=false,selectedPoint=0,visited=new Set([0]),poll=null,pendingCapture=null,afeStatsStart=0,afeGainSignature='';
 let latestCapture=null,lastCaptureRenderKey=null,nextSensorBusy=false,nextSensorPending=null,seriesPointFields=null;
 let connectionOpen=false,connectionBusy=false,chipResetPending=false;
 // Shared diagnostic tools use the classic DOM without switching the selected view.
 let toolMode=false;
 let bleConfigBusy=false,bleConfigSession=null,bleConfigLoaded=false,bleLoadAttempt=null,loadBleConfig=null;
 const originalCaptureLabels=new Map();
 const subscriptions=[];
 const subscribe=(el,type,handler)=>{el.addEventListener(type,handler);subscriptions.push({el,type,handler})};
 const defaults={pCount:2,tCount:1,temps:[25],pmin:0,pmax:100,unit:'%',samples:12,outputLimit:30000,orderS:1,orderT:0};
 const state=()=>window.ELMOS_GUIDED_API?.state?.()||{chip:false,points:[],mode:'offline'};
 const VIEW_PREFERENCE_KEY='elmos-ui-last-view-v1';
 const SERIES_PREFERENCE_KEY='elmos-series-transfer-options-v1';
 const seriesOptions=[
  ['plan','Messplan & Referenzpunkte','Bei Abwahl: Planung erneut öffnen.',true],
  ['pga1','PGA1','Bei Abwahl: Wert des neuen Sensors.',true],
  ['pga2','PGA2','Bei Abwahl: Wert des neuen Sensors.',true],
  ['offset','AFE-Offset','Bei Abwahl: auf 0 setzen.',false],
  ['bridgeSupply','Brückenspannung','Bei Abwahl: Wert des neuen Sensors.',true],
  ['bridgeInvert','Brückenpolarität','Bei Abwahl: Wert des neuen Sensors.',true],
  ['filter','ADC-Tiefpass','Bei Abwahl: Standardpreset beim Erstabgleich, sonst vorhandener Filter.',false],
  ['dsp','DSP-Zielbereich','Bei Abwahl: Standardwert (±32’000 Digits).',false],
  ['output','Ausgang & Clipping','Bei Abwahl: Ausgang neu wählen.',true],
  ['alarm','Alarme & Fehler','Bei Abwahl: keine Alarmänderung übernehmen.',true]
 ];
 function readSeriesOptions(){
  let saved={};try{saved=JSON.parse(localStorage.getItem(SERIES_PREFERENCE_KEY)||'{}')||{}}catch(_){}
  return Object.fromEntries(seriesOptions.map(([key,,,fallback])=>[key,typeof saved[key]==='boolean'?saved[key]:fallback]));
 }
 function seriesOptionMarkup(){
  return seriesOptions.map(([key,title,note])=>'<label class="gw-series-option"><input type="checkbox" data-series-option="'+key+'"><span><strong>'+title+'</strong><small>'+note+'</small></span></label>').join('');
 }
 function syncSeriesOptions(){
  const values=nextSensorPending?.selection||readSeriesOptions();
  for(const el of root.querySelectorAll('[data-series-option]')){el.checked=values[el.dataset.seriesOption];el.disabled=nextSensorBusy;}
 }
 function saveSeriesOptions(){
  if(!nextSensorPending||nextSensorBusy)return;
  const values=Object.fromEntries([...root.querySelectorAll('[data-series-option]')].map(el=>[el.dataset.seriesOption,el.checked]));
  nextSensorPending.selection=values;
  try{localStorage.setItem(SERIES_PREFERENCE_KEY,JSON.stringify(values))}catch(_){}
 }
 const rememberedView=()=>{
  try{return localStorage.getItem(VIEW_PREFERENCE_KEY)}catch(_){return null}
 };
 const saveView=view=>{
  // Only the interface choice persists. Never restore a running measurement,
  // a calibration step or hardware write after a browser reload.
  try{localStorage.setItem(VIEW_PREFERENCE_KEY,view)}catch(_){}
 };
 const msg=(text,kind='')=>{const x=$('gwMessage');if(!x)return;x.hidden=!text;x.className='gw-alert'+(kind?' '+kind:'');x.textContent=text||'';if(!text)showStartRecovery(null)};
 function preparationPhase(label,done=null,total=null){
  if(!startPreparation)return;
  startPreparation={label,done,total};syncPreparation();
 }
 function syncPreparation(){
  const panel=$('gwStartPreparation');if(!panel)return;
  const visible=!!startPreparation&&stage===0&&!connectionOpen&&!nextSensorPending;
  panel.hidden=!visible;if(!visible)return;
  $('gwPage0').hidden=true;
  const failed=startRecoveryMode==='error';
  $('gwKicker').textContent='Abgleich vorbereiten';$('gwTitle').textContent=failed?'Abgleichstart unterbrochen':'Sensor wird vorbereitet';$('gwDesc').textContent=failed?'Die Prüfung wurde beendet. Kein automatisches NVM-Schreiben.':'Die Abgleichplanung öffnet sich automatisch nach Abschluss der Prüfungen.';
  const detail=panel.querySelector('.gw-preparation-card p');if(detail)detail.textContent=failed?'Fehlerdetails unten beachten. Erneut versuchen oder Verbindung & Diagnose öffnen.':'Die Sensorprüfungen laufen. Bitte Sensor und Programmer verbunden lassen.';
  $('gwPreparationPhase').textContent=startPreparation.label;
  panel.classList.toggle('gw-start-failed',startRecoveryMode==='error');
  const spinner=panel.querySelector('.gw-preparation-spinner');if(spinner)spinner.hidden=startRecoveryMode==='error';
  const bar=$('gwPreparationProgress'),{done,total}=startPreparation;bar.hidden=failed;$('gwPreparationCount').hidden=failed;
  if(Number.isFinite(total)&&total>0&&Number.isFinite(done)){bar.max=total;bar.value=done;$('gwPreparationCount').textContent=done+' / '+total;}else{bar.removeAttribute('value');$('gwPreparationCount').textContent='';}
  $('gwConnectionToggle').disabled=!failed;
 }
 function showStartRecovery(mode){startRecoveryMode=mode;const box=$('gwStartRecovery');if(!box)return;box.hidden=!mode;$('gwStartRetry').hidden=mode!=='error';$('gwStartDiagnose').hidden=mode!=='error';$('gwStartCancel').textContent=mode==='wait'?'Warten abbrechen':'Abbrechen';$('gwStartCancel').disabled=false;}
 const setText=(id,text)=>{if($(id))$(id).textContent=String(text)};
 const labelNode=id=>{const el=$(id),node=el?.closest('label');if(!node)throw Error('Originales Eingabefeld nicht gefunden: '+id);return node};
 function move(node,target){
  if(typeof node==='string')node=$(node);
  if(typeof target==='string')target=$(target);
  if(!node||!target||!node.parentNode)throw Error('Element für den geführten Modus fehlt.');
  const marker=document.createComment('guided-original');
  node.parentNode.replaceChild(marker,node);target.appendChild(node);original.push({node,marker});
  return node;
 }
 const moveId=(id,dest)=>move($(id),dest);
 const moveLabel=(id,dest)=>move(labelNode(id),dest);
 function restore(){
  for(const [node,text] of originalCaptureLabels)node.textContent=text;
  originalCaptureLabels.clear();
  for(const x of original)if(x.marker.parentNode)x.marker.parentNode.replaceChild(x.node,x.marker);
  original=[];document.querySelectorAll('.gw-point-active').forEach(el=>el.classList.remove('gw-point-active'));
 }
 function UI(){
  const sides=steps.map((v,i)=>'<button type="button" class="gw-sideitem" data-gw-side="'+i+'"><span class="gw-no">'+(i+1)+'</span><span>'+v[0]+'</span></button>').join('');
  return '<div class="gw-shell"><aside class="gw-sidebar"><div class="gw-backlogo"><span>◆</span> E703.11 · Geführter Abgleich</div><nav class="gw-sideitems">'+sides+'</nav><div class="gw-sidebar-footer">Die klassische Ansicht ist über die Einstellungen erreichbar.<div style="margin-top:9px">Laborversion · keine Hardwarefreigabe für NVM</div></div></aside><main class="gw-main"><div class="gw-topline"><span id="gwKicker" class="gw-kicker">Schritt 1</span><div class="gw-connection-top-actions"><span id="gwChipStatus" class="gw-chipstatus"></span><button type="button" id="gwConnectionToggle" class="gw-connection-link">Verbindung &amp; Diagnose</button></div></div><div class="gw-progressbar"><span id="gwProgress"></span></div><div class="gw-heading-row"><div><h2 class="gw-title" id="gwTitle"></h2><p class="gw-desc" id="gwDesc"></p></div><div class="gw-heading-actions"><button class="gw-preset gw-preset-launch" id="gwPresetLaunch" type="button" aria-haspopup="dialog" aria-controls="gwPresetDialog" hidden><strong>Preset laden</strong></button><button type="button" class="guided-home-top workspace-home" id="gwWorkspaceHome" data-workspace-home hidden title="Zur Aufgabenauswahl" aria-label="Home"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg><span>Home</span></button></div></div>'+
   '<section id="gwStartPreparation" class="gw-page gw-start-preparation" hidden aria-live="polite"><div class="gw-preparation-card"><span class="gw-preparation-spinner" aria-hidden="true"></span><div><h3 id="gwPreparationPhase">Abgleich vorbereiten</h3><p>Die Sensorprüfungen laufen. Bitte Sensor und Programmer verbunden lassen.</p><progress id="gwPreparationProgress" aria-label="Fortschritt der aktuellen Prüfung"></progress><span id="gwPreparationCount"></span></div></div></section>'+ '<div id="gwPage0" class="gw-page"><div id="gwQuickConnect" class="sensor-reconnect gw-quick-connect" hidden><div class="gw-quick-copy"><strong>Programmieradapter verbinden</strong><span id="gwQuickHint">Verbindungsart und Schnittstelle wählen.</span></div><div class="gw-quick-actions"><label>Verbindung<select id="gwQuickTransport"><option value="usb">USB</option><option value="ble">Bluetooth</option></select></label><label id="gwQuickBoardWrap">Board<select id="gwQuickBoard"><option value="auto">Automatisch erkennen</option><option value="ssp3">ELMOS SSP3</option><option value="esp32">ESP32-C3 SuperMini</option><option value="promicro">Arduino Pro Micro</option></select></label><label>Schnittstelle<select id="gwQuickInterface"><option value="plc">1-Wire</option><option value="i2c">I²C</option></select></label><button type="button" id="gwQuickConnectButton">USB-Port auswählen &amp; verbinden</button></div></div><div class="gw-task-groups">'+
    '<section class="gw-task-group gw-task-configuration" aria-labelledby="gwTaskHeading-configuration"><div class="gw-task-group-head"><span class="gw-task-group-icon" aria-hidden="true">☷</span><div><h3 id="gwTaskHeading-configuration">Sensorabgleich &amp; Konfiguration</h3><p>Sensoren kalibrieren und Einstellungen verändern.</p></div></div><div class="gw-columns gw-six gw-task-grid">'+
     '<button type="button" class="gw-choice" data-gw-task="calibration"><span class="gw-choice-icon">◉</span><strong>Sensor abgleichen</strong><small>Geführte Kalibrierung von AFE bis NVM.</small></button>'+
     '<button type="button" class="gw-choice" data-gw-task="output"><span class="gw-choice-icon">↗</span><strong>Nur Ausgang ändern</strong><small>Ausgangssignal neu konfigurieren.</small></button>'+
     '<button type="button" class="gw-choice" data-gw-task="alarms"><span class="gw-choice-icon">⚑</span><strong>Alarme und Fehler ändern</strong><small>Fehlerreaktionen und Alarme einstellen.</small></button>'+
    '</div></section>'+
    '<section class="gw-task-group gw-task-verification" aria-labelledby="gwTaskHeading-verification"><div class="gw-task-group-head"><span class="gw-task-group-icon" aria-hidden="true">↗</span><div><h3 id="gwTaskHeading-verification">Prüfung &amp; Dokumentation</h3><p>Sensoren vermessen, überprüfen und Ergebnisse dokumentieren.</p></div></div><div class="gw-columns gw-six gw-task-grid">'+
     '<button type="button" class="gw-choice" data-gw-task="verification"><span class="gw-choice-icon">↕</span><strong>Nachmessung &amp; Charakterisierung</strong><small>Prüfen, Rohdaten erfassen und Messreihen dokumentieren.</small></button>'+
     '<button type="button" class="gw-choice" data-gw-task="testlog"><span class="gw-choice-icon">◷</span><strong>Test / Logging</strong><small>Messwerte erfassen und speichern.</small></button>'+
     '<button type="button" class="gw-choice" data-gw-task="archive"><span class="gw-choice-icon">▥</span><strong>Archiv</strong><small>Frühere Abgleiche und Tests öffnen.</small></button>'+
    '</div></section>'+
    '<section class="gw-task-group gw-task-diagnostics" aria-labelledby="gwTaskHeading-diagnostics"><div class="gw-task-group-head"><span class="gw-task-group-icon" aria-hidden="true">⚙</span><div><h3 id="gwTaskHeading-diagnostics">Diagnose &amp; Service</h3><p>Sensorzustand analysieren, Fehler suchen und beheben.</p></div></div><div class="gw-columns gw-six gw-task-grid">'+
     '<button type="button" class="gw-choice" data-gw-task="nvm"><span class="gw-choice-icon">▣</span><strong>Sensorbrücken-Rechner</strong><small>Impedanz, Nullpunkt, Hub und Temperaturkoeffizienten.</small></button>'+
     '<button type="button" class="gw-choice" data-gw-task="inspect"><span class="gw-choice-icon">▤</span><strong>EEPROM / Diagnose</strong><small>Register und NVM-Daten analysieren.</small></button>'+
     '<button type="button" class="gw-choice" data-sensor-compare><span class="gw-choice-icon">⇄</span><strong>Sensoren vergleichen</strong><small>Sensoren und gespeicherte Datensätze vergleichen.</small></button>'+
     '<button type="button" class="gw-choice" data-ssc-recovery><span class="gw-choice-icon">↻</span><strong>SSC Recovery</strong><small>One-Wire-Kommunikation wiederherstellen · ESP32-C3.</small></button>'+
    '</div></section>'+
    '</div>'+
    '<div class="gw-alert">Für den Sensorbrücken-Rechner und das Archiv ist keine Sensorverbindung erforderlich. Für den geführten Sensorabgleich muss zuerst der Chip über USB erkannt werden.</div></div>'+
    '<div id="gwPage1" class="gw-page" hidden><div class="gw-preset-grid">'+
    '<button class="gw-preset" data-gw-preset="quick"><strong>Schnell</strong><small>0–100 % · 2 Druckpunkte, ohne Temperaturkorrektur.</small></button>'+
    '<button class="gw-preset" data-gw-preset="tk0"><strong>TK0 · 3 Punkte</strong><small>Nullpunkt-Temperaturgang und Druckspanne · ohne TKE.</small></button>'+
     '<button class="gw-preset" data-gw-preset="tke"><strong>TK0 + TKE · 4 Punkte</strong><small>Nullpunkt und Empfindlichkeit temperaturabhängig kalibrieren.</small></button>'+
     '<button class="gw-preset" data-gw-preset="temperature"><strong>Mit Temperatur</strong><small>0–100 % · 2 Druckpunkte × 3 Temperaturstufen.</small></button>'+
    '<button class="gw-preset" data-gw-preset="custom"><strong>Individuell</strong><small>0–100 % · 3 Druckpunkte × 2 Temperaturstufen; anpassbar.</small></button>'+ 
    '<button type="button" class="gw-preset" data-temperature-only><strong>Nur Temperatur</strong><small>Konstanter Druck · Temperaturkennlinie und TK0 ermitteln.</small></button></div>'+
    '<div class="gw-tile is-soft"><h3>Deinen Messablauf festlegen</h3><div class="gw-fields gw-3">'+
     '<label>Druckpunkte<select id="gwPressureCount"><option>2</option><option>3</option><option>4</option><option>5</option></select></label>'+
     '<label>Temperaturbedingungen<select id="gwTemperatureCount"><option value="1">1 · keine Temperaturkorrektur</option><option value="2">2 · lineare Temperaturkorrektur</option><option value="3">3 · quadratische Temperaturkorrektur</option></select></label>'+
     '<label>Abgleichart<select id="gwComplexity"><option value="simple">Automatisch · empfohlen</option><option value="advanced">Experte · Polynomordnung selber wählen</option></select></label>'+
    '</div><div class="gw-fields gw-3" id="gwThermalFitRow" hidden><label>Temperaturmodell<select id="gwThermalFit"><option value="full">TK0 + TKE · 4 Messpunkte</option><option value="tk0">Nur TK0 · 3 Messpunkte</option><option value="fixed-tke" hidden>TK0 + typischer TK E</option></select></label><label class="toggle" style="align-self:center"><input type="checkbox" id="gwUseTypicalTke"> Typischen TK E verwenden</label><label id="gwTkeValueLabel" hidden>Typischer TK E des Produkts<input id="gwTkeValue" type="text" inputmode="decimal" placeholder="z. B. −0.025" autocomplete="off"></label><label id="gwTkeUnitLabel" hidden>Einheit<select id="gwTkeUnit"><option>%/K</option><option>ppm/K</option><option>%/10 K</option><option>%/100 K</option><option>1/K</option></select></label></div><p id="gwTkeHint" class="muted small" hidden>Bekannter TK E der Brücke. Der obere Druckpunkt bei der zweiten Temperatur entfällt. TK0 und Temperaturreferenz werden weiterhin gemessen. Keine separate TK-E-Nachprüfung nötig.</p><div class="gw-fields gw-3 gw-advanced" id="gwOrderFields" hidden><label>Druckpolynomordnung<select id="gwSOrder"><option value="1">1 · Linear</option><option value="2">2 · Quadratisch</option><option value="3">3 · Kubisch</option></select></label><label>Temperaturordnung<select id="gwTOrder"><option value="0">0 · Keine</option><option value="1">1 · Linear</option><option value="2">2 · Quadratisch</option></select></label></div>'+
    '<details class="gw-inline-help"><summary>Messmatrix und TK0/TKE</summary><p>Standard: vollständige Druck-Temperatur-Matrix. Bei 2 Druckpunkten und 2 Temperaturstufen sind TK0 allein oder TK0 mit vorgegebenem TK E mit 3 Messungen möglich.</p></details></div>'+
    '<div id="gwPlanPreview" class="gw-summary"></div><div id="gwSeriesIdHost"></div></div>'+
   `<div id="gwPage2" class="gw-page gw-setup-page" hidden>
    <div class="gw-columns gw-setup-grid">
     <section class="gw-tile gw-setup-tile">
      <div class="gw-section-head"><div><h3>Druckbereich und Messung</h3><p>Standardpreset 0–100 % · anpassbar</p></div></div>
      <div class="gw-fields gw-setup-pressure" id="gwSensorFields"></div>
     </section>
     <section class="gw-tile gw-setup-tile">
      <div class="gw-section-head"><div><h3 id="gwSetupThermalHeading">Temperatur und DSP</h3><p id="gwSetupThermalNote">Temperaturstufen und digitaler Zielbereich</p></div></div>
      <div class="gw-fields gw-setup-temps" id="gwTemperatures"></div>
      <div class="gw-subheading">Zielbereich der Kalibrierung</div>
      <div class="gw-fields gw-dsp-fields" id="gwDspFields"></div><div id="gwPtcSetup"></div>
     </section>
    </div>`+
    '<div id="gwSetupPreview" class="gw-summary gw-setup-summary"></div></div>'+
   '<div id="gwPage3" class="gw-page gw-afe-page" hidden><div class="gw-columns gw-afe-layout">'+
    '<section class="gw-tile gw-control gw-afe-controls"><div class="gw-section-head"><span class="gw-section-no">01</span><div><h3>Verstärkung und Offset</h3><p>Änderungen werden direkt ins Chip-RAM übernommen</p></div></div><div id="gwAutoAfe"></div><div id="gwAFEPanel"></div><div id="gwPtcControls"></div><div id="gwGain"></div><div id="gwAFEMsg"></div><div id="gwConfigAFE"></div><details class="gw-afe-guide"><summary>AFE richtig einstellen</summary><ol><li>Minimalen und maximalen Referenzdruck anlegen.</li><li>PGA1, Offset und PGA2 anpassen. Ziel: grosser Hub ohne Übersteuerung.</li><li>Digitalen Darstellungsbereich und analogen Linearbereich beachten. Die erforderliche Reserve hängt vom Sensor und seiner Temperaturdrift ab.</li></ol><small>Änderst du die AFE nach einer Messung, müssen bereits erfasste Messpunkte neu aufgenommen werden.</small></details></section>'+
    '<section class="gw-tile gw-afe-monitor"><div class="gw-monitor-head"><div><h3>ADC_S · Live-Verlauf</h3><p>Rohsignal der Druckmesskette · letzte 60 Sekunden</p></div><span id="gwAfeLiveBadge" class="gw-live-badge">Warte auf Werte</span></div><div class="gw-afe-current"><strong id="gwAfeAdcValue" aria-live="off">—</strong><span>Digits</span></div><div class="gw-afe-chart" id="gwAfeChartHost"></div><div class="gw-chart-legend"><span class="gw-legend-limit">16-Bit-Darstellungsgrenzen</span><span class="gw-legend-dsp"><span id="gwAfeTargetLabel">ADC_S-Ziel:</span> <b id="gwAfeDspTarget">—</b> <span id="gwAfeTargetHint">(Auto-AFE-Ziel, keine Sättigungsgrenze)</span></span><span class="gw-legend-zero">Nulllinie</span><span class="gw-legend-line">ADC_S live</span></div>'+
    '<div class="gw-afe-kpis"><div><span>Minimum</span><strong id="gwAfeMin">—</strong></div><div><span>Maximum</span><strong id="gwAfeMax">—</strong></div><div><span>Live-Spanne (Max − Min)</span><strong id="gwAfeHub">—</strong></div></div>'+
    '<div class="gw-monitor-actions"><div id="gwAfeLiveActions"></div><button type="button" id="gwAfeReset" class="gw-secondary-btn">Min/Max zurücksetzen</button></div><div id="gwAfeQuality" class="gw-afe-quality" role="status">Min/Max werden ab dem Start dieses AFE-Schritts erfasst.</div><div id="gwAfeMessage"></div><div id="gwPtcPlot"></div></section></div></div>'+
   '<div id="gwPage4" class="gw-page" hidden><div class="gw-points-layout"><div class="gw-point-nav" id="gwPointNav"></div><div class="gw-tile gw-control"><div id="gwPointConfirmation" class="gw-point-confirmation" hidden role="status" aria-live="polite"></div><div id="gwCurrentSetpoint" class="gw-summary gw-next-point"></div><div id="gwPointHost"></div><div id="gwSampleStatus"></div><div id="gwPointMessages"></div></div></div><details class="gw-inline-help"><summary>Hinweise zur Referenzmessung</summary><p>Druck und Temperatur sind Referenz-Sollwerte und werden nicht automatisch erzeugt. Am Prüfstand einstellen und erst bei stabilen Bedingungen aufnehmen.</p></details></div>'+
   '<div id="gwPage5" class="gw-page" hidden><div class="gw-columns"><div class="gw-tile gw-control"><h3>Polynom und DSP-Ziel</h3><div class="gw-fields gw-3" id="gwFitFields"></div><div class="gw-panel-actions" id="gwFitActions"></div><div id="gwFitStatuses"></div><div id="gwFitDetails"></div></div><details class="gw-fit-help"><summary>Ablauf und Sicherheit</summary><p>Koeffizienten berechnen, Zahlenbereich und Fehler prüfen, dann separat ins RAM übertragen und rücklesen. Anschliessend unabhängige DSP-Prüfung. Keine NVM-Programmierung.</p></details></div></div>'+
   '<div id="gwPage6" class="gw-page" hidden><div class="gw-columns"><div class="gw-tile gw-control"><h3>Unabhängige Prüfpunkte</h3><div class="gw-fields gw-3" id="gwVerifyFields"></div><div class="gw-panel-actions" id="gwVerifyActions"></div><div id="gwVerifyStatuses" aria-live="polite"></div><div id="gwTkeReview" class="gw-summary" hidden><span id="gwTkeReviewText"></span> <button type="button" id="gwTkeEdit" class="gw-secondary-btn">TK E anpassen</button></div><details class="gw-verify-details"><summary>Prüfprotokoll und Hinweise</summary><div id="gwVerifyDetails"></div></details></div><div class="gw-verify-side"><section class="gw-tile gw-verify-chart"><div class="gw-section-head"><div><h3>Prüfergebnis und Toleranz</h3><p>Abweichung vom Referenzdruck</p></div></div><div id="gwVerifyPlot" aria-live="polite"></div></section><details class="gw-fit-help"><summary>Was prüfe ich hier?</summary><p>Prüfe die gewünschte Anzahl Punkte neu, auch an den Druckendpunkten. Bereits ein bestandener Prüfpunkt genügt für diesen Nachprüfschritt – auch bei TK0/TKE. Weitere Druck- und Temperaturpunkte sind freiwillig und erhöhen die Aussagekraft.</p><div class="gw-alert warn">Die Live-Anzeige allein zählt nicht als Prüfung. Verwende «Prüfwert aus DSP_S lesen» und kontrolliere die tatsächliche Abweichung.</div></details></div></div></div>'+
   `<div id="gwPage7" class="gw-page" hidden>
    <div class="gw-columns gw-output-layout">
     <section class="gw-tile gw-control">
      <div class="gw-section-head"><div><h3>Ausgang konfigurieren</h3><p>AODO-Ausgangsart und Zielwerte</p></div></div>
      <div class="gw-fields" id="gwOutputFields"></div>
       <div id="gwOutputI2c"></div>
      <div id="gwOutputVoltage">
       <div class="gw-subheading">Versorgung und Zielspannungen</div>
       <div class="gw-fields gw-output-voltage-fields">
        <div id="gwVddHolder"></div>
        <div class="gw-voltage-endpoint"><span class="gw-voltage-label">S0 · untere Spannung</span><div id="gwS0Holder"></div></div>
        <div class="gw-voltage-endpoint"><span class="gw-voltage-label">S1 · obere Spannung</span><div id="gwS1Holder"></div></div>
       </div>
       <details class="gw-inline-help"><summary>Standard-Skalierung</summary><p>10–90 % VDD, bei 5 V: 0,5–4,5 V.</p></details>
       <div class="gw-panel-actions" id="gwScalingActions"></div>
      </div>
      <div class="gw-advanced" id="gwAdvancedOutput" hidden><details><summary>Expertenparameter · AODO Gain/Offset</summary><div class="gw-fields" id="gwExpertOutputFields"></div></details></div>
      <div id="gwOutputClipping"></div><div class="gw-panel-actions" id="gwOutputActions"></div>
     </section>
     <section class="gw-tile is-soft gw-output-review">
      <div class="gw-section-head"><div><h3>Vorschau und Status</h3><p>Ausgelesene Werte, Skalierung und Startschutz</p></div></div>
      <div id="gwOutputStatuses"></div>
      <details><summary>Ausgelesene Chip-Register</summary><div id="gwOutputRegisters"></div></details>
     </section>
    </div>
   </div>`+
   '<div id="gwPage8" class="gw-page" hidden><div class="gw-tile gw-control">'+
    '<h3>Alarme &amp; Fehler (optional)</h3><p>Standardmässig keine Alarmänderung. Bei Bedarf gezielt ändern; nach erfolgreicher RAM-Prüfung werden Alarme zusammen mit den DSP-/Ausgangseinstellungen im NVM gespeichert.</p>'+
    '<label><input id="gwUseAlarms" type="checkbox"> Alarme für diesen Sensor einstellen</label>'+
    '<div id="gwAlarmConfigArea" hidden><div class="gw-panel-actions" id="gwAlarmRead"></div><div id="gwAlarmDiagnostic"></div><div id="gwAlarmHost"></div></div>'+
    '<div class="gw-panel-actions"><button id="gwSkipAlarm" type="button">Ohne Alarmänderung zur NVM-Programmierung</button></div>'+
    '<p class="muted small">Beim Überspringen bleiben bereits vorhandene Alarmregister unverändert. Alarme deaktivieren erfordert eine ausdrücklich vorgemerkte Einstellung.</p></div></div>'+
   '<div id="gwPage9" class="gw-page" hidden><section class="gw-tile gw-control gw-nvm-compact"><div class="gw-nvm-section"><h3>Sensor identifizieren</h3><div id="gwNvmIdentification"></div></div><div class="gw-nvm-section gw-nvm-save"><h3>Kalibrierung speichern</h3><div class="gw-nvm-summary" id="gwNvmSummary" role="status"></div><div id="gwNvmAlerts"></div><div class="gw-panel-actions" id="gwNvmPrepare"></div><div class="gw-panel-actions" id="gwNvmWrite"><button id="gwNvmCombined" class="danger" type="button" hidden disabled>Kalibrierung prüfen und dauerhaft ins NVM schreiben</button></div><div id="gwNvmRecovery"></div><p class="gw-nvm-warning">Versorgung beim Schreiben nicht unterbrechen. Nur am entbehrlichen Testchip verwenden.</p></div><details id="gwNvmMore" class="gw-nvm-more"><summary>Details, Backup &amp; Diagnose</summary><div id="gwNvmBackup"></div><div id="gwNvmMessages"></div><div id="gwNvmRecheck"></div><div id="gwNvmDetails"></div></details></section></div>'+
   '<div id="gwPage10" class="gw-page gw-finish-page" hidden><section class="gw-finish-signal"><div class="gw-finish-top"><div><span class="gw-kicker">Live-Sensorsignal</span><h3>Aktueller Sensorausgang</h3></div><span id="gwFinishStatus" class="gw-live-badge">Warte auf Chipwerte</span></div><div class="gw-finish-number" aria-live="off"><strong id="gwFinishSignalValue">—</strong><span id="gwFinishSignalUnit">—</span></div><div id="gwFinishSource" class="gw-finish-caption">DSP_S wird vom Chip gelesen und auf den eingestellten Anzeigebereich bezogen.</div><div class="gw-finish-bar"><span id="gwFinishBar"></span></div><div class="gw-finish-limits"><span id="gwFinishRangeMin">—</span><span id="gwFinishRangeMax">—</span></div><div class="gw-finish-kpis"><div><span>DSP_S</span><strong id="gwFinishDsp">—</strong><small>Digits</small></div><div><span>ADC_S</span><strong id="gwFinishAdc">—</strong><small>Digits</small></div><div><span>ADC_T</span><strong id="gwFinishTemp">—</strong><small>Digits</small></div><div><span>Letzte Messung</span><strong id="gwFinishTime">—</strong></div></div></section>'+
    '<div class="gw-columns gw-finish-bottom"><section class="gw-tile"><div class="gw-section-head"><div><h3>Signalverlauf</h3><p>ADC_S im Zeitverlauf · letzte 60 Sekunden</p></div></div><div id="gwFinishChartHost" class="gw-finish-chart"></div></section><section class="gw-tile gw-finish-checklist"><h3>Abgleich und Freigabe</h3><div id="gwFinishCompletion" class="gw-alert">NVM-Status prüfen.</div><p id="gwFinishConfig">Gewünschte Ausgangseinstellungen werden hier als Sollwerte dargestellt.</p><p id="gwFinishWarning" class="gw-finish-warning">Vor der Freigabe den Ausgang mit einem Messgerät prüfen. Die Anzeige ersetzt keinen Hardwaretest.</p><div class="gw-panel-actions" id="gwPostBoot"></div><div id="gwSaveCompletedPreset" hidden><h4>Als Vorlage speichern</h4><div class="gw-fields"><label>Vorlagenname<input id="gwCompletedPresetName" maxlength="80" placeholder="z. B. Produkt 560"></label><button type="button" id="gwCompletedPresetSave">Abgleicheinstellungen speichern</button></div><p class="gw-fieldnote" id="gwCompletedPresetStatus" role="status"></p></div><details class="gw-finish-more"><summary>Weitere Optionen</summary><button class="gw-secondary-link" id="gwBackClassic" type="button">Zur Expertenansicht wechseln</button></details></section></div></div>'+
   '<section id="gwSwapPage" class="gw-swap-layout" hidden><div class="gw-tile gw-swap-instructions"><h3>Sensor wechseln</h3><ol><li>Stecke den fertig abgeglichenen Sensor ab.</li><li>Schliesse den nächsten Sensor am Programmieradapter an.</li><li>Klicke auf «Neuen Sensor verbinden».</li></ol><p>Der Assistent übernimmt die rechts ausgewählten Einstellungen. Danach prüfst du das Frontend und nimmst neue Messwerte auf.</p><p>Messwerte und DSP-Koeffizienten werden immer neu ermittelt.</p><div class="gw-panel-actions"><button id="gwSwapConnect" class="primary" type="button">Neuen Sensor verbinden</button><button id="gwSwapChoose" type="button" hidden>USB-Port auswählen</button><button id="gwSwapCancel" type="button">Serie abbrechen</button></div></div><div class="gw-tile gw-swap-settings"><fieldset class="gw-series-options"><legend>Vom vorherigen Sensor übernehmen</legend><p>Häkchen = übernehmen. Die Auswahl wird gespeichert.</p><div class="gw-series-grid">'+seriesOptionMarkup()+'</div></fieldset></div></section>'+
   '<section id="gwConnectionPage" class="gw-page gw-connection-page" hidden><div class="gw-columns gw-connection-layout">'+
    '<section class="gw-tile"><div class="gw-transport-heading"><h3>Verbindung</h3><span class="gw-transport-state"><span class="gw-transport-dot" id="gwTransportDot"></span><strong id="gwTransportActive">Nicht verbunden</strong></span></div><div class="gw-transport-switch" role="group" aria-label="Verbindungsart"><button id="gwTransportUsb" type="button" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V4m-3 3 3-3 3 3M12 15H7v-3m5 5h5v-5"/><circle cx="7" cy="10" r="2"/><rect x="15" y="8" width="4" height="4" rx=".5"/><circle cx="12" cy="21" r="2"/></svg>USB</button><button id="gwTransportBle" type="button" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m7 7 10 10-5 4V3l5 4L7 17"/></svg>Bluetooth</button></div><select id="gwConnectionTransport" hidden aria-hidden="true" tabindex="-1"><option value="usb">USB</option><option value="ble">Bluetooth</option></select><p id="gwTransportHint" class="gw-connection-hint" role="status"></p>'+
    '<div class="gw-fields"><label id="gwConnectionAdapterWrap">Programmieradapter<select id="gwConnectionAdapter"><option value="auto">Automatisch erkennen</option><option value="ssp3">Original ELMOS SSP3</option><option value="bridge">ESP32-C3 / Pro Micro</option></select></label><label>Chip-Schnittstelle<select id="gwConnectionInterface"><option value="plc">1-Wire · AODO</option><option value="i2c">I²C · SCL/SDA</option><option value="spi">SPI · Testmodus (SSP3)</option></select></label></div>'+ 
    '<label id="gwConnectionPowerWrap" class="gw-connection-power" hidden><input id="gwConnectionPowerCycle" type="checkbox" checked disabled> Sensorversorgung automatisch gesteuert (ESP32 GPIO10 / Pro Micro D7)</label>'+
    '<p id="gwConnectionPowerHint" class="gw-connection-hint" hidden>Der integrierte Lastschalter ermöglicht den automatischen Sensorneustart. Kein zusätzliches NVM-Schreiben.</p>'+
    '<div class="gw-panel-actions gw-transport-actions"><button id="gwConnectionApply" class="primary" type="button">USB verbinden</button><button id="gwConnectionChoose" type="button">USB-Port auswählen</button></div><p id="gwBleFeedback" role="status" class="gw-connection-hint" hidden></p><details id="gwBleSearchOptions" class="gw-transport-more" hidden><summary>Weitere Bluetooth-Optionen</summary><p class="gw-connection-hint">Wenn der Programmer bei der normalen Suche nicht erscheint.</p><button id="gwConnectionBleScan" type="button">Erweiterte Bluetooth-Suche</button></details>'+
    '<div class="gw-alert" id="gwConnectionStatus" role="status" hidden></div></section>'+
    '<section class="gw-tile gw-connection-firmware"><h3>Programmer &amp; Firmware</h3><p>Firmware für ESP32-C3 SuperMini und Arduino Pro Micro direkt im Kalibrierassistenten verwalten.</p>'+
    '<div class="gw-fields" aria-label="Erkannter Programmer"><div><small class="muted">Angeschlossener Programmer</small><div><strong id="gwDetectedProgrammer">—</strong></div></div><div><small class="muted">Installierte Firmware</small><div><strong id="gwDetectedFirmware">—</strong></div></div></div>'+
    '<div class="gw-panel-actions"><button type="button" id="gwConnectionFirmwareOpen">Firmware aktualisieren</button></div><p id="gwConnectionFirmwareHint" class="gw-connection-hint">Der passende Programmer wird im Installer vorausgewählt. Abgleichdaten vor der Installation sichern.</p><details id="gwBleConfig"><summary>Bluetooth-Einstellungen</summary><p class="gw-connection-hint">Über USB oder Bluetooth (ab ESP32-Firmware V0.36). Änderungen werden nach ESP32-Neustart aktiv.</p><div class="gw-fields"><label>Gerätename (1–16 Zeichen)<input id="gwBleAlias" maxlength="16" value="ESP32_Elmos" placeholder="ESP32_Elmos" autocomplete="off"></label><label>Hardware-ID<input id="gwBleId" readonly disabled value="—" style="background:var(--surface-2,#e2e8f0);opacity:.72;cursor:default"></label><label>PIN-Schutz<select id="gwBleSecurity"><option value="off" selected>Ohne PIN</option><option value="on">Eigene PIN</option></select></label><label>Neue PIN (6 Ziffern)<input id="gwBleNewPin" disabled type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label></div><p id="gwBleName" class="gw-connection-hint"></p><div class="gw-panel-actions"><button id="gwBleLoadConfig" type="button">Einstellungen lesen</button><button id="gwBleSaveConfig" type="button">Speichern</button><button id="gwConnectionBlePin" type="button">PIN anzeigen</button></div><p id="gwBlePinFeedback" role="status" class="gw-connection-hint" hidden></p><p id="gwBleConfigStatus" role="status" class="gw-connection-hint"></p><p id="gwBleConfigAvailability" class="gw-connection-hint" role="status"></p></details></section>'+
    "<details id=\"gwConnectionDiagnostics\" class=\"gw-tile gw-connection-diagnostics\"><summary>Verbindungsdiagnose &amp; PLC-Prüfung <span id=\"gwConnectionDiagnosticState\" class=\"muted\"></span></summary>"+
    "<p class=\"gw-diag-intro\">Wähle den Test passend zum Fehlerbild. Bei stabiler Verbindung und normalem Abgleich sind keine zusätzlichen Tests nötig.</p>"+
    "<p id=\"gwDiagRecommendation\" class=\"gw-diag-recommendation\" role=\"status\">Zuerst Verbindung und Sensorerkennung prüfen.</p>"+
    "<div class=\"gw-diag-group\"><h3>1 · Schnelle Fehlersuche</h3><div class=\"gw-diag-grid\">"+
    "<article class=\"gw-diag-item\"><strong>Sensor wird nicht erkannt</strong><p>Erneute Initialisierung und Adresserkennung. Erster Schritt, wenn der Programmer verbunden ist, aber der Chip fehlt. Ein Sensor-Neustart ist möglich; Abgleichdaten vorher sichern.</p><button id=\"gwConnectionReinit\" type=\"button\">Sensor erneut erkennen</button></article>"+
    "<article class=\"gw-diag-item\"><strong>Sensor antwortet nicht korrekt</strong><p>Registerwerte und Antworten prüfen, ohne RAM oder NVM zu schreiben. Sinnvoll bei unplausiblen Werten oder fehlgeschlagener Chiperkennung.</p><button id=\"gwConnectionDiagnose\" type=\"button\">Registerdiagnose (nur lesen)</button></article>"+
    "<article class=\"gw-diag-item\"><strong>USB-Port lässt sich nicht öffnen</strong><p>Isolierter SSP3-/FTDI-Porttest. Prüft den Browserzugriff, nicht den Sensor. Vorher den Port in anderen Programmen freigeben.</p><a class=\"button\" href=\"usb-diagnose.html\" target=\"_blank\" rel=\"noopener noreferrer\">Separater USB-Test ↗</a></article>"+
    "</div></div>"+
    "<pre id=\"gwConnectionDiagnosticResult\" class=\"gw-connection-diagnostic\" role=\"status\" hidden></pre>"+
    "<section id=\"gwConnectionPlcTools\" class=\"gw-connection-plc-tools gw-diag-group\"><h3>2 · PLC-Fehlersuche mit ESP32-C3</h3><div class=\"gw-diag-grid\">"+
    "<article class=\"gw-diag-item gw-diag-feature\"><strong>Handshake scheitert oder CRC-Fehler treten auf</strong><p>Der Kommunikationslogger zeigt die digitalen GPIO4-Flanken, TX-/RX-Telegramme und Registerbedeutungen. Damit lässt sich der fehlerhafte Schritt eingrenzen. Keine zusätzliche Verdrahtung.</p><small>USB · Firmware V0.41.3 · Sensor-Neustarts möglich · kein NVM-Schreiben</small><button type=\"button\" data-plc-signal-logger>Kommunikationslogger öffnen</button><small>Integriert · bestehende USB-Verbindung wird übernommen.</small></article>"+
    "<article class=\"gw-diag-item\"><strong>Verbindung bricht sporadisch ab</strong><p>Wiederholte PLC-Prüfungen auf unterstützter Diagnose-Firmware. Für die Untersuchung reproduzierbarer oder sporadischer Kommunikationsfehler.</p><button type=\"button\" id=\"gwConnectionPlcStability\" data-plc-stability>PLC-Stabilitätsanalyse</button><small id=\"gwDiagStabilityHint\">Verfügbarkeit abhängig von Firmware und Verbindung.</small></article>"+
    "</div><p class=\"gw-connection-hint\">Kommunikationslogger: USB bleibt verbunden. Für die separaten Spezial-Labs dagegen vorher USB freigeben und Bluetooth trennen. Abgleichdaten sichern; Kaltstarts können RAM-Daten verwerfen.</p>"+
    "<details class=\"gw-connection-advanced gw-diag-extra\"><summary>Spezialtests am Prüfplatz · Kaltstart, Timing und Wiederverbindung</summary><div class=\"gw-diag-grid\">"+
    "<article class=\"gw-diag-item\"><strong>Startfenster oder Timing untersuchen</strong><p>Erweiterte Testmatrix für Baudrate, Startzeit, Gap und Kaltstartprofile. Ältere Diagnose-Firmware gemäss Lab-Anleitung; gegebenenfalls zusätzlicher GPIO3-Tap.</p><a class=\"button\" href=\"plc-diagnostic-lab-advanced.html\" target=\"_blank\" rel=\"noopener noreferrer\">PLC Diagnostic Lab V3 ↗</a></article>"+
    "<article class=\"gw-diag-item\"><strong>Problem speziell bei 100 % Druck</strong><p>Automatisierte Kaltstart-Testreihe bei stabil gehaltenem 100-%-Druck. Für ältere Firmware v0.27/v0.28; Hinweise zum Messaufbau im Lab beachten.</p><a class=\"button\" href=\"plc-diagnostic-lab.html\" target=\"_blank\" rel=\"noopener noreferrer\">100-%-Kaltstarttest ↗</a></article>"+
    "<article class=\"gw-diag-item\"><strong>Wiederverbindung nach Analog-NVM-Abgleich</strong><p>Reproduziert Wiederverbindungsprobleme nach einer Analog-NVM-Programmierung. Lesetests ohne Expertenmodus; NVM-Testvarianten nur mit Expertenparametern und ausdrücklicher Freigabe.</p><button id=\"gwConnectionLab\" type=\"button\">Wiederverbindungstest öffnen</button></article>"+
    "</div></details></section>"+
    "<div class=\"gw-diag-group\"><details class=\"gw-connection-advanced gw-diag-extra\"><summary>SSP3-Spezialdiagnose · Startfenster und Magic Cookie</summary>"+
    "<p id=\"gwConnectionSsp3Hint\" class=\"gw-connection-hint\">SSP3 im 1-Wire-Modus: Lesetest und Magic Cookie nur bei nicht erkanntem Sensor verfügbar. Für ein abgelaufenes 1-Wire-Startfenster zuerst die normale Neuinitialisierung verwenden.</p><div class=\"gw-diag-grid\">"+
    "<article class=\"gw-diag-item\"><strong>Antwort nur kurz nach Einschalten?</strong><p>12 Sekunden lesend nach einer Antwort suchen. Keine Power-Cycle- oder NVM-Befehle.</p><button id=\"gwConnectionStartup\" type=\"button\">1-Wire-Lesetest (12 s)</button></article>"+
    "<article class=\"gw-diag-item\"><strong>Unterstützte SSP3-Befehle unklar?</strong><p>Firmwarehilfe lesen, um die vom Adapter angebotenen Befehle zu prüfen.</p><button id=\"gwConnectionSsp3Help\" type=\"button\">SSP3-Firmwarehilfe lesen</button></article>"+
    "</div><details id=\"gwConnectionAdvanced\" class=\"gw-connection-advanced\"><summary>Erweitert · 1-Wire-Magic-Cookie (nur RAM)</summary><p>Nur bei nicht erkanntem Sensor am SSP3 und ausschliesslich am Prüfplatz: Die zwei dokumentierten PLC-Frames schalten 1-Wire eventuell vorübergehend im RAM frei. Dadurch kann der Analogausgang AODO bis zum Sensor-Neustart überlagert werden. Keine NVM-Programmierung.</p><label class=\"gw-connection-consent\"><input type=\"checkbox\" id=\"gwConnectionMagicConfirm\"> Ich akzeptiere die temporäre Umschaltung von AODO/1-Wire am Testchip.</label><div class=\"gw-panel-actions\"><button type=\"button\" id=\"gwConnectionMagic\" disabled>Magic Cookie testen (nur RAM)</button></div></details></details></div>"+
    "<div class=\"gw-diag-group\"><h3>3 · Fehler dokumentieren und weitergeben</h3><div class=\"gw-diag-grid\">"+
    "<article class=\"gw-diag-item\"><strong>Fehler während Abgleich, AFE, NVM oder Bluetooth</strong><p>Fehlerlogger: bleibt im Normalbetrieb im Bereitschaftsmodus. Bei einem Kommunikations- oder Prüfungsfehler erfasst er den Auslöser und die folgenden Befehle inklusive vorhandener Wiederholungen. Kein Sensor-Neustart. Normale PLC-Lesungen dürfen bei bestätigtem CRC-/No-Frame-Fehler einmal wiederholt werden; keine automatische Schreibwiederholung.</p><button type=\"button\" data-session-logger>Fehlerlogger öffnen</button><small>USB / Bluetooth · keine GPIO-Flanken</small></article>"+
    "<article class=\"gw-diag-item\"><strong>Kommunikationsverlauf sichern</strong><p>Vorhandenes USB-/Kommunikationsprotokoll exportieren, ohne zusätzliche Sensorbefehle. Nützlich bei Fehlern während des Verbindens.</p><button id=\"gwConnectionLog\" type=\"button\">USB-Protokoll herunterladen</button></article>"+
    "<article class=\"gw-diag-item\"><strong>Vollständige Fehleranalyse / Support</strong><p>Umfangreiches Debug-Paket mit vorhandenen Verbindungs-, Kalibrierungs- und Gerätedaten. Enthält Chip-ID und Messdaten; nur gezielt weitergeben.</p><button type=\"button\" id=\"gwConnectionDebug\">Vollständiges Debug-Paket</button></article>"+
    "</div></div></details>"+
    '</div></section>'+
   '<div id="gwLogPage" class="gw-page gw-logger-page" hidden></div>'+
   '<dialog id="gwPresetDialog" aria-labelledby="gwPresetTitle"><div class="gw-preset-dialog-heading"><h3 id="gwPresetTitle">Sensor-Presets</h3><button id="gwPresetClose" type="button">Schliessen</button></div><div class="gw-fields gw-3" id="gwConfigFields"></div><div id="gwConfigSource"></div><div id="gwConfigGroups"></div><div class="gw-panel-actions" id="gwConfigActions"></div><div id="gwConfigEffect"></div><div id="gwConfigStatus"></div></dialog>'+
   '<div id="gwMessage" class="gw-alert" role="status" hidden></div><div id="gwStartRecovery" class="gw-panel-actions" hidden><button id="gwStartRetry" class="primary" type="button">Erneut versuchen</button><button id="gwStartCancel" type="button">Abbrechen</button><button id="gwStartDiagnose" type="button">Verbindung &amp; Diagnose</button></div><footer class="gw-footer"><small id="gwFooterHint">E703.11 · Kalibrierassistent</small><div class="gw-actions"><button id="gwTasks" class="guided-home-top" type="button" hidden title="Zur Aufgabenauswahl" aria-label="Home"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg><span>Home</span></button><button id="gwPrevious" type="button">Zurück</button><button id="gwNext" class="primary" type="button">Weiter</button><button id="gwOutputSkipAlarm" class="primary" type="button" hidden disabled>Ohne Alarm- und Fehleränderung weiter zum NVM</button></div></footer></main></div>';
 }
 function build(){
  root=$('guidedWorkspace');
  root.innerHTML=UI();
  lastCaptureRenderKey=null;
  window.ELMOS_TEST_LOGGER?.mount($('gwLogPage'));
  for(const id of ['pmin','pmax','calUnit','calSampleCount','calUnitOther'])moveLabel(id,'gwSensorFields');
  moveLabel('calDspLimit','gwDspFields');
  moveId('seriesIdControls','gwSeriesIdHost');
  if($('calDspExplanation'))moveId('calDspExplanation','gwDspFields');
  moveLabel('calTempSource','gwDspFields');
  window.ELMOS_PTC_DEV_UI?.mount?.();
  for(const id of ['configLabel','configPreset','configFile'])moveLabel(id,'gwConfigFields');
  moveId('configPresetSource','gwConfigSource');
  moveId('configGroups','gwConfigGroups');moveId('configImportEffect','gwConfigEffect');
  for(const id of ['configApply','configPresetEdit','configPresetSave','configPresetCancel','configPresetDelete','configSave'])moveId(id,'gwConfigActions');
  moveId('configPreview','gwConfigStatus');
  const stepper=document.querySelector('.afe-step-panel');move(stepper,'gwAFEPanel');
  moveId('gainInfo','gwGain');moveId('writeMsg','gwAFEMsg');moveId('configAfePending','gwConfigAFE');
  window.ELMOS_GUIDED_AUTO_AFE?.mount?.();
  moveId('chart','gwAfeChartHost');
  for(const id of ['readNow','live','srcLabel'])moveId(id,'gwAfeLiveActions');
  moveId('adcMsg','gwAfeMessage');
  const pointRows=[...document.querySelectorAll('.panel[data-panel="2"] .cal-point-row')];
  if(pointRows.length!==10)throw Error('Messpunktkarten der Originalansicht haben sich geändert');
  pointRows.forEach(el=>move(el,'gwPointHost'));
  moveId('calPreflightPanel','gwSampleStatus');
  moveId('calSampleProgress','gwSampleStatus');
  moveId('calMsg','gwPointMessages');
  moveLabel('calSOrder','gwFitFields');moveLabel('calTOrder','gwFitFields');moveLabel('calFitMode','gwFitFields');moveId('calTkeFields','gwFitFields');
  for(const id of ['calCalculate','calApplyRam'])moveId(id,'gwFitActions');
  for(const id of ['calFitMsg','calTempFallback','calDspProposal','calRamPrereq','calRamStageMsg'])moveId(id,'gwFitStatuses');
  move($('calCoeffList').closest('details'),'gwFitDetails');
  for(const id of ['calVerifyCount','calVerifyTolerance','devTemperatureTolerance'])if($(id))moveLabel(id,'gwVerifyFields');
  moveId('calVerifyRows','gwVerifyActions');
  for(const id of ['calVerifyCoverage','calVerifyProgress','calRamMsg'])moveId(id,'gwVerifyDetails');
  moveId('calVerifyList','gwVerifyDetails');
  moveLabel('expertOutputMode','gwOutputFields');moveId('expertPwmPeriodField','gwOutputFields');
   moveId('aodoSdaTestHost','gwOutputI2c');
  moveLabel('expertScaleEnable','gwOutputFields');
  moveLabel('psscVdd','gwVddHolder');
  moveLabel('psscS0','gwS0Holder');moveLabel('psscS1','gwS1Holder');
  moveId('outputReferenceEdit','gwExpertOutputFields');
  moveId('outputAnalogProposal','gwOutputStatuses');
  moveId('psscDefaultScaling','gwScalingActions');
  for(const id of ['expertScaleGain','expertScaleOffset'])moveLabel(id,'gwExpertOutputFields');
  for(const id of ['expertOutputPreset','expertOutputStage','outputNvmRead'])moveId(id,'gwOutputActions');
  moveId('outputClippingFields','gwOutputClipping');
  for(const id of ['outputModeHint','outputTimedOneWireOption','psscScalingPreview','expertOutputMsg','outputOneWireStatus','outputScalingAdvisory','psscOneWireOnlyStatus'])moveId(id,'gwOutputStatuses');
  moveId('psscCurrentOutputStatus','gwOutputRegisters');moveId('psscOutputActual','gwOutputStatuses');
  moveId('alarmEditorSection','gwAlarmHost');
  move($('alarmSummaryHeading').closest('section'),'gwAlarmDiagnostic');
  moveId('alarmReadEeprom','gwAlarmRead');
  moveLabel('nvmAutoBackup','gwNvmBackup');
  moveId('nvmPrepare','gwNvmPrepare');moveId('nvmProgress','gwNvmPrepare');
  for(const id of ['nvmRecheckActions','nvmRecheckHint','nvmRecheckMsg'])moveId(id,'gwNvmRecheck');
  for(const id of ['nvmMsg','nvmOutputAdvisory','nvmUidHint','nvmWritePrereq'])moveId(id,'gwNvmMessages');
  moveId('nvmUserIdField','gwNvmIdentification');
  moveId('nvmProgram','gwNvmWrite');
  moveId('nvmWriteStatus','gwNvmWrite');
  moveId('nvmDiffDetails','gwNvmDetails');
  moveId('nvmRestartControls','gwPostBoot');
  document.querySelectorAll('[data-gw-task]').forEach(button=>button.addEventListener('click',()=>openTask(button.dataset.gwTask)));
  root.querySelector('[data-temperature-only]').addEventListener('click',()=>{
   if(!window.ELMOS_TEMPERATURE_ONLY){msg('Temperaturmodul nicht geladen. Bitte Seite neu laden.','error');return;}
   const s=state();
   if(stage!==1||task!=='calibration'||!s.chip){msg('Zuerst Sensor verbinden und Sensorabgleich auswählen.','warn');return;}
   if(taskOpening||s.connectionBusy||window.ELMOS_TEST_LOGGER?.isBusy?.()){msg('Bitte laufende Vorgänge zuerst abschliessen.','warn');return;}
   if(!temperaturePlanning||s.activeArchive||s.points.length||s.calStaged){msg('Ein Druckabgleich wurde bereits vorbereitet. Über Home abschliessen oder sichern und neu starten, bevor die Temperaturmessung beginnt.','warn');return;}
   try{window.ELMOS_TEMPERATURE_ONLY.open(root,{
    back:()=>{render();},
    home:()=>{resetForHome();},
    connection:()=>{render();openConnectionPanel();}
   });}catch(e){msg(e.message,'error');}
  });
  document.querySelectorAll('[data-sensor-compare]').forEach(button=>button.addEventListener('click',()=>{if(window.ELMOS_TEST_LOGGER?.isBusy?.()||!window.ELMOS_SENSOR_COMPARE?.open?.('home'))msg('Bitte laufende Vorgänge zuerst abschliessen oder die App neu laden.','warn')}));
  $('gwStartRetry').addEventListener('click',()=>openTask('calibration',true));
  $('gwStartCancel').addEventListener('click',()=>{
   if(startRecoveryMode==='wait'){startWaitCancelled=true;$('gwStartCancel').disabled=true;return;}
   startPreparation=null;showStartRecovery(null);msg('');render();
  });
  $('gwStartDiagnose').addEventListener('click',()=>{showStartRecovery(null);openConnectionPanel()});
  $('gwPresetLaunch').addEventListener('click',async()=>{
   if(taskOpening)return;
   if(temperaturePlanning){temperaturePlanning=false;stage=0;await openTask('calibration',true);if(stage!==1)return;}
   $('gwPresetDialog').showModal();
  });
  $('gwPresetClose').addEventListener('click',()=>$('gwPresetDialog').close());
  $('gwCompletedPresetSave').addEventListener('click',()=>{
   const status=$('gwCompletedPresetStatus');
   try{
    if(!hasVerifiedCompletion()||task!=='calibration')throw Error('Zuerst Neustartprüfung abschliessen.');
    const name=window.ELMOS_GUIDED_API.saveCompletedSensorPreset($('gwCompletedPresetName').value,plan);
    status.textContent='Vorlage «'+name+'» lokal gespeichert. Beim nächsten Abgleich unter Sensor-Presets auswählbar.';
   }catch(e){status.textContent=e.message;}
  });
  document.querySelectorAll('[data-gw-preset]').forEach(button=>button.addEventListener('click',()=>preset(button.dataset.gwPreset)));
  $('gwUseTypicalTke').addEventListener('change',()=>{const model=$('gwThermalFit');if($('gwUseTypicalTke').checked){model.dataset.beforeTke=model.value==='fixed-tke'?'tk0':model.value;model.value='fixed-tke';}else model.value=model.dataset.beforeTke||'tk0';renderPlan();});
  for(const id of ['gwPressureCount','gwTemperatureCount','gwSOrder','gwTOrder','gwThermalFit','gwTkeValue'])$(id).addEventListener('change',renderPlan);
  $('gwTkeUnit').dataset.previous=$('gwTkeUnit').value;
  $('gwTkeUnit').addEventListener('change',()=>{
   const u=$('gwTkeUnit'),old=u.dataset.previous||'%/K';
   try{
    if($('gwTkeValue').value.trim()!=='')$('gwTkeValue').value=String(ELMOS_CAL.tkeFromPercent(ELMOS_CAL.tkeToPercent($('gwTkeValue').value,old),u.value));
    u.dataset.previous=u.value;renderPlan();
   }catch(error){u.value=old;msg(error.message,'error');}
  });
  $('gwTkeEdit').addEventListener('click',()=>{
   const s=state();if(fixedFitBusy||s.connectionBusy||s.nvmBusy||s.nvmDone||plan?.fitMode!=='fixed-tke')return;
   goto(5);msg('TK E ändern und Koeffizienten neu berechnen. Messpunkte bleiben erhalten; keine separate TK-E-Prüfung.');
   $('calTkeValue').focus();
  });
  $('gwComplexity').addEventListener('change',()=>{
   if($('gwComplexity').value==='advanced'){
    $('gwSOrder').value=String(Math.min(3,Number($('gwPressureCount').value)-1));
    $('gwTOrder').value=String(Number($('gwTemperatureCount').value)-1);
   }
   renderPlan();
  });
  $('gwNvmCombined').addEventListener('click',()=>window.ELMOS_GUIDED_API?.prepareAndProgramGuidedNvm?.());
  $('gwNext').addEventListener('click',()=>stage===10?prepareNextSensor():next());$('gwPrevious').addEventListener('click',previous);
  $('gwSwapConnect').addEventListener('click',()=>connectNextSensor(false));
  $('gwSwapChoose').addEventListener('click',()=>connectNextSensor(true));
  $('gwSwapCancel').addEventListener('click',returnToTasks);
  root.querySelectorAll('[data-series-option]').forEach(el=>el.addEventListener('change',saveSeriesOptions));
  $('gwConnectionToggle').addEventListener('click',()=>{if(!fixedFitBusy&&!window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.())(connectionOpen?closeConnectionPanel():openConnectionPanel())});
  const initial=state();
  $('gwQuickBoard').value=initial.adapterAuto!==false?'auto':initial.adapter==='bridge'?(/pro micro/i.test(initial.bridgeBoard||'')?'promicro':'esp32'):'ssp3';
  $('gwQuickInterface').value=initial.iface==='i2c'?'i2c':'plc';
  $('gwQuickTransport').value=initial.preferredTransport==='ble'?'ble':'usb';
  $('gwConnectionTransport').value=$('gwQuickTransport').value;
  $('gwQuickTransport').addEventListener('change',()=>{const value=$('gwQuickTransport').value;window.ELMOS_GUIDED_API?.setPreferredTransport?.(value);$('gwConnectionTransport').value=value;updateConnectionChoices();renderQuickConnect();});
  $('gwQuickConnectButton').addEventListener('click',quickConnect);
  $('gwConnectionFirmwareOpen').addEventListener('click',()=>{
   if(!connectionBusy&&!state().connectionBusy)$('programmerOpen')?.click();
  });
  const syncBleName=()=>{$('gwBleNewPin').disabled=$('gwBleSecurity').value==='off';$('gwBleName').textContent='Bluetooth-Name: '+($('gwBleAlias').value||'ESP32_Elmos')+'_'+($('gwBleId').value==='—'?'[Hardware-ID]':$('gwBleId').value);};
  syncBleName();
  $('gwBleAlias').addEventListener('input',syncBleName);
  $('gwBleSecurity').addEventListener('change',()=>{syncBleName();renderConnectionStatus();});
  loadBleConfig=async()=>{
    if(bleConfigBusy)return;bleConfigBusy=true;const status=$('gwBleConfigStatus');status.textContent='Wird gelesen …';
    const session=state().connectionSession;try{const c=await window.ELMOS_GUIDED_API.bleConfiguration();if(state().connectionSession!==session||!state().usbConnected)return;bleConfigLoaded=true;$('gwBleAlias').value=c.ALIAS;$('gwBleId').value=c.ID;$('gwBleSecurity').value=c.PIN==='OFF'?'off':'on';$('gwBleNewPin').value='';syncBleName();status.textContent='Gerät: '+c.NAME+' · '+c.INIT+' · Advertising: '+c.ADVERTISING;}
    catch(e){status.textContent=e.message;}finally{bleConfigBusy=false;renderConnectionStatus();}
  };
  $('gwBleLoadConfig').addEventListener('click',loadBleConfig);
  $('gwBleSaveConfig').addEventListener('click',async()=>{
    if(bleConfigBusy)return;const a=$('gwBleAlias').value,p=$('gwBleSecurity').value==='off'?'OFF':($('gwBleNewPin').value||(/^v?0\.(36|37|38|39|40)\b/.test(state().programmerInfo?.firmware||'')?'KEEP':'')),status=$('gwBleConfigStatus');
    if(!/^[A-Za-z0-9_-]{1,16}$/.test(a)||!(/^\d{6}$/.test(p)||p==='OFF'||p==='KEEP')){status.textContent='Bitte 1–16 Buchstaben/Ziffern, _ oder - verwenden; bei PIN-Schutz sechs Ziffern eingeben.';return;}
    if(p==='OFF'&&!window.confirm('Ohne PIN können andere Personen in Funkreichweite den Programmer verbinden. Fortfahren?'))return;
    bleConfigBusy=true;
    try{await window.ELMOS_GUIDED_API.bleConfiguration({alias:a,pin:p});$('gwBleNewPin').value='';status.textContent='Gespeichert. Verbindung trennen und ESP32 neu starten. Bei geänderter PIN gegebenenfalls das Gerät im Betriebssystem vergessen und neu koppeln.';}
    catch(e){status.textContent=e.message;}finally{bleConfigBusy=false;}
  });
  const selectTransport=value=>{if(connectionBusy||state().connectionBusy)return;$('gwConnectionTransport').value=value;window.ELMOS_GUIDED_API?.setPreferredTransport?.(value);$('gwQuickTransport').value=value;$('gwBleFeedback').hidden=true;updateConnectionChoices();renderConnectionStatus();};
  $('gwTransportUsb').addEventListener('click',()=>selectTransport('usb'));
  $('gwTransportBle').addEventListener('click',()=>selectTransport('ble'));
  $('gwConnectionTransport').addEventListener('change',()=>selectTransport($('gwConnectionTransport').value));
  $('gwConnectionBlePin').addEventListener('click',async()=>{const feedback=$('gwBlePinFeedback');feedback.hidden=false;feedback.textContent='Bluetooth-PIN wird gelesen …';try{const result=await window.ELMOS_GUIDED_API.readGuidedBlePin();feedback.textContent=(result.pin==='OFF'?'Bluetooth ohne PIN':'Bluetooth-PIN: '+result.pin+' · Bei der Kopplung eingeben.')+(result.status?' · '+result.status:'');}catch(e){feedback.textContent='Bluetooth-PIN: '+e.message;}});
  $('gwConnectionBleScan').addEventListener('click',()=>connectGuidedSensor(true,true));
  $('gwConnectionAdapter').addEventListener('change',updateConnectionChoices);
  $('gwConnectionInterface').addEventListener('change',updateConnectionChoices);
  $('gwConnectionPowerCycle').addEventListener('change',()=>{
   // The existing classic setting is the single source of truth for the
   // power-cycle command and its persisted default. The guided view never
   // issues separate GPIO or sensor commands.
   const classic=$('plcPowerCycle');
   classic.checked=$('gwConnectionPowerCycle').checked;
   classic.dispatchEvent(new Event('change',{bubbles:true}));
   renderConnectionStatus();
  });
  subscribe($('plcPowerCycle'),'change',()=>{
   if($('gwConnectionPowerCycle'))$('gwConnectionPowerCycle').checked=$('plcPowerCycle').checked;
  });
  subscribe($('expertMode'),'change',()=>{updateConnectionChoices();renderConnectionStatus()});
  $('gwConnectionApply').addEventListener('click',()=>connectGuidedSensor(false));
  $('gwConnectionChoose').addEventListener('click',()=>connectGuidedSensor(true));
  $('gwConnectionReinit').addEventListener('click',()=>reinitializeExistingGuidedSensor());
  $('gwConnectionDiagnose').addEventListener('click',()=>guidedConnectionDiagnostic('diagnose'));
  $('gwConnectionStartup').addEventListener('click',()=>guidedConnectionDiagnostic('startup'));
  $('gwConnectionSsp3Help').addEventListener('click',()=>guidedConnectionDiagnostic('ssp3help'));
  $('gwConnectionLab').addEventListener('click',()=>$('owLabOpen').click());
  $('gwConnectionDebug').addEventListener('click',()=>$('fullDebugExport').click());
  $('gwConnectionLog').addEventListener('click',()=>guidedConnectionDiagnostic('export'));
  $('gwConnectionMagicConfirm').addEventListener('change',renderConnectionStatus);
  $('gwConnectionMagic').addEventListener('click',()=>guidedConnectionDiagnostic('magic'));
  $('gwTasks').addEventListener('click',()=>window.ELMOS_HOME_NAVIGATION?.requestHome?.());
  $('gwAfeReset').addEventListener('click',()=>{
   afeStatsStart=Date.now();afeGainSignature='';
   updateUI();
  });
  $('gwBackClassic').addEventListener('click',close);
  $('gwUseAlarms').addEventListener('change',()=>{
   $('gwAlarmConfigArea').hidden=!$('gwUseAlarms').checked;
   if(!$('gwUseAlarms').checked)window.ELMOS_GUIDED_API?.skipAlarms?.();
   updateUI();
  });
  $('gwOutputSkipAlarm').addEventListener('click',()=>continueFromOutput(true));
  $('gwSkipAlarm').addEventListener('click',()=>{
   $('gwUseAlarms').checked=false;$('gwAlarmConfigArea').hidden=true;
   window.ELMOS_GUIDED_API?.skipAlarms?.();goto(9);
  });
  document.querySelectorAll('[data-gw-side]').forEach(button=>button.addEventListener('click',()=>{const index=Number(button.dataset.gwSide);if(!fixedFitBusy&&!window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.()&&visited.has(index)){stage=index;render()}}));
  for(const id of ['calTOrder','calFitMode'])subscribe($(id),'change',syncFitModelVisibility);
  subscribe(document,'elmos-config-applied',syncImportedConfig);
  subscribe($('expertMode'),'change',renderOutputOptions);
  subscribe($('expertOutputMode'),'change',renderOutputOptions);
  for(const id of ['pmin','pmax','calUnit','calSampleCount','calDspLimit'])subscribe($(id),'change',renderPlan);
  for(const id of ['capLo','capHi',...Array.from({length:8},(_,k)=>'calExtra'+(k+1)+'Capture')]){
   subscribe($(id),'click',()=>observeCapture());
  }
  $('gwPressureCount').value='2';$('gwTemperatureCount').value='1';$('gwThermalFit').value='full';$('gwComplexity').value='simple';
  renderPlan();
 }
 function preset(name){
  const p=ELMOS_GUIDED_PLAN.presets[name];if(!p)return;
  // Presets use normalized percent of the pressure span. Ask before losing
  // real measured calibration points when switching from a physical unit.
  const rangeChanged=String($('pmin').value)!==String(p.pmin)||
   String($('pmax').value)!==String(p.pmax)||$('calUnit').value!==p.unit;
  if(rangeChanged&&(state().points||[]).length){
   if(!window.confirm('Das Preset stellt den Druckbereich auf 0–100 % um. Bereits erfasste Messpunkte werden verworfen. Fortfahren?'))return;
  }
  if(rangeChanged){
   fieldValue('calUnit',p.unit);
   fieldValue('pmin',p.pmin);
   fieldValue('pmax',p.pmax);
  }
  $('gwPressureCount').value=String(p.pCount);$('gwTemperatureCount').value=String(p.tCount);
  $('gwComplexity').value=p.complex?'advanced':'simple';
  $('gwSOrder').value=String(Math.min(3,p.pCount-1));
  $('gwTOrder').value=String(p.tCount-1);
  $('gwThermalFit').value=p.fitMode||'full';
  setTemperatureInputs(p.tCount,p.temperatures);
  renderPlan();
 }
 function defaultTemperatures(n){return window.ELMOS_PTC_DEV_UI?.active?.()?(n===1?[25]:n===2?[25,80]:[0,25,80]):(n===1?[25]:n===2?[10,60]:[-10,25,65])}
 function setTemperatureInputs(n,values){
  const parent=$('gwTemperatures'),existing=[...parent.querySelectorAll('input')].map(el=>Number(el.value));
  const target=values||(existing.length===n?existing:defaultTemperatures(n));
  parent.replaceChildren();
  for(let i=0;i<n;i++){
   const label=document.createElement('label');
   label.textContent='Temperaturstufe '+(i+1)+' (°C)';
   const input=document.createElement('input');input.type='number';input.step='any';input.min='-40';input.max='125';input.dataset.gwTemperature=String(i);input.value=String(target[i]);
   input.addEventListener('change',renderPlan);label.appendChild(input);parent.appendChild(label);
  }
 }
 function tempValues(n){
  const fields=[...$('gwTemperatures').querySelectorAll('input')];
  if(fields.length!==n)setTemperatureInputs(n);
  return [...$('gwTemperatures').querySelectorAll('input')].map(x=>x.value);
 }
 let automaticThermalPlan=null;
 const thermalPair=t=>[Number.isFinite(Number(t))?Number(t):25,Number(t)===80?25:80];
 function temperatureSourceChanged(){
  const count=$('gwTemperatureCount');if(!count)return;
  if(window.ELMOS_PTC_DEV_UI?.active?.()&&Number(count.value)<2){automaticThermalPlan={count:count.value,temps:tempValues(Number(count.value)),order:$('gwTOrder').value};count.value='2';$('gwTOrder').value='1';setTemperatureInputs(2,thermalPair(automaticThermalPlan.temps[0]));}
  else if(!window.ELMOS_PTC_DEV_UI?.active?.()&&automaticThermalPlan){if(count.value==='2'&&JSON.stringify(tempValues(2).map(Number))===JSON.stringify(thermalPair(automaticThermalPlan.temps[0]))){count.value=automaticThermalPlan.count;$('gwTOrder').value=automaticThermalPlan.order;setTemperatureInputs(Number(count.value),automaticThermalPlan.temps);}automaticThermalPlan=null;}
  renderPlan();window.ELMOS_PTC_DEV_UI?.refresh?.();
 }
 function writeTkeControls(prefix,value,unit='%/K'){
  const u=$(prefix+'TkeUnit'),v=$(prefix+'TkeValue');
  u.value=unit;u.dataset.previous=unit;v.value=String(ELMOS_CAL.tkeFromPercent(value,unit));v.dataset.accepted=v.value;
 }
 function readTkeControls(prefix){
  const unit=$(prefix+'TkeUnit').value;
  return {tkePercentPerK:ELMOS_CAL.tkeToPercent($(prefix+'TkeValue').value,unit),tkeUnit:unit};
 }
 function makePlan(){
  const pCount=Number($('gwPressureCount').value),tCount=Number($('gwTemperatureCount').value);
  const complex=$('gwComplexity').value==='advanced';
  return ELMOS_GUIDED_PLAN.create({
   pCount,tCount,pmin:$('pmin').value,pmax:$('pmax').value,unit:$('calUnit').value,
   temperatures:tempValues(tCount),samples:$('calSampleCount').value,outputLimit:$('calDspLimit').value,
   orderS:complex?$('gwSOrder').value:undefined,orderT:complex?$('gwTOrder').value:undefined,
    fitMode:pCount===2&&tCount===2?$('gwThermalFit').value:'full',
    ...(pCount===2&&tCount===2&&$('gwThermalFit').value==='fixed-tke'?readTkeControls('gw'):{})
  });
 }
 // Read-only UI state: never change temperature source, plan, adapter or registers.
 function temperatureCompensationEnabled(){
  const count=Number($('gwTemperatureCount')?.value);return !Number.isFinite(count)||count<1?true:count>1&&($('gwComplexity')?.value!=='advanced'||Number($('gwTOrder')?.value)>0);
 }
 function syncTemperaturePresentation(){
  if(!root||!$('gwTemperatureCount'))return;
  const enabled=temperatureCompensationEnabled();
  root.dataset.temperatureCompensation=enabled?'on':'off';
  setText('gwSetupThermalHeading',enabled?'Temperatur und DSP':'DSP-Zielbereich');
  setText('gwSetupThermalNote',enabled?'Temperaturstufen und digitaler Zielbereich':'Nur Druck · Chiptemperatur separat als Referenz');
  window.ELMOS_PTC_DEV_UI?.refresh?.();
 }
 function renderPlan(){
  const pCount=Number($('gwPressureCount').value),tCount=Number($('gwTemperatureCount').value);
  const advanced=$('gwComplexity').value==='advanced';
  $('gwOrderFields').hidden=!advanced;
  const maxOrder=Math.min(3,pCount-1);
  for(const opt of $('gwSOrder').options)opt.disabled=Number(opt.value)>maxOrder;
  for(const opt of $('gwTOrder').options)opt.disabled=Number(opt.value)>=tCount;
  if(Number($('gwSOrder').value)>maxOrder)$('gwSOrder').value=String(maxOrder);
  if(Number($('gwTOrder').value)>=tCount)$('gwTOrder').value=String(tCount-1);
   const thermalEligible=pCount===2&&tCount===2&&(!advanced||Number($('gwTOrder').value)===1);
   $('gwThermalFitRow').hidden=!thermalEligible;
   if(!thermalEligible)$('gwThermalFit').value='full';
   const fixed=thermalEligible&&$('gwThermalFit').value==='fixed-tke';
   $('gwUseTypicalTke').checked=fixed;
   for(const id of ['gwTkeValueLabel','gwTkeUnitLabel','gwTkeHint'])$(id).hidden=!fixed;
  try{
   const candidate=makePlan();plan=candidate;
   const tags=candidate.points.map(p=>'<span><b>'+p.label+'</b>'+p.pressure+' '+candidate.unit+(candidate.tCount>1?' · '+p.temperature+' °C':'')+'</span>').join('');
   $('gwPlanPreview').innerHTML='<strong>'+candidate.pCount+' Druckpunkte'+(candidate.tCount>1?' / '+candidate.tCount+' Temperaturstufen':'')+' · '+candidate.total+' Messungen</strong><p>'+(candidate.fitMode==='fixed-tke'?'TK0 messen · TK E '+ELMOS_CAL.tkeFromPercent(candidate.tkePercentPerK,candidate.tkeUnit)+' '+candidate.tkeUnit+' vorgegeben':candidate.fitMode==='tk0'?'TK0 ohne TKE · 3 Koeffizienten':'Druckpolynom '+candidate.orderS+'. Ordnung'+(candidate.tempComp?' · Temperaturpolynom '+candidate.orderT+'. Ordnung':' · ohne Temperaturkorrektur'))+' · '+candidate.samples+' Samples je Messung</p><div class="gw-matrix">'+tags+'</div>';
   $('gwPlanPreview').className='gw-summary';
   const setup=$('gwSetupPreview');
   const zeroNote=candidate.bipolar?' · Referenznullpunkt: 0 '+candidate.unit+' = '+Number(candidate.zeroPercent.toFixed(4))+' % FS · DSP-Prüfung bei 0 '+candidate.unit+' vorgesehen.':'';
   if(setup)setup.textContent='Geplant: '+candidate.total+' Messungen · '+candidate.pmin+' bis '+candidate.pmax+' '+candidate.unit+(candidate.tCount>1?' · Temperatur '+candidate.temperatures.join(' / ')+' °C':'')+zeroNote;
   msg('');
  }catch(e){
   plan=null;$('gwPlanPreview').textContent=e.message;$('gwPlanPreview').className='gw-alert error';
  }
  syncTemperaturePresentation();
  document.querySelectorAll('[data-gw-preset]').forEach(btn=>{
   const p=ELMOS_GUIDED_PLAN.presets[btn.dataset.gwPreset];
   btn.setAttribute('aria-pressed',String(p.pCount===pCount&&p.tCount===tCount&&p.complex===advanced&&(p.fitMode||'full')===$('gwThermalFit').value));
  });
 }
 function fieldValue(id,value,event='change'){
  const el=$(id);if(!el)return;
  const next=String(value);
  if(String(el.value)!==next){el.value=next;el.dispatchEvent(new Event(event,{bubbles:true}))}
 }
 function pointSettingIds(point){
  if(point.slot==='lo')return ['pointLoName','calLoTemp'];
  if(point.slot==='hi')return ['pointHiName','calHiTemp'];
  const k=point.extraSlot??point.index;return ['calExtra'+k+'Name','calExtra'+k+'Pressure','calExtra'+k+'Temp'];
 }
 // DSP limits can be reset independently of the physical measurement matrix.
 function seriesMatrixSignature(p){
  return JSON.stringify([p.pCount,p.tCount,p.pmin,p.pmax,p.unit,p.temperatures,p.samples,p.orderS,p.orderT,p.fitMode]);
 }
 function readPointSettings(matrix){
  const fields=matrix.points.flatMap(pointSettingIds).map(id=>[id,$(id).value]);
  return {signature:seriesMatrixSignature(matrix),fields,complexity:$('gwComplexity').value};
 }
 function applyFitPlan(p){
  const sameFixed=p.fitMode==='fixed-tke'&&$('calFitMode').value==='fixed-tke';
  let old=NaN;try{old=readTkeControls('cal').tkePercentPerK}catch(_){}
  // Release the old TK0 constraint before applying the new polynomial orders.
  if(!sameFixed)fieldValue('calFitMode','full');
  fieldValue('calSOrder',p.orderS);
  fieldValue('calTOrder',p.orderT);
  fieldValue('calFitMode',p.fitMode);
  if(p.fitMode==='fixed-tke'){
   writeTkeControls('cal',p.tkePercentPerK,p.tkeUnit);
   if(old!==p.tkePercentPerK)$('calTkeValue').dispatchEvent(new Event('change',{bubbles:true}));
  }
 }
 function applyPlan(){
  let p=makePlan();
  if(window.ELMOS_PTC_DEV_UI?.active?.()){const first=[...p.temperatures].sort((a,b)=>Math.abs(a-25)-Math.abs(b-25))[0];p={...p,points:p.points.slice().sort((a,b)=>(a.temperature===first?0:1)-(b.temperature===first?0:1)||a.temperature-b.temperature||a.pressure-b.pressure).map((x,index)=>({...x,extraSlot:x.slot.startsWith('extra')?(x.extraSlot??x.index):x.extraSlot,index}))};}
  const nextSignature=JSON.stringify(p);
  if(signature===nextSignature)return p;
  if(signature!==null&&p.fitMode==='fixed-tke'){
   let old=null;try{old=JSON.parse(signature)}catch(_){}
   if(old?.fitMode==='fixed-tke'&&seriesMatrixSignature(old)===seriesMatrixSignature(p)&&old.outputLimit===p.outputLimit){
    plan=p;signature=nextSignature;applyFitPlan(p);return p;
   }
  }
  if(signature!==null&&(state().points||[]).length){
   if(!window.confirm('Die Messmatrix wurde geändert. Bereits erfasste Messpunkte werden verworfen. Neue Messung beginnen?'))
    throw Error('Änderung abgebrochen. Bisherige Messpunkte bleiben erhalten.');
   $('calPointClear').click(); // Originaler, sicherer Löschpfad; keine Hardwareaktion.
  }
  // Setting point-count first invokes the ORIGINAL safe invalidation of old points.
  fieldValue('calPointCount',p.total);
  fieldValue('pmin',p.pmin);fieldValue('pmax',p.pmax);
  fieldValue('calUnit',p.unit);
  fieldValue('calSampleCount',p.samples);
  applyFitPlan(p);
  fieldValue('calDspLimit',p.outputLimit);
  for(const point of p.points){
   const name=point.label+' · '+point.pressure+' '+p.unit;
   if(point.slot==='lo'){
    $('pointLoName').value=name;$('pointLoName').dataset.userEdited='1';
    fieldValue('calLoTemp',point.temperature);
   }else if(point.slot==='hi'){
    $('pointHiName').value=name;$('pointHiName').dataset.userEdited='1';
    fieldValue('calHiTemp',point.temperature);
   }else{
    const k=point.extraSlot??point.index;
    const nameEl=$('calExtra'+k+'Name');nameEl.value=name;nameEl.dataset.userEdited='1';
    const pressure=$('calExtra'+k+'Pressure');pressure.dataset.userEdited='1';
    fieldValue('calExtra'+k+'Pressure',point.pressure);
    fieldValue('calExtra'+k+'Temp',point.temperature);
   }
  }
  if(seriesPointFields?.signature===seriesMatrixSignature(p)){
   for(const [id,value] of seriesPointFields.fields)fieldValue(id,value);
  }
  seriesPointFields=null;
  fieldValue('calVerifyCount',1);
  if(p.fitMode==='fixed-tke'){
   // Default to the last planned temperature, so no additional temperature transition is needed.
   fieldValue('calVerifyTemperature',p.points.at(-1).temperature,'input');
  }
  // New matrices verify at reference zero for bipolar ranges, otherwise at midpoint.
  // Re-entering the same matrix returns above, so manual verification edits stay intact.
  const verificationPressure=p.verificationPressure;
  if(Number.isFinite(verificationPressure))fieldValue('calVerifyPressure',Number(verificationPressure.toPrecision(12)),'input');
  signature=nextSignature;captureHighFirst=false;selectedPoint=0;plan=p;latestCapture=null;lastCaptureRenderKey=null;
  return p;
 }
 function syncImportedConfig(event){
  if($('gwPresetDialog')?.open)$('gwPresetDialog').close();
  const included=event?.detail?.included||[];
  if(!included.some(g=>['reference','measurement','dsp'].includes(g))){
   msg('Config übernommen. Die Messmatrix bleibt unverändert.','success');
   return;
  }
  const s=Number($('calSOrder').value),t=Number($('calTOrder').value),
   total=Number($('calPointCount').value);
  if(included.includes('measurement')||included.includes('dsp')){
   const matrix=event.detail.matrix;
   const candidates=[];
   for(let p=2;p<=5;p++)for(let temp=1;temp<=3;temp++){
    if((p*temp===total||(p===2&&temp===2&&total===3&&['tk0','fixed-tke'].includes($('calFitMode').value)))&&p>s&&temp>t)candidates.push({p,temp,fitMode:$('calFitMode').value});
   }
   if(!candidates.length&&!matrix){
    msg('Die importierten DSP- und Messparameter können nicht automatisch als Wizard-Matrix dargestellt werden. Bitte Druck-/Temperaturpunkte im Plan kontrollieren.','warn');
    return;
   }
   const oldP=Number($('gwPressureCount').value),oldT=Number($('gwTemperatureCount').value);
   candidates.sort((a,b)=>
    (Math.abs(a.p-oldP)*2+Math.abs(a.temp-oldT))-
    (Math.abs(b.p-oldP)*2+Math.abs(b.temp-oldT)));
   const selected=matrix||candidates[0];
   $('gwPressureCount').value=String(selected.p);
   $('gwTemperatureCount').value=String(selected.temp);
   // Even for measurement-only files, never silently overwrite an unchanged DSP order.
   $('gwComplexity').value='advanced';
   $('gwSOrder').value=String(s);$('gwTOrder').value=String(t);
    $('gwThermalFit').value=selected.fitMode||$('calFitMode').value||'full';
   if($('gwThermalFit').value==='fixed-tke'){
    const tke=selected.tkePercentPerK!==undefined?selected:readTkeControls('cal');
    writeTkeControls('gw',tke.tkePercentPerK,tke.tkeUnit);
   }
   setTemperatureInputs(selected.temp, matrix?.temperatures);
  }
  signature=null;renderPlan();
  msg('Config übernommen. Prüfe die Messmatrix und Temperatur-Sollwerte, bevor du Referenzmessungen aufnimmst.','success');
 }
 function pointRecord(point){
  const values=state().points||[];
  return values.find(p=>point.slot==='lo'?p.kind==='lo':point.slot==='hi'?p.kind==='hi':p.kind==='extra'&&p.slot===(point.extraSlot??point.index));
 }
 function pointRow(point){
  if(point.slot==='lo')return $('gwPointHost').querySelector('.cal-point-row:not([data-cal-extra])');
  if(point.slot==='hi')return [...$('gwPointHost').querySelectorAll('.cal-point-row:not([data-cal-extra])')].at(-1);
  return $('calExtra'+(point.extraSlot??point.index)+'Row');
 }
 function renderOutputOptions(){
  if(!mode)return;
  const selected=$('expertOutputMode').value;
  $('gwAdvancedOutput').hidden=!$('expertMode').checked||['i2c','onewire','0','6','7'].includes(selected);
  $('expertScaleEnable').closest('label').hidden=['i2c','onewire','0','6','7'].includes(selected);
  const analog=['keep','1','2','3'].includes(selected);
  $('gwOutputVoltage').hidden=!analog;
  updateOutputPresentation();
 }
 function updateOutputPresentation(s=state()){
  const page=$('gwPage7'),calibration=task==='calibration';
  page.classList.toggle('gw-output-calibration',calibration);
  page.classList.toggle('gw-output-no-reread',(calibration||task==='output')&&s.currentNvmBackup);
  const simpleAnalog=(calibration||task==='output')&&!$('expertMode').checked&&['1','2','3'].includes($('expertOutputMode').value);
  page.classList.toggle('gw-output-auto-analog',simpleAnalog);
  $('gwOutputSkipAlarm').hidden=stage!==7||!(calibration||task==='output')||connectionOpen||!!nextSensorPending;
  $('gwOutputSkipAlarm').disabled=!outputNavigationReady(s);
  if(stage===7)$('gwNext').textContent='Weiter zu Alarmen & Fehlern';
 }
 function outputNavigationReady(s){
  return !!(s.chip&&!s.connectionBusy&&!s.nvmBusy&&!fixedFitBusy&&(task==='output'?s.outputReady:s.calVerified&&!s.outputScalingRequired&&s.calibrationOutputConfirmed));
 }
 // Move the original status element, not a copy. Its original classic-view
 // placeholder is retained by moveId, so restoring classic remains unchanged.
 function syncVerificationMessages(){
  const message=$('calRamMsg'),details=$('gwVerifyDetails'),alerts=$('gwVerifyStatuses');
  if(!message||!details||!alerts)return;
  const urgent=message.classList.contains('error');
  const target=urgent?alerts:details;
  if(message.parentNode!==target){
   if(urgent)target.appendChild(message);
   else target.insertBefore(message,$('calVerifyList'));
  }
  alerts.hidden=!urgent;
 }
 function renderVerificationPlot(){
  const host=$('gwVerifyPlot'),data=autoPostBootData||window.ELMOS_GUIDED_API?.verificationResults?.();
  if(!host||!data)return;
  const key=JSON.stringify(data);
  if(host.dataset.renderKey===key)return;
  host.dataset.renderKey=key;host.replaceChildren();
  const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
  const format=n=>Number.isFinite(n)?n.toLocaleString('de-CH',{maximumFractionDigits:5,minimumFractionDigits:0}):'—';
  const signed=n=>Number.isFinite(n)?(n>0?'+':'')+format(n):'—';
  const q=ELMOS_GUIDED_PLAN.verificationSeriesPlot(data.tolerance,data.points);
  if(!q){host.append(node('p','gw-verify-empty','Gültige Anzahl Prüfpunkte und Toleranz eingeben.'));return;}
  const frame=node('div','gw-verify-series');if(autoPostBootData)frame.append(node('p','muted','Nachmessung nach Neustart · '+autoPostBootData.completed+' / '+autoPostBootData.total+' Prüfpunkte'));
  const ns='http://www.w3.org/2000/svg';
  const svgNode=(tag,attrs,content)=>{const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(content!==undefined)e.textContent=content;return e;};
  const svg=svgNode('svg',{viewBox:'0 0 '+q.width+' '+q.height,role:'img','aria-label':'Prüfpunkte von links nach rechts, Abweichung und Toleranz in '+data.unit});
  svg.style.minWidth=data.points.length>5?q.width+'px':'0';
  const line=(x1,y1,x2,y2,cls)=>svgNode('line',{x1,y1,x2,y2,class:cls});
  const label=(x,y,value,anchor='middle',cls='gw-verify-label')=>svgNode('text',{x,y,'text-anchor':anchor,class:cls},value);
  svg.append(svgNode('rect',{x:q.left,y:q.top,width:q.right-q.left,height:q.bottom-q.top,rx:5,class:'gw-verify-track'}));
  svg.append(svgNode('rect',{x:q.left,y:q.upper,width:q.right-q.left,height:q.lower-q.upper,class:'gw-verify-band'}));
  for(const y of [q.upper,q.lower])svg.append(line(q.left,y,q.right,y,'gw-verify-limit'));
  svg.append(line(q.left,q.zero,q.right,q.zero,'gw-verify-zero'));
  svg.append(label(q.left-7,q.upper+4,'+'+format(data.tolerance),'end'),label(q.left-7,q.zero+4,'0','end'),label(q.left-7,q.lower+4,'−'+format(data.tolerance),'end'));
  svg.append(label(q.left,10,data.unit,'start'));
  for(const [i,item] of data.points.entries()){
   const m=q.marks[i],kind=['passed','failed','repeat','measuring'].includes(item.status)?item.status:'pending';
   const status=kind==='passed'?'Bestanden':kind==='failed'?'Nicht bestanden':kind==='repeat'?'Erneut prüfen':kind==='measuring'?'Messung läuft':'Offen';
   const group=svgNode('g',{class:'gw-verify-point is-'+kind});
   const description='Punkt '+(item.slot+1)+' · Referenz '+format(item.pressure)+' '+data.unit+' · '+status+(m.y===null?'':' · Abweichung '+signed(item.error)+' '+data.unit)+(item.reason?' · '+item.reason:'');
   group.append(svgNode('title',{},description));
   group.append(line(m.x,q.top,m.x,q.bottom,'gw-verify-grid'));
   if(m.y!==null){
    group.append(svgNode('circle',{cx:m.x,cy:m.y,r:6.5,class:'gw-verify-marker'}));
    // Only show a direct numeric label when it has room; details remain accessible in the tooltip and protocol.
    if(data.points.length<=5)group.append(label(m.x,m.y<q.top+22?m.y+20:m.y-12,signed(item.error),'middle','gw-verify-value'));
   }else{
    group.append(label(m.x,q.bottom-9,kind==='failed'?'!':kind==='measuring'?'…':'—','middle','gw-verify-value'));
   }
   group.append(label(m.x,q.bottom+17,'P'+(item.slot+1)),label(m.x,q.bottom+33,kind==='passed'?'✓':kind==='failed'?'✕':kind==='repeat'?'↻':'—','middle','gw-verify-value'));
   svg.append(group);
  }
  frame.append(svg);host.append(frame);
  const passed=data.points.filter(x=>x.status==='passed').length;
  host.append(node('p','gw-verify-summary',passed+' von '+data.points.length+' Prüfpunkten bestanden · Toleranz ±'+format(data.tolerance)+' '+data.unit));
 }
 function captureNumber(value){
  return Number.isFinite(value)?Number(value).toLocaleString('de-CH',{maximumFractionDigits:1}):'—';
 }
 function setCaptureLabel(node,text){
  if(!node)return;
  if(!originalCaptureLabels.has(node))originalCaptureLabels.set(node,node.textContent);
  node.textContent=text;
 }
 function captureRole(point){
  if(point.slot==='lo')return 'Unterer Druckpunkt';
  if(point.slot==='hi')return 'Oberer Druckpunkt';
  return point.temperatureIndex>0&&point.pressureIndex===0?'TK0-Temperaturpunkt':'Zusätzlicher Kalibrierpunkt';
 }
 function captureTime(record){
  const at=new Date(record.at);
  return Number.isNaN(at.getTime())?'Zeit unbekannt':at.toLocaleTimeString('de-CH',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
 }
 function capturePoints(){return ELMOS_GUIDED_PLAN.guidedCaptureOrder(plan.points,captureHighFirst);}
 function captureReference(point){
  const extra=point.extraSlot??point.index;
  const pId=point.slot==='lo'?'pmin':point.slot==='hi'?'pmax':'calExtra'+extra+'Pressure';
  const tId=point.slot==='lo'?'calLoTemp':point.slot==='hi'?'calHiTemp':'calExtra'+extra+'Temp';
  const unit=$('calUnit').value==='custom'?($('calUnitOther').value.trim()||'Einheit'):$('calUnit').value;
  return ELMOS_GUIDED_PLAN.captureReferenceDisplay($(pId).value,$(tId).value,unit,plan.tCount>1);
 }
 function renderCapture(){
  if(!plan)return;
  const points=capturePoints().map((point,index)=>({point,index,record:pointRecord(point)}));
  const key=JSON.stringify({
   plan:signature,selectedPoint,captureHighFirst,
   references:points.map(({point})=>captureReference(point)),
   captured:points.map(({record})=>record?[record.at,record.pressure,record.temperature,record.adc_s,record.adc_t,record.spread,record.sampleCount]:null),
   latest:latestCapture,ready:state().calibrationReady
  });
  // The live refresh loop runs frequently; do not rebuild cards on every poll.
  const nav=$('gwPointNav');
  if(lastCaptureRenderKey===key&&nav.children.length===points.length)return;
  nav.replaceChildren();
  for(const {point,index,record} of points){
   const btn=document.createElement('button');
   btn.type='button';
   btn.className=(index===selectedPoint?'gw-selected ':'')+(record?'gw-done':'gw-pending');
   btn.setAttribute('aria-current',index===selectedPoint?'step':'false');
   const label=document.createElement('span');label.className='gw-point-nav-label';
   const reference=captureReference(point);
   label.textContent=(record?'✓  ':'')+(index+1)+'. '+reference.pressure+(reference.thermal?' · '+reference.temperature:'');
   const status=document.createElement('span');status.className='gw-point-nav-state';
   status.textContent=record?'Aufgenommen · '+captureTime(record):index===selectedPoint?'Jetzt messen':'Noch offen';
   btn.append(label,status);
   if(record){
    const values=document.createElement('span');values.className='gw-point-nav-data';
    values.textContent='ADC_S '+captureNumber(record.adc_s)+' · ADC_T '+captureNumber(record.adc_t);
    btn.appendChild(values);
    const delta=ELMOS_GUIDED_PLAN.captureDelta(points,index);
    if(delta){
     const diff=document.createElement('span');diff.className='gw-point-nav-delta';
     const sign=delta.digits>=0?'+':'−';
     const label=delta.kind==='pressure'?'Druckhub ΔADC_S':'Temperatur-ΔADC_S';
     diff.textContent=label+' '+sign+captureNumber(Math.abs(delta.digits))+' Digits'+
      (delta.kind==='temperature'&&Number.isFinite(delta.adcTDelta)?' · ΔADC_T '+(delta.adcTDelta>=0?'+':'−')+captureNumber(Math.abs(delta.adcTDelta)):'');
     btn.appendChild(diff);
    }
    const stats=document.createElement('span');stats.className='gw-point-nav-meta';
    stats.textContent=(Number.isFinite(record.spread)?'Streuung '+captureNumber(record.spread)+' Digits · ':'')+
     (record.sampleCount||'—')+' Samples';
    btn.appendChild(stats);
   }
   btn.addEventListener('click',()=>{selectedPoint=index;latestCapture=null;renderCapture()});
   nav.appendChild(btn);
   const row=pointRow(point);
   if(row){
    row.classList.toggle('gw-point-active',index===selectedPoint);
    setCaptureLabel(row.querySelector('.between h3'),'Messpunkt '+(index+1)+' · '+captureRole(point));
    const button=point.slot==='lo'?$('capLo'):point.slot==='hi'?$('capHi'):$('calExtra'+(point.extraSlot??point.index)+'Capture');
    setCaptureLabel(button,'Messpunkt '+(index+1)+' aufnehmen');
   }
  }
  const captured=points.filter(({record})=>!!record);
  const allDone=captured.length===plan.total;
  const success=$('gwPointConfirmation');
  const confirmed=latestCapture&&points[latestCapture.index]?.record?.at===latestCapture.at;
  // No duplicate results table: completed points are already marked on the left.
  // A single concise success line precedes the next point, then the completion state.
  success.hidden=!confirmed||allDone;
  if(!success.hidden)success.textContent='✓ Messpunkt '+(latestCapture.index+1)+' aufgenommen';
  const {point:currentPoint,record}=points[selectedPoint];
  const current=$('gwCurrentSetpoint');current.replaceChildren();
  const invalid=allDone&&state().calibrationReady===false;
  current.classList.toggle('gw-next-complete',allDone&&!invalid);
  current.classList.toggle('gw-next-invalid',invalid);
  const heading=document.createElement('strong');
  heading.className='gw-next-heading';
  heading.textContent=invalid?'Messpunkte korrigieren':allDone?'✓ Alle Messpunkte aufgenommen':
   record?'Messpunkt '+(selectedPoint+1)+' ist bereits aufgenommen':
   'Als Nächstes: Messpunkt '+(selectedPoint+1)+' messen';
  const text=document.createElement('span');
  text.className='gw-next-detail';
  text.textContent=invalid?'Wähle den fehlerhaften Messpunkt, lösche ihn und nimm ihn neu auf.':allDone?'Alle '+plan.total+' Referenzen wurden gespeichert. Weiter zur Koeffizientenberechnung.':
   record?'Bei Bedarf diesen Messpunkt löschen und neu aufnehmen oder einen anderen Punkt wählen.':
   'Druck'+(plan.tCount>1?' und Temperatur':'')+' stabilisieren lassen, dann Messpunkt aufnehmen.';
  current.append(heading);
  if(!allDone){
   const reference=captureReference(currentPoint),setpoints=document.createElement('div');
   setpoints.className='gw-reference-targets';
   const target=(label,value,cls)=>{const cell=document.createElement('div'),caption=document.createElement('small'),number=document.createElement('strong');cell.className=cls;caption.textContent=label;number.textContent=value;cell.append(caption,number);return cell;};
   setpoints.append(target('Solldruck',reference.pressure,'gw-reference-pressure'));
   setpoints.append(target(reference.thermal?'Solltemperatur':'Referenztemperatur',reference.temperature,reference.thermal?'gw-reference-temperature':'gw-reference-temperature is-reference'));
   current.append(setpoints);
  }
  current.append(text);
  const spans=ELMOS_GUIDED_PLAN.captureSpans(points);
  if(spans.length){
   const totals=ELMOS_GUIDED_PLAN.summarizeSpans(spans);
   if(totals.length){
    const overview=document.createElement('div');overview.className='gw-span-overview';
    for(const range of totals){
     const group=document.createElement('div'),label=document.createElement('small'),value=document.createElement('strong'),detail=document.createElement('span');
     const unit=range.kind==='pressure'?plan.unit:'°C';
     label.textContent=(range.kind==='pressure'?'Druckhub · ADC_S':'Temperaturhub · ADC_T')+' · '+captureNumber(range.from)+'–'+captureNumber(range.to)+' '+unit;
     value.textContent='Δ '+captureNumber(range.delta)+' Digits';
     detail.textContent='Min. '+captureNumber(range.min)+' · Max. '+captureNumber(range.max)+' Digits';
     group.append(label,value,detail);overview.append(group);
    }
    current.append(overview);
   }
   const summary=document.createElement('div');summary.className='gw-capture-spans';
   for(const span of spans){
    const line=document.createElement('div'),name=document.createElement('span'),value=document.createElement('strong'),detail=document.createElement('small');
    const fixed=span.kind==='pressure'?captureNumber(span.fixed)+' °C':captureNumber(span.fixed)+' '+plan.unit;
    const unit=span.kind==='pressure'?plan.unit:'°C';
    name.textContent=(span.kind==='pressure'?'Druckhub · ADC_S':'Temperaturhub · ADC_T');
    value.textContent=captureNumber(span.span)+' Digits';
    detail.textContent=captureNumber(span.from)+' → '+captureNumber(span.to)+' '+unit+' · bei '+fixed;
    line.title='Messpunkt '+(span.fromIndex+1)+' → '+(span.toIndex+1)+' · Δ '+(span.delta>=0?'+':'−')+captureNumber(Math.abs(span.delta))+' Digits';
    const raw=document.createElement('small');
    raw.textContent='ADC-Endpunkte: '+captureNumber(span.rawMin)+' … '+captureNumber(span.rawMax)+' Digits';
    line.append(name,value,detail,raw);summary.append(line);
   }
   current.append(summary);
  }
  setText('gwFooterHint',invalid?'Messpunkte prüfen · Berechnung noch nicht freigegeben':captured.length+' / '+plan.total+' Messpunkte aufgenommen');
  lastCaptureRenderKey=key;
 }
 function observeCapture(){
  if(stage!==4||!plan)return;
  const target=capturePoints()[selectedPoint];
  const old=pointRecord(target)?.at||null;
  if(pendingCapture)window.clearInterval(pendingCapture);
  let ticks=0;
  pendingCapture=window.setInterval(()=>{
   if(!mode||stage!==4||ticks++>200){window.clearInterval(pendingCapture);pendingCapture=null;return}
   const record=pointRecord(target);
   if(!record||record.at===old||state().capturePending)return;
   window.clearInterval(pendingCapture);pendingCapture=null;
   // Acknowledge only measurements confirmed by the existing capture workflow.
   latestCapture={index:target.index,at:record.at};
   const ordered=capturePoints();let nextIndex=ordered.findIndex((p,i)=>i>target.index&&!pointRecord(p));if(nextIndex<0)nextIndex=ordered.findIndex(p=>!pointRecord(p));
   if(nextIndex>=0&&selectedPoint===target.index)selectedPoint=nextIndex;
   // A single update confirms the new sample and highlights the next action.
   renderCapture();
  },320);
 }
 function statusText(){
  const s=state();
  if(s.connectionPreparing)return s.connectionPhase||'Verbindung wird vorbereitet';
  if(!s.chip)return s.diagnosticUid?'E703.11 erkannt · Diagnose':'Kein E703.11 erkannt';
  return 'E703.11 verbunden · '+(s.uid||'Chip gelesen');
 }

 const measurementNumber=(value,decimals=0)=>{
  if(!Number.isFinite(value))return '—';
  return Number(value).toLocaleString('de-CH',{minimumFractionDigits:decimals,maximumFractionDigits:decimals})
 };
 function startAfeWindow(){
  afeStatsStart=Date.now();
  afeGainSignature=JSON.stringify(window.ELMOS_GUIDED_API?.telemetry?.()?.gains||{});
 }
 function updateAfeTelemetry(){
  const api=window.ELMOS_GUIDED_API;
  const t=api?.telemetry?.();
  if(!t)return;
  const signature=JSON.stringify(t.gains||{});
  if(signature!==afeGainSignature){afeStatsStart=Date.now();afeGainSignature=signature}
  const stats=api.afeStats?.(afeStatsStart)||{count:0};
  window.ELMOS_PTC_DEV_UI?.update?.(t,stats);
  setText('gwAfeAdcValue',measurementNumber(t.adcS));
  setText('gwAfeMin',measurementNumber(stats.min));
  setText('gwAfeMax',measurementNumber(stats.max));
  setText('gwAfeHub',measurementNumber(stats.hub));
  const badge=$('gwAfeLiveBadge');
  badge.textContent=!t.online?'Nicht verbunden':t.adcS===null?'Warte auf ADC':t.live?'Live':'Messung pausiert';
  badge.className='gw-live-badge'+(t.adcS!==null?' is-live':'');
  const quality=$('gwAfeQuality');
  quality.className='gw-afe-quality';
  if(!stats.count){
   quality.textContent='Noch keine Live-Messungen. Digitaler Bereich −32’768 bis +32’767 Digits. Der Drucksignalhub wird separat an den Referenzpunkten geprüft.';
  }else if(stats.limitExceeded||t.adcS<=-32768||t.adcS>=32767){
   quality.classList.add('is-warning');
   quality.textContent='ADC-LIVE-01: Digitale Darstellungsgrenze erreicht (−32’768 / +32’767). Live-Minimum '+measurementNumber(stats.min)+', Maximum '+measurementNumber(stats.max)+', aktuell '+measurementNumber(t.adcS)+' Digits. PGA, Offset und analogen Linearbereich prüfen.';
  }else if(stats.count<2){
   quality.textContent='Warte auf weitere Live-Messwerte.';
  }else{
   quality.textContent='Live-Spanne '+measurementNumber(stats.hub)+' Digits bei '+stats.count+' Messwerten; keine digitale Grenze im beobachteten Zeitraum erreicht. Bei konstantem Druck zeigt die Spanne die Signalschwankung. Kein bestätigter Drucksignalhub: untere und obere Referenz mit identischer AFE separat prüfen.';
  }
 }
 function updateFinishTelemetry(){
  const api=window.ELMOS_GUIDED_API,t=api?.telemetry?.(),s=state();
  if(!t)return;
  const scaled=Number.isFinite(t.sensorValue);
  setText('gwFinishSignalValue',measurementNumber(scaled?t.sensorValue:t.dspRaw,scaled?2:0));
  setText('gwFinishSignalUnit',scaled?t.unit:t.dspRaw!==null?'Digits':'—');
  setText('gwFinishDsp',measurementNumber(t.dspRaw));
  setText('gwFinishAdc',measurementNumber(t.adcS));
  setText('gwFinishTemp',measurementNumber(t.adcT));
  setText('gwFinishTime',t.dspTime?new Date(t.dspTime).toLocaleTimeString('de-CH',{hour12:false}):'—');
  const badge=$('gwFinishStatus');
  badge.textContent=!t.online?'Nicht verbunden':t.dspRaw===null?'Warte auf DSP':t.live?'Live':'Letzter Messwert';
  badge.className='gw-live-badge'+(t.dspRaw!==null?' is-live':'');
  const source=$('gwFinishSource');
  source.textContent=t.dspRaw===null?'Kein aktueller DSP_S-Wert verfügbar. Bitte Verbindung und Live-Messung prüfen.':
   !scaled?'DSP_S direkt aus Register 0x30. Es fehlt ein bestätigtes Abgleichprofil.':
   ['i2c-default','i2c-manual'].includes(t.range?.kind)?'DSP_S in % gemäss digitaler I²C-Bereichsvorgabe (nicht als Abgleich bestätigt).':t.range?.kind==='standard'?'DSP_S in % mit rekonstruiertem DSP-Endwert (10–90 % VDD angenommen).':'DSP_S in % mit bestätigtem DSP-Endwert.';
  const {min,max}=t.range||{};
  const progress=scaled&&max>min?100*(t.sensorValue-min)/(max-min):0;
  $('gwFinishBar').style.width=Math.max(0,Math.min(100,progress)).toFixed(2)+'%';
  setText('gwFinishRangeMin',scaled?measurementNumber(min,2)+' '+t.unit:'—');
  setText('gwFinishRangeMax',scaled?measurementNumber(max,2)+' '+t.unit:'—');
  const v=t.voltageTargets;
  setText('gwFinishConfig',v?
   'Sollwerte: S0 '+measurementNumber(v.s0,3)+' V · S1 '+measurementNumber(v.s1,3)+' V · VDD '+measurementNumber(v.vdd,2)+' V':
   '');
  $('gwFinishConfig').hidden=!v;
  const completion=$('gwFinishCompletion');
  const presentation=ELMOS_GUIDED_PLAN.finishPresentation(s);
  completion.className='gw-alert '+(presentation.verified?'success':'warn');
  completion.textContent=presentation.status;
  $('gwPostBoot').hidden=!presentation.showRestart;
  setText('gwFinishWarning',presentation.warning);
 }

 function quickConnectVisible(s){return !s.demo&&!s.usbConnected&&!s.chip;}
 function quickConnectAdapter(board){return board==='ssp3'?'ssp3':'bridge';}
 function renderQuickConnect(s=state()){
  const box=$('gwQuickConnect');if(!box)return;
  box.hidden=!quickConnectVisible(s);
  const busy=connectionBusy||taskOpening||!!s.connectionBusy;
  const transport=s.preferredTransport==='ble'?'ble':'usb';
  $('gwQuickTransport').value=transport;
  const bluetooth=transport==='ble',supported=!bluetooth||!!window.ELMOS_BLE?.available();
  $('gwQuickBoardWrap').style.display=bluetooth?'none':'';
  $('gwQuickHint').textContent=bluetooth?(supported?'ESP32-C3 kabellos verbinden.':'Bluetooth benötigt Chrome oder Edge mit Web Bluetooth.'):'Schnittstelle wählen, USB-Port öffnen. Der Programmer wird automatisch erkannt und bestätigt.';
  $('gwQuickConnectButton').textContent=bluetooth?'Bluetooth-Gerät suchen & verbinden':'USB-Port auswählen & verbinden';
  for(const id of ['gwQuickTransport','gwQuickBoard','gwQuickInterface'])$(id).disabled=busy;
  $('gwQuickConnectButton').disabled=busy||!supported;
 }
 async function quickConnect(){
  const s=state();if(!mode||!quickConnectVisible(s)||connectionBusy||taskOpening||s.connectionBusy)return;
  const transport=$('gwQuickTransport').value,board=transport==='ble'?'auto':$('gwQuickBoard').value,iface=$('gwQuickInterface').value;
  if(!['auto','ssp3','esp32','promicro'].includes(board)||!['plc','i2c'].includes(iface))return;
  openConnectionPanel();
  $('gwConnectionTransport').value=transport;
  $('gwConnectionAdapter').value=board==='auto'?'auto':quickConnectAdapter(board);
  $('gwConnectionInterface').value=iface;
  updateConnectionChoices();
  // The serial picker must run within the original click's user activation.
  const connected=await connectGuidedSensor(true);
  if(connected&&state().chip){closeConnectionPanel();msg('Sensor verbunden. Wähle die gewünschte Aufgabe.','success');}
 }
 function updateConnectionChoices(){
  const bluetooth=$('gwConnectionTransport').value==='ble';
  if(bluetooth)$('gwConnectionAdapter').value='auto';
  $('gwConnectionAdapter').disabled=bluetooth;
  $('gwConnectionAdapterWrap').hidden=bluetooth;
  $('gwTransportUsb').setAttribute('aria-pressed',String(!bluetooth));
  $('gwTransportBle').setAttribute('aria-pressed',String(bluetooth));
  const adapter=$('gwConnectionAdapter').value,iface=$('gwConnectionInterface');
  const spi=iface.querySelector('option[value="spi"]');
  spi.disabled=bluetooth||adapter==='bridge'||!$('expertMode').checked;
  if(spi.disabled&&iface.value==='spi')iface.value='plc';
  const showPower=adapter==='bridge'&&$('expertMode').checked;
  $('gwConnectionPowerWrap').hidden=!showPower;
  $('gwConnectionPowerHint').hidden=!showPower;
  // Match the persistent classic setting when opening the guided connection
  // panel. Changes made here are written back through its existing listener.
  $('gwConnectionPowerCycle').checked=$('plcPowerCycle').checked;
 }
 function openConnectionPanel(){
  if(!mode)return;
  const s=state();
  connectionOpen=true;
  $('gwConnectionDiagnostics').open=false;
  $('gwConnectionDiagnostics').dataset.fault=String(!!s.usbConnected&&!s.chip);
  $('gwConnectionTransport').value=s.preferredTransport==='ble'?'ble':'usb';
  $('gwBleFeedback').hidden=true;$('gwBleFeedback').textContent='';
  $('gwBlePinFeedback').hidden=true;$('gwBlePinFeedback').textContent='';
  $('gwBleSearchOptions').open=false;
  $('gwConnectionAdapter').value=s.adapterAuto!==false?'auto':s.adapter||'ssp3';
  $('gwConnectionInterface').value=s.iface||'plc';
  updateConnectionChoices();
  $('gwConnectionMagicConfirm').checked=false;
  msg('');
  render();
 }
 function closeConnectionPanel(){
  // Leaving the panel only changes navigation. It never interrupts a sensor operation.
  // Hardware actions stay guarded by the existing chip/USB state machine.
  connectionOpen=false;
  render();
  // Reconnect/close is navigation only. The operator selects the recovery tile explicitly.
 }
 function renderConnectionStatus(){
  if(!connectionOpen)return;
  updateConnectionChoices();
  $('gwConnectionPowerCycle').disabled=true;
  const s=state(),working=connectionBusy||s.connectionBusy;
  $('gwConnectionToggle').textContent='← Zurück zum Assistenten';
  const preparing=connectionBusy||s.connectionPreparing;
  const connected=!!s.chip,usb=!!s.usbConnected;
  const programmerReady=usb&&s.usbReady&&s.programmerConfirmed&&s.programmerInfo?.status==='confirmed';
  const bleActive=s.transport==='ble',bleSelected=$('gwConnectionTransport').value==='ble';
  const bleSupported=!!window.ELMOS_BLE?.available();
  $('gwTransportActive').textContent=preparing?(s.connectionPhase||'Verbindung wird vorbereitet'):connected?(bleActive?'Bluetooth verbunden':'USB verbunden'):usb?(!programmerReady?(bleActive?'Bluetooth offen · Programmer nicht bestätigt':'USB offen · Programmer nicht bestätigt'):(bleActive?'Bluetooth · kein Sensor':'USB · kein Sensor')):'Nicht verbunden';
  $('gwTransportDot').dataset.state=preparing?'pending':connected?'connected':usb?'pending':'offline';
  $('gwTransportUsb').disabled=$('gwTransportBle').disabled=!!working;
  $('gwTransportHint').textContent=bleSelected&&!bleSupported?'Bluetooth benötigt einen kompatiblen Browser (Chrome oder Edge).':usb&&bleActive!==bleSelected?'Wechsel wird erst beim Verbinden ausgeführt.':bleSelected?'ESP32-C3 kabellos verbinden.':'Programmer über USB verbinden.';
  $('gwConnectionTransport').disabled=!!working;
  $('gwConnectionBlePin').disabled=!!working||!usb||bleActive||s.bridgeBoard!=='ESP32-C3 SuperMini'||!/^v?0\.(32|33|34|35|36|37|38|39|40)\b/.test(s.programmerInfo?.firmware||'');
  $('gwConnectionBlePin').hidden=$('gwBleSecurity').value==='off'&&/^v?0\.(35|36|37|38|39|40)\b/.test(s.programmerInfo?.firmware||'');
  const configReady=usb&&s.usbReady&&s.programmerConfirmed&&s.bridgeBoard==='ESP32-C3 SuperMini'&&(/^v?0\.(36|37|38|39|40)\b/.test(s.programmerInfo?.firmware||'')||!bleActive&&/^v?0\.35\b/.test(s.programmerInfo?.firmware||''));
  const sessionKey=configReady?s.connectionSession:null;
  if(bleConfigSession!==sessionKey){bleConfigSession=sessionKey;bleConfigLoaded=false;bleLoadAttempt=null;$('gwBleId').value='—';$('gwBleAlias').value='ESP32_Elmos';$('gwBleSecurity').value='off';$('gwBleNewPin').value='';$('gwBleConfigStatus').textContent='';$('gwBlePinFeedback').hidden=true;$('gwBleName').textContent='Bluetooth-Name: —';}
  if(configReady&&!working&&!bleConfigBusy&&!bleConfigLoaded&&bleLoadAttempt!==sessionKey){bleLoadAttempt=sessionKey;queueMicrotask(()=>{if(state().connectionSession===sessionKey&&state().usbConnected&&connectionOpen)loadBleConfig?.();});}
  $('gwBleLoadConfig').disabled=!!working||!configReady||bleConfigBusy;
  $('gwBleSaveConfig').disabled=!!working||!configReady||!bleConfigLoaded||bleConfigBusy;
  $('gwBleAlias').disabled=$('gwBleSecurity').disabled=!configReady||!bleConfigLoaded||bleConfigBusy||!!working;
  $('gwBleNewPin').disabled=!configReady||!bleConfigLoaded||bleConfigBusy||!!working||$('gwBleSecurity').value==='off';
  $('gwBleConfigAvailability').textContent=configReady?'':usb?'Für diese Verbindung zuerst die ESP32-Firmware V0.36 installieren.':'ESP32 über USB oder Bluetooth verbinden.';
  $('gwBleSearchOptions').hidden=!bleSelected;
  $('gwConnectionBleScan').disabled=!!working||!bleSupported;
  $('gwConnectionChoose').hidden=bleSelected||!usb||bleActive;
  $('gwConnectionChoose').textContent='Anderen USB-Port wählen';
  const ssp3=usb&&s.adapter==='ssp3'&&s.iface==='plc';
  const diagnostic=$('gwConnectionDiagnostics'),fault=usb&&!connected;
   diagnostic.dataset.fault=String(fault);
  $('gwConnectionDiagnosticState').textContent=fault?(programmerReady?'Sensor nicht erkannt':'Programmer antwortet nicht oder ist nicht bestätigt'):connected?(bleActive?'Sensor verbunden · Bluetooth':'Sensor verbunden'):'Bei Bedarf öffnen';
  $('gwDiagRecommendation').textContent=working?'Verbindungsoperation läuft. Weitere Tests erst nach Abschluss starten.':connected?'Sensor verbunden. Bei sporadischen Fehlern zuerst das Kommunikationsprotokoll sichern; bei ESP32-PLC-Problemen den Kommunikationslogger verwenden.':fault?(!programmerReady?'Schnittstelle offen, aber keine bestätigte Programmer-Verbindung. Zuerst Verbindung neu öffnen; noch kein Sensorfehler nachgewiesen.':ssp3?'Programmer verbunden, Sensor fehlt. Zuerst erneut erkennen, danach Registerdiagnose oder SSP3-Lesetest.':bleActive?'Bluetooth verbunden, Sensor fehlt. Zuerst erneut erkennen; separate USB-Tests nur nach Trennung von Bluetooth.':'Programmer verbunden, Sensor fehlt. Zuerst erneut erkennen, danach Registerdiagnose; bei ESP32-PLC den Kommunikationslogger nutzen.'):'Noch keine Verbindung. Zuerst Programmer verbinden; bei SSP3-USB-Portproblemen den separaten USB-Test verwenden.';
  if(!ssp3){
   $('gwConnectionAdvanced').open=false;
   $('gwConnectionMagicConfirm').checked=false;
  }
  const esp=usb&&s.adapter==='bridge'&&s.iface==='plc'&&s.programmerInfo?.name==='ESP32-C3 SuperMini';
  $('gwConnectionPlcStability').disabled=!esp;
  const stabilityReason=esp?window.ELMOS_PLC_STABILITY?.eligibility?.():'';
  $('gwConnectionPlcStability').disabled=bleActive||!esp||!!working||!!stabilityReason;
  $('gwConnectionPlcStability').title=stabilityReason||(!esp?'ESP32-C3 im 1-Wire-Modus verbinden.':'');
  $('gwDiagStabilityHint').textContent=bleActive?'Nur über USB verfügbar.':working?'Laufende Operation zuerst abschliessen.':stabilityReason||(!esp?'ESP32-C3 im 1-Wire-Modus über USB verbinden.':'Für diese Verbindung verfügbar.');
  $('gwConnectionSsp3Help').disabled=working||!ssp3;
  $('gwConnectionLab').disabled=working||bleActive;
  $('gwConnectionDebug').disabled=false;
  const current=s.iface==='plc'?'1-Wire':s.iface==='i2c'?'I²C':s.iface==='spi'?'SPI':'unbekannt';
  const info=s.programmerInfo||{};
  $('gwDetectedProgrammer').textContent=info.status==='demo'?'Demo / Simulation':!usb?'Nicht verbunden':info.status==='confirmed'?(info.name||'Unbekannt'):(bleActive?'Bluetooth':'USB')+' verbunden · nicht bestätigt';
  $('gwDetectedFirmware').textContent=info.status==='confirmed'?(info.firmware||'Version nicht erkannt'):'—';
  const original=usb&&s.adapter==='ssp3'&&info.status==='confirmed';
  $('gwConnectionFirmwareOpen').disabled=!!working||original||bleActive||info.status==='demo';
  $('gwConnectionFirmwareHint').textContent=bleActive?'Firmware-Update nur über USB möglich. Bluetooth zuerst trennen.':original?'Für ein DIY-Firmwareupdate zuerst den Original-SSP3 trennen.':'Der passende Programmer wird im Installer vorausgewählt. Abgleichdaten vor der Installation sichern.';
  const status=$('gwConnectionStatus');
  // The header already shows normal connection state. Reserve the alert for actual faults.
  const showFault=usb&&!connected&&!working;
  status.hidden=!showFault&&!preparing;
  status.className=preparing?'gw-alert':'gw-alert error';
  status.textContent=preparing?(s.connectionPhase||'Verbindung wird vorbereitet. Bitte warten, bis der Sensor bereit ist.'):showFault?((s.diagnosticUid?'Sensor erkannt, UID '+s.diagnosticUid+' · noch nicht messbereit. ':(bleActive?'Bluetooth':'USB')+'-Adapter verbunden, Sensor nicht erkannt. ')+
   (info.status!=='confirmed'?'Programmer noch nicht bestätigt. ':'')+'Aktives Protokoll: '+current+'.'+(s.connectionMessage?' '+s.connectionMessage:'')):'';
  $('gwConnectionApply').textContent=preparing?'Verbindung wird vorbereitet …':bleSelected?(usb&&bleActive?'Bluetooth neu verbinden':'Bluetooth-Gerät suchen'):(usb&&!bleActive?'USB neu verbinden':'USB verbinden');
  for(const id of ['gwConnectionApply','gwConnectionChoose','gwConnectionReinit','gwConnectionDiagnose','gwConnectionStartup','gwConnectionMagic'])
   $(id).disabled=working;
  if(bleSelected&&!bleSupported){$('gwConnectionApply').disabled=true;$('gwConnectionChoose').disabled=true;$('gwConnectionChoose').title='Web Bluetooth benötigt Chrome oder Edge.';}else $('gwConnectionChoose').title='';
  $('gwConnectionReinit').disabled=working||!usb;
  $('gwConnectionDiagnose').disabled=working||!usb;
  $('gwConnectionStartup').disabled=working||!usb||connected||s.iface!=='plc'||s.adapter!=='ssp3';
  // Export only reads the locally buffered log, even during a blocked USB operation.
  $('gwConnectionLog').disabled=false;
  $('gwConnectionLog').textContent=(bleActive?'Bluetooth':'USB')+'-Protokoll herunterladen';
  $('gwConnectionMagic').disabled=working||!usb||connected||s.iface!=='plc'||s.adapter!=='ssp3'||!$('gwConnectionMagicConfirm').checked;
 }
 async function reinitializeExistingGuidedSensor(){
  if(connectionBusy)return;
  const api=window.ELMOS_GUIDED_API;
  if(!api?.reinitializeGuidedConnection)return msg('Verbindungssteuerung nicht verfügbar. Bitte App neu laden.','error');
  connectionBusy=true;renderConnectionStatus();msg('Sensorverbindung am bestehenden Programmer prüfen …','warn');
  try{
   const result=await api.reinitializeGuidedConnection();
   msg(result.reused?'Bestehende Sensorverbindung übernommen.':'Sensorverbindung wiederhergestellt.','success');
   return true;
  }catch(e){msg('Sensorprüfung: '+String(e.message||e),'error');return false;}
  finally{connectionBusy=false;renderConnectionStatus();renderQuickConnect();updateUI();}
 }
 async function connectGuidedSensor(selectPort,scanAll=false){
  if(connectionBusy)return;
  const api=window.ELMOS_GUIDED_API,s=state();
  if(!api?.connectGuided) return msg('Verbindungssteuerung nicht verfügbar. Bitte die App neu laden.','error');
  const sameConnection=s.usbConnected&&!selectPort&&!scanAll&&$('gwConnectionTransport').value===s.transport&&$('gwConnectionInterface').value===s.iface&&($('gwConnectionAdapter').value==='auto'||$('gwConnectionAdapter').value===s.adapter);
  if(sameConnection)return reinitializeExistingGuidedSensor();
  if((s.chip||s.activeArchive)&&!window.confirm('Der bisherige Sensorabgleich wird abgeschlossen oder als unvollständig archiviert. Alte Messpunkte und Schreibfreigaben werden verworfen. Sensor neu verbinden?'))return;
  connectionBusy=true;renderConnectionStatus();
  msg('');
  try{
   const result=await api.connectGuided({
    adapter:$('gwConnectionAdapter').value,iface:$('gwConnectionInterface').value,
    choosePort:!!selectPort||($('gwConnectionTransport').value==='usb'&&(!s.usbConnected||s.transport==='ble')),transport:$('gwConnectionTransport').value==='ble'?'ble':null,scanAll
   });
   $('gwConnectionDiagnosticResult').hidden=true;
   msg('');
   return true;
  }catch(error){$('gwConnectionDiagnostics').open=true;const feedback=$('gwBleFeedback');feedback.hidden=false;feedback.textContent='Verbindung fehlgeschlagen: '+String(error.message||error)+($('gwConnectionTransport').value==='ble'?' · Bei früherer PIN-Kopplung: Gerät im Betriebssystem vergessen, ESP32 neu starten und erneut suchen.':'');msg(feedback.textContent,'error');return false}
  finally{connectionBusy=false;renderConnectionStatus();renderQuickConnect()}
 }
 async function guidedConnectionDiagnostic(action){
  if(connectionBusy&&action!=='export')return;
   const api=window.ELMOS_GUIDED_API;
  if(!api?.guidedDiagnostic)return msg('Diagnosefunktion nicht verfügbar. Bitte die App neu laden.','error');
  if(action==='export'){
   try{
    await api.guidedDiagnostic('export');
    msg('');
   }catch(error){msg('USB-Protokoll-Export fehlgeschlagen: '+String(error.message||error),'error')}
   return;
  }
  connectionBusy=true;renderConnectionStatus();
  msg('');
  const report=$('gwConnectionDiagnosticResult');
  if(action!=='export'){report.hidden=false;report.textContent='Lesende Diagnose läuft …'}
  try{
   const result=await api.guidedDiagnostic(action,{magicConfirmed:action==='magic'&&$('gwConnectionMagicConfirm').checked});
   if(action==='export')msg('');
   else{
    if(action==='magic')$('gwConnectionMagicConfirm').checked=false;
    report.hidden=false;report.textContent=String(result||'Diagnose beendet. Kein gültiger Sensor erkannt.');
    msg('');
   }
  }catch(error){
   report.hidden=false;report.textContent=String(error.message||error);
   msg('Diagnose fehlgeschlagen: '+String(error.message||error),'error');
  }finally{connectionBusy=false;renderConnectionStatus()}
 }
 function syncFitModelVisibility(){
  const field=$('calFitMode'),host=$('gwFitFields');
  if(!field||!host)return;
  const label=field.closest('label');
  if(!label)return;
  const enabled=Number($('calTOrder').value)>0;
  label.hidden=!enabled;
  $('calTkeFields').hidden=!enabled||field.value!=='fixed-tke';
  host.classList.toggle('gw-fit-without-temperature',!enabled);
 }
 // Keep original messages and controls: move only their presentation, never their write gates.
 function syncNvmPresentation(s){
  const page=$('gwPage9'),ready=!$('nvmProgram').disabled,busy=!!s.nvmBusy||!!s.connectionBusy;
  const combined=task==='calibration';
  page.classList.toggle('gw-nvm-combined',combined);
  const combinedButton=$('gwNvmCombined');
  combinedButton.hidden=!combined||!!s.nvmDone;
  combinedButton.disabled=busy||!!s.nvmDone||!s.chip||!!s.blankRamOnlyReason||$('nvmPrepare').disabled;
  combinedButton.textContent=s.blankRamOnlyReason?'NVM gesperrt – nur RAM-Funktionstest':'Kalibrierung prüfen und dauerhaft ins NVM schreiben';
  page.classList.toggle('gw-nvm-ready',ready);
  page.classList.toggle('gw-nvm-busy',busy);
   $('gwNvmIdentification').hidden=$('nvmUserIdField').hidden;
   $('nvmUserId').disabled=busy||!!s.nvmDone;
   $('nvmUserIdSwitch').disabled=$('nvmUserId').disabled||$('nvmUserId').getAttribute('aria-invalid')==='true';
  const summary=$('gwNvmSummary');
  const text=busy?'Sensorvorgang läuft …':s.blankRamOnlyReason|| (s.nvmDone?'NVM erfolgreich verifiziert':ready?'Änderungen geprüft · bereit zum Speichern':s.nvmPlanPrepared?'Schreibfreigabe prüfen':combined?'Änderungen werden beim Speichern automatisch geprüft.':'Änderungen prüfen, danach dauerhaft speichern.');
  if(summary.textContent!==text)summary.textContent=text;
  summary.classList.toggle('is-ready',!busy&&(ready||s.nvmDone));
  page.classList.toggle('gw-nvm-done',!!s.nvmDone&&!busy);
  const alerts=$('gwNvmAlerts'),details=$('gwNvmMessages'),recovery=$('gwNvmRecovery'),recheck=$('gwNvmRecheck');
  const moveTo=(id,target)=>{const el=$(id);if(el.parentNode!==target)target.appendChild(el)};
  const prereq=$('nvmWritePrereq');
  const initial=!s.nvmPlanPrepared&&!busy&&(/^(Oben auf «Änderungen prüfen» klicken|Zuerst Original-NVM vollständig lesen und prüfen)/.test(prereq.textContent));
  moveTo('nvmWritePrereq',(ready&&!prereq.classList.contains('warn'))||initial?details:alerts);
  const message=$('nvmMsg');
  moveTo('nvmMsg',message.classList.contains('error')||busy||(!ready&&message.classList.contains('warn'))?alerts:details);
  moveTo('nvmOutputAdvisory',alerts);
  const recheckMsg=$('nvmRecheckMsg');
  const urgent=recheckMsg.classList.contains('error')||(!ready&&s.nvmPlanPrepared&&!busy)||!$('nvmPendingCheck')?.hidden||($('nvmRecoveryAction')&&!$('nvmRecoveryAction').hidden);
  moveTo('nvmRecheckActions',urgent?recovery:recheck);
  moveTo('nvmRecheckMsg',urgent?recovery:recheck);
  alerts.hidden=!Array.from(alerts.children).some(el=>!el.hidden);
 }
 function renderHomeRecovery(s){
  const tile=root?.querySelector('[data-gw-task="calibration"]');
  if(!tile)return;
  const info=s.chip&&!s.points.length?window.ELMOS_GUIDED_API?.recoveryCheckpointInfo?.():null;
  const title=info?'Abgleich wieder aufnehmen':'Sensor abgleichen';
  const detail=info?((info.count?info.count+(info.total?' / '+info.total:'')+' Messpunkte gesichert':'AFE-Zwischenstand gesichert')+' · '+(steps[info.stage]?.[0]||'Messpunkte')+' · Sensor '+info.uid+' · prüfen und fortsetzen.'):'Geführte Kalibrierung von AFE bis NVM.';
  if(tile.querySelector('strong').textContent!==title)tile.querySelector('strong').textContent=title;
  if(tile.querySelector('small').textContent!==detail)tile.querySelector('small').textContent=detail;
  const icon=tile.querySelector('.gw-choice-icon');
  if(info&&!tile.classList.contains('gw-recovery-available')){
   icon.textContent='↻';
  }else if(!info&&tile.classList.contains('gw-recovery-available')){
   delete icon.dataset.drawn;
   icon.textContent='◉';
  }
  tile.classList.toggle('gw-recovery-available',!!info);
  if(stage===0&&!connectionOpen)tile.disabled=taskOpening;
 }
 let recoveryProgressKey=null;
 function persistGuidedProgress(s){
  if(autoPresentation)return;
  if(plan?.fitMode==='fixed-tke'){try{if(readTkeControls('cal').tkePercentPerK!==plan.tkePercentPerK)return;}catch(_){return;}}
  if($('guidedRecoveryOffer')?.open||task!=='calibration'||stage<5||stage>9||!plan||!s.chip||!s.points.length||s.nvmDone||s.connectionBusy)return;
  const target=Math.max(stage,s.calVerified?7:s.calStaged?6:5);
  const key=JSON.stringify([s.uid,target,s.calStaged,s.calVerified,s.calibrationOutputConfirmed,plan.outputLimit,plan.tkePercentPerK,plan.tkeUnit,s.points.map(p=>p.at),stage>=7?window.ELMOS_GUIDED_API?.recoverySettings?.():null,!!$('gwUseAlarms')?.checked]);
  if(key===recoveryProgressKey)return;
  try{if(window.ELMOS_GUIDED_API?.saveGuidedProgress?.({...recoveryState(),stage:target}))recoveryProgressKey=key;}
  catch(error){recoveryProgressKey=key;msg('Zwischenstand konnte nicht gespeichert werden: '+error.message,'error');}
 }
 function updateUI(){
  if(!mode)return;
  if(window.ELMOS_TEMPERATURE_ONLY?.active?.()){window.ELMOS_TEMPERATURE_ONLY.sync();return;}
  const s=state();
  persistGuidedProgress(s);
  renderHomeRecovery(s);
  renderQuickConnect(s);
  if(startPreparation&&stage===0&&!connectionOpen&&!nextSensorPending){syncPreparation();return;}
  if(stage===5)syncFitModelVisibility();
  root.classList.toggle('gw-fixed-fit',stage===5&&fixedFitModel());
  root.classList.toggle('gw-fixed-fit-busy',fixedFitBusy);
  $('gwPrevious').disabled=stage===0||fixedFitBusy;
  $('gwConnectionToggle').disabled=fixedFitBusy||!!s.connectionPreparing||connectionBusy;
  $('gwWorkspaceHome').disabled=!!s.connectionPreparing||connectionBusy;
  if(fixedFitBusy)for(const side of root.querySelectorAll('[data-gw-side]'))side.disabled=true;
  else for(const side of root.querySelectorAll('[data-gw-side]'))side.disabled=!!nextSensorPending||connectionOpen;
  $('gwOutputSkipAlarm').hidden=true;
  if(stage===7)updateOutputPresentation(s);
  if(stage===9)syncNvmPresentation(s);
  if(stage===6){syncVerificationMessages();renderVerificationPlot();const known=plan?.fitMode==='fixed-tke';$('gwTkeReview').hidden=!known;if(known){$('gwTkeReviewText').textContent='Vorgegebener TK E: '+ELMOS_CAL.tkeFromPercent(plan.tkePercentPerK,plan.tkeUnit)+' '+plan.tkeUnit+' · Produktvorgabe, keine separate TK-E-Nachprüfung nötig.';$('gwTkeEdit').disabled=!!(s.connectionBusy||s.nvmBusy||s.nvmDone||fixedFitBusy);}}
  if(connectionOpen){renderConnectionStatus();return}
  if(nextSensorPending){void refreshSwapPort();return}
  $('gwChipStatus').textContent=statusText();
  $('gwChipStatus').classList.toggle('is-offline',!s.chip||!!s.connectionPreparing);
  const completed=s.points?.length||0;
  if(stage===4&&plan)renderCapture();
  if(stage===5||stage===6||stage===7||stage===9){
   // Reflect the same guarded source-of-truth as the classic buttons.
   const text=stage===5?s.calStaged?'Koeffizienten im RAM bestätigt':'Noch keine bestätigte RAM-Übernahme':stage===6?s.calVerified?'DSP-Prüfung abgeschlossen':'DSP-Prüfung ausstehend':stage===7?(outputNavigationReady(s)?'Ausgangskonfiguration geprüft und vorgemerkt':s.outputScalingRequired?'Ausgangsskalierung für den aktuellen DSP-Bereich bestätigen':'Ausgang berechnen, prüfen und vormerken'):s.nvmDone?'NVM-Schreiben bestätigt':'NVM-Schreiben noch nicht bestätigt';
   setText('gwFooterHint',text);
  }
  const autoAfe=window.ELMOS_GUIDED_AUTO_AFE;
  if(stage===3)autoAfe?.sync?.();
  if(autoAfe?.isBusy?.()){$('gwPrevious').disabled=true;$('gwConnectionToggle').disabled=true;for(const side of root.querySelectorAll('[data-gw-side]'))side.disabled=true;}
  const ready=stage===3?(autoAfe?.ready?.()??true):stage===4?!!plan&&!s.capturePending&&s.calibrationReady!==false&&plan.points.every(p=>pointRecord(p)):stage===5?!!s.calStaged:stage===6?!!s.calVerified:stage===7&&(task==='calibration'||task==='output')?outputNavigationReady(s):stage===9?!!s.nvmDone:true;
  $('gwNext').disabled=taskOpening||fixedFitBusy||!!autoAfe?.isBusy?.()||!s.chip||(stage===10?nextSensorBusy||!s.nvmDone:!ready);
  if(stage===3)updateAfeTelemetry();
  if(stage===10)updateFinishTelemetry();
  if(stage===3||stage===10)apiRedraw();
 }
 function apiRedraw(){
  window.ELMOS_GUIDED_API?.redraw?.();
 }
 function render(){
  if(!mode)return;
  if(window.ELMOS_TEMPERATURE_ONLY?.active?.()){window.ELMOS_TEMPERATURE_ONLY.sync();return;}
  const swapping=!!nextSensorPending;
  // The guided task chooser is the only home screen. Classic panels use
  // their permanent sidebar instead of showing a second home button.
  document.documentElement.classList.toggle('guided-task-open',stage!==0||connectionOpen||swapping);
  const loggerPage=stage===11&&!swapping;
  $('gwConnectionPage').hidden=!connectionOpen;
  $('gwSwapPage').hidden=!swapping||connectionOpen;
  $('gwConnectionToggle').setAttribute('aria-expanded',String(connectionOpen));
  $('gwConnectionToggle').textContent=connectionOpen?'← Zurück zum Assistenten':'Verbindung & Diagnose';
  $('gwWorkspaceHome').hidden=stage===0&&!connectionOpen&&!swapping;
  $('gwPresetLaunch').hidden=connectionOpen||swapping||stage!==1;
  $('gwSaveCompletedPreset').hidden=connectionOpen||swapping||stage!==10||task!=='calibration'||!hasVerifiedCompletion();
  if($('gwPresetLaunch').hidden&&$('gwPresetDialog').open)$('gwPresetDialog').close();
  root.querySelector('.gw-footer').hidden=swapping||connectionOpen;
  root.classList.toggle('gw-logger-mode',loggerPage&&!connectionOpen);
  $('gwStartPreparation').hidden=true;
  const homePage=stage===0&&!connectionOpen&&!swapping;
  root.classList.toggle('gw-home-mode',homePage);
  root.classList.toggle('gw-connection-mode',connectionOpen);
  $('gwLogPage').hidden=connectionOpen||!loggerPage;
  for(let i=0;i<steps.length;i++){
   $('gwPage'+i).hidden=connectionOpen||swapping||i!==stage;
   const side=document.querySelector('[data-gw-side="'+i+'"]');
   side.disabled=swapping||connectionOpen;
   side.classList.toggle('is-active',i===stage);
   side.classList.toggle('is-done',visited.has(i)&&i!==stage);
   side.setAttribute('aria-current',i===stage?'step':'false');
  }
  $('gwKicker').textContent=connectionOpen?'Verbindung / Diagnose':loggerPage?'Sensor-Testprotokoll':homePage?'Aufgabenauswahl':'Schritt '+(stage+1)+' von '+steps.length;
  $('gwTitle').textContent=connectionOpen?'Sensor verbinden und Protokoll prüfen':swapping?'Nächsten Sensor anschliessen':loggerPage?'Test / Logging':steps[stage][1];
  $('gwDesc').textContent=connectionOpen?'USB-Adapter, Chip-Schnittstelle und Diagnose direkt im geführten Modus bedienen.':swapping?'Wechsle den Sensor, um den Serienabgleich fortzusetzen.':loggerPage?
   'Sensorwerte in frei wählbaren Intervallen aufzeichnen, mitteln und mit Notizen archivieren.':
   steps[stage][2];
  $('gwProgress').style.width=(loggerPage?100:(stage+1)/steps.length*100).toFixed(1)+'%';
  $('gwPrevious').hidden=stage===0;
  $('gwPrevious').disabled=stage===0;
  $('gwTasks').hidden=stage!==10;
  $('gwOutputSkipAlarm').hidden=true;
  $('gwNext').hidden=loggerPage||stage===0||(stage===10&&state().demo); // A card click now enters the chosen task immediately.
  $('gwNext').textContent=stage===8?'Weiter zum NVM':stage===9?'Abschluss prüfen':stage===10?'Nächsten Sensor abgleichen':'Weiter';
  if(connectionOpen){renderConnectionStatus();return;}
  if(swapping){
   $('gwChipStatus').textContent='Sensorwechsel';
   $('gwChipStatus').classList.add('is-offline');
   syncSeriesOptions();
   msg('');
   void refreshSwapPort();
   return;
  }
  setText('gwFooterHint',homePage?'E703.11 · Kalibrierassistent · Laborversion · keine Hardwarefreigabe für NVM':'E703.11 · Kalibrierassistent');
  if(stage===1)renderPlan();
  if(stage===2){renderPlan();window.ELMOS_PTC_DEV_UI?.refresh?.();}
  if(stage===3){$('gwAfeChartHost').appendChild($('chart'));startAfeWindow();window.ELMOS_PTC_DEV_UI?.refresh?.();window.ELMOS_GUIDED_API?.redraw?.();}
  if(stage===10){$('gwFinishChartHost').appendChild($('chart'))}
  if(stage===4)renderCapture();
  if(stage===7){window.ELMOS_GUIDED_API?.refreshOutputReadback?.();renderOutputOptions();}
  syncTemperaturePresentation();
  if(stage===8){
   const imported=window.ELMOS_GUIDED_API?.alarmProfile?.();
   $('gwUseAlarms').checked=task==='alarms'||imported?.mode==='edit'||!!window.ELMOS_GUIDED_API?.alarmPending?.();
   $('gwAlarmConfigArea').hidden=!$('gwUseAlarms').checked;
  }
  if(!(stage===0&&startPreparation&&startRecoveryMode))msg('');
  updateUI();syncPreparation();
 }
 // Keep the guided DOM, active plan and USB session intact while a read-only
 // tool is open. Move the existing calculator, never clone its inputs/listeners.
 let calculatorOrigin=null,calculatorTitle=null,calculatorScroll=0;
 function openNvmCalculator(){
  if(!mode||nextSensorPending)return false;
  if(window.ELMOS_TEST_LOGGER?.isBusy()){msg('Bitte zuerst die laufende Testaufzeichnung beenden.','warn');return false;}
  const workspace=$('guidedNvmWorkspace'),node=$('nvmReconstruction'),host=$('guidedNvmHost');
  if(!workspace||!node||!host)return false;
  if(calculatorOrigin)return true;
  const marker=document.createComment('guided-calculator-origin');
  node.parentNode.replaceChild(marker,node);
  calculatorOrigin=marker;calculatorTitle=document.title;calculatorScroll=window.scrollY;
  host.appendChild(node);
  $('guidedNvmBack').hidden=stage===0&&!connectionOpen;
  $('guidedNvmBack').textContent='← Zurück zum Assistenten';
  workspace.hidden=false;document.documentElement.classList.add('guided-nvm-active');
  document.title='Sensorbrücken-Rechner · ELMOS E703.11';
  window.ELMOS_GUIDED_API?.refreshNvmCalculator?.();
  window.scrollTo({top:0,behavior:'auto'});
  ($('guidedNvmBack').hidden?$('guidedHomeTop'):$('guidedNvmBack')).focus({preventScroll:true});
  return true;
 }
 function closeNvmCalculator({restoreScroll=true}={}){
  if(!calculatorOrigin)return false;
  const node=$('nvmReconstruction');
  if(node&&calculatorOrigin.parentNode)calculatorOrigin.parentNode.replaceChild(node,calculatorOrigin);
  calculatorOrigin=null;
  $('guidedNvmWorkspace').hidden=true;
  document.documentElement.classList.remove('guided-nvm-active');
  document.title=calculatorTitle||'ELMOS E703.11 – Kalibrierassistent';
  calculatorTitle=null;
  if(location.hash==='#nvm-rechner')history.replaceState(history.state,'',location.pathname+location.search);
  if(restoreScroll)window.scrollTo({top:calculatorScroll,behavior:'auto'});
  if(mode&&restoreScroll){updateUI();apiRedraw();}
  return true;
 }
 function wantsCombinedNvm(){return task==='calibration'&&wantsAutomaticPostBoot();}
 function wantsAutomaticPostBoot(){
  return !!(!autoPresentation&&mode&&stage===9&&!connectionOpen&&!nextSensorPending&&!calculatorOrigin);
 }
 function onNvmProgrammed(result){
  if(!result?.verified||!wantsAutomaticPostBoot())return false;
  const s=state();
  if(!s.chip||!s.nvmDone||s.critical)return false;
  goto(10);
  if(result.archiveWarning)msg('NVM erfolgreich verifiziert. Komplette Abgleichdatei nicht bestätigt: Bitte Archiv prüfen.','warn');
  return true;
 }
 let fixedFitBusy=false;
 function fixedFitPage(){return mode&&stage===5&&task==='calibration'&&!connectionOpen&&!nextSensorPending;}
 function fixedFitModel(){return !!(plan&&ELMOS_GUIDED_PLAN.fixedFitModel(plan)&&appliedPlanForConfig());}
 function automaticFitReady(){return !!(plan&&appliedPlanForConfig());}
 function canRetryDspLimit(){
  return mode&&task==='calibration'&&(stage===5||stage===6)&&!connectionOpen&&!nextSensorPending&&!!plan&&plan.points.every(p=>pointRecord(p));
 }
 async function retryDspLimit(limit){
  if(fixedFitBusy||!canRetryDspLimit()||state().connectionBusy||!state().chip||!Number.isInteger(limit)||limit<1000||limit>=Number($('calDspLimit').value))return;
  const previous=plan,previousSignature=signature;
  const expected={...previous,outputLimit:limit,orderS:Number($('calSOrder').value),orderT:Number($('calTOrder').value),fitMode:$('calFitMode').value};
  $('calDspLimit').dataset.userEdited='1';
  fieldValue('calDspLimit',limit);
  // A DSP range change is not a new physical measurement matrix.
  // Preserve captured point order, slot assignments and the applied signature.
  plan=Object.freeze({...previous,outputLimit:limit});
  if(previousSignature===JSON.stringify(previous))signature=JSON.stringify(plan);
  goto(5);
  await runFixedFit(expected,true);
 }
 async function runFixedFit(expected=plan,explicitRetry=false){
  if(fixedFitBusy||!fixedFitPage()||(!explicitRetry&&!automaticFitReady()))return;
  const activePlan=plan;
  fixedFitBusy=true;updateUI();
  msg('Koeffizienten werden berechnet und bei erfolgreicher Prüfung ins RAM geschrieben …');
  try{
   const result=await window.ELMOS_GUIDED_API.runGuidedFixedFit(expected,()=>fixedFitPage()&&plan===activePlan&&fixedFitBusy,explicitRetry,true);
   if(!fixedFitPage()||plan!==activePlan)return;
   if(result.state==='ready'&&state().calStaged){msg('');goto(6);return}
   msg(result.reason||'Berechnung und RAM-Status prüfen.','warn');
  }catch(e){if(fixedFitPage())msg(e.message,'error')}
  finally{fixedFitBusy=false;if(mode){window.ELMOS_GUIDED_API?.refresh?.();updateUI();}}
 }
 function onProductTkeChanged(){
  if(!mode||!plan||stage<3||plan.fitMode!=='fixed-tke'||$('calFitMode').value!=='fixed-tke')return;
  try{
   const values=readTkeControls('cal'),previous=plan;
   const next=ELMOS_GUIDED_PLAN.create({...previous,...values});
   plan=Object.freeze({...previous,...values});
   if(signature===JSON.stringify(previous))signature=JSON.stringify(plan);
   writeTkeControls('gw',next.tkePercentPerK,next.tkeUnit);recoveryProgressKey=null;
  }catch(error){msg(error.message,'error');}
 }
 function recoveryState(){
  if(task!=='calibration')return null;
  let savedPlan=plan;try{if(!savedPlan||stage<=2)savedPlan=makePlan()}catch(_){}
  return {stage,plan:savedPlan?JSON.parse(JSON.stringify(savedPlan)):null,
   pointFields:plan?readPointSettings(plan).fields:[],source:$('calTempSource')?.value,
   selectedPoint,captureHighFirst,useAlarms:!!$('gwUseAlarms')?.checked};
 }
 async function offerCalibrationRecovery(){
  const api=window.ELMOS_GUIDED_API;
  if(!api?.findRecoverySnapshots)return false;
  const s=state();
  // Never replace an active set of measurements or an active protocol.
  if(s.demo||s.points.length)return false;
  if(s.activeArchive&&api.hasRecoveryCheckpoint?.())throw Error('Unterbrochenes Prüfprotokoll wird noch gespeichert. Wiederaufnahme erneut wählen; Messpunkte bleiben erhalten.');
  if(s.activeArchive)return false;
  const {found,invalid,unverified,stale=[]}=await api.findRecoverySnapshots(text=>{preparationPhase(text);msg(text,'warn')});
  // A CRC-confirmed but changed NVM is a reason to block *resume*, not a new calibration.
  const changedOriginal=!found.length&&!unverified&&stale.length>0;
  if(!found.length){if(invalid.length)throw Error('Eine Recovery-Datei dieser UID ist beschädigt. Sie wurde nicht gelöscht.');if(!changedOriginal){if(api.hasRecoveryCheckpoint?.())throw Error('Gesicherte Messpunkte vorhanden, aber das Original-NVM konnte nicht passend bestätigt werden. Entwurf bleibt erhalten.');return false;}}
  const latest=changedOriginal?stale[0]:found[0],snapshot=latest.body.snapshot,draft=snapshot.draft,p=snapshot.guided?.plan;
  const dialog=$('guidedRecoveryOffer');
  if(!dialog){if(changedOriginal)throw Error('Recovery-Dialog fehlt. Bitte Seite neu laden. Entwurf bleibt erhalten.');return false;}
  $('guidedRecoveryTitle').textContent=changedOriginal?'Alter Abgleich passt nicht zum aktuellen NVM':'Gespeicherter Abgleich gefunden';
  $('guidedRecoveryIntro').textContent=changedOriginal?'Der Sensor wurde seit der Sicherung umprogrammiert. Ein neuer Abgleich ist möglich; der alte Entwurf wird nicht übernommen.':'Für diesen Sensor gibt es einen gespeicherten Abgleich. Möchtest du den Abgleich fortsetzen?';
  $('guidedRecoveryUid').textContent=latest.body.hardwareUid;
  $('guidedRecoveryDate').textContent=new Date(latest.body.savedAt).toLocaleString('de-CH');
  $('guidedRecoveryProgress').textContent=(draft?.points?.length||0)+' / '+(p?.total??'–')+' · '+(steps[Number(snapshot.guided?.stage)]?.[0]||'Messpunkte')+(draft?.dspEvidence?.records?.length?' · DSP '+draft.dspEvidence.records.length+'/'+draft.dspEvidence.settings.count:'');
  $('guidedRecoveryResume').disabled=changedOriginal||!!unverified||!p||!Array.isArray(draft?.points);
  const status=$('guidedRecoveryStatus'),resume=$('guidedRecoveryResume'),fresh=$('guidedRecoveryNew'),cancel=$('guidedRecoveryCancel');
  const available=!resume.disabled;
  status.hidden=true;status.textContent='';status.className='gw-alert';
  resume.disabled=!available;fresh.disabled=false;cancel.disabled=false;
  let busy=false,resumeRejected=false;
  function report(text,kind=''){status.hidden=false;status.textContent=text;status.className='gw-alert'+(kind?' '+kind:'');}
  const decision=await new Promise(resolve=>{
   const cleanup=()=>{
    resume.removeEventListener('click',attempt);fresh.removeEventListener('click',startNew);cancel.removeEventListener('click',dismiss);
    dialog.removeEventListener('cancel',esc);dialog.removeEventListener('close',closed);
   };
   const finish=value=>{cleanup();if(dialog.open)dialog.close(value);resolve(value);};
   const startNew=()=>{if(!busy)finish('new')};
   const dismiss=()=>{if(!busy)finish('cancel')};
   const esc=event=>{event.preventDefault();dismiss()};
   const closed=()=>{cleanup();resolve('cancel')};
   const attempt=async()=>{
    if(busy||!available)return;
    busy=true;resume.disabled=fresh.disabled=cancel.disabled=true;
    report('Gespeicherter Abgleich wird geprüft und wiederhergestellt …');
    try{await resumeSavedRecovery();finish('restored');}
    catch(error){const detail=String(error.message||error);resumeRejected=/Aktuelles Original-NVM stimmt nicht|Sensor gewechselt|Hardware-UID/.test(detail);report('Wiederaufnahme nicht möglich: '+detail+' Die Sicherung bleibt erhalten.','error');}
    finally{busy=false;resume.disabled=!available||resumeRejected;fresh.disabled=cancel.disabled=false;}
   };
   resume.addEventListener('click',attempt);fresh.addEventListener('click',startNew);cancel.addEventListener('click',dismiss);
   dialog.addEventListener('cancel',esc);dialog.addEventListener('close',closed);
   dialog.returnValue='cancel';dialog.showModal();
   if(!available)report(changedOriginal?'Das aktuelle NVM wurde vollständig mit UID und CRC geprüft, stimmt aber nicht mit der alten Sicherung überein. Nur «Neuen Abgleich starten» ist möglich. Der alte Entwurf bleibt archiviert.':unverified?'Aktuelles NVM nicht verifiziert. Wiederaufnahme gesperrt; neuer Abgleich möglich. Sicherung bleibt erhalten.':'Diese Sicherung enthält keinen vollständigen Messplan. Die Datei bleibt erhalten.','warn');
  });
  if(decision==='new'&&(!state().chip||state().uid!==s.uid||state().connectionSession!==s.connectionSession))throw Error('Sensorverbindung während der Auswahl geändert. Entwurf bleibt erhalten.');
  return decision!=='new';
  async function resumeSavedRecovery(){
  if(!p||!draft?.reference)throw Error('Sicherung enthält keinen wiederherstellbaren Messplan.');
  if(snapshot.guided.source!==$('calTempSource').value)throw Error('Temperaturquelle zuerst auf '+snapshot.guided.source+' einstellen. Sicherung bleibt erhalten.');
  // Restore UI-only fields; existing hardware preflight is still authoritative.
  const checked=ELMOS_GUIDED_PLAN.create(p),R=window.ELMOS_CALIBRATION_RECOVERY;
  if(!R?.sameValue)throw Error('Recovery-Modul nicht aktuell. Bitte Seite neu laden.');
  // Compare slot identities and physical references, not JSON key or display order.
  const bySlot=points=>points.map(({slot,pressure,temperature,pressureIndex,temperatureIndex})=>({slot,pressure,temperature,pressureIndex,temperatureIndex})).sort((a,b)=>a.slot.localeCompare(b.slot));
  if(!R.sameValue(bySlot(checked.points),bySlot(p.points)))throw Error('Messplan benötigt eine separate Wiederherstellung.');
  for(const [id,value] of Object.entries({gwPressureCount:p.pCount,gwTemperatureCount:p.tCount,gwComplexity:'advanced',gwSOrder:p.orderS,gwTOrder:p.orderT,gwThermalFit:p.fitMode,pmin:p.pmin,pmax:p.pmax,calUnit:p.unit,calUnitOther:draft.reference.calUnitOther,calSampleCount:p.samples,calDspLimit:p.outputLimit})){
   if($(id))$(id).value=String(value??'');
  }
  if(p.fitMode==='fixed-tke')writeTkeControls('gw',p.tkePercentPerK,p.tkeUnit);
  setTemperatureInputs(p.tCount,p.temperatures);signature=null;seriesPointFields=null;plan=applyPlan();
  const savedFields=snapshot.guided?.pointFields;
  if(Array.isArray(savedFields))for(const entry of savedFields){
   if(Array.isArray(entry)&&entry.length===2&&/^(?:point(?:Lo|Hi)Name|cal(?:LoTemp|HiTemp|Extra[1-8](?:Name|Pressure|Temp)))$/.test(entry[0]))fieldValue(entry[0],entry[1]);
  }
  for(const [id,value] of Object.entries(draft.reference)){
   if(/^cal(?:LoTemp|HiTemp|Extra[1-8](?:Pressure|Temp))$/.test(id)&&$(id))fieldValue(id,value);
  }
  report('Sensor-UID, Original-NVM und Messprofil werden geprüft …');
  const restored=await api.restoreRecoveryPoints(latest.raw,report);
  if(typeof snapshot.guided.useAlarms==='boolean')$('gwUseAlarms').checked=snapshot.guided.useAlarms;
  if(restored==='plan-only'){
   const target=Math.min(3,Math.max(1,Number(snapshot.guided.stage)||3));
   visited=new Set(Array.from({length:target+1},(_,i)=>i));selectedPoint=0;captureHighFirst=false;
   if(target===3)window.ELMOS_GUIDED_AUTO_AFE?.useRestoredManual?.();
   goto(target);msg(target===3?'Gespeicherte AFE-Werte im RAM bestätigt. Messbereitschaft und Temperaturquelle prüfen, dann weiter.':'Gespeicherten Messplan geladen.','success');return true;
  }
  if(restored==='afe-restored'){
   window.ELMOS_GUIDED_AUTO_AFE?.useRestoredManual?.();
   visited=new Set([0,1,2,3,4]);selectedPoint=0;captureHighFirst=false;
   goto(4);msg('AFE und Messprofil wiederhergestellt und rückgelesen. Mit dem ersten Messpunkt fortfahren.','success');return true;
  }
  visited=new Set([0,1,2,3,4]);selectedPoint=Math.max(0,plan.points.findIndex(point=>!pointRecord(point)));
  const targetStage=R.resumeStage({stage:snapshot.guided.stage,complete:plan.points.every(point=>pointRecord(point))&&state().calibrationReady,pointCount:state().points.length});
  if(targetStage===5){
   visited.add(5);goto(5);
   if(Number(snapshot.guided.stage)>=6){
    report('Koeffizienten aus gesicherten Messpunkten neu berechnen und im RAM rücklesen …');
    await runFixedFit(plan,true);
    if(stage===6){
     const dsp=typeof api.restoreRecoveryDsp==='function'?await api.restoreRecoveryDsp(latest.raw,report):{complete:false,reason:'DSP-Prüfung in dieser Laufzeit erneut durchführen.'};
     if(dsp.complete&&state().calVerified){
      goto(7);
      const output=typeof api.restoreRecoveryOutput==='function'?await api.restoreRecoveryOutput(latest.raw,report):{confirmed:false,reason:'Ausgang erneut prüfen und vormerken.'};
      if(output.confirmed&&state().calibrationOutputConfirmed&&!state().outputScalingRequired){
       if(output.stage===9&&output.alarmSkipped){$('gwUseAlarms').checked=false;visited.add(8);goto(9);msg('DSP und Ausgang bestätigt, Alarmänderung übersprungen. NVM bereit zur erneuten Prüfung und ausdrücklichen Schreibbestätigung.','success');}
       else if(output.stage===8){goto(8);msg('Ausgang wieder vorgemerkt. Alarmvorgaben erhalten; geänderte Alarme im RAM erneut prüfen.','success');}
       else msg('DSP und gespeicherter Ausgang bestätigt.','success');
      }else msg('DSP wiederhergestellt. '+(output.reason||'Ausgang erneut prüfen und vormerken.'),'warn');
     }
     else msg((dsp.restored?dsp.restored+' gesicherte DSP-Prüfpunkte bestätigt. Fehlende Punkte messen.':dsp.reason||'DSP erneut verifizieren.')+' Ausgangs- und Alarmvorgaben bleiben erhalten.',dsp.restored?'success':'warn');
    }
   }else msg('Messpunkte und Einstellungen wiederhergestellt. DSP neu berechnen und anschliessend verifizieren.','success');
  }
  else {goto(4);msg('Messpunkte und AFE wiederhergestellt. DSP und NVM-Freigabe werden neu geprüft.','success');}
  return true;
  }
 }
 function goToRecoveryStep(kind){
  if(!mode||nextSensorPending||fixedFitBusy||state().nvmBusy||state().connectionBusy||window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.())return false;
  if(kind==='connection'){if(!connectionOpen)openConnectionPanel();return true;}
  if(connectionOpen)return false;
  const targets={afe:3,fit:5,dsp:6,output:7};
  if(!Object.prototype.hasOwnProperty.call(targets,kind)||(kind!=='output'&&task!=='calibration'))return false;
  goto(targets[kind]);msg('Gezielte Fehlerbehebung: bisher gültige Messpunkte bleiben erhalten. Nur betroffene Prüfungen wiederholen.','warn');return true;
 }
 function goto(n){
  if(autoPresentation)return;
  if(window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.())return;
  if(n===0)window.ELMOS_GUIDED_AUTO_AFE?.reset?.();
  if(stage===11&&window.ELMOS_TEST_LOGGER?.isBusy()){
   msg('Bitte zuerst die laufende Testaufzeichnung beenden.','warn');return;
  }
  stage=Math.max(0,Math.min(11,n));visited.add(stage);render();
  root.scrollIntoView({behavior:'smooth',block:'start'});
 }
 // Both navigation choices share the same output checks. Skipping means
 // preserve existing alarm/error settings, not turn them off.
 function continueFromOutput(skip){
  if(!mode||stage!==7||connectionOpen||nextSensorPending||fixedFitBusy)return false;
  const s=state();
  if(!s.chip||s.connectionBusy){msg('Zuerst einen freien, verbundenen Sensor bestätigen.','warn');return false;}
  if(task==='calibration'){
   if(!s.calVerified){msg('Zuerst die unabhängige DSP-Prüfung abschliessen.','warn');return false;}
   if(s.outputScalingRequired||!s.calibrationOutputConfirmed){
    msg('Bitte zuerst «Ausgang berechnen, prüfen und vormerken» erfolgreich abschliessen. Die Messpunkte bleiben erhalten.','warn');return false;
   }
  }
  if(task==='output'&&(!s.outputReady||s.nvmBusy)){
   msg('Bitte zuerst «Ausgang berechnen, prüfen und vormerken» erfolgreich abschliessen.','warn');return false;
  }
  if(skip){
   if(task!=='calibration'&&task!=='output')return false;
   $('gwUseAlarms').checked=false;$('gwAlarmConfigArea').hidden=true;
   window.ELMOS_GUIDED_API.skipAlarms();
   if(task==='calibration'){try{if(!window.ELMOS_GUIDED_API.saveGuidedProgress({...recoveryState(),stage:9}))throw Error('Zwischenstand nicht gespeichert.');}catch(error){msg(error.message,'error');return false;}}
   goto(9);return true;
  }
  if(task==='calibration'){try{if(!window.ELMOS_GUIDED_API.saveGuidedProgress({...recoveryState(),stage:8}))throw Error('Zwischenstand nicht gespeichert.');}catch(error){msg(error.message,'error');return false;}}
  goto(8);return true;
 }
 async function waitForTaskConnection(initial,{pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=Date.now,readState=state,cancelled=()=>startWaitCancelled}={}){
  const deadline=now()+45000;
  let current=initial;
  while(current.connectionBusy||current.connectionPreparing){
   if(cancelled())throw Error('Start abgebrochen.');
   if(current.connectionSession!==initial.connectionSession||!current.usbConnected||(current.uid&&initial.uid&&current.uid!==initial.uid))throw Error('Sensorverbindung geändert. Bitte Verbindung prüfen.');
   if(now()>=deadline)throw Error('Sensorinitialisierung noch nicht abgeschlossen.');
   await pause(100);current=readState();
  }
  if(cancelled())throw Error('Start abgebrochen.');
  if(!current.chip||!current.usbConnected||!current.uid||current.connectionSession!==initial.connectionSession||(initial.uid&&current.uid!==initial.uid))throw Error('Sensoridentität nicht bestätigt. Bitte Verbindung prüfen.');
  return current;
 }
 async function openTask(selected,prepare=false){
  if(taskOpening)return false;
  temperaturePlanning=false;
  taskOpening=true;startWaitCancelled=false;msg('');showStartRecovery(null);
  task=selected;
  try{
   let current=state();
   if(selected==='calibration'&&stage===0&&(current.chip||current.connectionPreparing||current.connectionBusy&&current.usbConnected)){
    startPreparation={label:'Sensorverbindung prüfen'};render();
    root.scrollIntoView({behavior:'instant',block:'start'});
    if(current.connectionBusy||current.connectionPreparing){
     showStartRecovery('wait');
     current=await waitForTaskConnection(current);
     showStartRecovery(null);
    }
    if(!prepare&&current.chip&&!current.activeArchive&&!current.points.length&&!current.calStaged&&!window.ELMOS_GUIDED_API?.hasRecoveryCheckpoint?.()){
     let source=null,error=null;
     try{source=await window.ELMOS_GUIDED_API?.readSensorTemperatureSelection?.();}catch(e){error=e.message;}
     if(!state().chip||state().uid!==current.uid||state().connectionSession!==current.connectionSession)throw Error('Sensorverbindung hat sich geändert. Bitte Verbindung prüfen.');
     task=selected;temperaturePlanning=true;visited=new Set([0]);goto(1);
     if(!source)msg('Temperaturquelle noch nicht bestätigt. '+(error||'Bitte Sensorkonfiguration prüfen.'),'warn');
     return true;
    }
    preparationPhase(window.ELMOS_GUIDED_API?.hasRecoveryCheckpoint?.()?'Gesicherte Messpunkte prüfen – Wiederaufnahme':'Archivordner und Recovery prüfen');
   }
   render();
   await next(null,null,prepare);
   if(selected==='calibration'&&stage===0&&startRecoveryMode==='error')return false;
   return true;
  }catch(error){
   msg('Abgleich konnte nicht geöffnet werden: '+String(error?.message||error)+'. Gesicherte Messpunkte bleiben erhalten.','error');showStartRecovery('error');return false;
  }finally{
   taskOpening=false;
   if(startPreparation&&stage===0&&!connectionOpen&&startRecoveryMode==='error'){
    startPreparation={label:'Abgleichvorbereitung nicht abgeschlossen'};syncPreparation();
   }else{
    const hadPreparation=!!startPreparation;startPreparation=null;
    if(hadPreparation&&stage===0&&!connectionOpen)render();
    else $('gwStartPreparation').hidden=true;
   }
   updateUI();
  }
 }
 async function next(seriesSettings=null,seriesRetryArchiveId=null,preserveTemperatureSelection=false){
  if(autoPresentation)return;
  if(fixedFitBusy||window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.())return;
  if(stage===0&&(task==='archive'||task==='verification')){
   if(window.ELMOS_TEST_LOGGER?.isBusy()){
    msg('Bitte zuerst eine laufende Testaufzeichnung beenden.','warn');return;
   }
   if(!window.ELMOS_ARCHIVE){
    msg('Archiv und Nachmessung konnten nicht geladen werden. Bitte die Webseite neu laden.','error');return;
   }
   // Browsing stored records does not require a connected sensor.
   // Keep the guided start view mounted so the archive's back button returns here.
   window.ELMOS_ARCHIVE.open(task==='verification'?'verification':'archive');
   return;
  }
  if(stage===0&&task==='nvm'){openNvmCalculator();return}
  const s=state();
  if(!s.chip){msg('Zuerst den E703.11 verbinden. Eine reine Programmer-Verbindung ohne Chipzugriff genügt nicht.','warn');if(task==='calibration')showStartRecovery('error');return}
  if(stage===0){
   if(task==='inspect'){close({preservePreference:true});if(mode)return;window.ELMOS_GUIDED_API?.navigate?.(7);return}
   if(task==='testlog'){goto(11);return}
   if(['calibration','output','alarms'].includes(task)){
    const archive=window.ELMOS_ARCHIVE;
    try{
     if(!archive?.prepareCalibrationFolder)throw Error('Archivmodul konnte nicht geladen werden. Bitte die Webseite neu laden.');
     await archive.prepareCalibrationFolder();
     const current=state();
     if(!current.chip||current.uid!==s.uid)throw Error('Sensorverbindung hat sich geändert. Bitte Aufgabe erneut starten.');
    }catch(e){msg(e.message,'error');if(task==='calibration')showStartRecovery('error');return}
   }
   if(task==='calibration'){
    if(!seriesSettings){try{if(await offerCalibrationRecovery())return;}catch(e){msg('Recovery: '+e.message,'error');showStartRecovery('error');return;}}
    window.ELMOS_GUIDED_AUTO_AFE?.reset?.();
    msg('Sensorverbindung wird geprüft. Original-NVM und RAM werden frisch ausgelesen …','warn');
    try{await window.ELMOS_GUIDED_API.prepareNewCalibration({onPhase:preparationPhase,seriesRetryArchiveId,preserveTemperatureSelection:preserveTemperatureSelection||!!seriesSettings,preferSeriesFilter:seriesSettings?.selection?.filter===true,isCancelled:()=>!seriesSettings&&startWaitCancelled,onWait:label=>{if(label){preparationPhase(label+' läuft');msg(label+' läuft. Der Abgleich startet danach automatisch.','warn');if(!seriesSettings)showStartRecovery('wait')}else{preparationPhase('Sensorverbindung prüfen');showStartRecovery(null);msg('Sensorverbindung wird geprüft. Original-NVM und RAM werden frisch ausgelesen …','warn')}}});}
    catch(e){showStartRecovery(null);if(startWaitCancelled&&!seriesSettings){msg('Start abgebrochen.','warn');return;}msg('Neuer Abgleich konnte nicht vorbereitet werden: '+e.message,'error');if(!seriesSettings)showStartRecovery('error');return;}
   }
   if(task==='calibration'&&!seriesSettings){
    try{preparationPhase('Abgleichvorlage prüfen');await window.ELMOS_GUIDED_API?.offerSeriesPreset?.()}
    catch(e){msg('Vorlage konnte nicht übernommen werden. '+e.message,'error');showStartRecovery('error');return}
   }
   preparationPhase('RAM-Ausgangszustand und Prüfprotokoll sichern');
   msg(task==='calibration'?'Original-NVM bestätigt. RAM-Ausgangszustand und Prüfprotokoll werden gesichert …':'Ausgangskonfiguration wird gesichert: RAM und alle 64 NVM-Wörter lesen. Das kann einen Moment dauern.','warn');
   try{
    if(task==='output'||task==='alarms'){
     const archive=window.ELMOS_ARCHIVE;
     if(archive?.active&&(archive.current?.type!=='output'||archive.current?.chipUID!==s.uid))throw Error('Ein anderes Prüfprotokoll läuft. Bitte zuerst abschliessen.');
     if(task==='output'){
      // Require a fresh, UID/session-bound NVM backup before opening the form.
      // The archive snapshot reuses this verified image, avoiding a second scan.
      await window.ELMOS_GUIDED_API.prepareStandaloneOutput();
     }
     if(!archive?.active)await archive?.begin('output');
     if(task==='output'){
      const current=state();
      if(!current.chip||current.uid!==s.uid||!current.currentNvmBackup)throw Error('Original-NVM oder Sensorverbindung nicht bestätigt. Bitte Ausgangsänderung erneut starten.');
     }
    }else await window.ELMOS_ARCHIVE?.ensureCalibration();
   }catch(e){msg((task==='output'?'Ausgangsänderung konnte nicht vorbereitet werden: ':'Archivierung vor dem Abgleich erforderlich: ')+e.message,'error');if(task==='calibration')showStartRecovery('error');return}
   if(seriesSettings){
    const current=state();
    if(!current.chip||current.uid!==s.uid)throw Error('Sensorverbindung hat sich geändert.');
    const result=await window.ELMOS_GUIDED_API.applySeriesSettings(seriesSettings);
    if(nextSensorPending)nextSensorPending.transfer=result;
   }
   msg('');
   if(task==='alarms'){goto(8);return}
   if(task==='output'){goto(7);return}
   goto(1);return;
  }
  if(stage===1){
   if(taskOpening)return;
   try{
    const requested=JSON.stringify(makePlan());
    if(temperaturePlanning){
     temperaturePlanning=false;stage=0;
     await openTask('calibration',true);
     if(stage!==1)return;
     if(JSON.stringify(makePlan())!==requested){msg('Abgleichvorlage hat den Messplan angepasst. Bitte prüfen und erneut Weiter wählen.','warn');return;}
    }
    makePlan();goto(2);
   }catch(e){msg(e.message,'error')}return;
  }
  if(stage===2){
   try{window.ELMOS_PTC_DEV_UI?.validate?.(makePlan());plan=applyPlan();goto(3)}catch(e){msg(e.message,'error')}
   return;
  }
  if(stage===3){
   try{window.ELMOS_GUIDED_AUTO_AFE?.requireComplete?.();window.ELMOS_PTC_DEV_UI?.requireAfe?.();if(!plan)plan=applyPlan();await window.ELMOS_GUIDED_API?.ensureInternalTemperatureProfile?.();if(!state().points.length){captureHighFirst=false;selectedPoint=0;lastCaptureRenderKey=null;await window.ELMOS_GUIDED_API.saveGuidedAfeCheckpoint({...recoveryState(),stage:4});}goto(4)}catch(e){msg(e.message,'error')}
   return;
  }
  if(stage===4){
   if(!plan||!plan.points.every(p=>pointRecord(p))){msg('Bitte zuerst alle '+(plan?.total||0)+' Messpunkte erfolgreich aufnehmen.','warn');return}
   if(s.capturePending){msg('Letzter Messpunkt wird noch gespeichert.','warn');return;}
   if(s.calibrationReady===false){msg(s.calibrationReadinessMessage||'Messpunkte prüfen.','warn');return;}
   goto(5);if(plan?.fitMode==='fixed-tke'){msg('Vorgegebenen TK E kontrollieren. Koeffizienten berechnen und ins RAM übertragen.');return;}if(automaticFitReady())await runFixedFit();else msg('Abgleichplan stimmt nicht mit den aktuellen Einstellungen überein. Bitte prüfen.','warn');return;
  }
  if(stage===5){if(!s.calStaged){msg('Bitte die Koeffizienten zuerst berechnen und ins RAM übertragen.','warn');return}goto(6);return}
  if(stage===6){if(!s.calVerified){msg('Die unabhängige DSP-Prüfung muss erfolgreich abgeschlossen sein.','warn');return}goto(7);return}
  if(stage===7){continueFromOutput(false);return}
  if(stage===8){
   if(task!=='alarms'&&!$('gwUseAlarms').checked){window.ELMOS_GUIDED_API?.skipAlarms?.();if(task==='calibration'){try{if(!window.ELMOS_GUIDED_API.saveGuidedProgress({...recoveryState(),stage:9}))throw Error('Zwischenstand nicht gespeichert.');}catch(error){msg(error.message,'error');return;}}goto(9);return}
   if(!window.ELMOS_GUIDED_API?.alarmPending?.()&&!window.ELMOS_GUIDED_API?.alarmStandaloneReady?.()){
    msg('Alarmkonfiguration zuerst im RAM rücklesen oder den optionalen Schritt überspringen. Bei bereits vorgemerktem Ausgang zuerst diesen speichern und den Alarm anschliessend separat bearbeiten.','warn');return;
   }
   goto(9);return;
  }
  if(stage===9){if(!s.nvmDone){msg('Noch kein erfolgreicher NVM-Schreibvorgang bestätigt.','warn');return}goto(10);return}
 }
 async function returnToTasks(){
  if(nextSensorBusy)return false;
  nextSensorBusy=true;
  const pending=nextSensorPending;
  try{
   await window.ELMOS_GUIDED_API.returnToTasks(pending?.previousUid);
   nextSensorPending=null;
   task='calibration';visited=new Set([0]);
   plan=null;signature=null;captureHighFirst=false;seriesPointFields=null;latestCapture=null;lastCaptureRenderKey=null;
   goto(0);
   if(pending)msg(state().chip?'Serie beendet.':'Serie beendet. Aktuell wurde kein Sensor erkannt.',state().chip?'success':'warn');
   return true;
  }catch(error){
   msg('Abgleich konnte nicht abgeschlossen werden: '+error.message,'error');
   return false;
  }finally{nextSensorBusy=false;updateUI()}
 }
 async function prepareNextSensor(){
  if(window.ELMOS_AUTO_RUN?.canNextSemi?.())return window.ELMOS_AUTO_RUN.nextSemi();
  const s=state(),api=window.ELMOS_GUIDED_API;
  if(stage!==10||nextSensorBusy||!s.chip||!s.nvmDone||s.demo||!api?.prepareNextSensor)return;
  nextSensorBusy=true;updateUI();
  try{
   const matrix=task==='calibration'?plan:null;
   const fields=matrix?readPointSettings(matrix):null;
   const settings=await api.prepareNextSensor(matrix);
   nextSensorPending={previousUid:s.uid,settings,fields,selection:readSeriesOptions()};
   render();
   root.scrollIntoView({behavior:'smooth',block:'start'});
   $('gwSwapConnect').focus();
  }catch(e){msg('Sensorwechsel fehlgeschlagen: '+e.message,'error')}
  finally{nextSensorBusy=false;if(nextSensorPending)syncSeriesOptions();updateUI()}
 }
 async function refreshSwapPort(){
  const pending=nextSensorPending;
  const choose=$('gwSwapChoose');
  if(!pending||!choose)return;
  let known=false;
  try{known=await window.ELMOS_GUIDED_API.hasKnownSwapPort()}catch(_){}
  if(nextSensorPending===pending)choose.hidden=known&&!pending.offerPortPicker;
 }
 async function connectNextSensor(selectPort){
  if(!nextSensorPending||nextSensorBusy)return;
  const pending=nextSensorPending,api=window.ELMOS_GUIDED_API;
  nextSensorBusy=true;
  const controls=[...['gwSwapConnect','gwSwapChoose','gwSwapCancel'].map($),...root.querySelectorAll('[data-series-option]')];
  controls.forEach(button=>button.disabled=true);
  msg('Sensor wird verbunden …');
  try{
   await api.connectNextSensor(selectPort);
   pending.offerPortPicker=false;
   const {uid}=state();
   if(!uid)throw Error('Die Chip-ID konnte nicht gelesen werden. Bitte erneut verbinden.');
   if(uid===pending.previousUid&&!pending.repeatConfirmed){
    if(!window.confirm('Dieser Sensor wurde bereits abgeglichen. Möchtest du ihn nochmals abgleichen?')){
     msg('Stecke den Sensor ab und schliesse den nächsten an.','warn');
     return;
    }
    pending.repeatConfirmed=true;
   }
   const record=window.ELMOS_ARCHIVE?.current;
   if(record&&record.chipUID!==uid)
    throw Error('Für einen anderen Sensor ist bereits ein Protokoll offen. Bitte zuerst die Serie abbrechen und das Protokoll abschliessen.');
   task='calibration';stage=0;visited=new Set([0]);
   await next({...pending.settings,selection:{...pending.selection}},pending.retryArchiveId||null);
   if(stage!==1)return;
   seriesPointFields=pending.selection.plan?pending.fields:null;
   if(pending.selection.plan&&pending.fields&&seriesMatrixSignature(makePlan())===pending.fields.signature){
    // Keep the selected automatic/expert presentation and exact physical setpoints.
    $('gwComplexity').value=pending.fields.complexity;
    window.ELMOS_PTC_DEV_UI?.validate?.(makePlan());
    signature=null;
    plan=applyPlan();
    visited.add(1);visited.add(2);
    nextSensorPending=null;
    window.ELMOS_GUIDED_AUTO_AFE?.reset?.();goto(3);
    const warning=pending.transfer?.warning;
    msg('Messplan übernommen. '+(warning||'Ausgewählte Einstellungen übernommen. Bitte Offset und Signalhub am neuen Sensor prüfen.'),warning?'warn':'success');
   }else{
    // Output-only tasks or a non-matching matrix need explicit planning.
    nextSensorPending=null;
    render();
    msg('Ausgewählte Einstellungen übernommen. Messplan festlegen oder kontrollieren. '+(pending.transfer?.warning||''),pending.transfer?.warning?'warn':'success');
   }
  }catch(e){
   const record=window.ELMOS_ARCHIVE?.current;
    if(record?.type==='calibration'&&record.chipUID===state().uid&&!state().points?.length&&!state().calStaged)pending.retryArchiveId=record.id;
    pending.offerPortPicker=!state().usbReady;
   msg(e.message,'error');
  }
  finally{
   nextSensorBusy=false;
   void refreshSwapPort();
   controls.forEach(button=>button.disabled=false);
  }
 }
 function previous(){
  if(fixedFitBusy||window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.()||stage===0)return;
  if(stage===11){goto(0);return}
  if((task==='output'&&stage===7)||(task==='alarms'&&stage===8)){goto(0);return}
  goto(stage-1);
 }
 function syncTopMode(){
  const guided=mode||toolMode;
  document.documentElement.classList.toggle('guided-tool-active',toolMode);
  document.documentElement.classList.toggle('top-guided-active',guided);
  const button=$('guidedLaunchTop');
  if(!button)return;
  button.textContent=guided?'▦ Klassisch':'◇ Geführt';
  button.title=guided?'Zur klassischen Ansicht wechseln':'Zur geführten Ansicht wechseln';
  button.setAttribute('aria-label',button.title);
  button.setAttribute('aria-pressed',String(guided));
  button.classList.toggle('is-guided-mode',guided);
 }
 function toggleTopView(){
  // Both the guided workspace and its shared tools keep the selected view.
  // Explicit view switching uses the central navigation safety checks.
  if(mode||toolMode){
   window.ELMOS_HOME_NAVIGATION?.requestClassic?.();
  }else{
   window.ELMOS_HOME_NAVIGATION?.requestHome?.();
  }
 }
 function open(){
  if(mode)return;
  // The guided workspace can be opened without a connected chip.
  // Measurement and write actions remain guarded by the existing chip checks.
  if(typeof ELMOS_COMPACT!=='undefined')ELMOS_COMPACT.set(false);
  if($('compactMode'))$('compactMode').checked=false;
  mode=true;connectionOpen=false;connectionBusy=false;chipResetPending=false;
  const loggingActive=!!window.ELMOS_TEST_LOGGER?.isBusy();
  temperaturePlanning=false;stage=loggingActive?11:0;
  task=loggingActive?'testlog':'calibration';
  visited=loggingActive?new Set([0,11]):new Set([0]);
  plan=null;signature=null;captureHighFirst=false;seriesPointFields=null;selectedPoint=0;latestCapture=null;lastCaptureRenderKey=null;
  window.ELMOS_GUIDED_AUTO_AFE?.reset?.();
  try{build()}catch(e){
   console.error(e);
   for(const {el,type,handler} of subscriptions)el.removeEventListener(type,handler);
   subscriptions.length=0;restore();mode=false;if(root)root.replaceChildren();
   if($('connMsg')){$('connMsg').textContent='Geführte Ansicht konnte nicht gestartet werden: '+e.message;$('connMsg').className='callout error'}
   return;
  }
  toolMode=false;
  document.documentElement.classList.add('guided-active');
  root.hidden=false;render();
  syncTopMode();
  poll=window.setInterval(updateUI,750);
  saveView('guided');
  window.scrollTo({top:0,behavior:'auto'});
 }
 function close({preservePreference=false}={}){
  if(autoPresentation)return;
  if(window.ELMOS_ABGLEICHOPTIMIERUNG?.close?.()===false)return;
  if(!mode){
   // Explicit switch to classic while a guided shared tool is open.
   if(toolMode&&!preservePreference){toolMode=false;saveView('classic');syncTopMode();}
   return;
  }
  if(nextSensorPending||fixedFitBusy||window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.()||window.ELMOS_TEMPERATURE_ONLY?.isBusy?.()||window.ELMOS_TEMPERATURE_ONLY?.hasTemporaryProfile?.())return;
  if(window.ELMOS_TEST_LOGGER?.isBusy()){
   msg('Bitte die Testaufzeichnung zuerst beenden, bevor du die Ansicht wechselst.','warn');return;
  }
  window.ELMOS_TEMPERATURE_ONLY?.detach?.();
  closeNvmCalculator({restoreScroll:false});
  window.ELMOS_TEST_LOGGER?.unmount();
  mode=false;connectionOpen=false;
  if(poll){window.clearInterval(poll);poll=null}
  if(pendingCapture){window.clearInterval(pendingCapture);pendingCapture=null}
  for(const {el,type,handler} of subscriptions)el.removeEventListener(type,handler);
  subscriptions.length=0;
  const fitLabel=$('calFitMode')?.closest('label');if(fitLabel)fitLabel.hidden=false;
  window.ELMOS_GUIDED_AUTO_AFE?.reset?.();
  // Unhide the moved classic controls before restoring their original locations.
  if($('gwAFEPanel'))$('gwAFEPanel').hidden=false;if($('gwGain'))$('gwGain').hidden=false;
  restore();root.hidden=true;root.replaceChildren();
  document.documentElement.classList.remove('guided-active','guided-task-open');
  toolMode=preservePreference;
  syncTopMode();
  if(!preservePreference)saveView('classic');
  window.ELMOS_GUIDED_API?.refresh?.();
 }
 // Only called after the central home navigation has safely stopped and archived
 // an unfinished task. Pure navigation: no sensor writes or USB changes.
 function resetForHome(){
  if(autoPresentation)return false;
  autoPostBootData=null;
  if(window.ELMOS_ABGLEICHOPTIMIERUNG?.close?.()===false)return false;
  if(!mode||window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.()||window.ELMOS_TEMPERATURE_ONLY?.isBusy?.()||window.ELMOS_TEMPERATURE_ONLY?.hasTemporaryProfile?.())return false;
  window.ELMOS_TEMPERATURE_ONLY?.detach?.();temperaturePlanning=false;startPreparation=null;showStartRecovery(null);msg('');
  window.ELMOS_GUIDED_AUTO_AFE?.reset?.();
  closeNvmCalculator({restoreScroll:false});
  if(pendingCapture){window.clearInterval(pendingCapture);pendingCapture=null}
  nextSensorPending=null;nextSensorBusy=false;connectionOpen=false;connectionBusy=false;
  task='calibration';stage=0;visited=new Set([0]);
  plan=null;signature=null;captureHighFirst=false;seriesPointFields=null;selectedPoint=0;
  latestCapture=null;lastCaptureRenderKey=null;chipResetPending=false;
  render();
  window.scrollTo({top:0,behavior:'auto'});
  return true;
 }
 function hasVerifiedCompletion(){
  if(!mode||stage!==10||nextSensorPending||connectionOpen)return false;
  const s=state();
  return !s.nvmBusy&&!s.connectionBusy&&ELMOS_GUIDED_PLAN.finishPresentation(s).verified;
 }
 function hasUnfinishedTask(){if(window.ELMOS_TEMPERATURE_ONLY?.active?.())return false;return !!(mode&&((stage>0&&(stage!==10||!hasVerifiedCompletion()))||nextSensorPending))}
 function hasPendingOperation(){return !!(window.ELMOS_ABGLEICHOPTIMIERUNG?.isBusy?.()||autoPresentation||mode&&((window.ELMOS_TEMPERATURE_ONLY?.isBusy?.()||window.ELMOS_TEMPERATURE_ONLY?.hasTemporaryProfile?.())||taskOpening||nextSensorBusy||connectionBusy||fixedFitBusy||window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.()))}
 function onSensorReset({portDisconnected=false,preserveView=false}={}){
  if(autoPresentation){updateUI();return;}
  if(!mode||nextSensorPending)return;
  if(taskOpening&&stage===0&&!portDisconnected){chipResetPending=true;updateUI();return;}
  if(window.ELMOS_TEMPERATURE_ONLY?.active?.()){window.ELMOS_TEMPERATURE_ONLY.sync();return;}
  if(pendingCapture){window.clearInterval(pendingCapture);pendingCapture=null}
  if(preserveView){
   // Automatic BLE recovery invalidates hardware state but is not a navigation action.
   // Keep stage, task, connection panel, scroll and the user's plan parameters.
   chipResetPending='ble-reconnect';
   latestCapture=null;lastCaptureRenderKey=null;captureHighFirst=false;selectedPoint=0;
   updateUI();
   if(stage!==0||connectionOpen)msg('Bluetooth unterbrochen. Verbindung wird automatisch wiederhergestellt; bisherige Mess- und Schreibfreigaben sind ungültig.','warn');
   return;
  }
  recoveryProgressKey=null;
  chipResetPending=true;
  if(!portDisconnected){
   // Keep guided view at its current stage while the USB adapter is reachable.
   // All sensor measurements/NVM approvals were invalidated by app.js.
   updateUI();
   msg('Sensor nicht erreichbar. Oben «Sensor neu initialisieren» wählen. Nach der UID-Prüfung startet ein neuer Abgleich.','warn');
   return;
  }
  // Only an actual COM/USB removal opens the connection and diagnostic tab.
  plan=null;signature=null;captureHighFirst=false;seriesPointFields=null;selectedPoint=0;
  latestCapture=null;lastCaptureRenderKey=null;stage=0;visited=new Set([0]);
  connectionOpen=true;render();
  msg('USB-/COM-Port getrennt. Adapter erneut anschliessen oder USB-Port auswählen.','warn');
 }
 function onConnected(){
  if(autoPresentation){updateUI();return;}
  // Reconnecting a sensor is not a navigation command. When a classic
  // EEPROM/NVM tool was opened from guided, leave that tool visible.
  // The separate "Geführte Startseite" action returns to the task chooser.
  if(!mode)return;
  if(window.ELMOS_TEMPERATURE_ONLY?.active?.()){window.ELMOS_TEMPERATURE_ONLY.sync();return;}
  if(!chipResetPending){updateUI();return;}
  // An active task start owns navigation. Its awaited UID/NVM checks decide
  // whether it can proceed; reconnect must not clear the task or its status.
  if(taskOpening&&stage===0){chipResetPending=false;updateUI();return;}
  const preserveView=chipResetPending==='ble-reconnect';
  chipResetPending=false;
  if(preserveView){
   // Do not render or change stage: the operator stays in the currently selected view.
   // Existing source-of-truth guards still require fresh sensor data and approvals.
   updateUI();
   if(stage!==0||connectionOpen)msg('Bluetooth wieder verbunden. Sensorzustand neu geprüft; frühere Mess- und Schreibfreigaben wurden nicht übernommen.','success');
   else msg('');
   return;
  }
  plan=null;signature=null;captureHighFirst=false;seriesPointFields=null;selectedPoint=0;
  latestCapture=null;lastCaptureRenderKey=null;stage=0;visited=new Set([0]);
  if(!connectionOpen)render();
  else renderConnectionStatus();
  if(window.ELMOS_GUIDED_API?.hasRecoveryCheckpoint?.())msg('Sensor wieder verbunden. Gesicherte Messpunkte vorhanden. «Abgleich wieder aufnehmen» wählen; UID, Original-NVM und RAM-Messprofil werden erneut geprüft.','success');
  else msg('Sensor wieder verbunden.','success');
 }
 function init(){
  $('guidedNvmBack')?.addEventListener('click',()=>closeNvmCalculator());
  $('guidedLaunch')?.addEventListener('click',open);
  $('guidedLaunchTop')?.addEventListener('click',toggleTopView);
  const restorePreferredView=()=>{
   if(location.hash==='#aufgabenauswahl'){
    if(!mode)open();
    if(mode&&resetForHome())history.replaceState(history.state,'',location.pathname+location.search);
    return;
   }
   if(location.hash==='#nvm-rechner'){if(rememberedView()!=='classic'){if(!mode)open();if(mode)openNvmCalculator();}else syncTopMode();return}
   // No saved choice: use the guided start screen. An explicit classic choice
   // always wins, including after a reload and reconnect.
   if(rememberedView()==='classic'){
    if(!mode)syncTopMode();
    return;
   }
   if(!mode)open();
  };
  try{
   restorePreferredView();
   // A second chance after all page scripts finish loading if a DOM dependency
   // prevented the guide from mounting at DOMContentLoaded. No automatic chip
   // command or calibration workflow is started.
   window.addEventListener('load',restorePreferredView,{once:true});
  }finally{
   document.documentElement.classList.remove('guided-restore-pending');
  }
 }
 function appliedPlanForConfig(){
  // Only report a matrix that was actually applied, never an editable draft.
  if(!plan||!signature||signature!==JSON.stringify(plan))return null;
  if(Number($('calPointCount').value)!==plan.total||
     Number($('calSOrder').value)!==plan.orderS||
     Number($('calTOrder').value)!==plan.orderT||
      $('calFitMode').value!==plan.fitMode||
     (plan.fitMode==='fixed-tke'&&(()=>{try{return readTkeControls('cal').tkePercentPerK!==plan.tkePercentPerK}catch(_){return true}})())||
     Number($('calSampleCount').value)!==plan.samples||
     Number($('pmin').value)!==plan.pmin||
     Number($('pmax').value)!==plan.pmax||
     $('calUnit').value!==plan.unit)return null;
  return {pCount:plan.pCount,tCount:plan.tCount,fitMode:plan.fitMode,...(plan.fitMode==='fixed-tke'?{tkePercentPerK:plan.tkePercentPerK,tkeUnit:plan.tkeUnit}:{})};
 }
 // Presentation bridge: the pressure automation owns hardware operations;
 // the actual guided pages keep their original DOM, fields and safety gates.
 function autoPostBootResults(rows,tolerance,total){
  autoPostBootData={unit:'bar',tolerance,total,completed:rows.length,points:rows.map((v,slot)=>({slot,pressure:v.reference,status:v.pass?'passed':'failed',error:v.errorBar,actual:v.indicated,expected:v.reference,reason:v.pass?'':'Toleranz überschritten'}))};renderVerificationPlot();
 }
 function beginAutoPresentation(p){
  autoPostBootData=null;
  if(!mode)open();
  const s=state(),blockers=[];
  if(!mode)blockers.push('Ansicht konnte nicht geöffnet werden');
  if(nextSensorPending||nextSensorBusy)blockers.push('Sensorwechsel läuft');
  if(taskOpening||startPreparation)blockers.push('Anderer Abgleich wird vorbereitet');
  if(connectionBusy||s.connectionBusy||s.nvmBusy||s.capturePending||fixedFitBusy||autoPresentation||window.ELMOS_GUIDED_AUTO_AFE?.isBusy?.())blockers.push('Sensorvorgang läuft');
  if(window.ELMOS_TEMPERATURE_ONLY?.active?.()||window.ELMOS_TEMPERATURE_ONLY?.hasTemporaryProfile?.()||window.ELMOS_TEMPERATURE_ONLY?.isBusy?.()||window.ELMOS_TEST_LOGGER?.isBusy?.())blockers.push('Temperaturprofil oder Test aktiv');
  if(!s.chip||s.points?.length||s.calStaged||s.nvmDone||s.activeArchive)blockers.push('Sensor nicht frei für neuen Abgleich');
  if(blockers.length)throw Error('Autoabgleich: '+blockers.join(' · '));
  // A stale guided tab or diagnostic panel is navigation only. Reset it
  // when the connected sensor is demonstrably free; never discard measurements.
  if(stage!==0||connectionOpen){if(!resetForHome())throw Error('Geführte Ansicht konnte nicht zurückgesetzt werden');}
  if(!mode||stage!==0||connectionOpen)throw Error('Geführte Startseite konnte nicht vorbereitet werden');
  const shell=root.querySelector('.gw-shell');if(!shell)throw Error('Geführte Oberfläche fehlt');
  autoPresentation=true;shell.inert=true;task='calibration';visited=new Set([0]);signature=null;plan=null;selectedPoint=0;captureHighFirst=false;latestCapture=null;lastCaptureRenderKey=null;temperaturePlanning=false;
  window.ELMOS_GUIDED_AUTO_AFE?.reset?.();window.ELMOS_GUIDED_AUTO_AFE?.useRestoredManual?.();
  try{
   for(const [id,val] of Object.entries({gwPressureCount:p.pressureCount||2,gwTemperatureCount:1,gwComplexity:(p.pressureCount||2)>2?'advanced':'simple',gwThermalFit:'full',gwSOrder:Math.min(3,(p.pressureCount||2)-1),gwTOrder:0,pmin:p.min,pmax:p.max,calUnit:'bar',calSampleCount:p.samples,calDspLimit:p.limit}))if($(id))$(id).value=String(val);
   setTemperatureInputs(1,[p.temp]);autoShowStage(1);return root;
  }catch(e){autoPresentation=false;shell.inert=false;stage=0;render();throw e}
 }
 function autoShowStage(n,{syncPlan=false,point=null}={}){
  if(!autoPresentation||!mode)throw Error('Autoabgleich-Ansicht nicht aktiv');
  if(syncPlan){plan=makePlan();signature=JSON.stringify(plan);if(!appliedPlanForConfig())throw Error('Geführte Messmatrix stimmt nicht mit Autoabgleichplan überein')}
  if(point!==null&&plan){const idx=capturePoints().findIndex(p=>p.slot===point);if(idx>=0){selectedPoint=idx;lastCaptureRenderKey=null}}
  stage=Math.max(1,Math.min(10,n));visited.add(stage);render();
 }
 function endAutoPresentation({resetAfe=false,diagnostic=false}={}){
  autoPostBootData=null;autoPresentation=false;const shell=root?.querySelector('.gw-shell');if(shell)shell.inert=false;
  if(resetAfe)window.ELMOS_GUIDED_AUTO_AFE?.reset?.();
  if(mode){if(diagnostic)openConnectionPanel();else updateUI();}
 }
 return {beginAutoPresentation,autoShowStage,autoPostBootResults,endAutoPresentation,isAutoPresentation:()=>autoPresentation,init,open,close,goToRecoveryStep,recoveryState,onProductTkeChanged,canRetryDspLimit,retryDspLimit,openNvmCalculator,closeNvmCalculator,temperatureCompensationEnabled,temperatureSourceChanged,onNvmProgrammed,wantsAutomaticPostBoot,wantsCombinedNvm,preferredView:()=>rememberedView()==='classic'?'classic':'guided',goToStart:()=>{if(mode&&!nextSensorPending)goto(0)},goToCoefficients:()=>{if(mode&&task==='calibration'&&!nextSensorPending)goto(5)},resetForHome,hasVerifiedCompletion,returnToTasks,hasUnfinishedTask,hasPendingOperation,onConnected,onSensorReset,makePlan,planForPreset:()=>mode&&stage>=1&&stage<=2?makePlan():plan,isOpen:()=>mode,appliedPlanForConfig};
})();
if(typeof window!=='undefined')window.ELMOS_GUIDED=ELMOS_GUIDED;
if(typeof document!=='undefined'){
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ELMOS_GUIDED.init);
 else ELMOS_GUIDED.init();
}
