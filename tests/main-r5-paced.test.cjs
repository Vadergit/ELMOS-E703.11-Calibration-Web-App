'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
const html=read('recovery.html'),app=read('app.js'),installer=read('programmer-integrated.js');
const fw=read('firmware/esp32c3_combined_v0414_ble/recovery_lab.h'),transport=read('firmware/esp32c3_combined_v0414_ble/ble_transport.h');
const ackCode=html.slice(html.indexOf("if(line.startsWith('R5_PACED_USB=1 ')",html.indexOf('function onLine')),html.indexOf("if((m=line.match(/^RECOVERED UID=",html.indexOf('function onLine')));
function scenario(extra={}){
 const version=extra.adapterVersion||'0.41.4';
 const ctx={recordMode:['0.41.6','0.41.7','0.41.8','0.41.9','0.41.10','0.41.11','0.42','0.42.10'].includes(version),pacedCapability:version!=='0.41',recordVerifier:null,adapterVersion:'0.41.4',r5Paced:false,lastTrialBegin:0,lastAckTrial:0,trial:0,lines:[],cancelRequestedAt:0,writeSent:false,unsafe:false,Date,sent:[],cancelSearch:()=>{},setStatus:()=>{},scheduleLog:()=>{},...extra};
 ctx.send=async c=>ctx.sent.push(c);vm.createContext(ctx);vm.runInContext('function feed(line){let m;'+ackCode+'}',ctx);return ctx;
}
test('ACK only once for the current profile and only with paced firmware',()=>{
 const s=scenario();s.feed('R5_NEXT n=1');assert.equal(s.sent.length,0);
 s.feed('R5_PACED_USB=1 PROFILES=71 ACK_TIMEOUT_MS=8000');s.feed('R5_TRIAL_BEGIN n=1 rate=125000');s.feed('R5_NEXT n=2');assert.equal(s.sent.length,0);
 s.feed('R5_NEXT n=1');s.feed('R5_NEXT n=1');assert.deepEqual(s.sent,['+']);assert.equal(s.lastAckTrial,1);
 s.feed('R5_TRIAL_BEGIN n=2 rate=125000');s.feed('R5_NEXT n=2');assert.deepEqual(s.sent,['+','+']);
});
test('ACK never sent after cancellation or write, and legacy V41 remains unchanged',()=>{
 for(const extra of [{cancelRequestedAt:1},{writeSent:true},{unsafe:true},{adapterVersion:'0.41'}]){
  const s=scenario(extra);s.feed('R5_PACED_USB=1 PROFILES=71 ACK_TIMEOUT_MS=8000');s.feed('R5_TRIAL_BEGIN n=1 rate=125000');s.feed('R5_NEXT n=1');assert.equal(s.sent.length,0);
 }
});
test('host lease accepts ACK only for explicitly advertised and pending search step',()=>{
 const guard=app.slice(app.indexOf("if(command==='+'){"),app.indexOf("if(command==='!'){",app.indexOf("if(command==='+'){")));
 assert.match(guard,/!lease\.paced\|\|!lease\.entered\|\|lease\.repairSent\|\|lease\.cancelSent\|\|lease\.searchEnd\|\|lease\.exit\|\|!lease\.ackPending/);
 assert.match(guard,/Uint8Array\(\[43\]\)/);assert.match(guard,/lease\.ackPending=false/);
});
test('firmware waits outside PLC timing and terminates on missing host ACK',()=>{
 const p=fw.slice(fw.indexOf('static bool scanTrial('),fw.indexOf('static bool scan(){'));
 assert.ok(p.indexOf('R5_TRIAL_BEGIN')<p.indexOf('const bool ok=attempt(t,true)'));
 assert.ok(p.indexOf('const bool ok=attempt(t,true)')<p.indexOf('R5_NEXT'));
 assert.match(p,/millis\(\)-started\)<8000/);assert.match(p,/hostAckTimeout=true;stopRequested=true/);
 assert.match(transport,/if\(!route&&!boundedUsb\)Serial\.flush/);
 assert.match(transport,/Serial\.availableForWrite/);
});
test('V41.4 is opt-in, checks availability and is not the standard',()=>{
 assert.match(installer,/'0\.41\.4':'v0\.41\.4-r5-paced'/);
 assert.match(installer,/paced\.disabled=!r5PacedReady/);assert.match(installer,/const standard=smart2Ready\?'0\.42\.11':stableReady\?'0\.42':ble41Ready\?'0\.41'/);
 assert.match(installer,/smart2Check=espReleaseAvailable\('0\.42\.11'\)/);
});

