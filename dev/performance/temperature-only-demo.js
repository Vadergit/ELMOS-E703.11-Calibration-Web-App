/* Guided standalone temperature characterization. No calibration register or NVM writes. */
(function(root){
'use strict';
const finite=Number.isFinite;
function fit(points,key,order=1){
 const n=points.length,x=points.map(p=>p.temperature),y=points.map(p=>p[key]);
 if(!Number.isInteger(order)||order<1||order>3||n<order+1||new Set(x).size<order+1||!x.every(finite)||!y.every(finite))return null;
 const avg=a=>a.reduce((s,v)=>s+v,0)/a.length,center=avg(x),scale=Math.max(...x.map(v=>Math.abs(v-center)));
 if(scale<1e-6)return null;
 const z=x.map(v=>(v-center)/scale),m=order+1,Q=[],R=Array.from({length:m},()=>Array(m).fill(0)),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
 for(let j=0;j<m;j++){
  let v=z.map(a=>a**j);
  for(let pass=0;pass<2;pass++)for(let i=0;i<j;i++){const d=dot(Q[i],v);R[i][j]+=d;v=v.map((a,k)=>a-d*Q[i][k]);}
  const norm=Math.sqrt(dot(v,v));if(norm<1e-8)return null;R[j][j]=norm;Q.push(v.map(a=>a/norm));
 }
 const coefficients=Array(m).fill(0),rhs=Q.map(q=>dot(q,y));
 for(let j=m-1;j>=0;j--)coefficients[j]=(rhs[j]-coefficients.slice(j+1).reduce((s,v,i)=>s+v*R[j][j+1+i],0))/R[j][j];
 const predict=t=>coefficients.reduce((s,c,i)=>s+c*((t-center)/scale)**i,0);
 const residuals=x.map((v,i)=>y[i]-predict(v));
 const min=Math.min(...x),max=Math.max(...x),slope=(predict(max)-predict(min))/(max-min);
 return {order,center,scale,coefficients,slope,intercept:predict(0),maxResidual:Math.max(...residuals.map(Math.abs)),rms:Math.sqrt(avg(residuals.map(v=>v*v)))};
}
function predict(f,t){return f.coefficients.reduce((s,c,i)=>s+c*((t-f.center)/f.scale)**i,0)}
function analyze(points,span,order=1){
 const pressure=fit(points,'adcS',order),temperature=fit(points,'adcT',order),tc=fit(points,'adcTC',order);
 const pairs=[];for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++)if(Math.abs(points[i].temperature-points[j].temperature)<=0.1)pairs.push(Math.abs(points[i].adcS-points[j].adcS));
 return {pressure,temperature,tc,tk0PercentPerK:pressure&&finite(span)&&span>0?100*pressure.slope/span:null,repeatDifferenceS:pairs.length?Math.max(...pairs):null};
}
function makeTargets(min,max,count,cycle,order){
 if(!finite(min)||!finite(max)||min< -40||max>125||max-min<0.2||!Number.isInteger(count)||count<2||count>12||count<order+1)throw Error('Temperaturbereich und Anzahl prüfen. Mindestens Polynomordnung + 1 unterschiedliche Stufen.');
 const up=Array.from({length:count},(_,i)=>Math.round((min+(max-min)*i/(count-1))*100)/100);
 if(new Set(up).size!==count)throw Error('Temperaturstufen liegen zu nahe beieinander.');
 return (cycle==='cool'?up.slice().reverse():cycle==='both'?up.concat(up.slice(0,-1).reverse()):up).map((target,i)=>({id:i,target,direction:cycle==='cool'||cycle==='both'&&i>=count?'Abkühlen':'Aufheizen'}));
}
// Use the planned setpoint as a real editable reference value, not a placeholder.
// The chip may evaluate an extended pressure intermediate, despite the
// nominal Q0.15 description. Permit this only for a confirmed linear
// pressure path (optionally with TK0), verified against real DSP samples.
// Never alter S_O/S_F/S4 or accept actual saturation.
function pressureSampleEvidence(words,sample,CAL,normT=0,allowTk0=false){
 const normS=CAL.fromQ(words[34],12)*sample.adcS/32768+CAL.fromQ(words[33],12);
 const extended=normS< -1||normS>32767/32768;
 const healthy=Number.isInteger(sample.adcS)&&sample.adcS> -32768&&sample.adcS<32767&&Number.isInteger(sample.dspS)&&sample.dspS> -32768&&sample.dspS<32767&&Number.isInteger(sample.statusDSP)&&(sample.statusDSP&8)!==0&&(sample.statusDSP&0x0400)===0&&Number.isFinite(normS);
 if(!healthy)return {ok:false,extended,normS,reason:'ADC/DSP-Sättigung oder frischer DSP-Wert fehlt.'};
 if(!extended)return {ok:true,extended,normS};
 const linear=(words[16]&3)===2&&!(words[16]&0x4000)&&words[34]!==0&&words[39]!==0&&words.slice(35,51).every((w,i)=>w===0||i===0||i===4||(allowTk0&&i>=1&&i<=3));
 if(!linear||!Number.isFinite(normT))return {ok:false,extended,normS,reason:'Erweiterter Zwischenwert nur bei linearem Druckabgleich ohne DSP-Nachskalierung nachweisbar.'};
 const offset=CAL.fromQ(words[35],15)*32768+(allowTk0?words.slice(36,39).reduce((sum,w,i)=>sum+CAL.fromQ(w,15)*32768*normT**(i+1),0):0);
 const gain=CAL.fromQ(words[39],15)*32768;
 const predicted=offset+gain*normS,clipped=offset+gain*Math.min(32767/32768,Math.max(-1,normS));
 const error=Math.abs(sample.dspS-predicted),clippedError=Math.abs(sample.dspS-clipped);
 const ok=Number.isFinite(predicted)&&predicted> -32768&&predicted<32767&&error<=100&&clippedError>100&&Math.abs(predicted-clipped)>200;
 return {ok,extended,normS,predicted,clipped,error,clippedError,reason:ok?'Erweiterter Druckzwischenwert durch DSP bestätigt.':'Erweiterter Druckzwischenwert nicht eindeutig am DSP bestätigt.'};
}
function pressureTemperatureCoupled(words){return words.slice(35,51).some((w,i)=>w!==0&&i%4!==0);}
function pressurePointEvidence(words,point,CAL){
 if(point?.oldAfe){try{originalAfePoint(words,point,CAL);return pressurePointEvidence(words,point.oldAfe,CAL);}catch(e){return {ok:false,reason:e.message};}}
 const normS=CAL.fromQ(words[34],12)*point.adcS/32768+CAL.fromQ(words[33],12);
 if(normS>=-1&&normS<=32767/32768)return {ok:true,extended:false,normS};
 const samples=Array.isArray(point.samples)?point.samples:[];
 const coupled=pressureTemperatureCoupled(words);
 const input=coupled?calibrationTemperatureInput(point,point.source,words):0;
 const normT=coupled?CAL.fromQ(words[32],12)*input/32768+CAL.fromQ(words[31],12):0;
 if(coupled&&(!Number.isFinite(normT)||normT< -1||normT>32767/32768))return {ok:false,extended:true,normS,normT,reason:'Bestehende Temperatur-Normierung nicht bestätigt.'};
 const evidence=samples.map(s=>pressureSampleEvidence(words,{adcS:s.s,dspS:s.dspS,statusDSP:s.statusDSP},CAL,normT,coupled));
 return {ok:samples.length>=3&&evidence.every(e=>e.ok&&e.extended),extended:true,normS,evidence};
}
// Bridge mode applies an internal shunt compensation before the temperature
// polynomial. Determine its effective input on the chip using two known
// RAM-only linear transfer functions; do not guess the factory algorithm.
function bridgeInputEvidence(stages,rawTolerance=35,expectedNormalization=null){
 if(!Array.isArray(stages)||stages.length!==2)return {ok:false,reason:'Zwei DSP-Referenzmessungen erforderlich.'};
 const med=xs=>xs.slice().sort((a,b)=>a-b)[Math.floor(xs.length/2)];
 const results=[];
 const normalization=stages[0]?.normalization??null;
 if(JSON.stringify(normalization)!==JSON.stringify(stages[1]?.normalization??null)||JSON.stringify(normalization)!==JSON.stringify(expectedNormalization)||normalization&&(!Number.isInteger(normalization.to)||!Number.isInteger(normalization.tf)||normalization.to<0||normalization.to>65535||normalization.tf<=0||normalization.tf>32767))return {ok:false,reason:'DSP-Normierung nicht bestätigt.'};
 const signed=w=>w>=32768?w-65536:w;
 const effectiveInput=(d,f)=>normalization?(d*2/f-signed(normalization.to)*8)/(normalization.tf/4096):d*2/f;
 for(let i=0;i<2;i++){
  const stage=stages[i],factor=i===0?1:0.5;
  if(stage?.factor!==factor||!Array.isArray(stage.samples)||stage.samples.length<5)return {ok:false,reason:'Unvollständige DSP-Referenzmessung.'};
  if(stage.samples.some(s=>!Number.isInteger(s.adcT)||Math.abs(s.adcT)>=32767||!Number.isInteger(s.adcTC)||Math.abs(s.adcTC)>=32767||!Number.isInteger(s.dspT)||Math.abs(s.dspT)>=32767||!Number.isInteger(s.statusDSP)||(s.statusDSP&16)===0||(s.statusDSP&0x0400)!==0))return {ok:false,reason:'Sättigung oder ungültiger DSP-Referenzwert.'};
  const raw=stage.samples.map(s=>s.adcT),tc=stage.samples.map(s=>s.adcTC),effective=stage.samples.map(s=>effectiveInput(s.dspT,factor));
  if(Math.max(...raw)-Math.min(...raw)>rawTolerance||Math.max(...effective)-Math.min(...effective)>rawTolerance*2||Math.max(...tc)-Math.min(...tc)>100)return {ok:false,reason:'Temperatur während DSP-Referenzmessung nicht stabil.'};
  results.push({factor,raw:med(raw),tc:med(tc),effective:med(effective)});
 }
 if(Math.abs(results[0].raw-results[1].raw)>rawTolerance||Math.abs(results[0].tc-results[1].tc)>100||Math.abs(results[0].effective-results[1].effective)>rawTolerance||Math.abs(results[0].effective)>=32767)return {ok:false,reason:'DSP-Eingang bei beiden Normierungen nicht identisch.'};
 return {ok:true,effectiveAdcT:Math.round((results[0].effective+results[1].effective)/2),rawAdcT:Math.round((results[0].raw+results[1].raw)/2),adcTC:Math.round((results[0].tc+results[1].tc)/2),results,stages};
}
function calibrationTemperatureInput(point,source,words=null){
 if(source!=='bridge')return point.adcT;
 const normalization=words&&pressureTemperatureCoupled(words)?{to:words[31],tf:words[32]}:null;
 const proof=bridgeInputEvidence(point.bridgeInput?.stages,35,normalization);
 if(!proof.ok||point.bridgeInput?.effectiveAdcT!==proof.effectiveAdcT||Math.abs(proof.rawAdcT-point.adcT)>35)return NaN;
 return proof.effectiveAdcT;
}
// A gain-only bridge change can be transferred using real paired measurements.
// The original pressure polynomial is composed with a verified affine map of
// the new temperature coordinate; pressure normalization is never altered.
function bridgeRpgaTransferEligible(words,profile,CAL){
 return Array.isArray(words)&&words.length===64&&profile&&CAL.temperatureSourceFromAfe2(words[29])==='bridge'&&CAL.temperatureSourceFromAfe2(profile[30])==='bridge'&&(words[16]&0x100c)===0x1008&&(profile[4]&0x100c)===0x1008&&!(words[16]&0x4000)&&words[32]>0&&words[32]<=32767&&profile[14]===1&&(profile[4]&3)===2&&CAL.PROFILE_REGS.every(([a,i])=>Number.isInteger(profile[a])&&((profile[a]^words[i])&~(a===26?0xf0:0))===0);
}
function bridgeRpgaTransferNeeded(words,profile,CAL){
 return pressureTemperatureCoupled(words)&&bridgeRpgaTransferEligible(words,profile,CAL)&&((words[27]^profile[26])&0xf0)!==0;
}
const pressurePolynomial=(words,s,t,CAL)=>32768*words.reduce((sum,w,i)=>sum+CAL.fromQ(w,15)*s**Math.floor(i/4)*t**(i%4),0);
function originalAfePoint(words,point,CAL){
 const old=point?.oldAfe;
 if(!old||old.uid!==point.uid||!bridgeRpgaTransferEligible(words,old.profile,CAL)||((old.profile[26]^words[27])&0xf0)!==0||!bridgeRpgaTransferNeeded(words,point.profile,CAL))throw Error('Original-RPGA-Vergleich fehlt oder gehört zu einem anderen Messprofil.');
 const oldInput=calibrationTemperatureInput(old,'bridge',words),newInput=calibrationTemperatureInput(point,'bridge',words);
 const f=CAL.fromQ,t=f(words[32],12)*oldInput/32768+f(words[31],12);
 if(![oldInput,newInput,t,old.adcS,point.adcS,old.adcTC,point.adcTC].every(Number.isFinite)||t< -1||t>32767/32768||Math.abs(old.adcS-point.adcS)>35||Math.abs(old.adcTC-point.adcTC)>100)throw Error('RPGA-Vergleich: Druck oder Temperatur war nicht stabil bzw. Original-Normierung ungültig.');
 const samples=old.samples||[];
 if(samples.length<5||samples.some(p=>!pressureSampleEvidence(words,{adcS:p.s,dspS:p.dspS,statusDSP:p.statusDSP},CAL,t,true).ok||Math.abs(p.dspS-pressurePolynomial(words.slice(35,51),f(words[34],12)*p.s/32768+f(words[33],12),t,CAL))>100))throw Error('Original-Druckmodell am RPGA-Vergleichspunkt nicht bestätigt.');
 return {oldInput,newInput,oldNorm:t,oldDsp:samples.map(p=>p.dspS).sort((a,b)=>a-b)[Math.floor(samples.length/2)]};
}
function remapPressurePolynomial(words,oldTs,newTs,CAL){
 if(!Array.isArray(oldTs)||!Array.isArray(newTs)||oldTs.length!==newTs.length||oldTs.length<2||![...oldTs,...newTs].every(t=>Number.isFinite(t)&&t>=-1&&t<=32767/32768)||Math.max(...oldTs)-Math.min(...oldTs)<.01||Math.max(...newTs)-Math.min(...newTs)<.01)throw Error('RPGA-Vergleich benötigt ausreichenden Temperaturhub in beiden AFE-Profilen.');
 const [a,b]=CAL.solveFit(newTs.map(t=>[1,t]),oldTs);
 if(!Number.isFinite(a)||!Number.isFinite(b)||b<=0||oldTs.some((t,i)=>Math.abs(t-a-b*newTs[i])>.003))throw Error('RPGA-Umrechnung nicht eindeutig linear. Ursprüngliche AFE verwenden oder vollständigen Druck-/Temperaturabgleich durchführen.');
 const choose=[[1],[1,1],[1,2,1],[1,3,3,1]],coeffs=Array(16).fill(0);
 for(let i=0;i<4;i++)for(let j=0;j<4;j++){
  let v=0;for(let k=j;k<4;k++)v+=CAL.fromQ(words[4*i+k],15)*choose[k][j]*a**(k-j)*b**j;
  coeffs[4*i+j]=CAL.q(v,15,'S'+(4*i+j)+' RPGA');
 }
 const map={a,b,coeffs,oldMin:Math.min(...oldTs),oldMax:Math.max(...oldTs),newMin:Math.min(...newTs),newMax:Math.max(...newTs)};
 for(let i=0;i<oldTs.length;i++)checkRpgaTransfer(words,map,oldTs[i],newTs[i],CAL);
 // Check quantization between the measured endpoints as well.
 for(let i=0;i<=20;i++){const t=map.newMin+(map.newMax-map.newMin)*i/20;checkRpgaTransfer(words,map,a+b*t,t,CAL);}
 return map;
}
function checkRpgaTransfer(words,map,oldT,newT,CAL){
 if(!Number.isFinite(oldT)||!Number.isFinite(newT)||oldT< -1||oldT>32767/32768||newT< -1||newT>32767/32768||Math.abs(oldT-map.a-map.b*newT)>.003)throw Error('RPGA-Umrechnung am Vergleichspunkt nicht bestätigt.');
 for(let i=0;i<=20;i++){
  const s=-1+i/10,original=pressurePolynomial(words,s,oldT,CAL),mapped=pressurePolynomial(map.coeffs,s,newT,CAL);
  if(Math.abs(original-mapped)>50)throw Error('RPGA-Umrechnung: Druckmodell weicht zu stark ab. Original-AFE verwenden.');
 }
 return true;
}
function applyTypicalTke(original,after,points,settings,ts,ss,base,beforeS,anchor,CAL){
 const k=settings.tkePercentPerK;
 if(!Number.isFinite(k)||!Object.hasOwn(CAL.tkeUnits,settings.tkeUnit))throw Error('Typischen TK E und Einheit prüfen.');
 if(base.slice(8).some(w=>w!==0)||(original[16]&0x4000)||original[34]===0)throw Error('Typischer TK E im Temperaturabgleich benötigt einen linearen Druckabgleich ohne DSP-Nachskalierung. Vollständigen Druckabgleich verwenden.');
 const f=CAL.fromQ,q=CAL.q,ta=points[anchor].temperature;
 const gain=base.slice(4,8).reduce((sum,w,j)=>sum+f(w,15)*ts[anchor]**j,0);
 if(!Number.isFinite(gain)||Math.abs(gain)<1e-6)throw Error('TK E: Referenzempfindlichkeit des Druckabgleichs fehlt.');
 const factors=points.map(p=>1+k/100*(p.temperature-ta));
 if(factors.some(v=>!Number.isFinite(v)||v<=0))throw Error('TK E: Ungültiger Empfindlichkeitsfaktor im Temperaturbereich.');
 const order=settings.order,rows=ts.map(t=>Array.from({length:order+1},(_,j)=>t**j));
 const x0=ts[anchor],slopeRows=ts.filter((_,i)=>i!==anchor).map(t=>Array.from({length:order},(_,j)=>t**(j+1)-x0**(j+1)));
 const slopeValues=factors.filter((_,i)=>i!==anchor).map(v=>gain/v-gain);
 const slopes=CAL.solveFit(slopeRows,slopeValues),gainCoeffs=[gain-slopes.reduce((sum,v,j)=>sum+v*x0**(j+1),0),...slopes];
 for(let j=0;j<4;j++)after[39+j]=q(gainCoeffs[j]??0,15,'S'+(4+j));
 const newGain=t=>after.slice(39,43).reduce((sum,w,j)=>sum+f(w,15)*t**j,0);
 if(ts.some(t=>!Number.isFinite(newGain(t))||newGain(t)*gain<=0))throw Error('TK E: Quantisierte Empfindlichkeit ungültig.');
 const targets=beforeS.map(v=>settings.mode==='temp'?v:beforeS[anchor]);
 const offset=CAL.solveFit(rows,targets.map((v,i)=>v/32768-newGain(ts[i])*ss[i]));
 for(let j=0;j<4;j++)after[35+j]=q(offset[j]??0,15,'S'+j);
 return {percentPerK:k,unit:settings.tkeUnit,measured:false,referenceTemperature:ta,referenceGain:gain,targets,model:'linear-pressure-inverse-sensitivity-at-constant-reference-pressure'};
}
// Build a review-only, quantized EEPROM candidate. Never grant a write.
function nvmCandidate(original,profile,points,settings,CAL){
 const validWord=w=>Number.isInteger(w)&&w>=0&&w<=65535;
 if(!Array.isArray(original)||original.length!==64||!original.every(validWord)||CAL.crc16(original)!==original[63]||CAL.crc8(original)!==(original[15]>>>8))throw Error('Original-NVM/CRC nicht bestätigt.');
 if(!['both','zero','temp'].includes(settings.mode)||![1,2,3].includes(settings.order))throw Error('Ungültiger Temperaturplan.');
 if(!Array.isArray(points)||points.length<settings.order+1||points.some(p=>!Number.isFinite(p.temperature)||p.temperature< -40||p.temperature>125||!Number.isInteger(p.adcT)||p.adcT<=-32768||p.adcT>=32767||!Number.isInteger(p.adcS)||p.adcS<=-32768||p.adcS>=32767))throw Error('Unvollständige oder ungültige Messpunkte.');
 const source=CAL.temperatureSourceFromAfe2(profile[30]),oldSource=CAL.temperatureSourceFromAfe2(original[29]);
 if(!['internal','bridge','external'].includes(source)||points.some(p=>p.source!==source))throw Error('Temperaturquelle der Messpunkte nicht einheitlich.');
 if((original[16]&3)!==2||(profile[4]&3)!==2)throw Error('Bestehende Druckkalibrierung zuerst bestätigen.');
 if(CAL.uncalibratedPressureBlank(original))throw Error('Kein bestätigter Druckabgleich vorhanden. Vollständigen Druck-/Temperaturabgleich verwenden.');
 for(const [addr,i] of CAL.PROFILE_REGS){
  const mask=addr===4?0x100c:addr===26?0x00f0:addr===30?0x0fff:0;
  if(!validWord(profile[addr])||((profile[addr]^original[i])&~mask)!==0)throw Error('RAM/NVM-Druckmessprofil unterscheidet sich (Wort '+i+'). Kein Zielplan.');
 }
 const q=CAL.q,f=CAL.fromQ,after=original.slice(),pressureCoupled=Array.from({length:16},(_,i)=>i).some(i=>i%4!==0&&original[35+i]!==0);
 const changedSource=source!==oldSource||((original[27]^profile[26])&0xf0)!==0||((original[29]^profile[30])&0x0fff)!==0||((original[16]^profile[4])&0x100c)!==0;
 const remapNeeded=changedSource&&pressureCoupled;
 if(remapNeeded&&(!bridgeRpgaTransferNeeded(original,profile,CAL)||settings.mode==='zero'))throw Error('Nur ein RPGA-Wechsel bei unveränderter Brückenquelle mit neuem Temperaturabgleich ist übertragbar. Für andere Quellenwechsel vollständigen Druck-/Temperaturabgleich verwenden.');
 const paired=remapNeeded?points.map(p=>originalAfePoint(original,p,CAL)):null;
 const hasT=settings.mode!=='zero',hasZero=settings.mode!=='temp',fixedTke=settings.useTypicalTke===true;
 const inputs=points.map(p=>calibrationTemperatureInput(p,source,original));
 if(inputs.some(v=>!Number.isFinite(v)))throw Error('Brückenabgleich benötigt den gemessenen, shuntkompensierten DSP-Eingang. Messpunkte mit neuer Version aufnehmen.');
 if(changedSource&&!hasT)throw Error('Quellenwechsel benötigt auch eine neue Temperaturkennlinie.');
 if((profile[4]&0x100c)!==(source==='bridge'?0x1008:0x1004))throw Error('Temperatur-DSP-Modus für neuen Zielplan nicht bestätigt.');
 if(hasT){
  if(!pressureCoupled||remapNeeded){
   const lo=Math.min(...inputs),hi=Math.max(...inputs);
   if(hi===lo)throw Error('Temperaturhub fehlt.');
   after[32]=q(Math.min(1.70*32768/(hi-lo),32767/4096),12,'T_F');
   after[31]=q(-f(after[32],12)*(hi+lo)/(2*32768),12,'T_O');
  }
  after[27]=(original[27]&~0xf0)|(profile[26]&0xf0);
  after[29]=(original[29]&~0x0fff)|(profile[30]&0x0fff);
  after[16]=(original[16]&~0x100c)|(profile[4]&0x100c);
 }
 const normalizedT=p=>f(after[32],12)*calibrationTemperatureInput(p,source,original)/32768+f(after[31],12);
 const normalizedS=p=>f(original[34],12)*p.adcS/32768+f(original[33],12);
 const ts=points.map(normalizedT),ss=points.map(normalizedS);
 if(after[32]===0||Math.max(...ts)-Math.min(...ts)<1e-9)throw Error('Temperatur-Normalisierung: T_F oder ADC_T-Hub fehlt.');
 if(ts.some(v=>v< -1||v>32767/32768))throw Error('Temperatur-Normalisierung übersteuert: T_O='+f(after[31],12).toFixed(5)+', T_F='+f(after[32],12).toFixed(5)+', norm_T='+Math.min(...ts).toFixed(5)+' bis '+Math.max(...ts).toFixed(5)+'. Bestehende temperaturabhängige Druckkoeffizienten schützen; vollständigen Abgleich prüfen.');
 const pressureProof=points.map(p=>pressurePointEvidence(original,remapNeeded?p.oldAfe:p,CAL));
 if(pressureProof.some(p=>!p.ok))throw Error('Druck-Normalisierung ausserhalb Q0.15 ohne eindeutigen, sättigungsfreien DSP-Nachweis. Bestehenden Druckabgleich nicht verändern. Messpunkte mit frischem DSP_S erneut aufnehmen.');
 const rows=ts.map(v=>Array.from({length:settings.order+1},(_,i)=>v**i));
 const evalPoly=(words,s,t)=>words.reduce((sum,w,i)=>sum+f(w,15)*s**Math.floor(i/4)*t**(i%4),0)*32768;
 const originalBase=original.slice(35,51);
 const remap=remapNeeded?remapPressurePolynomial(originalBase,paired.map(p=>p.oldNorm),ts,CAL):null;
 const base=remap?remap.coeffs:originalBase;
 if(remap)for(let i=0;i<16;i++)after[35+i]=base[i];
 const beforeS=ss.map((v,i)=>remap?evalPoly(originalBase,v,paired[i].oldNorm):evalPoly(base,v,ts[i]));
 const anchor=points.reduce((best,p,i)=>Math.abs(p.temperature-25)<Math.abs(points[best].temperature-25)?i:best,0);
 if(hasT){
  const coef=CAL.solveFit(rows,points.map(p=>CAL.elmosTemperatureTarget(p.temperature)/32768));
  for(let i=0;i<4;i++)after[51+i]=q(coef[i]??0,15,'T'+i);
 }
 let tke=null;
 if(fixedTke)tke=applyTypicalTke(original,after,points,settings,ts,ss,base,beforeS,anchor,CAL);
 else if(hasZero){
  const coef=CAL.solveFit(rows,beforeS.map(v=>(beforeS[anchor]-v)/32768));
  for(let i=0;i<coef.length;i++)after[35+i]=q(f(base[i],15)+coef[i],15,'S'+i);
 }
 const afterS=ss.map((v,i)=>evalPoly(after.slice(35,51),v,ts[i]));
 if(afterS.some(v=>v< -32768||v>32767))throw Error('Berechneter Druck-DSP übersteuert.');
 const tempErrors=(hasT||fixedTke)?points.map((p,i)=>(after.slice(51,55).reduce((sum,w,k)=>sum+f(w,15)*ts[i]**k,0)*32768-CAL.elmosTemperatureTarget(p.temperature))/387.88):[];
 const pressureErrors=fixedTke?afterS.map((v,i)=>v-tke.targets[i]):hasZero?afterS.map(v=>v-beforeS[anchor]):[];
 after[63]=CAL.crc16(after);
 const permitted=new Set([63,...(hasT?[16,27,29,31,32,51,52,53,54]:[]),...(hasZero||fixedTke?[35,36,37,38]:[]),...(fixedTke?[39,40,41,42]:[]),...(remap?Array.from({length:16},(_,i)=>35+i):[])]);
 const changes=after.flatMap((w,i)=>w===original[i]?[]:[{index:i,address:i*2,from:original[i],to:w}]);
 if(changes.some(c=>!permitted.has(c.index))||CAL.crc8(after)!==(after[15]>>>8))throw Error('Unzulässige Änderung im NVM-Zielplan.');
 return {schema:'temperature-nvm-review-v1',reviewOnly:true,writeAuthorized:false,source,changedSource,pressureCoupled,pressureProof,temperatureInputs:inputs,mode:settings.mode,...(remap?{remap}:{}),...(tke?{tke}:{}),before:original.slice(),after,changes,reference:{temperature:points[anchor].temperature,dspDigits:beforeS[anchor]},stats:{maxTemperatureErrorC:tempErrors.length?Math.max(...tempErrors.map(Math.abs)):null,maxPressureDriftDigits:pressureErrors.length?Math.max(...pressureErrors.map(Math.abs)):null},notice:'Nur rechnerischer Zielplan. Druck-DSP-Anker bei konstantem Referenzdruck; kein Nachweis des absoluten Nullpunkts oder der Empfindlichkeitsdrift. Ein vorgegebener TK E ist keine Messung. Unabhängiger DSP-RAM-Test und Druckprüfung vor NVM-Schreibfreigabe zwingend.'};
}
// Bounded settling check: only a consecutive window of fresh, in-tolerance
// measurements may authorize storage. Do not change calibration tolerances.
function temperatureVerificationWindow(readings,referenceC,settings={}){
 const count=5,window=readings.slice(-count);
 const valid=r=>[r.actualC,r.modelC,r.dspS,r.expectedS].every(Number.isFinite)&&Math.abs(r.actualC-referenceC)<=1&&Math.abs(r.actualC-r.modelC)<=1&&Math.abs(r.dspS-r.expectedS)<=100&&r.pressureProof?.ok===true;
 const consecutive=window.length===count&&window.every(valid);
 const spread=window.length?Math.max(...window.map(r=>r.actualC))-Math.min(...window.map(r=>r.actualC)):Infinity;
 return {ok:consecutive&&spread<=0.5,count:window.length,spread,consecutive};
}
function demoTemperatureSample(t,source,profile,uid='DEMO-TEMPERATURE'){return {uid,profile,source,channel:source==='bridge'?'bridge':'temperature',at:new Date().toISOString(),adcS:Math.round(1200+18*t+0.06*t*t),adcT:Math.round(-16000+250*t),adcTC:Math.round(-8000+100*t),spreadS:6,spreadT:8,pressureProof:{ok:true},demo:true};}
function demoVerification(referenceC,fail=false){const readings=Array.from({length:10},(_,i)=>{const error=fail?1.6+i*.02:1.5*Math.exp(-i/2.1)+.08;return {elapsedMs:i*400,actualC:referenceC+error,modelC:referenceC+error-.12,dspS:12000+Math.round(error*28),expectedS:12000,pressureProof:{ok:true}}});return {referenceC,readings,window:temperatureVerificationWindow(readings,referenceC)};}
function referenceValue(target,record,draft){return draft??record?.temperature??target.target;}
// Presentation uses exactly the existing hardware acceptance limits; it cannot authorize NVM.
// Presentation only: no change to temperatureVerificationWindow or hardware write authorization.
function verificationDisplayMetrics(mode){
 const temp={key:'temperature',title:'Temperaturfehler',label:'Temperaturabweichung zur Referenz',unit:'K',limit:1};
 const pressure={key:'pressure',title:'Druckfehler',label:'Druckabweichung zum DSP-Druckmodell',unit:'Digits',limit:100};
 return mode==='both'?[temp,pressure]:mode==='zero'?[pressure]:[temp];
}
function verificationSeries(proof){
 const reference=proof?.referenceC, readings=proof?.settling?.readings||proof?.diagnostic?.readings||proof?.readings||[];
 return readings.map((r,i)=>({x:finite(r.elapsedMs)?r.elapsedMs/1000:i,temperature:finite(r.actualC)&&finite(reference)?r.actualC-reference:null,model:finite(r.actualC)&&finite(r.modelC)?r.actualC-r.modelC:null,pressure:finite(r.dspS)&&finite(r.expectedS)?r.dspS-r.expectedS:null,pressureOK:r.pressureProof?.ok===true}));
}
function verificationDisplayChecks(proof){
 const rows=verificationSeries(proof),w=rows.slice(-5);
 const check=(key,limit,extra=()=>true)=>w.length===5&&w.every(r=>finite(r[key])&&Math.abs(r[key])<=limit&&extra(r));
 return {model:check('model',1),pressure:check('pressure',100,r=>r.pressureOK),window:w.length===5&&w.every(r=>finite(r.temperature))&&Math.max(...w.map(r=>r.temperature))-Math.min(...w.map(r=>r.temperature))<=.5,complete:w.length===5};
}
if(typeof module!=='undefined'&&module.exports)module.exports={fit,analyze,makeTargets,predict,referenceValue,verificationDisplayMetrics,verificationDisplayChecks,verificationSeries,demoTemperatureSample,demoVerification,nvmCandidate,pressureSampleEvidence,pressurePointEvidence,temperatureVerificationWindow,bridgeInputEvidence,calibrationTemperatureInput,pressureTemperatureCoupled,bridgeRpgaTransferEligible,bridgeRpgaTransferNeeded,originalAfePoint,remapPressurePolynomial,checkRpgaTransfer};
if(!root?.document)return;
const doc=root.document,$=id=>doc.getElementById(id);
const sourceNames={auto:'Aktive Quelle des Sensors',internal:'Interne Chipdiode',bridge:'Brückenwiderstand / PTC',external:'Externer Sensor am EOC-Pin'};
const defaults=()=>({source:'internal',mode:'temp',min:0,max:60,count:3,cycle:'heat',order:1,samples:9,spreadS:35,spreadT:35,span:null,tolerance:0.5});
const steps=['Messplanung','Sensor vorbereiten','Messpunkte','Auswertung','Abschluss'];
const headings=['Temperaturabgleich planen','Sensor und Referenz vorbereiten','Temperaturmesspunkte aufnehmen','Temperaturkennlinie auswerten','Messreihe abgeschlossen'];
let settings=defaults(),targets=[],points=[],identity=null,step=0,index=0,busy=false,host=null,oldShell=null,handlers=null,notice='',verifiedUid=null,reference=null,stable=false,exported=false,sourceProof=null,temporaryProfile=false,autoAfeEvidence=null,nvmReview=null,nvmVerification=null,nvmSaved=false,nvmSafe=true,verifyRefDraft=null,pressureEvidence={before:null,after:null,failedPoint:null},lastFailure=null;
const fmt=(v,d=3)=>finite(v)?Number(v.toFixed(d)).toString():'—';
const hardwareState=()=>root.ELMOS_GUIDED_API?.state?.()||{};
let demoDisconnected=false,demoSession=1,demoFail=false,demoProfile=null;
const demoMode=()=>hardwareState().demo===true;
const state=()=>demoMode()?{...hardwareState(),uid:'DEMO-TEMPERATURE',chip:!demoDisconnected,connectionSession:demoSession,connectionBusy:false,demo:true}:hardwareState();
const demoSource=()=>settings.source==='auto'?'internal':settings.source;
const demoInspect=()=>{const source=demoSource();if(!demoProfile||demoProfile.source!==source)demoProfile={source,profile:Array.from({length:31},(_,i)=>i===26?0x0c60:i===30?0x114a:i===4?0x101a:i===14?1:0)};return {uid:'DEMO-TEMPERATURE',source,profile:demoProfile.profile,sourceReady:true,pressureReady:true,period:1,previousAfe:true,reuseAfe:true,pressureCoupled:false,channel:'temperature'};};
const demoApi={inspect:async()=>demoInspect(),prepareStart:async()=>({uid:'DEMO-TEMPERATURE'}),pressureDiagnostic:async()=>({ok:true,uid:'DEMO-TEMPERATURE',original:Array(64).fill(0)}),configure:async()=>({...demoInspect(),setup:{measurement:{code:6,adc:12000,ohm:3500},finalProbe:{valid:true}}}),restore:async()=>{},resumeProfile:async()=>({current:demoInspect(),temporary:false}),verifyNvm:async(id,pts,cfg,ref,progress)=>{const temps=pts.map(p=>p.temperature),separation=Math.min(Math.max(.5,cfg.tolerance),(Math.max(...temps)-Math.min(...temps))/4);if(temps.some(t=>Math.abs(t-ref)<separation))throw Error('Unabhängigen Prüfpunkt wählen.');const d=demoVerification(ref,demoFail);progress?.('DEMO · DSP-Nachprüfung simuliert');if(!d.window.ok){const e=Error('DEMO: Temperatur ausserhalb der Toleranz. Fehlersimulation deaktivieren und erneut prüfen.');e.temperatureDiagnostic=d;throw e;}return {uid:id.uid,referenceC:ref,readings:d.readings.slice(-5),settling:d,extrapolation:ref<Math.min(...temps)||ref>Math.max(...temps),nvmBlock:null,changes:[],original:Array(64).fill(0),demo:true};},saveNvm:async()=>({verified:true,safeToRestart:true,demo:true})};
const sourceApi=()=>demoMode()?demoApi:root.ELMOS_TEMPERATURE_ONLY_SOURCE;
const active=()=>!!host?.isConnected;
let proofSession=null, measurementSession=null, resumeIndex=null, resumeReference=null, storageWarning='', completion=null;
const snapshotKey=uid=>(demoMode()?'elmos-temperature-demo-resume-v1:':'elmos-temperature-resume-v1:')+uid;
function persist(){
 if(busy||!active())return;
 const uid=identity?.uid||sourceProof?.uid||state().uid;if(!uid||!targets.length)return;
 try{
  if(step===4&&!nvmSaved&&!completion){root.localStorage.removeItem(snapshotKey(uid));return;}
  // Store measurement evidence, never a reusable DSP/NVM write authorization.
  const raw=JSON.stringify({schema:1,uid,settings,targets,points,identity,step,index,reference,verifyRefDraft,autoAfeEvidence,pressureEvidence,lastFailure,resumeIndex,resumeReference,completion,at:new Date().toISOString()});root.localStorage.setItem(snapshotKey(uid),raw);if(root.localStorage.getItem(snapshotKey(uid))!==raw)throw Error('Sicherung nicht bestätigt.');
  storageWarning='';
 }catch(e){storageWarning='Lokale Sicherung fehlgeschlagen. JSON exportieren.';}
}
function loadSnapshot(uid){
 if(!uid)return false;
 try{
  const d=JSON.parse(root.localStorage.getItem(snapshotKey(uid))||'null');
  if(!d||d.schema!==1||d.uid!==uid||!d.settings||!Array.isArray(d.points))return false;
  const planned=validate(d.settings);
  if(JSON.stringify(planned)!==JSON.stringify(d.targets)||d.points.length>planned.length)return false;
  if(d.identity&&d.identity.uid!==uid)return false;
  if(d.points.some((p,i)=>p&&(!d.identity||p.uid!==uid||!finite(p.temperature)||!finite(p.adcS)||!finite(p.adcT)||p.target!==planned[i].target||Math.abs(p.temperature-p.target)>d.settings.tolerance||JSON.stringify(p.profile)!==JSON.stringify(d.identity.profile))))return false;
  settings={...defaults(),...d.settings};targets=planned;points=d.points;identity=d.identity||null;
  index=Number.isInteger(d.index)&&d.index>=0&&d.index<targets.length?d.index:0;
  resumeIndex=Number.isInteger(d.resumeIndex)&&d.resumeIndex>=0&&d.resumeIndex<targets.length?d.resumeIndex:index;const draft=d.resumeReference??d.reference;resumeReference=draft!==null&&draft!==undefined&&draft!==''&&finite(Number(draft))?Number(draft):null;
  verifyRefDraft=d.verifyRefDraft!==null&&d.verifyRefDraft!==''&&finite(Number(d.verifyRefDraft))?Number(d.verifyRefDraft):null;
  autoAfeEvidence=d.autoAfeEvidence||null;pressureEvidence=d.pressureEvidence||{before:null,after:null,failedPoint:null};lastFailure=d.lastFailure||null;
  nvmReview=null;nvmVerification=null;proofSession=null;sourceProof=null;temporaryProfile=false;nvmSaved=false;nvmSafe=true;
  if(d.completion?.uid===uid&&['pending','written','bootVerified'].includes(d.completion.phase)){completion=d.completion;nvmSaved=completion.phase!=='pending';nvmSafe=completion.phase!=='pending'&&completion.safe===true;step=4;notice='NVM-Abschluss wieder geladen. Kein erneutes Schreiben; Status und Neustart prüfen.';return true;}
  step=1;notice='Gesicherter Zwischenstand geladen. Messprofil und Sensor zuerst erneut bestätigen; DSP-Schreibfreigaben werden nicht übernommen.';return true;
 }catch(e){storageWarning='Lokaler Zwischenstand konnte nicht gelesen werden.';return false;}
}
function deleteSnapshot(){const uid=identity?.uid||sourceProof?.uid||state().uid;try{if(uid)root.localStorage.removeItem(snapshotKey(uid));}catch(_){}}
function currentProof(){const s=state();return !!(nvmVerification&&s.chip&&s.uid===nvmVerification.uid&&s.connectionSession===proofSession);}

const status=(s)=>{notice=s;if($('toStatus')){$('toStatus').textContent=s;$('toStatus').hidden=!s;}};
function download(ext,data,type){const url=URL.createObjectURL(new Blob([data],{type})),a=doc.createElement('a');a.href=url;a.download=(demoMode()?'DEMO_':'')+'ELMOS_Temperatur_'+(identity?.uid||pressureEvidence.after?.uid||pressureEvidence.before?.uid||'unbekannt')+'_'+new Date().toISOString().replace(/[:.]/g,'-')+'.'+ext;doc.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);exported=true;}
function result(){return analyze(points.filter(Boolean),settings.span,settings.order)}
function json(){download('json',JSON.stringify({schema:'elmos-temperature-characterization-v2',version:doc.body.dataset.appVersion,demo:demoMode(),settings,targets,identity,autoAfe:autoAfeEvidence,pressureEvidence,lastFailure,prueftemperatur:verifyRefDraft,nvmReview,nvmVerification,nvmSaved,completion,points:points.filter(Boolean),analysis:result(),notice:'Temperaturabgleich; NVM-Status siehe nvmSaved. ADC_TC ist ein begleitender Registerwert ohne separate Freshness-Prüfung.'},null,2),'application/json')}
function csv(){download('csv','uid;timestamp;source;target_C;reference_C;direction;ADC_S;ADC_T;ADC_TC;spread_S;spread_T\n'+points.filter(Boolean).map(p=>[p.uid,p.at,p.source,p.target,p.temperature,p.direction,p.adcS,p.adcT,p.adcTC,p.spreadS,p.spreadT].join(';')).join('\n'),'text/csv;charset=utf-8')}
function clear(){deleteSnapshot();completion=null;proofSession=null;measurementSession=null;resumeIndex=null;resumeReference=null;pressureEvidence={before:null,after:null,failedPoint:null};lastFailure=null;verifyRefDraft=null;nvmReview=null;nvmVerification=null;nvmSaved=false;nvmSafe=true;settings=defaults();targets=[];points=[];identity=null;step=0;index=0;notice='';verifiedUid=null;reference=null;stable=false;exported=false;autoAfeEvidence=null;sourceProof=null;}
let mounted=[],suspended=[],slots=null;
function mountGuided(container){
 oldShell=container.querySelector('.gw-shell');
 const main=oldShell?.querySelector('.gw-main'),sidebar=oldShell?.querySelector('.gw-sidebar'),nav=sidebar?.querySelector('.gw-sideitems');
 if(!main||!sidebar||!nav)throw Error('Geführter Arbeitsbereich fehlt.');
 suspended=[...main.children,nav];
 suspended.forEach(el=>el.classList.add('to-suspended'));
 function add(parent,tag,cls,id){
  const el=doc.createElement(tag);el.className=cls;if(id)el.id=id;parent.append(el);mounted.push(el);return el;
 }
 const style=add(main,'style','','toMountStyle');
 style.textContent='.to-suspended{display:none!important}#temperatureGuidedWorkspace [hidden],#toFooter [hidden],#toTop [hidden]{display:none!important}';
 // The existing shell and design system stay mounted. Only its task-specific
 // navigation and content slots change, with the original nodes preserved.
 slots={nav:add(sidebar,'nav','gw-sideitems','toNav'),top:add(main,'div','gw-topline','toTop'),progress:add(main,'div','gw-progressbar','toProgress'),heading:add(main,'div','gw-heading-row','toHeading'),status:null,footer:null};
 host=add(main,'div','gw-page','temperatureGuidedWorkspace');
 nav.after(slots.nav);slots.status=add(main,'div','gw-alert','toStatus');slots.status.setAttribute('role','status');slots.status.setAttribute('aria-live','polite');
 slots.footer=add(main,'footer','gw-footer','toFooter');
}
function detach(){
 if(busy||temporaryProfile)return false;
 mounted.forEach(el=>el.remove());suspended.forEach(el=>el.classList.remove('to-suspended'));mounted=[];suspended=[];slots=null;host=null;oldShell=null;handlers=null;return true;
}
function open(container,callbacks={}){
 if(!demoMode()&&!root.ELMOS_TEMPERATURE_ONLY_CAPTURE)throw Error('Temperaturmessung ist in diesem App-Modus nicht verfügbar.');
 if(active())return;
 if(!container)throw Error('Geführter Arbeitsbereich fehlt.');
 const s=state();if((identity?.uid||sourceProof?.uid)&&s.uid&&s.uid!==(identity?.uid||sourceProof?.uid)){if(temporaryProfile||nvmVerification&&!nvmSaved)throw Error('Ursprünglichen Sensor für RAM-Rücksetzung verbinden.'); /* keep other UID snapshot */ settings=defaults();targets=[];points=[];identity=null;step=0;index=0;reference=null;resumeIndex=null;resumeReference=null;verifyRefDraft=null;sourceProof=null;autoAfeEvidence=null;nvmReview=null;nvmVerification=null;proofSession=null;nvmSaved=false;nvmSafe=true;pressureEvidence={before:null,after:null,failedPoint:null};lastFailure=null;completion=null;}if(!targets.length)loadSnapshot(s.uid);else if(identity&&!nvmSaved&&!nvmVerification&&step!==4){resumeIndex=resumeIndex??index;resumeReference=resumeReference??reference;step=1;notice='Messprofil für Wiedereinstieg erneut bestätigen.';}
 handlers=callbacks;mountGuided(container);
 render();host.scrollIntoView({block:'start'});
}
function readSettings(){
 const val=id=>$(id).value,num=id=>$(id).valueAsNumber;
 return {source:val('toSource'),mode:val('toMode'),min:num('toMin'),max:num('toMax'),count:Number(val('toCount')),cycle:val('toCycle'),order:Number(val('toOrder')),samples:Number(val('toSamples')),spreadS:num('toSpreadS'),spreadT:num('toSpreadT'),span:$('toSpan').value===''?null:num('toSpan'),tolerance:num('toTolerance'),...($('toUseTke').checked?{useTypicalTke:true,tkePercentPerK:root.ELMOS_CAL_DISPATCH.tkeToPercent(val('toTkeValue'),val('toTkeUnit')),tkeUnit:val('toTkeUnit')}: {})};
}
function physicalPlan(s){const {useTypicalTke,tkePercentPerK,tkeUnit,...physical}=s;return physical;}
function validate(s){if(!Object.hasOwn(sourceNames,s.source)||!['both','zero','temp'].includes(s.mode)||!['heat','cool','both'].includes(s.cycle)||![1,2,3].includes(s.order)||![5,9,13,21].includes(s.samples)||![s.spreadS,s.spreadT].every(v=>finite(v)&&v>=1&&v<=1000)||!finite(s.tolerance)||s.tolerance<0.01||s.tolerance>5||s.span!==null&&(!finite(s.span)||s.span<=0))throw Error('Messoptionen, Streugrenzen, Toleranz und Messspanne prüfen.');return makeTargets(s.min,s.max,s.count,s.cycle,s.order)}
function planning(){
 const opts=(xs,v)=>xs.map(([key,label])=>'<option value="'+key+'"'+(String(key)===String(v)?' selected':'')+'>'+label+'</option>').join('');
 const num=(id,label,v,attrs='')=>'<label>'+label+'<input type="number" id="'+id+'" value="'+(v??'')+'" '+attrs+'></label>';
 return '<div class="gw-preset-grid">'+[['both','Temperatur + TK0','Temperaturkennlinie der gewählten Quelle und Nullpunktdrift'],['zero','Nur TK0','Temperaturdrift des Drucksignals'],['temp','Nur Temperaturkennlinie','ADC-Temperatursignal auswerten']].map(([v,t,d])=>'<button type="button" class="gw-preset" data-to-mode="'+v+'" aria-pressed="'+(settings.mode===v)+'"><strong>'+t+'</strong><small>'+d+'</small></button>').join('')+'</div><input type="hidden" id="toMode" value="'+settings.mode+'"><section class="gw-tile is-soft"><h3>Temperaturmessquelle</h3><label>Quelle<select id="toSource">'+opts(Object.entries(sourceNames),settings.source)+'</select></label><p class="muted small">ADC_T misst die gewählte Quelle. Auswahl wird am Chip geprüft; bei Bedarf Temperatur-AFE separat einstellen.</p><h3>Temperaturstufen festlegen</h3><div class="gw-fields gw-3">'+num('toMin','Min. Temperatur [°C]',settings.min,'min="-40" max="125" step="0.1"')+num('toMax','Max. Temperatur [°C]',settings.max,'min="-40" max="125" step="0.1"')+'<label>Anzahl Stufen<select id="toCount">'+opts(Array.from({length:11},(_,i)=>[i+2,i+2]),settings.count)+'</select></label></div><div class="gw-fields gw-3"><label>Messrichtung<select id="toCycle">'+opts([['heat','Aufheizen'],['cool','Abkühlen'],['both','Aufheizen + Abkühlen']],settings.cycle)+'</select></label><label>Kurvenanpassung<select id="toOrder">'+opts([[1,'Linear'],[2,'Quadratisch'],[3,'Kubisch']],settings.order)+'</select></label><label>Samples pro Messpunkt<select id="toSamples">'+opts([5,9,13,21].map(n=>[n,n]),settings.samples)+'</select></label></div><details><summary>Erweiterte Messoptionen</summary><div class="gw-fields gw-3">'+num('toSpreadS','Max. ADC_S-Streuung [Digits]',settings.spreadS,'min="1" max="1000"')+num('toSpreadT','Max. ADC_T-Streuung [Digits]',settings.spreadT,'min="1" max="1000"')+num('toTolerance','Referenztoleranz [K]',settings.tolerance,'min=".01" max="5" step=".01"')+'</div>'+num('toSpan','ADC_S-Vollspanne [Digits] (optional für %FS/K)',settings.span,'min="1" step="any"')+'</details></section><div class="gw-summary"><label class="toggle"><input id="toUseTke" type="checkbox" '+(settings.useTypicalTke?'checked':'')+'> Typischen TK E des Produkts verwenden</label><div class="gw-fields gw-3" id="toTkeFields" '+(settings.useTypicalTke?'':'hidden')+'><label>TK E<input id="toTkeValue" type="number" step="any" value="'+(settings.useTypicalTke?root.ELMOS_CAL_DISPATCH.tkeFromPercent(settings.tkePercentPerK,settings.tkeUnit):'')+'" placeholder="−0.025"></label><label>Einheit<select id="toTkeUnit">'+opts(Object.keys(root.ELMOS_CAL_DISPATCH.tkeUnits).map(u=>[u,u]),settings.tkeUnit||'%/K')+'</select></label></div><p id="toTkeNote" class="small muted" '+(settings.useTypicalTke?'':'hidden')+'>Produktvorgabe, nicht gemessen. Bestehender linearer Druckabgleich erforderlich; Druckkorrektur am konstanten Referenzdruck. Keine separate TK-E-Prüfung.</p></div><div class="gw-summary" id="toPreview"></div><p class="muted small">Temperatur-AFE im RAM einstellen; dauerhaftes Speichern nach bestandener DSP-Prüfung möglich.</p>';
}
function preview(){if($('toTkeFields')){$('toTkeFields').hidden=!$('toUseTke').checked;$('toTkeNote').hidden=!$('toUseTke').checked;}try{const s=readSettings(),t=validate(s);$('toPreview').textContent=t.length+' Messungen: '+t.map(p=>p.target+' °C').join(' → ')+(s.cycle==='both'?' · Vergleich wiederholter Temperaturpunkte':'');$('toNext').disabled=false;}catch(e){$('toPreview').textContent=e.message;$('toNext').disabled=true}}
function sourceSetup(){
 if(settings.source==='bridge')return '<div class="gw-summary"><strong>Temperatur-AFE · Brücke / PTC</strong><div class="gw-fields gw-3" style="margin:8px 0"><div><small class="muted">RPGA / Verstärkung</small><div><strong id="toBridgeGain">—</strong></div></div><div><small class="muted">Brückenversorgung (nominal)</small><div><strong id="toBridgeSupply">—</strong></div></div><div><small class="muted">ADC_T / Messprofil</small><div><strong id="toBridgeAdc">—</strong></div></div></div><div id="toAutoResult" role="status" aria-live="polite"></div><p class="small muted" id="toAfeChoiceHint"></p><details><summary>Messparameter und Sicherheit</summary><p id="toBridgeRegisters" class="small muted">Noch nicht ausgelesen.</p><p class="small muted">Nur am Prüfplatz. Auto-AFE verändert das RAM, nicht das NVM. Die Verstärkung bleibt während der Messreihe konstant.</p></details></div>';
 if(settings.source!=='external')return '';
 const input=(id,label,v)=>'<label>'+label+'<input type="number" id="'+id+'" step="any" value="'+v+'"></label>';
 return '<details id="toSetup" open><summary>EOC-Temperatur-AFE · Einstellungen (nur bei Quellenwechsel)</summary><p>Nur am Prüfplatz. Werte des realen Sensors eingeben.</p><div class="gw-fields gw-3">'+input('toEocMv','EOC-Spannung bei 25 °C [mV]',650)+input('toEocSlope','EOC-Steigung [mV/K]',-1.8)+input('toEocTol','EOC-Toleranz [mV]',10)+'</div><p class="small muted">EOC nur mit extern versorgtem, passendem Sensor; interne Stromquelle bleibt aus. Ursprüngliches RAM-Profil vor Verlassen wiederherstellen.</p></details>';
}
function renderBridgeProfile(p){
  const ids=['toBridgeGain','toBridgeSupply','toBridgeAdc','toBridgeRegisters'];
  if(!$(ids[0]))return;
  const put=(id,v)=>{if($(id).textContent!==v)$(id).textContent=v;};
  const profile=p?.profile,a=profile?.[26],b=profile?.[30],en=profile?.[4];
  if(!p||p.source!=='bridge'||![a,b,en].every(Number.isInteger)){ids.forEach(id=>put(id,'—'));return;}
  const code=(a>>4)&15,A=typeof ELMOS_TEMPERATURE_AFE!=='undefined'?ELMOS_TEMPERATURE_AFE:null;
  const g=A?.rpga(code),svdd=A?.SUPPLIES[a&3];
  put(ids[0],'Code '+code+(g?' · G1 '+fmt(g.g1,3)+' × G2 '+g.g2:''));
  put(ids[1],Number.isFinite(svdd)?fmt(svdd,1)+' V':'—');
  const measured=autoAfeEvidence?.measurement;
  const raw=measured&&Number.isFinite(measured.adc)?fmt(measured.adc,0):$('liveAdcT')?.textContent||'—';
  put(ids[2],raw+' Digits · Periode '+p.period);
  const hex=w=>'0x'+w.toString(16).toUpperCase().padStart(4,'0');
  put(ids[3],'I/U nominal: '+(g?fmt(g.i2u,1)+' Ω':'—')+' · TPGA1-Code '+((b>>2)&3)+' · TPGA2-Code '+((b>>4)&3)+' · CFG_AFE0 '+hex(a)+' · CFG_AFE2 '+hex(b)+' · CFG_EN '+hex(en)+' · '+settings.samples+' Samples/Punkt · ADC_T-Streuung max. '+settings.spreadT+' Digits');
 }
 function autoAfeMatches(p){return !!(p&&autoAfeEvidence&&p.uid===autoAfeEvidence.uid&&JSON.stringify(p.profile)===JSON.stringify(autoAfeEvidence.profile));}
