'use strict';
const {contextBridge,ipcRenderer}=require('electron');
if(process.isMainFrame){
 const call=async(op,...args)=>{
  const r=await ipcRenderer.invoke('elmos:archive',op,...args);
  if(!r?.ok){const e=new Error(r?.message||'Desktop-Archivzugriff fehlgeschlagen.');e.name=r?.name||'Error';throw e;}
  return r.value;
 };
 const cts=async(op,...args)=>{const r=await ipcRenderer.invoke('elmos:cts-lan',op,...args);if(!r?.ok)throw Error(r?.message||'CTS LAN Fehler');return r.value};
 contextBridge.exposeInMainWorld('ELMOS_CTS_LAN',{approve:ip=>cts('approve',ip),query:(ip,cmd,timeout)=>cts('query',ip,cmd,timeout),cancel:()=>cts('cancel')});
 contextBridge.exposeInMainWorld('ELMOS_DESKTOP_ARCHIVE',{
  restore:()=>call('restore'),choose:()=>call('choose'),
  permission:(id,write,verify)=>call('permission',id,write,verify),
  entries:(id,relative)=>call('entries',id,relative),stat:(id,name,create)=>call('stat',id,name,create),
  read:(id,name)=>call('read',id,name),write:(id,name,data,offset)=>call('write',id,name,data,offset)
 });
}
