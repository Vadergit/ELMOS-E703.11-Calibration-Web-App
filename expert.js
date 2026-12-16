'use strict';
/* E703.11 Expert tools: read-only factory/boot inspection and chip-bound backups.
   No unrestricted raw writes. Permanent changes remain in the main NVM transaction. */
const ELMOS_EXPERT=(()=>{
 // Experimental read-only proposal. Datasheet .04 p.53 and p.59 disagree on sel_sda=3.
 function previewAodoSda(words){
 if(!Array.isArray(words)||words.length!==64||words.some(w=>!Number.isInteger(w)||w<0||w>0xffff))throw Error('Vollständiges 64-Wort-NVM erforderlich.');
 if(![1,2].includes(words[17]&3))throw Error('I²C ist im Original-NVM nicht eindeutig aktiv.');
 if(((words[20]>>7)&3)===3)throw Error('AODO ist bereits als EOC-Ausgang belegt.');
 const proposed=[[16,(words[16]&~0x0e00)|0x0e00],[17,words[17]&~4],[20,(words[20]&~0x0600)|0x0600]];
 return {changes:proposed.filter(([index,to])=>words[index]!==to).map(([index,to])=>({index,from:words[index],to})),startupWindow:(words[18]>>12)&3,startupSelection:(words[18]>>14)&3};
}
 // Select the existing output without treating programmer transport as configuration.
 function existingOutputMode(en,spi,storedSpi,iface,oneWireOnly=false){
  const mode=(en>>>9)&7;
  const i2c=(spi&3)===2||(iface==='i2c'&&([1,2].includes(spi&3)||(storedSpi&3)===2));
  if(i2c&&(iface==='i2c'||mode===0||mode===7))return 'i2c';
  if(oneWireOnly)return 'onewire';
  return String(mode);
 }
 // A previous explicit output choice is valid only for the same programmed image.
 function rememberedOutput(words,record,uid){
  if(!Array.isArray(words)||words.length!==64||record?.uid!==uid||!Array.isArray(record.words)||record.words.length!==64||!words.every((w,i)=>w===record.words[i]))return null;
  const m=String(record.mode),aodo=String((words[16]>>>9)&7);
  return ['1','2','3','4','5'].includes(m)&&m===aodo?m:m==='i2c'?'i2c':m==='onewire'&&(words[17]&4)?m:null;
 }
 // Decode read-only AODO RAM values; never infer VDD or an unconfirmed DSP range.
 function decodeOutputReadback(r,vdd,limit){
  const word=v=>Number.isInteger(v)&&v>=0&&v<=65535;
  if(!word(r?.en)||!word(r?.ao))throw Error('Ausgangsregister fehlen');
  const signed=v=>v&0x8000?v-65536:v,mode=(r.en>>>9)&7,scaled=!!(r.en&64),limited=!!(r.en&128);
  const gain=word(r.gainRaw)?signed(r.gainRaw)/4096:null,offset=word(r.offsetRaw)?signed(r.offsetRaw)/4096:null;
  const analog=mode>=1&&mode<=3,volts=Number.isFinite(vdd)&&vdd>=2.7&&vdd<=5.5;
  const g=scaled?gain:1,o=scaled?offset:0;
  const endpoint=analog&&volts&&Number.isInteger(limit)&&limit>=1000&&limit<=32000&&g!==null&&o!==null?[-limit,limit].map(d=>vdd/2*(1+(g*d+o*32768)/32768)):null;
  const clipping=analog&&volts&&word(r.lo)&&word(r.hi)?[r.lo,r.hi].map(w=>vdd/2*(1+((signed(w)>>2)*4)/32768)):null;
  const hysteresis=word(r.lo)&&word(r.hi)?[r.lo&3,r.hi&3]:null;
  return {mode,scaled,limited,gain,offset,endpoint,clipping,hysteresis,pwmPeriod:mode===4?r.ao:null};
 }
 // Only propose changes when the requested output cannot be represented correctly.
 // 10–90% VDD is the normal valid target, not a reason for a reserve warning.
 function suggestAnalogTargets(CAL,{s0,s1,vdd,limit,clipping=null}){
  if(![s0,s1,vdd,limit].every(Number.isFinite)||s1<=s0||vdd<2.7||vdd>5.5||
     !Number.isInteger(limit)||limit<1000||limit>32000)return null;
  const low=Math.max(vdd*.1,clipping?.[0]??-Infinity);
  const high=Math.min(vdd*.9,clipping?.[1]??Infinity);
  if(!(high>low))return null;
  const maxGain=32767/4096;
  const tolerance=0.025; // same voltage tolerance as analogOutputStatus
  const fits=(fit,lo,hi)=>fit.gain>0&&fit.gain<=maxGain&&
   fit.offset>=-8&&fit.offset<=maxGain&&
   fit.actualVolts.every((v,i)=>Math.abs(v-[lo,hi][i])<=tolerance)&&
   fit.actualVolts[0]>=low-0.001&&fit.actualVolts[1]<=high+0.001;
  // Accept valid targets including exact 10/90% and register quantisation.
  try{
   const fit=CAL.analogScaling(s0,s1,vdd,limit);
   if(fits(fit,s0,s1))return null;
  }catch(_){/* Try a representable alternative. */}
  const maxSpan=maxGain*limit*vdd/32768;
  const span=Math.min(s1-s0,high-low,maxSpan);
  if(!(span>0))return null;
  const center=Math.max(low+span/2,Math.min(high-span/2,(s0+s1)/2));
  const lo=Math.ceil((center-span/2-1e-10)*1e6)/1e6;
  const hi=Math.floor((center+span/2+1e-10)*1e6)/1e6;
  if(!(hi>lo)||Math.abs(lo-s0)<1e-6&&Math.abs(hi-s1)<1e-6)return null;
  try{
   const fit=CAL.analogScaling(lo,hi,vdd,limit);
   if(!fits(fit,lo,hi))return null;
   return {s0:lo,s1:hi,fit};
  }catch(_){return null;}
 }
 function factoryResetPreview(CAL,before,profile='preserve'){
 const word=v=>Number.isInteger(v)&&v>=0&&v<=65535;
 if(!Array.isArray(before)||before.length!==64||!before.every(word)||CAL.crc8(before)!==(before[15]>>>8)||CAL.crc16(before)!==before[63])throw Error('Original-NVM oder CRC ungültig');
 if(!['preserve','dfn14','bare','dual'].includes(profile))throw Error('Unbekanntes Reset-Profil');
 // Elmos DS 25DS0170E.04, Table 6.6.1-1, pp. 81-83. Index = CM byte address / 2.
 const after=before.slice(0,16).concat(Array(48).fill(0));
 const defaults={16:0x1214,17:0x6C06,18:profile==='dfn14'?0x4000:0xC000,19:0x099F,20:0x100F,22:0x0880,24:0x48A0,25:0x2E56,26:0x04B4,27:0x0C80,28:0x0800,29:0x1154,32:0x1000,51:0x0F4D,52:0xBC8E,53:0xFC54};
 for(const [i,value] of Object.entries(defaults))after[Number(i)]=value;
 // Default reset keeps interface/address/pin selection; only PLC prerequisites
 // are intentionally enabled and the finite startup setting stays 4 ms.
 if(profile==='preserve'){
  after[17]=before[17]|4;
  after[18]=before[18]&~0x3000;
  after[19]=before[19]|0x0980;
 }
 after[63]=CAL.crc16(after);
 if(!after.every(word)||before.slice(0,16).some((v,i)=>after[i]!==v)||CAL.crc8(after)!==(before[15]>>>8)||!CAL.oneWireStartupStatus(after).ok)throw Error('Factory-Schutz oder Schnittstellenprüfung fehlgeschlagen');
 return {after,changes:after.flatMap((value,i)=>value===before[i]?[]:[{index:i,before:before[i],after:value}])};
}
 // Full user-area restoration is an explicit operation, separate from calibration.
 function fullRestorePreview(CAL,before,backup,uid,isolatedFilterTest=false){
  const validWords=w=>Array.isArray(w)&&w.length===64&&w.every(x=>Number.isInteger(x)&&x>=0&&x<=65535)&&CAL.crc8(w)===(w[15]>>>8)&&CAL.crc16(w)===w[63];
  const identity=w=>w.slice(0,2).reverse().map(x=>x.toString(16).toUpperCase().padStart(4,'0')).join('');
  if(!validWords(before)||!validWords(backup?.words))throw Error('Original-NVM oder Backup: 64 Wörter / CRC8 / CRC16 ungültig.');
  if(!/^002[0-7][0-9A-F]{8}$/.test(uid)||backup.uid!==uid||identity(before)!==uid.slice(4)||identity(backup.words)!==uid.slice(4))throw Error('Backup gehört nicht zu dieser Chip-UID.');
  if(before.slice(0,16).some((v,i)=>v!==backup.words[i]))throw Error('Factory-Wörter 0–15 weichen ab. Wiederherstellung gesperrt.');
  const after=before.slice(0,16).concat(backup.words.slice(16));
  const startup=CAL.oneWireStartupStatus(after);
  if(!startup.ok)throw Error('Backup würde den One-Wire-Start gefährden: '+startup.errors.join('; '));
  // Only the isolated CFG_PADS2 filter test may keep a longer existing
  // startup window. A restore or any other boot change retains the 4 ms rule.
  if(isolatedFilterTest&&(before.some((v,i)=>i!==20&&i!==63&&v!==after[i])||((before[20]^after[20])&~0x1000)!==0))throw Error('Filtertest darf nur CFG_PADS2 Bit 12 und CRC16 ändern.');
  if(!isolatedFilterTest&&!startup.permanent&&startup.startupWindow!==0)throw Error('Backup benötigt permanentes One-Wire oder das 4-ms-Startfenster. Abweichendes Startprofil nicht freigegeben.');
  if(!CAL.oneWireStartupStatus(before).ok)throw Error('Aktueller One-Wire-Start nicht sicher. Zuerst Kommunikation diagnostizieren.');
  if(!((after[28]&0x0800))||(after[27]&3)===3||![0,2].includes(after[16]&3))throw Error('Backup enthält keine sichere AFE-/ADC-Konfiguration.');
  const address=(((after[17]>>8)&0x7E)|((after[19]&0x1000)?0x80:0));
  if(![0x6C,0x7C].includes(address))throw Error('Backup enthält eine nicht unterstützte PLC-Adresse.');
  return {after,changes:after.flatMap((value,i)=>value===before[i]?[]:[{index:i,before:before[i],after:value}])};
 }
 // Only restore the SPI/I2C mode and its boot selection from a same-chip
 // backup. Release AODO for analog operation and retain the 4 ms standard.
 function communicationRestorePreview(CAL,before,backup,uid){
  const valid=w=>Array.isArray(w)&&w.length===64&&w.every(v=>Number.isInteger(v)&&v>=0&&v<=65535)&&CAL.crc8(w)===(w[15]>>>8)&&CAL.crc16(w)===w[63];
  const identity=w=>w.slice(0,2).reverse().map(v=>v.toString(16).toUpperCase().padStart(4,'0')).join('');
  if(!valid(before)||!valid(backup?.words))throw Error('Original-NVM oder Backup: 64 Wörter / CRC ungültig.');
  if(!/^002[0-7][0-9A-F]{8}$/.test(uid)||backup.uid!==uid||identity(before)!==uid.slice(4)||identity(backup.words)!==uid.slice(4))throw Error('Backup gehört nicht zur Chip-UID.');
  if(before.slice(0,16).some((v,i)=>v!==backup.words[i]))throw Error('Factory-Wörter weichen ab.');
  if(![1,2,3].includes((before[16]>>>9)&7))throw Error('Nur bei vorhandenem Analogausgang verfügbar.');
  const words=before.slice();
  words[17]=(before[17]&~7)|(backup.words[17]&3);
  words[18]=(before[18]&~0xF000)|(backup.words[18]&0xC000);
  words[63]=CAL.crc16(words);
  const result=fullRestorePreview(CAL,before,{uid,words},uid);
  if(result.changes.some(x=>![17,18,63].includes(x.index)))throw Error('Unerlaubte Kommunikationsänderung.');
  return result;
 }
 // Explicit analog-only diagnostic: no imported backup, fixed 4 ms and
 // no pin-based interface selection. All unrelated bits remain unchanged.
 function directAnalogCommunicationPreview(CAL,before,uid,enableI2c=false,filterEnabled=null){
  if(!Array.isArray(before)||before.length!==64||!before.every(w=>Number.isInteger(w)&&w>=0&&w<=65535)||CAL.crc8(before)!==(before[15]>>>8)||CAL.crc16(before)!==before[63])throw Error('Aktuelles NVM oder CRC ungültig.');
  if(![1,2,3].includes((before[16]>>>9)&7))throw Error('Vorhandener Analogausgang erforderlich; keine Ausgangsskalierung wird geändert.');
  const words=before.slice();
  if(typeof filterEnabled==='boolean'){
   // CFG_PADS2 / NVM 20, bit 12: 0 = active, 1 = disabled.
   // Match the existing EEPROM decoder; preserve all other bits.
   // Preserve the current startup window; fullRestorePreview checks that it is safe.
   words[20]=filterEnabled?(before[20]&~0x1000):(before[20]|0x1000);
  }else if(enableI2c===true){
   // Isolated reproduction: change only bit 1, never adjust the startup register.
   if(![0x6C00,0x6C02].includes(before[17])||before[18]!==0xC000)throw Error('I²C-Reproduktion benötigt NVM 17 = 0x6C00 (oder bereits 0x6C02) und NVM 18 = 0xC000. Keine Änderung geschrieben.');
   words[17]|=2;
  }else{
   words[17]&=~7; // spi_i2c=00, plc_en=0
   words[18]=(words[18]&~0xF000)|0xC000; // startup_com=11, startup_plc=00
  }
  words[63]=CAL.crc16(words);
  const result=fullRestorePreview(CAL,before,{uid,words},uid,typeof filterEnabled==='boolean');
  if(result.changes.some(x=>!(typeof filterEnabled==='boolean'?[20,63]:enableI2c===true?[17,63]:[17,18,63]).includes(x.index)))throw Error('Unerlaubte Kommunikationsänderung.');
  return result;
 }
 // Backup provenance is the actual connected adapter at capture, not the selected UI preference.
 function backupProgrammer(st){
  if(st.mode!=='usb')return 'Programmer unbekannt';
  if(st.adapterKind==='ssp3')return 'SSP3';
  if(st.adapterKind==='bridge'){
   if(/ESP32/i.test(st.bridgeBoard||''))return 'ESP32-C3';
   if(/Pro Micro|ATmega32U4/i.test(st.bridgeBoard||''))return 'Pro Micro';
   return 'DIY-Bridge (Typ nicht bestätigt)';
  }
  return 'Programmer unbekannt';
 }
 function backupSourceLabel(entry){
  if(entry.source==='SSP3-EEPROM-Lesung'&&!entry.programmer)return 'EEPROM-Lesung (ältere Programmer-Angabe nicht verifiziert)';
  return entry.source||'NVM';
 }
 function sameBackupImage(a,b){
  return !!a&&!!b&&a.uid===b.uid&&Array.isArray(a.words)&&Array.isArray(b.words)&&a.words.length===64&&b.words.length===64&&a.words.every((v,i)=>v===b.words[i]);
 }
 function retainBackupSelection(previous,candidates){
  if(!previous)return null;
  return candidates.find(x=>sameBackupImage(x.entry,previous.entry)&&x.entry.created===previous.entry.created)
   ||candidates.find(x=>sameBackupImage(x.entry,previous.entry))||null;
 }
 function init({st,CAL,readReg,readRegisterList=null,readCalibrationUid=null,nvmScan,download,show,stopLive,startLive,lsGet,lsSet,renderFlowState,verificationComplete,withProgress,getActiveDSPRange,getSuggestedOutputRange=()=>null,getOutputSwitchRange=()=>null,factoryResetEligible=()=>false,factoryResetWrite=null,factoryResetVerify=null,fullRestoreWrite=null,fullRestoreVerify=null,directAnalogWrite=null,parameterRamWrite=null,parameterNvmWrite=null,parameterEditorEligible=factoryResetEligible,aodoSdaRamTest=null,aodoSdaNvmPlan=null,aodoSdaNvmStatus=()=>({proof:false,ready:false,record:null}),aodoSdaPostBootCheck=null}){
  const $=id=>document.getElementById(id),hx=v=>Number(v).toString(16).toUpperCase().padStart(4,'0');
  const names={0:'SER0',1:'SER1',2:'RATIO_DAC01',3:'RATIO_DAC23',4:'RATIO_DAC45',15:'CRC8 factory',
   16:'CFG_EN',17:'CFG_SPI_I2C',18:'CFG_PADS0',19:'CFG_PADS1',20:'CFG_PADS2',21:'CFG_PERIOD',22:'CFG_AODO',
   27:'CFG_AFE0',28:'CFG_AFE1',29:'CFG_AFE2',30:'USER',31:'T_O',32:'T_F',33:'S_O',34:'S_F',
   55:'ALARM_LO',56:'ALARM_HI',57:'AODO_O',58:'AODO_F',59:'LIMIT_LO',60:'LIMIT_HI',61:'ERR_MASK',62:'ERR_VAL_HI_LO',63:'CRC16'};
  const uidHex=(v,s1,s0)=>[v,s1,s0].every(x=>Number.isInteger(x)&&x>=0&&x<=65535)?[v,s1,s0].map(hx).join(''):null;
  function valid(x){
   if(!x||!Array.isArray(x.words)||x.words.length!==64||!x.words.every(w=>Number.isInteger(w)&&w>=0&&w<=65535))return false;
   if(!/^[0-9A-F]{12}$/.test(x.uid||''))return false;
   return x.uid.slice(4)===hx(x.words[1])+hx(x.words[0])&&CAL.crc16(x.words)===x.words[63]&&CAL.crc8(x.words)===(x.words[15]>>>8);
  }
  function all(){
   try{const list=JSON.parse(lsGet('elmos-backups-v2')||'[]');return Array.isArray(list)?list.filter(valid).slice(0,50):[]}catch(_){return []}
  }
  const forChip=()=>st.uid?all().filter(b=>b.uid===st.uid.hex):[];
  let refreshFullRestoreBackups=()=>{};
  function renderBackups(){
   const s=$('expertBackupSelect'),backups=forChip(),was=s.value;s.replaceChildren();
   const o=document.createElement('option');o.value='';o.textContent=backups.length?'Letztes abweichendes Backup automatisch wählen':'Kein Backup zu diesem Chip';s.appendChild(o);
   backups.forEach((b,i)=>{const x=document.createElement('option');x.value=String(i);x.textContent=new Date(b.created).toLocaleString('de-CH')+' · '+b.uid+' · '+backupSourceLabel(b);s.appendChild(x)});
   if(backups.some((_,i)=>String(i)===was))s.value=was;
   $('expertUidStatus').textContent=st.uid?'Chip-UID: '+st.uid.hex+' · VERSION 0x'+hx(st.uid.version)+' · '+backups.length+' Backup(s) lokal vorhanden':'48-Bit-Chipkennung noch nicht gelesen.';
   refreshFullRestoreBackups();
  }
  function preferredExistingOutput(detected,stored,hex){
    let saved=null;try{saved=JSON.parse(lsGet('elmos-output-choice-v1:'+hex)||'null')}catch(_){}
    let remembered=rememberedOutput(stored,saved,hex);
    if(!remembered&&stored&&!CAL.uncalibratedPressureBlank(stored)){
     let previous=null;try{previous=JSON.parse(lsGet('elmos8-last-program')||'null')}catch(_){}
     if(previous?.id===hex&&previous.calibration===true&&previous.outputTarget&&Array.isArray(previous.words)&&previous.words.length===64&&stored.every((w,i)=>w===previous.words[i])){
      const t=previous.outputTarget;try{if(CAL.analogOutputStatus(stored,t.s0,t.s1,t.vdd,t.limit).ok)remembered=String((stored[16]>>>9)&7)}catch(_){}
     }
    }
    return detected==='i2c'&&remembered&&remembered!=='i2c'?remembered:detected;
  }
  async function identify({standaloneOutput=false,calibrationStart=false}={}){
   if(!st.chip||!st.port)throw Error('Kein echter Chip verbunden');
   const version=await readReg(0x38),ser0=await readReg(0x50),ser1=await readReg(0x52),hex=uidHex(version,ser1,ser0);
   if(!hex)throw Error('Chip-ID nicht plausibel');
   st.uid={version,ser0,ser1,hex};renderBackups();
   try{
    const port=st.port,session=st.sessionIndex;
    const en=await readReg(0x04),ao=await readReg(0x10);
    let spi=null,pads1=null,pads2=null;
    try{spi=await readReg(0x06);pads1=await readReg(0x0A);}catch(error){if(standaloneOutput||calibrationStart)throw error;}
    if(Number.isInteger(spi)){try{pads2=await readReg(0x0C)}catch(_){}}
    if((standaloneOutput||calibrationStart)&&![en,ao,spi,pads1].every(w=>Number.isInteger(w)&&w>=0&&w<=65535))throw Error('Ausgangs-/Kommunikationsregister nicht vollständig bestätigt');
    let gainRaw=null,offsetRaw=null;
    try{gainRaw=await readReg(0xA2);offsetRaw=await readReg(0xA0)}catch(error){if(en&64)throw error;}
    // LIMIT registers are optional readback, not permission to change clipping.
    let lo=null,hi=null;
    try{lo=await readReg(0xA4);hi=await readReg(0xA6)}catch(error){if(standaloneOutput&&(en&128))throw error;}
    if(st.port!==port||st.sessionIndex!==session||st.uid?.hex!==hex||!st.chip)throw Error('Sensorverbindung während Ausgangslesung geändert');
    if(lastOutputUid!==hex||outputReadback?.port!==port||outputReadback?.session!==session){
     if(lastOutputUid!==null){outputEdited=false;modeChoiceEdited=false;manualScaling=false;}
     lastOutputUid=hex;targetHydrated=false;targetNote='';
     if(!outputEdited){const vdd=Number($('psscVdd').value);if(Number.isFinite(vdd)&&vdd>=2.7&&vdd<=5.5){$('psscS0').value=String(Number((vdd*.1).toFixed(5)));$('psscS1').value=String(Number((vdd*.9).toFixed(5)));}}
    }
    const proof=st.nvmBackupProof,stored=st.nvmBackupVerified&&proof?.uid===hex&&proof.port===port&&proof.session===session&&proof.words===st.nvmBackup&&st.nvmBackup?.length===64?st.nvmBackup:null;
    const preserveStandalone=!standaloneOutput&&outputReadback?.standalone&&outputReadback.uid===hex&&outputReadback.port===port&&outputReadback.session===session&&window.ELMOS_ARCHIVE?.current?.type!=='calibration';
    outputReadback={uid:hex,port,session,en,ao,spi,pads1,pads2,storedSpi:stored?.[17]??null,storedEn:stored?.[16]??null,gainRaw,offsetRaw,lo,hi,standalone:standaloneOutput||preserveStandalone};
    const detected=existingOutputMode(en,spi,stored?.[17],st.iface,!!stored&&CAL.oneWireOnlyStatus(stored).ok);
    const existing=preferredExistingOutput(detected,stored,hex);
    const select=$('expertOutputMode');
    for(const [value,label] of [['i2c','I²C · digitaler Ausgang'],['7','SDA · bestehender AODO-Modus (nur Istwert)']]){
     if(!select.querySelector('[value="'+value+'"]')){const option=document.createElement('option');option.value=value;option.textContent=label;select.appendChild(option);}
     const option=select.querySelector('[value="'+value+'"]');option.disabled=value==='7';
     if(value==='7')option.hidden=existing!=='7';
    }
    if(standaloneOutput||(calibrationStart&&!modeChoiceEdited)){
     outputEdited=false;modeChoiceEdited=false;manualScaling=true;targetHydrated=false;targetNote='';manualOutputReference=null;outputPreviewCheck=null;
     if(st.calImage===st.outputOnlyPlan)st.calImage=null;
     st.outputOnlyPlan=null;st.expertOutputPlan=null;
     $('psscS0').value='';$('psscS1').value='';
     const d=decodeOutputReadback(outputReadback,Number($('psscVdd').value),currentLimit());
     const candidate=d.endpoint?null:getSuggestedOutputRange()?.limit;
     const provisional=Number.isInteger(candidate)?decodeOutputReadback(outputReadback,Number($('psscVdd').value),candidate).endpoint:null;
     const endpoints=existing==='i2c'||existing==='onewire'?null:d.endpoint||provisional;
     if(endpoints){$('psscS0').value=String(Number(endpoints[0].toFixed(5)));$('psscS1').value=String(Number(endpoints[1].toFixed(5)));}
     targetHydrated=true;
     targetNote=existing==='i2c'||existing==='onewire'||!isAnalog(existing)?'':d.endpoint?'S0/S1 aus aktuellen RAM-Registern berechnet; VDD ist Eingabereferenz.':provisional?'S0/S1 näherungsweise mit abgeleiteter DSP-Referenz ±'+candidate+' Digits; vor Änderung bestätigen.':'DSP-Referenz unbekannt: S0/S1 nicht auslesbar. Bitte Referenz bestätigen oder Zielwerte eingeben.';
    }
    if((standaloneOutput||calibrationStart||!(st.calibrationRamWorkspace?.outputApplied&&st.calibrationRamWorkspace.uid===st.uid?.hex&&st.calibrationRamWorkspace.port===st.port&&st.calibrationRamWorkspace.session===st.sessionIndex))&&!outputEdited&&!st.expertOutputPlan&&!st.outputOnlyPlan){
     const d=decodeOutputReadback(outputReadback,Number($('psscVdd').value),currentLimit());
     $('expertOutputMode').value=existing;
     $('expertScaleEnable').checked=d.scaled;
     $('expertScaleGain').value=d.gain===null?'':String(d.gain);
     $('expertScaleOffset').value=d.offset===null?'':String(d.offset);
     if(d.pwmPeriod!==null)$('expertPwmPeriod').value=String(d.pwmPeriod);
     $('outputClippingMode').value='keep';
     manualScaling=true;
    }
    refreshOutputReadback();
    renderOutputMode();
    show('expertOutputMsg',standaloneOutput?'Aktuelle Ausgangskonfiguration aus RAM übernommen. Bitte nur gewünschte Werte ändern.':'Ausgangsregister gelesen. Istwerte und Zielwerte sind getrennt. Bitte Ausgangskonfiguration prüfen und vormerken.','success');
   }catch(e){outputReadback=null;refreshOutputReadback();show('expertOutputMsg','Chip-UID erkannt. Ausgangsregister konnten noch nicht vollständig gelesen werden: '+e.message,'warn');if(standaloneOutput||calibrationStart)throw e;}
   return st.uid
  }
  async function onDetect(){try{await identify()}catch(e){st.uid=null;renderBackups();show('expertUidStatus','Chipkennung konnte nicht gelesen werden: '+e.message,'warn')}}
  function save(words,source='NVM gelesen'){
   if(!st.uid||st.uid.ser0!==words[0]||st.uid.ser1!==words[1]||!valid({uid:st.uid.hex,words}))return false;
   const entry={format:'E70311-CM64-v2',uid:st.uid.hex,created:new Date().toISOString(),source,programmer:backupProgrammer(st),interface:st.iface||null,words:words.slice()};
   const old=all(),identical=old.find(b=>b.uid===entry.uid&&b.words.every((w,i)=>w===words[i]));
   lsSet('elmos-backups-v2',JSON.stringify([entry,...old.filter(x=>x!==identical)].slice(0,50)));
   renderBackups();
   // A successful call must mean the data actually survived the browser storage write.
   return all().some(x=>x.uid===entry.uid&&x.words.every((w,i)=>w===entry.words[i]))
  }
  function nvmName(i){
   const factory={5:'ABS_V_DAC01',6:'ABS_V_DAC23',7:'ABS_V_DAC45',8:'ABS_I_DAC01',9:'ABS_I_DAC23',10:'ABS_I_DAC45',11:'G01',12:'G2OFF',13:'CFG_CAL0',14:'CFG_CAL1'};
   return names[i]||factory[i]||(i>=35&&i<=50?'S'+(i-35):i>=51&&i<=54?'T'+(i-51):'CM_W'+i);
  }
  // Separate snapshot of the live RAM configuration. Never silently reuse stale
  // values after reconnect, a fresh EEPROM scan or a new programming session.
  let overviewRam=null,overviewRamUid=null,overviewRamSession=null,overviewRamToken=null,overviewRamPort=null,overviewRamCrc=null,overviewRamAt=null,overviewReading=false,overviewError=null;
  let parameterEnabled=false,parameterBusy=false,parameterReadBusy=false,parameterKey='',parameterSession='',parameterEdits={saved:{},ram:{}};
   const resetParameterEditor=()=>{parameterEnabled=false;parameterEdits={saved:{},ram:{}};};
   const currentParameterSession=()=>st.port&&st.chip&&st.uid?.hex?st.uid.hex+':'+st.sessionIndex:'';
   const clearDraft=kind=>{parameterEdits={...parameterEdits,[kind]:{}};};
   const draftCount=kind=>Object.keys(parameterEdits[kind]).length;
   const parameterReadLocked=()=>parameterBusy||parameterReadBusy||overviewReading;
   const readBlocked=()=>parameterReadLocked()||st.calTask||st.writing||st.nvmWorking||st.afeWriteActive||st.closing||st.reinitRunning||st.powerCycleRunning;
   const ramConnected=()=>!!(st.mode==='usb'&&st.port&&st.chip&&st.uid?.hex&&st.readerAlive&&!st.sensorLost&&!st.closing);
   const currentOverviewRam=()=>ramConnected()&&overviewRam&&overviewRamUid===st.uid.hex&&overviewRamSession===st.sessionIndex&&overviewRamPort===st.port&&overviewRamToken===st.regs?overviewRam:null;
   const editorOverviewRam=()=>overviewValid()&&overviewRamCrc===st.nvmBackup[63]?currentOverviewRam():null;
   // Opening the editor only stages changes. Actual writes retain all NVM,
   // UID, session, transport and readback safety requirements.
   const editorOpenReason=()=>!ramConnected()?'Sensor mit bestätigter UID verbinden.':readBlocked()?'Ein Sensorvorgang läuft. Bitte zuerst abschliessen.':!parameterRamWrite&&!parameterNvmWrite?'Parameter-Schreibfunktionen nicht verfügbar. Bitte App vollständig neu laden.':'';
   function parameterWriteReason(kind,valid,current){
    if(readBlocked())return 'Ein Sensorvorgang läuft.';
    if(!(kind==='saved'?parameterNvmWrite:parameterRamWrite))return 'Schreibfunktion nicht verfügbar.';
    if(!valid)return 'Zuerst Original-EEPROM lesen und CRC prüfen.';
    if(kind==='ram'&&!current)return 'RAM nach der EEPROM-Lesung aktualisieren.';
    if(!parameterEditorEligible(kind==='saved'))return kind==='saved'?'NVM-Schreibfreigabe fehlt: One-Wire, Programmer, Kaltstart und freie Sensorsitzung prüfen.':'RAM-Schreibfreigabe fehlt: One-Wire, Programmer und freie Sensorsitzung prüfen.';
    return '';
   }
   function parameterControls(valid,current){
    if(!$('parameterEditorActions'))return null;
    const session=currentParameterSession(),key=valid?session+':'+st.nvmBackup.join(','):'';
    if(session!==parameterSession){resetParameterEditor();parameterSession=session;parameterKey=key;}
    else if(key!==parameterKey){
     if(!parameterReadBusy&&!parameterBusy){
      if(draftCount('saved')||draftCount('ram'))show('parameterEditorMsg','Sensorwerte haben sich geändert. Alte Entwürfe wurden aus Sicherheitsgründen verworfen.','warn');
      parameterEdits={saved:{},ram:{}};
     }
     parameterKey=key;
    }
    $('parameterEditorActions').hidden=false;
    const reason=editorOpenReason(),toggle=$('parameterEditorToggle');
    toggle.disabled=parameterEnabled?readBlocked():!!reason;
    toggle.classList.toggle('primary',!parameterEnabled);
    toggle.textContent=parameterEnabled?'Bearbeitung beenden':'Bearbeitung freigeben';
    toggle.title=reason||'RAM- und EEPROM-Werte zur Bearbeitung öffnen; Schreiben erfordert eine separate Bestätigung.';
    const hint=$('parameterEditorAvailability');
    if(hint){
     const message=reason||(parameterEnabled?['RAM: '+(parameterWriteReason('ram',valid,current)||'Schreibfreigabe vorhanden.'),'EEPROM: '+(parameterWriteReason('saved',valid,current)||'Schreibfreigabe vorhanden.')].join(' · '):!valid?'Beim Freigeben wird das Original-EEPROM automatisch gelesen.':'');
     if(hint.textContent!==message)hint.textContent=message;
     hint.hidden=!message;
    }
    $('parameterEditorButtons').hidden=!parameterEnabled;
    const blocked=!!readBlocked();
    $('parameterReadNvm').disabled=!st.port||!st.chip||readBlocked();
    $('parameterReadRam').disabled=!ramConnected()||readBlocked();
    for(const kind of ['saved','ram']){
     const n=draftCount(kind),writeReason=parameterWriteReason(kind,valid,current);
     const write=$('parameter'+kind+'Write');
     write.disabled=!!writeReason||!n;
     write.title=writeReason||(!n?'Noch keine Änderungen vorgemerkt.':'Nur vorgemerkte Werte dieser Spalte schreiben');
     $('parameter'+kind+'Count').textContent=n+' Änderungen';
     $('parameter'+kind+'Discard').disabled=readBlocked()||!n;
    }
    const capturedKey=parameterKey,capturedEdits=parameterEdits;
    const isCurrent=(kind,source)=>parameterEnabled&&!readBlocked()&&ramConnected()&&currentParameterSession()===session&&parameterKey===capturedKey&&parameterEdits===capturedEdits&&
     (kind==='saved'?!!parameterNvmWrite&&overviewValid()&&st.nvmBackup===source:!!parameterRamWrite&&currentOverviewRam()===source);
    return {enabled:parameterEnabled,busy:blocked,edits:capturedEdits,isCurrent,changeMany(kind,source,patch){
     if(!isCurrent(kind,source))return false;
     const next={...parameterEdits[kind]};for(const [key,value] of Object.entries(patch)){if(value===null)delete next[key];else next[key]=value;}
     ELMOS_EEPROM_OVERVIEW.previewEdits(source,next);
     parameterEdits={...parameterEdits,[kind]:next};refreshOverview();return true;
    }};
   }
   function refreshParameterButtons(){
    if(!$('parameterEditorActions'))return;
    if(overviewRam&&!currentOverviewRam()){overviewRam=null;overviewRamAt=null;overviewError=null;refreshOverview();return;}
    const valid=overviewValid(),current=editorOverviewRam();
    parameterControls(valid,current);
    $('eepromReadRam').disabled=!ramConnected()||readBlocked();
   }
   async function refreshParameterRam(){
    if(readBlocked()||!ramConnected())return false;
    if(draftCount('ram')&&!confirm('RAM neu lesen? Ungeschriebene RAM-Änderungen werden verworfen. EEPROM-Entwurf bleibt erhalten.'))return false;
    clearDraft('ram');parameterReadBusy=true;refreshOverview();
    try{return await readOverviewRam(true);}
    finally{parameterReadBusy=false;refreshOverview();renderFlowState();}
   }
   async function refreshParameterNvm(){
    if(readBlocked()||!st.port||!st.chip)return false;
    if((draftCount('saved')||draftCount('ram'))&&!confirm('EEPROM neu lesen und RAM-Ansicht aktualisieren? Ungeschriebene Entwürfe in beiden Spalten werden verworfen.'))return false;
    parameterEdits={saved:{},ram:{}};parameterReadBusy=true;refreshOverview();
    try{
     const ok=await readNvm();
     if(ok)await readOverviewRam(true);
     return ok;
    }finally{parameterReadBusy=false;refreshOverview();renderFlowState();}
   }
   async function writeParameters(kind){
    if(!parameterEnabled||parameterWriteReason(kind,overviewValid(),editorOverviewRam()))return;
    const before=kind==='saved'?st.nvmBackup.slice():{...overviewRam},edits={...parameterEdits[kind]};
    let plan;
    try{plan=kind==='saved'?ELMOS_EEPROM_OVERVIEW.nvmEditorPlan(CAL,before,edits):ELMOS_EEPROM_OVERVIEW.planEdits(before,edits);}
    catch(err){show('parameterEditorMsg',err.message,'error');return;}
    if(!plan.changes.length){clearDraft(kind);refreshOverview();show('parameterEditorMsg','Keine abweichenden Registerwerte.','info');return;}
    const description=ELMOS_EEPROM_OVERVIEW.describeEdits(before,edits);
    if(kind==='saved'){
     if(draftCount('ram')&&!confirm('Ungeschriebene RAM-Änderungen werden nach der NVM-Verifikation verworfen. Fortfahren?'))return;
     if(!confirm('ACHTUNG – permanente NVM-Änderung. Irreversible Schäden, Kalibrierverlust und vollständiger Kommunikationsverlust sind möglich. Der Sensor kann unbrauchbar werden. Wiederherstellung nicht garantiert.\n\n'+description+'\n\nFortfahren?'))return;
     if(prompt('Zur endgültigen Bestätigung NVM eingeben:')!=='NVM')return;
    }else if(!confirm('Nur RAM ändern. Kommunikation und Sensorfunktion können ausfallen. Kein NVM wird geschrieben.\n\n'+description+'\n\nFortfahren?'))return;
    parameterBusy=true;refreshOverview();show('parameterEditorMsg','Schreiben und Rücklesen läuft …','warn');
    try{
     const request={uid:st.uid.hex,port:st.port,session:st.sessionIndex,before,edits,after:plan.after};
     if(kind==='saved'){
      await parameterNvmWrite(request);parameterEdits={saved:{},ram:{}};
      if(!await readNvm())throw Error('NVM-Programmierung war bestätigt, erneute Ansicht konnte nicht geladen werden.');
      await readOverviewRam(true);
     }else{
      await parameterRamWrite(request);clearDraft('ram');overviewRam=null;
      if(!await readOverviewRam(true))throw Error('RAM-Schreibprüfung abgeschlossen, neue RAM-Übersicht nicht verfügbar.');
     }
     show('parameterEditorMsg',kind==='saved'?'NVM-Schreibvorgang verifiziert. Neustart separat prüfen.':'RAM-Schreibvorgang verifiziert.','success');
    }catch(err){clearDraft(kind);overviewRam=null;show('parameterEditorMsg','Schreibvorgang nicht bestätigt: '+err.message,'error');}
    finally{parameterBusy=false;refreshOverview();renderFlowState();}
   }
   if($('parameterEditorToggle')){
    $('parameterEditorToggle').addEventListener('click',async()=>{
     if(parameterEnabled){if((draftCount('saved')||draftCount('ram'))&&!confirm('Ungeschriebene Änderungen verwerfen und Bearbeitung beenden?'))return;resetParameterEditor();refreshOverview();return;}
     if(editorOpenReason())return;
     if(!confirm('Manuelle Sensorparameteränderung: Kommunikation, Kalibrierung und Sensorfunktion können beeinträchtigt werden. Nur für gezielte Entwicklungsversuche auf eigene Verantwortung. Bearbeitung freigeben?'))return;
     parameterEnabled=true;refreshOverview();
     if(!overviewValid()){
      const loaded=await refreshParameterNvm();
      if(!loaded&&ramConnected()&&!currentOverviewRam())await refreshParameterRam();
     }else if(!editorOverviewRam())await refreshParameterRam();
    });
    $('parameterReadNvm').addEventListener('click',refreshParameterNvm);
    $('parameterReadRam').addEventListener('click',refreshParameterRam);
    for(const kind of ['saved','ram']){
     $('parameter'+kind+'Write').addEventListener('click',()=>writeParameters(kind));
     $('parameter'+kind+'Discard').addEventListener('click',()=>{clearDraft(kind);refreshOverview();});
    }
   }
   let alarmStatusSnapshot=null,alarmStatusReading=false;
  const overviewValid=()=>!!(st.mode==='usb'&&st.port&&st.chip&&st.uid&&
   st.nvmBackupVerified&&ELMOS_EEPROM_OVERVIEW.validWords(st.nvmBackup)&&
   st.nvmBackup[0]===st.uid.ser0&&st.nvmBackup[1]===st.uid.ser1);
  function overviewPlan(){
   const image=st.calImage;
   if(!overviewValid()||!image||!ELMOS_EEPROM_OVERVIEW.validWords(image.before)||
      !ELMOS_EEPROM_OVERVIEW.validWords(image.after)||
      !image.before.every((w,i)=>w===st.nvmBackup[i]))return null;
   return image.after.some((w,i)=>w!==st.nvmBackup[i])?image.after:null;
  }
  function refreshOverview(){
   const valid=overviewValid(),target=$('eepromOverviewRows'),status=$('eepromOverviewStatus'),
    button=$('eepromReadRam');
   const current=currentOverviewRam();
   if(overviewRam&&!current){overviewRam=null;overviewRamAt=null;overviewError=null;}
   button.disabled=!ramConnected()||readBlocked();
   const plan=valid?overviewPlan():null;
   const editor=parameterControls(valid,editorOverviewRam());
   // RAM-only preview can stage edits; a CRC-bound snapshot remains required for writing.
   ELMOS_EEPROM_OVERVIEW.render(target,valid?st.nvmBackup:null,current,plan,editor);
   const alarmCurrent=valid&&alarmStatusSnapshot&&alarmStatusSnapshot.uid===st.uid.hex&&
    alarmStatusSnapshot.session===st.sessionIndex&&alarmStatusSnapshot.crc===st.nvmBackup[63]?
     alarmStatusSnapshot:null;
   if(!alarmCurrent)alarmStatusSnapshot=null;
   ELMOS_ALARM_VIEW.render($('alarmSummaryRows'),valid?st.nvmBackup:null,
    alarmCurrent?alarmCurrent.status:null);
   if(typeof ELMOS_ALARM_EDITOR!=='undefined')ELMOS_ALARM_EDITOR.refresh();
   $('alarmStatusRead').disabled=!valid||alarmStatusReading||st.calTask||st.writing||st.nvmWorking;
   $('alarmStatusInfo').textContent=alarmCurrent?
    'Aktueller STATUS_SYNC wurde um '+new Date(alarmCurrent.at).toLocaleTimeString('de-CH')+' gelesen.':
    'Alarm- und EOC-Einstellungen aus EEPROM. Aktuellen Status auf Wunsch separat lesen.';
   status.className='eeprom-overview-note'+(overviewError?' eeprom-overview-error':' muted');
   status.textContent=overviewReading?'Aktuelles RAM wird gelesen …':overviewError||
    ('RAM: '+(current?'46 Konfigurationsregister · UID geprüft · um '+new Date(overviewRamAt).toLocaleTimeString('de-CH')+' gelesen':'noch nicht gelesen')+
     ' · EEPROM: '+(valid?'64 Wörter CRC-geprüft':'optional, noch nicht gelesen')+(plan?' · Vorgemerkte Änderungen vorhanden':'')+
     (parameterEnabled?'. Änderungen werden nur vorgemerkt.':'. Keine Registeränderung.'));
  }
  async function readAlarmStatus(){
   if(!overviewValid()||alarmStatusReading||st.calTask||st.writing||st.nvmWorking||
      st.reinitRunning||st.powerCycleRunning||st.closing)return;
   const uid=st.uid.hex,session=st.sessionIndex,crc=st.nvmBackup[63];
   const resume=st.live&&!st.manualLivePause;
   alarmStatusReading=true;st.calTask=true;stopLive();
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    const status=await readReg(0x32);
    if(!overviewValid()||st.uid.hex!==uid||st.sessionIndex!==session||
       st.nvmBackup[63]!==crc)
     throw Error('Sensor hat sich während der Statuslesung geändert');
    alarmStatusSnapshot={uid,session,crc,status,at:Date.now()};
   }catch(err){
    alarmStatusSnapshot=null;
    show('alarmStatusInfo','STATUS_SYNC konnte nicht gelesen werden: '+err.message,'warn');
   }finally{
    alarmStatusReading=false;st.calTask=false;refreshOverview();
    if(resume&&st.chip&&!st.nvmWorking)startLive();
   }
  }
  async function readOverviewRam(internal=false,allowCache=false){
   if(!ramConnected())return false;
   if(overviewReading||st.calTask||st.writing||st.nvmWorking||st.afeWriteActive||
      st.closing||st.reinitRunning||st.powerCycleRunning){
    show('eepromOverviewStatus','Ein anderer Sensorvorgang läuft. Bitte zuerst abschliessen.','warn');return;
   }
   if(!internal)return refreshParameterRam();
   const uid=st.uid.hex,session=st.sessionIndex,port=st.port,token=st.regs,crc=overviewValid()?st.nvmBackup[63]:null,
    resume=st.live&&!st.manualLivePause;
   const current=()=>ramConnected()&&st.uid.hex===uid&&st.sessionIndex===session&&st.port===port&&st.regs===token;
   const guard=()=>{if(!current())throw Error('Sensorverbindung hat sich während des Lesens geändert.');};
   const indices=[16,17,18,19,20,21,22,24,25,26,27,28,29,30,
    ...Array.from({length:32},(_,i)=>31+i)];
   // CM index -> documented E703.11 RAM register address, in bytes.
   const address=i=>i>=16&&i<=22?0x04+(i-16)*2:
    i>=24&&i<=29?0x14+(i-24)*2:
    i===30?0x6A:i>=31&&i<=62?0x6C+(i-31)*2:null;
   overviewError=null;overviewReading=true;st.calTask=true;stopLive();
   $('eepromReadRam').disabled=true;
   $('eepromOverviewStatus').textContent='Aktuelles RAM wird gelesen …';
   try{
    if(st.liveReadPromise)await st.liveReadPromise.catch(()=>{});
    guard();
    if(typeof readCalibrationUid!=='function'||await readCalibrationUid(readReg,true)!==uid)throw Error('Sensor-UID vor RAM-Lesung nicht bestätigt.');
    const snapshot={},addresses=indices.map(address);
    if(addresses.some(addr=>addr===null))throw Error('Unbekannte RAM-Adresse.');
    // Reuse the existing capability-gated BLE block read. USB remains sequential.
    for(let start=0;start<addresses.length;start+=12){
     guard();const chunk=addresses.slice(start,start+12);
     const values=readRegisterList?await readRegisterList(chunk,readReg,false,allowCache):await (async()=>{const out=[];for(const addr of chunk)out.push(await readReg(addr));return out;})();
     guard();if(values.length!==chunk.length||values.some(w=>!Number.isInteger(w)||w<0||w>65535))throw Error('RAM-Lesung unvollständig.');
     values.forEach((word,j)=>snapshot[indices[start+j]]=word);
     $('eepromOverviewStatus').textContent='RAM wird gelesen: '+Math.min(start+chunk.length,addresses.length)+' / '+indices.length+' Register …';
    }
    if(await readCalibrationUid(readReg,true)!==uid)throw Error('Sensor-UID nach RAM-Lesung nicht bestätigt.');
    guard();
    if(crc!==null&&(!overviewValid()||st.nvmBackup[63]!==crc))throw Error('EEPROM-Grundlage während RAM-Lesung geändert.');
    overviewRam=snapshot;overviewRamUid=uid;overviewRamSession=session;overviewRamPort=port;overviewRamToken=token;
    overviewRamCrc=crc;overviewRamAt=Date.now();overviewError=null;
   }catch(e){
    overviewRam=null;overviewRamAt=null;
    overviewError='RAM-Vergleich fehlgeschlagen: '+e.message;
   }finally{
    st.calTask=false;overviewReading=false;
    refreshOverview();
    if(resume&&st.chip&&!st.closing&&!st.nvmWorking&&!st.manualLivePause)startLive();
    renderFlowState();
   }
   return !!overviewRam;
  }

  // Automatic opening is strictly read-only and never discards pending edits.
  async function openOverviewRam(){
   if(!ramConnected()||readBlocked()||draftCount('ram')||draftCount('saved'))return false;
   return readOverviewRam(true,false);
  }
  // UI-only expansion state. It is cleared whenever the verified chip identity changes.
  const expandedEEPROM=new Set();
  let eepromViewerUid=null;
  function refreshEEPROMViewer(){
   // Keep the existing verified-NVM/UID gate. No reads and no writes from expanding a row.
   const valid=!!(st.mode==='usb'&&st.port&&st.chip&&st.uid&&st.nvmBackupVerified&&
    Array.isArray(st.nvmBackup)&&st.nvmBackup.length===64&&
    st.uid.ser0===st.nvmBackup[0]&&st.uid.ser1===st.nvmBackup[1]);
   const rows=$('eepromRows'),filter=($('eepromSearch').value||'').trim().toLowerCase();
   rows.replaceChildren();
   $('eepromExport').disabled=!valid||!st.uid;
   refreshOverview();
   if(typeof ELMOS_NVM_RECON!=='undefined'){
    const proof=st.nvmBackupProof;
    const trusted=valid&&proof&&proof.session===st.sessionIndex&&proof.uid===st.uid.hex&&proof.words===st.nvmBackup;
    const sessionProfile=typeof ELMOS_NVM_PROFILE!=='undefined'&&st.calfit&&st.calpoints?.length?
     ELMOS_NVM_PROFILE.fromCalibration({
      uid:st.uid?.hex||null,crc:st.nvmDone&&valid?st.nvmBackup[63]:null,
      verified:!!(st.nvmDone&&trusted&&st.calfit.displayReference),
      pmin:st.calfit.displayReference?.min,pmax:st.calfit.displayReference?.max,
      pressureUnit:st.calfit.displayReference?.unit,limit:st.calfit.outputLimit,
      vdd:Number($('psscVdd').value),
      tempModel:st.calfit.orderT>0?'an0203':null,
      points:st.calpoints
     }):st.referenceTemplate||null;
    ELMOS_NVM_RECON.render($('nvmReconstruction'),valid?st.nvmBackup:null,{
     connected:!!(st.mode==='usb'&&st.port&&st.chip),
     busy:!!(st.writing||st.calTask||st.nvmWorking||st.closing),
     uid:valid?st.uid.hex:null,
     iface:st.iface,
     readAt:trusted?proof.readAt:null,
     sessionProfile
    });
   }
   if(!valid){
    expandedEEPROM.clear();eepromViewerUid=null;
    const tr=document.createElement('tr'),td=document.createElement('td');
    td.colSpan=6;td.textContent='Noch keine gültigen EEPROM-Daten. «EEPROM lesen» starten.';
    tr.appendChild(td);rows.appendChild(tr);
    $('eepromStatus').textContent='Noch kein vollständiges 64-Wort-EEPROM mit gültiger CRC vorhanden. Lesezugriff benötigt einen verbundenen Chip.';
    $('eepromStatus').className='callout';
    $('expertNvmDump').textContent='Noch kein komplettes EEPROM-Abbild gelesen.';
    return;
   }
   if(eepromViewerUid!==st.uid.hex){expandedEEPROM.clear();eepromViewerUid=st.uid.hex}
   const fragment=document.createDocumentFragment(),expertDetails=$('expertMode').checked;
   let matched=0;
   const elem=(tag,className,content)=>{
    const el=document.createElement(tag);
    if(className)el.className=className;
    if(content!==undefined)el.textContent=String(content);
    return el;
   };
   for(let i=0;i<64;i++){
    const value=st.nvmBackup[i],word=ELMOS_EEPROM_HELP.describe(i,value),
     name=word.name,address=word.wordHex.slice(2),signed=word.signed,protection=word.protection;
    if(filter&&!word.search.includes(filter))continue;
    matched++;
    const row=document.createElement('tr');
    row.className=(i<16?'nvm-factory':i<28?'nvm-boot':i===63?'nvm-crc':'')+' eeprom-data-row';
    const addressCell=elem('td');
    const open=expandedEEPROM.has(i);
    const toggle=elem('button','eeprom-expand',(open?'▾':'▸')+' '+address);
    toggle.type='button';toggle.setAttribute('aria-expanded',String(open));
    toggle.setAttribute('aria-label',(open?'Details schliessen: ':'Details öffnen: ')+name+', EEPROM-Wort '+address);
    toggle.addEventListener('click',()=>{
     if(expandedEEPROM.has(i))expandedEEPROM.delete(i);else expandedEEPROM.add(i);
     const scroll=$('eepromTableScroll'),top=scroll.scrollTop;
     refreshEEPROMViewer();
     scroll.scrollTop=top;
    });
    addressCell.appendChild(toggle);row.appendChild(addressCell);
    for(const [text,className] of [[name,'eeprom-register'],[word.rawHex,'eeprom-raw'],[String(signed),'eeprom-number'],[word.short,'eeprom-function'],[protection,'eeprom-protection']]){
     row.appendChild(elem('td',className,text));
    }
    fragment.appendChild(row);
    if(open){
     const detailRow=elem('tr','eeprom-detail-row'),detailCell=elem('td');
     detailCell.colSpan=6;
     const detail=elem('div','eeprom-detail');
     detail.appendChild(elem('h3','',word.name+' – '+word.short));
     detail.appendChild(elem('p','eeprom-detail-description',word.description));
     const meta=elem('dl','eeprom-meta');
     const entries=[
      ['EEPROM-Wortindex',word.wordHex+' ('+word.index+')'],
      ['EEPROM-Byteadresse',word.byteHex+' (Index × 2)'],
      ['RAM-Register',word.ramHex||'Nicht sicher zugeordnet'],
      ['Rohwert',word.rawHex+' / '+word.unsigned+' unsigned'],
      ['Signed 16 Bit',String(word.signed)],
      ['Format',word.format]
     ];
     if(word.interpreted!==null)entries.push(['Umrechnungswert',word.interpreted+' ('+word.format+')']);
     for(const [label,value] of entries){
      const item=elem('div','eeprom-meta-item');
      item.appendChild(elem('dt','',label));item.appendChild(elem('dd','',value));
      meta.appendChild(item);
     }
     detail.appendChild(meta);
     if(word.formula){
      const formula=elem('p','eeprom-formula');
      formula.appendChild(elem('strong','', 'Zusammenhang: '));
      formula.appendChild(document.createTextNode(word.formula));
      detail.appendChild(formula);
     }
     if(word.interpreted!==null)detail.appendChild(elem('p','eeprom-small','Festkommawert = vorzeichenbehafteter 16-Bit-Rohwert / '+(word.format==='Q3.12'?'4096':'32768')+'. Nicht mit einer gemessenen Spannung gleichsetzen.'));
     if(expertDetails){
      const advanced=elem('section','eeprom-bit-detail');
      advanced.appendChild(elem('h4','', 'Expertenansicht · Rohbits und bekannte Bitfelder'));
      advanced.appendChild(elem('div','eeprom-binary',word.binary));
      if(word.fields.length){
       const bitTable=elem('table','eeprom-bit-table');
       const thead=elem('thead'),header=elem('tr');
       for(const field of ['Bits','Bezeichnung','Code','Bedeutung'])header.appendChild(elem('th','',field));
       thead.appendChild(header);bitTable.appendChild(thead);
       const body=elem('tbody');
       for(const field of word.fields){
        const tr=elem('tr');
        for(const text of [field.bits,field.name,field.raw,field.meaning])tr.appendChild(elem('td','',text));
        body.appendChild(tr);
       }
       bitTable.appendChild(body);advanced.appendChild(bitTable);
      }else advanced.appendChild(elem('p','eeprom-small','Keine verifizierte Bitfeld-Aufschlüsselung vorhanden; die Binärdarstellung ist nur eine Rohwertansicht.'));
      detail.appendChild(advanced);
     }else if(word.fields.length)detail.appendChild(elem('p','eeprom-small','Für Bitpositionen und Einzelcodes den Expertenmodus in den Einstellungen aktivieren.'));
     detail.appendChild(elem('p','eeprom-small','Alle Angaben sind Diagnoseinformationen aus dem geprüften EEPROM-Abbild. Hier werden keine Register verändert.'));
     detailCell.appendChild(detail);detailRow.appendChild(detailCell);fragment.appendChild(detailRow);
    }
   }
   if(!matched){const tr=elem('tr'),td=elem('td');td.colSpan=6;td.textContent='Keine EEPROM-Wörter für diese Suche.';tr.appendChild(td);fragment.appendChild(tr)}
   rows.appendChild(fragment);
   const status=CAL.oneWireStartupStatus(st.nvmBackup);
   $('eepromStatus').textContent='EEPROM: 64 Wörter gelesen, CRC8/CRC16 bestätigt. '+matched+' sichtbar. Chip-ID: '+(st.uid?.hex||'noch nicht bestätigt')+
    '. 1-Wire-Startbedingungen: '+(status.ok?'softwareseitig plausibel':'nicht erfüllt')+'. Alle Wörter bleiben hier nur lesbar.';
   $('eepromStatus').className='callout '+(status.ok?'success':'warn');
   $('expertNvmDump').textContent=st.nvmBackup.map((v,i)=>'CM '+(i*2).toString(16).toUpperCase().padStart(2,'0')+'  0x'+hx(v)+'  '+
    (i<16?'FACTORY · NUR LESEN':i<28?'BOOT/KONFIG · GESCHÜTZT':i===63?'CRC16':'USER')+'  '+nvmName(i)).join('\n');
  }
  const dump=refreshEEPROMViewer;
  function archiveCurrentNvm(source='Vor NVM-Programmierung'){
   return !!(st.nvmBackupVerified&&st.nvmBackup&&save(st.nvmBackup,source))
  }
  function afterNvmScan(){
   overviewRam=null;overviewRamAt=null;
   const ok=!!st.nvmBackupVerified&&!!st.nvmBackup;
   if(ok){
    const saved=save(st.nvmBackup,backupProgrammer(st)+'-EEPROM-Lesung');
    dump();refreshOutputReadOnly();
    const r=outputReadback,proof=st.nvmBackupProof;
    if(r&&r.uid===st.uid?.hex&&r.port===st.port&&r.session===st.sessionIndex&&proof?.uid===r.uid&&proof.port===r.port&&proof.session===r.session&&proof.words===st.nvmBackup&&!outputEdited&&!st.expertOutputPlan&&!st.outputOnlyPlan&&!st.calStaged&&!st.nvmDone){
     r.storedSpi=st.nvmBackup[17];r.storedEn=st.nvmBackup[16];
     const detected=existingOutputMode(r.en,r.spi,r.storedSpi,st.iface,CAL.oneWireOnlyStatus(st.nvmBackup).ok);
     const selected=preferredExistingOutput(detected,st.nvmBackup,r.uid);
     const option=$('expertOutputMode').querySelector('[value="i2c"]');if(option)option.disabled=false;
     if($('expertOutputMode').value!==selected){$('expertOutputMode').value=selected;targetHydrated=false;targetNote='';renderOutputMode();}
    }
    renderAodoSdaPreview();
     if(!saved)show('expertUidStatus','NVM gelesen, aber 48-Bit-UID nicht bestätigt. Backup nur manuell exportieren, nicht automatisch einem Chip zuordnen.','warn')
   }else dump()
  }
  async function readNvm(){
   if(st.calTask||st.writing||st.nvmWorking){show('eepromStatus','Ein anderer Chipvorgang läuft. EEPROM kann gerade nicht gelesen werden.','warn');return false}
   try{
    if(!st.uid)await identify();
    $('eepromRead').disabled=true;
    show('eepromStatus','EEPROM wird vollständig gelesen und mit CRC8/CRC16 geprüft …');
    const ok=await nvmScan({expertRead:true});
    refreshEEPROMViewer();
    if(!ok)show('eepromStatus',$('backupMsg').textContent||'EEPROM-Lesen fehlgeschlagen. Bitte Chipverbindung und Diagnoselog kontrollieren.','error');
    return !!ok;
   }catch(e){show('eepromStatus','EEPROM-Lesen fehlgeschlagen: '+e.message,'error');show('expertRestoreMsg','EEPROM-Lesen fehlgeschlagen: '+e.message,'error');return false}
   finally{$('eepromRead').disabled=!st.port||!st.chip||st.calTask||st.writing||st.nvmWorking;}
  }
  async function readRegisters(){
   const addrs=[0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,30,0x26,0x28,0x2A,0x2C,0x30,0x32,0x38,0x46,0x50,0x52,0x6A,0x6C,0x6E,0x70,0x72,0x9C,0x9E,0xA0,0xA2,0xA4,0xA6,0xA8,0xAA];
   const live=st.live;
   try{if(!st.chip)throw Error('Chip nicht verbunden');stopLive();const rows=[];
    for(const addr of [...new Set(addrs)]){
     try{rows.push('0x'+hx(addr)+' = 0x'+hx(await readReg(addr))+' '+(addr===0||addr===2?'FACTORY · NICHT ÄNDERN':addr<=16?'BOOT/KONFIG · GESCHÜTZT':'NUR LESEN'))}
     catch(e){rows.push('0x'+hx(addr)+' · Lesefehler: '+e.message)}
    }
    $('expertRegisterDump').textContent=rows.join('\n')
   }catch(e){$('expertRegisterDump').textContent=e.message}finally{if(live&&st.chip)startLive()}
  }
  const outputValues=()=>({mode:$('expertOutputMode').value,scaleEnabled:$('expertScaleEnable').checked,
   timedOneWire:isAnalog($('expertOutputMode').value)&&st.iface==='plc'&&st.nvmBackupVerified&&st.nvmBackup?.length===64&&CAL.aodoPinBlocked(st.nvmBackup),
   gain:Number($('expertScaleGain').value),offset:Number($('expertScaleOffset').value),pwmPeriod:Number($('expertPwmPeriod').value),
   clipping:isAnalog($('expertOutputMode').value)?{mode:$('outputClippingMode').value,
    low:$('outputClipLow').valueAsNumber,high:$('outputClipHigh').valueAsNumber,
    vdd:Number($('psscVdd').value)}:undefined});

  let manualScaling=false,modeChoiceEdited=false,outputEdited=false,outputReadback=null,lastOutputUid=null,targetHydrated=false,targetNote='',lastClippingMode='keep';
  const isAnalog=mode=>['1','2','3'].includes(String(mode));
  // A manual endpoint is an output calculation reference, not a calibration profile.
  // Never carry it to another UID, port or connection session.
  let manualOutputReference=null;
  function manualReferenceCurrent(){
   return !!(manualOutputReference&&st.chip&&st.port&&st.uid?.hex&&
    manualOutputReference.uid===st.uid.hex&&manualOutputReference.port===st.port&&manualOutputReference.session===st.sessionIndex);
  }
  function currentLimit(){
   if(st.calStaged&&st.calfit)return st.calfit.outputLimit;
   if(manualReferenceCurrent()){
    const value=manualOutputReference.limit;
    if(manualOutputReference.source==='unchanged-aodo'){
     if(unchangedAnalogFit(value))return value;
     return getActiveDSPRange()?.limit;
    }
    return Number.isInteger(value)&&value>=1000&&value<=32000?value:undefined;
   }
   const restored=typeof getOutputSwitchRange==='function'&&typeof $==='function'&&['1','2','3','4','5'].includes($('expertOutputMode')?.value)?getOutputSwitchRange():null;
   return restored??getActiveDSPRange()?.limit;
  }
  function inferredOutputReference(){
   if(outputProposalBusy()||st.calStaged||Number.isInteger(currentLimit())||
      !['1','2','3','4','5'].includes($('expertOutputMode').value))return null;
   const candidate=getSuggestedOutputRange()?.limit;
   return Number.isInteger(candidate)&&candidate>=1000&&candidate<=32000?candidate:null;
  }
  // The standard DSP target is only a proposed reference. Never feed it
  // into currentLimit() (which represents an explicitly confirmed reference).
  function proposedOutputReference(){
   const candidate=inferredOutputReference();
   if(Number.isInteger(candidate))return {limit:candidate,source:'inferred'};
   const configured=Number($('calDspLimit')?.value);
   return {limit:Number.isInteger(configured)&&configured>=1000&&configured<=32000?configured:30000,source:'default'};
  }
  function renderOutputReference(){
   const staged=!!(st.calStaged&&st.calfit);
   if(manualOutputReference&&(!manualReferenceCurrent()||staged))manualOutputReference=null;
   const button=$('outputReferenceEdit');
   button.hidden=!$('expertMode').checked||staged||!['1','2','3','4','5'].includes($('expertOutputMode').value);
   button.disabled=!!outputProposalBusy();
  }
  // Disabled clipping fields are a read-only display, never proposed LIMIT values.
  function syncClippingDisplay(d){
   const mode=$('outputClippingMode').value;
   if(mode==='on')return;
   const values=mode==='keep'&&d?.limited?d.clipping:null;
   $('outputClipLow').value=values?String(Number(values[0].toFixed(6))):'';
   $('outputClipHigh').value=values?String(Number(values[1].toFixed(6))):'';
  }
  function refreshOutputReadback(){
   const status=$('psscCurrentOutputStatus'),actual=$('psscOutputActual');
   if($('aodoSdaPreview'))renderAodoSdaPreview();
   const w=st.calibrationRamWorkspace,temporary=w?.outputApplied&&w.uid===st.uid?.hex&&w.port===st.port&&w.session===st.sessionIndex;
   const r=temporary&&outputReadback?{...outputReadback,gainRaw:0x0C00,offsetRaw:0}:outputReadback;
   const current=r&&st.chip&&r.uid===st.uid?.hex&&r.port===st.port&&r.session===st.sessionIndex;
   const keep=$('outputClippingMode').querySelector('[value="keep"]');
   if(!current){if(actual)actual.textContent='Ist-Ausgang: noch keine bestätigte Registerlesung für diesen Sensor.';if(status)status.textContent='Keine aktuelle Ausgangsregister-Lesung.';if(keep)keep.textContent='Unverändert lassen';syncClippingDisplay(null);return;}
   const vdd=Number($('psscVdd').value),limit=currentLimit(),d=decodeOutputReadback(r,vdd,limit);
   const modeLabel=['High-Z','Analog Ratiometric · DAC 0','Analog Ratiometric · DAC 1','Analog Ratiometric · DAC 2','PWM','FM','Alarm','SDA'];
   const v=x=>Number.isFinite(x)?x.toFixed(4)+' V':'—';
   const endpoints=d.endpoint?' · S0/S1 rechnerisch '+d.endpoint.map(v).join(' / ')+' bei VDD '+vdd+' V, DSP ±'+limit+(manualReferenceCurrent()&&manualOutputReference.source!=='unchanged-aodo'?' (manuelle Referenz)':''):' · S0/S1 ohne bekannte DSP-Referenz nicht bestimmbar';
   const clipping=d.limited?'aktiv':'inaktiv';
   const digital=(r.spi&3)===2,storedDigital=(r.storedSpi&3)===2;
   const address=Number.isInteger(r.spi)&&Number.isInteger(r.pads1)?(((r.spi>>8)&0x7E)|((r.pads1&0x1000)?0x80:0)):null;
   const digitalInfo='Digitale Schnittstelle (RAM): '+(Number.isInteger(r.spi)?digital?'I²C aktiv':(r.spi&3)===1&&st.iface==='i2c'?'I²C über Start-/Pinwahl bestätigt (Modus 1)':'Modus '+(r.spi&3):'nicht gelesen')+(Number.isInteger(r.storedSpi)?' · NVM: '+(storedDigital?'I²C aktiv':'Modus '+(r.storedSpi&3)):'')+(digital&&address!==null?' · Adressregister 0x'+hx(address):'');
   if(actual)actual.textContent=digitalInfo+' · AODO (RAM): '+modeLabel[d.mode]+' · Scaling '+(d.scaled?'ein':'aus')+' · Clipping '+clipping+(d.clipping&&d.limited?' ('+d.clipping.map(v).join(' / ')+')':'')+(d.mode>=1&&d.mode<=3?endpoints:'');
   if(status)status.textContent=digitalInfo+(Number.isInteger(r.storedEn)?' · AODO (NVM): '+modeLabel[(r.storedEn>>>9)&7]:'')+' · CFG_SPI_I2C='+ (Number.isInteger(r.spi)?'0x'+hx(r.spi):'—')+' · RAM · '+modeLabel[d.mode]+' · scale_en '+(d.scaled?'ein':'aus')+' · AODO_F '+(d.gain===null?'—':d.gain.toFixed(6))+' · AODO_O '+(d.offset===null?'—':d.offset.toFixed(6))+' · CFG_EN=0x'+hx(r.en)+' · CFG_AODO=0x'+hx(r.ao)+' · LIMIT '+(d.clipping?d.clipping.map(v).join(' / '):'nicht gelesen')+' · Hysterese '+(d.hysteresis?.join(' / ')??'—')+'. Keine externe Spannungsmessung.';
   if(temporary&&actual)actual.textContent+=' · Temporäre Prüfskalierung (RAM); Ausgangssollwerte unverändert.';
   if(keep)keep.textContent='Unverändert lassen ('+clipping+')';
   syncClippingDisplay(d);
   if(!(st.calibrationRamWorkspace?.outputApplied&&st.calibrationRamWorkspace.uid===st.uid?.hex&&st.calibrationRamWorkspace.port===st.port&&st.calibrationRamWorkspace.session===st.sessionIndex)&&!outputEdited&&!st.expertOutputPlan&&!st.outputOnlyPlan){
    // Only populate valid linear targets. Out-of-range readback remains visible
    // as actual; it cannot become a silently accepted calibration target.
    if(!targetHydrated&&d.endpoint&&isAnalog($('expertOutputMode').value)){
     const [s0,s1]=d.endpoint,tolerance=0.002;
     if(s0>=vdd*.1-tolerance&&s1<=vdd*.9+tolerance&&s1>s0){
      $('psscS0').value=String(Number(Math.max(vdd*.1,s0).toFixed(5)));
      $('psscS1').value=String(Number(Math.min(vdd*.9,s1).toFixed(5)));
     }else{
      $('psscS0').value=String(Number((vdd*.1).toFixed(5)));$('psscS1').value=String(Number((vdd*.9).toFixed(5)));
      targetNote='Ausserhalb linearer Zielgrenzen: 10–90-%-Sollwerte vorgeschlagen.';
     }
     targetHydrated=true;
    }
    if(actual&&targetNote)actual.textContent+=' · '+targetNote;
    if(actual&&!targetNote&&!d.endpoint&&d.mode>=1&&d.mode<=3&&$('expertOutputMode').value!=='i2c')actual.textContent+=' · S0/S1-Eingaben sind Sollwerte, keine ausgelesenen Spannungen.';
   }
  }
  const outputPendingText='Bitte «Ausgang berechnen, prüfen und vormerken» anklicken.';
  let outputPreviewCheck=null;
  function markOutputCheck(){
   outputPreviewCheck={port:st.port,uid:st.uid?.hex,session:st.sessionIndex};
  }
  function outputCheckCurrent(){
   return !!(outputPreviewCheck&&st.chip&&outputPreviewCheck.port===st.port&&outputPreviewCheck.uid===st.uid?.hex&&outputPreviewCheck.session===st.sessionIndex);
  }
  function renderPendingOutput(){
   const panel=$('psscScalingPreview');
   panel.textContent=outputPendingText;
   panel.classList.remove('invalid','warning');
   panel.classList.add('pending');
  }
  function invalidateOutputPlan(){
   outputEdited=true;
   outputPreviewCheck=null;
   renderPendingOutput();
   // Any output edit invalidates ALL previously prepared NVM images, including normal calibration and restore plans.
   st.calImage=null;st.restorePlan=null;st.outputOnlyPlan=null;st.expertOutputPlan=null;
   show('expertOutputMsg','Noch keine Ausgangsänderung vorgemerkt.');
   renderFlowState();
  }
  function refreshOutputReadOnly(){
   $('psscDigitalType').value=!st.chip?'SSP3-Verbindung noch nicht bestätigt':st.iface==='plc'?'1-Wire über AODO':st.iface==='i2c'?'I²C':st.iface==='spi'?'SPI (SSP3)':'Nicht erkannt';
   const r=outputReadback,confirmed=r&&st.chip&&r.uid===st.uid?.hex&&r.port===st.port&&r.session===st.sessionIndex;
   $('psscI2cAddress').value=confirmed&&Number.isInteger(r.spi)&&(r.spi&3)===2?'CFG_SPI_I2C = 0x'+hx(r.spi):'Keine aktuelle I²C-Registerbestätigung';
   const words=st.nvmBackupVerified&&st.nvmBackup?.length===64?st.nvmBackup:null;
   $('psscLimitLow').value=words?String(CAL.signed(words[59]))+' · Rohwert':'';
   $('psscLimitHigh').value=words?String(CAL.signed(words[60]))+' · Rohwert':'';
   $('psscErrorRaw').value=words?'0x'+hx(words[61])+' / 0x'+hx(words[62]):'NVM zuerst lesen';
   const status=$('psscOneWireOnlyStatus'),selected=$('expertOutputMode').value==='onewire';
   status.hidden=!selected;
   if(selected){
    const check=words?CAL.oneWireOnlyStatus(words):null;
    status.textContent=!check?
     'One Wire only prüfen: Zuerst das vollständige Original-NVM (64 Wörter) lesen und die Chip-UID bestätigen. Es werden keine Kommunikationsregister automatisch geändert.':
     check.ok?
      'One Wire only bereits im Original-NVM aktiv: permanentes 1-Wire (plc_en=1), AODO-Modus '+check.mode+
      ', Downstream/Upstream und persistenter Registerzugriff vorhanden. Die analoge/PWM/FM-Ausgabe wird von 1-Wire überlagert. Die Auswahl erfordert KEINE Änderung der Bootregister.':
      'One Wire only kann nicht sicher vorgemerkt werden: '+check.errors.join('; ')+'. Keine automatische Bootregister-Umstellung.';
    status.className='callout '+(check?.ok?'success':'warn');
   }
  }

  function outputProposalBusy(){
   return !st.chip||!st.port||!st.uid?.hex||st.closing||st.sensorLost||st.writing||st.nvmWorking||st.calTask;
  }
  // Clipping must encompass the configured output span, not narrow it.
  // Existing stored limits may explicitly be kept without modification.
  function clippingInputError(vdd,s0,s1,low,high){
   if(![vdd,s0,s1,low,high].every(Number.isFinite)||vdd<2.7||vdd>5.5||s0<0||s1>vdd||s0>=s1)
    return 'Bitte gültige Ausgangs- und Clipping-Grenzen eingeben.';
   if(low<0||high>vdd||low>=high||low>s0+1e-9||high<s1-1e-9)
    return 'Clipping muss den gesamten Ausgangsbereich umfassen: Untergrenze ≤ '+Number(s0.toFixed(6))+' V, Obergrenze ≥ '+Number(s1.toFixed(6))+' V (0–'+vdd+' V).';
   return '';
  }
  function syncClippingValidity(){
   const low=$('outputClipLow'),high=$('outputClipHigh'),warning=$('outputClippingWarning');
   const vdd=$('psscVdd').valueAsNumber,s0=$('psscS0').valueAsNumber,s1=$('psscS1').valueAsNumber;
   const enabled=isAnalog($('expertOutputMode').value)&&$('outputClippingMode').value==='on';
   low.max=Number.isFinite(s0)?String(s0):'';
   high.min=Number.isFinite(s1)?String(s1):'0';
   high.max=Number.isFinite(vdd)?String(vdd):'';
   const error=enabled?clippingInputError(vdd,s0,s1,low.valueAsNumber,high.valueAsNumber):'';
   for(const field of [low,high]){
    const bad=!!error&&(field===low?(!Number.isFinite(low.valueAsNumber)||low.valueAsNumber<0||low.valueAsNumber>s0||low.valueAsNumber>=high.valueAsNumber):(!Number.isFinite(high.valueAsNumber)||high.valueAsNumber>vdd||high.valueAsNumber<s1||high.valueAsNumber<=low.valueAsNumber));
    field.setCustomValidity(bad?error:'');
    field.setAttribute('aria-invalid',String(bad));
   }
   if(warning){warning.hidden=!error;warning.textContent=error;}
   return error;
  }
  function proposalClipping(vdd){
   const mode=$('outputClippingMode').value;
   if(mode==='off')return null;
   if(mode==='on'){
    const lo=$('outputClipLow').valueAsNumber,hi=$('outputClipHigh').valueAsNumber;
    return !clippingInputError(vdd,$('psscS0').valueAsNumber,$('psscS1').valueAsNumber,lo,hi)?[lo,hi]:null;
   }
   const words=st.nvmBackup;
   if(st.nvmBackupVerified&&words?.length===64&&st.uid&&words[0]===st.uid.ser0&&words[1]===st.uid.ser1){
    if(!(words[16]&128))return null;
    return [words[59],words[60]].map(w=>vdd/2*(1+((CAL.signed(w)>>2)*4)/32768));
   }
   const r=outputReadback;
   if(r&&r.uid===st.uid?.hex&&r.port===st.port&&r.session===st.sessionIndex){
    const d=decodeOutputReadback(r,vdd,currentLimit());
    if(d.limited)return d.clipping;
   }
   return null;
  }
  function currentAnalogProposal(){
   if(!isAnalog($('expertOutputMode').value)||outputProposalBusy())return null;
   const vdd=$('psscVdd').valueAsNumber;
   const clipping=proposalClipping(vdd);
   if($('outputClippingMode').value==='on'&&!clipping)return null;
   return suggestAnalogTargets(CAL,{s0:$('psscS0').valueAsNumber,s1:$('psscS1').valueAsNumber,
    vdd,limit:currentLimit(),clipping});
  }
  function renderOutputProposals(){
   const suggestion=currentAnalogProposal(),panel=$('outputAnalogProposal');
   // Explicit calculation/staging modal owns recommendations.
   panel.hidden=true;
   if(suggestion){
    const fmt=v=>Number(v.toFixed(6)).toString()+' V';
    $('outputAnalogProposalText').textContent='Ausgangszielwerte nicht korrekt darstellbar. Vorschlag: S0 '+fmt(suggestion.s0)+
     ' / S1 '+fmt(suggestion.s1)+'. Anpassung an die zulässigen Linearitäts-, Clipping- und Registergrenzen. DSP-Referenz und Druckkalibrierung bleiben unverändert.';
    $('outputAnalogProposalApply').textContent='S0/S1 '+fmt(suggestion.s0)+' / '+fmt(suggestion.s1)+' übernehmen und neu berechnen';
   }
  }
  function renderOutputPreview(){
   syncClippingValidity();
   renderOutputReference();
   refreshOutputReadback();
   renderOutputProposals();
   const mode=$('expertOutputMode').value,limit=currentLimit();
   const proposed=!Number.isInteger(limit)&&['1','2','3','4','5'].includes(mode)?proposedOutputReference():null;
   const shownLimit=Number.isInteger(limit)?limit:proposed?.limit;
   $('psscOutputLimit').value=Number.isInteger(shownLimit)?'±'+shownLimit.toLocaleString('de-CH')+(proposed?' (Vorgabe)':''):'Noch nicht geprüft';
   const label=$('psscScalingSource');
   if(label){
    label.textContent=Number.isInteger(limit)?
     (manualReferenceCurrent()?(manualOutputReference.source==='unchanged-aodo'?'Bestehende AODO-Skalierung unverändert.':'Manuell definierte Ausgangsreferenz. DSP-Koeffizienten bleiben unverändert.'):'DSP-Endwert aus dem aktuellen Abgleich oder dem bestätigten Profil dieses Sensors. ADC_S ist davon unabhängig.'):
     proposed?(proposed.source==='inferred'?'Aus dem bisherigen Ausgang abgeleitete DSP-Referenz: ±':'Standard-DSP-Zielwert: ±')+proposed.limit.toLocaleString('de-CH')+' Digits. Vorschlag, noch kein bestätigter Abgleich. Bei der Vormerkung bestätigen.':'DSP-Endwert unbekannt. Bestätigtes Profil verwenden oder Endwert für den Ausgang manuell definieren.';
   }
   $('psscDspS0').textContent=Number.isInteger(shownLimit)?'−'+shownLimit.toLocaleString('de-CH'):'—';
   $('psscDspS1').textContent=Number.isInteger(shownLimit)?'+'+shownLimit.toLocaleString('de-CH'):'—';
   if(mode==='i2c'){
    const r=outputReadback,words=r&&st.nvmBackupVerified&&st.nvmBackupProof?.uid===r.uid&&st.nvmBackupProof?.port===r.port&&st.nvmBackupProof?.session===r.session&&st.nvmBackupProof?.words===st.nvmBackup?st.nvmBackup:null;
    const range=typeof ELMOS_NVM_RECON!=='undefined'?ELMOS_NVM_RECON.resolveDigitalRange(words,st.uid?.hex,lsGet,currentLimit()):null;
    const panel=$('psscScalingPreview');panel.classList.remove('pending','invalid','warning');
    panel.textContent=range?'I²C-Anzeige: 0–100 % · '+range.min+' bis '+range.max+' Digits · '+(range.kind==='i2c-profile'?'bestätigte DSP-Referenz':range.kind==='i2c-manual'?'gespeicherte Anzeigevorgabe':'Standard-Anzeigevorgabe, kein bestätigter Druckabgleich')+'. Keine Änderung am Sensor.':'I²C: digitale Prozentanzeige; DSP-Referenz nicht bestätigt. Keine Änderung am Sensor.';
    return;
   }
   if(!isAnalog(mode)){
    const panel=$('psscScalingPreview');
    if(['onewire','0','6','7'].includes(mode)){panel.classList.remove('pending','invalid','warning');panel.textContent='Bestehender geschützter Ausgang; keine analoge Zielspannung erforderlich.';}
    return;
   }
   const enabled=$('expertScaleEnable').checked;
   const vdd=$('psscVdd').valueAsNumber;
   const s0=$('psscS0').valueAsNumber,s1=$('psscS1').valueAsNumber;
   const gain=enabled?$('expertScaleGain').valueAsNumber:1;
   const offset=enabled?$('expertScaleOffset').valueAsNumber:0;
   let message='',kind='success';
   const v=x=>x.toFixed(4)+' V';
   if(!Number.isFinite(vdd)||vdd<2.7||vdd>5.5){
    message='Ungültige Versorgung: VDD muss zwischen 2.7 und 5.5 V liegen.';kind='error';
   }else if(!Number.isInteger(limit)||limit<1000||limit>32000){
    message='DSP-Endwert fehlt oder ist ungültig. Bei der Berechnung den DSP-Endwert bestätigen.';kind='error';
   }else if(!Number.isFinite(s0)||!Number.isFinite(s1)||s0<vdd*.1-1e-9||s1>vdd*.9+1e-9||s0>=s1){
    message='Ungültige S0/S1-Ziele: beide müssen aufsteigend zwischen '+v(vdd*.1)+' und '+v(vdd*.9)+' liegen.';kind='error';
   }else if(!Number.isFinite(gain)||!Number.isFinite(offset)){
    message='Ungültiger AODO Gain/Offset: «Ausgang berechnen, prüfen und vormerken» wählen.';kind='error';
   }else{
    // Display exactly the Q3.12-quantised values that the NVM will use.
    const gainCode=enabled?Math.round(gain*4096):4096;
    const offsetCode=enabled?Math.round(offset*4096):0;
    if(enabled&&(gainCode< -32768||gainCode>32767||offsetCode< -32768||offsetCode>32767)){
     message='Gain/Offset sind ausserhalb des 16-Bit-Q3.12-Registerbereichs. Scaling neu berechnen.';kind='error';
    }else{
     const lo=offsetCode*8-gainCode*limit/4096,hi=offsetCode*8+gainCode*limit/4096;
     const lowV=(1+lo/32768)*vdd/2,highV=(1+hi/32768)*vdd/2;
     const valid=lo>=-26214&&hi<=26214&&lo<hi;
     const actual=v(lowV)+' bis '+v(highV);
     if(!enabled){
      message='Ausgangsskalierung AUS: Bei DSP_S ±'+limit+' ergibt sich rechnerisch '+actual+'. Die eingegebenen S0/S1-Zielspannungen wirken nicht. '+
       (valid?'Zum Erreichen von S0/S1 «Ausgang berechnen, prüfen und vormerken» wählen.':
        'Damit wird der lineare 10–90-%-VDD-Bereich überschritten. Lösung: «Scaling berechnen und aktivieren», nicht den Druckabgleich wiederholen.');
      kind=valid?'warning':'error';
     }else if(!valid){
      message='Ausgangsskalierung ausserhalb des linearen Bereichs: Rechnerisch '+actual+', zulässig '+v(vdd*.1)+' bis '+v(vdd*.9)+'. «Ausgang berechnen, prüfen und vormerken» wählen.';
      kind='error';
     }else{
      message='Q3.12-Vorschau (nicht gemessen): S0 ≈ '+v(lowV)+' · S1 ≈ '+v(highV)+'. Ziele: '+v(s0)+' / '+v(s1)+'. Noch nichts am Chip geändert.';
      if(Math.max(Math.abs(lowV-s0),Math.abs(highV-s1))>0.025){
       message+=' Die aktuellen Gain/Offset-Werte passen nicht zu den Zielspannungen. Scaling neu berechnen.';
       kind='warning';
      }
     }
    }
   }
   const panel=$('psscScalingPreview');
   if(!outputCheckCurrent())renderPendingOutput();
   else{
    panel.textContent=message;
    panel.classList.remove('pending');
    panel.classList.toggle('invalid',kind==='error');
    panel.classList.toggle('warning',kind==='warning');
   }
   // Keep the real diagnostic for validation independently of the visual state.
   return {kind,message};
  }
  function calculateAnalogScaling(){
   if(!isAnalog($('expertOutputMode').value))throw Error('S0/S1 in Volt nur für Analog Ratiometric verfügbar');
   for(const id of ['psscVdd','psscS0','psscS1'])if($(id).value.trim()==='')throw Error('Bitte S0, S1 und VDD vollständig eingeben');
   const limit=currentLimit();
   if(!Number.isInteger(limit))throw Error('DSP-Endwert fehlt. Bestätigtes Profil verwenden oder DSP-Referenz für den Ausgang manuell definieren.');
   const retained=manualReferenceCurrent()&&manualOutputReference.source==='unchanged-aodo'?unchangedAnalogFit(limit):null;
   const result=retained||CAL.analogScaling(Number($('psscS0').value),Number($('psscS1').value),Number($('psscVdd').value),limit);
   $('expertScaleEnable').checked=true;
   $('expertScaleGain').value=String(result.gain);$('expertScaleOffset').value=String(result.offset);
   manualScaling=false;renderOutputPreview();return result;
  }
  // A reconstructed endpoint is not a measured calibration endpoint.
  // Silently reuse it ONLY to preserve the existing, verified AODO mapping.
  // Any different mapping still needs a confirmed DSP reference.
  function unchangedAnalogFit(limit){
   if(!Number.isInteger(limit)||limit<1000||limit>32000||!st.chip||!st.port||!st.uid?.hex||st.sensorLost||st.closing||st.calStaged)return null;
   const r=outputReadback,words=st.nvmBackup,proof=st.nvmBackupProof;
   if(!r||r.uid!==st.uid.hex||r.port!==st.port||r.session!==st.sessionIndex||
      !st.nvmBackupVerified||words?.length!==64||proof?.words!==words||proof.uid!==st.uid.hex||
      proof.port!==st.port||proof.session!==st.sessionIndex||words[0]!==st.uid.ser0||words[1]!==st.uid.ser1)return null;
   const mode=Number($('expertOutputMode').value);
   if(!isAnalog(mode)||((r.en>>>9)&7)!==mode||!(r.en&64)||r.ao!==0x0880||
      ((words[16]>>>9)&7)!==mode||!(words[16]&64)||words[22]!==r.ao||
      words[57]!==r.offsetRaw||words[58]!==r.gainRaw||r.offsetRaw!==0||
      !Number.isInteger(r.gainRaw)||r.gainRaw<=0||r.gainRaw>=0x8000)return null;
   if(manualScaling&&(!$('expertScaleEnable').checked||
      Math.round(Number($('expertScaleGain').value)*4096)!==r.gainRaw||
      Math.round(Number($('expertScaleOffset').value)*4096)!==r.offsetRaw))return null;
   const vdd=$('psscVdd').valueAsNumber,s0=$('psscS0').valueAsNumber,s1=$('psscS1').valueAsNumber;
   try{
    const fit=CAL.analogScaling(s0,s1,vdd,limit);
    const gain=r.gainRaw/4096,offset=0,outputDigits=[-limit*gain,limit*gain];
    const actualVolts=outputDigits.map(d=>vdd/2*(1+d/32768));
    // Allow rounding of the read-back voltages only, not a changed target.
    if(outputDigits.some(d=>Math.abs(d)>26214)||Math.abs(Math.round(fit.gain*4096)-r.gainRaw)>1||
       Math.round(fit.offset*4096)!==r.offsetRaw||actualVolts.some((v,i)=>Math.abs(v-[s0,s1][i])>0.001))return null;
    return {...fit,gain,offset,actualVolts,outputDigits};
   }catch(_){return null;}
  }
  function reuseExistingAnalogReference(){
   if(outputProposalBusy()||st.calStaged||Number.isInteger(currentLimit()))return false;
   const limit=inferredOutputReference(),fit=unchangedAnalogFit(limit);
   if(!fit)return false;
   const vdd=$('psscVdd').valueAsNumber,clipping=proposalClipping(vdd);
   if($('outputClippingMode').value==='on'&&!clipping)return false;
   if(clipping&&(fit.actualVolts[0]<clipping[0]-0.001||fit.actualVolts[1]>clipping[1]+0.001))return false;
   manualOutputReference={uid:st.uid.hex,port:st.port,session:st.sessionIndex,limit,source:'unchanged-aodo'};
   return true;
  }
  // Only open a modal on committed user actions, never during live refresh.
  let outputPopupContext=null;
  function outputPopupChoice(){
   if(outputProposalBusy())return null;
   const mode=$('expertOutputMode').value;
   if(!st.calStaged&&!Number.isInteger(currentLimit())&&['1','2','3','4','5'].includes(mode))return {kind:'reference',...proposedOutputReference()};
   if(!['1','2','3','4','5'].includes(mode))return null;
   const p=currentAnalogProposal();
   return p?{kind:'analog',s0:p.s0,s1:p.s1}:null;
  }
  function outputPopupKey(choice){
   return JSON.stringify([choice,st.uid?.hex,st.sessionIndex,currentLimit(),
    ...['expertOutputMode','psscVdd','psscS0','psscS1','outputClippingMode','outputClipLow','outputClipHigh','expertScaleEnable','expertScaleGain','expertScaleOffset'].map(id=>$(id).value),
    $('expertScaleEnable').checked]);
  }
   function requestOutputPopup(resume=null,editReference=false){
   const dialog=$('outputRiskDialog');
   if(outputProposalBusy()||dialog.open||$('operationProgressDialog')?.open)return false;
   if(!editReference&&resume)reuseExistingAnalogReference();
   const confirmed=currentLimit();
   const choice=editReference&&!st.calStaged&&['1','2','3','4','5'].includes($('expertOutputMode').value)?{kind:'reference',...(Number.isInteger(confirmed)?{limit:confirmed,source:'confirmed'}:proposedOutputReference())}:outputPopupChoice();
   if(!choice)return false;
   outputPopupContext={choice,key:outputPopupKey(choice),port:st.port,resume,editReference};
   const fmt=v=>v.toLocaleString('de-CH'),volt=v=>Number(v.toFixed(6))+' V';
   const title=$('outputRiskTitle'),desc=$('outputRiskDescription'),advice=$('outputRiskAdvice'),apply=$('outputRiskApply'),dismiss=$('outputRiskDismiss');
   apply.hidden=false;dismiss.textContent=choice.kind==='reference'?'Abbrechen':'Nein, bisherige Werte beibehalten';
   $('outputRiskReferenceField').hidden=choice.kind!=='reference';
   const field=$('outputManualDspLimit');field.value=choice.kind==='reference'&&Number.isInteger(choice.limit)?String(choice.limit):'';
   field.setCustomValidity('');
   dialog.classList?.toggle('output-reference-neutral',false);
   if(choice.kind==='reference'){
    title.textContent=editReference?'DSP-Referenz ändern':'DSP-Referenz prüfen';
    desc.textContent=Number.isInteger(choice.limit)?(choice.source==='default'?'Standard-DSP-Zielwert (noch nicht bestätigt): ±':choice.source==='inferred'?'Aus der AODO-Skalierung abgeleitete Referenz: ±':'Aktuelle Referenz: ±')+fmt(choice.limit)+' Digits.':'DSP-Endwert des bestehenden Abgleichs eingeben.';
    advice.textContent='Die bestehende Skalierung kann nicht unverändert übernommen werden oder der DSP-Endwert fehlt. Nur den tatsächlichen DSP-Endwert übernehmen. Die Druckkalibrierung bleibt unverändert.';
    apply.textContent='Übernehmen und neu berechnen';
   }else{
    title.textContent='Ausgangszielwerte nicht darstellbar';
    desc.textContent='Aktuelle Ziele: '+volt(Number($('psscS0').value))+' / '+volt(Number($('psscS1').value))+'.';
    advice.textContent='Vorschlag: '+volt(choice.s0)+' / '+volt(choice.s1)+'. Die Ausgangsskalierung wird neu berechnet; die DSP-Kalibrierung bleibt unverändert.';
    apply.textContent='Ja, Vorschlag übernehmen';
   }
   dialog.showModal();return true;
  }
  function applyOutputReference(candidate){
   if(outputProposalBusy()||st.calStaged||!Number.isInteger(candidate)||candidate<1000||candidate>32000)return false;
   manualOutputReference={uid:st.uid.hex,port:st.port,session:st.sessionIndex,limit:candidate};
   if(isAnalog($('expertOutputMode').value)&&outputReadback){
    const d=decodeOutputReadback(outputReadback,Number($('psscVdd').value),candidate);
    if(d.endpoint){for(const [i,id] of ['psscS0','psscS1'].entries())if(!$(id).value.trim())$(id).value=String(Number(d.endpoint[i].toFixed(5)));}
   }
   outputEdited=true;manualScaling=false;
   invalidateOutputPlan();
   if(isAnalog($('expertOutputMode').value)){
    try{calculateAnalogScaling();show('expertOutputMsg','Ausgangsskalierung neu berechnet. Bitte prüfen und vormerken.','success');}
    catch(error){renderOutputPreview();show('expertOutputMsg',error.message,'error');}
   }else renderOutputPreview();
   return true;
  }
  function finishOutputPopup(accept){
   const dialog=$('outputRiskDialog'),ctx=outputPopupContext;
   const current=!!(ctx&&!outputProposalBusy()&&ctx.port===st.port&&ctx.key===outputPopupKey(ctx.choice));
   if(accept&&current&&ctx.choice.kind==='reference'){
    const field=$('outputManualDspLimit'),value=field.valueAsNumber;
    if(!Number.isInteger(value)||value<1000||value>32000){
     field.setCustomValidity('Ganze Zahl zwischen 1’000 und 32’000 eingeben.');field.reportValidity();return;
    }
    if(!ctx.editReference&&JSON.stringify(outputPopupChoice())!==JSON.stringify(ctx.choice)){outputPopupContext=null;dialog.close();return;}
    outputPopupContext=null;dialog.close();
    if(applyOutputReference(value)&&ctx.resume)ctx.resume();
    return;
   }
   outputPopupContext=null;if(dialog.open)dialog.close();
   if(!current)return;
   if(accept){
    const live=outputPopupChoice();
    if(!live||JSON.stringify(live)!==JSON.stringify(ctx.choice))return;
    if(live.kind==='analog'&&applyAnalogProposal()&&ctx.resume)ctx.resume();
   }
   // Rejecting a conflict leaves the editable values unchanged and never
   // stages an invalid plan. The next deliberate attempt checks again.
  }
  function calculateDigitalScaling(){
   const mode=Number($('expertOutputMode').value),lim=currentLimit(),period=Number($('expertPwmPeriod').value);
   if(!Number.isInteger(lim))throw Error('DSP-Endwert fehlt. Bestätigtes Profil verwenden oder DSP-Referenz für den Ausgang manuell definieren.');
   let gain,offset;
   if(mode===4){if(!Number.isInteger(period)||period<2||period>32767)throw Error('PWM-Periode für Vorschlag zwischen 2 und 32’767 wählen');gain=0.32*period/lim;offset=period*0.5/32768;}
   else if(mode===5){gain=11000/lim;offset=14500/32768}
   else throw Error('Scaling nur für Analog Ratiometric, PWM oder FM');
   $('expertScaleEnable').checked=true;$('expertScaleGain').value=String(Number(gain.toFixed(6)));$('expertScaleOffset').value=String(Number(offset.toFixed(6)));
   manualScaling=false;
  }
  function preset(skipPopup=false){
   const clippingError=syncClippingValidity();
   if(clippingError)return;
   if(skipPopup!==true&&requestOutputPopup(()=>preset(true)))return;
   markOutputCheck();
   try{
    const mode=Number($('expertOutputMode').value);
    if(isAnalog(mode)){
     const result=calculateAnalogScaling();invalidateOutputPlan();markOutputCheck();renderOutputPreview();
     show('expertOutputMsg','Scaling: S0 = '+result.actualVolts[0].toFixed(5)+' V, S1 = '+result.actualVolts[1].toFixed(5)+' V. Bitte prüfen und vormerken.','success');return;
    }
    calculateDigitalScaling();invalidateOutputPlan();show('expertOutputMsg','Scaling für '+(mode===4?'PWM':'FM')+' vorgeschlagen. Bitte prüfen und vormerken.','warn');
   }catch(e){show('expertOutputMsg',e.message,'error');if(isAnalog($('expertOutputMode').value)){renderOutputProposals();$('psscScalingPreview').textContent=e.message;$('psscScalingPreview').classList.remove('pending','warning');$('psscScalingPreview').classList.add('invalid')}}
  }
  function stageAodoSdaOutput(){
   try{
    if(!aodoSdaNvmPlan||$('expertOutputMode').value!=='i2c'||!$('aodoSdaPreviewCheck')?.checked)throw Error('SDA (AODO / Pin 14) wählen.');
    const status=aodoSdaNvmStatus(),plan=aodoSdaNvmPlan({direct:!status.ready});markOutputCheck();st.outputOnlyPlan=plan;st.restorePlan=null;st.calImage=plan;st.expertOutputPlan={mode:'i2c',aodoSdaTrial:true};st.nvmDone=false;st.postBootProof=null;st.programmedSnapshot=null;
    $('nvmDiff').textContent=plan.changes.map(c=>'NVM 0x'+hx(c.address)+' ['+c.index+'] 0x'+hx(c.from)+' → 0x'+hx(c.to)).join('\n');
    show('expertOutputMsg','SDA-Pin-14-NVM-Ziel geprüft und vorgemerkt ('+plan.changes.length+' Wörter). '+(plan.qualification==='coldstart-direct'?'RAM-Umlegung nicht geprüft; physischer Test nach Kaltstart. ':'RAM-Umlegung geprüft. ')+''+(plan.conversion?'DSP-Ziel ±'+plan.conversion.from+' → ±'+plan.conversion.to+' Digits; RAM-Prüfung vor NVM. ':'')+'4-ms-Bits/PLC-Downstream unverändert. I²C und One-Wire nach Kaltstart noch nicht nachgewiesen. Weiter zum NVM-Schritt; noch nichts geschrieben.','success');
   }catch(e){show('expertOutputMsg','SDA-NVM nicht vorgemerkt: '+e.message,'warn');}
   renderFlowState();
  }
  function propose(event,skipPopup=false){
   if($('expertOutputMode').value==='i2c'&&$('aodoSdaPreviewCheck')?.checked){stageAodoSdaOutput();return;}
   if($('expertOutputMode').value==='i2c'&&($('aodoSdaPreviewCheck')?.checked||!outputReadback||existingOutputMode(outputReadback.en,outputReadback.spi,outputReadback.storedSpi,st.iface)!=='i2c')){show('expertOutputMsg','I²C-Aktivierung bzw. AODO-SDA-Umlegung zuerst separat im RAM testen. Keine permanente Kommunikationsänderung vorgemerkt.','warn');return;}
   const clippingError=syncClippingValidity();
   if(clippingError)return;
   if(!skipPopup&&requestOutputPopup(()=>propose(event)))return;
   markOutputCheck();
   try{
    // One normal action always calculates the requested output. Only the
    // expert mode may deliberately preserve manually configured Gain/Offset.
    const mode=$('expertOutputMode').value,automatic=!$('expertMode').checked||!manualScaling;
    if(automatic&&isAnalog(mode))calculateAnalogScaling();
    else if(automatic&&['4','5'].includes(mode))calculateDigitalScaling();
   const values=outputValues();
   if(isAnalog(values.mode)){
    const diagnostic=renderOutputPreview();
    if(diagnostic?.kind==='error')throw Error(diagnostic.message);
   }
    if(values.mode==='i2c'){
     const r=outputReadback;
     if(!r||r.uid!==st.uid?.hex||r.port!==st.port||r.session!==st.sessionIndex||existingOutputMode(r.en,r.spi,r.storedSpi,st.iface)!=='i2c')throw Error('I²C-Konfiguration nicht aktuell bestätigt. Ausgang erneut öffnen.');
     if(st.calImage===st.outputOnlyPlan)st.calImage=null;
     st.outputOnlyPlan=null;st.expertOutputPlan=verificationComplete()?{mode:'i2c'}:null;
     show('expertOutputMsg','I²C und bestehender AODO bleiben unverändert. Keine separate Ausgangsänderung erforderlich.','success');renderFlowState();return;
    }
    if(['0','6','7'].includes(values.mode))throw Error('Dieser bestehende AODO-Modus ist schreibgeschützt. Keine Änderung vorgemerkt.');
    if(values.mode==='keep'){
     if(st.outputOnlyPlan&&st.calImage===st.outputOnlyPlan)st.calImage=null;
     st.outputOnlyPlan=null;st.expertOutputPlan=null;
     show('expertOutputMsg','Ausgangskonfiguration bleibt unverändert.','success');return
    }
    if(values.mode==='onewire'){
     if(!st.nvmBackupVerified||!st.nvmBackup||!st.uid)
      throw Error('One Wire only: Erst vollständiges Original-NVM lesen und Chip-UID bestätigen. Es werden keine Bootregister geändert.');
     const chk=CAL.oneWireOnlyStatus(st.nvmBackup);
     if(!chk.ok)throw Error('One Wire only: '+chk.errors.join('; ')+'. Umstellung der geschützten Kommunikationsregister ist gesperrt.');
     st.outputOnlyPlan=null;st.restorePlan=null;st.calImage=null;
     if(verificationComplete()){
      st.expertOutputPlan={mode:'onewire'};
      show('expertOutputMsg','One Wire only ist im NVM bereits dauerhaft aktiv. Bei der späteren Kalibrier-NVM-Programmierung bleiben sämtliche Ausgangs- und Kommunikationsregister unverändert.','success');
     }else{
      st.expertOutputPlan=null;
      show('expertOutputMsg','One Wire only ist bereits dauerhaft aktiv und wurde aus dem Original-NVM bestätigt. Keine separate NVM-Änderung nötig.','success');
     }
     renderFlowState();return;
    }
    const limit=currentLimit();
    if(!Number.isInteger(limit)||limit<1000||limit>32000)throw Error('DSP-Zielbereich für diesen Sensor zuerst korrekt einstellen');
    const normalCalibration=verificationComplete();
    if(!normalCalibration&&(!st.nvmBackupVerified||!st.nvmBackup||!st.uid))throw Error('Für Ausgangsänderungen an bereits kalibrierten Sensoren zuerst die aktuelle 64-Wort-NVM-Sicherung mit bestätigter UID lesen');
    const before=st.nvmBackupVerified&&st.nvmBackup?st.nvmBackup:Array(64).fill(0);
    if(((before[16]>>>9)&7)===7&&['1','2','3','4','5'].includes(values.mode)){
     if(normalCalibration||!aodoSdaNvmPlan)throw Error('SDA-Rückumstellung separat über «Nur Ausgang ändern» durchführen.');
     const analogTarget=isAnalog(values.mode)?{s0:Number($('psscS0').value),s1:Number($('psscS1').value),vdd:Number($('psscVdd').value)}:null;
     const plan=aodoSdaNvmPlan({returnConfig:{settings:values,limit,analogTarget}});
     st.outputOnlyPlan=plan;st.restorePlan=null;st.calImage=plan;st.expertOutputPlan={...values,aodoSdaTrial:true};st.nvmDone=false;st.postBootProof=null;st.programmedSnapshot=null;
     $('nvmDiff').textContent=plan.changes.map(c=>'NVM 0x'+hx(c.address)+' ['+c.index+'] 0x'+hx(c.from)+' → 0x'+hx(c.to)).join('\n');
     show('expertOutputMsg','SDA-Rückumstellung geprüft und vorgemerkt ('+plan.changes.length+' Wörter). Ursprüngliche Start-/Pin-Konfiguration und gewählte Ausgangswerte; Druckpolynom aus dem Original, Temperaturkalibrierung unverändert. Weiter zum NVM-Schritt. Noch nichts geschrieben.','success');
     renderFlowState();return;
    }
    const after=CAL.prepareOutputConfig(before,values,limit,{interfaceMode:st.iface});
    if(!normalCalibration){
     after[63]=CAL.crc16(after);
     const changes=after.map((v,i)=>v!==before[i]?{index:i,address:i*2,from:before[i],to:v}:null).filter(Boolean);
     if(!changes.length)throw Error('Ausgang ist bereits entsprechend konfiguriert');
     if(changes.some(c=>![16,22,57,58,59,60,63,...(values.timedOneWire?[17,18]:[])].includes(c.index)))throw Error('Nicht erlaubtes Ausgangsregister im Änderungsplan');
     const plan={uid:st.uid.hex,outputOnly:true,limit,before:before.slice(),after,changes};
     st.outputOnlyPlan=plan;st.restorePlan=null;st.calImage=plan;
     // A newly staged output change is not the previous completed write.
     // Keep the verified original NVM and all hardware/write safety gates intact.
     st.nvmDone=false;st.postBootProof=null;st.programmedSnapshot=null;
     st.expertOutputPlan=values;
     $('nvmDiff').textContent=changes.map(({index,address,from,to})=>{
      const prefix=values.timedOneWire&&index===17?'One-Wire dauerhaft → nur beim Sensorstart · ':
       values.timedOneWire&&index===18?'One-Wire-Startfenster → 4 ms · ':'';
      return prefix+'NVM 0x'+hx(address)+' ['+index+'] 0x'+hx(from)+' → 0x'+hx(to);
     }).join('\n');
     const bridgeRecovered=st.adapterKind==='bridge'&&!st.bridgeUserNvm&&
      (st.psscRamRecovery||(st.regs[0x06]===0x6C04&&before[17]!==0x6C04));
     show('expertOutputMsg',bridgeRecovered?
      'Ausgangsänderung rechnerisch vorbereitet ('+changes.length+' NVM-Wörter), aber derzeit NICHT schreibbar: '+
      (st.bridgeBoard||'DIY-Bridge')+' erlaubt bei temporärer One-Wire-RAM-Recovery keine AODO-NVM-Programmierung. '+
      'Kalibrierung und Original-NVM bleiben unverändert. Kein neuer Druckabgleich erforderlich, aber eine geeignete und geprüfte Adapter-/Firmware-Schreibfreigabe ist nötig.':
      'Ausgangsänderung geprüft und vorgemerkt: '+changes.length+' NVM-Wörter. Noch nichts am Sensor geändert.',bridgeRecovered?'warn':'success')
    }else{
     st.outputOnlyPlan=null;st.restorePlan=null;st.calImage=null;st.expertOutputPlan=values;
     show('expertOutputMsg','Ausgangseinstellung geprüft und in den normalen finalen Kalibrier-NVM-Plan vorgemerkt. Noch nichts am Sensor geändert.','success')
    }
   }catch(e){st.outputOnlyPlan=null;st.expertOutputPlan=null;if(st.calImage?.outputOnly)st.calImage=null;show('expertOutputMsg','Ausgang nicht vorgemerkt: '+e.message,'error')}
   renderFlowState()
  }
  // Recovery restores only a previously approved, deterministic proposal.
  // No register writes, communication mode changes or risk-popup approvals.
  function recoveryOutputTarget(){
   if(outputProposalBusy()||!verificationComplete()||!st.nvmBackupVerified||st.nvmBackup?.length!==64)return null;
   const mode=$('expertOutputMode').value;
   if(!outputCheckCurrent()||!$('expertOutputMsg').classList.contains('success'))return null;
   const plan=mode==='keep'?{mode:'keep'}:st.expertOutputPlan;
   if(!plan||String(plan.mode)!==mode||plan.timedOneWire===true)return null;
   const target=CAL.prepareOutputConfig(st.nvmBackup,plan,currentLimit(),{interfaceMode:st.iface});
   return target;
  }
  function restoreRecoveryOutputTarget(expected){
   if(outputProposalBusy()||!verificationComplete()||!st.nvmBackupVerified||st.nvmBackup?.length!==64)throw Error('Ausgang: DSP oder Original-NVM nicht bestätigt.');
   const values=outputValues(),mode=values.mode,limit=currentLimit();
   if(values.timedOneWire===true)throw Error('One-Wire-Startfenster muss erneut ausdrücklich bestätigt werden.');
   if(syncClippingValidity())throw Error('Clipping-Grenzen erneut prüfen.');
   if(isAnalog(mode)&&renderOutputPreview()?.kind!=='success')throw Error('Gespeicherte Analogskalierung passt nicht zu den Zielspannungen.');
   const plan=['keep','onewire','i2c'].includes(mode)?{mode}:values;
   const target=CAL.prepareOutputConfig(st.nvmBackup,plan,limit,{interfaceMode:st.iface});
   if(!Array.isArray(expected)||expected.length!==64||!target.every((v,i)=>v===expected[i]))throw Error('Ausgangsänderung weicht vom gespeicherten Vorschlag ab.');
   markOutputCheck();
   st.expertOutputPlan=mode==='keep'?null:plan;st.outputOnlyPlan=null;st.restorePlan=null;st.calImage=null;
   renderOutputPreview();
   show('expertOutputMsg','Gespeicherter Ausgang neu berechnet, geprüft und vorgemerkt. Noch nichts am Sensor geändert.','success');
   renderFlowState();
   return true;
  }
  function outputReady(){
   return !!(st.outputOnlyPlan&&st.calImage===st.outputOnlyPlan&&st.nvmBackupVerified&&st.nvmBackup&&st.uid&&
    st.outputOnlyPlan.uid===st.uid.hex&&st.outputOnlyPlan.before.every((v,i)=>v===st.nvmBackup[i]))
  }
  function restoreReady(){
   return !!($('expertMode').checked&&st.restorePlan&&st.nvmBackupVerified&&st.nvmBackup&&st.uid&&st.restorePlan.uid===st.uid.hex&&
    st.restorePlan.before.every((v,i)=>v===st.nvmBackup[i]))
  }
  function prepareRestore(){
   try{
    if(!st.uid||!st.nvmBackupVerified||!st.nvmBackup)throw Error('Zuerst den aktuellen Chip vollständig auslesen und sichern');
    const backups=forChip(),selection=$('expertBackupSelect').value,chosen=selection===''?backups.find(x=>!st.nvmBackup||x.words.some((v,i)=>v!==st.nvmBackup[i])):backups[Number(selection)];
    if(!chosen||!valid(chosen)||chosen.uid!==st.uid.hex)throw Error('Kein gültiges Backup dieser UID');
    const before=st.nvmBackup;
    for(let i=0;i<28;i++)if(before[i]!==chosen.words[i])throw Error('Factory-/Boot-Einstellung 0x'+hx(i*2)+' weicht ab – Wiederherstellung gesperrt');
    const after=before.slice();for(let i=28;i<63;i++)after[i]=chosen.words[i];
    after[63]=CAL.crc16(after);
    if(after[63]!==chosen.words[63])throw Error('CRC stimmt nach Wiederherstellung nicht überein');
    const changes=after.map((v,i)=>v!==before[i]?{index:i,address:i*2,from:before[i],to:v}:null).filter(Boolean);
    if(!changes.length)throw Error('Dieses Backup ist bereits auf dem Chip vorhanden');
    const plan={uid:st.uid.hex,restore:true,before:before.slice(),after,changes,created:chosen.created};
    st.restorePlan=plan;st.outputOnlyPlan=null;st.expertOutputPlan=null;st.calImage=plan;
    $('expertRestoreDiff').textContent=changes.map(x=>'CM 0x'+hx(x.address)+' 0x'+hx(x.from)+' → 0x'+hx(x.to)).join('\n');
    show('expertRestoreMsg',changes.length+' User-NVM-Wörter aus Backup '+new Date(chosen.created).toLocaleString('de-CH')+' zur Wiederherstellung vorgemerkt. Noch nichts geschrieben. Zum NVM-Schritt wechseln, Chip-UID prüfen und die Wiederherstellung starten.','warn')
   }catch(e){st.restorePlan=null;if(st.calImage?.restore)st.calImage=null;show('expertRestoreMsg','Wiederherstellung abgelehnt: '+e.message,'error')}
   renderFlowState()
  }
  async function importFile(){
   try{
    const file=$('expertBackupImport').files?.[0];if(!file) return;
    const entry=JSON.parse(await file.text());if(!valid(entry))throw Error('Datei ist kein gültiges E703.11-Backup mit UID und CRC');
    if(!st.uid||entry.uid!==st.uid.hex)throw Error('Die Datei gehört nicht zur UID des verbundenen Chips');
    const old=all();lsSet('elmos-backups-v2',JSON.stringify([{...entry,source:'Import '+file.name},...old].slice(0,50)));
    renderBackups();show('expertRestoreMsg','Backup für UID '+entry.uid+' importiert. Keine Änderung am Chip.','success')
   }catch(e){show('expertRestoreMsg','Import abgelehnt: '+e.message,'error')}
  }
  function exportCurrent(){
   if(!st.nvmBackupVerified||!st.nvmBackup||!st.uid||st.uid.ser0!==st.nvmBackup[0]||st.uid.ser1!==st.nvmBackup[1]){
    show('expertRestoreMsg','Vor dem Export komplettes NVM und die UID lesen.','error');return
   }
   const created=new Date().toISOString();
   const entry={format:'E70311-CM64-v2',uid:st.uid.hex,created,source:'Manueller Export · '+backupProgrammer(st),programmer:backupProgrammer(st),interface:st.iface||null,words:st.nvmBackup.slice(),version:st.uid.version};
   const stamp=created.replace(/[-:.Z]/g,'').replace('T','_');
   download('ELMOS_NVM_'+stamp+'_'+st.uid.hex+'_'+st.nvmBackup[63].toString(16).toUpperCase().padStart(4,'0')+'.json',JSON.stringify(entry,null,2));
  }
  // Expert switch is contextual: reveal controls in their own tabs, no modal.
  $('expertMode').addEventListener('change',()=>{
   const enabled=$('expertMode').checked;
   $('expertPanel').hidden=!enabled;
   document.querySelectorAll('[data-expert-area]').forEach(section=>{section.hidden=!enabled});
   $('settingsOpen').classList.toggle('is-expert',enabled);
   $('settingsMsg').textContent=enabled?
    'Expertenmodus aktiv: Zusatzfelder befinden sich in den Reitern AFE, Ausgang und EEPROM Viewer. Es werden keine Chipwerte verändert.':
    'Expertenmodus deaktiviert: Die erweiterten Felder sind ausgeblendet; Chipwerte bleiben unverändert.';
   refreshEEPROMViewer();
   if(enabled)renderBackups();
   else {if(st.restorePlan&&st.calImage===st.restorePlan)st.calImage=null;st.restorePlan=null;}
   renderFlowState();
  });
  function applyOutputProfile(cfg,{deferAnalogScaling=false}={}){
   if(!cfg||typeof cfg!=='object')throw Error('Ausgangsprofil fehlt');
   const mode=String(cfg.mode);
   if(!['keep','1','2','3','4','5','onewire','i2c'].includes(mode))throw Error('Nicht erlaubter Ausgangsmodus im Profil');
   if(mode==='i2c'&&(!outputReadback||outputReadback.uid!==st.uid?.hex||outputReadback.port!==st.port||outputReadback.session!==st.sessionIndex||existingOutputMode(outputReadback.en,outputReadback.spi,outputReadback.storedSpi,st.iface)!=='i2c'))throw Error('I²C-Vorlage benötigt eine bestätigte bestehende I²C-Schnittstelle; kein automatischer Schnittstellenwechsel.');
   $('expertOutputMode').value=mode;
   $('outputClippingMode').value=cfg.clipping?.mode||'keep';
   $('outputClipLow').value=cfg.clipping?.low??'';
   $('outputClipHigh').value=cfg.clipping?.high??'';
   $('psscVdd').value=String(cfg.vdd);
   $('psscS0').value=String(cfg.s0);
   $('psscS1').value=String(cfg.s1);
   $('expertPwmPeriod').value=String(cfg.pwmPeriod);
   $('expertScaleEnable').checked=!!cfg.scaleEnabled;
   $('expertScaleGain').value=String(cfg.gain);
   $('expertScaleOffset').value=String(cfg.offset);
   outputEdited=true;modeChoiceEdited=true;
   manualScaling=!isAnalog(mode);
   if(isAnalog(mode)&&!deferAnalogScaling)calculateAnalogScaling();
   renderOutputMode();invalidateOutputPlan();
  }
  function fillClippingDefaults(reset){
   const vdd=$('psscVdd').valueAsNumber;
   const supply=Number.isFinite(vdd)&&vdd>=2.7&&vdd<=5.5?vdd:5;
   for(const [id,ratio] of [['outputClipLow',.05],['outputClipHigh',.95]]){
    const field=$(id);
    if(reset||field.value.trim()==='')field.value=String(Number((supply*ratio).toFixed(5)));
   }
  }
  // Explicit temporary interface test. Selecting I²C never stages an NVM image.
   let aodoSdaPreviewSession=null,aodoSdaTestBusy=false,aodoSdaPostBusy=false;
   // The visible SDA choice is an explicit alias for the existing guarded I2C
   // RAM test. Keep the canonical output mode "i2c" for all downstream guards.
   function normalizeI2cOutputChoice(value){
    return value==='i2c-aodo-test'?{mode:'i2c',routeAodo:true}:value==='i2c-standard-test'||value==='i2c'?{mode:'i2c',routeAodo:false}:{mode:value,routeAodo:null};
   }
   // A deliberate switch from a digital output to analogue needs desired
   // voltages, not reconstructed (or empty) readings from the digital pin.
   function fillMissingAnalogTargets(mode){
    if(!isAnalog(mode))return false;
    const supply=$('psscVdd'),low=$('psscS0'),high=$('psscS1');
    if(!supply||!low||!high)return false;
    if(!supply.value.trim())supply.value='5';
    const vdd=Number(supply.value);
    if(!Number.isFinite(vdd)||vdd<2.7||vdd>5.5)return false;
    let filled=false;
    for(const [field,ratio] of [[low,.1],[high,.9]])if(!field.value.trim()){field.value=String(Number((vdd*ratio).toFixed(5)));filled=true;}
    if(filled&&$('expertScaleEnable'))$('expertScaleEnable').checked=true;
    return filled;
   }
   function syncI2cOutputChoiceLabels(select,routeAodo){
    const standard=select.querySelector('[value="i2c"]'),pin11=select.querySelector('[value="i2c-standard-test"]'),aodo=select.querySelector('[value="i2c-aodo-test"]');
    if(standard)standard.textContent=routeAodo?'SDA (AODO / Pin 14) · I²C':'I²C · digitaler Ausgang';
    if(pin11)pin11.hidden=!routeAodo;
    if(aodo)aodo.hidden=routeAodo;
   }
   function renderAodoSdaPreview(){
    const host=$('aodoSdaTestHost');
    if(!host)return;
    let box=$('aodoSdaPreview');
    if(!box){
     box=document.createElement('div');box.id='aodoSdaPreview';box.className='callout warn';
     const label=document.createElement('label'),check=document.createElement('input');
     check.type='checkbox';check.id='aodoSdaPreviewCheck';
     label.append(check,document.createTextNode(' AODO (Pin 14) als I²C-SDA verwenden'));
     const info=document.createElement('p');info.id='aodoSdaPreviewInfo';info.className='small';info.style.whiteSpace='pre-line';
     const read=document.createElement('button');read.type='button';read.id='aodoSdaReadNvm';read.textContent='Original-NVM lesen';
     const run=document.createElement('button');run.type='button';run.id='aodoSdaRamTest';
     const stage=document.createElement('button');stage.type='button';stage.id='aodoSdaStageNvm';stage.textContent='SDA-NVM-Ziel prüfen und vormerken';
     const boot=document.createElement('button');boot.type='button';boot.id='aodoSdaPostBoot';boot.textContent='SDA-Kaltstart prüfen';
     stage.addEventListener('click',()=>{if(!stage.disabled)stageAodoSdaOutput();});
     boot.addEventListener('click',async()=>{if(boot.disabled||aodoSdaPostBusy||!aodoSdaPostBootCheck)return;aodoSdaPostBusy=true;boot.disabled=true;try{const msg=await aodoSdaPostBootCheck();show('expertOutputMsg',msg,aodoSdaNvmStatus().recoveryActive||msg.includes('abgebrochen')?'warn':'success');}catch(e){show('expertOutputMsg','SDA-Kaltstart: '+e.message,'error');}finally{aodoSdaPostBusy=false;renderAodoSdaPreview();}});
     box.append(label,info,read,run,stage,boot);host.appendChild(box);
     read.addEventListener('click',async()=>{if(read.disabled)return;read.disabled=true;try{await readNvm();}finally{renderAodoSdaPreview();}});
     run.addEventListener('click',async()=>{
      if(run.disabled||aodoSdaTestBusy||!aodoSdaRamTest)return;
      const r=outputReadback,routeAodo=check.checked;
      if(!window.confirm('Nur isolierter Testsensor. SCL Pin 10, SDA zunächst Pin 11 mit geeigneten Pull-ups. Bei AODO-Umlegung muss die bisherige PLC-/Analog-Leitung von Pin 14 getrennt werden. Sensorversorgung während der Umschaltung nicht unterbrechen. Kein NVM-Schreiben. RAM-Test starten?'))return;
      aodoSdaTestBusy=true;run.disabled=true;
      try{const res=await aodoSdaRamTest({uid:r.uid,port:r.port,session:r.session,routeAodo});show('expertOutputMsg',res,'success');}
      catch(e){show('expertOutputMsg','I²C-RAM-Test: '+e.message,'error');}
      finally{aodoSdaTestBusy=false;renderAodoSdaPreview();}
     });
     check.addEventListener('change',()=>{invalidateOutputPlan();renderAodoSdaPreview()});
    }
    const check=$('aodoSdaPreviewCheck'),info=$('aodoSdaPreviewInfo'),r=outputReadback,read=$('aodoSdaReadNvm'),run=$('aodoSdaRamTest');
    const trial=aodoSdaNvmStatus(),stage=$('aodoSdaStageNvm'),boot=$('aodoSdaPostBoot');
    host.hidden=box.hidden=$('expertOutputMode').value!=='i2c';
    const current=!!(r&&st.chip&&r.uid===st.uid?.hex&&r.port===st.port&&r.session===st.sessionIndex);
    const same=!!(current&&aodoSdaPreviewSession&&aodoSdaPreviewSession.uid===r.uid&&aodoSdaPreviewSession.port===r.port&&aodoSdaPreviewSession.session===r.session);
    if(!same||box.hidden)check.checked=!!(current&&!box.hidden&&((r.pads2>>9)&3)===3&&((r.en>>9)&7)===7);
    syncI2cOutputChoiceLabels($('expertOutputMode'),!box.hidden&&check.checked);
    aodoSdaPreviewSession=current?{uid:r.uid,port:r.port,session:r.session}:null;
    const proof=st.nvmBackupProof,words=st.nvmBackup;
    const verified=!!(current&&st.nvmBackupVerified&&proof?.uid===r.uid&&proof.port===r.port&&proof.session===r.session&&proof.words===words&&valid({uid:r.uid,words}));
    const existing=!!(current&&existingOutputMode(r.en,r.spi,r.storedSpi,st.iface)==='i2c');
    const ready=!!(verified&&((words[18]>>12)&3)===0&&(words[19]&0x0800));
    const busy=!!(aodoSdaTestBusy||st.calTask||st.writing||st.nvmWorking);
    const archive=window.ELMOS_ARCHIVE,archiveBusy=!!(archive?.active&&!(current&&archive.current?.type==='output'&&archive.current?.chipUID===st.uid?.hex));
    const workspaceBusy=!!(st.calpoints?.length||st.calStaged||st.calibrationRamWorkspace||st.calImage||st.testLogging||archiveBusy);
    const canTransport=st.mode==='usb'&&st.port?.transport!=='ble'&&(st.iface==='plc'||st.iface==='i2c')&&(st.adapterKind==='ssp3'||st.adapterKind==='bridge'&&st.bridgeI2c&&st.bridgeGenericRam);
    const pinOK=Number.isInteger(r?.pads2)&&((r.pads2>>9)&3)===0&&(!check.checked||((r.pads2>>7)&3)!==3);
    check.disabled=!current||busy;
    read.hidden=verified;read.disabled=!current||busy;
    run.hidden=existing&&st.iface==='i2c'&&!check.checked;
    run.textContent=check.checked?'Optional: I²C + AODO im RAM testen':'I²C im RAM aktivieren und prüfen';
    run.disabled=!ready||!aodoSdaRamTest||busy||workspaceBusy||!canTransport||!pinOK;
    const trialWritten=!box.hidden&&check.checked&&!!trial.record;
    const action=$('expertOutputStage');if(action)action.textContent=check.checked&&!box.hidden?'SDA-NVM-Ziel prüfen und vormerken':'Ausgang berechnen, prüfen und vormerken';
    stage.hidden=true;stage.disabled=true;
    boot.hidden=!trialWritten;boot.disabled=!aodoSdaPostBootCheck||!st.chip||!st.port||busy||aodoSdaPostBusy;
    boot.textContent=trial.recoveryActive?'SDA-Recovery-Zugriff prüfen':'SDA-Kaltstart prüfen';
    if(trialWritten){run.hidden=true;read.hidden=true;}
    const actual=current&&Number.isInteger(r.pads2)?'Ist: Schnittstellenmodus '+(r.spi&3)+', SDA '+['Pin 11','Pin 12','Pin 13','AODO-Kandidat (Pin 14)'][(r.pads2>>9)&3]+'. ':'';
    const target=check.checked?'Ziel: I²C über AODO (Pin 14).':'Ziel: I²C über SDA (Pin 11).';
    if(trialWritten){
     info.textContent=actual+(trial.summary||'SDA-NVM geschrieben, Rücklesung bestätigt.')+' '+(trial.recoveryActive?'Recovery ist temporär. Beim nächsten stromlosen Neustart erneut verbinden. Zur Prüfung «SDA-Recovery-Zugriff prüfen» wählen.':'Nach Wechsel der Verdrahtung erneut verbinden und Kaltstart prüfen.')+' Kein erneutes NVM-Schreiben erforderlich.';
     return;
    }
    info.textContent=actual+target+' '+(!verified?'Original-NVM zuerst vollständig lesen.':!ready?'Gesperrt: Original-NVM benötigt 4-ms-Startfenster und aktivierten PLC-Downstream.':'Original-NVM: 4-ms-Startfenster bestätigt. Noch keine EEPROM-Änderung.')+
     (check.checked?' AODO-Pinbelegung und One-Wire-Nachstart sind nicht nachgewiesen: Datenblatt 25DS0170E.04 S.53/S.59 widersprüchlich. Ohne Umverdrahtung unter Spannung: NVM-Ziel vormerken, NVM schreiben und erst nach erfolgreicher Rücklesung stromlos umverdrahten. RAM-Test optional.':'')+
     (!canTransport&&current?' USB-Programmer mit I²C-Unterstützung erforderlich.':'')+
     (!pinOK&&current?' SDA muss zunächst Pin 11 sein; AODO darf nicht als EOC belegt sein.':'')+
     (workspaceBusy?' Laufenden Abgleich oder Aufzeichnung zuerst abschliessen; danach «Nur Ausgang ändern» öffnen.':'')+
     (check.checked&&!trialWritten?(trial.ready?' RAM-Test bestätigt; nun NVM-Ziel vormerken.':trial.directReady?' Direktes NVM-Ziel kann vorgemerkt werden; Kaltstartprüfung bleibt offen.':trial.directReason?' Voraussetzungen für NVM: '+trial.directReason:''):'')+
     (trial.recoveryActive?' Aktuelle Verbindung über temporäre One-Wire-Recovery; regulärer Start nicht nachgewiesen.':'');
   }
   function renderOutputMode(){
   const mode=$('expertOutputMode').value;
   const clippingEnabled=isAnalog(mode)&&$('outputClippingMode').value==='on';
   $('outputClippingFields').hidden=!isAnalog(mode);
   // Fill missing limits with 5–95 % VDD; do not overwrite profile or manual values on render.
   if(clippingEnabled)fillClippingDefaults(false);
   lastClippingMode=$('outputClippingMode').value;
   $('outputClipLow').disabled=$('outputClipHigh').disabled=!clippingEnabled;
   syncClippingValidity();
   $('expertPwmPeriodField').hidden=mode!=='4';
   $('psscAnalogFields').hidden=!isAnalog(mode);
   $('psscScalingSection').hidden=['onewire','i2c','0','6','7'].includes(mode);
   $('expertScaleEnable').closest('label').hidden=['onewire','i2c','0','6','7'].includes(mode);
   $('expertOutputPreset').disabled=!['1','2','3','4','5'].includes(mode);
   $('expertOutputPreset').hidden=!$('expertMode').checked;
   const hints={i2c:'Digitaler Ausgang. Bestehendes I²C kann unverändert übernommen werden; neue Aktivierung auf normalem SDA zuerst im RAM prüfen. SDA über AODO: direktes NVM-Ziel nach bestätigtem Original-Kaltstart möglich; RAM-Test optional, physischer Test nach Kaltstart.',7:'SDA: bestehender AODO-Modus, schreibgeschützt.',keep:'Bisherigen AODO-Modus und Scaling unverändert lassen.',0:'Disabled (HighZ): AODO ausgeschaltet. Kein nachgewiesener One-Wire-only-Startmodus.',1:'Analog Ratiometric 0..5 V · linear 10–90 % VDD.',2:'Analog Ratiometric 0..5 V · DAC Correction 1.',3:'Analog Ratiometric 0..5 V · DAC Correction 2.',4:'PWM · Periode und positive DSP_AODO-Werte beachten.',5:'FM · positive DSP_AODO-Werte beachten.',6:'ALARM / End of Conversion · Fehler- und Grenzwerte bleiben unverändert.',onewire:'One Wire only: Permanenter PLC-Betrieb übernimmt den AODO-Pin. Diese Wahl ist nur zulässig, wenn plc_en bereits im Original-NVM aktiv ist; Bootregister bleiben geschützt.'};
   $('outputModeHint').textContent=(hints[mode]||'Unbekannter oder nicht freigegebener Modus')+' Nur verifizierte AODO-Werte werden für NVM vorgemerkt.';
   refreshOutputReadOnly();renderOutputPreview();renderAodoSdaPreview();
  }
  $('outputReferenceEdit').addEventListener('click',()=>requestOutputPopup(null,true));
  $('outputManualDspLimit').addEventListener('input',()=>$('outputManualDspLimit').setCustomValidity(''));
  $('expertMode').addEventListener('change',()=>{$('expertOutputPreset').hidden=!$('expertMode').checked;renderOutputReference()});
  $('outputRiskApply').addEventListener('click',()=>finishOutputPopup(true));
  $('outputRiskDismiss').addEventListener('click',()=>finishOutputPopup(false));
  $('outputRiskDialog').addEventListener('cancel',()=>{outputPopupContext=null;});
  function applyAnalogProposal(){
   const suggestion=currentAnalogProposal();
   if(!suggestion)return false;
   $('psscS0').value=String(suggestion.s0);$('psscS1').value=String(suggestion.s1);
   outputEdited=true;manualScaling=false;
   try{
    calculateAnalogScaling();invalidateOutputPlan();
    show('expertOutputMsg','Vorgeschlagene S0/S1 übernommen und Ausgangsskalierung neu berechnet. Bitte prüfen und vormerken. Noch nichts am Sensor geändert.','success');return true;
   }catch(e){invalidateOutputPlan();show('expertOutputMsg',e.message,'error');return false;}
  }
  $('outputAnalogProposalApply').addEventListener('click',applyAnalogProposal);
  // Editing targets and clipping only invalidates the plan; the modal is
  // reserved for explicit calculation, staging or manual reference editing.
  $('outputTimedOneWire')?.addEventListener('change',invalidateOutputPlan);
  $('expertOutputMode').addEventListener('change',()=>{
   const select=$('expertOutputMode'),choice=normalizeI2cOutputChoice(select.value);
   // Canonical mode must be set before invalidating/staging/rendering anything.
   select.value=choice.mode;
   fillMissingAnalogTargets(choice.mode);
   modeChoiceEdited=true;
   manualScaling=false;
   outputEdited=true;
   invalidateOutputPlan();renderOutputMode();
   const check=$('aodoSdaPreviewCheck');
   if(check&&choice.routeAodo!==null){check.checked=choice.routeAodo;renderAodoSdaPreview();}
  });
  $('psscDefaultScaling').addEventListener('click',()=>{
   const vdd=Number($('psscVdd').value);
   if(!Number.isFinite(vdd)||vdd<2.7||vdd>5.5){
    show('expertOutputMsg','Bitte zuerst VDD zwischen 2.7 und 5.5 V eingeben.','error');return;
   }
   outputEdited=true;
   $('psscS0').value=String(Number((vdd*0.1).toFixed(5)));
   $('psscS1').value=String(Number((vdd*0.9).toFixed(5)));
   manualScaling=false;
   invalidateOutputPlan();renderOutputPreview();
  });
  for(const id of ['psscVdd','psscS0','psscS1']){
   $(id).addEventListener('input',()=>{
    outputEdited=true;manualScaling=false;
    invalidateOutputPlan();renderOutputPreview();
   });
  }
  $('expertScaleEnable').addEventListener('change',()=>{outputEdited=true;manualScaling=true;renderOutputPreview();invalidateOutputPlan()});
  for(const id of ['expertScaleGain','expertScaleOffset'])$(id).addEventListener('change',()=>{outputEdited=true;manualScaling=true;renderOutputPreview();invalidateOutputPlan()});
  $('outputClippingMode').addEventListener('input',()=>{
   const next=$('outputClippingMode').value,r=outputReadback;
   const activeReadback=!!(r&&st.chip&&r.uid===st.uid?.hex&&r.port===st.port&&r.session===st.sessionIndex&&(r.en&128));
   if(next==='on'&&lastClippingMode!=='on'&&isAnalog($('expertOutputMode').value)&&
      (lastClippingMode==='off'||!activeReadback))fillClippingDefaults(true);
   outputEdited=true;renderOutputMode();invalidateOutputPlan();
  });
  for(const id of ['outputClipLow','outputClipHigh'])
   $(id).addEventListener('input',()=>{outputEdited=true;renderOutputMode();invalidateOutputPlan()});
  $('expertPwmPeriod').addEventListener('change',invalidateOutputPlan);
  renderOutputMode();
  $('expertBackupSelect').addEventListener('change',()=>{
   if(st.restorePlan){
    if(st.calImage===st.restorePlan)st.calImage=null;
    st.restorePlan=null;show('expertRestoreMsg','Backup-Auswahl geändert. Vor einer Wiederherstellung den neuen Stand erneut vergleichen.','warn');renderFlowState()
   }
  });
  $('expertIdentify').addEventListener('click',()=>withProgress('Chip-UID wird gelesen',identify).catch(e=>show('expertUidStatus',e.message,'error')));
  $('expertNvmRead').addEventListener('click',readNvm);

  // Comparison snapshots deliberately outlive port/session changes. Never restore or write them.
  function initSensorComparison(){
   const host=$('eepromRead')?.parentElement;if(!host)return;
   const el=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e};
   const button=(txt,fn,cls)=>{const e=el('button',txt,cls);e.type='button';e.addEventListener('click',fn);return e};
   const isWord=v=>Number.isInteger(v)&&v>=0&&v<=65535;
   const hex=v=>'0x'+hx(v);
   const slots=[null,null,null];let count=2,busy=false,exportSections=[];const fileErrors=[null,null,null];
   const dialog=el('section');dialog.id='sensorCompareDialog';dialog.hidden=true;dialog.setAttribute('aria-labelledby','sensorCompareTitle');
   const style=el('style');style.textContent='html.sensor-compare-active .content,html.sensor-compare-active #guidedWorkspace,html.sensor-compare-active #compactWorkspace,html.sensor-compare-active #guidedNvmWorkspace,html.sensor-compare-active #archiveWorkspace{display:none!important}html.sensor-compare-active body{overflow:auto!important}#sensorCompareDialog{width:100%;max-width:1500px;margin:16px auto;padding:20px;border:1px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink)}#sensorCompareDialog .sc-id{display:inline-block;font-size:12px;font-weight:600;color:var(--muted);margin-left:8px}#sensorCompareDialog .sc-export{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}#scPrintReport{display:none}@media print{html body.sc-print{overflow:visible!important;height:auto!important}body.sc-print>*:not(#scPrintReport){display:none!important}body.sc-print #scPrintReport{display:block!important;color:#182a39;background:#fff;font:10pt Arial,sans-serif}#scPrintReport .sc-print-header{display:flex;justify-content:space-between;align-items:flex-start;gap:16pt;border-bottom:1px solid #c8d4df;margin-bottom:12pt;padding-bottom:6pt}#scPrintReport .sc-print-header>div{flex:1;min-width:0}#scPrintReport .sc-print-logo{display:block;width:auto;height:auto;max-width:32%;object-fit:contain;flex:0 1 auto;margin-left:auto}#scPrintReport h1{font-size:19pt;margin:0 0 5pt}#scPrintReport h2{font-size:13pt;margin-top:14pt}#scPrintReport table{width:100%;border-collapse:collapse;table-layout:fixed;margin-bottom:12pt}#scPrintReport th,#scPrintReport td{border:1px solid #c8d4df;padding:4pt;text-align:left;overflow-wrap:anywhere}#scPrintReport thead{display:table-header-group}#scPrintReport tr{break-inside:avoid}#scPrintReport th{background:#e8eff5}#scPrintReport .sc-diff{background:#fff0b4;font-weight:bold;print-color-adjust:exact;-webkit-print-color-adjust:exact}#scPrintReport .sc-group{background:#e8eff5;font-weight:bold;print-color-adjust:exact;-webkit-print-color-adjust:exact}}.sc-head,.sc-tools,.sc-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.sc-head{justify-content:space-between}.sc-head h2{margin:0}.sc-slots{display:grid;grid-template-columns:repeat(var(--sc-count),minmax(0,1fr));gap:10px;margin:12px 0}.sc-slot{border:1px solid var(--line);border-radius:9px;padding:12px;min-width:0}.sc-slot h3{margin:0 0 8px}.sc-slot p{overflow-wrap:anywhere;margin:8px 0;white-space:pre-line}.sc-slot .sc-actions{align-items:stretch}.sc-slot .sc-actions button{font-size:12px}.sc-scroll{overflow:auto;border:1px solid var(--line);border-radius:8px;margin:9px 0 16px}.sc-table{table-layout:fixed;min-width:520px;width:100%}.sc-table th:first-child{width:34%}.sc-table td{overflow-wrap:anywhere}.sc-section th{background:var(--panel-subtle,var(--paper));font-weight:750}.sc-raw{max-height:54vh}.sc-raw thead th{position:sticky;top:0;background:var(--paper);z-index:1}.sc-missing{color:var(--muted)}#sensorCompareDialog .sc-error{color:var(--red,#a1313f)}#sensorCompareDialog .sc-file-error{padding:10px 12px;border:1px solid currentColor;border-radius:7px;margin:10px 0 4px;line-height:1.45;font-size:13px;overflow-wrap:anywhere}#sensorCompareDialog .sc-file-error strong{display:block;margin-bottom:3px}@media(max-width:700px){#sensorCompareDialog{padding:12px}.sc-slots{grid-template-columns:1fr}}';
   style.textContent+='#sensorCompareDialog .sc-search[hidden]{display:none!important}#sensorCompareDialog .sc-search-filters{display:grid;grid-template-columns:minmax(180px,230px) minmax(200px,320px) minmax(150px,210px) minmax(150px,190px);gap:8px;align-items:center;max-width:974px;margin:8px 0}#sensorCompareDialog .sc-search-filters>input,#sensorCompareDialog .sc-search-filters>select{width:100%;min-width:0;max-width:100%;margin:0;height:36px;min-height:36px;padding:6px 9px;font-size:13px;box-sizing:border-box}#sensorCompareDialog .sc-search .sc-actions>button{min-height:34px;padding:6px 11px;font-size:12px}#sensorCompareDialog .sc-search .sc-scroll{margin-bottom:8px}@media(max-width:1050px){#sensorCompareDialog .sc-search-filters{grid-template-columns:repeat(2,minmax(0,1fr));max-width:650px}}@media(max-width:540px){#sensorCompareDialog .sc-search-filters{grid-template-columns:minmax(0,1fr);max-width:100%}}';
   style.textContent+='#sensorCompareDialog .sc-loaded-label{display:inline-block;border:1px solid currentColor;border-radius:5px;padding:2px 6px;margin-left:8px;color:var(--green,#23754d);font-size:11px;font-weight:700;vertical-align:middle}#sensorCompareDialog .sc-search-feedback{padding:7px 10px;border:1px solid var(--line);border-radius:7px;margin:8px 0;font-size:13px}#sensorCompareDialog .sc-search-feedback[data-state="success"]{border-color:var(--green,#23754d);color:var(--green,#23754d)}#sensorCompareDialog .sc-search-feedback[data-state="error"]{border-color:var(--red,#a1313f);color:var(--red,#a1313f)}';
   dialog.append(style);
   const head=el('div',undefined,'sc-head'),title=el('h2','Sensoren vergleichen');title.id='sensorCompareTitle';
   function leave(){if(busy)return false;if(searchScanning){++searchRun;searchScanning=false;renderSearch();}dialog.hidden=true;document.documentElement.classList.remove('sensor-compare-active');window.scrollTo(0,0);return true;}
   const close=button('Zurück zum EEPROM Viewer',leave);
   const home=button('Home',()=>{if(leave())window.ELMOS_HOME_NAVIGATION?.requestHome?.()},'guided-home-top');
   const setHomeLabel=b=>{b.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg><span>Home</span>';b.title='Zur Aufgabenauswahl';b.setAttribute('aria-label','Home');};setHomeLabel(home);
   head.append(title,close,home);dialog.append(head,el('p','Zwei Sensoren direkt vergleichen, optional einen dritten hinzufügen. Daten bleiben beim Sensorwechsel und beim Verlassen dieser Ansicht erhalten (bis zum Neuladen der App). Keine NVM-Programmierung oder Übernahme von Einstellungen.','muted small'));
   const slotArea=el('div',undefined,'sc-slots'),tools=el('div',undefined,'sc-tools'),status=el('p','', 'callout');
   status.setAttribute('role','status');status.setAttribute('aria-live','polite');
   const only=el('input');only.type='checkbox';const filter=el('label');filter.append(only,document.createTextNode(' Nur Unterschiede anzeigen'));only.addEventListener('change',renderTables);
   const add=button('+ Sensor 3',()=>{count=3;render()});
   const remove=button('Sensor 3 ausblenden',()=>{count=2;render()});
   const clear=button('Vergleich leeren',()=>{if(window.confirm('Alle geladenen Vergleichsdaten entfernen?')){slots.fill(null);fileErrors.fill(null);setSearchFeedback();status.textContent='Vergleich geleert.';render()}});
   const csv=button('CSV',()=>exportReport('csv')),excel=button('Excel (.xlsx)',()=>exportReport('xlsx')),pdf=button('PDF / Drucken',()=>exportReport('pdf'));
   const exports=el('div',undefined,'sc-export');exports.append(csv,excel,pdf);
   tools.append(add,remove,filter,clear,exports);const tables=el('div');dialog.append(slotArea,tools,status,tables);document.querySelector('.wrap').append(dialog);
   function openPage(origin='viewer'){
    if(busy||st.writing||st.nvmWorking||st.calTask)return false;
    close.classList.toggle('guided-home-top',origin==='home');
    if(origin==='home')setHomeLabel(close);else{close.textContent='Zurück zum EEPROM Viewer';close.removeAttribute('title');close.removeAttribute('aria-label');}
    home.hidden=origin==='home';
    dialog.hidden=false;document.documentElement.classList.add('sensor-compare-active');render();window.scrollTo(0,0);return true;
   }
   const open=button('Sensoren vergleichen',()=>openPage());host.append(open);
   window.ELMOS_SENSOR_COMPARE={open:openPage};
   document.addEventListener('click',event=>{
    if(dialog.hidden||!event.target.closest?.('#guidedHomeTop,#guidedLaunchTop,#archiveOpen,#verificationOpen'))return;
    if(!leave()){event.preventDefault();event.stopImmediatePropagation();}
   },true);

   // Independent, read-only search. Never change the configured archive directory.
   const searchPanel=el('section',undefined,'sc-slot sc-search');searchPanel.hidden=true;
   const searchTitle=el('h3','Kalibrationsdateien suchen'),searchInfo=el('p','Archivordner oder anderen lokalen Ordner durchsuchen.','muted small');
   const searchControls=el('div',undefined,'sc-actions'),searchFilters=el('div',undefined,'sc-search-filters'),searchList=el('div'),searchCount=el('p','','muted small');
   const searchFeedback=el('div',undefined,'sc-search-feedback');searchFeedback.hidden=true;searchFeedback.setAttribute('role','status');searchFeedback.setAttribute('aria-live','polite');
   function setSearchFeedback(message='',state='pending'){searchFeedback.textContent=message;searchFeedback.dataset.state=state;searchFeedback.hidden=!message;}
   searchCount.setAttribute('role','status');searchCount.setAttribute('aria-live','polite');
   const searchField=el('select'),searchInput=el('input'),searchType=el('select'),searchTarget=el('select');
   const option=(select,value,label)=>{const o=el('option',label);o.value=value;select.append(o)};
   for(const [v,l] of [['all','Alle Metadaten'],['userId','Sensor-ID / User-ID (exakt)'],['chipUid','Chip-UID (exakt)'],['protocolId','UUID / Protokoll-ID (exakt)'],['dut','DUT- / Sensornummer (exakt)'],['name','Name / Produkt / Dateiname'],['tags','Tags'],['addresses','Adresse / Tag-Adresse'],['date','Datum'],['operator','Prüfer'],['version','Softwareversion']])option(searchField,v,l);
   searchField.setAttribute('aria-label','Suchfeld');searchInput.type='search';searchInput.placeholder='Suchbegriff';searchInput.setAttribute('aria-label','Suchbegriff');
   searchType.setAttribute('aria-label','Dateityp');option(searchType,'all','Alle Dateitypen');
   searchTarget.setAttribute('aria-label','Ziel-Vergleichsplatz');
   let searchRows=[],searchDir=null,searchRun=0,searchScanning=false,searchSkipped=0,searchPage=0;
   const archiveSearch=button('Archivordner',()=>void scanSearch(window.ELMOS_ARCHIVE?.getComparisonReadFolder?.(),true));
   const folderSearch=button('Ordner wählen',async()=>{try{if(!window.showDirectoryPicker)throw Error('Ordnerzugriff benötigt Chrome oder Edge über HTTPS.');const dir=await window.showDirectoryPicker({id:'elmos-sensor-comparison',mode:'read'});if(!searchPanel.hidden&&!dialog.hidden)await scanSearch(dir,false)}catch(e){if(e.name!=='AbortError')searchInfo.textContent=e.message}});
   const refreshSearch=button('Aktualisieren',()=>void scanSearch(searchDir,false));
   const cancelSearch=button('Abbrechen',()=>{++searchRun;searchScanning=false;searchInfo.textContent='Suche abgebrochen · bisherige Treffer bleiben sichtbar.';renderSearch()});
   function hideSearch(){const wasOpen=!searchPanel.hidden;++searchRun;searchScanning=false;searchPanel.hidden=true;setSearchFeedback();return wasOpen;}
   const closeSearch=button('Suche schliessen',()=>{if(!busy)hideSearch()});
   searchControls.append(archiveSearch,folderSearch,refreshSearch,cancelSearch,closeSearch);
   searchFilters.append(searchField,searchInput,searchType,searchTarget);
   searchPanel.append(searchTitle,searchControls,searchInfo,searchFilters,searchFeedback,searchCount,searchList);
   dialog.insertBefore(searchPanel,tools);
   function searchTargets(i){
    const old=searchTarget.value;searchTarget.replaceChildren();
    for(let j=0;j<count;j++)option(searchTarget,String(j),'In Sensor '+(j+1)+' laden');
    searchTarget.value=i!=null?String(i):Number(old)<count?old:'0';
   }
   function showSearch(i){
    searchPanel.hidden=false;searchTargets(i);renderSearch();
    const dir=window.ELMOS_ARCHIVE?.getComparisonReadFolder?.();
    if(!searchDir&&!searchScanning&&dir)void scanSearch(dir,true);
    else searchInput.focus();
   }
   async function scanSearch(dir,ask){
    if(searchScanning)return;
    if(!dir){searchInfo.textContent='Kein Archivordner hinterlegt. Bitte einen Ordner wählen.';return}
    const run=++searchRun;
    searchScanning=true;searchInfo.textContent='Ordner wird gelesen …';renderSearch();
    try{
     // Request read permission only, from the explicit button gesture.
     if(ask&&dir.requestPermission&&await dir.requestPermission({mode:'read'})!=='granted')throw Error('Lesezugriff nicht erteilt.');
     if(run!==searchRun)return;
     searchDir=dir;searchRows=[];searchSkipped=0;searchPage=0;
     searchType.replaceChildren();option(searchType,'all','Alle Dateitypen');
     let scanned=0;
     async function walk(folder,prefix){
      for await(const [name,handle] of folder.entries()){
       if(run!==searchRun)return;
       const path=prefix?prefix+'/'+name:name;
       if(handle.kind==='directory'){try{await walk(handle,path)}catch(_){searchSkipped++}continue}
       if(handle.kind!=='file'||!/\.(json|hex|xml|log|txt)$/i.test(name))continue;
       try{
        const file=await handle.getFile();if(file.size>30*1024*1024)throw Error('Datei zu gross');
        const raw=await file.text();
        if(run!==searchRun)return;
        const isExternal=/\.(hex|xml)$/i.test(name),data=isExternal?null:JSON.parse(raw);
        const variants=isExternal?parseText(raw,name):parseFile(data);
        if(!variants.length)throw Error('Keine Vergleichsdaten');
        const meta=ELMOS_ARCHIVE_CORE.comparisonFileMeta(data,variants,path,file.lastModified);
        searchRows.push({handle,meta});
       }catch(_){searchSkipped++}
       if(++scanned%25===0){searchInfo.textContent=dir.name+' · '+scanned+' Dateien geprüft …';renderSearch();await new Promise(resolve=>setTimeout(resolve,0))}
      }
     }
     await walk(dir,'');
     if(run!==searchRun)return;
     searchRows.sort((a,b)=>(Date.parse(b.meta.date)||b.meta.modified||0)-(Date.parse(a.meta.date)||a.meta.modified||0)||a.meta.path.localeCompare(b.meta.path));
     searchInfo.textContent=dir.name+' · lokaler Lesezugriff · neueste Stände zuerst';
    }catch(e){if(run===searchRun)searchInfo.textContent='Ordner nicht lesbar: '+e.message}
    finally{if(run===searchRun){searchScanning=false;renderSearch();searchInput.focus()}}
   }
   function renderSearch(){
    const type=searchType.value||'all',kinds=[...new Set(searchRows.map(r=>r.meta.kind))].sort();
    searchType.replaceChildren();option(searchType,'all','Alle Dateitypen');kinds.forEach(k=>option(searchType,k,k));searchType.value=kinds.includes(type)?type:'all';
    const field=searchField.value,term=searchInput.value;
    searchInput.placeholder=field==='userId'?'z. B. 510 oder 0x01FE':field==='chipUid'?'Vollständige Chip-UID':field==='protocolId'?'Vollständige Protokoll-ID':field==='dut'?'Exakte DUT-Nummer':'Suchbegriff';
    const invalid=field==='userId'&&term.trim()&&ELMOS_ARCHIVE_CORE.parseUserId(term)===null;
    searchInput.setAttribute('aria-invalid',String(!!invalid));
    const rows=searchRows.filter(r=>(searchType.value==='all'||r.meta.kind===searchType.value)&&ELMOS_ARCHIVE_CORE.matchesComparisonFile(r.meta,field,term));
    const pageSize=30,maxPage=Math.max(0,Math.ceil(rows.length/pageSize)-1);searchPage=Math.min(searchPage,maxPage);
    searchCount.textContent=(invalid?'Sensor-ID muss 0–65535 oder Hex mit 0x sein. · ':'')+rows.length+' / '+searchRows.length+' vergleichbare Dateien'+(searchSkipped?' · '+searchSkipped+' nicht lesbar oder nicht vergleichbar':'')+(searchScanning?' · Suche läuft …':'');
    archiveSearch.disabled=folderSearch.disabled=searchScanning||busy;refreshSearch.disabled=!searchDir||searchScanning||busy;cancelSearch.hidden=!searchScanning;closeSearch.disabled=busy;
    searchList.replaceChildren();
    if(!rows.length){searchList.append(el('p',searchScanning?'Dateien werden geprüft …':'Keine passenden Dateien gefunden.','muted small'));return}
    const wrap=el('div',undefined,'sc-scroll'),table=el('table',undefined,'eeprom-overview-table'),head=el('thead'),tr=el('tr');
    for(const l of ['Datum / Datei','Sensor-ID','Chip-UID / DUT','Typ / Protokoll-ID','Aktion'])tr.append(el('th',l));
    head.append(tr);table.append(head);const body=el('tbody');
    for(const row of rows.slice(searchPage*pageSize,(searchPage+1)*pageSize)){
     const m=row.meta,line=el('tr'),f=el('td');
     f.append(el('strong',m.date?new Date(m.date).toLocaleString('de-CH'):'Kein Protokolldatum'),el('div',m.path,'small'));
     if(!m.date&&m.modified)f.append(el('small','Datei geändert: '+new Date(m.modified).toLocaleString('de-CH')));
     if(m.name.length)f.append(el('div',m.name.join(' · '),'small'));
     const id=el('td',m.ids.map(n=>n+' / 0x'+hx(n)).join(' · ')||'—');
     const uid=el('td',m.uids.join(' · ')||'—');if(m.dut.length)uid.append(el('div','DUT: '+m.dut.join(' · '),'small'));
     const kind=el('td',m.kind);if(m.protocol.length)kind.append(el('div',m.protocol.join(' · '),'small'));
     if(m.tags.length||m.addresses.length)kind.append(el('div',[...m.tags,...m.addresses].join(' · '),'small'));
     const action=el('td');
     const load=button('Laden',()=>{const i=Number(searchTarget.value);if(busy||searchScanning||i>=count||dialog.hidden||searchPanel.hidden)return;void loadComparisonFile(i,null,row)});
     load.disabled=busy||searchScanning;action.append(load);
     line.append(f,id,uid,kind,action);body.append(line);
    }
    table.append(body);wrap.append(table);searchList.append(wrap);
    if(maxPage){const nav=el('div',undefined,'sc-actions'),prev=button('Zurück',()=>{searchPage--;renderSearch()}),next=button('Weiter',()=>{searchPage++;renderSearch()});prev.disabled=searchPage===0;next.disabled=searchPage===maxPage;nav.append(prev,el('span','Seite '+(searchPage+1)+' / '+(maxPage+1)),next);searchList.append(nav)}
   }
   for(const control of [searchField,searchType])control.addEventListener('change',()=>{searchPage=0;renderSearch()});
   searchInput.addEventListener('input',()=>{searchPage=0;renderSearch()});
   searchTarget.addEventListener('change',renderSearch);
   searchTargets(0);
   const userId=d=>isWord(d?.words?.[30])?String(d.words[30])+' (0x'+hx(d.words[30])+')':null;
   const currentData=()=>slots.slice(0,count).map(v=>v?.variants[v.selected]||null);
   const sensorLabel=(d,i)=>'Sensor '+(i+1)+(userId(d)!==null?' · ID '+userId(d):'');
   function reportData(){
    const d=currentData(),meta=[['Quelle',...d.map((v,i)=>v?slots[i].name:'—')],['Datenstand',...d.map(v=>v?.kind||'—')],['Chip-UID',...d.map(v=>v?.uid||'—')],['Benutzer-ID',...d.map(v=>userId(v)||'—')],['Zeitpunkt',...d.map(v=>v?.at||'—')],['CRC',...d.map(v=>v?.nvm?'CRC8/CRC16 geprüft':'—')]];
    return {headers:['Einstellung',...d.map(sensorLabel),'Abweichung'],meta,sections:exportSections};
   }
   async function exportReport(format){
    if(busy||currentData().filter(Boolean).length<2)return;
    const report=reportData(),filename='ELMOS_Sensorvergleich_'+new Date().toISOString().slice(0,19).replace(/[:T]/g,'-');
    try{
     if(format==='csv')download(filename+'.csv',ELMOS_SENSOR_COMPARE_EXPORT.csv(report),'text/csv;charset=utf-8');
     else if(format==='xlsx')download(filename+'.xlsx',ELMOS_SENSOR_COMPARE_EXPORT.workbook(report),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
     else{busy=true;render();try{await ELMOS_SENSOR_COMPARE_EXPORT.print(report);}finally{busy=false;render();}}
    }catch(e){status.textContent='Export fehlgeschlagen: '+e.message;}
   }
   function checkedNvm(w,uid){
    if(!ELMOS_EEPROM_OVERVIEW.validWords(w))throw Error('Kein vollständiges 64-Wort-NVM.');
    if(CAL.crc16(w)!==w[63]||CAL.crc8(w)!==(w[15]>>>8))throw Error('NVM CRC8 oder CRC16 ungültig.');
    if(uid&&(!/^[0-9a-f]{12}$/i.test(uid)||uid.toUpperCase().slice(4)!==hx(w[1])+hx(w[0])))throw Error('NVM und Chip-UID stimmen nicht überein.');
    return w.slice();
   }
   function ramWords(regs){
    const out={};if(!regs||typeof regs!=='object')return out;
    for(let i=0;i<64;i++){const a=ELMOS_EEPROM_HELP.knownRam(i);if(a===null)continue;
     const key=Object.keys(regs).find(k=>/^(?:0x[0-9a-f]+|\d+)$/i.test(k)&&Number(k)===a);
     if(key!==undefined&&isWord(regs[key]))out[i]=regs[key];
    }return out;
   }
   function parseFile(x){
    if(!x||typeof x!=='object')throw Error('Keine unterstützte Sensordatei.');
    const uid=x.uid?.hex||x.uid||x.chipUID||x.session?.uid||null;
    const at=x.created||x.createdAt||x.exportedAt||x.at||x.endedAt||null;
    const nvm=(w,kind,u=uid)=>({kind,uid:u,at,words:checkedNvm(w,u),nvm:true});
    const ram=(r,kind,u=uid)=>{const words=ramWords(r);if(!Object.keys(words).length)throw Error('Keine dokumentierten RAM-Werte in der Datei.');return {kind,uid:u,at,words,nvm:false}};
    if(x.format==='E70311-CM64-v2')return [nvm(x.words,'EEPROM-Backup')];
    if(x.format==='E70311-CALIBRATION-COMPLETE-v1'){
     const list=[];
     if(x.nvm?.programmed?.words)list.push(nvm(x.nvm.programmed.words,'Kalibrierdatei · programmiertes NVM',x.nvm.programmed.uid||uid));
     if(x.nvm?.original?.words)list.push(nvm(x.nvm.original.words,'Kalibrierdatei · Original-NVM',x.nvm.original.uid||uid));
     const regs=x.finalSnapshot?.ram?.words||x.afe?.after?.words;if(Object.keys(ramWords(regs)).length)list.push(ram(regs,'Kalibrierdatei · RAM'));
     if(list.length)return list;
    }
    if(x.format==='ELMOS-E70311-CONFIG'){
     const cfg=ELMOS_CONFIG.validate(x,CAL);return [{kind:'Config-Vorlage · Sollwerte',uid:null,at,words:{},config:cfg,nvm:false}];
    }
    if(x.schema==='elmos-e70311-full-debug'){
     const list=[];if(x.nvm?.backupVerified&&x.nvm.latestVerifiedBackup)list.push(nvm(x.nvm.latestVerifiedBackup,'Debug-Log · geprüftes NVM'));
     if(Object.keys(ramWords(x.ram?.cachedRegisters)).length)list.push(ram(x.ram.cachedRegisters,'Debug-Log · RAM-Cache (evtl. veraltet)'));
     if(list.length)return list;
    }
    if(x.schema==='elmos-e70311-record'||x.format==='elmos-e70311-record'||(x.type&&x.chipUID&&(x.initial||x.final))){
     const list=[];for(const [key,label] of [['final','Endzustand'],['initial','Startzustand']]){
      const v=x[key];if(v?.nvm?.words)list.push(nvm(v.nvm.words,'Archiv · '+label+' NVM',v.uid||uid));
      if(Object.keys(ramWords(v?.ram?.words)).length)list.push(ram(v.ram.words,'Archiv · '+label+' RAM',v.uid||uid));
     }if(list.length)return list;
    }
    if(x.tool==='ELMOS SSC Recovery'){
     const list=[];if(ELMOS_EEPROM_OVERVIEW.validWords(x.originalNvm))list.push(nvm(x.originalNvm,'Recovery-Log · Original-NVM'));
     if(x.success&&x.activity?.nvmVerified&&ELMOS_EEPROM_OVERVIEW.validWords(x.targetNvm))list.push(nvm(x.targetNvm,'Recovery-Log · Ziel-NVM'));
     if(list.length)return list;
    }
    if(Array.isArray(x.words)&&x.words.length===64)return [nvm(x.words,'NVM-Abbild')];
    if(x.ram?.words||x.ram?.cachedRegisters||x.registers)return [ram(x.ram?.words||x.ram?.cachedRegisters||x.registers,'RAM-/Abgleich-Export (Dateistand)')];
    throw Error('Dateiformat nicht unterstützt oder keine vergleichbaren Sensorwerte vorhanden.');
   }
   function parseText(raw,name){
    if(/\.(hex|xml)$/i.test(name)){
     let words;
     if(/\.hex$/i.test(name))words=raw.trim().split(/\r?\n/).map(l=>l.split('//')[0].trim()).filter(Boolean);
     else{
      if(/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error('XML mit DTD/Entitäten wird nicht unterstützt.');
      const d=new DOMParser().parseFromString(raw,'application/xml'),images=d.querySelectorAll('chipCollection > cfgTable > MultiCfgTableEntry memFile');
      if(d.documentElement.localName!=='globalValues'||d.querySelector('parsererror')||images.length!==1)throw Error('Genau ein Elmos-PSSC-Sensorabbild erforderlich.');
      words=Array.from(images[0].children,e=>e.localName==='hex'?e.textContent.trim():'');
     }
     if(![64,65].includes(words.length)||words.some(w=>!/^(?:0x)?[0-9a-f]{4}$/i.test(w)))throw Error('64 Hex-Wörter und optional Versionskennung erwartet.');
     const w=words.map(v=>parseInt(v,16));if(w.length===65&&(w[64]&0xfff8)!==0x20)throw Error('Kein E703.11-Abbild.');
     return [{kind:'Elmos-PSSC · NVM',uid:w.length===65?hx(w[64])+hx(w[1])+hx(w[0]):null,at:null,words:checkedNvm(w.slice(0,64)),nvm:true}];
    }
    return parseFile(JSON.parse(raw));
   }
   async function live(i){
    if(busy)return;
    if(!st.port||!st.chip||st.mode!=='usb'||st.calTask||st.writing||st.nvmWorking||st.calImage||st.afeWriteActive||st.closing||st.reinitRunning||st.powerCycleRunning){status.textContent='Echten Sensor verbinden und laufende Vorgänge bzw. vorgemerkte Änderungen zuerst abschliessen.';return;}
    busy=true;setSearchFeedback();status.textContent='Sensor '+(i+1)+': NVM wird frisch gelesen und geprüft …';render();
    try{
     const port=st.port,session=st.sessionIndex;
     // Re-identify instead of trusting the previous sensor UID.
     await identify();const uid=st.uid?.hex;
     if(!uid||st.port!==port||st.sessionIndex!==session)throw Error('Sensorverbindung geändert.');
     if(!await readNvm()||!overviewValid()||st.port!==port||st.sessionIndex!==session||st.uid?.hex!==uid)throw Error('Keine bestätigte NVM-Lesung für diesen Sensor.');
     const words=checkedNvm(st.nvmBackup,uid);
     fileErrors[i]=null;slots[i]={name:'Angeschlossener Sensor',variants:[{kind:'Live · NVM-Schnappschuss',uid,at:new Date().toISOString(),words,nvm:true}],selected:0};
     status.textContent='✓ Sensor '+(i+1)+' gespeichert. Zum Wechsel anderen Sensor verbinden und im nächsten Vergleichsplatz lesen. Bisherige Vergleichsplätze bleiben erhalten.';
     if(hideSearch())window.scrollTo(0,0);
    }catch(e){status.textContent='Lesen fehlgeschlagen: '+e.message+' · bisheriger Vergleichsplatz bleibt unverändert.';}
    finally{busy=false;render();}
   }
   async function loadComparisonFile(i,f,row=null){
    if(busy||i<0||i>=count)return;
      const label=row?.meta.path||f?.name||'Datei';
      busy=true;fileErrors[i]=null;status.textContent='Sensor '+(i+1)+': Datei wird geprüft …';
      if(row)setSearchFeedback('Sensor '+(i+1)+': Datei wird geprüft …');else setSearchFeedback();
      render();
      try{
       if(row)f=await row.handle.getFile();
       if(f.size>30*1024*1024)throw Error('Datei zu gross (max. 30 MB).');
       const variants=parseText(await f.text(),f.name);
       if(!Array.isArray(variants)||!variants.length)throw Error('Keine vergleichbaren Sensordaten vorhanden.');
       slots[i]={name:f.name,variants,selected:0};
       status.textContent='✓ Sensor '+(i+1)+': Datei erfolgreich geladen.';
       if(hideSearch())window.scrollTo(0,0);
      }catch(e){
       const detail=e instanceof SyntaxError?'Dateiformat nicht lesbar oder kein unterstütztes JSON-Abbild.':String(e?.message||e);
       fileErrors[i]={name:label,detail};
       status.textContent='Sensor '+(i+1)+': Datei nicht geladen. Bitte eine andere Datei wählen.';
       if(row)setSearchFeedback('Sensor '+(i+1)+': Datei nicht geladen. '+detail+' · Bisherige Daten bleiben erhalten.','error');
      }finally{busy=false;render();}
   }
   function render(){
    slotArea.style.setProperty('--sc-count',String(count));slotArea.replaceChildren();
    add.hidden=count===3;remove.hidden=count===2;for(const b of [close,home,add,remove,clear])b.disabled=busy;
    for(let i=0;i<count;i++){
     const card=el('section',undefined,'sc-slot'),v=slots[i],active=v?.variants[v.selected];const heading=el('h3','Sensor '+(i+1));const id=userId(active);if(id!==null)heading.append(el('span','Benutzer-ID: '+id,'sc-id'));if(active)heading.append(el('span','✓ Geladen','sc-loaded-label'));card.append(heading);
     const actions=el('div',undefined,'sc-actions'),input=el('input');input.type='file';input.accept='.json,.hex,.xml,.log,.txt';input.hidden=true;
     const load=button('Datei laden',()=>input.click()),read=button('Aktuellen Sensor lesen (NVM)',()=>void live(i),'primary');
     const del=button('Entfernen',()=>{slots[i]=null;fileErrors[i]=null;setSearchFeedback();render()});del.disabled=busy||!v;load.disabled=read.disabled=busy;
     input.addEventListener('change',()=>{const f=input.files?.[0];input.value='';if(f)void loadComparisonFile(i,f)});
     const find=button('Datei suchen',()=>showSearch(i));find.disabled=busy;find.hidden=typeof ELMOS_ARCHIVE_CORE?.comparisonFileMeta!=='function';
     actions.append(read,load,find,del,input);card.append(actions);
     if(fileErrors[i]){const err=el('div',undefined,'sc-error sc-file-error');err.setAttribute('role','alert');err.append(el('strong','Datei nicht geladen: '+fileErrors[i].name),el('span','Die Datei enthält keine verwendbaren NVM-/EEPROM-Daten, RAM-Werte oder unterstützte Config-Vorlage. Bitte wähle eine andere Datei.'),el('p',fileErrors[i].detail,'small'),el('small',v?'Die bisherigen Vergleichsdaten bleiben erhalten.':'Geeignet sind z. B. EEPROM-Backups oder Kalibrierdateien.'));card.append(err);}
     if(v?.variants.length>1){const select=el('select');select.setAttribute('aria-label','Datenstand Sensor '+(i+1));v.variants.forEach((a,j)=>{const opt=el('option',a.kind);opt.value=String(j);select.append(opt)});select.value=String(v.selected);select.disabled=busy;select.addEventListener('change',()=>{v.selected=Number(select.value);render()});card.append(select);}
     card.append(el('p',active?v.name+'\n'+active.kind+'\nUID: '+(active.uid||'nicht vorhanden')+(active.at?'\n'+active.at:'')+(active.nvm?'\nCRC8/CRC16 geprüft':''): 'Noch keine Daten geladen.','muted small'));
     slotArea.append(card);
    }renderTables();if(!searchPanel.hidden){searchTargets();renderSearch();}
   }
   function renderTables(){
    tables.replaceChildren();exportSections=[];const data=currentData();
    const loaded=data.filter(Boolean).length;for(const b of [csv,excel,pdf])b.disabled=busy||loaded<2;if(loaded<2){tables.append(el('p','Mindestens zwei Vergleichsplätze laden.','muted'));return;}
    let differences=0,comparable=0;
    function table(title,groups,raw=false){
     const reportSection={title,raw,rows:[]};exportSections.push(reportSection);
     const wrap=el('div',undefined,'sc-scroll'+(raw?' sc-raw':'')),t=el('table',undefined,'eeprom-overview-table sc-table'),head=el('thead'),h=el('tr');
     h.append(el('th',raw?'Wort / Register':'Einstellung'));for(let i=0;i<count;i++)h.append(el('th',sensorLabel(data[i],i)));head.append(h);t.append(head);const body=el('tbody');
     for(const g of groups){const rows=[];if(g.name)reportSection.rows.push({label:g.name,values:[],group:true});for(const row of g.rows){
       const known=row.values.filter(v=>v!==null&&v!==undefined),keys=new Set(known.map(v=>v.key??v.text)),different=keys.size>1;
       if(!raw&&known.length>=2){comparable++;if(different)differences++;}
       reportSection.rows.push({label:row.label,values:row.values.map(v=>v?.text??'—'),diff:different});
       if(only.checked&&!different)continue;
       const tr=el('tr'),th=el('th',row.label);th.scope='row';tr.append(th);
       for(const v of row.values){const td=el('td');if(!v){td.textContent='—';td.className='sc-missing';td.title='Nicht vorhanden';}else{const mark=el('span',v.text,different?'eeprom-overview-value-diff':'');td.append(mark);if(v.raw)td.title=v.raw;}tr.append(td);}rows.push(tr);
      }
      if(rows.length){if(g.name){const line=el('tr',undefined,'sc-section'),th=el('th',g.name);th.colSpan=count+1;line.append(th);body.append(line);}body.append(...rows);}
     }
     if(!body.children.length){const tr=el('tr'),td=el('td','Keine '+(only.checked?'Unterschiede':'Werte')+' in diesem Bereich.');td.colSpan=count+1;tr.append(td);body.append(tr);}
     t.append(body);wrap.append(t);tables.append(el('h3',title),wrap);
    }
    // Existing overview decoder accepts a sparse RAM map; its synthetic baseline
    // is never displayed or compared. Only the actual "active" values are used.
    const decoded=data.map(d=>d&&!d.config?ELMOS_EEPROM_OVERVIEW.summarize(Array(64).fill(0),Object.assign({},d.words),null):null);
    const layout=ELMOS_EEPROM_OVERVIEW.summarize(Array(64).fill(0),null,null);
    const groups=layout.map((g,gi)=>({name:g.name,rows:g.rows.map((row,ri)=>({label:row.label,values:decoded.map(sections=>{const v=sections?.[gi]?.rows[ri]?.active;if(!v)return null;return {...v,key:/koeffizienten/i.test(row.label)?v.raw:v.text};})}))}));
    groups.push({name:'Einzelne DSP-Koeffizienten · Q0.15',rows:Array.from({length:20},(_,j)=>({label:j<16?'S'+j:'T'+(j-16),values:data.map(d=>{const v=d?.words?.[35+j];return isWord(v)?{text:String((v&0x8000?v-65536:v)/32768),key:v,raw:hex(v)}:null})}))});
    table('Sensoreinstellungen im Überblick',groups);
    if(data.some(d=>d?.config)){
     const paths=[['PGA1 (Code)','afe.pga1',w=>isWord(w[28])?w[28]&3:undefined],['PGA2 (Code)','afe.pga2',w=>isWord(w[28])?(w[28]>>>7)&15:undefined],['Offset (Stufen)','afe.offset',w=>{if(!isWord(w[28]))return;const c=(w[28]>>>2)&31;return c<=8?c:c>=17&&c<=24?16-c:undefined;}],['SVDD (Code)','afe.bridgeSupply',w=>isWord(w[27])?w[27]&3:undefined],['Brückenpolarität (Code)','afe.bridgeInvert',w=>isWord(w[28])?(w[28]&0x1000?1:0):undefined],['DSP-Skalierung','output.scaleEnabled',w=>isWord(w[16])?!!(w[16]&64):undefined],['Druck-Polynomgrad','dsp.sOrder'],['Temperatur-Polynomgrad','dsp.tOrder'],['DSP-Zielbereich','dsp.dspLimit'],['Ausgangsmodus (Vorgabe)','output.mode'],['Zielspannung S0','output.s0'],['Zielspannung S1','output.s1'],['VDD-Vorgabe','output.vdd'],['Referenz Min','reference.min'],['Referenz Max','reference.max'],['Einheit','reference.unit']];
     table('Config-Vorgaben / direkt vergleichbare Istwerte',[{rows:paths.map(([label,path,decode])=>({label,values:data.map(d=>{
      if(!d)return null;let v;
      if(d.config){const c=d.config,[a,b]=path.split('.');v=(c[a]||(a==='dsp'?c.calibration:a==='reference'?c.calibration?.reference:null))?.[b];}
      else if(decode)v=decode(d.words);
      return v===undefined?null:{text:String(v),key:String(v),raw:d.config?'Config-Sollwert':'Ausgelesener bzw. exportierter Registerwert'};
     })}))}]);
    }
    tables.prepend(el('p',differences+' Unterschiede in '+comparable+' vergleichbaren Einstellungszeilen · gelb = abweichende vorhandene Werte · — = nicht vorhanden.','callout'));
    table('EEPROM / zugeordnete RAM-Rohwerte · 64 Wörter',[{rows:Array.from({length:64},(_,i)=>({label:hx(i).slice(-2)+' · '+ELMOS_EEPROM_HELP.namesFor(i),values:data.map(d=>isWord(d?.words?.[i])?{text:hex(d.words[i]),key:d.words[i]}:null)}))}],true);
    tables.append(el('p','NVM-Wortindex 00–3F. RAM-Spalten zeigen nur dokumentierte Zuordnungen; Werkswörter und CRC fehlen im RAM. Config-Vorlagen enthalten keine Rohwörter.','muted small'));
   }
   render();
  }
  initSensorComparison();

  // Presentation only: keep maintenance tools collapsed until explicitly opened.
  function maintenancePanel(host,heading,subtitle,description,controls,actions,status,diff,kind){
   if(!document.getElementById('eepromMaintenanceStyles')){
    const style=document.createElement('style');style.id='eepromMaintenanceStyles';
    style.textContent=`
     #eepromStatus:not(.warn):not(.error){display:none!important}
     #eepromStatus.warn,#eepromStatus.error{margin:8px 0;padding:8px 10px}
     #eepromMaintenanceGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0 12px;align-items:stretch}
     #eepromMaintenanceGrid:has(>details[open]){grid-template-columns:minmax(0,1fr)}
     details.eeprom-maintenance.eeprom-overview{min-width:0;margin:0;padding:0;border:1px solid var(--line);border-radius:9px;background:var(--paper);overflow:hidden}
     .eeprom-maintenance>summary{display:flex;align-items:center;gap:8px;min-height:44px;padding:7px 11px;cursor:pointer;color:var(--ink);list-style:none}
     .eeprom-maintenance:not([open])>summary{height:100%}
     .eeprom-maintenance:not([open])>.maintenance-body{display:none}
     .eeprom-maintenance>summary:hover{background:var(--blue-soft,var(--panel-subtle))}
     @media(max-width:680px){#eepromMaintenanceGrid{grid-template-columns:minmax(0,1fr)}}
     .eeprom-maintenance>summary::-webkit-details-marker{display:none}
     .eeprom-maintenance>summary::after{content:'›';margin-left:auto;font-size:20px;line-height:1;color:var(--muted);transition:transform .15s}
     .eeprom-maintenance[open]>summary::after{transform:rotate(90deg)}
     .eeprom-maintenance>summary:focus-visible{outline:2px solid var(--blue);outline-offset:-3px;border-radius:9px}
     .eeprom-maintenance .maintenance-summary-text{display:grid;gap:1px;min-width:0;line-height:1.35}
     .eeprom-maintenance .maintenance-summary-text strong{font-size:14px;color:var(--ink)}
     .eeprom-maintenance .maintenance-summary-text small{font-weight:500;font-size:12px;color:var(--muted)}
     .eeprom-maintenance[open]>summary{border-bottom:1px solid var(--line)}
     .eeprom-maintenance .maintenance-body{padding:10px 13px 12px;display:grid;gap:9px}
     .eeprom-maintenance .maintenance-body>p{margin:0;line-height:1.45}
     .eeprom-maintenance .maintenance-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;align-items:end}
     .eeprom-maintenance .maintenance-fields label{min-width:0}
     .eeprom-maintenance .maintenance-fields select,.eeprom-maintenance .maintenance-fields input{min-width:0;width:100%;min-height:35px;padding:6px 8px;margin-top:3px;font-size:13px}
     .eeprom-maintenance .maintenance-actions{display:flex;align-items:center;flex-wrap:wrap;gap:7px}
     .eeprom-maintenance .maintenance-actions button{padding:7px 10px;min-height:35px;font-size:13px}
     .eeprom-maintenance .maintenance-actions button.danger:not(:disabled){background:#9e3e34;border-color:#9e3e34;color:#fff}
     .eeprom-maintenance .maintenance-body>.callout{margin:0;padding:8px 10px;font-size:12px}
     .eeprom-maintenance .maintenance-body>.monoarea{margin:0;max-height:175px}
     .eeprom-maintenance[data-kind="reset"] .maintenance-fields{grid-template-columns:minmax(0,1fr)}
     .eeprom-maintenance[data-kind="reset"] .maintenance-fields label{max-width:470px}
     @media(max-width:800px){.eeprom-maintenance .maintenance-fields{grid-template-columns:repeat(2,minmax(0,1fr))}}
     @media(max-width:530px){.eeprom-maintenance .maintenance-fields{grid-template-columns:1fr}.eeprom-maintenance .maintenance-summary-text{display:grid;gap:2px}}
    `;
    document.head.append(style);
   }
   const panel=document.createElement('details');panel.className='eeprom-overview eeprom-maintenance';panel.dataset.kind=kind;
   panel.id=kind==='restore'?'fullEepromRestore':'factoryResetMaintenance';
   const summary=document.createElement('summary'),title=document.createElement('span'),note=document.createElement('small');
   title.className='maintenance-summary-text';note.textContent=subtitle;title.append(heading,note);summary.append(title);
   const body=document.createElement('div');body.className='maintenance-body';
   controls.className='maintenance-fields';actions.className='maintenance-actions';
   body.append(description,controls,actions,status,diff);panel.append(summary,body);
   let grid=document.getElementById('eepromMaintenanceGrid');
   if(!grid){grid=document.createElement('div');grid.id='eepromMaintenanceGrid';host.after(grid);}
   if(kind==='restore')grid.prepend(panel);else grid.append(panel);
   return panel;
  }
  // Separate reset tool: never stages arbitrary data in the calibration path.
  function initFactoryResetPreview(){
   const host=$('eepromStatus');if(!host)return;
   const make=(tag,txt)=>{const e=document.createElement(tag);if(txt)e.textContent=txt;return e;};
   const heading=make('strong','Factory Reset · Hardwaretest');
   const description=make('p','Setzt die Kalibrierung auf die dokumentierten Reset-Werte zurück. Standard: vorhandene SPI-/I²C-Konfiguration erhalten, One-Wire dauerhaft aktivieren, 4-ms-Startfenster. Druckabgleich und User-ID gehen verloren. UID, Werkstrimmung und Factory-CRC8 bleiben erhalten. Dauerhaftes One-Wire belegt AODO. Original-SSP3 oder ESP32-C3 über One-Wire am entbehrlichen Prüfsensor. ESP32: Firmware mit User-NVM und bestätigter Kaltstart über GPIO10 erforderlich. Kein automatischer Neustart.');
   description.className='muted small';
   const controls=make('div');controls.className='flex';
   const label=make('label','Reset-Profil ');
   const select=make('select');select.setAttribute('aria-label','Factory-Reset-Profil');
   for(const [value,title] of [['preserve','Standard · SPI/I²C und Startauswahl erhalten'],['dual','Explizit · One-Wire dauerhaft + I²C fest'],['dfn14','Explizit · DFN14 (SPI/I²C per Pin)'],['bare','Explizit · Bare die']]){
    const option=make('option',title);option.value=value;select.append(option);
   }
   label.append(select);
   const preview=make('button','Factory Reset vorbereiten');preview.type='button';
   const saveBackup=make('button','Original-Backup exportieren');saveBackup.type='button';saveBackup.disabled=true;
   const write=make('button','Factory Reset ins NVM schreiben');write.type='button';write.className='danger';write.disabled=true;
   const verify=make('button','Nach Neustart prüfen');verify.type='button';
   const status=make('div','Original-SSP3 oder ESP32-C3 verbinden und Reset vorbereiten.');status.className='callout';status.setAttribute('role','status');
   const diff=make('pre');diff.className='monoarea';diff.hidden=true;
   let proof=null,busy=false;
   const message=(txt,kind='')=>{status.textContent=txt;status.className='callout '+kind;};
   const invalidate=()=>{proof=null;diff.hidden=true;diff.textContent='';saveBackup.disabled=true;write.disabled=true;};
   const trusted=()=>st.mode==='usb'&&st.port&&st.chip&&st.uid&&st.nvmBackupVerified&&st.nvmBackupProof?.port===st.port&&st.nvmBackupProof?.session===st.sessionIndex&&st.nvmBackupProof?.uid===st.uid.hex&&st.nvmBackupProof?.words===st.nvmBackup&&st.uid.ser0===st.nvmBackup[0]&&st.uid.ser1===st.nvmBackup[1];
   const current=()=>trusted()&&proof&&proof.uid===st.uid.hex&&proof.session===st.sessionIndex&&proof.port===st.port&&proof.words===st.nvmBackup&&proof.profile===select.value;
   function lock(on){busy=on;preview.disabled=select.disabled=verify.disabled=on;saveBackup.disabled=on||!current();write.disabled=on||!current()||!proof?.plan.changes.length||!factoryResetEligible()||!factoryResetWrite;}
   select.addEventListener('change',()=>{invalidate();message('Neue Vorschau erforderlich.');});
   preview.addEventListener('click',async()=>{
    if(busy)return;
    invalidate();lock(true);
    try{
     if(!factoryResetEligible(false))throw Error('Original-SSP3 oder ESP32-C3 mit User-NVM über One-Wire verbinden. Laufende Abgleiche/Protokolle zuerst beenden.');
     if(!await readNvm()||!trusted()||!factoryResetEligible(false))throw Error('Aktuelles Chip-Backup oder Voraussetzungen fehlen.');
     const before=st.nvmBackup.slice(),plan=factoryResetPreview(CAL,before,select.value);
     if(!archiveCurrentNvm('Vor Factory-Reset-Vorschau'))throw Error('Original-Backup konnte nicht gesichert werden.');
     proof={uid:st.uid.hex,session:st.sessionIndex,port:st.port,words:st.nvmBackup,profile:select.value,before,plan};
     diff.textContent=['CM-Adresse · Original → Ziel',...plan.changes.map(c=>'0x'+hx(c.index*2)+' · 0x'+hx(c.before)+' → 0x'+hx(c.after))].join('\n');
     diff.hidden=false;
     message(plan.changes.length?plan.changes.length+' abweichende Wörter. 16 Factory-Wörter unverändert. '+(factoryResetEligible()?'NVM-Schreiben nach ausdrücklicher Bestätigung möglich.':'Schreiben gesperrt: ESP32-Kaltstart über GPIO10 bestätigen, erneut verbinden und Vorschau erstellen.'):'Sensor entspricht bereits diesem Reset-Profil.',plan.changes.length?'warn':'success');
    }catch(e){message('Vorschau nicht möglich: '+e.message,'error');}
    finally{lock(false);}
   });
   saveBackup.addEventListener('click',()=>{if(!current()){invalidate();message('Sensor geändert. Neue Vorschau erstellen.','warn');return;}exportCurrent();});
   write.addEventListener('click',async()=>{
    if(busy||!current()||!factoryResetEligible()||!factoryResetWrite){invalidate();message('Schreibfreigabe fehlt. Neue Vorschau erstellen.','error');return;}
    if(!window.confirm('Factory Reset dauerhaft schreiben?\nChip-UID: '+proof.uid+'\n'+select.selectedOptions[0].textContent+'\nDruckkalibrierung und User-ID werden gelöscht. Bei einem Fehler kann der Sensor nicht mehr erreichbar sein. Nur entbehrlichen Testsensor verwenden und Versorgung stabil halten.'))return;
    const p=proof;lock(true);invalidate();
    try{
     const result=await factoryResetWrite({profile:p.profile,uid:p.uid,port:p.port,session:p.session,before:p.before,after:p.plan.after});
     message(result.unchanged?'Keine Änderung erforderlich.':result.written+' NVM-Wörter geschrieben und 64/64 rückgelesen; CRC8/16 und Werksdaten bestätigt. Sensor jetzt kontrolliert aus- und einschalten, erneut verbinden und «Nach Neustart prüfen» wählen.','success');
    }catch(e){message('Factory Reset fehlgeschlagen: '+e.message,'error');}
    finally{lock(false);}
   });
   verify.addEventListener('click',async()=>{
    if(busy||!factoryResetVerify)return;
    if(!window.confirm('Wurde der Testsensor tatsächlich vollständig aus- und wieder eingeschaltet und erneut verbunden?'))return;
    invalidate();lock(true);
    try{await factoryResetVerify();message('Reset nach bestätigtem Neustart: UID, alle 64 NVM-Wörter, CRC8/16 und RAM-Register geprüft. I²C separat elektrisch testen.','success');}
    catch(e){message('Neustartprüfung fehlgeschlagen: '+e.message,'error');}
    finally{lock(false);}
   });
   const actions=make('div');controls.append(label);actions.append(preview,saveBackup,write,verify);
   maintenancePanel(host,heading,'Löscht Druckabgleich und User-ID',description,controls,actions,status,diff,'reset');
  }
  initFactoryResetPreview();
  // Visible even with experts disabled; no calibration points or DSP fit needed.
  function initFullRestore(){
   const host=$('eepromStatus');if(!host)return;
   const make=(tag,txt)=>{const e=document.createElement(tag);if(txt)e.textContent=txt;return e;};
   const heading=make('strong','EEPROM aus Backup wiederherstellen');
   const desc=make('p','Stellt alle abweichenden Benutzer-NVM-Wörter 16–63 desselben Chips wieder her, auch nach Factory Reset und ohne laufende Druckmessung. UID, Factory-Wörter 0–15, CRC und sichere One-Wire-Startkonfiguration werden geprüft. Kein automatischer Schreibvorgang.');desc.className='muted small';
   const controls=make('div');controls.className='fieldrow';
   const localLabel=make('label','Gespeichertes Backup');const select=make('select');select.id='fullRestoreSelect';localLabel.append(select);
   const fileLabel=make('label','Oder Backup-JSON importieren');const file=make('input');file.type='file';file.accept='.json,application/json';file.id='fullRestoreImport';fileLabel.append(file);
   const modeLabel=make('label','Umfang der Wiederherstellung');const restoreMode=make('select');restoreMode.id='fullRestoreMode';
   for(const [value,title] of [['full','Gesamter Benutzerbereich'],['communication','Nur SPI/I²C-Startkonfiguration · Analog + 4 ms']]){const opt=make('option',title);opt.value=value;restoreMode.append(opt);}
   modeLabel.append(restoreMode);controls.append(localLabel,fileLabel,modeLabel);
   const actions=make('div');actions.className='flex';
   const button=(id,txt)=>{const b=make('button',txt);b.id=id;b.type='button';return b;};
   const preview=button('fullRestorePreview','Backup vergleichen'),write=button('fullRestoreWrite','EEPROM wiederherstellen'),verify=button('fullRestoreVerify','Nach Neustart prüfen');
   write.className='danger';write.disabled=true;
   const status=make('div','Sensor verbinden und Backup auswählen.');status.className='callout';status.setAttribute('role','status');
   const diff=make('pre');diff.className='monoarea';diff.hidden=true;
   let proof=null,imported=null,busy=false,candidates=[];
   const msg=(txt,kind='')=>{status.textContent=txt;status.className='callout '+kind;};
   const invalidate=()=>{proof=null;write.disabled=true;diff.hidden=true;diff.textContent='';};
   const trusted=()=>st.mode==='usb'&&st.port&&st.chip&&st.uid&&st.nvmBackupVerified&&st.nvmBackupProof?.port===st.port&&st.nvmBackupProof?.session===st.sessionIndex&&st.nvmBackupProof?.uid===st.uid.hex&&st.nvmBackupProof?.words===st.nvmBackup;
   const current=()=>trusted()&&proof&&proof.uid===st.uid.hex&&proof.session===st.sessionIndex&&proof.port===st.port&&proof.words===st.nvmBackup;
   const lock=on=>{busy=on;preview.disabled=select.disabled=file.disabled=verify.disabled=restoreMode.disabled=on;write.disabled=on||!current()||!proof?.plan.changes.length||!factoryResetEligible()||!fullRestoreWrite;};
   refreshFullRestoreBackups=()=>{
    const chosen=select.value,previous=candidates.find(x=>x.key===chosen);
    candidates=forChip().map((entry,i)=>({entry,key:'local:'+entry.created+':'+entry.words[63]+':'+i,label:new Date(entry.created).toLocaleString('de-CH')+' · '+backupSourceLabel(entry)}));
    try{
     const uid=st.uid?.hex,record=uid&&JSON.parse(lsGet('elmos-factory-reset-v1:'+uid)||'null');
     if(record?.uid===uid&&Array.isArray(record.before)){
      const entry={uid,words:record.before,created:record.startedAt,source:'Original vor Factory Reset'};
      if(valid(entry))candidates.unshift({entry,key:'pre-reset',label:'Original vor Factory Reset · '+new Date(entry.created).toLocaleString('de-CH')});
     }
    }catch(_){}
    select.replaceChildren();const empty=make('option','Backup bewusst auswählen');empty.value='';select.append(empty);
    for(const c of candidates){const opt=make('option',c.label);opt.value=c.key;select.append(opt);}
    if(previous){const match=retainBackupSelection(previous,candidates);if(match)select.value=match.key;}
    if(imported){const opt=make('option','Import · '+imported.name+' · '+imported.entry.uid);opt.value='import';select.append(opt);if(chosen==='import'&&imported.entry.uid===st.uid?.hex)select.value='import';}
   };
   select.addEventListener('change',()=>{invalidate();msg('Backup ausgewählt. Vor dem Schreiben vergleichen.');});
   restoreMode.addEventListener('change',()=>{invalidate();msg(restoreMode.value==='communication'?'Nur NVM 17/18 und CRC16 können sich ändern. Aktuelle Kalibrierung bleibt erhalten.':'Gesamter Benutzerbereich wird verglichen.');});
   file.addEventListener('change',async()=>{
    invalidate();imported=null;select.value='';const chosen=file.files?.[0];if(!chosen){refreshFullRestoreBackups();return;}
    lock(true);
    try{
     const json=JSON.parse(await chosen.text());
     const entry=json.schema==='elmos-factory-reset-v1'?{uid:json.uid,words:json.before,created:json.startedAt}:json;
     if(!valid(entry))throw Error('Keine gültige EEPROM-Backup-Datei mit UID, 64 Wörtern und beiden CRCs.');
     imported={name:chosen.name,entry};refreshFullRestoreBackups();select.value='import';
     msg('Backup geladen: '+entry.uid+'. Noch nichts am Chip geändert.','success');
    }catch(e){refreshFullRestoreBackups();msg('Import fehlgeschlagen: '+e.message,'error');}
    finally{lock(false);}
   });
   preview.addEventListener('click',async()=>{
    if(busy)return;invalidate();const chosen=select.value==='import'?imported?.entry:candidates.find(x=>x.key===select.value)?.entry;
    lock(true);
    try{
     if(!chosen)throw Error('Zuerst ein Backup auswählen oder importieren.');
     if(!factoryResetEligible(false))throw Error('Original-SSP3 oder ESP32-C3 über PLC verbinden; Sensorregister müssen lesbar sein. Laufende Abgleiche und Protokolle zuerst beenden.');
     if(chosen.uid!==st.uid?.hex)throw Error('Backup-UID entspricht nicht dem verbundenen Sensor.');
     if(!await readNvm()||!trusted()||!factoryResetEligible(false))throw Error('Aktuelles NVM konnte nicht vollständig geprüft werden.');
     const before=st.nvmBackup.slice(),communicationOnly=restoreMode.value==='communication',plan=communicationOnly?communicationRestorePreview(CAL,before,chosen,st.uid.hex):fullRestorePreview(CAL,before,chosen,st.uid.hex);
     proof={uid:st.uid.hex,port:st.port,session:st.sessionIndex,words:st.nvmBackup,before,backup:{uid:chosen.uid,words:chosen.words.slice()},communicationOnly,plan};
     diff.textContent=['Chip-UID: '+proof.uid,'Factory 0–15: identisch · CRC8/16: OK',
      'Referenz: '+new Date(chosen.created).toLocaleString('de-CH')+' · '+backupSourceLabel(chosen),
      (communicationOnly?'Nur Kommunikation · Ist → Ziel (Kalibrierdaten bleiben erhalten)':'CM-Adresse · Ist → Backup'),
      ...(communicationOnly?[17,18,63].map(i=>'NVM '+i+' · '+nvmName(i)+' · 0x'+hx(before[i])+' → 0x'+hx(plan.after[i])+(before[i]===plan.after[i]?' · unverändert':'')):
       plan.changes.map(c=>'0x'+hx(c.index*2)+' · 0x'+hx(c.before)+' → 0x'+hx(c.after)))].join('\n');
     diff.hidden=false;
     msg(plan.changes.length?plan.changes.length+' abweichende Benutzerwörter. '+(factoryResetEligible()?'Wiederherstellung nach Bestätigung möglich.':'Schreibfreigabe fehlt: ESP32-Kaltstart über GPIO10 bestätigen und erneut vergleichen.'):(communicationOnly?'Kommunikationskonfiguration entspricht bereits dem Ziel: Analog + 4 ms. Kein Schreiben erforderlich.':'EEPROM entspricht bereits dem Backup.'),plan.changes.length?'warn':'success');
    }catch(e){msg('Vergleich fehlgeschlagen: '+e.message,'error');}
    finally{lock(false);}
   });
   write.addEventListener('click',async()=>{
    if(busy)return;
    if(!current()||!factoryResetEligible()||!fullRestoreWrite){invalidate();msg('Sensor oder Schreibfreigabe geändert. Erneut vergleichen.','error');return;}
    if(!window.confirm((proof.communicationOnly?'Nur SPI/I²C-Startkonfiguration wiederherstellen und Analogausgang mit 4 ms freigeben? Kalibrierung bleibt erhalten.':'EEPROM aus Backup dauerhaft wiederherstellen?')+'\nChip-UID: '+proof.uid+'\n'+proof.plan.changes.length+' Benutzerwörter. Factory-Daten bleiben unverändert. Versorgung stabil halten.'))return;
    const p=proof;lock(true);invalidate();
    try{
     const result=await fullRestoreWrite({uid:p.uid,port:p.port,session:p.session,before:p.before,backup:p.backup,communicationOnly:p.communicationOnly,after:p.plan.after});
     msg(result.unchanged?'EEPROM ist bereits identisch.':result.written+' Wörter wiederhergestellt und 64/64 rückgelesen. CRC8/16 bestätigt. Sensor kontrolliert neu starten, erneut verbinden und «Nach Neustart prüfen» wählen.','success');
    }catch(e){msg('Wiederherstellung fehlgeschlagen: '+e.message,'error');}
    finally{lock(false);}
   });
   verify.addEventListener('click',async()=>{
    if(busy||!fullRestoreVerify)return;
    if(!window.confirm('Sensor vollständig aus- und wieder eingeschaltet und erneut verbunden?'))return;
    invalidate();lock(true);
    try{await fullRestoreVerify();msg('Wiederhergestelltes EEPROM nach Neustart: UID, alle 64 Wörter und CRC8/16 bestätigt. Live-Messwerte und Ausgang separat prüfen.','success');}
    catch(e){msg('Neustartprüfung fehlgeschlagen: '+e.message,'error');}
    finally{lock(false);}
   });
   actions.append(preview,write,verify);
   maintenancePanel(host,heading,'Benutzer-NVM · Backup auswählen oder importieren',desc,controls,actions,status,diff,'restore');refreshFullRestoreBackups();
  }
  initFullRestore();


  $('eepromRead').addEventListener('click',refreshParameterNvm);
  $('eepromExport').addEventListener('click',exportCurrent);
  $('eepromSearch').addEventListener('input',refreshEEPROMViewer);
  $('eepromReadRam').addEventListener('click',refreshParameterRam);
  $('alarmStatusRead').addEventListener('click',readAlarmStatus);
  $('expertNvmExport').addEventListener('click',exportCurrent);
  $('expertRegistersRead').addEventListener('click',()=>withProgress('Chipregister werden gelesen',readRegisters));
  $('expertOutputPreset').addEventListener('click',preset);
  $('expertOutputStage').addEventListener('click',propose);
  $('expertOutputDiscard').addEventListener('click',()=>{st.expertOutputPlan=null;st.outputOnlyPlan=null;st.calImage=null;show('expertOutputMsg','Ausgangsänderungen verworfen. Die Kalibrierung bleibt erhalten, am Chip wurde nichts geändert.','success');renderFlowState()});
  $('expertRestorePreview').addEventListener('click',prepareRestore);
  $('expertBackupImport').addEventListener('change',()=>withProgress('Backup-Datei wird geladen',importFile));
  renderBackups();refreshEEPROMViewer();
  return {onDetect,identify,readNvm,refreshI2cRamTest:renderAodoSdaPreview,openOverviewRam,refreshParameterButtons,parameterReadLocked,refreshOutputReadback,afterNvmScan,refreshEEPROMViewer,applyOutputProfile,refreshOutputReadOnly,refreshOutputPreview:renderOutputPreview,archiveCurrentNvm,restoreReady,outputReady,recoveryOutputTarget,restoreRecoveryOutputTarget,currentOutputLimit:currentLimit,prepareRestore,exportCurrent,renderBackups,validBackup:valid}
 }
 return {init,existingOutputMode,rememberedOutput,decodeOutputReadback,suggestAnalogTargets,factoryResetPreview,fullRestorePreview,communicationRestorePreview,backupProgrammer,backupSourceLabel,retainBackupSelection,directAnalogCommunicationPreview}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_EXPERT;