function canSkipAfe(p){return !!(sourceMatches(p)&&p.previousAfe===true&&p.reuseAfe===true);}
function readySource(p){return sourceMatches(p)&&(settings.source!=='bridge'||autoAfeMatches(p)||canSkipAfe(p));}
function sourceMatches(p){return p&&p.sourceReady&&p.pressureReady&&[1,2].includes(p.period)&&(settings.source==='auto'||p.source===settings.source)}
async function inspectSource(configure=false){
 if(busy)return;
 const api=sourceApi();
 if(!api){status('Quellenprüfung nicht verfügbar. Seite neu laden.');return false}
 let attemptedSetup=false;
 busy=true;sourceProof=null;verifiedUid=null;sync();status('Temperaturquelle wird geprüft …');
 try{
  if(configure){
   if(points.some(Boolean)||temporaryProfile)throw Error('Zuerst laufende Messreihe abschliessen und RAM-Profil zurücksetzen.');
   const num=id=>$(id).valueAsNumber;
   const model={source:settings.source,minTemp:settings.min,maxTemp:settings.max};
   let anchor=null;
   if(settings.source==='bridge'){model.autoMeasured=true;}
   else{anchor=25;Object.assign(model,{eocMv:num('toEocMv'),eocSlope:num('toEocSlope'),eocTolerance:num('toEocTol'),eocBias:0});if(![model.eocMv,model.eocSlope,model.eocTolerance].every(finite))throw Error('EOC-Modell prüfen.');}
   const before=await api.inspect({loadStored:true});
   if(model.autoMeasured||!sourceMatches(before)){
    temporaryProfile=true;attemptedSetup=true;
    sourceProof=await api.configure(model,anchor,status);
    if(model.autoMeasured){
     if(!sourceProof.setup?.measurement||!sourceProof.setup?.finalProbe?.valid)throw Error('Auto-AFE-Ergebnis nicht bestätigt.');
     autoAfeEvidence={uid:sourceProof.uid,profile:sourceProof.profile,...sourceProof.setup};
    }else if(model.source==='external'){autoAfeEvidence={uid:sourceProof.uid,profile:sourceProof.profile,model,anchor,...sourceProof.setup};}
   }else sourceProof=before;
  }else sourceProof=await api.inspect({loadStored:settings.source==='bridge'});
  if(!sourceMatches(sourceProof))throw Error('Aktive Quelle: '+(sourceNames[sourceProof.source]||sourceProof.source)+'. Gewählte Quelle oder ADC-Messmodus nicht bestätigt. Temperatur-AFE einstellen bzw. bestehendes Sensorprofil prüfen.');
  if(identity&&(identity.uid!==sourceProof.uid||JSON.stringify(identity.profile)!==JSON.stringify(sourceProof.profile)))throw Error('Messprofil passt nicht zu bisherigen Punkten.');
  status(settings.source==='bridge'&&canSkipAfe(sourceProof)?'Vorhandene AFE bestätigt.':settings.source==='bridge'&&!autoAfeMatches(sourceProof)?(sourceProof.afeReason||'Auto-AFE starten.'):'Bestätigt: '+sourceNames[sourceProof.source]+' · ADC_T.');
  return readySource(sourceProof);
 }catch(e){
  sourceProof=null;let message=e.message||String(e);
  if(attemptedSetup){try{await api.restore();temporaryProfile=false;autoAfeEvidence=null;message+=' · Original-RAM wiederhergestellt bzw. unverändert.';}catch(restoreError){message+=' · RAM-Rücksetzung nicht bestätigt: '+restoreError.message;}}
  status(message);return false;
 }
 finally{busy=false;sync();}
}
async function restoreProfile(){
 if(completion?.phase==='pending'||nvmSaved&&!nvmSafe){status('NVM-Schreibzustand zuerst lesend klären. Kein Neustart.');return false;}if(!temporaryProfile&&!nvmVerification||nvmSaved)return true;
 busy=true;sync();status('Ursprüngliches Temperatur-AFE wird wiederhergestellt …');
 try{await sourceApi().restore();temporaryProfile=false;nvmVerification=null;proofSession=null;sourceProof=null;verifiedUid=null;status('RAM-Profil wiederhergestellt.');return true}
 catch(e){status('RAM-Rücksetzung nicht bestätigt: '+e.message);return false}
 finally{busy=false;sync()}
}
function pressureFailure(d){return 'Druck-Vorprüfung fehlgeschlagen: '+d.reasons.join(' · ')+' Tatsächlichen Referenzdruck und bestehenden Druckabgleich prüfen. Kein NVM-Schreiben.';}
function prepare(){return '<div class="gw-columns"><section class="gw-tile gw-control"><h3>Sensor und Temperatur-AFE</h3><p id="toConnection"></p><p>Gewählte Quelle: <strong>'+sourceNames[settings.source]+'</strong></p><p id="toSourceStatus">Quelle noch nicht geprüft.</p><button id="toRestore" type="button" hidden>Original-RAM wiederherstellen</button><details id="toPressureDetails"><summary>Druck-Vorprüfung und Diagnose</summary><p id="toPressureStatus" class="small muted">Noch nicht geprüft.</p><button id="toPrepJson" type="button">Diagnose-JSON exportieren</button></details>'+sourceSetup()+'<details><summary>Vorprüfung und NVM-Schutz</summary><p class="small muted">Druck- und Temperatur-ADC müssen aktiv sein. Original-NVM und Startfreigabe werden geprüft; bei Bedarf kontrollierter Neustart. Temporäres AFE kann den Ausgang bis zur Rücksetzung verändern.</p></details></section><section class="gw-tile"><h3>Referenzbedingungen</h3><p>Druck konstant halten · externe Referenztemperatur · thermisches Gleichgewicht abwarten.</p><details><summary>Referenzdruck</summary><p>Differenzdruck: beide Anschlüsse auf gleichem Druck. Absolutdruck: tatsächlichen Referenzdruck berücksichtigen.</p></details><div class="gw-summary"><strong>Messfolge</strong><p>'+targets.map(p=>p.target+' °C').join(' → ')+'</p></div></section></div>'}
function table(){return '<div style="overflow:auto"><table style="width:100%;text-align:right"><thead><tr><th>Punkt</th><th>Soll °C</th><th>Ist °C</th><th>ADC_S</th><th>ADC_T</th><th>ADC_TC*</th><th>Streuung S/T</th></tr></thead><tbody>'+targets.map((t,i)=>{const p=points[i];return '<tr><td style="text-align:left">'+(i+1)+' · '+t.direction+(p?' ✓':'')+'</td><td>'+t.target+'</td><td>'+fmt(p?.temperature)+'</td><td>'+fmt(p?.adcS)+'</td><td>'+fmt(p?.adcT)+'</td><td>'+fmt(p?.adcTC)+'</td><td>'+(p?p.spreadS+' / '+p.spreadT:'—')+'</td></tr>'}).join('')+'</tbody></table></div><p class="muted small">* ADC_TC: begleitender Registerwert; nicht separat auf frische Konversion geprüft.</p>'}
function measurement(){
 const t=targets[index];
 const nav=targets.map((p,i)=>'<button type="button" data-to-point="'+i+'" class="'+(i===index?'gw-selected ':'')+(points[i]?'gw-done':'gw-pending')+'" aria-current="'+(i===index?'step':'false')+'"><span class="gw-point-nav-label">'+(i+1)+' · '+p.target+' °C</span><br><span class="gw-point-nav-state">'+(points[i]?'Aufgenommen':'Offen')+' · '+p.direction+'</span>'+(points[i]?'<br><span class="gw-point-nav-data">Ist '+fmt(points[i].temperature,2)+' °C · ADC_T '+fmt(points[i].adcT,0)+'</span>':'')+'</button>').join('');
 return '<div class="gw-points-layout"><div class="gw-point-nav">'+nav+'</div><section class="gw-tile gw-control"><div class="gw-summary gw-next-point"><strong>Messpunkt '+(index+1)+' / '+targets.length+' · '+t.direction+'</strong><p>'+points.filter(Boolean).length+' von '+targets.length+' aufgenommen</p></div><div class="gw-fields gw-3"><label>Temperatur Soll [°C]<strong class="reference-value">'+t.target+'</strong></label><label>Referenz Ist [°C]<input id="toRef" type="number" min="-40" max="125" step=".01" value="'+referenceValue(t,points[index],reference)+'"></label><label>Sensor-UID<strong id="toConnection" class="reference-value"></strong></label></div><div class="gw-fields gw-3"><div class="gw-summary">ADC_S live <strong id="toLiveS">—</strong></div><div class="gw-summary">ADC_T live <strong id="toLiveT">—</strong></div><div class="gw-summary">SSC-Temperatur <strong id="toLiveC">—</strong></div></div><div class="gw-panel-actions"><button id="toCapture" type="button" class="primary">'+(points[index]?'Messpunkt erneut aufnehmen':'Messpunkt aufnehmen')+'</button><button id="toPrevPoint" type="button" hidden>Vorheriger Punkt</button><button id="toNextPoint" type="button" hidden>Nächster Punkt</button></div></section></div><details class="gw-inline-help"><summary>Messdaten &amp; Export</summary>'+table()+'<div class="gw-panel-actions"><button id="toPartialJson" type="button">Zwischenstand exportieren</button></div></details><details class="gw-inline-help"><summary>Hinweise zur Referenzmessung</summary><p>Referenztemperatur bei Bedarf korrigieren. Temperatur und Druck stabilisieren, danach Messpunkt aufnehmen. UID, ADC-Sättigung und Streuung werden geprüft.</p></details>';
}
function reviewMarkup(){
 const hex=w=>'0x'+w.toString(16).toUpperCase().padStart(4,'0');
 const temps=[...new Set(points.filter(Boolean).map(p=>p.temperature))].sort((a,b)=>a-b);
 let a=temps[0],b=temps[1];for(let i=1;i<temps.length;i++)if(temps[i]-temps[i-1]>b-a){a=temps[i-1];b=temps[i]}
 const ref=verifyRefDraft??Math.round((a+b)*50)/100;
 const lower=temps[0],upper=temps[temps.length-1];
 return '<section class="gw-tile gw-control to-action"><h3>'+ (nvmSaved?'NVM gespeichert':nvmVerification?'DSP-Prüfung bestanden':'Temperaturabgleich abschliessen')+'</h3>'+(nvmSaved?(demoMode()?'<p>DEMO · NVM-Rücklesung simuliert.</p>':'<p>64/64 NVM-Wörter rückgelesen und verifiziert. Neustart und Funktionsprüfung noch erforderlich.</p>'):step===3?(settings.mode==='zero'&&!settings.useTypicalTke?'<p>Nur TK0: permanente Speicherung noch nicht freigegeben. Temperatur + TK0 verwenden.</p>':nvmVerification?'<p class="small">Prüfpunkt '+fmt(nvmVerification.referenceC)+' °C · '+(nvmVerification.nvmBlock?'Startfreigabe fehlt':'Bereit zum Speichern')+(nvmVerification.extrapolation?' · Extrapolation':'')+'</p>'+(nvmVerification.nvmBlock?'<p class="small muted">NVM gesperrt: '+nvmVerification.nvmBlock+' Die Messpunkte bleiben erhalten. Sensor bei der angegebenen Prüftemperatur und konstantem Druck halten. Kein NVM geschrieben.</p><button class="primary" id="toRetryStart" type="button">Startfreigabe herstellen &amp; DSP erneut prüfen</button><button id="toRecheck" type="button">Prüfung zurücksetzen</button>':'<button class="primary" id="toSaveNvm" type="button">NVM speichern</button><button id="toRecheck" type="button">Erneut prüfen</button>'):'<p class="small muted">Abgleich: '+lower+' bis '+upper+' °C · Referenz frei wählbar (−40 bis 125 °C). Sensorgrenzwerte beachten, Druck konstant halten.</p><div class="gw-fields gw-3"><label>Prüftemperatur [°C]<input type="number" min="-40" max="125" step="any" id="toVerifyRef" value="'+ref+'"></label><button class="primary" id="toVerifyNvm" type="button">DSP prüfen</button></div><p class="small muted" id="toVerifyRange"></p>'):'<p>Messreihe ohne NVM-Schreiben abgeschlossen.</p>')+(step===3&&!nvmVerification?'<details class="gw-inline-help"><summary>NVM-Zielplan (optional)</summary><button id="toNvmReview" type="button">Zielplan berechnen</button></details>':'')+(nvmReview?'<details><summary>'+nvmReview.changes.length+' geänderte NVM-Wörter</summary><table style="width:100%"><thead><tr><th>Wort</th><th>Original</th><th>Ziel</th></tr></thead><tbody>'+nvmReview.changes.map(c=>'<tr><td>'+c.index+'</td><td>'+hex(c.from)+'</td><td>'+hex(c.to)+'</td></tr>').join('')+'</tbody></table><button type="button" id="toNvmExport">Zielplan exportieren</button></details>':'')+'</section>';
}
function updateVerifyRange(){
 const field=$('toVerifyRef'),hint=$('toVerifyRange');if(!field||!hint)return;
 const v=field.valueAsNumber,temps=points.filter(Boolean).map(p=>p.temperature),lo=Math.min(...temps),hi=Math.max(...temps);
 hint.textContent=!finite(v)||v< -40||v>125?'Gültige Referenztemperatur zwischen −40 und 125 °C eingeben.':v<lo||v>hi?'Ausserhalb des Abgleichbereichs: Extrapolation. DSP, ADC und Messgrenzen werden weiterhin geprüft.':'Innerhalb des Abgleichbereichs.';
}
async function verifyNvm(){
 if(busy)return;
 const ref=$('toVerifyRef').valueAsNumber;
 verifyRefDraft=$('toVerifyRef').value;
 if(!finite(ref)||ref< -40||ref>125){status('Prüftemperatur zwischen −40 und 125 °C eingeben.');return;}
 busy=true;sync();status('Koeffizienten werden berechnet und am DSP geprüft …');
 try{nvmVerification=await sourceApi().verifyNvm(identity,points.filter(Boolean),settings,ref,status);lastFailure=null;proofSession=state().connectionSession;temporaryProfile=true;status('DSP-Prüfung bestanden'+(nvmVerification.extrapolation?' (Extrapolation)':'')+(nvmVerification.nvmBlock?'. NVM noch gesperrt: '+nvmVerification.nvmBlock:'. NVM speichern ist freigegeben.'));}
 catch(e){lastFailure={stage:'DSP-Prüfung',message:e.message,referenceC:ref,at:new Date().toISOString(),diagnostic:e.temperatureDiagnostic||null};status('DSP-Prüfung fehlgeschlagen: '+e.message)}
 finally{busy=false;render();}
}
async function retryStart(){
 if(busy||!currentProof()||!nvmVerification?.nvmBlock||nvmSaved)return;
 const proof=nvmVerification;
 busy=true;sync();status('Startfreigabe wird hergestellt. Messpunkte bleiben erhalten …');
 try{
  nvmVerification=await sourceApi().retryStart(identity,points.filter(Boolean),settings,proof.referenceC,proof.original,autoAfeEvidence,status);lastFailure=null;proofSession=state().connectionSession;
  temporaryProfile=true;
  status(nvmVerification.nvmBlock?'NVM noch gesperrt: '+nvmVerification.nvmBlock:'DSP erneut geprüft. NVM speichern ist freigegeben.');
 }catch(e){nvmVerification=proof;lastFailure={stage:'Startfreigabe/DSP',message:e.message,referenceC:proof.referenceC,at:new Date().toISOString(),diagnostic:e.temperatureDiagnostic||null};status('Startfreigabe nicht hergestellt: '+e.message+' · Messpunkte bleiben erhalten.');}
 finally{busy=false;render();}
}
async function saveNvm(){
 if(busy||!currentProof()||nvmVerification.nvmBlock||nvmSaved||completion?.phase==='pending')return;
 const target=nvmVerification.settling?.target; if(!demoMode()&&(!Array.isArray(target)||target.length!==64)){status('Vollständiges Ziel-NVM fehlt. DSP erneut prüfen.');return;}
 completion={uid:identity.uid,phase:'pending',safe:false,target:demoMode()?null:target,original:nvmVerification.original,referenceC:nvmVerification.referenceC,evidence:{referenceC:nvmVerification.referenceC,readings:nvmVerification.readings,settling:nvmVerification.settling},at:new Date().toISOString()};persist();if(storageWarning&&!demoMode()){completion=null;status('Zwischenstand konnte nicht gesichert werden. Kein NVM-Schreiben.');return;}
 busy=true;sync();status('Original-NVM sichern, schreiben und rücklesen …');
 try{const r=await sourceApi().saveNvm();if(r?.cancelled){completion=null;status('Speichern abgebrochen.');return;}if(!r?.verified)throw Error('NVM nicht bestätigt.');nvmSaved=true;nvmSafe=r.safeToRestart!==false;completion={...completion,phase:'written',safe:nvmSafe};temporaryProfile=!nvmSafe;step=4;status(demoMode()?'DEMO · NVM-Schreiben und Rücklesen simuliert.':nvmSafe?'NVM vollständig rückgelesen und verifiziert. Sensor kontrolliert neu starten und Ausgang prüfen.'+(r.archiveWarning?' Archivabschluss prüfen.':''):'NVM rückgelesen, Schreibsperre oder Journalabschluss nicht bestätigt. Kein Neustart; zuerst NVM-Recovery prüfen.');}
 catch(e){nvmSafe=false;step=4;status('Schreibzustand zuerst klären. Kein erneutes Schreiben. '+e.message)}
 finally{busy=false;render();}
}
async function buildReview(){
 if(busy)return;
 busy=true;nvmReview=null;sync();status('Original-NVM und DSP-Koeffizienten werden geprüft …');
 try{
  if(demoMode()){nvmReview={uid:identity.uid,changes:[],demo:true};status('DEMO · NVM-Zielplan simuliert; keine echten Registerwerte.');return;}const snapshot=await sourceApi().nvmReview(identity);
  nvmReview={...nvmCandidate(snapshot.original,snapshot.profile,points.filter(Boolean),settings,root.ELMOS_CAL_DISPATCH),uid:snapshot.uid};
  status('NVM-Zielplan berechnet. Noch keine Schreibfreigabe.');
 }catch(e){status('Kein NVM-Zielplan: '+e.message)}
 finally{busy=false;render();}
}
function displayedVerification(){
 const failed=(lastFailure?.stage==='DSP-Prüfung'||lastFailure?.stage==='Startfreigabe/DSP')?lastFailure:null;
 return nvmSaved?(nvmVerification||completion?.evidence):(failed&&(!nvmVerification||nvmVerification.nvmBlock)?failed:nvmVerification);
}
function verificationMarkup(){
 const proof=displayedVerification(),rows=verificationSeries(proof);
 if(!rows.length)return '<section class="gw-tile gw-verify-chart"><div class="gw-section-head"><div><h3>Prüfergebnis und Toleranz</h3><p>Noch keine DSP-Messwerte.</p></div></div><div class="gw-alert">Prüftemperatur wählen und DSP prüfen.</div></section>';
 const last=rows.at(-1),metrics=verificationDisplayMetrics(settings.mode),checks=verificationDisplayChecks(proof),passed=proof===nvmVerification&&!!nvmVerification&&(nvmSaved||currentProof()),historical=nvmSaved||proof===completion?.evidence;
 const statusLabel=historical?'Historisches Prüfergebnis':passed?'Bestanden':proof===nvmVerification?'Erneute Sitzungsprüfung erforderlich':'Nicht bestanden';
 const checkLabel=(ok)=>checks.complete?(ok?'OK':'Nicht bestätigt'):'Nicht vollständig geprüft';
 return '<section class="gw-tile gw-verify-chart"><div class="gw-section-head"><div><h3>Prüfergebnis und Toleranz</h3><p>'+statusLabel+' · '+rows.length+' Messungen</p></div></div><div class="gw-afe-kpis to-verification-kpis" data-count="'+metrics.length+'">'+metrics.map(({key,label,unit,limit})=>'<div data-verification-kpi="'+key+'"><span>'+label+'</span><strong>'+fmt(last[key],2)+' '+unit+'</strong><span>Toleranz ±'+limit+' '+unit+' · '+(finite(last[key])?(Math.abs(last[key])<=limit?'innerhalb':'ausserhalb'):'nicht bewertbar')+'</span></div>').join('')+'</div><div id="toVerificationPlots" class="gw-verify-side"></div><p class="small muted">ADC-Modell: '+checkLabel(checks.model)+' · Drucküberwachung: '+checkLabel(checks.pressure)+' · Stabilität: '+checkLabel(checks.window)+'</p><details class="gw-inline-help"><summary>Prüfdetails</summary><p>Modellabweichung: '+fmt(last.model,2)+' K (±1 K). Druckmodellabweichung: '+fmt(last.pressure,2)+' Digits (±100 Digits).</p><p>Freigabe: 5 aufeinanderfolgende gültige Messungen, Temperaturstreuung ≤ 0.5 K und bestätigtes Druckmodell. Die DSP-Freigabetoleranzen sind keine Produktspezifikation.</p></details></section>';
}
function verificationPlots(){
 const parent=$('toVerificationPlots');if(!parent)return;
 const rows=verificationSeries(displayedVerification());
 for(const {key,title,limit,unit} of verificationDisplayMetrics(settings.mode)){
  const wrap=doc.createElement('div');wrap.className='gw-summary';wrap.dataset.verificationMetric=key;const h=doc.createElement('strong');h.textContent=title+' ['+unit+']';wrap.append(h);
  const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 340 150');svg.setAttribute('style','width:100%;max-height:140px;display:block');svg.setAttribute('role','img');svg.setAttribute('aria-label',title+', Soll 0, Toleranz ±'+limit+' '+unit);
  const add=(tag,attrs,txt)=>{const e=doc.createElementNS(svg.namespaceURI,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);if(txt!==undefined)e.textContent=txt;svg.append(e);};
  const max=Math.max(limit*1.2,...rows.map(r=>finite(r[key])?Math.abs(r[key])*1.1:0)),minX=rows[0].x,maxX=rows[rows.length-1].x;
  const x=v=>54+272*(v-minX)/(maxX-minX||1),y=v=>65-49*v/max;
  add('rect',{x:54,y:y(limit),width:272,height:y(-limit)-y(limit),fill:'#309866',opacity:.16});
  for(const v of [-limit,0,limit]){add('line',{x1:54,x2:326,y1:y(v),y2:y(v),stroke:'currentColor',opacity:v===0?.65:.35,'stroke-dasharray':v===0?'':'4 3'});add('text',{x:48,y:y(v)+4,'text-anchor':'end','font-size':10,fill:'currentColor'},fmt(v));}
  let segment=[];const flush=()=>{if(segment.length>1)add('polyline',{points:segment.join(' '),fill:'none',stroke:'var(--blue,#2476ae)','stroke-width':1.8});segment=[];};
  for(const r of rows){if(!finite(r[key])){flush();continue;}segment.push(x(r.x)+','+y(r[key]));}flush();
  for(const r of rows)if(finite(r[key]))add('circle',{cx:x(r.x),cy:y(r[key]),r:2.8,fill:Math.abs(r[key])<=limit?'var(--blue,#2476ae)':'#c53b31',stroke:'currentColor','stroke-width':.4});
  add('text',{x:54,y:137,'font-size':10,fill:'currentColor'},fmt(minX,1)+' s');add('text',{x:326,y:137,'text-anchor':'end','font-size':10,fill:'currentColor'},fmt(maxX,1)+' s');wrap.append(svg);parent.append(wrap);
 }
}
function completionMarkup(){if(!completion)return '';const phase=completion.phase;return '<section class="gw-tile gw-control"><h3>NVM-Abschluss</h3><p>'+ (phase==='pending'?'Schreibzustand nicht bestätigt. Keine erneute Programmierung und kein Neustart.':phase==='bootVerified'?'Neustartprüfung bestanden. Elektrische Ausgangsfunktion separat am Prüfplatz verifizieren.':'NVM geschrieben und rückgelesen. '+(completion.safe?'Kontrollierten stromlosen Neustart durchführen und Sensor erneut verbinden.':'Schreibsperre oder Journalabschluss nicht bestätigt. Kein Neustart.'))+'</p>'+(phase==='written'&&completion.safe?'<button id="toPostBoot" type="button" class="primary">'+(demoMode()?'Neustart simulieren und prüfen':'Neustart bestätigen & prüfen')+'</button>':phase==='pending'||!completion.safe?'<p class="small muted">Messdaten und Zielbild bleiben erhalten. Keine erneute Programmierung.</p><button id="toRecoverNvm" type="button" class="primary">NVM-Zustand prüfen</button>':'')+'</section>';}
async function recoverPendingNvm(){if(busy||!completion||completion.phase==='bootVerified')return;busy=true;sync();try{const r=demoMode()?{classification:'original',safe:true}:await sourceApi().recoverNvm(completion,status);if(!r?.safe)throw Error('NVM-Zustand nicht bestätigt.');temporaryProfile=false;nvmVerification=null;proofSession=null;sourceProof=null;if(r.classification==='target'){completion={...completion,phase:'written',safe:true};nvmSaved=true;nvmSafe=true;status('Ziel-NVM bestätigt. Kein weiteres Schreiben; Neustartprüfung erforderlich.');}else if(r.classification==='original'){completion=null;nvmSaved=false;nvmSafe=true;step=1;notice='Original-NVM bestätigt. Messprofil erneut bestätigen; anschliessend DSP neu prüfen.';}else throw Error('NVM-Zustand ungeklärt.');}catch(e){status(e.message)}finally{busy=false;render()}}
async function checkPostBoot(){if(busy||completion?.phase!=='written'||!completion.safe)return;if(!demoMode()&&!confirm('Sensor war tatsächlich stromlos und wurde erneut verbunden?'))return;busy=true;sync();try{const r=demoMode()?{verified:true}:await sourceApi().postBoot(completion.uid,completion.target,true);if(!r?.verified)throw Error('Neustartprüfung nicht bestätigt.');completion={...completion,phase:'bootVerified',verifiedAt:new Date().toISOString()};status(demoMode()?'DEMO · Neustartprüfung bestanden (simuliert).':'Neustartprüfung bestanden. Elektrische Ausgangsfunktion separat prüfen.');}catch(e){status(e.message)}finally{busy=false;render()}}
function analysisMarkup(){const a=result(),p=a.pressure,t=a.temperature;
 const box=(label,v,unit)=>'<div class="stat"><small>'+label+'</small><strong>'+fmt(v)+'</strong><em>'+unit+'</em></div>';
 return '<div class="gw-columns to-verification-layout">'+(step===4&&completion?completionMarkup():reviewMarkup())+'<div class="gw-verify-side">'+verificationMarkup()+'</div></div>'+'<details class="gw-inline-help" id="toResults"><summary>Messdaten &amp; Kennlinien · '+points.filter(Boolean).length+' Punkte</summary><div class="gw-afe-kpis">'+(settings.mode!=='temp'?box('Mittlere ADC_S-Drift',p?.slope,'Digits/K')+box('TK0 (nur bei Nulldruck)',a.tk0PercentPerK,'%FS/K')+box('Max. Fit-Restfehler ADC_S',p?.maxResidual,'Digits'):'')+(settings.mode!=='zero'?box('Temperaturquelle ADC_T',t?.slope,'Digits/K')+box('Max. Temperatur-Fit-Restfehler',t?.maxResidual,'Digits'):'')+(settings.cycle==='both'?box('Max. Differenz Wiederholpunkte',a.repeatDifferenceS,'Digits · ADC_S'):'')+'</div><p class="small muted">'+('Temperaturquelle: '+(sourceNames[identity?.source]||'nicht bestätigt')+' · ADC_T.')+' · Polynom '+settings.order+'. Ordnung. '+(settings.useTypicalTke?'Typischer TK E: '+fmt(root.ELMOS_CAL_DISPATCH.tkeFromPercent(settings.tkePercentPerK,settings.tkeUnit),8)+' '+settings.tkeUnit+' (vorgegeben, nicht gemessen).':'Keine TKE-Ermittlung.')+'</p><div id="toPlots" class="gw-verify-side"></div>'+table()+'</details><details class="gw-inline-help" id="toExport"><summary>Export &amp; Diagnose</summary><div class="flex"><button id="toJson">JSON exportieren</button><button id="toCsv">CSV exportieren</button></div></details>'}
