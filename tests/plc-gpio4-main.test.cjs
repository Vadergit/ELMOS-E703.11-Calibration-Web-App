'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),P=require('../plc-handshake-core.js');
test('only GPIO4 and baseline are accepted',()=>{for(const m of [1,3])a.throws(()=>P.parse('',m));a.equal(P.parse('',2).ok,false)});
test('four-pass comparison never implies hardware release',()=>{const r=[0,2,0,2].map(mode=>({mode,ok:true,complete:true,uid:'abc'}));a.match(P.summary(r),/Freigabe erforderlich/);r[1].complete=false;a.match(P.summary(r),/unvollständig/);r[0].ok=false;a.match(P.summary(r),/Referenz fehlgeschlagen/)});
test('main entry points and commands are GPIO4 only',()=>{const ui=fs.readFileSync('plc-handshake.js','utf8'),html=fs.readFileSync('plc-signal-logger.html','utf8');a.match(ui,/runModes\(\[0,2,0,2\]\)/);a.match(ui,/runModes\(\[2\]\)/);a.doesNotMatch(html,/GPIO3/);a.match(html,/USB/);for(const f of ['index.html','guided.js','programmer-integrated.js'])a.match(fs.readFileSync(f,'utf8'),/href="plc-signal-logger.html"/)});
