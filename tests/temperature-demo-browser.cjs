'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('http://127.0.0.1:8765/demo-test-fixture',route=>route.fulfill({contentType:'text/html',body:'<html><body data-app-version="demo-test"><div id="workspace"><div class="gw-shell"></div></div></body></html>'}));
  await page.goto('http://127.0.0.1:8765/demo-test-fixture');
  await page.evaluate(()=>{window.ELMOS_GUIDED_API={state:()=>({demo:true,chip:true})};});
  await page.addScriptTag({url:'http://127.0.0.1:8765/temperature-only.js'});
  await page.evaluate(()=>ELMOS_TEMPERATURE_ONLY.open(document.getElementById('workspace')));
  const click=id=>page.locator('#'+id).click();
  const wait=id=>page.locator('#'+id).waitFor({state:'visible'});
  await click('toNext');await wait('toSourceStatus');await click('toNext');await wait('toCapture');
  await click('toCapture');
  await page.locator('#toDemoLink').evaluate(e=>e.closest('details').open=true);
  await click('toDemoLink');assert.equal(await page.locator('#toCapture').isDisabled(),true);
  await page.locator('#toDemoLink').evaluate(e=>e.closest('details').open=true);await click('toDemoLink');
  await wait('toSourceStatus');await click('toNext');await wait('toCapture');
  await click('toCapture');await click('toCapture');await wait('toVerifyNvm');
  await page.locator('#toDemoFail').evaluate(e=>e.closest('details').open=true);await page.locator('#toDemoFail').check();
  await click('toVerifyNvm');await wait('toVerificationPlots');assert.equal(await page.locator('#toSaveNvm').count(),0);
  await page.locator('#toDemoFail').evaluate(e=>e.closest('details').open=true);await page.locator('#toDemoFail').uncheck();await click('toVerifyNvm');await wait('toSaveNvm');
  assert.equal(await page.locator('#toVerificationPlots svg').count(),3);
  await click('toSaveNvm');await wait('toPostBoot');assert.equal(await page.locator('#toNext').isDisabled(),true);
  await click('toPostBoot');assert.equal(await page.locator('#toNext').isEnabled(),true);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
