const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
test('main reconnect banner only offers Smart USB after failed manual attempt in current session',()=>{
 const fn=app.slice(app.indexOf(' let manualSensorReinitFailedSession='),app.indexOf(' const runningOperations=[];'));
 const dom=Object.fromEntries(['sensorReconnectBanner','sensorReconnectButton','sensorReconnectMessage','sensorAutoReconnectStatus','sensorReconnectTroubleshooter'].map(x=>[x,{}]));
 const st={port:{},sessionIndex:1};
 const run=new Function('st','dom',`const $=id=>dom[id],demoEnabled=false,autoReconnectEnabled=true,autoReconnectSuppressed=false,stabilityReconnectHold=false,autoReconnectBusy=false,usbConnectBusy=false,postConnectProfileBusy=false,programmerBusy=false;const confirmedSensorForUi=()=>!!st.chip,activeTransportLabel=()=>'USB',programmerAwaitingFirmware=()=>false,smartBannerSupported=()=>!st.adapterNoReply,recoveryBlocked=()=>false;${fn};return {render:renderSensorReconnect,fail:()=>manualSensorReinitFailedSession=st.sessionIndex,pending:v=>manualSensorReinitPending=v};`)(st,dom);
 const check=hidden=>{run.render();assert.equal(dom.sensorReconnectBanner.hidden||dom.sensorReconnectTroubleshooter.hidden,hidden);};
 check(true);check(true);run.pending(true);check(true);run.fail();check(true);run.pending(false);check(false);
 st.chip=true;check(true);st.chip=false;check(true);run.fail();st.sessionIndex++;check(true);run.fail();st.adapterNoReply=true;check(true);
});
test('only banner click passes explicit manual flag and only failed initialization sets gate',()=>{
 assert.match(app,/sensorReconnectButton'\)\.addEventListener\('click',\(\)=>reinitializeSensorFromBanner\(\)\)/);
 assert.equal((app.match(/manualBannerAttempt:true/g)||[]).length,1);
 assert.match(app,/if\(manualBannerAttempt&&st\.port===port&&st\.sessionIndex===attemptSession[^\n]+\)manualSensorReinitFailedSession=attemptSession/);
});
