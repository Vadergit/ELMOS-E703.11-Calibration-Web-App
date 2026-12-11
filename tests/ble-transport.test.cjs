'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','ble-transport.js'),'utf8');
class Emitter {
 constructor(){this.events=new Map();}
 addEventListener(k,f){this.events.set(k,f);}
 removeEventListener(k,f){if(this.events.get(k)===f)this.events.delete(k);}
 emit(k,e={}){this.events.get(k)?.(e);}
}
async function fixture(mode){
 const tx=new Emitter(),device=new Emitter(),writes=[];
 tx.startNotifications=async()=>{};
 const notify=s=>{const b=new TextEncoder().encode(s);tx.emit('characteristicvaluechanged',{target:{value:new DataView(b.buffer)}})};
 const rx={writeValueWithResponse:async b=>{
  writes.push(new TextDecoder().decode(b));
  if(writes.length===1){
   if(mode==='disconnect'){device.gatt.disconnect();return;}
   if(mode==='oversize'){notify('X'.repeat(4097));return;}
   notify('# BLE CLA');notify('IMED\r\n:\r\n');
  }
 }};
 const service={getCharacteristic:async id=>id.includes('0002-')?rx:tx};
 device.gatt={connected:false,connect:async()=>{device.gatt.connected=true;return{getPrimaryService:async()=>service}},disconnect:()=>{device.gatt.connected=false;device.emit('gattserverdisconnected')}};
 const context={navigator:{bluetooth:{requestDevice:async()=>device}},isSecureContext:true,TextEncoder,TextDecoder,Uint8Array,ReadableStream,WritableStream,setTimeout,clearTimeout};
 vm.runInNewContext(source,context);
 return {port:await context.ELMOS_BLE.choose(),device,notify,writes};
}
test('split BLE claim and normal command framing',async()=>{const f=await fixture('ok');await f.port.open();const w=f.port.writable.getWriter();await w.write(new TextEncoder().encode('A'.repeat(45)));w.releaseLock();assert.deepEqual(f.writes,['BLE CLAIM\r','A'.repeat(20),'A'.repeat(20),'A'.repeat(5)]);const r=f.port.readable.getReader();f.notify('# PONG\r\n:\r\n');assert.equal(new TextDecoder().decode((await r.read()).value),'# PONG\r\n:\r\n');r.releaseLock();await f.port.close();});
test('BLE link loss rejects pending claim without waiting for timeout', {timeout:1000},async()=>{const f=await fixture('disconnect');await assert.rejects(f.port.open(),/Verbindungsaufbau getrennt/);assert.equal(f.device.gatt.connected,false);});
test('oversized handshake fails closed', {timeout:1000},async()=>{const f=await fixture('oversize');await assert.rejects(f.port.open(),/Antwort zu lang/);assert.equal(f.device.gatt.connected,false);});
