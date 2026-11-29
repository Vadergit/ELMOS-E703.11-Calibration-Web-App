'use strict';
(function(){
function afeModel(p){
 const P1=[3.5,6,8.5,11],P2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10], vs=[1.6,2,2.4];
 const vals=[p.offset,p.span,p.drift,p.tke,p.sv,p.aadc,p.target,p.g1,p.g2];
 if(!vals.every(Number.isFinite)||p.span<0||p.drift<0||p.tke<0||p.tke>100||!vs.includes(p.sv)||p.aadc<=0||p.target<=0||p.target>32767||!(p.g1===0||P1.includes(p.g1))||!(p.g2===0||P2.includes(p.g2))||![1,-1].includes(p.dir))throw Error("invalid inputs");
 const lim=Math.min(.7,p.target/(32768*p.aadc)), m=p.span*(1+p.tke/100), lo=-p.drift+Math.min(0,p.dir*m), hi=p.drift+Math.max(0,p.dir*m);
 const profiles=[];
 for(const g1 of P1.filter(x=>!p.g1||x===p.g1))for(const g2 of P2.filter(x=>!p.g2||x===p.g2))for(let k=-8;k<=8;k++){
  let L=-Infinity,H=Infinity, adcL=-Infinity,adcH=Infinity,preL=-Infinity,preH=Infinity;
  const V=p.tol?[p.sv-.2,p.sv+.2]:[p.sv],G1=p.tol?[g1*.95,g1*1.05]:[g1],G2=p.tol?[g2*.95,g2*1.05]:[g2],dac=k*50,D=p.tol?[dac-Math.max(5,Math.abs(dac)*.054),dac+Math.max(5,Math.abs(dac)*.054)]:[dac], E=p.tol?[-.23,.23]:[0]; // E is input offset mV, 80 µV + 0.9 µV/K × 165 K rounded up
  for(const v of V)for(const a of G1)for(const b of G2)for(const d of D)for(const e of E){
   const pre=2*Math.min(1.5-v/2,v/2-.38)*1000/v;
   const al=(-lim*1000/(v*b)-d)/a-e/v, ah=(lim*1000/(v*b)-d)/a-e/v;
   const pl=-pre/a-e/v, ph=pre/a-e/v;
   preL=Math.max(preL,pl);preH=Math.min(preH,ph);adcL=Math.max(adcL,al);adcH=Math.min(adcH,ah);
  }
  L=Math.max(preL,adcL);H=Math.min(preH,adcH);
  if(L>H)continue;
  const low=L-lo,high=H-hi, ok=p.offset>=low-1e-9&&p.offset<=high+1e-9;
  const baseFits=p.offset-p.drift>=L-1e-9&&p.offset+p.drift<=H+1e-9;
  const maxSpan=baseFits?Math.max(0,(p.dir===1?H-p.offset-p.drift:p.offset-p.drift-L)/(1+p.tke/100)):null;
  const maxDrift=Math.min(p.offset+Math.min(0,p.dir*m)-L,H-p.offset-Math.max(0,p.dir*m));
  const v0=(g1*(p.offset+lo)+dac)*p.sv*g2/1000,v1=(g1*(p.offset+hi)+dac)*p.sv*g2/1000;
  profiles.push({g1,g2,k,dac,L,H,preL,preH,adcL,adcH,low,high,ok,maxSpan,maxDrift:maxDrift>=-1e-9?Math.max(0,maxDrift):null,v0,v1,peak:Math.max(Math.abs(v0),Math.abs(v1)),gain:g1*g2});
 }
 function merge(xs){const out=[];for(const [l,h] of xs.sort((a,b)=>a[0]-b[0])){const z=out[out.length-1];if(z&&l<=z[1]+1e-9)z[1]=Math.max(z[1],h);else out.push([l,h]);}return out;}
 const intervals=merge(profiles.filter(x=>x.low<=x.high).map(x=>[x.low,x.high]));
 const good=profiles.filter(x=>x.ok).sort((a,b)=>b.gain-a.gain||b.g1-a.g1||a.peak-b.peak||Math.abs(a.k)-Math.abs(b.k));
 const best=good[0]||null;
 const maxBy=(key)=>profiles.filter(x=>x[key]!==null).sort((a,b)=>b[key]-a[key]||b.gain-a.gain)[0]||null;
 return {lim,lo,hi,intervals,best,count:good.length,maxSpan:maxBy("maxSpan"),maxDrift:maxBy("maxDrift"),profiles};
}

if(typeof module!=='undefined'&&module.exports)module.exports={afeModel};
if(typeof document==='undefined')return;
const root=document.querySelector('[data-afe-limits]');if(!root)return;
const en=document.documentElement.lang==='en', tr=(de,eng)=>en?eng:de;
const fmt=(x,d=2)=>Number.isFinite(x)?x.toLocaleString(en?'en-GB':'de-CH',{maximumFractionDigits:d,minimumFractionDigits:0}):'–';
const num=(id,de,eng,val,unit,hint,min,max)=>'<label class="al-field"><strong>'+tr(de,eng)+' <small>'+unit+'</small></strong><input id="al-'+id+'" type="number" step="any" value="'+val+'" '+(min!==undefined?'min="'+min+'"':'')+' '+(max!==undefined?'max="'+max+'"':'')+'><small>'+hint+'</small></label>';
const select=(id,de,eng,opts,def,hint)=>'<label class="al-field"><strong>'+tr(de,eng)+'</strong><select id="al-'+id+'">'+opts.map(([v,t])=>'<option value="'+v+'" '+(v===def?'selected':'')+'>'+t+'</option>').join('')+'</select><small>'+hint+'</small></label>';
const auto=tr('Automatisch','Automatic');
root.innerHTML='<div class="al-top"><div><span class="article-meta">'+tr('AUSLEGUNGSWERKZEUG · MODELL','DESIGN TOOL · MODEL')+'</span><h3>'+tr('Was möchtest du berechnen?','What would you like to calculate?')+'</h3></div><button type="button" id="al-reset">'+tr('Beispiel laden','Reset example')+'</button></div>'+
select('mode','Berechnungsziel','Calculation goal',[[0,tr('Brücke prüfen & Gain finden','Check bridge & find gain')],[1,tr('Zulässigen Nullpunkt berechnen','Find allowed zero offset')],[2,tr('Maximalen Druckhub berechnen','Find maximum pressure span')],[3,tr('Maximalen Temperatur-Offset berechnen','Find maximum temperature offset drift')]],0,tr('Wähle die gesuchte Grösse. Die anderen Werte bleiben fest.','Select the unknown quantity. The other values remain fixed.'))+
'<div class="al-panel"><h3>'+tr('1 · Sensordaten','1 · Sensor data')+'</h3><div class="al-fields">'+
num('offset','Nullpunkt bei Referenztemperatur','Zero at reference temperature',-.5,'mV/V',tr('Vorzeichen beachten; bei 0 % Druck.','Signed value at 0% pressure.'))+
num('span','Druckhub (0 → 100 %)','Pressure span (0 → 100%)',3.7,'mV/V',tr('Betrag der Signaländerung, nicht Endwert.','Magnitude of the change, not the end value.'),0)+
select('dir','Signalrichtung','Signal direction',[[1,tr('Steigend (+)','Rising (+)')],[-1,tr('Fallend (−)','Falling (−)')]],1,tr('Bei steigendem Druck.','As pressure increases.'))+
num('drift','Max. TK0-Abweichung','Max. zero drift',.2,'± mV/V',tr('Grösste absolute Nullpunktänderung über den gesamten Temperaturbereich.','Largest absolute zero shift over the entire temperature range.'),0)+
num('tke','Max. Hubänderung TKE','Max. span change',5,'± %',tr('Relative Hubänderung über den gesamten Temperaturbereich.','Relative span change over the whole temperature range.'),0,100)+
'</div><details><summary>'+tr('Temperaturgang in Abweichung umrechnen','Convert thermal coefficients to drift')+'</summary><div class="al-fields">'+
num('tref','Referenztemperatur','Reference temperature',25,'°C','',-40,125)+num('tmin','Min. Temperatur','Min. temperature',-20,'°C','',-40,125)+num('tmax','Max. Temperatur','Max. temperature',85,'°C','',-40,125)+num('tk0','TK0-Betrag','Absolute TK0',.3,'mV/V / 100 K','',0)+num('tkes','TKE-Betrag','Absolute TKE',5,'% / 100 K','',0)+
'</div><button type="button" id="al-thermal">'+tr('Abweichungen übernehmen','Apply drift values')+'</button><p id="al-thermal-msg" role="status"></p></details></div>'+
'<div class="al-panel"><h3>'+tr('2 · Elmos-Einstellungen','2 · Elmos settings')+'</h3><div class="al-fields">'+
select('sv','Brückenversorgung SVDD','Bridge supply SVDD',[[1.6,'1.6 V'],[2,'2.0 V'],[2.4,'2.4 V']],2.4,tr('2.4 V benötigt VDD ≥ 3.0 V.','2.4 V requires VDD ≥ 3.0 V.'))+
select('g1','PGA1 (erste Stufe)','PGA1 (first stage)',[[0,auto],...[3.5,6,8.5,11].map(x=>[x,x+'×'])],0,tr('Hohe Verstärkung verbessert die Signalausnutzung.','High gain improves signal utilisation.'))+
select('g2','PGA2 (zweite Stufe)','PGA2 (second stage)',[[0,auto],...[2,2.22,2.5,2.86,3.33,4,5,6.67,10].map(x=>[x,x+'×'])],0,tr('Nur dokumentierte Verstärkungen.','Documented gain values only.'))+
'</div><details><summary>'+tr('Experteneinstellungen · Reserve & Toleranzen','Expert settings · reserve & tolerances')+'</summary><div class="al-fields">'+
num('aadc','ADC-Faktor AADC','ADC factor AADC',.953854,'V⁻¹',tr('Beispielwert; für dein Filterprofil gemäss Tabelle 7.5-1 einsetzen.','Example value; enter the factor for your filter per table 7.5-1.'),.000001)+
num('target','ADC-Rohwertgrenze','ADC raw-code limit',25000,'Digits',tr('Planungsziel; die analoge Grenze ±700 mV gilt zusätzlich.','Planning target; the analogue ±700 mV limit also applies.'),1,32767)+
select('tol','Bauteiltoleranzen','Component tolerances',[[0,tr('Nominell (typische Werte)','Nominal (typical values)')],[1,tr('Konservative Eckwerte','Conservative corners')]],0,tr('SVDD, Gains, DAC und Eingangsoffset; keine vollständige Garantie.','SVDD, gains, DAC and input offset; not a full guarantee.'))+
'</div></details></div><div class="al-results"><h3>'+tr('3 · Ergebnis','3 · Results')+'</h3><div id="al-output" aria-live="polite"></div></div>';
const $=id=>root.querySelector('#al-'+id), ids=['offset','span','drift','tke','sv','g1','g2','dir','aadc','target','tol','mode'];
function card(label,value,detail){return '<div class="al-card"><small>'+label+'</small><strong>'+value+'</strong><span>'+detail+'</span></div>';}
function profile(x){return x?'PGA1 '+fmt(x.g1)+'× · PGA2 '+fmt(x.g2)+'× · DAC '+(x.k>0?'+':'')+x.k:'–';}
function render(){
 const mode=Number($('mode').value),unknown=[null,'offset','span','drift'][mode];
 for(const id of ['offset','span','drift']){$(id).disabled=id===unknown;$(id).closest('label').classList.toggle('al-unknown',id===unknown);}
 const p={};for(const id of ids){if(id==='mode')continue;const e=$(id);p[id]=id===unknown?0:e.value.trim()===''||!e.validity.valid?NaN:Number(e.value);}
 p.tol=!!p.tol;
 let q;try{q=afeModel(p)}catch(e){$('output').innerHTML='<p class="wiki-note">'+tr('Bitte alle aktiven Eingaben vollständig und im gültigen Bereich ausfüllen.','Complete all active inputs with valid values.')+'</p>';return;}
 const intervalText=q.intervals.map(([l,h])=>fmt(l)+' … '+fmt(h)).join(' / ');
 const has=mode===1?q.intervals.length>0:mode===2?!!q.maxSpan:mode===3?!!q.maxDrift:!!q.best;
 const chosen=mode===2?q.maxSpan:mode===3?q.maxDrift:mode===0?q.best:null;
 const chosenP={...p};if(mode===2&&chosen)chosenP.span=chosen.maxSpan;if(mode===3&&chosen)chosenP.drift=chosen.maxDrift;
 const evaluated=chosen?afeModel(chosenP).profiles.find(x=>x.g1===chosen.g1&&x.g2===chosen.g2&&x.k===chosen.k):null;
 let html='<div class="al-status '+(has?'al-good':'al-bad')+'"><strong>'+ (has?tr('✓ Modell: Bereich gefunden','✓ Model: feasible range found'):tr('Kein passendes Profil im gewählten Modell','No feasible profile in selected model'))+'</strong><span>'+ (has?tr('Ein gemeinsames Gain-/DAC-Profil muss alle Druck- und Temperaturgrenzen abdecken.','One common gain/DAC profile must cover all pressure and temperature limits.'):tr('Gain freigeben, SVDD ändern, Hub oder Temperaturreserve verkleinern.','Allow automatic gain, change SVDD or reduce span or drift.'))+'</span></div>';
 html=html.replace('Modell: Bereich gefunden',p.tol?'Eckwertmodell: Bereich gefunden':'Nominelles Modell: Bereich gefunden');
 html+='<div class="al-cards">';
 if(mode===0||mode===1)html+=card(tr('Zulässiger Nullpunkt bei Referenz','Allowed reference zero'),q.intervals.length?(q.intervals.length===1?intervalText:fmt(q.intervals[0][0])+' … '+fmt(q.intervals.at(-1)[1])+'*')+' mV/V':'–',tr('DAC darf je Nullpunkt neu gewählt werden.','DAC may be selected separately for each zero.'));
 if(mode===0||mode===2)html+=card(tr('Maximaler Druckhub','Maximum pressure span'),q.maxSpan?fmt(q.maxSpan.maxSpan,3)+' mV/V':'–',profile(q.maxSpan));
 if(mode===0||mode===3)html+=card(tr('Maximaler Temperatur-Offset','Maximum zero drift'),q.maxDrift?'± '+fmt(q.maxDrift.maxDrift,3)+' mV/V':'–',profile(q.maxDrift));
 if(mode===0)html+=card(tr('Passende Profile','Feasible profiles'),fmt(q.count,0),tr('Gain- und DAC-Kombinationen','Gain and DAC combinations'));
 html+=card(tr('Wirksame ADC-Grenze','Effective ADC limit'),'± '+fmt(q.lim*1000,1)+' mV','± '+fmt(q.lim*32768*p.aadc,0)+' Digits · '+tr('Planungsmodell','Planning model'))+'</div>';
 if((mode===0||mode===1)&&q.intervals.length>1)html+='<p class="wiki-note">* '+tr('Achtung, Lücken zwischen den zulässigen Nullpunktintervallen: ','Caution, gaps between feasible zero intervals: ')+intervalText+' mV/V</p>';
 if(evaluated){const x=evaluated, gain=x.gain, d=x.dac;const left=Math.max(0,Math.min(100,50+50*x.v0/q.lim)),right=Math.max(0,Math.min(100,50+50*x.v1/q.lim));html+='<div class="al-profile"><h4>'+tr('Passendes Profil und Aussteuerung','Feasible profile and utilisation')+'</h4><strong>'+profile(x)+'</strong><p>'+tr('Gesamtverstärkung','Total gain')+' '+fmt(gain,2)+'× · DAC '+fmt(d)+' mV/V · '+tr('analoge Kompensation an der Brücke','bridge-referred DAC compensation')+' '+fmt(-d/x.g1,3)+' mV/V</p><div class="al-bar" role="img" aria-label="'+tr('Nomineller ADC-Bereich','Nominal ADC range')+'"><i style="left:'+Math.min(left,right)+'%;width:'+Math.max(.5,Math.abs(right-left))+'%"></i><b></b></div><div class="al-scale"><span>−'+fmt(q.lim*1000,1)+' mV</span><span>0</span><span>+'+fmt(q.lim*1000,1)+' mV</span></div><p>'+tr('Nominelles Signal bei allen Ecken','Nominal signal across corners')+': '+fmt(x.v0*1000,2)+' … '+fmt(x.v1*1000,2)+' mV · '+fmt(x.v0*p.aadc*32768,0)+' … '+fmt(x.v1*p.aadc*32768,0)+' Digits</p><p>'+tr('ADC-Hub bei Referenztemperatur','ADC span at reference temperature')+': '+fmt(chosenP.span*chosenP.sv*gain*p.aadc*32768/1000,0)+' Digits · '+tr('PGA1-Grenzen an Brücke','PGA1 limits referred to bridge')+': '+fmt(x.preL)+' … '+fmt(x.preH)+' mV/V</p><p>'+tr('Zulässiger Brücken-Gesamtbereich mit diesem festen DAC','Allowed total bridge signal with this fixed DAC')+': '+fmt(x.L)+' … '+fmt(x.H)+' mV/V</p><small>'+tr('Die Balkenanzeige zeigt typische Werte, auch im Eckwertmodus.','The bar shows typical values, including in corner mode.')+'</small></div>';
 html+='<details><summary>'+tr('Rechenweg anzeigen','Show calculations')+'</summary><div class="al-formula"><span>V<sub>ADC</sub> = SVDD × PGA2 × (PGA1 × B + DAC) / 1000</span><span>'+fmt(p.sv)+' × '+fmt(x.g2)+' × ('+fmt(x.g1)+' × '+fmt(chosenP.offset+afeModel(chosenP).hi,3)+' + '+fmt(d)+') / 1000 V <small>'+tr('(Beispiel: obere Brückenecke)','(example: upper bridge corner)')+'</small></span></div><div class="al-formula"><span>B<sub>PGA1,max</sub> = 2000 × min(1.5 − SVDD/2, SVDD/2 − 0.38) / (SVDD × PGA1)</span><span>'+fmt(2000*Math.min(1.5-p.sv/2,p.sv/2-.38)/(p.sv*x.g1),3)+' mV/V · '+tr('nominell','nominal')+'</span></div><div class="al-formula"><span>ADC<sub>S</sub> = V<sub>ADC</sub> × AADC × 32768</span><span>'+fmt(x.v1,5)+' × '+fmt(p.aadc,6)+' × 32768 = '+fmt(x.v1*p.aadc*32768,0)+' Digits</span></div></details>';
 }
 if(mode===0&&q.best){html+='<details><summary>'+tr('Weitere passende Profile','Other feasible profiles')+'</summary><div class="al-scroll"><table><thead><tr><th>PGA1</th><th>PGA2</th><th>DAC</th><th>'+tr('ADC Spitze','ADC peak')+'</th></tr></thead><tbody>'+q.profiles.filter(x=>x.ok).sort((a,b)=>b.gain-a.gain||b.g1-a.g1||a.peak-b.peak).slice(0,15).map(x=>'<tr><td>'+fmt(x.g1)+'</td><td>'+fmt(x.g2)+'</td><td>'+x.k+'</td><td>'+fmt(x.peak*1000,1)+' mV</td></tr>').join('')+'</tbody></table></div></details>';}
 html+='<p class="al-note">'+tr('Grenzen einzeln berechnet: Maximaler Hub und maximaler TK0 sind nicht gleichzeitig erreichbar. Die DSP-Koeffizienten, DSP-Sättigung, Brückenstrom, Common-Mode am Eingang, Rauschen und Nichtlinearität werden nicht freigegeben.','Limits calculated independently: maximum span and maximum zero drift cannot be combined. DSP coefficients, DSP saturation, bridge current, input common mode, noise and nonlinearity are not validated.')+'</p>';
 $('output').innerHTML=html;
}
root.addEventListener('input',render);root.addEventListener('change',render);
$('reset').onclick=()=>{const defaults={offset:-.5,span:3.7,drift:.2,tke:5,sv:2.4,g1:0,g2:0,dir:1,aadc:.953854,target:25000,tol:0,mode:0,tref:25,tmin:-20,tmax:85,tk0:.3,tkes:5};for(const [k,v] of Object.entries(defaults))$(k).value=v;$('thermal-msg').textContent='';render();};
$('thermal').onclick=()=>{const keys=['tref','tmin','tmax','tk0','tkes'],v=keys.map(k=>$(k).value.trim()!==''&&$(k).validity.valid?Number($(k).value):NaN);if(!v.every(Number.isFinite)||v[1]>v[0]||v[2]<v[0]){$('thermal-msg').textContent=tr('Temperaturbereich und Referenz prüfen.','Check temperature range and reference.');return;}const dt=Math.max(v[0]-v[1],v[2]-v[0]);if(v[4]*dt/100>100){$('thermal-msg').textContent=tr('Hubänderung über 100 % wird nicht modelliert.','Span changes above 100% are not modelled.');return;}$('drift').value=+(v[3]*dt/100).toFixed(8);$('tke').value=+(v[4]*dt/100).toFixed(8);$('thermal-msg').textContent=tr('Abweichungen übernommen.','Drift values applied.');render();};
render();
})();
