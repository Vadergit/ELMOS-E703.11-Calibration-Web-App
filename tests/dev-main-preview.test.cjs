'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('DEV entry opens the single current Main UI, not the old DEV bundle',()=>{
 const html=read('dev/index.html');
 assert.match(html,/\.\.\/\?dev=1&amp;demo=1/);
 assert.doesNotMatch(html,/<script[^>]+src=/);
 assert.match(read('index.html'),/dev-main-preview\.js\?v=1/);
 assert.match(read('index.html'),/assets\/design\/chat-dark\.css/);
 assert.match(read('dev/legacy-index.html'),/modular-calibration\.js/);
});
test('Main does not activate DEV mode; DEV beta preferences use separate keys',()=>{
 const view=read('dev-main-preview.js'),beta=read('beta-runtime.js');
 assert.match(view,/if\(params\.get\('dev'\)!=='1'\)return/);
 assert.match(view,/document\.body\.dataset\.appVersion/);
 assert.match(beta,/dev\?'elmos\.dev\.beta\.':'elmos\.beta\.'/);
 assert.match(view,/get\('demo'\)==='1'/);
 assert.match(view,/Hardware-DEV öffnen/);
 assert.match(view,/getrenntes Browserprofil/);
 assert.doesNotMatch(view,/requestPort\(|\.connect\(|localStorage\.setItem\(/);
});
