'use strict';
const {app,BrowserWindow,session,dialog,shell,Menu,powerSaveBlocker,ipcMain}=require('electron');
const path=require('node:path'),fs=require('node:fs');
const {start,ORIGIN}=require('./server.cjs');
const updates=require('./updates.cjs');
const {createArchiveStorage}=require('./archive-storage.cjs');
const ONLINE='https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/';
const smoke=process.argv.includes('--desktop-smoke');
if(smoke){
 const profile=process.env.DESKTOP_SMOKE_PROFILE||fs.mkdtempSync(path.join(app.getPath('temp'),'elmos-smoke-'));
 app.setPath('userData',profile);
}
if(smoke)setTimeout(()=>{console.error('Desktop smoke timed out');app.exit(1);},45000).unref();
let main,server,blocker,info;
const trusted=url=>{try{return new URL(url).origin===ORIGIN;}catch{return false;}};
// Chromium exposes Web Bluetooth on Linux as an experimental Blink feature.
// Enable only this API, not the entire experimental web platform; permission and origin checks remain unchanged.
const webPreferences={contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false,spellcheck:false,...(process.platform==='linux'?{enableBlinkFeatures:'WebBluetooth'}:{})};
function externalFor(url){
 try{
  const u=new URL(url);
  if(trusted(url)&&((/^\/dev(?:\/|$)/.test(u.pathname)&&u.pathname!=='/dev/cts-fast-diagnostic.html')||u.pathname==='/feedback.html'))return ONLINE+u.pathname.slice(1)+u.search+u.hash;
  if(!trusted(url)&&u.protocol==='https:')return u.href;
 }catch{}
 return null;
}
function openExternal(url,owner){
 const target=externalFor(url);if(!target)return;
 dialog.showMessageBox(owner||main,{type:'question',buttons:['Abbrechen','Im Browser öffnen'],defaultId:0,cancelId:0,message:'Externe Webseite öffnen?',detail:target}).then(r=>{if(r.response===1)return shell.openExternal(target);}).catch(()=>{});
}
function isLocalPage(url){return trusted(url)&&!externalFor(url);}
function configureContents(wc){
 wc.on('will-navigate',(e,url)=>{if(!isLocalPage(url)&&url!=='about:blank'){e.preventDefault();openExternal(url,BrowserWindow.fromWebContents(wc));}});
 wc.on('will-redirect',(e,url)=>{if(!isLocalPage(url))e.preventDefault();});
 wc.setWindowOpenHandler(({url})=>{
  if(isLocalPage(url)||url==='about:blank')return {action:'allow',overrideBrowserWindowOptions:{autoHideMenuBar:true,webPreferences:{...webPreferences}}};
  openExternal(url,BrowserWindow.fromWebContents(wc));return {action:'deny'};
 });
 wc.on('will-attach-webview',e=>e.preventDefault());
 // Wait for scan results and require explicit device selection.
 let scan=null;
 const finish=id=>{const q=scan;scan=null;if(!q)return;clearTimeout(q.timer);try{q.callback(id);}catch{}};
 const schedule=ms=>{if(scan){clearTimeout(scan.timer);scan.timer=setTimeout(()=>void showDevices(),ms);}};
 async function showDevices(){
  const q=scan;if(!q||q.showing)return;
  if(wc.isDestroyed()||!trusted(wc.getURL()))return finish('');
  const list=q.devices;
  if(!list.length&&Date.now()-q.started<10000)return schedule(500);
  q.showing=true;
  try{
   const answer=await dialog.showMessageBox(BrowserWindow.fromWebContents(wc)||main,{type:'question',title:'ELMOS · Bluetooth',
    message:list.length?'Bluetooth-Programmer auswählen':'Keine Bluetooth-Geräte gefunden',
    detail:'ESP32 einschalten und Bluetooth am Computer aktivieren. Bei Bedarf erneut suchen.',
    buttons:['Abbrechen','Erneut suchen',...list.map(d=>(d.deviceName||'Unbenanntes Gerät')+' · '+d.deviceId.slice(-8))],
    defaultId:0,cancelId:0,noLink:true});
   if(scan!==q)return;
   q.showing=false;
   if(answer.response===0)return finish('');
   if(answer.response===1){q.started=Date.now();return schedule(2000);}
   const chosen=list[answer.response-2];
   if(chosen&&q.devices.some(d=>d.deviceId===chosen.deviceId)&&!wc.isDestroyed()&&trusted(wc.getURL()))return finish(chosen.deviceId);
   q.started=Date.now();schedule(1000);
  }catch{if(scan===q)finish('');}
 }
 wc.on('select-bluetooth-device',(event,devices,callback)=>{
  event.preventDefault();
  if(!trusted(wc.getURL())||smoke){callback('');return;}
  const list=devices.filter(d=>typeof d.deviceId==='string'&&d.deviceId);
  if(scan){scan.devices=list;scan.callback=callback;return;}
  scan={devices:list,callback,started:Date.now(),showing:false,timer:null};
  schedule(2000);
 });
 wc.on('destroyed',()=>finish(''));
 wc.on('did-start-navigation',(_event,_url,isInPlace,isMainFrame)=>{if(isMainFrame&&!isInPlace)finish('');});
}
// Fixed, isolated PIN entry dialog; no remote HTML or persisted PIN.
async function requestBluetoothPin(owner){
 const win=new BrowserWindow({parent:owner,modal:true,width:420,height:260,resizable:false,
  autoHideMenuBar:true,webPreferences:{...webPreferences,session:owner.webContents.session}});
 const html='<!doctype html><meta charset="utf-8"><title>ELMOS · Bluetooth-PIN</title><style>body{font:16px system-ui;padding:16px}input,button{font:inherit;padding:8px;margin:4px}</style><h3>Bluetooth-PIN eingeben</h3><form><input id="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autofocus aria-label="Sechsstellige PIN"><button>Verbinden</button></form><button id="cancel">Abbrechen</button><script>document.querySelector("form").onsubmit=e=>{e.preventDefault();window.result=document.getElementById("pin").value;};document.getElementById("cancel").onclick=()=>{window.result="";};</script>';
 try{
  await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
  const deadline=Date.now()+60000;
  while(!win.isDestroyed()&&Date.now()<deadline){
   const pin=await win.webContents.executeJavaScript('window.result ?? null');
   if(pin!==null)return /^\d{6}$/.test(pin)?pin:null;
   await new Promise(r=>setTimeout(r,200));
  }
 }catch{}finally{if(!win.isDestroyed())win.destroy();}
 return null;
}
function configureSession(s){
 const localRequest=(wc,origin,d)=>!!wc&&!wc.isDestroyed()&&trusted(wc.getURL())&&trusted(origin||d?.requestingUrl||d?.securityOrigin||wc.getURL());
 s.setPermissionCheckHandler((wc,p,origin,d)=>localRequest(wc,origin,d)&&((['serial','bluetooth','bluetoothScanning'].includes(p)&&d?.isMainFrame!==false)||p==='clipboard-sanitized-write'));
 s.setPermissionRequestHandler((wc,p,callback,d)=>{
  if(!localRequest(wc,d?.requestingUrl||d?.securityOrigin,d))return callback(false);
  if(['serial','bluetooth','bluetoothScanning'].includes(p))return callback(d?.isMainFrame!==false);
  if(p==='clipboard-sanitized-write')return callback(true);
  if(p==='fileSystem')return dialog.showMessageBox(BrowserWindow.fromWebContents(wc)||main,{type:'question',buttons:['Ablehnen','Erlauben'],defaultId:0,cancelId:0,message:'Zugriff auf die ausgewählte Datei oder den Ordner erlauben?',detail:d?.filePath||'Lokaler Datei- oder Ordnerzugriff'}).then(r=>callback(r.response===1),()=>callback(false));
  callback(false);
 });
 s.on('select-serial-port',(event,ports,wc,callback)=>{
  event.preventDefault();
  if(!trusted(wc.getURL())||!ports.length){callback('');if(!ports.length&&!smoke)dialog.showMessageBox(BrowserWindow.fromWebContents(wc)||main,{message:'Keine verfügbaren seriellen Anschlüsse gefunden.',detail:'USB-Kabel, Treiber und andere Programme prüfen.',type:'info'}).catch(()=>{});return;}
  const buttons=['Abbrechen',...ports.map(p=>[p.displayName||p.portName||'Serieller Anschluss',p.vendorId&&p.productId?'USB '+p.vendorId+':'+p.productId:'',p.serialNumber||''].filter(Boolean).join(' · '))];
  dialog.showMessageBox(BrowserWindow.fromWebContents(wc)||main,{type:'question',message:'Seriellen Anschluss auswählen',buttons,defaultId:0,cancelId:0,noLink:true}).then(r=>callback(r.response>0?ports[r.response-1]?.portId||'':''),()=>callback(''));
 });
 if(process.platform!=='darwin'&&typeof s.setBluetoothPairingHandler==='function'){
  s.setBluetoothPairingHandler(async(details,callback)=>{
   let result={confirmed:false};
   try{
    if(!main||main.isDestroyed()||!trusted(main.webContents.getURL()))return;
    if(details.pairingKind==='providePin'){
     const pin=await requestBluetoothPin(main);
     if(pin!==null)result={confirmed:true,pin};
    }else if(['confirm','confirmPin'].includes(details.pairingKind)){
     const answer=await dialog.showMessageBox(main,{type:'question',title:'ELMOS · Bluetooth-Kopplung',
      message:'Bluetooth-Kopplung bestätigen?',detail:details.pairingKind==='confirmPin'?'PIN am Gerät vergleichen: '+String(details.pin||''):'Nur mit dem gewünschten Programmer koppeln.',
      buttons:['Abbrechen','Bestätigen'],defaultId:0,cancelId:0});
     result={confirmed:answer.response===1};
    }
   }catch{}finally{callback(result);}
  });
 }
 s.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!trusted(d.url)&&!(/^(data:|blob:|about:)/.test(d.url))}));
}
// Only the trusted top-level archive page can use this deliberately narrow IPC API.
function configureCTS(){
 const cts=require('./cts-lan.cjs');let approved=null,active=null;
 const allowed=e=>!!main&&!main.isDestroyed()&&e.sender===main.webContents&&e.senderFrame===main.webContents.mainFrame&&trusted(e.senderFrame.url)&&new URL(e.senderFrame.url).pathname==='/dev/cts-fast-diagnostic.html';
 ipcMain.handle('elmos:cts-lan',async(e,op,ip,cmd,timeout)=>{
  try{
   if(!allowed(e))throw Error('Nicht autorisierter CTS-Zugriff');
   if(op==='cancel'){active?.abort();return {ok:true,value:true}}
   if(op==='approve'){
    if(active||!cts.privateIP(ip))throw Error('Private IPv4-Adresse des CTS erforderlich');
    const choice=await dialog.showMessageBox(main,{type:'question',title:'CTS LAN',message:'Verbindung zum CTS-Klimaschrank freigeben?',detail:ip+':1080 · Nur beaufsichtigter Betrieb am Prüfplatz.',buttons:['Abbrechen','Freigeben'],defaultId:0,cancelId:0});
    if(choice.response!==1||!allowed(e))throw Error('LAN-Freigabe abgebrochen');
    approved={ip,frame:e.senderFrame};return {ok:true,value:true}
   }
   if(op!=='query'||active||approved?.ip!==ip||approved.frame!==e.senderFrame||!cts.permitted(cmd))throw Error('CTS-Ziel nicht freigegeben oder Befehl gesperrt');
   const a=new AbortController();active=a;try{return {ok:true,value:await cts.exchange(ip,cmd,timeout,a.signal)}}finally{if(active===a)active=null}
  }catch(err){return {ok:false,message:String(err.message||err)}}
 });
 return ()=>{approved=null;active?.abort()}
}
function configureArchive(){
 const store=createArchiveStorage(path.join(app.getPath('userData'),'desktop-archive-folder.json'));
 let tail=Promise.resolve();
 ipcMain.handle('elmos:archive',(event,op,...args)=>{
  const allowed=()=>!!main&&!main.isDestroyed()&&event.sender===main.webContents&&
   event.senderFrame===main.webContents.mainFrame&&trusted(event.senderFrame.url)&&new URL(event.senderFrame.url).pathname==='/index.html';
  if(!allowed())return {ok:false,message:'Nicht autorisierter Archivzugriff.'};
  const work=tail.then(async()=>{
   try{
    if(!allowed())throw Error('Nicht autorisierter Archivzugriff.');
    let value;
    if(op==='choose'){
     let dir;
     if(smoke){dir=path.join(app.getPath('userData'),'archive-smoke');await fs.promises.mkdir(dir,{recursive:true});}
     else{
      const previous=await store.restore();
      const pick=await dialog.showOpenDialog(main,{title:'ELMOS · Archivordner auswählen',defaultPath:previous?.path||app.getPath('documents'),properties:['openDirectory','createDirectory']});
      if(pick.canceled||!pick.filePaths.length)return {ok:false,name:'AbortError',message:'Ordnerwahl abgebrochen.'};
      dir=pick.filePaths[0];
     }
     if(!allowed())throw Error('Archivfenster nicht mehr aktiv.');
     value=await store.choose(dir);
    }else if(op==='restore')value=await store.restore();
    else if(['permission','entries','stat','read','write'].includes(op))value=await store[op](...args);
    else throw Error('Unbekannte Archivfunktion.');
    return {ok:true,value};
   }catch(e){return {ok:false,message:'Archivzugriff fehlgeschlagen: '+(e?.message||e),name:e?.name||'Error'};}
  });
  tail=work.then(()=>{},()=>{});
  return work;
 });
}
function awake(enabled){
 if(enabled&&blocker===undefined)blocker=powerSaveBlocker.start('prevent-app-suspension');
 if(!enabled&&blocker!==undefined){powerSaveBlocker.stop(blocker);blocker=undefined;}
}

