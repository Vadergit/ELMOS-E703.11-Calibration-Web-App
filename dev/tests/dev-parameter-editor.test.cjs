'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),O=require('../dev/eeprom-config-overview.js');
test('editor masks preserve other bits and keep independent sources',()=>{const n=Array(64).fill(0);n[18]=0xc055;n[20]=0xfabc;const ram={18:0xc066,20:0x2abc};const a=O.planEdits(n,{'1-Wire-Startfenster':2,'I²C-Signalfilter':0});assert.equal(a.after[18],0xe055);assert.equal(a.after[20],0xeabc);assert.equal(n[18],0xc055);assert.equal(O.planEdits(ram,{'1-Wire-Startfenster':1}).after[18],0xd066);});
test('reject unknown fields, reserved codes, missing RAM and invalid values',()=>{const n=Array(64).fill(0);for(const edits of [{'Factory':1},{'PGA2':15},{'Temperaturquelle':1},{'Brückenspannung SVDD':3},{'S0':1},{'Benutzerkennung':-1}])assert.throws(()=>O.planEdits(n,edits));assert.throws(()=>O.planEdits({}, {'1-Wire-Startfenster':1}));});
test('shared register edits combine, CRC only in NVM',()=>{const n=Array(64).fill(0);n[16]=0x200;n[17]=4;n[19]=0x980;n[28]=0x800;n[27]=0xc00;const cal={crc8:()=>0,crc16:w=>w[18]?123:0,oneWireStartupStatus:()=>({ok:true,errors:[]})};const p=O.nvmEditorPlan(cal,n,{'1-Wire-Startfenster':1,'EOC:0':1});assert.equal(p.after[18],0x1001);assert.equal(p.after[63],123);assert.equal(p.changes.length,2);assert.equal(n[63],0);});
test('known filter profile sets exactly three words and preserves all other words',()=>{const n=Array(64).fill(0);const p=O.planEdits(n,{'ADC-Filter':35});assert.equal(p.after[24],0x59a3);assert.equal(p.after[25],0x319a);assert.equal(p.after[26],0x1f4);assert.equal(p.changes.length,3);assert.equal(p.after[23],0);});
test('signed limit and error values preserve neighbouring fields',()=>{const n=Array(64).fill(0);n[59]=3;n[60]=1;n[62]=0x5500;const p=O.planEdits(n,{'Limit unten (DSP-Digits)':-400,'Unterer Ersatzwert (%)':-50});assert.equal(p.after[59],0xfe73);assert.equal(p.after[62],0x55c0);});
test('guard last access path and factory data',()=>{const n=Array(64).fill(0);n[27]=0xc00;n[28]=0x800;const cal={crc8:()=>0,crc16:()=>0,oneWireStartupStatus:()=>({ok:false,errors:['PLC disabled']})};assert.throws(()=>O.nvmEditorPlan(cal,n,{'1-Wire-Startfenster':3}));assert.throws(()=>O.planEdits(n,{'CRC16':1}));});

test('preview is separate from validated write plan and does not mutate its sources',()=>{const n=Array(64).fill(0);const changes={'Ausgangsbegrenzung':1,'Limit unten (DSP-Digits)':400,'Limit oben (DSP-Digits)':-400};const p=O.previewEdits(n,changes);assert.equal(p[16],128);assert.equal(n[16],0);assert.throws(()=>O.planEdits(n,changes));});
test('compact editing renders value buttons instead of persistent inputs',()=>{
 const old=global.document;const make=tag=>({tagName:tag,children:[],textContent:'',className:'',title:'',appendChild(x){this.children.push(x);return x;},replaceChildren(...x){this.children=x;},setAttribute(){},addEventListener(){},classList:{add(){}}});
 try{global.document={createElement:make};const n=Array(64).fill(0),root=make('main');n[18]=0;
  O.render(root,n,{18:0},null,{enabled:true,busy:false,edits:{saved:{'1-Wire-Startfenster':2},ram:{}}});
  const all=x=>[x,...x.children.flatMap(all)];const nodes=all(root);assert.equal(nodes.filter(x=>x.tagName==='select'||x.tagName==='input').length,0);
  assert.equal(nodes.filter(x=>x.tagName==='button'&&x.textContent==='200 ms').length,1);
  assert.equal(nodes.filter(x=>x.tagName==='button'&&x.textContent==='4 ms').length,1);
 }finally{global.document=old;}
});

test('standard editor and independent read controls in both builds',()=>{
 const fs=require('node:fs'),path=require('node:path');
 for(const prefix of ['', 'dev/']){
  const read=p=>fs.readFileSync(path.join(__dirname,'..',prefix+p),'utf8');
  const h=read('index.html'),e=read('expert.js'),a=read('app.js');
  assert.equal(h.includes('id="parameterEditorActions" hidden'),false);
  for(const id of ['parameterReadNvm','parameterReadRam','parametersavedWrite','parameterramWrite'])assert.equal(h.includes('id="'+id+'"'),true);
  assert.equal(e.includes("$('parameterReadNvm').addEventListener('click',refreshParameterNvm)"),true);
  assert.equal(e.includes("$('parameterReadRam').addEventListener('click',refreshParameterRam)"),true);
  assert.equal(a.includes("return $('expertMode').checked&&factoryResetEligible(requireCold)"),false);
  assert.equal(a.includes("if(verified)st.nvmSessionOriginal=null"),true);
 }
});
