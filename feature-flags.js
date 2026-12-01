'use strict';
// Pure registry: no DOM, timers, imports or hardware access. Integrate through a guarded lifecycle adapter.
(function(root){
function createFeatureFlags(definitions,storage,key="elmos.beta.flags.v1"){
 const defs=new Map(Object.entries(definitions).map(([id,deps])=>[id,[...deps]]));
 for(const [id,deps] of defs)for(const dep of deps)if(!defs.has(dep)||dep===id)throw Error("Invalid dependency: "+id);
 const visited=new Set(),active=new Set();
 function visit(id){if(active.has(id))throw Error("Cyclic dependency: "+id);if(visited.has(id))return;active.add(id);for(const dep of defs.get(id))visit(dep);active.delete(id);visited.add(id)}
 for(const id of defs.keys())visit(id);
 function normalize(raw){const flags=Object.create(null);for(const id of defs.keys())flags[id]=raw?.flags?.[id]===true;return {master:raw?.master===true,flags}}
 let state;try{state=normalize(JSON.parse(storage.getItem(key)||"null"))}catch{state=normalize(null)}
 const snapshot=()=>({master:state.master,flags:{...state.flags}});
 const enabled=(id)=>defs.has(id)&&state.master&&state.flags[id]===true&&defs.get(id).every(enabled);
 const commit=next=>{storage.setItem(key,JSON.stringify(next));state=next;return snapshot()};
 const setMaster=value=>commit({...state,master:value===true});
 const setFlag=(id,value)=>{if(!defs.has(id))throw Error("Unknown beta feature: "+id);return commit({...state,flags:{...state.flags,[id]:value===true}})};
 const canLoad=id=>enabled(id);
 return Object.freeze({snapshot,enabled,setMaster,setFlag,canLoad});
}
if(typeof module!=='undefined'&&module.exports)module.exports={createFeatureFlags};else root.ELMOS_FEATURE_FLAGS=Object.freeze({createFeatureFlags});
})(typeof window==='undefined'?globalThis:window);
