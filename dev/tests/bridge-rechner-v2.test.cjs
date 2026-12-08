async function test(V){
 const words=Array(64).fill(0);words[16]=0x1214;words[21]=1;words[27]=0xc80;words[29]=0x1154;
 const cal={crc8:()=>0,crc16:()=>0},A={SUPPLIES:[2.4,1.6,2],assessProbe:()=>({valid:true,current:.48,resistanceOhm:5000,adc:1}),resistanceBounds:()=>({minOhm:4000,maxOhm:6000})};
 const check=(v,msg)=>{if(!v)throw Error(msg);};
 const ready={adapter:"bridge",power:true,genericRam:true,cold:true};
 check(V.restartSupported({...ready,iface:"i2c",i2cNvm:true}),"I2C supported");
 check(!V.restartSupported({...ready,iface:"i2c",i2cNvm:false}),"I2C capability required");
 check(!V.restartSupported({...ready,iface:"i2c",i2cNvm:true,cold:false}),"cold proof required");
 check(V.restartSupported({...ready,iface:"plc",plcRam:true}),"PLC unchanged");
 check(!V.restartSupported({...ready,iface:"plc",plcRam:true,power:false}),"power switch required");
 const fake=(fail=false)=>{let ram=new Map(V.map.map(([a,i])=>[a,words[i]])),writes=0,restarts=0;return {uid:async()=> "uid",nvm:async a=>words[a/2],read:async a=>ram.get(a)??0,grant:async()=>{},write:async(a,w)=>{writes++;ram.set(a,w);},pause:async()=>{},fresh:async()=>0,restart:async()=>{restarts++;if(fail)throw Error("USB");ram=new Map(V.map.map(([a,i])=>[a,words[i]]));},unconfirmed:async()=>{},stats:()=>({writes,restarts})};};
 let io=fake(),r=await V.analyze(io,cal,A);check(!r.measurement&&io.stats().writes===0,"read only");
 io=fake();r=await V.analyze(io,cal,A,{measure:true});check(!r.measurement&&io.stats().writes===0,"blocked");
 io=fake();r=await V.analyze(io,cal,A,{measure:true,allowRestart:true});check(r.restored===true&&io.stats().restarts===1,"restore");
 io=fake(true);r=await V.analyze(io,cal,A,{measure:true,allowRestart:true});check(r.restored===false&&!r.measurement,"fail closed");
 const AReal=typeof actualAFE!=="undefined"?actualAFE:require("../temperature-beta/temperature-afe.js");
 const range=V.rangeSelection(AReal,0,10000,true);check(!range.validCodes.includes(3)&&range.validCodes.includes(11),"10k RPGA range");
 const user=AReal.estimate({adc:4471,svdd:2.4,afe0:0xc30,afe2:0x114a});check(Math.abs(user.resistanceOhm-1935)<5,"reported ADC regression");
 const signal=AReal.signal({resistanceOhm:10000,svdd:2.4,code:11});check(signal.valid,"10k signal");
 const recovered=AReal.estimate({adc:signal.adc,svdd:2.4,afe0:0xcb0,afe2:0x114a});check(Math.abs(recovered.resistanceOhm-10000)<2,"10k inverse");
 const makeReal=(mismatch=false,startup=null,postMismatch=false)=>{const original=words.slice();original[16]=0x13da;original[27]=0xd30;original[29]=0x114a;if(startup){original[17]=0x6c00;original[19]=0x081f;}const boot=()=>{const m=new Map(V.map.map(([a,i])=>[a,original[i]]));if(startup==="plc"){m.set(6,0x6c04);m.set(10,0x099f);}if(startup==="i2c")m.set(6,0x6c01);return m;};let ram=boot(),writes=[],restarts=0;if(mismatch)ram.set(0x06,0x1234);
 return {uid:async()=> "uid",nvm:async a=>original[a/2],read:async a=>ram.get(a)??0,grant:async()=>{},write:async(a,w)=>{writes.push([a,w]);ram.set(a,w);},pause:async()=>{},fresh:async()=>((ram.get(0x1a)>>4)&15)===3?4471:AReal.signal({resistanceOhm:10000,svdd:2.4,code:(ram.get(0x1a)>>4)&15}).adc,restart:async()=>{restarts++;ram=boot();if(postMismatch)ram.set(0x1a,0x0dc0);},unconfirmed:async()=>{},stats:()=>({writes,restarts})};};
 io=makeReal();r=await V.analyze(io,cal,AReal,{measure:true,allowRestart:true,expectedOhm:10000});check(r.measurement&&!r.measurement.plausible&&io.stats().writes.length===0,"unverified mismatch no writes");
 io=makeReal();r=await V.analyze(io,cal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true});check(r.restored&&r.measurement?.plausible&&Math.abs(r.measurement.resistanceOhm-10000)<5&&io.stats().restarts===1,"verified range and restore");
 io=makeReal();r=await V.analyze(io,cal,AReal,{measure:true,allowRestart:false,expectedOhm:10000,verified:true});check(!r.measurement&&io.stats().writes.length===0,"restart required");
 io=makeReal(true);r=await V.analyze(io,cal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true});check(!r.measurement&&r.diagnostic.ramDifferences.length===1&&r.diagnostic.ramDifferences[0].addr===6&&io.stats().writes.length===0,"RAM mismatch detail");
 io=makeReal();r=await V.analyze(io,cal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true});check(r.diagnostic.originalCode===3&&r.diagnostic.targetCode!==3&&((r.diagnostic.actual0>>4)&15)===r.diagnostic.targetCode&&((r.diagnostic.actual0^0xd30)&~0xf0)===0,"user register preservation and actual target");
 const realCal=typeof actualCal!=="undefined"?actualCal:require("../calibration.js");
 const bootCal={...cal,oneWireBootRegisterMatches:realCal.oneWireBootRegisterMatches,i2cBootRegisterMatches:realCal.i2cBootRegisterMatches};
 io=makeReal(false,"plc");r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true,iface:"plc"});
 check(r.restored&&r.measurement?.plausible&&r.diagnostic.ramDifferences.length===2&&r.diagnostic.ramDifferences.every(x=>x.allowed)&&io.stats().restarts===1,"exact field trace PLC");
 io=makeReal(false,"plc");r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true,iface:"i2c"});
 check(!r.measurement&&io.stats().writes.length===0,"wrong transport must not authorize");
 io=makeReal(false,"i2c");r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true,iface:"i2c"});
 check(r.restored&&r.measurement?.plausible&&r.diagnostic.ramDifferences.every(x=>x.allowed),"I2C startup difference");
 io=makeReal(true,"plc");r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true,iface:"plc"});
 check(!r.measurement&&io.stats().writes.length===0&&r.diagnostic.ramDifferences.some(x=>!x.allowed),"unexpected PLC difference blocked");
 io=makeReal(false,"plc",true);r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true,iface:"plc"});
 check(r.restored===false&&!r.measurement&&r.diagnostic.postRestartDifferences.some(x=>x.addr===0x1a),"post restart AFE mismatch blocked");
 io=makeReal(false,"plc");r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:false,expectedOhm:10000,verified:true,iface:"plc"});
 check(!r.measurement&&io.stats().writes.length===0,"no verified cold start blocked");
 io=makeReal(false,"plc");r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,verified:true,iface:"plc",readOnly:true});
 check(!r.measurement&&io.stats().writes.length===0&&io.stats().restarts===0,"release blocks verified RPGA");
 io=makeReal(false,"plc");r=await V.analyze(io,bootCal,AReal,{measure:false,allowRestart:true,iface:"plc",readOnly:true});
 check(r.restored===true&&r.diagnostic.ramDifferences.length===2&&io.stats().writes.length===0,"release checks NVM and RAM");
 io=makeReal(true,"plc");r=await V.analyze(io,bootCal,AReal,{measure:false,allowRestart:true,iface:"plc",readOnly:true});
 check(r.restored===null&&r.diagnostic.ramDifferences.some(x=>!x.allowed),"release rejects unexpected RAM");
 io=fake();r=await V.analyze(io,cal,A,{measure:true,allowRestart:true,readOnly:true});
 check(!r.measurement&&io.stats().writes===0&&io.stats().restarts===0,"release blocks temperature change");
 const wide=V.rangeSelection(AReal,0,10000,false,30);
 check(wide.lo===7000&&wide.hi===13000&&wide.nominalCodes.includes(11)&&wide.validCodes.length===0,"30 percent range nominal vs full");
 check(wide.currentCodes.includes(10)&&wide.currentCodes.includes(11)&&!wide.currentCodes.includes(12),"full tolerance current selection");
 check(!V.isPlausible({...user,adc:4471},wide,3,{minOhm:1463,maxOhm:2522}),"field trace rejected");
 check(!V.isPlausible({...user,adc:4471},null,3,{minOhm:1463,maxOhm:2522}),"no spec cannot mark plausible");
 check(!V.isPlausible({resistanceOhm:6999,adc:1000},wide,11,{minOhm:6500,maxOhm:8000}),"out of spec despite overlapping error interval");
 check(V.isPlausible({...recovered,adc:signal.adc},wide,11,{minOhm:7000,maxOhm:13000}),"known nominal model");
 check((V.plan(0x1154,0x13d6).cfg&12)===8,"bridge shunt compensation selected");
 io=makeReal(false,"plc");r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:10000,tolerance:30,iface:"plc",readOnly:true});
 check(r.measurement&&!r.measurement.plausible&&r.diagnostic.factoryTrimMatches&&io.stats().writes.length===0&&io.stats().restarts===0,"field read-only rejects 1.935k");
 const benchFake=(fault=false,restoreFail=false,baselineFault=false)=>{
  const original=words.slice();original[16]=0x13d6;original[27]=0xc80;original[29]=0x1154;
  const ram=new Map(V.map.map(([a,i])=>[a,original[i]])),trace=[];let idle=false,authorized=false,failed=false,starts=0;
  return {uid:async()=>"uid",nvm:async a=>original[a/2],read:async a=>a===0x36?(idle?1:4):a===0x34?(!idle&&((ram.get(26)!==0xc80&&fault)||(starts===1&&baselineFault))?0x8c00:0x0c00):(ram.get(a)??0),
  authorize:async(o,t)=>{authorized=true;check(t[26]===0xc90&&t[30]===0x114a&&t[4]===0x13da,"actual bench profile");},grant:async()=>{},
  write:async(a,w)=>{check(authorized,"authorized");trace.push([a,w]);if(a===0x22){idle=w===0x7bba;if(!idle)starts++;return;}check(idle,"writes only idle");if(restoreFail&&a===26&&w===0xc80)throw Error("restore error");ram.set(a,w);},
  pause:async()=>{},fresh:async()=>ram.get(30)===0x114a?AReal.signal({resistanceOhm:7500,svdd:2.4,code:9}).adc:2413,
  restart:async()=>{throw Error("restart failure");},unconfirmed:async()=>{failed=true;},trace,failed:()=>failed};
 };
 for(const [fault,restoreFail] of [[false,false],[true,false],[false,true]]){
  io=benchFake(fault,restoreFail);r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:7500,tolerance:10,iface:"plc",readOnly:true,bench:true});
  check(io.trace[0]?.[0]===0x22&&io.trace[0]?.[1]===0x7bba,"idle first");
  check(r.restored===!restoreFail,"restore outcome");
  check(restoreFail?io.failed()&&!r.measurement:fault?!r.measurement:r.measurement?.plausible,"bench outcome");
  check(r.diagnostic.targetPrediction.nominal.valid&&r.diagnostic.targetPrediction.full.valid,"full tolerance target required");
  if(fault&&!restoreFail)check(r.diagnostic.firstFault.hw===0x8c00&&r.diagnostic.firstFault.phase==="Messprofil nach START"&&r.diagnostic.diag===0x0c00&&r.diagnostic.targetIdleReadback.afe0===0xc90,"target fault retained after successful restoration");
 }
 io=benchFake(false,false,true);r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:7500,tolerance:10,iface:"plc",readOnly:true,bench:true});
 check(r.restored&&!r.measurement&&r.diagnostic.firstFault.phase==="Original Kontrolltest"&&!io.trace.some(([a,w])=>a===26&&w===0xc90),"baseline fault blocks target configuration");
 const reference=V.rangeSelection(AReal,0,7500,true,10);
 check(V.benchTarget(AReal,0xc80,0x1154,0x13d6,reference)[26]===0xc90,"7.5k field reference preserves RPGA2");
 let blocked=false;try{V.benchTarget(AReal,0xd00,0x1154,0x13d6,reference);}catch(e){blocked=true;}check(blocked,"different RPGA2 prohibited");
 blocked=false;try{V.benchTarget(AReal,0xdb0,0x1154,0x13d6,wide);}catch(e){blocked=true;}check(blocked,"no full coverage prohibited");
 io=makeReal(false,"plc");r=await V.analyze(io,bootCal,AReal,{allowRestart:false,expectedOhm:7500,tolerance:10,iface:"plc",readOnly:true});
 check(r.diagnostic.ramDifferences.every(x=>x.knownStartup&&!x.allowed)&&r.notice.includes("Kaltstart nicht bestätigt")&&io.stats().writes.length===0,"known startup still blocked without proof");
 io=benchFake();r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:7500,tolerance:10,iface:"plc",readOnly:true,bench:true});
 check(r.restored&&r.measurement.referenceOhm===7500&&Math.abs(r.measurement.deviationPercent)<0.01,"reference deviation");
 const diy=V.benchStartGate({adapter:"bridge",iface:"plc",power:true,genericRam:true,plcRam:true,cold:false});
 check(diy.canPrepare&&!diy.ready&&!diy.cold,"DIY missing proof can be acquired, not bypassed");
 check(V.benchStartGate({...diy,plcRam:true,cold:true}).ready,"DIY proven ready");
 check(!V.benchStartGate({adapter:"bridge",iface:"plc",power:false,genericRam:true,plcRam:true,cold:true}).canPrepare,"no power capability");
 check(!V.benchStartGate({adapter:"ssp3",iface:"plc",ssp3Cold:false,addressVerified:true}).ready,"SSP3 mere address not enough");
 check(V.benchStartGate({adapter:"ssp3",iface:"plc",ssp3Cold:true,addressVerified:true}).ready,"SSP3 own cold proof");
 check(!V.benchStartGate({adapter:"ssp3",iface:"plc",ssp3Cold:true,addressVerified:false}).ready,"SSP3 address required");
 check(!V.benchStartGate({adapter:"ssp3",iface:"i2c",ssp3Cold:true,addressVerified:true}).canPrepare,"unsupported SSP3 transport");
 const matrixRange=V.rangeSelection(AReal,0,7500,true,10),profiles=V.matrixProfiles(AReal,0xc80,0x1154,0x13d6,matrixRange);
 check(profiles.length===8&&profiles.every(p=>(p.profile[26]&~0x10)===0xc80&&(p.profile[30]&3)===2&&(p.profile[30]&0x3c0)===0x140),"8 bounded matrix profiles");
 const matrixFake=({hardwareFault=false,restoreFail=false,anomaly=false,statusFault=false,originalEvent=false,recurrentEvent=false,originalHardwareFault=false}={})=>{
  const original=words.slice();original[16]=0x13d6;original[27]=0xc80;original[29]=0x1154;
  const ram=new Map(V.map.map(([a,i])=>[a,original[i]]));let idle=false,active=null,failed=false,supplyLatched=originalEvent,acks=0;const writes=[],authorized=[];
  const originalProfile={26:0xc80,30:0x1154,4:0x13d6};
  return {uid:async()=>"uid",nvm:async a=>original[a/2],read:async a=>{if(a===0x36){if((statusFault&&!idle&&ram.get(30)!==0x1154)||(recurrentEvent&&acks))supplyLatched=true;return (idle?1:4)|(supplyLatched?0x80:0);}return a===0x34?(originalHardwareFault||hardwareFault&&!idle&&ram.get(30)!==0x1154?0x8c00:0x0c00):a===0x26?2413:(ram.get(a)??0);},
   acknowledgeSupplyEvent:async()=>{check(!authorized.length&&supplyLatched&&!acks,'single pre-profile W1C');acks++;supplyLatched=false;},acks:()=>acks,
   grant:async()=>{},authorize:async(o,p)=>{check([26,30,4].every(a=>ram.get(a)===o[a]),"matrix authorizes only original state");check(profiles.some(x=>[26,30,4].every(a=>x.profile[a]===p[a])),"matrix allowed profile");active=p;authorized.push(p);},
   write:async(a,w)=>{writes.push([a,w]);if(a===0x22){idle=w===0x7bba;return;}check(idle&&[active[a],originalProfile[a]].includes(w),"matrix exact word/idle");if(restoreFail&&a===30&&w===0x1154&&ram.get(a)!==w)throw Error("restore failed");ram.set(a,w);},
   fresh:async()=>{if(ram.get(30)===0x1154)return 2413;const p=profiles.find(x=>[26,30,4].every(a=>x.profile[a]===ram.get(a)));if(!p)throw Error("profile unknown");return anomaly?Math.round(14769*p.g1*p.g2):p.expected;},
   pause:async()=>{},restart:async()=>{throw Error("restart unavailable")},unconfirmed:async()=>{failed=true;},writes,authorized,failed:()=>failed};
 };
 for(const cfg of [{},{anomaly:true},{hardwareFault:true},{statusFault:true},{restoreFail:true}]){
  io=matrixFake(cfg);r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:7500,tolerance:10,iface:"plc",readOnly:true,bench:true,matrix:true});
  check(r.restored===!cfg.restoreFail&&!r.measurement,"matrix never returns Ohm measurement; restoration");
  if(cfg.hardwareFault)check(r.diagnostic.firstFault.hw===0x8c00&&r.diagnostic.matrixRows.length===1,"hardware fault aborts all");
  else if(cfg.statusFault)check(r.diagnostic.firstFault.bridgeSupplyEvent===true&&(r.diagnostic.firstFault.status&0x80)!==0&&r.diagnostic.matrixRows.length===1&&r.restored===true&&(r.diagnostic.finalStatus&0x80)!==0,"latched STATUS.bs_fail stops further tests but permits original RAM restoration");
  else if(cfg.restoreFail)check(io.failed(),"unconfirmed restoration escalates");
  else if(cfg.anomaly)check(r.diagnostic.matrixRows.length===8&&r.diagnostic.matrixRows.filter(x=>x.status==="OK").length===2&&r.diagnostic.matrixRows.filter(x=>x.status.includes("Gain-Reserve")).length===6,"unexpected unity data blocks risky gains");
  else check(r.diagnostic.matrixRows.length===8&&r.diagnostic.matrixRows.every(x=>x.status==="OK")&&r.diagnostic.matrixBaseline.length===3,"nominal matrix completed");
 }
 for(const cfg of [{originalEvent:true},{originalEvent:true,recurrentEvent:true},{originalEvent:true,originalHardwareFault:true},{originalEvent:true,statusFault:true}]){
  const q=matrixFake(cfg),z=await V.analyze(q,bootCal,AReal,{measure:true,allowRestart:true,expectedOhm:7500,tolerance:10,iface:"plc",readOnly:true,bench:true,matrix:true});
  if(cfg.originalHardwareFault)check(q.acks()===0&&q.writes.length===0,"active HW fault no acknowledgement or writes");
  else if(cfg.recurrentEvent)check(q.acks()===1&&q.writes.length===0&&z.diagnostic.originalSupplyCheck.result==="event-recurred-or-hardware-fault","recurrence blocks before profile writes");
  else if(cfg.statusFault)check(q.acks()===1&&z.diagnostic.firstFault.bridgeSupplyEvent&&z.diagnostic.matrixRows.length===1&&z.restored,"new fault during profile aborts without second ack");
  else check(q.acks()===1&&z.diagnostic.originalSupplyCheck.result==="cleared-and-stable"&&z.diagnostic.matrixRows.length===8&&z.restored,"stale original status permits normal matrix");
 }
 const unknownProfiles=V.matrixProfiles(AReal,0xc80,0x1154,0x13d6,null);
 check(unknownProfiles.length===8&&unknownProfiles[0].code===8&&unknownProfiles[0].g1===1&&unknownProfiles.every(p=>(p.profile[26]&~0x10)===0xc80),"unknown starts lower unity with same supply group");
 const field=[8193,12300,16408,16373],fieldRows=unknownProfiles.slice(0,4).map((p,i)=>({...p,status:"OK",median:field[i],spread:3,samples:Array.from({length:6},()=>({adc:field[i]}))}));
 const fieldResult=V.matrixResult(AReal,fieldRows);
 const orig25={26:0xc80,28:0x800,30:0x1154,4:0x1216};
 const unity25={26:0xc80,28:0x800,30:0x1142,4:0x121a};
 const iso25=V.isolationProfiles(orig25,unity25,7726);
 const pol26=V.polarityProfiles(orig25,unity25,7726);
 check(pol26.length===3&&pol26[1].profile[30]===0x1542&&pol26.every(x=>x.profile[4]===0x121a&&x.profile[26]===orig25[26]&&x.profile[28]===orig25[28]),"Beta 26 only ADC_T polarity changes, pressure stays enabled");
 check(!V.polarityProfiles({...orig25,4:0x13d6},unity25,7726).length&&!V.polarityProfiles(orig25,{...unity25,30:0x114a},7726).length,"Beta 26 strict profile");
 const ps26=V.polaritySummary([{id:"normal-before",status:"OK",adcT:8691,spreadT:2},{id:"inverted",status:"OK",adcT:-8690,spreadT:2},{id:"normal-after",status:"OK",adcT:8689,spreadT:2}]);
 check(ps26.complete&&ps26.polarityConsistent&&ps26.even===0&&ps26.odd===8690,"Beta 26 diagnostic odd/even components");
 const sat26=V.polaritySummary([{id:"normal-before",status:"OK",adcT:8691,spreadT:2},{id:"inverted",status:"ADC ausserhalb empfohlenem Bereich",samples:[{adc:32767,tc:32767}]},{id:"normal-after",status:"OK",adcT:8690,spreadT:2}]);
 check(!sat26.complete&&!sat26.polarityConsistent&&sat26.normalAfter===8690,"Beta 26 saturation not converted to resistance");

 check(iso25.length===3&&iso25[1].profile[4]===0x1218&&iso25.every(x=>x.profile[26]===orig25[26]&&x.profile[28]===orig25[28]&&x.profile[30]===unity25[30]),"Beta 25 exact isolated pressure ADC bit only");
 check(!V.isolationProfiles({...orig25,4:0x13d6},unity25,7726).length&&!V.isolationProfiles(orig25,unity25,24000).length,"Beta 25 reject nonfactory or ADC saturation");
 const sr25=V.isolationSummary([{id:"on-before",status:"OK",adcT:8670,spreadT:2},{id:"off",status:"OK",adcT:-10729,spreadT:2,pressureUpdateAbsent:true},{id:"on-after",status:"OK",adcT:8671,spreadT:2}]);
 check(sr25.complete&&sr25.significant&&sr25.delta===-19399.5,"Beta 25 large effect with pressure update proof");
 const rev25=V.currentPathReview(AReal,8,0,{current:.6098},11160,5);
 check(rev25.compatibleBoth.length===0&&!rev25.switched&&Math.abs(rev25.referenceCurrentUa-215.05)<.1,"Beta 25 conflicting current ranges not switched");
 const original24={26:0xc80,28:0x800,30:0x1154,4:0x13d6};
 const variants24=V.afeDiagnosticProfiles(original24,unknownProfiles[0].profile,7726);
 check(variants24.length===7&&variants24.every(v=>v.profile[26]===0xc80&&v.profile[30]===unknownProfiles[0].profile[30]&&v.profile[4]===unknownProfiles[0].profile[4]),"Beta 24 never switches supply or pressure enable");
 check(variants24.map(v=>v.word).join(",")===[0x800,0x844,0x804,0x801,0x880,0x1800,0x800].join(","),"Beta 24 exact pressure AFE words");
 check(!V.afeDiagnosticProfiles({...original24,28:0x801},unknownProfiles[0].profile,7726).length&&!V.afeDiagnosticProfiles(original24,unknownProfiles[0].profile,8001).length,"Beta 24 bounded eligibility");
 const summary24=V.afeDiagnosticSummary([{id:"control-before",status:"OK",adcT:8589,adcS:7726,spreadT:1},{id:"offset-negative",status:"OK",adcT:8600,adcS:1000,i2u:1500},{id:"offset-positive",status:"OK",adcT:9000,adcS:13000,i2u:1500},{id:"control-after",status:"OK",adcT:8590,spreadT:2}]);
 check(summary24.complete&&!summary24.effects[0].significant&&summary24.effects[1].significant&&summary24.baselineDrift===1,"Beta 24 differential effect and drift");
 const r27=V.rangeSelection(AReal,0,11160,true,10),p27=V.referenceProbePlan(AReal,0xc80,r27),m27=V.matrixProfiles(AReal,0xc80,0x1154,0x1216,r27,true);
 check(p27.code===12&&m27.length===2&&m27.every(x=>x.code===12&&(x.profile[26]&3)===0),"Beta 27 reference-only conservative RPGA selection");
 let denied27=false;try{V.matrixProfiles(AReal,0xc80,0x1154,0x1216,{...r27,verified:false},true);}catch(e){denied27=true;}check(denied27,"Beta 27 unverified electrical load rejected");
 const evidence=V.matrixEvidence(AReal,fieldRows,{matrixSummary:fieldResult,g01:0xd5fc,g2off:0x2a00},11160,10);
 check(evidence.referenceMismatch&&!evidence.absoluteVerified&&evidence.distinctRpgaCodes.length===1&&evidence.distinctRpga2Codes.length===1,"field false consensus is explicitly unverified");
 check(evidence.profileEvidence[0].reference.currentInWindow===false&&evidence.profileEvidence[0].reference.expectedAdc<0,"11.16k external reference outside original regulator range, sign mismatch");
 check(evidence.deviationPercent < -60&&evidence.profileEvidence.length===4,"reference residual captured without adjusting estimate");
 const proven={...fieldRows[0],actualStart:fieldRows[0].profile,actualEnd:fieldRows[0].profile,samples:fieldRows[0].samples.map(z=>({...z,tc:0,freshStatus:4}))};
 const e2=V.matrixEvidence(AReal,[proven],{g01:0xd5fc,g2off:0x2a00});
 check(e2.profileEvidence[0].matchRegisters&&e2.profileEvidence[0].sourceStart===2&&e2.profileEvidence[0].freshProofCount===6&&!e2.absoluteVerified,"source and conversion proof without claiming absolute current");
 check(V.matrixEvidence(AReal,[{...proven,actualEnd:{...proven.profile,30:0x1154}}]).issues.some(x=>x.includes("Signalquelle")),"source mismatch detected");
 check(fieldResult.measurement.profileCount===4&&Math.abs(fieldResult.measurement.resistanceOhm-4000)<2,"4k field trace without input");
 check(!V.unknownSiblingAllowed(AReal,unknownProfiles[4],fieldRows[0]),"4k high sibling MUX skipped");
 check(!V.matrixResult(AReal,[fieldRows[0],{...fieldRows[1],median:10000,samples:Array.from({length:6},()=>({adc:10000}))}]).measurement,"inconsistent profiles rejected");
 check(!V.matrixResult(AReal,[{...fieldRows[0],status:"instabil"}]).measurement,"unstable profiles rejected");
 const simulateUnknown=({fault=false,restoreFail=false}={})=>{
  const original=words.slice();original[16]=0x13d6;original[27]=0xc80;original[29]=0x1154;
  const ram=new Map(V.map.map(([a,i])=>[a,original[i]]));let idle=false,active=null,failed=false;
  return {uid:async()=>"uid",nvm:async a=>original[a/2],read:async a=>a===0x36?(idle?1:4):a===0x34?(fault&&!idle&&ram.get(30)!==0x1154?0x8c00:0x0c00):(ram.get(a)??0),grant:async()=>{},
   authorize:async(o,p)=>{check([26,30,4].every(a=>ram.get(a)===o[a]),"unknown original state");check(unknownProfiles.some(x=>[26,30,4].every(a=>x.profile[a]===p[a])),"unknown authorized");active=p;},
   write:async(a,w)=>{if(a===0x22){idle=w===0x7bba;return;}check(idle&&[active[a],{26:0xc80,30:0x1154,4:0x13d6}[a]].includes(w),"unknown exact idle write");if(restoreFail&&a===30&&w===0x1154&&ram.get(a)!==w)throw Error("restore failed");ram.set(a,w);},
   fresh:async()=>{if(ram.get(30)===0x1154)return 3200;const p=unknownProfiles.find(x=>[26,30,4].every(a=>x.profile[a]===ram.get(a)));return Math.round((2.4/4000*AReal.rpga(p.code).i2u-.65)*p.g1*p.g2*32768);},
   pause:async()=>{},restart:async()=>{throw Error("restart unavailable");},unconfirmed:async()=>{failed=true;},failed:()=>failed};
 };
 for(const cfg of [{},{fault:true},{restoreFail:true}]){
  io=simulateUnknown(cfg);r=await V.analyze(io,bootCal,AReal,{measure:true,allowRestart:true,iface:"plc",readOnly:true,bench:true,matrix:true});
  if(cfg.restoreFail)check(!r.restored&&!r.measurement&&io.failed(),"unknown restore fail closed");
  else if(cfg.fault)check(r.restored&&!r.measurement,"unknown fault fail closed");
  else check(r.restored&&r.measurement.profileCount===4&&Math.abs(r.measurement.resistanceOhm-4000)<2,"unknown load end-to-end");
 }
 const port={},session=2,uid="new",idleState={points:0,staged:false,nvmDone:false,port,session,uid};
 check(!V.measurementBlock({...idleState,baseline:{port,session,uid:"old"},archive:{active:false}}),"other sensor temperature baseline does not block");
 check(!V.measurementBlock({...idleState,baseline:{port,session:1,uid},archive:{active:false}}),"old session baseline does not block");
 check(!!V.measurementBlock({...idleState,baseline:{port,session,uid}}),"current temperature baseline blocks");
 check(!!V.measurementBlock({...idleState,points:1}),"active points block");
 check(!!V.measurementBlock({...idleState,staged:true}),"staged DSP blocks");
 check(!V.measurementBlock({...idleState,points:1,staged:true,nvmDone:true}),"completed calibration not blocked");
 check(!V.measurementBlock({...idleState,archive:{active:true,current:{type:"calibration",chipUID:"old"}}}),"idle old calibration record can be closed by confirmation");
 check(!!V.measurementBlock({...idleState,archive:{active:true,current:{type:"verification"}}}),"verification protected");
 check(!!V.measurementBlock({...idleState,archive:{active:true,isMeasuring:true,current:{type:"calibration"}}}),"active archive measurement protected");
 // Reported blank test board: exact RAM startup changes, not user AFE edits.
 const blank=Array(64).fill(0);
 Object.assign(blank,{16:0x1214,17:0x6c06,18:0x4000,21:0,27:0xc80,28:0,29:0x1154,32:0x1000,51:0x0f4d,52:0xbc8e,53:0xfc54});
 blank[15]=(realCal.crc8(blank)<<8)|(blank[15]&255);blank[63]=realCal.crc16(blank);
 check(realCal.uncalibratedPressureBlank(blank),"CRC-valid factory blank fixture");
 const differences=[[4,0x1216],[6,0x6c05],[14,1],[28,0x0800]];
 for(const [addr,actual] of differences){
  check(V.startupDifferenceAllowed(realCal,blank,addr,actual,{iface:"plc",confirmed:true}),"exact blank startup change "+addr);
  check(!V.startupDifferenceAllowed(realCal,blank,addr,actual,{iface:"plc",confirmed:false}),"cold proof still required "+addr);
 }
 for(const [addr,actual] of [[4,0x121a],[14,2],[28,0x0801],[26,0xca0],[30,0x114a]])check(!V.startupDifferenceAllowed(realCal,blank,addr,actual,{iface:"plc",confirmed:true}),"reject unrelated change "+addr);
 const nonblank=blank.slice();nonblank[33]=1;nonblank[15]=realCal.crc8(nonblank)<<8;nonblank[63]=realCal.crc16(nonblank);
 check(!V.startupDifferenceAllowed(realCal,nonblank,4,0x1216,{iface:"plc",confirmed:true}),"nonblank denied");
 const blankRam=new Map(V.map.map(([a,i])=>[a,blank[i]]));for(const [addr,value] of differences)blankRam.set(addr,value);
 const blankIo={uid:async()=>"uid",nvm:async a=>blank[a/2],read:async a=>blankRam.get(a)??0};
 let blankResult=await V.analyze(blankIo,realCal,AReal,{readOnly:true,iface:"plc",allowRestart:false});
 check(blankResult.diagnostic.ramDifferences.length===4&&blankResult.diagnostic.ramDifferences.every(x=>x.knownStartup&&!x.allowed),"field preflight permits obtaining cold proof only");
 blankResult=await V.analyze(blankIo,realCal,AReal,{readOnly:true,iface:"plc",allowRestart:true});
 check(blankResult.restored&&blankResult.diagnostic.ramDifferences.every(x=>x.allowed),"field blank RAM accepted after proof");
 // Second field trace: verified SSP3 cold-start changes 6C05 to 6C04.
 const ssp3Gate=V.benchStartGate({adapter:"ssp3",iface:"plc",ssp3Cold:true,addressVerified:true});
 const ssp3Missing=V.benchStartGate({adapter:"ssp3",iface:"plc",ssp3Cold:false,addressVerified:true});
 blankRam.set(6,0x6c04);
 blankResult=await V.analyze(blankIo,realCal,AReal,{readOnly:true,iface:"plc",allowRestart:true,startGate:ssp3Gate});
 check(blankResult.restored&&blankResult.diagnostic.ramDifferences.length===4&&blankResult.diagnostic.ramDifferences.every(x=>x.allowed),"exact field trace SSP3 confirmed");
 blankResult=await V.analyze(blankIo,realCal,AReal,{readOnly:true,iface:"plc",allowRestart:false,startGate:ssp3Missing});
 check(!blankResult.restored&&blankResult.diagnostic.ramDifferences.every(x=>x.knownStartup&&!x.allowed),"missing SSP3 cold proof remains blocked");
 blankResult=await V.analyze(blankIo,realCal,AReal,{readOnly:true,iface:"plc",allowRestart:true});
 check(!blankResult.restored&&blankResult.diagnostic.ramDifferences.some(x=>x.addr===6&&!x.allowed),"no SSP3 context no extra permission");
 for(const actual of [0x6c00,0x6c07,0x7c04])check(!V.startupDifferenceAllowed(realCal,blank,6,actual,{iface:"plc",confirmed:true,ssp3Startup:true}),"unrelated interface change blocked");
 // 10 kOhm: lower unity is a diagnostic outside the recommended MUX,
 // higher RPGA1 in the same supply group recovers a nominal estimate.
 const tenLow=unknownProfiles[0],tenHigh=unknownProfiles[4],tenRow=p=>{const adc=Math.round((2.4/10000*AReal.rpga(p.code).i2u-.65)*32768);return {...p,status:"OK",median:adc,spread:0,samples:Array.from({length:6},()=>({adc}))};};
 check(!V.matrixEstimate(AReal,tenRow(tenLow))&&V.unknownSiblingAllowed(AReal,tenHigh,tenRow(tenLow)),"10k lower unity diagnostic allows sibling");
 const tenEstimate=V.matrixEstimate(AReal,tenRow(tenHigh));check(tenEstimate&&Math.abs(tenEstimate.resistanceOhm-10000)<2,"10k nominal boundary estimate");
 // ESP32 blank startup: explicit firmware reply and CRC-valid AFE=0,
 // not a timeout. The proof is limited to the same V2 port/session/UID.
 const blankAttempt={command:"PLC START",vddSwitchConfigured:true,recover:false,result:"ram-measurement-confirmed",startReply:"!BRIDGE PLC_NO_VALID_FRAME\r\n:\r\n",addressProbes:[{address:"0x6C",result:"CRC_OK",word:"0x0000"}]};
 check(V.blankPowerStartAcknowledged(blankAttempt),"legacy acknowledged blank power start");
 check(!V.blankPowerStartAcknowledged(blankAttempt,{timingRequired:true}),"timing-capable firmware requires reported timing");
 const timedAttempt={...blankAttempt,startReply:"# PLC_START_TIMING ADDR=6D HOST_BAUD=100000 OFF_MS=100 SETTLE_US=500 FIRST_BEGIN_US=100 FIRST_END_US=800 SECOND_BEGIN_US=900 SECOND_END_US=1200 VDD=UNMEASURED RESULT=PLC_NO_VALID_FRAME\r\n"+blankAttempt.startReply};
 check(V.blankPowerStartAcknowledged(timedAttempt,{timingRequired:true}),"timed blank power start");
 for(const invalid of [{...blankAttempt,startReply:null},{...blankAttempt,command:"PLC ACCESS"},{...blankAttempt,vddSwitchConfigured:false},{...blankAttempt,addressProbes:[]},{...blankAttempt,startReply:"!BRIDGE PLC_IDENTITY_UNVERIFIED"}])check(!V.blankPowerStartAcknowledged(invalid),"no false power proof");
 const blankProof={port,session,uid,attempt:timedAttempt},blankContext={port,session,uid,adapter:"bridge",iface:"plc",board:"ESP32-C3 SuperMini",power:true,chip:true,addressVerified:true,attempt:timedAttempt,timingRequired:true};
 check(V.blankStartMatches(blankProof,blankContext),"same ESP32 blank session");
 for(const change of [{uid:"other"},{session:3},{port:{}},{attempt:blankAttempt},{chip:false},{power:false},{iface:"i2c"},{addressVerified:false},{board:"Arduino Pro Micro"}])check(!V.blankStartMatches(blankProof,{...blankContext,...change}),"stale or foreign blank proof rejected");
 // Real 10 kOhm board: valid raw ADC, current below 240 uA.
 const fieldTen=[[0,-9843],[4,-7284],[5,-10955],[7,-14560]].map(([i,adc])=>({...unknownProfiles[i],status:"OK",median:adc,spread:3,samples:Array.from({length:6},()=>({adc}))}));
 const fieldTenResult=V.matrixResult(AReal,fieldTen);
 check(!fieldTenResult.measurement&&fieldTenResult.diagnosticEstimate.profileCount===3,"10k field trace diagnostic only");
 check(Math.abs(fieldTenResult.diagnosticEstimate.resistanceOhm-10287.345)<1&&Math.abs(fieldTenResult.diagnosticEstimate.current-.233296)<.00001,"10k field estimate");
 check(fieldTenResult.diagnosticEstimate.minCurrent===.24&&fieldTenResult.diagnosticEstimate.disagreement<.2,"actual below-limit reason and consistency");
 check(fieldTenResult.raw.length===4&&fieldTenResult.raw[0].muxOK===false&&fieldTenResult.raw[1].muxOK===true&&!fieldTenResult.raw[1].currentOK,"individual validity");
 check(!V.matrixEstimate(AReal,fieldTen[1])&&!!V.matrixEstimate(AReal,fieldTen[1],{diagnostic:true}),"normal validity unchanged");
 check(!V.matrixResult(AReal,[{...fieldTen[1],status:"instabil"}]).diagnosticEstimate,"unstable diagnostic rejected");
 check(!V.matrixResult(AReal,[fieldTen[1],{...fieldTen[2],median:-12000,samples:Array.from({length:6},()=>({adc:-12000}))}]).diagnosticEstimate,"contradictory raw values rejected");
 // I2C read capability is deliberately independent of NVM program capability.
 check(V.transportAccess({adapter:"bridge",iface:"i2c",genericRam:true,i2cCrc:true}).bench,"DIY I2C RAM/CRC supports V2");
 check(!V.transportAccess({adapter:"bridge",iface:"i2c",genericRam:false,i2cCrc:true}).read,"unsupported DIY transport blocked");
 check(!V.transportAccess({adapter:"bridge",iface:"i2c",genericRam:true,i2cCrc:false}).read,"missing CRC transport blocked");
 const sspI2c=V.transportAccess({adapter:"ssp3",iface:"i2c",spiI2c:0x6c01});
 check(sspI2c.read&&!sspI2c.bench,"SSP3 plain I2C read only");
 check(!V.transportAccess({adapter:"ssp3",iface:"i2c",spiI2c:0xec01}).read,"SSP3 CRC mode blocked");
 check(!V.transportAccess({adapter:"ssp3",iface:"i2c"}).read,"unknown SSP3 CRC mode blocked");
 const i2cProof={port,session,uid,direct:true},i2cContext={port,session,uid,adapter:"bridge",iface:"i2c",power:true,chip:true,genericRam:true,i2cCrc:true};
 check(V.i2cRamStartMatches(i2cProof,i2cContext),"direct I2C same UID start");
 check(!V.i2cRamStartMatches({...i2cProof,direct:false},i2cContext),"I2C RAM recovery not direct proof");
 for(const change of [{uid:"other"},{port:{}},{session:3},{power:false},{genericRam:false},{i2cCrc:false},{iface:"plc"}])check(!V.i2cRamStartMatches(i2cProof,{...i2cContext,...change}),"I2C stale proof blocked");
 const directReply="# I2C ACCESS ADDR=6D RAM_ENABLE=0 COLD_START=1\r\n:\r\n";
 check(V.i2cStartReport(directReply).direct,"direct I2C firmware proof");
 check(!V.i2cStartReport("# I2C ACCESS ADDR=6D RAM_ENABLE=1 COLD_START=0").direct,"I2C RAM fallback not cold proof");
 check(!V.i2cStartReport("# I2C ACCESS ADDR=6D RAM_ENABLE=0 COLD_START=0").direct,"I2C UID proof failed");
 check(!V.i2cStartReport("# I2C ACCESS ADDR=6D RAM_ENABLE=0").direct,"old firmware no explicit proof");
 check(!V.i2cStartReport(directReply+directReply).direct,"ambiguous I2C responses");
 check(!V.i2cStartReport("# I2C ACCESS ADDR=6C RAM_ENABLE=0 COLD_START=1").direct,"non-CRC address rejected");
 check(!V.i2cStartReport("!BRIDGE I2C_SENSOR_NOT_FOUND").direct,"I2C no sensor");
 const oldFirmware={board:"ESP32-C3 SuperMini",versionReply:"# ESP32-C3 SuperMini ELMOS PLC/I2C bridge v0.14\r\n:",i2cNvm:false,genericRam:true,i2cCrc:true};
 check(V.legacyI2cStartSupported(oldFirmware),"original v0.14 recognized");
 for(const change of [{i2cNvm:true},{versionReply:oldFirmware.versionReply.replace("0.14","0.16")},{versionReply:""},{genericRam:false},{i2cCrc:false},{board:"Arduino Pro Micro"}])check(!V.legacyI2cStartSupported({...oldFirmware,...change}),"legacy route restricted to inspected version and caps");
 const oldReply="# I2C ACCESS ADDR=6D RAM_ENABLE=0\r\n:\r\n";
 check(V.legacyI2cStartReport(oldReply).direct&&!V.i2cStartReport(oldReply).direct,"legacy host proof separate from firmware cold proof");
 for(const reply of [oldReply.replace("ENABLE=0","ENABLE=1"),oldReply.replace("6D","6C"),oldReply+oldReply,directReply,"!BRIDGE I2C_COMMAND_OR_ACCESS_REQUIRED",""])check(!V.legacyI2cStartReport(reply).direct,"invalid legacy reply rejected");
 // Single measurement summary: field traces and original ADC_S sample.
 const recTen=V.recommendRpga(AReal,fieldTen,8);
 check(recTen.best&&recTen.best.code>=10&&recTen.applied===false,"10k recommendation never applies a supply switch");
 const fieldTwelve=[{...unknownProfiles[0],status:"OK",median:-11380,spread:2,samples:Array.from({length:6},()=>({adc:-11380}))}];
 const recTwelve=V.recommendRpga(AReal,fieldTwelve,8);
 check(recTwelve.best&&recTwelve.best.g2===3&&recTwelve.best.currentOK&&!recTwelve.applied,"12k current interval candidate");
 check(!V.recommendRpga(AReal,[],8),"no recommendation without raw data");
 const pressure=V.pressureSummary([100,101,100,102,99],blank,0x0800,{26:0xc80});
 check(pressure.adc===100&&pressure.spread===3&&pressure.stable&&pressure.profile[28]===0x0800,"live pressure median and original RAM AFE");
 check(!V.pressureSummary([32767,32767,32767,32767,32767],blank,0x0800,{26:0xc80}).stable,"pressure saturation");
 check(V.pressureSummary([1,2],blank,0x0800,{26:0xc80}).adc===null,"no short pressure sample");
 const recon=require("../nvm-reconstruction.js"),signalWords=blank.slice();
 signalWords[24]=18643;signalWords[25]=10910;signalWords[26]=1042;signalWords[28]=0x0800;signalWords[27]=0xc80;
 check(Math.abs(recon.bridgeSignal(signalWords,100)-100/32768*1000/(.78125*2*2.4*3.5))<1e-12,"same datasheet pressure inversion");
 signalWords[24]=0;check(recon.bridgeSignal(signalWords,100)===null,"unknown ADC filter must not invent mV/V");
 const ident={uid:"suite",port:"p",session:1},suiteCalls=[];
 const suiteFake=async(measure,progress,options)=>{suiteCalls.push({measure,options});progress("test");return {uid:"suite",restored:true,words:[1],diagnostic:{factoryTrimMatches:true,originalRam:[2],status:0,diag:0,...(measure?{matrixRows:[],benchError:"test stop"}:{})}};};
 const suite=await V.diagnosticSuite(suiteFake,AReal,{identity:()=>ident});
 check(suiteCalls.length===3&&suiteCalls[0].measure===false&&suiteCalls[1].options.pressureIsolation===false&&suiteCalls[2].measure===false&&suite.stages.some(x=>x.id==="matrix-polarity"&&x.status==="skipped")&&suite.finalCheck.nvmIdentical&&suite.status==="partial","suite abort stops later active phase, exports final read");
 const okCalls=[];let activeRun=false;
 const okSuite=await V.diagnosticSuite(async(measure,progress,options)=>{check(!activeRun,"suite serial only");activeRun=true;okCalls.push(options);await Promise.resolve();activeRun=false;return {uid:"suite",restored:true,words:[1],diagnostic:{factoryTrimMatches:true,originalRam:[2],status:0,diag:0,...(measure?{originalCode:8,afe0:0xc80,matrixRows:fieldRows,matrixSummary:fieldResult}: {})}};},AReal,{identity:()=>ident});
 check(okCalls.length===4&&okCalls[1].pressureIsolation===false&&okCalls[2].pressureIsolation===true&&okCalls.every(x=>x.expectedOhm==null)&&okSuite.stages.some(x=>x.nominalComparison?.absoluteVerified===false)&&okSuite.status==="completed","suite serial all eligible, reference comparison, no RPGA2 switch");
 const all29=V.matrixProfiles(AReal,0xc80,0x1154,0x1216,null,false,true);
 check(all29.length===32&&new Set(all29.filter(x=>x.code===8).map(x=>x.profile[30])).size===16&&all29.every(x=>(x.profile[26]&~0x10)===0xc80),"Beta 29 all TPGA pairs, never RPGA2/SVDD");
 const z29=V.afeDiagnosticProfiles(orig25,unity25,7726,true);
 const zeros29=z29.filter(x=>x.id.startsWith("internal-zero-"));
 check(zeros29.length===17&&zeros29.every(x=>x.profile[28]===0x2800&&x.profile[26]===0xc80&&x.profile[4]===0x121a)&&new Set(zeros29.map(x=>x.profile[30])).size===16,"Beta 29 documented internal zero, all temperature gain pairs");
 check(z29.some(x=>x.profile[28]===0x4800)&&z29.some(x=>x.profile[28]===0x8800)&&!V.afeDiagnosticProfiles({...orig25,28:0x801},unity25,7726,true).length,"Beta 29 exact extra words and minimum pressure profile only");
 const sweep29=V.fullModelSweep(AReal,0xc80,11160,.6101);
 check(sweep29.settings.length===48&&sweep29.settings.every(x=>x.gains.length===16)&&sweep29.settings.filter(x=>x.hardwarePolicy.startsWith("Nur")).length===2,"Beta 29 complete read-only model coverage");
 check(!V.matrixGainAllowed({g1:3,g2:5},{status:"OK",median:8687,samples:[{adc:8687}]}),"unsafe high gain denied");
 check(V.matrixEvidence(AReal,[{...fieldRows[0],profile:{...fieldRows[0].profile,30:0x1142}}],{g01:0xd5fc,g2off:0x2a00}).profileEvidence[0].factoryCorrectionApplicable===false,"non-factory gain not compensated");
 check(okCalls[1].exhaustive&&okCalls[2].exhaustive,"combined suite selects exhaustive mode");
 // End-to-end blank-start fixture uses the exact documented RAM differences.
 const e2e29=async({badZero=false,supplyFault=false,fast=false}={})=>{
  const fixture=blank.slice();fixture[24]=0x48a0;fixture[25]=0x2e56;fixture[26]=0x04b4;fixture[15]=realCal.crc8(fixture)<<8;fixture[63]=realCal.crc16(fixture);
  const mem=new Map(V.map.map(([a,i])=>[a,fixture[i]]));for(const [a,v] of differences)mem.set(a,v);
  const initial=[...mem];let idle=false,auth=null,latched=false,zeroWrites=0;
  const temp=()=>{const w=mem.get(30),g1=[1,1.5,2,3][(w>>2)&3],g2=[1,2,3,5][(w>>4)&3];return (w&3)===2?Math.round(8687*g1*g2):2600;};
  const status=()=>{if(supplyFault&&!idle&&mem.get(28)===0x2800)latched=true;return (idle?1:6)|(latched?0x80:0);};
  const io={uid:async()=>"uid",nvm:async a=>fixture[a/2],read:async a=>a===0x36||a===0x32?status():a===0x34?0:a===0x26?2600:mem.get(a)??0,grant:async()=>{},
   authorize:async(o,p)=>{check([4,26,30,...(fast?[]:[28])].every(a=>mem.get(a)===o[a]),"only original profile before authorization");check((p[26]&~0x10)===0xc80&&p[4]===0x121a,"no power or ADC disable");auth={o,p};},
   write:async(a,w)=>{if(a===0x22){idle=w===0x7bba;return;}check(idle&&[auth.o[a],auth.p[a]].includes(w),"exact profile idle write");if(a===28&&w===0x2800)zeroWrites++;mem.set(a,w);},
   fresh:async()=>temp(),freshEvidence:async()=>({value:temp(),status:6}),freshPressure:async()=>{const w=mem.get(28),g1=[3.5,6,8.5,11][w&3],g2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10][Math.min(8,(w>>7)&15)],o=(w>>2)&31,off=o&16?-(o&15):o;return Math.round(((w&0x2000?(badZero?1000:3):7726)*g1/3.5+off*3000)*g2/2*(w&0xd000?-1:1));},pause:async()=>{},restart:async()=>{throw Error("unexpected restart");},unconfirmed:async()=>{}};
  const r=await V.analyze(io,realCal,AReal,{measure:true,readOnly:true,iface:"plc",allowRestart:true,bench:true,matrix:true,afeDiagnostic:!fast,exhaustive:!fast,fastComparison:fast});
  check(r.restored&&JSON.stringify([...mem])===JSON.stringify(initial),"full diagnostic restores all RAM words");
  return {r,zeroWrites};
 };
 const eok=await e2e29();
 check(eok.r.diagnostic.matrixRows.length===1&&eok.r.diagnostic.afeDiagnostic.internalZero.zeroSignalConfirmed&&eok.zeroWrites>2&&eok.r.diagnostic.afeDiagnostic.internalZero.rows.some(x=>x.status.includes("Gain-Reserve")),"actual internal zero sequence with adaptive skips");
 const eBad=await e2e29({badZero:true});
 check(!eBad.r.diagnostic.afeDiagnostic.internalZero.zeroSignalConfirmed&&eBad.zeroWrites===2,"nonzero pressure result blocks all elevated internal-zero gains");
 const eFault=await e2e29({supplyFault:true});
 check(eFault.r.diagnostic.firstFault.bridgeSupplyEvent&&eFault.zeroWrites===1&&eFault.r.diagnostic.finalStatus&0x80,"internal-zero supply fault abort and restore");
 check(eok.r.diagnostic.afeDiagnostic.rows[1].id==="internal-zero-0-0","Beta 30 internal zero prioritized before offset and inversion");
  const sweep31=V.pressureSweepProfiles();
 check(sweep31.length===102&&new Set(sweep31.map(v=>v.word)).size===102,"all 70 extra canonical pressure gain and 32 offset words");
 check(sweep31[0].word===0x0980&&sweep31[1].word===0x2980,"2.86 first with signal and zero");
 const b31={status:"OK",adcS:7726,spreadS:2},f31=[0x48a0,0x2e56,0x04b4];
 check(V.pressureSweepGuard(sweep31[0],b31,f31,[2.2,2.6]).allowed&&!V.pressureSweepGuard(sweep31[0],b31,[0,0,0],[2.2,2.6]).allowed,"2.86 allowed only with confirmed filter");
 check(!V.pressureSweepGuard(sweep31.find(x=>x.word===0x0c00),b31,f31,[2.2,2.6]).allowed,"unsafe pressure gain skipped");
 check(eok.r.diagnostic.afeDiagnostic.pressureSweep.factor286.length===2&&eok.r.diagnostic.afeDiagnostic.pressureSweep.factor286.every(x=>x.status==="OK"),"2.86 measured both modes");
 check(eok.r.diagnostic.afeDiagnostic.pressureSweep.rows.some(x=>x.status.startsWith("übersprungen")),"unsafe profiles logged");
 check(eBad.r.diagnostic.afeDiagnostic.pressureSweep.rows.filter(x=>x.zero).every(x=>x.status.startsWith("übersprungen")),"invalid zero blocks additional zero sweep");
  const c32={26:0xd30,28:0x1c4b,30:0x1154,4:0x13d6},u32={26:0xd30,28:0x1c4b,30:0x1142,4:0x13da},fw32=[0x59a3,0x319a,0x1f4];
 const z32=V.calibratedZeroProfiles(c32,u32,1000,fw32);
 check(z32.length===54&&z32.some(x=>x.word===0x2980)&&z32.every(x=>x.word===0x1c4b||(x.word&0x2000)!==0),"calibrated field profile permits only internal-zero changes and original controls");
 check(!V.calibratedZeroProfiles(c32,u32,1000,[0,0,0]).length&&!V.calibratedZeroProfiles({...c32,28:0x1c4a},u32,1000,fw32).length,"unknown profile or filter never changes pressure AFE");
 check(V.pressureFilterGain(fw32)===.953854&&okSuite.reference.ohm===null&&okSuite.stages.filter(x=>x.nominalComparison).every(x=>x.nominalComparison.deviationPercent===null),"reference scoped to correct UID; 190 Hz filter");
 const fixture32=[14842,395,64976,57344,1,2307,61688,64488,1024,1,1,54013,10752,4035,683,62976,5078,27648,49152,2079,15,1,2176,132,22947,12698,500,3376,7243,4436,5,63092,32767,65437,8423,1,0,0,0,30305,0,0,0,0,0,0,0,0,0,0,0,58853,32907,0,0,0,0,0,3579,39324,26212,2688,32640,5856];
 const mem32=new Map(V.map.map(([a,i])=>[a,fixture32[i]]));mem32.set(6,0x6c04);mem32.set(10,2463);let idle32=false,auth32=null;const init32=[...mem32];
 const adc32=()=>{const w=mem32.get(30),g1=[1,1.5,2,3][(w>>2)&3],g2=[1,2,3,5][(w>>4)&3];return (w&3)===2?Math.round(((mem32.get(26)>>4)&1?-.20:-.28)*32768*g1*g2):2600;};
 const io32={uid:async()=>"0020018B39FA",nvm:async a=>fixture32[a/2],read:async a=>a===0x36||a===0x32?(idle32?1:6):a===0x34?0:a===0x26?2600:mem32.get(a)??0,grant:async()=>{},authorize:async(o,p)=>{check([4,26,28,30].every(a=>mem32.get(a)===o[a]),"field original before authorization");auth32={o,p};},write:async(a,w)=>{if(a===0x22){idle32=w===0x7bba;return;}check(idle32&&[auth32.o[a],auth32.p[a]].includes(w),"field exact idle write");mem32.set(a,w);},fresh:async()=>adc32(),freshEvidence:async()=>({value:adc32(),status:6}),freshPressure:async()=>mem32.get(28)===0x1c4b?1000:3,pause:async()=>{},restart:async()=>{throw Error("unexpected restart");},unconfirmed:async()=>{}};
 const e32=await V.analyze(io32,realCal,AReal,{measure:true,readOnly:true,iface:"plc",allowRestart:true,bench:true,matrix:true,afeDiagnostic:true,exhaustive:true});
 check(e32.restored&&e32.diagnostic.matrixRows?.length===2&&e32.diagnostic.matrixRows[0].code===2&&JSON.stringify([...mem32])===JSON.stringify(init32),"calibrated field fixture reaches active test and restores: "+e32.notice);
  const events33=[];let reads33=0,ident33=0;
 const options33={guard:async()=>{},pause:async()=>{},identityCheck:async()=>{ident33++;},events:events33};
 check(await V.diagnosticStatusRead(async()=>{if(++reads33===1)throw Error("ESP32 antwortet nicht auf PLC 026D3605.");return 0xc01e;},0x36,options33)===0xc01e&&reads33===2&&ident33===1&&events33[0].result==="recovered","single STATUS timeout recovers after UID");
 let failed33=false;reads33=0;try{await V.diagnosticStatusRead(async()=>{reads33++;throw Error("ESP32 antwortet nicht auf PLC 026D3605.");},0x36,options33);}catch(e){failed33=true;}
 check(failed33&&reads33===2&&events33.at(-1).result==="failed","persistent failure propagates");
 reads33=0;failed33=false;try{await V.diagnosticStatusRead(async()=>{reads33++;throw Error("ESP32 antwortet nicht auf PLC ADC.");},0x28,options33);}catch(e){failed33=true;}
 check(failed33&&reads33===1,"ADC never retried");
 reads33=0;failed33=false;try{await V.diagnosticStatusRead(async()=>{reads33++;throw Error("CRC8-Prüfung fehlgeschlagen");},0x36,options33);}catch(e){failed33=true;}
 check(failed33&&reads33===1,"CRC error not retried");
 check(e32.diagnostic.benchSteps.some(x=>x.includes("ohne zusätzlichen Idle/Start")),"calibrated sensor original baseline skips initial Idle/Start");
  reads33=0;check(await V.diagnosticStatusRead(async()=>{if(++reads33===1)throw Error("ESP32 antwortet nicht auf PLC 026D3202.");return 0xc01e;},0x32,options33)===0xc01e&&reads33===2,"STATUS_SYNC read timeout recovers");
 const partial34={rows:[{id:"control-before",status:"OK",adcT:8713,adcS:7724,spreadT:2,i2u:1500,resistanceOhm:3930.56},{id:"pressure-sweep-signal-0-3",sweep:true,pga1:3.5,pga2:2.86,offsetStep:0,adcS:11037,adcT:8714,status:"OK",i2u:1500,resistanceOhm:3930.43},{id:"pressure-offset-zero--1",sweep:true,zero:true,status:"Abbruch"}],pressureSweep:{planned:102}};
 V.summarizeAfeRun(partial34,"002000FDF6F5",7724);
 check(partial34.partialEvidence.successfulRows===2&&!partial34.partialEvidence.complete&&partial34.pressureSweep.factor286.length===1&&partial34.pressureSweep.measured===1,"partial AFE summary survives timeout, no absolute validation");
 check(eFault.r.diagnostic.afeDiagnostic.partialEvidence.complete===false,"actual interrupted run preserves AFE summary");
  const row35={...fieldRows[0],code:8,g1:1,g2:1,median:8708,spread:4,status:"OK",profile:{26:0xc80,30:0x1142,4:0x121a},samples:[8714,8705,8709,8708,8706,8709].map(adc=>({adc}))};
 const h35=V.referenceConsistency(AReal,8,0,[row35],11160,10);
 check(h35.expectedUnityAdc<0&&h35.observedUnityAdc===8708&&h35.disjointMuxIntervals&&h35.requiredSupplyV>6.7&&h35.requiredSupplyV<6.9&&!h35.absoluteVerified,"physical contradiction without correction");
 check(V.referenceConsistency(AReal,8,0,[row35],null)===null,"no reference inference on other UID");
 const focusedCalls=[];const focus35=await V.diagnosticSuite(async(measure,progress,options)=>{focusedCalls.push({measure,options});return {uid:"002000FDF6F5",restored:true,words:[1],diagnostic:{factoryTrimMatches:true,originalRam:[2],status:0,diag:0,...(measure?{originalCode:8,afe0:0xc80,matrixRows:[row35],matrixSummary:V.matrixResult(AReal,[row35])}:{})}};},AReal,{identity:()=>({...ident,uid:"002000FDF6F5"})});
 check(focusedCalls.length===3&&focusedCalls[1].options.pressureIsolation===true&&focus35.stages.some(x=>x.id==="afe-offset-pga"&&x.status==="skipped")&&focus35.finalCheck.ramIdentical&&focus35.status==="completed","known UID focuses on current path and preserves final checks");
  const rows36=[row35,{...row35,g1:2,median:17416,profile:{...row35.profile,30:0x114a},samples:row35.samples.map(x=>({adc:x.adc*2}))}].map(x=>({...x,actualStart:x.profile,actualEnd:x.profile,samples:x.samples.map(y=>({...y,freshStatus:4}))}));
 const c36=[];const out36=await V.diagnosticSuite(async(measure,progress,options)=>{c36.push({measure,options});return {uid:"other",restored:true,words:[1],diagnostic:{factoryTrimMatches:true,originalRam:[2],status:0,diag:0,...(measure?{originalCode:8,afe0:0xc80,finalStatus:0,matrixRows:rows36,matrixSummary:V.matrixResult(AReal,rows36)}:{})}};},AReal,{identity:()=>({...ident,uid:"other"}),comparisonMode:true,comparisonReferenceOhm:11160,declaredVdd:3.3});
 const exp36=out36.experimentalComparison;
 check(c36.length===3&&c36[1].options.expectedOhm===null&&!c36[1].options.afeDiagnostic&&!c36[1].options.pressureIsolation&&exp36.available&&exp36.factor===2.83&&Math.abs(exp36.experimentalOhm-exp36.rawOhm*2.83)<1e-8&&!exp36.absoluteVerified&&!exp36.usedForHardware&&out36.declaredVdd.volts===3.3,"comparison is separate, optional reference never passed to hardware");
 check(!V.experimentalComparison({...out36,finalCheck:{...out36.finalCheck,ramIdentical:false}}).available,"restore failure blocks experimental value");
 check(!V.experimentalComparison({...out36,finalCheck:{...out36.finalCheck,finalStatus:128}}).available,"supply fault blocks experimental value");
  const engine37=require("../nvm-reconstruction.js");
 const unknown37=V.reconstructBridge({restored:true,words:blank,uid:"uid"},engine37);
 check(!unknown37.ok,"unprogrammed bridge cannot invent span or TK");
 const calls37=[];const r37=await V.diagnosticSuite(async(measure,progress,options)=>{calls37.push(measure?"measure":"read");return {uid:"other",restored:true,words:[1],diagnostic:{factoryTrimMatches:true,originalRam:[2],status:0,diag:0,...(measure?{originalCode:8,afe0:0xc80,finalStatus:0,matrixRows:rows36,matrixSummary:V.matrixResult(AReal,rows36)}:{})}};},AReal,{identity:()=>({...ident,uid:"other"}),comparisonMode:true,reconstruct:()=>{calls37.push("calculate");return {ok:false,error:"Kein Abgleich"};},onReconstruction:()=>calls37.push("show")});
 check(calls37.join(",")==="read,calculate,show,measure,read"&&r37.experimentalComparison.available&&r37.finalCheck.ramIdentical&&r37.bridgeReconstruction.ok===false,"calculate first, then measure, then restore verification; missing calibration independent of resistance");
  const engine38=require("../nvm-reconstruction.js");
 const unknown38=engine38.calculate(blank,{pmin:0,pmax:100,pressureUnit:"%",limit:25000});
 check(unknown38.tk0PercentFsoPerK===null&&unknown38.tkePpmPerK===null,"unavailable TK values stay null");
  const short39=await e2e29({fast:true});
 const d39=short39.r.diagnostic;
 check(d39.fastComparison.earlyStop&&d39.fastComparison.executed===2&&d39.fastComparison.skippedAfterSuccess===6&&d39.matrixRows.filter(x=>x.status==="OK").length===2&&d39.restoreSamples.length===2&&d39.finalRam&&d39.finalNvm,"fast hardware sequence two profiles and full restore");
 check(V.fastComparisonReady(AReal,rows36)&&!V.fastComparisonReady(AReal,rows36.slice(0,1)),"two valid profiles required");
 check(!V.fastComparisonReady(AReal,[rows36[0],{...rows36[1],samples:rows36[1].samples.map(x=>({...x,freshStatus:0}))}]),"missing freshness prohibits early stop");
 check(!V.fastComparisonReady(AReal,[rows36[0],{...rows36[1],median:20000,samples:rows36[1].samples.map(x=>({...x,adc:20000}))}]),"disagreement prohibits early stop");
 check(c36[1].options.fastComparison===true,"short mode routed to adaptive measurement");
 const i2c40=[63451,265,2786,59136,3,65534,12327,7684,30721,31680,1022,54782,10752,4035,692,8704,4822,31749,61440,2463,4111,1,2176,0,22947,12698,500,3200,7171,4436,0,65387,4096,55824,18432,19361,0,0,0,18665,0,0,0,0,0,0,0,0,0,0,0,58748,0,0,0,0,0,0,0,0,0,0,0,28305],pre40={restored:true,words:i2c40,uid:"00200109F7DB"};
 const calc40=V.reconstructBridge(pre40,engine38);
 check(calc40.ok&&calc40.hasPhysical&&calc40.referenceAssumed&&Math.abs(calc40.rows[0].span+2.36397927)<1e-5&&calc40.tk0PercentFsoPerK===null&&calc40.tkePpmPerK===null,"I2C field NVM: assumed DSP target; no invented TK");
 const local40=V.reconstructBridge(pre40,engine38,{readLocal:key=>key.startsWith("elmos-dsp-display-by-uid")?JSON.stringify({uid:pre40.uid,crc:i2c40[63],nvmWords:i2c40,limit:24000}):null});
 check(local40.ok&&!local40.referenceAssumed&&local40.settings.limit===24000,"saved target preferred");
 const field40={...rows36[0],median:-11386,spread:2,samples:[-11386,-11387,-11386,-11386,-11387,-11385].map(adc=>({adc,freshStatus:4}))};
 const raw40=await V.diagnosticSuite(async measure=>({uid:pre40.uid,restored:true,words:i2c40,diagnostic:{factoryTrimMatches:true,originalRam:[2],status:0,diag:0,...(measure?{originalCode:8,afe0:0xc80,finalStatus:0,matrixRows:[field40],matrixSummary:V.matrixResult(AReal,[field40])}:{})}}),AReal,{identity:()=>({...ident,uid:pre40.uid}),comparisonMode:true});
 check(!raw40.experimentalComparison.available&&Math.abs(raw40.diagnosticResistance.ohm-11899.77)<.1&&!raw40.diagnosticResistance.absoluteVerified&&!raw40.diagnosticResistance.withinRecommended,"field raw estimate available");
 check(V.diagnosticResistance({...raw40,finalCheck:{...raw40.finalCheck,ramIdentical:false}})===null,"restore failure blocks fallback");
 check(V.diagnosticResistance({...raw40,finalCheck:{...raw40.finalCheck,finalStatus:128}})===null,"fault blocks fallback");
 const default41=V.reconstructBridge(pre40,engine38,{digitalRange:{...V.DEFAULT_DIGITAL_RANGE,preferSaved:true}});
 check(default41.ok&&default41.hasPhysical&&default41.settings.dspMin===-26214&&default41.settings.dspMax===26214&&default41.referenceAssumed,"digital 10-90 default");
 const asym41=V.reconstructBridge(pre40,engine38,{digitalRange:{min:-20000,max:24000,preferSaved:false}});
 check(asym41.ok&&asym41.hasPhysical&&asym41.settings.dspMin===-20000&&asym41.settings.dspMax===24000&&asym41.rows[0].endpoints[0].dsp===-20000/32768&&asym41.rows[0].endpoints[1].dsp===24000/32768,"asymmetric signed endpoints");
 check(!V.reconstructBridge(pre40,engine38,{digitalRange:{min:3,max:2}}).ok&&!V.validDigitalRange(-32769,32767)&&!V.validDigitalRange(NaN,100),"invalid ranges rejected");
 const read41=key=>key.startsWith("elmos-dsp-display-by-uid")?JSON.stringify({uid:pre40.uid,crc:i2c40[63],nvmWords:i2c40,limit:24000}):null;
 const saved41=V.reconstructBridge(pre40,engine38,{readLocal:read41,digitalRange:{...V.DEFAULT_DIGITAL_RANGE,preferSaved:true}});
 check(saved41.ok&&!saved41.referenceAssumed&&saved41.settings.dspMax===24000,"verified stored target preferred");
 const override41=V.reconstructBridge(pre40,engine38,{readLocal:read41,digitalRange:{min:0,max:20000,preferSaved:false}});
 check(override41.ok&&override41.referenceAssumed&&override41.settings.dspMin===0&&override41.settings.dspMax===20000,"explicit positive range overrides saved");
 const pct42=V.digitalRangePercent(-26214,26214);
 check(Math.abs(pct42.min-10)<.002&&Math.abs(pct42.max-90)<.002&&Math.abs(pct42.span-80)<.002,"standard endpoint and span percentages");
 const full42=V.digitalRangePercent(-32768,32767);
 check(full42.min===0&&full42.max===100&&full42.span===100,"full signed range");
 const half42=V.digitalRangePercent(0,32767);
 check(Math.abs(half42.min-50)<.002&&half42.max===100&&Math.abs(half42.span-50)<.002,"asymmetric percentage range");
 check(V.digitalRangePercent(1,1)===null&&V.digitalRangePercent(NaN,2)===null,"invalid percentages");
 check(Math.abs(default41.dspRangePercent.span-80)<.002&&Math.abs(saved41.dspRangePercent.span-48000/65535*100)<.001,"actual reconstruction range exported");
 const store43=new Map(),read43=k=>store43.get(k),write43=(k,v)=>store43.set(k,v);
 check(engine38.saveDigitalRange(i2c40,pre40.uid,-20000,24000,write43),"persist UID/CRC-bound range");
 const shared43=engine38.resolveDigitalRange(i2c40,pre40.uid,read43,25000);
 check(shared43.min===-20000&&shared43.max===24000&&shared43.kind==="i2c-manual","manual range overrides saved symmetric target");
 check(engine38.digitalPressurePercent(-20000,shared43.min,shared43.max)===0&&engine38.digitalPressurePercent(24000,shared43.min,shared43.max)===100&&engine38.digitalPressurePercent(2000,shared43.min,shared43.max)===50,"live percent uses actual endpoints");
 const old43=i2c40.slice();old43[34]^=1;
 check(engine38.readDigitalRange(old43,pre40.uid,read43)===null&&engine38.readDigitalRange(i2c40,"00200109F7DA",read43)===null,"no range reuse across NVM or UID");
 check(engine38.resolveDigitalRange(null,null,read43,null).min===-26214&&engine38.resolveDigitalRange(i2c40,pre40.uid,()=>null,24000).max===24000,"default and profile fallback");
 const v43=V.reconstructBridge(pre40,engine38,{readLocal:read43,digitalRange:{...V.DEFAULT_DIGITAL_RANGE,preferSaved:true}});
 const n43=engine38.calculate(i2c40,{dspMin:shared43.min,dspMax:shared43.max,pmin:0,pmax:100,pressureUnit:"%"});
 check(v43.ok&&n43.ok&&v43.settings.dspMin===shared43.min&&v43.settings.dspMax===shared43.max&&Math.abs(v43.rows[0].span-n43.rows[0].span)<1e-9,"V2 and normal calculation use same endpoints");
 const view44=V.resultOverview({...raw40,bridgeReconstruction:v43});
 check(view44.bridge.length===4&&view44.bridge.map(x=>x[0]).join(",")==="Nullpunkt,Signalhub,TK0,TKE","compact four bridge metrics");
 check(view44.resistance[0]==="Brückenwiderstand"&&Math.abs(view44.resistance[1]-11.89977)<.001&&view44.resistanceWarning.includes("eingeschränkt"),"raw resistance warning preserved");
 check(raw40.diagnosticResistance.empiricalFallback.factor===0.95916&&Math.abs(raw40.diagnosticResistance.empiricalFallback.correctedOhm-raw40.diagnosticResistance.ohm*0.95916)<1e-8&&!raw40.diagnosticResistance.empiricalFallback.absoluteVerified&&!raw40.diagnosticResistance.empiricalFallback.usedForHardware,"separate fallback factor; raw estimate unchanged");
 check(Math.abs(10332*raw40.diagnosticResistance.empiricalFallback.factor-9910)<0.1,"field raw reference 9.910 kOhm");
 check(view44.resistance[3].includes("ausserhalb")&&view44.resistance[3].includes("Rohschätzung"),"uncorrected estimate retains range warning");
 const corrected44=V.resultOverview(out36);
 check(corrected44.resistance[1]===out36.diagnosticResistance.ohm/1000&&!corrected44.resistanceWarning,"historical empirical comparison not displayed as resistance");
 check(V.resultOverview({}).resistance[1]===null,"missing estimate remains missing");
 // Beta 46: reproduce the factory-blank field NVM and input flags from UID 002001004044.
 const fixture46=[16452,256,991,57088,3,513,62971,59889,31,30720,31648,55284,10752,4019,667,47616,4628,27654,24576,2463,4111,0,2176,0,18592,11862,1204,3200,0,4436,1,0,4096,...Array(18).fill(0),3917,48270,64596,...Array(9).fill(0),27965];
 check(realCal.uncalibratedPressureBlank(fixture46),"field NVM recognized as CRC-verified pressure blank");
 const d46={diag:0x0c3b,pressureBlank:true};
 check(V.impedanceDiagPolicy(d46,true).allowed&&V.impedanceDiagPolicy(d46,true).baselinePins===0x2a,"existing factory input flags isolated");
 check(!V.impedanceDiagPolicy({...d46,pressureBlank:false},true).allowed&&!V.impedanceDiagPolicy(d46,false).allowed,"no relaxed guard outside factory current path");
 check(!V.impedanceDiagPolicy({...d46,diag:0x8c3b},true).allowed&&!V.impedanceDiagPolicy({...d46,diag:0x4c3b},true).allowed,"supply and NVM faults remain blocking");
 check(V.impedanceDiagFault(0x00aa,0x2a)&&!V.impedanceDiagFault(0x0c3b,0x2a),"new filtered input faults abort");
 const make46=()=>{
  const mem=new Map(V.map.map(([a,i])=>[a,fixture46[i]]));mem.set(4,4630);mem.set(6,27653);mem.set(14,1);mem.set(28,2048);
  const initial=[...mem];let idle=false,auth=null,writes=[];
  const adc=()=>{const w=mem.get(30),g1=[1,1.5,2,3][(w>>2)&3],g2=[1,2,3,5][(w>>4)&3];return (w&3)===2?Math.round(0.1*32768*g1*g2):2000;};
  return {initial,mem,writes,io:{uid:async()=>"002001004044",nvm:async a=>fixture46[a/2],read:async a=>a===0x36||a===0x32?(idle?1:0xc11e):a===0x34?0x0c3b:a===0x26?2000:mem.get(a)??0,grant:async()=>{},authorize:async(o,p)=>{check([4,26,30].every(a=>mem.get(a)===o[a])&&p[26]===3200,"factory blank RPGA and SVDD preserved");auth={o,p};},write:async(a,w)=>{writes.push([a,w]);if(a===0x22){idle=w===0x7bba;return;}check(idle&&[auth.o[a],auth.p[a]].includes(w),"factory blank authorized RAM only");mem.set(a,w);},fresh:async()=>adc(),freshEvidence:async()=>({value:adc(),status:4}),pause:async()=>{},restart:async()=>{throw Error("unexpected restart");},unconfirmed:async()=>{}}};
 };
 const f46=make46(),calls46=[];
 const report46=await V.diagnosticSuite(async(measure,progress,options)=>{calls46.push(measure);return V.analyze(f46.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true});},AReal,{identity:()=>({...ident,uid:"002001004044"}),comparisonMode:true,impedanceOnly:true,reconstruct:()=>{throw Error("impedance-only must not reconstruct");}});
 check(calls46.join(",")==="false,true,false"&&report46.bridgeReconstruction===undefined,"standalone impedance does not call reconstruction");
 check(report46.status==="completed"&&report46.diagnosticResistance?.profileCount>=2&&report46.diagnosticResistance.pinWarnings===0x2a&&report46.diagnosticResistance.absoluteVerified===false,"factory blank yields diagnostic estimate: "+JSON.stringify(report46.finalCheck));
 check(report46.finalCheck.nvmIdentical&&report46.finalCheck.ramIdentical&&JSON.stringify([...f46.mem])===JSON.stringify(f46.initial)&&f46.writes.every(([a,w])=>[0x22,4,26,30].includes(a)&&(a!==26||w===3200)),"factory blank original RAM/NVM and supply preserved");
 // Beta 47: same real field NVM, fresh verified final snapshot, no pressure reads.
 const f47=make46(),calls47=[];let pressure47=0,reads47=0;
 f47.io.freshPressure=async()=>{pressure47++;return 0;};
 const oldNvm47=f47.io.nvm;f47.io.nvm=async a=>{reads47++;return oldNvm47(a);};
 const run47=async(measure,progress,options)=>{calls47.push(measure);return V.analyze(f47.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true});};
 const report47=await V.diagnosticSuite(run47,AReal,{identity:()=>({...ident,uid:"002001004044"}),comparisonMode:true,impedanceOnly:true,fastFinalize:true});
 const measured47=report47.stages.find(x=>x.id==="bridge-comparison").result.diagnostic;
 check(report47.status==="completed"&&report47.diagnosticResistance?.ohm===report46.diagnosticResistance?.ohm&&report47.diagnosticResistance.profileCount===report46.diagnosticResistance.profileCount,"optimized measurement preserves estimate and profile count");
 check(calls47.join(",")==="false,true"&&reads47===192&&pressure47===0&&measured47.matrixBaseline.length===1,"one full duplicate read eliminated, pressure samples omitted");
 check(report47.postflightSource==="fresh-matrix-final-readback"&&report47.finalCheck.nvmIdentical&&report47.finalCheck.ramIdentical&&report47.stages.at(-1).reused,"fresh postflight is recorded and verified");
 const before47=report47.stages[0].result,active47=report47.stages.find(x=>x.id==="bridge-comparison").result;
 check(!!V.verifiedMatrixPostflight(before47,active47),"complete original and final evidence qualifies");
 for(const patch of [{finalStatus:128},{finalHw:0x8000},{finalHw:0x00aa},{finalNvm:fixture46.slice(1)},{finalRam:measured47.finalRam.slice(1)},{restoreError:"fault"},{finalHw:null}]){
  check(!V.verifiedMatrixPostflight(before47,{...active47,diagnostic:{...measured47,...patch}}),"incomplete or unsafe final evidence cannot be reused");
 }
 const f47b=make46(),calls47b=[];
 const report47b=await V.diagnosticSuite(async(measure,progress,options)=>{calls47b.push(measure);const q=await V.analyze(f47b.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true});if(measure)delete q.diagnostic.finalHw;return q;},AReal,{identity:()=>({...ident,uid:"002001004044"}),comparisonMode:true,impedanceOnly:true,fastFinalize:true});
 check(calls47b.join(",")==="false,true,false"&&report47b.postflightSource==="independent-readback"&&report47b.status==="completed","missing proof falls back to full postflight");
 // Beta 48: one exclusive preflight and fresh restoration read, no cached NVM.
 const f48=make46(),calls48=[];let reads48=0,pressure48=0;
 const oldNvm48=f48.io.nvm;f48.io.nvm=async a=>{reads48++;return oldNvm48(a);};
 f48.io.freshPressure=async()=>{pressure48++;return 0;};
 const run48=async(measure,progress,options)=>{calls48.push(measure);return V.analyze(f48.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true});};
 const report48=await V.diagnosticSuite(run48,AReal,{identity:()=>({...ident,uid:"002001004044",bridgeReady:true}),comparisonMode:true,impedanceOnly:true,fastFinalize:true,singlePass:true,optimized:true});
 check(report48.status==="completed"&&report48.diagnosticResistance?.ohm===report47.diagnosticResistance?.ohm&&report48.diagnosticResistance.profileCount===report47.diagnosticResistance.profileCount,"single-pass estimate unchanged: "+JSON.stringify(report48.finalCheck));
 check(calls48.join(",")==="true"&&reads48===128&&pressure48===0&&report48.preflightSource==="exclusive-measurement-snapshot"&&report48.postflightSource==="fresh-matrix-final-readback","two full NVM reads only");
 check(report48.finalCheck.nvmIdentical&&report48.finalCheck.ramIdentical&&JSON.stringify([...f48.mem])===JSON.stringify(f48.initial),"complete restoration with no cached snapshot");
 const f48b=make46();const oldRead48=f48b.io.read;f48b.io.read=async a=>a===0x34?0x8000:oldRead48(a);
 const bad48=await V.diagnosticSuite((measure,progress,options)=>V.analyze(f48b.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true}),AReal,{identity:()=>({...ident,uid:"002001004044",bridgeReady:true}),comparisonMode:true,impedanceOnly:true,fastFinalize:true,singlePass:true,optimized:true});
 check(bad48.status==="partial"&&!bad48.diagnosticResistance&&!f48b.writes.length,"live hardware fault before any profile changes");
 for(const scenario of ["transient","persistent","hardware"]){
  let acks=0;const record={samples:[]};
  const io={read:async a=>a===0x34?(scenario==="hardware"&&acks?0x8000:0):((acks===0||scenario==="persistent"||acks===1)?0x84:4),pause:async()=>{},acknowledgeSupplyEvent:async()=>{acks++;}};
  const ok=await V.qualifyOriginalSupply(io,async()=>{},record,0,true);
  check(scenario==="transient"?ok&&acks===2:!ok&&acks===(scenario==="hardware"?1:2),"bounded retry: "+scenario);
 }
 // Beta 49: actual field ADC medians from UID 002001004044, Beta 48.
 const field49=V.matrixProfiles(AReal,3200,4436,4630,null).filter(p=>p.g1===1&&p.g2===1).map((p,i)=>{
  const adc=i===0?-9871:-7341;
  return {...p,status:"OK",median:adc,spread:2,actualStart:{...p.profile},actualEnd:{...p.profile},samples:[adc+1,adc,adc-1,adc,adc+1,adc].map(value=>({adc:value,tc:2000,freshStatus:4}))};
 });
 check(field49.length===2&&!V.fastComparisonReady(AReal,field49)&&V.fastDiagnosticReady(AReal,field49),"field 10k diagnostic short stop");
 const summary49=V.matrixResult(AReal,field49,{diagnosticEarlyStop:true});
 check(!summary49.measurement&&summary49.diagnosticEstimate.profileCount===2&&!summary49.diagnosticEstimate.plausible&&Math.abs(summary49.diagnosticEstimate.resistanceOhm-10325.80513)<.1,"two field profiles remain diagnostic, no correction");
 check(!V.fastDiagnosticReady(AReal,field49.slice(0,1)),"single profile not enough");
 check(!V.fastDiagnosticReady(AReal,field49,{firstFault:{hw:0x8000}}),"fault disallows diagnostic stop");
 check(!V.fastDiagnosticReady(AReal,field49,{impedanceDiagPolicy:{baselinePins:2}}),"input warning disallows diagnostic short stop");
 check(!V.fastDiagnosticReady(AReal,[field49[0],{...field49[1],actualEnd:{...field49[1].actualEnd,30:0}}]),"mismatching readback blocks early stop");
 check(!V.fastDiagnosticReady(AReal,[field49[0],{...field49[1],samples:field49[1].samples.map(x=>({...x,freshStatus:0}))}]),"stale ADC blocks early stop");
 check(!V.fastDiagnosticReady(AReal,[field49[0],{...field49[1],median:-9000,samples:field49[1].samples.map(x=>({...x,adc:-9000}))}]),"inconsistent or deep out of range does not stop");
 const f49=make46();let pressure49=0,reads49=0;
 const read49=f49.io.read,nvm49=f49.io.nvm;
 f49.io.read=async a=>a===0x34?0x0c00:read49(a);
 f49.io.nvm=async a=>{reads49++;return nvm49(a);};
 f49.io.freshPressure=async()=>{pressure49++;return 0;};
 f49.io.freshEvidence=async()=>{const w=f49.mem.get(30),rpga=(f49.mem.get(26)>>4)&15,g1=[1,1.5,2,3][(w>>2)&3],g2=[1,2,3,5][(w>>4)&3];return {value:(w&3)===2?Math.round((rpga===8?-9871:-7341)*g1*g2):2000,status:4};};
 let auth49=null,idle49=false;
 f49.io.authorize=async(o,p)=>{check([4,26,30].every(a=>f49.mem.get(a)===o[a])&&(p[26]&~16)===3200,"same supply group and original profile");auth49={o,p};};
 const write49=f49.io.write;
 f49.io.write=async(a,w)=>{if(a===0x22){idle49=w===0x7bba;return write49(a,w);}check(idle49&&[auth49.o[a],auth49.p[a]].includes(w),"exact authorized RAM");f49.writes.push([a,w]);f49.mem.set(a,w);};
 f49.io.fresh=async()=>(await f49.io.freshEvidence()).value;
 const report49=await V.diagnosticSuite((measure,progress,options)=>V.analyze(f49.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true}),AReal,{identity:()=>({...ident,uid:"002001004044",bridgeReady:true}),comparisonMode:true,fastFinalize:true,singlePass:true,optimized:true,reconstruct:()=>({ok:false,error:"Kein Druckabgleich"})});
 const d49=report49.stages.find(x=>x.id==="bridge-comparison").result.diagnostic;
 check(report49.status==="completed"&&report49.diagnosticResistance?.withinRecommended===false&&report49.diagnosticResistance.profileCount===2&&d49.fastComparison.executed===2&&d49.fastComparison.stopReason==="consistent-diagnostic-current-outside-range","real field diagnostic cycle shortened: "+JSON.stringify(report49.finalCheck));
 check(reads49===128&&pressure49===0&&d49.matrixBaseline.length===1&&d49.fastComparison.pressureSamplesSkipped&&report49.finalCheck.nvmIdentical&&report49.finalCheck.ramIdentical,"blank combined mode skips unnecessary pressure, preserves full final proof");
 // Beta 50: reproduce the field PLC timeout during the snapshot.
 for(const kind of ["RAM","NVM"]){
  const f50=make46();let failures=0,retries=0;const read50=f50.io.read,nvm50=f50.io.nvm;
  f50.io.read=async a=>{if(kind==="RAM"&&a===0x76&&!failures++){throw Error("ESP32 antwortet nicht auf PLC 026D760C.");}return read50(a);};
  f50.io.nvm=async a=>{if(kind==="NVM"&&a===0x20&&!failures++){throw Error("ESP32 antwortet nicht auf PLC 026D760C.");}return nvm50(a);};
  f50.io.prepareSnapshotRetry=async k=>{check(k===kind&&!f50.writes.length,"snapshot only, before profile writes");retries++;};
  const out50=await V.diagnosticSuite((measure,progress,options)=>V.analyze(f50.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true}),AReal,{identity:()=>({...ident,uid:"002001004044",bridgeReady:true}),comparisonMode:true,impedanceOnly:true,fastFinalize:true,singlePass:true,optimized:true});
  const d50=out50.stages.find(x=>x.id==="bridge-comparison").result?.diagnostic;
  check(out50.status==="completed"&&retries===1&&d50.snapshotReadRecovery[0].result==="recovered"&&out50.finalCheck.nvmIdentical&&out50.finalCheck.ramIdentical,"recover once: "+kind+" "+JSON.stringify(out50.finalCheck));
 }
 const f50b=make46();let retries50b=0;const read50b=f50b.io.read;
 f50b.io.read=async a=>{if(a===0x76)throw Error("ESP32 antwortet nicht auf PLC 026D760C.");return read50b(a);};
 f50b.io.prepareSnapshotRetry=async()=>{retries50b++;};
 const bad50=await V.diagnosticSuite((measure,progress,options)=>V.analyze(f50b.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true}),AReal,{identity:()=>({...ident,uid:"002001004044",bridgeReady:true}),comparisonMode:true,impedanceOnly:true,fastFinalize:true,singlePass:true,optimized:true});
 check(bad50.status==="partial"&&bad50.diagnosticResistance===null&&!f50b.writes.length&&retries50b===2&&bad50.finalCheck.nvmIdentical===null&&bad50.finalCheck.ramIdentical===null,"persistent timeout aborts each read stage, no false mismatch");
 // Beta 51: complete hardware-safe matrix with explicit model-only coverage.
 const f51=make46(),read51=f51.io.read;
 f51.io.read=async a=>a===0x34?0x0c00:read51(a);
 let auth51=null,idle51=false;
 f51.io.authorize=async(o,p)=>{check([4,26,30].every(a=>f51.mem.get(a)===o[a])&&(p[26]&~16)===3200,"debug cannot switch SVDD/RPGA2");auth51={o,p};};
 const write51=f51.io.write;
 f51.io.write=async(a,w)=>{if(a===0x22){idle51=w===0x7bba;return write51(a,w);}check(idle51&&[auth51.o[a],auth51.p[a]].includes(w),"debug exact RAM only");f51.writes.push([a,w]);f51.mem.set(a,w);};
 f51.io.freshEvidence=async()=>{const w=f51.mem.get(30),rpga=(f51.mem.get(26)>>4)&15,g1=[1,1.5,2,3][(w>>2)&3],g2=[1,2,3,5][(w>>4)&3];return {value:(w&3)===2?Math.round((rpga===8?-9871:-7341)*g1*g2):2000,status:4};};
 f51.io.fresh=async()=>(await f51.io.freshEvidence()).value;
 f51.io.freshPressure=async()=>{const w=f51.mem.get(28);return w&0x2000?0:w&0x1000?-1000:1000;};
 const out51=await V.diagnosticSuite((measure,progress,options)=>V.analyze(f51.io,realCal,AReal,{...options,measure,progress,readOnly:true,iface:"plc",allowRestart:true}),AReal,{identity:()=>({...ident,uid:"002001004044",bridgeReady:true}),comparisonMode:true,impedanceOnly:true,debug:true,fastFinalize:true,singlePass:true});
 const d51=out51.debugMatrix,stage51=out51.stages.find(x=>x.id==="bridge-comparison");
 check(out51.status==="completed"&&out51.mode==="current-debug"&&d51.totalCombinations===768&&d51.sameSupplyGroupCandidates===32&&stage51.result.diagnostic.matrixRows.length===32,"full debug inventory "+JSON.stringify(out51.finalCheck));
 check(d51.attemptedProfiles>2&&d51.validProfiles>=2&&d51.effectiveReferencePairs.length>=1&&d51.combinations.filter(x=>x.hardwareStatus==="SVDD-Wechsel gesperrt").length===512,"full safe sweep, reference pair and model separation");
 check(d51.combinations.filter(x=>x.hardwareStatus==="RPGA2-Wechsel gesperrt").length===224&&d51.combinations.every(x=>!x.samples||x.svddCode===0&&(x.code>>1)===4),"never test another supply or regulator group");
 check(out51.finalCheck.nvmIdentical&&out51.finalCheck.ramIdentical&&JSON.stringify([...f51.mem])===JSON.stringify(f51.initial),"debug restores original");
 check(!stage51.result.diagnostic.fastComparison,"debug never stops after two profiles");
 const empty51=V.debugMatrixReport(AReal,null,null);
 check(empty51.totalCombinations===768&&empty51.validProfiles===0&&empty51.modelOhm===null,"failed preflight still reports model inventory without fictitious measurements");
 const trim51=V.debugMatrixReport(AReal,{diagnostic:{afe0:3200}}, {diagnostic:{afe0:3200,g01:55284,g2off:10752,factoryTrimMatches:true,matrixRows:[{...field49[0],g1:2,median:-19742,profile:{...field49[0].profile,30:0x114a},actualStart:{...field49[0].profile,30:0x114a},actualEnd:{...field49[0].profile,30:0x114a},samples:field49[0].samples.map(z=>({...z,adc:z.adc*2}))}]}});
 check(trim51.factoryComparisons.length===1&&trim51.factoryComparisons[0].appliedToResult===false,"factory trim only diagnostic");
 check(out51.electricalDebug.rows.some(r=>r.id==="sip-sin-swap"&&r.status==="OK")&&out51.electricalDebug.zeroAdcS===0,"electrical debug runs documented SIP/SIN and zero profiles");
 check(out51.electricalDebug.matrixComparators.length===4&&!out51.electricalDebug.absoluteSvddAvailable&&!out51.electricalDebug.absoluteSipSinVoltageAvailable,"relative comparator coverage only");
 check(out51.electricalDebug.skipped.some(r=>r.id==="weak-pulldown-toggle"),"out of range current prevents weak sink change");
 const pin52=V.decodeBridgeComparators(0x42,0x180);
 check(pin52.sin.belowLow&&pin52.sip.aboveFiltered&&pin52.bridgeEvent&&pin52.supplyFailure&&!pin52.absoluteVoltageAvailable,"individual comparator bits decoded");
 const orig52={4:0x1216,26:0xc80,28:0x800,30:0x1154},unity52={4:0x121a,26:0xc80,28:0x800,30:0x1142};
 const profiles52=V.electricalProfiles(orig52,unity52,1000,true);
 check(profiles52.length===8&&profiles52.every(p=>(p.profile[26]&~0x100)===orig52[26])&&profiles52.find(p=>p.id==="weak-pulldown-toggle").profile[26]===0xd80,"only weak diagnostic bit can differ");
 check(!V.electricalProfiles(orig52,unity52,9000,true).length,"pressure headroom mandatory");
 // Beta 53: independent reference plans never use the previously failed group.
 const pre53=out51.stages.find(x=>x.id==="preflight").result;
 const plan53=V.referenceDebugPlan(AReal,pre53,9910);
 check(plan53.allowed&&plan53.codes.join(",")==="11"&&plan53.range.tolerance===5,"reference chooses conservative RPGA11 "+JSON.stringify(plan53));
 check(!V.referenceDebugPlan(AReal,pre53,null).allowed,"no reference no new hardware profile");
 const scale53=V.resistanceScaleEvidence(AReal,stage51.result,9910,2.41);
 check(scale53.length===4&&scale53.every(x=>!x.appliedToResult&&x.requiredEffectiveBsRsOhm>8000&&x.requiredEffectiveBsRsOhm<10000),"separate supply sensitivity evidence");
 const noV53=V.resistanceScaleEvidence(AReal,stage51.result,9910,null);
 check(noV53.every(x=>x.requiredEffectiveBsRsOhm===null&&x.voltageAdjustedOhm===null),"no fake SVDD");
 // Beta 54: exact field communication pair is permitted only with a
 // verified R5 handoff and current cold-start/PLC identity proof.
 const w54=pre53.words.slice();w54[17]=0x6c02;w54[18]=0xc000;
 const opts54={iface:"plc",confirmed:true,psscRecovery:true,r5Handoff:true};
 check(V.startupDifferenceAllowed(realCal,w54,6,0x6c05,opts54),"verified R5 handoff accepted");
 check(!V.startupDifferenceAllowed(realCal,w54,6,0x6c05,{...opts54,r5Handoff:false})&&!V.startupDifferenceAllowed(realCal,w54,6,0x6c05,{...opts54,confirmed:false})&&!V.startupDifferenceAllowed(realCal,w54,6,0x7c05,opts54),"unproved or wrong address stays blocked");
 let obsIndex=0;
 const transient54=await V.observeSupplyFault({pause:async()=>{},read:async a=>a===0x34?(++obsIndex<=2?0x8c00:0x0c00):0xc09e},async()=>{},0x8c00,0xc09e);
 check(transient54.result==="live-fault-cleared"&&transient54.samples.length===8&&transient54.writes===0,"six clean polls required");
 const persistent54=await V.observeSupplyFault({pause:async()=>{},read:async a=>a===0x34?0x8c00:0xc09e},async()=>{},0x8c00,0xc09e);
 check(persistent54.result==="active-supply-fault"&&persistent54.samples.length===15,"persistent active fault never released");
 const other54=await V.observeSupplyFault({pause:async()=>{},read:async a=>a===0x34?0x4c00:0xc09e},async()=>{},0x8c00,0xc09e);
 check(other54.result==="other-fault-or-idle"&&other54.samples.length===1,"other hardware fault stops observation");
 const blocked54=V.preflightBlockReason({factoryTrimMatches:true,diag:0x8c00,status:0xc09e,ramDifferences:[{addr:6,ram:0x6c05,nvm:0x6c02,allowed:false,knownStartup:false}],supplyObservation:persistent54});
 check(blocked54.includes("0x6C05")&&blocked54.includes("0x8C00"),"both independent blockers disclosed");
 return "Beta 54 startup proof and supply observation regression passed";
}
test(require("../bridge-rechner-v2.js")).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});
