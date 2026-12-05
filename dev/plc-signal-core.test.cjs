'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),P=require('./plc-signal-core.js');
const h='# TRACE MODE=3 CPU_HZ=160000000 RMT_HZ=4000000 LEGACY_EDGES=5 RMT_SYMBOLS=3 LEGACY_INITIAL=0 LEGACY_OVERFLOW=0 RMT_SUSPECT=0 CONFIG_RESTORED=1 READ=CRC_OK\n';
const raw=h+'# T3 0 160 1\n# T3 1 320 0\n# T3 2 480 1\n# T3 3 640 0\n# T3 4 800 1\n# TF 0 0 160 640 960 4\n# T4 0 4 0 4 1\n# T4 1 4 0 4 1\n# T4 2 4 0 4 1\n# TRACE END RAW_CAPTURE_ONLY\n:\n';
test('dual trace and clock conversion',()=>{const r=P.parse(raw);assert.equal(r.tracks.length,2);assert.equal(r.tracks[0].edges[0].t,1);assert.equal(r.tracks[1].edges[0].t,1);assert.equal(P.compare(r).matched,5);assert.equal(P.compare(r).full,true)});
test('missing raw rows are rejected',()=>assert.throws(()=>P.parse(raw.replace('# T3 1 320 0\n',''))));
test('suspect flag cannot report full match',()=>{const r=P.parse(raw.replace('RMT_SUSPECT=0','RMT_SUSPECT=1'));assert.equal(r.complete,false);assert.equal(P.compare(r).full,false)});
test('timeout / failed read retains evidence',()=>{const r=P.parse(raw.replace('READ=CRC_OK','READ=PLC_NO_VALID_FRAME').replace('RAW_CAPTURE_ONLY','INCOMPLETE_OR_READ_ERROR'));assert.equal(r.ok,false);assert.equal(r.complete,false)});
test('baseline has no artificial edges',()=>{const r=P.parse('# TRACE MODE=0 CPU_HZ=160000000 RMT_HZ=4000000 LEGACY_EDGES=0 RMT_SYMBOLS=0 LEGACY_INITIAL=0 LEGACY_OVERFLOW=0 CONFIG_RESTORED=1 READ=CRC_OK\n# TRACE END RAW_CAPTURE_ONLY\n');assert.equal(r.tracks.length,0);assert.equal(P.compare(r),null)});
