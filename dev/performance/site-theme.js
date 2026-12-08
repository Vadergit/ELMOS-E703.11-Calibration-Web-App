/* Shared appearance for ELMOS documentation and standalone tools. */
(function(){
 'use strict';
 const key='elmos-ui-theme-v1',presets=[["light","Hell","Light"],["arctic-light","Arctic Light"],["titanium-light","Titanium Light"],["sandstone-light","Sandstone Light"],["lavender-light","Lavender Light"],["dark","Dunkel","Dark"],["graphite-dark","Graphite Dark"],["midnight-blue","Midnight Blue"],["deep-ocean-dark","Deep Ocean Dark"],["obsidian-violet","Obsidian Violet"]];
 const ids=presets.map(p=>p[0]),darkIds=new Set(ids.slice(5)),root=document.documentElement;
 function valid(v){return ids.includes(v)?v:'light'}
 function stored(){try{return valid(localStorage.getItem(key))}catch(_){return 'light'}}
 function apply(v){v=valid(v);root.dataset.themePreset=v;root.dataset.theme=darkIds.has(v)?'dark':'light';
  const control=document.getElementById('siteThemeSelect');if(control)control.value=v;
 }
 apply(stored());
 function init(){
  const control=document.getElementById('siteThemeSelect');if(!control)return;
  const en=root.lang.toLowerCase().startsWith('en');
  for(const [id,de,label] of presets){const opt=document.createElement('option');opt.value=id;opt.textContent=en?(label||de):de;control.appendChild(opt)}
  control.value=root.dataset.themePreset;
  control.addEventListener('change',()=>{apply(control.value);try{localStorage.setItem(key,control.value)}catch(_){}});
 }
 document.addEventListener('DOMContentLoaded',init,{once:true});
 window.addEventListener('storage',e=>{if(e.key===key||e.key===null)apply(stored())});
 window.addEventListener('pageshow',e=>{if(e.persisted)apply(stored())});
})();
