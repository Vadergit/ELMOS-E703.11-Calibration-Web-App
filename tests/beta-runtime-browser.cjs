'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({headless:true});try{
 const combos=[{}, {autoAfe:true},{autoCalibration:true,dpi:true},{pressureVerify:true,pace:true},{pressureLog:true,dpi:true},{climateCal:true,cts:true},{climateVerify:true,cts:true},{climateLog:true,cts:true},{autoAfe:true,autoCalibration:true,pressureVerify:true,pressureLog:true,climateCal:true,climateVerify:true,climateLog:true,dpi:true,pace:true,cts:true}];
 for(const flags of combos){const page=await browser.newPage();const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(r.url()));await page.addInitScript(f=>{localStorage.setItem('elmos.beta.flags.v1',JSON.stringify({master:Object.keys(f).length>0,flags:f}))},flags);
  await page.goto('http://127.0.0.1:8765/',{waitUntil:'load'});await page.waitForFunction(()=>window.ELMOS_GUIDED_API?.state&&document.querySelector('#betaFeatureSettings'));await page.waitForTimeout(150);
  const got=await page.evaluate(()=>({afe:!!window.ELMOS_GUIDED_AUTO_AFE,cal:!!document.querySelector('#acDialog'),test:!!document.querySelector('#atDialog'),climate:!!document.querySelector('#clDialog'),chooser:!!document.querySelector('#autoTaskChooser'),active:window.ELMOS_BETA.active}));
  const expected={afe:!!flags.autoAfe,cal:!!flags.autoCalibration,test:!!(flags.pressureVerify||flags.pressureLog),climate:!!(flags.climateCal||flags.climateVerify||flags.climateLog),chooser:!!(flags.pressureVerify||flags.pressureLog||flags.climateVerify||flags.climateLog),active:Object.keys(flags).length>0};assert.deepEqual(got,expected);assert.deepEqual(errors,[],JSON.stringify(flags));if(!expected.active)assert.ok(!requests.some(x=>x.includes('/beta-runtime/')));await page.close();
 }
 console.log('Nine real browser startup and isolation cases passed.');
 }finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
