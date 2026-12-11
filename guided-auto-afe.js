'use strict';
// Guided pressure AFE only. Pure candidate model + manual reference pressure workflow.
// Never writes NVM; all RAM access goes through existing guarded app APIs.
const ELMOS_AUTO_AFE_MODEL=(()=>{
 const g1=[3.5,6,8.5,11],g2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10];
 const valid=v=>Number.isFinite(v)&&v>-32768&&v<32767;
 const num=v=>Number.isFinite(v)?Number(v.toFixed(2)).toLocaleString('de-CH'):'nicht verfügbar';
 const endpoints=(lo,hi)=>'ADC_S unten '+num(lo)+' / oben '+num(hi)+' Digits; Differenz '+num(Math.abs(hi-lo))+' Digits.';
 const peak=(a,b)=>Math.max(Math.abs(a),Math.abs(b));
 const same=(a,b)=>!!a&&!!b&&['pga1','pga2','offset','bridgeInvert'].every(k=>a[k]===b[k]);
 function candidates({lo,hi,offsetSlope,base,limit=32000,explainEmpty=false}){
  const problems=[];
  if(!valid(lo)||!valid(hi))problems.push('AFE-01: Mindestens ein Referenzpunkt fehlt oder liegt an der digitalen ADC-Grenze (−32’768 / +32’767).');
  if(valid(lo)&&valid(hi)&&Math.abs(hi-lo)<10)problems.push('AFE-02: Druckreaktion zu klein: '+num(Math.abs(hi-lo))+' von mindestens 10 Digits bei der Basisverstärkung.');
  if(!Number.isFinite(offsetSlope)||Math.abs(offsetSlope)<10)problems.push('AFE-03: Offset-Modell nicht plausibel: '+num(offsetSlope)+' Digits pro Offset-Schritt vor PGA2; Betrag mindestens 10.');
  if(!Number.isInteger(limit)||limit<4000||limit>32000)problems.push('AFE-04: ADC-Ziel '+num(limit)+' Digits ungültig; zulässig 4’000 bis 32’000.');
  if(problems.length)throw Error(problems.join(' ')+' '+endpoints(lo,hi)+' Druckreferenzen, Brückensignal und mechanische Vorspannung/Verkippung prüfen; Ursache nicht eindeutig nachgewiesen.');
  const scale=g2[base.pga2],a=(lo/scale-base.offset*offsetSlope)/g1[base.pga1],b=(hi/scale-base.offset*offsetSlope)/g1[base.pga1];
  const invert=hi>lo?base.bridgeInvert:1-base.bridgeInvert,sign=invert===base.bridgeInvert?1:-1;
  const result=[];let maxHubInTarget=0,minPeakWithHub=Infinity;
  for(let i=0;i<g1.length;i++)for(let j=0;j<g2.length;j++)for(let o=-8;o<=8;o++){
   const x=(a*sign*g1[i]+o*offsetSlope)*g2[j],y=(b*sign*g1[i]+o*offsetSlope)*g2[j];
   if(y>x&&peak(x,y)<=limit)maxHubInTarget=Math.max(maxHubInTarget,y-x);
   if(y-x>=4000)minPeakWithHub=Math.min(minPeakWithHub,peak(x,y));
   if(y>x&&peak(x,y)<=limit&&y-x>=4000)result.push({gain:{pga1:i,pga2:j,offset:o,bridgeInvert:invert},lo:x,hi:y,hub:y-x,peak:peak(x,y)});
  }
  if(!result.length&&explainEmpty)throw Error('AFE-05: Keine passende PGA-/Offset-Kombination. '+endpoints(lo,hi)+' Bei ADC-Ziel ±'+num(limit)+' Digits ist der maximal berechnete Hub '+num(maxHubInTarget)+' Digits (gefordert ≥ 4’000). '+(Number.isFinite(minPeakWithHub)?'Kleinste berechnete Spitzenaussteuerung für ausreichenden Hub: '+num(minPeakWithHub)+' Digits. ':'Kein modellierter Hub von 4’000 Digits erreichbar. ')+'Mögliche Ursachen: zu grosser Brückenoffset, mechanische Verkippung/Vorspannung oder zu geringe Druckreaktion. Sensor und Referenzdruck prüfen.');
  return result.sort((a,b)=>b.hub-a.hub||a.peak-b.peak||b.gain.pga1-a.gain.pga1);
 }
 function verify(lo,hi,plan,limit=32000){
  const hub=hi-lo,reserve=Math.min(lo+32768,32767-hi);
  const predicted=plan?.hub??hub;
  const deviation=Math.max(Math.abs(lo-(plan?.lo??lo)),Math.abs(hi-(plan?.hi??hi)));
  const tolerance=Math.max(500,predicted*0.05);
  return {ok:valid(lo)&&valid(hi)&&hub>=4000&&peak(lo,hi)<=limit&&deviation<=tolerance,lo,hi,hub,reserve,deviation,tolerance};
 }
 return {g1,g2,valid,peak,same,candidates,verify,endpoints,num};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_AUTO_AFE_MODEL;
if(typeof window!=='undefined')window.ELMOS_GUIDED_AUTO_AFE=(()=>{
 const M=ELMOS_AUTO_AFE_MODEL,$=id=>document.getElementById(id),api=()=>window.ELMOS_GUIDED_API;
 let mode='auto',phase=0,busy=false,run=null,error='',limit=32000,supply=0,empiricalRequested=false,fallbackSeed=null;
 const fmt=n=>Number.isFinite(n)?Math.round(n).toLocaleString('de-CH'):'—';
 function reference(){
  const lo=$('pmin')?.value,hi=$('pmax')?.value,kind=$('calUnit')?.value;
  const unit=kind==='custom'?$('calUnitOther')?.value?.trim():kind;
  const min=Number(lo),max=Number(hi);
  if(!lo?.trim()||!hi?.trim()||!unit||!Number.isFinite(min)||!Number.isFinite(max)||!(max>min)||!Number.isFinite(max-min))return null;
  return {min,max,unit,kind};
 }
 const referenceMatches=()=>!!run&&JSON.stringify(run.reference)===JSON.stringify(reference());
 const label=(r,high=false)=>r?(high?r.max:r.min)+' '+r.unit:'—';
 function identity(){const s=api()?.autoSession?.();return s?.chip&&s.uid?s:null;}
 function current(){const s=identity();if(!run||!s||s.uid!==run.session.uid||s.session!==run.session.session)throw Error('Sensor oder Verbindung geändert. Auto-AFE neu starten.');if(!referenceMatches())throw Error('Druckbereich oder Einheit geändert. Auto-AFE neu starten.');return s;}
 function profileMatches(s){return s&&run&&referenceMatches()&&s.uid===run.session.uid&&s.session===run.session.session&&s.svdd===supply&&JSON.stringify(s.filter)===JSON.stringify(run.filter)&&M.same(s.afe,run.gain);}
 function reset(){if(busy)return;mode='auto';phase=0;run=null;error='';limit=32000;supply=0;empiricalRequested=false;fallbackSeed=null;render();}
 function restart(){if(busy||unavailable())return;phase=0;run=null;error='';empiricalRequested=false;fallbackSeed=null;render();}
 function isBusy(){return busy;}
 function chartTarget(){if(mode!=='auto')return null;const v=Number($('gwAutoAfeLimit')?.value);return Number.isInteger(v)&&v>=4000&&v<=32000?v:limit;}
 function redrawTarget(){api()?.redraw?.();}
 function confirmed(){return !busy&&phase===3&&run?.verified?.ok===true&&profileMatches(identity());}
 function ready(){return !busy&&!!reference()&&(mode!=='auto'||confirmed());}
 function requireComplete(){const r=reference();if(!r)throw Error('Gültigen Druckbereich und Einheit eingeben.');if(!ready())throw Error('Auto-AFE zuerst vollständig bei '+label(r)+' und '+label(r,true)+' verifizieren oder auf Manuell wechseln.');}
 function mount(){
  const host=$('gwAutoAfe');if(!host)return;
  host.innerHTML='<div class="gw-afe-mode"><span id="gwAutoAfeModeLabel">AFE-Modus</span><div id="gwAutoAfeMode" class="gw-afe-mode-switch" role="group" aria-labelledby="gwAutoAfeModeLabel"><button type="button" data-afe-mode="manual" aria-pressed="false">Manuell</button><button type="button" data-afe-mode="auto" aria-pressed="true">Auto-AFE <small>Geführt</small></button></div></div><section id="gwAutoAfePanel" hidden><div class="gw-fields gw-3"><label>Brückenspannung<select id="gwAutoAfeSupply"><option value="0">2,4 V</option><option value="2">2,0 V</option><option value="1">1,6 V</option></select></label><label>ADC_S-Ziel (± Digits)<input id="gwAutoAfeLimit" type="number" min="4000" max="32000" step="100" value="32000"></label></div><div id="gwAutoAfePrompt" class="gw-auto-afe-prompt" aria-live="polite"><span id="gwAutoAfeStep"></span><strong id="gwAutoAfePressure"></strong><p id="gwAutoAfeInstruction"></p></div><div id="gwAutoAfeSummary" class="gw-auto-afe-summary" hidden></div><div class="gw-panel-actions"><button type="button" id="gwAutoAfeCapture" class="primary">Messpunkt aufnehmen</button><button type="button" id="gwAutoAfeRestart">Neu starten</button></div><p id="gwAutoAfeResult" class="gw-fieldnote" role="status" aria-live="polite"></p><p id="gwAutoAfeError" class="gw-afe-quality is-warning" role="alert" hidden></p></section>';
  for(const button of $('gwAutoAfeMode').querySelectorAll('button[data-afe-mode]'))button.onclick=()=>{const next=button.dataset.afeMode;if(busy||next===mode||!['manual','auto'].includes(next)||next==='auto'&&unavailable()&&!confirmed())return;if(phase>0&&phase<3&&!window.confirm('Auto-AFE verlassen? Die zuletzt bestätigte RAM-Einstellung bleibt erhalten.'))return;const keep=confirmed();mode=next;if(!keep){const changed=phase===3;phase=0;run=null;empiricalRequested=false;fallbackSeed=null;error=changed?'AFE-Einstellungen oder Sensor geändert. Auto-AFE neu prüfen.':'';}render();redrawTarget();};
  $('gwAutoAfeSupply').onchange=e=>{supply=Number(e.target.value);restart();};
  $('gwAutoAfeLimit').oninput=redrawTarget;
  $('gwAutoAfeLimit').onchange=e=>{const v=Number(e.target.value);if(!Number.isInteger(v)||v<4000||v>32000){e.target.value=String(limit);redrawTarget();return;}limit=v;if(phase===3||phase===1){phase=1;error='Neuen Zielbereich prüfen: '+label(reference(),true)+' anlegen. Ursprüngliche Rohpunkte werden erneut für die Auslegung verwendet.';}else if(phase>0)restart();render();redrawTarget();};
  $('gwAutoAfeCapture').onclick=()=>void capture();$('gwAutoAfeRestart').onclick=restart;for(const id of ['pmin','pmax','calUnit','calUnitOther'])$(id)?.addEventListener('change',sync);render();
 }
 function unavailable(){const s=api()?.state?.();return !!(s?.demo||s?.points?.length||s?.calStaged||s?.nvmDone);}
 function render(){
  const host=$('gwAutoAfe');if(!host||!$('gwAutoAfeMode'))return;
  if(!busy&&run&&!referenceMatches()){phase=0;run=null;empiricalRequested=false;fallbackSeed=null;error='Druckbereich oder Einheit geändert. Auto-AFE neu starten.';}
  const ref=reference();
  if(mode==='auto'&&!run&&unavailable())mode='manual';
  const auto=mode==='auto';for(const button of $('gwAutoAfeMode').querySelectorAll('button[data-afe-mode]')){button.setAttribute('aria-pressed',String(button.dataset.afeMode===mode));button.disabled=busy||(button.dataset.afeMode==='auto'&&unavailable()&&!confirmed());button.title=button.dataset.afeMode==='auto'&&unavailable()&&!confirmed()?'Auto-AFE nur vor der Messpunktaufnahme an einem realen Sensor verfügbar.':'';}
  $('gwAutoAfePanel').hidden=!auto;$('gwAFEPanel').hidden=auto;$('gwGain').hidden=auto;
  const page=$('gwPage3');page?.classList.toggle('gw-auto-afe-active',auto);page?.classList.toggle('gw-auto-afe-complete',auto&&phase===3);
  if(!auto)return;
  $('gwAutoAfeSupply').value=String(supply);if(document.activeElement!==$('gwAutoAfeLimit'))$('gwAutoAfeLimit').value=String(limit);
  $('gwAutoAfeSupply').disabled=busy||phase>0;$('gwAutoAfeLimit').disabled=busy||phase===2||unavailable();
  $('gwAutoAfeRestart').disabled=busy||phase===0||unavailable();$('gwAutoAfeCapture').disabled=busy||phase===3||unavailable()||!identity()||!ref;
  const empirical=empiricalRequested||run?.empirical;
  const instructions=[empirical?'Unteren Referenzdruck stabilisieren. Erweiterte reale AFE-Suche: PGA, Offset und Polarität messen. Kann mehrere Minuten dauern.':'Unteren Referenzdruck stabilisieren lassen. Bestehendes AFE und Offset-Modell erfassen.',empirical?'Oberen Referenzdruck stabilisieren. Reale AFE-Kandidaten am zweiten Endpunkt messen.':'Oberen Referenzdruck stabilisieren lassen. PGA, Offset und Polarität optimieren und den Endpunkt real prüfen.','Unteren Referenzdruck erneut stabilisieren lassen. Optimierten Endpunkt und Signalhub prüfen.','Die Werte wurden aus dem RAM rückgelesen.'];
  $('gwAutoAfeStep').textContent=phase===3?'':'Schritt '+(phase+1)+' von 3';
  $('gwAutoAfeInstruction').textContent=ref?instructions[phase]:'Zuerst einen gültigen Druckbereich und die Einheit definieren.';
  $('gwAutoAfePressure').textContent=phase===3?'✓ AFE bestätigt':label(ref,phase===1)+' Druck';
  $('gwAutoAfePrompt').classList.toggle('is-complete',phase===3);
  $('gwAutoAfeCapture').hidden=phase===3;
  $('gwAutoAfeCapture').textContent=busy?'Messung / AFE-Optimierung läuft …':phase===3?'Abgeschlossen':(label(ref,phase===1)+' aufnehmen');
  $('gwAutoAfeError').hidden=!error;$('gwAutoAfeError').textContent=error;
  const r=run?.verified,c=run?.candidate;
  renderSummary(r);
  $('gwAutoAfeResult').hidden=phase===3;
  $('gwAutoAfeResult').textContent=r&&phase===3?'ADC_S: '+fmt(r.lo)+' / '+fmt(r.hi)+' Digits · Hub '+fmt(r.hub)+' · kleinste digitale Reserve '+fmt(r.reserve)+' Digits':c?(c.source==='measured'?'Real gemessen: ':'Modellvorschlag: ')+fmt(c.lo)+' / '+fmt(c.hi)+' Digits · unteren Endpunkt erneut bestätigen.':'Ziel: möglichst grosser Hub bis ±'+fmt(limit)+' Digits.';
 }
 function renderSummary(r){
  const host=$('gwAutoAfeSummary');host.hidden=!(r?.ok&&phase===3);if(host.hidden){host.replaceChildren();return}
  const g=run.gain,rows=[['Brückenspannung',({0:'2,4 V',1:'1,6 V',2:'2,0 V'})[supply]??'—'],['Polarität',g.bridgeInvert?'Invertiert':'Normal'],['PGA1',M.g1[g.pga1]+'×'],['PGA2',M.g2[g.pga2]+'×'],['Offset',(g.offset>0?'+':'')+g.offset*50+' mV/V'],['ADC_S · '+label(run.reference),fmt(r.lo)+' Digits'],['ADC_S · '+label(run.reference,true),fmt(r.hi)+' Digits'],['Signalhub',fmt(r.hub)+' Digits'],['ADC-Reserve',fmt(r.reserve)+' Digits']];
  const key=JSON.stringify(rows);if(host.dataset.summary===key&&host.children.length)return;host.dataset.summary=key;host.replaceChildren();
  const title=document.createElement('h3');title.textContent='Bestätigte AFE-Einstellungen';host.append(title);
  const grid=document.createElement('div');grid.className='gw-auto-afe-grid';
  for(const [label,value] of rows){const cell=document.createElement('div'),small=document.createElement('small'),strong=document.createElement('strong');small.textContent=label;strong.textContent=value;cell.append(small,strong);grid.append(cell)}
  host.append(grid);
 }
 async function setGain(g){
  current();const result=await api().autoSetGain(run.session,g);current();
  if(!M.same(result,g))throw Error('AFE-Rücklesung stimmt nicht überein.');
  run.gain=result;return result;
 }
 async function read({allowClip=false}={}){
  current();const r=await api().autoAfeSample(run.session,run.gain,supply,run.filter);current();
  if(!allowClip&&!M.valid(r.adc))throw Error('AFE-06: ADC_S an der digitalen Grenze: '+fmt(r.adc)+' Digits (−32’768 / +32’767). PGA, Brückenoffset und mechanische Vorspannung prüfen; gegebenenfalls geringere Verstärkung wählen.');
  if(!r.stable)throw Error('AFE-07: Drucksignal instabil. ADC_S '+fmt(r.adc)+' Digits; Messwertstreuung '+fmt(r.spread)+' Digits, zulässig aktuell '+M.num(Math.max(35,Math.abs(Array.isArray(r.values)&&r.values.length===7?r.values.slice().sort((a,b)=>a-b)[3]:r.adc)*0.002))+' Digits. Druck stabilisieren, Rauschen/Verbindung prüfen und Messpunkt erneut aufnehmen.');
  return r.adc;
 }
 // Model failure is not proof of a bad sensor: verify actual reference points.
 const gainKey=g=>[g.pga1,g.pga2,g.offset,g.bridgeInvert].join('/');
 function progress(message){const b=$('gwAutoAfeCapture');if(b&&busy)b.textContent=message;}
 async function probe(g){
  await setGain(g);
  try{const v=await read({allowClip:true});return M.valid(v)?v:null;}
  catch(e){if(String(e?.message||e).startsWith('AFE-07:'))return null;throw e;}
 }
 function actualCandidate(g,lo,hi){
  if(!M.valid(lo)||!M.valid(hi)||hi-lo<4000||M.peak(lo,hi)>limit)return null;
  return {gain:{...g},lo,hi,hub:hi-lo,peak:M.peak(lo,hi),source:'measured'};
 }
 async function empiricalLow(seed){
  run.empirical=true;run.lowCandidates=[];const seen=new Set();
  async function take(g){const key=gainKey(g);if(seen.has(key))return;seen.add(key);const lo=await probe(g);if(lo!==null&&Math.abs(lo)<=limit)run.lowCandidates.push({gain:{...g},lo});}
  await take(seed);
  // Directly measure all offset codes at minimum PGA2, for every PGA1
  // and both polarities, then all PGA2 settings at the two best anchors.
  const offsets=Array.from({length:17},(_,i)=>i-8).sort((a,b)=>Math.abs(a-seed.offset)-Math.abs(b-seed.offset));
  let n=0;
  for(const bridgeInvert of [seed.bridgeInvert,1-seed.bridgeInvert]){
   for(const pga1 of [3,2,1,0]){
    const anchors=[];
    for(const offset of offsets){
     progress('AFE-Suche unten · Offset '+(++n)+'/136');
     const gain={pga1,pga2:0,offset,bridgeInvert},lo=await probe(gain);
     if(lo!==null&&Math.abs(lo)<=limit)anchors.push({gain,lo});
    }
    anchors.sort((a,b)=>Math.abs(a.lo)-Math.abs(b.lo));
    for(const a of anchors.slice(0,2)){
     const key=gainKey(a.gain);if(!seen.has(key)){seen.add(key);run.lowCandidates.push(a);}
     for(let pga2=8;pga2>=1;pga2--){progress('AFE-Suche unten · PGA2 '+M.g2[pga2]+'×');await take({...a.gain,pga2});}
    }
   }
  }
  if(!run.lowCandidates.length){await setGain(seed);throw Error('AFE-12: Erweiterte reale Suche: kein stabiler unterer Referenzpunkt innerhalb ±'+fmt(limit)+' Digits. 136 Offset-/PGA1-/Polaritätskombinationen bei minimalem PGA2 geprüft. Sensor, Druck, Offset und Rauschen prüfen.');}
  run.lowCandidates.sort((a,b)=>M.g1[b.gain.pga1]*M.g2[b.gain.pga2]-M.g1[a.gain.pga1]*M.g2[a.gain.pga2]||Math.abs(a.lo)-Math.abs(b.lo));
  await setGain(run.lowCandidates[0].gain);run.base={...run.gain};phase=1;
 }
 async function empiricalHigh(){
  let best=null;const list=run.lowCandidates;
  for(let i=0;i<list.length;i++){
   const a=list[i];progress('AFE-Suche oben · '+(i+1)+'/'+list.length);
   const hi=await probe(a.gain),c=actualCandidate(a.gain,a.lo,hi);
   if(c&&(!best||c.hub>best.hub||c.hub===best.hub&&c.peak<best.peak))best=c;
  }
  if(!best){await setGain(run.base);throw Error('AFE-13: Kein passender Kandidat in der erweiterten realen Suche. '+list.length+' Einstellungen an beiden Druckreferenzen geprüft; erforderlich positiver Hub ≥ 4’000 Digits und beide Endpunkte innerhalb ±'+fmt(limit)+'. Je PGA1/Polarität wurden zwei Offset-Anker mit allen PGA2-Stufen geprüft, nicht sämtliche denkbaren Kombinationen. Manuelle Einstellung weiterhin möglich.');}
  await setGain(best.gain);const hi=await read();
  const tol=Math.max(500,best.hub*0.05);
  if(!actualCandidate(best.gain,best.lo,hi)||Math.abs(hi-best.hi)>tol)throw Error('AFE-14: Bester realer Kandidat am oberen Druckpunkt nicht reproduzierbar. Vorher '+fmt(best.hi)+', aktuell '+fmt(hi)+' Digits, zulässige Wiederholabweichung '+fmt(tol)+'. Druck stabilisieren und erneut aufnehmen.');
  run.candidate=best;run.verifyHi=hi;run.verified=null;phase=2;
 }
 async function requestEmpirical(reason){
  await setGain(run.original);
  fallbackSeed={uid:run.session.uid,session:run.session.session,gain:{...run.original}};
  empiricalRequested=true;phase=0;run=null;
  error='Schnellmodell ohne bestätigten Kandidaten. Kein Nachweis, dass der Sensor nicht einstellbar ist. '+reason+' Erweiterte reale Suche: unteren Referenzdruck erneut anlegen und aufnehmen.';
 }
 async function initial(){
  const s=identity();if(!s||s.demo)throw Error('Auto-AFE benötigt aktuell einen realen verbundenen Sensor.');
  const st=api().state();if(st.points?.length||st.calStaged||st.nvmDone||st.connectionBusy)throw Error('Auto-AFE nur vor der Aufnahme von Kalibrierpunkten starten.');
  if(!s.backupVerified)throw Error('Original-NVM zuerst vollständig sichern.');
  if(!Array.isArray(s.filter)||s.filter.length!==3)throw Error('ADC-Filterprofil nicht bestätigt.');
  const ref=reference();if(!ref)throw Error('Gültigen Druckbereich und Einheit eingeben.');
  run={session:s,reference:ref,filter:s.filter.slice(),gain:{...s.afe},original:{...s.afe},originalSupply:s.svdd};
  await api().autoSetSupply(s,supply);current();
  const seed=fallbackSeed&&fallbackSeed.uid===s.uid&&fallbackSeed.session===s.session?fallbackSeed.gain:s.afe;
  if(empiricalRequested){await empiricalLow(seed);return;}
  const originalLo=await probe(s.afe);
  if(originalLo!==null&&Math.abs(originalLo)<=limit)run.originalLow={gain:{...s.afe},lo:originalLo};
  const base={...s.afe,pga1:0,pga2:0};
  try{
  // Probe the existing offset first; if clipped, scan bounded valid offsets at Pmin.
  const offsets=Array.from({length:17},(_,i)=>i-8).sort((a,b)=>Math.abs(a-base.offset)-Math.abs(b-base.offset));
  let lo=null;const probes=[];
  for(const offset of offsets){await setGain({...base,offset});const value=await read({allowClip:true});probes.push({offset,value});if(M.valid(value)&&Math.abs(value)<30000){lo=value;break;}}
  if(lo===null){const finite=probes.filter(p=>Number.isFinite(p.value)).sort((a,b)=>Math.abs(a.value)-Math.abs(b.value));const best=finite[0];throw Error('AFE-08: Unterer Referenzpunkt bei minimaler Verstärkung (PGA1 3,5×, PGA2 2×) nicht einstellbar. '+probes.length+' Offset-Stufen geprüft; '+(best?'bester ADC_S '+fmt(best.value)+' Digits bei Offset-Code '+best.offset:'kein gültiger ADC_S verfügbar')+'; erforderlich Betrag < 30’000 Digits. Mögliche Ursachen: Brückenoffset ausserhalb des Korrekturbereichs, mechanische Verkippung oder Verdrahtung.');}
  const g={...run.gain};
  let slope=null;
  for(const d of [1,-1]){if(g.offset+d<-8||g.offset+d>8)continue;await setGain({...g,offset:g.offset+d});const v=await read({allowClip:true});if(M.valid(v)&&Math.abs(v-lo)>=10){slope=(v-lo)/(d*M.g2[g.pga2]);break;}}
  await setGain(g);const confirmed=await read();
  if(slope===null||Math.abs(confirmed-lo)>Math.max(100,Math.abs(lo)*0.01)){const reasons=[];if(slope===null)reasons.push('Offset-Schritt nicht messbar: kein gültiger Testschritt mit mindestens 10 Digits Änderung.');if(Math.abs(confirmed-lo)>Math.max(100,Math.abs(lo)*0.01))reasons.push('Unterer Referenzpunkt nicht reproduzierbar: Abweichung '+fmt(Math.abs(confirmed-lo))+' Digits, zulässig '+M.num(Math.max(100,Math.abs(lo)*0.01))+' Digits.');throw Error('AFE-09: '+reasons.join(' ')+' ADC_S vorher '+fmt(lo)+', nachher '+fmt(confirmed)+' Digits. Druck, Offset-Reaktion und Sensor prüfen; Auto-AFE neu starten.');}
  run.base=g;run.lo=confirmed;run.offsetSlope=slope;phase=1;
  }catch(e){
   if(!/^AFE-0[689]:/.test(String(e?.message||e)))throw e;
   run.modelError=String(e?.message||e);
   if(run.originalLow){await setGain(run.originalLow.gain);run.base={...run.gain};phase=1;return;}
   // Require a separate explicit capture before starting the slow search.
   await requestEmpirical(run.modelError);
  }
 }
 async function optimize(){
  if(run.empirical){await empiricalHigh();return;}
  let original=null,modelError=run.modelError||'';
  if(run.originalLow){
   const a=run.originalLow,hi=await probe(a.gain);
   original=actualCandidate(a.gain,a.lo,hi);
  }
  try{
  if(modelError)throw Error(modelError);
  // Re-applying a known base is necessary after a reduced-target request.
  await setGain(run.base);const hi=await read();run.hi=hi;
  const all=M.candidates({lo:run.lo,hi,offsetSlope:run.offsetSlope,base:run.base,limit,explainEmpty:true});
  if(!all.length)throw Error('Keine geeignete AFE-Kombination. Signalhub, Sensor und Offset prüfen.');
  let accepted=null,measuredHi=null;const attempts=[];
  run.verified=null;run.verifyHi=null;
  for(const c of all.slice(0,12)){
   const v=await probe(c.gain);
   const allowed=Math.max(500,c.hub*0.05),deviation=Number.isFinite(v)?Math.abs(v-c.hi):Infinity;
   attempts.push({c,v,allowed,deviation});
   if(M.valid(v)&&Math.abs(v)<=limit&&deviation<=allowed){accepted=c;measuredHi=v;break;}
  }
  if(!accepted){await setGain(run.base);const a=attempts.filter(x=>Number.isFinite(x.v)).sort((x,y)=>x.deviation-y.deviation)[0];const why=a?[!M.valid(a.v)?'ADC-Grenze erreicht':'',Math.abs(a.v)>limit?'ADC-Ziel überschritten':'',a.deviation>a.allowed?'Modellabweichung zu gross':''].filter(Boolean).join(', '):'';throw Error('AFE-10: Oberer Referenzpunkt bestätigt das AFE-Modell nicht. '+attempts.length+' Kombinationen geprüft. '+(a?'Kleinste Modellabweichung: erwartet '+fmt(a.c.hi)+', gemessen '+fmt(a.v)+' Digits; Abweichung '+fmt(a.deviation)+' / zulässig '+M.num(a.allowed)+' Digits. '+why+'. ':'Kein stabiler, ungesättigter Kandidat messbar. ')+'Druckreferenz, Offset, mechanische Belastung und analogen Linearbereich prüfen. Basis-AFE wiederhergestellt.');}
  if(original&&original.hub>measuredHi-accepted.lo){
   await setGain(original.gain);const hi=await read();
   if(actualCandidate(original.gain,original.lo,hi)&&Math.abs(hi-original.hi)<=Math.max(500,original.hub*0.05)){run.candidate=original;run.verifyHi=hi;run.verified=null;phase=2;return;}
   await setGain(accepted.gain);measuredHi=await read();
  }
  run.candidate=accepted;run.verifyHi=measuredHi;run.verified=null;phase=2;
  }catch(e){
   if(!/^AFE-0[1235689]:|^AFE-10:/.test(String(e?.message||e)))throw e;
   modelError=String(e?.message||e);
   if(original){
    await setGain(original.gain);const hi=await read();
    if(actualCandidate(original.gain,original.lo,hi)&&Math.abs(hi-original.hi)<=Math.max(500,original.hub*0.05)){
     run.candidate=original;run.verifyHi=hi;run.verified=null;phase=2;
     error='Modell nicht ausreichend, aber bestehende AFE real an beiden Druckpunkten gemessen. Unteren Referenzpunkt erneut bestätigen. '+modelError;return;
    }
   }
   await requestEmpirical(modelError);
  }
 }
 async function capture(){
  if(busy||mode!=='auto'||unavailable())return;if(run&&!referenceMatches()){sync();return;}if(phase===3||!reference())return;busy=true;error='';render();
  try{
   if(phase===0)await initial();
   else{
    const s=current();if(!profileMatches(s))throw Error('AFE, SVDD oder Filter verändert. Auto-AFE neu starten.');
    if(phase===1)await optimize();
    else if(phase===2){const lo=await read();if(!profileMatches(identity()))throw Error('AFE-Profil während Endpunktprüfung geändert.');const v=M.verify(lo,run.verifyHi,run.candidate,limit);run.verified=v;
     if(!v.ok){phase=1;const reasons=[];if(!M.valid(v.lo)||!M.valid(v.hi))reasons.push('ADC-Grenze erreicht');if(v.hub<4000)reasons.push('Drucksignalhub '+fmt(v.hub)+' Digits, gefordert ≥ 4’000 (Polarität beachten)');if(M.peak(v.lo,v.hi)>limit)reasons.push('Spitzenaussteuerung '+fmt(M.peak(v.lo,v.hi))+' Digits, zulässig ±'+fmt(limit));if(v.deviation>v.tolerance)reasons.push('Modellabweichung '+fmt(v.deviation)+' Digits, zulässig '+M.num(v.tolerance));error='AFE-11: Endpunktprüfung nicht bestanden: '+reasons.join('; ')+'. '+M.endpoints(v.lo,v.hi)+' Erwartet unten '+fmt(run.candidate.lo)+' / oben '+fmt(run.candidate.hi)+' Digits. Druckreferenzen, Sensor und AFE prüfen. Keine Freigabe.';if(!run.empirical&&run.candidate?.source!=='measured'&&Math.abs(v.lo-v.hi)>Math.max(500,Math.abs(run.candidate.hub)*0.05)){await requestEmpirical(error);}return;}
     await window.ELMOS_ARCHIVE?.event('guided_auto_afe_verified',{uid:run.session.uid,settings:run.gain,svddCode:supply,limit,reference:{...run.reference},...v,source:run.candidate?.source||'model'});phase=3;empiricalRequested=false;fallbackSeed=null;
     const guided=window.ELMOS_GUIDED?.recoveryState?.();
     if(guided?.plan&&guided.stage===3&&window.ELMOS_ARCHIVE?.current?.type==='calibration')await api().saveGuidedAfeCheckpoint(guided);
    }
   }
   }catch(e){error=phase===3?'AFE bestätigt, Zwischensicherung fehlgeschlagen: '+String(e?.message||e):'Schritt '+(phase+1)+' von 3 ('+label(reference(),phase===1)+'): '+String(e?.message||e);if(phase===0){run=null;}else if(!profileMatches(identity())){phase=0;run=null;}}
  finally{busy=false;render();}
 }
 function sync(){
  if(busy)return;
  if(run&&!profileMatches(identity())){const changed=!referenceMatches();phase=0;run=null;empiricalRequested=false;fallbackSeed=null;error=changed?'Druckbereich oder Einheit geändert. Auto-AFE neu starten.':'Sensor oder AFE-Einstellung geändert. Auto-AFE neu starten.';}
  render();
 }
 function useRestoredManual(){if(busy)return;mode='manual';phase=0;run=null;error='';empiricalRequested=false;fallbackSeed=null;render();}
 return {mount,reset,sync,isBusy,ready,chartTarget,requireComplete,useRestoredManual,completedAtLow:()=>mode==='auto'&&phase===3&&ready(),completedAtHigh:()=>false};
})();
