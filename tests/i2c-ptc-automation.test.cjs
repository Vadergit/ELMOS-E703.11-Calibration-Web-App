'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
function section(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a+start.length);assert.ok(a>=0&&b>a,start);return s.slice(a,b)}
for(const file of ['app.js','beta-runtime/app.js']){
 const s=read(file);
 const helpers=section(s,' function temperatureAfeTransportReady',' function validateDevTemperatureConfiguration');
 const trigger=section(s,' async function triggerSingleMeasurement(',' async function readADC(');
 const run=new Function('c',`return (async()=>{let commands=0,flags=c.flags??1;const st={iface:'i2c',measurementPeriod:c.period??2,mode:'usb',chip:true,port:{},adapterKind:'bridge',bridgeI2c:true,bridgeGenericRam:true,bridgeUserNvm:true,calTask:!!c.writing,writing:!!c.writing,ramWriteScope:c.scope||null,devTemperatureWrite:c.scope==='dev-temperature'?{30:330}:null,measurementStarts:0};
 const ptcDev=true,demoEnabled=false,i2cNvmSupported=()=>true,bridgeColdStartVerified=()=>!c.noCold,hasCurrentNvmBackup=()=>!c.noBackup,sleep=async()=>{},P={sign16:x=>x};
 const readReg=async a=>{if(a===14)return st.measurementPeriod;if(a===0x36)return flags;if(a===0x2A){if(!c.stale)flags&=~2;return 1000}if(a===0x28){flags&=~4;return 1234}if(a===0x32)return c.noSync?0:4;return 0};
 const i2cWriteCommand=()=> 'start';const exchange=async()=>{commands++;if(!c.noUpdate)flags=7;return ''};
 ${helpers}
 ${trigger}
 let error=null,value=null;try{value=await readFreshDevTemperature(0x28,4)}catch(e){error=e.message}return {commands,error,value};})()`);
 for(const c of [{name:'single',want:1},{name:'paired',flags:7,want:0},{name:'continuous',period:1,flags:7,want:0},{name:'scoped AFE',writing:true,scope:'dev-temperature',want:1},{name:'unrelated write',writing:true,scope:'nvm',want:0,fail:true},{name:'no cold start',noCold:true,want:0,fail:true},{name:'stale ADC event',flags:3,stale:true,want:0,fail:true},{name:'no new conversion',noUpdate:true,want:1,fail:true},{name:'no status sync',noSync:true,want:1,fail:true},{name:'no NVM backup',writing:true,scope:'dev-temperature',noBackup:true,want:0,fail:true},{name:'no idle',flags:0,want:0,fail:true}]){
  test(file+' / '+c.name,async()=>{const result=await run(c);assert.equal(result.commands,c.want);assert.equal(!!result.error,!!c.fail);if(!c.fail)assert.equal(result.value.value,1234)});
 }
}
test('digital calibration percentage range maps to symmetric signed DSP targets',()=>{
 const s=read('auto-calibration.js');
 const f=new Function(section(s,'function digitalDspLimit','function syncDigitalOutput')+';return digitalDspLimit')();
 for(const [x,y] of [[5,29491],[10,26214],[15,22938],[25,16384],[40,6554]])assert.equal(f(x),y);
 for(const x of [0,50,1,49,NaN])assert.throws(()=>f(x));
});
