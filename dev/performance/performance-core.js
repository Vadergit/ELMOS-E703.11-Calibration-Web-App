'use strict';
(function(root){
 const SAFE=new Set([0,2,4,6,8,10,12,14,16,20,22,24,26,28,30,0x6A,...Array.from({length:32},(_,i)=>0x6C+i*2)]);
 const readOnly=cmd=>/^(?:PLC\s+[0-9A-F]{8}\.|RAMR\s+[0-9A-F]+\s+[0-9A-F]+|AFES\s+[0-9A-F]+|I2C READ\s+[0-9A-F]+|\.VERSION|BRIDGE_INFO|BRIDGE_PING|NVM DISARM)$/i.test(String(cmd));
 function create({now=()=>Date.now(),ttl=5000}={}){
  let identity=null,epoch=0;const map=new Map();
  const stats={commands:0,failed:0,commandMs:0,queueMs:0,ramWords:0,ramHits:0,nvmWords:0,nvmReads:0,nvmReuse:0,nvmSavedWords:0,ramBatches:0,afeBatches:0,nvmBlocks:0,connectMs:null,nvmMs:null,liveMs:null};
  function bind(ctx){if(!ctx?.port||!ctx.uid||!ctx.token||ctx.valid!==true){identity=null;map.clear();return false;}
   if(!identity||identity.port!==ctx.port||identity.uid!==ctx.uid||identity.session!==ctx.session||identity.token!==ctx.token){identity={...ctx};map.clear();epoch++;}return true;}
  function invalidate(){map.clear();epoch++;}
  function command(cmd){if(!readOnly(cmd))invalidate();}
  function record(ctx,a,v){if(!bind(ctx)||!SAFE.has(a)||!Number.isInteger(v)||v<0||v>65535)return;map.set(a,{v,at:now(),epoch});}
  function generation(){return epoch;}
  function cached(ctx,a){if(!bind(ctx)||!SAFE.has(a))return undefined;const e=map.get(a);return e&&e.epoch===epoch&&now()-e.at<=ttl?e.v:undefined;}
  function add(k,n=1){if(Object.prototype.hasOwnProperty.call(stats,k))stats[k]+=n;}
  function set(k,v){if(Object.prototype.hasOwnProperty.call(stats,k)&&Number.isFinite(v))stats[k]=Math.round(v);}
  function snapshot(){return {...stats,cacheEntries:map.size,epoch,cacheTtlMs:ttl};}
  return Object.freeze({bind,invalidate,command,record,cached,generation,add,set,snapshot});
 }
 function polling(view,base,elapsed,fast,failed,configured=true){if(failed)return 2000;if(!configured)return 1000;if(base!==250)return base;
 const target=view==='afe'?180:view==='measure'?240:view==='diagnostic'?1000:400;return Math.max(fast?50:100,target-Math.max(0,elapsed||0));}
 function secondaryOrder(view){return view==='afe'?[0,4,2,1,4,3]:view==='measure'?[2,0,3,1,4]:view==='diagnostic'?[4,0,2,1,3]:[0,1,2,3,4];}
 function createOptionalLease(){let generation=0;return Object.freeze({cancel:()=>{generation++;},begin:()=>{const own=++generation;return ()=>own!==generation;}});}
 function usbFeature(caps,transport,feature,disabled=false){return !disabled&&transport==='usb'&&Array.isArray(caps)&&caps.includes(feature);}
 function sameSensorContext(a,b){return !!(a?.valid&&b?.valid&&a.port&&a.uid&&a.token&&a.port===b.port&&a.uid===b.uid&&a.session===b.session&&a.token===b.token);}
 const api=Object.freeze({create,readOnly,polling,secondaryOrder,createOptionalLease,usbFeature,sameSensorContext});if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ELMOS_PERF=api;
})(typeof globalThis!=='undefined'?globalThis:this);
