'use strict';
(function(){
 const key='elmos-bench-port-roles-v2',reserved=new WeakSet();let sensorPort=null,dpi=null;
 let saved={};try{saved=JSON.parse(localStorage.getItem(key)||'{}')||{}}catch(_){}
 const persist=()=>{try{localStorage.setItem(key,JSON.stringify(saved))}catch(_){}};
 const fingerprint=p=>{const x=p?.getInfo?.()||{};return Number.isInteger(x.usbVendorId)&&Number.isInteger(x.usbProductId)?x.usbVendorId+':'+x.usbProductId:null};
 const match=(ports,role)=>{
  const own=saved[role]?.fingerprint,other=saved[role==='sensor'?'dpi':'sensor']?.fingerprint;
  if(!own||own===other)return null;
  const candidates=ports.filter(p=>fingerprint(p)===own);
  return candidates.length===1?candidates[0]:null;
 };
 const dpiCopy=()=>dpi?{port:dpi.port,settings:{...dpi.settings},identity:dpi.identity||null}:null;
 window.ELMOS_AUTO_CAL=Object.freeze({
 isEnabled:()=>true,
 rememberedDpi:dpiCopy,
 restoreDpi:async()=>{
  if(!navigator.serial)return null;
  const ports=await navigator.serial.getPorts();
  if(dpi&&ports.includes(dpi.port))return dpiCopy();
  dpi=null;const p=match(ports,'dpi');
  if(!p||p===sensorPort||window.ELMOS_GUIDED_API?.isSensorPort?.(p)||p.readable||p.writable)return null;
  reserved.add(p);dpi={port:p,settings:{...saved.dpi.settings},identity:saved.dpi.identity||null};return dpiCopy();
 },
 rememberDpi:(port,settings,identity=null)=>{
  if(!reserved.has(port)||port===sensorPort)throw Error('DPI-Port nicht reserviert');
  const id=identity||(dpi?.port===port?dpi.identity:null)||(fingerprint(port)===saved.dpi?.fingerprint?saved.dpi.identity:null);
  dpi={port,settings:{...settings},identity:id};
  saved.dpi={fingerprint:fingerprint(port),settings:{...settings},identity:id};persist();
 },
 forgetDpi:port=>{if(!port||dpi?.port===port){dpi=null;delete saved.dpi;persist()}},
 isPressurePort:p=>!!p&&(reserved.has(p)||p===dpi?.port||!!(!dpi&&saved.dpi?.fingerprint&&saved.dpi.fingerprint!==saved.sensor?.fingerprint&&fingerprint(p)===saved.dpi.fingerprint)),
 reservePressurePort:p=>{if(!p||p===sensorPort||window.ELMOS_GUIDED_API?.isSensorPort?.(p)||p.readable||p.writable)throw Error('Sensorport oder bereits belegter Port gewählt');reserved.add(p);return p},
 markSensorPort:p=>{if(p&&!reserved.has(p)&&p.transport!=='ble'){sensorPort=p;saved.sensor={fingerprint:fingerprint(p)};persist()}},
 sensorPorts:async()=>{const ports=await navigator.serial.getPorts();if(sensorPort&&ports.includes(sensorPort)&&!reserved.has(sensorPort))return [sensorPort];const p=match(ports,'sensor');return p&&!reserved.has(p)&&p!==dpi?.port?[p]:[]},
 roleStatus:()=>({sensorRemembered:!!saved.sensor,dpiRemembered:!!saved.dpi,ambiguous:!!saved.sensor?.fingerprint&&saved.sensor.fingerprint===saved.dpi?.fingerprint})
 });
})();
