'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const LIMIT=64*1024*1024;
const missing=e=>e?.code==='ENOENT';
function safeSegment(name){
 if(typeof name!=='string'||!name.length||name.length>240||/[<>:"/\\|?*\x00-\x1f]/.test(name)||/[. ]$/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)||name==='.'||name==='..')throw Error('Ungültiger Archivdateiname.');
 return name;
}
function safeFile(name,write=false){
 safeSegment(name);
 if(!(write?/\.(json|jsonl)$/i:/\.(json|jsonl|hex|xml|log|txt)$/i).test(name))throw Error('Nicht unterstützter Archivdateityp.');
 return name;
}
async function atomic(file,data){
 const tmp=path.join(path.dirname(file),'.elmos-'+randomUUID()+'.tmp');
 let handle;
 try{handle=await fs.open(tmp,'wx',0o600);await handle.writeFile(data);await handle.sync();await handle.close();handle=null;await fs.rename(tmp,file);}
 finally{if(handle)await handle.close().catch(()=>{});await fs.unlink(tmp).catch(()=>{});}
}
async function probe(dir){
 const temp=path.join(dir,'.elmos-write-test-'+randomUUID()+'.tmp');
 let handle,created=false;
 try{handle=await fs.open(temp,'wx',0o600);created=true;await handle.writeFile('ELMOS');await handle.sync();await handle.close();handle=null;
  if(await fs.readFile(temp,'utf8')!=='ELMOS')throw Error('Schreibprüfung konnte nicht zurückgelesen werden.');
 }finally{if(handle)await handle.close().catch(()=>{});if(created)await fs.unlink(temp);}
}
function createArchiveStorage(settingsFile){
 let selected=null,loaded=false;
 async function restore(){
  if(!loaded){try{const x=JSON.parse(await fs.readFile(settingsFile,'utf8'));if(typeof x.id==='string'&&typeof x.path==='string'&&path.isAbsolute(x.path))selected=x;}catch(e){if(!missing(e)&&!(e instanceof SyntaxError))throw e;}loaded=true;}
  return selected?{...selected,name:path.basename(selected.path)||selected.path}:null;
 }
 async function root(id){
  const x=await restore();
  if(!x||id!==x.id)throw Error('Archivordner wurde geändert. Bitte erneut auswählen.');
  if(await fs.realpath(x.path)!==x.path||!(await fs.stat(x.path)).isDirectory())throw Error('Archivordner ist nicht mehr verfügbar.');
  return x.path;
 }
 async function directory(id,relative=''){
  let dir=await root(id);
  if(relative){
   if(typeof relative!=='string'||relative.length>4096)throw Error('Ungültiger Archivpfad.');
   for(const segment of relative.split('/')){
    dir=path.join(dir,safeSegment(segment));
    const stat=await fs.lstat(dir);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Archiv-Unterordner ist nicht verfügbar.');
   }
  }
  return dir;
 }
 async function target(id,name,write=false){
  if(typeof name!=='string'||name.length>4096)throw Error('Ungültiger Archivpfad.');
  const pieces=name.split('/'),base=safeFile(pieces.pop(),write);
  if(write&&pieces.length)throw Error('Schreiben ist nur im ausgewählten Archivordner möglich.');
  const dir=await directory(id,pieces.join('/')),file=path.join(dir,base);
  try{const s=await fs.lstat(file);if(!s.isFile()||s.isSymbolicLink())throw Error('Archivdatei ist keine reguläre Datei.');return {file,stat:s};}
  catch(e){if(!missing(e))throw e;return {file,stat:null};}
 }
 async function choose(dir){
  const real=await fs.realpath(dir);
  if(!(await fs.stat(real)).isDirectory())throw Error('Ausgewählter Speicherort ist kein Ordner.');
  await probe(real);
  const next={id:randomUUID(),path:real};
  await atomic(settingsFile,JSON.stringify(next));selected=next;loaded=true;
  return restore();
 }
 async function permission(id,write=false,verify=false){
  const dir=await root(id);
  const {constants}=require('node:fs');
  await fs.access(dir,constants.R_OK|(write?constants.W_OK:0));
  if(verify&&write)await probe(dir);
  return 'granted';
 }
 async function entries(id,relative=''){
  const dir=await directory(id,relative),list=await fs.readdir(dir,{withFileTypes:true});
  return list.flatMap(x=>{try{
   if(x.isSymbolicLink())return [];
   if(x.isDirectory()&&safeSegment(x.name))return [{name:x.name,kind:'directory'}];
   if(x.isFile()&&safeFile(x.name))return [{name:x.name,kind:'file'}];
  }catch{}return [];});
 }
 async function stat(id,name,create=false){
  let x=await target(id,name,create);
  if(!x.stat&&create){
   try{const h=await fs.open(x.file,'wx',0o600);await h.close();}catch(e){if(e.code!=='EEXIST')throw e;}
   x=await target(id,name,true);
  }
  if(!x.stat)throw Error('Archivdatei nicht gefunden: '+name);
  return {size:x.stat.size,lastModified:x.stat.mtimeMs};
 }
 async function read(id,name){
  const x=await target(id,name);
  if(!x.stat)throw Error('Archivdatei nicht gefunden: '+name);
  if(x.stat.size>LIMIT)throw Error('Archivdatei ist grösser als 64 MB.');
  // O_NOFOLLOW where supported; check the opened file is regular.
  const c=require('node:fs').constants,h=await fs.open(x.file,c.O_RDONLY|(c.O_NOFOLLOW||0));
  try{const s=await h.stat();if(!s.isFile()||s.size>LIMIT)throw Error('Ungültige oder zu grosse Archivdatei.');return await h.readFile({encoding:'utf8'});}finally{await h.close();}
 }
 async function write(id,name,data,offset=null){
  if(typeof data!=='string'||Buffer.byteLength(data)>LIMIT)throw Error('Ungültige oder zu grosse Archivdaten.');
  const x=await target(id,name,true);
  let content=Buffer.from(data,'utf8');
  if(offset!==null){
   if(!Number.isSafeInteger(offset)||offset<0||!x.stat||x.stat.size!==offset)throw Error('Archivdatei wurde zwischenzeitlich geändert.');
   const old=Buffer.from(await read(id,name),'utf8');
   if(old.length!==offset||old.length+content.length>LIMIT)throw Error('Archivdatei wurde geändert oder ist zu gross.');
   content=Buffer.concat([old,content]);
  }
  await atomic(x.file,content);
 }
 return {restore,choose,permission,entries,stat,read,write};
}
module.exports={createArchiveStorage};
