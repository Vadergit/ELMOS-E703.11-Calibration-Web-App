'use strict';
/* E703.11 NVM-Rueckrechnung: ausschliesslich lesend.
   Sources: 25DS0170E.04 §§6.2.1, 6.3, 6.4.1.1, 6.5 and AN0203 §2.2.
   Physikalische Brueckensignale sind NOMINALE AFE-Rueckrechnungen, keine
   rekonstruierten Originalmessungen. Kein NVM/RAM-Zugriff und kein Schreiben. */
const ELMOS_NVM_RECON = (() => {
 const validWords = a => Array.isArray(a) && a.length === 64 &&
   Array.from(a).every(v => Number.isInteger(v) && v >= 0 && v <= 65535);

 // Parse first; never let an optional metadata/profile error discard valid
 // original NVM bytes. No browser, sensor or writing functions here.
 function parseNvmImport(data,filename='NVM-Backup.json',parseProfile=null){
  const full=data?.format==='E70311-CALIBRATION-COMPLETE-v1';
  const raw=Array.isArray(data)?data:
   full?data.nvm?.programmed?.words:data?.words;
  if(!validWords(raw))
   throw Error('Kein gültiger 64-Wort-EEPROM-Datensatz. Bitte ein E70311-CM64-v2-Backup oder einen bestätigten Komplettabgleich wählen. Für reine Referenz-/Config-Dateien «Kalibrierprofil laden» verwenden.');
  if(full&&(data.verifiedNvm!==true||data.type!=='calibration'||
      data.chipUID!==data.nvm?.programmed?.uid||
      data.nvm?.programmed?.crc16!==raw[63]))
   throw Error('Komplettabgleich enthält keine bestätigten Sensor-NVM-Daten.');
  const uid=full?data.chipUID:typeof data?.uid==='string'?data.uid:null;
  if(uid!==null&&(!/^[0-9a-f]{12}$/i.test(uid)||
     uid.slice(-8).toUpperCase()!==raw[1].toString(16).toUpperCase().padStart(4,'0')+
       raw[0].toString(16).toUpperCase().padStart(4,'0')))
   throw Error('Chip-UID passt nicht zur Seriennummer SER0/SER1 im importierten EEPROM.');
  const calibration=typeof require==='function'?require('./calibration.js'):ELMOS_CAL;
  const crc8Valid=calibration.crc8(raw)===(raw[15]>>>8);
  const crc16Valid=calibration.crc16(raw)===raw[63];
  if((full||data?.format==='E70311-CM64-v2')&&(!crc8Valid||!crc16Valid))
   throw Error('EEPROM-Prüfsumme ungültig: '+[!crc8Valid?'CRC8 (Werksbereich)':null,!crc16Valid?'CRC16 (gesamtes NVM)':null].filter(Boolean).join(', '));
  let profile=null,profileWarning=null;
  if(full&&typeof parseProfile==='function'){
   try{profile=parseProfile(data,filename)}
   catch(error){profileWarning='Kalibrierprofil im Komplettabgleich nicht nutzbar: '+String(error.message||error)}
  }
  const noPressureCalibration=raw[34]===0&&raw.slice(35,51).every(word=>word===0);
  return {words:raw.slice(),uid:uid?.toUpperCase()||null,full,profile,
    profileWarning,noPressureCalibration,crc8Valid,crc16Valid};
 }
 const i16 = v => v & 0x8000 ? v - 65536 : v;
 const q12 = v => i16(v) / 4096;
 const q15 = v => i16(v) / 32768;
 const finite = v => typeof v === 'number' && Number.isFinite(v);
 const chooseSource = (live,offline,preferred='file') =>
  preferred==='eeprom'&&validWords(live)?{kind:'eeprom',words:live}:
  validWords(offline)?{kind:'file',words:offline}:
  validWords(live)?{kind:'eeprom',words:live}:{kind:'none',words:null};
 const hex = v => '0x'+Number(v).toString(16).toUpperCase().padStart(4,'0');
  // The DSP target limit and physical °C assignment are not independent NVM
  // registers. Reuse a locally stored profile only after binding it to the
  // exact chip UID and NVM CRC; otherwise make the assumed defaults explicit.
  function standardPressureReference(words){
 if(!Array.isArray(words)||words.length!==64)return null;
 const en=words[16],mode=(en>>9)&7;
 if(mode<1||mode>3||!(en&(1<<6))||(en&(1<<14)))return null;
 const gain=words[58]/4096;
 // This app's standard fit is symmetric; reject nonzero offset and signed/invalid gain.
 if(words[57]!==0||words[58]>=0x8000||!(gain>0))return null;
 // Reconstruct the intended symmetric DSP target on a 100-digit grid.
 // Keep the raw estimate for diagnostics; the grid is a project convention,
 // not a guarantee about calibration targets of third-party sensors.
 const inferredLimit=26214.4/gain;
 const limit=Math.round(inferredLimit/100)*100;
 if(!Number.isFinite(inferredLimit)||limit<1000||limit>32000)return null;
 return {gain,offset:0,inferredLimit,limit};
}
function chooseDisplayReference(profile,standard){
  if(!profile)return {useStandard:!!standard,reason:standard?'Kein passendes Abgleichprofil':'Keine Referenz'};
  if(!standard)return {useStandard:false,reason:'Abgleichprofil; AODO-Vergleich nicht möglich'};
  const delta=Math.abs(profile.limit-standard.limit);
  // 100 digits tolerance covers the 100-digit reconstruction grid.
  const useStandard=delta>100;
  return {useStandard,delta,reason:useStandard?'Profilabweichung > 100 Digits: AODO verwendet':'Abgleichprofil plausibel (Abweichung ≤ 100 Digits)'};
 }

   const validLimit=n=>Number.isInteger(n)&&n>=1000&&n<=32000;
   const DIGITAL_DEFAULT=Object.freeze({min:-26214,max:26214,kind:'i2c-default'});
    function validDigitalEndpoints(min,max){return Number.isInteger(min)&&Number.isInteger(max)&&min>=-32768&&max<=32767&&min<max;}
    function digitalPressurePercent(raw,min,max){return finite(raw)&&raw>=-32768&&raw<=32767&&validDigitalEndpoints(min,max)?(raw-min)/(max-min)*100:null;}
    function digitalRangeKey(uid){return 'elmos-i2c-dsp-range-v1-'+uid;}
    function digitalImageMatches(words,uid){
     return validWords(words)&&typeof uid==='string'&&/^[0-9a-f]{12}$/i.test(uid)&&uid.slice(-8).toUpperCase()===hex(words[1]).slice(2)+hex(words[0]).slice(2);
    }
    function readDigitalRange(words,uid,readLocal){
     if(!digitalImageMatches(words,uid)||typeof readLocal!=='function')return null;
     try{const p=JSON.parse(readLocal(digitalRangeKey(uid)));return p?.uid===uid&&p.crc===words[63]&&Array.isArray(p.words)&&p.words.length===64&&p.words.every((v,i)=>v===words[i])&&validDigitalEndpoints(p.min,p.max)?{min:p.min,max:p.max,kind:'i2c-manual'}:null;}catch(_){return null;}
    }
    function saveDigitalRange(words,uid,min,max,writeLocal){
     if(!digitalImageMatches(words,uid)||!validDigitalEndpoints(min,max)||typeof writeLocal!=='function')return false;
     const cal=typeof require==='function'?require('./calibration.js'):ELMOS_CAL;
     if(cal.crc8(words)!==(words[15]>>>8)||cal.crc16(words)!==words[63])return false;
     try{writeLocal(digitalRangeKey(uid),JSON.stringify({uid,crc:words[63],words:words.slice(),min,max}));return true;}catch(_){return false;}
    }
    function resolveDigitalRange(words,uid,readLocal,limit){
     return readDigitalRange(words,uid,readLocal)??(validLimit(limit)?{min:-limit,max:limit,kind:'i2c-profile'}:{...DIGITAL_DEFAULT});
    }
    function resolveReference(words,profileLimit,allowAuto=true){
    const comparison=standardPressureReference(words);
    const standard=allowAuto?comparison:null;
    const profile=validLimit(profileLimit)?{limit:profileLimit}:null;
    const decision=chooseDisplayReference(profile,standard);
    return {limit:decision.useStandard?standard.limit:profile?.limit??null,
     limitSource:decision.useStandard?'aodo':profile?'local':'unknown',
     profileLimit:profile?.limit??null,comparison,decision};
   }
   function referenceMetadata(words,uid,readLocal){
   if(!validWords(words))return null;
   const factoryTemp=words[31]===0&&words[32]===0x1000&&
    words[51]===0x0F4D&&words[52]===0xBC8E&&words[53]===0xFC54&&words[54]===0;
   const constantTemp=words.slice(52,55).every(w=>w===0);
   const result={limit:null,limitSource:'unknown',temperatureSource:factoryTemp?'factory':'assumed',
    factoryTemp,constantTemp};
   const resolved=()=>Object.assign(result,resolveReference(words,result.limit));
    const serial=hex(words[1]).slice(2)+hex(words[0]).slice(2);
   if(typeof uid!=='string'||!/^[0-9a-f]{12}$/i.test(uid)||uid.slice(-8).toUpperCase()!==serial||
      typeof readLocal!=='function')return resolved();
   const chipUid=uid.toUpperCase();
   const safeJSON=key=>{try{const raw=readLocal(key);return raw?JSON.parse(raw):null}catch{return null}};
   const saved=safeJSON('elmos-dsp-display-by-uid-v1-'+chipUid);
   if(saved?.uid===chipUid&&saved.crc===words[63]&&
       (!('nvmWords' in saved)||(Array.isArray(saved.nvmWords)&&saved.nvmWords.length===64&&saved.nvmWords.every((v,i)=>v===words[i])))){
    if(Number.isInteger(saved.limit)&&saved.limit>=1000&&saved.limit<=32000){
     result.limit=saved.limit;
     result.limitSource='local';
    }
    if(typeof ELMOS_NVM_PROFILE!=='undefined')
     result.savedProfile=ELMOS_NVM_PROFILE.fromSaved(saved,chipUid,words[63]);
   }
   const last=safeJSON('elmos8-last-program');
   const exact=last&&String(last.id||'').toUpperCase()===chipUid&&last.restore!==true&&
    Array.isArray(last.words)&&last.words.length===64&&
    last.words.every((w,i)=>w===words[i]);
   if(exact){
    if(result.limitSource==='unknown'&&Number.isInteger(last.outputTarget?.limit)&&
       last.outputTarget.limit>=1000&&last.outputTarget.limit<=32000){
     result.limit=last.outputTarget.limit;
     result.limitSource='local';
    }
    if(!factoryTemp&&!constantTemp&&last.temperatureBasis==='an0203-celsius-v1')
     result.temperatureSource='local';
   }
   return resolved();
  }

 const fmt = (v, digits = 4) => finite(v)
   ? v.toLocaleString('de-CH', {maximumFractionDigits:digits, minimumFractionDigits:Math.min(2,digits)})
   : '—';
 const pg1 = [3.5, 6, 8.5, 11];
 const pg2 = [2, 2.22, 2.5, 2.86, 3.33, 4, 5, 6.67, 10];
 // Elmos 25DS0170E.04 table 7.5-1, pp. 90–91.
 // Match ALL THREE NVM words: CFG_ADC [24], CFG_LP0 [25], CFG_LP1 [26].
 // Non-standard filter settings have no documented ADC gain and must not
 // silently fall back to 700 mV or an assumed preset.
 const ADC_FILTER_PRESETS=[[18643,10910,1042,0.78125,"Continuous fs=50kS/s, f3dB=10.94kHz"],[19107,10966,1297,0.558036,"Continuous fs=50kS/s, f3dB=12.56kHz"],[18915,10963,1298,0.868056,"Continuous fs=50kS/s, f3dB=10.98kHz"],[18851,11931,274,0.868056,"Continuous fs=50kS/s, f3dB=6.44kHz"],[51731,11802,1334,0.651042,"Continuous fs=50kS/s, f3dB=4kHz"],[60195,13983,306,0.520833,"Continuous fs=50kS/s, f3dB=500Hz"],[52002,14878,310,0.558036,"Continuous fs=50kS/s, f3dB=2.1kHz"],[59922,15007,1330,0.520833,"Continuous fs=50kS/s, f3dB=1.04kHz"],[18595,2902,1105,0.8,"Continuous fs=31kS/s, f3dB=7.21kHz"],[18850,7067,118,0.888889,"Continuous fs=31kS/s, f3dB=1kHz"],[18641,10910,1171,0.762939,"Continuous fs=20kS/s, f3dB=4.37kHz"],[19424,11931,147,0.586877,"Continuous fs=20kS/s, f3dB=3.39kHz"],[18640,11859,436,0.847711,"Continuous fs=20kS/s, f3dB=1.97kHz"],[18912,11862,1460,0.762939,"Continuous fs=20kS/s, f3dB=960Hz"],[26832,13015,432,0.693581,"Continuous fs=20kS/s, f3dB=490Hz"],[22947,12699,247,0.84787,"Continuous fs=8kS/s, f3dB=250Hz"],[23188,3167,1214,0.993411,"Continuous fs=2kS/s, f3dB=115Hz"],[30932,4311,441,0.677326,"Continuous fs=2kS/s, f3dB=50Hz"],[31652,5271,442,0.993411,"Continuous fs=2kS/s, f3dB=20Hz"],[30868,5202,670,0.931323,"Continuous fs=2kS/s, f3dB=10Hz"],[19427,11935,274,0.520833,"Continuous fs=50kS/s, f3dB=7.89kHz"],[19427,11931,273,0.600962,"Continuous fs=50kS/s, f3dB=7.17kHz"],[18915,11935,18,0.710227,"Continuous fs=50kS/s, f3dB=6.33kHz"],[19347,11990,277,0.558036,"Continuous fs=50kS/s, f3dB=5.15kHz"],[51283,11807,1077,0.710227,"Continuous fs=50kS/s, f3dB=3.11kHz"],[60259,13983,305,0.520833,"Continuous fs=50kS/s, f3dB=370Hz"],[52066,14875,54,0.600962,"Continuous fs=50kS/s, f3dB=1.53kHz"],[59986,15007,1074,0.520833,"Continuous fs=50kS/s, f3dB=860Hz"],[18915,3871,82,0.727273,"Continuous fs=31kS/s, f3dB=3.95kHz"],[18850,7067,373,0.888889,"Continuous fs=31kS/s, f3dB=870Hz"],[19425,11935,403,0.508626,"Continuous fs=20kS/s, f3dB=3.15kHz"],[18912,11931,144,0.847711,"Continuous fs=20kS/s, f3dB=2.13kHz"],[19152,11807,1460,0.508626,"Continuous fs=20kS/s, f3dB=1.51kHz"],[18592,11862,1204,0.762939,"Continuous fs=20kS/s, f3dB=790Hz"],[27024,12887,176,0.693581,"Continuous fs=20kS/s, f3dB=410Hz"],[22947,12698,500,0.953854,"Continuous fs=8kS/s, f3dB=190Hz"],[23204,3158,1469,0.532184,"Continuous fs=2kS/s, f3dB=90Hz"],[31124,4183,185,0.677326,"Continuous fs=2kS/s, f3dB=40Hz"],[31716,5271,441,0.993411,"Continuous fs=2kS/s, f3dB=15Hz"],[30932,5202,669,0.931323,"Continuous fs=2kS/s, f3dB=10Hz"],[50200,33682,192,0.909149,"Periodic fs=16kS/s, no lp"],[20635,8594,208,0.953854,"Periodic fs=8kS/s, no lp"],[155,402,152,0.545299,"Periodic fs=6kS/s, no lp"],[53272,40978,216,0.931323,"Periodic fs=4kS/s, no lp"],[23700,18,137,0.931323,"Periodic fs=2kS/s, no lp"]];
 function adcGainPreset(words){
  return ADC_FILTER_PRESETS.find(p=>p[0]===words[24]&&p[1]===words[25]&&p[2]===words[26])||null;
 }
 // Polynomial root isolation by derivative extrema, not a sampling grid.
 // Supports first, second and third order curves, including tangential roots.
 // A non-monotonic curve is rejected whenever more than one inverse exists.
 function polynomialRoots(coefficients,target,bounds=[-1,32767/32768]) {
  const c=coefficients.slice(0,4);
  while(c.length<4)c.push(0);
  c[0]-=target;
  const [lo,hi]=bounds,epsilon=1e-12;
  if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo>=hi)return [];
  const f=x=>((c[3]*x+c[2])*x+c[1])*x+c[0];
  const candidates=[lo,hi];
  const A=3*c[3],B=2*c[2],C=c[1];
  if(Math.abs(A)>epsilon){
   const disc=B*B-4*A*C;
   if(disc>=-epsilon){
    const sqrt=Math.sqrt(Math.max(0,disc));
    for(const x of [(-B-sqrt)/(2*A),(-B+sqrt)/(2*A)])
     if(x>lo&&x<hi)candidates.push(x);
   }
  }else if(Math.abs(B)>epsilon){
   const x=-C/B;if(x>lo&&x<hi)candidates.push(x);
  }
  candidates.sort((a,b)=>a-b);
  const cuts=candidates.filter((x,i)=>i===0||Math.abs(x-candidates[i-1])>1e-12);
  const found=[];
  const add=x=>{if(Number.isFinite(x)&&!found.some(y=>Math.abs(x-y)<1e-8))found.push(x)};
  for(const x of cuts)if(Math.abs(f(x))<epsilon)add(x);
  for(let i=1;i<cuts.length;i++){
   let a=cuts[i-1],b=cuts[i],fa=f(a),fb=f(b);
   if(fa*fb>=0)continue;
   for(let n=0;n<64;n++){
    const mid=(a+b)/2,fm=f(mid);
    if(fa*fm<=0){b=mid;fb=fm}else{a=mid;fa=fm}
   }
   add((a+b)/2);
  }
  return found.sort((a,b)=>a-b);
 }
 const uniquePoly=(coefficients,target,label,warnings,bounds)=>{
  const r=polynomialRoots(coefficients,target,bounds);
  if(r.length!==1){
   const constant=coefficients.slice(1).every(c=>Math.abs(c)<1e-12);
   warnings.push(label+': '+(constant?'keine invertierbare Kennlinie (konstantes Polynom)':
    r.length?'mehrdeutige Polynomumkehr ('+r.length+' Lösungen)':
    'kein Umkehrwert im gültigen ADC-Rohwertbereich')+'.');
   return null;
  }
  return r[0];
 };
 function bridgeSignal(words,adcDigits,manualADC=null){
  return validWords(words)?bridgeSignalModel(words,adcDigits,manualADC):null;
 }
 function bridgeSignalModel(words,adcDigits,manualADC=null){
  if(!finite(adcDigits)||adcDigits< -32768||adcDigits>32767)return null;
  const afe=words[28],adcGain=manualADC??adcGainPreset(words)?.[3],pga1=pg1[afe&3],pga2=pg2[(afe>>>7)&15],supply=[2.4,1.6,2.0,null][words[27]&3];
  const code=(afe>>>2)&31,steps=code===0?0:code>=1&&code<=8?code:code>=17&&code<=24?16-code:null;
  if(!supply||!pga2||steps===null||!finite(adcGain)||adcGain<=0)return null;
  const stage=adcDigits/32768*1000/(adcGain*pga2*supply)*((afe&0x4000)?-1:1)*((afe&0x8000)?-1:1);
  return (stage-steps*50)/(pga1*((afe&0x1000)?-1:1));
 }
 // Only the documented runtime registers used by the inverse model.
 // Never construct a fake complete EEPROM image or derive/check EEPROM CRCs.
 const RAM_CALC_MAP=Object.freeze([[16,0x04],...Array.from({length:5},(_,i)=>[24+i,0x14+2*i]),...Array.from({length:28},(_,i)=>[31+i,0x6c+2*i])].map(Object.freeze));
 const ramCalculationAddresses=Object.freeze(RAM_CALC_MAP.map(([,addr])=>addr));
 function ramModelWords(registers){
  const words=new Array(64);
  for(const [index,addr] of RAM_CALC_MAP){
   const word=registers?.[addr];
   if(!Number.isInteger(word)||word<0||word>65535)return null;
   words[index]=word;
  }
  return words;
 }
 function calculatorSource(state){
  if(state.preferred==='ram'){
   const words=ramModelWords(state.ram?.registers);
   if(words&&state.connected&&state.ram.uid===state.sensorContext?.uid&&state.ram.token===state.sensorContext?.token)return {kind:'ram',words};
   return !state.connected&&validWords(state.offline)?{kind:'file',words:state.offline}:{kind:'none',words:null};
  }
  return chooseSource(state.connected?state.live:null,state.offline,state.preferred);
 }
 function calculateRam(registers,opts={}){
  const words=ramModelWords(registers);
  if(!words)return {ok:false,error:'RAM-Abbild unvollständig oder ungültig.'};
  if(words[34]===0||!words.slice(35,51).some(Boolean))return {ok:false,error:'Kein auswertbarer Druckabgleich im aktuellen RAM.'};
  const inferred=standardPressureReference(words);
  const explicit=opts.dspMin!=null||opts.dspMax!=null;
  const limit=opts.limit??inferred?.limit??25000;
  const result=calculateModel(words,{...opts,limit},true);
  return {...result,source:'Aktuelles RAM · '+(explicit?'vorgegebener DSP-Bereich':opts.limit!=null?'vorgegebener DSP-Endwert':inferred?'DSP-Endwert aus AODO abgeleitet':'DSP-Endwert ±25’000 Digits angenommen'),referenceAssumed:true,
   warnings:[...(result.warnings??[]).map(w=>w.replace(/NVM-Wort 34 \/ RAM/g,'RAM').replace(/NVM/g,'RAM')),
    'Nur laufende RAM-Konfiguration gelesen; NVM und gespeicherte Kalibrierreferenz nicht geprüft. Druck-/Temperaturbezüge sind Vorgaben; keine unabhängige Brückenmessung.']};
 }
 function calculate(words, opts={}) {return calculateModel(words,opts,false);}
 function calculateModel(words, opts={},ram=false) {
  if(!ram&&!validWords(words))return {ok:false, error:'Es werden 64 vollständige NVM-Wörter benötigt.'};
  const bridgeOnly=opts.bridgeOnly===true;
  const singleTemperature=bridgeOnly&&words.slice(35,51).every((c,i)=>i%4===0||c===0);
  const pmin=Number(opts.pmin??0),pmax=Number(opts.pmax??6),
   ta=Number(opts.ta??25),tb=singleTemperature?ta:Number(opts.tb??75),
   vdd=bridgeOnly?5:Number(opts.vdd??5),limit=Number(opts.limit??resolveReference(words,null).limit),
    pressureUnit=['bar','mbar','kPa','psi','%'].includes(opts.pressureUnit)?opts.pressureUnit:'bar';
  const explicitDsp=opts.dspMin!=null||opts.dspMax!=null;
   const dspMin=explicitDsp?opts.dspMin:-limit,dspMax=explicitDsp?opts.dspMax:limit;
   if(explicitDsp&&(!Number.isInteger(dspMin)||!Number.isInteger(dspMax)||dspMin< -32768||dspMax>32767||dspMin>=dspMax))
    return {ok:false,error:'DSP-Bereich: ganze Digits von −32’768 bis +32’767, Minimum kleiner als Maximum.'};
   const rawInputs=[opts.adcT1,singleTemperature?opts.adcT1:opts.adcT2].map(v=>v===null||v===undefined||v===''?null:Number(v));
  if(rawInputs.some(v=>v!==null&&(!Number.isInteger(v*2)||v< -32768||v>32767)))
   return {ok:false,error:'Optionale ADC_T-Messwerte müssen Digits in Schritten von 0,5 zwischen −32’768 und 32’767 sein.'};
  if(![pmin,pmax,ta,tb,vdd,limit].every(Number.isFinite)||!(pmin<pmax)||
     (!singleTemperature&&!(ta<tb))||ta< -40||ta>125||tb>125||vdd<2.7||vdd>5.5||
     (!explicitDsp&&(!Number.isInteger(limit)||limit<1000||limit>32000)))
   return {ok:false,error:bridgeOnly?'Bereich prüfen: Druck max > min, Temperatur −40…125 °C'+(singleTemperature?'':' mit T2 > T1')+' und DSP-Endwert 1’000…32’000.':'Bereich prüfen: Druck max > min, Temperatur −40…125 °C mit T2 > T1, VDD 2,7…5,5 V und DSP-Endwert 1’000…32’000.'};
  const w=words, warnings=[], cfg=w[16], afe=w[28],
   adcPreset=adcGainPreset(w),
   manualADC=opts.adcGain===null||opts.adcGain===undefined||opts.adcGain===''?null:Number(opts.adcGain);
  if(manualADC!==null&&(!Number.isFinite(manualADC)||manualADC<=0.05||manualADC>2))
   return {ok:false,error:'Manueller ADC-Gain AADC muss grösser als 0,05 und höchstens 2 sein.'};
  const adcGain=manualADC??adcPreset?.[3]??null,
   adcGainSource=manualADC!==null?'manual':adcPreset?'datasheet':'unknown',
   adcGainProfile=adcPreset?.[4]??null,
   adcConfig=[w[24],w[25],w[26]],
   factoryTemp=(w[31]===0&&w[32]===0x1000&&w[51]===0x0F4D&&w[52]===0xBC8E&&w[53]===0xFC54&&w[54]===0),
   requestedModel=opts.tempModel??'auto',
   tempModel=requestedModel==='auto'?(factoryTemp?'factory':'an0203'):requestedModel,
   pga1=pg1[afe&3],pga2=pg2[(afe>>>7)&15]??null,
   supply=[2.4,1.6,2.0,null][w[27]&3],
   offsetCode=(afe>>>2)&31,
   offsetSteps=offsetCode===0?0:offsetCode>=1&&offsetCode<=8?offsetCode:
    offsetCode>=17&&offsetCode<=24?16-offsetCode:null,
   offsetStage=offsetSteps===null?null:offsetSteps*50,
   sign1=(afe&0x1000)?-1:1,
   sign2=(afe&0x4000)?-1:1,
   signAdc=(afe&0x8000)?-1:1,
   sF=q12(w[34]),sO=q12(w[33]),
   tF=q12(w[32]),tO=q12(w[31]),
   scoeff=w.slice(35,51).map(q15),tcoeff=w.slice(51,55).map(q15);
  if(!['factory','an0203'].includes(tempModel))return {ok:false,error:'Unbekanntes Temperaturmodell'};
  const scaledTemp=at=>tcoeff[0]+at*(tcoeff[1]+at*(tcoeff[2]+at*tcoeff[3]));
  const tempCorrectionConstant=tcoeff.slice(1).every(c=>c===0);
  const pressureTempIndependent=scoeff.every((c,i)=>i%4===0||c===0);
  const temperatureAvailable=!tempCorrectionConstant;
  const manualBoth=!singleTemperature&&rawInputs.every(v=>v!==null);
  // A fixed DSP_T can still identify the encoded reference temperature;
  // it does NOT indicate actual chip temperature or physical TK.
  const fixedTemperatureC=tempCorrectionConstant?(tempModel==='factory'?
   tcoeff[0]*32768/100:(tcoeff[0]*32768+16485)/387.88):null;
  // The pressure path uses normalized T, not DSP_T. If every pressure coefficient
  // with a temperature power is zero, T is mathematically irrelevant and
  // pressure can be reconstructed even with a fixed or missing DSP_T calibration.
  const pressureCoeffs=t=>Array.from({length:4},(_,i)=>{
   const j=i*4;return scoeff[j]+t*(scoeff[j+1]+t*(scoeff[j+2]+t*scoeff[j+3]));
  });
  const post=!!(cfg&0x4000),postFine=!!(cfg&0x20),
   postGain=post?(postFine?1+q15(w[56]):q12(w[56])):1,
   postOffset=post?(postFine?q15(w[55]):q12(w[55])):0;
  const physical=adc=>bridgeSignalModel(words,adc*32768,adcGain);
  // The normalized intermediate S (or T) can be outside ±1 even when the
  // originating 16-bit ADC sample is valid. Derive inverse bounds from the
  // real ADC domain via the NVM Q3.12 gain and offset (e.g. S_O = -2.371).
  const adcBounds=[-1,32767/32768];
  const scaledBounds=(gain,offset)=>{
   if(!gain)return null;
   const pair=adcBounds.map(adc=>gain*adc+offset);
   return [Math.min(...pair),Math.max(...pair)];
  };
  const pressureBounds=scaledBounds(sF,sO),temperatureBounds=scaledBounds(tF,tO);
  const rows=[];
  if(!sF)warnings.push('S_F (NVM-Wort 34 / RAM 0x72) ist 0x0000: Die Druck-Normierung ist nicht invertierbar. Das ist der dokumentierte Werks-Standardwert; für eine gültige Sensorrückrechnung muss ein Druckabgleich im NVM vorhanden sein.');
  if(scoeff.every(c=>c===0))warnings.push('S0–S15 sind alle 0: Im gespeicherten Datensatz sind keine nutzbaren Druck-Korrekturkoeffizienten vorhanden.');
  if(tcoeff.every(c=>c===0))warnings.push('T0–T3 sind alle 0: Keine nutzbare absolute Temperaturkennlinie.');
  if(!(cfg&0x1000))warnings.push('Absolute Temperaturkorrektur (t_abs_en) ist nicht eingeschaltet. Die Temperaturrückrechnung beruht nur auf gespeicherten Koeffizienten.');
  if(!(cfg&0x000C))warnings.push('Temperaturmesspfad (t_cor_en) ist nicht aktiv: TK0/TKE beschreiben möglicherweise nicht das Laufzeitverhalten.');
  if(factoryTemp)warnings.push('Elmos-Werk-Temperaturprofil erkannt: ungetrimmtes Temperaturmodell mit 100 Digits/°C. Keine garantierte absolute Genauigkeit.');
  if(requestedModel!=='auto')warnings.push('Temperaturmodell manuell gewählt: prüfen, ob dieses zum Abgleich gehört.');
  if((cfg&3)===0)warnings.push('Druckkorrektur ist in CFG_EN nicht aktiv; die abgelegten Koeffizienten beschreiben möglicherweise nicht den aktiven Ausgang.');
  if(!adcPreset)warnings.push('CFG_ADC/CFG_LP0/CFG_LP1 '+adcConfig.map(hex).join(' / ')+': keine genaue Übereinstimmung mit den 45 Elmos-Profilen in Datenblatt-Tabelle 7.5-1. ADC-Verstärkung nicht aus dem NVM bestimmbar. Mit einem bestätigten AADC-Wert aus der Originalsoftware manuell ergänzen.');
  if(manualADC!==null)warnings.push('AADC='+manualADC+' wurde manuell angegeben'+(adcPreset?' (Datenblattwert wäre '+adcPreset[3]+')':' (nicht durch ein bekanntes Filterprofil bestätigt)')+'. mV/V basieren auf dieser Annahme.');
  if(!supply)warnings.push('Reservierter Code für Brückenspeisung: mV/V nicht berechenbar.');
  if(pga2===null)warnings.push('CFG_AFE1 enthält einen reservierten PGA2-Code: keine mV/V-Rückrechnung.');
  if(offsetStage===null)warnings.push('CFG_AFE1 enthält einen nicht dokumentierten Offset-DAC-Code: keine mV/V-Rückrechnung.');
  if(Math.abs(sF)<1e-12)warnings.push('S_F ist null: ADC_S kann nicht rückgerechnet werden.');
  if(Math.abs(tF)<1e-12)warnings.push('T_F ist null: ADC_T kann nicht rückgerechnet werden.');
  if(Math.abs(postGain)<1e-12)warnings.push('DSP-Nachskalierung mit Nullverstärkung verhindert die eindeutige Umkehr.');
  if(!(cfg&0x1000)&&tcoeff.slice(1).every(x=>Math.abs(x)<1e-12))warnings.push('Keine verwertbare Temperaturkennlinie: TK0/TKE sind aus diesem NVM nicht bestimmbar.');
  if(pressureTempIndependent && !temperatureAvailable)
   warnings.push('Druckpolynom enthält keine temperaturabhängigen S-Koeffizienten: Druckwerte sind trotz konstantem DSP_T rückrechenbar. '+(singleTemperature?'Keine zweite Bezugstemperatur erforderlich; keine gemessene Temperaturdrift.':'Die beiden Temperaturzeilen zeigen dasselbe Modell, keine gemessene Temperaturdrift.'));
  if(rawInputs.some(v=>v!==null))warnings.push('Gemessene ADC_T-Rohwerte benutzt: Temperaturbezug 1/2 muss zur zugehörigen Messung gehören. TK0/TKE bleiben Modellwerte, keine unabhängig gemessenen Kennwerte.');
  for(const [rowIndex,tempC] of [ta,tb].entries()){
   const dspTemp=(tempModel==='factory'?100*tempC:387.88*tempC-16485)/32768;
   // A constant DSP_T polynomial cannot be inverted. Do not generate 800
   // spurious roots and do not let an irrelevant temperature block pressure.
   const measured=rawInputs[rowIndex];
   const tempNorm=measured!==null?tF*measured/32768+tO:
    temperatureAvailable&&temperatureBounds?
      uniquePoly(tcoeff,dspTemp,'Temperatur '+fmt(tempC,1)+' °C',warnings,temperatureBounds):null;
   const adcT=measured!==null?measured/32768:
    tempNorm===null||!tF?null:(tempNorm-tO)/tF;
   const pressureTemp=pressureTempIndependent?0:tempNorm;
   const row={tempC,tempNorm,adcT,pressureTempIndependent, endpoints:[]};
   for(const [name,dsp] of [['Nullpunkt',dspMin/32768],['Endpunkt',dspMax/32768]]){
    const beforePost=postGain?(dsp-postOffset)/postGain:null;
    const sNorm=pressureTemp!==null&&beforePost!==null&&pressureBounds?
      uniquePoly(pressureCoeffs(pressureTemp),beforePost,name+' bei '+fmt(tempC,1)+' °C',warnings,pressureBounds):null;
    const adcS=sNorm===null||!sF?null:(sNorm-sO)/sF;
    const bridge=adcS===null?null:physical(adcS);
    if(adcS!==null&&Math.abs(adcS)>1)warnings.push('Berechneter ADC_S ausserhalb ±32768 bei '+name+', '+fmt(tempC,1)+' °C.');
    row.endpoints.push({name,dsp,sNorm,adcS,adcDigits:adcS===null?null:adcS*32768,bridge});
   }
   row.zero=row.endpoints[0].bridge;
   row.full=row.endpoints[1].bridge;
   row.span=finite(row.zero)&&finite(row.full)?row.full-row.zero:null;
   rows.push(row);
   if(adcT!==null&&Math.abs(adcT)>1)warnings.push('Berechneter ADC_T ausserhalb ±32768 bei '+fmt(tempC,1)+' °C.');
  }
  const a=rows[0],b=rows[1],dt=tb-ta,spanBar=pmax-pmin;
  const hasPhysical=[a.zero,a.span,b.zero,b.span].every(finite)&&Math.abs(a.span)>1e-12;
  const canReportTK=hasPhysical&&!pressureTempIndependent&&(
   (manualBoth&&tF!==0)||
   (temperatureAvailable&&tF!==0));
  const tk0=canReportTK?(b.zero-a.zero)/dt:null;
  const tk0Bar=canReportTK?(tk0/a.span*spanBar):null;
  const tkr=canReportTK?(b.span/a.span-1)/dt:null;
  const tk0PercentFsoPerK=canReportTK?tk0/a.span*100:null,tkePpmPerK=canReportTK?tkr*1e6:null;
  const adc0=a.endpoints[0].adcDigits,adc1=a.endpoints[1].adcDigits;
  const adcSpan=finite(adc0)&&finite(adc1)?adc1-adc0:null;
  const ain=!!((cfg>>>9)&7&&((cfg>>>9)&7)<=3), scaleEnabled=!!(cfg&0x40);
  const aoF=q12(w[58]),aoO=q12(w[57]);
  const out=(target)=>{
   const q=scaleEnabled?target*aoF+aoO:target;
   return {digital:q*32768, volts:vdd*(q+1)/2, percent:(q+1)*50};
  };
  const analog=ain ? {low:out(dspMin/32768),high:out(dspMax/32768),mode:(cfg>>>9)&7,scaleEnabled,aoF,aoO}:null;
  if(!bridgeOnly&&ain&&scaleEnabled&&Math.abs(aoF)<1e-12)
   warnings.push('AODO: scale_en ist aktiv, aber AODO_F=0x0000. Der ideale Analogausgang bleibt bei jedem Druck konstant auf '+fmt(analog.low.volts,4)+' V. Sensorstart, Fehlerreaktionen und tatsächliche Spannung separat prüfen.');
  if(post)warnings.push('DSP-Post-Scaling aktiv: ALARM_LO/HI werden vor der inversen Druckrechnung berücksichtigt.');
  if(!bridgeOnly&&ain&&((analog.low.percent<10||analog.high.percent>90)))warnings.push('Analogausgang teilweise ausserhalb des spezifizierten linearen 10–90-%-VDD-Bereichs (ohne Clippingbetrachtung).');
  if(!bridgeOnly&&(cfg&0x80))warnings.push('AODO-Limitierung aktiv: berechnete Ausgangsspannungen zeigen den idealen Wert vor der Limitierung.');
  if(!bridgeOnly&&(cfg&0x100))warnings.push('AODO-Fehlerersatz aktiv: Fehlerzustände können einen anderen Ausgangswert erzwingen.');
  if(scoeff.slice(8).some(v=>v!==0))warnings.push('Druck-Nichtlinearitätsanteile 2./3. Ordnung vorhanden: Angaben gelten für die eingestellten Endpunkte.');
  if(tempCorrectionConstant)warnings.push('DSP_T enthält nur T0 (konstante Temperatur). Absolute Temperaturen lassen sich daraus nicht zurückrechnen.'+
   (manualBoth?' Die manuell angegebenen ADC_T-Werte werden stattdessen für den Druckvergleich verwendet.':' TK0/TKE sind ohne zwei gemessene ADC_T-Werte nicht bestimmbar.'));
  return {ok:true,settings:{pmin,pmax,ta,tb,vdd,limit:explicitDsp?Math.max(Math.abs(dspMin),Math.abs(dspMax)):limit,dspMin,dspMax,pressureUnit,pga1,pga2,supply,offsetSteps,offsetStage,
    adcGain,adcGainSource,adcGainProfile,adcConfig,
    sign1,sign2,signAdc,sF,sO,tF,tO,post,postGain,postOffset,
    temperatureActive:!!(cfg&0x1000),temperatureModel:tempModel,factoryTemp,scoeff,tcoeff,
    pressureTempIndependent,tempCorrectionConstant,fixedTemperatureC,manualTemperatureInputs:rawInputs,manualBoth},
   rows,hasPhysical,tk0,tk0Bar,tkr,tk0PercentFsoPerK,tkePpmPerK,adcSpan,analog,warnings:[...new Set(warnings)]};
 }

 // Explain unavailable readings without inventing original measurements.
 function missingExplanations(r){
  if(!r?.ok)return [];
  const items=[],cfg=r.settings,rows=r.rows;
  const missingT=rows.some(row=>!finite(row.adcT));
  const missingS=rows.some(row=>row.endpoints.some(p=>!finite(p.adcDigits)));
  const missingBridge=rows.some(row=>!finite(row.zero)||!finite(row.span));
  if(missingT){
   const reason=cfg.tempCorrectionConstant?
    'Im NVM ist nur ein fester Temperaturwert hinterlegt. Es fehlen gemessene ADC_T-Werte bei den eingestellten Temperaturen.':
    !cfg.tF?'Die Temperaturskalierung fehlt. Benötigt werden passende gemessene ADC_T-Werte.':
    'Die Temperaturkennlinie liefert keinen eindeutigen Rohwert. Benötigt werden die damals gemessenen ADC_T-Werte.';
   items.push({name:'Temperatur-Rohwerte (ADC_T)',reason});
  }
  if(missingS){
   const reason=(!cfg.sF||cfg.scoeff.every(c=>c===0))?
    'Im NVM fehlt eine nutzbare Druckkalibrierung.':
    !cfg.pressureTempIndependent&&rows.some(row=>!finite(row.tempNorm))?
    'Für diese Temperaturpunkte fehlen passende ADC_T-Messwerte.':
    'Die Druckkennlinie ist nicht eindeutig umkehrbar. Hilfreich wären die ursprünglichen Druck- und ADC_S-Messwerte.';
   items.push({name:'Druck-Rohwerte (ADC_S)',reason});
  }
  if(missingBridge&&!missingS)
   items.push({name:'Nullpunkt / Spanne in mV/V',
    reason:!cfg.adcGain?'Die drei ADC-Filterregister sind keinem Elmos-Profil zuordenbar. Der ADC-Faktor AADC muss zuerst aus der Originalsoftware bestätigt und manuell eingetragen werden.':'Die Verstärker- oder Brückeneinstellungen im NVM reichen für eine eindeutige Rückrechnung nicht aus.'});
  if(!finite(r.tk0)||!finite(r.tkr)){
   const reason=cfg.pressureTempIndependent?
    'Im Druckabgleich ist keine Temperaturabhängigkeit hinterlegt. Für echte Temperaturabweichungen wären Druckmessungen bei zwei Temperaturen nötig.':
    missingT?'Es fehlen verwertbare Temperaturwerte für beide Bezugstemperaturen.':
    'Die Druckwerte lassen sich nicht bei beiden Temperaturen vollständig zurückrechnen.';
   items.push({name:'Temperaturgang (TK0 / TKE)',reason});
  }
  items.push({name:'Ursprünglicher Druckbereich / Prüfpunkte',
   reason:'Nicht eindeutig im NVM gespeichert. Der Rechner verwendet deinen eingegebenen Druckbereich; die Originalwerte stehen im Kalibrierprotokoll.'});
  return items;
 }
 function dom(tag,text,cls) {
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  if(text!==undefined)n.textContent=text;
  return n;
 }

 function formulaButton(root,key,label){
  const btn=dom('button','ⓘ','nvmrecon-formula-trigger');
  btn.type='button';btn.title='Berechnung und Formel anzeigen';
  btn.setAttribute('aria-label','Berechnung für '+label+' anzeigen');
  btn.addEventListener('click',()=>openFormula(root,key));
  return btn;
 }
 function openFormula(root,key){
  const dialog=root.querySelector('.nvmrecon-formula-dialog');
  const content=dialog?.querySelector('.nvmrecon-formula-content');
  if(!dialog||!content)return;
  content.replaceChildren();
  const state=root._nvmState,selected=calculatorSource(state);
  const trace=(typeof ELMOS_NVM_TRACE!=='undefined'&&state.last?.ok&&selected.words)?
   ELMOS_NVM_TRACE.trace(key,state.last,selected.words):null;
  if(!trace){
   content.appendChild(dom('p','Keine Berechnung verfügbar. Bitte zuerst RAM oder NVM laden.','nvmrecon-muted'));
   if(!dialog.open)dialog.showModal();
   return;
  }
  if(selected.kind==='ram')for(const step of trace.steps)for(const key of ['title','formula','substitution','description'])if(typeof step[key]==='string')step[key]=step[key].replace(/NVM/g,'RAM-Modell');
  if(selected.kind==='ram'){trace.summary=trace.summary.replace(/NVM/g,'RAM');trace.note=trace.note.replace(/NVM/g,'RAM');}
  content.appendChild(dom('div','SO WIRD DER WERT BERECHNET','nvmrecon-formula-eyebrow'));
  content.appendChild(dom('h2',trace.title,'nvmrecon-formula-title'));
  content.appendChild(dom('p',trace.summary,'nvmrecon-formula-summary'));
  content.appendChild(dom('div',trace.result,'nvmrecon-formula-final'));
  const steps=dom('ol',undefined,'nvmrecon-formula-steps');
  for(const item of trace.steps){
   const li=dom('li');
   li.append(dom('h3',item.title));
   if(typeof ELMOS_FORMULA_VIEW!=='undefined')li.appendChild(ELMOS_FORMULA_VIEW.comparison(item.formula,item.substitution));
   else li.append(dom('code',item.formula,'nvmrecon-formula-equation'),dom('div',item.substitution,'nvmrecon-formula-values'));
   if(item.description)li.appendChild(dom('p',item.description,'nvmrecon-formula-description'));
   steps.appendChild(li);
  }
  content.appendChild(steps);
  content.appendChild(dom('p',trace.note,'nvmrecon-formula-disclaimer'));
  const link=dom('a','Alle Formeln und Begriffe ausführlich erklärt ↗','nvmrecon-formula-guide');
  link.href='wiki.html#formel-'+trace.section;link.target='_blank';link.rel='noopener noreferrer';
  content.appendChild(link);
  if(!dialog.open)dialog.showModal();
 }
 const css = [
 '.nvmrecon-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:9px;margin:12px 0}',
 '.nvmrecon-grid label{display:flex;flex-direction:column;gap:3px;font-size:12px}',
 '.nvmrecon-grid input{width:100%;min-width:0;padding:8px;box-sizing:border-box}',
 '.nvmrecon-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:9px;margin:10px 0}',
 '.nvmrecon-metric{border:1px solid var(--border,#cbd5e1);border-radius:9px;padding:10px;background:rgba(125,125,125,.045)}',
 '.nvmrecon-metric small{display:block;color:var(--muted,#666);margin:2px 0 5px}',
 '.nvmrecon-metric strong{font-size:18px;overflow-wrap:anywhere}',
 '.nvmrecon-table{width:100%;border-collapse:collapse;font-size:12px}',
 '.nvmrecon-table td,.nvmrecon-table th{padding:7px 9px;border-bottom:1px solid var(--border,#ccd);text-align:left}',
 '.nvmrecon-table th{font-weight:600}',
 '.nvmrecon-warnings{font-size:12px;line-height:1.55;margin:8px 0}',
 '.nvmrecon-muted{font-size:12px;opacity:.8;line-height:1.5}',
 '.nvmrecon-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
 '.nvmrecon-actions input[type=file]{max-width:230px;font-size:12px}',
 '.nvmrecon-error{border:1px solid #b65c3a;border-radius:8px;padding:10px;margin:8px 0;background:rgba(185,78,45,.07);font-size:13px;line-height:1.5}',
 '.nvmrecon-error p{margin:6px 0 0}',
 '.nvmrecon-error ul{margin:6px 0;padding-left:20px}',
 '.nvmrecon-warnings summary{cursor:pointer}'
 ].join('\n');
 let styleAdded=false;
 function render(root,verifiedWords,liveInfo={}){
  if(!root)return;
  if(!styleAdded){const style=dom('style');style.textContent=css;document.head.appendChild(style);styleAdded=true}
  if(!root._nvmInit){
   root._nvmInit=true;
   root._nvmState={live:null,offline:null,preferred:'file',connected:false,busy:false,liveMeta:null,sourceKey:null,fileUid:null,limitEdited:false,reference:null,profileFile:null,profileFileError:null,profileKey:null,profileLocked:{},profileCurrent:null,profileOverride:false,sessionProfile:null,readNotice:'',readError:false,reading:false,fileName:null,fileError:null,fileNotice:'',fileKind:null,opts:{pmin:0,pmax:100,ta:25,tb:75,vdd:5,limit:null,tempModel:'auto',pressureUnit:'%',adcGain:null},last:null};
   const heading=dom('h3','Datenquelle & Referenzen','nvmrecon-section-title');
   const detail=dom('p','Beim Öffnen wird das aktuelle RAM des verbundenen Sensors gelesen. Die Rückrechnung erfolgt lokal; NVM und JSON-Dateien sind weiterhin optional verfügbar.','nvmrecon-muted nvmrecon-intro');
   const actions=dom('div',undefined,'nvmrecon-actions');
   const file=dom('input');file.type='file';file.accept='.json,application/json';
   file.id='nvmReconFile';file.setAttribute('aria-label','NVM-Backup JSON lokal öffnen');
   const ramRead=dom('button','↻ RAM aktualisieren','nvmrecon-read-sensor primary');
   ramRead.id='nvmReconReadRam';ramRead.type='button';ramRead.title='Aktuelle RAM-Konfiguration lesen, ohne NVM-Zugriff';
   const read=dom('button','NVM auslesen','nvmrecon-read-sensor');
   read.id='nvmReconReadSensor';read.type='button';
   read.title='Optional: 64 NVM-Wörter direkt vom angeschlossenen Sensor lesen und prüfen';
   const upload=dom('button','NVM / Komplettabgleich laden','nvmrecon-upload');
   upload.type='button';upload.setAttribute('aria-controls',file.id);
   upload.addEventListener('click',()=>file.click());
   const clear=dom('button','Datei entfernen','nvmrecon-clear');clear.type='button';clear.disabled=true;
   clear.addEventListener('click',()=>{
    const state=root._nvmState;state.offline=null;state.fileUid=null;state.fileName=null;state.fileError=null;state.fileNotice='';state.fileKind=null;
    state.profileFile=null;state.profileFileError=null;
    state.preferred=state.ram?'ram':'eeprom';file.value='';draw(root);
   });
   const useFile=dom('button','Datei verwenden','nvmrecon-use-file');useFile.type='button';useFile.hidden=true;
   useFile.onclick=()=>{root._nvmState.preferred='file';draw(root);};
   actions.append(ramRead,read,upload,file,useFile,clear,dom('span','RAM live · NVM optional · JSON offline','nvmrecon-actions-hint'));
   const importFeedback=dom('p',undefined,'nvmrecon-import-feedback');
   importFeedback.setAttribute('role','status');importFeedback.setAttribute('aria-live','polite');
   importFeedback.hidden=true;
   const feedback=dom('p',undefined,'nvmrecon-read-feedback');
   feedback.setAttribute('role','status');feedback.hidden=true;

   file.addEventListener('change',async()=>{
    const f=file.files?.[0];if(!f)return;
    try{
     if(f.size>40*1024*1024)throw Error('Datei zu gross (max. 40 MB).');
     const parseProfile=typeof ELMOS_NVM_PROFILE!=='undefined'?
      (data,name)=>ELMOS_NVM_PROFILE.fromFile(data,name):null;
     const imported=parseNvmImport(JSON.parse(await f.text()),f.name,parseProfile);
     const state=root._nvmState;
     state.offline=imported.words;
     state.fileUid=imported.uid;
     state.profileFile=imported.profile;
     state.profileKey=null;
     state.profileFileError=imported.profileWarning;
     state.limitEdited=false;
     state.preferred='file';
     state.readNotice='';
     state.fileName=f.name;
     state.fileKind=imported.full?'complete':'nvm';
     state.fileError=null;
     state.fileNotice=(imported.full?'Komplettabgleich':'EEPROM-Backup')+
      ' geladen: 64 von 64 Wörtern'+(imported.uid?' · UID '+imported.uid:'')+
      '. '+(imported.crc8Valid&&imported.crc16Valid?'CRC8 und CRC16 bestätigt. ':
       'Rohabbild zur Diagnose · '+[!imported.crc8Valid?'CRC8 ungültig':null,!imported.crc16Valid?'CRC16 ungültig':null].filter(Boolean).join(', ')+'. ')+
      (imported.noPressureCalibration?
       'Keine gespeicherte Druckkalibrierung erkannt (S_F und S0–S15 sind 0).':
       'Kalibrierregister vorhanden; Werte werden unten ausgewertet.')+
      (imported.profileWarning?' '+imported.profileWarning:'');
     draw(root);
    }catch(e){
     const state=root._nvmState;
     // Never destroy the previously imported good backup on a bad selection.
     state.fileError='Dateiimport fehlgeschlagen: '+String(e.message);
     state.fileNotice='';
     draw(root);
    }finally{
     // Selecting the same file again must always cause another change event.
     file.value='';
    }
   });
   const profileInput=dom('input');profileInput.type='file';profileInput.accept='.json,application/json';
   profileInput.id='nvmReconProfileFile';profileInput.setAttribute('aria-label','Kalibrierprofil aus JSON laden');
   const profileUpload=dom('label','Kalibrierprofil laden','nvmrecon-profile-upload');profileUpload.htmlFor=profileInput.id;
   actions.append(profileUpload,profileInput);
   profileInput.addEventListener('change',async()=>{
    const input=profileInput.files?.[0];if(!input)return;
    try{
     if(input.size>1024000)throw Error('Datei ist zu gross.');
     if(typeof ELMOS_NVM_PROFILE==='undefined')throw Error('Profilmodul nicht geladen.');
     const profile=ELMOS_NVM_PROFILE.fromFile(JSON.parse(await input.text()),input.name);
     const st=root._nvmState;st.profileFile=profile;st.profileFileError=null;st.profileKey=null;
     st.profileOverride=false;draw(root);
    }catch(e){root._nvmState.profileFileError=String(e.message);draw(root)}
   });
   actions.appendChild(importFeedback);
   const grid=dom('div',undefined,'nvmrecon-grid');
   const modelGrid=dom('div',undefined,'nvmrecon-grid');
   const fields=[['pmin','Druck min. [%]','0'],['pmax','Druck max. [%]','100'],
    ['ta','Temperatur 1 [°C]','25'],['tb','Temperatur 2 [°C]','75'],
    ['limit','DSP-Endwert',''],['adcGain','AADC manuell (optional)','']];
   for(const [key,title,value] of fields){
    const label=dom('label',title),input=dom('input');input.type='number';input.step=key==='limit'?'1':'any';
    input.value=value;input.dataset.key=key;label.dataset.profileKey=key;
    if(key==='adcGain'){input.placeholder='Automatisch';input.min='0.05';input.max='2';input.step='0.000001';input.title='Nur nötig, wenn CFG_ADC/CFG_LP0/CFG_LP1 nicht in Elmos-Tabelle 7.5-1 stehen. Wert aus Originalsoftware verwenden.'}
    input.addEventListener('input',()=>{
     root._nvmState.opts[key]=key==='adcGain'?(input.value.trim()===''?null:Number(input.value)):Number(input.value);
     if(key==='limit')root._nvmState.limitEdited=true;draw(root)
    });
    label.appendChild(input);(key==='adcGain'?modelGrid:grid).appendChild(label);
   }
   const modelLabel=dom('label','Temperaturmodell'),modelSelect=dom('select');
   for(const [value,name] of [['auto','Automatisch'],['an0203','AN0203-Abgleich'],['factory','Werkprofil 0,01 °C']]){
    const option=dom('option',name);option.value=value;modelSelect.appendChild(option);
   }
   modelSelect.addEventListener('change',()=>{root._nvmState.opts.tempModel=modelSelect.value;draw(root)});
   modelSelect.dataset.key='tempModel';
   modelLabel.dataset.profileKey='tempModel';
   modelLabel.appendChild(modelSelect);modelGrid.appendChild(modelLabel);
   const digitalBox=dom('fieldset',undefined,'nvmrecon-digital-range');digitalBox.hidden=true;
   const digitalHeader=dom('div',undefined,'nvmrecon-digital-header');
   digitalHeader.append(dom('strong','Digitaler DSP-Bereich (I²C)'),dom('span','Automatische Übernahme','nvmrecon-digital-auto'));
   const digitalGrid=dom('div',undefined,'nvmrecon-grid nvmrecon-digital-grid');
   for(const [key,title] of [['min','DSP bei 0 % Druck [Digits]'],['max','DSP bei 100 % Druck [Digits]']]){
    const label=dom('label',title),input=dom('input');input.type='number';input.step='1';input.min='-32768';input.max='32767';input.dataset.digitalKey=key;
    const pct=dom('small','—','nvmrecon-digital-pct');pct.dataset.digitalPct=key;label.append(input,pct);digitalGrid.append(label);
   }
   const digitalSummary=dom('div',undefined,'nvmrecon-digital-summary');
   digitalSummary.append(dom('span','DSP-Hub','nvmrecon-digital-label'),dom('strong','—','nvmrecon-digital-hub'),dom('small','—','nvmrecon-digital-span'));
   digitalGrid.append(digitalSummary);
   const digitalNote=dom('p',undefined,'nvmrecon-digital-note');digitalNote.setAttribute('role','status');
   const digitalFields=()=>['min','max'].map(k=>digitalGrid.querySelector('[data-digital-key="'+k+'"]'));
   const preview=()=>{
    const [lo,hi]=digitalFields(),min=lo.value.trim()===''?NaN:Number(lo.value),max=hi.value.trim()===''?NaN:Number(hi.value);
    renderDigitalRangeValues(digitalBox,min,max);
    return {min,max,valid:validDigitalEndpoints(min,max)};
   };
   const commit=()=>{
    const st=root._nvmState,{min,max,valid}=preview();
    if(!valid){digitalNote.textContent='Ungültiger DSP-Bereich. Die letzte gültige Vorgabe bleibt aktiv.';return;}
    if(st.preferred==='ram'&&calculatorSource(st).kind==='ram'&&!st.busy&&!st.reading){
     st.ramDigital={min,max,kind:'ram-local'};draw(root);return;
    }
    if(st.busy||!st.connected||calculatorSource(st).kind!=='eeprom'||st.liveMeta?.iface!=='i2c'||!saveDigitalRange(st.live,st.liveMeta.uid,min,max,(k,v)=>localStorage.setItem(k,v))){digitalNote.textContent='DSP-Bereich konnte nicht gespeichert werden. Die letzte gültige Vorgabe bleibt aktiv.';return;}
    draw(root);window.dispatchEvent(new Event('elmos-digital-range-change'));
   };
   for(const input of digitalFields()){
    input.addEventListener('input',()=>{const p=preview();digitalNote.textContent=p.valid?'Änderung wird beim Verlassen des Feldes automatisch übernommen.':'Ungültiger DSP-Bereich. Die letzte gültige Vorgabe bleibt aktiv.';});
    input.addEventListener('change',commit);
    input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();input.blur();}});
   }
   digitalBox.append(digitalHeader,digitalGrid,digitalNote);
   const origin=dom('p',undefined,'nvmrecon-reference-hint');
   origin.hidden=true;
   const profileDetails=dom('details',undefined,'nvmrecon-profile-details');
   profileDetails.appendChild(dom('summary','Kalibrierprofil & ursprüngliche Messpunkte','nvmrecon-profile-summary'));
   const unitLabel=dom('label','Druckeinheit (nicht im NVM gespeichert)','nvmrecon-pressure-unit-label');
   const unitSelect=dom('select');
   unitSelect.className='nvmrecon-pressure-unit';unitSelect.dataset.key='pressureUnit';
   for(const unit of ['bar','mbar','kPa','psi','%']){
    const item=dom('option',unit);item.value=unit;unitSelect.appendChild(item);
   }
   unitSelect.addEventListener('change',()=>{
    root._nvmState.opts.pressureUnit=unitSelect.value;draw(root);
   });
   unitLabel.appendChild(unitSelect);
   const profileStatus=dom('div',undefined,'nvmrecon-profile-status');
   const profileToolbar=dom('div',undefined,'nvmrecon-profile-toolbar');
   const profileRemove=dom('button','Geladenes Profil entfernen','nvmrecon-profile-remove');
   profileRemove.type='button';
   profileRemove.addEventListener('click',()=>{
    const st=root._nvmState;
    st.profileFile=null;st.profileFileError=null;st.profileOverride=false;st.profileKey=null;
    profileInput.value='';draw(root);
   });
   const unlock=dom('button','Fixwerte manuell ändern','nvmrecon-profile-unlock');
   unlock.type='button';
   unlock.addEventListener('click',()=>{
    const st=root._nvmState;st.profileOverride=!st.profileOverride;
    if(!st.profileOverride){st.profileKey=null;st.limitEdited=false;}
    draw(root);
   });
   const sessionButton=dom('button','Aktuellen RAM-Abgleich übernehmen','nvmrecon-session-use');
   sessionButton.type='button';
   sessionButton.addEventListener('click',()=>{
    const st=root._nvmState;
    if(st.sessionProfile){st.profileFile=st.sessionProfile;st.profileKey=null;st.profileOverride=false;draw(root)}
   });
   profileToolbar.append(profileRemove,unlock,sessionButton);
   const pointList=dom('div',undefined,'nvmrecon-profile-points');
   profileDetails.append(profileStatus,unitLabel,profileToolbar,pointList);
   const advanced=dom('details',undefined,'nvmrecon-warnings nvmrecon-advanced');
   advanced.appendChild(dom('summary','Erweitert: Temperaturmodell, AADC und gemessene ADC_T-Werte'));
   advanced.appendChild(modelGrid);
   advanced.appendChild(dom('p','Wenn T0–T3 keine umkehrbare Temperaturkennlinie bilden, lassen sich die normierten Temperaturwerte direkt aus gemessenen ADC_T-Rohwerten berechnen. Für TK0/TKE sind zwei echte ADC_T-Messungen bei den eingetragenen Temperaturen erforderlich.','nvmrecon-muted'));
   const advancedGrid=dom('div',undefined,'nvmrecon-grid');
   for(const [key,labelText] of [['adcT1','ADC_T bei Temperatur 1 [Digits]'],['adcT2','ADC_T bei Temperatur 2 [Digits]']]){
    const label=dom('label',labelText),input=dom('input');input.type='number';input.step='1';
    input.min='-32768';input.max='32767';input.step='0.5';input.placeholder='Optional, leer = aus NVM';
    input.dataset.key=key;label.dataset.profileKey=key;
    input.addEventListener('input',()=>{root._nvmState.opts[key]=input.value.trim()===''?null:Number(input.value);draw(root)});
    label.appendChild(input);advancedGrid.appendChild(label);
   }
   advanced.appendChild(advancedGrid);
   const status=dom('div','Noch keine Datenquelle gewählt','nvmrecon-status nvmrecon-source-empty');
   status.setAttribute('role','status');status.setAttribute('aria-live','polite');
   const result=dom('div');result.className='nvmrecon-result';
   const explain=dom('details',undefined,'nvmrecon-explain');
   explain.append(dom('summary','Grenzen der Rückrechnung'),
    dom('p','Der ursprüngliche Druckbereich, die Prüfpunkte und echte unkalibrierte Messwerte werden durch das NVM allein nicht eindeutig gespeichert. TK0/TKE sind modellbasierte Rückrechnungen, keine unabhängige Sensormessung.','nvmrecon-muted'));
   const setup=dom('section',undefined,'nvmrecon-setup');
   setup.append(heading,detail,actions,feedback,grid,digitalBox,origin,profileDetails,advanced);
   const missing=dom('section',undefined,'nvmrecon-missing');
   missing.hidden=true;
   const dialog=dom('dialog',undefined,'nvmrecon-formula-dialog');
   dialog.setAttribute('aria-label','Rechenweg und Formel');
   const close=dom('button','Schliessen ×','nvmrecon-formula-close');
   close.type='button';close.setAttribute('aria-label','Berechnungsdetails schliessen');
   close.addEventListener('click',()=>dialog.close());
   dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close()});
   dialog.append(close,dom('div',undefined,'nvmrecon-formula-content'));
   root.append(setup,status,result,explain,missing,dialog);
  }
  const state=root._nvmState;
  state.live=validWords(verifiedWords)?verifiedWords.slice():null;
  state.connected=!!liveInfo?.connected;
  state.busy=!!liveInfo?.busy;
  state.liveMeta=state.live&&liveInfo?.uid?{uid:liveInfo.uid,readAt:liveInfo.readAt??null,iface:liveInfo.iface??null}:null;
  state.sessionProfile=liveInfo?.sessionProfile||null;
  draw(root);
 }
 function renderDigitalRangeValues(box,min,max){
  const valid=validDigitalEndpoints(min,max);
  for(const [key,value] of [['min',min],['max',max]])box.querySelector('[data-digital-pct="'+key+'"]').textContent=Number.isInteger(value)&&value>=-32768&&value<=32767?((value+32768)/65535*100).toFixed(2)+' % Digitalbereich':'—';
  box.querySelector('.nvmrecon-digital-hub').textContent=valid?(max-min).toLocaleString('de-CH')+' Digits':'—';
  box.querySelector('.nvmrecon-digital-span').textContent=valid?((max-min)/65535*100).toFixed(2)+' % Ausnutzung':'Ungültiger Bereich';
 }
 function draw(root){
  const state=root._nvmState,status=root.querySelector('.nvmrecon-status'),
   box=root.querySelector('.nvmrecon-result'),missing=root.querySelector('.nvmrecon-missing');
  box.replaceChildren();
  if(missing){missing.replaceChildren();missing.hidden=true;}
  const selected=calculatorSource(state),words=selected.words,isRam=selected.kind==='ram';
  const sourceUid=isRam?state.ram.uid:selected.kind==='eeprom'?state.liveMeta?.uid:state.fileUid;
  const readLocal=key=>{try{return localStorage.getItem(key)}catch{return null}};
  const reference=words&&!isRam?referenceMetadata(words,sourceUid,readLocal):null;
  const sourceKey=words?[selected.kind,sourceUid||'',words.join(','),selected.kind==='file'?state.fileName||'':''].join('|'):null;
  const profileModule=typeof ELMOS_NVM_PROFILE!=='undefined'?ELMOS_NVM_PROFILE:null;
  const archiveApi=typeof window!=='undefined'?window.ELMOS_ARCHIVE:null;
  if(state.archiveKey!==sourceKey){
   state.archiveKey=sourceKey;state.archiveProfile=null;
   if(words&&!isRam&&sourceUid&&archiveApi?.findDisplayCalibration){
    const requestedKey=sourceKey,snapshot=words.slice();
    Promise.resolve().then(()=>archiveApi.findDisplayCalibration(sourceUid,snapshot[63])).then(saved=>{
     if(state.archiveKey!==requestedKey||!saved||!Array.isArray(saved.nvmWords)||
        !saved.nvmWords.every((w,i)=>w===snapshot[i])||saved.nvmWords.length!==64)return;
     const p=profileModule?.fromSaved(saved,sourceUid,snapshot[63]);
     if(p){state.archiveProfile={...p,name:saved.sourceFile||p.name};draw(root)}
    }).catch(()=>{});
   }
  }
  const candidates=[state.profileFile,state.archiveProfile,reference?.savedProfile,
   selected.kind==='eeprom'&&state.sessionProfile?.verified?state.sessionProfile:null].filter(Boolean);
  const compatibilityOf=p=>{
   if(isRam)return {ok:false,verified:false,reason:'Für die RAM-Rückrechnung werden gespeicherte Profilreferenzen nicht automatisch als bestätigt übernommen.'};
   const check=profileModule?.match(p,words,sourceUid)||{ok:false,verified:false};
   if(check.ok&&p.nvmWords&&(!words||p.nvmWords.length!==64||!p.nvmWords.every((w,i)=>w===words[i])))
    return {ok:false,verified:false,reason:'Die 64 NVM-Wörter stimmen nicht mit dem Profil überein.'};
   return check;
  };
  const profile=candidates.find(p=>compatibilityOf(p).ok&&compatibilityOf(p).verified)||
   (state.profileFile&&compatibilityOf(state.profileFile).ok?state.profileFile:null);
  const compatibility=profile?compatibilityOf(profile):{ok:false,verified:false};
  const profileProblem=state.profileFile&&!compatibilityOf(state.profileFile).ok?
   compatibilityOf(state.profileFile).reason:null;
  const profileLimit=compatibility.verified&&validLimit(profile?.fields?.limit)?profile.fields.limit:reference?.profileLimit;
  // Infer from the SELECTED image only; reject automatic targets for bad CRC.
  const calibration=typeof require==='function'?require('./calibration.js'):ELMOS_CAL;
  const crcOK=!!words&&!isRam&&calibration.crc8(words)===(words[15]>>>8)&&calibration.crc16(words)===words[63];
  const canInfer=crcOK&&words[34]!==0&&words.slice(35,51).some(Boolean)&&(readLocal('elmos-dsp-auto-standard-v1')!=='0');
  const ramInference=isRam?standardPressureReference(words):null;
  const choice=isRam?{limit:ramInference?.limit??25000,limitSource:ramInference?'ram-aodo':'ram-assumed'}:words&&crcOK?resolveReference(words,profileLimit,canInfer):null;
  const profileKey=JSON.stringify([sourceKey,profile?.kind,profile?.uid,profile?.crc,profile?.fields,profile?.recordedAt,choice?.limit,choice?.limitSource,choice?.profileLimit]);
  if(sourceKey!==state.sourceKey||profileKey!==state.profileKey){
   const changedSource=sourceKey!==state.sourceKey,oldLimit=state.opts.limit;
   if(changedSource){state.profileOverride=false;state.limitEdited=false;state.ramDigital=null;state.sourceKey=sourceKey}
   state.profileKey=profileKey;
   if(changedSource||!state.profileOverride){
    // Never inherit pressure, temperature, ADC_T or VDD from another sensor/file.
    state.opts={pmin:0,pmax:100,ta:25,tb:75,vdd:5,limit:null,tempModel:'auto',pressureUnit:'%',adcT1:null,adcT2:null,adcGain:null};
    state.profileLocked={};
    if(profile){
     state.profileLocked={...profile.fields};
     delete state.profileLocked.limit;
     delete state.profileLocked.vdd;
     for(const [key,value] of Object.entries(state.profileLocked)){
      if(!['pmin','pmax','ta','tb','adcT1','adcT2','tempModel','pressureUnit'].includes(key))continue;
      state.opts[key]=value;
     }
    }
    // Do not silently map the reconstructed percentage to a conflicting physical range.
    if(choice?.decision?.useStandard&&choice.profileLimit!==null&&choice.decision.delta>100){
     state.opts.pmin=0;state.opts.pmax=100;state.opts.pressureUnit='%';
     for(const key of ['pmin','pmax','pressureUnit'])delete state.profileLocked[key];
    }
    state.opts.limit=state.limitEdited?oldLimit:choice?.limit??null;
    if(!state.limitEdited&&validLimit(choice?.limit))state.profileLocked.limit=choice.limit;
    for(const key of ['pmin','pmax','ta','tb','vdd','limit','adcT1','adcT2','tempModel','adcGain']){
     const control=root.querySelector('[data-key="'+key+'"]');
     if(control)control.value=state.opts[key]==null?'':String(state.opts[key]);
    }
   }
  }
  state.profileCurrent=profile;
  state.reference=reference;
  state.referenceChoice=choice;
  const isDigital=state.connected&&(isRam?state.sensorContext?.iface==='i2c':selected.kind==='eeprom'&&state.liveMeta?.iface==='i2c'&&crcOK);
  const digitalRef=isDigital?(isRam?(state.ramDigital??(ramInference?{min:-ramInference.limit,max:ramInference.limit,kind:'ram-local'}:{...DIGITAL_DEFAULT})):resolveDigitalRange(words,sourceUid,readLocal,choice?.limit)):null;
  if(digitalRef){state.opts.dspMin=digitalRef.min;state.opts.dspMax=digitalRef.max;}else{delete state.opts.dspMin;delete state.opts.dspMax;}
  const digitalBox=root.querySelector('.nvmrecon-digital-range');
  if(digitalBox){
   digitalBox.hidden=!isDigital;digitalBox.disabled=state.busy;
   const key=JSON.stringify([sourceKey,digitalRef]);
   if(state.digitalUiKey!==key){state.digitalUiKey=key;for(const k of ['min','max'])digitalBox.querySelector('[data-digital-key="'+k+'"]').value=digitalRef?String(digitalRef[k]):'';}
   if(digitalRef){
    renderDigitalRangeValues(digitalBox,digitalRef.min,digitalRef.max);
    digitalBox.querySelector('.nvmrecon-digital-note').textContent=isRam?'RAM-Rechenvorgabe · nur in diesem Rechner, nicht im Sensor gespeichert':digitalRef.kind==='i2c-profile'?'Aktiv · passendes Abgleichprofil':digitalRef.kind==='i2c-manual'?'Aktiv · eigene Vorgabe, nur Anzeige und Rückrechnung':'Aktiv · 10–90 %-Standard automatisch angenommen, nur Anzeige und Rückrechnung';
   }
  }
  const limitLabel=root.querySelector('[data-profile-key="limit"]');if(limitLabel)limitLabel.hidden=isDigital;
  // Only fields explicitly provided by a profile are read-only. All other
  // references (including default end points) remain editable.
  const singleTemperature=!!words&&words.slice(35,51).every((c,i)=>i%4===0||c===0);
  for(const key of ['pmin','pmax','ta','tb','limit','tempModel','adcT1','adcT2']){
   const control=root.querySelector('[data-key="'+key+'"]');
   if(!control)continue;
   const locked=profile&&Object.hasOwn(state.profileLocked,key)&&!state.profileOverride;
   const unused=singleTemperature&&(key==='tb'||key==='adcT2');
   control.disabled=!!locked||unused;
   if(key==='tb'||key==='adcT2'){
    if(unused)control.value='';
    else if(control.dataset.unused==='true')control.value=state.opts[key]==null?'':String(state.opts[key]);
    control.dataset.unused=String(unused);
   }
   const label=control.closest('label');
   if(label){
    label.classList.toggle('nvmrecon-profile-fixed',!!locked||unused);
    label.title=unused?'Nicht benötigt: Druckabgleich ohne temperaturabhängige Koeffizienten.':locked?'Fixwert aus '+profile.name+'. Über «Kalibrierprofil & Messpunkte» entsperren.':'';
   }
  }
  for(const key of ['pmin','pmax']){
   const label=root.querySelector('[data-profile-key="'+key+'"]');
   if(label)label.firstChild.textContent=(key==='pmin'?'Druck min.':'Druck max.')+
    ' ['+(state.opts.pressureUnit||'bar')+']';
  }
  const details=root.querySelector('.nvmrecon-profile-details');
  const summary=root.querySelector('.nvmrecon-profile-summary');
  const profileStatus=root.querySelector('.nvmrecon-profile-status');
  const pointsContainer=root.querySelector('.nvmrecon-profile-points');
  const unitControl=root.querySelector('.nvmrecon-pressure-unit');
  if(unitControl){
   unitControl.value=state.opts.pressureUnit||'bar';
   unitControl.disabled=!!(profile&&Object.hasOwn(state.profileLocked,'pressureUnit')&&!state.profileOverride);
  }
  const profileRemove=root.querySelector('.nvmrecon-profile-remove');
  const profileUnlock=root.querySelector('.nvmrecon-profile-unlock');
  const sessionButton=root.querySelector('.nvmrecon-session-use');
  if(profileRemove)profileRemove.hidden=!state.profileFile;
  if(profileUnlock){
   profileUnlock.hidden=!profile;
   profileUnlock.textContent=state.profileOverride?'Profil-Fixwerte wieder sperren':'Fixwerte manuell ändern';
  }
  if(sessionButton)sessionButton.hidden=!state.sessionProfile?.points?.length||!!state.profileFile||
   !!reference?.savedProfile||!!state.sessionProfile?.verified;
  if(summary)summary.textContent=profile?
   'Kalibrierprofil · '+Object.keys(state.profileLocked).filter(k=>k!=='pressureUnit').length+
   ' Fixwerte · '+(profile.points?.length||0)+' Messpunkte · Druckeinheit':
   'Kalibrierprofil, Messpunkte & Druckeinheit';
  if(profileStatus){
   let text=profile?
    (profile.kind==='saved'?'Bestätigter Abgleich: Chip-UID und NVM-Prüfsumme stimmen überein.':
     compatibility.verified?'Profil gehört zum aktuell gelesenen NVM.':
     'Geladene Profilvorgabe – Übereinstimmung mit dem Chip-NVM nicht bestätigt.')+
    (state.profileOverride?' Manuelle Änderungen aktiv.':' Vorhandene Referenzwerte sind gesperrt, fehlende Angaben bleiben frei.'):'';
   if(!profile&&state.sessionProfile?.points?.length)
    text='Ein aktueller Kalibrierablauf ist im Browser vorhanden. Solange dessen NVM nicht bestätigt ist, werden die Werte nicht automatisch dem EEPROM zugeordnet.';
   if(profile)text+=' Diese Fixwerte stammen aus dem Kalibrierprofil und sind keine separaten NVM-Register.';
    if(choice?.decision?.useStandard&&choice.profileLimit!==null&&choice.decision.delta>100)text+=' Achtung: DSP-Profilwert widerspricht AODO. Der korrigierte DSP-Endwert wird verwendet; der physikalische Druckbereich ist erneut zu bestätigen.';
    if(words&&!isRam&&!crcOK)text+=' CRC ungültig: automatische DSP-Zuordnung gesperrt.';
    if(isRam)text='RAM-Rückrechnung: Druck- und Temperaturreferenzen frei einstellbar. Gespeicherte Profilreferenzen benötigen eine separate NVM-Prüfung.';
   if(profileProblem)text+=' '+profileProblem;
   if(state.profileFileError)text+=' Profilimport fehlgeschlagen: '+state.profileFileError;
   if(!text)text='Du kannst ein Kalibrierprotokoll oder eine Config-Vorlage laden. Ohne Profil bleiben die Referenzen bearbeitbar.';
   profileStatus.textContent=text;
   profileStatus.className='nvmrecon-profile-status'+(profileProblem||state.profileFileError?' is-error':'');
  }
  if(pointsContainer){
   pointsContainer.replaceChildren();
   if(profile?.points?.length){
    const table=dom('table',undefined,'nvmrecon-profile-table');
    const head=dom('tr');
    for(const col of ['#','Druck ['+(state.opts.pressureUnit||'bar')+']','Temperatur [°C]','ADC_S [Digits]','ADC_T [Digits]'])
     head.appendChild(dom('th',col));
    const thead=dom('thead');thead.appendChild(head);table.appendChild(thead);
    const tbody=dom('tbody');
    for(const [i,p] of profile.points.entries()){
     const tr=dom('tr');
     for(const value of [i+1,fmt(p.pressure,3),fmt(p.temperature,2),fmt(p.adcS,1),fmt(p.adcT,1)])
      tr.appendChild(dom('td',String(value)));
     tbody.appendChild(tr);
    }
    table.appendChild(tbody);pointsContainer.appendChild(table);
   }else pointsContainer.appendChild(dom('p','Keine ursprünglichen Messpunkte vorhanden. Nur die Referenzvorgaben sind verfügbar.','nvmrecon-muted'));
  }

  const clear=root.querySelector('.nvmrecon-clear');
  if(clear)clear.disabled=!validWords(state.offline);
  const fileUse=root.querySelector('.nvmrecon-use-file');if(fileUse)fileUse.hidden=!validWords(state.offline)||selected.kind==='file';
  const ramRead=root.querySelector('#nvmReconReadRam');
  if(ramRead){ramRead.disabled=!state.connected||state.busy||state.reading;ramRead.textContent=state.reading&&state.preferred==='ram'?'RAM wird gelesen …':'↻ RAM aktualisieren';}
  const read=root.querySelector('#nvmReconReadSensor');
  if(read){
   read.disabled=!state.connected||state.busy||state.reading;
   read.textContent=state.reading&&state.preferred!=='ram'?'NVM wird gelesen …':'NVM auslesen';
   read.title=state.connected?'Aktuelle NVM-Wörter erneut mit UID, CRC8 und CRC16 prüfen':'Zum direkten Lesen zuerst einen Sensor verbinden';
  }
  const feedback=root.querySelector('.nvmrecon-read-feedback');
  if(feedback){
   feedback.hidden=!state.readNotice;
   feedback.textContent=state.readNotice||'';
   feedback.className='nvmrecon-read-feedback'+(state.readError?' is-error':'');
  }
  const fileFeedback=root.querySelector('.nvmrecon-import-feedback');
  if(fileFeedback){
   fileFeedback.hidden=!state.fileNotice&&!state.fileError;
   fileFeedback.className='nvmrecon-import-feedback'+(state.fileError?' is-error':'');
   fileFeedback.textContent=state.fileError||state.fileNotice||'';
  }
  const origin=root.querySelector('.nvmrecon-reference-hint');
  if(origin&&isRam){
   origin.hidden=false;origin.textContent=(digitalRef?'Digitaler DSP-Bereich: '+digitalRef.min+' bis '+digitalRef.max+' Digits':state.limitEdited?'DSP-Endwert: manuell gewählt':ramInference?'DSP-Endwert aus AODO abgeleitet: ±'+ramInference.limit+' Digits':'DSP-Endwert ±25’000 Digits angenommen')+' · Referenzbedingungen sind Rechenvorgaben, keine geprüften Abgleichdaten.';
  }else if(origin&&reference){
   const limitText=digitalRef?'DSP-Bereich: '+digitalRef.min+' bis '+digitalRef.max+' Digits · '+(digitalRef.kind==='i2c-profile'?'Abgleichreferenz':'digitale Rechenvorgabe'):state.limitEdited?'DSP-Endwert: manuell gewählt · unabhängig prüfen':
    choice?.limitSource==='aodo'?'DSP-Endwert: AODO ±'+fmt(choice.comparison.inferredLimit,1)+' → ±'+choice.limit+' Digits (10–90 % VDD angenommen)'+
     (choice.profileLimit!==null?' · Profil ±'+choice.profileLimit+' · '+choice.decision.reason:''):
    choice?.limitSource==='local'?'DSP-Endwert: ±'+choice.limit+' Digits aus passendem Profil'+
     (choice.comparison?' · AODO ±'+choice.comparison.limit:' · AODO-Vergleich nicht verfügbar'):
    'DSP-Endwert unbekannt · passenden Komplettabgleich laden oder Endwert bewusst manuell eingeben';
   const tempText=profile&&Object.hasOwn(profile.fields,'tempModel')&&!state.profileOverride?
    'Temperaturmodell: aus '+(profile.kind==='saved'?'bestätigtem Abgleich':'geladenem Profil'):
    state.opts.tempModel!=='auto'?'Temperaturmodell: manuell gewählt':
    reference.temperatureSource==='factory'?'Temperaturmodell: Werkprofil anhand der Koeffizienten erkannt':
    reference.temperatureSource==='local'?'Temperaturmodell: AN0203 aus passender lokaler Kalibrierhistorie':
    'Temperaturmodell: nicht eindeutig im NVM · AN0203 wird angenommen';
   origin.textContent=digitalRef?tempText:limitText+' · '+tempText;
   origin.hidden=false;
  }else if(origin)origin.hidden=true;
  if(!words){
   status.className='nvmrecon-status nvmrecon-source-empty';
   status.textContent=state.reading?'Aktuelles RAM wird geladen …':state.connected?'Keine aktuellen RAM-Daten · RAM aktualisieren oder NVM/Datei laden.':'Kein Sensor verbunden · JSON-Backup importieren oder Sensor verbinden.';
   state.last=null;return;
  }
  status.className='nvmrecon-status nvmrecon-source-active';
  if(isRam){
   status.classList.add('nvmrecon-live-current');
   status.replaceChildren(dom('span','● AKTUELLER SENSOR · RAM','nvmrecon-source-tag'),dom('strong','UID '+state.ram.uid,'nvmrecon-source-name'),dom('span',ramCalculationAddresses.length+' RAM-Register · gelesen '+new Date(state.ram.readAt).toLocaleString('de-CH',{dateStyle:'short',timeStyle:'medium'})+' · kein NVM-Zugriff · Rechenwerte, keine Live-Messung','nvmrecon-source-hint'));
  }else if(selected.kind==='eeprom'){
   status.classList.add('nvmrecon-live-current');
   const meta=state.liveMeta;
   const dt=meta?.readAt?new Date(meta.readAt):null;
   const time=dt&&!Number.isNaN(dt.getTime())?dt.toLocaleString('de-CH',{dateStyle:'short',timeStyle:'medium'}):'Lesezeitpunkt nicht dokumentiert';
   const badge=dom('span','● AKTUELLER SENSOR · NVM','nvmrecon-source-tag');
   const name=dom('strong','Direkt vom verbundenen Sensor · '+(meta?.uid?'UID '+meta.uid:'Chip-UID geprüft'),'nvmrecon-source-name');
   const hint=dom('span','64/64 Wörter · UID / CRC8 / CRC16 geprüft · zuletzt gelesen: '+time+
    (validWords(state.offline)?' · importierte Datei nicht aktiv':''),'nvmrecon-source-hint');
   status.replaceChildren(badge,name,hint);
  }else{
   status.classList.add('nvmrecon-file-current');
   const badge=dom('span','LOKALE DATEI · NICHT LIVE','nvmrecon-source-tag');
   const name=dom('strong',state.fileName||'NVM-Backup','nvmrecon-source-name');
   const hint=dom('span','64 Wörter · '+(state.fileKind==='complete'?'verifizierter Komplettabgleich laut Export':'aus JSON importiert')+
    ' · Chip-UID aus Dateidaten geprüft; NVM-Prüfsumme nicht am Sensor erneut gelesen'+
    (state.connected?' · «Sensor-NVM auslesen» lädt den aktuellen Chipstand':' · ohne Sensorverbindung'),'nvmrecon-source-hint');
   status.replaceChildren(badge,name,hint);
  }
  if(!digitalRef&&!validLimit(state.opts.limit)){state.last=null;box.appendChild(dom('p','Kein verlässlicher DSP-Endwert verfügbar. Ohne passende Referenz oder ausdrücklich eingegebenen Endwert ist keine Brückenrückrechnung möglich.','nvmrecon-error'));return}
  const r=isRam?calculateRam(state.ram.registers,{...state.opts,bridgeOnly:true}):calculate(words,{...state.opts,bridgeOnly:true});state.last=r;
  if(!r.ok){box.appendChild(dom('p',r.error,'nvmrecon-error'));return}
  const gainText=r.settings.adcGainSource==='datasheet'?
   'ADC-Gain automatisch erkannt: AADC '+fmt(r.settings.adcGain,6)+' · '+(r.settings.adcGainProfile||'Datenblatt-Tabelle 7.5-1')+'.':
   r.settings.adcGainSource==='manual'?
   'ADC-Gain manuell: AADC '+fmt(r.settings.adcGain,6)+' · Verwendung nur für diese Rückrechnung.':
   'ADC-Gain unbekannt: Die drei ADC-Filterregister entsprechen keinem der 45 Datenblattprofile. mV/V nicht berechenbar.';
  box.appendChild(dom('p',gainText,'nvmrecon-muted nvmrecon-adc-gain-status'));
  const unavailable=[];
  if(!r.settings.sF)unavailable.push('S_F ist 0x0000. Ohne gültigen Druck-Normierungsfaktor lassen sich ADC_S, Nullpunkt, Spanne, TK0 und TKE nicht rekonstruieren.');
  if(r.settings.scoeff.every(c=>c===0))unavailable.push('Alle S0–S15 stehen auf 0x0000. Die Druck-Kennlinie fehlt im ausgewählten Datensatz.');
  if(!r.settings.tF&&!r.settings.pressureTempIndependent)unavailable.push('T_F ist 0x0000. ADC_T ist nicht eindeutig rekonstruierbar.');
  if(r.settings.tcoeff.every(c=>c===0)&&!r.settings.manualBoth&&!r.settings.pressureTempIndependent)
   unavailable.push('Alle T0–T3 stehen auf 0x0000. Für temperaturabhängige Druckkoeffizienten werden zwei gemessene ADC_T-Werte benötigt.');
  if(!r.settings.adcGain)unavailable.push('ADC-Verstärkung AADC unbekannt: CFG_ADC/CFG_LP0/CFG_LP1 '+r.settings.adcConfig.map(hex).join(' / ')+'. Die mV/V-Rückrechnung ist gesperrt. Bei einem benutzerdefinierten ADC-Filter einen unabhängig bestätigten AADC-Wert manuell eingeben.');
  if(!unavailable.length && !r.hasPhysical)unavailable.push('Die Polynomumkehr ist mit diesen Koeffizienten und Bezugspunkten nicht eindeutig möglich. Siehe Diagnosehinweise.');
  if(r.settings.tempCorrectionConstant && r.hasPhysical && !r.settings.manualBoth){
   const tempInfo=finite(r.settings.fixedTemperatureC)?' Der fest programmierte DSP_T entspricht nominell '+fmt(r.settings.fixedTemperatureC,2)+' °C; das ist keine aktuelle Temperaturmessung.':'';
   const note=dom('p','Druck-Rückrechnung erfolgreich: Der gespeicherte Druckabgleich ist temperaturunabhängig.'+tempInfo+' ADC_T, TK0 und TKE sind nicht rückrechenbar; «—» bedeutet nicht bestimmbar.','nvmrecon-note');
   box.appendChild(note);
  }
  if(unavailable.length){
   const notice=dom('section',undefined,'nvmrecon-error');
   notice.appendChild(dom('strong','Rückrechnung nicht vollständig möglich'));
   const ul=dom('ul');
   for(const item of unavailable)ul.appendChild(dom('li',item));
   notice.appendChild(ul);
   const origin=isRam?'RAM-Abbild':selected.kind==='file'?'Importdatei':'LIVE-EEPROM';
   notice.appendChild(dom('p','Datenquelle: '+origin+'. '+(isRam?'Aktuelle RAM-Einstellungen und Referenzbedingungen prüfen.':'Kontrolliere die NVM-Werte und den gespeicherten Abgleich.')));
   box.appendChild(notice);
  }
  const metricsTitle=dom('div',undefined,'nvmrecon-results-head');
  const formulaIndex=dom('a','Formeln & Erklärung ↗','nvmrecon-formula-index');
  formulaIndex.href='wiki.html#kat-math';formulaIndex.target='_blank';formulaIndex.rel='noopener noreferrer';
  metricsTitle.append(dom('h3','Berechnete Kennwerte'),formulaIndex);
  box.appendChild(metricsTitle);
  const metrics=dom('div',undefined,'nvmrecon-metrics');
  for(const [name,value,unit,sub,traceKey] of [
   ['Nullpunkt bei '+fmt(r.settings.ta,1)+' °C',r.rows[0].zero,'mV/V','Nominales Brückensignal','zero'],
   ['Spanne bei '+fmt(r.settings.ta,1)+' °C',r.rows[0].span,'mV/V','Zwischen Druck min/max','span'],
   ['TK0',r.tk0PercentFsoPerK,'% FSO/K','Nullpunktänderung bezogen auf Referenzhub','tk0'],
   ['TK0, druckbezogen',finite(r.tk0Bar)?r.tk0Bar*100:null,r.settings.pressureUnit+' / 100 K','Äquivalenter Druckoffset','tk0bar'],
   ['TKE',r.tkePpmPerK,'ppm/K','Relative Empfindlichkeitsänderung','tkr'],
   ['ADC-Spanne',r.adcSpan,'Digits','Bei Temperatur 1','adcspan']
  ]){
   const isPrimary=metrics.childElementCount<2;
   const card=dom('div',undefined,'nvmrecon-metric'+(isPrimary?' nvmrecon-metric-primary':'')+(!finite(value)?' nvmrecon-metric-unavailable':''));
   if(!finite(value))card.title='Aus den vorhandenen '+(isRam?'RAM':'NVM')+'-Daten nicht bestimmbar';
   const output=dom('div',undefined,'nvmrecon-metric-reading');
   output.append(dom('strong',fmt(value,name==='ADC-Spanne'?0:name==='TKE'?1:4)),dom('span',unit,'nvmrecon-metric-unit'));
   const heading=dom('div',undefined,'nvmrecon-metric-heading');
   heading.append(dom('small',name),formulaButton(root,traceKey,name));
   card.append(heading,output,dom('small',sub));metrics.appendChild(card);
  }
  box.appendChild(metrics);
  const tableHead=dom('div',undefined,'nvmrecon-results-head nvmrecon-table-head');
  tableHead.append(dom('h3','ADC- und Brückenwerte'),dom('span','Referenzpunkte · keine Live-Messung','nvmrecon-mini-label'));
  box.appendChild(tableHead);
  const table=dom('table',undefined,'nvmrecon-table');
  const head=dom('tr');
  for(const [text,key] of [['Temperatur',null],['ADC_T [Digits]','adcT'],
   ['ADC_S Null','adcS0'],['ADC_S End','adcS1'],['Null [mV/V]','bridge'],['Spanne [mV/V]','span']]){
   const th=dom('th');th.appendChild(dom('span',text));
   if(key)th.appendChild(formulaButton(root,key,text));
   head.appendChild(th);
  }
  const thead=dom('thead');thead.appendChild(head);table.appendChild(thead);
  const body=dom('tbody');
  for(const r0 of (singleTemperature?r.rows.slice(0,1):r.rows)){
   const row=dom('tr');
   [fmt(r0.tempC,1)+' °C',fmt(finite(r0.adcT)?r0.adcT*32768:null,0),
    fmt(r0.endpoints[0].adcDigits,0),fmt(r0.endpoints[1].adcDigits,0),fmt(r0.zero,5),fmt(r0.span,5)]
     .forEach(s=>row.appendChild(dom('td',s)));
   body.appendChild(row);
  }
  table.appendChild(body);const wrap=dom('div',undefined,'nvmrecon-table-scroll');wrap.style.overflowX='auto';wrap.appendChild(table);box.appendChild(wrap);
  const e=dom('p','Temperaturmodell: '+(r.settings.temperatureModel==='factory'?'Werkprofil (100 Digits/°C)':'AN0203 (387,88 × °C − 16’485)')+' · ADC-Gain AADC '+fmt(r.settings.adcGain,6)+' ('+(r.settings.adcGainSource==='datasheet'?'Datenblattprofil':r.settings.adcGainSource==='manual'?'manuell':'unbekannt')+')'+(r.settings.adcGainProfile?' · '+r.settings.adcGainProfile:'')+' · AFE: SVDD '+fmt(r.settings.supply,2)+' V · PGA1 '+fmt(r.settings.pga1,2)+'× · PGA2 '+fmt(r.settings.pga2,2)+'× · Brückenpolarität '+(r.settings.sign1<0?'invertiert':'normal')+' · Offset-DAC '+r.settings.offsetSteps+' Stufen · S_F '+fmt(r.settings.sF,5)+' · S_O '+fmt(r.settings.sO,5),'nvmrecon-muted');
  const technical=dom('details',undefined,'nvmrecon-technical');
  technical.appendChild(dom('summary','AFE- und Registerdetails'));
  technical.appendChild(e);
  const raw=dom('details',undefined,'nvmrecon-warnings');
  const coeffCount=r.settings.scoeff.filter(c=>c!==0).length;
  const tempCount=r.settings.tcoeff.filter(c=>c!==0).length;
  raw.appendChild(dom('summary','Registerdiagnose: '+(isRam?'RAM':'NVM')+'-Rohwerte und Kalibrierkoeffizienten ('+coeffCount+'/16 S, '+tempCount+'/4 T aktiv)'));
  const rawText=dom('p',
   'S_F [34] '+hex(words[34])+' = '+fmt(r.settings.sF,6)+' · S_O [33] '+hex(words[33])+' = '+fmt(r.settings.sO,6)+
   ' · T_F [32] '+hex(words[32])+' = '+fmt(r.settings.tF,6)+' · T_O [31] '+hex(words[31])+' = '+fmt(r.settings.tO,6)+
   ' · CFG_EN [16] '+hex(words[16])+' · CFG_ADC [24] '+hex(words[24])+' · CFG_LP0 [25] '+hex(words[25])+' · CFG_LP1 [26] '+hex(words[26])+' · CFG_AFE0 [27] '+hex(words[27])+' · CFG_AFE1 [28] '+hex(words[28]),'nvmrecon-muted');
  raw.appendChild(rawText);
  raw.appendChild(dom('p','Druck-Koeffizienten: '+words.slice(35,51).map((w,i)=>'S'+i+'='+hex(w)).join(' · '),'nvmrecon-muted'));
  raw.appendChild(dom('p','Temperatur-Koeffizienten: '+words.slice(51,55).map((w,i)=>'T'+i+'='+hex(w)).join(' · '),'nvmrecon-muted'));
  technical.appendChild(raw);
  box.appendChild(technical);
  const warnings=dom('details',undefined,'nvmrecon-warnings nvmrecon-diagnostics');
  warnings.open=!r.hasPhysical;
  warnings.appendChild(dom('summary',r.warnings.length+' Hinweise / Gültigkeitsgrenzen'));
  const ul=dom('ul');
  for(const message of r.warnings)ul.appendChild(dom('li',message));
  ul.appendChild(dom('li','ADC_S wird über 2 V/(65536 × AADC) [V/Digit] umgerechnet (Elmos §6.2.1.10, Filtertabelle 7.5-1). Die ±700 mV sind nur der empfohlene ADC-Arbeitsbereich. PGA-Verstärkungen, SVDD und 50-mV/V-DAC-Stufen sind nominell; Fertigungstoleranzen und Temperaturdrift sind nicht rückgerechnet.'));
  warnings.appendChild(ul);box.appendChild(warnings);
  if(missing){
   missing.appendChild(dom('h3','Nicht berechenbare Werte'));
   missing.appendChild(dom('p','Welche Angaben fehlen und warum?','nvmrecon-missing-intro'));
   const entries=dom('ul');
   for(const item of missingExplanations(r)){
    const li=dom('li');
    li.append(dom('strong',item.name+': '),document.createTextNode(isRam?item.reason.replace(/NVM/g,'RAM'):item.reason));
    entries.appendChild(li);
   }
   missing.appendChild(entries);
   missing.hidden=false;
  }
 }
 // Context is separate from verified NVM metadata: no synthetic EEPROM image.
 function syncSensorContext(root,context){
  const s=root?._nvmState;if(!s)return;
  const previous=s.sensorContext;
  const changed=previous?.token!==context?.token||previous?.uid!==context?.uid;
  const busyChanged=s.busy!==!!context?.busy,connectedChanged=s.connected!==!!context?.uid;
  s.sensorContext=context;s.connected=!!context?.uid;s.busy=!!context?.busy;
  if(changed){s.ram=null;s.ramDigital=null;if(s.liveMeta?.uid!==context?.uid||!context?.uid){s.live=null;s.liveMeta=null;}if(s.preferred==='ram'){s.readNotice='';s.readError=false;s.reading=false;}}
  if(changed||busyChanged||connectedChanged)draw(root);
 }
 function beginRamRead(root){
  const s=root?._nvmState;if(!s)return false;
  s.preferred='ram';s.ram=null;s.readNotice='Aktuelle RAM-Register werden gelesen …';s.readError=false;s.reading=true;draw(root);return true;
 }
 function setRamSnapshot(root,snapshot){
  const s=root?._nvmState;
  if(!s||!ramModelWords(snapshot?.registers)||snapshot.uid!==s.sensorContext?.uid||snapshot.token!==s.sensorContext?.token)return false;
  s.ram={...snapshot,registers:{...snapshot.registers}};s.readNotice='RAM geladen · kein NVM-Zugriff.';s.readError=false;s.reading=false;draw(root);return true;
 }
 function setReadFeedback(root,message='',options={}){
  if(!root?._nvmState)return;
  const state=root._nvmState;
  state.readNotice=String(message||'');
  state.readError=!!options.error;
  state.reading=!!options.reading;
  draw(root);
 }
 function preferLive(root){
  if(!root?._nvmState?.live)return false;
  root._nvmState.preferred='eeprom';
  root._nvmState.limitEdited=false;
  root._nvmState.readNotice='';
  root._nvmState.readError=false;
  root._nvmState.reading=false;
  draw(root);
  return true;
 }
 return {calculate,calculateRam,ramCalculationAddresses,ramModelWords,calculatorSource,syncSensorContext,beginRamRead,setRamSnapshot,bridgeSignal,render,parseNvmImport,validWords,chooseSource,referenceMetadata,standardPressureReference,chooseDisplayReference,resolveReference,readDigitalRange,saveDigitalRange,resolveDigitalRange,digitalPressurePercent,validDigitalEndpoints,missingExplanations,setReadFeedback,preferLive};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_NVM_RECON;
