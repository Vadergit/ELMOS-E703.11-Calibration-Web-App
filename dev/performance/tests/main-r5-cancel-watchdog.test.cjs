'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
const html=read('recovery.html'),app=read('app.js');
const watchdog=html.slice(html.indexOf('function checkSearchWatchdog('),html.indexOf('function finishWithoutWrite('));
function fixture(extra={}){
 const s={Date,phase:'search',port:{},writeSent:false,unsafe:false,cancelRequestedAt:0,cancelReason:'timeout',cancelTimedOut:false,reason:'',lines:[],lastLineAt:1000,phaseAt:1000,actions:[],...extra};
 s.setStatus=()=>{};s.summary=()=>{};s.sync=()=>{};
 s.snapshotVerified=()=>false;s.cancelSearch=msg=>s.actions.push(msg);
 vm.createContext(s);vm.runInContext(watchdog,s);return s;
}
test('30 s without complete line cancels even if partial USB bytes arrive',()=>{
 const s=fixture({lastRxAt:30999});s.checkSearchWatchdog(30999);assert.equal(s.actions.length,0);
 s.checkSearchWatchdog(31000);assert.equal(s.actions.length,1);assert.match(s.actions[0],/30 s/);
});
test('Jurg trial 46: missing END becomes a blocked state after 15 s, no repeated abort',()=>{
 const s=fixture({trial:46,cancelRequestedAt:31000});s.checkSearchWatchdog(45999);assert.equal(s.phase,'search');
 s.checkSearchWatchdog(46000);assert.equal(s.phase,'blocked');assert.equal(s.cancelTimedOut,true);
 assert.equal(s.lines[0].line,'HOST_CANCEL_UNCONFIRMED');assert.equal(s.writeSent,false);
 s.checkSearchWatchdog(60000);assert.equal(s.lines.length,1);assert.equal(s.actions.length,0);
});
test('watchdog never acts after write, without a port or during review',()=>{
 for(const extra of [{writeSent:true},{unsafe:true},{port:null},{phase:'review'},{phase:'repair'}]){
  const s=fixture({...extra,cancelRequestedAt:31000});s.checkSearchWatchdog(60000);
  assert.equal(s.lines.length,0);assert.equal(s.actions.length,0);
 }
});
test('late END cannot restart repair, and host lease blocks further commands',()=>{
 const blocked=html.slice(html.indexOf("if(phase==='blocked'){",html.indexOf('function onLine')),html.indexOf("if(phase==='search'){",html.indexOf('function onLine')));
 assert.match(blocked,/finishWithoutWrite/);assert.doesNotMatch(blocked,/beginReadOnlyPlan|REPAIR PLAN|issue\('REPAIR/);
 assert.match(app,/lease\.cancelSent&&command!=='RECOVERY EXIT'/);
 assert.match(app,/lease\.cancelSent&&command==='RECOVERY EXIT'&&!lease\.searchEnd/);
});
test('both firmware versions and cancellation evidence are exported',()=>{
 for(const name of ['recoveryVersion:firmware','adapterVersion','adapterVersionRaw','confirmedExit','cancelRequestedAt','cancelTimedOut'])assert.ok(html.slice(html.indexOf("$('download').onclick")).includes(name));
 assert.match(app,/adapterVersionRaw=debugTrace\.versionReply\?\.raw/);
});
