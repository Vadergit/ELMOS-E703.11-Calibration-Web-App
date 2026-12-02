'use strict';
/* Local PDF branding only: never touches sensor, archive measurements or network. */
const ELMOS_REPORT_LOGO=(()=>{
 const key='elmos-report-company-logo-v1';
 const valid=value=>typeof value==='string'&&value.length<=1200000&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
 function read(storage){try{const v=(storage||localStorage).getItem(key);return valid(v)?v:''}catch{return ''}}
 function save(value,storage){if(!valid(value))throw Error('Ungültiges Logo');(storage||localStorage).setItem(key,value)}
 function remove(storage){(storage||localStorage).removeItem(key)}
 function headerStatus(statusHtml,storage){
  const src=read(storage);
  return src?'<div class="report-brand" style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex:0 0 auto;max-width:35%;text-align:right"><img class="report-brand-logo" alt="Logo" src="'+src+'" style="display:block;max-width:100%;width:auto;height:auto;max-height:18mm;object-fit:contain"><span class="report-brand-status">'+statusHtml+'</span></div>':statusHtml;
 }
 async function convert(file){
  if(!file||file.size>10*1024*1024||!(/^(image\/(png|jpeg|svg\+xml))$/.test(file.type)||(!file.type&&/\.(png|jpe?g|svg)$/i.test(file.name))))throw Error('Bitte PNG, JPG oder SVG (max. 10 MB) wählen.');
  const url=URL.createObjectURL(file);
  try{
   const img=new Image();
   await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('Das Bild konnte nicht geöffnet werden.'));img.src=url});
   if(!img.naturalWidth||!img.naturalHeight)throw Error('Ungültige Bildgrösse.');
   const scale=Math.min(1,800/img.naturalWidth,320/img.naturalHeight);
   const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
   const ctx=canvas.getContext('2d');if(!ctx)throw Error('Bildverarbeitung nicht verfügbar.');
   ctx.drawImage(img,0,0,canvas.width,canvas.height);
   const data=canvas.toDataURL('image/png');if(!valid(data))throw Error('Logo zu gross. Bitte ein kleineres Bild wählen.');return data;
  }finally{URL.revokeObjectURL(url)}
 }
 function mount(){
  const input=document.getElementById('reportLogoInput'),preview=document.getElementById('reportLogoPreview'),choose=document.getElementById('reportLogoChoose'),clear=document.getElementById('reportLogoRemove'),status=document.getElementById('reportLogoStatus');
  if(!input||!preview||!choose||!clear||!status)return;
  const tr=(de,en)=>document.documentElement.lang==='en'?en:de;
  const render=()=>{const v=read();preview.hidden=!v;if(v)preview.src=v;else preview.removeAttribute('src');clear.disabled=!v;choose.textContent=v?tr('Ersetzen','Replace'):tr('Logo auswählen','Choose logo');status.textContent=v?tr('Lokal gespeichert','Saved locally'):tr('Kein Logo hinterlegt','No logo saved');window.dispatchEvent(new CustomEvent('elmos-report-logo-changed'))};
  choose.addEventListener('click',()=>input.click());
  input.addEventListener('change',async()=>{const file=input.files?.[0];input.value='';if(!file)return;choose.disabled=true;clear.disabled=true;try{save(await convert(file));render()}catch(e){render();status.textContent=tr('Logo nicht gespeichert: ','Logo not saved: ')+(e.message||e)}finally{choose.disabled=false}});
  clear.addEventListener('click',()=>{try{remove();render()}catch(e){status.textContent=tr('Logo konnte nicht entfernt werden.','Could not remove logo.')}});
  window.addEventListener('storage',e=>{if(e.key===key||e.key===null)render()});render();
 }
 return {read,save,remove,headerStatus,convert,mount};
})();
if(typeof window!=='undefined'){window.ELMOS_REPORT_LOGO=ELMOS_REPORT_LOGO;if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ELMOS_REPORT_LOGO.mount,{once:true});else ELMOS_REPORT_LOGO.mount()}
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_REPORT_LOGO;
