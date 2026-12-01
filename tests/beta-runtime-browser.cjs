'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({headless:true});try{
 const combos=[{}, {autoAfe:true},{autoCalibration:true,dpi:true},{pressureVerify:true,pace:true},{pressureLog:true,dpi:true},{climateCal:true,cts:true},{climateVerify:true,cts:true},{climateLog:true,cts:true},{autoAfe:true,autoCalibration:true,pressureVerify:true,pressureLog:true,climateCal:true,climateVerify:true,climateLog:true,dpi:true,pace:true,cts:true}];
 for(const flags of combos){const page=await browser.newPage();const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(r.url()));await page.addInitScript(f=>{localStorage.setItem('elmos.beta.flags.v1',JSON.stringify({master:Object.keys(f).length>0,flags:f}))},flags);
  await page.goto('http://127.0.0.1:8765/',{waitUntil:'load'});await page.waitForFunction(()=>window.ELMOS_GUIDED_API?.state&&document.querySelector('#betaFeatureSettings'));await page.waitForTimeout(150);
  const got=await page.evaluate(()=>({afe:!!window.ELMOS_GUIDED_AUTO_AFE,cal:!!document.querySelector('#acDialog'),test:!!document.querySelector('#atDialog'),climate:!!document.querySelector('#clDialog'),chooser:!!document.querySelector('#autoTaskChooser'),active:window.ELMOS_BETA.active}));
  const expected={afe:!!flags.autoAfe,cal:!!flags.autoCalibration,test:!!(flags.pressureVerify||flags.pressureLog),climate:!!(flags.climateCal||flags.climateVerify||flags.climateLog),chooser:!!(flags.pressureVerify||flags.pressureLog||flags.climateVerify||flags.climateLog),active:Object.keys(flags).length>0};assert.deepEqual(got,expected);assert.deepEqual(errors,[],JSON.stringify(flags));if(!expected.active)assert.ok(!requests.some(x=>x.includes('/beta-runtime/')));await page.close();
 }
 // Exercise real controls, without addInitScript or direct preference writes.
 const context=await browser.newContext();
 const page=await context.newPage();const origin='http://127.0.0.1:8765/';
 async function settings(p){
  await p.waitForFunction(()=>window.ELMOS_GUIDED_API?.state&&document.querySelector('#betaFeatureSettings'));
  const panel=p.locator('#settingsPanel');if(!await panel.isVisible())await p.locator('#settingsOpen').click();
  await panel.waitFor({state:'visible'});
 }
 const master=p=>p.locator('#betaFeatureSettings').getByRole('checkbox',{name:'Beta-Funktionen freischalten',exact:true});
 const afe=p=>p.locator('#betaFeatureSettings').getByRole('checkbox',{name:'Automatischer AFE-Abgleich',exact:true});
 const pressure=p=>p.locator('#betaFeatureSettings').getByRole('checkbox',{name:'Automatisierter Sensorabgleich'.replace('Automatisierter','Automatischer'),exact:true});
 const dpi=p=>p.locator('#betaFeatureSettings').getByRole('checkbox',{name:'DPI 520',exact:true});
 await page.goto(origin);await settings(page);
 assert.equal(await master(page).isChecked(),false);
 await master(page).check();await afe(page).check();await pressure(page).check();await dpi(page).check();
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('elmos.beta.flags.v1')).master),true);
 assert.equal(await page.evaluate(()=>window.ELMOS_BETA.active),false,'live runtime must not switch before reload');
 await page.reload();await settings(page);
 assert.equal(await master(page).isChecked(),true);assert.equal(await afe(page).isChecked(),true);assert.equal(await pressure(page).isChecked(),true);assert.equal(await dpi(page).isChecked(),true);
 assert.equal(await page.evaluate(()=>window.ELMOS_BETA.on('autoAfe')&&window.ELMOS_BETA.on('autoCalibration')),true);
 await page.close();
 const revisit=await context.newPage();await revisit.goto(origin);await settings(revisit);
 assert.equal(await master(revisit).isChecked(),true);assert.equal(await afe(revisit).isChecked(),true);
 // Restore persisted browser storage in a new context, equivalent to restarting with the same saved site data.
 const state=await context.storageState();await context.close();const restarted=await browser.newContext({storageState:state});const p=await restarted.newPage();
 await p.goto(origin);await settings(p);assert.equal(await master(p).isChecked(),true);assert.equal(await dpi(p).isChecked(),true);
 await master(p).uncheck();await p.reload();await settings(p);assert.equal(await master(p).isChecked(),false);assert.equal(await p.evaluate(()=>window.ELMOS_BETA.active),false);
 await master(p).check();assert.equal(await afe(p).isChecked(),true);assert.equal(await dpi(p).isChecked(),true);
 await p.reload();await settings(p);assert.equal(await master(p).isChecked(),true);assert.equal(await p.evaluate(()=>window.ELMOS_BETA.on('autoAfe')),true);
 // A startup fallback must not misrepresent or erase the saved preference.
 await p.evaluate(()=>sessionStorage.setItem('elmos.beta.startup-failed.v1','1'));await p.reload();await settings(p);
 assert.equal(await master(p).isChecked(),true);assert.equal(await afe(p).isChecked(),true);assert.equal(await p.evaluate(()=>window.ELMOS_BETA.active),false);
 await p.locator('#betaFeatureSettings').getByRole('button',{name:'Jetzt neu laden'}).click();await p.waitForFunction(()=>window.ELMOS_BETA?.on('autoAfe'));await settings(p);assert.equal(await master(p).isChecked(),true);
 const modeResult=await p.evaluate(()=>{
  const manual=document.querySelector('#gwAutoAfeMode [data-afe-mode="manual"]'),auto=document.querySelector('#gwAutoAfeMode [data-afe-mode="auto"]');
  if(!manual||!auto)throw Error('AFE mode switch missing');
  const before=[manual.getAttribute('aria-pressed'),auto.getAttribute('aria-pressed'),document.querySelector('#gwAutoAfePanel').hidden];
  auto.click();const after=[manual.getAttribute('aria-pressed'),auto.getAttribute('aria-pressed'),document.querySelector('#gwAutoAfePanel').hidden];
  auto.click();const same=auto.getAttribute('aria-pressed');manual.click();const back=[manual.getAttribute('aria-pressed'),auto.getAttribute('aria-pressed'),document.querySelector('#gwAutoAfePanel').hidden];
  return {before,after,same,back};
 });
 assert.deepEqual(modeResult,{before:['true','false',true],after:['false','true',false],same:'true',back:['true','false',true]});
 await restarted.close();
 console.log('Nine browser startup cases plus real UI save, refresh, revisit, restored storage, master toggle and fallback retry passed.');
 }finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
