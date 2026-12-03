const test=require('node:test'),assert=require('node:assert/strict');
const layout=require('../report-layout.js');
const photo='<section class="elmos-report-photos"><h2>Fotos</h2><div>Test</div></section>';
const html='<html><head></head><body><main><header>Header</header><h2>Results</h2>'+photo+'</main></body></html>';
test('layout presets are validated and persisted',()=>{const m=new Map(),s={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};layout.save({header:'ultra',photos:'top',photoSize:'small'},s);assert.deepEqual(layout.read(s),{header:'ultra',photos:'top',photoSize:'small',logoPosition:'beside-status',logoHeight:'12'});assert.equal(layout.normalize({header:'invalid'}).header,'current')});
test('photos can be moved without duplication or changing their content',()=>{const out=layout.decorate(html,{header:'side',photos:'top',photoSize:'small'});assert.ok(out.includes('</header>'+photo));assert.equal(out.split(photo).length,2);assert.ok(out.includes('max-height:120px'));assert.ok(out.includes('main .report-front{display:grid'));assert.ok(layout.decorate(html,{photos:'bottom'}).includes('<h2>Results</h2>'+photo));});
test('each layout adds CSS without altering report text',()=>{for(const header of ['current','compact','ultra','side']){const out=layout.decorate(html,{header});assert.ok(out.includes('id="report-layout-css"'));assert.ok(out.includes('<h2>Results</h2>'));}});

test('middle photos follow both metadata sections and precede measurements',()=>{
 const front='<div class="report-front"><section class="report-front-section"><h2>Sensor</h2><div class="grid">Data</div></section><section class="report-front-section"><h2>Conditions</h2><div class="grid">Limits</div></section></div>';
 const image=photo.replace('Test','$& literal caption');
 const src='<html><head></head><body><main><header>Header</header>'+front+'<h2>Results</h2>'+image+'</main></body></html>';
 const out=layout.decorate(src,{header:'side',photos:'middle'});
 assert.ok(out.includes(front+image+'<h2>Results</h2>'));
 assert.equal(out.split(image).length,2);
 assert.equal(layout.normalize({photos:'middle'}).photos,'middle');
 assert.ok(layout.decorate(html,{photos:'middle'}).includes('<h2>Results</h2>'+photo));
});

test('logo position and size are persisted and validated independently of the report header',()=>{
 const m=new Map(),s={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};
 layout.save({header:'ultra',logoPosition:'left',logoHeight:'24'},s);
 assert.equal(layout.read(s).logoPosition,'left');
 assert.equal(layout.read(s).logoHeight,'24');
 assert.match(layout.css(layout.read(s)),/\.report-brand-logo\{max-height:24mm!important\}/);
 assert.match(layout.css(layout.read(s)),/grid-column:1;grid-row:1;justify-self:start/);
 assert.match(layout.css({logoPosition:'center'}),/grid-column:2;grid-row:1;justify-self:center/);
 assert.equal(layout.normalize({logoPosition:'invalid',logoHeight:'999'}).logoPosition,'beside-status');
 assert.equal(layout.normalize({logoHeight:'999'}).logoHeight,'12');
});

test('logo can sit to the left of the status with independent height',()=>{
 const m=new Map(),s={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};
 layout.save({logoPosition:'beside-status',logoHeight:'12',header:'ultra'},s);
 const p=layout.read(s);assert.equal(p.logoPosition,'beside-status');assert.equal(p.logoHeight,'12');
 const css=layout.css(p);assert.match(css,/flex-direction:row!important;align-items:center!important/);assert.match(css,/max-height:12mm!important/);
 assert.doesNotMatch(layout.css({logoPosition:'right'}),/flex-direction:row!important/);
});

test('centered company logo shares one header row and stays at the physical center',()=>{
 for(const header of ['current','compact','ultra','side']){
  const css=layout.css({header,logoPosition:'center',logoHeight:'12'});
  assert.match(css,/grid-template-columns:minmax\(0,1fr\) minmax\(0,22%\) minmax\(0,1fr\);align-items:center/);
  assert.match(css,/grid-column:2;grid-row:1;justify-self:center/);
  assert.match(css,/div:first-child\{grid-column:1;grid-row:1\}/);
  assert.match(css,/report-brand-status\{grid-column:3;grid-row:1;justify-self:end/);
  assert.doesNotMatch(css,/grid-row:2/);
 }
});

test('top photos follow report identity',()=>{
 const identity='<section class="report-identity" aria-label="Identification"><div class="datum">DUT-0042</div></section>';
 const src=html.replace('</header>','</header>'+identity);
 assert.ok(layout.decorate(src,{photos:'top'}).includes('</header>'+identity+photo));
});

test('content preferences are independent, validated and keep false and zero',()=>{
 const m=new Map(),s={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};
 layout.save({header:'compact'},s);
 layout.saveContent({hidden:['chipUid','chipUid','bogus','reportId'],omitEmpty:true,columns:'3'},s);
 const p=layout.readContent(s);assert.deepEqual(p,{hidden:['chipUid','reportId'],omitEmpty:true,columns:'3'});
 assert.equal(layout.read(s).header,'compact');
 for(const label of ['Chip-UID','Chip UID','Sensor UID','Report ID'])assert.equal(layout.visible(label,'ABC',p),false);
 for(const value of [null,undefined,'',' – ',NaN])assert.equal(layout.visible('source',value,p),false);
 for(const value of [0,false,'0','0000'])assert.equal(layout.visible('userId',value,p),true);
 assert.equal(layout.dateRange('START','END',{hidden:['started'],omitEmpty:false}),'END');
 assert.equal(layout.reportTitle('ID','Title',p),'Title');
 assert.match(layout.css({},p),/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)!important/);
});
