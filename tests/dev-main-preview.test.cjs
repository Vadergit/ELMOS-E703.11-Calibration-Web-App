'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('DEV entry opens current Main in real hardware mode',()=>{
 const html=read('dev/index.html'),root=read('index.html');
 assert.match(html,/\.\.\/\?dev=1/);
 assert.doesNotMatch(html,/demo=1|<script[^>]+src=/);
 assert.match(root,/dev-main-preview\.js\?v=2/);
 assert.match(root,/assets\/design\/chat-dark\.css/);
 const start=root.indexOf('id="newFeaturesLinks"'),end=root.indexOf('id="settingsMsg"',start);
 assert.ok(start>=0&&end>start,'central DEV registry exists');
 const links=root.slice(start,end);
 assert.equal((links.match(/<a\s/g)||[]).length,1,'one central DEV entry');
 assert.match(links,/id="devVersionLink" href="\.\/dev\/"/);
 assert.doesNotMatch(links,/cts-fast-diagnostic|plc-multisensor-lab/);
 assert.match(read('dev/cts-fast-diagnostic.html'),/href="\.\.\/\?dev=1"/);
 assert.match(read('dev/legacy-index.html'),/modular-calibration\.js/);
});
test('DEV is explicit and its initial hardware connection requires a manual action',()=>{
 const view=read('dev-main-preview.js'),beta=read('beta-runtime.js');
 assert.match(view,/if\(params\.get\('dev'\)!=='1'\)return/);
 assert.match(view,/document\.body\.dataset\.appVersion/);
 assert.match(beta,/dev\?'elmos\.dev\.beta\.':'elmos\.beta\.'/);
 for(const file of ['app.js','beta-runtime/app.js'])assert.match(read(file),/if\(!demoEnabled&&new URLSearchParams\(location\.search\)\.get\('dev'\)!=='1'\)\{if\(preferredTransport\(\)/);
 assert.doesNotMatch(view,/requestPort\(|\.connect\(|localStorage\.setItem\(/);
});
test('CTS preview uses shared Main design and has a real explicit serial test',()=>{
 const html=read('dev/cts-fast-diagnostic.html'),ui=read('dev/cts-fast-diagnostic-ui.js');
 assert.match(html,/\.\.\/assets\/design\/chat-dark\.css/);
 assert.match(html,/href="\.\.\/\?dev=1"/);
 assert.match(ui,/navigator\.serial\.requestPort\(\)/);
 assert.match(read('dev/cts-manual-core.js'),/port\.open\(/);
 assert.match(ui,/x\.query\('S'\)/);
 assert.match(html,/CTS-ASCII und dedizierter CTS-Anschluss bestätigt/);
});
