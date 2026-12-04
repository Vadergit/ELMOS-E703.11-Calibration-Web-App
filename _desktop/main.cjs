'use strict';
const {app,BrowserWindow,session,dialog,shell,Menu,powerSaveBlocker,ipcMain}=require('electron');
const path=require('node:path'),fs=require('node:fs');
const {start,ORIGIN}=require('./server.cjs');
const updates=require('./updates.cjs');
const ONLINE='https://vadergit.github.io/ELMOS-E703.11-Calibration-Web-App/';
const smoke=process.argv.includes('--desktop-smoke');
if(smoke){
 const profile=process.env.DESKTOP_SMOKE_PROFILE||fs.mkdtempSync(path.join(app.getPath('temp'),'elmos-smoke-'));
 app.setPath('userData',profile);
}
if(smoke)setTimeout(()=>{console.error('Desktop smoke timed out');app.exit(1);},45000).unref();
let main,server,blocker,info;
const blePickerActive=new WeakSet();const bleSelected=new Set();
const trusted=url=>{try{return new URL(url).origin===ORIGIN;}catch{return false;}};
const webPreferences={contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false,spellcheck:false};
function externalFor(url){
 try{
  const u=new URL(url);
  if(trusted(url)&&(/^\/dev(?:\/|$)/.test(u.pathname)||u.pathname==='/feedback.html'))return ONLINE+u.pathname.slice(1)+u.search+u.hash;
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
 wc.on('select-bluetooth-device',(e,devices,callback)=>{
  e.preventDefault();if(!trusted(wc.getURL()))return callback('');
  const matches=devices.filter(d=>/^ELMOS-ESP32-/.test(d.deviceName||''));
  if(!matches.length||blePickerActive.has(wc))return;
  blePickerActive.add(wc);
  const buttons=['Abbrechen',...matches.map(d=>d.deviceName)];
  dialog.showMessageBox(BrowserWindow.fromWebContents(wc)||main,{type:'question',message:'ELMOS Bluetooth-Programmer auswählen',buttons,defaultId:0,cancelId:0,noLink:true}).then(r=>{const id=matches[r.response-1]?.deviceId||'';if(id)bleSelected.add(id);callback(id);},()=>callback('')).finally(()=>blePickerActive.delete(wc));
 });
}
function configureSession(s){
 const localRequest=(wc,origin,d)=>!!wc&&!wc.isDestroyed()&&trusted(wc.getURL())&&trusted(origin||d?.requestingUrl||d?.securityOrigin||wc.getURL());
 s.setPermissionCheckHandler((wc,p,origin,d)=>localRequest(wc,origin,d)&&((p==='serial'&&d?.isMainFrame!==false)||p==='clipboard-sanitized-write'||p==='bluetooth'));
 s.setPermissionRequestHandler((wc,p,callback,d)=>{
  if(!localRequest(wc,d?.requestingUrl||d?.securityOrigin,d))return callback(false);
  if(p==='serial'||p==='clipboard-sanitized-write'||p==='bluetooth')return callback(p!=='serial'||d?.isMainFrame!==false);
  if(p==='fileSystem')return dialog.showMessageBox(BrowserWindow.fromWebContents(wc)||main,{type:'question',buttons:['Ablehnen','Erlauben'],defaultId:0,cancelId:0,message:'Zugriff auf die ausgewählte Datei oder den Ordner erlauben?',detail:d?.filePath||'Lokaler Datei- oder Ordnerzugriff'}).then(r=>callback(r.response===1),()=>callback(false));
  callback(false);
 });
 s.on('select-serial-port',(event,ports,wc,callback)=>{
  event.preventDefault();
  if(!trusted(wc.getURL())||!ports.length){callback('');if(!ports.length&&!smoke)dialog.showMessageBox(BrowserWindow.fromWebContents(wc)||main,{message:'Keine verfügbaren seriellen Anschlüsse gefunden.',detail:'USB-Kabel, Treiber und andere Programme prüfen.',type:'info'}).catch(()=>{});return;}
  const buttons=['Abbrechen',...ports.map(p=>[p.displayName||p.portName||'Serieller Anschluss',p.vendorId&&p.productId?'USB '+p.vendorId+':'+p.productId:'',p.serialNumber||''].filter(Boolean).join(' · '))];
  dialog.showMessageBox(BrowserWindow.fromWebContents(wc)||main,{type:'question',message:'Seriellen Anschluss auswählen',buttons,defaultId:0,cancelId:0,noLink:true}).then(r=>callback(r.response>0?ports[r.response-1]?.portId||'':''),()=>callback(''));
 });
 if(typeof s.setBluetoothPairingHandler==='function')s.setBluetoothPairingHandler((details,callback)=>{
  if(!details.frame||!trusted(details.frame.url)||!bleSelected.has(details.deviceId)||details.pairingKind!=='providePin')return callback({confirmed:false});
  const win=new BrowserWindow({parent:main,modal:true,width:380,height:250,resizable:false,show:false,title:'ELMOS Bluetooth PIN',webPreferences:{...webPreferences,preload:path.join(__dirname,'ble-pin-preload.cjs')}});
  let done=false;
  const finish=(response)=>{if(done)return;done=true;clearTimeout(timer);ipcMain.removeListener('elmos-ble-pin',receive);callback(response);if(!win.isDestroyed())win.close();};
  const receive=(event,value)=>{if(event.sender!==win.webContents)return;finish(typeof value==='string'&&/^\d{6}$/.test(value)?{confirmed:true,pin:value}:{confirmed:false});};
  const timer=setTimeout(()=>finish({confirmed:false}),60000);
  ipcMain.on('elmos-ble-pin',receive);win.once('closed',()=>finish({confirmed:false}));
  win.loadURL(ORIGIN+'/ble-pairing.html').then(()=>win.show(),()=>finish({confirmed:false}));
 });
 s.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!trusted(d.url)&&!(/^(data:|blob:|about:)/.test(d.url))}));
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
  result=await win.webContents.executeJavaScript("({version:document.body?.dataset.appVersion,secure:isSecureContext,serial:typeof navigator.serial?.requestPort==='function',directory:typeof showDirectoryPicker==='function',guided:!!window.ELMOS_GUIDED_API?.state,isolated:typeof require==='undefined'&&typeof process==='undefined'})");
  if(result.version===info.webVersion&&result.secure&&result.serial&&result.directory&&result.guided&&result.isolated)break;
  await new Promise(r=>setTimeout(r,250));
 }while(Date.now()<deadline);
 if(!(result.version===info.webVersion&&result.secure&&result.serial&&result.directory&&result.guided&&result.isolated))throw Error('Desktop smoke failed: '+JSON.stringify(result));
 const persisted=process.env.DESKTOP_SMOKE_PERSISTED==='1';
 const offline=await win.webContents.executeJavaScript(`(async()=>{
  const key='elmos-desktop-smoke';
  const storage=${persisted}?localStorage.getItem(key)==='ready':true;
  localStorage.setItem(key,'ready');
  window.ELMOS_ARCHIVE.open();
  const archive=!document.getElementById('archiveWorkspace').hidden;
  window.ELMOS_ARCHIVE.close();
  const assets=await Promise.all([
   'firmware/releases/esp32-c3/v0.31-combined/manifest.json',
   'firmware/releases/pro-micro/v0.29/pro-micro-16mhz.hex',
   'desktop-vendor/esptool.js','wiki.html','wiki-en.html','theme.css'
  ].map(url=>fetch(url,{method:'HEAD'}).then(response=>response.ok)));
  const blocked=await fetch('https://example.invalid/').then(()=>false,()=>true);
  return {storage:storage&&localStorage.getItem(key)==='ready',archive,
   theme:!!document.documentElement.dataset.themePreset,assets:assets.every(Boolean),blocked};
 })()`);
 if(!Object.values(offline).every(Boolean))throw Error('Desktop offline smoke failed: '+JSON.stringify(offline));
 result={...result,...offline};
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
  main=new BrowserWindow({width:1350,height:900,minWidth:760,minHeight:540,show:!smoke,title:'ELMOS Calibration Studio · BETA',webPreferences:{...webPreferences,session:s}});
  main.on('page-title-updated',(event,title)=>{event.preventDefault();if(main&&!main.isDestroyed())main.setTitle(title.replace(/ · BETA$/,'')+' · BETA');});
  main.on('closed',()=>{main=null;app.quit();});
  if(!smoke){awake(true);loadUpdatePrefs();buildMenu();}
  await main.loadURL(ORIGIN+'/index.html');
  if(smoke)await runSmoke(main);else startUpdateChecks();
 }).catch(e=>{console.error(e);if(!smoke)dialog.showErrorBox('ELMOS konnte nicht gestartet werden',String(e.message||e)+'\nBei belegtem lokalem Port andere ELMOS-Instanzen schliessen.');app.exit(1);});
 app.on('window-all-closed',()=>app.quit());
 app.on('will-quit',()=>{clearInterval(updateTimer);awake(false);server?.close();});
}
