'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs');
const base='dev/firmware/esp32c3_combined_v0413_ble/',next='dev/firmware/esp32c3_combined_v0421_ble/';
test('tested PLC and handshake headers are byte-identical',()=>{for(const f of ['plc_read.h','handshake_trace.h'])a.deepEqual(fs.readFileSync(next+f),fs.readFileSync(base+f));});
test('only explicit read command and capability/version added to tested sketch',()=>{
 const original=fs.readFileSync(base+'esp32c3_combined_v0413_ble.ino','utf8');
 const updated=fs.readFileSync(next+'esp32c3_combined_v0421_ble.ino','utf8');
 a.equal(updated.replace('\n#include "read_trace.h"','').replace('\n  if (readTraceCommand(command)) return;','').replace('PLC_HANDSHAKE_TRACE_V3,PLC_READ_TRACE_V1','PLC_HANDSHAKE_TRACE_V3').replace('v0.42.1 BLE ISOLATED READ TRACE TEST','v0.41.3 BLE HANDSHAKE TRACE TEST'),original);
});
test('single read has separate bounded buffer and explicit cleanup',()=>{
 const s=fs.readFileSync(next+'read_trace.h','utf8');a.doesNotMatch(s,/labEdges|hs::frames|hs::powers|writeWord|establishAccess/);
 a.equal((s.match(/plc::readWord\(/g)||[]).length,1);a.match(s,/Limit=256/);a.match(s,/calloc\(1,sizeof\(Capture\)\)/);a.match(s,/ble::route\|\|ble::owner/);a.match(s,/nvmArmed/);a.match(s,/plc::traceSample=nullptr;[\s\S]*current=nullptr;[\s\S]*free\(c\)/);
});
