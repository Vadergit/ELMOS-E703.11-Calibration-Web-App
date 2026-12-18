'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
for(const prefix of ['', 'dev/']){
 const app=read(prefix+'app.js'),guide=read(prefix+'guided.js');
 test(prefix+'new calibration resets old signed or custom reference, without changing sensor display profile',()=>{
  const helper=app.slice(app.indexOf(' function resetNewCalibrationReference(){'),app.indexOf(' async function prepareNewCalibration('));
  for(const old of [['%',-100,100,''],['bar',-1,5,''],['custom',-250,250,'mmH2O'],['%',0,100,'']]){
   const fields=Object.fromEntries(['calUnit','pmin','pmax','calUnitOther'].map((id,i)=>[id,{value:String(old[i])}]));
   let refresh=0;
   const reset=new Function('$','handleReferenceChange',helper+'return resetNewCalibrationReference;')(id=>fields[id],()=>refresh++);
   reset();assert.deepEqual(Object.values(fields).map(f=>f.value),['%','0','100','']);assert.equal(refresh,1);
   assert.doesNotMatch(helper,/sensorDisplayRange|standardDisplayRange|localStorage|nvmScan|writeReg/);
  }
 });
 test(prefix+'reset is only after successful fresh preparation, before optional series overrides; recovery returns first',()=>{
  const start=app.slice(app.indexOf(' async function prepareNewCalibration('),app.indexOf(' async function prepareNextSensor('));
  assert.equal((start.match(/resetNewCalibrationReference\(\)/g)||[]).length,2);
  assert.match(start,/await readADC\(\);resetNewCalibrationReference\(\);calibrationReady=true/);
  // Main refreshes the existing output before marking the new calibration ready.
  const finalPreparation=prefix?/retireCalibrationRecovery\(priorUid,'new-calibration',true\);\s*localStorage.removeItem\(checkpointKey\(priorUid\)\);\s*resetNewCalibrationReference\(\);\s*calibrationReady=true/:/retireCalibrationRecovery\(priorUid,'new-calibration',true\);\s*localStorage.removeItem\(checkpointKey\(priorUid\)\);\s*resetNewCalibrationReference\(\);\s*\/\/[^\n]*\n\s*await expert\.identify\(\{calibrationStart:true\}\);\s*calibrationReady=true/;
  assert.match(start,finalPreparation);
  const next=guide.slice(guide.indexOf(' async function next('));
  assert.ok(next.indexOf('if(await offerCalibrationRecovery())return;')>=0);
  assert.ok(next.indexOf('if(await offerCalibrationRecovery())return;')<next.indexOf('prepareNewCalibration('));
  assert.ok(next.indexOf('prepareNewCalibration(')<next.indexOf('offerSeriesPreset?.()'));
  assert.ok(next.indexOf('prepareNewCalibration(')<next.indexOf('applySeriesSettings(seriesSettings)'));
 });
}
