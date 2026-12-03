'use strict';
/* Sensor comparison exports. Local only; no hardware access or external dependencies. */
const ELMOS_SENSOR_COMPARE_EXPORT=(()=>{
 const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
 const rowValues=(row,n)=>row.group?[row.label,...Array(n-1).fill('')]:[row.label,...row.values,row.diff?'Ja':'Nein'];
 function csv(report){
  const n=report.headers.length;
  const cell=x=>{let v=String(x??'');if(/^[=+@\-\t\r]/.test(v)&&!/^[-+]?\d+(?:[.,]\d+)?$/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';};
  const rows=[report.headers,...report.meta.map(r=>[...r,'']),...report.sections.flatMap(s=>[[s.title,...Array(n-1).fill('')],...s.rows.map(row=>rowValues(row,n))])];
  return '\uFEFF'+rows.map(row=>row.map(cell).join(';')).join('\r\n');
 }
 function zip(files){
  const encoder=new TextEncoder(),parts=[],central=[];let offset=0,centralSize=0;
  const crc32=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
  const bytes=(n,fill)=>{const a=new Uint8Array(n),v=new DataView(a.buffer);fill((p,x)=>v.setUint16(p,x,true),(p,x)=>v.setUint32(p,x,true));return a;};
  for(const [name,content] of Object.entries(files)){
   const key=encoder.encode(name),data=encoder.encode(content),crc=crc32(data);
   const local=bytes(30,(u16,u32)=>{u32(0,0x04034b50);u16(4,20);u16(12,33);u32(14,crc);u32(18,data.length);u32(22,data.length);u16(26,key.length);});
   const dir=bytes(46,(u16,u32)=>{u32(0,0x02014b50);u16(4,20);u16(6,20);u16(14,33);u32(16,crc);u32(20,data.length);u32(24,data.length);u16(28,key.length);u32(42,offset);});
   parts.push(local,key,data);central.push(dir,key);offset+=local.length+key.length+data.length;centralSize+=dir.length+key.length;
  }
  const end=bytes(22,(u16,u32)=>{u32(0,0x06054b50);u16(8,central.length/2);u16(10,central.length/2);u32(12,centralSize);u32(16,offset);});
  return new Blob([...parts,...central,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 }
 function workbook(report){
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',pkg='http://schemas.openxmlformats.org/package/2006/relationships';
  const decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',n=report.headers.length;
  const sheet=rows=>decl+'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="48" customWidth="1"/><col min="2" max="'+(n-1)+'" width="39" customWidth="1"/><col min="'+n+'" max="'+n+'" width="16" customWidth="1"/></cols><sheetData>'+rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.cells.map((v,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr" s="'+(row.style===2&&(j===0||v==='—')?0:row.style||0)+'"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>';
  const header={cells:report.headers,style:1},meta=report.meta.map(cells=>({cells}));
  const toRows=sections=>sections.flatMap(s=>[{cells:[s.title,...Array(n-1).fill('')],style:3},...s.rows.map(row=>({cells:rowValues(row,n),style:row.group?3:row.diff?2:0}))]);
  const styles=decl+'<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE8F3"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE5A1"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  return zip({
   '[Content_Types].xml':decl+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
   '_rels/.rels':decl+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
   'xl/workbook.xml':decl+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><bookViews><workbookView/></bookViews><sheets><sheet name="Sensoreinstellungen" sheetId="1" r:id="rId1"/><sheet name="EEPROM Rohwerte" sheetId="2" r:id="rId2"/></sheets></workbook>',
   'xl/_rels/workbook.xml.rels':decl+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+rel+'/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>',
   'xl/styles.xml':styles,'xl/worksheets/sheet1.xml':sheet([header,...meta,...toRows(report.sections.filter(s=>!s.raw))]),'xl/worksheets/sheet2.xml':sheet([header,...meta,...toRows(report.sections.filter(s=>s.raw))])
  });
 }
 async function print(report){
  const el=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;};
  document.getElementById('scPrintReport')?.remove();
  const root=el('article');root.id='scPrintReport';
  const header=el('header',undefined,'sc-print-header'),heading=el('div');
  heading.append(el('h1','ELMOS E703.11 · Sensorvergleich'),el('p','Erstellt: '+new Date().toLocaleString('de-CH')+' · Alle Werte, unabhängig vom Bildschirmfilter.'));
  header.append(heading);
  const logoSrc=window.ELMOS_REPORT_LOGO?.read?.();let logo=null;
  if(logoSrc){logo=el('img',undefined,'sc-print-logo');logo.alt='Firmenlogo';const height=window.ELMOS_REPORT_LAYOUT?.read?.()?.logoHeight;logo.style.maxHeight=['8','12','18','24','30'].includes(height)?height+'mm':'18mm';logo.src=logoSrc;header.append(logo);}
  root.append(header);
  const headers=report.headers.slice(0,-1);
  function printTable(rows){
   const t=el('table'),head=el('thead'),h=el('tr');headers.forEach(v=>h.append(el('th',v)));head.append(h);t.append(head);
   const body=el('tbody');for(const row of rows){const tr=el('tr');if(row.group){const td=el('td',row.label,'sc-group');td.colSpan=headers.length;tr.append(td);}else{tr.append(el('th',row.label));row.values.forEach(v=>tr.append(el('td',v,row.diff&&v!=='—'?'sc-diff':'')));}body.append(tr);}t.append(body);root.append(t);
  }
  printTable(report.meta.map(([label,...values])=>({label,values})));
  for(const section of report.sections){root.append(el('h2',section.title));printTable(section.rows);}
  root.append(el('p','Gelb = unterschiedliche vorhandene Werte. — = nicht vorhanden. Nur lesender Vergleich.'));
  document.body.append(root);
  if(logo){try{await logo.decode();}catch{logo.remove();}}
  document.body.classList.add('sc-print');
  const cleanup=()=>{document.body.classList.remove('sc-print');root.remove();};
  window.addEventListener('afterprint',cleanup,{once:true});
  try{window.print();}catch(e){window.removeEventListener('afterprint',cleanup);cleanup();throw e;}
 }
 return {csv,workbook,print};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_SENSOR_COMPARE_EXPORT;
