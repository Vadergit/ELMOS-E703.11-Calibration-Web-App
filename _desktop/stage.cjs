'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),out=path.join(__dirname,'web');
const git=(...args)=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const dirs=['assets/','docs/','examples/','beta-runtime/','temperature-beta/','firmware/releases/'];
const selected=p=>!p.startsWith('.')&&(["dev/index.html","dev/cts-fast-diagnostic.html","dev/cts-fast-diagnostic-ui.js","dev/cts-manual-core.js","dev/cts-fast-diagnostic.js"].includes(p)||!p.includes('/')?/\.(html|css|js|mjs|json|md|txt|svg|png|ico|wasm)$/i.test(p)&&!['package.json','package-lock.json'].includes(p):dirs.some(d=>p.startsWith(d)));
const sha=git('rev-parse','HEAD');
const expectedSha=process.env.DESKTOP_SOURCE_SHA||process.env.GITHUB_SHA;
if(expectedSha&&sha!==expectedSha)throw Error('Source commit mismatch');
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
const tracked=git('ls-files','-z').split('\0').filter(Boolean).filter(selected);
for(const name of tracked){
 const src=path.join(root,name),dst=path.join(out,name);
 if(!fs.lstatSync(src).isFile())throw Error('Non-regular web asset: '+name);
 const data=fs.readFileSync(src);
 if(data.subarray(0,43).toString().startsWith('version https://git-lfs.github.com/spec/v1'))throw Error('Unresolved LFS file: '+name);
 fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,data);
}
const pkgPath=path.join(__dirname,'package.json'),pkg=JSON.parse(fs.readFileSync(pkgPath,'utf8'));
const version=fs.readFileSync(path.join(out,'index.html'),'utf8').match(/data-app-version="(\d+\.\d+\.\d+)"/)?.[1];
if(!version)throw Error('Cannot determine web version');
pkg.version=version;fs.writeFileSync(pkgPath,JSON.stringify(pkg,null,2)+'\n');
const lockPath=path.join(__dirname,'package-lock.json');if(fs.existsSync(lockPath)){const lock=JSON.parse(fs.readFileSync(lockPath,'utf8'));lock.version=version;if(lock.packages?.[''])lock.packages[''].version=version;fs.writeFileSync(lockPath,JSON.stringify(lock,null,2)+'\n');}
const vendor=path.join(out,'desktop-vendor');fs.mkdirSync(vendor,{recursive:true});
const esbuild=require('esbuild');
const bundle=(name,contents)=>esbuild.buildSync({stdin:{contents,resolveDir:__dirname,sourcefile:name+'.js'},bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:path.join(vendor,name+'.js'),legalComments:'eof'});
bundle('esptool',"export {ESPLoader, Transport} from 'esptool-js';");
bundle('crypto',"import CryptoJS from 'crypto-js'; export default CryptoJS;");
bundle('esp-install',"import './node_modules/esp-web-tools/dist/web/install-button.js';");
function patch(name,replacements){
 const dest=path.join(out,name);let s=fs.readFileSync(dest,'utf8');
 for(const [from,to] of replacements){if(!s.includes(from))throw Error('Offline import changed in '+name+': '+from);s=s.replaceAll(from,to);}
 fs.writeFileSync(dest,s);
}
patch('programmer-integrated.js',[
 ['https://unpkg.com/esptool-js@0.7.1/bundle.js','./desktop-vendor/esptool.js'],
 ['https://cdn.jsdelivr.net/npm/crypto-js@4.2.0/+esm','./desktop-vendor/crypto.js']
]);
patch('firmware-update.html',[
 ['https://unpkg.com/esp-web-tools@10.5.2/dist/web/install-button.js?module','./desktop-vendor/esp-install.js']
]);
for(const f of ['dev/cts-fast-diagnostic.html','dev/cts-fast-diagnostic-ui.js','dev/cts-manual-core.js','index.html','wiki.html','wiki-en.html','app.js','programmer-integrated.js','ble-transport.js','firmware/releases/esp32-c3/v0.42.11-smart-recovery-rc2/manifest.json']){
 if(!fs.existsSync(path.join(out,f)))throw Error('Required asset missing: '+f);
}
const manifest={channel:'beta',webVersion:version,sourceCommit:sha,desktopBuild:process.env.GITHUB_RUN_NUMBER||'local',runId:process.env.GITHUB_RUN_ID||null,electron:pkg.devDependencies.electron,builder:pkg.devDependencies['electron-builder'],files:tracked.length,stagedPatches:['programmer-integrated.js','firmware-update.html']};
fs.writeFileSync(path.join(out,'desktop-build-info.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify(manifest));
