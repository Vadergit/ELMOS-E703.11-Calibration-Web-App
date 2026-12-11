'use strict';
(function(root){
const SERVICE='6e400001-b5a3-f393-e0a9-e50e24dcca9e',RX='6e400002-b5a3-f393-e0a9-e50e24dcca9e',TX='6e400003-b5a3-f393-e0a9-e50e24dcca9e';
class BlePort{
 constructor(device){this.device=device;this.transport='ble';this.readable=null;this.writable=null;this.claimReject=null;this.lost=this.lost.bind(this);}
 getInfo(){return {transport:'ble',name:this.device.name};}
 lost(){this.claimReject?.(new Error('Bluetooth während Verbindungsaufbau getrennt'));this.device.removeEventListener('gattserverdisconnected',this.lost);this.tx?.removeEventListener('characteristicvaluechanged',this.receive);this.rx=null;try{this.controller?.error(new Error('Bluetooth getrennt – Sensorzustand erneut prüfen'));}catch{}this.controller=null;}
 async open(){
  try{
   const server=await this.device.gatt.connect(),service=await server.getPrimaryService(SERVICE);
   this.rx=await service.getCharacteristic(RX);this.tx=await service.getCharacteristic(TX);
   let handshake='',resolve,reject,timer;
   const claim=new Promise((r,j)=>{resolve=r;reject=j;timer=setTimeout(()=>j(Error('BLE CLAIM: keine Antwort')),15000);});this.claimReject=reject;claim.catch(()=>{});
   this.receive=e=>{const v=e.target.value,bytes=new Uint8Array(v.buffer,v.byteOffset,v.byteLength).slice();
    if(this.controller){try{this.controller.enqueue(bytes);}catch{}return;}
    handshake+=new TextDecoder().decode(bytes);if(handshake.length>4096){reject(Error('BLE CLAIM: Antwort zu lang'));return;}if(/(?:^|[\r\n]):\r?\n$/.test(handshake)){
     if(handshake.includes('# BLE CLAIMED'))resolve();else reject(Error(handshake.trim()));
    }
   };
   this.tx.addEventListener('characteristicvaluechanged',this.receive);
   this.device.addEventListener('gattserverdisconnected',this.lost);
   try{await this.tx.startNotifications();await this.send(new TextEncoder().encode('BLE CLAIM\r'));await claim;}finally{clearTimeout(timer);this.claimReject=null;}
   this.readable=new ReadableStream({start:c=>{this.controller=c;},cancel:()=>{this.controller=null;}});
   this.writable=new WritableStream({write:bytes=>this.send(bytes)});
  }catch(e){await this.close();throw e;}
 }
 async send(bytes){
  if(!this.rx||!this.device.gatt.connected)throw Error('Bluetooth nicht verbunden');
  for(let i=0;i<bytes.length;i+=20){if(!this.rx||!this.device.gatt.connected)throw Error('Bluetooth während Übertragung getrennt');await this.rx.writeValueWithResponse(bytes.slice(i,i+20));}
 }
 async close(){
  this.claimReject?.(new Error('Bluetooth-Verbindungsaufbau beendet'));
  this.tx?.removeEventListener('characteristicvaluechanged',this.receive);
  this.device.removeEventListener('gattserverdisconnected',this.lost);
  try{this.controller?.close();}catch{}this.controller=null;
  if(this.device.gatt.connected)this.device.gatt.disconnect();
  this.rx=null;this.tx=null;this.readable=null;this.writable=null;
 }
}
root.ELMOS_BLE={available:()=>!!(root.isSecureContext&&navigator.bluetooth?.requestDevice),known:async id=>{if(!id||!navigator.bluetooth?.getDevices)return null;const devices=await navigator.bluetooth.getDevices();const device=devices.find(d=>d.id===id);return device?new BlePort(device):null;},choose:async({scanAll=false}={})=>new BlePort(await navigator.bluetooth.requestDevice(scanAll?{acceptAllDevices:true,optionalServices:[SERVICE]}:{filters:[{services:[SERVICE]},{namePrefix:'ELMOS-ESP32-'},{namePrefix:'ESP32_Elmos_'}],optionalServices:[SERVICE]})),BlePort};
})(typeof window!=='undefined'?window:globalThis);
