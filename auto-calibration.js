/* Autoabgleich Beta 1. Read-only DPI serial probe; no pressure control, no SSC writes. */
(function(){
'use strict';
const buildPlan=function buildPlan(p) {
 const {max,low,high,temp}=p;
 if(![max,low,high,temp].every(Number.isFinite)||max<=0||low<0||high>100||low>=high||temp< -40||temp>150)throw Error('Ungültiges Sensorprofil');
 return [
 ['Sensoridentität und NVM-Sicherung prüfen',null],
 ['Druck entlasten, Nullpunkt messen',0],
 ['Brückenhub ermitteln',max],
 ['AFE optimieren und rücklesen',null],
 ['Messpunkt 1 aufnehmen',max*low/100],
 ['Messpunkt 2 aufnehmen',max*high/100],
 ['DSP berechnen und im RAM prüfen',null],
 ['Unabhängige Kontrolle bei 50 %',max/2],
 ['Endwert prüfen',max],
 ['NVM-Freigabe bestätigen',null],
 ['Neustart, Abschlussprüfung, Druck entlasten',0]];
};
if(typeof module!=='undefined'&&module.exports){module.exports={buildPlan};return}
const key='elmos-auto-cal-beta1',usedKey='elmos-pressure-role-used-v1';
const get=k=>{try{return localStorage.getItem(k)==='1'}catch{return false}};
const save=(k,v)=>{try{localStorage.setItem(k,v?'1':'0')}catch{}};
let enabled=get(key),used=get(usedKey),sensorPort=null,busy=false,run=0;
const reserved=new WeakSet();
window.ELMOS_AUTO_CAL=Object.freeze({
 isPressurePort:p=>!!p&&reserved.has(p),
 markSensorPort:p=>{if(p&&!reserved.has(p))sensorPort=p},
 sensorPorts:async()=>{const ports=await navigator.serial.getPorts();return ports.filter(p=>!reserved.has(p)&&(!(enabled||used)||p===sensorPort))}
});
const $=id=>document.getElementById(id),api=()=>window.ELMOS_GUIDED_API;
function status(s){$('acStatus').textContent=s}
function ui(){
 $('acEnabled').checked=enabled;$('acOpen').hidden=!enabled;
 if($('acTile'))$('acTile').hidden=!enabled;
 for(const id of ['acRead','acDemo','acClose','acMax','acLow','acHigh','acTemp','acOutput','acBaud','acBits','acParity','acStop','acFlow','acSafe'])$(id).disabled=busy;
}
function render(){
 const out=$('acPlan');out.replaceChildren();
 const n=id=>$(id).value.trim()===''?NaN:Number($(id).value);
 try{
 const steps=buildPlan({max:n('acMax'),low:n('acLow'),high:n('acHigh'),temp:n('acTemp')});
 for(const [label,bar] of steps){const li=document.createElement('li');li.textContent=label+(bar===null?'':' · '+Number(bar.toFixed(6))+' bar');out.append(li)}
 return steps;
 }catch(e){status(e.message);return null}
}
async function demo(){
 if(busy)return;const steps=render();if(!steps)return;
 busy=true;ui();const id=++run;$('acAbort').disabled=false;
 try{
 for(let i=0;i<steps.length;i++){
 if(id!==run)return;
 [...$('acPlan').children].forEach((el,j)=>el.dataset.state=j<i?'done':j===i?'active':'');
 status('SIMULATION · '+(i+1)+'/'+steps.length+' · '+steps[i][0]);await new Promise(r=>setTimeout(r,350));
 }
 if(id===run){[...$('acPlan').children].forEach(el=>el.dataset.state='done');status('Simulation abgeschlossen. Keine Hardwareaktion.')}
 }finally{busy=false;$('acAbort').disabled=true;ui()}
}
async function probe(){
 if(busy||!enabled)return;
 if(!$('acSafe').checked){status('Prüfbedingungen bestätigen.');return}
 if(!navigator.serial||!window.isSecureContext){status('Web Serial benötigt Chrome/Edge über HTTPS.');return}
 if(!api()?.state?.().chip||api()?.state?.().demo){status('Zuerst realen Sensoradapter bei abgezogenem DPI-USB-Kabel verbinden und UID bestätigen.');return}
 busy=true;ui();let port=null,opened=false,reader=null,writer=null,timer=null,raw='';
 try{
 const selected=await navigator.serial.requestPort();
 if(api()?.isSensorPort?.(selected)||selected===sensorPort||selected.readable||selected.writable)throw Error('Sensorport oder bereits belegter Port. Druckregler separat wählen.');
 port=selected;reserved.add(port);used=true;save(usedKey,true);
 await port.open({baudRate:Number($('acBaud').value),dataBits:Number($('acBits').value),parity:$('acParity').value,stopBits:Number($('acStop').value),flowControl:$('acFlow').value});opened=true;
 reader=port.readable.getReader();writer=port.writable.getWriter();
 // K163 Direct Mode: CR requests current output; no pressure-setting commands.
 await Promise.race([writer.write(Uint8Array.of(13)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Sende-Timeout')),2000)})]);clearTimeout(timer);timer=null;
 writer.releaseLock();writer=null;
 const receive=async()=>{const decoder=new TextDecoder();while(raw.length<4096){const r=await reader.read();if(r.done)throw Error('Port geschlossen');raw+=decoder.decode(r.value,{stream:true});if(/[^\r\n][\r\n]/.test(raw))return raw}throw Error('Antwort zu lang')};
 const result=await Promise.race([receive(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Keine vollständige Antwort nach 3 s')),3000)})]);
 $('acRaw').textContent=result;status('Rohantwort empfangen. Geräteidentität, Quelle, Druck und Einheit noch nicht validiert.');
 }catch(e){$('acRaw').textContent=raw||'—';status('Lesetest: '+e.message)}
 finally{
 clearTimeout(timer);
 if(writer){try{writer.releaseLock()}catch{}}
 if(reader){try{await reader.cancel()}catch{}try{reader.releaseLock()}catch{}}
 if(opened){try{await port.close()}catch(e){status('USB-Port konnte nicht geschlossen werden: '+e.message)}}
 busy=false;ui()
 }
}
function openDialog(){if(!enabled)return;api()?.closeSettings?.();$('acDialog').showModal();render();ui()}
function mount(){
 const host=$('settingsPanel')?.querySelector('.settings-body');if(!host)return;
 const group=document.createElement('section');group.className='settings-group';
 group.innerHTML='<h3>Automatisierung · Beta 1</h3><div class="settings-switch-row"><label class="toggle"><input type="checkbox" id="acEnabled"><span><strong>Automatischen Sensorabgleich aktivieren</strong><small>Ablaufvorschau und DPI-520-Lesetest</small></span></label></div><button type="button" id="acOpen" hidden>Autoabgleich öffnen</button>';host.append(group);
 const d=document.createElement('dialog');d.id='acDialog';
 d.innerHTML='<h2>Automatischer Sensorabgleich · Beta 1</h2><p>2 Druckpunkte, keine Temperaturkorrektur. Vorschau und lesender Verbindungstest; reale Drucksteuerung, SSC-Kalibrierung und NVM-Schreiben sind noch gesperrt.</p><section><h3>Sensorprofil</h3><div class="ac-grid"><label>Nenndruck 0 bis [bar rel.]<input id="acMax" type="number" min="0" step="any" value="6"></label><label>Temperatur [°C]<input id="acTemp" type="number" value="25"></label><label>Messpunkt 1 [%]<input id="acLow" type="number" min="0" max="100" value="10"></label><label>Messpunkt 2 [%]<input id="acHigh" type="number" min="0" max="100" value="90"></label><label>Ausgang<select id="acOutput"><option>Analog</option><option>Digital</option></select></label></div><ol id="acPlan"></ol><div class="ac-actions"><button type="button" id="acDemo">Ablauf simulieren</button><button type="button" id="acAbort" disabled>Simulation abbrechen</button></div></section><section><h3>DPI 520 · RS232-Lesetest</h3><p>Nur mit isolierter Druckversorgung und bestätigter Druckfreiheit. DPI 520: HOST-Anschluss, Direct Mode, passende Schnittstellenparameter und CR/LF-Terminator. Kein XON/XOFF in dieser Beta.</p><div class="ac-grid"><label>Baudrate<select id="acBaud"><option>1200</option><option>2400</option><option>4800</option><option selected>9600</option><option>19200</option></select></label><label>Datenbits<select id="acBits"><option>7</option><option selected>8</option></select></label><label>Parität<select id="acParity"><option value="none">Keine</option><option value="even">Gerade</option><option value="odd">Ungerade</option></select></label><label>Stopbits<select id="acStop"><option>1</option><option>2</option></select></label><label>Flusskontrolle<select id="acFlow"><option value="none">Keine</option><option value="hardware">RTS/CTS</option></select></label></div><label class="ac-check"><input type="checkbox" id="acSafe"> Druckversorgung isoliert, Druckfreiheit und HOST-Anschluss geprüft. Sensor separat verbunden, DPI-USB-Port eindeutig identifiziert.</label><button type="button" id="acRead">DPI-USB auswählen und Rohantwort lesen</button><pre id="acRaw">—</pre><small>Es wird ausschliesslich CR gesendet. Keine validierte Druckmessung. Nach Nutzung Sensorport beim Neustart explizit auswählen.</small></section><p id="acStatus" role="status" aria-live="polite">Bereit.</p><button type="button" id="acClose">Schliessen</button>';
 document.body.append(d);const style=document.createElement('style');style.textContent='#acDialog{width:min(750px,94vw);max-height:90vh;overflow:auto;padding:22px;border:1px solid #8196aa;border-radius:14px;background:Canvas;color:CanvasText}#acDialog::backdrop{background:#0007}#acDialog section{border:1px solid #8196aa55;border-radius:9px;padding:14px;margin:12px 0}#acDialog .ac-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}#acDialog .ac-grid label{display:grid;gap:4px}#acDialog .ac-actions{display:flex;flex-wrap:wrap;gap:8px}#acDialog .ac-check{display:flex;align-items:flex-start;gap:8px;margin:12px 0}#acDialog .ac-check input{width:auto}#acDialog li{padding:4px}#acDialog li[data-state=active]{font-weight:700;color:#1682cb}#acDialog li[data-state=done]{color:#218457}#acDialog pre{white-space:pre-wrap;overflow-wrap:anywhere}';document.head.append(style);
 $('acEnabled').addEventListener('change',()=>{enabled=$('acEnabled').checked;save(key,enabled);ui()});$('acOpen').addEventListener('click',openDialog);$('acClose').addEventListener('click',()=>d.close());d.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
 $('acRead').addEventListener('click',probe);$('acDemo').addEventListener('click',demo);$('acAbort').addEventListener('click',()=>{run++;status('Simulation abgebrochen. Keine Hardwareaktion.')});
 for(const id of ['acMax','acLow','acHigh','acTemp'])$(id).addEventListener('input',render);
 function tile(){const grid=document.querySelector('#gwPage0 .gw-columns');if(!grid||$('acTile'))return;const b=document.createElement('button');b.type='button';b.id='acTile';b.className='gw-choice';b.innerHTML='<span class="gw-choice-icon">⚙</span><strong>Automatischer Sensorabgleich</strong><small>Beta · Ablaufvorschau und DPI-Lesetest</small>';b.hidden=!enabled;b.addEventListener('click',openDialog);grid.prepend(b)}
 tile();new MutationObserver(tile).observe(document.body,{childList:true,subtree:true});render();ui()
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();