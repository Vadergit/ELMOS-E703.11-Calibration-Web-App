'use strict';
/* Local PDF branding only: never touches sensor, archive measurements or network. */
const ELMOS_REPORT_LOGO=(()=>{
 const key='elmos-report-company-logo-v1';
 const defaultLogo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAZAAAAC7AQMAAABxbVrOAAAABlBMVEUAAAAAAAClZ7nPAAAAAXRSTlMAQObYZgAABUFJREFUeNrtmT1u5DYUx3/kCDsKYGSVbrtRmXLLdBZyEh9hb2BusEXKHMFHoYEcwEfQBilcKoADyIasl4KUKMmjEWl7NwiyrDyy/nwffB//R8FsnYtbjft5kLCa4R3N0fXWPHm0BeEDq2sN8n06RBmAcvKkXoFU418XyVJ4t3xgNyFv0qWodAh2ZhqYFcjkBMt0KUU6JJ//lAhIFucY1U+21dOtecy2pah0WzDpkGr2q4uBlFFS9Lo5bYyUIt2WPB2yUi1OQbKVf+r1INEvVayOgaiXSomDmKMFZgHJY1Jm/vRvp//Ox+DD9RCazQ+yoe5eRERsii0P6eaLSXfkQUSkTnJyk34ubTqke+bpF0mQPl2KPFOxRIj5KlKeAbHrhezfVezrQOr/vC0iIssKICIifayUclvKOgfrv5z5bSRENivOSxXTC2dVLznK9pU91m+WdR1FJ6NtaUwSpFrPuNcwv0uD5CdnhhjFPr9a5Z9PkyLShpS+DnPoSSltmvnFPKVt+unr43n3ermvY3v6YeQ6OxGR3eiwbnW7MioN4mzpIiA5IFniXPdkaluXUp+eQ5eQKsqzeqNNdNGQCui+ILuwmxmmj6aiOpU5W+NWGwvJAJokBptH+2IsDOciIvYwva86LkWtVeQTI94gRYmIiDmsTxdPIG5I4vw4REfdJ52EyJgAEnN1ogElm1VlKyzrFEi35mqdSnpenC9Z3NCnNwy3KRAbo+RepssFtkmQIlHm53EtRUcV+5M9fHp9vOzeW1Ka9EuVOv5eIPhYJSom667WEXNBJOQu/ebqJk5KmRqU4buAH6R2S1pxWrGHdHZxe4ISbHXkDUgoQo/pfOzPUylwFCJlspRfErvft/Vt/Y/XLnC9/YRdnY9F91LEKGlR0krDXgwH6eFSRCzn0oGjZUrEqrHvtkjLThpp2YtBRIyHDG908FakUSIiGuANZGQDn9iFYrMDjHJ/vIczcJ+lQGEgpyYjx2Shjp0xfIU0VKB1KBeOEFwHmuiooi3C9KPMQHEdpLKaYvhVhl0uQlkMpUir4a0S47apQj02Y20qs3EfBy5qRSWT+UIHrp3pUNU+AX2QZ3rAFKKO18VibLZalCrJGz7Saf+eKJTiL6UMjxoN1wWUfC56+KgyHYp2O5zHA8axvow7GZotXLV3o+xHspafh5PMuB06Zc6Ns7iHSsxDE9Q1QEbtXJdTU7s3CyxWZaOpVzlmtLDjR9++erCBihrqoT13w8cPPXTsAptBAUXwcimT2aZd+LGfndvRm6fGD1JW72VJJmVgAc2EyfwROq92u4snOtmsGVfDuZ95qQVQ6wWZrLopSfLd9XLGzHXu/Gloyafxuli/bzOlTwsyZ55C3FnUCqruyF2fLL/vV8GpZpMEWu3NrLHO9+3i6qKkCH4oAXQhDA4oZBxjJJ8LuJ0wnMzHfSPTYerJ2VxN7lgyn6/zQb3qQTlnmXsAs597bHGcOjghQzmRxlfIDtD0oU7SQ2NBeXONRtPyWDhlv3Na6hLeeQeXvY9zHUI+cyZWUPA+5MvF+LpzmT2j9d4z77wGHTm28truZMmKf/rg37N8uKSGjhL2e0r2wrWen7mBmr0Z8+st2KqDog8noKfZ1S3GydrvMoRL4QpsFSKoAusT1pTzQM4lDLTa7x7itw1J2vjtZFYO9MC9x4ddENuOAZlhBnVdJNfTWbofCqp7/RbTYsCOH3G1mdDwFrASpvB+oswN9KGL3QcP+1LujReDVN6B7ShbA7/OLxFueBzccTVMJYp7+O3E1ZINlzkhsQ/Dpv8AS29Q3+GPMJMAAAAASUVORK5CYII=';
 const valid=value=>typeof value==='string'&&value.length<=1200000&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
 function read(storage){try{const v=(storage||localStorage).getItem(key);return v===null?defaultLogo:valid(v)?v:''}catch{return defaultLogo}}
 function save(value,storage){if(!valid(value))throw Error('Ungültiges Logo');(storage||localStorage).setItem(key,value)}
 function remove(storage){(storage||localStorage).setItem(key,'disabled')}
 function restore(storage){(storage||localStorage).removeItem(key)}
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
  document.getElementById('reportLogoDefault')?.addEventListener('click',()=>{try{restore();const layout=window.ELMOS_REPORT_LAYOUT;layout?.save({...layout.read(),logoPosition:'beside-status',logoHeight:'12'});window.dispatchEvent(new CustomEvent('elmos-report-layout-reset'));render()}catch(e){status.textContent=tr('Standard konnte nicht gespeichert werden.','Could not save default.')}});
  clear.addEventListener('click',()=>{try{remove();render()}catch(e){status.textContent=tr('Logo konnte nicht entfernt werden.','Could not remove logo.')}});
  window.addEventListener('storage',e=>{if(e.key===key||e.key===null)render()});render();
 }
 return {read,save,remove,restore,headerStatus,convert,mount};
})();
if(typeof window!=='undefined'){window.ELMOS_REPORT_LOGO=ELMOS_REPORT_LOGO;if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ELMOS_REPORT_LOGO.mount,{once:true});else ELMOS_REPORT_LOGO.mount()}
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_REPORT_LOGO;
