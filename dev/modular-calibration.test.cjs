'use strict';
const test=require('node:test'),a=require('node:assert/strict'),C=require('./modular-calibration-core.js');
const s={uid:'AABBCC',demo:false,userId:6,words:Array(64).fill(0),ram:Object.fromEntries(Array.from({length:10},(_,i)=>[i,0])),gains:{pga1:2}};
const make=()=>C.create(s,'12345678-1234-4234-8234-123456789abc');
const point={kind:'lo',pressure:0,temperature:25,adc_s:12,adc_t:34,temperatureUid:s.uid,gains:s.gains};
const draft={version:1,uid:s.uid,words:s.words,ram:s.ram,gains:s.gains,reference:{pmin:'0'},points:[point]};
test('UID and NVM mismatch blocked; user ID not unique',()=>{const p=make();a.throws(()=>C.assertSensor(p,{...s,uid:'AAAAAA'}));a.throws(()=>C.assertSensor(p,{...s,demo:true}));a.throws(()=>C.assertSensor(p,{...s,words:s.words.map((v,i)=>i===30?7:v)}));a.equal(C.assertSensor(p,s),true);});
test('temperature before pressure and reverse',()=>{for(const first of [true,false]){const p=make(),t={temperature:25,adc_t:12,samples:[11,12,13],profile:{ram:s.ram,gains:s.gains}};if(first)C.thermal(p,s,t);C.saveDraft(p,s,draft);if(!first)C.thermal(p,s,t);a.equal(p.draft.points.length,1);a.equal(p.thermal.length,1);a.deepEqual(C.validate(JSON.parse(JSON.stringify(p))),p);}});
test('mechanical change archives pressure and flags temperature',()=>{const p=make();C.saveDraft(p,s,draft);C.thermal(p,s,{temperature:25,adc_t:12,samples:[11,12,13],profile:{ram:s.ram,gains:s.gains}});C.stage(p,'mounted');a.equal(p.draft,null);a.equal(p.history.length,1);a.match(C.thermalStatus(p.thermal[0],s,p.stage),/Montage/);});
test('duplicate points, wrong UID and invalid sample rejected',()=>{for(const points of [[point,point],[{...point,temperatureUid:'AAAAAA'}],[{...point,adc_s:null}]]){const p=make();a.throws(()=>C.saveDraft(p,s,{...draft,points}));}});
test('filename uses UUID and physical UID',()=>a.match(C.filename(make()),/UserID-00006_UID-AABBCC_Projekt-12345678/));
test('plan persists before first measurement and is protected afterwards',()=>{const p=make();C.setPlan(p,s,{pmin:'0',pmax:'100'});a.equal(p.plan.pmax,'100');C.saveDraft(p,s,draft);a.throws(()=>C.setPlan(p,s,{pmin:'5'}));a.equal(p.plan.pmin,'0');});

test('modular workspace is in document flow and shares guided styling',()=>{
 const fs=require('node:fs'),path=require('node:path'),read=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
 const html=read('index.html'),ui=read('modular-calibration.js'),guided=read('guided.js'),nav=read('home-navigation.js'),css=read('guided.css');
 a.match(html,/<section id="modularWorkspace" hidden/);
 a.match(html,/<section id="guidedWorkspace"[^>]*><\/section><section id="modularWorkspace"/);
 a.equal(/<dialog id="mcDialog"|showModal\(|mcDialog/.test(html.match(/<section id="modularWorkspace"[\s\S]*?<\/main><\/div><\/section>/)?.[0]||'')||/showModal\(|mcDialog/.test(ui),false);
 for(let i=0;i<6;i++)a.match(html,new RegExp('data-mc-page="'+i+'"'));
 for(const id of [...ui.matchAll(/\$\('([^']+)'\)/g)].map(m=>m[1]))a.equal(html.includes('id="'+id+'"'),true,id);
 a.match(guided,/function openModularStage/);a.match(guided,/ELMOS_MODULAR\?\.returnFromAfe/);
 a.match(nav,/ELMOS_MODULAR\?\.isOpen/);a.match(css,/#modularWorkspace\[hidden\]/);
 a.match(read('../index.html'),/id="devVersionLink" href="\.\/dev\/"/);
});

test('sensor check stays accessible across modules',()=>{const h=require('node:fs').readFileSync(require('node:path').join(__dirname,'index.html'),'utf8');a.equal((h.match(/id="mcCheck"/g)||[]).length,1);a.match(h,/mc-identity-actions[\s\S]{0,250}id="mcCheck"/);});
