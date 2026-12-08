'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const R=require('../dev/calibration-recovery.js');
const read=n=>fs.readFileSync(path.join(__dirname,'../dev',n),'utf8');
const entry=(id,points,stage,words=Array(64).fill(0))=>({body:{calibrationUuid:id,snapshot:{draft:{words,points},guided:{stage}}}});
test('one newly captured point overrides older two-point exports regardless of timestamp',()=>{
 const old=entry('old',[1,2],6),current=entry('current',[1],4);
 assert.deepEqual(R.selectActive([old],current),[current]);
 assert.equal(R.resumeStage({stage:6,complete:false,pointCount:1}),4);
});
test('zero-point AFE checkpoint never resurrects a previous calibration',()=>{
 const old=entry('old',[1,2],6),current=entry('current',[],4);
 assert.deepEqual(R.selectActive([old],current),[current]);
 assert.equal(R.resumeStage({stage:4,pointCount:0,afeRestored:true}),4);
 assert.equal(R.resumeStage({stage:3,pointCount:0}),3);
});
test('failed current NVM match does not select older matching image',()=>{
 const words=Array(64).fill(0),changed=words.slice();changed[31]=1;
 const old=entry('old',[1,2],6,words),current=entry('current',[1],4,changed);
 assert.equal(R.matchingOriginal(R.selectActive([old],current),words).found.length,0);
 assert.deepEqual(R.selectActive([current,old],null),[current]);
});
test('all complete points return to fit; later stages never bypass DSP checks',()=>{
 for(let stage=5;stage<=9;stage++)assert.equal(R.resumeStage({stage,pointCount:2,complete:true}),5);
});
test('capture is persisted before invalidating fit and publishing endpoints',()=>{
 const s=read('app.js'),p=s.slice(s.indexOf('function addCalPoint('),s.indexOf('async function captureCalPoint('));
 assert.ok(p.indexOf('saveCalibrationCheckpoint()')<p.indexOf('st.points[x.kind]'));
 assert.ok(p.indexOf('saveCalibrationCheckpoint()')<p.indexOf('invalidateCalculation('));
 assert.match(p,/st.calpoints=previousPoints;throw error/);
 assert.match(read('guided.js'),/record.at===old\|\|state\(\).capturePending/);
});
test('dev app uses authoritative selection, explicitly persists restored points and retires abandoned runs',()=>{
 const s=read('app.js');
 assert.match(s,/indexed.found=R.selectActive\(indexed.found,active\)/);
 assert.match(s,/saveCalibrationCheckpoint\(\{\.\.\.body.snapshot.guided,stage:savedStage\},draft\.dspEvidence\|\|null,draft\.outputEvidence\|\|null\)/);
 assert.match(s,/retireCalibrationRecovery\(priorUid,'new-calibration',true\)/);
 assert.match(read('home-navigation.js'),/clearHomeDraft\?\.\(\{preserveRecovery:saveRecovery\}\)/);
});

const dspFixture=()=>({version:1,uid:'001122334455',words:Array(64).fill(0),points:[{adc_s:-25000},{adc_s:25000}],fit:{sf:42},hardware:{4:2,28:123,112:44},settings:{count:1,tolerance:.2,pmin:0,pmax:100,limit:30000,temperatureCheck:false,tempTolerance:2,refs:[[50,25]]},records:[{slot:0,pressure:50,temperature:25,actual:24,expected:0,errorBar:.04,statusSync:8}]});
test('DSP proof requires identical UID, NVM, fit, profile, points and references',()=>{
 const saved=dspFixture();assert.deepEqual(R.validateDspEvidence(saved,structuredClone(saved)),saved.records);
 for(const [key,value] of Object.entries({uid:'other',words:Array(64).fill(1),points:[],fit:{sf:43},hardware:{4:3},settings:{...saved.settings,tolerance:.1}}))assert.equal(R.validateDspEvidence(saved,{...saved,[key]:value}),null,key);
});
test('DSP proof rejects stale conversion, saturation, invalid slots and inconsistent errors',()=>{
 for(const change of [{statusSync:0},{statusSync:0x408},{slot:1},{errorBar:0},{actual:30000}]){
  const s=dspFixture();Object.assign(s.records[0],change);assert.equal(R.validateDspEvidence(s,s),null);
 }
});
test('partial DSP proof preserves only accepted slots',()=>{
 const s=dspFixture();s.settings.count=2;s.settings.refs.push([100,25]);assert.equal(R.validateDspEvidence(s,s).length,1);
});
test('guided resume validates DSP proof after guarded fit and opens output only on complete verification',()=>{
 const s=read('guided.js'),p=s.slice(s.indexOf('async function resumeSavedRecovery'),s.indexOf('function goToRecoveryStep'));
 assert.ok(p.indexOf('await runFixedFit')<p.indexOf('await api.restoreRecoveryDsp'));
 assert.match(p,/dsp.complete&&state\(\).calVerified\)\{\s*goto\(7\)/);
});

test('output resume respects explicit alarm skip and never skips an unconfirmed output',()=>{
 assert.equal(R.outputResumeStage({stage:9,outputConfirmed:false,alarmSkipped:true}),7);
 assert.equal(R.outputResumeStage({stage:9,outputConfirmed:true,alarmSkipped:false}),8);
 assert.equal(R.outputResumeStage({stage:9,outputConfirmed:true,alarmSkipped:true}),9);
 assert.equal(R.outputResumeStage({stage:7,outputConfirmed:true,alarmSkipped:true}),7);
});
test('output restoration is a proposal only, rechecks exact target and never programs NVM',()=>{
 const s=read('expert.js'),part=s.slice(s.indexOf('function restoreRecoveryOutputTarget'),s.indexOf('function outputReady'));
 assert.match(part,/CAL.prepareOutputConfig/);assert.match(part,/target.every/);assert.match(part,/timedOneWire===true/);assert.doesNotMatch(part,/maintWrite\(|nvmProgram\(|ramGrant\(/);
 const g=read('guided.js');assert.match(g,/output.stage===9&&output.alarmSkipped/);
});