// Native notification is deliberately deferred until the main application is idle,
// disconnected, visible, and no auxiliary diagnostic or firmware window is open.
let updatePrefs={automatic:true,includeBeta:true,lastCheck:0},updateFile,updatePending,updateBusy=false,updateDialog=false,updateTimer;
function loadUpdatePrefs(){
 updateFile=path.join(app.getPath('userData'),'desktop-update-settings.json');
 updatePrefs.includeBeta=info.channel==='beta';
 try{const x=JSON.parse(fs.readFileSync(updateFile,'utf8'));if(typeof x.automatic==='boolean')updatePrefs.automatic=x.automatic;if(typeof x.includeBeta==='boolean')updatePrefs.includeBeta=x.includeBeta;if(Number.isFinite(x.lastCheck))updatePrefs.lastCheck=x.lastCheck;}catch{}
}
function saveUpdatePrefs(){try{const tmp=updateFile+'.tmp';fs.writeFileSync(tmp,JSON.stringify(updatePrefs));fs.renameSync(tmp,updateFile);}catch(e){console.warn('Desktop update preference could not be saved:',e.message);}}
async function updateSafe(){
 if(!main||main.isDestroyed()||main.isMinimized()||!main.isVisible()||!main.isFocused()||BrowserWindow.getAllWindows().length!==1)return false;
 const wc=main.webContents;if(wc.isLoading()||!trusted(wc.getURL())||new URL(wc.getURL()).pathname!=='/index.html')return false;
 try{
  const state=await wc.executeJavaScript("(()=>{const a=window.ELMOS_GUIDED_API;if(!a?.state||!a?.navigationSafety)return null;const s=a.state(),n=a.navigationSafety();return {usbConnected:s.usbConnected,connectionBusy:s.connectionBusy,critical:n.critical,measuring:n.measuring,unfinished:!!(n.points||n.calStaged&&!n.nvmDone||s.activeArchive||window.ELMOS_ARCHIVE?.active||window.ELMOS_GUIDED?.hasUnfinishedTask?.()||window.ELMOS_TEST_LOGGER?.isBusy?.()||window.ELMOS_AUTO_RUN?.isBusy?.()||window.ELMOS_AUTO_TEST?.isBusy?.()||window.ELMOS_CLIMATE?.isBusy?.()),dialog:!!document.querySelector('dialog[open]')}})()");
  return !!main&&!main.isDestroyed()&&main.isFocused()&&BrowserWindow.getAllWindows().length===1&&updates.idle(state);
 }catch{return false;}
}
async function presentUpdate(){
 if(updateDialog||!updatePending)return;
 updateDialog=true;
 try{
  if(!await updateSafe()||!updatePending)return;
  const p=updatePending;updatePending=null;
  if(p.kind==='available'){
   if((!p.manual&&!updatePrefs.automatic)||(p.release.beta&&!updatePrefs.includeBeta))return;
   const r=p.release;
   const choice=await dialog.showMessageBox(main,{type:'info',title:'ELMOS Desktop · Software-Update',message:'Neue Desktop-Version verfügbar'+(r.beta?' (BETA)':''),
    detail:'Installiert: v'+info.webVersion+' · Build-ID '+(info.runId||'lokal')+'\nNeu: v'+r.version+' · Build-ID '+r.runId+'\n\nWas ist neu?\n'+updates.notesText(r.notes)+'\n\nDie Installation erfolgt nur manuell. Vorher Abgleich beenden und Programm schliessen.',
    buttons:['Später','Installationsdatei herunterladen','Änderungen auf GitHub'],defaultId:0,cancelId:0,noLink:true});
   if(choice.response===1)await shell.openExternal(r.download);
   if(choice.response===2)await shell.openExternal(r.page);
  }else await dialog.showMessageBox(main,{type:'info',title:'ELMOS Desktop · Software-Update',message:p.kind==='current'?'Keine neuere passende Desktop-Version verfügbar.':'Update-Prüfung nicht möglich.',detail:p.kind==='current'?'Nur bewusst veröffentlichte Desktop-Releases werden berücksichtigt.':'Keine Verbindung zu GitHub oder Release-Daten nicht verfügbar. Du kannst das Programm offline weiterverwenden.',buttons:['OK']});
 }catch(e){console.warn('Desktop update notification:',e.message);}finally{updateDialog=false;}
}
async function checkUpdates(manual=false){
 if(updateBusy||updateDialog||(!manual&&(!updatePrefs.automatic||!updates.due(updatePrefs.lastCheck))))return;
 updateBusy=true;updatePrefs.lastCheck=Date.now();saveUpdatePrefs();
 try{
  const r=await updates.check(info,{platform:process.platform,arch:process.arch,includeBeta:updatePrefs.includeBeta});
  if(r&&(manual||updatePrefs.automatic)&&(!r.beta||updatePrefs.includeBeta))updatePending={kind:'available',release:r,manual};
  else if(manual)updatePending={kind:'current',manual:true};
 }catch(e){if(manual)updatePending={kind:'error',manual:true};console.warn('Desktop update check:',e.message);}
 finally{updateBusy=false;void presentUpdate();}
}
function startUpdateChecks(){
 void checkUpdates();
 updateTimer=setInterval(()=>{void checkUpdates();void presentUpdate();},15000);
}

