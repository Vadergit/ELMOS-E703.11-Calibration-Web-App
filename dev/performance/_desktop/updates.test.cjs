'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const U=require('./updates.cjs');
const current={webVersion:'0.7.371',runId:'100'};
const opts={platform:'win32',arch:'x64',includeBeta:true};
function release(ver='0.7.372',id='101',extra={}){
 return {tag_name:'desktop-v'+ver+'-build'+id,draft:false,prerelease:true,published_at:'2026-12-03T12:00:00Z',body:'## Neu\n- USB',assets:[{name:'ELMOS-Desktop-BETA-'+ver+'-win-x64.exe',state:'uploaded',size:20}],...extra};
}
test('numeric versions and same-web-version newer desktop builds',()=>{
 assert.equal(U.cmp('0.7.10','0.7.9'),1);
 assert.equal(U.selectRelease([release('0.7.371','101')],current,opts).runId,'101');
 assert.equal(U.selectRelease([release('0.7.370','999'),release('0.7.372','99'),release('0.7.371','100')],current,opts),null);
 assert.equal(U.selectRelease([release('0.7.371','101')],{webVersion:current.webVersion},opts),null);
});
test('only published desktop releases, matching architecture and explicit beta preference',()=>{
 const good=release();
 for(const bad of [release(undefined,undefined,{draft:true}),release(undefined,undefined,{published_at:null}),release(undefined,undefined,{tag_name:'esp32-v0.30'}),release(undefined,undefined,{assets:[]}),release(undefined,undefined,{assets:[{name:good.assets[0].name,state:'new',size:20}]})])assert.equal(U.selectRelease([bad],current,opts),null);
 assert.equal(U.selectRelease([good],current,{...opts,includeBeta:false}),null);
 assert.equal(U.selectRelease([good],current,{...opts,arch:'arm64'}),null);
 const stable=release('0.7.373','102',{prerelease:false,assets:[{name:'ELMOS-Desktop-0.7.373-win-x64.exe',size:10,state:'uploaded'}]});
 assert.equal(U.selectRelease([good,stable],current,{...opts,includeBeta:false}).beta,false);
 assert.equal(U.selectRelease([good,stable],current,opts).version,'0.7.373');
});
test('only canonical GitHub URLs are produced and release notes are plain text',()=>{
 const r=release(undefined,undefined,{html_url:'https://evil.example',body:'## Neu\n- Test',assets:[{name:'ELMOS-Desktop-BETA-0.7.372-win-x64.exe',state:'uploaded',size:20,browser_download_url:'https://evil.example'}]});
 const x=U.selectRelease([r],current,opts);
 assert.match(x.download,/^https:\/\/github\.com\/Vadergit\/ELMOS-E703\.11-Calibration-Web-App\/releases\/download\//);
 assert.ok(!x.page.includes('evil'));assert.equal(U.notesText(x.notes),'Neu\n- Test');
 assert.match(U.notesText('x'.repeat(4000)),/Vollständige/);
});
test('macOS Intel/ARM and Linux selection',()=>{
 for(const [platform,arch,os,ext] of [['darwin','x64','mac','dmg'],['darwin','arm64','mac','dmg'],['linux','x64','linux','AppImage']]){
  const r=release(undefined,undefined,{assets:[{name:'ELMOS-Desktop-BETA-0.7.372-'+os+'-'+arch+'.'+ext,state:'uploaded',size:20}]});
  assert.ok(U.selectRelease([r],current,{platform,arch,includeBeta:true}));
 }
});
test('daily schedule, conservative notification gate and offline failure',async()=>{
 assert.equal(U.due(100,100+U.DAY-1),false);assert.equal(U.due(100,100+U.DAY),true);assert.equal(U.due(200,100),true);
 const s={usbConnected:false,connectionBusy:false,critical:false,measuring:false,unfinished:false,dialog:false};
 assert.ok(U.idle(s));for(const k of Object.keys(s))assert.equal(U.idle({...s,[k]:true}),false);assert.equal(U.idle(null),false);assert.equal(U.idle({}),false);
 await assert.rejects(U.check(current,opts,async()=>{throw Error('offline')}),/offline/);
 const found=await U.check(current,opts,async(url,o)=>{assert.match(url,/^https:\/\/api\.github\.com\//);assert.equal(o.redirect,'error');return new Response(JSON.stringify([release()]))});
 assert.equal(found.version,'0.7.372');
 await assert.rejects(U.check(current,opts,async()=>new Response('oops',{status:403})),/403/);
});
