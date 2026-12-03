'use strict';
/* Local report layout only; never writes measurement or sensor data. */
const ELMOS_REPORT_LAYOUT=(()=>{
 const key='elmos-report-layout-v1';
 const defaults={header:'current',photos:'bottom',photoSize:'normal',logoPosition:'beside-status',logoHeight:'12'};
 const choices={header:['current','compact','ultra','side'],photos:['top','middle','bottom'],photoSize:['normal','small'],logoPosition:['left','center','right','beside-status'],logoHeight:['auto','8','12','18','24','30']};
 function normalize(input){return Object.fromEntries(Object.entries(choices).map(([k,v])=>[k,v.includes(input?.[k])?input[k]:defaults[k]]))}
 function read(storage){try{return normalize(JSON.parse((storage||localStorage).getItem(key)||'{}'))}catch{return {...defaults}}}
 function save(input,storage){const value=normalize(input);(storage||localStorage).setItem(key,JSON.stringify(value));return value}
 const contentKey='elmos-report-content-v1';
 const fieldGroups=[["Identifikation","Identification",[["project","Auftrag / Projekt","Order / Project"],["dutName","Produkt / Prüfling","Product / DUT","Produkt / DUT"],["dutNumber","DUT-Nr.","DUT No."],["chipUid","Chip-UID","Chip UID","Sensor UID"],["userId","USER-ID","User ID","Benutzer-ID"],["reportId","Protokoll-ID","Report ID"],["started","Beginn","Started","Start"],["ended","Ende","Ended","End"]]],["Technische Informationen","Technical information",[["tool","Kalibrierwerkzeug","Calibration tool"],["adapter","Verwendeter Adapter","Adapter used","Adapter / Board","Adapter / board","Adapter"],["firmware","Adapter-Version","Adapter version","Adapter-Firmware","Adapter firmware"],["interface","Kommunikation","Interface"],["software","Web-App-Version","Web app version","Web-App"],["duration","Dauer","Duration"]]],["Prüfdokumentation","Test documentation",[["company","Firma","Company"],["department","Abteilung","Department"],["operator","Prüfer","Examiner"],["initials","Kürzel","Initials"],["location","Prüfort / Prüfstand","Test location / bench"],["instruments","Prüfmittel","Test equipment"],["certificate","Kalibrierzertifikat / Referenz","Calibration certificate / reference"],["notes","Zusätzliche Informationen","Additional information"]]],["Prüfbedingungen · Nachmessung","Test conditions · verification",[["testType","Prüfart","Test type"],["range","Kalibrierter Druckbereich","Calibrated pressure range","Druckbereich","Pressure range"],["span","Messspanne","Full scale"],["entryMode","Prüfpunkte eingegeben als","Verification points entered as"],["series","Ursprüngliche Prüfreihe","Original setpoint series"],["source","Digitale Messwertquelle","Digital measurement source"],["pressureTol","Max. Druckabweichung","Max. pressure deviation"],["tempTol","Temperaturtoleranz","Temperature tolerance"],["sensorType","Drucksensortyp","Pressure sensor type"],["referenceKind","Referenzdruckart","Pressure reference type"],["ambientPressure","Umgebungsdruck","Ambient pressure"],["ambientTemp","Umgebungstemperatur","Ambient temperature"]]]];
 const fieldIds=new Set(fieldGroups.flatMap(group=>group[2].map(field=>field[0])));
 const labelKeys=new Map(fieldGroups.flatMap(group=>group[2].flatMap(([id,...labels])=>labels.map(label=>[label,id]))));
 function normalizeContent(input){
  const hidden=Array.isArray(input?.hidden)?[...new Set(input.hidden.filter(id=>fieldIds.has(id)))]:[];
  return {hidden,omitEmpty:input?.omitEmpty===true,columns:['auto','1','2','3'].includes(input?.columns)?input.columns:'auto'};
 }
 function readContent(storage){try{return normalizeContent(JSON.parse((storage||localStorage).getItem(contentKey)||'{}'))}catch{return normalizeContent({})}}
 function saveContent(input,storage){const value=normalizeContent(input);(storage||localStorage).setItem(contentKey,JSON.stringify(value));return value}
 function isEmpty(value){return value==null||(typeof value==='number'&&!Number.isFinite(value))||(typeof value==='string'&&['','–','—','-'].includes(value.trim()))}
 function visible(key,value,preferences=readContent()){
  const id=fieldIds.has(key)?key:labelKeys.get(key);
  return !(id&&preferences.hidden.includes(id))&&!(preferences.omitEmpty&&isEmpty(value));
 }
 function dateRange(start,end,preferences=readContent()){return [visible('started',start,preferences)?start:null,visible('ended',end,preferences)?end:null].filter(value=>value!=null&&String(value)!=='').join(' – ')}
 function reportTitle(filename,fallback,preferences=readContent()){return preferences.hidden.some(id=>['chipUid','reportId','started','ended'].includes(id))?fallback:filename}
 const common='.report-front{display:contents}.report-front-section{display:contents}';
 const compact='main header{padding-bottom:6px;gap:8px;border-bottom-width:2px}main header h1{font-size:20px;margin:2px 0}main h2{margin:10px 0 4px;font-size:13px}main .datum{padding:3px 2px}main .grid,main .meta{gap:2px 10px}main .metrics,main .kpis{margin:8px 0;gap:6px}main header img{max-height:13mm!important}';
 const ultra=compact+'main header h1{font-size:17px;margin:1px 0}main header .muted{font-size:9px}main header{padding-bottom:4px}main header img{max-height:10mm!important}main h2{font-size:12px;margin:7px 0 3px}main .datum{padding:2px 1px;line-height:1.15}main .datum small{font-size:8px}main .datum strong{font-size:10px}main .grid,main .meta{gap:1px 8px;grid-template-columns:repeat(3,minmax(0,1fr))}main .metrics,main .kpis{margin:5px 0;gap:4px}main .metric,main .kpi{padding:4px 5px}main th,main td{padding:3px 4px}';
 const side=compact+'main .report-front{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 14px;align-items:start}main .report-front-section{display:block;min-width:0}main .report-front-section .grid,main .report-front-section .meta{grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 7px}main .report-front-section .datum{padding:2px 1px}main .report-front-section .datum strong{font-size:10px}main .report-front-section h2{font-size:12px}';
 function css(input,content=readContent()){
  const p=normalize(input);
  const branding='main header:has(>.report-brand)>div:first-child{min-width:0;overflow-wrap:anywhere}'+
   (p.logoHeight==='auto'?'':'main header .report-brand-logo{max-height:'+p.logoHeight+'mm!important}')+
   (p.logoPosition==='beside-status'?'main header>.report-brand{flex-direction:row!important;align-items:center!important;justify-content:flex-end;gap:10px!important;max-width:55%!important;min-width:0;flex:0 1 auto!important;align-self:center}main header>.report-brand>.report-brand-logo{max-width:55%!important;min-width:0;flex:0 1 auto}main header>.report-brand>.report-brand-status{min-width:0;flex:0 0 auto;text-align:right;white-space:normal;overflow-wrap:anywhere}':
    p.logoPosition==='left'?'main header:has(>.report-brand){display:grid;grid-template-columns:minmax(0,35%) minmax(0,1fr) auto;align-items:start}main header>.report-brand{display:contents!important}main header>.report-brand>.report-brand-logo{grid-column:1;grid-row:1;justify-self:start}main header:has(>.report-brand)>div:first-child{grid-column:2;grid-row:1}main header>.report-brand>.report-brand-status{grid-column:3;grid-row:1;justify-self:end;text-align:right}':
    p.logoPosition==='center'?'main header:has(>.report-brand){display:grid;grid-template-columns:minmax(0,1fr) minmax(0,22%) minmax(0,1fr);align-items:center}main header>.report-brand{display:contents!important}main header>.report-brand>.report-brand-logo{grid-column:2;grid-row:1;justify-self:center;max-width:100%!important;min-width:0}main header:has(>.report-brand)>div:first-child{grid-column:1;grid-row:1}main header>.report-brand>.report-brand-status{grid-column:3;grid-row:1;justify-self:end;text-align:right;min-width:0;overflow-wrap:anywhere}':'');
  return common+(p.header==='compact'?compact:p.header==='ultra'?ultra:p.header==='side'?side:'')+
   (p.photoSize==='small'?'.elmos-report-photos{margin:8px 0}.elmos-report-photo-row{gap:8px}.elmos-report-photo img{max-height:120px;width:auto}.elmos-report-photo figcaption{margin-top:2px;font-size:9px}':'')+
   branding+
   (content.columns==='auto'?'':'main .report-front-section .grid,main .report-front-section .meta,main .report-identity{grid-template-columns:repeat('+content.columns+',minmax(0,1fr))!important}')+
   'main .report-front-section:empty{display:none!important}main .report-front:not(:has(.report-front-section:not(:empty))){display:none!important}main .report-front:has(>.report-front-section:empty){grid-template-columns:minmax(0,1fr)}'+
   '@media print{.report-front{break-inside:auto}.report-front-section{break-inside:auto}.report-front-section .grid,.report-front-section .meta{break-inside:auto;page-break-inside:auto}}';
 }
 function decorate(html,input,content=readContent()){
  const p=input?normalize(input):read();
  let result=String(html).replace('</head>','<style id="report-layout-css">'+css(p,content)+'</style></head>');
  if(p.photos!=='bottom'){
   const photo=result.match(/<section class="elmos-report-photos">[\s\S]*?<\/section>/);
   if(photo){
    const without=result.slice(0,photo.index)+result.slice(photo.index+photo[0].length);
    // Middle means after the complete metadata/test conditions, before results.
    const anchor=p.photos==='top'?without.match(/<\/header>(?:<section class="report-identity"[^>]*>[\s\S]*?<\/section>)?/):
     without.match(/<div class="report-front"><section class="report-front-section">[\s\S]*?<\/section><section class="report-front-section">[\s\S]*?<\/section><\/div>/);
    if(anchor){
     const index=anchor.index+anchor[0].length;
     result=without.slice(0,index)+photo[0]+without.slice(index);
    }
   }
  }
  return result;
 }
 function samplePhoto(label){
  const c=document.createElement('canvas');c.width=360;c.height=170;
  const ctx=c.getContext('2d');ctx.fillStyle='#e7eef3';ctx.fillRect(0,0,360,170);
  ctx.strokeStyle='#8ca6b6';ctx.lineWidth=2;ctx.strokeRect(14,14,332,142);
  ctx.fillStyle='#46677c';ctx.font='bold 17px Arial';ctx.textAlign='center';ctx.fillText(label,180,89);
  return {dataUrl:c.toDataURL('image/jpeg',.8),caption:label,width:360,height:170};
 }
 function previewRecord(showPhotos){
  const plan=window.ELMOS_ARCHIVE_CORE?.makePlan({mode:'pressure',pressure:[0,2.5,5,7.5,10],cycles:1,fixedTemperature:25});
  if(!plan)throw Error('Berichtsmodul noch nicht geladen');
  const personal=window.ELMOS_PERSONAL_PROFILE?.read()||{};
  const now='2026-01-01T10:00:00.000Z';
  return {type:'verification',id:'BEISPIEL-0001',status:'completed',label:'Drucksensor – Endprüfung nach Temperaturzyklus',chipUID:'000000123456',customUID:'0006',startedAt:now,endedAt:'2026-01-01T10:05:00.000Z',
   software:{version:document.body.dataset.appVersion||'0.7.338'},equipment:{adapter:'ESP32-C3 SuperMini',adapterFirmware:'0.23',interface:'plc'},personalProfile:personal,
   verificationMetadata:{project:'Entwicklung Drucksensor 10 bar',dutName:'Drucksensor 0–10 bar',dutNumber:'DUT-0042',operator:window.ELMOS_PERSONAL_PROFILE?.operator(personal)||'Max Muster',location:personal.location||'Labor',externalInstruments:personal.externalInstruments||'Druckkalibrator',instrumentCertificate:personal.instrumentCertificate||'Beispiel'},
   verificationConfig:{pressureSpan:10,pressureUnit:'bar',calibrationMin:0,calibrationMax:10,toleranceEnabled:true,pressureTolerancePercent:.2,ambientTemperature:25,sensorType:'gauge',referenceKind:'gauge'},
   plan,events:plan.steps.map((s,i)=>({kind:'measurement',data:{stepIndex:s.index,attempt:1,referencePressure:s.pressure,referencePressureInput:s.pressure,referenceTemperature:25,pressureError:[.003,.006,-.004,.008,.002][i],pressureFullScaleSpan:10,pressureUnit:'bar',toleranceApplied:true,pressureTolerancePercent:.2,pass:true,sample:{pressureConfidence:'confirmed',sensorPressure:s.pressure+[.003,.006,-.004,.008,.002][i],pressureUnit:'bar',sensorPercent:s.pressure*10}}})),
   photos:showPhotos?[samplePhoto('Beispielbild 1'),samplePhoto('Beispielbild 2')]:[]};
 }
 function mount(){
  const header=document.getElementById('reportLayoutHeader'),photos=document.getElementById('reportLayoutPhotos'),size=document.getElementById('reportLayoutPhotoSize'),preview=document.getElementById('reportLayoutPreview'),status=document.getElementById('reportLayoutStatus'),show=document.getElementById('reportLayoutShowPhotos'),dialog=document.getElementById('personalProfilePage');
  const logoPosition=document.getElementById('reportLayoutLogoPosition'),logoHeight=document.getElementById('reportLayoutLogoHeight');
  if(!header||!photos||!size||!preview||!status||!show||!dialog||!logoPosition||!logoHeight)return;
  const omit=document.getElementById('reportContentOmitEmpty'),columns=document.getElementById('reportContentColumns'),groups=document.getElementById('reportContentFields'),count=document.getElementById('reportContentCount'),reset=document.getElementById('reportContentReset');
  const tr=(de,en)=>document.documentElement.lang==='en'?en:de;
  const checks=new Map();
  if(groups){
   for(const [de,en,fields] of fieldGroups){
    const fieldset=document.createElement('fieldset'),legend=document.createElement('legend');
    legend.textContent=tr(de,en);fieldset.append(legend);
    for(const [id,label,english] of fields){
     const wrap=document.createElement('label'),input=document.createElement('input'),span=document.createElement('span');
     input.type='checkbox';input.dataset.reportField=id;span.textContent=tr(label,english);wrap.append(input,span);fieldset.append(wrap);checks.set(id,input);
    }
    groups.append(fieldset);
   }
  }
  function loadContent(){
   const p=readContent();if(omit)omit.checked=p.omitEmpty;if(columns)columns.value=p.columns;
   for(const [id,input] of checks)input.checked=!p.hidden.includes(id);
   if(count)count.textContent=p.hidden.length+' '+tr('ausgeblendet','hidden');
  }
  function contentChanged(){
   try{saveContent({hidden:[...checks].filter(([,input])=>!input.checked).map(([id])=>id),omitEmpty:omit?.checked,columns:columns?.value});loadContent();status.textContent=tr('Layout gespeichert','Layout saved');render()}
   catch(e){loadContent();status.textContent=tr('Speichern fehlgeschlagen','Save failed');render()}
  }
  for(const input of checks.values())input.addEventListener('change',contentChanged);
  omit?.addEventListener('change',contentChanged);columns?.addEventListener('change',contentChanged);
  reset?.addEventListener('click',()=>{for(const input of checks.values())input.checked=true;if(omit)omit.checked=false;if(columns)columns.value='auto';contentChanged()});
  const load=()=>{const p=read();header.value=p.header;photos.value=p.photos;size.value=p.photoSize;logoPosition.value=p.logoPosition;logoHeight.value=p.logoHeight;loadContent()};
  function render(){
   try{
    const r=previewRecord(show.checked);
    const html=window.ELMOS_VERIFICATION_REPORT.makeReport(r);
    preview.srcdoc=html.replace('</head>','<style>body{background:#e8edf1!important}.toolbar{display:none!important}main{margin:8px auto!important;padding:16px!important;box-shadow:none!important}main svg{max-width:100%;height:auto}</style></head>');
   }catch(e){preview.srcdoc='<p>Vorschau derzeit nicht verfügbar.</p>'}
  }
  function changed(){try{save({header:header.value,photos:photos.value,photoSize:size.value,logoPosition:logoPosition.value,logoHeight:logoHeight.value});status.textContent='Layout gespeichert';render()}catch(e){status.textContent='Speichern fehlgeschlagen';load();render()}}
  for(const input of [header,photos,size,logoPosition,logoHeight])input.addEventListener('change',changed);
  show.addEventListener('change',render);
  window.addEventListener('elmos-report-layout-reset',()=>{load();render()});
  document.getElementById('personalProfileOpen')?.addEventListener('click',()=>{load();render()});
  document.getElementById('personalProfileForm')?.addEventListener('submit',()=>render());
  window.addEventListener('elmos-report-logo-changed',()=>{if(dialog.open)render()});
  window.addEventListener('storage',e=>{if(e.key===key||e.key===contentKey||e.key===null){load();if(dialog.open)render()}});
  load();
 }
 return {normalize,read,save,normalizeContent,readContent,saveContent,isEmpty,visible,dateRange,reportTitle,css,decorate,mount};
})();
if(typeof window!=='undefined'){window.ELMOS_REPORT_LAYOUT=ELMOS_REPORT_LAYOUT;if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ELMOS_REPORT_LAYOUT.mount,{once:true});else ELMOS_REPORT_LAYOUT.mount()}
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_REPORT_LAYOUT;
