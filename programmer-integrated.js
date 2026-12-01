// In-page DIY programmer. Only the host may release/reopen its serial port.
import {parseFirmware, flashCaterina} from './pro-micro-installer.js?v=0.29';
const $=id=>document.getElementById(id);
const api=()=>window.ELMOS_PROGRAMMER;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const runtimeFilters=[{usbVendorId:0x2341,usbProductId:0x8036},{usbVendorId:0x2a03,usbProductId:0x8036},{usbVendorId:0x1b4f,usbProductId:0x9204},{usbVendorId:0x1b4f,usbProductId:0x9206}];
const bootFilters=[{usbVendorId:0x2341,usbProductId:0x0036},{usbVendorId:0x2a03,usbProductId:0x0036},{usbVendorId:0x1b4f,usbProductId:0x9203},{usbVendorId:0x1b4f,usbProductId:0x9205}];
const espFilters=[{usbVendorId:0x303a,usbProductId:0x1001}];
const versions={'0.20':'v0.20-combined-dev','0.17':'v0.17','0.16':'v0.16','0.14':'v0.14'};
const matches=(p,filters)=>filters.some(f=>{const i=p.getInfo();return i.usbVendorId===f.usbVendorId&&i.usbProductId===f.usbProductId});
function checkClock(port,clock){
 const i=port.getInfo();
 if(i.usbVendorId===0x1b4f&&clock!==([0x9203,0x9204].includes(i.usbProductId)?'8':'16'))throw Error('Gewählte Taktfrequenz passt nicht zum Pro Micro.');
}
async function get(url,kind){
 const response=await fetch(url);if(!response.ok)throw Error('Firmware-Datei fehlt: '+url);
 return response[kind]();
}
async function prepareEsp(version){
 const path='./firmware/releases/esp32-c3/'+versions[version]+'/';
 const manifest=await get(path+'manifest.json','json');
 const parts=manifest.builds.find(b=>b.chipFamily==='ESP32-C3')?.parts;
 if(!parts||parts.length!==4||manifest.version!==version)throw Error('Ungültiges ESP32-C3-Firmware-Manifest.');
 const expected=[0,32768,57344,65536];
 const files=await Promise.all(parts.map(async(p,i)=>{
  if(p.offset!==expected[i]||!['bootloader.bin','partitions.bin','boot_app0.bin','application.bin'].includes(p.path))throw Error('Unerwartete Flash-Region.');
  const data=new Uint8Array(await get(path+p.path,'arrayBuffer'));
  if(!data.length||(i<3&&data.length>expected[i+1]-p.offset))throw Error('Ungültige Flash-Dateigrösse.');
  return {data,address:p.offset};
 }));
 const [{ESPLoader,Transport},{default:CryptoJS}]=await Promise.all([
  import('https://unpkg.com/esptool-js@0.7.1/bundle.js'),
  import('https://cdn.jsdelivr.net/npm/crypto-js@4.2.0/+esm')
 ]);
 if(typeof ESPLoader!=='function'||typeof Transport!=='function'||!CryptoJS?.MD5)throw Error('ESP-Flasher konnte nicht geladen werden.');
 return async(port,report)=>{
  const transport=new Transport(port);
  const loader=new ESPLoader({transport,baudrate:115200,terminal:{clean(){},writeLine(s){console.debug('ESP Flasher',s)},write(s){console.debug('ESP Flasher',s)}}});
  try{
   report('ESP32-C3 Bootloader wird geprüft',{phase:2});
   const chip=await loader.main();
   if(!/^ESP32-C3(?:\b|$)/.test(loader.chip?.CHIP_NAME||String(chip)))throw Error('Kein ESP32-C3 erkannt. Kein Flash-Schreiben.');
   await loader.writeFlash({fileArray:files,flashSize:'keep',flashMode:'keep',flashFreq:'keep',eraseAll:false,compress:true,
    calculateMD5Hash:data=>CryptoJS.MD5(CryptoJS.lib.WordArray.create(data)).toString(),
    reportProgress:(index,written,total)=>report('Firmware schreiben und prüfen · Datei '+(index+1)+'/'+files.length,{phase:2,percent:total>0?Math.floor(written/total*100):null})});
   report('Firmware geschrieben · ESP32 wird neu gestartet',{phase:3});
   await loader.after('hard_reset');
  }finally{
   await transport.disconnect();
  }
 };
}
async function preparePro(clock,requestBoot){
 const image=parseFirmware(await get('./firmware/releases/pro-micro/v0.29/pro-micro-'+clock+'mhz.hex','text'));
 return async(port,report)=>{
  checkClock(port,clock);
  const oldBoot=(await navigator.serial.getPorts()).filter(p=>matches(p,bootFilters));
  if(matches(port,bootFilters)){
   await flashCaterina(port,image,(label,done,total)=>report(label,{phase:2,percent:total>0?Math.floor(done/total*100):null}));
   return;
  }
  if(!matches(port,runtimeFilters))throw Error('Unbekannte Pro-Micro-USB-Kennung. Standalone-Installer verwenden.');
  report('Pro Micro startet den Bootloader',{phase:2});
  await port.open({baudRate:1200});
  try{await port.setSignals({dataTerminalReady:true});await port.setSignals({dataTerminalReady:false});}
  finally{await port.close();}
  let boot=null;
  for(let i=0;i<8;i++){
   await delay(150);
   const newlyGranted=(await navigator.serial.getPorts()).filter(p=>matches(p,bootFilters)&&!oldBoot.includes(p));
   if(newlyGranted.length===1){boot=newlyGranted[0];break;}
   if(newlyGranted.length>1)break;
  }
  if(!boot)boot=await requestBoot();
  checkClock(boot,clock);
  await flashCaterina(boot,image,(label,done,total)=>report(label,{phase:2,percent:total>0?Math.floor(done/total*100):null}));
 };
}
const dialog=document.createElement('dialog');
dialog.id='programmerDialog';dialog.className='card';
dialog.setAttribute('aria-labelledby','programmerTitle');
dialog.style.cssText='width:min(680px,94vw);max-height:88vh;overflow:auto;margin:auto;padding:22px;scrollbar-gutter:stable';
const progressStyle=document.createElement('style');
progressStyle.textContent=`
#programmerDialog::backdrop{background:color-mix(in srgb,Canvas 82%,#6e8194);}
#programmerDialog h2{margin:0;font-size:clamp(20px,3vw,26px);}
#programmerDialog .programmer-progress{margin:16px 0;padding:16px;border:1px solid color-mix(in srgb,CanvasText 20%,transparent);border-radius:12px;background:color-mix(in srgb,Canvas 94%,CanvasText);min-height:154px;box-sizing:border-box;}
#programmerDialog .programmer-progress[data-result="success"]{border-color:#26865c;}
#programmerDialog .programmer-progress[data-result="error"]{border-color:#be4545;}
#programmerDialog .programmer-progress[data-result="warn"]{border-color:#b68022;}
#programmerDialog .programmer-progress-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;}
#programmerDialog #programmerPhase{font-size:14px;font-weight:750;}
#programmerDialog #programmerPercent{font-size:14px;font-weight:750;white-space:nowrap;}
#programmerDialog .programmer-steps{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;margin:0 0 12px;}
#programmerDialog .programmer-steps span{font-size:11px;font-weight:600;line-height:1.25;text-align:center;padding-top:7px;border-top:4px solid color-mix(in srgb,CanvasText 16%,Canvas);overflow-wrap:anywhere;}
#programmerDialog .programmer-steps span[data-state="done"]{border-color:#26865c;}
#programmerDialog .programmer-steps span[data-state="active"]{border-color:#1681bd;color:CanvasText;font-weight:800;}
#programmerDialog #programmerBar{display:block;appearance:none;-webkit-appearance:none;width:100%;height:16px;overflow:hidden;border:0;border-radius:8px;background:color-mix(in srgb,CanvasText 14%,Canvas);accent-color:#1681bd;}
#programmerDialog #programmerBar::-webkit-progress-bar{background:color-mix(in srgb,CanvasText 14%,Canvas);border-radius:8px;}
#programmerDialog #programmerBar::-webkit-progress-value{background:#1681bd;border-radius:8px;}
#programmerDialog #programmerBar::-moz-progress-bar{background:#1681bd;border-radius:8px;}
#programmerDialog .programmer-progress[data-result="success"] #programmerBar{accent-color:#26865c;}
#programmerDialog .programmer-progress[data-result="success"] #programmerBar::-webkit-progress-value{background:#26865c;}
#programmerDialog #programmerStatus{font-size:14px;font-weight:550;margin:10px 0 0;min-height:2.8em;line-height:1.4;overflow-wrap:anywhere;}
#programmerDialog #programmerBar:indeterminate{background:linear-gradient(90deg,transparent 0%,#1681bd 35%,#1681bd 65%,transparent 100%) 0 0/45% 100% no-repeat,color-mix(in srgb,CanvasText 14%,Canvas);animation:programmer-working 1.5s ease-in-out infinite alternate;}
@keyframes programmer-working{from{background-position:0 0,0 0;}to{background-position:100% 0,0 0;}}
@media(prefers-reduced-motion:reduce){#programmerDialog #programmerBar:indeterminate{animation:none;}}
@media(max-width:480px){#programmerDialog .programmer-steps span{font-size:10px;}#programmerDialog .programmer-progress{padding:12px;}}
`;
document.head.append(progressStyle);
dialog.innerHTML='<div class="flex" style="justify-content:space-between;align-items:center;gap:12px"><h2 id="programmerTitle">DIY-Programmer-Firmware</h2><button type="button" id="programmerClose">Schliessen</button></div><p class="muted small" id="programmerConnection"></p><div class="settings-group"><label>Programmer <select id="programmerBoard"><option value="esp">ESP32-C3 SuperMini</option><option value="pro">Arduino Pro Micro</option></select></label><label id="programmerVersionLabel">Firmware <select id="programmerVersion"><option value="0.20">v0.20 · Standard + SSC Recovery (Labor)</option><option value="0.17">v0.17 · Standard (Labor)</option><option value="0.16">v0.16 · One-Wire-Test</option><option value="0.14">v0.14 · Rückfallversion</option></select></label><label id="programmerClockLabel" hidden>Ausführung <select id="programmerClock"><option value="">Bitte wählen</option><option value="16">5 V / 16 MHz</option><option value="8">3,3 V / 8 MHz</option></select></label><p class="small muted">Nur Firmware des DIY-Adapters. Keine Sensor-NVM-Programmierung. Abgleichdaten vorher sichern, Sensor möglichst abstecken. USB beim Flashen nicht entfernen. Laborfirmware nicht vollständig hardwarevalidiert.</p><label class="toggle"><input type="checkbox" id="programmerConfirm"><span>Ich habe den richtigen Programmer gewählt und alle Abgleichdaten gesichert.</span></label><div class="flex" style="gap:8px;flex-wrap:wrap"><button type="button" id="programmerStart" class="primary">Firmware installieren</button><button type="button" id="programmerBoot" hidden>Bootloader auswählen</button><button type="button" id="programmerCancelBoot" hidden>Abbrechen</button></div></div><section id="programmerProgress" class="programmer-progress" aria-label="Firmware-Fortschritt"><div class="programmer-progress-head"><strong id="programmerPhase">Bereit zur Installation</strong><span id="programmerPercent"></span></div><div class="programmer-steps" aria-label="Ablaufschritte"><span>Vorbereiten</span><span>Installieren</span><span>Neustart</span><span>Verbinden</span><span>Prüfen</span></div><progress id="programmerBar" max="100" value="0" aria-label="Fortschritt des aktuellen Schritts"></progress><p id="programmerStatus" role="status" aria-live="polite">Bereit.</p></section><details><summary>Anschlusspläne und manuelle Installation</summary><p class="small">Bei einem noch nicht erteilten USB-Zugriff oder einem neuen Bootloader-Port kann ein Browser-Auswahldialog erforderlich sein.</p><a href="docs/ESP32_C3_PLC_TEST.md" target="_blank" rel="noopener">ESP32-C3 Anschlussplan</a> · <a href="docs/PRO_MICRO_PLC_TEST.md" target="_blank" rel="noopener">Pro Micro Anschlussplan</a><p class="small">Nur wenn keine USB-Verbindung im Kalibrierassistenten offen ist: <a href="firmware-update.html" target="_blank" rel="noopener" id="programmerStandalone">Standalone-Installer</a>.</p></details>';
document.body.append(dialog);
const status=$('programmerStatus'), board=$('programmerBoard'),version=$('programmerVersion'),clock=$('programmerClock'),confirm=$('programmerConfirm'),start=$('programmerStart');
let busy=false,phase=0;
const phaseNames=['Bereit zur Installation','Vorbereitung','Firmware installieren','Programmer neu starten','USB-Verbindung wiederherstellen','Firmware-Version prüfen'];
const progressPanel=$('programmerProgress'),bar=$('programmerBar'),steps=[...progressPanel.querySelectorAll('.programmer-steps span')];
function report(message,{phase:next,percent=null,complete=false,result=''}={}){
 if(next!==undefined)phase=Math.max(phase,next);
 if(status.textContent!==message)status.textContent=message;
 progressPanel.dataset.result=complete?'success':result;
 const title=complete?'Installation abgeschlossen':result==='error'?'Installation nicht bestätigt':result==='warn'?'Manuelle Wiederverbindung nötig':phase?'Schritt '+phase+'/5 · '+phaseNames[phase]:phaseNames[0];
 $('programmerPhase').textContent=title;
 const known=Number.isFinite(percent)&&percent>=0;
 $('programmerPercent').textContent=complete?'100 %':known?Math.min(100,percent)+' %':busy&&!result?'Läuft …':'';
 if(complete)bar.value=100;
 else if(known)bar.value=Math.min(100,percent);
 else if(busy&&!result)bar.removeAttribute('value');
 else bar.value=0;
 steps.forEach((step,i)=>{
  step.dataset.state=complete||i+1<phase?'done':i+1===phase?'active':'pending';
  if(i+1===phase&&!complete)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');
 });
}
function resetProgress(){phase=0;report('Bereit.');}
function refresh(){
 const info=api()?.info();
 $('programmerConnection').textContent=info?.port?(info.board||'USB-Port offen')+' · vorhandener COM-Port wird übernommen':'Kein USB-Port verbunden · einmalige Auswahl beim Start.';
 const reason=api()?.eligibility(board.value)||(!api()?'Integration in diesem App-Modus nicht verfügbar.':'');
 $('programmerVersionLabel').hidden=board.value!=='esp';$('programmerClockLabel').hidden=board.value!=='pro';
 $('programmerStandalone').hidden=!!info?.port||busy;
  $('programmerClose').disabled=busy;
 for(const el of [board,version,clock,confirm])el.disabled=busy;
 start.disabled=busy||!!reason||!confirm.checked||(board.value==='pro'&&!clock.value);
 if(!busy&&reason&&phase===0)report(reason,{result:'warn'});
}
function requestBoot(){
 return new Promise((resolve,reject)=>{
  const pick=$('programmerBoot'),cancel=$('programmerCancelBoot');
  const cleanup=()=>{pick.hidden=cancel.hidden=true;pick.onclick=cancel.onclick=null;};
  report('Browser-Berechtigung für den neuen Bootloader-Port nötig. Falls er nicht erscheint, Pro Micro zweimal kurz zurücksetzen.',{phase:2});
  pick.hidden=cancel.hidden=false;
  pick.onclick=async()=>{pick.disabled=true;try{const port=await navigator.serial.requestPort({filters:bootFilters});cleanup();resolve(port)}catch(e){cleanup();reject(e)}finally{pick.disabled=false}};
  cancel.onclick=()=>{cleanup();reject(Error('Bootloader-Auswahl abgebrochen.'))};
 });
}
$('programmerOpen')?.addEventListener('click',()=>{
 const info=api()?.info();
 if(info?.board==='Arduino Pro Micro')board.value='pro';else board.value='esp';
 confirm.checked=false;resetProgress();refresh();if(!dialog.open){dialog.showModal();api()?.setViewOpen?.(true);}
});
for(const el of [board,version,clock,confirm])el.addEventListener('change',()=>{resetProgress();refresh()});
dialog.addEventListener('close',()=>api()?.setViewOpen?.(false));
$('programmerClose').addEventListener('click',()=>{if(!busy)dialog.close()});
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
dialog.addEventListener('click',e=>{if(e.target===dialog&&!busy){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
start.addEventListener('click',async()=>{
 if(busy||start.disabled)return;
 const host=api(),family=board.value,v=family==='esp'?version.value:'0.29',mhz=clock.value;
 const error=host?.eligibility(family);if(error){report(error,{result:'error'});return;}
 busy=true;phase=0;report('USB-Port und Firmware-Auswahl werden vorbereitet',{phase:1});refresh();
 try{
  // Request permission directly from the user gesture only when necessary.
  const port=host.info().port||await navigator.serial.requestPort({filters:family==='esp'?espFilters:runtimeFilters});
  report('Firmware-Dateien werden vorbereitet · bestehende Verbindung bleibt bis zur Übergabe offen',{phase:1});
  const install=family==='esp'?await prepareEsp(v):await preparePro(mhz,requestBoot);
  const result=await host.run({board:family,port,version:v,report,install:p=>install(p,report)});
  if(!result.connected)report('Firmware geschrieben. Ursprünglicher USB-Port noch nicht verfügbar. Fenster schliessen und USB neu verbinden; Versionsprüfung ausstehend.',{result:'warn'});
 }catch(e){report('Programmer: '+(e.message||e),{result:'error'});}
 finally{busy=false;confirm.checked=false;refresh();}
});
