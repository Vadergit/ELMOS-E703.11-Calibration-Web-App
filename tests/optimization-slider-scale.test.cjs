'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'..','abgleichoptimierung.js'),'utf8');
test('all temperature sliders use the same track while neighbours still constrain values',()=>{
 const extract=(a,b)=>js.slice(js.indexOf(a),js.indexOf(b,js.indexOf(a)));
 const get=new Function('simDomain','simPoints','simLocks','axisGap',extract('function pointBounds(','function renderPointControls(')+'return sliderBounds')({t:[-40,85]},{t:[-40,71.787,81.094]},{t:[]},(lo,hi,n)=>n>1?(hi-lo)*.01:0);
 const a=get('t',1),b=get('t',2);
 assert.deepEqual([a.min,a.max,b.min,b.max],[-40,85,-40,85]);
 assert.ok(a.hi<81.094&&b.lo>71.787);
 assert.match(js,/Math\.min\(hi,Math\.max\(lo,Math\.round\(value\*1000\)\/1000\)\)/);
 assert.match(js,/range\.min=min;range\.max=max/);
});
test('filter labels identify the other measurement dimension',()=>{
 const from=js.indexOf('function filterLabel('),to=js.indexOf('function draw(',from);
 const f=new Function(js.slice(from,to)+'return filterLabel')();
 assert.equal(f('t',false).label,'Bei Referenzdruck');
 assert.equal(f('p',false).label,'Bei Referenztemperatur');
 assert.match(f('p',false).all,/Mittelwert/);
 assert.match(f('t',true).all,/Min\.\/Max\./);
});
