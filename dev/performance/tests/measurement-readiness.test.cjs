'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),C=require('../calibration.js');
function blank(){const w=Array(64).fill(0);w[16]=0x1214;w[17]=0x6C06;w[18]=0xC000;w[19]=0x099F;w[28]=0x0800;w[29]=0x1154;w[32]=0x1000;w[51]=0x0F4D;w[52]=0xBC8E;w[53]=0xFC54;w[15]=C.crc8(w)<<8;w[63]=C.crc16(w);return w;}
const ram={4:0x1214,14:0,28:0x0800,30:0x1154};
test('factory reset pressure ADC and period are proactively enabled in RAM',()=>{const w=blank(),copy=w.slice();const p=C.measurementActivationPlan(w,ram,{allowChanges:true});assert.deepEqual(p.changes,[[4,0x1214,0x1216],[14,0,1]]);assert.deepEqual(w,copy);assert.equal(p.en&12,4);});
test('internal temperature ADC activation preserves all other bits; pressure-only leaves temperature untouched',()=>{const w=blank();w[16]&=~12;w[63]=C.crc16(w);const r={...ram,4:w[16]};const p=C.measurementActivationPlan(w,r,{allowChanges:true,temperature:true});assert.equal(p.en,0x1216);assert.equal(C.measurementActivationPlan(w,r,{allowChanges:true}).en,0x1212);assert.throws(()=>C.measurementActivationPlan(w,{...r,30:0x1155},{allowChanges:true,temperature:true}));});
test('no silent activation for unverified or nonblank pressure profile',()=>{const w=blank();assert.throws(()=>C.measurementActivationPlan(w,ram));w[33]=1;w[63]=C.crc16(w);assert.throws(()=>C.measurementActivationPlan(w,ram,{allowChanges:true}));});
test('already active profile needs no writes and single measurement stays supported',()=>{const w=blank();w[16]=0x1216;w[21]=2;w[63]=C.crc16(w);assert.deepEqual(C.measurementActivationPlan(w,{...ram,4:w[16],14:2},{allowSingleMeasurement:true}).changes,[]);});

test('readiness gate is before AFE / pressure samples and temperature probe; never writes CM',()=>{
 const app=require('node:fs').readFileSync('app.js','utf8');
 const body=app.slice(app.indexOf('async function ensureCalibrationMeasurementReady('),app.indexOf('async function calibrationPreflight('));
 assert.match(body,/measurementActivationPlan/);assert.match(body,/waitFlag\(2,'ADC_S'\)/);assert.match(body,/waitFlag\(4,'ADC_T'\)/);assert.match(body,/send\(0x22,0x7BBA\)/);assert.match(body,/send\(0x22,0x8B93\)/);assert.doesNotMatch(body,/0x4E|0x4A|0xA300/);
 assert.match(app,/await ensureCalibrationMeasurementReady\(\);\s*onPhase\?\.\('ADC-Filter prüfen'\);\s*if\(!preferSeriesFilter\)/);
 assert.match(app,/await ensureCalibrationMeasurementReady\(\{temperature:!pressureOnlyCalibration\(\)&&selectedTemperatureSource\(\)==='internal'\}\);\s*await calibrationPreflight\(\)/);
});
