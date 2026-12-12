'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
test('optimizer introduction appears before data entry only in the first step',()=>{
 const js=read('abgleichoptimierung.js');
 const start=js.indexOf('<section id="ao-s0" class="ao-tile">'),intro=js.indexOf('aria-labelledby="ao-intro-title"'),input=js.indexOf('<h3>Messdaten hinzufügen</h3>');
 assert.ok(start>=0&&start<intro&&intro<input);
 assert.match(js,/for\(let i=0;i<4;i\+\+\)\$\('s'\+i\)\.hidden=i!==n/);
 for(const term of ['Kennlinienoptimierung','Druck- und Temperaturkompensation','Optimale Abgleichpunkte','Produkt- und Serienoptimierung','RMS','Der Sensor wird nicht verändert'])assert.ok(js.slice(intro,input).includes(term),term);
 assert.match(js,/\.ao-intro-grid\{display:grid;grid-template-columns:repeat\(auto-fit/);
 assert.match(read('index.html'),/abgleichoptimierung\.js\?v=0\.7\.\d+/);
});
