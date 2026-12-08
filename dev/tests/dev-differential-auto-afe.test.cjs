'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../dev/guided-auto-afe.js');
const base={pga1:0,pga2:0,offset:0,bridgeInvert:0};
const vm=require('node:vm'),fs=require('node:fs');
function simulatedAfe(min='-100',max='100',unit='%'){
 const nodes=new Map(),buttons=['manual','auto'].map(mode=>({dataset:{afeMode:mode},attrs:{},setAttribute(k,v){this.attrs[k]=v}}));
 function element(id){if(!nodes.has(id))nodes.set(id,{id,hidden:false,disabled:false,value:'',dataset:{},children:[],classList:{toggle(){}},replaceChildren(){this.children=[]},append(...xs){this.children.push(...xs)},setAttribute(){},addEventListener(){},querySelectorAll(){return buttons}});return nodes.get(id)}
 element('pmin').value=min;element('pmax').value=max;element('calUnit').value=unit;
 const document={getElementById:element,createElement:()=>element(Symbol()),activeElement:null};
 let pressure=0,writes=0,reads=0,points=[];
 const session={chip:true,uid:'A',session:1,afe:{...base},svdd:0,filter:[1,2,3],backupVerified:true,demo:false};
 const window={confirm:()=>true,ELMOS_GUIDED_API:{autoSession:()=>({...session,afe:{...session.afe},filter:session.filter.slice()}),state:()=>({points,calStaged:false,nvmDone:false,connectionBusy:false}),autoSetSupply:async(_,v)=>{writes++;session.svdd=v},autoSetGain:async(_,g)=>{writes++;session.afe={...g};return {...g}},autoAfeSample:async(_,g)=>{reads++;const x=(pressure?300:-300)*(g.bridgeInvert?-1:1);return {adc:Math.max(-32768,Math.min(32767,Math.round((x*M.g1[g.pga1]+g.offset*3500)*M.g2[g.pga2]))),stable:true}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../dev/guided-auto-afe.js'),'utf8'),{window,document});
 const ui=window.ELMOS_GUIDED_AUTO_AFE;ui.mount();
 return {ui,session,element,buttons,counts:()=>[reads,writes],setPoints:p=>{points=p},async capture(p){pressure=p;element('gwAutoAfeCapture').onclick();for(let i=0;i<100&&ui.isBusy();i++)await new Promise(resolve=>setImmediate(resolve));assert.equal(ui.isBusy(),false);},switch(mode){buttons.find(b=>b.dataset.afeMode===mode).onclick();}};
}

test('Signed percentage Auto-AFE uses actual endpoints and finishes at minimum',async()=>{
 const f=simulatedAfe();
 assert.equal(f.element('gwAutoAfePressure').textContent,'-100 % Druck');
 assert.equal(f.element('gwAutoAfeCapture').textContent,'-100 % aufnehmen');
 await f.capture(0);assert.equal(f.element('gwAutoAfePressure').textContent,'100 % Druck');
 await f.capture(1);assert.equal(f.element('gwAutoAfePressure').textContent,'-100 % Druck');
 await f.capture(0);assert.equal(f.ui.ready(),true,f.element('gwAutoAfeError').textContent);
 assert.equal(f.ui.completedAtLow(),true);
 const grid=f.element('gwAutoAfeSummary').children[1];
 assert.ok(grid.children.some(x=>x.children[0].textContent==='ADC_S · -100 %'));
 assert.ok(grid.children.some(x=>x.children[0].textContent==='ADC_S · 100 %'));
});
test('Changing reference range invalidates verification without hardware I/O',async()=>{
 const f=simulatedAfe('-100','100','mbar');
 for(const p of [0,1,0])await f.capture(p);
 assert.ok(f.ui.ready());const before=f.counts();f.element('pmin').value='-250';f.ui.sync();
 assert.equal(f.ui.ready(),false);assert.equal(f.element('gwAutoAfePressure').textContent,'-250 mbar Druck');assert.deepEqual(f.counts(),before);
});
test('Standard percent, asymmetric and custom-unit references; invalid bounds block capture',async()=>{
 const f=simulatedAfe('0','100','%');assert.equal(f.element('gwAutoAfePressure').textContent,'0 % Druck');await f.capture(0);assert.equal(f.element('gwAutoAfePressure').textContent,'100 % Druck');
 const q=simulatedAfe('-1','5','bar');assert.equal(q.element('gwAutoAfePressure').textContent,'-1 bar Druck');await q.capture(0);assert.equal(q.element('gwAutoAfePressure').textContent,'5 bar Druck');
 const c=simulatedAfe('-3','3','custom');c.element('calUnitOther').value='mmH₂O';c.ui.sync();assert.equal(c.element('gwAutoAfePressure').textContent,'-3 mmH₂O Druck');
 const b=simulatedAfe('100','-100','mbar');assert.equal(b.element('gwAutoAfeCapture').disabled,true);await b.capture(0);assert.deepEqual(b.counts(),[0,0]);
});
