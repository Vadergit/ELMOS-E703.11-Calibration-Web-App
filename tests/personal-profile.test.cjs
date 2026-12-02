const test=require('node:test');
const assert=require('node:assert/strict');
const profile=require('../personal-profile.js');
const store=()=>{const m=new Map();return {getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)}};
test('personal settings persist and old snapshots are not changed',()=>{
 const s=store();profile.save({firstName:' Anna ',lastName:'Test',company:'Firma'},s);
 const old=profile.read(s);assert.equal(profile.operator(old),'Anna Test');assert.equal(old.company,'Firma');
 profile.save({firstName:'Other'},s);assert.equal(old.firstName,'Anna');assert.equal(profile.read(s).firstName,'Other');
});
test('defaults do not overwrite individually edited fields',()=>{
 const field={value:''};profile.applyDefault(field,'Anna Test');assert.equal(field.value,'Anna Test');
 profile.applyDefault(field,'New Default');assert.equal(field.value,'New Default');
 field.value='Manual';profile.applyDefault(field,'Other');assert.equal(field.value,'Manual');
});
