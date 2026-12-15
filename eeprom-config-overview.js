'use strict';
/* Read-only E703.11 configuration overview. Values are sourced from a verified
   64-word EEPROM image, an explicitly requested RAM snapshot or a staged image.
   No sensor communication, register writes or local storage occur here. */
const ELMOS_EEPROM_OVERVIEW=(()=>{
 const SETTINGS=typeof ELMOS_SETTINGS!=='undefined'?ELMOS_SETTINGS:require('./elmos-settings.js');
 const isWord=x=>Number.isInteger(x)&&x>=0&&x<=65535;
 const validWords=x=>Array.isArray(x)&&x.length===64&&Array.from(x).every(isWord);
 const raw=x=>'0x'+Number(x).toString(16).toUpperCase().padStart(4,'0');
 const signed=x=>(x&0x8000)?x-65536:x;
 const formatNumber=x=>Number(x).toLocaleString('de-CH',{maximumFractionDigits:6});
 const modeNames=['High-Z','Analog, DAC 0','Analog, DAC 1','Analog, DAC 2','PWM','FM','Alarm','SDA'];
 const pga1=[3.5,6,8.5,11],pga2=[2,2.22,2.5,2.86,3.33,4,5,6.67,10];
 const q12=x=>formatNumber(signed(x)/4096)+' (dimensionslos)';
 const q15=x=>formatNumber(signed(x)/32768)+' (Q0.15)';
 const bit=x=>x?'Ein':'Aus';
 const offset=x=>{
  const code=(x>>>2)&31;
  const stage=code===0?0:code>=1&&code<=8?code:code>=17&&code<=24?16-code:null;
  return stage===null?'Nicht dokumentierter Offset-Code '+code:
   (stage>0?'+':'')+stage+' Stufen (Code '+code+')';
 };
 const entries=[
  {group:'Betrieb & Kommunikation',label:'Ausgangsmodus',index:16,decode:x=>modeNames[(x>>>9)&7]},
  {group:'Betrieb & Kommunikation',label:'DSP-Ausgangsskalierung',index:16,decode:x=>bit((x>>>6)&1)},
  {group:'Betrieb & Kommunikation',label:'1-Wire dauerhaft',index:17,decode:x=>bit((x>>>2)&1)},
  {group:'Betrieb & Kommunikation',label:'1-Wire-Startfenster',index:18,decode:x=>['4 ms','10 ms','200 ms','Deaktiviert'][(x>>>12)&3]},
  {group:'Betrieb & Kommunikation',label:'Registerzugriff dauerhaft',index:19,decode:x=>bit((x>>>8)&1)},
  {group:'Betrieb & Kommunikation',label:'Status-Verknüpfung für EOC (ODER)',index:18,decode:x=>SETTINGS.eocMask(x)},
  {group:'Betrieb & Kommunikation',label:'EOC-Signal auf Pin',index:20,decode:x=>SETTINGS.eocPin(x)},
  {group:'Betrieb & Kommunikation',label:'I²C-Signalfilter',index:20,decode:x=>((x>>12)&1)?'Deaktiviert':'Aktiv (Störimpulse unterdrücken)'},
  {group:'Analog-Frontend (AFE)',label:'Brückenspannung SVDD',index:27,decode:x=>['2,4 V','1,6 V','2,0 V','Reservierter Code'][(x&3)]},
  {group:'Analog-Frontend (AFE)',label:'Brückenpolarität (SIP / SIN)',index:28,decode:x=>(x&0x1000)?'Invertiert':'Normal'},
  {group:'Analog-Frontend (AFE)',label:'PGA1',index:28,decode:x=>formatNumber(pga1[x&3])+'×'},
  {group:'Analog-Frontend (AFE)',label:'Offset-DAC',index:28,decode:offset},
  {group:'Analog-Frontend (AFE)',label:'PGA2',index:28,decode:x=>pga2[(x>>>7)&15]===undefined?'Undokumentierter Code':formatNumber(pga2[(x>>>7)&15])+'×'},
  {group:'Analog-Frontend (AFE)',label:'Temperaturquelle',index:29,decode:x=>SETTINGS.tempSource(x)},
  {group:'Analog-Frontend (AFE)',label:'ADC-Filter, Grenzfrequenz & Abtastrate',indices:[24,25,26],decode:xs=>SETTINGS.filter(xs)},
  {group:'DSP & Kalibrierung',label:'Druck-Normierung Offset S_O',index:33,decode:q12},
  {group:'DSP & Kalibrierung',label:'Druck-Normierung Faktor S_F',index:34,decode:q12},
  {group:'DSP & Kalibrierung',label:'Temperatur-Offset T_O',index:31,decode:q12},
  {group:'DSP & Kalibrierung',label:'Temperatur-Faktor T_F',index:32,decode:q12},
  {group:'DSP & Kalibrierung',label:'Druckkoeffizienten S0–S15',indices:Array.from({length:16},(_,i)=>35+i),decode:xs=>xs.filter(x=>x!==0).length+' / 16 ungleich 0'},
  {group:'DSP & Kalibrierung',label:'Temperaturkoeffizienten T0–T3',indices:[51,52,53,54],decode:xs=>xs.filter(x=>x!==0).length+' / 4 ungleich 0'},
  {group:'Ausgang & Grenzwerte',label:'Ausgangs-Offset AODO_O',index:57,decode:q12},
  {group:'Ausgang & Grenzwerte',label:'Ausgangs-Faktor AODO_F',index:58,decode:q12},
  // Only CFG_EN.limit_en belongs to this row. Inactive limit words remain
  // visible in the raw EEPROM view, but do not change the effective setting.
  {group:'Ausgang & Grenzwerte',label:'Ausgangsbegrenzung',indices:[16,59,60],
   decode:(xs,all)=>SETTINGS.limitText(all),
   compareKey:xs=>(xs[0]&(1<<7))?'on:'+raw(xs[1])+'/'+raw(xs[2]):'off'},
  {group:'Ausgang & Grenzwerte',label:'Alarm unten / DSP-Nachskalierung Offset',index:55,dependencies:[16,55,56],decode:(x,all)=>SETTINGS.alarmText(all,'lower')},
  {group:'Ausgang & Grenzwerte',label:'Alarm oben / DSP-Nachskalierung Faktor',index:56,dependencies:[16,55,56],decode:(x,all)=>SETTINGS.alarmText(all,'upper')},
  {group:'Ausgang & Grenzwerte',label:'Fehlerreaktionen',index:61,decode:x=>SETTINGS.errorMask(x)},
  {group:'Ausgang & Grenzwerte',label:'Fehler-Ersatzwerte',index:62,decode:x=>SETTINGS.errorValues(x)},
  {group:'Ausgang & Grenzwerte',label:'Benutzerkennung',index:30,decode:x=>String(x)+' (dezimal)'}
 ];

 // Explicit customer-field allowlist; no raw register input or factory access.
 const fields=[];
 const choices=labels=>labels.map((label,value)=>({label,value}));
 const toggle=choices(['Aus','Ein']);
 const add=(label,index,mask,shift,options,scale=0,key=label)=>fields.push({key,label,index,mask,shift,options,scale});
 entries.splice(3,0,{group:'Betrieb & Kommunikation',label:'Digitale Schnittstelle',index:17,decode:x=>({0:'Deaktiviert',2:'I²C'}[x&3]||'Anderer Schnittstellencode '+(x&3))});
 add('Ausgangsmodus',16,0xe00,9,choices(modeNames));
 add('DSP-Ausgangsskalierung',16,64,6,toggle);
 add('1-Wire dauerhaft',17,4,2,toggle);
 add('Digitale Schnittstelle',17,3,0,[{value:0,label:'Deaktiviert'},{value:2,label:'I²C'}]);
 add('1-Wire-Startfenster',18,0x3000,12,choices(['4 ms','10 ms','200 ms','Deaktiviert']));
 add('Registerzugriff dauerhaft',19,0x100,8,toggle);
 add('EOC-Signal auf Pin',20,0x180,7,choices(['EOC-Pin','NCS/SA0-Pin','MOSI-Pin','AODO-Pin']));
 add('I²C-Signalfilter',20,0x1000,12,choices(['Aktiv','Deaktiviert']));
 add('Brückenspannung SVDD',27,3,0,choices(['2,4 V','1,6 V','2,0 V']));
 add('Brückenpolarität (SIP / SIN)',28,0x1000,12,choices(['Normal','Invertiert']));
 add('PGA1',28,3,0,choices(pga1.map(x=>x+'×')));
 add('Offset-DAC',28,0x7c,2,[0,...Array.from({length:8},(_,i)=>i+1),...Array.from({length:8},(_,i)=>i+17)].map(value=>({value,label:(value>16?16-value:value)+' Stufen'})));
 add('PGA2',28,0x780,7,choices(pga2.map(x=>x+'×')));
 add('Temperaturquelle',29,3,0,[0,2,3].map(value=>({value,label:SETTINGS.tempSource(value)})));
 for(const [i,label] of [[31,'Temperatur-Offset T_O'],[32,'Temperatur-Faktor T_F'],[33,'Druck-Normierung Offset S_O'],[34,'Druck-Normierung Faktor S_F'],[57,'Ausgangs-Offset AODO_O'],[58,'Ausgangs-Faktor AODO_F']])add(label,i,65535,0,null,4096);
 for(let i=35;i<=54;i++)add(i<=50?'S'+(i-35):'T'+(i-51),i,65535,0,null,32768);
 add('Benutzerkennung',30,65535,0,null,1);
 for(const [b,label] of Object.entries(SETTINGS.statusNames)){const n=Number(b)>=12?Number(b)-2:Number(b);add('Status-Verknüpfung für EOC (ODER)',18,1<<n,n,toggle,0,'EOC:'+b);}
 add('Ausgangsbegrenzung',16,128,7,toggle);
 // Documented ADC presets and composite fields use exact masks or complete known filter words.
 const profileField={key:'ADC-Filter',label:'ADC-Filter, Grenzfrequenz & Abtastrate',index:24,indices:[24,25,26],options:SETTINGS.filterProfiles.map(([label],value)=>({label,value})),profile:true};
 fields.push(profileField);
 const sub=(label,key,index,mask,shift,options,meta={})=>fields.push({key,label,index,mask,shift,options,scale:0,...meta});
 const limit='Ausgangsbegrenzung';
 sub(limit,'Limit unten (DSP-Digits)',59,0xfffc,2,null,{bits:14,factor:4});
 sub(limit,'Limit oben (DSP-Digits)',60,0xfffc,2,null,{bits:14,factor:4});
 const hystChoices=Array.from({length:16},(_,value)=>({value,label:value===0?'Aus':(2**(value-1))+' DSP-Digits'}));
 fields.push({key:'Limit Hysterese',label:limit,index:59,indices:[59,60],hyst:true,options:hystChoices});
 const alarmLo='Alarm unten / DSP-Nachskalierung Offset',alarmHi='Alarm oben / DSP-Nachskalierung Faktor';
 sub(alarmLo,'Alarm aktiv',16,0x20,5,toggle,{active:s=>isWord(s[16])&&!(s[16]&0x4000)});
 for(const [label,key,i] of [[alarmLo,'Alarm unten',55],[alarmHi,'Alarm oben',56]]){
  sub(label,key+' (DSP-Digits)',i,0xfffc,2,null,{bits:14,factor:4,active:s=>isWord(s[16])&&!(s[16]&0x4000)});
  for(const [fine,scale] of [[false,4096],[true,32768]])sub(label,'DSP-Nachskalierung '+(i===55?'Offset':'Faktor')+(fine?' fein':' grob'),i,65535,0,null,{scale,active:s=>isWord(s[16])&&!!(s[16]&0x4000)&&!!(s[16]&0x20)===fine});
 }
 fields.push({key:'Alarm Hysterese',label:alarmHi,index:55,indices:[55,56],hyst:true,options:hystChoices,active:s=>isWord(s[16])&&!(s[16]&0x4000)});
 sub('Fehlerreaktionen','Fehlerreaktionen aktiv',16,0x100,8,toggle);
 for(const [i,key] of ['Ausgang unten begrenzt','Ausgang oben begrenzt','DSP-Sättigung','Brückenprüfung fehlgeschlagen','Signalerfassung fehlgeschlagen','Brückenversorgung fehlerhaft'].entries())
  sub('Fehlerreaktionen',key,61,3<<(i*2),i*2,choices(['Keine Änderung','Unterer Ersatzwert','Oberer Ersatzwert','High-Z']));
 sub('Fehler-Ersatzwerte','Unterer Ersatzwert (%)',62,0xff,0,null,{bits:8,factor:100/128});
 sub('Fehler-Ersatzwerte','Oberer Ersatzwert (%)',62,0xff00,8,null,{bits:8,factor:100/128});
 const indicesFor=f=>f.indices||[f.index];
 const available=(f,source)=>indicesFor(f).every(i=>isWord(source[i]))&&(!f.active||f.active(source));
 const minFor=f=>f.bits?-(2**(f.bits-1))*f.factor:f.scale===1?0:-32768/f.scale;
 const maxFor=f=>f.bits?(2**(f.bits-1)-1)*f.factor:f.scale===1?65535:32767/f.scale;
 function valueFor(f,source){
  const w=source[f.index];
  if(f.profile)return SETTINGS.filterProfiles.findIndex(([,p])=>p.every((v,i)=>v===source[24+i]));
  if(f.hyst)return ((source[f.indices[1]]&3)<<2)|(w&3);
  if(f.bits){const code=(w&f.mask)>>>f.shift;return (code&(1<<(f.bits-1))?code-(1<<f.bits):code)*f.factor;}
  return fieldValue(f,w);
 }
 function validateCombinations(before,after,edits){
  for(const [i,j,key,enable] of [[59,60,'Limit',!!(after[16]&128)],[55,56,'Alarm',!!(after[16]&32)&&!(after[16]&0x4000)]]){
   if(!Object.keys(edits).some(k=>k.startsWith(key)||k==='Ausgangsbegrenzung'&&key==='Limit'||k==='Alarm aktiv'&&key==='Alarm')||!enable)continue;
   if(!isWord(after[i])||!isWord(after[j]))throw Error(key+': beide Grenzwerte lesen.');
   const lo=(signed(after[i])>>2)*4,hi=(signed(after[j])>>2)*4,sel=((after[j]&3)<<2)|(after[i]&3),h=sel?2**(sel-1):0;
   if(hi<=lo||hi-lo<=2*h)throw Error(key+': Grenzen oder Hysterese überlappen.');
  }
  if(Object.keys(edits).some(k=>k.startsWith('EOC:')||['EOC-Signal auf Pin','Temperaturquelle','1-Wire dauerhaft','Digitale Schnittstelle'].includes(k))&&[17,18,20,29].every(i=>isWord(after[i]))&&(after[18]&0xfff)){
   const pin=(after[20]>>7)&3,sda=(after[20]>>9)&3;
   if(pin===3&&(after[17]&4)||pin===0&&(after[29]&3)===3||pin===0&&sda===2||pin===2&&sda===1)throw Error('EOC-Pin kollidiert mit Kommunikation oder Temperaturquelle.');
  }
 }
 const fieldValue=(f,w)=>f.scale===1?w:f.scale?signed(w)/f.scale:(w&f.mask)>>>f.shift;
 function buildDraft(before,edits){
  if(!before||!edits||Array.isArray(edits)||typeof edits!=='object')throw Error('Ungültiger Entwurf.');
  const after=Array.isArray(before)?before.slice():{...before};
  for(const [key,v] of Object.entries(edits)){
   const f=fields.find(x=>x.key===key);
   if(!f||!available(f,before)||!Number.isFinite(v))throw Error('Nicht freigegebener oder ungelesener Parameter: '+key);
   let code=v;
   if(f.options){if(!f.options.some(x=>x.value===v))throw Error('Ungültiger Auswahlwert: '+key);}
   else if(f.bits){if(v<minFor(f)||v>maxFor(f))throw Error('Wertebereich überschritten: '+key);code=Math.round(v/f.factor)&((1<<f.bits)-1);}
   else if(f.scale===1){if(!isWord(v))throw Error('Benutzerkennung: 0–65535 erforderlich.');}
   else{if(v< -32768/f.scale||v>32767/f.scale)throw Error('Wertebereich überschritten: '+key);code=Math.round(v*f.scale)&65535;}
   if(f.profile){const p=SETTINGS.filterProfiles[code][1];for(let i=0;i<3;i++)after[24+i]=p[i];}
   else if(f.hyst){const [lo,hi]=f.indices;after[lo]=(after[lo]&~3)|(code&3);after[hi]=(after[hi]&~3)|((code>>2)&3);}
   else after[f.index]=(after[f.index]&~f.mask)|((code<<f.shift)&f.mask);
  }
  return {after,changes:[...new Set(fields.flatMap(indicesFor))].filter(i=>isWord(before[i])&&after[i]!==before[i]).map(index=>({index,before:before[index],after:after[index]}))};
 }
 // The preview may show a temporarily inconsistent combination while editing.
 // Only the validated plan is available to the hardware transaction.
 function planEdits(before,edits){
  const p=buildDraft(before,edits);validateCombinations(before,p.after,edits);return p;
 }
 function previewEdits(before,edits){return buildDraft(before,edits).after;}
 function nvmEditorPlan(CAL,before,edits){
  if(!validWords(before)||CAL.crc8(before)!==(before[15]>>>8)||CAL.crc16(before)!==before[63])throw Error('CRC-geprüftes Original-NVM erforderlich.');
  const p=planEdits(before,edits);
  if(!p.changes.length)return p;
  const startup=CAL.oneWireStartupStatus(p.after);
  if(!startup.ok)throw Error('Letzter Kommunikationsweg geschützt: '+startup.errors.join('; '));
  if(!(p.after[28]&0x800)||(p.after[27]&3)===3||(p.after[27]&0xc00)!==0xc00)throw Error('AFE-Pflichtbit bzw. reservierter Code.');
  p.after[63]=CAL.crc16(p.after);
  if(p.after[63]!==before[63])p.changes.push({index:63,before:before[63],after:p.after[63]});
  return p;
 }
 const ramAddress=i=>i>=16&&i<=22?4+(i-16)*2:i>=24&&i<=29?0x14+(i-24)*2:i===30?0x6a:i>=31&&i<=62?0x6c+(i-31)*2:null;
 function displayDraft(label,source,edits,fallback){
  try{
   const preview=previewEdits(source,edits),entry=entries.find(x=>x.label===label);
   if(entry)return getValue(preview,entry)?.text||fallback;
   const f=fields.find(x=>x.label===label);
   return f?q15(preview[f.index]):fallback;
  }catch(_){return fallback;}
 }
 let activeEditorDialog=null;
 function openCellEditor(label,source,kind,editor,list,trigger){
  if(editor.busy||!editor.isCurrent?.(kind,source))return;
  if(activeEditorDialog?.open)activeEditorDialog.close();
  const dialog=elem('dialog','eeprom-editor-dialog');
  activeEditorDialog=dialog;
  const area=kind==='saved'?'EEPROM / NVM':'RAM';
  dialog.setAttribute('aria-label',label+' – '+area);
  const form=elem('form','eeprom-editor-form');
  const header=elem('div','eeprom-editor-dialog-head');
  header.appendChild(elem('strong','',label));
  header.appendChild(elem('span','eeprom-editor-area',area));
  form.appendChild(header);
  const inputs=elem('div','eeprom-editor-dialog-fields'),controls=[];
  const draft=editor.edits[kind];
  for(const f of list){
   const original=valueFor(f,source),value=Object.hasOwn(draft,f.key)?draft[f.key]:original;
   const name=f.key.startsWith('EOC:')?SETTINGS.statusNames[f.key.slice(4)]:f.key;
   const line=elem('label','eeprom-editor-field');
   const control=elem(f.options?'select':'input','eeprom-editor-input');
   control.setAttribute('aria-label',name+' '+area);
   if(f.options){
    if(!f.options.some(x=>x.value===value)){const option=elem('option','','Aktueller individueller / unbekannter Wert');option.value=String(value);option.disabled=true;control.appendChild(option);}
    for(const x of f.options){const option=elem('option','',x.label);option.value=String(x.value);control.appendChild(option);}
   }else{control.type='number';control.required=true;control.step=f.bits?String(f.factor):f.scale===1?'1':'any';control.min=String(minFor(f));control.max=String(maxFor(f));}
   control.value=String(value);
   if(list.length>1||name!==label)line.appendChild(elem('span','',name));
   line.appendChild(control);inputs.appendChild(line);
   controls.push({f,original,value,control});
  }
  form.appendChild(inputs);
  form.appendChild(elem('p','eeprom-editor-hint','Nur vormerken. Der Sensor wird erst über «'+(kind==='saved'?'NVM schreiben':'RAM schreiben')+'» beschrieben.'));
  const error=elem('p','eeprom-editor-error');error.hidden=true;error.setAttribute('role','alert');form.appendChild(error);
  const actions=elem('div','eeprom-editor-dialog-actions');
  const cancel=elem('button','','Abbrechen');cancel.type='button';cancel.addEventListener('click',()=>dialog.close());
  const apply=elem('button','primary','Übernehmen');apply.type='submit';actions.appendChild(cancel);actions.appendChild(apply);form.appendChild(actions);
  form.addEventListener('submit',event=>{
   event.preventDefault();
   try{
    if(!editor.isCurrent?.(kind,source))throw Error('Sensorzustand oder Entwurf hat sich geändert. Bitte Feld erneut öffnen.');
    const patch={};
    for(const {f,original,value,control} of controls){
     if(control.value===''||!control.checkValidity())throw Error('Bitte einen gültigen Wert wählen.');
     const v=Number(control.value);
     // An unchanged undocumented code is not an edit.
     if(v!==value)patch[f.key]=v===original?null:v;
    }
    const candidate={...draft};for(const [key,value] of Object.entries(patch)){if(value===null)delete candidate[key];else candidate[key]=value;}
    previewEdits(source,candidate); // typed validation, without triggering hardware.
    if(Object.keys(patch).length&&!editor.changeMany(kind,source,patch))throw Error('Entwurf nicht mehr aktuell. Bitte erneut öffnen.');
    dialog.close();
   }catch(err){error.textContent=err.message;error.hidden=false;}
  });
  dialog.appendChild(form);document.body.appendChild(dialog);
  dialog.addEventListener('close',()=>{if(activeEditorDialog===dialog)activeEditorDialog=null;dialog.remove();if(trigger.isConnected)trigger.focus();},{once:true});
  dialog.showModal();
  controls[0]?.control.focus();
  // A single choice can be selected immediately; composite settings use one compact form.
  if(list.length===1&&list[0].options){
   const select=controls[0].control;
   select.addEventListener('change',()=>form.requestSubmit());
   try{select.showPicker?.();}catch(_){}
  }
 }
 function editorCell(td,label,source,kind,editor,visibleText){
  if(!source||!editor?.enabled||!['saved','ram'].includes(kind))return;
  if(!editor.busy&&!editor.isCurrent?.(kind,source))return;
  const list=fields.filter(f=>f.label===label&&available(f,source));
  if(!list.length)return;
  const edits=editor.edits[kind],pending=list.some(f=>Object.hasOwn(edits,f.key));
  const display=pending?displayDraft(label,source,edits,visibleText):visibleText;
  const trigger=elem('button','eeprom-editor-value'+(pending?' eeprom-editor-pending':''),display);
  trigger.type='button';trigger.disabled=editor.busy;
  trigger.setAttribute('aria-label',label+' '+(kind==='saved'?'NVM':'RAM')+' bearbeiten: '+display+(pending?' (vorgemerkt)':''));
  trigger.title=pending?'Vorgemerkt · Istwert: '+visibleText+' · Zum Bearbeiten anklicken':'Zum Bearbeiten anklicken · '+td.title;
  if(!pending&&kind==='ram'&&td.className==='eeprom-overview-ram-different')trigger.classList.add('eeprom-overview-value-diff');
  td.replaceChildren(trigger);
  trigger.addEventListener('click',()=>openCellEditor(label,source,kind,editor,list,trigger));
 }
 const groups=[...new Set(entries.map(x=>x.group))];
 const getValue=(source,item)=>{
  const indexes=item.indices||[item.index];
  if(!source||item.dependencies?.some(i=>!isWord(source[i])))return null;
  const values=indexes.map(i=>source[i]);
  if(!values.every(isWord))return null;
  return {values,text:item.decode(item.indices?values:values[0],source),
   raw:values.map(raw).join(' / ')};
 };
 function summarize(words,ram,staged){
  const acceptedSaved=validWords(words)?words:null;
  const acceptedRam=ram&&typeof ram==='object'&&!Array.isArray(ram)&&Object.values(ram).some(isWord)?ram:null;
  if(!acceptedSaved&&!acceptedRam)return null;
  const acceptedStaged=acceptedSaved&&validWords(staged)?staged:null;
  return groups.map(name=>({
   name,rows:entries.filter(x=>x.group===name).map(item=>{
    const saved=getValue(acceptedSaved,item),active=getValue(acceptedRam,item),planned=getValue(acceptedStaged,item);
    return {label:item.label,register:(item.indices||[item.index]).map(i=>'CM '+i.toString(16).toUpperCase().padStart(2,'0')).join(', '),
     saved,active,planned,
     // For individual decoded fields, compare the displayed setting rather than unrelated bits in a shared register.
     // Multi-word groups normally compare raw words to detect e.g. changed
     // coefficients even when their displayed counts are equal. Shared control
     // registers can instead define a field-specific effective comparison.
     differs:!!active&&!!saved&&(item.compareKey?item.compareKey(active.values)!==item.compareKey(saved.values):
      item.indices?active.raw!==saved.raw:active.text!==saved.text),
     pending:!!planned&&!!saved&&(item.compareKey?item.compareKey(planned.values)!==item.compareKey(saved.values):
      planned.raw!==saved.raw)};
   })
  }));
 }
 const elem=(tag,className,text)=>{
  const el=document.createElement(tag);
  if(className)el.className=className;
  if(text!==undefined)el.textContent=text;
  return el;
 };
 function render(container,words,ram,staged,editor){
  if(!container)return;
  const coeffsOpen=container.querySelector?.('.eeprom-overview-coeffs')?.open;
  container.replaceChildren();
  const sections=summarize(words,ram,staged);
  if(!sections){
   container.appendChild(elem('p','muted small','Noch keine Sensordaten. Sensor verbinden oder «RAM aktualisieren» drücken.'));
   return;
  }
  const hasSaved=validWords(words),hasPlan=hasSaved&&validWords(staged);
  const grid=elem('div','eeprom-overview-grid');
  for(const section of sections){
   const card=elem('section','eeprom-overview-card');
   card.appendChild(elem('h4','',section.name));
   const table=elem('table','eeprom-overview-table'),head=elem('thead'),tr=elem('tr');
   ['Einstellung','EEPROM','RAM'].concat(hasPlan?['Vorgemerkt']:[]).forEach(t=>tr.appendChild(elem('th','',t)));
   head.appendChild(tr);table.appendChild(head);
   const body=elem('tbody');
   for(const row of section.rows){
    const line=elem('tr');
    const name=elem('th','eeprom-overview-name',row.label);
    name.title=row.register;name.scope='row';line.appendChild(name);
    for(const [source,kind,changed] of [[row.saved,'saved',false],[row.active,'ram',row.differs],...(hasPlan?[[row.planned,'planned',row.pending]]:[])]){
     const ramDifferent=kind==='ram'&&changed&&!!source;
     const td=elem('td',ramDifferent?'eeprom-overview-ram-different':changed?'eeprom-overview-changed':'');
     if(ramDifferent)td.appendChild(elem('span','eeprom-overview-value-diff',source.text));
     else td.textContent=source?source.text:'—';
     td.title=source?kind.toUpperCase()+' · '+row.register+' · Rohwert '+source.raw+
      (ramDifferent?' · Abweichung zum EEPROM: '+row.saved.raw:''):
      (kind==='ram'?'RAM noch nicht gelesen':'EEPROM nicht gelesen');
     editorCell(td,row.label,kind==='saved'?words:kind==='ram'?ram:null,kind,editor,source?.text||'—');
     line.appendChild(td);
    }
    body.appendChild(line);
   }
   table.appendChild(body);card.appendChild(table);grid.appendChild(card);
  }
  container.appendChild(grid);
  const extra=elem('details','eeprom-overview-coeffs'),summary=elem('summary','','Alle DSP-Koeffizienten (S0–S15 und T0–T3) anzeigen');
  extra.open=!!coeffsOpen;extra.appendChild(summary);
  const coefficients=elem('table','eeprom-overview-table eeprom-overview-coeff-table');
  const hrow=elem('tr');
  ['Koeffizient','EEPROM (Q0.15)','RAM (Q0.15)'].concat(hasPlan?['Vorgemerkt (Q0.15)']:[]).forEach(t=>hrow.appendChild(elem('th','',t)));
  const hd=elem('thead');hd.appendChild(hrow);coefficients.appendChild(hd);
  const tb=elem('tbody');
  for(let i=35;i<=54;i++){
   if(i>=35&&i<=54){
    const row=elem('tr');
    row.appendChild(elem('th','',i<=50?'S'+(i-35):'T'+(i-51)));
    for(const [kind,source] of [['saved',words],['ram',ram],...(hasPlan?[['planned',staged]]:[])]){
     const v=source?.[i],known=isWord(v);
     const changed=known&&hasSaved&&v!==words[i];
     const ramDifferent=kind==='ram'&&changed;
     const cell=elem('td',ramDifferent?'eeprom-overview-ram-different':kind==='planned'&&changed?'eeprom-overview-changed':'');
     if(ramDifferent)cell.appendChild(elem('span','eeprom-overview-value-diff',q15(v)));
     else cell.textContent=known?q15(v):'—';
     if(known)cell.title=raw(v)+(ramDifferent?' · EEPROM '+raw(words[i]):'');
     editorCell(cell,i<=50?'S'+(i-35):'T'+(i-51),source,kind,editor,known?q15(v):'—');
     row.appendChild(cell);
    }
    tb.appendChild(row);
   }
  }
  coefficients.appendChild(tb);extra.appendChild(coefficients);
  container.appendChild(extra);
  container.appendChild(elem('p','muted small',
   (hasSaved?'EEPROM = gespeicherter, CRC-geprüfter Stand':'EEPROM noch nicht gelesen – optional')+' · RAM = gelesener Arbeitsstand'+
   (hasPlan?' · Vorgemerkt = noch nicht in EEPROM programmiert':'')+
   (hasSaved?'. Gelb = RAM-Abweichung. ':'. Kein EEPROM-Vergleich ohne bestätigte NVM-Daten. ')+(editor?.enabled?'Gestrichelte Werte anklicken; gelb mit Sternmarkierung = vorgemerkt, noch nicht geschrieben.':'Nur lesend. Unbekannte Werte werden nicht geschätzt.')));
 }
 function describeEdits(source,edits){
  return Object.entries(edits).map(([key,value])=>{const f=fields.find(x=>x.key===key),old=valueFor(f,source),fmt=v=>f.options?(f.options.find(x=>x.value===v)?.label||'Individuell / unbekannt'):String(v);return key+': '+fmt(old)+' → '+fmt(value);}).join('\n');
 }
 return {summarize,render,validWords,planEdits,nvmEditorPlan,ramAddress,describeEdits,previewEdits};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_EEPROM_OVERVIEW;
