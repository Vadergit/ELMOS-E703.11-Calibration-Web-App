'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'..','abgleichoptimierung.js'),'utf8');
test('batch file import and tolerance independent ranking',()=>{
 assert.match(js,/id="ao-file" multiple/);
 assert.match(js,/batches\.flatMap\(x=>x\.data\)/);
 assert.ok(!js.includes("$('tol')"));
 assert.ok(!js.includes('id="ao-tol"'));
 const fn=new Function(js.slice(js.indexOf('function bestCandidates('),js.indexOf('function renderResults()'))+'return bestCandidate')();
 const row=(name,peak,rms=peak,reference=false)=>({name,peak,rms,reference,ps:[0,100],ts:[0,50]});
 assert.equal(fn([row('Linear · optimiert',.5),row('Quadratisch · optimiert',.2),row('Kubisch · optimiert',.1),row('Referenz',.001,.001,true)]).r.peak,.1);
 assert.equal(fn([row('Standard',.001)]),null);
});
