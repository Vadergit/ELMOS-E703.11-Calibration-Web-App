'use strict';
const assert=require('node:assert/strict');
const {model}=require('../wiki-models.js');
const tests=[
 ['supply',{r:12,v:2.4},[12,200]],
 ['afe',{b:3.8,v:2.4,g1:11,g2:10,a:.953854},[3.8,.0038*2.4*11*10*.953854*32768]],
 ['ptc',{r:10000,p:7000,alpha:2000,t:75},[75,1/(1/10000+1/7700)]],
 ['rpga',{r:12,v:2.4,c:12},[200,.6]],
 ['dsp',{l:25000,d:12500},[75,12500]],
 ['output',{v:5,lo:.5,hi:4.5,cl:.25,ch:4.75,p:75},[75,3.5]],
 ['drift',{b:-.2,s:4,z:.2,k:2,t:75},[75,4.04]]
];
for(const [k,v,expected] of tests){const p=model(k,v).point;assert.ok(p.every((x,i)=>Math.abs(x-expected[i])<1e-8),k);}
assert.throws(()=>model('supply',{r:0,v:2.4}));
assert.throws(()=>model('rpga',{r:12,v:2.4,c:16}));
assert.throws(()=>model('output',{v:5,lo:4,hi:1,cl:0,ch:5,p:50}));
console.log('7 model reference tests + 3 invalid-input tests passed');
