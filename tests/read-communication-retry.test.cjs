'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
for(const path of ['app.js','beta-runtime/app.js']){
 const code=fs.readFileSync(path,'utf8');
 const policy=code.slice(code.indexOf(' // BEGIN ordinary read retry policy'),code.indexOf(' // END ordinary read retry policy'));
 const p=code.slice(code.indexOf('const PROTOCOL ='),code.indexOf('})();',code.indexOf('const PROTOCOL ='))+5);
 const {readRetryValidator,runReadRetry,P}=new Function(p+'\n'+policy+'\nreturn {readRetryValidator,runReadRetry,P:PROTOCOL}')();
 const args=extra=>({validate:()=>{},current:()=>true,delay:async ms=>assert.equal(ms,50),onRetry:()=>{},onInvalid:()=>{},onFenceFailure:()=>{},...extra});
 test(path+' allowlist excludes writes, start, ARM and AFES',()=>{
  for(const cmd of [P.plcWrite(0x70,1),P.i2cWrite(0x70,1),P.spiWrite(0x70,1),'NVM ARM','NVM DISARM','PLC START','PLC ACCESS','AFES 6D','NVM READ BLOCK 64 8'])assert.equal(readRetryValidator(cmd,P),null,cmd);
  for(const cmd of [P.plcRead(2),P.i2cRead(2),P.spiRead(2),'I2C READ 02','RAMR 6D 0204','NVM READ BLOCK 0 8'])assert.equal(typeof readRetryValidator(cmd,P),'function',cmd);
 });
 test(path+' timeout fence precedes retry; successful second reply continues',async()=>{
  const seq=[];let i=0;
  const result=await runReadRetry(args({attempt:async()=>{seq.push('read');if(!i++)throw Error('ESP32 antwortet nicht auf PLC');return 'valid';},fence:async()=>seq.push('fence'),onRetry:()=>seq.push('retry')}));
  assert.equal(result,'valid');assert.deepEqual(seq,['read','fence','retry','read']);
 });
 test(path+' invalid response and CRC/no-frame bounded to three attempts',async()=>{
  let n=0,invalid=0;await assert.rejects(runReadRetry(args({attempt:async()=>{n++;return 'bad';},validate:()=>{throw Error('CRC');},onInvalid:()=>invalid++})),/CRC/);assert.equal(n,3);assert.equal(invalid,3);
  n=0;await assert.rejects(runReadRetry(args({attempt:async()=>{n++;throw Object.assign(Error('no frame'),{adapterReply:'!BRIDGE PLC_NO_VALID_FRAME\r\n:\r\n'});}})),/no frame/);assert.equal(n,3);
 });
 test(path+' failed fence and changed session never retry',async()=>{
  let n=0,blocked=0;await assert.rejects(runReadRetry(args({attempt:async()=>{n++;throw Error('ESP32 antwortet nicht auf PLC');},fence:async()=>{throw Error('no fence');},onFenceFailure:()=>blocked++})),/no fence/);assert.equal(n,1);assert.equal(blocked,1);
  let current=true;n=0;await assert.rejects(runReadRetry(args({current:()=>current,attempt:async()=>{n++;current=false;return 'late';}})),/geändert/);assert.equal(n,1);
  n=0;await assert.rejects(runReadRetry(args({attempt:async()=>{n++;throw Error('SSP3 antwortet nicht auf PLC');}})),/antwortet nicht/);assert.equal(n,1);
 });
 test(path+' validates addressed CRC and rejects malformed blocks',()=>{
  const validate=readRetryValidator(P.plcRead(2),P),crc=P.crc8PLC([2,P.crc4([0x6d,2,0],20),2,0x12,0x34]);
  validate('12 34 '+P.hx(crc)+'\r\n:\r\n');assert.throws(()=>validate('12 35 '+P.hx(crc)+'\r\n:\r\n'),/CRC8/);
  assert.throws(()=>readRetryValidator('RAMR 6D 0204',P)('# RAMR 02000100\r\n:\r\n'),/unvollständig/);
  assert.throws(()=>readRetryValidator('NVM READ BLOCK 0 8',P)('# NVM READ BLOCK START=0 COUNT=8 UID=001122334455 WORDS=0001\r\n:\r\n'),/ungültig/);
 });
}
