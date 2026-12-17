'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const calculator=require('../nvm-reconstruction.js');
const traces=require('../nvm-reconstruction-trace.js');
const q=v=>Math.round(v*32768)&65535;
function sample(){
 const w=Array(64).fill(0);
 // DS 25DS0170E.04 table 7.5-1: documented 2 kS/s, 20 Hz filter (AADC 0.993411).
 // All three filter words must match; zero-filled filter words cannot identify ADC gain.
 w[24]=31652;w[25]=5271;w[26]=442;
 w[16]=0x125D;w[27]=0;w[28]=0x0800;w[31]=0;w[32]=0x1000;w[33]=0;w[34]=0x1000;
 w[35]=0;w[36]=q(0.02);w[39]=q(0.8);w[40]=q(0.06);
 w[52]=q(0.7);w[58]=q(0.8);w[57]=q(0.02);
 return w;
}
const opts={pmin:0,pmax:6,ta:25,tb:75,vdd:5,limit:24000};
test('Every visible NVM metric and ADC column has a formula with actual intermediate steps',()=>{
 const w=sample(),r=calculator.calculate(w,opts);
 assert.equal(r.ok,true);assert.equal(r.hasPhysical,true);
 const html=read('nvm-formeln.html'),wiki=read('wiki.html');
 for(const key of traces.keys){
  const entry=traces.trace(key,r,w);
  assert.ok(entry, 'Missing formula for '+key);
  assert.ok(entry.steps.length>=2,'Missing detailed steps for '+key);
  assert.ok(entry.steps.every(s=>s.title&&s.formula&&s.substitution));
  assert.ok(html.includes('id="'+entry.section+'"'), 'No legacy guide anchor for '+key);
  assert.ok(wiki.includes('id="formel-'+entry.section+'"'), 'No current wiki guide anchor for '+key);
  assert.ok(entry.result.length>3);
  assert.equal(/NaN|undefined|null/.test(entry.result),false,key);
 }
});
test('Expanded calculation matches model, not stale hard-coded sample figures',()=>{
 const w=sample(),r=calculator.calculate(w,opts);
 const zero=traces.trace('zero',r,w);
 const span=traces.trace('span',r,w);
 const tk0=traces.trace('tk0',r,w);
 const tk0bar=traces.trace('tk0bar',r,w);
 const tkr=traces.trace('tkr',r,w);
 const adcspan=traces.trace('adcspan',r,w);
 assert.match(zero.result,/mV\/V/);
 assert.match(span.result,/mV\/V/);
 assert.match(tk0.result,/% FSO\/K/);
 assert.match(tk0bar.result,/100 K/);
 assert.match(tk0bar.result,/bar/);
 assert.match(tkr.result,/ppm\/K/);
 assert.match(adcspan.result,/Digits/);
 assert.match(zero.steps.map(x=>x.substitution).join(' '),/S_F \[34\]/);
 assert.match(zero.steps.map(x=>x.substitution).join(' '),/K0/);
 assert.match(tkr.steps[1].substitution,/1’000’000/);
 assert.ok(Math.abs(r.tk0PercentFsoPerK-(r.rows[1].zero-r.rows[0].zero)/r.rows[0].span/(opts.tb-opts.ta)*100)<1e-10);
 assert.ok(Math.abs(r.tkePpmPerK-(r.rows[1].span/r.rows[0].span-1)/(opts.tb-opts.ta)*1e6)<1e-8);
 const change=calculator.calculate(w,{...opts,pmax:10});
 assert.notEqual(traces.trace('tk0bar',change,w).result,tk0bar.result);
});
test('Unknown ADC filter does not fabricate physical bridge or thermal metrics',()=>{
 const w=sample();w[24]=w[25]=w[26]=0;
 const r=calculator.calculate(w,opts);
 assert.equal(r.ok,true);
 assert.equal(r.settings.adcGain,null);
 assert.equal(r.hasPhysical,false);
 assert.equal(r.tk0,null);assert.equal(r.tkr,null);
 assert.ok(Number.isFinite(r.adcSpan),'ADC digits remain available independently of physical gain');
 assert.match(traces.trace('zero',r,w).result,/Nicht eindeutig berechenbar/);
 assert.match(traces.trace('tk0',r,w).result,/Nicht eindeutig berechenbar/);
});
test('Non-invertible fixed temperature does not fabricate ADC_T or TK values',()=>{
 const w=sample();w[52]=0;w[51]=q(-0.2);w[36]=0;w[40]=0;
 const r=calculator.calculate(w,opts);
 assert.ok(r.ok);
 assert.equal(r.rows[0].adcT,null);
 const adct=traces.trace('adcT',r,w),tk=traces.trace('tk0',r,w);
 assert.match(adct.result,/Nicht eindeutig berechenbar/);
 assert.match(adct.steps.map(v=>v.description).join(' '),/nicht bestimmbar/);
 assert.match(tk.result,/Nicht eindeutig berechenbar/);
 assert.equal(traces.trace('missing',r,w),null);
 assert.equal(traces.trace('tk0',null,w),null);
 assert.equal(traces.trace('tk0',r,[]),null);
});
test('Manual ADC_T inputs and cubic curves are traced without extra sensor writes',()=>{
 const w=sample();w[52]=0;w[51]=q(-0.2);
 const manual=calculator.calculate(w,{...opts,adcT1:-4000,adcT2:5000});
 assert.equal(manual.hasPhysical,true);
 const temp=traces.trace('adcT',manual,w);
 assert.match(temp.steps.map(x=>x.description).join(' '),/Benutzer eingegeben/);
 const pressure=traces.trace('adcS0',manual,w);
 assert.ok(pressure.steps.length>=10);
 assert.ok(pressure.steps.some(x=>x.formula.includes('K3 × S³')));
 assert.doesNotMatch(read('nvm-reconstruction-trace.js'),/\b(?:serial\.requestPort|nvmWriteWord|writeReg|ramWrite|exchange)\s*\(/);
});
test('Compact calculator exposes accessible info buttons, closable dialog and complete guide',()=>{
 const ui=read('nvm-reconstruction.js'),html=read('index.html'),css=read('nvm-reconstruction.css'),guide=read('nvm-formeln.html');
 assert.match(html,/nvm-reconstruction-trace\.js\?v=/);
 assert.match(html,/nvm-reconstruction\.js\?v=[0-9.]+/);
 assert.ok(ui.includes("btn.setAttribute('aria-label','Berechnung für '"));
 assert.match(ui,/formulaButton\(root,traceKey,name\)/);
 // Main f987a938 intentionally limits the calculator UI to bridge/digital metrics.
 // Keep the analog calculation trace covered by the full trace test above.
 assert.match(ui,/calculate\(words,\{\.\.\.state\.opts,bridgeOnly:true\}\)/);
 for(const key of ['zero','span','tk0','tk0bar','tkr','adcspan','adcT','adcS0','adcS1','bridge']){
  assert.ok(ui.includes("'"+key+"']"),'Missing visible formula key '+key);
 }
 assert.match(ui,/if\(key\)th\.appendChild\(formulaButton\(root,key,text\)\)/);
 assert.match(ui,/nvmrecon-formula-dialog/);
 assert.match(ui,/dialog\.showModal\(\)/);
 assert.match(ui,/dialog\.close\(\)/);
 assert.match(ui,/link\.href='wiki\.html#formel-'\+trace\.section/);
 assert.match(ui,/formulaIndex\.href='wiki\.html#kat-math'/);
 assert.match(css,/nvmrecon-formula-trigger/);
 assert.match(css,/nvmrecon-formula-dialog::backdrop/);
 assert.match(css,/focus-visible/);
 // Main 9d50361 intentionally generalised public manufacturer references.
 assert.match(guide,/Offizielles Elmos-Datenblatt/);
 assert.match(guide,/Die dargestellten Berechnungsmodelle sind separat zu validieren/);
 assert.match(guide,/linearen Temperaturmodell abgeglichenes System/);
 assert.match(guide,/45 Datenblattprofile/);
 assert.doesNotMatch(guide,/25DS0170E\.04|AN0203/,'Do not restore internal document references to the public guide');
 assert.match(guide,/index\.html#nvm-rechner/);
});
