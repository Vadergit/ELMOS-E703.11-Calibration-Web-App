'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),d=require('../dev/cts-fast-diagnostic.js');
function reply(a,s){const x=[128+a,...Array.from(s,c=>c.charCodeAt(0)|128)];return [2,...x,x.reduce((n,b)=>n^b,0)|128,3]}
const good=reply(1,'S000000000'),bad=good.slice();bad[bad.length-2]^=1;
for(const [name,bytes,want] of [['no bytes',[],'silence'],['echo',d.request(1),'echo'],['status',good,'ok'],['wrong address',reply(2,'S000000000'),'address'],['bad checksum',bad,'checksum'],['truncated',good.slice(0,-1),'frame'],['noise',[255,0,4],'noise'],['echo and status',[...d.request(1),...good],'ok'],['wrong reply',reply(1,'P000'),'unexpected']])test(name,()=>assert.equal(d.inspect(bytes,1).kind,want));
test('address validation',()=>assert.throws(()=>d.request(0)));