'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('guided connection hub reuses guarded programmer and expert PLC tools',()=>{
 const g=read('guided.js'),css=read('guided.css'),html=read('index.html');
 assert.ok(g.includes('id="gwConnectionFirmwareOpen"'));
 assert.ok(g.includes("$('programmerOpen')?.click()"));
 assert.ok(g.includes('id="gwConnectionDiagnostics"'));
 assert.ok(g.includes("if(fault&&diagnostic.dataset.fault!=='true')diagnostic.open=true"));
 assert.ok(g.includes("if(!expert||!ssp3)"));
 assert.ok(g.includes("hidden=!expert||!esp"));
 assert.ok(g.includes('data-plc-stability'));
 assert.ok(g.includes('plc-diagnostic-lab-advanced.html'));
 assert.ok(!g.includes('id="gwConnectionClose"'));
 assert.ok(!g.includes('id="gwConnectionBackTop"'));
 assert.ok(css.includes('.gw-connection-diagnostics{grid-column:1/-1}'));
 assert.ok(html.includes('guided.css?v=0.7.505'));
});

 test('connection workspace hides calibration navigation and restores it on return',()=>{
 const g=read('guided.js'),css=read('guided.css');
 assert.match(g,/root\.classList\.toggle\('gw-connection-mode',connectionOpen\)/);
 assert.match(g,/connectionOpen=false;\s*render\(\);/);
 assert.match(css,/#guidedWorkspace\.gw-connection-mode \.gw-shell\{grid-template-columns:minmax\(0,1fr\)\}/);
 assert.match(css,/#guidedWorkspace\.gw-connection-mode \.gw-sidebar,#guidedWorkspace\.gw-connection-mode \.gw-progressbar\{display:none\}/);
});
