/* Supervised automatic calibration adapter for DPI 520 addressed mode. */
(function(root){
'use strict';
class AddressedAuto{
 constructor(io,Core,P){this.io=io;this.core=new Core(io);this.P=P;this.verified=false;this.max=null;this.passiveZeroTolerance=null}
 async probe(){const id=await this.core.identify();const fullScale=this.P.gaugeRange(id);const unit=await this.core.unit();const state=await this.core.controllerState();return {id,fullScale,unit,state,address:this.core.address}}
 async init(max){const info=await this.probe();this.P.checkTarget(max,info.fullScale);const ready=await this.core.init(max,info.fullScale,{probe:info});this.max=max;this.verified=true;return {...info,state:ready.status,initialActual:ready.actual}}
 async confirmOffZero(tol){
  if(!this.verified||!Number.isFinite(tol)||tol<=0)throw Error('DPI nicht freigegeben');
  const state=await this.core.controllerState();
  if(!state.startsWith('REM')||!state.includes('C0I'))return null;
  const bar=await this.core.requirePressure(0,true);
  if(!Number.isFinite(bar)||Math.abs(bar)>Math.min(tol,0.005))return null;
  const confirmed=await this.core.controllerState(0);
  if(!confirmed.startsWith('REM'))throw Error('DPI Remote-Modus nicht bestätigt');
  return {bar,state:confirmed,controllerOff:true,zeroReached:true,ventComplete:false,alreadyOff:true};
 }
 async preparePassiveZero(tol){
  if(!this.verified||!Number.isFinite(tol)||tol<=0)throw Error('DPI Nulldruck nicht freigegeben');
  const state=await this.core.controllerState(0),bar=await this.core.requirePressure(0,true);
  if(!state.startsWith('REM')||Math.abs(bar)>Math.min(tol,0.005))throw Error('DPI Regler-Aus / Nulldruck nicht mehr bestätigt: '+bar+' bar');
  this.passiveZeroTolerance=Math.min(tol,0.005);return {bar,state};
 }
 async setPressure(p){
  this.passiveZeroTolerance=null;
  if(!this.verified||!this.core.verified)throw Error('DPI nicht freigegeben');
  this.P.checkTarget(p,this.max);
  if(Math.abs(p*1000-Math.round(p*1000))>1e-6)throw Error('DPI Sollwertauflösung 1 mbar');
  const state=await this.core.controllerState();if(!state.startsWith('REM'))throw Error('DPI Remote-Modus nicht bestätigt');
  if(state.includes('C1I')&&p>0){await this.core.updateSetpoint(p);return}
  if(state.includes('C1I')&&p===0){
   await this.core.unit();const actual=await this.core.requirePressure(0,true);
   if(actual>this.max||actual< -0.005)throw Error('Ist-Druck ausserhalb Freigabe');
   await this.core.exchange('P=0.000');const got=await this.core.requirePressure(1,true);await this.core.cmd('D0');
   if(Math.abs(got)>0.0005)throw Error('Null-Sollwert nicht bestätigt');await this.core.controllerState(1);return
  }
  await this.core.setpoint(p);await this.core.exchange('C1');await this.core.controllerState(1);
 }
 async read(){
  if(!this.verified)throw Error('DPI nicht freigegeben');
  const actual=await this.core.pressure(0,true);if(!actual.valid)throw Error('DPI Ist-Druck ungültig: '+actual.raw);
  if(this.passiveZeroTolerance!==null){
   const state=await this.core.controllerState(0);
   if(!state.startsWith('REM')||actual.value>this.max+0.005||actual.value< -0.005)throw Error('DPI Nulldruck / Remote-Zustand nicht bestätigt');
   return {bar:actual.value,inLimits:Math.abs(actual.value)<=this.passiveZeroTolerance,flags:actual.flags,state,passiveZero:true};
  }
  const stable=this.P.dpiStatus(await this.core.stability(true)),state=await this.core.controllerState(1);
  if(!state.startsWith('REM'))throw Error('DPI Remote-Modus verloren');
  if(actual.value>this.max+0.005||actual.value< -0.005)throw Error('DPI Ist-Druck ausserhalb Freigabe');
  return {bar:actual.value,inLimits:stable.inLimits,flags:actual.flags,state}
 }
 async vent(timeout=60000,tol=0.002){
  this.passiveZeroTolerance=null;
  if(!this.verified||!this.core.verified)throw Error('DPI nicht freigegeben');
  try{
   const r=await this.core.vent({zeroTolerance:Math.min(tol,0.005),timeoutMs:Math.min(timeout,25000)});
   const state=await this.core.controllerState(0),bar=await this.core.requirePressure(0,true);
   if(!r.zeroReached||Math.abs(bar)>tol)throw Error('DPI Restdruck nach VENT: '+bar);
   return {bar,controllerOff:true,zeroReached:true,ventComplete:false,state};
  }catch(e){if(!this.io.readError)try{await this.core.stop()}catch(stop){this.io.log?.('protective-stop-error',stop.message)}throw e}
 }
 async cleanup(){await this.core.cleanup()}
}
if(typeof module!=='undefined'&&module.exports)module.exports=AddressedAuto;else root.ELMOS_DPI_AUTO=AddressedAuto;
})(typeof window==='undefined'?globalThis:window);