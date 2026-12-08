'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const ids=["light","arctic-light","titanium-light","sandstone-light","lavender-light","dark","graphite-dark","midnight-blue","deep-ocean-dark","obsidian-violet"];
test('shared theme restores, selects and synchronizes all ten designs',()=>{
 for(const id of ids){
  let saved=id;const opts=[],handlers={},events={},select={value:'',appendChild:o=>opts.push(o),addEventListener:(n,f)=>handlers[n]=f};
  const root={lang:'de-CH',dataset:{}};
  const context={document:{documentElement:root,getElementById:()=>select,createElement:()=>({}),addEventListener:(n,f)=>handlers[n]=f},localStorage:{getItem:()=>saved,setItem:(k,v)=>saved=v},window:{addEventListener:(n,f)=>events[n]=f}};
  vm.runInNewContext(read('site-theme.js'),context);assert.equal(root.dataset.themePreset,id);assert.equal(root.dataset.theme,ids.indexOf(id)>=5?'dark':'light');handlers.DOMContentLoaded();assert.equal(opts.length,10);assert.equal(select.value,id);
  select.value='obsidian-violet';handlers.change();assert.equal(saved,'obsidian-violet');assert.equal(root.dataset.theme,'dark');
  saved='sandstone-light';events.storage({key:'elmos-ui-theme-v1'});assert.equal(select.value,saved);assert.equal(root.dataset.theme,'light');
  saved='invalid';events.pageshow({persisted:true});assert.equal(select.value,'light');
 }
});
test('all eight extra palettes exactly mirror the main CSS declarations',()=>{
 const main=read('theme.css'),site=read('site-theme.css');
 for(const id of ids.filter(x=>!['light','dark'].includes(x))){
  const rule=main.split(':root[data-theme-preset="'+id+'"] { ')[1].split(' }')[0];
  assert.ok(site.includes('html[data-theme-preset="'+id+'"] { '+rule+' }'),id);
 }
});

test('all standalone application pages link shared appearance and expose one selector',()=>{
 for(const page of ["wiki.html","wiki-en.html","validation-center.html","feedback.html","firmware-update.html","nvm-formeln.html","offline-anleitung.html","one-wire-stability.html","plc-diagnostic-lab-advanced.html","plc-diagnostic-lab.html","recovery.html","temperature-afe.html","temperature-beta/temperature-afe.html","usb-diagnose.html","docs/DSP_SKALIERUNG.html"]){
  const h=read(page),prefix=page.includes('/')?'../':'';
  assert.ok(h.includes('src="'+prefix+'site-theme.js?v=1"'),page);
  assert.ok(h.includes('href="'+prefix+'site-theme.css?v=1"'),page);
  assert.equal((h.match(/id="siteThemeSelect"/g)||[]).length,1,page);
 }
});
