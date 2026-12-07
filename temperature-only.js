/* Independent temperature characterization. No NVM/AFE configuration changes. */
(function(root){
'use strict';
const finite=Number.isFinite;
function fit(points,key){
 const n=points.length,x=points.map(p=>p.temperature),y=points.map(p=>p[key]);
 if(n<2||!x.every(finite)||!y.every(finite))return null;
 const avg=a=>a.reduce((s,v)=>s+v,0)/n,mx=avg(x),my=avg(y);
 const den=x.reduce((s,v)=>s+(v-mx)**2,0);
 if(den<1e-9)return null;
 const slope=x.reduce((s,v,i)=>s+(v-mx)*(y[i]-my),0)/den;
 const intercept=my-slope*mx,residuals=x.map((v,i)=>y[i]-(intercept+slope*v));
 return {slope,intercept,maxResidual:Math.max(...residuals.map(Math.abs)),rms:Math.sqrt(avg(residuals.map(v=>v*v)))};
}
function analyze(points,span){
 const pressure=fit(points,'adcS'),temperature=fit(points,'adcT'),tc=fit(points,'adcTC');
 return {pressure,temperature,tc,tk0PercentPerK:pressure&&finite(span)&&span>0?100*pressure.slope/span:null};
}
if(typeof module!=='undefined'&&module.exports)module.exports={fit,analyze};
if(!root?.document)return;
const doc=root.document, $=id=>doc.getElementById(id);
let points=[],busy=false,session=null;
function download(name,data,type){
 const url=URL.createObjectURL(new Blob([data],{type})),a=doc.createElement('a');
 a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function open(){
 if(!root.ELMOS_TEMPERATURE_ONLY_CAPTURE){alert('Temperaturmessung ist in diesem App-Modus noch nicht verfügbar.');return}
 if(!$('tempOnlyDialog')){
  const d=doc.createElement('dialog');d.id='tempOnlyDialog';d.style.cssText='width:min(860px,95vw);max-height:90vh;overflow:auto;border:1px solid var(--line);border-radius:14px;padding:22px;background:var(--paper);color:var(--ink)';
  d.innerHTML='<div class="between"><h2>Temperaturabgleich · Charakterisierung</h2><button id="tempOnlyClose" type="button">Schliessen</button></div><p>Druck konstant halten (bei Differenzdruck beide Anschlüsse auf gleichem Druck). Referenztemperatur nach Stabilisierung eingeben. Keine Änderung der Kalibrierung oder des NVM.</p><div class="fieldrow"><label>Referenztemperatur [°C]<input id="tempOnlyRef" type="number" step="0.1" value="25"></label><label>ADC_S-Messspanne [Digits], optional<input id="tempOnlySpan" type="number" min="1" step="any" placeholder="Für %FS/K"></label></div><label style="margin:10px 0"><input type="checkbox" id="tempOnlyStable"> Referenztemperatur stabil und Druck unverändert</label><div class="flex"><button class="primary" id="tempOnlyCapture" type="button">Messpunkt aufnehmen</button><button id="tempOnlyReset" type="button">Neue Messreihe</button></div><p id="tempOnlyStatus" role="status" aria-live="polite"></p><div style="overflow:auto"><table style="width:100%;text-align:right"><thead><tr><th>°C</th><th>ADC_S</th><th>ADC_T</th><th>ADC_TC</th><th>Streuung S/T</th></tr></thead><tbody id="tempOnlyRows"></tbody></table></div><div id="tempOnlyResult" class="callout"></div><svg id="tempOnlyChart" viewBox="0 0 640 240" role="img" aria-label="ADC_S über Referenztemperatur" style="width:100%;max-height:240px"></svg><div class="flex"><button id="tempOnlyJson" type="button">JSON exportieren</button><button id="tempOnlyCsv" type="button">CSV exportieren</button></div>';
  doc.body.append(d);
  d.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
  $('tempOnlyClose').onclick=()=>{if(!busy)d.close()};
  $('tempOnlyReset').onclick=()=>{if(!busy&&(!points.length||confirm('Bisherige Messpunkte löschen? Bei Bedarf zuerst exportieren.'))){points=[];session=null;status('Neue Messreihe bereit.');render()}};
  $('tempOnlySpan').oninput=render;
  $('tempOnlyCapture').onclick=capture;
  $('tempOnlyJson').onclick=()=>download(fileName()+'.json',JSON.stringify({schema:'elmos-temperature-characterization-v1',version:doc.body.dataset.appVersion,identity:session,points,analysis:analyze(points,span()),notice:'Nur Charakterisierung; keine NVM- oder AFE-Konfiguration geschrieben.'},null,2),'application/json');
  $('tempOnlyCsv').onclick=()=>download(fileName()+'.csv','uid;timestamp;temperature_C;ADC_S;ADC_T;ADC_TC;spread_S;spread_T\n'+points.map(p=>[p.uid,p.at,p.temperature,p.adcS,p.adcT,p.adcTC,p.spreadS,p.spreadT].join(';')).join('\n'),'text/csv;charset=utf-8');
 }
 render();$('tempOnlyDialog').showModal();
}
function fileName(){return 'ELMOS_Temperatur_'+(session?.uid||'unbekannt')+'_'+new Date().toISOString().replace(/[:.]/g,'-')}
function span(){return $('tempOnlySpan').valueAsNumber}
function status(s){$('tempOnlyStatus').textContent=s}
async function capture(){
 if(busy)return;
 const t=$('tempOnlyRef').valueAsNumber;
 if(!finite(t)||t< -40||t>125){status('Gültige Referenztemperatur von -40 bis 125 °C eingeben. Sensorgrenzwerte beachten.');return}
 if(!$('tempOnlyStable').checked){status('Zuerst Temperaturstabilität und konstanten Druck bestätigen.');return}
 busy=true;render();status('UID, Messprofil und 9 frische ADC-Messungen werden geprüft …');
 try{
  const point=await root.ELMOS_TEMPERATURE_ONLY_CAPTURE(session,9);
  if(point.spreadS>35||point.spreadT>35){status('Messpunkt nicht übernommen: ADC-Streuung S/T '+point.spreadS+'/'+point.spreadT+' Digits (Grenze 35). Stabilisierung abwarten und erneut messen.');return}
  session=session||{uid:point.uid,profile:point.profile,channel:point.channel};
  points.push({...point,temperature:t});
  status('Messpunkt '+points.length+' gespeichert. UID: '+point.uid);
  $('tempOnlyStable').checked=false;
 }catch(e){status('Messpunkt nicht übernommen: '+String(e.message||e))}
 finally{busy=false;render()}
}
function render(){
 if(!$('tempOnlyDialog'))return;
 for(const id of ['tempOnlyClose','tempOnlyCapture','tempOnlyReset','tempOnlyRef','tempOnlySpan','tempOnlyStable'])$(id).disabled=busy;
 for(const id of ['tempOnlyCsv','tempOnlyJson'])$(id).disabled=busy||!points.length;
 const rows=$('tempOnlyRows');rows.replaceChildren();
 for(const p of points){const tr=doc.createElement('tr');for(const v of [p.temperature,p.adcS,p.adcT,p.adcTC,p.spreadS+' / '+p.spreadT]){const td=doc.createElement('td');td.textContent=v;tr.append(td)}rows.append(tr)}
 const a=analyze(points,span()),f=v=>finite(v)?v.toFixed(4):'—';
 $('tempOnlyResult').textContent=points.length===0?'Noch keine Messpunkte.':!a.pressure?'Mindestens zwei unterschiedliche Referenztemperaturen erforderlich.':'TK0: '+f(a.pressure.slope)+' Digits/K · '+f(a.tk0PercentPerK)+' %FS/K · ADC_T: '+f(a.temperature?.slope)+' Digits/K · Max. linearer Restfehler ADC_S: '+f(a.pressure.maxResidual)+' Digits. '+(session.channel==='ADC_T'?'ADC_T ist interner Temperaturkanal.':session.channel==='ADC_TC'?'Interner Kanal ADC_TC; Steigung '+f(a.tc?.slope)+' Digits/K.':'Interner Temperaturkanal nicht eindeutig erkannt.')+' Keine TKS-Ermittlung ohne Druckvariation.';
 const svg=$('tempOnlyChart');svg.replaceChildren();
 if(!points.length)return;
 const ts=points.map(p=>p.temperature),ys=points.map(p=>p.adcS),minT=Math.min(...ts),maxT=Math.max(...ts),minY=Math.min(...ys),maxY=Math.max(...ys);
 const x=v=>64+540*(v-minT)/(maxT-minT||1),y=v=>190-155*(v-minY)/(maxY-minY||1);
 const el=(tag,attrs,txt)=>{const e=doc.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);if(txt!==undefined)e.textContent=txt;svg.append(e)};
 el('path',{d:'M64 30V190H610',stroke:'currentColor',fill:'none'});
 el('text',{x:65,y:20,fill:'currentColor','font-size':12},'ADC_S [Digits]');
 el('text',{x:610,y:228,fill:'currentColor','text-anchor':'end','font-size':12},'Referenztemperatur [°C]');
 for(const [v,px] of [[minT,64],[maxT,604]])el('text',{x:px,y:210,fill:'currentColor','text-anchor':'middle','font-size':11},String(v));
 for(const [v,py] of [[minY,190],[maxY,35]])el('text',{x:59,y:py,fill:'currentColor','text-anchor':'end','font-size':11},String(v));
 if(a.pressure){const q=a.pressure;el('line',{x1:x(minT),x2:x(maxT),y1:y(q.intercept+q.slope*minT),y2:y(q.intercept+q.slope*maxT),stroke:'var(--blue)','stroke-dasharray':'5 4'})}
 points.forEach(p=>el('circle',{cx:x(p.temperature),cy:y(p.adcS),r:4,fill:'var(--blue)'}));
}
root.ELMOS_TEMPERATURE_ONLY={open};
})(typeof window==='undefined'?null:window);
