'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
for(const name of ['app.js','beta-runtime/app.js']){
 const src=fs.readFileSync(path.join(__dirname,'..',name),'utf8');
 const start=src.indexOf(' function freshCalibrationRamMatches('),end=src.indexOf(' async function tryReuseCalibrationStart(',start);
 assert.ok(start>=0&&end>start);
 const match=new Function(src.slice(start,end)+';return freshCalibrationRamMatches;')();
 const pairs=[[4,16],[6,17],[10,19],[14,21],[0x1c,28],[0x74,35],[0xa2,58],[0xaa,62]];
 const words=Array(64).fill(0),ram=Object.fromEntries(pairs.map(([a,i])=>[a,words[i]])),no=()=>false;
 assert.equal(match(words,ram,pairs,no),true);
 for(const [a] of pairs)assert.equal(match(words,{...ram,[a]:123},pairs,no),false);
 assert.equal(match(words,{...ram,4:2,14:1},pairs,no,true),true);
 assert.equal(match(words,{...ram,4:2,14:1},pairs,no,false),false);
 assert.equal(match(words,{...ram,6:4},pairs,(a,v)=>a===6&&v===4),true);
 assert.equal(match(words,{...ram,0x1c:2048},pairs,no,true),false);
 assert.equal(match(words.slice(0,63),ram,pairs,no),false);
 const reuse=src.slice(end,src.indexOf(' async function prepareNewCalibration(',end));
 assert.match(reuse,/bridgeColdStartVerified\(\)/);
 assert.match(reuse,/await nvmScan\(/);
 assert.match(reuse,/await readCalibrationUid\(\)/);
 assert.match(reuse,/if\(!freshCalibrationRamMatches\(/);
 assert.doesNotMatch(reuse,/st\.bridgeColdStart\s*=/);
 const prepare=src.slice(src.indexOf(' async function prepareNewCalibration('),src.indexOf(' async function prepareNextSensor('));
 assert.ok(prepare.indexOf('await tryReuseCalibrationStart')<prepare.indexOf('await reinitializeSensor'));
 assert.match(prepare,/if\(!reusedRam\)/);
 console.log(name+': clean RAM, altered RAM, missing data, allowed startup differences, retained cold proof and fallback passed');
}
