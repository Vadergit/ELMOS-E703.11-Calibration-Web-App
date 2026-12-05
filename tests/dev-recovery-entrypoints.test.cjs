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
 assert.match(s,/saveCalibrationCheckpoint\(\{\.\.\.body.snapshot.guided,stage:savedStage\}\)/);
 assert.match(s,/retireCalibrationRecovery\(priorUid,'new-calibration',true\)/);
 assert.match(read('home-navigation.js'),/clearHomeDraft\?\.\(\{preserveRecovery:saveRecovery\}\)/);
});
