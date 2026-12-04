'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createArchiveStorage}=require('./archive-storage.cjs');
test('native archive selects, writes, appends, reads and restores without touching existing files',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'elmos-native-test-'));
 try{
  const dir=path.join(tmp,'archive'),settings=path.join(tmp,'settings.json');await fs.mkdir(dir);
  await fs.writeFile(path.join(dir,'existing.json'),'{"existing":true}');
  const a=createArchiveStorage(settings),d=await a.choose(dir);assert.equal(d.path,await fs.realpath(dir));
  assert.equal(await a.permission(d.id,true,true),'granted');
  assert.deepEqual(await a.entries(d.id),[{name:'existing.json',kind:'file'}]);
  await fs.mkdir(path.join(dir,'old'));await fs.writeFile(path.join(dir,'old','backup.hex'),'old');
  assert.deepEqual(await a.entries(d.id,'old'),[{name:'backup.hex',kind:'file'}]);
  assert.equal(await a.read(d.id,'old/backup.hex'),'old');
  await assert.rejects(a.write(d.id,'old/backup.hex','bad'));
  await assert.rejects(a.write(d.id,'old/new.json','bad'));
  if(process.platform!=='win32'){await fs.symlink(path.join(tmp,'settings.json'),path.join(dir,'linked.json'));await assert.rejects(a.read(d.id,'linked.json'));}
  assert.equal(await a.read(d.id,'existing.json'),'{"existing":true}');
  await a.stat(d.id,'new.json',true);await a.write(d.id,'new.json','{"ok":true}');
  await a.stat(d.id,'samples.jsonl',true);await a.write(d.id,'samples.jsonl','ä\n',0);
  const size=(await a.stat(d.id,'samples.jsonl')).size;await a.write(d.id,'samples.jsonl','b\n',size);
  assert.equal(await a.read(d.id,'samples.jsonl'),'ä\nb\n');
  await assert.rejects(a.write(d.id,'samples.jsonl','x',0));
  await assert.rejects(a.read(d.id,'../settings.json'));
  await assert.rejects(a.write('wrong','new.json','bad'));
  const b=createArchiveStorage(settings);assert.deepEqual(await b.restore(),d);
  assert.equal(await b.read(d.id,'new.json'),'{"ok":true}');
  assert.equal(await b.read(d.id,'existing.json'),'{"existing":true}');
  await assert.rejects(b.choose(path.join(tmp,'missing')));
  assert.deepEqual(await b.restore(),d);
  assert.equal((await fs.readdir(dir)).some(n=>n.startsWith('.elmos-')),false);
  const other=path.join(tmp,'other');await fs.mkdir(other);const next=await b.choose(other);
  await assert.rejects(b.read(d.id,'new.json'));assert.notEqual(next.id,d.id);
  await fs.rm(other,{recursive:true});await assert.rejects(b.permission(next.id,true,true));
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
});
