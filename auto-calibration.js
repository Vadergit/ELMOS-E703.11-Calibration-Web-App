/* Auto calibration Beta 2. Supervised bench; no automatic NVM write. */
(function(){
'use strict';
function buildPlan(p){
 const {max,low=0,high=100,temp}=p;
 if(![max,low,high,temp].every(Number.isFinite)||max<=0||low<0||high>100||low>=high||temp< -40||temp>125)throw Error('Ungültiges Sensorprofil');
 return [['Sensoridentität und NVM-Sicherung prüfen',null],['Druck entlasten, Nullpunkt messen',0],['Brückenhub ermitteln',max],['AFE optimieren und rücklesen',null],['Messpunkt 1 aufnehmen',max*low/100],['Messpunkt 2 aufnehmen',max*high/100],['DSP berechnen und im RAM prüfen',null],['Unabhängige Kontrolle bei 50 %',max/2],['Endwert prüfen',max],['NVM-Freigabe bestätigen',null],['Neustart, Abschlussprüfung, Druck entlasten',0]];
}
if(typeof module!=='undefined'&&module.exports){module.exports={buildPlan};return}
const key='elmos-auto-cal-beta1',usedKey='elmos-pressure-role-used-v1',get=k=>{try{return localStorage.getItem(k)==='1'}catch{return false}},save=(k,v)=>{try{localStorage.setItem(k,v?'1':'0')}catch{}};
let enabled=get(key),used=get(usedKey),sensorPort=null,busy=false,aborted=false,record=null,transport=null,driver=null,seq=0;
const reserved=new WeakSet();
window.ELMOS_AUTO_CAL=Object.freeze({isPressurePort:p=>!!p&&reserved.has(p),reservePressurePort:p=>{if(!p||p===sensorPort||api()?.isSensorPort?.(p)||p.readable||p.writable)throw Error('Sensorport oder bereits belegter Port gewählt');reserved.add(p);used=true;save(usedKey,true);return p},isEnabled:()=>enabled,markSensorPort:p=>{if(p&&!reserved.has(p))sensorPort=p},sensorPorts:async()=>{const ports=await navigator.serial.getPorts();return ports.filter(p=>!reserved.has(p)&&(!(enabled||used)||p===sensorPort))}});
window.ELMOS_AUTO_RUN=Object.freeze({snapshot:()=>record});
const $=id=>document.getElementById(id),api=()=>window.ELMOS_GUIDED_API,P=()=>window.ELMOS_PRESSURE;
function log(kind,data){if(!record)return;const e={seq:++seq,at:new Date().toISOString(),kind,data};if(record.trace.length>=20000){record.trace.shift();record.dropped++}record.trace.push(e)}
function status(s){$('acStatus').textContent=s;log('step',s)}
function check(){if(aborted)throw Error('Abbruch angefordert');if(record?.session){const now=api()?.autoSession?.();if(!now?.chip||now.uid!==record.session.uid||now.session!==record.session.session)throw Error('Sensorverbindung geändert')}}
function number(id){const v=$(id).value.trim();return v===''?NaN:Number(v)}
function settings(){
 const p={max:number('acMax'),temp:number('acTemp'),limit:number('acLimit'),samples:number('acSamples'),count:number('acCount'),tolPct:number('acTol'),pressureTolPct:number('acPressureTol'),hold:number('acHold'),timeout:number('acTimeout'),device:$('acDevice').value,baudRate:number('acBaud'),dataBits:number('acBits'),parity:$('acParity').value,stopBits:number('acStop'),flowControl:$('acFlow').value,term:$('acTerm').value,output:$('acOutput').value,vdd:number('acVdd'),s0:number('acS0'),s1:number('acS1'),userId:$('acUserId').value.trim()===''?null:number('acUserId'),programNvm:$('acNvm').checked};
 buildPlan(p);if(![p.limit,p.samples,p.count,p.tolPct,p.pressureTolPct,p.hold,p.timeout].every(Number.isFinite)||!Number.isInteger(p.limit)||p.limit<1000||p.limit>30000||!Number.isInteger(p.samples)||p.samples<3||p.samples>100||![3,5].includes(p.count)||p.tolPct<=0||p.tolPct>5||p.pressureTolPct<=0||p.pressureTolPct>p.tolPct/2||p.hold<1||p.hold>30||p.timeout<10||p.timeout>180)throw Error('Ungültige Toleranz, DSP-Grenze oder Zeitparameter');
 if(p.userId!==null&&(!Number.isInteger(p.userId)||p.userId<0||p.userId>65535))throw Error('Sensor-ID: 0 bis 65535');if(p.output==='analog'&&(![p.vdd,p.s0,p.s1].every(Number.isFinite)||p.vdd<2.7||p.vdd>5.5||p.s0<0||p.s1<=p.s0||p.s1>p.vdd))throw Error('Ungültige Ausgangsspannungen');p.tol=p.max*p.tolPct/100;p.pressureTol=p.max*p.pressureTolPct/100;return p
}
function ui(){ $('acEnabled').checked=enabled;$('acOpen').hidden=!enabled;if($('acTile'))$('acTile').hidden=!enabled;for(const el of $('acDialog').querySelectorAll('input,select,button'))if(!['acAbort','acExport','acPrint'].includes(el.id))el.disabled=busy;$('acAbort').disabled=!busy;$('acPrint').disabled=!record?.results?.length;$('acExport').disabled=!record}
function render(){
 const out=$('acPlan');out.replaceChildren();
 try{const p=settings();for(const text of ['Entlasten und NVM sichern','AFE-Optimierung bei 0 / 100 %','Zweipunktabgleich mit gemessenem Referenzdruck','DSP-Koeffizienten und RAM-Rücklesung','Nachmessung: '+P().checks(p.count).join(' / ')+' %','Druck entlasten, Protokoll erstellen',...(p.programNvm?['NVM speichern, Neustart und Nachmessung']:[])]){const el=document.createElement('li');el.textContent=text;out.append(el)}}catch(e){status(e.message)}
}
function fmt(v,n=4){return Number.isFinite(v)?v.toFixed(n):'—'}
function resultTable(){const body=$('acResults');body.replaceChildren();for(const r of record?.results||[]){const tr=document.createElement('tr');for(const v of [r.percent+' %',fmt(r.target),fmt(r.reference),fmt(r.indicated),fmt(r.errorBar,6),fmt(r.errorFs,4),fmt(r.stabilizationMs/1000,1),r.pass?'OK':'FEHLER']){const td=document.createElement('td');td.textContent=v;tr.append(td)}body.append(tr)}const a=record?.afe;if(a)$('acSummary').textContent='AFE: PGA1 '+a.pga1Gain+'× · PGA2 '+a.pga2Gain+'× · Offset '+a.offsetMvV+' mV/V'+' · Polarität '+(a.settings.bridgeInvert?'invertiert':'normal')+' · ADC min/max '+a.min+' / '+a.max+' · Hub '+a.hub+' Digits';else $('acSummary').textContent='';ui()}
async function stableAt(p,target){
 check();status('Druck anfahren: '+fmt(target)+' bar');await driver.setPressure(target);
 const result=await P().stable(driver,target,{tolerance:p.pressureTol,holdMs:p.hold*1000,timeoutMs:p.timeout*1000,maximum:p.max,abort:()=>{check();return false},onRead:s=>{log('pressure',s);$('acLive').textContent=fmt(s.bar,6)+' bar · '+(s.inLimits?'In-Limits':'Regelt')}});log('stable',{target,...result});return result
}
async function readSensor(session){check();const s=await api().autoFreshSample(session);log('ssc-sample',s);return s}
async function bracket(p,session,target,action){
 const a=await stableAt(p,target);check();const value=await action();check();const b=await driver.read();log('pressure-after-ssc',b);
 if(!b.inLimits||Math.abs(b.bar-target)>p.pressureTol||Math.abs(b.bar-a.bar)>p.pressureTol)throw Error('Druck während SSC-Aufnahme instabil');
 return {reference:(a.bar+b.bar)/2,stabilizationMs:a.stabilizationMs,value,before:a,after:b}
}
async function endpoint(p,s,target){return bracket(p,s,target,()=>readSensor(s))}
async function setGain(s,g){check();const result=await api().autoSetGain(s,g);log('afe-applied',result);return result}
async function optimize(p,s){
 status('AFE: konservative Verstärkung und Nullpunkt');
 const initial=api().autoSession().afe;
 let g={...initial,pga1:0,pga2:0};
 await stableAt(p,0);g=await setGain(s,g);
 let z=await endpoint(p,s,0),h=await endpoint(p,s,p.max);
 const valid=(a,b)=>Math.abs(a)<31500&&Math.abs(b)<31500&&Math.abs(a-b)>=10;
 if(!valid(z.value.adc,h.value.adc))throw Error('ADC bereits bei minimaler Verstärkung gesättigt oder kein Hub; Brücke/Offset prüfen');
 let span=h.value.adc-z.value.adc;
 if(span<0){await stableAt(p,0);g=await setGain(s,{...g,bridgeInvert:g.bridgeInvert?0:1});z=await endpoint(p,s,0);h=await endpoint(p,s,p.max);span=h.value.adc-z.value.adc;if(!valid(z.value.adc,h.value.adc)||span<=0)throw Error('Brückenpolarität konnte nicht bestätigt werden');}
 // Find offset at low gain using neighbouring codes; actual measurements, not an assumed transfer function.
 await stableAt(p,0);let best={g:{...g},zero:z.value.adc,score:Math.max(Math.abs(z.value.adc),Math.abs(z.value.adc+span))};
 for(const offset of [-1,1].map(d=>g.offset+d).filter(v=>v>=-8&&v<=8)){
  check();const test=await setGain(s,{...g,offset});const reading=await readSensor(s);
  const score=Math.max(Math.abs(reading.adc),Math.abs(reading.adc+span));
  if(Math.abs(reading.adc)<31500&&score<best.score)best={g:test,zero:reading.adc,score};
 }
 g=await setGain(s,best.g);z=await endpoint(p,s,0);h=await endpoint(p,s,p.max);
 if(!valid(z.value.adc,h.value.adc))throw Error('Offset-Optimierung ungültig');
 const baseGain=3.5*2,peak=Math.max(Math.abs(z.value.adc),Math.abs(h.value.adc)),g1=[3.5,6,8.5,11],g2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10],candidates=[];
 for(let i=0;i<g1.length;i++)for(let j=0;j<g2.length;j++){const gain=g1[i]*g2[j];if(peak*gain/baseGain<=25000)candidates.push({pga1:i,pga2:j,gain})}
 candidates.sort((a,b)=>b.gain-a.gain||b.pga1-a.pga1);if(!candidates.length)candidates.push({pga1:0,pga2:0});
 let chosen=null;
 for(const c of candidates.slice(0,6)){
  check();await stableAt(p,0);const cfg=await setGain(s,{...g,pga1:c.pga1,pga2:c.pga2});
  const a=await endpoint(p,s,0),b=await endpoint(p,s,p.max);
  if(valid(a.value.adc,b.value.adc)&&Math.max(Math.abs(a.value.adc),Math.abs(b.value.adc))<=28000){chosen={settings:cfg,pga1Gain:g1[cfg.pga1],pga2Gain:g2[cfg.pga2],offsetMvV:cfg.offset*50,svddCode:api().autoSession().svdd,min:Math.min(a.value.adc,b.value.adc),max:Math.max(a.value.adc,b.value.adc),hub:Math.abs(b.value.adc-a.value.adc),low:a,high:b};break}
 }
 if(!chosen||chosen.hub<4000)throw Error('Keine geeignete ADC-Aussteuerung mit ausreichendem Hub gefunden');record.afe=chosen;resultTable();return chosen
}
async function connectAndRun(){
 if(busy||!enabled)return;
 let p,session;try{p=settings();session=api()?.autoSession?.();if(!session?.chip||!session.uid||session.demo)throw Error('Realen Sensoradapter zuerst separat verbinden');const state=api().state();if(state.points.length||state.calStaged||state.nvmDone||state.connectionBusy)throw Error('Neuen freien Sensor anschliessen; bestehende Kalibrierung zuerst abschliessen');if(!$('acSafe').checked)throw Error('Druckgrenze und sicheren Prüfplatz bestätigen');if(!navigator.serial||!window.isSecureContext)throw Error('Web Serial benötigt Chrome/Edge über HTTPS')}catch(e){status(e.message);return}
 record={schema:'elmos-auto-calibration-beta2',startedAt:new Date().toISOString(),settings:p,session,trace:[],dropped:0,results:[],status:'running',nvmWritten:false};seq=0;aborted=false;busy=true;ui();let port=null;
 try{
  port=await navigator.serial.requestPort();if(api()?.isSensorPort(port)||port===sensorPort||port.readable||port.writable)throw Error('Sensorport oder belegter Port gewählt');
  reserved.add(port);used=true;save(usedKey,true);
  transport=new (P().Transport)(port,{baudRate:p.baudRate,dataBits:p.dataBits,parity:p.parity,stopBits:p.stopBits,flowControl:p.flowControl},log);await transport.open();
  driver=p.device==='pace'?new (P().Pace)(transport,p.term==='cr'?'\r':p.term==='crlf'?'\r\n':'\n'):new (P().Dpi)(transport);
  status('Druckregler identifizieren');record.controller=await driver.init(p.max);log('controller',record.controller);
  check();status('Druck entlasten');record.initialVent=await driver.vent(p.timeout*1000,p.pressureTol);
  if(Math.abs(record.initialVent.bar)>p.pressureTol)throw Error('Druckfreiheit nicht bestätigt');
  check();status('Original-NVM sichern');record.backup=await api().autoBackup(session);
  const originalMode=(record.backup.words[16]>>9)&7;if(p.programNvm&&p.output==='keep'&&[1,2,3].includes(originalMode))throw Error('Für dauerhaften Analogabgleich Ausgangsspannungen ausdrücklich wählen. Keine NVM-Änderung.');
  const afe=await optimize(p,session);
  // Use measured endpoint references. The existing SSC fit uses endpoints as
  // its calibrated range, so report the actual range separately from nominal FS.
  const lo=afe.low.reference,hi=afe.high.reference;
  if(hi-lo<=0||Math.abs(lo)>p.pressureTol||Math.abs(hi-p.max)>p.pressureTol)throw Error('Referenzendpunkte ausserhalb Toleranz');
  record.calibratedRange={lo,hi,nominalMax:p.max};
  await api().autoSetPlan(session,{lo,hi,temp:p.temp,limit:p.limit,samples:p.samples,tolerance:p.tol,count:p.count,output:p.output,vdd:p.vdd,s0:p.s0,s1:p.s1,userId:p.userId});
  record.calibration=[];
  for(const [which,target,ref] of [['lo',0,lo],['hi',p.max,hi]]){
   const point=await bracket(p,session,target,()=>api().autoCapture(session,which));
   if(Math.abs(point.reference-ref)>p.pressureTol)throw Error('Referenz seit Endpunktbestimmung verändert; Messung wiederholen');
   record.calibration.push({which,target,configuredReference:ref,...point});
  }
  check();status('DSP berechnen und RAM rücklesen');record.fit=await api().autoFitRam(session);
  const points=P().checks(p.count);
  for(let slot=0;slot<points.length;slot++){
   const percent=points[slot],target=p.max*percent/100;
   const st=await stableAt(p,target),reference=st.bar;
   // Existing verification accepts only points within the actual calibrated span.
   const verifyRef=Math.max(lo,Math.min(hi,reference));
   check();let result,verificationError=null;
   try{result=await api().autoVerify(session,slot,verifyRef,p.temp)}catch(e){verificationError=e.message;log('verify-error',verificationError)}
   const raw=await readSensor(session);const after=await driver.read();log('pressure-after-ssc',after);
   if(!after.inLimits||Math.abs(after.bar-reference)>p.pressureTol||Math.abs(after.bar-target)>p.pressureTol)throw Error('Druck während Nachmessung instabil');
   const measured=(reference+after.bar)/2,dsp=Number.isFinite(result?.actual)?result.actual:raw.dsp,limit=record.fit.outputLimit;
   const indicated=lo+(dsp+limit)/(2*limit)*(hi-lo),errorBar=indicated-measured,errorFs=errorBar/p.max*100;
   const row={percent,target,reference:measured,indicated,errorBar,errorFs,stabilizationMs:st.stabilizationMs,dsp,adc:raw.adc,status:raw.status,verificationError,pass:!verificationError&&!(raw.status&0x0400)&&Math.abs(errorBar)<=p.tol};record.results.push(row);resultTable();
   if(!row.pass)log('failed-point',row);
  }
  record.status=record.results.every(x=>x.pass)?'ram-verified':'verification-failed';
  if(record.status==='ram-verified'&&p.programNvm){
   check();status('Druck vor NVM-Schreiben entlasten');record.preWriteVent=await driver.vent(p.timeout*1000,p.pressureTol);if(Math.abs(record.preWriteVent.bar)>p.pressureTol)throw Error('Druckfreiheit vor NVM nicht bestätigt');check();
   status('NVM mit bestehenden Schutzprüfungen programmieren');record.nvmWritten='pending-or-uncertain';record.nvm=await api().autoProgramNvm(session);record.nvmWritten=true;record.status='nvm-verified';
   if(aborted)throw Error('Abbruch nach NVM-Schreiben; Neustartprüfung offen');
   status('Sensor neu starten und NVM rücklesen');record.postBoot=await api().autoPostBoot(session);const bootSession=api().autoSession();if(bootSession.uid!==session.uid)throw Error('Andere UID nach Neustart');record.initialSession=record.session;record.session=bootSession;session=bootSession;
   record.ramResults=record.results.slice();record.results=[];
   for(const percent of points){const target=p.max*percent/100;const measured=await bracket(p,session,target,()=>readSensor(session));const raw=measured.value,dsp=raw.dsp,limit=record.fit.outputLimit;const indicated=lo+(dsp+limit)/(2*limit)*(hi-lo),errorBar=indicated-measured.reference,errorFs=100*errorBar/p.max;const row={percent,target,reference:measured.reference,indicated,errorBar,errorFs,stabilizationMs:measured.stabilizationMs,dsp,adc:raw.adc,status:raw.status,pass:!!(raw.status&0x0008)&&!(raw.status&0x0400)&&Math.abs(errorBar)<=p.tol,phase:'post-boot'};record.results.push(row);resultTable()}
   record.status=record.results.every(x=>x.pass)?'nvm-and-postboot-verified':'postboot-verification-failed';
  }
 }catch(e){record.status=aborted?'aborted':'failed';record.error=e.message;log('error',{message:e.message,stack:e.stack})}
 finally{
  if(driver?.verified){try{status('Druck entlasten');record.finalVent=await driver.vent(p.timeout*1000,p.pressureTol);if(Math.abs(record.finalVent.bar)>p.pressureTol)throw Error('Restdruck ausserhalb Toleranz')}catch(e){record.ventError=e.message;record.status='pressure-unknown';log('vent-error',e.message)}}
  if(transport){try{await transport.close()}catch(e){record.closeError=e.message;log('close-error',e.message)}}
  driver=null;transport=null;record.finishedAt=new Date().toISOString();try{if(window.ELMOS_ARCHIVE?.active)await window.ELMOS_ARCHIVE.event('automatic_calibration_summary',{status:record.status,nvmWritten:record.nvmWritten,controller:record.controller,settings:record.settings,calibratedRange:record.calibratedRange,afe:record.afe,results:record.results,ramResults:record.ramResults,postBoot:record.postBoot,error:record.error,ventError:record.ventError});}catch(e){record.archiveError=e.message;log('archive-error',e.message)}busy=false;resultTable();status('Ergebnis: '+record.status+(record.error?' · '+record.error:'')+(record.ventError?' · DRUCKZUSTAND NICHT BESTÄTIGT: '+record.ventError:'')+' · NVM: '+(record.nvmWritten===true?'geschrieben und rückgelesen':record.nvmWritten?'Schreibzustand unklar – nicht erneut programmieren':'unverändert')+'. Druckfreiheit vor Sensorwechsel unabhängig prüfen.');
 }
}
function exportDebug(){if(api()?.exportFullDebug)api().exportFullDebug();else if(record){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));a.download='ELMOS_AUTO_DEBUG.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}}
function printReport(){
 if(!record?.results?.length)return;const w=window.open('','_blank');if(!w){status('Druckfenster blockiert');return}
 const d=w.document;d.title='Automatisiertes Abgleichprotokoll';const css=d.createElement('style');css.textContent='body{font:13px system-ui;margin:32px;color:#183047}h1{font-size:23px}h2{font-size:16px;margin-top:24px}table{border-collapse:collapse;width:100%;font-size:11px}td,th{border-bottom:1px solid #bac8d2;padding:7px;text-align:right}td:first-child,th:first-child{text-align:left}p{line-height:1.5}';d.head.append(css);
 const add=(tag,text)=>{const x=d.createElement(tag);x.textContent=text;d.body.append(x)};
 add('h1','Automatisiertes Abgleichprotokoll · ELMOS E703.11');
 add('p','Beta 2 · '+record.startedAt+' · Sensor-UID '+record.session.uid+' · '+record.status+' · NVM: '+String(record.nvmWritten));
 add('p','Druckregler: '+(record.controller?.id||'nicht bestätigt')+' · Nenndruck: '+record.settings.max+' bar rel. · Kalibrierbereich: '+fmt(record.calibratedRange?.lo,6)+' bis '+fmt(record.calibratedRange?.hi,6)+' bar · Temperaturreferenz '+record.settings.temp+' °C (vorgegeben)');
 add('h2','AFE / DSP');add('p',$('acSummary').textContent+' · DSP-Endwert ±'+(record.fit?.outputLimit??'—')+' Digits · SVDD-Code '+(record.afe?.svddCode??'—'));add('p','Sensor-ID '+(record.settings.userId??'bestehend')+' · Ausgang '+record.settings.output+(record.settings.output==='analog'?' · Soll '+record.settings.s0+'–'+record.settings.s1+' V bei VDD '+record.settings.vdd+' V':''));if(record.calibration?.length){add('h2','Kalibrierpunkte');for(const pt of record.calibration)add('p',pt.which+' · Referenz '+fmt(pt.configuredReference,6)+' bar · nachgemessen '+fmt(pt.reference,6)+' bar · ADC_S '+fmt(pt.value?.adc_s,1)+' Digits')}
 add('h2','Nachmessung · interner DSP, keine externe Spannungsmessung');d.body.append(d.importNode($('acTable'),true));
 add('p','Toleranz ±'+record.settings.tolPct+' % FS · Druckstabilität ±'+record.settings.pressureTolPct+' % FS · zusätzliche Haltezeit '+record.settings.hold+' s');
 add('p','Endstatus: '+(record.ventError||record.error||record.status)+' · Druckfreiheit unabhängig prüfen. NVM: '+String(record.nvmWritten)+' · Neustartprüfung: '+(record.postBoot?.verified?'bestätigt':'nicht bestätigt')+'.');
 const b=d.createElement('button');b.textContent='Drucken / als PDF speichern';b.onclick=()=>{b.style.display='none';w.print();b.style.display=''};d.body.append(b)
}
function openDialog(){if(!enabled)return;api()?.closeSettings?.();$('acDialog').showModal();render();ui()}
function mount(){
 const host=$('settingsPanel')?.querySelector('.settings-body');if(!host)return;
 const section=document.createElement('section');section.className='settings-group';section.innerHTML='<h3>Automatisierung · Beta 2</h3><div class="settings-switch-row"><label class="toggle"><input type="checkbox" id="acEnabled"><span><strong>Automatischen Sensorabgleich aktivieren</strong><small>DPI 520 / PACE 5000 / 6000 · beaufsichtigter Autoabgleich</small></span></label></div><button type="button" id="acOpen" hidden>Autoabgleich öffnen</button>';host.append(section);
 const d=document.createElement('dialog');d.id='acDialog';d.innerHTML='<h2>Automatischer Sensorabgleich · Beta 2</h2><p>2 Druckpunkte, ohne Temperaturkorrektur, echte Drucksteuerung und RAM-Abgleich. Optional dauerhaft speichern und nach Neustart nachmessen. Nur beaufsichtigter Prüfplatz.</p><section><h3>Sensorprofil und Nachmessung</h3><div class="ac-grid"><label>Nenndruck 0 bis [bar rel.]<input id="acMax" type="number" min="0" step="any" value="6"></label><label>Referenztemperatur [°C]<input id="acTemp" type="number" value="25"></label><label>DSP-Endwert [± Digits]<input id="acLimit" type="number" value="28000" min="1000" max="30000"></label><label>Samples<input id="acSamples" type="number" value="12" min="3" max="100"></label><label>Prüfpunkte<select id="acCount"><option value="3">3 · 0 / 50 / 100 %</option><option value="5" selected>5 · 0 / 25 / 50 / 75 / 100 %</option></select></label><label>Toleranz [% FS]<input id="acTol" type="number" step="any" value="0.1"></label><label>Drucktoleranz [% FS]<input id="acPressureTol" type="number" step="any" value="0.02"></label><label>Stabilität [s]<input id="acHold" type="number" value="2"></label><label>Timeout [s]<input id="acTimeout" type="number" value="60"></label><label>Sensor-ID (optional)<input id="acUserId" type="number" min="0" max="65535" step="1"></label><label>Ausgang<select id="acOutput"><option value="keep">Vorhandene Ausgangsart</option><option value="analog">Vorhandener Analogausgang · neu skalieren</option></select></label><label>VDD [V]<input id="acVdd" type="number" step="0.1" value="5"></label><label>S0 [V]<input id="acS0" type="number" step="0.001" value="0.5"></label><label>S1 [V]<input id="acS1" type="number" step="0.001" value="4.5"></label></div><label class="ac-check"><input type="checkbox" id="acNvm"> Nach bestandener Prüfung dauerhaft im NVM speichern, Sensor neu starten und Nachmessung wiederholen. Bestehende NVM-Schutzprüfungen bleiben aktiv.</label><ol id="acPlan"></ol></section><section><h3>Druckregler</h3><div class="ac-grid"><label>Gerät<select id="acDevice"><option value="dpi">DPI 520 · Direct Mode</option><option value="pace">PACE 5000 / 6000 · SCPI</option></select></label><label>Baudrate<select id="acBaud"><option>1200</option><option>2400</option><option>4800</option><option selected>9600</option><option>19200</option><option>38400</option><option>115200</option></select></label><label>Datenbits<select id="acBits"><option>7</option><option selected>8</option></select></label><label>Parität<select id="acParity"><option value="none">Keine</option><option value="even">Gerade</option><option value="odd">Ungerade</option></select></label><label>Stopbits<select id="acStop"><option>1</option><option>2</option></select></label><label>Flusskontrolle<select id="acFlow"><option value="none">Keine</option><option value="hardware">RTS/CTS</option></select></label><label>PACE Terminator<select id="acTerm"><option value="lf">LF</option><option value="cr">CR</option><option value="crlf">CR/LF</option></select></label></div><p>Druckregler am Gerät auf bar relativ, passende RS232-Einstellungen, CR/LF-Antwort; PACE Modul 1 mit SCPI, DPI HOST/Direct Mode. Sensoradapter zuerst ohne DPI/PACE-USB verbinden.</p><label class="ac-check"><input type="checkbox" id="acSafe"> Sensor-Nenndruck, Druckgrenze und unabhängige mechanische Druckbegrenzung/Entlastung geprüft; Druckregler-Port eindeutig identifiziert. Ich beaufsichtige den Versuch.</label><div class="ac-actions"><button type="button" class="primary" id="acStart">USB auswählen und Autoabgleich starten</button><button type="button" id="acAbort" disabled>Abbrechen / Entlastung anfordern</button></div><p id="acLive">— bar</p><p id="acStatus" role="status" aria-live="polite">Bereit.</p></section><section><h3>Abgleichprotokoll</h3><p id="acSummary"></p><div class="ac-scroll"><table id="acTable"><thead><tr><th>Prüfpunkt</th><th>Soll bar</th><th>Referenz bar</th><th>Sensor bar</th><th>Δ bar</th><th>Δ % FS</th><th>Stabil s</th><th>Status</th></tr></thead><tbody id="acResults"></tbody></table></div><div class="ac-actions"><button type="button" id="acPrint" disabled>Protokoll / PDF</button><button type="button" id="acExport" disabled>Komplettes Diagnosepaket</button></div></section><button type="button" id="acClose">Schliessen</button>';
 document.body.append(d);const style=document.createElement('style');style.textContent='#acDialog{width:min(900px,94vw);max-height:90vh;overflow:auto;padding:22px;border:1px solid #8196aa;border-radius:14px;background:Canvas;color:CanvasText}#acDialog::backdrop{background:#0007}#acDialog section{border:1px solid #8196aa55;border-radius:9px;padding:14px;margin:12px 0}#acDialog .ac-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}#acDialog .ac-grid label{display:grid;gap:4px}#acDialog .ac-actions{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}#acDialog .ac-check{display:flex;align-items:flex-start;gap:8px;margin:12px 0}#acDialog .ac-check input{width:auto}#acDialog .ac-scroll{overflow:auto}#acDialog table{width:100%;font-variant-numeric:tabular-nums;font-size:12px}#acDialog td,#acDialog th{padding:6px;text-align:right}#acLive{font-size:22px;font-weight:700}#acStatus{white-space:pre-wrap}';document.head.append(style);
 $('acEnabled').addEventListener('change',()=>{enabled=$('acEnabled').checked;save(key,enabled);ui()});$('acOpen').addEventListener('click',openDialog);$('acClose').addEventListener('click',()=>d.close());d.addEventListener('cancel',e=>{if(busy)e.preventDefault()});$('acStart').addEventListener('click',connectAndRun);$('acAbort').addEventListener('click',()=>{aborted=true;status('Abbruch angefordert. Bei Gefahr sofort extern entlasten.');});$('acExport').addEventListener('click',exportDebug);$('acPrint').addEventListener('click',printReport);
 for(const el of d.querySelectorAll('input,select'))el.addEventListener('input',()=>{if(!busy)render()});
 function tile(){const grid=document.querySelector('#gwPage0 .gw-columns');if(!grid||$('acTile'))return;const b=document.createElement('button');b.type='button';b.id='acTile';b.className='gw-choice';b.innerHTML='<span class="gw-choice-icon">⚙</span><strong>Automatischer Sensorabgleich</strong><small>DPI / PACE · beaufsichtigter Autoabgleich</small>';b.hidden=!enabled;b.addEventListener('click',openDialog);grid.prepend(b)}
 tile();new MutationObserver(tile).observe(document.body,{childList:true,subtree:true});render();ui()
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();