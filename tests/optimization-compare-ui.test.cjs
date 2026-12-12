'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const s=fs.readFileSync(path.join(__dirname,'..','abgleichoptimierung.js'),'utf8');
test('comparison overview and persistent graph on unsupported simulation',()=>{
 assert.doesNotThrow(()=>new Function(s));
 for(const id of ['quick-models','quick-baseline','plot-legend','sim-error','manual-controls'])assert.ok(s.includes('id="ao-'+id+'"'));
 assert.match(s,/draw\(\{curves:axisData\},false\)/);
 assert.match(s,/const showCurrent=displayLayers.current&&currentAvailable/);
 assert.match(s,/renderComparison\(\);redrawComparison\(\)/);
 assert.ok(!s.includes("$('plot').innerHTML=''"));
 assert.match(s,/function renderQuickComparison\(\)/);
});
