'use strict';
// Desktop-only, public metadata lookup. Never install or execute downloaded code.
const REPO='Vadergit/ELMOS-E703.11-Calibration-Web-App';
const WEB='https://github.com/'+REPO+'/releases';
const API='https://api.github.com/repos/'+REPO+'/releases';
const DAY=24*60*60*1000;
const TAG=/^desktop-v(\d+\.\d+\.\d+)-build(\d+)$/;
function version(s){return typeof s==='string'&&/^\d+\.\d+\.\d+$/.test(s)?s.split('.').map(Number):null;}
function cmp(a,b){const x=version(a),y=version(b);if(!x||!y)throw Error('Invalid desktop version');for(let i=0;i<3;i++)if(x[i]!==y[i])return Math.sign(x[i]-y[i]);return 0;}
function runId(x){return /^\d+$/.test(String(x??''))?BigInt(x):0n;}
function platformTarget(platform,arch){
 if(platform==='win32'&&arch==='x64')return {os:'win',ext:'exe'};
 if(platform==='darwin'&&['x64','arm64'].includes(arch))return {os:'mac',ext:'dmg'};
 if(platform==='linux'&&arch==='x64')return {os:'linux',ext:'AppImage'};
 return null;
}
function installer(release,ver,platform,arch){
 const target=platformTarget(platform,arch);if(!target)return null;
 const names=[release.prerelease?'ELMOS-Desktop-BETA-':'ELMOS-Desktop-'].map(p=>p+ver+'-'+target.os+'-'+arch+'.'+target.ext);
 return Array.isArray(release.assets)?release.assets.find(a=>names.includes(a?.name)&&a.state==='uploaded'&&Number(a.size)>0)||null:null;
}
function selectRelease(releases,current,{platform,arch,includeBeta=false}){
 if(!version(current?.webVersion)||!Array.isArray(releases))return null;
 const candidates=[];
 for(const r of releases){
  if(!r||r.draft!==false||typeof r.prerelease!=='boolean'||(r.prerelease&&!includeBeta)||!r.published_at)continue;
  const m=TAG.exec(r.tag_name||'');if(!m)continue;
  const order=cmp(m[1],current.webVersion),id=runId(m[2]),installed=runId(current.runId);
  // No rollback, including a later build of an older version.
  if(order<0||(installed&&id<=installed)||(!installed&&order===0))continue;
  const a=installer(r,m[1],platform,arch);if(!a)continue;
  const tag=encodeURIComponent(r.tag_name);
  candidates.push({version:m[1],runId:m[2],beta:r.prerelease,tag:r.tag_name,
   notes:typeof r.body==='string'?r.body.trim():'',
   page:WEB+'/tag/'+tag,download:WEB+'/download/'+tag+'/'+encodeURIComponent(a.name),asset:a.name});
 }
 candidates.sort((a,b)=>cmp(b.version,a.version)||(runId(b.runId)>runId(a.runId)?1:runId(b.runId)<runId(a.runId)?-1:0));
 return candidates[0]||null;
}
function due(last,now=Date.now()){return !Number.isFinite(last)||last<=0||last>now||now-last>=DAY;}
function notesText(notes){
 const plain=String(notes||'').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,' ').replace(/^#{1,6}\s+/gm,'').replace(/\r/g,'').trim();
 if(!plain)return 'Für diese Version wurden keine Änderungen beschrieben.';
 return plain.length>3500?plain.slice(0,3500)+'\n… Vollständige Änderungen auf GitHub.':plain;
}
async function readJson(response){
 const reader=response.body?.getReader();if(!reader)throw Error('Missing release response');
 const chunks=[];let length=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>4*1024*1024)throw Error('Release metadata too large');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function check(current,options,fetcher=globalThis.fetch){
 const releases=[];
 // Fixed host/path; no credentials, redirects, renderer access or hardware data.
 for(let page=1;page<=5;page++){
  const r=await fetcher(API+'?per_page=50&page='+page,{headers:{Accept:'application/vnd.github+json','User-Agent':'ELMOS-Desktop-Update','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw Error('GitHub HTTP '+r.status);
  const batch=await readJson(r);if(!Array.isArray(batch))throw Error('Invalid release response');
  releases.push(...batch);
  if(batch.length<50||!String(r.headers.get('link')||'').includes('rel="next"'))break;
  if(page===5)throw Error('Release list too long');
 }
 return selectRelease(releases,current,options);
}
// Fail closed when the application state is unavailable or an operation is unfinished.
function idle(s){return !!s&&s.usbConnected===false&&s.connectionBusy===false&&s.critical===false&&s.measuring===false&&s.unfinished===false&&s.dialog===false;}
module.exports={check,selectRelease,platformTarget,cmp,due,notesText,idle,DAY};
