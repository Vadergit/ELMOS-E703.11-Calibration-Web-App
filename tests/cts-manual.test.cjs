'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),D=require('../dev/cts-manual-core.js'),C=require('../temperature-controller.js');
test('read-only diagnosis never generates a write',()=>{assert.ok(['S','P','F','O','T','Aa','A0','G1','R?','U0','E1'].every(D.isRead));assert.ok(['a0 020.0','s1 1','s1 0','p001','A0 x'].every(x=>!D.isRead(x)))});
test('known default first, selected parameters preserved, no duplicate cases',()=>{const a=D.candidates({baudRate:19200,parity:'odd',stopBits:1,address:1},true);assert.equal(a[0].baudRate,19200);assert.equal(a[0].address,1);assert.equal(new Set(a.map(x=>[x.baudRate,x.parity,x.stopBits,x.address].join('/'))).size,a.length);assert.ok(a.some(x=>x.address===32))});
test('temperature and humidity limits, encoding, distinct channel syntax',()=>{assert.equal(D.checkedValue('1',50,{first:0,second:98},{min:10,max:80},true),'a1 050.0');assert.throws(()=>D.checkedValue('1',99,{first:0,second:98},{min:10,max:80},true));assert.throws(()=>D.checkedValue('1',20,{first:0,second:98},{min:-1,max:80},true));assert.throws(()=>D.checkedValue('0',NaN,{first:0,second:80},{min:10,max:50}));assert.equal(D.parse('A?','A? 020.0 021.0').first,20);assert.throws(()=>D.parse('A1','A0 020.0 021.0'))});
function device({running=false,program='P000',fault=false}={}){let set=20;const calls=[];return {calls,query:async c=>{calls.push(c);if(c==='P')return program;if(c==='S')return 'S'+Number(running)+Number(fault)+'0000000';if(c==='G0')return 'G0 000.0 080.0';if(c==='A0')return 'A0 020.0 '+C.temperatureField(set);if(c.startsWith('a0 ')){set=Number(c.slice(3));return 'a'}if(c==='s1 1'){running=true;return 's1'}if(c==='s1 0'){running=false;return 's1'}throw Error(c)}}}
const t={channel:'0',value:25,operator:{min:10,max:40}};
test('setting a target never starts, readback is checked',async()=>{const io=device();assert.equal((await D.setValue(io,t)).verified,true);assert.ok(!io.calls.includes('s1 1'))});
test('foreign program, foreign running and alarm prevent writes',async()=>{for(const o of [{running:true},{program:'P001'},{fault:true}]){const io=device(o);await assert.rejects(D.setValue(io,t));assert.ok(io.calls.every(D.isRead))}});
test('start validates limits, stop requires ownership',async()=>{const io=device();await assert.rejects(D.stop(io,false));assert.equal(io.calls.length,0);assert.equal(await D.start(io,[t]),true);assert.equal(await D.stop(io,true),true)});
test('explicit invalid limits block write',async()=>{const io=device();await assert.rejects(D.setValue(io,{...t,operator:{min:10,max:21}}));assert.ok(io.calls.every(D.isRead))});

test('LAN adapter validates and logs native response without serial framing',async()=>{const calls=[],api={query:async(ip,cmd,ms)=>{calls.push([ip,cmd,ms]);return {ok:true,reply:'S000000000',events:[],ms:5}},cancel:async()=>{}};const l=new D.LanLink(api,{ip:'192.168.1.2',timeout:700},()=>{},new AbortController().signal);await l.open();assert.equal(await l.query('S'),'S000000000');await l.close();assert.deepEqual(calls,[['192.168.1.2','S',700]]);await assert.rejects(l.query('S'))});

test('serial fragmented frame and echo are decoded with actual Web Streams',async()=>{
 const cfg={address:1,baudRate:19200,parity:'odd',stopBits:1,timeout:150},logs=[];
 let rx,opts;
 const p={readable:new ReadableStream({start(c){rx=c}}),writable:new WritableStream({write(bytes){const echo=Uint8Array.from(bytes),reply=C.frame(1,'S000000000');rx.enqueue(echo);rx.enqueue(reply.slice(0,4));rx.enqueue(reply.slice(4))}}),open:async o=>{opts=o},close:async()=>{}};
 const l=new D.Link(p,cfg,(kind,data)=>logs.push({kind,data}),new AbortController().signal);await l.open();assert.equal(await l.query('S'),'S000000000');await l.close();assert.equal(opts.parity,'odd');assert.ok(logs.some(x=>x.kind==='echo'));assert.ok(logs.some(x=>x.kind==='reply'))
});
test('no reply and cancellation both fail closed and do not retry',async()=>{
 for(const cancel of [false,true]){let sends=0;const ac=new AbortController();const p={readable:new ReadableStream({}),writable:new WritableStream({write(){sends++}}),open:async()=>{},close:async()=>{}};const l=new D.Link(p,{address:1,baudRate:19200,parity:'odd',stopBits:1,timeout:30},()=>{},ac.signal);await l.open();const q=l.query('S');if(cancel)ac.abort();await assert.rejects(q,cancel?/Abgebrochen/:/keine RX-Daten/);await assert.rejects(l.query('S'));await l.close();assert.equal(sends,1)}
});
