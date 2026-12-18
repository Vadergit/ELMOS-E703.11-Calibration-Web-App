'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const g=read('guided.js'),e=read('expert.js'),css=read('guided.css');
function harness(overrides={},task='calibration',saveCheckpoint=()=>true){
 const state=()=>({chip:true,calVerified:true,connectionBusy:false,outputScalingRequired:false,calibrationOutputConfirmed:true,...overrides});
 const fields={gwUseAlarms:{checked:true},gwAlarmConfigArea:{hidden:false}};let skipped=0,dest=null,warning='';const checkpoints=[];
 const code=g.slice(g.indexOf(' function continueFromOutput('),g.indexOf(' async function next(seriesSettings'));
 const run=new Function('mode','stage','connectionOpen','nextSensorPending','fixedFitBusy','state','task','$','window','goto','msg','recoveryState',code+';return continueFromOutput;')(true,7,false,null,false,state,task,id=>fields[id],{ELMOS_GUIDED_API:{skipAlarms:()=>skipped++,saveGuidedProgress:payload=>{checkpoints.push(payload);return saveCheckpoint(payload)}}},n=>dest=n,m=>warning=m,()=>({stage:7,plan:{points:[{slot:0},{slot:1}]},useAlarms:fields.gwUseAlarms.checked}));
 return {run,result:()=>({dest,skipped,warning,checked:fields.gwUseAlarms.checked,checkpoints})};
}
test('normal continuation and optional skip use identical output validation',()=>{for(const skip of [false,true]){const h=harness();assert.equal(h.run(skip),true);assert.equal(h.result().dest,skip?9:8);assert.equal(h.result().skipped,skip?1:0);assert.deepEqual(h.result().checkpoints,[{stage:skip?9:8,plan:{points:[{slot:0},{slot:1}]},useAlarms:!skip}]);}});
test('calibration cannot advance when recovery checkpoint is not saved',()=>{for(const skip of [false,true])for(const save of [()=>false,()=>{throw Error('Archiv nicht verfügbar')}]){const h=harness({},'calibration',save);assert.equal(h.run(skip),false);assert.equal(h.result().dest,null);assert.equal(h.result().checkpoints.length,1);assert.match(h.result().warning,/Zwischenstand nicht gespeichert|Archiv nicht verfügbar/);}});
for(const flags of [{chip:false},{connectionBusy:true},{calVerified:false},{outputScalingRequired:true},{calibrationOutputConfirmed:false}])test('both paths block '+JSON.stringify(flags),()=>{for(const skip of [false,true]){const h=harness(flags);assert.equal(h.run(skip),false);assert.equal(h.result().dest,null);assert.equal(h.result().skipped,0);assert.deepEqual(h.result().checkpoints,[]);}});
test('standalone output can skip alarms only with a verified output-only plan',()=>{for(const skip of [false,true]){const blocked=harness({outputReady:false},'output');assert.equal(blocked.run(skip),false);assert.equal(blocked.result().dest,null);assert.equal(blocked.result().skipped,0);const h=harness({calVerified:false,calibrationOutputConfirmed:false,outputReady:true},'output');assert.equal(h.run(skip),true);assert.equal(h.result().dest,skip?9:8);assert.equal(h.result().skipped,skip?1:0);assert.deepEqual(h.result().checkpoints,[]);const busy=harness({outputReady:true,nvmBusy:true},'output');assert.equal(busy.run(skip),false);}});
test('simple analogue hides only redundant scaling action and uses existing calculation',()=>{assert.match(g,/const simpleAnalog=\(calibration\|\|task==='output'\)&&!\$\('expertMode'\).checked&&\['1','2','3'\]/);assert.match(e,/automatic=!\$\('expertMode'\).checked\|\|!manualScaling/);assert.match(e,/if\(automatic&&isAnalog\(mode\)\)calculateAnalogScaling\(\)/);assert.match(e,/else if\(automatic&&\['4','5'\].includes\(mode\)\)calculateDigitalScaling\(\)/);assert.match(css,/#gwPage7\.gw-output-auto-analog #expertOutputPreset/);assert.doesNotMatch(css,/#gwPage7\.gw-output-calibration #gwOutputSkipAlarm/);});

test('standalone output requires automatic verified NVM read before entering form',()=>{
 const app=read('app.js');
 assert.match(app,/prepareStandaloneOutput:async\(\)=>\{[\s\S]*?await nvmScan\(\{expertRead:true\}\)\|\|!hasCurrentNvmBackup\(\)/);
 assert.match(g,/await window\.ELMOS_GUIDED_API\.prepareStandaloneOutput\(\);[\s\S]*?archive\?\.begin\('output'\)[\s\S]*?!current\.currentNvmBackup[\s\S]*?if\(task==='output'\)\{goto\(7\)/);
 assert.match(g,/gw-output-no-reread',\(calibration\|\|task==='output'\)&&s\.currentNvmBackup/);
});

function taskStartHarness(task,prepareFolder,currentUid='sensor',autoPresentation=false){
 const events=[];
 let uid='sensor';
 const archive={
  prepareCalibrationFolder:async()=>{events.push('folder');await prepareFolder();uid=currentUid},
  begin:async type=>{events.push('archive:'+type)},
  ensureCalibration:async()=>{events.push('archive:calibration')}
 };
 const api={
  prepareNewCalibration:async()=>{events.push('restart')},
  prepareStandaloneOutput:async()=>{events.push('nvm')}
 };
 const code=g.slice(g.indexOf(' async function next(seriesSettings'),g.indexOf(' async function returnToTasks('));
 const run=new Function('stage','task','fixedFitBusy','window','state','msg','offerCalibrationRecovery','showStartRecovery','goto','preparationPhase','startWaitCancelled','autoPresentation',code+';return next;')(
  0,task,false,{ELMOS_ARCHIVE:archive,ELMOS_GUIDED_API:api},()=>({chip:true,uid,currentNvmBackup:true}),
  (message,kind)=>{if(kind==='error')events.push(message)},async()=>false,()=>{},step=>{events.push('step:'+step)},()=>{},false,autoPresentation
 );
 return {events,run};
}

test('guided output and calibration obtain archive access before sensor operations',async()=>{
 for(const [task,expected] of [
  ['output',['folder','nvm','archive:output','step:7']],
  ['calibration',['folder','restart','archive:calibration','step:1']]
 ]){
  let allowFolder;
  const start=taskStartHarness(task,()=>new Promise(resolve=>{allowFolder=resolve}));
  const running=start.run();
  assert.deepEqual(start.events,['folder']);
  allowFolder();
  await running;
  assert.deepEqual(start.events,expected);
 }
});

test('cancelled archive access and sensor changes stop guided startup before touching the sensor',async()=>{
 for(const task of ['calibration','output']){
  const denied=taskStartHarness(task,async()=>{throw Error('Ordnerfreigabe abgebrochen')});
  await denied.run();
  assert.deepEqual(denied.events,['folder','Ordnerfreigabe abgebrochen']);
  const other=taskStartHarness(task,async()=>{},'other-sensor');
  await other.run();
  assert.equal(other.events.length,2);
  assert.match(other.events[1],/Sensorverbindung hat sich geändert/);
 }
});

test('manual task start never accesses archive or sensor during automatic presentation',async()=>{for(const task of ['calibration','output']){const h=taskStartHarness(task,async()=>{throw Error('unexpected folder access')},'sensor',true);await h.run();assert.deepEqual(h.events,[]);}});
