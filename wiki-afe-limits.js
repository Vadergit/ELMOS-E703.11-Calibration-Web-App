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

function minimumModel(p,q,o){
 if(![o.dsp,o.window,o.bits,o.noise,o.error,o.reserve].every(Number.isFinite)||!Number.isInteger(o.dsp)||o.dsp<1000||o.dsp>32000||o.window<=0||o.window>1||!Number.isInteger(o.bits)||o.bits<1||o.bits>16||o.noise<0||o.error<=0||o.error>100||o.reserve<0||o.reserve>=100)throw Error('Invalid quality settings');
 const gain=(32767/4096)*Math.min(32767/32768,1-o.reserve/100),rawDSP=2*o.dsp/gain,rawSW=4000/o.window,rawRes=2**o.bits-1,sv=p.sv-(p.tol?.2:0),cold=1-p.tke/100;
 const candidates=q.profiles.filter(x=>x.maxSpan!==null).map(x=>{
 const sensitivity=sv*x.gain*(p.tol?.95**2:1)*p.aadc*32768/1000;
 const limits=[rawDSP/sensitivity,rawSW/sensitivity,cold>0?rawRes/(sensitivity*cold):Infinity,cold>0?o.noise/(1000*sv*(o.error/100)*cold):Infinity];
 const minimum=Math.max(...limits),feasible=Number.isFinite(minimum)&&minimum<=x.maxSpan+1e-9;
 return {...x,sensitivity,limits,minimum,feasible,actual:feasible&&p.span>=minimum-1e-9&&x.ok};
 });
 const valid=candidates.filter(x=>x.feasible).sort((a,b)=>a.minimum-b.minimum||b.gain-a.gain||b.g1-a.g1||b.maxSpan-a.maxSpan);
 const intervals=[];for(const [l,h] of valid.map(x=>[x.minimum,x.maxSpan]).sort((a,b)=>a[0]-b[0])){const z=intervals.at(-1);if(z&&l<=z[1]+1e-9)z[1]=Math.max(z[1],h);else intervals.push([l,h]);}
 return {best:valid[0]||null,diagnostic:candidates.sort((a,b)=>a.minimum-b.minimum||b.maxSpan-a.maxSpan)[0]||null,actual:valid.find(x=>x.actual)||null,intervals,gain,rawDSP,rawSW,rawRes,sv,cold};
}
if(typeof module!=='undefined'&&module.exports)module.exports={afeModel,minimumModel};
if(typeof document==='undefined')return;
const root=document.querySelector('[data-afe-limits]');if(!root)return;
const en=document.documentElement.lang==='en', tr=(de,eng)=>en?eng:de;
const fmt=(x,d=2)=>Number.isFinite(x)?x.toLocaleString(en?'en-GB':'de-CH',{maximumFractionDigits:d,minimumFractionDigits:0}):'–';
const num=(id,de,eng,val,unit,hint,min,max)=>'<label class="al-field"><strong>'+tr(de,eng)+'</strong><span class="al-input-unit"><input id="al-'+id+'" aria-label="'+tr(de,eng)+' ('+unit+')" type="number" step="any" value="'+val+'" '+(min!==undefined?'min="'+min+'"':'')+' '+(max!==undefined?'max="'+max+'"':'')+'><span aria-hidden="true">'+unit+'</span></span><small>'+hint+'</small></label>';
const select=(id,de,eng,opts,def,hint)=>'<label class="al-field"><strong>'+tr(de,eng)+'</strong><select id="al-'+id+'">'+opts.map(([v,t])=>'<option value="'+v+'" '+(v===def?'selected':'')+'>'+t+'</option>').join('')+'</select><small>'+hint+'</small></label>';
const auto=tr('Automatisch','Automatic');
const modeLabels=[[tr('Brücke prüfen','Check bridge'),tr('Passende Gains finden','Find feasible gains')],[tr('Nullpunkt','Zero offset'),tr('Zulässiges Offsetfenster','Allowed offset window')],[tr('Druckhub','Pressure span'),tr('Maximaler Signalhub','Maximum signal span')],[tr('Temperaturdrift','Thermal drift'),tr('Maximaler TK0','Maximum zero drift')],[tr('Minimaler Hub','Minimum span'),tr('DSP, Auflösung & Rauschen','DSP, resolution & noise')]];
const modeButtons='<div class="al-modes" role="group" aria-label="'+tr('Berechnungsziel','Calculation goal')+'">'+modeLabels.map((m,i)=>'<button type="button" data-al-mode="'+i+'" aria-pressed="'+(i===1)+'"><small>0'+(i+1)+'</small><strong>'+m[0]+'</strong><span>'+m[1]+'</span></button>').join('')+'</div>';
root.innerHTML='<div class="al-top"><div><span class="article-meta">'+tr('AUSLEGUNGSWERKZEUG · V1.3','DESIGN TOOL · V1.3')+'</span><h3>'+tr('Was möchtest du berechnen?','What would you like to calculate?')+'</h3></div><button type="button" id="al-reset">'+tr('Beispiel laden','Reset example')+'</button></div>'+
modeButtons+'<select id="al-mode" hidden><option value="0">0</option><option value="1" selected>1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option></select>'+ 
'<div class="al-panel"><h3>'+tr('1 · Sensordaten','1 · Sensor data')+'</h3><p class="al-intro">'+tr('Brückensignal am Nullpunkt, Druckhub und maximale Temperaturabweichungen.','Bridge zero, pressure span and maximum thermal deviations.')+'</p><div class="al-fields">'+
num('offset','Nullpunkt bei Referenztemperatur','Zero at reference temperature',-.5,'mV/V',tr('Vorzeichen beachten; bei 0 % Druck.','Signed value at 0% pressure.'))+
num('span','Druckhub (0 → 100 %)','Pressure span (0 → 100%)',1.75,'mV/V',tr('Typischer Druckhub 1.5–2 mV/V; Betrag der Signaländerung, nicht Endwert.','Typical pressure span 1.5–2 mV/V; magnitude of the change, not the end value.'),0)+
select('dir','Signalrichtung','Signal direction',[[1,tr('Steigend (+)','Rising (+)')],[-1,tr('Fallend (−)','Falling (−)')]],1,tr('Bei steigendem Druck.','As pressure increases.'))+
num('drift','Max. TK0-Abweichung','Max. zero drift',.2,'± mV/V',tr('Grösste absolute Nullpunktänderung über den gesamten Temperaturbereich.','Largest absolute zero shift over the entire temperature range.'),0)+
num('tke','Max. Hubänderung TKE','Max. span change',5,'± %',tr('Relative Hubänderung über den gesamten Temperaturbereich.','Relative span change over the whole temperature range.'),0,100)+
'</div><details><summary>'+tr('Temperaturgang in Abweichung umrechnen','Convert thermal coefficients to drift')+'</summary><div class="al-fields">'+
num('tref','Referenztemperatur','Reference temperature',25,'°C','',-40,125)+num('tmin','Min. Temperatur','Min. temperature',-20,'°C','',-40,125)+num('tmax','Max. Temperatur','Max. temperature',85,'°C','',-40,125)+num('tk0','TK0-Betrag','Absolute TK0',.3,'mV/V / 100 K','',0)+num('tkes','TKE-Betrag','Absolute TKE',5,'% / 100 K','',0)+
'</div><button type="button" id="al-thermal">'+tr('Abweichungen übernehmen','Apply drift values')+'</button><p id="al-thermal-msg" role="status"></p></details></div>'+
'<div class="al-panel"><h3>'+tr('2 · Elmos-Einstellungen','2 · Elmos settings')+'</h3><p class="al-intro">'+tr('Verstärker fest vorgeben oder automatisch das passende Profil finden lassen.','Lock the gain stages or automatically select a feasible profile.')+'</p><div class="al-fields">'+
select('sv','Brückenversorgung SVDD','Bridge supply SVDD',[[1.6,'1.6 V'],[2,'2.0 V'],[2.4,'2.4 V']],2.4,tr('2.4 V benötigt VDD ≥ 3.0 V.','2.4 V requires VDD ≥ 3.0 V.'))+
select('g1','PGA1 (erste Stufe)','PGA1 (first stage)',[[0,auto],...[3.5,6,8.5,11].map(x=>[x,x+'×'])],0,tr('Hohe Verstärkung verbessert die Signalausnutzung.','High gain improves signal utilisation.'))+
select('g2','PGA2 (zweite Stufe)','PGA2 (second stage)',[[0,auto],...[2,2.22,2.5,2.86,3.33,4,5,6.67,10].map(x=>[x,x+'×'])],0,tr('Nur dokumentierte Verstärkungen.','Documented gain values only.'))+
'</div><details><summary>'+tr('Experteneinstellungen · Reserve & Toleranzen','Expert settings · reserve & tolerances')+'</summary><div class="al-fields">'+
num('aadc','ADC-Faktor AADC','ADC factor AADC',.953854,'V⁻¹',tr('Beispielwert; für dein Filterprofil gemäss Tabelle 7.5-1 einsetzen.','Example value; enter the factor for your filter per table 7.5-1.'),.000001)+
num('target','ADC-Rohwertgrenze','ADC raw-code limit',25000,'Digits',tr('Planungsziel; die analoge Grenze ±700 mV gilt zusätzlich.','Planning target; the analogue ±700 mV limit also applies.'),1,32767)+
select('tol','Bauteiltoleranzen','Component tolerances',[[0,tr('Nominell (typische Werte)','Nominal (typical values)')],[1,tr('Konservative Eckwerte','Conservative corners')]],0,tr('SVDD, Gains, DAC und Eingangsoffset; keine vollständige Garantie.','SVDD, gains, DAC and input offset; not a full guarantee.'))+
'</div></details></div>'+ 
'<div class="al-panel" id="al-quality" hidden><h3>'+tr('3 · Anforderungen an den Mindesthub','3 · Minimum span requirements')+'</h3><p class="al-intro">'+tr('DSP-Ziel, Rohauflösung und Rauschbudget sind unabhängige Kriterien.','DSP target, raw resolution and noise budget are independent criteria.')+'</p><div class="al-fields">'+
num('dsp','DSP-Endwert','DSP end value',25000,'± Digits',tr('Ziel bei 0–100 % Druck; nicht ADC-Limit.','Target at 0–100% pressure; not ADC limit.'),1000,32000)+
select('window','Kalibrier-Messbereich','Calibration measurement window',[[1,'0–100 %'],[.8,'10–90 %']],.8,tr('Für die 4000-Digits-Prüfung.','For the 4000-code check.'))+
num('bits','Gewünschte Rohcode-Auflösung','Desired raw-code resolution',12,'Bit',tr('12 Bit = 4095 Schritte; keine ENOB-Garantie.','12 bits = 4095 steps; not ENOB.'),1,16)+
num('noise','Eingangsrauschen Spitze-Spitze','Input noise peak-to-peak',5,'µV',tr('Beispielwert; gemessenen Wert einsetzen.','Example; enter measured value.'),0)+
num('error','Max. Rauschanteil','Max. noise contribution',.2,'% FS',tr('Rauschbudget, nicht Gesamtgenauigkeit.','Noise budget, not overall accuracy.'),.000001,100)+
num('reserve','S4-Koeffizientenreserve','S4 coefficient headroom',2,'%',tr('0 % zeigt die theoretische Grenze.','0% shows theoretical limit.'),0,99.99)+
'</div></div>'+'<div class="al-results"><h3>'+tr('3 · Ergebnis','3 · Results')+'</h3><div id="al-output" aria-live="polite"></div></div>';
const $=id=>root.querySelector('#al-'+id), ids=['offset','span','drift','tke','sv','g1','g2','dir','aadc','target','tol','mode'];
function card(label,value,detail){return '<div class="al-card"><small>'+label+'</small><strong>'+value+'</strong><span>'+detail+'</span></div>';}
function profile(x){return x?'PGA1 '+fmt(x.g1)+'× · PGA2 '+fmt(x.g2)+'× · DAC '+(x.k>0?'+':'')+x.k:'–';}
function visual(p,q,x){
 const lo=p.offset+q.lo,hi=p.offset+q.hi,g=x.g1,h=x.g2,d=x.dac;
 const a=lo*g*p.sv,b=hi*g*p.sv,c=a+d*p.sv,e=b+d*p.sv,vl=c*h,vh=e*h;
 const leg=Math.max(Math.abs(a),Math.abs(b))/2;
 const m1=Math.min(lo-x.preL,x.preH-hi),m2=Math.min(lo-x.adcL,x.adcH-hi);
 return {lo,hi,a,b,c,e,vl,vh,legL:p.sv*500-leg,legH:p.sv*500+leg,m1,m2,span:p.span*(1+p.tke/100)};
}
function drawProfile(p,q,x,context){
 const v=visual(p,q,x), t=tr,n=fmt;
 const range=(a,b,u)=>n(a,3)+' … '+n(b,3)+' '+u;
 const state=(m,w)=>m< -1e-8?'bad':m<w*.05?'near':'good';
 const stateText=k=>k==='bad'?t('Überschritten','Exceeded'):k==='near'?t('Wenig Reserve','Low headroom'):t('Im Bereich','Within range');
 const stage=(i,name,main,sub,k='neutral')=>'<div class="al-stage '+k+'"><small>0'+i+' · '+name+'</small><strong>'+main+'</strong><span>'+sub+'</span>'+(k==='neutral'?'':'<em>'+stateText(k)+'</em>')+'</div>';
 function bar(title,desc,lo,hi,L,H,u,outer){
  const a=Math.min(lo,L,outer?outer[0]:L),b=Math.max(hi,H,outer?outer[1]:H),pad=Math.max((b-a)*.08,.001),min=a-pad,max=b+pad;
  const px=z=>22+476*(z-min)/(max-min),k=state(Math.min(lo-L,H-hi),H-L);
  const rect=(l,h,y,height,cls)=>'<rect x="'+px(l)+'" y="'+y+'" width="'+Math.max(.6,px(h)-px(l))+'" height="'+height+'" rx="4" class="'+cls+'"/>';
  const line=z=>'<line x1="'+px(z)+'" x2="'+px(z)+'" y1="28" y2="72" class="al-bound"/>';
  const label=(z,y,text,anchor)=>'<text x="'+px(z)+'" y="'+y+'" text-anchor="'+anchor+'" class="al-svg-label">'+text+'</text>';
  return '<section class="al-chart"><header><div><h4>'+title+'</h4><p>'+desc+'</p></div><span class="al-chip '+k+'">'+stateText(k)+'</span></header><svg viewBox="0 0 520 100" role="img" aria-label="'+title+'"><rect x="22" y="35" width="476" height="32" rx="5" class="al-track"/>'+(outer?rect(outer[0],outer[1],37,28,'al-extra'):'')+rect(L,H,37,28,'al-zone')+line(L)+line(H)+rect(lo,hi,46,10,k==='bad'?'al-signal al-over':'al-signal')+label(L,21,n(L,2),'start')+label(H,21,n(H,2),'end')+label(min,89,n(min,1),'start')+label(max,89,n(max,1),'end')+'</svg><div class="al-chart-stats"><div><small>'+t('Signalbereich','Signal range')+'</small><strong>'+range(lo,hi,u)+'</strong></div><div><small>'+t('Reserve unten / oben','Lower / upper headroom')+'</small><strong>'+n(lo-L,3)+' / '+n(H-hi,3)+' '+u+'</strong></div></div></section>';
 }
 function thermal(){
  const zero=(u,sgn)=>p.offset+sgn*p.drift*u;
  const end=(u,sgn)=>p.offset+p.dir*p.span+sgn*(p.drift+p.span*p.tke/100)*u;
  const values=[zero(0,1),zero(1,1),zero(1,-1),end(0,1),end(1,1),end(1,-1)],mn=Math.min(...values),mx=Math.max(...values),pad=Math.max(.05,(mx-mn)*.12),a=mn-pad,b=mx+pad;
  const X=u=>65+u*420,Y=y=>150-120*(y-a)/(b-a);
  const poly=(fn,cls)=>'<polygon class="'+cls+'" points="'+[[0,-1],[1,-1],[1,1],[0,1]].map(([u,sgn])=>X(u)+','+Y(fn(u,sgn))).join(' ')+'"/>';
  let svg='<svg viewBox="0 0 520 195" role="img" aria-label="'+t('Temperatur-Hüllkurve','Thermal envelope')+'">';
  for(let i=0;i<5;i++){let y=a+(b-a)*i/4;svg+='<line class="al-gridline" x1="65" x2="485" y1="'+Y(y)+'" y2="'+Y(y)+'"/><text class="al-svg-label" x="58" y="'+(Y(y)+4)+'" text-anchor="end">'+n(y,2)+'</text>';}
  svg+=poly(zero,'al-temp-zero')+poly(end,'al-temp-end');
  for(const u of [0,.25,.5,.75,1])svg+='<text class="al-svg-label" x="'+X(u)+'" y="169" text-anchor="middle">'+Math.round(u*100)+'%</text>';
  svg+='<text class="al-svg-label" x="275" y="189" text-anchor="middle">'+t('Anteil der maximalen Temperaturabweichung','Fraction of maximum temperature deviation')+'</text><text class="al-svg-label" x="8" y="15">mV/V</text></svg>';
  return '<section class="al-chart"><h4>'+t('04 · Temperatur-Hüllkurve','04 · Thermal envelope')+'</h4><p>'+t('Nullpunkt und Endpunkt bei zunehmender Temperaturabweichung.','Zero and full-scale signals with increasing temperature deviation.')+'</p>'+svg+'<div class="al-legend"><span><i class="al-key zero"></i>'+t('Nullpunkt','Zero')+'</span><span><i class="al-key end"></i>'+t('Endpunkt','Full scale')+'</span></div><small>'+t('Lineare Illustration der eingegebenen Driftgrenzen, keine gemessene Temperaturkennlinie.','Linear illustration of entered drift bounds, not a measured thermal curve.')+'</small></section>';
 }
 const step=(i,title,formula,example,desc)=>'<div class="al-step"><div class="al-step-title"><span>'+i+'</span><strong>'+title+'</strong></div><div class="al-formula"><div><small>'+t('Allgemeine Formel','General formula')+'</small><div>'+formula+'</div></div><div><small>'+t('Aktuelles Rechenbeispiel','Current example')+'</small><div>'+example+'</div></div></div><p>'+desc+'</p></div>';
 const g=x.g1,h=x.g2,d=x.dac;
 const calc=step(1,t('Hub mit Temperaturänderung','Span with thermal change'),'H<sub>T</sub> = H × (1 + TKE/100)',n(p.span,3)+' × (1 + '+n(p.tke,3)+'/100) = <b>'+n(v.span,4)+' mV/V</b>',t('Maximaler Hub über den Temperaturbereich.','Maximum span over the temperature range.'))+
 step(2,t('Brückensignal','Bridge signal'),'B<sub>min</sub> = B₀ − ΔB + min(0, s × H<sub>T</sub>)<br>B<sub>max</sub> = B₀ + ΔB + max(0, s × H<sub>T</sub>)',n(p.offset,4)+' − '+n(p.drift,4)+' + min(0, '+n(p.dir*v.span,4)+') = <b>'+n(v.lo,4)+'</b><br>'+n(p.offset,4)+' + '+n(p.drift,4)+' + max(0, '+n(p.dir*v.span,4)+') = <b>'+n(v.hi,4)+' mV/V</b>',t('s ist die Signalrichtung (+1 oder −1).','s is signal direction (+1 or −1).'))+
 step(3,t('PGA1-Differenzspannung','PGA1 differential voltage'),'V<sub>PGA1</sub> [mV] = B × SVDD × PGA1',n(v.hi,4)+' × '+n(p.sv)+' × '+n(g)+' = <b>'+n(v.b,3)+' mV</b>',t('Obere Brückenecke vor dem DAC.','Upper bridge corner before the DAC.'))+
 step(4,t('PGA1-Grenze','PGA1 limit'),'B<sub>PGA1,max</sub> = 2000 × min(1.5 − SVDD/2, SVDD/2 − 0.38) / (SVDD × PGA1)','2000 × min(1.5 − '+n(p.sv/2)+', '+n(p.sv/2)+' − 0.38) / ('+n(p.sv)+' × '+n(g)+') = <b>'+n(2000*Math.min(1.5-p.sv/2,p.sv/2-.38)/(p.sv*g),3)+' mV/V</b>',t('Jeder Ausgangspin muss zwischen 0.38 und 1.5 V bleiben.','Each output pin must stay between 0.38 and 1.5 V.'))+
 step(5,t('Offset-DAC','Offset DAC'),'V<sub>nach DAC</sub> = V<sub>PGA1</sub> + DAC × SVDD',n(v.b,3)+' + ('+n(d)+' × '+n(p.sv)+') = <b>'+n(v.e,3)+' mV</b>',t('Der DAC verschiebt das Signal erst nach PGA1.','DAC shifts the signal only after PGA1.'))+
 step(6,t('PGA2 und ADC','PGA2 and ADC'),'V<sub>ADC</sub> = V<sub>nach DAC</sub> × PGA2',n(v.e,3)+' × '+n(h)+' = <b>'+n(v.vh,3)+' mV</b>',t('PGA2 verstärkt auch den verbleibenden Offset.','PGA2 also amplifies residual offset.'))+
 step(7,t('ADC-Digits','ADC codes'),'ADC<sub>S</sub> = V<sub>ADC</sub> [mV]/1000 × AADC × 32768',n(v.vh,3)+' / 1000 × '+n(p.aadc,6)+' × 32768 = <b>'+n(v.vh/1000*p.aadc*32768,0)+' Digits</b>',t('AADC ist abhängig vom Filterprofil.','AADC depends on filter profile.'))+
 step(8,t('Grenze und Reserve','Limit and headroom'),'L = min(700, Ziel/(AADC × 32768) × 1000)<br>R = L − max(|V<sub>min</sub>|, |V<sub>max</sub>|)',n(q.lim*1000,3)+' − '+n(Math.max(Math.abs(v.vl),Math.abs(v.vh)),3)+' = <b>'+n(q.lim*1000-Math.max(Math.abs(v.vl),Math.abs(v.vh)),3)+' mV</b>',t('Negative Reserve bedeutet Überschreitung.','Negative headroom means limit exceeded.'));
 const why=v.m1<=v.m2?t('PGA1 ist die engere Grenze. Der Offset-DAC liegt dahinter und kann eine Übersteuerung von PGA1 nicht rückgängig machen.','PGA1 is the tighter limit. The downstream DAC cannot undo PGA1 clipping.'):t('Der ADC-Pfad ist die engere Grenze. PGA2 verstärkt den verbleibenden Signalbereich; ±700 mV oder die digitale Planungsreserve begrenzen ihn.','The ADC path is the tighter limit. PGA2 amplifies the remaining signal; ±700 mV or digital headroom constrains it.');
 const shift=d/g,residual=p.offset+shift, before=p.offset*g*p.sv, after=before+d*p.sv;
 const offsetPanel='<section class="al-chart al-wide"><h4>'+t('Offset-Verschiebung · vor und nach dem DAC','Offset shift · before and after DAC')+'</h4><p>'+t('Der DAC wird für das gesamte Druck-/Temperaturfenster gewählt, nicht nur für den Nullpunkt. Ein verbleibender Offset ist zulässig, solange keine Stufe übersteuert.','DAC is selected for the entire pressure/temperature window, not just the zero point. Residual offset is allowed if no stage clips.')+'</p><div class="al-cards">'+card(t('DAC-Stufe','DAC step'),(x.k>0?'+':'')+x.k+' · '+n(d)+' mV/V',t('Nach PGA1; Schrittweite 50 mV/V','After PGA1; step size 50 mV/V'))+card(t('Verschiebung an der Brücke','Bridge-referred shift'),n(shift,4)+' mV/V',n(d)+' / '+n(g))+card(t('Restoffset bei Referenz','Residual zero at reference'),n(residual,4)+' mV/V',n(p.offset,4)+' + ('+n(shift,4)+')')+'</div><div class="al-formula"><div><small>'+t('Nullpunkt vor DAC','Zero before DAC')+'</small><div>V = B₀ × SVDD × PGA1<br>'+n(p.offset,4)+' × '+n(p.sv)+' × '+n(g)+' = <b>'+n(before,3)+' mV</b></div></div><div><small>'+t('Nullpunkt nach DAC','Zero after DAC')+'</small><div>V = V<sub>PGA1</sub> + DAC × SVDD<br>'+n(before,3)+' + ('+n(d)+' × '+n(p.sv)+') = <b>'+n(after,3)+' mV</b></div></div></div><p>'+t('Nomineller ADC-Nullpunkt nach PGA2: ','Nominal ADC zero after PGA2: ')+n(after*h,3)+' mV · '+n(after*h/1000*p.aadc*32768,0)+' Digits. '+t('Der digitale DSP-Abgleich ist separat.','Digital DSP calibration is separate.')+'</p></section>';
 return '<section class="al-flow-section"><div class="al-section-heading"><h4>'+t('Signalfluss · vom Sensor bis zum DSP','Signal path · sensor to DSP')+'</h4><span class="al-chip neutral">'+context+'</span></div><div class="al-flow">'+stage(1,t('Brücke','Bridge'),range(v.lo,v.hi,'mV/V'),t('Druck + Temperatur','Pressure + temperature'))+stage(2,'PGA1',n(g)+'×',range(v.a,v.b,'mV'),state(v.m1,x.preH-x.preL))+stage(3,'Offset-DAC',n(d)+' mV/V',range(v.c,v.e,'mV'))+stage(4,'PGA2',n(h)+'×',t('Gesamtgain','Total gain')+' '+n(g*h)+'×')+stage(5,'ADC',range(v.vl,v.vh,'mV'),n(v.vl/1000*p.aadc*32768,0)+' … '+n(v.vh/1000*p.aadc*32768,0)+' Digits',state(v.m2,x.adcH-x.adcL))+stage(6,'DSP',t('Separater Abgleich','Separate calibration'),t('Nicht bewertet','Not evaluated'))+'</div>'+offsetPanel+'<div class="al-explain"><strong>'+t('Warum limitiert es?','Why is it limited?')+'</strong><p>'+why+'</p><small>'+t('Reserve an der Brücke','Bridge-referred headroom')+': PGA1 '+n(v.m1,3)+' mV/V · ADC '+n(v.m2,3)+' mV/V</small></div></section><div class="al-chart-grid">'+bar(t('01 · Brücke & festes DAC-Profil','01 · Bridge & fixed DAC profile'),t('Schnittmenge aus PGA1- und ADC-Grenzen.','Intersection of PGA1 and ADC limits.'),v.lo,v.hi,x.L,x.H,'mV/V',[x.preL,x.preH])+bar(t('02 · PGA1-Ausgang je Pin','02 · PGA1 output per pin'),t('Vor der Offset-Kompensation; Gleichtakt SVDD/2.','Before offset compensation; common mode SVDD/2.'),v.legL,v.legH,380,1500,'mV')+bar(t('03 · ADC-Eingang','03 · ADC input'),t('Grün: wirksame Grenze. Hell: analog ±700 mV.','Green: effective limit. Light: analogue ±700 mV.'),v.vl,v.vh,-q.lim*1000,q.lim*1000,'mV',[-700,700])+thermal()+'</div><div class="al-legend"><span><i class="al-key zone"></i>'+t('Zulässiges Fenster','Allowed window')+'</span><span><i class="al-key signal"></i>'+t('Signalbereich','Signal range')+'</span><span><i class="al-key over"></i>'+t('Überschreitung','Exceeded')+'</span></div><p class="al-note">'+t('Spannungsgrafiken und Rechenbeispiele zeigen nominelle Werte. Im Eckwertmodus zeigt die Brückengrafik die konservative Schnittmenge.','Voltage charts and examples show nominal values. In corner mode the bridge chart shows the conservative intersection.')+'</p><section class="al-calculation"><h4>'+t('Rechenweg · Schritt für Schritt','Calculation · step by step')+'</h4>'+calc+'</section>';
}
function drawIntervals(q){
 if(!q.intervals.length)return '';
 const a=q.intervals[0][0],b=q.intervals.at(-1)[1],pad=Math.max((b-a)*.07,.01),l=a-pad,h=b+pad,px=x=>25+470*(x-l)/(h-l);
 return '<section class="al-chart al-wide"><h4>'+tr('Zulässige Nullpunktfenster','Allowed zero windows')+'</h4><p>'+tr('Grüne Fenster sind zulässig, Lücken nicht. Je Nullpunkt kann ein anderes festes Profil erforderlich sein.','Green windows are feasible, gaps are not. Each zero may need a different fixed profile.')+'</p><svg viewBox="0 0 520 80" role="img" aria-label="'+tr('Zulässige Nullpunktintervalle','Allowed zero intervals')+'"><rect x="25" y="20" width="470" height="24" rx="5" class="al-track"/>'+q.intervals.map(([lo,hi])=>'<rect class="al-zone" x="'+px(lo)+'" y="22" height="20" width="'+Math.max(.8,px(hi)-px(lo))+'"/>').join('')+'<text class="al-svg-label" x="25" y="64">'+fmt(a,3)+' mV/V</text><text class="al-svg-label" x="495" y="64" text-anchor="end">'+fmt(b,3)+' mV/V</text></svg><div class="al-intervals">'+q.intervals.map(([lo,hi])=>'<span>'+fmt(lo,3)+' … '+fmt(hi,3)+' mV/V</span>').join('')+'</div></section>';
}
function minimumPanel(p,m,o){
 const t=tr,n=fmt,x=m.best||m.diagnostic,F=v=>Number.isFinite(v)?n(v,4)+' mV/V':'∞';
 let html='<section class="al-flow-section"><h4>'+t('Wie klein darf mein Sensorsignal sein?','How small can my sensor signal be?')+'</h4><p>'+t('Der grösste der vier Mindestwerte bestimmt den benötigten Hub. Ein gemeinsames Gain-/DAC-Profil muss gleichzeitig Nullpunkt, Temperaturdrift und AFE-Obergrenze abdecken.','The largest of four minima determines the required span. One gain/DAC profile must also cover zero, thermal drift and the AFE upper limit.')+'</p>';
 if(!x)return html+'<p class="al-note">'+t('Kein Profil deckt bereits den Nullpunkt mit Drift ab.','No profile covers even the zero and drift.')+'</p></section>';
 const [dsp,sw,res,noise]=x.limits,k=x.sensitivity;
 html+='<div class="al-cards">'+card(t('Gemeinsamer Mindesthub','Combined minimum span'),m.best?F(m.best.minimum):'–',m.best?profile(m.best):t('Kein gemeinsames Profil','No common profile'))+card(t('Gemeinsamer Maximalhub','Combined maximum span'),m.best?F(m.intervals.at(-1)[1]):'–',t('Kann anderes Profil benötigen','May require another profile'))+card(t('ADC-Hub des Eingabesignals','ADC span of entered signal'),n(p.span*k,0)+' Digits',t('Referenztemperatur · dargestelltes Profil, ggf. Eckwert','Reference temperature · displayed profile, corner if selected'))+card(t('DSP-Mindesthub allein','DSP minimum alone'),F(dsp),t('Linear ohne Post-Scaling','Linear without post scaling'))+'</div>';
 const bars=[[t('DSP-Koeffizienten','DSP coefficients'),dsp],[t('Softwaregrenze','Software limit'),sw],[t('Rohcode-Auflösung','Raw-code resolution'),res],[t('Rauschbudget','Noise budget'),noise],[t('Maximaler AFE-Hub','Maximum AFE span'),x.maxSpan],[t('Eingegebener Hub','Entered span'),p.span]];
 const scale=Math.max(.001,...bars.map(b=>b[1]).filter(Number.isFinite));
 html+='<section class="al-chart al-wide"><h4>'+t('Grenzen im Vergleich','Limits compared')+'</h4><p>'+t('Erste vier Balken: Mindestanforderungen. AFE: Obergrenze desselben Profils.','First four bars: minima. AFE: upper limit of the same profile.')+'</p><div class="al-min-bars">'+bars.map(([label,v],i)=>'<div><span>'+label+'</span><div class="al-min-track"><i class="'+(i===4?'al-max':i===5?'al-current':v>x.maxSpan?'al-over':'')+'" style="width:'+(Number.isFinite(v)?100*v/scale:100)+'%"></i></div><strong>'+F(v)+'</strong></div>').join('')+'</div><p>'+profile(x)+'</p></section>';
 if(m.intervals.length)html+=drawIntervals({intervals:m.intervals}).replace(t('Zulässige Nullpunktfenster','Allowed zero windows'),t('Gemeinsame zulässige Hubfenster','Combined feasible span windows')).replace(t('Grüne Fenster sind zulässig, Lücken nicht. Je Nullpunkt kann ein anderes festes Profil erforderlich sein.','Green windows are feasible, gaps are not. Each zero may need a different fixed profile.'),t('Jeder grüne Hub besitzt mindestens ein gemeinsames Profil für alle Kriterien.','Each green span has at least one profile meeting all criteria.')).replace(t('Zulässige Nullpunktintervalle','Allowed zero intervals'),t('Zulässige Hubintervalle','Allowed span intervals'));
 const step=(title,formula,example,desc)=>'<div class="al-step"><div class="al-step-title"><strong>'+title+'</strong></div><div class="al-formula"><div><small>'+t('Allgemeine Formel','General formula')+'</small>'+formula+'</div><div><small>'+t('Rechenbeispiel','Worked example')+'</small>'+example+'</div></div><p>'+desc+'</p></div>';
 html+=step(t('1 · DSP-Koeffizienten','1 · DSP coefficients'),'G<sub>max</sub> = S<sub>F,max</sub> × S<sub>4,max</sub><br>H<sub>min</sub> = 2 × Ziel / (G<sub>max</sub> × k)',n(2*o.dsp,0)+' / ('+n(m.gain,5)+' × '+n(k,1)+') = <b>'+F(dsp)+'</b>',t('S_F maximal 32767/4096 (Q3.12), S4 maximal 32767/32768 (Q0.15). Die gewählte S4-Reserve reduziert den Gain. k = ADC-Digits pro mV/V. Notwendige Untergrenze für linearen Abgleich; S_O, Quantisierung und Temperaturpolynome müssen separat geprüft werden.','S_F max 32767/4096 (Q3.12), S4 max 32767/32768 (Q0.15). Selected S4 margin reduces gain. k = ADC codes per mV/V. Necessary linear lower bound; S_O, quantisation and thermal polynomials need separate checks.'));
 html+=step(t('2 · Software-Mindesthub','2 · Software minimum span'),'H<sub>min</sub> = 4000 / (k × Druckanteil)','4000 / ('+n(k,1)+' × '+n(o.window,2)+') = <b>'+F(sw)+'</b>',t('Aktuelle App verlangt mindestens 4000 ADC-Digits zwischen Messpunkten. 10–90 % erfasst 80 % des vollen Hubs. DSP-Ziel gilt weiterhin für 0–100 % Druck.','Current app requires at least 4000 ADC codes between measured points. 10–90% captures 80% of full span. DSP target still refers to 0–100% pressure.'));
 html+=step(t('3 · Auflösung','3 · Resolution'),'H<sub>min</sub> = (2<sup>Bits</sup> − 1) / (k × (1 − TKE/100))',n(m.rawRes,0)+' / ('+n(k,1)+' × '+n(m.cold,3)+') = <b>'+F(res)+'</b>',t('Anzahl Rohcode-Schritte bei kleinstem temperaturbedingtem Hub. Keine ENOB-Garantie; Rauschen und Filter sind separat.','Raw-code steps at smallest thermal span. Not an ENOB guarantee; noise and filters are separate.'));
 html+=step(t('4 · Rauschbudget','4 · Noise budget'),'H<sub>min</sub> = U<sub>n,pp</sub> / (1000 × SVDD × Fehleranteil × (1 − TKE/100))',n(o.noise,3)+' / (1000 × '+n(m.sv)+' × '+n(o.error/100,5)+' × '+n(m.cold,3)+') = <b>'+F(noise)+'</b>',t('Eingangsbezogenes Spitze-Spitze-Rauschen in µV. Beispielwert ist keine Elmos-Spezifikation. Rauschbudget in % FS ist nicht Gesamtgenauigkeit; Hysterese, Nichtlinearität und Drift kommen hinzu.','Input-referred peak-to-peak noise in µV. Example is not an Elmos specification. Noise budget in % FS is not overall accuracy; hysteresis, nonlinearity and drift are additional.'));
 html+='<div class="al-explain"><strong>'+t('Post-Scaling und Ausgangsskalierung','Post scaling and output scaling')+'</strong><p>'+t('Datenblatt §6.3.2.5: Post-Scaling bleibt bei Erstkalibrierung deaktiviert. Fein bis knapp 2×, grob bis knapp 8×; Druckalarme sind gleichzeitig nicht nutzbar. AODO_F verändert nur den Ausgang, nicht DSP_S. Zusätzlicher Gain erzeugt keine neue Rohauflösung.','Datasheet §6.3.2.5: post scaling is disabled during initial calibration. Fine gain just under 2×, coarse just under 8×; pressure alarms cannot coexist. AODO_F scales output only, not DSP_S. Extra gain does not create raw resolution.')+'</p><p>'+t('Rein theoretische DSP-Untergrenze mit Fein-/Grobskalierung: ','Pure theoretical DSP lower bound with fine/coarse scaling: ')+F(dsp/(1+32767/32768))+' / '+F(dsp/(32767/4096))+'. '+t('Nicht in der gemeinsamen Grenze enthalten.','Not included in combined bounds.')+'</p></div>';
 if(typeof ELMOS_CAL!=='undefined'&&typeof ELMOS_CAL.fit==='function'&&m.actual){
  const z=m.actual,nomK=p.sv*z.gain*p.aadc*32768/1000,start=(p.offset*z.g1+z.dac)*p.sv*z.g2*p.aadc*32768/1000,edge=(1-o.window)/2;
  const pts=[edge,1-edge].map(fr=>({pressure:fr*100,adc_s:Math.round(start+p.dir*p.span*nomK*fr),temperature:25}));
  let result;try{const fit=ELMOS_CAL.fit(pts,{orderS:1,orderT:0,pmin:0,pmax:100,outputLimit:o.dsp});result=t('Numerischer 2-Punkt-Fit erfolgreich','Numerical two-point fit succeeded')+' · S_F '+n(ELMOS_CAL.fromQ(fit.registers.sf,12),5)+' · S_O '+n(ELMOS_CAL.fromQ(fit.registers.so,12),5)+' · S4 '+n(fit.coefficients[4],5)+' · '+t('max. Fehler an Modellpunkten','max. model-point error')+' '+n(fit.stats.maxDigits,2)+' Digits.';if(Math.abs(fit.coefficients[4])>1-o.reserve/100+1e-9)result+=' '+t('Gewählte S4-Reserve wird im Fit nicht erreicht.','Selected S4 margin is not achieved in the fit.');}catch(e){result=t('Numerischer 2-Punkt-Fit nicht möglich: ','Numerical two-point fit not possible: ')+String(e.message).replace(/[&<>"']/g,'');}
  html+='<section class="al-chart al-wide"><h4>'+t('Zusatzprüfung mit dem echten App-Rechenkern','Additional check with the actual app calculation core')+'</h4><p>'+result+'</p><p>'+profile(z)+' · ADC_S '+pts.map(a=>n(a.adc_s,0)).join(' / ')+' Digits. '+t('Synthetische nominelle Messpunkte, nicht gemessene Hardwarewerte. Der Test bewertet keine Temperaturkompensation und ist kein DLL-Vergleich.','Synthetic nominal points, not hardware measurements. No thermal compensation evaluation or DLL comparison.')+'</p></section>';
 }
 const rel=p.span>0&&m.cold>0?100*o.noise/(1000*m.sv*p.span*m.cold):Infinity;
 return html+'<p class="al-note">'+t('Rauschen für eingegebenen Hub bei kleinstem Temperaturhub: ','Noise for entered span at smallest thermal span: ')+(Number.isFinite(rel)?n(rel,4)+' % FS':'–')+'. '+t('DSP-Mindesthub ist eine notwendige Abschätzung, keine vollständige Kalibrierfreigabe.','DSP minimum is a necessary estimate, not full calibration approval.')+'</p></section>';
}
function render(){
 const mode=Number($('mode').value),unknown=[null,'offset','span','drift',null][mode];
 $('quality').hidden=mode!==4;
 for(const b of root.querySelectorAll('[data-al-mode]'))b.setAttribute('aria-pressed',String(Number(b.dataset.alMode)===mode));
 for(const id of ['offset','span','drift']){$(id).disabled=id===unknown;$(id).closest('label').classList.toggle('al-unknown',id===unknown);$(id).closest('label').setAttribute('data-unknown',id===unknown?tr('Wird berechnet','Calculated'):'');}
 const p={};for(const id of ids){if(id==='mode')continue;const e=$(id);p[id]=id===unknown?0:e.value.trim()===''||!e.validity.valid?NaN:Number(e.value);}
 p.tol=!!p.tol;
 let q;try{q=afeModel(p)}catch(e){$('output').innerHTML='<p class="wiki-note">'+tr('Bitte alle aktiven Eingaben vollständig und im gültigen Bereich ausfüllen.','Complete all active inputs with valid values.')+'</p>';return;}
 let minimum=null,qualityOpts=null;
 if(mode===4){qualityOpts={};for(const id of ['dsp','window','bits','noise','error','reserve']){const e=$(id);qualityOpts[id]=e.value.trim()===''||!e.validity.valid?NaN:Number(e.value);}
 try{minimum=minimumModel(p,q,qualityOpts);}catch(e){$('output').innerHTML='<p class="wiki-note">'+tr('Bitte Anforderungen gültig eingeben (DSP und Bits ganzzahlig).','Enter valid requirements (DSP and bits must be integers).')+'</p>';return;}}
 const intervalText=q.intervals.map(([l,h])=>fmt(l)+' … '+fmt(h)).join(' / ');
 const has=mode===4?!!minimum.actual:mode===1?q.intervals.length>0:mode===2?!!q.maxSpan:mode===3?!!q.maxDrift:!!q.best;
 let chosen=mode===4?minimum.best:mode===2?q.maxSpan:mode===3?q.maxDrift:mode===0?q.best:null;
 const chosenP={...p};let context=tr('Aktuelles Profil','Current profile');
 if(mode===2&&chosen){chosenP.span=chosen.maxSpan;context=tr('Grenzfall: maximaler Hub','Boundary: maximum span');}
 if(mode===3&&chosen){chosenP.drift=chosen.maxDrift;context=tr('Grenzfall: maximale Drift','Boundary: maximum drift');}
 if(mode===1&&q.intervals.length){chosenP.offset=q.intervals.at(-1)[1];chosen=afeModel(chosenP).best;context=tr('Beispiel: oberer zulässiger Nullpunkt','Example: upper allowed zero');}
 if(mode===4&&chosen){chosenP.span=chosen.minimum;context=tr('Grenzfall: minimaler Hub','Boundary: minimum span');}
 const selectedQ=mode===0?q:afeModel(chosenP);
 if(!chosen&&mode===0&&q.profiles.length){chosen=q.profiles.slice().sort((a,b)=>Math.max(a.L-p.offset-q.lo,p.offset+q.hi-a.H,0)-Math.max(b.L-p.offset-q.lo,p.offset+q.hi-b.H,0)||b.gain-a.gain)[0];context=tr('Diagnoseprofil · nicht zulässig','Diagnostic profile · not feasible');}
 const evaluated=chosen?selectedQ.profiles.find(x=>x.g1===chosen.g1&&x.g2===chosen.g2&&x.k===chosen.k):null;
 let html='<div class="al-status '+(has?'al-good':'al-bad')+'"><strong>'+ (has?tr('✓ Modell: Bereich gefunden','✓ Model: feasible range found'):tr('Kein passendes Profil im gewählten Modell','No feasible profile in selected model'))+'</strong><span>'+ (has?tr('Ein gemeinsames Gain-/DAC-Profil muss alle Druck- und Temperaturgrenzen abdecken.','One common gain/DAC profile must cover all pressure and temperature limits.'):tr('Gain freigeben, SVDD ändern, Hub oder Temperaturreserve verkleinern.','Allow automatic gain, change SVDD or reduce span or drift.'))+'</span></div>';
 html=html.replace('Modell: Bereich gefunden',p.tol?'Eckwertmodell: Bereich gefunden':'Nominelles Modell: Bereich gefunden');
 if(mode===4)html='<div class="al-status '+(minimum.actual?'al-good':'al-bad')+'"><strong>'+(minimum.actual?tr('Eingegebener Hub erfüllt das Planungsmodell','Entered span meets the design model'):minimum.best?tr('Eingegebener Hub liegt ausserhalb der gemeinsamen Grenzen','Entered span lies outside combined bounds'):tr('Kein gemeinsames Profil für die Anforderungen','No common profile meets the requirements'))+'</strong><span>'+tr('Mindesthub und Maximalhub sind Planungswerte, keine Kalibrierfreigabe.','Minimum and maximum spans are design estimates, not calibration approval.')+'</span></div>';
 if(evaluated)html=html.replace('</span></div>','</span><small class="al-profile-summary">SVDD '+fmt(chosenP.sv)+' V · '+profile(evaluated)+' · '+context+'</small></div>');
 html+='<div class="al-cards">';
 if(mode===0||mode===1)html+=card(tr('Zulässiger Nullpunkt bei Referenz','Allowed reference zero'),q.intervals.length?(q.intervals.length===1?intervalText:fmt(q.intervals[0][0])+' … '+fmt(q.intervals.at(-1)[1])+'*')+' mV/V':'–',tr('DAC darf je Nullpunkt neu gewählt werden.','DAC may be selected separately for each zero.'));
 if(mode===0||mode===2)html+=card(tr('Maximaler Druckhub','Maximum pressure span'),q.maxSpan?fmt(q.maxSpan.maxSpan,3)+' mV/V':'–',profile(q.maxSpan));
 if(mode===0||mode===3)html+=card(tr('Maximaler Temperatur-Offset','Maximum zero drift'),q.maxDrift?'± '+fmt(q.maxDrift.maxDrift,3)+' mV/V':'–',profile(q.maxDrift));
 if(mode===0)html+=card(tr('Passende Profile','Feasible profiles'),fmt(q.count,0),tr('Gain- und DAC-Kombinationen','Gain and DAC combinations'));
 html+=card(tr('Wirksame ADC-Grenze','Effective ADC limit'),'± '+fmt(q.lim*1000,1)+' mV','± '+fmt(q.lim*32768*p.aadc,0)+' Digits · '+tr('Planungsmodell','Planning model'))+'</div>';
 if((mode===0||mode===1)&&q.intervals.length>1)html+='<p class="wiki-note">* '+tr('Achtung, Lücken zwischen den zulässigen Nullpunktintervallen: ','Caution, gaps between feasible zero intervals: ')+intervalText+' mV/V</p>';
 if(mode===4)html+=minimumPanel(p,minimum,qualityOpts);
 if(mode===0||mode===1)html+=drawIntervals(q);
 if(evaluated)html+=drawProfile(chosenP,selectedQ,evaluated,context);
 else html+='<p class="al-note">'+tr('Kein darstellbares Profil. Prüfe die Vorgaben oder erlaube automatische Gains.','No displayable profile. Check inputs or allow automatic gains.')+'</p>';
 if(mode===0&&q.best){html+='<details><summary>'+tr('Weitere passende Profile','Other feasible profiles')+'</summary><div class="al-scroll"><table><thead><tr><th>PGA1</th><th>PGA2</th><th>DAC</th><th>'+tr('ADC Spitze','ADC peak')+'</th></tr></thead><tbody>'+q.profiles.filter(x=>x.ok).sort((a,b)=>b.gain-a.gain||b.g1-a.g1||a.peak-b.peak).slice(0,15).map(x=>'<tr><td>'+fmt(x.g1)+'</td><td>'+fmt(x.g2)+'</td><td>'+x.k+'</td><td>'+fmt(x.peak*1000,1)+' mV</td></tr>').join('')+'</tbody></table></div></details>';}
 html+='<p class="al-note">'+tr('Grenzen einzeln berechnet: Maximaler Hub und maximaler TK0 sind nicht gleichzeitig erreichbar. Die DSP-Koeffizienten, DSP-Sättigung, Brückenstrom, Common-Mode am Eingang, Rauschen und Nichtlinearität werden nicht freigegeben.','Limits calculated independently: maximum span and maximum zero drift cannot be combined. DSP coefficients, DSP saturation, bridge current, input common mode, noise and nonlinearity are not validated.')+'</p>';
 $('output').innerHTML=html;
}
root.addEventListener('input',render);root.addEventListener('change',render);
for(const b of root.querySelectorAll('[data-al-mode]'))b.addEventListener('click',()=>{$('mode').value=b.dataset.alMode;render();});
$('reset').onclick=()=>{const defaults={offset:-.5,span:1.75,drift:.2,tke:5,sv:2.4,g1:0,g2:0,dir:1,aadc:.953854,target:25000,tol:0,mode:1,tref:25,tmin:-20,tmax:85,tk0:.3,tkes:5,dsp:25000,window:.8,bits:12,noise:5,error:.2,reserve:2};for(const [k,v] of Object.entries(defaults))$(k).value=v;$('thermal-msg').textContent='';render();};
$('thermal').onclick=()=>{const keys=['tref','tmin','tmax','tk0','tkes'],v=keys.map(k=>$(k).value.trim()!==''&&$(k).validity.valid?Number($(k).value):NaN);if(!v.every(Number.isFinite)||v[1]>v[0]||v[2]<v[0]){$('thermal-msg').textContent=tr('Temperaturbereich und Referenz prüfen.','Check temperature range and reference.');return;}const dt=Math.max(v[0]-v[1],v[2]-v[0]);if(v[4]*dt/100>100){$('thermal-msg').textContent=tr('Hubänderung über 100 % wird nicht modelliert.','Span changes above 100% are not modelled.');return;}$('drift').value=+(v[3]*dt/100).toFixed(8);$('tke').value=+(v[4]*dt/100).toFixed(8);$('thermal-msg').textContent=tr('Abweichungen übernommen.','Drift values applied.');render();};
render();
})();
