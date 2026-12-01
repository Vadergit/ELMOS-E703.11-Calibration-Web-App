'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
function fixture({dir=null,allowed=false,abortFirst=false}={}){
 const S={dir},state={allowed,created:0,opened:0,closed:0,removed:0,picks:0,grants:0,gesture:false};
 const buttons=Object.fromEntries(['choose','grant','cancel','error'].map(k=>[k,{hidden:false,disabled:false,textContent:'',listeners:{},addEventListener(n,f){this.listeners[n]=f;}}]));
 const dialog={style:{},setAttribute(){},querySelector(s){return buttons[s.includes('choose')?'choose':s.includes('grant')?'grant':s.includes('cancel')?'cancel':'error'];},addEventListener(){},showModal(){state.opened++;},close(){state.closed++;},remove(){state.removed++;}};
 const document={createElement(){state.created++;return dialog;},body:{append(){}}};
 const permitted=async()=>state.allowed;
 const chooseFolder=async()=>{assert.equal(state.gesture,true,'Native picker requires direct click');state.picks++;if(abortFirst&&state.picks===1)throw Object.assign(Error('cancelled'),{name:'AbortError'});S.dir={name:'Prüfarchiv'};state.allowed=true;};
 const grantFolderAccess=async()=>{assert.equal(state.gesture,true);state.grants++;state.allowed=true;};
 const source=read('archive.js'),start=source.indexOf(' function requestCalibrationFolder(){'),end=source.indexOf(' async function ensureFolder(){',start);
 assert.ok(start>=0&&end>start);
 const prepare=new Function('S','document','permitted','folderBusy','chooseFolder','grantFolderAccess',source.slice(start,end)+';return prepareCalibrationFolder;')(S,document,permitted,()=>false,chooseFolder,grantFolderAccess);
 async function click(key){state.gesture=true;const result=buttons[key].listeners.click();state.gesture=false;await result;}
 return {prepare,click,state,buttons};
}
test('Existing writable archive does not prompt',async()=>{const f=fixture({dir:{name:'A'},allowed:true});assert.equal(await f.prepare(),true);assert.equal(f.state.opened,0);});
test('Missing archive opens dialog; picker runs from explicit click and continues',async()=>{const f=fixture();const p=f.prepare();await Promise.resolve();assert.equal(f.state.opened,1);assert.equal(f.state.picks,0);assert.equal(f.buttons.grant.hidden,true);await f.click('choose');assert.equal(await p,true);assert.equal(f.state.removed,1);});
test('Remembered folder can be granted directly from modal',async()=>{const f=fixture({dir:{name:'A'}});const p=f.prepare();await Promise.resolve();assert.equal(f.buttons.grant.hidden,false);await f.click('grant');assert.equal(await p,true);assert.equal(f.state.grants,1);});
test('Cancelling native picker keeps modal open for a new attempt',async()=>{const f=fixture({abortFirst:true});const p=f.prepare();await Promise.resolve();await f.click('choose');assert.match(f.buttons.error.textContent,/Ordnerwahl abgebrochen/);assert.equal(f.state.closed,0);await f.click('choose');assert.equal(await p,true);});
test('Cancelling dialog rejects start rather than bypassing archiving',async()=>{const f=fixture();const p=f.prepare();await Promise.resolve();const rejected=assert.rejects(p,/Abgleich wurde nicht gestartet/);await f.click('cancel');await rejected;assert.equal(f.state.picks,0);});
test('Archive access precedes sensor restart and temperature AFE follows bridge controls',()=>{const s=read('guided.js'),next=s.slice(s.indexOf(' async function next('));assert.ok(next.indexOf('await window.ELMOS_ARCHIVE.prepareCalibrationFolder()')>=0);assert.ok(next.indexOf('await window.ELMOS_ARCHIVE.prepareCalibrationFolder()')<next.indexOf('await window.ELMOS_GUIDED_API.prepareNewCalibration('));assert.ok(s.includes('<div id="gwAFEPanel"></div><div id="gwPtcControls"></div>'));});
test('PTC model and diagnostic details start collapsed, essential action precedes details',()=>{const s=read('temperature-beta/ptc-dev-integrated.js');const setup=s.split('\n').find(x=>x.includes("$('gwPtcSetup').innerHTML=")),controls=s.split('\n').find(x=>x.includes(" $('gwPtcControls').innerHTML="));assert.ok(setup.indexOf('<details id="gwTempAdvanced">')<setup.indexOf('id="gwPtcFields"'));assert.ok(setup.indexOf('<details id="gwTempAdvanced">')<setup.indexOf("field('minTemp'"));assert.ok(controls.indexOf('id="gwPtcConfigure"')<controls.indexOf('<details id="gwPtcDiagnosticDetails">'));assert.ok(controls.indexOf('id="gwPtcLiveWarning"')<controls.indexOf('<details id="gwPtcDiagnosticDetails">'));});
