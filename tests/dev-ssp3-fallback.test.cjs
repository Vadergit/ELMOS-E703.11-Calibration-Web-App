'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const noReply=()=>({powerRestored:true,stage:'failed',error:'PLC nothing received',failureProbes:Array.from({length:5},()=>({error:'PLC nothing received'}))});
for(const file of ['app.js','beta-runtime/app.js']){
 const src=fs.readFileSync(file,'utf8'),from=src.indexOf(' let devSsp3EarlyRetry=false;'),to=src.indexOf(' // One explicit connection/recovery action',from);
 function scenario({success=0,change={},channel='dev',result=noReply(),next=noReply()}={}){
  const port={},st={port,sessionIndex:4,readerAlive:true,adapterKind:'ssp3',iface:'plc',programmerConfirmed:true,firmware:'02.08.02.04',startupTrials:[],powerCycleResult:result,...change};
  const calls=[];
  const deps={document:{body:{dataset:{appChannel:channel}}},demoEnabled:false,owLabBusy:false,st,$:()=>({checked:true}),P:{plcProbeOrder:a=>[a,a===0x6c?0x7c:0x6c]},h:n=>n.toString(16),logging:()=>{},testSsp3PowerStartup:async(...args)=>{calls.push(args);st.powerCycleResult=next;if(calls.length===success)st.chip=true;}};
  const run=new Function(...Object.keys(deps),src.slice(from,to)+';return devSsp3EarlyCookieFallback;')(...Object.values(deps));
  return {run:()=>run(port,0x6c),st,calls};
 }
 test(file+' stops immediately on success',async()=>{const x=scenario({success:1});assert.equal(await x.run(),true);assert.equal(x.calls.length,1);assert.equal(x.st.psscRamRecovery,true)});
 test(file+' bounded retry uses both known addresses',async()=>{const x=scenario();assert.equal(await x.run(),false);assert.deepEqual(x.calls,[['combined',{khz:100,delay:7},0x6c],['combined',{khz:100,delay:7},0x7c]]);assert.equal(x.st.startupTrials.length,2)});
 test(file+' refuses unsafe or already communicating states',async()=>{for(const change of [{chip:true},{readOnlySensor:'uid'},{programmerConfirmed:false},{iface:'i2c'},{adapterKind:'bridge'},{writing:true},{nvmWorking:true},{calTask:true},{closing:true},{readerAlive:false},{firmware:'unknown'}]){const x=scenario({change});assert.equal(await x.run(),false);assert.equal(x.calls.length,0)}});
 test(file+' requires explicit no-reply and confirmed power restoration',async()=>{for(const result of [{...noReply(),powerRestored:false},{...noReply(),error:'CRC mismatch'},{...noReply(),failureProbes:[{value:0,error:'PLC nothing received'}]}, {...noReply(),failureProbes:[...noReply().failureProbes.slice(0,4),{value:123}]}]){const x=scenario({result});assert.equal(await x.run(),false);assert.equal(x.calls.length,0)}const x=scenario({next:{...noReply(),powerRestored:false}});assert.equal(await x.run(),false);assert.equal(x.calls.length,1)});
 test(file+' stable channel unchanged',async()=>{const x=scenario({channel:'main'});assert.equal(await x.run(),false);assert.equal(x.calls.length,0)});
}
