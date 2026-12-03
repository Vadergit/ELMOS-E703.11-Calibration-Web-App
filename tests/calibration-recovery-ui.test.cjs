'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
test('Recovery save occurs before archive finalise and draft cleanup',()=>{
 const s=read('home-navigation.js'),part=s.slice(s.indexOf('async function abortAndGoHome'),s.indexOf('function requestDialogHome'));
 assert.ok(part.indexOf('await api().saveRecoverySnapshot')<part.indexOf("await archive().finalise"));
 assert.ok(part.indexOf('await api().saveRecoverySnapshot')<part.indexOf('await api()?.clearHomeDraft'));
});
test('Recovery search precedes destructive new calibration preparation',()=>{
 const s=read('guided.js'),part=s.slice(s.indexOf('async function next('),s.indexOf('async function returnToTasks'));
 assert.ok(part.indexOf('await offerCalibrationRecovery()')<part.indexOf('prepareNewCalibration('));
});
test('UI has modal, three decisions and compact wrapping styles',()=>{
 const s=read('index.html');
 for(const id of ['guidedHomeSave','guidedRecoveryOffer','guidedRecoveryUid','guidedRecoveryDate','guidedRecoveryProgress','guidedRecoveryResume'])assert.match(s,new RegExp('id="'+id+'"'));
 assert.match(s,/overflow-wrap:anywhere/);
 assert.match(s,/id="guidedRecoveryStatus"[^>]*role="status"/);
 assert.match(s,/type="button" id="guidedRecoveryResume"/);
});
test('Recovery path checks current NVM and measurement profile before restoring points',()=>{
 const s=read('app.js'),part=s.slice(s.indexOf('async function restoreRecoveryPoints'),s.indexOf('window.ELMOS_GUIDED_API=Object.freeze'));
 assert.ok(part.indexOf('CAL.sameNvmImage')<part.indexOf('st.calpoints=structuredClone'));
 assert.ok(part.indexOf('CAL.checkpointMatches')<part.indexOf('st.calpoints=structuredClone'));
 assert.doesNotMatch(part,/maintWrite\(|nvmProgram\(/);
});

test('empty recovery is routed to AFE instead of bypassing checks',()=>{const s=read('guided.js');assert.match(s,/restored==='plan-only'/);assert.match(s,/goto\(target\);msg\(target===3/);assert.match(read('app.js'),/if\(!draft\.points\.length\)/);});

test('Recovery uses explicit click handler and keeps errors visible',()=>{const s=read('guided.js');assert.match(s,/resume\.addEventListener\('click',attempt\)/);assert.match(s,/report\('Wiederaufnahme nicht möglich:/);assert.match(s,/R\.sameValue\(bySlot\(checked\.points\),bySlot\(p\.points\)\)/);});

test('both runtimes use guarded frontend recovery before restoring measurement points',()=>{for(const path of ['app.js','beta-runtime/app.js']){const s=read(path),part=s.slice(s.indexOf('async function restoreRecoveryPoints'),s.indexOf('window.ELMOS_GUIDED_API=Object.freeze'));assert.ok(part.indexOf('CAL.sameNvmImage')<part.indexOf('await restoreRecoveryFrontEnd'));assert.ok(part.indexOf('await restoreRecoveryFrontEnd')<part.indexOf('st.calpoints=structuredClone'));assert.match(part,/nextStep='afe-restored'/);}});
