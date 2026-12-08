'use strict';
// Guided pressure AFE only. Pure candidate model + manual reference pressure workflow.
// Never writes NVM; all RAM access goes through existing guarded app APIs.
const ELMOS_AUTO_AFE_MODEL=(()=>{
 const g1=[3.5,6,8.5,11],g2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10];
 const valid=v=>Number.isFinite(v)&&v>-32768&&v<32767;
 const peak=(a,b)=>Math.max(Math.abs(a),Math.abs(b));
 const same=(a,b)=>!!a&&!!b&&['pga1','pga2','offset','bridgeInvert'].every(k=>a[k]===b[k]);
 function candidates({lo,hi,offsetSlope,base,limit=32000}){
  if(!valid(lo)||!valid(hi)||Math.abs(hi-lo)<10||!Number.isFinite(offsetSlope)||Math.abs(offsetSlope)<10||!Number.isInteger(limit)||limit<4000||limit>32000)throw Error('AFE-Modell nicht ausreichend bestätigt.');
  const scale=g2[base.pga2],a=(lo/scale-base.offset*offsetSlope)/g1[base.pga1],b=(hi/scale-base.offset*offsetSlope)/g1[base.pga1];
  const invert=hi>lo?base.bridgeInvert:1-base.bridgeInvert,sign=invert===base.bridgeInvert?1:-1;
  const result=[];
  for(let i=0;i<g1.length;i++)for(let j=0;j<g2.length;j++)for(let o=-8;o<=8;o++){
   const x=(a*sign*g1[i]+o*offsetSlope)*g2[j],y=(b*sign*g1[i]+o*offsetSlope)*g2[j];
   if(y>x&&peak(x,y)<=limit&&y-x>=4000)result.push({gain:{pga1:i,pga2:j,offset:o,bridgeInvert:invert},lo:x,hi:y,hub:y-x,peak:peak(x,y)});
  }
  return result.sort((a,b)=>b.hub-a.hub||a.peak-b.peak||b.gain.pga1-a.gain.pga1);
 }
 function verify(lo,hi,plan,limit=32000){
  const hub=hi-lo,reserve=Math.min(lo+32768,32767-hi);
  const predicted=plan?.hub??hub;
  const deviation=Math.max(Math.abs(lo-(plan?.lo??lo)),Math.abs(hi-(plan?.hi??hi)));
  return {ok:valid(lo)&&valid(hi)&&hub>=4000&&peak(lo,hi)<=limit&&deviation<=Math.max(500,predicted*0.05),lo,hi,hub,reserve,deviation};
 }
 return {g1,g2,valid,peak,same,candidates,verify};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_AUTO_AFE_MODEL;
if(typeof window!=='undefined')window.ELMOS_GUIDED_AUTO_AFE=(()=>{
 const M=ELMOS_AUTO_AFE_MODEL,$=id=>document.getElementById(id),api=()=>window.ELMOS_GUIDED_API;
 let mode='auto',phase=0,busy=false,run=null,error='',limit=32000,supply=0;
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
 function reset(){if(busy)return;mode='auto';phase=0;run=null;error='';limit=32000;supply=0;render();}
 function restart(){if(busy||unavailable())return;phase=0;run=null;error='';render();}
 function isBusy(){return busy;}
 function chartTarget(){if(mode!=='auto')return null;const v=Number($('gwAutoAfeLimit')?.value);return Number.isInteger(v)&&v>=4000&&v<=32000?v:limit;}
 function redrawTarget(){api()?.redraw?.();}
 function confirmed(){return !busy&&phase===3&&run?.verified?.ok===true&&profileMatches(identity());}
 function ready(){return !busy&&!!reference()&&(mode!=='auto'||confirmed());}
 function requireComplete(){const r=reference();if(!r)throw Error('Gültigen Druckbereich und Einheit eingeben.');if(!ready())throw Error('Auto-AFE zuerst vollständig bei '+label(r)+' und '+label(r,true)+' verifizieren oder auf Manuell wechseln.');}
 function mount(){
  const host=$('gwAutoAfe');if(!host)return;
  host.innerHTML='<div class="gw-afe-mode"><span id="gwAutoAfeModeLabel">AFE-Modus</span><div id="gwAutoAfeMode" class="gw-afe-mode-switch" role="group" aria-labelledby="gwAutoAfeModeLabel"><button type="button" data-afe-mode="manual" aria-pressed="false">Manuell</button><button type="button" data-afe-mode="auto" aria-pressed="true">Auto-AFE <small>Geführt</small></button></div></div><section id="gwAutoAfePanel" hidden><div class="gw-fields gw-3"><label>Brückenspannung<select id="gwAutoAfeSupply"><option value="0">2,4 V</option><option value="2">2,0 V</option><option value="1">1,6 V</option></select></label><label>ADC_S-Ziel (± Digits)<input id="gwAutoAfeLimit" type="number" min="4000" max="32000" step="100" value="32000"></label></div><div id="gwAutoAfePrompt" class="gw-auto-afe-prompt" aria-live="polite"><span id="gwAutoAfeStep"></span><strong id="gwAutoAfePressure"></strong><p id="gwAutoAfeInstruction"></p></div><div id="gwAutoAfeSummary" class="gw-auto-afe-summary" hidden></div><div class="gw-panel-actions"><button type="button" id="gwAutoAfeCapture" class="primary">Messpunkt aufnehmen</button><button type="button" id="gwAutoAfeRestart">Neu starten</button></div><p id="gwAutoAfeResult" class="gw-fieldnote" role="status" aria-live="polite"></p><p id="gwAutoAfeError" class="gw-afe-quality is-warning" role="alert" hidden></p></section>';
  for(const button of $('gwAutoAfeMode').querySelectorAll('button[data-afe-mode]'))button.onclick=()=>{const next=button.dataset.afeMode;if(busy||next===mode||!['manual','auto'].includes(next)||next==='auto'&&unavailable()&&!confirmed())return;if(phase>0&&phase<3&&!window.confirm('Auto-AFE verlassen? Die zuletzt bestätigte RAM-Einstellung bleibt erhalten.'))return;const keep=confirmed();mode=next;if(!keep){const changed=phase===3;phase=0;run=null;error=changed?'AFE-Einstellungen oder Sensor geändert. Auto-AFE neu prüfen.':'';}render();redrawTarget();};
  $('gwAutoAfeSupply').onchange=e=>{supply=Number(e.target.value);restart();};
  $('gwAutoAfeLimit').oninput=redrawTarget;
  $('gwAutoAfeLimit').onchange=e=>{const v=Number(e.target.value);if(!Number.isInteger(v)||v<4000||v>32000){e.target.value=String(limit);redrawTarget();return;}limit=v;if(phase===3||phase===1){phase=1;error='Neuen Zielbereich prüfen: '+label(reference(),true)+' anlegen. Ursprüngliche Rohpunkte werden erneut für die Auslegung verwendet.';}else if(phase>0)restart();render();redrawTarget();};
  $('gwAutoAfeCapture').onclick=()=>void capture();$('gwAutoAfeRestart').onclick=restart;for(const id of ['pmin','pmax','calUnit','calUnitOther'])$(id)?.addEventListener('change',sync);render();
 }
 function unavailable(){const s=api()?.state?.();return !!(s?.demo||s?.points?.length||s?.calStaged||s?.nvmDone);}
 function render(){
  const host=$('gwAutoAfe');if(!host||!$('gwAutoAfeMode'))return;
  if(!busy&&run&&!referenceMatches()){phase=0;run=null;error='Druckbereich oder Einheit geändert. Auto-AFE neu starten.';}
  const ref=reference();
  if(mode==='auto'&&!run&&unavailable())mode='manual';
  const auto=mode==='auto';for(const button of $('gwAutoAfeMode').querySelectorAll('button[data-afe-mode]')){button.setAttribute('aria-pressed',String(button.dataset.afeMode===mode));button.disabled=busy||(button.dataset.afeMode==='auto'&&unavailable()&&!confirmed());button.title=button.dataset.afeMode==='auto'&&unavailable()&&!confirmed()?'Auto-AFE nur vor der Messpunktaufnahme an einem realen Sensor verfügbar.':'';}
  $('gwAutoAfePanel').hidden=!auto;$('gwAFEPanel').hidden=auto;$('gwGain').hidden=auto;
  const page=$('gwPage3');page?.classList.toggle('gw-auto-afe-active',auto);page?.classList.toggle('gw-auto-afe-complete',auto&&phase===3);
  if(!auto)return;
  $('gwAutoAfeSupply').value=String(supply);if(document.activeElement!==$('gwAutoAfeLimit'))$('gwAutoAfeLimit').value=String(limit);
  $('gwAutoAfeSupply').disabled=busy||phase>0;$('gwAutoAfeLimit').disabled=busy||phase===2||unavailable();
  $('gwAutoAfeRestart').disabled=busy||phase===0||unavailable();$('gwAutoAfeCapture').disabled=busy||phase===3||unavailable()||!identity()||!ref;
  const instructions=['Unteren Referenzdruck stabilisieren lassen. Offset-Modell erfassen.','Oberen Referenzdruck stabilisieren lassen. PGA, Offset und Polarität optimieren und den Endpunkt real prüfen.','Unteren Referenzdruck erneut stabilisieren lassen. Optimierten Endpunkt und Signalhub prüfen.','Die Werte wurden aus dem RAM rückgelesen.'];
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
  $('gwAutoAfeResult').textContent=r&&phase===3?'ADC_S: '+fmt(r.lo)+' / '+fmt(r.hi)+' Digits · Hub '+fmt(r.hub)+' · kleinste digitale Reserve '+fmt(r.reserve)+' Digits':c?'Vorschlag: '+fmt(c.lo)+' / '+fmt(c.hi)+' Digits · jetzt real überprüfen.':'Ziel: möglichst grosser Hub bis ±'+fmt(limit)+' Digits.';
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
  if(!allowClip&&!M.valid(r.adc))throw Error('ADC_S gesättigt. Kleinere Aussteuerung erforderlich.');
  if(!r.stable)throw Error('Drucksignal noch instabil (Streuung '+fmt(r.spread)+' Digits). Druck stabilisieren und Messpunkt erneut aufnehmen.');
  return r.adc;
 }
 async function initial(){
  const s=identity();if(!s||s.demo)throw Error('Auto-AFE benötigt aktuell einen realen verbundenen Sensor.');
  const st=api().state();if(st.points?.length||st.calStaged||st.nvmDone||st.connectionBusy)throw Error('Auto-AFE nur vor der Aufnahme von Kalibrierpunkten starten.');
  if(!s.backupVerified)throw Error('Original-NVM zuerst vollständig sichern.');
  if(!Array.isArray(s.filter)||s.filter.length!==3)throw Error('ADC-Filterprofil nicht bestätigt.');
  const ref=reference();if(!ref)throw Error('Gültigen Druckbereich und Einheit eingeben.');
  run={session:s,reference:ref,filter:s.filter.slice(),gain:{...s.afe},original:{...s.afe},originalSupply:s.svdd};
  await api().autoSetSupply(s,supply);current();
  const base={...s.afe,pga1:0,pga2:0};
  // Probe the existing offset first; if clipped, scan bounded valid offsets at Pmin.
  const offsets=Array.from({length:17},(_,i)=>i-8).sort((a,b)=>Math.abs(a-base.offset)-Math.abs(b-base.offset));
  let lo=null;
  for(const offset of offsets){await setGain({...base,offset});const value=await read({allowClip:true});if(M.valid(value)&&Math.abs(value)<30000){lo=value;break;}}
  if(lo===null)throw Error('Bei minimaler Verstärkung kein gültiger unterer Referenzpunkt gefunden. Sensor/Offset prüfen.');
  const g={...run.gain};
  let slope=null;
  for(const d of [1,-1]){if(g.offset+d<-8||g.offset+d>8)continue;await setGain({...g,offset:g.offset+d});const v=await read({allowClip:true});if(M.valid(v)&&Math.abs(v-lo)>=10){slope=(v-lo)/(d*M.g2[g.pga2]);break;}}
  await setGain(g);const confirmed=await read();
  if(slope===null||Math.abs(confirmed-lo)>Math.max(100,Math.abs(lo)*0.01))throw Error('Offset-Schritt bzw. unterer Referenzpunkt nicht reproduzierbar. Druck stabilisieren und neu starten.');
  run.base=g;run.lo=confirmed;run.offsetSlope=slope;phase=1;
 }
 async function optimize(){
  // Re-applying a known base is necessary after a reduced-target request.
  await setGain(run.base);const hi=await read();run.hi=hi;
  const all=M.candidates({lo:run.lo,hi,offsetSlope:run.offsetSlope,base:run.base,limit});
  if(!all.length)throw Error('Keine geeignete AFE-Kombination. Signalhub, Sensor und Offset prüfen.');
  let accepted=null,measuredHi=null;
  run.verified=null;run.verifyHi=null;
  for(const c of all.slice(0,12)){
   await setGain(c.gain);const v=await read({allowClip:true});
   if(M.valid(v)&&Math.abs(v)<=limit&&Math.abs(v-c.hi)<=Math.max(500,c.hub*0.05)){accepted=c;measuredHi=v;break;}
  }
  if(!accepted){await setGain(run.base);throw Error('Prognose konnte am realen Endpunkt nicht bestätigt werden. AFE manuell prüfen.');}
  run.candidate=accepted;run.verifyHi=measuredHi;run.verified=null;phase=2;
 }
 async function capture(){
  if(busy||mode!=='auto'||unavailable())return;if(run&&!referenceMatches()){sync();return;}if(phase===3||!reference())return;busy=true;error='';render();
  try{
   if(phase===0)await initial();
   else{
    const s=current();if(!profileMatches(s))throw Error('AFE, SVDD oder Filter verändert. Auto-AFE neu starten.');
    if(phase===1)await optimize();
    else if(phase===2){const lo=await read();if(!profileMatches(identity()))throw Error('AFE-Profil während Endpunktprüfung geändert.');const v=M.verify(lo,run.verifyHi,run.candidate,limit);run.verified=v;
     if(!v.ok){phase=1;error='Prüfung nicht bestanden. Aktueller Hub '+fmt(v.hub)+' Digits. Zielbereich reduzieren oder neu starten; keine Freigabe.';return;}
     await window.ELMOS_ARCHIVE?.event('guided_auto_afe_verified',{uid:run.session.uid,settings:run.gain,svddCode:supply,limit,reference:{...run.reference},...v});phase=3;
     const guided=window.ELMOS_GUIDED?.recoveryState?.();
     if(guided?.plan&&guided.stage===3&&window.ELMOS_ARCHIVE?.current?.type==='calibration')await api().saveGuidedAfeCheckpoint(guided);
    }
   }
  }catch(e){error=String(e?.message||e);if(phase===0){run=null;}else if(!profileMatches(identity())){phase=0;run=null;}}
  finally{busy=false;render();}
 }
 function sync(){
  if(busy)return;
  if(run&&!profileMatches(identity())){const changed=!referenceMatches();phase=0;run=null;error=changed?'Druckbereich oder Einheit geändert. Auto-AFE neu starten.':'Sensor oder AFE-Einstellung geändert. Auto-AFE neu starten.';}
  render();
 }
 function useRestoredManual(){if(busy)return;mode='manual';phase=0;run=null;error='';render();}
 return {mount,reset,sync,isBusy,ready,chartTarget,requireComplete,useRestoredManual,completedAtLow:()=>mode==='auto'&&phase===3&&ready(),completedAtHigh:()=>false};
})();
