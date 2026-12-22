const fs=require('fs');const src=fs.readFileSync('/mnt/user-data/outputs/qorevia/ai-content-function.ts','utf8');
const a=src.indexOf('function safeSvg'),b=src.indexOf('async function drawSketch');
const safeSvg=new Function(src.slice(a,b)+'return safeSvg;')();
const good='<svg viewBox="0 0 800 500"><rect width="800" height="500" fill="#ffffff"/><circle cx="400" cy="250" r="100" fill="#ebe5fa" stroke="#2a0f6b" stroke-width="4"/><text x="400" y="255" font-size="22" text-anchor="middle" font-family="sans-serif">Nucleus</text></svg>';
const cases=[
 ['valid labelled diagram',good,true],
 ['missing xmlns gets one added',good,true],
 ['<script> tag','<svg><script>alert(1)</script></svg>',false],
 ['onload handler','<svg onload="alert(1)"><rect/></svg>',false],
 ['onclick on a shape','<svg><rect onclick="x()"/></svg>',false],
 ['javascript: link','<svg><a href="javascript:alert(1)"><rect/></a></svg>',false],
 ['external image','<svg><image href="https://evil.example/x.png"/></svg>',false],
 ['foreignObject (HTML inside)','<svg><foreignObject><div>hi</div></foreignObject></svg>',false],
 ['style element','<svg><style>*{}</style></svg>',false],
 ['xlink href','<svg xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/></svg>',false],
 ['data: URI','<svg><rect fill="url(data:text/html,x)"/></svg>',false],
 ['XML entity trick','<!DOCTYPE svg [<!ENTITY a "b">]><svg></svg>',false],
 ['not an svg at all','<div>hello</div>',false],
 ['huge file','<svg>'+'<rect/>'.repeat(8000)+'</svg>',false]];
let ok=0;for(const [n,s,exp] of cases){const r=safeSvg(s);const pass=(!!r)===exp;if(pass)ok++;console.log((pass?'PASS':'FAIL'),n.padEnd(34),r?'accepted':'rejected')}
console.log(ok+'/'+cases.length+' correct');
console.log('xmlns added:',/xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(safeSvg(good)),'| viewBox kept:',/viewBox="0 0 800 500"/.test(safeSvg(good)));