function queueFixture(p){
 const start=html.indexOf('let recoverySendQueue=Promise.resolve();'),end=html.indexOf('function error(e)',start);
 assert.ok(start>=0&&end>start);
 const section=html.slice(start,end);
 return new Function('port','TextEncoder','return (function(){let phase="search",cancelRequestedAt=0,writeSent=false,unsafe=false;'+section+';return {send,phase:p=>phase=p};})()')(p,TextEncoder);
}
test('actual recovery send queue serializes ACK and EXIT',async()=>{
 let release,received=[],held=false;
 const p={context:{searchEnded:()=>false},writable:new WritableStream({async write(bytes){assert.equal(held,false);held=true;received.push(new TextDecoder().decode(bytes));if(received.length===1)await new Promise(r=>release=r);held=false;}})};
 const a=queueFixture(p);const ack=a.send('+');await new Promise(r=>setImmediate(r));a.phase('exiting');const exit=a.send('RECOVERY EXIT');release();await Promise.all([ack,exit]);assert.deepEqual(received,['+','RECOVERY EXIT\n']);assert.equal(p.writable.locked,false);
});
test('terminal END suppresses queued ACK and permits EXIT without stream error',async()=>{
 const sent=[];let ended=false;const p={context:{searchEnded:()=>ended},writable:new WritableStream({write(bytes){sent.push(new TextDecoder().decode(bytes));}})};
 const a=queueFixture(p),stale=a.send('+');a.phase('exiting');const close=a.send('RECOVERY EXIT');assert.equal(await stale,false);assert.equal(await close,true);assert.deepEqual(sent,['RECOVERY EXIT\n']);
 ended=true;const b=queueFixture(p);assert.equal(await b.send('+'),false);assert.equal(await b.send('!'),false);assert.equal(await b.send('RECOVERY EXIT'),true);assert.deepEqual(sent,['RECOVERY EXIT\n','RECOVERY EXIT\n']);assert.equal(p.writable.locked,false);
 assert.match(app,/if\(lease\.paced&&lease\.entered&&lease\.searchEnd&&!lease\.repairSent&&!lease\.exit\)return;/);
});

test('V41.5 accepts repeated identical ACK notices only once',()=>{
 const s=scenario({adapterVersion:'0.41.5'});
 s.feed('R5_PACED_USB=1 PROFILES=71 ACK_TIMEOUT_MS=8000');
 s.feed('R5_USB_DRAIN=1 NEXT_REPEAT_MS=250');
 s.feed('R5_TRIAL_BEGIN n=1 rate=125000');
 for(let i=0;i<10;i++)s.feed('R5_NEXT n=1');
 assert.deepEqual(s.sent,['+']);
});
test('V41.5 repeats the request, not the physical trial, and drains outside PLC timing',()=>{
 const h=read('firmware/esp32c3_combined_v0415_ble/recovery_lab.h'),b=read('firmware/esp32c3_combined_v0415_ble/ble_transport.h');
 const p=h.slice(h.indexOf('static bool scanTrial('),h.indexOf('static bool scan(){'));
 assert.equal((p.match(/const bool ok=attempt\(t,true\)/g)||[]).length,1);
 assert.ok(p.indexOf('const bool ok=attempt(t,true)')<p.indexOf('while(uint32_t(millis()-started)<8000)'));
 assert.match(p,/nextNotice=millis\(\)\+250/);
 assert.match(p,/ble::out\.drainRecoveryUsb\(\)/);
 assert.match(b,/void drainRecoveryUsb\(\)\{if\(!route&&boundedUsb&&!boundedFailed\)Serial\.flush\(\);\}/);
 assert.match(installer,/'0\.41\.5':'v0\.41\.5-r5-drain'/);
 assert.match(installer,/drain\.disabled=!r5DrainReady/);
});

