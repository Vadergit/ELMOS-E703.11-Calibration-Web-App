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

test('personal profile has a sticky external submit and preserves report controls',()=>{
 const fs=require('node:fs'),path=require('node:path'),html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 const dialog=html.match(/<dialog id="personalProfilePage"[\s\S]*?<\/dialog>/)[0];
 assert.match(html,/#personalProfilePage \.personal-head\{position:sticky;top:0/);
 assert.match(dialog,/<button id="personalProfileSave" type="submit" form="personalProfileForm" class="primary">Speichern<\/button>/);
 assert.ok(dialog.indexOf('id="personalProfileSave"')<dialog.indexOf('<form id="personalProfileForm">'));
 for(const id of ['reportLogoInput','reportLogoPreview','reportLogoChoose','reportLogoRemove','reportLogoDefault','reportLayoutHeader','reportLayoutPhotos','reportLayoutPhotoSize','reportLayoutLogoPosition','reportLayoutLogoHeight','reportLayoutShowPhotos','reportLayoutPreview','personalProfileStatus','settingsTheme','uiLanguage','compactMode','tooltips']){
  assert.equal((dialog.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 }
 assert.match(dialog,/<iframe id="reportLayoutPreview"[^>]*sandbox=""/);
 assert.match(html,/@media\(max-width:900px\)/);
});
