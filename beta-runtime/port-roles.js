'use strict';
(function(){
 const reserved=new WeakSet();let sensorPort=null;
 window.ELMOS_AUTO_CAL=Object.freeze({
 isEnabled:()=>true,
 isPressurePort:p=>!!p&&reserved.has(p),
 reservePressurePort:p=>{if(!p||p===sensorPort||window.ELMOS_GUIDED_API?.isSensorPort?.(p)||p.readable||p.writable)throw Error('Sensorport oder bereits belegter Port gewählt');reserved.add(p);return p},
 markSensorPort:p=>{if(p&&!reserved.has(p))sensorPort=p},
 sensorPorts:async()=>{const ports=await navigator.serial.getPorts();return ports.filter(p=>p===sensorPort&&!reserved.has(p))}
 });
})();
