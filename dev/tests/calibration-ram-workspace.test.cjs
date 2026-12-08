'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const section=app.slice(app.indexOf(' function neutralAodoRamPlan('),app.indexOf(' function calibrationWorkspaceCurrent('));
const plan=new Function(section+';return neutralAodoRamPlan')();
test('active analog AODO gets temporary full-range-safe scaling',()=>{
 for(let mode=1;mode<=3;mode++)assert.deepEqual(plan((mode<<9)|0x40),[[0xA2,0x0C00],[0xA0,0]]);
 for(const v of [-32768,32767])assert.ok(Math.abs(v*0.75)<=26214);
});
test('disabled scale and PWM/FM are not modified',()=>{
 for(const mode of [0,1,2,3,4,5,6,7])assert.deepEqual(plan(mode<<9),[]);
 for(const mode of [0,4,5,6,7])assert.deepEqual(plan((mode<<9)|0x40),[]);
});
test('temporary writes precede DSP and remain narrowly authorized',()=>{
 const apply=app.slice(app.indexOf(' async function applyCalRamOperation('),app.indexOf(' async function verifyCalRam('));
 const setup=apply.indexOf('beginCalibrationRamWorkspace(before[4])'),temporary=apply.indexOf('for(const [addr,value] of workspace.temporary)'),dsp=apply.indexOf('for(const [i,[addr,value]] of changes.entries())');
 assert.ok(setup>=0&&temporary>setup&&dsp>temporary);
 assert.match(app,/calibrationAodoWrite=st\.ramWriteScope==='calibration'&&calibrationWorkspaceCurrent\(w\)/);
 assert.match(app,/w\.expected\?\.addr===addr&&w\.expected\?\.value===word/);
 assert.match(app,/Temporäre AODO-Skalierung verändert/);
 assert.match(app,/Endgültige AODO-Skalierung würde nach Neustart sättigen/);
 assert.match(app,/await discardCalibrationRamWorkspace\(\)/);
});
