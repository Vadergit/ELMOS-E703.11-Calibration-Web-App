'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
const app=read('app.js'),fw=read('firmware/esp32c3_combined_v030/esp32c3_combined_v030.ino');
const source=app.slice(app.indexOf(' function verifiedBlankCalibrationStart(){'),app.indexOf(' function verifiedBlankRamStart(){'));
test('blank first calibration requires all independent checks',()=>{
 const words=Array(64).fill(0);words[16]=0x1214;
 const state={bridgeColdStart:{blank:true},sensorPowerEnabled:true,bridgeBoard:'ESP32-C3 SuperMini',iface:'plc',bridgeGenericRam:true,bridgeUserNvm:true,bridgeOutputNvm:true,coldStartAfeRestored:true,psscRamRecovery:false,nvmBackup:words};
 const valid=(st,checks=[])=>new Function('st','bridgeColdStartVerified','bridgeV2BlankStartVerified','hasCurrentNvmBackup','CAL',source+';return !!verifiedBlankCalibrationStart()')(st,()=>!checks.includes(0),()=>!checks.includes(1),()=>!checks.includes(2),{uncalibratedAfeBlank:()=>!checks.includes(3),oneWireStartupStatus:()=>({ok:!checks.includes(4)}),aodoPinBlocked:()=>!checks.includes(5)});
 assert.equal(valid(state),true);
 for(let i=0;i<6;i++)assert.equal(valid(state,[i]),false);
 for(const [key,value] of Object.entries({bridgeColdStart:null,sensorPowerEnabled:false,bridgeBoard:'other',iface:'i2c',bridgeGenericRam:false,bridgeUserNvm:false,bridgeOutputNvm:false,coldStartAfeRestored:false,psscRamRecovery:true}))assert.equal(valid({...state,[key]:value}),false,key);
});
test('blank verification independently checks all NVM words and never arms write session',()=>{
 const fn=fw.slice(fw.indexOf('static bool confirmBlankColdStart(){'),fw.indexOf('static const char *labPromoteColdStart();'));
 assert.match(fn,/if\(!blankStartPending\)return false/);
 assert.match(fn,/for\(unsigned i=0;i<64;\+\+i\)if\(!readOriginalNvmWord/);
 assert.match(fn,/blankNvmCrc\(words,63\*16/);
 assert.match(fn,/blankNvmCrc\(words,15\*16\+8/);
 assert.doesNotMatch(fn,/\barmNvmSession\s*\(/);
 assert.ok(fn.indexOf('coldStartVerified=true')>fn.indexOf('readActiveUid(again)'));
});
