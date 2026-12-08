const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const logo=require('../report-logo.js');
const storage=()=>{const values=new Map();return {getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}};
const png='data:image/png;base64,iVBORw0KGgo=';
test('saved logo survives a new read, preserves status and can be removed',()=>{
 const store=storage(),status='<b>OK</b>';
 assert.match(logo.read(store),/^data:image\/png;base64,/);
 assert.ok(logo.headerStatus(status,store).includes(logo.read(store)));
 logo.save(png,store);
 assert.equal(logo.read(store),png);
 assert.ok(logo.headerStatus(status,store).includes(png));
 assert.ok(logo.headerStatus(status,store).includes(status));
 logo.remove(store);assert.equal(logo.headerStatus(status,store),status);assert.equal(logo.read(store),'');assert.equal(logo.read(store),'');assert.equal(logo.restore,undefined);
});
test('non-PNG and unsafe logo data are not persisted',()=>{
 const store=storage();logo.save(png,store);
 assert.throws(()=>logo.save('data:image/svg+xml;base64,AAAA',store));
 assert.throws(()=>logo.save('data:image/png;base64,ABC" onerror="x',store));
 assert.equal(logo.read(store),png);
});
test('stable and automation PDF headers share the optional logo renderer',()=>{
 for(const file of ['calibration-report.js','verification-report.js','logging-report.js','beta-runtime/calibration-report.js','beta-runtime/verification-report.js']){
  const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  assert.doesNotThrow(()=>new Function(source));
  assert.match(source,/ELMOS_REPORT_LOGO\.headerStatus/);
 }
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 assert.match(html,/id="reportLogoInput"/);
 assert.match(html,/report-logo\.js\?v=/);
});

test('there is no restore-logo button or default reset in the application',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 assert.doesNotMatch(html,/id="reportLogoDefault"/);
});
