'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function runtime(file,language='de-CH'){
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
 const context=vm.createContext({document:{documentElement:{lang:language},getElementById:()=>null},window:{},localStorage:storage});
 for(const name of ['report-layout.js',file])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',name),'utf8'),context,{filename:name});
 return context.window;
}
function record(type='verification'){
 return {type,id:'REPORT-ZZZ',chipUID:'CHIP-XYZ',customUID:'USER-0042',status:'completed',label:'Endprüfung',startedAt:'2026-01-02T10:00:00Z',endedAt:'2026-01-02T10:05:00Z',plan:{mode:'pressure',steps:[]},verificationMetadata:{project:'PROJ-001',dutNumber:'DUT-0042'},verificationConfig:{pressureSpan:10,pressureUnit:'bar',ambientPressure:0},events:[]};
}
for(const file of ['verification-report.js','beta-runtime/verification-report.js']){
 test(file+' hides optional metadata, not measurements or archived data',()=>{
  const w=runtime(file),r=record(),original=JSON.stringify(r),layout=w.ELMOS_REPORT_LAYOUT;
  layout.saveContent({hidden:['chipUid','reportId','started','ended','tool','project'],omitEmpty:true,columns:'3'});
  const out=w.ELMOS_VERIFICATION_REPORT.makeReport(r),header=out.match(/<header>[\s\S]*?<\/header>/)[0];
  assert.match(header,/<h1>Endprüfung<\/h1>/);assert.doesNotMatch(header,/2026/);
  for(const value of ['REPORT-ZZZ','CHIP-XYZ','PROJ-001','<small>Kalibrierwerkzeug</small>','<small>Ursprüngliche Prüfreihe</small>','<small>Digitale Messwertquelle</small>'])assert.ok(!out.includes(value),value);
  for(const value of ['USER-0042','DUT-0042','<small>Umgebungsdruck</small><strong>0 bar</strong>','Alle Prüfpunkte und Ergebnisse','Grafische Auswertung'])assert.ok(out.includes(value),value);
  assert.equal(JSON.stringify(r),original);
  layout.saveContent({});const full=w.ELMOS_VERIFICATION_REPORT.makeReport(r);
  assert.ok(full.includes('CHIP-XYZ'));assert.ok(full.includes('REPORT-ZZZ'));assert.ok(full.includes('PROJ-001'));assert.ok(full.includes('<small>Digitale Messwertquelle</small>'));
 });
 test(file+' English label selection uses the same settings',()=>{
  const w=runtime(file,'en');w.ELMOS_REPORT_LAYOUT.saveContent({hidden:['chipUid','source'],omitEmpty:false});const out=w.ELMOS_VERIFICATION_REPORT.makeReport(record());
  assert.doesNotMatch(out,/<small>Chip UID<\/small>|<small>Digital measurement source<\/small>/);
  assert.match(out,/<small>User ID<\/small><strong>USER-0042<\/strong>/);
 });
}
for(const file of ['calibration-report.js','beta-runtime/calibration-report.js','logging-report.js']){
 test(file+' respects shared identification settings',()=>{
  const w=runtime(file),isLog=file==='logging-report.js',r=record(isLog?'testlog':'calibration');
  w.ELMOS_REPORT_LAYOUT.saveContent({hidden:['chipUid','reportId','started','ended'],omitEmpty:true});
  const out=isLog?w.ELMOS_LOGGING_REPORT.makeReport(r,[]):w.ELMOS_CALIBRATION_REPORT.makeReport(r,{graphMarkup:''});
  assert.ok(!out.includes('CHIP-XYZ'));assert.ok(!out.includes('REPORT-ZZZ'));assert.ok(out.includes('USER-0042'));
  assert.doesNotMatch(out,/<small>Beginn<\/small>|<small>Ende<\/small>/);
  assert.ok(out.includes(isLog?'Alle aufgenommenen Messpunkte':'Aufgenommene Kalibrierpunkte'));
 });
}
