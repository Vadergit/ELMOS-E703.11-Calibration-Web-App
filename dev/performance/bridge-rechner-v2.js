"use strict";
// Independent beta diagnostic. No NVM programming. Controlled idle/configure/start bench trial with strict restoration.
const ELMOS_BRIDGE_V2=(()=>{
 const map=[...Array.from({length:13},(_,i)=>[0x50+2*i,i]),[0,13],[2,14],...Array.from({length:14},(_,i)=>[4+2*i,16+i]),...Array.from({length:33},(_,i)=>[0x6a+2*i,30+i])];
 const eq=(a,b)=>a.length===b.length&&a.every((w,i)=>w===b[i]);
 // DS 6.5.4: existing SIP/SIN filtered flags differ from a supply fault
 // or NVM timeout. Only a CRC-checked factory pressure blank may use a
 // guarded current-only diagnostic estimate at unchanged SVDD and RPGA.
 const HARD_DIAG=0xc000,PIN_DIAG=0x00aa;
 function impedanceDiagPolicy(d,enabled=false){
  if(!Number.isInteger(d?.diag))return {allowed:false,baselinePins:0,reason:"HW_DIAG nicht bestätigt."};
  const baselinePins=enabled&&d.pressureBlank===true?d.diag&PIN_DIAG:0;
  const blocked=d.diag&(HARD_DIAG|(PIN_DIAG&~baselinePins));
  return {allowed:!blocked,baselinePins,blocked,reason:blocked?"HW_DIAG 0x"+d.diag.toString(16).padStart(4,"0")+" · Versorgung, NVM oder Brückeneingang nicht freigegeben.":""};
 }
 // Active BS_FIL is not a latched event. Observe the running original
 // configuration without writes; only accept five consecutive clean samples.
 async function observeSupplyFault(io,guard,initialHw,initialStatus){
  const record={schema:"original-supply-observation-54",initialHw,initialStatus,samples:[],writes:0,result:"pending"};
  let consecutive=0;
  for(let i=0;i<15;i++){
   await io.pause(100);await guard();
   const hw=await io.read(0x34),status=await io.read(0x36);await guard();
   record.samples.push({at:new Date().toISOString(),hw,status,bridgeSupplyFiltered:!!(hw&0x8000),bridgeSupplyEvent:!!(status&0x80),idle:!!(status&1)});
   if(!Number.isInteger(hw)||!Number.isInteger(status)||(hw&0x40aa)||(status&1)){record.result="other-fault-or-idle";return record;}
   consecutive=(hw&0x8000)?0:consecutive+1;
   if(consecutive>=6){record.result="live-fault-cleared";return record;}
  }
  record.result="active-supply-fault";return record;
 }
 function preflightBlockReason(d){
  if(!d)return "Vorprüfung: kein bestätigtes Sensorabbild.";
  const reasons=[],hex=n=>Number.isInteger(n)?"0x"+n.toString(16).toUpperCase().padStart(4,"0"):"unbekannt";
  if(!d.factoryTrimMatches)reasons.push("Factory-Trim nicht bestätigt");
  for(const x of d.ramDifferences??[])if(!x.allowed&&!x.knownStartup)reasons.push("RAM/NVM Register "+hex(x.addr)+": RAM "+hex(x.ram)+" / NVM "+hex(x.nvm)+(x.addr===6?" (Kommunikations-Startnachweis fehlt)":""));
  if(d.diag&0x8000||d.supplyObservation&&d.supplyObservation.result!=="live-fault-cleared")reasons.push("Brückenversorgung weiterhin gestört (HW_DIAG "+hex(d.diag)+", STATUS "+hex(d.status)+"). Versorgung, Last und RPGA2 prüfen; keine Messprofiländerung");
  return reasons.length?reasons.join(" · "):null;
 }
 function impedanceDiagFault(hw,baselinePins=0){return !Number.isInteger(hw)||!!(hw&(HARD_DIAG|(PIN_DIAG&~baselinePins)));}
 function plan(afe,cfg){
  if((afe&0xf000)!==0x1000||(cfg&0x8010)!==0x10||(cfg&12)===12)throw Error("Nicht unterstütztes AFE-/CFG-Profil.");
  const t=(afe&~0xfff)|0x14a,c=(cfg&~12)|8;
  if((afe&0x800)&&t!==afe)throw Error("Externe Diodenstromquelle aktiv; Umschaltung nicht freigegeben.");
  return {afe:t,cfg:c,changed:t!==afe||c!==cfg};
 }
 function rangeSelection(A,svddCode,expectedOhm,verified,tolerance=10){
  if(expectedOhm==null)return null;
  if(!Number.isFinite(expectedOhm)||expectedOhm<=0)throw Error("Erwarteten Gesamtwiderstand positiv eingeben.");
  if(!Number.isFinite(tolerance)||tolerance<0||tolerance>=100)throw Error("Widerstandstoleranz muss zwischen 0 und unter 100 % liegen.");
  const lo=expectedOhm*(1-tolerance/100),hi=expectedOhm*(1+tolerance/100);
  const p=A.plan({minOhm:lo,maxOhm:hi,svddCode,fullSupplyTolerance:true}),nominal=A.plan({minOhm:lo,maxOhm:hi,svddCode,fullSupplyTolerance:false});
  return {lo,hi,expectedOhm,tolerance,verified:verified===true,best:p.best?.code??null,validCodes:p.candidates.filter(x=>x.valid).map(x=>x.code),nominalBest:nominal.best?.code??null,nominalCodes:nominal.candidates.filter(x=>x.valid).map(x=>x.code),currentCodes:p.candidates.filter(x=>x.currentOK).map(x=>x.code),iMin:p.iMin,iMax:p.iMax};
 }
 function isPlausible(m,range,code,bounds){
  return !!range&&Number.isFinite(m.resistanceOhm)&&m.resistanceOhm>=range.lo&&m.resistanceOhm<=range.hi&&Math.abs(m.adc)<=23593&&(range.validCodes.includes(code)||range.nominalCodes.includes(code))&&bounds.minOhm<=range.hi&&bounds.maxOhm>=range.lo;
 }
 // DS 6.5: configure only while AFE is powered down. The nominal MUX range
 // is not a guarantee over all SVDD tolerances; current coverage is mandatory.
 function benchTarget(A,afe0,afe2,cfg,range){
  if(!range||!range.validCodes.length)throw Error("Keine RPGA-Stufe mit vollständiger SVDD-/Messbereichsabdeckung.");
  const originalCode=(afe0>>4)&15;
  // RPGA2 also controls bridge supply stability (DS 6.2.1.2). Only the existing RPGA2 group is allowed in Beta 10.
  const candidates=range.validCodes.filter(code=>(code>>1)===(originalCode>>1));
  if(!candidates.length)throw Error("Kein geeignetes Messprofil mit unverändertem RPGA2. Keine Umschaltung der Brückenversorgung.");
  const code=candidates.includes(originalCode)?originalCode:candidates[0];
  if((afe0&0xfe0c)!==0x0c00||(cfg&3)!==2)throw Error("AFE-/Druckprofil nicht kompatibel.");
  const p=plan(afe2,cfg);
  return {26:(afe0&~0xf0)|(code<<4),30:p.afe,4:p.cfg};
 }
 async function benchCycle(io,A,{original,target,range,guard,snap,ram,nvm,words,r,progress}){
  const d=r.diagnostic,steps=d.benchSteps=[],note=x=>{steps.push(x);progress(x);};
  const wait=async want=>{for(let i=0;i<30;i++){await guard();if(!!((await io.read(0x36))&1)===want)return;await io.pause(20);}throw Error(want?"CMD idle nicht bestätigt.":"CMD start nicht bestätigt.");};
  const command=async w=>{await guard();await io.write(0x22,w);await wait(w===0x7bba);};
  const configure=async values=>{for(const addr of [26,30,4]){await guard();if(await io.read(addr)!==values[addr])await io.write(addr,values[addr]);if(await io.read(addr)!==values[addr])throw Error("AFE-Rücklesefehler "+addr);}};
  const trace=d.benchTrace=[];let phase="Original vor Idle";
  const fault=async()=>{await guard();const hw=await io.read(0x34),status=await io.read(0x36);d.diag=hw;
   const entry={phase,hw,status,at:new Date().toISOString()};if(!trace.length||trace.at(-1).phase!==phase||trace.at(-1).hw!==hw||trace.at(-1).status!==status)trace.push(entry);
   if(hw&0x80aa){if(!d.firstFault)d.firstFault=entry;throw Error(phase+": Aktiver Brückenversorgungs-/Brückendiagnosefehler 0x"+hw.toString(16));}};
  const readProfile=async()=>({afe0:await io.read(26),afe2:await io.read(30),cfg:await io.read(4)});
  let touched=false,error=null;
  try{
   await guard();await io.grant();await io.authorize(original,target);touched=true;
   await fault();
   note("Kontrolltest: CMD idle/start mit unverändertem Originalprofil");phase="Original Kontrolltest";
   await command(0x7bba);await io.read(0x28);await command(0x8b93);await fault();await io.fresh();await fault();
   note("CMD idle – AFE ausschalten");await command(0x7bba);
   note("Messprofil im Idle konfigurieren");await configure(target);d.targetIdleReadback=await readProfile();
   await io.read(0x28); // clear any pre-start conversion event
   note("CMD start – neue Brückenmessung");phase="Messprofil nach START";await command(0x8b93);
   await fault();d.targetReadback=await readProfile();
   const samples=[];d.samples=samples;
   for(let i=0;i<7;i++){await fault();await guard();const v=await io.fresh();samples.push(v);await fault();if(Math.abs(v)>23593)throw Error("ADC_T ausserhalb empfohlenem Bereich; Messung sofort beendet.");}
   const tc=await io.read(0x26);Object.assign(d,{actual0:await io.read(26),actual2:await io.read(30),actualCfg:await io.read(4),adcTc:tc>=32768?tc-65536:tc,status:await io.read(0x32)});
   if(d.actual0!==target[26]||d.actual2!==target[30]||d.actualCfg!==target[4])throw Error("Aktives Messprofil nicht bestätigt.");
   const svddCode=target[26]&3,m=A.assessProbe({samples,svdd:A.SUPPLIES[svddCode],afe0:target[26],afe2:target[30]});
   if(!m.valid)throw Error("ADC_T instabil oder ausserhalb Messbereich.");
   const bounds=A.resistanceBounds({adc:m.adc,svddCode,afe0:target[26],afe2:target[30]}),plausible=isPlausible(m,range,(target[26]>>4)&15,bounds);
   r.measurement={...m,bounds,svdd:A.SUPPLIES[svddCode],powerMw:A.SUPPLIES[svddCode]*m.current,plausible,referenceProvided:true,referenceOhm:range.expectedOhm,deviationPercent:(m.resistanceOhm/range.expectedOhm-1)*100};
   if(!plausible)error="Rohschätzung ausserhalb der Brückenspezifikation.";
  }catch(e){error=e.message;d.benchError=error;}
  finally{
   if(touched){
    try{
     note("CMD idle – Originalprofil zurückschreiben");await command(0x7bba);await configure(original);await io.read(0x28);
     note("CMD start – Originalprofil reaktivieren");phase="Original nach Wiederherstellung";await command(0x8b93);await fault();await io.fresh();await fault();
     const after=await snap(),afterWords=await nvm();
     if(!eq(ram,after)||!eq(words,afterWords))throw Error("Original-RAM oder NVM weicht ab.");
     r.restored=true;note("Original-RAM und NVM vollständig bestätigt.");
    }catch(e){
     d.restoreError=e.message;r.measurement=null;r.restored=false;
     try{note("RAM-Wiederherstellung fehlgeschlagen – Kaltstart versuchen");await guard();await io.restart();await guard();await io.grant();
      if(!eq(ram,await snap())||!eq(words,await nvm()))throw Error("Kaltstart-Rückprüfung weicht ab.");
      phase="Original nach Kaltstart";await fault();await io.fresh();await fault();d.finalStatus=await io.read(0x36);r.restored=true;note("Originalkonfiguration nach Kaltstart bestätigt.");
     }catch(re){d.restartError=re.message;await io.unconfirmed("V2-Wiederherstellung nicht bestätigt: "+re.message);}
    }
   }
  }
  r.notice=r.restored===false?"Wiederherstellung NICHT bestätigt – Sensor stromlos machen und neu verbinden.":error?"Messung abgebrochen: "+error+(r.restored?" · Originalprofil bestätigt.":""):"Messung beendet; Original-RAM und NVM bestätigt.";
  return r;
 }
 // Raw diagnostic only. Preserve SVDD/RPGA2, factory trims, ADC_TC gains,
 // all pressure settings and pin routing. Start at unity gain, adapt higher gains
 // to the observed response; no absolute resistance result from this sweep.
 // Beta 27: reference-only candidate. A verified complete connected load is required
 // for any regulator gain change. No candidate is inferred from the suspect ADC_T.
 function referenceProbePlan(A,afe0,range){
  if(!range)return null;
  const svdd=afe0&3,limits=A.SUPPLY_LIMITS[svdd];
  if(!limits)return null;
  const choices=range.validCodes.filter(code=>range.currentCodes.includes(code)).map(code=>{
   const g=A.rpga(code),min=limits[0]/range.hi*g.i2u*8/9,max=limits[1]/range.lo*g.i2u*10/9;
   return {code,min,max,reserve:Math.min(min-.425,1-max),currentMinUa:range.iMin*1000,currentMaxUa:range.iMax*1000,expected:A.signal({resistanceOhm:range.expectedOhm,svdd:A.SUPPLIES[svdd],code}).mux};
  }).filter(p=>p.min>=.425&&p.max<=1&&(p.min-.7)*1.04>=-.405&&(p.max-.6)*1.04<=.675);
  return choices.sort((a,b)=>b.reserve-a.reserve||a.code-b.code)[0]??null;
 }
 function matrixProfiles(A,afe0,afe2,cfg,range,referenceProbe=false,exhaustive=false){
  if((afe0&0xfe0c)!==0x0c00||(cfg&3)!==2)throw Error("Kein kompatibles Referenzprofil.");
  const p=plan(afe2,cfg),original=(afe0>>4)&15,svdd=afe0&3;
  if(svdd===3)throw Error("Reservierte Brückenversorgung.");
  const out=[];
  if(referenceProbe&&!range?.verified)throw Error("Referenztest nicht freigegeben: vollständige elektrische Last nicht bestätigt.");
  const crossGroup=referenceProbe&&!range.validCodes.some(code=>(code>>1)===(original>>1));
  const selected=crossGroup?referenceProbePlan(A,afe0,range):null;
  if(crossGroup&&!selected)throw Error("Referenztest nicht freigegeben: keine konservative Strom-/MUX-Abdeckung.");
  for(const code of selected?[selected.code]:range?[original,original^1]:[original&~1,(original&~1)|1]){
   if(range&&!range.currentCodes.includes(code))continue;
   const g=A.rpga(code),limits=A.SUPPLY_LIMITS[svdd];
   const min=(range?limits[0]/range.hi:g.minCurrent/1000)*g.i2u*8/9,max=(range?limits[1]/range.lo:g.maxCurrent/1000)*g.i2u*10/9;
   // Unity stage must meet documented MUX input, TPGA1 and ADC limits across
   // supply, shunt, reference and gain tolerances. Higher stages also use live evidence.
   if((range||!(code&1))&&(min<.2||max>1.2||(min-.7)*1.04<-.45||(max-.6)*1.04>.7))continue;
   const gains=exhaustive&&!range?temperatureGainPairs():selected?[[0,0,1,1],[2,0,2,1]]:[[0,0,1,1],[1,0,1.5,1],[2,0,2,1],[0,1,1,2]];
   for(const [se,diff,g1,g2] of gains){
    const mux=range?A.signal({resistanceOhm:range.expectedOhm,svdd:A.SUPPLIES[svdd],code}).mux:null;
    out.push({code,g1,g2,expected:mux===null?null:Math.round((mux-.65)*g1*g2*32768),min,max,profile:{26:(afe0&~0xf0)|(code<<4),30:(p.afe&~0x3c)|(se<<2)|(diff<<4),4:p.cfg}});
   }
  }
  if(!out.length)throw Error("Kein sicherer Unity-Gain-Messbereich mit unverändertem RPGA2.");
  return out;
 }
 function temperatureGainPairs(){
  return [1,1.5,2,3].flatMap((g1,se)=>[1,2,3,5].map((g2,diff)=>[se,diff,g1,g2])).sort((a,b)=>a[2]*a[3]-b[2]*b[3]||b[2]-a[2]);
 }
 // Model-only coverage: no register writes or inference of physical SVDD.
 function fullModelSweep(A,afe0,referenceOhm,observedCurrentMa){
  const original=(afe0>>4)&15,svddCode=afe0&3,range=Number.isFinite(referenceOhm)?rangeSelection(A,svddCode,referenceOhm,false,10):null;
  return {original,svddCode,referenceOhm,observedCurrentMa,settings:[0,1,2].flatMap(supply=>Array.from({length:16},(_,code)=>{
   const g=A.rpga(code),v=A.SUPPLIES[supply],i=Number.isFinite(referenceOhm)?v/referenceOhm*1000:null,mux=i===null?null:i*g.i2u/1000;
   return {supply,svdd:v,code,rpga1:g.g1,rpga2:g.g2,currentRangeUa:[g.minCurrent*1000,g.maxCurrent*1000],referenceCurrentUa:i===null?null:i*1000,referenceMuxV:mux,referenceCurrentInRange:i===null?null:i>=g.minCurrent&&i<=g.maxCurrent,observedCurrentInRange:Number.isFinite(observedCurrentMa)?observedCurrentMa>=g.minCurrent&&observedCurrentMa<=g.maxCurrent:null,hardwarePolicy:supply!==svddCode?"SVDD unverändert":(code>>1)!==(original>>1)?"RPGA2 unverändert; Versorgung nicht unabhängig bestätigt":"Nur nach Live-Reserveprüfung",gains:temperatureGainPairs().map(([se,diff,g1,g2])=>({se,diff,g1,g2,referenceAdc:mux===null?null:Math.round((mux-.65)*g1*g2*32768),nominalMuxInRange:mux===null?null:mux>=.2&&mux<=1.2&&(mux-.65)*g1>=-.45&&(mux-.65)*g1<=.75&&Math.abs((mux-.65)*g1*g2)<=.7}))};
  })),referenceRange:range};
 }
 function matrixGainAllowed(p,base){
  if(p.g1===1&&p.g2===1)return true;
  if(!base||base.status!=="OK"||!Number.isFinite(base.median))return false;
  // ADC_T at unity gain directly estimates differential MUX voltage;
  // conservative relative gain tolerance and 10% reserve.
  const extrema=base.samples.map(x=>x.adc/32768),lo=Math.min(...extrema),hi=Math.max(...extrema),scale=1.04/.96;
  return lo*p.g1*scale>=-.405&&hi*p.g1*scale<=.675&&Math.max(Math.abs(lo),Math.abs(hi))*p.g1*p.g2*scale*scale<=.63;
 }
 // Unknown-load estimation: keep the regulator's existing RPGA2/SVDD.
 function matrixEstimate(A,row,{diagnostic=false}={}){
  if(row.status!=="OK"||!Number.isFinite(row.median)||row.spread>350||row.samples.length<6)return null;
  const g=A.rpga(row.code),svddCode=row.profile[26]&3,svdd=A.SUPPLIES[svddCode],gain=row.g1*row.g2;
  if(!Number.isFinite(svdd)||gain<=0||row.samples.some(s=>!Number.isInteger(s.adc)||Math.abs(s.adc)>23593))return null;
  const mux=.65+row.median/(32768*gain),current=mux*1000/g.i2u;
  const signals=row.samples.map(s=>{const u=.65+s.adc/(32768*gain);return {u,i:u*1000/g.i2u};});
  // Keep the original recommended-window acceptance unchanged. Only expose
  // positive, unsaturated diagnostic estimates inside the wider MUX input
  // range, never as a validated resistance or a supply-switch authorization.
  if(signals.some(s=>s.u<.2||s.u>1.2||s.i<=0))return null;
  const muxOK=signals.every(s=>s.u>=.425&&s.u<=1),currentOK=signals.every(s=>s.i>=g.minCurrent&&s.i<=g.maxCurrent);
  if(!diagnostic&&(!muxOK||!currentOK))return null;
  const issues=[...(!muxOK?["MUX ausserhalb empfohlenem Bereich (425–1000 mV)"]:[]),...(!currentOK?["Brückenstrom ausserhalb RPGA2-Betriebsbereich"]:[])];
  const d=row.median/(32768*gain),v=[.6,.7].flatMap(ref=>[.96*.96,1.04*1.04].map(k=>ref+d/k)),[vMin,vMax]=A.SUPPLY_LIMITS[svddCode];
  return {code:row.code,g1:row.g1,g2:row.g2,mux,current,svdd,muxOK,currentOK,issues,minCurrent:g.minCurrent,maxCurrent:g.maxCurrent,resistanceOhm:svdd/current*1000,bounds:{minOhm:vMin*g.i2u*(8/9)/Math.max(...v),maxOhm:vMax*g.i2u*(10/9)/Math.min(...v)},adc:row.median,spread:row.spread};
 }
 function unknownSiblingAllowed(A,p,base){
  if(!base||base.status!=="OK"||!Number.isFinite(base.median)||base.samples.length<6)return false;
  const ratio=A.rpga(p.code).i2u/A.rpga(base.code).i2u,d=base.samples.map(x=>x.adc/32768),nominal=(.65+base.median/32768)*ratio;
  const v=[.6,.7].flatMap(ref=>[.96*.96,1.04*1.04].flatMap(k=>d.map(x=>(ref+x/k)*ratio)));
  return nominal>=.425&&nominal<=1&&Math.min(...v)>=.2&&Math.max(...v)<=1.2&&Math.min(...v)-.7>=-.405&&Math.max(...v)-.6<=.675;
 }
 function recommendRpga(A,rows,originalCode){
  const raw=rows.map(row=>matrixEstimate(A,row,{diagnostic:true})).filter(Boolean);
  if(!raw.length)return null;
  const bounds=raw.map(v=>{
   const g=A.rpga(v.code),d=v.adc/(32768*v.g1*v.g2),u=[.6,.7].flatMap(ref=>[.96*.96,1.04*1.04].map(k=>ref+d/k));
   return {lo:Math.min(...u)*1000/g.i2u/(10/9),hi:Math.max(...u)*1000/g.i2u/(8/9)};
  });
  const iMin=Math.min(...bounds.map(x=>x.lo)),iMax=Math.max(...bounds.map(x=>x.hi));
  if(!(iMin>0&&iMax>=iMin))return null;
  const nominal=raw.map(v=>v.current).sort((a,b)=>a-b),i=nominal[Math.floor(nominal.length/2)];
  const candidates=Array.from({length:16},(_,code)=>{
   const g=A.rpga(code),mux=i*g.i2u/1000,lo=iMin*g.i2u/1000*8/9,hi=iMax*g.i2u/1000*10/9;
   const currentOK=iMin>=g.minCurrent&&iMax<=g.maxCurrent,muxOK=lo>=.425&&hi<=1;
   return {code,g2:g.g2,mux,lo,hi,currentOK,muxOK,nominalOK:i>=g.minCurrent&&i<=g.maxCurrent&&mux>=.425&&mux<=1,score:Math.min(iMin-g.minCurrent,g.maxCurrent-iMax)};
  }).filter(g=>g.nominalOK).sort((a,b)=>Number(b.currentOK)-Number(a.currentOK)||Number(b.muxOK)-Number(a.muxOK)||Math.abs(a.mux-.65)-Math.abs(b.mux-.65));
  const best=candidates[0]??null;
  return {originalCode,iMin,iMax,nominalCurrent:i,best,candidates,applied:false,reason:"RPGA2-Empfehlung aus Nominalmodell; keine Umschaltung der Brückenversorgung ohne hardwarevalidierten Wechsel."};
 }
 function pressureSummary(samples,words,ramAfe1,original){
  const values=samples.filter(v=>Number.isInteger(v)&&v>=-32768&&v<=32767).sort((a,b)=>a-b);
  if(values.length<5)return {samples:values,adc:null,reason:"Keine vollständige aktuelle Druckmessung."};
  const adc=values[Math.floor(values.length/2)],spread=values.at(-1)-values[0],saturated=values.some(v=>Math.abs(v)>=32767),profile=words.slice();
  profile[28]=ramAfe1;profile[27]=original[26];
  // Actual filter RAM may only be used after the full RAM/NVM comparison.
  return {samples:values,adc,spread,saturated,stable:!saturated&&spread<=350,profile};
 }
 function matrixResult(A,rows,{diagnosticEarlyStop=false}={}){
  const raw=rows.map(row=>{const v=matrixEstimate(A,row,{diagnostic:true});row.resistanceEstimate=v;return v;}).filter(Boolean);
  const values=raw.filter(v=>v.muxOK&&v.currentOK);
  // Prefer profiles within the recommended MUX window even if the regulator
  // current is outside spec. Never promote such a result to measurement.
  const preferred=raw.filter(v=>v.muxOK),diagnosticValues=diagnosticEarlyStop&&preferred.length===1&&raw.length>=2?raw:preferred.length?preferred:raw;
  const combine=items=>{
   if(!items.length)return null;
   const ohms=items.map(v=>v.resistanceOhm).sort((a,b)=>a-b),mid=Math.floor(ohms.length/2),resistanceOhm=ohms.length%2?ohms[mid]:(ohms[mid-1]+ohms[mid])/2;
   const disagreement=(ohms.at(-1)-ohms[0])/resistanceOhm*100,svdd=items[0].svdd,current=svdd/resistanceOhm*1000;
   return {resistanceOhm,current,svdd,powerMw:svdd*current,profileCount:items.length,disagreement,bounds:{minOhm:Math.min(...items.map(v=>v.bounds.minOhm)),maxOhm:Math.max(...items.map(v=>v.bounds.maxOhm))}};
  };
  const summary=combine(values);
  if(summary){
   if(summary.disagreement>2)return {values,raw,disagreement:summary.disagreement,reason:"Messprofile widersprechen sich (> 2 %). Kein gültiger Widerstand."};
   return {values,raw,disagreement:summary.disagreement,measurement:{...summary,plausible:true,referenceProvided:false}};
  }
  const estimate=combine(diagnosticValues);
  if(!estimate)return {values,raw,reason:"Kein berechenbares stabiles Messprofil im MUX-Eingangsbereich."};
  const rawSummary=combine(raw);
  if(rawSummary.disagreement>2)return {values,raw,disagreement:rawSummary.disagreement,reason:"Diagnoseprofile widersprechen sich (> 2 %). Keine zusammengefasste Rohschätzung."};
  const issues=[...new Set(diagnosticValues.flatMap(v=>v.issues))];
  return {values,raw,diagnosticEstimate:{...estimate,plausible:false,issues,minCurrent:diagnosticValues[0].minCurrent,maxCurrent:diagnosticValues[0].maxCurrent,muxRecommended:preferred.length>0},reason:"Widerstand diagnostisch geschätzt – ausserhalb empfohlenem MUX-/Strombereich. Kein freigegebener Messwert."};
 }
 // Beta 23: independent evidence is deliberately separate from the nominal estimator.
 // A repeated gain measurement does not independently establish the supply current.
 function matrixEvidence(A,rows,diagnostic={},referenceOhm=null,tolerance=10){
  const finite=Number.isFinite,ref=finite(referenceOhm)&&referenceOhm>0?referenceOhm:null;
  const profileEvidence=rows.map(row=>{
   const g=A.rpga(row.code),gain=row.g1*row.g2,svdd=A.SUPPLIES[row.profile[26]&3],median=row.median;
   const base=rows.find(x=>x.code===row.code&&x.g1===1&&x.g2===1&&x.status==="OK");
   const gainResidual=finite(median)&&finite(base?.median)?median-base.median*gain:null;
   const sourceStart=Number.isInteger(row.actualStart?.[30])?row.actualStart[30]&3:null;
   const sourceEnd=Number.isInteger(row.actualEnd?.[30])?row.actualEnd[30]&3:null;
   const matchRegisters=!!row.actualStart&&!!row.actualEnd&&[4,26,30].every(a=>row.actualStart[a]===row.profile[a]&&row.actualEnd[a]===row.profile[a]);
   const corrected=row.samples.map(z=>{
    // DSP-temperature factory formula is logged for comparison only, NOT an ohmic correction.
    let factoryAdc=null;
    if((row.profile[30]&0x0fff)===0x14a&&typeof A.correctedBridgeTemperature==="function"&&[z.adc,z.tc,diagnostic.g01,diagnostic.g2off].every(Number.isInteger)){
     try{factoryAdc=A.correctedBridgeTemperature(z.adc,z.tc,diagnostic.g01,diagnostic.g2off);}catch(_){}
    }
    return {rawAdc:z.adc,rawTc:z.tc,factoryAdc,factoryDelta:finite(factoryAdc)?factoryAdc-z.adc:null,
     nominalMuxV:finite(z.adc)?.65+z.adc/(32768*gain):null};
   });
   const reference=ref&&finite(svdd)?A.signal({resistanceOhm:ref,svdd,code:row.code}):null;
   const expectedAdc=reference?Math.round((reference.mux-.65)*gain*32768):null;
   const syncSamples=row.samples.filter(z=>Number.isInteger(z.freshStatus));
   return {code:row.code,gain,sourceStart,sourceEnd,matchRegisters,factoryCorrectionApplicable:(row.profile[30]&0x0fff)===0x14a,
    freshProofCount:syncSamples.filter(z=>(z.freshStatus&4)!==0).length,freshProofTotal:syncSamples.length,sampleCount:row.samples.length,
    normalizedAdc:finite(median)?median/gain:null,gainResidual,
    gainResidualFraction:finite(gainResidual)?Math.abs(gainResidual)/Math.max(1,Math.abs(base.median*gain)):null,
    firstToMedian:finite(median)&&finite(row.samples[0]?.adc)?row.samples[0].adc-median:null,
    reference:reference?{ohm:ref,currentMa:reference.current,muxV:reference.mux,expectedAdc,adcResidual:finite(median)?median-expectedAdc:null,nominalWindow:reference.valid,
     rpgaCurrentWindowMa:[g.minCurrent,g.maxCurrent],currentInWindow:reference.current>=g.minCurrent&&reference.current<=g.maxCurrent}:null,
    samples:corrected,status:row.status};
  });
  const valid=profileEvidence.filter(x=>x.status==="OK"),codes=[...new Set(valid.map(x=>x.code))],issues=[];
  if(codes.length<2)issues.push("Nur ein RPGA-Messbereich; TPGA-Wiederholungen sind keine unabhängige Strombestätigung.");
  if(valid.some(x=>!x.matchRegisters||x.sourceStart!==2||x.sourceEnd!==2))issues.push("Signalquelle oder Register-Rücklesung nicht vollständig bestätigt.");
  if(valid.some(x=>x.freshProofTotal!==x.sampleCount||x.freshProofCount!==x.sampleCount))issues.push("Nicht jede ADC_T-Konversion hat einen protokollierten STATUS_SYNC-Nachweis.");
  if(valid.some(x=>finite(x.gainResidual)&&Math.abs(x.gainResidual)>Math.max(350,Math.abs(x.normalizedAdc*x.gain)*.08)))issues.push("TPGA-Verstärkung und ADC_T-Rohwerte widersprechen sich.");
  if(valid.some(x=>finite(x.firstToMedian)&&Math.abs(x.firstToMedian)>350))issues.push("Erster ADC_T-Wert weicht von der eingeschwungenen Serie ab.");
  const summary=diagnostic.matrixSummary?.measurement??diagnostic.matrixSummary?.diagnosticEstimate??diagnostic.partialMatrixSummary?.measurement??diagnostic.partialMatrixSummary?.diagnosticEstimate;
  const deviationPercent=ref&&summary?(summary.resistanceOhm/ref-1)*100:null;
  const referenceMismatch=finite(deviationPercent)&&Math.abs(deviationPercent)>tolerance;
  if(referenceMismatch)issues.push("Externe Referenz widerspricht der nominalen Widerstandsschätzung.");
  if(ref&&valid.some(x=>x.reference&&!x.reference.currentInWindow))issues.push("Referenzstrom liegt ausserhalb des aktuellen RPGA2-Betriebsbereichs.");
  return {schema:"bridge-v2-evidence-23",absoluteVerified:false,referenceOhm:ref,tolerancePercent:ref?tolerance:null,deviationPercent,referenceMismatch,
   validProfileCount:valid.length,distinctRpgaCodes:codes,distinctRpga2Codes:[...new Set(codes.map(c=>c>>1))],
   issues,profileEvidence,limitations:["SVDD und VDD nicht physikalisch gemessen.","ADC_T ist keine unabhängig kalibrierte Strommessung.","Factory-Temperaturkorrektur nur Vergleich, nicht zur Ohm-Korrektur.","Keine automatische RPGA2-Umschaltung."]};
 }
 // Beta 24: bounded one-factor pressure AFE variations. No supply, routing,
 // correction-enable or pad changes. Only the observed factory pressure profile.
 const PRESSURE_PGA1=[3.5,6,8.5,11],PRESSURE_PGA2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10];
 // Canonical 4×9 gain encodings; codes 9–15 alias the documented code 8.
 function pressureSweepProfiles(){
  const profiles=[];
  for(const zero of [false,true])for(let i=0;i<4;i++)for(let j=0;j<9;j++){
   if(i===0&&j===0)continue; // measured as control-before / internal-zero-0-0
   profiles.push({id:"pressure-sweep-"+(zero?"zero":"signal")+"-"+i+"-"+j,label:(zero?"Nullsignal":"Sensorsignal")+" · PGA1 "+PRESSURE_PGA1[i]+" × PGA2 "+PRESSURE_PGA2[j],word:0x0800|(zero?0x2000:0)|i|(j<<7),sweep:true,zero,pga1:PRESSURE_PGA1[i],pga2:PRESSURE_PGA2[j],offsetStep:0});
  }
  // Single-variable offset sweep at minimum pressure gains.
  for(const zero of [false,true])for(let n=1;n<=8;n++)for(const sign of [-1,1]){
   const step=n*sign,code=sign<0?16+n:n;
   profiles.push({id:"pressure-offset-"+(zero?"zero":"signal")+"-"+step,label:(zero?"Nullsignal":"Sensorsignal")+" · Offset "+step*50+" mV/V nach PGA1",word:0x0800|(zero?0x2000:0)|(code<<2),sweep:true,zero,pga1:3.5,pga2:2,offsetStep:step});
  }
  return profiles.sort((a,b)=>((a.pga1===3.5&&a.pga2===2.86&&!a.offsetStep)?-1:0)-((b.pga1===3.5&&b.pga2===2.86&&!b.offsetStep)?-1:0));
 }
 function pressureFilterGain(words){return eq(words,[0x48a0,0x2e56,0x04b4])?.762939:eq(words,[0x59a3,0x319a,0x01f4])?.953854:null;}
 function pressureSweepGuard(v,baseline,filterWords,svddLimits){
  // Exact supported field filter; do not assume temperature ADC full scale for ADC_S.
  const adcGain=pressureFilterGain(filterWords);
  const adcLimit=adcGain===null?null:Math.floor(.7*32768*adcGain),reserve=adcLimit===null?null:Math.floor(adcLimit*.9);
  if(!v.sweep||!baseline||baseline.status!=="OK"||!Number.isFinite(baseline.adcS)||!Number.isFinite(baseline.spreadS)||adcGain===null||!svddLimits||v.zero&&Math.abs(baseline.adcS)>350)return {allowed:false,reason:"Referenz / Druckfilter / internes Nullsignal nicht bestätigt",adcGain,adcLimit,reserve};
  // Infer conservative magnitude from live ADC_S; include gain tolerances and drift.
  const b=(Math.abs(baseline.adcS)+Math.max(20,baseline.spreadS*3))/(32768*adcGain*2*.95);
  const pga1Out=b*(v.pga1/3.5)*(1.05/.95);
  const offsetV=Math.abs(v.offsetStep)*.05*svddLimits[1]*1.05;
  // Offset of opposite sign is not relied on for safety; conservative absolute sum.
  const worstAdcV=(pga1Out+offsetV)*v.pga2*1.05;
  const worstDigits=worstAdcV*32768*adcGain;
  // At 2.4 V supply, PGA1 linear SE output is bounded; limiting diff to
  // 0.45 V is conservative even at minimum nominal supply tolerance.
  const allowed=pga1Out<=.45&&worstDigits<=reserve;
  return {allowed,reason:allowed?null:"PGA1-/ADC_S-Reserve nicht ausreichend",adcGain,adcLimit,reserve,pga1OutBoundV:pga1Out,offsetBoundV:offsetV,worstAdcV,worstDigits};
 }
 function calibratedZeroProfiles(original,unity,pressureAdc,filterWords){
  const gain=pressureFilterGain(filterWords);
  if(gain===null||!Number.isInteger(pressureAdc)||Math.abs(pressureAdc)>Math.floor(.7*32768*gain)||!unity||unity[26]!==original[26]||unity[30]!==0x1142||unity[4]!==((original[4]&~12)|8)||original[4]!==0x13d6||original[28]!==0x1c4b)return [];
  const base={...unity,28:original[28]};
  return [{id:"control-before",label:"Kalibriertes Originalprofil",word:original[28]},
   {id:"internal-zero-0-0",label:"Internes Nullsignal · Minimum-Gain, Offset 0",word:0x2800,g1:1,g2:1},
   ...pressureSweepProfiles().filter(v=>v.zero),
   {id:"control-after",label:"Kalibriertes Originalprofil · Kontrolle",word:original[28]}].map(x=>({...x,profile:{...base,28:x.word}}));
 }
 // Electrical diagnostic only: documented modes, unchanged supply and RPGA2.
 function electricalProfiles(original,unity,pressureAdc,weakAllowed=false){
  if(original[28]!==0x0800||!Number.isInteger(pressureAdc)||Math.abs(pressureAdc)>8000||!unity||unity[26]!==original[26]||unity[30]!==0x1142||unity[4]!==((original[4]&~12)|8))return [];
  const p={...unity,28:original[28]},make=(id,label,patch={})=>({id,label,profile:{...p,...patch},g1:1,g2:1});
  return [make("control-before","Elektrische Referenz vor Varianten"),make("sip-sin-swap","SIP/SIN intern vertauscht",{28:0x1800}),make("internal-zero","PGA1 internes differentielles Nullsignal",{28:0x2800}),make("zero-offset-negative","Internes Nullsignal · Offset −50 mV/V",{28:0x2844}),make("zero-offset-positive","Internes Nullsignal · Offset +50 mV/V",{28:0x2804}),make("temperature-invert","ADC_T Polarität invertiert",{30:p[30]^0x0400}),...(weakAllowed?[make("weak-pulldown-toggle","SIP/SIN schwache Stromsenken umschalten",{26:p[26]^0x0100})]:[]),make("control-after","Elektrische Referenz nach Varianten")];
 }
 function weakProbeAllowed(A,original,row){
  if(!row||row.code!==((original[26]>>4)&15)||row.g1!==1||row.g2!==1||![4,26,30].every(a=>row.actualStart?.[a]===row.profile?.[a]&&row.actualEnd?.[a]===row.profile?.[a])||!row.samples.every(s=>Number.isInteger(s.freshStatus)&&(s.freshStatus&4)&&!(s.hw&0xc0ff)))return false;
  const m=matrixEstimate(A,row);if(!m)return false;
  const g=A.rpga(row.code),upper=Math.max(...row.samples.map(s=>Math.max(...[.6,.7].flatMap(v=>[.96*.96,1.04*1.04].map(k=>v+s.adc/(32768*k))))))*1000/(g.i2u*8/9);
  return upper<=g.maxCurrent*.8;
 }
 function decodeBridgeComparators(hw,status){
  return {hw,status,sip:{belowLow:!!(hw&4),aboveHigh:!!(hw&1),belowFiltered:!!(hw&8),aboveFiltered:!!(hw&2)},sin:{belowLow:!!(hw&64),aboveHigh:!!(hw&16),belowFiltered:!!(hw&128),aboveFiltered:!!(hw&32)},supplyFailure:!!(hw&0x8000)||!!(status&0x80),bridgeEvent:!!(status&0x100),chainEvent:!!(status&0x200),lowThresholdFraction:[.22,.28],highThresholdFraction:[.70,.80],absoluteVoltageAvailable:false};
 }
 function electricalReport(x,matrix=[]){
  const rows=x?.rows??[],ok=id=>rows.find(r=>r.id===id&&r.status==="OK"),before=ok("control-before"),after=ok("control-after"),swap=ok("sip-sin-swap"),zero=ok("internal-zero"),neg=ok("zero-offset-negative"),pos=ok("zero-offset-positive"),inv=ok("temperature-invert"),weak=ok("weak-pulldown-toggle");
  const baseS=before&&after?(before.adcS+after.adcS)/2:null,baseT=before&&after?(before.adcT+after.adcT)/2:null;
  return {schema:"electrical-path-52",absoluteSipSinVoltageAvailable:false,absoluteSvddAvailable:false,baselineAdcS:baseS,baselineAdcT:baseT,swapResidual:swap&&baseS!==null?swap.adcS+baseS:null,zeroAdcS:zero?.adcS??null,zeroOffsetSpan:neg&&pos?pos.adcS-neg.adcS:null,temperaturePolarityResidual:inv&&baseT!==null?inv.adcT+baseT:null,weakDeltaAdcS:weak&&baseS!==null?weak.adcS-baseS:null,weakDeltaAdcT:weak&&baseT!==null?weak.adcT-baseT:null,controlDriftS:before&&after?after.adcS-before.adcS:null,controlDriftT:before&&after?after.adcT-before.adcT:null,rows:rows.map(r=>({id:r.id,status:r.status,adcS:r.adcS??null,adcT:r.adcT??null,adcTC:r.samples?.length?r.samples.at(-1).tc:null,comparators:r.samples?.map(s=>decodeBridgeComparators(s.hw,s.sync))??[]})),matrixComparators:matrix.filter(r=>r.samples.length).map(r=>({code:r.code,g1:r.g1,g2:r.g2,comparators:r.samples.map(s=>decodeBridgeComparators(s.hw,s.sync))})),limitations:["SIP/SIN-Komparatoren sind relative Fensterprüfungen (typisch 25–75 % SVDD).","Nullsignal, Offset-DAC und Druck-ADC sind ratiometrisch; keine absolute SVDD.","Schwache Stromsenken nicht absolut spezifiziert; keine Widerstandskorrektur.","Kein EOC-Pin-Routing, keine reservierte Temperaturquelle, kein RPGA2-/SVDD-Wechsel."]};
 }
 function afeDiagnosticProfiles(original,unity,pressureAdc,exhaustive=false){
  if(original[28]!==0x0800||!Number.isInteger(pressureAdc)||Math.abs(pressureAdc)>8000||
     !unity||((unity[26]>>4)&15)!==((original[26]>>4)&15))return [];
  const base={...unity,28:original[28]};
  return [
   {id:"control-before",label:"Referenz vor AFE-Variationen",word:0x0800},
   {id:"offset-negative",label:"Offset-DAC −1 (−50 mV/V nach PGA1)",word:0x0844},
   {id:"offset-positive",label:"Offset-DAC +1 (+50 mV/V nach PGA1)",word:0x0804},
   {id:"pga1",label:"PGA1 6 statt 3.5",word:0x0801},
   {id:"pga2",label:"PGA2 2.22 statt 2",word:0x0880},
   {id:"invert",label:"SIP/SIN intern invertiert",word:0x1800},
   ...(exhaustive&&original[4]===0x1216&&unity[30]===0x1142&&unity[4]===0x121a?[
    {id:"pga2-invert",label:"PGA2 intern invertiert",word:0x4800},
    {id:"adc-invert",label:"Druck-ADC invertiert",word:0x8800},
    ...temperatureGainPairs().map(([se,diff,g1,g2])=>({id:"internal-zero-"+se+"-"+diff,label:"PGA1 internes Nullsignal · TPGA "+g1+" × "+g2,word:0x2800,g1,g2,tempWord:(unity[30]&~0x3c)|(se<<2)|(diff<<4)})),
    {id:"internal-zero-control",label:"PGA1 internes Nullsignal · Unity-Kontrolle",word:0x2800,g1:1,g2:1,tempWord:unity[30]},
    ...pressureSweepProfiles()
   ]:[]),
   {id:"control-after",label:"Referenz nach AFE-Variationen",word:0x0800}
  ].map(x=>({...x,profile:{...base,28:x.word,...(x.tempWord===undefined?{}:{30:x.tempWord})}}));
 }
 // Beta 25: s_cor_en=00 disables pressure ADC/DSP, 10 enables it.
 // Restrict to observed blank profile. All other CFG_EN bits remain identical.
 function isolationProfiles(original,unity,pressureAdc){
  if(original[4]!==0x1216||original[28]!==0x0800||!Number.isInteger(pressureAdc)||Math.abs(pressureAdc)>23593||
     !unity||unity[26]!==original[26]||unity[4]!==0x121a)return [];
  const on={...unity,28:original[28]};
  return [{id:"on-before",label:"Druck-ADC EIN (Referenz)",profile:on},
   {id:"off",label:"Druck-ADC AUS (s_cor_en=00)",profile:{...on,4:on[4]&~3}},
   {id:"on-after",label:"Druck-ADC EIN (Kontrolle)",profile:on}];
 }
 function isolationSummary(rows){
  const before=rows.find(x=>x.id==="on-before"&&x.status==="OK"),off=rows.find(x=>x.id==="off"&&x.status==="OK"),after=rows.find(x=>x.id==="on-after"&&x.status==="OK");
  const complete=!!(before&&off&&after),drift=complete?after.adcT-before.adcT:null;
  const delta=complete?off.adcT-(before.adcT+after.adcT)/2:null;
  const threshold=complete?Math.max(50,before.spreadT*5,off.spreadT*5,after.spreadT*5,Math.abs(drift)*2):null;
  return {complete,baselineBefore:before?.adcT??null,offAdc:off?.adcT??null,baselineAfter:after?.adcT??null,drift,delta,threshold,
   pressureOffConfirmed:off?.pressureUpdateAbsent===true,
   significant:complete&&off.pressureUpdateAbsent===true&&Math.abs(delta)>threshold,
   limitations:["Nur ADC_S-Konversionspfad deaktiviert; keine Garantie, dass alle analogen Eingangsschaltungen stromlos sind.","Keine unabhängige Strommessung; RPGA2/SVDD unverändert."]};
 }
 // Beta 26: no s_cor_en switch after the field observation ADC_T=ADC_TC=32767.
 // CFG_AFE2 bit 10 is the documented ADC_T polarity switch; no other bits change.
 function polarityProfiles(original,unity,pressureAdc){
  if(original[4]!==0x1216||original[28]!==0x0800||!Number.isInteger(pressureAdc)||Math.abs(pressureAdc)>23593||
     !unity||unity[26]!==original[26]||unity[4]!==0x121a||unity[30]!==0x1142)return [];
  const normal={...unity,28:original[28]};
  return [{id:"normal-before",label:"ADC_T normal (Referenz)",profile:normal},
   {id:"inverted",label:"ADC_T invertiert (CFG_AFE2 Bit 10)",profile:{...normal,30:normal[30]^0x0400}},
   {id:"normal-after",label:"ADC_T normal (Kontrolle)",profile:normal}];
 }
 function polaritySummary(rows){
  const before=rows.find(x=>x.id==="normal-before"&&x.status==="OK"),inv=rows.find(x=>x.id==="inverted"&&x.status==="OK"),after=rows.find(x=>x.id==="normal-after"&&x.status==="OK");
  const complete=!!(before&&inv&&after),normal=complete?(before.adcT+after.adcT)/2:null,drift=complete?after.adcT-before.adcT:null;
  const odd=complete?(normal-inv.adcT)/2:null,even=complete?(normal+inv.adcT)/2:null;
  const threshold=complete?Math.max(50,before.spreadT*5,inv.spreadT*5,after.spreadT*5,Math.abs(drift)*2):null;
  return {complete,normalBefore:before?.adcT??null,inverted:inv?.adcT??null,normalAfter:after?.adcT??null,drift,odd,even,threshold,
   polarityConsistent:complete&&Math.abs(2*even)<=threshold&&Math.sign(normal)===-Math.sign(inv.adcT),
   adcTCBefore:before?.adcTC??null,adcTCInverted:inv?.adcTC??null,adcTCAfter:after?.adcTC??null,
   limitations:["Halbsumme/Halbdifferenz sind diagnostische Kenngrössen, keine kalibrierte ADC-Offsetkorrektur.","Kein unabhängiger Strom- oder SVDD-Messkanal; RPGA2 unverändert.","Druck-ADC bleibt aktiv: Beta 25 lieferte bei s_cor_en=00 gleichzeitig ADC_T und ADC_TC am positiven Anschlag."]};
 }
 function referenceConsistency(A,code,svddCode,rows,ref,tolerance=10){
  const v=A.SUPPLIES[svddCode],limits=A.SUPPLY_LIMITS[svddCode];
  if(!Number.isFinite(ref)||ref<=0||!limits)return null;
  const g=A.rpga(code),loR=ref*(1-tolerance/100),hiR=ref*(1+tolerance/100);
  const expectedCurrentUa=[limits[0]/hiR*1e6,limits[1]/loR*1e6];
  const expectedMuxV=[expectedCurrentUa[0]/1e6*g.i2u*8/9,expectedCurrentUa[1]/1e6*g.i2u*10/9];
  const nominalMux=v/ref*g.i2u;
  const unity=rows.find(x=>x.code===code&&x.g1===1&&x.g2===1&&x.status==="OK");
  const estimate=unity?matrixEstimate(A,unity,{diagnostic:true}):null;
  const observedMuxBoundsV=estimate?[.6+estimate.adc/(32768*(estimate.adc>=0?1.04*1.04:.96*.96)),.7+estimate.adc/(32768*(estimate.adc>=0?.96*.96:1.04*1.04))]:null;
  return {referenceOhm:ref,tolerancePercent:tolerance,referenceCurrentUa:v/ref*1e6,expectedCurrentUa,expectedMuxV,nominalMuxV:nominalMux,expectedUnityAdc:Math.round((nominalMux-.65)*32768),observedUnityAdc:estimate?.adc??null,observedMuxV:estimate?.mux??null,observedMuxBoundsV,observedCurrentUa:estimate?estimate.current*1000:null,requiredSupplyV:estimate?estimate.current/1000*ref:null,requiredVirtualSenseOhm:estimate?estimate.mux*g.g1*g.g2*ref/v:null,additionalCurrentHypothesisUa:estimate?(estimate.current*1000-v/ref*1e6):null,referenceCurrentEntirelyBelowRpgaRange:expectedCurrentUa[1]<g.minCurrent*1000,disjointMuxIntervals:observedMuxBoundsV?observedMuxBoundsV[0]>expectedMuxV[1]||observedMuxBoundsV[1]<expectedMuxV[0]:null,absoluteVerified:false,interpretation:"Hypothesenvergleich, keine Korrektur und keine Freigabe einer Versorgungsumschaltung. Referenzlast und SVDD nicht unabhängig am verbundenen Sensor bestätigt."};
 }
 function currentPathReview(A,originalCode,svddCode,measurement,referenceOhm,tolerance){
  const v=A.SUPPLIES[svddCode],ref=Number.isFinite(referenceOhm)&&referenceOhm>0?referenceOhm:null;
  const inferred=measurement?.current??null;
  const range=ref?rangeSelection(A,svddCode,ref,false,tolerance):null;
  const g=A.rpga(originalCode);
  const candidates=Array.from({length:16},(_,code)=>{const x=A.rpga(code);return {code,rpga2:x.g2,minUa:x.minCurrent*1000,maxUa:x.maxCurrent*1000,referenceRangeFits:range?range.currentCodes.includes(code):null,referenceMuxFits:range?range.validCodes.includes(code):null,adcInferredCurrentFits:Number.isFinite(inferred)?inferred>=x.minCurrent&&inferred<=x.maxCurrent:null};});
  return {referenceOhm:ref,nominalSvdd:v,referenceCurrentUa:ref?v/ref*1000000:null,adcInferredCurrentUa:Number.isFinite(inferred)?inferred*1000:null,
   originalRpga:originalCode,originalCurrentRangeUa:[g.minCurrent*1000,g.maxCurrent*1000],candidates,
   compatibleBoth:range?candidates.filter(c=>c.referenceMuxFits&&c.adcInferredCurrentFits).map(c=>c.code):[],
   referenceCandidate:range?referenceProbePlan(A,svddCode,range):null,switched:false,nativeReference:{availableInApp:false,method:"Original Elmos GUI / unterstütztes SSP3: separate Strommessung über Board-Messcallback; ESP32 ohne kalibrierten Stromkanal."}};
 }
 function afeDiagnosticSummary(rows){
  const base=rows.find(x=>x.id==="control-before"&&x.status==="OK"),end=rows.find(x=>x.id==="control-after"&&x.status==="OK");
  if(!base)return {reason:"Keine gültige AFE-Referenz.",rows};
  const delta=end?end.adcT-base.adcT:null;
  const threshold=Math.max(50,base.spreadT*5,end?.spreadT*5||0,Math.abs(delta??0)*2);
  return {baseline:base.adcT,finalBaseline:end?.adcT??null,baselineDrift:delta,thresholdDigits:threshold,complete:!!end,
   effects:rows.filter(x=>!x.id.startsWith("control")&&x.status==="OK").map(x=>({id:x.id,label:x.label,deltaT:x.adcT-base.adcT,deltaS:x.adcS-base.adcS,
    deltaCurrentUa:(x.adcT-base.adcT)/32768*1000000/x.i2u,significant:Math.abs(x.adcT-base.adcT)>threshold})),
   limitations:["ADC_T-Änderung ist keine unabhängige Strommessung.","RPGA2/SVDD unverändert.","Druckpfad nicht deaktiviert: keine isolierte Hardwarefreigabe."]};
 }
 function summarizeAfeRun(x,uid,pressureAdc){
    const signalBase=x.rows.find(v=>v.id==='control-before'&&v.status==='OK');
    x.summary=afeDiagnosticSummary(x.rows.filter(v=>!v.id.startsWith("internal-zero-")||v.id==="internal-zero-0-0"));
    if(!x.pressureSweep)x.pressureSweep={planned:0};
    x.pressureSweep.rows=x.rows.filter(v=>v.sweep).map(v=>({id:v.id,word:v.word,pga1:v.pga1,pga2:v.pga2,offsetStep:v.offsetStep,zero:v.zero,status:v.status,guard:v.guard,adcS:v.adcS??null,adcT:v.adcT??null,deltaAdcT:Number.isFinite(v.adcT)&&Number.isFinite(signalBase?.adcT)?v.adcT-signalBase.adcT:null,resistanceOhm:v.resistanceOhm??null,referenceRatio:uid==="002000FDF6F5"&&Number.isFinite(v.resistanceOhm)?SUITE_REF/v.resistanceOhm:null}));
    x.pressureSweep.measured=x.pressureSweep.rows.filter(v=>v.status==="OK").length;
    x.pressureSweep.factor286=x.pressureSweep.rows.filter(v=>v.pga1===3.5&&v.pga2===2.86&&v.offsetStep===0);
    x.internalZero={rows:x.rows.filter(v=>v.id.startsWith("internal-zero-")).map(v=>({id:v.id,status:v.status,g1:v.g1,g2:v.g2,adcS:v.adcS??null,adcT:v.adcT??null,normalizedAdc:Number.isFinite(v.adcT)?v.adcT/((v.g1??1)*(v.g2??1)):null,nominalResistanceOhm:v.resistanceOhm??null})),baselineAdcS:pressureAdc??null,zeroSignalConfirmed:x.rows.find(v=>v.id==="internal-zero-0-0")?.zeroSignalConfirmed===true,interpretation:"PGA1-Eingang auf internen Gleichtakt; keine physische Trennung der Brücke oder des Strompfads."};
    const good=x.rows.filter(v=>v.status==="OK"&&Number.isFinite(v.adcT)&&(!v.g1||v.g1===1&&v.g2===1));
    const t=good.map(v=>v.adcTNormalized??v.adcT),r=good.map(v=>v.resistanceOhm).filter(Number.isFinite);
    x.partialEvidence={successfulRows:good.length,adcTMin:t.length?Math.min(...t):null,adcTMax:t.length?Math.max(...t):null,nominalOhmMin:r.length?Math.min(...r):null,nominalOhmMax:r.length?Math.max(...r):null,absoluteVerified:false,complete:!!x.summary.complete};
 }
 async function diagnosticStatusRead(read,addr,{guard,pause,identityCheck,events}){
  try{return await read(addr);}
  catch(e){
   if(![0x32,0x34,0x36].includes(addr)||!/^(ESP32|SSP3) antwortet nicht auf /i.test(String(e?.message??e)))throw e;
   const event={at:new Date().toISOString(),addr,firstError:String(e.message),result:"pending"};events.push(event);
   try{
    await guard();await pause(150);await guard();
    // Different-address UID reads are CRC checked by the transport. Do not
    // use a potentially delayed first STATUS response as write authorization.
    // STATUS_SYNC reads do not clear its copied ADC update bits; no ADC/DSP
    // read takes place between the failed read and this bounded retry.
    await identityCheck();await guard();
    const value=await read(addr);event.result="recovered";event.value=value;return value;
   }catch(re){event.result="failed";event.retryError=String(re?.message??re);throw re;}
  }
 }
 // Adaptive short comparison: same acceptance limits as the final display.
 function fastComparisonReady(A,rows,d={}){
  const summary=matrixResult(A,rows),raw=summary.measurement;
  if(!raw||raw.profileCount<2||raw.disagreement>2)return false;
  const evidence=matrixEvidence(A,rows,{...d,matrixSummary:summary});
  const ok=evidence.profileEvidence.filter(x=>x.status==="OK");
  return ok.length>=2&&ok.every(x=>x.matchRegisters&&x.sourceStart===2&&x.sourceEnd===2&&x.sampleCount>=6&&x.freshProofCount===x.sampleCount&&x.freshProofTotal===x.sampleCount&&(!Number.isFinite(x.firstToMedian)||Math.abs(x.firstToMedian)<=350)&&(!Number.isFinite(x.gainResidual)||Math.abs(x.gainResidual)<=Math.max(350,Math.abs(x.normalizedAdc*x.gain)*.08)));
 }
 // Stable near-limit low current cannot be corrected by TPGA gain.
 // All existing freshness/readback/range safeguards apply; diagnostic only.
 function fastDiagnosticReady(A,rows,d={}){
  if(d.firstFault||d.benchError||d.impedanceDiagPolicy?.baselinePins)return false;
  const summary=matrixResult(A,rows,{diagnosticEarlyStop:true}),raw=summary.diagnosticEstimate,valid=summary.raw;
  if(summary.measurement||!raw||raw.profileCount<2||raw.disagreement>2||valid.length<2||!valid.some(v=>v.muxOK)||valid.some(v=>v.currentOK))return false;
  if(!valid.every(v=>v.current<v.minCurrent&&v.current>=v.minCurrent*.9&&v.svdd===valid[0].svdd&&(v.code>>1)===(valid[0].code>>1)))return false;
  const completed=rows.filter(r=>r.samples.length>0);
  if(completed.length!==valid.length||new Set(completed.map(r=>[r.code,r.g1,r.g2].join("/"))).size<2)return false;
  const evidence=matrixEvidence(A,rows,{...d,matrixSummary:summary}).profileEvidence.filter(x=>x.status==="OK");
  return evidence.length===valid.length&&evidence.every(x=>x.matchRegisters&&x.sourceStart===2&&x.sourceEnd===2&&x.sampleCount>=6&&x.freshProofCount===x.sampleCount&&x.freshProofTotal===x.sampleCount&&Number.isFinite(x.firstToMedian)&&Math.abs(x.firstToMedian)<=350&&Number.isFinite(x.gainResidual)&&Math.abs(x.gainResidual)<=Math.max(350,Math.abs(x.normalizedAdc*x.gain)*.08));
 }
 // STATUS.bs_fail is W1C; HW_DIAG is the live filtered condition (E703.11 status registers).
 // Only acknowledge an event already present before the first profile change.
 async function qualifyOriginalSupply(io,guard,record,baselinePins=0,retryTransient=false){
  const capture=async()=>{await guard();const hw=await io.read(0x34),status=await io.read(0x36);const entry={at:new Date().toISOString(),hw,status};record.samples.push(entry);return entry;};
  const safe=x=>!impedanceDiagFault(x.hw,baselinePins)&&!(x.status&1);
  const first=await capture();
  if(!safe(first)){record.result="active-hardware-or-idle";return false;}
  if(!(first.status&0x80)){if(baselinePins){for(let i=0;i<2;i++){await io.pause(100);const x=await capture();if(!safe(x)||(x.status&0x80)){record.result="baseline-not-stable";return false;}}}record.result="no-event";return true;}
   if(baselinePins){record.result="supply-event-with-input-warning";return false;}
  record.result="pending";
  for(let i=0;i<2;i++){await io.pause(100);const x=await capture();if(!safe(x)){record.result="active-hardware-or-idle";return false;}}
  if(typeof io.acknowledgeSupplyEvent!=="function"){record.result="ack-unavailable";return false;}
  record.acknowledgements=0;
  for(let attempt=0;attempt<(retryTransient?2:1);attempt++){
   if(attempt){
    record.retryReason="latched-event-recurred-without-live-fault";
    for(let i=0;i<5;i++){await io.pause(100);const x=await capture();if(!safe(x)){record.result="event-recurred-or-hardware-fault";return false;}}
    if(!(record.samples.at(-1).status&0x80)){record.result="event-recurred-or-hardware-fault";return false;}
   }
   await guard();await io.acknowledgeSupplyEvent();record.acknowledged=true;record.acknowledgements++;
   let recurred=false;
   for(let i=0;i<5;i++){await io.pause(100);const x=await capture();if(!safe(x)){record.result="event-recurred-or-hardware-fault";return false;}if(x.status&0x80){recurred=true;break;}}
   if(!recurred){record.result="cleared-and-stable";return true;}
  }
  record.result="event-recurred-or-hardware-fault";return false;
 }
 async function matrixCycle(io,A,{original,profiles,range,guard,snap,ram,nvm,words,r,progress,afeDiagnostic=false,pressureIsolation=false,exhaustive=false,fastComparison=false,baselinePins=0,impedanceOnly=false,optimized=false,electricalProbe=false}){
  const d=r.diagnostic,rows=d.matrixRows=[],trace=d.benchTrace=[],steps=d.benchSteps=[]; d.restoreSamples=[];d.statusReadRecovery=io.statusReadRecovery??[]; d.plannedProfiles=profiles;d.minimumPressureProfile={word:original[28]??null,confirmedMinimum:original[28]===0x0800,offsetDacCode:original[28]===undefined?null:(original[28]>>2)&31,pga1Code:original[28]===undefined?null:original[28]&3,pga2Code:original[28]===undefined?null:(original[28]>>7)&15}; const addresses=afeDiagnostic?[26,30,4,28]:[26,30,4];
  const note=x=>{steps.push(x);progress(x);};
  let phase="Original",authorized=false,error=null,dirty=false,restoring=false;
  const wait=async want=>{for(let i=0;i<30;i++){await guard();if(!!((await io.read(0x36))&1)===want)return;await io.pause(20);}throw Error("Idle/Start nicht bestätigt.");};
  const cmd=async w=>{await guard();await io.write(0x22,w);await wait(w===0x7bba);};
  const configure=async profile=>{for(const a of addresses){await guard();const current=await io.read(a);if(current!==profile[a]){await io.write(a,profile[a]);if(await io.read(a)!==profile[a])throw Error("Register-Rücklesen fehlgeschlagen: "+a);}else if(!optimized&&await io.read(a)!==profile[a])throw Error("Register-Rücklesen fehlgeschlagen: "+a);}};
  const fault=async()=>{await guard();const hw=await io.read(0x34),status=await io.read(0x36);d.diag=hw;
   const t={at:new Date().toISOString(),phase,hw,status};if(!trace.length||trace.at(-1).phase!==phase||trace.at(-1).hw!==hw||trace.at(-1).status!==status)trace.push(t);
   if(impedanceDiagFault(hw,baselinePins)||(!restoring&&(status&0x80))){if(!d.firstFault)d.firstFault={...t,bridgeSupplyEvent:!!(status&0x80)};throw Error(phase+": "+((status&0x80)?"Brückenversorgungsereignis STATUS.bs_fail; ":"")+"Hardwarediagnose 0x"+hw.toString(16)+" / STATUS 0x"+status.toString(16));}
  };
  const checkProfile=async p=>{const actual={};for(const a of addresses){actual[a]=await io.read(a);if(actual[a]!==p[a])throw Error("Aktives Messprofil nicht bestätigt: "+a);}return actual;};
  const sample=async()=>{const startedAt=new Date().toISOString();await fault();const proof=typeof io.freshEvidence==="function"?await io.freshEvidence():{value:await io.fresh(),status:null};const adc=proof.value,sync=(impedanceOnly||optimized)&&Number.isInteger(proof.status)?proof.status:await io.read(0x32),rawTc=await io.read(0x26),tc=rawTc>=32768?rawTc-65536:rawTc;await fault();return {adc,adcWord:Number.isInteger(adc)?adc&65535:null,tc,tcWord:rawTc,sync,freshStatus:proof.status??null,hw:d.diag,startedAt,at:new Date().toISOString()};};
  const activate=async p=>{dirty=true;await cmd(0x7bba);await configure(p);await io.read(0x28);await cmd(0x8b93);await fault();return await checkProfile(p);};
  const restore=async()=>{phase="Original nach Teiltest";restoring=true;try{const actual=await activate(original);const adc=await io.fresh();await fault();d.restoreSamples.push({actual,adc,hw:d.diag,status:await io.read(0x36),at:new Date().toISOString()});dirty=false;}finally{restoring=false;}};
  try{
   await guard();
   d.originalSupplyCheck={samples:[],acknowledged:false,result:"pending"};
   if(!await qualifyOriginalSupply(io,guard,d.originalSupplyCheck,baselinePins,optimized)){
    const last=d.originalSupplyCheck.samples.at(-1);d.firstFault={...last,phase,bridgeSupplyEvent:!!(last?.status&0x80)};
    throw Error("Original: Brückenversorgung nicht bestätigt ("+d.originalSupplyCheck.result+"). Keine Messprofiländerung.");
   }
   if(d.originalSupplyCheck.acknowledged)note((d.originalSupplyCheck.acknowledgements===2?"Versorgungsprüfung automatisch wiederholt. ":"")+"Gespeichertes Brückenversorgungsereignis quittiert; Originalprofil 500 ms ohne erneutes Ereignis überwacht.");
   await fault();await io.grant();if(!optimized){await io.authorize(original,profiles[0].profile);authorized=true;}
   await fault();phase="Original Kontrolltest";
   if(fastComparison||original[28]!==undefined&&original[28]!==0x0800){note("Originalprofil: laufenden Zustand und Register lesen, ohne zusätzlichen Idle/Start");if((await io.read(0x36))&1)throw Error("Originalprofil nicht aktiv; keine Messprofiländerung.");await checkProfile(original);await fault();}
   else{note("Originalprofil: Idle/Start und Dioden-/ADC_TC-Referenz");await activate(original);}
   const skipPressure=impedanceOnly||(optimized&&d.pressureBlank===true);
   d.matrixBaseline=[];for(let i=0;i<(skipPressure?1:3);i++)d.matrixBaseline.push(await sample());dirty=false;
   if(!skipPressure&&typeof io.freshPressure==="function"){
    const samples=[];
    try{
     await guard();await io.read(0x2a); // clear the previous ADC_S update
     for(let i=0;i<5;i++){await fault();samples.push(await io.freshPressure());}
     await fault();
     d.pressure=pressureSummary(samples,words,ram[map.findIndex(x=>x[0]===28)],original);
    }catch(e){if(d.firstFault)throw e;d.pressure={samples,adc:null,reason:e.message};}
   }
   const bases=new Map();
   const fast=fastComparison&&!range&&!afeDiagnostic&&!pressureIsolation&&!exhaustive;
   if(fast)d.fastComparison={planned:profiles.length,executed:0,skippedAfterSuccess:0,earlyStop:false,impedanceOnly,baselineSamples:d.matrixBaseline.length,pressureSamplesSkipped:skipPressure,pressureSkipReason:skipPressure?(impedanceOnly?"impedance-only":"uncalibrated-pressure-profile"):null};
   for(const p of profiles){
    const row={code:p.code,g1:p.g1,g2:p.g2,expected:p.expected,profile:p.profile,samples:[],status:"offen"};rows.push(row);
    phase="RPGA "+p.code+" / TPGA "+p.g1+" × "+p.g2;
    if(!range&&(p.code&1)&&!baselinePins&&!unknownSiblingAllowed(A,p,bases.get(p.code&~1))){row.status="übersprungen – RPGA1-Reserve";continue;}
    if(!matrixGainAllowed(p,bases.get(p.code))){row.status="übersprungen – Gain-Reserve";continue;}
    if(range&&(p.code>>1)!==(d.originalCode>>1)&&p.g1*p.g2>1){const b=bases.get(p.code),d0=b.median/32768;const lo=Math.min(...[.6,.7].flatMap(ref=>[.96*.96,1.04*1.04].map(k=>ref+d0/k))),hi=Math.max(...[.6,.7].flatMap(ref=>[.96*.96,1.04*1.04].map(k=>ref+d0/k)));if(hi<p.min||lo>p.max){row.status="übersprungen – Unity-Referenz widerspricht der Last";continue;}}
    await io.authorize(original,p.profile);authorized=true;note(phase);
    if(fast)d.fastComparison.executed++;
    try{
     row.actualStart=await activate(p.profile);
     // Capture the first fresh conversion, then a delayed series. An
     // out-of-recommendation raw sample ends only this stage; hard HW fault ends all.
     row.samples.push(await sample());
     if(Math.abs(row.samples[0].adc)>23593){row.status="ADC ausserhalb empfohlenem Bereich";}
     else{
      await io.pause(300);await fault();
      for(let i=0;i<5;i++){const x=await sample();row.samples.push(x);if(Math.abs(x.adc)>23593){row.status="ADC ausserhalb empfohlenem Bereich";break;}}
     }
     const a=row.samples.slice(1).map(x=>x.adc).sort((x,y)=>x-y);
     if(a.length===5){row.median=a[2];row.spread=a.at(-1)-a[0];if(row.status==="offen")row.status=row.spread<=350?"OK":"instabil";}
     if(row.status==="offen")row.status="unvollständig";
     if(Number.isFinite(row.median))row.muxModel=.65+row.median/(32768*p.g1*p.g2);
     if(p.g1===1&&p.g2===1)bases.set(p.code,row);
     row.actualEnd=await checkProfile(p.profile);
     if(row.status!=="OK"&&p.g1*p.g2>1)bases.delete(p.code);
    }catch(e){row.status="Abbruch: "+e.message;throw e;}
    await restore();
    const normalReady=fast&&fastComparisonReady(A,rows,d);
    const diagnosticReady=fast&&optimized&&!normalReady&&fastDiagnosticReady(A,rows,d);
    if(normalReady||diagnosticReady){
     d.fastComparison.earlyStop=true;d.fastComparison.stopReason=diagnosticReady?"consistent-diagnostic-current-outside-range":"consistent-recommended-profiles";
     for(const remaining of profiles.slice(rows.length)){
      rows.push({code:remaining.code,g1:remaining.g1,g2:remaining.g2,expected:remaining.expected,profile:remaining.profile,samples:[],status:diagnosticReady?"übersprungen – konsistente diagnostische Schätzung":"übersprungen – zwei konsistente Messprofile bestätigt"});
      d.fastComparison.skippedAfterSuccess++;
     }
     note(diagnosticReady?"Zwei konsistente Diagnoseprofile bestätigt. Strom ausserhalb Betriebsbereich; weitere TPGA-Profile nicht erforderlich.":"Zwei konsistente Messprofile bestätigt. Restliche Messkombinationen nicht erforderlich.");
     break;
    }
   }
   if(pressureIsolation){
    const x=d.currentPolarity={schema:"bridge-current-polarity-26",rows:[],skipped:[],priorFieldFailure:{adcT:32767,adcTC:32767,pressureUpdate:0xc01c,config:0x1218,interpretation:"Sättigung, keine gültige Strommessung; nicht erneut anfahren."}};
    const unity=rows.find(v=>v.code===d.originalCode&&v.g1===1&&v.g2===1&&v.status==="OK");
    const variants=d.pressure?.stable&&typeof io.freshPressure==="function"&&words[16]===0x1214?polarityProfiles(original,unity?.profile,d.pressure.adc):[];
    if(!variants.length)x.skipped.push("Nur bestätigtes Factory-Profil mit gültigem Unity-Profil und stabiler Druckmessung zugelassen.");
    for(const v of variants){
     const row={...v,samples:[],status:"offen"};x.rows.push(row);
     phase="ADC_T-Polarität: "+v.label;note(phase);
     await io.authorize(original,v.profile,{pressureAdc:d.pressure.adc,polarity:true});
     try{
      row.actualStart=await activate(v.profile);
      await io.read(0x2a);await io.pause(300);
      for(let i=0;i<6;i++){
       const z=await sample(),pressureUpdate=await io.read(0x36),adcS=await io.freshPressure();
       row.samples.push({...z,pressureUpdate,adcS,adcSWord:adcS&65535});
       if(Math.abs(z.adc)>23593||Math.abs(z.tc)>=32767||Math.abs(adcS)>23593){row.status="ADC ausserhalb empfohlenem Bereich";break;}
      }
      row.actualEnd=await checkProfile(v.profile);
      if(row.samples.length===6&&row.status==="offen"){
       const median=key=>row.samples.slice(1).map(z=>z[key]).sort((a,b)=>a-b);
       const t=median("adc"),tc=median("tc"),sp=median("adcS");
       row.adcT=t[2];row.adcTC=tc[2];row.adcS=sp[2];row.spreadT=t[4]-t[0];row.spreadTC=tc[4]-tc[0];row.spreadS=sp[4]-sp[0];
       row.status=row.spreadT<=350&&row.spreadTC<=350&&row.spreadS<=350?"OK":"instabil";
      }
     }catch(e){row.status="Abbruch: "+e.message;throw e;}
     await restore();
     if(row.status!=="OK"&&v.id==="normal-before"){x.skipped.push("Referenz ungültig; keine Invertierung.");break;}
     // Even when the inverted ADC saturates, measure the normal control after restoration.
    }
    x.summary=polaritySummary(x.rows);
   }
   if(afeDiagnostic&&!pressureIsolation){
    const x=d.afeDiagnostic={schema:"bridge-afe-24",rows:[],skipped:[],pressureReference:d.pressure?.adc??null};
    const unity=rows.find(v=>v.code===d.originalCode&&v.g1===1&&v.g2===1&&v.status==="OK");
    const filterWords=words.slice(24,27),svddLimits=A.SUPPLY_LIMITS[original[26]&3];
    const weakAllowed=electricalProbe&&weakProbeAllowed(A,original,unity);
    const variants=d.pressure?.stable&&typeof io.freshPressure==="function"?(electricalProbe?electricalProfiles(original,unity?.profile,d.pressure.adc,weakAllowed):original[28]===0x0800?afeDiagnosticProfiles(original,unity?.profile,d.pressure.adc,exhaustive):exhaustive?calibratedZeroProfiles(original,unity?.profile,d.pressure.adc,filterWords):[]):[];
    if(electricalProbe){x.schema="bridge-electrical-52";x.weakAllowed=weakAllowed;if(!weakAllowed)x.skipped.push({id:"weak-pulldown-toggle",reason:"Strom-/MUX-Bereich oder konservative obere Stromreserve nicht bestätigt."});}
    let zeroBase=null,signalBase=null;
    if(exhaustive&&!electricalProbe){const zero=variants.filter(v=>v.id.startsWith("internal-zero-")),sweep=variants.filter(v=>v.sweep),rest=variants.filter(v=>!v.sweep&&!v.id.startsWith("internal-zero-"));if(zero.length)variants.splice(0,variants.length,rest[0],zero[0],...sweep,...zero.slice(1),...rest.slice(1));}
    x.pressureSweep={planned:variants.filter(v=>v.sweep).length,filterWords,referenceOhm:r.uid==="002000FDF6F5"?SUITE_REF:null,policy:"Keine Widerstandskorrektur. Dokumentierte Gain-Wörter; jeder Test mit Rücklesen und Wiederherstellung. 2.86 zuerst."};
    x.skipped.push({id:"rpga2",reason:"Keine unabhängige Strombestätigung; RPGA2/SVDD bleiben unverändert."},{id:"pressure-off",reason:"Druckpfad-Deaktivierung in dieser Beta nicht freigegeben."});
    if(!variants.length)x.skipped.push({id:"afe",reason:"Druck-AFE-Spezialtest nicht freigegeben: keine geeignete bestätigte Ausgangskonfiguration oder Unity-Referenz; Brückenstrommatrix bleibt erhalten."});
    for(const v of variants){
     const row={...v,samples:[],status:"offen",i2u:A.rpga(d.originalCode).i2u};x.rows.push(row);
     phase="AFE-Diagnose: "+v.label;
     if(electricalProbe&&v.id.startsWith("zero-offset-")){
      const z=x.rows.find(r=>r.id==="internal-zero");
      if(z?.status!=="OK"||Math.abs(z.adcS)>350||pressureFilterGain(filterWords)===null){row.status="übersprungen – internes Nullsignal oder Druckfilter nicht bestätigt";continue;}
     }
     if(v.sweep){row.guard=pressureSweepGuard(v,v.zero?zeroBase:signalBase,filterWords,svddLimits);if(!row.guard.allowed){row.status="übersprungen – "+row.guard.reason;continue;}}
     if(v.g1*v.g2>1&&(!zeroBase||Math.abs(zeroBase.adcS)>350||!matrixGainAllowed(v,zeroBase))){row.status="übersprungen – internes Nullsignal / Gain-Reserve";continue;}
     note(phase);
     await io.authorize(original,v.profile,{pressureAdc:d.pressure.adc,filterWords,...(electricalProbe?{electrical:true,unityRow:unity}:{}),...(v.sweep?{sweepId:v.id,sweepBaseline:v.zero?zeroBase:signalBase}:{})});
     try{
      row.actualStart=await activate(v.profile);
      await io.pause(300);await io.read(0x2a);
      for(let i=0;i<6;i++){
       const t=await sample(),adcS=await io.freshPressure();await fault();
       row.samples.push({...t,adcS,adcSWord:adcS&65535});
       const pressureLimit=row.guard?.adcLimit??(pressureFilterGain(filterWords)!==null?Math.floor(.7*32768*pressureFilterGain(filterWords)):23593);
       if(Math.abs(t.adc)>23593||Math.abs(adcS)>pressureLimit){row.status="ADC ausserhalb empfohlenem Bereich";break;}
      }
      row.actualEnd=await checkProfile(v.profile);
      if(row.samples.length===6&&row.status==="offen"){
       const t=row.samples.slice(1).map(z=>z.adc).sort((a,b)=>a-b),s=row.samples.slice(1).map(z=>z.adcS).sort((a,b)=>a-b);
       row.adcT=t[2];row.adcS=s[2];row.spreadT=t[4]-t[0];row.spreadS=s[4]-s[0];
       row.adcTNormalized=(v.profile[30]&0x0400)?-row.adcT:row.adcT;
       row.mux=.65+row.adcTNormalized/(32768*(v.g1??1)*(v.g2??1));row.currentUa=row.mux*1000000/row.i2u;
       row.resistanceOhm=A.SUPPLIES[original[26]&3]*1000000/row.currentUa;
       row.status=row.spreadT<=350&&row.spreadS<=350?"OK":"instabil";
      }
     }catch(e){row.status="Abbruch: "+e.message;throw e;}
     await restore();
     if(v.id==="control-before")signalBase=row;
     if(v.id==="internal-zero-0-0"){zeroBase={...row,median:row.adcT};if(row.status==="OK"&&Math.abs(row.adcS)>350){row.zeroSignalConfirmed=false;x.skipped.push({id:"internal-zero-higher",reason:"Interner Nullpunkt nicht ausreichend bestätigt (ADC_S > ±350 Digits)."});}else row.zeroSignalConfirmed=row.status==="OK";}
     if(v.id==="control-before"&&row.status!=="OK"){x.skipped.push({id:"remaining",reason:"AFE-Kontrollprofil nicht stabil."});break;}
     if(row.status!=="OK"&&v.id!=="control-after"){if(v.sweep){if(v.zero)zeroBase=null;else signalBase=null;continue;}if(v.id.startsWith("internal-zero-")){zeroBase=null;continue;}x.skipped.push({id:"remaining",reason:"ADC-Grenze oder Instabilität; weitere AFE-Variationen nicht ausgeführt."});break;}
    }
    summarizeAfeRun(x,r.uid,d.pressure?.adc??null);
   }
  }catch(e){error=e.message;d.benchError=error;d.failureContext={phase,message:error,dirty,at:new Date().toISOString()};}
  finally{
   if(authorized){
    try{
     if(dirty){note("Originalprofil wiederherstellen");await restore();}
     note("Original-RAM und NVM prüfen …");d.finalRam=await snap();d.finalNvm=await nvm();d.finalStatus=await io.read(0x36);d.finalHw=await io.read(0x34);await guard();if(!eq(ram,d.finalRam)||!eq(words,d.finalNvm))throw Error("Original-RAM oder NVM weicht ab.");
     r.restored=true;note("Original-RAM und NVM vollständig bestätigt.");
     if((optimized||electricalProbe)&&(impedanceDiagFault(d.finalHw,baselinePins)||(d.finalStatus&0x81))){error="Hardwarezustand nach Rückprüfung nicht bestätigt.";d.benchError=error;d.firstFault??={phase:"Abschliessende Rückprüfung",hw:d.finalHw,status:d.finalStatus,bridgeSupplyEvent:!!(d.finalStatus&0x80)};}
    }catch(e){
     r.restored=false;d.restoreError=e.message;
     try{await guard();await io.restart();await guard();await io.grant();if(!eq(ram,await snap())||!eq(words,await nvm()))throw Error("Kaltstart-Rückprüfung weicht ab.");phase="Original nach Kaltstart";await fault();await io.fresh();await fault();r.restored=true;}
     catch(re){d.restartError=re.message;await io.unconfirmed("Matrix-Wiederherstellung nicht bestätigt: "+re.message);}
    }
   }
  }
  if(d.afeDiagnostic){summarizeAfeRun(d.afeDiagnostic,r.uid,d.pressure?.adc??null);if(electricalProbe)d.electrical=electricalReport(d.afeDiagnostic,rows);}
  if(r.restored===true&&!error){
   const summary=matrixResult(A,rows,{diagnosticEarlyStop:d.fastComparison?.stopReason==="consistent-diagnostic-current-outside-range"});d.matrixSummary=summary;r.measurement=range?null:summary.measurement??null;
   d.evidence=matrixEvidence(A,rows,d,range?.expectedOhm??null,range?.tolerance??10);
   if(!range&&(summary.measurement||summary.diagnosticEstimate))d.rpgaRecommendation=recommendRpga(A,rows,d.originalCode);
   r.notice=r.measurement?"Nominale Widerstandsschätzung · "+r.measurement.profileCount+" Messprofile · Absolutwert nicht bestätigt · Original-RAM/NVM bestätigt.":summary.reason+" · Original-RAM/NVM bestätigt.";
   if(range){d.referenceProbe={selected:rows.some(x=>(x.code>>1)!==(d.originalCode>>1))?referenceProbePlan(A,original[26],range):null,completeLoadConfirmed:range.verified,matched:!!summary.measurement&&!d.evidence.referenceMismatch};r.notice="Referenztest: "+(d.referenceProbe.matched?"Nominalmodell innerhalb Referenztoleranz (keine Absolutfreigabe).":"Referenz nicht bestätigt; Rohdaten prüfen.")+" · Original-RAM/NVM bestätigt.";}
   return r;
  }
  if(rows.some(v=>v.status==="OK")){d.partialMatrixSummary=matrixResult(A,rows);d.evidence=matrixEvidence(A,rows,d,range?.expectedOhm??null,range?.tolerance??10);}
  r.notice=r.restored===false?"Wiederherstellung NICHT bestätigt – Sensor stromlos machen und neu verbinden.":error?"Messmatrix abgebrochen: "+error+(r.restored?" · Originalprofil bestätigt.":""):"Messmatrix beendet · "+rows.filter(x=>x.status==="OK").length+" von "+profiles.length+" Profilen im empfohlenen Bereich · Original-RAM/NVM bestätigt.";
  return r;
 }
 // Only the documented startup interface changes may differ from NVM.
 function startupDifferenceAllowed(cal,words,addr,actual,{iface=null,confirmed=false,psscRecovery=false,ssp3Startup=false,r5Handoff=false}={}){
  if(!confirmed)return false;
  // Exact timed-PLC startup word already validated by CAL. Do not enable
  // the broader PSSC recovery mask or accept unrelated interface changes.
  if(iface==="plc"&&addr===6&&ssp3Startup&&words[17]===0x6c06&&actual===0x6c04)
   return cal.timedPlcRamMatches?.(words,actual)===true;
  if(iface==="plc"&&(addr===6||addr===10))return cal.oneWireBootRegisterMatches?.(words,actual,addr,{startupAccess:true,psscRecovery,r5Handoff})===true;
  if(iface==="i2c"&&addr===6)return cal.i2cBootRegisterMatches?.(words,actual)===true;
  // The existing SSP3 blank-pressure initialization activates ADC_S,
  // continuous conversion and mandatory AFE bit 11 in RAM only. Accept
  // only the exact words on a manufacturer-profile/CRC checked blank.
  if(iface==="plc"&&cal.uncalibratedPressureBlank?.(words)===true){
   if(addr===4)return actual===(words[16]|2);
   if(addr===14)return words[21]===0&&actual===1;
   if(addr===28)return actual===(words[28]|0x0800);
  }
  return false;
 }
 async function analyze(io,cal,A,{measure=false,allowRestart=false,expectedOhm=null,verified=false,tolerance=10,iface=null,psscRecovery=false,readOnly=false,bench=false,matrix=false,afeDiagnostic=false,pressureIsolation=false,exhaustive=false,fastComparison=false,impedanceOnly=false,optimized=false,electricalProbe=false,onOriginal=null,startGate=null,progress=()=>{}}={}){
  const uid=await io.uid(),guard=async()=>{if(await io.uid()!==uid)throw Error("Sensor-UID geändert.");};
  // A read snapshot is idempotent. Re-read the failed image once on
  // a transport timeout, under the same exclusive session and UID.
  // Never retry an AFE write, supply acknowledgement or START/IDLE.
  const snapshotReadRecovery=[];
  let recoveryUsed=false;
  const recoverRead=async(kind,read)=>{
   let address=null;
   const track=a=>{address=a;};
   try{return await read(track);}
   catch(e){
    if(!readOnly||iface!=="plc"||recoveryUsed||typeof io.prepareSnapshotRetry!=="function"||!/^(ESP32|SSP3) antwortet nicht auf PLC /i.test(String(e?.message??e)))throw e;
    recoveryUsed=true;
    const event={kind,address,at:new Date().toISOString(),firstError:String(e.message),result:"pending"};snapshotReadRecovery.push(event);
    progress(kind+" · Lesetimeout"+(address===null?"":" bei 0x"+address.toString(16).padStart(2,"0"))+"; Verbindung prüfen und einmal vollständig neu lesen …");
    try{
     await io.prepareSnapshotRetry(kind);
     await guard();
     const value=await read(track);
     event.result="recovered";event.finishedAt=new Date().toISOString();
     progress(kind+" · Wiederholung erfolgreich.");
     return value;
    }catch(re){event.result="failed";event.retryError=String(re?.message??re);progress(kind+" · Wiederholung fehlgeschlagen: "+event.retryError);throw re;}
   }
  };
  const nvm=()=>recoverRead("NVM",async track=>{await guard();const w=[];for(let i=0;i<64;i++){track(i*2);w.push(await io.nvm(i*2));}track(null);await guard();
   if(w.some(x=>!Number.isInteger(x)||x<0||x>65535)||cal.crc8(w)!==(w[15]>>>8)||cal.crc16(w)!==w[63])throw Error("NVM CRC8/CRC16 ungültig.");return w;});
  const snap=()=>recoverRead("RAM",async track=>{await guard();const out=[];if(typeof io.readRegisters==="function"){out.push(...await io.readRegisters(map.map(([a])=>a)));if(out.length!==map.length||out.some(w=>!Number.isInteger(w)||w<0||w>65535))throw Error("RAM-Blocklesung unvollständig.");}else for(const [a] of map){track(a);out.push(await io.read(a));}track(null);await guard();return out;});
  progress("64 NVM-Wörter werden gelesen …");const words=await nvm();
  const r={uid,words,measurement:null,restored:null,notice:"NVM vollständig geprüft; keine Kalibrierregister verändert."};
  const ram=await snap(),get=a=>ram[map.findIndex(x=>x[0]===a)],afe0=get(0x1a),svddCode=afe0&3;
  const ssp3Startup=startGate?.adapter==="ssp3"&&startGate?.iface==="plc"&&startGate?.canPrepare===true;
  const r5Handoff=iface==="plc"&&startGate?.adapter==="bridge"&&startGate?.r5Handoff===true;
  if(readOnly){
   const differences=map.flatMap(([addr,i],j)=>ram[j]===words[i]?[]:[{addr,ram:ram[j],nvm:words[i],allowed:startupDifferenceAllowed(cal,words,addr,ram[j],{iface,confirmed:allowRestart,psscRecovery,ssp3Startup,r5Handoff}),knownStartup:startupDifferenceAllowed(cal,words,addr,ram[j],{iface,confirmed:true,psscRecovery,ssp3Startup,r5Handoff})}]);
   const blocking=differences.filter(x=>!x.allowed);
   r.diagnostic={originalCode:(afe0>>4)&15,targetCode:(afe0>>4)&15,afe0,afe2:get(0x1e),cfg:get(4),actual0:afe0,actual2:get(0x1e),actualCfg:get(4),ramDifferences:differences,restartAvailable:allowRestart,startGate,diag:await io.read(0x34),status:await io.read(0x32)};
   r.restored=blocking.length===0?true:null;
   r.notice=blocking.length?(blocking.every(x=>x.knownStartup)?"RAM/NVM: bekannte Schnittstellen-/Erstabgleich-Startabweichungen, aber Kaltstart nicht bestätigt. Sensor neu initialisieren (Lastschalter aktiv). Messung gesperrt.":"RAM/NVM: "+blocking.length+" nicht freigegebene Abweichungen. Sensorzustand nicht bestätigt.") :"NVM gültig; Konfigurations-RAM entspricht dem NVM inklusive bestätigter Startabweichungen.";
   // In the published read-only path, collect the source and factory evidence
   // even if the configured temperature path cannot measure bridge current.
   if(svddCode!==3&&expectedOhm!=null){
    const range=rangeSelection(A,svddCode,expectedOhm,bench||verified,tolerance),code=(afe0>>4)&15;
    const low=A.signal({resistanceOhm:range.hi,svdd:A.SUPPLIES[svddCode],code}),high=A.signal({resistanceOhm:range.lo,svdd:A.SUPPLIES[svddCode],code});
    Object.assign(r.diagnostic,{range,source:get(0x1e)&3,expectedAdcMin:low.adc,expectedAdcMax:high.adc,expectedMuxMin:low.mux,expectedMuxMax:high.mux});
    try{const t=benchTarget(A,afe0,get(0x1e),get(4),range);r.diagnostic.plannedCode=(t[26]>>4)&15;}catch(e){r.diagnostic.planBlock=e.message;}
   }
   Object.assign(r.diagnostic,{source:get(0x1e)&3,g01:get(0x66),g2off:get(0x68),factoryTrimMatches:get(0x66)===words[11]&&get(0x68)===words[12],pressureBlank:cal.uncalibratedPressureBlank?.(words)===true,snapshotReadRecovery,originalRam:ram.slice(),ramAddressMap:map,originalNvm:words.slice(),supplyMeasured:false,supplyConfiguration:{cfgEn:get(4),cfgSbcIntf:get(0x12),thresholdSelect:(get(0x12)>>4)&15,prescalerSelect:get(0x12)&15,cfgAfe0:afe0,cfgAfe1:get(0x1c),cfgAfe2:get(0x1e),svddNominal:A.SUPPLIES[svddCode]??null,rpgaCode:(afe0>>4)&15}});
   if(r.diagnostic.diag&0x8000){
    progress("Brückenversorgungsfehler aktiv · Originalzustand ohne Schreibzugriff beobachten …");
    const observation=await observeSupplyFault(io,guard,r.diagnostic.diag,r.diagnostic.status);
    r.diagnostic.supplyObservation=observation;
    const last=observation.samples.at(-1);
    if(last){r.diagnostic.diag=last.hw;r.diagnostic.status=last.status;}
    if(observation.result==="live-fault-cleared"){
     // Only after the full CRC-checked RAM/NVM snapshot is reconfirmed.
     if(!eq(ram,await snap())||!eq(words,await nvm()))throw Error("Originalzustand während Versorgungsprüfung geändert.");
     progress("Aktiver Versorgungsfehler verschwunden · Original-RAM/NVM erneut bestätigt; gespeichertes Ereignis separat prüfen.");
    }else{r.notice=preflightBlockReason(r.diagnostic)??"Brückenversorgung nicht bestätigt. Keine Messprofiländerung.";progress(r.notice);}
   }
   if(typeof onOriginal==="function")onOriginal({...r,words:words.slice(),diagnostic:{...r.diagnostic,originalRam:ram.slice(),originalNvm:words.slice()}});
   if(!measure)return r;
   if(blocking.length)return r;
   if(bench){
    const policy=impedanceDiagPolicy(r.diagnostic,matrix&&fastComparison&&!afeDiagnostic&&!pressureIsolation&&!exhaustive&&expectedOhm===null);r.diagnostic.impedanceDiagPolicy=policy;
     if(!allowRestart||get(0x0e)!==1||svddCode===3||!r.diagnostic.factoryTrimMatches||((await io.read(0x36))&1)||!policy.allowed||r.diagnostic.supplyObservation&&r.diagnostic.supplyObservation.result!=="live-fault-cleared"){r.notice="Prüfplatztest nicht freigegeben: "+(policy.reason||"Kaltstart, RUN, Factory- und störungsfreies Profil erforderlich.");return r;}
     if(policy.baselinePins)progress("Unabgeglichenes Factory-Profil: vorhandene SIP/SIN-Warnungen · nur Strommessung bei unverändertem RPGA/SVDD.");
    if(matrix){let profiles;try{profiles=matrixProfiles(A,afe0,get(0x1e),get(4),r.diagnostic.range,!!r.diagnostic.range,exhaustive);}catch(e){r.notice=e.message;return r;}if(policy.baselinePins){profiles=profiles.filter(p=>p.code===r.diagnostic.originalCode);if(!profiles.length||!profiles.some(p=>p.g1===1&&p.g2===1)){r.notice="Kein sicheres Unity-Gain-Profil bei unveränderter Brückenversorgung.";return r;}}const extended=afeDiagnostic&&!r.diagnostic.range;const original={26:afe0,30:get(0x1e),4:get(4),...(extended?{28:get(0x1c)}:{})};if(extended)profiles=profiles.map(p=>({...p,profile:{...p.profile,28:original[28]}}));if(extended&&exhaustive&&!pressureIsolation&&!electricalProbe)profiles=profiles.filter(p=>p.g1===1&&p.g2===1&&(original[28]!==0x0800||(r.diagnostic.originalCode&1)||p.code===r.diagnostic.originalCode));return matrixCycle(io,A,{original,profiles,range:r.diagnostic.range,guard,snap,ram,nvm,words,r,progress,afeDiagnostic:extended,pressureIsolation:extended&&pressureIsolation,exhaustive:extended&&exhaustive,fastComparison,baselinePins:policy.baselinePins,impedanceOnly:impedanceOnly&&fastComparison&&!extended&&!r.diagnostic.range,optimized:optimized&&fastComparison&&!extended&&!r.diagnostic.range,electricalProbe});}
    let target;try{target=benchTarget(A,afe0,get(0x1e),get(4),r.diagnostic.range);}catch(e){r.notice=e.message;return r;}
    const original={26:afe0,30:get(0x1e),4:get(4)};r.diagnostic.targetCode=(target[26]>>4)&15;r.diagnostic.targetAfe0=target[26];r.diagnostic.targetAfe2=target[30];r.diagnostic.targetCfg=target[4];
    const rr=r.diagnostic.range,code=r.diagnostic.targetCode; r.diagnostic.targetPrediction={nominal:A.plan({minOhm:rr.lo,maxOhm:rr.hi,svddCode,fullSupplyTolerance:false}).candidates.find(c=>c.code===code),full:A.plan({minOhm:rr.lo,maxOhm:rr.hi,svddCode,fullSupplyTolerance:true}).candidates.find(c=>c.code===code)};
    return benchCycle(io,A,{original,target,range:r.diagnostic.range,guard,snap,ram,nvm,words,r,progress});
   }
   if(verified){r.notice="Temporäre RPGA-Tests sind in dieser Version nach dem Hardwarefehler deaktiviert.";return r;}
   if(r.diagnostic.diag&0x8000){r.notice="Brückenversorgungsfehler aktiv. Keine Widerstandsschätzung.";return r;}
  }
  if(!measure)return r;
  if(svddCode===3||get(0x0e)!==1){r.notice="Kein unterstützter kontinuierlicher Messmodus / SVDD.";return r;}
  let p;try{p=plan(get(0x1e),get(4));}catch(e){r.notice=e.message;return r;}
  const originalCode=(afe0>>4)&15,range=rangeSelection(A,svddCode,expectedOhm,verified,tolerance);
  let code=originalCode;
  r.diagnostic={...r.diagnostic,originalCode,svddCode,afe0,afe2:get(0x1e),cfg:get(4),range};
  if(range&&range.verified&&!range.validCodes.includes(code)){
   if(range.best===null){r.notice="Keine RPGA-Stufe deckt den bestätigten Widerstandsbereich inklusive SVDD-Toleranz ab.";return r;}
   code=range.best;
  }
  const targetAfe0=(afe0&~0xf0)|(code<<4),changed=p.changed||targetAfe0!==afe0;
  r.diagnostic.targetCode=code;
  if(readOnly&&changed){
   const samples=[];for(let i=0;i<7;i++){await guard();samples.push(await io.fresh());}
   const tc=await io.read(0x26);Object.assign(r.diagnostic,{samples,adcTc:tc>=32768?tc-65536:tc,status:await io.read(0x32),diag:await io.read(0x34)});
   await guard();if(!eq(ram,await snap()))throw Error("RAM hat sich während Diagnose verändert.");
   r.notice=(get(0x1e)&3)!==2?"ADC_T misst derzeit keine Brückenstromquelle. Kein Widerstand berechenbar.":"Brücken-Messprofil nicht kompatibel. Kein Widerstand berechenbar.";
   return r;
  }
  if(changed){
   const differences=map.flatMap(([addr,i],j)=>ram[j]===words[i]?[]:[{addr,ram:ram[j],nvm:words[i],allowed:startupDifferenceAllowed(cal,words,addr,ram[j],{iface,confirmed:allowRestart,psscRecovery,ssp3Startup,r5Handoff})}]);
   const blocking=differences.filter(x=>!x.allowed);
   r.diagnostic.restartAvailable=allowRestart;r.diagnostic.ramDifferences=differences;
   if(!allowRestart||blocking.length){r.notice=!allowRestart?"RPGA-/Messpfad-Umschaltung nicht freigegeben: kein bestätigter DIY-Kaltstart.":"RPGA-/Messpfad-Umschaltung nicht freigegeben: "+blocking.length+" nicht erklärbare RAM/NVM-Abweichungen. Siehe Messdetails.";return r;}
  }
  if((await io.read(0x34))&0x8000){r.notice="Brückenversorgung meldet einen Fehler (HW_DIAG.bs_fil). Keine Umstellung.";return r;}
  let dirty=false,err=null;
  try{
   if(changed){progress("Temporäre Messkonfiguration: RPGA "+originalCode+" → "+code+" …");await guard();await io.grant();for(const [a,w] of [[0x1a,targetAfe0],[0x1e,p.afe],[4,p.cfg]])if(w!==get(a)){await guard();dirty=true;await io.write(a,w);if(await io.read(a)!==w)throw Error("RAM-Rücklesen fehlgeschlagen.");}}
   progress("Brückenstrom wird gemessen …");await io.pause(300);await io.read(0x28);
   const samples=[];for(let i=0;i<7;i++){await guard();samples.push(await io.fresh());}
   const actual0=await io.read(0x1a),actual2=await io.read(0x1e),actualCfg=await io.read(4);
   const diag=await io.read(0x34),status=await io.read(0x32),adcTc=await io.read(0x26);
   Object.assign(r.diagnostic,{actual0,actual2,actualCfg,diag,status,adcTc:adcTc>=32768?adcTc-65536:adcTc,samples});
   if(actual0!==targetAfe0||actual2!==p.afe||actualCfg!==p.cfg)throw Error("Messkonfiguration nicht bestätigt.");
   if(diag&0x8000)throw Error("Brückenversorgung meldet Fehler; Widerstand nicht gültig.");
   const m=A.assessProbe({samples,svdd:A.SUPPLIES[svddCode],afe0:actual0,afe2:actual2});
   if(!m.valid)throw Error("ADC_T instabil oder ausserhalb des zulässigen Messbereichs.");
   const bounds=A.resistanceBounds({adc:m.adc,svddCode,afe0:actual0,afe2:actual2});
   const plausible=isPlausible(m,range,code,bounds);
   if(readOnly&&r.diagnostic.factoryTrimMatches===false)throw Error("Factory-Werkskorrektur im RAM weicht vom NVM ab.");
   if(range){const predicted=A.signal({resistanceOhm:range.expectedOhm,svdd:A.SUPPLIES[svddCode],code});r.diagnostic.predicted=predicted;r.diagnostic.mux=m.mux;r.diagnostic.nominalCurrent=m.current;}
   if(readOnly&&typeof A.correctedBridgeTemperature==="function"&&r.diagnostic.factoryTrimMatches){
    r.diagnostic.correctedAdc=A.correctedBridgeTemperature(m.adc,r.diagnostic.adcTc,r.diagnostic.g01,r.diagnostic.g2off);
   }
   r.measurement={...m,bounds,svdd:A.SUPPLIES[svddCode],powerMw:A.SUPPLIES[svddCode]*m.current,plausible,referenceProvided:!!range};
   if(!plausible)err="Keine gültige Widerstandsmessung: ADC/RPGA oder Rohschätzung ausserhalb des spezifizierten Brückenbereichs. Rohdaten bleiben in Messdetails.";
  }catch(e){err=e.message;}
  finally{
   if(dirty){progress("Kaltstart und vollständige Rückprüfung …");try{await guard();await io.restart();await guard();await io.grant();const afterWords=await nvm(),afterRam=await snap();
     r.diagnostic.postRestartDifferences=map.flatMap(([addr,i],j)=>afterRam[j]===ram[j]?[]:[{addr,before:ram[j],after:afterRam[j]}]);
     if(!eq(words,afterWords)||!eq(ram,afterRam))throw Error("NVM oder ursprüngliches RAM weicht nach Neustart ab.");r.restored=true;}
    catch(e){r.restored=false;r.measurement=null;r.notice="Wiederherstellung NICHT bestätigt: "+e.message+" – Sensor stromlos machen und neu verbinden.";await io.unconfirmed(r.notice);return r;}}
   else{await guard();if(!eq(ram,await snap()))throw Error("RAM hat sich während Messung verändert.");r.restored=true;}
  }
  r.notice=err||(dirty?"NVM und Konfigurations-RAM nach Kaltstart identisch.":"Messung ohne Änderung des Konfigurations-RAM.");return r;
 }
 // Temporary field investigation: one run, one export, no unknown-load regulator sweep.
 const SUITE_REF=11160,SUITE_TOL=10;
 // Comparison only, never used by a hardware decision or calibration.
 function experimentalComparison(report){
  const out={factor:2.83,experimental:true,absoluteVerified:false,usedForHardware:false,available:false};
  const final=report.finalCheck,stage=report.stages.find(x=>x.id==="bridge-comparison"),d=stage?.result?.diagnostic;
  if(!final?.sameSensor||!final.nvmIdentical||!final.ramIdentical||!final.originalConfigurationConfirmed||!Number.isInteger(final.finalStatus)||(final.finalStatus&0x80)||!d||stage.result.restored!==true||d.firstFault||!Number.isInteger(d.finalStatus)||(d.finalStatus&0x80))return {...out,reason:"Originalzustand oder Hardwarezustand nicht vollständig bestätigt."};
  const raw=d.matrixSummary?.measurement??d.partialMatrixSummary?.measurement,ok=d.evidence?.profileEvidence?.filter(x=>x.status==="OK")??[];
  if(!raw||!Number.isFinite(raw.resistanceOhm)||raw.resistanceOhm<=0||raw.profileCount<2||raw.disagreement>2||ok.length<2||ok.some(x=>!x.matchRegisters||x.sourceStart!==2||x.sourceEnd!==2||x.sampleCount<6||x.freshProofCount!==x.sampleCount||x.freshProofTotal!==x.sampleCount))return {...out,reason:"Mindestens zwei konsistente, frische und registerbestätigte Messprofile im empfohlenen Bereich erforderlich."};
  const ref=report.reference.ohm,hasRef=Number.isFinite(ref)&&ref>0,experimentalOhm=raw.resistanceOhm*out.factor;
  return {...out,available:true,rawOhm:raw.resistanceOhm,experimentalOhm,referenceOhm:hasRef?ref:null,rawDeviationPercent:hasRef?(raw.resistanceOhm/ref-1)*100:null,experimentalDeviationPercent:hasRef?(experimentalOhm/ref-1)*100:null,observedFactor:hasRef?ref/raw.resistanceOhm:null,profileCount:raw.profileCount,disagreementPercent:raw.disagreement,partial:stage.status!=="completed",originalRpgaCode:d.originalCode,svddCode:d.afe0&3,interpretation:"Empirische Vergleichshypothese; keine Kalibrierung oder Freigabe von Hardwareeinstellungen."};
 }
 // Stable raw estimates are not validated measurements or hardware permissions.
 // Separate empirical fallback factor: DMM 9.910 kOhm / raw 10.332 kOhm (2026-12-02).
 const RAW_FALLBACK_FACTOR=0.95916;
 function diagnosticResistance(report){
  const final=report.finalCheck,stage=report.stages.find(x=>x.id==="bridge-comparison"),d=stage?.result?.diagnostic;
  if(report.status!=="completed"||stage?.status!=="completed"||!final?.sameSensor||!final.nvmIdentical||!final.ramIdentical||!final.originalConfigurationConfirmed||!Number.isInteger(final.finalStatus)||(final.finalStatus&0x80)||!d||stage.result.restored!==true||d.firstFault||!Number.isInteger(d.finalStatus)||(d.finalStatus&0x80))return null;
  const raw=d.matrixSummary?.measurement??d.matrixSummary?.diagnosticEstimate;
  const ok=d.evidence?.profileEvidence?.filter(x=>x.status==="OK")??[];
  if(!raw||!Number.isFinite(raw.resistanceOhm)||raw.resistanceOhm<=0||!Number.isFinite(raw.disagreement)||raw.disagreement>2||!Number.isInteger(raw.profileCount)||raw.profileCount<1||ok.length<raw.profileCount||ok.some(x=>!x.matchRegisters||x.sourceStart!==2||x.sourceEnd!==2||x.sampleCount<6||x.freshProofCount!==x.sampleCount||x.freshProofTotal!==x.sampleCount))return null;
  const pinWarnings=d.impedanceDiagPolicy?.baselinePins??0;
   if(pinWarnings&&raw.profileCount<2)return null;
   const outside=raw.plausible!==true;
  return {pinWarnings,ohm:raw.resistanceOhm,bounds:raw.bounds,profileCount:raw.profileCount,absoluteVerified:false,withinRecommended:!outside,issues:raw.issues??[],empiricalFallback:outside?{factor:RAW_FALLBACK_FACTOR,rawOhm:raw.resistanceOhm,correctedOhm:raw.resistanceOhm*RAW_FALLBACK_FACTOR,referenceOhm:9910,referenceRawOhm:10332,absoluteVerified:false,usedForHardware:false}:null};
 }
 // Use exactly the same inverse calibration engine as the regular bridge calculator.
 const DEFAULT_DIGITAL_RANGE=Object.freeze({min:-26214,max:26214});
 function validDigitalRange(min,max){return Number.isInteger(min)&&Number.isInteger(max)&&min>=-32768&&max<=32767&&min<max;}
 function digitalRangePercent(min,max){if(!validDigitalRange(min,max))return null;return {min:(min+32768)/65535*100,max:(max+32768)/65535*100,span:(max-min)/65535*100};}
 function reconstructBridge(pre,engine,{state=null,readLocal=()=>null,digitalRange=null}={}){
  if(!pre?.restored||!engine?.validWords(pre.words))return {ok:false,error:"Kein bestätigtes Sensor-NVM."};
  const words=pre.words,meta=engine.referenceMetadata(words,pre.uid,readLocal),same=state?.preferred==="eeprom"&&state.liveMeta?.uid===pre.uid&&Array.isArray(state.live)&&eq(state.live,words);
  const opts={pmin:0,pmax:100,pressureUnit:"%",ta:25,tb:75,vdd:5,tempModel:"auto",limit:meta?.limit??null};
  let source="NVM · Bezug 0–100 %, 25/75 °C";
  const validLimit=n=>Number.isInteger(n)&&n>=1000&&n<=32000;
  if(same&&state.opts){const {limit,dspMin,dspMax,...other}=state.opts;Object.assign(opts,other);if(validLimit(limit))opts.limit=limit;source="NVM · Referenzen aus normalem Brückenrechner";}
  else if(meta?.savedProfile?.verified&&meta.savedProfile.nvmWords&&eq(meta.savedProfile.nvmWords,words)){
   for(const key of ["pmin","pmax","pressureUnit","ta","tb","vdd","tempModel","adcT1","adcT2"])if(meta.savedProfile.fields?.[key]!=null)opts[key]=meta.savedProfile.fields[key];
   source="NVM · gespeichertes Kalibrierprofil";
  }
  let referenceAssumed=false;
  if(digitalRange){
   if(!validDigitalRange(digitalRange.min,digitalRange.max))return {ok:false,error:"Ungültiger digitaler DSP-Bereich.",source,settings:opts};
   const saved=engine.readDigitalRange(words,pre.uid,readLocal);
   const chosen=digitalRange.preferSaved&&saved?saved:digitalRange;
   if(saved&&digitalRange.preferSaved||!digitalRange.preferSaved||!validLimit(opts.limit)){
    opts.dspMin=chosen.min;opts.dspMax=chosen.max;referenceAssumed=true;
    source="NVM · vorgegebener digitaler DSP-Bereich";
   }
  }
  if(!validLimit(opts.limit)&&opts.dspMin==null){
   if(words[34]===0||!words.slice(35,51).some(w=>w!==0))return {ok:false,error:"Kein auswertbarer Druckabgleich im NVM.",source,settings:opts};
   opts.limit=25000;referenceAssumed=true;source="NVM · DSP-Endwert ±25’000 Digits angenommen";
  }
  if(words[34]===0||!words.slice(35,51).some(w=>w!==0))return {ok:false,error:"Kein auswertbarer Druckabgleich im NVM.",source,settings:opts};
  const r=engine.calculate(words,opts);return {...r,source,referenceAssumed,dspRangePercent:digitalRangePercent(r.settings?.dspMin,r.settings?.dspMax),warnings:[...(r.warnings??[]),...(referenceAssumed?["DSP-Bereich ist eine Vorgabe, kein Nachweis des ursprünglichen Abgleichs. Nullpunkt und Hub sind auf diesen Bereich bezogene Modellwerte."]:[])]};
 }
 function verifiedMatrixPostflight(before,active){
   const b=before?.diagnostic,d=active?.diagnostic;
   if(!before?.restored||!active?.restored||!before.uid||active.uid!==before.uid||!b?.factoryTrimMatches||!d?.factoryTrimMatches||d.firstFault||d.benchError||d.restoreError||d.restartError)return null;
   const nw=[before.words,active.words,d.originalNvm,d.finalNvm],rw=[b.originalRam,d.originalRam,d.finalRam];
   if(!nw.every(w=>Array.isArray(w)&&w.length===64&&eq(nw[0],w))||!rw.every(w=>Array.isArray(w)&&w.length===map.length&&eq(rw[0],w)))return null;
   const baseline=impedanceDiagPolicy(b,true).baselinePins;
   if(!Number.isInteger(d.finalStatus)||(d.finalStatus&0x81)||impedanceDiagFault(d.finalHw,baseline))return null;
   return {uid:active.uid,words:d.finalNvm.slice(),restored:true,measurement:null,notice:"Frisch gelesener vollständiger Originalzustand aus der Messmatrix bestätigt.",diagnostic:{originalRam:d.finalRam.slice(),factoryTrimMatches:true,diag:d.finalHw,status:d.finalStatus,pressureBlank:b.pressureBlank===true,source:"fresh-matrix-final-readback"}};
  }
  // Debug only: report every nominal configuration, but never authorize
  // an SVDD/RPGA2 change or override the existing live gain safety gates.
  // Independent declared load and directly measured SVDD are diagnostic inputs,
 // not automatic correction factors. Do not assume SIP+SIN is exact SVDD.
 function referenceDebugPlan(A,pre,ohm){
  const d=pre?.diagnostic,afe0=d?.afe0;
  if(!pre?.restored||!d?.factoryTrimMatches||!Number.isInteger(afe0)||(afe0&3)===3||!Number.isFinite(ohm)||ohm<=0)return {allowed:false,reason:"Keine bestätigte vollständige elektrische Last / Originalkonfiguration."};
  const range=rangeSelection(A,afe0&3,ohm,true,5),original=(afe0>>4)&15;
  let profiles;try{profiles=matrixProfiles(A,afe0,d.afe2,d.cfg,range,true,false);}catch(e){return {allowed:false,reason:e.message,range};}
  const codes=[...new Set(profiles.map(p=>p.code))];
  // Earlier field failure at code 12; do not probe its regulator group
  // on a different original group. Retain all existing conservative checks.
  if(codes.some(code=>(code>>1)!==(original>>1)&&(code>>1)===6))return {allowed:false,reason:"RPGA2-Gruppe 6 (RPGA 12/13) nach früherem Versorgungsfehler gesperrt.",range,codes};
  return {allowed:true,range,codes,profiles,referenceTolerancePercent:5,originalCode:original};
 }
 function resistanceScaleEvidence(A,active,referenceOhm,measuredSvdd){
  const d=active?.diagnostic,rows=d?.matrixRows??[];
  return rows.filter(r=>r.status==="OK"&&r.samples.length>=6&&r.samples.every(s=>Number.isInteger(s.freshStatus)&&(s.freshStatus&4))&&[4,26,30].every(a=>r.actualStart?.[a]===r.profile[a]&&r.actualEnd?.[a]===r.profile[a])).map(r=>matrixEstimate(A,r,{diagnostic:true})).filter(Boolean).map(m=>{
   const svdd=Number.isFinite(measuredSvdd)&&measuredSvdd>0?measuredSvdd:null,ref=Number.isFinite(referenceOhm)&&referenceOhm>0?referenceOhm:null;
   const voltageAdjustedOhm=svdd===null?null:m.resistanceOhm*svdd/m.svdd;
   return {code:m.code,g1:m.g1,g2:m.g2,nominalOhm:m.resistanceOhm,nominalCurrentUa:m.current*1000,nominalDeviationPercent:ref===null?null:(m.resistanceOhm/ref-1)*100,declaredSvdd:svdd,voltageAdjustedOhm,voltageAdjustedDeviationPercent:ref===null||voltageAdjustedOhm===null?null:(voltageAdjustedOhm/ref-1)*100,requiredEffectiveBsRsOhm:ref===null||voltageAdjustedOhm===null?null:9000*ref/voltageAdjustedOhm,requiredSvddIfNominalCurrent:ref===null?null:ref*m.current/1000,absoluteVerified:false,appliedToResult:false};
  });
 }
 function debugMatrixReport(A,pre,active,ref=null){
   const d=active?.diagnostic??pre?.diagnostic??{},rows=active?.diagnostic?.matrixRows??[],evidence=matrixEvidence(A,rows,d,ref);
   const valid=rows.filter((r,i)=>r.status==="OK"&&evidence.profileEvidence[i].matchRegisters&&evidence.profileEvidence[i].freshProofCount===r.samples.length&&r.samples.length>=6&&matrixEstimate(A,r,{diagnostic:true}));
   const measurements=valid.map(r=>matrixEstimate(A,r,{diagnostic:true})),ohms=measurements.map(x=>x.resistanceOhm).sort((a,b)=>a-b),median=a=>a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:null;
   const nominalOhm=median(ohms),modelOhm=Number.isFinite(ref)&&ref>0?ref:nominalOhm;
   const code=Number.isInteger(d.afe0)?(d.afe0>>4)&15:null,svddCode=Number.isInteger(d.afe0)?d.afe0&3:null;
   const pairs=[];
   for(const a of valid.filter(r=>!(r.code&1)))for(const b of valid.filter(r=>r.code===a.code+1&&r.g1===a.g1&&r.g2===a.g2)){
    const ratio=A.rpga(b.code).i2u/A.rpga(a.code).i2u,da=a.median/(32768*a.g1*a.g2),db=b.median/(32768*b.g1*b.g2),vref=(db-ratio*da)/(ratio-1);
    const current=(da+vref)*1000/A.rpga(a.code).i2u;
    pairs.push({codes:[a.code,b.code],gains:[a.g1,a.g2],effectiveReferenceMv:vref*1000,currentMa:current,resistanceOhm:current>0?A.SUPPLIES[svddCode]/current*1000:null,referenceInDatasheetRange:vref>=.6&&vref<=.7,assumptions:"Nominale RPGA-/TPGA-Verhältnisse, gleiche Last und Referenz; keine unabhängige Referenzmessung."});
   }
   const factory=valid.filter(r=>(r.profile[30]&0x0fff)===0x14a&&d.factoryTrimMatches===true).map(r=>{
    const raw=matrixEstimate(A,r,{diagnostic:true}),corr=r.samples.map(z=>A.correctedBridgeTemperature(z.adc,z.tc,d.g01,d.g2off));
    const adc=median(corr.slice(1).sort((a,b)=>a-b)),mux=.65+adc/(32768*r.g1*r.g2),current=mux*1000/A.rpga(r.code).i2u;
    return {code:r.code,gains:[r.g1,r.g2],rawAdc:r.median,factoryAdc:adc,rawOhm:raw.resistanceOhm,modelOhm:current>0?raw.svdd/current*1000:null,correctedSamples:corr,withinRecommended:mux>=.425&&mux<=1&&current>=raw.minCurrent&&current<=raw.maxCurrent,appliedToResult:false};
   });
   const combinations=[];
   for(let s=0;s<3;s++)for(let p=0;p<16;p++)for(const [, ,g1,g2] of temperatureGainPairs()){
    const g=A.rpga(p),v=A.SUPPLIES[s],i=modelOhm?v/modelOhm*1000:null,mux=i===null?null:i*g.i2u/1000,adc=mux===null?null:Math.round((mux-.65)*g1*g2*32768);
    const row=s===svddCode?rows.find(r=>r.code===p&&r.g1===g1&&r.g2===g2):null,measurement=row?measurements.find(m=>m.code===p&&m.g1===g1&&m.g2===g2):null;
    const reason=s!==svddCode?"SVDD-Wechsel gesperrt":code===null?"Originalzustand fehlt":row?row.status:(p>>1)!==(code>>1)?"RPGA2-Wechsel gesperrt":"nicht ausgeführt / nicht freigegeben";
    combinations.push({svddCode:s,svdd:v,code:p,rpga1:g.g1,rpga2:g.g2,g1,g2,modelCurrentMa:i,modelMuxV:mux,modelAdc:adc,modelCurrentOK:i===null?null:i>=g.minCurrent&&i<=g.maxCurrent,modelMuxOK:mux===null?null:mux>=.425&&mux<=1,modelAdcOK:adc===null?null:Math.abs(adc)<=23593,modelTpga1OK:mux===null?null:(mux-.65)*g1>=-.45&&(mux-.65)*g1<=.75,hardwareStatus:reason,samples:row?.samples.length??0,measuredMedian:row?.median??null,measuredOhm:measurement?.resistanceOhm??null});
   }
   return {schema:"bridge-current-debug-51",absoluteVerified:false,modelSource:Number.isFinite(ref)&&ref>0?"declared-reference":nominalOhm?"median-of-raw-estimates":"no-model-load",modelOhm,originalCode:code,originalSvddCode:svddCode,originalFactory:{g01:d.g01??null,g2off:d.g2off??null},totalCombinations:combinations.length,sameSupplyGroupCandidates:code===null||svddCode===null||svddCode===3?0:32,attemptedProfiles:rows.filter(r=>r.samples.length||r.actualStart||r.status.startsWith("Abbruch")).length,validProfiles:valid.length,nominalOhm,minOhm:ohms[0]??null,maxOhm:ohms.at(-1)??null,spreadPercent:nominalOhm?(ohms.at(-1)-ohms[0])/nominalOhm*100:null,effectiveReferencePairs:pairs,factoryComparisons:factory,combinations,limitations:["Nur Original-SVDD und Original-RPGA2-Gruppe am Sensor; andere Kombinationen ausschliesslich Modell.","Gain-/MUX-/Hardwaregrenzen bleiben aktiv; nicht freigegebene Profile werden übersprungen.","Werkstrimmvergleich ist eine Hypothese und ändert weder Ergebnis noch NVM."]};
  }
  async function diagnosticSuite(run,A,{identity,progress=()=>{},now=()=>new Date().toISOString(),comparisonMode=false,impedanceOnly=false,debug=false,fastFinalize=false,singlePass=false,optimized=false,comparisonReferenceOhm=null,confirmedLoad=false,measuredSvdd=null,declaredVdd=null,reconstruct=null,onReconstruction=()=>{}}={}){
  const initial=identity(),manualRef=comparisonMode&&Number.isFinite(comparisonReferenceOhm)&&comparisonReferenceOhm>0?comparisonReferenceOhm:null,ref=manualRef??(initial?.uid==="002000FDF6F5"?SUITE_REF:null),report={schema:"bridge-v2-diagnostic-suite-54",version:"0.7.467",mode:debug?"current-debug":impedanceOnly?"impedance-only":"combined",startedAt:now(),uid:initial?.uid??null,reference:{ohm:ref,tolerancePercent:ref===null?null:SUITE_TOL,source:manualRef!==null?"Anwenderwert für diesen Prüflauf; nicht als Messwert verwendet":ref===null?"Keine Referenz für diese UID bestätigt":"Anwenderwert für UID 002000FDF6F5, nicht als Messwert verwendet",completeConnectedLoadVerified:debug&&confirmedLoad===true&&manualRef!==null},stages:[],events:[],absoluteVerified:false,priorFieldEvidence:{version:"0.7.263",uid:"002000FDF6F5",rpga:12,tpga:1,expectedAdc:-159,observedAdc:30364,statusBefore:0xc01e,statusDuring:0xc09e,interpretation:"STATUS.bs_fail; keine Wiederholung der RPGA2-Umschaltung"},limitations:["Keine physikalische SVDD-/VDD- oder unabhängige Strommessung.","Keine automatische Änderung RPGA2/SVDD, keine NVM-Programmierung.","Referenz 11.16 kΩ ist eine Vergleichsannahme; keine Absolutkalibrierung."]};
  report.measuredSvdd=debug&&Number.isFinite(measuredSvdd)&&measuredSvdd>0?{volts:measuredSvdd,source:"Anwenderangabe, direkt SVDD gegen SVSS; nicht vom Chip gemessen"}:null;
  report.declaredVdd=Number.isFinite(declaredVdd)&&declaredVdd>0?{volts:declaredVdd,source:"Anwenderangabe; nicht vom Chip gemessen"}:null;
  const same=()=>{const q=identity();return !!initial?.uid&&q?.uid===initial.uid&&q?.port===initial.port&&q?.session===initial.session;};
  let blocked=null;
  const emit=(stage,message)=>{report.events.push({at:now(),stage,message});progress(message,stage);};
  const skip=(id,reason)=>{report.stages.push({id,status:"skipped",reason,startedAt:now(),finishedAt:now()});emit(id,"Übersprungen: "+reason);};
  const phase=async(id,label,measure,options={},active=false)=>{
   if(!same()){blocked="Sensor oder USB-Sitzung gewechselt / nicht verbunden.";skip(id,blocked);return null;}
   if(active&&blocked){skip(id,blocked);return null;}
   const item={id,label,status:"running",startedAt:now(),options,progress:[]};report.stages.push(item);emit(id,label);
   try{
    const r=await run(measure,m=>{const originalStage=typeof options.onOriginal==="function"?report.stages.find(s=>s.id==="preflight"&&s.status==="running"):null;if(originalStage){originalStage.progress.push({at:now(),message:m});emit("preflight",originalStage.label+" · "+m);}else{item.progress.push({at:now(),message:m});emit(id,label+" · "+m);}},options);
    item.result=r??null;
    if(!r){item.status="aborted";blocked="Teiltest abgebrochen.";return null;}
    if(r.uid!==initial.uid||!same()){item.status="error";blocked="Sensor-UID oder Sitzung gewechselt.";item.reason=blocked;return r;}
    const x=r.diagnostic;
    if(x?.matrixRows){
     x.evidence=matrixEvidence(A,x.matrixRows,x,ref,SUITE_TOL);
     const raw=r.measurement??x.matrixSummary?.measurement??x.matrixSummary?.diagnosticEstimate??x.partialMatrixSummary?.measurement??x.partialMatrixSummary?.diagnosticEstimate;
     x.currentPathReview=currentPathReview(A,x.originalCode,x.afe0&3,raw,ref,SUITE_TOL);
     x.referenceConsistency=referenceConsistency(A,x.originalCode,x.afe0&3,x.matrixRows,ref,SUITE_TOL);
     if(Number.isInteger(x.afe0)&&!comparisonMode)x.fullModelSweep=fullModelSweep(A,x.afe0,ref,raw?.current??null);
     if(raw){item.nominalComparison={resistanceOhm:raw.resistanceOhm,currentMa:raw.current,deviationPercent:ref===null?null:(raw.resistanceOhm/ref-1)*100,absoluteVerified:false};}
     if(x.evidence.referenceMismatch||ref===null){delete x.rpgaRecommendation;if(r.measurement)r.measurement={...r.measurement,plausible:false,absoluteVerified:false,rejectedByReference:!!x.evidence.referenceMismatch};}
    }
    if(active){
     const hasRows=!!x?.matrixRows?.length;
     item.status=r.restored!==true||x?.benchError||x?.firstFault||!hasRows||(x?.finalStatus&0x80)?"aborted":"completed";
     if(r.restored!==true||x?.benchError||x?.firstFault||!hasRows||(x?.finalStatus&0x80))blocked=r.restored!==true?"Originalzustand nicht bestätigt.":x?.benchError||r.notice||"Hardwareereignis / Prüfplatzfreigabe nicht bestätigt.";
    }else item.status=r.restored===true?"completed":"unconfirmed";
    return r;
   }catch(e){item.status="error";item.error=String(e?.message??e);blocked=item.error;return null;}
   finally{item.finishedAt=now();}
  };
  let before=null;
  const integrated=singlePass&&comparisonMode&&initial?.bridgeReady===true;
  const handleOriginal=pre=>{
   before=pre;
   const policy=impedanceDiagPolicy(before?.diagnostic,comparisonMode&&!debug);
   report.impedancePreflight=policy;
   const reason=preflightBlockReason(before?.diagnostic);
   if(!before?.words?.length||reason)blocked=blocked||reason||"Vorprüfung: NVM nicht bestätigt.";
   else if(!policy.allowed)blocked=blocked||policy.reason;
   else if(policy.baselinePins)emit("preflight","Factory-Druckprofil ohne Abgleich: vorhandene SIP/SIN-Warnungen; Strompfad-Diagnose nur bei unverändertem RPGA/SVDD.");
  if(comparisonMode&&!impedanceOnly&&reconstruct){
   emit("reconstruction","Brückenkennwerte aus NVM berechnen …");
   try{report.bridgeReconstruction=reconstruct(before);}catch(e){report.bridgeReconstruction={ok:false,error:String(e?.message??e)};}
   try{onReconstruction(report.bridgeReconstruction);}catch(e){report.reconstructionDisplayError=String(e?.message??e);}
  }
  };
  if(!integrated)handleOriginal(await phase("preflight",comparisonMode?"1/3 Original-NVM und RAM lesen":"1/4 Original-NVM und RAM lesen",false));
  report.preflightSource=integrated?"exclusive-measurement-snapshot":"independent-readback";
  const bench={bench:true,matrix:true,restartConsent:true,afeDiagnostic:true,exhaustive:true,expectedOhm:null,tolerance:SUITE_TOL};
  // A valid cold-start proof is sufficient; restarting a running sensor can recreate a startup event.
  const freshStart=!!(before?.diagnostic?.status&0x80)&&before?.diagnostic?.startGate?.ready!==true;
  if(comparisonMode){
   report.focus=debug?"Vollständige sichere TPGA-Matrix und Modellvergleich aller 768 Kombinationen; kein Schnellabschluss.":"Adaptive Vergleichsmessung: mindestens zwei konsistente Messprofile; bei Bedarf weitere Kombinationen.";
   const matrixLabel=debug?"2/3 Debug · vollständige TPGA-Matrix":"2/3 Brückenstrom messen · kurze TPGA-Matrix";
   if(integrated){
    const preItem={id:"preflight",label:"1/3 Original-NVM und RAM lesen",status:"running",startedAt:now(),source:"exclusive-measurement-snapshot",progress:[]};
    report.stages.push(preItem);emit("preflight",preItem.label);
    const onOriginal=pre=>{
     if(!same()||pre?.uid!==initial.uid)throw Error("Sensor oder USB-Sitzung gewechselt.");
     preItem.result=pre;preItem.finishedAt=now();preItem.status=pre.restored===true?"completed":"unconfirmed";
     handleOriginal(pre);
     if(blocked||pre.restored!==true)throw Error(blocked||"Originalzustand nicht bestätigt.");
     const activeStage=report.stages.find(s=>s.id==="bridge-comparison");if(activeStage)activeStage.measurementStartedAt=now();
     emit("bridge-comparison",matrixLabel);
    };
    await phase("bridge-comparison",matrixLabel,true,{...bench,afeDiagnostic:debug,exhaustive:debug,pressureIsolation:false,fastComparison:!debug,impedanceOnly,optimized,electricalProbe:debug,freshStart:false,onOriginal},true);
    if(!before){preItem.status="error";preItem.finishedAt=now();preItem.reason=blocked||"Originalzustand nicht bestätigt.";blocked=preItem.reason;}
   }else await phase("bridge-comparison",matrixLabel,true,{...bench,afeDiagnostic:debug,exhaustive:debug,pressureIsolation:false,fastComparison:!debug,impedanceOnly,optimized,electricalProbe:debug,freshStart},true);
   if(!debug)skip("afe-offset-pga","Vergleichsmodus: Druck-AFE unverändert.");
  }else if(initial?.uid==="002000FDF6F5"){
   report.focus="RPGA-/TPGA-Strommesspfad; bekannte Druck-AFE-Matrix aus Beta 33/34 nicht nochmals wiederholen.";
   await phase("matrix-polarity","2/4 Brückenstrompfad zuerst · TPGA und Polarität",true,{...bench,pressureIsolation:true,freshStart},true);
   skip("afe-offset-pga","Druck-Gain-Matrix und Faktor 2.86 an dieser UID in Beta 33/34 ohne relevanten ADC_T-Einfluss untersucht. Keine erneute lange Schreibsequenz.");
  }else{
   await phase("afe-offset-pga","2/4 PGA2 2.86, vollständige Druck-AFE-Matrix und internes Nullsignal",true,{...bench,pressureIsolation:false,freshStart},true);
   await phase("matrix-polarity","3/4 Vollständige TPGA-Matrix und Polarität",true,{...bench,pressureIsolation:true},true);
  }
  let referenceStage=null;
  if(debug&&confirmedLoad===true&&manualRef!==null&&!blocked){
   const baselineStage=report.stages.find(x=>x.id==="bridge-comparison"),proof0=verifiedMatrixPostflight(before,baselineStage?.result);
   report.referenceProbePlan=referenceDebugPlan(A,before,manualRef);
   if(!proof0)skip("rpga2-reference","Originalzustand nach erster Matrix nicht vollständig bestätigt.");
   else if(!report.referenceProbePlan.allowed)skip("rpga2-reference",report.referenceProbePlan.reason);
   else{
    const gate=pre=>{if(!pre?.restored||pre.uid!==before.uid||!eq(pre.words,before.words)||!eq(pre.diagnostic.originalRam,before.diagnostic.originalRam))throw Error("Referenztest: Originalkonfiguration seit erster Messung geändert.");};
    await phase("rpga2-reference","Zusatztest · bestätigte elektrische Last / Werksprofil",true,{bench:true,matrix:true,restartConsent:true,expectedOhm:manualRef,tolerance:5,afeDiagnostic:false,exhaustive:false,pressureIsolation:false,fastComparison:false,impedanceOnly:false,optimized:false,onOriginal:gate},true);
    referenceStage=report.stages.find(x=>x.id==="rpga2-reference");
    report.referenceProbeDebug=debugMatrixReport(A,before,referenceStage?.result,manualRef);
    report.referenceProbeDebug.scaleEvidence=resistanceScaleEvidence(A,referenceStage?.result,manualRef,report.measuredSvdd?.volts);
   }
  }else skip("rpga2-reference","Keine ausdrücklich bestätigte unabhängige Lastreferenz oder vorheriger Test nicht freigegeben.");
  
  skip("pressure-off","Druck-ADC AUS führte bereits zu Sättigung von ADC_T und ADC_TC.");
  // Reuse the fresh full CRC-checked matrix readback after restoration only
   // when it also matches the outer preflight; otherwise repeat postflight.
   const stage=report.stages.find(x=>x.id==="bridge-comparison");
   const lastActive=referenceStage??stage;
   const proof=fastFinalize&&comparisonMode&&!blocked&&same()&&lastActive?.status==="completed"?verifiedMatrixPostflight(before,lastActive.result):null;
   let final;
   if(proof){
    const at=now();final=proof;
    report.stages.push({id:"postflight",label:"3/3 Original-NVM und RAM geprüft",status:"completed",source:"fresh-matrix-final-readback",reused:true,startedAt:at,finishedAt:at,result:proof});
    emit("postflight","3/3 Original-RAM und NVM bereits vollständig geprüft · keine doppelte Lesung.");
   }else final=await phase("postflight",comparisonMode?"3/3 Original-NVM und RAM abschliessend prüfen":"4/4 Original-NVM und RAM abschliessend prüfen",false);
   report.postflightSource=proof?"fresh-matrix-final-readback":"independent-readback";
  report.finalCheck={sameSensor:same(),nvmIdentical:before?.words&&final?.words?eq(before.words,final.words):null,ramIdentical:before?.diagnostic?.originalRam&&final?.diagnostic?.originalRam?eq(before.diagnostic.originalRam,final.diagnostic.originalRam):null,finalStatus:final?.diagnostic?.status??null,originalConfigurationConfirmed:final?.restored===true,blockedReason:blocked};
  report.finishedAt=now();report.status=!blocked&&report.finalCheck.sameSensor&&report.finalCheck.nvmIdentical&&report.finalCheck.ramIdentical&&report.finalCheck.originalConfigurationConfirmed&&!(report.finalCheck.finalStatus&0x80)?"completed":"partial";
  if(comparisonMode){
   if(debug){report.debugMatrix=debugMatrixReport(A,before,stage?.result,manualRef);report.debugMatrix.scaleEvidence=resistanceScaleEvidence(A,stage?.result,manualRef,report.measuredSvdd?.volts);report.electricalDebug=stage?.result?.diagnostic?.electrical??electricalReport(null,stage?.result?.diagnostic?.matrixRows??[]);report.electricalDebug.skipped=stage?.result?.diagnostic?.afeDiagnostic?.skipped??[{id:"electrical",reason:"Keine bestätigte sichere Messsequenz."}];}
   report.experimentalComparison=experimentalComparison(report);
   report.diagnosticResistance=diagnosticResistance(report);
   const pressure=report.stages.find(x=>x.id==="bridge-comparison")?.result?.diagnostic?.pressure;
   if(pressure?.stable&&Array.isArray(pressure.profile)&&typeof ELMOS_NVM_RECON!=="undefined")report.liveBridge={adcS:pressure.adc,signalMvV:ELMOS_NVM_RECON.bridgeSignal(pressure.profile,pressure.adc),interpretation:"Aktueller Brückensignalwert; nur bei drucklosem Sensor als Nullpunkt interpretierbar."};
  }
  return report;
 }
 function resultOverview(report){
  const r=report?.bridgeReconstruction,a=r?.rows?.[0],k=r?.settings??{},e=report?.experimentalComparison,raw=report?.diagnosticResistance;
  return {bridge:[["Nullpunkt",a?.zero,"mV/V","Bei "+(k.ta??25)+" °C"],["Signalhub",a?.span,"mV/V","Druck min. bis max."],["TK0",r?.tk0PercentFsoPerK,"% FSO/K","Nullpunktdrift",4],["TKE",r?.tkePpmPerK,"ppm/K","Empfindlichkeitsdrift",1]],
   resistance:["Brückenwiderstand",raw?raw.ohm/1000:null,"kΩ",raw?.pinWarnings?"Diagnoseschätzung · Brückeneingang meldet Warnung":raw?.withinRecommended?"Schätzung · nicht unabhängig validiert":raw?"Rohschätzung · ausserhalb empfohlenem Bereich":"Nicht bestimmbar"],
    resistanceWarning:raw?.pinWarnings?"Vorhandene SIP/SIN-Diagnoseflags: 0x"+raw.pinWarnings.toString(16).padStart(4,"0")+" · Widerstand aus nominaler SVDD und ADC_T, keine unabhängige Bestätigung.":raw&&!raw.withinRecommended?"Messbereich eingeschränkt – keine unabhängige Widerstandsbestätigung.":!raw?(report?.finalCheck?.blockedReason??e?.reason??"Keine gültige Widerstandsschätzung."):null};
 }
 function mount(run,identity,onReference=()=>{},readCalculation=null){
  const $=id=>document.getElementById(id),dialog=$("bridgeV2Dialog");if(!dialog)return;
  const fast=$("bridgeV2RamCalculate"),start=$("bridgeV2Bench"),impedance=$("bridgeV2Impedance"),debugButton=$("bridgeV2Debug"),download=$("bridgeV2Download"),close=$("bridgeV2Close"),status=$("bridgeV2Status"),result=$("bridgeV2Result"),indicator=$("bridgeV2Progress"),indicatorText=$("bridgeV2ProgressText");
  const rangeBox=$("bridgeV2DigitalRange"),rangeMin=$("bridgeV2DspMin"),rangeMax=$("bridgeV2DspMax"),preferSaved=$("bridgeV2PreferSaved"),rangeSpan=$("bridgeV2DspSpan"),rangeMinPct=$("bridgeV2DspMinPct"),rangeMaxPct=$("bridgeV2DspMaxPct");
  let busy=false,report=null;
  const digital=()=>identity()?.iface==="i2c";
  const rangeValues=()=>({min:rangeMin.value.trim()===""?NaN:Number(rangeMin.value),max:rangeMax.value.trim()===""?NaN:Number(rangeMax.value),preferSaved:preferSaved.checked});
  const updateRange=()=>{const r=rangeValues(),pct=digitalRangePercent(r.min,r.max);rangeMinPct.textContent=pct?fmt(pct.min,2)+" % Digitalbereich":"—";rangeMaxPct.textContent=pct?fmt(pct.max,2)+" % Digitalbereich":"—";rangeSpan.textContent=pct?fmt(r.max-r.min,0)+" Digits Hub · "+fmt(pct.span,2)+" % Ausnutzung":"Ungültiger Bereich";};
  for(const input of [rangeMin,rangeMax])input.addEventListener("input",()=>{preferSaved.checked=false;updateRange();});
  const node=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;};
  const fmt=(v,n=3)=>Number.isFinite(v)?v.toLocaleString("de-CH",{minimumFractionDigits:n,maximumFractionDigits:n}):"—";
  const section=(heading,cls="")=>{const e=node("section",undefined,"bv2-section"+(cls?" "+cls:""));e.append(node("h3",heading));result.append(e);return e;};
  const metrics=(parent,entries,cls="")=>{const grid=node("div",undefined,"bv2-grid"+(cls?" "+cls:""));for(const [name,value,unit,sub,n] of entries){const card=node("div",undefined,"bv2-metric");card.append(node("span",name),node("strong",fmt(value,n??3)+(Number.isFinite(value)?" "+unit:"")),node("small",Number.isFinite(value)?sub:"Nicht bestimmbar"));grid.append(card);}parent.append(grid);};
  const setProgress=(active,text="")=>{indicator.hidden=!active;indicatorText.textContent=text;result.setAttribute("aria-busy",String(active));};
  const renderReconstruction=r=>{
   result.replaceChildren();const box=section("1 · Brückenkennwerte");
   const k=r?.settings??{};
   metrics(box,resultOverview({bridgeReconstruction:r}).bridge);
   if(r?.referenceAssumed)box.append(node("p","DSP-Bereich angenommen · Kennwerte sind modellbasierte Näherungen.","bv2-reference-note"));
   if(!r?.ok||!r.hasPhysical)box.append(node("p",(r?.error??"Kein vollständiger Druckabgleich rekonstruierbar.")+" · Die Impedanzmessung ist davon unabhängig.","bv2-meta"));
  };
  const appendTechnicalDetails=report=>{
   const r=report.bridgeReconstruction,k=r?.settings??{},raw=report.diagnosticResistance;
   const detail=node("details",undefined,"bv2-details");detail.append(node("summary","Technische Details & Messprotokoll"));
   detail.append(node("p",r?.source??"Rückrechnung aus geprüftem NVM","bv2-meta"));
   if(Number.isInteger(k.dspMin)&&Number.isInteger(k.dspMax)){
    const p=digitalRangePercent(k.dspMin,k.dspMax);
    detail.append(node("p","DSP-Bereich: "+fmt(k.dspMin,0)+" bis "+fmt(k.dspMax,0)+" Digits"+(p?" · "+fmt(p.span,2)+" % Ausnutzung":""),"bv2-meta"));
   }
   if(r?.ok){
    detail.append(node("p","ADC-Hub: "+fmt(r.adcSpan,0)+" Digits · TK0 druckbezogen: "+fmt(Number.isFinite(r.tk0Bar)?r.tk0Bar*100:null,4)+" "+(k.pressureUnit??"%")+" / 100 K","bv2-meta"));
    detail.append(node("p","PGA1 "+fmt(k.pga1,2)+" · PGA2 "+fmt(k.pga2,2)+" · Offset-DAC "+fmt(k.offsetStage,0)+" mV/V · SVDD "+fmt(k.supply,1)+" V nominal","bv2-meta"));
   }
   for(const w of r?.warnings??[])detail.append(node("p",w,"bv2-meta"));
   if(raw?.empiricalFallback){const c=raw.empiricalFallback;detail.append(node("p","Rohwert: "+fmt(c.rawOhm/1000)+" kΩ · empirischer Faktor: "+fmt(c.factor,5)+" · korrigierte Schätzung: "+fmt(c.correctedOhm/1000)+" kΩ","bv2-meta"));}
   if(raw){detail.append(node("p","Auswertbare Messprofile: "+raw.profileCount+" · keine unabhängige Widerstandsbestätigung.","bv2-meta"));for(const issue of raw.issues??[])detail.append(node("p",issue,"bv2-meta"));}
   for(const x of report.stages)detail.append(node("p",(x.status==="completed"?"✓ ":x.status==="skipped"?"– ":"! ")+(x.label||x.id)+" · "+(x.status==="completed"?"ausgeführt":x.reason||x.error||x.result?.notice||x.status),"bv2-meta"));
   detail.append(node("p","Das JSON-Messprotokoll enthält alle Rohdaten und Wiederherstellungsnachweise.","bv2-meta"));result.append(detail);
  };
  close.onclick=()=>{if(!busy)dialog.close();};
  document.querySelectorAll("[data-open-bridge-v2]").forEach(b=>b.addEventListener("click",()=>{if(!dialog.open){if(!busy){report=null;result.replaceChildren();download.disabled=true;status.textContent="Bereit.";rangeBox.hidden=!digital();const initialRange=identity()?.digitalReference??DEFAULT_DIGITAL_RANGE;rangeMin.value=initialRange.min;rangeMax.value=initialRange.max;preferSaved.checked=true;updateRange();}dialog.showModal();}}));
  dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  dialog.addEventListener("click",e=>{if(e.target===dialog&&!busy){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
  // Read-only model evaluation: no start/idle, RAM cookies, NVM or recovery.
  if(fast&&typeof readCalculation==="function")fast.onclick=async()=>{
   if(busy)return;
   const digitalRange=digital()?rangeValues():null;
   if(digitalRange&&!validDigitalRange(digitalRange.min,digitalRange.max)){status.textContent="Bitte gültigen DSP-Bereich eingeben.";return;}
   busy=true;fast.disabled=true;start.disabled=true;if(impedance)impedance.disabled=true;if(debugButton)debugButton.disabled=true;close.disabled=true;download.disabled=true;rangeBox.disabled=true;report=null;result.replaceChildren();
   const startedAt=new Date().toISOString();setProgress(true,"Aktuelle RAM-Register werden gelesen …");status.textContent="RAM-Rückrechnung · kein NVM-Zugriff";
   try{
    const snapshot=await readCalculation();
    const opts={pmin:0,pmax:100,pressureUnit:"%",ta:25,tb:75,vdd:5,tempModel:"auto",...(digitalRange?{dspMin:digitalRange.min,dspMax:digitalRange.max}:{})};
    const reconstruction=ELMOS_NVM_RECON.calculateRam(snapshot.registers,opts);
    report={schema:"bridge-v2-ram-calculation-55",mode:"ram-calculation",uid:snapshot.uid,startedAt,finishedAt:new Date().toISOString(),status:reconstruction.ok?"completed":"partial",source:"RAM",nvmRead:false,ramWrites:false,ram:snapshot.registers,bridgeReconstruction:reconstruction,stages:[{id:"ram",label:"Aktuelle RAM-Register mit UID-Prüfung gelesen",status:"completed"}]};
    renderReconstruction(reconstruction);
    const end=section("","bv2-completion");end.querySelector("h3").remove();end.append(node("p","Nur RAM gelesen · NVM nicht geprüft · keine Impedanzmessung und keine Parameteränderung.","bv2-ok"));
    appendTechnicalDetails(report);
    status.textContent=(reconstruction.ok?"RAM-Rückrechnung abgeschlossen.":"RAM gelesen · Rückrechnung nicht vollständig möglich.")+" · "+fmt((Date.parse(report.finishedAt)-Date.parse(startedAt))/1000,1)+" s";
   }catch(e){report={schema:"bridge-v2-ram-calculation-55",mode:"ram-calculation",status:"error",startedAt,finishedAt:new Date().toISOString(),error:String(e?.message??e),nvmRead:false,ramWrites:false};status.textContent="RAM-Rückrechnung fehlgeschlagen.";result.append(node("p",report.error,"bv2-warning"));}
   finally{busy=false;fast.disabled=false;start.disabled=false;if(impedance)impedance.disabled=false;if(debugButton)debugButton.disabled=false;close.disabled=false;rangeBox.disabled=false;download.disabled=!report;setProgress(false);}
  };
  const startMeasurement=async(impedanceOnly=false,debug=false)=>{
   if(busy)return;
   const refText=$("bridgeV2ReferenceOhm")?.value.trim()??"",svddText=$("bridgeV2MeasuredSvdd")?.value.trim()??"";
   const comparisonReferenceOhm=debug&&refText?Number(refText):null,measuredSvdd=debug&&svddText?Number(svddText):null;
   if(debug&&((refText&&(!Number.isFinite(comparisonReferenceOhm)||comparisonReferenceOhm<=0))||(svddText&&(!Number.isFinite(measuredSvdd)||measuredSvdd<=0)))){status.textContent="Bitte positive gültige Referenzwerte eingeben.";return;}
   const confirmedLoad=debug&&comparisonReferenceOhm!==null&&$("bridgeV2ConfirmLoad")?.checked===true;
   const digitalRange=!impedanceOnly&&digital()?rangeValues():null;
   if(digitalRange&&!validDigitalRange(digitalRange.min,digitalRange.max)){status.textContent="Bitte gültigen DSP-Minimal- und Maximalwert eingeben (−32’768 bis +32’767).";return;}
   if(!window.confirm(debug?"Debug-Matrix starten? Nur am Prüfplatz. Bis zu 32 sichere Messprofile; SVDD unverändert. RPGA2-Zusatztest nur mit explizit bestätigter vollständiger Last und konservativer Freigabe. Zusätzlich SIP/SIN-Fenster, Nullsignal, Polarität und ggf. schwache Stromsenken. Kann deutlich länger dauern. Analogausgang vorübergehend ungültig. Kein NVM-Schreiben.":"Brücke ausmessen? Nur am Prüfplatz: Analogausgang vorübergehend ungültig. Originalprofil wird wiederhergestellt und geprüft. Kein NVM-Schreiben."))return;
   busy=true;if(fast)fast.disabled=true;start.disabled=true;if(impedance)impedance.disabled=true;if(debugButton)debugButton.disabled=true;download.disabled=true;close.disabled=true;rangeBox.disabled=true;report=null;result.replaceChildren();const activeButton=debug&&debugButton?debugButton:impedanceOnly&&impedance?impedance:start;const oldLabel=activeButton.textContent;activeButton.textContent="Messung läuft …";setProgress(true,impedanceOnly?"Brückenimpedanz wird ermittelt …":"Brückenkennwerte werden berechnet …");
   try{
    report=await diagnosticSuite(run,ELMOS_TEMPERATURE_AFE,{identity,comparisonMode:true,impedanceOnly,debug,comparisonReferenceOhm,confirmedLoad,measuredSvdd,fastFinalize:true,singlePass:true,optimized:!debug,reconstruct:pre=>reconstructBridge(pre,ELMOS_NVM_RECON,{digitalRange,state:$("nvmReconstruction")?._nvmState,readLocal:k=>{try{return localStorage.getItem(k)}catch{return null}}}),onReconstruction:r=>{renderReconstruction(r);setProgress(true,"Brückenimpedanz wird ermittelt … bitte warten.");},progress:(m,stage)=>{status.textContent=m;if(stage==="postflight"||stage==="bridge-comparison"&&m.includes("Original-RAM und NVM prüfen"))setProgress(true,"Originalkonfiguration wird abschliessend geprüft … bitte warten.");else if(stage==="bridge-comparison"||stage==="preflight")setProgress(true,m);}});
    if(digitalRange&&report.status==='completed'&&report.finalCheck?.sameSensor&&report.finalCheck.nvmIdentical&&report.finalCheck.ramIdentical&&report.finalCheck.originalConfigurationConfirmed){
     const pre=report.stages.find(x=>x.id==='preflight')?.result;
     if(!digitalRange.preferSaved&&pre?.restored){const saved=ELMOS_NVM_RECON.saveDigitalRange(pre.words,pre.uid,digitalRange.min,digitalRange.max,(k,v)=>localStorage.setItem(k,v));report.digitalReferenceSaved=saved;}
     try{await onReference();}catch(e){report.digitalReferenceSyncError=String(e?.message??e);}
    }
    if(!impedanceOnly)renderReconstruction(report.bridgeReconstruction);
    const overview=resultOverview(report),box=section(impedanceOnly?"Brückenimpedanz":"2 · Brückenimpedanz","bv2-resistance");
    metrics(box,[overview.resistance],"bv2-single");
    if(overview.resistanceWarning)box.append(node("p",overview.resistanceWarning,"bv2-warning"));
    if(debug&&report.debugMatrix){const d=report.debugMatrix,b=section("Debug · Messprofilvergleich");metrics(b,[["Ausgeführt",d.attemptedProfiles,"Profile","Von bis zu "+d.sameSupplyGroupCandidates,0],["Auswertbar",d.validProfiles,"Profile","Frische ADC-Werte und Register bestätigt",0],["Modellmatrix",d.totalCombinations,"Kombinationen","Messwerte und rechnerische Kandidaten getrennt",0],["Rohwert-Streuung",d.spreadPercent,"%","Zwischen gültigen Profilen",3]]);b.append(node("p","Referenzspannungs-Vergleiche: "+d.effectiveReferencePairs.length+" · Werkstrimm-kompatible Profile: "+d.factoryComparisons.length+". Alle Rohwerte, übersprungenen Kombinationen und Gründe im JSON.","bv2-meta"));}
    if(debug&&report.electricalDebug){const x=report.electricalDebug,b=section("Elektrischer Messpfad");metrics(b,[["SIP/SIN-Tausch Restfehler",x.swapResidual,"Digits","Differentieller ADC_S",1],["Internes Nullsignal",x.zeroAdcS,"Digits","ADC_S",1],["ADC_T Polaritätsrest",x.temperaturePolarityResidual,"Digits","Strompfad",1],["Stromsenken ΔADC_T",x.weakDeltaAdcT,"Digits","Nur bei Freigabe",1]]);b.append(node("p",x.rows.length+" elektrische Teiltests · SIP/SIN-Fensterkomparatoren im JSON. Keine absolute SVDD-Messung.","bv2-meta"));}
    if(debug&&report.referenceProbePlan){const b=section("Zusatztest · Lastreferenz");b.append(node("p",report.referenceProbePlan.allowed?"Freigegebene RPGA-Codes: "+report.referenceProbePlan.codes.join(", ")+" · nur diagnostisch.":report.referenceProbePlan.reason,"bv2-meta"));const q=report.referenceProbeDebug;if(q)metrics(b,[["Gemessene Profile",q.validProfiles,"Profile","Zusatzmatrix",0],["Werkstrimm-Vergleich",q.factoryComparisons.length,"Profile","Keine Korrektur des normalen Ergebnisses",0],["Rohwert",q.nominalOhm,"Ω","Nominale Schätzung",1]]);}
    const fin=report.finalCheck,restored=fin?.sameSensor&&fin.nvmIdentical&&fin.ramIdentical&&fin.originalConfigurationConfirmed;
    const end=section("","bv2-completion");end.querySelector("h3").remove();
    const preDiag=report.stages.find(x=>x.id==="preflight")?.result?.diagnostic,obs=preDiag?.supplyObservation;
    if(obs){const b=section("Brückenversorgung · Vorprüfung");b.append(node("p",(obs.result==="live-fault-cleared"?"Aktiver Versorgungsfehler verschwunden.":"Aktiver Versorgungsfehler nicht sicher verschwunden. Keine AFE-Umschaltung.")+" · "+obs.samples.length+" Statusprüfungen ohne Schreibzugriff.","bv2-meta"));}
    const unchangedBlocked=fin?.sameSensor&&fin.nvmIdentical&&fin.ramIdentical&&!restored&&report.stages.find(x=>x.id==="bridge-comparison")?.measurementStartedAt==null;
    const missingBaseline=fin?.sameSensor&&fin.originalConfigurationConfirmed&&fin.nvmIdentical===null&&fin.ramIdentical===null&&!report.stages.find(x=>x.id==="preflight")?.result;
    end.append(node("p",restored?"✓ Originalkonfiguration wiederhergestellt · RAM und NVM bestätigt.":unchangedBlocked?"RAM und NVM unverändert · Vorprüfung gesperrt, keine Messprofiländerung.":missingBaseline?"Aktuelle Konfiguration bestätigt · kein vollständiges Vorher-Abbild, kein Vorher-/Nachhervergleich möglich. Messung erneut starten.":"Originalzustand nicht bestätigt – Sensor stromlos machen und neu verbinden.",restored?"bv2-ok":"bv2-warning"));
    if(report.digitalReferenceSaved===false||report.digitalReferenceSyncError)end.append(node("p","DSP-Bereich konnte nicht vollständig mit der Live-Anzeige synchronisiert werden. Sensor-NVM im normalen Rechner lesen und Bereich erneut übernehmen.","bv2-warning"));
    if(report.status!=="completed")end.append(node("p","Messung nicht vollständig abgeschlossen. "+(fin?.blockedReason??"Details im Messprotokoll."),"bv2-warning"));
    appendTechnicalDetails(report);
    const seconds=(Date.parse(report.finishedAt)-Date.parse(report.startedAt))/1000;status.textContent=(report.status==="completed"?"Messung abgeschlossen.":"Messung teilweise abgeschlossen.")+(Number.isFinite(seconds)?" · "+fmt(seconds,1)+" s":"");
   }catch(e){report={schema:"bridge-v2-diagnostic-suite-54",version:"0.7.467",mode:debug?"current-debug":impedanceOnly?"impedance-only":"combined",status:"error",error:String(e?.message??e),finishedAt:new Date().toISOString()};status.textContent="Messung fehlgeschlagen – Messprotokoll prüfen.";result.append(node("p",report.error,"bv2-warning"));}
   finally{busy=false;if(fast)fast.disabled=false;start.disabled=false;if(impedance)impedance.disabled=false;if(debugButton)debugButton.disabled=false;close.disabled=false;rangeBox.disabled=false;download.disabled=!report;activeButton.textContent=oldLabel;setProgress(false);}
  };
  start.onclick=()=>startMeasurement(false);
   if(impedance)impedance.onclick=()=>startMeasurement(true);
    if(debugButton)debugButton.onclick=()=>startMeasurement(true,true);
   download.onclick=()=>{if(!report||busy)return;const blob=new Blob([JSON.stringify(report,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=(report.mode==="ram-calculation"?"ELMOS_Brueckenkennwerte_RAM_Beta55_":report.mode==="current-debug"?"ELMOS_Brueckenstrom_Debug_Beta54_":"ELMOS_Brueckendiagnose_Beta54_")+(report.uid||"unbekannt")+"_"+(report.startedAt||report.finishedAt||new Date().toISOString()).replace(/[:.]/g,"-")+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 }
 // Local checkpoint alone is not an active hardware calibration.
 function measurementBlock({points,staged,nvmDone,baseline,port,session,uid,archive}){
  if(!nvmDone&&points>0)return "Aktive, noch nicht programmierte Abgleichmesspunkte vorhanden. Abgleich abschliessen oder Messpunkte bewusst verwerfen.";
  if(!nvmDone&&staged)return "Temporärer DSP-Abgleich im RAM aktiv. Abgleich abschliessen oder Originalprofil wiederherstellen.";
  if(baseline&&baseline.port===port&&baseline.session===session&&baseline.uid===uid)return "Temporäre Temperatur-AFE-Konfiguration dieses Sensors aktiv. Zuerst Originalprofil wiederherstellen.";
  if(archive?.isMeasuring||archive?.isFinishing)return "Archivmessung oder Protokollabschluss läuft. Zuerst beenden.";
  if(archive?.active&&!archive.current)return "Offenes Archivprotokoll konnte nicht identifiziert werden. Zuerst im Archiv prüfen.";
  if(archive?.active&&!["calibration","output"].includes(archive.current?.type))return "Aktives Prüf-/Loggingprotokoll zuerst im Archiv abschliessen.";
  return null;
 }
 // A blank chip deliberately fails the firmware's AFE-ready probe even
 // after PLC START executed. Accept an explicit adapter response only, not
 // a timeout, and only after the independent CRC/UID-checked blank RAM start.
 // This is V2 RAM-test evidence, never firmware/NVM write authorization.
 function blankPowerStartAcknowledged(attempt,{timingRequired=false}={}){
  if(attempt?.command!=="PLC START"||attempt.vddSwitchConfigured!==true||attempt.recover!==false)return false;
  const reply=attempt.startReply;
  if(typeof reply!=="string"||!reply.split(/\r?\n/).some(l=>l.trim()==="!BRIDGE PLC_NO_VALID_FRAME"))return false;
  if(timingRequired&&!reply.split(/\r?\n/).some(l=>/^# PLC_START_TIMING\b/.test(l)&&Number(l.match(/\bOFF_MS=(\d+)/)?.[1])>0&&Number(l.match(/\bFIRST_BEGIN_US=(\d+)/)?.[1])>0&&Number(l.match(/\bFIRST_END_US=(\d+)/)?.[1])>=Number(l.match(/\bFIRST_BEGIN_US=(\d+)/)?.[1])))return false;
  return Array.isArray(attempt.addressProbes)&&attempt.addressProbes.some(p=>p.address==="0x6C"&&p.result==="CRC_OK"&&p.word==="0x0000");
 }
 function blankStartMatches(proof,{port,session,uid,adapter,iface,board,power,chip,addressVerified,attempt,timingRequired=false}){
  return adapter==="bridge"&&iface==="plc"&&board==="ESP32-C3 SuperMini"&&power===true&&chip===true&&addressVerified===true&&!!uid&&!!port&&proof?.port===port&&proof.session===session&&proof.uid===uid&&proof.attempt===attempt&&attempt?.result==="ram-measurement-confirmed"&&blankPowerStartAcknowledged(attempt,{timingRequired});
 }
 // V2 only needs NVM read commands and volatile RAM access, not NVM programming.
 function transportAccess({adapter,iface,genericRam,i2cCrc,spiI2c}){
  if(iface==="plc")return {read:true,bench:true,reason:""};
  if(iface!=="i2c")return {read:false,bench:false,reason:"V2 unterstützt nur 1-Wire und I²C."};
  if(adapter==="bridge"){
   const read=genericRam===true&&i2cCrc===true;
   return {read,bench:read,reason:read?"":"DIY-I²C benötigt CRC-fähige Firmware mit BRIDGE_GENERIC_RAM_V1 für NVM-Lese- und RAM-Zugriff."};
  }
  if(adapter==="ssp3"){
   const read=Number.isInteger(spiI2c)&&spiI2c>=0&&spiI2c<=65535&&(spiI2c&0x8000)===0;
   return {read,bench:false,reason:read?"SSP3-I²C: NVM-Analyse und aktuelle Stufe lesbar; automatischer RAM-Messpfad benötigt noch einen bestätigten I²C-Kaltstartablauf.":"SSP3-I²C: CRC-geschützter oder unbestätigter Registertransport; für V2 eine CRC-fähige DIY-Bridge verwenden."};
  }
  return {read:false,bench:false,reason:"Nicht unterstützter I²C-Adapter."};
 }
 // Keep the explicit firmware proof separate from successful bus access.
 function i2cStartReport(reply){
  const raw=typeof reply==="string"?reply:"";
  const matches=raw.split(/\r?\n/).map(l=>l.trim()).filter(l=>/^#\s+I2C ACCESS\b/.test(l));
  const m=matches.length===1?matches[0].match(/^#\s+I2C ACCESS ADDR=([0-9A-F]{2}) RAM_ENABLE=([01]) COLD_START=([01])$/):null;
  if(!m)return {direct:false,reason:"Adapterantwort enthält keinen eindeutigen I²C-Kaltstartbeleg.",raw};
  const address=parseInt(m[1],16),ramEnable=m[2]==="1",cold=m[3]==="1";
  if(address<9||address>127||!(address&1))return {direct:false,reason:"I²C-CRC-Adresse nicht plausibel.",raw,address};
  return {direct:!ramEnable&&cold,address,ramEnable,cold,raw,reason:ramEnable?"I²C nur temporär über One-Wire im RAM aktiviert.":!cold?"Adapter meldet COLD_START=0 (UID-Kaltstartnachweis fehlt).":""};
 }
 // ESP32 v0.14 originally shipped without the later I2C NVM capability.
 // Its I2C START performs a power cycle before CRC/UID probing. RAM_ENABLE=0
 // identifies the direct path. This is host evidence for V2 RAM only, NOT
 // the firmware's newer UID-bound NVM authorization or a measured VDD.
 function legacyI2cStartSupported({board,versionReply,i2cNvm,genericRam,i2cCrc}){
  return board==="ESP32-C3 SuperMini"&&genericRam===true&&i2cCrc===true&&i2cNvm===false&&typeof versionReply==="string"&&versionReply.split(/\r?\n/).some(l=>l.trim()==="# ESP32-C3 SuperMini ELMOS PLC/I2C bridge v0.14");
 }
 function legacyI2cStartReport(reply){
  const raw=typeof reply==="string"?reply:"";
  const lines=raw.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&l!==":");
  const m=lines.length===1?lines[0].match(/^# I2C ACCESS ADDR=([0-9A-F]{2}) RAM_ENABLE=([01])$/):null;
  const address=m?parseInt(m[1],16):null,ramEnable=m?m[2]==="1":null;
  const direct=!!m&&address>=9&&address<=127&&(address&1)===1&&!ramEnable;
  return {direct,address,ramEnable,cold:null,legacy:true,raw,reason:direct?"Host-Nachweis: v0.14 I2C START ohne RAM-Fallback; VDD nicht gemessen.":ramEnable?"I²C nur temporär über One-Wire aktiviert; keine V2-Freigabe.":"Keine eindeutige direkte v0.14-Startantwort."};
 }
 function i2cRamStartMatches(proof,{port,session,uid,adapter,iface,power,chip,genericRam,i2cCrc}){
  return adapter==="bridge"&&iface==="i2c"&&power===true&&chip===true&&genericRam===true&&i2cCrc===true&&!!uid&&!!port&&proof?.port===port&&proof.session===session&&proof.uid===uid&&proof.direct===true;
 }
 function restartSupported({adapter,iface,power,genericRam,plcRam,i2cNvm,cold}){
  return adapter==='bridge'&&power===true&&genericRam===true&&cold===true&&((iface==='plc'&&plcRam===true)||(iface==='i2c'&&i2cNvm===true));
 }
 // Separate actual cold-start evidence from transport capabilities. SSP3 uses its
 // existing UID/session-bound PSSC power proof, not the DIY proof.
 function benchStartGate({adapter,iface,power,genericRam,plcRam,i2cNvm,cold,ssp3Cold,addressVerified}){
  const isSsp3=adapter==="ssp3",actualCold=isSsp3?ssp3Cold===true:cold===true;
  const canPrepare=isSsp3?iface==="plc":restartSupported({adapter,iface,power,genericRam,plcRam,i2cNvm,cold:true});
  const ready=canPrepare&&actualCold&&(!isSsp3||addressVerified===true);
  const reason=ready?"":!canPrepare?(isSsp3?"SSP3-Prüfplatztest benötigt One-Wire.":"DIY-Lastschalter oder unterstützter RAM-Transport fehlt."):"UID-/Sitzungsgebundener Kaltstartnachweis fehlt.";
  return {adapter,iface,power:power===true,genericRam:genericRam===true,cold:actualCold,canPrepare,ready,reason};
 }
 return Object.freeze({map,plan,analyze,mount,diagnosticSuite,debugMatrixReport,referenceDebugPlan,resistanceScaleEvidence,electricalProfiles,weakProbeAllowed,decodeBridgeComparators,electricalReport,qualifyOriginalSupply,verifiedMatrixPostflight,impedanceDiagPolicy,impedanceDiagFault,observeSupplyFault,preflightBlockReason,restartSupported,benchStartGate,rangeSelection,referenceProbePlan,startupDifferenceAllowed,isPlausible,benchTarget,matrixProfiles,fastComparisonReady,fastDiagnosticReady,temperatureGainPairs,fullModelSweep,matrixGainAllowed,matrixEstimate,matrixResult,matrixEvidence,afeDiagnosticProfiles,summarizeAfeRun,diagnosticStatusRead,calibratedZeroProfiles,pressureSweepProfiles,pressureSweepGuard,pressureFilterGain,afeDiagnosticSummary,isolationProfiles,isolationSummary,polarityProfiles,polaritySummary,currentPathReview,referenceConsistency,reconstructBridge,resultOverview,DEFAULT_DIGITAL_RANGE,validDigitalRange,digitalRangePercent,experimentalComparison,diagnosticResistance,unknownSiblingAllowed,measurementBlock,blankPowerStartAcknowledged,blankStartMatches,transportAccess,i2cRamStartMatches,i2cStartReport,legacyI2cStartSupported,legacyI2cStartReport,recommendRpga,pressureSummary});
})();
if(typeof module!=="undefined"&&module.exports)module.exports=ELMOS_BRIDGE_V2;
