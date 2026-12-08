'use strict';

const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

const profile=fs.mkdtempSync(path.join(os.tmpdir(),'elmos-smoke-'));
try {
 const electron=spawnSync(process.execPath,[require.resolve('electron/cli.js'),'.','--desktop-smoke'],{
  stdio:'inherit',
  env:{...process.env,DESKTOP_SMOKE_PROFILE:profile}
 });
 if(electron.error)throw electron.error;
 if(electron.status!==0){process.exitCode=electron.status??1;}else{
  const restarted=spawnSync(process.execPath,[require.resolve('electron/cli.js'),'.','--desktop-smoke'],{
   stdio:'inherit',env:{...process.env,DESKTOP_SMOKE_PROFILE:profile,DESKTOP_SMOKE_PERSISTED:'1'}
  });
  if(restarted.error)throw restarted.error;process.exitCode=restarted.status??1;
 }
} finally {
 try {
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
 } catch(error) {
  console.warn('Could not remove temporary smoke profile:',error.message);
 }
}
