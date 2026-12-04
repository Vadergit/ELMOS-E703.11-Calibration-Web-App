'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
require('../ble-transport.js');
const {BlePort}=globalThis.ELMOS_BLE;
class Device extends EventTarget{
 constructor(){
  super();this.writes=[];this.tx=new EventTarget();
  this.tx.startNotifications=async()=>{};
  this.rx={writeValueWithResponse:async b=>{
   this.writes.push(Array.from(b));if(new TextDecoder().decode(b)==='BLE CLAIM\r'){this.push('# BLE ');this.push('CLAIMED\r\n:\r\n');}
  }};
  this.gatt={connected:false,connect:async()=>{this.gatt.connected=true;return {getPrimaryService:async()=>({getCharacteristic:async id=>id.startsWith('6e400002')?this.rx:this.tx})}},disconnect:()=>{this.gatt.connected=false;this.dispatchEvent(new Event('gattserverdisconnected'));}};
 }
 push(s){const a=new TextEncoder().encode(s);this.tx.value=new DataView(a.buffer);this.tx.dispatchEvent(new Event('characteristicvaluechanged'));}
}
test('BLE claims before use, fragments writes, forwards response, releases on close',async()=>{
 const d=new Device(),p=new BlePort(d);await p.open();assert.equal(p.getInfo().transport,'ble');
 const w=p.writable.getWriter();await w.write(new Uint8Array(43).fill(65));w.releaseLock();assert.deepEqual(d.writes.map(b=>b.length),[10,20,20,3]);
 const r=p.readable.getReader();d.push('TEST\r\n');assert.equal(new TextDecoder().decode((await r.read()).value),'TEST\r\n');r.releaseLock();await p.close();assert.equal(d.gatt.connected,false);
});
test('BLE physical disconnect rejects reads without silently replaying',async()=>{
 const d=new Device(),p=new BlePort(d);await p.open();const r=p.readable.getReader();d.gatt.disconnect();await assert.rejects(r.read(),/Bluetooth getrennt/);r.releaseLock();await p.close();
});
