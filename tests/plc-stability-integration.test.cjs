const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync('app.js','utf8'),ui=fs.readFileSync('one-wire-stability.js','utf8'),html=fs.readFileSync('index.html','utf8'),page=fs.readFileSync('one-wire-stability.html','utf8');
test('integrated scripts parse',()=>{new vm.Script(app);new vm.Script(ui);});
test('embedded diagnostic takes existing port, no USB selection or physical reopen',()=>{assert.match(ui,/port=await host\.acquire\(\)/);assert.doesNotMatch(ui,/navigator\.serial|port\.open\(/);assert.match(html,/data-plc-stability/);assert.doesNotMatch(page,/GPIO4|GPIO10/);});
test('lease guards against writing and unconfirmed exit',()=>{const s=app.slice(app.indexOf('async function acquireStabilityPort'),app.indexOf('function openStability'));assert.match(s,/st\.port!==physical/);assert.match(s,/shouldConfirmPageLeave\(st\)/);assert.match(s,/Diagnosebefehl nicht freigegeben/);assert.match(s,/lease\.entered&&!lease\.exit/);assert.match(s,/bridgeColdStart:null/);assert.match(s,/stabilityReconnectHold=true/);assert.doesNotMatch(s,/physical\.close\(|physical\.open\(|requestPort/);});
test('real firmware version from handshake, not truncated adapter name',()=>{assert.match(app,/debugTrace\.versionReply\?\.raw/);assert.match(app,/\$\('liveFirmware'\)\.textContent/);assert.doesNotMatch(app,/\$\('fw'\)\.textContent=st\.firmware\?st\.firmware\.slice/);});

test('activity indicator and timeout handling',()=>{assert.match(page,/activity-spinner/);assert.match(page,/id="phaseElapsed"/);assert.match(ui,/setInterval\(tickActivity,250\)/);assert.match(ui,/clearInterval\(activityTimer\)/);assert.match(ui,/partialResponse:buffer/);assert.match(ui,/exchange\('DIAG END',6000,true\)/);assert.match(ui,/releasePending=true/);assert.doesNotMatch(ui,/navigator\.serial|port\.open\(/);});

test('lost phase terminator: validate complete summary and full dump',()=>{
 const src=ui.slice(ui.indexOf('function completedPhaseSummary('),ui.indexOf('async function phase('));
 const ctx={rows:s=>s.split(/\r?\n/).filter(Boolean)};vm.createContext(ctx);vm.runInContext(src,ctx);
 const raw='# PHASE I50 SAMPLES=212 ELAPSED_MS=10030 GAP_US=-1 STATUS=OK\r\n';
 const summary=ctx.completedPhaseSummary(raw,'DIAG RUN I50');assert.equal(summary.count,212);
 assert.equal(ctx.completedPhaseSummary(raw,'DIAG RUN I100'),null);
 assert.equal(ctx.completedPhaseSummary(raw.slice(0,-5),'DIAG RUN I50'),null);
 const uid='0020018A9778',words=[0x20,0x18a,0x9778],regs=[0x38,0x52,0x50];
 const ids=Array.from({length:6},(_,i)=>({register:regs[i%3],word:words[i%3],result:'CRC_OK'}));
 const list=[...ids,...Array.from({length:200},()=>({register:0x2a,word:123,result:'CRC_OK'})),...ids];
 assert.equal(ctx.verifyRecoveredPhase(summary,list,uid,10000),'PASS');
 assert.throws(()=>ctx.verifyRecoveredPhase(summary,list.slice(1),uid,10000));
 assert.throws(()=>ctx.verifyRecoveredPhase(summary,list,'0020018A9779',10000));
 assert.throws(()=>ctx.verifyRecoveredPhase({...summary,elapsed:9900},list,uid,10000));
 assert.throws(()=>ctx.verifyRecoveredPhase(summary,list.map((s,i)=>i===10?{...s,result:'NO_VALID_FRAME'}:s),uid,10000));
});

test('cold-start diagnostics are opt-in by default',()=>{assert.match(ui,/\$\('cold'\)\.checked=false;/);assert.doesNotMatch(ui,/\$\('cold'\)\.checked=cfg\.coldAllowed/);assert.doesNotMatch(page,/<input[^>]*id="cold"[^>]*\bchecked\b/);});

test('continue after a recorded phase failure only with same UID and standard-gap sample',()=>{
 assert.match(ui,/await fault\(\);[\s\S]*?await continueAfterFailure\(\)/);
 assert.match(ui,/report\.identity\?\.uid===expected/);
 assert.match(ui,/data\[0\]\.result==='CRC_OK'/);
 assert.match(ui,/completed_with_failures/);
 assert.match(app,/lease\.entered=true;lease\.exit=false/);
});