function buildMenu(){
 Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'ELMOS',submenu:[{label:'Über diese Version',click:()=>dialog.showMessageBox(main,{type:'info',message:'ELMOS Desktop BETA '+info.webVersion,detail:'Main-Commit: '+info.sourceCommit+'\nBuild: '+info.desktopBuild+'\nElectron: '+process.versions.electron+'\nLaborversion – Hardwarefreigabe separat erforderlich.'})},{label:'Nach Updates suchen',click:()=>void checkUpdates(true)},{label:'Automatisch nach Updates suchen',type:'checkbox',checked:updatePrefs.automatic,click:item=>{updatePrefs.automatic=item.checked;if(!item.checked&&!updatePending?.manual)updatePending=null;saveUpdatePrefs();if(item.checked)void checkUpdates();}},{label:'BETA-Updates anzeigen',type:'checkbox',checked:updatePrefs.includeBeta,click:item=>{updatePrefs.includeBeta=item.checked;updatePrefs.lastCheck=0;if(!item.checked&&updatePending?.release?.beta)updatePending=null;saveUpdatePrefs();if(updatePrefs.automatic)void checkUpdates();}},{type:'separator'},{label:'Automatischen Standby verhindern',type:'checkbox',checked:true,click:item=>awake(item.checked)},{label:'Beenden',role:'quit'}]},{label:'Bearbeiten',submenu:[{role:'undo'},{role:'redo'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},{label:'Fenster',submenu:[{role:'minimize'},{role:'togglefullscreen'}]}]));
}
async function runSmoke(win){
 const deadline=Date.now()+20000;let result;
 do{
  result=await win.webContents.executeJavaScript("({version:document.body?.dataset.appVersion,secure:isSecureContext,serial:typeof navigator.serial?.requestPort==='function',bluetooth:typeof navigator.bluetooth?.requestDevice==='function'&&!!window.ELMOS_BLE?.available(),bluetoothGetDevices:typeof navigator.bluetooth?.getDevices==='function',directory:typeof showDirectoryPicker==='function',guided:!!window.ELMOS_GUIDED_API?.state,isolated:typeof require==='undefined'&&typeof process==='undefined'})");
  if(result.version===info.webVersion&&result.secure&&result.serial&&result.bluetooth&&result.directory&&result.guided&&result.isolated)break;
  await new Promise(r=>setTimeout(r,250));
 }while(Date.now()<deadline);
 if(!(result.version===info.webVersion&&result.secure&&result.serial&&result.bluetooth&&result.directory&&result.guided&&result.isolated))throw Error('Desktop smoke failed: '+JSON.stringify(result));
 // getDevices is optional in Electron; the BLE transport already guards its absence.
 // Never infer physical BLE connectivity or cross-restart reconnect from this smoke test.
 if(!result.bluetoothGetDevices)console.warn('Desktop BLE: requestDevice available; getDevices unavailable. Remembered-device reconnect requires hardware validation.');
 const persisted=process.env.DESKTOP_SMOKE_PERSISTED==='1';
 const archiveDisk=await win.webContents.executeJavaScript(`(async()=>{
  const persisted=${persisted};
  let folder;
  if(persisted){
   const deadline=Date.now()+5000;
   do{folder=window.ELMOS_ARCHIVE.getComparisonReadFolder();if(folder)break;await new Promise(r=>setTimeout(r,50));}while(Date.now()<deadline);
  }else folder=await window.ELMOS_ARCHIVE.chooseFolder();
  if(!folder||await folder.queryPermission({mode:'readwrite'})!=='granted')throw Error('Native archive folder unavailable');
  const handle=await folder.getFileHandle('ELMOS-desktop-smoke.json',{create:!persisted});
  if(!persisted){
   const writer=await handle.createWritable();await writer.write('{"archive":"ready"}');await writer.close();
  }
  const actual=await (await handle.getFile()).text();
  const entries=[];for await(const [name] of folder.entries())entries.push(name);
  return actual==='{"archive":"ready"}'&&entries.includes('ELMOS-desktop-smoke.json');
 })()`);
 if(!archiveDisk)throw Error('Native archive read/write smoke failed');
 const offline=await win.webContents.executeJavaScript(`(async()=>{
  const key='elmos-desktop-smoke';
  const storage=${persisted}?localStorage.getItem(key)==='ready':true;
  localStorage.setItem(key,'ready');
  window.ELMOS_ARCHIVE.open();
  const archive=!document.getElementById('archiveWorkspace').hidden;
  window.ELMOS_ARCHIVE.close();
  const assets=await Promise.all([
   'firmware/releases/esp32-c3/v0.42.11-smart-recovery-rc2/manifest.json',
   'ble-transport.js',
   'firmware/releases/pro-micro/v0.29/pro-micro-16mhz.hex',
   'desktop-vendor/esptool.js','wiki.html','wiki-en.html','theme.css'
  ].map(url=>fetch(url,{method:'HEAD'}).then(response=>response.ok)));
  const blocked=await fetch('https://example.invalid/').then(()=>false,()=>true);
  return {storage:storage&&localStorage.getItem(key)==='ready',archive,
   theme:!!document.documentElement.dataset.themePreset,assets:assets.every(Boolean),blocked};
 })()`);
 if(!Object.values(offline).every(Boolean))throw Error('Desktop offline smoke failed: '+JSON.stringify(offline));
 result={...result,...offline,archiveDisk};
 console.log('Desktop smoke passed: '+JSON.stringify(result));app.exit(0);
}
if(!app.requestSingleInstanceLock())app.quit();
else{
 app.on('second-instance',()=>{if(main){if(main.isMinimized())main.restore();main.focus();}});
 app.whenReady().then(async()=>{
  const root=app.isPackaged?path.join(process.resourcesPath,'web'):path.join(__dirname,'web');
  info=JSON.parse(fs.readFileSync(path.join(root,'desktop-build-info.json'),'utf8'));
  server=await start(root);
  const s=session.fromPartition('persist:elmos-desktop-v1');configureSession(s);
  app.on('web-contents-created',(_,wc)=>configureContents(wc));
  configureArchive();const clearCTS=configureCTS();
  main=new BrowserWindow({width:1350,height:900,minWidth:760,minHeight:540,show:!smoke,title:'ELMOS Calibration Studio · BETA',webPreferences:{...webPreferences,session:s,preload:path.join(__dirname,'archive-preload.cjs')}});
  main.webContents.on('did-start-navigation',(_e,_url,_inPlace,isMainFrame)=>{if(isMainFrame)clearCTS()});
  main.on('page-title-updated',(event,title)=>{event.preventDefault();if(main&&!main.isDestroyed())main.setTitle(title.replace(/ · BETA$/,'')+' · BETA');});
  main.on('closed',()=>{main=null;app.quit();});
  if(!smoke){awake(true);loadUpdatePrefs();buildMenu();}
  await main.loadURL(ORIGIN+'/index.html');
  if(smoke)await runSmoke(main);else startUpdateChecks();
 }).catch(e=>{console.error(e);if(!smoke)dialog.showErrorBox('ELMOS konnte nicht gestartet werden',String(e.message||e)+'\nBei belegtem lokalem Port andere ELMOS-Instanzen schliessen.');app.exit(1);});
 app.on('window-all-closed',()=>app.quit());
 app.on('will-quit',()=>{clearInterval(updateTimer);awake(false);server?.close();});
}
