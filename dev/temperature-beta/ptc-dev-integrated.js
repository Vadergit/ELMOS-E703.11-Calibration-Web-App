'use strict';
(function(){
 if(window.ELMOS_PTC_DEV!==true)return;
 const A=ELMOS_TEMPERATURE_AFE,E=ELMOS_EXTERNAL_AFE,P=PTC_PROFILE,$=id=>document.getElementById(id),fmt=v=>Number.isFinite(v)?Math.round(v).toLocaleString('de-CH'):'—';
 let configured=null,latest=null,observed=null,settings={bridgeOhm:10000,parallelOhm:7000,ptcTcr:2000,minTemp:-40,maxTemp:125,bridgeTolerance:10,bridgePressureVariation:0.1,parallelTolerance:20,ptcTcrTolerance:20,tk0:25,tke:300,eocMv:650,eocSlope:-1.8,eocTolerance:10,eocBias:0,measuredOhm:null,measuredTemp:25,measurementUncertainty:15};
 const external=()=>$('calTempSource')?.value==='external';
 const demo=new URLSearchParams(location.search).get('demo')==='1';
 const active=()=>['bridge','external'].includes($('calTempSource')?.value)&&(!window.ELMOS_GUIDED?.isOpen?.()||window.ELMOS_GUIDED.temperatureCompensationEnabled());
 const help=key=>'<button type="button" class="ptc-help" data-ptc-help="'+key+'" aria-label="Erklärung">?</button>';
 const field=(key,label)=>'<label><span>'+label+' '+help(key)+'</span><input type="number" step="any" data-ptc-key="'+key+'" value="'+(settings[key]??'')+'"></label>';
 function model(){const code=window.ELMOS_GUIDED_API?.telemetry?.()?.svddCode;return {...settings,source:external()?'external':'bridge',svddCode:[0,1,2].includes(code)?code:2};}
 function mount(){
  $('gwPtcSetup').innerHTML='<div class="gw-subheading"><span id="gwTempModelTitle">PTC · Auslegung</span> '+help('method')+'</div><p id="gwPtcOptionalHint" class="gw-fieldnote">Die Temperatur-AFE wird am realen Sensor ermittelt. PTC-Nennwerte sind optionale Modellannahmen für die Reserveabschätzung.</p><details id="gwPtcModelDetails"><summary>Optionale PTC-Auslegung</summary><div id="gwPtcFields" class="gw-fields gw-3">'+field('bridgeOhm','Messbrücke bei 25 °C (Ω)')+field('parallelOhm','PTC bei 25 °C (Ω)')+field('ptcTcr','PTC TKR (ppm/K)')+'</div></details><div id="gwEocFields" class="gw-fields gw-3">'+field('eocMv','EOC bei 25 °C (mV)')+field('eocSlope','Steigung (mV/K)')+'<label><span>Sensorversorgung '+help('eocBias')+'</span><select data-ptc-key="eocBias"><option value="0">Externe Spannung / Teiler</option><option value="1">Diode · interne 10 µA</option></select></label></div><div class="gw-fields gw-3">'+field('minTemp','Betrieb min. (°C)')+field('maxTemp','Betrieb max. (°C)')+'</div><details><summary>Erweiterte Einstellungen</summary><div class="gw-fields gw-3">'+ '<div id="gwPtcTol" class="gw-fields">'+field('bridgeTolerance','Brücke ± %')+field('bridgePressureVariation','Druckeinfluss Brücke (%)')+field('parallelTolerance','PTC ± %')+field('ptcTcrTolerance','TKR ± %')+'</div><div id="gwEocTol">'+field('eocTolerance','EOC-Spannung ± mV')+'</div>'+field('tk0',demo?'Demo TK0 (Digits/K)':'TK0-Annahme (Digits/K)')+field('tke',demo?'Demo TKE (ppm/K)':'TKE-Annahme (ppm/K)')+'</div></details><p id="gwPtcPreview" class="gw-fieldnote"></p>';
  $('gwPtcControls').innerHTML='<div class="gw-subheading"><span id="gwTempAfeTitle">Temperatur-AFE · PTC</span> <button type="button" class="ptc-help" data-ptc-help="afe" aria-label="AFE-Berechnung" title="AFE-Berechnung">?</button></div><div id="gwPtcProgress" class="gw-ptc-progress" role="status" aria-live="polite" hidden><span class="gw-ptc-spinner" aria-hidden="true"></span><div><strong>Temperatur-AFE wird ermittelt …</strong><div id="gwPtcProgressText" class="gw-fieldnote"></div></div></div><p id="gwPtcStatus" class="gw-fieldnote"></p><div id="gwPtcCurrent" class="gw-fieldnote"></div> <div class="gw-panel-actions"><button type="button" id="gwPtcConfigure" class="primary">Gesamtwiderstand messen &amp; AFE einstellen</button></div><div id="gwPtcRealAnchor"><div class="gw-fields">'+field('measuredTemp','Aktuelle Referenztemperatur (°C)')+'</div><details><summary>Erweitert · Widerstand und Unsicherheit</summary><div class="gw-fields gw-3">'+field('measuredOhm','R gesamt extern gemessen (Ω, optional)')+field('measurementUncertainty','Unsicherheit R-Schätzung (%)')+'</div><small>Leer = automatische ADC_T-Rückrechnung. Externen Widerstand nur bei stromlosem Sensor messen.</small></details></div><p id="gwPtcRealHint" class="gw-fieldnote">Die Software sucht selbst eine gültige RPGA-Stufe, schätzt R gesamt aus ADC_T und SVDD und prüft die berechnete Einstellung erneut. Danach realen Druck min/max anlegen.</p><p id="gwPtcMeasured" class="gw-fieldnote" role="status" hidden></p><div id="gwPtcDemoPressure"><p class="gw-fieldnote">Demo-Sensor · Referenzdruck anlegen:</p><div class="gw-panel-actions"><button type="button" id="gwPtcLow">P min</button><button type="button" id="gwPtcHigh">P max</button></div></div><p id="gwPtcMessage" class="gw-fieldnote" role="status"></p>';
  $('gwPtcPlot').innerHTML='<div class="gw-subheading">ADC_T · erwarteter Temperaturhub</div><div id="gwPtcSvg"></div><p class="gw-fieldnote" id="gwPtcStats"></p><p id="gwPtcPressureWarning" class="gw-afe-quality is-warning" role="status" hidden></p><div class="gw-chart-legend"><span style="color:#d0a331">■ Modellprognose / Reserve</span><span style="color:#398aca">● Aufgenommener ADC_T</span></div>';
  const onInput=e=>{const k=e.target.dataset.ptcKey;if(!k)return;settings[k]=e.target.value===''?(k==='measuredOhm'?null:NaN):Number(e.target.value);configured=null;observed=null;if(!demo)window.ELMOS_GUIDED_API?.clearPtcDev?.();refresh();};
  $('gwPtcSetup').addEventListener('input',onInput);$('gwPtcControls').addEventListener('input',onInput);
  
  $('gwPtcConfigure').onclick=async()=>{if(!active())return;const b=$('gwPtcConfigure');if(b.disabled)return;b.disabled=true;b.setAttribute('aria-busy','true');$('gwPtcProgress').hidden=false;message('Messung wird vorbereitet …');const inputs=[...$('gwPtcControls').querySelectorAll('input,select'),...$('gwPtcSetup').querySelectorAll('input,select'),$('calTempSource')].filter(Boolean);const disabled=inputs.map(x=>x.disabled);inputs.forEach(x=>x.disabled=true);try{
    const p=model();if(external()){const plan=E.plan(p),gain=plan.best||plan.candidates.find(g=>g.i===0&&g.j===0);if(demo&&!plan.best)throw Error('Demo: kein TPGA deckt das Modell ab.');const result=await window.ELMOS_GUIDED_API.configurePtcDev(p,gain,25,message);const actual=result?.plan?.best||gain;configured={p,plan:result?.plan||plan,code:actual,finalProbe:result?.finalProbe,warnings:result?.warnings||[]};observed=null;message((demo?'Simuliertes':'Reales')+' RAM bestätigt · TPGA1 ×'+actual.g1+' / TPGA2 ×'+actual.g2+(result?.finalProbe?' · ADC_T '+fmt(result.finalProbe.adc):'')+(configured.warnings.length?' · '+configured.warnings.join(' · '):''));$('gwAfeReset')?.click();return;}
    if(!demo&&settings.measuredOhm===null){
     message('Automatische RPGA-Suche läuft …');
     const result=await window.ELMOS_GUIDED_API.configurePtcDev(p,null,settings.measuredTemp,message);
     configured={p,anchor:result.measurement,code:result.plan.selection.best.code,plan:result.plan,nominalOnly:result.nominalOnly,finalProbe:result.finalProbe,probes:result.probes,warnings:result.warnings||[]};observed=null;
     message('Reales RAM bestätigt · '+result.probes.length+' RPGA-Messreihen · RPGA '+configured.code+(configured.nominalOnly?' · SVDD nominal':'')+' · ADC_T '+fmt(result.finalProbe.adc)+' Digits'+(configured.warnings.length?' · '+configured.warnings.join(' · '):''));$('gwAfeReset')?.click();return;
    }
    const nom=P.range(p),anchor=demo?{ohm:nom.nominalOhm,temp:25,uncertainty:1}:settings.measuredOhm===null?null:{ohm:settings.measuredOhm,temp:settings.measuredTemp,uncertainty:settings.measurementUncertainty};
    let plan=P.plan(p,anchor),nominalOnly=false;if(!plan.selection.best&&!demo){const alternative=P.plan({...p,fullSupplyTolerance:false},anchor);if(alternative.selection.best&&window.confirm('Kein RPGA deckt alle angenommenen SVDD-Toleranzen ab. Experimentell mit nominaler SVDD auslegen? Reale Stromgrenzen und Temperaturhub müssen bei jedem Messpunkt geprüft werden.')){plan=alternative;nominalOnly=true;}}if(!plan.selection.best&&!demo){const code=A.probeOrder({svddCode:p.svddCode,resistanceOhm:anchor?.ohm||nom.nominalOhm})[0];plan={...plan,selection:{...plan.selection,best:A.rpga(code)}};nominalOnly=true;}if(!plan.selection.best)throw Error('Demo: kein passender RPGA. Temperaturbereich und Toleranzen prüfen.');
    const result=await window.ELMOS_GUIDED_API.configurePtcDev(p,plan.selection.best.code,settings.measuredTemp,message);configured={p,anchor,code:plan.selection.best.code,plan,nominalOnly,finalProbe:result?.finalProbe,warnings:result?.warnings||[]};observed=null;message((demo?'Simuliertes':'Reales')+' RAM bestätigt · '+(anchor?'R gesamt '+fmt(anchor.ohm)+' Ω':'Modellauslegung ohne Einzelmessung')+' · RPGA '+configured.code+(nominalOnly?' · ACHTUNG: nur nominale SVDD-Auslegung':''));$('gwAfeReset')?.click();
   }catch(e){configured=null;message(e.message);}finally{inputs.forEach((x,i)=>x.disabled=disabled[i]);b.disabled=false;b.removeAttribute('aria-busy');$('gwPtcProgress').hidden=true;refresh();}
  };
  const set=async(id)=>{try{if(!configured)throw Error('Zuerst Temperatur-AFE einstellen.');await window.ELMOS_GUIDED_API.setPtcDevReference(Number($(id).value),25);}catch(e){message(e.message)}};
  $('gwPtcLow').onclick=()=>set('pmin');$('gwPtcHigh').onclick=()=>set('pmax');refresh();
 }
 function message(t){if($('gwPtcMessage'))$('gwPtcMessage').textContent=t;if($('gwPtcProgressText'))$('gwPtcProgressText').textContent=t}
 function sourceChanged(){configured=null;observed=null;refresh();}
 function restoreStoredAfe(){
  if(configured||demo)return;
  const saved=window.ELMOS_GUIDED_API?.ptcDevStoredProfile?.();
  if(!saved||saved.source!==$('calTempSource')?.value)return;
  const svddCode=saved.afe0&3;
  if(saved.source==='external')settings.eocBias=Number(!!(saved.afe2&0x0800));
  const bias=$('gwPtcSetup')?.querySelector('[data-ptc-key="eocBias"]');
  if(bias)bias.value=String(settings.eocBias);
  const code=saved.source==='bridge'?(saved.afe0>>4)&15:{g1:[1,1.5,2,3][(saved.afe2>>2)&3],g2:[1,2,3,5][(saved.afe2>>4)&3]};
  configured={stored:true,p:{...model(),svddCode},code,registers:saved};observed=null;
  message('Vorhandene Temperatur-AFE aus dem Sensor übernommen. Bei Bedarf erneut einstellen.');
 }
 function refresh(){
  document.documentElement.dataset.temperatureSource=$('calTempSource')?.value||'internal';
  for(const id of ['betaTemperatureToleranceLabel','betaAlarmHelp','ptcAlarmCurrent'])if($(id))$(id).hidden=!active();
  for(const id of ['gwPtcSetup','gwPtcControls','gwPtcPlot'])if($(id))$(id).hidden=!active();
  if(!active())return;
  restoreStoredAfe();
  $('gwPtcModelDetails').hidden=external();$('gwPtcOptionalHint').hidden=external();
  for(const id of ['gwPtcFields','gwPtcTol'])$(id).hidden=external();for(const id of ['gwEocFields','gwEocTol'])$(id).hidden=!external();
  $('gwPtcDemoPressure').hidden=!demo;$('gwPtcRealAnchor').hidden=demo||external();$('gwPtcRealHint').hidden=demo||external();
  $('gwTempModelTitle').textContent=external()?'Externer Sensor · EOC':'Brückenwiderstand / PTC';$('gwTempAfeTitle').textContent=external()?'Temperatur-AFE · EOC':'Temperatur-AFE · PTC';$('gwPtcConfigure').textContent=external()?'Temperatur-AFE berechnen & einstellen':demo?'Gesamtwiderstand messen & AFE einstellen':settings.measuredOhm===null?'Temperatur-AFE automatisch einstellen':'Temperatur-AFE mit externem R einstellen';
  const m=$('gwPtcMeasured');if(m){const a=configured?.anchor;m.hidden=external()||!a;m.textContent=a?(a.source==='adc-t-estimate'?'ADC_T-Rückrechnung':'Referenzwiderstand')+' bei '+a.temp+' °C: R gesamt ≈ '+fmt(a.ohm)+' Ω'+(a.modelMismatch?' · PTC aus R nicht eindeutig ableitbar':' · PTC bei 25 °C ≈ '+fmt(configured.plan.nominalPtcOhm)+' Ω')+(Number.isFinite(a.current)?' · I ≈ '+ma(a.current):'')+(Number.isFinite(configured.finalProbe?.adc)?' · ADC_T nach Einstellung '+fmt(configured.finalProbe.adc)+' Digits':'')+' · R-Unsicherheit ±'+a.uncertainty+' % (Annahme)'+(a.bounds?' · Datenblatt-Toleranzhülle '+fmt(a.bounds.minOhm)+'–'+fmt(a.bounds.maxOhm)+' Ω (keine Messgenauigkeit)':''):'';}
  if(configured?.stored){
   const r=configured.registers,g=configured.code;
   $('gwPtcStatus').textContent=(external()?'TPGA1 ×'+g.g1+' / TPGA2 ×'+g.g2+' · EOC-Bias '+(settings.eocBias?'10 µA':'aus'):'RPGA '+g+' · Verstärkung ×'+A.rpga(g).g1+' / ×'+A.rpga(g).g2)+' · bestätigt';
   $('gwPtcPreview').textContent='Vorhandene Temperatur-AFE · SVDD '+A.SUPPLIES[configured.p.svddCode].toFixed(1)+' V · ADC_T '+fmt(r.adc)+' Digits';
   $('gwPtcConfigure').textContent='Temperatur-AFE erneut einstellen';
   renderPlot();return;
  }
  if(external()){try{const r=E.plan(model());$('gwPtcPreview').textContent='EOC-Auslegungsbereich '+fmt(r.min*1000)+'–'+fmt(r.max*1000)+' mV · lineares Spannungsmodell; EOC nicht als Alarm-/Statusausgang verwenden.';$('gwPtcStatus').textContent=(configured?.code||r.best)?'TPGA1 ×'+(configured?.code||r.best).g1+' / TPGA2 ×'+(configured?.code||r.best).g2+(configured?' · bestätigt':' · Vorschlag'):'Keine TPGA-Kombination für die gesamte Modellhülle; reale Messung möglich.';}catch(e){$('gwPtcPreview').textContent=e.message;}renderPlot();return;}
  try{const r=configured?.plan||P.range(model());if($('gwPtcPreview'))$('gwPtcPreview').textContent='Modellannahme: PTC nominal '+fmt(r.ptcMinOhm)+'–'+fmt(r.ptcMaxOhm)+' Ω · R gesamt bei 25 °C '+fmt(r.nominalOhm)+' Ω · effektiver TKR '+fmt(r.effectiveCold)+'–'+fmt(r.effectiveHot)+' ppm/K · geschätzter Druckeinfluss auf Temperatur ±'+r.pressureTemperatureErrorC.toFixed(2)+' °C'+(Math.min(r.effectiveCold,r.effectiveHot)<1000||Math.max(r.effectiveCold,r.effectiveHot)>3700?' · TKR ausserhalb Elmos-Empfehlung 1’000–3’700 ppm/K':'');if($('gwPtcStatus'))$('gwPtcStatus').textContent=configured?'RPGA '+configured.code+' · '+fmt(configured.plan.selection.best.i2u)+' mV/mA · '+(configured.anchor?'Einzelmessung '+fmt(configured.anchor.ohm)+' Ω':'Modellauslegung')+(configured.nominalOnly?' · SVDD nominal, Temperaturgrenzen messen':''):'Auslegung '+fmt(r.minOhm)+'–'+fmt(r.maxOhm)+' Ω · Einzelmessung vor AFE-Auswahl empfohlen.';}catch(e){if($('gwPtcPreview'))$('gwPtcPreview').textContent=e.message}
  renderPlot();
 }
 function validate(plan){if(!plan.tempComp||!active())return;if(external()){E.plan(model());}else P.range(model());if(settings.minTemp< -40||settings.maxTemp>125||settings.minTemp>=settings.maxTemp)throw Error('Betriebsbereich innerhalb −40…125 °C und min < max wählen.');if(plan.tCount<2||plan.orderT<1)throw Error('Für den externen/Brücken-Temperaturabgleich mindestens zwei Temperaturstufen wählen.');if(plan.temperatures.some(t=>t<settings.minTemp||t>settings.maxTemp))throw Error('Kalibriertemperaturen liegen ausserhalb des Betriebsbereichs.');}
 function requireAfe(){restoreStoredAfe();if(active()&&$('gwPtcConfigure')?.getAttribute('aria-busy')==='true')throw Error('Temperatur-AFE wird noch ermittelt.');if(active()&&(!configured||(!demo&&!window.ELMOS_GUIDED_API?.ptcDevHardwareReady?.())))throw Error('Zuerst Temperatur-AFE am verbundenen Sensor einstellen.');if(active()&&(!observed||observed.hub<1))throw Error('Zuerst unterschiedliche Druckwerte P min und P max im AFE-Monitor aufnehmen.');// The estimated temperature envelope is advisory, not a navigation gate.
 }
 function pressureBand(){if(!active()||!configured||configured.stored||!observed||observed.hub<4000)return null;const mid=(observed.min+observed.max)/2,half=observed.hub/2,vals=[settings.minTemp,25,settings.maxTemp].flatMap(t=>[-1,1].map(sign=>mid+(t-25)*settings.tk0+sign*half*(1+(t-25)*settings.tke/1e6)));return {min:Math.min(...vals),max:Math.max(...vals)};}
 function update(t,stats){latest=t;if(active()&&!configured&&window.ELMOS_GUIDED_API?.ptcDevStoredProfile?.()){restoreStoredAfe();refresh();}if(active()&&configured){if(!demo&&(!t.online||!window.ELMOS_GUIDED_API?.ptcDevHardwareReady?.())){configured=null;observed=null;message('Sensor oder Temperaturprofil geändert. AFE erneut einstellen.');refresh();return;}if(!external()&&[0,1,2].includes(t.svddCode)&&configured.p.svddCode!==t.svddCode){configured=null;observed=null;message('SVDD geändert. Temperatur-AFE neu auslegen.');refresh();return;}observed=stats?.count?stats:null;renderPlot();}renderCurrent();}
 function renderPlot(){
  renderCurrent();
  const warning=$('gwPtcPressureWarning'),bandNow=pressureBand();if(warning){const exceeds=!!bandNow&&(bandNow.min< -32768||bandNow.max>32767);warning.hidden=!exceeds;warning.textContent=exceeds?'Prognose ADC_S '+fmt(bandNow.min)+' … '+fmt(bandNow.max)+' Digits: ausserhalb des digitalen Darstellungsbereichs. Gain/Offset und analogen Linearbereich prüfen. Prognose allein ist kein Nachweis einer Sättigung.':'';}
  const el=$('gwPtcSvg'),label=$('gwPtcStats');if(!el||!active())return;
  if(!configured){el.textContent='Noch keine Temperatur-AFE-Auswahl.';label.textContent='';return;}
  if(configured.stored){
   el.textContent='Vorhandene AFE bestätigt · reale Temperaturmesspunkte erforderlich.';
   label.textContent='Keine Modellprognose aus nicht gespeicherten Produktparametern.';
   return;
  }
  const {plan,code,p}=configured;
  if(external()){const x=t=>55+(t-p.minTemp)/(p.maxTemp-p.minTemp)*420,y=d=>12+(32768-Math.max(-32768,Math.min(32768,d)))/65536*124;const samples=plan.samples.map(r=>({t:r.temp,...E.envelope(p,r.voltage,code)})),xy=(r,k)=>x(r.t)+','+y(r[k]),band=samples.map(r=>xy(r,'hi')).concat([...samples].reverse().map(r=>xy(r,'lo'))).join(' ');el.innerHTML='<svg viewBox="0 0 490 160" width="100%" role="img" aria-label="EOC ADC_T Prognose"><polygon points="'+band+'" fill="#d6a62a" opacity=".24"/>'+[-23593,0,23593].map(v=>'<line x1="55" x2="475" y1="'+y(v)+'" y2="'+y(v)+'" stroke="'+(v?'#d66a55':'currentColor')+'" stroke-dasharray="4 3"/><text x="50" y="'+(y(v)+3)+'" text-anchor="end" font-size="10" fill="currentColor">'+fmt(v)+'</text>').join('')+'<polyline points="'+samples.map(r=>xy(r,'nom')).join(' ')+'" stroke="#d6a62a" stroke-width="2" fill="none"/>'+(Number.isFinite(latest?.adcT)&&demo?'<circle cx="'+x(25)+'" cy="'+y(latest.adcT)+'" r="4.5" fill="#398aca"/>':'')+[p.minTemp,25,p.maxTemp].map(t=>'<text x="'+x(t)+'" y="153" font-size="10" fill="currentColor" text-anchor="middle">'+t+' °C</text>').join('')+'</svg>';const vals=samples.flatMap(r=>[r.lo,r.hi]);label.textContent='ADC_T prognostiziert: '+fmt(Math.min(...vals))+' … '+fmt(Math.max(...vals))+' Digits · EOC-Modell inkl. Spannungs-, Gain- und Referenzreserve';return;}
  const nom=A.SUPPLIES[p.svddCode],sv=configured.nominalOnly?[nom,nom]:A.SUPPLY_LIMITS[p.svddCode],x=t=>55+(t-p.minTemp)/(p.maxTemp-p.minTemp)*420,y=d=>12+(32768-Math.max(-32768,Math.min(32768,d)))/65536*124;
  const samples=plan.samples.map(r=>({t:r.temp,lo:A.signal({resistanceOhm:r.max,svdd:sv[0],code}).adc,hi:A.signal({resistanceOhm:r.min,svdd:sv[1],code}).adc,nom:A.signal({resistanceOhm:r.nominal,svdd:nom,code}).adc}));
  const xy=(r,k)=>x(r.t)+','+y(r[k]),band=samples.map(r=>xy(r,'hi')).concat([...samples].reverse().map(r=>xy(r,'lo'))).join(' '),line=samples.map(r=>xy(r,'nom')).join(' '),g=A.rpga(code),limits=[Math.max(.425,g.minCurrent*g.i2u/1000),Math.min(1,g.maxCurrent*g.i2u/1000)].map(v=>(v-.65)*65536);
  el.innerHTML='<svg viewBox="0 0 490 160" width="100%" role="img" aria-label="ADC_T Modellprognose"><polygon points="'+band+'" fill="#d6a62a" opacity=".24"/>'+[-32768,0,32767].map(v=>'<line x1="55" x2="475" y1="'+y(v)+'" y2="'+y(v)+'" stroke="currentColor" opacity=".15"/><text x="50" y="'+(y(v)+3)+'" text-anchor="end" font-size="10" fill="currentColor">'+fmt(v)+'</text>').join('')+limits.map(v=>'<line x1="55" x2="475" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#d66a55" stroke-dasharray="4 3"/>').join('')+'<polyline points="'+line+'" stroke="#d6a62a" stroke-width="2" fill="none"/>'+(Number.isFinite(configured.finalProbe?.adc)?'<circle cx="'+x(configured.anchor.temp)+'" cy="'+y(configured.finalProbe.adc)+'" r="4.5" fill="#398aca"/>':Number.isFinite(latest?.adcT)&&demo?'<circle cx="'+x(25)+'" cy="'+y(latest.adcT)+'" r="4.5" fill="#398aca"/>':'')+[p.minTemp,25,p.maxTemp].map(t=>'<text x="'+x(t)+'" y="153" font-size="10" fill="currentColor" text-anchor="middle">'+t+' °C</text>').join('')+'</svg>';
  const all=samples.flatMap(r=>[r.lo,r.hi]),pb=pressureBand();label.textContent='ADC_T prognostiziert: '+fmt(Math.min(...all))+' … '+fmt(Math.max(...all))+' Digits'+(pb?' · ADC_S mit TK0/TKE-Annahme: '+fmt(pb.min)+' … '+fmt(pb.max)+' Digits':' · Druckprognose nach Min/Max-Aufnahme');
 }
 
 function currentInfo(){
  if($('calTempSource')?.value!=='bridge'||configured?.stored)return null;
  const p=model(),r=configured?.plan||P.range(p),s=A.SUPPLIES[p.svddCode],bounds=A.SUPPLY_LIMITS[p.svddCode];
  const info={svdd:s,nom:s/r.nominalOhm*1000,min:bounds[0]/r.maxOhm*1000,max:bounds[1]/r.minOhm*1000};
  if(configured){const g=A.rpga(configured.code);info.allowedMin=g.minCurrent;info.allowedMax=g.maxCurrent;info.code=configured.code;
    if(Number.isInteger(latest?.adcT)&&Number.isInteger(latest?.afe0)&&Number.isInteger(latest?.afe2)&&((latest.afe0>>4)&15)===configured.code){
      try{const x=A.estimate({adc:latest.adcT,svdd:s,afe0:latest.afe0,afe2:latest.afe2});if(latest.adcT===-32768||latest.adcT===32767)info.liveWarning='ADC_T gesättigt – keine gültige R-Schätzung';else if(x.valid){info.live=x.current;info.liveR=x.resistanceOhm;}else info.liveWarning='ADC_T ausserhalb RPGA-/MUX-Bereich';}catch(_){}
    }
  }return info;
 }
 const ma=x=>Number.isFinite(x)?(x*1000).toLocaleString('de-CH',{maximumFractionDigits:1})+' µA':'—';
 function renderCurrent(){
  const el=$('gwPtcCurrent'),alarm=$('ptcAlarmCurrent');let i=null;try{i=currentInfo()}catch(_){}
  const desc=i?'SVDD nominal '+i.svdd.toFixed(1)+' V · Gesamtstrom bei 25 °C '+ma(i.nom)+' · Auslegungsbereich '+ma(i.min)+' bis '+ma(i.max)+(i.code!==undefined?' · RPGA '+i.code+': spezifiziert '+ma(i.allowedMin)+' bis '+ma(i.allowedMax):'')+(i.live!==undefined?' · aus ADC_T geschätzt '+ma(i.live)+' / '+fmt(i.liveR)+' Ω':'')+(i.liveWarning?' · '+i.liveWarning:''):'';
  if(el){el.hidden=!i;el.textContent=desc;}
  if(alarm)alarm.textContent=(desc?desc+'. ':'')+'Brückenstrombereich ist eine AFE-Auslegungsgrösse, keine frei einstellbare Chip-Stromalarmschwelle. BS/BC/ACD sind separate Hardwarediagnosen.';
 }
 function contentFor(key){
  const source=$('calTempSource')?.value||'internal';
  const heading=source==='bridge'?'Brückentemperatur / PTC':source==='external'?'Externer Temperatursensor (EOC)':'Interner Temperatursensor';
  const sections=[],add=(title,body,formula,example)=>sections.push({title,body,formula,example});
  if(key==='source'||key==='method'||key==='afe'){
   if(key==='source')add('Drei Temperaturquellen','Intern: Chipdiode ohne Zusatzbauteil. Brücke: temperaturabhängiger Gesamtstrom liefert ADC_T; ADC_TC erfasst zusätzlich die Chiptemperatur. Extern: temperaturabhängige Spannung am EOC-Pin. Die Quelle muss während des Abgleichs gleich bleiben.');
   if(source==='internal'){
    add('Messprinzip','Die integrierte Diode erfasst die Chiptemperatur, nicht zwingend die Temperatur der Membran. Empfohlen: TPGA1 ×1,5 und TPGA2 ×2.');
    add('ADC und DSP','ADC_T ist kein direktes °C-Signal. Der Temperatur-Fit ermittelt T_F, T_O und T0–T3. Die Druckkoeffizienten nutzen die normierte Temperatur zur TK0/TKE-Kompensation.','T = T_F · ADC_T / 32768 + T_O\nDSP_T = T0 + T1·T + T2·T² + T3·T³','Rechenbeispiel mit normierten Koeffizienten:\nADC_T = 8192, T_F = 2, T_O = 0\nT = 2 · 8192 / 32768 = 0,5\nT0 = 0; T1 = 0,8; T2 = T3 = 0\nDSP_T = 0,4 (normiert; keine °C-Angabe)');
   }else if(source==='bridge'){
    add('Widerstand und Temperatur','Der PTC liegt parallel zur Messbrücke. Die temperaturabhängigen Widerstände bilden den Gesamtwiderstand. Elektrischer Brücken-TKR und PTC-TKR sind nicht TK0/TKE der Druckkennlinie.','R_PTC(T) = R25 · [1 + α·(T−25)/10⁶]\nR_ges = R_B · R_PTC / (R_B + R_PTC)\nI_B = SVDD / R_ges','Bei 75 °C und α = 2 000 ppm/K:\nR_PTC = 7 000 · [1 + 2 000 · (75 − 25) / 10⁶] = 7 700 Ω\nBei 25 °C, R_B = 10 000 Ω und R_PTC = 7 000 Ω:\nR_ges = (10 000 · 7 000) / (10 000 + 7 000) ≈ 4 118 Ω\nI_B = 2 V / 4 118 Ω ≈ 486 µA');
    add('Strommessung und RPGA','Der Chip bildet aus dem Gesamtstrom eine Spannung über einen virtuellen 9-kΩ-Strommesswiderstand. br_gain bestimmt den I/U-Faktor. Die Auswahl berücksichtigt den spezifizierten Strombereich sowie TPGA1 ×2 / TPGA2 ×1 (MUX nominal 0,425–1,000 V).','I/U = 9000 / (RPGA1 · RPGA2) [Ω]\nU_MUX = I_B · I/U\nADC_T ≈ (U_MUX − 0,65 V) · 2 · 32768','Beispiel: RPGA-Code 7, RPGA1 = 9/11, RPGA2 = 9\nI/U = 9000 / [(9/11) · 9] ≈ 1 222,22 Ω\nU_MUX = 0,000486 A · 1 222,22 Ω ≈ 0,594 V\nADC_T ≈ (0,594 − 0,65) · 65536 ≈ −3 670 Digits\nNominalbeispiel, keine Gain-Empfehlung.');
    add('Einzelmessung und Werkstrimm','Im Demo-Modus wird der Messwert simuliert. Bei echter Hardware sucht die Software automatisch eine gültige RPGA-Stufe und berechnet den Gesamtwiderstand aus stabilen ADC_T-Rohwerten. Eine externe Messung bleibt optional. Die Genauigkeit hängt von realer SVDD, Referenz und Verstärkung ab. G01/G2OFF und ADC_TC korrigieren die Drift des virtuellen Messwiderstands. Der Demo-Fit nutzt Null-Trimmwerte; der Hardware-Fit verwendet die originalen G01/G2OFF-Wörter aus dem CRC-geprüften NVM.','I_B ≈ (0,65 + ADC_T/65536) / (I/U)\nR_ges ≈ SVDD / I_B','Beispiel: ADC_T = 0, I/U = 1 222,22 Ω\nI_B ≈ 0,65 V / 1 222,22 Ω ≈ 532 µA\nR_ges ≈ 2 V / 0,000532 A ≈ 3 761 Ω\nNur bei gültigem ADC-/RPGA-Arbeitsbereich.');
    try{const r=P.range(model()),i=currentInfo();add('Aktuelles Beispiel','PTC nominal '+fmt(r.ptcMinOhm)+'–'+fmt(r.ptcMaxOhm)+' Ω; R gesamt bei 25 °C '+fmt(r.nominalOhm)+' Ω. Bei SVDD '+i.svdd.toFixed(1)+' V fliessen nominal '+ma(i.nom)+'. Toleranzbereich '+ma(i.min)+'–'+ma(i.max)+'.');}catch(_){}
   }else{
    add('Spannungsmessung','EOC erfasst eine temperaturabhängige Spannung, z. B. von einem NTC/PTC-Spannungsteiler oder einer Diode. Die Diode kann über die interne Stromquelle (nominal 10 µA) gespeist werden. EOC darf nicht gleichzeitig STATUS-Ausgang oder I²C-SDA sein.','U_EOC(T) = U25 + Steigung · (T−25)\nADC_T ≈ (U_EOC − 0,65 V) · TPGA1 · TPGA2 · 32768','Beispiel: U25 = 650 mV; Steigung = −1,8 mV/K\nU_EOC(75 °C) = 650 − 1,8 · 50 = 560 mV\nMit TPGA1 = 2, TPGA2 = 2:\nADC_T ≈ (0,560 − 0,650) · 2 · 2 · 32768\n≈ −11 796 Digits (nominal)');
    add('AFE-Auswahl','Alle 16 TPGA-Kombinationen werden gegen Eingang 0,2–1,2 V, TPGA1-Ausgang −0,45 bis +0,75 V und ADC-Eingang ±0,7 V geprüft. Referenz- und Gain-Toleranz werden berücksichtigt. Ein NTC-Spannungsteiler ist im Allgemeinen nichtlinear; das lineare Modell ist eine Näherung.');
    try{const r=E.plan(model());add('Aktuelles Beispiel','EOC-Spannungsbereich inkl. Toleranz '+fmt(r.min*1000)+'–'+fmt(r.max*1000)+' mV. '+(r.best?'Vorschlag: TPGA1 ×'+r.best.g1+' / TPGA2 ×'+r.best.g2+'.':'Keine passende Verstärkung.'));}catch(_){}
   }
   add('Gelber Bereich','Modellprognose über Betriebstemperatur. Blau: aufgenommene ADC-Rohwerte (je nach Betriebsart simuliert oder real). ADC_S-Drift (TK0/TKE) ist von der Temperaturquelle getrennt. Die digitale Darstellungsgrenze ist keine garantierte analoge Linearitätsgrenze. Die nötige Reserve ist sensorabhängig. Prognosen ersetzen keine Temperaturmessung.');
   return {title:key==='source'?'Temperaturmessquelle · '+heading:heading+' · Berechnung',sections};
  }
  const fields={
   bridgePressureVariation:['Druckabhängigkeit des Brückenwiderstands','560-Unterlagen: etwa 0.1 % Änderung von P0 bis P100. Für die Prognose wird eine beidseitige Hülle angesetzt. Der tatsächliche Wert hängt von der Messzelle ab.'],
   measuredOhm:['Externe Referenzmessung','Optional: Gesamtwiderstand bei bekannter Temperatur am stromlosen Sensor messen. Leer lassen für automatische ADC_T-Rückrechnung.'],
   measuredTemp:['Referenztemperatur','Tatsächliche Temperatur des Sensors während der automatischen Widerstandsermittlung. Nicht die Solltemperatur der Klimakammer verwenden, solange der Sensor noch nicht stabil ist.'],
   measurementUncertainty:['Unsicherheit der Widerstandsschätzung','±15 % ist eine einstellbare technische Annahme für nominale SVDD, Referenz, Verstärkung und Messung; keine garantierte Messgenauigkeit. Bei extern kalibrierter Messung entsprechend anpassen.'],
   bridgeOhm:['Messbrückenwiderstand','Widerstand zwischen SVDD und SVSS der Brücke ohne PTC bei 25 °C. Nicht mit dem Drucksignal in mV/V verwechseln.'],
   parallelOhm:['PTC-Widerstand','Parallelwiderstand bei 25 °C. 7 kΩ ist ein Auslegungswert, keine bestätigte Fertigungsspezifikation.','R(T) = R25 · [1 + TKR·(T−25)/10⁶]'],
   ptcTcr:['PTC-TKR','Relative elektrische Widerstandsänderung in ppm/K. 2’000 ppm/K = +0,2 % pro Kelvin, bei 7 kΩ nominal 14 Ω/K.'],
   minTemp:['Betriebstemperatur','Untere Grenze der AFE-Auslegung, nicht zwingend eine Kalibriertemperatur.'],
   maxTemp:['Betriebstemperatur','Obere Grenze der AFE-Auslegung. Kalibriertemperaturen müssen innerhalb des Betriebsbereichs liegen.'],
   bridgeTolerance:['Brückentoleranz','Fertigungsstreuung bei 25 °C. Bleibt als Unsicherheit bei der PTC-Rückrechnung bestehen.'],
   parallelTolerance:['PTC-Toleranz','Fertigungsstreuung bei 25 °C. Bei Einzelmessung des Gesamtwiderstands wird sie durch die Messunsicherheit ersetzt.'],
   ptcTcrTolerance:['TKR-Toleranz','Unsicherheit der PTC-Steigung, bleibt bis zur Temperaturmessung bestehen.'],
   tk0:['TK0 · Druck-Nullpunkt','Simulierte Verschiebung des ADC_S-Nullpunkts pro Kelvin. Nicht aus dem PTC ableitbar.','Offset(T) = Offset25 + TK0·(T−25)'],
   tke:['TKE · Druckspanne','Simulierte relative Druckhubänderung in ppm/K. Nicht identisch mit elektrischem Brücken-TKR.','Hub(T) = Hub25 · [1 + TKE·(T−25)/10⁶]'],
   eocMv:['EOC-Referenzspannung','Sensor-Ausgangsspannung bei 25 °C. 650 mV ist ein Modellbeispiel.'],
   eocSlope:['EOC-Steigung','Spannungsänderung pro Kelvin. Positive und negative Steigungen möglich. NTC-/PTC-Teiler können nichtlinear sein.'],
   eocTolerance:['Spannungstoleranz','Zusätzliche absolute Spannungstoleranz in mV über den modellierten Temperaturbereich.'],
   eocBias:['Sensorversorgung','Externe Spannung/Teiler: interne Diodenstromquelle aus. Diode: interne Stromquelle nominal 10 µA (8–12 µA); die Spannungskennlinie muss für diese Beschaltung bekannt sein.']
  };
  if(key==='diagnostics'){
   add('Brückenstrom und RPGA','Die Stromgrenzen pro RPGA-Code in Tabelle 4.4-1 sind der spezifizierte Messbereich, keine einstellbaren Stromalarmgrenzen. ADC_T erlaubt eine Stromabschätzung nur im Brückenmodus.');
   add('BS · Brückenversorgung','STATUS.bs_fail meldet nach Integralfilter eine nicht mehr ausreichend geregelte SVDD, z. B. Überlast/Kurzschluss oder zu tiefe VDD. Datenblatt: Abweichungsschwelle −100 bis −3 mV, kein definierter µA-Schwellwert.');
   add('BC · Brückenprüfung','SIP/SIN-Fensterkomparatoren: nominal 0,25 / 0,75 × SVDD. Schwache Stromsenken können offene Eingänge erkennbar machen. Ein PTC-Unterbruch parallel zur intakten Brücke wird nicht zwingend erkannt.');
   add('ACD · Messkette','Automatischer Nullsignal-Test der Druckmesskette (CFG_EN.s_acd_en), reduziert Abtastrate um Faktor sechs. BS/BC nutzen Integralfilter CFG_SBC_INTF.');
   add('Alarm und Fehlerreaktionen','Druckalarm vergleicht DSP_S mit ALARM_LO/HI und Hysterese. ERR_MASK erlaubt bei dokumentierten Fehlern Ersatzwerte oder High-Z. Frei einstellbare Stromüberwachung wäre separate Softwarelogik; in dieser DEV-Version werden keine Stromalarme am Chip programmiert.');
   return {title:'Brückenstrom, Diagnosen und Alarme',sections};
  }
  const examples={parallelOhm:'R₂₅ = 7 000 Ω; TKR = 2 000 ppm/K; T = 75 °C\nR = 7 000 · (1 + 0,1) = 7 700 Ω',tk0:'Offset₂₅ = 100 Digits; TK0 = 25 Digits/K; T = 75 °C\nOffset = 100 + 25 · 50 = 1 350 Digits',tke:'Hub₂₅ = 20 000 Digits; TKE = 300 ppm/K; T = 75 °C\nHub = 20 000 · (1 + 0,015) = 20 300 Digits'};
  const f=fields[key];if(f){add(f[0],f[1],f[2],examples[key]);return {title:f[0],sections};}return {title:heading,sections};
 }
 function formulaText(host,value){
  const parts=String(value).split(/([A-Za-zΑ-Ωα-ω]+_(?:[A-Za-z0-9]+)|\bT[0-3]\b)/g);
  for(const part of parts){
   const match=part.match(/^([A-Za-zΑ-Ωα-ω]+)_([A-Za-z0-9]+)$/)||part.match(/^(T)([0-3])$/);
   if(!match){host.append(document.createTextNode(part));continue;}
   const sub=document.createElement('sub');sub.textContent=match[2];host.append(document.createTextNode(match[1]),sub);
  }
 }
 function showHelp(key){
  let d=$('ptcHelpDialog');
  if(!d){d=document.createElement('dialog');d.id='ptcHelpDialog';d.className='nvmrecon-formula-dialog';d.setAttribute('aria-labelledby','ptcHelpTitle');d.addEventListener('click',e=>{if(e.target===d)d.close()});document.body.appendChild(d);}
  const {title,sections}=contentFor(key);d.replaceChildren();
  const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node;};
  const close=el('button','Schliessen ×','nvmrecon-formula-close');close.type='button';close.onclick=()=>d.close();
  const content=el('div','','nvmrecon-formula-content');
  const h=el('h2',title,'nvmrecon-formula-title');h.id='ptcHelpTitle';
  content.append(el('div','SO WIRD DER WERT BERECHNET','nvmrecon-formula-eyebrow'),h);
  const list=el('ol','','nvmrecon-formula-steps');
  for(const item of sections){
   const li=el('li');li.append(el('h3',item.title));
   if(item.formula){
    if(typeof ELMOS_FORMULA_VIEW!=='undefined')li.append(ELMOS_FORMULA_VIEW.comparison(item.formula,item.example,'Rechenbeispiel · Modellwerte'));
    else{
    const grid=el('div','','ptc-help-comparison'),left=el('div'),right=el('div');
    left.append(el('strong','Formel','ptc-formula-label'));
    const formula=el('div','','nvmrecon-formula-equation');formulaText(formula,item.formula);left.append(formula);grid.append(left);
    if(item.example){right.append(el('strong','Rechenbeispiel','ptc-formula-label'));const example=el('div','','nvmrecon-formula-values');formulaText(example,item.example);right.append(example);grid.append(right);}
    li.append(grid);
    }
   }
   li.append(el('p',item.body,'nvmrecon-formula-description'));list.append(li);
  }
  content.append(list,el('p','Grundlage: Elmos 25DS0170E.04, Kap. 3.3, 4.4, 4.5.2–3, 6.2.2–3, 6.3 und 7.2.1. Modellannahmen sind keine Hardwarefreigabe.','nvmrecon-formula-disclaimer'));
  const wiki=el('a','Ausführliche Erklärung im Wiki ↗');wiki.href='wiki.html#'+(key==='diagnostics'?'status':key==='tk0'||key==='tke'?'tk':key==='source'?'temperatur-quellen':key.startsWith('eoc')?'eoc':key==='afe'||key==='method'?($('calTempSource')?.value==='external'?'eoc':$('calTempSource')?.value==='bridge'?'rpga':'temperatur-quellen'):'ptc');wiki.target='_blank';wiki.rel='noopener noreferrer';content.append(wiki);
  d.append(close,content);if(!d.open)d.showModal();close.focus();
 }
 document.addEventListener('click',e=>{const b=e.target.closest?.('[data-ptc-help]');if(!b)return;e.preventDefault();e.stopPropagation();showHelp(b.dataset.ptcHelp);});

 window.ELMOS_PTC_DEV_UI={mount,active,refresh,sourceChanged,validate,requireAfe,update,pressureBand,currentInfo};
})();