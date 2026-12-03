'use strict';
(function(){
  const home=document.getElementById('wikiHome'),sidebar=document.querySelector('.wiki-sidebar');
  if(!home||!sidebar)return;
  const en=document.documentElement.lang.toLowerCase().startsWith('en');
  const labels=en?{menu:'Topics & favourites',quick:'Quick links',toc:'In this article',scroll:'Swipe table sideways to see all columns.'}:{menu:'Themen & Favoriten',quick:'Schnellzugriff',toc:'In diesem Artikel',scroll:'Tabelle seitlich wischen, um alle Spalten zu sehen.'};
  const mobile=matchMedia('(max-width: 760px)');
  function details(label,cls){
    const d=document.createElement('details'),s=document.createElement('summary');
    d.className=cls;s.textContent=label;d.append(s);return d;
  }
  const menu=details(labels.menu,'wiki-mobile-details');
  menu.open=true;
  while(sidebar.firstChild)menu.append(sidebar.firstChild);
  sidebar.append(menu);
  const quick=home.querySelector('.quick-links'),quickMenu=details(labels.quick,'wiki-mobile-details');
  quickMenu.open=true;if(quick){quick.before(quickMenu);quickMenu.append(quick);}
  const categories=home.querySelector('.category-grid'),practice=home.querySelector('.featured-guides');
  categories?.previousElementSibling?.classList.add('mobile-topic-heading');
  practice?.previousElementSibling?.classList.add('mobile-practice-heading');
  const originalTocs=[];
  for(const article of document.querySelectorAll('.wiki-article')){
    const body=article.querySelector('.article-body');if(!body)continue;
    const existing=body.querySelector('.article-toc');
    if(existing){originalTocs.push({node:existing,open:existing.open});}
    else{
      const headings=[...body.querySelectorAll('h3[id]')];
      if(headings.length){
        const toc=details(labels.toc+' · '+headings.length,'article-toc wiki-mobile-only');
        const links=document.createElement('div');links.className='toc-links';
        for(const heading of headings){
          const a=document.createElement('a');a.href='#'+article.id+'/'+heading.id;a.textContent=heading.textContent.trim();links.append(a);
        }
        toc.append(links);body.prepend(toc);
      }
    }
    for(const table of body.querySelectorAll('table')){
      let wrap=table.closest('.wiki-table-wrap,.al-scroll');
      if(!wrap){wrap=document.createElement('div');wrap.className='wiki-table-wrap';table.before(wrap);wrap.append(table);}
      if(wrap.classList.contains('wiki-table-wrap')&&!wrap.previousElementSibling?.classList.contains('mobile-scroll-hint')){
        const hint=document.createElement('p');hint.className='wiki-mobile-only mobile-scroll-hint';hint.textContent=labels.scroll;wrap.before(hint);
      }
    }
  }
  function syncLayout(){
    menu.open=!mobile.matches;quickMenu.open=!mobile.matches;
    for(const t of originalTocs)t.node.open=mobile.matches?false:t.open;
  }
  syncLayout();
  if(mobile.addEventListener)mobile.addEventListener('change',syncLayout);else mobile.addListener(syncLayout);
  menu.addEventListener('click',e=>{if(mobile.matches&&e.target.closest('a'))menu.open=false;});
  document.addEventListener('click',e=>{
    if(!mobile.matches)return;
    const a=e.target.closest('.article-toc a');
    if(a){
      const toc=a.closest('details');if(toc)toc.open=false;
      if(a.hash===location.hash){const id=decodeURIComponent(a.hash.slice(1)).split('/')[1];document.getElementById(id)?.scrollIntoView({block:'start'});}
    }
  });
  window.addEventListener('hashchange',()=>{if(mobile.matches)menu.open=false;});
  // The main router has already run when this deferred script loads; restore a deep link after changing the layout.
  if(mobile.matches&&location.hash.includes('/')&&!location.hash.startsWith('#suche/')){
    const id=decodeURIComponent(location.hash.slice(1)).split('/')[1];requestAnimationFrame(()=>document.getElementById(id)?.scrollIntoView({block:'start'}));
  }
})();
