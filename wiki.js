'use strict';
(function wikiUI(){
 const $=id=>document.getElementById(id),search=$('wikiSearch'),home=$('wikiHome'),results=$('wikiResults'),list=$('resultList');
 const norm=x=>String(x||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ß/g,'ss').replace(/[\u2010-\u2015]/g,'-').replace(/[_/.-]+/g,' ').replace(/\s+/g,' ').trim();
 const aliases={onewire:'one wire plc',magiccookie:'magic cookie',eeprom:'nvm eeprom',i2c:'i2c i²c',bruecke:'brucke',verstaerkung:'verstarkung',tempratur:'temperatur'};
 const articles=[...document.querySelectorAll('.wiki-article')].map(el=>({el,id:el.id,cat:el.dataset.cat,title:el.dataset.title,desc:el.dataset.description,keywords:el.dataset.keywords,body:el.querySelector('.article-body').textContent.replace(/\s+/g,' ').trim()})).map(x=>({...x,nt:norm(x.title),nd:norm(x.desc+' '+x.keywords),nb:norm(x.body)}));
 const nav=[...document.querySelectorAll('[data-nav]')];
 const catName=id=>nav.find(a=>a.dataset.nav===id)?.querySelector('span:nth-child(2)')?.textContent||'Wiki';
 const showOnly=id=>articles.forEach(x=>x.el.hidden=x.id!==id);
 function active(id){nav.forEach(a=>{const on=a.dataset.nav===id;a.classList.toggle('active',on);if(on)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});}
 const words=q=>norm(q).split(' ').filter(Boolean);
 function forms(t){let a=aliases[t];return [...new Set([t,...(a?a.split(' '):[]),t.replace(/ae/g,'a').replace(/oe/g,'o').replace(/ue/g,'u')])];}
 function find(q){
  const tokens=words(q);if(!tokens.length)return [];
  return articles.map(x=>{let score=0;for(const t of tokens){const variants=forms(t);const rank=Math.max(...variants.map(v=>x.nt.includes(v)?12:x.nd.includes(v)?7:x.nb.includes(v)?2:0));if(!rank)return null;score+=rank;}if(x.nt.includes(norm(q)))score+=15;return {...x,score};}).filter(Boolean).sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title,'de'));
 }
 function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
 function highlight(node,value,q){const tokens=words(q);if(!tokens.length){node.textContent=value;return;}const re=new RegExp('('+tokens.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')','gi');let last=0;for(const m of value.matchAll(re)){node.append(document.createTextNode(value.slice(last,m.index)),el('mark','',m[0]));last=m.index+m[0].length;}node.append(document.createTextNode(value.slice(last)));}
 function cards(items,q=''){list.replaceChildren();if(!items.length){list.append(el('p','wiki-note','Keine Treffer. Versuche einen kürzeren Begriff, eine Abkürzung oder einen Registernamen.'));return;}for(const x of items){const link=el('a','result-card');link.href='#'+x.id;const title=el('strong');highlight(title,x.title,q);link.append(el('small','',catName(x.cat)),title,el('p','',x.desc));if(q){const idx=words(q).map(t=>x.nb.indexOf(t)).filter(i=>i>=0).sort((a,b)=>a-b)[0];const start=Math.max(0,(idx||0)-55);const snippet=el('p','snippet');highlight(snippet,(start?'… ':'')+x.body.slice(start,start+190)+(x.body.length>start+190?' …':''),q);link.append(snippet);}list.append(link);}}
 function render(){
  const hash=location.hash.slice(1);let id;try{id=decodeURIComponent(hash);}catch(_){id='home';}
  if(id==='suche'){const q=search.value.trim();if(q){showOnly('');home.hidden=true;results.hidden=false;active('');$('resultsType').textContent='VOLLTEXTSUCHE';$('resultsTitle').textContent='Suchergebnisse';const found=find(q);$('resultsCount').textContent=found.length+' Treffer für «'+q+'»';cards(found,q);return;}id='home';}
  if(id.startsWith('kat-')){const cat=id.slice(4);const found=articles.filter(x=>x.cat===cat);if(found.length){showOnly('');home.hidden=true;results.hidden=false;active(cat);$('resultsType').textContent='THEMENBEREICH';$('resultsTitle').textContent=catName(cat);$('resultsCount').textContent=found.length+' Artikel';cards(found);return;}}
  const [articleId,sectionId]=id.split('/');
  let article=articles.find(x=>x.id===articleId);
  if(!article&&/^reg-\d+$/.test(id)){article=articles.find(x=>x.el.querySelector('#'+id));}
  if(article){home.hidden=true;results.hidden=true;showOnly(article.id);active(article.cat);document.title=article.title+' · ELMOS Wiki';return sectionId||(/^reg-\d+$/.test(id)?id:null);}
  home.hidden=false;results.hidden=true;showOnly('');active('home');document.title='ELMOS E703.11 · Wiki & Nachschlagewerk';
 }
 search.addEventListener('input',()=>{if(search.value.trim()){if(location.hash!=='#suche')location.hash='suche';else render();}else location.hash='home';});
 search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();const x=find(search.value)[0];if(x)location.hash=x.id;}});
 $('clearSearch').addEventListener('click',()=>{search.value='';location.hash='home';search.focus();});
 document.addEventListener('keydown',e=>{if(e.key==='/'&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName||'')){e.preventDefault();search.focus();}});
 function navigate(){const section=render();if(section){const target=document.getElementById(section);if(target&&target.closest('.wiki-article:not([hidden])')){target.scrollIntoView({block:'start'});return;}}window.scrollTo(0,0);}
 window.addEventListener('hashchange',navigate);
 $('themeToggle').addEventListener('click',()=>{const t=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=t;try{localStorage.setItem('elmos-ui-theme-v1',t);}catch(_){}});
 const fmt=(x,d=5)=>new Intl.NumberFormat('de-CH',{maximumFractionDigits:d}).format(x);
 function calculate(kind,v){if(Object.values(v).some(x=>!Number.isFinite(x)))return 'Bitte alle Eingabewerte ausfüllen.';if(kind==='bridge'){if(v.r<=0||v.ptc<=0||v.v<=0)return 'Widerstände und Spannung müssen positiv sein.';const r=1/(1/v.r+1/v.ptc),i=v.v/r*1e6;if(!Number.isFinite(r)||r<=0||!Number.isFinite(i))return 'Werte ausserhalb des Rechenbereichs.';return 'Gesamtwiderstand: '+fmt(r,3)+' Ω\nBrückenstrom: '+fmt(i,3)+' µA';}const dt=v.t2-v.t1;if(dt===0||v.s1===0)return 'Temperaturdifferenz und Referenzspanne dürfen nicht null sein.';const tk0=(v.b2-v.b1)/dt*100,tkr=(v.s2/v.s1-1)/dt*10000;if(!Number.isFinite(tk0)||!Number.isFinite(tkr))return 'Werte ausserhalb des Rechenbereichs.';return 'TK0: '+fmt(tk0)+' mV/V pro 100 K\nTKR: '+fmt(tkr)+' % pro 100 K';}
 for(const panel of document.querySelectorAll('[data-calc]')){const update=()=>{const v=Object.fromEntries([...panel.querySelectorAll('[data-value]')].map(e=>[e.dataset.value,e.valueAsNumber]));panel.querySelector('output').textContent=calculate(panel.dataset.calc,v);};panel.addEventListener('input',update);update();}
 navigate();
})();