test('V41.5 terminal count is authoritative even when trial detail lines are missing',()=>{
 const start=html.indexOf('function recoverySearchEvidence('),end=html.indexOf('function summary(',start);
 const evidence=new Function(html.slice(start,end)+';return recoverySearchEvidence')();
 const raw=[];
 for(let i=1;i<=71;i++){
  raw.push({line:'R5_TRIAL_BEGIN n='+i+' rate=125000'});
  if(i<=31)raw.push({line:'TRIAL n='+i+' rate=125000 result=NO_UID'});
  if(i===40)raw.push({line:'TRIAL n=40 rate=125000 form=0R5_NEXT n=40'});
  raw.push({line:'HOST_R5_ACK_SENT n='+i});
 }
 raw.push({line:'END result=NO_VERIFIED_UID trials=71 crc_valid_reads=0 crc_errors=0 reads_with_edges=0'});
 const e=evidence(raw);assert.equal(e.terminal.trials,71);assert.equal(e.startedProfiles,71);assert.equal(e.completeDetailProfiles,31);assert.equal(e.ackSentProfiles,71);assert.equal(e.missingDetailProfiles.length,40);
 assert.equal(evidence(raw.slice(0,-1)).terminal,null);
 assert.match(html,/Startversuche \(Firmware-Abschluss\)/);
});

function recordFactory(source){
 const a=source.indexOf('function createR5RecordVerifier('),b=source.indexOf('\n}',a)+2;
 assert.ok(a>=0&&b>a);
 return new Function(source.slice(a,b)+';return createR5RecordVerifier')();
}
test('CRC protocol rejects damaged, missing, wrong-session and conflicting records and accepts retries',()=>{
 const factory=recordFactory(html),parent=recordFactory(app),r=factory(),p=parent();
 assert.equal(r.crc('123456789'),'29B1');
 const wire=(kind,fields)=>kind+' '+fields.join(',')+' '+r.crc(fields.join(','));
 const profile=(n,session=42,rate=125000)=>[session,n,rate,100,500,50,0,0,27654,0,0,2500,1,0,0,0,0,0,0,0,0,0,0,0];
 const one=wire('R5_DATA',profile(1)),two=wire('R5_DATA',profile(2));
 assert.equal(r.ingest(two),null);assert.equal(r.ingest(one.slice(0,-1)),null);
 assert.equal(r.ingest(one.replace('125000','125001')),null);
 assert.equal(r.ingest(one).ack,p.ingest(one).ack);
 assert.equal(r.ingest(one).ack,p.ingest(one).ack);
 assert.equal(r.ingest(wire('R5_DATA',profile(2,43))),null);
 assert.equal(r.ingest(two).n,2);
 assert.equal(r.ingest(wire('R5_DATA',profile(2,42,25000))),null);
 assert.equal(r.evidence().conflict,true);
});
test('full 71 CRC-verified records and matched final summary required',()=>{
 const r=recordFactory(html)(),wire=(kind,v)=>kind+' '+v.join(',')+' '+r.crc(v.join(','));
 for(let n=1;n<=71;n++)assert.equal(r.ingest(wire('R5_DATA',[42,n,125000,100,500,50,0,0,27654,0,0,2500,1,0,0,0,0,0,0,0,0,0,0,0])).n,n);
 const terminal={result:'NO_VERIFIED_UID',trials:71,crcValidReads:0,crcErrors:0,readsWithEdges:0};
 assert.equal(r.evidence(terminal).complete,false);
 const final=wire('R5_FINAL',[42,71,71,0,0,0,0]);
 assert.equal(r.ingest(final).n,0);
 assert.equal(r.evidence(terminal).complete,true);
 assert.equal(r.evidence({...terminal,trials:70}).complete,false);
 assert.equal(r.evidence({...terminal,result:'HOST_ACK_TIMEOUT'}).complete,false);
 assert.equal(r.hasAck('R5_ACK 42 1 FFFF'),false);
 assert.equal(r.evidence(terminal).profiles.length,71);
});
test('V41.6 repair and legacy ACK remain disabled at the host and firmware',()=>{
 const h=read('firmware/esp32c3_combined_v0416_ble/recovery_lab.h');
 assert.match(h,/RECOVERY_BLOCKED V41.6_DIAGNOSTIC_ONLY/);
 assert.ok(app.includes("lease.recordMode&&(command==='+'||command.startsWith('REPAIR '))"));
 assert.match(html,/if\(recordMode\|\|phase!=='search'/);
 assert.match(h,/if\(!sendRecordUntilAck\("R5_DATA",trials,record\)\)return false/);
 assert.match(h,/sendRecordUntilAck\("R5_FINAL",0,finalRecord\)/);
});
