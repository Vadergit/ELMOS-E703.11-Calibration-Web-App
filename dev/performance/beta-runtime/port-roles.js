'use strict';
(function(){
 const reserved=new WeakSet();let sensorPort=null,dpi=null;
 window.ELMOS_AUTO_CAL=Object.freeze({
 isEnabled:()=>true,
 rememberedDpi:()=>dpi?{port:dpi.port,settings:{...dpi.settings}}:null,
 rememberDpi:(port,settings)=>{if(!reserved.has(port)||port===sensorPort)throw Error('DPI-Port nicht reserviert');dpi={port,settings:{...settings}}},
 forgetDpi:port=>{if(!port||dpi?.port===port)dpi=null},
 isPressurePort:p=>!!p&&reserved.has(p),
 reservePressurePort:p=>{if(!p||p===sensorPort||window.ELMOS_GUIDED_API?.isSensorPort?.(p)||p.readable||p.writable)throw Error('Sensorport oder bereits belegter Port gewählt');reserved.add(p);return p},
 markSensorPort:p=>{if(p&&!reserved.has(p))sensorPort=p},
 sensorPorts:async()=>{const ports=await navigator.serial.getPorts();return ports.filter(p=>p===sensorPort&&!reserved.has(p))}
 });
})();
