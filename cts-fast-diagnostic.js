'use strict';
const makeCTSFastDiagnostic=function diagnostic(){
 function request(address){if(!Number.isInteger(address)||address<1||address>32)throw Error("CTS-Adresse 1–32 erforderlich");const a=128+address,s=211;return [2,a,s,(a^s)|128,3]}
 function inspect(bytes,address){let issues=[],echo=false;
 for(let i=0;i<bytes.length;i++){if(bytes[i]!==2)continue;let e=bytes.indexOf(3,i+1);if(e<0){issues.push("incomplete");continue;}const f=bytes.slice(i,e+1);i=e;if(f.length<5||f.slice(1,-1).some(b=>!(b&128))){issues.push("frame");continue;}const a=f[1]-128;let crc=128|f.slice(1,-2).reduce((x,b)=>x^b,0);if(crc!==f.at(-2)){issues.push("checksum");continue;}if(a!==address){issues.push("address:"+a);continue;}const msg=String.fromCharCode(...f.slice(2,-2).map(b=>b&127));if(msg==="S"){echo=true;continue;}if(/^S[01]{8}[\x00-\x7f]$/.test(msg))return {kind:"ok",message:msg,running:msg[1]==="1",fault:msg[2]==="1",issues,echo};issues.push("unexpected:"+JSON.stringify(msg));}
 const kind=issues.find(x=>x.startsWith("address:"))?"address":issues.includes("checksum")?"checksum":issues.some(x=>x.startsWith("unexpected:"))?"unexpected":issues.length?"frame":echo?"echo":bytes.length?"noise":"silence";return {kind,issues,echo};}
 return {request,inspect};
};
if(typeof module!=='undefined'&&module.exports)module.exports=makeCTSFastDiagnostic();else window.CTS_FAST_DIAGNOSTIC=makeCTSFastDiagnostic();
