"use strict";
// Independent beta diagnostic. No NVM programming. Controlled idle/configure/start bench trial with strict restoration.
const ELMOS_BRIDGE_V2=(()=>{
 const map=[...Array.from({length:13},(_,i)=>[0x50+2*i,i]),[0,13],[2,14],...Array.from({length:14},(_,i)=>[4+2*i,16+i]),...Array.from({length:33},(_,i)=>[0x6a+2*i,30+i])];
 const eq=(a,b)=>a.length===b.length&&a.every((w,i)=>w===b[i]);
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
      phase="Original nach Kaltstart";await fault();await io.fresh();await fault();r.restored=true;note("Originalkonfiguration nach Kaltstart bestätigt.");
     }catch(re){d.restartError=re.message;await io.unconfirmed("V2-Wiederherstellung nicht bestätigt: "+re.message);}
    }
   }
  }
  r.notice=r.restored===false?"Wiederherstellung NICHT bestätigt – Sensor stromlos machen und neu verbinden.":error?"Messung abgebrochen: "+error+(r.restored?" · Originalprofil bestätigt.":""):"Messung beendet; Original-RAM und NVM bestätigt.";
  return r;
 }
 // Only the documented startup interface changes may differ from NVM.
 function startupDifferenceAllowed(cal,words,addr,actual,{iface=null,confirmed=false,psscRecovery=false}={}){
  if(!confirmed)return false;
  if(iface==="plc"&&(addr===6||addr===10))return cal.oneWireBootRegisterMatches?.(words,actual,addr,{startupAccess:true,psscRecovery})===true;
  if(iface==="i2c"&&addr===6)return cal.i2cBootRegisterMatches?.(words,actual)===true;
  return false;
 }
 async function analyze(io,cal,A,{measure=false,allowRestart=false,expectedOhm=null,verified=false,tolerance=10,iface=null,psscRecovery=false,readOnly=false,bench=false,startGate=null,progress=()=>{}}={}){
  const uid=await io.uid(),guard=async()=>{if(await io.uid()!==uid)throw Error("Sensor-UID geändert.");};
  const nvm=async()=>{await guard();const w=[];for(let i=0;i<64;i++)w.push(await io.nvm(i*2));await guard();
   if(w.some(x=>!Number.isInteger(x)||x<0||x>65535)||cal.crc8(w)!==(w[15]>>>8)||cal.crc16(w)!==w[63])throw Error("NVM CRC8/CRC16 ungültig.");return w;};
  const snap=async()=>{const out=[];for(const [a] of map)out.push(await io.read(a));await guard();return out;};
  progress("64 NVM-Wörter werden gelesen …");const words=await nvm();
  const r={uid,words,measurement:null,restored:null,notice:"NVM vollständig geprüft; keine Kalibrierregister verändert."};
  const ram=await snap(),get=a=>ram[map.findIndex(x=>x[0]===a)],afe0=get(0x1a),svddCode=afe0&3;
  if(readOnly){
   const differences=map.flatMap(([addr,i],j)=>ram[j]===words[i]?[]:[{addr,ram:ram[j],nvm:words[i],allowed:startupDifferenceAllowed(cal,words,addr,ram[j],{iface,confirmed:allowRestart,psscRecovery}),knownStartup:startupDifferenceAllowed(cal,words,addr,ram[j],{iface,confirmed:true,psscRecovery})}]);
   const blocking=differences.filter(x=>!x.allowed);
   r.diagnostic={originalCode:(afe0>>4)&15,targetCode:(afe0>>4)&15,afe0,afe2:get(0x1e),cfg:get(4),actual0:afe0,actual2:get(0x1e),actualCfg:get(4),ramDifferences:differences,restartAvailable:allowRestart,startGate,diag:await io.read(0x34),status:await io.read(0x32)};
   r.restored=blocking.length===0?true:null;
   r.notice=blocking.length?(blocking.every(x=>x.knownStartup)?"RAM/NVM: bekannte One-Wire-/Startabweichungen, aber Kaltstart nicht bestätigt. Sensor neu initialisieren (Lastschalter aktiv). Messung gesperrt.":"RAM/NVM: "+blocking.length+" nicht freigegebene Abweichungen. Sensorzustand nicht bestätigt.") :"NVM gültig; Konfigurations-RAM entspricht dem NVM inklusive bestätigter Startabweichungen.";
   // In the published read-only path, collect the source and factory evidence
   // even if the configured temperature path cannot measure bridge current.
   if(svddCode!==3&&expectedOhm!=null){
    const range=rangeSelection(A,svddCode,expectedOhm,bench||verified,tolerance),code=(afe0>>4)&15;
    const low=A.signal({resistanceOhm:range.hi,svdd:A.SUPPLIES[svddCode],code}),high=A.signal({resistanceOhm:range.lo,svdd:A.SUPPLIES[svddCode],code});
    Object.assign(r.diagnostic,{range,source:get(0x1e)&3,expectedAdcMin:low.adc,expectedAdcMax:high.adc,expectedMuxMin:low.mux,expectedMuxMax:high.mux});
    try{const t=benchTarget(A,afe0,get(0x1e),get(4),range);r.diagnostic.plannedCode=(t[26]>>4)&15;}catch(e){r.diagnostic.planBlock=e.message;}
   }
   Object.assign(r.diagnostic,{source:get(0x1e)&3,g01:get(0x66),g2off:get(0x68),factoryTrimMatches:get(0x66)===words[11]&&get(0x68)===words[12]});
   if(!measure)return r;
   if(blocking.length)return r;
   if(bench){
    if(!allowRestart||get(0x0e)!==1||svddCode===3||!r.diagnostic.factoryTrimMatches||((await io.read(0x36))&1)||(r.diagnostic.diag&0x80aa)){r.notice="Prüfplatztest nicht freigegeben: Kaltstart, RUN, Factory- und störungsfreies Profil erforderlich.";return r;}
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
   const differences=map.flatMap(([addr,i],j)=>ram[j]===words[i]?[]:[{addr,ram:ram[j],nvm:words[i],allowed:startupDifferenceAllowed(cal,words,addr,ram[j],{iface,confirmed:allowRestart,psscRecovery})}]);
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
 function mount(run){
  const d=document.getElementById("bridgeV2Dialog"),$=id=>document.getElementById(id);if(!d)return;
  const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
  const f=(v,d=2)=>Number.isFinite(v)?v.toLocaleString("de-CH",{minimumFractionDigits:d,maximumFractionDigits:d}):"—";
  const hex=v=>Number.isInteger(v)?"0x"+v.toString(16).toUpperCase().padStart(4,"0"):"—";
  const result=$("bridgeV2Result"),expected=$("bridgeV2Expected"),tol=$("bridgeV2Tolerance");
  document.querySelectorAll("[data-open-bridge-v2]").forEach(b=>b.addEventListener("click",()=>{if(!d.open)d.showModal();}));
  for(const el of [expected,tol])el.addEventListener("input",()=>{if(!busy){result.replaceChildren();$("bridgeV2Status").textContent="Brückenspezifikation geändert – neue Diagnose erforderlich.";}});
  let busy=false;d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});$("bridgeV2Close").onclick=()=>{if(!busy)d.close();};
  function group(title,items){
   const section=node("section",null,"bv2-section");section.append(node("h3",title));
   const grid=node("div",null,"bv2-grid");
   for(const [label,value,unit] of items){const card=node("div",null,"bv2-metric");card.append(node("span",label),node("strong",value),node("small",unit));grid.append(card);}
   section.append(grid);result.append(section);
  }
  function details(title,body){
   const el=node("details",null,"bv2-details");el.append(node("summary",title),node("pre",body));result.append(el);
  }
  for(const [id,measure,rangeTest] of [["bridgeV2Read",false,false],["bridgeV2Measure",true,false],["bridgeV2Bench",true,true]])$(id).onclick=async()=>{
   if(busy)return;const value=expected.value.trim(),expectedOhm=value?Number(value)*1000:null,tolerance=Number(tol.value);
   if(!Number.isFinite(expectedOhm)||expectedOhm<=0||tol.value.trim()===""||!Number.isFinite(tolerance)||tolerance<0||tolerance>=100){$("bridgeV2Status").textContent="Nominalwiderstand und Toleranz gültig eingeben.";return;}
   const confirmed=rangeTest&&window.confirm("Experimenteller Referenztest. Bestätigst du, dass der eingegebene Gesamtwiderstand unabhängig an diesem Sensor gemessen wurde und der Toleranzbereich gilt? RPGA2 bleibt unverändert. Falls der Kaltstartnachweis fehlt, wird der Sensor nach einer separaten Bestätigung neu initialisiert. Der Analogausgang ist vorübergehend ungültig. Bei Fehler wird die Originalkonfiguration wiederhergestellt; bei SSP3 kann ein manueller Neustart notwendig sein. Fortfahren?");
   if(rangeTest&&!confirmed){result.replaceChildren();$("bridgeV2Status").textContent="RPGA-Test abgebrochen – keine Registeränderung.";return;}
   busy=true;const controls=["bridgeV2Read","bridgeV2Measure","bridgeV2Bench","bridgeV2Close","bridgeV2Expected","bridgeV2Tolerance"];controls.forEach(id=>$(id).disabled=true);
   const status=m=>{$("bridgeV2Status").textContent=m;};status("Prüfung startet …");result.replaceChildren();
   try{const r=await run(measure,status,{expectedOhm,verified:false,tolerance,bench:confirmed});if(!r){status("Abgebrochen.");return;}status(r.notice);
    const model=ELMOS_NVM_RECON.calculate(r.words,{pmin:0,pmax:100,pressureUnit:"%"}),row=model.rows?.[0],m=r.measurement;
    const meta=node("p","Chip-UID: "+r.uid+" · NVM CRC8/CRC16 gültig","bv2-meta");result.append(meta);
    if(r.diagnostic){
     const x=r.diagnostic,actual=Number.isInteger(x.actual0)?(x.actual0>>4)&15:null;
     result.append(node("p","RPGA: Original "+x.originalCode+" · Ziel "+(x.targetCode??"—")+" · gemessen "+(actual??"—")+(actual!==null&&actual!==x.originalCode?" · temporär umgeschaltet":actual!==null?" · unverändert":""),"bv2-meta"));
     if(x.range){const q=x.range;group("Brückenspezifikation und Messbereich",[
      ["Zulässiger Widerstand",f(q.lo/1000,2)+"–"+f(q.hi/1000,2),"kΩ · ±"+q.tolerance+" %"],
      ["Strombereich inkl. SVDD-Toleranz",f(q.iMin*1000,0)+"–"+f(q.iMax*1000,0),"µA"],
      ["RPGA nominal",q.nominalCodes.join(", ")||"Keine","Datenblattmodell"],
      ["RPGA inkl. SVDD-Toleranz",q.validCodes.join(", ")||"Keine","Vollständige Bereichsabdeckung"]]);
      if(x.plannedCode!==undefined)result.append(node("p","Geplante Messstufe: RPGA "+x.plannedCode+" · RPGA2 bleibt unverändert.","bv2-meta"));
      if(x.planBlock)result.append(node("p",x.planBlock,"bv2-warning"));
      if(!q.nominalCodes.includes(x.originalCode))result.append(node("p","Aktuelle RPGA-Stufe deckt die Brückenspezifikation nicht ab. Für den kontrollierten Idle/Start-Prüfplatztest steht eine separate Aktion bereit.","bv2-warning"));
     }
    }
    if(m){
     if(!m.plausible)result.append(node("p","Unplausible Schätzung – kein bestätigter Widerstandsmesswert.","bv2-warning"));
     group("Elektrische Brückenmessung",[
      ["Gesamtwiderstand",m.plausible?f(m.resistanceOhm/1000,3):"Nicht plausibel",m.plausible?"kΩ · nominale Schätzung":"Nur Rohdaten in Messdetails"],
      ["Brückenstrom",m.plausible?f(m.current*1000,1):"Nicht bestätigt",m.plausible?"µA · Rückrechnung":"Keine gültige Rückrechnung"],["Brückenspannung",f(m.svdd,2),"V · nominal"],["Verlustleistung",m.plausible?f(m.powerMw,3):"Nicht bestätigt",m.plausible?"mW · Rückrechnung":"Keine gültige Rückrechnung"]]);
     if(Number.isFinite(m.referenceOhm))group("Referenzvergleich (nominales Modell)",[["Nachgemessener Sollwert",f(m.referenceOhm/1000,3),"kΩ · Nutzereingabe"],["Rohschätzung Istwert",f(m.resistanceOhm/1000,3),"kΩ"],["Abweichung",f(m.deviationPercent,2),"% · nicht kalibriert"]]);
     if(m.plausible)result.append(node("p","Rechnerisches Toleranzband: "+f(m.bounds.minOhm/1000,3)+"–"+f(m.bounds.maxOhm/1000,3)+" kΩ. Keine garantierte absolute Genauigkeit.","bv2-meta"));
    }
    group("NVM-Rückrechnung · 25 °C",[
     ["Brückennullpunkt",f(row?.zero,3),"mV/V · Modell"],["Brückenhub",f(row?.span,3),"mV/V · Modell"]]);
    if(r.restored!==null)result.append(node("p",r.restored?"Gelesener Konfigurationszustand bestätigt.":"ACHTUNG: Originalkonfiguration nicht bestätigt.",r.restored?"bv2-meta":"bv2-warning"));
    if(r.diagnostic){
     const x=r.diagnostic,range=x.range;
     const lines=["CFG_AFE0: "+hex(x.afe0)+" → "+hex(x.actual0),"CFG_AFE2: "+hex(x.afe2)+" → "+hex(x.actual2),"CFG_EN: "+hex(x.cfg)+" → "+hex(x.actualCfg),"RPGA: "+x.originalCode+" → "+(x.targetCode??"—"),"ADC_T: "+(x.samples?.join(", ")??"—"),"ADC_TC: "+(x.adcTc??"—"),"HW_DIAG: "+hex(x.diag),"STATUS_SYNC: "+hex(x.status)];
     if(range)lines.push("Spezifikation: "+f(range.expectedOhm/1000,3)+" kΩ ±"+range.tolerance+" %","Grenzen: "+f(range.lo/1000,3)+"–"+f(range.hi/1000,3)+" kΩ","Referenz vom Anwender bestätigt: "+(range.verified?"Ja":"Nein"),"RPGA nominal: "+(range.nominalCodes.join(", ")||"keine"),"RPGA inkl. SVDD-Toleranz: "+(range.validCodes.join(", ")||"keine"),"RPGA nur Strombereich: "+(range.currentCodes.join(", ")||"keine"));
     if(x.source!==undefined)lines.push("ADC_T Quelle: "+(["interne Diode","reserviert","Brücke","EOC"][x.source]),"G01: "+hex(x.g01),"G2OFF: "+hex(x.g2off),"Factory RAM/NVM identisch: "+(x.factoryTrimMatches?"Ja":"Nein"));
     if(Number.isFinite(x.expectedAdcMin))lines.push("Original-RPGA "+x.originalCode+": modellierter ADC_T bei hypothetischer Brückenquelle: "+x.expectedAdcMin+" bis "+x.expectedAdcMax+" Digits","Original-RPGA: modellierte MUX-Spannung: "+f(x.expectedMuxMin*1000,1)+"–"+f(x.expectedMuxMax*1000,1)+" mV");
     if(x.targetPrediction)for(const [label,p] of [["Ziel-RPGA nominal",x.targetPrediction.nominal],["Ziel-RPGA inkl. SVDD-Toleranz",x.targetPrediction.full]])if(p)lines.push(label+": "+p.adcMin+" bis "+p.adcMax+" Digits · MUX "+f(p.muxMin*1000,1)+"–"+f(p.muxMax*1000,1)+" mV · Modell "+(p.valid?"innerhalb":"nicht vollständig innerhalb"));
     if(m)lines.push("Rohschätzung Widerstand: "+f(m.resistanceOhm/1000,3)+" kΩ","Rohschätzung Strom: "+f(m.current*1000,1)+" µA","Rohschätzung Leistung: "+f(m.powerMw,3)+" mW");
     if(Number.isFinite(x.correctedAdc))lines.push("Werkskorrekturmodell: "+f(x.correctedAdc,1)+" Digits (DSP-Temperatur, keine validierte Ohm-Korrektur)");
     if(x.restartAvailable!==undefined)lines.push("Kaltstart / Prüfplatzfreigabe bestätigt: "+(x.restartAvailable?"Ja":"Nein"));
     if(x.startGate)lines.push("Adapter: "+x.startGate.adapter+" · "+x.startGate.iface,"Kaltstartbeleg: "+(x.startGate.cold?"Ja":"Nein"),"Prüfplatzfreigabe: "+(x.startGate.ready?"Ja":x.startGate.reason),"Automatischer Neustart möglich: "+(x.startGate.canPrepare?"Ja":"Nein"),"Lastschalter DIY: "+(x.startGate.power?"Ja":"Nein"),"RAM-Transport: "+(x.startGate.genericRam?"Ja":"Nein"));
     if(x.predicted)lines.push("Erwarteter Strom: "+f(x.predicted.current*1000,1)+" µA","Erwarteter ADC_T (ideales Modell): "+x.predicted.adc,"Erwarteter MUX: "+f(x.predicted.mux*1000,1)+" mV","MUX aus ADC_T (nominal): "+f(x.mux*1000,1)+" mV","Modell-Messbereich: "+(x.predicted.valid?"gültig":"ausserhalb"));
     if(x.benchSteps)lines.push("Prüfplatzablauf:",...x.benchSteps);
     if(x.benchError)lines.push("Messfehler: "+x.benchError);
     if(x.firstFault)lines.push("Erster Fehler: "+x.firstFault.phase+" · HW_DIAG "+hex(x.firstFault.hw)+" · STATUS "+hex(x.firstFault.status));
     if(x.targetIdleReadback)lines.push("Zielregister im Idle rückgelesen: "+hex(x.targetIdleReadback.afe0)+" / "+hex(x.targetIdleReadback.afe2)+" / "+hex(x.targetIdleReadback.cfg));
     if(x.targetReadback)lines.push("Zielregister nach störungsfreiem START: "+hex(x.targetReadback.afe0)+" / "+hex(x.targetReadback.afe2)+" / "+hex(x.targetReadback.cfg));
     if(x.benchTrace)lines.push("Diagnosephasen:",...x.benchTrace.map(t=>t.at+" · "+t.phase+" · HW_DIAG "+hex(t.hw)+" · STATUS "+hex(t.status)));
     if(x.restoreError)lines.push("RAM-Wiederherstellung: "+x.restoreError);
     if(x.restartError)lines.push("Kaltstartfehler: "+x.restartError);
     if(x.targetAfe0!==undefined)lines.push("Messprofil geplant: "+hex(x.targetAfe0)+" / "+hex(x.targetAfe2)+" / "+hex(x.targetCfg));
     for(const diff of x.ramDifferences||[])lines.push("RAM/NVM "+hex(diff.addr)+": "+hex(diff.ram)+" / "+hex(diff.nvm)+(diff.allowed?" · erlaubte Startabweichung":diff.knownStartup?" · bekannte Startabweichung, Kaltstart fehlt":" · blockiert"));
     for(const diff of x.postRestartDifferences||[])lines.push("RAM vor/nach Neustart "+hex(diff.addr)+": "+hex(diff.before)+" / "+hex(diff.after));
     details("Messdetails und Register",lines.join("\n"));
    }
    if(model.warnings?.length)details("Hinweise zur NVM-Rückrechnung",model.warnings.join("\n\n"));
   }catch(e){status(e.message);}finally{busy=false;controls.forEach(id=>$(id).disabled=false);}
  };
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
 return Object.freeze({map,plan,analyze,mount,restartSupported,benchStartGate,rangeSelection,startupDifferenceAllowed,isPlausible,benchTarget});
})();
if(typeof module!=="undefined"&&module.exports)module.exports=ELMOS_BRIDGE_V2;
