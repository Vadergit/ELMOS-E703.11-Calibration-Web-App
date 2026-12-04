'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
 for(const file of ['app.js','beta-runtime/app.js']){
  const src=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  const start=src.indexOf(' function fastBleNvmAvailable('),end=src.indexOf(' async function nvmScan(',start);
  assert.ok(start>=0&&end>start);
  for(const transport of ['ble','usb']){
   for(const mode of ['ok','bad-uid','short','disconnect','locked-fail','legacy']){
    const port={transport},uid='123456789ABC',st={port,sessionIndex:1,uid:{hex:uid},chip:true,readerAlive:true,iface:'plc',bridgeBoard:'ESP32-C3 SuperMini',ramWriteScope:'nvm',calTask:true,writing:true,nvmWorking:true};
    const caps=mode==='legacy'?[]:['NVM_READ_BLOCK_V1','NVM_READ_BLOCK_USB_V1'],debugTrace={bridgeInfo:{capabilities:caps}},commands=[],seen=[];
    const readReg=()=>{},nvmReadWord=async a=>a/2,debugRead=()=>{};
    const exchange=async cmd=>{
     commands.push(cmd);
     if(cmd==='NVM DISARM')return mode==='locked-fail'?'!DENIED':'# NVM DISARMED';
     const start=Number(cmd.split(' ')[3]);
     // NVM READ BLOCK <start> 8
     if(mode==='disconnect')st.sessionIndex++;
     const words=Array.from({length:mode==='short'?7:8},(_,i)=>(start+i).toString(16).toUpperCase().padStart(4,'0')).join(',');
     return '# NVM READ BLOCK START='+start+' COUNT=8 UID='+(mode==='bad-uid'?'000000000000':uid)+' WORDS='+words;
    };
    const read=new Function('st','debugTrace','readReg','nvmReadWord','debugRead','exchange',src.slice(start,end)+';return readProgramNvmImage;')(st,debugTrace,readReg,nvmReadWord,debugRead,exchange);
    if(transport==='usb'||mode==='ok'||mode==='legacy'){
     assert.deepEqual(await read((i,v)=>seen.push([i,v])),Array.from({length:64},(_,i)=>i));
     assert.equal(seen.length,64);assert.equal(commands.length,transport==='usb'||mode==='legacy'?0:9);
     if(transport==='ble'&&mode==='ok')assert.equal(commands[0],'NVM DISARM');
    }else await assert.rejects(read());
   }
  }
  console.log(file+': USB single-word fallback, BLE complete block read, legacy fallback, invalid UID, incomplete data, disconnect and disarm failure checked');
 }
})().catch(error=>{console.error(error);process.exitCode=1});
