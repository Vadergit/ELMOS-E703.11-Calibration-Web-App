'use strict';
// DEV runs the actual current Main source. New features are explicit preview modules.
(function(){
 const params=new URLSearchParams(location.search);
 if(params.get('dev')!=='1')return;
 document.documentElement.dataset.elmosDev='1';
 function mount(){
  const version=document.body.dataset.appVersion||'unbekannt';
  const brand=document.querySelector('.brand .eyebrow');
  if(brand)brand.textContent+=' · DEV';
  const top=document.querySelector('header.top');if(!top)return;
  const notice=document.createElement('div');notice.className='callout';notice.id='devMainPreviewNotice';
  const title=document.createElement('strong');title.textContent='DEV · Main-Basis v'+version+(params.get('demo')==='1'?' · Simulation':' · Hardware aktiv');
  const info=document.createElement('p');info.textContent='Experimentelle Funktionen unter Einstellungen → Neue Features · DEV / Beta. Geräte manuell verbinden. Für Tests getrenntes Browserprofil verwenden; die Website teilt sonst Browserdaten mit Main.';
  const stable=document.createElement('a');stable.href='./';stable.textContent='Zur produktiven Version';
  const ensureIdle=event=>{const s=window.ELMOS_GUIDED_API?.state?.();if(s?.usbConnected||s?.chip||s?.connectionBusy||window.ELMOS_GUIDED?.hasPendingOperation?.()||window.ELMOS_BETA?.otherBusy?.('none')||window.ELMOS_ARCHIVE?.active){event.preventDefault();alert('Zuerst den laufenden Vorgang abschliessen und die Geräteverbindung trennen.')}};
  stable.addEventListener('click',ensureIdle);
  notice.append(title,info,stable);top.after(notice);
  const settingsLink=document.getElementById('devVersionLink');
  if(settingsLink){settingsLink.href='./';settingsLink.title='Vorher Geräteverbindungen und Abgleiche beenden';const label=settingsLink.querySelector('span');if(label)label.textContent='Produktive Version';settingsLink.addEventListener('click',ensureIdle)}
  for(const link of document.querySelectorAll('a[data-dev-hardware]'))link.addEventListener('click',ensureIdle);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
