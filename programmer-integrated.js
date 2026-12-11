// In-page DIY programmer. Only the host may release/reopen its serial port.
import {parseFirmware, flashCaterina} from './pro-micro-installer.js?v=0.29';
const $=id=>document.getElementById(id);
const api=()=>window.ELMOS_PROGRAMMER;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const runtimeFilters=[{usbVendorId:0x2341,usbProductId:0x8036},{usbVendorId:0x2a03,usbProductId:0x8036},{usbVendorId:0x1b4f,usbProductId:0x9204},{usbVendorId:0x1b4f,usbProductId:0x9206}];
const bootFilters=[{usbVendorId:0x2341,usbProductId:0x0036},{usbVendorId:0x2a03,usbProductId:0x0036},{usbVendorId:0x1b4f,usbProductId:0x9203},{usbVendorId:0x1b4f,usbProductId:0x9205}];
const espFilters=[{usbVendorId:0x303a,usbProductId:0x1001}];
const versions={'0.42.11':'v0.42.11-smart-recovery-rc2','0.42.10':'v0.42.10-smart-recovery-rc1','0.42':'v0.42-stable','0.41.12':'v0.41.12-stability-rc4','0.41.11':'v0.41.11-electric-diag-dev','0.41.10':'v0.41.10-native-plc-lab','0.41.9':'v0.41.9-performance-dev','0.41.8':'v0.41.8-power-scope','0.41.7':'v0.41.7-r5-trace','0.41.6':'v0.41.6-r5-records','0.41.5':'v0.41.5-r5-drain','0.41.4':'v0.41.4-r5-paced','0.42.1':'v0.42.1-read-trace','0.41.3':'v0.41.3-handshake-trace','0.42.0':'v0.42.0-read-trace','0.41':'v0.41-ble-test','0.40':'v0.40-ble-test','0.39':'v0.39-ble-test','0.38':'v0.38-ble-test','0.37':'v0.37-ble-test','0.36':'v0.36-ble-beta','0.35':'v0.35-ble-beta','0.34':'v0.34-ble-beta','0.33':'v0.33-ble-beta','0.32':'v0.32-ble-beta','0.31':'v0.31-combined','0.30':'v0.30-combined','0.29':'v0.29-combined','0.28':'v0.28-combined','0.27':'v0.27-combined','0.26':'v0.26-combined','0.25':'v0.25-combined','0.24':'v0.24-combined','0.23':'v0.23-combined-test','0.21':'v0.21-combined','0.20':'v0.20-combined-dev','0.17':'v0.17','0.16':'v0.16','0.14':'v0.14'};
const matches=(p,filters)=>filters.some(f=>{const i=p.getInfo();return i.usbVendorId===f.usbVendorId&&i.usbProductId===f.usbProductId});
function checkClock(port,clock){
 const i=port.getInfo();
 if(i.usbVendorId===0x1b4f&&clock!==([0x9203,0x9204].includes(i.usbProductId)?'8':'16'))throw Error('Gewählte Taktfrequenz passt nicht zum Pro Micro.');
}
async function get(url,kind){
 const response=await fetch(url,{cache:'no-store'});if(!response.ok){if(url.includes('/v0.28-combined/')&&response.status===404)throw Error('Firmware v0.28 ist nicht verfügbar. Es wurde nichts geflasht.');throw Error('Firmware-Datei fehlt: '+url);}
 return response[kind]();
}
async function verifyPerformanceFiles(path,manifestResponse){
  const manifestBytes=await manifestResponse.arrayBuffer();
  const sumResponse=await fetch(path+'SHA256SUMS.txt',{cache:'no-store'});
  if(!sumResponse.ok)throw Error('SHA256SUMS.txt: HTTP '+sumResponse.status);
  const sums=Object.fromEntries((await sumResponse.text()).trim().split(/\r?\n/).map(line=>{const [hash,name]=line.trim().split(/\s+/);return [name,hash?.toLowerCase()];}));
  await Promise.all(['bootloader.bin','partitions.bin','boot_app0.bin','application.bin','manifest.json'].map(async name=>{
   let bytes=manifestBytes;
   if(name!=='manifest.json'){const response=await fetch(path+name,{cache:'no-store'});if(!response.ok)throw Error(name+': HTTP '+response.status);bytes=await response.arrayBuffer();}
   if(!bytes.byteLength)throw Error(name+': leer');
   const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   if(!sums[name]||actual!==sums[name])throw Error(name+': SHA-256 stimmt nicht');
  }));
  return true;
 }
 let performanceAvailabilityError='';
 async function espReleaseAvailable(version='0.29'){
 const path='./firmware/releases/esp32-c3/'+versions[version]+'/';
 try{
  const response=await fetch(path+'manifest.json',{cache:'no-store'});
  if(!response.ok){if(version==='0.41.9')performanceAvailabilityError='Manifest: HTTP '+response.status;return false;}
  const manifest=await response.clone().json();
  if(['0.42.10','0.42.11'].includes(version)&&(manifest.release_channel!=='rc'||manifest.smart_recovery_protocol!=='smart-r6-v1'))return false;
  if(version==='0.42'&&(manifest.release_channel!=='stable'||manifest.lab_protocol!=='rc4-host-live-v1'))return false;
  if(version==='0.41.12'&&manifest.lab_protocol!=='rc4-host-live-v1')return false;
  if(['0.41.6','0.41.7','0.41.8','0.41.9'].includes(version)&&manifest.r5_record_protocol!=='crc16-final-v1')return false;
  if(version==='0.41.9'&&manifest.performance_protocol!=='usb-ram-afe-v1'){performanceAvailabilityError='Manifest: Performance-Protokoll fehlt';return false;}
  if(version==='0.41.11'&&(manifest.electric_diag_protocol!=='gpio-tx-rx-v1'||manifest.native_plc_protocol!=='plcn-lab-v1'))return false;
  if(version==='0.41.10'&&manifest.native_plc_protocol!=='plcn-lab-v1')return false;
 if(version==='0.41.8'&&manifest.power_scope_protocol!=='gpio4-cycles-v1')return false;
  const parts=manifest.builds?.find(b=>b.chipFamily==='ESP32-C3')?.parts;
  const names=['bootloader.bin','partitions.bin','boot_app0.bin','application.bin'],offsets=[0,32768,57344,65536];
  if(manifest.version!==version||!Array.isArray(parts)||parts.length!==4||!parts.every((p,i)=>p.path===names[i]&&p.offset===offsets[i]))return false;
  if(version==='0.41.9'||version==='0.41.10'||version==='0.41.11'||version==='0.41.12'||version==='0.42'||version==='0.42.10'||version==='0.42.11'){await verifyPerformanceFiles(path,response);performanceAvailabilityError='';return true;}
  const checks=await Promise.all([...names,'SHA256SUMS.txt'].map(name=>fetch(path+name,{method:'HEAD',cache:'no-store'})));
  return checks.every(response=>response.ok);
 }catch(error){if(version==='0.41.9')performanceAvailabilityError=String(error.message||error);return false;}
}
async function prepareEsp(version){
 const path='./firmware/releases/esp32-c3/'+versions[version]+'/';
 if(['0.32','0.33','0.34','0.35','0.36','0.37','0.38','0.39','0.40','0.41','0.41.3','0.41.4','0.41.5','0.41.6','0.41.7','0.41.8','0.41.9','0.41.10','0.41.11','0.41.12','0.42.0','0.42.1','0.42','0.42.10','0.42.11'].includes(version)&&!await espReleaseAvailable(version))throw Error('Bluetooth-Firmware noch nicht vollständig veröffentlicht. Kein Flash-Schreiben.');
 const manifest=await get(path+'manifest.json','json');
 if(['0.42.10','0.42.11'].includes(version)&&(manifest.release_channel!=='rc'||manifest.smart_recovery_protocol!=='smart-r6-v1'))throw Error('Smart Recovery RC-Paket nicht bestätigt.');
 if(version==='0.42'&&(manifest.release_channel!=='stable'||manifest.lab_protocol!=='rc4-host-live-v1'))throw Error('v0.42 Standardpaket nicht bestätigt. Kein Flash-Schreiben.');
  if(version==='0.41.12'&&manifest.lab_protocol!=='rc4-host-live-v1')throw Error('RC4-Paket nicht bestätigt. Kein Flash-Schreiben.');
 if(version==='0.41.11'&&(manifest.electric_diag_protocol!=='gpio-tx-rx-v1'||manifest.native_plc_protocol!=='plcn-lab-v1'))throw Error('Diagnosepaket nicht bestätigt.');
 if(version==='0.41.10'&&manifest.native_plc_protocol!=='plcn-lab-v1')throw Error('Native PLC Laborpaket nicht bestätigt.');
 if(['0.41.6','0.41.7','0.41.8','0.41.9'].includes(version)&&manifest.r5_record_protocol!=='crc16-final-v1')throw Error('R5: aktuelles CRC-Protokoll-Paket fehlt. Kein Flash-Schreiben.');
 if(version==='0.41.9'&&manifest.performance_protocol!=='usb-ram-afe-v1')throw Error('Performance-Paket nicht bestätigt. Kein Flash-Schreiben.');
 if(version==='0.41.8'&&manifest.power_scope_protocol!=='gpio4-cycles-v1')throw Error('Power-Scope-Testpaket fehlt. Kein Flash-Schreiben.');
 const parts=manifest.builds.find(b=>b.chipFamily==='ESP32-C3')?.parts;
 if(!parts||parts.length!==4||manifest.version!==version)throw Error('Ungültiges ESP32-C3-Firmware-Manifest.');
 const expected=[0,32768,57344,65536];
 const files=await Promise.all(parts.map(async(p,i)=>{
  if(p.offset!==expected[i]||!['bootloader.bin','partitions.bin','boot_app0.bin','application.bin'].includes(p.path))throw Error('Unerwartete Flash-Region.');
  const data=new Uint8Array(await get(path+p.path,'arrayBuffer'));
  if(!data.length||(i<3&&data.length>expected[i+1]-p.offset))throw Error('Ungültige Flash-Dateigrösse.');
  return {data,address:p.offset};
 }));
 if(['0.32','0.33','0.34','0.35','0.36','0.37','0.38','0.39','0.40','0.41','0.41.3','0.41.4','0.41.5','0.41.6','0.41.7','0.41.8','0.41.9','0.41.10','0.41.11','0.41.12','0.42.0','0.42.1','0.42','0.42.10','0.42.11'].includes(version)){
  const checks=await get(path+'SHA256SUMS.txt','text');
  for(let i=0;i<files.length;i++){
   const name=parts[i].path;
   const expected=checks.split(/\r?\n/).map(l=>l.trim().split(/\s+/)).find(x=>x[1]===name)?.[0];
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',files[i].data)),b=>b.toString(16).padStart(2,'0')).join('');
   if(!expected||expected.toLowerCase()!==digest)throw Error('Bluetooth-Firmware Prüfsumme falsch: '+name+' – kein Flash-Schreiben.');
  }
 }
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
dialog.style.cssText='width:min(1080px,94vw);max-height:90vh;overflow:auto;margin:auto;padding:22px;scrollbar-gutter:stable';
const progressStyle=document.createElement('style');
progressStyle.textContent=`
#programmerDialog::backdrop{background:color-mix(in srgb,Canvas 82%,#6e8194);}
#programmerRestartDialog{box-sizing:border-box;width:min(460px,90vw);max-height:85vh;overflow:auto;margin:auto;padding:24px;border:1px solid color-mix(in srgb,CanvasText 20%,transparent);border-radius:14px;background:Canvas;color:CanvasText;box-shadow:0 12px 42px #0003;}
#programmerRestartDialog::backdrop{background:rgba(20,36,50,.52);}
#programmerRestartDialog h2{font-size:22px;line-height:1.25;margin:0 0 12px;}
#programmerRestartDialog p,#programmerRestartDialog li{line-height:1.5;}
#programmerRestartDialog ol{padding-left:22px;margin:12px 0 18px;}
#programmerRestartDialog button{width:100%;margin-top:10px;}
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
#programmerDialog .programmer-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,0.9fr);align-items:start;gap:22px;}
#programmerDialog .programmer-main,#programmerDialog .programmer-pinouts{min-width:0;}
#programmerDialog .programmer-pinouts{border:1px solid color-mix(in srgb,CanvasText 17%,transparent);border-radius:12px;padding:16px;background:color-mix(in srgb,Canvas 97%,CanvasText);}
#programmerDialog .programmer-pinouts h3{margin:0 0 8px;font-size:17px;}
#programmerDialog .programmer-pinouts h4{margin:0;font-size:15px;}
#programmerDialog .programmer-pinouts [hidden]{display:none!important;}
#programmerDialog .programmer-pinouts figure{margin:12px 0;padding:10px;background:color-mix(in srgb,Canvas 95%,CanvasText);border-radius:8px;}
#programmerDialog .programmer-pinouts .image-area{display:grid;place-items:center;}
#programmerDialog .programmer-pinouts .board-photo{position:relative;width:min(100%,var(--photo-width));}
#programmerDialog .programmer-pinouts .esp-photo{--photo-width:250px;}
#programmerDialog .programmer-pinouts .pro-photo{--photo-width:370px;}
#programmerDialog .programmer-pinouts .board-photo img{display:block;width:100%;height:auto;border-radius:5px;}
#programmerDialog .programmer-pinouts .pin{--pin-color:#374151;display:inline-grid;place-items:center;box-sizing:border-box;width:20px;height:20px;flex:none;border-radius:50%;color:#fff;background:var(--pin-color);font:700 11px/1 system-ui,sans-serif;}
#programmerDialog .programmer-pinouts .board-photo .pin{position:absolute;left:var(--x);top:var(--y);transform:translate(-50%,-50%);border:1px solid #fff;box-shadow:0 0 0 1px #17232c;}
#programmerDialog .programmer-pinouts .pin.aodo{--pin-color:#b42318;}
#programmerDialog .programmer-pinouts .pin.sda{--pin-color:#1454a7;}
#programmerDialog .programmer-pinouts .pin.scl{--pin-color:#087367;}
#programmerDialog .programmer-pinouts .pin.power{--pin-color:#713cab;}
#programmerDialog .programmer-pinouts figcaption,#programmerDialog .programmer-pinouts .note{font-size:12px;line-height:1.45;margin:8px 0 0;}
#programmerDialog .programmer-pinouts table{width:100%;border-collapse:collapse;font-size:12px;line-height:1.4;}
#programmerDialog .programmer-pinouts th,#programmerDialog .programmer-pinouts td{padding:7px 5px;border-bottom:1px solid color-mix(in srgb,CanvasText 14%,transparent);text-align:left;vertical-align:middle;}
#programmerDialog .programmer-pinouts th[scope="row"]{white-space:nowrap;}
#programmerDialog .programmer-pinouts th .pin{margin-right:5px;vertical-align:middle;}
#programmerDialog .programmer-pinouts .pinout-help{margin-top:10px;font-size:12px;}
#programmerDialog .programmer-pinouts .pinout-help p{margin:6px 0;}
.advanced-programmer-switch{display:flex;align-items:center;gap:10px;margin:12px 0;cursor:pointer;font-size:13px}
.advanced-programmer-switch input{appearance:none;flex:none;width:38px;height:22px;border:1px solid #77838e;border-radius:20px;background:#66737f;position:relative;cursor:pointer;margin:0}
.advanced-programmer-switch input::after{content:"";position:absolute;width:16px;height:16px;top:2px;left:2px;border-radius:50%;background:white}
.advanced-programmer-switch input:checked{background:#1454a7;border-color:#1454a7}
.advanced-programmer-switch input:checked::after{transform:translateX(16px)}
.advanced-programmer-switch input:focus-visible{outline:2px solid currentColor;outline-offset:3px}
.advanced-programmer-switch small{display:block;font-size:11px;opacity:.8}
.advanced-programmer-only{display:none}
section:has(> .advanced-programmer-switch input:checked) .advanced-programmer-panel{display:block;margin:12px 0;padding:12px;border:1px solid color-mix(in srgb,currentColor 22%,transparent);border-radius:8px}
section:has(> .advanced-programmer-switch input:checked) tr.advanced-programmer-only{display:table-row}
.advanced-programmer-diagram{display:block;width:100%;max-width:330px;height:auto;margin:8px auto}
@media(max-width:820px){#programmerDialog .programmer-layout{grid-template-columns:minmax(0,1fr);gap:12px;}}
@media(max-width:480px){#programmerDialog .programmer-steps span{font-size:10px;}#programmerDialog .programmer-progress{padding:12px;}}
`;
document.head.append(progressStyle);
dialog.innerHTML=`<div class="flex" style="justify-content:space-between;align-items:center;gap:12px"><h2 id="programmerTitle">DIY-Programmer-Firmware</h2><button type="button" id="programmerClose">Schliessen</button></div><p class="muted small" id="programmerConnection"></p><div class="programmer-layout"><div class="programmer-main"><div class="settings-group"><label>Programmer <select id="programmerBoard"><option value="esp">ESP32-C3 SuperMini</option><option value="pro">Arduino Pro Micro</option></select></label><label id="programmerVersionLabel">Firmware <select id="programmerVersion"><option value="0.42.11" disabled>v0.42.11 · Standardpaket wird geprüft</option><option value="0.42" disabled>v0.42 · Rückfallpaket wird geprüft</option><option value="0.42.10" disabled>v0.42.10 RC1 · Smart Recovery (TEST)</option><option value="0.41.12" disabled>v0.41.12 RC4 · Stabilität (TEST)</option><option value="0.41" disabled>v0.41 · USB + Bluetooth (Standard)</option><option value="0.41.11" disabled>v0.41.11 · Elektrische Diagnose (DEV)</option><option value="0.41.10" disabled>v0.41.10 · Native PLC Performance (vollständiger Abgleich)</option><option value="0.41.9" disabled>v0.41.9 · USB + BLE Performance (DEV)</option><option value="0.41.8" disabled>v0.41.8 · GPIO4/GPIO10 Digitaltrace (TEST)</option><option value="0.41.7" disabled>v0.41.7 · R5-Stufendiagnose (TEST)</option><option value="0.41.6" disabled>v0.41.6 · R5 CRC-Protokoll (DIAGNOSE)</option><option value="0.41.5" disabled>v0.41.5 · R5 USB-Ausgabe (TEST)</option><option value="0.41.4" disabled>v0.41.4 · R5 USB-Schrittbestätigung (TEST)</option><option value="0.42.1" disabled>v0.42.1 · Separater GPIO4-Lesetrace (TEST)</option><option value="0.41.3" disabled>v0.41.3 · GPIO4-Handshake (Beta · empfohlen für Troubleshooter)</option><option value="0.42.0" disabled>v0.42.0 · GPIO4-Lesetrace (TEST – Verbindungsproblem)</option><option value="0.40" disabled>v0.40 · NVM-Blocklesung USB + Bluetooth (TEST)</option><option value="0.39" disabled>v0.39 · Schnelle RAM- und NVM-Lesung (TEST)</option><option value="0.38" disabled>v0.38 · Schnelle NVM-Blocklesung (TEST)</option><option value="0.37" disabled>v0.37 · Bluetooth Performance (TEST)</option><option value="0.36" disabled>v0.36 · USB + Bluetooth (Rückfallversion)</option><option value="0.35" disabled>v0.35 · Bluetooth · langer Name / ohne PIN (BETA)</option><option value="0.34" disabled>v0.34 · Bluetooth-Name und PIN (BETA)</option><option value="0.33" disabled>v0.33 · Bluetooth-Suche verbessert (BETA)</option><option value="0.32" disabled>v0.32 · USB + Bluetooth (BETA · Verfügbarkeit wird geprüft)</option><option value="0.31" disabled>v0.31 · Rückfallversion (Verfügbarkeit wird geprüft)</option><option value="0.30" disabled>v0.30 · Erstabgleich (Build ausstehend)</option><option value="0.29" disabled>v0.29 · Build noch nicht verfügbar</option><option value="0.28" selected>v0.28 · Rückfallversion</option><option value="0.24">v0.24 · Rückfallversion</option><option value="0.27">v0.27 · Normaler PLC-Kaltstart (Test)</option><option value="0.26">v0.26 · Kaltstartdiagnose (Test)</option><option value="0.25">v0.25 · PLC Diagnostic Lab (Test)</option><option value="0.21">v0.21 · Adaptiver One-Wire-Start + Recovery</option><option value="0.23">v0.23 · Testfirmware + PLC-Diagnose</option><option value="0.20">v0.20 · Standard + SSC Recovery</option><option value="0.17">v0.17 · Ältere Version</option><option value="0.16">v0.16 · One-Wire-Test</option><option value="0.14">v0.14 · Rückfallversion</option></select></label><label id="programmerClockLabel" hidden>Ausführung <select id="programmerClock"><option value="">Bitte wählen</option><option value="16">5 V / 16 MHz</option><option value="8">3,3 V / 8 MHz</option></select></label><p class="small muted">Nur Firmware des DIY-Adapters. Keine Sensor-NVM-Programmierung. Abgleichdaten vorher sichern, Sensor möglichst abstecken. USB beim Flashen nicht entfernen. V0.42 ist der vorgesehene Standard nach bestätigter Paketprüfung; v0.41 bleibt Rückfallversion. V0.41.3, V0.42.0 und V0.42.1 nur gezielt am Prüfplatz testen; V0.42.0 mit gemeldetem PLC-Verbindungsproblem. GPIO4-Fehlertrace nur über USB bei normalen Lesezugriffen. Firmware noch nicht vollständig hardwarevalidiert.</p><label class="toggle"><input type="checkbox" id="programmerConfirm"><span>Ich habe den richtigen Programmer gewählt und alle Abgleichdaten gesichert.</span></label><div class="flex" style="gap:8px;flex-wrap:wrap"><button type="button" id="programmerStart" class="primary">Firmware installieren</button><button type="button" id="programmerBoot" hidden>Bootloader auswählen</button><button type="button" id="programmerCancelBoot" hidden>Abbrechen</button></div></div><section id="programmerProgress" class="programmer-progress" aria-label="Firmware-Fortschritt"><div class="programmer-progress-head"><strong id="programmerPhase">Bereit zur Installation</strong><span id="programmerPercent"></span></div><div class="programmer-steps" aria-label="Ablaufschritte"><span>Vorbereiten</span><span>Installieren</span><span>Neustart</span><span>Verbinden</span><span>Prüfen</span></div><progress id="programmerBar" max="100" value="0" aria-label="Fortschritt des aktuellen Schritts"></progress><p id="programmerStatus" role="status" aria-live="polite">Bereit.</p></section><details><summary>Manuelle Installation</summary><p class="small">Bei einem neuen Bootloader-Port kann ein Browser-Auswahldialog erforderlich sein.</p><p class="small" id="programmerStandalone">Nur ohne offene USB-Verbindung im Kalibrierassistenten: <a href="firmware-update.html" target="_blank" rel="noopener">Standalone-Installer</a>.</p></details></div><aside class="programmer-pinouts" aria-labelledby="programmerPinoutTitle"><h3 id="programmerPinoutTitle">Anschlussplan &amp; Pinout</h3><section id="programmerPinoutEsp"><h4>ESP32-C3 SuperMini</h4><p class="note">Kommunikationslogger: direkte GPIO4-Aufzeichnung ohne zusätzliche Verdrahtung. <a href="plc-signal-logger.html" target="_blank" rel="noopener noreferrer">Kommunikationsanalyse öffnen</a> · <a href="firmware-update.html#esp413Release" target="_blank" rel="noopener noreferrer">V0.41.3 Vergleichstest</a>.</p><figure>
      <div class="image-area">
        <div class="board-photo esp-photo">
          <img src="assets/boards/esp32-c3-supermini.png" width="464" height="388" alt="ESP32-C3 SuperMini von oben, USB-C-Anschluss oben">
          <span class="pin aodo" style="--x:75.3%;--y:41.3%" aria-hidden="true">1</span>
          <span class="pin sda" style="--x:24.1%;--y:22%" aria-hidden="true">2</span>
          <span class="pin scl" style="--x:24.1%;--y:31.8%" aria-hidden="true">3</span>
          <span class="pin power" style="--x:24.1%;--y:61.1%" aria-hidden="true">4</span>
          <span class="pin" style="--x:75.3%;--y:22%" aria-hidden="true">5</span>
        </div>
      </div>
      <figcaption>USB-C oben. Die Nummern kennzeichnen die Anschlüsse in der Tabelle.</figcaption>
    </figure>
<table aria-label="Anschlüsse ESP32-C3 SuperMini">
      <thead><tr><th scope="col">ESP32-C3</th><th scope="col">Elmos E703.11</th></tr></thead>
      <tbody>
        <tr><th scope="row"><span class="pin aodo" aria-hidden="true">1</span>GPIO4</th><td>AODO (Pin 14) · One-Wire</td></tr>
        <tr><th scope="row"><span class="pin sda" aria-hidden="true">2</span>GPIO6</th><td>SDA (Pin 11) · I²C</td></tr>
        <tr><th scope="row"><span class="pin scl" aria-hidden="true">3</span>GPIO7</th><td>SCL (Pin 10) · I²C</td></tr>
        <tr><th scope="row"><span class="pin power" aria-hidden="true">4</span>GPIO10</th><td>Optional: Enable am Lastschalter für Sensor-VDD</td></tr>
        <tr><th scope="row"><span class="pin " aria-hidden="true">5</span>GND</th><td>Sensor-GND</td></tr>
        
      </tbody>
    </table>
<p class="note">Sensorversorgung und Signalpegel: 3,3 V. Bei I²C-Auswahl über NCS/SA0 den Sensor-Pin 9 mit GND verbinden.</p><div class="pinout-help"><a href="docs/ESP32_C3_PLC_TEST.md" target="_blank" rel="noopener">Ausführliche Anschlussanleitung</a></div></section><section id="programmerPinoutPro" hidden><h4>Arduino Pro Micro</h4><figure>
      <div class="image-area">
        <div class="board-photo pro-photo">
          <img src="assets/boards/pro-micro.png" width="679" height="349" alt="Pro Micro von oben, USB-Anschluss links">
          <span class="pin aodo" style="--x:60.2%;--y:92%" aria-hidden="true">1</span>
          <span class="pin sda" style="--x:45.7%;--y:92%" aria-hidden="true">2</span>
          <span class="pin scl" style="--x:53%;--y:92%" aria-hidden="true">3</span>
          <span class="pin power" style="--x:82%;--y:92%" aria-hidden="true">4</span>
          <span class="pin" style="--x:38.3%;--y:92%" aria-hidden="true">5</span>
        </div>
      </div>
      <figcaption>USB links. Die Nummern kennzeichnen die Anschlüsse in der Tabelle.</figcaption>
    </figure>
<table aria-label="Anschlüsse Pro Micro">
      <thead><tr><th scope="col">Pro Micro</th><th scope="col">Elmos E703.11</th></tr></thead>
      <tbody>
        <tr><th scope="row"><span class="pin aodo" aria-hidden="true">1</span>D4</th><td>AODO (Pin 14) · One-Wire</td></tr>
        <tr><th scope="row"><span class="pin sda" aria-hidden="true">2</span>D2</th><td>SDA (Pin 11) · I²C</td></tr>
        <tr><th scope="row"><span class="pin scl" aria-hidden="true">3</span>D3</th><td>SCL (Pin 10) · I²C</td></tr>
        <tr><th scope="row"><span class="pin power" aria-hidden="true">4</span>D7</th><td>Optional: Enable am Lastschalter für Sensor-VDD</td></tr>
        <tr><th scope="row"><span class="pin " aria-hidden="true">5</span>GND</th><td>Sensor-GND</td></tr>
      </tbody>
    </table>
<p class="note">Sensorversorgung und Signalpegel passend zur Pro-Micro-Version: 3,3 V (8 MHz) oder 5 V (16 MHz).</p><div class="pinout-help"><a href="docs/PRO_MICRO_PLC_TEST.md" target="_blank" rel="noopener">Ausführliche Anschlussanleitung</a></div></section><div class="pinout-help"><p><strong>One-Wire:</strong> AODO und gemeinsame Masse anschliessen; Sensor passend versorgen.</p><p><strong>I²C:</strong> SDA, SCL und gemeinsame Masse anschliessen. Für dauerhaftes Speichern muss der Sensor nach dem Einschalten direkt über I²C antworten. Sensor-VDD bei Bedarf über einen Lastschalter schalten. Der Enable-Pin ist kein direkter Versorgungsanschluss.</p></div></aside></div>`;
document.body.append(dialog);
const restartDialog=document.createElement('dialog');
restartDialog.id='programmerRestartDialog';
restartDialog.setAttribute('aria-labelledby','programmerRestartTitle');
restartDialog.setAttribute('aria-describedby','programmerRestartDescription');
restartDialog.innerHTML='<h2 id="programmerRestartTitle">USB-Kabel ab- und wieder anstecken</h2><p id="programmerRestartDescription"><strong>Firmware wurde geschrieben.</strong> Der Programmer antwortet nach dem Neustart noch nicht. Ein physischer USB-Neustart ist nötig.</p><ol><li>USB-Kabel am Programmer abziehen.</li><li>Kurz warten und wieder einstecken.</li><li>Danach unten bestätigen und im Kalibrierassistenten verbinden.</li></ol><p><strong>Kein erneutes Flashen nötig.</strong> Die Firmware-Version ist noch nicht bestätigt.</p><button type="button" class="primary" id="programmerRestartDone" autofocus>USB wieder eingesteckt – weiter</button>';
document.body.append(restartDialog);
restartDialog.addEventListener('cancel',e=>e.preventDefault());
$('programmerRestartDone').addEventListener('click',()=>{
 restartDialog.close();
 if(dialog.open)dialog.close();
});
function showRestartPrompt(){if(!restartDialog.open)restartDialog.showModal();}
const status=$('programmerStatus'), board=$('programmerBoard'),version=$('programmerVersion'),clock=$('programmerClock'),confirm=$('programmerConfirm'),start=$('programmerStart');
let busy=false,phase=0;
const phaseNames=['Bereit zur Installation','Vorbereitung','Firmware installieren','Programmer neu starten','USB-Verbindung wiederherstellen','Firmware-Version prüfen'];
const progressPanel=$('programmerProgress'),bar=$('programmerBar'),steps=[...progressPanel.querySelectorAll('.programmer-steps span')];
function report(message,{phase:next,percent=null,complete=false,result=''}={}){
 if(next!==undefined)phase=Math.max(phase,next);
 if(status.textContent!==message)status.textContent=message;
 progressPanel.dataset.result=complete?'success':result;
 const title=complete?'Installation abgeschlossen':result==='error'?'Installation nicht bestätigt':result==='warn'?(phase?'USB-Kabel ab- und wieder anstecken':'Hinweis vor der Installation'):phase?'Schritt '+phase+'/5 · '+phaseNames[phase]:phaseNames[0];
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
 const host=api(),info=host?.info();
 $('programmerConnection').textContent=!host?'Firmware-Schnittstelle nicht geladen · App vollständig neu laden.':info?.port?
  (info.board||(info.usbFamily==='esp'?'ESP32-C3 USB erkannt':info.usbFamily==='pro'?'Pro Micro USB erkannt':'USB-Port offen'))+' · '+(info.board?'vorhandener COM-Port wird übernommen':'Erstinstallation möglich – vorhandener COM-Port wird übernommen'):
  'Kein USB-Port verbunden · einmalige Auswahl beim Start.';
 const reason=host?.eligibility(board.value)||(!host?'Firmware-Schnittstelle fehlt. Bestehende Verbindung wird nicht getrennt. App vollständig neu laden.':'');
 $('programmerVersionLabel').hidden=board.value!=='esp';$('programmerClockLabel').hidden=board.value!=='pro';
 $('programmerPinoutEsp').hidden=board.value!=='esp';
 $('programmerPinoutPro').hidden=board.value!=='pro';
 $('programmerStandalone').hidden=!!info?.port||busy;
  $('programmerClose').disabled=busy;
 for(const el of [board,version,clock,confirm])el.disabled=busy;
 start.disabled=busy||!!reason||!confirm.checked||(board.value==='esp'&&version.selectedOptions[0]?.disabled)||(board.value==='pro'&&!clock.value);
 if(!busy&&phase===0){
  if(reason)report(reason,{result:'warn'});
  else if(info?.port&&!info.board&&info.usbFamily===board.value)report('Board per USB erkannt. Eine vorhandene ELMOS-Firmware ist für die Erstinstallation nicht erforderlich.');
  else report('Bereit.');
 }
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
let versionCheck=0;
async function refreshEspDefault(){
 const ticket=++versionCheck,previous=version.value;
 const requestStable=window.ELMOS_STABLE_REQUESTED===true;window.ELMOS_STABLE_REQUESTED=false;
 const stableOption=version.querySelector('option[value="0.42"]');stableOption.disabled=true;
 const stableCheck=espReleaseAvailable('0.42');
 const smart2Option=version.querySelector('option[value="0.42.11"]');smart2Option.disabled=true;
 const smart2Check=espReleaseAvailable('0.42.11').then(ready=>{if(ticket===versionCheck&&dialog.open&&!busy){smart2Option.disabled=!ready;smart2Option.textContent=ready?'v0.42.11 · Smart Recovery + USB-Abbruch (Standard)':'v0.42.11 RC2 · Paket nicht bestätigt';refresh();}return ready;});
 const smartOption=version.querySelector('option[value="0.42.10"]');smartOption.disabled=true;
 const smartCheck=espReleaseAvailable('0.42.10').then(ready=>{if(ticket===versionCheck&&dialog.open&&!busy){smartOption.disabled=!ready;smartOption.textContent=ready?'v0.42.10 RC1 · Smart Recovery (TEST)':'v0.42.10 RC1 · Paket nicht bestätigt';refresh();}return ready;});
 const rc4Option=version.querySelector('option[value="0.41.12"]');rc4Option.disabled=true;
 const rc4Check=espReleaseAvailable('0.41.12').then(ready=>{if(ticket===versionCheck&&dialog.open&&!busy){rc4Option.disabled=!ready;rc4Option.textContent=ready?'v0.41.12 RC4 · Stabilität (TEST)':'v0.41.12 RC4 · Paket nicht bestätigt';refresh();}return ready;});
 const electricOption=version.querySelector('option[value="0.41.11"]');
 electricOption.disabled=true;electricOption.textContent='v0.41.11 · Paket wird geprüft';
 const electricCheck=espReleaseAvailable('0.41.11').then(ready=>{if(ticket===versionCheck&&dialog.open&&!busy){electricOption.disabled=!ready;electricOption.textContent=ready?'v0.41.11 · Elektrische Diagnose (DEV)':'v0.41.11 · Paket nicht bestätigt';refresh();}return ready;});
 const nativeOption=version.querySelector('option[value="0.41.10"]');
 nativeOption.disabled=true;nativeOption.textContent='v0.41.10 · Paket wird geprüft';
 const nativeCheck=espReleaseAvailable('0.41.10').then(ready=>{if(ticket===versionCheck&&dialog.open&&!busy){nativeOption.disabled=!ready;nativeOption.textContent=ready?'v0.41.10 · Native PLC Performance (vollständiger Abgleich)':'v0.41.10 · Paket nicht bestätigt';refresh();}return ready;});
 const performanceOption=version.querySelector('option[value="0.41.9"]');
 performanceOption.textContent='v0.41.9 · Paket wird geprüft';
 const performanceCheck=espReleaseAvailable('0.41.9').then(ready=>{
  if(ticket===versionCheck&&dialog.open&&!busy){performanceOption.disabled=!ready;performanceOption.textContent=ready?'v0.41.9 · USB + BLE Performance (DEV)':'v0.41.9 · '+(performanceAvailabilityError||'Paket nicht bestätigt');refresh();}
  return ready;
 });
 const [ready,firstReady,oneWireReady,bleReady,ble33Ready,ble34Ready,ble35Ready,ble36Ready,ble37Ready,ble38Ready,ble39Ready,ble40Ready,ble41Ready,trace420Ready,trace413Ready,trace421Ready,r5PacedReady,r5DrainReady,r5RecordsReady,r5TraceReady,powerScopeReady,performanceReady,nativeReady,electricReady,rc4Ready,stableReady,smartReady,smart2Ready]=await Promise.all([espReleaseAvailable(),espReleaseAvailable('0.30'),espReleaseAvailable('0.31'),espReleaseAvailable('0.32'),espReleaseAvailable('0.33'),espReleaseAvailable('0.34'),espReleaseAvailable('0.35'),espReleaseAvailable('0.36'),espReleaseAvailable('0.37'),espReleaseAvailable('0.38'),espReleaseAvailable('0.39'),espReleaseAvailable('0.40'),espReleaseAvailable('0.41'),espReleaseAvailable('0.42.0'),espReleaseAvailable('0.41.3'),espReleaseAvailable('0.42.1'),espReleaseAvailable('0.41.4'),espReleaseAvailable('0.41.5'),espReleaseAvailable('0.41.6'),espReleaseAvailable('0.41.7'),espReleaseAvailable('0.41.8'),performanceCheck,nativeCheck,electricCheck,rc4Check,stableCheck,smartCheck,smart2Check]);
 if(ticket!==versionCheck||busy||!dialog.open)return;
 const next=version.querySelector('option[value="0.29"]'),old=version.querySelector('option[value="0.28"]'),first=version.querySelector('option[value="0.30"]');
 const oneWire=version.querySelector('option[value="0.31"]');
 const performance=version.querySelector('option[value="0.41.9"]');performance.disabled=!performanceReady;performance.textContent=performanceReady?'v0.41.9 · USB + BLE Performance (DEV)':'v0.41.9 · '+(performanceAvailabilityError||'Paket nicht bestätigt');
 const powerScope=version.querySelector('option[value="0.41.8"]');powerScope.disabled=!powerScopeReady;powerScope.textContent=powerScopeReady?'v0.41.8 · GPIO4/GPIO10 Digitaltrace (TEST)':'v0.41.8 · Build / Veröffentlichung ausstehend';
 const r5Trace=version.querySelector('option[value="0.41.7"]');r5Trace.disabled=!r5TraceReady;r5Trace.textContent=r5TraceReady?'v0.41.7 · R5-Stufendiagnose (TEST)':'v0.41.7 · Build / Veröffentlichung ausstehend';
 const records=version.querySelector('option[value="0.41.6"]');records.disabled=!r5RecordsReady;records.textContent=r5RecordsReady?'v0.41.6 · R5 CRC-Protokoll (DIAGNOSE)':'v0.41.6 · Build / Veröffentlichung ausstehend';
 const drain=version.querySelector('option[value="0.41.5"]');drain.disabled=!r5DrainReady;drain.textContent=r5DrainReady?'v0.41.5 · R5 USB-Ausgabe (TEST)':'v0.41.5 · Build / Veröffentlichung ausstehend';
 const paced=version.querySelector('option[value="0.41.4"]');paced.disabled=!r5PacedReady;paced.textContent=r5PacedReady?'v0.41.4 · R5 USB-Schrittbestätigung (TEST)':'v0.41.4 · Build / Veröffentlichung ausstehend';
 const trace421=version.querySelector('option[value="0.42.1"]');trace421.disabled=!trace421Ready;trace421.textContent=trace421Ready?'v0.42.1 · Separater GPIO4-Lesetrace (TEST)':'v0.42.1 · Build / Veröffentlichung ausstehend';
 const trace420=version.querySelector('option[value="0.42.0"]');trace420.disabled=!trace420Ready;trace420.textContent=trace420Ready?'v0.42.0 · GPIO4-Lesetrace (TEST – Verbindungsproblem)':'v0.42.0 · Veröffentlichung wird geprüft';
 const trace413=version.querySelector('option[value="0.41.3"]');trace413.disabled=!trace413Ready;trace413.textContent=trace413Ready?'v0.41.3 · GPIO4-Handshake (TEST)':'v0.41.3 · Veröffentlichung wird geprüft';
 const ble41=version.querySelector('option[value="0.41"]');ble41.disabled=!ble41Ready;ble41.textContent=ble41Ready?'v0.41 · USB + Bluetooth (Standard)':'v0.41 · Veröffentlichung wird geprüft';
 const ble40=version.querySelector('option[value="0.40"]');ble40.disabled=!ble40Ready;ble40.textContent=ble40Ready?'v0.40 · NVM-Blocklesung USB + Bluetooth (TEST)':'v0.40 · Test-Build ausstehend';
 const ble39=version.querySelector('option[value="0.39"]');ble39.disabled=!ble39Ready;ble39.textContent=ble39Ready?'v0.39 · Schnelle RAM- und NVM-Lesung (TEST)':'v0.39 · Test-Build ausstehend';
 const ble38=version.querySelector('option[value="0.38"]');ble38.disabled=!ble38Ready;ble38.textContent=ble38Ready?'v0.38 · Schnelle NVM-Blocklesung (TEST)':'v0.38 · Test-Build ausstehend';
 const ble37=version.querySelector('option[value="0.37"]');ble37.disabled=!ble37Ready;ble37.textContent=ble37Ready?'v0.37 · Bluetooth Performance (TEST)':'v0.37 · Test-Build ausstehend';
 const ble36=version.querySelector('option[value="0.36"]');ble36.disabled=!ble36Ready;ble36.textContent=ble36Ready?'v0.36 · USB + Bluetooth (Rückfallversion)':'v0.36 · Build ausstehend';
 const ble35=version.querySelector('option[value="0.35"]');ble35.disabled=!ble35Ready;ble35.textContent=ble35Ready?'v0.35 · Bluetooth · langer Name / ohne PIN (BETA)':'v0.35 · BETA Build ausstehend';
 const ble34=version.querySelector('option[value="0.34"]');ble34.disabled=!ble34Ready;ble34.textContent=ble34Ready?'v0.34 · Bluetooth-Name und PIN (BETA)':'v0.34 · BETA Build ausstehend';
 const ble33=version.querySelector('option[value="0.33"]');ble33.disabled=!ble33Ready;ble33.textContent=ble33Ready?'v0.33 · Bluetooth-Suche verbessert (BETA)':'v0.33 · BETA Build ausstehend';
 const ble=version.querySelector('option[value="0.32"]');
 ble.disabled=!bleReady;ble.textContent=bleReady?'v0.32 · USB + Bluetooth (BETA)':'v0.32 · BETA noch nicht verfügbar';
 const standard=smart2Ready?'0.42.11':stableReady?'0.42':ble41Ready?'0.41':ble36Ready?'0.36':oneWireReady?'0.31':ready?'0.29':'0.28';
 stableOption.disabled=!stableReady;stableOption.textContent=stableReady?(smart2Ready?'v0.42 · USB + Bluetooth (Rückfallversion)':'v0.42 · USB + Bluetooth (Standard)'):'v0.42 · Paket noch nicht bestätigt';
 if((smart2Ready||stableReady)&&ble41Ready)ble41.textContent='v0.41 · USB + Bluetooth (Rückfallversion)';
 if(standard==='0.36')ble36.textContent='v0.36 · USB + Bluetooth (Standard)';
 oneWire.disabled=!oneWireReady;oneWire.textContent=oneWireReady?((ble41Ready||ble36Ready)?'v0.31 · Rückfallversion (USB)':'v0.31 · Standard (One-Wire-Kaltstart)'):'v0.31 · Build noch nicht verfügbar';
 first.disabled=!firstReady;first.textContent=firstReady?'v0.30 · Erstabgleich (Hardwaretest)':'v0.30 · Build noch nicht verfügbar';
 next.disabled=!ready;next.textContent=ready?((ble41Ready||ble36Ready||oneWireReady)?'v0.29 · Rückfallversion (Hardwaretest)':'v0.29 · Standard (Hardwaretest)'):'v0.29 · Build noch nicht verfügbar';
 old.textContent=standard==='0.28'?'v0.28 · Standard':'v0.28 · Rückfallversion';
 if(board.value==='esp'&&requestStable&&smart2Ready&&version.value===previous)version.value='0.42.11';
 else if(version.selectedOptions[0]?.disabled||(board.value==='esp'&&version.value===previous))version.value=standard;
 refresh();
}
$('programmerOpen')?.addEventListener('click',()=>{
 const info=api()?.info();
 if(info?.usbFamily==='pro'||info?.board==='Arduino Pro Micro')board.value='pro';else board.value='esp';
 confirm.checked=false;resetProgress();refresh();if(!dialog.open){dialog.showModal();api()?.setViewOpen?.(true);}
 void refreshEspDefault();
});
for(const el of [board,version,clock,confirm])el.addEventListener('change',()=>{resetProgress();refresh()});
// Refresh eligibility after an already-running sensor probe finishes, or a
// USB device is attached/removed while the dialog is idle.
const refreshIdle=()=>{if(dialog.open&&!busy)refresh()};
setInterval(refreshIdle,500);
navigator.serial?.addEventListener('connect',refreshIdle);
navigator.serial?.addEventListener('disconnect',refreshIdle);
dialog.addEventListener('close',()=>api()?.setViewOpen?.(false));
$('programmerClose').addEventListener('click',()=>{if(!busy)dialog.close()});
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
dialog.addEventListener('click',e=>{if(e.target===dialog&&!busy){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
start.addEventListener('click',async()=>{
 if(busy||start.disabled)return;
 const host=api(),family=board.value,v=family==='esp'?version.value:'0.29',mhz=clock.value;
 if(!host){report('Firmware-Schnittstelle nicht geladen. Kein Flash-Schreiben.',{result:'error'});return;}
 if(family==='esp'&&v==='0.42'&&!window.confirm('Firmware v0.42 auf RC4-Basis (Rückfallversion). Sensor vor dem Flashen abstecken. Vollständige Hardware-, BLE- und NVM-Regressionsfreigabe noch nicht dokumentiert. Fortfahren?'))return;
 if(family==='esp'&&v==='0.42.11'&&!window.confirm('Empfohlene Standardfirmware v0.42.11 mit Smart Recovery und USB-Suchabbruch. Sensor vor dem Flashen abstecken. Vollständige BLE- und NVM-Regressionsabnahme noch offen. Fortfahren?'))return;
 if(family==='esp'&&v==='0.42.10'&&!window.confirm('Smart Recovery RC: Hardwarefreigabe offen. Sensor vor dem Flashen abstecken. Nur am Prüfplatz testen. Fortfahren?'))return;
 if(family==='esp'&&v==='0.41.12'&&!window.confirm('RC4-Testfirmware: Hardware- und Bluetooth-Freigabe noch offen. Sensor vor dem Flashen abstecken; nur am Prüfplatz testen. Fortfahren?'))return;
 if(family==='esp'&&v==='0.41.11'&&!window.confirm('Diagnose-Firmware v0.41.11. Sensor vor dem Flashen abstecken. Nur am Prüfplatz testen. Fortfahren?'))return;
 if(family==='esp'&&v==='0.41.10'&&!window.confirm('Native PLC Performance-Firmware v0.41.10: vollständiger DEV-Abgleich inklusive NVM-Programmierung. Sensor vor dem Flashen abstecken. Fortfahren?'))return;
 if(family==='esp'&&v==='0.41.9'&&!window.confirm('Performance-Testfirmware v0.41.9. Sensor vor dem Flashen abstecken. Die Kalibrierlogik bleibt im Webportal. Nur am Prüfplatz testen. Fortfahren?'))return;
 if(family==='esp'&&['0.41.4','0.41.5','0.41.6','0.41.7','0.41.8'].includes(v)&&!window.confirm('Experimentelle R5-Testfirmware. Sensor vor dem Flashen abstecken. Nur am Prüfplatz und vorerst ohne NVM-Reparatur testen. Fortfahren?'))return;
 if(family==='esp'&&['0.32','0.33','0.34','0.35','0.36','0.37','0.38','0.39','0.40'].includes(v)&&!window.confirm('Diese Bluetooth-Firmware ist noch nicht vollständig hardwarevalidiert. Sensor abstecken; nur am Prüfplatz verwenden. Fortfahren?'))return;
 const error=host?.eligibility(family);if(error){report(error,{result:'error'});return;}
 let needsUsbRestart=false;
 busy=true;phase=0;report('USB-Port und Firmware-Auswahl werden vorbereitet',{phase:1});refresh();
 try{
  // Request permission directly from the user gesture only when necessary.
  const port=host.info().port||await navigator.serial.requestPort({filters:family==='esp'?espFilters:[...runtimeFilters,...bootFilters]});
  report('Firmware-Dateien werden vorbereitet · bestehende Verbindung bleibt bis zur Übergabe offen',{phase:1});
  const install=family==='esp'?await prepareEsp(v):await preparePro(mhz,requestBoot);
  const result=await host.run({board:family,port,version:v,report,install:p=>install(p,report)});
  if(!result.connected){
   needsUsbRestart=true;
   report('Firmware geschrieben. USB-Kabel am Programmer abziehen, kurz warten und wieder einstecken. Anschliessend dieses Fenster schliessen und den Programmer im Kalibrierassistenten verbinden. Kein erneutes Flashen nötig. Die Firmware-Versionsprüfung steht noch aus.',{result:'warn'});
  }
 }catch(e){report('Programmer: '+(e.message||e),{result:'error'});}
 finally{busy=false;confirm.checked=false;refresh();if(needsUsbRestart)showRestartPrompt();}
});
