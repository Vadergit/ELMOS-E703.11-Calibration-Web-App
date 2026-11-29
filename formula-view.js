'use strict';
// Presentation only: no calibration, transport or hardware access.
const ELMOS_FORMULA_VIEW = (function formulaView(){
 const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const tag=(n,s)=>`<${n}>${s}</${n}>`,mi=s=>tag('mi',esc(s)),mo=s=>tag('mo',esc(s)),mt=s=>tag('mtext',esc(s)),row=s=>tag('mrow',s);
 const symbol=s=>{
  const power=s.match(/([²³⁴⁵⁶⁷⁸⁹⁰¹]+)$/);
  if(power)return tag('msup',symbol(s.slice(0,-power[0].length))+tag('mn',power[0].replace(/[²³⁴⁵⁶⁷⁸⁹⁰¹]/g,c=>'2345678901'['²³⁴⁵⁶⁷⁸⁹⁰¹'.indexOf(c)])));
  if(/^\d[\d’'.,]*$/.test(s))return tag('mn',esc(s));
  const sub=s.match(/^([A-Za-zΑ-Ωα-ω]+)_([A-Za-z0-9]+(?:,[A-Za-z0-9]+)*)$/)||s.match(/^(T|S|K|R|PGA|TPGA|RPGA|sign)(\d+|ADC)$/)||s.match(/^(B|TK0|Vout),([A-Za-z0-9]+(?:,[A-Za-z0-9]+)*)$/);
  if(sub)return tag('msub',mi(sub[1])+mt(sub[2]));
  if(/^(?:mV\/V|ppm\/K|mV\/K|Digits\/K|bar\/K|°C|µA|Ω|mV|K|Digits)$/.test(s))return mt(s);
  if(/^[=≈∈+−–×·*/:;,→±<>%]$/.test(s))return mo(s);
  if(/^[A-Za-zΑ-Ωα-ωΔ][A-Za-z0-9Α-Ωα-ωΔ_,.-]*$/.test(s))return mi(s);
  return mt(s);
 };
 function equation(line){
  if(!/[=≈∈]/.test(line)||/→|(?: und | oder | aus | gemessen|Skalierung aus)|Q3\.12|NVM\[|\[−|_min\/max|,min\/max/.test(line))return mt(line);
  const tokens=line.match(/\[[^\[\]]+\]|(?:Offset-DAC|DSP-Endwert|Post-Gain|Post-Offset|ADC-Spanne|mV\/V|ppm\/K|mV\/K|Digits\/K|bar\/K|°C)|(?:\d[\d’'.,]*[²³⁴⁵⁶⁷⁸⁹⁰¹]*)|(?:[A-Za-zΑ-Ωα-ωΔ][A-Za-z0-9Α-Ωα-ωΔ_]*(?:,[A-Za-z0-9]+)*[²³⁴⁵⁶⁷⁸⁹⁰¹]*)|[^\s]/gu)||[];
  let i=0;const op=t=>/^[=≈∈+−–×·*/:;,→±<>%]$/.test(t||'');
  // Treat function calls and parenthesized expressions as single operands.
  // Keep literal labels such as [mV/V] outside mathematical division.
  function atom(){
   const t=tokens[i++];
   if(t==='('){const inner=parse(')');return inner?row(mo('(')+inner.map(x=>x.html).join('')+mo(')')):null;}
   if(!t||t===')'||op(t))return null;
   let result=symbol(t);
   if(/^[A-Za-zΑ-Ωα-ωΔ]/.test(t)&&tokens[i]==='('){
    i++;const inner=parse(')');if(!inner)return null;
    result=row(result+mo('(')+inner.map(x=>x.html).join('')+mo(')'));
   }
   return result;
  }
  function parse(end){
   const nodes=[];
   while(i<tokens.length){
    const t=tokens[i];if(t===end){i++;return nodes;}
    if(t===')')return null;
    if(t.startsWith('[')){i++;nodes.push({html:mt(t),operand:false});continue;}
    if(t==='/'){
     i++;const prev=nodes[nodes.length-1],next=tokens[i];
     if(!prev?.operand||!next||op(next)||next===')'||next.startsWith('[')){nodes.push({html:mo('/'),operand:false});continue;}
     const rhs=atom();if(!rhs)return null;
     let numerator=nodes.pop().html;
     while(nodes.length>=2&&nodes[nodes.length-2].operand&&/^[×·*]$/.test(nodes[nodes.length-1].token||'')){
      const operation=nodes.pop().html; numerator=nodes.pop().html+operation+numerator;
     }
     nodes.push({html:tag('mfrac',row(numerator)+row(rhs)),operand:true});continue;
    }
    if(op(t)){i++;nodes.push({html:symbol(t),operand:false,token:t});continue;}
    const result=atom();if(!result)return null;nodes.push({html:result,operand:true});
   }
   return end?null:nodes;
  }
  const result=parse(null);return result?result.map(x=>x.html).join(''):mt(line);
 }
 function markup(value){
  const joined=[];for(const line of String(value??'').split('\n')){if(joined.length&&(/^\s+/.test(line)||/=\s*$/.test(joined[joined.length-1])))joined[joined.length-1]+=' '+line.trim();else joined.push(line);}
  return joined.filter(Boolean).map(line=>`<div class="formula-math-line" translate="no"><math class="formula-math" xmlns="http://www.w3.org/1998/Math/MathML" display="inline" aria-label="${esc(line)}"><mstyle displaystyle="true"><mrow>${equation(line)}</mrow></mstyle></math></div>`).join('');
 }
 function render(host,value){host.classList.add('formula-math-host');host.innerHTML=markup(value);}
 function comparison(formula,example,label='Berechnung mit aktuellen Werten'){
  const el=(tag,cls,text)=>{const e=document.createElement(tag);e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  const grid=el('div','formula-comparison'),left=el('div','formula-general');
  left.append(el('small','formula-column-label','Allgemeine Formel'));const math=el('div','formula-equation');render(math,formula);left.append(math);grid.append(left);
  if(example){const right=el('div','formula-numeric');right.append(el('small','formula-column-label',label),el('div','formula-current',example));grid.append(right);}else grid.classList.add('formula-only');return grid;
 }
 return Object.freeze({markup,render,comparison});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ELMOS_FORMULA_VIEW;
