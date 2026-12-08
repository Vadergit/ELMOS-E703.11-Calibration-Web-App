'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../archive-core.js');
const words=n=>{const a=Array(64).fill(0);a[30]=n;return a};
const variants=[{kind:'NVM neu',uid:'0020ABCDEF12',words:words(510)},{kind:'NVM alt',uid:'0020ABCDEF12',words:words(6)}];
const data={format:'E70311-CALIBRATION-COMPLETE-v1',recordId:'uuid-123',nvmProgrammedAt:'2026-12-03T10:00:00Z',archiveRecord:{id:'uuid-123',label:'Drucksensor',verificationMetadata:{dutNumber:'DUT-510',tags:['Serie A'],tagAddress:'A-10'}}};
test('search indexes both actual NVM IDs and nested metadata',()=>{
 const m=C.comparisonFileMeta(data,variants,'alt/file.json',0);
 assert.deepEqual(m.ids,[510,6]);
 for(const [f,q] of [['userId','510'],['userId','0x01FE'],['userId','6'],['chipUid','00:20:AB:CD:EF:12'],['protocolId','uuid-123'],['dut','DUT-510'],['tags','serie a'],['addresses','A-10'],['date','2026-12-03'],['name','Drucksensor']])assert.equal(C.matchesComparisonFile(m,f,q),true,f);
 for(const [f,q] of [['userId','51'],['userId','0'],['userId','65536'],['all','51'],['dut','510'],['protocolId','uuid'],['chipUid','ABCDEF12']])assert.equal(C.matchesComparisonFile(m,f,q),false,f);
});
test('old files without metadata remain searchable by filename; no invented ID/date',()=>{
 const m=C.comparisonFileMeta(null,[{kind:'PSSC',words:{}}],'old.hex',42);
 assert.deepEqual(m.ids,[]);assert.equal(m.date,null);assert.equal(m.modified,42);
 assert.equal(C.matchesComparisonFile(m,'name','old.hex'),true);
 assert.equal(C.matchesComparisonFile(m,'userId','0'),false);
});
