'use strict';
const test=require('node:test'),a=require('node:assert/strict'),P=require('./plc-handshake-core.js');
const raw='# HS MODE=3 OK=1 ELAPSED_US=10000 BAUD=100000 UID=001122334455 FRAMES=1 TOTAL_FRAMES=1 EDGES=4 RMT=1 POWER=1 MISSED=0 ARM_ERRORS=0 CONFIG_ERRORS=0 FRAME_OVERFLOW=0 EDGE_OVERFLOW=0 POWER_OVERFLOW=0 RESTORED=1 CLEANUP=ESP_OK CPU_HZ=160000000 RMT_HZ=4000000 NVM_WRITES=0\n# HS RESULT # PLC ACCESS ADDR=6C\n# HP 0 10 1\n# HF 0 10 11 15 20 100000 0 4 2 0 0 2 1 026D380A\n# HE 0 160 1\n# HE 1 320 0\n# HE 2 480 1\n# HE 3 640 0\n# HC 0 0 3 1 0\n# HR 0 0 4 0 4 1\n# HR 0 1 4 0 4 1\n# HR 0 2 4 0 0 0\n# HS END\n:\n';
test('parse and compare independent per-frame time bases',()=>{const r=P.parse(raw,3);a.equal(r.ok,true);a.equal(r.complete,true);a.equal(r.frames[0].bytes,'026D380A');const t=P.tracks(r,r.frames[0]);a.equal(t.length,2);a.equal(P.compare(...t).match,4)});
test('overlap not complete',()=>a.equal(P.parse(raw.replace('# HC 0 0 3 1 0','# HC 0 0 3 1 1'),3).complete,false));
test('missing data rejected',()=>a.throws(()=>P.parse(raw.replace('# HE 1 320 0\n',''),3)));
test('A failure is not an attribution to logger',()=>a.match(P.summary([{ok:false},{ok:true},{ok:true},{ok:true}]),/Referenz/));
test('partial mode still not approved',()=>a.match(P.summary(Array.from({length:4},(_,i)=>({ok:true,uid:'a',complete:i!==2}))),/unvollständig/));

test('V3 direct and dual shared GPIO samples, no RMT allocation',()=>{const v=raw.replace('RMT=1','RMT=0').replace('NVM_WRITES=0','NVM_WRITES=0 TRACE=GPIO_POLL').replace('0 0 2 1 026D','0 -1 0 1 026D').replaceAll(/# H[CR] [^\n]+\n/g,'').replaceAll(/(# HE \d+ \d+) 1\n/g,'$1 3\n');const r=P.parse(v,3);a.equal(r.complete,true);const t=P.tracks(r,r.frames[0]);a.equal(t.length,2);a.deepEqual(t[0].edges,t[1].edges);a.equal(t[1].relative,false);a.equal(P.parse(v.replaceAll(/(# HE \d+ \d+) 3\n/g,'$1 1\n'),3).complete,false);});

const S=require('./plc-handshake-stress-core.js');
test('stress summary pairs by alternating mode and same retry only',()=>{const rows=[{mode:0,ok:true,uid:'a',us:1000,retry:1,baud:125000,heap:900,largest:800},{mode:2,ok:true,uid:'a',us:1002,retry:1,baud:125000,heap:899,largest:800},{mode:2,ok:true,uid:'a',us:3000,retry:2,baud:125000,heap:899,largest:800},{mode:0,ok:true,uid:'a',us:1000,retry:1,baud:125000,heap:899,largest:800}];const s=S.summarize(rows);a.equal(s.pairedSameRetryCount,1);a.equal(s.pairedMaxAbsoluteDeltaUs,2);a.equal(s.by[1].passed,2);a.equal(s.hardwareRelease,false);a.equal(s.edgeLossMeasurable,false)});
test('stress rejects incomplete safety evidence and does not claim lossless capture',()=>{const r=S.assess({mode:2,ok:true,complete:true,f:{NVM_WRITES:'0',RESTORED:'0'},frames:[],edges:[]});a.equal(r.ok,false);a.equal(r.missedEdges,null);a.ok(r.issues.length>=3)});
