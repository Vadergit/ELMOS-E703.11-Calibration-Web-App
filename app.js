/* E703.11 browser / SSP3 laboratory prototype. NVM writes require explicit gated workflow; boot and factory NVM locked. */
'use strict';
const PROTOCOL = (() => {
 const hx = (n,bytes=1)=>Number(n).toString(16).toUpperCase().padStart(bytes*2,'0');
 const crc = (data,bits,width,seed,poly)=>{let c=seed;for(let k=0;k<bits;k++){let a=(c>>(width-1))&1,b=(data[Math.floor(k/8)]>>(7-k%8))&1;c=(c<<1)^((a^b)?poly:0)}return c&((1<<width)-1)};
 const crc4=(data,bits)=>crc(data,bits,4,0xF,0x03);
 const crc8PLC=data=>crc(data,data.length*8,8,0xF3,0x07);
 const plcRead=(addr,count=1,slave=0x6C)=>{if(!Number.isInteger(slave)||slave<0||slave>0xFE||(slave&1))throw Error('Ungültige PLC-Slave-Adresse');if(!Number.isInteger(addr)||addr<0||addr>0xFE||addr%2||count<1||count>16||addr+2*(count-1)>0xFE)throw Error('Ungültige PLC-Leseadresse/Anzahl'); const a=slave|1,h=(count-1)<<4,c=crc4([a,addr,h],20);return `PLC 02${hx(a)}${hx(addr)}${hx(h|c)}.`};
 const plcWrite=(addr,word,slave=0x6C)=>{if(!Number.isInteger(slave)||slave<0||slave>0xFE||(slave&1))throw Error('Ungültige PLC-Slave-Adresse');if(!Number.isInteger(addr)||addr<0||addr>0xFE||addr%2||!Number.isInteger(word)||word<0||word>65535)throw Error('Ungültiger PLC-Schreibwert');let head=crc4([slave|1,addr,0],20),h=(word>>8)&255,l=word&255;return `PLC 02${hx(slave&~1)}${hx(addr)}${hx(head)}${hx(h)}${hx(l)}${hx(crc8PLC([addr,head,h,l]))}`};
 // Firmware variant seen on SSP3 v02.08.02.04: 'PLC <slave_id> <data>'.
 // Only split the two-character host slave-id token; leave the CRC-protected
 // E703.11 frame data unchanged. Preserve bare PLC P / PLC T control commands.
 const plcHostCommand=(command,format='legacy')=>{
  if(format==='legacy')return command;
  if(format!=='separate')throw Error('Unbekanntes SSP3-PLC-Hostformat');
  const match=/^PLC ([0-9A-F]{2})([0-9A-F.]+)$/i.exec(command);
  if(!match)throw Error('PLC-Telegramm nicht für getrennte Slave-ID geeignet');
  return 'PLC '+match[1]+' '+match[2];
 };
 // PLC [7:1] = CFG_PADS1.plc_upper_addr : CFG_SPI_I2C.i2c_address[5:0].
 const plcAddressFromConfig=(cfg,pads)=>{
  if(!Number.isInteger(cfg)||!Number.isInteger(pads))throw Error('Ungültige PLC-Konfiguration');
  return (((pads>>12)&1)<<7)|(((cfg>>9)&0x3F)<<1);
 };
 const plcProbeOrder=(preferred=0x6C)=>[...new Set([preferred,0x6C,0x7C])].filter(
  a=>Number.isInteger(a)&&a>=0&&a<=0xFE&&!(a&1));
 const i2cRead=(addr,slave=0xD8)=>`I2C #1 S${hx(slave&~1)}${hx(addr)}R${hx(slave|1)}..P`;
 const i2cWrite=(addr,word,slave=0xD8)=>`I2C #1 S${hx(slave&~1)}${hx(addr)}${hx(word&255)}${hx(word>>8)}P`;
 const spiRead=addr=>`SPI ${hx(addr|1)}000000`;
 const spiWrite=(addr,word)=>`SPI ${hx(addr)}00${hx(word,2)}`;
 const lines=data=>data.replace(/\x00/g,'').split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean);
 const readData=(reply,expectedBytes)=>{const clean=lines(reply);if(clean.some(l=>l.startsWith('!')))throw Error(clean.filter(l=>l.startsWith('!')).join('; '));const candidates=clean.filter(s=>!s.startsWith('#')&&!s.startsWith('@')&&s!==':'&&/^(?:[0-9a-fA-F]{2}(?:\s+|$))+$/.test(s)).map(s=>s.match(/[0-9a-fA-F]{2}/g).map(x=>parseInt(x,16))).filter(a=>a.length===expectedBytes);if(candidates.length!==1)throw Error(`Ungültige oder mehrdeutige SSP3-Antwort: ${reply.slice(0,190).replace(/\r/g,'\\r')}`);return candidates[0]};
 // Real SSP3 firmware 02.08.02.04 can concatenate responses directly:
 // '#PWR_ON ... :#PLC T :' without an intervening CR after the first ':'.
 // A prompt is a ':' followed only by whitespace and the next echo or EOT.
 const ssp3PromptCount=reply=>(reply.match(/:\s*(?=#|$)/g)||[]).length;
 const ssp3StartupAcks=reply=>({
  power:/(?:^|[:\r\n])\s*#PWR_ON\b/i.test(reply),
  plc:/(?:^|[:\r\n])\s*#PLC T\b/i.test(reply)
 });
 const periodMode=v=>v==null?'unknown':v===0?'disabled':v===1?'continuous':v===2?'single':'periodic';
 const sign16=n=>(n&0x8000)?n-65536:n;
 const offsetEncode=o=>o<0?0x10-o:o;
 const offsetDecode=v=>v===0?0:v>=1&&v<=8?v:v>=17&&v<=24?16-v:null;
 const decAFE=w=>({pga1:w&3,pga2:(w>>7)&15,offset:offsetDecode((w>>2)&31),bridgeInvert:(w>>12)&1});
 const goodG=g=>Number.isInteger(g.pga1)&&g.pga1>=0&&g.pga1<=3&&Number.isInteger(g.pga2)&&g.pga2>=0&&g.pga2<=8&&Number.isInteger(g.offset)&&g.offset>=-8&&g.offset<=8&&(g.bridgeInvert===undefined||g.bridgeInvert===0||g.bridgeInvert===1);
 const AFE_BITS=0x17FF; // DS 25DS0170E.04 §6.2.1.4: bit 12 s_pga1_inv; preserve 13–15 and mandatory bit 11.
 const encAFE=(old,g)=>{if(!goodG(g))throw Error('Ungültiger Gain/Offset');if(!(old&0x800))throw Error('Pflichtbit 11 fehlt. Schreiben gesperrt.');let n=((old&(~AFE_BITS))|(g.pga1&3)|(offsetEncode(g.offset)<<2)|((g.pga2&15)<<7)|((g.bridgeInvert===undefined?((old>>12)&1):g.bridgeInvert)<<12))&0xffff;if(((n^old)&~AFE_BITS)!==0)throw Error('Fremde AFE-Bits betroffen');return n};
 return {hx,crc,crc4,crc8PLC,plcRead,plcWrite,plcAddressFromConfig,plcProbeOrder,plcHostCommand,ssp3PromptCount,ssp3StartupAcks,periodMode,i2cRead,i2cWrite,spiRead,spiWrite,readData,sign16,decAFE,encAFE,goodG};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=PROTOCOL;
if(typeof document!=='undefined') (function UI(){
 const $=id=>document.getElementById(id),P=PROTOCOL;
 const ptcDev=window.ELMOS_PTC_DEV===true;
 const demoEnabled=new URLSearchParams(location.search).get('demo')==='1';
 const lsGet=k=>{try{return demoEnabled?sessionStorage.getItem('demo-'+k):localStorage.getItem(k)}catch{return null}};
 const lsSet=(k,v)=>{try{if(demoEnabled)sessionStorage.setItem('demo-'+k,v);else localStorage.setItem(k,v)}catch{}};
 // Legacy versions already persisted the last CRC-tested 64-word NVM image.
 // Cache parsing, but always compare the chip UID and six live temperature
 // registers before applying the AN0203 degrees-Celsius interpretation.
 let lastProgramCacheRaw=null,lastProgramCache=null;
 function storedProgrammedNvm(){
  const raw=lsGet('elmos8-last-program');
  if(raw===lastProgramCacheRaw)return lastProgramCache;
  lastProgramCacheRaw=raw;
  try{lastProgramCache=raw?JSON.parse(raw):null}
  catch{lastProgramCache=null}
  return lastProgramCache;
 }
 // Live temperature estimates never modify chip registers. Separate per-UID
 // storage leaves the last-program record used by reboot verification intact.
 function temperatureStorageKey(kind,uid){
  return typeof uid==='string'&&/^[0-9A-Fa-f]{12}$/.test(uid)?'elmos8-temp-'+kind+'-'+uid.toUpperCase():null;
 }
 function readTemperatureRecord(kind,uid){
  const key=temperatureStorageKey(kind,uid);
  if(!key)return null;
  try{return JSON.parse(lsGet(key)||'null')}catch{return null}
 }
 function writeTemperatureRecord(kind,uid,value){
  const key=temperatureStorageKey(kind,uid);
  if(key)lsSet(key,JSON.stringify(value));
 }
 // Datasheet example (25DS0170E.04): T_O=0, T_F=1,
 // T0=0x0F4D, T1=0xBC8E, T2=0xFC54, T3=0; 100 digits/°C.
 // Nominal only: do not interpret a foreign DSP_T as calibrated degrees.
 function nominalInternalCelsius(adc){
  if(!Number.isFinite(adc)||adc<=-32768||adc>=32767)return null;
  const x=adc/32768;
  return (3917-17266*x-940*x*x)/100;
 }
 // DS 25DS0170E.04 §§6.2.2.7, 6.5.1.1, 6.5.1.3, 6.5.3:
 // ADC_TC measures the internal diode independently of bridge ADC_T.
 // Only use it when bridge-current temperature compensation is enabled and
 // the documented TC gain/bias settings are present.
 function chipTemperatureChannel(afe2,cfgEn){
  if(!Number.isInteger(afe2)||afe2<0||afe2>65535)return null;
  if((afe2&3)===0)return 'ADC_T';
  if((afe2&3)===2&&Number.isInteger(cfgEn)&&(cfgEn&12)===8&&
     (afe2&0x0fc0)===0x0140)return 'ADC_TC';
  return null;
 }
 function internalReference(points,uid,afe2,cfgEn){
  const channel=chipTemperatureChannel(afe2,cfgEn);
  if(!Array.isArray(points)||!temperatureStorageKey('reference',uid)||!channel)return null;
  const valid=points.filter(p=>p&&p.temperatureUid===uid&&
   (channel==='ADC_T'?p.temperatureSource==='internal':
    p.temperatureSource==='bridge'&&p.temperatureDisplaySource==='internal'&&chipTemperatureChannel(p.temperatureAfe2,p.temperatureCfgEn)==='ADC_TC')&&
   (p.temperatureAfe2===afe2||(demoEnabled&&p.temperatureAfe2===null))&&
   Number.isFinite(p.temperature)&&p.temperature>=-40&&p.temperature<=125&&
   Number.isFinite(nominalInternalCelsius(channel==='ADC_TC'?p.adc_tc:p.adc_t)));
  if(!valid.length)return null;
  // A pressure-only series supplies one temperature level, not a slope fit.
  const first=valid[0].temperature;
  if(valid.some(p=>Math.abs(p.temperature-first)>0.5))return null;
  const avg=values=>values.reduce((a,b)=>a+b,0)/values.length;
  return {uid,afe2,channel,temperature:avg(valid.map(p=>p.temperature)),adc:avg(valid.map(p=>channel==='ADC_TC'?p.adc_tc:p.adc_t))};
 }
 function validInternalReference(record,uid,afe2,cfgEn){
  const channel=chipTemperatureChannel(afe2,cfgEn);
  return !!record&&!!channel&&!!temperatureStorageKey('reference',uid)&&record.uid===uid&&record.afe2===afe2&&
   (record.channel||'ADC_T')===channel&&Number.isFinite(record.temperature)&&
   record.temperature>=-40&&record.temperature<=125&&Number.isFinite(nominalInternalCelsius(record.adc));
 }
 function estimateInternalTemperature(adc,reference,factoryProfile){
  const nominal=nominalInternalCelsius(adc);
  if(!Number.isFinite(nominal))return {value:null,mode:'unavailable'};
  if(reference){
   const atReference=nominalInternalCelsius(reference.adc);
   // Preserve a recognised factory curve if it is already within 5 °C.
   if(Number.isFinite(atReference)&&(!factoryProfile||Math.abs(atReference-reference.temperature)>5))
    return {value:nominal-atReference+reference.temperature,mode:'reference'};
  }
  return {value:nominal,mode:factoryProfile?'factory':'nominal'};
 }
 // Select a real live sample, never substitute a fixed room temperature.
 // If DSP_T is unavailable, a known internal source still supports ADC_T.
 function chooseLiveTemperature(ownTemp,estimate,ownCalibration){
  const plausible=v=>Number.isFinite(v)&&v>=-40&&v<=125;
  if(ownCalibration&&plausible(ownTemp))return {value:ownTemp,mode:'an0203'};
  if(Number.isFinite(estimate?.value))return {...estimate,outOfRange:!plausible(estimate.value),dspFallback:!!ownCalibration};
  return {value:null,mode:'unavailable'};
 }
 function referenceFromDisplayProfile(profile,uid,afe2,confirmedCrc){
  if(!profile||profile.uid!==uid||!Number.isInteger(afe2)||(afe2&3)!==0||
   !Number.isInteger(confirmedCrc)||profile.crc!==confirmedCrc||profile.nvmWords?.[29]!==afe2)return null;
  const r=profile.reference;
  if(!r||r.tempModel==='an0203'||Number.isFinite(r.tb))return null;
  const ref={uid,afe2,temperature:r.ta,adc:r.adcT1};
  return validInternalReference(ref,uid,afe2)?ref:null;
 }
 const GAINS1=[3.5,6,8.5,11],GAINS2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10];
 const LOCKED=[4,6,8,10,12,16],R_AFE=0x1C,R_BRIDGE=0x1A;
 const BRIDGE_VOLTAGES=[2.4,1.6,2.0];
 const CAL=window.ELMOS_CAL_DISPATCH; const CAL_REGS=[0x6C,0x6E,0x70,0x72,...Array.from({length:16},(_,i)=>0x74+2*i),0x94,0x96,0x98,0x9A];
 const demoPort=demoEnabled?ELMOS_DEMO.create(P,CAL,()=>({
  lower:Number($('pmin').value),upper:Number($('pmax').value),limit:getActiveDSPRange()?.limit??32000
 })):null;
 // E703.11 datasheet 25DS0170E.04, table 7.5-1, continuous profiles.
 const filterRegisters=[0x14,0x16,0x18];
 const filterProfiles=ELMOS_SETTINGS.filterProfiles;
 const REG_NAMES={4:'CFG_EN',6:'CFG_SPI_I2C',8:'CFG_PADS0',10:'CFG_PADS1',12:'CFG_PADS2',16:'CFG_AODO',0x14:'CFG_ADC',0x16:'CFG_LP0',0x18:'CFG_LP1',0x1A:'CFG_AFE0',0x1C:'CFG_AFE1',0x1E:'CFG_AFE2',0x26:'ADC_TC',0x28:'ADC_T',0x2A:'ADC_S'};
 const st={chipDiag:null,diagRunning:false,lastPlcReply:null,mode:'offline',port:null,closing:false,reader:null,readerPromise:null,readerAlive:false,adapterNoReply:false,sessionStartedAt:null,sessionIndex:0,cmdQueue:Promise.resolve(),replyBuffer:'',responseWait:null,iface:'plc',adapterKind:'ssp3',adapterAuto:true,programmerConfirmed:false,programmerFamily:null,sensorPowerEnabled:false,startupRunning:false,startupAbort:false,startupAttempts:0,magicRunning:false,magicResult:null,powerCycleRunning:false,powerCycleResult:null,startupTrials:[],powerHelp:null,plcHostFormat:'legacy',plcAddress:0x6C,plcAddressVerified:false,plcAddressSource:'',plcAddressProbes:[],firmware:'',chip:false,readOnlySensor:null,sensorLost:false,reinitRunning:false,boot:null,afe:null,afe0:null,bridgeWriteAllowed:false,bridgeReadBusy:false,staged:{pga1:0,pga2:0,offset:0,bridgeInvert:0},adc:null,dsp:null,dspError:null,dspT:null,dspTError:null,liveReadPromise:null,trend:[],history:[],log:[],regs:{},points:{lo:null,hi:null},verify:null,live:false,manualLivePause:false,timeout:null,consecutiveErrors:0,liveReadAttempts:0,liveReadSuccesses:0,liveLastError:null,liveLastAttemptAt:null,measurementPeriod:null,measurementStatus:null,measurementError:null,measurementStarts:0,measurementFreshCount:0,measurementLastChangedAt:null,writing:false,pressure:5,calpoints:[],calfit:null,calImage:null,nvmBackup:null,nvmBackupVerified:false,calStaged:false,calVerified:false,calValidation:[],calTask:false,testLogging:false,nvmWorking:false,nvmAttempting:false,nvmRechecking:false,nvmDone:false,afeWriteActive:false,ramWriteScope:null,uid:null,expertOutputPlan:null,restorePlan:null,outputOnlyPlan:null,uidShownForInput:null,profilePendingAFE:null,referenceTemplate:null};
 let currentStep=0,pendingGain=null,writeTimer=null;
 // USB must never open if a dependent UI module failed during startup.
 let expert=null,uiReady=false;
 let homeNavigationAbortRequested=false;let tipEnabled=true,liveIntervalMs=250;let lastLiveDelayMs=null;
 // Optional faster live mode: serial requests only, with automatic pacing backoff.
 const livePacing=typeof ELMOS_LIVE_POLLING!=='undefined'?ELMOS_LIVE_POLLING.create():null;
  // A fast default without the adaptive pacing module would be unsafe.
  if(!livePacing)liveIntervalMs=400;
 let liveSecondaryIndex=0,liveLoopGeneration=0,liveBleBatchFailedSession=null;
 const perf=window.ELMOS_PERF.create();
 let liveRenderQueued=false,perfLastFullRender=0;
 function scheduleLiveRender(){if(liveRenderQueued)return;liveRenderQueued=true;const port=st.port,session=st.sessionIndex,token=st.regs;requestAnimationFrame(()=>{liveRenderQueued=false;if(st.port!==port||st.sessionIndex!==session||st.regs!==token||st.closing||!st.chip)return;const now=Date.now();if(now-perfLastFullRender>=750){perfLastFullRender=now;renderStatus();}else renderDSPLive();draw();perfRender();});}
 const perfContext=()=>({port:st.port,session:st.sessionIndex,uid:st.uid?.hex,token:st.regs,valid:!!(st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost)});
 // v0.41.9 USB replies can be truncated (RAMR after NVM reads). USB batches require explicit test opt-in; BLE is unchanged.
 const perfUsbFeature=(name,flag)=>!!st.port&&new URLSearchParams(location.search).get(flag)==='1'&&st.ramWriteScope!=='backup'&&window.ELMOS_PERF.usbFeature(debugTrace.bridgeInfo?.capabilities,st.port.transport==='ble'?'ble':'usb',name,false);
 const perfVisible=id=>{const e=$(id);return !!(e&&!e.closest('[hidden]')&&e.getClientRects().length);};
 const perfView=()=>perfVisible('gwPage3')?'afe':perfVisible('gwPage4')||perfVisible('gwPage6')?'measure':currentStep===7||currentStep===10?'diagnostic':'home';
 let perfUiAt=0,perfUsbRamRejected=null,perfUsbAfeRejected=null;
 function perfRender(force=false){const el=$('performanceStats');if(!el||(!force&&!perfVisible('performanceStats'))||(!force&&Date.now()-perfUiAt<500))return;
  perfUiAt=Date.now();const p=perf.snapshot(),ms=v=>v===null?'—':v+' ms';
  el.textContent='Verbindung: '+ms(p.connectMs)+' · NVM: '+ms(p.nvmMs)+' · Live: '+ms(p.liveMs)+'\nHost-Befehle: '+p.commands+' · Fehler: '+p.failed+' · RAM-Cache-Treffer: '+p.ramHits+' · RAM-Blöcke: '+p.ramBatches+'\nNVM-Wörter: '+p.nvmWords+' · NVM-Blöcke: '+p.nvmBlocks+' · wiederverwendete Abbilder: '+p.nvmReuse+' · vermiedene NVM-Wörter: '+p.nvmSavedWords+' · AFE-Reihen: '+p.afeBatches;
 }
 // Explicit read-only native PLC benchmark: never used in calibration or NVM verification.
 async function nativePlcBenchmark(){
  if(!st.port||!st.chip||st.port.transport==='ble'||st.iface!=='plc'||st.adapterKind!=='bridge'||!st.programmerConfirmed||!st.plcAddressVerified||!debugTrace.bridgeInfo?.capabilities?.includes('PLC_NATIVE_READ_LAB_V1'))throw Error('Native PLC-Laborfirmware v0.41.10 und eine bestätigte USB-Sensorverbindung erforderlich.');
  if(newCalibrationBusy||newCalibrationBlocker()||recoveryBlocked()||hasUnresolvedNvmJournal()||st.nvmArmUnsafePort===st.port)throw Error('Sensorvorgang zuerst abschliessen; kein Test gestartet.');
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex,slave=st.plcAddress;
  const guard=()=>{if(!uid||st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||st.plcAddress!==slave||!st.chip||!st.readerAlive||st.closing||st.sensorLost)throw Error('Sensoridentität oder Verbindung geändert.');};
  const resume=st.live&&!st.manualLivePause;
  st.diagRunning=true;stopLive();let success=false;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});guard();
   if(await readCalibrationUid()!==uid)throw Error('Physische UID nicht bestätigt.');
   const results=[];
   for(const [address,count] of [[4,2],[0x14,2],[0x14,4]]){
    guard();const t=performance.now(),single=[];
    for(let i=0;i<count;i++){guard();single.push(await readReg(address+2*i));}
    const singleMs=performance.now()-t;guard();
    const start=performance.now(),reply=await exchange('PLCN '+h(address)+' '+count,3500),blockMs=performance.now()-start;guard();
    const m=reply.match(/^# PLCN START=([0-9A-F]{2}) COUNT=(\d+) DATA=([0-9A-F]{4}(?:,[0-9A-F]{4})*) CRC=([0-9A-F]{2})\r?$/m);
    if(!m||parseInt(m[1],16)!==address||Number(m[2])!==count)throw Error('Native PLC: Antwortformat ungültig.');
    const values=m[3].split(',').map(x=>parseInt(x,16)),length=(count-1)<<4,header=length|P.crc4([slave|1,address,length],20);
    if(values.length!==count||P.crc8PLC([address,header,2,...values.flatMap(v=>[v>>>8,v&255])])!==parseInt(m[4],16))throw Error('Native PLC: Block-CRC8 ungültig.');
    if(values.some((v,i)=>v!==single[i]))throw Error('Native PLC: Abweichung von unabhängiger Einzelregisterlesung.');
    results.push({address:h(address),count,singleMs:+singleMs.toFixed(1),blockMs:+blockMs.toFixed(1),values:values.map(v=>h(v,2)),crc8:m[4]});
   }
   guard();if(await readCalibrationUid()!==uid)throw Error('Physische UID am Testende geändert.');guard();success=true;
   const report={uid,session,results};debugAppend('events',{kind:'nativePlcBenchmark',...report});return report;
  }finally{st.diagRunning=false;if(!success)st.manualLivePause=true;renderStatus();if(success&&resume&&st.port===port&&st.sessionIndex===session&&st.chip&&!st.closing)startLive();}
 }
 document.addEventListener('click',async e=>{
  if(e.target?.id!=='perfNativeTest')return;
  const button=e.target,status=$('perfNativeResult');button.disabled=true;status.textContent='Lesetest läuft (keine NVM-Änderung).';
  try{const report=await nativePlcBenchmark();status.textContent=report.results.map(r=>r.count+' Wörter ab 0x'+r.address+': '+r.singleMs+' ms einzeln / '+r.blockMs+' ms nativ · CRC8 und Einzelwerte OK').join('\n');}
  catch(error){status.textContent='Lesetest nicht bestätigt: '+String(error.message||error);}
  finally{button.disabled=false;}
 });
 window.ELMOS_PERFORMANCE=Object.freeze({snapshot:()=>({...perf.snapshot(),uid:st.uid?.hex??null,session:st.sessionIndex,version:document.body.dataset.appVersion})});
 document.addEventListener('click',e=>{if(e.target?.id==='performanceExport')download('ELMOS_PERFORMANCE_'+Date.now()+'.json',JSON.stringify(window.ELMOS_PERFORMANCE.snapshot(),null,2));});
 document.addEventListener('toggle',e=>{if(e.target?.id==='performanceDetails')perfRender(true);},true);
 let reconnectSsp3OnUsb=true;
 // Opt-in reconnect, restricted to previously authorised Web Serial ports.
 // A sensor probe uses register reads only. Never auto-program EEPROM/NVM.
 const autoReconnectKey='elmos-auto-reconnect-v1';
 // One-time safety reset after v0.7.129 caused live reconnection regressions.
 // Users can opt back in manually after confirming stable sensor operation.
 if(lsGet('elmos-auto-reconnect-v130-safety-reset')!=='1'){
  lsSet(autoReconnectKey,'0');
  lsSet('elmos-auto-reconnect-v130-safety-reset','1');
 }
 let autoReconnectEnabled=lsGet(autoReconnectKey)==='1';
 let autoReconnectTimer=null,autoReconnectBusy=false,autoReconnectSuppressed=false;
 let autoReconnectPromise=null;
 const bleRememberKey='elmos-ble-last-device-v1';
 const transportPreferenceKey='elmos-connection-transport-v1';
 function preferredTransport(){const value=lsGet(transportPreferenceKey);return value==='ble'||value==='usb'?value:lsGet(bleRememberKey)?'ble':'usb';}
 function setPreferredTransport(value){if(value!=='usb'&&value!=='ble')return;lsSet(transportPreferenceKey,value);if(value==='usb')cancelBleRetry();else cancelAutoReconnect();}
 let bleRetryTimer=null,bleRetryGeneration=0,bleRetryPort=null,bleRetryBusy=false;
 function cancelBleRetry(){clearTimeout(bleRetryTimer);bleRetryTimer=null;bleRetryGeneration++;bleRetryPort=null;}
 function bleRetrySafe(){return !sensorSearchStopped()&&preferredTransport()==='ble'&&uiReady&&autoReconnectEnabled&&!demoEnabled&&!window.ELMOS_ARCHIVE?.active&&!$('sscRecoveryDialog')?.open&&!$('plcStabilityDialog')?.open&&!programmerBusy&&!programmerViewOpen&&!recoveryBlocked()&&!recoveryNeedsRefresh;}
 function scheduleBleRetry(port=null){
  cancelBleRetry();bleRetryPort=port;const generation=bleRetryGeneration;let tries=0;
  const run=async()=>{
   if(generation!==bleRetryGeneration||!bleRetrySafe())return;
   if(st.port&&(st.port.transport!=='ble'||(st.readerAlive&&st.programmerConfirmed&&!st.adapterNoReply)))return;
   if(autoReconnectBlocked()||autoReconnectBusy||bleRetryBusy){bleRetryTimer=setTimeout(run,1800);return;}
   bleRetryBusy=true;tries++;let target=bleRetryPort;
   try{
    if(!target)target=await window.ELMOS_BLE?.known?.(lsGet(bleRememberKey));
    if(generation!==bleRetryGeneration||!bleRetrySafe())return;
    if(autoReconnectBlocked()||autoReconnectBusy){bleRetryTimer=setTimeout(run,1800);return;}
    if(!target){show('connMsg','Bluetooth-Gerät nicht freigegeben. Bitte einmal manuell auswählen.','warn');return;}
    bleRetryPort=target;
    if(st.port){if(!await disconnect()){bleRetryTimer=setTimeout(run,1800);return;}}
    if(generation!==bleRetryGeneration||!bleRetrySafe()||st.port)return;
    if(autoReconnectBlocked()||autoReconnectBusy){bleRetryTimer=setTimeout(run,1800);return;}
    erasePoints();st.calfit=null;st.calImage=null;st.programmedSnapshot=null;window.ELMOS_GUIDED?.onSensorReset?.({portDisconnected:true,preserveView:true});
    show('connMsg','Bluetooth wird erneut verbunden (Versuch '+tries+') …');
    await connect(target,{background:true});
    if(st.port===target&&st.readerAlive&&st.programmerConfirmed&&!st.adapterNoReply){show('connMsg','Bluetooth wieder verbunden. Aktuelle Ansicht bleibt erhalten; Sensorzustand neu prüfen.','success');return;}
    if(st.port===target)await disconnect();
    throw Error('Programmer nicht bestätigt');
   }catch(e){if(generation===bleRetryGeneration){show('connMsg','Bluetooth-Reconnect: '+e.message+' · weiterer Versuch folgt im Leerlauf.','warn');bleRetryTimer=setTimeout(run,Math.min(15000,2000*tries));}}
   finally{bleRetryBusy=false;}
  };bleRetryTimer=setTimeout(run,1800);
 }

 let autoReconnectAttempts=0,autoReconnectLastAt=0,autoReconnectLastError='';
 let autoPortInfo=null;
 function usbProgrammerFamily(info={}){
  const {usbVendorId:vid,usbProductId:pid}=info;
  if(vid===0x303a&&pid===0x1001)return 'esp';
  if(([0x2341,0x2a03].includes(vid)&&[0x8036,0x0036].includes(pid))||
     (vid===0x1b4f&&[0x9203,0x9204,0x9205,0x9206].includes(pid)))return 'pro';
  if(vid===0x0403&&pid===0x6001)return 'ssp3';
  return null;
 }
 function resolveProgrammer(info,automatic,manual){
  const family=usbProgrammerFamily(info);
  const candidate=family==='ssp3'?'ssp3':family?'bridge':null;
  if(automatic&&!candidate)throw Error('USB-Programmer nicht eindeutig erkannt. Bitte Adapter manuell auswählen und erneut verbinden. Keine Sensorbefehle gesendet.');
  if(!automatic&&candidate&&candidate!==manual)throw Error('USB-Kennung passt nicht zum gewählten Programmer. Automatische Erkennung wählen oder passenden USB-Port auswählen.');
  if(!automatic&&!['ssp3','bridge'].includes(manual))throw Error('Ungültiger Programmer.');
  return {adapter:automatic?candidate:manual,family};
 }
 function programmerHandshakeMatches(adapter,family,board,versionReply){
  if(adapter==='ssp3')return (!family||family==='ssp3')&&/(?:^|[\r\n])\s*@[0-9A-F]{2}\s+[0-9A-F]{2}\s+[0-9A-F]{2}\s+[0-9A-F]{2}(?=[\s\r\n:]|$)/i.test(versionReply||'');
  if(adapter!=='bridge'||family==='ssp3')return false;
  return board==='ESP32-C3 SuperMini'&&(!family||family==='esp')||board==='Arduino Pro Micro'&&(!family||family==='pro');
 }
 function cancelAutoReconnect(){clearTimeout(autoReconnectTimer);autoReconnectTimer=null}
 // Only pause a repeated destructive-to-RAM startup sequence after a complete
 // four-path failure with confirmed LOW / no edges at both PLC addresses.
 function allPlcStartsLow(attempts){
  const starts=attempts.filter(a=>['PLC START','PLC RECOVER START'].includes(a.command));
  return starts.length>=4&&starts.every(a=>a.result==='failed'&&a.addressProbes?.length===2&&a.addressProbes.every(p=>p.level===0&&p.echo==='LOW'&&p.edges===0&&p.result==='PLC_NO_VALID_FRAME'));
 }
 function plcNoEdgeHoldActive(){return !!st.port&&st.plcNoEdgeHold===st.sessionIndex;}
 function mayAutoReconnect(){
  // BLE reconnects an already confirmed adapter's sensor, never a USB port.
  const ble=preferredTransport()==='ble'||st.port?.transport==='ble';
  const transportReady=ble?!!(st.port?.transport==='ble'&&st.readerAlive&&st.programmerConfirmed&&!st.adapterNoReply):webSerialAvailable();
  return !hasUnresolvedNvmJournal()&&!stabilityReconnectHold&&!sensorSearchStopped()&&!plcNoEdgeHoldActive()&&!manualSensorReinitPending&&!$('smartTroubleshooterDialog')?.open&&!$('plcStabilityDialog')?.open&&!$('sscRecoveryDialog')?.open&&!$('plcSignalLoggerDialog')?.open&&(!st.port||st.programmerConfirmed)&&!programmerBusy&&!recoveryBlocked()&&!programmerViewOpen&&!programmerAwaitingFirmware()&&!recoveryNeedsRefresh&&uiReady&&autoReconnectEnabled&&!autoReconnectSuppressed&&!demoEnabled&&transportReady;
 }
 function autoReconnectBlocked(){
  return !!window.ELMOS_ONEWIRE_LAB_ACTIVE||st.closing||st.reinitRunning||st.startupRunning||st.magicRunning||
   st.powerCycleRunning||st.diagRunning||st.writing||st.nvmWorking||
   st.nvmAttempting||st.calTask||st.afeWriteActive||st.ramMeasurementStarting||
   st.bridgeReadBusy||usbConnectBusy||window.ELMOS_TEST_LOGGER?.isBusy();
 }
 function scheduleAutoReconnect(ms=5000){
  cancelAutoReconnect();
  if(!mayAutoReconnect()||(st.chip&&st.uid?.hex)||st.readOnlySensor)return;
  autoReconnectTimer=setTimeout(()=>{
   autoReconnectTimer=null;
   const task=attemptAutoReconnect();
   autoReconnectPromise=task;
   void task.finally(()=>{if(autoReconnectPromise===task)autoReconnectPromise=null}).catch(()=>{});
  },ms);
 }
 async function attemptAutoReconnect(){
  if(!mayAutoReconnect()||(st.chip&&st.uid?.hex)||st.readOnlySensor||autoReconnectBusy)return;
  if(autoReconnectBlocked()){scheduleAutoReconnect();return}
  autoReconnectBusy=true;autoReconnectAttempts++;
  autoReconnectLastAt=Date.now();autoReconnectLastError='';renderStatus();
  try{
   if(st.port&&st.readerAlive){
    // Reuse the proven MANUAL bridge initialization sequence, including
    // optional PLC RECOVER (volatile sensor RAM only) when normal access fails.
    // Auto reconnect is opt-in; NVM writes are NEVER invoked on this path.
    if(st.adapterKind==='bridge'){
     const port=st.port;
     st.psscRamRecovery=false;st.plcAddressVerified=false;st.plcAddressProbes=[];
     st.readOnlySensor=null;st.bridgeColdStart=null;st.bridgeV2BlankStart=null;st.bridgeV2I2cStart=null;st.uid=null;
     stopLive();
     logging('Auto-Connect: vollständige Bridge-Neuinitialisierung wie manuell; bei Bedarf temporäre PLC-RAM-Freigabe.');
     await firmware();
     await selectChipInterface();
     if(st.port!==port||st.closing||!st.readerAlive)throw Error(activeTransportLabel(port)+'-Verbindung während Auto-Connect unterbrochen.');
     if(!await bridgeHello())throw Error(activeTransportLabel(port)+'-Bridge nicht bereit.');
     await connectBridgeChip();
    }else await detect({requireUid:true,verifyPlcAddress:st.adapterKind==='ssp3'&&st.iface==='plc'});
    if(!st.chip||!st.uid?.hex)throw Error('Chipkennung beim Auto-Connect nicht bestätigt.');
    logging('Auto-Connect: Sensor-UID '+st.uid.hex+' über '+activeTransportLabel()+' bestätigt.');
   }else if(!st.port){
    const ports=await navigator.serial.getPorts();
    const matches=ports.filter(port=>{
     const info=port.getInfo?.()||{};
     if(st.adapterAuto)return !!usbProgrammerFamily(info);
     if(autoPortInfo?.usbVendorId!=null)
      return info.usbVendorId===autoPortInfo.usbVendorId&&
       info.usbProductId===autoPortInfo.usbProductId;
     return st.adapterAuto?!!usbProgrammerFamily(info):st.adapterKind==='ssp3'?info.usbVendorId===0x0403:!!usbProgrammerFamily(info)&&usbProgrammerFamily(info)!=='ssp3';
    });
    // Never guess when multiple devices have the same VID/PID.
    if(matches.length===1)await connect(matches[0]);
   }
  }catch(error){
   autoReconnectLastError=String(error.message||error);
   logging('Auto-Connect: Noch kein Sensor erkannt: '+autoReconnectLastError);
   st.chip=false;st.sensorLost=true;st.uid=null;stopLive();renderStatus();
   if(st.port?.transport==='ble'&&(st.adapterNoReply||!st.readerAlive)&&!bleRetryBusy&&bleRetrySafe())scheduleBleRetry(st.port);
  }finally{
   autoReconnectBusy=false;
   renderStatus();
   if(!st.chip||!st.uid?.hex)scheduleAutoReconnect(6000);
  }
 }
 const HELP={interface:'Schnittstelle zwischen Programmieradapter und Sensorchip. 1-Wire nutzt AODO (VDD, GND und AODO). Die Einstellung IF_CFG ändert die Programmer-Pins, nicht die NVM-Konfiguration des Sensors.',baud:'Baudrate des USB-UART zwischen Chrome und dem SSP3. Die Herstellersoftware verwendet 115200 Baud als Standard.',adcs:'ADC_S ist der unkompensierte 16-Bit-Druck-ADC. Der digitale Darstellungsbereich ist −32’768 bis +32’767 Digits. Der analoge Linearbereich ist davon unabhängig; die nötige Reserve hängt vom Sensor ab.',dsp_live:'DSP_S (Register 0x30) ist der skalierte DSP-Sensorausgang. Die Anzeige liest den Chipwert wiederholt und rechnet ihn mit dem konfigurierten DSP-Endwert (standardmässig ±32’000 Digits) in den gewählten Anzeigebereich um. Ein DSP-Wert allein belegt keine gültige Kalibrierung.',pga1:'Erste Druckverstärkungsstufe: 3.5×, 6×, 8.5× oder 11× (typische Werte laut Datenblatt 2023). Für gutes SNR möglichst hoch ohne Übersteuerung.',pga2:'Zweite Verstärkungsstufe: typische Faktoren 2× bis 10×. Der Gesamtfaktor ist PGA1 × PGA2.',offset:'17 DAC-Stufen von −400 bis +400 mV/V bezogen auf die Brückenspannung. Die Verschiebung liegt zwischen PGA1 und PGA2.',bridgePolarity:'Normal: SIP/SIN unverändert. Invertiert: SIP und SIN werden vor PGA1 intern vertauscht (CFG_AFE1 Bit 12). Änderungen werden erst nach bestätigter RAM-Rücklesung angezeigt und erfordern einen neuen Abgleich.',bridgeSupply:'Interne Brückenversorgung SVDD gemäss E703.11 CFG_AFE0 (0x1A), Bits 1:0: 2,4 V (Standard), 1,6 V oder 2,0 V. Die externe Sensorversorgung VDD muss bei 2,4 V mindestens 3,0 V, sonst mindestens 2,7 V betragen. Beim Wechsel bleiben die übrigen AFE0-Bits inklusive Brückengain unverändert. Nur nach Klick wird ins RAM geschrieben; EEPROM bleibt unverändert.',tempsource:'Die aktive Chipquelle CFG_AFE2.t_adc_src wird vor der Messung geprüft. Die Auswahl verändert keine Sensorregister. Für die Brückentemperatur sind zusätzliche Herstellerkoeffizienten erforderlich.',pressureunit:'Einheit für die Referenz- und Prüfdruckwerte. Für relative Kalibrierungen kann beispielsweise % mit 0 bis 100 gewählt werden. Referenzwerte müssen zum tatsächlichen Prüfstand passen. Einheitenwechsel erfordert neue Messpunkte.',dsp_limit:'Symmetrischer DSP-Endwert für die neue Kalibrierung. Standard ±32’000 Digits. ±30’000 lässt zusätzlich Reserve. Der Wert verändert die berechneten Koeffizienten sowie DSP-Soll und Fehlerumrechnung; er ist keine Hardware-Clipping-Grenze.',ram:'PGA1, Offset und PGA2 werden mit jeder Pfeiltaste sofort ausschliesslich in CFG_AFE1 0x1C im RAM geändert und rückgelesen. Kein NVM-/EEPROM-Schreiben. Boot-/Kommunikationsregister werden kontrolliert.',};
 const h=P.hx;
 const fmt=n=>n===null||n===undefined||!Number.isFinite(n)?'—':Math.round(n).toLocaleString('de-CH');
 const now=()=>new Date().toLocaleTimeString('de-CH',{hour12:false});
 const show=(id,text,type='')=>{const e=$(id);if(!e)return;if(id==='configPreview')e.hidden=false;if((type==='warn'||type==='error'||type==='success')&&(e.textContent!==text||e.className!=='callout '+type)){debugAppend(type==='error'?'errors':'events',{kind:'uiMessage',id,severity:type,message:String(text),step:currentStep})}e.textContent=text;e.className='callout'+(type?' '+type:'')};
 const logging=t=>{const message=String(t);if(message.startsWith('TX '))debugAppend('usb',{direction:'TX',message});else debugAppend('events',{kind:'application',message,step:currentStep});if(window.ELMOS_ARCHIVE?.active&&(st.calTask||st.writing||st.nvmWorking))window.ELMOS_ARCHIVE.trace(t);st.log.push(now()+'  '+t);if(st.log.length>500)st.log.shift();$('usbLog').textContent=st.log.slice(-90).join('\n')};

 // Support snapshot only: never issue a serial command or change a calibration.

 // Error-triggered browser-side capture. No additional bus operations, no GPIO sampling.
 const SESSION_LOG_VERSION='1.2.0',SESSION_LOG_LIMIT=328,SESSION_ERROR_LIMIT=8,SESSION_CAPTURE_MS=30000,SESSION_CAPTURE_COMMANDS=40;
 let sessionLog=[],sessionFaults=[],sessionDropped=0,sessionSeq=0,sessionFaultDropped=0,sessionLogEnabled=true,sessionCapture=null;
 function sessionPhase(command=''){
  if(st.nvmWorking||st.nvmAttempting)return 'NVM-Programmierung';
  if(/^NVM READ\b/i.test(command))return 'NVM-Lesen';
  if(/^NVM\b/i.test(command))return 'NVM / Freigaben';
  if(/^RAMR\b/i.test(command)&&!st.liveReadPromise)return 'RAM-Blocklesen';
  if(st.afeWriteActive)return 'AFE / RAM';
  if(st.reinitRunning||st.startupRunning||st.powerCycleRunning||st.magicRunning||autoReconnectBusy||usbConnectBusy)return 'Verbindung / Start';
  if(st.diagRunning||owLabBusy)return 'Diagnose';
  if(st.calTask||st.writing||st.ramMeasurementStarting)return 'Abgleich / RAM';
  if(st.bridgeReadBusy)return 'Blocklesen';
  if(st.liveReadPromise||st.live)return 'Messung / Live';
  return 'Allgemein';
 }
 function sessionStart(text,queuedAt,timeout){
  if(!sessionLogEnabled||demoEnabled)return null;
  const secret=/^\s*BLE\b/i.test(text);
  return {id:++sessionSeq,at:new Date().toISOString(),session:st.sessionIndex,transport:activeTransportLabel(),interface:st.iface,phase:sessionPhase(text),command:secret?'BLE [geschützt]':String(text).slice(0,512),secret,timeoutMs:timeout,queueMs:Math.max(0,Math.round((performance.now()-queuedAt)*10)/10),started:performance.now(),sent:false};
 }
 function sessionCaptureActive(now=Date.now()){
  if(!sessionLogEnabled||!sessionCapture)return false;
  if(now>=sessionCapture.deadline||sessionCapture.session!==st.sessionIndex||sessionCapture.transport!==activeTransportLabel()||sessionCapture.remaining<=0){
   sessionCapture.record.closedReason=now>=sessionCapture.deadline?'Zeitlimit':sessionCapture.remaining<=0?'Befehlslimit':'Verbindung gewechselt';sessionCapture=null;return false;
  }
  return true;
 }
 function sessionStopCapture(reason){if(sessionCapture){sessionCapture.record.closedReason=reason;sessionCapture=null}}
 function sessionPush(row){
  if(!sessionLogEnabled||demoEnabled)return;
  const now=Date.now(),active=sessionCaptureActive(now);
  if(!active&&row.status!=='Fehler')return;
  if(!active){
   const fault={id:row.id,session:row.session,transport:row.transport,trigger:row,followUp:[],gpioTraces:[],startedAt:row.at,deadline:new Date(now+SESSION_CAPTURE_MS).toISOString(),closedReason:null};
   sessionFaults.push(fault);
   if(sessionFaults.length>SESSION_ERROR_LIMIT){
    const removed=sessionFaults.shift();sessionFaultDropped++;
    const oldId=removed.id,oldLength=sessionLog.length;sessionLog=sessionLog.filter(x=>x.captureId!==oldId);sessionDropped+=oldLength-sessionLog.length;
   }
   sessionCapture={record:fault,session:row.session,transport:row.transport,deadline:now+SESSION_CAPTURE_MS,remaining:SESSION_CAPTURE_COMMANDS};
   sessionLog.push({...row,captureId:fault.id,role:'Auslöser'});
  }else{
   const cap=sessionCapture;
   const entry={...row,captureId:cap.record.id,role:'Folgebefehl'};
   cap.record.followUp.push(entry);sessionLog.push(entry);cap.remaining--;
   if(cap.remaining<=0)sessionStopCapture('Befehlslimit');
  }
 }
 function sessionFinish(row,answer,error){
  if(!row)return;
  try{
   // Successful normal commands are not retained outside an incident window.
   if(!error&&!sessionCaptureActive())return;
   const {started,secret,...safe}=row;
   const raw=error?.adapterReply??answer;
   sessionPush({...safe,durationMs:Math.max(0,Math.round((performance.now()-started)*10)/10),status:error?'Fehler':typeof answer==='string'?'Antwort erhalten':'Keine Antwort erfasst',reply:secret?'[geschützt]':typeof raw==='string'?raw.slice(0,2048):'',replyTruncated:!secret&&typeof raw==='string'&&raw.length>2048,error:error?(secret?'BLE-Befehl fehlgeschlagen (Details geschützt)':String(error.message||error).slice(0,512)):null});
  }catch(_){/* Diagnostics must never affect command completion. */}
 }
 function sessionValidationFailure(command,error,reply='',phase=null){
  if(!sessionLogEnabled||demoEnabled)return;
  try{sessionPush({id:++sessionSeq,at:new Date().toISOString(),session:st.sessionIndex,transport:activeTransportLabel(),interface:st.iface,phase:phase||sessionPhase(command),command:String(command).slice(0,512),status:'Fehler',sent:false,queueMs:null,durationMs:null,reply:typeof reply==='string'?reply.slice(0,2048):'',replyTruncated:typeof reply==='string'&&reply.length>2048,error:String(error.message||error).slice(0,512),kind:'protocol-validation'})}catch(_){}
 }
 function sessionProtocolFailure(addr,error,command,reply){sessionValidationFailure(command||('Register 0x'+h(addr)+' · Antwortprüfung'),error,reply)}
 function sessionSnapshot(){const active=sessionCaptureActive();return {schema:'ELMOS-SESSION-LOG-v2',version:SESSION_LOG_VERSION,exportedAt:new Date().toISOString(),enabled:sessionLogEnabled,active,limits:{commands:SESSION_LOG_LIMIT,faults:SESSION_ERROR_LIMIT,followUpPerFault:SESSION_CAPTURE_COMMANDS,captureMs:SESSION_CAPTURE_MS},dropped:sessionDropped,faultsDropped:sessionFaultDropped,entries:sessionLog.slice(),faults:sessionFaults.slice(),limitations:['Nur Fehler und begrenzte Folgekommunikation werden gespeichert; keine Historie erfolgreicher Befehle im Normalbetrieb.','Folgebefehle sind zeitlich zugeordnet, nicht zwingend Wiederholungen.','Browser-Programmer-Kommunikation; GPIO4-Flanken sind nur bei ausdrücklich angeforderten Einzel-Lesetraces mit kompatibler USB-Firmware enthalten. Der ursprüngliche Fehler wurde nicht auf GPIO4 aufgezeichnet.','Antwort erhalten bedeutet nicht automatisch CRC oder Registerinhalt verifiziert.','Bis zu zwei Wiederholungen bestätigter normaler Lesebefehle nach CRC-/Format-/No-Frame-Fehlern; ESP32-Timeouts erst nach eindeutiger BRIDGE_INFO-Synchronisierung. Keine automatische Wiederholung von Schreibbefehlen oder unbestätigten Sitzungen.','SSP3-Sonderbursts und exklusive GPIO4-Diagnosen sind separat protokolliert.','Nur RAM im Browser; Reload löscht den Verlauf. BLE-Kommandos und Antworten sind geschützt.']}}
 function openSessionLogger(){
  let d=$('sessionLoggerDialog');
  if(!d){
   d=document.createElement('dialog');d.id='sessionLoggerDialog';d.style.cssText='width:min(1350px,96vw);max-width:96vw;max-height:92vh;padding:18px;border:1px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink)';
   d.innerHTML='<div class="between"><h2 style="margin:0">Fehlerlogger · v1.2.0</h2><button id="sessionLogClose" type="button">Zurück</button></div><p>Automatische Fehleraufzeichnung für USB und Bluetooth. Im Normalbetrieb werden keine erfolgreichen Befehle gespeichert. Erst bei einem Kommunikations- oder Prüfungsfehler werden der Auslöser und die nächsten Befehle, inklusive vorhandener Wiederholungen, erfasst. Ein normaler, bestätigter PLC-Lesezugriff kann bei CRC-/No-Frame-Fehler einmal wiederholt werden. Kein automatisches Wiederholen von Schreibbefehlen oder Timeouts. Mit V0.42.0 über USB wird der zulässige Wiederholungsversuch mit GPIO4-Flanken aufgezeichnet; der erste Fehler bleibt ein Adapterprotokoll. Maximal vier Einzeltraces je Fehleraufnahme.</p><div class="flex"><label><input type="checkbox" id="sessionLogEnabled"> Fehlertrigger bereit (Standard: ein)</label><button id="sessionLogRefresh" type="button">Aktualisieren</button><button id="sessionLogExport" type="button">JSON exportieren</button><button id="sessionLogClear" type="button">Verlauf löschen</button></div><div class="flex"><label>Bereich <select id="sessionLogPhase"><option value="">Alle</option></select></label><label>Suche <input id="sessionLogSearch" placeholder="Befehl, Register, Fehler"></label><label><input id="sessionLogOnlyFaults" type="checkbox"> Nur Fehler</label></div><p id="sessionLogSummary" role="status"></p><div class="flex"><label>GPIO4-Fehlertrace <select id="sessionLogTrace"></select></label><button id="sessionLogTraceView" type="button">Signal im Viewer öffnen</button><button id="sessionLogTraceExport" type="button">Signal-JSON exportieren</button></div><p id="sessionLogTraceHint" class="muted small"></p><p class="muted small">Je Fehleraufnahme maximal 30 Sekunden oder 40 Folgebefehle, je nachdem was zuerst erreicht wird. Bis zu acht Aufnahmen bleiben im Speicher; danach wird die älteste ersetzt. Daten können Sensor-/Kalibrierwerte enthalten; nur gezielt weitergeben.</p><div style="overflow:auto;max-height:50vh"><table style="width:100%;font-size:12px;table-layout:auto"><thead><tr><th>Zeit / Sitzung</th><th>Transport / Bereich</th><th>TX · Befehl</th><th>RX · Antwort / Fehler</th><th>Queue / Befehlsdauer</th></tr></thead><tbody id="sessionLogRows"></tbody></table></div>';
   document.body.append(d);
   const traces=()=>sessionFaults.flatMap(f=>(f.gpioTraces||[]).map((t,i)=>({key:f.id+':'+i,t,f})));
   const getTrace=()=>traces().find(x=>x.key===$('sessionLogTrace').value)?.t;
   const traceReport=t=>({schema:'ELMOS-HANDSHAKE-TRACE-v2',kind:'READ_RETRY',createdAt:t.at,firmware:t.firmware,nvmWrites:0,runs:[{mode:2,raw:t.raw}]});
   const render=()=>{
    const traceSelect=$('sessionLogTrace'),oldTrace=traceSelect.value,available=traces();traceSelect.replaceChildren(...available.map(x=>new Option('Aufnahme '+x.f.id+' · Register '+x.t.address+' · '+x.t.status,x.key)));if(available.some(x=>x.key===oldTrace))traceSelect.value=oldTrace;
    $('sessionLogTraceView').disabled=!getTrace();$('sessionLogTraceExport').disabled=!getTrace();$('sessionLogTraceHint').textContent=available.length?available.length+' GPIO4-Einzeltraces · auch ohne erneute Aufnahme analysierbar.':(debugTrace.bridgeInfo?.capabilities?.includes('PLC_READ_TRACE_V1')?'Noch kein zulässiger GPIO4-Wiederholungsversuch aufgezeichnet.':'GPIO4-Wiederholungsaufzeichnung benötigt V0.42.0 und USB.');
    $('sessionLogEnabled').checked=sessionLogEnabled;
    const select=$('sessionLogPhase'),selected=select.value;
    select.replaceChildren(new Option('Alle',''),...Array.from(new Set(sessionLog.map(x=>x.phase))).sort().map(v=>new Option(v,v)));select.value=[...select.options].some(o=>o.value===selected)?selected:'';
    const q=$('sessionLogSearch').value.trim().toLowerCase(),phase=select.value,only=$('sessionLogOnlyFaults').checked;
    const rows=sessionLog.filter(x=>(!phase||x.phase===phase)&&(!only||x.status==='Fehler')&&(!q||[x.command,x.reply,x.error,x.phase,x.transport].join(' ').toLowerCase().includes(q)));
    $('sessionLogSummary').textContent=(!sessionLogEnabled?'Fehlertrigger aus':sessionCaptureActive()?'Fehleraufnahme läuft':'Bereit · keine laufende Aufnahme')+' · '+sessionFaults.length+' Fehleraufnahmen · '+sessionLog.length+' Einträge · '+sessionFaultDropped+' ältere Aufnahmen verworfen · '+rows.length+' Treffer';
    const body=$('sessionLogRows');body.replaceChildren();
    for(const x of rows.slice(-300).reverse()){
     const tr=body.insertRow();if(x.status==='Fehler')tr.style.fontWeight='600';
     for(const v of [x.at+' / '+x.session,x.transport+' · '+x.phase+' · Aufnahme '+x.captureId,x.command,x.role+' · '+x.status+' · '+(x.error||x.reply||'–'),x.durationMs==null?'–':x.queueMs+' / '+x.durationMs+' ms']){
      const td=tr.insertCell();td.textContent=v;td.style.cssText='vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere;max-width:390px;padding:6px';
     }
    }
   };
   $('sessionLogRefresh').onclick=render;$('sessionLogPhase').onchange=render;$('sessionLogSearch').oninput=render;$('sessionLogOnlyFaults').onchange=render;
   $('sessionLogEnabled').onchange=()=>{sessionLogEnabled=$('sessionLogEnabled').checked;if(!sessionLogEnabled)sessionStopCapture('Manuell deaktiviert');render()};
   $('sessionLogExport').onclick=()=>download('ELMOS_SESSION_LOG_'+Date.now()+'.json',JSON.stringify(sessionSnapshot(),null,2));
   $('sessionLogClear').onclick=()=>{if(!window.confirm('Sitzungsverlauf und Fehlerkontexte löschen?'))return;sessionStopCapture('Gelöscht');sessionLog=[];sessionFaults=[];sessionDropped=0;sessionFaultDropped=0;render()};
   $('sessionLogTraceExport').onclick=()=>{const t=getTrace();if(t)download('ELMOS_GPIO4_READ_RETRY_'+Date.now()+'.json',JSON.stringify(traceReport(t),null,2))};
   $('sessionLogTraceView').onclick=()=>{const t=getTrace();if(!t)return;d.close();openSignalLogger(traceReport(t))};
   $('sessionLogClose').onclick=()=>d.close();
  }
  $('sessionLogRefresh').click();if(!d.open)d.showModal();
 }
 document.addEventListener('click',e=>{if(e.target.closest?.('[data-session-logger]')){e.preventDefault();openSessionLogger()}});
 const debugLimit=100000, debugEventLimit=20000;
 function newDebugTrace(){
  return {startedAt:new Date().toISOString(),usb:[],events:[],errors:[],dropped:{usb:0,events:0,errors:0},ramReads:{},nvmReads:{},originalNvm:null,versionReply:null,bridgeInfo:null,gate:null,gateKey:''};
 }
 let debugTrace=newDebugTrace();
 function debugAppend(kind,data){
  const list=debugTrace[kind],limit=kind==='usb'?debugLimit:debugEventLimit;
  // Drop a chunk, not a single array element on each live read. Report any loss.
  if(list.length>=limit){const count=Math.ceil(limit/10);list.splice(0,count);debugTrace.dropped[kind]+=count}
  const entry={at:new Date().toISOString(),session:st.sessionIndex,...data};
  list.push(entry);window.ELMOS_ONEWIRE_LAB_CAPTURE?.(kind,entry);
 }
 function debugValue(value){
  // Keep repeated references, but not host objects, promises or cycles.
  const ancestors=[];
  return JSON.parse(JSON.stringify(value,function(key,v){
   if(typeof v==='bigint')return String(v);
   if(typeof v==='function')return undefined;
   if(v instanceof Error)return {name:v.name,message:v.message,stack:v.stack};
   if(v&&typeof v==='object'){
    if(v===st.port||v===st.reader||v instanceof Promise)return undefined;
    if(v instanceof Map)return Object.fromEntries(v);
    if(v instanceof Set)return [...v];
    if(ArrayBuffer.isView(v))return Array.from(v);
    if(v instanceof Date)return v.toISOString();
    if(!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)return undefined;
    while(ancestors.length&&ancestors[ancestors.length-1]!==this)ancestors.pop();
    if(ancestors.includes(v))return '[circular]';
    ancestors.push(v);
   }
   return v===undefined?null:v;
  })??'null');
 }
 function debugRead(kind,address,value){
  const entry={value,hex:'0x'+value.toString(16).toUpperCase().padStart(4,'0'),at:new Date().toISOString(),session:st.sessionIndex,uid:st.uid?.hex??null};
  debugTrace[kind][address]=entry;window.ELMOS_ONEWIRE_LAB_CAPTURE?.(kind,{address,...entry});
  if(kind==='ramReads'){perf.add('ramWords');perf.record(perfContext(),address,value);}else if(kind==='nvmReads')perf.add('nvmWords');
 }
 function debugGateSnapshot(context){
  const w=st.nvmBackup,ram=st.regs[0x06],hasWords=Array.isArray(w)&&w.length===64,proof=st.bridgeColdStart;
  const check=(ok,actual,expected)=>({ok:ok==null?null:!!ok,actual:actual??null,expected});
  const bridge=st.adapterKind==='bridge',timed=!!st.expertOutputPlan?.timedOneWire;
  const startup=hasWords?CAL.oneWireStartupStatus(w):null;
  const checks={
   sensorConnected:check(!!st.port&&!!st.chip&&st.mode==='usb',{port:!!st.port,chip:!!st.chip,mode:st.mode},'USB + chip'),
   verificationComplete:check(context.verified,context.verified,true),
   nvmBackupVerified:check(st.nvmBackupVerified&&hasWords,{verified:st.nvmBackupVerified,length:w?.length},'64 verified words'),
   currentNvmBackup:check(hasCurrentNvmBackup(),hasCurrentNvmBackup(),true),
   planPresent:check(!!st.calImage,!!st.calImage,true),
   uidMatch:check(hasWords&&!!st.uid?.hex&&st.uid.ser0===w[0]&&st.uid.ser1===w[1],{uid:st.uid?.hex,ser0:st.uid?.ser0,ser1:st.uid?.ser1,backupSer0:w?.[0],backupSer1:w?.[1]},'same UID'),
   originalCrc16:check(hasWords?CAL.crc16(w)===w[63]:null,hasWords?{computed:CAL.crc16(w),stored:w[63]}:null,'match'),
   originalFactoryCrc8:check(hasWords?CAL.crc8(w)===(w[15]>>>8):null,hasWords?{computed:CAL.crc8(w),stored:w[15]>>>8}:null,'match'),
   plcAddressVerified:check(st.plcAddressVerified,st.plcAddressVerified,true),
   plcAddressMatchesNvm:check(hasWords?P.plcAddressFromConfig(w[17],w[19])===st.plcAddress:null,{live:st.plcAddress,nvm:hasWords?P.plcAddressFromConfig(w[17],w[19]):null},'match'),
   originalStartupValid:check(startup?.ok,startup,'valid'),
   timedSelection:check(timed?context.timedChecked&&!context.timedDisabled:null,{requested:timed,checked:context.timedChecked,disabled:context.timedDisabled},'checked and enabled when requested'),
   timedAodoPinBlocked:check(timed&&hasWords?CAL.aodoPinBlocked(w):null,hasWords?CAL.aodoPinBlocked(w):null,true),
   timedRamEqualsNvm:check(timed&&hasWords?nvmSessionTimedRamMatches(w,ram):null,{ram,nvm:w?.[17],startupCom:hasWords?w[18]>>>14:null},'equal or validated temporary PLC RAM mode (0x6C04 / 0x6C05 with startup_com=1)'),
   timedNoRamRecovery:check(timed&&bridge?(!st.psscRamRecovery||(nvmSessionBetaSupported()&&nvmSessionOriginalCurrent()&&bridgeColdStartVerified())):null,!!st.psscRamRecovery,'direct or verified recovery'),
   timedNoColdStartAfeRestore:check(timed&&bridge?!st.coldStartAfeRestored:null,!!st.coldStartAfeRestored,false),
   timedPowerEnabled:check(timed&&bridge?st.sensorPowerEnabled:null,!!st.sensorPowerEnabled,true),
   bridgeBoard:check(timed&&bridge?st.bridgeBoard==='ESP32-C3 SuperMini':null,st.bridgeBoard,'ESP32-C3 SuperMini'),
   bridgeGenericRam:check(timed&&bridge?st.bridgeGenericRam===true:null,st.bridgeGenericRam,true),
   bridgeUserNvm:check(timed&&bridge?st.bridgeUserNvm===true:null,st.bridgeUserNvm,true),
   bridgeOutputNvm:check(timed&&bridge?st.bridgeOutputNvm===true:null,st.bridgeOutputNvm,true),
   bridgeCalibrationNvm:check(timed&&bridge?!!st.bridgeCalibrationNvm:null,st.bridgeCalibrationNvm,true),
   bridgeProofPort:check(timed&&bridge?!!st.port&&proof?.port===st.port:null,!!st.port&&proof?.port===st.port,true),
   bridgeProofSession:check(timed&&bridge?proof?.session===st.sessionIndex:null,{proof:proof?.session,current:st.sessionIndex},'match'),
   bridgeProofUid:check(timed&&bridge?!!st.uid?.hex&&proof?.uid===st.uid.hex:null,{proof:proof?.uid,current:st.uid?.hex},'match'),
   bridgeProofInterface:check(timed&&bridge?!!proof&&(st.iface==='i2c'?proof.iface==='i2c':st.iface==='plc'&&proof.iface!=='i2c'):null,{proof:proof?.iface,current:st.iface},'match'),
   bridgeColdStartVerified:check(timed&&bridge?bridgeColdStartVerified():null,bridge?bridgeColdStartVerified():null,true),
   bridgeCombinedRecoveryReady:check(timed&&bridge?bridgeCombinedRecoveryReady():null,bridge?bridgeCombinedRecoveryReady():null,true),
   timedOneWireReady:check(timed?timedOneWireReady(w):null,timed?timedOneWireReady(w):null,true)
  };
  return {...context,at:new Date().toISOString(),checks,failedChecks:Object.keys(checks).filter(k=>checks[k].ok===false)};
 }
 function recordDebugGate(context){
  try{
   const key=JSON.stringify({...context,ram:st.regs[0x06],nvm:st.nvmBackup?.[17],caps:[st.bridgeGenericRam,st.bridgeUserNvm,st.bridgeOutputNvm,st.bridgeCalibrationNvm],proof:[st.bridgeColdStart?.uid,st.bridgeColdStart?.session],uid:st.uid?.hex,recovery:st.psscRamRecovery,afeRestore:st.coldStartAfeRestored,session:st.sessionIndex,step:currentStep});
   if(key===debugTrace.gateKey)return;
   debugTrace.gateKey=key;
   debugTrace.gate=debugGateSnapshot(context);
   debugAppend('events',{kind:'nvmGate',step:currentStep,reason:context.reason,disabled:context.disabled,failedChecks:debugTrace.gate.failedChecks});
  }catch(error){debugAppend('errors',{kind:'debugGate',message:String(error.message||error)})}
 }
 function exportFullDebug(){
  const status=$('fullDebugStatus');
  try{
   const fields={};
   for(const e of document.querySelectorAll('input[id],select[id],textarea[id]')){
    if(['password','file','hidden','button','submit'].includes(e.type)||/password|token|secret|archivepath|email|phone/i.test(e.id))continue;
    fields[e.id]={value:e.type==='checkbox'||e.type==='radio'?e.checked:e.value,disabled:e.disabled};
   }
   const messages={};
   for(const e of document.querySelectorAll('.callout[id], [role="status"][id], #nvmProgress, #backupProgress, #nvmDiff')){
    if(/archivepath|archivefolder/i.test(e.id))continue;
    messages[e.id]={text:e.textContent,hidden:e.hidden,className:e.className};
   }
   let gate=null;try{gate=debugGateSnapshot({...debugTrace.gate,checks:undefined,failedChecks:undefined,reason:debugTrace.gate?.reason??null,uiMessage:$('nvmWritePrereq')?.textContent,disabled:$('nvmProgram')?.disabled,verified:debugTrace.gate?.verified??null,timedChecked:$('outputTimedOneWire')?.checked,timedDisabled:$('outputTimedOneWire')?.disabled})}catch(error){debugAppend('errors',{kind:'exportGate',message:String(error.message||error)})}
   const packageData={
    schema:'elmos-e70311-full-debug',schemaVersion:1,sessionCommandLog:sessionSnapshot(),appVersion:document.body.dataset.appVersion,exportedAt:new Date().toISOString(),
    environment:{userAgent:navigator.userAgent,language:navigator.language,platform:navigator.platform,demo:demoEnabled},
    session:{index:st.sessionIndex,startedAt:st.sessionStartedAt,port:serialPortInfo(st.port),uid:st.uid?.hex,traceStartedAt:debugTrace.startedAt},
    programmer:{adapter:st.adapterKind,automatic:st.adapterAuto,confirmed:st.programmerConfirmed,usbFamily:st.programmerFamily,board:st.bridgeBoard,firmware:st.firmware,versionReply:debugTrace.versionReply,bridgeInfo:debugTrace.bridgeInfo},
    workflow:{classicStep:currentStep,visiblePanels:[...document.querySelectorAll('[data-panel]:not([hidden]),[aria-current="step"]')].filter(e=>e.getClientRects().length).map(e=>({panel:e.dataset.panel??null,id:e.id,text:e.getAttribute('aria-label')||null})),activeElement:document.activeElement?.id,fields,messages},
    nvm:{original:debugTrace.originalNvm,latestVerifiedBackup:st.nvmBackup,backupVerified:st.nvmBackupVerified,backupProof:st.nvmBackupProof,plannedImage:st.calImage,latestReadWords:debugTrace.nvmReads,missingWordAddresses:Array.from({length:64},(_,i)=>i*2).filter(a=>!(a in debugTrace.nvmReads)),programmedSnapshot:st.programmedSnapshot,aodoSdaTrial:aodoSdaTrialRecord(),aodoSdaRecoveryActive:aodoSdaRecoveryActive()},
    ram:{cachedRegisters:st.regs,readbacks:debugTrace.ramReads,registerNames:REG_NAMES,missingKnownRegisterAddresses:Object.keys(REG_NAMES).map(Number).filter(address=>!(address in debugTrace.ramReads)),boot:st.boot},
    calibration:{points:st.calpoints,fit:st.calfit,verification:st.calValidation,afe:st.afe,adc:st.adc,dsp:st.dsp,outputPlan:st.expertOutputPlan},
    nvmGate:gate,gateAtLastRender:debugTrace.gate,
    state:Object.fromEntries(Object.entries(st).filter(([k])=>!['port','reader','readerPromise','cmdQueue','responseWait','liveReadPromise','timeout','log'].includes(k))),
    logs:{usb:debugTrace.usb,events:debugTrace.events,errors:debugTrace.errors,dropped:debugTrace.dropped,limits:{usb:debugLimit,events:debugEventLimit,errors:debugEventLimit}},
    limitations:['No hardware commands are issued by export. Register values are cached, not a fresh complete dump. Missing and stale values are possible; see timestamps and UID.','NVM readbacks may span multiple operations; only explicitly verified images represent a complete verified snapshot.','Physical VDD and actual startup timing require measurement.','Session logs are held in memory; reload clears them; limits and dropped counts are reported.']
   };
   const json=JSON.stringify(debugValue(packageData),null,2);
   download('ELMOS_E70311_FULL_DEBUG_v'+packageData.appVersion+'_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json',json);
   if(status)status.textContent='Debug-Paket erstellt · '+Math.round(json.length/1024)+' KiB · keine Sensorbefehle ausgeführt.';
  }catch(error){
   debugAppend('errors',{kind:'export',message:String(error.message||error),stack:error.stack});
   if(status)status.textContent='Debug-Export fehlgeschlagen: '+error.message;
  }
 }
 window.addEventListener('error',e=>debugAppend('errors',{kind:'javascript',message:e.message,filename:e.filename,line:e.lineno,column:e.colno,stack:e.error?.stack}));
 window.addEventListener('unhandledrejection',e=>debugAppend('errors',{kind:'unhandledrejection',message:String(e.reason?.message||e.reason),stack:e.reason?.stack}));

 const hexWords=arr=>arr.map(x=>P.hx(x,2)).join(' ');
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const sameBoot=(a,b)=>!!a&&!!b&&LOCKED.every(k=>a[k]===b[k]);
 // Background probes must not publish a provisional chip connection before UID verification.
 function confirmedSensorForUi(){return !!st.chip&&(!autoReconnectBusy||!!st.uid?.hex)}
 function activeTransportLabel(port=st.port){return port?.transport==='ble'?'Bluetooth':'USB';}
 // Offer Smart USB only after an explicit failed manual attempt in this port session.
 let manualSensorReinitFailedSession=null,manualSensorReinitPending=false;
 let sensorSearchStopSession=null;
 function sensorSearchStopped(){return !!st.port&&sensorSearchStopSession===st.sessionIndex;}
 function checkSensorSearchStop(){if(sensorSearchStopped())throw Error('Sensor-Suche abgebrochen');}
 function sensorSearchActive(){return !!(usbConnectBusy||autoReconnectBusy||st.reinitRunning||manualSensorReinitPending);}
 function sensorSearchDraining(){return sensorSearchStopped()&&sensorSearchActive();}
 function sensorSearchCancellable(){return !demoEnabled&&!!st.port&&st.programmerConfirmed&&!sensorSearchStopped()&&!st.chip&&!st.readOnlySensor&&!st.writing&&!st.nvmWorking&&!st.nvmAttempting&&!st.calTask&&!st.afeWriteActive&&!hasUnresolvedNvmJournal()&&!recoveryBlocked()&&(sensorSearchActive()||(autoReconnectEnabled&&!autoReconnectSuppressed&&!stabilityReconnectHold));}
 async function signalSensorStartCancel(){const p=st.port,t=st.responseWait;if(!p||p.transport==='ble'||!t?.sensorStartCancelable||!p.writable||!sensorSearchStopped())return;try{for(let i=0;i<50&&p.writable.locked&&st.responseWait===t&&st.port===p;i++)await sleep(10);if(st.port!==p||st.responseWait!==t||p.writable.locked||!sensorSearchStopped())return;const w=p.writable.getWriter();try{await w.write(new Uint8Array([33]));logging('Sensor-Suche: Firmware-Abbruchsignal gesendet.');}finally{w.releaseLock();}}catch(e){logging('Sensor-Abbruchsignal nicht bestätigt: '+e.message);}}
 function requestSensorSearchStop(){if(!sensorSearchCancellable())return;sensorSearchStopSession=st.sessionIndex;stabilityReconnectHold=true;autoReconnectSuppressed=true;cancelAutoReconnect();cancelBleRetry();manualSensorReinitFailedSession=null;for(const item of runningOperations){if(item.sensorSearch)item.cancelled=true;}if(st.responseWait?.commandName)logging('Sensorsuche abgebrochen: '+st.responseWait.commandName+' · seit '+(Date.now()-st.responseWait.startedAt)+' ms · '+(st.responseWait.sensorStartCancelable?'Firmware-Abbruch möglich':'Antwort abwarten'));void signalSensorStartCancel();show('connMsg',sensorSearchDraining()?'Sensorsuche wird beendet. Laufender Programmer-Befehl wird sicher abgeschlossen.':'Sensorsuche beendet. Programmer bleibt verbunden.','warn');renderStatus();renderOperationProgress();}
 function renderSensorStopButton(parent,id){
  if(id!=='operationSearchStopButton'||!parent)return;
  const panel=parent;parent=$('operationProgressActions')||parent;
  const visibleOperations=runningOperations.filter(item=>!item.cancelled);
  const operation=visibleOperations.filter(item=>item.blocking).at(-1)||visibleOperations.at(-1);
  let b=$(id);if(!b){b=document.createElement('button');b.type='button';b.id=id;b.className='sensor-search-cancel';b.addEventListener('click',requestSensorSearchStop);parent.append(b);}
  b.hidden=panel.hidden||!operation?.sensorSearch||!sensorSearchActive()||!sensorSearchCancellable();b.disabled=b.hidden;b.textContent='Abbrechen';if(parent.id==='operationProgressActions')parent.hidden=b.hidden;
 }
 function renderSensorReconnect(){
  const banner=$('sensorReconnectBanner'),button=$('sensorReconnectButton'),message=$('sensorReconnectMessage');
  if(!banner||!button||!message)return;
  if($('operationProgress'))renderSensorStopButton($('operationProgress'),'operationSearchStopButton');
  const autoInfo=$('sensorAutoReconnectStatus');
  const ble=st.port?.transport==='ble',transport=activeTransportLabel();
  const visible=!demoEnabled&&!!st.port&&!confirmedSensorForUi()&&!st.readOnlySensor&&!st.closing;
  banner.hidden=!visible;
  if(!st.port||st.closing||st.readOnlySensor||(st.chip&&st.uid?.hex)||manualSensorReinitFailedSession!==st.sessionIndex)manualSensorReinitFailedSession=null;
  if(!visible)return;
  if(autoInfo){
   const recoveryOpen=!!$('sscRecoveryDialog')?.open;
   const smartOpen=!!$('smartTroubleshooterDialog')?.open;
   const active=autoReconnectEnabled&&!autoReconnectSuppressed&&!stabilityReconnectHold&&!plcNoEdgeHoldActive()&&!programmerAwaitingFirmware()&&!recoveryOpen&&!smartOpen;
   // Attempts, timestamps and transient errors stay in the diagnosis log.
   // A stable message prevents the banner from changing on every retry.
   const autoText=sensorSearchStopped()?'Auto-Connect pausiert · Manuelle Neuinitialisierung erforderlich.':ble&&!st.readerAlive?(autoReconnectEnabled?'Bluetooth unterbrochen · Wiederverbindung im Leerlauf.':'Bluetooth unterbrochen · Auto-Connect aus.'):smartOpen?'Auto-Connect pausiert · Geführte Problemlösung geöffnet.':recoveryOpen?'Auto-Connect pausiert · SSC Recovery geöffnet.':plcNoEdgeHoldActive()?'Auto-Connect pausiert · GPIO4 LOW / keine Antwortflanken nach vollständiger Suche. Anschluss prüfen und Sensor neu initialisieren.':stabilityReconnectHold?'Auto-Connect nach Diagnose pausiert · Sensor bei Bedarf neu initialisieren.':programmerAwaitingFirmware()?'Auto-Connect pausiert · Programmer-Firmware installieren.':!active?'Auto-Connect: Aus · In Einstellungen → Verbindung aktivieren.':
    'Auto-Connect: Aktiv · Sensorerkennung über '+transport+' läuft im Hintergrund.'+
    (st.adapterKind==='bridge'&&st.iface==='plc'&&!st.sensorPowerEnabled?
    ' · Das kurze 1-Wire-Startfenster benötigt geschaltete Sensor-VDD (GPIO10/D7).':'');
   if(autoInfo.textContent!==autoText)autoInfo.textContent=autoText;
  }
  // A user must always be able to request manual initialization even while
  // a background probe is running. The manual path then waits for its completion.
  // Only deliberate/manual operations change the visible message to "initialising".
  // Auto-Connect may internally toggle those flags while probing.
  const working=!autoReconnectBusy&&(st.reinitRunning||st.powerCycleRunning||
   st.magicRunning||st.startupRunning||st.diagRunning);
  const adapter=st.adapterKind==='bridge'?(st.bridgeBoard||'DIY-Programmer'):'SSP3';
  if(sensorSearchStopped()&&!sensorSearchDraining()&&/^(?:Sensorsuche wird beendet|Sensor-Suche gestoppt)/.test($('connMsg')?.textContent||''))show('connMsg','Sensorsuche beendet. Programmer bleibt verbunden.','warn');
  const statusText=sensorSearchDraining()?'Sensorsuche abgebrochen. Der Programmer beendet noch seinen letzten Befehl.':sensorSearchStopped()?'Sensorsuche beendet. Programmer bleibt verbunden. Sensor anschliessen und neu initialisieren.':working?'Verbindung wird geprüft und initialisiert …':
   programmerAwaitingFirmware()?'DIY-Programmer per USB erkannt, antwortet aber nicht bestätigt. USB-Port neu öffnen; Firmware nur bei anhaltendem Fehler prüfen.':
   st.adapterNoReply?(ble?`Der ${adapter} antwortet nicht über Bluetooth. Verbindung erneut herstellen und Stromversorgung sowie Funkreichweite prüfen.`:`Der ${adapter} antwortet nicht auf USB-Befehle. USB-Port neu öffnen und prüfen, ob ein anderes Programm den Port verwendet.`):
   st.sensorLost?`Sensor-Kommunikation unterbrochen. Der ${adapter} bleibt über ${transport} erreichbar. Bei Bedarf neu initialisieren.`:
   `Noch keine bestätigte Sensorantwort. Der ${adapter} ist über ${transport} verbunden. Sensoranschluss prüfen.`;
  if(message.textContent!==statusText)message.textContent=statusText;
  const smart=$('sensorReconnectTroubleshooter');
  if(smart){
   // Visibility records the user's failed attempt, not firmware eligibility.
   // The wizard independently checks all hardware and NVM safety gates.
   const offered=!sensorSearchStopped()&&!ble&&st.bridgeBoard==='ESP32-C3 SuperMini'&&manualSensorReinitFailedSession===st.sessionIndex&&!manualSensorReinitPending;
   smart.hidden=!offered;
   smart.disabled=!offered||working||usbConnectBusy||postConnectProfileBusy||!!recoveryBlocked()||programmerBusy||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive;
   smart.title=smart.disabled?'Laufende Initialisierung oder Diagnose zuerst abschliessen.':smartBannerSupported()?'Geführte Fehlersuche am bestehenden USB-Port starten.':'Geführte Problemlösung öffnen und Voraussetzungen prüfen.';
  }
  let sr=$('sensorSmartRecoveryButton');if(!sr&&button.parentElement){sr=document.createElement('button');sr.id='sensorSmartRecoveryButton';sr.type='button';sr.textContent='Smart Recovery starten';button.after(sr);sr.addEventListener('click',()=>{if(sensorSearchStopped())return;openSscRecovery();});}if(sr){sr.hidden=!(debugTrace.bridgeInfo?.capabilities?.includes('SMART_RECOVERY_V1')&&manualSensorReinitFailedSession===st.sessionIndex&&!sensorSearchStopped());sr.disabled=working||autoReconnectBusy||st.writing||st.nvmWorking||st.calTask||!!recoveryBlocked();}
  button.disabled=sensorSearchDraining()||manualSensorReinitPending||working||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive;
  button.textContent=sensorSearchDraining()?'Befehl wird beendet …':working?'Initialisierung läuft …':
   (st.adapterNoReply||!st.readerAlive||!st.programmerConfirmed)?(ble?'Bluetooth neu verbinden':'USB-Port neu öffnen'):'Sensor neu initialisieren';
 }
 const runningOperations=[];
 let programmerViewOpen=false,programmerProgressReporter=null;
 function renderOperationProgress(){
  const visibleOperations=runningOperations.filter(item=>!item.cancelled);
  const blocking=visibleOperations.filter(item=>item.blocking).at(-1);
  const operation=blocking||visibleOperations.at(-1);
  const panel=$('operationProgress'),bar=$('operationProgressBar');
  const dialog=$('operationProgressDialog');
  const dock=$('operationProgressDock');
  // Programmer owns the sole visual progress surface. Never stack a
  // second modal over it or change the backdrop during USB retries.
  if(programmerViewOpen){
   if(dialog.open){dialog.close();dock.append(panel);}
   panel.hidden=true;
   return;
  }
  const preparation=$('gwStartPreparation');
  if(preparation&&!preparation.hidden&&preparation.getClientRects().length){
   if(dialog.open){dialog.close();dock.append(panel);}
   panel.hidden=true;return;
  }
  if(blocking&&!dialog.open){
   dialog.append(panel);
   panel.hidden=false;
   dialog.showModal();
  }else if(!blocking&&dialog.open){
   dialog.close();
   dock.append(panel);
  }
  panel.hidden=!operation;
  renderSensorStopButton(panel,'operationSearchStopButton');
  if(!operation)return;
  const {label,done,total}=operation;
  const spinner=$('operationProgressSpinner'),hint=$('operationProgressHint');
  const isSearch=!!operation.sensorSearch;
  const detecting=isSearch&&/Sensorerkennung|Chip noch nicht|Sensor wird initialisiert/.test(label);
  $('operationProgressText').textContent=total?label+' · '+done+' / '+total:detecting?'Sensor wird gesucht':label.replace(/\s*…$/,'');
  if(hint){hint.hidden=!isSearch;hint.textContent=detecting?'Programmer verbunden. Die Kommunikation mit dem Sensor wird geprüft.':'Die Verbindung zum Programmer wird vorbereitet.';}
  if(spinner)spinner.hidden=!!total;
  panel.classList.toggle('operation-indeterminate',!total);
  if(total){bar.hidden=false;bar.max=total;bar.value=done;}
  else{bar.hidden=true;bar.removeAttribute('value');}
 }
 function beginOperation(label,blocking=false){
  if(programmerProgressReporter){
   const report=programmerProgressReporter;
   report(label,{phase:4});
   return {update(text,done,total){report(total?text+' · '+done+' / '+total:text,{phase:4})},finish(){}};
  }
  const operation={label,blocking,sensorSearch:/^(?:Verbindung wird aufgebaut|Sensor wird initialisiert)/.test(label)};
  runningOperations.push(operation);
  renderOperationProgress();
  return {
   update(label,done,total){Object.assign(operation,{label,done,total});renderOperationProgress()},
   finish(){const i=runningOperations.indexOf(operation);if(i>=0)runningOperations.splice(i,1);renderOperationProgress()}
  };
 }
 async function withProgress(label,action,blocking=false){
  const operation=beginOperation(label,blocking);
  try{return await action(operation)}finally{operation.finish()}
 }
 const webSerialAvailable=()=>window.isSecureContext&&typeof navigator.serial?.requestPort==='function';
 const webSerialMessage=()=>window.isSecureContext?
  'USB-Verbindung benötigt Web Serial. Öffne die App in Chrome oder Edge auf dem Computer.':
  'Öffne die App über HTTPS oder localhost in Chrome oder Edge, um ein USB-Gerät zu verbinden.';
 function connectedProgrammerInfo(){
  if(demoEnabled)return {name:'Demo / Simulation',firmware:null,status:'demo'};
  if(!st.port)return {name:null,firmware:null,status:'offline'};
  if(!st.readerAlive||st.adapterNoReply||!st.programmerConfirmed)return {name:null,firmware:null,status:'unconfirmed'};
  const raw=String(debugTrace.versionReply?.raw||'');
  const name=st.adapterKind==='ssp3'?'ELMOS SSP3':st.bridgeBoard||null;
  const match=st.adapterKind==='ssp3'?raw.match(/(?:^|[\r\n])\s*@([0-9A-F]{2})\s+([0-9A-F]{2})\s+([0-9A-F]{2})\s+([0-9A-F]{2})(?=[\s\r\n:]|$)/i):raw.match(/\bv(\d+(?:\.\d+)+)\b/i);
  const firmware=match?(st.adapterKind==='ssp3'?match.slice(1,5).join('.'):'v'+match[1]):null;
  return {name,firmware,status:'confirmed'};
 }
 function renderStatus(){let connected=!!st.port;
  const preparing=usbConnectBusy||postConnectProfileBusy;
  if($('guidedHomeTop')){$('guidedHomeTop').disabled=preparing;$('guidedHomeTop').title=preparing?'Verbindungsaufbau läuft':'Zur Aufgabenauswahl';}
  if($('readBlePin'))$('readBlePin').disabled=connected||demoEnabled||usbConnectBusy||!webSerialAvailable();
  if($('chooseBle')){$('chooseBle').disabled=connected||demoEnabled||usbConnectBusy||!window.ELMOS_BLE?.available();$('transportLabel').textContent=connected?(st.port.transport==='ble'?'Bluetooth':'USB'):'USB oder Bluetooth wählen';}
  if($('adapterAuto')){$('adapterAuto').checked=st.adapterAuto;$('adapterAuto').disabled=demoEnabled||connected||st.closing;}
  if($('adapterIdentity'))$('adapterIdentity').textContent=connected?(connectedProgrammerInfo().status==='confirmed'?'Programmer bestätigt: '+(st.bridgeBoard||'ELMOS SSP3'):'Programmer nicht bestätigt – Sensorzugriff gesperrt'):(st.adapterAuto?'Automatische USB-Erkennung aktiv':'Manuelle Auswahl · Firmwareprüfung erforderlich');
   // Synchronize expert-only controls without resetting their values or open state.
   const showExpert=$('expertMode').checked;
   document.querySelectorAll('[data-expert-area]').forEach(area=>{
    if(area.hidden===showExpert)area.hidden=!showExpert;
   });
  const addrRow=$('plcAddressRow');
  if(addrRow)addrRow.hidden=st.iface!=='plc'||!$('expertMode').checked;
  if($('plcAddressLabel'))$('plcAddressLabel').textContent=(st.chip||st.readOnlySensor)&&st.plcAddressVerified?
   '0x'+h(st.plcAddress)+' (Sensorregister bestätigt)':
   connected?'Suche: 0x6C / 0x7C':'—';$('status').textContent=demoEnabled?'Demo · Simulation':sensorSearchDraining()?'Programmer verbunden · Befehl endet':sensorSearchStopped()?'Programmer verbunden · Suche beendet':preparing?(postConnectProfileBusy?'Sensor erkannt · Anzeigeprofil wird geprüft':'Verbindung wird vorbereitet'):confirmedSensorForUi()?(aodoSdaRecoveryActive()?'Sensor verbunden · One-Wire-Recovery':st.port?.transport==='ble'?'Sensor verbunden · Bluetooth':'Sensor verbunden'):st.readOnlySensor?'Sensor verbunden · Diagnose':!autoReconnectBusy&&(st.reinitRunning||st.powerCycleRunning)?'Sensor wird initialisiert':connected?(st.adapterNoReply?activeTransportLabel()+'-Adapter antwortet nicht':st.sensorLost?'Sensor nicht verbunden':activeTransportLabel()+' verbunden · Sensor nicht erkannt'):'Nicht verbunden';$('statusDot').className='dot'+(preparing?'':confirmedSensorForUi()||st.readOnlySensor?' active':connected?' missing':'');$('fw').textContent=connectedProgrammerInfo().firmware||'—';$('chip').textContent=st.readOnlySensor|| (st.chip?'Antwort erhalten':'—');$('ifaceLabel').textContent=st.iface==='plc'?'1-Wire':st.iface==='i2c'?'I²C':'SPI';$('srcLabel').textContent=st.adc?.source==='usb'?activeTransportLabel()+' / Chip':'Keine Messdaten';$('choose').disabled=connected||demoEnabled||!webSerialAvailable();$('auto').hidden=demoEnabled;$('disconnect').hidden=demoEnabled;$('adapterType').disabled=demoEnabled||st.closing||st.adapterAuto;$('iface').disabled=demoEnabled;$('guidedLaunch').disabled=!st.chip||st.closing;$('guidedLaunch').classList.toggle('primary',st.chip&&!st.closing);$('auto').disabled=connected||!webSerialAvailable();$('disconnect').disabled=!connected||st.closing;$('readNow').disabled=!st.chip||st.magicRunning||st.powerCycleRunning;$('live').disabled=!connected||st.magicRunning||st.powerCycleRunning;$('live').textContent=st.live?'Live-Messung stoppen':'Live-Messung starten';$('readBoot').disabled=!st.chip;$('readRegs').disabled=!st.chip&&!st.readOnlySensor;$('afeWord').textContent=st.afe===null?'CFG_AFE1: —':'CFG_AFE1: 0x'+h(st.afe,2);const startupTools=$('plcStartupTools');if(startupTools)startupTools.hidden=demoEnabled||st.adapterKind!=='ssp3'||st.iface!=='plc'||!$('expertMode').checked;
 $('connectionBaudOptions').hidden=!$('expertMode').checked;
 $('iface').querySelector('option[value=spi]').disabled=st.adapterKind==='bridge';
 $('plcBaud').closest('label').hidden=st.iface!=='plc';
 $('plcGpio4Mode').closest('label').hidden=st.iface!=='plc';
 // Power control is important for 4-ms startup windows and must not be
 // hidden with expert settings. Advanced baud/pin controls remain expert-only.
 $('plcOptions').hidden=st.adapterKind!=='bridge';
 $('plcBaud').closest('label').hidden=st.iface!=='plc'||!showExpert;
 $('plcGpio4Mode').closest('label').hidden=st.iface!=='plc'||!showExpert;
 $('plcPowerCycle').checked=true;$('plcPowerCycle').disabled=true;
 if($('chipDiagDetails'))$('chipDiagDetails').hidden=!$('expertMode').checked;
 if($('usbAdvancedDetails'))$('usbAdvancedDetails').hidden=!$('expertMode').checked;
 if($('wiringStartDetails'))$('wiringStartDetails').hidden=!$('expertMode').checked;
 if($('plcStartupProbe'))$('plcStartupProbe').disabled=!connected||st.chip||st.startupRunning||st.magicRunning||st.powerCycleRunning||st.closing||st.writing||st.nvmWorking||st.calTask;
 if($('plcStartupStop'))$('plcStartupStop').disabled=!st.startupRunning;
  if($('plcMagicRun'))$('plcMagicRun').disabled=!connected||st.chip||st.magicRunning||st.startupRunning||st.powerCycleRunning||st.diagRunning||st.closing||st.writing||st.nvmWorking||st.calTask||!$('plcMagicConfirm').checked;
 if($('plcHostFormat'))$('plcHostFormat').disabled=st.chip||st.powerCycleRunning||st.startupRunning||st.magicRunning||st.nvmWorking||st.writing||st.calTask;
 if($('plcPowerHelpRead'))$('plcPowerHelpRead').disabled=!connected||st.adapterKind!=='ssp3'||st.closing||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.writing||st.nvmWorking||st.calTask;
 if($('plcPowerRun'))$('plcPowerRun').disabled=!connected||st.chip||st.powerCycleRunning||st.startupRunning||st.magicRunning||st.diagRunning||st.closing||st.writing||st.nvmWorking||st.calTask||!$('plcPowerConfirm').checked;
 const ramStart=$('startRamMeasurement');
 if(ramStart){
  ramStart.hidden=!st.readOnlySensor;
  ramStart.disabled=st.ramMeasurementStarting||st.closing;
 }
 renderSensorReconnect();renderNvmSessionBeta();renderAFEStepperState();renderBridgeSupplyState();renderFilterProfile();renderFlowState();renderDSPLive();syncBridgeCalculatorContext()};

 // SVDD is the internally regulated sensor bridge supply, NOT the SSP3 DUT VDD
 // and NOT the ratiometric AODO output voltage. DS 25DS0170E.04, CFG_AFE0
 // (0x1A) bits 1:0: 00=2.4 V, 01=1.6 V, 10=2.0 V; 11 is reserved.
 const BRIDGE_SUPPLY_ORDER=[1,2,0]; // 1.6 V, 2.0 V, 2.4 V
 function bridgeSupplyCode(word){return Number.isInteger(word)?word&CAL.SVDD_MASK:null}
 function renderBridgeSupplyState(){
  const read=$('brSupplyRead'),status=$('brSupplyStatus');
  const active=!!st.port&&st.chip&&!st.closing&&st.mode==='usb';
  const busy=st.calTask||st.writing||st.nvmWorking||st.afeWriteActive||
   st.powerCycleRunning||st.reinitRunning||st.bridgeReadBusy;
  const code=bridgeSupplyCode(st.afe0);
  const index=BRIDGE_SUPPLY_ORDER.indexOf(code);
  const valid=index>=0;
  read.disabled=!active||busy;
  $('brSupplyValue').textContent=active&&valid?BRIDGE_VOLTAGES[code].toFixed(1).replace('.',',')+' V':'—';
  $('brSupplyDown').disabled=!active||busy||index<=0;
  $('brSupplyUp').disabled=!active||busy||!valid||index===BRIDGE_SUPPLY_ORDER.length-1;
  $('brSupplyActions').hidden=!active||valid;
  status.textContent=st.afe0==null?'Brückenspannung erneut aus dem Sensor lesen.':
   'Die gelesene Spannungsstufe ist reserviert.';
 }
 async function loadBridgeSupply(){
  return withProgress('Brückenspannung wird gelesen',()=>loadBridgeSupplyOperation());
 }
 async function loadBridgeSupplyOperation(){
  const word=await readReg(R_BRIDGE,1800);
  // CFG_AFE0 bits 11:10 must both be 1 (data sheet reserved bits).
  if((word&0x0C00)!==0x0C00)
   throw Error('CFG_AFE0=0x'+h(word,2)+': reservierte Pflichtbits 11:10 sind nicht 11');
  st.afe0=word;
  const code=bridgeSupplyCode(word);
  logging('Brückenversorgung aus CFG_AFE0: '+(code<3?BRIDGE_VOLTAGES[code]+' V':'reservierter Code')+
   ' (RAM 0x'+h(word,2)+').');
  renderBridgeSupplyState();
  return word;
 }
 async function refreshBridgeSupply(){
  if(!st.chip||!st.port||st.bridgeReadBusy||st.writing||st.calTask||st.nvmWorking||st.powerCycleRunning)return;
  st.bridgeReadBusy=true;renderBridgeSupplyState();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   await loadBridgeSupply();
  }catch(e){
   st.afe0=null;
   logging('Brückenspannung lesen fehlgeschlagen: '+String(e.message||e));
   show('writeMsg','Brückenspannung konnte nicht gelesen werden: '+e.message,'warn');
  }finally{st.bridgeReadBusy=false;renderBridgeSupplyState()}
 }
 function renderFilterProfile(){
  const select=$('afeFilterProfile');
  const match=filterProfiles.findIndex(([,words])=>words.every((word,index)=>word===st.filterWords?.[index]));
  // Replacing option text while the native menu is open makes it flicker.
  const placeholder=st.filterWords?'Aktueller Filter (individuell)':'Filter wird beim Verbinden gelesen';
  if(select.options[0].textContent!==placeholder)select.options[0].textContent=placeholder;
  const activeValue=match<0?'':String(match);
  if(select.value!==activeValue)select.value=activeValue;
  const fullFilterLabel=match<0?placeholder:filterProfiles[match][0];
  if(select.title!==fullFilterLabel)select.title=fullFilterLabel;
  const needsFirmware=st.chip&&st.adapterKind==='bridge'&&!st.bridgeAfeFilter;
  const hint=$('afeFilterFirmwareHint');
  if(hint.hidden===needsFirmware)hint.hidden=!needsFirmware;
  const disabled=!st.chip||!st.filterWords||st.writing||st.calTask||st.nvmWorking||
   st.reinitRunning||st.powerCycleRunning||st.closing||
   needsFirmware;
  if(select.disabled!==disabled)select.disabled=disabled;
 }
 async function readFilterProfile(){return readRegisterList(filterRegisters);}
 async function applyFilterProfile(index){
  const profile=filterProfiles[index];
  if(!profile||$('afeFilterProfile').disabled)return;
  await withProgress('ADC-Filter wird eingestellt',async()=>{
   const resumeLive=st.live&&!st.manualLivePause;
   let before, attempted=false;
   st.calTask=true;st.writing=true;st.ramWriteScope='afe-filter';
   stopLive();renderStatus();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    const boot=await bootSnapshot();
    before=await readFilterProfile();
    if(profile[1].every((word,i)=>word===before[i]))return;
    await ramGrant();
    attempted=true;
    for(const [i,addr] of filterRegisters.entries())await maintWrite(addr,profile[1][i]);
    const actual=await readFilterProfile();
    if(!actual.every((word,i)=>word===profile[1][i]))throw Error('Filterregister stimmen beim Rücklesen nicht überein.');
    if(!sameBoot(boot,await bootSnapshot()))throw Error('Bootregister haben sich geändert.');
    st.filterWords=actual;
    erasePoints();
    show('writeMsg','ADC-Filter im RAM bestätigt. Kalibrierpunkte neu aufnehmen.','success');
   }catch(e){
    let restored=false;
    if(attempted){
     erasePoints();
     try{
      for(const [i,addr] of filterRegisters.entries())await maintWrite(addr,before[i]);
      st.filterWords=await readFilterProfile();
      restored=st.filterWords.every((word,i)=>word===before[i]);
     }catch(_){st.filterWords=null}
    }
    show('writeMsg','ADC-Filter konnte nicht übernommen werden. '+e.message+
     (restored?' Der ursprüngliche Filter wurde wiederhergestellt.':attempted?' Filterzustand prüfen und Sensor neu verbinden.':''),'error');
   }finally{
    await ramLock();
    st.ramWriteScope=null;st.calTask=false;st.writing=false;
    renderStatus();
    if(resumeLive&&st.chip)startLive();
   }
  });
 }
 async function commitBridgeSupply(targetCode){
  return withProgress('Brückenspannung wird geschrieben',()=>commitBridgeSupplyOperation(targetCode));
 }
 async function commitBridgeSupplyOperation(targetCode){
  if(!Number.isInteger(targetCode)||targetCode<0||targetCode>2)
   throw Error('Ungültige Brückenspannung – Code 3 ist reserviert.');
  if(!st.port||!st.chip||st.mode!=='usb'||st.writing||st.nvmWorking||st.calTask||
     st.powerCycleRunning||st.afeWriteActive||st.bridgeReadBusy||st.reinitRunning){
   show('writeMsg','Brückenspannung kann nur bei bestätigter, freier Chipverbindung geändert werden.','warn');
   return false;
  }
  const resumeLive=st.live&&!st.manualLivePause;
  let wrote=false;
  st.writing=true;st.afeWriteActive=true;st.bridgeWriteAllowed=true;
  stopLive();renderStatus();
  show('writeMsg','Brückenspannung wird nur in CFG_AFE0 im RAM geändert und rückgelesen …','warn');
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const beforeBoot=await bootSnapshot();
   if(st.boot&&!sameBoot(st.boot,beforeBoot))throw Error('Bootregister seit der letzten Prüfung verändert.');
   const before=await readReg(R_BRIDGE);
   if((before&0x0C00)!==0x0C00)throw Error('CFG_AFE0: reservierte Pflichtbits 11:10 sind nicht 11.');
   if(st.afe0!==before)throw Error('CFG_AFE0 hat sich seit der letzten Anzeige verändert. Bitte Wert erneut lesen.');
   const next=(before&0xFFFC)|targetCode; // preserve br_gain, bridge checks and all other bits
   if(st.iface!=='plc'&&!(st.iface==='i2c'&&st.bridgeI2c&&st.adapterKind==='bridge')&&(beforeBoot[6]&0x8000))
    throw Error('CRC-geschützte I²C/SPI-Verbindung: RAM-Schreiben gesperrt.');
   if(next!==before){
    await unlockRAM();
    wrote=true;
    await lowLevelWrite(R_BRIDGE,next);
    const actual=await readReg(R_BRIDGE);
    if(actual!==next)throw Error('CFG_AFE0-Rücklesefehler: Soll 0x'+h(next,2)+
     ', gelesen 0x'+h(actual,2));
    if(!sameBoot(beforeBoot,await bootSnapshot()))
     throw Error('Boot-/Kommunikationsregister nach Brückenspannungsänderung verändert.');
    st.afe0=actual;
    await window.ELMOS_ARCHIVE?.event('bridge_ram_changed',{before,after:actual,supply:archiveVoltages()});
    erasePoints();
   }
   await loadBridgeSupply();
   show('writeMsg','Brückenspannung '+BRIDGE_VOLTAGES[targetCode].toFixed(1)+
    ' V im Sensor-RAM bestätigt. Andere CFG_AFE0-Bits und EEPROM unverändert. '+
    (wrote?'Bisherige Kalibrierpunkte wurden zurückgesetzt.':'Wert war bereits aktiv.'),'success');
   logging('Brückenspannung im RAM bestätigt: '+BRIDGE_VOLTAGES[targetCode].toFixed(1)+' V; kein NVM-Schreiben.');
   return true;
  }catch(e){
   logging('Brückenspannung-RAM-Schreibfehler: '+e.message);
   if(wrote)erasePoints();
   st.afe0=null;
   try{await loadBridgeSupply()}catch(_){/* Leave the voltage unknown until a valid read. */}
   show('writeMsg','Brückenspannung nicht bestätigt: '+e.message+
    (wrote?' Messpunkte vorsorglich zurückgesetzt.':' RAM wurde nicht verändert.'),'error');
   return false;
  }finally{
   st.bridgeWriteAllowed=false;st.afeWriteActive=false;st.writing=false;
   renderStatus();
   if(resumeLive&&st.port&&st.chip)startLive();
  }
 }
 function gainSummary(){
  const g=st.staged;
  for(const k of ['pga1','pga2','offset'])$(k).value=String(g[k]);
  $('pga1val').textContent=GAINS1[g.pga1]+'×';
  $('offsetval').textContent=(g.offset*50>0?'+':'')+(g.offset*50)+' mV/V';
  $('pga2val').textContent=GAINS2[g.pga2]+'×';
  $('gainInfo').textContent=`PGA1 ${GAINS1[g.pga1]}× · Offset ${g.offset*50} mV/V · PGA2 ${GAINS2[g.pga2]}× · Gesamt ${(GAINS1[g.pga1]*GAINS2[g.pga2]).toFixed(2)}× · Brücke ${g.bridgeInvert?'invertiert':'normal'}`;
  renderStatus()
 }
 function renderAFEStepperState(){
  const busy=st.calTask||st.writing||st.nvmWorking;
  const known=!!st.chip&&Number.isInteger(st.afe);
  const blocked=busy||!st.port||!known||st.testLogging;
  for(const [id,value] of [['bridgePolarityNormal',0],['bridgePolarityInverted',1]]){
   const button=$(id),selected=known&&((st.afe>>>12)&1)===value;
   button.setAttribute('aria-pressed',String(selected));
   button.disabled=!!blocked;
  }
  for(const [k,min,max] of [['pga1',0,3],['pga2',0,8],['offset',-8,8]]){
   $(k+'Down').disabled=busy||st.staged[k]<=min;
   $(k+'Up').disabled=busy||st.staged[k]>=max
  }
 }
 function stepAFE(k,increment){
  if(st.calTask||st.writing||st.nvmWorking){
   show('writeMsg','Ein Kalibrier-, AFE- oder NVM-Vorgang läuft. Bitte zuerst abschliessen.','warn');
   return
  }
  const limits={pga1:[0,3],pga2:[0,8],offset:[-8,8]};
  const [min,max]=limits[k];
  const next=Math.max(min,Math.min(max,st.staged[k]+increment));
  if(next===st.staged[k])return;
  const target={...st.staged,[k]:next};
  if(!st.port||!st.chip){
   show('writeMsg','Für die direkte RAM-Übernahme zuerst den Sensor verbinden.','warn');
   return
  }
  // Jede Pfeiltaste schreibt sofort genau eine gültige Stufe ins Chip-RAM.
  // Weitere Pfeiltasten bleiben bis zum bestätigten Rücklesen gesperrt.
  return commitGain(target)
 }
 

 // The chip EEPROM contains raw DSP parameters, not a physical pressure unit.
 // Bind a local display profile to BOTH chip UID and the verified NVM CRC.
 // Profiles are never written to sensor NVM and are never shared across chips.
 const displayProfileKey=uid=>'elmos-dsp-display-by-uid-v1-'+uid;
 const standardDisplayKey=uid=>'elmos-dsp-standard-target-v1-'+uid;
 const autoStandardKey='elmos-dsp-auto-standard-v1';
 const autoStandardEnabled=()=>lsGet(autoStandardKey)!=='0';
 // AODO coefficients do NOT prove the original calibration voltage endpoints.
 // Default product policy assumes 10–90 % VDD for legacy sensors; label the result as an approximation.
 // Users can disable this assumption without altering any sensor register.
 function standardPressureReference(words){return ELMOS_NVM_RECON.standardPressureReference(words);}
 function digitalPercent(raw,range,standard){
 if(!Number.isFinite(raw)||raw< -32768||raw>32767)return null; // medians/means may contain fractional digits
 if(range&&ELMOS_NVM_RECON.validDigitalEndpoints(range.dspMin,range.dspMax))return {value:ELMOS_NVM_RECON.digitalPressurePercent(raw,range.dspMin,range.dspMax),source:range.kind};
 if(range&&Number.isFinite(range.limit)&&range.limit>0)
  return {value:(raw+range.limit)/(2*range.limit)*100,source:range.kind};
 if(standard&&Number.isInteger(standard.limit)&&standard.limit>=1000&&standard.limit<=32000)
  return {value:(raw+standard.limit)/(2*standard.limit)*100,source:'standard'};
 return null;
}
 function chooseDisplayReference(profile,standard){return ELMOS_NVM_RECON.chooseDisplayReference(profile,standard);}
 function calibrationDisplayProfile(words=st.nvmBackup,uid=st.uid?.hex){
  if(!uid||!CAL.crc16||!Array.isArray(words)||words.length!==64||CAL.crc16(words)!==words[63])return null;
  const frozen=st.calfit?.displayReference;
  if(!frozen)return null;
  const {min,max,selected,unit,customUnit}=frozen;
  const limit=st.calfit?.outputLimit;
  if(!Number.isFinite(min)||!Number.isFinite(max)||max<=min||
     !['%','bar','mbar','kPa','psi','custom'].includes(selected)||
     !Number.isInteger(limit)||limit<1000||limit>32000)return null;
  const points=ELMOS_NVM_PROFILE.cleanPoints(st.calpoints);
  const temperatures=ELMOS_NVM_PROFILE.readings(points);
  const outputVdd=Number($('psscVdd').value);
  const reference={
   pmin:min,pmax:max,pressureUnit:selected==='custom'?undefined:selected,
   limit,...temperatures,
   ...(Number.isFinite(outputVdd)&&outputVdd>=2.7&&outputVdd<=5.5?{vdd:outputVdd}:{}),
   ...(st.calfit?.orderT>0?{tempModel:'an0203'}:{})
  };
  return {uid,crc:words[63],nvmWords:words.slice(),min,max,unit,selected,limit,reference,points,
   customUnit:selected==='custom'?customUnit:'',savedAt:new Date().toISOString()};
 }
 function saveCalibrationDisplayProfile(words=st.nvmBackup,uid=st.uid?.hex){
  const profile=calibrationDisplayProfile(words,uid);
  if(!profile)return false;
  lsSet(displayProfileKey(uid),JSON.stringify(profile));return true;
 }
 // The pressure normalization and all pressure/temperature coefficients
 // occupy NVM words 31–54 and RAM registers 0x6C–0x9A.
 let sensorDisplayRange=null;
 let standardDisplayRange=null;
 let displayReferenceDiagnostic=null;
 let checkingDSPScale=false;
 function validDisplayProfile(p,uid){
  return !!(p?.uid===uid&&Array.isArray(p.nvmWords)&&p.nvmWords.length===64&&
   p.nvmWords.every(w=>Number.isInteger(w)&&w>=0&&w<=0xFFFF)&&
   h(p.nvmWords[1],2)+h(p.nvmWords[0],2)===uid.slice(-8)&&
   p.crc===p.nvmWords[63]&&CAL.crc16(p.nvmWords)===p.crc&&
   Number.isFinite(p.min)&&Number.isFinite(p.max)&&p.max>p.min&&
   Number.isInteger(p.limit)&&p.limit>=1000&&p.limit<=32000&&
   ['%','bar','mbar','kPa','psi','custom'].includes(p.selected));
 }
 function storedDisplayProfile(uid){
  try{
   const p=JSON.parse(lsGet(displayProfileKey(uid)));
   if(validDisplayProfile(p,uid))return p;
  }catch(_){}
  return null;
 }
 function storedStandardReference(uid){
  try{
   const p=JSON.parse(lsGet(standardDisplayKey(uid)));
   if(p?.target!=='ratiometric-10-90-v1'||p.uid!==uid||!Array.isArray(p.nvmWords)||
      p.nvmWords.length!==64||p.nvmWords.some(w=>!Number.isInteger(w)||w<0||w>65535)||
      h(p.nvmWords[1],2)+h(p.nvmWords[0],2)!==uid.slice(-8)||
      p.crc!==p.nvmWords[63]||CAL.crc16(p.nvmWords)!==p.crc||
      !standardPressureReference(p.nvmWords))return null;
   return p;
  }catch(_){return null}
 }
 function activeStandardReference(){
  const r=standardDisplayRange;
  return st.chip&&r?.port===st.port&&r.session===st.sessionIndex&&r.uid===st.uid?.hex&&
   !st.calStaged&&(!r.automatic||autoStandardEnabled())?r.reference:null;
 }
 // SSP3 notebook-safe digital percentage preview. The verified profile is
 // preferred; otherwise infer the conventional 10–90% VDD target from RAM
 // AODO scaling read during the existing UID/Output identification.
 // This performs NO USB, RAM or NVM access and is display-only; it does not
 // authorize calibration, output changes, NVM programming or pressure units.
 function ramAodoDisplayReference(){
  if(!autoStandardEnabled()||!st.port||!st.chip||!st.uid?.hex||
     st.calStaged||st.calpoints?.length||st.sensorLost||st.closing)return null;
  const en=st.regs[0x04],mode=Number.isInteger(en)?(en>>>9)&7:0;
  const cfgAodo=st.regs[0x10],offset=st.regs[0xA0],gain=st.regs[0xA2];
  if(![en,cfgAodo,offset,gain].every(v=>Number.isInteger(v)&&v>=0&&v<=0xFFFF)||
     mode<1||mode>3||cfgAodo!==0x0880||offset!==0||
     gain===0||gain>=0x8000)return null;
  const words=Array(64).fill(0);
  words[16]=en;words[57]=offset;words[58]=gain;
  return standardPressureReference(words);
 }
 async function restoreCalibrationDisplayProfile(verifiedWords=null,options={}){
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  // Optional post-connect work has a total time budget. Stop only between
  // complete USB operations and leave the original NVM unchanged.
  const deadline=Number.isFinite(options?.maxDurationMs)&&options.maxDurationMs>0?
    Date.now()+options.maxDurationMs:Infinity;
  const checkBudget=()=>{
   if(options.cancelled?.()||Date.now()>deadline)throw Error('Optionale Anzeigeprofilprüfung zurückgestellt; Digits bleiben verfügbar.');
   if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!st.chip||st.closing)
    throw Error('Sensorverbindung während Anzeigeprofilprüfung geändert.');
  };
  if(!uid||st.calStaged||st.calpoints?.length)return false;
  sensorDisplayRange=null;standardDisplayRange=null;displayReferenceDiagnostic=null;
  const local=storedDisplayProfile(uid);
  const standard=storedStandardReference(uid);
  const allowAuto=autoStandardEnabled()&&!demoEnabled;
  if(!local&&!standard&&!allowAuto&&!window.ELMOS_ARCHIVE?.findDisplayCalibration)return false;
  const ownsTask=!verifiedWords;
  if(ownsTask&&(st.calTask||st.writing||st.nvmWorking))return false;
  if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!st.chip||st.closing)return false;
  let p,isStandard=false,automatic=false,partialAuto=false,comparison=null,decision=null,profileCandidate=null,crc;
  try{
   crc=verifiedWords?.[63];
   if(ownsTask){
    // CM_CMD.0x4C only reads NVM. Use the same scoped access as a backup.
    checkBudget();st.calTask=true;st.ramWriteScope='display-profile';
    await ramGrant();checkBudget();
    crc=await nvmReadWord(0x7E);checkBudget();
    if((await readReg(0x46))&0x40)return false;
   }
   // Archive lookup is local-only and must never hold the sensor task indefinitely.
   logging('DSP-Anzeigeprofil: lokale Archivsuche gestartet.');
   let archiveTimer;
   const archive=await Promise.race([
    Promise.resolve().then(()=>window.ELMOS_ARCHIVE?.findDisplayCalibration?.(uid,crc)).catch(error=>{logging('DSP-Anzeigeprofil: Archivsuche fehlgeschlagen: '+error.message);return null}),
    new Promise(resolve=>{archiveTimer=setTimeout(()=>{logging('DSP-Anzeigeprofil: Archivsuche Timeout; lokale Referenzen werden weiter geprüft.');resolve(null)},Math.min(options.maxArchiveMs??3000,Math.max(0,deadline-Date.now())))})
   ]).finally(()=>clearTimeout(archiveTimer));
   checkBudget();
   logging('DSP-Anzeigeprofil: Archivsuche beendet.');
   const fileProfile=archive&&validDisplayProfile(archive,uid)&&archive.crc===crc?archive:null;
   profileCandidate=fileProfile||(local?.crc===crc?local:null);
   p=profileCandidate||(standard?.crc===crc?standard:null);
   if(!p&&allowAuto){
    // At connection, read only the relevant saved words first (avoid a full 64-word scan).
    // On an explicit EEPROM scan use its entire CRC-verified image instead.
    const words=verifiedWords?verifiedWords.slice():Array(64).fill(0);
    if(!verifiedWords){
     for(const i of [16,57,58]){checkBudget();words[i]=await nvmReadWord(i*2)}
     partialAuto=true;
    }
    if(!standardPressureReference(words))return false;
    p={nvmWords:words};automatic=true;
   }
   if(!p)return false;
   isStandard=automatic||p===standard;
   if(verifiedWords&&p.nvmWords.some((w,i)=>w!==verifiedWords[i]))return false;
   if(partialAuto){
    // A gain in the output stage alone is not proof of a pressure calibration.
    // Confirm a nonzero pressure normalization and at least one pressure coefficient,
    // and verify the active pressure calibration words against their saved values.
    let calibrated=false;
    for(let i=31;i<=54;i++){
     checkBudget();
     const active=await readReg(0x6C+2*(i-31));
     const saved=await nvmReadWord(i*2);
     if(active!==saved)return false;
     p.nvmWords[i]=saved;
     if(i>=35&&i<=50&&saved!==0)calibrated=true;
    }
    if(!p.nvmWords[34]||!calibrated)return false;
    if(await nvmReadWord(0x7E)!==crc||((await readReg(0x46))&0x40))return false;
   }else{
    if(automatic&&(!p.nvmWords[34]||!p.nvmWords.slice(35,51).some(Boolean)))return false;
    for(let i=31;i<=54;i++){checkBudget();if(await readReg(0x6C+2*(i-31))!==p.nvmWords[i])return false}
   }
   const postScaling=1<<14;
   if(((await readReg(0x04))^p.nvmWords[16])&postScaling)return false;
   if(p.nvmWords[16]&postScaling){
    if(await readReg(0x9C)!==p.nvmWords[55]||await readReg(0x9E)!==p.nvmWords[56])return false;
   }
   const mask=(7<<9)|(1<<6)|(1<<14);
   // Compare actual saved and active AODO registers even when a profile exists.
   const savedAodo=verifiedWords?verifiedWords:p.nvmWords;
   const aodoWords=savedAodo.slice();
   if(ownsTask&&!partialAuto){
    for(const i of [16,57,58]){checkBudget();aodoWords[i]=await nvmReadWord(i*2)}
    if(await nvmReadWord(0x7E)!==crc||((await readReg(0x46))&0x40))return false;
   }
   const candidate=standardPressureReference(aodoWords);
   if(candidate){
    try{
     const cfg=await readReg(0x04),offset=await readReg(0xA0),gain=await readReg(0xA2);
     const aodoMatches=!((cfg^aodoWords[16])&mask)&&offset===aodoWords[57]&&gain===aodoWords[58];
     comparison=aodoMatches?candidate:null;
    }catch(error){logging('DSP-Anzeigeprofil: AODO-Vergleich nicht verfügbar: '+error.message)}
   }
   if(isStandard&&!comparison)return false;
   decision=chooseDisplayReference(profileCandidate,comparison);
   if(!isStandard&&decision.useStandard){
    if(allowAuto||standard?.crc===crc){isStandard=true;automatic=allowAuto;}
    else decision={...decision,reason:'Profilabweichung > 100 Digits; AODO-Automatik ausgeschaltet, Profil beibehalten'};
   }
   checkBudget();
   const version=await readReg(0x38),ser0=await readReg(0x50),ser1=await readReg(0x52);
   if(h(version,2)+h(ser1,2)+h(ser0,2)!==uid)return false;
  }catch(e){logging('DSP-Anzeigeprofil: '+e.message);return false}
  finally{
   if(ownsTask){
    try{await ramLock()}finally{st.ramWriteScope=null;st.calTask=false;logging('DSP-Anzeigeprofil: Task-Sperre freigegeben.');}
   }
  }
  if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!st.chip||st.closing)return false;
  displayReferenceDiagnostic={port,session,uid,crc,profileLimit:profileCandidate?.limit??local?.limit??null,
   profileSource:profileCandidate?.sourceFile||(profileCandidate?'Browserprofil':local?'Veraltetes Browserprofil':null),
   comparison,decision:decision?.reason||'',delta:decision?.delta??null};
  if(isStandard){
   standardDisplayRange={port,session,uid,automatic,reference:comparison};
   renderDSPLive();return true;
  }
  const unit=p.selected==='custom'?(String(p.customUnit||'').slice(0,14)||'Einheit'):p.selected;
  sensorDisplayRange={port,session,uid,range:{min:p.min,max:p.max,unit,limit:p.limit,kind:'profile'}};
  if(p!==local)lsSet(displayProfileKey(uid),JSON.stringify({...p,unit}));
  $('calUnit').value=p.selected;
  if(p.selected==='custom')$('calUnitOther').value=String(p.customUnit||'').slice(0,14);
  $('pmin').value=String(p.min);$('pmax').value=String(p.max);
  refreshUnitLabels();renderDSPLive();expert.refreshOutputPreview();
  return true;
 }
 function carryCalibrationDisplayProfile(before,after,uid){
  const p=storedDisplayProfile(uid);
  if(p?.crc===before[63]&&before.slice(31,55).every((word,i)=>word===after[i+31])){
   lsSet(displayProfileKey(uid),JSON.stringify({...p,crc:after[63],nvmWords:after.slice()}));
  }
 }
 function getActiveDSPRange(){
  if(st.calStaged&&st.calfit){
   const r=st.calfit.displayReference;
   if(r&&Number.isFinite(r.min)&&Number.isFinite(r.max)&&r.max>r.min&&Number.isInteger(st.calfit.outputLimit))
    return {min:r.min,max:r.max,unit:r.unit,limit:st.calfit.outputLimit,kind:'ram'};
   return null;
  }
  const profile=sensorDisplayRange;
  if(st.chip&&st.uid?.hex&&profile?.port===st.port&&profile.session===st.sessionIndex&&profile.uid===st.uid.hex)
   return profile.range;
  return null;
 }
 // One measurement reference for all consumers. Keep getActiveDSPRange restricted
 // to verified calibration profiles for write gates and physical-unit inference.
 function effectiveMeasurementReference(){
  let range=getActiveDSPRange();const verified=activeStandardReference();
  let standard=verified||(!range?ramAodoDisplayReference():null);
  if(st.iface==='i2c'&&st.port&&st.chip&&st.uid?.hex&&!st.closing&&!st.sensorLost&&!st.calStaged&&!st.calTask&&!st.calpoints?.length){
   const words=hasCurrentNvmBackup()?st.nvmBackup:null;
   const d=ELMOS_NVM_RECON.resolveDigitalRange(words,st.uid.hex,lsGet,range?.limit??standard?.limit);
   if(d.kind!=='i2c-profile'){
    range={min:0,max:100,unit:'%',limit:Math.max(Math.abs(d.min),Math.abs(d.max)),dspMin:d.min,dspMax:d.max,kind:d.kind};standard=null;
   }
  }
  const inferredFromRam=!verified&&!!standard;
  const d=displayReferenceDiagnostic;
  const diagnostic=d?.port===st.port&&d?.session===st.sessionIndex&&d?.uid===st.uid?.hex&&!st.calStaged?d:null;
  const aodo=diagnostic?.comparison||standard;
  const source=range?.kind||(standard?(inferredFromRam?'ram-aodo':'standard'):null);
  return {source,limit:range?.limit??standard?.limit??null,
   physicalRange:range&&range.unit!=='%'?{min:range.min,max:range.max,unit:range.unit}:null,
   range:range?{...range}:null,standard:standard?{...standard}:null,
   aodo:aodo?{gain:aodo.gain,offset:aodo.offset,inferredLimit:aodo.inferredLimit,limit:aodo.limit}:null,
   uid:st.uid?.hex??null,session:st.sessionIndex,
   crc:source==='ram'?null:diagnostic?.crc??(hasCurrentNvmBackup()?st.nvmBackup[63]:null),
   profileSource:diagnostic?.profileSource??null,profileLimit:diagnostic?.profileLimit??null,
   assumedStandard:source==='standard'||source==='ram-aodo'||source==='i2c-default'||source==='i2c-manual'};
 }
 function measurementValue(raw,ref){
  const percent=digitalPercent(raw,ref.range,ref.standard);
  const p=percent?.value??null,r=ref.physicalRange;
  const physical=Number.isFinite(p)&&r?r.min+(r.max-r.min)*p/100:null;
  return {sensorPercent:p,sensorValue:p,sensorUnit:p===null?null:'%',
   sensorPressure:physical,pressureUnit:Number.isFinite(physical)?r.unit:null,
   pressureConversionKind:percent?.source==='standard'&&ref.source==='ram-aodo'?'ram-aodo':percent?.source??null};
 }
 function dspDisplayReading(raw,range){
  if(!Number.isInteger(raw))return {value:null,unit:''};
  if(range)return {value:range.min+(raw+range.limit)/(2*range.limit)*(range.max-range.min),unit:range.unit};
  return {value:raw,unit:'Digits'};
 }
 function renderStandardReferenceUi(){
  const button=$('digitalStandardConfirm'),reset=$('digitalStandardForget'),note=$('digitalStandardStatus'),auto=$('digitalStandardAuto');
  if(!button||!reset||!note)return;
  const busy=!!(st.calStaged||st.calpoints?.length||st.calTask||st.writing||st.nvmWorking||st.testLogging);
  const eligible=!busy&&hasCurrentNvmBackup()&&!!standardPressureReference(st.nvmBackup)&&!demoEnabled;
  if(auto){auto.checked=autoStandardEnabled();auto.disabled=busy;}
  button.disabled=!eligible||!!getActiveDSPRange()||!!activeStandardReference();
  reset.disabled=busy||!st.uid?.hex||!storedStandardReference(st.uid.hex);
  const displayRef=effectiveMeasurementReference();
  note.textContent=['i2c-default','i2c-manual'].includes(displayRef.source)?'I²C-Prozentanzeige: '+fmt(displayRef.range.dspMin)+' bis '+fmt(displayRef.range.dspMax)+' Digits · Anzeigevorgabe, kein bestätigter Abgleich.':getActiveDSPRange()?'Bestätigtes Abgleichprofil aktiv.':
   !activeStandardReference()&&ramAodoDisplayReference()?'≈% aus bereits gelesenen AODO-RAM-Registern (10–90 % VDD angenommen). Kein NVM-Abgleich bestätigt; nur Anzeige.':
   activeStandardReference()?(standardDisplayRange.automatic?'10–90 % VDD angenommen':'10–90 % VDD bestätigt')+
    ' · DSP-Endwert rechnerisch ±'+activeStandardReference().inferredLimit.toFixed(1)+' · auf ±'+activeStandardReference().limit+' Digits gerundet.':
   autoStandardEnabled()?'Automatik aktiv. Ohne plausiblen, übereinstimmenden RAM-/EEPROM-Abgleich werden Digits angezeigt. Bei Bedarf EEPROM erneut lesen.':
   'Automatik aus. Ohne bekanntes Kalibrierziel werden Digits angezeigt. Bestätigung nur bei nachweislich 10–90 % VDD verwenden.';
 }
 async function confirmStandardReference(){
  if(!hasCurrentNvmBackup()||demoEnabled||st.calTask||st.writing||st.nvmWorking||st.calStaged||st.calpoints?.length||st.testLogging)return;
  const words=st.nvmBackup.slice(),uid=st.uid.hex,session=st.sessionIndex;
  if(!standardPressureReference(words)||getActiveDSPRange())return;
  if(!window.confirm('Nur bestätigen, wenn das ursprüngliche Kalibrierziel dieses Sensors nachweislich 10–90 % VDD (z. B. 0.5–4.5 V bei 5 V) war. Die Prozentanzeige ist eine digitale Näherung, keine Druckprüfung. USER-ID und EEPROM bleiben unverändert.'))return;
  const old=lsGet(standardDisplayKey(uid));
  lsSet(standardDisplayKey(uid),JSON.stringify({target:'ratiometric-10-90-v1',uid,crc:words[63],nvmWords:words}));
  let ok=false;
  try{
   await nvmScan({expertRead:true});
   ok=st.sessionIndex===session&&st.uid?.hex===uid&&!!activeStandardReference();
  }finally{
   if(!ok){
    if(old)lsSet(standardDisplayKey(uid),old);else lsSet(standardDisplayKey(uid),'');
    standardDisplayRange=null;
   }
   renderDSPLive();
   if(!ok&&$('digitalStandardStatus'))$('digitalStandardStatus').textContent='Referenz nicht übernommen: EEPROM/RAM, Chip-ID oder Ausgangsskalierung konnten nicht übereinstimmend bestätigt werden.';
  }
 }
 $('digitalStandardAuto')?.addEventListener('change',async()=>{
  lsSet(autoStandardKey,$('digitalStandardAuto').checked?'1':'0');
  if(!autoStandardEnabled()&&standardDisplayRange?.automatic)standardDisplayRange=null;
  renderDSPLive();
  if(autoStandardEnabled()&&st.chip&&st.uid?.hex&&!getActiveDSPRange()&&!activeStandardReference()&&
     !st.calTask&&!st.writing&&!st.nvmWorking&&!st.calStaged&&!st.calpoints?.length&&!st.testLogging&&!demoEnabled)
   await nvmScan({expertRead:true});
 });
 $('digitalStandardConfirm')?.addEventListener('click',()=>void confirmStandardReference());
 $('digitalStandardForget')?.addEventListener('click',()=>{
  if(st.uid?.hex&&!st.calTask&&!st.writing&&!st.nvmWorking){
   lsSet(standardDisplayKey(st.uid.hex),'');standardDisplayRange=null;renderDSPLive();
  }
 });
 function dspNumber(n){return Number.isFinite(n)?n.toLocaleString('de-CH',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'}
 function liveUserIdContextMatches(proof){
  return !!(proof&&st.port&&st.chip&&!st.closing&&!st.sensorLost&&st.uid?.hex&&proof.port===st.port&&proof.session===st.sessionIndex&&proof.uid===st.uid.hex);
 }
 function currentLiveUserId(){
  if(!st.port||!st.chip||st.closing||st.sensorLost||!st.uid?.hex)return null;
  const value=hasCurrentNvmBackup()?st.nvmBackup[30]:liveUserIdContextMatches(st.liveUserIdProof)?st.liveUserIdProof.value:null;
  // USER has no assignment flag (DS 6.5.5.2). Application convention: 0 = not assigned.
  return Number.isInteger(value)&&value>0&&value<=65535?value:null;
 }
 function renderLiveUserId(){
  const card=$('liveUserIdCard');if(!card)return;
  const value=currentLiveUserId(),visible=value!==null;
  card.hidden=!visible;card.parentElement.classList.toggle('has-user-id',visible);
  const decimal=visible?value.toLocaleString('de-CH'):'—';
  const hex=visible?'0x'+value.toString(16).toUpperCase().padStart(4,'0'):'—';
  if($('liveUserId').textContent!==decimal)$('liveUserId').textContent=decimal;
  if($('liveUserIdHex').textContent!==hex)$('liveUserIdHex').textContent=hex;
 }
 async function readLiveUserId(){
  const context={port:st.port,session:st.sessionIndex,uid:st.uid?.hex};
  st.liveUserIdProof=null;
  if(!liveUserIdContextMatches(context))return;
  try{
   // DS 25DS0170E.04 §6.5.5.2: USER is copied from NVM on start-up.
   // Direct register reads only; no RAM unlock, NVM command or write.
   const value=await readReg(0x6A,1350);
   if(!liveUserIdContextMatches(context)||!Number.isInteger(value)||value<0||value>65535)return;
   if(await readCalibrationUid()!==context.uid||!liveUserIdContextMatches(context))return;
   st.liveUserIdProof={...context,value};
  }catch(error){logging('Sensor-ID nicht verfügbar: '+error.message)}
  finally{renderLiveUserId()}
 }
 function renderLiveOverview(){
  renderLiveUserId();
  const connected=!!st.port&&confirmedSensorForUi();
  const activeADC=connected&&st.adc&&Number.isFinite(st.adc.s);
  const activeDSP=connected&&st.dsp&&Number.isInteger(st.dsp.raw)&&!st.dspError;
  const range=getActiveDSPRange();
  const ref=effectiveMeasurementReference();
  const percent=digitalPercent(activeDSP?st.dsp.raw:null,ref.range,ref.standard);
  if(percent?.source==='standard'&&ref.source==='ram-aodo')percent.source='ram-aodo';
  $('liveAdcS').textContent=activeADC?fmt(st.adc.s):'—';
  $('liveAdcT').textContent=activeADC&&Number.isFinite(st.adc.t)?fmt(st.adc.t):'—';
  const uid=st.uid?.hex;
  const ramAfe2=st.regs[0x1E];
  // Only use an NVM source fallback from this exact verified sensor/session.
  // A live RAM register, if available, always takes priority.
  const afe2=Number.isInteger(ramAfe2)?ramAfe2:connected&&hasCurrentNvmBackup()?st.nvmBackup[29]:null;
  const source=connected&&Number.isInteger(afe2)&&afe2>=0&&afe2<=65535?CAL.temperatureSourceFromAfe2(afe2):null;
  const internalSource=source==='internal';
  const cfgEn=Number.isInteger(st.regs[4])?st.regs[4]:connected&&hasCurrentNvmBackup()?st.nvmBackup[16]:null;
  const chipChannel=connected?chipTemperatureChannel(afe2,cfgEn):null;
  const devBridgeSource=connected&&devTemperatureReady(selectedTemperatureSource())&&['bridge','external'].includes(selectedTemperatureSource());
  const absoluteEnabled=Number.isInteger(st.regs[0x04])&&!!(st.regs[0x04]&0x1000);
  const factoryProfile=internalSource&&CAL.isFactoryTemperatureProfile(st.regs);
  const nvmProfile=internalSource&&absoluteEnabled&&st.uid?.hex&&
   (CAL.programmedTemperatureProfileMatches(readTemperatureRecord('profile',st.uid.hex),st.uid.hex,st.regs)||
    CAL.programmedTemperatureProfileMatches(storedProgrammedNvm(),st.uid.hex,st.regs));
  const ownCalibration=(internalSource||devBridgeSource)&&(absoluteEnabled||devBridgeSource)&&
   ((st.calStaged&&st.calfit?.orderT>0)||nvmProfile);
  const validDsp=!!st.dspT&&!st.dspTError&&Date.now()-st.dspT.time<10000;
  // Two manufacturers' mappings exist: the AN0203 software-fit target differs
  // from the factory example coefficients. Never apply the AN0203 formula to an
  // unknown or factory DSP_T register.
  const ownTemp=ownCalibration&&validDsp?CAL.dspTemperatureCelsius(st.dspT.raw):null;
  const captured=chipChannel&&pressureOnlyCalibration()?internalReference(st.calpoints.filter(capturedReferenceMatches),uid,afe2,cfgEn):null;
  const saved=chipChannel?readTemperatureRecord('reference',uid):null;
  const diag=displayReferenceDiagnostic;
  const confirmedCrc=connected&&hasCurrentNvmBackup()?st.nvmBackup[63]:
   connected&&diag?.port===st.port&&diag?.session===st.sessionIndex&&diag?.uid===uid?diag.crc:null;
  const recovered=internalSource&&uid&&Number.isInteger(confirmedCrc)?
   referenceFromDisplayProfile(storedDisplayProfile(uid),uid,afe2,confirmedCrc):null;
  const reference=captured||(validInternalReference(saved,uid,afe2,cfgEn)?saved:null)||recovered;
  const adcT=connected&&Number.isFinite(st.adc?.t)?st.adc.t:null;
  const adcTC=connected&&Number.isFinite(st.adc?.tc)?st.adc.tc:null;
  const chipAdc=chipChannel==='ADC_TC'?adcTC:chipChannel==='ADC_T'?adcT:null;
  const estimate=chipChannel?estimateInternalTemperature(chipAdc,reference,internalSource&&factoryProfile):{value:null,mode:'unavailable'};
  const reading=chooseLiveTemperature(ownTemp,estimate,ownCalibration);
  const measuredTemp=reading.value,hasTemp=Number.isFinite(measuredTemp),tempMode=reading.mode;
  $('liveTempC').textContent=hasTemp?'≈'+measuredTemp.toLocaleString('de-CH',{minimumFractionDigits:1,maximumFractionDigits:1}):'—';
  $('liveTempUnit').textContent=!connected?'°C · nicht verbunden':!hasTemp?
   (!source?'°C · Quelle wird geprüft':chipChannel==='ADC_TC'?'°C · ADC_TC fehlt':source==='reserved'?'°C · Quelle ungültig':source!=='internal'?'°C · '+(source==='bridge'?'PTC':'Extern')+' unkalibriert':'°C · ADC_T fehlt'):
   reading.outOfRange?'°C · ausserhalb Bereich':
   chipChannel==='ADC_TC'&&tempMode!=='an0203'?(tempMode==='reference'?'°C · Chipreferenz (TC)':'°C · Chipnäherung (TC)'):
   tempMode==='an0203'?(nvmProfile?'°C · NVM-Abgleich':'°C · RAM-Abgleich'):
   tempMode==='factory'?'°C · Werksnäherung':tempMode==='reference'?'°C · Referenznäherung':'°C · Typ. Kennlinie';
  $('liveTempC').parentElement.title=
   'Temperaturquelle: '+(source||'noch nicht gelesen')+
   ' · CFG_AFE2: '+(Number.isInteger(afe2)?'0x'+h(afe2,2)+(Number.isInteger(ramAfe2)?' RAM':' NVM'):'—')+
   ' · CFG_EN: '+(Number.isInteger(st.regs[4])?'0x'+h(st.regs[4],2):'—')+
   ' · ADC_T: '+(Number.isFinite(adcT)?fmt(adcT):'—')+
   ' · ADC_TC: '+(Number.isFinite(adcTC)?fmt(adcTC):'—')+
   ' · Chiptemperatur-Messkanal: '+(chipChannel||'nicht aktiv')+
   ' · DSP_T: '+(validDsp?fmt(st.dspT.raw):'—')+
   (reading.dspFallback?' · DSP_T nicht plausibel/aktuell, interne ADC-Näherung als Ersatz.':'')+
   (reading.outOfRange?' · Berechneter Näherungswert ausserhalb −40…125 °C; Messquelle und Referenz prüfen.':'')+
   (tempMode==='an0203'?' · AN0203-Temperaturskalierung; unabhängig prüfen.':
    tempMode==='reference'?' · Einpunkt-Näherung aus gemessener Chiptemperatur-Referenz bei '+reference.temperature.toFixed(1)+' °C und typischer Elmos-Beispielkennlinie. Nur Anzeige, keine Temperaturkompensation.':
    tempMode==='factory'?' · Erkanntes Elmos-Werksbeispiel; keine Produktionskalibrierung.':
    tempMode==='nominal'?' · Typische Elmos-Beispielkennlinie aus internem ADC-Kanal, nicht individuell kalibriert. Abweichung möglich.':
    ' · Keine geeignete Temperaturkennlinie oder kein aktueller Messwert.');
  $('liveDspS').textContent=activeDSP?fmt(st.dsp.raw):'—';
  $('livePressure').textContent=percent?dspNumber(percent.value):activeDSP?fmt(st.dsp.raw):'—';
  $('livePressureUnit').textContent=percent?.source==='i2c-default'?'% · I²C-Standard':percent?.source==='i2c-manual'?'% · I²C-Vorgabe':percent?.source==='ram-aodo'?'% · AODO-Näherung':
   percent?'% · Effektivwert':
   (checkingDSPScale?'Digits · Profilprüfung':'Digits · kein Abgleichprofil');
  const pressureCard=$('livePressureCard'),tooltip=$('livePressureTooltip');
  if(pressureCard&&tooltip){
   const d=displayReferenceDiagnostic;
   const diagnostic=d?.port===st.port&&d?.session===st.sessionIndex&&d?.uid===st.uid?.hex&&!st.calStaged?d:null;
   const aodo=diagnostic?.comparison||ref.standard;
   const limit=['standard','ram-aodo'].includes(percent?.source)?ref.standard?.limit:range?.limit;
   const lines=[
    'Digitaler Sensorwert (keine Analogmessung)',
    'DSP_S: '+(activeDSP?fmt(st.dsp.raw)+' Digits':'—'),
    'Verwendeter DSP-Bereich: '+(Number.isInteger(ref.range?.dspMin)?fmt(ref.range.dspMin)+' bis '+fmt(ref.range.dspMax)+' Digits':limit?'±'+fmt(limit)+' Digits':'—'),
    'Profil: '+(diagnostic?.profileLimit?'±'+fmt(diagnostic.profileLimit)+' Digits · '+diagnostic.profileSource:range?'±'+fmt(range.limit)+' Digits':'nicht vorhanden'),
    'AODO_F: '+(aodo?aodo.gain.toFixed(6):'nicht verfügbar'),
    'AODO-Endwert: '+(aodo?'±'+aodo.inferredLimit.toFixed(1)+' → ±'+fmt(aodo.limit)+' Digits':'nicht verfügbar'),
    ...(diagnostic?.delta!=null?['Abweichung: '+fmt(diagnostic.delta)+' Digits (Toleranz 100)']:[]),
    ...(diagnostic?.decision?[diagnostic.decision]:[]),
    ...(percent?.source==='ram-aodo'?['Näherung ausschliesslich aus bereits gelesenen RAM-AODO-Registern; 10–90 % VDD als Ziel angenommen. NVM/Abgleich nicht geprüft.']:[]),
    ...(aodo?['AODO setzt 10–90 % VDD und ein 100-Digit-Raster voraus.']:[]),
    ...(percent?.source==='standard'?['Verwendet: rekonstruierter DSP-Endwert (Annahme, nicht unabhängig verifiziert).']:[]),
    ...(['i2c-default','i2c-manual'].includes(percent?.source)?['I²C-Anzeige-/Rechenvorgabe. Kein Nachweis des ursprünglichen Druckabgleichs.']:[])
   ];
   // A persistent DOM tooltip avoids native title popups restarting at each live sample.
   const details=lines.join('\n');
   if(tooltip.textContent!==details)tooltip.textContent=details;
   // The entire card is the tooltip trigger. No button or extra layout track.
   pressureCard.classList.toggle('has-pressure-details',connected);
   tooltip.hidden=!connected;
   if(connected){if(!pressureCard.hasAttribute('tabindex'))pressureCard.setAttribute('tabindex','0');}
   else pressureCard.removeAttribute('tabindex');
  }
  renderStandardReferenceUi();
  const highADC=!!activeADC&&(st.adc.s<=-32768||st.adc.s>=32767);
  $('liveAdcAlert').hidden=!highADC;
  $('liveAdcS').parentElement?.classList.toggle('live-warning',highADC);
  const ongoing=st.writing||st.calTask||st.nvmWorking;
  const staleLive=connected&&st.live&&(!st.adc||Date.now()-st.adc.time>5000);
  const plcNotLatched=connected&&st.iface==='plc'&&st.powerCycleResult?.plcEnabledInRam===false;
  const periodMode=P.periodMode(st.measurementPeriod);
  const mode=!connected?(st.port?(st.reinitRunning&&!sensorSearchStopped()?'Sensor wird initialisiert':'Sensor nicht verbunden'):'Offline'):ongoing?'Chipvorgang läuft':st.live?
   plcNotLatched?'One Wire im RAM nicht dauerhaft aktiv':
   periodMode==='disabled'?'Messzyklus deaktiviert (CFG_PERIOD=0)':
   staleLive?'Live · keine neue ADC-Antwort':
   periodMode==='single'?'Live · Einzelmessungen per CMD start':'Live':
   st.dspError?'DSP-Lesefehler':st.manualLivePause?'Manuell pausiert':'Live nicht gestartet';
  $('liveState').textContent=mode;
  $('liveState').title='Live ADC_S: '+st.liveReadSuccesses+'/'+st.liveReadAttempts+
   ' erfolgreiche Abfragen'+(st.liveLastError?' · Letzter Fehler: '+st.liveLastError:'')+
   (plcNotLatched?' · CFG_SPI_I2C.plc_en im RAM ist 0':'')+
   (st.live?' · Abfragepause '+(lastLiveDelayMs??livePacing?.delay(liveIntervalMs)??Math.max(400,liveIntervalMs))+' ms':'');
  if($('liveDiagnostic'))$('liveDiagnostic').textContent=connected?
   'ADC '+st.liveReadSuccesses+'/'+st.liveReadAttempts+
   ' · CFG_PERIOD '+(st.measurementPeriod==null?'?':'0x'+P.hx(st.measurementPeriod,2))+
   (st.powerCycleResult?.livePeriodAdjustedInRam?' (RAM-Live-Modus)':'')+
   (periodMode==='single'?' (Einzelmessung)':'')+
   (periodMode==='disabled'?' (deaktiviert)':'')+
   (st.measurementStatus!=null?' · STATUS '+(st.measurementStatus&1?'idle':'run'):'')+
   (st.live?' · Pause '+(lastLiveDelayMs??livePacing?.delay(liveIntervalMs)??Math.max(400,liveIntervalMs))+' ms':'')+
   '':'';
  
  $('liveStateDot').className='live-meta-dot'+(ongoing?' is-working':st.live&&!staleLive?' is-live':'');
  const measured=activeADC?st.adc.time:activeDSP?st.dsp.time:null;
  $('liveLastRead').textContent=measured?new Date(measured).toLocaleTimeString('de-CH'):'Keine Messwerte';

 }
 function renderDSPLive(){
  const connected=!!st.port&&confirmedSensorForUi();
  const fresh=connected&&st.dsp&&Number.isInteger(st.dsp.raw);
  const range=getActiveDSPRange();
  const effective=measurementValue(fresh?st.dsp.raw:null,effectiveMeasurementReference());
  const reading=effective.sensorPercent===null?dspDisplayReading(fresh?st.dsp.raw:null,range):{value:effective.sensorPercent,unit:'%'};
  const source=st.dspError?'DSP_S-Lesefehler':st.nvmDone?'Neue Kennlinie in NVM, Neustart noch prüfen':st.calStaged?'Neue Koeffizienten im RAM':st.chip?'DSP-Ausgabe des Chips – Kalibrierung nicht automatisch bestätigt':'Kein Chip verbunden';
  const time=st.dspError?'DSP_S (0x30) konnte nicht gelesen werden':fresh?new Date(st.dsp.time).toLocaleTimeString('de-CH'):'Noch keine DSP-Messung';
  for(const prefix of ['afe','verify']){
   $(prefix+'DspValue').textContent=reading.unit==='Digits'?fmt(reading.value):dspNumber(reading.value);
   $(prefix+'DspUnit').textContent=reading.unit||'—';
   $(prefix+'DspRaw').textContent=fresh?'DSP_S: '+fmt(st.dsp.raw)+' Digits':'DSP_S: — Digits';
   $(prefix+'DspSeen').textContent=st.dspError?time:checkingDSPScale?'Sensorprofil wird geprüft':'Letzte Messung: '+time;
   $(prefix+'DspMode').textContent=source;
  }
  renderLiveOverview();
 }
 function updateDSP(raw,source){
  if(!Number.isInteger(raw)||raw<-32768||raw>32767)throw Error('Ungültiger DSP_S-Wert');
  st.dsp={raw,source,time:Date.now()};st.dspError=null;if(st.live&&!st.calTask&&!st.writing)scheduleLiveRender();else renderDSPLive()
 }
  function pressureUnit(){const opt=$('calUnit').value;return opt==='custom'?($('calUnitOther').value.trim()||'Einheit'):opt}
 function pointName(which){return ($((which==='lo'?'pointLoName':'pointHiName')).value.trim()||('Messpunkt '+(which==='lo'?'1':'2')))}
 function calibrationPointCount(){const count=Number($('calPointCount').value);return Number.isInteger(count)&&count>=2&&count<=10?count:Infinity}
 function calibrationReadinessReason(){
  const count=calibrationPointCount();
  if(!Number.isFinite(count))return 'Anzahl Kalibrierpunkte ist ungültig.';
  if(st.calpoints.length<count)return 'Noch '+(count-st.calpoints.length)+' von '+count+' Kalibrierpunkten aufnehmen.';
  if(st.calpoints.length>count)return 'Mehr Messpunkte gespeichert als im Plan vorgesehen. Messplan kontrollieren.';
  const lo=st.points.lo,hi=st.points.hi;
  if(!lo||!hi||!Number.isFinite(lo.v)||!Number.isFinite(hi.v))
   return 'Unterer oder oberer Druckreferenzpunkt fehlt bzw. liefert keinen gültigen ADC_S-Wert.';
  const span=Math.abs(lo.v-hi.v);
  if(span<10)return 'Alle '+count+' Messpunkte vorhanden, aber der Druckhub zwischen unterem und oberem Druckpunkt ist nur '+
   span.toLocaleString('de-CH',{maximumFractionDigits:1})+
   ' Digits. Druckbeaufschlagung prüfen und die Druckreferenzpunkte neu aufnehmen.';
  const gains=JSON.stringify(st.staged);
  if(st.calpoints.some(x=>JSON.stringify(x.gains)!==gains))
   return 'Messpunkte wurden mit unterschiedlichen AFE-Gains aufgenommen. PGA1/PGA2/Offset/Brückenpolarität prüfen und betroffene Punkte erneut aufnehmen.';
  if(st.calpoints.some(x=>x.temperatureSource!==pointTemperatureSource()))
   return 'Messpunkte wurden mit unterschiedlicher Temperaturmessquelle aufgenommen. Quelle kontrollieren und Messpunkte neu erfassen.';
  if(st.calpoints.some(x=>!capturedReferenceMatches(x)))
   return 'Ein aufgenommener Messpunkt hat andere Druck-/Temperaturreferenzen als die aktuelle Eingabe. Nur den betroffenen Punkt erneut aufnehmen.';
  return 'Messreihe ist noch nicht vollständig gültig. Referenzbereich und eindeutige Punktzuordnung prüfen.';
 }
 function capturedReferenceMatches(point){
  if(!point||!['lo','hi','extra'].includes(point.kind))return false;
  let pId,tId;
  if(point.kind==='lo'){pId='pmin';tId='calLoTemp'}
  else if(point.kind==='hi'){pId='pmax';tId='calHiTemp'}
  else{
   if(!Number.isInteger(point.slot)||point.slot<1||point.slot>8)return false;
   pId='calExtra'+point.slot+'Pressure';tId='calExtra'+point.slot+'Temp';
  }
  const pressure=Number($(pId).value),temperature=Number($(tId).value);
  return Number.isFinite(pressure)&&Number.isFinite(temperature)&&
   point.pressure===pressure&&point.temperature===temperature&&point.unit===pressureUnit();
 }
 function calEndpointsReady(){
  const count=calibrationPointCount(),lo=st.points.lo,hi=st.points.hi;
  if(!Number.isFinite(count)||!lo||!hi||!Number.isFinite(lo.v)||!Number.isFinite(hi.v)||Math.abs(lo.v-hi.v)<10)return false;
  const gains=JSON.stringify(st.staged);
  if(JSON.stringify(lo.gains)!==gains||JSON.stringify(hi.gains)!==gains)return false;
  if(st.calpoints.length!==count||st.calpoints.some(x=>JSON.stringify(x.gains)!==gains||!Number.isFinite(x.adc_s)||x.temperatureSource!==pointTemperatureSource()||!capturedReferenceMatches(x)))return false;
  const pmin=Number($('pmin').value),pmax=Number($('pmax').value);
  if(!(pmax>pmin)||lo.pressure!==pmin||hi.pressure!==pmax)return false;
  if(st.calpoints.filter(x=>x.kind==='lo').length!==1||st.calpoints.filter(x=>x.kind==='hi').length!==1)return false;
  return Array.from({length:count-2},(_,i)=>i+1).every(slot=>st.calpoints.filter(x=>x.kind==='extra'&&x.slot===slot).length===1)
 }
 function selectedTemperatureSource(){return $('calTempSource').value}
 function pressureOnlyCalibration(){return Number($('calTOrder').value)===0&&$('calFitMode').value==='full';}
 function pointTemperatureSource(){
  if(!pressureOnlyCalibration())return selectedTemperatureSource();
  if(demoEnabled)return 'internal';
  const word=st.regs[0x1E];
  return Number.isInteger(word)?CAL.temperatureSourceFromAfe2(word):null;
 }
 function hardwareTemperature(source=selectedTemperatureSource()){
  const d=st.ptcHardware;return ptcDev&&!demoEnabled&&st.chip&&st.port&&d?.port===st.port&&d.session===st.sessionIndex&&d.uid===st.uid?.hex&&d.source===source?d.words:null;
 }
 // Only update the selection; the manual change handler intentionally resets RAM.
 function selectSensorTemperatureSource(afe2){
  const source=CAL.temperatureSourceFromAfe2(afe2),select=$('calTempSource');
  if(!['internal','bridge','external'].includes(source)||!select||![...select.options].some(o=>o.value===source))return null;
  select.value=source;acceptedTemperatureSource=source;
  window.ELMOS_PTC_DEV_UI?.sourceChanged?.();
  window.ELMOS_GUIDED?.temperatureSourceChanged?.();
  return source;
 }
 async function readSensorTemperatureSelection(){
  if(demoEnabled)return selectedTemperatureSource();
  if(!st.chip||!st.port||!st.uid?.hex||newCalibrationBlocker()||st.calpoints.length||st.calStaged||st.temperatureBaseline)return null;
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,resume=st.live&&!st.manualLivePause;
  const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost;
  stopLive();st.calTask=true;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(!same()||await readCalibrationUid()!==uid)throw Error('Sensoridentität nicht bestätigt.');
   const afe2=await readReg(0x1E);
   if(!same()||await readCalibrationUid()!==uid||!same())throw Error('Sensor gewechselt.');
   st.regs[0x1E]=afe2;
   return selectSensorTemperatureSource(afe2);
  }finally{st.calTask=false;renderStatus();if(resume&&same())startLive();}
 }
 // Read-only reuse: verified EEPROM, current RAM, UID and fresh ADC_T.
 // This confirms the current operating point, not the entire temperature range.
 async function adoptStoredTemperatureAfe(){
  if(!ptcDev||demoEnabled||!hasCurrentNvmBackup()||verifiedBlankRamStart())return false;
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex,original=st.nvmBackup;
  const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost&&hasCurrentNvmBackup()&&st.nvmBackup===original;
  const source=selectedTemperatureSource();
  if(!['bridge','external'].includes(source)||CAL.temperatureSourceFromAfe2(original[29])!==source)return false;
  try{
   if(!same()||await readCalibrationUid()!==uid)throw Error('UID nicht bestätigt.');
   const [cfgEn,afe0,afe2,period]=await readRegisterList([4,0x1A,0x1E,0x0E]);
   const words={source,cfgEn,afe0,afe2},biasMode=source==='external'?Number(!!(afe2&0x0800)):0;
   if(afe2!==original[29]||((afe0^original[27])&0xf3)!==0||((cfgEn^original[16])&0x100c)!==0||period!==1)throw Error('Gespeichertes Temperaturprofil stimmt nicht mit aktivem RAM überein.');
   const warnings=validateDevTemperatureConfiguration(words,await bootSnapshot(),biasMode);
   if(source==='bridge'&&(await readReg(0x66)!==original[11]||await readReg(0x68)!==original[12]))throw Error('Werkstrimm nicht bestätigt.');
   await readReg(0x28);
   const samples=[];
   for(let i=0;i<5;i++)samples.push((await readFreshDevTemperature(0x28,4)).value);
   if(samples.some(v=>v<=-32768||v>=32767))throw Error('ADC_T gesättigt.');
   if(source==='bridge'){
    const A=ELMOS_TEMPERATURE_AFE,svdd=A.SUPPLIES[bridgeSupplyCode(afe0)];
    if(!samples.every(adc=>A.estimate({adc,svdd,afe0,afe2}).valid))throw Error('ADC_T ausserhalb RPGA-/MUX-Bereich.');
   }
   if(!same()||await readCalibrationUid()!==uid||!same())throw Error('Sensor gewechselt.');
   const reread=await readRegisterList([4,0x1A,0x1E,0x0E]);
   if(!same()||reread.some((v,i)=>v!==[cfgEn,afe0,afe2,period][i])||selectedTemperatureSource()!==source)throw Error('Temperaturprofil während Prüfung geändert.');
   const adc=samples.slice().sort((a,b)=>a-b)[2];
   st.ptcHardware={port,session,uid,source,biasMode,words,stored:true,adc,warnings};
   Object.assign(st.regs,{4:cfgEn,26:afe0,30:afe2});st.afe0=afe0;
   logging('Gespeicherte Temperatur-AFE übernommen: '+source+' · ADC_T '+adc+' · kein RAM-/NVM-Schreiben.');
   return true;
  }catch(error){st.ptcHardware=null;logging('Vorhandene Temperatur-AFE nicht freigegeben: '+error.message);return false;}
 }
 function devTemperatureReady(source){return ptcDev&&(demoEnabled?!!demoPort?.ptcConfigured(source):!!hardwareTemperature(source));}
 function devTemperatureWords(){return demoEnabled?demoPort.ptcWords():hardwareTemperature();}
 function temperatureAfeTransportReady(){
  return ptcDev&&!demoEnabled&&st.mode==='usb'&&!!st.chip&&!!st.port&&!st.closing&&!st.sensorLost&&(
   st.iface==='plc'&&(st.adapterKind==='ssp3'||(st.adapterKind==='bridge'&&st.bridgeGenericRam&&st.bridgeUserNvm))||
   st.iface==='i2c'&&st.adapterKind==='bridge'&&st.bridgeI2c&&st.bridgeGenericRam&&i2cNvmSupported()&&!st.bridgeReadOnly&&bridgeColdStartVerified());
 }
 async function confirmTemperaturePeriod(){
  const period=await readReg(0x0E);
  if(period!==1&&!(period===2&&st.iface==='i2c'&&temperatureAfeTransportReady()))throw Error('Temperatur-AFE benötigt kontinuierliche Messung oder bestätigten I²C-Einzelmessmodus.');
  st.measurementPeriod=period;return period;
 }
 async function readFreshDevTemperature(addr,bit,read=readReg){
  if(st.iface==='i2c'&&st.measurementPeriod===2){
   if(![0x28,0x2A,0x2E,0x30].includes(addr)||!temperatureAfeTransportReady())throw Error('I²C-Temperaturmessung nicht freigegeben.');
   // If a pressure conversion already started the paired temperature sample, let it finish.
   // Only trigger another conversion when the chip is idle and the requested update is absent.
   let flags=await read(0x36);
   for(let i=0;i<20&&!(flags&bit)&&!(flags&1);i++){await sleep(25);flags=await read(0x36)}
   if(!(flags&bit)){if(!(flags&1))throw Error('I²C-Einzelmessung: Idle nicht bestätigt.');await triggerSingleMeasurement({capture:true,temperatureTransaction:st.ramWriteScope==='dev-temperature'&&st.writing});}
  }
  for(let attempt=0;attempt<20;attempt++){
   if((await read(0x36))&bit){
    const value=P.sign16(await read(addr)),status=await read(0x32);
    if(status&bit)return {value,status};
   }
   await sleep(80);
  }
  throw Error('Keine neue '+(addr===0x28?'ADC_T':'DSP_T')+'-Konversion bestätigt (STATUS_SYNC).');
 }
 function validateDevTemperatureConfiguration(words,boot,biasMode){
  const result=ELMOS_TEMPERATURE_AFE.validateProfile({...words,pads0:boot[8],pads1:boot[10],pads2:boot[12],spiI2c:boot[6],biasMode});
  if(result.errors.length)throw Error(result.errors.join(' · '));
  return result.warnings;
 }
 async function configureHardwareTemperature(profile,code,temperature,onProgress,standalone=false){
  if(!temperatureAfeTransportReady())throw Error('Temperatur-AFE: bestätigter One-Wire-Programmer oder I²C-Bridge mit CRC, generischem RAM, I²C-NVM und direktem Kaltstart erforderlich.');
  if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
  if(!hasCurrentNvmBackup())throw Error('Original-NVM mit UID und CRC zuerst lesen.');
  await ensureCalibrationMeasurementReady();
  const uid=st.uid.hex,port=st.port,session=st.sessionIndex,original=st.nvmBackup.slice();
  const source=profile.source,bridge=source==='bridge';
  if(!['bridge','external'].includes(source)||(!standalone&&source!==selectedTemperatureSource()))throw Error('Temperaturquelle nicht eindeutig.');

  if(st.calpoints.length||storedCalibrationCheckpoint(uid)){
   if(!window.confirm('Temperatur-AFE ändern? Vorhandene Kalibriermesspunkte und gespeicherter Entwurf werden verworfen.'))throw Error('Abgebrochen; bisherige Messpunkte bleiben erhalten.');
  }
  if(!window.confirm('Experimentelles Temperaturprofil auf Sensor '+uid+' ins RAM schreiben? Nur RAM, kein NVM. Original-EEPROM bleibt erhalten.'))throw Error('Abgebrochen.');
  const resume=st.live&&!st.manualLivePause;stopLive();st.calTask=true;st.writing=true;st.ramWriteScope='dev-temperature';
  let saved=null,started=false,measurement=null,plan=null,nominalOnly=false,finalProbe=null,probes=[],warnings=[];
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session)throw Error('Sensor gewechselt.');
   const boot=await bootSnapshot();if(st.boot&&!sameBoot(st.boot,boot))throw Error('Bootregister seit letzter Prüfung verändert.');
   saved={4:boot[4],26:await readReg(0x1A),30:await readReg(0x1E)};
    const previousBaseline=st.temperatureBaseline;
    if(!previousBaseline||previousBaseline.port!==port||previousBaseline.session!==session||previousBaseline.uid!==uid){const registers={...saved};for(const addr of CAL_REGS)registers[addr]=await readReg(addr);st.temperatureBaseline={port,session,uid,registers,nvm:original.slice()};}
   const svddCode=bridgeSupplyCode(saved[26]);
   if(![0,1,2].includes(svddCode)||profile.svddCode!==svddCode)throw Error('SVDD seit AFE-Auslegung geändert.');
   if(bridge&&(await readReg(0x66)!==original[11]||await readReg(0x68)!==original[12]))throw Error('G01/G2OFF im RAM stimmen nicht mit dem Factory-NVM überein. Sensor neu starten.');
   let target;
   const A=ELMOS_TEMPERATURE_AFE;
   const bridgeTarget=c=>A.merge({afe0:saved[26],afe2:saved[30],cfgEn:saved[4],code:c,svddCode});
   const writeTarget=async next=>{
    warnings=[...new Set([...warnings,...validateDevTemperatureConfiguration({source,...next},boot,bridge?0:profile.eocBias),...validateDevTemperatureConfiguration({source,...next,cfgEn:(original[16]&~0x100c)|(next.cfgEn&0x100c)},{6:original[17],8:original[18],10:original[19],12:original[20]},bridge?0:profile.eocBias)])];
    if(((saved[26]^next.afe0)&~0xf0)!==0||((saved[30]^next.afe2)&~0x0fff)!==0||((saved[4]^next.cfgEn)&~0x100c)!==0||((original[29]^next.afe2)&~0x0fff)!==0||(!bridge&&((original[27]^next.afe0)&0xf0)!==0))throw Error('DEV: nicht zulässige AFE-Bits oder ursprüngliches NVM-Profil.');
    if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session||(!standalone&&selectedTemperatureSource()!==source))throw Error('Sensor oder Temperaturquelle gewechselt.');
    st.devTemperatureWrite={4:next.cfgEn,26:next.afe0,30:next.afe2};
    for(const addr of [0x1A,0x1E,4]){const v=st.devTemperatureWrite[addr];if(await readReg(addr)!==v){started=true;await maintWrite(addr,v);}if(await readReg(addr)!==v)throw Error('Temperatur-AFE Rücklesen fehlgeschlagen 0x'+h(addr));}
   };
   const probe=async next=>{
    await writeTarget(next);await sleep(300);
    await readReg(0x28); // discard previous conversion / clear ADC_T update event
    const samples=[];for(let i=0;i<7;i++){samples.push((await readFreshDevTemperature(0x28,0x0004)).value);if(i<6)await sleep(80);}
    const result=A.assessProbe({samples,svdd:A.SUPPLIES[svddCode],afe0:next.afe0,afe2:next.afe2});
    probes.push(result);logging('DEV RPGA '+result.code+' ADC_T '+result.adc+' · Streuung '+result.spread+' · '+(result.valid?'gültig':result.saturated?'Sättigung':'ausserhalb Bereich/instabil'));
    return result;
   };
   await confirmTemperaturePeriod();
   await ramGrant();
   if(bridge){
    if(code===null&&standalone&&profile.autoMeasured===true){
     await confirmTemperaturePeriod();
     const order=A.probeOrder({svddCode});
     for(const c of order){
      onProgress?.('Auto-AFE: RPGA '+c+' · '+(probes.length+1)+' / '+order.length+' Messreihen …');
      await probe(bridgeTarget(c));
     }
     const best=A.selectMeasuredRpga(probes);
     if(!best)throw Error('Keine gültige RPGA-Stufe gefunden. Brückenbeschaltung, SVDD und ADC_T prüfen.');
     code=best.code;target=bridgeTarget(code);
     onProgress?.('RPGA '+code+' · optimale gemessene Reserve wird rückgeprüft …');
     finalProbe=await probe(target);
     if(!finalProbe.valid||!A.selectMeasuredRpga([finalProbe]))throw Error('Gewählte RPGA-Stufe bei Rückprüfung nicht stabil oder ausserhalb Messbereich.');
     if(Math.abs(finalProbe.resistanceOhm/best.resistanceOhm-1)>0.05)throw Error('Widerstand hat sich während Auto-AFE verändert. Temperatur stabilisieren und erneut starten.');
     measurement={ohm:finalProbe.resistanceOhm,temp:Number.isFinite(temperature)?temperature:null,adc:finalProbe.adc,current:finalProbe.current,code,spread:finalProbe.spread,source:'adc-t-estimate',bounds:A.resistanceBounds({adc:finalProbe.adc,svddCode,afe0:target.afe0,afe2:target.afe2})};
     plan={method:'measured-rpga',selection:{best:A.rpga(code)},tested:order.length,headroom:best.headroom,normalizedHeadroom:best.normalizedHeadroom};
     nominalOnly=true;
     warnings.push('RPGA aus realen Messungen ohne Widerstands-/TKR-Modell gewählt. Reserve bei aktueller Temperatur geprüft; vollständiger Temperaturbereich erst durch reale Messpunkte bestätigt.');
    }else if(code===null){
     if(!Number.isFinite(temperature)||temperature<profile.minTemp||temperature>profile.maxTemp)throw Error('Tatsächliche Referenztemperatur im Betriebsbereich eingeben.');
     await confirmTemperaturePeriod();
     const nominal=PTC_PROFILE.range(profile).nominalOhm;
     const order=A.probeOrder({svddCode,resistanceOhm:nominal});let found=null;
     for(const c of order){onProgress?.('RPGA '+c+' wird gemessen ('+(probes.length+1)+' / 16) …');const result=await probe(bridgeTarget(c));if(result.valid){found=result;break;}}
     if(!found)throw Error('Keine RPGA-Stufe mit stabilem ADC_T im spezifizierten Bereich gefunden. Brücke, PTC, SVDD und Messzyklus prüfen.');
     const uncertainty=Number(profile.measurementUncertainty??15);
     if(!Number.isFinite(uncertainty)||uncertainty<0||uncertainty>=100)throw Error('Ungültige Unsicherheit der Widerstandsschätzung.');
     measurement={ohm:found.resistanceOhm,temp:temperature,uncertainty,adc:found.adc,current:found.current,code:found.code,spread:found.spread,source:'adc-t-estimate',bounds:A.resistanceBounds({adc:found.adc,svddCode,afe0:bridgeTarget(found.code).afe0,afe2:bridgeTarget(found.code).afe2})};
     onProgress?.('Gesamtwiderstand ca. '+Math.round(measurement.ohm)+' Ω · RPGA '+found.code+' · Temperaturbereich wird berechnet …');
     try{plan=PTC_PROFILE.plan(profile,measurement);}catch(e){warnings.push('PTC-Modell passt nicht zur gemessenen Widerstandsschätzung: '+e.message+' · gemessene RPGA-Stufe bleibt verfügbar.');plan={...PTC_PROFILE.plan(profile),selection:{...PTC_PROFILE.plan(profile).selection,best:A.rpga(found.code)}};nominalOnly=true;measurement.modelMismatch=true;}
     if(!plan.selection.best){const alt=PTC_PROFILE.plan({...profile,fullSupplyTolerance:false},measurement);if(alt.selection.best){plan=alt;nominalOnly=true;warnings.push('RPGA-Auslegung nur mit nominaler SVDD möglich. Temperaturgrenzen separat prüfen.');}}
     if(!plan.selection.best){plan={...plan,selection:{...plan.selection,best:A.rpga(found.code)}};nominalOnly=true;warnings.push('Kein RPGA deckt die gesamte modellierte Temperaturhülle ab. Aktuell gemessene Stufe wird verwendet; Temperaturgrenzen real prüfen.');}
     code=plan.selection.best.code;target=bridgeTarget(code);
     onProgress?.('Optimale RPGA '+code+' wird eingestellt und rückgemessen …');
     finalProbe=await probe(target);
     if(!finalProbe.valid&&code!==found.code){warnings.push('Vorgeschlagene RPGA-Stufe bei aktueller Temperatur ungeeignet; Rückkehr zur gültig gemessenen Stufe.');code=found.code;target=bridgeTarget(code);finalProbe=await probe(target);plan={...plan,selection:{...plan.selection,best:A.rpga(code)}};nominalOnly=true;}
     if(!finalProbe.valid)throw Error('Keine gültige stabile ADC_T-Messung nach Einstellung.');
     if(Math.abs(finalProbe.resistanceOhm/measurement.ohm-1)>Math.max(0.05,uncertainty/100))warnings.push('R-Schätzungen nach RPGA-Wechsel weichen ab. Modell nicht als präzise Widerstandsmessung verwenden; reale Temperaturpunkte prüfen.');
    }else{target=bridgeTarget(A.rpga(code).code);await confirmTemperaturePeriod();finalProbe=await probe(target);if(!finalProbe.valid)throw Error('Manuelle RPGA-Auslegung liefert keinen gültigen stabilen ADC_T.');}

   }else{
    plan=ELMOS_EXTERNAL_AFE.plan(profile);
    if(!code||!plan.candidates.some(g=>g.i===code.i&&g.j===code.j))throw Error('EOC-AFE-Vorschlag ungültig.');
    if(!plan.best||!code.valid)warnings.push('EOC-Modell deckt den vollständigen Temperatur-/Toleranzbereich nicht ab. Reale Messung erforderlich.');
    if(profile.eocBias===1&&!window.confirm('Interne 10-µA-Stromquelle einschalten? Nur für passiven Diodenfühler bzw. dafür ausgelegte Beschaltung.'))throw Error('Diodenstrom nicht bestätigt.');
    target={afe0:saved[26],afe2:ELMOS_EXTERNAL_AFE.merge(saved[30],profile,code),cfgEn:(saved[4]&~0x100c)|0x1004};
    await writeTarget(target);await sleep(300);await readReg(0x28);
    const samples=[];for(let i=0;i<7;i++){samples.push((await readFreshDevTemperature(0x28,0x0004)).value);if(i<6)await sleep(80);}
    finalProbe=ELMOS_EXTERNAL_AFE.assessSamples(samples);
    if(finalProbe.saturated){
     for(const g of plan.candidates.filter(g=>g.g1*g.g2<code.g1*code.g2).sort((a,b)=>b.g1*b.g2-a.g1*a.g2||b.g1-a.g1)){
      onProgress?.('EOC: niedrigere Verstärkung '+g.g1+' × '+g.g2+' wird gemessen …');
      target={...target,afe2:ELMOS_EXTERNAL_AFE.merge(saved[30],profile,g)};await writeTarget(target);await sleep(300);await readReg(0x28);
      const trial=[];for(let i=0;i<7;i++){trial.push((await readFreshDevTemperature(0x28,0x0004)).value);if(i<6)await sleep(80);}
      finalProbe=ELMOS_EXTERNAL_AFE.assessSamples(trial);if(!finalProbe.saturated){code=g;warnings.push('EOC: geringere Verstärkung nach realer ADC-Sättigung gewählt.');break;}
     }
     if(finalProbe.saturated)throw Error('EOC ADC_T auch bei getesteten niedrigeren Verstärkungen gesättigt. Eingangsspannung prüfen.');
    }
    plan={...plan,best:code};
    if(finalProbe.outsideRecommended)warnings.push('EOC ADC_T ausserhalb empfohlenem Linearbereich ±23593 Digits.');
    if(finalProbe.unstable)warnings.push('EOC ADC_T noch instabil. Temperatur vor Messpunkt stabilisieren.');
   }
   if(((saved[26]^target.afe0)&~0xf0)!==0||((saved[30]^target.afe2)&~0x0fff)!==0||((saved[4]^target.cfgEn)&~0x100c)!==0)throw Error('DEV: nicht zulässige AFE-Bits.');
   if(((original[29]^target.afe2)&~0x0fff)!==0||(!bridge&&((original[27]^target.afe0)&0xf0)!==0))throw Error('DEV: ursprüngliches NVM-Profil passt nicht zum Ziel.');
   await writeTarget(target);
   const expectedBoot={...boot,4:target.cfgEn};if(!sameBoot(expectedBoot,await bootSnapshot())||await readCalibrationUid()!==uid)throw Error('Bootregister oder UID nach AFE-Übernahme verändert.');
   st.boot=expectedBoot;st.afe0=target.afe0;st.regs[0x1A]=target.afe0;st.regs[0x1E]=target.afe2;st.regs[4]=target.cfgEn;
   st.ptcHardware={port,session,uid,source,biasMode:bridge?0:profile.eocBias,words:{source,...target}};
   st.calibrationPreflight=null;lsSet(checkpointKey(uid),'');erasePoints();st.trend=[];st.history=[];
   renderAFEStepperState();await readADC({temperatureTransaction:true});
   if(measurement){try{await window.ELMOS_ARCHIVE?.event('dev_temperature_afe_auto',{uid,profile,measurement,finalProbe,probes,nominalOnly,registers:target});}catch(e){logging('DEV AFE-Protokoll: '+e.message);}}
   warnings.forEach(w=>logging('DEV Temperatur-AFE Hinweis: '+w));
   return {...target,uid,experimental:true,measurement,plan,nominalOnly,finalProbe,probes,warnings};
  }catch(error){
   st.ptcHardware=null;st.calibrationPreflight=null;
   if(started&&saved&&st.port===port&&st.sessionIndex===session&&await readCalibrationUid().catch(()=>null)===uid){
    try{st.devTemperatureWrite=saved;await ramGrant();for(const addr of [4,0x1E,0x1A]){await maintWrite(addr,saved[addr]);if(await readReg(addr)!==saved[addr])throw Error('Rücklesen fehlgeschlagen');}st.boot=await bootSnapshot();st.afe0=saved[26];st.regs[0x1A]=saved[26];st.regs[0x1E]=saved[30];st.regs[4]=saved[4];}
    catch(rollback){markSensorUnavailable('DEV Temperatur-AFE Rücksetzung fehlgeschlagen: '+rollback.message);throw Error(error.message+'; RAM-Rücksetzung nicht bestätigt. Sensor stromlos machen und neu verbinden.');}
   }
   throw error;
  }finally{try{await ramLock();}finally{st.devTemperatureWrite=null;st.ramWriteScope=null;st.calTask=false;st.writing=false;renderStatus();if(resume&&st.chip&&!st.closing)startLive();}}
 }

 const temperatureSourceLabels={internal:'Interne Chipdiode (ADC_T)',bridge:'Brückenwiderstand (ADC_T und ADC_TC)',external:'Externer EOC-Sensor (ADC_T)',reserved:'Reservierter Modus (ungültig)'};
 // Recover a temporary non-internal RAM profile only from this chip's verified
 // internal-source EEPROM. Never invent internal trim or silently convert NVM.
 function internalTemperatureRestorePlan(original,ram){
  const actual=CAL.temperatureSourceFromAfe2(ram[0x1E]),stored=CAL.temperatureSourceFromAfe2(original[29]);
  if(stored!=='internal'){
   const t=CAL.internalTemperatureConversion(original);
   if(!['bridge','external','internal'].includes(actual)||((ram[0x1A]^original[27])&0xf0)!==0)throw Error('Temperatur-/RPGA-Profil vor Neuabgleich nicht bestätigt.');
   return {26:ram[26],30:t.afterAfe,4:(ram[4]&~0x100c)|t.afterMode};
  }
  if(actual==='internal')return null;
  if(!['bridge','external'].includes(actual))throw Error('CFG_AFE2: reservierte Temperaturquelle im RAM. Keine automatische Änderung.');
  if(![0,4].includes(original[16]&12))throw Error('EEPROM: interner Temperaturmodus und CFG_EN.t_cor_en passen nicht zusammen.');
  const target={};
  for(const [addr,index,mask] of [[0x1A,27,0x00f0],[0x1E,29,0x0fff],[4,16,0x100c]]){
   if(!Number.isInteger(ram[addr])||ram[addr]<0||ram[addr]>65535)throw Error('Temperaturregister nicht zuverlässig gelesen.');
   target[addr]=(ram[addr]&~mask)|(original[index]&mask);
  }
  for(let i=0;i<CAL_REGS.length;i++)target[CAL_REGS[i]]=original[31+i];
  return target;
 }
 async function ensureInternalTemperatureProfile(){
  if(pressureOnlyCalibration()||!ptcDev||demoEnabled||selectedTemperatureSource()!=='internal')return;
  if(!st.chip||!st.port||st.calTask||st.writing||st.nvmWorking||st.closing)throw Error('Temperaturquelle: zuerst freien, verbundenen Sensor sicherstellen.');
  const actual=await readReg(0x1E);
  st.regs[0x1E]=actual;
  if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
  if(!hasCurrentNvmBackup())throw Error('Temperaturquelle: Original-NVM mit UID und CRC nicht bestätigt.');
  const storedSource=CAL.temperatureSourceFromAfe2(st.nvmBackup[29]),conversion=storedSource!=='internal';
  if(CAL.temperatureSourceFromAfe2(actual)==='internal'){
   if(!conversion)return;
   const b=st.temperatureBaseline,t=CAL.internalTemperatureConversion(st.nvmBackup);
   if(b?.internalConversion&&b.port===st.port&&b.session===st.sessionIndex&&b.uid===st.uid.hex&&CAL.sameNvmImage(b.nvm,st.nvmBackup)&&actual===t.afterAfe&&(await readReg(4)&0x100c)===t.afterMode)return;
   throw Error('RAM ist intern, NVM enthält eine andere Temperaturquelle. Bitte Sensor neu starten und vollständigen Neuabgleich beginnen.');
  }
  if(st.calpoints.length||st.calStaged)throw Error('Temperaturquelle im Chip geändert. Aktive Messpunkte zuerst sichern und neuen Abgleich starten.');
  if(!(st.iface==='plc'&&(st.adapterKind==='ssp3'||(st.adapterKind==='bridge'&&st.bridgeGenericRam&&st.bridgeUserNvm))||st.iface==='i2c'&&st.adapterKind==='bridge'&&st.bridgeGenericRam&&i2cNvmSupported()))throw Error('Interne Temperaturquelle benötigt unterstützten RAM-/User-NVM-Zugriff.');
  if(conversion&&!window.confirm('Vollständiger neuer Temperaturabgleich: '+temperatureSourceLabels[storedSource]+' → interne Chipdiode. Bisheriger DSP-Ausgang ist bis zum neuen Fit nicht gültig. NVM bleibt bis zur abschliessenden Prüfung unverändert. Fortfahren?'))throw Error('Temperatur-Neuabgleich abgebrochen.');
  if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
  if(!hasCurrentNvmBackup())throw Error('Interne Temperaturquelle: Original-EEPROM mit UID und CRC nicht bestätigt.');
  const uid=st.uid.hex,port=st.port,session=st.sessionIndex,original=st.nvmBackup.slice();
  const sameChip=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&hasCurrentNvmBackup()&&CAL.sameNvmImage(original,st.nvmBackup);
  const resume=st.live&&!st.manualLivePause;stopLive();st.calTask=true;st.writing=true;st.ramWriteScope='dev-temperature';st.temperatureRestoring=true;
  let saved=null,started=false;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(!sameChip()||await readCalibrationUid()!==uid)throw Error('Sensor oder EEPROM gewechselt.');
   const boot=await bootSnapshot();
   saved={4:boot[4],26:await readReg(0x1A),30:await readReg(0x1E)};
   for(const addr of CAL_REGS)saved[addr]=await readReg(addr);
   const target=internalTemperatureRestorePlan(original,saved);
   if(!target)return;
   if(selectedTemperatureSource()!=='internal'||!sameChip())throw Error('Temperaturquelle oder Sensor gewechselt.');
   st.devTemperatureWrite=target;await ramGrant();
   for(const addr of [0x1A,0x1E,...CAL_REGS,4]){
    if(!Object.hasOwn(target,addr))continue;
    if(!sameChip()||selectedTemperatureSource()!=='internal')throw Error('Sensor oder Temperaturquelle gewechselt.');
    if(saved[addr]!==target[addr]){started=true;await maintWrite(addr,target[addr]);}
    if(await readReg(addr)!==target[addr])throw Error('Rücklesen fehlgeschlagen: 0x'+h(addr));
   }
   const verifiedBoot=await bootSnapshot();
   if(!sameBoot({...boot,4:target[4]},verifiedBoot)||await readCalibrationUid()!==uid)throw Error('Bootregister oder Chip-UID geändert.');
   st.boot=verifiedBoot;Object.assign(st.regs,target);st.afe0=target[26];st.ptcHardware=null;st.temperatureBaseline=conversion?{port,session,uid,nvm:original.slice(),registers:saved,internalConversion:true}:null;st.calibrationPreflight=null;
   st.trend=[];st.history=[];
   logging(conversion?'Interne Chipdiode für vollständigen Temperatur-Neuabgleich im RAM konfiguriert. Kein NVM-Schreiben.':'Interne Temperaturquelle aus verifiziertem Original-EEPROM ins RAM zurückgesetzt. Kein NVM-Schreiben.');
   await readADC();
  }catch(e){
   if(started){
    try{
     if(!sameChip()||await readCalibrationUid()!==uid)throw Error('Sensor nicht mehr bestätigt.');
     st.devTemperatureWrite=saved;await ramGrant();
     for(const addr of [0x1A,0x1E,...CAL_REGS,4]){if(!sameChip())throw Error('Sensor gewechselt.');if(await readReg(addr)!==saved[addr])await maintWrite(addr,saved[addr]);if(await readReg(addr)!==saved[addr])throw Error('Rücklesen fehlgeschlagen.');}
     st.boot=await bootSnapshot();Object.assign(st.regs,saved);st.afe0=saved[26];
    }catch(rollback){markSensorUnavailable('Temperatur-RAM-Rücksetzung nicht bestätigt: '+rollback.message);throw Error(e.message+'; RAM-Zustand nicht bestätigt. Sensor stromlos machen und neu verbinden.');}
   }
   throw e;
  }finally{try{await ramLock();}finally{st.devTemperatureWrite=null;st.temperatureRestoring=false;st.ramWriteScope=null;st.calTask=false;st.writing=false;renderStatus();if(resume&&st.chip&&!st.closing)startLive();}}
 }
 async function checkCalibrationTemperatureSource(){
  const selected=selectedTemperatureSource();
  if(pressureOnlyCalibration()){
   if(demoEnabled)return {temperatureSource:'internal',afe2:null};
   if(!hasCurrentNvmBackup())throw Error('Druckabgleich: Original-NVM mit UID und CRC nicht bestätigt.');
   const afe2=await readReg(0x1E),cfgEn=await readReg(4),afe0=await readReg(0x1A);
   const source=CAL.validatePressureOnlyTemperatureProfile(st.nvmBackup,{[0x1e]:afe2,4:cfgEn,[0x1a]:afe0},{allowInternalRamModeChange:activePreflight()?.plan.temperatureRamChange===true});
   st.regs[0x1E]=afe2;
   return {temperatureSource:source,afe2};
  }
  if(ptcDev&&demoEnabled&&['bridge','external'].includes(selected)){
   if(!demoPort.ptcConfigured(selected))throw Error('Zuerst Temperatur-AFE im geführten AFE-Schritt einstellen.');
   const afe2=await readReg(0x1E);if(CAL.temperatureSourceFromAfe2(afe2)!==selected||(selected==='bridge'&&(afe2&0x0fff)!==0x014a))throw Error('Simuliertes Temperatur-AFE nicht bestätigt');
   return {temperatureSource:selected,afe2};
  }
  if(selected!=='internal'){
   const d=hardwareTemperature(selected);if(!d)throw Error('DEV: Temperatur-AFE zuerst am verbundenen Sensor einstellen.');
   const afe0=await readReg(0x1A),afe2=await readReg(0x1E),cfgEn=await readReg(4);
   if(afe2!==d.afe2||((afe0^d.afe0)&0xf3)!==0||((cfgEn^d.cfgEn)&0x100c)!==0)throw Error('DEV: Temperatur-AFE seit Übernahme verändert. Neu einstellen.');
   validateDevTemperatureConfiguration({source:selected,afe0,afe2,cfgEn},await bootSnapshot(),st.ptcHardware?.biasMode);
   if(selected==='bridge'&&((afe2&0x0fff)!==0x014a||await readReg(0x66)!==st.nvmBackup?.[11]||await readReg(0x68)!==st.nvmBackup?.[12]))throw Error('Werkstrimm-Konfiguration oder G01/G2OFF verändert.');
   return {temperatureSource:selected,afe2};
  }
  if(demoEnabled)return {temperatureSource:'internal',afe2:null};
  const afe2=await readReg(0x1E);
  st.regs[0x1E]=afe2;
  const actual=CAL.temperatureSourceFromAfe2(afe2);
  if(actual!==selected)throw Error('Temperaturmessquelle stimmt nicht überein: Chip verwendet '+(temperatureSourceLabels[actual]||actual)+
   ' (CFG_AFE2.t_adc_src='+String(afe2&3)+'), ausgewählt ist '+temperatureSourceLabels[selected]+
   '. Chipkonfiguration prüfen; die Web-App verändert CFG_AFE2 nicht automatisch.');
  return {temperatureSource:actual,afe2};
 }
 function chosenCalibrationSamples(){
  const n=Number($('calSampleCount').value);
  if(!Number.isInteger(n)||n<1||n>100)throw Error('Anzahl Samples muss eine ganze Zahl zwischen 1 und 100 sein');
  return n
 }
 function calibrationPointEditBusy(){
  return !!(st.calCapturePending||st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.closing||st.reinitRunning||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.afeWriteActive||st.ramMeasurementStarting||st.nvmDone);
 }
 function removeCalibrationPoint(kind,slot,at){
  if(calibrationPointEditBusy())return false;
  const record=st.calpoints.find(p=>p.kind===kind&&(kind!=='extra'||p.slot===slot)&&p.at===at);
  if(!record)return false;
  st.calpoints=st.calpoints.filter(p=>p!==record);
  if(kind==='lo'||kind==='hi')st.points[kind]=null;
  st.verify=null;st.nvmDone=false;st.postBootProof=null;
  invalidateCalculation('Messpunkt gelöscht. DSP-Koeffizienten und Prüfung müssen erneuert werden.');
  // Remove any older recoverable draft before saving the reduced point set.
  let draftError=null;
  try{
   if(!demoEnabled&&st.uid?.hex){
    if(st.calpoints.length)saveCalibrationCheckpoint({...window.ELMOS_GUIDED?.recoveryState?.(),stage:4});
    else{
     const previous=storedCalibrationCheckpoint(st.uid.hex);
     if(previous?.guided?.plan&&activePreflight())persistCalibrationDraft({...previous,points:[],guided:{...previous.guided,stage:4},at:new Date().toISOString()});
     else discardLocalRecovery(st.uid.hex,'points-invalidated');
    }
   }
  }catch(error){draftError=error;}
  refreshPoints();
  show('calMsg',draftError?'Messpunkt gelöscht. Browser-Entwurf konnte nicht aktualisiert werden: '+draftError.message:'Messpunkt gelöscht. Bitte neu aufnehmen. Alle übrigen Messpunkte bleiben erhalten.','warn');
  // Keep discarded samples in the raw audit log, not in the active calibration.
  if(window.ELMOS_ARCHIVE?.active){
   st.calCapturePending=true;renderFlowState();
   Promise.resolve().then(()=>window.ELMOS_ARCHIVE.event('calibration_point_deleted',{point:record}))
    .catch(error=>show('calMsg','Messpunkt gelöscht, Archivvermerk fehlgeschlagen: '+error.message,'warn'))
    .finally(()=>{st.calCapturePending=false;renderFlowState();});
  }
  return true;
 }
 function renderCapturedPoint(statusId,resultId,record){
  const status=$(statusId),box=$(resultId);
  status.classList.toggle('is-captured',!!record);
  status.textContent=record?'✓ Aufgenommen':'Noch nicht aufgenommen';
  box.replaceChildren();
  box.hidden=!record;
  box.closest('.cal-point-row')?.classList.toggle('cal-point-recorded',!!record);
  if(!record)return;
  const title=document.createElement('div');
  title.className='cal-measure-heading';
  title.textContent='✓ Messpunkt erfolgreich übernommen · '+record.name;
  box.appendChild(title);
  const grid=document.createElement('div');grid.className='cal-measure-grid';
  const measuredCount=Number.isInteger(record.sampleCount)?record.sampleCount:null;
  const precision=n=>Number(n).toLocaleString('de-CH',{maximumFractionDigits:1});
  const entries=[
   ['ADC_S · Median',precision(record.adc_s)+' Digits'],
   ['ADC_T · Median',precision(record.adc_t)+' Digits'],
   ['Streuung ADC_S',measuredCount===1?'Nicht messbar':precision(record.spread)+' Digits'],
   ['Samples',measuredCount===null?'—':String(measuredCount)]
  ];
  for(const [label,value] of entries){
   const item=document.createElement('div');item.className='cal-measure-cell';
   const caption=document.createElement('span');caption.className='cal-measure-label';caption.textContent=label;
   const reading=document.createElement('strong');reading.className='cal-measure-value';reading.textContent=value;
   item.appendChild(caption);item.appendChild(reading);grid.appendChild(item)
  }
  box.appendChild(grid);
  const note=document.createElement('div');note.className='cal-measure-note';
  note.textContent='Referenz: '+record.pressure+' '+(record.unit||pressureUnit())+
   ' · Temperatur: '+record.temperature+' °C'+(record.temperatureSource?' · Quelle: '+(temperatureSourceLabels[record.temperatureSource]||record.temperatureSource):'')+
   (measuredCount===1?' · Achtung: Nur ein Sample – keine Stabilitätskontrolle möglich.':' · Median aller aufgenommenen Samples');
  box.appendChild(note);
  const actions=document.createElement('div');actions.className='cal-point-edit-actions';
  const remove=document.createElement('button');remove.type='button';remove.className='cal-point-delete';
  remove.textContent='Messpunkt löschen';remove.disabled=calibrationPointEditBusy();
  remove.addEventListener('click',()=>{
   if(calibrationPointEditBusy())return;
   if(window.confirm('Diesen Messpunkt löschen und neu aufnehmen? Alle anderen Messpunkte bleiben erhalten.'))removeCalibrationPoint(record.kind,record.slot,record.at);
  });
  actions.appendChild(remove);box.appendChild(actions);
 }

 // A reference for a not-yet-captured or explicitly invalidated point may be
 // corrected without discarding valid points from the same measurement plan.
 function retainedCalibrationReferencesMatch(previous,current,points){
  if(!previous||!current||!Array.isArray(points))return false;
  const stable=['pmin','pmax','calUnit','calUnitOther','calPointCount','calTempSource','calTOrder','calSOrder','calFitMode'];
  return stable.every(id=>previous[id]===current[id])&&points.every(point=>capturedReferenceMatches(point));
 }
 function calibrationReferenceSnapshot(){
  const ids=['pmin','pmax','calUnit','calUnitOther','calPointCount','calTempSource','calTOrder','calSOrder','calFitMode','calLoTemp','calHiTemp'];
  for(let k=1;k<=8;k++)ids.push('calExtra'+k+'Pressure','calExtra'+k+'Temp');
  return Object.fromEntries(ids.map(id=>[id,$(id).value]));
 }
 const checkpointKey=uid=>'elmos-calibration-draft-v1:'+uid;
 function storedCalibrationCheckpoint(uid){
  try{return uid?JSON.parse(lsGet(checkpointKey(uid))||'null'):null}catch(_){return null}
 }
 function recoverableCheckpoint(draft){return !!(draft&&Array.isArray(draft.points)&&(draft.points.length||draft.guided?.plan&&Number(draft.guided.stage)>=3));}
 function persistCalibrationDraft(draft){
  const serialized=JSON.stringify(draft);
  lsSet(checkpointKey(draft.uid),serialized);
  if(lsGet(checkpointKey(draft.uid))!==serialized)throw Error('Abgleichstand nicht lokal gesichert (Browser-Speicher prüfen).');
 }
 async function saveGuidedAfeCheckpoint(guided){
  if(demoEnabled)return true;
  const uid=st.uid?.hex,port=st.port,session=st.sessionIndex,rec=window.ELMOS_ARCHIVE?.current;
  if(!guided?.plan||![3,4].includes(guided.stage)||!uid||!port||!st.chip||rec?.type!=='calibration'||rec.chipUID!==uid||st.nvmDone||st.calpoints.length||!hasCurrentNvmBackup())throw Error('AFE-Zwischenstand: Sensor, Prüfplan oder Original-NVM nicht bestätigt.');
  const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost&&hasCurrentNvmBackup()&&window.ELMOS_ARCHIVE?.current===rec&&!st.nvmDone&&!st.calpoints.length;
  await waitForNewCalibrationIdle({blocker:newCalibrationBlocker,connected:same});
  const resume=st.live&&!st.manualLivePause;stopLive();st.calTask=true;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(!same()||await readCalibrationUid()!==uid)throw Error('Sensor gewechselt.');
   const ram=await readCalibrationProfile(),gains=decodeSafeAFE(ram[R_AFE]);
   if(!same()||await readCalibrationUid()!==uid||!same())throw Error('Sensor während AFE-Sicherung gewechselt.');
   if(!window.ELMOS_CALIBRATION_RECOVERY.sameValue(gains,st.staged))throw Error('AFE-Rücklesung stimmt nicht mit aktiver Einstellung überein.');
   persistCalibrationDraft({version:1,uid,words:st.nvmBackup.slice(),ram,gains,reference:calibrationReferenceSnapshot(),points:[],guided,uiSettings:recoveryUiSettings(),archiveId:rec.id,at:new Date().toISOString()});
   return true;
  }finally{st.calTask=false;if(resume&&same())startLive();renderStatus();}
 }
 let dspRecoveryEvidence=null;
 function dspRecoverySettings(){
  const count=verificationRequiredCount();
  return {count,tolerance:Number($('calVerifyTolerance').value),pmin:Number($('pmin').value),pmax:Number($('pmax').value),
   limit:st.calfit?.outputLimit??Number($('calDspLimit').value),...($('calFitMode').value==='fixed-tke'?{tkePercentPerK:currentProductTke()}:{}),temperatureCheck:!!devPtcFit(),tempTolerance:Number($('devTemperatureTolerance')?.value??2),
   refs:verificationRows().slice(0,count).map(row=>Array.from(row.querySelectorAll('input')).map(el=>el.valueAsNumber))};
 }
 function dspEvidenceCurrent(){
  const e=dspRecoveryEvidence,R=window.ELMOS_CALIBRATION_RECOVERY;
  if(!e||!R||!st.calStaged||!coefficientSettingsCurrent()||!activePreflight()||e.uid!==st.uid?.hex)return null;
  return R.sameValue(e.points,st.calpoints)&&R.sameValue(e.words,st.nvmBackup)&&R.sameValue(e.fit,st.calfit.registers)&&R.sameValue(e.settings,dspRecoverySettings())&&R.sameValue(e.records,st.calValidation)?e:null;
 }
 function invalidateSavedDspEvidence(){
  dspRecoveryEvidence=null;
  if(demoEnabled||!st.calpoints.length||!activePreflight()||st.nvmDone)return;
  try{saveCalibrationCheckpoint({...window.ELMOS_GUIDED?.recoveryState?.(),stage:6});}
  catch(error){ca('calRamMsg','DSP-Sicherung konnte nicht aktualisiert werden: '+error.message,'error');}
 }
 async function readDspRecoveryHardware(){
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex,fit=st.calfit,w=st.calibrationRamWorkspace,proof=activePreflight();
  const same=()=>!!uid&&st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost&&st.calfit===fit&&st.calStaged&&activePreflight()===proof&&calibrationWorkspaceCurrent(w);
  if(!same()||!proof||!coefficientSettingsCurrent()||await readCalibrationUid()!==uid)throw Error('DSP-Prüfnachweis: Sensor, Messprofil oder RAM-Sicherung nicht bestätigt.');
  const addresses=[...new Set([...CAL.PROFILE_REGS.map(([a])=>a),...LOCKED,...CAL_REGS,0xA0,0xA2])];
  const values=await readRegisterList(addresses),hardware=Object.fromEntries(addresses.map((a,i)=>[a,values[i]]));
  if(!same()||await readCalibrationUid()!==uid||!same())throw Error('DSP-Prüfnachweis: Sensor während Rücklesung gewechselt.');
  const f=fit.registers,coeffs=[[0x70,f.so],[0x72,f.sf],...f.coeffs.map((v,i)=>[0x74+2*i,v])];
  if(f.tcoeffs)coeffs.push([0x6C,f.to],[0x6E,f.tf],...f.tcoeffs.map((v,i)=>[0x94+2*i,v]));
  if(!CAL.sameMeasurementProfile(proof.ram,hardware,3|(proof.plan.temperatureRamChange?12:0))||coeffs.some(([a,v])=>hardware[a]!==v)||w.temporary.some(([a,v])=>hardware[a]!==v))throw Error('DSP-Prüfnachweis: Messprofil, Koeffizienten oder temporäre Skalierung abweichend.');
  return hardware;
 }
 function outputRecoveryEvidence(guided){
  if(!guided?.plan||Number(guided.stage)<7||!verificationComplete()||outputScalingPreflight().required||!dspEvidenceCurrent())return null;
  try{
   const target=expert.recoveryOutputTarget(),settings=recoveryUiSettings();
   if(!target||!settings.output)return null;
   return {version:1,uid:st.uid.hex,words:st.nvmBackup.slice(),fit:structuredClone(st.calfit.registers),profile:settings.output,target,
    alarmSkipped:Number(guided.stage)>=9&&guided.useAlarms===false&&settings.alarm?.mode==='skip'&&st.alarmCalibrationSkipped===true&&!st.alarmOnlyPlan};
  }catch(error){logging('Ausgangs-Recovery: '+error.message);return null;}
 }
 function saveCalibrationCheckpoint(guidedOverride=null,evidenceOverride=undefined,outputOverride=undefined){
  if(demoEnabled)return true;
  if(!st.uid?.hex||!st.calpoints.length||st.nvmDone||!activePreflight())throw Error('Aktueller Messpunkt kann nicht gesichert werden: UID oder NVM-/Messprofil-Vorabprüfung fehlt.');
  const proof=activePreflight();
  const draft={version:1,uid:proof.uid,words:proof.words.slice(),ram:{...proof.ram},gains:{...st.staged},reference:calibrationReferenceSnapshot(),points:structuredClone(st.calpoints),at:new Date().toISOString(),
   guided:guidedOverride||(window.ELMOS_GUIDED?.isOpen?.()?window.ELMOS_GUIDED.recoveryState():null),uiSettings:recoveryUiSettings(),
   archiveId:window.ELMOS_ARCHIVE?.current?.id||null,dspEvidence:evidenceOverride===undefined?dspEvidenceCurrent():evidenceOverride};
  draft.outputEvidence=outputOverride===undefined?outputRecoveryEvidence(draft.guided):outputOverride;
  persistCalibrationDraft(draft);
  return true;
 }
 // Read-only BLE batching during calibration preparation.
 function fastBleRamAvailable(archive=false){
  return (newCalibrationBusy||archive||st.calTask||(st.afeWriteActive&&st.writing))&&(st.port?.transport==='ble'||(perfUsbFeature('RAM_READ_BATCH_USB_V1','perfUsbRam')&&perfUsbRamRejected!==st.sessionIndex))&&st.chip&&!!st.uid?.hex&&st.readerAlive&&st.plcAddressVerified&&!st.closing&&!st.sensorLost&&!st.nvmWorking&&st.iface==='plc'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&debugTrace.bridgeInfo?.capabilities?.includes('RAM_READ_BATCH_V1');
 }
 // Local fixed-length read-only AFE sequence, capability-gated to BLE.
 async function readLocalBleAfeSeries(){
  if(!fastBleRamAvailable()||!st.calTask||st.measurementPeriod!==1||perfUsbAfeRejected===st.sessionIndex||!debugTrace.bridgeInfo?.capabilities?.includes('AFE_SAMPLE_SERIES_V1')||(st.port?.transport!=='ble'&&!perfUsbFeature('AFE_SAMPLE_SERIES_USB_V1','perfUsbRam')))return null;
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,slave=st.plcAddress;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.plcAddress===slave&&st.calTask&&fastBleRamAvailable();
  if(!current())throw Error('Auto-AFE: Sitzung geändert.');
  let reply;try{reply=await exchange('AFES '+h(slave|1),8000);}catch(e){if(port.transport!=='ble'&&current()&&e.adapterReply&&/unknown|unsupported|not supported/i.test(e.adapterReply)){perfUsbAfeRejected=session;return null;}throw e;}
  perf.add('afeBatches');
  if(!current())throw Error('Auto-AFE: Sitzung geändert.');
  const m=reply.match(/^# AFES UID=([0-9A-F]{12}) FRAMES=([0-9A-F]{8}(?:,[0-9A-F]{8})*)\r?$/m);
  if(!m||m[1]!==uid)throw Error('Auto-AFE: Messreihe oder UID ungültig.');
  const frames=m[2].split(',');
  if(frames.length!==21)throw Error('Auto-AFE: Messreihe unvollständig.');
  const words=frames.map((f,i)=>{
   const a=parseInt(f.slice(0,2),16),w=parseInt(f.slice(2,6),16),crc=parseInt(f.slice(6),16);
   const expected=P.crc8PLC([a,P.crc4([slave|1,a,0],20),0x02,w>>>8,w&255]);
   if(a!==[4,0x36,0x2A][i%3]||crc!==expected)throw Error('Auto-AFE: Adresse oder CRC8 der Messreihe ungültig.');
   return w;
  });
  const values=[];
  for(let i=0;i<21;i+=3){
   if((words[i]&3)!==2||!(words[i+1]&2))throw Error('Auto-AFE: keine frische Druck-ADC-Konversion.');
   values.push(P.sign16(words[i+2]));
  }
  st.regs[4]=words[18];st.regs[0x36]=words[19];st.regs[0x2A]=words[20];
  logging('BLE Auto-AFE: 7 lokale Messwerte mit CRC8 und UID bestätigt.');
  return values;
 }
 async function readRegisterList(addresses,read=readReg,archive=false,displayOnly=false){
  // Display cache only; never use it in calibration or write verification.
  if(displayOnly&&read===readReg&&addresses.length){
   const ctx=perfContext(),values=addresses.map(a=>perf.cached(ctx,a)),missing=addresses.filter((a,i)=>values[i]===undefined);
   if(missing.length<addresses.length){const epoch=perf.generation();const fresh=missing.length?await readRegisterList(missing,read,archive,false):[];const after=perfContext();if(!after.valid||after.port!==ctx.port||after.session!==ctx.session||after.uid!==ctx.uid||after.token!==ctx.token||perf.generation()!==epoch)throw Error('RAM-Anzeigecache ungültig geworden; bitte aktualisieren.');perf.add('ramHits',addresses.length-missing.length);let j=0;return values.map(v=>v===undefined?fresh[j++]:v);}
  }
  if(read!==readReg||!fastBleRamAvailable(archive)||addresses.length<2){
   const values=[];for(const addr of addresses)values.push(await read(addr));return values;
  }
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,slave=st.plcAddress;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.plcAddress===slave&&st.readerAlive&&!st.closing&&!st.sensorLost&&st.chip;
  const values=[];
  for(let i=0;i<addresses.length;i+=12){
   const chunk=addresses.slice(i,i+12);
   if(!current()||chunk.some(a=>!Number.isInteger(a)||a<0||a>0xFE||a%2))throw Error('RAM-Blocklesung: Sitzung oder Adresse ungültig');
   const cmd='RAMR '+h(slave|1)+' '+chunk.map(a=>h(a)).join('');
   let reply;try{reply=await exchange(cmd,8000);}catch(e){if(port.transport!=='ble'&&current()&&e.adapterReply&&/unknown|unsupported|not supported/i.test(e.adapterReply)){perfUsbRamRejected=session;for(const addr of addresses.slice(i))values.push(await read(addr));return values;}throw e;}
   perf.add('ramBatches');
   if(!current())throw Error('RAM-Blocklesung: Sensorverbindung geändert');
   const m=reply.match(/^# RAMR ([0-9A-F]{8}(?:,[0-9A-F]{8})*)\r?$/m);
   if(!m){const e=Error('RAM-Blocklesung: ungültige Antwort');sessionValidationFailure(cmd,e,reply);throw e;}
   const frames=m[1].split(',');
   if(frames.length!==chunk.length){const e=Error('RAM-Blocklesung: Antwort unvollständig');sessionValidationFailure(cmd,e,reply);throw e;}
   const parsed=frames.map((f,j)=>{
    const a=parseInt(f.slice(0,2),16),word=parseInt(f.slice(2,6),16),crc=parseInt(f.slice(6),16);
    const expected=P.crc8PLC([a,P.crc4([slave|1,a,0],20),0x02,word>>>8,word&255]);
    if(a!==chunk[j]||crc!==expected){const e=Error('RAM-Blocklesung: Adresse oder CRC8 ungültig');sessionValidationFailure(cmd,e,reply);throw e;}
    return {a,word,crc,expected};
   });
   for(const {a,word,crc,expected} of parsed){
    st.lastPlcReply={at:new Date().toISOString(),address:a,command:cmd,rawReply:reply.slice(0,1000),status:'parsed',word,bytes:[word>>>8,word&255,crc],crc8Rx:crc,crc8Expected:expected,crc8IndependentCheck:'valid'};
    st.regs[a]=word;debugRead('ramReads',a,word);values.push(word);
   }
  }
  return values;
 }
 async function readCalibrationUid(read=readReg,allowBleBatch=false){
  const [v,lo,hi]=await readRegisterList([0x38,0x50,0x52],read,allowBleBatch);
  return h(v,2)+h(hi,2)+h(lo,2);
 }
 async function readCalibrationProfile(read=readReg){
  const addresses=CAL.PROFILE_REGS.map(([addr])=>addr),values=await readRegisterList(addresses,read);
  return Object.fromEntries(addresses.map((addr,i)=>[addr,values[i]]));
 }
 function activePreflight(){
  const proof=st.calibrationPreflight;
  return proof&&st.uid?.hex===proof.uid&&st.sessionIndex===proof.session&&st.port===proof.port&&
   !st.closing&&!st.sensorLost&&hasCurrentNvmBackup()&&CAL.sameNvmImage(proof.words,st.nvmBackup)?proof:null;
 }
 function confirmedOperatingProfile(){
  const p=activePreflight();
  return p&&(p.allowOperatingChanges||p.plan.internalConversion)?p.plan:null;
 }
 // Measurement readiness is separate from EEPROM write permission. No CM write commands.
 async function ensureCalibrationMeasurementReady({temperature=false}={}){
  if(demoEnabled)return;
  if(!st.port||!st.chip||!st.uid?.hex||st.closing||st.calTask||st.writing||st.nvmWorking||st.afeWriteActive)throw Error('Messbereitschaft: Sensor muss frei und verbunden sein.');
  if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
  if(!hasCurrentNvmBackup())throw Error('Messbereitschaft: Original-NVM nicht bestätigt.');
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,words=st.nvmBackup;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost&&hasCurrentNvmBackup()&&st.nvmBackup===words;
  const guard=async()=>{if(!current()||await readCalibrationUid()!==uid||!current())throw Error('Messbereitschaft: Sensor oder Original-NVM geändert.');};
  const plc=st.iface==='plc'&&(st.adapterKind==='ssp3'||(st.adapterKind==='bridge'&&st.bridgeGenericRam&&st.bridgeUserNvm));
  const i2c=st.iface==='i2c'&&st.adapterKind==='bridge'&&st.bridgeGenericRam&&i2cNvmSupported();
  const allowChanges=(plc||i2c)&&!st.calpoints.length&&!st.calStaged&&(st.adapterKind==='ssp3'||bridgeColdStartVerified()||verifiedBlankRamStart());
  const resume=st.live&&!st.manualLivePause;stopLive();st.calTask=true;st.writing=true;st.ramWriteScope='measurement-ready';
  let attempted=false;
  const send=async(addr,value)=>{
   await guard();
   const command=st.iface==='plc'?P.plcHostCommand(P.plcWrite(addr,value,st.plcAddress),st.plcHostFormat):i2cWriteCommand(addr,value);
   await exchange(command,3500);
  };
  const waitFlag=async(bit,label)=>{
   const deadline=Date.now()+1800;let flags=0;
   do{flags=await readReg(0x36,500);if(flags&bit)return flags;await sleep(25);}while(Date.now()<deadline);
   throw Error('Keine neue '+label+'-Konversion bestätigt (STATUS 0x'+h(flags,2)+').');
  };
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   await guard();
   let boot,period,afe,tempAfe;
   if(fastBleRamAvailable()){
    const words=await readRegisterList([...LOCKED,0x0E,R_AFE,0x1E]);
    boot=Object.fromEntries(LOCKED.map((a,i)=>[a,words[i]]));
    [period,afe,tempAfe]=words.slice(LOCKED.length);
   }else{boot=await bootSnapshot();[period,afe,tempAfe]=await readRegisterList([0x0E,R_AFE,0x1E]);}
   const ram={4:boot[4],14:period,28:afe,30:tempAfe};
   decodeSafeAFE(ram[28]);
   if(st.boot&&!sameBoot(st.boot,boot))throw Error('Messbereitschaft: Bootregister seit letzter Prüfung verändert.');
   const plan=CAL.measurementActivationPlan(words,ram,{temperature,allowChanges,allowSingleMeasurement:i2c});
   if(plan.changes.length){
    await ramGrant();attempted=true;
    await send(0x22,0x7BBA);
    const deadline=Date.now()+1500;let status;
    do{status=await readReg(0x36,500);if(status&1)break;await sleep(25);}while(Date.now()<deadline);
    if(!(status&1))throw Error('Messbereitschaft: Idle nicht bestätigt.');
    for(const [addr,from,to] of plan.changes){
     if(await readReg(addr)!==from)throw Error('Messprofil vor RAM-Aktivierung verändert.');
     await send(addr,to);
     if(await readReg(addr)!==to)throw Error('Messbereitschaft: RAM-Rücklesen fehlgeschlagen.');
    }
   }
   await readReg(0x2A);
   if(temperature)await readReg(0x28);
   if(plan.changes.length||plan.period===2||((await readReg(0x36))&1)){if(!plc&&!i2c)throw Error('Messstart mit diesem Programmer nicht unterstützt.');await send(0x22,0x8B93);st.measurementStarts=(st.measurementStarts||0)+1;}
   const flags=await waitFlag(2,'ADC_S');
   await readReg(0x2A);
   if(temperature){await waitFlag(4,'ADC_T');await readReg(0x28);}
   if(fastBleRamAvailable()){
    const [en,actualPeriod,...bootWords]=await readRegisterList([4,14,...LOCKED]);
    const actualBoot=Object.fromEntries(LOCKED.map((a,i)=>[a,bootWords[i]]));
    if(en!==plan.en||actualPeriod!==plan.period||!sameBoot({...boot,4:plan.en},actualBoot))throw Error('Messbereitschaft: Mess-/Bootregister nicht bestätigt.');
   }else if(await readReg(4)!==plan.en||await readReg(14)!==plan.period||!sameBoot({...boot,4:plan.en},await bootSnapshot()))throw Error('Messbereitschaft: Mess-/Bootregister nicht bestätigt.');
   await guard();st.boot={...boot,4:plan.en};st.measurementPeriod=plan.period;st.measurementStatus=flags;
   logging('Messbereitschaft bestätigt: ADC_S'+(temperature?' und ADC_T':'')+' frisch; CFG_EN=0x'+h(plan.en,2)+' CFG_PERIOD=0x'+h(plan.period,2)+'. Kein NVM-Schreiben.');
  }catch(e){
   if(attempted){st.calibrationPreflight=null;st.measurementPeriod=null;st.manualLivePause=true;throw Error(e.message+' RAM-Initialisierung nicht bestätigt. Sensor kontrolliert neu starten. NVM unverändert.');}
   throw e;
  }finally{if(attempted)await ramLock();st.ramWriteScope=null;st.writing=false;st.calTask=false;renderStatus();if(resume&&!st.manualLivePause&&current())startLive();}
 }
 async function calibrationPreflight({restoringDraft=false}={}){
  if(demoEnabled)return null;
  if(st.calTask||st.writing||st.nvmWorking||!st.port||!st.chip||!st.uid?.hex||st.closing)throw Error('NVM-Vorabprüfung benötigt einen freien, bestätigten Sensor.');
  if(!nvmTransportSupported())throw Error('Dieser Programmer unterstützt kein NVM-Schreiben.');
  if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
  if(!hasCurrentNvmBackup())throw Error('Original-NVM (64 Wörter, UID, CRC8/CRC16) vor erster Messung nicht bestätigt.');
  const uid=st.uid.hex,session=st.sessionIndex,port=st.port,words=st.nvmBackup.slice();
  if(!$('nvmAutoBackup').checked)throw Error('Original-NVM-Backup vor Abgleich aktivieren.');
  if(nvmSessionBetaSupported()){
   if(nvmPendingWrite(uid))throw Error('Ungeklärter NVM-Schreibzustand; zuerst NVM-Recovery prüfen.');
   const archive=window.ELMOS_ARCHIVE;
   if(!archive?.prepareCalibrationFolder)throw Error('Archivmodul fehlt. Vor erster Messung neu laden.');
   if(archive.active&&(archive.current?.type!=='calibration'||archive.current?.chipUID!==uid))throw Error('Aktives Archiv gehört nicht zu diesem Abgleich. Zuerst abschliessen.');
   if(!activePreflight()){
    await archive.prepareCalibrationFolder();
    if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!hasCurrentNvmBackup()||!CAL.sameNvmImage(words,st.nvmBackup))throw Error('Sensor oder NVM während Archivfreigabe gewechselt.');
    if(!expert.archiveCurrentNvm('Original-NVM vor erster Messung'))throw Error('Original-NVM konnte vor der Messung nicht dauerhaft archiviert werden.');
    const key='elmos-dev-nvm-preflight-v1:'+uid,raw=JSON.stringify({uid,words,at:new Date().toISOString()});
    localStorage.setItem(key,raw);
    if(localStorage.getItem(key)!==raw)throw Error('Original-NVM konnte vor der Messung nicht dauerhaft gesichert werden.');
   }
  }
  if(st.iface==='i2c'){
   const block=i2cNvmStartupBlock(words);if(block)throw Error(block);
  }else{
   const start=CAL.oneWireStartupStatus(words);
   if(!start.ok)throw Error('One-Wire-Startschutz: '+start.errors.join('; '));
   if(start.requiresCookie&&!psscRecoveryProven())await refreshPsscRecoveryProofReadOnly();
  }
  const recovery=!!(st.coldStartAfeRestored||st.psscRamRecovery||(st.regs[0x06]===0x6C04&&words[17]!==0x6C04));
  const blankRamOnly=verifiedBlankRamStart();
  if(blankRamOnly&&!confirmBlankRamTest())throw Error(blankRamOnlyReason());
  const allowOperatingChanges=(st.adapterKind==='ssp3'&&st.iface==='plc')||blankRamOnly||(st.bridgeColdStart?.first===true&&bridgeColdStartVerified())||(st.adapterKind==='bridge'&&st.bridgeGenericRam&&st.bridgeUserNvm&&bridgeColdStartVerified()&&CAL.uncalibratedPressureBlank(st.nvmBackup))||((st.adapterKind==='bridge'&&st.bridgeGenericRam&&st.bridgeUserNvm&&bridgeColdStartVerified())&&!pressureOnlyCalibration()&&(words[16]&12)===0);
  const mode=(words[16]>>9)&7;
  // The final NVM gate also demands a verified cold start when a cookie is
  // required but no eligible recovery/live-calibration path is active.
  if(st.iface==='plc'&&CAL.oneWireStartupStatus(words).requiresCookie&&!recovery&&!psscRecoveryProven()&&!bridgeColdStartVerified())
   throw Error('NVM-Vorabprüfung: bestätigter Sensor-Kaltstart für Magic-Cookie-Startmodus fehlt. Sensor vor der Messung neu verbinden und prüfen.');
  if(st.adapterKind==='bridge'&&((!st.bridgeUserNvm&&!st.bridgeCalibrationNvm)||st.bridgeReadOnly||(!bridgeColdStartVerified()&&!blankRamOnly)))
   throw Error('DIY-Programmer: NVM-fähige Firmware und bestätigten Sensor-Kaltstart vor Abgleich sicherstellen.');
  if(st.coldStartAfeRestored&&(!allowOperatingChanges||mode<1||mode>3))throw Error('AFE-Wiederanlauf: nur kombinierter SSP3-Analogabgleich für NVM freigegeben.');
  if(recovery&&!psscRecoveryProven()&&!bridgeColdStartVerified()&&!(allowOperatingChanges&&mode>=1&&mode<=3&&st.plcAddressVerified&&P.plcAddressFromConfig(words[17],words[19])===st.plcAddress))throw Error('Kein bestätigter Kaltstart und keine unterstützte SSP3-Live-Kalibrierung.');
  if(recovery&&st.adapterKind==='bridge'&&mode>=1&&mode<=3&&!bridgeCombinedRecoveryReady()&&!blankRamOnly)throw Error('DIY-Recovery mit Analogausgang benötigt generische RAM-/NVM-Firmware und Kaltstart.');
  const selected=String($('expertOutputMode').value);
  if(recovery&&selected!=='onewire'&&Number(selected)!==mode)throw Error('Ausgangsart an den vorhandenen NVM-Modus anpassen (Recovery).');
  if(recovery&&selected==='onewire'&&((st.coldStartAfeRestored&&!(st.bridgeColdStart?.first===true&&bridgeColdStartVerified()))||!CAL.oneWireOnlyStatus(words).ok))throw Error('One Wire only benötigt permanenten One-Wire-Startmodus und keinen AFE-Wiederanlauf.');
  const resume=st.live&&!st.manualLivePause;stopLive();st.calTask=true;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(await readCalibrationUid()!==uid)throw Error('Physische Chip-UID weicht vor Messung ab.');
   const ram=await readCalibrationProfile(),reference=calibrationReferenceSnapshot();
   if(nvmSessionBetaSupported()){
    const original=window.ELMOS_NVM_SESSION.verifyOriginal(CAL,uid,words);
    if(!nvmSessionOriginalCurrent()||!window.ELMOS_NVM_SESSION.same(original.words,st.nvmSessionOriginal.original.words))throw Error('Original-NVM-Sitzungsnachweis fehlt.');
    if(await readCalibrationUid()!==uid)throw Error('UID nach Messprofil-Lesung nicht bestätigt.');
    debugAppend('events',{kind:'nvmFirstPreflight',uid,method:recovery?'ram-assisted':'direct-or-cookie',originalCrc8:true,originalCrc16:true});
   }
   if((ram[4]&3)!==2||ram[14]===0)throw Error('Druck-ADC oder Messzyklus deaktiviert. Messbereitschaft vor dem Abgleich sicherstellen.');
   if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!hasCurrentNvmBackup()||!CAL.sameNvmImage(words,st.nvmBackup))throw Error('Sensor oder Original-NVM während Vorabprüfung geändert.');
   const allowBridgeSupplyChange=!recovery||st.adapterKind==='bridge'&&bridgeCombinedRecoveryReady();
   const pressureOnly=pressureOnlyCalibration(),source=selectedTemperatureSource(),temperature=pressureOnly||source==='internal'?null:hardwareTemperature(source);
   if(pressureOnly){CAL.validatePressureOnlyTemperatureProfile(words,ram,{allowInternalRamModeChange:allowOperatingChanges});st.regs[0x1E]=ram[0x1e];}
   else{
    if(source==='internal'&&(ram[0x1e]&3)!==0)throw Error('Interne Temperaturquelle ausgewählt, RAM verwendet '+temperatureSourceLabels[CAL.temperatureSourceFromAfe2(ram[0x1e])]+'. Im AFE-Schritt zurücksetzen oder Messpunkt erneut starten.');
    if(source!=='internal'&&!temperature)throw Error('DEV: Temperatur-AFE vor erster Messung einstellen.');
   }
   const plan=CAL.planCalibrationProfile(words,ram,{orderT:Number($('calTOrder').value),recovery,allowOperatingChanges,allowBridgeSupplyChange,allowSingleMeasurement:st.iface==='i2c'&&st.adapterKind==='bridge',filterCatalog:filterProfiles.map(f=>f[1]),devTemperature:temperature,allowInternalConversion:!pressureOnly&&source==='internal'&&st.temperatureBaseline?.internalConversion===true&&st.temperatureBaseline.uid===uid&&st.temperatureBaseline.session===session&&st.temperatureBaseline.port===port&&CAL.sameNvmImage(st.temperatureBaseline.nvm,words)});
   const previous=activePreflight();
   const same=previous&&CAL.sameMeasurementProfile(previous.ram,ram)&&
    previous.allowOperatingChanges===allowOperatingChanges&&JSON.stringify(previous.plan)===JSON.stringify(plan)&&
    retainedCalibrationReferencesMatch(previous.reference,reference,st.calpoints);
   if(st.calpoints.length&&!same&&!restoringDraft)throw Error('Messprofil oder Abgleichplan seit erster Aufnahme verändert. Messpunkte sichern und bewusst neu aufnehmen.');
   const saved=storedCalibrationCheckpoint(uid);
   if(saved?.points?.length&&!st.calpoints.length&&!restoringDraft)throw Error('Gesicherte Messpunkte vorhanden. «Messpunkte wiederherstellen» wählen oder Entwurf ausdrücklich verwerfen.');
   // A verified factory pressure-blank SSC is the normal production case.
   // The standard ADC/period/AFE initialization is already validated and will
   // still be shown in the final NVM diff. Keep warnings for nonstandard edits.
   const routineFirstCalibration=recovery&&allowOperatingChanges&&CAL.uncalibratedPressureBlank(words)&&
    (ram[4]&3)===2&&ram[0x0e]===1&&!plan.replaceTemperature&&!plan.temperatureRamChange&&!plan.temperatureEnable&&
    plan.changed.every(x=>
     (x.index===21&&x.from===0&&x.to===1)||
     (st.bridgeColdStart?.first===true&&bridgeColdStartVerified()&&[24,25,26].includes(x.index)&&filterProfiles.some(f=>f[1].every((v,k)=>v===plan.values[k+1])))||
     (x.index===16&&(x.from&3)===0&&x.to===((x.from&~3)|2))||
     (x.index===28&&plan.afeMandatoryRepair&&x.from===0&&x.to===ram[0x1c]));
   if(!same&&!routineFirstCalibration&&(plan.changed.length||plan.replaceTemperature||plan.temperatureRamChange)){
    const details=plan.changed.map(x=>x.index===CAL.SVDD_INDEX?
     'Brückenspannung SVDD: '+(BRIDGE_VOLTAGES[bridgeSupplyCode(x.from)]??'reserviert')+' → '+BRIDGE_VOLTAGES[bridgeSupplyCode(x.to)]+' V':
     'NVM '+x.index+': 0x'+h(x.from,2)+' → 0x'+h(x.to,2)).join('\n')+(plan.temperatureRamChange?'\nRAM-Temperaturmodus wird vor DSP-Verifikation an das bestätigte Ziel angepasst.':'');
    if(!window.confirm('NVM-Vorabprüfung – folgende Änderungen erst nach bestandenem DSP-Test speichern:\n'+details+
     (plan.replaceTemperature?'\nACHTUNG: Der bisher temperaturkompensierte Druckabgleich wird durch einen Abgleich ohne TK ersetzt. Soll die TK erhalten bleiben, abbrechen und Temperaturabgleich wählen.':'')+'\nFortfahren?'))throw Error('Änderungen nicht bestätigt.');
   }
   st.calibrationPreflight={uid,session,port,words,ram,reference,plan,allowOperatingChanges,blankRamOnly};
   show('calPreflightStatus',blankRamOnly?'Erstabgleich im RAM bereit. NVM bleibt gesperrt: regulärer Firmware-Kaltstart nicht bestätigt.':routineFirstCalibration?
    'Erstabgleich bereit: Original-EEPROM und Messprofil geprüft. Änderungen werden erst nach DSP-Verifikation und endgültiger Schreibbestätigung gespeichert.':
    'Vorabprüfung bestanden: UID/CRC, Messprofil und Betriebsart geprüft. DSP-Verifikation und endgültige Schreibprüfung bleiben Pflicht.','success');
   return st.calibrationPreflight;
  }finally{st.calTask=false;if(resume&&st.chip&&!st.closing)startLive();renderStatus()}
 }
 async function restoreCalibrationCheckpoint(){
  try{
   if(st.calpoints.length)throw Error('Aktive Messpunkte zuerst ausdrücklich verwerfen.');
   const uid=st.uid?.hex,draft=storedCalibrationCheckpoint(uid);
   if(!draft)throw Error('Kein Entwurf für den verbundenen Chip.');
   if(draft.reference?.calFitMode==='fixed-tke'){
    if(!draft.uiSettings?.productTke||$('calFitMode').value!=='fixed-tke')throw Error('Gesicherten TK E und Temperaturmodell zuerst auswählen.');
    setProductTke(draft.uiSettings.productTke.tkePercentPerK,draft.uiSettings.productTke.tkeUnit);
   }
   if(nvmSessionBetaSupported()){
    if(nvmPendingWrite(uid))throw Error('NVM-Schreibzustand zuerst lesend klären. Entwurf bleibt erhalten.');
    if(!CAL.checkpointMatches(draft,{uid,words:draft.words,ram:draft.ram,gains:draft.gains,reference:calibrationReferenceSnapshot()})||!draft.points.every(p=>capturedReferenceMatches(p)&&p.temperatureSource===pointTemperatureSource()))throw Error('Gesicherter Messplan oder Temperaturquelle stimmen nicht mit den aktuellen Einstellungen überein. Entwurf bleibt erhalten.');
    const port=st.port,session=st.sessionIndex;
    if(!await nvmScan({expertRead:true,preview:true,skipDisplayProfile:true})||!hasCurrentNvmBackup()||!CAL.sameNvmImage(draft.words,st.nvmBackup)||st.port!==port||st.sessionIndex!==session||await readCalibrationUid()!==uid)throw Error('Original-NVM oder Sensor-UID weicht vom Entwurf ab. Keine Wiederherstellung.');
    const resume=st.live&&!st.manualLivePause;stopLive();let actual;
    try{if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});actual=await readCalibrationProfile();}
    finally{if(resume&&st.port===port&&st.sessionIndex===session&&st.chip&&!st.closing)startLive();}
    if(!CAL.sameMeasurementProfile(draft.ram,actual)){
     if(!window.confirm('Gesicherte AFE-, Brücken- und Filtereinstellungen desselben Sensors gezielt im RAM wiederherstellen? NVM und Messpunkte werden nicht verändert. Nicht unterstützte Abweichungen bleiben gesperrt.'))return;
     await restoreRecoveryFrontEnd(draft,port,session,uid,text=>show('calPreflightStatus',text,'warn'));
    }
   }
   const proof=await calibrationPreflight({restoringDraft:true});
   if(!proof||!CAL.checkpointMatches(draft,{uid,words:proof.words,ram:proof.ram,gains:st.staged,reference:proof.reference})||!draft.points.every(p=>capturedReferenceMatches(p)&&p.temperatureSource===pointTemperatureSource()&&JSON.stringify(p.gains)===JSON.stringify(st.staged)))throw Error('Wiederherstellung gesperrt: NVM, RAM-Messprofil, AFE oder Referenzplan stimmen nicht überein. Entwurf bleibt erhalten.');
   if(!window.confirm('Messpunkte desselben Chips wiederherstellen? Druck-/Temperaturreferenzen und AFE müssen unverändert sein. DSP und NVM-Freigabe werden neu geprüft.'))return;
   await window.ELMOS_ARCHIVE?.ensureCalibration();
   st.points={lo:null,hi:null};
   for(const p of draft.points)if(p.kind==='lo'||p.kind==='hi')st.points[p.kind]={v:p.adc_s,pressure:p.pressure,unit:p.unit,name:p.name,gains:{...p.gains},at:p.at};
   st.calpoints=structuredClone(draft.points);invalidateCalculation('Messpunkte wiederhergestellt; DSP und NVM-Freigabe neu prüfen.');
   await window.ELMOS_ARCHIVE?.event('calibration_points_restored',{points:st.calpoints,uid});
   refreshPoints();show('calPreflightStatus','Messpunkte wiederhergestellt. Keine Schreibfreigabe übernommen.','success');
  }catch(e){show('calPreflightStatus',e.message,'error')}
 }
 function discardCalibrationCheckpoint(){
  const uid=st.uid?.hex;
  if(!uid||!window.confirm('Gesicherten Messpunktentwurf für diesen Sensor ausdrücklich verwerfen?'))return;
  try{discardLocalRecovery(uid);}catch(error){show('calPreflightStatus',error.message,'error');return;}
  st.calibrationPreflight=null;erasePoints();
  show('calPreflightStatus','Entwurf verworfen; Vorabprüfung wird wiederholt.','warn');
 }
 function assertPreflightForFit(){
  const proof=activePreflight();
  if(!proof||JSON.stringify(proof.reference)!==JSON.stringify(calibrationReferenceSnapshot()))throw Error('Vorabprüfung/Referenzplan fehlt oder wurde geändert. Gesicherte Messpunkte bleiben erhalten.');
  return proof;
 }

 async function measureCalibrationSamples(label){
  await ensureInternalTemperatureProfile();
  await ensureCalibrationMeasurementReady({temperature:!pressureOnlyCalibration()&&selectedTemperatureSource()==='internal'});
  await calibrationPreflight();
  const bridgeTemperatureCheck=!demoEnabled&&!pressureOnlyCalibration()&&selectedTemperatureSource()==='bridge';
  const required=Math.max(bridgeTemperatureCheck?3:1,chosenCalibrationSamples());
  if(st.calTask||st.writing||st.nvmWorking)throw Error('Ein Mess- oder Wartungsvorgang läuft');
  const resumeLive=st.live;
  st.calTask=true;stopLive();
  const operation=beginOperation(label+' wird aufgenommen',true);
  const progress=$('calSampleProgress');
  progress.hidden=false;progress.textContent=label+': Messung wird vorbereitet …';
  renderFlowState();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const sourceInfo=await checkCalibrationTemperatureSource();
   const proof=demoEnabled?null:activePreflight();
   if(!demoEnabled&&(!proof||await readCalibrationUid()!==proof.uid))throw Error('Sensor vor Messpunkt geändert.');
   const values=[];
   for(let i=0;i<required;i++){
    if(homeNavigationAbortRequested)throw Error('Messpunktaufnahme für die Rückkehr zur Hauptseite abgebrochen.');
    const value={at:new Date().toISOString(),s:null,t:null,tc:null};
    try{
     if(st.iface==='i2c'&&st.adapterKind==='bridge')await triggerSingleMeasurement({capture:true});
     if(!demoEnabled&&pressureOnlyCalibration()&&fastBleRamAvailable()&&st.measurementPeriod===1){
      // STATUS and ADC values from a single batch. Never accept an ADC value
      // when the preceding STATUS read did not confirm a fresh conversion.
      let fresh=false;
      for(let k=0;k<24;k++){
       if(homeNavigationAbortRequested)throw Error('Messpunktaufnahme abgebrochen.');
       const [status,adc,t,tc]=await readRegisterList([0x36,0x2A,0x28,0x26]);
       if(status&2){value.s=P.sign16(adc);value.t=P.sign16(t);value.tc=P.sign16(tc);fresh=true;break;}
       await sleep(50);
      }
      if(!fresh)throw Error('Keine neue ADC_S-Konversion bei Messpunktaufnahme.');
     }else{
     if(!demoEnabled){let fresh=false;for(let k=0;k<24;k++){if((await readReg(0x36))&2){fresh=true;break;}await sleep(50);}if(!fresh)throw Error('Keine neue ADC_S-Konversion bei Messpunktaufnahme.');}
     value.s=P.sign16(await readReg(0x2A));
     if(!pressureOnlyCalibration()&&ptcDev&&!demoEnabled&&sourceInfo.temperatureSource!=='internal'){
      const fresh=await readFreshDevTemperature(0x28,0x0004);value.t=fresh.value;value.tc=P.sign16(await readReg(0x26));
     }else{if(!demoEnabled&&!pressureOnlyCalibration()){const fresh=await readFreshDevTemperature(0x28,0x0004);value.t=fresh.value;}else value.t=P.sign16(await readReg(0x28));value.tc=P.sign16(await readReg(0x26));}
     }
    }catch(e){values.push(value);e.rawSamples=values.slice();throw e}
    values.push(value);
    if(!pressureOnlyCalibration()&&ptcDev&&!demoEnabled&&sourceInfo.temperatureSource!=='internal'&&[value.s,value.t,...(sourceInfo.temperatureSource==='bridge'?[value.tc]:[])].some(v=>v===-32768||v===32767))throw Error('ADC-Sättigung bei DEV-Messpunkt. AFE bzw. Temperaturbereich prüfen.');
    if(!pressureOnlyCalibration()&&ptcDev&&!demoEnabled&&sourceInfo.temperatureSource==='bridge'){
     const d=hardwareTemperature('bridge'),actual=ELMOS_TEMPERATURE_AFE.estimate({adc:value.t,svdd:ELMOS_TEMPERATURE_AFE.SUPPLIES[d.afe0&3],afe0:d.afe0,afe2:d.afe2});
     if(!actual.valid)throw Error('ADC_T: gemessener Brückenstrom ausserhalb des spezifizierten RPGA-/MUX-Bereichs. Temperatur-AFE anpassen.');
    }
    if(homeNavigationAbortRequested)throw Error('Messpunktaufnahme für die Rückkehr zur Hauptseite abgebrochen.');
    operation.update(label+' wird aufgenommen',i+1,required);
    progress.textContent=label+': '+(i+1)+' / '+required+' Samples aufgenommen';
    if(i<required-1)await sleep(60)
   }
   if(proof&&(activePreflight()!==proof||await readCalibrationUid()!==proof.uid||!CAL.sameMeasurementProfile(proof.ram,await readCalibrationProfile())||JSON.stringify(proof.reference)!==JSON.stringify(calibrationReferenceSnapshot())))throw Error('Chip, Messprofil oder Referenzplan während Messpunktaufnahme geändert. Punkt nicht übernommen.');
   const ordered=k=>values.map(x=>x[k]).sort((a,b)=>a-b);
   const median=x=>required%2?x[Math.floor(required/2)]:(x[required/2-1]+x[required/2])/2;
   const pressure=ordered('s'),temperature=ordered('t'),compensated=ordered('tc');
   const spread=pressure[required-1]-pressure[0];
   if(required>1&&spread>350){
    const e=Error('ADC_S streut zu stark ('+spread+' Digits). Druck stabilisieren und erneut messen');
    e.rawSamples=values.slice();e.spread=spread;throw e;
   }
   let bridgeStability=null;
   if(bridgeTemperatureCheck){
    if(!proof||!hasCurrentNvmBackup()||!CAL.sameNvmImage(proof.words,st.nvmBackup)||await readReg(0x66)!==proof.words[11]||await readReg(0x68)!==proof.words[12])throw Error('Werkstrimm der Brückentemperatur nicht bestätigt.');
    bridgeStability=ELMOS_TEMPERATURE_AFE.bridgeSampleStability(values,proof.words[11],proof.words[12]);
    if(!bridgeStability.ok){const e=Error('Brückentemperatur nicht stabil: ADC_T '+bridgeStability.rawSpread+' / ADC_TC '+bridgeStability.chipSpread+' / kompensiert '+bridgeStability.correctedSpread.toFixed(1)+' Digits. Temperatur stabilisieren und diesen Punkt wiederholen.');e.rawSamples=values.slice();e.bridgeStability=bridgeStability;throw e;}
   }
   return {adc_s:median(pressure),adc_t:median(temperature),adc_tc:median(compensated),temperatureSource:sourceInfo.temperatureSource,temperatureAfe2:sourceInfo.afe2,spread,sampleCount:required,rawSamples:values,bridgeStability}
  }finally{
   operation.finish();progress.hidden=true;st.calTask=false;
   if(resumeLive&&st.chip)startLive();
   else renderStatus()
  }
 }
 function calibrationDisplayReferences(count){
  if(!Number.isInteger(count)||count<2||count>10)return [];
  const specs=[
   {key:'lo',row:$('capLo').closest('.cal-point-row'),pressure:Number($('pmin').value),temperature:Number($('calLoTemp').value),originalIndex:0},
   ...Array.from({length:Math.max(0,count-2)},(_,index)=>{
    const k=index+1;
    return {key:'extra'+k,row:$('calExtra'+k+'Row'),pressure:Number($('calExtra'+k+'Pressure').value),temperature:Number($('calExtra'+k+'Temp').value),originalIndex:k};
   }),
   {key:'hi',row:$('capHi').closest('.cal-point-row'),pressure:Number($('pmax').value),temperature:Number($('calHiTemp').value),originalIndex:count-1}
  ];
  return ELMOS_GUIDED_PLAN.sortReferences(specs);
 }
 function renderCalibrationPlan(){
  const count=calibrationPointCount();
  if(!Number.isFinite(count))return show('calPointPlanMsg','Anzahl muss zwischen 2 und 10 liegen.','error');
  const ordered=calibrationDisplayReferences(count);
  // Classic view: only change visual order and captions. The original
  // lo/hi/extra slot keys, captured values and calibration math stay intact.
  const classicMode=$('calPointRows').contains($('capLo'));
  if(classicMode){
   for(const [index,x] of ordered.entries()){
    x.row.style.order=String(index);
    const number=index+1;
    const isHotZero=x.key.startsWith('extra')&&Math.abs(x.pressure-Number($('pmin').value))<1e-6&&
     Math.abs(x.temperature-Number($('calLoTemp').value))>0.5;
    const role=x.key==='lo'?'Unterer Endpunkt':x.key==='hi'?'Oberer Endpunkt':isHotZero?'TK0-Temperaturpunkt':'Zwischenpunkt';
    x.row.querySelector('.between h3').textContent='Messpunkt '+number+' · '+role;
    const action=x.row.querySelector('.cal-card-action button');
    if(action)action.textContent='Messpunkt '+number+' aufnehmen';
    const name=x.row.querySelector('input[maxlength="45"]');
    if(name&&!name.dataset.userEdited)name.value='Messpunkt '+number;
   }
  }
  $('capLo').hidden=st.calpoints.some(x=>x.kind==='lo');
  $('capHi').hidden=st.calpoints.some(x=>x.kind==='hi');
  renderCapturedPoint('lowVal','calLoResult',st.calpoints.find(x=>x.kind==='lo'));
  renderCapturedPoint('highVal','calHiResult',st.calpoints.find(x=>x.kind==='hi'));
  for(let k=1;k<=8;k++){
   $('calExtra'+k+'Row').hidden=k>count-2;
   // Hidden slots stay available for other calibration plans. The visible
   // captions were already numbered using temperature-first display order.
   if(!classicMode&&k>count-2)$('calExtra'+k+'Row').style.order='';
   if(classicMode&&k>count-2){
    $('calExtra'+k+'Row').style.order=String(count+k);
    $('calExtra'+k+'Heading').textContent='Messpunkt '+(k+1)+' · Zwischenpunkt';
    $('calExtra'+k+'Capture').textContent='Messpunkt '+(k+1)+' aufnehmen';
    if(!$('calExtra'+k+'Name').dataset.userEdited)$('calExtra'+k+'Name').value='Messpunkt '+(k+1);
   }
   const record=st.calpoints.find(x=>x.kind==='extra'&&x.slot===k);
   $('calExtra'+k+'Capture').hidden=!!record;
   renderCapturedPoint('calExtra'+k+'State','calExtra'+k+'Value',record);
  }
  const done=st.calpoints.length,complete=calEndpointsReady();
  $('calPointPlanMsg').textContent=complete?'Alle '+count+' Kalibrierpunkte aufgenommen. Weiter zur Berechnung.':count+' Kalibrierpunkte gewählt · '+done+' von '+count+' aufgenommen.';
  $('calPointPlanMsg').className='callout'+(complete?' success':'')
 }
 function fillIntermediateReferences(){
  const count=calibrationPointCount(),lo=Number($('pmin').value),hi=Number($('pmax').value);
  if(!Number.isFinite(count)||!(hi>lo))return;
  for(let k=1;k<=8;k++){
   const field=$('calExtra'+k+'Pressure');
   if(!field.dataset.userEdited)field.value=String(Number((lo+(hi-lo)*k/(count-1)).toFixed(5)))
  }
  renderCalibrationPlan()
 }
 function verificationRequiredCount(){
  const n=Number($('calVerifyCount').value);
  return Number.isInteger(n)&&n>=1&&n<=10?n:Infinity;
 }
 function currentProductTke(){
  try{return CAL.tkeToPercent($('calTkeValue').value,$('calTkeUnit').value)}catch(_){return NaN;}
 }
 function productTkeSettings(){
  return $('calFitMode').value==='fixed-tke'?{tkePercentPerK:CAL.tkeToPercent($('calTkeValue').value,$('calTkeUnit').value),tkeUnit:$('calTkeUnit').value}:{};
 }
 function setProductTke(value,unit='%/K'){
  const converted=CAL.tkeFromPercent(value,unit);
  $('calTkeUnit').value=unit;$('calTkeUnit').dataset.previous=unit;
  $('calTkeValue').value=String(converted);$('calTkeValue').dataset.accepted=String(converted);
 }
 function coefficientSettingsCurrent(){
  return !!st.calfit&&Number($('calDspLimit').value)===st.calfit.outputLimit&&
   Number($('calSOrder').value)===st.calfit.orderS&&Number($('calTOrder').value)===st.calfit.orderT&&
    $('calFitMode').value===(st.calfit.fitMode||'full')&&
    (st.calfit.fitMode!=='fixed-tke'||currentProductTke()===st.calfit.tkePercentPerK)
 }
 function verificationComplete(){
  const count=verificationRequiredCount();
  const devSource=ptcDev&&['bridge','external'].includes(st.calfit?.temperatureSource);
  const tempTolerance=Number($('devTemperatureTolerance')?.value??2);
  return !!st.calVerified&&coefficientSettingsCurrent()&&!!st.calStaged&&calEndpointsReady()&&CAL.verificationPointsSufficient(st.calValidation,count)&&(!devSource||(devPtcFit()&&Number.isFinite(tempTolerance)&&tempTolerance>0&&st.calValidation.every(v=>Number.isFinite(v.temperatureErrorC)&&Math.abs(v.temperatureErrorC)<=tempTolerance)))
 }
 function verificationRows(){return Array.from($('calVerifyRows').children)}
 // Presentation-only records, never used by verificationComplete or NVM gates.
 const verificationAttempts=new WeakMap();
 function verificationAttemptMap(){
  if(!st.calfit)return null;
  if(!verificationAttempts.has(st.calfit))verificationAttempts.set(st.calfit,new Map());
  return verificationAttempts.get(st.calfit);
 }
 function guidedVerificationResults(){
  const required=verificationRequiredCount(),tolerance=Number($('calVerifyTolerance').value);
  const rows=verificationRows();
  if(!Number.isFinite(required)||!Number.isFinite(tolerance)||tolerance<=0)return {unit:pressureUnit(),tolerance:null,points:[]};
  const attempts=st.chip&&st.calStaged&&coefficientSettingsCurrent()?verificationAttempts.get(st.calfit):null;
  return {unit:pressureUnit(),tolerance,points:rows.slice(0,required).map((row,slot)=>{
   const [pressure,temperature]=row.querySelectorAll('input'),p=pressure.valueAsNumber,t=temperature.valueAsNumber;
   const result=attempts?.get(slot);
   const valid=result&&result.session===st.sessionIndex&&result.uid===st.uid?.hex&&result.pressure===p&&result.temperature===t&&result.tolerance===tolerance?result:null;
   const accepted=st.calValidation.find(x=>x.slot===slot&&x.pressure===p&&x.temperature===t);
   const status=valid?(valid.status==='passed'&&!accepted?'repeat':valid.status):'pending';
   return {slot,pressure:Number.isFinite(p)?p:null,temperature:Number.isFinite(t)?t:null,status,error:valid?.error??null,actual:valid?.actual??null,expected:valid?.expected??null,reason:valid?.reason??''};
  })};
 }
 function renderVerificationRows(required){
  verificationRows().forEach((row,slot)=>{
   row.hidden=slot>=required||!Number.isFinite(required);
   const result=st.calValidation.find(point=>point.slot===slot);
   row.querySelector('.verify-point-status').textContent=result?
    'Bestätigt · Δ '+result.errorBar.toFixed(4)+' '+pressureUnit():'Offen';
   const busy=!!st.calTask||!!st.writing||!!st.nvmWorking;
   row.querySelectorAll('button,input').forEach(control=>{control.disabled=busy});
  });
 }
 function updateVerificationProgress(){
  const required=verificationRequiredCount(),done=st.calValidation.length;
  renderVerificationRows(required);
  if(!Number.isFinite(required)){
   $('calVerifyProgress').textContent='Bitte eine ganze Zahl zwischen 1 und 10 eingeben.';
   $('calVerifyCoverage').textContent='Ungültige Anzahl: Die NVM-Freigabe bleibt gesperrt.';
   return
  }
  $('calVerifyProgress').textContent=done+' von '+required+' Prüfpunkten erfolgreich.';
  $('calVerifyCoverage').textContent=st.calfit?.fitMode==='fixed-tke'?'TK E ist eine Produktvorgabe und wird nicht separat nachgeprüft. '+required+' normale DSP-Druckprüfpunkte; zusätzliche Temperaturprüfungen sind freiwillig.':required===1?
   'Ein Prüfpunkt genügt für diesen DSP-Nachprüfschritt und gibt ihn bei bestandener Toleranz frei – auch bei TK0/TKE. Damit sind die übrige Druckkennlinie und die Temperaturkompensation nicht vollständig geprüft. Weitere Prüfpunkte sind optional.':
   required+' Prüfpunkte gewählt: Alle müssen innerhalb der Toleranz liegen. Prüfpunkte am selben Druck brauchen mindestens 10 °C Temperaturabstand; bei gleicher Temperatur sind mehr als 10 % Druckspanne Abstand nötig. Zusätzliche Temperaturprüfungen sind optional.'
 }
 function workflowGate(n){
  if(n===8||n===9)return ''; // Logging and Alarm tab accessible independently of calibration.
  if(n===7||n===10)return ''; // EEPROM Viewer und Sensorbrücken-Rechner jederzeit (auch offline) aufrufbar.
  if(n===5)return ''; // Eigener Ausgangsschritt ist auch bei bestehenden Sensoren erreichbar.
  if(n===6&&(expert.restoreReady()||expert.outputReady()||ELMOS_ALARM_EDITOR.ready()))return '';
  if(n>=3&&!calEndpointsReady())return 'Zuerst alle '+calibrationPointCount()+' gewählten Kalibrierpunkte bei gleicher AFE-Einstellung aufnehmen.';
  if(n>=4&&(!coefficientSettingsCurrent()||!st.calStaged))return 'Zuerst die Koeffizienten für den eingestellten DSP-Endwert berechnen und ins RAM übertragen.';
  if(n>=6&&!verificationComplete()&&!expert.restoreReady()&&!expert.outputReady())return 'NVM bleibt gesperrt: Zuerst '+(Number.isFinite(verificationRequiredCount())?verificationRequiredCount()+' Prüfpunkte':'eine gültige Anzahl Prüfpunkte')+' über DSP_S im RAM erfolgreich verifizieren.';
  return ''
 }
 // DIY firmware and operations outside the SSP3 calibration scope require a cold-start proof.
 function bridgeColdStartVerified(){
  const proof=st.bridgeColdStart;
  return st.adapterKind==='bridge'&&st.bridgeCalibrationNvm&&!!st.port&&!!st.uid?.hex&&
   proof?.port===st.port&&proof.session===st.sessionIndex&&proof.uid===st.uid.hex&&
   (st.iface==='i2c'?proof.iface==='i2c':st.iface==='plc'&&proof.iface!=='i2c');
 }
 // A verified cold start is the same hardware proof whether performed by
 // PSSC-RAM-Start or by the bounded AN0204 SSP3 power/cookie startup.
 // A successful read/Magic Cookie alone must never permit an NVM write.
 // The ESP32-C3 may execute a combined DSP/AODO recovery only with the
 // generic user-NVM transport, an actual switched sensor VDD cold-start and
 // a UID/session-bound bridge proof. Firmware NVM ARM HOST independently
 // checks its own coldStartVerified latch immediately before programming.
 function blankRamOnlyReason(){
  return st.adapterKind==='bridge'&&!demoEnabled&&(verifiedBlankRamStart()||st.calibrationPreflight?.blankRamOnly===true)?
   'Nur RAM-Funktionstest: Firmware-Kaltstartnachweis für Erstabgleich fehlt. Dauerhaftes NVM-Speichern ist nicht möglich. Messpunkte können gesichert werden.':'';
 }
 function confirmBlankRamTest(){
  const uid=st.uid?.hex,proof=st.blankRamTestConsent;
  if(proof?.port===st.port&&proof.session===st.sessionIndex&&proof.uid===uid)return true;
  if(!window.confirm(blankRamOnlyReason()+'\n\nTrotzdem ausdrücklich als RAM-Funktionstest fortfahren? Kein NVM-Schreiben.'))return false;
  st.blankRamTestConsent={port:st.port,session:st.sessionIndex,uid};return true;
 }
 function verifiedBlankRamStart(){
  return !bridgeColdStartVerified()&&st.coldStartAfeRestored===true&&st.bridgeGenericRam===true&&
   bridgeV2BlankStartVerified()&&hasCurrentNvmBackup()&&CAL.uncalibratedPressureBlank(st.nvmBackup);
 }
 function bridgeCombinedRecoveryReady(){
  return st.adapterKind==='bridge'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&
   st.iface==='plc'&&st.bridgeGenericRam===true&&
   st.bridgeUserNvm===true&&st.bridgeOutputNvm===true&&
   bridgeColdStartVerified();
 }
 function psscRecoveryProven(){
  const uid=st.uid?.hex;
  if(st.adapterKind!=='ssp3'||st.iface!=='plc'||!st.port||!st.chip||
     !uid||!st.plcAddressVerified||st.plcAddress!==0x6C)return false;
  const sameSession=proof=>proof?.port===st.port&&
   proof.session===st.sessionIndex&&proof.powerRestored===true&&
   proof.readVerified===true&&proof.verifiedUid===uid;
  if(st.startupTrials.some(trial=>trial.stage==='PSSC-RAM-Start'&&sameSession(trial)))
   return true;
  const proof=st.powerCycleResult;
  // Require the actual acknowledged OFF -> ON/PLC T sequence, correct
  // 1-Wire address and RAM PLC enable, not just a readable chip/ADC.
  return !!(sameSession(proof)&&proof.stage==='verified'&&
   proof.plcAddress==='0x6C'&&proof.plcEnabledInRam===true&&
   proof.steps?.some(step=>step.ok===true&&step.command==='PWR_OFF 03E8')&&
   proof.steps?.some(step=>step.ok===true&&
    step.command==='PWR_ON 0C80 00C8 0 -> PLC T'));
 }
 // Read-only completion of an EXISTING, authenticated AN0204 power-cycle
 // proof. If the first PLC-enable read timed out, later successful chip RAM
 // reads can confirm that specific missing bit. Never manufacture an OFF/ON
 // proof from a merely connected chip or from a manual Magic Cookie.
 async function refreshPsscRecoveryProofReadOnly(){
  if(psscRecoveryProven())return true;
  const proof=st.powerCycleResult,port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  if(st.adapterKind!=='ssp3'||st.iface!=='plc'||!st.chip||!port||!uid||
     !st.plcAddressVerified||st.plcAddress!==0x6C||
     proof?.port!==port||proof.session!==session||proof.stage!=='verified'||
     !proof.powerRestored||!proof.readVerified||proof.verifiedUid!==uid||
     proof.plcAddress!=='0x6C'||!Array.isArray(proof.steps)||
     !proof.steps.some(step=>step.ok===true&&step.command==='PWR_OFF 03E8')||
     !proof.steps.some(step=>step.ok===true&&step.command==='PWR_ON 0C80 00C8 0 -> PLC T'))
   return false;
  const resumeLive=st.live&&!st.manualLivePause;
  stopLive();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const cfg=await readReg(0x06,1800),pads=await readReg(0x0A,1800);
   if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||
      st.powerCycleResult!==proof)throw Error('USB-Sitzung oder Chip-ID verändert');
   const address=P.plcAddressFromConfig(cfg,pads);
   if((cfg&0x0004)===0||address!==0x6C)
    throw Error('CFG_SPI_I2C.plc_en nicht aktiv oder PLC-Adresse nicht 0x6C');
   proof.plcConfigRam=cfg;
   proof.plcEnabledInRam=true;
   proof.plcEnabledReadback='NVM-Vorprüfung / nur lesen';
   logging('Kaltstartbeleg ergänzt: SSP3 OFF/ON/UID bereits bestätigt, CFG_SPI_I2C RAM=0x'+
    h(cfg,2)+' und PLC-Adresse 0x6C nun unabhängig nachgelesen. Kein Power-Cycle und kein Schreibvorgang.');
  }catch(error){
   proof.plcReadbackError=String(error.message||error);
   logging('Kaltstart-Nachprüfung nur lesend: '+proof.plcReadbackError);
  }finally{
   if(resumeLive&&st.port===port&&!st.closing&&!st.calTask&&!st.writing&&!st.nvmWorking)
    startLive();
  }
  return psscRecoveryProven();
 }
 // Describe missing physical proof when the planned operation requires it.
 function psscRecoveryEvidence(){
  if(psscRecoveryProven())return 'SSP3-Kaltstart derselben Chip-UID bestätigt.';
  const failed=[];
  if(st.adapterKind!=='ssp3')failed.push('Kein originaler SSP3 als Adapter bestätigt');
  if(st.iface!=='plc')failed.push('1-Wire nicht aktiv');
  if(!st.port||!st.chip||!st.uid?.hex)failed.push('Aktuelle Chipverbindung oder UID fehlt');
  if(!st.plcAddressVerified||st.plcAddress!==0x6C)
   failed.push('PLC-Adresse 0x6C nicht durch Sensorregister bestätigt');
  const uid=st.uid?.hex,port=st.port,session=st.sessionIndex;
  const pssc=st.startupTrials.find(t=>t.stage==='PSSC-RAM-Start'&&
   t.port===port&&t.session===session&&t.powerRestored===true&&
   t.readVerified===true&&t.verifiedUid===uid);
  if(!pssc){
   const proof=st.powerCycleResult;
   if(!proof)failed.push('Kein protokollierter SSP3-Power-Cycle in dieser Browser-Sitzung');
   else{
    if(proof.port!==port||proof.session!==session)
     failed.push('Power-Cycle gehört nicht zur aktiven USB-Sitzung');
    if(!proof.powerRestored||!proof.readVerified||proof.stage!=='verified')
     failed.push('Power-Cycle und anschliessender Chip-Readback nicht vollständig bestätigt');
    if(proof.verifiedUid!==uid)failed.push('Kaltstart-UID passt nicht zur aktuellen Chip-ID');
    if(proof.plcAddress!=='0x6C')failed.push('Kaltstart-Adresserkennung nicht auf 0x6C bestätigt');
    if(!proof.steps?.some(s=>s.ok===true&&s.command==='PWR_OFF 03E8')||
       !proof.steps?.some(s=>s.ok===true&&s.command==='PWR_ON 0C80 00C8 0 -> PLC T'))
     failed.push('Quittierte SSP3-Aus- und Einschaltbefehle fehlen');
    if(proof.plcEnabledInRam!==true)
     failed.push('PLC-RAM-Freigabe nach Kaltstart nicht nachgewiesen');
   }
   if(!st.startupTrials.some(t=>t.stage==='PSSC-RAM-Start'))
    failed.push('Kein verifizierter PSSC-RAM-Start protokolliert');
  }
  return failed.length?failed.join('; ')+'.':'Sicherheitsnachweis nicht vollständig.';
 }
 // Build the permanent interface from original NVM, never from the
 // known PSSC RAM-only broadcast (0x6C06 original -> 0x6C04 in RAM).
 function nvmSessionTimedRamMatches(words,ram){
  if(CAL.timedPlcRamMatches(words,ram))return true;
  return nvmSessionBetaSupported()&&nvmSessionOriginalCurrent()&&window.ELMOS_NVM_SESSION.communicationMatches(CAL,words,ram,6,{startupAccess:bridgeColdStartVerified(),psscRecovery:st.psscRamRecovery===true});
 }
 function timedOneWireReady(words){
  if(st.iface!=='plc'||!hasCurrentNvmBackup()||words!==st.nvmBackup||
     !CAL.oneWireStartupStatus(words).ok||!CAL.aodoPinBlocked(words)||
     !st.plcAddressVerified||P.plcAddressFromConfig(words[17],words[19])!==st.plcAddress)
   return false;
  const ram=st.regs[0x06];
  if(st.adapterKind==='bridge')
   // A normal PLC START can leave the documented temporary RAM-only
   // configuration. The verified original NVM remains the source of the plan.
   return (!st.psscRamRecovery||(nvmSessionBetaSupported()&&nvmSessionOriginalCurrent()&&bridgeColdStartVerified()))&&(!st.coldStartAfeRestored||(st.bridgeColdStart?.first===true&&bridgeColdStartVerified()))&&
    nvmSessionTimedRamMatches(words,ram)&&
    st.sensorPowerEnabled&&bridgeCombinedRecoveryReady();
  return st.adapterKind==='ssp3'&&st.mode==='usb'&&st.chip&&!st.closing&&!st.sensorLost&&
   CAL.timedPlcRamMatches(words,ram);
 }
 function timedBridgeBlockReason(words){
  const missing=[];
  if(st.bridgeBoard!=='ESP32-C3 SuperMini')missing.push('ESP32-C3 nicht bestätigt');
  if(!st.bridgeGenericRam)missing.push('BRIDGE_GENERIC_RAM_V1 fehlt');
  if(!st.bridgeUserNvm)missing.push('BRIDGE_USER_NVM_V1 fehlt');
  if(!st.bridgeOutputNvm)missing.push('AODO-NVM-Freigabe fehlt');
  if(!bridgeColdStartVerified())missing.push('Kaltstartnachweis der aktuellen USB-Sitzung/UID fehlt');
  if(!st.sensorPowerEnabled)missing.push('Sensor-Versorgungssteuerung inaktiv');
  if(st.psscRamRecovery&&!(nvmSessionBetaSupported()&&nvmSessionOriginalCurrent()&&bridgeColdStartVerified()))missing.push('Recovery-Sitzungsnachweis / Original-NVM fehlt');
  if(st.coldStartAfeRestored&&!(st.bridgeColdStart?.first===true&&bridgeColdStartVerified()))missing.push('AFE-Wiederanlauf aktiv');
  if(!hasCurrentNvmBackup()||words!==st.nvmBackup)missing.push('aktuelles NVM-Backup fehlt');
  if(words?.length===64){
   const ram=st.regs[0x06],saved=words[17];
   if(!nvmSessionTimedRamMatches(words,ram))
    missing.push('CFG_SPI_I2C RAM '+(Number.isInteger(ram)?'0x'+h(ram,2):'unbekannt')+' / NVM 0x'+h(saved,2)+' nicht kompatibel');
   if(!CAL.oneWireStartupStatus(words).ok||!CAL.aodoPinBlocked(words))missing.push('Original-NVM-Startkonfiguration nicht geeignet');
   if(!st.plcAddressVerified||P.plcAddressFromConfig(words[17],words[19])!==st.plcAddress)missing.push('PLC-Adresse nicht bestätigt');
  }
  if(!$('outputTimedOneWire')?.checked||$('outputTimedOneWire')?.disabled)missing.push('4-ms-Auswahl nicht aktiv');
  return missing.length?missing.join('; ')+'.':'Weitere Schreibvoraussetzungen prüfen.';
 }
 function i2cNvmSupported(){
  return st.iface==='i2c'&&st.adapterKind==='bridge'&&st.bridgeI2cNvm;
 }
 function nvmTransportSupported(){
  // Native PLC is an additional read capability, not a read-only firmware.
  // Retain actual advertised write capability and all normal NVM safety gates.
  if(st.adapterKind==='bridge'&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_NATIVE_READ_LAB_V1')&&(!st.bridgeGenericRam||!st.bridgeUserNvm||!st.bridgeCalibrationNvm||st.bridgeReadOnly))return false;
  return st.iface==='plc'||i2cNvmSupported();
 }
 function i2cNvmStartupBlock(words){
  if(!i2cNvmSupported())return 'Für NVM über I²C die aktuelle Firmware für ESP32-C3 oder Pro Micro installieren.';
  if(!bridgeColdStartVerified())return 'Für NVM über I²C den Sensor mit aktivierter Versorgungssteuerung verbinden, bevor du den Abgleich beginnst. Der Sensor muss direkt per I²C starten.';
  if(words&&!CAL.i2cBootRegisterMatches(words,st.regs[0x06]))
   return 'Der I²C-Startmodus im RAM passt nicht zum Original-NVM. NVM-Schreiben gesperrt.';
  return '';
 }
 // An active SSP3 can update calibration and analog scaling without repeating
 // the startup sequence if the original image already supports 1-Wire startup
 // and the diff leaves all startup settings and bridge supply intact.
 function ssp3CalibrationWithoutRestart(before,after,recoveryCombined){
  if(!recoveryCombined||st.adapterKind!=='ssp3'||st.iface!=='plc'||
     st.mode!=='usb'||!st.chip||st.closing||st.sensorLost||
     !st.plcAddressVerified||!hasCurrentNvmBackup()||!st.calStaged||!verificationComplete()||
     !st.expertOutputPlan?.scaleEnabled||!$('nvmAutoBackup').checked)
   return false;
  if(!CAL.oneWireStartupStatus(before).ok||before.some((word,index)=>word!==st.nvmBackup[index])||
     P.plcAddressFromConfig(before[17],before[19])!==st.plcAddress||
     (devPtcFit()?((before[CAL.SVDD_INDEX]^after?.[CAL.SVDD_INDEX])&~0xf0)!==0:before[CAL.SVDD_INDEX]!==after?.[CAL.SVDD_INDEX]))
   return false;
  const mode=(before[16]>>9)&7;
  if(mode<1||mode>3||Number(st.expertOutputPlan.mode)!==mode)return false;
  const timed=st.expertOutputPlan?.timedOneWire===true;
  if(timed&&!timedOneWireReady(st.nvmBackup))return false;
  try{validateDevRecoveryDiff(before,after,{allowAnalogScaling:true,allowPressureCorrection:true,allowTimedOneWire:timed,operatingProfile:confirmedOperatingProfile()})}
  catch(_){return false}
  return true;
 }
 // DS 6.6.1: compare the active measurement path with what will load from CM.
 // Ignore only the AODO gain/clipping enable bits in CFG_EN during DSP testing.
 async function verifyRecoveredCalibrationProfile(words,allowOutputModeChange=false){
  const checks=[
   [0x00,13,'CFG_CAL0'],[0x02,14,'CFG_CAL1'],[0x04,16,'CFG_EN',allowOutputModeChange?0xF13F:0xFF3F],
   [0x0E,21,'CFG_PERIOD'],[0x14,24,'CFG_ADC'],[0x16,25,'CFG_LP0'],
   [0x18,26,'CFG_LP1'],[0x1A,27,'CFG_AFE0'],[0x1C,28,'CFG_AFE1'],[0x1E,29,'CFG_AFE2']
  ];
  if(words[16]&0x4000)checks.push([0x9C,55,'ALARM_LO'],[0x9E,56,'ALARM_HI']);
  if((words[16]&3)!==2)
   throw Error('AFE-Wiederanlauf: DSP-Druckkorrektur im geplanten NVM nicht aktiviert (CFG_EN.s_cor_en muss 0b10 sein).');
  if(words[21]===0)
   throw Error('AFE-Wiederanlauf: Messzyklus im geplanten NVM deaktiviert (CFG_PERIOD = 0x0000). Original-Betriebsmodus nicht automatisch ändern.');
  for(const [address,index,name,mask=0xFFFF] of checks){
   const actual=await readReg(address);
   const expected=words[index];
   if(((actual^expected)&mask)!==0)
    throw Error('AFE-Wiederanlauf: '+name+' im RAM 0x'+h(actual,2)+
     ' weicht vom geplanten NVM-Wert 0x'+h(expected,2)+' ab.');
  }
 }
 function psscNvmBlock(initial,modified,restoring=false,outputOnly=false,alarmOnly=false,allowCombinedRecovery=false){
  if(st.calImage?.aodoSdaTrial===true)return outputOnly?aodoSdaNvmBlock():'SDA-NVM-Test benötigt einen separaten Ausgangsplan.';
  if(blankRamOnlyReason())return blankRamOnlyReason();
  if((st.bridgeColdStart?.first===true&&bridgeColdStartVerified())&&(restoring||outputOnly||alarmOnly||!hasCurrentNvmBackup()||!CAL.uncalibratedPressureBlank(st.nvmBackup)))
   return 'Erstabgleich-Freigabe gilt ausschliesslich für den geprüften vollständigen Sensorabgleich.';
  // Unified low-level bridge: no firmware feature-specific NVM address list.
  // Same sensor/boot/UID/CRC checks as SSP3 are performed later in the UI.
  if(st.adapterKind==='bridge'&&st.bridgeUserNvm){
   if(st.bridgeReadOnly||!nvmTransportSupported())
    return 'Generischer User-NVM-Zugriff benötigt eine unterstützte Verbindung.';
   if(st.iface==='i2c'){
    const block=i2cNvmStartupBlock(initial);
    if(block)return block;
   }
   if(!bridgeColdStartVerified())
    return 'DIY-Programmer: erst einen echten Sensor-Kaltstart mit UID-Prüfung durchführen.';
   if(initial&&modified){
    if(!hasCurrentNvmBackup())
     return 'Generischer NVM-Zugriff benötigt ein vollständiges, geprüftes 64-Wort-EEPROM der aktuellen Chip-UID.';
    if(!$('nvmAutoBackup').checked)
     return 'Vor jedem DIY-NVM-Schreibvorgang das Original-NVM automatisch sichern.';
    if(allowCombinedRecovery){
     if(!bridgeCombinedRecoveryReady())
      return 'ESP32-C3: Kombinierte DSP-/AODO-Skalierung benötigt BRIDGE_GENERIC_RAM_V1, BRIDGE_USER_NVM_V1 und einen echten, bestätigten Sensor-VDD-Kaltstart über den Lastschalter. Eine reine PLC-RECOVER-Verbindung reicht nicht.';
     if(!st.expertOutputPlan||!['1','2','3'].includes(String(st.expertOutputPlan.mode))||
        !st.expertOutputPlan.scaleEnabled)
      return 'ESP32-C3: Analoge Ausgangsskalierung zuerst ausdrücklich prüfen und vormerken.';
     const timed=!restoring&&!alarmOnly&&!outputOnly&&st.expertOutputPlan?.timedOneWire===true;
     if(timed&&!timedOneWireReady(st.nvmBackup))
      return 'ESP32-C3: 4-ms-Umstellung nicht freigegeben. '+timedBridgeBlockReason(st.nvmBackup);
     try{validateDevRecoveryDiff(initial,modified,{allowAnalogScaling:true,allowPressureCorrection:((st.bridgeColdStart?.first===true&&bridgeColdStartVerified())||(st.adapterKind==='bridge'&&st.bridgeGenericRam&&st.bridgeUserNvm&&bridgeColdStartVerified()&&CAL.uncalibratedPressureBlank(st.nvmBackup))),allowFirstAodoConfig:(st.bridgeColdStart?.first===true&&bridgeColdStartVerified()),allowTimedOneWire:timed,operatingProfile:confirmedOperatingProfile()})}
     catch(error){return 'ESP32-C3 Kombi-NVM-Schutz: '+error.message}
    }
   }
   return '';
  }
  if(st.adapterKind==='bridge'&&st.bridgeCalibrationNvm&&!bridgeColdStartVerified())return 'Sensorversorgung aktivieren und den Sensor vor dem Abgleich neu verbinden.';
  if(st.adapterKind==='bridge'&&st.bridgeReadOnly)return 'Diese Arduino-Testbridge unterstützt Live-Messungen. NVM-Schreiben ist gesperrt.';
  const recovered=st.coldStartAfeRestored||st.psscRamRecovery||
   (st.regs[0x06]===0x6C04&&initial?.[17]!==0x6C04);
  if(!recovered&&!(st.adapterKind==='bridge'&&st.bridgeCalibrationNvm))return '';
  if(st.adapterKind==='bridge'&&!st.bridgeCalibrationNvm)
   return 'Nach temporärer ESP32-RAM-Freigabe ist NVM-Schreiben gesperrt. Live-Messung, RAM-Kalibrierung und NVM-Lesen sind verfügbar.';
  const liveCalibration=!restoring&&!outputOnly&&!alarmOnly&&
   ssp3CalibrationWithoutRestart(initial,modified,allowCombinedRecovery);
  if(st.coldStartAfeRestored&&!liveCalibration)
   return 'AFE-Wiederanlauf: Nur ein geprüfter SSP3-Abgleich mit vorgemerkter Analogskalierung, Original-Backup und unveränderter Startkonfiguration und Brückenspannung kann gespeichert werden.';
  if(!psscRecoveryProven()&&!bridgeColdStartVerified()&&!liveCalibration)
   return 'Für diesen NVM-Plan fehlt der bestätigte Kaltstart. '+psscRecoveryEvidence();
  if(!initial||!modified)return '';
  if(restoring)return 'Backup-Wiederherstellung nach temporärer PSSC-RAM-Freigabe gesperrt.';
  if(alarmOnly){
   if(st.adapterKind!=='ssp3')return 'Alarm-NVM nach temporärer One-Wire-Freigabe derzeit nur mit originalem SSP3.';
   if(!psscRecoveryProven())return 'Alarm-NVM: Magic-Cookie-Wiederanlauf dieser Chip-UID nicht bestätigt.';
   try{
    ELMOS_ALARM_CONFIG.validateDiff(initial,modified,CAL.crc16);
    CAL.protectStartupCommunication(initial,modified,{allowAlarmMask:true});
   }catch(e){return 'Alarm-NVM-Schutz: '+e.message;}
   if(!$('nvmAutoBackup').checked)return 'Alarm-NVM benötigt die aktivierte automatische Sicherung des Original-EEPROM.';
   return '';
  }
  if(outputOnly){
   // Scope is deliberately narrower than normal output programming: same
   // AODO mode/CFG_AODO, only scaling and clipping plus recalculated CRC16.
   // This protects the confirmed 1-Wire startup window after a cold restart.
   if(st.adapterKind==='bridge'&&!st.bridgeOutputNvm)
    return 'ESP32-C3 SuperMini: Die verbundene Firmware bietet keine geprüfte AODO-NVM-Freigabe. Für reines Scaling/Clipping ist die neue ESP32-C3-Testfirmware mit BRIDGE_AODO_OUTPUT_NVM_TEST nötig. Die bisherige v0.10 kann nur Kalibrier-NVM schreiben. Firmware zuerst flashen und nach Neustart neu verbinden.';
   if(st.adapterKind!=='ssp3'&&!(st.adapterKind==='bridge'&&st.bridgeOutputNvm))
    return 'Nur der originale SSP3 oder ein ESP32-C3 mit ausdrücklich erkannter AODO-Testfirmware darf diese Ausgangsänderung programmieren.';
   if(!hasCurrentNvmBackup())return 'Vor einer Ausgangsänderung das aktuelle 64-Wort-NVM mit derselben Chip-UID vollständig lesen und prüfen.';
   if(!$('nvmAutoBackup').checked)return 'Bei Ausgangsänderungen nach RAM-Recovery ist ein gesichertes Original-NVM erforderlich. «Altes NVM automatisch sichern» aktivieren.';
   const outputWords=new Set([16,57,58,59,60,63]);
   if(((initial[16]^modified[16])&~((1<<6)|(1<<7)))!==0||initial[22]!==modified[22]||
      modified.some((word,index)=>word!==initial[index]&&!outputWords.has(index)))
    return 'Bei RAM-Recovery sind nur AODO-Skalierung und Clipping erlaubt. Ausgangsmodus, CFG_AODO und alle Start-/Kalibrierregister müssen unverändert bleiben.';
   try{CAL.protectStartupCommunication(initial,modified)}
   catch(e){return '1-Wire-Startschutz: '+e.message;}
   return '';
  }
  if(allowCombinedRecovery){
   if(st.adapterKind!=='ssp3'||(!psscRecoveryProven()&&!liveCalibration))
    return 'Kombinierte Kalibrierung und AODO-Skalierung nach Magic Cookie nur mit originalem SSP3 und bestätigtem Kaltstart derselben Chip-UID.';
   if(!st.expertOutputPlan||!['1','2','3'].includes(String(st.expertOutputPlan.mode)))
    return 'Vor der kombinierten NVM-Programmierung die analoge Ausgangskonfiguration ausdrücklich prüfen und vormerken.';
   if(!$('nvmAutoBackup').checked)
    return 'Kombinierter NVM-Abgleich nach Magic Cookie benötigt ein automatisches Original-NVM-Backup.';
  }
  try{
   const timed=allowCombinedRecovery&&!restoring&&!outputOnly&&!alarmOnly&&st.adapterKind==='ssp3'&&
    st.expertOutputPlan?.timedOneWire===true;
   if(timed&&!timedOneWireReady(st.nvmBackup))throw Error('4-ms-NVM-Umstellung: aktive SSP3-PLC-Verbindung nicht bestätigt.');
   validateDevRecoveryDiff(initial,modified,{allowAnalogScaling:allowCombinedRecovery,allowTimedOneWire:timed,
     allowPressureCorrection:!restoring&&!outputOnly&&!alarmOnly&&st.adapterKind==='ssp3'&&st.iface==='plc'&&st.calStaged&&verificationComplete(),operatingProfile:!restoring&&!outputOnly&&!alarmOnly?confirmedOperatingProfile():null});
  }catch(error){return error.message;}
  return '';
 }
 function nvmSessionBetaSupported(){
  return !demoEnabled&&!!window.ELMOS_NVM_SESSION&&st.adapterKind==='bridge'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&st.port?.transport!=='ble'&&st.iface==='plc'&&st.bridgeSinglePin&&/\bv0\.41(?:\.[34])?\b(?!\.)/.test(debugTrace.versionReply?.raw||'');
 }
 function nvmSessionOriginalCurrent(){
  const p=st.nvmSessionOriginal;
  return !!p&&p.port===st.port&&p.session===st.sessionIndex&&p.uid===st.uid?.hex&&p.words===st.nvmBackup&&window.ELMOS_NVM_SESSION.same(p.original.words,st.nvmBackup);
 }
 function nvmSessionBetaReason({automatic=false}={}){
  if(st.nvmArmUnsafePort&&st.nvmArmUnsafePort===st.port)return 'NVM-Sperre nicht bestätigt: ESP32 neu starten und USB neu verbinden.';
  if(!nvmSessionBetaSupported()||!st.chip||!st.uid?.hex||!st.readerAlive)return 'Bestätigten ESP32-C3 / USB / 1-Wire mit v0.41, v0.41.3 oder v0.41.4 verbinden.';
  if(st.closing||st.calTask||st.writing||st.nvmWorking||st.reinitRunning||st.afeWriteActive||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||recoveryBlocked()||programmerBusy||autoReconnectBusy||(!automatic&&(usbConnectBusy||postConnectProfileBusy)))return 'Laufenden Vorgang abschliessen.';
  return '';
 }
 function renderNvmSessionBeta(){
  const btn=$('nvmSessionBetaRun'),status=$('nvmSessionBetaStatus');if(!btn||!status)return;
  btn.disabled=!!nvmSessionBetaReason();
  if($('nvmSessionNormalize'))$('nvmSessionNormalize').disabled=btn.disabled||!bridgeColdStartVerified()||shouldConfirmPageLeave(st)||!!storedCalibrationCheckpoint(st.uid?.hex);
  if($('nvmSessionArmProbe'))$('nvmSessionArmProbe').disabled=btn.disabled||!bridgeColdStartVerified()||!st.bridgeUserNvm||shouldConfirmPageLeave(st)||st.bridgeColdStart?.first===true;
  if(!nvmSessionBetaSupported()){status.textContent='Beta: ESP32-C3 über USB, Firmware v0.41 / v0.41.3 / v0.41.4.';return;}
  const normalized=st.nvmSessionNormalized;if(normalized&&normalized.port===st.port&&normalized.session===st.sessionIndex&&normalized.uid===st.uid?.hex&&normalized.words===st.nvmBackup&&hasCurrentNvmBackup()&&!st.calpoints.length&&!st.calStaged){status.textContent='Letzte RAM-Ausgangszustandsprüfung · '+normalized.result.applied.length+' Register übernommen · ADC_S-Status und Registerlesung bestätigt (keine physische Messung).';}
  const p=st.nvmSessionAudit;
  if(p&&p.port===st.port&&p.session===st.sessionIndex&&p.uid===st.uid?.hex&&p.words===st.nvmBackup&&hasCurrentNvmBackup()){
   status.textContent='Letzte Prüfung: '+p.result.comparison.assessment+' · '+p.result.stress.passed+'/'+p.result.stress.requested+' Lesezyklen · '+p.result.comparison.unexpected+' RAM-Abweichungen zur Prüfung. Keine Schreibfreigabe.';
  }else if(!(normalized&&normalized.port===st.port&&normalized.session===st.sessionIndex&&normalized.uid===st.uid?.hex&&normalized.words===st.nvmBackup&&hasCurrentNvmBackup()&&!st.calpoints.length&&!st.calStaged))status.textContent=hasCurrentNvmBackup()?'Original-NVM UID/CRC bestätigt. Sitzungsprüfung verfügbar.':'Original-NVM wird bei Bedarf gelesen und geprüft.';
 }
 async function normalizeNvmSession({automatic=false}={}){
  const reason=nvmSessionBetaReason({automatic});if(reason)throw Error(reason);
  if(!bridgeColdStartVerified()||!st.bridgeGenericRam||!st.bridgeUserNvm||!st.sensorPowerEnabled)throw Error('RAM-Normalisierung benötigt bestätigten Sensorstart, geschaltete Versorgung und RAM-/NVM-fähige Firmware.');
  if(shouldConfirmPageLeave(st)||storedCalibrationCheckpoint(st.uid?.hex)||st.calpoints.length||st.calStaged)throw Error('Vorhandene Messpunkte oder Entwürfe zuerst bewusst abschliessen; keine RAM-Normalisierung.');
  await nvmScan({expertRead:true,skipDisplayProfile:true});
  if(!hasCurrentNvmBackup()||!nvmSessionOriginalCurrent())throw Error('Original-NVM nicht bestätigt.');
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,original=st.nvmSessionOriginal.original,words=st.nvmBackup;
  const guard=()=>{if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||st.closing||st.sensorLost||!st.chip||!nvmSessionOriginalCurrent()||!bridgeColdStartVerified())throw Error('Sensor-/Original-NVM-Sitzung verändert.');};
  const checkedUid=async()=>{guard();const result=await readCalibrationUid();guard();return result;};
  const wasLive=st.live&&!st.manualLivePause;let hardwareTouched=false;
  st.nvmSessionNormalized=null;st.nvmSessionAudit=null;
  stopLive();st.calTask=true;st.writing=true;st.ramWriteScope='nvm-session-normalize';renderStatus();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(await checkedUid()!==uid)throw Error('Chip-UID nicht bestätigt.');
   const ram={};for(const [a] of window.ELMOS_NVM_SESSION.map){guard();ram[a]=await readReg(a);}
   const last=await checkedUid();if(last!==uid)throw Error('UID während RAM-Vergleich geändert.');
   const opts={identityBefore:uid,identityAfter:last,method:st.psscRamRecovery?'ram-assisted':'direct-or-cookie',startupAccess:true,psscRecovery:st.psscRamRecovery===true,r5Handoff:!!(st.bridgeR5Access&&st.bridgeR5Access.port===port&&st.bridgeR5Access.session===session)};
   const plan=window.ELMOS_NVM_SESSION.normalizationPlan(CAL,original,ram,opts);
   debugAppend('events',{kind:'nvmNormalizationPlan',uid,plan,automatic});
   if(!plan.eligible)throw Error(plan.errors.join(' '));
   if(plan.changes.length&&!automatic&&!window.confirm('Original-NVM ins RAM übernehmen? '+plan.changes.length+' dokumentierte Mess-/DSP-/Ausgangsregister. Keine Kommunikationseinstellungen, keine NVM-Programmierung.'))return {cancelled:true,plan};
   const send=async(a,v)=>{guard();await exchange(P.plcHostCommand(P.plcWrite(a,v,st.plcAddress),st.plcHostFormat),4000);};
   const waitStatus=async(bit)=>{const until=Date.now()+1800;do{guard();if((await readReg(0x36,500))&bit)return;await sleep(25);}while(Date.now()<until);throw Error('Mess-/Idle-Status nicht bestätigt (Bit '+bit+').');};
   const result=await window.ELMOS_NVM_SESSION.applyNormalization({uid:checkedUid,read:async a=>{guard();return readReg(a);},
    idle:async()=>{hardwareTouched=true;await send(0x22,0x7BBA);await waitStatus(1);},
    write:async(a,v)=>{const c=plan.changes.find(x=>x.address===a&&x.to===v);if(!c||!window.ELMOS_NVM_SESSION.writable.includes(a))throw Error('RAM-Schreibzugriff nicht im Plan.');await send(a,v);},
    start:async()=>{await readReg(0x2A);await send(0x22,0x8B93);await waitStatus(2);await readReg(0x2A);}
   },plan,uid);
   const actual={};for(const [a] of window.ELMOS_NVM_SESSION.map){guard();actual[a]=await readReg(a);}
   if(await checkedUid()!==uid)throw Error('UID nach RAM-Normalisierung nicht bestätigt.');
   for(const a of LOCKED)if(actual[a]!==ram[a])throw Error('Geschütztes RAM-Register 0x'+h(a)+' verändert.');
   const verified=window.ELMOS_NVM_SESSION.inspect(CAL,original,actual,opts);
   if(!verified.comparisonComplete||verified.unexpected)throw Error('RAM-Normalisierung nach Rücklesung nicht vollständig bestätigt.');
   // ADC ready flag and CRC-checked register read are separate from physical measurement.
   await readReg(0x2A);await waitStatus(2);await readReg(0x2A);guard();
   st.afe=actual[R_AFE];st.staged=decodeSafeAFE(st.afe);st.afe0=actual[R_BRIDGE];st.filterWords=filterRegisters.map(a=>actual[a]);st.boot=Object.fromEntries(LOCKED.map(a=>[a,actual[a]]));st.measurementPeriod=actual[14];st.calibrationPreflight=null;
   st.nvmSessionNormalized={port,session,uid,words,result,verified};
   gainSummary();renderBridgeSupplyState();renderFilterProfile();
   debugAppend('events',{kind:'nvmNormalizationVerified',uid,applied:result.applied,comparison:verified,automatic});
   return {plan,result,verified};
  }catch(e){
   if(hardwareTouched){st.manualLivePause=true;st.bridgeColdStart=null;st.calibrationPreflight=null;st.nvmSessionNormalized=null;st.measurementPeriod=null;throw Error(e.message+' RAM-Zustand nicht bestätigt. Sensor neu initialisieren. NVM unverändert.');}
   throw e;
  }finally{st.ramWriteScope=null;st.writing=false;st.calTask=false;renderStatus();if(wasLive&&st.chip&&!st.closing&&!st.manualLivePause)startLive();}
 }
 async function probeNvmSessionArm(){
  const reason=nvmSessionBetaReason();if(reason)throw Error(reason);
  if(!bridgeColdStartVerified()||!st.bridgeUserNvm||st.bridgeColdStart?.first===true)throw Error('Kein regulärer bestätigter Firmware-Kaltstartnachweis.');
  if(shouldConfirmPageLeave(st)||storedCalibrationCheckpoint(st.uid?.hex))throw Error('Laufenden Abgleich, gespeicherten Entwurf oder NVM-Plan zuerst abschliessen.');
  if(!window.confirm('NVM-Schreibfreigabe kurz testen und sofort wieder sperren? Kein NVM-Wort wird geschrieben.'))return;
  await nvmScan({expertRead:true,skipDisplayProfile:true});
  if(!nvmSessionOriginalCurrent()||!hasCurrentNvmBackup())throw Error('Original-NVM nicht bestätigt.');
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,wasLive=st.live&&!st.manualLivePause;
  let armed=false,disarmed=false,attempted=false;
  stopLive();st.calTask=true;st.diagRunning=true;renderStatus();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session||!bridgeColdStartVerified())throw Error('Sensor oder Sitzung geändert.');
   attempted=true;
   try{const reply=await exchange('NVM ARM HOST',4000);armed=/^# NVM HOST ARMED\r?$/m.test(reply);}
   finally{try{disarmed=/^# NVM DISARMED\r?$/m.test(await exchange('NVM DISARM',5000));}catch(_){}}
   if(!disarmed)throw Error('NVM-Sperre nicht bestätigt. ESP32 neu starten.');
   if(!armed)throw Error('Firmware hat Schreibfreigabe nicht bestätigt.');
   if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session)throw Error('UID oder Sitzung nach Freigabetest geändert.');
   const result={uid,armed,disarmed,nvmWrites:0,firmware:debugTrace.versionReply?.raw||'',method:st.psscRamRecovery?'ram-assisted':'direct-or-cookie'};
   debugAppend('events',{kind:'nvmArmProbe',result});download('ELMOS_NVM_ARM_PROBE_'+Date.now()+'.json',JSON.stringify(result,null,2));return result;
  }finally{
   if(attempted&&!disarmed){st.nvmArmUnsafePort=port;st.manualLivePause=true;st.bridgeColdStart=null;st.programmerConfirmed=false;stabilityReconnectHold=true;cancelAutoReconnect();show('connMsg','NVM-Sperre nicht bestätigt. USB-Zugriff gesperrt. ESP32 neu starten, USB trennen und neu verbinden.','error');}
   st.diagRunning=false;st.calTask=false;renderStatus();if(wasLive&&st.chip&&!st.closing&&!st.manualLivePause)startLive();
  }
 }
 async function runNvmSessionBeta(){
  const reason=nvmSessionBetaReason();if(reason)throw Error(reason);
  await nvmScan({expertRead:true,skipDisplayProfile:true});
  if(!hasCurrentNvmBackup()||!nvmSessionOriginalCurrent())throw Error('Verifiziertes Original-NVM nicht bestätigt.');
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,words=st.nvmBackup,original=st.nvmSessionOriginal.original;
  const guard=()=>{if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||st.closing||st.sensorLost||!st.chip||!nvmSessionOriginalCurrent())throw Error('Sensor oder NVM-Sitzung geändert.');};
  const wasLive=st.live&&!st.manualLivePause;stopLive();st.calTask=true;st.diagRunning=true;st.nvmSessionAudit=null;renderStatus();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   guard();const first=await readCalibrationUid();if(first!==uid)throw Error('Physische UID nicht bestätigt.');
   const ram={};for(const [addr] of window.ELMOS_NVM_SESSION.map){guard();ram[addr]=await readReg(addr);}
   const last=await readCalibrationUid();guard();if(last!==uid)throw Error('Sensor während RAM-Vergleich gewechselt.');
   const comparison=window.ELMOS_NVM_SESSION.inspect(CAL,original,ram,{identityBefore:first,identityAfter:last,method:st.psscRamRecovery?'ram-assisted':'direct-or-cookie',startupAccess:bridgeColdStartVerified(),psscRecovery:st.psscRamRecovery,r5Handoff:!!(st.bridgeR5Access&&st.bridgeR5Access.port===port&&st.bridgeR5Access.session===session)});
   const stress=await window.ELMOS_NVM_SESSION.stress({uid:async()=>{guard();return readCalibrationUid();},read:async a=>{guard();return readReg(a);},transportFailed:()=>!st.readerAlive||st.closing||st.sensorLost,note:r=>{$('nvmSessionBetaStatus').textContent='Lesetest '+r.i+'/10 · '+(r.ok?'OK':r.error);}}, {uid,count:10});
   guard();const result={schema:'ELMOS-NVM-SESSION-REPORT-v1',at:new Date().toISOString(),uid,original,comparison,stress,firmware:debugTrace.versionReply?.raw||'',existingFirmwareColdStartProof:bridgeColdStartVerified(),writePermission:false};
   if(stress.identityLost){st.bridgeColdStart=null;st.calibrationPreflight=null;st.manualLivePause=true;}
   st.nvmSessionAudit={port,session,uid,words,result};debugAppend('events',{kind:'nvmSessionAudit',result});
   download('ELMOS_NVM_SESSION_'+Date.now()+'.json',JSON.stringify(result,null,2));
   return result;
  }finally{st.diagRunning=false;st.calTask=false;renderStatus();if(wasLive&&st.chip&&!st.closing&&!st.manualLivePause)startLive();}
 }
 function hasCurrentNvmBackup(){
  const proof=st.nvmBackupProof;
  return !!(st.port&&st.chip&&!st.closing&&!st.sensorLost&&st.uid?.hex&&proof?.session===st.sessionIndex&&
   proof.port===st.port&&proof.uid===st.uid.hex&&proof.words===st.nvmBackup&&st.nvmBackupVerified&&
   Array.isArray(st.nvmBackup)&&st.nvmBackup.length===64&&st.uid.ser0===st.nvmBackup[0]&&st.uid.ser1===st.nvmBackup[1]&&(!nvmSessionBetaSupported()||nvmSessionOriginalCurrent()));
 }
 // Read-only early warning: an existing analogue NVM image cannot produce
 // the new DSP endpoint voltages unless a matching AODO plan was confirmed.
 // This is advisory only; the final NVM diff/UID/CRC/write guards remain authoritative.
 function outputScalingPreflight(){
  if(!st.calfit||!st.calStaged)
   return {required:false,reason:''};
  const mode=String($('expertOutputMode').value);
  if(!['1','2','3'].includes(mode))return {required:false,reason:''};
  const proposed=st.expertOutputPlan;
  if(!hasCurrentNvmBackup()){
   // The old AODO scaling is still unknown. Do not let the guided workflow
   // skip output confirmation just because the NVM read happens later.
   if(proposed&&String(proposed.mode)===mode&&proposed.scaleEnabled===true)
    return {required:false,reason:''};
   return {required:true,reason:'Original-NVM für den Ausgang ist noch nicht geprüft und keine neue S0/S1-Skalierung vorgemerkt'};
  }
  const vdd=Number($('psscVdd').value),s0=Number($('psscS0').value),
   s1=Number($('psscS1').value),limit=st.calfit.outputLimit;
  let old;
  try{old=CAL.analogOutputStatus(st.nvmBackup,s0,s1,vdd,limit)}
  catch(error){return {required:true,reason:error.message}}
  const recovery=st.coldStartAfeRestored||st.psscRamRecovery||(st.regs[0x06]===0x6C04&&st.nvmBackup[17]!==0x6C04);
  const mustStage=st.coldStartAfeRestored||(recovery&&!psscRecoveryProven()&&!bridgeColdStartVerified());
  if(old.checked&&old.ok&&old.mode===Number(mode)&&!mustStage)return {required:false,reason:''};
  if(proposed&&String(proposed.mode)===mode&&proposed.scaleEnabled){
   try{
    const image=CAL.prepareOutputConfig(st.nvmBackup,proposed,limit,{interfaceMode:st.iface});
    if(CAL.analogOutputStatus(image,s0,s1,vdd,limit).ok)
     return {required:false,reason:''};
   }catch(_){/* An invalid or stale plan must be reviewed again. */}
  }
  return {required:true,reason:old.mode!==Number(mode)?
   'Ausgangsmodus im EEPROM weicht von der gewählten Ausgangsart ab; bei Magic-Cookie-Recovery darf der Modus nicht geändert werden':
   mustStage?'SSP3-Recovery verlangt eine ausdrücklich vorgemerkte Analogskalierung':old.reason||'AODO stimmt nicht mit den DSP-Endpunkten überein'};
 }
 function renderFlowState(){
  if(!expert||!uiReady)return; // initial UI rendering must not use incomplete module APIs
  for(const id of ['calTkeValue','calTkeUnit'])$(id).disabled=!!(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.nvmDone);
  syncNvmUserIdFromBackup();renderSeriesId();
  const writeFeedback=$('nvmWriteStatus');
  if(!st.nvmDone&&['success','warn'].includes(writeFeedback?.dataset.state))clearNvmWriteFeedback();
  if($('calRestoreDraft')){
   const available=!demoEnabled&&!!st.uid?.hex&&!!storedCalibrationCheckpoint(st.uid.hex)?.points?.length;
   $('calRestoreDraft').hidden=!available||st.calpoints.length>0;
   // The guided workflow only needs this panel to resolve a saved draft before measuring.
   // Routine preflight runs automatically in measureCalibrationSamples().
   $('calPreflightPanel')?.classList.toggle('guided-draft-recovery',available&&st.calpoints.length===0);
   $('calDiscardDraft').hidden=!available;
   $('calExportDraft').hidden=!available;
   for(const id of ['calRunPreflight','calRestoreDraft','calDiscardDraft','calExportDraft'])$(id).disabled=!!(st.calTask||st.writing||st.nvmWorking||!st.chip);
  }
  ELMOS_ALARM_EDITOR.refresh();
  const outputPreflight=outputScalingPreflight();
  for(const id of ['outputScalingAdvisory','nvmOutputAdvisory']){
   const field=$(id);
   if(!field)continue;
   field.hidden=!outputPreflight.required;
   if(outputPreflight.required)field.textContent=outputPreflight.reason===CAL.AODO_PLC_CONFLICT?
    outputPreflight.reason:
    'Ausgangsskalierung für den aktuellen DSP-Bereich fehlt: '+outputPreflight.reason+
    '. Im Schritt «Ausgang» die Skalierung für S0/S1 neu berechnen und «Ausgangskonfiguration prüfen und vormerken» anklicken. Erst danach zum NVM wechseln. Die aktuellen Messpunkte bleiben erhalten.';
  }
  updateVerificationProgress();
  const ready=coefficientSettingsCurrent()&&calEndpointsReady();
  const enabled=ready&&!!st.port&&!!st.chip&&st.mode==='usb'&&!st.writing&&!st.calTask&&!st.nvmWorking;
  $('calRamPrereq').textContent=!ready?
   'Zuerst alle Kalibrierpunkte erfassen und die Koeffizienten berechnen.':
   !st.chip||!st.port?'Echte Chipverbindung erforderlich.':
   st.calStaged?'DSP-Koeffizienten ins RAM übertragen und rückgelesen. Weiter zur DSP-Prüfung.':
   'Bereit: Koeffizienten können ohne vorheriges NVM-Backup ins RAM geschrieben werden.';
  $('calRamPrereq').className='callout'+(enabled?' success':'');
  $('calApplyRam').disabled=!enabled;
  const verified=(verificationComplete()||expert.restoreReady()||expert.outputReady()||ELMOS_ALARM_EDITOR.ready())&&!!st.port&&!!st.chip&&!st.nvmWorking&&!st.writing&&!st.calTask;
  $('nvmBackupRead').disabled=!verificationComplete()||!st.port||!st.chip||st.nvmWorking||st.writing||st.calTask;
  $('nvmBackupDownload').disabled=!st.nvmBackupVerified||!st.nvmBackup;
  $('nvmAutoBackup').disabled=st.nvmWorking||st.writing||st.calTask;
  $('nvmPrepare').disabled=!!blankRamOnlyReason()||!verificationComplete()||!st.port||!st.chip||st.writing||st.calTask||st.nvmWorking||st.nvmRechecking||!!st.restorePlan||!!st.outputOnlyPlan||!!(st.alarmOnlyPlan&&!st.alarmOnlyPlan.duringCalibration);
  $('nvmRecheck').disabled=!!st.calImage?.aodoSdaTrial||(!verificationComplete()&&!st.outputOnlyPlan)||!st.port||!st.chip||st.mode!=='usb'||!nvmTransportSupported()||
   st.writing||st.calTask||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.closing||
   st.reinitRunning||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||
   st.afeWriteActive||!!st.restorePlan||!!(st.alarmOnlyPlan&&!st.alarmOnlyPlan.duringCalibration)||autoReconnectBusy||hasUnresolvedNvmJournal();
  const restoring=expert.restoreReady(),outputOnly=expert.outputReady(),alarmOnly=ELMOS_ALARM_EDITOR.ready();
  $('nvmProgram').textContent=demoEnabled?'NVM-Programmierung simulieren':restoring?'Backup auf diesem Chip wiederherstellen':outputOnly?(st.calImage?.aodoSdaTrial?'SDA (Pin 14) dauerhaft im NVM speichern':'AODO-Ausgangseinstellungen im NVM speichern'):alarmOnly?'Alarme & Fehler dauerhaft ins NVM speichern':'Kalibrierung dauerhaft ins NVM schreiben';
  const recognizedUid=st.uid?.hex||'';
  const outputPlanSelected=!!st.outputOnlyPlan,alarmPlanSelected=!!(st.alarmOnlyPlan&&!st.alarmOnlyPlan.duringCalibration);
  $('nvmPrepare').textContent=alarmPlanSelected?'Alarmänderungen bereits vorbereitet':outputPlanSelected?'Ausgangsänderungen bereits geprüft':
   hasCurrentNvmBackup()?'Änderungen prüfen':'NVM lesen & Änderungen prüfen';
  const nvmTitle=document.querySelector('.panel[data-panel="6"] h2');
  const nvmIntro=document.querySelector('.panel[data-panel="6"] > p.muted.small');
  if(nvmTitle)nvmTitle.textContent=alarmPlanSelected?'Alarm und Fehler dauerhaft speichern':outputPlanSelected?'Nur Ausgangseinstellungen speichern':'Kalibrierung im Sensor speichern';
  if(nvmIntro)nvmIntro.textContent=alarmPlanSelected?
   'Alarm-/EOC-Änderungen aus «Alarme & Fehler»: Zuerst RAM-Test und Original-Backup bestätigen, dann gezielt ins NVM schreiben.':outputPlanSelected?
   'Ausgangsänderungen ohne neuen Druckabgleich: Original-NVM und UID prüfen, Änderungsliste kontrollieren und erst danach gezielt speichern.':
   'Nach erfolgreicher DSP-Prüfung das aktuelle NVM lesen und die Änderungen prüfen. Anschliessend kann die Kalibrierung dauerhaft gespeichert werden.';
  $('nvmUserIdField').hidden=outputPlanSelected||alarmPlanSelected;
  if($('nvmUserIdSwitch')){
   const userIdInput=$('nvmUserId');
   userIdInput.disabled=!!(st.nvmWorking||st.writing||st.calTask||st.nvmAttempting||st.nvmRechecking||st.nvmDone);
   $('nvmUserIdSwitch').disabled=userIdInput.disabled||userIdInput.getAttribute('aria-invalid')==='true';
  }
  const confirmHeading=document.querySelector('.panel[data-panel="6"] .nvm-confirm-section h3');
  if(confirmHeading)confirmHeading.textContent=alarmPlanSelected?
   '2. Alarm- und Fehlerkonfiguration dauerhaft speichern':outputPlanSelected?
   '2. Ausgangseinstellungen dauerhaft speichern':'2. Kalibrierung dauerhaft speichern';
  const adapterHint=$('nvmAdapterHint');
  if(adapterHint){
   const model=st.adapterKind==='ssp3'?'ELMOS SSP3 (Originaladapter)':
    st.adapterKind==='bridge'?(st.bridgeBoard||'DIY-Programmer'):'Nicht verbunden';
   adapterHint.textContent='Aktiver Programmieradapter: '+model+
    (st.adapterKind==='bridge'&&st.firmware?' · '+st.firmware:'');
  }
  $('nvmUidHint').textContent=recognizedUid?'Chip-UID: '+recognizedUid:'Chip-UID wird beim Verbinden gelesen.';
  let nvmReason='';
  const i2cBlock=st.iface==='i2c'?i2cNvmStartupBlock(st.nvmBackupVerified?st.nvmBackup:null):'';
  if(i2cBlock)nvmReason=i2cBlock;
  else if(!nvmTransportSupported())nvmReason='NVM-Schreiben benötigt eine unterstützte 1-Wire- oder I²C-Verbindung.';
  else if(!verified||st.mode!=='usb')nvmReason='Zuerst die DSP-Prüfung abschliessen und sicherstellen, dass der echte Chip verbunden ist.';
  else if(!st.nvmBackupVerified||!st.nvmBackup)nvmReason='Zuerst Original-NVM vollständig lesen und prüfen.';
  else if(!st.calImage)nvmReason='Oben auf «Änderungen prüfen» klicken. Damit wird der NVM-Änderungsplan erstellt; es wird noch nichts geschrieben.';
  else if(!recognizedUid||st.uid.ser0!==st.nvmBackup[0]||st.uid.ser1!==st.nvmBackup[1])nvmReason='Chip-UID wurde nicht vollständig mit dem NVM-Backup abgeglichen.';
  const outputStatus=$('outputOneWireStatus');
  const startup=st.nvmBackupVerified&&st.nvmBackup?.length===64?CAL.oneWireStartupStatus(st.nvmBackup):null;
  const cookieVerified=psscRecoveryProven()||bridgeColdStartVerified();
  const liveSsp3Calibration=!restoring&&!outputOnly&&!alarmOnly&&
   ssp3CalibrationWithoutRestart(st.calImage?.before,st.calImage?.after,st.calImage?.recoveryCombined);
  const analogPinBlocked=startup?.permanent&&['1','2','3'].includes($('expertOutputMode').value);
  const timedOneWire=$('outputTimedOneWire');
  if(timedOneWire){
   // Staging is a read-only operation: require a current verified NVM,
   // not a power-cycle proof. The write gate below still requires both.
   const available=analogPinBlocked&&st.iface==='plc'&&hasCurrentNvmBackup()&&startup.ok;
   const owner=available?st.sessionIndex+':'+st.uid.hex:'';
   // Analog output requires the supported 4-ms conversion; not a user preference.
   timedOneWire.checked=!!owner;
   timedOneWire.dataset.owner=owner;
   timedOneWire.disabled=!available;
   $('outputTimedOneWireOption').hidden=!analogPinBlocked;
  }
  if(outputStatus&&analogPinBlocked){
   const ready=timedOneWireReady(st.nvmBackup);
   outputStatus.textContent=timedOneWire&&!timedOneWire.disabled?
    'AODO ist im Original-NVM für One-Wire belegt. Das 4-ms-Startfenster wird automatisch für das NVM vorgemerkt. Die RAM-Verbindung bleibt aktiv. '+
    (ready?'Aktive One-Wire-Verbindung und Original-NVM bestätigt. Nach dem Speichern Analogausgang und erneute Verbindung im 4-ms-Fenster am Prüfstand testen.':st.adapterKind==='ssp3'?'Schreibfreigabe fehlt: aktive One-Wire-Adresse, RAM-Schnittstellenregister und Original-NVM müssen übereinstimmen; Recovery-Schutz beachten.':'DIY-Programmer: '+timedBridgeBlockReason(st.nvmBackup)):
    'Original-NVM und aktuelle Chip-UID bestätigen, um die 4-ms-Umstellung vorzumerken.';
   outputStatus.className='callout warn';
  }else if(outputStatus&&st.iface==='i2c'){
   outputStatus.textContent=i2cBlock||'I²C-Kaltstart bestätigt. Schnittstellen- und Boot-Einstellungen bleiben erhalten.';
   outputStatus.className='callout '+(i2cBlock?'warn':'success');
  }else if(outputStatus){
   const connected=st.mode==='usb'&&st.iface==='plc'&&st.chip;
   const saved=startup;
   const safeSaved=!!(saved?.ok&&(!saved.requiresCookie||cookieVerified||liveSsp3Calibration));
   outputStatus.textContent=!connected?
    '1-Wire-Verbindung zum Chip nicht bestätigt. Dauerhaftes NVM-Schreiben gesperrt.':
    saved?
     safeSaved?(saved.permanent?'One-Wire ist im NVM dauerhaft aktiv. Es belegt AODO. ':
      'One-Wire-Startfenster '+saved.windowLabel+' bleibt im NVM erhalten (AODO-Modus '+saved.mode+'). ')+
       (saved.requiresCookie?(cookieVerified?'Magic-Cookie-Start am aktuellen Chip bestätigt.':
        'Laufender SSP3-Zugriff bestätigt.'):'Direkter Registerzugriff aktiv.')+
       ' Boot-/Interface-Register bleiben unverändert. Nach dem Schreiben Kaltstart prüfen.':
      saved.ok&&saved.requiresCookie?
       'One Wire ist beim Einschalten '+saved.windowLabel+' aktiv. In diesem Fenster kann der Magic Cookie den laufenden Registerzugriff freigeben. Ob ein Kaltstartnachweis nötig ist, hängt vom NVM-Änderungsplan ab.':
       '1-Wire-Startschutz: '+saved.errors.join('; ')+'. NVM-Schreiben gesperrt.':
     '1-Wire aktuell verbunden. Für die Startschutz-Prüfung zuerst das Original-NVM vollständig auslesen. Das momentane Erreichen des Chips garantiert keinen Zugriff nach Neustart.';
   outputStatus.className='callout '+(connected&&safeSaved?'success':'warn');
   if(saved&&!safeSaved&&!nvmReason)nvmReason=saved.ok&&saved.requiresCookie?
    '1-Wire-Startschutz: Das '+saved.windowLabel+'-Startfenster bleibt erhalten; vor dem NVM-Schreiben Magic-Cookie-Zugriff über SSP3-Power-Start am aktuellen Chip nachweisen.':
    '1-Wire-Startschutz: '+saved.errors.join('; ')+'. NVM-Schreiben gesperrt.';
  }
  if(outputStatus&&$('expertOutputMode').value==='i2c'&&$('aodoSdaPreviewCheck')?.checked){outputStatus.textContent='SDA über AODO: 4-ms-Startfenster und PLC-Downstream bleiben im NVM erhalten; startup_com wird auf festen I²C-Start gestellt. Der One-Wire-Zugriff in AODO-Modus 7 muss nach Kaltstart am realen Sensor bestätigt werden.';outputStatus.className='callout warn';}
  const eepromReadBtn=$('eepromRead');
  if(eepromReadBtn)eepromReadBtn.disabled=!st.port||!st.chip||st.calTask||st.writing||st.nvmWorking||!!expert.parameterReadLocked?.();
   expert.refreshParameterButtons?.();expert.refreshI2cRamTest?.();
  const outputNvmRead=$('outputNvmRead');if(outputNvmRead)outputNvmRead.disabled=!st.port||!st.chip||st.writing||st.calTask||st.nvmWorking;
  if(!nvmReason&&!restoring&&!alarmOnly&&st.expertOutputPlan?.timedOneWire&&
     (!timedOneWire?.checked||timedOneWire.disabled||!timedOneWireReady(st.nvmBackup)))
   nvmReason=st.adapterKind==='ssp3'?
    '4-ms-NVM-Umstellung: Auswahl, aktuelle Chip-UID, PLC-Adresse und unveränderte permanente RAM-/NVM-Schnittstelle bestätigen. Recovery-Schutz bleibt aktiv.':
    '4-ms-NVM-Umstellung: '+timedBridgeBlockReason(st.nvmBackup);
  if(!nvmReason&&alarmPlanSelected&&!alarmOnly)nvmReason='Alarmänderungen zuerst im RAM übernehmen und erfolgreich rücklesen.';
  if(!nvmReason&&alarmOnly&&!$('nvmAutoBackup').checked)nvmReason='Alarm-NVM: Automatische Sicherung des Original-EEPROM aktivieren.';
  if(!nvmReason)nvmReason=psscNvmBlock(st.calImage?.before,st.calImage?.after,restoring,outputOnly,alarmOnly,!!st.calImage?.recoveryCombined);
  const pending=nvmPendingWrite(st.uid?.hex);
  if(pending){$('nvmPrepare').disabled=true;$('nvmRecheck').disabled=true;}
  if(pending)nvmReason='Ungeklärter NVM-Schreibversuch. Zuerst «NVM-Schreibzustand prüfen» ausführen. Kein Neustart.';
  const recover=$('nvmPendingCheck');if(recover){recover.hidden=!pending;recover.disabled=!pending||!st.chip||!st.port||!st.readerAlive||st.closing||st.sensorLost||st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||!!st.nvmArmUnsafePort;}
  const connectionRecovery=$('nvmConnectionRecovery');if(connectionRecovery){const openJournal=hasUnresolvedNvmJournal();connectionRecovery.hidden=!openJournal&&!st.nvmArmUnsafePort;connectionRecovery.disabled=!st.port||!st.readerAlive||st.closing||st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.reinitRunning||usbConnectBusy;connectionRecovery.textContent=st.nvmArmUnsafePort?'NVM-Schreibsperre erneut bestätigen':pending&&st.chip?'NVM-Schreibzustand prüfen (ohne Neustart)':'NVM-Recovery: Sensor lesend verbinden';}
  renderNvmRecoveryAction({pending,outputPreflight,nvmReason,restoring,outputOnly,alarmOnly});
  const approvalGranted=nvmReason==='';
  const experimentalRecoveryOutput=outputOnly&&
   (st.psscRamRecovery||(st.regs[0x06]===0x6C04&&st.nvmBackup?.[17]!==0x6C04));
  $('nvmProgram').disabled=!approvalGranted||!!st.nvmAttempting||st.nvmRechecking||st.nvmWorking||st.writing||st.calTask;
  recordDebugGate({reason:nvmReason,disabled:$('nvmProgram').disabled,verified:!!verified,timedChecked:!!timedOneWire?.checked,timedDisabled:!!timedOneWire?.disabled,restoring,outputOnly,alarmOnly});
  for(const button of document.querySelectorAll('.cal-point-delete'))button.disabled=calibrationPointEditBusy();
  const bootCheckBusy=st.closing||st.nvmWorking||st.writing||st.calTask;
  const sdaWritten=aodoSdaTrialRecord();
  $('nvmSdaPostBoot').hidden=!sdaWritten;$('nvmSdaPostBoot').disabled=!sdaWritten||bootCheckBusy||!st.chip||!st.port;
  $('nvmSdaPostBoot').textContent=aodoSdaRecoveryActive()?'SDA-Recovery-Zugriff prüfen':'SDA-Kaltstart prüfen (I²C / One-Wire)';
  $('nvmRestart').hidden=!!sdaWritten||!st.nvmDone||!(st.sensorPowerEnabled||demoEnabled);
  $('nvmRestart').disabled=bootCheckBusy||!st.chip||!st.port;
  $('nvmPostBoot').disabled=!!aodoSdaTrialRecord()||bootCheckBusy||!st.chip||!st.port;
  $('nvmWritePrereq').textContent=sdaWritten&&!st.calImage?aodoSdaTrialSummary(sdaWritten):approvalGranted&&st.calImage?.aodoSdaTrial?('SDA-Pin-14-Test: Original, UID und exakter NVM-Plan bestätigt. '+(st.calImage.qualification==='coldstart-direct'?'RAM-Umlegung nicht geprüft; physischer Test nach Kaltstart. ':'RAM-Umlegung geprüft. ')+'4-ms-Bits und Downstream bleiben erhalten; I²C und One-Wire nach Kaltstart noch nicht nachgewiesen. Nur entbehrlicher Testsensor.'):approvalGranted?
   'Bereit: '+(outputOnly?'Nur Ausgangskonfiguration (keine neue Kalibrierung). ':'Kalibrierung. ')+
    'Chip-UID, Änderungsplan, 1-Wire-Startschutz und NVM-CRC sind geprüft. '+
    ($('nvmAutoBackup').checked?'Das alte NVM wird vor dem Schreiben gesichert.':'Zusätzliches Backup ist nicht ausgewählt.')+
    (st.adapterKind==='ssp3'&&!demoEnabled&&!restoring&&!outputOnly&&!alarmOnly?' Nach dem Schreiben werden alle 64 NVM-Wörter geprüft.':' Nach dem Schreiben muss der Kaltstart kontrolliert werden.')+
    (experimentalRecoveryOutput?' LABORTEST: Ausgangs-NVM-Schreiben über temporäre One-Wire-RAM-Freigabe ist noch nicht am echten Chip validiert. Nur entbehrlichen Testchip verwenden.':''):
   nvmReason;
  $('nvmWritePrereq').className='callout '+(approvalGranted&&!st.calImage?.aodoSdaTrial&&!experimentalRecoveryOutput?'success':'warn');
  const unlocked=[true,true,true,calEndpointsReady(),ready&&st.calStaged,true,!workflowGate(6),true,true,true,true];
  document.querySelectorAll('[data-step]').forEach(b=>{
   const index=Number(b.dataset.step);b.classList.toggle('locked',!unlocked[index]);
   b.setAttribute('aria-disabled',String(!unlocked[index]));
   b.title=unlocked[index]?'':workflowGate(index)
  });
  for(const btn of document.querySelectorAll('[data-next]')){
   const index=Number(btn.dataset.next);
   if(index>2){btn.disabled=!unlocked[index];btn.title=unlocked[index]?'':workflowGate(index)}
   else btn.disabled=false
  }
 }
 function nvmRecoveryActionFor({pending,connected,fitReady,ramStaged,verified,outputRequired,reason='',failure='',standalone=false}){
  if(pending)return 'journal';if(!connected)return 'connection';
  if(/Archiv|Schreibberechtigung|Speicherordner/i.test(failure))return 'archive';
  if(/Temperaturprofil|Temperaturquelle|AFE.*(?:verändert|erneut prüfen)/i.test(failure))return 'afe';
  if(!standalone&&!fitReady)return 'fit';if(!standalone&&!ramStaged)return 'fit';if(!standalone&&!verified)return 'dsp';
  if(outputRequired||/Ausgang.*(?:erneut|vormerken|Skalierung)/i.test(failure))return 'output';
  if(/4-ms-NVM-Umstellung|PLC-Adresse nicht bestätigt/i.test(reason)&&!/Kaltstartnachweis|Recovery-Sitzungsnachweis/i.test(reason))return 'recheck';
  if(/Kaltstart|Magic.Cookie|Schnittstelle|Schreibfreigabe.*USB.Bridge|Sensorverbindung|UID/i.test(reason+' '+failure))return 'connection';
  return 'recheck';
 }
 function renderNvmRecoveryAction({pending,outputPreflight,nvmReason,restoring,outputOnly,alarmOnly}){
  const b=$('nvmRecoveryAction');if(!b)return;
  const error=$('nvmMsg')?.classList.contains('error')||$('nvmWriteStatus')?.dataset.state==='error'||$('nvmRecheckMsg')?.classList.contains('error');
  const failure=error?[$('nvmMsg')?.textContent,$('nvmWriteStatusText')?.textContent,$('nvmRecheckMsg')?.textContent].filter(Boolean).join(' '):'';
  const kind=nvmRecoveryActionFor({pending,connected:!!st.chip&&!!st.port,fitReady:coefficientSettingsCurrent(),ramStaged:st.calStaged,verified:verificationComplete(),outputRequired:outputPreflight.required,reason:nvmReason,failure,standalone:restoring||outputOnly||alarmOnly});
  const labels={journal:'NVM-Schreibzustand klären',connection:'Verbindung & Diagnose öffnen',archive:'Archivordner korrigieren',afe:'AFE / Temperaturprofil prüfen',fit:'Koeffizienten und RAM korrigieren',dsp:'DSP erneut prüfen',output:'Ausgang korrigieren und vormerken',recheck:'NVM-Prüfung erneut ausführen'};
  b.dataset.recovery=kind;b.textContent=labels[kind];b.hidden=!!pending||st.nvmDone||(!error&&!outputPreflight.required&&kind!=='dsp'&&kind!=='fit'&&kind!=='connection'&&!(kind==='recheck'&&!!nvmReason));
  b.disabled=!!(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.closing)||(kind==='recheck'&&$('nvmRecheck').disabled);
 }
 function navigateNvmRecovery(kind){
  if(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.closing||nvmPendingWrite(st.uid?.hex))return;
  if(kind==='archive'){toggleSettings(true);return;}
  if(kind==='recheck'){if(!$('nvmRecheck').disabled)void recheckNvmWithoutRestart();return;}
  if(window.ELMOS_GUIDED?.isOpen?.()&&window.ELMOS_GUIDED?.goToRecoveryStep?.(kind))return;
  const map={connection:0,afe:1,fit:3,dsp:4,output:5};if(kind in map)step(map[kind]);
 }
 function refreshUnitLabels(){
  const unit=pressureUnit(),lo=Number($('pmin').value),hi=Number($('pmax').value);
  document.querySelectorAll('[data-cal-unit]').forEach(el=>{el.textContent=unit});
  $('pointLoDisplay').textContent=Number.isFinite(lo)?lo+' '+unit:'—';
  $('pointHiDisplay').textContent=Number.isFinite(hi)?hi+' '+unit:'—';
  $('customUnitLabel').hidden=$('calUnit').value!=='custom';
  const note=$('calBipolarHint');
  if(note){
   const reference=Number.isFinite(lo)&&Number.isFinite(hi)&&hi>lo&&Number.isFinite(hi-lo)?ELMOS_GUIDED_PLAN.pressureReference(lo,hi,$('calUnit').value):null;
   note.hidden=!reference?.bipolar;
   note.textContent=reference?.bipolar?'Referenznullpunkt: 0 '+unit+' = '+Number(reference.zeroPercent.toFixed(4))+' % der Messspanne. DSP-Prüfung bei 0 '+unit+' empfohlen.':'';
  }
  renderCalPoints();renderCalibrationPlan();renderLiveOverview();
 }
 function step(n){
  const next=Math.max(0,Math.min(10,Number(n)));
  if(next!==8&&window.ELMOS_TEST_LOGGER?.isBusy()){
   show('flowMsg','Die Testaufzeichnung läuft. Bitte im Reiter «Test / Logging» zuerst beenden.','warn');
   $('flowMsg').hidden=false;return;
  }
  const blocked=workflowGate(next);
  if(blocked){show('flowMsg',blocked,'warn');$('flowMsg').hidden=false;renderFlowState();return}
  cancelIdleProfile();currentStep=next;document.title=next===10?'Sensorbrücken-Rechner · ELMOS E703.11':'ELMOS E703.11 – Kalibrierassistent';$('flowMsg').hidden=true;
  document.querySelectorAll('.panel').forEach(x=>x.hidden=Number(x.dataset.panel)!==next);
  document.querySelectorAll('[data-step]').forEach(button=>{
   const active=Number(button.dataset.step)===next;
   button.classList.toggle('active',active);
   if(active)button.setAttribute('aria-current','step');
   else button.removeAttribute('aria-current');
  });
  renderFlowState();if(next===5)expert.refreshOutputPreview();if(next===7||next===9||next===10)expert.refreshEEPROMViewer();draw();
  if(next===10)void openBridgeCalculatorRam();
  if(next===7)void openEepromViewerRam();
  if(!st.manualLivePause&&st.chip&&!window.ELMOS_TEST_LOGGER?.isBusy())startLive()
 }
 function invalidateCalculation(reason){
  if($('calDspProposal'))$('calDspProposal').hidden=true;
  dspRecoveryEvidence=null;
  st.calfit=null;st.calImage=null;st.calStaged=false;st.calVerified=false;st.calValidation=[];
  st.expertOutputPlan=null;st.outputOnlyPlan=null;
  $('calCoeffList').textContent='Noch nicht berechnet.';
  $('calVerifyList').textContent='Noch keine unabhängigen Prüfpunkte.';
  show('calFitMsg',reason||'Koeffizienten müssen neu berechnet werden.','warn');
  show('calRamMsg','Keine gültige RAM-Verifikation. Zuerst neu rechnen und ins RAM übertragen.','warn');
  show('calRamStageMsg','Keine aktuellen DSP-Koeffizienten im RAM bestätigt. Nach einer neuen Berechnung erneut übertragen.','warn');
  renderFlowState()
 }
 function handleReferenceChange(){
  if(st.points.lo||st.points.hi||st.calpoints.length)erasePoints();
  invalidateCalculation('Referenzbereich oder Einheit geändert. Bitte die Messpunkte neu aufnehmen.');
  const pmin=Number($('pmin').value),pmax=Number($('pmax').value);
  if(Number.isFinite(pmin)&&Number.isFinite(pmax)&&pmax>pmin){
   const m=Number.isFinite(pmax-pmin)?ELMOS_GUIDED_PLAN.pressureReference(pmin,pmax,$('calUnit').value).verificationPressure:null;
   if(Number.isFinite(m))for(const id of ['ptest','calVerifyPressure'])$(id).value=m;
  }
  for(let k=1;k<=8;k++)$('calExtra'+k+'Pressure').dataset.userEdited='';
  fillIntermediateReferences();refreshUnitLabels()
 }

 
 const erasePoints=()=>{
  clearNvmWriteFeedback();
  st.points={lo:null,hi:null};st.verify=null;st.calpoints=[];st.calfit=null;st.calImage=null;st.calStaged=false;st.calVerified=false;st.calValidation=[];
  st.expertOutputPlan=null;st.outputOnlyPlan=null;
  renderCalPoints();$('lowVal').textContent='Noch nicht erfasst';$('highVal').textContent='Noch nicht erfasst';$('hub').textContent='—';$('middle').textContent='—';$('usage').textContent='—';
  $('calCoeffList').textContent='Noch nicht berechnet.';$('calVerifyList').textContent='Noch keine unabhängigen Prüfpunkte.';
  show('calMsg','Messpunkte nach einer Änderung erneut aufnehmen.');renderCalPoints();renderFlowState()
 };

 const rawLine=s=>{debugAppend('usb',{direction:String(s).startsWith('TX ')?'TX':String(s).startsWith('RX ')?'RX':'other',message:String(s)});if(window.ELMOS_ARCHIVE?.active&&(st.calTask||st.writing||st.nvmWorking))window.ELMOS_ARCHIVE.trace(s);st.log.push(now()+'  '+s);if(st.log.length>500)st.log.shift();$('usbLog').textContent=st.log.slice(-90).join('\n')};

 // SSC Recovery shares this page's physical Web Serial connection. A modal
 // owns an exclusive raw-stream lease; the existing reader is never replaced.
 let recoveryLease=null,recoveryAcquiring=false,recoveryNeedsRefresh=false,stabilityReconnectHold=false;
 let recoveryManualRequest=null,recoveryRetryProof=null;
 const recoveryRetryAllowed=()=>!!($('sscRecoveryDialog')?.open&&recoveryRetryProof?.port===st.port&&recoveryRetryProof?.session===st.sessionIndex&&st.port&&!recoveryBlocked());
 const manualRecoveryAllowed=()=>!!($('sscRecoveryDialog')?.open&&recoveryManualRequest?.port===st.port&&recoveryManualRequest?.session===st.sessionIndex&&st.port);
 let programmerBusy=false;
 const recoveryBlocked=()=>recoveryLease||recoveryAcquiring;
 function recoveryBusy(){
  return st.closing||st.reinitRunning||st.startupRunning||st.magicRunning||st.powerCycleRunning||
   st.diagRunning||st.writing||st.nvmWorking||st.nvmAttempting||st.calTask||st.afeWriteActive||
   st.ramMeasurementStarting||st.bridgeReadBusy||usbConnectBusy||postConnectProfileBusy||
   newCalibrationBusy||autoReconnectBusy||owLabBusy||window.ELMOS_TEST_LOGGER?.isBusy()||
   window.ELMOS_GUIDED?.hasPendingOperation?.()||window.ELMOS_ARCHIVE?.active||
   st.calStaged||st.calpoints?.length||st.points?.lo||st.points?.hi;
 }


 // Firmware installation needs a closed physical port (bootloader changes baud
 // and may re-enumerate USB). The main page retains the exact granted object.
 // No sensor NVM operation is part of this installer.
 function programmerUsbFamily(port){
  const {usbVendorId:vid,usbProductId:pid}=port?.getInfo?.()||{};
  if(vid===0x303a&&pid===0x1001)return 'esp';
  if(([0x2341,0x2a03].includes(vid)&&[0x8036,0x0036].includes(pid))||
     (vid===0x1b4f&&[0x9203,0x9204,0x9205,0x9206].includes(pid)))return 'pro';
  return null;
 }
 function programmerPortFamily(port){
  if(port?.transport==='ble')return null;
  if(port===st.port&&st.adapterKind==='bridge'&&st.bridgeBoard==='ESP32-C3 SuperMini')return 'esp';
  if(port===st.port&&st.adapterKind==='bridge'&&st.bridgeBoard==='Arduino Pro Micro')return 'pro';
  return programmerUsbFamily(port);
 }
 function programmerAwaitingFirmware(){
  return !!(st.port&&!st.bridgeBoard&&st.adapterNoReply&&programmerUsbFamily(st.port));
 }
 function programmerEligibility(board){
  if(st.port?.transport==='ble')return 'Firmware-Update benötigt USB. Bluetooth zuerst trennen.';
  if(demoEnabled||!webSerialAvailable()||!uiReady)return 'Programmer benötigt Chrome/Edge, HTTPS und eine initialisierte Hardware-App.';
  if(programmerBusy||recoveryBlocked()||recoveryNeedsRefresh||recoveryBusy()||shouldConfirmPageLeave(st))
   return 'Zuerst laufende Vorgänge und ungesicherte Abgleichdaten abschliessen bzw. einen neuen Sensor starten.';
  if(!['esp','pro'].includes(board))return 'Unbekannter Programmer.';
  if(st.port&&programmerPortFamily(st.port)!==board)
   return 'Der offene USB-Port passt nicht zum gewählten Programmer. Bitte passenden Programmer wählen oder den anderen USB-Port trennen.';
  return '';
 }
 window.ELMOS_PROGRAMMER=Object.freeze({
  info:()=>({port:st.port,board:st.port?st.bridgeBoard:null,firmware:st.firmware,adapter:st.adapterKind,usbFamily:st.port?programmerPortFamily(st.port):null,awaitingFirmware:programmerAwaitingFirmware()}),
  eligibility:programmerEligibility,
  setViewOpen(open){
   programmerViewOpen=!!open;
   if(open)cancelAutoReconnect();
   renderOperationProgress();
   if(!open&&!programmerBusy&&!st.chip)scheduleAutoReconnect(1200);
  },
  async run({board,port,version,install,report}){
   const reason=programmerEligibility(board);if(reason)throw Error(reason);
   if(!port||(st.port&&st.port!==port))throw Error('USB-Port stimmt nicht mit der bestehenden Verbindung überein.');
   if(programmerPortFamily(port)!==board)throw Error('USB-Kennung passt nicht zum gewählten Programmer. Kein Flash-Schreiben.');
   programmerBusy=true;cancelAutoReconnect();clearTimeout(postConnectProfileTimer);
   const resumeLive=st.port?!st.manualLivePause:true;
   let released=false,installed=false;
   try{
    if(st.port){
     report('Live-Abfragen werden pausiert · COM-Port wird freigegeben',{phase:1});
     stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await st.cmdQueue;
     if(st.port!==port||st.responseWait||recoveryBusy()||shouldConfirmPageLeave(st))throw Error('USB-Zugriff nicht frei. Kein Firmware-Schreiben gestartet.');
     if(!await disconnect())throw Error('COM-Port konnte nicht freigegeben werden.');
    }
    released=true;
    report('Programmer-Firmware wird installiert',{phase:2});
    await install(port);
    installed=true;
    report('Firmware geschrieben · warte auf den ursprünglichen USB-Port',{phase:3});
    // Only use the exact previously granted runtime port. Never guess a
    // different device from VID/PID when two identical boards are attached.
    // Wait briefly for USB enumeration; perform at most one handshake.
    for(let i=0;i<6;i++){
     await sleep(i===0?1000:500);
     const ports=await navigator.serial.getPorts();
     if(!ports.includes(port))continue;
     if(port.readable||port.writable)continue;
     $('adapterType').value='bridge';
     report('Verbindung zum ursprünglichen Programmer wird aufgebaut',{phase:4});
     programmerProgressReporter=report;
     try{await connect(port)}catch(error){logging('Programmer Rückverbindung: '+error.message)}
     finally{programmerProgressReporter=null;}
     if(st.port===port&&st.readerAlive&&!st.adapterNoReply&&st.bridgeBoard===(board==='esp'?'ESP32-C3 SuperMini':'Arduino Pro Micro')){
      report('USB verbunden · Firmware-Version wird gelesen',{phase:5});
      let response;
      try{response=await exchange('.VERSION',2500);}
      catch(error){
       logging('Programmer Versionsabfrage nach Neustart: '+error.message);
       if(st.port===port)await disconnect();
       break;
      }
      const actual=response.match(/\bv(\d+\.\d+(?:\.\d+)?)\b/i)?.[1];
      if(actual!==version)throw Error('Firmware geschrieben, aber Versionsprüfung fehlgeschlagen: '+(actual||response.trim().slice(0,100)));
      report('Firmware v'+actual+' bestätigt · USB verbunden'+(st.chip?' · Sensor erkannt':' · Sensor nicht erkannt'),{phase:5,complete:true});
      return {connected:true,version:actual};
     }
     if(st.port===port)await disconnect();
     break; // No repeated open/close cycle after a failed firmware handshake.
    }
    return {connected:false,version};
   }finally{
    programmerBusy=false;
    programmerProgressReporter=null;
    if(st.port&&st.chip&&resumeLive&&!st.closing)startLive();
    if(st.port&&!resumeLive)st.manualLivePause=true;
    // No automatic probing of another device on failure or after flashing.
    if(released&&!st.port){autoReconnectSuppressed=true;cancelAutoReconnect();}
    if(!installed&&released)logging('Programmer: Installation nicht bestätigt; kein automatischer Sensorzugriff.');
    renderStatus();
   }
  }
 });

 function recoveryEligibility(){
  if(st.port?.transport==='ble')return 'Sensor-Recovery benötigt USB.';
  const deny=(code,message)=>({allowed:false,code,message});
  if(demoEnabled)return deny('demo','SSC Recovery ist im Demo-Modus nicht verfügbar.');
  if(hasUnresolvedNvmJournal())return deny('journal','Offenes NVM-Schreibjournal. Zuerst lesend klären.');
  if(st.nvmArmUnsafePort&&st.nvmArmUnsafePort===st.port)return deny('arm','NVM-Sperre nicht bestätigt. Programmer neu starten.');
  if(!st.port||!st.readerAlive)return deny('no-usb','ESP32-C3 SuperMini zuerst mit dem Kalibrierassistenten verbinden.');
  if(st.adapterKind!=='bridge'||st.bridgeBoard==='Arduino Pro Micro')return deny('unsupported','SSC Recovery wird aktuell nur mit ESP32-C3 SuperMini unterstützt, nicht mit SSP3 oder Pro Micro.');
  if(programmerBusy||recoveryBlocked())return deny('busy','Recovery oder Programmer-Vorgang läuft bereits.');
  if(recoveryNeedsRefresh&&!(recoveryRetryAllowed()))return deny('refresh','Recovery beendet. Zur Aufgabenauswahl zurückkehren, um den Sensor erneut zu identifizieren.');
  if((st.chip||st.readOnlySensor)&&!(manualRecoveryAllowed()))return deny('communicating','Sensor antwortet momentan. Bei instabiler Verbindung oben «Instabile Verbindung für Recovery freigeben» wählen.');
  if(autoReconnectBusy)return deny('auto-draining','Letzter Auto-Connect-Versuch wird abgeschlossen. Weitere Versuche sind pausiert.');
  if(recoveryBusy())return deny('busy','Laufender Sensorvorgang oder ungesicherte Abgleichdaten. Zuerst abschliessen.');
  if(st.adapterNoReply||st.bridgeBoard!=='ESP32-C3 SuperMini')return deny('adapter','ESP32-USB-Kommunikation noch nicht bestätigt. Programmer prüfen.');
  if(debugTrace.bridgeInfo?.capabilities?.includes('SMART_RECOVERY_V1')&&(!st.sensorPowerEnabled||!st.bridgeSinglePin||st.iface!=='plc'))return deny('power','Smart Recovery benötigt GPIO4, PLC und freigegebenen GPIO10-Lastschalter.');
  if(!debugTrace.bridgeInfo?.capabilities?.includes('RECOVERY_R5_EXPLICIT'))return deny('firmware','Kompatible Kombi-Firmware mit R5-Recovery auf dem ESP32 installieren.');
  return {allowed:true,smartRecovery:debugTrace.bridgeInfo?.capabilities?.includes('SMART_RECOVERY_V1')===true,code:'ready',message:(recoveryRetryAllowed())?'Vorherige Suche ohne Reparatur beendet. Erneute Suche möglich; Auto-Connect bleibt pausiert.':manualRecoveryAllowed()?'Manuelle Recovery freigegeben · Live-Abfragen pausiert. Zuerst wird ausschliesslich gesucht und gelesen.':'ESP32-C3 verbunden · SSC nicht erreichbar. Recovery kann gestartet werden.'};
 }

 async function acquireRecoveryPort(){
  const eligibility=recoveryEligibility();if(!eligibility.allowed)throw Error(eligibility.message);
  if(recoveryBlocked())throw Error('Recovery besitzt bereits den USB-Zugriff.');
  if(demoEnabled)throw Error('Recovery ist im Demo-Modus nicht verfügbar.');
  if(st.bridgeBoard==='Arduino Pro Micro')throw Error('SSC Recovery benötigt den ESP32-C3 SuperMini mit Kombi-Firmware v0.20 oder neuer.');
  if(!st.port||!st.readerAlive||st.adapterKind!=='bridge')throw Error('Zuerst ESP32-C3 mit dem Kalibrierassistenten verbinden. Der bereits gewählte Port wird danach übernommen.');
  if(recoveryBusy())throw Error('Zuerst laufende Messungen, Archiv oder Abgleich abschliessen. Keine ungesicherten Messpunkte verwerfen.');
  const physical=st.port;
  const manualOverride=manualRecoveryAllowed();
  recoveryAcquiring=true;window.ELMOS_ONEWIRE_LAB_ACTIVE=true;cancelAutoReconnect();clearTimeout(postConnectProfileTimer);
  try{
   stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await st.cmdQueue;
   if(st.port!==physical||!st.readerAlive||st.responseWait||recoveryBusy())throw Error('USB-Zugriff nicht frei; Recovery nicht gestartet.');
   if(st.chip||st.readOnlySensor){
    if(!manualOverride||!manualRecoveryAllowed())throw Error('Sensor antwortet momentan. Instabile Verbindung ausdrücklich freigeben.');
    // Drain transport before invalidating any sensor or write proof. No NVM write here.
    if(st.chip)markSensorUnavailable('Manuelle Recovery für instabile Verbindung angefordert');
    Object.assign(st,{chip:false,uid:null,readOnlySensor:null,nvmBackup:null,nvmBackupVerified:false,nvmBackupProof:null,liveUserIdProof:null,calibrationPreflight:null,plcAddressVerified:false,bridgeColdStart:null,bridgeV2BlankStart:null,bridgeV2I2cStart:null,calImage:null,calStaged:false,calVerified:false,nvmDone:false});
    recoveryNeedsRefresh=true;cancelAutoReconnect();renderStatus();
   }
   const smart=debugTrace.bridgeInfo?.capabilities?.includes('SMART_RECOVERY_V1')===true;
   const lease={physical,smart,controller:null,entered:false,repairSent:false,exit:false,tail:'',released:false,rxError:false,cancelSent:false,searchEnd:false,ackPending:false,recordMode:debugTrace.bridgeInfo?.capabilities?.includes('R5_RECORDS_CRC_V1')===true,recordVerifier:createR5RecordVerifier(smart?79:71),paced:debugTrace.bridgeInfo?.capabilities?.includes('R5_PACED_USB_V1')===true};
   const readable=new ReadableStream({start(controller){lease.controller=controller},cancel(){lease.controller=null}});
   const writable=new WritableStream({async write(bytes){
    if(recoveryLease!==lease||st.port!==physical||!st.readerAlive||!physical.writable)throw Error('Recovery-USB-Verbindung verloren');
    const command=new TextDecoder().decode(bytes).trim();
    // Firmware cancelCheck consumes a single ! between search trials.
    // Never allow cancellation during an explicit repair or after exit.
    if(/^R5_ACK /.test(command)){
     if(!lease.recordMode||!lease.paced||!lease.entered||lease.repairSent||lease.cancelSent||lease.exit||!lease.recordVerifier.hasAck(command))throw Error('CRC-Schrittbestätigung nicht freigegeben.');
     if(lease.searchEnd)return;
     const writer=physical.writable.getWriter();try{await writer.write(bytes)}finally{writer.releaseLock()}return;
    }
    if(lease.recordMode&&(command==='+'||command.startsWith('REPAIR ')))throw Error('R5-CRC-Protokoll: nur Diagnose, kein Legacy-ACK oder Reparatur.');
    if(command==='+'){
     // A stale ACK after terminal END must not poison the WritableStream.
     if(lease.paced&&lease.entered&&lease.searchEnd&&!lease.repairSent&&!lease.exit)return;
     if(!lease.paced||!lease.entered||lease.repairSent||lease.cancelSent||lease.searchEnd||lease.exit||!lease.ackPending)throw Error('R5-Schrittbestätigung nicht freigegeben.');
     lease.ackPending=false;const writer=physical.writable.getWriter();try{await writer.write(new Uint8Array([43]))}finally{writer.releaseLock()}return;
    }
    if(command==='!'){
     if(lease.entered&&lease.searchEnd&&!lease.repairSent&&!lease.exit)return;
     if(!lease.entered||lease.repairSent||lease.exit||lease.cancelSent)throw Error('Suchabbruch nicht freigegeben.');
     lease.cancelSent=true;
     const writer=physical.writable.getWriter();try{await writer.write(new Uint8Array([33]))}finally{writer.releaseLock()}
     return;
    }
    if(!/^(VERSION|RECOVERY START|RECOVERY SMART|REPAIR PLAN|REPAIR [0-9A-F]{12} [0-9A-F]{4}|RECOVERY EXIT)$/.test(command))throw Error('Recovery-Befehl nicht freigegeben');
    if(lease.cancelSent&&command!=='RECOVERY EXIT')throw Error('Recovery-Suche abgebrochen. Keine weitere Suche oder Reparatur erlaubt.');
    if(lease.cancelSent&&command==='RECOVERY EXIT'&&!lease.searchEnd)throw Error('Firmware-Suchende nicht bestätigt. USB bleibt gesperrt.');
    if(command==='RECOVERY SMART'&&(!lease.smart||!lease.recordMode||!lease.paced||!st.sensorPowerEnabled||!st.bridgeSinglePin||st.iface!=='plc'))throw Error('Smart Recovery nicht freigegeben.');
    if(command==='RECOVERY START'||command==='RECOVERY SMART'){
     lease.recordVerifier=createR5RecordVerifier(command==='RECOVERY SMART'?79:71);
     if(st.chip||st.readOnlySensor)throw Error('Kommunikation bereits aufgebaut – keine Recovery nötig.');
     lease.entered=true;recoveryRetryProof=null;
    }
    if(/^REPAIR [0-9A-F]{12} [0-9A-F]{4}$/.test(command)){
     if(hasUnresolvedNvmJournal()||command.split(' ')[1]===smartR5ReferenceUid)throw Error('Reparatur gesperrt: offenes NVM-Journal oder Referenzsensor.');
     lease.repairSent=true;recoveryRetryProof=null;
    }
    const writer=physical.writable.getWriter();try{await writer.write(bytes)}finally{writer.releaseLock()}
   }});
   recoveryLease=lease;recoveryAcquiring=false;
   logging('SSC Recovery: bestehender USB-Port exklusiv übernommen; Live-Abfragen pausiert.');
   show('connMsg','SSC Recovery läuft am bestehenden USB-Anschluss.','warn');
   const adapterVersionRaw=debugTrace.versionReply?.raw||null;
   return {readable,writable,context:{smartRecovery:lease.smart,recordMode:lease.recordMode,paced:lease.paced,adapterVersionRaw,adapterVersion:adapterVersionRaw?.match(/\bv(\d+(?:\.\d+)+)\b/)?.[1]||null,searchEnded:()=>lease.searchEnd},async open(){},async close(){
    if(recoveryLease!==lease)return;
    if(lease.entered&&!lease.exit)throw Error('Recovery-Modus nicht bestätigt beendet. USB bleibt gesperrt; Diagnose exportieren.');
    recoveryLease=null;lease.released=true;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;
    if(lease.entered)recoveryRetryProof=lease.exit&&!lease.repairSent?{port:physical,session:st.sessionIndex}:null;
    // All prior chip data and write proofs are stale after experimental resets.
    if(lease.entered){
     recoveryNeedsRefresh=true;
     if(lease.cancelSent){sensorSearchStopSession=st.sessionIndex;stabilityReconnectHold=true;autoReconnectSuppressed=true;}
     if(st.chip)markSensorUnavailable('SSC Recovery abgeschlossen; erneute Identifikation erforderlich.');
     Object.assign(st,{chip:false,uid:null,readOnlySensor:null,nvmBackup:null,nvmBackupVerified:false,nvmBackupProof:null,calibrationPreflight:null,bridgeColdStart:null,bridgeV2BlankStart:null,bridgeV2I2cStart:null,calImage:null,calStaged:false,calVerified:false,nvmDone:false,plcAddressVerified:false});
     cancelAutoReconnect();renderStatus();show('connMsg','Recovery beendet. USB bleibt verbunden; Sensor wird nach Schliessen neu geprüft.','success');
    }else if(st.chip&&!st.manualLivePause)startLive();
   }};
  }catch(e){recoveryAcquiring=false;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;if(st.chip&&!st.manualLivePause)startLive();throw e;}
 }
 function stabilityEligibility(){
  if(demoEnabled||!st.port||!st.readerAlive||!st.programmerConfirmed)return 'Zuerst den ESP32 im Kalibrator verbinden.';
  if(st.bridgeBoard!=='ESP32-C3 SuperMini'||st.iface!=='plc')return 'Die Stabilitätsanalyse benötigt einen ESP32 im One-Wire-Modus.';
  if(!debugTrace.bridgeInfo?.capabilities?.includes('PLC_STABILITY_DIAG_V1'))return 'Diese Firmware verwendet PLC Diagnostic Lab V3. Über Verbindung / Diagnose → PLC Diagnostic Lab V3 öffnen; kein Downgrade erforderlich.';
  if(programmerBusy||recoveryBlocked()||recoveryNeedsRefresh||recoveryBusy()||shouldConfirmPageLeave(st))return 'Laufenden Vorgang oder ungesicherte Kalibrierung zuerst abschliessen.';
  return '';
 }
 async function acquireStabilityPort(){
  const reason=stabilityEligibility();if(reason)throw Error(reason);
  const physical=st.port,session=st.sessionIndex;
  const io=st.bridgeSinglePin?'GPIO4':'SPLIT',coldAllowed=!!st.sensorPowerEnabled;
  recoveryAcquiring=true;window.ELMOS_ONEWIRE_LAB_ACTIVE=true;cancelAutoReconnect();clearTimeout(postConnectProfileTimer);
  try{
   stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await st.cmdQueue;
   if(st.port!==physical||st.sessionIndex!==session||!st.readerAlive||st.responseWait||recoveryBusy()||shouldConfirmPageLeave(st))throw Error('Diagnosezugriff nicht frei.');
   const lease={kind:'stability',physical,controller:null,entered:false,exit:false,tail:'',released:false,rxError:false};
   const readable=new ReadableStream({start(c){lease.controller=c},cancel(){lease.controller=null}});
   const writable=new WritableStream({async write(bytes){
    if(recoveryLease!==lease||st.port!==physical||st.sessionIndex!==session||!st.readerAlive||!physical.writable)throw Error('Diagnoseverbindung verloren.');
    const command=new TextDecoder().decode(bytes).trim();
    const allowed=/^(?:\.VERSION|BRIDGE_INFO|DIAG (?:FIND|FAULT|PROBE|END|SAMPLE|DUMP \d{1,4}|RUN (?:IDLE|ADC|I50|I100|I250|I500|I1000|G500|G1000|G3500|G7000|LIVE))|!)$/.test(command);
    if(!allowed&&command!=='DIAG BEGIN '+io&&!(coldAllowed&&/^DIAG COLD (NORMAL|ADAPTIVE)$/.test(command)))throw Error('Diagnosebefehl nicht freigegeben.');
    if(command==='DIAG BEGIN '+io){lease.entered=true;lease.exit=false;lease.tail='';}
    const w=physical.writable.getWriter();try{await w.write(bytes)}finally{w.releaseLock()}
   }});
   recoveryLease=lease;recoveryAcquiring=false;
   logging('PLC-Diagnose: vorhandene USB-Sitzung exklusiv übernommen; Live-Messung pausiert.');
   return {readable,writable,io,coldAllowed,info:physical.getInfo?.()||{},async close(){
    if(recoveryLease!==lease)return;
    if(lease.entered&&!lease.exit&&!lease.rxError)throw Error('Diagnoseende nicht bestätigt. USB bleibt sicher gesperrt; Protokoll exportieren.');
    recoveryLease=null;lease.released=true;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;
    if(lease.entered){
     // Firmware DIAG BEGIN revokes the prior cold-start authorization.
     // Invalidate the stale browser proof even for a successful read-only run.
     stabilityReconnectHold=true;cancelAutoReconnect();
     if(st.chip)markSensorUnavailable('PLC-Diagnose beendet; Sensorfreigabe erneut prüfen.');
     Object.assign(st,{chip:false,uid:null,readOnlySensor:null,plcAddressVerified:false,bridgeColdStart:null,bridgeV2BlankStart:null,bridgeV2I2cStart:null,nvmBackup:null,nvmBackupVerified:false,nvmBackupProof:null,calibrationPreflight:null,calStaged:false,calVerified:false,calImage:null,nvmDone:false});
     cancelAutoReconnect();renderStatus();
     show('connMsg','PLC-Diagnose beendet. USB bleibt verbunden. Bericht exportieren; bei Bedarf Sensor am selben Anschluss neu initialisieren.','success');
    }else if(st.chip&&!st.manualLivePause)startLive();
   }};
  }catch(e){recoveryAcquiring=false;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;if(st.chip&&!st.manualLivePause)startLive();throw e;}
 }
 function openStability(){
  const reason=stabilityEligibility();if(reason){alert(reason);return;}
  let dialog=$('plcStabilityDialog');
  if(!dialog){
   dialog=document.createElement('dialog');dialog.id='plcStabilityDialog';dialog.style.cssText='width:min(1100px,96vw);max-width:96vw;height:92vh;max-height:92vh;padding:0;border:1px solid var(--line,#8497a6);border-radius:12px;overflow:hidden;background:var(--panel,#fff)';
   dialog.innerHTML='<div style="display:flex;justify-content:flex-end;padding:8px 12px"><button type="button" id="plcStabilityClose">Zurück zum Kalibrator</button></div><iframe title="PLC-Stabilitätsanalyse" src="one-wire-stability.html?embedded=1&v=0.7.323" style="display:block;width:100%;height:calc(100% - 54px);border:0"></iframe>';
   document.body.append(dialog);
   const close=()=>{if(recoveryBlocked()){alert('Diagnose läuft noch oder das Ende ist nicht bestätigt. Zuerst Bericht sichern und Diagnose abschliessen.');return;}dialog.close();if(!stabilityReconnectHold&&!autoReconnectSuppressed&&!st.chip)scheduleAutoReconnect();};
   $('plcStabilityClose').addEventListener('click',close);
   dialog.addEventListener('cancel',e=>{e.preventDefault();close()});
  }
  cancelAutoReconnect();if(!dialog.open)dialog.showModal();
 }
 window.ELMOS_PLC_STABILITY=Object.freeze({acquire:acquireStabilityPort,eligibility:stabilityEligibility,settings:()=>({coldAllowed:!!st.sensorPowerEnabled,firmware:debugTrace.versionReply?.raw||''})});
 document.addEventListener('click',e=>{if(e.target.closest?.('[data-plc-stability]')){e.preventDefault();toggleSettings(false);openStability();}});


 // Embedded communication logger: exclusive lease of the existing USB session.
 function signalLoggerEligibility(){
  if(demoEnabled||!st.port||!st.readerAlive||!st.programmerConfirmed)return 'Zuerst ESP32-C3 im Kalibrator über USB verbinden.';
  if(st.port.transport==='ble')return 'Die Firmware unterstützt den Kommunikationslogger nur über USB.';
  if(st.bridgeBoard!=='ESP32-C3 SuperMini'||st.iface!=='plc'||!st.bridgeSinglePin)return 'ESP32-C3 im PLC-/1-Wire-GPIO4-Modus verbinden.';
  if(!debugTrace.bridgeInfo?.capabilities?.includes('PLC_HANDSHAKE_TRACE_V3'))return 'Logger benötigt die kompatible Firmware V0.41.3.';
  if(!st.sensorPowerEnabled)return 'Sensor-Neustart über den Programmer muss am Prüfplatz freigegeben sein.';
  if(programmerBusy||recoveryBlocked()||recoveryNeedsRefresh||recoveryBusy()||shouldConfirmPageLeave(st))return 'Laufenden Vorgang oder ungesicherte Kalibrierung zuerst abschliessen.';
  return '';
 }
 async function acquireSignalLoggerPort(){
  const reason=signalLoggerEligibility();if(reason)throw Error(reason);
  const physical=st.port,session=st.sessionIndex,wasLive=st.live;
  recoveryAcquiring=true;window.ELMOS_ONEWIRE_LAB_ACTIVE=true;cancelAutoReconnect();clearTimeout(postConnectProfileTimer);
  try{
   stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await st.cmdQueue;
   if(st.port!==physical||st.sessionIndex!==session||!st.readerAlive||st.responseWait||recoveryBusy()||shouldConfirmPageLeave(st))throw Error('Diagnosezugriff nicht frei.');
   const lease={kind:'signal-logger',physical,controller:null,tail:'',entered:false,exit:false,rxError:false,pending:false,headerSafe:false,endSeen:false,failed:false};
   const readable=new ReadableStream({start(c){lease.controller=c},cancel(){lease.controller=null}});
   const writable=new WritableStream({async write(bytes){
    if(recoveryLease!==lease||st.port!==physical||st.sessionIndex!==session||!st.readerAlive||!physical.writable||lease.pending||lease.failed)throw Error('Logger-USB-Sitzung nicht sicher verfügbar.');
    const command=new TextDecoder().decode(bytes);
    if(!/^(?:\.VERSION|BRIDGE_INFO|PLC LAB HS INFO|PLC LAB HS RUN [02])\r$/.test(command))throw Error('Logger-Befehl nicht freigegeben.');
    const run=/^PLC LAB HS RUN ([02])\r$/.exec(command);
    lease.pending=true;lease.tail='';lease.headerSafe=false;lease.endSeen=false;lease.runMode=run?Number(run[1]):null;
    if(run){lease.entered=true;lease.exit=false;}
    try{const w=physical.writable.getWriter();try{await w.write(bytes)}finally{w.releaseLock()}}catch(e){lease.failed=true;throw e}
   }});
   recoveryLease=lease;recoveryAcquiring=false;
   logging('Kommunikationslogger: vorhandene USB-Sitzung exklusiv übernommen; Live-Abfragen pausiert.');
   return {readable,writable,async close(){
    if(recoveryLease!==lease)return;
    if(lease.pending||lease.failed||lease.rxError||(lease.entered&&!lease.exit)){
     stabilityReconnectHold=true;cancelAutoReconnect();
     show('connMsg','Logger-Ende nicht sicher bestätigt. Bericht exportieren, ESP32 neu starten und Kalibrator neu laden. USB bleibt bis dahin gesperrt.','error');
     throw Error('Logger-Ende nicht bestätigt. Bericht exportieren, ESP32 neu starten und Kalibrator neu laden.');
    }
    recoveryLease=null;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;
    if(lease.entered){
     stabilityReconnectHold=true;cancelAutoReconnect();
     if(st.chip)markSensorUnavailable('Kommunikationslogger beendet; Sensorfreigabe neu prüfen.');
     Object.assign(st,{chip:false,uid:null,readOnlySensor:null,plcAddressVerified:false,bridgeColdStart:null,bridgeV2BlankStart:null,bridgeV2I2cStart:null,nvmBackup:null,nvmBackupVerified:false,nvmBackupProof:null,liveUserIdProof:null,calibrationPreflight:null,calStaged:false,calVerified:false,calImage:null,nvmDone:false});
     cancelAutoReconnect();renderStatus();show('connMsg','Kommunikationslogger beendet. USB bleibt verbunden. Sensor am selben Anschluss neu initialisieren.','success');
    }else if(wasLive&&st.chip&&!st.manualLivePause)startLive();
   }};
  }catch(e){recoveryAcquiring=false;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;if(wasLive&&st.chip&&!st.manualLivePause)startLive();throw e}
 }
 function signalLoggerLine(l,line){
  if(!l.pending)return;
  if(l.runMode!==null){
   if(line.startsWith('# HS MODE=')){const f=Object.fromEntries([...line.matchAll(/([A-Z_0-9]+)=([^\s]+)/g)].map(m=>[m[1],m[2]]));l.headerSafe=Number(f.MODE)===l.runMode&&f.RESTORED==='1'&&f.CLEANUP==='ESP_OK'&&f.NVM_WRITES==='0';}
   if(line==='# HS END')l.endSeen=true;
   if(line.includes('HS_REBOOT_REQUIRED'))l.failed=true;
  }
  if(line===':'){
   l.pending=false;
   if(l.runMode!==null){l.exit=l.headerSafe&&l.endSeen&&!l.failed;if(!l.exit)l.failed=true;}
  }
 }
 function openSignalLogger(importReport=null){
  // Opening/importing captures is possible without hardware; acquisition checks eligibility.
  let dialog=$('plcSignalLoggerDialog');
  if(!dialog){
   dialog=document.createElement('dialog');dialog.id='plcSignalLoggerDialog';dialog.style.cssText='width:min(1500px,98vw);max-width:98vw;height:94vh;max-height:94vh;padding:0;border:1px solid var(--line,#8497a6);border-radius:12px;overflow:hidden;background:var(--paper,#fff);color:var(--ink)';
   dialog.innerHTML='<div style="display:flex;gap:8px;align-items:center;justify-content:flex-end;padding:8px 12px;flex-wrap:wrap"><span style="margin-right:auto;font-weight:600">Kommunikationslogger · vorhandene USB-Verbindung</span><button type="button" id="plcSignalLoggerReinit">Sensor neu initialisieren &amp; zurück</button><button type="button" id="plcSignalLoggerClose">Zurück zum Kalibrator</button></div><iframe id="plcSignalLoggerFrame" title="Kommunikationslogger" src="plc-signal-logger.html?embedded=1&amp;v=1.7.0" style="display:block;width:100%;height:calc(100% - 60px);border:0"></iframe>';
   document.body.append(dialog);
   const close=async(reinit)=>{
    if(recoveryBlocked()||$('plcSignalLoggerFrame')?.contentWindow?.ELMOS_LOGGER_BUSY?.()){alert('Aufzeichnung läuft oder USB-Ende nicht bestätigt. Bei einem Sicherheitsstopp Bericht exportieren, ESP32 neu starten und Kalibrator neu laden.');return;}
    dialog.close();
    if(reinit&&st.port&&st.readerAlive&&st.port.transport!=='ble'&&!st.chip&&stabilityReconnectHold)await reinitializeSensorOperation();
    else if(st.chip&&!st.manualLivePause)startLive();
    else if(!stabilityReconnectHold&&!st.chip)scheduleAutoReconnect();
    renderStatus();
   };
   $('plcSignalLoggerClose').addEventListener('click',()=>void close(false));
   $('plcSignalLoggerReinit').addEventListener('click',()=>void close(true));
   dialog.addEventListener('cancel',e=>{e.preventDefault();void close(false)});
  }
  cancelAutoReconnect();if(!dialog.open)dialog.showModal();
  if(importReport){const iframe=$('plcSignalLoggerFrame');const load=()=>{try{iframe.contentWindow.ELMOS_LOGGER_IMPORT?.(importReport)}catch(e){alert('Signalimport fehlgeschlagen: '+e.message)}};if(iframe.contentWindow?.ELMOS_LOGGER_IMPORT)load();else iframe.addEventListener('load',load,{once:true});}
 }
 window.ELMOS_PLC_SIGNAL_LOGGER=Object.freeze({acquire:acquireSignalLoggerPort,eligibility:signalLoggerEligibility,open:openSignalLogger});
 document.addEventListener('click',e=>{if(e.target.closest?.('[data-plc-signal-logger]')){e.preventDefault();openSignalLogger();}});
 // Guided USB troubleshooter: exclusive, bounded, read-only/volatile commands.
 function smartBannerSupported(){
  return !st.nvmArmUnsafePort&&!demoEnabled&&!!st.port&&st.readerAlive&&st.programmerConfirmed&&!st.adapterNoReply&&st.port.transport!=='ble'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&st.iface==='plc'&&st.bridgeSinglePin&&(/\bv0\.41(?:\.(?:[34569]|10|11))?\b(?!\.)/.test(debugTrace.versionReply?.raw||'')||(!!(debugTrace.bridgeInfo?.capabilities?.includes('R5_RECORDS_CRC_V1')&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_RX_DIAG')&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_GPIO4_IO'))));
 }
 async function smartPauseForOpen(){
  // Opening the wizard reserves the UI, not the hardware. An in-flight
  // background probe may finish; no additional probe is scheduled.
  cancelAutoReconnect();
  const pending=autoReconnectPromise;
  renderStatus();
  if(pending)await pending.catch(()=>{});
  return smartEligibility();
 }
 let smartR5ReferenceUid=null,smartR5AutoSearch=null;
 function smartR5Eligibility(){
  if(sensorSearchStopped())return 'Sensor-Suche gestoppt. Manuell neu initialisieren.';
  if(hasUnresolvedNvmJournal())return 'Offener NVM-Schreibzustand: zuerst lesend klären. Kein R5-Neustart.';
  if(st.nvmArmUnsafePort&&st.nvmArmUnsafePort===st.port)return 'NVM-Sperre unklar. ESP32 neu starten und USB neu verbinden.';
  if(!st.sensorPowerEnabled||!st.bridgeSinglePin||st.iface!=='plc')return 'R5 benötigt freigegebenen GPIO10-Lastschalter und PLC/GPIO4.';
  if(shouldConfirmPageLeave(st))return 'Aktiven Abgleich zuerst sicher speichern.';
  const result=recoveryEligibility();
  return result.allowed?'':result.message;
 }
 function smartOpenR5(referenceUid,autoSearch=false){
  const reason=smartR5Eligibility();if(reason)throw Error(reason);
  if(!$('smartTroubleshooterDialog')?.open)throw Error('Geführte Problemlösung nicht geöffnet.');
  smartR5ReferenceUid=/^002[0-7][0-9A-F]{8}$/.test(referenceUid||'')?referenceUid:null;
  // Reserve the recovery UI before the smart dialog closes. Both leases
  // remain mutually exclusive; closing never reconnects the physical port.
  openSscRecovery();
  if(!$('sscRecoveryDialog')?.open){smartR5ReferenceUid=null;throw Error('R5-Ansicht konnte nicht geöffnet werden.');}
  if(autoSearch===true){
   const frame=$('sscRecoveryFrame');
   smartR5AutoSearch={port:st.port,session:st.sessionIndex,expires:Date.now()+30000};
   frame.src='recovery.html?embedded=1&v=0.7.497-smart-recovery-smart-auto';
  }
  $('smartTroubleshooterDialog').close();
  return true;
 }
 function consumeSmartAutoSearch(){
  const proof=smartR5AutoSearch;smartR5AutoSearch=null;
  return !!(proof&&proof.port===st.port&&proof.session===st.sessionIndex&&Date.now()<=proof.expires&&$('sscRecoveryDialog')?.open&&!$('smartTroubleshooterDialog')?.open&&!smartR5Eligibility());
 }
 function smartResumeAfterClose(){
  renderStatus();
  if(!st.chip&&!st.readOnlySensor&&!recoveryBlocked())scheduleAutoReconnect();
 }
 function smartEligibility(){
  if(hasUnresolvedNvmJournal())return 'Offener NVM-Schreibzustand: zuerst lesend klären. Keine Diagnose mit Sensor-Neustart.';
  if(st.adapterNoReply)return 'Programmer antwortet nicht. Zuerst USB-Verbindung wiederherstellen.';
  if(st.nvmArmUnsafePort&&st.nvmArmUnsafePort===st.port)return 'NVM-Sperre nicht bestätigt. ESP32 neu starten und USB neu verbinden.';
  if(demoEnabled||!st.port||!st.readerAlive||!st.programmerConfirmed||st.port.transport==='ble'||st.bridgeBoard!=='ESP32-C3 SuperMini'||st.iface!=='plc'||!st.bridgeSinglePin)return 'ESP32-C3 zuerst über USB im PLC/GPIO4-Modus verbinden.';
  if(!(/\bv0\.41(?:\.(?:[34569]|10|11))?\b(?!\.)/.test(debugTrace.versionReply?.raw||'')||(!!(debugTrace.bridgeInfo?.capabilities?.includes('R5_RECORDS_CRC_V1')&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_RX_DIAG')&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_GPIO4_IO')))))return 'Beta: ESP32-Firmware v0.41 (Standard), v0.41.3 (GPIO4-Diagnose) oder v0.41.4/v0.41.5/v0.41.6/v0.41.9/v0.41.10/v0.41.11 (R5/Performance-Test).';
  if(programmerBusy||recoveryBlocked()||recoveryNeedsRefresh||recoveryBusy()||shouldConfirmPageLeave(st))return 'Laufenden Vorgang oder ungesicherte Kalibrierung zuerst abschliessen.';
  return '';
 }
 async function acquireSmartTroubleshooter({reference=false}={}){
  const reason=smartEligibility();if(reason)throw Error(reason);
  const physical=st.port,session=st.sessionIndex,coldAllowed=!!st.sensorPowerEnabled,wasLive=st.live;
  const context={firmware:debugTrace.versionReply?.raw||'',capabilities:debugTrace.bridgeInfo?.capabilities||[],usb:physical.getInfo?.()||{},coldAllowed,priorAttempts:JSON.parse(JSON.stringify(st.bridgePlcAttempts||[])),priorErrors:sessionSnapshot(),appVersion:document.body.dataset.appVersion,environment:{platform:navigator.platform,userAgent:navigator.userAgent},physicalVddVerified:false};
  recoveryAcquiring=true;window.ELMOS_ONEWIRE_LAB_ACTIVE=true;cancelAutoReconnect();clearTimeout(postConnectProfileTimer);
  try{
   stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await st.cmdQueue;
   if(st.port!==physical||st.sessionIndex!==session||!st.readerAlive||st.responseWait||recoveryBusy()||shouldConfirmPageLeave(st))throw Error('Diagnosezugriff nicht frei.');
   const lease={kind:'smart-troubleshooter',physical,controller:null,tail:'',pending:false,failed:false,entered:false,rxError:false,referenceOnly:reference===true};
   const readable=new ReadableStream({start(c){lease.controller=c},cancel(){lease.controller=null}});
   const writable=new WritableStream({async write(bytes){
    if(recoveryLease!==lease||st.port!==physical||st.sessionIndex!==session||!st.readerAlive||lease.pending||lease.failed||!physical.writable)throw Error('USB-Diagnose nicht synchron.');
    const cmd=new TextDecoder().decode(bytes);
    // Independent host-side interlock. The reference phase never accepts PLC START,
    // PLC ACCESS, recovery, raw write frames or NVM read/write operations.
    const referenceFrame=[0x6C,0x7C].some(slave=>[0x38,0x52,0x50].some(reg=>cmd===PROTOCOL.plcRead(reg,1,slave)+'\r'));
    if(lease.referenceOnly&&!(referenceFrame||/^(?:\.VERSION|BRIDGE_INFO|BRIDGE_PING|NVM DISARM|PLC RX DIAG|PLC_BAUD (?:25000|100000))\r$/.test(cmd)))throw Error('Referenzsensor: ausschliesslich Lesezugriff erlaubt.');
    const targetRead=!lease.referenceOnly&&[0x6C,0x7C].some(slave=>[...window.ELMOS_NVM_SESSION.map.map(x=>x[0]),0x2A,0x30,0x38,0x52,0x50,0x46,0x48].some(reg=>cmd===PROTOCOL.plcRead(reg,1,slave)+'\r'));
    const cmRead=!lease.referenceOnly&&/\bv0\.41\.(?:[69]|10|11)\b(?!\.)/.test(context.firmware)&&context.capabilities.includes('NVM_READ_BLOCK_USB_V1')&&[0x6C,0x7C].some(slave=>Array.from({length:64},(_,index)=>0x4C00|index*2).some(word=>cmd===PROTOCOL.plcWrite(0x4E,word,slave)+'\r'));
    const normal=/^(?:\.VERSION|BRIDGE_INFO|BRIDGE_PING|NVM DISARM|PLC RX DIAG|PLC_BAUD (?:25000|100000)|PLC_UID (?:25000|100000))\r$/.test(cmd);
    const block=/^NVM READ BLOCK (0|8|16|24|32|40|48|56) 8\r$/.test(cmd)&&context.capabilities.includes('NVM_READ_BLOCK_USB_V1');
    const lab=/^PLC LAB (?:RUN (?:125000 1500 50 (?:100|1000)|100000 1000 100 1000|187500 1000 50 1000|125000 1500 25 1000|125000 350 50 1000) 0 1 100 0 3|RUN 125000 1500 50 1000 0 0 100 0 3|META \d{1,10})\r$/.test(cmd)&&context.capabilities.includes('PLC_LAB_V3');
    const traceRun=cmd==='PLC LAB HS RUN 2\r'&&/\bv0\.41\.3\b(?!\.)/.test(context.firmware)&&context.capabilities.includes('PLC_HANDSHAKE_TRACE_V3')&&!lease.referenceOnly;
    const cold=coldAllowed&&(/^(?:PLC START|PLC RECOVER START)\r$/.test(cmd)||lab||traceRun);
    const electrical=!lease.referenceOnly&&context.capabilities.includes('PLC_ELECTRIC_DIAG_V1')&&(cmd==='PLC ELECTRIC READ\r'||(coldAllowed&&cmd==='PLC ELECTRIC COLD\r'));
    if(!(normal||block||cold||targetRead||cmRead||electrical||(lease.referenceOnly&&referenceFrame)))throw Error('Befehl nicht für Diagnose freigegeben.');
    if(!/^(?:\.VERSION|BRIDGE_INFO|BRIDGE_PING)\r$/.test(cmd))lease.entered=true;
    lease.pending=true;lease.tail='';lease.traceRun=traceRun;lease.traceHeaderSafe=false;lease.traceEnd=false;
    try{const w=physical.writable.getWriter();try{await w.write(bytes)}finally{w.releaseLock()}}catch(e){lease.failed=true;throw e}
   }});
   recoveryLease=lease;recoveryAcquiring=false;
   return {readable,writable,context,beginTarget(){if(recoveryLease!==lease||lease.pending||lease.failed||lease.rxError)throw Error('Sensorwechsel nicht sicher bestätigt.');lease.referenceOnly=false;},poison(){lease.failed=true},async close(){
    if(recoveryLease!==lease)return;
    if(lease.pending||lease.failed||lease.rxError){stabilityReconnectHold=true;cancelAutoReconnect();show('connMsg','USB-Diagnose nicht synchron beendet. Bericht exportieren, ESP32 neu starten und Seite neu laden.','error');throw Error('USB bleibt aus Sicherheitsgründen gesperrt. ESP32 neu starten und Kalibrator neu laden.');}
    recoveryLease=null;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;
    if(lease.entered){
     stabilityReconnectHold=true;cancelAutoReconnect();
     if(st.chip)markSensorUnavailable('Troubleshooter beendet; erneute Sensoridentifikation erforderlich.');
     Object.assign(st,{chip:false,uid:null,readOnlySensor:null,plcAddressVerified:false,bridgeColdStart:null,bridgeV2BlankStart:null,bridgeV2I2cStart:null,nvmBackup:null,nvmBackupVerified:false,nvmBackupProof:null,liveUserIdProof:null,calibrationPreflight:null,calStaged:false,calVerified:false,calImage:null,nvmDone:false});
     renderStatus();show('connMsg','Troubleshooter beendet. USB bleibt verbunden; Sensor vor Abgleich neu initialisieren.','warn');
    }else if(wasLive&&st.chip&&!st.manualLivePause)startLive();
   }};
  }catch(e){recoveryAcquiring=false;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;if(wasLive&&st.chip&&!st.manualLivePause)startLive();throw e}
 }
 window.ELMOS_SMART_USB=Object.freeze({validateOriginal(uid,hexWords){return window.ELMOS_NVM_SESSION.verifyOriginal(CAL,uid,hexWords.map(x=>parseInt(x,16)));},inspectOriginal(original,ram,options){return window.ELMOS_NVM_SESSION.inspect(CAL,original,ram,options);},eligibility:smartEligibility,r5Eligibility:smartR5Eligibility,openR5:smartOpenR5,pauseForOpen:smartPauseForOpen,resumeAfterClose:smartResumeAfterClose,acquire:acquireSmartTroubleshooter,verifyNvm(hexWords){const w=hexWords.map(x=>parseInt(x,16));if(w.length!==64||w.some(x=>!Number.isInteger(x)||x<0||x>65535))throw Error('Ungültiges NVM-Abbild');return {crc8:CAL.crc8(w)===(w[15]>>>8),crc16:CAL.crc16(w)===w[63],startup:CAL.oneWireStartupStatus(w)};}});

function createR5RecordVerifier(limit=71){
 const records=new Map();let session=null,final=null,conflict=false,rejected=0,repeats=0;
 function crc(s){let c=0xffff;for(let i=0;i<s.length;i++){c^=s.charCodeAt(i)<<8;for(let j=0;j<8;j++)c=((c<<1)^((c&0x8000)?0x1021:0))&0xffff;}return c.toString(16).toUpperCase().padStart(4,'0');}
 function ingest(line){
  if(!/^R5_(DATA|FINAL)\b/.test(line))return null;
  const m=line.match(/^R5_(DATA|FINAL) ([0-9]+(?:,[0-9]+)+) ([0-9A-F]{4})$/);
  if(!m||crc(m[2])!==m[3]){rejected++;return null;}
  const v=m[2].split(',').map(Number),isFinal=m[1]==='FINAL',n=isFinal?0:v[1];
  if(v.length!==(isFinal?7:24)||v.some(x=>!Number.isSafeInteger(x)||x<0||x>0xffffffff)||!v[0]||
    (!isFinal&&(n<1||n>limit||v[7]>2||v[9]>2||v[10]>1||v[12]>2||v[14]>65535||v[15]>1||v[16]>255||v[17]>255||v[18]>1||v[19]>65535||v[23]>3))||
    (isFinal&&(v[1]>limit||v[2]>v[1]||v[6]>3))){rejected++;return null;}
  if(session!==null&&session!==v[0]){rejected++;return null;}
  if(conflict)return null;
  const old=isFinal?final:records.get(n);
  if(old){if(old.payload!==m[2]){conflict=true;return null;}repeats++;return old;}
  if(isFinal?(v[1]!==records.size||v[2]!==records.size):!!final||n!==records.size+1){rejected++;return null;}
  session=v[0];const item={kind:m[1],n,payload:m[2],crc:m[3],values:v,ack:'R5_ACK '+session+' '+n+' '+m[3]};
  if(isFinal)final=item;else records.set(n,item);return item;
 }
 function evidence(terminal=null){
  const outcomes=['NO_VERIFIED_UID','UID_RECOVERED','UID_ONLY','UID_CHANGED'];
  const v=final?.values;
  const complete=!!(v&&terminal&&!conflict&&v[1]===records.size&&v[2]===records.size&&terminal.trials===v[1]&&terminal.crcValidReads===v[3]&&terminal.crcErrors===v[4]&&terminal.readsWithEdges===v[5]&&terminal.result===outcomes[v[6]]&&(v[6]!==0||v[1]===limit));
  return {session,verifiedProfiles:records.size,finalVerified:!!final,complete,conflict,rejected,repeats,missing:Array.from({length:Math.min(limit,terminal?.trials??v?.[1]??limit)},(_,i)=>i+1).filter(n=>!records.has(n)),profiles:[...records.values()],final};
 }
 return {ingest,evidence,hasAck:cmd=>[...records.values(),...(final?[final]:[])].some(x=>x.ack===cmd),crc};
}
 function recoveryReceive(bytes){
  const l=recoveryLease;if(!l)return false;
  l.tail+=new TextDecoder().decode(bytes);
  let n;while((n=l.tail.indexOf('\n'))>=0){const line=l.tail.slice(0,n).replace(/\r$/,'');l.tail=l.tail.slice(n+1);if(l.entered&&!l.kind&&line.startsWith('END ')){l.searchEnd=true;l.ackPending=false;}if(l.recordMode&&l.entered&&!l.cancelSent&&!l.searchEnd&&!l.repairSent)l.recordVerifier.ingest(line);if(l.paced&&l.entered&&!l.cancelSent&&!l.searchEnd&&!l.repairSent&&/^R5_NEXT n=\d+$/.test(line))l.ackPending=true;if(line==='RECOVERY_EXIT_OK STANDARD_MODE'||(l.kind==='stability'&&line==='# DIAG END'))l.exit=true;if(l.kind==='signal-logger')signalLoggerLine(l,line);if(l.kind==='smart-troubleshooter'){
    if(l.traceRun){
     if(line.startsWith('# HS MODE=')){const f=Object.fromEntries([...line.matchAll(/([A-Z_0-9]+)=([^\s]+)/g)].map(m=>[m[1],m[2]]));l.traceHeaderSafe=f.MODE==='2'&&f.RESTORED==='1'&&f.CLEANUP==='ESP_OK'&&f.NVM_WRITES==='0';}
     if(line==='# HS END')l.traceEnd=true;
     if(line.includes('HS_REBOOT_REQUIRED'))l.failed=true;
    }
    if(line===':'){l.pending=false;if(l.traceRun&&(!l.traceHeaderSafe||!l.traceEnd))l.failed=true;}
   }}
  if(l.tail.length>8192)l.tail=l.tail.slice(-8192);
  if(l.controller)try{l.controller.enqueue(bytes.slice())}catch(e){l.controller=null;}
  return true;
 }

 let sscRamRecoveryRunning=false;
 function sscRamEligibility(){
  const e=recoveryEligibility();if(!e?.allowed&&e?.code!=='auto-draining')return typeof e==='string'?{allowed:false,message:e}:e;
  if(!(/\bv0\.41\.(?:[6789]|10|11)\b(?!\.)/.test(debugTrace.versionReply?.raw||'')||(!!(debugTrace.bridgeInfo?.capabilities?.includes('R5_RECORDS_CRC_V1')&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_RX_DIAG')&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_GPIO4_IO'))))||!debugTrace.bridgeInfo?.capabilities?.includes('PLC_START_SYNC_V1'))return {allowed:false,message:'RAM-Schnellrettung benötigt kompatible Firmware mit PLC_START_SYNC_V1.'};
  if(!st.sensorPowerEnabled||!$('plcGpio4Mode')?.checked||st.iface!=='plc')return {allowed:false,message:'One-Wire, GPIO4 und GPIO10-Lastschalter zuerst konfigurieren.'};
  return {allowed:true,message:e.code==='auto-draining'?'Laufender Auto-Connect wird zuerst abgeschlossen.':'RAM-Schnellrettung bereit.'};
 }
 async function runSscRamRecovery(){
  if(sscRamRecoveryRunning)throw Error('RAM-Recovery läuft bereits.');
  if(!$('sscRecoveryDialog')?.open)throw Error('SSC Recovery zuerst öffnen.');
  const initial=sscRamEligibility();if(!initial.allowed)throw Error(initial.message);
  const port=st.port,session=st.sessionIndex;sscRamRecoveryRunning=true;cancelAutoReconnect();
  try{
   if(autoReconnectBusy&&autoReconnectPromise)await Promise.race([autoReconnectPromise.catch(()=>{}),sleep(45000)]);
   if(st.port!==port||st.sessionIndex!==session||autoReconnectBusy)throw Error('USB-Sitzung geändert oder vorheriger Befehl noch aktiv.');
   if(st.chip&&st.uid?.hex&&!manualRecoveryAllowed())return {connected:true,alreadyConnected:true,uid:st.uid.hex,attempts:[],nvmWrites:0,monitorPending:false};
   const e=sscRamEligibility();if(!e.allowed)throw Error(e.message);
   await reinitializeSensorOperation({ramOnlyRecovery:true});
   const connected=st.port===port&&st.sessionIndex===session&&st.chip&&!!st.uid?.hex&&st.psscRamRecovery&&!!st.plcRecoveryMonitor;
   recoveryNeedsRefresh=false;
   if(!connected){stabilityReconnectHold=true;cancelAutoReconnect();}
   return {connected,uid:connected?st.uid.hex:null,baud:connected?st.bridgeEffectiveBaud:null,attempts:st.bridgePlcAttempts.map(a=>({...a})),nvmWrites:0,monitorPending:connected,adapterNoReply:!!st.adapterNoReply};
  }finally{sscRamRecoveryRunning=false;renderStatus();}
 }
 function openSscRecovery(){
  if(demoEnabled){show('connMsg','SSC Recovery benötigt echte Hardware.','warn');return;}
  let dialog=$('sscRecoveryDialog');
  if(!dialog){
   dialog=document.createElement('dialog');dialog.id='sscRecoveryDialog';dialog.style.cssText='width:min(1050px,96vw);max-width:96vw;height:90vh;max-height:90vh;padding:0;border:1px solid var(--line,#8497a6);border-radius:12px;background:var(--panel,#fff);overflow:hidden';
   dialog.innerHTML='<div style="display:flex;justify-content:flex-end;padding:8px 12px"><button type="button" id="sscRecoveryOverride" style="margin-right:8px">Instabile Verbindung für Recovery freigeben</button><button type="button" id="sscRecoveryClose" class="guided-home-top" title="Zur Aufgabenauswahl" aria-label="Home"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg><span>Home</span></button></div><iframe id="sscRecoveryFrame" title="SSC Recovery" src="recovery.html?embedded=1&v=0.7.497-smart-recovery" style="display:block;width:100%;height:calc(100% - 54px);border:0"></iframe>';
   document.body.append(dialog);
   const close=async()=>{
    if(recoveryBlocked()||sscRamRecoveryRunning){show('connMsg','Recovery noch aktiv oder Schreibzustand unklar. Diagnose exportieren.','warn');return;}
    dialog.close();smartR5ReferenceUid=null;smartR5AutoSearch=null;recoveryManualRequest=null;recoveryRetryProof=null;$('sscRecoveryOverride').disabled=false;$('sscRecoveryOverride').textContent='Instabile Verbindung für Recovery freigeben';
    if(recoveryNeedsRefresh){recoveryNeedsRefresh=false;cancelAutoReconnect();if(st.port&&st.readerAlive&&!sensorSearchStopped()){st.iface='plc';$('iface').value='plc';lsSet('elmos8-iface','plc');await reinitializeSensorOperation({newCalibrationStart:'recovery-return'});}}
    if(st.chip&&!st.manualLivePause)startLive();else if(!st.chip||!st.uid?.hex)scheduleAutoReconnect();renderStatus();
   };
   $('sscRecoveryOverride').addEventListener('click',()=>{
    if(!st.port||!st.readerAlive||st.adapterKind!=='bridge'||st.bridgeBoard!=='ESP32-C3 SuperMini'||!debugTrace.bridgeInfo?.capabilities?.includes('RECOVERY_R5_EXPLICIT')){show('connMsg','Zuerst kompatiblen ESP32-C3 mit R5-Recovery verbinden.','warn');return;}
    if(recoveryBlocked()||recoveryNeedsRefresh||programmerBusy||owLabBusy||st.writing||st.nvmWorking||st.nvmAttempting||st.calTask||st.calStaged||st.calpoints?.length||st.points?.lo||st.points?.hi||window.ELMOS_ARCHIVE?.active||window.ELMOS_TEST_LOGGER?.isBusy?.()){show('connMsg','Laufenden Vorgang oder ungesicherte Messpunkte zuerst abschliessen.','warn');return;}
    if(!window.confirm('Instabile Sensorverbindung für SSC Recovery freigeben? Automatische Verbindungsversuche und Live-Messung werden pausiert. Das NVM wird erst nach separater Reparaturbestätigung verändert.'))return;
    recoveryManualRequest={port:st.port,session:st.sessionIndex};cancelAutoReconnect();clearTimeout(postConnectProfileTimer);stopLive();$('sscRecoveryOverride').disabled=true;$('sscRecoveryOverride').textContent='Instabile Verbindung freigegeben';renderStatus();
   });
   $('sscRecoveryClose').addEventListener('click',()=>void close());
   dialog.addEventListener('cancel',e=>{e.preventDefault();void close()});
  }
  if(!dialog.open)dialog.showModal();
  stopLive();clearTimeout(postConnectProfileTimer);
  // Reserve the UI for recovery before a user clicks Start. Let any existing
  // probe finish normally; its finally block cannot schedule another one.
  cancelAutoReconnect();renderStatus();
 }
 window.ELMOS_SSC_RECOVERY=Object.freeze({open:openSscRecovery,acquire:acquireRecoveryPort,eligibility:recoveryEligibility,ramEligibility:sscRamEligibility,runRam:runSscRamRecovery,forbiddenUid:()=>smartR5ReferenceUid,consumeSmartAutoSearch,connected:()=>!!(st.port&&st.readerAlive&&st.adapterKind==='bridge'),close:()=> $('sscRecoveryClose')?.click()});
 document.addEventListener('click',e=>{const b=e.target.closest?.('[data-ssc-recovery]');if(b){e.preventDefault();openSscRecovery();}});

 // A USB reopen does not reset the ESP32 command dispatcher. A previously
 // accepted PLC START can still finish and send its prompt on the new port.
 // Initial handshakes only: consume whole terminated replies, ignore stale
 // PLC/other-command replies, and never send a second handshake on timeout.
 function initialEspHandshake(command,port){
  return !st.programmerConfirmed&&st.adapterKind==='bridge'&&port?.transport!=='ble'&&programmerUsbFamily(port)==='esp'&&['BRIDGE_INFO','.VERSION'].includes(command);
 }
 function takeEspHandshakeFrame(buffer,command){
  const discarded=[];let frame=null;
  for(;;){
   const m=/(?:^|[\r\n]):\r?\n/.exec(buffer);
   if(!m)break;
   const end=m.index+m[0].length,part=buffer.slice(0,end);buffer=buffer.slice(end);
   const expected=command==='BRIDGE_INFO'?/^# E70311-BRIDGE V1 CAPS=[A-Z0-9_,]+\r?$/m:/^# ESP32-C3 SuperMini ELMOS PLC\/I2C bridge v[0-9.]+[^\r\n]*\r?$/m;
   if(!frame&&expected.test(part)&&!/^!/m.test(part))frame=part;else discarded.push(part);
  }
  return {frame,buffer,discarded};
 }
 async function readerLoop(port){try{let r=port.readable.getReader();st.readerAlive=true;st.reader=r;try{while(st.port===port&&!st.closing){const{value,done}=await r.read();if(done)break;if(!value)continue;if(recoveryReceive(value))continue;let txt=new TextDecoder().decode(value);if(!hideBlePinReply)rawLine('RX '+txt.replace(/\r/g,'\\r').replace(/\n/g,'\\n'));if(st.responseWait){st.replyBuffer+=txt;if(st.responseWait.espHandshake){const waiter=st.responseWait,parsed=takeEspHandshakeFrame(st.replyBuffer,waiter.espHandshake);st.replyBuffer=parsed.buffer;for(const old of parsed.discarded){logging('USB-Handshake: verspätete Fremdantwort verworfen.');debugAppend('events',{kind:'staleUsbReply',command:waiter.espHandshake,raw:old.slice(0,4000)});}if(parsed.frame){st.responseWait=null;clearTimeout(waiter.timer);st.replyBuffer='';waiter.resolve(parsed.frame);continue;}if(st.replyBuffer.length>16000){st.responseWait=null;clearTimeout(waiter.timer);waiter.reject(Error('USB-Handshake: unvollständige Antwort zu lang'));}continue;}const complete=st.adapterKind==='bridge'?/(?:^|[\r\n]):\r?\n$/.test(st.replyBuffer):P.ssp3PromptCount(st.replyBuffer)>=(st.responseWait.prompts||1);if(complete){const waiter=st.responseWait;st.responseWait=null;clearTimeout(waiter.timer);const out=st.replyBuffer;st.replyBuffer='';waiter.resolve(out)}else if(st.replyBuffer.length>16000){const waiter=st.responseWait;st.responseWait=null;clearTimeout(waiter.timer);waiter.reject(Error('SSP3-Antwort zu lang'))}}} }finally{r.releaseLock();if(st.reader===r)st.reader=null}}catch(e){
   if(st.port===port&&!st.closing)logging(activeTransportLabel(port)+'-Lesefehler: '+e.message);
  }finally{
   if(st.port===port&&!st.closing){
    if(recoveryLease){recoveryLease.rxError=true;try{recoveryLease.controller?.error(Error('USB-Lesekanal beendet'))}catch(_){}recoveryLease.controller=null;}
    st.readerAlive=false;st.adapterNoReply=true;st.chip=false;stopLive();renderStatus();
    if(port.transport==='ble'){autoReconnectSuppressed=true;cancelAutoReconnect();
     if(st.responseWait){const waiter=st.responseWait;st.responseWait=null;clearTimeout(waiter.timer);st.replyBuffer='';waiter.reject(Error('Bluetooth-Verbindung während des Befehls unterbrochen'));}
     st.uid=null;st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmDone=false;st.calStaged=false;st.calVerified=false;st.nvmBackupProof=null;st.calImage=null;st.programmedSnapshot=null;st.calfit=null;erasePoints();window.ELMOS_GUIDED?.onSensorReset?.({portDisconnected:true,preserveView:true});show('connMsg','Bluetooth unterbrochen. '+(autoReconnectEnabled?'Automatische Wiederverbindung nur im Leerlauf.':'Manuell neu verbinden.')+' Kein automatisches Wiederholen von Schreibvorgängen.','error');if(bleRetrySafe()&&!bleRetryBusy)scheduleBleRetry(port);}else show('connMsg','USB-Lesekanal zum Programmer ist beendet. Kein zuverlässiger Adapterzugriff mehr. «USB-Port neu öffnen» verwenden.','warn');
   }
  }}
 function serialize(fn){const run=st.cmdQueue.then(fn,fn);st.cmdQueue=run.catch(()=>{});return run}
 // BEGIN ordinary read retry policy (shared by both deployed runtimes).
 // The command allowlist contains only register reads and existing read-only blocks.
 // A complete malformed frame can be retried. A timeout requires a distinctive,
 // FIFO bridge reply before any retry; a late PLC word must not become another word.
 function readRetryValidator(command,P){
  let m=/^PLC (02) ?([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})\.$/i.exec(command);
  if(m){
   const slave=parseInt(m[2],16),addr=parseInt(m[3],16);
   if(!(slave&1)||(addr&1)||command.replace(/^PLC 02 /i,'PLC 02').toUpperCase()!==P.plcRead(addr,1,slave&~1))return null;
   return reply=>{const b=P.readData(reply,3),crc=P.crc8PLC([addr,P.crc4([slave,addr,0],20),2,b[0],b[1]]);if(b[2]!==crc)throw Error('CRC8-Prüfung fehlgeschlagen bei Register 0x'+m[3]);};
  }
  if(/^I2C READ [0-9A-F]{2}$/i.test(command)||/^I2C #1 S[0-9A-F]{4}R[0-9A-F]{2}\.\.P$/i.test(command))return reply=>P.readData(reply,2);
  m=/^SPI ([0-9A-F]{2})000000$/i.exec(command);
  if(m&&(parseInt(m[1],16)&1))return reply=>P.readData(reply,4);
  m=/^RAMR ([0-9A-F]{2}) ((?:[0-9A-F]{2}){1,12})$/i.exec(command);
  if(m){
   const slave=parseInt(m[1],16),addresses=m[2].match(/../g).map(v=>parseInt(v,16));
   return reply=>{
    const r=reply.match(/^# RAMR ([0-9A-F]{8}(?:,[0-9A-F]{8})*)\r?$/m);
    const frames=r?r[1].split(','):[];
    if(frames.length!==addresses.length)throw Error('RAM-Blocklesung: Antwort unvollständig');
    frames.forEach((f,i)=>{const a=parseInt(f.slice(0,2),16),w=parseInt(f.slice(2,6),16),crc=parseInt(f.slice(6),16);if(a!==addresses[i]||crc!==P.crc8PLC([a,P.crc4([slave,a,0],20),2,w>>>8,w&255]))throw Error('RAM-Blocklesung: Adresse oder CRC8 ungültig');});
   };
  }
  m=/^NVM READ BLOCK (\d+) (\d+)$/.exec(command);
  if(m&&Number(m[1])>=0&&Number(m[2])>=1&&Number(m[2])<=8&&Number(m[1])+Number(m[2])<=64){
   const start=Number(m[1]),count=Number(m[2]);
   return reply=>{const r=reply.match(/^# NVM READ BLOCK START=(\d+) COUNT=(\d+) UID=([0-9A-F]{12}) WORDS=([0-9A-F]{4}(?:,[0-9A-F]{4})*)\r?$/m);if(!r||Number(r[1])!==start||Number(r[2])!==count||r[4].split(',').length!==count)throw Error('NVM-Blockantwort unvollständig oder ungültig');};
   // UID is still checked by the caller, without retrying an identity change.
  }
  return null;
 }
 function readRetryTimeout(e){return /^(?:ESP32|SSP3) antwortet nicht auf /i.test(String(e?.message||''));}
 function readRetryable(e){return e?.readRetryInvalid===true||readRetryTimeout(e)||typeof e?.adapterReply==='string'&&e.adapterReply.split(/[\r\n]+/).some(line=>/^!BRIDGE PLC_(?:BAD_CRC|NO_VALID_FRAME)\b/.test(line.trim()));}
 async function runReadRetry({attempt,validate,current,fence,delay,onRetry,onInvalid,onFenceFailure}){
  for(let i=0;i<=2;i++){
   if(!current())throw Error('Sensorverbindung vor Lesezugriff geändert.');
   try{
    const reply=await attempt();
    if(!current())throw Error('Sensorverbindung während Lesezugriff geändert.');
    try{validate(reply);}catch(e){e.readRetryInvalid=true;onInvalid(e,reply);throw e;}
    return reply;
   }catch(e){
    e.readRetryHandled=true;
    if(!current()||!readRetryable(e))throw e;
    if(readRetryTimeout(e)){
     if(!fence)throw e; // SSP3 has no qualified distinctive FIFO fence.
     try{await fence();}catch(failure){onFenceFailure(failure);failure.readRetryHandled=true;throw failure;}
    }
    if(i===2)throw e;
    onRetry(i+1,e);await delay(50);
   }
  }
 }
 // END ordinary read retry policy.
 let readRetryFenceBlocked=null;
 async function exchange(text,timeout=2500,beforeSend=null){
  const requestedPort=st.port,requestedSession=st.sessionIndex,queuedAt=performance.now(),requestedUid=st.uid?.hex,requestedSlave=st.plcAddress,requestedIface=st.iface;
  const searchCommand=sensorSearchActive()&&st.programmerConfirmed;
  const once=async(text,timeout,beforeSend=null,retryFence=false)=>{let trace=null,answer=null,traceError=null;const perfStart=performance.now();perf.add('commands');perf.add('queueMs',perfStart-queuedAt);try{if(searchCommand)checkSensorSearchStop();if(!requestedPort||st.port!==requestedPort||st.sessionIndex!==requestedSession||(requestedPort?.transport==='ble'&&!st.readerAlive))throw Error('Programmer-Sitzung nicht mehr gültig – Befehl verworfen.');const initialHandshake=initialEspHandshake(text,requestedPort),espHandshake=initialHandshake||retryFence;if(initialHandshake)timeout=Math.max(timeout,40000);if(st.port?.transport==='ble')timeout=Math.max(timeout,4000);const disarmRecovery=text==='NVM DISARM'&&st.nvmDisarmRecoveryPort===requestedPort&&st.nvmArmUnsafePort===requestedPort&&st.readerAlive&&(nvmSessionBetaSupported()||nvmPendingWrite(st.uid?.hex)?.operation==='aodo-sda-trial');if(st.nvmArmUnsafePort&&st.nvmArmUnsafePort===st.port&&!disarmRecovery)throw Error('NVM-Sperre nicht bestätigt. Nur gezielte DISARM-Wiederholung zulässig.');try{trace=sessionStart(text,queuedAt,timeout)}catch(_){}if(beforeSend)beforeSend();perf.command(text);if(recoveryLease)throw Error('SSC Recovery besitzt exklusiven USB-Zugriff');if(!st.closing&&demoPort&&st.port===demoPort)return demoPort.exchange(text);if(st.closing||!st.port?.writable)throw Error(activeTransportLabel()+'-Verbindung nicht geöffnet');if(!st.programmerConfirmed&&!disarmRecovery&&!['.VERSION','BRIDGE_INFO'].includes(text))throw Error('Programmer nicht bestätigt – Sensorzugriff gesperrt.');if(st.responseWait)throw Error('Interner Befehlskonflikt');st.replyBuffer='';let resolver,rejecter;const future=new Promise((res,rej)=>{resolver=res;rejecter=rej});const ticket={commandName:text.startsWith('BLE CONFIG ')?'BLE CONFIG':text.split(' ').slice(0,3).join(' '),startedAt:Date.now(),sensorStartCancelable:st.port?.transport!=='ble'&&/^(?:PLC START|PLC RECOVER START)$/.test(text)&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_START_CANCEL_V1')===true,espHandshake:espHandshake?text:null,resolve:resolver,reject:rejecter,timer:setTimeout(()=>{if(st.responseWait===ticket){st.responseWait=null;ticket.reject(Error((st.adapterKind==='bridge'?'ESP32':'SSP3')+' antwortet nicht auf '+(text.startsWith('BLE CONFIG ')?'BLE CONFIG':text.slice(0,18)))) }},timeout)};st.responseWait=ticket;future.catch(()=>{});const writer=st.port.writable.getWriter();try{logging('TX '+(text.startsWith('BLE CONFIG ')?'BLE CONFIG [geschützt]':text));if(trace)trace.sent=true;await writer.write(new TextEncoder().encode(text+'\r'))}catch(e){if(st.responseWait===ticket){st.responseWait=null;clearTimeout(ticket.timer);rejecter(e)}throw e}finally{writer.releaseLock()}const ans=await future;answer=ans;if(ans.split(/[\r\n]+/).some(l=>l.trim().startsWith('!'))){const error=Error((st.adapterKind==='bridge'?'ESP32':'SSP3')+' meldet Fehler: '+ans.slice(0,140));error.adapterReply=ans;throw error;}return ans}catch(e){traceError=e;throw e}finally{perf.add('commandMs',performance.now()-perfStart);if(traceError){perf.add('failed');perf.invalidate();}sessionFinish(trace,answer,traceError)}};
  return serialize(async()=>{
   if(readRetryFenceBlocked?.port===requestedPort&&readRetryFenceBlocked.session===requestedSession&&text!=='NVM DISARM')throw Error('Programmer-Antwort nicht synchronisiert. Port neu verbinden; keine weiteren Sensorbefehle.');
   const validate=readRetryValidator(text,P);
   const current=()=>!demoEnabled&&!!requestedPort&&!!requestedUid&&st.port===requestedPort&&st.sessionIndex===requestedSession&&st.uid?.hex===requestedUid&&st.plcAddress===requestedSlave&&st.iface===requestedIface&&st.chip&&st.readerAlive&&st.programmerConfirmed&&!st.closing&&!st.sensorLost&&!st.responseWait&&!sensorSearchStopped()&&!recoveryBlocked()&&!recoveryBusy()&&!recoveryLease;
   if(!validate||beforeSend||!current())return once(text,timeout,beforeSend);
   const fence=st.adapterKind==='bridge'?async()=>{
    if(!current())throw Error('Sensorverbindung vor Synchronisierung geändert.');
    const proof=await once('BRIDGE_INFO',4000,null,true);
    if(!/^# E70311-BRIDGE V1 CAPS=[A-Z0-9_,]+\r?$/m.test(proof)||!current())throw Error('Programmer-Synchronisierung nicht bestätigt.');
    debugAppend('events',{kind:'readRetryFence',command:text,transport:requestedPort.transport||'usb'});
   }:null;
   return runReadRetry({attempt:()=>once(text,timeout),validate,current,fence,delay:sleep,
    onRetry:(n,error)=>{logging('Lese-Retry '+n+'/2: '+text+' nach '+error.message);debugAppend('events',{kind:'readRetry',command:text,attempt:n,reason:error.message,transport:requestedPort.transport||'usb'});},
    onInvalid:(error,reply)=>{sessionValidationFailure(text,error,reply);},
    onFenceFailure:error=>{readRetryFenceBlocked={port:requestedPort,session:requestedSession};logging('Lese-Retry: Synchronisierung fehlgeschlagen: '+error.message);debugAppend('events',{kind:'readRetryFenceFailed',command:text,error:error.message});}
   });
  });
 }

 // Two fast serial writes, not two commands in one write. The actual SSP3
 // firmware may accept only one CR-terminated command per UART/USB packet.
 // Do not WAIT for PWR_ON's firmware response before sending PLC T.
 // Command and chip timing is experimental; no claims about 4-ms guarantee.
 async function exchangeSsp3StartupBurst(mode='combined',pssc=false,cookieAddress=null){
  if(!demoEnabled&&!st.programmerConfirmed)throw Error('Programmer nicht bestätigt – SSP3-Start gesperrt.');
  if(!['combined','split'].includes(mode))throw Error('Unbekannter SSP3-Starttransport');
  const commands=[pssc?'PWR_ON FFFF 0 0':'PWR_ON 0C80 00C8 0','PLC T'];
  if(cookieAddress!==null){
   if(!owLabBusy||mode!=='combined'||pssc||![0x6C,0x7C].includes(cookieAddress))throw Error('Früher Magic Cookie nur im isolierten Labortest.');
   commands.push(...[[0xAC,0x2B42],[0x0E,0x5CFD]].map(([a,w])=>P.plcHostCommand(P.plcWrite(a,w,cookieAddress),st.plcHostFormat)));
  }
  return serialize(async()=>{
   if(sensorSearchActive())checkSensorSearchStop();
   if(st.closing||!st.port?.writable||st.adapterKind!=='ssp3'||st.iface!=='plc')
    throw Error('SSP3 PLC-Start benötigt einen verbundenen SSP3 im One-Wire-Modus.');
   if(st.responseWait)throw Error('Interner SSP3-Befehlskonflikt');
   st.replyBuffer='';
   let resolver,rejecter;
   const future=new Promise((resolve,reject)=>{resolver=resolve;rejecter=reject});
   const ticket={resolve:resolver,reject:rejecter,prompts:commands.length,timer:null};
   ticket.timer=setTimeout(()=>{
    if(st.responseWait===ticket){
     const partial=st.replyBuffer.slice(0,1300);
     const received=P.ssp3PromptCount(partial);
     st.responseWait=null;
     if(st.powerCycleResult){
      st.powerCycleResult.burstPartialReply=partial;
      st.powerCycleResult.burstPromptCount=received;
     }
     rejecter(Error('SSP3 bestätigte '+received+'/'+commands.length+' Startbefehle. Teilantwort: '+(partial||'(keine)')));
    }
   },6000);
   st.responseWait=ticket;
   future.catch(()=>{});
   const writer=st.port.writable.getWriter();
   let secondQueued=false;
   const firstAt=Date.now();
   try{
    if(mode==='combined'){
     // Both CR-terminated SSP3 commands in ONE USB write. Reduces the risk
     // that a 4-ms E703.11 startup window is missed by a second USB packet.
     // The SSP3 parser still executes PWR_ON before PLC T.
     const payload=commands.join('\r')+'\r';
     logging('TX COMBINED USB: '+commands.join('\\r')+'\\r');
     secondQueued=true;
     await writer.write(new TextEncoder().encode(payload));
    }else{
     logging('TX PWR_ON 0C80 00C8 0 (getrennte USB-Ausgabe)');
     await writer.write(new TextEncoder().encode(commands[0]+'\r'));
     secondQueued=true;
     logging('TX PLC T (sofortige zweite USB-Ausgabe, ohne Antwort abzuwarten)');
     await writer.write(new TextEncoder().encode(commands[1]+'\r'));
    }
    const sendDuration=Date.now()-firstAt;
    if(st.powerCycleResult){
     st.powerCycleResult.burstSendDurationMs=sendDuration;
     st.powerCycleResult.usbWriteMode=mode;
    }
    logging('SSP3 PWR_ON/PLC T: '+(mode==='combined'?'ein gemeinsamer':'zwei getrennte')+
     ' USB-Schreibvorgang/-vorgänge in '+sendDuration+' ms; warte auf '+commands.length+' SSP3-Antworten.');
   }catch(e){
    if(st.powerCycleResult){
     st.powerCycleResult.burstWriteError=String(e.message||e);
     st.powerCycleResult.burstSecondQueued=secondQueued;
     st.powerCycleResult.burstPartialReply=st.replyBuffer.slice(0,1300);
    }
    if(st.responseWait===ticket){
     st.responseWait=null;clearTimeout(ticket.timer);rejecter(e);
    }
    throw e;
   }finally{writer.releaseLock()}
   const response=await future;
   if(P.ssp3PromptCount(response)<commands.length)
    throw Error('SSP3-Start: nicht alle Firmwareantworten erhalten.');
   const lines=response.split(/[\r\n]+/).map(line=>line.trim());
   if(lines.some(line=>line.startsWith('!')))
    throw Error('SSP3-Start meldet Fehler: '+response.slice(0,300));
   const acks=P.ssp3StartupAcks(response);
   if(!acks.power||!acks.plc)
    throw Error('SSP3-Start: Bestätigung für PWR_ON und PLC T fehlt. RX: '+response.slice(0,300));
   return response;
  });
 }
 async function firmware(){
  let reply;
  try{
   try{
    reply=await exchange('.VERSION',1600);
   }catch(error){
    if(st.adapterKind!=='ssp3'||!/Unknown command/i.test(error.message)||st.closing)throw error;
    logging('SSP3-Eingabepuffer verwirft den ersten Versionsbefehl. Wiederhole .VERSION einmal.');
    reply=await exchange('.VERSION',1600);
   }
   st.adapterNoReply=false;
  }catch(error){
   if(sensorSearchStopped())throw error;
   st.adapterNoReply=true;st.chip=false;stopLive();
   logging('Programmer-Handshake fehlgeschlagen: '+String(error.message||error));
   renderStatus();
   show('connMsg','Programmer antwortet nicht auf .VERSION. Das ist ein USB-/Programmerproblem, noch kein Nachweis für einen Sensorfehler. «USB-Port neu öffnen» wählen oder andere Programme am COM-Port schliessen.','warn');
   throw error;
  }
  // SSP3 firmware replies as @02 08 02 04; retain the actual firmware version.
  const match=reply.match(/(?:^|[\r\n])\s*@([0-9A-F]{2})\s+([0-9A-F]{2})\s+([0-9A-F]{2})\s+([0-9A-F]{2})(?=[\s\r\n:]|$)/i);
  debugTrace.versionReply={at:new Date().toISOString(),raw:reply};
  if(st.adapterKind!=='bridge'||!st.bridgeBoard)st.firmware=match?match.slice(1,5).join('.'):'Antwort erhalten';
  if(match&&st.adapterKind==='ssp3'&&!demoEnabled)lsSet('ssp3-confirmed-baud',$('baud').value);
  if(st.adapterKind==='ssp3'&&st.iface==='plc'&&match&&match.slice(1,5).join(' ').toUpperCase()==='02 08 02 04'){
   // Actual SSP3 RX proves that the separated ASCII form
   // "PLC 02 6D1C0C." is INVALID ("frame contains invalid data ( )").
   // Use the verified single-argument command, despite the ambiguous '?' help.
   st.plcHostFormat='legacy';
   $('plcHostFormat').value='legacy';
   logging('SSP3 '+st.firmware+': PLC-Telegramm ohne Leerzeichen im Datenframe (PLC 026D1C0C.) aktiviert; getrennte Form ist ungueltig.');
  }else if(st.adapterKind==='ssp3'&&st.iface==='plc'){
   logging('SSP3 Firmware '+st.firmware+': Hostformat '+st.plcHostFormat+'. Für unbekannte Firmware keine automatische Umstellung.');
  }
  renderStatus();
 }
 const ifcfg={plc:'IF_CFG 7 0 0',i2c:'IF_CFG 2 1 0',spi:'IF_CFG 1 1 0'};
 async function selectChipInterface(){
  await exchange(ifcfg[st.iface]);
  if(st.adapterKind==='ssp3'&&st.iface==='plc'&&st.firmware==='02.08.02.04'){
   // Match ssp3_plc_init in the Elmos PSSC 3.2.1 library. These commands
   // clear the SSP3 transmit buffer and configure the SSP3 transceiver.
   await exchange('PLC R');
   await exchange('PLC_CFG 020A 0');
   await exchange('PLC_CFG 1 0007');
  }
  logging('Programmieradapter-Schnittstellenmodus '+st.iface+' gesetzt (nicht NVM).');
 }
 async function bridgeHello(){
  const response=await exchange('BRIDGE_INFO',1600);
  debugTrace.bridgeInfo={at:new Date().toISOString(),raw:response};
  const match=response.match(/E70311-BRIDGE\s+V1\s+CAPS=([A-Z0-9_,]+)/);
  if(!match)throw Error('Kein kompatibler E703.11 USB-CDC-Bridge-Handshake. Bitte Bridge-Firmware prüfen.');
  const caps=match[1].split(',');
  debugTrace.bridgeInfo.capabilities=caps.slice();
  // Only the two approved DIY-programmer firmware families may access a chip.
  const isProMicro=caps.includes('PLC_D4_IO')&&caps.includes('PRO_MICRO_NVM');
  const isEsp32C3=caps.includes('PLC_GPIO4_IO')&&caps.includes('POWER_GPIO_10');
  if(isProMicro===isEsp32C3)
   throw Error('DIY-Programmer nicht unterstützt. Nur ESP32-C3 SuperMini (v0.10) und Arduino Pro Micro (v0.27) auswählen.');
  st.bridgeBoard=isProMicro?'Arduino Pro Micro':'ESP32-C3 SuperMini';
  st.bridgeCalibrationNvm=caps.includes('PRO_MICRO_NVM')||caps.includes('BRIDGE_CAL_NVM');
  // V1 unified bridge capabilities: firmware moves CRC-checked frames,
  // browser owns all chip-specific calibration and NVM register policy.
  st.bridgeGenericRam=caps.includes('BRIDGE_GENERIC_RAM_V1');
  st.bridgeUserNvm=st.bridgeGenericRam&&caps.includes('BRIDGE_USER_NVM_V1');
  // Only the explicitly upgraded ESP32-C3 test firmware may program AODO
  // words in a recovered One-Wire session. Never infer this from NVM support.
  st.bridgeOutputNvm=st.bridgeUserNvm||(isEsp32C3&&caps.includes('BRIDGE_AODO_OUTPUT_NVM_TEST'));
  if(st.bridgeUserNvm)st.bridgeCalibrationNvm=true;
  st.bridgeAfeFilter=caps.includes('AFE_FILTER');
  st.bridgeI2c=caps.includes('I2C_CRC');
  st.bridgeI2cNvm=st.bridgeI2c&&st.bridgeUserNvm&&caps.includes('BRIDGE_I2C_NVM_V1');
  st.bridgePlcIo=caps.includes('PLC_D4_IO')?'D4':caps.includes('PLC_GPIO4_IO')?'GPIO4':null;
  st.bridgePsscRam=caps.includes('PSSC_RAM');
  st.bridgeReadOnly=caps.includes('PLC_READ_ONLY')&&caps.includes('PLC_READ');
  st.bridgeRxDiag=caps.includes('PLC_RX_DIAG');
  st.bridgeStartupTiming=caps.includes('PLC_START_TIMING_V1');
  $('plcGpio4Mode').disabled=!st.bridgePlcIo;
  st.firmware=st.bridgeBoard+' · USB-Bridge · '+caps.join('/');
  renderStatus();logging('USB-Bridge CAPS: '+caps.join(','));
  const ready=st.bridgeReadOnly||['PLC_READ','PLC_WRITE','NVM'].every(cap=>caps.includes(cap));
  if(!ready){
   show('connMsg',st.bridgeBoard+' erkannt. Chipzugriff benötigt die passende E703.11-DIY-Firmware.','warn');
  }
  return ready;
 }


 async function bridgeAccess({power=false,recover=false}={}){
  if(power||recover){st.bridgeR5Access=null;st.psscRamRecovery=false;}
  const command=recover?'PLC RECOVER'+(power?' START':''):power?'PLC START':'PLC ACCESS';
  const adaptive=debugTrace.bridgeInfo?.capabilities?.includes('PLC_ADAPTIVE_START_V1');
  const field=debugTrace.bridgeInfo?.capabilities?.includes('PLC_FIELD_START_V1');
  const sync=debugTrace.bridgeInfo?.capabilities?.includes('PLC_START_SYNC_V1');
  const response=await exchange(command,power&&sync?40000:power&&recover&&field?30000:power&&adaptive?18000:power&&!recover&&st.bridgeStartupTiming?12000:3500);
  debugAppend('events',{kind:'plcAccessReply',command,raw:response,io:st.bridgeSinglePin?'GPIO4':'SPLIT'});
  for(const row of response.split(/\r?\n/).filter(l=>l.startsWith('# PLC_FIELD_TRIAL ')||l.startsWith('# PLC_START_TIMING ')||l.startsWith('# PLC_ADAPTIVE_START ')||l.startsWith('# PLC_ADAPTIVE_EARLY ')||l.startsWith('# PLC_SYNC_STAGE ')))logging(row);
  if(!st.bridgePsscRam)return;
  const status=response.match(/PLC ACCESS ADDR=(6C|7C) RAM_RECOVERY=([01])/);
  if(!status)throw Error((st.bridgeBoard||'DIY-Programmer')+' hat die One-Wire-Adresse nicht bestätigt');
  st.plcAddress=parseInt(status[1],16);
  if(status[2]==='1')st.psscRamRecovery=true;
  if(power&&!recover&&sync&&status[2]==='1'&&/^# PLC_R5_HANDOFF VERIFIED TRY=[12] BAUD=125000 GAP_US=20 NVM_WRITES=0\r?$/m.test(response))
   st.bridgeR5Access={port:st.port,session:st.sessionIndex,address:st.plcAddress};
  const rate=response.match(/^# PLC ACCESS ADDR=(?:6C|7C) RAM_RECOVERY=[01] BAUD=(\d+)/m);
  st.bridgeEffectiveBaud=rate?Number(rate[1]):null;
  return status[2]==='1';
 }
 async function noteBridgeRx(attempt=null){
  if(!st.bridgeRxDiag||!st.port||st.closing)return;
  try{
   const reply=await exchange('PLC RX DIAG');
   const rows=reply.split(/\r?\n/).filter(l=>l.includes('# RX '));
   const probes=rows.map(row=>{
    logging(row);
    const m=row.match(/RX (\d+) kBd ADDR=([0-9A-F]+) GPIO(\d+)=(\d) ECHO=(\w+) EDGES=(\d+) RESULT=(\S+) WORD=([0-9A-F]+)/);
    if(!m)return {raw:row};
    const [,rate,address,gpio,level,echo,edges,result,word]=m;
    const reason=result==='CRC_OK'?
     (word==='0000'?'CFG_AFE1=0x0000: Pflichtbit 11 fehlt; CRC gültig, aber kein kalibrierbereiter AFE. Chipidentität nicht bewiesen.':
      !(parseInt(word,16)&0x0800)?'CFG_AFE1: Pflichtbit 11 fehlt; keine Schreibfreigabe.':
      'AFE-Antwort CRC-gültig; ADC, Konfigurationsadresse, weitere Register oder UID können die Erkennung dennoch verhindern.'):
     result==='PLC_BAD_CRC'?'Antworttelegramm mit CRC-Fehler':
     Number(edges)===0?'Keine Flanken nach Freigabe: Versorgung, Startfenster, Verdrahtung oder Baudrate prüfen.':
     'Signalflanken vorhanden, aber kein decodierbares Antworttelegramm.';
    logging('PLC-Diagnose '+rate+' kBd / 0x'+address+': '+reason);
    return {rateKbd:Number(rate),address:'0x'+address,gpio:Number(gpio),level:Number(level),echo,edges:Number(edges),result,word:'0x'+word,reason};
   });
   const details=reply.split(/\r?\n/).filter(l=>/^# (RXREG|RXCHECK|POWER) /.test(l));
   for(const row of details)logging(row);
   if(attempt){attempt.addressProbes=probes;attempt.firmwareDetails=details;}
   const zero=probes.some(p=>p.result==='CRC_OK'&&p.word==='0x0000');
   if(zero)logging('AFE-Nullantwort: niemals automatisch mit einem Standardwert überschreiben; erst Identität und Original-NVM prüfen.');
   const readings=[...reply.matchAll(/ECHO=(BOTH|LOW|HIGH) EDGES=(\d+)/g)];
   if(readings.length!==2)return;
   if(probes.some(p=>p.result==='CRC_OK'&&p.word==='0x0000')){
    st.bridgeRxNote='CRC-gültige Antwort auf CFG_AFE1=0x0000, aber Pflichtbit 11 fehlt. Sensorversorgung/Startfenster und AFE-RAM-Initialisierung prüfen; keine Schreibfreigabe.';
    return;
   }
   if(st.bridgeSinglePin&&readings.every(m=>Number(m[2])===0))
    st.bridgeRxNote=(st.bridgeBoard||'DIY-Programmer')+' per USB erreichbar. Nach dem Senden auf AODO wurde keine Sensorantwort erkannt.';
   else if(readings.every(m=>m[1]!=='BOTH'&&Number(m[2])===0))
    st.bridgeRxNote='USB-Bridge erreichbar. Auf der separaten Empfangsleitung wurde kein Signal erkannt. Bei gemeinsamer Signalleitung den entsprechenden Modus im Expertenbereich aktivieren.';
   else if(readings.every(m=>Number(m[2])===0))
    st.bridgeRxNote=(st.bridgeBoard||'DIY-Programmer')+' empfängt sein eigenes Sendesignal, aber keine Sensorantwort auf AODO. Startfenster und Sensorversorgung prüfen.';
   else st.bridgeRxNote=(st.bridgeBoard||'DIY-Programmer')+' erkennt Signalwechsel am AODO-Empfänger, aber keine bestätigte Chipantwort. Details im USB-Protokoll.';
  }catch(e){if(attempt)attempt.diagnosticError=e.message;logging('ESP32 RX-Diagnose: '+e.message)}
 }
 // A zero AFE does not prove absence. ESP32 firmware accepts maintenance
 // frames at its default 0x6C address even before PLC ACCESS succeeds.
 async function readEsp32StartupRegister(address,timeout){
  for(let attempt=0;;attempt++){
   try{return await readReg(address,timeout)}
   catch(error){
    if(attempt===2||!error.message.includes('PLC_NO_VALID_FRAME'))
     throw Error('Register 0x'+h(address)+': '+error.message);
   }
  }
 }
 // Recognize the positive firmware handoff before legacy no-frame handling.
 function blankFirmwareHandoff(attempt){
  if(attempt?.command!=='PLC START'||attempt.recover!==false||attempt.vddSwitchConfigured!==true)return null;
  const lines=String(attempt.startReply||'').split(/\r?\n/).map(l=>l.trim());
  const errors=lines.filter(l=>l.startsWith('!')),markers=lines.filter(l=>l.startsWith('# PLC_BLANK_AFE '));
  if(errors.length!==1||errors[0]!=='!BRIDGE PLC_NO_VALID_FRAME'||markers.length!==1)return null;
  const m=markers[0].match(/^# PLC_BLANK_AFE CRC_OK UID=([0-9A-F]{12}) BAUD=(\d+) HOST_RAM_INIT_REQUIRED=1 NVM_ARMED=0 NVM_WRITES=0$/);
  if(!m||Number(m[2])!==attempt.requestedBaud||(parseInt(m[1].slice(0,4),16)&0xFFF8)!==0x0020||/^(?:0{8}|F{8})$/.test(m[1].slice(4)))return null;
  return {uid:m[1],baud:Number(m[2])};
 }
 let performanceBlankAccess=null;
 async function startEsp32BlankSensor(attempt,{initializeMeasurement=false,expectedUid=null,onPhase}={}){
  const handoff=blankFirmwareHandoff(attempt);
  if(st.bridgeBoard!=='ESP32-C3 SuperMini'||!st.bridgeGenericRam||
     (!handoff&&!attempt.addressProbes.some(p=>p.address==='0x6C'&&p.result==='CRC_OK'&&p.word==='0x0000')))
   return false;
  const port=st.port,session=st.sessionIndex;
  st.plcAddress=0x6C;
  const afe=await readEsp32StartupRegister(R_AFE),cfg=await readEsp32StartupRegister(0x06),pads=await readEsp32StartupRegister(0x0A);
  if(afe!==0||!(cfg&4)||P.plcAddressFromConfig(cfg,pads)!==st.plcAddress){
   if(handoff)throw Error('Firmware-Blank-Handoff stimmt nicht mit AFE/PLC-Rücklesung überein. Kein weiterer automatischer Neustart.');
   return false;
  }
  const uid=await readCalibrationUid(readEsp32StartupRegister);
  if((parseInt(uid.slice(0,4),16)&0xFFF8)!==0x0020||
     ['00000000','FFFFFFFF'].includes(uid.slice(4))||(handoff&&uid!==handoff.uid)){
   if(handoff)throw Error('Firmware-Blank-Handoff: UID nicht bestätigt. Kein weiterer automatischer Neustart.');
   return false;
  }
  if(st.port!==port||st.sessionIndex!==session||st.closing||st.plcAddress!==0x6C||(expectedUid&&uid!==expectedUid))
   throw Error('USB-Verbindung oder UID während ESP32-Initialisierung geändert');
  // Record the actual independent CRC-checked register read above, not
  // fabricated RX diagnostics. The switched-start/timing gate stays intact.
  if(handoff&&!attempt.addressProbes.some(p=>p.address==='0x6C'&&p.result==='CRC_OK'&&p.word==='0x0000')){
   attempt.addressProbes.push({address:'0x6C',result:'CRC_OK',word:'0x0000',source:'host-register-read',uid});
   logging('Firmware-Blank-Handoff durch AFE, PLC-Konfiguration und UID bestätigt; keine zusätzliche RX-Diagnose.');
  }
  if(!initializeMeasurement){
   // A factory-new chip can communicate without a bridge. Do not write RAM
   // or fabricate a cold-start proof merely to make measurement values valid.
   st.psscRamRecovery=true;
   st.plcAddressVerified=true;st.plcAddressSource='UID + CFG_SPI_I2C + CFG_PADS1 / CRC8';
   st.bridgeEffectiveBaud=attempt.requestedBaud;
   await detect({requireUid:true});
   if(st.uid?.hex!==uid)throw Error('UID während Blank-Chip-Erkennung geändert.');
   st.bridgeRxNote='';attempt.result='chip-communication-confirmed';attempt.uid=uid;
   performanceBlankAccess={port,session,uid,attempt};
   return true;
  }
  if(expectedUid){
   // The same physical sensor has just answered with CRC-valid AFE=0 and UID.
   // Enter the existing verified RAM-initialization path without a new PLC START.
   st.chip=false;performanceBlankAccess=null;
  }
  st.readOnlySensor=uid;
  st.plcAddressVerified=true;
  st.plcAddressSource='ESP32: CFG_SPI_I2C + CFG_PADS1 / CRC8';
  st.bridgeEffectiveBaud=attempt.requestedBaud;
  if(!await startRamMeasurementOperation({esp32Blank:true,onPhase}))
   throw Error('ESP32: RAM-Messstart fehlgeschlagen. '+st.bridgeRxNote);
  st.bridgeRxNote='';
  attempt.result='ram-measurement-confirmed';
  attempt.effectiveBaud=st.bridgeEffectiveBaud;
  attempt.address='0x6C';
  // Do not set st.bridgeColdStart: the firmware itself did not arm its
  // cold-start latch on the blank AFE response. Store V2-only proof after
  // the existing verified RAM initialization has checked all 64 NVM words.
  const backup=st.nvmBackupProof;
  if(st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&
     backup?.port===port&&backup.session===session&&backup.uid===uid&&backup.source==='ram-initialization'&&
     CAL.uncalibratedPressureBlank(backup.words)&&ELMOS_BRIDGE_V2.blankPowerStartAcknowledged(attempt,{timingRequired:st.bridgeStartupTiming===true})){
   st.bridgeV2BlankStart={port,session,uid,attempt};
   logging('V2: ESP32-Lastschalterstart und CRC-geprüfter Druck-Blank-RAM-Start bestätigt.');
   if(debugTrace.bridgeInfo?.capabilities?.includes('FIRST_CALIBRATION_V1')){
    const resume=st.live&&!st.manualLivePause;stopLive();
    try{
     if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
     onPhase?.('Unabhängigen Firmware-Erstabgleichnachweis prüfen');
    const reply=await exchange('NVM VERIFY FIRST',60000);
     if(!reply.includes('# FIRST CALIBRATION VERIFIED UID='+uid+' CRC8=OK CRC16=OK NVM_WRITES=0')||
        st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!hasCurrentNvmBackup())
      throw Error('Erstabgleich-Nachweis nicht bestätigt');
     st.bridgeColdStart={port,session,uid,iface:'plc',first:true};
     logging('Erstabgleich: unabhängiger Firmware-Nachweis bestätigt. NVM bleibt bis DSP-Prüfung und Schreibbestätigung gesperrt.');
     show('connMsg','Erstabgleich bereit: Firmware, UID, RAM und Original-NVM geprüft.','success');
    }catch(error){logging('Erstabgleich-Nachweis fehlgeschlagen: '+error.message);}
    finally{if(resume&&st.chip&&!st.closing)startLive();}
   }else logging('Nur Prüfplatz-RAM-Test, keine NVM-Freigabe: Erstabgleich-Firmware fehlt.');
  }
  return true;
 }
 const bridgeV2LegacyI2c=()=>ELMOS_BRIDGE_V2.legacyI2cStartSupported({board:st.bridgeBoard,versionReply:debugTrace.versionReply?.raw,i2cNvm:!!st.bridgeI2cNvm,genericRam:st.bridgeGenericRam,i2cCrc:st.bridgeI2c});
 function i2cColdStartReply(reply){
  return /^# I2C ACCESS ADDR=[0-9A-F]{2} RAM_ENABLE=0 COLD_START=1$/m.test(reply.trim());
 }
 async function connectPendingNvmReadOnly(){
  if(!st.port||!st.readerAlive||!st.programmerConfirmed||st.closing||st.calTask||st.writing||st.nvmWorking||st.reinitRunning||st.adapterKind!=='bridge'||st.iface!=='plc'||st.port.transport==='ble')throw Error('NVM-Recovery benötigt freien ESP32-C3 USB-/1-Wire-Zugriff. Kein Neustart.');
  const port=st.port,session=st.sessionIndex;
  const guard=()=>{if(st.port!==port||st.sessionIndex!==session||st.closing||!st.readerAlive)throw Error('USB-Sitzung geändert.');};
  st.manualLivePause=true;stabilityReconnectHold=true;stopLive();cancelAutoReconnect();st.bridgeColdStart=null;st.plcAddressVerified=false;st.reinitRunning=true;renderStatus();
  try{
  if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});guard();
  st.bridgeSinglePin=!!st.bridgePlcIo&&$('plcGpio4Mode').checked;
  if(!nvmSessionBetaSupported())throw Error('Recovery: ESP32-C3 GPIO4 USB mit Firmware v0.41, v0.41.3 oder v0.41.4 erforderlich. Kein Neustart.');
  await exchange('PLC IO '+st.bridgePlcIo);
  const locked=await exchange('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(locked))throw Error('NVM-Sperre nicht bestätigt.');
  let last=null;
  const preferred=$('plcBaud').value==='25000'?25000:100000;
  for(const rate of [...new Set([preferred,100000,25000,125000,187500])]){
   guard();try{await exchange('PLC_BAUD '+rate);await bridgeAccess({power:false,recover:false});guard();
    const uid=await readCalibrationUid();if(!nvmPendingWrite(uid))throw Error('Erreichbarer Sensor hat kein offenes Journal: '+uid);
    st.plcAddressVerified=true;st.plcAddressSource='Recovery: lesend bestätigter PLC-Zugriff';
    await detect({requireUid:true});guard();if(st.uid?.hex!==uid||await readCalibrationUid()!==uid)throw Error('Sensor-UID geändert.');
    show('connMsg','Sensor ohne Power-Cycle verbunden. Offenes NVM-Journal: Schreibzustand jetzt lesend prüfen.','warn');renderStatus();return true;
   }catch(e){last=e;st.chip=false;st.uid=null;st.plcAddressVerified=false;}
  }
  throw Error('NVM-Recovery: kein bestätigter lesender Zugriff. Kein Power-Cycle ausgeführt. '+(last?.message||''));
  }finally{st.reinitRunning=false;renderStatus();}
 }
 // Warm access is read-only: preserve the actual firmware-selected baud and
 // never manufacture a cold-start/NVM proof. v0.41.6 was hardware-tested
 // with the standalone rescue tool (UID + CFG_IF, without a new cookie).
 async function tryWarmPlcAccess(){
  const port=st.port,session=st.sessionIndex;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.readerAlive&&!st.closing;
  const attempt={at:new Date().toISOString(),command:'WARM_READ_ONLY',address:'0x6C',requestedBaud:null,effectiveBaud:null,result:'pending',addressProbes:[]};
  st.bridgePlcAttempts.push(attempt);st.plcAddress=0x6C;
  try{
   const cfg=await readRegOnce(0x06,1000);
   if(!(cfg&4)||((cfg>>8)&0x7E)!==0x6C){attempt.result='not-enabled-or-address-mismatch';return false;}
   const uid=await readCalibrationUid(readRegOnce);
   if(!/^[0-9A-F]{12}$/.test(uid)||(parseInt(uid.slice(0,4),16)&0xFFF8)!==0x0020||/^(?:0{8}|F{8})$/.test(uid.slice(4))){attempt.result='identity-unverified';return false;}
   if(!current())throw Error('Programmer-Sitzung geändert');
   st.psscRamRecovery=true;st.plcAddressVerified=true;st.plcAddressSource='Warmzugriff: CFG_IF / CRC8';
   st.bridgeWarmAccess={port,session,uid,cfg,at:Date.now()};
   attempt.result='access-confirmed';attempt.uid=uid;attempt.cfg=cfg;
   debugAppend('events',{kind:'plcWarmAccess',uid,cfg,baud:null,nvmWrites:0});
   logging('PLC-Warmzugriff bestätigt; Firmware-Baudrate bleibt unverändert, kein Kaltstart.');
   return true;
  }catch(e){
   attempt.result='failed';attempt.error=String(e.message||e);
   // Only a fully terminated sensor-error reply permits fallback. A missing
   // prompt cannot be treated as a sensor failure or followed by PLC START.
   if(!current()||!e.adapterReply||!/PLC_(?:NO_VALID_FRAME|BAD_CRC|ADDRESS_MISMATCH|IDENTITY_UNVERIFIED)/.test(e.adapterReply)){
    if(current()&&!e.adapterReply&&/antwortet nicht auf/i.test(e.message)){st.adapterNoReply=true;st.programmerConfirmed=false;autoReconnectSuppressed=true;cancelAutoReconnect();}
    throw e;
   }
   return false;
  }
 }
 function startRecoveredPlcMonitor(){
  if(st.port?.transport==='ble'||!st.psscRamRecovery||st.bridgeBoard!=='ESP32-C3 SuperMini'||!st.uid?.hex||!/\bv0\.41\.(?:[6789]|10|11)\b(?!\.)/.test(debugTrace.versionReply?.raw||''))return;
  st.plcRecoveryMonitor={port:st.port,session:st.sessionIndex,uid:st.uid.hex,started:Date.now(),last:0,samples:0,stable:false};
 }
 async function monitorRecoveredPlc(){
  const m=st.plcRecoveryMonitor;
  if(!m||m.port!==st.port||m.session!==st.sessionIndex||m.uid!==st.uid?.hex||Date.now()-m.last<(m.stable?10000:5000))return false;
  try{
   const cfg=await readRegOnce(0x06,1100);
   if(!(cfg&4)){const e=Error('PLC-Bit im RAM verloren');e.code='RAM_PROFILE_LOST';throw e;}
   m.last=Date.now();m.samples++;m.cfg=cfg;
   if(!m.stable&&m.last-m.started>=60000){if(await readCalibrationUid(readRegOnce)!==m.uid){const e=Error('UID während PLC-Stabilitätsprüfung geändert');e.code='RAM_PROFILE_LOST';throw e;}m.stable=true;debugAppend('events',{kind:'plcRecoveryMonitor',status:'60s-observed',uid:m.uid,samples:m.samples,cfg});logging('PLC-RAM über 60 s beobachtet; keine zusätzliche Wartezeit, kein NVM-Schreiben.');}
   return true;
  }catch(e){debugAppend('errors',{kind:'plcRecoveryMonitor',uid:m.uid,samples:m.samples,lastCfg:m.cfg??null,error:e.message});st.plcRecoveryMonitor=null;if(!e.adapterReply&&/antwortet nicht auf/i.test(e.message)){st.adapterNoReply=true;st.programmerConfirmed=false;autoReconnectSuppressed=true;cancelAutoReconnect();}throw e;}
 }
 async function connectBridgeChip({autoProbe=false,directI2c=false,forceCold=false,ramOnlyRecovery=false}={}){
  checkSensorSearchStop();
  st.bridgeRxNote='';
  performanceBlankAccess=null;
  st.bridgeColdStart=null;st.bridgeV2BlankStart=null;st.bridgeV2I2cStart=null;
  st.bridgePlcAttempts=[];st.plcNoEdgeHold=null;st.bridgeEffectiveBaud=null;st.bridgeWarmAccess=null;st.plcRecoveryMonitor=null;st.bridgeR5Access=null;st.psscRamRecovery=false;
  const port=st.port,session=st.sessionIndex;
  // PLC START opens the short NVM startup window on a physically wired
  // VDD load switch (ESP32-C3 GPIO10 / Pro Micro D7). The user must have
  // enabled sensor power control. Do not invoke I2C START on auto-probes.
  const power=!!st.sensorPowerEnabled&&(!autoProbe||st.iface==='plc');
  const recoveryAllowed=!autoProbe||(nvmSessionBetaSupported()&&power&&!shouldConfirmPageLeave(st));
  if(autoProbe&&power)logging('Auto-Connect: PLC START über konfigurierte VDD-Schaltung.');
  if(st.iface==='i2c'){
   if(!st.bridgeI2c)throw Error('I²C benötigt ESP32-C3 v0.10 oder Pro Micro v0.27.');
   if(power){
    if(st.bridgePlcIo)await exchange('PLC IO '+($('plcGpio4Mode').checked?st.bridgePlcIo:'SPLIT'));
    await exchange('PLC_BAUD '+$('plcBaud').value);
   }
   if(directI2c&&!power)throw Error('Direkter I²C-Kaltstart benötigt aktivierten Lastschalter.');
   const legacy=directI2c&&bridgeV2LegacyI2c();
   const command=directI2c&&!legacy?'I2C COLD START':power?'I2C START':'I2C ACCESS';
   const attempt={command,port,session,report:null,error:null,legacy};
   st.bridgeV2I2cAttempt=attempt;
   let reply;
   try{reply=await exchange(command,10000);}
   catch(e){attempt.error=e.message;attempt.report=ELMOS_BRIDGE_V2.i2cStartReport(e.adapterReply||'');throw e;}
   checkSensorSearchStop();
   attempt.report=legacy?ELMOS_BRIDGE_V2.legacyI2cStartReport(reply):ELMOS_BRIDGE_V2.i2cStartReport(reply);
   logging('I²C-Startnachweis '+command+': '+JSON.stringify(attempt.report));
   if(directI2c&&!attempt.report.direct){
    // Access can still be usable. Do not fabricate a proof; complete normal
    // read-only detection so the operator can inspect the actual reply.
    logging('V2: direkter I²C-Kaltstart nicht bestätigt: '+attempt.report.reason);
   }
   if(reply.includes('RAM_ENABLE=1'))logging('I²C für diese Sitzung über One-Wire im RAM aktiviert.');
   st.measurementPeriod=await readReg(0x0E);
   await detect({requireUid:autoProbe||st.bridgeI2cNvm});
   if(power&&attempt.report.direct&&st.chip&&st.uid?.hex&&
      st.port===port&&st.sessionIndex===session){
    const uid=st.uid.hex;
    if(st.bridgeGenericRam&&st.bridgeI2c){
     try{
      const liveUid=await readCalibrationUid(),repeatUid=legacy?await readCalibrationUid():liveUid;
      attempt.uid=liveUid;
      if(liveUid===uid&&repeatUid===uid&&st.uid?.hex===uid&&st.port===port&&st.sessionIndex===session)
       st.bridgeV2I2cStart={port,session,uid,direct:true,legacy};
      else attempt.error='UID oder USB-Sitzung nach direktem I²C-Start nicht bestätigt.';
     }catch(e){attempt.error='UID-Rücklesung: '+e.message;}
    }
    // Normal NVM authorization retains its original predicate.
    if(i2cNvmSupported()&&i2cColdStartReply(reply))st.bridgeColdStart={port,session,uid,iface:'i2c'};
    renderStatus();
   }
   return;
  }
  st.bridgeSinglePin=!!st.bridgePlcIo&&$('plcGpio4Mode').checked;
  if(st.bridgePlcIo)await exchange('PLC IO '+(st.bridgeSinglePin?st.bridgePlcIo:'SPLIT'));
  const preferred=$('plcBaud').value==='25000'?25000:100000;
  const labVariant=owLabBusy&&owLabVariant?.adapter==='bridge'?owLabVariant:null;
  const rates=labVariant?.rate?[labVariant.rate]:st.bridgeBoard==='ESP32-C3 SuperMini'?[preferred,preferred===100000?25000:100000]:[preferred];
  const retryable=e=>/PLC_(NO_VALID_FRAME|BAD_CRC|ADDRESS_MISMATCH|IDENTITY_UNVERIFIED)/.test(e.message);
  const attemptAccess=async(rate,recover)=>{
   checkSensorSearchStop();
   if(st.port!==port||st.sessionIndex!==session||st.closing)throw Error('USB-Verbindung während PLC-Erkennung geändert');
   const attempt={at:new Date().toISOString(),requestedBaud:rate,recover,command:recover?(power?'PLC RECOVER START':'PLC RECOVER'):(power?'PLC START':'PLC ACCESS'),
    vddSwitchConfigured:power,vddPhysicalMeasurement:null,startupWindowMs:null,addressProbes:[]};
   st.bridgePlcAttempts.push(attempt);
   logging('PLC-Erkennung: '+rate/1000+' kBd, '+attempt.command+', GPIO'+(st.bridgeSinglePin?'4':'4/5/6')+', '+(power?'GPIO10-Lastschalter angefordert (VDD nicht gemessen)':'keine automatische VDD-Unterbrechung'));
   await exchange('PLC_BAUD '+rate);checkSensorSearchStop();
   try{
    const ramRecovered=await bridgeAccess({power,recover});checkSensorSearchStop();
    attempt.ramRecoveryReported=ramRecovered===true;
    attempt.result='access-confirmed';attempt.address='0x'+h(st.plcAddress);
    if(!st.bridgeEffectiveBaud&&!recover)st.bridgeEffectiveBaud=rate;
    attempt.effectiveBaud=st.bridgeEffectiveBaud;
    if(!st.bridgeEffectiveBaud&&recover)logging('Recovery kann intern eine andere Baudrate verwenden; alte Firmware meldet diese nicht zurück.');
    st.bridgeRxNote='';
    return true;
   }catch(e){
    attempt.result='failed';attempt.error=e.message;
    if(typeof e.adapterReply==='string'){attempt.startReply=e.adapterReply;logging('PLC-Startantwort vollständig: '+e.adapterReply);}
    debugAppend('events',{kind:'plcAccessError',command:attempt.command,error:e.message,raw:e.adapterReply||null});
    if(!(retryable(e)||retryable({message:e.adapterReply||''}))||st.closing||st.port!==port||st.sessionIndex!==session)throw e;
    checkSensorSearchStop();
    if(blankFirmwareHandoff(attempt)){
     attempt.result='blank-handoff';
     return false; // caller independently verifies and enters blank path
    }
    if(attempt.startReply?.includes('# PLC_BLANK_AFE '))throw Error('Unvollständiger oder widersprüchlicher Firmware-Blank-Handoff. Kein weiterer automatischer Neustart.');
    checkSensorSearchStop();await noteBridgeRx(attempt);checkSensorSearchStop();
    return false;
   }
  };
  let found=false,earlyRecoveryTried=false;
  const warmEligible=!forceCold&&!labVariant&&!owLabBusy&&!demoEnabled&&!hasUnresolvedNvmJournal()&&st.port?.transport!=='ble'&&st.bridgeSinglePin&&st.bridgeBoard==='ESP32-C3 SuperMini'&&/\bv0\.41\.[6789]\b(?!\.)/.test(debugTrace.versionReply?.raw||'');
  if(warmEligible)found=await tryWarmPlcAccess();
  checkSensorSearchStop();
  const warm=found;
  if(ramOnlyRecovery&&!found){
   if(!power||!st.bridgeSinglePin||!st.bridgePsscRam||!debugTrace.bridgeInfo?.capabilities?.includes('PLC_START_SYNC_V1'))throw Error('RAM-Recovery benötigt GPIO4 und konfigurierten GPIO10-Lastschalter.');
   for(let n=1;n<=3;n++){
    checkSensorSearchStop();
    if(st.port!==port||st.sessionIndex!==session||!st.readerAlive||st.closing)throw Error('USB-Sitzung geändert.');
    const attempt={at:new Date().toISOString(),command:'PLC START',requestedBaud:100000,number:n,result:'pending',addressProbes:[],vddPhysicalMeasurement:null};st.bridgePlcAttempts.push(attempt);
    await exchange('PLC_BAUD 100000');checkSensorSearchStop();
    try{await bridgeAccess({power:true,recover:false});checkSensorSearchStop();attempt.result='access-confirmed';attempt.effectiveBaud=st.bridgeEffectiveBaud;found=true;break;}
    catch(e){attempt.result='failed';attempt.error=String(e.message||e);attempt.startReply=e.adapterReply||null;
     if(!e.adapterReply||!/(?:^|[\r\n])!BRIDGE PLC_NO_VALID_FRAME(?:[\r\n]|$)/.test(e.adapterReply)||/PLC_(?:BAD_CRC|ADDRESS_MISMATCH|IDENTITY_UNVERIFIED)|PLC ACCESS ADDR=|HANDOFF VERIFIED/.test(e.adapterReply))throw e;
     if(n<3)await sleep(750);
    }
   }
   if(!found)throw Error('RAM-Recovery: drei normale Startversuche ohne Antwort. Erweiterte R5-Diagnose separat starten.');
  }
  if(found){/* Preserve the current baud; no PLC START. */}
  else if(labVariant?.mode==='recovery'){
   if(!power||!st.bridgePsscRam)throw Error('Recovery-Variante nicht unterstützt oder VDD-Steuerung fehlt');
   st.psscRamRecovery=true;
   found=await attemptAccess(rates[0],true);
  }else for(const rate of rates){
   if(await attemptAccess(rate,false)){found=true;break}
   const last=st.bridgePlcAttempts.at(-1);
   if(!labVariant&&await startEsp32BlankSensor(last,{initializeMeasurement:forceCold&&!autoProbe}))return;
   if(!labVariant&&blankFirmwareHandoff(last))throw Error('Bestätigter Firmware-Blank-Handoff konnte nicht übernommen werden. Kein weiterer automatischer Neustart.');
   // Hardware matrix: on ESP32 v0.14 a normal no-frame start was 0/6,
   // while RAM recovery was 6/6 on the 4-ms sensor. Keep normal start
   // first for an unknown DUT and never recover automatically on background probes.
   const noEdges=last?.addressProbes?.length===2&&last.addressProbes.every(p=>p.result==='PLC_NO_VALID_FRAME'&&p.edges===0);
   if(!labVariant&&recoveryAllowed&&!earlyRecoveryTried&&power&&st.bridgePsscRam&&st.bridgeBoard==='ESP32-C3 SuperMini'&&noEdges&&last.error?.includes('PLC_NO_VALID_FRAME')){
    earlyRecoveryTried=true;st.psscRamRecovery=true;
    logging('PLC: keine Antwortflanken; geprüfte PSSC-RAM-Freigabe vor zweiter Normal-Baudrate.');
    if(await attemptAccess(rate,true)){found=true;break;}
    // A failed recovery is not proof of an unmodified RAM configuration.
    // Keep recovery restrictions for the rest of this connection.
    st.psscRamRecovery=true;
   }
  }
  // Recovery changes volatile sensor RAM. Keep the current opt-in/manual
  // restriction and try both ordinary rates before any recovery.
  if(!labVariant&&!found&&recoveryAllowed&&power&&st.bridgePsscRam&&st.bridgePlcAttempts.some(a=>a.error?.includes('PLC_NO_VALID_FRAME'))){
   st.psscRamRecovery=true;
   logging('PLC: normale Baudraten erfolglos; PSSC-Freigabe nur im Sensor-RAM.');
   for(const rate of rates){if(earlyRecoveryTried&&rate===rates[0])continue;if(await attemptAccess(rate,true)){found=true;break}}
  }
  if(!found){
   const attempts=st.bridgePlcAttempts;
   if(!labVariant&&power&&st.port?.transport!=='ble'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&st.bridgeSinglePin&&/\bv0\.41\.[6789]\b(?!\.)/.test(debugTrace.versionReply?.raw||'')&&allPlcStartsLow(attempts)){
    st.plcNoEdgeHold=st.sessionIndex;cancelAutoReconnect();
    logging('Auto-Connect pausiert: alle vier Startpfade GPIO4 LOW / keine Empfangsflanken. Manuelle Initialisierung oder geführte Diagnose weiterhin möglich.');
    debugAppend('events',{kind:'plcNoEdgeHold',reason:'all-starts-low-no-edges',session:st.sessionIndex,attempts:attempts.length});
   }
   const zero=attempts.some(a=>a.addressProbes.some(p=>p.result==='CRC_OK'&&p.word==='0x0000'));
   const hint=zero?'CFG_AFE1=0x0000 mit gültiger CRC; Pflichtbit 11 fehlt. Keine Schreibfreigabe.':
     'Keine bestätigte Chipantwort. Baudrate, AODO, GPIO10-Lastschalter und One-Wire-Startfenster prüfen.';
   st.bridgeRxNote=hint+' Details für jede Baudrate/Adresse im USB-Protokoll.';
   throw Error('PLC-Erkennung fehlgeschlagen: '+hint+' '+(attempts.at(-1)?.error||''));
  }
  checkSensorSearchStop();
  let ramOnlyUid=null;
  if(ramOnlyRecovery){
   const cfg=await readRegOnce(0x06,1100);ramOnlyUid=await readCalibrationUid(readRegOnce);
   if(!(cfg&4)||((cfg>>8)&0x7E)!==st.plcAddress||!/^[0-9A-F]{12}$/.test(ramOnlyUid)||(parseInt(ramOnlyUid.slice(0,4),16)&0xFFF8)!==0x0020||/^(?:0{8}|F{8})$/.test(ramOnlyUid.slice(4))||ramOnlyUid!==await readCalibrationUid(readRegOnce))throw Error('RAM-Freigabe oder UID nicht bestätigt. Kein weiterer Kaltstart.');
   st.psscRamRecovery=true;st.bridgeColdStart=null;st.bridgeR5Access=null;
   debugAppend('events',{kind:'sscRamRecoveryVerified',uid:ramOnlyUid,cfg,baud:st.bridgeEffectiveBaud,nvmWrites:0});
  }
  if(st.bridgePsscRam){
   // The bridge has already verified address and CRC on AFE, ADC and CFG.
   st.plcAddressVerified=true;st.plcAddressSource='ESP32: CFG_SPI_I2C + CFG_PADS1 / CRC8';
   try{st.measurementPeriod=await readReg(0x0E,1600)}
   catch(e){logging('ESP32: CFG_PERIOD nicht lesbar: '+e.message)}
  }
  try{
   logging('PLC-Firmwarezugriff bestätigt; Browser-Registererkennung startet. Adresse 0x'+h(st.plcAddress)+' · Baud '+(st.bridgeEffectiveBaud||'unbekannt'));
   await detect({requireUid:autoProbe||st.bridgeBoard==='ESP32-C3 SuperMini'});checkSensorSearchStop();
  }catch(e){
   const detail={kind:'plcHostDetectionFailed',error:e.message,raw:e.adapterReply||null,lastPlcReply:st.lastPlcReply,baud:st.bridgeEffectiveBaud,address:st.plcAddress};
   debugAppend('events',detail);logging('PLC-Firmwarezugriff OK, Browser-Erkennung fehlgeschlagen: '+JSON.stringify(detail));
   throw e;
  }
  if(warm&&st.bridgeWarmAccess?.uid!==st.uid?.hex){st.chip=false;stopLive();throw Error('UID nach Warmzugriff nicht bestätigt.');}
  if(ramOnlyRecovery&&ramOnlyUid!==st.uid?.hex){st.chip=false;stopLive();throw Error('UID nach RAM-Recovery geändert.');}
  if(!ramOnlyRecovery&&!warm&&st.bridgeCalibrationNvm&&power&&st.chip&&st.uid?.hex&&st.port===port&&st.sessionIndex===session){
   st.bridgeColdStart={port,session,uid:st.uid.hex,iface:'plc',method:st.psscRamRecovery?'ram-assisted':'direct-or-cookie'};
   renderStatus();
  }
  if(!warm&&st.bridgeR5Access&&st.uid?.hex){
   const profile={uid:st.uid.hex,baud:st.bridgeEffectiveBaud,address:st.plcAddress,startupDelayUs:1500,gapUs:20,powerOffMs:1000,at:new Date().toISOString()};
   try{lsSet('elmos-last-r5-profile-v1',JSON.stringify(profile));}catch(_){}
   debugAppend('events',{kind:'plcRecoveryProfile',...profile});
  }
  startRecoveredPlcMonitor();
  if(aodoSdaRecoveryActive()&&aodoSdaTrialRecord())show('connMsg','SDA-Sensor über temporäre One-Wire-Recovery verbunden. Regulärer Start nicht nachgewiesen. Nach Neustart erneut verbinden; SDA-Recovery-Zugriff prüfen. Kein automatisches NVM-Schreiben.','warn');
  else if(st.psscRamRecovery&&!bridgeColdStartVerified())show('connMsg','Sensor über temporäre One-Wire-Freigabe verbunden. Live-Messung und RAM-Kalibrierung sind bereit; NVM bleibt schreibgeschützt.','success');
 }

 // CRC8 verification follows DS 25DS0170E.04, chapter 6.4.5.6.1:
 // CRC8 over read address, header/CRC4, slave preamble 0x02 and data.
 // Confirmed against the datasheet 0x6A/0x1234 => 0x65 example and
 // Jürg's 0x1C/0x0000 => 0x35 frame. CRC valid != plausible register.
 const afeBits=w=>({
  bit11:(w>>>11)&1,binary:w.toString(2).padStart(16,'0'),pga1:w&3,
  offset:(w>>>2)&31,pga2:(w>>>7)&15,reservedHigh:(w>>>12)&15
 });
 // Legacy GPIO trace fallback: only for a completed CRC/no-frame response.
 // Ordinary read retries are handled by the serialized exchange policy above.
 function diagnosticReadRetryAllowed(port,session,uid,slave,error){
  const explicitAdapterFailure=typeof error?.adapterReply==='string'&&error.adapterReply.split(/[\r\n]+/).some(line=>/^!BRIDGE PLC_(?:BAD_CRC|NO_VALID_FRAME)\b/.test(line.trim()));
  const checkedCrcFailure=/^CRC8-Prüfung fehlgeschlagen bei Register 0x/i.test(String(error?.message||''));
  return sessionLogEnabled&&!demoEnabled&&!!port&&!!uid&&st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.plcAddress===slave&&st.iface==='plc'&&st.chip&&st.readerAlive&&st.programmerConfirmed&&!st.closing&&!st.sensorLost&&!st.responseWait&&!recoveryBlocked()&&!recoveryBusy()&&!st.ramWriteScope&&!st.calCapturePending&&!st.nvmWorking&&!st.writing&&!st.calTask&&!st.afeWriteActive&&(explicitAdapterFailure||checkedCrcFailure);
 }
 async function readReg(addr,timeoutMs=2500){
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex,slave=st.plcAddress;
  try{return await readRegOnce(addr,timeoutMs)}catch(error){
   perf.invalidate();
   if(error.readRetryHandled||!diagnosticReadRetryAllowed(port,session,uid,slave,error))throw error;
   // The app decides; only one repeat. Firmware never retries autonomously.
   const incident=sessionCaptureActive()?sessionCapture.record:null;
   const frame=P.plcRead(addr,1,slave);
   const command=P.plcHostCommand(frame,st.plcHostFormat);
   const match=/^PLC ([0-9A-F]{8}\.)$/i.exec(command);
   const canTrace=incident&&incident.gpioTraces.length<4&&port.transport!=='ble'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&st.bridgeSinglePin&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_READ_TRACE_V1')&&window.HandshakeTrace&&match;
   if(!canTrace)return await readRegOnce(addr,timeoutMs);
   const traceCommand='PLC LAB TRACE READ '+match[1].toUpperCase();
   let raw='',traceError=null,sent=false;
   try{
    raw=await exchange(traceCommand,Math.max(timeoutMs,10000),()=>{
     if(!diagnosticReadRetryAllowed(port,session,uid,slave,error)||!st.bridgeSinglePin||st.port.transport==='ble')throw Error('GPIO4-Wiederholung: Sitzung nicht mehr freigegeben.');
     sent=true;
    });
   }catch(e){traceError=e;raw=e.adapterReply||''}
   if(!sent)throw traceError||Error('GPIO4-Wiederholung nicht ausgeführt.');
   let parsed=null;try{parsed=window.HandshakeTrace.parse(raw,2)}catch(_){}
   const valid=parsed?.f?.KIND==='READ'&&parsed.f.RESTORED==='1'&&parsed.f.CLEANUP==='ESP_OK'&&parsed.frames.length===1&&parsed.frames[0].bytes===match[1].slice(0,8).toUpperCase()&&raw.split(/\r?\n/).includes('# HS END');
   if(!valid){
    if(raw&&incident.gpioTraces.length<4)incident.gpioTraces.push({at:new Date().toISOString(),address:'0x'+h(addr),firmware:st.firmware,status:'Unvollständig / abgelehnt',raw:raw.slice(0,16000)});
    // A missing cleanup acknowledgement cannot authorize continued calibration.
    stabilityReconnectHold=true;cancelAutoReconnect();if(st.port===port&&st.sessionIndex===session){markSensorUnavailable('GPIO4-Diagnoseende nicht bestätigt. Programmer neu verbinden.');st.programmerConfirmed=false;renderStatus();}
    throw traceError||Error('GPIO4-Diagnoseende nicht bestätigt. Programmer neu verbinden.');
   }
   incident.gpioTraces.push({at:new Date().toISOString(),address:'0x'+h(addr),firmware:st.firmware,status:parsed.ok?(parsed.complete?'Antwort gültig gemeldet':'Antwort gemeldet, Trace unvollständig'):'Lesen fehlgeschlagen',raw});
   if(!parsed.ok)throw Object.assign(Error(parsed.result||'GPIO4-Wiederholung fehlgeschlagen'),{adapterReply:parsed.result});
   if(!/^[0-9A-F]{2} [0-9A-F]{2} [0-9A-F]{2}$/.test(parsed.result))throw Error('GPIO4-Wiederholung: Antwortformat ungültig.');
   if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||st.plcAddress!==slave)throw Error('Sensorverbindung während GPIO4-Wiederholung geändert.');
   return await readRegOnce(addr,timeoutMs,parsed.result+'\r\n:\r\n');
  }
 }
 async function readRegOnce(addr,timeoutMs=2500,tracedReply=null){
  if(!st.port)throw Error('SSP3-Port nicht verbunden');
  if(!Number.isInteger(addr)||addr<0||addr>0xFE||addr%2)throw Error('Ungültige Registeradresse');
  let result;
  if(st.iface==='plc'){
   const command=P.plcHostCommand(P.plcRead(addr,1,st.plcAddress),st.plcHostFormat),reply=tracedReply??await exchange(command,timeoutMs);
   const frame={at:new Date().toISOString(),address:addr,command,rawReply:reply.slice(0,1000),status:'parsing'};
   st.lastPlcReply=frame;
   try{
    const bytes=P.readData(reply,3);
    result=(bytes[0]<<8)|bytes[1];
    const readHeader=P.crc4([st.plcAddress|1,addr,0],20);
    const crc8Expected=P.crc8PLC([addr,readHeader,0x02,bytes[0],bytes[1]]);
    const crc8Valid=bytes[2]===crc8Expected;
    Object.assign(frame,{status:'parsed',word:result,bytes:bytes.slice(),
      crc8Rx:bytes[2],crc8Expected,crc8IndependentCheck:crc8Valid?'valid':'invalid'});
    if(addr===R_AFE||st.diagRunning)
     logging('1-Wire 0x'+h(addr)+': Daten '+bytes.map(v=>h(v)).join(' ') +
      ', Wort=0x'+h(result,2)+', CRC8 '+(crc8Valid?'OK':'FEHLER')+
      ' (erwartet 0x'+h(crc8Expected)+')');
    if(!crc8Valid)throw Error('CRC8-Prüfung fehlgeschlagen bei Register 0x'+h(addr)+
      ': empfangen 0x'+h(bytes[2])+', erwartet 0x'+h(crc8Expected));
   }catch(e){
    Object.assign(frame,{status:'malformed',error:e.message});
    sessionProtocolFailure(addr,e,command,reply);
    logging('1-Wire 0x'+h(addr)+': ungültiges Antwortformat: '+e.message);
    throw e
   }
  }else if(st.iface==='i2c'){
   const cmd=st.adapterKind==='bridge'?'I2C READ '+h(addr):P.i2cRead(addr);
   const bytes=P.readData(await exchange(cmd,timeoutMs),2);
   result=bytes[0]|(bytes[1]<<8)
  }else{
   const bytes=P.readData(await exchange(P.spiRead(addr)),4);
   result=(bytes[2]<<8)|bytes[3]
  }
  st.regs[addr]=result;debugRead('ramReads',addr,result);return result
 }
 function decodeSafeAFE(w){
  if(w===0){
   // A zero AFE is not valid for measurement/write preflight. Communication
   // is established independently through UID, CRC and configuration reads.
   const missing=Error('CFG_AFE1 antwortet mit 0x0000; Pflichtbit 11 fehlt. Keine Schreibfreigabe.');
   missing.code='AFE_ZERO_READBACK';
   throw missing;
  }
  if(!(w&0x0800))throw Error('CFG_AFE1=0x'+h(w,2)+': Pflichtbit 11 ist 0; keine Schreibfreigabe');
  const g=P.decAFE(w);
  if(!P.goodG(g))throw Error('AFE-Codes in CFG_AFE1=0x'+h(w,2)+' nicht für Schreibfreigabe bestätigt');
  return g
 }
 function formatChipDiag(d){
  if(!d)return 'Noch keine Chipdiagnose.';
  const lines=[
   'E703.11 – lesende Chipdiagnose / '+d.reason,
   'Zeit: '+d.at+' · Schnittstelle: '+d.interface,
   'Kein Register wurde durch die Diagnose beschrieben.',
   'CRC8: wird anhand der dokumentierten 1-Wire-Leseantwort unabhängig geprüft; gültige CRC8 allein garantiert keine plausible Chipkonfiguration.',
   ''
  ];
  for(const p of d.probes){
   const frame=p.frame;
   if(p.error){lines.push('0x'+h(p.addr)+' '+p.name+': LESEFEHLER: '+p.error);
    if(frame?.rawReply)lines.push('  Rohantwort: '+frame.rawReply.replace(/[\r\n]+/g,' / '));continue}
   lines.push('0x'+h(p.addr)+' '+p.name+': 0x'+h(p.value,2)+
    (frame?.bytes?' · RX-Bytes '+frame.bytes.map(v=>h(v)).join(' ')+' · CRC8-Byte 0x'+h(frame.crc8Rx):''));
   if(p.addr===R_AFE){
    const a=afeBits(p.value),g=P.decAFE(p.value);
    lines.push('  Binär: '+a.binary+' · Bit11='+a.bit11+' · PGA1-Code='+a.pga1+
      ' · Offset-Code='+a.offset+' · PGA2-Code='+a.pga2+
      (a.pga2>=8?' (10×-Codierungsfamilie)':'')+' · Bits15:12='+a.reservedHigh);
    lines.push('  UI-Decodierung: PGA1='+g.pga1+', PGA2='+g.pga2+', Offset='+g.offset+', s_pga1_inv='+g.bridgeInvert);
   }
   if(frame?.crc8IndependentCheck)lines.push('  CRC8: '+frame.crc8IndependentCheck+' · erwartet 0x'+h(frame.crc8Expected??0));
   if(frame?.rawReply)lines.push('  Rohantwort: '+frame.rawReply.replace(/[\r\n]+/g,' / ').slice(0,240))
  }
  const reads=d.probes.filter(p=>p.addr===R_AFE&&!p.error).map(p=>p.value);
  const distinct=[...new Set(reads)];
  lines.push('');
  if(!reads.length)lines.push('ERGEBNIS: CFG_AFE1 konnte nicht gelesen werden.');
  else if(distinct.length!==1)lines.push('ERGEBNIS: CFG_AFE1 wechselt zwischen Leseversuchen. Kommunikationsproblem möglich.');
  else if(!(distinct[0]&0x0800))lines.push('ERGEBNIS: CFG_AFE1 wiederholt mit Bit11=0 gelesen. Keine Schreibfreigabe; mit Elmos-PSSC vergleichen.');
  else lines.push('ERGEBNIS: CFG_AFE1 '+reads.length+'× gleich mit Bit11=1 gelesen.');
  lines.push('Gültige CRC8 bestätigt nur die Datenintegrität des Frames. Die Register-Plausibilität muss separat geprüft werden.');
  return lines.join('\n')
 }
 async function runChipDiagnostics(reason='Manuelle Diagnose'){
  return withProgress('Chipdiagnose läuft',()=>runChipDiagnosticsOperation(reason));
 }
 async function runChipDiagnosticsOperation(reason){
  if(!st.port||st.closing)throw Error('Zuerst den SSP3-USB-Port verbinden');
  if(st.diagRunning||st.startupRunning||st.magicRunning||st.powerCycleRunning||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive)
   throw Error('Diagnose nicht während eines Schreib- oder Wartungsvorgangs durchführen');
  st.diagRunning=true;
  const previousLive=st.live;
  if(previousLive){stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{})}
  const d={at:new Date().toISOString(),interface:st.iface,reason,probes:[]};
  st.chipDiag=d;
  $('chipDiagDetails').open=true;
  $('chipDiagRead').disabled=true;
  $('chipDiagResult').textContent='Nur lesende Registerdiagnose läuft …';
  try{
   for(const [addr,name] of [[R_AFE,'CFG_AFE1'],[R_AFE,'CFG_AFE1'],[R_AFE,'CFG_AFE1'],
    [0x1A,'CFG_AFE0'],[0x1E,'CFG_AFE2'],[0x2A,'ADC_S']]){
    const p={addr,name},previousFrame=st.lastPlcReply;
    try{p.value=await readReg(addr)}catch(e){p.error=e.message}
    if(st.iface==='plc'&&st.lastPlcReply!==previousFrame)p.frame={...st.lastPlcReply};
    d.probes.push(p);
    $('chipDiagResult').textContent=formatChipDiag(d)
   }
   logging('Chipdiagnose: '+d.probes.filter(p=>!p.error).length+'/'+d.probes.length+' Leseversuche erfolgreich.');
   return d
  }finally{
   st.diagRunning=false;
   $('chipDiagRead').disabled=false;
   $('chipDiagResult').textContent=formatChipDiag(d);
   if(previousLive&&!st.manualLivePause&&st.chip&&st.port&&!st.closing)startLive()
  }
 }
 // Diagnostic UID is not measurement readiness. Only restore this chip's
 // verified EEPROM settings; never substitute a generic AFE configuration.
 function showReadOnlySensor(){
  show('connMsg','E703.11 '+st.readOnlySensor+' antwortet. CFG_AFE1 = 0x0000: RAM-Initialisierung erforderlich.','warn');
  show('adcMsg','Live-Messung erst mit gültiger AFE-Konfiguration verfügbar.','warn');
 }
 async function startRamMeasurement(){
  return withProgress('Live-Messung wird vorbereitet',()=>startRamMeasurementOperation(),true);
 }
 async function startRamMeasurementOperation({esp32Blank=false,onPhase}={}){
  if(!st.port||!st.readOnlySensor||st.chip||st.closing||st.ramMeasurementStarting||
     (esp32Blank?(st.adapterKind!=='bridge'||st.bridgeBoard!=='ESP32-C3 SuperMini'||!st.bridgeGenericRam):st.adapterKind!=='ssp3')||
     st.iface!=='plc'||!st.plcAddressVerified||st.calTask||st.writing||st.nvmWorking||st.calStaged||st.calpoints.length)return false;
  const read=esp32Blank?readEsp32StartupRegister:readReg;
  const port=st.port,address=st.plcAddress,uid=st.readOnlySensor,session=st.sessionIndex;
  const sameConnection=()=>{
   if(st.port!==port||st.closing||st.plcAddress!==address||st.sessionIndex!==session)
    throw Error('Sensorverbindung während RAM-Wiederanlauf unterbrochen');
  };
  const assertUid=async()=>{
   sameConnection();
   if(await readCalibrationUid(read)!==uid)throw Error('Chip-UID während RAM-Wiederanlauf geändert');
   sameConnection();
  };
  const send=async(register,value)=>{
   sameConnection();
   return exchange(P.plcHostCommand(P.plcWrite(register,value,address),st.plcHostFormat));
  };
  const readWord=async(i,fast=false)=>{
   await send(0x4E,0x4C00|i*2);
   // Read only: match the existing firmware FIRST verification cadence.
   // Retain two consecutive idle-status reads; do not change programming waits.
   await nvmWaitIdle(1200,fast?0:12,fast?3:15,read);
   return read(0x48);
  };
  const changed=[];
  let restored=false,firstCalibration=false,firstIdleRequested=false;
  st.ramMeasurementStarting=true;st.ramRecoveryAttempted=true;st.ramRecoveryRetryable=false;
  // Never retain a previous DUT's original image during an initialization.
  st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;
  stopLive();renderStatus();
  try{
   // One additional read on missing response; no repeated RAM writes.
   for(let attempt=0;;attempt++){
    try{await assertUid();break}
    catch(e){if(attempt||!/PLC nothing received|Timeout/i.test(e.message))throw e;await sleep(100)}
   }
   const afeBefore=await read(R_AFE);
   if(afeBefore!==0)decodeSafeAFE(afeBefore);
   const fastRead=esp32Blank&&port.transport!=='ble'&&debugTrace.bridgeInfo?.capabilities?.includes('PLC_NATIVE_READ_LAB_V1')&&new URLSearchParams(location.search).get('perfNvmTiming')!=='0';
   const readCheckedOriginal=async fast=>{
    const words=[],originalStarted=Date.now();
    await assertUid();
    onPhase?.(fast?'Original-NVM lesen · schnelle Statusprüfung':'Original-NVM lesen',0,64);
    for(let i=0;i<64;i++){words.push(await readWord(i,fast));onPhase?.(fast?'Original-NVM lesen · schnelle Statusprüfung':'Original-NVM lesen',i+1,64);}
    logging('RAM-Initialisierung: physische NVM-Lesung 64 Wörter '+(Date.now()-originalStarted)+' ms · '+(fast?'kurze Statusintervalle':'Standardintervalle')+'.');
    if(h(words[1],2)+h(words[0],2)!==uid.slice(4))throw Error('EEPROM-UID ungültig. Keine RAM-Übernahme.');
    if(CAL.crc16(words)!==words[63]||CAL.crc8(words)!==(words[15]>>>8))throw Object.assign(Error('EEPROM CRC8/CRC16 ungültig. Keine RAM-Übernahme.'),{code:'NVM_READ_VERIFY'});
    onPhase?.('Original-NVM und Wiederholungslesung prüfen');
    // Repeat with conservative timing, independent of the fast initial read.
    for(const i of [0,1,15,16,17,18,19,20,21,22,CAL.SVDD_INDEX,28,63])
     if(await readWord(i,false)!==words[i])throw Object.assign(Error('EEPROM-Wiederholungslesung unstabil'),{code:'NVM_READ_VERIFY'});
    await assertUid();return words;
   };
   let words;
   try{words=await readCheckedOriginal(fastRead);}
   catch(error){
    // Only a fully completed read with a verification mismatch can be
    // retried. No fallback after a missing prompt, disconnect or UID change.
    if(!fastRead||error.code!=='NVM_READ_VERIFY')throw error;
    logging('Schnelle NVM-Lesung nicht bestätigt: '+error.message+'; vollständige Standardlesung vor RAM-Änderung.');
    words=await readCheckedOriginal(false);
   }
   onPhase?.('AFE und Messprofil im RAM initialisieren');
   firstCalibration=CAL.uncalibratedPressureBlank(words);
   if(esp32Blank&&!firstCalibration)
    throw Error('Original-NVM entspricht keinem bestätigten Erstabgleichprofil.');
   const afe=firstCalibration?words[28]|0x0800:words[28];
   decodeSafeAFE(afe);
   if(firstCalibration)logging('Erstabgleich erkannt: Druckpfad unkalibriert, Elmos-Temperaturbeispielprofil. AFE-Pflichtbit und Druck-ADC nur im RAM aktivieren.');
   if(afeBefore!==0&&afeBefore!==afe)throw Error('AFE im RAM weicht vom bestätigten EEPROM ab');
   const live=await readCalibrationProfile(read);
   if(live[R_AFE]!==afeBefore)throw Error('AFE während Diagnose geändert');
   if(![0,2].includes(words[16]&3)||![0,2].includes(live[4]&3))
    throw Error('Reservierte DSP-Druckkorrektur');
   if((live[4]&12)!==(words[16]&12))throw Error('Temperaturkorrektur im RAM weicht vom EEPROM ab');
   if((words[16]&3)===2||(words[16]&12)!==0){
    for(let i=31;i<=54;i++)
     if(await read(0x6C+(i-31)*2)!==words[i])
      throw Error('Bestehende DSP-Koeffizienten stimmen nicht mit dem EEPROM überein');
   }
   const period=words[21]||1;
   if(period===2)throw Error('Einzelmessungsprofil am SSP3 benötigt separate Freigabe');
   // DS 6.5.1.1: 00 disables ADC_S too; 10 is the only enabled mode.
   // Never activate a non-blank or unverified pressure profile here.
   const en=(live[4]&~3)|(firstCalibration?2:(words[16]&3));
   if((en&3)!==2)throw Error('Druck-ADC deaktiviert; kein bestätigtes Erstabgleichprofil.');
   const target={...live,[R_AFE]:afe,4:en,14:period};
   CAL.planCalibrationProfile(words,target,{recovery:true,allowOperatingChanges:true,filterCatalog:filterProfiles.map(f=>f[1])});
   const profile=[{address:R_AFE,before:afeBefore,after:afe},
    {address:0x04,before:live[4],after:en},{address:0x0E,before:live[14],after:period}];
   await assertUid();
   if(firstCalibration){
    // DS 6.5: idle -> configure -> start; blank CM has CFG_PERIOD=0.
    firstIdleRequested=true;
    await send(0x22,0x7BBA);
    const idleDeadline=Date.now()+1000;
    let idleStatus;
    do{await sleep(20);idleStatus=await read(0x36,500)}
    while(!(idleStatus&1)&&Date.now()<idleDeadline);
    if(!(idleStatus&1))throw Error('Erstabgleich: CMD idle nicht bestätigt.');
   }
   for(const entry of profile){
    if(await read(entry.address)!==entry.before)throw Error('RAM-Profil während Diagnose geändert');
    if(entry.before===entry.after)continue;
    await assertUid();changed.push(entry);
    await send(entry.address,entry.after);
    if(await read(entry.address)!==entry.after)throw Error('RAM-Rücklesen fehlgeschlagen bei Register 0x'+h(entry.address));
   }
   if(!CAL.sameMeasurementProfile(target,await readCalibrationProfile(read)))throw Error('RAM-Messprofil nach Wiederanlauf verändert');
   await assertUid();
   await read(0x2A); // clear old ADC_S event before CMD start
   await send(0x22,0x8B93);
   st.measurementStarts=(st.measurementStarts||0)+1;
   const deadline=Date.now()+1600;
   let status;
   do{await sleep(30);status=await read(0x36,500)}
   while(!(status&2)&&Date.now()<deadline);
   if(!(status&2))throw Error('Der Sensor meldet keine neue ADC_S-Messung (STATUS 0x'+h(status,2)+', CFG_EN 0x'+h(await read(0x04),2)+')');
   await read(0x2A);await assertUid();
   st.measurementPeriod=period;st.measurementStatus=status;
   st.coldStartAfeRestored=changed.length>0;
   await detect({requireUid:true});
   if(st.uid?.hex!==uid||st.uid.ser0!==words[0]||st.uid.ser1!==words[1])
    throw Error('Chip-UID nach RAM-Wiederanlauf nicht bestätigt');
   await assertUid();
   // The same complete CM image has passed CRC8/CRC16, repeat reads and
   // physical UID checks. Reuse it only for this port/session/UID.
   // No NVM write permission is granted; the final writer re-reads all 64 words.
   const backup=Object.freeze(words.slice());
   if(nvmSessionBetaSupported())st.nvmSessionOriginal={port,session,uid,words:backup,original:window.ELMOS_NVM_SESSION.verifyOriginal(CAL,uid,backup)};
   st.nvmBackup=backup;st.nvmBackupVerified=true;
   st.nvmBackupProof={port,session,uid,words:backup,readAt:new Date().toISOString(),source:'ram-initialization'};
   st.liveUserIdProof={port,session,uid,value:backup[30]};renderLiveUserId();
   st.calImage=null;
   st.readOnlySensor=null;restored=true;
   // UI and local backup history only: no new USB transaction.
   try{
    expert.afterNvmScan();
    show('backupMsg','Original-NVM bereits bei Sensorinitialisierung gelesen und geprüft.','success');
    show('backupProgress','64 / 64 Wörter – aus aktueller Sensorinitialisierung übernommen.');
    show('nvmMsg','Original-NVM (64 Wörter, UID, CRC8/CRC16) geprüft. Vor Programmierung erfolgt eine unabhängige Rücklesung.','success');
   }catch(e){logging('NVM-Anzeige/Backup-Historie: '+e.message)}
   logging('Geprüftes Original-NVM für diese USB-Sitzung übernommen; keine erneute EEPROM-Lesung zur Vorabprüfung.');
   show('connMsg',esp32Blank?'ESP32: Sensor im RAM gestartet. Live-Messung verfügbar.':
    firstCalibration?'Erstabgleich: SSC initialisiert, Original-EEPROM geprüft. Sensor messbereit. Keine NVM-Programmierung.':
    'Live-Messung automatisch aus dem geprüften EEPROM-Profil gestartet. Keine NVM-Programmierung.','success');
   return true;
  }catch(error){
   st.chip=false;stopLive();st.uid=null;st.adc=null;st.dsp=null;st.boot=null;st.coldStartAfeRestored=false;
   st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;
   let restoreError=false;
   if(firstIdleRequested&&changed.length){
    try{await assertUid();await send(0x22,0x7BBA);}
    catch(_){restoreError=true;}
   }
   for(const entry of changed.reverse()){
    try{
     await assertUid();await send(entry.address,entry.before);
     if(await read(entry.address)!==entry.before)restoreError=true;
    }catch(_){restoreError=true;}
   }
   st.measurementPeriod=null;st.measurementStatus=null;
   // Only a transport failure before any write may trigger another startup profile.
   st.ramRecoveryRetryable=changed.length===0&&!firstIdleRequested&&!restoreError&&/PLC nothing received|Timeout/i.test(error.message);
   const msg='Automatischer RAM-Wiederanlauf nicht bestätigt: '+error.message+
    (restoreError?' Ursprüngliche RAM-Werte nicht vollständig bestätigt. Sensor am Prüfplatz sicher neu starten.':'')+
    '. Keine NVM-Programmierung. USB-Protokoll exportieren.';
   if(esp32Blank)st.bridgeRxNote=msg;
   logging(msg);show('connMsg',msg,'warn');
   return false;
  }finally{
   st.ramMeasurementStarting=false;
   if(restored&&!st.manualLivePause&&!st.powerCycleRunning)startLive();
   renderStatus();
  }
 }

 // Confirm the PLC address before deciding whether calibration is available.
 async function probePlcAddresses(stage,verifyPsscStartup=false,allowReadOnly=true){
  const previous=st.plcAddress;
   for(const candidate of P.plcProbeOrder(previous)){
   if(!st.port||st.closing)throw Error('USB-Verbindung während PLC-Adresserkennung beendet');
   st.plcAddress=candidate;
   const record={at:new Date().toISOString(),stage,address:'0x'+h(candidate),verified:false};
   try{
    const afe=await readReg(R_AFE,1350);
    if(!allowReadOnly)decodeSafeAFE(afe);
    const adc=await readReg(0x2A,1350);
    const cfg=await readReg(0x06,1350);
    const pads=await readReg(0x0A,1350);
    const configured=P.plcAddressFromConfig(cfg,pads);
    record.configuredAddress='0x'+h(configured);
    // 0x6C04 can be an original permanent PLC configuration OR a RAM
    // recovery value. Do not infer a recovery or force a power cycle from
    // this word alone. The UID-bound NVM/preflight checks distinguish them.
    if(verifyPsscStartup&&st.adapterKind==='ssp3'&&cfg===0x6C04)
     logging('PLC-RAM 0x6C04 erreichbar. Original-NVM entscheidet über Direktbetrieb oder Recovery-Schutz.');
    record.cfgSpiI2c='0x'+h(cfg,2);record.cfgPads1='0x'+h(pads,2);
    if(configured!==candidate)throw Error('PLC-Adresskonflikt: gelesen über 0x'+h(candidate)+
     ', Sensorregister nennen 0x'+h(configured)+'. Keine Schreibfreigabe.');
    st.readOnlySensor=null;
    await detect({requireUid:true});
    st.plcAddressVerified=true;st.plcAddressSource='CFG_SPI_I2C + CFG_PADS1 / CRC8';
    record.verified=true;record.afe='0x'+h(afe,2);record.adcS=P.sign16(adc);
    st.plcAddressProbes.push(record);
    logging('PLC-Adresse 0x'+h(candidate)+' durch Sensor-Rücklesung bestätigt ('+stage+').');
    renderStatus();return true;
   }catch(error){
    record.error=String(error.message||error);
    st.plcAddressProbes.push(record);
    logging('PLC-Adresse 0x'+h(candidate)+' bei '+stage+' nicht bestätigt: '+record.error);
    st.chip=false;st.readOnlySensor=null;st.plcAddressVerified=false;st.uid=null;st.boot=null;
    // Do not continue into RAM cookie/power recovery after CRC, plausibility,
    // programming or other errors that are not an absent chip response.
    if(!/\bPLC nothing received\b/i.test(record.error)&&
       error?.code!=='AFE_ZERO_READBACK'){
     st.plcAddress=previous;throw error;
    }
   }
  }
  st.plcAddress=previous;renderStatus();return false;
 }
 // Fresh CRC-checked address proof, bound to the current UID and port.
 async function verifySsp3PlcAddress(){
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex,address=st.plcAddress;
  st.plcAddressVerified=false;st.plcAddressSource='';
  const guard=()=>{if(!port||!uid||st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||st.plcAddress!==address||st.adapterKind!=='ssp3'||st.iface!=='plc'||!st.chip||!st.readerAlive||st.closing||st.sensorLost)throw Error('PLC-Adressprüfung: Sensor oder Sitzung geändert.');};
  guard();
  if(await readCalibrationUid()!==uid)throw Error('PLC-Adressprüfung: Chip-UID stimmt nicht überein.');
  guard();
  const cfg=await readReg(0x06),pads=await readReg(0x0A);
  guard();
  if(P.plcAddressFromConfig(cfg,pads)!==address)throw Error('PLC-Adresskonflikt: aktive Adresse stimmt nicht mit den Sensorregistern überein.');
  if(await readCalibrationUid()!==uid)throw Error('PLC-Adressprüfung: Chip-UID geändert.');
  guard();
  st.plcAddressVerified=true;st.plcAddressSource='Aktuelle UID + CFG_SPI_I2C + CFG_PADS1 / CRC8';
  logging('PLC-Adresse 0x'+h(address)+' durch aktuelle UID und Sensor-Rücklesung bestätigt (ohne Neustart).');
 }
 async function detect({requireUid=false,verifyPlcAddress=false}={}){
  st.liveUserIdProof=null;renderLiveUserId();
  // Communication is independent of the analogue measurement configuration.
  // Invalid AFE words require a repeated physical UID and PLC address proof,
  // not a RAM repair. Strict calibration and write gates remain separate.
  sensorDisplayRange=null;standardDisplayRange=null;displayReferenceDiagnostic=null;
  const w=await readReg(R_AFE);
  let g=null,communicationUid=null;
  try{g=decodeSafeAFE(w)}catch(error){
   // A CRC-valid zero AFE alone could be an echo. Require independent UID
   // and configuration reads before marking a non-measuring chip connected.
   const port=st.port,session=st.sessionIndex;
   const uid=await readCalibrationUid();
   if(!window.ELMOS_NVM_SESSION.validUid(uid))throw error;
   if(st.iface==='plc'){
    const cfg=await readReg(0x06),pads=await readReg(0x0A);
    if(P.plcAddressFromConfig(cfg,pads)!==st.plcAddress)throw Error('PLC-Adresskonflikt bei Chip-Erkennung.');
   }
   if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session||st.closing)throw Error('Chip-UID nicht stabil bestätigt.');
   communicationUid=uid;requireUid=true;
   logging('Chip-UID bestätigt; AFE noch nicht gültig konfiguriert: '+error.message);
  }
  // The converter may be disabled until explicit RAM initialization.
  const s=g?P.sign16(await readReg(0x2A)):null;
  st.filterWords=null;
  st.afe=w;st.chip=true;st.sensorLost=false;
  if(g){st.staged={...g};gainSummary();}
  else{st.adc=null;st.dsp=null;st.dspT=null;$('gainInfo').textContent='AFE nicht gültig konfiguriert – Chip-Kommunikation unabhängig bestätigt.';}
  // Optional AFE0 read must not invalidate the already proven pressure channel.
  try{await loadBridgeSupply()}
  catch(e){st.afe0=null;
   logging('CFG_AFE0-Brückenspannung noch nicht verfügbar: '+String(e.message||e));
   renderBridgeSupplyState()}
  logging('Chip-Leseantwort: AFE=0x'+h(w,2)+(g?' ADC_S='+s:' · UID bestätigt, Mess-ADC noch nicht initialisiert.'));
  checkingDSPScale=true;
  try{
   // Publish the already confirmed ADC_S value immediately, even if subsequent
   // ADC_T / ADC_TC requests are temporarily unavailable.
   if(g)updateADC({s,t:null,tc:null},'usb');
   try{
    if(g)await readADC({allowPartial:true});
   }catch(e){
    logging('Erster Live-Messzyklus teilweise fehlgeschlagen: '+e.message);
    show('adcMsg','ADC_S erkannt; weitere Live-Register sind noch nicht verfügbar: '+e.message,'warn');
   }
   // Temperature-source identification is optional; an unreadable register
   // must never abort the connection or pressure acquisition.
   if(!Number.isInteger(st.regs[0x1E])){
    try{await readReg(0x1E,1100)}catch(e){logging('Temperaturquelle CFG_AFE2 noch nicht lesbar: '+e.message)}
   }
   try{st.filterWords=await readFilterProfile()}
   catch(e){logging('ADC-Filter konnte nicht gelesen werden: '+e.message)}
   await expert.onDetect();
   await readLiveUserId();
   // AODO RAM coefficients are already in st.regs after expert UID probing.
   // Render percentage immediately without waiting for an EEPROM scan.
   renderDSPLive();
   if(requireUid&&(!st.uid?.hex||(communicationUid&&st.uid.hex!==communicationUid))){
    st.chip=false;st.sensorLost=true;st.adc=null;st.dsp=null;
    stopLive();
    throw Error('Sensor-UID nach Registererkennung nicht bestätigt.');
   }
   if(verifyPlcAddress)await verifySsp3PlcAddress();
    // The optional EEPROM/DSP display profile is NOT part of the confirmed
   // sensor connection. The post-connect job runs once startup is complete.
  }finally{checkingDSPScale=false}
  renderStatus();
  show('connMsg',demoEnabled?'Demo-Sensor verbunden. Messwerte und Schreibvorgänge sind simuliert.':
   'Chip-Register über '+(st.iface==='plc'?'1-Wire':st.iface.toUpperCase())+' lesbar. '+(g?'Live-Werte werden separat aktualisiert.':'AFE nicht gültig konfiguriert; RAM und NVM können unabhängig geprüft werden.'),g?'success':'warn');
  // Sensor discovery only updates sensor state, never the selected screen.
  // An existing guided calibration may reset its invalidated measurement plan
  // via onConnected(), but classic USB/EEPROM/AFE remain at their current page.
  window.ELMOS_GUIDED?.onConnected?.();
  // During power-start and Magic-Cookie recovery, defer the continuous loop
  // until the entire startup process has completed.
  if(!st.powerCycleRunning&&!st.ramMeasurementStarting&&!st.manualLivePause)startLive();
  cancelAutoReconnect();
 }

 // Repeated, bounded READ-only PLC probes on an ALREADY configured SSP3.
 // No undocumented SSP3 power commands: the user must power-cycle VDD externally.
 // The serial timeout controls the RESPONSE wait, not the E703.11 NVM startup window.
 async function recoverOneWireStartup(){
  if(demoEnabled||st.adapterKind!=='ssp3'||st.iface!=='plc'||!st.port||st.closing)
   throw Error('Startfenster-Test benötigt einen verbundenen SSP3 im 1-Wire-Modus');
  if(st.chip)throw Error('Chip bereits erkannt – kein erneuter Starttest erforderlich');
  if(st.startupRunning||st.magicRunning||st.powerCycleRunning||st.diagRunning||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive)
   throw Error('Startfenster-Test ist während eines anderen Vorgangs gesperrt');
  const port=st.port,started=Date.now(),maxDurationMs=12000,maxAttempts=75;
  st.startupRunning=true;st.startupAbort=false;st.startupAttempts=0;
  let success=false,lastError='Keine Antwort';
  $('plcStartupState').textContent='Diagnose läuft. Wiederholte PLC-Leseversuche bei offenem SSP3. Ohne neue Sensorinitialisierung bleibt ein abgelaufenes Startfenster geschlossen.';
  show('connMsg','PLC-Lesediagnose läuft. Diese Funktion startet den Sensor NICHT automatisch neu. Die Originalsoftware verwendet möglicherweise zusätzliche SSP3-Befehle oder eine andere Schnittstelle.','warn');
  renderStatus();
  logging('PLC-Starttest gestartet: SSP3 bleibt offen, maximal 12 s / 75 Versuche, keine Schreibbefehle.');
  try{
   while(st.port===port&&!st.closing&&!st.startupAbort&&Date.now()-started<maxDurationMs&&st.startupAttempts<maxAttempts){
    st.startupAttempts++;
    try{
     // A short serial response timeout permits several attempts during a 200 ms boot window.
     // 4 ms cannot be guaranteed from browser timing without a verified hardware power trigger.
     await readReg(R_AFE,240); // CRC-checked response; detect verifies UID and address separately.
     if(st.startupAbort||st.closing||st.port!==port)break;
     await detect({requireUid:true,verifyPlcAddress:true}); // Retain all existing readback and write-access safety gates.
     success=true;
     logging('PLC-Starttest erfolgreich bei Versuch '+st.startupAttempts+' nach '+(Date.now()-started)+' ms.');
     $('plcStartupState').textContent='Chip erkannt nach '+st.startupAttempts+' Leseversuchen. Keine NVM-Änderung.';
     break;
    }catch(e){
     lastError=String(e.message||e);
     if(st.startupAttempts===1||st.startupAttempts%10===0)
      logging('PLC-Starttest '+st.startupAttempts+': '+lastError);
     if(st.startupAttempts%5===0)
      $('plcStartupState').textContent=st.startupAttempts+' PLC-Leseversuche, bisher kein bestätigter Sensor. Für den automatischen Start fehlt noch die verifizierte PSSC-Initialisierung.';
    }
    if(!st.startupAbort&&!st.closing&&st.port===port)await sleep(20);
   }
   if(!success){
    if(st.startupAbort) $('plcStartupState').textContent='Startfenster-Test manuell abgebrochen; keine Änderung am Sensor.';
    else $('plcStartupState').textContent='Kein Sensor erkannt ('+st.startupAttempts+' Versuche). Letzter Fehler: '+lastError+'. SSP3-Port bleibt offen.';
    if(!st.closing&&st.port===port)
     show('connMsg','SSP3 nimmt den PLC-Befehl an, aber E703.11 antwortet nicht. Da Elmos PSSC ohne manuelle Trennung verbinden kann, fehlt vermutlich eine Initialisierung / Freigabe / automatische Sensorsteuerung. Das wiederholte Lesen allein öffnet kein abgelaufenes Startfenster. Original-SSP3-Befehlsfolge muss verglichen werden.','warn');
    logging('PLC-Starttest beendet ohne Chiperkennung: '+lastError);
   }
  }finally{
   st.startupRunning=false;st.startupAbort=false;renderStatus();
  }
 }

 // E703.11 datasheet: CFG_PADS1.plc_rw_en magic cookie. Explicit bench-only opt-in.
 // Writes are special 1-Wire frames, not CM/NVM programming; no extra frame between them.
 async function testPlcMagicCookie(){
  if(demoEnabled||st.adapterKind!=='ssp3'||st.iface!=='plc'||!st.port||st.closing)
   throw Error('Magic Cookie benötigt einen verbundenen SSP3 im 1-Wire-Modus.');
  if(st.chip)throw Error('Sensor bereits erkannt; Magic Cookie ist nicht nötig.');
  if(!$('plcMagicConfirm').checked)throw Error('Bitte den RAM-Test zuerst ausdrücklich freigeben.');
  if(st.magicRunning||st.powerCycleRunning||st.startupRunning||st.diagRunning||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive)
   throw Error('Ein anderer Chipvorgang läuft bereits.');
  const port=st.port;
  const commands=[P.plcHostCommand(P.plcWrite(0xAC,0x2B42,st.plcAddress),st.plcHostFormat),P.plcHostCommand(P.plcWrite(0x0E,0x5CFD,st.plcAddress),st.plcHostFormat)];
  st.magicRunning=true;
  st.magicResult={at:new Date().toISOString(),stage:'start',commands:commands.slice(),responses:[],readVerified:false};
  $('plcMagicState').textContent='Magic Cookie wird gesendet: 2 spezielle PLC-Schreibtelegramme, nur flüchtiger RAM-Zustand.';
  logging('PLC Magic Cookie (Test, nur RAM) gestartet: genau zwei dokumentierte Frames, keine NVM-Befehle.');
  renderStatus();
  try{
   for(let i=0;i<commands.length;i++){
    if(st.closing||st.port!==port)throw Error('SSP3 wurde während der Sequenz getrennt.');
    st.magicResult.stage='write-'+(i+1);
    const reply=await exchange(commands[i],2000);
    st.magicResult.responses.push({command:commands[i],rawReply:reply.slice(0,1000)});
    logging('PLC Magic Cookie '+(i+1)+'/2: '+commands[i]+'; SSP3-Prompt ist keine Sensorbestätigung.');
   }
   if(st.closing||st.port!==port)throw Error('SSP3 wurde nach der Sequenz getrennt.');
   st.magicResult.stage='readback';
   $('plcMagicState').textContent='Beide Frames gesendet; jetzt echten Register-Lesezugriff prüfen.';
   if(!await probePlcAddresses('Manueller Magic-Cookie-Test'))
    throw Error('PLC nothing received: 0x6C und 0x7C nicht bestätigt');
   if(st.readOnlySensor){
    $('plcMagicState').textContent='Chipkennung bestätigt. AFE-Konfiguration prüfen.';
    showReadOnlySensor();
    return;
   }
   st.magicResult.stage='verified';
   st.magicResult.readVerified=true;
   $('plcMagicState').textContent='Magic Cookie bestätigt: E703.11 konnte anschliessend gelesen werden. One Wire vorübergehend im RAM aktiv, AODO-Analogsignal eventuell überlagert.';
   show('connMsg','Magic-Cookie-Test erfolgreich: Chipregister lesbar; keine NVM-Programmierung. Der analoge AODO-Ausgang kann vorübergehend ausfallen.','success');
   logging('PLC Magic Cookie: Chip-Lesezugriff nach Sequenz erfolgreich.');
  }catch(e){
   st.magicResult.stage='failed';
   st.magicResult.error=String(e.message||e);
   const msg='Magic Cookie nicht bestätigt: '+st.magicResult.error+'. Der SSP3-Prompt beweist keine Sensorübernahme. Bei abgelaufenem 1-Wire-Startfenster bleibt der Chip unerreichbar.';
   $('plcMagicState').textContent=msg;
   if(!st.closing&&st.port===port)show('connMsg',msg,'warn');
   logging(msg);
  }finally{st.magicRunning=false;renderStatus()}
 }

 // The user SSP3 firmware rejects "Power_OFF 03E8" (Unknown command POWER_OFF).
 // Ask actual SSP3 firmware for its read-only '?' help before any further power operation.
 // Only use the alternate PWR_OFF spelling if this specific firmware advertises it.
 async function readSsp3PowerHelp(){
  if(demoEnabled||st.adapterKind!=='ssp3'||!st.port||st.closing)
   throw Error('SSP3-Firmwarehilfe benötigt einen verbundenen echten SSP3.');
  if(st.magicRunning||st.startupRunning||st.diagRunning||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive)
   throw Error('SSP3-Befehlshilfe ist während eines anderen Vorgangs gesperrt.');
  const raw=await exchange('?',5500);
  const supported=/(?:^|[^A-Z0-9_])PWR_OFF(?:[^A-Z0-9_]|$)/i.test(raw);
  st.powerHelp={at:new Date().toISOString(),reply:raw.slice(0,14000),pwrOffListed:supported};
  $('plcPowerHelpOutput').textContent=raw.slice(0,14000);
  logging('SSP3 Firmwarehilfe gelesen; PWR_OFF '+(supported?'in Liste gefunden':'NICHT bestätigt')+'.');
  return st.powerHelp;
 }
 // Elmos AN0204: PLC P / PLC T and Power_OFF / PWR_ON. Test uses PWR_OFF only
 // if advertised by the running SSP3 firmware, because Power_OFF was rejected.
 // Only a separately approved bench test on DUT powered through switchable SSP3 VSUPPLY.
 async function testSsp3PowerStartup(burstMode='combined',speedProfile=null,earlyCookieAddress=null){
  if(earlyCookieAddress!==null&&(!owLabBusy||burstMode!=='combined'||![0x6C,0x7C].includes(earlyCookieAddress)))throw Error('Ungültiges isoliertes Cookie-Startprofil.');
  if(!['combined','split'].includes(burstMode))throw Error('Ungültiger SSP3-Startmodus');
  if(speedProfile!==null&&(![100,50].includes(speedProfile.khz)||
       ![7,14].includes(speedProfile.delay)|| (speedProfile.khz===100)!==(speedProfile.delay===7)))
   throw Error('Ungültiges SSP3-PLC-Testprofil');
  if(demoEnabled||st.adapterKind!=='ssp3'||st.iface!=='plc'||!st.port||st.closing)throw Error('SSP3-Starttest benötigt offenen SSP3 im PLC-Modus.');
  if(st.chip)throw Error('Chip bereits erkannt; kein Power-Cycle erforderlich.');
  if(!$('plcPowerConfirm').checked)throw Error('SSP3-VSUPPLY-Versorgung des isolierten Testchips zuerst bestätigen.');
  if(st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive)throw Error('Ein anderer Vorgang ist aktiv.');
  const port=st.port;
  // On this SSP3 firmware the separate-form PLC frame is rejected outright.
  // Do not allow the expert diagnostic selector to override this proven rule.
  if(st.firmware==='02.08.02.04'){
   st.plcHostFormat='legacy';
   $('plcHostFormat').value='legacy';
  }else{
   st.plcHostFormat=$('plcHostFormat').value;
  }
  if(!['legacy','separate'].includes(st.plcHostFormat))throw Error('Ungültiger SSP3-PLC-Hostformatwert');
  logging('SSP3 PLC-Hostformat beim automatischen Power-Start: '+st.plcHostFormat);
  st.powerCycleRunning=true;
  st.powerCycleResult={at:new Date().toISOString(),port,session:st.sessionIndex,stage:'start',burstMode,
   plcTestSpeedKhz:speedProfile?.khz??null,plcTestDelay:speedProfile?.delay??null,
   plcHostFormat:st.plcHostFormat,steps:[],readVerified:false,powerRestored:false};
  let powerOffAttempted=false,powerOnAcknowledged=false;
  logging('AN0204: Versuch mit geprüftem SSP3-PWR_OFF -> PLC P -> PWR_ON -> PLC T; Firmwarehilfe wird zuerst abgefragt.');
  $('plcPowerState').textContent='SSP3-Sensorversorgung und PLC-Startsequenz laufen.';
  renderStatus();
  async function send(command,ms){
   if(st.port!==port||st.closing)throw Error('SSP3-Verbindung unterbrochen.');
   st.powerCycleResult.stage=command;
   const start=Date.now();
   try{
    const reply=await exchange(command,ms);
    st.powerCycleResult.steps.push({command,elapsedMs:Date.now()-start,reply:reply.slice(0,800),ok:true});
    logging('AN0204: '+command+' erfolgreich nach '+(Date.now()-start)+' ms.');
   }catch(e){
    st.powerCycleResult.steps.push({command,elapsedMs:Date.now()-start,error:String(e.message||e),ok:false});
    throw e;
   }
  }
  try{
   // The user's SSP3 explicitly rejected the AN0204 "Power_OFF" spelling.
   // Do not try unverified alternative power commands unless firmware itself lists one.
   $('plcPowerState').textContent='Lese SSP3-Befehlshilfe (?) – vorerst keine Änderung der Sensorversorgung.';
   const help=await readSsp3PowerHelp();
   st.powerCycleResult.steps.push({command:'?',reply:help.reply,ok:true,pwrOffListed:help.pwrOffListed});
   if(!help.pwrOffListed)
    throw Error('Firmwarehilfe nennt kein PWR_OFF. Power-Cycle aus Sicherheitsgründen abgebrochen; es wurden keine Ausschaltbefehle gesendet. Bitte Hilfe- und TX/RX-Protokoll exportieren.');
   // PSSC's original ssp3_lib.dll initializes the PLC host via
   // "PLC_CFG 1 %04X". The current board firmware 02.08.02.04 follows
   // the newer calibrated delay formula; vendor presets map 100 kHz->0007
   // and 50 kHz->000E. This changes ONLY the SSP3 line clock, never NVM.
   // A failed command is recorded and falls back to the previous host speed.
   if(speedProfile&&st.firmware==='02.08.02.04'){
    const command='PLC_CFG 1 '+P.hx(speedProfile.delay,2);
    try{
     const raw=await exchange(command,1900);
     if(/(?:^|[\r\n])\s*!/m.test(raw)||!/\#PLC_CFG\b/i.test(raw))
      throw Error('SSP3 hat PLC_CFG nicht plausibel bestätigt: '+raw.slice(0,180));
     st.powerCycleResult.plcSpeedApplied=true;
     st.powerCycleResult.steps.push({command,reply:raw.slice(0,500),ok:true,kind:'ssp3-host-plc-speed'});
     logging('SSP3 PLC_CFG bestätigt: '+speedProfile.khz+' kHz, Delay=0x'+P.hx(speedProfile.delay,2)+
      ' (nur SSP3-Kommunikation, kein Sensorregister).');
    }catch(configError){
     st.powerCycleResult.plcSpeedApplied=false;
     st.powerCycleResult.plcSpeedError=String(configError.message||configError);
     logging('SSP3 PLC_CFG-Preset nicht bestätigt; behalte bisherigen Host-Takt bei: '+
      st.powerCycleResult.plcSpeedError);
    }
   }
   // 03E8 = 1000 mV; the documented OFF threshold is applied to the detected alias.
   $('plcPowerState').textContent='PWR_OFF in Firmwarehilfe gefunden. SSP3-VSUPPLY wird einmalig am Prüfplatz geschaltet.';
   powerOffAttempted=true;
   await send('PWR_OFF 03E8',5500);
   await sleep(30); // off-state settling; no delay after the subsequent power-on
   await send('PLC P',2500);
   $('plcPowerState').textContent='PLC-Puffer vorbereitet; SSP3 startet VSUPPLY und sendet PLC T.';
   // E703.11 startup window can be only 4 ms. The default keeps both
   // serial commands within ONE USB packet. If needed, the outer bounded
   // recovery tries the previously used split-write variant once.
   st.powerCycleResult.stage='PWR_ON + PLC T ('+burstMode+')';
   const burstStarted=Date.now();
   if(earlyCookieAddress!==null){
    st.magicResult={at:new Date().toISOString(),stage:'early-burst',address:'0x'+h(earlyCookieAddress),commands:[[0xAC,0x2B42],[0x0E,0x5CFD]].map(([a,w])=>P.plcHostCommand(P.plcWrite(a,w,earlyCookieAddress),st.plcHostFormat)),readVerified:false,earlyBurst:true};
   }
   const burstResponse=await exchangeSsp3StartupBurst(burstMode,false,earlyCookieAddress);
   if(st.magicResult?.earlyBurst)st.magicResult.rawReply=burstResponse;
   st.powerCycleResult.steps.push({
    command:'PWR_ON 0C80 00C8 0 -> PLC T',
    mode:burstMode==='combined'?'single-combined-usb-write':'two-fast-serial-writes',
    elapsedMs:Date.now()-burstStarted,reply:burstResponse.slice(0,1000),ok:true
   });
   logging('AN0204: SSP3 quittierte beide Startbefehle mit Transport '+burstMode+
    ' ('+(Date.now()-burstStarted)+' ms).');
   powerOnAcknowledged=true;
   st.powerCycleResult.powerRestored=true;
   st.powerCycleResult.stage='readback';
   logging('AN0204: erste Chip-Leseabfrage im Host-Format '+st.plcHostFormat+' (nur Register-READ).');
   try{
    if(earlyCookieAddress!==null)st.plcAddress=earlyCookieAddress;
    if(!await probePlcAddresses(earlyCookieAddress!==null?'Nach frühem Cookie-Burst':'Nach SSP3 PLC P/T'))
     throw Error('PLC nothing received: E703.11 antwortet weder mit 0x6C noch mit 0x7C nach PLC P/T.');
    if(earlyCookieAddress!==null){st.magicResult.readVerified=!!st.uid?.hex&&!st.readOnlySensor;st.magicResult.verifiedUid=st.uid?.hex||null;st.magicResult.stage=st.magicResult.readVerified?'verified':'unconfirmed';st.powerCycleResult.magicCookieUsed=st.magicResult.readVerified;}
   }catch(firstReadError){
    // The SSP3 may report either "!PLC nothing received" or an apparently
    // parsed 00 00 35 frame for a missing/locked chip. Jürg's 2026-11-12
    // trace demonstrates the latter: AFE1=0x0000 with no fallback.
    // Only the exact typed zero-AFE case or explicit "nothing received" may
    // trigger the previously bench-tested one-time RAM cookie fallback.
    // Never bypass arbitrary invalid AFE codes, malformed frames or UID checks.
    if(earlyCookieAddress!==null){st.magicResult.stage='failed';st.magicResult.error=String(firstReadError.message||firstReadError);throw firstReadError;}
    const missingReply=/\bPLC nothing received\b/i.test(String(firstReadError.message||firstReadError));
    const zeroAFE=firstReadError?.code==='AFE_ZERO_READBACK'&&
     st.lastPlcReply?.address===R_AFE&&st.lastPlcReply?.status==='parsed'&&st.lastPlcReply?.word===0;
    if(!missingReply&&!zeroAFE)throw firstReadError;
    if(st.closing||st.port!==port)throw firstReadError;
    st.powerCycleResult.firstReadError=String(firstReadError.message||firstReadError);
    st.powerCycleResult.fallbackReason=zeroAFE?'afe-zero-readback':'plc-nothing-received';
    st.powerCycleResult.stage='magic-cookie-fallback';
    $('plcPowerState').textContent='Kein plausibler E703.11-Registerwert. Einmaliger RAM-Magic-Cookie-Versuch läuft.';
    logging('AN0204: '+(zeroAFE?'AFE1=0x0000 trotz formal lesbarer PLC-Antwort':'Keine PLC-Antwort')+
     '; versuche einmal die dokumentierte Magic Cookie (nur RAM).');
    st.magicResult={at:new Date().toISOString(),stage:'automatic-after-power-start',
     commands:[],responses:[],attempts:[],readVerified:false,automatic:true};
    let lastCookieError=null;
    // Only two known addresses, two consecutive cookie frames per address.
    // No arbitrary register writes; no NVM programming.
    for(const address of P.plcProbeOrder(st.plcAddress)){
     if(st.port!==port||st.closing)throw Error('SSP3 während der Magic-Cookie-Sequenz getrennt.');
     st.plcAddress=address;
     const cookieFrames=[
      P.plcHostCommand(P.plcWrite(0xAC,0x2B42,st.plcAddress),st.plcHostFormat),
      P.plcHostCommand(P.plcWrite(0x0E,0x5CFD,st.plcAddress),st.plcHostFormat)
     ];
     const trial={address:'0x'+h(address),commands:cookieFrames.slice(),readVerified:false};
     st.magicResult.attempts.push(trial);
     st.magicResult.commands.push(...cookieFrames);
     try{
      for(const frame of cookieFrames){
       if(st.closing||st.port!==port)throw Error('SSP3 während Magic Cookie getrennt.');
       const started=Date.now();
       const reply=await exchange(frame,2000);
       st.magicResult.responses.push({address:trial.address,command:frame,rawReply:reply.slice(0,1000)});
       st.powerCycleResult.steps.push({command:frame,elapsedMs:Date.now()-started,
        reply:reply.slice(0,800),ok:true,kind:'magic-cookie-ram',address:trial.address});
      }
      st.powerCycleResult.stage='magic-cookie-readback';
      $('plcPowerState').textContent='Magic Cookie bei '+trial.address+' übertragen – Sensor-Rücklesung läuft.';
      if(!await probePlcAddresses('Nach Magic Cookie '+trial.address))
       throw Error('PLC nothing received nach Magic Cookie '+trial.address);
      trial.readVerified=true;
      st.magicResult.stage='verified';
      st.magicResult.readVerified=true;
      st.magicResult.verifiedUid=st.uid?.hex||null;
      st.powerCycleResult.magicCookieUsed=true;
      logging('AN0204: Magic Cookie bei '+trial.address+
       ' erfolgreich, PLC-Adresse 0x'+h(st.plcAddress)+' durch Register bestätigt.');
      break;
     }catch(cookieError){
      lastCookieError=cookieError;
      trial.error=String(cookieError.message||cookieError);
      logging('Magic Cookie bei '+trial.address+' nicht bestätigt: '+trial.error);
      if(!/\bPLC nothing received\b/i.test(trial.error)&&
         cookieError?.code!=='AFE_ZERO_READBACK')throw cookieError;
     }
    }
    if(!st.magicResult.readVerified){
     st.magicResult.stage='failed';
     st.magicResult.error=String(lastCookieError?.message||lastCookieError||'Keine Sensorantwort');
     throw lastCookieError||Error('PLC nothing received nach Adresssuche');
    }
   }
   if(st.readOnlySensor){
    st.powerCycleResult.stage='diagnostic-only';
    $('plcPowerState').textContent='Chipkennung bestätigt. AFE-Konfiguration prüfen.';
    showReadOnlySensor();
    return;
   }
   st.powerCycleResult.plcAddress='0x'+h(st.plcAddress);
   st.powerCycleResult.readVerified=true;
   st.powerCycleResult.verifiedUid=st.uid?.hex||null;
   // DS 6.4.5.8: a recognised magic cookie must set CFG_SPI_I2C.plc_en
   // in volatile RAM, which keeps the AODO One-Wire window open until reset.
   // A one-off ADC value does not prove that PLC was permanently latched.
   try{
    const cfg=await readReg(0x06,1800);
    st.powerCycleResult.plcConfigRam=cfg;
    st.powerCycleResult.plcEnabledInRam=!!(cfg&0x0004);
    logging('E703.11 CFG_SPI_I2C RAM=0x'+h(cfg,2)+', plc_en='+
     (st.powerCycleResult.plcEnabledInRam?'1 (One Wire aktiv bis Reset)':'0 (nur Startfenster, Live möglicherweise nicht verfügbar)'));
   }catch(e){
    st.powerCycleResult.plcEnabledInRam=null;
    st.powerCycleResult.plcConfigReadError=String(e.message||e);
    logging('One-Wire-RAM-Freigabe plc_en konnte nicht unabhängig gelesen werden: '+st.powerCycleResult.plcConfigReadError);
   }
   // Read-only diagnosis: a single power-on conversion leaves readable,
   // but static ADC results, unless CMD start is re-issued.
   try{
    st.measurementPeriod=await readReg(0x0E,1800);
    st.measurementStatus=await readReg(0x36,1800);
    st.powerCycleResult.measurementPeriod=st.measurementPeriod;
    st.powerCycleResult.measurementStatus=st.measurementStatus;
    logging('CFG_PERIOD=0x'+h(st.measurementPeriod,2)+' ('+P.periodMode(st.measurementPeriod)+
     '), STATUS=0x'+h(st.measurementStatus,2)+' idle='+(st.measurementStatus&1));
   }catch(e){
    st.measurementError=String(e.message||e);
    logging('CFG_PERIOD/STATUS Diagnose: '+st.measurementError);
   }
   // Magic Cookie writes its second frame to 0x0E with 0x5CFD, which is
   // CFG_PERIOD. Restore a known, temporary continuous RUN configuration
   // only after verifying the cookie caused this exact RAM register value.
   if(st.adapterKind==='ssp3'&&st.iface==='plc'&&
      st.powerCycleResult.magicCookieUsed===true&&st.measurementPeriod===0x5CFD){
    st.powerCycleResult.livePeriodBefore=st.measurementPeriod;
    st.powerCycleResult.stage='restore-live-conversion-after-cookie';
    logging('Magic Cookie hinterliess CFG_PERIOD=0x5CFD. Setze nur RAM-CFG_PERIOD=0x0001 und CMD.start fuer kontinuierliche Kalibrierung.');
    try{
     if(st.closing||st.port!==port||!st.chip)throw Error('Sensor beim RAM-Messstart nicht verbunden.');
     const command=P.plcHostCommand(P.plcWrite(0x0E,0x0001,st.plcAddress),st.plcHostFormat);
     const reply=await exchange(command,2500);
     st.powerCycleResult.steps.push({command,reply:reply.slice(0,800),ok:true,kind:'ram-live-period-only'});
     const check=await readReg(0x0E,1800);
     if(check!==0x0001)throw Error('CFG_PERIOD RAM-Ruecklesung 0x'+h(check,2)+' statt 0x0001.');
     st.measurementPeriod=check;
     const start=P.plcHostCommand(P.plcWrite(0x22,0x8B93,st.plcAddress),st.plcHostFormat);
     const startReply=await exchange(start,2500);
     st.powerCycleResult.steps.push({command:start,reply:startReply.slice(0,800),ok:true,kind:'ram-cmd-start-only'});
     st.measurementStarts++;
     await sleep(65);
     st.measurementStatus=await readReg(0x36,1800);
     st.powerCycleResult.measurementPeriod=check;
     st.powerCycleResult.measurementStatus=st.measurementStatus;
     st.powerCycleResult.livePeriodAdjustedInRam=true;
     logging('RAM-Live-Konversion aktiviert: CFG_PERIOD=0x0001, STATUS=0x'+h(st.measurementStatus,2)+'. NVM bleibt unveraendert.');
    }catch(err){
     st.measurementError='RAM-Live-Konversion konnte nicht gestartet werden: '+String(err.message||err);
     st.powerCycleResult.livePeriodAdjustmentError=st.measurementError;
     logging(st.measurementError);
     show('adcMsg',st.measurementError+' · Chip weiterhin verbunden, kein NVM-Schreiben.','warn');
     try{st.measurementPeriod=await readReg(0x0E,1800)}catch(_){st.measurementPeriod=null}
    }
   }
   st.powerCycleResult.stage='verified';
   const usedCookie=!!st.powerCycleResult.magicCookieUsed;
   $('plcPowerState').textContent=usedCookie?
    'One Wire erkannt: Automatischer Magic-Cookie-Fallback im RAM erfolgreich. NVM unverändert.':
    'One Wire nach SSP3-Power-Cycle direkt erkannt. NVM unverändert.';
   const plcRamState=st.powerCycleResult.plcEnabledInRam;
   const statusText=plcRamState===false?
    'E703.11 konnte einmalig gelesen werden, aber CFG_SPI_I2C.plc_en ist im RAM 0. Die dauerhafte One-Wire-Freigabe wurde nicht übernommen; wiederholte Live-Abfragen können scheitern. Bitte SSP3-Log exportieren.':
    usedCookie?
     'One Wire verbunden: Magic Cookie nach automatischem SSP3-Start erfolgreich. '+(plcRamState===true?'Dauerhafte PLC-RAM-Freigabe bestätigt.':'PLC-RAM-Freigabe noch nicht unabhängig bestätigt.')+' Keine NVM-Programmierung.':
     'AN0204-Starttest: E703.11 antwortet nach SSP3-gesteuertem Neustart. '+(plcRamState===true?'PLC-RAM-Freigabe bestätigt.':'PLC-RAM-Freigabe nicht unabhängig bestätigt.')+' Keine NVM-Programmierung.';
   show('connMsg',statusText,plcRamState===false?'warn':'success');
  }catch(e){
   st.powerCycleResult.stage='failed';
   st.powerCycleResult.error=String(e.message||e);
   if(st.magicResult?.automatic&&!st.magicResult.readVerified&&st.magicResult.stage!=='failed'){
    st.magicResult.stage='failed';
    st.magicResult.error=st.powerCycleResult.error;
   }
   // PWR_OFF may take effect even if the acknowledgment times out.
   // A failed burst may still have turned power ON; explicit PWR_ON is idempotent.
   // Recover VSUPPLY when the combined acknowledgement is missing.
   if(powerOffAttempted&&!powerOnAcknowledged&&st.port===port&&!st.closing){
    try{await send('PWR_ON 0 0 0',4000);st.powerCycleResult.powerRestored=true;logging('AN0204: DUT-Versorgung mit PWR_ON 0 0 0 wieder aktiviert.')}
    catch(restore){st.powerCycleResult.restoreError=String(restore.message||restore);logging('WARNUNG: DUT-Versorgung konnte nicht bestätigt wiederhergestellt werden: '+st.powerCycleResult.restoreError);}
   }
   // After BOTH the buffered start and guarded Cookie have failed,
   // probe a few distinct register addresses READ-ONLY. This never
   // delays the time-critical power-on window or modifies sensor RAM/NVM.
   // Distinguishes all-register 0000 from a single invalid CFG_AFE1.
   if(st.port===port&&!st.closing&&st.adapterKind==='ssp3'&&st.iface==='plc'&&
      !st.chip&&powerOnAcknowledged){
    const diagnostic={at:new Date().toISOString(),interface:st.iface,
     reason:'Automatisch nach fehlgeschlagenem SSP3-Start (nur lesen)',probes:[]};
    st.chipDiag=diagnostic;
    st.powerCycleResult.failureProbes=diagnostic.probes;
    for(const [addr,name] of [[0x04,'CFG_EN'],[0x08,'CFG_PADS0'],[0x0A,'CFG_PADS1'],
                                [0x1C,'CFG_AFE1'],[0x2A,'ADC_S']]){
     if(st.port!==port||st.closing)break;
     const entry={addr,name},previousFrame=st.lastPlcReply;
     try{entry.value=await readReg(addr,1250)}
     catch(probeErr){entry.error=String(probeErr.message||probeErr)}
     if(st.lastPlcReply!==previousFrame)entry.frame={...st.lastPlcReply};
     diagnostic.probes.push(entry);
     logging('SSP3 Read-only-Probe '+name+' (0x'+h(addr)+'): '+
      (entry.error?'Fehler '+entry.error:'0x'+h(entry.value,2)+
       ', CRC8 '+(entry.frame?.crc8IndependentCheck||'unbekannt')));
    }
    $('chipDiagDetails').open=true;
    $('chipDiagResult').textContent=formatChipDiag(diagnostic);
   }
   const power=!powerOffAttempted?'Kein Ausschaltbefehl gesendet.':st.powerCycleResult.powerRestored?'DUT-Versorgung laut SSP3 wieder eingeschaltet.':'ACHTUNG: DUT-Versorgung nicht als eingeschaltet bestätigt!';
   const msg='AN0204-Starttest ohne Chipantwort: '+st.powerCycleResult.error+'. '+power+' Bitte TX/RX-Log exportieren.';
   $('plcPowerState').textContent=msg;
   if(st.port===port&&!st.closing)show('connMsg',
    'Kommunikation fehlgeschlagen: Der E703.11 wurde nicht zuverlässig erkannt. Der SSP3 ist über USB erreichbar. Sensoranschluss und Versorgung prüfen und anschliessend «Sensor neu initialisieren» wählen. Technische Details stehen im TX/RX-Protokoll.','warn');
   logging(msg);
  }finally{
   st.powerCycleRunning=false;renderStatus();
   // Never poll ADC while SSP3 power/cookie setup still owns the interface.
   // Start live acquisition only once a genuine readback was verified.
   // READ-ONLY polling may start after confirmed ADC_S, even if the full
   // power-start proof is incomplete. NVM writing retains its existing gates.
   if(st.port===port&&!st.closing&&st.chip&&Number.isFinite(st.adc?.s)&&!st.manualLivePause){
    logging('Live-Start nach SSP3-Initialisierung: ADC_S bestätigt, NVM-Startprüfung '+(st.powerCycleResult?.readVerified?'vollständig':'noch offen')+'.');
    startLive();
   }else if(st.port===port&&!st.closing){
    logging('Live-Start noch nicht möglich: Chip '+!!st.chip+', ADC_S '+String(st.adc?.s)+', Pause '+!!st.manualLivePause);
   }
  }
 }

 // PSSC 3.2.1 single-socket E703.11 startup, verified on SSP3 firmware 2824.
 // Channel #0 is the adapter's internal bus. The identifier read verifies
 // the extension before using its GPIO routing or the RAM-only broadcast.
 async function tryPsscRamStartup(delays=['10','0','8','10']){
  if(!Array.isArray(delays)||!delays.length||delays.some(x=>!['0','8','10'].includes(x)))throw Error('Ungültiges PSSC-Startprofil');
  if(st.firmware!=='02.08.02.04'||st.adapterKind!=='ssp3'||st.iface!=='plc')return false;
  let boardId;
  try{
   await exchange('I2C_CFG 3 01 01');
   boardId=P.readData(await exchange('I2C #0 SA200RA3....P'),4);
  }catch(e){
   logging('PSSC-Start: SSP3-Erweiterung konnte nicht bestätigt werden: '+e.message);
   return false;
  }
  if(boardId.join(',')!=='17,0,7,1')return false;
  const port=st.port;
  const trial={stage:'PSSC-RAM-Start',port,session:st.sessionIndex,readVerified:false,powerRestored:false,requestedDelays:delays.slice(),delayResults:[],steps:[]};
  st.startupTrials.push(trial);
  st.powerCycleRunning=true;
  renderStatus();
  try{
   const run=async command=>{
    if(st.port!==port||st.closing)throw Error('SSP3-Verbindung während Kaltstart beendet');
    const reply=await exchange(command);
    trial.steps.push({command,reply});
    return reply;
   };
   for(const command of ['GPIO_SET 00C0','GPIO_CFG B81E','IF_CFG 7 0 0','PLC_CFG 0404 0'])
    await run(command);
   // PSSC retries with adapter delays 0, 0x08 and 0x10. The first PLC
   // read may time out; the following broadcast is the RAM-only enable.
   let ready=false;
   for(const [index,delay] of delays.entries()){
    const delayResult={delay,index,readVerified:false};trial.delayResults.push(delayResult);
    trial.powerRestored=false;
    await run('PWR_OFF 0');
    for(const command of ['IF_CFG 7 0 0','PLC R','PLC_CFG 020A 0','PLC_CFG 1 0007','PLC P'])
     await run(command);
    await run('PWR_ON FFFF '+delay+' 0');
    trial.powerRestored=true;
    await run('PLC T');
    const startupRead=delay==='0'?'PLC 0201000A.':'PLC 026D000A.';
    try{await run(startupRead)}catch(e){
     if(!/PLC nothing received/i.test(e.message))throw e;
     trial.steps.push({command:startupRead,error:e.message});
    }
    st.psscRamRecovery=true;
    await run('PLC 02FE06076C044E');
    await run('GPIO_GET');
    st.plcAddress=0x6C;
    try{await readReg(0x6A,1350)}catch(e){
     if(!/PLC nothing received/i.test(e.message))throw e;
     delayResult.postEnableNoReply=true;delayResult.error=e.message;
     continue;
    }
    ready=await probePlcAddresses('PSSC-RAM-Freigabe (Delay '+delay+')');
    if(ready&&st.readOnlySensor){
     // A UID alone must not terminate startup as a successful measuring sensor.
     // Try the verified RAM repair here, then retry a different startup delay
     // ONLY for a transient transport error before any RAM mutation.
     if(await startRamMeasurementOperation()){delayResult.readVerified=true;trial.successfulDelay=delay;break;}
     if(!st.ramRecoveryRetryable||index===delays.length-1)return true;
     trial.steps.push({delay,error:'RAM-Wiederanlauf ohne Schreibzugriff unterbrochen; nächstes Startprofil'});
     st.readOnlySensor=null;st.plcAddressVerified=false;ready=false;
     continue;
    }
    if(ready){delayResult.readVerified=true;trial.successfulDelay=delay;break;}
    trial.steps.push({delay,error:'Keine bestätigte AFE-Konfiguration; nächstes Startprofil prüfen'});
   }
   if(st.readOnlySensor){showReadOnlySensor();return true;}
   if(!ready)throw Error('PSSC-RAM-Freigabe ohne bestätigte Kalibrierbereitschaft');
   trial.readVerified=true;
   trial.verifiedUid=st.uid?.hex||null;
   show('connMsg',st.coldStartAfeRestored?'Sensor nach AFE-Wiederanlauf verbunden. Vor dem Speichern prüft die App die aktiven Messregister gegen den NVM-Plan.':'Sensor über PSSC-RAM-Freigabe verbunden. NVM-Schreiben ist auf geprüfte Kalibrierdaten begrenzt.','success');
   return true;
  }catch(e){
   trial.error=String(e.message||e);
   logging('PSSC-Start: '+trial.error);
   if(!trial.powerRestored&&st.port===port&&!st.closing){
    try{await exchange('PWR_ON 0 0 0');trial.powerRestored=true}
    catch(restoreError){throw Error('SSP3-Versorgung konnte nicht wiederhergestellt werden: '+restoreError.message)}
   }
   return false;
  }finally{
   st.powerCycleRunning=false;
   renderStatus();
   if(st.port===port&&!st.closing&&st.chip&&!st.manualLivePause)startLive();
  }
 }

 // One explicit connection/recovery action can exercise both documented
 // CR-separated USB transports without making Jürg perform two manual tests.
 // Exactly two full controlled DUT power cycles at most; stop after success
 // or any failure where the DUT supply was not positively restored.
 async function startSsp3WithBoundedRetry(){
  const port=st.port;
  if(!port||st.closing)throw Error('SSP3-Port nicht offen');
  st.startupTrials=[];
  st.magicResult=null;
  const labVariant=owLabBusy&&owLabVariant?.adapter==='ssp3'?owLabVariant:null;
  if(labVariant?.mode==='pssc')return await tryPsscRamStartup(labVariant.delays||['0','8','10']);
  if(labVariant?.mode==='combined'||labVariant?.mode==='split'||labVariant?.mode==='early-cookie'){
   if(st.firmware!=='02.08.02.04')throw Error('Isoliertes SSP3-Taktprofil für diese Firmware nicht bestätigt.');
   const early=labVariant.mode==='early-cookie';
   const baseline=owLabRecord?.programmed||owLabRecord?.original;
   const addr=early&&baseline?P.plcAddressFromConfig(baseline[17],baseline[19]):null;
   if(early&&![0x6C,0x7C].includes(addr))throw Error('Cookie-Zieladresse aus Referenz-NVM nicht bestätigt.');
   await testSsp3PowerStartup(early?'combined':labVariant.mode,{khz:labVariant.rate,delay:labVariant.rate===100?7:14},addr);
   st.startupTrials.push({...st.powerCycleResult,magicCookie:st.magicResult?{...st.magicResult}:null});
   return !!st.chip;
  }
  if(await tryPsscRamStartup())return true;
  checkSensorSearchStop();
  const knownFirmware=st.firmware==='02.08.02.04';
  const profiles=knownFirmware?[
   {mode:'combined',speed:{khz:100,delay:7}},
   {mode:'split',speed:{khz:50,delay:14}}
  ]:[
   {mode:'combined',speed:null},{mode:'split',speed:null}
  ];
  const firstAddress=st.plcAddress;
  for(const [i,profile] of profiles.entries()){
   checkSensorSearchStop();
   if(st.port!==port||st.closing||st.chip)break;
   st.magicResult=null;
   logging('SSP3-Startversuch '+(i+1)+'/2: '+profile.mode+
    (profile.speed?' / PSSC-PLC-Testprofil '+profile.speed.khz+' kHz':' / unveränderter PLC-Takt')+
    '. Keine EEPROM-Programmierung.');
   if(i===1)st.plcAddress=firstAddress===0x6C?0x7C:0x6C;
    await testSsp3PowerStartup(profile.mode,profile.speed);
   st.startupTrials.push({...st.powerCycleResult,
    magicCookie:st.magicResult?{...st.magicResult}:null});
   if(st.chip||st.readOnlySensor)return true;
   const prev=st.powerCycleResult;
   if(i===0&&prev?.powerRestored===true&&st.port===port&&!st.closing){
    logging('Erster SSP3-Start ohne Chipantwort. Zweiter und letzter Versuch mit '+
     (knownFirmware?'PSSC-PLC 50 kHz und ':'')+'getrenntem USB-Transport.');
    $('plcPowerState').textContent='Erster Startversuch ohne Chipantwort. Zweiter, letzter Versuch läuft …';
   }else break;
  }
   logging('SSP3-Start beendet: '+st.startupTrials.length+' Versuch(e), Chip erkannt='+!!st.chip+'.');
  return !!st.chip;
 }
 // A serial port can remain open while the DUT disappears. Never keep stale
 // ADC readings, chip approvals or calibration results associated with it.
 function markSensorUnavailable(reason){
  if(!st.port||st.closing||!st.chip)return;
  perf.invalidate();cancelIdleProfile();logging('Sensor-Kommunikation abgebrochen: '+reason);
  st.sensorLost=true;st.chip=false;st.plcAddressVerified=false;st.calibrationPreflight=null;st.plcRecoveryMonitor=null;st.bridgeWarmAccess=null;
  archiveStopTelemetry();st.mode='usb';st.afe0=null;
  stopLive();
  st.adc=null;st.dsp=null;st.dspError=null;st.dspT=null;st.dspTError=null;st.afe=null;st.afe0=null;st.boot=null;st.regs={};
  st.uid=null;st.uidShownForInput=null;
  st.powerCycleResult=null;st.measurementPeriod=null;st.measurementStatus=null;
  st.calStaged=false;st.calVerified=false;st.calImage=null;st.calfit=null;st.nvmDone=false;
  st.nvmBackup=null;st.nvmBackupVerified=false;st.restorePlan=null;
  st.expertOutputPlan=null;st.outputOnlyPlan=null;st.profilePendingAFE=null;
  st.programmedSnapshot=null;
  st.trend=[];erasePoints();
  seriesOfferKey=null;
  window.ELMOS_GUIDED?.onSensorReset?.({portDisconnected:false,preserveView:st.port?.transport==='ble'});
  window.ELMOS_ARCHIVE?.interrupted('Sensor-Kommunikation abgebrochen: '+reason);
  show('connMsg','Kommunikation zum E703.11 fehlgeschlagen. Der Sensor ist nicht mehr erreichbar. '+(st.bridgeBoard||'Programmer')+' bleibt über '+activeTransportLabel()+' verbunden. '+(autoReconnectEnabled&&!autoReconnectSuppressed?'Automatische Sensorerkennung im Leerlauf.':'Nach dem Anschliessen «Sensor neu initialisieren» wählen.')+' Aktive Schreibfreigaben wurden zurückgesetzt. Gesicherte Messpunkte können nach Prüfung desselben Chips wiederhergestellt werden.','warn');
  show('adcMsg','Sensor nicht verbunden. Keine aktuellen Messwerte.','warn');
  renderStatus();
  scheduleAutoReconnect();
 }
 async function reinitializeSensor(options={}){
  if(!uiReady)return show('connMsg','Softwareinitialisierung nicht abgeschlossen. Seite vollständig neu laden.','error');
  return withProgress('Sensor wird initialisiert',()=>reinitializeSensorOperation(options),true);
 }
 async function reinitializeSensorFromBanner(){
  if(manualSensorReinitPending||sensorSearchDraining())return;
  if(sensorSearchStopped()){sensorSearchStopSession=null;autoReconnectSuppressed=false;}
  if(st.adapterNoReply)return reopenSsp3Port();
  const port=st.port,session=st.sessionIndex;
  manualSensorReinitPending=true;manualSensorReinitFailedSession=null;cancelAutoReconnect();renderSensorReconnect();
  try{return await reinitializeSensor();}
  finally{
   // Also cover an early return while an automatic probe is still finishing.
   // Do not infer a failed attempt from an automatic probe alone.
   manualSensorReinitPending=false;
   if(!sensorSearchStopped()&&port&&st.port===port&&st.sessionIndex===session&&!st.closing&&!st.readOnlySensor&&!(st.chip&&st.uid?.hex)){
    manualSensorReinitFailedSession=session;
   }
   renderStatus();
   if(!st.chip||!st.uid?.hex)scheduleAutoReconnect();
  }
 }
 async function reinitializeSensorOperation({newCalibrationStart=null,ramOnlyRecovery=false}={}){
  if(hasUnresolvedNvmJournal()){
   if(st.chip&&nvmPendingWrite(st.uid?.hex))throw Error('NVM-Schreibzustand ungeklärt. Zuerst lesend prüfen.');
   if(st.port&&st.programmerConfirmed&&!st.chip)return connectPendingNvmReadOnly();
   throw Error('Offenes NVM-Journal. Keine Neuinitialisierung mit Power-Cycle; betroffenen Sensor lesend verbinden.');
  }
  if(recoveryBlocked())throw Error('SSC Recovery aktiv');
  if(st.nvmArmUnsafePort&&st.nvmArmUnsafePort===st.port)throw Error('NVM-Sperre nicht bestätigt. ESP32 neu starten und USB neu verbinden.');
  const port=st.port;
  if(!port||st.closing){show('connMsg',!port?'Kein Programmer-Port geöffnet. Bekannten Port verbinden.':'Verbindungswechsel läuft bereits.','warn');return;}
  const attemptSession=st.sessionIndex;
  // Manual recovery has priority over background auto probes. Stop future
  // retries, allow the active serial exchange to finish, then run the proven
  // manual reinitialization path on the same port.
  cancelAutoReconnect();
  if(autoReconnectBusy){
   show('connMsg','Automatische Prüfung wird abgeschlossen. Manuelle Neuinitialisierung folgt …','warn');
   if(autoReconnectPromise)await Promise.race([autoReconnectPromise.catch(()=>{}),sleep(9000)]);
   if(autoReconnectBusy){
    show('connMsg','Ein automatischer USB-Zugriff dauert noch an. Bitte den USB-Port prüfen und erneut initialisieren.','warn');
    return;
   }
  }
  cancelAutoReconnect();
  if(st.port!==port||st.sessionIndex!==attemptSession||st.closing||sensorSearchStopped())return;
  if(st.reinitRunning||st.calTask||st.writing||st.nvmWorking||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.afeWriteActive||st.ramMeasurementStarting){
   show('connMsg','Neuinitialisierung erst nach Abschluss des laufenden Chipvorgangs möglich.','warn');return;
  }
  cancelAutoReconnect();
  st.liveUserIdProof=null;
  resetNvmUserId();clearNvmWriteFeedback();
  stabilityReconnectHold=false;
  perf.invalidate();cancelIdleProfile();st.reinitRunning=true;st.ramRecoveryAttempted=false;st.ramRecoveryRetryable=false;
  st.psscRamRecovery=false;st.coldStartAfeRestored=false;st.calibrationPreflight=null;
  st.startupTrials=[];
  if(newCalibrationStart){st.bridgeColdStart=null;st.bridgeV2BlankStart=null;st.bridgeV2I2cStart=null;st.magicResult=null;st.ptcHardware=null;st.temperatureBaseline=null;st.nvmBackupProof=null;}
  st.chip=false;st.readOnlySensor=null;st.plcAddressVerified=false;st.plcAddressProbes=[];stopLive();
  if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
  st.adc=null;st.dsp=null;st.dspError=null;st.dspT=null;st.dspTError=null;st.afe=null;st.afe0=null;st.boot=null;st.regs={};
  st.uid=null;st.uidShownForInput=null;st.powerCycleResult=null;
  st.measurementPeriod=null;st.measurementStatus=null;
  st.calStaged=false;st.calVerified=false;st.nvmDone=false;
  st.nvmBackup=null;st.nvmBackupVerified=false;st.restorePlan=null;
  st.expertOutputPlan=null;st.outputOnlyPlan=null;st.profilePendingAFE=null;
  st.trend=[];erasePoints();renderStatus();
  show('connMsg','E703.11 wird am bestehenden USB-Anschluss neu initialisiert …','warn');
  try{
   await firmware();
   await selectChipInterface();
   if(st.port!==port||st.closing)throw Error('USB-Verbindung unterbrochen');
   if(st.adapterKind==='ssp3'&&st.iface==='plc'){
    // Same guarded VSUPPLY / PLC P/T / Magic-Cookie sequence used at first connect.
    // Only volatile RAM configuration is touched; no automatic NVM writes.
    $('plcPowerConfirm').checked=true;
    if(newCalibrationStart==='ssp3-power'){
     await startSsp3WithBoundedRetry();
    }else if(!await probePlcAddresses('Neuinitialisierung ohne Power-Cycle',true)){
     if(newCalibrationStart==='manual')throw Error('Manueller Neustart: keine gültige Chipantwort im Startfenster.');
     await startSsp3WithBoundedRetry();
    }
   }else{
    if(st.adapterKind==='bridge'){
     const ready=await bridgeHello();
     if(!ready)throw Error('USB-Bridge nicht bereit');
     await connectBridgeChip({directI2c:newCalibrationStart==='bridge-v2-i2c-power',forceCold:!!newCalibrationStart,ramOnlyRecovery});
    }else await detect();
   }
   checkSensorSearchStop();
   if(st.readOnlySensor){
    if(ramOnlyRecovery)throw Error('Nur Lesezugriff bestätigt; kein automatischer RAM-Messstart.');
    if(!st.ramRecoveryAttempted){showReadOnlySensor();await startRamMeasurementOperation();}
    return;
   }
   if(!st.chip)throw Error('Keine gültige Registerantwort vom E703.11 erhalten');
   st.sensorLost=false;
   show('connMsg','Sensor erfolgreich neu initialisiert. Die Verbindung und Live-Messung sind wieder bereit. Keine NVM-Programmierung durchgeführt.','success');
   logging('E703.11 ohne Seitenneuladen erneut erkannt.');
  }catch(e){
   st.chip=false;st.sensorLost=!st.adapterNoReply;stopLive();
   logging('Sensor-Neuinitialisierung fehlgeschlagen: '+String(e.message||e));
   if(sensorSearchStopped()){show('connMsg','Sensorsuche wird beendet. Programmer bleibt verbunden.','warn');return;}
   show('connMsg',st.adapterNoReply?
    'SSP3 meldet keine Antwort auf .VERSION. Dies betrifft bereits den USB-Programmieradapter. Bitte «SSP3-Port neu öffnen» wählen; bei erneutem Fehlschlag FTDI/COM-Port prüfen.':
    'Sensor-Kommunikation fehlgeschlagen. Sensor und Verkabelung prüfen und «Sensor neu initialisieren» erneut wählen. Technische Details im USB-Protokoll.','warn');
  }finally{
   st.reinitRunning=false;renderStatus();
   if(!st.chip&&!st.adapterNoReply&&!ramOnlyRecovery)scheduleAutoReconnect();
  }
  if(!ramOnlyRecovery&&!newCalibrationStart&&st.port===port&&st.chip&&nvmSessionBetaSupported()&&$('nvmSessionAutoNormalize')?.checked&&bridgeColdStartVerified()&&!shouldConfirmPageLeave(st)&&!storedCalibrationCheckpoint(st.uid?.hex)){
   try{await normalizeNvmSession({automatic:true});}catch(e){logging('NVM-first: automatische RAM-Normalisierung nicht bestätigt: '+e.message);show('nvmSessionBetaStatus',e.message,'warn');}
  }
  if(!ramOnlyRecovery&&port.transport!=='ble'&&!newCalibrationStart&&st.port===port&&st.adapterNoReply&&!st.closing)await reopenSsp3Port();
 }
 // Reopen the SAME previously authorised Web Serial port, without F5
 // or requesting fresh permissions. Only invoked by a deliberate click.
 async function reopenSsp3Port(){
  const port=st.port;
  const transport=activeTransportLabel(port);
  if(!port||!st.adapterNoReply||st.closing)return;
  if(st.writing||st.calTask||st.nvmWorking||st.powerCycleRunning||st.magicRunning||st.afeWriteActive){
   show('connMsg',transport+'-Verbindung erst nach Abschluss laufender Chipvorgänge neu öffnen.','warn');return;
  }
  if(usbConnectBusy||bleRetryBusy)return;
  if(port.transport==='ble')cancelBleRetry();
  cancelAutoReconnect();
  if(autoReconnectBusy&&autoReconnectPromise)await Promise.race([autoReconnectPromise.catch(()=>{}),sleep(9000)]);
  if(autoReconnectBusy||st.port!==port||st.closing)return;
  const previous=debugValue(debugTrace),previousSession=st.sessionIndex;
  logging(transport+'-Verbindung wird nach fehlendem Handshake neu geöffnet.');
  const closed=await disconnect();
  if(!closed)return;
  try{if(port.transport==='ble')await sleep(1500);await connect(port)}catch(e){
   logging(transport+'-Verbindung konnte nicht erneut geöffnet werden: '+String(e.message||e));
   show('connMsg',serialOpenError(e,port),'error');
  }finally{
   if(st.sessionIndex!==previousSession)for(const kind of ['usb','events','errors']){
    const limit=kind==='usb'?debugLimit:debugEventLimit;
    const combined=(previous[kind]||[]).map(x=>({...x,usbRetrySession:x.usbRetrySession??previousSession})).concat(debugTrace[kind]);
    debugTrace.dropped[kind]+=Math.max(0,combined.length-limit)+(previous.dropped?.[kind]||0);debugTrace[kind]=combined.slice(-limit);
   }
  }
 }
 let postConnectProfileTimer=null,postConnectProfileBusy=false,initialProfilePort=null;
 const optionalProfileLease=window.ELMOS_PERF.createOptionalLease();
 function cancelIdleProfile(){optionalProfileLease.cancel();clearTimeout(postConnectProfileTimer);}
 document.addEventListener('pointerdown',cancelIdleProfile,true);document.addEventListener('keydown',cancelIdleProfile,true);
 function scheduleIdleProfile(){
  cancelIdleProfile();const leaseCancelled=optionalProfileLease.begin(),port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  if(!port||!uid||(!storedDisplayProfile(uid)&&!storedStandardReference(uid)))return;
  try{decodeSafeAFE(st.afe)}catch(_){return;}
  postConnectProfileTimer=setTimeout(async()=>{
   const cancelled=()=>leaseCancelled()||st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||currentStep!==0||document.hidden;
   if(cancelled()||usbConnectBusy||newCalibrationBlocker()||st.calCapturePending||st.manualLivePause)return;
   const resume=st.live;stopLive();
   try{if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});if(cancelled()||newCalibrationBlocker())return;
    // Even with a verified image, the RAM comparisons must hold an exclusive
    // task: prevent user actions from interleaving with the profile reads.
    await restoreCalibrationDisplayProfile(null,{cancelled,maxDurationMs:1500,maxArchiveMs:400});
   }catch(e){logging('Performance: Anzeigeprofil zurückgestellt: '+e.message);}
   finally{if(resume&&st.port===port&&st.sessionIndex===session&&st.chip&&!st.manualLivePause&&!st.closing)startLive();renderStatus();}
  },2500);
 }
 async function queuePostConnectDisplayProfile(){
  clearTimeout(postConnectProfileTimer);
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  if(!port||!st.chip||!uid)return;
  try{decodeSafeAFE(st.afe)}catch(_){return;} // no automatic display-profile load on an unconfigured chip
  if(newCalibrationBusy||st.closing||postConnectProfileBusy||st.calTask||st.writing||st.nvmWorking||
     st.powerCycleRunning||st.ramMeasurementStarting||st.reinitRunning||
     st.startupRunning||st.magicRunning||st.diagRunning||window.ELMOS_TEST_LOGGER?.isBusy()){
   logging('Optionale NVM-Anzeigeprüfung übersprungen: Verbindungs- oder Tätigkeitswechsel.');
   return;
  }
  postConnectProfileBusy=true;
  try{
   logging('Optionale NVM-Anzeigeprüfung vor Live-Start (BLE 4 s / USB 30 s Budget, zwischen vollständigen Operationen, kein NVM-Schreiben).');
   if(st.live){stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{})}
   if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!st.chip||st.closing)return;
   const found=await restoreCalibrationDisplayProfile(null,{maxDurationMs:port.transport==='ble'?4000:30000});
   logging('Optionale NVM-Anzeigeprüfung beendet: '+(found?'Profil verfügbar':'kein bestätigtes Profil; Digits bleiben sichtbar')+'.');
  }catch(error){logging('Optionale NVM-Anzeigeprüfung: '+String(error.message||error))}
  finally{postConnectProfileBusy=false;logging('Optionale NVM-Anzeigeprüfung: Ablauf beendet; Kommunikationsstatus wird geprüft.');renderStatus()}
 }
 let usbConnectBusy=false;
 async function connect(port,{background=false}={}){
  if(usbConnectBusy)throw Error('USB-Verbindungsaufbau läuft bereits.');
  if(!uiReady)throw Error('Softwareinitialisierung nicht abgeschlossen. Seite vollständig neu laden.');
  if(st.port)throw Error('Es ist bereits ein Port offen');
  if(!demoEnabled){
   const resolved=port.transport==='ble'?{adapter:'bridge',family:'esp'}:resolveProgrammer(port?.getInfo?.()||{},st.adapterAuto&&!owLabBusy,$('adapterType').value);
   if(resolved.adapter==='bridge'&&$('iface').value==='spi')throw Error('DIY-Programmer unterstützt kein SPI. Bitte 1-Wire oder I²C wählen.');
   st.adapterKind=$('adapterType').value=resolved.adapter;
   st.programmerFamily=resolved.family;
   if(st.adapterAuto&&resolved.adapter==='ssp3'&&!owLabBusy){const saved=lsGet('ssp3-confirmed-baud')||'115200';if(Array.from($('baud').options).some(o=>o.value===saved))$('baud').value=saved;}
   logging('Programmer-Kandidat: '+resolved.adapter+' · USB-Familie '+(resolved.family||'manuell')+' · Firmwareprüfung erforderlich.');
  }
  // Defer polling during initial discovery and the automatic read-only profile check.
  // Preserve the existing SSP3 compatibility exception until hardware-tested.
  const deferProfile=!demoEnabled&&$('adapterType').value==='bridge';
  if(deferProfile)initialProfilePort=port;
  usbConnectBusy=true;
  const prior=[];
  const started=Date.now();
  let progress=null;
  try{
   progress=beginOperation('Verbindung wird aufgebaut · '+activeTransportLabel(port),!background);
   renderStatus();
   let result;
   for(let n=1;n<=3;n++){
    progress.update('Verbindung wird aufgebaut · '+activeTransportLabel(port)+' '+n+'/'+(port.transport==='ble'?1:3));
    result=await connectOperation(port,progress);
    const retryableBridgeHandshake=result?.retryableBridgeHandshake===true;
    if(sensorSearchStopped()||port.transport==='ble'||st.port!==port||!st.adapterNoReply||st.closing||demoEnabled||n===3||programmerBusy||(!retryableBridgeHandshake&&(autoReconnectSuppressed||programmerAwaitingFirmware())))break;
    // Only USB handshake failures trigger a reopen, never a sensor/NVM failure.
    if(st.writing||st.nvmWorking||st.nvmAttempting||st.calTask||st.powerCycleRunning)break;
    cancelAutoReconnect();
    logging('USB-Handshake fehlgeschlagen; gleicher Port wird automatisch neu geöffnet ('+(n+1)+'/3).');
    prior.push({session:st.sessionIndex,trace:debugValue(debugTrace)});
    if(!await disconnect())break;
    await sleep(350*n);
   }
   if(prior.length){
    for(const {session,trace} of prior.reverse())for(const kind of ['usb','events','errors']){
     const old=(trace[kind]||[]).map(entry=>({...entry,usbRetrySession:session}));
     const limit=kind==='usb'?debugLimit:debugEventLimit;
     const combined=old.concat(debugTrace[kind]);debugTrace.dropped[kind]+=Math.max(0,combined.length-limit)+(trace.dropped?.[kind]||0);debugTrace[kind]=combined.slice(-limit);
    }
   }
   if(st.port===port&&st.chip&&st.uid?.hex&&st.adapterKind==='bridge'&&!owLabBusy&&!hasUnresolvedNvmJournal()){
    if(st.psscRamRecovery||st.bridgeWarmAccess)logging('PLC-Recovery/Warmzugriff: optionale NVM-Anzeigeprofilprüfung zurückgestellt; Live-Digits sofort, NVM bei Bedarf.');
    else if(background&&port.transport==='ble')logging('BLE-Reconnect: optionale NVM-Anzeigeprofilprüfung zurückgestellt; Digits bis zur nächsten bestätigten NVM-Lesung.');
    else{
     logging('Performance: Live-Start vor optionalem Anzeigeprofil; Profil bei Leerlauf oder bestätigter NVM-Lesung.');
     scheduleIdleProfile();
     if(!background&&nvmSessionBetaSupported()&&$('nvmSessionAutoNormalize')?.checked&&bridgeColdStartVerified()&&!shouldConfirmPageLeave(st)&&!storedCalibrationCheckpoint(st.uid?.hex)){
      progress.update('NVM-first: RAM-Ausgangszustand prüfen');
      try{await normalizeNvmSession({automatic:true});}catch(e){logging('NVM-first: automatische RAM-Normalisierung nicht bestätigt: '+e.message);show('nvmSessionBetaStatus',e.message,'warn');}
     }
    }
   }
   return result;
  }finally{
   usbConnectBusy=false;
   if(initialProfilePort===port)initialProfilePort=null;
   try{
    perf.set('connectMs',Date.now()-started);logging('Verbindungsaufbau ohne optionale NVM-Anzeigeprüfung: '+(Date.now()-started)+' ms.');
    if(st.port===port&&st.chip&&!st.closing&&!st.manualLivePause&&!st.calTask&&!st.writing&&!st.nvmWorking)startLive();
   }finally{progress?.finish();renderStatus();}
  }
 }
 async function connectOperation(port,progress){
  if(st.port)throw Error('Es ist bereits ein Port offen');
  if(demoEnabled&&port!==demoPort)throw Error('Demo verwendet ausschliesslich den simulierten Adapter');
  if(!demoEnabled&&port.transport!=='ble'&&(!navigator.serial||!window.isSecureContext))throw Error('Chrome benötigt Web Serial über HTTPS oder localhost');
  progress?.update(port.transport==='ble'?'Bluetooth wird geöffnet':'USB-/COM-Port wird geöffnet');
  st.programmerConfirmed=false;
  await port.open({baudRate:Number($('baud').value)});
  // Fresh port must pass the regular BRIDGE_INFO handshake, which disarms NVM.
  st.nvmArmUnsafePort=null;
  progress?.update((port.transport==='ble'?'Bluetooth':'USB-Port')+' offen · Adapter und Firmware werden geprüft');
  liveSecondaryIndex=0;
  reconnectSsp3OnUsb=port.transport!=='ble';
  stabilityReconnectHold=false;
  st.port=port;st.mode='usb';st.sensorLost=false;st.adapterNoReply=false;
  autoReconnectSuppressed=false;cancelAutoReconnect();
  autoPortInfo=port?.getInfo?.()||null;
  st.liveUserIdProof=null;
  resetNvmUserId();clearNvmWriteFeedback();
  st.sessionIndex++;debugTrace=newDebugTrace();st.sessionStartedAt=new Date().toISOString();debugAppend('events',{kind:'sessionStart',step:currentStep});st.calibrationPreflight=null;
  st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;
  st.psscRamRecovery=false;st.coldStartAfeRestored=false;st.calibrationPreflight=null;
  st.ramRecoveryAttempted=false;st.ramRecoveryRetryable=false;
  st.startupTrials=[];st.chipDiag=null;st.lastPlcReply=null;st.readerAlive=false;
  st.plcAddress=0x6C;st.plcAddressVerified=false;st.plcAddressSource='';st.plcAddressProbes=[];
  st.reinitRunning=false;st.firmware='';st.bridgeBoard=null;st.bridgeOutputNvm=false;st.readOnlySensor=null;st.powerHelp=null;st.powerCycleResult=null;st.magicResult=null;st.liveReadAttempts=0;st.liveReadSuccesses=0;st.liveLastError=null;st.liveLastAttemptAt=null;st.measurementPeriod=null;st.measurementStatus=null;st.measurementError=null;st.measurementStarts=0;st.measurementFreshCount=0;st.measurementLastChangedAt=null;st.plcHostFormat=$('plcHostFormat').value;st.chip=false;st.afe=null;st.afe0=null;st.boot=null;st.regs={};st.dsp=null;st.dspError=null;st.calStaged=false;st.calVerified=false;st.nvmDone=false;st.adc=null;st.manualLivePause=false;st.afeWriteActive=false;st.ramWriteScope=null;st.uid=null;st.uidShownForInput=null;st.restorePlan=null;st.expertOutputPlan=null;st.outputOnlyPlan=null;st.iface=$('iface').value;st.adapterKind=$('adapterType').value;
  st.sensorPowerEnabled=st.adapterKind==='bridge'&&!demoEnabled;
  $('nvmRestartStatus').hidden=true;
  $('nvmRebootConfirm').checked=false;
  if(demoEnabled){st.iface='plc';st.adapterKind='ssp3'}
  else st.readerPromise=readerLoop(port);
  renderStatus();
  show('connMsg','USB offen. Firmware und Chip werden geprüft …');
  try{
   if(st.adapterKind==='bridge'){
    st.plcHostFormat='legacy';
    let bridgeReady;
    try{bridgeReady=await bridgeHello()}catch(error){if(programmerUsbFamily(port)||/timeout|zeitüberschreitung|keine antwort|no response/i.test(error.message))st.adapterNoReply=true;throw error;}
    if(!bridgeReady){st.adapterNoReply=true;autoReconnectSuppressed=true;return;}
    if(st.iface==='i2c'&&!st.bridgeI2c)throw Error('I²C benötigt ESP32-C3 v0.10 oder Pro Micro v0.27. Für diese Bridge kannst du 1-Wire wählen.');
    if(st.iface==='spi')throw Error('Diese USB-Bridge unterstützt kein SPI. Wähle 1-Wire oder I²C.');
   }
   await firmware();
   if(!demoEnabled&&!programmerHandshakeMatches(st.adapterKind,st.programmerFamily,st.bridgeBoard,debugTrace.versionReply?.raw))throw Error('Programmer-Firmware passt nicht zur USB-Kennung oder Auswahl. Sensorzugriff gesperrt.');
   st.programmerConfirmed=true;
  debugTrace.startupLogProgrammer={confirmed:true,demo:!!demoEnabled,adapter:st.adapterKind,board:st.bridgeBoard||null,transport:demoEnabled?'demo':port.transport==='ble'?'ble':'usb'};
   if(!demoEnabled){const transport=port.transport==='ble'?'ble':'usb';lsSet(transportPreferenceKey,transport);if(transport==='ble')lsSet(bleRememberKey,port.device.id);else lsSet(bleRememberKey,'');}
   if(!demoEnabled){lsSet('elmos-adapter-type-v1',st.adapterKind);logging('Programmer bestätigt: '+(st.bridgeBoard||'ELMOS SSP3')+' · '+st.iface);}
   progress?.update('Adapter-Firmware erkannt · Schnittstelle wird vorbereitet');
   renderStatus();
   await selectChipInterface();
   progress?.update('Schnittstelle bereit · Sensorerkennung läuft');
   try{
    checkSensorSearchStop();
    if(hasUnresolvedNvmJournal()){
     await connectPendingNvmReadOnly();
     progress?.update('Recovery: lesender Sensorzugriff ohne Neustart bestätigt');return;
    }
    if(st.adapterKind==='bridge'&&!demoEnabled){
     await connectBridgeChip();
     checkSensorSearchStop();
     progress?.update(st.chip?'Chip und UID bestätigt · Abschlussprüfung':'Adapter bereit · Chip noch nicht erkannt');
     return;
    }
    if(!demoEnabled&&st.adapterKind==='ssp3'&&st.iface==='plc'){
     // The user confirmed that this lab's DUT is powered from SSP3 VSUPPLY.
     // A fresh power-up opens the NVM-configured 4/10/200-ms PLC window.
     // Run the already protected Power / PLC P / PLC T sequence for EVERY
     // SSP3+One-Wire connection. Never run for I2C, SPI or an ESP32 bridge.
     // The permission flag is internal to the hardware-tested startup routine;
     // there is no stale user setting or checkbox.
     $('plcPowerConfirm').checked=true;
     logging('SSP3 + One Wire: automatischer Sensorstart über VSUPPLY; PLC-Format '+st.plcHostFormat+'.');
     if(owLabForceSsp3Start||!await probePlcAddresses('Erstverbindung ohne Power-Cycle',true)){
      progress?.update('SSP3 bereit · Startfenster und Sensor-RAM werden geprüft');
      await startSsp3WithBoundedRetry();
     }
     checkSensorSearchStop();
     if(!owLabVariant&&st.readOnlySensor&&!st.ramRecoveryAttempted){
      progress?.update('Sensor lesbar · RAM-Messbereitschaft wird geprüft');
      await startRamMeasurementOperation();
     }
     progress?.update(st.chip?'Chip und UID bestätigt · Verbindung bereit':'SSP3 bereit · Chip noch nicht bestätigt');
     return;
    }
    await detect();checkSensorSearchStop();
   }catch(e){
    if(st.closing||st.port!==port)return;
    st.chip=false;
    if(sensorSearchStopped()){show('connMsg','Sensorsuche wird beendet. Programmer bleibt verbunden.','warn');renderStatus();return;}
    logging('Chiptest: '+e.message);
    if(st.adapterKind==='ssp3'&&st.iface==='plc'){
     logging('SSP3 und IF_CFG bereit, Chipzugriff fehlgeschlagen. USB bleibt offen. Startfenster-Test manuell aktivierbar.');
     $('plcStartupState').textContent='SSP3 bereit; PLC-Lesezugriff noch ohne Sensorantwort. Elmos PSSC kann bei gleicher Verkabelung verbinden. Wahrscheinlich fehlt dessen Initialisierungssequenz. Original-SSP3-Befehlsfolge vergleichen. Erster Fehler: '+e.message;
     const msg=st.chipDiag?.probes?.some(p=>p.addr===R_AFE&&p.value===0)?'Sensor antwortet, aber CFG_AFE1 ist 0x0000. Der AFE-Wiederanlauf konnte nicht bestätigt werden. Details im Diagnoseexport.':'SSP3 erreichbar, E703.11 meldet aber keine gültige Antwort. Der automatische SSP3-Power-Start ist für One Wire standardmässig aktiv und verwendet die gültige PLC-Frameform. Bei weiterem Fehler steht das Diagnoseprotokoll im Expertenmodus zur Verfügung.';
     show('connMsg',msg,'warn');
     renderStatus();
     return;
    }
    if(st.adapterKind==='bridge'){
     const board=st.bridgeBoard||'DIY-Programmer';
     const message=st.bridgeRxNote||(e.message.includes('PLC_NO_VALID_FRAME')
      ?board+' verbunden. Warte auf E703.11. Prüfe Versorgung und AODO-Verkabelung und verbinde den Adapter erneut.'
      :board+' erreichbar. E703.11-Zugriff fehlgeschlagen: '+e.message);
     show('connMsg',message,'warn');
     renderStatus();
     return;
    }
    try{await runChipDiagnostics('Automatisch nach zweiter fehlgeschlagener Chiperkennung: '+e.message)}
    catch(diagError){logging('Lesende Zusatzdiagnose fehlgeschlagen: '+diagError.message)}
    show('connMsg','SSP3 erreichbar, aber Chiperkennung nicht bestätigt: '+e.message+'. Die lesende Zusatzdiagnose ist unten geöffnet. Keine weiteren automatischen USB-Neuverbindungen. Keine Schreibfreigabe.','warn');
    renderStatus();
   }
  }catch(e){
   if(st.closing||st.port!==port)return;
   if(sensorSearchStopped()){show('connMsg','Sensorsuche wird beendet. Programmer bleibt verbunden.','warn');return;}
   const retryableBridgeHandshake=!st.programmerConfirmed&&st.adapterKind==='bridge'&&port.transport!=='ble'&&programmerUsbFamily(port)!=='esp'&&/antwortet nicht auf (?:BRIDGE_INFO|\.VERSION)/i.test(e.message);
   if(!st.programmerConfirmed){st.adapterNoReply=true;autoReconnectSuppressed=true;cancelAutoReconnect();}
   logging('Handshake: '+e.message);
   if(retryableBridgeHandshake){show('connMsg','USB-Port offen, aber keine ESP32-Firmwareantwort. Programmer-Verbindung nicht bestätigt.','warn');return {retryableBridgeHandshake:true};}
   if(programmerAwaitingFirmware()){
    cancelAutoReconnect();
    show('connMsg','DIY-Programmer per USB verbunden, ELMOS-Firmware noch nicht bestätigt. Unter Einstellungen → DIY-Programmer-Firmware installieren oder aktualisieren.','warn');
   }else show('connMsg','USB offen. Initialisierung fehlgeschlagen: '+e.message,'warn');
  }finally{
   // Also recover after the USB bridge connected with no DUT attached yet.
   if(st.port===port&&!st.closing&&(!st.chip||!st.uid?.hex)){
     if(port.transport==='ble'&&(st.adapterNoReply||!st.readerAlive||!st.programmerConfirmed)){if(!bleRetryBusy&&bleRetrySafe())scheduleBleRetry(port);}
     else scheduleAutoReconnect(2800);
    }
  }
  renderStatus();
 }
 async function disconnect(){
  if(recoveryBlocked())return false;
  const port=st.port;
  if(!port||st.closing)return false;
  if(st.nvmWorking||st.calTask||st.writing||st.powerCycleRunning||st.ramMeasurementStarting){
   show('connMsg','Bitte den laufenden RAM-/NVM-Vorgang vor dem Trennen abschliessen.','error');
   return false;
  }
  if(st.adapterKind==='bridge'&&port.transport!=='ble'&&st.responseWait&&st.readerAlive){cancelAutoReconnect();show('connMsg','Programmer führt noch einen Befehl aus. Erst dessen Abschluss abwarten; USB wird nicht vorzeitig geschlossen.','warn');return false;}
  perf.invalidate();cancelIdleProfile();st.startupAbort=true;
  st.closing=true;
  stopLive();
  show('connMsg',activeTransportLabel(port)+'-Verbindung wird getrennt …');
  if(st.responseWait){
   const waiter=st.responseWait;
   st.responseWait=null;
   clearTimeout(waiter.timer);
   waiter.reject(Error('Port wird getrennt'));
  }
  try{
   const reader=st.reader;
   const readerDone=st.readerPromise;
   await reader?.cancel().catch(()=>{});
   await readerDone;
   await st.cmdQueue;
   await port.close();
   window.ELMOS_ARCHIVE?.interrupted('USB-Verbindung getrennt');
   Object.assign(st,{
    port:null,readerPromise:null,readerAlive:false,programmerConfirmed:false,chip:false,readOnlySensor:null,sensorLost:false,adapterNoReply:false,bridgeBoard:null,reinitRunning:false,afe0:null,sensorPowerEnabled:false,mode:'offline',firmware:'',boot:null,afe:null,
    nvmBackup:null,nvmBackupVerified:false,calImage:null,calVerified:false,calStaged:false,nvmDone:false,
    dsp:null,adc:null,dspError:null,manualLivePause:false,afeWriteActive:false,ramWriteScope:null,
    uid:null,uidShownForInput:null,restorePlan:null,expertOutputPlan:null,outputOnlyPlan:null
   });
   $('nvmRestartStatus').hidden=true;
   resetNvmUserId();clearNvmWriteFeedback();
   show('connMsg','USB-Verbindung getrennt.','success');
   return true;
  }catch(e){
   logging('Trennen: '+e.message);
   show('connMsg','USB-Port konnte nicht geschlossen werden: '+e.message,'error');
   return false;
  }finally{
   st.closing=false;
   if(st.port===port&&port.readable&&!st.reader)st.readerPromise=readerLoop(port);
   renderStatus();
  }
 }
 function serialPortInfo(port){
  if(port?.transport==='ble')return 'Bluetooth LE · '+(port.device?.name||'ESP32');
  let i={};try{i=port?.getInfo?.()||{}}catch(_){}
  const hex=n=>Number(n).toString(16).padStart(4,'0').toUpperCase();
  return i.usbVendorId!=null?`USB VID:${hex(i.usbVendorId)} PID:${hex(i.usbProductId??0)}`:'serieller Port';
 }
 function serialOpenError(error,port){
  const original=String(error?.message||error||'Unbekannter Fehler');
  if(port?.transport==='ble')return 'Bluetooth-Verbindung nicht hergestellt ('+(port.device?.name||'ESP32')+'): '+original;
  if(error?.name==='NotFoundError')return 'Die Portauswahl wurde abgebrochen. Es wurde keine Verbindung hergestellt.';
  if(/Failed to open serial port|access denied|permission denied|busy|resource busy|already open|cannot open/i.test(original)||error?.name==='NetworkError'||error?.name==='InvalidStateError'){
   return `USB-Port ausgewählt (${serialPortInfo(port)}), aber Windows konnte ihn nicht öffnen. Das liegt meist an einem belegten COM-Port oder am FTDI-VCP-Treiber. 1. Originale PSSC-GUI, Terminalprogramme und andere Chrome-Tabs mit serieller Verbindung schliessen. 2. Windows-Gerätemanager → Anschlüsse (COM & LPT): Das SSP3 muss als USB Serial Port (COMx) ohne Warnsymbol erscheinen. 3. Board kurz aus- und wieder einstecken und «Bekannten Port verbinden» erneut versuchen. Falls kein COM-Port vorhanden ist, FTDI-VCP-Treiber prüfen. Technischer Fehler: ${original}`;
  }
  return `USB-Verbindung nicht hergestellt (${serialPortInfo(port)}): ${original}`;
 }
 let hideBlePinReply=false;
 async function bleConfiguration(config=null){
  if(demoEnabled||usbConnectBusy||st.closing||st.writing||st.nvmWorking||st.calTask||st.powerCycleRunning||st.reinitRunning||st.magicRunning||st.diagRunning||st.startupRunning||window.ELMOS_TEST_LOGGER?.isBusy())throw Error('Laufenden Vorgang zuerst beenden.');
  if(!st.port||st.bridgeBoard!=='ESP32-C3 SuperMini'||!st.programmerConfirmed||!(/\bv0\.(36|37|38|39|40|41)\b/i.test(debugTrace.versionReply?.raw||'')||st.port.transport!=='ble'&&/\bv0\.35\b/i.test(debugTrace.versionReply?.raw||'')))throw Error('ESP32 V0.36 oder neuer über USB oder Bluetooth verbinden (V0.35 nur USB).');
  if(config&&(!/^[A-Za-z0-9_-]{1,16}$/.test(config.alias)||!(/^\d{6}$/.test(config.pin)||(config.pin==='OFF'||config.pin==='KEEP'&&/\bv0\.(36|37|38|39|40|41)\b/i.test(debugTrace.versionReply?.raw||'')))))throw Error('Bluetooth-Konfiguration ungültig.');
  const resume=st.live&&!st.manualLivePause,port=st.port;stopLive();
  try{if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await st.cmdQueue;if(st.port!==port||!st.readerAlive)throw Error('Programmer-Verbindung nicht bereit.');
    hideBlePinReply=true;
    if(config){const reply=await exchange('BLE CONFIG '+config.alias+' '+config.pin,3000);if(!reply.includes('# BLE CONFIG SAVED REBOOT_REQUIRED'))throw Error('Speicherung nicht bestätigt.');return true;}
    const reply=await exchange('BLE STATUS',3000);const values=Object.fromEntries(Array.from(reply.matchAll(/\b([A-Z]+)=([^\s]+)/g),m=>[m[1],m[2]]));if(!/^[0-9A-F]{12}$/i.test(values.ID||'')||!values.ALIAS||!values.PIN)throw Error('Bluetooth-Status ungültig.');return values;
  }finally{hideBlePinReply=false;if(resume&&st.port===port&&st.chip&&!st.closing)startLive();}
 }
 async function readGuidedBlePin(){
  if(demoEnabled||usbConnectBusy||st.closing||st.writing||st.nvmWorking||st.calTask||st.powerCycleRunning||st.reinitRunning)throw Error('Laufenden Vorgang zuerst beenden.');
  if(!st.port)throw Error('Zuerst ESP32 über USB verbinden.');
  if(st.port.transport==='ble'||st.adapterKind!=='bridge'||!st.programmerConfirmed||st.bridgeBoard!=='ESP32-C3 SuperMini')throw Error('ESP32-C3 mit V0.32 über USB verbinden.');
  const resume=st.live&&!st.manualLivePause,port=st.port;stopLive();
  try{if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await st.cmdQueue;if(st.port!==port||!st.readerAlive)throw Error('USB-Verbindung nicht bereit.');hideBlePinReply=true;const reply=await exchange('BLE PIN',3000);const pin=reply.match(/# BLE PIN (\d{6}|OFF)/);if(!pin)throw Error('Kein gültiger PIN. BLE-Initialisierung oder Firmware prüfen.');let status='';if(/\bv0\.(33|34|35|36|37|38|39|40|41)\b/i.test(st.firmware||'')||/\bv0\.(33|34|35|36|37|38|39|40|41)\b/i.test(debugTrace.versionReply?.raw||'')){try{status=(await exchange('BLE STATUS',3000)).split(/\r?\n/).find(l=>l.startsWith('# BLE STATUS'))?.replace('# BLE STATUS ','')||'';}catch(e){status='BLE-Status nicht lesbar';}}return {pin:pin[1],status};}
  finally{hideBlePinReply=false;if(resume&&st.port===port&&st.chip&&!st.closing)startLive();}
 }
 async function readBlePin(){
  if(st.port||usbConnectBusy||demoEnabled)return;
  let port,reader,writer;try{
   port=await navigator.serial.requestPort({filters:[{usbVendorId:0x303a,usbProductId:0x1001}]});if(st.port||usbConnectBusy)return;usbConnectBusy=true;
   await port.open({baudRate:115200});reader=port.readable.getReader();writer=port.writable.getWriter();await writer.write(new TextEncoder().encode('BLE PIN\r'));
   let reply='';const timer=setTimeout(()=>reader.cancel().catch(()=>{}),2500);
   try{while(reply.length<1024){const r=await reader.read();if(r.done)break;reply+=new TextDecoder().decode(r.value);if(/(?:^|[\r\n]):\r?\n$/.test(reply))break;}}finally{clearTimeout(timer);}
   const pin=reply.match(/# BLE PIN (\d{6}|OFF)/);if(!pin)throw Error('Keine BLE-PIN-Antwort. ESP32-Bluetooth-Firmware installieren.');show('connMsg','Bluetooth-PIN: '+pin[1]+' · Nur zur Kopplung verwenden.','success');
  }catch(e){show('connMsg','Bluetooth-PIN: '+e.message,'error');}finally{try{reader?.releaseLock();writer?.releaseLock();if(port?.readable||port?.writable)await port.close();}catch{}usbConnectBusy=false;renderStatus();}
 }
 async function chooseBle(){
  setPreferredTransport('ble');cancelBleRetry();if(bleRetryBusy)return;
  if(!uiReady||demoEnabled||st.port||usbConnectBusy)return;
  try{const port=await window.ELMOS_BLE.choose();if(st.port||usbConnectBusy)return;await connect(port);if(st.port===port&&!st.readerAlive)await disconnect();}
  catch(e){show('connMsg','Bluetooth: '+e.message,'error');}
 }
 async function choose(){
  setPreferredTransport('usb');
  if(!uiReady)return show('connMsg','Softwareinitialisierung nicht abgeschlossen. Seite vollständig neu laden.','error');
  if(demoEnabled)return;
  if(!webSerialAvailable())return show('connMsg',webSerialMessage(),'warn');
  let port;
  try{port=await navigator.serial.requestPort()}
  catch(e){show('connMsg',serialOpenError(e,null),e?.name==='NotFoundError'?'warn':'error');return}
  try{await connect(port)}catch(e){logging('USB öffnen: '+String(e));show('connMsg',serialOpenError(e,port),'error')}
 }
 async function auto(){
  cancelBleRetry();if(bleRetryBusy)return;
  if(!uiReady)return;
  if(demoEnabled)return;
  if(!webSerialAvailable())return show('connMsg',webSerialMessage(),'warn');
  let port;
  try{
   const list=await navigator.serial.getPorts();
   if(!list.length)return show('connMsg','Noch kein Port freigegeben. Klicke zuerst auf «USB-Port auswählen».','warn');
   const ports=st.adapterAuto?list.filter(x=>usbProgrammerFamily(x.getInfo?.()||{})):st.adapterKind==='ssp3'?list.filter(x=>usbProgrammerFamily(x.getInfo?.()||{})==='ssp3'):list.filter(x=>['esp','pro'].includes(usbProgrammerFamily(x.getInfo?.()||{})));
   port=ports.length===1?ports[0]:!st.adapterAuto&&list.length===1?list[0]:null;
   if(!port)return show('connMsg',ports.length>1||list.length>1?'Mehrere freigegebene USB-Ports. Bitte gewünschten Port auswählen.':'USB-Kennung nicht erkannt: '+serialPortInfo(list[0])+'. Bitte Programmer manuell auswählen.','warn');
   await connect(port)
  }catch(e){logging('Bekannten USB-Port öffnen: '+String(e));show('connMsg',serialOpenError(e,port),'error')}
 }
 function updateADC(a,source){st.adc={...a,source,time:Date.now()};st.trend.push({x:Date.now(),y:a.s});st.trend=st.trend.filter(v=>Date.now()-v.x<60000);st.history.push({time:new Date().toISOString(),adc_s:a.s,adc_t:a.t,adc_tc:a.tc,source:demoEnabled?'Demo':source,gains:{...st.staged}});if(st.history.length>5000)st.history.shift();$('adc').textContent=fmt(a.s);$('adct').textContent=fmt(a.t);$('adctc').textContent=fmt(a.tc);show('adcMsg',(a.s<=-32768||a.s>=32767)?'ADC_S an der digitalen Darstellungsgrenze. Mögliche Sättigung; Gain, Offset und analogen Linearbereich prüfen.':`ADC_S ${fmt(a.s)} Digits · ${activeTransportLabel()} / E703.11 · ${new Date().toLocaleTimeString('de-CH')}`,(a.s<=-32768||a.s>=32767)?'warn':'success');if(st.live&&!st.calTask&&!st.writing)scheduleLiveRender();else{renderStatus();draw();}return a.s}
 async function triggerSingleMeasurement({capture=false,temperatureTransaction=false}={}){
  if(st.measurementPeriod!==2)return;
  const tempOwner=temperatureTransaction&&capture&&st.iface==='i2c'&&st.calTask&&st.writing&&st.ramWriteScope==='dev-temperature'&&!!st.devTemperatureWrite&&temperatureAfeTransportReady()&&hasCurrentNvmBackup();
  if((st.writing&&!tempOwner)||(!capture&&st.calTask)||st.nvmWorking||st.afeWriteActive||st.powerCycleRunning||st.closing)
   throw Error('CMD start während eines anderen Chipvorgangs gesperrt.');
  if(st.iface==='i2c'){
   let flags=await readReg(0x36,1600);for(let i=0;i<20&&!(flags&1);i++){await sleep(25);flags=await readReg(0x36,1600)}
   if(!(flags&1))throw Error('I²C-Einzelmessung: Idle vor CMD start nicht bestätigt.');
   await readReg(0x2A,1600);if((await readReg(0x36,1600))&2)throw Error('I²C-Einzelmessung: altes ADC_S-Ereignis nicht gelöscht.');
  }
  const command=st.iface==='i2c'?i2cWriteCommand(0x22,0x8B93):
   P.plcHostCommand(P.plcWrite(0x22,0x8B93,st.plcAddress),st.plcHostFormat);
  await exchange(command,1600);
  st.measurementStarts++;
  let fresh=false;
  for(let k=0;k<12;k++){
   await sleep(25);
   const flags=await readReg(0x36,1600);
   st.measurementStatus=flags;
   if(flags&0x0002){fresh=true;break}
  }
  if(!fresh)throw Error('CMD start gesendet, aber STATUS.adc_s_up blieb 0: keine neue ADC-Konversion bestätigt.');
 }
 async function readADC({allowPartial=false,temperatureTransaction=false}={}){
  if(!st.chip)throw Error('Chip-Lesezugriff noch nicht bestätigt');
  if(st.iface==='i2c'&&st.adapterKind==='bridge')await triggerSingleMeasurement({capture:true,temperatureTransaction});
  // ADC_S first: a missing temperature reply must never hide a valid pressure
  // live value. Strict callers (calibration/verification) still require both
  // temperature registers; the live loop uses allowPartial:true only.
  const batch=!allowPartial&&fastBleRamAvailable()?await readRegisterList([0x2A,0x28,0x26]):null;
  const s=P.sign16(batch?batch[0]:await readReg(0x2A));
  let t=null,tc=null,temperatureError=null;
  if(batch){t=P.sign16(batch[1]);tc=P.sign16(batch[2]);}
  else if(allowPartial){
   try{t=P.sign16(await readReg(0x28))}
   catch(e){temperatureError='ADC_T: '+e.message}
   try{tc=P.sign16(await readReg(0x26))}
   catch(e){temperatureError=(temperatureError?temperatureError+'; ':'')+'ADC_TC: '+e.message}
  }else{
   t=P.sign16(await readReg(0x28));
   tc=P.sign16(await readReg(0x26));
  }
  try{
   const dsp=P.sign16(await readReg(0x30));
   updateDSP(dsp,'usb');
  }catch(e){
   st.dsp=null;st.dspError=e.message;renderDSPLive();
   if(!st.lastDspError||Date.now()-st.lastDspError>12000){
    logging('DSP_S kann nicht gelesen werden: '+e.message);st.lastDspError=Date.now()
   }
  }
  const value=updateADC({s,t,tc},'usb').s;
  if(temperatureError){
   if(!st.lastTempError||Date.now()-st.lastTempError>12000){
    logging('Live-ADC_S verfügbar, Temperaturregister teilweise nicht lesbar: '+temperatureError);
    st.lastTempError=Date.now();
   }
   show('adcMsg','ADC_S live: '+fmt(s)+' Digits. Temperatur noch nicht vollständig lesbar: '+temperatureError,'warn');
  }
  return value;
 }
 // Live acquisition is deliberately independent from strict three-channel
 // calibration sampling. Each cycle publishes a NEW ADC_S immediately. One
 // secondary channel is sampled per cycle; missing ADC_T/ADC_TC/DSP_S cannot
 // suppress subsequent pressure readings. No RAM/NVM writes or power cycles.
 async function readLiveSample(){
  if(!st.chip||!st.port)throw Error('Kein bestätigter Chip für Live-Messung');
  const previous=st.adc;
  // While the AFE is unconfigured, poll identity and the AFE read-only.
  // A missing bridge or disabled converter is not a missing chip.
  let configured=true;try{decodeSafeAFE(st.afe)}catch(_){configured=false;}
  if(!configured){
   const uid=st.uid?.hex;
   if(!uid||await readCalibrationUid()!==uid)throw Error('Chip-UID bei Kommunikationsprüfung nicht bestätigt.');
   st.afe=await readReg(R_AFE);
   try{st.staged={...decodeSafeAFE(st.afe)};gainSummary();}catch(_){}
   st.adc=null;st.dsp=null;st.dspT=null;renderStatus();
   return null;
  }
  if(st.iface==='plc'&&(st.adapterKind==='ssp3'||st.bridgePsscRam))await triggerSingleMeasurement();
  if(st.iface==='i2c'&&st.adapterKind==='bridge')await triggerSingleMeasurement();
  // BLE continuous conversion: primary and one secondary in one request.
  const order=window.ELMOS_PERF.secondaryOrder(perfView()),channel=order[liveSecondaryIndex++%order.length];
  const secondaryAddress=[0x28,0x26,0x30,0x2E][channel];
  let primary,secondary=null;
  if(secondaryAddress!==undefined&&st.measurementPeriod===1&&fastBleRamAvailable(true)&&liveBleBatchFailedSession!==st.sessionIndex){
   const port=st.port,session=st.sessionIndex;
   try{[primary,secondary]=await readRegisterList([0x2A,secondaryAddress],readReg,true);}
   catch(e){
    if(st.port!==port||st.sessionIndex!==session||!st.readerAlive||st.closing||st.sensorLost)throw e;
    liveBleBatchFailedSession=session;
    if(port.transport!=='ble')throw e; // do not continue after an ambiguous USB reply
    logging('BLE-Live-Batch fehlgeschlagen; Einzelabfragen für diese Sitzung: '+e.message);
   }
  }
  const s=P.sign16(primary??await readReg(0x2A,1600)); // primary: every cycle
  const readSecondary=async addr=>secondary!==null&&addr===secondaryAddress?secondary:readReg(addr,1100);
  if(previous&&Number.isFinite(previous.s)&&previous.s!==s){
   st.measurementFreshCount++;
   st.measurementLastChangedAt=Date.now();
  }
  if(!st.live||st.writing||st.calTask||st.nvmWorking)return s; // yield between complete serial operations
  const monitored=channel===4?await monitorRecoveredPlc():false;
  if(channel===4&&st.coldStartAfeRestored&&st.adapterKind==='ssp3'&&st.iface==='plc'){
   if(await readReg(R_AFE,1350)===0){
    const error=Error('Sensorneustart erkannt: CFG_AFE1 ist wieder 0x0000');
    error.code='RAM_PROFILE_LOST';
    throw error;
   }
  }
  updateADC({s,t:previous?.t??null,tc:previous?.tc??null},'usb');
  try{
   if(channel===0){
    const t=P.sign16(await readSecondary(0x28));
    if(st.adc){st.adc.t=t;scheduleLiveRender()}
   }else if(channel===1){
    const tc=P.sign16(await readSecondary(0x26));
    if(st.adc){st.adc.tc=tc;scheduleLiveRender()}
   }else if(channel===2){
    updateDSP(P.sign16(await readSecondary(0x30)),'usb');
   }else if(channel===3){
    // DSP_T already includes the chip temperature calibration coefficients.
    st.dspT={raw:P.sign16(await readSecondary(0x2E)),time:Date.now()};
    st.dspTError=null;scheduleLiveRender();
   }else if(channel===4&&!monitored){
    // Probe read-only temperature settings, one register per idle secondary
    // slot; never write or reconfigure the chip during live monitoring.
    const required=[0x1E,0x04,...CAL.factoryTemperatureAddresses,...CAL.programmedTemperatureAddresses];
    const pending=required.find(address=>!Number.isInteger(st.regs[address]));
    if(pending!==undefined){
     st.regs[pending]=await readReg(pending,1100);
     renderStatus();
    }
   }
   // Channel 4 is otherwise ADC_S-only, preserving a short polling cycle.
  }catch(e){
   const name=channel===0?'ADC_T':channel===1?'ADC_TC':channel===2?'DSP_S':channel===3?'DSP_T':'Temperatur-Konfig';
   if(name==='DSP_S'){st.dsp=null;st.dspError=e.message;renderDSPLive()}
   if(name==='DSP_T'){st.dspT=null;st.dspTError=e.message;renderStatus()}
   if(name==='ADC_T'&&st.adc){st.adc.t=null;renderStatus()}
   if(name==='ADC_TC'&&st.adc){st.adc.tc=null;renderStatus()}
   if(!st.lastSecondaryError||Date.now()-st.lastSecondaryError>12000){
    logging('Live '+name+' separat nicht lesbar: '+e.message+'; ADC_S wird weiterhin aktualisiert.');
    st.lastSecondaryError=Date.now();
   }
  }
  return s;
 }
 function startLive(){
  if(programmerBusy||$('sscRecoveryDialog')?.open||recoveryBlocked()||window.ELMOS_ONEWIRE_LAB_ACTIVE||st.live||st.calTask||!st.chip||st.powerCycleRunning||st.closing||!st.port||initialProfilePort===st.port)return;
  st.live=true;st.consecutiveErrors=0;const generation=++liveLoopGeneration;
  livePacing?.reset();
  logging('Live-Messung gestartet: ADC_S zyklisch, ADC_T/ADC_TC/DSP_S/DSP_T verteilt; kein NVM-Schreiben.');
  renderStatus();
  (async function loop(){
   if(!st.live||generation!==liveLoopGeneration)return;
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(!st.live||generation!==liveLoopGeneration)return;
   let successful=null,readDurationMs=null;
   try{
    if(!st.writing&&!st.calTask&&!st.nvmWorking){
     st.liveReadAttempts++;
     st.liveLastAttemptAt=Date.now();
     const readStarted=performance.now();
     const p=readLiveSample();st.liveReadPromise=p;
     try{
      await p;st.liveReadSuccesses++;st.liveLastError=null;
      successful=true;
     }catch(e){successful=false;throw e}
     finally{
      readDurationMs=performance.now()-readStarted;perf.set('liveMs',readDurationMs);
      if(st.liveReadPromise===p)st.liveReadPromise=null;
     }
    }
    st.consecutiveErrors=0;
   }catch(e){
    if(generation!==liveLoopGeneration)return;
    st.consecutiveErrors++;st.liveLastError=String(e.message||e);
    logging('ADC_S-Livefehler ('+st.consecutiveErrors+', Versuch '+st.liveReadAttempts+'): '+st.liveLastError);
    // One failure may be transient; two consecutive missing primary ADC replies
    // invalidate chip presence. Keep the SSP3 USB port open for manual recovery.
    if((st.consecutiveErrors>=2||e.code==='RAM_PROFILE_LOST'||st.adapterNoReply)&&!st.writing&&!st.calTask&&!st.nvmWorking&&!st.powerCycleRunning){
     const resume=st.adapterKind==='ssp3'&&st.iface==='plc'&&st.uid?.hex&&
      st.uid.hex===lsGet('ssp3-auto-ram-uid')&&!st.manualLivePause;
     // Do not classify a failed conversion as a communication loss. Check
     // the physical UID (and PLC config address) again before disconnecting.
     let stillCommunicating=false;
     if(!st.adapterNoReply&&e.code!=='RAM_PROFILE_LOST'&&st.uid?.hex&&st.readerAlive){
      const port=st.port,session=st.sessionIndex,uid=st.uid.hex;
      try{
       stillCommunicating=await readCalibrationUid()===uid;
       if(stillCommunicating&&st.iface==='plc')stillCommunicating=P.plcAddressFromConfig(await readReg(0x06),await readReg(0x0A))===st.plcAddress;
       stillCommunicating=stillCommunicating&&st.port===port&&st.sessionIndex===session&&!st.closing;
      }catch(_){stillCommunicating=false;}
     }
     if(stillCommunicating){
      st.adc=null;st.dsp=null;st.dspT=null;st.consecutiveErrors=0;
      show('adcMsg','Chip verbunden; keine bestätigte Messung. ADC/AFE und Sensorbrücke separat prüfen.','warn');renderStatus();
     }else{
      markSensorUnavailable(st.liveLastError);
      if(resume&&st.readerAlive)void reinitializeSensor();
     }
    }else{
     show('adcMsg','Kommunikation zum Sensor wird überprüft. Erneuter Leseversuch läuft …','warn');
     renderStatus();
    }
   }finally{
    // Fast mode is strictly opt-in. All existing intervals stay unchanged.
    // This timer fires only AFTER the complete serial read finishes.
    if(liveIntervalMs===250&&successful!==null)
     livePacing?.observe(successful,readDurationMs);
    if(generation===liveLoopGeneration&&st.live&&st.port&&!st.closing){
     let configured=true;try{decodeSafeAFE(st.afe)}catch(_){configured=false;}
     const pacing=liveIntervalMs===250&&livePacing?livePacing.delay(250):liveIntervalMs;
     const interval=window.ELMOS_PERF.polling(perfView(),liveIntervalMs,readDurationMs,!!(successful&&fastBleRamAvailable(true)),!!st.consecutiveErrors,configured);
     const safeInterval=liveIntervalMs===250&&pacing>250?Math.max(interval,pacing):interval;
     lastLiveDelayMs=Math.round(safeInterval);st.timeout=setTimeout(loop,safeInterval);
    }
    if(successful===true&&st.live)scheduleLiveRender();else{renderLiveOverview();perfRender();}
   }
  })()
 }
 function stopLive(){liveLoopGeneration++;st.live=false;clearTimeout(st.timeout);st.timeout=null;renderStatus()}
 async function bootSnapshot(read=readReg){if(!st.chip)throw Error('Chip nicht verbunden');const values=await readRegisterList(LOCKED,read);return Object.fromEntries(LOCKED.map((a,i)=>[a,values[i]]))}
 function bootString(b){return LOCKED.map(a=>`${REG_NAMES[a]} 0x${h(a)} = 0x${h(b[a],2)} · gesperrt`).join('\n')}
 async function readBoot(){
  return withProgress('Bootregister werden gelesen',()=>readBootOperation());
 }
 async function readBootOperation(){try{const a=await bootSnapshot(),b=await bootSnapshot();if(!sameBoot(a,b))throw Error('Bootregister nicht stabil');st.boot=a;$('regdump').textContent=bootString(a);show('bootMsg','Bootregister zweifach gelesen. Boot-/Schnittstellenregister schreibgeschützt; NVM-Bereich nur im gesicherten Kalibrierablauf programmierbar.','success');return a}catch(e){st.boot=null;show('bootMsg','Bootregister-Prüfung fehlgeschlagen: '+e.message,'error');throw e}finally{renderStatus()}}
 async function registerDump(){
  return withProgress('Chipregister werden gelesen',()=>registerDumpOperation());
 }
 async function registerDumpOperation(){try{if(!st.chip&&!st.readOnlySensor)throw Error('Chip-Lesezugriff nicht bestätigt');const regs=[...LOCKED,0x14,0x16,0x18,0x1A,0x1C,0x1E,0x26,0x28,0x2A];for(const a of regs)st.regs[a]=await readReg(a);$('regdump').textContent=regs.map(a=>`0x${h(a)}  ${REG_NAMES[a]||'Register'}  0x${h(st.regs[a],2)} ${LOCKED.includes(a)?'GESCHÜTZT':''}`).join('\n');show('bootMsg','Diagnoseregister gelesen. Bootregister bleiben schreibgeschützt.','success')}catch(e){show('bootMsg','Registerlesen: '+e.message,'error')}}
 function i2cWriteCommand(addr,word){
  return st.adapterKind==='bridge'?'I2C WRITE '+h(addr)+h(word,2):P.i2cWrite(addr,word);
 }
 async function unlockRAM(){if(st.adapterKind==='bridge'&&st.iface==='plc'){await exchange('PLC ACCESS',3500)}else if(st.iface==='plc'){await exchange('PLC P',3500);await exchange('PLC T',3500)}else {for(const w of [0xF75A,0x0CC7,0xD21E])await lowLevelWrite(0x22,w,true)}}
 async function lowLevelWrite(addr,word,forUnlock=false){if(!st.port||!st.afeWriteActive||!st.chip)throw Error('AFE-Schreibzugriff nur während expliziter RAM-Übernahme zulässig');if(addr!==R_AFE&&!(addr===R_BRIDGE&&st.bridgeWriteAllowed)&&!(forUnlock&&addr===0x22))throw Error('Nur freigegebene AFE0/AFE1-RAM-Bits und RAM-Freigabecookies zulässig');if(addr===0x22&&!([0xF75A,0x0CC7,0xD21E].includes(word)))throw Error('Nicht erlaubtes CMD-Cookie');let cmd;if(st.iface==='plc'){if(addr!==R_AFE&&addr!==R_BRIDGE)throw Error('PLC nutzt PLC P / PLC T für RAM-Freigabe');cmd=P.plcWrite(addr,word,st.plcAddress)}else if(st.iface==='i2c'){cmd=i2cWriteCommand(addr,word)}else{cmd=P.spiWrite(addr,word)}await exchange(cmd,2300)}
 async function commitGain(target){
  return withProgress('AFE-Einstellung wird geschrieben',()=>commitGainOperation(target));
 }
 async function commitGainOperation(target){
  if(st.writing||st.calTask||st.nvmWorking){
   show('writeMsg','Ein anderer Schreib- oder Kalibriervorgang läuft.','warn');
   return false
  }
  if(!st.port||!st.chip||st.mode!=='usb'){
   show('writeMsg','Keine bestätigte Chipverbindung – AFE-Einstellung nicht verändert.','error');
   return false
  }
  if(!P.goodG(target)){
   show('writeMsg','Ungültiger AFE-Stufencode.','error');
   return false
  }
  if(!demoEnabled&&(st.measurementPeriod===0||(Number.isInteger(st.regs[4])&&(st.regs[4]&3)!==2))){
   try{await ensureCalibrationMeasurementReady();}catch(e){show('writeMsg',e.message,'error');return false;}
  }
  const resumeLive=st.live&&!st.manualLivePause;
  let writeAttempted=false;
  st.writing=true;
  st.afeWriteActive=true;
  stopLive();
  renderStatus();
  show('writeMsg','AFE wird direkt ins Sensor-RAM übertragen und rückgelesen …','warn');
  try{
   // Keine gleichzeitigen SSP3-Kommandos mit einer noch laufenden Live-Messung.
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   let beforeBoot,originalWord;
   if(fastBleRamAvailable()){
    const words=await readRegisterList([...LOCKED,R_AFE]);
    beforeBoot=Object.fromEntries(LOCKED.map((a,i)=>[a,words[i]]));
    originalWord=words[LOCKED.length];
    if(st.boot&&!sameBoot(st.boot,beforeBoot))throw Error('Bootregister seit der letzten Prüfung verändert');
   }else{
    beforeBoot=await bootSnapshot();
    if(st.boot&&!sameBoot(st.boot,beforeBoot))throw Error('Bootregister seit der letzten Prüfung verändert');
    originalWord=await readReg(R_AFE);
   }
   const original=decodeSafeAFE(originalWord);
   const next=P.encAFE(originalWord,target);
   if(st.iface!=='plc'&&!(st.iface==='i2c'&&st.bridgeI2c&&st.adapterKind==='bridge')&&(beforeBoot[6]&0x8000))throw Error('CRC-geschützte I²C/SPI-Verbindung: RAM-Schreiben gesperrt');
   if(next===originalWord){
    st.afe=originalWord;
    st.staged={...original};
    gainSummary();
    show('writeMsg','AFE-Einstellung ist im Chip-RAM bereits aktiv.','success');
    return true
   }
   const adcBefore=P.sign16(await readReg(0x2A));
   await unlockRAM();
   writeAttempted=true;
   await lowLevelWrite(R_AFE,next);
   let actual;
   if(fastBleRamAvailable()){
    const [afe,...words]=await readRegisterList([R_AFE,...LOCKED]);
    actual=afe;
    if(actual!==next){const e=Error('AFE-Rücklesefehler: Soll 0x'+h(next,2)+' Ist 0x'+h(actual,2));sessionValidationFailure('AFE-RAM Rücklesen 0x'+h(R_AFE),e,'Soll 0x'+h(next,2)+' / Ist 0x'+h(actual,2),'AFE / RAM');throw e;}
    if(!sameBoot(beforeBoot,Object.fromEntries(LOCKED.map((a,i)=>[a,words[i]]))))throw Error('Bootregister nach AFE-Übernahme verändert');
   }else{
    actual=await readReg(R_AFE);
    if(actual!==next){const e=Error('AFE-Rücklesefehler: Soll 0x'+h(next,2)+' Ist 0x'+h(actual,2));sessionValidationFailure('AFE-RAM Rücklesen 0x'+h(R_AFE),e,'Soll 0x'+h(next,2)+' / Ist 0x'+h(actual,2),'AFE / RAM');throw e;}
    if(!sameBoot(beforeBoot,await bootSnapshot()))throw Error('Bootregister nach AFE-Übernahme verändert');
   }
   st.afe=actual;
   st.staged=decodeSafeAFE(actual);
   erasePoints();
   st.trend=[];
   await window.ELMOS_ARCHIVE?.event('afe_ram_changed',{before:originalWord,after:actual,AFE:{...st.staged},supply:archiveVoltages()});
   gainSummary();
   let adcAfter=null;
   try{adcAfter=await readADC()}catch(e){logging('ADC-Lesung nach AFE-RAM-Änderung: '+e.message)}
   show('writeMsg','AFE automatisch ins RAM geschrieben und bestätigt. '+
    (Number.isFinite(adcAfter)?'ADC_S: '+fmt(adcBefore)+' → '+fmt(adcAfter)+' Digits. ':'')+
    'Weitere Stufen können direkt eingestellt werden. Bereits aufgenommene Kalibrierpunkte wurden zurückgesetzt.','success');
   return true
  }catch(e){
   st.boot=null;
   logging('AFE-RAM-Schreibfehler: '+e.message);
   if(writeAttempted)erasePoints(); // Unklarer Zustand: alte Kalibrierpunkte niemals weiterverwenden.
   try{
    if(st.port&&st.chip){
     const actual=await readReg(R_AFE);
     st.afe=actual;
     st.staged=decodeSafeAFE(actual);
     gainSummary()
    }
   }catch(readError){
    st.afe=null;
    logging('AFE-Rücklesung nach Fehler: '+readError.message)
   }
   show('writeMsg','AFE-RAM-Übernahme fehlgeschlagen: '+e.message+
    '. '+(writeAttempted?'Messpunkte vorsorglich verworfen.':'Keine AFE-Schreibbestätigung.')+
    ' Bitte Chipzustand kontrollieren.','error');
   return false
  }finally{
   st.afeWriteActive=false;
   st.writing=false;
   renderStatus();
   if(resumeLive&&st.port&&st.chip)startLive()
  }
 }
 async function sample(){if(!st.chip)throw Error('Keine bestätigte Chip-Leseverbindung');return P.sign16(await readReg(0x2A))}
 
 async function capture(which){
  if(st.calCapturePending){show('calMsg','Messpunkt wird noch abgeschlossen.','warn');return;}
  st.calCapturePending=true;
  try{
   if(st.calTask||st.writing||st.nvmWorking)throw Error('Ein Mess- oder Wartungsvorgang läuft');
   const pmin=Number($('pmin').value),pmax=Number($('pmax').value);
   if(!Number.isFinite(pmin)||!Number.isFinite(pmax)||!(pmax>pmin))throw Error('Unterer und oberer Referenzwert sind ungültig');
   if(!st.chip)throw Error('Keine aktive Chipverbindung');
   const p=which==='lo'?pmin:pmax,name=pointName(which),at=new Date().toISOString(),temperature=Number($(which==='lo'?'calLoTemp':'calHiTemp').value);
   if(!Number.isFinite(temperature)||temperature< -40||temperature>125)throw Error('Referenztemperatur ausserhalb −40 bis 125 °C');
   await window.ELMOS_ARCHIVE?.ensureCalibration();
   demoPort?.setReference(p,temperature);
   const capturePort=st.port,captureSession=st.sessionIndex,captureUid=st.uid?.hex;
   const samples=await measureCalibrationSamples(name);
   if(!st.chip||st.closing||st.port!==capturePort||st.sessionIndex!==captureSession||st.uid?.hex!==captureUid)throw Error('Sensorverbindung während Messpunktaufnahme geändert. Messpunkt nicht übernommen.');
   const record={kind:which,name,pressure:p,temperature,...samples,at,gains:{...st.staged},unit:pressureUnit()};
   addCalPoint(record);
   await window.ELMOS_ARCHIVE?.event('calibration_point',{point:record,AFE:{...st.staged},supply:archiveVoltages()});
   refreshPoints()
  }catch(e){try{await window.ELMOS_ARCHIVE?.event('error',{stage:'calibration_point',which,message:e.message,rawSamples:e.rawSamples||null,spread:e.spread??null})}catch(_){}show('calMsg','Messung fehlgeschlagen: '+e.message,'error')}
  finally{st.calCapturePending=false;renderFlowState()}
 }
 
 function refreshPoints(){
  const a=st.points.lo,b=st.points.hi;
  renderCalPoints();renderFlowState();
  if(!a||!b){
   for(const id of ['hub','middle','usage'])$(id).textContent='—';
   show('recommendation','Für die AFE-Empfehlung müssen beide Druckendpunkte aufgenommen sein.','warn');
   return show('calMsg','Unteren und oberen Referenzpunkt aufnehmen. Bereits gemessene andere Punkte bleiben erhalten.');
  }
  const span=Math.abs(b.v-a.v),mid=(a.v+b.v)/2,max=Math.max(Math.abs(a.v),Math.abs(b.v));
  $('hub').textContent=fmt(span);$('middle').textContent=fmt(mid);$('usage').textContent=(Math.max(a.v<0?-a.v/32768:a.v/32767,b.v<0?-b.v/32768:b.v/32767)*100).toFixed(1)+' %';
  if(!calEndpointsReady())show('calMsg',calibrationReadinessReason(),'warn');
  else show('calMsg','Alle '+calibrationPointCount()+' Kalibrierpunkte aufgenommen. Berechnung ist freigegeben.','success');
  const advise=(Math.min(a.v,b.v)<=-32768||Math.max(a.v,b.v)>=32767)?'Digitale Darstellungsgrenze erreicht: mögliche Sättigung. AFE und Linearbereich prüfen.':span<18000?'Signalhub klein: PGA1/PGA2 optimieren und alle Punkte erneut aufnehmen.':Math.abs(mid)>7000?'Signalmitte verschoben: Offset prüfen und Messpunkte erneut aufnehmen.':'AFE-Hub grundsätzlich geeignet. Nach vollständiger Messung Koeffizienten berechnen.';
  show('recommendation',advise,'success')
 }
 async function verify(){
  try{
   if(!calEndpointsReady())throw Error('Zuerst beide Referenzpunkte aufnehmen');
   demoPort?.setReference(Number($('ptest').value));
   const a=st.points.lo,b=st.points.hi,val=await sample();
   const pred=a.pressure+(val-a.v)*(b.pressure-a.pressure)/(b.v-a.v);
   const set=Number($('ptest').value),tol=Number($('tol').value),err=pred-set;
   if(!Number.isFinite(set)||!Number.isFinite(tol)||tol<=0)throw Error('Prüfwert oder Toleranz ungültig');
   st.verify={adc:val,calculated:pred,expected:set,error:err,tolerance:tol,unit:pressureUnit(),pass:Math.abs(err)<=tol,kind:'optional-raw-only'};
   show('verifyMsg','Optionale Rohwert-Vorprüfung: ADC_S '+fmt(val)+' · berechnet '+pred.toFixed(4)+' '+pressureUnit()+' · Referenz '+set.toFixed(4)+' '+pressureUnit()+' · Abweichung '+err.toFixed(4)+' '+pressureUnit()+'. KEINE DSP- oder NVM-Verifikation.',st.verify.pass?'success':'warn')
  }catch(e){show('verifyMsg','Optionale Rohwert-Prüfung fehlgeschlagen: '+e.message,'error')}
 }

 function selectedDspChartReference(){
  const value=Number($('calDspLimit')?.value);
  return Number.isInteger(value)&&value>=1000&&value<=32000?value:null;
 }
 function updateDspChartReference(){
  const limit=selectedDspChartReference();
  const adcTarget=window.ELMOS_GUIDED_AUTO_AFE?.chartTarget?.()??null;
  const guidedTarget=adcTarget??limit;
  const label=$('gwAfeTargetLabel'),hint=$('gwAfeTargetHint');
  if(label)label.textContent=adcTarget!==null?'ADC_S-Ziel:':'DSP-Ziel:';
  if(hint)hint.textContent=adcTarget!==null?'(Auto-AFE-Ziel, keine Sättigungsgrenze)':'(Referenz, keine ADC-Grenze)';
  for(const [id,value] of [['gwAfeDspTarget',guidedTarget],['classicAfeDspTarget',limit]]){const el=$(id);if(el){const text=value===null?'—':'±'+fmt(value)+' Digits';if(el.textContent!==text)el.textContent=text;}}
  return $('chart')?.closest('#gwAfeChartHost')?guidedTarget:limit;
 }
 function draw(){const dspReference=updateDspChartReference();const c=$('chart');if(!c||c.closest('[hidden]'))return;const d=window.devicePixelRatio||1,w=Math.round(c.clientWidth*d),h=Math.round(c.clientHeight*d);if(w<20)return;if(c.width!==w||c.height!==h){c.width=w;c.height=h}const g=c.getContext('2d');g.clearRect(0,0,w,h);
 const dark=document.documentElement.dataset.theme==='dark';const x0=55*d,y0=10*d,yh=h-20*d,y=v=>y0+(32767-v)/65535*(yh-y0);g.font=`${11*d}px sans-serif`;for(const v of [32767,0,-32768]){g.beginPath();g.strokeStyle=v?(dark?'#718096':'#b8c5d2'):(dark?'#536e84':'#d7e4ef');g.setLineDash([]);g.moveTo(x0,y(v));g.lineTo(w-8*d,y(v));g.stroke();g.setLineDash([]);g.fillStyle=dark?'#d7e5f0':'#74849a';g.fillText((v>0?'+':'')+v,5*d,y(v)+4*d)}if(dspReference!==null){g.save();g.strokeStyle=dark?'#c5a5fa':'#8261b4';g.lineWidth=1.5*d;g.setLineDash([6*d,4*d]);for(const v of [dspReference,-dspReference]){g.beginPath();g.moveTo(x0,y(v));g.lineTo(w-8*d,y(v));g.stroke();}g.restore();}const prediction=ptcDev?window.ELMOS_PTC_DEV_UI?.pressureBand?.():null;if(prediction){g.save();g.fillStyle='rgba(222,173,46,.18)';g.fillRect(x0,y(Math.min(32767,prediction.max)),w-x0-8*d,y(Math.max(-32768,prediction.min))-y(Math.min(32767,prediction.max)));g.strokeStyle='#d9a72e';g.setLineDash([4*d,3*d]);for(const v of [prediction.min,prediction.max])if(v>=-32768&&v<=32767){g.beginPath();g.moveTo(x0,y(v));g.lineTo(w-8*d,y(v));g.stroke()}g.restore()}if(st.trend.length<1)return;const left=Date.now()-60000,x=t=>x0+(w-x0-10*d)*Math.max(0,Math.min(1,(t-left)/60000));g.beginPath();g.strokeStyle=getComputedStyle(document.documentElement).getPropertyValue('--preset-chart').trim()||(dark?'#9bddff':'#2867a6');g.lineWidth=2*d;st.trend.forEach((p,i)=>i?g.lineTo(x(p.x),y(p.y)):g.moveTo(x(p.x),y(p.y)));g.stroke()}
 function download(name,txt,mime='application/json'){let b=new Blob([txt],{type:mime}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=(demoEnabled?'DEMO_':'')+name;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000)}
 const report=()=>({tool:'ELMOS E703.11 Kalibrierassistent v0.7.131',created:new Date().toISOString(),connection:demoEnabled?'Demo':st.port?'USB':'offline',hardwareValidated:false,unit:pressureUnit(),pointNames:{lower:pointName('lo'),upper:pointName('hi')},interface:st.iface,firmware:st.firmware,bootProtection:'Boot-/Werks-NVM-Schreiben gesperrt; kalibrierungsbezogenes User-NVM mit Bestätigung freigegeben',ramWriteActive:!!st.ramWriteScope,registers:st.regs,bootSnapshot:st.boot,chipUID:st.uid?.hex||null,expertOutput:st.expertOutputPlan,AFE:st.afe,gains:st.staged,low:st.points.lo,high:st.points.hi,verification:st.verify,calibrationPoints:st.calpoints,plannedCalibrationPointCount:calibrationPointCount(),requestedSamplesPerPoint:Number($('calSampleCount').value),requestedDSPOutputLimit:Number($('calDspLimit').value),coefficientFit:st.calfit,calRamVerified:st.calVerified,lastDSP:st.dsp,chipDiagnostic:st.chipDiag,lastPlcReply:st.lastPlcReply,displayRange:getActiveDSPRange(),nvmState:{backupVerified:st.nvmBackupVerified,programmed:st.nvmDone},samples:st.history.slice(-1500),trace:st.log});

 // ============ Kalibrierung + NVM (AN0203 / AN0204 / Datasheet 2023) ============
 const ca=(id,msg,type='')=>show(id,msg,type);
 
 function renderCalPoints(){
  const out=$('calPointsList');if(!out)return;
  const count=calibrationPointCount();
  const displayOrder=calibrationDisplayReferences(count);
  const numberByKey=new Map(displayOrder.map((x,index)=>[x.key,index+1]));
  const number=x=>numberByKey.get(x.kind==='extra'?'extra'+x.slot:x.kind)??0;
  out.textContent=st.calpoints.length?st.calpoints.slice().sort((a,b)=>number(a)-number(b)).map(x=>
   'Messpunkt '+number(x)+' · '+x.name+' · '+Number(x.pressure).toFixed(3)+' '+pressureUnit()+' · '+Number(x.temperature).toFixed(1)+' °C · ADC_S '+fmt(x.adc_s)+' · ADC_T '+fmt(x.adc_t)
  ).join('\n'):'Noch keine Messpunkte.';
  renderCalibrationPlan()
 }
 function addCalPoint(x){
  if(!Number.isFinite(x.adc_s)||!Number.isFinite(x.adc_t)||!Number.isFinite(x.pressure)||!Number.isFinite(x.temperature))throw Error('ADC_S/ADC_T oder Referenz fehlt');
  const previousPoints=st.calpoints.slice();
  if(x.kind==='lo'||x.kind==='hi')st.calpoints=st.calpoints.filter(p=>p.kind!==x.kind);
  else st.calpoints=st.calpoints.filter(p=>!(p.kind==='extra'&&p.slot===x.slot));
  x.temperatureUid=st.uid?.hex||null;
  x.temperatureDisplaySource=pressureOnlyCalibration()?'internal':selectedTemperatureSource();
  x.temperatureCfgEn=st.regs[4]??null;
  st.nvmDone=false;st.calpoints.push(x);
  // Persist the complete current point set before publishing any success or advancing the UI.
  try{saveCalibrationCheckpoint();}
  catch(error){st.calpoints=previousPoints;throw error;}
  if(x.kind==='lo'||x.kind==='hi')st.points[x.kind]={v:x.adc_s,pressure:x.pressure,unit:x.unit,name:x.name,gains:{...x.gains},at:x.at};
  invalidateCalculation('Messpunkte geändert. DSP-Koeffizienten erneut berechnen.');
  renderCalPoints()
 }
 async function captureCalPoint(slot){
  if(st.calCapturePending){ca('calPointsMsg','Messpunkt wird noch abgeschlossen.','warn');return;}
  st.calCapturePending=true;
  try{
   const count=calibrationPointCount();
   if(!Number.isFinite(count)||!Number.isInteger(slot)||slot<1||slot>count-2)throw Error('Messpunkt für die gewählte Anzahl nicht aktiv');
   if(st.calTask||st.writing||st.nvmWorking)throw Error('Ein Mess- oder Wartungsvorgang läuft');
   const pr=Number($('calExtra'+slot+'Pressure').value),t=Number($('calExtra'+slot+'Temp').value),lo=Number($('pmin').value),hi=Number($('pmax').value);
   if(!Number.isFinite(pr)||pr<lo||pr>hi||!Number.isFinite(t)||t< -40||t>125)throw Error('Referenzwert oder Temperatur ungültig');
   if(!st.chip)throw Error('Kein Chip verbunden');
   const name=$('calExtra'+slot+'Name').value.trim()||'Messpunkt '+(slot+1);
   await window.ELMOS_ARCHIVE?.ensureCalibration();
   demoPort?.setReference(pr,t);
   const capturePort=st.port,captureSession=st.sessionIndex,captureUid=st.uid?.hex;
   const samples=await measureCalibrationSamples(name);
   if(!st.chip||st.closing||st.port!==capturePort||st.sessionIndex!==captureSession||st.uid?.hex!==captureUid)throw Error('Sensorverbindung während Messpunktaufnahme geändert. Messpunkt nicht übernommen.');
   const record={kind:'extra',slot,name,pressure:pr,unit:pressureUnit(),temperature:t,...samples,at:new Date().toISOString(),gains:{...st.staged}};
   addCalPoint(record);
   await window.ELMOS_ARCHIVE?.event('calibration_point',{point:record,AFE:{...st.staged},supply:archiveVoltages()});
   ca('calPointsMsg','Messpunkt '+(slot+1)+' mit '+samples.sampleCount+' Samples aufgenommen.','success');
   refreshPoints()
  }catch(e){try{await window.ELMOS_ARCHIVE?.event('error',{stage:'calibration_extra_point',slot,message:e.message,rawSamples:e.rawSamples||null,spread:e.spread??null})}catch(_){}ca('calPointsMsg','Messpunkt '+(slot+1)+': '+e.message,'error')}
  finally{st.calCapturePending=false;renderFlowState()}
 }
 
 const shownDspRiskWarnings=new Set();
 let dspRiskProposalContext=null;
 function resetDspRiskForNewCalibration(){
  shownDspRiskWarnings.clear();dspRiskProposalContext=null;
  if($('dspRiskDialog')?.open)$('dspRiskDialog').close();
 }
 function dspRiskContext(){
  return {port:st.port,session:st.sessionIndex,uid:st.uid?.hex,points:JSON.stringify(st.calpoints),references:JSON.stringify(calibrationReferenceSnapshot()),limit:Number($('calDspLimit').value)};
 }
 function dspRiskContextMatches(saved){
  const now=dspRiskContext();
  return !!saved&&!!st.chip&&!!now.port&&saved.port===now.port&&saved.session===now.session&&saved.uid===now.uid&&saved.points===now.points&&saved.references===now.references&&saved.limit===now.limit;
 }
 function guidedDspRetryAvailable(){
  return window.ELMOS_GUIDED?.canRetryDspLimit?.()===true;
 }
 // Prefer the production calibration steps before smaller fallback reductions.
 function saturationDspLimit(current){
  if(!Number.isInteger(current)||current<=1000||current>32000)return null;
  return [30000,28500,25000].find(limit=>limit<current)??Math.max(1000,Math.floor((current-1500)/500)*500);
 }
 function applySuggestedDspLimit(proposed){
  if(st.calTask||st.writing||st.nvmWorking||st.closing||!st.chip)return;
  if(!Number.isInteger(proposed)||proposed<1000||proposed>=Number($('calDspLimit').value))return;
  if(guidedDspRetryAvailable()){
   void window.ELMOS_GUIDED.retryDspLimit(proposed);return;
  }
  $('calDspLimit').value=String(proposed);
  $('calDspLimit').dataset.userEdited='1';
  $('calDspLimit').dispatchEvent(new Event('change',{bubbles:true}));
  if(window.ELMOS_GUIDED?.isOpen?.())window.ELMOS_GUIDED.goToCoefficients?.();
  else step(3);
  calcCoefficients();
  $('calDspLimit').focus({preventScroll:true});
 }
 // Trigger only after explicit calculation, RAM staging or independent verification.
 // Never pop up in the 250 ms live loop. Keep existing visible warnings as well.
 function showDspRiskPopup({key,type,title,description,advice,suggestedLimit}){
  const dlg=$('dspRiskDialog');
  if(!dlg||!key||shownDspRiskWarnings.has(key))return;
  shownDspRiskWarnings.add(key);
  $('dspRiskType').textContent=type||'DSP-Warnung';
  $('dspRiskTitle').textContent=title;
  $('dspRiskDescription').textContent=description;
  $('dspRiskAdvice').textContent=advice;
  const apply=$('dspRiskApplyLimit');
  const candidate=Number(suggestedLimit);
  const canApply=Number.isInteger(candidate)&&candidate>=1000&&candidate<=32000&&
   candidate<Number($('calDspLimit').value);
  apply.hidden=!canApply;
  apply.dataset.suggestedLimit=canApply?String(candidate):'';
  dspRiskProposalContext=canApply?dspRiskContext():null;
  if(canApply)apply.textContent='DSP-Endwert ±'+fmt(candidate)+' einsetzen, Koeffizienten berechnen'+(guidedDspRetryAvailable()?' und ins RAM schreiben':'');
  // RAM staging may still be inside the blocking operation dialog. Show this
  // modal only after that operation has closed, never behind another dialog.
  const proposalContext=dspRiskProposalContext;
  const openWhenReady=()=>{
   if(!dlg.isConnected||(canApply&&(dspRiskProposalContext!==proposalContext||!dspRiskContextMatches(proposalContext))))return;
   if($('operationProgressDialog')?.open){
    window.setTimeout(openWhenReady,80);
    return;
   }
   if(!dlg.open)dlg.showModal();
  };
  window.setTimeout(openWhenReady,0);
 }
 let guidedFitArchivePromise=null;
 function calcCoefficients(){
  guidedFitArchivePromise=null;
  $('calDspProposal').hidden=true;
  $('calTempFallback').hidden=true;
  let fitRequest=null;
  try{
   if(st.calTask||st.writing||st.nvmWorking)throw Error('Es läuft ein anderer Vorgang');
   if(!calEndpointsReady())throw Error(calibrationReadinessReason());
   const pmin=Number($('pmin').value),pmax=Number($('pmax').value);
   if(st.calpoints.some(p=>JSON.stringify(p.gains)!==JSON.stringify(st.staged)))throw Error('Gain wurde nach der Aufnahme geändert. Messpunkte erneut erfassen');
   const pressureOnly=pressureOnlyCalibration(),selectedSource=pointTemperatureSource();
   const ptcFit=!pressureOnly&&selectedSource==='bridge'&&devTemperatureReady('bridge');
   const extFit=!pressureOnly&&selectedSource==='external'&&devTemperatureReady('external');
   if((!pressureOnly&&selectedSource!=='internal'&&!ptcFit&&!extFit)||!['internal','bridge','external'].includes(selectedSource)||st.calpoints.some(p=>p.temperatureSource!==selectedSource))throw Error('Temperaturquelle der Messungen stimmt nicht überein.');
   const orderS=Number($('calSOrder').value),orderT=Number($('calTOrder').value),outputLimit=Number($('calDspLimit').value);
   if(!Number.isInteger(outputLimit)||outputLimit<1000||outputLimit>32000)throw Error('DSP-Endwert muss zwischen 1’000 und 32’000 Digits liegen');
   const fitMode=$('calFitMode').value;
   fitRequest={pmin,pmax,orderS,orderT,fitMode,outputLimit,...productTkeSettings()};
    if(['tk0','fixed-tke'].includes(fitMode)&&(orderS!==1||orderT!==1))throw Error('3-Punkte-TK0 benötigt linearen Druck UND Temperaturordnung 1. Temperaturordnung 0 würde die TK0-Messung ignorieren.');
    const required=['tk0','fixed-tke'].includes(fitMode)?3:(orderS+1)*(orderT+1);
    if(st.calpoints.length<required)throw Error('Für diese Polynom- und Temperaturordnung sind mindestens '+required+' unabhängige Messpunkte nötig. Anzahl in Schritt 3 erhöhen.');
   const options={...fitRequest};
   const proof=!demoEnabled&&(ptcFit||extFit)?assertPreflightForFit():null;
   const words=ptcFit?devTemperatureWords():null;
   const factory=ptcFit?{afe2:words.afe2,cfgEn:demoEnabled?8:words.cfgEn,g01:demoEnabled?0:proof.words[11],g2off:demoEnabled?0:proof.words[12]}:null;
   if(ptcFit){
     const response=ELMOS_TEMPERATURE_AFE.bridgeTemperatureResponse(st.calpoints);
     if(response&&!response.valid){
      const error=Error('PTC-Temperatursignal zu klein: ADC_T-Hub '+fmt(response.hub)+' Digits bei '+response.deltaT.toFixed(1)+' K Temperaturänderung am gleichen Druck. Erwartet wird eine klar messbare Änderung (Diagnosegrenze '+fmt(response.minimum)+' Digits). Tatsächliche Sensortemperatur, PTC-Paste/Parallelpfad und Temperatur-AFE prüfen. Temperaturmesspunkte danach erneut aufnehmen.');
      error.code='PTC_TEMPERATURE_RESPONSE';throw error;
     }
    }
    const solution=ptcFit?ELMOS_TEMPERATURE_AFE.fitBridgeOffline(st.calpoints,options,factory,CAL.fit):CAL.fit(st.calpoints,options);
   if(ptcFit&&!demoEnabled){solution.offlineOnly=false;solution.experimentalHardware=true;}
   if(extFit){solution.temperatureSource='external';if(!demoEnabled)solution.experimentalHardware=true;}
   solution.displayReference=Object.freeze({min:pmin,max:pmax,unit:pressureUnit(),
    selected:$('calUnit').value,customUnit:$('calUnitOther').value.trim()});
   if(['tk0','fixed-tke'].includes(fitMode)&&(solution.pressureOnly||solution.ignoredTemperaturePoints!==0||
       solution.points!==st.calpoints.length||!Array.isArray(solution.registers.tcoeffs)))
    throw Error('TK0-Berechnung unvollständig: alle gemessenen Druck-/Temperaturpunkte müssen berücksichtigt werden.');
    // Any new DSP fit invalidates a previous analogue output proposal:
    // gain/offset must be recalculated against this exact DSP end range.
    st.expertOutputPlan=null;st.outputOnlyPlan=null;
    st.calfit=solution;st.calImage=null;st.calStaged=false;st.calVerified=false;st.calValidation=[];renderDSPLive();
    if(window.ELMOS_ARCHIVE?.active)guidedFitArchivePromise=window.ELMOS_ARCHIVE.event('coefficient_fit',{solution,AFE:{...st.staged}}).then(()=>true).catch(e=>{show('calFitMsg','Archivfehler: '+e.message,'error');return false});
   const r=solution.registers;
   $('calCoeffList').textContent='S_O 0x'+h(r.so,2)+' (Q3.12)  S_F 0x'+h(r.sf,2)+' (Q3.12)\n'+r.coeffs.map((x,i)=>'S'+String(i).padEnd(2)+' 0x'+h(x,2)+'    '+CAL.fromQ(x,15).toFixed(7)).join('\n')+(r.tcoeffs?'\nT_O '+h(r.to,2)+' T_F '+h(r.tf,2)+'\n'+r.tcoeffs.map((x,i)=>'T'+i+': 0x'+h(x,2)).join('\n'):'\nTemperaturpfad bleibt unverändert.');
   const note=(solution.tke?'Vorgegebener TK E: '+CAL.tkeFromPercent(solution.tkePercentPerK,solution.tkeUnit)+' '+solution.tkeUnit+' (nicht gemessen). ':'')+'DSP-Ziel ±'+fmt(solution.outputLimit)+' Digits (Reserve bis +32’767: '+fmt(32767-solution.outputLimit)+' Digits). Max. Fitfehler '+solution.stats.maxDigits.toFixed(2)+' Digits · RMS '+solution.stats.rmsDigits.toFixed(2)+' Digits.';
   const noTk=solution.pressureOnly&&solution.ignoredTemperaturePoints>0;
   const scope=noTk?' OHNE TK-Kompensation: Nur '+solution.points+' von '+solution.recordedPoints+' Messpunkten bei '+solution.referenceTemperature+' °C wurden für den Druckfit verwendet. Der Temperatureinfluss ist NICHT kompensiert oder als null nachgewiesen; bisherige T-Register bleiben unverändert.':'';
   const tightHeadroom=solution.outputLimit>=31000;
   const headroomWarning=tightHeadroom?' Achtung: Der DSP-Zielbereich liegt nahe der 16-Bit-Grenze. Auch bei gutem numerischem Fit kann der reale Chip DSP-Sättigung melden. Bei STATUS_SYNC.dsp_sat den DSP-Endwert verkleinern, neu rechnen und RAM/DSP erneut prüfen.':'';
   show('calFitMsg','Berechnung erfolgreich ('+solution.points+' verwendete von '+st.calpoints.length+' erfassten Punkten). '+note+scope+headroomWarning+(solution.stats.lowSignalHubWarning?' Hinweis: ADC_S-Hub unter 4000 Digits, Genauigkeit real prüfen.':'')+' Jetzt RAM-Schreibfreigabe aktivieren, Original-NVM prüfen und dann die berechneten Koeffizienten ins RAM übertragen. Die JavaScript-Berechnung ist noch nicht als identisch mit der Hersteller-DLL bestätigt.',noTk||solution.stats.maxDigits>100||tightHeadroom||solution.stats.lowSignalHubWarning?'warn':'success');
   if(tightHeadroom){
    showDspRiskPopup({
     key:'high-dsp-limit:'+solution.outputLimit,
     type:'Hoher DSP-Zielwert',
     title:'Wenig Reserve zur DSP-Grenze',
     description:'Gewählter DSP-Endwert: ±'+fmt(solution.outputLimit)+
      ' Digits. Bis zur positiven 16-Bit-Grenze bleiben nur '+
      fmt(32767-solution.outputLimit)+' Digits Reserve.',
     advice:'Das ist noch keine gemessene Sättigung. Bei Druck- oder Temperaturabweichungen kann der interne DSP dennoch übersteuern. Empfehlung: ±30’000 Digits als Ausgangspunkt verwenden, die Koeffizienten neu berechnen und anschliessend RAM und unabhängige DSP-Prüfung wiederholen.',
     suggestedLimit:30000
    });
   }
   show('calRamStageMsg','Koeffizienten berechnet, aber noch nicht ins Chip-RAM übertragen.','warn');
   renderFlowState()
  }catch(e){
   invalidateCalculation('Berechnung fehlgeschlagen: '+e.message);
   show('calFitMsg','Berechnung fehlgeschlagen: '+e.message,'error');
   // A failed temperature fit is not a safe implicit change to the pressure-only profile.
    const name=e.coefficient?.name||'';
    const tempCoefficient=/^T(?:_F|_O|[0-3])$/.test(name)||(/^S\d+$/.test(name)&&Number(name.slice(1))%4!==0);
    if(fitRequest?.orderT>0&&(e.code==='PTC_TEMPERATURE_RESPONSE'||tempCoefficient||/ADC_T|Temperatur|T-Normalisierung/i.test(e.message))){
     const bridge=selectedTemperatureSource()==='bridge';
     const vals=st.calpoints.map(p=>Number(p.adc_t)).filter(Number.isFinite);
     const span=vals.length?Math.max(...vals)-Math.min(...vals):null;
     $('calTempFallbackText').textContent=(bridge?'Brückentemperatur / PTC: Temperaturmessquelle und tatsächliche Temperaturstufen prüfen. ':'Temperaturmessquelle und tatsächliche Temperaturstufen prüfen. Eine temperaturstabile Druckbrücke ist kein Fehler. ')+(span===null?'':'ADC_T-Gesamthub: '+fmt(span)+' Digits. ')+'Bei einem ungültigen Temperatursignal Temperaturmesspunkte korrigieren. Für einen bewusst reinen Druckabgleich einen neuen Abgleich ohne TK-Kompensation planen. Keine automatische Umschaltung des Messprofils.';
     $('calTempFallback').hidden=false;
    }
    if(e.code==='COEFFICIENT_OUT_OF_RANGE'&&/^S\d+$/.test(e.coefficient?.name||'')&&fitRequest){
    const proposal=CAL.suggestDspLimit(st.calpoints,fitRequest);
    if(proposal){
     $('calDspProposal').dataset.suggestedLimit=String(proposal.outputLimit);
     $('calDspProposalText').textContent='Der DSP-Koeffizient '+e.coefficient.name+' benötigt '+e.coefficient.value.toFixed(8)+
      ', zulässig sind maximal '+e.coefficient.max.toFixed(8)+'. Eine Neuberechnung mit ±'+fmt(proposal.outputLimit)+
      ' Digits ist numerisch möglich (mit Koeffizientenreserve). Die aufgenommenen Messpunkte bleiben erhalten. Anschliessend RAM und DSP prüfen.';
     $('calDspProposalApply').textContent='±'+fmt(proposal.outputLimit)+' Digits übernehmen und neu berechnen'+(guidedDspRetryAvailable()?' und ins RAM schreiben':'');
     $('calDspProposal').hidden=false;
     showDspRiskPopup({
      key:'coefficient-overflow:'+e.coefficient.name+':'+fitRequest.outputLimit,
      type:'Koeffizient ausserhalb des Bereichs',
      title:'DSP-Koeffizient zu hoch',
      description:'Der Koeffizient '+e.coefficient.name+' ist mit dem aktuellen DSP-Endwert nicht darstellbar: '+e.coefficient.value.toFixed(8)+
       ' bei maximal '+e.coefficient.max.toFixed(8)+'.',
      advice:'Ein kleinerer DSP-Endwert von ±'+fmt(proposal.outputLimit)+' Digits wurde rechnerisch vorgeschlagen. Nach Übernahme neu berechnen und die Kalibrierung im Chip-RAM erneut unabhängig prüfen. Im NVM wurde nichts geändert.',
      suggestedLimit:proposal.outputLimit
     });
    }
   }
  }
 }

 async function maintWrite(addr,word){
  // Restricted, never public raw-register interface. Only for controlled calibration/NVM transaction.
  if(!st.calTask||!st.port||!st.chip||!st.ramWriteScope)throw Error('Technischer Wartungszugriff nur während gewählter Schreib-/Backup-Aktion erlaubt');
  if(!Number.isInteger(word)||word<0||word>65535||!Number.isInteger(addr)||addr%2)throw Error('Ungültige Registerdaten');
  if(nvmPendingWrite(st.uid?.hex)&&addr===0x4E&&(word&0xFF00)===0xA300&&(!st.nvmPendingActive||st.nvmPendingActive.port!==st.port||st.nvmPendingActive.session!==st.sessionIndex||st.nvmPendingActive.uid!==st.uid?.hex))throw Error('Ungeklärter NVM-Schreibversuch. Keine weitere Programmierung.');
  if(st.ramWriteScope==='aodo-sda-ram'){
   const grant=addr===0x22&&[0xF75A,0x0CC7,0xD21E,0x62A2].includes(word);
   const exact=st.aodoSdaExpected?.addr===addr&&st.aodoSdaExpected?.word===word&&st.aodoSdaExpected?.iface===st.iface;
   const plc=st.iface==='plc'&&addr===0x06&&exact&&st.plcAddressVerified;
   const i2c=st.iface==='i2c'&&(grant||exact&&[0x04,0x06,0x0C].includes(addr));
   if(!st.writing||st.nvmWorking||!(plc||i2c))throw Error('I²C-Test: nicht freigegebener RAM-Zugriff.');
   await exchange(plc?P.plcHostCommand(P.plcWrite(addr,word,st.plcAddress),st.plcHostFormat):i2cWriteCommand(addr,word),4000);return;
  }
  if(st.ramWriteScope==='parameter-editor'){
    if(st.parameterExpected?.addr!==addr||st.parameterExpected?.word!==word)throw Error('Parameter-Editor: nicht freigegebener RAM-Zugriff.');
    await exchange(P.plcHostCommand(P.plcWrite(addr,word,st.plcAddress),st.plcHostFormat),4000);return;
   }
   if(st.ramWriteScope==='bridge-v2'){
   // V2 only accepts the explicitly authorized, per-transaction idle/start or original/target config word.
   const nvmReadOnly=addr===0x4e&&(word&0xff80)===0x4c00&&(word&1)===0;
   const grantOnly=addr===0x22&&[0xF75A,0x0CC7,0xD21E,0x62A2].includes(word);
   const benchWord=bridgeV2Expected?.a===addr&&bridgeV2Expected.w===word&&([4,26,28,30].includes(addr)||addr===0x22&&[0x7bba,0x8b93].includes(word));
   const supplyEventAck=addr===0x36&&word===0x0080&&bridgeV2Expected?.a===addr&&bridgeV2Expected.w===word;
   if(!(nvmReadOnly||grantOnly||benchWord||supplyEventAck))throw Error('V2: nicht freigegebener Schreibzugriff.');
   if(benchWord&&addr!==0x22&&!((await readReg(0x36))&1))throw Error('V2: Konfigurationsschreiben nur im bestätigten Idle.');
   const cmd=st.iface==='plc'?P.plcHostCommand(P.plcWrite(addr,word,st.plcAddress),st.plcHostFormat):st.iface==='i2c'?i2cWriteCommand(addr,word):P.spiWrite(addr,word);
   await exchange(cmd,4000);return;
  }
  const calibrationPressureWrite=st.ramWriteScope==='calibration'&&st.adapterKind==='ssp3'&&st.iface==='plc'&&addr===0x04;
   if(calibrationPressureWrite){
    const previous=await readReg(0x04);
    const profile=confirmedOperatingProfile();
    let target=(previous&3)===0?(previous&~3)|2:previous;
    if(profile?.temperatureRamChange&&[0,4].includes(previous&12)&&[0,4].includes(profile.temperatureTarget))target=(target&~12)|profile.temperatureTarget;
    if(![0,2].includes(previous&3)||word!==target||word===previous)throw Error('CFG_EN: nur bestätigte Druck-/Temperaturaktivierung während SSP3-Kalibrierung erlaubt');
   }
   const devTempWrite=ptcDev&&!demoEnabled&&st.ramWriteScope==='dev-temperature'&&st.devTemperatureWrite?.[addr]===word&&([0x04,0x1A,0x1E].includes(addr)||(st.temperatureRestoring===true&&CAL_REGS.includes(addr)));
   const w=st.calibrationRamWorkspace;
   const calibrationAodoWrite=st.ramWriteScope==='calibration'&&calibrationWorkspaceCurrent(w)&&
    (addr===0xA0||addr===0xA2)&&w.expected?.addr===addr&&w.expected?.value===word;
   const permitted=devTempWrite||calibrationPressureWrite||calibrationAodoWrite||(st.ramWriteScope==='afe-filter'&&filterRegisters.includes(addr))||
   (st.ramWriteScope==='alarm'&&[0x04,0x08,0x9C,0x9E,0xA8,0xAA].includes(addr))||
   (st.ramWriteScope==='dsp-verification'&&addr===0x36&&(word===0x0408||(ptcDev&&devPtcFit()&&word===0x0418)))||
   CAL_REGS.includes(addr)||addr===0x4A||addr===0x4E||addr===0x22;
  if(!permitted)throw Error(`Schreibzugriff 0x${h(addr)} ist gesperrt`);
  if(addr===0x22&&!([0xF75A,0x0CC7,0xD21E,0x62A2].includes(word)))throw Error('Nicht freigegebener RAM-Befehl');
  if(addr===0x4E){let ok=[0x98BD,0x25BF,0x36D8,0x0000,0x8800].includes(word)|| ((word&0xFF00)===0x4C00&&(word&1)===0) || ((word&0xFF00)===0xA300&&(word&1)===0&&(word&255)>=0x20&&(word&255)<=0x7E);
   if(!ok)throw Error('CM_CMD nicht zugelassen');
   if((word&0xFF00)===0xA300&&!st.nvmWorking)throw Error('NVM-Programmierung nicht freigegeben');
  }
  if(addr===0x4A&&!st.nvmWorking)throw Error('CM_WDATA nur während des NVM-Programmierens');
  const cmd=st.iface==='plc'?P.plcHostCommand(P.plcWrite(addr,word,st.plcAddress),st.plcHostFormat):st.iface==='i2c'?i2cWriteCommand(addr,word):P.spiWrite(addr,word);
  await exchange(cmd,4000);
 }
 // One-time RAM test before ANY permanent alarm programming. Only original SSP3.
 async function applyAlarmRam(plan){
  if(!plan||!plan.alarmOnly||plan!==st.alarmOnlyPlan||!hasCurrentNvmBackup()||
     st.uid?.hex!==plan.uid||st.sessionIndex!==plan.session)
   throw Error('Alarm: Chip/EEPROM-Änderungsplan nicht mehr gültig.');
  if(!(st.adapterKind==='ssp3'||(st.adapterKind==='bridge'&&st.bridgeGenericRam))||!nvmTransportSupported()||st.mode!=='usb')
   throw Error('Alarm-RAM-Test benötigt SSP3 oder eine DIY-Bridge mit BRIDGE_GENERIC_RAM_V1 über 1-Wire.');
  if(st.calTask||st.writing||st.nvmWorking||st.reinitRunning||st.powerCycleRunning)
   throw Error('Alarm-RAM-Test: Ein anderer Chipvorgang läuft.');
  if((CAL.temperatureSourceFromAfe2(plan.after[29])==='external'||(ptcDev&&selectedTemperatureSource()==='external'&&devTemperatureReady('external')))&&((plan.after[20]>>7)&3)===0&&(plan.after[18]&0x0fff))throw Error('EOC ist im RAM als Temperatur-Eingang belegt. Keine STATUS-Ausgabe auf diesem Pin zulässig.');
  ELMOS_ALARM_CONFIG.validateDiff(st.nvmBackup,plan.after,CAL.crc16);
  const recomputed=ELMOS_ALARM_CONFIG.prepare(st.nvmBackup,plan.settings,CAL.crc16);
  if(recomputed.after.some((w,i)=>w!==plan.after[i]))
   throw Error('Alarm-RAM-Test: Berechnung weicht vom bestätigten Plan ab.');
  CAL.protectStartupCommunication(st.nvmBackup,plan.after,{allowAlarmMask:true,interfaceMode:st.iface});
  const assignments=[[0x9C,55],[0x9E,56],[0xA8,61],[0xAA,62],[0x08,18],[0x04,16]];
  let writeAttempted=false,oldRam=[],resume=st.live&&!st.manualLivePause;
  st.calTask=true;st.writing=true;st.ramWriteScope='alarm';stopLive();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   await ramGrant();
   // Never assume that the RAM still matches the EEPROM used for the preview.
   for(const [addr,index] of assignments)oldRam.push({addr,index,value:await readReg(addr)});
   for(const {index,value} of oldRam)if(value!==plan.before[index])
    throw Error('Alarm-RAM 0x'+h(index*2)+' unterscheidet sich vom EEPROM. Sensor neu starten und erneut lesen.');
   for(const [addr,index] of assignments){
    if(plan.before[index]===plan.after[index])continue;
    writeAttempted=true;
    await maintWrite(addr,plan.after[index]);
    if(await readReg(addr)!==plan.after[index])
     throw Error('Alarm-RAM-Rücklesen fehlgeschlagen an 0x'+h(addr)+'.');
   }
   if(st.sessionIndex!==plan.session||st.uid?.hex!==plan.uid)
    throw Error('Sensor während Alarm-RAM-Test gewechselt.');
   const plc=await readReg(0x08);
   if((plc&0xF000)!==(plan.before[18]&0xF000))
    throw Error('CFG_PADS0: One-Wire-Startfenster nach RAM-Test verändert.');
   return true;
  }catch(e){
   if(writeAttempted&&oldRam.length){
    let failed=false;
    for(const saved of oldRam.slice().reverse()){
     try{
      if((await readReg(saved.addr))!==saved.value){
       await maintWrite(saved.addr,saved.value);
       if((await readReg(saved.addr))!==saved.value)failed=true;
      }
     }catch(_){failed=true}
    }
    if(failed)throw Error(e.message+' Alarm-RAM konnte nicht vollständig zurückgesetzt werden! Sensor-VDD neu starten und EEPROM erneut lesen.');
   }
   throw e;
  }finally{
   try{await ramLock()}finally{
    st.ramWriteScope=null;st.calTask=false;st.writing=false;renderStatus();
    if(resume&&!st.manualLivePause&&st.chip&&!st.closing)startLive();
   }
  }
 }
 async function ramGrant(){
  if(st.iface!=='plc'&&!(st.iface==='i2c'&&st.bridgeI2c&&st.adapterKind==='bridge')&&(Number(st.boot?.[6]||0)&0x8000))throw Error('I²C/SPI benötigt CRC-geschützte Frames – Wartung gesperrt');
  if(st.adapterKind==='bridge'&&st.iface==='plc'){await exchange('PLC ACCESS',3500)}else if(st.iface==='plc'){await exchange('PLC P',3500);await exchange('PLC T',3500)}
  else for(const w of [0xF75A,0x0CC7,0xD21E])await maintWrite(0x22,w);
 }
 async function ramLock(){
  if(st.iface==='plc')return; // No documented PLC relock shortcut; power cycle restores authorization
  try{await maintWrite(0x22,0x62A2)}catch(e){logging('RAM-Sperre: '+e.message)}
 }
 async function nvmWaitIdle(max=12000,initialDelay=25,pollDelay=80,read=readReg){
  const start=Date.now();await sleep(initialDelay);let stable=0;
  while(Date.now()-start<max){
   const flags=await read(0x46);
   if((flags&7)===0){if(++stable>=2)return flags}else stable=0;
   await sleep(pollDelay)
  }
  throw Error('NVM-Controller reagiert nicht / Timeout')
 }
 async function nvmReadWord(addr,read=readReg){
  const diagnostic=st.ramWriteScope==='display-profile',started=Date.now();
  if(diagnostic)logging('NVM-Anzeigeprofil: Wort '+(addr/2+1)+'/64 (0x'+h(addr)+') gestartet.');
  try{
   await maintWrite(0x4E,0x4C00|addr);await nvmWaitIdle(12000,12,15,read);
   const value=await read(0x48);
   debugRead('nvmReads',addr,value);
   if(diagnostic)logging('NVM-Anzeigeprofil: Wort '+(addr/2+1)+'/64 gelesen in '+(Date.now()-started)+' ms.');
   return value;
  }catch(error){if(diagnostic)logging('NVM-Anzeigeprofil: Wort '+(addr/2+1)+'/64 fehlgeschlagen nach '+(Date.now()-started)+' ms: '+error.message);throw error}
 }
 // Only read-only batches with explicit firmware capability and an exclusive
 // backup/programming scope. Firmware rejects NVM blocks while armed.
 function fastBleNvmAvailable(read=readReg){
  // USB block reads remain experimental: capability alone is not a hardware qualification.
  // v0.40 USB stalled at the second block; keep the proven USB single-word path.
  return read===readReg&&st.port?.transport==='ble'&&st.iface==='plc'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&!!st.uid?.hex&&st.readerAlive&&!st.closing&&!st.sensorLost&&debugTrace.bridgeInfo?.capabilities?.includes('NVM_READ_BLOCK_V1');
 }
 async function readProgramNvmImage(onWord,beforeRead=()=>{}){
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost&&st.ramWriteScope==='nvm'&&st.calTask&&st.writing&&st.nvmWorking;
  const words=[];
  if(!fastBleNvmAvailable()){
   for(let i=0;i<64;i++){beforeRead();if(!current())throw Error('Sensor oder Programmiersitzung geändert.');words.push(await nvmReadWord(i*2));if(!current())throw Error('Sensor oder Programmiersitzung geändert.');onWord?.(i,words[i]);}
   return words;
  }
  if(!current())throw Error('NVM-Lesung: Programmiersitzung nicht bestätigt.');
  // Explicitly close bridge write authorization before either full read.
  // Called before ARM or after the existing controller close/CRC command.
  const locked=await exchange('NVM DISARM');
  if(!/(?:^|[\r\n])# NVM DISARMED(?:[\r\n]|$)/i.test(locked)||!current())throw Error('NVM-Schreibsperre nicht bestätigt.');
  for(let start=0;start<64;start+=8){
   beforeRead();
   if(!current())throw Error('Sensor oder Programmiersitzung geändert.');
   const reply=await exchange('NVM READ BLOCK '+start+' 8',18000);
   if(!current())throw Error('Sensor oder Programmiersitzung geändert.');
   const m=reply.match(/^# NVM READ BLOCK START=(\d+) COUNT=(\d+) UID=([0-9A-F]{12}) WORDS=([0-9A-F]{4}(?:,[0-9A-F]{4})*)\r?$/m);
   if(!m||Number(m[1])!==start||Number(m[2])!==8||m[3]!==uid)throw Error('NVM-Blockantwort oder UID ungültig.');
   const block=m[4].split(',').map(v=>parseInt(v,16));
   if(block.length!==8)throw Error('NVM-Block unvollständig.');
   for(let j=0;j<8;j++){const i=start+j;words.push(block[j]);debugRead('nvmReads',i*2,block[j]);onWord?.(i,block[j]);}
  }
  if(!current())throw Error('Sensor oder Programmiersitzung geändert.');
  return words;
 }
 async function nvmScan(options={}){
  return withProgress('NVM wird gelesen',progress=>nvmScanOperation(options, progress),true);
 }
 async function nvmScanOperation(options, progress){
  let started=false,granted=false,identityChanged=false;
  const postBoot=options?.postBoot===true,expertRead=options?.expertRead===true,preview=options?.preview===true;
  const backupStarted=Date.now();perf.add('nvmReads');
  try{
   if(!postBoot&&!expertRead&&!verificationComplete())throw Error('Zuerst DSP-Kalibrierung im RAM erfolgreich prüfen (oder im Expertenmodus nur auslesen)');
   if(!st.port||!st.chip)throw Error('Ein echter Chip muss verbunden sein');
   if(st.writing||st.calTask||st.nvmWorking)throw Error('Ein anderer Vorgang läuft');
   st.calTask=true;st.writing=true;st.ramWriteScope='backup';started=true;stopLive();
   ca('backupMsg',preview?'NVM wird für die Änderungsvorschau gelesen und mit CRC geprüft …':'Original-NVM wird gelesen und geprüft …','warn');
   ca('nvmMsg','NVM wird vollständig gelesen …','warn');
   const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
   const read=options?.labRead||readReg;
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(!uid)throw Error('Chip-UID fehlt. Sensor neu initialisieren.');
   const actualUid=await readCalibrationUid(read);
   if(actualUid!==uid){identityChanged=true;throw Error('Sensorwechsel erkannt: bisher '+uid+', aktuell '+actualUid+'. Sensor neu initialisieren.');}
   const before=await bootSnapshot(read);
   // v0.41.6: PLC ACCESS may require a configured AFE even while raw PLC
   // communication and permanent register access are valid. For a backup
   // only, preserve the already established physical connection and baud.
   const reuseReadAccess=st.adapterKind==='bridge'&&st.iface==='plc'&&
    st.bridgeBoard==='ESP32-C3 SuperMini'&&port.transport!=='ble'&&
    (/\bv0\.41\.[69]\b(?!\.)/.test(debugTrace.versionReply?.raw||'')||options?.aodoSdaReadOnly===true&&st.bridgeGenericRam&&aodoSdaTrialRecord()?.uid===uid)&&
    st.readerAlive&&st.programmerConfirmed&&!st.closing&&!st.sensorLost&&
    st.plcAddressVerified&&!!(before[6]&4)&&!!(before[10]&0x100)&&
    P.plcAddressFromConfig(before[6],before[10])===st.plcAddress;
   if(reuseReadAccess){
    const locked=await exchange('NVM DISARM');
    if(!/^# NVM DISARMED\r?$/m.test(locked)||/^\s*!/m.test(locked))throw Error('NVM-Lesevorbereitung: Schreibsperre nicht bestätigt.');
    if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||await readCalibrationUid(read)!==uid){identityChanged=true;throw Error('NVM-Lesevorbereitung: Chip-UID geändert.');}
    logging('NVM-Lesen: bestehende PLC-Verbindung und dauerhafter Registerzugriff bestätigt; kein PLC ACCESS, keine AFE-Änderung.');
   }else{
    try{await ramGrant();granted=true;}catch(error){throw Error('NVM-Lesevorbereitung / PLC-Zugriff: '+error.message);}
   }
   const words=[];
   // Block-read only with explicit capability and the fresh-start backup scope.
   // Older firmware and lab reads retain the existing word-by-word path.
   const usbBlock=read===readReg&&port.transport!=='ble'&&new URLSearchParams(location.search).get('perfUsbNvm')==='1'&&st.adapterKind==='bridge'&&st.iface==='plc'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&st.readerAlive&&st.programmerConfirmed&&st.plcAddressVerified&&!st.closing&&!st.sensorLost&&debugTrace.bridgeInfo?.capabilities?.includes('NVM_READ_BLOCK_USB_V1');
   if(usbBlock&&!reuseReadAccess){const locked=await exchange('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(locked)||/^\s*!/m.test(locked))throw Error('USB-NVM-Block: Schreibsperre nicht bestätigt.');}
   const fastBle=!options?.labRead&&(fastBleNvmAvailable(read)||usbBlock)&&!!uid;
   const assertBleScan=()=>{if(st.port!==port||st.sessionIndex!==session||!st.readerAlive||st.closing||st.sensorLost||st.uid?.hex!==uid)throw Error('Programmer-Sitzung oder Sensor während NVM-Lesung geändert. NVM erneut vollständig lesen.');};
   const readBlock=async(start,count)=>{
    assertBleScan();
    if(st.ramWriteScope!=='backup'||!st.calTask||!st.writing||st.nvmWorking||!Number.isInteger(start)||!Number.isInteger(count)||start<0||count<1||count>8||start+count>64)throw Error('NVM-Blocklesung nicht freigegeben');
    let reply;try{reply=await exchange('NVM READ BLOCK '+start+' '+count,18000);}catch(error){throw Error('NVM-Block '+start+'–'+(start+count-1)+': '+String(error.message||error));}
    assertBleScan();perf.add('nvmBlocks');
    const m=reply.match(/^# NVM READ BLOCK START=(\d+) COUNT=(\d+) UID=([0-9A-F]{12}) WORDS=([0-9A-F]{4}(?:,[0-9A-F]{4})*)\r?$/m);
    if(!m||Number(m[1])!==start||Number(m[2])!==count)throw Error('Ungültige NVM-Blockantwort ab Wort '+start+': '+reply.slice(0,180));
    if(m[3]!==uid){identityChanged=true;throw Error('Chip-UID während NVM-Blocklesung geändert');}
    const block=m[4].split(',').map(v=>parseInt(v,16));if(block.length!==count)throw Error('NVM-Block unvollständig');
    block.forEach((v,i)=>debugRead('nvmReads',2*(start+i),v));return block;
   };
   const reportRead=i=>{options?.labProgress?.(i,64);progress.update('NVM wird gelesen',i,64);$('nvmProgress').textContent='NVM lesen: '+i+'/64';$('backupProgress').textContent='NVM: '+i+' / 64 Wörter';};
   if(fastBle){
    logging('NVM: '+(usbBlock?'USB-Labor':'BLE')+'-Blocklesung mit 8 Wörtern pro Anfrage.');
    for(let i=0;i<64;i+=8){words.push(...await readBlock(i,8));reportRead(i+8);}
   }else for(let i=0;i<64;i++){assertBleScan();
    try{words.push(await nvmReadWord(i*2,read));}
    catch(error){throw Error('NVM-Wort '+(i+1)+'/64 (Adresse 0x'+h(i*2)+'): '+String(error.message||error));}
    reportRead(i+1);
   }
   options?.onPhase?.('NVM-Prüfsummen kontrollieren');progress.update('NVM-Prüfsummen kontrollieren');
   const crc=CAL.crc16(words);
   if(crc!==words[63])throw Error(`CRC16 im bestehenden NVM ungültig: berechnet 0x${h(crc,2)}, gelesen 0x${h(words[63],2)}. Programmierung nicht zulässig.`);
   const factoryCRC=CAL.crc8(words),factoryHigh=(words[15]>>>8);
   if(factoryCRC!==factoryHigh)throw Error(`Werks-CRC8 stimmt nicht: 0x${h(factoryCRC)} statt 0x${h(factoryHigh)}. Programmierung gesperrt.`);
   const checkIndices=[0,1,15,16,17,18,19,20,22,CAL.SVDD_INDEX,28,63];let checked=0;
   options?.onPhase?.('NVM-Kontrolllesungen',0,checkIndices.length);
   // Preserve the exact independent check sequence, but combine consecutive
   // addresses into existing UID-checked BLE blocks (max. eight words).
   const confirmWord=(index,value)=>{
    if(value!==words[index])throw Error('NVM bei Wiederholungslesung unstabil (Wort '+index+')');
    checked++;progress.update('NVM-Kontrolllesungen',checked,checkIndices.length);options?.onPhase?.('NVM-Kontrolllesungen',checked,checkIndices.length);
   };
   for(let i=0;i<checkIndices.length;){
    const index=checkIndices[i];
    if(!fastBle){
     let value;try{value=await nvmReadWord(index*2,read);}catch(error){throw Error('NVM-Kontrolllesung Wort '+(index+1)+'/64 (Adresse 0x'+h(index*2)+'): '+String(error.message||error));}
     confirmWord(index,value);i++;continue;
    }
    let count=1;
    while(count<8&&i+count<checkIndices.length&&checkIndices[i+count]===index+count)count++;
    const block=await readBlock(index,count);
    for(let j=0;j<count;j++)confirmWord(checkIndices[i+j],block[j]);
    i+=count;
   }
   options?.onPhase?.('Chip-ID und Bootregister bestätigen');progress.update('Chip-ID und Bootregister bestätigen');
   const after=await bootSnapshot(read);if(!sameBoot(before,after))throw Error('Bootregister haben sich beim NVM-Lesen verändert');
   if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||st.closing||st.sensorLost)
    throw Error('Sensor oder USB-Sitzung während NVM-Lesung geändert');
   const finalUid=await readCalibrationUid(read),serial=h(words[1],2)+h(words[0],2);
   if(finalUid!==uid||serial!==uid.slice(4)){identityChanged=true;throw Error('Chip-UID stimmt nicht mit EEPROM überein: Sitzung '+uid+', RAM '+finalUid+', EEPROM '+serial+'. Sensor neu initialisieren.');}
   if(!debugTrace.originalNvm)debugTrace.originalNvm={words:words.slice(),at:new Date().toISOString(),uid,crc8Verified:true,crc16Verified:true};
   if(nvmSessionBetaSupported()){
    const original=window.ELMOS_NVM_SESSION.verifyOriginal(CAL,uid,words),prior=st.nvmSessionOriginal;
    const sameSession=!st.nvmDone&&prior?.uid===uid&&prior.port===port&&prior.session===session;
    if(sameSession&&!window.ELMOS_NVM_SESSION.same(prior.original.words,words)){
     debugAppend('events',{kind:'nvmBaselineConflict',uid,original:prior.original.words,observed:words});
     throw Error('Original-NVM hat sich in dieser Sitzung bestätigt verändert. Original bleibt erhalten; Diagnose exportieren und Ursache klären.');
    }
    Object.freeze(words);st.nvmSessionOriginal={port,session,uid,words,original:sameSession?prior.original:original};
   }
   st.nvmBackup=words;st.nvmBackupVerified=true;st.nvmBackupProof={port,session,uid,words,readAt:new Date().toISOString()};st.calImage=null;
   st.liveUserIdProof={port,session,uid,value:words[30]};renderLiveUserId();
   if((postBoot||expertRead)&&!options?.skipDisplayProfile&&await restoreCalibrationDisplayProfile(words))
    logging('Anzeigebereich aus UID-/NVM-gebundener Referenz wiederhergestellt.');
   expert.refreshOutputReadOnly();expert.refreshEEPROMViewer();
   const shouldArchive=expertRead||(!preview&&$('nvmAutoBackup').checked);
   if(shouldArchive)expert.afterNvmScan();
   ca('backupMsg','NVM vollständig gelesen: 64 Wörter, CRC8 und CRC16 geprüft.'+
    (preview?' Noch kein dauerhaftes Backup angelegt; das geschieht bei der endgültigen Programmierung nur auf Wunsch.':
     shouldArchive?' Chipbezogene Backup-Historie aktualisiert.':' Kein dauerhaftes Backup angelegt.'),'success');
   $('backupProgress').textContent='64 / 64 Wörter – Prüfung erfolgreich in '+((Date.now()-backupStarted)/1000).toFixed(1)+' s.';
   ca('nvmMsg',`Aktuelles NVM gelesen und CRC8/CRC16 geprüft. Chipkennung SER1/SER0: ${h(words[1],2)}${h(words[0],2)}. ${preview?'Änderungsplan wird berechnet.':'NVM-Lesung erfolgreich.'}`,'success');
  }catch(e){
   logging('NVM-Backup: '+e.message);
   options?.onError?.(String(e.message||e));
   standardDisplayRange=null;st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;expert.refreshEEPROMViewer();
   if(started)sessionValidationFailure('NVM-Backup / Prüfung',e,'','NVM-Lesen');
   ca('nvmMsg','NVM-Backup fehlgeschlagen: '+e.message,'error');
   ca('backupMsg','NVM-Backup fehlgeschlagen: '+e.message,'error');
  }
  finally{if(started){if(granted&&!identityChanged)await ramLock();st.ramWriteScope=null;st.calTask=false;st.writing=false}if(identityChanged){const detail=$('backupMsg').textContent;markSensorUnavailable(detail);show('eepromStatus',detail,'error');}renderStatus();if(started&&!identityChanged&&!postBoot&&!st.manualLivePause&&st.chip&&!st.nvmWorking)startLive()}
  perf.set('nvmMs',Date.now()-backupStarted);perfRender();return !!st.nvmBackupVerified
 }
 // A new fit owns its calculated RAM words, not the user's output settings.
 function neutralAodoRamPlan(cfgEn){
  const mode=(cfgEn>>>9)&7;
  return mode>=1&&mode<=3&&(cfgEn&0x40)?[[0xA2,0x0C00],[0xA0,0]]:[];
 }
 function calibrationWorkspaceCurrent(w){
  return !!w&&w===st.calibrationRamWorkspace&&st.chip&&!st.closing&&!st.sensorLost&&
   w.port===st.port&&w.session===st.sessionIndex&&w.uid===st.uid?.hex;
 }
 async function beginCalibrationRamWorkspace(cfgEn){
  let w=st.calibrationRamWorkspace;
  if(calibrationWorkspaceCurrent(w))return w;
  const uid=st.uid?.hex,port=st.port,session=st.sessionIndex;
  if(!uid||!hasCurrentNvmBackup()||await readCalibrationUid()!==uid)throw Error('Kalibrier-RAM: Original-NVM und Chip-UID nicht bestätigt.');
  const temporary=neutralAodoRamPlan(cfgEn),original={};
  const addresses=[...CAL_REGS,...temporary.map(([a])=>a)];
  const values=await readRegisterList(addresses);
  addresses.forEach((addr,i)=>{original[addr]=values[i]});
  if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||st.closing||await readCalibrationUid()!==uid)throw Error('Sensor während RAM-Sicherung gewechselt.');
  w={uid,port,session,original,temporary,touched:new Set(),expected:null,outputApplied:false};
  st.calibrationRamWorkspace=w;
  await window.ELMOS_ARCHIVE?.event('calibration_ram_baseline',{uid,original,temporary,originalNvm:st.nvmBackup.slice()});
  return w;
 }
 async function writeCalibrationWorkspaceWord(w,addr,value){
  if(!calibrationWorkspaceCurrent(w)||!Object.hasOwn(w.original,addr))throw Error('Kalibrier-RAM: gesicherte Sensorsession fehlt.');
  w.touched.add(addr);w.expected={addr,value};
  try{
   await maintWrite(addr,value);
   const actual=await readReg(addr);
   if(actual!==value)throw Error('Kalibrier-RAM Rücklesefehler 0x'+h(addr)+': 0x'+h(actual,2)+' statt 0x'+h(value,2));
  }finally{w.expected=null;}
 }
 async function restoreCalibrationRamWorkspace(w){
  if(!calibrationWorkspaceCurrent(w)||await readCalibrationUid()!==w.uid)throw Error('RAM-Wiederherstellung: Sensor-UID nicht bestätigt. Sensor neu starten.');
  const addresses=[...w.touched].sort((a,b)=>Number(a===0xA0||a===0xA2)-Number(b===0xA0||b===0xA2));
  for(const addr of addresses)await writeCalibrationWorkspaceWord(w,addr,w.original[addr]);
  if(await readCalibrationUid()!==w.uid)throw Error('RAM-Wiederherstellung: Sensor gewechselt.');
  st.calibrationRamWorkspace=null;
  logging('Kalibrier-RAM: vorherige DSP-/AODO-Werte rückgelesen und wiederhergestellt. NVM unverändert.');
 }
 async function discardCalibrationRamWorkspace(){
  const w=st.calibrationRamWorkspace;
  if(!calibrationWorkspaceCurrent(w)||st.nvmDone){st.calibrationRamWorkspace=null;return;}
  const resume=st.live&&!st.manualLivePause;
  stopLive();st.calTask=true;st.writing=true;st.ramWriteScope='calibration';
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   await ramGrant();await restoreCalibrationRamWorkspace(w);
  }finally{
   await ramLock();st.ramWriteScope=null;st.calTask=false;st.writing=false;
   renderStatus();if(resume&&st.chip&&!st.closing)startLive();
  }
 }
 async function applyCalRam(){
  return withProgress('Koeffizienten werden ins RAM geschrieben',()=>applyCalRamOperation(),true);
 }
 async function applyCalRamOperation(){
  let workspace=null;
  try{
   if(!coefficientSettingsCurrent())throw Error('Zuerst Koeffizienten für den aktuellen DSP-Endwert berechnen');
   if(!st.port||!st.chip)throw Error('USB-Verbindung zum Chip fehlt');
   if(st.writing||st.calTask||st.nvmWorking)throw Error('Ein anderer Vorgang läuft');
   sensorDisplayRange=null;standardDisplayRange=null;displayReferenceDiagnostic=null;
   st.calTask=true;st.writing=true;st.ramWriteScope='calibration';stopLive();
   ca('calRamStageMsg','Berechnete DSP-Koeffizienten werden ins RAM übertragen und rückgelesen …','warn');
   if(st.port?.transport==='ble'&&st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const activeTemp=await checkCalibrationTemperatureSource();
   if(!demoEnabled){
    const proof=assertPreflightForFit(),current=await readCalibrationProfile();
    if(!CAL.sameMeasurementProfile(proof.ram,current,3|(proof.plan.temperatureRamChange?12:0)))throw Error('Messprofil vor DSP-Übernahme verändert. Messpunkte bleiben gesichert.');
   }
   if(st.calpoints.some(p=>p.temperatureSource!==activeTemp.temperatureSource))throw Error('Temperaturquelle hat sich seit der Messpunktaufnahme geändert. RAM-Schreiben gesperrt.');
   const before=await bootSnapshot();await ramGrant();
   if(!demoEnabled){
    workspace=await beginCalibrationRamWorkspace(before[4]);
    for(const [addr,value] of workspace.temporary)await writeCalibrationWorkspaceWord(workspace,addr,value);
    workspace.outputApplied=workspace.temporary.length>0;
    if(workspace.outputApplied)logging('DSP-Prüfung: temporäres AODO_F=0.75, AODO_O=0 im RAM; Ausgangssollwerte und NVM bleiben unverändert.');
   }
   const r=st.calfit.registers;
   const changes=[[0x70,r.so],[0x72,r.sf],...r.coeffs.map((v,i)=>[0x74+2*i,v])];
   if(r.tcoeffs)changes.push([0x6C,r.to],[0x6E,r.tf],...r.tcoeffs.map((v,i)=>[0x94+2*i,v]));
   // Only omit writes to freshly CRC-confirmed equal coefficients on BLE.
   // All actual changes still use the original per-word verification and rollback.
   const fastDsp=!!workspace&&fastBleRamAvailable();
   const previousDsp=fastDsp?await readRegisterList(changes.map(([addr])=>addr)):null;
   let skippedDsp=0;
   for(const [i,[addr,value]] of changes.entries()){
    if(fastDsp&&previousDsp[i]===value){skippedDsp++;continue;}
    if(workspace)await writeCalibrationWorkspaceWord(workspace,addr,value);
    else{await maintWrite(addr,value);const actual=await readReg(addr);if(actual!==value)throw Error(`DSP-RAM Rücklesefehler 0x${h(addr)}: 0x${h(actual,2)} statt 0x${h(value,2)}`)}
   }
   if(fastDsp){
    if(!calibrationWorkspaceCurrent(workspace)||await readCalibrationUid()!==workspace.uid)throw Error('DSP-RAM: Sensor geändert.');
    const verified=await readRegisterList(changes.map(([addr])=>addr));
    if(!calibrationWorkspaceCurrent(workspace)||verified.some((v,i)=>v!==changes[i][1]))throw Error('DSP-RAM: vollständige Koeffizienten-Rücklesung fehlgeschlagen.');
    logging('BLE DSP-RAM: '+(changes.length-skippedDsp)+' Wörter geschrieben, '+skippedDsp+' bereits korrekt; alle '+changes.length+' rückgelesen.');
   }
   const opProfile=demoEnabled?null:confirmedOperatingProfile();
    if(!demoEnabled&&st.adapterKind==='ssp3'&&st.iface==='plc'&&((before[4]&3)!==2||(opProfile?.temperatureRamChange&&(before[4]&12)!==opProfile.temperatureTarget))){
     if(![0,2].includes(before[4]&3))throw Error('CFG_EN.s_cor_en reserviert. Sensorprofil prüfen.');
     if(opProfile?.temperatureRamChange&&(![0,4].includes(before[4]&12)||![0,4].includes(opProfile.temperatureTarget)))throw Error('CFG_EN.t_cor_en nicht freigegeben');
     let expected=(before[4]&~3)|2;
     if(opProfile?.temperatureRamChange)expected=(expected&~12)|opProfile.temperatureTarget;
     await maintWrite(0x04,expected);
     const activated={...before,4:expected};
     if(!sameBoot(activated,await bootSnapshot()))throw Error('CFG_EN oder Bootregister nach DSP-Aktivierung nicht bestätigt');
     if(sameBoot(st.boot,before))st.boot=activated;
     before[4]=expected;
     changes.push([0x04,expected]);
    }
    if(!sameBoot(before,await bootSnapshot()))throw Error('Bootregister nach Kalibrier-RAM-Schreiben verändert');
   verificationAttempts.delete(st.calfit);
   st.calStaged=true;st.calVerified=false;st.calValidation=[];st.calImage=null;st.dsp=null;renderDSPLive();
   await window.ELMOS_ARCHIVE?.event('calibration_ram_written',{registerChanges:changes,verified:true,supply:archiveVoltages()});
   // Only assess fresh conversions, not flags caused by intermediate writes.
   // Independent DSP verification remains mandatory.
   let saturationWarning='';
   try{
    if(!demoEnabled){
     st.ramWriteScope='dsp-verification';
     try{await maintWrite(0x36,devPtcFit()?0x0418:0x0408)}finally{st.ramWriteScope='calibration'}
     await triggerSingleMeasurement({capture:true});
     let fresh=false;
     for(let attempt=0;attempt<15;attempt++){if((await readReg(0x36))&0x0008){fresh=true;break}await sleep(80);}
     if(!fresh)throw Error('Keine frische DSP-Konversion nach RAM-Übernahme bestätigt.');
    }
    const status=await readReg(0x32);
    if(!demoEnabled&&!(status&0x0008))throw Error('DSP-Status nicht als frisch bestätigt.');
    if(status&0x0400){
     const dsp=P.sign16(await readReg(0x30));
     saturationWarning='STATUS_SYNC.dsp_sat gesetzt (0x'+h(status,2)+'), DSP_S aktuell '+
      fmt(dsp)+' Digits. Mögliche DSP-Sättigung bei den aktuellen Bedingungen. Im nächsten Schritt einen neuen unabhängigen Prüfwert messen. Falls das Bit erneut gesetzt ist, zurück zur Berechnung und den DSP-Zielbereich reduzieren; Messpunkte bleiben erhalten. Keine NVM-Freigabe.';
     showDspRiskPopup({
      key:'ram-saturation:'+st.calfit?.outputLimit+':'+(st.uid?.hex||''),
      type:'Sättigungssignal im Sensor',
      title:'DSP meldet Sättigung',
      description:'STATUS_SYNC.dsp_sat ist gesetzt (0x'+h(status,2)+'). DSP_S beträgt aktuell '+
       fmt(dsp)+' Digits.',
      advice:'Der Status kann noch von einer vorherigen Konversion stammen. Bitte einen unabhängigen Prüfpunkt messen. Wird dsp_sat erneut gemeldet, den DSP-Endwert verkleinern, neu berechnen und die Koeffizienten erneut ins RAM übertragen. Bis zur bestandenen Prüfung bleibt NVM gesperrt.',
      suggestedLimit:saturationDspLimit(st.calfit?.outputLimit??30000)
     });
    }
   }catch(error){logging('Optionale STATUS_SYNC-Prüfung nach RAM-Schreiben: '+error.message)}
   ca('calRamStageMsg',(fastDsp?`${changes.length-skippedDsp} DSP-Wörter geschrieben, ${skippedDsp} bereits korrekt; alle ${changes.length} rückgelesen. `:`${changes.length} DSP-Wörter ins RAM geschrieben und einzeln erfolgreich rückgelesen. `)+
    (saturationWarning||'Jetzt im nächsten Schritt DSP_S unabhängig prüfen.'),saturationWarning?'warn':'success');
   ca('calRamMsg',saturationWarning||
    'DSP-Koeffizienten ins RAM übertragen. Bitte Prüfdruck einstellen und DSP_S kontrollieren.',saturationWarning?'warn':'warn');
  }catch(e){
   st.calStaged=false;st.calVerified=false;st.calImage=null;
   let recoveryNote='';
   if(workspace&&calibrationWorkspaceCurrent(workspace)){
    try{await restoreCalibrationRamWorkspace(workspace);recoveryNote=' Vorherige DSP-/AODO-RAM-Werte wiederhergestellt.';}
    catch(restoreError){recoveryNote=' RAM-Wiederherstellung nicht bestätigt: '+restoreError.message+'. Sensor vollständig neu starten; NVM nicht verändert.';}
   }
   logging('DSP-RAM-Übernahme: '+e.message+recoveryNote);
   ca('calRamStageMsg','RAM-Übernahme fehlgeschlagen: '+e.message+recoveryNote,'error');
  }
  finally{if(st.calTask){await ramLock();st.ramWriteScope=null;st.calTask=false;st.writing=false}renderStatus();if(!st.manualLivePause&&st.chip&&!st.nvmWorking)startLive()}
 }
 async function verifyCalRam(slot=0){
  return withProgress('DSP-Prüfwert wird gelesen',()=>verifyCalRamOperation(slot));
 }
 async function verifyCalRamOperation(slot){
  let isChecking=false,visualAttempt=null,visualMap=null,hardwareBefore=null,checkUid=null,checkPort=null,checkSession=null;
  try{
   if(!st.calStaged||!coefficientSettingsCurrent()||!st.chip||st.calTask||st.writing)throw Error('Koeffizienten zuerst im RAM übernehmen / anderer Vorgang läuft');
   const required=verificationRequiredCount();
   if(!Number.isFinite(required))throw Error('Anzahl Prüfpunkte: Bitte eine ganze Zahl zwischen 1 und 10 eingeben');
   if(slot>=required)throw Error('Prüfpunkt ist nicht ausgewählt');
   const [pressure,temperature]=verificationRows()[slot].querySelectorAll('input');
   const p=pressure.valueAsNumber,temp=temperature.valueAsNumber,pmin=Number($('pmin').value),pmax=Number($('pmax').value),tol=Number($('calVerifyTolerance').value);
   if(!Number.isFinite(p)||!Number.isFinite(pmin)||!Number.isFinite(pmax)||pmax<=pmin||p<pmin||p>pmax)
    throw Error('Prüfdruck im Kalibrierbereich eingeben. Beide Endpunkte sind erlaubt.');
   if(!Number.isFinite(tol)||tol<=0)throw Error('Positive Toleranz eingeben');
   if(!Number.isFinite(temp)||temp< -40||temp>125)throw Error('Prüftemperatur zwischen −40 und 125 °C eingeben');
   if(!CAL.independentVerificationPoint(st.calValidation.filter(point=>point.slot!==slot),{pressure:p,temperature:temp},pmax-pmin))
    throw Error('Prüfpunkt zu nahe an einer bestätigten Referenz: mindestens 10 % Messspanne Druckabstand oder 10 °C Temperaturabstand erforderlich');
   st.calTask=true;isChecking=true;checkUid=st.uid?.hex;checkPort=st.port;checkSession=st.sessionIndex;
   const priorEvidence=dspEvidenceCurrent();
   st.calValidation=st.calValidation.filter(point=>point.slot!==slot);st.calVerified=false;
   dspRecoveryEvidence=priorEvidence?{...priorEvidence,records:structuredClone(st.calValidation)}:null;
   if(!demoEnabled)saveCalibrationCheckpoint({...window.ELMOS_GUIDED?.recoveryState?.(),stage:6});
   visualMap=verificationAttemptMap();
   visualAttempt={session:st.sessionIndex,uid:st.uid?.hex,pressure:p,temperature:temp,tolerance:tol,status:'measuring',error:null,actual:null,expected:null,reason:''};
   visualMap?.set(slot,visualAttempt);
   renderVerificationRows(required);
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(!demoEnabled){
    hardwareBefore=await readDspRecoveryHardware();
    if(st.calValidation.length&&(!dspRecoveryEvidence||!window.ELMOS_CALIBRATION_RECOVERY.sameValue(dspRecoveryEvidence.hardware,hardwareBefore))){
     st.calValidation=[];st.calVerified=false;dspRecoveryEvidence=null;visualMap?.clear();visualMap?.set(slot,visualAttempt);
     saveCalibrationCheckpoint({...window.ELMOS_GUIDED?.recoveryState?.(),stage:6});
    }
   }
   const outputLimit=st.calfit.outputLimit??32000;
   demoPort?.setReference(p,temp);
   if(!demoEnabled){
    const w=st.calibrationRamWorkspace;
    if(!calibrationWorkspaceCurrent(w))throw Error('Kalibrier-RAM-Sicherung fehlt. Koeffizienten erneut ins RAM übertragen.');
    for(const [addr,value] of w.temporary)if(await readReg(addr)!==value)throw Error('Temporäre AODO-Skalierung verändert. Koeffizienten erneut ins RAM übertragen.');
    // Keep the event from the previous conversion separately. Only the DSP
    // saturation and pressure update bits are acknowledged in this scope.
    const previousStatus=await readReg(0x36);
    if(previousStatus&0x0400)logging('DSP-Verifikation: früheres Sättigungsereignis quittiert.');
    st.ramWriteScope='dsp-verification';
    try{await maintWrite(0x36,devPtcFit()?0x0418:0x0408)}finally{st.ramWriteScope=null}
    await triggerSingleMeasurement({capture:true});
    let fresh=false;
    for(let attempt=0;attempt<15;attempt++){
     const flags=await readReg(0x36);
     if(flags&0x0008){fresh=true;break}
     await sleep(80);
    }
    if(!fresh)throw Error('Keine neue DSP_S-Konversion für diesen Prüfpunkt bestätigt.');
   }
   const got=P.sign16(await readReg(0x30)),target=2*outputLimit*(p-pmin)/(pmax-pmin)-outputLimit;
   const stat=await readReg(0x32),delta=got-target,errorBar=delta/(2*outputLimit)*(pmax-pmin);
   if(!demoEnabled&&!(stat&0x0008))throw Error('DSP_S und Update-Status gehören nicht zu einer bestätigten neuen Konversion.');
   Object.assign(visualAttempt,{error:errorBar,actual:got,expected:target});
   updateDSP(got,'usb');
   if(stat&0x0400){
    const candidate=saturationDspLimit(outputLimit);
    showDspRiskPopup({
     key:'verification-saturation:'+outputLimit+':'+(st.uid?.hex||''),
     type:'DSP-Prüfung fehlgeschlagen',
     title:'DSP-Sättigung bestätigt – NVM gesperrt',
     description:'STATUS_SYNC=0x'+h(stat,2)+' (dsp_sat gesetzt). DSP_S='+fmt(got)+
      ' Digits, erwartet '+fmt(Math.round(target))+' Digits bei '+p+' '+pressureUnit()+'.',
     advice:'Prüfe zuerst den tatsächlich anliegenden Druck und die Temperatur. '+(candidate===null?'DSP-Zielwert bereits am Minimum. AFE, Signal und Messbedingungen prüfen.':'DSP-Zielwert auf ±'+fmt(candidate)+' Digits reduzieren, Koeffizienten erneut berechnen, ins RAM schreiben und unabhängig prüfen.')+' Die ursprünglichen Messpunkte bleiben erhalten.',
     suggestedLimit:candidate
    });
    throw Error('DSP-Sättigung bei der unabhängigen Prüfung: STATUS_SYNC=0x'+h(stat,2)+
     ' (dsp_sat gesetzt), DSP_S='+fmt(got)+' Digits, Soll='+target.toFixed(0)+
     ' Digits bei '+p+' '+pressureUnit()+'. Der Chip meldet interne Sättigung, auch wenn der Anzeigewert plausibel aussieht. '+
     'Prüfe den tatsächlich anliegenden Druck und die Temperatur. Danach zurück zu Schritt 6 «Koeffizienten», '+
     (candidate===null?'DSP-Endwert bereits am Minimum. AFE, Signal und Messbedingungen prüfen. ':'DSP-Endwert auf ±'+fmt(candidate)+' Digits reduzieren, neu berechnen und die Koeffizienten erneut ins RAM übertragen. ')+
     'Messpunkte nicht löschen. NVM bleibt bis zu einer bestandenen neuen DSP-Prüfung gesperrt.');
   }
   await window.ELMOS_ARCHIVE?.event('verification_attempt',{slot,pressure:p,temperature:temp,dspS:got,dspTarget:target,statusSync:stat,pressureDeviation:errorBar,tolerance:tol,pass:Math.abs(errorBar)<=tol,supply:archiveVoltages()});
   if(Math.abs(errorBar)>tol){
    st.calValidation=[];st.calVerified=false;st.calImage=null;
    $('calVerifyList').textContent='Prüfung fehlgeschlagen. Bisherige Prüfpunkte verworfen; alle erneut prüfen.';
    throw Error(`DSP_S ${got}: Abweichung ${errorBar.toFixed(4)} ${pressureUnit()} über Toleranz ${tol} ${pressureUnit()}`)
   }
   // DSP_T is optional diagnostic data. A failing or uncalibrated
   // temperature read must not invalidate a successful DSP_S check.
   let measuredTemp=null,temperatureErrorC=null;
   if(devPtcFit()&&!demoEnabled){await checkCalibrationTemperatureSource();const fresh=await readFreshDevTemperature(0x2E,0x0010);if(fresh.status&0x0400)throw Error('DSP_T: Sättigung während Temperaturprüfung.');measuredTemp=fresh.value;}
   else{try{measuredTemp=P.sign16(await readReg(0x2E))}catch(e){logging('Optionale DSP_T-Diagnose nicht lesbar: '+e.message)}}
   if(devPtcFit()){
    const actualC=measuredTemp===-32768||measuredTemp===32767?null:CAL.dspTemperatureCelsius(measuredTemp);
    if(actualC!==null)temperatureErrorC=actualC-temp;
    const tempTol=Number($('devTemperatureTolerance')?.value??2);
    if(!Number.isFinite(tempTol)||tempTol<=0)throw Error('Positive Temperatur-Prüftoleranz eingeben.');
    await window.ELMOS_ARCHIVE?.event('dev_temperature_verification',{slot,referenceC:temp,dspT:measuredTemp,actualC,errorC:temperatureErrorC,toleranceC:tempTol,pass:temperatureErrorC!==null&&Math.abs(temperatureErrorC)<=tempTol});
    if(temperatureErrorC===null||Math.abs(temperatureErrorC)>tempTol){st.calValidation=[];throw Error('DEV DSP_T: '+(actualC===null?'kein gültiger Temperaturwert':actualC.toFixed(2)+' °C statt '+temp+' °C')+' · Temperaturtoleranz ±'+tempTol+' °C. Referenz, AFE und Temperaturkoeffizienten prüfen.');}
   }
   if(required!==verificationRequiredCount()||tol!==Number($('calVerifyTolerance').value)||(devPtcFit()&&(!Number.isFinite(temperatureErrorC)||Math.abs(temperatureErrorC)>Number($('devTemperatureTolerance')?.value??2))))
    throw Error('Prüfeinstellungen wurden während der Messung geändert');
   st.calValidation=st.calValidation.filter(point=>point.slot!==slot);
   st.calValidation.push({slot,pressure:p,actual:got,expected:target,errorBar,temperature:temp,measuredTemp,statusSync:stat,at:new Date().toISOString(),...(devPtcFit()?{temperatureErrorC}:{})});
   st.calValidation.sort((a,b)=>a.slot-b.slot);
   if(!demoEnabled){
    const hardware=await readDspRecoveryHardware(),R=window.ELMOS_CALIBRATION_RECOVERY;
    if(!R.sameValue(hardwareBefore,hardware)||st.uid?.hex!==checkUid||st.port!==checkPort||st.sessionIndex!==checkSession)throw Error('DSP-Prüfung: Messprofil während Prüfung geändert.');
    const evidence={version:1,uid:checkUid,words:st.nvmBackup.slice(),points:structuredClone(st.calpoints),fit:structuredClone(st.calfit.registers),hardware,settings:dspRecoverySettings(),records:structuredClone(st.calValidation)};
    if(!R.validateDspEvidence(evidence,evidence))throw Error('DSP-Prüfnachweis nicht vollständig oder ungültig.');
    dspRecoveryEvidence=evidence;
    saveCalibrationCheckpoint({...window.ELMOS_GUIDED?.recoveryState?.(),stage:CAL.verificationPointsSufficient(st.calValidation,required)?7:6});
   }
   visualAttempt.status='passed';
   // Single-point verification is a valid scope selected by the user, even
   // when TK0/TKE is calibrated. Do NOT require a second temperature.
   // Additional pressure/temperature points are independent optional checks.
   st.calVerified=CAL.verificationPointsSufficient(st.calValidation,required);
   st.calImage=null; // Nach jeder neuen Prüfung muss der NVM-Plan neu erstellt werden.
   $('calVerifyList').textContent=st.calValidation.map(v=>(v.slot+1)+'. '+v.pressure+' '+pressureUnit()+' · DSP_S '+v.actual+' · Abweichung '+v.errorBar.toFixed(5)+' '+pressureUnit()+(Number.isFinite(v.temperatureErrorC)?' · DSP_T '+CAL.dspTemperatureCelsius(v.measuredTemp).toFixed(2)+' °C · ΔT '+v.temperatureErrorC.toFixed(2)+' °C':'')).join('\n');
   const remaining=Math.max(0,required-st.calValidation.length);
   const scopeNote=st.calfit.orderT>0?
    ' Die Temperaturkompensation ist durch diese DSP-Nachprüfung nicht vollständig verifiziert.':' Der weitere Druckbereich wurde nicht vollständig verifiziert.';
   const info=st.calVerified?
    'Alle '+required+' gewählten Prüfpunkte bestanden. NVM-Schritt freigegeben.'+scopeNote:
    (remaining>0?'Noch '+remaining+' gewählte Prüfpunkte erforderlich.':'Prüfergebnisse kontrollieren.');
   ca('calRamMsg',`DSP_S ${got} · Soll ${target.toFixed(1)} Digits · Fehler ${errorBar.toFixed(5)} ${pressureUnit()} · ${st.calValidation.length}/${required} Prüfpunkte. ${info}`,st.calVerified?'success':'warn');
  }catch(e){if(visualAttempt){visualAttempt.status='failed';visualAttempt.reason=e.message;}st.calVerified=false;st.calImage=null;
   if(isChecking){st.calValidation=st.calValidation.filter(p=>p.slot!==slot);dspRecoveryEvidence=null;
    if(!demoEnabled&&st.chip&&st.port===checkPort&&st.sessionIndex===checkSession&&st.uid?.hex===checkUid&&activePreflight()){
     try{saveCalibrationCheckpoint({...window.ELMOS_GUIDED?.recoveryState?.(),stage:6});}catch(error){logging('DSP-Entwurf nicht aktualisiert: '+error.message);}
    }}
   try{await window.ELMOS_ARCHIVE?.event('error',{stage:'dsp_verification',slot,message:e.message})}catch(_){}ca('calRamMsg','DSP-Verifikation: '+e.message,'error')}
  finally{if(isChecking)st.calTask=false;renderFlowState()}
 }
 function validNvmUserIdInput(raw,format){
  if(raw==='')return true;
  return format==='hex'?/^(?:0x)?[0-9a-f]{1,4}$/i.test(raw):/^[0-9]{1,5}$/.test(raw)&&Number(raw)<=65535;
 }
 function rejectNvmUserIdInput(){
  const hex=$('nvmUserId').dataset.format==='hex',error=$('nvmUserIdError');
  error.textContent=hex?'Eingabe abgewiesen. Nur Hex-Ziffern von 0000 bis FFFF.':'Eingabe abgewiesen. Nur ganze Zahlen von 0 bis 65535.';
  error.hidden=false;
 }
 function guardNvmUserIdBeforeInput(event){
  const input=$('nvmUserId');
  if(input.disabled){if(event.cancelable)event.preventDefault();return;}
  if(!event.cancelable||!event.inputType?.startsWith('insert')||event.isComposing)return;
  const inserted=event.data??event.dataTransfer?.getData('text/plain');
  if(typeof inserted!=='string'||input.selectionStart===null||input.selectionEnd===null)return;
  const candidate=input.value.slice(0,input.selectionStart)+inserted+input.value.slice(input.selectionEnd);
  if(!validNvmUserIdInput(candidate,input.dataset.format)){
   event.preventDefault();
   rejectNvmUserIdInput();
  }
 }
 function acceptNvmUserIdInput(){
  const input=$('nvmUserId'),previous=input.dataset.accepted??'';
  if(input.disabled||!validNvmUserIdInput(input.value,input.dataset.format)){
   input.value=previous;
   refreshNvmUserIdPreview();
   rejectNvmUserIdInput();
   return false;
  }
  const changed=parseNvmUserId(input.value,input.dataset.format)!==parseNvmUserId(previous,input.dataset.format);
  input.dataset.accepted=input.value;
  if(changed)input.dataset.userEdited='1';
  refreshNvmUserIdPreview();
  return changed;
 }
 function parseNvmUserId(raw,format){
  const value=raw.trim();
  if(!value)return undefined;
  if(format==='hex'){
   if(!/^(?:0x)?[0-9a-f]{1,4}$/i.test(value))throw Error('USER-ID: 1 bis 4 Hex-Ziffern eingeben, z. B. 00AF');
   return Number.parseInt(value,16);
  }
  if(!/^[0-9]{1,5}$/.test(value)||Number(value)>65535)throw Error('Sensor-ID: Ganzzahl von 0 bis 65535 eingeben.');
  return Number(value);
 }
 function formatNvmUserId(value,format){
  return value===undefined?'':format==='hex'?value.toString(16).toUpperCase().padStart(4,'0'):String(value);
 }
 function requestedNvmUserId(){
  const input=$('nvmUserId');
  return parseNvmUserId(input.value,input.dataset.format);
 }
 function refreshNvmUserIdPreview(){
  const input=$('nvmUserId'),hex=input.dataset.format==='hex';
  let value,invalid=false;
  try{value=requestedNvmUserId()}catch(_){invalid=true}
  input.setAttribute('aria-invalid',String(invalid));
  $('nvmUserIdError').hidden=!invalid;
  $('nvmUserIdLabel').textContent=hex?'Sensor-ID – Hex':'Sensor-ID – Dezimal';
  $('nvmUserIdFormat').textContent=hex?'Zulässig: 0000–FFFF':'Zulässig: 0–65535';
  $('nvmUserIdPreviewLabel').textContent=hex?'Dezimalwert:':'Hex-Wert:';
  $('nvmUserIdPreview').textContent=invalid||value===undefined?'—':hex?formatNvmUserId(value,'decimal'):'0x'+formatNvmUserId(value,'hex');
  $('nvmUserIdSwitch').textContent=hex?'Auf Dezimal umschalten':'Auf Hex umschalten';
  $('nvmUserIdSwitch').disabled=input.disabled||invalid;
 }
 function setNvmUserIdFormat(format,value){
  const input=$('nvmUserId');
  input.dataset.format=format;
  input.inputMode=format==='hex'?'text':'numeric';
  input.placeholder=format==='hex'?'z. B. 00AF':'z. B. 175';
  input.value=formatNvmUserId(value,format);
  input.dataset.accepted=input.value;
  refreshNvmUserIdPreview();
 }
 function switchNvmUserIdFormat(){
  const input=$('nvmUserId');
  if(input.disabled)return;
  let value;
  try{value=requestedNvmUserId()}catch(_){return}
  setNvmUserIdFormat(input.dataset.format==='hex'?'decimal':'hex',value);
  // No input event: switching the representation does not change the NVM word.
 }
 // Browser-local serial numbering is deliberately separate from reusable product presets.
 function seriesIdState(){
  const raw=lsGet('elmos-series-id-v1');
  if(!raw)return {enabled:false,next:1,pending:null};
  const p=JSON.parse(raw);
  if(typeof p.enabled!=='boolean'||!Number.isInteger(p.next)||p.next<1||p.next>65536||
     (p.pending!==null&&(!p.pending||typeof p.pending.uid!=='string'||p.pending.id!==p.next||p.next>65535)))throw Error('Seriennummernspeicher ungültig.');
  return p;
 }
 function saveSeriesIdState(p){
  const raw=JSON.stringify(p);lsSet('elmos-series-id-v1',raw);
  if(lsGet('elmos-series-id-v1')!==raw)throw Error('Seriennummer konnte nicht gespeichert werden.');
 }
 function proposedSeriesId(p,word,uid){
  if(Number.isInteger(word)&&word>0&&word<=65535)return word;
  if(word!==0||!p.enabled||p.next>65535||(p.pending&&p.pending.uid!==uid))return undefined;
  return p.next;
 }
 function renderSeriesId(){
  const enabled=$('seriesIdEnabled'),next=$('seriesIdNext'),status=$('seriesIdStatus');if(!enabled||!next||!status)return;
  try{
   const p=seriesIdState(),busy=!!(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking);
   enabled.checked=p.enabled;enabled.disabled=busy;
   next.disabled=busy||!p.enabled;
   if(document.activeElement!==next)next.value=p.next<=65535?String(p.next):'';
   const msg=p.pending?'ID '+p.pending.id+' für '+p.pending.uid+' reserviert. Erst nach bestätigter Neustartprüfung weiter.':
    p.next>65535?'Nummernbereich ausgeschöpft. Neue Start-ID bewusst festlegen.':
    p.enabled?'Nächste freie Vorgabe: '+p.next+' · vorhandene Sensor-IDs bleiben erhalten.':'Automatische Nummerierung aus.';
   if(status.textContent!==msg)status.textContent=msg;
  }catch(e){enabled.disabled=true;next.disabled=true;status.textContent=e.message;}
 }
 function changeSeriesIdSettings(){
  const status=$('seriesIdStatus');
  try{
   const p=seriesIdState(),enabled=$('seriesIdEnabled').checked,raw=$('seriesIdNext').value;
   const next=raw===''&&p.next===65536?65536:Number(raw);
   if(!Number.isInteger(next)||next<1||next>65536||(next===65536&&p.next!==65536))throw Error('Start-ID: ganze Zahl von 1 bis 65535 eingeben.');
   // An explicit change of the next ID starts a new numbering sequence.
   saveSeriesIdState({enabled,next,pending:next===p.next?p.pending:null});
   renderFlowState();
  }catch(e){renderSeriesId();status.textContent=e.message;}
 }
 function reserveSeriesId(uid,id){
  const p=seriesIdState();
  if(!p.enabled||p.next>65535||id!==p.next)return false;
  if(p.pending&&p.pending.uid!==uid)throw Error('Serien-ID '+id+' ist noch für einen anderen Sensor reserviert. Neustartprüfung abschliessen oder nächste ID bewusst ändern.');
  if(p.pending)return false;
  saveSeriesIdState({...p,pending:{uid,id}});
  return true;
 }
 function releaseSeriesId(uid){
  const p=seriesIdState();if(p.pending?.uid===uid)saveSeriesIdState({...p,pending:null});
 }
 function completeSeriesId(expected){
  const p=seriesIdState();
  if(expected.calibration!==true||p.pending?.uid!==expected.id||p.pending.id!==expected.words[30]||p.next!==p.pending.id)return false;
  saveSeriesIdState({...p,next:p.next+1,pending:null});
  logging('Seriennummer '+expected.words[30]+' nach Neustartprüfung bestätigt. Nächste ID '+(p.next===65535?'nicht verfügbar':p.next+1)+'.');
  return true;
 }
 function resetNvmUserId(){
  const input=$('nvmUserId');
  delete input.dataset.sensorContext;
  delete input.dataset.userEdited;
  setNvmUserIdFormat('decimal',undefined);
 }
 // Display only: never infer a saved ID from a previous sensor or an unverified image.
 function syncNvmUserIdFromBackup(){
  const input=$('nvmUserId');if(!input)return;
  const context=st.port&&st.chip&&!st.closing&&!st.sensorLost&&st.uid?.hex?`${st.sessionIndex}:${st.uid.hex}`:'';
  if(input.dataset.sensorContext!==context){
   resetNvmUserId();input.dataset.sensorContext=context;
  }
  if(!context||input.dataset.userEdited==='1'||st.nvmDone||!hasCurrentNvmBackup())return;
  const word=st.nvmBackup[30];
  let value=Number.isInteger(word)&&word>0&&word<=65535?word:undefined;
  try{value=proposedSeriesId(seriesIdState(),word,st.uid.hex);}catch(_){}
  if(requestedNvmUserId()!==value){
   setNvmUserIdFormat(input.dataset.format,value);
   if(st.calImage&&st.calImage!==st.restorePlan&&st.calImage!==st.outputOnlyPlan&&st.calImage!==st.alarmOnlyPlan&&!st.calImage.temperatureOnly){
    st.calImage=null;$('nvmDiff').textContent='Sensor-ID geändert. Änderungsliste erneut vorbereiten.';
   }
  }
 }
 async function readNvmBridgeSupply(expectedWord){
  const ram=await readReg(R_BRIDGE);
  const code=bridgeSupplyCode(ram);
  if(!BRIDGE_SUPPLY_ORDER.includes(code)||code!==bridgeSupplyCode(expectedWord))
   throw Error('Brückenspannung im RAM nicht bestätigt. AFE erneut lesen und Kalibrierung prüfen.');
  return code;
 }
 async function prepareNvm(){
  return withProgress('NVM-Änderungsliste wird vorbereitet',()=>prepareNvmOperation());
 }
 function devPtcFit(){const source=selectedTemperatureSource();return !pressureOnlyCalibration()&&ptcDev&&['bridge','external'].includes(source)&&st.calfit?.temperatureSource===source&&devTemperatureReady(source);}
 function normalizeDevTemperature(before,after){
   const expected=devTemperatureWords(),source=selectedTemperatureSource();
   if(!expected||after[29]!==expected.afe2||((after[27]^expected.afe0)&0xf0)!==0||(after[16]&0x100c)!==(0x1000|(source==='external'?4:8))||((after[29]^before[29])&~0x0fff)!==0||(source==='external'&&((after[27]^before[27])&0xf0)!==0))throw Error('DEV: unerwartetes Temperaturprofil im NVM-Plan.');
   validateDevTemperatureConfiguration({source,afe0:after[27],afe2:after[29],cfgEn:after[16]},{6:after[17],8:after[18],10:after[19],12:after[20]},st.ptcHardware?.biasMode);
   const checked=after.slice();checked[29]=before[29];checked[27]=(checked[27]&~0xf0)|(before[27]&0xf0);checked[16]=(checked[16]&~0x100c)|(before[16]&0x100c);checked[63]=CAL.crc16(checked);return checked;
 }
 function validateDevRecoveryDiff(before,after,options){return CAL.validateRecoveryCalibrationDiff(before,devPtcFit()?normalizeDevTemperature(before,after):after,options);}
 function protectDevPtc(before,after,options){
  if(!devPtcFit()||!options?.allowSvdd)return CAL.protectStartupCommunication(before,after,options);
  return CAL.protectStartupCommunication(before,normalizeDevTemperature(before,after),options);
 }
 async function prepareNvmOperation(){
  try{
   if(blankRamOnlyReason())throw Error(blankRamOnlyReason());
   if(st.calTask||st.writing||st.nvmWorking)throw Error('Anderer Chipvorgang läuft');
   if(!coefficientSettingsCurrent()||!verificationComplete()||!st.calStaged)throw Error('Zuerst DSP-RAM-Kalibrierung mit allen gewählten Prüfpunkten erfolgreich abschliessen');
   if(!hasCurrentNvmBackup())await nvmScan({preview:true});
   if(!hasCurrentNvmBackup())throw Error('Kein vollständig geprüftes NVM für die aktuell verbundene Chip-UID verfügbar');
   if(st.iface==='i2c'){
    const block=i2cNvmStartupBlock(st.nvmBackup);
    if(block)throw Error(block);
   }else{
    const startup=CAL.oneWireStartupStatus(st.nvmBackup);
    if(!startup.ok)throw Error('1-Wire-Startfenster nicht sicher: '+startup.errors.join('; '));
    if(startup.requiresCookie&&!psscRecoveryProven())
     await refreshPsscRecoveryProofReadOnly();
   }
   const recovery=st.coldStartAfeRestored||st.psscRamRecovery||(st.regs[0x06]===0x6C04&&st.nvmBackup[17]!==0x6C04);
   // With temporary One-Wire RAM access, include analog scaling only when
   // explicitly staged. The recovery guard checks the complete NVM diff.
   const ignoredOutputPlan=recovery&&!!st.expertOutputPlan&&st.expertOutputPlan.mode==='onewire';
   const bridgeSupply=await readNvmBridgeSupply(st.afe0);
   // AN0203: DSP calibration AND AODO scaling must form one coherent NVM image.
   // The original PSSC workflow prepares the complete cfg_t before programming.
   // Auto-stage an unmodified analogue proposal from the visible S0/S1 settings;
   // the explicit NVM diff/confirmation remains required.
   const selectedOutputMode=$('expertOutputMode').value;
   const explicitOutputPlan=st.expertOutputPlan;
   const digitalOutput=selectedOutputMode==='i2c'&&explicitOutputPlan?.mode==='i2c'&&(st.iface==='i2c'||(st.nvmBackup[17]&3)===2);
   if(selectedOutputMode==='i2c'&&!digitalOutput)throw Error('I²C-Ausgang zuerst bestätigen. Keine automatische Kommunikationsänderung.');
   if(explicitOutputPlan?.timedOneWire&&(!$('outputTimedOneWire')?.checked||$('outputTimedOneWire').disabled))
    throw Error('4-ms-NVM-Umstellung im Schritt «Ausgang» erneut bestätigen.');
   let outputPlan=explicitOutputPlan;
   // Never auto-authorize an AODO write after Magic Cookie.
   // The operator must explicitly confirm the scaling in the output step.
   const autoStageAnalog=!recovery&&!outputPlan&&['1','2','3'].includes(selectedOutputMode);
   if(autoStageAnalog){
    if(!$('expertScaleEnable').checked)
     throw Error('Analogausgang: Skalierung ist deaktiviert. Vor NVM bitte S0/S1 aktivieren.');
    const scaling=CAL.analogScaling(Number($('psscS0').value),Number($('psscS1').value),
     Number($('psscVdd').value),st.calfit.outputLimit);
    outputPlan={
     mode:selectedOutputMode,scaleEnabled:true,
     timedOneWire:st.iface==='plc'&&CAL.aodoPinBlocked(st.nvmBackup),
     gain:scaling.gain,offset:scaling.offset,
     clipping:{mode:$('outputClippingMode').value,
      low:$('outputClipLow').valueAsNumber,high:$('outputClipHigh').valueAsNumber,
      vdd:Number($('psscVdd').value)}
    };
   }
   const originalMode=(st.nvmBackup[16]>>9)&7;
   const recoveryCombined=!!(recovery&&explicitOutputPlan&&
     ['1','2','3'].includes(String(explicitOutputPlan.mode)));
   if(recoveryCombined){
    if(!$('nvmAutoBackup').checked)
     throw Error('Magic Cookie: Vor einer kombinierten NVM-Programmierung «Altes NVM automatisch sichern» aktivieren.');
    if(Number(explicitOutputPlan.mode)!==originalMode)
     throw Error('Magic Cookie: Der vorhandene AODO-Modus darf nicht geändert werden. Ausgangsart im Schritt «Ausgang konfigurieren» beibehalten.');
    if(!explicitOutputPlan.scaleEnabled)
     throw Error('Magic Cookie: Die Ausgangsskalierung muss für S0/S1 ausdrücklich aktiviert sein.');
   }else if(recovery&&selectedOutputMode!=='onewire'&&originalMode>=1&&originalMode<=3){
    const oldScaling=CAL.analogOutputStatus(st.nvmBackup,
      Number($('psscS0').value),Number($('psscS1').value),
      Number($('psscVdd').value),st.calfit.outputLimit);
    if(!oldScaling.ok)
     throw Error('Magic Cookie: Das alte NVM liefert nicht die gewünschten S0/S1-Spannungen. Ohne neue AODO-Koeffizienten darf die Kalibrierung nicht gespeichert werden. In «Ausgang konfigurieren» die Skalierung berechnen, «Ausgangskonfiguration prüfen und vormerken» anklicken und hier erneut «Änderungen prüfen». Die laufende Sitzung nicht neu starten.');
   }
   let activatePressureCorrection=false;
    if((st.adapterKind==='ssp3'||(st.bridgeColdStart?.first===true&&bridgeColdStartVerified())||(st.adapterKind==='bridge'&&st.bridgeGenericRam&&st.bridgeUserNvm&&bridgeColdStartVerified()&&CAL.uncalibratedPressureBlank(st.nvmBackup)))&&st.iface==='plc'&&(st.nvmBackup[16]&3)!==2){
     if((st.nvmBackup[16]&3)!==0)throw Error('Original-NVM: reservierter CFG_EN.s_cor_en Wert. Sensorprofil prüfen.');
     const active=await readReg(0x04);
     if((active&3)!==2)throw Error('DSP-Druckkorrektur im RAM nicht aktiv. Koeffizienten erneut ins RAM schreiben und DSP unabhängig prüfen.');
     activatePressureCorrection=true;
    }
    const operatingProfile=demoEnabled?null:confirmedOperatingProfile();
     if(!demoEnabled)assertPreflightForFit();
     let image=CAL.configFrom(st.nvmBackup,st.calfit,st.afe??0x800,{
      operatingProfile,
     activatePressureCorrection,
    output:recovery?(recoveryCombined?explicitOutputPlan:null):outputPlan,
    bridgeSupply,userId:requestedNvmUserId(),interfaceMode:st.iface
   });
   if(devPtcFit()){
    const words=devTemperatureWords(),after=image.after.slice();
    after[27]=(after[27]&~0xf0)|(words.afe0&0xf0);after[29]=words.afe2;after[16]=(after[16]&~0x100c)|(0x1000|(selectedTemperatureSource()==='external'?4:8));after[63]=CAL.crc16(after);
    protectDevPtc(image.before,after,{allowSvdd:true,allowPressureCorrection:activatePressureCorrection,interfaceMode:st.iface,allowTimedOneWire:outputPlan?.timedOneWire===true});
    image={...image,after,changes:after.map((to,index)=>to===image.before[index]?null:{index,address:index*2,from:image.before[index],to}).filter(Boolean)};
   }
   image.recoveryCombined=recoveryCombined;
    image.activatePressureCorrection=activatePressureCorrection;
     image.operatingProfile=operatingProfile;
   const timedOneWire=outputPlan?.timedOneWire===true;
   const includeAlarms=ELMOS_ALARM_EDITOR.pendingForCalibration();
   if(timedOneWire&&includeAlarms)
    throw Error('One-Wire-Umstellung und Alarmänderungen bitte separat programmieren.');
   if(st.alarmOnlyPlan?.duringCalibration&&!includeAlarms)
    throw Error('Alarmänderungen sind nicht erfolgreich im RAM geprüft. Im Schritt «Alarme & Fehler» prüfen oder bewusst auslassen.');
   if(includeAlarms){
    if(recovery)throw Error('Alarmregister dürfen nach temporärer 1-Wire-RAM-Freigabe nicht in den gemeinsamen NVM-Abgleich übernommen werden.');
    const alarmPlan=st.alarmOnlyPlan;
    if(!(st.adapterKind==='ssp3'||st.bridgeUserNvm)||!alarmPlan.ramVerified)
     throw Error('Gemeinsamer Alarm-NVM-Plan nur nach bestätigtem RAM-Test und generischer NVM-Freigabe.');
    if(!$('nvmAutoBackup').checked)
     throw Error('Bei Alarmänderungen ist das automatische Original-NVM-Backup Pflicht.');
    const normalized=ELMOS_ALARM_CONFIG.prepare(image.after,alarmPlan.settings,CAL.crc16);
    ELMOS_ALARM_CONFIG.validateDiff(image.after,normalized.after,CAL.crc16);
    protectDevPtc(image.before,normalized.after,{allowSvdd:true,allowAlarmMask:true,allowPressureCorrection:activatePressureCorrection,operatingProfile,interfaceMode:st.iface});
    image={...image,after:normalized.after,
     changes:normalized.after.map((to,index)=>to===image.before[index]?null:
      {index,address:index*2,from:image.before[index],to}).filter(Boolean),
     alarmIntegrated:true,alarmSettings:structuredClone(alarmPlan.settings),
     calibrationBeforeAlarm:image.after.slice()};
   }
   const finalMode=(image.after[16]>>9)&7;
   if(st.iface==='plc'&&selectedOutputMode!=='onewire'&&finalMode>=1&&finalMode<=3&&((image.after[17]&4)||(image.after[18]&0x3000)))
    throw Error('Analogausgang benötigt das 4-ms-One-Wire-Startfenster. Original-NVM und geprüfte Umstellung kontrollieren; keine NVM-Freigabe.');
   if(finalMode>=1&&finalMode<=3&&(image.after[16]&0x40)){
    const gain=CAL.fromQ(image.after[58],12),offset=CAL.fromQ(image.after[57],12)*32768;
    if(Math.max(Math.abs(offset-gain*st.calfit.outputLimit),Math.abs(offset+gain*st.calfit.outputLimit))>32767)
     throw Error('Endgültige AODO-Skalierung würde nach Neustart sättigen. Ausgang passend zum neuen DSP-Zielbereich konfigurieren; keine NVM-Freigabe.');
   }
   if(digitalOutput&&([17,22,57,58,59,60].some(i=>image.before[i]!==image.after[i])||((image.before[16]^image.after[16])&0x0ec0)!==0))throw Error('I²C-Ausgang: bestehende Kommunikations-/AODO-Konfiguration muss unverändert bleiben.');
   if(!digitalOutput&&selectedOutputMode!=='onewire'&&finalMode>=1&&finalMode<=3){
    const out=CAL.analogOutputStatus(image.after,
     Number($('psscS0').value),Number($('psscS1').value),
     Number($('psscVdd').value),st.calfit.outputLimit);
    if(!out.checked||!out.ok)
     throw Error('AODO-Skalierung im endgültigen NVM stimmt nicht mit S0/S1 überein: '+
      out.reason+'. Bitte Ausgang konfigurieren und NVM-Änderungsliste erneut vorbereiten.');
   }
   if(autoStageAnalog&&!recovery)st.expertOutputPlan=outputPlan;
   if(st.adapterKind==='bridge'&&!st.bridgeUserNvm&&image.changes.some(c=>c.index===CAL.SVDD_INDEX))
    throw Error('Brückenspannung dauerhaft speichern wird derzeit nur mit SSP3 unterstützt.');
   const liveSsp3Calibration=ssp3CalibrationWithoutRestart(image.before,image.after,recoveryCombined);
   if(st.iface==='plc'&&CAL.oneWireStartupStatus(image.before).requiresCookie&&
      !psscRecoveryProven()&&!bridgeColdStartVerified()&&!liveSsp3Calibration)
    throw Error('Für diesen NVM-Plan fehlt der bestätigte Kaltstart. '+psscRecoveryEvidence());
   const recoveryBlock=psscNvmBlock(image.before,image.after,false,false,false,recoveryCombined);
   if(recoveryBlock)throw Error(recoveryBlock);
   if(st.calfit.orderT===0)CAL.assertPressureOnlyTemperatureUnchanged(image.before,image.after);
   if(image.changes.some(c=>(c.index<28&&![16,22,CAL.SVDD_INDEX,...(operatingProfile?CAL.PROFILE_WORDS:[]),...(includeAlarms?[18]:[]),...(timedOneWire?[17,18]:[])].includes(c.index))||(c.index===29&&!devPtcFit()&&!CAL.conversionMatches(image.before,image.after,operatingProfile))))throw Error('Unzulässiges NVM-Register im Änderungsplan');
   if(!image.changes.length)throw Error('Keine NVM-Änderungen nötig');
   if(st.coldStartAfeRestored||(!demoEnabled&&!!activePreflight())){
    const port=st.port,session=st.sessionIndex,uid=st.uid.hex;
    await verifyRecoveredCalibrationProfile(image.after,!recovery&&!!outputPlan);
    if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||
       (st.coldStartAfeRestored&&!(st.bridgeColdStart?.first===true&&bridgeColdStartVerified())&&!ssp3CalibrationWithoutRestart(image.before,image.after,recoveryCombined)))
     throw Error('SSP3-Sitzung oder Kalibrierung hat sich während der AFE-Prüfung verändert.');
   }
   st.calImage=image;
   $('nvmDiff').textContent=image.changes.map(c=>{
    const raw=`NVM 0x${h(c.address)} [${c.index}] 0x${h(c.from,2)} → 0x${h(c.to,2)}`;
    if(c.index===28&&operatingProfile?.afeMandatoryRepair)return 'AFE-Pflichtbit 11 und geprüfte Verstärkung · '+raw;
    if(c.index===16&&activatePressureCorrection)return 'DSP-Druckkorrektur: deaktiviert → aktiviert · '+raw;
    if(timedOneWire&&c.index===17)return 'One-Wire dauerhaft → ausschliesslich beim Sensorstart · '+raw;
    if(timedOneWire&&c.index===18)return 'One-Wire-Startfenster → 4 ms · '+raw;
    if(c.index===30)return 'USER-ID · '+raw;
    if(c.index===28&&((c.from^c.to)&0x1000))return 'Brückenpolarität: '+((c.from&0x1000)?'invertiert':'normal')+' → '+((c.to&0x1000)?'invertiert':'normal')+' · '+raw;
    if(c.index!==CAL.SVDD_INDEX)return raw;
    const voltages=['2,4 V','1,6 V','2,0 V','reserviert'];
    return 'Brückenspannung: '+voltages[bridgeSupplyCode(c.from)]+' → '+voltages[bridgeSupplyCode(c.to)]+' · '+raw;
   }).join('\n');
   ca('nvmMsg',image.changes.length+' von 64 NVM-Wörtern werden verändert (CRC16 zuletzt). Factory-/Bootschutz geprüft.'+
     (verificationRequiredCount()===1?' Nur ein unabhängiger DSP-Prüfpunkt wurde verifiziert.':'')+
     (recoveryCombined?' '+(st.adapterKind==='bridge'?'ESP32-C3 Kaltstart und generische User-NVM-Capability bestätigt':psscRecoveryProven()?'SSP3-Magic-Cookie-Start bestätigt':
       'SSP3-Zugriff und Original-NVM bestätigt')+
      ': Die ausdrücklich vorgemerkte AODO-Skalierung wird zusammen mit den Kalibrierkoeffizienten gespeichert. AODO-Modus bleibt unverändert. '+(timedOneWire?'Nur die bestätigte 4-ms-Umstellung wird im NVM gespeichert. RAM bleibt aktiv. ':'One-Wire-Startregister bleiben unverändert. ')+'Original-NVM-Backup ist Pflicht.':
      recovery?' Nur Kalibrierdaten werden gespeichert. Ausgangs- und One-Wire-Einstellungen bleiben erhalten.':'')+
     (ignoredOutputPlan?' Permanentes One Wire ist im Original-NVM bestätigt; die AODO-Einstellungen bleiben unverändert.':'')+
     (autoStageAnalog&&!recovery?' Analogskalierung wurde anhand der sichtbaren S0/S1-Werte automatisch in die Änderungsliste aufgenommen.':'')+
     (includeAlarms?' Alarm-/EOC- und Fehlerregister sind in derselben NVM-Änderungsliste enthalten.':''),
     'warn');
   $('nvmProgress').textContent='NVM gelesen · Änderungsliste bereit';
  }catch(e){
   st.calImage=null;
   ca('nvmMsg','Vorbereitung fehlgeschlagen: '+e.message,'error');
  }finally{renderFlowState()}
 }
 function clearNvmWriteFeedback(){
  const panel=$('nvmWriteStatus'),label=$('nvmWriteStatusText'),bar=$('nvmWriteBar');
  if(!panel||!label||!bar)return;
  panel.hidden=true;delete panel.dataset.state;label.textContent='';
  bar.hidden=true;bar.removeAttribute('value');
 }
 function nvmWriteFeedback(message,state='progress',done=null,total=null){
  const panel=$('nvmWriteStatus'),label=$('nvmWriteStatusText'),bar=$('nvmWriteBar');
  if(!panel||!label||!bar)return;
  panel.hidden=false;
  panel.dataset.state=state;
  label.textContent=message;
  bar.hidden=state!=='progress';
  if(state==='progress'&&Number.isInteger(done)&&Number.isInteger(total)&&total>0){
   bar.max=total;bar.value=done;
  }else bar.removeAttribute('value');
 }
 // Read-only, no-power-cycle recheck for an already completed RAM/DSP
 // calibration. This must NOT issue a sensor restart, write DSP/AFE/boot
 // registers, invalidate measured points or silently bypass NVM protection.
 function activeCalibrationRamWords(){
  const r=st.calfit?.registers;
  if(!r||!Array.isArray(r.coeffs)||r.coeffs.length!==16)
   throw Error('Keine vollständigen DSP-Koeffizienten in der aktiven Kalibrierung.');
  const words=[[0x70,r.so],[0x72,r.sf],...r.coeffs.map((v,i)=>[0x74+i*2,v])];
  if(r.tcoeffs){
   if(!Array.isArray(r.tcoeffs)||r.tcoeffs.length!==4)
    throw Error('Temperaturkoeffizienten sind unvollständig.');
   words.push([0x6C,r.to],[0x6E,r.tf],...r.tcoeffs.map((v,i)=>[0x94+i*2,v]));
  }
  return words;
 }
 // Standalone output proposals do not need a new DSP calibration.
 async function recheckOutputNvmWithoutRestart(){
  const plan=st.outputOnlyPlan,values=st.expertOutputPlan;
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  const guard=()=>{if(!port||!uid||!plan||!values||plan.uid!==uid||st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!st.chip||!st.readerAlive||st.closing||st.sensorLost||st.outputOnlyPlan!==plan||st.expertOutputPlan!==values)throw Error('Sensor oder Ausgangsplan geändert. Ausgang erneut prüfen und vormerken.');};
  const resume=st.live&&!st.manualLivePause;
  st.nvmRechecking=true;st.calImage=null;renderFlowState();
  show('nvmRecheckMsg','Ausgangsfreigabe wird erneut geprüft: UID, PLC-Adresse, RAM und Original-NVM. Kein Neustart, keine NVM-Programmierung.','warn');
  try{
   stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   guard();
   if(st.adapterKind==='ssp3'&&st.iface==='plc')await verifySsp3PlcAddress();
   guard();
   if(!await nvmScan({expertRead:true,preview:true,skipDisplayProfile:true}))throw Error('Vollständige NVM-Lesung fehlgeschlagen: '+$('backupMsg').textContent);
   stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   guard();
   if(!hasCurrentNvmBackup()||!CAL.sameNvmImage(plan.before,st.nvmBackup))throw Error('Original-NVM hat sich verändert. Ausgang erneut prüfen und vormerken.');
   if(await readCalibrationUid()!==uid)throw Error('Chip-UID geändert.');
   guard();
   if(st.adapterKind==='ssp3'&&st.iface==='plc')await verifySsp3PlcAddress();
   else if(st.iface==='plc'){await readReg(0x06);await readReg(0x0A);}
   guard();
   if(plan.limit!==expert.currentOutputLimit())throw Error('DSP-Zielbereich geändert. Ausgang erneut prüfen und vormerken.');
   const target=CAL.prepareOutputConfig(st.nvmBackup,values,plan.limit,{interfaceMode:st.iface});
   target[63]=CAL.crc16(target);
   if(!CAL.sameNvmImage(target,plan.after))throw Error('Ausgangsplan weicht von der ursprünglichen Vorschau ab. Ausgang erneut prüfen und vormerken.');
   st.calImage=plan;
   const blocked=values.timedOneWire&&!timedOneWireReady(st.nvmBackup);
   show('nvmRecheckMsg',blocked?'UID und Original-NVM geprüft, aber 4-ms-Schreibfreigabe fehlt weiterhin. Recovery-Schutz bleibt aktiv.':'Ausgangsplan, UID und Original-NVM erneut geprüft. Bitte die aktuelle Schreibfreigabe kontrollieren. Kein Neustart, keine NVM-Programmierung.',blocked?'warn':'success');
  }catch(error){
   if(st.outputOnlyPlan===plan)st.calImage=null;
   logging('Ausgangs-NVM-Neuprüfung: '+error.message);
   show('nvmRecheckMsg','Ausgangsfreigabe nicht bestätigt: '+error.message,'error');
  }finally{
   st.nvmRechecking=false;renderStatus();
   if(resume&&st.port===port&&st.sessionIndex===session&&st.chip&&!st.manualLivePause&&!st.writing&&!st.calTask&&!st.nvmWorking)startLive();
  }
 }
 async function recheckNvmWithoutRestart(){
  const status=$('nvmRecheckMsg');
  if(st.nvmRechecking||autoReconnectBusy||hasUnresolvedNvmJournal())return;
  if(st.outputOnlyPlan){
   if($('nvmRecheck').disabled)return;
   return recheckOutputNvmWithoutRestart();
  }
  if(!verificationComplete()||!st.calStaged||!st.calfit)
   return show('nvmRecheckMsg','Zuerst DSP-RAM-Kalibrierung und unabhängige Prüfung abschliessen. Vorhandene Messpunkte bleiben erhalten.','warn');
  if(st.mode!=='usb'||!st.port||!st.chip||!nvmTransportSupported()||!st.uid?.hex)
   return show('nvmRecheckMsg','Eine bestätigte aktive Sensorverbindung mit Chip-UID ist erforderlich. Ein Sensorneustart wird nicht automatisch ausgeführt.','warn');
  if(st.writing||st.calTask||st.nvmWorking||st.nvmAttempting||st.closing||
     st.reinitRunning||st.powerCycleRunning||st.magicRunning||st.startupRunning||
     st.diagRunning||st.afeWriteActive||!!st.restorePlan||!!st.outputOnlyPlan||
     !!(st.alarmOnlyPlan&&!st.alarmOnlyPlan.duringCalibration))
   return show('nvmRecheckMsg','Ein anderer Chip- oder NVM-Vorgang läuft. Die Prüfung kann derzeit nicht beginnen.','warn');
  st.nvmRechecking=true;
  const currentPort=st.port,currentSession=st.sessionIndex,currentUid=st.uid.hex;
  const currentFit=st.calfit,currentPoints=st.calpoints,currentChecks=st.calValidation;
  const resumeLive=st.live&&!st.manualLivePause;
  let ramIntegrityFailed=false;
  renderFlowState();
  show('nvmRecheckMsg','Laufender Sensor wird ohne Neustart erneut geprüft: DSP-RAM, 64-Wort-NVM, UID, CRC und anschliessend NVM-Änderungsplan. Es wird nichts dauerhaft geschrieben.','warn');
  try{
   stopLive();
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const expected=activeCalibrationRamWords();
   const confirmSameSession=()=>{
    if(st.port!==currentPort||st.sessionIndex!==currentSession||st.uid?.hex!==currentUid||
       st.calfit!==currentFit||st.calpoints!==currentPoints||st.calValidation!==currentChecks||
       !verificationComplete())
     throw Error('Chip oder Kalibriersitzung hat sich während der Prüfung verändert. Keine neue NVM-Freigabe.');
   };
   const verifyRam=async phase=>{
    for(const [address,value] of expected){
     if(!Number.isInteger(value)||value<0||value>0xFFFF)
      throw Error('Ungültiger DSP-Koeffizient bei 0x'+h(address)+'.');
     const actual=await readReg(address);
     if(actual!==value){
      ramIntegrityFailed=true;
      throw Error(phase+': DSP-RAM 0x'+h(address)+' ist 0x'+h(actual,2)+
       ' statt 0x'+h(value,2)+'. Eine erneute DSP-Prüfung ist erforderlich.');
     }
    }
   };
   confirmSameSession();
   if(st.adapterKind==='bridge'){
    // Refresh only the USB adapter capabilities; never PLC START/RECOVER,
    // never manufacture a cold-start proof and never clear the fit.
    if(!await bridgeHello())throw Error('USB-Bridge meldet keine passende Firmware.');
    confirmSameSession();
    await readReg(0x06);
    await readReg(0x0A);
   }
   if(st.adapterKind==='ssp3'&&st.iface==='plc')await verifySsp3PlcAddress();
    confirmSameSession();
    await verifyRam('Vor NVM-Lesung');
   // This existing operation reissues PLC P/T and reads each EEPROM word
   // through CM_CMD read-only commands. It never calls PWR_OFF / PWR_ON.
   const readOk=await nvmScan({preview:true});
   if(!readOk)throw Error('Vollständige NVM-Lesung fehlgeschlagen. '+$('backupMsg').textContent);
   confirmSameSession();
   stopLive();
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(st.adapterKind==='ssp3'&&st.iface==='plc')await verifySsp3PlcAddress();
    await verifyRam('Nach NVM-Lesung');
   confirmSameSession();
   if(st.uid.ser0!==st.nvmBackup[0]||st.uid.ser1!==st.nvmBackup[1])
    throw Error('Die NVM-Seriennummer passt nicht zum verbundenen Sensor.');
   // No write authorization is inherited. Recreate and revalidate the
   // complete image using the existing write guards.
   await prepareNvmOperation();
   if(!st.calImage)
    throw Error('Kommunikation und RAM geprüft, aber der NVM-Plan bleibt gesperrt: '+$('nvmMsg').textContent);
   confirmSameSession();
   const timedBlocked=st.expertOutputPlan?.timedOneWire&&(!timedOneWireReady(st.nvmBackup)||!$('outputTimedOneWire')?.checked||$('outputTimedOneWire')?.disabled);
   show('nvmRecheckMsg',timedBlocked?'RAM, UID und NVM geprüft; 4-ms-Schreibfreigabe fehlt: '+(st.adapterKind==='bridge'?timedBridgeBlockReason(st.nvmBackup):'PLC-Adresse oder RAM-/NVM-Schnittstelle nicht bestätigt.')+' Kein Neustart, Messpunkte erhalten.':'Erneute Prüfung bestanden: 64-Wort-NVM/CRC und Chip-UID bestätigt, alle DSP-RAM-Koeffizienten unverändert, NVM-Änderungsplan neu erstellt. Kein Sensorneustart und keine NVM-Programmierung. Bitte Änderungsliste und Freigabe kontrollieren.',timedBlocked?'warn':'success');
  }catch(error){
   st.calImage=null; // A failed recheck must never leave an old writable plan.
   if(ramIntegrityFailed){
    st.calVerified=false; // Keep points and fit, require DSP re-verification.
    ca('calRamMsg','DSP-RAM hat sich verändert. Die Messpunkte und der Fit bleiben erhalten; DSP erneut prüfen.','warn');
   }
   logging('NVM-Neuprüfung ohne Neustart: '+error.message);
   show('nvmRecheckMsg','Erneute Prüfung nicht bestanden: '+error.message+
    ' Es wurde kein Power-Cycle und keine NVM-Programmierung ausgeführt. Kalibrierpunkte wurden nicht gelöscht.','error');
  }finally{
   st.nvmRechecking=false;
   renderFlowState();
   if(resumeLive&&st.chip&&!st.manualLivePause&&!st.writing&&!st.calTask&&!st.nvmWorking)startLive();
  }
 }
 // Single explicit guided calibration action: prepare a fresh plan, then use the
 // existing write gate and writer. Never reuse a failed or previous plan.
 async function prepareAndProgramGuidedNvm(){
  const active=()=>window.ELMOS_GUIDED?.wantsCombinedNvm?.()===true;
  if(!active()||st.nvmDone||st.nvmAttempting||st.nvmWorking||st.writing||st.calTask||st.nvmRechecking||st.closing)return;
  if($('nvmPrepare').disabled){nvmWriteFeedback('Speichern noch nicht freigegeben. Betroffenen Schritt über die Fehlerbehebung öffnen. '+$('nvmWritePrereq').textContent,'error');renderFlowState();return;}
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  const same=()=>!!(uid&&st.chip&&st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&!st.closing&&!st.sensorLost&&active());
  st.nvmAttempting=true;
  st.calImage=null;
  let prepared=false;
  try{
   nvmWriteFeedback('Kalibrierung und NVM-Änderungen werden geprüft …');
   renderFlowState();
   await withProgress('Kalibrierung und NVM werden geprüft',()=>prepareNvmOperation(),true);
   if(!same())throw Error('Sensor oder Abgleichseite hat sich geändert.');
   if(!st.calImage)throw Error($('nvmMsg').textContent||'NVM-Änderungsplan nicht bestätigt.');
   prepared=true;
  }catch(error){
   st.calImage=null;
   nvmWriteFeedback('Prüfung fehlgeschlagen. Kein NVM geschrieben. '+error.message,'error');
  }finally{
   st.nvmAttempting=false;
   renderFlowState();
  }
  if(!prepared)return;
  if(!same()||$('nvmProgram').disabled){
   st.calImage=null;
   nvmWriteFeedback('Schreibfreigabe fehlt. Kein NVM geschrieben. '+$('nvmWritePrereq').textContent,'error');
   renderFlowState();return;
  }
  return nvmProgram();
 }
 async function nvmProgram(){
  if(st.nvmAttempting||st.nvmWorking||st.writing)return;
  if(st.calImage?.aodoSdaTrial===true){
   st.nvmAttempting=true;try{return await withProgress('SDA-NVM-Test wird ausgeführt',aodoSdaTrialOperation,true);}finally{st.nvmAttempting=false;renderFlowState();}
  }
  const standaloneTemperature=st.calImage?.temperatureOnly===true;
  st.nvmAttempting=true;
  const button=$('nvmProgram');
  button.disabled=true;
  nvmWriteFeedback('Speicherauftrag erhalten. Voraussetzungen werden geprüft …');
  ca('nvmMsg','NVM-Speicherauftrag gestartet: Erst Archiv, Chip-UID und Schreibfreigabe prüfen. Noch keine NVM-Wörter geschrieben.','warn');
  let result;
  try{result=await withProgress('NVM-Schreibvorgang wird vorbereitet',progress=>nvmProgramOperation(progress),true);}
  catch(error){
   nvmWriteFeedback('Vorgang abgebrochen: '+error.message,'error');
   ca('nvmMsg','NVM-Speichervorgang fehlgeschlagen: '+error.message,'error');
  }finally{
   st.nvmAttempting=false;
   renderFlowState();
  }
  // Navigate only after a verified write and completion of all maintenance/UI cleanup.
  if(!standaloneTemperature&&result?.verified&&st.nvmDone&&!st.nvmArmUnsafePort&&!nvmPendingWrite(st.uid?.hex)){
   try{
    // Reuse the guarded cold-start operation only for the active guided NVM step.
    if(window.ELMOS_GUIDED?.wantsAutomaticPostBoot?.()&&!ELMOS_GUIDED_PLAN.skipsPostBoot({adapter:st.adapterKind,demo:demoEnabled})&&(st.sensorPowerEnabled||demoEnabled)){
     result.postBootVerified=await postBootCheck(true)===true;
    }
   }catch(e){logging('Automatische Neustartprüfung: '+e.message)}
   try{window.ELMOS_GUIDED?.onNvmProgrammed?.(result)}catch(e){logging('Abschlussprüfung konnte nicht automatisch geöffnet werden: '+e.message)}
  }
  return result;
 }

 // Independent, explicitly confirmed factory-reset transaction. Only USER CM
 // addresses 0x20..0x7E are writable. Normal calibration/restore guards remain.
 // ESP32 HOST mode is restricted in firmware to CM word indices 16..63.
 function factoryResetBridgeReady(requireCold=true){
  if(st.bridgeColdStart?.first===true)return false;
  return st.adapterKind==='bridge'&&st.bridgeBoard==='ESP32-C3 SuperMini'&&
   st.bridgeGenericRam===true&&st.bridgeUserNvm===true&&st.bridgeCalibrationNvm===true&&
   (!requireCold||(st.sensorPowerEnabled===true&&bridgeColdStartVerified()));
 }
 function factoryResetEligible(requireCold=true){
  return !nvmPendingWrite(st.uid?.hex)&&!demoEnabled&&st.mode==='usb'&&(st.adapterKind==='ssp3'||factoryResetBridgeReady(requireCold))&&st.iface==='plc'&&
   st.programmerConfirmed&&st.plcAddressVerified&&st.port&&st.chip&&!st.closing&&!st.sensorLost&&
   !st.calTask&&!st.writing&&!st.nvmWorking&&!st.reinitRunning&&!st.powerCycleRunning&&
   !st.afeWriteActive&&!st.nvmAttempting&&!st.nvmRechecking&&!st.startupRunning&&
   !st.testLogging&&!st.calStaged&&!st.calImage&&!st.restorePlan&&!st.outputOnlyPlan&&
   !st.expertOutputPlan&&!st.alarmOnlyPlan&&!st.calibrationRamWorkspace&&
   !st.calpoints?.length&&!window.ELMOS_ARCHIVE?.active;
 }
 const factoryResetKey=uid=>'elmos-factory-reset-v1:'+uid;
 function persistFactoryReset(record){
  const key=record.schema==='elmos-full-restore-v1'?'elmos-full-restore-v1:'+record.uid:factoryResetKey(record.uid),raw=JSON.stringify(record);
  lsSet(key,raw);
  if(lsGet(key)!==raw)throw Error('Factory-Reset-Protokoll konnte nicht dauerhaft gespeichert werden.');
 }
 async function factoryResetWrite(request){return userNvmImageWrite(request,false);}
 async function fullRestoreWrite(request){return userNvmImageWrite(request,true);}
 async function directAnalogWrite(request){return userNvmImageWrite({...request,directAnalog:true},true);}
 function parameterEditorEligible(requireCold=true){
   return factoryResetEligible(requireCold)&&hasCurrentNvmBackup()&&st.readerAlive&&!st.nvmArmUnsafePort&&!recoveryBlocked()&&!programmerBusy&&!autoReconnectBusy&&!usbConnectBusy&&!postConnectProfileBusy&&!st.magicRunning&&!st.diagRunning&&!st.ramMeasurementStarting;
  }
 // One-off SDA NVM qualification: only a completed RAM test can create a candidate.
 let aodoSdaQualification=null;
 let aodoSdaDirectConsent=null;
 const aodoSdaTrialKey=uid=>'elmos-aodo-sda-trial-v1:'+uid;
 function aodoSdaTrialRecord(){
  const uid=st.uid?.hex;if(!uid)return null;
  try{const record=JSON.parse(lsGet(aodoSdaTrialKey(uid))||'null');return record?.uid===uid&&record?.state==='written'?record:null}catch(_){return null}
 }
 function aodoSdaRecoveryActive(){
  return st.iface==='plc'&&!!(st.psscRamRecovery||st.coldStartAfeRestored||st.bridgeColdStart?.method==='ram-assisted'&&bridgeColdStartVerified()||st.adapterKind==='ssp3'&&st.startupTrials?.some(t=>t.stage==='PSSC-RAM-Start'&&t.port===st.port&&t.session===st.sessionIndex&&t.verifiedUid===st.uid?.hex&&t.readVerified&&t.powerRestored));
 }
 function aodoSdaTrialSummary(record){
  if(!record)return '';
  const p=record.postBoot||{};
  return 'SDA-NVM rückgelesen. I²C: '+(p.i2c?'Kaltstart bestätigt':'Kaltstart offen')+' · One-Wire: '+(p.plc?'regulärer Start bestätigt':p.plcRecovery?'nur Recovery-Zugriff bestätigt; normaler Start nicht nachgewiesen':'regulärer Start offen')+'.'+(aodoSdaRecoveryActive()?' Aktuelle Verbindung über RAM-Recovery; nach einem Neustart erneut verbinden.':'');
 }
 function saveAodoSdaTrial(record){
  const key=aodoSdaTrialKey(record.uid),raw=JSON.stringify(record);localStorage.setItem(key,raw);
  if(localStorage.getItem(key)!==raw)throw Error('SDA-Testprotokoll konnte nicht dauerhaft gesichert werden.');
 }
 function aodoSdaOriginalReady(direct=false){
  const uid=st.uid?.hex,archive=window.ELMOS_ARCHIVE;
  if(demoEnabled||st.mode!=='usb'||!st.chip||!st.port||!st.readerAlive||st.closing||st.sensorLost||st.port.transport==='ble'||st.iface!=='plc'||!st.programmerConfirmed||!st.plcAddressVerified||st.plcAddress!==0x6c||!hasCurrentNvmBackup()||st.nvmArmUnsafePort||(typeof recoveryBlocked==='function'&&recoveryBlocked()))throw Error('Ursprüngliche One-Wire-Verdrahtung, USB, Chip-UID und vollständiges Original-NVM bestätigen.');
  if(st.calpoints?.length||st.calStaged||st.calibrationRamWorkspace||st.testLogging||st.restorePlan||st.alarmOnlyPlan||archive?.active&&(archive.current?.type!=='output'||archive.current?.chipUID!==uid))throw Error('SDA-NVM-Test nur über «Nur Ausgang ändern», ohne laufenden Abgleich oder Alarmplan.');
  if(st.adapterKind==='ssp3'){if(!psscRecoveryProven())throw Error('Original-SSP3-Kaltstart/Magic-Cookie der aktuellen UID zuerst bestätigen.');}
  else if(st.adapterKind!=='bridge'||!st.bridgeGenericRam||!st.bridgeUserNvm||!st.bridgeCalibrationNvm||st.bridgeReadOnly||!st.sensorPowerEnabled||!bridgeColdStartVerified()||st.bridgeColdStart?.first===true)throw Error('Für den SDA-NVM-Test ist ein bestätigter Kaltstart mit USB-NVM-fähiger Bridge und geschalteter Sensorversorgung nötig.');
  if(!window.ELMOS_I2C_OUTPUT_NVM)throw Error('SDA-NVM-Modul nicht geladen.');
  return direct?window.ELMOS_I2C_OUTPUT_NVM.target(CAL,st.nvmBackup):window.ELMOS_I2C_OUTPUT_NVM.qualify(CAL,st.nvmBackup,aodoSdaQualification,uid);
 }
 function aodoSdaNvmPlan({direct=false,preview=false}={}){
  if(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.reinitRunning||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.afeWriteActive||hasUnresolvedNvmJournal()||programmerBusy||autoReconnectBusy||usbConnectBusy||postConnectProfileBusy)throw Error('Anderer Chipvorgang oder ungeklärtes NVM-Journal. Kein SDA-NVM-Plan.');
  const p=aodoSdaOriginalReady(direct);
  if(direct&&!preview){
   if(!window.confirm('SDA-Pin-14-Ziel ohne RAM-Umlegung vormerken? Nur entbehrlicher Testsensor. I²C UND One-Wire können nach Kaltstart ausfallen. Beim Vormerken wird noch nichts geschrieben.'))throw Error('SDA-NVM-Vormerkung abgebrochen.');
   aodoSdaDirectConsent={uid:st.uid.hex,port:st.port,session:st.sessionIndex,before:p.before.slice()};
  }
  return {...p,uid:st.uid.hex,port:st.port,session:st.sessionIndex,outputOnly:true,aodoSdaTrial:true,qualification:direct?'coldstart-direct':'ram-verified',directConsent:direct&&!preview?aodoSdaDirectConsent:null};
 }
 function aodoSdaNvmStatus(){
  const record=aodoSdaTrialRecord(),proof=!!(aodoSdaQualification&&st.uid?.hex===aodoSdaQualification.uid);
  let ready=false,reason='';
  if(proof)try{aodoSdaNvmPlan();ready=true}catch(e){reason=e.message;}
  let directReady=false,directReason='';try{aodoSdaNvmPlan({direct:true,preview:true});directReady=true}catch(e){directReason=e.message;}
  return {proof,ready,reason,record,directReady,directReason,recoveryActive:aodoSdaRecoveryActive(),summary:aodoSdaTrialSummary(record)};
 }
 function validateAodoSdaTrialPlan(plan){
  const direct=plan?.qualification==='coldstart-direct';aodoSdaOriginalReady(direct);
  if(!plan||plan!==st.outputOnlyPlan||plan!==st.calImage||plan.port!==st.port||plan.session!==st.sessionIndex||st.expertOutputPlan?.aodoSdaTrial!==true||$('expertOutputMode').value!=='i2c'||!$('aodoSdaPreviewCheck')?.checked||!$('nvmAutoBackup').checked)throw Error('SDA-Auswahl, Schreibplan oder Original-Backup nicht mehr bestätigt.');
  const api=window.ELMOS_I2C_OUTPUT_NVM;
  if(direct){
   const c=aodoSdaDirectConsent;
   if(!c||plan.directConsent!==c||c.uid!==st.uid.hex||c.port!==st.port||c.session!==st.sessionIndex||!api.same(c.before,st.nvmBackup))throw Error('SDA-NVM-Test ohne RAM-Umlegung nicht für diese Original-Sitzung bestätigt.');
   return api.validateDirect(CAL,st.nvmBackup,st.uid.hex,plan);
  }
  return api.validate(CAL,st.nvmBackup,aodoSdaQualification,st.uid.hex,plan);
 }
 function aodoSdaNvmBlock(){
  try{validateAodoSdaTrialPlan(st.calImage);return hasUnresolvedNvmJournal()?'Ungeklärter NVM-Schreibversuch. Erst lesend prüfen.':'';}catch(e){return e.message;}
 }
 async function aodoSdaTrialOperation(progress){
  const plan=st.calImage,port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  let started=false,journal=false,armed=false,maintenance=false,verified=false,released=false;
  let beforeBoot=null,after=null,receipt=null,error=null;
  const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost&&st.iface==='plc';
  const guard=()=>{if(!same()||st.calImage!==plan||st.outputOnlyPlan!==plan)throw Error('Sensor oder SDA-NVM-Plan geändert.');};
  const write=async(a,w)=>{guard();await maintWrite(a,w);};
  try{
   if(hasUnresolvedNvmJournal()||st.calTask||st.writing||st.nvmWorking||st.nvmRechecking)throw Error('SDA-NVM-Schreiben derzeit gesperrt.');
   const expected=validateAodoSdaTrialPlan(plan);
   if(!window.confirm('SDA (AODO/Pin 14) dauerhaft in NVM programmieren? Nur entbehrlicher Testsensor! 4-ms-Bits und PLC-Downstream bleiben erhalten, aber bei AODO-Modus 7 kann One-Wire nach Kaltstart ausfallen. Auch I²C auf Pin 14 kann fehlschlagen. '+(plan.qualification==='coldstart-direct'?'RAM-Umlegung nicht geprüft; physischer Test erst nach Kaltstart. ':'RAM-Umlegung geprüft, aber kein Kaltstartnachweis. ')+'Bei Fehler nicht neu starten. Original-Backup wird gespeichert. Fortfahren?'))return;
   guard();
   const archive=window.ELMOS_ARCHIVE;
   if(!archive?.begin||!archive?.event)throw Error('Archivmodul nicht geladen.');
   if(!archive.active)await archive.begin('output');
   guard();
   if(archive.current?.type!=='output'||archive.current?.chipUID!==uid)throw Error('Ausgangsarchiv gehört nicht zu diesem Sensor.');
   if(!expert.archiveCurrentNvm('SDA-Pin-14-NVM-Test: Original'))throw Error('Original-Backup nicht dauerhaft gespeichert.');
   expert.exportCurrent();
   if(!await archive.event('nvm_before',{uid,operation:'output',aodoSdaTrial:true,words:expected.before,plannedWords:expected.after,changes:expected.changes,qualification:plan.qualification,ramProof:plan.qualification==='coldstart-direct'?null:aodoSdaQualification}))throw Error('NVM-Archiv nicht bestätigt.');
   guard();validateAodoSdaTrialPlan(plan);
   st.manualLivePause=true;stopLive();st.calTask=true;st.writing=true;st.nvmWorking=true;st.ramWriteScope='nvm';maintenance=true;
   renderStatus();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID geändert.');
   beforeBoot=await bootSnapshot();
   if(((beforeBoot[8]^expected.before[18])&0xf000)!==0||((beforeBoot[12]^expected.before[20])&0x0780)!==0||!(beforeBoot[6]&4))throw Error('Original-RAM-Start-/Pin-Konfiguration nicht bestätigt.');
   await ramGrant();
   const original=await readProgramNvmImage(i=>progress.update('Original-NVM prüfen (noch kein Schreiben)',i+1,64));
   if(!window.ELMOS_I2C_OUTPUT_NVM.same(original,expected.before)||await readCalibrationUid()!==uid)throw Error('Original-NVM oder UID seit Vormerkung geändert.');
   guard();validateAodoSdaTrialPlan(plan);
   const record={schema:1,uid,original:expected.before,target:expected.after,operation:'aodo-sda-trial',at:new Date().toISOString(),beforeBoot:{...beforeBoot},archiveId:archive.current.id||null,qualification:plan.qualification,ramProof:plan.qualification==='coldstart-direct'?null:aodoSdaQualification};
   persistNvmPending(uid,record);journal=true;st.nvmPendingActive={port,session,uid};
   if(st.adapterKind==='bridge'){
    armed=true;
    const reply=await exchange('NVM ARM HOST',2500);
    if(!/^# NVM HOST ARMED\r?$/m.test(reply))throw Error('Bridge-NVM-Freigabe nicht bestätigt.');
   }
   for(const w of [0x98BD,0x25BF,0x36D8])await write(0x4E,w);
   if(!((await readReg(0x46))&8))throw Error('NVM User-Bereich nicht freigegeben.');
   // Persistent changes do not reroute the running RAM session. CRC last.
   const order=i=>i===17?62.5:i;
   const changes=expected.changes.slice().sort((a,b)=>order(a.index)-order(b.index));
   let done=0;
   for(const c of changes){
    guard();if(![16,17,18,20,63].includes(c.index)||c.address!==2*c.index||c.to!==expected.after[c.index])throw Error('SDA-NVM-Wort nicht erlaubt.');
    if(await readCalibrationUid()!==uid)throw Error('UID vor NVM-Wort geändert.');
    await write(0x4A,c.to);started=true;await write(0x4E,0xA300|c.address);
    if((await nvmWaitIdle(18000))&64)throw Error('CM CRC-Fehler.');
    if(await nvmReadWord(c.address)!==c.to)throw Error('SDA-NVM-Wort '+c.index+' nicht bestätigt.');
    progress.update('SDA-NVM schreiben und prüfen',++done,changes.length);
   }
   await write(0x4E,0);await write(0x4E,0x8800);await nvmWaitIdle(15000);
   after=await readProgramNvmImage(i=>progress.update('64 NVM-Wörter rücklesen',i+1,64));
   guard();window.ELMOS_I2C_OUTPUT_NVM.verifyPersisted(CAL,record,uid,after);
   if(CAL.crc8(after)!==(after[15]>>>8)||CAL.crc16(after)!==after[63]||await readCalibrationUid()!==uid||((await readReg(0x46))&64)||!sameBoot(beforeBoot,await bootSnapshot()))throw Error('NVM-Rücklesung, CRC, UID oder unveränderte laufende Bootregister nicht bestätigt.');
   receipt={...record,state:'written',verifiedAt:new Date().toISOString(),crcVerified:true,postBoot:{i2c:null,plc:null,plcRecovery:null}};
   verified=true;
  }catch(e){error=e;}
  finally{
   if(maintenance){
    try{
     guard();await maintWrite(0x4E,0);
     if(st.adapterKind==='bridge'&&armed){const reply=await exchange('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(reply))throw Error('Bridge-DISARM nicht bestätigt.');}
     if((await readReg(0x46))&0x000f)throw Error('CM-Sperre nicht bestätigt.');
     released=true;
    }catch(e){error=error||e;if(armed&&same()){st.nvmArmUnsafePort=port;st.programmerConfirmed=false;st.bridgeColdStart=null;}}
    st.nvmPendingActive=null;st.ramWriteScope=null;st.calTask=false;st.writing=false;st.nvmWorking=false;st.manualLivePause=true;
   }
  }
  if(verified&&released&&!error){
   try{
    saveAodoSdaTrial(receipt);
    const saved={id:uid,words:after.slice(),ts:receipt.verifiedAt,restore:false,calibration:false,aodoSdaTrial:true};
    lsSet('elmos8-last-program',JSON.stringify(saved));
    if(lsGet('elmos8-last-program')!==JSON.stringify(saved))throw Error('NVM-Abschlussbeleg nicht gespeichert.');
    persistNvmPending(uid,null);journal=false;
    st.nvmDone=true;st.postBootProof=null;st.nvmBackup=after;st.nvmBackupVerified=true;st.nvmBackupProof=null;
    st.programmedSnapshot={session,data:{at:receipt.verifiedAt,uid,nvm:{words:after.slice(),crc8Validated:true,crc16Validated:true}}};
    st.calImage=null;st.outputOnlyPlan=null;st.expertOutputPlan=null;aodoSdaQualification=null;aodoSdaDirectConsent=null;
    try{await window.ELMOS_ARCHIVE?.event('nvm_after',{uid,operation:'output',aodoSdaTrial:true,words:after,verified:true,crc16:after[63],physicalVerification:false})}catch(e){logging('SDA-Archivabschluss: '+e.message);}
    const msg='SDA auf Pin 14 im NVM gespeichert, 64/64 Wörter + CRC bestätigt. Noch kein Kaltstartnachweis! Sensor stromlos, neue SDA-Verdrahtung anschliessen, I²C verbinden und «SDA-Kaltstart prüfen» ausführen. Danach separaten One-Wire-Kaltstart prüfen.';
    ca('nvmMsg',msg,'warn');nvmWriteFeedback(msg,'warn');
    download('ELMOS_SDA_NVM_'+uid+'_'+Date.now()+'.json',JSON.stringify(receipt,null,2));
    renderStatus();return {verified:true,aodoSdaTrial:true,postBootVerified:false};
   }catch(e){error=e;}
  }
  if(journal&&!started&&released){try{persistNvmPending(uid,null);journal=false}catch(_){}}
  if(error||journal){
   st.calImage=null;st.outputOnlyPlan=null;st.expertOutputPlan=null;
   const msg='SDA-NVM-Test: '+(error?.message||'Schreibzustand ungeklärt')+(journal||started?' Kein Neustart, kein erneutes Schreiben. NVM-Zustand lesend prüfen und Diagnose sichern.':' Kein NVM-Wort geschrieben.');
   ca('nvmMsg',msg,'error');nvmWriteFeedback(msg,'error');logging(msg);
  }
  renderStatus();return {verified:false,aodoSdaTrial:true};
 }
 async function aodoSdaPostBootCheck(){
  const r=aodoSdaTrialRecord(),uid=st.uid?.hex,port=st.port,session=st.sessionIndex,iface=st.iface;
  if(!r||!st.chip||!st.port||!st.readerAlive||st.closing||st.sensorLost||!['i2c','plc'].includes(iface)||st.calTask||st.writing||st.nvmWorking||hasUnresolvedNvmJournal()||st.nvmArmUnsafePort)throw Error('SDA-Testbeleg oder freie UID-bestätigte Sitzung fehlt.');
  if(!window.confirm('Sensor vollständig stromlos gemacht und mit korrekter '+(iface==='i2c'?'SDA-Pin-14':'One-Wire')+'-Verdrahtung neu eingeschaltet? Auch ein Reconnect über Recovery kann separat geprüft werden. Kein NVM-Schreiben.'))return 'Kaltstartprüfung abgebrochen.';
  const recoveryBefore=aodoSdaRecoveryActive();
  if(!await nvmScan({expertRead:true,skipDisplayProfile:true,aodoSdaReadOnly:true}))throw Error('NVM nach Kaltstart nicht lesbar.');
  if(st.uid?.hex!==uid||st.port!==port||st.sessionIndex!==session||!hasCurrentNvmBackup())throw Error('Sensor-/NVM-Sitzung geändert.');
  const api=window.ELMOS_I2C_OUTPUT_NVM;api.verifyPersisted(CAL,r,uid,st.nvmBackup);
  stopLive();st.calTask=true;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const cfg=await bootSnapshot();
   if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session||!st.chip||st.iface!==iface)throw Error('UID oder Schnittstelle geändert.');
   const recovered=iface==='plc'&&(recoveryBefore||aodoSdaRecoveryActive());
   const programmerColdStartVerified=iface==='plc'?(psscRecoveryProven()||bridgeColdStartVerified()):bridgeColdStartVerified();
   if(iface==='plc'&&(!(cfg[6]&4)||!st.plcAddressVerified||st.plcAddress!==0x6c))throw Error('One-Wire-RAM-Freigabe oder PLC-Adresse nicht bestätigt.');
   if(!recovered&&(cfg[4]!==r.target[16]||cfg[8]!==r.target[18]||cfg[12]!==r.target[20]))throw Error('AODO/Pad-/Startregister nach Kaltstart abweichend.');
   if(iface==='i2c'&&(cfg[6]!==r.target[17]||cfg[10]!==r.target[19]))throw Error('I²C-Kaltstartregister abweichend.');
   if(iface==='plc'&&!recovered&&(!(cfg[10]&0x0800)||!programmerColdStartVerified))throw Error('Direkter One-Wire-Kaltstart nicht bestätigt.');
   const dsp=await readReg(0x30);
   if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session||!st.chip||st.iface!==iface||!Number.isInteger(dsp)||dsp<0||dsp>65535)throw Error('UID, Schnittstelle oder DSP nach Prüfung nicht bestätigt.');
   const observation={at:new Date().toISOString(),uid,cfg,dsp,manualPowerCycleConfirmed:true,programmerColdStartVerified,method:recovered?'ram-assisted':iface==='plc'?'direct-or-cookie':'i2c',nvmWrites:0};
   r.postBoot={...r.postBoot};
   if(recovered){
    // Exact persistent image was already verified. The temporary RAM state
    // may differ; do not award regular cold-start proof for restored access.
    observation.ramDifferences=[4,6,8,10,12].filter(a=>cfg[a]!==r.target[14+a/2]).map(a=>({address:a,actual:cfg[a],nvm:r.target[14+a/2]}));
    observation.baud=st.bridgeEffectiveBaud||null;
    r.postBoot.plcRecovery=observation;r.postBoot.plc=null;
   }else r.postBoot[iface]=observation;
   saveAodoSdaTrial(r);st.nvmDone=true;st.postBootProof=r.postBoot.i2c&&r.postBoot.plc?{port,session,uid}:null;
   debugAppend('events',{kind:'aodoSdaPostBoot',uid,method:observation.method,programmerColdStartVerified,nvmWrites:0,dsp});
   download('ELMOS_SDA_COLDSTART_'+uid+'_'+Date.now()+'.json',JSON.stringify(r,null,2));
   if(recovered)return 'SDA-NVM exakt bestätigt; One-Wire-Zugriff über RAM-Recovery erfolgreich. Normaler One-Wire-Start NICHT nachgewiesen. Nach Neustart erneut verbinden. Keine NVM-Änderung.';
   return 'SDA-NVM und '+(iface==='i2c'?'I²C':'One-Wire')+' nach Kaltstart bestätigt. '+(r.postBoot.i2c&&r.postBoot.plc?'Beide Kommunikationswege geprüft.':'Regulärer zweiter Kommunikationsweg noch offen.');
  }finally{st.calTask=false;renderStatus();if(!st.manualLivePause&&st.chip)startLive();}
 }
 async function aodoSdaRamTest({uid,port,session,routeAodo=true}){
  aodoSdaQualification=null;aodoSdaDirectConsent=null;
  const startIface=st.iface;
  const archive=window.ELMOS_ARCHIVE,archiveBusy=!!(archive?.active&&!(archive.current?.type==='output'&&archive.current?.chipUID===uid));
  const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost;
  const guard=()=>{if(!same())throw Error('Sensorsitzung geändert.');};
  if(!same()||!['plc','i2c'].includes(startIface)||startIface==='plc'&&!st.plcAddressVerified||demoEnabled||st.mode!=='usb'||port.transport==='ble'||!st.programmerConfirmed||!hasCurrentNvmBackup()||
     !(st.adapterKind==='ssp3'||st.adapterKind==='bridge'&&st.bridgeI2c&&st.bridgeGenericRam)||nvmPendingWrite(st.uid?.hex)||recoveryBlocked()||
     st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.reinitRunning||st.powerCycleRunning||st.startupRunning||st.magicRunning||st.diagRunning||st.afeWriteActive||st.ramMeasurementStarting||st.calCapturePending||st.calImage||st.calStaged||st.calibrationRamWorkspace||st.calpoints?.length||st.testLogging||archiveBusy||window.ELMOS_BETA?.otherBusy?.('none')||programmerBusy||autoReconnectBusy||usbConnectBusy||postConnectProfileBusy||recoveryNeedsRefresh)
    throw Error('Freie USB-Sensorsitzung mit gesichertem NVM erforderlich. Nur separater Test ohne laufenden Abgleich.');
  const nvm=st.nvmBackup;
  if(((nvm[18]>>12)&3)!==0||!(nvm[19]&0x0800))throw Error('Original-NVM: 4-ms-One-Wire-Startfenster und PLC-Downstream müssen aktiv sein.');
  if(!expert.archiveCurrentNvm('Vor I²C RAM-Test'))throw Error('Original-NVM konnte nicht gesichert werden.');
  const rec={schema:'elmos-i2c-aodo-ram-v2',uid,at:new Date().toISOString(),originalNvm:nvm.slice(),startIface,routeAodo,before:{},target:{},written:[],state:'started',nvmWrite:false};
  let attempted=false,granted=false,switched=false;
  const readCfg=async()=>{const out={};for(const a of [4,6,8,10,12]){guard();out[a]=await readReg(a);}return out;};
  const assertCfg=async(expected)=>{const actual=await readCfg();for(const a of [4,6,8,10,12])if(actual[a]!==expected[a])throw Error('Register 0x'+h(a)+' weicht vom geprüften RAM-Ziel ab.');return actual;};
  const write=async(a,w,allowLostAck=false)=>{
   guard();st.aodoSdaExpected={addr:a,word:w,iface:st.iface};attempted=true;
   try{await maintWrite(a,w);rec.written.push({iface:st.iface,address:a,value:w});}
   catch(e){if(!allowLostAck)throw e;rec.lastWriteAckError=e.message;}
   finally{st.aodoSdaExpected=null;}
  };
  stopLive();st.manualLivePause=true;st.calTask=true;st.writing=true;st.ramWriteScope='aodo-sda-ram';renderStatus();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID geändert.');
   rec.before=await readCfg();const b=rec.before;
   if(((b[8]>>12)&3)!==0||((b[12]>>9)&3)!==0||routeAodo&&((b[12]>>7)&3)===3)throw Error('RAM: 4-ms-Startfenster, SDA Pin 11 und konfliktfreie Pinbelegung erforderlich.');
   if(startIface==='plc'&&(!(b[6]&4)||(b[6]&3)===3||(b[6]&0x7e00)!==0x6c00))throw Error('PLC-Aktivierung benötigt bestätigten PLC-Zugriff und Standard-I²C-Adresse 0x6C.');
   if(startIface==='i2c'&&![1,2].includes(b[6]&3))throw Error('I²C im RAM nicht bestätigt.');
   if(st.adapterKind==='ssp3'&&(b[6]&0x8000))throw Error('SSP3-I²C mit CRC ist für diesen RAM-Test nicht freigegeben.');
   await ramGrant();granted=true;await assertCfg(b);
   guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID geändert.');
   const target={...b};
   if(startIface==='plc'){
    // Activate fixed I²C without disabling the currently working PLC access.
    target[6]=(b[6]&~3)|2;
    if(target[6]!==b[6])await write(6,target[6]);
    await assertCfg(target);
    if(!window.confirm('I²C im RAM aktiviert. SCL Pin 10 und SDA Pin 11 anschliessen. PLC-Leitung von AODO trennen (keine aktiven Treiber an Pin 14). Sensorversorgung eingeschaltet lassen. Danach OK für I²C-Prüfung.'))throw Error('I²C-Test abgebrochen.');
    guard();switched=true;st.iface='i2c';await selectChipInterface();
    guard();if(await readCalibrationUid()!==uid)throw Error('UID über I²C auf Pin 11 nicht bestätigt.');
    await assertCfg(target);rec.i2cPin11={uid,dsp:await readReg(0x30)};
    await ramGrant();await assertCfg(target);
   }else{rec.i2cPin11={uid,dsp:await readReg(0x30)};}
   if(routeAodo){
    if(!window.confirm('I²C auf Pin 11 bestätigt. AODO/Pin 14 muss frei von angeschlossenen aktiven Treibern sein. Jetzt PLC ausschliesslich im RAM deaktivieren, AODO als SDA umlegen? EEPROM und Startfenster bleiben unverändert.'))throw Error('AODO-Test abgebrochen.');
    if(target[6]&4){target[6]&=~4;await write(6,target[6]);await assertCfg(target);}
    target[4]=(target[4]&~0x0e00)|0x0e00;
    if(target[4]!==b[4]){await write(4,target[4]);await assertCfg(target);}
    target[12]=(target[12]&~0x0600)|0x0600;
    rec.target={...target};await write(12,target[12],true);
    if(!window.confirm('SDA von Pin 11 auf AODO/Pin 14 umstecken. SCL bleibt Pin 10. Sensorversorgung NICHT unterbrechen. Pin 11 und Pin 14 nicht verbinden. Danach OK für UID- und Registerprüfung.'))throw Error('AODO-Test abgebrochen.');
   }
   rec.target={...target};guard();if(await readCalibrationUid()!==uid)throw Error('UID über Ziel-I²C nicht bestätigt.');
   rec.readback=await assertCfg(target);rec.dsp=await readReg(0x30);
   await ramLock();granted=false;rec.state='verified';
   if(routeAodo)aodoSdaQualification=JSON.parse(JSON.stringify(rec));
   return 'RAM-Test bestätigt: I²C '+(routeAodo?'über AODO (Pin 14)':'über Pin 11')+', UID, Register und DSP gelesen. Kein NVM geschrieben. Sensor stromlos machen, ursprüngliche One-Wire-Verdrahtung wiederherstellen, einschalten und neu initialisieren.'+(routeAodo?' Danach SDA erneut wählen und NVM-Ziel vormerken (RAM-Prüfnachweis bleibt in diesem Tab erhalten).':'');
  }catch(e){rec.state=attempted||switched?'unconfirmed':'failed-before-routing';rec.error=e.message;throw Error(e.message+(attempted||switched?' Ursprüngliche Verdrahtung wiederherstellen und Sensor kaltstarten. Keine Schreibwiederholung.':' Keine Routing-Änderung ausgeführt.'));}
  finally{
   if(granted&&!attempted&&!switched&&same())try{await ramLock();}catch(_){}
   st.aodoSdaExpected=null;st.ramWriteScope=null;st.writing=false;st.calTask=false;
   if((attempted||switched)&&same()){
    // Restore host preference only; no automatic electrical switch or sensor restart.
    st.iface=startIface;$('iface').value=startIface;
    autoReconnectSuppressed=true;cancelAutoReconnect();cancelBleRetry();markSensorUnavailable('I²C RAM-Test beendet. Originalverdrahtung und Kaltstart erforderlich.');
   }
   logging('I²C RAM-Test: '+rec.state);
   download('ELMOS_I2C_RAM_'+uid+'_'+Date.now()+'.json',JSON.stringify(rec,null,2));renderStatus();
  }
 }
 async function parameterRamWrite(request){
   if(!parameterEditorEligible(false))throw Error('Freie Sensorsitzung und aktuelles NVM erforderlich.');
   const {uid,port,session,before,edits}=request;
   const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost;
   const guard=()=>{if(!same())throw Error('Sensorsitzung geändert.');};
   const api=ELMOS_EEPROM_OVERVIEW,plan=api.planEdits(before,edits);
   if(!plan.changes.length)return;
   if(!same())throw Error('Sensorsitzung geändert.');
   const record={uid,kind:'RAM',at:new Date().toISOString(),before,changes:plan.changes,written:[]};
   if(!expert.archiveCurrentNvm('Vor RAM-Parametereditor'))throw Error('Original-NVM konnte nicht gesichert werden.');
   st.calTask=true;st.writing=true;st.ramWriteScope='parameter-editor';stopLive();st.manualLivePause=true;renderStatus();
   let attempted=false;
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID geändert.');
    // Request access before validating the original register image; PLC P/T can alter startup access bits.
    await ramGrant();guard();
    const actual={};for(const i of new Set([16,17,18,19,20,27,28,29,55,56,59,60,...plan.changes.map(x=>x.index)])){guard();actual[i]=await readReg(api.ramAddress(i));if(actual[i]!==before[i])throw Error('RAM seit Vorschau geändert: CM '+i);}
    const projected=st.nvmBackup.slice();for(const [i,v] of Object.entries(actual))projected[i]=v;for(const x of plan.changes)projected[x.index]=x.after;
    const startup=CAL.oneWireStartupStatus(projected);
    if(!startup.ok||!(projected[28]&0x800)||(projected[27]&3)===3||(projected[27]&0xc00)!==0xc00)throw Error('Kommunikations-/AFE-Schutz: '+startup.errors.join('; '));
    guard();
    const rank=i=>[17,18,19,20].includes(i)?100+i:i;
    for(const x of plan.changes.slice().sort((x,y)=>rank(x.index)-rank(y.index))){
     guard();const addr=api.ramAddress(x.index);st.parameterExpected={addr,word:x.after};attempted=true;await maintWrite(addr,x.after);st.parameterExpected=null;
     guard();if(await readReg(addr)!==x.after)throw Error('RAM-Rücklesen fehlgeschlagen: CM '+x.index);
     record.written.push(x.index);
    }
    guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID geändert.');
    st.boot=await bootSnapshot();st.afe=await readReg(0x1c);st.afe0=await readReg(0x1a);st.filterWords=await readFilterProfile();record.state='verified';
   }catch(err){record.state=attempted?'uncertain':'failed-before-write';record.error=err.message;throw err;}
   finally{
    st.parameterExpected=null;st.ramWriteScope=null;st.writing=false;st.calTask=false;
    st.calibrationPreflight=null;st.calibrationRamWorkspace=null;st.calVerified=false;st.calStaged=false;st.postBootProof=null;
    if(attempted&&record.state!=='verified'&&same())markSensorUnavailable('RAM-Parametereditor: '+record.error);
    logging('Parametereditor RAM: '+record.state);
    download('ELMOS_PARAMETER_RAM_'+uid+'_'+Date.now()+'.json',JSON.stringify(record,null,2));renderStatus();
   }
  }
  async function parameterNvmWrite(request){
   if(!parameterEditorEligible())throw Error('Freie Sensorsitzung und NVM-Schreibfreigabe erforderlich.');
   return userNvmImageWrite({...request,parameterEditor:true},true);
  }
  async function userNvmImageWrite(request,restore){
  const parameterEditor=restore&&request.parameterEditor===true;
   const directAnalog=restore&&request.directAnalog===true;
  const enableI2c=directAnalog&&request.enableI2c===true;
  const filterEnabled=directAnalog&&typeof request.filterEnabled==='boolean'?request.filterEnabled:null;
  const operation=parameterEditor?'NVM-Parametereditor':directAnalog?(filterEnabled!==null?'I²C-Signalfilter '+(filterEnabled?'aktivieren':'deaktivieren'):enableI2c?'I²C aktivieren · 0x6C02':'I²C/SPI deaktivieren · Analog + 4 ms'):restore?'EEPROM-Wiederherstellung':'Factory Reset';
  return withProgress(operation+' · '+(st.adapterKind==='bridge'?'ESP32-C3':'Original-SSP3'),async progress=>{
   if(!factoryResetEligible()||!hasCurrentNvmBackup())throw Error('Original-SSP3 oder ESP32-C3 über One-Wire verbinden. ESP32 benötigt User-NVM-Firmware und bestätigten Kaltstart über GPIO10. Laufende Vorgänge zuerst beenden und aktuelle Vorschau erstellen.');
   const {profile,uid,before,after}=request;
   const port=st.port,session=st.sessionIndex,original=st.nvmBackup,adapter=st.adapterKind;
   const bridge=adapter==='bridge';
   if(uid!==st.uid.hex||request.session!==session||request.port!==port||
      !Array.isArray(before)||!before.every((v,i)=>v===original[i])||before.length!==64)
    throw Error('Vorschau gehört nicht zum aktuellen Sensor / NVM.');
   const communicationOnly=directAnalog||(restore&&request.communicationOnly===true);
   const plan=parameterEditor?ELMOS_EEPROM_OVERVIEW.nvmEditorPlan(CAL,original,request.edits):directAnalog?ELMOS_EXPERT.directAnalogCommunicationPreview(CAL,original,uid,enableI2c,filterEnabled):restore?(communicationOnly?ELMOS_EXPERT.communicationRestorePreview(CAL,original,request.backup,uid):ELMOS_EXPERT.fullRestorePreview(CAL,original,request.backup,uid)):ELMOS_EXPERT.factoryResetPreview(CAL,original,profile);
   if(!Array.isArray(after)||after.length!==64||!after.every((v,i)=>v===plan.after[i]))
    throw Error('Zielbild stimmt nicht mit dem erneut geprüften '+(restore?'Backup':'Reset-Profil')+' überein.');
   if(!plan.changes.length)return {unchanged:true};
   if(!directAnalog){
    if(!expert.archiveCurrentNvm('Vor '+operation+' · '+(bridge?'ESP32-C3':'Original-SSP3')))throw Error('Original-Backup fehlt. Kein Schreiben.');
    expert.exportCurrent();
   }
   const record={schema:restore?'elmos-full-restore-v1':'elmos-factory-reset-v1',uid,profile,communicationOnly,directAnalog,enableI2c,filterEnabled,adapter,firmware:st.firmware,before:original.slice(),after:plan.after.slice(),
    startedAt:new Date().toISOString(),state:'prepared',written:[],parameterEditor,edits:parameterEditor?request.edits:null};
   persistFactoryReset(record);
   const same=()=>st.port===port&&st.sessionIndex===session&&st.adapterKind===adapter&&st.iface==='plc'&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost;
   const guard=()=>{if(!same())throw Error('Sensor / USB-Sitzung geändert.');};
   const resume=st.live&&!st.manualLivePause;
   let attempted=false,verified=false,problem=null,editorJournal=false,editorReleased=false;
   st.calTask=true;st.writing=true;st.nvmWorking=true;st.ramWriteScope='nvm';stopLive();renderStatus();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    guard();
    if(await readCalibrationUid()!==uid)throw Error('Chip-UID abweichend.');
    const boot=await bootSnapshot();
    await ramGrant();
    await readProgramNvmImage((i,value)=>{
     guard();if(value!==record.before[i])throw Error('Original-NVM verändert: Wort '+i);
     progress.update('Original-NVM erneut prüfen',i+1,64);
    },guard);
    guard();
    if(await readCalibrationUid()!==uid)throw Error('Chip-UID abweichend.');
    if(parameterEditor){
     persistNvmPending(uid,{schema:1,uid,operation:'parameter-editor',original:record.before,target:record.after,edits:request.edits,at:new Date().toISOString()});
     editorJournal=true;st.nvmPendingActive={port,session,uid};
    }
    if(bridge){
     if(!factoryResetBridgeReady())throw Error('ESP32: Kaltstart/Benutzer-NVM-Freigabe nicht mehr bestätigt.');
     const reply=await exchange('NVM ARM HOST');
     if(!/(?:^|[\r\n])# NVM HOST ARMED(?:[\r\n]|$)/i.test(reply))throw Error('ESP32: NVM ARM HOST nicht bestätigt. Kein NVM geschrieben: '+reply.slice(0,140));
     guard();
    }
    for(const cmd of [0x98BD,0x25BF,0x36D8]){guard();await maintWrite(0x4E,cmd);}
    if(!((await readReg(0x46))&8))throw Error('CM_STATUS.ep_en=0: Benutzer-NVM nicht freigegeben.');
    // Change communications last, and CRC16 absolutely last. No RAM boot
    // writes are sent; the new persistent settings take effect at restart.
    const order=i=>i===63?100:i===17?99:i===18?98:i===19?97:i;
    const changes=plan.changes.slice().sort((a,b)=>order(a.index)-order(b.index));
    for(let n=0;n<changes.length;n++){
     const c=changes[n],i=c.index;
     guard();
     if(!Number.isInteger(i)||i<16||i>63||c.after!==record.after[i]||(directAnalog&&!(filterEnabled!==null?[20,63]:enableI2c?[17,63]:[17,18,63]).includes(i)))throw Error('Unerlaubtes Benutzer-NVM-Wort.');
     record.state='writing';record.nextWord=i;persistFactoryReset(record);
     await maintWrite(0x4A,c.after);guard();attempted=true;
     await maintWrite(0x4E,0xA300|(i*2));
     if((await nvmWaitIdle(18000))&64)throw Error('CM CRC-Fehler während Programmierung.');
     if(await nvmReadWord(i*2)!==c.after)throw Error('Rücklesen fehlgeschlagen: Wort '+i);
     record.written.push(i);delete record.nextWord;persistFactoryReset(record);
     progress.update(operation+' · NVM schreiben und prüfen',n+1,changes.length);
    }
    await maintWrite(0x4E,0);await maintWrite(0x4E,0x8800);await nvmWaitIdle(15000);
    const actual=await readProgramNvmImage(i=>{guard();progress.update('NVM vollständig zurücklesen',i+1,64);},guard);
    if(!actual.every((v,i)=>v===record.after[i])||CAL.crc8(actual)!==(actual[15]>>>8)||
       CAL.crc16(actual)!==actual[63]||((await readReg(0x46))&64)||!sameBoot(boot,await bootSnapshot())||
       await readCalibrationUid()!==uid)throw Error('NVM-Gesamtvergleich, CRC oder unverändertes RAM-Bootprofil nicht bestätigt.');
    verified=true;
   }catch(e){problem=e;}
   finally{
    try{
     if(!same())throw Error('Schreibfreigabe konnte nach Verbindungsverlust nicht aufgehoben werden.');
     try{await maintWrite(0x4E,0);}
     finally{
      if(bridge){
       const reply=await exchange('NVM DISARM');
       if(!/(?:^|[\r\n])# NVM DISARMED(?:[\r\n]|$)/i.test(reply))throw Error('ESP32: NVM DISARM nicht bestätigt.');
      }
      await ramLock();editorReleased=true;
     }
    }catch(e){verified=false;problem=problem||e;}
    if(editorJournal&&(verified||(!attempted&&editorReleased))){try{persistNvmPending(uid,null);}catch(e){verified=false;problem=problem||e;}}
    if(parameterEditor){st.nvmPendingActive=null;if(verified)st.nvmSessionOriginal=null;}
    st.ramWriteScope=null;st.nvmWorking=false;st.writing=false;st.calTask=false;
    if(attempted){
     st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;st.nvmDone=false;st.postBootProof=null;
     st.calibrationPreflight=null;st.programmedSnapshot=null;st.liveUserIdProof=null;
     st.calibrationRamWorkspace=null;st.temperatureBaseline=null;st.calImage=null;
     standardDisplayRange=null;sensorDisplayRange=null;
     lsSet(checkpointKey(uid),'');lsSet('elmos8-last-program','');
     if(communicationOnly&&verified){
      carryCalibrationDisplayProfile(record.before,record.after,uid);
      const prior=readTemperatureRecord('profile',uid);
      if(prior?.words&&CAL.sameNvmImage(prior.words,record.before))writeTemperatureRecord('profile',uid,{...prior,words:record.after.slice()});
     }else{
      lsSet(displayProfileKey(uid),'');
      writeTemperatureRecord('profile',uid,null);writeTemperatureRecord('reference',uid,null);
     }
     st.manualLivePause=true;
    }
    renderStatus();expert.refreshEEPROMViewer();
    if(!attempted&&resume&&same())startLive();
   }
   record.state=verified?'written':attempted?'uncertain':'failed-before-write';
   record.finishedAt=new Date().toISOString();record.error=problem?.message||null;
   try{persistFactoryReset(record);}catch(e){problem=problem||e;verified=false;}
   if(!directAnalog)download((restore?'ELMOS_EEPROM_RESTORE_':'ELMOS_FACTORY_RESET_')+uid+'_'+Date.now()+'.json',JSON.stringify(record,null,2));
   if(!verified)throw Error((problem?.message||'Schreibvorgang nicht vollständig bestätigt.')+
    (attempted?' Schreibversuch begonnen: Versorgung nicht unkontrolliert unterbrechen. Original und Reset-Protokoll sichern.':' Kein NVM-Programmierbefehl gestartet.'));
   return {written:record.written.length};
  },true);
 }
 async function fullRestoreVerify(directOnly=false){
  if(!factoryResetEligible(false))throw Error('Sensor über PLC verbinden und laufende Vorgänge beenden.');
  const uid=st.uid?.hex,record=JSON.parse(lsGet('elmos-full-restore-v1:'+uid)||'null');
  if(!uid||record?.uid!==uid||record.schema!=='elmos-full-restore-v1'||!['written','verified'].includes(record.state))throw Error('Keine bestätigte Wiederherstellung für diese UID gespeichert.');
  if(directOnly&&!record.directAnalog)throw Error('Keine direkte Kommunikationsänderung für diese UID gespeichert.');
  const plan=record.parameterEditor?ELMOS_EEPROM_OVERVIEW.nvmEditorPlan(CAL,record.before,record.edits):record.directAnalog?ELMOS_EXPERT.directAnalogCommunicationPreview(CAL,record.before,uid,record.enableI2c===true,record.filterEnabled):ELMOS_EXPERT.fullRestorePreview(CAL,record.before,{uid,words:record.after},uid);
  if(!CAL.sameNvmImage(record.after,plan.after))throw Error('Gespeichertes Zielbild weicht vom geprüften Plan ab.');
  if(!await nvmScan({postBoot:true,preview:!!record.directAnalog})||!hasCurrentNvmBackup()||st.uid?.hex!==uid||!CAL.sameNvmImage(st.nvmBackup,plan.after))throw Error('NVM nach Neustart weicht vom Backup ab.');
  record.state='verified';record.postBootAt=new Date().toISOString();persistFactoryReset(record);
  if(!record.directAnalog)download('ELMOS_EEPROM_RESTORE_VERIFIED_'+uid+'_'+Date.now()+'.json',JSON.stringify(record,null,2));return true;
 }
 async function factoryResetVerify(){
  if(!factoryResetEligible(false))throw Error('Original-SSP3 oder kompatiblen ESP32-C3 über One-Wire verbinden und laufende Vorgänge beenden.');
  const uid=st.uid?.hex;
  if(!uid)throw Error('Chip-UID fehlt.');
  const record=JSON.parse(lsGet(factoryResetKey(uid))||'null');
  if(!record||record.uid!==uid||!['written','verified'].includes(record.state))throw Error('Kein vollständig geschriebener Reset für diese UID gespeichert.');
  const plan=ELMOS_EXPERT.factoryResetPreview(CAL,record.before,record.profile);
  if(!record.after?.every((w,i)=>w===plan.after[i])||record.after.length!==64)throw Error('Reset-Protokoll ungültig.');
  if(!await nvmScan({postBoot:true})||!hasCurrentNvmBackup()||st.uid?.hex!==uid||
     !st.nvmBackup.every((w,i)=>w===record.after[i]))throw Error('NVM nach Neustart weicht vom Reset-Zielbild ab.');
  return withProgress('Factory Reset · Bootregister prüfen',async()=>{
   if(!factoryResetEligible(false))throw Error('Sensor nicht mehr verfügbar.');
   const port=st.port,session=st.sessionIndex,resume=st.live&&!st.manualLivePause;
   st.calTask=true;stopLive();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    if(await readCalibrationUid()!==uid)throw Error('Chip-UID geändert.');
    const boot=await bootSnapshot();
    for(const [i,a] of [[16,4],[17,6],[18,8],[19,10],[20,12],[22,16]]){
     const match=a===6&&record.profile==='dfn14'?
      (boot[a]&~3)===(record.after[i]&~3)&&[1,3].includes(boot[a]&3):
      a===6&&record.profile==='preserve'?CAL.oneWireBootRegisterMatches(record.after,boot[a],a,{startupAccess:true}):boot[a]===record.after[i];
     if(!match)throw Error('RAM-Bootregister 0x'+h(a)+' stimmt nicht mit dem Reset-Ziel überein.');
    }
    for(const [i,a] of [[21,14],[23,18],[24,20],[25,22],[26,24],[27,26],[28,28],[29,30],[30,0x6A],
     ...Array.from({length:32},(_,k)=>[31+k,0x6c+2*k])]){
     if(await readReg(a)!==record.after[i])throw Error('RAM-Register 0x'+h(a)+' stimmt nicht mit dem Reset-Ziel überein.');
    }
    if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||await readCalibrationUid()!==uid)throw Error('Sensor gewechselt.');
    record.state='verified';record.postBootAt=new Date().toISOString();persistFactoryReset(record);
    download('ELMOS_FACTORY_RESET_VERIFIED_'+uid+'_'+Date.now()+'.json',JSON.stringify(record,null,2));
    return true;
   }finally{st.calTask=false;renderStatus();if(resume&&st.chip&&!st.closing)startLive();}
  },true);
 }

 // Read-only NVM mismatch evidence. Never use this diagnosis as write authorization.
 function nvmWordMismatch(index,expected,actual){
  const d=ELMOS_EEPROM_HELP.describe(index,actual);
  return {index,name:d.name,address:d.byteHex,ram:d.ramHex,expected,actual};
 }
 function nvmMismatchText(d,expectedLabel='Soll',actualLabel='Ist'){
  return d.name+' (Index '+d.index+', NVM '+d.address+'): '+expectedLabel+' 0x'+h(d.expected,2)+', '+actualLabel+' 0x'+h(d.actual,2);
 }
 async function diagnoseOriginalNvmMismatch(initial,modified,first,progress){
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost&&st.readerAlive&&st.nvmWorking&&st.calTask&&st.writing&&st.ramWriteScope==='nvm';
  const firstDiff=first.flatMap((v,i)=>v===initial[i]?[]:[nvmWordMismatch(i,initial[i],v)]);
  const evidence={uid,transport:port?.transport==='ble'?'BLE':'USB',firstDiff,firstCrcValid:CAL.crc16(first)===first[63]&&CAL.crc8(first)===(first[15]>>>8),repeatDiff:null,repeatCrcValid:null,ram:null};
  const firstText=firstDiff.slice(0,3).map(d=>nvmMismatchText(d,'Backup','erste Lesung')).join('; ')+(firstDiff.length>3?' (+'+(firstDiff.length-3)+' weitere)':'');
  let advice='NVM-Neuprüfung ohne Neustart ausführen. Messpunkte und Berechnung wurden nicht gelöscht.';
  let message='NVM-Vorabprüfung: '+firstText+'.';
  // Temporarily retain the plan during exclusive read-only diagnosis; invalidate on any unresolved error.
  const originalProof=st.nvmBackupProof,originalPlan=st.calImage,originalBackup=st.nvmBackup;
  try{
   if(!current()||await readCalibrationUid()!==uid||!current())throw Error('Sensor-UID nicht bestätigt');
   nvmWriteFeedback('NVM-Abweichung erkannt. 64 Wörter werden zur Diagnose nochmals gelesen …');
   const repeat=await readProgramNvmImage(i=>progress.update('NVM-Diagnose: Wiederholungslesung',i+1,64),()=>{if(!current())throw Error('Sensorverbindung geändert');});
   if(!current()||await readCalibrationUid()!==uid||!current())throw Error('Sensor-UID nach Diagnose nicht bestätigt');
   evidence.repeatDiff=repeat.flatMap((v,i)=>v===initial[i]?[]:[nvmWordMismatch(i,initial[i],v)]);
   evidence.repeatCrcValid=CAL.crc16(repeat)===repeat[63]&&CAL.crc8(repeat)===(repeat[15]>>>8);
   const stable=repeat.every((v,i)=>v===first[i]);
   const d=firstDiff[0];
   if(d.ram&&/^0x[0-9A-F]+$/i.test(d.ram)&&current()){
    try{
     const actual=await readReg(parseInt(d.ram,16));
     if(!current())throw Error('Sensorverbindung geändert');
     evidence.ram={address:d.ram,actual,planned:modified[d.index]};
     message+=' RAM '+d.ram+': 0x'+h(actual,2)+', geplanter NVM-Wert: 0x'+h(modified[d.index],2)+'.';
    }catch(error){evidence.ramError=error.message;}
   }
   if(!current())throw Error('Sensorverbindung geändert');
   if(evidence.repeatCrcValid&&!evidence.repeatDiff.length){
    evidence.kind='transient_read';
    message+=' Wiederholungslesung: alle 64 Wörter stimmen mit dem Backup überein, CRC8/CRC16 gültig. Erste Lesung war abweichend.';
   }else if(evidence.repeatCrcValid&&stable){
    evidence.kind='confirmed_difference';
    message+=' Abweichung in beiden Lesungen identisch, CRC8/CRC16 gültig. '+evidence.repeatDiff.length+' NVM-Wort/Wörter weichen vom Original ab.';
    advice='Ursache der bestätigten NVM-Abweichung klären. Original-Backup und Diagnose sichern; keine automatische Übernahme des neuen NVM-Stands. Messpunkte und Berechnung wurden nicht gelöscht. NVM-Neuprüfung ohne Neustart nur zur Kontrolle ausführen.';
   }else{
    evidence.kind='unstable_read';
    message+=' Wiederholungslesung nicht eindeutig: '+(evidence.repeatCrcValid?'CRC gültig, unterschiedliche Werte.':'CRC8 oder CRC16 ungültig.');
    advice='Verbindung und Versorgung prüfen, danach NVM-Neuprüfung ohne Neustart. Messpunkte und Berechnung wurden nicht gelöscht.';
   }
  }catch(error){
   evidence.kind='diagnosis_incomplete';evidence.diagnosisError=error.message;
   message+=' Wiederholungsdiagnose nicht abgeschlossen: '+error.message+'.';
   advice='Sensorverbindung und UID prüfen, danach NVM-Neuprüfung ohne Neustart. Messpunkte und Berechnung wurden nicht gelöscht.';
  }
  evidence.advice=advice;
  logging('NVM Abweichungsdiagnose: '+JSON.stringify(evidence));
  if(nvmSessionBetaSupported()&&evidence.kind==='transient_read'&&current()&&hasCurrentNvmBackup()&&st.nvmBackupProof===originalProof&&st.nvmBackup===originalBackup&&st.calImage===originalPlan&&originalPlan?.before===initial&&originalPlan?.after===modified){
   try{window.ELMOS_NVM_SESSION.verifyTarget(CAL,st.nvmSessionOriginal.original,modified,{allowTimedOneWire:st.expertOutputPlan?.timedOneWire===true,declaredChanges:originalPlan.changes});
    nvmWriteFeedback('Einmalige NVM-Leseabweichung behoben. 64 Originalwörter und CRCs bestätigt; weitere Schreibprüfungen folgen.');return;
   }catch(e){logging('NVM-Zielplan nach Kontrolllesung ungültig: '+e.message);}
  }
  st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;st.calImage=null;
  const error=Error(message+' Nächster Schritt: '+advice);error.nvmDiagnosis=evidence;throw error;
 }
 function nvmPendingKey(uid){return 'elmos-dev-nvm-pending-v1:'+uid;}
 function hasUnresolvedNvmJournal(){if(demoEnabled)return false;try{for(let i=0;i<localStorage.length;i++)if(localStorage.key(i)?.startsWith('elmos-dev-nvm-pending-v1:'))return true;return false;}catch(_){return true;}}
 function nvmPendingWrite(uid){
  if(demoEnabled||!uid)return null;
  try{const raw=localStorage.getItem(nvmPendingKey(uid));return raw?JSON.parse(raw)||{invalid:true}:null;}catch(_){return {invalid:true};}
 }
 function persistNvmPending(uid,record){
  const key=nvmPendingKey(uid),raw=record?JSON.stringify(record):null;
  if(record)localStorage.setItem(key,raw);else localStorage.removeItem(key);
  if(localStorage.getItem(key)!==raw)throw Error('NVM-Recovery-Journal nicht dauerhaft gespeichert.');
 }
 // Read-only recovery: never send ARM, A300, CRC update or a power-cycle.
 async function retryPendingDisarm(){
  const port=st.port,session=st.sessionIndex;
  if(!port||st.nvmArmUnsafePort!==port||!st.readerAlive||st.closing||st.calTask||st.writing||st.nvmWorking||!(nvmSessionBetaSupported()||nvmPendingWrite(st.uid?.hex)?.operation==='aodo-sda-trial'))throw Error('Kein freier bestätigter Recovery-Port.');
  st.nvmDisarmRecoveryPort=port;st.calTask=true;stopLive();renderFlowState();
  try{const reply=await exchange('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(reply)||st.port!==port||st.sessionIndex!==session)throw Error('DISARM weiterhin nicht bestätigt.');
   st.nvmArmUnsafePort=null;st.programmerConfirmed=true;st.bridgeColdStart=null;show('connMsg','Programmer-Schreibsperre bestätigt. Sensorzustand lesend prüfen; keine neue Schreibfreigabe.','warn');
  }finally{st.nvmDisarmRecoveryPort=null;st.calTask=false;renderStatus();}
 }
 async function checkPendingNvmWrite(){
  const uid=st.uid?.hex,record=nvmPendingWrite(uid),port=st.port,session=st.sessionIndex;
  if(!record||!port||!st.chip||!st.readerAlive||st.closing||st.sensorLost||st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.nvmArmUnsafePort)return;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost;
  const guard=()=>{if(!current())throw Error('Sensor-/USB-Sitzung geändert.');};
  const evidence={schema:'ELMOS-NVM-RECOVERY-v1',uid,record,classification:'unknown',at:new Date().toISOString()};
  let disarmAttempted=false,released=false;
  const wasManualPause=st.manualLivePause;
  st.manualLivePause=true;stabilityReconnectHold=true;cancelAutoReconnect();stopLive();st.calTask=true;st.writing=true;st.ramWriteScope='backup';renderFlowState();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(record.operation==='aodo-sda-trial'){
    if(record.schema!==1||record.uid!==uid||st.iface!=='plc'||!st.programmerConfirmed||!st.plcAddressVerified)throw Error('SDA-Journal oder ursprüngliche PLC-Sitzung nicht bestätigt.');
    const api=window.ELMOS_I2C_OUTPUT_NVM,plan=api.target(CAL,record.original);
    if(!api.same(plan.after,record.target))throw Error('SDA-Journal-Zielbild ungültig.');
    guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID geändert.');
    if(st.adapterKind==='bridge'){disarmAttempted=true;const disarm=await exchange('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(disarm))throw Error('NVM-Sperre nicht bestätigt.');released=true;}
    await ramGrant();await maintWrite(0x4E,0);await nvmWaitIdle(18000);
    const readImage=async()=>{const words=[];for(let i=0;i<64;i++){guard();words.push(await nvmReadWord(i*2));show('nvmRecheckMsg','SDA-NVM lesend prüfen '+(i+1)+'/64','warn');}return words;};
    const first=await readImage(),second=await readImage();evidence.first=first;evidence.observed=second;guard();
    if(await readCalibrationUid()!==uid||!api.same(first,second)||CAL.crc8(second)!==(second[15]>>>8)||CAL.crc16(second)!==second[63])throw Error('UID, CRC oder Kontrolllesung nicht bestätigt.');
    evidence.classification=api.same(second,record.original)?'original':api.same(second,record.target)?'target':'unknown';
    if(evidence.classification==='unknown')throw Error('Weder Original noch Ziel bestätigt. Kein Neustart oder Schreibversuch.');
    await maintWrite(0x4E,0);if((await readReg(0x46))&0x004f)throw Error('CM-Controller nicht bestätigt gesperrt.');
    if(evidence.classification==='target'){
     if(!record.beforeBoot||!sameBoot(record.beforeBoot,await bootSnapshot()))throw Error('Laufende Bootregister nicht bestätigt. Kein Neustart.');
     saveAodoSdaTrial({...record,state:'written',verifiedAt:new Date().toISOString(),crcVerified:true,postBoot:{i2c:null,plc:null}});
    }
    persistNvmPending(uid,null);stabilityReconnectHold=false;st.calImage=null;st.outputOnlyPlan=null;st.expertOutputPlan=null;st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;st.nvmSessionOriginal=null;st.manualLivePause=true;
    const msg='SDA-Journal: '+evidence.classification+' zweimal mit CRC bestätigt. Keine weitere Programmierung. '+(evidence.classification==='target'?'Kaltstart über I²C und One-Wire separat prüfen.':'Original unverändert; neuer Test erfordert neue Prüfung.');
    show('nvmRecheckMsg',msg,'success');show('connMsg',msg,'warn');return;
   }
   if(record.operation==='parameter-editor'){
    if(record.schema!==1||record.uid!==uid||st.iface!=='plc'||!st.programmerConfirmed||!st.plcAddressVerified)throw Error('Parametereditor-Journal oder PLC-Sitzung nicht bestätigt.');
    const p=ELMOS_EEPROM_OVERVIEW.nvmEditorPlan(CAL,record.original,record.edits);
    if(!CAL.sameNvmImage(p.after,record.target))throw Error('Journal-Zielbild ungültig.');
    guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID geändert.');
    if(st.adapterKind==='bridge'){disarmAttempted=true;const disarm=await exchange('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(disarm))throw Error('NVM-Sperre nicht bestätigt.');released=true;}
    await ramGrant();await maintWrite(0x4E,0);await nvmWaitIdle(18000);
    const readImage=async()=>{const words=[];for(let i=0;i<64;i++){guard();words.push(await nvmReadWord(i*2));show('nvmRecheckMsg','Parametereditor: lesende Kontrolle '+(i+1)+'/64','warn');}return words;};
    const first=await readImage(),second=await readImage();evidence.first=first;evidence.observed=second;
    guard();if(await readCalibrationUid()!==uid||!CAL.sameNvmImage(first,second))throw Error('UID oder Kontrolllesung abweichend.');
    if(CAL.crc8(second)!==(second[15]>>>8)||CAL.crc16(second)!==second[63])throw Error('CRC nicht bestätigt.');
    evidence.classification=CAL.sameNvmImage(second,record.original)?'original':CAL.sameNvmImage(second,record.target)?'target':'unknown';
    if(evidence.classification==='unknown')throw Error('Weder Original noch Ziel bestätigt. Keine erneute Programmierung.');
    await maintWrite(0x4E,0);persistNvmPending(uid,null);stabilityReconnectHold=false;
    st.nvmSessionOriginal=null;st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;st.calibrationPreflight=null;st.manualLivePause=true;
    const msg='Parametereditor: '+evidence.classification+' zweimal mit CRC bestätigt. Kein erneutes Schreiben. EEPROM neu lesen und Neustart separat prüfen.';
    show('nvmRecheckMsg',msg,'success');show('connMsg',msg,'warn');expert.refreshEEPROMViewer();return;
   }
   if(!nvmSessionBetaSupported()||record.schema!==1||record.uid!==uid)throw Error('Journal oder unterstützte USB-Sitzung nicht bestätigt.');
   const api=window.ELMOS_NVM_SESSION,original=api.verifyOriginal(CAL,uid,record.original);
   api.verifyOriginal(CAL,uid,record.target);
   guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID geändert.');
   disarmAttempted=true;const disarm=await exchange('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(disarm))throw Error('NVM-Schreibsperre nicht bestätigt.');released=true;
   await ramGrant();await nvmWaitIdle(18000);
   const readImage=async()=>{const words=[];for(let i=0;i<64;i++){guard();words.push(await nvmReadWord(i*2));show('nvmRecheckMsg','Schreibzustand lesend prüfen: '+(i+1)+'/64','warn');}guard();if(await readCalibrationUid()!==uid)throw Error('Hardware-UID nach Lesung geändert.');return words;};
   const first=await readImage(),second=await readImage();evidence.first=first;evidence.observed=second;
   if(!api.same(first,second))throw Error('Kontrolllesungen unterscheiden sich.');
   evidence.crc8=CAL.crc8(second)===(second[15]>>>8);evidence.crc16=CAL.crc16(second)===second[63];
   if(!second.slice(0,16).every((v,i)=>v===original.words[i]))throw Error('Factory-/Identitätswörter unterscheiden sich.');
   evidence.classification=api.same(second,record.original)?'original':api.same(second,record.target)?'target':second.every((v,i)=>v===record.original[i]||v===record.target[i])?'mixed':'unknown';
   if(evidence.classification==='original'&&evidence.crc8&&evidence.crc16){
    persistNvmPending(uid,null);st.calImage=null;st.manualLivePause=wasManualPause;stabilityReconnectHold=false;
    const message='Original-NVM zweimal vollständig bestätigt. Kein persistenter Unterschied. Verbindung & NVM-Freigabe erneut prüfen; Messpunkte bleiben erhalten.';
    show('nvmRecheckMsg',message,'success');show('connMsg',message,'success');
   }else if(evidence.classification==='target'&&evidence.crc8&&evidence.crc16){
    if(record.beforeBoot&&['restore','output','alarm','calibration'].includes(record.operation)){
     api.verifyTarget(CAL,original,record.target,{allowTimedOneWire:record.allowTimedOneWire===true});
     const status=await readReg(0x46),boot=await bootSnapshot();guard();
     if(await readCalibrationUid()!==uid||!sameBoot(record.beforeBoot,boot)||(status&0x004F)!==0)throw Error('Ziel-NVM stimmt, aber Bootregister oder gesperrter NVM-Controller sind nicht bestätigt. Kein Neustart.');
     const receipt={schema:'ELMOS-NVM-RECOVERY-RECEIPT-v1',uid,original:record.original,target:second,at:new Date().toISOString(),operation:record.operation,archiveId:record.archiveId||null,crc8:true,crc16:true,bootVerified:true,physicalVerification:false};
     const receiptKey='elmos-dev-nvm-receipt-v1:'+uid,receiptRaw=JSON.stringify(receipt);
     localStorage.setItem(receiptKey,receiptRaw);if(localStorage.getItem(receiptKey)!==receiptRaw)throw Error('Recovery-Abschluss konnte nicht dauerhaft gesichert werden.');
     const saved=JSON.stringify({id:uid,words:second,ts:receipt.at,restore:record.operation==='restore',calibration:record.operation==='calibration',recovered:true,physicalVerification:false});
     lsSet('elmos8-last-program',saved);if(lsGet('elmos8-last-program')!==saved)throw Error('Verifizierter NVM-Abschluss konnte nicht dauerhaft gespeichert werden.');
     let archiveSaved=false;
     const archive=window.ELMOS_ARCHIVE;
     if(record.archiveId&&archive?.active&&archive.current?.id===record.archiveId&&archive.current?.chipUID===uid){try{archiveSaved=!!await archive.event('nvm_after',{uid,words:second,crc16:second[63],verified:true,operation:record.operation,recovered:true});}catch(e){evidence.archiveError=String(e.message||e);}}
     guard();if(await readCalibrationUid()!==uid)throw Error('Sensor während Abschluss geändert.');
     persistNvmPending(uid,null);st.calImage=null;st.restorePlan=null;st.outputOnlyPlan=null;st.alarmOnlyPlan=null;st.calibrationRamWorkspace=null;st.calibrationPreflight=null;st.temperatureBaseline=null;
     st.nvmBackup=second.slice();st.nvmBackupVerified=true;st.nvmDone=true;st.postBootProof=null;st.programmedSnapshot={session,data:{at:receipt.at,uid,nvm:{words:second.slice(),crc8Validated:true,crc16Validated:true}}};
     evidence.finalized=true;evidence.archiveSaved=archiveSaved;stabilityReconnectHold=false;st.manualLivePause=wasManualPause;
     const message='Ziel-NVM vollständig verifiziert. Kein erneutes Schreiben. '+(archiveSaved?'Archiv aktualisiert. ':'Recovery-Beleg lokal gesichert; ursprüngliches Abgleicharchiv separat prüfen. ')+'Kaltstart und elektrische Ausgangsprüfung sind noch erforderlich.';
     show('nvmRecheckMsg',message,'success');show('connMsg',message,'warn');nvmWriteFeedback(message,'warn');
    }else show('nvmRecheckMsg','Ziel-NVM zweimal bestätigt. Älteres Journal ohne Bootnachweis: nicht erneut schreiben; Diagnose exportiert. Abschluss separat prüfen.','warn');
   }else{
    show('nvmRecheckMsg','NVM-Zustand: '+evidence.classification+'. Kein Neustart und keine erneute Programmierung. Original, Ziel und beide Lesungen im Diagnoseexport sichern.','error');
   }
  }catch(e){evidence.error=String(e.message||e);show('nvmRecheckMsg','NVM-Recovery nicht bestätigt: '+evidence.error+' Kein Neustart oder Schreibversuch.','error');}
  finally{
   if(disarmAttempted&&!released&&current()){st.nvmArmUnsafePort=port;st.programmerConfirmed=false;}
   st.ramWriteScope=null;st.calTask=false;st.writing=false;
   debugAppend('events',{kind:'nvmPendingRecovery',result:evidence});download('ELMOS_NVM_RECOVERY_'+Date.now()+'.json',JSON.stringify(evidence,null,2));renderStatus();
   if(!st.manualLivePause&&st.chip&&!st.closing)startLive();
  }
 }
 async function nvmProgramOperation(progress){
  if(st.nvmWorking||st.writing)return;
  let chipProgrammingStarted=false,seriesIdReserved=false;
  const tempOnly=st.calImage?.temperatureOnly===true;
  const tempProof=tempOnly?temperatureNvmProof:null;
  const writePort=st.port,writeSession=st.sessionIndex,writeUid=st.uid?.hex;
  const writeCurrent=()=>st.port===writePort&&st.sessionIndex===writeSession&&st.uid?.hex===writeUid&&st.chip&&!st.closing&&!st.sensorLost;
  try{
   const restoring=!!(expert.restoreReady()&&st.calImage===st.restorePlan),outputOnly=!!(expert.outputReady()&&st.calImage===st.outputOnlyPlan),alarmOnly=!!(ELMOS_ALARM_EDITOR.ready()&&st.calImage===st.alarmOnlyPlan);
   if(!nvmTransportSupported())throw Error('NVM-Schreiben benötigt eine unterstützte 1-Wire- oder I²C-Verbindung.');
   if(st.mode!=='usb'||!st.chip||!st.port||!st.nvmBackupVerified||!st.calImage||(!restoring&&!outputOnly&&!alarmOnly&&!tempOnly&&!verificationComplete()))throw Error('Hardware, Sicherungen oder Kalibrierverifikation fehlen');
   if(outputOnly&&st.outputOnlyPlan.limit!==expert.currentOutputLimit())
    throw Error('DSP-Endwert für den Ausgang erneut bestätigen und Ausgangsänderung vormerken.');
   const id=st.uid?.hex;
   if(nvmPendingWrite(id))throw Error('Ungeklärter NVM-Schreibversuch: zuerst NVM-Schreibzustand lesend prüfen.');
   if(!id||st.uid.ser0!==st.nvmBackup[0]||st.uid.ser1!==st.nvmBackup[1])throw Error('48-Bit-Chip-UID muss vor dem Schreiben verifiziert werden');
   const initial=st.calImage.before,modified=st.calImage.after;
   const tempGuard=()=>{if(!tempProof||temperatureNvmProof!==tempProof||tempProof.port!==writePort||tempProof.session!==writeSession||tempProof.uid!==id||!writeCurrent()||!hasCurrentNvmBackup()||!CAL.sameNvmImage(initial,st.nvmBackup)||initial!==tempProof.plan.before||modified!==tempProof.plan.after||!window.ELMOS_TEMPERATURE_ONLY?.active?.())throw Error('Temperatur-DSP-Prüfung oder NVM-Zielplan nicht mehr gültig.');};
   const tempCheck=()=>{tempGuard();const rebuilt=window.ELMOS_TEMPERATURE_ONLY.buildNvmCandidate(initial,tempProof.profile,tempProof.points,tempProof.settings,CAL);if(!CAL.sameNvmImage(rebuilt.after,modified)||JSON.stringify(rebuilt.changes)!==JSON.stringify(st.calImage.changes))throw Error('Temperatur-NVM-Zielplan verändert.');const normalized=modified.slice();for(const i of [16,27,29])normalized[i]=initial[i];normalized[63]=CAL.crc16(normalized);CAL.protectStartupCommunication(initial,normalized,{interfaceMode:st.iface});return normalized;};
   if(tempOnly){tempCheck();if(st.psscRamRecovery||st.coldStartAfeRestored||st.adapterKind==='bridge'&&!bridgeColdStartVerified()||st.adapterKind!=='ssp3'&&!(st.bridgeUserNvm&&st.bridgeGenericRam&&st.bridgeCalibrationNvm)||!st.programmerConfirmed||!st.plcAddressVerified||st.iface!=='plc'||st.nvmArmUnsafePort===st.port)throw Error('Temperatur-NVM benötigt bestätigten normalen Start und User-NVM-Zugriff.');}
   if(nvmSessionBetaSupported()){
    if(!hasCurrentNvmBackup()||!nvmSessionOriginalCurrent()||!window.ELMOS_NVM_SESSION.same(initial,st.nvmSessionOriginal.original.words))throw Error('NVM-first: Zielplan basiert nicht auf dem verifizierten Original-NVM.');
    window.ELMOS_NVM_SESSION.verifyTarget(CAL,st.nvmSessionOriginal.original,modified,{allowTimedOneWire:!restoring&&!alarmOnly&&st.expertOutputPlan?.timedOneWire===true,declaredChanges:st.calImage.changes});
   }
   const finalAnalogMode=(modified[16]>>9)&7;
   if(!tempOnly&&!restoring&&!alarmOnly&&st.iface==='plc'&&st.expertOutputPlan?.mode!=='onewire'&&finalAnalogMode>=1&&finalAnalogMode<=3&&((modified[17]&4)||(modified[18]&0x3000)))
    throw Error('Analog-NVM: 4-ms-One-Wire-Startfenster fehlt. Ausgang erneut prüfen.');
   // Freeze the measured reference before other archive/UI callbacks can
   // change the active fit or clear the current calibration points.
   const temperatureFitOrder=st.calfit?.orderT;
   const pendingTemperatureReference=!restoring&&!outputOnly&&!alarmOnly&&temperatureFitOrder===0?
    internalReference(st.calpoints,id,modified[29],modified[16]):null;
   if(alarmOnly){
    if(!(st.adapterKind==='ssp3'||st.bridgeUserNvm)||st.sessionIndex!==st.alarmOnlyPlan.session||
       st.alarmOnlyPlan.uid!==id||!st.alarmOnlyPlan.ramVerified)
     throw Error('Alarm-NVM erst nach erfolgreichem RAM-Test am selben Chip freigegeben.');
    if(!$('nvmAutoBackup').checked)throw Error('Alarm-NVM: Original-EEPROM-Sicherung ist Pflicht.');
    ELMOS_ALARM_CONFIG.validateDiff(initial,modified,CAL.crc16);
    const expected=ELMOS_ALARM_CONFIG.prepare(initial,st.alarmOnlyPlan.settings,CAL.crc16);
    if(modified.some((word,i)=>expected.after[i]!==word))
     throw Error('Alarm-NVM-Plan wurde verändert: Bitte erneut prüfen und RAM testen.');
   }
   const recoveryBlock=psscNvmBlock(initial,tempOnly?tempCheck():modified,restoring,outputOnly,alarmOnly,!!st.calImage?.recoveryCombined);
   if(recoveryBlock)throw Error(recoveryBlock);
   const alarmIntegrated=!tempOnly&&!restoring&&!alarmOnly&&!outputOnly&&st.calImage?.alarmIntegrated===true;
   const timedOneWire=!tempOnly&&!restoring&&!alarmOnly&&st.expertOutputPlan?.timedOneWire===true;
   if(timedOneWire&&(alarmIntegrated||!timedOneWireReady(st.nvmBackup)||
      !$('outputTimedOneWire')?.checked||$('outputTimedOneWire').disabled))
    throw Error('4-ms-NVM-Umstellung nicht freigegeben: Ausgangsauswahl, Original-NVM und aktive One-Wire-Verbindung prüfen. Bei DIY-Programmern gilt weiterhin der Kaltstartschutz.');
   const allowSvdd=!tempOnly&&!restoring&&!outputOnly&&!alarmOnly;
    const operatingProfile=allowSvdd&&!demoEnabled?confirmedOperatingProfile():null;
    if(allowSvdd&&!demoEnabled){assertPreflightForFit();if(JSON.stringify(st.calImage.operatingProfile)!==JSON.stringify(operatingProfile))throw Error('Messprofil-Freigabe veraltet. Änderungsliste erneut erstellen.');}
    if(!$('nvmAutoBackup').checked)throw Error('Original-NVM-Backup vor Programmierung ist Pflicht.');
    const allowPressureCorrection=allowSvdd&&(st.adapterKind==='ssp3'||(st.bridgeColdStart?.first===true&&bridgeColdStartVerified())||(st.adapterKind==='bridge'&&st.bridgeGenericRam&&st.bridgeUserNvm&&bridgeColdStartVerified()&&CAL.uncalibratedPressureBlank(st.nvmBackup)))&&st.iface==='plc'&&
     st.calStaged&&verificationComplete()&&st.calImage.activatePressureCorrection===true;
    if(allowPressureCorrection&&((initial[16]&3)!==0||(modified[16]&3)!==2))
     throw Error('DSP-Druckkorrektur: unzulässiger NVM-Übergang');
   if(st.adapterKind==='bridge'&&!st.bridgeUserNvm&&modified[CAL.SVDD_INDEX]!==initial[CAL.SVDD_INDEX])
    throw Error('Brückenspannung dauerhaft speichern wird derzeit nur mit SSP3 unterstützt.');
   if(tempOnly)tempCheck();else protectDevPtc(initial,modified,{allowSvdd,allowAlarmMask:alarmOnly||alarmIntegrated,allowPressureCorrection,operatingProfile,interfaceMode:st.iface,allowTimedOneWire:timedOneWire});
   const startup=CAL.oneWireStartupStatus(initial);
   const liveSsp3Calibration=!tempOnly&&!restoring&&!outputOnly&&!alarmOnly&&(st.coldStartAfeRestored||!psscRecoveryProven())&&
    ssp3CalibrationWithoutRestart(initial,modified,!!st.calImage.recoveryCombined);
   if(st.iface==='plc'&&startup.requiresCookie&&!psscRecoveryProven()&&!bridgeColdStartVerified()&&!liveSsp3Calibration)
    throw Error('1-Wire-Startschutz: Für diesen NVM-Plan fehlt der Kaltstartnachweis.');
   if(CAL.crc16(initial)!==initial[63]||CAL.crc16(modified)!==modified[63])throw Error('CRC16-Prüfung fehlgeschlagen');
   // Digital output is a preserve-only plan: prove the existing communication and AODO words are unchanged before writing.
   const digitalPreserved=!tempOnly&&!restoring&&!outputOnly&&!alarmOnly&&st.expertOutputPlan?.mode==='i2c'&&$('expertOutputMode').value==='i2c'&&(st.iface==='i2c'||(initial[17]&3)===2);
   if(digitalPreserved&&([17,22,57,58,59,60].some(i=>initial[i]!==modified[i])||((initial[16]^modified[16])&0x0ec0)!==0))throw Error('I²C-NVM-Schutz: bestehende Kommunikations-/AODO-Konfiguration muss unverändert bleiben.');
   // Repeat the target-voltage check immediately before any NVM write command.
   // A valid DSP fit alone is not proof of a correctly scaled AODO pin.
   if(!tempOnly&&!restoring&&!outputOnly&&!alarmOnly&&((modified[16]>>9)&7)>=1&&((modified[16]>>9)&7)<=3&&
      st.expertOutputPlan?.mode!=='onewire'&&!digitalPreserved){
    const out=CAL.analogOutputStatus(modified,
     Number($('psscS0').value),Number($('psscS1').value),
     Number($('psscVdd').value),st.calfit.outputLimit);
    if(!out.checked||!out.ok)throw Error('NVM-Schreibsperre: '+out.reason+
      '. Neue Ausgangsskalierung prüfen, kein Sensorprogrammieren.');
   }
   if(!tempOnly&&!restoring&&!outputOnly&&!alarmOnly&&st.calfit.stats.maxDigits>100){
    if(!devPtcFit())throw Error('Fitfehler zu gross (>100 Digits)');
    logging('DEV: Fitfehler >100 Digits als Hinweis; unabhängige DSP-Druck- und Temperaturprüfung bleibt verbindlich.');
   }
   if(!tempOnly&&!restoring&&!outputOnly&&!alarmOnly&&modified[30]!==(requestedNvmUserId()??initial[30]))
    throw Error('USER-ID wurde geändert. Änderungsliste erneut vorbereiten.');
   const allowDevTemperature=allowSvdd&&devPtcFit();
   const allowInternalConversion=allowSvdd&&CAL.conversionMatches(initial,modified,operatingProfile);
   if(!tempOnly&&!restoring&&!outputOnly&&!alarmOnly&&st.calfit?.orderT===0)CAL.assertPressureOnlyTemperatureUnchanged(initial,modified);
   const allowedNormal=new Set([16,22,CAL.SVDD_INDEX,...(allowDevTemperature||allowInternalConversion?[29]:[]),...(operatingProfile?CAL.PROFILE_WORDS:[]),28,30,31,32,33,34,...Array.from({length:16},(_,i)=>35+i),51,52,53,54,57,58,59,60,63,...(timedOneWire?[17,18]:[]),...(alarmIntegrated?[18,55,56,61,62]:[])]);
   const forbidden=st.calImage.changes.find(c=>tempOnly?![16,27,29,31,32,35,36,37,38,51,52,53,54,63].includes(c.index):restoring?(c.index<28||c.index>63):alarmOnly?![16,18,55,56,61,62,63].includes(c.index):outputOnly?![16,22,57,58,59,60,63,...(timedOneWire?[17,18]:[])].includes(c.index):!allowedNormal.has(c.index));
   if(forbidden)throw Error('Unzulässige NVM-Änderung: Wort '+forbidden.index+' (Adresse 0x'+h(forbidden.index*2)+')');
   if(alarmIntegrated){
    if(!(st.adapterKind==='ssp3'||st.bridgeUserNvm)||!ELMOS_ALARM_EDITOR.pendingForCalibration()||!$('nvmAutoBackup').checked)
     throw Error('Gemeinsamer Alarm-NVM-Plan nicht mehr bestätigt. Alarm-RAM erneut prüfen und Original sichern.');
    const alarm=st.alarmOnlyPlan;
    if(JSON.stringify(st.calImage.alarmSettings)!==JSON.stringify(alarm.settings))
     throw Error('Alarmkonfiguration wurde seit der NVM-Vorschau verändert.');
    const recalculated=ELMOS_ALARM_CONFIG.prepare(st.calImage.calibrationBeforeAlarm,alarm.settings,CAL.crc16);
    if(modified.some((w,i)=>w!==recalculated.after[i]))
     throw Error('Alarm-/Kalibrier-NVM-Abbild verändert. Neue Vorschau erforderlich.');
   }
   if(restoring){
    for(let i=0;i<28;i++)if(modified[i]!==initial[i])throw Error('Factory-/Bootbereich weicht beim Restore ab');
   }else if(alarmOnly){
    ELMOS_ALARM_CONFIG.validateDiff(initial,modified,CAL.crc16);
    if(initial[18]!==modified[18]&&((initial[18]^modified[18])&0xF000))
     throw Error('Alarm-Statusmaske darf Startfenster nicht verändern.');
   }else if(outputOnly||[22,57,58,59,60].some(i=>initial[i]!==modified[i])||timedOneWire||
      ((initial[16]^modified[16])&((7<<9)|(1<<6)|(1<<7)))!==0){
    if(!st.expertOutputPlan)throw Error('AODO-NVM-Änderung ohne geprüften Expertenvorschlag');
    const expected=CAL.prepareOutputConfig(initial,st.expertOutputPlan,outputOnly?st.outputOnlyPlan.limit:st.calfit.outputLimit,{interfaceMode:st.iface});
    for(const i of [16,22,57,58,59,60,...(timedOneWire?[17,18]:[])]){
     const ignoreMask=i===16?((alarmIntegrated?((1<<5)|(1<<8)):0)|(allowPressureCorrection?3:0)|(allowDevTemperature||allowInternalConversion?0x100c:operatingProfile?.temperatureEnable?12:0)):0;
      const mismatch=((modified[i]^expected[i])&~ignoreMask)!==0;
     if(mismatch)throw Error('Ausgangsregister entspricht nicht dem geprüften Vorschlag');
    }
   }
   // A standalone output edit must create its own archive record; it cannot
   // assume a guided calibration already started one. This is a prerequisite
   // and NEVER a reason to skip NVM/UID/CRC checks.
   nvmWriteFeedback('Archivprotokoll wird geprüft bzw. gestartet …');
   progress.update('Archiv und Backup werden vorbereitet');
   const archive=window.ELMOS_ARCHIVE;
   if(!archive?.begin||!archive?.event)throw Error('Archivmodul nicht geladen. Kein NVM-Schreibvorgang möglich.');
   if(!archive.active){
    try{await archive.begin((outputOnly||alarmOnly)?'output':'calibration');}
    catch(error){
     throw Error('Archivprotokoll konnte nicht gestartet werden: '+error.message+
      '. Bitte Archivordner und Schreibberechtigung in den Einstellungen kontrollieren.');
    }
   }
   if(!['calibration','output'].includes(archive.current?.type)||
      archive.current?.type!==((outputOnly||alarmOnly)?'output':'calibration')||
      archive.current?.chipUID!==id)
    throw Error('Das aktive Archivprotokoll gehört nicht zu diesem Sensor oder Vorgang. Bitte das falsche Protokoll zuerst abschliessen.');
   if(st.calImage?.before!==initial||st.calImage?.after!==modified)
    throw Error('Der vorbereitete NVM-Plan wurde beim Start des Archivs verändert. Kein NVM-Schreiben. Änderungsliste erneut prüfen.');
   if(!await archive.event('nvm_before',{uid:id,words:initial,plannedWords:modified,changes:st.calImage.changes,operation:restoring?'restore':outputOnly?'output':alarmOnly?'alarm':'calibration',supply:archiveVoltages(),calibrationReport:tempOnly?{temperatureOnly:true,points:tempProof.points,settings:tempProof.settings,verification:tempProof.readings}:!outputOnly&&!alarmOnly?report():null}))
    throw Error('Archivprotokoll konnte nicht geschrieben werden. NVM bleibt unverändert.');
   nvmWriteFeedback('Archivprotokoll bereit. Chip und NVM werden vor dem Schreiben erneut geprüft …');
   const saveOldNvm=$('nvmAutoBackup').checked;
   // Backup and export belong to this final explicitly confirmed action, not to the preview.
   // Without backup selection the original NVM remains in RAM only for readback/CRC safety.
   if(saveOldNvm){
    if(!expert.archiveCurrentNvm('Unmittelbar vor NVM-Programmierung'))throw Error('Backup konnte nicht lokal gespeichert werden. Kein NVM-Schreiben gestartet');
    expert.exportCurrent();
    ca('backupMsg','Altes NVM mit UID '+id+' lokal archiviert. JSON-Download gestartet.','success');
   }else{
    ca('backupMsg','Ohne Backup ausgewählt. Das alte NVM wurde zum sicheren Vergleich gelesen, aber nicht dauerhaft gesichert.','warn');
   }
   st.nvmDone=false;st.postBootProof=null;
   $('nvmRestartStatus').hidden=true;
   $('nvmRebootConfirm').checked=false;
   standardDisplayRange=null;
   st.nvmWorking=true;st.calTask=true;st.writing=true;st.ramWriteScope='nvm';stopLive();
   ca('nvmMsg','Sicherheitsprüfung läuft. USB-Verbindung nicht trennen, Versorgung stabil halten.','warn');
   nvmWriteFeedback('Chip-UID und bestehendes NVM werden vor dem Schreiben geprüft …');
   // Never start NVM commands while a previous ADC/DSP live read is still in flight.
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const version=await readReg(0x38),ser0=await readReg(0x50),ser1=await readReg(0x52);
   if(h(version,2)+h(ser1,2)+h(ser0,2)!==id)throw Error('Chip-UID hat sich seit der Vorschau geändert');
   const beforeBoot=await bootSnapshot();
   if(allowSvdd)await readNvmBridgeSupply(modified[CAL.SVDD_INDEX]);
   await ramGrant();
   const readOriginal=()=>readProgramNvmImage(i=>{progress.update('Original-NVM vor Schreiben prüfen',i+1,64);});
   let originalRead;
   try{originalRead=await readOriginal();}catch(error){
    if(!nvmSessionBetaSupported()||!writeCurrent()||!st.readerAlive||await readCalibrationUid()!==id)throw error;
    logging('NVM-Vorabprüfung: einmalige vollständige Lesewiederholung nach '+error.message);
    await nvmWaitIdle(18000);if(!writeCurrent()||await readCalibrationUid()!==id)throw error;
    originalRead=await readOriginal();
   }
   if(originalRead.some((v,i)=>v!==initial[i]))
    await diagnoseOriginalNvmMismatch(initial,modified,originalRead,progress);
   if(await readCalibrationUid()!==id)throw Error('Chip-UID nach NVM-Vorabprüfung geändert.');
   if(timedOneWire){
    const plannedRamInterface=st.regs[0x06];
    const actualRamInterface=await readReg(0x06);
    if(actualRamInterface!==plannedRamInterface||!timedOneWireReady(st.nvmBackup))
     throw Error('One-Wire-Schreibfreigabe oder aktives Schnittstellenregister hat sich seit der Vorschau geändert.');
   }
   const finalRecoveryBlock=psscNvmBlock(initial,tempOnly?tempCheck():modified,restoring,outputOnly,alarmOnly,!!st.calImage?.recoveryCombined);
   if(finalRecoveryBlock)throw Error(finalRecoveryBlock);
   if(tempOnly)tempCheck();else protectDevPtc(initial,modified,{allowSvdd,allowAlarmMask:alarmOnly||alarmIntegrated,allowPressureCorrection,operatingProfile,interfaceMode:st.iface,allowTimedOneWire:timedOneWire});
   for(let i=0;i<28;i++)if(modified[i]!==initial[i]&&(!tempOnly||![16,27].includes(i))&&(restoring||![16,...(timedOneWire?[17,18]:[]),...((alarmOnly||alarmIntegrated)?[18,22]:[22]),...(allowSvdd?[CAL.SVDD_INDEX]:[]),...(operatingProfile?CAL.PROFILE_WORDS:[])].includes(i)))throw Error('Boot-/Werksbereich verändert');
   if(liveSsp3Calibration){
    if(st.coldStartAfeRestored)await verifyRecoveredCalibrationProfile(modified);
    for(const [address,value] of activeCalibrationRamWords()){
     if(await readReg(address)!==value){
      st.calVerified=false;st.calImage=null;
      throw Error('DSP-RAM 0x'+h(address)+' stimmt nicht mit der geprüften Kalibrierung überein. DSP erneut prüfen.');
     }
    }
    if(st.calImage?.before!==initial||st.calImage?.after!==modified||
       !ssp3CalibrationWithoutRestart(initial,modified,st.calImage.recoveryCombined))
     throw Error('SSP3-Sitzung oder NVM-Plan hat sich verändert. Änderungen erneut prüfen.');
   }
   if(allowSvdd&&!demoEnabled){
     await verifyRecoveredCalibrationProfile(modified,!st.calImage.recoveryCombined&&!!st.expertOutputPlan);
     for(const [address,value] of activeCalibrationRamWords())if(await readReg(address)!==value){st.calVerified=false;st.calImage=null;throw Error('DSP-RAM verändert. DSP erneut prüfen.');}
    }
    if(allowPressureCorrection){
     if((await readReg(0x04)&3)!==2){st.calVerified=false;st.calImage=null;throw Error('DSP-Druckkorrektur im RAM nicht mehr aktiviert. DSP erneut prüfen.');}
     if(!liveSsp3Calibration){
      for(const [address,value] of activeCalibrationRamWords()){
       if(await readReg(address)!==value){st.calVerified=false;st.calImage=null;throw Error('DSP-RAM verändert. DSP erneut prüfen.');}
      }
     }
    }
    if(allowInternalConversion){
    if(await readReg(0x1e)!==modified[29]||((await readReg(4)^modified[16])&0x100c)!==0)throw Error('Interne Temperaturquelle seit DSP-Prüfung verändert.');
   }
   if(allowDevTemperature){
    const actualAfe2=await readReg(0x1E),actualAfe0=await readReg(0x1A),actualEn=await readReg(0x04);
    if(actualAfe2!==modified[29]||((actualAfe0^modified[27])&0x00f3)!==0||((actualEn^modified[16])&0x100c)!==0)
     throw Error('DEV Temperaturprofil im RAM stimmt nicht mit dem NVM-Plan überein. AFE und DSP erneut prüfen.');
    validateDevTemperatureConfiguration({source:selectedTemperatureSource(),afe0:actualAfe0,afe2:actualAfe2,cfgEn:actualEn},await bootSnapshot(),st.ptcHardware?.biasMode);
    if(selectedTemperatureSource()==='bridge'&&(await readReg(0x66)!==initial[11]||await readReg(0x68)!==initial[12]))throw Error('DEV: Werkstrimm im RAM wurde verändert. NVM-Schreiben gesperrt.');
   }
   if(tempOnly){
    tempCheck();if(JSON.stringify(await readCalibrationProfile())!==JSON.stringify(tempProof.profile))throw Error('Temperaturmessprofil verändert.');
    for(let i=0;i<CAL_REGS.length;i++)if(await readReg(CAL_REGS[i])!==modified[31+i])throw Error('Verifizierte DSP-RAM-Koeffizienten verändert.');
    if(await readCalibrationUid()!==id)throw Error('Temperatur-UID geändert.');
    if((await readReg(0x32))&0x0400)throw Error('DSP-Sättigung vor NVM-Schreiben.');
    if(tempProof.bridgeProbe||tempProof.plan.pressureProof?.some(p=>p.extended)){
     const rawS=await readFreshDevTemperature(0x2A,2),rawT=await readFreshDevTemperature(0x28,4),dsp=await readFreshDevTemperature(0x30,8);
     const probe=tempProof.bridgeProbe;
     if(probe){const t=await readFreshDevTemperature(0x2E,16),actualC=CAL.dspTemperatureCelsius(t.value),tc=P.sign16(await readReg(0x26));if(Math.abs(rawT.value-probe.rawAdcT)>35||Math.abs(tc-probe.adcTC)>100||!Number.isFinite(actualC)||Math.abs(actualC-tempProof.referenceC)>1||(t.status&0x0400)!==0||Math.abs(t.value)>=32767)throw Error('Temperatur seit DSP-Verifikation verändert. NVM bleibt gesperrt.');}
     const normT=CAL.fromQ(modified[32],12)*(probe?probe.effectiveAdcT:rawT.value)/32768+CAL.fromQ(modified[31],12);
     const proof=window.ELMOS_TEMPERATURE_ONLY.pressureSampleEvidence(modified,{adcS:rawS.value,dspS:dsp.value,statusDSP:dsp.status},CAL,normT,true);
     if(!proof.ok||normT< -1||normT>32767/32768||(rawT.status&0x0400)!==0)throw Error('Erweiterter Druckzwischenwert vor NVM-Schreiben nicht erneut bestätigt.');
     if(await readCalibrationUid()!==id)throw Error('Temperatur-UID geändert.');
    }
   }
   // Journal must be durable before ARM or the first persistent command.
   if((nvmSessionBetaSupported()||tempOnly)&&st.calImage.changes.length){
    persistNvmPending(id,{schema:1,uid:id,original:initial.slice(),target:modified.slice(),operation:restoring?'restore':outputOnly?'output':alarmOnly?'alarm':'calibration',at:new Date().toISOString(),beforeBoot:{...beforeBoot},archiveId:window.ELMOS_ARCHIVE?.current?.id||null,allowTimedOneWire:!!(!restoring&&!alarmOnly&&st.expertOutputPlan?.timedOneWire===true)});
    st.nvmPendingActive={port:writePort,session:writeSession,uid:id};
   }
   if(!tempOnly&&!restoring&&!outputOnly&&!alarmOnly)seriesIdReserved=reserveSeriesId(id,modified[30]);
   // Only USER region access is authorized; NEVER unlock factory calibration area.
   nvmWriteFeedback('Chip bestätigt, NVM-Schreibfreigabe wird angefordert …');
   if(st.adapterKind==='bridge'&&st.bridgeCalibrationNvm){
    const armCommand=i2cNvmSupported()?'I2C ARM HOST':(st.bridgeColdStart?.first===true&&bridgeColdStartVerified())?'NVM ARM FIRST':st.bridgeUserNvm?'NVM ARM HOST':
     (outputOnly?'NVM ARM OUTPUT':'NVM ARM CALIBRATION');
    const armReply=await exchange(armCommand,armCommand==='NVM ARM FIRST'?60000:2500);
    if(!/^# NVM [A-Z0-9 _-]*\bARMED\r?$/m.test(armReply)||(armCommand==='NVM ARM HOST'&&!/^# NVM HOST ARMED\r?$/m.test(armReply)))
     throw Error('NVM-Freigabe durch die USB-Bridge nicht bestätigt: '+armReply.slice(0,140));
   }
   for(const x of [0x98BD,0x25BF,0x36D8])await maintWrite(0x4E,x);
   const status=await readReg(0x46);if(!(status&8))throw Error('NVM User-Bereich nicht freigegeben (CM_STATUS.ep_en=0)');
   const order=index=>timedOneWire&&index===17?62.5:index;
   const changes=st.calImage.changes.slice().sort((a,b)=>order(a.index)-order(b.index));
   nvmWriteFeedback('NVM-Programmierung beginnt: '+changes.length+' geänderte Wörter …','progress',0,changes.length);
   let done=0;for(const c of changes){
    if(!writeCurrent())throw Error('Sensor-/USB-Sitzung vor NVM-Wort geändert.');
    if(c.index<16||c.index>63)throw Error('Werksbereich gesperrt');
    await maintWrite(0x4A,c.to);chipProgrammingStarted=true;await maintWrite(0x4E,0xA300|c.address);
    const flags=await nvmWaitIdle(18000);if(flags&(1<<6))throw Error('CM_STATUS.crc_error während NVM-Programmierung');
    let chk=await nvmReadWord(c.address);
    if(chk!==c.to&&nvmSessionBetaSupported()){
     if(await readCalibrationUid()!==id)throw Error('UID bei NVM-Wortkontrolle geändert.');
     chk=await nvmReadWord(c.address);
     if(await readCalibrationUid()!==id)throw Error('UID nach NVM-Wortkontrolle geändert.');
     logging('NVM-Wort '+c.index+': einmalige lesende Kontrollwiederholung, kein erneutes Schreiben.');
    }
    if(chk!==c.to)throw Error(`NVM-Verify 0x${h(c.address)}: Ist 0x${h(chk,2)} Soll 0x${h(c.to,2)}`);
    done++;progress.update('NVM wird geschrieben und geprüft',done,changes.length);
    nvmWriteFeedback('Geschrieben und verifiziert: '+done+'/'+changes.length+' Wörter','progress',done,changes.length);
    $('nvmProgress').textContent=`Geschrieben und verifiziert ${done}/${changes.length}`;
   }
   await maintWrite(0x4E,0x0000);
   await maintWrite(0x4E,0x8800);await nvmWaitIdle(15000);
   nvmWriteFeedback('Alle 64 NVM-Wörter werden zurückgelesen und geprüft …','progress',0,64);
   let after=await readProgramNvmImage(i=>{
    progress.update('NVM wird rückgelesen',i+1,64);
    nvmWriteFeedback('NVM-Rücklesung und Kontrolle: '+(i+1)+'/64','progress',i+1,64);
   });
   if(nvmSessionBetaSupported()&&after.some((x,i)=>x!==modified[i])){
    if(await readCalibrationUid()!==id)throw Error('UID bei Abschlusskontrolle geändert.');
    nvmWriteFeedback('Abweichung bei Abschlusskontrolle: einmalige vollständige Kontrolllesung, kein erneutes Schreiben.');
    after=await readProgramNvmImage(i=>progress.update('NVM-Kontrolllesung',i+1,64));
    if(await readCalibrationUid()!==id)throw Error('UID nach Abschlusskontrolle geändert.');
   }
   if(after.some((x,i)=>x!==modified[i])){
    const mismatches=after.flatMap((v,i)=>v===modified[i]?[]:[nvmWordMismatch(i,modified[i],v)]);
    const error=Error('Abschliessende NVM-Rücklesung: '+mismatches.slice(0,3).map(d=>nvmMismatchText(d)).join('; ')+(mismatches.length>3?' (+'+(mismatches.length-3)+' weitere)':'')+'. Nächster Schritt: Diagnose und Original-Backup sichern; keinen Neustart und keinen erneuten Schreibversuch auslösen, bis der NVM-Zustand geklärt ist.');
    error.nvmDiagnosis={kind:'post_write_mismatch',mismatches,crcValid:CAL.crc16(after)===after[63]&&CAL.crc8(after)===(after[15]>>>8)};
    throw error;
   }
   if(CAL.crc16(after)!==after[63]||CAL.crc8(after)!==(after[15]>>>8))throw Error('Abschliessende NVM-CRC8/CRC16-Prüfung fehlgeschlagen');
   if(await readCalibrationUid()!==id)throw Error('Chip-UID nach NVM-Programmierung geändert.');
   const cm=await readReg(0x46);if(cm&(1<<6))throw Error('Chip meldet CM CRC Fehler');
   if(!sameBoot(beforeBoot,await bootSnapshot()))throw Error('Bootregister nach Programmierung abweichend');
   if((nvmSessionBetaSupported()||tempOnly)&&nvmPendingWrite(id)){try{persistNvmPending(id,null);}catch(e){logging('NVM vollständig verifiziert, Journalabschluss fehlgeschlagen: '+e.message);}}
   const verifiedOutputLimit=outputOnly?st.outputOnlyPlan?.limit:st.calfit?.outputLimit;
   st.nvmDone=true;st.calibrationRamWorkspace=null;st.temperatureBaseline=null;st.nvmBackup=after;st.nvmBackupVerified=true;
   // Display only: do not grant NVM write permission or change the backup proof.
   st.liveUserIdProof={port:st.port,session:st.sessionIndex,uid:id,value:after[30]};
   renderLiveUserId();
    if(!restoring&&!outputOnly&&!alarmOnly){lsSet(checkpointKey(id),'');st.calibrationPreflight=null;retireCalibrationRecovery(id,'nvm-verified');}
   if(!tempOnly&&!restoring&&!outputOnly&&!alarmOnly&&st.calfit&&saveCalibrationDisplayProfile(after,id))
    logging('Druckeinheit und Messbereich lokal mit Chip-UID/NVM-CRC gespeichert (nicht im Sensor).');
   if(tempOnly){const savedProfile=storedDisplayProfile(id);if(savedProfile?.crc===initial[63])lsSet(displayProfileKey(id),JSON.stringify({...savedProfile,crc:after[63],nvmWords:after.slice()}));}
   if(outputOnly||alarmOnly)carryCalibrationDisplayProfile(initial,after,id);
   if(restoring)sensorDisplayRange=null;
   st.programmedSnapshot={session:st.sessionIndex, data:{
    at:new Date().toISOString(),uid:id,
    nvm:{words:after.slice(),crc8Validated:CAL.crc8(after)===(after[15]>>>8),crc16Validated:true},
    configuredUserId:'0x'+h(after[30],2),supply:archiveVoltages()
   }};
   let completeExportSaved=false;
   try{
    const archiveEventSaved=await window.ELMOS_ARCHIVE?.event('nvm_after',{
     uid:id,words:after,crc16:after[63],verified:true,
     operation:restoring?'restore':outputOnly?'output':alarmOnly?'alarm':'calibration'
    });
    completeExportSaved=!!archiveEventSaved&&!restoring&&!outputOnly&&!alarmOnly;
   }catch(archiveError){
    logging('KRITISCH: NVM erfolgreich geschrieben, Archiv-/Komplett-Export fehlgeschlagen: '+archiveError.message);
    ca('backupMsg','Sensor-NVM erfolgreich verifiziert, aber die vollständige Abgleichdatei konnte nicht gespeichert werden! Archivordner prüfen und Protokoll abschliessen.','error');
   }
   if(timedOneWire)st.expertOutputPlan=null;
   st.calImage=null;st.restorePlan=null;st.outputOnlyPlan=null;st.alarmOnlyPlan=null;st.alarmCalibrationSkipped=true;if(saveOldNvm)expert.afterNvmScan();const previousProgram=readTemperatureRecord('profile',id)||storedProgrammedNvm();
   const carryTemperatureBasis=!restoring&&CAL.programmedTemperatureProfileMatches(
    previousProgram,id,Object.fromEntries([[31,0x6C],[32,0x6E],[51,0x94],[52,0x96],[53,0x98],[54,0x9A]]
     .map(([word,address])=>[address,after[word]])));
   const temperatureBasis=tempOnly||!restoring&&!outputOnly&&!alarmOnly&&st.calfit?.orderT>0?
    'an0203-celsius-v1':carryTemperatureBasis?'an0203-celsius-v1':null;
   const outputTarget=$('expertOutputMode').value!=='i2c'&&!restoring&&!alarmOnly&&!CAL.aodoPinBlocked(after)&&Number.isInteger(verifiedOutputLimit)&&((after[16]>>9)&7)>=1&&((after[16]>>9)&7)<=3?
    {s0:Number($('psscS0').value),s1:Number($('psscS1').value),
     vdd:Number($('psscVdd').value),limit:verifiedOutputLimit}:null;
   lsSet('elmos8-last-program',JSON.stringify({
    id,words:after,ts:new Date().toISOString(),restore:restoring,calibration:!restoring&&!outputOnly&&!alarmOnly,temperatureBasis,outputTarget
   }));
   // Save the actual selected output only after complete verified NVM readback.
   if(!demoEnabled&&!restoring&&!alarmOnly&&!tempOnly){
    const mode=$('expertOutputMode').value;
    if(['1','2','3','4','5','onewire','i2c'].includes(mode))lsSet('elmos-output-choice-v1:'+id,JSON.stringify({uid:id,mode,words:after.slice()}));
   }
   // Record the temperature basis separately for every confirmed UID.
   const temperatureRecord={id,words:after,restore:restoring,temperatureBasis};
   writeTemperatureRecord('profile',id,temperatureRecord);
   if(restoring)writeTemperatureRecord('reference',id,null);
   else if(!outputOnly&&!alarmOnly){
    const reference=validInternalReference(pendingTemperatureReference,id,after[29],after[16])?pendingTemperatureReference:null;
    if(tempOnly||reference||temperatureFitOrder>0)writeTemperatureRecord('reference',id,tempOnly?null:reference);
    if(reference)logging('SSC-Temperaturreferenz gespeichert: '+reference.temperature.toFixed(1)+' °C bei '+reference.channel+' '+reference.adc+' · UID '+id);
    else if(temperatureFitOrder===0)logging('SSC-Temperatur: keine gültige interne Einpunktreferenz vorhanden. Quelle/ADC_T prüfen.');
   }
   ca('nvmMsg',restoring?'Backup-Wiederherstellung abgeschlossen, NVM rückgelesen und CRC16 bestätigt. Sensor neu starten und erneut prüfen.':outputOnly?'AODO-Ausgangseinstellungen dauerhaft gespeichert, NVM rückgelesen und CRC16 bestätigt. Sensor neu starten und Ausgabefunktion prüfen.':alarmOnly?'Alarm-/EOC- und Fehlerregister dauerhaft gespeichert und 64/64 NVM-Wörter verifiziert. Sensor neu starten, Alarmschwellen elektrisch prüfen.':(st.adapterKind==='ssp3'&&!demoEnabled?'NVM gespeichert und vollständig verifiziert. Elektrischen Ausgang im normalen Betriebsmodus vor Freigabe extern messen.':'NVM-Programmierung und vollständiges Rücklesen/CRC16 erfolgreich. Sensor neu starten und Schnittstelle erneut prüfen.'),'success');
   if(!restoring&&!outputOnly&&!alarmOnly&&completeExportSaved)
    ca('backupMsg','Vollständiger Abgleich inklusive Original-NVM, programmiertem NVM und Messdaten als JSON im Archivordner gespeichert.','success');
   nvmWriteFeedback('NVM erfolgreich programmiert, 64/64 Wörter geprüft.'+
    (!restoring&&!outputOnly&&!alarmOnly?
     completeExportSaved?' Komplette Abgleichdatei im Archivordner gespeichert.':' WARNUNG: Komplette Abgleichdatei nicht bestätigt, Archiv prüfen.':'')+
    (st.adapterKind==='ssp3'&&!demoEnabled&&!restoring&&!outputOnly&&!alarmOnly?' Elektrischen Ausgang im normalen Betriebsmodus vor Freigabe extern messen.':' Sensor neu starten und Ausgang messen.'),completeExportSaved||restoring||outputOnly||alarmOnly?'success':'warn');
   return {verified:true,archiveWarning:!restoring&&!outputOnly&&!alarmOnly&&!completeExportSaved};
  }catch(e){
   if(seriesIdReserved&&!chipProgrammingStarted){try{releaseSeriesId(writeUid);}catch(err){logging('Serien-ID: '+err.message);}}
   try{await window.ELMOS_ARCHIVE?.event('error',{stage:'nvm_program',programmingStarted:chipProgrammingStarted,message:e.message,nvmDiagnosis:e.nvmDiagnosis||null})}catch(_){}
   const suffix=chipProgrammingStarted?
    ' Schreibversuch bereits begonnen: Chip nicht unkontrolliert neu starten! Backup und Diagnose sichern.':
    ' Es wurden keine NVM-Schreibbefehle gestartet.';
   ca('nvmMsg','NVM-Vorgang fehlgeschlagen: '+e.message+'.'+suffix,'error');
   nvmWriteFeedback('NVM nicht erfolgreich gespeichert: '+e.message+'.'+suffix,'error');
   logging('NVM FEHLER: '+e.message);
   if(nvmPendingWrite(writeUid)){st.calImage=null;st.manualLivePause=true;stabilityReconnectHold=true;cancelAutoReconnect();}
  }
  finally{
   // A failed RAM-lock command must not leave the UI permanently in "busy" state.
   try{
    if(st.calTask&&writeCurrent()){
     try{await maintWrite(0x4E,0x0000)}catch(e){logging('NVM-Zugriffssperre: '+e.message)}
     if(st.adapterKind==='bridge'&&st.bridgeCalibrationNvm){
      try{const reply=await exchange('NVM DISARM');if(!/^# NVM DISARMED\r?$/m.test(reply))throw Error('DISARM nicht bestätigt');}catch(e){logging('USB-Bridge-Schreibsperre: '+e.message);if(nvmSessionBetaSupported()||tempOnly){st.nvmArmUnsafePort=st.port;st.manualLivePause=true;st.bridgeColdStart=null;st.programmerConfirmed=false;stabilityReconnectHold=true;cancelAutoReconnect();show('connMsg','NVM-Sperre nicht bestätigt. Keine weiteren Befehle; NVM-Zustand vor einem Sensorneustart klären.','error');}}
     }
     await ramLock()
    }
   }finally{
    st.nvmPendingActive=null;st.ramWriteScope=null;st.nvmWorking=false;st.calTask=false;st.writing=false;
    renderStatus();
    // NVM programming intentionally pauses live measurement. Restart only AFTER
    // every maintenance flag was cleared; respect an explicit user pause.
    if(!st.manualLivePause&&st.port&&st.chip&&!st.closing){
     startLive();
     logging('Live-Messung nach NVM-Vorgang automatisch wieder gestartet');
    }
   }
  }
 }
 async function postBootCheck(automatic=false){
  if(nvmPendingWrite(st.uid?.hex))throw Error('NVM-Schreibzustand ungeklärt: kein automatischer oder manueller Neustart über die Abschlussprüfung.');
  return withProgress('NVM nach Neustart wird geprüft',()=>postBootCheckOperation(automatic),true);
 }
 async function postBootCheckOperation(automatic){
  if(st.closing||st.calTask||st.writing||st.nvmWorking)return;
  let checkingBoot=false;
  st.postBootProof=null;
  const reportBootCheck=(text,type)=>{
   $('nvmRestartStatus').hidden=false;
   show('nvmRestartStatus',text,type);
  };
  try{
   if(!st.chip||!st.port)throw Error('Erneut mit dem Sensor verbinden');
   if(automatic){
    if(!st.nvmDone||!(st.sensorPowerEnabled||demoEnabled))throw Error('Lastschaltersteuerung und erfolgreiches NVM-Schreiben erforderlich');
   }else if(!$('nvmRebootConfirm').checked){
    throw Error('Bitte den manuellen Neustart bestätigen');
   }
   const saved=lsGet('elmos8-last-program');
   if(!saved)throw Error('Kein erfolgreiches früheres NVM-Programmierprotokoll im Browser');
   const expected=JSON.parse(saved);
   if(!expected.words||expected.words.length!==64)throw Error('Vorheriges NVM-Backup ungültig');

   let recoveredAfterBoot=false;
   checkingBoot=true;
   st.calTask=true;
   stopLive();
   reportBootCheck(automatic?'Sensor wird neu gestartet und NVM wird geprüft …':'NVM nach Neustart wird geprüft …','warn');
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    if(automatic){
     await expert.identify();
     if(st.uid?.hex!==expected.id)throw Error('Anderer Chip angeschlossen');
     if(demoEnabled)demoPort.reboot();
     else if(i2cNvmSupported()){
      st.bridgeColdStart=null;st.bridgeV2BlankStart=null;st.bridgeV2I2cStart=null;
      const reply=await exchange('I2C COLD START',6000);
      if(!i2cColdStartReply(reply))throw Error('Sensor antwortet nach dem Kaltstart nicht direkt über I²C');
      st.measurementPeriod=await readReg(0x0E);
     }else if(st.adapterKind==='bridge'&&st.bridgeCalibrationNvm){
      st.bridgeColdStart=null;st.bridgeV2BlankStart=null;st.bridgeV2I2cStart=null;
      if(st.iface==='plc'&&st.bridgeBoard==='ESP32-C3 SuperMini')
       await exchange('PLC_BAUD '+($('plcBaud').value==='25000'?25000:100000));
      try{recoveredAfterBoot=await bridgeAccess({power:true})}
      catch(e){
       if(!e.message.includes('PLC_NO_VALID_FRAME'))throw e;
       recoveredAfterBoot=await bridgeAccess({power:true,recover:true});
      }
     }else await bridgeAccess({power:true});
    }else if(demoEnabled)demoPort.reboot();
    await expert.identify();
    if(st.uid?.hex!==expected.id)throw Error('Anderer Chip angeschlossen');
   }finally{st.calTask=false}

   // A temporary serial/PLC read error does not justify another cold start
   // or another programming operation. Restart the *entire* read-only scan
   // with fresh identity, all 64 words, both CRCs and control reads.
   const bootPort=st.port,bootSession=st.sessionIndex;
   const sameBootSession=()=>st.port===bootPort&&st.sessionIndex===bootSession&&st.uid?.hex===expected.id&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost&&!nvmPendingWrite(expected.id);
   let readOK=false,scanError='';
   for(let attempt=1;attempt<=3;attempt++){
    if(!sameBootSession())throw Error('Sensor oder Sitzung geändert. Keine weitere automatische NVM-Lesung.');
    reportBootCheck('NVM nach Neustart lesen und prüfen · Versuch '+attempt+'/3 …','warn');
    scanError='';
    readOK=await nvmScan({postBoot:true,onError:detail=>{scanError=detail;}});
    if(readOK)break;
    debugAppend('events',{kind:'postBootReadFailure',attempt,uid:expected.id,error:scanError});
    // Retry only transient communication errors, never actual NVM CRC
    // mismatch, conflicting images, changing identity or other safety gates.
    const transient=/antwortet nicht auf|PLC_NO_VALID_FRAME|PLC_BAD_CRC|CRC8-Prüfung fehlgeschlagen bei Register|NVM-Controller reagiert nicht|Timeout/i.test(scanError);
    if(!transient||attempt===3||!sameBootSession())break;
    reportBootCheck('NVM-Lesung unterbrochen: '+scanError+' · vollständige Lesung wird ohne Neustart wiederholt.','warn');
    await sleep(300);
   }
   st.calTask=true;
   renderStatus();
   if(!readOK)throw Error('NVM nach Neustart nicht bestätigt: '+(scanError||'Lesung fehlgeschlagen')+'. Kein erneutes NVM-Schreiben ausgelöst.');
   if(st.nvmBackup.some((word,index)=>expected.words[index]!==word))
    throw Error('NVM nach Neustart weicht vom programmierten Abbild ab (CRC16 erwartet '+h(expected.words[63],2)+', gelesen '+h(st.nvmBackup[63],2)+').');
   if(expected.outputTarget){
    const {s0,s1,vdd,limit}=expected.outputTarget;
    const out=CAL.analogOutputStatus(st.nvmBackup,s0,s1,vdd,limit);
    if(!out.checked||!out.ok)throw Error('AODO stimmt nach Neustart nicht mit dem gespeicherten Spannungsziel überein: '+out.reason);
   }
   const boot=await bootSnapshot();
   const startupAccess=st.iface==='plc'&&(automatic||psscRecoveryProven()||bridgeColdStartVerified());
   const psscRecovery=recoveredAfterBoot||st.psscRamRecovery;
   const r5=st.bridgeR5Access;
   const r5Handoff=!!(r5&&r5.port===st.port&&r5.session===st.sessionIndex&&r5.address===st.plcAddress);
   for(const [index,addr] of [[16,4],[17,6],[18,8],[19,10],[20,12],[22,16]]){
    const matches=addr===6&&st.iface==='i2c'?
     CAL.i2cBootRegisterMatches(st.nvmBackup,boot[addr]):
     st.iface==='plc'&&(addr===6||addr===10)?
      (nvmSessionBetaSupported()?window.ELMOS_NVM_SESSION.communicationMatches(CAL,st.nvmBackup,boot[addr],addr,{startupAccess,psscRecovery,r5Handoff}):CAL.oneWireBootRegisterMatches(st.nvmBackup,boot[addr],addr,{startupAccess,psscRecovery,r5Handoff})):
      boot[addr]===st.nvmBackup[index];
    if(!matches)throw Error('RAM-Bootregister 0x'+h(addr)+' weicht vom NVM-Backup ab');
   }
   const actualSvdd=bridgeSupplyCode(await readReg(R_BRIDGE));
   if(actualSvdd!==bridgeSupplyCode(expected.words[CAL.SVDD_INDEX]))
    throw Error('Brückenspannung im RAM stimmt nach dem Neustart nicht mit dem NVM überein');
   if(((await readReg(R_AFE))^expected.words[28])&0x1000)throw Error('Brückenpolarität im RAM stimmt nach Neustart nicht mit dem NVM überein');
   if(!demoEnabled&&expected.calibration===true){
    const profileAfter=await readCalibrationProfile();for(const [addr,index] of CAL.PROFILE_REGS)if(profileAfter[addr]!==expected.words[index])throw Error('Messprofil nach Neustart weicht ab: RAM 0x'+h(addr));
    const coeffAfter=await readRegisterList(CAL_REGS);for(let i=0;i<CAL_REGS.length;i++)if(coeffAfter[i]!==expected.words[31+i])throw Error('DSP-Koeffizient nach Neustart weicht ab: RAM 0x'+h(CAL_REGS[i]));
   }
   await readADC();
   if(automatic&&st.adapterKind==='bridge'&&st.bridgeCalibrationNvm)st.bridgeColdStart={port:st.port,session:st.sessionIndex,uid:expected.id,iface:st.iface};
   const success='NVM nach Neustart vollständig rückgelesen. Chip-ID, CRC8, CRC16, Bootregister und Brückenspannung stimmen.';
   await window.ELMOS_ARCHIVE?.event('post_boot_verified',{uid:st.uid?.hex,nvm:st.nvmBackup?.slice(),boot,svddCode:actualSvdd});
   reportBootCheck(success,'success');
   ca('nvmMsg',success,'success');
   st.nvmDone=true;
   st.postBootProof={port:st.port,session:st.sessionIndex,uid:expected.id};
   try{completeSeriesId(expected);}catch(e){logging('Serien-ID nicht weitergezählt: '+e.message);const status=$('seriesIdStatus');if(status)status.textContent=e.message;}
   return true;
  }catch(e){try{await window.ELMOS_ARCHIVE?.event('error',{stage:'post_boot_check',message:e.message})}catch(_){}
   reportBootCheck('Neustartprüfung fehlgeschlagen. '+e.message,'error');
  }finally{
   if(checkingBoot){
    st.calTask=false;
    renderStatus();
    if(st.chip&&!st.manualLivePause)startLive();
   }
  }
 }

 function syncPointNames(){
  for(const kind of ['lo','hi']){
   if(st.points[kind])st.points[kind].name=pointName(kind);
   const stored=st.calpoints.find(p=>p.kind===kind);
   if(stored)stored.name=pointName(kind)
  }
  refreshUnitLabels()
 }
 $('calUnit').addEventListener('change',()=>{
  const next=$('calUnit').value;
  if(next==='%'&&!st.points.lo&&!st.points.hi&&Number($('pmin').value)===0&&Number($('pmax').value)===10){$('pmax').value='100';$('pointLoName').value='0 %';$('pointHiName').value='100 %'}
  handleReferenceChange()
 });
 $('calUnitOther').addEventListener('change',handleReferenceChange);

 // Default independent DSP verification threshold: 0.2% of the selected full-scale range.
 // The existing safety gate still reads the absolute-unit tolerance from calVerifyTolerance.
 // Once the operator edits it, never overwrite their choice automatically.
 const verifyToleranceField=$('calVerifyTolerance');
 function applyDefaultVerificationTolerance(){
  if(!verifyToleranceField||verifyToleranceField.dataset.userOverride==='1')return;
  const lo=Number($('pmin').value),hi=Number($('pmax').value);
  if(!Number.isFinite(lo)||!Number.isFinite(hi)||hi<=lo)return;
  const absolute=(hi-lo)*0.002;
  verifyToleranceField.value=String(Number(absolute.toPrecision(10)));
  verifyToleranceField.title='0.2% of full scale (editable)';
 }
 verifyToleranceField?.addEventListener('input',()=>{verifyToleranceField.dataset.userOverride='1'});
 for(const id of ['calUnit','calUnitOther','pmin','pmax'])
  $(id)?.addEventListener('change',applyDefaultVerificationTolerance);
 applyDefaultVerificationTolerance();

 for(const id of ['pmin','pmax'])$(id).addEventListener('change',handleReferenceChange);
 for(const id of ['pointLoName','pointHiName'])$(id).addEventListener('change',()=>{$(id).dataset.userEdited='1';syncPointNames()});
 let acceptedTemperatureSource=$('calTempSource').value;
 let temperatureSwitchBusy=false;
 async function restoreTemperatureRam(){
  const baseline=st.temperatureBaseline;
  if(!baseline||baseline.port!==st.port||baseline.session!==st.sessionIndex||baseline.uid!==st.uid?.hex)return;
  if(!hasCurrentNvmBackup()||!CAL.sameNvmImage(baseline.nvm,st.nvmBackup))throw Error('NVM hat sich geändert. Keine alte RAM-Konfiguration automatisch wiederherstellen.');
  const resume=st.live&&!st.manualLivePause;stopLive();st.calTask=true;st.writing=true;st.ramWriteScope='dev-temperature';st.temperatureRestoring=true;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(await readCalibrationUid()!==baseline.uid)throw Error('Sensor gewechselt.');
   const target={...baseline.registers};
   // Preserve unrelated pressure, output and communication config bits.
   for(const [addr,mask] of [[0x1A,0x00f0],[0x1E,0x0fff],[4,0x100c]])target[addr]=((await readReg(addr))&~mask)|(baseline.registers[addr]&mask);
   st.devTemperatureWrite=target;await ramGrant();
   for(const addr of [0x1A,0x1E,...CAL_REGS,4]){
    if(st.port!==baseline.port||st.sessionIndex!==baseline.session)throw Error('Sensorverbindung geändert.');
    const value=target[addr];if(await readReg(addr)!==value)await maintWrite(addr,value);
    if(await readReg(addr)!==value)throw Error('RAM-Rücklesen fehlgeschlagen: 0x'+h(addr));
    st.regs[addr]=value;
   }
   st.boot=await bootSnapshot();st.afe0=target[26];st.temperatureBaseline=null;st.ptcHardware=null;st.calibrationPreflight=null;
   logging('Temperaturquelle gewechselt: ursprüngliche RAM-Temperatur-/DSP-Konfiguration bestätigt. Kein NVM-Schreiben.');
  }catch(e){markSensorUnavailable('Temperatur-RAM-Rücksetzung nicht bestätigt: '+e.message);throw e;}
  finally{try{await ramLock();}finally{st.devTemperatureWrite=null;st.temperatureRestoring=false;st.ramWriteScope=null;st.calTask=false;st.writing=false;renderStatus();if(resume&&st.chip&&!st.closing)startLive();}}
 }
 $('calTempSource').addEventListener('change',async event=>{
  const select=$('calTempSource'),wanted=select.value,previous=acceptedTemperatureSource;
  if(wanted===previous)return;
  event.stopImmediatePropagation();
  if(temperatureSwitchBusy||st.calTask||st.writing||st.nvmWorking||st.closing){select.value=previous;return;}
  const hasPoints=st.calpoints.length>0||st.calStaged;
  if(hasPoints&&!window.confirm('Temperaturmessquelle ändern? Bisherige Messpunkte und DSP-Prüfung werden verworfen.')){select.value=previous;return;}
  temperatureSwitchBusy=true;select.disabled=true;
  try{
   if(demoEnabled&&demoPort.ptcConfigured()){demoPort.clearPtcProfile();for(const addr of [4,0x1A,0x1E])st.regs[addr]=await readReg(addr);st.afe0=st.regs[0x1A];}
   else if(st.temperatureBaseline&&st.chip)await restoreTemperatureRam();
   st.ptcHardware=null;st.calibrationPreflight=null;
   if(hasPoints){erasePoints();if(st.uid?.hex)lsSet(checkpointKey(st.uid.hex),'');}
   acceptedTemperatureSource=wanted;
   st.trend=[];st.history=[];
   invalidateCalculation('Temperaturmessquelle geändert. AFE im nächsten Schritt einstellen; USB bleibt verbunden.');
   renderCalibrationPlan();window.ELMOS_PTC_DEV_UI?.sourceChanged?.();window.ELMOS_GUIDED?.temperatureSourceChanged?.();renderStatus();
  }catch(e){select.value=previous;show('calFitMsg',e.message,'error');window.ELMOS_PTC_DEV_UI?.refresh?.();}
  finally{select.disabled=false;temperatureSwitchBusy=false;}
 },true);
 function alignTk0Ui(){
  const active=['tk0','fixed-tke'].includes($('calFitMode').value);
  $('calTkeFields').hidden=$('calFitMode').value!=='fixed-tke';
  for(const id of ['calSOrder','calTOrder']){
   for(const option of $(id).options)option.disabled=active&&option.value!=='1';
  }
  if(active){$('calSOrder').value='1';$('calTOrder').value='1'}
 }
 for(const id of ['calSOrder','calTOrder','calFitMode'])$(id).addEventListener('change',()=>{
  if(id==='calFitMode')alignTk0Ui();
  $('calTempFallback').hidden=true;
  invalidateCalculation('Polynomordnung verändert. Neu berechnen und anschliessend neu ins RAM übertragen.');
 });

 alignTk0Ui();
 $('calTkeUnit').dataset.previous=$('calTkeUnit').value;
 $('calTkeValue').dataset.accepted=$('calTkeValue').value;
 $('calTkeValue').addEventListener('change',()=>{
  const input=$('calTkeValue');
  if(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.nvmDone){input.value=input.dataset.accepted||'';return;}
  input.dataset.accepted=input.value;
  if($('calFitMode').value!=='fixed-tke')return;
  invalidateCalculation('TK E geändert. Messpunkte bleiben erhalten. DSP neu berechnen, RAM rücklesen und erneut nachprüfen.');
  window.ELMOS_GUIDED?.onProductTkeChanged?.();
  if(!demoEnabled&&st.calpoints.length&&activePreflight()&&Number.isFinite(currentProductTke())){
   try{const guided=window.ELMOS_GUIDED?.isOpen?.()?window.ELMOS_GUIDED.recoveryState():null;saveCalibrationCheckpoint(guided?{...guided,stage:5}:null);}catch(error){show('calFitMsg','TK E nicht gesichert: '+error.message,'error');}
  }
 });
 $('calTkeUnit').addEventListener('change',()=>{
  const unit=$('calTkeUnit'),input=$('calTkeValue'),previous=unit.dataset.previous||'%/K';
  if(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.nvmDone){unit.value=previous;return;}
  try{
   if(input.value.trim()!=='')setProductTke(CAL.tkeToPercent(input.value,previous),unit.value);
   else unit.dataset.previous=unit.value;
   window.ELMOS_GUIDED?.onProductTkeChanged?.();
  }catch(error){unit.value=previous;show('calFitMsg',error.message,'error');}
 });
 function updateDSPOutputLimit(){
  const limit=Number($('calDspLimit').value);
  $('calDspLimitHint').textContent=Number.isInteger(limit)&&limit>=1000&&limit<=32000?
   'DSP-Ziel: −'+fmt(limit)+' bis +'+fmt(limit)+' Digits. Bis zur positiven 16-Bit-Grenze bleiben '+fmt(32767-limit)+' Digits Reserve. Die Skalierung gilt für Berechnung, Live-Anzeige und DSP-Prüfung.':
   'DSP-Endwert ungültig. Ganze Zahl zwischen 1’000 und 32’000 Digits eingeben.';
  draw();
 }
 $('calDspLimit').addEventListener('change',()=>{
  shownDspRiskWarnings.clear();
  $('calDspProposal').hidden=true;
  if(st.calfit)invalidateCalculation('DSP-Endwert geändert. Koeffizienten neu berechnen und erneut ins RAM übertragen.');
  updateDSPOutputLimit();renderDSPLive()
 });
 $('calDspLimit').addEventListener('input',()=>{$('calDspProposal').hidden=true;$('calDspLimit').dataset.userEdited='1';updateDSPOutputLimit();});
 $('dspRiskDismiss').addEventListener('click',()=>$('dspRiskDialog').close());
 $('dspRiskApplyLimit').addEventListener('click',()=>{
  if(st.calTask||st.writing||st.nvmWorking||window.ELMOS_GUIDED?.hasPendingOperation?.())return;
  const proposed=Number($('dspRiskApplyLimit').dataset.suggestedLimit);
  if(!dspRiskContextMatches(dspRiskProposalContext)){
   $('dspRiskDialog').close();show('calFitMsg','DSP-Vorschlag nicht mehr aktuell. Bitte neu berechnen.','warn');return;
  }
  $('dspRiskDialog').close();
  dspRiskProposalContext=null;
  applySuggestedDspLimit(proposed);
 });
 $('calDspProposalApply').addEventListener('click',()=>{
  if(st.calTask||st.writing||st.nvmWorking||window.ELMOS_GUIDED?.hasPendingOperation?.()||$('calDspProposal').hidden)return;
  applySuggestedDspLimit(Number($('calDspProposal').dataset.suggestedLimit));
 });
 updateDSPOutputLimit();
 fillIntermediateReferences();refreshUnitLabels();
 renderDSPLive();
 // Config-Vorlagen: strikt auf chipunabhängige Zielwerte begrenzt, niemals NVM/Bootdaten.
 let selectedConfig=null;
 function profileSummary(){
  const proposed=st.profilePendingAFE,box=$('configAfePending');
  box.hidden=!proposed;
  if(proposed){
   $('configAfeSummary').textContent='PGA1 '+GAINS1[proposed.pga1]+'× · Offset '+(proposed.offset*50)+' mV/V · PGA2 '+
    GAINS2[proposed.pga2]+'×. Aktuell im Chip: PGA1 '+GAINS1[st.staged.pga1]+'×, Offset '+(st.staged.offset*50)+
    ' mV/V, PGA2 '+GAINS2[st.staged.pga2]+'×.'+
    (proposed.bridgeInvert!==undefined?' Brückenpolarität '+(proposed.bridgeInvert?'invertiert':'normal')+'.':' Brückenpolarität bleibt unverändert.')+
    (Number.isInteger(proposed.bridgeSupply)?' Brückenspannung SVDD '+BRIDGE_VOLTAGES[proposed.bridgeSupply].toFixed(1)+' V.':'')+
    ' Erst nach bestätigter RAM-Rücklesung werden die Vorgaben aktiv.';
  }
 }
 function configFromUi(include,matrix=null){
  // Save the actual currently confirmed AFE settings, never a pending failed import.
  const p=st.staged;
  const cf=ELMOS_CONFIG.createSelective({
   label:$('configLabel').value.trim()||'Standardprofil',
   afe:{pga1:p.pga1,pga2:p.pga2,offset:p.offset,bridgeInvert:p.bridgeInvert,
    ...(Number.isInteger(st.afe0)&&bridgeSupplyCode(st.afe0)<3?
      {bridgeSupply:bridgeSupplyCode(st.afe0)}:{})},
   calibration:{
    sOrder:matrix?.orderS??Number($('calSOrder').value),tOrder:matrix?.orderT??Number($('calTOrder').value),fitMode:matrix?.fitMode??$('calFitMode').value,
    ...(matrix?.fitMode==='fixed-tke'?{tkePercentPerK:matrix.tkePercentPerK,tkeUnit:matrix.tkeUnit}:matrix?{}:productTkeSettings()),
    dspLimit:Number($('calDspLimit').value),pointCount:matrix?.total??Number($('calPointCount').value),
    ...(matrix?{matrix:{p:matrix.pCount,temp:matrix.tCount,temperatures:matrix.temperatures,fitMode:matrix.fitMode||'full',...(matrix.fitMode==='fixed-tke'?{tkePercentPerK:matrix.tkePercentPerK,tkeUnit:matrix.tkeUnit}:{})}}:{}),
    samples:Number($('calSampleCount').value),
    reference:{min:Number($('pmin').value),max:Number($('pmax').value),
     unit:$('calUnit').value,customUnit:$('calUnitOther').value.trim()}
   },
   alarm:ELMOS_ALARM_EDITOR.profileFromUi(),
   output:{mode:$('expertOutputMode').value,scaleEnabled:$('expertScaleEnable').checked,
    vdd:Number($('psscVdd').value),s0:Number($('psscS0').value),s1:Number($('psscS1').value),
    gain:Number($('expertScaleGain').value),offset:Number($('expertScaleOffset').value),
    pwmPeriod:Number($('expertPwmPeriod').value),
    clipping:{mode:['1','2','3'].includes($('expertOutputMode').value)?$('outputClippingMode').value:'keep',
     low:$('outputClipLow').valueAsNumber,high:$('outputClipHigh').valueAsNumber}}
  },include,CAL);
  return cf;
 }
 const CONFIG_GROUP_CONTROLS={
  afe:'configIncludeAfe',reference:'configIncludeReference',
  measurement:'configIncludeMeasurement',dsp:'configIncludeDsp',output:'configIncludeOutput',alarm:'configIncludeAlarm'
 };
 function configSelectedGroups(){
  return Object.entries(CONFIG_GROUP_CONTROLS).filter(([,id])=>$(id).checked).map(([group])=>group);
 }
 function configIncluded(profile){
  return profile.version===2?profile.include.slice():ELMOS_CONFIG.GROUPS.filter(x=>x!=='alarm');
 }
 function configGroupValues(profile){
  if(profile.version===2)return profile;
  const c=profile.calibration;
  return {...profile,include:ELMOS_CONFIG.GROUPS.filter(x=>x!=='alarm'),
   reference:c.reference,measurement:{pointCount:c.pointCount,samples:c.samples},
   dsp:{sOrder:c.sOrder,tOrder:c.tOrder,dspLimit:c.dspLimit}};
 }
 function showConfigImportEffect(profile){
  const selected=profile?configSelectedGroups():[];
  const hasAfe=selected.includes('afe');
  $('configApply').disabled=!profile||!selected.length;
  $('configApply').textContent=hasAfe?'Config übernehmen + AFE direkt ins RAM':'Ausgewählte Vorgaben übernehmen';
  $('configImportEffect').textContent=!profile?
   '':
   !selected.length?'Bitte mindestens eine Einstellungsgruppe für den Import auswählen.':
   hasAfe?'AFE wird beim Übernehmen ins Sensor-RAM geschrieben.':'';
 }
 function resetConfigImportSelection(profile,editing=false){
  const available=new Set(profile?configIncluded(profile):[]);
  for(const [group,id] of Object.entries(CONFIG_GROUP_CONTROLS)){
   const checkbox=$(id);
   const present=available.has(group);
   checkbox.checked=profile?present:editing;
   checkbox.disabled=!present&&!editing;
   checkbox.closest('label').hidden=!present&&!editing;
  }
  $('configGroups').hidden=!editing;
  $('configPresetSource').hidden=!editing;
  $('configLabel').closest('label').hidden=!editing;
  $('configSave').hidden=!editing;
  $('configPresetDelete').hidden=!editing;
  $('configImportEffect').hidden=editing||!profile;
  $('configGroupsLegend').textContent=editing?'Gruppen für das Preset':'Im Preset oder in der Datei enthalten';
  $('configPresetSave').hidden=!editing;
  $('configPresetCancel').hidden=!editing;
  $('configPresetEdit').hidden=editing;
  $('configApply').hidden=editing||!profile;
  showConfigImportEffect(profile);
 }
 for(const id of Object.values(CONFIG_GROUP_CONTROLS))
  $(id).addEventListener('change',()=>showConfigImportEffect(selectedConfig));
 resetConfigImportSelection(null);
 const presetKey='elmos-sensor-presets-v1';
 const presetSelect=$('configPreset');
 function readPresets(){
  const raw=lsGet(presetKey);
  const entries=raw?JSON.parse(raw):[];
  if(!Array.isArray(entries))throw Error('Gespeicherte Presets sind ungültig');
  return entries;
 }
 function renderPresets(entries,selected=''){
  presetSelect.replaceChildren(new Option('Preset auswählen …',''));
  entries.forEach(profile=>presetSelect.add(new Option(profile.label,profile.label)));
  presetSelect.value=selected;
  $('configPresetDelete').disabled=!presetSelect.value;
 }
 function savePresets(entries){
  const data=JSON.stringify(entries);
  lsSet(presetKey,data);
  if(lsGet(presetKey)!==data)throw Error('Browserspeicher konnte nicht aktualisiert werden');
 }
 function saveCompletedSensorPreset(name,matrix){
  name=String(name||'').trim();
  if(!name||name.length>80)throw Error('Vorlagenname (1–80 Zeichen) eingeben.');
  if(!st.chip||!st.nvmDone||!st.postBootProof||st.postBootProof.uid!==st.uid?.hex||st.postBootProof.port!==st.port||st.postBootProof.session!==st.sessionIndex||st.calTask||st.writing||st.nvmWorking)throw Error('Zuerst den vollständigen Abgleich und die Neustartprüfung abschliessen.');
  const entries=readPresets();
  if(entries.some(p=>p.label===name))throw Error('Name bereits vorhanden. Anderen Namen wählen oder bestehendes Preset in der Vorlagenverwaltung bearbeiten.');
  const previous=$('configLabel').value;
  try{
   $('configLabel').value=name;
   const profile=configFromUi(ELMOS_CONFIG.GROUPS,matrix);
   savePresets([...entries,profile]);renderPresets([...entries,profile],name);
   return profile.label;
  }finally{$('configLabel').value=previous;}
 }
 function previewPreset(profile){
  selectedConfig=profile;
  $('configLabel').value=profile.label;
  resetConfigImportSelection(profile);
  $('configPreview').hidden=true;
 }
 try{renderPresets(readPresets())}catch(e){show('configPreview',e.message,'error')}
 $('configPresetCancel').addEventListener('click',()=>resetConfigImportSelection(selectedConfig));
 $('configPresetEdit').addEventListener('click',()=>{
  const checked=configSelectedGroups();
  resetConfigImportSelection(selectedConfig,true);
  if(selectedConfig)for(const [group,id] of Object.entries(CONFIG_GROUP_CONTROLS))$(id).checked=checked.includes(group);
  $('configLabel').focus();
 });
 $('configPresetSave').addEventListener('click',()=>{
  try{
   const groups=configSelectedGroups();
   if(groups.includes('afe')&&(!st.chip||!Number.isInteger(st.afe)))
    throw Error('Für AFE zuerst den Sensor verbinden und auslesen oder AFE abwählen.');
   const profile=configFromUi(groups,window.ELMOS_GUIDED?.planForPreset?.()),entries=readPresets();
   const index=entries.findIndex(item=>item.label===profile.label);
   if(index>=0){
    if(!window.confirm('Preset «'+profile.label+'» mit den aktuellen Einstellungen ersetzen?'))return;
    entries[index]=profile;
   }else entries.push(profile);
   savePresets(entries);
   $('configFile').value='';
   renderPresets(entries,profile.label);
   previewPreset(profile);
   show('configPreview','Preset «'+profile.label+'» gespeichert.','success');
  }catch(e){show('configPreview','Preset konnte nicht gespeichert werden. '+e.message,'error')}
 });
 presetSelect.addEventListener('change',()=>{
  $('configPresetDelete').disabled=!presetSelect.value;
  selectedConfig=null;resetConfigImportSelection(null);
  if(!presetSelect.value){show('configPreview','Preset oder Config-Datei auswählen.');return;}
  try{
   const profile=readPresets().find(item=>item.label===presetSelect.value);
   $('configFile').value='';
   previewPreset(ELMOS_CONFIG.validate(profile,CAL));
  }catch(e){show('configPreview','Preset konnte nicht geladen werden. '+e.message,'error')}
 });
 $('configPresetDelete').addEventListener('click',()=>{
  const name=presetSelect.value;
  if(!name||!window.confirm('Preset «'+name+'» löschen?'))return;
  try{
   const entries=readPresets().filter(profile=>profile.label!==name);
   savePresets(entries);renderPresets(entries);
   selectedConfig=null;resetConfigImportSelection(null);
   show('configPreview','Preset «'+name+'» gelöscht.','success');
  }catch(e){show('configPreview',e.message,'error')}
 });
 $('configSave').addEventListener('click',()=>{
  try{
   const profile=configFromUi(ELMOS_CONFIG.GROUPS,window.ELMOS_GUIDED?.planForPreset?.());
   const fileName=ELMOS_CONFIG.fileName(profile,window.ELMOS_GUIDED?.appliedPlanForConfig?.());
   download(fileName,JSON.stringify(profile,null,2));
   show('configPreview','Config «'+profile.label+'» vollständig gespeichert als '+fileName+'. Alle sechs wiederverwendbaren Gruppen enthalten. Beim Import wählst du aus, welche übernommen werden. Keine UID, EEPROM-Daten, Messwerte oder DSP-Koeffizienten.','success');
  }catch(e){show('configPreview','Config konnte nicht gespeichert werden: '+e.message,'error')}
 });
 $('configFile').addEventListener('change',async()=>{
  selectedConfig=null;resetConfigImportSelection(null);
  const file=$('configFile').files?.[0];if(!file)return;
  const operation=beginOperation('Config-Datei wird geladen');
  try{
   if(file.size>65536)throw Error('Config-Datei ist zu gross (max. 64 kB)');
   const source=await file.text();
   const elmos=/\.(xml|hex)$/i.test(file.name);
   const profile=elmos?ELMOS_CONFIG.importElmos(source,file.name,CAL,P):
    ELMOS_CONFIG.validate(JSON.parse(source),CAL);
   presetSelect.value='';$('configPresetDelete').disabled=true;
   selectedConfig=profile;
   resetConfigImportSelection(profile);
   show('configPreview',(elmos?'Elmos-Datei geprüft. AFE und SVDD stehen zur Übernahme bereit.':'Datei geprüft – noch NICHT übernommen.')+'\n'+ELMOS_CONFIG.describe(profile)+
    '\nEs werden keine Messpunkte, Kalibrierkoeffizienten, EEPROM- oder Boot-/Kommunikationsdaten importiert.','success');
  }catch(e){selectedConfig=null;resetConfigImportSelection(null);show('configPreview','Config-Laden abgelehnt: '+e.message,'error')}
  finally{operation.finish()}
 });
 $('configApply').addEventListener('click',()=>applySelectedConfig());
 async function applySelectedConfig({rememberForSeries=true}={}){
  const button=$('configApply'),fileInput=$('configFile');
  const operation=beginOperation('Config wird übernommen',true);
  try{
   if(!selectedConfig)throw Error('Zuerst eine gültige Config-Datei wählen');
   if(st.writing||st.nvmWorking||st.calTask||st.afeWriteActive)throw Error('Chipvorgang läuft. Config erst danach übernehmen.');
   const profile=selectedConfig,values=configGroupValues(profile),included=configSelectedGroups();
   if(!included.length)throw Error('Bitte mindestens eine Einstellungsgruppe auswählen');
   if(included.some(group=>!values.include.includes(group)))
    throw Error('Die Auswahl enthält eine Gruppe, die in der Config-Datei fehlt');
   const has=(group)=>included.includes(group);
   const target=has('afe')?{...values.afe}:null;
   if(target&&(!st.port||!st.chip||st.mode!=='usb'))
    throw Error('AFE wurde für den Import ausgewählt. Für das direkte RAM-Laden zuerst einen echten Sensor verbinden oder AFE beim Import abwählen.');
   button.disabled=true;fileInput.disabled=true;
   presetSelect.disabled=true;$('configPresetSave').disabled=true;$('configPresetDelete').disabled=true;
   for(const id of Object.values(CONFIG_GROUP_CONTROLS))$(id).disabled=true;
   // The click itself explicitly authorises the immediate AFE RAM transfer.
   // Existing commitGain checks the boot state and reads the written register back.
   if(target){
    show('configPreview','AFE-Übernahme läuft: PGA1/Offset/PGA2 und gegebenenfalls SVDD werden im RAM rückgelesen. Kein EEPROM-Schreiben.','warn');
    const gains={pga1:target.pga1,pga2:target.pga2,offset:target.offset,...(target.bridgeInvert!==undefined?{bridgeInvert:target.bridgeInvert}:{})};
    const ok=await commitGain(gains);
    if(!ok||!st.chip||!['pga1','pga2','offset'].every(k=>st.staged[k]===target[k])||(target.bridgeInvert!==undefined&&st.staged.bridgeInvert!==target.bridgeInvert)){
     st.profilePendingAFE={...target};profileSummary();
     throw Error('AFE-RAM-Übernahme nicht bestätigt. Chip prüfen und Config erneut übernehmen. Die anderen Einstellungen wurden nicht verändert.');
    }
    if(Number.isInteger(target.bridgeSupply)&&bridgeSupplyCode(st.afe0)!==target.bridgeSupply){
     const bridgeOk=await commitBridgeSupply(target.bridgeSupply);
     if(!bridgeOk||bridgeSupplyCode(st.afe0)!==target.bridgeSupply){
      st.profilePendingAFE={...target};profileSummary();
      throw Error('Brückenspannung aus dem Profil wurde nicht bestätigt. Chipzustand prüfen. Bereits übernommene PGA-Werte können im RAM aktiv sein; Messpunkte vorsorglich neu erfassen.');
     }
    }
    st.profilePendingAFE=null;profileSummary();
   }
   // Groups absent from the imported file must remain untouched.
   const affectsCalibration=has('afe')||has('measurement')||has('reference')||has('dsp');
   if(affectsCalibration){
    erasePoints();
    invalidateCalculation('Config übernommen. Messpunkte und DSP-Koeffizienten für diesen Sensor neu erfassen.');
    st.restorePlan=null;st.outputOnlyPlan=null;st.expertOutputPlan=null;
   }
   if(has('measurement')){
    $('calPointCount').value=String(values.measurement.pointCount);
    $('calSampleCount').value=String(values.measurement.samples);
    $('settingsSampleCount').value=String(values.measurement.samples);
    lsSet('elmos-cal-sample-count-v1',String(values.measurement.samples));
   }
   if(has('reference')){
    $('calUnit').value=values.reference.unit;
    $('calUnitOther').value=values.reference.customUnit;
    $('pmin').value=String(values.reference.min);$('pmax').value=String(values.reference.max);
   }
   if(has('dsp')){
    $('calSOrder').value=String(values.dsp.sOrder);$('calTOrder').value=String(values.dsp.tOrder);$('calFitMode').value=values.dsp.fitMode||'full';alignTk0Ui();
    if(values.dsp.fitMode==='fixed-tke')setProductTke(values.dsp.tkePercentPerK,values.dsp.tkeUnit);
    if(Number($('calDspLimit').value)!==values.dsp.dspLimit){shownDspRiskWarnings.clear();dspRiskProposalContext=null;}
    $('calDspLimit').value=String(values.dsp.dspLimit);$('calDspLimit').dataset.userEdited='1';
   }
   if(has('measurement')||has('reference')||has('dsp')){
    fillIntermediateReferences();refreshUnitLabels();updateDSPOutputLimit();renderDSPLive();
   }
   if(has('output'))expert.applyOutputProfile(values.output,{deferAnalogScaling:affectsCalibration});
   if(has('alarm'))ELMOS_ALARM_EDITOR.applyProfile(values.alarm);
   if(!target){st.profilePendingAFE=null;profileSummary()}
   // Template values are browser-side reference targets, not verified NVM.
   // Only the groups the operator actually applied become locked defaults.
   st.referenceTemplate=null;
   if(has('reference')||has('dsp')||has('output')){
    try{
     st.referenceTemplate=ELMOS_NVM_PROFILE.fromFile({
      ...(has('reference')?{reference:values.reference}:{}),
      ...(has('dsp')?{dsp:values.dsp}:{}),
      ...(has('measurement')?{measurement:values.measurement}:{}),
      ...(has('output')?{output:values.output}:{})
     },profile.label||'Aktive Config-Vorlage');
    }catch(_){st.referenceTemplate=null}
   }
   $('configLabel').value=profile.label;
   renderFlowState();
   show('configPreview','Config «'+profile.label+'» übernommen. '+
    (target?'AFE: Im Chip-RAM geschrieben und rückgelesen – Werte aktiv. ':'Keine AFE-Änderung am Chip. ')+
    'Keine EEPROM-Programmierung. '+(affectsCalibration?
     'Messpunkte und DSP-Koeffizienten für diesen Sensor neu aufnehmen.':
     'Bestehende Messpunkte und DSP-Koeffizienten wurden durch diesen reinen Vorlagenimport nicht verändert.')+
     (has('alarm')?' Alarmprofil nur im Browser vorgemerkt; vor NVM bitte RAM-Test durchführen.':''),'success');
   if(rememberForSeries)lsSet('elmos-series-preset-v1',JSON.stringify({profile,groups:included}));
   if(st.chip&&st.uid?.hex)seriesOfferKey=st.sessionIndex+':'+st.uid.hex;
   await window.ELMOS_ARCHIVE?.event('configuration_imported',{label:profile.label,include:included,version:profile.version,AFE:{...st.staged},supply:archiveVoltages()});
   document.dispatchEvent(new CustomEvent('elmos-config-applied',{detail:{included:included.slice(),version:profile.version,matrix:has('measurement')?values.measurement.matrix:null}}));
   return true;
  }catch(e){
   show('configPreview','Config-Übernahme fehlgeschlagen: '+e.message,'error');
   return false;
  }finally{
   operation.finish();
   fileInput.disabled=false;
   presetSelect.disabled=false;$('configPresetSave').disabled=false;$('configPresetDelete').disabled=!presetSelect.value;
   const available=new Set(selectedConfig?configIncluded(selectedConfig):[]);
   for(const [group,id] of Object.entries(CONFIG_GROUP_CONTROLS))
    $(id).disabled=!available.has(group);
   button.disabled=!selectedConfig||!configSelectedGroups().length;
  }
 }
 let seriesOfferKey=null;
 function stopSeriesPreset(){
  lsSet('elmos-series-preset-v1','');
  seriesOfferKey=null;
 }
 async function applySeriesConfig(profile,groups){
  renderPresets(readPresets(),profile.label);
  $('configFile').value='';
  previewPreset(profile);
  for(const [group,id] of Object.entries(CONFIG_GROUP_CONTROLS))$(id).checked=groups.includes(group);
  if(!await applySelectedConfig({rememberForSeries:false})){
   seriesOfferKey=null;
   throw Error($('configPreview').textContent);
  }
 }
 async function offerSeriesPreset(){
  if(demoEnabled||!st.chip||!st.uid?.hex)return;
  const port=st.port,uid=st.uid.hex,session=st.sessionIndex;
  const key=session+':'+uid;
  if(seriesOfferKey===key)return;
  const raw=lsGet('elmos-series-preset-v1');
  if(!raw)return;
  const saved=JSON.parse(raw);
  if(!Array.isArray(saved.groups))return;
  const profile=ELMOS_CONFIG.validate(saved.profile,CAL);
  const groups=configIncluded(profile).filter(group=>saved.groups.includes(group));
  if(!groups.length)return;
  seriesOfferKey=key;
  if(!window.confirm('Vorlage «'+profile.label+'» für diesen Sensor übernehmen?'+
     (groups.includes('afe')?' AFE wird ins Sensor-RAM geschrieben.':'')+
     ' Mit «Abbrechen» endet die automatische Vorlagenabfrage.')){
   stopSeriesPreset();
   return;
  }
  if(st.port!==port||!st.chip||st.closing||st.uid?.hex!==uid||st.sessionIndex!==session)
   throw Error('Sensorverbindung hat sich geändert.');
  await applySeriesConfig(profile,groups);
 }

 $('fullDebugExport')?.addEventListener('click',exportFullDebug);
 function logProgrammerToken(p){if(p?.demo)return 'DEMO';if(!p?.confirmed)return 'UNKNOWN';if(p.adapter==='ssp3')return 'SSP3';if(p.adapter==='bridge'&&p.board==='ESP32-C3 SuperMini')return 'ESP32-C3';if(p.adapter==='bridge'&&p.board==='Arduino Pro Micro')return 'PRO-MICRO';return 'UNKNOWN';}
 $('plcStartupLogExport').addEventListener('click',()=>{
  const programmer=debugTrace.startupLogProgrammer||{confirmed:false,demo:!!demoEnabled,adapter:null,board:null,transport:null};
  const programmerToken=logProgrammerToken(programmer);
  const log={
   tool:'ELMOS E703.11 – USB/PLC Startdiagnose',version:document.body.dataset.appVersion||'unbekannt',at:new Date().toISOString(),
   connectionSettings:{adapter:st.adapterKind,interface:st.iface,usbBaud:Number($('baud').value),preferredPlcBaud:Number($('plcBaud').value),
    effectivePlcBaud:st.bridgeEffectiveBaud??null,autoReconnectNoEdgeHold:plcNoEdgeHoldActive(),warmAccess:st.bridgeWarmAccess?{uid:st.bridgeWarmAccess.uid,cfg:st.bridgeWarmAccess.cfg,at:st.bridgeWarmAccess.at}:null,plcRecoveryMonitor:st.plcRecoveryMonitor?{uid:st.plcRecoveryMonitor.uid,samples:st.plcRecoveryMonitor.samples,stable:st.plcRecoveryMonitor.stable,cfg:st.plcRecoveryMonitor.cfg??null,started:st.plcRecoveryMonitor.started,last:st.plcRecoveryMonitor.last}:null,automaticPlcFallback:st.bridgeBoard==='ESP32-C3 SuperMini'&&st.iface==='plc',
    powerSwitchCheckbox:$('plcPowerCycle').checked,powerSwitchActive:!!st.sensorPowerEnabled,
    powerPin:st.bridgeBoard==='ESP32-C3 SuperMini'?'GPIO10':st.bridgeBoard==='Arduino Pro Micro'?'D7':null,
    physicalVddVerified:null,oneWireSinglePin:$('plcGpio4Mode').checked,oneWirePinMode:st.bridgeSinglePin?'GPIO4':'SPLIT',
    autoReconnect:autoReconnectEnabled,hostFormat:st.plcHostFormat,expertMode:$('expertMode').checked,
    startupWindowMs:null,bridgeColdStartUidConfirmed:!!st.bridgeColdStart,
    startupWindowNote:'Startfenster und reale VDD-Flanke ohne Messung nicht verifiziert; GPIO-Schaltbefehl ist kein Spannungsnachweis.'},
   bridgePlcAttempts:st.bridgePlcAttempts||[],
   source:'Web-App (NICHT PSSC Originalsoftware)',interface:st.iface,adapter:st.adapterKind,
    plcAddress:'0x'+h(st.plcAddress),plcAddressVerified:st.plcAddressVerified,
    plcAddressSource:st.plcAddressSource,plcAddressProbes:st.plcAddressProbes,psscRamRecovery:!!st.psscRamRecovery,
   firmware:st.firmware,port:serialPortInfo(st.port),chipDetected:!!st.chip,
   startupTrials:st.startupTrials,sessionStartedAt:st.sessionStartedAt,sessionIndex:st.sessionIndex,adapterNoReply:st.adapterNoReply,readerAlive:st.readerAlive,startupAttempts:st.startupAttempts,lastPlcReply:st.lastPlcReply,
   chipDiag:st.chipDiag,magicCookie:st.magicResult,powerCycle:st.powerCycleResult,powerHelp:st.powerHelp,plcHostFormat:st.plcHostFormat,
    liveDiagnostic:{active:st.live,attempts:st.liveReadAttempts,successes:st.liveReadSuccesses,
     requestedDelayMs:liveIntervalMs,adaptiveTiming:livePacing?.snapshot(liveIntervalMs)||null,
     failures:st.consecutiveErrors,lastError:st.liveLastError,lastAttemptAt:st.liveLastAttemptAt,
     lastADC:st.adc?.s??null,lastADCTime:st.adc?.time??null,plcEnabledInRam:st.powerCycleResult?.plcEnabledInRam??null,
     cfgPeriod:st.measurementPeriod,cfgPeriodMode:P.periodMode(st.measurementPeriod),status:st.measurementStatus,
     startCommandsSent:st.measurementStarts,adcChanges:st.measurementFreshCount,
     cookiePeriodAdjusted:st.powerCycleResult?.livePeriodAdjustedInRam??false,
     cookiePeriodBefore:st.powerCycleResult?.livePeriodBefore??null,
     lastADCChangedAt:st.measurementLastChangedAt,measurementError:st.measurementError},
    log:st.log.slice(-500),
   note:'Web-App-Befehle und PLC-Verbindungsdiagnose. Export ist rein lesend; vorausgegangene Start-/Recovery-Befehle können temporäres RAM verändert haben. VDD und Startfenster nötigenfalls mit Oszilloskop oder gesichertem Original-NVM prüfen.'
  };
  log.programmer={...programmer,token:programmerToken};
  download('E70311_'+programmerToken+'_Web_Log_'+Date.now()+'.json',JSON.stringify(log,null,2));
  $('plcStartupState').textContent='Web-App-Protokoll gespeichert. Für die fehlende Initialisierung wird auch die Befehlsfolge der Originalsoftware benötigt.';
 });
 $('expertMode').addEventListener('change',renderStatus);
 $('plcMagicConfirm').addEventListener('change',renderStatus);

  $('plcPowerConfirm').addEventListener('change',renderStatus);
  $('plcHostFormat').addEventListener('change',()=>{
   if(st.chip||st.powerCycleRunning||st.startupRunning||st.magicRunning||st.nvmWorking||st.writing||st.calTask){
    $('plcHostFormat').value=st.plcHostFormat;
    return;
   }
   st.plcHostFormat=$('plcHostFormat').value;
   logging('PLC Host-Telegrammformat für nächsten Lese-/Power-Test: '+st.plcHostFormat);
  });

  $('plcPowerRun').addEventListener('click',()=>startSsp3WithBoundedRetry().catch(e=>{$('plcPowerState').textContent=e.message;logging(e.message);show('connMsg',e.message,'warn');}));
  $('plcPowerHelpRead').addEventListener('click',()=>readSsp3PowerHelp().catch(e=>{
   $('plcPowerHelpOutput').textContent='SSP3-Hilfe konnte nicht gelesen werden: '+e.message;
   logging('SSP3-Hilfe: '+e.message);
   show('connMsg','Firmwarehilfe fehlgeschlagen: '+e.message,'warn');
  }));
  $('plcMagicRun').addEventListener('click',()=>testPlcMagicCookie().catch(e=>{
   logging('Magic Cookie Test nicht gestartet: '+e.message);
   $('plcMagicState').textContent=e.message;
   show('connMsg',e.message,'warn');
  }));
  $('plcStartupProbe').addEventListener('click',()=>recoverOneWireStartup().catch(e=>{
  logging('PLC-Starttest konnte nicht gestartet werden: '+e.message);
  show('connMsg',e.message,'error');
 }));
 $('plcStartupStop').addEventListener('click',()=>{
  st.startupAbort=true;
  $('plcStartupState').textContent='Abbruch angefordert – laufende Leseantwort wird noch abgeschlossen.';
 });
 // controls
 const savedSampleCount=Number(lsGet('elmos-cal-sample-count-v1'));
 if(Number.isInteger(savedSampleCount)&&savedSampleCount>=1&&savedSampleCount<=100)$('calSampleCount').value=String(savedSampleCount);
 $('settingsSampleCount').value=$('calSampleCount').value;
 $('calSampleCount').addEventListener('change',()=>{
  try{
   const count=chosenCalibrationSamples();
   $('settingsSampleCount').value=String(count);
   lsSet('elmos-cal-sample-count-v1',String(count));
   ca('calPointsMsg','Ab der nächsten Aufnahme werden '+count+' Samples pro Messpunkt erfasst. Bereits aufgenommene Messpunkte bleiben unverändert.','success')
  }catch(e){
   ca('calPointsMsg',e.message,'error')
  }
 });
 $('calPointCount').addEventListener('change',()=>{
  if(st.calTask||st.writing||st.nvmWorking){show('calPointPlanMsg','Anzahl während laufender Wartung nicht ändern.','error');return}
  erasePoints();
  $('pointHiName').dataset.userEdited='';
  for(let k=1;k<=8;k++){$('calExtra'+k+'Name').dataset.userEdited='';$('calExtra'+k+'Pressure').dataset.userEdited=''}
  fillIntermediateReferences();refreshUnitLabels();
  show('calPointsMsg','Anzahl geändert. Die vorherigen Messwerte wurden verworfen, damit sie nicht versehentlich für den neuen Abgleich verwendet werden.','warn')
 });
 for(let k=1;k<=8;k++){
  $('calExtra'+k+'Capture').addEventListener('click',()=>captureCalPoint(k));
  $('calExtra'+k+'Pressure').addEventListener('change',()=>{
   $('calExtra'+k+'Pressure').dataset.userEdited='1';
   if(st.calpoints.some(x=>x.kind==='extra'&&x.slot===k)){
    st.calpoints=st.calpoints.filter(x=>!(x.kind==='extra'&&x.slot===k));
    invalidateCalculation('Referenzwert geändert. Messpunkt neu aufnehmen.');
    refreshPoints()
   }else renderCalPoints();
  });
  $('calExtra'+k+'Temp').addEventListener('change',()=>{
   if(st.calpoints.some(x=>x.kind==='extra'&&x.slot===k)){
    st.calpoints=st.calpoints.filter(x=>!(x.kind==='extra'&&x.slot===k));
    invalidateCalculation('Temperatur geändert. Messpunkt neu aufnehmen.');
    refreshPoints()
   }else renderCalPoints();
  });
  $('calExtra'+k+'Name').addEventListener('change',()=>{
   $('calExtra'+k+'Name').dataset.userEdited='1';
   const x=st.calpoints.find(x=>x.kind==='extra'&&x.slot===k);
   if(x)x.name=$('calExtra'+k+'Name').value.trim()||'Messpunkt '+(k+1);
   renderCalPoints()
  })
 }
 // Reference temperature edits affect only their own endpoint.
 function handleEndpointTemperatureChange(which){
  const recorded=st.calpoints.find(point=>point.kind===which);
  if(!recorded){renderCalPoints();return}
  const current=Number($(which==='lo'?'calLoTemp':'calHiTemp').value);
  if(recorded.temperature===current){renderCalPoints();return}
  st.calpoints=st.calpoints.filter(point=>point.kind!==which);
  st.points[which]=null;
  st.verify=null;
  invalidateCalculation('Referenztemperatur eines aufgenommenen Messpunkts geändert. Koeffizienten neu berechnen.');
  refreshPoints();
  show('calPointsMsg','Referenztemperatur geändert. Nur der betroffene '+(which==='lo'?'untere':'obere')+' Druckpunkt muss neu gemessen werden. Andere Messpunkte bleiben erhalten.','warn');
 }
 $('calLoTemp').addEventListener('change',()=>handleEndpointTemperatureChange('lo'));
 $('calHiTemp').addEventListener('change',()=>handleEndpointTemperatureChange('hi'));
 if($('nvmSessionAutoNormalize')){$('nvmSessionAutoNormalize').checked=lsGet('elmos-dev-nvm-normalize')==='1';$('nvmSessionAutoNormalize').addEventListener('change',()=>lsSet('elmos-dev-nvm-normalize',$('nvmSessionAutoNormalize').checked?'1':'0'));}
 $('nvmSessionBetaRun')?.addEventListener('click',()=>void runNvmSessionBeta().catch(e=>{logging('NVM-Sitzungsprüfung: '+e.message);show('nvmSessionBetaStatus',e.message,'error');}));
 $('nvmSessionNormalize')?.addEventListener('click',()=>void normalizeNvmSession().then(r=>{if(r&&!r.cancelled)download('ELMOS_RAM_NORMALIZATION_'+Date.now()+'.json',JSON.stringify(r,null,2));}).catch(e=>show('nvmSessionBetaStatus',e.message,'error')));
 $('nvmSessionArmProbe')?.addEventListener('click',()=>void probeNvmSessionArm().then(r=>{if(r)show('nvmSessionBetaStatus','Firmware-NVM-Freigabe und anschliessende Sperre bestätigt. Kein NVM geschrieben.','success');}).catch(e=>show('nvmSessionBetaStatus',e.message,'error')));
 $('calRunPreflight')?.addEventListener('click',()=>ensureCalibrationMeasurementReady({temperature:!pressureOnlyCalibration()&&selectedTemperatureSource()==='internal'}).then(()=>calibrationPreflight()).catch(e=>show('calPreflightStatus',e.message,'error')));
 $('calRestoreDraft')?.addEventListener('click',()=>void restoreCalibrationCheckpoint());
 $('calDiscardDraft')?.addEventListener('click',discardCalibrationCheckpoint);
 $('calExportDraft')?.addEventListener('click',()=>{const draft=storedCalibrationCheckpoint(st.uid?.hex);if(draft)download('ELMOS_Messpunktentwurf_'+draft.uid+'.json',JSON.stringify(draft,null,2));});
 $('calPointClear').addEventListener('click',()=>{erasePoints();ca('calPointsMsg','Alle Kalibriermesspunkte verworfen.');});
 $('calCalculate').addEventListener('click',calcCoefficients);
 $('calApplyRam').addEventListener('click',applyCalRam);
 const firstVerifyRow=$('calVerifyRows').firstElementChild;
 for(let slot=1;slot<10;slot++){
  const row=firstVerifyRow.cloneNode(true);
  row.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
  const unit=row.querySelector('[data-cal-unit]');
  unit.previousSibling.textContent='Prüfpunkt '+(slot+1)+' (';
  row.querySelector('input').value='';
  row.querySelector('button').textContent='Punkt '+(slot+1)+' prüfen';
  $('calVerifyRows').append(row);
 }
 verificationRows().forEach((row,slot)=>{
  row.querySelector('button').addEventListener('click',()=>verifyCalRam(slot));
  row.querySelectorAll('input').forEach(input=>input.addEventListener('input',()=>{
   verificationAttemptMap()?.delete(slot);
   if(!st.calValidation.some(point=>point.slot===slot))return;
   st.calValidation=st.calValidation.filter(point=>point.slot!==slot);
   st.calVerified=false;st.calImage=null;invalidateSavedDspEvidence();
   $('calVerifyList').textContent=st.calValidation.map(v=>(v.slot+1)+'. '+v.pressure+' '+pressureUnit()+' · DSP_S '+v.actual).join('\n')||'Noch kein Prüfpunkt aufgenommen.';
   renderFlowState();
  }));
 });
 for(const id of ['calVerifyCount','calVerifyTolerance',...(ptcDev&&$('devTemperatureTolerance')?['devTemperatureTolerance']:[])])$(id).addEventListener('input',()=>{
  verificationAttemptMap()?.clear();
  st.calValidation=[];st.calVerified=false;st.calImage=null;invalidateSavedDspEvidence();
  $('calVerifyList').textContent='Noch kein Prüfpunkt aufgenommen.';
  ca('calRamMsg','Prüfeinstellungen geändert. Punkte erneut prüfen.','warn');
  renderFlowState()
 });
 $('nvmBackupRead').addEventListener('click',nvmScan);
  $('outputNvmRead').addEventListener('click',()=>nvmScan({expertRead:true}));
 function downloadNvmBackup(){
  if(!st.nvmBackupVerified||!st.nvmBackup)return ca('backupMsg','Zuerst vollständiges Original-NVM lesen und prüfen.','error');
  if(!st.uid)return ca('backupMsg','48-Bit-Chip-UID nicht verfügbar. Erst «Chip-UID lesen» im Expertenmodus ausführen.','error');
  expert.exportCurrent();
  ca('backupMsg','Backup-Export für UID '+st.uid.hex+' ausgelöst. Sichere die JSON-Datei für eine spätere Wiederherstellung.','success')
 }
  $('nvmBackupDownload').addEventListener('click',downloadNvmBackup);
 $('nvmPrepare').addEventListener('click',prepareNvm);
 $('nvmRecheck').addEventListener('click',recheckNvmWithoutRestart);
 const pendingButton=document.createElement('button');pendingButton.type='button';pendingButton.id='nvmPendingCheck';pendingButton.textContent='NVM-Schreibzustand prüfen (ohne Neustart)';pendingButton.hidden=true;pendingButton.addEventListener('click',()=>void checkPendingNvmWrite());$('nvmRecheckActions')?.append(pendingButton);
 const recoveryAction=document.createElement('button');recoveryAction.type='button';recoveryAction.id='nvmRecoveryAction';recoveryAction.hidden=true;recoveryAction.addEventListener('click',()=>navigateNvmRecovery(recoveryAction.dataset.recovery));$('nvmRecheckActions')?.append(recoveryAction);
 const connectionRecovery=document.createElement('button');connectionRecovery.type='button';connectionRecovery.id='nvmConnectionRecovery';connectionRecovery.hidden=true;connectionRecovery.addEventListener('click',()=>{void (st.nvmArmUnsafePort?retryPendingDisarm():st.chip&&nvmPendingWrite(st.uid?.hex)?checkPendingNvmWrite():connectPendingNvmReadOnly()).catch(e=>show('connMsg',e.message,'error'));});$('connMsg')?.insertAdjacentElement('afterend',connectionRecovery);
 // Backup ist aus Sicherheitsgründen bei jedem neuen Browserdurchlauf standardmässig aktiviert.
 $('nvmAutoBackup').checked=true;
 $('nvmAutoBackup').addEventListener('change',renderFlowState);
 $('seriesIdEnabled')?.addEventListener('change',changeSeriesIdSettings);
 $('seriesIdNext')?.addEventListener('change',changeSeriesIdSettings);
 $('nvmUserIdSwitch').addEventListener('click',switchNvmUserIdFormat);
 refreshNvmUserIdPreview();
 $('nvmUserId').addEventListener('beforeinput',guardNvmUserIdBeforeInput);
 $('nvmUserId').addEventListener('input',()=>{
  if(!acceptNvmUserIdInput())return;
  if(st.calImage&&st.calImage!==st.restorePlan&&st.calImage!==st.outputOnlyPlan){
   st.calImage=null;
   $('nvmDiff').textContent='USER-ID geändert. Änderungsliste erneut vorbereiten.';
   ca('nvmMsg','USER-ID geändert. NVM lesen und Änderungen erneut prüfen.','warn');
  }
  renderFlowState();
 });
 $('nvmProgram').addEventListener('click',nvmProgram);
 $('nvmSdaPostBoot').addEventListener('click',async()=>{try{const msg=await aodoSdaPostBootCheck();show('nvmMsg',msg,aodoSdaRecoveryActive()||msg.includes('abgebrochen')?'warn':'success');nvmWriteFeedback(msg,'warn');}catch(e){show('nvmMsg','SDA-Kaltstart: '+e.message,'error');nvmWriteFeedback(e.message,'error');}});
 $('nvmPostBoot').addEventListener('click',()=>postBootCheck());
 $('nvmRestart').addEventListener('click',()=>postBootCheck(true));
 renderCalPoints();
 // ============ Ende Kalibrierung + NVM ============

 // wiring
 document.querySelectorAll('[data-step]').forEach(b=>b.addEventListener('click',()=>step(b.dataset.step)));document.querySelectorAll('[data-next]').forEach(b=>b.addEventListener('click',()=>step(b.dataset.next)));
 $('outputSkipAlarms').addEventListener('click',()=>{
  ELMOS_ALARM_EDITOR.skipForCalibration();step(6);
 });
 $('iface').value=lsGet('elmos8-iface')||'plc';if(!ifcfg[$('iface').value])$('iface').value='plc';st.iface=$('iface').value;
 $('adapterType').value=demoEnabled?'ssp3':lsGet('elmos-adapter-type-v1')||'ssp3';
 if(demoEnabled)$('iface').value='plc';
 if(!['ssp3','bridge'].includes($('adapterType').value))$('adapterType').value='ssp3';
 st.adapterKind=$('adapterType').value;
 st.adapterAuto=!demoEnabled&&lsGet('elmos-adapter-auto-v2')!=='0';
 if($('adapterAuto')){$('adapterAuto').checked=st.adapterAuto;$('adapterAuto').addEventListener('change',()=>{if(st.port){$('adapterAuto').checked=st.adapterAuto;return;}st.adapterAuto=$('adapterAuto').checked;lsSet('elmos-adapter-auto-v2',st.adapterAuto?'1':'0');renderStatus();});}
 if(st.adapterKind==='bridge'&&st.iface==='spi')st.iface=$('iface').value='plc';
 // Both supported DIY boards have an integrated load switch. Ignore stale opt-out preferences.
 $('plcPowerCycle').checked=true;$('plcPowerCycle').disabled=true;
 lsSet('elmos-bridge-plcPowerCycle','1');
 for(const id of ['plcGpio4Mode']){
  const option=$(id),key='elmos-bridge-'+id;
  option.checked=(lsGet(key)??'1')==='1';
  option.addEventListener('change',()=>lsSet(key,option.checked?'1':'0'));
 }
 const plcRate=lsGet('elmos-bridge-plc-baud');
 if(Array.from($('plcBaud').options).some(option=>option.value===plcRate))$('plcBaud').value=plcRate;
 $('plcBaud').addEventListener('change',()=>lsSet('elmos-bridge-plc-baud',$('plcBaud').value));
 $('tooltips').checked=(lsGet('elmos7-tooltips')??'1')==='1';tipEnabled=$('tooltips').checked;
 $('tooltips').addEventListener('change',()=>{tipEnabled=$('tooltips').checked;lsSet('elmos7-tooltips',tipEnabled?'1':'0');tip.classList.remove('visible')});
 // Visual theme affects only presentation. Use persistent localStorage even in demo mode.
 const themeControl=$('settingsTheme');
 const themePresets=['light','dark','arctic-light','titanium-light','graphite-dark','midnight-blue','sandstone-light','lavender-light','deep-ocean-dark','obsidian-violet'];
 const themeRoot=document.documentElement.dataset;
 themeControl.value=themePresets.includes(themeRoot.themePreset)?themeRoot.themePreset:(themeRoot.theme==='dark'?'dark':'light');
 themeControl.addEventListener('change',()=>{
  const selected=themePresets.includes(themeControl.value)?themeControl.value:'light';
  themeRoot.themePreset=selected;
  themeRoot.theme=['dark','graphite-dark','midnight-blue','deep-ocean-dark','obsidian-violet'].includes(selected)?'dark':'light';
  themeControl.value=selected;
  try{localStorage.setItem('elmos-ui-theme-v1',selected)}catch(_){}
  draw();
  $('settingsMsg').textContent='';
 });
 // The classic sidebar and guided tile are the sole entry points.
 function restoreSharedTheme(){
  let saved;try{saved=localStorage.getItem('elmos-ui-theme-v1')}catch(_){return}
  const selected=themePresets.includes(saved)?saved:'light';
  if(themeRoot.themePreset!==selected){themeControl.value=selected;themeControl.dispatchEvent(new Event('change'));}
 }
 window.addEventListener('storage',e=>{if(e.key==='elmos-ui-theme-v1'||e.key===null)restoreSharedTheme()});
 window.addEventListener('pageshow',e=>{if(e.persisted)restoreSharedTheme()});
 // Keep the legacy element hidden for modules that still register its click handler.
 if($('verificationOpen')){
  $('verificationOpen').hidden=true;
  $('verificationOpen').setAttribute('aria-hidden','true');
 }
 const feedbackLink=$('feedbackLink');
 if(feedbackLink)feedbackLink.href='feedback.html?version='+encodeURIComponent(document.body.dataset.appVersion||'');
 function toggleSettings(open){
  const panel=$('settingsPanel'),gear=$('settingsOpen');
  panel.hidden=!open;
  gear.setAttribute('aria-expanded',String(open));
  if(open){
   $('settingsSampleCount').value=$('calSampleCount').value;
   // Archive owns the actual File System Access handle and its IndexedDB
   // persistence. Settings only displays that same shared folder.
   void window.ELMOS_ARCHIVE?.refreshFolderSettings?.();
  }
 }
 $('settingsOpen').addEventListener('click',()=>toggleSettings($('settingsPanel').hidden));
 // Dismiss settings on any outside click. Preserve the underlying navigation click.
 document.addEventListener('click',event=>{
  if($('settingsPanel').hidden)return;
  if($('settingsPanel').contains(event.target)||$('settingsOpen').contains(event.target))return;
  toggleSettings(false);
 },true);
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!$('settingsPanel').hidden){
   toggleSettings(false);
   $('settingsOpen').focus();
   event.preventDefault();
  }
 });
 function openNvmCalculator(){
  window.ELMOS_ARCHIVE?.close?.();
  if(window.ELMOS_GUIDED?.isOpen()){
   toggleSettings(false);
   window.ELMOS_GUIDED.openNvmCalculator();
   return;
  }
  if(typeof ELMOS_COMPACT!=='undefined')ELMOS_COMPACT.set(false);
  if($('compactMode'))$('compactMode').checked=false;
  toggleSettings(false);
  step(10);
  if(currentStep===10)window.scrollTo({top:0,behavior:'auto'});
 }
 document.querySelectorAll('[data-open-nvm]').forEach(el=>el.addEventListener('click',openNvmCalculator));
 // V2 opt-in only, independent of original calculator.
 let bridgeV2Expected=null;
 const bridgeV2BlankStartVerified=()=>ELMOS_BRIDGE_V2.blankStartMatches(st.bridgeV2BlankStart,{port:st.port,session:st.sessionIndex,uid:st.uid?.hex,adapter:st.adapterKind,iface:st.iface,board:st.bridgeBoard,power:st.sensorPowerEnabled,chip:st.chip,addressVerified:st.plcAddressVerified,attempt:st.bridgePlcAttempts?.at(-1),timingRequired:st.bridgeStartupTiming===true});
 const bridgeV2Transport=spiI2c=>ELMOS_BRIDGE_V2.transportAccess({adapter:st.adapterKind,iface:st.iface,genericRam:st.bridgeGenericRam,i2cCrc:st.bridgeI2c,spiI2c});
 const bridgeV2StartGate=()=>{
  const blank=bridgeV2BlankStartVerified(),i2c=ELMOS_BRIDGE_V2.i2cRamStartMatches(st.bridgeV2I2cStart,{port:st.port,session:st.sessionIndex,uid:st.uid?.hex,adapter:st.adapterKind,iface:st.iface,power:st.sensorPowerEnabled,chip:st.chip,genericRam:st.bridgeGenericRam,i2cCrc:st.bridgeI2c});
  const gate=ELMOS_BRIDGE_V2.benchStartGate({adapter:st.adapterKind,iface:st.iface,power:st.sensorPowerEnabled,genericRam:st.bridgeGenericRam,plcRam:st.bridgePsscRam,i2cNvm:st.iface==='i2c'&&bridgeV2Transport().bench,cold:bridgeColdStartVerified()||blank||i2c,ssp3Cold:psscRecoveryProven(),addressVerified:st.plcAddressVerified});
  const attempt=st.bridgeV2I2cAttempt;
  const i2cAttempt=st.iface==='i2c'&&attempt?.port===st.port&&attempt.session===st.sessionIndex?{command:attempt.command,report:attempt.report,error:attempt.error,uid:attempt.uid}:null;
  const r5=st.bridgeR5Access,r5Handoff=st.iface==="plc"&&st.psscRamRecovery===true&&st.plcAddressVerified===true&&!!r5&&r5.port===st.port&&r5.session===st.sessionIndex&&r5.address===st.plcAddress;
  return {...gate,r5Handoff,blankRamStart:blank,i2cRamStart:i2c,i2cLegacyStart:i2c&&st.bridgeV2I2cStart?.legacy===true,i2cAttempt};
 };
 let eepromViewerRead=null;
 async function openEepromViewerRam(){
  if(eepromViewerRead||!st.port||!st.chip||!st.uid?.hex)return;
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,token=st.regs;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.regs===token&&st.chip&&!st.closing&&!st.sensorLost;
  eepromViewerRead=(async()=>{
   try{
    await waitForNewCalibrationIdle({blocker:newCalibrationBlocker,connected:current,cancelled:()=>currentStep!==7,timeout:45000});
    if(current()&&currentStep===7)await expert.openOverviewRam();
   }catch(e){if(current()&&currentStep===7)show('eepromOverviewStatus','RAM konnte nicht automatisch gelesen werden: '+e.message,'warn');}
   finally{eepromViewerRead=null;}
  })();
  return eepromViewerRead;
 }
 function bridgeCalculatorContext(){
  const connected=!!(st.port&&st.chip&&st.uid?.hex&&!st.closing&&!st.sensorLost&&st.mode==='usb');
  return {uid:connected?st.uid.hex:null,token:connected?st.regs:null,iface:st.iface,busy:!!(st.writing||st.calTask||st.nvmWorking||st.closing)};
 }
 function syncBridgeCalculatorContext(){
  if(typeof ELMOS_NVM_RECON!=='undefined')ELMOS_NVM_RECON.syncSensorContext($('nvmReconstruction'),bridgeCalculatorContext());
 }
 let bridgeCalculatorRead=null;
 async function openBridgeCalculatorRam(){
  const root=$('nvmReconstruction');if(!root?._nvmState)return;
  syncBridgeCalculatorContext();
  if(!st.port||!st.chip||!st.uid?.hex)return;
  if(bridgeCalculatorRead)return bridgeCalculatorRead;
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,token=st.regs;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.regs===token&&st.chip&&!st.closing&&!st.sensorLost;
  if(!ELMOS_NVM_RECON.beginRamRead(root))return;
  bridgeCalculatorRead=(async()=>{
   try{
    await waitForNewCalibrationIdle({blocker:newCalibrationBlocker,connected:current,timeout:45000});
    if(!current())throw Error('Sensorverbindung geändert.');
    const snap=await readBridgeCalculationRam(false);
    if(!current())throw Error('Sensorverbindung geändert.');
    syncBridgeCalculatorContext();
    if(!ELMOS_NVM_RECON.setRamSnapshot(root,{...snap,token,readAt:new Date().toISOString()}))throw Error('RAM-Abbild konnte nicht der aktuellen Verbindung zugeordnet werden.');
   }catch(e){logging('Sensorbrücken-Rechner RAM: '+e.message);if(current())ELMOS_NVM_RECON.setReadFeedback(root,'RAM-Lesung fehlgeschlagen: '+e.message,{error:true});}
   finally{bridgeCalculatorRead=null;}
  })();return bridgeCalculatorRead;
 }
 async function readBridgeCalculationRam(allowCache=false){
  if(!st.port||!st.chip||!st.uid?.hex||st.mode!=='usb'||st.closing||st.sensorLost)throw Error('Verbundener Sensor erforderlich.');
  if(newCalibrationBlocker()||st.calCapturePending||st.calTask||st.writing||st.nvmWorking)throw Error('Ein anderer Sensorvorgang läuft.');
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,resume=st.live&&!st.manualLivePause;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost;
  const guard=()=>{if(!current())throw Error('Sensor oder Sitzung gewechselt.');};
  st.calTask=true;stopLive();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   guard();if(await readCalibrationUid(readReg,true)!==uid)throw Error('Sensor-UID nicht bestätigt.');
   const addresses=ELMOS_NVM_RECON.ramCalculationAddresses;
   const values=await readRegisterList(addresses,readReg,false,allowCache);guard();
   if(values.length!==addresses.length||values.some(w=>!Number.isInteger(w)||w<0||w>65535))throw Error('RAM-Rücklesung unvollständig.');
   if(await readCalibrationUid(readReg,true)!==uid)throw Error('Sensor-UID nach RAM-Lesung geändert.');
   guard();logging('Brückenrechner: '+addresses.length+' RAM-Wörter gelesen, kein NVM-Zugriff.');
   return {uid,registers:Object.fromEntries(addresses.map((addr,i)=>[addr,values[i]]))};
  }finally{st.calTask=false;renderStatus();if(resume&&current())startLive();}
 }
 async function bridgeV2Run(measure,status,{expectedOhm=null,verified=false,tolerance=30,bench=false,matrix=false,restartConsent=false,afeDiagnostic=false,pressureIsolation=false,freshStart=false,exhaustive=false,fastComparison=false,impedanceOnly=false,optimized=false,electricalProbe=false,onOriginal=null}={}){
  if(demoEnabled||!st.port||!st.chip||st.mode!=='usb')throw Error('Echter verbundener Sensor erforderlich.');
  if(newCalibrationBlocker()||st.calCapturePending)throw Error('Ein anderer Sensorvorgang läuft.');
  // SSP3's existing I2C frames are non-CRC. Inspect the cached boot
  // word for early UI guidance; re-read twice under the task lock before
  // any RAM cookie or EEPROM read command.
  const transport=bridgeV2Transport(st.regs[6]??st.boot?.[6]);
  if(!transport.read)throw Error(transport.reason+' Adapter: '+(st.bridgeBoard||st.adapterKind)+' · Schnittstelle: '+st.iface);
  if(bench&&!transport.bench)throw Error(transport.reason+' «NVM analysieren» bleibt verfügbar.');
  if(measure){
   const archive=window.ELMOS_ARCHIVE;
   const block=()=>ELMOS_BRIDGE_V2.measurementBlock({points:st.calpoints.length,staged:st.calStaged,nvmDone:st.nvmDone,baseline:st.temperatureBaseline,port:st.port,session:st.sessionIndex,uid:st.uid?.hex,archive});
   const reason=block();if(reason)throw Error(reason);
   // Saved drafts remain untouched; full hardware RAM/NVM preflight still applies.
   if(archive?.active){
    const record=archive.current,uid=st.uid?.hex,port=st.port,session=st.sessionIndex;
    const foreign=record.chipUID!==uid;
    if(!window.confirm((foreign?'Ein offenes Abgleichprotokoll gehört zu einem anderen Sensor ('+(record.chipUID||'unbekannt')+'). ':'Ein offenes Abgleichprotokoll ist vorhanden. ')+'Protokoll vor der Brückenmessung abschliessen? Gesicherte Messpunktentwürfe bleiben erhalten.'))return null;
    if(newCalibrationBlocker()||block()||archive.current!==record||st.uid?.hex!==uid||st.port!==port||st.sessionIndex!==session)throw Error('Sensor oder Vorgang während der Bestätigung geändert.');
    const snapshot=st.programmedSnapshot;
    const verified=!foreign&&st.nvmDone&&snapshot?.session===session&&snapshot.data?.uid===uid;
    await archive.finalise(verified?'completed':'incomplete',{snapshot:verified?snapshot.data:null});
    if(archive.active||newCalibrationBlocker()||block()||st.uid?.hex!==uid||st.port!==port||st.sessionIndex!==session)throw Error('Archivabschluss oder Sensorzustand nicht bestätigt. Messung erneut starten.');
   }
  }
  if(matrix&&!bench)throw Error('V2: Messmatrix benötigt Prüfplatzbestätigung.');
  if(verified)throw Error('V2: Temporäre Messpfadänderungen sind bis zur Hardwarevalidierung deaktiviert.');
  if(measure&&!bench&&!window.confirm('Nur am Prüfplatz messen. V2 liest ausschliesslich den vorhandenen Messpfad. Fortfahren?'))return null;
  // A missing proof is not an invitation to bypass it. First read the complete
  // original image and verify that only known startup differences are present.
  if(bench&&(!bridgeV2StartGate().ready||freshStart)){
   const beforePort=st.port,beforeSession=st.sessionIndex,beforeUid=st.uid?.hex,beforeAdapter=st.adapterKind,beforeIface=st.iface;
   const same=()=>!!beforeUid&&st.port===beforePort&&st.sessionIndex===beforeSession&&st.uid?.hex===beforeUid&&st.adapterKind===beforeAdapter&&st.iface===beforeIface&&st.chip&&!st.closing;
   const pre=await bridgeV2Run(false,status,{expectedOhm,tolerance});
   const x=pre?.diagnostic,gate=bridgeV2StartGate();
   if(!same())throw Error('Sensor oder Sitzung während der Vorprüfung gewechselt.');
   if(!x||x.ramDifferences?.some(d=>!d.allowed&&!d.knownStartup)||!x.factoryTrimMatches||!ELMOS_BRIDGE_V2.impedanceDiagPolicy(x,matrix&&fastComparison&&!afeDiagnostic&&!pressureIsolation&&!exhaustive&&expectedOhm===null).allowed||(!matrix&&x.plannedCode===undefined)){
    if(pre)pre.notice='Prüfplatztest gesperrt: Originalprofil, Diagnose oder Messbereich nicht bestätigt. '+pre.notice;
    return pre;
   }
   if(!gate.canPrepare){pre.notice='Prüfplatztest gesperrt: '+gate.reason;return pre;}
   if(!restartConsent&&!window.confirm('Kaltstartnachweis fehlt. Sensor '+beforeUid+' jetzt über den bestehenden '+(beforeAdapter==='ssp3'?'SSP3-Power-Start':'DIY-Lastschalter')+' neu initialisieren? Keine NVM-Programmierung. Der Analogausgang wird kurz unterbrochen.')){pre.notice='Prüfplatztest abgebrochen – keine Messprofiländerung.';return pre;}
   status('Kaltstartnachweis wird über die bestehende Sensorinitialisierung nachgeholt …');
   await reinitializeSensorOperation({newCalibrationStart:beforeAdapter==='ssp3'?'ssp3-power':beforeIface==='i2c'?'bridge-v2-i2c-power':'bridge-power'});
   if(!same()){
    if(beforeIface==='i2c'&&pre){
     pre.diagnostic.startGate=bridgeV2StartGate();
     const attempt=pre.diagnostic.startGate.i2cAttempt;
     pre.notice='Direkter I²C-Kaltstart fehlgeschlagen: '+(attempt?.error||attempt?.report?.reason||'ursprüngliche UID / USB-Sitzung nicht erneut bestätigt.')+' Keine Messprofiländerung. Sensor neu verbinden.';
     return pre;
    }
    throw Error('Kaltstart: ursprünglicher Sensor / USB-Sitzung nicht erneut bestätigt. Keine Messprofiländerung.');
   }
   if(beforeAdapter==='ssp3'&&!psscRecoveryProven())await refreshPsscRecoveryProofReadOnly();
   if(!bridgeV2StartGate().ready){
    pre.diagnostic.startGate=bridgeV2StartGate();
    const attempt=pre.diagnostic.startGate.i2cAttempt;
    pre.notice='Kaltstart konnte nicht bestätigt werden: '+(attempt?.error||attempt?.report?.reason||pre.diagnostic.startGate.reason)+' USB-Protokoll prüfen. Keine Messprofiländerung.';
    return pre;
   }
   if(newCalibrationBlocker()||st.calCapturePending)throw Error('Sensorinitialisierung noch nicht abgeschlossen. Prüfplatztest erneut starten.');
   logging('Brückenrechner V2: Kaltstartnachweis für UID '+beforeUid+' nachgeholt; NVM und RAM werden vor dem Test erneut vollständig geprüft.');
  }
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex,resume=st.live&&!st.manualLivePause;
  const current=()=>!!uid&&st.port===port&&st.sessionIndex===session&&st.chip&&st.uid?.hex===uid&&!st.closing;
  const guard=()=>{if(!current())throw Error('Sensor oder Sitzung gewechselt.');};
  const progress=m=>{status(m);logging('Brückenrechner V2: '+m);};
  st.calTask=true;st.writing=true;st.ramWriteScope='bridge-v2';stopLive();let failed=false,authorization=null,grantAttempted=false;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   guard();
   if(st.iface==='i2c'&&st.adapterKind==='ssp3'){
    const first=await readReg(6),second=await readReg(6);guard();
    if(first!==second||!bridgeV2Transport(first).read||await readCalibrationUid()!==uid)throw Error('SSP3-I²C: Registertransport oder Sensoridentität nicht bestätigt. Keine RAM-Freigabe.');
   }
   grantAttempted=true;await ramGrant();
   const statusReadRecovery=[];let supplyEventAcknowledged=0;
   const localRead=async a=>{guard();return bench&&st.iface==="plc"?ELMOS_BRIDGE_V2.diagnosticStatusRead(readReg,a,{guard,pause:sleep,events:statusReadRecovery,identityCheck:async()=>{if(await readCalibrationUid()!==uid)throw Error("V2: UID nach Lese-Timeout nicht bestätigt.");}}):readReg(a);};
   const io={
    statusReadRecovery,uid:async()=>{guard();return readCalibrationUid(readReg,true);},read:localRead,
    readRegisters:async addresses=>{guard();const words=await readRegisterList(addresses);guard();return words;},
    acknowledgeSupplyEvent:async()=>{
     guard();if(!bench||!matrix||authorization||supplyEventAcknowledged>=(optimized&&fastComparison&&!afeDiagnostic&&!pressureIsolation&&!exhaustive&&expectedOhm===null?2:1)||!bridgeV2StartGate().ready||await readCalibrationUid()!==uid)throw Error('V2: STATUS-Quittierung nicht freigegeben.');
     const hw=await localRead(0x34),flags=await localRead(0x36);guard();
     if((hw&0xc0aa)||(flags&1)||!(flags&0x80))throw Error('V2: kein sicher quittierbares Brückenversorgungsereignis.');
     supplyEventAcknowledged++;bridgeV2Expected={a:0x36,w:0x0080};
     try{await maintWrite(0x36,0x0080);}finally{bridgeV2Expected=null;}
    },
    nvm:async a=>{guard();return nvmReadWord(a);},grant:async()=>{guard();await ramGrant();},
    prepareSnapshotRetry:async kind=>{
     const ready=()=>current()&&st.readerAlive&&st.programmerConfirmed&&!st.sensorLost&&!st.responseWait&&st.iface==='plc'&&st.ramWriteScope==='bridge-v2'&&st.calTask&&st.writing;
     if(!ready())throw Error('V2: Lesewiederholung nicht freigegeben.');
     // Drain a potentially late response before CRC-checked identity probes.
     await sleep(150);if(!ready()||await readCalibrationUid()!==uid||!ready())throw Error('V2: UID oder Sitzung nach Lesetimeout nicht bestätigt.');
     if(kind==='NVM')await nvmWaitIdle(1200,15,25,localRead);
     if(!ready()||await readCalibrationUid()!==uid||!ready())throw Error('V2: Lesewiederholung abgebrochen – Sensorzustand geändert.');
    },
    authorize:async(original,target,diagnosticProof=null)=>{
     guard();if(!bench||(!matrix&&authorization)||!bridgeV2StartGate().ready||await readCalibrationUid()!==uid)throw Error('V2: Prüfplatzfreigabe fehlt.');
     const current0=await readReg(26),current2=await readReg(30),cfg=await readReg(4),current1=afeDiagnostic?await readReg(28):null;
     if(current0!==original[26]||current2!==original[30]||cfg!==original[4]||(afeDiagnostic&&current1!==original[28]))throw Error('V2: Ausgangsprofil geändert.');
     const range=ELMOS_BRIDGE_V2.rangeSelection(ELMOS_TEMPERATURE_AFE,current0&3,expectedOhm,!!(matrix&&expectedOhm!==null),tolerance);
     const allowed=matrix?ELMOS_BRIDGE_V2.matrixProfiles(ELMOS_TEMPERATURE_AFE,current0,current2,cfg,range,!!range,exhaustive).map(p=>p.profile):[ELMOS_BRIDGE_V2.benchTarget(ELMOS_TEMPERATURE_AFE,current0,current2,cfg,range)];
     // Factory-blank input warnings permit a current-path estimate only at the exact original supply/RPGA.
     if(matrix&&fastComparison&&!afeDiagnostic&&!pressureIsolation&&!exhaustive&&expectedOhm===null&&(await localRead(0x34)&0x00aa)&&target[26]!==current0)throw Error('V2: Bei SIP/SIN-Warnungen muss RPGA/SVDD unverändert bleiben.');
     if(afeDiagnostic){
      if(!matrix||expectedOhm!==null)throw Error('V2: AFE-Diagnose nur im automatischen Messlauf.');
      const baseAllowed=allowed.map(p=>({...p,28:current1}));
      const unity=baseAllowed.find(p=>((p[26]>>4)&15)===((current0>>4)&15)&&(p[30]&0x3c)===0);
      if(diagnosticProof?.filterWords){const actualFilter=[await readReg(20),await readReg(22),await readReg(24)];if(!actualFilter.every((w,i)=>w===diagnosticProof.filterWords[i]))throw Error("V2: Druckfilter nicht bestätigt.");}
      const electrical=electricalProbe&&diagnosticProof?.electrical===true?ELMOS_BRIDGE_V2.electricalProfiles(original,unity,diagnosticProof.pressureAdc,ELMOS_BRIDGE_V2.weakProbeAllowed(ELMOS_TEMPERATURE_AFE,original,diagnosticProof.unityRow)).map(p=>p.profile):[];
      const extra=diagnosticProof&&!electricalProbe?(pressureIsolation&&diagnosticProof.polarity===true?ELMOS_BRIDGE_V2.polarityProfiles(original,unity,diagnosticProof.pressureAdc):!pressureIsolation?(current1===0x0800?ELMOS_BRIDGE_V2.afeDiagnosticProfiles(original,unity,diagnosticProof.pressureAdc,exhaustive):exhaustive?ELMOS_BRIDGE_V2.calibratedZeroProfiles(original,unity,diagnosticProof.pressureAdc,diagnosticProof.filterWords):[]):[]).filter(p=>!p.sweep||diagnosticProof.sweepId===p.id&&ELMOS_BRIDGE_V2.pressureSweepGuard(p,diagnosticProof.sweepBaseline,diagnosticProof.filterWords,ELMOS_TEMPERATURE_AFE.SUPPLY_LIMITS[current0&3]).allowed).map(p=>p.profile):[];
      if(![...baseAllowed,...extra,...electrical].some(p=>[4,26,28,30].every(a=>p[a]===target[a])))throw Error('V2: AFE-Zielprofil nicht freigegeben.');
     }else if(!allowed.some(p=>[4,26,30].every(a=>p[a]===target[a])))throw Error('V2: Zielprofil nicht freigegeben.');
     authorization={original:{...original},target:{...target}};
    },
    write:async(a,w)=>{guard();if(await readCalibrationUid()!==uid)throw Error('UID geändert.');
     if(!bench||!authorization||!(a===0x22&&[0x7bba,0x8b93].includes(w)||(afeDiagnostic?[4,26,28,30]:[4,26,30]).includes(a)&&[authorization.original[a],authorization.target[a]].includes(w)))throw Error('V2: Registerwort nicht freigegeben.');
     bridgeV2Expected={a,w};try{await maintWrite(a,w);}finally{bridgeV2Expected=null;}},

    fresh:async()=>{guard();return (await readFreshDevTemperature(0x28,0x0004,localRead)).value;},
    freshEvidence:async()=>{guard();return readFreshDevTemperature(0x28,0x0004,localRead);},
    freshPressure:async()=>{for(let attempt=0;attempt<20;attempt++){guard();if((await localRead(0x36))&2){const value=P.sign16(await readReg(0x2a));if((await localRead(0x32))&2)return value;}await sleep(80);}throw Error('Keine neue ADC_S-Konversion bestätigt.');},pause:sleep,
    restart:async()=>{
     guard();
     if(st.adapterKind==='ssp3')throw Error('SSP3: automatische Notfall-Wiederherstellung in V2 nicht verfügbar; Sensor stromlos machen und neu verbinden.');
     if(st.iface==='i2c'){
      const legacy=bridgeV2LegacyI2c();
      const reply=await exchange(legacy?'I2C START':'I2C COLD START',10000);
      if(!(legacy?ELMOS_BRIDGE_V2.legacyI2cStartReport(reply).direct:i2cColdStartReply(reply))||await readCalibrationUid()!==uid||await readCalibrationUid()!==uid)throw Error('Direkter I²C-Kaltstart ohne RAM-Recovery / UID nicht bestätigt.');
     }else if(await bridgeAccess({power:true})!==false)throw Error('Kaltstart ohne RAM-Recovery nicht bestätigt.');
    },
    unconfirmed:async m=>{failed=true;logging(m);}
   };
   const startGate=bridgeV2StartGate();
   return await ELMOS_BRIDGE_V2.analyze(io,CAL,ELMOS_TEMPERATURE_AFE,{measure,allowRestart:startGate.ready,startGate,expectedOhm,verified,tolerance,iface:st.iface,psscRecovery:st.psscRamRecovery===true,readOnly:true,bench,matrix,afeDiagnostic,pressureIsolation,exhaustive,fastComparison,impedanceOnly,optimized,electricalProbe,onOriginal,progress});
  }finally{
   try{if(current()&&grantAttempted)await ramLock();}finally{
    bridgeV2Expected=null;st.ramWriteScope=null;st.calTask=false;st.writing=false;
    if(failed&&current())markSensorUnavailable('V2-Rückprüfung nicht bestätigt');
    renderStatus();if(resume&&current()&&!failed)startLive();
   }
  }
 }
 if(typeof ELMOS_BRIDGE_V2!=='undefined')ELMOS_BRIDGE_V2.mount(bridgeV2Run,()=>({uid:st.uid?.hex,port:st.port,session:st.sessionIndex,iface:st.iface,bridgeReady:bridgeV2StartGate().ready,digitalReference:st.iface==='i2c'?ELMOS_NVM_RECON.resolveDigitalRange(hasCurrentNvmBackup()?st.nvmBackup:null,st.uid?.hex,lsGet,getActiveDSPRange()?.limit??activeStandardReference()?.limit):null}),async()=>{
   if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
   if(!hasCurrentNvmBackup())throw Error('Aktuelles Sensor-NVM nicht bestätigt.');
   expert.refreshEEPROMViewer();renderDSPLive();
  },readBridgeCalculationRam);
 window.addEventListener('elmos-digital-range-change',()=>renderDSPLive());

 document.addEventListener('click',async event=>{
  if(event.target.closest?.('#nvmReconReadRam')){void openBridgeCalculatorRam();return;}
  const button=event.target.closest?.('#nvmReconReadSensor');
  if(!button)return;
  const root=$('nvmReconstruction');
  if(!root)return;
  if(!st.port||!st.chip||st.mode!=='usb'){
   ELMOS_NVM_RECON.setReadFeedback(root,'Kein Sensor verbunden. Bitte zuerst unter «USB & Chip» verbinden.',{error:true});
   return;
  }
  if(st.writing||st.calTask||st.nvmWorking||st.closing){
   ELMOS_NVM_RECON.setReadFeedback(root,'Ein anderer Chipvorgang läuft. NVM-Lesen ist gerade nicht möglich.',{error:true});
   return;
  }
  ELMOS_NVM_RECON.setReadFeedback(root,'Lese 64 NVM-Wörter vom verbundenen Sensor und prüfe UID, CRC8 und CRC16 …',{reading:true});
  let ok=false;
  try{ok=await expert.readNvm();}
  catch(error){logging('Sensorbrücken-Rechner: '+error.message)}
  expert.refreshEEPROMViewer();
  if(ok&&ELMOS_NVM_RECON.preferLive(root)){
   ELMOS_NVM_RECON.setReadFeedback(root,'Aktuelles NVM erfolgreich aus dem Sensor gelesen und geprüft.');
  }else ELMOS_NVM_RECON.setReadFeedback(root,'NVM-Lesung oder UID/CRC-Prüfung fehlgeschlagen. Verbindung und Diagnoselog prüfen; kein ungeprüftes Sensor-NVM verwendet.',{error:true});
 });
 const demoMode=$('demoMode');
 demoMode.checked=demoEnabled;
 const syncDemoExpertVisibility=()=>{$('settingsDemoSection').hidden=!$('expertMode').checked};
 $('expertMode').addEventListener('change',syncDemoExpertVisibility);
 syncDemoExpertVisibility();
 async function changeDemoMode(enabled){
  demoMode.disabled=true;
  try{
   if(ptcDev&&selectedTemperatureSource()!=='internal'&&shouldConfirmPageLeave(st)&&!window.confirm('Betriebsart wechseln? Ein laufender oder ungespeicherter Abgleich kann verloren gehen.')){demoMode.checked=demoEnabled;return;}
   if(st.closing||(st.port&&!await disconnect())){
    demoMode.checked=demoEnabled;
    $('settingsMsg').textContent='Demo-Modus konnte nicht gewechselt werden. Prüfe die USB-Verbindung oder warte auf den laufenden Vorgang.';
    return;
   }
   const url=new URL(location.href);
   url.searchParams.set('v','0.6.7');
   if(enabled)url.searchParams.set('demo','1');
   else url.searchParams.delete('demo');
   location.assign(url);
  }finally{demoMode.disabled=false}
 }
 demoMode.addEventListener('change',()=>changeDemoMode(demoMode.checked));
 $('demoExit').addEventListener('click',()=>changeDemoMode(false));

 $('settingsAutoReconnect').checked=autoReconnectEnabled;
 $('settingsAutoReconnectInfo').textContent=autoReconnectEnabled?
  'Aktiv: Die automatische Initialisierung verwendet den manuellen Bridge-Ablauf. Bei PLC_NO_VALID_FRAME kann die 1-Wire-Schnittstelle temporär im Sensor-RAM freigegeben werden; Analogausgang beachten. Kein NVM-Schreiben.':
  'Aus: Sensor manuell neu initialisieren. Keine automatischen NVM-Schreibzugriffe.';
 $('settingsAutoReconnect').addEventListener('change',()=>{
  autoReconnectEnabled=$('settingsAutoReconnect').checked;
  lsSet(autoReconnectKey,autoReconnectEnabled?'1':'0');
  if(autoReconnectEnabled){
   autoReconnectSuppressed=false;
   if(!st.chip||!st.uid?.hex)scheduleAutoReconnect(1200);
   if(preferredTransport()==='ble'&&lsGet(bleRememberKey)&&(!st.port||!st.readerAlive))scheduleBleRetry(st.port?.transport==='ble'?st.port:null);
  }else{cancelAutoReconnect();cancelBleRetry();}
  $('settingsAutoReconnectInfo').textContent=autoReconnectEnabled?
   'Aktiv: Auto-Connect verwendet dieselbe Chipinitialisierung wie «Sensor neu initialisieren», einschliesslich nötiger temporärer 1-Wire-Freigabe im RAM (kann den Analogausgang beeinflussen). Kein NVM-Schreiben.':
   'Aus: Nach einem Unterbruch bitte den Sensor manuell neu initialisieren.';
  renderStatus();
 });
 $('settingsSampleCount').addEventListener('change',()=>{
  const n=Number($('settingsSampleCount').value);
  if(!Number.isInteger(n)||n<1||n>100){
   $('settingsMsg').textContent='Sample-Anzahl muss zwischen 1 und 100 liegen.';
   return
  }
  $('calSampleCount').value=String(n);
  lsSet('elmos-cal-sample-count-v1',String(n));
  $('settingsMsg').textContent='Standard-Sample-Anzahl: '+n+'. Gilt für neue Messpunkte.';
 });
 const intervalStored=Number(lsGet('elmos-live-interval-v1'));
 if([250,400,650,1000,1500,2000].includes(intervalStored))
  liveIntervalMs=intervalStored===250&&!livePacing?400:intervalStored;
 $('settingsLiveInterval').value=String(liveIntervalMs);
 $('settingsLiveInterval').addEventListener('change',()=>{
  const n=Number($('settingsLiveInterval').value);
  if(![250,400,650,1000,1500,2000].includes(n))return;
  if(n===250&&!livePacing){
   $('settingsLiveInterval').value=String(liveIntervalMs);
   $('settingsMsg').textContent='Adaptive Live-Abfrage nicht verfügbar. Die bisherigen Einstellungen bleiben aktiv.';
   return;
  }
  liveIntervalMs=n;
  livePacing?.reset();
  lsSet('elmos-live-interval-v1',String(n));
  $('settingsMsg').textContent=n===250?
   'Adaptiver Live-Modus: mindestens 250 ms Pause nach der seriellen Messrunde. Bei langsamen Antworten automatische Rückkehr zu 400 oder 650 ms; bei Fehlern wie bisher 2 s.':
   'Live-Abfragepause auf '+n+' ms eingestellt. Die tatsächliche Aktualisierung umfasst zusätzlich die Sensor-Lesedauer.';
 });
 $('iface').addEventListener('change',()=>{if(st.port){$('iface').value=st.iface;show('connMsg','Zur Schnittstellenänderung zuerst USB trennen.','warn');return}st.iface=$('iface').value;lsSet('elmos8-iface',st.iface);renderStatus()});
 $('adapterType').addEventListener('change',async()=>{
  const adapter=$('adapterType');
  const selected=adapter.value;
  if(st.adapterAuto){adapter.value=st.adapterKind;renderStatus();return;}
  if(selected===st.adapterKind)return;
  if(st.port){
   adapter.value=st.adapterKind;
   adapter.disabled=true;
   const disconnected=await disconnect();
   if(!disconnected){
    renderStatus();
    return;
   }
   reconnectSsp3OnUsb=false;
  }
  st.adapterKind=selected;
  adapter.value=selected;
  if(selected==='bridge'&&st.iface==='spi'){
   st.iface=$('iface').value='plc';
   lsSet('elmos8-iface',st.iface);
  }
  st.adapterAuto=false;if($('adapterAuto'))$('adapterAuto').checked=false;lsSet('elmos-adapter-auto-v2','0');
  lsSet('elmos-adapter-type-v1',selected);
  show('connMsg','Wähle den USB-Port für '+adapter.selectedOptions[0].textContent+'.');
  renderStatus();
 });
 const confirmedSsp3Baud=lsGet('ssp3-confirmed-baud');
 if(!demoEnabled&&$('adapterType').value==='ssp3'&&
    Array.from($('baud').options).some(option=>option.value===confirmedSsp3Baud))
  $('baud').value=confirmedSsp3Baud;
 $('startRamMeasurement').addEventListener('click',()=>startRamMeasurement());
 $('readBlePin')?.addEventListener('click',()=>readBlePin());$('chooseBle')?.addEventListener('click',()=>chooseBle());$('choose').addEventListener('click',()=>choose());$('auto').addEventListener('click',()=>{setPreferredTransport('usb');return auto()});$('disconnect').addEventListener('click',()=>{cancelBleRetry();lsSet(bleRememberKey,'');autoReconnectSuppressed=true;cancelAutoReconnect();reconnectSsp3OnUsb=false;return disconnect()});$('sensorReconnectButton').addEventListener('click',()=>reinitializeGuidedConnection().catch(e=>show('connMsg',e.message,'warn')));
 $('sensorReconnectExport').addEventListener('click',()=>$('plcStartupLogExport').click());
 for(const [id,step] of [['brSupplyDown',-1],['brSupplyUp',1]]){
  $(id).addEventListener('click',()=>{
   const index=BRIDGE_SUPPLY_ORDER.indexOf(bridgeSupplyCode(st.afe0));
   const next=BRIDGE_SUPPLY_ORDER[index+step];
   if(index<0||next===undefined||$(id).disabled)return;
   commitBridgeSupply(next).catch(e=>show('writeMsg',e.message,'error'));
  });
 }
 filterProfiles.forEach(([label],index)=>$('afeFilterProfile').add(new Option(label,String(index))));
 $('afeFilterProfile').addEventListener('change',event=>{
  if(event.target.value!=='')void applyFilterProfile(Number(event.target.value));
 });
 for(const [id,value] of [['bridgePolarityNormal',0],['bridgePolarityInverted',1]]){
  $(id).addEventListener('click',()=>{
   if($(id).disabled||!Number.isInteger(st.afe)||((st.afe>>>12)&1)===value)return;
   if(!window.confirm('Brückenpolarität ändern? SIP und SIN werden vor PGA1 vertauscht. Neue Kalibrierung erforderlich; bisherige Messpunkte und DSP-Prüfung werden verworfen. Nur RAM, kein EEPROM-Schreiben.'))return;
   void commitGain({...st.staged,bridgeInvert:value}).catch(e=>show('writeMsg',e.message,'error'));
  });
 }
 $('brSupplyRead').addEventListener('click',()=>refreshBridgeSupply());
 $('readNow').addEventListener('click',()=>withProgress('ADC-Werte werden gelesen',()=>readADC()).catch(e=>show('adcMsg','ADC: '+e.message,'error')));$('live').addEventListener('click',()=>{if(st.live){st.manualLivePause=true;stopLive()}else{st.manualLivePause=false;startLive()}});
 for(const k of ['pga1','pga2','offset']){
  $(k+'Down').addEventListener('click',()=>stepAFE(k,-1));
  $(k+'Up').addEventListener('click',()=>stepAFE(k,1))
 }
  $('chipDiagRead').addEventListener('click',()=>runChipDiagnostics('Manuelle Diagnose').catch(e=>show('connMsg','Chipdiagnose: '+e.message,'warn')));
 $('chipDiagExport').addEventListener('click',()=>{
  if(!st.chipDiag)return show('connMsg','Zuerst eine Chipdiagnose durchführen.','warn');
  download('ELMOS_E70311_Chipdiagnose_'+Date.now()+'.json',JSON.stringify({
   ...st.chipDiag,interpretation:formatChipDiag(st.chipDiag),lastPlcReply:st.lastPlcReply,
   usbLog:st.log.slice(-120),crc8Note:'Byte aufgezeichnet; unabhängige Validierung ausstehend'
  },null,2))
 });
 $('readBoot').addEventListener('click',()=>readBoot().catch(e=>logging('Boot-Prüfung: '+e.message)));$('readRegs').addEventListener('click',()=>registerDump());
 $('capLo').addEventListener('click',()=>capture('lo'));$('capHi').addEventListener('click',()=>capture('hi'));$('verify').addEventListener('click',()=>verify());
 $('exportJSON').addEventListener('click',()=>download('ELMOS_Kalibrierprotokoll_'+Date.now()+'.json',JSON.stringify(report(),null,2)));
 $('exportDiag').addEventListener('click',()=>download('ELMOS_USB_Diagnose_'+Date.now()+'.json',JSON.stringify(report(),null,2)));
 $('exportCSV').addEventListener('click',()=>download('ELMOS_ADC_'+Date.now()+'.csv','\uFEFFZeit;ADC_S;ADC_T;ADC_TC;Quelle;PGA1;PGA2;Offset;Brueckenpolaritaet\n'+st.history.map(v=>[v.time,v.adc_s,v.adc_t,v.adc_tc,v.source,v.gains.pga1,v.gains.pga2,v.gains.offset,v.gains.bridgeInvert===undefined?'':v.gains.bridgeInvert?'invertiert':'normal'].join(';')).join('\n'),'text/csv;charset=utf-8'));
 Object.assign(HELP,{sorder:'Polynomgrad für die Druck-Kennlinie. Höhere Grade brauchen mehr unabhängige Messpunkte und bergen ein erhöhtes Überanpassungsrisiko.',torder:'Temperaturkompensation. Bei Ordnung 0 wird der bestehende Temperaturpfad im Chip beibehalten. Für Ordnung 1–3 sind Messpunkte bei verschiedenen Temperaturen nötig.',nvm:'Permanenter NVM-Speicher. Ein Stromausfall während der Programmierung kann trotz Schutz der Schnittstellenregister einen CRC-Fehler erzeugen. Vorher Backup und RAM-Test durchführen.'});
 // A native browser dialog runs BEFORE a pending Back/Reload/Close navigation.
 // Only protect unfinished work; no custom toast after the page is gone.
 function shouldConfirmPageLeave(state){
  const hardwareBusy=!!(state.nvmWorking||state.nvmAttempting||state.calTask||state.writing);
  const unsavedCalibration=!state.nvmDone&&(
   (Array.isArray(state.calpoints)&&state.calpoints.length>0)||
   !!state.calfit||!!state.calStaged||!!state.calVerified||!!state.calImage
  );
  const unsavedProgramPlan=!!(state.outputOnlyPlan||state.restorePlan)&&!state.nvmDone;
  return hardwareBusy||unsavedCalibration||unsavedProgramPlan;
 }
 window.addEventListener('beforeunload',e=>{
  if(!programmerBusy&&!recoveryBlocked()&&!shouldConfirmPageLeave(st))return;
  e.preventDefault();
  e.returnValue=''; // Edge/Chromium compatibility; the browser controls the dialog text.
 });
 const tip=$('tip');document.querySelectorAll('.help').forEach(el=>{el.setAttribute('tabindex','0');el.addEventListener('mouseenter',e=>tooltip(e,el));el.addEventListener('mousemove',e=>placeTip(e));el.addEventListener('mouseleave',()=>tip.classList.remove('visible'));el.addEventListener('focus',e=>tooltip(e,el));el.addEventListener('blur',()=>tip.classList.remove('visible'))});function tooltip(e,el){if(!tipEnabled)return;const message=HELP[el.dataset.help];if(!message){tip.classList.remove('visible');return}tip.textContent=message;tip.classList.add('visible');placeTip(e)}function placeTip(e){if(!tip.classList.contains('visible'))return;const rect=e.target?.getBoundingClientRect?.()||{left:25,top:25,bottom:42};const width=tip.offsetWidth||310,height=tip.offsetHeight||80;const left=Math.max(10,Math.min(window.innerWidth-width-10,rect.left));let top=rect.top-height-9;if(top<10)top=rect.bottom+9;tip.style.left=left+'px';tip.style.top=Math.max(10,Math.min(window.innerHeight-height-10,top))+'px'}
 if(demoEnabled){
  $('demoNotice').hidden=false;
  $('adapterType').options[0].textContent='Simulierter E703.11';
  window.addEventListener('DOMContentLoaded',()=>{
   setTimeout(()=>connect(demoPort,false).catch(e=>show('connMsg','Demo konnte nicht starten: '+e.message,'error')),0);
  },{once:true});
 }else if(!webSerialAvailable()){
  $('browserNoticeText').textContent=webSerialMessage();
  $('browserNotice').hidden=false;
  $('browserNoticeClose').addEventListener('click',()=>{
   $('browserNotice').hidden=true;
   $('adapterType').focus();
  });
  show('connMsg',webSerialMessage(),'warn');
 }else{
  navigator.serial.addEventListener('disconnect',async event=>{
   if(!st.port||event.target!==st.port)return;
   const lostPort=st.port;
   logging('USB-/COM-Port entfernt; alten Sensorstatus und Schreibfreigaben sperren.');
   cancelAutoReconnect();stopLive();
   st.chip=false;st.uid=null;st.nvmBackup=null;st.nvmBackupVerified=false;
   st.nvmDone=false;st.calStaged=false;st.calVerified=false;
   st.calImage=null;st.programmedSnapshot=null;
   st.expertOutputPlan=null;st.outputOnlyPlan=null;st.restorePlan=null;
   erasePoints();renderStatus();
   window.ELMOS_GUIDED?.onSensorReset?.({portDisconnected:true});
   window.ELMOS_ARCHIVE?.interrupted('USB-/COM-Port physisch entfernt');
   const closed=await disconnect();
   if(!closed&&st.port===lostPort){
    // The OS may refuse port.close after physical removal.
    st.port=null;st.readerAlive=false;st.programmerConfirmed=false;st.chip=false;st.uid=null;st.mode='offline';
    st.nvmBackup=null;st.nvmBackupVerified=false;st.calStaged=false;
    st.calVerified=false;st.calImage=null;st.nvmDone=false;
    st.expertOutputPlan=null;st.outputOnlyPlan=null;st.restorePlan=null;
    st.readOnlySensor=null;st.reader=null;st.closing=false;renderStatus();
   }
   scheduleAutoReconnect(1600);
  });
  navigator.serial.addEventListener('connect',async event=>{
   if(preferredTransport()==='ble')return;
   if(programmerBusy||programmerViewOpen||$('sscRecoveryDialog')?.open)return;
   if(autoReconnectEnabled&&!autoReconnectSuppressed){
    scheduleAutoReconnect(750);
    return;
   }
   if(st.adapterAuto){
    if(!autoReconnectSuppressed&&!st.port&&!autoReconnectBlocked()&&usbProgrammerFamily(event.target.getInfo?.()||{}))await auto();
    return;
   }
   if(!reconnectSsp3OnUsb||$('adapterType').value!=='ssp3'||event.target.getInfo?.().usbVendorId!==0x0403)return;
   if(st.port){
    if(st.readerAlive||st.closing||!st.adapterNoReply)return;
    if(!await disconnect())return;
   }
   if(!st.port&&reconnectSsp3OnUsb)await auto();
  });
 }
 try{
  expert=ELMOS_EXPERT.init({st,CAL,readReg,readRegisterList,readCalibrationUid,nvmScan,download,show,stopLive,startLive,lsGet,lsSet,renderFlowState,verificationComplete,withProgress,factoryResetEligible,factoryResetWrite,factoryResetVerify,fullRestoreWrite,fullRestoreVerify,directAnalogWrite,parameterRamWrite,parameterNvmWrite,parameterEditorEligible,aodoSdaRamTest,aodoSdaNvmPlan,aodoSdaNvmStatus,aodoSdaPostBootCheck,getActiveDSPRange,getSuggestedOutputRange:()=>activeStandardReference()||ramAodoDisplayReference()});
  ELMOS_ALARM_EDITOR.init({st,CAL,hasCurrentNvmBackup,applyAlarmRam,renderFlowState,show,nvmTransportSupported,getActiveDSPRange});
 }catch(error){
  show('connMsg','Softwareinitialisierung fehlgeschlagen: '+error.message+' · Bitte Seite vollständig neu laden (Ctrl+F5). USB wurde nicht geöffnet.','error');
  for(const id of ['choose','auto','sensorReconnectButton','nvmProgram'])$(id).disabled=true;
  console.error('ELMOS UI initialization:',error);
  return;
 }
 // Read-only guide bridge: uses the same ADC/DSP samples as the classic UI.
 function guidedTelemetry(){
  const online=!!(st.port&&st.chip);
  const nowMs=Date.now();
  const adc=online&&st.adc&&nowMs-st.adc.time<5000?st.adc:null;
  const dsp=online&&st.dsp&&nowMs-st.dsp.time<5000&&!st.dspError?st.dsp:null;
  const ref=effectiveMeasurementReference(), sensor=measurementValue(dsp?.raw??null,ref).sensorPercent;
  return {
   online,live:!!st.live,mode:st.mode,adcS:adc?.s??null,adcT:adc?.t??null,adcTC:adc?.tc??null,svddCode:bridgeSupplyCode(st.afe0),afe0:st.afe0,afe2:st.regs[0x1E]??null,
   adcTime:adc?.time??null,dspRaw:dsp?.raw??null,dspTime:dsp?.time??null,
   sensorValue:sensor,unit:sensor===null?null:'%',outputLimit:ref.limit,
   range:ref.source?{min:0,max:100,kind:ref.source}:null,
   gains:{...st.staged},nvmConfirmed:!!st.nvmDone,
   // These are editable desired values, NOT voltages measured on AODO.
   voltageTargets:{vdd:Number($('psscVdd').value),s0:Number($('psscS0').value),s1:Number($('psscS1').value)}
  };
 }
 function guidedAfeStats(since){
  const start=Number.isFinite(since)?since:Date.now();
  const selected=st.history.filter(item=>Date.parse(item.time)>=start&&
   (item.source==='usb'||(ptcDev&&demoEnabled&&selectedTemperatureSource()!=='internal'&&item.source==='Demo'))&&Number.isFinite(item.adc_s)&&
   item.gains?.pga1===st.staged.pga1&&item.gains?.pga2===st.staged.pga2&&item.gains?.offset===st.staged.offset&&item.gains?.bridgeInvert===st.staged.bridgeInvert);
  if(!selected.length)return {count:0,min:null,max:null,hub:null,limitExceeded:false};
  const readings=selected.map(item=>item.adc_s);
  const min=Math.min(...readings),max=Math.max(...readings);
  return {count:readings.length,min,max,hub:max-min,limitExceeded:readings.some(v=>v<=-32768||v>=32767)};
 }

 // The logger reserves the read-only measurement path for its entire session.
 let logResumeLive=false;
 async function archiveStartTelemetry(){
  if(!st.port||!st.chip||st.calTask||st.writing||st.nvmWorking||st.testLogging)
   throw Error('Sensor ist nicht frei für eine Log-Aufzeichnung.');
  logResumeLive=!!st.live&&!st.manualLivePause;
  stopLive();
  if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
  if(!st.port||!st.chip)throw Error('Sensor während Startvorbereitung getrennt');
  st.testLogging=true;st.calTask=true;
  renderFlowState();
 }
 function archiveStopTelemetry(){
  const resume=logResumeLive;
  logResumeLive=false;
  if(!st.testLogging)return;
  st.testLogging=false;st.calTask=false;
  renderFlowState();
  if(resume&&st.port&&st.chip&&!st.manualLivePause)startLive();
  else renderStatus();
 }
 // Archive bridge: read-only data acquisition; the original NVM write gates stay unchanged.
 function archiveVoltages(){
  const chosenVdd=Number($('psscVdd').value),s0=Number($('psscS0').value),s1=Number($('psscS1').value);
  const code=bridgeSupplyCode(st.afe0);
  const measuredV=null;
  return {
   externalVdd:{measuredV,configuredV:Number.isFinite(chosenVdd)?chosenVdd:null,
    measuredSource:null,source:'Nur VDD-Sollwert verfügbar; keine externe Istspannungsmessung erfasst'},
   bridgeSvdd:{measuredV:null,derivedNominalV:Number.isInteger(code)&&code<3?BRIDGE_VOLTAGES[code]:null,
    rawRegister:st.afe0,source:'CFG_AFE0 Bits 1:0, abgeleitet und nicht elektrisch gemessen'},
   analogOutput:{measuredV:null,s0TargetV:Number.isFinite(s0)?s0:null,
    s1TargetV:Number.isFinite(s1)?s1:null,source:'Ausgangs-Sollwerte, keine AODO-Messung'},
   ssp3PowerThreshold:{measuredV:null,source:'PWR_ON-Schwelle ist keine Versorgungsspannung'}
  };
 }
 function archiveMeta(){
  let userId=null;
  const word=st.nvmBackup?.[30];
  if(Number.isInteger(word))userId='0x'+h(word,2);
  if(!userId){
   try{const value=requestedNvmUserId();if(value!==undefined)userId='0x'+formatNvmUserId(value,'hex')}catch(_){}
  }
  return {
   online:!!st.chip,uid:st.uid?.hex||null,customUID:userId,nvmDone:!!st.nvmDone,calVerified:!!st.calVerified,
   software:{version:document.body.dataset.appVersion||'nicht angegeben',url:location.href,
    userAgent:navigator.userAgent,local:location.protocol==='file:',demo:demoEnabled},
   equipment:{adapter:demoEnabled?'Demo':st.adapterKind==='ssp3'?'ELMOS SSP3':st.adapterKind==='bridge'?(st.bridgeBoard||'DIY-Programmer'):st.adapterKind,
    adapterKind:st.adapterKind,board:st.adapterKind==='bridge'?st.bridgeBoard:null,
    // SSP3 .VERSION or USB bridge firmware: not a version of the E703.11 sensor.
    firmware:st.firmware,adapterFirmware:st.adapterKind==='bridge'?(String(debugTrace.versionReply?.raw||'').match(/\b[vV](\d+(?:\.\d+)+)\b/)?.[1]||null):st.firmware,serialPort:serialPortInfo(st.port),
    interface:st.iface,plcAddress:'0x'+h(st.plcAddress),plcAddressVerified:st.plcAddressVerified,
    supply:archiveVoltages()}
  };
 }
 async function archiveCaptureConfig(){
  if(!st.port||!st.chip||st.calTask||st.writing||st.nvmWorking)
   throw Error('Konfiguration nur bei freiem, verbundenem Sensor lesbar');
  const wasLive=st.live&&!st.manualLivePause;
  stopLive();
  if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
  const errors=[],words={};
  try{
   // All documented configuration, calibration and diagnostic RAM locations.
   const addresses=[...new Set([...LOCKED,0x0E,0x14,0x16,0x18,0x1A,0x1C,0x1E,
    0x26,0x28,0x2A,0x2E,0x30,0x32,0x36,0x38,0x50,0x52,...CAL_REGS])];
   if(fastBleRamAvailable(true)){
    const values=await readRegisterList(addresses,readReg,true);
    addresses.forEach((address,i)=>{words['0x'+h(address)]=values[i]});
   }else for(const address of addresses){
    try{words['0x'+h(address)]=await readReg(address)}
    catch(e){errors.push({register:'0x'+h(address),error:e.message})}
   }
   // A fresh NVM scan invalidates the output-only plan. If the exact 64-word
   // backup is already proven for this port/session/UID, reuse that immutable
   // snapshot here. The actual NVM writer independently re-reads before write.
   const verifiedAlready=hasCurrentNvmBackup();
   const readOK=verifiedAlready||await nvmScan({expertRead:true});
   const nvm=readOK&&st.nvmBackupVerified&&st.nvmBackup?.length===64?
    {words:st.nvmBackup.slice(),crc8Validated:true,crc16Validated:true}: {words:null,crc8Validated:false,crc16Validated:false};
   if(!readOK)errors.push({stage:'nvm_scan',error:'Vollständiges NVM nicht bestätigt'});
   return {at:new Date().toISOString(),ram:{words},nvm,errors,
    uid:st.uid?.hex||null,configuredUserId:nvm.words?'0x'+h(nvm.words[30],2):null,
    supply:archiveVoltages()};
  }finally{if(wasLive&&st.port&&st.chip&&!st.manualLivePause)startLive()}
 }
 async function archiveMeasure(count,options={}){
  const loggerOwner=options.testLogger===true&&st.testLogging;
  if(!st.chip||!st.port||(st.calTask&&!loggerOwner)||st.writing||st.nvmWorking||
   (st.testLogging&&!loggerOwner))throw Error('Sensor nicht messbereit');
  if(!Number.isInteger(count)||count<1||count>100)throw Error('Ungültige Anzahl Samples');
  const spacingMs=options.sampleSpacingMs==null?40:Number(options.sampleSpacingMs);
  if(!Number.isInteger(spacingMs)||spacingMs<0||spacingMs>60000)
   throw Error('Ungültiger Abstand der Einzelmessungen');
  const wasLive=!loggerOwner&&st.live&&!st.manualLivePause;
  if(!loggerOwner){st.calTask=true;stopLive()}
  if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
  const samples=[],errors=[];let registerSnapshot=null;
  const ref=effectiveMeasurementReference(),refSignature=JSON.stringify(ref);
  const readOptional=async(address)=>{
   try{return P.sign16(await readReg(address))}
   catch(e){errors.push({at:new Date().toISOString(),register:'0x'+h(address),message:e.message});return null}
  };
  try{
   if(options.captureRegisters===true){
     const addresses=[...new Set([...LOCKED,0x0E,0x14,0x16,0x18,0x1A,0x1C,0x1E,...CAL_REGS])],words={};
     const snapshotErrors=[];
     try{const values=await readRegisterList(addresses,readReg,true);addresses.forEach((a,i)=>{if(Number.isInteger(values[i]))words['0x'+h(a)]=values[i]})}
     catch(e){snapshotErrors.push(String(e.message||e))}
     registerSnapshot={at:new Date().toISOString(),uid:st.uid?.hex||null,words,complete:addresses.every(a=>Number.isInteger(words['0x'+h(a)])),errors:snapshotErrors};
    }
   for(let i=0;i<count;i++){
    if(st.iface==='i2c'&&st.adapterKind==='bridge')await triggerSingleMeasurement({capture:true});
    if(homeNavigationAbortRequested){const error=Error('Messung für die Rückkehr zur Hauptseite abgebrochen.');error.rawSamples=samples.slice();throw error}
    // Every actual sample is retained; no averaging before archiving.
    const one={at:new Date().toISOString(),
     adcS:await readOptional(0x2A),adcT:await readOptional(0x28),adcTC:await readOptional(0x26),
     dspS:await readOptional(0x30),dspT:await readOptional(0x2E),
     statusSync:await readOptional(0x32),chipStatus:await readOptional(0x36)};
    Object.assign(one,measurementValue(one.dspS,ref));
    samples.push(one);
    if(homeNavigationAbortRequested){const error=Error('Messung für die Rückkehr zur Hauptseite abgebrochen.');error.rawSamples=samples.slice();throw error}
    if(i<count-1&&spacingMs>0)await sleep(spacingMs);
   }
   const median=key=>{
    const arr=samples.map(x=>x[key]).filter(Number.isFinite).sort((a,b)=>a-b);
    if(!arr.length)return null;
    return arr.length%2?arr[(arr.length-1)/2]:(arr[arr.length/2-1]+arr[arr.length/2])/2;
   };
   const adcS=median('adcS'),adcT=median('adcT'),adcTC=median('adcTC'),
    dspS=median('dspS'),dspT=median('dspT');
   if(loggerOwner?[adcS,adcT,adcTC,dspS,dspT].every(v=>!Number.isFinite(v)):options.rawCharacterization===true?(!Number.isFinite(adcS)||!Number.isFinite(adcT)):(!Number.isFinite(adcS)||!Number.isFinite(dspS))){
    const error=Error('Druck-ADC oder DSP_S nicht lesbar');
    error.rawSamples=samples.slice();error.partialReadErrors=errors.slice();throw error;
   }
   if(JSON.stringify(effectiveMeasurementReference())!==refSignature){
    const error=Error('Sensor oder DSP-Referenz während der Messung geändert. Messung erneut starten.');
    error.rawSamples=samples.slice();throw error;
   }
   const measured=measurementValue(dspS,ref);
   return {at:new Date().toISOString(),samples,errors,count,
    adcS,adcT,adcTC,dspS,dspT,...measured,registerSnapshot,
    dspReference:ref,
    pressureConversion:ref.source==='ram'?'Aktuelle RAM-Zuordnung (DSP-Verifikation separat beachten)':
     ref.source==='profile'?'Gespeichertes, bestätigtes Sensorprofil':
     ref.source==='standard'?'AODO-Rekonstruktion: 10–90 % VDD, DSP-Endwert auf 100 Digits gerundet':null,
    temperatureConversion:'Keine validierte Umrechnung von DSP_T auf °C',
    supply:archiveVoltages(),AFE:{...st.staged},ramAFE0:st.afe0,ramAFE1:st.afe,
    currentNvmCrc:st.nvmBackup?.[63]??null};
  }finally{
   if(!loggerOwner)st.calTask=false;
   renderStatus();
   if(wasLive&&st.chip&&st.port&&!st.manualLivePause)startLive();
  }
 }
 async function verifyArchiveResume(original,uid){
  const port=st.port,session=st.sessionIndex;
  const same=()=>!!port&&st.port===port&&st.sessionIndex===session&&st.chip&&st.uid?.hex===uid&&!st.closing;
  await waitForNewCalibrationIdle({blocker:newCalibrationBlocker,connected:same});
  if(!same()||nvmPendingWrite(uid))throw Error('Sensor nicht frei oder NVM-Schreibzustand ungeklärt.');
  if(!await nvmScan({expertRead:true,preview:true,skipDisplayProfile:true})||!same()||!hasCurrentNvmBackup()||!CAL.sameNvmImage(original?.nvm?.words,st.nvmBackup))throw Error('Original-NVM stimmt nicht mit der Nachmessung überein.');
  const resume=st.live&&!st.manualLivePause;stopLive();st.calTask=true;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(!same()||await readCalibrationUid()!==uid)throw Error('Sensor-UID gewechselt.');
   // Compare sensor measurement registers, not connection/boot control registers.
   for(const addr of [0x14,0x16,0x18,0x1A,0x1C,0x1E,...CAL_REGS]){
    const key='0x'+h(addr),expected=original?.ram?.words?.[key];
    if(!Number.isInteger(expected)||await readReg(addr)!==expected)throw Error('AFE/DSP-Messprofil nicht identisch: '+key+'. Keine automatische RAM- oder NVM-Änderung.');
   }
   if(!same()||await readCalibrationUid()!==uid)throw Error('Sensor während Prüfung gewechselt.');
   return true;
  }finally{st.calTask=false;if(resume&&same())startLive();renderStatus();}
 }
 // Standalone temperature characterization: no configuration or NVM writes.
 async function probeBridgeTemperatureInput(profile,original,guard,same){
  if(!hasCurrentNvmBackup()||!CAL.sameNvmImage(original,st.nvmBackup)||nvmPendingWrite(st.uid?.hex)||hasUnresolvedNvmJournal()||st.nvmArmUnsafePort===st.port||st.iface!=='plc'||st.mode!=='usb'||!st.programmerConfirmed||!st.plcAddressVerified||!(st.adapterKind==='ssp3'||st.bridgeGenericRam&&st.bridgeUserNvm)||profile[14]!==1||(profile[4]&0x100c)!==0x1008)throw Error('DSP-Eingangsmessung benötigt bestätigten Brückenmodus und kontinuierliche Messung.');
  const coupled=window.ELMOS_TEMPERATURE_ONLY.pressureTemperatureCoupled(original);
  const normalization=coupled?{to:original[31],tf:original[32]}:null;
  if(coupled&&(!normalization.tf||normalization.tf>32767||([4,26,30].some((a,i)=>((profile[a]^original[[16,27,29][i]])&[0x100c,0x00f0,0x0fff][i])!==0)&&!window.ELMOS_TEMPERATURE_ONLY.bridgeRpgaTransferNeeded(original,profile,CAL))))throw Error('Bestehende TK-Kompensation: nur nachweisbarer RPGA-Wechsel bei unveränderter Quelle zulässig.');
  const uid=st.uid.hex,addresses=[0x6C,0x6E,0x94,0x96,0x98,0x9A],indices=[31,32,51,52,53,54];
  const saved=await readRegisterList(addresses);
  if((await readRegisterList(CAL_REGS)).some((v,i)=>v!==original[31+i])||saved.some((v,i)=>v!==original[indices[i]]))throw Error('Temperatur-DSP vor Referenzmessung nicht identisch mit Original-NVM.');
  if(await readReg(0x66)!==original[11]||await readReg(0x68)!==original[12])throw Error('Werkstrimm der Shunt-Kompensation nicht bestätigt.');
  const oldScope=st.ramWriteScope,oldWriting=st.writing,stages=[];let dirty=false;
  const check=async()=>{await guard();if(await readCalibrationUid()!==uid||!same())throw Error('Sensor bei DSP-Eingangsmessung gewechselt.');};
  st.ramWriteScope='calibration';st.writing=true;
  try{
   await check();await ramGrant();
   for(const factor of [1,0.5]){
    const target=coupled?[normalization.to,normalization.tf,0,Math.round(0x4000*factor),0,0]:[0,Math.round(factor*4096),0,0x4000,0,0];
    for(let i=0;i<addresses.length;i++){await check();if(await readReg(addresses[i])!==target[i]){dirty=true;await maintWrite(addresses[i],target[i]);}if(await readReg(addresses[i])!==target[i])throw Error('DSP-Referenzregister Rücklesen fehlgeschlagen.');}
    await sleep(600);
    const samples=[];
    for(let i=0;i<7;i++){await check();const raw=await readFreshDevTemperature(0x28,4),tc=P.sign16(await readReg(0x26)),dsp=await readFreshDevTemperature(0x2E,16);samples.push({adcT:raw.value,adcTC:tc,dspT:dsp.value,statusDSP:dsp.status});if(i<6)await sleep(100);}
    stages.push({factor,samples,...(normalization?{normalization}:{})});
   }
   await check();
   const proof=window.ELMOS_TEMPERATURE_ONLY.bridgeInputEvidence(stages,35,normalization);
   if(!proof.ok)throw Error(proof.reason);
   const model=ELMOS_TEMPERATURE_AFE.correctedBridgeTemperature(proof.rawAdcT,proof.adcTC,original[11],original[12]);
   return {...proof,modelAdcT:model,modelDeltaDigits:proof.effectiveAdcT-model,factoryWords:{g01:original[11],g2off:original[12]}};
  }catch(e){e.temperatureDiagnostic={stage:'bridge-input-probe',uid,profile,original:original.slice(),stages,reason:e.message};throw e;}
  finally{
   try{
    if(dirty){if(!same()||await readCalibrationUid()!==uid||!same())throw Error('Sensoridentität für RAM-Rücksetzung nicht bestätigt.');await ramGrant();for(let i=0;i<addresses.length;i++){if(!same()||await readCalibrationUid()!==uid)throw Error('Sensor bei RAM-Rücksetzung gewechselt.');if(await readReg(addresses[i])!==saved[i])await maintWrite(addresses[i],saved[i]);if(await readReg(addresses[i])!==saved[i])throw Error('DSP-Originalregister Rücklesen fehlgeschlagen.');}}
   }catch(e){markSensorUnavailable('DSP-Referenzmessung: RAM-Rücksetzung nicht bestätigt: '+e.message);throw e;}
   finally{try{if(same())await ramLock();}finally{st.ramWriteScope=oldScope;st.writing=oldWriting;}}
  }
 }
 // Compare the old RPGA at the same physical temperature/pressure, then
 // restore the new gain. No EEPROM writes and no pressure AFE writes.
 async function temperatureOriginalAfeEvidence(profile,original,guard,same){
  const T=window.ELMOS_TEMPERATURE_ONLY,uid=st.uid?.hex;
  if(!T.bridgeRpgaTransferNeeded(original,profile,CAL)||!same()||!hasCurrentNvmBackup()||!CAL.sameNvmImage(original,st.nvmBackup)||nvmPendingWrite(uid)||hasUnresolvedNvmJournal()||st.nvmArmUnsafePort===st.port)throw Error('RPGA-Originalvergleich nicht freigegeben.');
  const oldWord=(profile[26]&~0xf0)|(original[27]&0xf0),newWord=profile[26];
  const oldScope=st.ramWriteScope,oldWriting=st.writing,oldTarget=st.devTemperatureWrite;
  const check=async()=>{await guard();if(!same()||await readCalibrationUid()!==uid||!same())throw Error('Sensor beim RPGA-Vergleich gewechselt.');};
  let dirty=false;
  const set=async word=>{await check();st.ramWriteScope='dev-temperature';st.writing=true;st.devTemperatureWrite={26:word};await ramGrant();if(await readReg(0x1A)!==word){dirty=true;await maintWrite(0x1A,word);}if(await readReg(0x1A)!==word)throw Error('RPGA-Rücklesen fehlgeschlagen.');await ramLock();await sleep(600);};
  try{
   if(await readReg(0x1A)!==newWord)throw Error('Neue RPGA-Stufe nicht bestätigt.');
   await set(oldWord);
   const oldProfile=await readCalibrationProfile();
   if(!T.bridgeRpgaTransferEligible(original,oldProfile,CAL)||oldProfile[26]!==oldWord)throw Error('Original-RPGA-Profil nicht bestätigt.');
   const bridgeInput=await probeBridgeTemperatureInput(oldProfile,original,guard,same);
   const samples=[];
   for(let i=0;i<5;i++){await check();const a=await readFreshDevTemperature(0x2A,2),d=await readFreshDevTemperature(0x30,8),t=await readFreshDevTemperature(0x28,4);samples.push({s:a.value,dspS:d.value,statusDSP:d.status,t:t.value});if(i<4)await sleep(80);}
   const median=k=>samples.map(p=>p[k]).sort((a,b)=>a-b)[2];
   if(Math.max(...samples.map(p=>p.s))-Math.min(...samples.map(p=>p.s))>35||samples.some(p=>Math.abs(p.t-bridgeInput.rawAdcT)>35||p.s<=-32768||p.s>=32767||p.dspS<=-32768||p.dspS>=32767||(p.statusDSP&0x0400)))throw Error('Original-RPGA-Vergleich instabil oder gesättigt.');
   return {uid,profile:oldProfile,source:'bridge',adcS:median('s'),adcT:bridgeInput.rawAdcT,adcTC:bridgeInput.adcTC,bridgeInput,samples,dspS:median('dspS')};
  }finally{
   try{if(dirty){if(!same()||await readCalibrationUid()!==uid||!same())throw Error('Sensor für RPGA-Rücksetzung nicht eindeutig.');st.ramWriteScope='dev-temperature';st.writing=true;st.devTemperatureWrite={26:newWord};await ramGrant();if(await readReg(0x1A)!==newWord)await maintWrite(0x1A,newWord);if(await readReg(0x1A)!==newWord)throw Error('Neue RPGA-Stufe nicht rückgelesen.');await ramLock();await sleep(600);if(JSON.stringify(await readCalibrationProfile())!==JSON.stringify(profile))throw Error('Neues Messprofil nicht wiederhergestellt.');}}
   catch(e){markSensorUnavailable('RPGA-Rücksetzung nicht bestätigt: '+e.message);throw e;}
   finally{try{if(same())await ramLock();}finally{st.ramWriteScope=oldScope;st.writing=oldWriting;st.devTemperatureWrite=oldTarget;}}
  }
 }
 async function temperatureOnlyCapture(expected,count=9,source='auto',compensatedInput=false){
  if(!['auto','internal','bridge','external'].includes(source))throw Error('Ungültige Temperaturquelle.');
  if(!Number.isInteger(count)||(count!==0&&count<3)||count>21)throw Error('Ungültige Samplezahl.');
  if(demoEnabled||!st.port||!st.chip||!st.uid?.hex||st.closing||st.calTask||st.writing||st.nvmWorking||st.afeWriteActive||st.powerCycleRunning||st.reinitRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.testLogging||st.calpoints.length||st.calStaged||window.ELMOS_ARCHIVE?.active)throw Error('Freier, erkannter Sensor erforderlich; laufenden Abgleich zuerst abschliessen.');
  const port=st.port,session=st.sessionIndex,uid=st.uid.hex,resume=st.live&&!st.manualLivePause;
  const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost;
  const guard=()=>{if(!same()||homeNavigationAbortRequested)throw Error('Messung abgebrochen oder Sensor gewechselt.');};
  if(expected&&expected.uid!==uid)throw Error('Andere Sensor-UID. Neue Messreihe erforderlich.');
  st.calTask=true;stopLive();renderStatus();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   guard();
   if(await readCalibrationUid()!==uid)throw Error('UID nicht bestätigt.');
   const profile=await readCalibrationProfile();
   const actualSource=CAL.temperatureSourceFromAfe2(profile[30]);
   const mode=profile[4]&12,sourceReady=(actualSource==='internal'&&mode===4)||(actualSource==='bridge'&&mode===8)||(actualSource==='external'&&mode===4);
   if(count===0){
    const original=hasCurrentNvmBackup()?st.nvmBackup:null;
    const pressureCoupled=!!original&&window.ELMOS_TEMPERATURE_ONLY.pressureTemperatureCoupled(original);
    const storedAfe=!!original&&sourceReady&&profile[14]===1&&CAL.PROFILE_REGS.every(([a,i])=>profile[a]===original[i]);
    const previousAfe=!!original&&!CAL.uncalibratedPressureBlank(original)&&CAL.temperatureSourceFromAfe2(original[29])===actualSource&&[4,26,30].every((a,i)=>((profile[a]^original[[16,27,29][i]])&[0x100c,0x00f0,0x0fff][i])===0);
    // Runtime communication bits can differ from EEPROM. Match the same
    // measurement-profile masks used by the NVM candidate, not all words.
    const pressureProfileOK=!!original&&CAL.PROFILE_REGS.every(([a,i])=>{const mask=a===4?0x100c:a===26?0x00f0:a===30?0x0fff:0;return ((profile[a]^original[i])&~mask)===0;});
    const coupledProfileOK=!pressureCoupled||[4,26,30].every((a,i)=>((profile[a]^original[[16,27,29][i]])&[0x100c,0x00f0,0x0fff][i])===0);
    let reuseAfe=pressureProfileOK&&coupledProfileOK&&sourceReady&&(profile[4]&3)===2&&profile[14]===1;
    let afeReason=reuseAfe?'':'Original-NVM, Druckprofil oder Temperaturquelle nicht bestätigt.';
    if(reuseAfe&&actualSource==='bridge'){
     const raw=await readFreshDevTemperature(0x28,4),A=ELMOS_TEMPERATURE_AFE;
     reuseAfe=(profile[4]&0x100c)===0x1008&&Math.abs(raw.value)<32767&&A.estimate({adc:raw.value,svdd:A.SUPPLIES[bridgeSupplyCode(profile[26])],afe0:profile[26],afe2:profile[30]}).valid;
     if(!reuseAfe)afeReason='Aktive Brücken-AFE, DSP-Modus oder ADC-Messbereich nicht gültig.';
    }
    guard();if(await readCalibrationUid()!==uid||JSON.stringify(await readCalibrationProfile())!==JSON.stringify(profile))throw Error('Sensor oder Messprofil geändert.');guard();
    return {uid,profile,source:actualSource,channel:'ADC_T',sourceReady,storedAfe,previousAfe,reuseAfe,afeReason,pressureCoupled,pressureReady:(profile[4]&3)===2,period:profile[14]};
   }
   if(!sourceReady||source!=='auto'&&source!==actualSource)throw Error('Temperaturquelle im Chip: '+temperatureSourceLabels[actualSource]+'. Ausgewähltes Profil zuerst im RAM einstellen und prüfen.');
   if((profile[4]&3)!==2||(profile[4]&12)===0)throw Error('Druck- und Temperatur-ADC müssen bereits aktiv sein. Keine automatische RAM-Änderung in diesem Modus.');
   if(profile[14]!==1&&profile[14]!==2)throw Error('Nur laufende oder einzeln ausgelöste Konversionen unterstützt.');
   if(expected&&JSON.stringify(expected.profile)!==JSON.stringify(profile))throw Error('AFE- oder Messprofil geändert. Neue Messreihe erforderlich.');
   const oldAfe=hasCurrentNvmBackup()&&window.ELMOS_TEMPERATURE_ONLY.bridgeRpgaTransferNeeded(st.nvmBackup,profile,CAL)?await temperatureOriginalAfeEvidence(profile,st.nvmBackup.slice(),guard,same):null;
   if(oldAfe&&!compensatedInput)throw Error('RPGA-Übertragung benötigt Temperaturkennlinie.');
   const samples=[];
   for(let i=0;i<count;i++){
    guard();
    // For single-conversion operation the existing measurement-start command
    // is permitted; it changes no calibration or configuration word.
    if(profile[14]===2){if(st.measurementPeriod!==2)throw Error('Messmodus nicht bestätigt. Sensor neu initialisieren.');await triggerSingleMeasurement({capture:true});}
    let fresh=false,s,t,tc;
    for(let k=0;k<24;k++){
     guard();
     const status=await readReg(0x36);
     if((status&6)===6){
      s=P.sign16(await readReg(0x2A));
      const syncS=await readReg(0x32);
      t=P.sign16(await readReg(0x28));
      const syncT=await readReg(0x32);
      tc=P.sign16(await readReg(0x26));
      if((syncS&2)&&(syncT&4)){fresh=true;break;}
     }
     await sleep(50);
    }
    if(!fresh)throw Error('Keine frischen ADC_S/ADC_T-Konversionen bestätigt.');
    if([s,t].some(v=>v<=-32768||v>=32767))throw Error('ADC-Sättigung; Messpunkt verworfen.');
    if(actualSource==='bridge'){const A=ELMOS_TEMPERATURE_AFE,svdd=A.SUPPLIES[bridgeSupplyCode(profile[26])];if(!A.estimate({adc:t,svdd,afe0:profile[26],afe2:profile[30]}).valid)throw Error('ADC_T ausserhalb des gültigen RPGA-/MUX-Bereichs. Keine automatische Gain-Änderung innerhalb der Messreihe.');}
    const dsp=await readFreshDevTemperature(0x30,8);
    if(dsp.value<=-32768||dsp.value>=32767||(dsp.status&0x0400)!==0)throw Error('Druck-DSP meldet Sättigung am Messpunkt.');
    samples.push({at:new Date().toISOString(),s,t,tc,dspS:dsp.value,statusDSP:dsp.status});
    if(i<count-1)await sleep(80);
   }
   guard();
   if(await readCalibrationUid()!==uid||JSON.stringify(await readCalibrationProfile())!==JSON.stringify(profile))throw Error('Sensor oder Messprofil während Aufnahme geändert.');
   guard();
   const median=k=>samples.map(p=>p[k]).sort((a,b)=>a-b)[Math.floor(count/2)];
   const spread=k=>Math.max(...samples.map(p=>p[k]))-Math.min(...samples.map(p=>p[k]));
   const point={uid,profile,source:actualSource,channel:'ADC_T',internalChannel:chipTemperatureChannel(profile[30],profile[4]),adcS:median('s'),adcT:median('t'),adcTC:median('tc'),spreadS:spread('s'),spreadT:spread('t'),samples,at:new Date().toISOString()};
   if(actualSource==='bridge'&&compensatedInput){if(!hasCurrentNvmBackup())throw Error('Original-NVM fehlt.');point.bridgeInput=await probeBridgeTemperatureInput(profile,st.nvmBackup.slice(),guard,same);if(Math.abs(point.bridgeInput.rawAdcT-point.adcT)>35)throw Error('Temperatur während Eingangsmessung verändert. Messpunkt erneut aufnehmen.');}
   if(oldAfe)point.oldAfe=oldAfe;
   if(hasCurrentNvmBackup())point.pressureProof=window.ELMOS_TEMPERATURE_ONLY.pressurePointEvidence(st.nvmBackup,point,CAL);
   return point;
  }finally{st.calTask=false;renderStatus();if(resume&&same())startLive();}
 }
 window.ELMOS_TEMPERATURE_ONLY_CAPTURE=temperatureOnlyCapture;
 // Optional explicit AFE setup via the existing, guarded experimental path.
 // Never switch source just by selecting an option in the plan.
 let temperatureOnlyOriginal=null,temperatureNvmProof=null;
 function temperatureNvmStartupBlock(){
  if(st.psscRamRecovery||st.coldStartAfeRestored)return 'Temporäre Recovery aktiv. Vor dauerhaftem Speichern ist ein bestätigter normaler Sensorstart erforderlich.';
  if(st.adapterKind==='bridge'&&!bridgeColdStartVerified())return 'Vor dauerhaftem Speichern ist ein bestätigter Sensor-Kaltstart erforderlich.';
  if(!hasCurrentNvmBackup()||!CAL.oneWireStartupStatus(st.nvmBackup).ok)return 'Original-NVM oder One-Wire-Startprofil nicht bestätigt.';
  if(st.bridgeColdStart?.first===true&&bridgeColdStartVerified())return 'Erstabgleich benötigt einen vollständigen Druck-/Temperaturabgleich.';
  if(CAL.oneWireStartupStatus(st.nvmBackup).requiresCookie&&!psscRecoveryProven()&&!bridgeColdStartVerified())return 'Bestätigter Kaltstartnachweis fehlt.';
  return '';
 }
 // Temperature measurements must not be collected on a session that is
 // already known to be ineligible for permanent storage.
 async function prepareTemperatureNvmStart(uid,onProgress,expectedOriginal=null){
  if(!window.ELMOS_TEMPERATURE_ONLY?.active?.()||!uid||st.uid?.hex!==uid||!st.chip||st.mode!=='usb'||st.iface!=='plc'||!st.programmerConfirmed||!st.plcAddressVerified||!(st.adapterKind==='ssp3'||st.bridgeUserNvm&&st.bridgeGenericRam&&st.bridgeCalibrationNvm)||!nvmTransportSupported())throw Error('Bestätigte NVM-fähige USB-/One-Wire-Verbindung erforderlich.');
  if(st.calTask||st.writing||st.nvmWorking||st.closing||hasUnresolvedNvmJournal()||nvmPendingWrite(uid)||st.nvmArmUnsafePort===st.port||st.calpoints.length||st.calStaged||window.ELMOS_ARCHIVE?.active)throw Error('Anderer Chipvorgang oder ungeklärter NVM-Schreibzustand. Kein Neustart.');
  const port=st.port,session=st.sessionIndex;
  const guard=async()=>{if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||!st.chip||st.closing||st.sensorLost||await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session)throw Error('Sensor/Verbindung geändert.');};
  onProgress?.('Original-NVM und Startfreigabe prüfen …');
  if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
  await guard();
  if(!hasCurrentNvmBackup())throw Error('Original-NVM nicht bestätigt.');
  const original=st.nvmBackup.slice();
  if(expectedOriginal&&!CAL.sameNvmImage(original,expectedOriginal))throw Error('Original-NVM seit Messreihe verändert. Messpunkte bleiben erhalten; kein Schreiben.');
  if(!CAL.oneWireStartupStatus(original).ok)throw Error('One-Wire-Startprofil nicht sicher. Kein Neustart und kein NVM-Schreiben.');
  if(!temperatureNvmStartupBlock())return {uid,original};
  if(st.bridgeColdStart?.first===true&&bridgeColdStartVerified()||verifiedBlankRamStart())throw Error('Erstabgleich benötigt einen vollständigen Druck-/Temperaturabgleich. Kein Neustart.');
  if(st.temperatureBaseline||temperatureNvmProof||temperatureOnlyOriginal)throw Error('Temporäres Temperaturprofil zuerst kontrolliert zurücksetzen.');
  if(st.adapterKind==='bridge'&&!st.sensorPowerEnabled)throw Error('Für den bestätigten Kaltstart die schaltbare Sensorversorgung am Programmer aktivieren. Messreihe bleibt erhalten.');
  if(st.adapterKind==='ssp3'&&!$('plcPowerConfirm').checked){
   if(!window.confirm('Wird dieser Sensor ausschliesslich über die schaltbare SSP3-VSUPPLY versorgt? Für den Temperaturabgleich ist ein echter Kaltstart erforderlich.'))throw Error('Sensorversorgung nicht bestätigt. Kein Neustart.');
   $('plcPowerConfirm').checked=true;
  }
  const path=st.adapterKind==='bridge'?'bridge-power':'ssp3-power';
  const pending=newCalibrationBlocker();if(pending)throw Error(pending.label+' läuft. Kein Neustart.');
  const priorPause=st.manualLivePause;st.manualLivePause=true;stopLive();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   await guard();
   onProgress?.('Sensor kontrolliert neu starten …');
   await reinitializeSensor({newCalibrationStart:path});
   await guard();
   if(!newCalibrationRestartProven(path,{port,session,uid,trials:st.startupTrials,powerResult:st.powerCycleResult,bridgeProof:st.bridgeColdStart}))throw Error('Normaler Sensorstart nicht bestätigt. NVM bleibt gesperrt.');
   onProgress?.('Original-NVM nach Neustart erneut lesen …');
   if(!await nvmScan({expertRead:true})||!hasCurrentNvmBackup()||!CAL.sameNvmImage(original,st.nvmBackup))throw Error('Original-NVM nach Neustart nicht unverändert bestätigt.');
   await guard();
   const block=temperatureNvmStartupBlock();if(block)throw Error(block);
   return {uid,original};
  }finally{st.manualLivePause=priorPause;renderStatus();if(!priorPause&&st.port===port&&st.sessionIndex===session&&st.chip&&!st.closing)startLive();}
 }
 // Read-only pressure baseline: diagnose normalization before temperature
 // measurements. Do not adjust pressure AFE or existing pressure coefficients.
 async function temperaturePressureDiagnostic(expectedUid){
  if(!window.ELMOS_TEMPERATURE_ONLY?.active?.()||!expectedUid||st.uid?.hex!==expectedUid||!st.chip||st.closing||st.calTask||st.writing||st.nvmWorking||st.sensorLost||!hasCurrentNvmBackup())throw Error('Sensor und Original-NVM für Druckprüfung nicht bestätigt.');
  const port=st.port,session=st.sessionIndex,original=st.nvmBackup.slice(),resume=st.live&&!st.manualLivePause;
  const guard=async()=>{if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==expectedUid||!st.chip||st.closing||st.sensorLost||!hasCurrentNvmBackup()||!CAL.sameNvmImage(original,st.nvmBackup)||await readCalibrationUid()!==expectedUid||st.port!==port||st.sessionIndex!==session)throw Error('Sensor oder Original-NVM während Druckprüfung geändert.');};
  st.calTask=true;stopLive();renderStatus();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await guard();
   const profile=await readCalibrationProfile(),ram=await readRegisterList(CAL_REGS);
   const coupled=window.ELMOS_TEMPERATURE_ONLY.pressureTemperatureCoupled(original);
   const diagnostic={uid:expectedUid,at:new Date().toISOString(),original,profile,ram,pressureCoupled:coupled,sO:CAL.fromQ(original[33],12),sF:CAL.fromQ(original[34],12),samples:[],reasons:[]};
   if((profile[4]&3)!==2||profile[14]!==1)diagnostic.reasons.push('Druck-DSP oder kontinuierliche Messung nicht aktiv.');
   if(ram.some((v,i)=>v!==original[31+i]))diagnostic.reasons.push('DSP-Koeffizienten im RAM weichen vom Original-NVM ab.');
   for(const [addr,i] of CAL.PROFILE_REGS){const mask=addr===4?0x100c:addr===26?0x00f0:addr===30?0x0fff:0;if(((profile[addr]^original[i])&~mask)!==0)diagnostic.reasons.push('Druckmessprofil weicht von NVM-Wort '+i+' ab.');}
   if(coupled&&[4,26,30].some((a,i)=>((profile[a]^original[[16,27,29][i]])&[0x100c,0x00f0,0x0fff][i])!==0)){
    const T=window.ELMOS_TEMPERATURE_ONLY;
    if(!T.bridgeRpgaTransferNeeded(original,profile,CAL))diagnostic.reasons.push('Bestehende TK-Kompensation: Quellenwechsel nicht übertragbar.');
    else if(!diagnostic.reasons.length){
     const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===expectedUid&&st.chip&&!st.closing&&!st.sensorLost;
     const oldAfe=await temperatureOriginalAfeEvidence(profile,original,guard,same),bridgeInput=await probeBridgeTemperatureInput(profile,original,guard,same),raw=await readFreshDevTemperature(0x2A,2);
     const pair={uid:expectedUid,profile,source:'bridge',adcS:raw.value,adcT:bridgeInput.rawAdcT,adcTC:bridgeInput.adcTC,bridgeInput,oldAfe};
     T.originalAfePoint(original,pair,CAL);
     diagnostic.rpgaTransferPending=true;diagnostic.originalAfeComparison=pair;diagnostic.ok=true;await guard();return diagnostic;
    }
   }
   if(!diagnostic.sF||CAL.uncalibratedPressureBlank(original))diagnostic.reasons.push('Kein bestätigter bestehender Druckabgleich.');
   if((profile[4]&3)===2&&profile[14]===1){
    for(let i=0;i<5;i++){
     await guard();
     const a=await readFreshDevTemperature(0x2A,2),d=await readFreshDevTemperature(0x30,8);
     let normT=0,temperatureInput=null;
     if(coupled){const rt=await readFreshDevTemperature(0x28,4),tc=P.sign16(await readReg(0x26)),source=CAL.temperatureSourceFromAfe2(profile[30]);temperatureInput=source==='bridge'?ELMOS_TEMPERATURE_AFE.correctedBridgeTemperature(rt.value,tc,original[11],original[12]):rt.value;normT=CAL.fromQ(original[32],12)*temperatureInput/32768+CAL.fromQ(original[31],12);}
     diagnostic.samples.push({adcS:a.value,dspS:d.value,statusADC:a.status,statusDSP:d.status,normT,temperatureInput,normS:diagnostic.sF*a.value/32768+diagnostic.sO});
    }
    if(diagnostic.samples.some(p=>p.adcS<=-32768||p.adcS>=32767))diagnostic.reasons.push('ADC_S gesättigt.');
    diagnostic.pressureProof=diagnostic.samples.map(p=>window.ELMOS_TEMPERATURE_ONLY.pressureSampleEvidence(original,p,CAL,p.normT,coupled));
    if(diagnostic.pressureProof.some(p=>!p.ok))diagnostic.reasons.push('Druckmodell nicht bestätigt: '+diagnostic.pressureProof.find(p=>!p.ok).reason);
    if(diagnostic.samples.some(p=>p.dspS<=-32768||p.dspS>=32767||(p.statusDSP&0x0400)!==0))diagnostic.reasons.push('DSP-Sättigung gemeldet (STATUS/DSP_S).');
   }
   await guard();if(JSON.stringify(await readCalibrationProfile())!==JSON.stringify(profile))throw Error('Messprofil während Druckprüfung verändert.');
   diagnostic.ok=diagnostic.reasons.length===0;
   return diagnostic;
  }finally{st.calTask=false;renderStatus();if(resume&&st.port===port&&st.sessionIndex===session&&st.chip&&!st.closing)startLive();}
 }
 window.ELMOS_TEMPERATURE_ONLY_SOURCE=Object.freeze({
  prepareStart:prepareTemperatureNvmStart,
  pressureDiagnostic:temperaturePressureDiagnostic,
  retryStart:async(identity,points,settings,referenceC,original,autoAfe,onProgress)=>{
   if(!identity?.uid||!Array.isArray(original)||original.length!==64||!Array.isArray(points)||points.length<2)throw Error('Messreihe oder Original-NVM fehlt.');
   if(st.uid?.hex!==identity.uid||nvmPendingWrite(identity.uid)||hasUnresolvedNvmJournal()||st.nvmArmUnsafePort===st.port)throw Error('Sensoridentität oder NVM-Schreibzustand nicht bestätigt. Kein Neustart.');
   const api=window.ELMOS_TEMPERATURE_ONLY_SOURCE;
   onProgress?.('Geprüftes RAM-Profil kontrolliert zurücksetzen …');
   await api.restore();
   await prepareTemperatureNvmStart(identity.uid,onProgress,original);
   let current=await api.inspect();
   if(JSON.stringify(current.profile)!==JSON.stringify(identity.profile)&&identity.source==='bridge'){
    const code=autoAfe?.measurement?.code;
    if(autoAfe?.uid!==identity.uid||!Number.isInteger(code)||code<0||code>15||JSON.stringify(autoAfe.profile)!==JSON.stringify(identity.profile))throw Error('Ursprüngliche RPGA-Stufe nicht eindeutig. Messreihe bleibt erhalten.');
    onProgress?.('Ursprüngliche RPGA-Stufe wiederherstellen (keine neue Auto-AFE-Suche) …');
    temperatureOnlyOriginal=current;
    await configureHardwareTemperature({source:'bridge',svddCode:bridgeSupplyCode(current.profile[26]),minTemp:settings.min,maxTemp:settings.max},code,referenceC,onProgress,true);
    current=await api.inspect();
   }
   if(current.uid!==identity.uid||JSON.stringify(current.profile)!==JSON.stringify(identity.profile))throw Error('Messprofil nach Neustart nicht identisch. Keine Übernahme alter Messpunkte in ein anderes Profil.');
   onProgress?.('DSP am unveränderten Prüfpunkt erneut prüfen …');
   return api.verifyNvm(identity,points,settings,referenceC,onProgress);
  },
  inspect:async({loadStored=false}={})=>{
   if(loadStored&&!hasCurrentNvmBackup()){
    if(!window.ELMOS_TEMPERATURE_ONLY?.active?.()||!st.chip||!st.port||!st.uid?.hex||st.closing||st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.reinitRunning||st.powerCycleRunning||st.afeWriteActive||st.sensorLost||hasUnresolvedNvmJournal()||nvmPendingWrite(st.uid.hex)||st.nvmArmUnsafePort===st.port)throw Error('Original-NVM kann momentan nicht sicher gelesen werden.');
    const uid=st.uid.hex,port=st.port,session=st.sessionIndex;
    if(!await nvmScan({expertRead:true})||!hasCurrentNvmBackup()||st.uid?.hex!==uid||st.port!==port||st.sessionIndex!==session)throw Error('Gespeicherter Abgleich konnte nicht bestätigt werden.');
   }
   return temperatureOnlyCapture(null,0);
  },
  nvmReview:async(identity)=>{
   if(!identity?.uid||!identity.profile||demoEnabled)throw Error('Reale Messreihe mit bestätigter UID erforderlich.');
   if(st.calTask||st.writing||st.nvmWorking||st.closing||st.calpoints.length||st.calStaged||window.ELMOS_ARCHIVE?.active)throw Error('Anderer Chipvorgang aktiv.');
   const first=await temperatureOnlyCapture(null,0);
   if(first.uid!==identity.uid||JSON.stringify(first.profile)!==JSON.stringify(identity.profile))throw Error('Sensor oder Messprofil seit der Messung geändert. Zielplan vor RAM-Rücksetzung erstellen.');
   if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
   if(!hasCurrentNvmBackup())throw Error('Original-NVM/UID nicht bestätigt.');
   const port=st.port,session=st.sessionIndex,uid=st.uid?.hex,original=st.nvmBackup.slice(),resume=st.live&&!st.manualLivePause;
   if(uid!==identity.uid||st.calTask||st.writing||st.nvmWorking||st.closing)throw Error('Sensor gewechselt oder beschäftigt.');
   st.calTask=true;stopLive();renderStatus();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session)throw Error('Sensor gewechselt.');
    const profile=await readCalibrationProfile();
    if(JSON.stringify(profile)!==JSON.stringify(identity.profile))throw Error('Messprofil seit Messreihe geändert.');
    for(let i=0;i<CAL_REGS.length;i++)if(await readReg(CAL_REGS[i])!==original[31+i])throw Error('DSP-Koeffizienten RAM/NVM unterschiedlich. Kein Zielplan ohne bestätigte Ausgangskalibrierung.');
    if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session||!hasCurrentNvmBackup()||!CAL.sameNvmImage(original,st.nvmBackup))throw Error('UID oder NVM-Basis geändert.');
    return {uid,original,profile};
   }finally{st.calTask=false;renderStatus();if(resume&&st.port===port&&st.sessionIndex===session&&st.chip&&!st.closing)startLive();}
  },
  verifyNvm:async(identity,points,settings,referenceC,onProgress)=>{
   if(!window.ELMOS_TEMPERATURE_ONLY?.active?.()||!identity?.uid||!Number.isFinite(referenceC)||referenceC< -40||referenceC>125||settings.mode==='zero'&&!settings.useTypicalTke)throw Error('Temperaturkennlinie mit unabhängigem Referenzpunkt erforderlich.');
   if(st.mode!=='usb'||st.iface!=='plc'||!(st.adapterKind==='ssp3'||st.bridgeUserNvm&&st.bridgeGenericRam&&st.bridgeCalibrationNvm)||!st.programmerConfirmed||!st.plcAddressVerified||!nvmTransportSupported()||st.calTask||st.writing||st.nvmWorking||st.closing||nvmPendingWrite(identity.uid)||st.nvmArmUnsafePort===st.port)throw Error('Freie und bestätigte NVM-fähige USB-/One-Wire-Verbindung erforderlich.');

   if(!Array.isArray(points)||points.length<2||points.some(p=>p.uid!==identity.uid||JSON.stringify(p.profile)!==JSON.stringify(identity.profile)))throw Error('Messreihe nicht eindeutig.');
   const temps=points.map(p=>p.temperature),min=Math.min(...temps),max=Math.max(...temps);
   const extrapolation=referenceC<min||referenceC>max;
   const separation=Math.min(Math.max(0.5,Number(settings.tolerance)||0.5),(max-min)/4);
   if(temps.some(t=>Math.abs(t-referenceC)<separation))throw Error('Prüftemperatur muss mindestens '+separation.toFixed(2)+' K von den Kalibrierpunkten entfernt sein. Der vorgeschlagene Mittelpunkt ist nicht vorgeschrieben.');
   if(!hasCurrentNvmBackup())await nvmScan({expertRead:true});
   if(!hasCurrentNvmBackup()||st.uid?.hex!==identity.uid)throw Error('Original-NVM oder UID nicht bestätigt.');
   const port=st.port,session=st.sessionIndex,uid=identity.uid,before=st.nvmBackup.slice();
   const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost;
   const guard=async()=>{if(!same()||await readCalibrationUid()!==uid||!same())throw Error('Sensor gewechselt.');};
   const resume=st.live&&!st.manualLivePause;
   let saved=null,dirty=false,temperatureDiagnostic=null;
   temperatureNvmProof=null;st.calTask=true;st.writing=true;st.ramWriteScope='calibration';stopLive();renderStatus();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await guard();
    const profile=await readCalibrationProfile();if(JSON.stringify(profile)!==JSON.stringify(identity.profile))throw Error('Messprofil verändert.');
    saved=await readRegisterList(CAL_REGS);
    if(saved.some((v,i)=>v!==before[31+i]))throw Error('DSP-RAM/NVM vor Verifikation unterschiedlich.');
    const plan=window.ELMOS_TEMPERATURE_ONLY.buildNvmCandidate(before,profile,points,settings,CAL);
    if(plan.stats.maxTemperatureErrorC>0.5||plan.stats.maxPressureDriftDigits>100)throw Error('Quantisierter Fit ausserhalb Freigabetoleranz.');
    const normal=plan.after.slice();for(const i of [16,27,29])normal[i]=before[i];normal[63]=CAL.crc16(normal);CAL.protectStartupCommunication(before,normal,{interfaceMode:st.iface});
    if(profile[14]!==1)throw Error('DSP-Prüfung benötigt kontinuierliche Messung.');
    if(plan.remap&&extrapolation)throw Error('RPGA-Übertragung: unabhängigen Prüfpunkt innerhalb des gemessenen Temperaturbereichs wählen.');
    const oldAfe=plan.remap?await temperatureOriginalAfeEvidence(profile,before,guard,same):null;
    const beforeDsp=oldAfe?{value:oldAfe.dspS,status:oldAfe.samples[2].statusDSP}:await readFreshDevTemperature(0x30,8);
    const beforeRaw=oldAfe?{value:oldAfe.adcS}:await readFreshDevTemperature(0x2A,2);
    const bridgeProbe=identity.source==='bridge'?await probeBridgeTemperatureInput(profile,before,guard,same):null;
    if(plan.remap){
     const raw=await readFreshDevTemperature(0x2A,2),T=window.ELMOS_TEMPERATURE_ONLY;
     const pair=T.originalAfePoint(before,{uid,profile,source:'bridge',adcS:raw.value,adcT:bridgeProbe.rawAdcT,adcTC:bridgeProbe.adcTC,bridgeInput:bridgeProbe,oldAfe},CAL);
     const newNorm=CAL.fromQ(plan.after[32],12)*pair.newInput/32768+CAL.fromQ(plan.after[31],12);
     T.checkRpgaTransfer(before.slice(35,51),plan.remap,pair.oldNorm,newNorm,CAL);
    }
    const baselineCoupled=window.ELMOS_TEMPERATURE_ONLY.pressureTemperatureCoupled(before);
    const baselineInput=baselineCoupled?(oldAfe?oldAfe.bridgeInput.effectiveAdcT:bridgeProbe?bridgeProbe.effectiveAdcT:(await readFreshDevTemperature(0x28,4)).value):0;
    const baselineNorm=baselineCoupled?CAL.fromQ(before[32],12)*baselineInput/32768+CAL.fromQ(before[31],12):0;
    const baselinePressure=window.ELMOS_TEMPERATURE_ONLY.pressureSampleEvidence(before,{adcS:beforeRaw.value,dspS:beforeDsp.value,statusDSP:beforeDsp.status},CAL,baselineNorm,baselineCoupled);
    if(!baselinePressure.ok)throw Error('Druck-DSP vor Temperaturkorrektur nicht bestätigt: '+baselinePressure.reason);
    await ramGrant();
    for(let i=0;i<CAL_REGS.length;i++){await guard();if(saved[i]!==plan.after[31+i]){dirty=true;await maintWrite(CAL_REGS[i],plan.after[31+i]);}if(await readReg(CAL_REGS[i])!==plan.after[31+i])throw Error('DSP-RAM-Rücklesen fehlgeschlagen.');}
    await sleep(300);
    const readings=[];
    temperatureDiagnostic={uid,referenceC,profile,bridgeProbe,oldAfe,remap:plan.remap||null,original:before.slice(),target:plan.after.slice(),readings,startedAt:new Date().toISOString(),reason:null};
    const settlingStart=Date.now(),settlingTimeout=20000;
    let stable=false;
    for(let i=0;i<100&&Date.now()-settlingStart<settlingTimeout;i++){
     await guard();
     const t=await readFreshDevTemperature(0x2E,0x10),d=await readFreshDevTemperature(0x30,8);
     if((t.status|d.status)&0x0400||[t.value,d.value].some(v=>v<=-32768||v>=32767))throw Error('DSP-Sättigung bei Nachmessung.');
     const rawT=await readFreshDevTemperature(0x28,4),rawS=await readFreshDevTemperature(0x2A,2);
     const effectiveAdcT=bridgeProbe?bridgeProbe.effectiveAdcT:rawT.value;
     const normT=CAL.fromQ(plan.after[32],12)*effectiveAdcT/32768+CAL.fromQ(plan.after[31],12);
     const normS=CAL.fromQ(plan.after[34],12)*rawS.value/32768+CAL.fromQ(plan.after[33],12);
     if([rawT.value,rawS.value].some(v=>v<=-32768||v>=32767)||!Number.isFinite(normT)||normT< -1||normT>32767/32768)throw Error('ADC/Temperatur-Normalisierung am Prüfpunkt ausserhalb des gültigen Bereichs. NVM bleibt gesperrt.');
     const pressureProof=window.ELMOS_TEMPERATURE_ONLY.pressureSampleEvidence(plan.after,{adcS:rawS.value,dspS:d.value,statusDSP:d.status},CAL,normT,true);
     if(!pressureProof.ok)throw Error('Druck-DSP am Prüfpunkt nicht bestätigt: '+pressureProof.reason);
     if(identity.source==='bridge'){const A=ELMOS_TEMPERATURE_AFE,svdd=A.SUPPLIES[bridgeSupplyCode(profile[26])];if(!A.estimate({adc:rawT.value,svdd,afe0:profile[26],afe2:profile[30]}).valid)throw Error('PTC-Prüfpunkt ausserhalb des gültigen RPGA-/MUX-Bereichs. NVM bleibt gesperrt.');}
     const actualC=CAL.dspTemperatureCelsius(t.value);
     const expectedS=settings.mode==='temp'?beforeDsp.value:plan.reference.dspDigits;
     const modelDigits=32768*plan.after.slice(51,55).reduce((sum,w,k)=>sum+CAL.fromQ(w,15)*normT**k,0);
     const modelC=CAL.dspTemperatureCelsius(Math.round(modelDigits));
     const reading={elapsedMs:Date.now()-settlingStart,actualC,modelC:bridgeProbe&&Math.abs(rawT.value-bridgeProbe.rawAdcT)>35?null:modelC,effectiveAdcT,dspT:t.value,dspS:d.value,expectedS,statusT:t.status,statusS:d.status,adcT:rawT.value,adcS:rawS.value,normT,normS,pressureProof};
     readings.push(reading);
     const windowResult=window.ELMOS_TEMPERATURE_ONLY.temperatureVerificationWindow(readings,referenceC);
     temperatureDiagnostic.window=windowResult;
     onProgress?.('DSP stabilisieren: '+actualC?.toFixed(2)+' °C / Referenz '+referenceC.toFixed(2)+' °C · ADC-Modell '+modelC?.toFixed(2)+' °C · '+Math.round(reading.elapsedMs/1000)+' s');
     if(windowResult.ok){stable=true;break;}
     await sleep(150);
    }
    if(!stable){
     const last=readings.at(-1);
     throw Error('DSP-Prüfung nach Stabilisierung nicht bestanden: Temperatur '+(last?.actualC?.toFixed(2)??'—')+' °C, ADC-Modell '+(last?.modelC?.toFixed(2)??'—')+' °C, Referenz '+referenceC.toFixed(2)+' °C, DSP_S '+(last?.dspS??'—')+' / '+(last?Math.round(last.expectedS):'—')+'. Referenz und Temperaturgleichgewicht prüfen; Diagnose-JSON exportieren.');
    }
    await guard();if(JSON.stringify(await readCalibrationProfile())!==JSON.stringify(profile))throw Error('Messprofil verändert.');
    const proof={port,session,uid,profile,plan,bridgeProbe,readings:readings.slice(-5),referenceC,extrapolation,at:Date.now(),saved,settings:structuredClone(settings),points:structuredClone(points)};
    temperatureNvmProof=proof;return {uid,readings:proof.readings,settling:temperatureDiagnostic,referenceC,extrapolation,changes:plan.changes,stats:plan.stats,original:before.slice(),nvmBlock:temperatureNvmStartupBlock()};
   }catch(e){
    if(temperatureDiagnostic){temperatureDiagnostic.reason=e.message;e.temperatureDiagnostic=temperatureDiagnostic;}
    if(dirty&&saved&&same()){
     try{await guard();await ramGrant();for(let i=0;i<CAL_REGS.length;i++){if(await readReg(CAL_REGS[i])!==saved[i])await maintWrite(CAL_REGS[i],saved[i]);if(await readReg(CAL_REGS[i])!==saved[i])throw Error('DSP-Rücksetzung nicht bestätigt.');}}
     catch(err){markSensorUnavailable('DSP-Rücksetzung nicht bestätigt: '+err.message);throw Error(e.message+' · '+err.message);}
    }
    throw e;
   }finally{try{await ramLock()}finally{st.ramWriteScope=null;st.calTask=false;st.writing=false;renderStatus();if(resume&&same())startLive();}}
  },
  saveNvm:async()=>{
   const p=temperatureNvmProof;
   if(!p||!window.ELMOS_TEMPERATURE_ONLY?.active?.()||st.port!==p.port||st.sessionIndex!==p.session||st.uid?.hex!==p.uid||!hasCurrentNvmBackup()||!CAL.sameNvmImage(st.nvmBackup,p.plan.before)||st.calTask||st.writing||st.nvmWorking||st.closing||nvmPendingWrite(p.uid))throw Error('DSP-Prüfung oder NVM-Basis nicht mehr bestätigt.');
   const block=temperatureNvmStartupBlock();if(block)throw Error(block);
   if(!window.confirm('Geprüfte Temperaturkoeffizienten'+(p.settings.useTypicalTke?' und vorgegebenen TK E (Druckkoeffizienten)':'')+' dauerhaft in Sensor '+p.uid+' speichern? Original-NVM wird gesichert.'))return {cancelled:true};
   $('nvmAutoBackup').checked=true;
   st.calImage={before:p.plan.before,after:p.plan.after,changes:p.plan.changes,temperatureOnly:true};
   const result=await nvmProgram();
   if(result?.verified){temperatureOnlyOriginal=null;temperatureNvmProof=null;const safe=!st.nvmArmUnsafePort&&!nvmPendingWrite(p.uid);if(safe){try{await finishSensorArchive(p.uid)}catch(e){result.archiveWarning=true;logging('Temperatur-NVM: Archivabschluss fehlgeschlagen: '+e.message);}}return {...result,safeToRestart:safe};}
   throw Error($('nvmMsg').textContent||'NVM nicht verifiziert.');
  },
  configure:async(profile,temperature,onProgress)=>{
   if(!['bridge','external'].includes(profile?.source))throw Error('Nur Brücke und EOC können hier temporär eingestellt werden.');
   if(!st.chip||!st.port||st.calTask||st.writing||st.nvmWorking||st.closing||st.calpoints.length||st.calStaged||st.temperatureBaseline||storedCalibrationCheckpoint(st.uid?.hex)||window.ELMOS_ARCHIVE?.active)throw Error('Freier Sensor ohne Abgleichentwurf oder temporäres Temperaturprofil erforderlich.');
   const before=await temperatureOnlyCapture(null,0);
   if(hasCurrentNvmBackup()&&window.ELMOS_TEMPERATURE_ONLY.pressureTemperatureCoupled(st.nvmBackup)&&!(profile.source==='bridge'&&before.source==='bridge'&&window.ELMOS_TEMPERATURE_ONLY.bridgeRpgaTransferEligible(st.nvmBackup,before.profile,CAL)&&((before.profile[26]^st.nvmBackup[27])&0xf0)===0))throw Error('Bestehende TK-Kompensation: nur RPGA-Wechsel bei unveränderter Brückenquelle und bestätigtem Originalprofil unterstützt.');
   if(!before.pressureReady||before.period!==1)throw Error('Für die Temperatur-AFE-Einstellung muss der Druck-ADC kontinuierlich messen.');
   if(before.source===profile.source&&before.sourceReady&&!profile.autoMeasured)return before;
   const svddCode=bridgeSupplyCode(before.profile[26]);
   const model={...profile,svddCode};
   const code=model.source==='bridge'?null:ELMOS_EXTERNAL_AFE.plan(model).best;
   if(model.source==='external'&&!code)throw Error('EOC-Modell liegt ausserhalb des spezifizierten Messbereichs.');
   temperatureOnlyOriginal=before;
   const setup=await configureHardwareTemperature(model,code,temperature,onProgress,true);
   const confirmed=await temperatureOnlyCapture(null,0);
   return {...confirmed,setup:{measurement:setup.measurement,finalProbe:setup.finalProbe,probes:setup.probes,warnings:setup.warnings,plan:setup.plan}};
  },
  restore:async()=>{
   const p=temperatureNvmProof;
   if(p){
    if(nvmPendingWrite(p.uid)||st.nvmArmUnsafePort===st.port)throw Error('NVM-Schreibzustand zuerst lesend klären. Kein Neustart.');
    if(st.port!==p.port||st.sessionIndex!==p.session||st.uid?.hex!==p.uid||!st.chip||st.calTask||st.writing||st.nvmWorking)throw Error('Ursprüngliche DSP-Sitzung für Rücksetzung erforderlich.');
    const resume=st.live&&!st.manualLivePause;stopLive();st.calTask=true;st.writing=true;st.ramWriteScope='calibration';
    try{if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});if(await readCalibrationUid()!==p.uid)throw Error('UID geändert.');await ramGrant();for(let i=0;i<CAL_REGS.length;i++){if(await readReg(CAL_REGS[i])!==p.saved[i])await maintWrite(CAL_REGS[i],p.saved[i]);if(await readReg(CAL_REGS[i])!==p.saved[i])throw Error('DSP-Rücksetzung nicht bestätigt.');}temperatureNvmProof=null;}
    finally{try{await ramLock()}finally{st.ramWriteScope=null;st.calTask=false;st.writing=false;renderStatus();if(resume&&st.chip&&!st.closing)startLive();}}
   }
   if(!temperatureOnlyOriginal)return;
   if(!st.chip||!st.port||st.calTask||st.writing||st.nvmWorking||st.closing)throw Error('Sensor für RAM-Rücksetzung verbinden.');
   if(temperatureOnlyOriginal.uid!==st.uid?.hex)throw Error('Ursprünglichen Sensor für RAM-Rücksetzung verbinden.');
   const b=st.temperatureBaseline;
   if(b&&b.uid===st.uid?.hex&&b.session===st.sessionIndex&&b.port===st.port)await restoreTemperatureRam();
   const after=await temperatureOnlyCapture(null,0);
   if(after.uid!==temperatureOnlyOriginal.uid||JSON.stringify(after.profile)!==JSON.stringify(temperatureOnlyOriginal.profile))throw Error('Ursprüngliches Messprofil nicht bestätigt. Sensor kontrolliert stromlos machen, neu verbinden und Rücksetzung erneut prüfen.');
   temperatureOnlyOriginal=null;
  }
 });
 window.ELMOS_ARCHIVE_BRIDGE=Object.freeze({
  verifyResume:verifyArchiveResume,meta:archiveMeta,digitalRange:getActiveDSPRange,measurementReference:effectiveMeasurementReference,initial:archiveCaptureConfig,final:archiveCaptureConfig,measure:archiveMeasure,
  startTelemetry:archiveStartTelemetry,stopTelemetry:archiveStopTelemetry
 });

 async function finishSensorArchive(uid){
  const archive=window.ELMOS_ARCHIVE;
  if(archive?.active){
   if(!['calibration','output'].includes(archive.current.type)||archive.current.chipUID!==uid)
    throw Error('Das offene Archivprotokoll gehört nicht zu diesem Sensorabgleich.');
   const snapshot=st.programmedSnapshot;
   const verified=snapshot?.session===st.sessionIndex&&snapshot.data.uid===uid;
   await archive.finalise(verified?'completed':'incomplete',{snapshot:verified?snapshot.data:null});
  }
 }

 // New calibration only: a fresh power-start is distinct from a communication retry.
 function newCalibrationPowerPath({adapter,iface,powerEnabled,ssp3Confirmed}){
  if(adapter==='ssp3'&&iface==='plc'&&ssp3Confirmed)return 'ssp3-power';
  if(adapter==='bridge'&&['plc','i2c'].includes(iface)&&powerEnabled)return 'bridge-power';
  return 'manual';
 }
 function newCalibrationRestartProven(path,{port,session,uid,trials=[],powerResult,bridgeProof,manualConfirmed=false}){
  const matching=x=>x?.port===port&&x.session===session;
  if(path==='ssp3-power')return [...trials,powerResult].some(x=>matching(x)&&x.powerRestored===true&&x.readVerified===true&&x.verifiedUid===uid);
  if(path==='bridge-power')return !!(matching(bridgeProof)&&bridgeProof.uid===uid);
  return path==='manual'&&manualConfirmed===true;
 }
 let newCalibrationBusy=false;
 // Wait for the actual task owner; never reset foreign busy flags.
 function newCalibrationBlocker(){
  if(nvmPendingWrite(st.uid?.hex))return {label:'Ungeklärter NVM-Schreibzustand – zuerst NVM-Recovery prüfen',wait:false};
  if(st.nvmWorking||st.nvmAttempting||st.nvmRechecking)return {label:'NVM-Programmierung oder -Prüfung',wait:false};
  if(window.ELMOS_TEST_LOGGER?.isBusy())return {label:'Test / Logging',wait:false};
  if(st.closing)return {label:'USB-Verbindung wird geschlossen',wait:false};
  if(st.afeWriteActive||(st.writing&&st.ramWriteScope!=='backup'))return {label:'RAM-Schreibvorgang',wait:false};
  if(usbConnectBusy||postConnectProfileBusy||st.ramWriteScope==='display-profile')return {label:'Verbindungsaufbau / NVM-Anzeigeprüfung',wait:true};
  if(st.ramWriteScope==='backup')return {label:'NVM-Lesung',wait:true};
  if(st.reinitRunning||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.ramMeasurementStarting||autoReconnectBusy)return {label:'Sensorinitialisierung',wait:true};
  if(st.diagRunning||st.bridgeReadBusy)return {label:'Registerdiagnose',wait:true};
  if(st.calTask||st.writing)return {label:'Messung oder Sensorvorgang'+(st.ramWriteScope?' ('+st.ramWriteScope+')':''),wait:false};
  return null;
 }
 async function waitForNewCalibrationIdle({blocker,connected,cancelled=()=>false,onWait=()=>{},pause=sleep,now=Date.now,timeout=45000}){
  const deadline=now()+timeout;
  for(;;){
   if(cancelled())throw Error('Start des neuen Abgleichs abgebrochen. Kein Sensorneustart ausgelöst.');
   if(!connected())throw Error('Sensorverbindung hat sich geändert. Bitte erneut verbinden.');
   const pending=blocker();
   if(!pending)return;
   if(!pending.wait)throw Error(pending.label+' läuft. Vorgang regulär abschliessen und erneut versuchen.');
   if(now()>=deadline)throw Error(pending.label+' noch nicht beendet. Bitte erneut versuchen oder Verbindung & Diagnose öffnen.');
   onWait(pending.label);
   await pause(200);
  }
 }
 // Default only for a positively identified pressure-blank device, never on connect.
 async function applyFirstCalibrationFilter(words){
  if(!CAL.uncalibratedPressureBlank(words))return;
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  const current=()=>!!uid&&st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&!st.closing&&hasCurrentNvmBackup()&&st.nvmBackup===words;
  if(!current()||await readCalibrationUid()!==uid)throw Error('Original-NVM oder Sensoridentität für ADC-Standardpreset nicht bestätigt.');
  const target=[0x59A3,0x319A,0x01F4];
  const matches=values=>Array.isArray(values)&&values.length===target.length&&target.every((word,i)=>values[i]===word);
  const index=filterProfiles.findIndex(([,values])=>matches(values));
  if(index<0)throw Error('ADC-Standardpreset fehlt im dokumentierten Filterkatalog.');
  st.filterWords=await readFilterProfile();
  if(!current()||await readCalibrationUid()!==uid)throw Error('Sensor während Filterlesung gewechselt.');
  renderFilterProfile();
  if(!matches(st.filterWords)){
   if($('afeFilterProfile').disabled)throw Error('ADC-Standardpreset kann mit diesem Programmer bzw. seiner Firmware nicht ins RAM übernommen werden.');
   await applyFilterProfile(index);
   if(!current()||await readCalibrationUid()!==uid||!matches(await readFilterProfile()))throw Error('ADC-Standardpreset konnte nicht bestätigt werden. Filter und Programmer prüfen.');
  }
  logging('Erstabgleich: ADC-Standardpreset Bessel · 190 Hz · 8 kS/s · 14 Bit im RAM bestätigt. Kein NVM-Schreiben.');
 }
 // Restore live acquisition only after a verified calibration start; keep failure pauses.
 function calibrationLivePauseAfterStart(priorPause,restartStarted,calibrationReady){return calibrationReady?false:restartStarted?true:priorPause;}
 function freshCalibrationRamMatches(words,ram,pairs,bootMatches,blank=false,firstProof=false){
 if(!Array.isArray(words)||words.length!==64)return false;
 return pairs.every(([address,index])=>{
  const actual=ram[address],original=words[index];
  if(!Number.isInteger(actual)||!Number.isInteger(original))return false;
  if(actual===original)return true;
  if(address===6||address===10)return bootMatches(address,actual);
  // Only the documented pressure-blank startup activation, never a
  // temperature, AFE, coefficient, filter, alarm or output modification.
  if(blank&&address===4&&(original&3)===0&&actual===(original|2))return true;
  if(blank&&address===14&&original===0&&actual===1)return true;
  // The verified first-calibration startup only enables the mandatory AFE bit.
  if(blank&&firstProof&&address===0x1C&&actual===(original|0x0800))return true;
  return false;
 });
}
 async function tryReuseCalibrationStart({port,session,uid,onPhase,draft}){
  // A connected sensor is not by itself a cold-start proof. Never create
  // or promote a proof here; the firmware independently gates NVM writes.
  const firstProof=bridgeColdStartVerified()&&st.bridgeColdStart?.first===true&&hasCurrentNvmBackup()&&
   st.nvmBackupProof?.source==='ram-initialization'&&CAL.uncalibratedPressureBlank(st.nvmBackup);
  if(st.adapterKind!=='bridge'||st.bridgeBoard!=='ESP32-C3 SuperMini'||st.iface!=='plc'||!st.sensorPowerEnabled||
     !st.programmerConfirmed||!st.plcAddressVerified||!bridgeColdStartVerified()||(st.bridgeColdStart?.first&&!firstProof)||
     (st.coldStartAfeRestored&&!firstProof)||st.readOnlySensor||st.nvmDone||st.calStaged||st.calfit||st.calpoints.length||draft||
     st.calibrationRamWorkspace||st.calibrationPreflight||st.temperatureBaseline||st.restorePlan||st.outputOnlyPlan||st.alarmOnlyPlan)return null;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost&&bridgeColdStartVerified();
  const started=Date.now();
  onPhase?.('Bestehende Sensorverbindung prüfen');
  if(!current()||await readCalibrationUid()!==uid||!current())throw Error('Sensoridentität vor Schnellstart nicht bestätigt.');
  let reuse=false;
  if(hasCurrentNvmBackup()){
   const cached=st.nvmBackup,wasTask=st.calTask,wasWriting=st.writing;
   st.calTask=true;st.writing=true;st.ramWriteScope='backup';stopLive();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    if(current()&&await readCalibrationUid()===uid&&st.nvmBackup===cached){
     const boot=await bootSnapshot();
     if((boot[6]&4)&&(boot[10]&0x100)&&P.plcAddressFromConfig(boot[6],boot[10])===st.plcAddress){
      const locked=await exchange('NVM DISARM');
      if(/^# NVM DISARMED\r?$/m.test(locked)&&!/^\s*!/m.test(locked)){
       let match=true;for(const i of [0,1,15,16,17,18,19,20,63]){if(!current()||await nvmReadWord(i*2)!==cached[i]){match=false;break;}}
       reuse=match&&!(await readReg(0x46)&0x40)&&await readCalibrationUid()===uid&&current()&&hasCurrentNvmBackup()&&st.nvmBackup===cached;
      }
     }
    }
   }catch(e){logging('Schnellstart-Cache nicht bestätigt: '+e.message);throw e;}
   finally{st.ramWriteScope=null;st.calTask=wasTask;st.writing=wasWriting;}
   if(reuse){perf.add('nvmReuse');perf.add('nvmSavedWords',67);onPhase?.('Geprüftes Original-NVM wiederverwendet');}
   else if(!current())throw Error('Sensorverbindung während Cache-Prüfung geändert.');
  }
  if(!reuse){
   st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;
   onPhase?.('Original-NVM lesen');
   if(!await nvmScan({expertRead:true,fastBleRead:true,skipDisplayProfile:true,onPhase,labProgress:(done,total)=>onPhase?.('Original-NVM lesen',done,total)})||!hasCurrentNvmBackup()||!current())throw Error('Original-NVM für Schnellstart nicht bestätigt. '+($('backupMsg')?.textContent||'Sensorverbindung prüfen.'));
  }
  const words=st.nvmBackup;
  // Working RAM mappings already used by calibration, boot, output and alarm paths.
  const pairs=[...CAL.PROFILE_REGS,[6,17],[8,18],[10,19],[12,20],[16,22],[0x6A,30],...CAL_REGS.map((a,i)=>[a,31+i]),...[0x9C,0x9E,0xA0,0xA2,0xA4,0xA6,0xA8,0xAA].map((a,i)=>[a,55+i])];
  onPhase?.('RAM mit Original-NVM vergleichen');
  const addresses=[...new Set(pairs.map(([a])=>a))],values=await readRegisterList(addresses),ram=Object.fromEntries(addresses.map((a,i)=>[a,values[i]]));
  if(!current()||await readCalibrationUid()!==uid||!current()||st.nvmBackup!==words||!hasCurrentNvmBackup())throw Error('Sensor oder Original-NVM während Schnellstart geändert.');
  const bootMatches=(a,v)=>CAL.oneWireBootRegisterMatches(words,v,a,{startupAccess:true,psscRecovery:st.psscRamRecovery,r5Handoff:!!st.bridgeR5Access});
  if(!freshCalibrationRamMatches(words,ram,pairs,bootMatches,CAL.uncalibratedPressureBlank(words),firstProof)){
   logging('Schnellstart: RAM weicht vom Original-NVM ab; bewährter Sensorneustart erforderlich ('+(Date.now()-started)+' ms).');return null;
  }
  // Reset software calibration state only after confirming physical RAM.
  if(firstProof&&((ram[R_AFE]&0x0800)===0||(ram[4]&3)!==2))return null;
  resetNvmUserId();erasePoints();st.nvmDone=false;st.programmedSnapshot=null;st.restorePlan=null;st.profilePendingAFE=null;
  st.afe=ram[R_AFE];st.staged={...decodeSafeAFE(st.afe)};st.filterWords=filterRegisters.map(a=>ram[a]);st.afe0=ram[0x1A];st.boot=Object.fromEntries(LOCKED.map(a=>[a,ram[a]]));
  renderFilterProfile();gainSummary();
  logging('Schnellstart: bestehender Kaltstartnachweis, UID, CRC8/CRC16 und RAM bestätigt; kein Sensorneustart ('+(Date.now()-started)+' ms).');
  return ram;
 }
 // A previously identified blank chip can complete the existing RAM start
 // using the same port/session/UID and actual PLC START evidence. Never
 // synthesize a cold-start proof or reuse one from a different attempt.
 async function initializeConnectedBlankForCalibration({port,session,uid,onPhase,draft}){
  const c=performanceBlankAccess,attempt=c?.attempt;
  if(!c||c.port!==port||c.session!==session||c.uid!==uid||attempt!==st.bridgePlcAttempts?.at(-1)||
     attempt?.result!=='chip-communication-confirmed'||attempt.uid!==uid||
     !ELMOS_BRIDGE_V2.blankPowerStartAcknowledged(attempt,{timingRequired:st.bridgeStartupTiming===true})||
     st.adapterKind!=='bridge'||st.bridgeBoard!=='ESP32-C3 SuperMini'||st.iface!=='plc'||!st.sensorPowerEnabled||
     !st.programmerConfirmed||!st.plcAddressVerified||!st.chip||!st.readerAlive||st.closing||st.sensorLost||
     st.nvmDone||st.calStaged||st.calfit||st.calpoints.length||draft||st.calibrationRamWorkspace||
     st.calibrationPreflight||st.temperatureBaseline||st.restorePlan||st.outputOnlyPlan||st.alarmOnlyPlan)return null;
  if(blankFirmwareHandoff(attempt)?.uid!==uid)return null;
  const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost;
  onPhase?.('Bereits verbundenen Sensor prüfen');
  if(!current()||await readCalibrationUid()!==uid||!current())throw Error('Sensoridentität für RAM-Schnellstart nicht bestätigt.');
  if(await readReg(R_AFE)!==0){logging('RAM-Schnellstart: AFE nicht mehr im Blank-Zustand.');return null;}
  if(!current())throw Error('Sensorverbindung geändert.');
  const started=Date.now();
  onPhase?.('Sensor ohne Neustart im RAM initialisieren');
  if(!await startEsp32BlankSensor(attempt,{initializeMeasurement:true,expectedUid:uid,onPhase})||!current()||!hasCurrentNvmBackup()||!CAL.uncalibratedPressureBlank(st.nvmBackup))throw Error('RAM-Schnellstart nicht bestätigt. Kein automatischer weiterer Neustart.');
  if(!bridgeColdStartVerified()&&!verifiedBlankRamStart())throw Error('Erstabgleichnachweis nicht bestätigt. Kein automatischer weiterer Neustart.');
  const profile=await readCalibrationProfile(),boot=await bootSnapshot();
  if(!current()||await readCalibrationUid()!==uid||!current()||!hasCurrentNvmBackup())throw Error('Sensoridentität nach RAM-Schnellstart nicht bestätigt.');
  resetNvmUserId();erasePoints();st.nvmDone=false;st.programmedSnapshot=null;st.restorePlan=null;st.profilePendingAFE=null;
  logging('RAM-Schnellstart: vorhandenen PLC START genutzt; kein zusätzlicher Sensorneustart; '+(Date.now()-started)+' ms.');
  return {...profile,...boot};
 }
 // A verified display profile describes the existing sensor, not the next calibration.
 // Reset only new calibration reference fields; keep live/NVM display profiles intact.
 function resetNewCalibrationReference(){
  $('calUnit').value='%';
  $('calUnitOther').value='';
  $('pmin').value='0';$('pmax').value='100';
  handleReferenceChange();
 }
 async function prepareNewCalibration({onWait,onPhase,isCancelled,seriesRetryArchiveId=null,preferSeriesFilter=false,preserveTemperatureSelection=false}={}){
  if(newCalibrationBusy)throw Error('Vorbereitung eines neuen Abgleichs läuft bereits.');
  if(!st.chip||!st.port||st.closing)throw Error('Zuerst Sensor verbinden.');
  newCalibrationBusy=true;cancelIdleProfile();
  let priorPause=null, restartStarted=false, calibrationReady=false;
  const priorUid=st.uid?.hex,port=st.port,session=st.sessionIndex;
  try{
   await waitForNewCalibrationIdle({blocker:newCalibrationBlocker,connected:()=>st.port===port&&st.sessionIndex===session&&st.chip&&st.uid?.hex===priorUid&&!st.closing,cancelled:isCancelled,onWait});
   if(isCancelled?.())throw Error('Start des neuen Abgleichs abgebrochen. Kein Sensorneustart ausgelöst.');
   if(newCalibrationBlocker())throw Error('Ein weiterer Sensorvorgang wurde gestartet. Bitte erneut versuchen.');
   onWait?.(null);
   priorPause=st.manualLivePause;
   if(demoEnabled){
    resetNvmUserId();clearNvmWriteFeedback();
    demoPort.clearPtcProfile();demoPort.reboot();
    st.ptcHardware=null;st.temperatureBaseline=null;st.calibrationPreflight=null;st.nvmDone=false;st.trend=[];st.history=[];erasePoints();
    resetDspRiskForNewCalibration();
    await readADC();resetNewCalibrationReference();calibrationReady=true;logging('Neuer Demo-Abgleich: Sensor-RAM simuliert neu gestartet.');
    return;
   }
   if(!priorUid)throw Error('Sensor-UID fehlt.');
   if(verifiedBlankRamStart()&&!confirmBlankRamTest())throw Error(blankRamOnlyReason());
   const archive=window.ELMOS_ARCHIVE;
   if(archive?.active){
    if(archive.current?.type!=='calibration'||archive.current?.chipUID!==priorUid)throw Error('Offenes Prüfprotokoll zuerst abschliessen.');
    const emptySeriesRetry=seriesRetryArchiveId&&archive.current.id===seriesRetryArchiveId&&!st.calpoints.length&&!st.calStaged&&!st.nvmDone;
    if(!st.nvmDone&&!emptySeriesRetry&&!window.confirm('Bisherigen Abgleich abschliessen und einen neuen beginnen? Nicht gespeicherte RAM-Änderungen werden beim Neustart verworfen.'))throw Error('Neuer Abgleich abgebrochen.');
   }
   const draft=storedCalibrationCheckpoint(priorUid);
   if(draft&&!window.confirm('Für diesen Sensor existieren gesicherte Messpunkte. Neuen Abgleich beginnen und bisherigen Messpunktentwurf nach erfolgreichem Neustart verwerfen?'))throw Error('Messpunktentwurf bleibt erhalten.');
   if(st.adapterKind==='ssp3'&&st.iface==='plc'&&!$('plcPowerConfirm').checked){
    if(window.confirm('Wird der Sensor ausschliesslich über die schaltbare SSP3-VSUPPLY versorgt? Dann kann der Sensor automatisch neu gestartet werden.'))$('plcPowerConfirm').checked=true;
   }
   const path=newCalibrationPowerPath({adapter:st.adapterKind,iface:st.iface,powerEnabled:st.sensorPowerEnabled,ssp3Confirmed:$('plcPowerConfirm').checked});
   st.manualLivePause=true;stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const startTimer=Date.now();
   let reusedRam=null,blankRamOnly=false,initializedInPlace=false;
   if(path==='bridge-power'){
    if(archive?.active)await finishSensorArchive(priorUid);
    reusedRam=await tryReuseCalibrationStart({port,session,uid:priorUid,onPhase,draft});
    if(!reusedRam){
     reusedRam=await initializeConnectedBlankForCalibration({port,session,uid:priorUid,onPhase,draft});
     initializedInPlace=!!reusedRam;
     if(initializedInPlace){blankRamOnly=verifiedBlankRamStart();if(blankRamOnly&&!confirmBlankRamTest())throw Error(blankRamOnlyReason());}
    }
    if(!reusedRam){
    const c=performanceBlankAccess;
    if(c?.port===port&&c.session===session&&c.uid===priorUid&&c.attempt===st.bridgePlcAttempts?.at(-1)&&
      st.afe===0&&!draft&&!st.nvmDone&&!st.calStaged&&!st.calfit&&!st.calpoints.length&&blankFirmwareHandoff(c.attempt)){
     throw Error('Erstabgleich: bereits bestätigter Firmware-Blank-Start, aber RAM-Schnellstart nicht freigegeben. Kein automatischer Neustart; Verbindungsdiagnose prüfen.');
    }
    logging('Schnellstart nicht möglich: AFE='+h(st.afe??0,2)+'; Kaltstartnachweis='+bridgeColdStartVerified()+'; vorhandener Blank-Start='+!!performanceBlankAccess+'; reguläre Neuinitialisierung nur für fehlenden Startnachweis oder geändertes RAM.');
   }
   }
   if(isCancelled?.())throw Error('Abgleichstart abgebrochen. Kein zusätzlicher Sensorneustart.');
   if(!reusedRam){
   let manualConfirmed=false;
   if(path==='manual'){
    manualConfirmed=window.confirm('Sensor jetzt vollständig stromlos machen (nicht nur USB-Kommunikation trennen), kurz warten und wieder einschalten. Erst danach OK wählen. Bei Abbrechen bleibt der neue Abgleich ungestartet.');
    if(!manualConfirmed)throw Error('Neustart nicht bestätigt.');
   }
   if(archive?.active)await finishSensorArchive(priorUid);
   restartStarted=true;
   onPhase?.('Sensor neu starten und identifizieren');
   await reinitializeSensor({newCalibrationStart:path});
   if(st.port!==port||st.sessionIndex!==session||!st.chip||st.uid?.hex!==priorUid)throw Error('Sensor nach Neustart nicht mit derselben UID bestätigt. Verbindung prüfen.');
   blankRamOnly=path==='bridge-power'&&verifiedBlankRamStart();
   if(blankRamOnly&&!confirmBlankRamTest())throw Error(blankRamOnlyReason());
   if(!blankRamOnly&&!newCalibrationRestartProven(path,{port,session,uid:priorUid,trials:st.startupTrials,powerResult:st.powerCycleResult,bridgeProof:st.bridgeColdStart,manualConfirmed}))throw Error('Sensorneustart nicht bestätigt. Keine neue Kalibrierung gestartet.');
   st.calibrationRamWorkspace=null;
   if(!blankRamOnly){
    // Restart invalidates the old proof. Only a fresh full CRC/UID-verified image from RAM initialization can avoid a second read.
    if(hasCurrentNvmBackup()&&st.nvmBackupProof?.source==='ram-initialization'&&st.nvmBackupProof.port===port&&st.nvmBackupProof.session===session&&st.nvmBackupProof.uid===priorUid){
     if(await readCalibrationUid()!==priorUid||!hasCurrentNvmBackup())throw Error('Sensoridentität nach RAM-Initialisierung nicht bestätigt.');
     onPhase?.('Original-NVM aus Sensorneustart bestätigt',64,64);perf.add('nvmReuse');logging('Abgleichstart: frisches Original-NVM aus RAM-Initialisierung übernommen; keine doppelte NVM-Lesung.');
    }else{
     st.nvmBackup=null;st.nvmBackupVerified=false;st.nvmBackupProof=null;
     if(!await nvmScan({expertRead:true,fastBleRead:true,skipDisplayProfile:port.transport==='ble',onPhase,labProgress:(done,total)=>onPhase?.('Original-NVM lesen',done,total)})||!hasCurrentNvmBackup())throw Error('Original-NVM konnte nach dem Neustart nicht vollständig mit UID und CRC gelesen werden. '+($('backupMsg')?.textContent||'Sensorverbindung prüfen.'));
    }
   }
   }
   logging('Abgleichvorbereitung '+(initializedInPlace?'RAM-Initialisierung ohne Neustart':reusedRam?'Schnellstart':'Neustart')+' inklusive NVM: '+(Date.now()-startTimer)+' ms.');
   if(st.port!==port||st.sessionIndex!==session||await readCalibrationUid()!==priorUid)throw Error('Sensor nach NVM-Lesung gewechselt.');
   onPhase?.('RAM-Messprofil und Bootregister prüfen');
   const profile=reusedRam||await readCalibrationProfile(),words=st.nvmBackup;
   if(profile[0x1E]!==words[29]||((profile[0x1A]^words[27])&0xf0)!==0)throw Error('Temperatur-AFE im RAM stimmt nach Neustart nicht mit dem NVM überein. Versorgung und Startsequenz prüfen.');
   // Startup recovery may legitimately enable measurement/communication bits.
   // Keep the existing startup and calibration preflight guards authoritative.
   Object.assign(st.regs,profile);st.boot=reusedRam?Object.fromEntries(LOCKED.map(a=>[a,reusedRam[a]])):await bootSnapshot();st.afe0=profile[0x1A];
   st.ptcHardware=null;st.temperatureBaseline=null;st.calibrationPreflight=null;st.trend=[];st.history=[];
   onPhase?.('ADC-Messbereitschaft prüfen');
   await ensureCalibrationMeasurementReady();
   onPhase?.('ADC-Filter prüfen');
   if(!preferSeriesFilter)await applyFirstCalibrationFilter(words);
   resetDspRiskForNewCalibration();
   if(!preserveTemperatureSelection&&!seriesRetryArchiveId)selectSensorTemperatureSource(profile[0x1E]);
   onPhase?.('Vorhandene Temperatur-AFE prüfen');
   await adoptStoredTemperatureAfe();
   window.ELMOS_PTC_DEV_UI?.sourceChanged?.();
   logging('Neuer Abgleich: '+(reusedRam?'Schnellstart':path)+' · UID '+priorUid+' · 64 NVM-Wörter CRC8/CRC16 und RAM-Profil frisch gelesen. Kein NVM-Schreiben.');
   show('connMsg',blankRamOnly?'Erstabgleich im RAM bereit: Sensor-UID und Original-NVM geprüft; NVM-Schreiben bleibt gesperrt.':(initializedInPlace?'Neuer Abgleich bereit: Sensor ohne zusätzlichen Neustart im RAM initialisiert. NVM geprüft.':reusedRam?'Neuer Abgleich bereit: Bestehende Verbindung, NVM und RAM geprüft.':'Neuer Abgleich bereit: Sensor neu gestartet, NVM und RAM geprüft.'),blankRamOnly?'warn':'success');
   retireCalibrationRecovery(priorUid,'new-calibration',true);
   localStorage.removeItem(checkpointKey(priorUid));
   resetNewCalibrationReference();
   // Refresh the existing output from this exact sensor before offering series presets.
   await expert.identify({calibrationStart:true});
   calibrationReady=true;
  }finally{
   newCalibrationBusy=false;
   if(priorPause!==null){
    st.manualLivePause=calibrationLivePauseAfterStart(priorPause,restartStarted,calibrationReady);
    if(!st.manualLivePause&&st.port===port&&st.sessionIndex===session&&st.uid?.hex===priorUid&&st.chip&&!st.closing)startLive();
   }
   renderStatus();
  }
 }

 async function prepareNextSensor(matrix){
  if(demoEnabled||!st.port||!st.chip||!st.nvmDone||st.closing||
     st.calTask||st.nvmWorking||st.writing||st.powerCycleRunning||st.ramMeasurementStarting)
   throw Error('Bitte zuerst die laufenden Sensorvorgänge abschliessen.');
  return withProgress('Abgleich wird abgeschlossen',async()=>{
   const port=st.port,uid=st.uid?.hex;
   if(!uid)throw Error('Chipkennung fehlt.');
   if(!Number.isInteger(st.afe))throw Error('Frontend-Einstellungen konnten nicht bestätigt werden.');
   const settings=configFromUi(ELMOS_CONFIG.GROUPS,matrix);
   const profile=ELMOS_CONFIG.validate(settings,CAL);
   const session=st.sessionIndex,wasLive=st.live&&!st.manualLivePause;
   stopLive();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    const current=()=>st.port===port&&st.sessionIndex===session&&st.chip&&st.uid?.hex===uid&&!st.closing;
    if(!current()||await readCalibrationUid()!==uid)throw Error('Sensorverbindung hat sich geändert.');
    // Capture the actual filter register words, not the dropdown or a guessed preset.
    const filterWords=await readFilterProfile();
    if(!current()||await readCalibrationUid()!==uid)throw Error('Sensorverbindung während Filterlesung geändert.');
    await finishSensorArchive(uid);
    if(!current())throw Error('Sensorverbindung hat sich geändert.');
    erasePoints();st.trend=[];st.profilePendingAFE=null;
    resetNvmUserId();
    stopSeriesPreset();
    return {profile,filterWords,temperatureSource:selectedTemperatureSource()};
   }catch(error){if(wasLive&&st.chip&&!st.closing)startLive();throw error;}
  },true);
 }

 const seriesTransferDefaults=Object.freeze({plan:true,pga1:true,pga2:true,offset:false,bridgeSupply:true,bridgeInvert:true,filter:false,dsp:false,output:true,alarm:true});
 function seriesTransferSelection(input){
  return Object.fromEntries(Object.entries(seriesTransferDefaults).map(([key,value])=>[key,typeof input?.[key]==='boolean'?input[key]:value]));
 }
 function seriesTransferProfile(previous,selection,current,defaultLimit,defaultOutput){
  const p=structuredClone(previous),s=seriesTransferSelection(selection);
  if(!Number.isInteger(defaultLimit)||defaultLimit<1000||defaultLimit>32000)throw Error('Standard-DSP-Zielbereich ungültig.');
  for(const key of ['pga1','pga2','bridgeInvert'])if(!s[key])p.afe[key]=current[key];
  if(!s.offset)p.afe.offset=0;
  if(!s.bridgeSupply)delete p.afe.bridgeSupply;
  if(!s.dsp)p.dsp.dspLimit=defaultLimit;
  if(!s.output)p.output=structuredClone(defaultOutput);
  if(!s.alarm)p.alarm={mode:'skip'};
  if(p.alarm?.mode==='edit')p.alarm.settings.limit=p.dsp.dspLimit;
  return p;
 }
 // Use only the existing documented filter-write path and its readback checks.
 async function applyNextSensorSettings(settings){
  const {profile:previous,filterWords,temperatureSource}=settings;
  const selection=seriesTransferSelection(settings.selection);
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex;
  const current=()=>!!uid&&st.port===port&&st.sessionIndex===session&&st.chip&&st.uid?.hex===uid&&!st.closing;
  if(!current()||!hasCurrentNvmBackup())throw Error('Original-NVM des neuen Sensors nicht bestätigt.');
  if(temperatureSource!==selectedTemperatureSource())throw Error('Temperaturmessquelle wurde während des Sensorwechsels geändert. Serie abbrechen oder ursprüngliche Quelle wieder wählen.');
  const defaultLimit=Number($('calDspLimit').defaultValue);
  const defaultOutput={mode:'keep',scaleEnabled:false,vdd:Number($('psscVdd').defaultValue),s0:Number($('psscS0').defaultValue),s1:Number($('psscS1').defaultValue),gain:1,offset:0,pwmPeriod:Number($('expertPwmPeriod').defaultValue),clipping:{mode:'keep'}};
  const profile=ELMOS_CONFIG.validate(seriesTransferProfile(previous,selection,st.staged,defaultLimit,defaultOutput),CAL);
  await applySeriesConfig(profile,configIncluded(profile));
  if(!current())throw Error('Sensorverbindung hat sich geändert.');
  $('calDspLimit').dataset.userEdited=selection.dsp?'1':'';
  if(!selection.filter)return {filterConfirmed:false,filterKept:true};
  const same=words=>Array.isArray(words)&&words.length===filterWords.length&&filterWords.every((word,i)=>word===words[i]);
  if(same(st.filterWords))return {filterConfirmed:true};
  const index=filterProfiles.findIndex(([,words])=>same(words));
  if(index<0)return {filterConfirmed:false,warning:'Der vorherige ADC-Tiefpass ist individuell. Automatische Übernahme nicht freigegeben. Filter am neuen Sensor prüfen und bei Bedarf einen dokumentierten Filter wählen.'};
  renderFilterProfile();
  if($('afeFilterProfile').disabled)return {filterConfirmed:false,warning:'ADC-Tiefpass kann mit dieser Verbindung nicht automatisch übernommen werden. Filter im Frontend prüfen.'};
  await applyFilterProfile(index);
  if(!current())throw Error('Sensorverbindung während Filterübernahme geändert.');
  if(!same(st.filterWords))return {filterConfirmed:false,warning:'ADC-Tiefpass konnte nicht bestätigt werden. Filter im Frontend prüfen und erneut einstellen.'};
  return {filterConfirmed:true};
 }
 // A programmer session belongs to the app, never to an individual view.
 let guidedConnectionRecovery=null;
 function currentConnectionResult(){
  return st.port&&st.readerAlive&&st.programmerConfirmed&&st.chip&&st.uid?.hex&&!st.closing&&!st.adapterNoReply&&!st.sensorLost
   ?{uid:st.uid.hex,iface:st.iface,adapter:st.adapterKind,reused:true}:null;
 }
 function reinitializeGuidedConnection(){
  if(guidedConnectionRecovery)return guidedConnectionRecovery;
  const task=(async()=>{
   if(demoEnabled)throw Error('Demo-Modus: keine echte Sensorverbindung.');
   if(currentConnectionResult())return currentConnectionResult();
   cancelAutoReconnect();
   if(autoReconnectBusy&&autoReconnectPromise)await Promise.race([autoReconnectPromise.catch(()=>{}),sleep(9000)]);
   if(currentConnectionResult())return currentConnectionResult();
   if(autoReconnectBusy||usbConnectBusy||bleRetryBusy||postConnectProfileBusy||st.closing||st.reinitRunning||st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.afeWriteActive||st.ramMeasurementStarting||st.bridgeReadBusy)
    throw Error('Ein Verbindungs- oder Chipvorgang läuft noch. Bitte nach dessen Abschluss erneut prüfen.');
   if(!st.port)throw Error('Kein Programmer-Port geöffnet. Bekannten Port verbinden oder Programmer auswählen.');
   await reinitializeSensorFromBanner();
   const recovered=currentConnectionResult();
   if(!recovered)throw Error($('connMsg')?.textContent||'Sensorverbindung nicht bestätigt.');
   return {...recovered,reused:false};
  })();
  guidedConnectionRecovery=task;
  void task.finally(()=>{if(guidedConnectionRecovery===task){guidedConnectionRecovery=null;if(!st.chip||!st.uid?.hex)scheduleAutoReconnect();}}).catch(()=>{});
  return task;
 }
 async function connectGuided({adapter,iface,choosePort=false,transport=null,scanAll=false}={}){
  setPreferredTransport(transport==='ble'?'ble':'usb');cancelBleRetry();if(bleRetryBusy)throw Error('Bluetooth-Reconnect läuft. Bitte erneut versuchen.');
  // User-initiated reconnect only. Never reuse old measurements or grant NVM writes.
  if(transport==='ble'){adapter='auto';if(iface==='spi')throw Error('Bluetooth unterstützt nur 1-Wire oder I²C.');if(!window.ELMOS_BLE?.available())throw Error('Bluetooth benötigt Chrome oder Edge mit Web Bluetooth.');}
  if(demoEnabled)throw Error('Im Demo-Modus ist kein echter USB-Protokollwechsel möglich.');
  if(!['auto','ssp3','bridge'].includes(adapter)||!['plc','i2c','spi'].includes(iface)||
     (adapter==='bridge'&&iface==='spi'))throw Error('Ungültige Kombination aus Adapter und Chip-Protokoll.');
  if(iface==='spi'&&!$('expertMode').checked)
   throw Error('SPI-Testmodus benötigt aktivierte Expertenparameter.');
  if(st.closing||st.reinitRunning||st.powerCycleRunning||st.magicRunning||st.startupRunning||
     st.diagRunning||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive||
     st.ramMeasurementStarting||st.bridgeReadBusy||window.ELMOS_TEST_LOGGER?.isBusy())
   throw Error('Zuerst den laufenden Sensor-/Loggingvorgang beenden.');
  if(st.port&&adapter!=='auto'&&adapter!==st.adapterKind&&!choosePort)
   throw Error('Beim Adapterwechsel bitte «Anderen USB-Port auswählen» verwenden.');
  // Unchanged settings must not disconnect an existing programmer.
  if(st.port&&!choosePort&&!scanAll&&iface===st.iface&&(transport==='ble')===(st.port.transport==='ble')&&(adapter==='auto'||adapter===st.adapterKind))
   return reinitializeGuidedConnection();
  // The picker must be invoked synchronously from the user's click, BEFORE any await on disconnect.
  let port=st.port;
  if(transport==='ble'){
   port=await window.ELMOS_BLE.choose({scanAll});
  }else if(choosePort){
   if(!webSerialAvailable())throw Error(webSerialMessage());
   try{port=await navigator.serial.requestPort()}
   catch(error){if(error?.name==='NotFoundError')throw Error('USB-Portauswahl abgebrochen.');throw error}
  }
  const archive=window.ELMOS_ARCHIVE;
  if(archive?.active){
   if(st.nvmDone&&st.chip&&['calibration','output'].includes(archive.current?.type)&&archive.current?.chipUID===st.uid?.hex)
    await finishSensorArchive(st.uid.hex);
   else await archive.finalise('incomplete',{snapshot:null});
  }
  const previousPort=st.port;
  autoReconnectSuppressed=true;cancelAutoReconnect();reconnectSsp3OnUsb=false;
  if(st.port&&!await disconnect())throw Error('Bisheriger Port konnte nicht geschlossen werden.');
  if(port?.transport==='ble'&&previousPort?.transport!=='ble')await sleep(1500);
  erasePoints();st.calfit=null;st.calImage=null;
  window.ELMOS_GUIDED?.onSensorReset?.();
  st.adapterAuto=adapter==='auto';lsSet('elmos-adapter-auto-v2',st.adapterAuto?'1':'0');
  if(!st.adapterAuto){$('adapterType').value=adapter;st.adapterKind=adapter;lsSet('elmos-adapter-type-v1',adapter);}
  $('iface').value=iface;st.iface=iface;lsSet('elmos8-iface',iface);
  renderStatus();
  if(port)await connect(port);
  else await auto();
  if(!st.chip||!st.uid?.hex)throw Error($('connMsg')?.textContent||'Keine gültige Chipantwort.');
  return {uid:st.uid.hex,iface:st.iface,adapter:st.adapterKind};
 }
 async function guidedDiagnostic(action,{magicConfirmed=false}={}){
   if(action==='export'){$('plcStartupLogExport').click();return 'USB-Protokoll bereitgestellt.'}
  if(action==='diagnose'){
   const result=await runChipDiagnostics('Geführter Modus: manuelle Registerdiagnose');
   return formatChipDiag(result);
  }
  if(action==='ssp3help'){
   await readSsp3PowerHelp();
   return $('plcPowerHelpOutput').textContent;
  }
  if(action==='startup'){
   await recoverOneWireStartup();
   return $('plcStartupState').textContent;
  }
  if(action==='magic'){
   if(!magicConfirmed)throw Error('Bitte die temporäre RAM-Umschaltung von 1-Wire ausdrücklich bestätigen.');
   if(st.adapterKind!=='ssp3'||st.iface!=='plc'||!st.port||st.chip)
    throw Error('Magic Cookie nur bei nicht erkanntem Chip am SSP3 im 1-Wire-Modus möglich.');
   const archive=window.ELMOS_ARCHIVE;
   if(archive?.active)await archive.finalise('incomplete',{snapshot:null});
   // The existing guarded routine requires the same explicit consent flag as classic mode.
   $('plcMagicConfirm').checked=true;
   try{await testPlcMagicCookie();return $('plcMagicState').textContent}
   finally{$('plcMagicConfirm').checked=false}
  }
  throw Error('Unbekannte Diagnosefunktion.');
 }
 // Orchestrate the existing manual calculation and RAM transaction. No new
 // register commands, no reconnect, no automatic NVM write.
 async function runGuidedFixedFit(expected,stillOnPage,explicitRetry=false,guidedAuto=false){
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex||null;
  const sameSensor=()=>stillOnPage()&&!!st.chip&&!!port&&st.port===port&&st.sessionIndex===session&&(st.uid?.hex||null)===uid&&!st.closing;
  const busy=()=>!!(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.nvmRechecking||st.reinitRunning||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.afeWriteActive||st.ramMeasurementStarting||st.calCapturePending);
  const current=()=>sameSensor()&&!busy();
  const settings=()=>Number($('calSOrder').value)===expected.orderS&&Number($('calTOrder').value)===expected.orderT&&$('calFitMode').value===expected.fitMode&&(expected.fitMode!=='fixed-tke'||currentProductTke()===expected.tkePercentPerK)&&Number($('calDspLimit').value)===expected.outputLimit&&st.calpoints.length===expected.total&&calEndpointsReady();
  const result=(state,reason)=>({state,reason});
  const stopped=reason=>result('stopped',reason);
  if(!explicitRetry&&!guidedAuto&&!ELMOS_GUIDED_PLAN.fixedFitModel(expected))return stopped('Gewähltes Abgleichmodell benötigt die manuelle Koeffizientenprüfung.');
  if(!sameSensor())return stopped('Sensorverbindung oder Abgleichseite hat sich geändert.');
  // A capture publishes its point before the asynchronous archive event has finished.
  // Only wait for capture completion or identified read-only jobs, never force-release a lock.
  const deadline=Date.now()+30000;
  while(busy()){
   const waitable=!st.nvmWorking&&!st.nvmAttempting&&!st.nvmRechecking&&!st.afeWriteActive&&!st.reinitRunning&&!st.powerCycleRunning&&!st.magicRunning&&!st.startupRunning&&!st.ramMeasurementStarting&&!st.diagRunning&&(st.calCapturePending||['display-profile','backup'].includes(st.ramWriteScope));
   if(!waitable||Date.now()>=deadline)return stopped('Laufender Sensorvorgang: '+(st.ramWriteScope||'Messung/Kommunikation')+'. Bitte regulär abschliessen und erneut versuchen.');
   await sleep(100);
   if(!sameSensor())return stopped('Sensorverbindung oder Abgleichseite hat sich während der Wartezeit geändert.');
  }
  if(Number($('calSOrder').value)!==expected.orderS||Number($('calTOrder').value)!==expected.orderT||$('calFitMode').value!==expected.fitMode||(expected.fitMode==='fixed-tke'&&currentProductTke()!==expected.tkePercentPerK))
   return stopped('Polynom- oder Temperaturmodell stimmt nicht mit dem angewendeten Abgleichplan überein.');
  if(Number($('calDspLimit').value)!==expected.outputLimit)return stopped('DSP-Zielbereich stimmt nicht mit dem angewendeten Abgleichplan überein.');
  if(st.calpoints.length!==expected.total)return stopped('Messpunktzahl stimmt nicht: '+st.calpoints.length+' von '+expected.total+'.');
  if(!calEndpointsReady())return stopped(calibrationReadinessReason());
  if(!current()||!settings())return stopped('Sensorvorgang oder Messplan hat sich geändert.');
  if(st.calStaged&&coefficientSettingsCurrent())return $('calRamStageMsg').classList.contains('success')&&!$('dspRiskDialog')?.open?result('ready','RAM bereits bestätigt.'):result('stopped','Koeffizienten bereits im RAM. Bitte bisherigen Status prüfen.');
  const references=JSON.stringify(calibrationReferenceSnapshot()),points=JSON.stringify(st.calpoints);
  calcCoefficients();
  const fit=st.calfit;
  if(guidedFitArchivePromise&&!await guidedFitArchivePromise)return result('stopped','Archivierung der Berechnung nicht bestätigt.');
  if(!current()||!settings()||st.calfit!==fit||!coefficientSettingsCurrent()||JSON.stringify(calibrationReferenceSnapshot())!==references||JSON.stringify(st.calpoints)!==points)return result('stopped','Berechnung oder Messprofil nicht bestätigt.');
  if($('calFitMsg').classList.contains('warn')||$('calFitMsg').classList.contains('error')||$('dspRiskDialog')?.open||!$('calTempFallback').hidden||!$('calDspProposal').hidden||fit.outputLimit>=31000||fit.stats.maxDigits>100||fit.stats.lowSignalHubWarning||fit.ignoredTemperaturePoints>0)return result('stopped','Berechnung enthält einen Hinweis oder eine Warnung. Bitte prüfen.');
  if($('calApplyRam').disabled)return result('stopped','RAM-Übernahme derzeit nicht freigegeben.');
  await applyCalRam();
  if(!current()||!settings()||st.calfit!==fit||!st.calStaged||!coefficientSettingsCurrent())return result('stopped','RAM-Übernahme nicht bestätigt.');
  if(!$('calRamStageMsg').classList.contains('success')||$('dspRiskDialog')?.open)return result('stopped','RAM-Status prüfen, bevor es weitergeht.');
  return result('ready','RAM erfolgreich rückgelesen.');
 }
 // Recovery phase 1: export a UID-bound snapshot; never replay raw registers.
 function recoveryContext(){
  const rec=window.ELMOS_ARCHIVE?.current;
  if(rec?.type!=='calibration'||st.nvmDone||demoEnabled||!rec.chipUID)return null;
  if(st.uid?.hex&&st.uid.hex!==rec.chipUID)return null;
  const checkpoint=storedCalibrationCheckpoint(rec.chipUID);
  return {rec,uid:rec.chipUID,checkpoint};
 }
 async function saveRecoverySnapshot(guided){
  const context=recoveryContext(),R=window.ELMOS_CALIBRATION_RECOVERY;
  if(!context||!R)throw Error('Kein eindeutig zugeordneter, unvollständiger Abgleich verfügbar.');
  if(st.calTask||st.writing||st.nvmWorking||st.nvmAttempting)throw Error('Sensorvorgang noch aktiv.');
  const {rec,uid,checkpoint}=context;
  const proof=activePreflight();
  const points=st.uid?.hex===uid&&st.chip?structuredClone(st.calpoints):structuredClone(checkpoint?.points||[]);
  let draft=proof?{version:1,uid,words:proof.words.slice(),ram:{...proof.ram},gains:{...st.staged},reference:calibrationReferenceSnapshot(),points,at:new Date().toISOString()}:checkpoint;
  const online=!!(st.chip&&st.port&&st.uid?.hex===uid&&!st.closing);
  let ram=null,ramStatus='nicht verfügbar',identityMismatch=false;
  if(online){
   const port=st.port,session=st.sessionIndex,resume=st.live&&!st.manualLivePause;
   stopLive();st.calTask=true;
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    if(await readCalibrationUid()!==uid){identityMismatch=true;throw Error('Hardware-UID gewechselt.');}
    const words=await readCalibrationProfile();
    for(const addr of [...CAL_REGS,0xA0,0xA2])words[addr]=await readReg(addr);
    if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||await readCalibrationUid()!==uid){identityMismatch=true;throw Error('Sensor während Sicherung gewechselt.');}
    ram=words;ramStatus='rückgelesen';
   }catch(error){
    if(identityMismatch||st.port!==port||st.sessionIndex!==session||(st.uid?.hex&&st.uid.hex!==uid))throw error;
    ramStatus='Lesefehler: '+String(error.message||error);
   }finally{st.calTask=false;if(resume&&st.chip&&!st.closing)startLive();}
  }
  // Before the first measurement there may be no preflight yet. Keep the verified original image and the read-only profile for a guarded restart at AFE.
  if(!points.length&&online&&ram&&hasCurrentNvmBackup())draft={version:1,uid,words:st.nvmBackup.slice(),ram:{...ram},gains:decodeSafeAFE(ram[R_AFE]),reference:calibrationReferenceSnapshot(),points:[],at:new Date().toISOString()};
  if(!points.length&&draft?.points?.length)draft=null;
  const current=recoveryContext();
  if(!current||current.rec!==rec)throw Error('Abgleich während Sicherung gewechselt.');
  if(draft)draft={...draft,dspEvidence:online?dspEvidenceCurrent():draft.dspEvidence||null};
  const snapshot=debugValue({guided,draft,points,ram,ramStatus,
   cachedMeasurementRam:draft?.ram||null,originalNvm:draft?.words||rec.initial?.nvm?.words||null,
   targetNvm:online?st.calImage?.after||null:null,
   coefficientFit:online?st.calfit:null,verification:online?st.calValidation:null,
   equipment:rec.equipment,archiveId:rec.id,events:rec.events,
   nvmState:{done:false,requiresFreshRead:true},settings:calibrationReferenceSnapshot(),uiSettings:recoveryUiSettings()});
  const raw=await R.seal({hardwareUid:uid,calibrationUuid:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rec.id)?rec.id:crypto.randomUUID(),appVersion:document.body.dataset.appVersion||'unbekannt',demo:false,snapshot});
  const saved=await R.store(localStorage,raw,{hardwareUid:uid,demo:false});
  if(draft&&guided?.plan)persistCalibrationDraft({...draft,guided,archiveId:rec.id,uiSettings:snapshot.uiSettings,at:saved.body.savedAt});
  download(saved.filename,raw);
  return saved.body;
 }
 function retireCalibrationRecovery(uid,reason,strict=false){
  if(demoEnabled||!uid)return;
  try{const R=window.ELMOS_CALIBRATION_RECOVERY;if(!R)throw Error('Recovery-Modul fehlt');R.retire(localStorage,{hardwareUid:uid,demo:false},{reason});}
  catch(error){logging('Recovery-Zwischensicherungen nicht deaktiviert: '+error.message);if(strict)throw error;}
 }
 function discardLocalRecovery(uid,reason='discarded'){
  if(demoEnabled||!uid)return;
  retireCalibrationRecovery(uid,reason,true);
  localStorage.removeItem(checkpointKey(uid));
 }
 async function findRecoverySnapshots(onProgress=()=>{}){
  const R=window.ELMOS_CALIBRATION_RECOVERY;
  if(!R||demoEnabled||!st.chip||!st.port||!st.uid?.hex)return {found:[],invalid:[]};
  const uid=st.uid.hex,port=st.port,session=st.sessionIndex,resume=st.live&&!st.manualLivePause;
  if(nvmPendingWrite(uid))throw Error('Offenen NVM-Schreibzustand zuerst lesend klären. Messpunktentwurf bleibt erhalten.');
  const indexed=await R.list(localStorage,{hardwareUid:uid,demo:false});
  const draft=storedCalibrationCheckpoint(uid);
  let active=null;
  if(lsGet(checkpointKey(uid))&&!draft)throw Error('Aktueller lokaler Entwurf ist beschädigt. Keine ältere Sicherung wird automatisch geladen.');
  const cutoff=R.retiredThrough(localStorage,{hardwareUid:uid,demo:false});
  if(draft&&cutoff&&draft.at<=cutoff)throw Error('Lokaler Entwurf gehört zu einem abgeschlossenen Abgleich. Keine ältere Sicherung wird automatisch geladen.');
  // The per-capture checkpoint is durable even if USB power disappears before
  // a manual Recovery export. Convert it to the same validated envelope.
  if(draft&&!recoverableCheckpoint(draft))throw Error('Aktueller Entwurf unvollständig. Keine ältere Sicherung wird automatisch geladen.');
  if(recoverableCheckpoint(draft)){
   let guided=draft.guided;
   if(!guided?.plan){
    // Legacy checkpoints lack a guided matrix. Only use the still-matching
    // current UI; never guess pressure/temperature slots after a reload.
    const ref=draft.reference;
    // Legacy linear pressure-only draft: the two physical slots and model
    // are unambiguous in the stored references, independent of current UI.
    if(Number(ref?.calPointCount)===2&&Number(ref.calSOrder)===1&&Number(ref.calTOrder)===0&&ref.calFitMode==='full'&&Number(ref.calLoTemp)===Number(ref.calHiTemp)&&draft.points.every(p=>p.kind==='lo'||p.kind==='hi')){
     const p=ELMOS_GUIDED_PLAN.create({pCount:2,tCount:1,pmin:ref.pmin,pmax:ref.pmax,unit:ref.calUnit,temperatures:[Number(ref.calLoTemp)],orderS:1,orderT:0,fitMode:'full',samples:$('calSampleCount').value,outputLimit:$('calDspLimit').value});
     guided={stage:4,plan:p,source:ref.calTempSource,pointFields:[]};
    }else if(R.sameValue(ref,calibrationReferenceSnapshot()))guided=window.ELMOS_GUIDED?.recoveryState?.();
    else throw Error('Alter Entwurf ohne eindeutigen geführten Messplan. In der klassischen Ansicht Referenzplan prüfen und «Messpunkte wiederherstellen» wählen. Entwurf bleibt erhalten.');
   }
   if(!guided?.plan||guided.plan.total!==Number(draft.reference?.calPointCount)||guided.source!==draft.reference?.calTempSource)
    throw Error('Gesicherter Messplan nicht eindeutig. Klassische Wiederherstellung verwenden. Entwurf bleibt erhalten.');
   const archiveId=draft.archiveId||null;
   const calibrationUuid=typeof archiveId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(archiveId)?archiveId:crypto.randomUUID();
   const raw=await R.seal({hardwareUid:uid,calibrationUuid,savedAt:draft.at,appVersion:document.body.dataset.appVersion||'unbekannt',demo:false,
    snapshot:{guided:{...guided,stage:Math.max(draft.points.length?4:3,Number(guided.stage)||4)},draft,points:draft.points,uiSettings:draft.uiSettings||null,archiveId}});
   active={raw,body:await R.open(raw,{hardwareUid:uid,demo:false})};
  }
  indexed.found=R.selectActive(indexed.found,active);
  if(!indexed.found.length&&!indexed.invalid.length)return indexed;
  await waitForNewCalibrationIdle({blocker:newCalibrationBlocker,connected:()=>st.port===port&&st.sessionIndex===session&&st.chip&&st.uid?.hex===uid&&!st.closing,onWait:label=>onProgress(label?'Warte auf '+label+' …':'Sensor ist bereit. Original-NVM wird geprüft …')});
  stopLive();st.calTask=true;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session)throw Error('Hardware-UID nicht bestätigt.');
  }catch(error){if(resume&&st.chip&&!st.closing)startLive();throw error;}
  finally{st.calTask=false;}
  try{
   // Before offering a draft, read the actual NVM. No EEPROM programming.
   if(!await nvmScan({expertRead:true,preview:true})||!hasCurrentNvmBackup()||st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid||await readCalibrationUid()!==uid)
    return {...indexed,unverified:true};
   const matches=R.matchingOriginal(indexed.found,st.nvmBackup);
   if(matches.stale.length)logging('Recovery: '+matches.stale.length+' alte Zwischensicherung(en) wegen abweichendem Original-NVM nicht angeboten. Dateien bleiben erhalten.');
   return {...indexed,...matches};
  }finally{if(resume&&st.chip&&!st.closing)startLive();}
 }
 // Reuse existing RAM write guards; never replay raw EEPROM/boot registers.
 async function restoreRecoveryFrontEnd(draft,port,session,uid,onProgress){
  const R=window.ELMOS_CALIBRATION_RECOVERY;
  if(!R?.restoreFrontEnd)throw Error('Recovery-Modul nicht aktuell. Bitte Seite neu laden.');
  const sameChip=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost&&hasCurrentNvmBackup()&&CAL.sameNvmImage(draft.words,st.nvmBackup);
  const guard=async()=>{if(!sameChip()||newCalibrationBlocker()||await readCalibrationUid()!==uid||!sameChip())throw Error('Recovery: Sensor, Verbindung oder Original-NVM geändert bzw. Vorgang aktiv.');};
  const resume=st.live&&!st.manualLivePause;stopLive();
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const actual=await R.restoreFrontEnd({saved:draft.ram,gains:draft.gains,decodeGain:decodeSafeAFE,encodeGain:P.encAFE,
    filterCatalog:filterProfiles.map(f=>f[1]),guard,readProfile:readCalibrationProfile,onProgress,
    writeGain:target=>commitGain(target),
    writeSupply:async(code,current)=>{st.afe0=current[R_BRIDGE];return commitBridgeSupply(code);},
    writeFilter:async(index,current)=>{st.filterWords=filterRegisters.map(addr=>current[addr]);renderFilterProfile();if($('afeFilterProfile').disabled)throw Error('ADC-Filter mit diesem Programmer nicht automatisch beschreibbar.');await applyFilterProfile(index);}});
   st.afe=actual[R_AFE];st.staged=decodeSafeAFE(st.afe);st.afe0=actual[R_BRIDGE];
   st.filterWords=filterRegisters.map(addr=>actual[addr]);st.regs[0x1E]=actual[0x1E];
   gainSummary();renderBridgeSupplyState();renderFilterProfile();return actual;
  }finally{if(resume&&sameChip()&&!st.manualLivePause)startLive();renderStatus();}
 }
 function recoveryUiSettings(){
  let output=null,alarm=null,userId=null;
  try{output=configFromUi(['output']).output}catch(_){}
  try{alarm=ELMOS_ALARM_EDITOR.profileFromUi()}catch(_){}
  try{userId={format:$('nvmUserId').dataset.format||'decimal',value:requestedNvmUserId()??null}}catch(_){}
  return {output,alarm,userId,...($('calFitMode').value==='fixed-tke'&&Number.isFinite(currentProductTke())?{productTke:productTkeSettings()}:{}),timedOneWire:!!$('outputTimedOneWire')?.checked};
 }
 function restoreRecoveryUiSettings(saved){
  if(!saved)return;
  if($('calFitMode').value==='fixed-tke'){
   if(!saved.productTke||saved.productTke.tkePercentPerK!==currentProductTke())throw Error('Gesicherter TK E stimmt nicht mit dem Messplan überein.');
   setProductTke(saved.productTke.tkePercentPerK,saved.productTke.tkeUnit);
  }
  // Browser-side proposals only. Existing output/alarm verification and NVM confirmation remain mandatory.
  if(saved.output){const p=ELMOS_CONFIG.validate({format:'ELMOS-E70311-CONFIG',version:2,label:'Recovery',createdAt:new Date().toISOString(),include:['output'],output:saved.output},CAL);expert.applyOutputProfile(p.output,{deferAnalogScaling:true});}
  if(saved.alarm){const p=ELMOS_CONFIG.validate({format:'ELMOS-E70311-CONFIG',version:2,label:'Recovery',createdAt:new Date().toISOString(),include:['alarm'],alarm:saved.alarm},CAL);ELMOS_ALARM_EDITOR.applyProfile(p.alarm);}
  if(saved.userId&&['decimal','hex'].includes(saved.userId.format)&&(saved.userId.value===null||Number.isInteger(saved.userId.value)&&saved.userId.value>=0&&saved.userId.value<=65535)){
   setNvmUserIdFormat(saved.userId.format,saved.userId.value??undefined);$('nvmUserId').dataset.userEdited='1';
  }
  // Timed One-Wire confirmation is deliberately not restored as a write authorization.
 }
 async function restoreRecoveryPoints(raw,onProgress=()=>{}){
  const R=window.ELMOS_CALIBRATION_RECOVERY,uid=st.uid?.hex;
  if(uid&&nvmPendingWrite(uid))throw Error('Offenen NVM-Schreibzustand zuerst lesend klären.');
  if(!R||!uid||demoEnabled||!st.chip||!st.port||st.calpoints.length||window.ELMOS_ARCHIVE?.active)throw Error('Für Recovery ist ein freier, verbundener Sensor ohne aktiven Abgleich erforderlich.');
  const pendingPort=st.port,pendingSession=st.sessionIndex;
  await waitForNewCalibrationIdle({blocker:newCalibrationBlocker,connected:()=>st.port===pendingPort&&st.sessionIndex===pendingSession&&st.chip&&st.uid?.hex===uid&&!st.closing,onWait:label=>onProgress('Warte auf '+label+' …')});
  const body=await R.open(raw,{hardwareUid:uid,demo:false});
  const draft=body.snapshot.draft;
  if(!draft||!Array.isArray(draft.points))throw Error('Kein bestätigter Messplan in dieser Sicherung. Datei bleibt erhalten.');
  const port=st.port,session=st.sessionIndex;
  onProgress('Hardware-UID wird geprüft …');
  if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session)throw Error('Sensor gewechselt.');
  onProgress('Original-NVM wird vollständig gelesen und mit CRC geprüft …');
  if(!await nvmScan({expertRead:true})||!hasCurrentNvmBackup()||!CAL.sameNvmImage(draft.words,st.nvmBackup))throw Error('Aktuelles Original-NVM stimmt nicht mit der Sicherung überein. Keine automatische Wiederherstellung.');
  const savedStage=Number(body.snapshot.guided?.stage??3);
  let actualProfile=null;
  if(savedStage>=3||draft.points.length){
   onProgress('Gespeichertes AFE- und Filterprofil wird wiederhergestellt …');
   actualProfile=await restoreRecoveryFrontEnd(draft,port,session,uid,onProgress);
  }
  restoreRecoveryUiSettings(body.snapshot.uiSettings);
  if(!draft.points.length){
   let nextStep='plan-only';
   if(savedStage>=4&&CAL.sameMeasurementProfile(draft.ram,actualProfile)&&(pressureOnlyCalibration()||selectedTemperatureSource()==='internal')){
    try{
     onProgress('AFE bestätigt. Messprofil wird neu geprüft …');
     await ensureInternalTemperatureProfile();
     const proof=await calibrationPreflight({restoringDraft:true});
     if(proof&&CAL.sameMeasurementProfile(draft.ram,proof.ram))nextStep='afe-restored';
    }catch(error){logging('Recovery: AFE bestätigt, Vorabprüfung erneut nötig: '+error.message);}
   }
   if(st.port!==port||st.sessionIndex!==session||await readCalibrationUid()!==uid)throw Error('Sensor gewechselt.');
   await window.ELMOS_ARCHIVE.ensureCalibration();
   if(st.port!==port||st.sessionIndex!==session||await readCalibrationUid()!==uid)throw Error('Sensor während Archivierung gewechselt.');
   persistCalibrationDraft({...draft,guided:{...body.snapshot.guided,stage:nextStep==='afe-restored'?4:Math.min(3,savedStage)},archiveId:window.ELMOS_ARCHIVE.current.id,uiSettings:body.snapshot.uiSettings||null,at:new Date().toISOString()});
   return nextStep;
  }
  onProgress('Gespeicherte Messpunkte und RAM-Messprofil werden verglichen …');
  const proof=await calibrationPreflight({restoringDraft:true});
  // Recovery JSON sorts keys. First verify exact values independent of key order,
  // then normalize key order for the legacy checkpoint and endpoint checks.
  if(!proof||!R.sameValue(draft.gains,st.staged)||!R.sameValue(draft.reference,proof.reference)||!CAL.checkpointMatches({...draft,gains:{...st.staged},reference:{...proof.reference}},{uid,words:proof.words,ram:proof.ram,gains:st.staged,reference:proof.reference})||!draft.points.every(p=>capturedReferenceMatches(p)&&p.temperatureSource===pointTemperatureSource()&&R.sameValue(p.gains,st.staged)))throw Error('RAM-Messprofil, AFE oder Referenzen stimmen nicht überein. Sicherung bleibt erhalten. Nicht freigegebene RAM-/Temperaturabweichungen werden nicht automatisch überschrieben.');
  if(st.port!==port||st.sessionIndex!==session||await readCalibrationUid()!==uid)throw Error('Sensor gewechselt.');
  await window.ELMOS_ARCHIVE.ensureCalibration();
  if(st.port!==port||st.sessionIndex!==session||await readCalibrationUid()!==uid)throw Error('Sensor während Archivierung gewechselt.');
  st.points={lo:null,hi:null};
  for(const p of draft.points)if(p.kind==='lo'||p.kind==='hi')st.points[p.kind]={v:p.adc_s,pressure:p.pressure,unit:p.unit,name:p.name,gains:{...p.gains},at:p.at};
  st.calpoints=structuredClone(draft.points).map(p=>({...p,gains:{...st.staged}}));
  for(const kind of ['lo','hi'])if(st.points[kind])st.points[kind].gains={...st.staged};
  saveCalibrationCheckpoint({...body.snapshot.guided,stage:savedStage},draft.dspEvidence||null,draft.outputEvidence||null);
  invalidateCalculation('Recovery: DSP und NVM-Freigabe erneut prüfen.');
  refreshPoints();
  await window.ELMOS_ARCHIVE.event('calibration_points_restored',{points:st.calpoints,uid,recoveryUuid:body.calibrationUuid});
  return true;
 }
 async function restoreRecoveryDsp(raw,onProgress=()=>{}){
  const uid=st.uid?.hex,R=window.ELMOS_CALIBRATION_RECOVERY;
  const body=await R.open(raw,{hardwareUid:uid,demo:false}),saved=body.snapshot.draft?.dspEvidence;
  if(!saved)return {restored:0,complete:false,reason:'Älterer Entwurf ohne DSP-Prüfnachweis. DSP einmal erneut messen.'};
  if(!st.calStaged||!coefficientSettingsCurrent()||!activePreflight()||nvmPendingWrite(uid)||newCalibrationBlocker())return {restored:0,complete:false,reason:'DSP-RAM oder Sensorsitzung nicht bestätigt.'};
  const cfg=saved.settings;
  if(!cfg||!Number.isInteger(cfg.count)||cfg.count<1||cfg.count>10||!Array.isArray(cfg.refs)||cfg.refs.length!==cfg.count||!cfg.refs.every(v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite))||!Number.isFinite(cfg.tolerance)||cfg.tolerance<=0||!Number.isFinite(cfg.tempTolerance)||cfg.tempTolerance<=0)return {restored:0,complete:false,reason:'Gesicherte DSP-Prüfeinstellungen unvollständig.'};
  $('calVerifyCount').value=String(cfg.count);$('calVerifyTolerance').value=String(cfg.tolerance);
  if($('devTemperatureTolerance'))$('devTemperatureTolerance').value=String(cfg.tempTolerance);
  cfg.refs.forEach((ref,i)=>verificationRows()[i].querySelectorAll('input').forEach((el,j)=>{el.value=String(ref[j]);}));
  const port=st.port,session=st.sessionIndex,resume=st.live&&!st.manualLivePause;
  const same=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost&&!nvmPendingWrite(uid);
  stopLive();st.calTask=true;
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   onProgress('Gespeicherte DSP-Prüfpunkte gegen aktuellen RAM und Referenzen prüfen …');
   const hardware=await readDspRecoveryHardware(),current={uid,words:st.nvmBackup,points:st.calpoints,fit:st.calfit.registers,hardware,settings:dspRecoverySettings()};
   const records=R.validateDspEvidence(saved,current);
   if(!records||!same())return {restored:0,complete:false,reason:'DSP-Prüfnachweis passt nicht exakt zum aktuellen Messprofil. Erneut messen.'};
   if(cfg.temperatureCheck&&records.some(p=>Math.abs(CAL.dspTemperatureCelsius(p.measuredTemp)-p.temperature-p.temperatureErrorC)>1e-8))return {restored:0,complete:false,reason:'Temperatur-Prüfnachweis nicht konsistent.'};
   st.calValidation=structuredClone(records);st.calVerified=CAL.verificationPointsSufficient(records,cfg.count);
   st.calImage=null;dspRecoveryEvidence=structuredClone(saved);
   saveCalibrationCheckpoint({...body.snapshot.guided,stage:st.calVerified?Math.max(7,Number(body.snapshot.guided?.stage)||7):6},undefined,st.calVerified?body.snapshot.draft.outputEvidence||null:null);
   const map=verificationAttemptMap();map?.clear();
   records.forEach(p=>map?.set(p.slot,{session,uid,pressure:p.pressure,temperature:p.temperature,tolerance:cfg.tolerance,status:'passed',error:p.errorBar,actual:p.actual,expected:p.expected,reason:'Gesicherter Prüfpunkt, RAM erneut bestätigt.'}));
   $('calVerifyList').textContent=records.map(p=>(p.slot+1)+'. '+p.pressure+' '+pressureUnit()+' · DSP_S '+p.actual+' · Abweichung '+p.errorBar.toFixed(5)+' '+pressureUnit()+' · wiederhergestellt').join('\n')||'Noch kein Prüfpunkt aufgenommen.';
   ca('calRamMsg',records.length+'/'+cfg.count+' gespeicherte DSP-Prüfpunkte bestätigt. Keine neue physische Messung.',st.calVerified?'success':'warn');
   await window.ELMOS_ARCHIVE?.event('dsp_verification_restored',{uid,records:st.calValidation,hardware,originalRecoveryUuid:body.calibrationUuid});
   return {restored:records.length,complete:verificationComplete()};
  }catch(error){st.calValidation=[];st.calVerified=false;dspRecoveryEvidence=null;return {restored:0,complete:false,reason:String(error.message||error)};}
  finally{st.calTask=false;renderFlowState();if(resume&&same())startLive();}
 }
 async function restoreRecoveryOutput(raw,onProgress=()=>{}){
  const uid=st.uid?.hex,R=window.ELMOS_CALIBRATION_RECOVERY;
  const body=await R.open(raw,{hardwareUid:uid,demo:false}),saved=body.snapshot.draft?.outputEvidence;
  if(!saved)return {confirmed:false,reason:'Älterer Entwurf ohne bestätigten Ausgangsvorschlag. Ausgang einmal erneut vormerken.'};
  try{
   if(saved.version!==1||!verificationComplete()||!dspEvidenceCurrent()||!activePreflight()||newCalibrationBlocker()||nvmPendingWrite(uid)||saved.uid!==uid||!R.sameValue(saved.words,st.nvmBackup)||!R.sameValue(saved.fit,st.calfit.registers))throw Error('Ausgang: Sensor, NVM oder DSP-Nachweis geändert.');
   const port=st.port,session=st.sessionIndex;
   onProgress('Gespeicherten Ausgang und NVM-Änderungsvorschlag neu prüfen …');
   if(await readCalibrationUid()!==uid||st.port!==port||st.sessionIndex!==session||newCalibrationBlocker())throw Error('Sensor während Ausgangsprüfung gewechselt.');
   const profile=ELMOS_CONFIG.validate({format:'ELMOS-E70311-CONFIG',version:2,label:'Recovery',createdAt:new Date().toISOString(),include:['output'],output:saved.profile},CAL).output;
   expert.applyOutputProfile(profile,{deferAnalogScaling:true});
   if(!R.sameValue(recoveryUiSettings().output,saved.profile))throw Error('Ausgangsparameter nach Übernahme abweichend.');
   expert.restoreRecoveryOutputTarget(saved.target);
   if(outputScalingPreflight().required||!verificationComplete())throw Error('Ausgangsskalierung oder DSP noch nicht bestätigt.');
   const alarmSkipped=!!(saved.alarmSkipped&&body.snapshot.guided?.useAlarms===false&&body.snapshot.uiSettings?.alarm?.mode==='skip');
   if(alarmSkipped)ELMOS_ALARM_EDITOR.skipForCalibration();
   const stage=R.outputResumeStage({stage:body.snapshot.guided?.stage,outputConfirmed:true,alarmSkipped});
   const guided={...body.snapshot.guided,stage};
   saveCalibrationCheckpoint(guided);
   return {confirmed:true,stage,alarmSkipped};
  }catch(error){st.expertOutputPlan=null;st.calImage=null;show('expertOutputMsg','Ausgang erneut vormerken: '+error.message,'warn');return {confirmed:false,reason:String(error.message||error)};}
 }
 window.ELMOS_GUIDED_API=Object.freeze({
  recoveryAvailable:()=>!!recoveryContext(),saveGuidedAfeCheckpoint,
  saveGuidedProgress:guided=>{if(!guided?.plan||!st.calpoints.length||st.nvmDone||st.calTask||st.writing||st.nvmWorking||st.closing)return false;return !!saveCalibrationCheckpoint(guided);},
  hasRecoveryCheckpoint:()=>!demoEnabled&&!!st.uid?.hex&&recoverableCheckpoint(storedCalibrationCheckpoint(st.uid.hex)),
  recoveryCheckpointInfo:()=>{const uid=st.uid?.hex,draft=!demoEnabled&&st.chip&&uid?storedCalibrationCheckpoint(uid):null;return draft?.uid===uid&&recoverableCheckpoint(draft)?{uid,count:draft.points.length,total:Number(draft.reference?.calPointCount)||null,stage:Number(draft.guided?.stage)||4,hasPlan:!!draft.guided?.plan}:null;},
  saveRecoverySnapshot,findRecoverySnapshots,restoreRecoveryPoints,restoreRecoveryDsp,restoreRecoveryOutput,
  recoverySettings:()=>recoveryUiSettings(),
  runGuidedFixedFit,
  autoSession:()=>({uid:st.uid?.hex||null,session:st.sessionIndex,mode:st.mode,chip:!!st.chip,demo:demoEnabled,afe:{...st.staged},filter:st.filterWords?.slice()??null,afeWord:st.afe,temperatureAfe2:st.regs[0x1E]??null,temperatureChannel:chipTemperatureChannel(st.regs[0x1E],st.regs[4]),svdd:bridgeSupplyCode(st.afe0),dspLimit:st.calfit?.outputLimit??null,nvmDone:!!st.nvmDone,backupVerified:hasCurrentNvmBackup()}),
  autoSetSupply:async(expected,code)=>{
   if(demoEnabled||!st.chip||!st.port||st.uid?.hex!==expected.uid||st.sessionIndex!==expected.session||!hasCurrentNvmBackup()||st.calTask||st.writing||st.nvmWorking||st.calpoints.length||st.calStaged)throw Error('Auto-AFE: freie, gesicherte Sensorsession erforderlich.');
   const port=st.port;
   if(await readCalibrationUid()!==expected.uid||st.port!==port||st.sessionIndex!==expected.session)throw Error('Sensor geändert.');
   if(!await commitBridgeSupply(code)||st.port!==port||st.sessionIndex!==expected.session||bridgeSupplyCode(st.afe0)!==code)throw Error('Brückenspannung nicht bestätigt.');
   return code;
  },
  autoAfeSample:async(expected,gain,supply,filter)=>{
   // A running continuous BLE profile can be proved in the exclusive sample
   // scope itself. Unknown/disabled profiles retain full activation readiness.
   const fastReady=!demoEnabled&&st.uid?.hex===expected.uid&&st.sessionIndex===expected.session&&
    fastBleRamAvailable(true)&&st.measurementPeriod===1&&!!st.boot&&(st.regs[4]&3)===2&&hasCurrentNvmBackup();
   if(!fastReady&&!demoEnabled&&st.uid?.hex===expected.uid&&st.sessionIndex===expected.session)await ensureCalibrationMeasurementReady();
   if(demoEnabled||!st.chip||!st.port||st.uid?.hex!==expected.uid||st.sessionIndex!==expected.session||!hasCurrentNvmBackup()||st.calTask||st.writing||st.nvmWorking||st.closing||st.measurementPeriod===0)throw Error('Auto-AFE: Sensor nicht frei oder keine gültige Messverbindung.');
   const port=st.port,resume=st.live&&!st.manualLivePause;
   const sameSession=()=>st.port===port&&st.chip&&st.uid?.hex===expected.uid&&st.sessionIndex===expected.session&&!st.closing;
   const checkProfile=async(initial=false)=>{
    if(!sameSession())throw Error('Sensor geändert.');
     let profile;
     if(initial&&fastReady){
      if(!fastBleRamAvailable()||!hasCurrentNvmBackup())throw Error('Auto-AFE: Messsitzung nicht mehr bestätigt.');
      const backup=st.nvmBackup;
      const [v,lo,hi,...words]=await readRegisterList([0x38,0x50,0x52,...LOCKED,0x0E,R_AFE,0x1E]);
      if(!sameSession()||h(v,2)+h(hi,2)+h(lo,2)!==expected.uid||!hasCurrentNvmBackup()||st.nvmBackup!==backup)throw Error('Sensor oder Original-NVM geändert.');
      const boot=Object.fromEntries(LOCKED.map((a,i)=>[a,words[i]]));
      const [period,afe,afe2]=words.slice(LOCKED.length);
      const plan=CAL.measurementActivationPlan(backup,{4:boot[4],14:period,28:afe,30:afe2},{allowChanges:false});
      if(plan.period!==1||plan.changes.length||!sameBoot(st.boot,boot))throw Error('Auto-AFE: Mess-/Bootprofil geändert; Sensor neu prüfen.');
      // Clear previous ADC conversion before the unchanged 350 ms settling
      // delay; the seven later samples still check CFG_EN and fresh STATUS.
      const [bridge,...rest]=await readRegisterList([R_BRIDGE,...filterRegisters,0x2A]);
      profile=[afe,bridge,...rest.slice(0,-1)];
      if(!sameSession()||!hasCurrentNvmBackup()||st.nvmBackup!==backup)throw Error('Sensor oder Original-NVM geändert.');
     }else if(fastBleRamAvailable()){
      const [v,lo,hi,...words]=await readRegisterList([0x38,0x50,0x52,R_AFE,R_BRIDGE,...filterRegisters]);
      if(!sameSession()||h(v,2)+h(hi,2)+h(lo,2)!==expected.uid)throw Error('Sensor geändert.');
      profile=words;
     }else{
      if(await readCalibrationUid()!==expected.uid)throw Error('Sensor geändert.');
      profile=await readRegisterList([R_AFE,R_BRIDGE,...filterRegisters]);
     }
     const [afe,bridge,...filters]=profile;
    const actual=decodeSafeAFE(afe);
    if(!['pga1','pga2','offset','bridgeInvert'].every(k=>actual[k]===gain[k])||bridgeSupplyCode(bridge)!==supply||!Array.isArray(filter)||!filters.every((w,i)=>w===filter[i]))throw Error('AFE, Brückenspannung oder Filter nicht bestätigt.');
   };
   stopLive();st.calTask=true;renderStatus();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    await checkProfile(true);
    const local=await readLocalBleAfeSeries();
    const values=local||[];
    if(local){
     updateADC({s:local[local.length-1],t:st.adc?.t??null,tc:st.adc?.tc??null},'usb');
    }else for(let i=0;i<7;i++){
     if(!sameSession())throw Error('Sensor geändert.');
     await sleep(i===0?350:120);
     await triggerSingleMeasurement({capture:true});
     if(fastBleRamAvailable()&&st.measurementPeriod===1){
      const [en,status,adc]=await readRegisterList([4,0x36,0x2A]);
      if((en&3)!==2||!(status&2))throw Error('Auto-AFE: keine frische Druck-ADC-Konversion.');
      const value=P.sign16(adc);
       values.push(value);
       updateADC({s:value,t:st.adc?.t??null,tc:st.adc?.tc??null},'usb');
      }else{
      if(((await readReg(4))&3)!==2||!((await readReg(0x36))&2))throw Error('Auto-AFE: keine frische Druck-ADC-Konversion.');
     values.push(P.sign16(await readReg(0x2A)));
     }
    }
    await checkProfile();
    const ordered=values.slice().sort((a,b)=>a-b),adc=ordered[3],spread=ordered[6]-ordered[0],clipped=values.some(v=>v<=-32768||v>=32767);
    return {adc:clipped?(values.some(v=>v<=-32768)?-32768:32767):adc,spread,stable:spread<=Math.max(35,Math.abs(adc)*0.002),values,clipped};
   }finally{st.calTask=false;renderStatus();if(resume&&sameSession())startLive();}
  },
  autoSetGain:async(expected,target)=>{
   if(!st.chip||st.uid?.hex!==expected.uid||st.sessionIndex!==expected.session)throw Error('Sensor geändert');
   const port=st.port;
   if(await readCalibrationUid(readReg,true)!==expected.uid||st.port!==port||st.sessionIndex!==expected.session)throw Error('Sensor geändert');
   if(!await commitGain(target))throw Error($('writeMsg').textContent||'AFE-RAM-Übernahme fehlgeschlagen');
   return {...st.staged};
  },
  prepareAndProgramGuidedNvm,
  verificationResults:guidedVerificationResults,
  state:()=>({
   connectionSession:st.sessionIndex,preferredTransport:preferredTransport(),transport:st.port?(st.port.transport==='ble'?'ble':'usb'):null,chip:!!st.chip,diagnosticUid:st.readOnlySensor||null,usbReady:!!(st.port&&st.readerAlive),usbConnected:!!st.port,demo:demoEnabled,mode:st.mode,adapter:st.adapterKind,adapterAuto:st.adapterAuto,programmerConfirmed:st.programmerConfirmed,bridgeBoard:st.bridgeBoard||null,iface:st.iface,uid:st.uid?.hex||null,
   connectionPreparing:!!(usbConnectBusy||postConnectProfileBusy),connectionPhase:postConnectProfileBusy?'Sensor erkannt · Anzeigeprofil wird geprüft':usbConnectBusy?'Verbindung wird vorbereitet':'',
   connectionBusy:!!(usbConnectBusy||postConnectProfileBusy||st.closing||st.reinitRunning||st.powerCycleRunning||st.magicRunning||st.startupRunning||st.diagRunning||st.writing||st.nvmWorking||st.calTask||st.afeWriteActive||st.ramMeasurementStarting),
   programmerInfo:connectedProgrammerInfo(),connectionMessage:$('connMsg')?.textContent||'',activeArchive:!!window.ELMOS_ARCHIVE?.active,
   // Read-only summary for the guided completion cards; measurements remain owned by the classic workflow.
   points:st.calpoints.map(x=>({kind:x.kind,slot:x.slot,at:x.at,pressure:x.pressure,temperature:x.temperature,
    adc_s:x.adc_s,adc_t:x.adc_t,adc_tc:x.adc_tc,spread:x.spread,sampleCount:x.sampleCount,temperatureSource:x.temperatureSource})),
   calStaged:!!st.calStaged,calVerified:verificationComplete(),nvmDone:!!st.nvmDone,
   capturePending:!!st.calCapturePending,calibrationReady:calEndpointsReady(),calibrationReadinessMessage:calEndpointsReady()?'':calibrationReadinessReason(),
   postBootVerified:!!(st.nvmDone&&st.chip&&st.postBootProof&&st.postBootProof.port===st.port&&st.postBootProof.session===st.sessionIndex&&st.postBootProof.uid===st.uid?.hex),
   nvmBackupVerified:!!st.nvmBackupVerified,currentNvmBackup:hasCurrentNvmBackup(),nvmPlanPrepared:!!st.calImage,blankRamOnlyReason:blankRamOnlyReason(),nvmBusy:!!(st.nvmWorking||st.nvmAttempting||st.nvmRechecking),outputReady:expert.outputReady(),
   calibrationOutputConfirmed:verificationComplete()&&$('expertOutputMsg').classList.contains('success')&&($('expertOutputMode').value==='keep'||!!st.expertOutputPlan&&String(st.expertOutputPlan.mode)===$('expertOutputMode').value),
   outputScalingRequired:outputScalingPreflight().required
  }),
  navigate:n=>step(n),
  refreshNvmCalculator:()=>{expert.refreshEEPROMViewer();void openBridgeCalculatorRam();},
  refreshOutputReadback:()=>expert.refreshOutputPreview(),
  closeSettings:()=>toggleSettings(false),
  navigationSafety:()=>({
   critical:!!(usbConnectBusy||postConnectProfileBusy||st.closing||st.writing||st.nvmWorking||st.nvmAttempting||
    st.afeWriteActive||st.powerCycleRunning||st.magicRunning||
    st.reinitRunning||st.startupRunning||st.diagRunning||
    st.ramMeasurementStarting||st.bridgeReadBusy),
   measuring:!!st.calTask,
   points:st.calpoints.length,calStaged:!!st.calStaged||calibrationWorkspaceCurrent(st.calibrationRamWorkspace),
   nvmDone:!!st.nvmDone,calVerified:!!st.calVerified
  }),
  abortActiveMeasurementForHome:()=>{homeNavigationAbortRequested=true},
  clearHomeMeasurementAbort:()=>{homeNavigationAbortRequested=false},
  clearHomeDraft:async({preserveRecovery=true}={})=>{
   if(st.calTask||st.writing||st.nvmWorking)throw Error('Ein aktiver Chipvorgang darf nicht verworfen werden.');
   await discardCalibrationRamWorkspace();
   if(!preserveRecovery)discardLocalRecovery(st.uid?.hex);
   erasePoints();
   st.calStaged=false;st.calVerified=false;renderFlowState();
  },
  connectGuided,reinitializeGuidedConnection,guidedDiagnostic,readGuidedBlePin,bleConfiguration,setPreferredTransport,
  skipAlarms:()=>ELMOS_ALARM_EDITOR.skipForCalibration(),
  alarmPending:()=>ELMOS_ALARM_EDITOR.pendingForCalibration(),
  alarmStandaloneReady:()=>ELMOS_ALARM_EDITOR.ready(),
  alarmProfile:()=>ELMOS_ALARM_EDITOR.profileFromUi(),
  offerSeriesPreset,
  prepareNewCalibration,
  prepareStandaloneOutput:async()=>{
   if(!st.chip||!st.port||!st.uid?.hex)throw Error('Sensor und Chip-UID zuerst bestätigen.');
   const port=st.port,session=st.sessionIndex,uid=st.uid.hex;
   if(!await nvmScan({expertRead:true})||!hasCurrentNvmBackup())throw Error('Original-NVM konnte nicht vollständig verifiziert werden. Bitte erneut versuchen.');
   const current=()=>st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.chip&&!st.closing&&!st.sensorLost;
   await waitForNewCalibrationIdle({blocker:newCalibrationBlocker,connected:current});
   const resume=st.live&&!st.manualLivePause;st.calTask=true;stopLive();
   try{if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});if(!current())throw Error('Sensorverbindung geändert.');
    const actual=await expert.identify({standaloneOutput:true});
    if(!current()||actual.hex!==uid)throw Error('Sensor-UID geändert.');
   }finally{st.calTask=false;renderStatus();if(resume&&current()&&!st.manualLivePause)startLive();}
   return true;
  },
  prepareNextSensor,saveCompletedSensorPreset,
  applySeriesSettings:applyNextSensorSettings,
  hasKnownSwapPort:async()=>{
   if(st.port&&st.readerAlive)return true;
   if(!navigator.serial)return false;
   const ports=await navigator.serial.getPorts();
   return ports.length===1||(st.adapterKind==='ssp3'&&ports.filter(port=>port.getInfo?.().usbVendorId===0x0403).length===1);
  },
  returnToTasks:async(previousUid)=>{
   stopSeriesPreset();
   if(!previousUid){
    return withProgress('Abgleich wird abgeschlossen',async()=>{
     await finishSensorArchive(st.uid?.hex);
     erasePoints();
     resetNvmUserId();
    },true);
   }
   if(!st.chip||!st.port||!st.readerAlive)return;
   try{
    const uid=await expert.identify();
    if(uid.hex!==previousUid)throw Error('Ein anderer Sensor ist angeschlossen.');
    if(!st.manualLivePause)startLive();
   }catch(error){
    markSensorUnavailable(error.message);
   }
  },
  connectNextSensor:async(selectPort)=>{
   if(st.port&&st.readerAlive){
    await reinitializeSensor();
   }else{
    if(st.port&&!await disconnect())throw Error('USB-Port konnte nicht neu geöffnet werden.');
    await (selectPort?choose():auto());
   }
   if(!st.chip)throw Error($('connMsg').textContent);
  },
  refresh:()=>{renderCalPoints();renderFlowState();renderStatus()},
  telemetry:()=>guidedTelemetry(),
  configurePtcDev:async(profile,code,temperature,onProgress)=>{
   if(!ptcDev||!st.port||!st.chip||st.calTask||st.writing||st.nvmWorking)throw Error('Nur am verbundenen freien DEV-Sensor verfügbar.');
   if(!['bridge','external'].includes(selectedTemperatureSource())||profile.source!==selectedTemperatureSource())throw Error('Temperaturquelle auswählen.');
   if(!demoEnabled)return configureHardwareTemperature(profile,code,temperature,onProgress);
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   if(profile.source==='external')demoPort.setExternalProfile(profile,code);else demoPort.setPtcProfile(profile,code);
   st.afe0=await readReg(0x1A);st.regs[0x1A]=st.afe0;st.regs[0x1E]=await readReg(0x1E);st.regs[4]=await readReg(4);
   erasePoints();st.trend=[];demoPort.setReference((Number($('pmin').value)+Number($('pmax').value))/2,temperature);
   renderAFEStepperState();await readADC();renderStatus();return {afe0:st.afe0,afe2:st.regs[0x1E],cfgEn:st.regs[4]};
  },
  setPtcDevReference:async(pressure,temperature)=>{
   if(!ptcDev||!demoEnabled||!st.chip||st.calTask||st.writing||st.nvmWorking)throw Error('Kein freier DEV-Demosensor.');
   demoPort.setReference(pressure,temperature);if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});await readADC();
  },
  clearPtcDev:()=>{if(selectedTemperatureSource()==='internal')return;if(demoEnabled&&demoPort.ptcConfigured()){demoPort.clearPtcProfile();erasePoints();st.trend=[];}else if(!demoEnabled){st.ptcHardware=null;st.calibrationPreflight=null;invalidateCalculation('Temperaturprofil geändert. AFE erneut ins RAM übernehmen.');}},
  ptcDevHardwareReady:()=>!!hardwareTemperature(),
  readSensorTemperatureSelection,
  sensorTemperatureSource:()=>st.chip&&Number.isInteger(st.regs[0x1E])?CAL.temperatureSourceFromAfe2(st.regs[0x1E]):null,
  ptcDevStoredProfile:()=>{
   const words=hardwareTemperature(),record=st.ptcHardware;
   if(!words||!record?.stored||!hasCurrentNvmBackup()||st.regs[0x1E]!==words.afe2||((st.afe0^words.afe0)&0xf3)!==0)return null;
   return {...words,uid:record.uid,adc:record.adc};
  },
  ensureInternalTemperatureProfile,

  afeStats:since=>guidedAfeStats(since),
  redraw:()=>draw(),

 });

 // One-Wire reconnect lab is independent of the guided calibration and never
 // grants general-purpose boot-register writes or performs a second NVM write.

 // Guided lab: one start, automatic preparation/program/reboot; explicit physical
 // handoff only when an unchanged v0.14 firmware cannot authorize a write.
 const owLabKey='elmos-onewire-reconnect-lab-v1';
 let owLabBusy=false,owLabRecord=null,owLabForceSsp3Start=false,owLabVariant=null,owLabJournal=[],owLabStage='idle',owLabDetail='',owLabDbPromise=null,owLabStorageError='',owLabLoaded=false,owLabLoading=false;
 try{const old=JSON.parse(localStorage.getItem(owLabKey)||'null');if(old?.schema===1)owLabRecord=old}catch(_){}
 const owLabFirmware=()=>st.adapterKind==='ssp3'?(/^[0-9A-F]{2}(\.[0-9A-F]{2}){3}$/i.test(st.firmware)?st.firmware:null):String(debugTrace.versionReply?.raw||'').match(/ESP32-C3 SuperMini[^\r\n]*\bv(0\.\d+)\b/i)?.[1]||null;
 const owLabAdapter=()=>$('owLabAdapter').value;
 const owLabMatches=adapter=>adapter==='ssp3'?st.adapterKind==='ssp3':st.adapterKind==='bridge'&&st.bridgeBoard==='ESP32-C3 SuperMini';
 const owLabCold=adapter=>adapter==='ssp3'?psscRecoveryProven():bridgeColdStartVerified();
 const owLabFwMatches=(adapter,versions)=>owLabMatches(adapter)&&!!owLabFirmware()&&(!versions||versions.includes(owLabFirmware()))&&!st.adapterNoReply&&st.readerAlive;
 const owLabHasBaseline=()=>!!(owLabRecord&&(owLabRecord.verified||owLabRecord.readOnlyBaseline)&&Array.isArray(owLabRecord.programmed||owLabRecord.original)&&(owLabRecord.programmed||owLabRecord.original).length===64&&!['programming','write-uncertain'].includes(owLabRecord.phase));
 const owLabPending=()=>!!(owLabRecord&&['programming','write-uncertain','written','await-ssp3','await-v14','await-new','await-manual','preparing','prepared','worst-bridge','worst-restore','worst-hold'].includes(owLabRecord.phase));
 function owLabDatabase(){
  if(!owLabDbPromise)owLabDbPromise=new Promise((resolve,reject)=>{
   const q=indexedDB.open('elmos-onewire-lab',1);
   q.onupgradeneeded=()=>{if(!q.result.objectStoreNames.contains('runs'))q.result.createObjectStore('runs',{keyPath:'runId'})};
   q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error||Error('IndexedDB nicht verfügbar'));q.onblocked=()=>reject(Error('Labordatenbank blockiert'));
  });
  return owLabDbPromise;
 }
 async function owLabStore(){
  if(!owLabRecord?.runId)return;
  const db=await owLabDatabase();
  await new Promise((resolve,reject)=>{
   const tx=db.transaction('runs','readwrite');
   tx.objectStore('runs').put({runId:owLabRecord.runId,record:debugValue(owLabRecord),journal:owLabJournal.slice()});
   tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||Error('Labordaten nicht gespeichert'));tx.onabort=()=>reject(tx.error||Error('Labordaten nicht gespeichert'));
  });
 }
 async function owLabLoad(){
  if(owLabLoaded)return;
  if(owLabLoading)return;
  owLabLoading=true;
  if(!owLabRecord?.runId){
   if(owLabRecord){owLabRecord.snapshots??=[];owLabRecord.events??=[];owLabRecord.attempts??=[];owLabRecord.runId='legacy-'+Date.now();if(['programming','write-uncertain'].includes(owLabRecord.phase)){owLabRecord.phase='write-uncertain';owLabRecord.verified=false;}else if(owLabRecord.verified){owLabRecord.phase='written';}else owLabRecord.phase='prewrite-failed';}
   owLabLoading=false;owLabLoaded=true;return;
  }
  try{
   const db=await owLabDatabase();
   const value=await new Promise((resolve,reject)=>{const q=db.transaction('runs').objectStore('runs').get(owLabRecord.runId);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
   if(value){const phase=owLabRecord.phase;owLabJournal=value.journal||[];owLabRecord=value.record;
    // A reload during a write is never an authorization to write or reboot.
    if(['programming','write-uncertain'].includes(phase)||owLabRecord.phase==='programming'){owLabRecord.phase='write-uncertain';owLabRecord.verified=false;}
   }else{owLabStorageError='Gespeicherter Volltrace nicht verfügbar.';owLabRecord.phase='write-uncertain';owLabRecord.verified=false;}
  }catch(e){owLabStorageError='Labordaten nicht geladen: '+e.message;owLabRecord.phase='write-uncertain';owLabRecord.verified=false;}
  finally{owLabLoading=false;owLabLoaded=true;owLabRecord.snapshots??=[];owLabRecord.events??=[];owLabRecord.attempts??=[];if(['preparing','prepared'].includes(owLabRecord.phase)){if(owLabRecord.worstMode&&owLabRecord.verified&&owLabRecord.programmed)owLabRecord.phase='worst-hold';else if(!owLabRecord.writeStarted)owLabRecord.phase='prewrite-failed';else owLabRecord.phase='write-uncertain';}if($('owLabRestoreAdapter'))$('owLabRestoreAdapter').value=owLabRecord.restoreAdapter||owLabRecord.writerAdapter||'ssp3';}
 }
 function owLabSave(){
  if(!owLabRecord)return;
  localStorage.setItem(owLabKey,JSON.stringify({schema:1,runId:owLabRecord.runId,uid:owLabRecord.uid,phase:owLabRecord.phase,verified:!!owLabRecord.verified}));
 }
 function owLabEvent(message,data={}){
  if(owLabRecord){const event={at:new Date().toISOString(),stage:owLabStage,message,...data};owLabRecord.events.push(event);owLabJournal.push({kind:'lab',...event});}
  owLabRender();
 }
 async function owLabCheckpoint(message){
  owLabEvent(message);
  // Store original/plan, every trace entry and phase before writes or port changes.
  owLabSave();await owLabStore();
 }
 window.ELMOS_ONEWIRE_LAB_CAPTURE=(kind,entry)=>{
  if(owLabBusy&&owLabRecord)owLabJournal.push({kind,stage:owLabStage,...debugValue(entry)});
 };
 function owLabTrace(){
  return debugValue({session:st.sessionIndex,adapter:st.adapterKind,firmware:owLabFirmware(),versionReply:debugTrace.versionReply,
   bridgeInfo:debugTrace.bridgeInfo,coldStart:owLabCold(st.adapterKind),ssp3Trials:st.startupTrials||[],powerCycle:st.powerCycleResult,magicCookie:st.magicResult,
   ramRecovery:st.psscRamRecovery,afeRestored:st.coldStartAfeRestored,adapterNoReply:st.adapterNoReply,readerAlive:st.readerAlive,
   uid:st.uid?.hex||null,readOnlyUid:st.readOnlySensor,plcAddress:st.plcAddress,plcAddressVerified:st.plcAddressVerified,
   powerConfigured:st.sensorPowerEnabled,physicalVddMeasured:false,attempts:st.bridgePlcAttempts||[],regs:st.regs,
   originalNvm:debugTrace.originalNvm,ramReads:debugTrace.ramReads,nvmReads:debugTrace.nvmReads,errors:debugTrace.errors,
   settings:{baud:$('baud').value,plcBaud:$('plcBaud').value,gpio4:$('plcGpio4Mode').checked,hostFormat:st.plcHostFormat}});
 }
 function owLabSnapshot(label){if(owLabRecord)(owLabRecord.snapshots??=[]).push({at:new Date().toISOString(),label,...owLabTrace()});}
 function owLabSetStage(stage,message){owLabStage=stage;owLabDetail=message;owLabEvent(message);}
 function owLabProgress(label,n,total){owLabDetail=label+': '+n+'/'+total; $('owLabState').textContent=owLabDetail; if(n===total||n%8===0)owLabEvent(owLabDetail);}
 function owLabRender(){
  const r=owLabRecord,phase=r?.phase||'idle';
  $('owLabSettings').hidden=!$('expertMode').checked;
  const writerName=(r?.writerAdapter||'ssp3')==='bridge'?'ESP32 v0.14':'SSP3';
  const compareName=(r?.writerAdapter||'ssp3')==='bridge'?'SSP3':'ESP32 v0.14';
  const status=owLabBusy?'Läuft automatisch · '+(owLabDetail||owLabStage):phase==='worst-bridge'?'4-ms-NVM verifiziert. Sensor ohne Programmer starten, Analogausgang extern prüfen und dann '+(r?.compareOther===false?writerName:compareName)+' anschliessen.':phase==='worst-restore'||phase==='worst-hold'||r?.worstMode&&phase==='written'?'Programmer für Wiederherstellung auswählen und anschliessen. Fortsetzen prüft UID und aktuelles NVM, stellt danach das Original wieder her.':phase==='await-ssp3'?'Sensor am originalen SSP3 anschliessen. Fortsetzen liest und prüft zuerst das vollständige Original-NVM und dieselbe UID; programmiert nur bei gültigem Änderungsplan.':phase==='await-v14'?'Denselben Sensor an ESP32 v0.14 anschliessen. Kein weiteres NVM-Schreiben.':phase==='await-new'?'v0.14 ohne bestätigte Sensorantwort. v0.16 installieren und fortsetzen. Kein weiteres NVM-Schreiben.':phase==='await-manual'?'Automatischer Start nicht bestätigt. Sensor sicher stromlos machen und wieder anschliessen; dann Fortsetzen. Kein NVM-Schreiben.':phase==='write-uncertain'?'Schreibzustand unklar. Nicht neu starten oder erneut programmieren. Protokoll exportieren.':phase==='written'?(r?.readOnlyBaseline?'Original-NVM gesichert, nicht programmiert. Fortsetzen startet nur die Wiederverbindung.':'NVM verifiziert. Fortsetzen startet nur die Wiederverbindung.'):phase==='programming'?'Unterbrochene Programmierung. Kein Neustart; Protokoll sichern.':r?('Test '+(r.uid||'—')+' · '+phase):'Bereit. Programmer auswählen und Start drücken.';
  $('owLabState').textContent=status+(owLabStorageError?' · '+owLabStorageError:'');
  if($('owLabMatrixResults'))$('owLabMatrixResults').textContent=owLabMatrixSummary();
  $('owLabChecks').textContent='Adapter: '+(st.bridgeBoard||st.adapterKind||'—')+' · Firmware: '+(owLabFirmware()||'—')+'\nChip-UID: '+(st.uid?.hex||'—')+' · Kaltstart: '+(owLabCold(st.adapterKind)?'bestätigt':'nicht bestätigt');
  $('owLabLog').textContent=r?[...(Array.isArray(r.events)?r.events:[]).map(x=>x.at+'  '+x.message),...(Array.isArray(r.changes)?r.changes:[]).map(x=>'NVM 0x'+h(x.address)+'  0x'+h(x.from,2)+' → 0x'+h(x.to,2))].join('\n'):'Noch kein Test gestartet.';
  if(r&&!owLabLoaded)$('owLabLog').textContent='Gespeichertes Testprotokoll wird beim Öffnen des Labortests geladen.';
  $('owLabLog').scrollTop=$('owLabLog').scrollHeight;
  $('owLabStageList').textContent=['prepare','backup','program','restart','magic','verify','done'].map((s,i)=>(owLabStage===s?'▶ ':owLabStage==='done'||['prepare','backup','program','restart','magic','verify','done'].indexOf(owLabStage)>i?'✓ ':'○ ')+['Verbindung vorbereiten','Original-NVM sichern',r?.readOnlyBaseline?'NVM-Schreiben übersprungen (bereits deaktiviert)':'NVM schreiben und verifizieren','Sensor neu starten','Magic Cookie / PLC-Zugriff','UID und NVM prüfen','Ergebnis'][i]).join('  ·  ');
  $('owLabStart').disabled=owLabBusy||!owLabLoaded||owLabPending();
  $('owLabManual').hidden=phase!=='await-new';$('owLabManual').disabled=owLabBusy||!owLabLoaded;
  $('owLabFinish').hidden=!r||!['await-new','await-manual','await-v14','await-ssp3','written'].includes(phase);$('owLabFinish').disabled=owLabBusy||!owLabLoaded;
  $('owLabContinue').hidden=!['await-ssp3','await-v14','await-new','await-manual','written','worst-bridge','worst-restore','worst-hold'].includes(phase);
  $('owLabContinue').disabled=owLabBusy||!owLabLoaded;
  $('owLabContinue').textContent=phase==='worst-bridge'?(r?.compareOther===false?writerName+' angeschlossen – Original wiederherstellen':compareName+' angeschlossen – vergleichen'):phase==='worst-restore'||phase==='worst-hold'||r?.worstMode&&phase==='written'?'Programmer angeschlossen – Original wiederherstellen':phase==='await-ssp3'?'SSP3 angeschlossen – fortsetzen':phase==='await-new'?'Neue Firmware installiert – fortsetzen':phase==='await-v14'?'ESP32 v0.14 angeschlossen – fortsetzen':phase==='await-manual'?'Sensor stromlos gemacht – fortsetzen':'Wiederverbindung starten';
  $('owLabFlash').hidden=phase!=='await-new';
  const chosenMode=$('owLabMode')?.value||'matrix';
  $('owLabAdapter').disabled=owLabBusy||owLabPending();
  if($('owLabWorstOptions'))$('owLabWorstOptions').hidden=chosenMode!=='worst'||owLabPending();
  if($('owLabWorstCompare'))$('owLabWorstCompare').disabled=owLabBusy||owLabPending();
  if($('owLabRestoreOptions'))$('owLabRestoreOptions').hidden=!r?.worstMode||!['worst-restore','worst-hold','written'].includes(phase);
  if($('owLabRestoreAdapter'))$('owLabRestoreAdapter').disabled=owLabBusy;
  if($('owLabReadOnly'))$('owLabReadOnly').disabled=owLabBusy||owLabPending()||chosenMode!=='matrix';
  $('owLabCompareAdapter').disabled=owLabBusy;
  $('owLabCompare').disabled=owLabBusy||!owLabLoaded||!owLabHasBaseline()||['programming','write-uncertain'].includes(phase);
  $('owLabCompare').hidden=!owLabHasBaseline()||!!r?.worstMode&&phase!=='complete';
  if($('owLabMode'))$('owLabMode').disabled=owLabBusy||owLabPending();
  if($('owLabAnalogEvidence'))$('owLabAnalogEvidence').hidden=phase!=='worst-bridge';
  if(r?.worstMode&&phase!=='complete')$('owLabFinish').hidden=true;
  $('owLabClose').disabled=owLabBusy;
  $('owLabExport').disabled=!r||!owLabLoaded;
  $('owLabExport').textContent='Vollständiges Testprotokoll exportieren ('+owLabJournal.length+' Einträge)';
 }
 function owLabAssertIdle(){
  if(demoEnabled)throw Error('Der Wiederverbindungstest benötigt echte Hardware.');
  if(autoReconnectBusy||st.calTask||st.writing||st.nvmWorking||st.nvmAttempting||st.reinitRunning||st.powerCycleRunning||
     st.magicRunning||st.startupRunning||st.diagRunning||st.ramMeasurementStarting||st.bridgeReadBusy||
     st.calStaged||st.calpoints.length||window.ELMOS_ARCHIVE?.active||window.ELMOS_TEST_LOGGER?.isBusy())
   throw Error('Zuerst laufenden Abgleich, Archiv oder Diagnose abschliessen.');
 }
 async function owLabConnect(port,adapter){
  $('adapterType').value=adapter;$('iface').value='plc';
  if(adapter==='bridge')$('plcPowerCycle').checked=true;else $('plcPowerConfirm').checked=true;
  owLabForceSsp3Start=adapter==='ssp3';
  try{await connect(port)}finally{owLabForceSsp3Start=false}
  stopLive();if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
 }
 async function owLabDrainLive(){
  stopLive();
  if(st.liveReadPromise)await st.liveReadPromise.catch(e=>logging('Letzte Live-Abfrage: '+e.message));
  await st.cmdQueue;
  logging('Labortest: Live-Abfrage und serielle Befehlswarteschlange abgeschlossen.');
 }
 async function owLabDisconnect(){
  await owLabDrainLive();
  if(st.port&&!await disconnect())throw Error('USB konnte nicht getrennt werden.');
 }
 async function owLabReopen(port,adapter,label){
  await owLabDrainLive();
  owLabSnapshot('Vor USB-Trennung: '+label);
  await owLabCheckpoint('USB trennen, '+label);
  await owLabDisconnect();
  await sleep(1000);
  // Clear stale diagnostics only for this dedicated lab connection.
  st.bridgePlcAttempts=[];st.bridgeColdStart=null;st.bridgeV2BlankStart=null;st.bridgeV2I2cStart=null;st.bridgeEffectiveBaud=null;st.replyBuffer='';
  await owLabConnect(port,adapter);
  owLabSnapshot('Nach Verbindung: '+label);
  await owLabCheckpoint('Verbindungsversuch abgeschlossen: '+label);
 }
 function owLabRetryableRead(error){
  return /PLC_NO_VALID_FRAME|PLC_BAD_CRC|PLC nothing received|CRC8-Prüfung fehlgeschlagen bei Register/i.test(String(error?.message||error));
 }
 function owLabSessionGuard(){
  const port=st.port,session=st.sessionIndex,uid=st.uid?.hex,address=st.plcAddress;
  return ()=>!!(port&&uid&&st.port===port&&st.sessionIndex===session&&st.uid?.hex===uid&&st.plcAddress===address&&st.chip&&st.readerAlive&&!st.closing&&!st.sensorLost);
 }
 function owLabReadRegister(same){
  return async(addr,timeoutMs)=>{
   for(let n=1;n<=3;n++){
    if(!same())throw Error('USB-Sitzung, PLC-Adresse oder Chip-UID geändert; Lesen abgebrochen.');
    try{const value=await readReg(addr,timeoutMs);if(!same())throw Error('Sensor während Registerlesung geändert.');return value;}
    catch(error){
     if(n===3||!same()||!['bridge','ssp3'].includes(st.adapterKind)||!owLabRetryableRead(error))throw error;
     owLabEvent('PLC-Lesefehler Register 0x'+h(addr)+'; gezielte Wiederholung '+(n+1)+'/3. Kein Schreibbefehl wiederholt.',{address:addr,attempt:n,error:error.message});
     await sleep(40*n);
    }
   }
  };
 }
 async function owLabRead(){
  await owLabDrainLive();
  const same=owLabSessionGuard(),read=owLabReadRegister(same);
  for(let n=1;n<=2;n++){
   if(!same())throw Error('USB-Sitzung oder Chip-UID geändert; NVM-Lesen abgebrochen.');
   const ok=await nvmScan({expertRead:true,postBoot:true,labRead:read,labProgress:(n,total)=>owLabProgress('NVM-Sicherung',n,total)});
   if(ok&&same()&&hasCurrentNvmBackup())return st.nvmBackup.slice();
   const detail=$('backupMsg').textContent||$('nvmMsg').textContent||'Aktuelle 64-Wort-NVM-Sicherung nicht bestätigt.';
   const error=Error(detail);
   owLabSnapshot('NVM-Leseversuch '+n+' fehlgeschlagen');
   await owLabCheckpoint('NVM-Leseversuch '+n+'/2: '+detail);
   if(n===2||!same()||!owLabRetryableRead(error))throw error;
   owLabEvent('Flüchtiger PLC-Lesefehler: vollständige 64-Wort-Sicherung wird einmal wiederholt. Kein Neustart, kein NVM-Schreiben.');
   await sleep(150);
  }
  throw Error('NVM-Sicherung nicht bestätigt.');
 }
 function owLabWorstPlan(before,original,step){
  const valid=w=>Array.isArray(w)&&w.length===64&&w.every(x=>Number.isInteger(x)&&x>=0&&x<=65535)&&CAL.crc16(w)===w[63]&&CAL.crc8(w)===(w[15]>>>8)&&CAL.oneWireStartupStatus(w).ok;
  if(!valid(before)||!valid(original)||![1,2,3].includes(CAL.oneWireStartupStatus(original).mode))throw Error('Worst Case benötigt CRC-geprüftes, analoges Referenz-NVM mit aktivem Startweg.');
  const build=windowCode=>{const w=original.slice();w[17]&=~4;w[18]=(w[18]&~0x3000)|(windowCode<<12);w[19]&=~0x0180;w[63]=CAL.crc16(w);return w;};
  const four=build(0),ten=build(1);
  const same=(a,b)=>a.every((v,i)=>v===b[i]);
  if(![original,four,ten].some(x=>same(before,x)))throw Error('NVM entspricht keinem freigegebenen Laborabbild.');
  const after=step==='restore'?original.slice():step==='stage10'?ten:step==='worst4'?four:null;
  if(!after||!valid(after))throw Error('Ungültiges Worst-Case-Ziel.');
  const changes=after.flatMap((to,index)=>to===before[index]?[]:[{index,address:index*2,from:before[index],to}]);
  const mask={17:4,18:0x3000,19:0x0180,63:0xFFFF};
  if(changes.some(x=>!mask[x.index]||((x.from^x.to)&~mask[x.index])))throw Error('Worst Case: nicht freigegebene NVM-Änderung.');
  return {before:before.slice(),after,changes,worstStep:step};
 }
 function owLabWorstWriterChecks(adapter){
  const checks={adapter:owLabMatches(adapter)&&st.adapterKind===adapter,interface:st.iface==='plc',chip:!!st.chip,uid:!!st.uid?.hex,reader:!!st.readerAlive,plcAddress:!!st.plcAddressVerified,coldStart:owLabCold(adapter),firmware:owLabFwMatches(adapter,adapter==='bridge'?['0.14']:null)};
  if(adapter==='ssp3')checks.psscRecovery=psscRecoveryProven();
  else Object.assign(checks,{esp32:st.bridgeBoard==='ESP32-C3 SuperMini',sensorPower:st.sensorPowerEnabled===true,genericRam:st.bridgeGenericRam===true,userNvm:st.bridgeUserNvm===true,outputNvm:st.bridgeOutputNvm===true,combinedRecovery:bridgeCombinedRecoveryReady(),noAfeRepair:!st.coldStartAfeRestored});
  return {adapter,firmware:owLabFirmware(),firmwareDescription:st.firmware,uid:st.uid?.hex??null,checks,failed:Object.keys(checks).filter(key=>!checks[key])};
 }
 function owLabWorstWriterReady(adapter){return owLabWorstWriterChecks(adapter).failed.length===0;}
 function owLabWorstWriterAssert(adapter){
  const proof=owLabWorstWriterChecks(adapter);
  owLabEvent('Worst-Case-Schreibvorprüfung '+adapter+' / '+(proof.firmware||'unbekannt')+': '+(proof.failed.length?'nicht bestätigt – '+proof.failed.join(', '):'alle Voraussetzungen bestätigt; Firmware-ARM folgt vor NVM-Schreiben.'),{writerChecks:proof});
  if(proof.failed.length)throw Error('Worst-Case-Schreibvorprüfung: '+proof.failed.join(', ')+'. Kein NVM geschrieben.');
 }
 function owLabWorstValidate(plan,r){
  const adapter=plan.worstStep==='restore'?(r?.restoreAdapter||r?.writerAdapter||'ssp3'):(r?.writerAdapter||'ssp3');
  if(!r?.worstMode||!owLabBusy||!owLabWorstWriterReady(adapter)||!hasCurrentNvmBackup())throw Error('Worst-Case-Schreibfreigabe fehlt: aktueller Kaltstart, UID, PLC-Adresse und NVM-Fähigkeit des ausgewählten Programmers erforderlich.');
  const expected=owLabWorstPlan(plan.before,r.original,plan.worstStep);
  if(!CAL.sameNvmImage(expected.after,plan.after)||JSON.stringify(expected.changes)!==JSON.stringify(plan.changes)||!plan.changes.length)throw Error('Worst-Case-Plan geändert oder leer.');
  if(!CAL.sameNvmImage(plan.before,r.programmed||r.original))throw Error('Worst Case: aktuelles Abbild nicht erwartet.');
  return true;
 }
 async function owLabWorstRamMatches(words,read){
  const cfg=await read(0x06),pads=await read(0x0A);
  return !!((cfg&4)&&(pads&0x0180)===0x0180&&P.plcAddressFromConfig(cfg,pads)===st.plcAddress&&P.plcAddressFromConfig(words[17],words[19])===st.plcAddress&&
   (CAL.oneWireBootRegisterMatches(words,cfg,6,{startupAccess:true,psscRecovery:true})||CAL.timedPlcRamMatches(words,cfg))&&CAL.oneWireBootRegisterMatches(words,pads,10,{startupAccess:true,psscRecovery:true}));
 }
 async function owLabWrite(plan){
  if(nvmPendingWrite(st.uid?.hex))throw Error('Ungeklärtes NVM-Journal: Laborschreiben gesperrt.');
  const r=owLabRecord,port=st.port,session=st.sessionIndex;
  const ssp=st.adapterKind==='ssp3';
  const worst=!!plan.worstStep;
  if(worst)owLabWorstValidate(plan,r);
  const eligible=worst?await owLabWorstRamMatches(plan.before,owLabReadRegister(owLabSessionGuard())):ssp?psscRecoveryProven()&&hasCurrentNvmBackup()&&st.plcAddressVerified&&
   P.plcAddressFromConfig(plan.before[17],plan.before[19])===st.plcAddress&&
   CAL.oneWireStartupStatus(plan.before).permanent&&CAL.timedPlcRamMatches(plan.before,st.regs[0x06]):timedOneWireReady(st.nvmBackup);
  if(!eligible||st.uid?.hex!==r.uid||!plan.before.every((w,i)=>w===st.nvmBackup[i]))
   throw Error('NVM unverändert. '+(ssp?'SSP3-Kaltstart, UID, PLC-Adresse oder RAM/NVM-Kompatibilität nicht bestätigt.':'Firmware-Kaltstart, aktuelles NVM, PLC-Adresse und kompatibles RAM müssen bestätigt sein.'));
  // Persist original and intended image before any maintenance write.
  r.phase='prepared';await owLabCheckpoint('Vorprüfung: noch kein NVM-Wort geschrieben.');
  if(!expert.archiveCurrentNvm('One-Wire Labortest: Original-NVM'))throw Error('Original-Backup nicht gespeichert.');
  // Original-NVM is already durably stored in the run database and included in the final export.
  st.nvmWorking=true;st.writing=true;st.calTask=true;st.ramWriteScope='nvm';stopLive();
  let started=false,verified=false;
  const same=owLabSessionGuard(),read=owLabReadRegister(same);
  try{
   if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
   const uid=h(await read(0x38),2)+h(await read(0x52),2)+h(await read(0x50),2);
   if(uid!==r.uid||st.port!==port||st.sessionIndex!==session)throw Error('Sensoridentität geändert.');
   const boot=await bootSnapshot(read);
   await ramGrant();
   for(let i=0;i<64;i++){if(await nvmReadWord(i*2,read)!==plan.before[i])throw Error('Original-NVM geändert: Wort '+i);owLabProgress('Schreibvorprüfung – noch kein NVM geschrieben',i+1,64);}
   const ram=await read(0x06);
   if(worst){owLabWorstValidate(plan,r);if(!await owLabWorstRamMatches(plan.before,read))throw Error('Worst Case: RAM-Freigabe geändert.');}
   else{
    if(!CAL.timedPlcRamMatches(plan.before,ram)||!(ssp?psscRecoveryProven()&&hasCurrentNvmBackup():timedOneWireReady(st.nvmBackup)))throw Error('RAM-Freigabe geändert.');
    CAL.protectStartupCommunication(plan.before,plan.after,{allowTimedOneWire:true,interfaceMode:'plc'});
   }
   if(!ssp){const reply=await exchange('NVM ARM HOST');
   if(!/(?:^|[\r\n])# NVM HOST ARMED(?:[\r\n]|$)/i.test(reply))throw Error('Bridge-NVM-Freigabe nicht bestätigt.');
   }
   for(const x of [0x98BD,0x25BF,0x36D8])await maintWrite(0x4E,x);
   if(!((await read(0x46))&8))throw Error('NVM User-Bereich nicht freigegeben.');
   const order=i=>i===17?62.5:i;
   for(const x of plan.changes.slice().sort((a,b)=>order(a.index)-order(b.index))){
    if(!(worst?[17,18,19,63]:[17,18,63]).includes(x.index)||x.to!==plan.after[x.index])throw Error('NVM-Laborwort nicht erlaubt.');
    if(!same())throw Error('Sensor vor Schreibbefehl geändert.');
    await maintWrite(0x4A,x.to);r.phase='programming';r.writeStarted=true;owLabDetail='NVM-Wort 0x'+h(x.address)+' wird programmiert';await owLabCheckpoint('Vor NVM-Wort '+x.index+' (Schreibbefehl folgt)');
    if(!same())throw Error('Sensor vor Schreibbefehl geändert.');
    started=true;await maintWrite(0x4E,0xA300|x.address);
    if((await nvmWaitIdle(18000,25,80,read))&64)throw Error('CM CRC-Fehler.');
    if(await nvmReadWord(x.address,read)!==x.to)throw Error('NVM-Wort nicht verifiziert: '+x.index);
    owLabEvent('NVM-Wort '+x.index+' geschrieben und rückgelesen.');
   }
   await maintWrite(0x4E,0);await maintWrite(0x4E,0x8800);await nvmWaitIdle(15000,25,80,read);
   const words=[];for(let i=0;i<64;i++){words.push(await nvmReadWord(i*2,read));owLabProgress('NVM-Rücklesekontrolle',i+1,64);}
   if(!same()||!words.every((v,i)=>v===plan.after[i])||CAL.crc16(words)!==words[63]||CAL.crc8(words)!==(words[15]>>>8)||
      ((await read(0x46))&64)||!sameBoot(boot,await bootSnapshot(read)))throw Error('NVM-Gesamtvergleich/CRC/Bootprüfung fehlgeschlagen.');
   r.programmed=words;r.verified=true;r.phase='written';verified=true;
   if(worst)(r.worstWrites??=[]).push({step:plan.worstStep,adapter:st.adapterKind,firmware:owLabFirmware(),at:new Date().toISOString(),changes:plan.changes,before:plan.before,after:words.slice(),crcVerified:true});
   owLabEvent('64/64 NVM-Wörter, CRC8/16 und unveränderte RAM-Bootregister bestätigt.');
  }catch(e){
   r.phase=started?'write-uncertain':'prewrite-failed';owLabEvent('Abbruch: '+e.message);throw e;
  }finally{
   try{
    await maintWrite(0x4E,0);
    if(!ssp){const reply=await exchange('NVM DISARM');if(!/NVM DISARMED/i.test(reply))throw Error('NVM DISARM nicht bestätigt.');}
   }catch(e){verified=false;r.verified=false;r.phase='write-uncertain';owLabEvent('Schreibsperre nicht bestätigt: '+e.message);}
   st.ramWriteScope=null;st.nvmWorking=false;st.writing=false;st.calTask=false;renderStatus();
  }
  if(!verified)throw Error('Keine bestätigte vollständige NVM-Programmierung; KEIN automatischer Neustart.');
  await owLabCheckpoint('NVM verifiziert und Schreibfreigabe aufgehoben');
 }

 function owLabNoAnswer(adapter){
  if(!owLabFwMatches(adapter,null))return false;
  if(adapter==='ssp3')return (st.startupTrials||[]).some(x=>x.powerRestored===true&&!x.readVerified&&(/PLC nothing received|keine.*antwort/i.test(x.error||'')||x.delayResults?.length&&x.delayResults.every(d=>d.postEnableNoReply===true)));
  const attempts=st.bridgePlcAttempts||[];
  if(attempts.some(x=>x.addressProbes?.some(p=>p.result==='CRC_OK')))return false;
  return attempts.some(x=>x.result==='failed'&&/PLC_(NO_VALID_FRAME|BAD_CRC|ADDRESS_MISMATCH|IDENTITY_UNVERIFIED)/.test(x.error||''));
 }
 async function owLabAssess(adapter,versions,label){
  const r=owLabRecord,trace={label,...owLabTrace(),result:'inconclusive'};
  r.attempts.push(trace);
  if(!owLabFwMatches(adapter,versions)){owLabEvent('Adapter/Firmware nicht bestätigt – '+label);return 'inconclusive';}
  if(!st.chip||!st.uid?.hex){
   trace.result=owLabNoAnswer(adapter)?'failed':'inconclusive';
   owLabEvent(label+': '+trace.result+' – '+$('connMsg').textContent);return trace.result;
  }
  if(st.uid.hex!==r.uid){owLabEvent('Andere Chip-UID: '+st.uid.hex+' – Test gestoppt.');return 'inconclusive';}
  // CRC/UID communication proof is distinct from measurement readiness.
  // Read and validate persistent image even when startup needed volatile AFE repair.
  owLabSetStage('verify','Chip-UID bestätigt; vollständiges NVM nach Neustart lesen.');
  const actual=await owLabRead();
  trace.postBoot=actual;
  if(!(r.programmed||r.original).every((x,i)=>x===actual[i])){trace.nvmMismatch=true;throw Error('NVM-Abweichung nach Neustart. Test gestoppt; kein weiteres Schreiben.');}
  const cfg=await readReg(0x06),pads=await readReg(0x0A);
  trace.ramAfter={cfg,pads,afe:await readReg(0x1C)};
  if(!(cfg&4)||r.worstMode&&(pads&0x0180)!==0x0180||P.plcAddressFromConfig(cfg,pads)!==st.plcAddress){owLabEvent('UID und NVM gelesen, dauerhafte RAM-PLC-Freigabe nicht bestätigt.');return 'inconclusive';}
  trace.result='success';r.postBoot=actual;
  trace.accessPath=st.psscRamRecovery?'RAM-Recovery':st.coldStartAfeRestored?'RAM-Messstart':'regulärer Zugriff';
  trace.magicCookieEvidence={coldStartConfirmed:owLabCold(adapter),adapterResult:debugValue(st.magicResult),directCookieWaveform:false,ramRecovery:!!st.psscRamRecovery};
  owLabEvent(label+': UID, 64/64 NVM-Wörter, CRC und plc_en=1 im RAM bestätigt. Zugriff: '+trace.accessPath+'.'+(st.psscRamRecovery?' Regulärer Magic-Cookie-Start damit nicht separat nachgewiesen.':''));
  return 'success';
 }
 function owLabVariants(adapter){
  if(adapter==='bridge')return [
   {id:'normal-100',mode:'normal',rate:100000},{id:'normal-25',mode:'normal',rate:25000},
   {id:'recovery-100',mode:'recovery',rate:100000},{id:'recovery-25',mode:'recovery',rate:25000},
   {id:'auto',mode:'auto'}];
  return [{id:'pssc-10',mode:'pssc',delays:['10']},{id:'pssc-0',mode:'pssc',delays:['0']},{id:'pssc-8',mode:'pssc',delays:['8']},{id:'pssc',mode:'pssc',delays:['0','8','10']},
   ...[100,50].flatMap(rate=>['combined','split','early-cookie'].map(mode=>({id:mode+'-'+rate,mode,rate}))),
   {id:'auto',mode:'auto'}];
 }
 function owLabMatrixSummary(){
  const r=owLabRecord;if(!r)return '';
  const entries=r.matrix||[];
  const lines=entries.map(x=>x.firmwareLabel+' / '+x.profile+' / '+x.variant+' #'+x.repeat+': '+x.result+(x.accessPath?' · '+x.accessPath:'')+(x.psscSuccessfulDelay!==null&&x.psscSuccessfulDelay!==undefined?' · Delay 0x'+x.psscSuccessfulDelay:'')+(x.cookie?' · Cookie '+x.cookie:''));
  const coverage=['dauerhaft','4 ms','10 ms','200 ms','aus'].map(profile=>{const summaries=(r.matrixSummaries||[]).filter(x=>x.profile===profile);return profile+': '+(summaries.length?summaries.map(x=>x.firmwareLabel+' '+(x.blocked?'nicht durchgeführt':x.successes+'/'+x.total+' erfolgreich')).join(', '):'offen');});
  const durations=entries.map(x=>x.durationMs).filter(Number.isFinite);
  const timing=durations.length?'\nDauer pro Versuch: min '+(Math.min(...durations)/1000).toFixed(2)+' s · Mittel '+(durations.reduce((a,b)=>a+b,0)/durations.length/1000).toFixed(2)+' s · max '+(Math.max(...durations)/1000).toFixed(2)+' s':'';
  if(r.worstMode)return 'Worst Case – NVM-Schritte: '+(r.worstWrites||[]).map(x=>x.step+' ('+(x.adapter||'ssp3')+', '+x.changes.length+' Wörter, CRC geprüft)').join(', ')+'\n'+(r.worstChecks||[]).map(x=>x.label+' #'+x.repeat+': '+x.result).join('\n')+'\nSchreibtest: '+(r.writerWorstPassed?'bestätigt':'nicht bestätigt')+' · Adaptervergleich: '+(r.compareOther===false?'nicht gewählt':r.compareWorstPassed||r.bridgeWorstPassed?'bestätigt':'nicht bestätigt')+' · Original wiederhergestellt: '+(r.restored?'ja':'nicht bestätigt');
  return 'Testmatrix ('+(r.testMode==='quick'?'5 Standardstarts':r.testMode==='endurance'?'100 Standardstarts':'3 Wiederholungen je Variante')+'; kein Abbruch nach erstem Erfolg)\n'+(lines.join('\n')||'Noch keine Matrixmessung.')+timing+'\n\nProfilabdeckung:\n'+coverage.join('\n')+'\nNur vorhandenes Profil bzw. freigegebene 4-ms-Umstellung wird geprüft.';
 }
 async function owLabMatrix(port,adapter,versions,label,manual=false,prewrite=false){
  const r=owLabRecord,baseline=r.programmed||r.original;
  if(!Array.isArray(baseline)||baseline.length!==64)throw Error('Matrix benötigt ein geprüftes Referenz-NVM.');
  const profile=CAL.oneWireStartupStatus(baseline).windowLabel;
  if(!CAL.oneWireStartupStatus(baseline).startupAvailable){
   r.phase='complete';(r.matrixSummaries??=[]).push({profile,adapter,firmwareLabel:label,total:0,successes:0,failed:0,inconclusive:0,blocked:'Kein Startup-Fenster aktiv; keine automatischen Kaltstarts ohne separaten Wiederherstellungsweg.'});
   owLabSetStage('done','Kein Startup-Fenster aktiv; NVM nur gelesen. Kaltstartmatrix nicht durchgeführt.');await owLabCheckpoint('Matrix aus Sicherheitsgründen übersprungen');return;
  }
  r.matrix??=[];
  const repetitions=r.testMode==='quick'?5:r.testMode==='endurance'?100:3;
  const variants=['quick','endurance'].includes(r.testMode)?[{id:'auto',mode:'auto'}]:owLabVariants(adapter);
  let successes=0,failed=0,unknown=0;
  for(const variant of variants){
   for(let repeat=1;repeat<=repetitions;repeat++){
    owLabSetStage('restart',label+' · '+profile+' · '+variant.id+' · '+repeat+'/'+repetitions);
    const startedAt=Date.now();
    const entry={at:new Date().toISOString(),firmwareLabel:label,adapter,profile,variant:variant.id,requestedRate:variant.rate??null,repeat,manual:!!manual,prewrite,result:'inconclusive'};
    r.matrix.push(entry);
    await owLabCheckpoint('Matrix: '+variant.id+' #'+repeat+' vorbereitet');
    const previousBaud=$('plcBaud').value;
    const previousAttempts=r.attempts.length;
    try{
     owLabVariant=variant.mode==='auto'?null:{...variant,adapter};
     if(adapter==='bridge'&&variant.rate)$('plcBaud').value=String(variant.rate);
     await owLabReopen(port,adapter,label+' '+variant.id+' #'+repeat);
     entry.firmware=owLabFirmware();
     if(!owLabFwMatches(adapter,versions))throw Error('Adapter/Firmware nicht bestätigt.');
     if(st.uid?.hex&&st.uid.hex!==r.uid)throw Error('Andere Chip-UID; Matrix abgebrochen.');
     entry.startAttempts=debugValue(st.bridgePlcAttempts||[]);
     entry.ssp3Trials=debugValue(st.startupTrials||[]);
     entry.powerCycle=debugValue(st.powerCycleResult);
     entry.magicCookie=debugValue(st.magicResult);
     entry.coldStartReported=owLabCold(adapter);
     entry.physicalVddMeasured=false;
     const result=await owLabAssess(adapter,versions,label+' / '+variant.id+' #'+repeat);
     const trace=r.attempts.at(-1);
     entry.result=result;
     entry.accessPath=trace?.accessPath||null;
     entry.nvmVerified=result==='success';
     entry.effectiveBaud=st.bridgeEffectiveBaud??null;
     entry.cookie=st.magicResult?.readVerified?'Registerzugriff nach Cookie bestätigt':st.magicResult?'nicht bestätigt':'nicht separat nachgewiesen';
     if(adapter==='ssp3'&&st.magicResult)entry.accessPath=st.magicResult.readVerified?'Magic-Cookie-Fallback':entry.accessPath;
     if(adapter==='ssp3'&&variant.mode==='pssc'&&result==='success')entry.accessPath='PSSC-RAM-Recovery';
     if(adapter==='ssp3')entry.psscSuccessfulDelay=st.startupTrials?.find(x=>x.readVerified&&x.successfulDelay)?.successfulDelay??null;
     if(adapter==='bridge'&&variant.mode!=='auto'){
      const actual=entry.startAttempts.filter(a=>a.result==='access-confirmed');
      if(result==='success'&&(actual.length!==1||actual[0].recover!==(variant.mode==='recovery')||actual[0].requestedBaud!==variant.rate)){
       entry.result='inconclusive';entry.reason='Isolierter Startpfad nicht eindeutig.';
      }
      if(variant.mode==='normal'&&st.psscRamRecovery){entry.result='inconclusive';entry.reason='RAM-Recovery im regulären Test erkannt.';}
     }
     if(adapter==='ssp3'&&variant.rate&&st.powerCycleResult?.plcSpeedApplied!==true){entry.result='inconclusive';entry.reason='SSP3-Takt nicht bestätigt.';}
    }catch(error){
     entry.error=String(error.message||error);
     if(r.attempts.length>previousAttempts&&r.attempts.at(-1)?.nvmMismatch||/Andere Chip-UID|NVM-Abweichung|Adapter\/Firmware nicht bestätigt/.test(entry.error)){
      await owLabCheckpoint('Matrix abgebrochen: '+entry.error);throw error;
     }
     entry.result='inconclusive';
    }finally{owLabVariant=null;$('plcBaud').value=previousBaud;}
    entry.durationMs=Date.now()-startedAt;
    if(entry.result==='success')successes++;else if(entry.result==='failed')failed++;else unknown++;
    await owLabCheckpoint('Matrix '+variant.id+' #'+repeat+': '+entry.result);
   }
  }
  r.matrixSummary={profile,adapter,firmwareLabel:label,total:variants.length*repetitions,successes,failed,inconclusive:unknown,prewrite};
  (r.matrixSummaries??=[]).push({...r.matrixSummary});
  r.phase=prewrite?'prepared':'complete';
  owLabSetStage(prewrite?'backup':'done','Matrix '+profile+' abgeschlossen: '+successes+' erfolgreich, '+failed+' fehlgeschlagen, '+unknown+' nicht eindeutig. Nicht gleichbedeutend mit bestandenem Magic-Cookie-Test.');
  await owLabCheckpoint('Testmatrix abgeschlossen');
  if(!st.chip&&st.port)await owLabDisconnect();
  if(prewrite&&!successes)throw Error('Keine erfolgreiche Referenzverbindung; NVM bleibt unverändert.');
 }
 async function owLabTest(port,adapter,versions,label,manual=false){
  const r=owLabRecord;
  r.next={adapter,versions,label};
  if(r.matrixEnabled!==false){await owLabMatrix(port,adapter,versions,label,manual);return;}
  let result='inconclusive';
  // The adapter firmware executes the actual time-critical cookie. v0.14's
  // internal edges/timing are not available through its USB protocol.
  for(let n=1;n<=3;n++){
   owLabSetStage('restart',label+' – Kaltstart '+n+'/3'+(manual?' nach manueller Unterbrechung':''));
   await owLabReopen(port,adapter,label+' #'+n);
   owLabSetStage('magic','Adapterstart beendet; Kaltstart, Magic-Cookie-Nachweis und Sensorantwort werden getrennt bewertet.');
   try{result=await owLabAssess(adapter,versions,label)}catch(error){
    if(!owLabRetryableRead(error))throw error;
    result='inconclusive';owLabEvent('Transportfehler bei Wiederverbindungsprüfung: '+error.message+'; kein negatives Magic-Cookie-Ergebnis abgeleitet.');
   }
   await owLabCheckpoint('Ergebnis '+label+' #'+n+': '+result);
   if(result==='success'||!owLabFwMatches(adapter,versions)||st.uid?.hex&&st.uid.hex!==r.uid)break;
  }
  if(result==='success'){
   r.phase='complete';owLabSetStage('done','Wiederverbindung erfolgreich. '+(r.readOnlyBaseline?'Kein NVM geschrieben. ':'NVM verifiziert. ')+'Magic-Cookie-Nachweis separat im Protokoll; interne Flanken nicht gemessen. Test abgeschlossen.');
  }else if(label==='v0.14'&&result==='failed'){
   r.phase='await-new';owLabEvent('v0.14 ohne bestätigte Sensorantwort. Neuere Firmware als nächster Test; NVM bleibt unverändert.');
  }else{
   r.phase='await-manual';owLabEvent('Wiederverbindung nicht bestätigt. Ein manueller stromloser Start kann separat geprüft werden; keine erneute Programmierung.');
  }
  if(result!=='success'&&st.port){owLabSnapshot('Vor Adapterfreigabe');await owLabCheckpoint('Port für nächsten Versuch freigeben');await owLabDisconnect();}
 }
 async function owLabPrepareAndProgram(port,adapter,continuing=false){
  const r=owLabRecord,versions=adapter==='ssp3'?null:['0.14'];
  owLabSetStage('prepare','Verbindung und Programmer automatisch vorbereiten.');
  await owLabDrainLive();
  const current=owLabFwMatches(adapter,versions)&&st.port===port&&st.chip&&!!st.uid?.hex&&st.iface==='plc';
  const ramOnly=adapter==='bridge'&&current&&(st.coldStartAfeRestored||st.bridgePlcAttempts?.some(x=>x.result==='ram-measurement-confirmed'));
  if(!current||(!owLabCold(adapter)&&!ramOnly)||adapter==='bridge'&&!st.sensorPowerEnabled&&!ramOnly){
   for(let i=1;i<=2;i++){
    await owLabReopen(port,adapter,'Vorbereitung #'+i);
    if(owLabFwMatches(adapter,versions)&&st.chip&&st.uid?.hex)break;
    if(owLabFwMatches(adapter,versions))break; // Sensor failure is not a USB failure.
   }
  }else if(ramOnly)owLabEvent('Aktuelle CRC-/UID-bestätigte RAM-Verbindung wird für die NVM-Sicherung beibehalten. Keine unnötige USB-Trennung.');
  if(!owLabFwMatches(adapter,versions)||!st.chip||!st.uid?.hex)throw Error('Programmer oder Chip-UID nicht bestätigt.');
  if(r.uid&&r.uid!==st.uid.hex)throw Error('Andere Chip-UID als beim ursprünglichen Test.');
  r.uid=st.uid.hex;
  owLabSetStage('backup','Original-NVM vollständig lesen und CRC prüfen.');
  let original;
  try{original=await owLabRead()}catch(error){
   if(adapter!=='bridge'||!owLabRetryableRead(error)||!r.uid||st.uid?.hex!==r.uid)throw error;
   r.phase='await-ssp3';
   owLabEvent('ESP32 v0.14: vollständiges Original-NVM nicht lesbar. Kein NVM geschrieben. Denselben Sensor an SSP3 anschliessen; dort vollständige Sicherung und CRC-Prüfung durchführen, danach nur bei gültigem Plan programmieren.');
   await owLabCheckpoint('SSP3-Übergabe nach NVM-Lesefehler');
   await owLabDisconnect();return;
  }
  if(r.original&&!r.original.every((v,i)=>v===original[i]))throw Error('Original-NVM weicht von vorherigem Versuch ab. Kein Schreiben.');
  r.original=original.slice();
  const initial=CAL.oneWireStartupStatus(original);
  r.originalStartup=initial;
  owLabSnapshot('Original-NVM gelesen');
  await owLabCheckpoint('Original-NVM: CFG_SPI_I2C 0x'+h(original[17],2)+', CFG_PADS0 0x'+h(original[18],2)+', CFG_PADS1 0x'+h(original[19],2)+'; plc_en='+Number(initial.permanent)+'; startup_plc='+initial.startupWindow+'.');
  if(!initial.permanent||r.matrixReadOnly){
   // Already disabled: do not write an unrelated boot configuration to
   // manufacture a transition. Explicitly identify a separate read-only test.
   r.readOnlyBaseline=true;r.verified=false;r.planned=null;r.changes=[];
   r.phase='prepared';
   owLabEvent('Vorhandene Startkonfiguration wird unverändert getestet. Kein NVM-Schreiben.');
   if(!initial.permanent&&initial.startupWindow===3&&!window.confirm('Im NVM sind permanentes One-Wire UND das Startup-Fenster ausgeschaltet. Nur Wiederverbindung ohne NVM-Änderung testen? Der Sensor könnte nach einem Neustart nicht erreichbar sein.')){
    r.phase='complete';owLabSetStage('done','Nur Original-NVM gelesen; Neustart abgelehnt.');await owLabCheckpoint('Test ohne Schreibvorgang beendet');return;
   }
   r.phase='written'; // legacy resume state; explicitly no write in readOnlyBaseline
   r.next={adapter,versions,label:adapter==='ssp3'?'SSP3':'v0.14'};
   await owLabCheckpoint('Lesebaseline gesichert; kein NVM geschrieben');
   await owLabTest(port,adapter,versions,r.next.label);return;
  }
  if(r.matrixEnabled!==false&&!r.matrixSummaries?.some(x=>x.prewrite&&x.adapter===adapter&&x.profile===initial.windowLabel&&x.successes>0)){
   r.phase='prepared';
   await owLabMatrix(port,adapter,versions,adapter==='ssp3'?'SSP3':'v0.14',false,true);
   await owLabReopen(port,adapter,'Normalverbindung nach Original-Matrix, vor NVM-Umstellung');
   if(!owLabFwMatches(adapter,versions)||!st.chip||st.uid?.hex!==r.uid)throw Error('Referenzsensor nach Matrix nicht bestätigt; kein NVM-Schreiben.');
   const fresh=await owLabRead();
   if(!fresh.every((v,i)=>v===original[i]))throw Error('Original-NVM nach Matrix verändert; kein NVM-Schreiben.');
  }
  const plan=CAL.planOneWireReconnectTest(original);
  r.planned=plan.after;r.changes=plan.changes;
  r.blank=CAL.uncalibratedPressureBlank(original);
  r.phase='prepared';owLabSnapshot('Vor NVM-Programmierung');
  await owLabCheckpoint(r.blank?'Unkalibrierter Sensor erkannt. AFE/DSP bleiben im NVM unverändert; reiner Kommunikationstest.':'Original-NVM/CRC und Änderungsliste gesichert.');
  if(adapter==='bridge'&&(!owLabCold(adapter)||st.psscRamRecovery||st.coldStartAfeRestored)){
   r.phase='await-ssp3';
   owLabEvent('v0.14: Kommunikation möglich, Firmware-Kaltstart/Schreibfreigabe fehlt. Original-SSP3 für die einmalige NVM-Programmierung verwenden; anschliessend v0.14 unverändert testen.');
   await owLabCheckpoint('SSP3-Übergabe vorbereitet');
   await owLabDisconnect();
   return;
  }
  if(!owLabCold(adapter))throw Error('SSP3-Kaltstartnachweis fehlt. Kein NVM geschrieben.');
  r.writerAdapter=adapter;r.writerFirmware=owLabFirmware();
  r.next=continuing&&r.baselineAdapter==='bridge'&&adapter==='ssp3'?{adapter:'bridge',versions:['0.14'],label:'v0.14'}:{adapter,versions,label:adapter==='ssp3'?'SSP3':'v0.14'};
  owLabSetStage('program','Permanentes One-Wire deaktivieren, 4-ms-Startfenster und CRC16 programmieren.');
  await owLabWrite(plan);
  if(continuing&&r.baselineAdapter==='bridge'&&adapter==='ssp3'){
   // First real post-write baseline must use unmodified v0.14.
   r.phase='await-v14';r.next={adapter:'bridge',versions:['0.14'],label:'v0.14'};
   owLabEvent('NVM am SSP3 verifiziert. Denselben Sensor an unveränderten ESP32 v0.14 anschliessen.');
   await owLabCheckpoint('NVM gesichert; Adapterwechsel erforderlich');
   await owLabDisconnect();return;
  }
  await owLabTest(port,adapter,versions,adapter==='ssp3'?'SSP3':'v0.14');
 }
 async function owLabWorstVerify(port,adapter,versions,label,count=3){
  const r=owLabRecord;
  let successes=0;
  for(let n=1;n<=count;n++){
   owLabSetStage('restart',label+' · '+n+'/'+count);
   const start=Date.now();
   await owLabReopen(port,adapter,label+' #'+n);
   if(!owLabFwMatches(adapter,versions)||st.uid?.hex&&st.uid.hex!==r.uid)throw Error('Adapter/Firmware oder Chip-UID nicht bestätigt.');
   let result=await owLabAssess(adapter,versions,label+' #'+n);
   if(result==='success'&&!owLabCold(adapter))result='inconclusive';
   (r.worstChecks??=[]).push({label,adapter,repeat:n,result,durationMs:Date.now()-start,at:new Date().toISOString()});
   await owLabCheckpoint(label+' #'+n+': '+result);
   if(result==='success')successes++;
  }
  if(successes!==count)throw Error(label+': '+successes+'/'+count+' Wiederverbindungen bestätigt.');
 }
 const owLabWorstVersions=adapter=>adapter==='bridge'?['0.14']:null;
 const owLabWorstName=adapter=>adapter==='bridge'?'ESP32 v0.14':'SSP3';
 async function owLabWorstWriteStep(port,step,adapter=owLabRecord.writerAdapter||'ssp3'){
  const r=owLabRecord,base=r.programmed||r.original,versions=owLabWorstVersions(adapter),name=owLabWorstName(adapter);
  if(step==='restore')r.restoreAdapter=adapter;
  await owLabReopen(port,adapter,'Worst Case – Vorprüfung '+step+' / '+name);
  owLabWorstWriterAssert(adapter);
  if(st.uid?.hex!==r.uid)throw Error('Andere Chip-UID vor NVM-Schreiben.');
  const current=await owLabRead();
  if(!CAL.sameNvmImage(current,base))throw Error('NVM-Abweichung vor Worst-Case-Schreibvorgang.');
  const plan=owLabWorstPlan(current,r.original,step);
  r.planned=plan.after;r.changes=plan.changes;
  await owLabCheckpoint('Worst Case '+step+' – exakter NVM-Plan gesichert.');
  if(plan.changes.length){owLabSetStage('program','Worst Case '+step+' – NVM programmieren und verifizieren.');await owLabWrite(plan);}
  else{r.programmed=current.slice();r.verified=true;r.phase='written';await owLabCheckpoint('Zielabbild bereits vorhanden; kein erneutes Schreiben.');}
  await owLabWorstVerify(port,adapter,versions,step+' / '+name,3);
 }
 async function owLabWorstStart(port){
  const r=owLabRecord,adapter=r.writerAdapter||'ssp3',versions=owLabWorstVersions(adapter),name=owLabWorstName(adapter);
  owLabSetStage('prepare','Worst Case – Programmer und Firmware prüfen.');
  if($('owLabRestoreAdapter'))$('owLabRestoreAdapter').value=adapter;
  await owLabReopen(port,adapter,'Worst Case Original / '+name);
  owLabWorstWriterAssert(adapter);
  if(r.uid&&r.uid!==st.uid.hex)throw Error('Andere Chip-UID.');
  owLabSetStage('backup','Worst Case – Original-NVM vollständig sichern.');
  r.uid=st.uid.hex;r.original=await owLabRead();r.originalStartup=CAL.oneWireStartupStatus(r.original);r.writerFirmware=owLabFirmware();
  const target=owLabWorstPlan(r.original,r.original,'worst4');
  await owLabCheckpoint('Worst Case: vollständiges Original-NVM und Zielabbild gesichert.');
  if(!target.changes.length)await owLabWorstWriteStep(port,'stage10',adapter);
  await owLabWorstWriteStep(port,'worst4',adapter);
  r.writerWorstPassed=true;
  r.phase='worst-bridge';
  if($('owLabRestoreAdapter'))$('owLabRestoreAdapter').value=adapter;
  await owLabCheckpoint(name+'-Worst-Case bestanden. Jetzt externe Analogprüfung'+(r.compareOther?' und optionaler zweiter Programmer':' und Original wiederherstellen')+'.');
  await owLabDisconnect();
 }
 async function owLabWorstContinue(port,adapter){
  const r=owLabRecord;
  if(r.phase==='worst-bridge'){
   r.analogEvidence={manual:true,notes:$('owLabAnalogNotes')?.value.trim()||null,physicalMeasurementVerified:false};
   if(r.compareOther!==false){
    try{await owLabWorstVerify(port,adapter,owLabWorstVersions(adapter),'Worst Case Vergleich '+owLabWorstName(adapter),3);r.compareWorstPassed=true;if(adapter==='bridge')r.bridgeWorstPassed=true;}
    finally{r.phase='worst-restore';if($('owLabRestoreAdapter'))$('owLabRestoreAdapter').value=r.writerAdapter||'ssp3';await owLabCheckpoint('Adaptervergleich beendet; Original wiederherstellen.');await owLabDisconnect();}
    return;
   }
   r.phase='worst-restore';
   await owLabCheckpoint('Analogprüfung dokumentiert; Original wiederherstellen.');
  }
  await owLabWorstWriteStep(port,'restore',adapter);
  if(!CAL.sameNvmImage(r.postBoot,r.original))throw Error('Original nach Neustart nicht bestätigt.');
  r.restored=true;r.phase='complete';
  const passed=(r.writerWorstPassed||r.writerAdapter==null)&&(r.compareOther===false||r.compareWorstPassed||r.bridgeWorstPassed);
  owLabSetStage('done','Original-NVM 64/64 nach Wiederverbindung bestätigt. '+(passed?'Gewählte Programmer-Tests bestätigt.':'Mindestens ein Programmer-Test nicht bestätigt; kein Gesamterfolg.'));
  await owLabCheckpoint('Original-NVM wiederhergestellt und nach Neustart verifiziert.');
 }
 async function owLabRun(action='start'){
  if(owLabBusy)return;
  const oldAuto=autoReconnectEnabled;
  let message='',adapter,port,versions,label;
  try{
   owLabAssertIdle();
   if(!owLabLoaded)throw Error('Testprotokoll wird noch geladen.');
   if(action==='start'){
    if(owLabPending())throw Error('Offenen Test fortsetzen oder Protokoll exportieren.');
    const testMode=$('owLabMode')?.value||'matrix';
    const worstMode=testMode==='worst';
    adapter=owLabAdapter();
    const compareOther=worstMode&&!!$('owLabWorstCompare')?.checked;
    const readOnly=!worstMode&&(!!$('owLabReadOnly')?.checked||['quick','endurance'].includes(testMode));
    if(!readOnly&&!$('expertMode').checked)throw Error('Für Testvarianten mit NVM-Programmierung zuerst Expertenparameter aktivieren.');
    if(owLabRecord?.verified&&owLabRecord.uid===st.uid?.hex&&!readOnly&&!worstMode)throw Error('Sensor bereits programmiert. Adaptervergleich statt erneutem NVM-Schreiben verwenden.');
    if(!window.confirm('Entbehrlicher Testsensor, schaltbare Versorgung und AODO geprüft? '+(worstMode?'Worst Case: NVM am '+(adapter==='bridge'?'ESP32 v0.14':'SSP3')+' tatsächlich schreiben, 4 ms mit Upstream/Registerzugriff aus, '+(compareOther?'zweiten Programmer vergleichen, ':'')+'Original wiederherstellen. Bei Fehler kann der Sensor nicht erreichbar bleiben.':readOnly?'Nur vorhandenes NVM-Profil testen; keine NVM-Programmierung.':'Bei permanentem PLC einmalige 4-ms-NVM-Umstellung nach geprüfter Sicherung.')))return;
    port=st.port&&owLabMatches(adapter)?st.port:await navigator.serial.requestPort();
    if(owLabRecord&&owLabRecord.runId)await owLabStore();
    owLabRecord={schema:1,runId:new Date().toISOString()+'-'+Math.random().toString(36).slice(2),appVersion:document.body.dataset.appVersion,uid:owLabMatches(adapter)?st.uid?.hex||null:null,baselineAdapter:adapter,testMode,worstMode,writerAdapter:worstMode?adapter:null,compareOther,matrixEnabled:true,matrixReadOnly:readOnly,matrix:[],phase:'preparing',createdAt:new Date().toISOString(),original:null,planned:null,changes:[],attempts:[],snapshots:[],events:[]};
    owLabJournal=[];owLabStorageError='';
    // Keep the preceding connection trace, too, in case the DUT was already connected.
    if(st.port&&owLabMatches(adapter))for(const kind of ['usb','events','errors'])for(const entry of debugTrace[kind]||[])owLabJournal.push({kind,stage:'pre-existing-session',...debugValue(entry)});
   }else{
    if(!owLabRecord||owLabRecord.phase==='write-uncertain'||owLabRecord.phase==='programming')throw Error('Keine sichere Fortsetzung möglich.');
    if(!owLabRecord.matrixReadOnly&&!$('expertMode').checked)throw Error('Für die Fortsetzung dieser NVM-Testreihe zuerst Expertenparameter aktivieren.');
    if(owLabRecord.worstMode&&owLabRecord.phase!=='complete'){
     if(action!=='continue')throw Error('Worst-Case-Test zuerst fortsetzen oder Original wiederherstellen.');
     const writer=owLabRecord.writerAdapter||'ssp3';
     adapter=owLabRecord.phase==='worst-bridge'?(owLabRecord.compareOther===false?writer:writer==='bridge'?'ssp3':'bridge'):($('owLabRestoreAdapter')?.value||writer);
    }else if(action==='compare'){
     if(!owLabHasBaseline())throw Error('Kein verifiziertes Referenz-NVM vorhanden.');
     const target=$('owLabCompareAdapter').value;
     adapter=target==='ssp3'?'ssp3':'bridge';versions=adapter==='ssp3'?null:target==='v15'?['0.15']:target==='v16'?['0.16']:target==='new'?['0.15','0.16']:['0.14'];label=adapter==='ssp3'?'SSP3':target==='v15'?'v0.15':target==='v16'?'v0.16':target==='new'?'fallback':'v0.14';
     // Matrix comparisons are independent of whether the previous firmware succeeded.
    }else{
     const phase=owLabRecord.phase;
     if(phase==='await-ssp3')adapter='ssp3';
     else if(phase==='await-new'){adapter='bridge';versions=action==='manual'?['0.14']:['0.15','0.16'];label=action==='manual'?'v0.14':'fallback';}
     else if(phase==='await-v14'){adapter='bridge';versions=['0.14'];label='v0.14';}
     else if(['written','await-manual'].includes(phase)){const next=owLabRecord.next||{adapter:owLabRecord.baselineAdapter||'bridge',versions:owLabRecord.baselineAdapter==='ssp3'?null:['0.14'],label:owLabRecord.baselineAdapter==='ssp3'?'SSP3':'v0.14'};({adapter,versions,label}=next);}
     else throw Error('Kein offener Test vorhanden.');
    }
    // Capture the port picker directly from this user action. No permissionless USB or flashing.
    port=st.port&&owLabMatches(adapter)&&action!=='compare'?st.port:await navigator.serial.requestPort();
   }
   owLabBusy=true;window.ELMOS_ONEWIRE_LAB_ACTIVE=true;autoReconnectEnabled=false;cancelAutoReconnect();owLabRender();
   await owLabCheckpoint(action==='start'?'Geführten Hardwaretest gestartet.':'Test fortgesetzt: '+action);
   if(owLabRecord.worstMode&&action==='start')await owLabWorstStart(port);
   else if(owLabRecord.worstMode&&owLabRecord.phase!=='complete')await owLabWorstContinue(port,adapter);
   else if(action==='start'||owLabRecord.phase==='await-ssp3'){
    await owLabPrepareAndProgram(port,adapter,action!=='start');
   }else{
    const manual=action==='manual'||owLabRecord.phase==='await-manual'&&action==='continue';
    if(manual)owLabEvent('Manuelles Stromlosmachen durch Benutzer bestätigt (VDD nicht gemessen).');
    await owLabTest(port,adapter,versions,label,manual);
   }
  }catch(e){
   message=e.message;
   if(owLabBusy&&owLabRecord){
    if(owLabRecord.worstMode&&!['write-uncertain','programming','worst-restore','worst-bridge'].includes(owLabRecord.phase))owLabRecord.phase=owLabRecord.verified?'worst-hold':'prewrite-failed';
    else if(!['write-uncertain','programming','await-ssp3','await-v14','await-new','await-manual','written','worst-restore','worst-bridge','worst-hold'].includes(owLabRecord.phase))
     owLabRecord.phase=owLabHasBaseline()?'await-manual':'prewrite-failed';
    else if(owLabRecord.phase==='programming'){owLabRecord.phase='write-uncertain';owLabRecord.verified=false;}
    owLabEvent('Test gestoppt: '+message);
   }
   logging('One-Wire Labortest: '+message);
  }finally{
   if(owLabBusy){
    owLabSnapshot('Ende der Testphase');
    try{await owLabCheckpoint('Phase abgeschlossen: '+owLabRecord.phase)}catch(e){owLabStorageError='Lokale Speicherung fehlgeschlagen: '+e.message+' – jetzt JSON exportieren.';}
    owLabBusy=false;window.ELMOS_ONEWIRE_LAB_ACTIVE=false;autoReconnectEnabled=oldAuto;autoReconnectSuppressed=true;cancelAutoReconnect();
    if(owLabRecord.phase!=='write-uncertain'&&owLabRecord.phase!=='programming'&&st.chip)startLive();
    owLabRender();
   }
   if(message)$('owLabState').textContent=message+(owLabStorageError?' · '+owLabStorageError:'');
  }
 }
 // Optional lab initialization must never prevent the normal USB startup.
 try{
 $('expertMode').addEventListener('change',owLabRender);
 $('owLabOpen').addEventListener('click',()=>{toggleSettings(false);if(!$('expertMode').checked){$('owLabMode').value='quick';$('owLabReadOnly').checked=true;}$('owLabAdapter').value=st.adapterKind==='ssp3'?'ssp3':'bridge';owLabRender();$('owLabDialog').showModal();void owLabLoad().then(owLabRender)});
 $('owLabAdapter').addEventListener('change',owLabRender);
 $('owLabMode')?.addEventListener('change',owLabRender);
 $('owLabCompare').addEventListener('click',()=>owLabRun('compare'));
 $('owLabClose').addEventListener('click',()=>{if(!owLabBusy)$('owLabDialog').close()});
 $('owLabDialog').addEventListener('cancel',e=>{if(owLabBusy)e.preventDefault()});
 $('owLabStart').addEventListener('click',()=>owLabRun('start'));
 $('owLabContinue').addEventListener('click',()=>owLabRun('continue'));
 $('owLabManual').addEventListener('click',()=>{if(window.confirm('Sensorversorgung sicher trennen und wieder anschliessen; ESP32 v0.14 unverändert lassen. Danach wird der Start erneut geprüft.'))owLabRun('manual')});
 $('owLabFinish').addEventListener('click',async()=>{if(owLabBusy||!owLabRecord||owLabRecord.worstMode&&!owLabRecord.restored||!window.confirm('Test ohne weitere Programmierung abschliessen? Protokoll bleibt exportierbar.'))return;owLabRecord.phase='complete';owLabSetStage('done','Test durch Benutzer abgeschlossen.');try{await owLabCheckpoint('Test abgeschlossen')}catch(e){owLabStorageError=e.message}owLabRender()});
 $('owLabExport').addEventListener('click',()=>{if(owLabRecord)download('ELMOS_OneWire_Lab_'+(owLabRecord.uid||'Diagnose')+'.json',JSON.stringify({schema:2,record:owLabRecord,journal:owLabJournal,storageError:owLabStorageError,exportedWhileRunning:owLabBusy,exportStage:owLabStage,exportDetail:owLabDetail,limitations:['VDD physikalisch nicht gemessen','Interne Magic-Cookie-Bits/Flanken der Firmware v0.14 über USB nicht sichtbar','Journal enthält alle während des Labortests erfassten Host-USB-Einträge und Registerlesungen. Bei Browserabsturz sind nur gespeicherte Checkpoints verfügbar.']},null,2))});
 owLabRender();
 }catch(error){
  debugAppend('errors',{kind:'labUiInit',message:String(error.message||error),stack:error.stack});
  if($('owLabSettings'))$('owLabSettings').hidden=true;
  console.error('Optional One-Wire lab initialization:',error);
 }

 $('operationProgressDialog').addEventListener('cancel',event=>event.preventDefault());
 try{
  gainSummary();
  uiReady=true;
  renderStatus();step(location.hash==='#nvm-rechner'?10:0);window.addEventListener('resize',draw);
 }catch(error){
  uiReady=false;
  show('connMsg','Softwareinitialisierung fehlgeschlagen: '+error.message+' · Bitte Seite vollständig neu laden (Ctrl+F5). USB wurde nicht geöffnet.','error');
  for(const id of ['choose','auto','sensorReconnectButton','nvmProgram'])$(id).disabled=true;
  console.error('ELMOS UI initialization:',error);
  return;
 }
 // Start automatic USB access only after all modules and the initial UI are ready.
 if(!demoEnabled&&new URLSearchParams(location.search).get('dev')!=='1'){if(preferredTransport()==='ble'){if(autoReconnectEnabled&&lsGet(bleRememberKey))scheduleBleRetry();}else if(webSerialAvailable())setTimeout(()=>{if(preferredTransport()==='usb')auto().catch(()=>{});},350);}
})();