function plot(parent,key,f,title){
 if(!f)return;
 const data=points.filter(Boolean),xs=data.map(p=>p.temperature),lo=Math.min(...xs),hi=Math.max(...xs),curve=Array.from({length:61},(_,i)=>[lo+(hi-lo)*i/60,predict(f,lo+(hi-lo)*i/60)]),ys=data.map(p=>p[key]).concat(curve.map(p=>p[1])),min=Math.min(...ys),max=Math.max(...ys);
 const pad=max===min?Math.max(1,Math.abs(min)*0.0001):0;const ylo=min-pad,yhi=max+pad;const x=v=>68+530*(v-lo)/(hi-lo||1),y=v=>174-142*(v-ylo)/(yhi-ylo||1);
 const wrap=doc.createElement('div');wrap.className='gw-summary';const heading=doc.createElement('strong');heading.textContent=title;wrap.append(heading);
 const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 640 220');svg.setAttribute('style','width:100%;max-height:160px');svg.setAttribute('role','img');svg.setAttribute('aria-label',title);
 const el=(tag,attrs,txt)=>{const e=doc.createElementNS(svg.namespaceURI,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);if(txt!==undefined)e.textContent=txt;svg.append(e)};
 el('path',{d:'M68 24V174H608',stroke:'currentColor',fill:'none'});
 for(const v of [lo,(lo+hi)/2,hi])el('text',{x:x(v),y:194,fill:'currentColor','text-anchor':'middle','font-size':11},fmt(v,2));
 for(const v of [ylo,(ylo+yhi)/2,yhi])el('text',{x:63,y:y(v)+4,fill:'currentColor','text-anchor':'end','font-size':11},fmt(v,1));
 el('polyline',{points:curve.map(([a,b])=>x(a)+','+y(b)).join(' '),stroke:'var(--blue)',fill:'none','stroke-width':2});
 data.forEach(p=>el('circle',{cx:x(p.temperature),cy:y(p[key]),r:4,fill:'var(--blue)',stroke:'var(--ink)'}));
 el('text',{x:610,y:214,fill:'currentColor','text-anchor':'end','font-size':11},'Referenztemperatur [°C]');
 wrap.append(svg);parent.append(wrap);
}
function render(){
 if(!active())return;
 const demoDetailsOpen=!!$('toDemoOptions')?.open;
 slots.nav.innerHTML=steps.map((v,i)=>'<button type="button" class="gw-sideitem '+(step===i?'is-active':i<step?'is-done':'')+'" aria-current="'+(step===i?'step':'false')+'" disabled><span class="gw-no">'+(i+1)+'</span><span>'+v+'</span></button>').join('');
 slots.top.innerHTML='<span class="gw-kicker">Schritt '+(step+1)+' von '+steps.length+'</span><div class="gw-connection-top-actions"><span id="toChipStatus" class="gw-chipstatus"></span><button id="toConnect" class="gw-connection-link" type="button">Verbindung &amp; Diagnose</button></div>';
 slots.progress.innerHTML='<span style="width:'+((step+1)*100/steps.length)+'%"></span>';
 slots.heading.innerHTML='<div><h2 class="gw-title">'+headings[step]+'</h2><p class="gw-desc">'+['Temperaturquelle und Messfolge definieren.','Temperatur-AFE und Referenzbedingungen prüfen.','Referenztemperatur einstellen und stabile Messwerte aufnehmen.','Kennlinie und unabhängigen DSP-Prüfpunkt kontrollieren.','NVM- und Neustartstatus prüfen.'][step]+'</p></div><div class="gw-heading-actions"><button type="button" class="guided-home-top workspace-home" id="toHome" title="Zur Aufgabenauswahl" aria-label="Home"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg><span>Home</span></button></div>';
 host.innerHTML=(demoMode()?'<details id="toDemoOptions" class="gw-inline-help" '+(demoDetailsOpen?'open':'')+'><summary>Demo · Fehler und Wiedereinstiege testen</summary><p>Alle Messwerte und Schreibvorgänge sind simuliert.</p><div class="gw-panel-actions"><label class="toggle"><input type="checkbox" id="toDemoFail" '+(demoFail?'checked':'')+'> DSP-Prüffehler simulieren</label><button type="button" id="toDemoLink">'+(demoDisconnected?'Demo-Sensor verbinden':'Demo-Verbindung trennen')+'</button></div></details>':'')+(step===0?planning():step===1?prepare():step===2?measurement():step===3?analysisMarkup():'<div class="gw-summary"><strong>Messreihe abgeschlossen · '+points.filter(Boolean).length+' Messpunkte</strong><p>'+(completion?.phase==='pending'?'NVM-Schreibzustand ungeklärt.':nvmSaved?(demoMode()?'NVM-Speichern simuliert.':'Sensor-NVM gespeichert und rückgelesen.'):'Sensor-NVM unverändert.')+'</p></div>'+analysisMarkup()+'<div class="gw-panel-actions"><button id="toNew" type="button">Neue Temperaturmessreihe</button></div>');
 slots.footer.innerHTML='<small>E703.11 · Kalibrierassistent'+(demoMode()?' · Demo':'')+'</small><div class="gw-actions"><button id="toBack" type="button">Zurück</button>'+(step===1&&settings.source==='bridge'?'<button id="toSkipAfe" type="button" hidden>Temperatur-AFE neu einstellen</button>':'')+'<button id="toNext" class="primary" type="button">'+(step===4?'Fertig':step===3?'Ohne Speichern abschliessen':'Weiter')+'</button></div>';
 status(notice);
 if($('toDemoFail'))$('toDemoFail').onchange=()=>{demoFail=$('toDemoFail').checked;};if($('toDemoLink'))$('toDemoLink').onclick=()=>{if(busy)return;demoDisconnected=!demoDisconnected;if(!demoDisconnected)demoSession++;render();};
 $('toBack').onclick=back;$('toNext').onclick=()=>next((sourceProof?.pressureCoupled||canSkipAfe(sourceProof)||points.some(Boolean))&&step===1&&settings.source==='bridge'?'skip':'auto');$('toHome').onclick=()=>leave('home');$('toConnect').onclick=()=>leave('connection');
 if(step===0){if(points.some(Boolean)){const b=doc.createElement('button');b.type='button';b.textContent='Neue Messreihe';b.onclick=()=>{if(exported||confirm('Bisherige Messpunkte verwerfen?')){clear();render()}};$('toPreview').after(b);}host.querySelectorAll('[data-to-mode]').forEach(b=>b.onclick=()=>{$('toMode').value=b.dataset.toMode;host.querySelectorAll('[data-to-mode]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));preview()});$('toTkeUnit').dataset.previous=$('toTkeUnit').value;$('toTkeUnit').addEventListener('change',()=>{const u=$('toTkeUnit'),v=$('toTkeValue'),prev=u.dataset.previous;try{if(v.value!=='')v.value=String(root.ELMOS_CAL_DISPATCH.tkeFromPercent(root.ELMOS_CAL_DISPATCH.tkeToPercent(v.value,prev),u.value));u.dataset.previous=u.value;}catch(e){u.value=prev;}preview();});host.querySelectorAll('input,select').forEach(e=>e.addEventListener('input',preview));preview()}
 if(step===1){$('toRestore').onclick=()=>restoreProfile();$('toPrepJson').onclick=json;if($('toSkipAfe'))$('toSkipAfe').onclick=()=>{if(!busy)void next('auto');};}
 if(step===2){if(measurementSession===null||!identity)measurementSession=state().connectionSession;host.querySelectorAll('[data-to-point]').forEach(b=>b.onclick=()=>{if(!busy){index=Number(b.dataset.toPoint);reference=null;render();}});$('toCapture').onclick=capture;$('toRef').oninput=()=>{reference=$('toRef').value;sync();persist()};$('toPrevPoint').onclick=()=>move(-1);$('toNextPoint').onclick=()=>move(1);$('toPartialJson').onclick=json}
 if(step>=3){if($('toPostBoot'))$('toPostBoot').onclick=checkPostBoot;if($('toRecoverNvm'))$('toRecoverNvm').onclick=recoverPendingNvm;if($('toRecheck'))$('toRecheck').onclick=async()=>{if(busy||nvmSaved)return;if(!await restoreProfile())return;proofSession=null;step=1;notice='DSP-Prüfung zurückgesetzt. Messprofil bestätigen, danach Prüftemperatur erneut prüfen.';render();};verificationPlots();if($('toVerifyRef')){$('toVerifyRef').oninput=()=>{verifyRefDraft=$('toVerifyRef').value;updateVerifyRange();persist();};updateVerifyRange();}if($('toVerifyNvm'))$('toVerifyNvm').onclick=verifyNvm;if($('toSaveNvm'))$('toSaveNvm').onclick=saveNvm;if($('toRetryStart'))$('toRetryStart').onclick=retryStart;if($('toNvmReview'))$('toNvmReview').onclick=buildReview;if($('toNvmExport'))$('toNvmExport').onclick=()=>download('json',JSON.stringify(nvmReview,null,2),'application/json');$('toJson').onclick=json;$('toCsv').onclick=csv;const a=result();if(lastFailure&&!nvmVerification&&!nvmSaved)$('toExport').open=true;if(settings.mode!=='temp')plot($('toPlots'),'adcS',a.pressure,'Drucksignal ADC_S [Digits]');if(settings.mode!=='zero'||settings.useTypicalTke){plot($('toPlots'),'adcT',a.temperature,(sourceNames[identity?.source]||'ADC_T')+' · ADC_T [Digits]')}}
 if(storageWarning)status((notice?notice+' · ':'')+storageWarning);
 if(step===4&&completion?.phase==='pending')status(notice||'NVM-Zustand ungeklärt. Keine weiteren Schreibversuche.');
 if(step===4)$('toNew').onclick=()=>{if(nvmSafe&&(!completion||completion.phase==='bootVerified')&&(exported||confirm('Messreihe ohne Export verwerfen?'))){clear();render()}};
 sync();persist();
}
function sync(){
 if(!active())return;
 const s=state();if(step===2&&!busy&&s.chip&&identity&&s.uid===identity.uid&&measurementSession!==null&&s.connectionSession!==measurementSession){resumeIndex=index;resumeReference=reference;step=1;sourceProof=null;notice='Verbindung erneuert. Messprofil vor Fortsetzung bestätigen.';render();return;}
 const connected=!!s.chip&&!!s.uid,match=connected&&(!identity||s.uid===identity.uid);
 if($('toChipStatus')){$('toChipStatus').textContent=demoMode()?(connected?'Demo · Simulation':'Demo · getrennt'):connected?s.uid:'Nicht verbunden';$('toChipStatus').classList.toggle('is-offline',!match);}
 if($('toConnection'))$('toConnection').textContent=connected?s.uid+(match?'':' · andere Sensor-UID'):'Nicht verbunden';
 if($('toLiveS')&&demoMode()){const p=demoTemperatureSample(Number($('toRef')?.value)||0,demoSource(),demoInspect().profile);$('toLiveS').textContent=connected?p.adcS:'—';$('toLiveT').textContent=connected?p.adcT:'—';$('toLiveC').textContent=connected?fmt(Number($('toRef')?.value),2)+' °C':'—';}else if($('toLiveS')){$('toLiveS').textContent=connected?($('liveAdcS')?.textContent||'—'):'—';$('toLiveT').textContent=connected?($('liveAdcT')?.textContent||'—'):'—';$('toLiveC').textContent=connected?($('liveTempC')?.textContent||'—'):'—'}
 for(const id of ['toBack','toHome','toConnect','toDemoFail','toDemoLink'])if($(id))$(id).disabled=busy;
 if(step>=3){if($('toPostBoot'))$('toPostBoot').disabled=busy||!match||s.connectionBusy;if($('toRecoverNvm'))$('toRecoverNvm').disabled=busy||!match||s.connectionBusy;if(nvmVerification&&!nvmSaved&&!currentProof()&&!busy)status('Verbindung geändert. Alte DSP-Freigabe gesperrt. Erneut prüfen.');if($('toRecheck'))$('toRecheck').disabled=busy||!match||s.connectionBusy;if($('toSaveNvm'))$('toSaveNvm').title=currentProof()?'':'DSP-Prüfung nach Verbindungswechsel erneut erforderlich';$('toNext').classList.toggle('to-secondary',step===3);$('toBack').hidden=!!nvmVerification||nvmSaved;$('toBack').disabled=busy||nvmSaved||!!nvmVerification;$('toNext').disabled=busy||!nvmSafe||(step===4&&completion&&completion.phase!=='bootVerified');for(const id of ['toVerifyNvm','toVerifyRef','toSaveNvm','toRetryStart','toNvmReview','toNvmExport','toJson','toCsv','toNew'])if($(id))$(id).disabled=busy||(id==='toNew'&&(!nvmSafe||completion&&completion.phase!=='bootVerified'))||(['toSaveNvm','toRetryStart'].includes(id)&&!currentProof())||(['toVerifyNvm','toRetryStart','toNvmReview'].includes(id)&&(!match||s.connectionBusy));}
 if(step===1){
  const resuming=!!identity;
  const ready=readySource(sourceProof)&&sourceProof.uid===s.uid;
   const d=pressureEvidence.after||pressureEvidence.before;if($('toPressureStatus'))$('toPressureStatus').textContent=d?(d.ok?'Druck-Normalisierung bestätigt.':pressureFailure(d)):'Noch nicht geprüft.';
   if($('toPrepJson'))$('toPrepJson').disabled=busy||!d;if(d&&!d.ok&&$('toPressureDetails'))$('toPressureDetails').open=true;
  const configurable=['bridge','external'].includes(settings.source)&&!temporaryProfile&&!points.some(Boolean);
  $('toSourceStatus').textContent=ready?'Bestätigt: '+sourceNames[sourceProof.source]+' · ADC_T':busy?'Temperaturquelle wird geprüft …':'Quelle oder AFE noch nicht bestätigt.';
  $('toRestore').hidden=!temporaryProfile||ready;$('toRestore').disabled=busy||!match||s.connectionBusy;
   if($('toSkipAfe')){
    const proof=sourceProof?.uid===s.uid?sourceProof:null;
    const canReuse=canSkipAfe(proof),fresh=!identity&&!points.some(Boolean)&&!temporaryProfile&&!autoAfeMatches(proof);
    const offer=fresh&&!!proof&&(canReuse||proof.pressureCoupled);
    $('toSkipAfe').hidden=!offer;$('toSkipAfe').disabled=busy||!match||s.connectionBusy||!offer||!!(proof?.pressureCoupled&&settings.mode==='zero');
    $('toSkipAfe').textContent='Temperatur-AFE neu einstellen';
    $('toAfeChoiceHint').textContent=proof?.pressureCoupled?(settings.mode==='zero'?'Für einen RPGA-Wechsel auch Temperaturkennlinie abgleichen.':'Druck-AFE bleibt unverändert. Bei RPGA-Wechsel wird die Druckkompensation mit Vergleichsmessungen übertragen.'):canReuse?'Vorhandene AFE bestätigt. Übernehmen oder neu einstellen.':'Auto-AFE ermittelt die passende Verstärkung.';
   }
   renderBridgeProfile(sourceProof?.uid===s.uid?sourceProof:null);
   if($('toAutoResult')){const p=sourceProof?.uid===s.uid?sourceProof:null,m=autoAfeMatches(p)?autoAfeEvidence?.measurement:null;$('toAutoResult').textContent=m?'Auto-AFE geprüft · Gesamtwiderstand ≈ '+fmt(m.ohm,0)+' Ω':canSkipAfe(p)?'Gespeichertes Messprofil geprüft.':p?.afeReason||'';}
  if($('toSetup'))$('toSetup').hidden=ready;
  $('toNext').textContent=busy?'Prüfung läuft …':resuming?'Messreihe fortsetzen':settings.source==='bridge'?(points.some(Boolean)?'Messung fortsetzen':autoAfeMatches(sourceProof)?'Messung starten':(sourceProof?.pressureCoupled||canSkipAfe(sourceProof))?'AFE übernehmen & weiter':'Auto-AFE starten & weiter'):ready?'Messung starten':configurable?'Temperatur-AFE einstellen & weiter':'Erneut prüfen';
  $('toNext').disabled=busy||!match||s.connectionBusy||(!resuming&&settings.source==='bridge'&&sourceProof?.pressureCoupled&&!canSkipAfe(sourceProof));
 }
 if(step===2){
  host.querySelectorAll('[data-to-point]').forEach(b=>b.disabled=busy);
  for(const id of ['toCapture','toRef','toPrevPoint','toNextPoint'])$(id).disabled=busy;
  const t=$('toRef').valueAsNumber;
  $('toCapture').disabled=busy||!match||s.connectionBusy||!finite(t);
  $('toPrevPoint').disabled=busy||index===0;$('toNextPoint').disabled=busy||index===targets.length-1||!points[index];
  $('toNext').hidden=targets.some((_,i)=>!points[i]);$('toNext').disabled=busy;$('toNext').textContent='Zur Auswertung';
  $('toPartialJson').disabled=busy||!points.some(Boolean);
 }
}
async function leave(kind){
 if(busy||!await restoreProfile())return;
 if(step===0&&!points.some(Boolean))try{const draft=readSettings();validate(draft);settings=draft}catch(_){}
 persist();const cb=handlers;detach();if(kind==='home')cb?.home?.();else if(kind==='connection')cb?.connection?.();else cb?.back?.();
}
async function back(){if(busy||nvmVerification||nvmSaved)return;if(step===1&&temporaryProfile&&!await restoreProfile())return;if(step===0){leave('back');return}if(step===2){resumeIndex=index;resumeReference=reference;stable=false}step--;notice='';render()}
async function next(afeAction='auto'){
 if(busy)return;
 try{
 if(step===0){const s=readSettings(),t=validate(s);if(points.some(Boolean)&&JSON.stringify([physicalPlan(settings),t])!==JSON.stringify([physicalPlan(s),targets])){if(!confirm('Messplan geändert. Bisherige Punkte löschen?'))return;points=[];identity=null;exported=false;autoAfeEvidence=null;nvmReview=null;verifyRefDraft=null;}if(identity&&!points.some(Boolean)&&JSON.stringify([settings,targets])!==JSON.stringify([s,t])){identity=null;autoAfeEvidence=null;pressureEvidence={before:null,after:null,failedPoint:null};}if(JSON.stringify(settings)!==JSON.stringify(s)){nvmReview=null;verifyRefDraft=null;}settings=s;targets=t;index=Math.max(0,targets.findIndex((_,i)=>!points[i]));verifiedUid=null;sourceProof=null;step=1}
 else if(step===1){
  let s=state();
  // Re-entry never starts a new automatic AFE sweep for an existing series.
  if(identity){
   if(!s.chip||s.connectionBusy||s.uid!==identity.uid)throw Error('Ursprünglichen Sensor verbinden.');
   busy=true;sync();
   try{
    const api=sourceApi();
    let current=await api.inspect({loadStored:true});
    const original=pressureEvidence.after?.original||pressureEvidence.before?.original;
    if(JSON.stringify(current.profile)!==JSON.stringify(identity.profile)&&['bridge','external'].includes(identity.source)&&original&&autoAfeEvidence){
     const recovered=await api.resumeProfile(identity,original,autoAfeEvidence,settings,points.filter(Boolean).at(-1)?.temperature??targets[index]?.target??25,status);current=recovered.current;temporaryProfile=temporaryProfile||recovered.temporary;
    }
    if(current.uid!==identity.uid||!sourceMatches(current)||JSON.stringify(current.profile)!==JSON.stringify(identity.profile))throw Error('Messprofil nach Wiedereinstieg nicht identisch. Ursprüngliches AFE-Profil wiederherstellen; Messpunkte bleiben gespeichert.');
    sourceProof=current;
    if(settings.mode!=='zero'||settings.useTypicalTke){
     const fresh=await sourceApi().pressureDiagnostic(s.uid);
     if(!fresh.ok||original&&JSON.stringify(original)!==JSON.stringify(fresh.original))throw Error('Original-NVM oder Druckprofil verändert. Messreihe nicht fortsetzen.');
     pressureEvidence.after=fresh;
    }
    const all=targets.every((_,i)=>!!points[i]);
    measurementSession=state().connectionSession;step=all?3:2;index=resumeIndex??Math.max(0,targets.findIndex((_,i)=>!points[i]));reference=resumeReference;resumeIndex=null;resumeReference=null;
    notice='Sensor und Messprofil bestätigt. Gesicherte Messreihe wird fortgesetzt.';
   }catch(e){if(e.temperatureRestorePending)temporaryProfile=true;throw e;}finally{busy=false;}
   render();return;
  }
  const explicitAuto=settings.source==='bridge'&&afeAction!=='skip';
  if(!s.chip||s.connectionBusy||identity&&s.uid!==identity.uid)throw Error('Sensor zuerst verbinden.');
  if((settings.mode!=='zero'||settings.useTypicalTke)&&!points.some(Boolean)&&!temporaryProfile){
   busy=true;sync();
   try{await sourceApi().prepareStart(s.uid,status);sourceProof=null;verifiedUid=null;pressureEvidence.after=null;status('Druck-Normalisierung vor Auto-AFE prüfen …');pressureEvidence.before=await sourceApi().pressureDiagnostic(s.uid);if(!pressureEvidence.before.ok)throw Error(pressureFailure(pressureEvidence.before));}
   finally{busy=false;sync();}
   s=state();
  }
  if(settings.source==='bridge'){
   // The user's choice is captured before asynchronous NVM/startup checks.
   // Never fall back to automatic AFE writes when reuse was selected.
   if(!sourceProof||sourceProof.uid!==s.uid)await inspectSource(false);
   if(explicitAuto&&sourceProof?.pressureCoupled&&settings.mode==='zero')throw Error('RPGA-Wechsel benötigt auch die Temperaturkennlinie. Temperatur + TK0 oder Nur Temperaturkennlinie wählen.');
   if(explicitAuto&&!autoAfeMatches(sourceProof)){
    if(temporaryProfile||points.some(Boolean))throw Error('Laufende Messreihe: AFE darf nicht verändert werden.');
    if(!await inspectSource(true))return;
   }else if(!autoAfeMatches(sourceProof)&&!canSkipAfe(sourceProof)){
    throw Error('Gespeicherter früherer Abgleich oder AFE nicht bestätigt: '+(sourceProof?.afeReason||'Temperaturquelle, Messprofil oder Original-NVM prüfen.')+' Keine Auto-AFE ausgeführt.');
   }
   s=state();
  }else if(!readySource(sourceProof)||sourceProof.uid!==s.uid){
   if(!sourceProof)await inspectSource(false);
   const configure=settings.source==='external'&&!temporaryProfile&&!points.some(Boolean);
   if(!readySource(sourceProof)&&!await inspectSource(configure))return;
   s=state();
  }
  if(!readySource(sourceProof)||!s.chip||s.connectionBusy||sourceProof.uid!==s.uid||identity&&s.uid!==identity.uid)throw Error('Sensor oder Messprofil nicht bestätigt.');
  if(settings.mode!=='zero'||settings.useTypicalTke){
   busy=true;sync();status('Druck-Normalisierung mit aktivem Temperaturprofil prüfen …');
   try{pressureEvidence.after=await sourceApi().pressureDiagnostic(s.uid);if(!pressureEvidence.after.ok)throw Error(pressureFailure(pressureEvidence.after));}
   finally{busy=false;sync();}
  }
  identity={uid:sourceProof.uid,profile:sourceProof.profile,source:sourceProof.source,channel:sourceProof.channel};measurementSession=state().connectionSession;step=2;
 }
 else if(step===2){if(targets.some((_,i)=>!points[i]))throw Error('Alle Messpunkte aufnehmen.');const a=result();if(!a.pressure||!a.temperature)throw Error('Zu wenige unterschiedliche Ist-Temperaturen oder ungültiger Fit. Messpunkte prüfen.');step=3}
 else if(step===3){if(!await restoreProfile())return;step=4;}
 else {leave('home');return}
 notice='';reference=null;stable=false;render();if(step===1)void inspectSource();
 }catch(e){status(e.message);sync();}
}
function move(delta){if(busy)return;const n=index+delta;if(n>=0&&n<targets.length){index=n;reference=null;stable=false;notice='';render()}}
async function capture(){
 if(busy)return;
 const t=$('toRef').valueAsNumber,target=targets[index],s=state();
 if(!s.chip||!s.uid||s.connectionBusy||identity&&identity.uid!==s.uid){status('Sensor nicht bereit oder andere UID. Verbindung prüfen.');return}
 if(!finite(t)||t< -40||t>125||Math.abs(t-target.target)>settings.tolerance){status('Ist-Temperatur muss innerhalb '+settings.tolerance+' K der geplanten Temperatur liegen.');return}
 if(points[index]&&!confirm('Diesen Messpunkt ersetzen?'))return;
 busy=true;sync();status('UID, Messprofil und '+settings.samples+' frische ADC-Messungen werden geprüft …');
 try{const p=demoMode()?demoTemperatureSample(t,demoSource(),demoInspect().profile):await root.ELMOS_TEMPERATURE_ONLY_CAPTURE(identity||sourceProof,settings.samples,settings.source,settings.mode!=='zero'||!!settings.useTypicalTke);
 if(p.uid!==s.uid)throw Error('Sensor gewechselt.');
 if((settings.mode!=='zero'||settings.useTypicalTke)&&pressureEvidence.after?.uid===p.uid){const proof=p.pressureProof;if(!proof?.ok){pressureEvidence.failedPoint={...p,temperature:t};throw Error('Druck-Normalisierung am Messpunkt nicht durch sättigungsfreie DSP-Messung bestätigt. Referenzdruck und Druckabgleich prüfen.');}}
 if(p.spreadS>settings.spreadS||p.spreadT>settings.spreadT)throw Error('ADC-Streuung S/T '+p.spreadS+'/'+p.spreadT+' Digits über Grenzwert. Stabilisierung abwarten und wiederholen.');
 nvmReview=null;verifyRefDraft=null;identity=identity||{uid:p.uid,profile:p.profile,source:p.source,channel:p.channel};points[index]={...p,temperature:t,target:target.target,direction:target.direction};exported=false;
 status('Messpunkt '+(index+1)+' gespeichert.');stable=false;reference=t;
 const pending=targets.findIndex((_,i)=>!points[i]);
 if(pending>=0){index=pending;reference=null;}
 else {const a=result();if(a.pressure&&a.temperature){step=3;notice='Alle Messpunkte aufgenommen.';}else{status('Fit nicht möglich. Ist-Temperaturen der Messpunkte prüfen.');}}
 }catch(e){lastFailure={stage:'Messpunkt',message:String(e.message||e),referenceC:t,at:new Date().toISOString(),diagnostic:e.temperatureDiagnostic||null};status('Messpunkt nicht übernommen: '+String(e.message||e))}
 finally{busy=false;render()}
}
root.ELMOS_TEMPERATURE_ONLY={open,detach,active,sync,isBusy:()=>busy,hasTemporaryProfile:()=>temporaryProfile,hasPoints:()=>points.some(Boolean),buildNvmCandidate:nvmCandidate,pressureSampleEvidence,pressurePointEvidence,temperatureVerificationWindow,bridgeInputEvidence,calibrationTemperatureInput,pressureTemperatureCoupled,bridgeRpgaTransferEligible,bridgeRpgaTransferNeeded,originalAfePoint,remapPressurePolynomial,checkRpgaTransfer};
})(typeof window==='undefined'?null:window);
