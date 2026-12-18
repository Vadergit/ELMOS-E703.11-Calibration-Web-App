'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({headless:true});try{
 const combos=[{}, {autoAfe:true},{autoCalibration:true,dpi:true},{autoCalibration:true,pressureVerify:true,pressureLog:true,dpi:true},{pressureVerify:true,pace:true},{pressureLog:true,dpi:true},{climateCal:true,cts:true},{climateVerify:true,cts:true},{climateLog:true,cts:true},{autoAfe:true,autoCalibration:true,pressureVerify:true,pressureLog:true,climateCal:true,climateVerify:true,climateLog:true,dpi:true,pace:true,cts:true}];
 for(const flags of combos){const page=await browser.newPage();const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(r.url()));await page.addInitScript(f=>{if(window.top!==window||location.origin!=='http://127.0.0.1:8765')return;localStorage.setItem('elmos.beta.flags.v1',JSON.stringify({master:Object.keys(f).length>0,flags:f}))},flags);
  await page.goto('http://127.0.0.1:8765/',{waitUntil:'load'});await page.waitForFunction(()=>window.ELMOS_GUIDED_API?.state&&document.querySelector('#betaFeatureSettings'));await page.waitForTimeout(150);
  const got=await page.evaluate(()=>({afe:!!window.ELMOS_GUIDED_AUTO_AFE,cal:!!document.querySelector('#acDialog'),test:!!document.querySelector('#atDialog'),climate:!!document.querySelector('#clDialog'),chooser:!!document.querySelector('#autoTaskChooser'),active:window.ELMOS_BETA.active}));
  const expected={afe:true,cal:!!flags.autoCalibration,test:!!(flags.pressureVerify||flags.pressureLog),climate:!!(flags.climateCal||flags.climateVerify||flags.climateLog),chooser:!!(flags.pressureVerify||flags.pressureLog||flags.climateVerify||flags.climateLog),active:Object.keys(flags).some(k=>k!=='autoAfe')};assert.deepEqual(got,expected);const checkpointApi=await page.evaluate(()=>['saveGuidedAfeCheckpoint','saveGuidedProgress','hasRecoveryCheckpoint','recoveryCheckpointInfo','recoverySettings','prepareStandaloneOutput','saveCompletedSensorPreset'].map(k=>[k,typeof window.ELMOS_GUIDED_API[k]]));for(const [name,type] of checkpointApi)assert.equal(type,'function',name+' missing for '+JSON.stringify(flags));assert.deepEqual(errors,[],JSON.stringify(flags));// The compact layout intentionally centers a 32 px icon over both text rows.
  // Check actual alignment, separation and containment instead of the old 20 px title-row design.
  const geometry=await page.evaluate(()=>Array.from(document.querySelectorAll('#gwPage0 .gw-task-grid .gw-choice:not([hidden])')).filter(el=>el.getClientRects().length&&el.querySelector(':scope > .gw-choice-icon')&&el.querySelector(':scope > strong')).map(el=>{
   const rect=sel=>el.querySelector(sel)?.getBoundingClientRect(),icon=rect(':scope > .gw-choice-icon'),title=rect(':scope > strong'),detail=rect(':scope > small'),card=el.getBoundingClientRect();
   const textTop=Math.min(title.top,detail?.top??title.top),textBottom=Math.max(title.bottom,detail?.bottom??title.bottom),textLeft=Math.min(title.left,detail?.left??title.left),textRight=Math.max(title.right,detail?.right??title.right);
   return {id:el.id||el.dataset.gwTask||title.textContent,centerOffset:Math.abs((icon.top+icon.bottom-textTop-textBottom)/2),iconWidth:icon.width,iconHeight:icon.height,gap:textLeft-icon.right,textRowGap:detail?detail.top-title.bottom:0,inside:Math.min(icon.left-card.left,icon.top-card.top,card.bottom-icon.bottom,textTop-card.top,card.bottom-textBottom,card.right-textRight)};
  }));assert.ok(geometry.length>0);
  for(const card of geometry){
   assert.ok(card.centerOffset<=2,JSON.stringify(card));
   assert.equal(card.iconWidth,32,JSON.stringify(card));assert.equal(card.iconHeight,32,JSON.stringify(card));
   assert.ok(card.gap>=4&&card.textRowGap>=-0.5&&card.inside>=-0.5,JSON.stringify(card));
  }
  // Calibration and logging retain separate marked home cards. Verification now
  // uses the normal verification workspace and its gated automatic-mode toggle.
  const cards=await page.evaluate(()=>Array.from(document.querySelectorAll('#gwPage0 .gw-task-grid .automation-marked:not([hidden])')).map(el=>({id:el.id,display:getComputedStyle(el).display,tag:el.querySelector('strong .automation-tag')?.textContent,icon:!!el.querySelector('.gw-choice-icon')})));
  if(flags.autoCalibration)assert.ok(cards.some(c=>c.id==='acTile'),JSON.stringify(flags));
  if(flags.pressureLog||flags.climateLog)assert.ok(cards.some(c=>c.id==='autoLoggingHome'),JSON.stringify(flags));
  for(const {id,...c} of cards)assert.deepEqual(c,{display:'grid',tag:'BETA',icon:true},id);
  assert.equal(await page.locator('#autoVerifyHome').count(),0,'Verification uses the shared workspace');
  if(flags.pressureVerify||flags.climateVerify){
   await page.locator('#gwPage0 [data-gw-task="verification"]').click();
   await page.locator('#archiveWorkspace').waitFor({state:'visible'});
   const toggle=page.locator('#arAutoToggle');
   await toggle.waitFor({state:'visible'});
   assert.equal(await toggle.getAttribute('aria-pressed'),'false');
   await toggle.click();
   assert.equal(await toggle.getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('#arAutoSetup').isVisible(),true);
   assert.equal(await page.locator('#arAutoSafe').isChecked(),false);
   await toggle.click();
   assert.equal(await toggle.getAttribute('aria-pressed'),'false');
   assert.equal(await page.locator('#arAutoSetup').isVisible(),false);
   assert.deepEqual(errors,[],JSON.stringify(flags));
  }else assert.equal(await page.locator('#arAutoToggle').count(),0);
  if(!expected.active)assert.ok(!requests.some(x=>x.includes('/beta-runtime/')));await page.close();
 }
 // Exercise the actual auto-calibration tile, including moving existing fields
 // into the new nested measurement editor. No physical equipment is required.
 for(const flags of [{autoCalibration:true,dpi:true},{autoCalibration:true,dpi:true,climateCal:true,cts:true}]){
  const page=await browser.newPage(),errors=[],dialogs=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async d=>{dialogs.push(d.message());await d.dismiss()});
  await page.addInitScript(f=>{if(window.top!==window||location.origin!=='http://127.0.0.1:8765')return;localStorage.setItem('elmos.beta.flags.v1',JSON.stringify({master:true,flags:f}))},flags);
  await page.goto('http://127.0.0.1:8765/',{waitUntil:'load'});
  await page.locator('#acTile').click();
  await page.locator('#acDialog').waitFor({state:'visible'});
  await page.locator('#accTiles [data-group="measurement"]').click();
  await page.locator('#acMeasureMode').waitFor({state:'visible'});
  assert.equal(await page.locator('#acMin').isVisible(),true);
  assert.equal(await page.locator('#acMax').isVisible(),true);
  await page.locator('#acMeasureMode').selectOption('tk0');
  assert.equal(await page.locator('#acTemp2').isVisible(),true);
  await page.locator('#acMeasureMode').selectOption('pressure');
  await page.locator('#acStart').evaluate(el=>el.click());
  assert.match(await page.locator('#acStartHint').textContent(),/Sensoradapter verbinden|Verbindung oder Abgleich läuft/);
  assert.deepEqual(errors,[]);assert.deepEqual(dialogs,[]);
  await page.close();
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
 await master(page).check();await pressure(page).check();await dpi(page).check();
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('elmos.beta.flags.v1')).master),true);
 assert.equal(await page.evaluate(()=>window.ELMOS_BETA.active),false,'live runtime must not switch before reload');
 await page.reload();await settings(page);
 assert.equal(await master(page).isChecked(),true);assert.equal(await afe(page).count(),0);assert.equal(await pressure(page).isChecked(),true);assert.equal(await dpi(page).isChecked(),true);
 assert.equal(await page.evaluate(()=>!!window.ELMOS_GUIDED_AUTO_AFE&&window.ELMOS_BETA.on('autoCalibration')),true);
 await page.close();
 const revisit=await context.newPage();await revisit.goto(origin);await settings(revisit);
 assert.equal(await master(revisit).isChecked(),true);assert.equal(await afe(revisit).count(),0);
 // Restore persisted browser storage in a new context, equivalent to restarting with the same saved site data.
 const state=await context.storageState();await context.close();const restarted=await browser.newContext({storageState:state});const p=await restarted.newPage();
 await p.goto(origin);await settings(p);assert.equal(await master(p).isChecked(),true);assert.equal(await dpi(p).isChecked(),true);
 await master(p).uncheck();await p.reload();await settings(p);assert.equal(await master(p).isChecked(),false);assert.equal(await p.evaluate(()=>window.ELMOS_BETA.active),false);
 await master(p).check();assert.equal(await afe(p).count(),0);assert.equal(await dpi(p).isChecked(),true);
 await p.reload();await settings(p);assert.equal(await master(p).isChecked(),true);assert.equal(await p.evaluate(()=>window.ELMOS_BETA.on('autoCalibration')),true);
 // A startup fallback must not misrepresent or erase the saved preference.
 await p.evaluate(()=>sessionStorage.setItem('elmos.beta.startup-failed.v1','1'));await p.reload();await settings(p);
 assert.equal(await master(p).isChecked(),true);assert.equal(await afe(p).count(),0);assert.equal(await p.evaluate(()=>window.ELMOS_BETA.active),false);
 await p.locator('#betaFeatureSettings').getByRole('button',{name:'Beta-Start erneut versuchen',exact:true}).click();await p.waitForFunction(()=>window.ELMOS_BETA?.on('autoCalibration'));await settings(p);assert.equal(await master(p).isChecked(),true);
 const modeResult=await p.evaluate(()=>{
  const manual=document.querySelector('#gwAutoAfeMode [data-afe-mode="manual"]'),auto=document.querySelector('#gwAutoAfeMode [data-afe-mode="auto"]');
  if(!manual||!auto)throw Error('AFE mode switch missing');
  const before=[manual.getAttribute('aria-pressed'),auto.getAttribute('aria-pressed'),document.querySelector('#gwAutoAfePanel').hidden];
  manual.click();const after=[manual.getAttribute('aria-pressed'),auto.getAttribute('aria-pressed'),document.querySelector('#gwAutoAfePanel').hidden];
  manual.click();const same=manual.getAttribute('aria-pressed');auto.click();const back=[manual.getAttribute('aria-pressed'),auto.getAttribute('aria-pressed'),document.querySelector('#gwAutoAfePanel').hidden];
  return {before,after,same,back};
 });
 assert.deepEqual(modeResult,{before:['false','true',false],after:['true','false',true],same:'true',back:['false','true',false]});
 // Global Home works from classic, bridge and archive workspaces.
 const navContext=await browser.newContext(),navPage=await navContext.newPage();
 await navPage.goto(origin);await navPage.waitForFunction(()=>window.ELMOS_HOME_NAVIGATION&&window.ELMOS_GUIDED?.isOpen());
 const home=navPage.locator('#guidedHomeTop');
 await home.waitFor({state:'visible'});
 await navPage.locator('[data-gw-task="nvm"]').click();await navPage.locator('#guidedNvmWorkspace').waitFor({state:'visible'});const bridgeHome=navPage.locator('#guidedNvmWorkspace [data-workspace-home]');await bridgeHome.waitFor({state:'visible'});await bridgeHome.click();await navPage.locator('#gwPage0').waitFor({state:'visible'});
 await navPage.locator('[data-gw-task="archive"]').click();await navPage.locator('#archiveWorkspace').waitFor({state:'visible'});await navPage.locator('#archiveClose').click();await navPage.locator('#gwPage0').waitFor({state:'visible'});
 await navPage.evaluate(()=>window.ELMOS_HOME_NAVIGATION.requestClassic());await home.waitFor({state:'visible'});
 for(const n of [7,8,10]){await navPage.evaluate(n=>window.ELMOS_GUIDED_API.navigate(n),n);const local=navPage.locator('[data-panel="'+n+'"] [data-workspace-home]');await local.waitFor({state:'visible'});await local.click();await navPage.locator('#gwPage0').waitFor({state:'visible'});await navPage.evaluate(()=>window.ELMOS_HOME_NAVIGATION.requestClassic());}
 await home.click();await navPage.locator('#gwPage0').waitFor({state:'visible'});
 await navPage.locator('#gwConnectionToggle').click();await navPage.locator('#gwConnectionPage').waitFor({state:'visible'});
 // Compact layout deliberately hides the duplicate workspace Home button.
 // The permanent header control must remain reachable and leave diagnosis safely.
 assert.equal(await navPage.locator('#gwWorkspaceHome').isVisible(),false);
 await home.waitFor({state:'visible'});await home.click();await navPage.locator('#gwPage0').waitFor({state:'visible'});
 assert.equal(await navPage.locator('#gwConnectionPage').isVisible(),false);
 assert.equal(await navPage.locator('#guidedHomeConfirm').isVisible(),false);
 await navPage.evaluate(()=>window.ELMOS_HOME_NAVIGATION.requestClassic());await navPage.goto(origin+'index.html#aufgabenauswahl');await navPage.locator('#gwPage0').waitFor({state:'visible'});
 await navContext.close();
 await restarted.close();
 console.log('Ten browser startup cases plus real UI save, refresh, revisit, restored storage, master toggle and fallback retry passed.');
 }finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
