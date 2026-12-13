'use strict';
// Main and DEV use exactly the same entry and assets. DEV does not enable beta features automatically.
(function(){
 const params=new URLSearchParams(location.search);
 if(params.get('dev')!=='1')return;
 document.documentElement.dataset.elmosDev='1';
 function mount(){
  const version=document.body.dataset.appVersion||'unbekannt';
  const eyebrow=document.querySelector('.brand .eyebrow');
  if(eyebrow)eyebrow.textContent+=' · DEV';
  const top=document.querySelector('.wrap > header.top');if(!top)return;
  const notice=document.createElement('div');notice.className='callout';notice.id='devMainPreviewNotice';
  const title=document.createElement('strong');title.textContent='DEV · Main-Basis v'+version;
  const info=document.createElement('p');
  const demo=params.get('demo')==='1';
  info.textContent=demo?'Demo-Einstieg mit identischem Main-Layout. Experimentelle Funktionen gezielt in den Einstellungen aktivieren. Für echte Hardware ein getrenntes Browserprofil verwenden.':'Hardware-DEV: Nur im getrennten Testprofil und am beaufsichtigten Prüfplatz verwenden. Main und DEV derselben Website teilen ansonsten Browserdaten und Geräteberechtigungen.';
  const row=document.createElement('div');row.className='flex';
  function link(label,href){const a=document.createElement('a');a.textContent=label;a.href=href;return a}
  const stable=link('Produktive Version','./');
  const legacy=link('Alter DEV-Stand (Archiv)','dev/legacy-index.html');
  legacy.addEventListener('click',event=>{if(!confirm('Historischer DEV-Stand. Nur im getrennten Browserprofil und ohne laufende Geräteverbindung öffnen.'))event.preventDefault()});
  if(demo){
   const hardware=link('Hardware-DEV öffnen','./?dev=1');
   hardware.addEventListener('click',event=>{if(!confirm('Ist dies ein getrenntes Browserprofil und sind alle laufenden Geräteverbindungen und Abgleiche beendet?'))event.preventDefault()});
   row.append(hardware);
  }else row.append(link('DEV-Demo öffnen','./?dev=1&demo=1'));
  for(const a of [stable,...row.querySelectorAll('a')])if(a!==legacy&&a.textContent!=='Hardware-DEV öffnen')a.addEventListener('click',event=>{if(!demo&&!confirm('Sind alle laufenden Geräteverbindungen und Abgleiche beendet?'))event.preventDefault()});
  row.append(stable,legacy);notice.append(title,info,row);top.after(notice);
  const settingsLink=document.getElementById('devVersionLink');
  if(settingsLink){settingsLink.href='./';settingsLink.title='Vor dem Wechsel laufende Geräteverbindungen und Abgleiche beenden';const label=settingsLink.querySelector('span');if(label)label.textContent='Produktive Version';settingsLink.addEventListener('click',event=>{if(!demo&&!confirm('Sind alle laufenden Geräteverbindungen und Abgleiche beendet?'))event.preventDefault()})}
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
