'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  for(const width of [320,390,768,1280]){
   const page=await browser.newPage({viewport:{width,height:800}});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto('http://127.0.0.1:8765/',{waitUntil:'load'});
   await page.waitForFunction(()=>window.ELMOS_GUIDED_API?.state);
   for(const theme of ['light','dark']){
    await page.evaluate(theme=>{
     document.documentElement.dataset.theme=theme;
     const d=document.getElementById('guidedHomeConfirm');
     document.getElementById('guidedHomeConfirmTitle').textContent='Abgleich wirklich verlassen?';
     document.getElementById('guidedHomeConfirmMessage').textContent='Der Abgleich ist noch nicht abgeschlossen. Möchtest du den aktuellen Stand für eine spätere Wiederherstellung sichern?';
     document.getElementById('guidedHomeSave').hidden=false;
     document.getElementById('guidedHomeAbort').textContent='Ohne Recovery verlassen';
     document.getElementById('guidedHomeStay').textContent='Abbrechen';
     d.showModal();
    },theme);
    for(const id of ['guidedHomeConfirm','guidedRecoveryOffer']){
     if(id==='guidedRecoveryOffer')await page.evaluate(()=>{
      const d=document.getElementById('guidedRecoveryOffer');
      document.getElementById('guidedRecoveryUid').textContent='AABBCCDDEEFF';
      document.getElementById('guidedRecoveryDate').textContent='03.12.2026, 18:55:00';
      document.getElementById('guidedRecoveryProgress').textContent='8 / 10';d.showModal();
     });
     const dialog=page.locator('#'+id);
     assert.equal(await dialog.isVisible(),true);
     const metrics=await dialog.evaluate(d=>{
      const r=d.getBoundingClientRect();
      return {left:r.left,right:r.right,scrollWidth:d.scrollWidth,clientWidth:d.clientWidth,
       buttons:[...d.querySelectorAll('button')].filter(b=>!b.hidden).map(b=>{const x=b.getBoundingClientRect();return {left:x.left,right:x.right,width:x.width,scroll:b.scrollWidth,client:b.clientWidth};})};
     });
     assert.ok(metrics.left>=0&&metrics.right<=width+1,JSON.stringify(metrics));
     assert.ok(metrics.scrollWidth<=metrics.clientWidth+1,JSON.stringify(metrics));
     for(const b of metrics.buttons)assert.ok(b.left>=metrics.left&&b.right<=metrics.right+1&&b.width>0&&b.scroll<=b.client+1,JSON.stringify(b));
     await page.screenshot({path:'recovery-'+id+'-'+width+'-'+theme+'.png'});
     await dialog.evaluate(d=>d.close());
    }
   }
   // Exercise the real task click and modal with a sorted snapshot; stub only physical I/O.
   if(width===1280){
    await page.evaluate(()=>{
     // The browser runner cannot select a real archive directory. Mock that
     // filesystem boundary only; the actual recovery dialog and retry run unchanged.
     window.ELMOS_ARCHIVE.prepareCalibrationFolder=async()=>true;
     const actual=window.ELMOS_GUIDED_API,plan=ELMOS_GUIDED_PLAN.create({pCount:2,tCount:1,pmin:0,pmax:100,unit:'%',temperatures:[25],samples:12,outputLimit:30000});
     const reference={calUnitOther:'',calLoTemp:'25',calHiTemp:'25'};
     const body={hardwareUid:'AABBCCDDEEFF',savedAt:new Date().toISOString(),snapshot:{guided:{plan:JSON.parse(JSON.stringify(plan,(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v)),source:document.getElementById('calTempSource').value},draft:{points:[],reference}}};
     window.__recoveryTest={attempts:0};
     window.ELMOS_GUIDED_API={...actual,state:()=>({...actual.state(),chip:true,uid:'AABBCCDDEEFF',demo:false,activeArchive:false,points:[]}),hasRecoveryCheckpoint:()=>true,findRecoverySnapshots:async()=>({found:[{body,raw:'fixture'}],invalid:[]}),restoreRecoveryPoints:async()=>{window.__recoveryTest.attempts++;if(window.__recoveryTest.attempts===1)throw Error('Test: NVM-Prüfung fehlgeschlagen');return 'afe-restored'}};
     if(!window.ELMOS_GUIDED.isOpen())window.ELMOS_GUIDED.open();window.ELMOS_GUIDED.resetForHome();
    });
    await page.locator('[data-gw-task="calibration"]').click();
    await page.locator('#guidedRecoveryOffer').waitFor({state:'visible'});
    await page.locator('#guidedRecoveryResume').click();
    await page.waitForFunction(()=>document.getElementById('guidedRecoveryStatus').textContent.includes('Test: NVM-Prüfung fehlgeschlagen'));
    assert.equal(await page.locator('#guidedRecoveryOffer').isVisible(),true);
    await page.locator('#guidedRecoveryResume').click();
    await page.waitForFunction(()=>!document.getElementById('guidedRecoveryOffer').open&&!document.getElementById('gwPage4').hidden);
    assert.equal(await page.evaluate(()=>window.__recoveryTest.attempts),2);
   }
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close()}
 console.log('Recovery dialogs: 16 layout checks passed.');
})().catch(error=>{console.error(error);process.exitCode=1});
