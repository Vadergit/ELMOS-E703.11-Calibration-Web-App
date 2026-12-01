'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createFeatureFlags}=require('../feature-flags.js');
function verify(createFeatureFlags,assert){
 const map=new Map();const storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
 const defs={autoAfe:[],autoCalibration:[],pressureDpi:["autoCalibration"],pressurePace:["autoCalibration"],climate:[],verification:[]};
 let f=createFeatureFlags(defs,storage);
 assert(!f.enabled("autoAfe")&&!f.enabled("unknown"),"default off");
 f.setFlag("pressureDpi",true);f.setMaster(true);assert(!f.enabled("pressureDpi"),"dependency");
 f.setFlag("autoCalibration",true);assert(f.enabled("pressureDpi"),"dependency enabled");
 f.setMaster(false);assert(!f.enabled("pressureDpi"),"master off");
 f=createFeatureFlags({...defs,newFeature:[]},storage);assert(!f.enabled("pressureDpi")&&!f.snapshot().flags.newFeature,"persist and new flag off");
 f.setMaster(true);assert(f.enabled("pressureDpi")&&!f.enabled("newFeature"),"restore");
 map.set("elmos.beta.flags.v1",'{"master":true,"flags":{"autoAfe":"true","unknown":true}}');
 f=createFeatureFlags(defs,storage);assert(!f.enabled("autoAfe")&&!f.enabled("unknown"),"strict types");
 map.set("elmos.beta.flags.v1","bad");f=createFeatureFlags(defs,storage);assert(!f.snapshot().master,"invalid storage");
 let threw=false;try{createFeatureFlags({a:["b"],b:["a"]},storage)}catch{threw=true}assert(threw,"cycle");
}
test('default off, dependencies, persistence and invalid state',()=>verify(createFeatureFlags,(v,m)=>assert.ok(v,m)));
