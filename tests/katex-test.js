const path='/mnt/user-data/outputs/qorevia/math.js';
let pass=0,total=0;const chk=(n,ok,extra)=>{total++;if(ok)pass++;console.log((ok?'PASS ':'FAIL ')+n.padEnd(58)+(extra?' '+extra:''))};
// ---- A: KaTeX not available (offline): built-in formatter
global.window=global;global.document={head:{appendChild(){}},getElementById:()=>null,createElement:()=>({}),querySelectorAll:()=>[]};
let M=require(path);
let h=M.inline('Now $6 \\div 5 = 1$ remainder $1$.');
chk('offline: still shows proper maths, never raw code',/6 ÷ 5 = 1/.test(h.replace(/<[^>]+>/g,''))&&!/\$|\\div/.test(h.replace(/data-tex="[^"]*"/g,'')));
chk('offline: marks it so KaTeX can upgrade it later',/data-tex="/.test(h));
// ---- B: KaTeX present
global.katex={renderToString:(src,o)=>{if(/BAD/.test(src))throw new Error('ParseError');return '<span class="katex'+(o.displayMode?' dm':'')+'" data-o="'+[o.throwOnError,o.strict,o.trust].join()+'">KATEX['+src+']</span>'}};
delete require.cache[require.resolve(path)];M=require(path);
h=M.inline('Evaluate $\\frac{3}{4}$ and $$E=mc^2$$');
chk('with KaTeX: inline maths goes through KaTeX',h.includes('KATEX[\\frac{3}{4}]'));
chk('with KaTeX: display maths is wrapped for scrolling',/qkd[^>]*><span class="katex dm"/.test(h));
chk('KaTeX asked to be safe (no trust, strict ignore)',h.includes('data-o="true,ignore,false"'));
h=M.inline('Bad: $BAD\\command$ and good: $x^2$');
chk('invalid TeX falls back instead of showing red errors',/qm" data-tex/.test(h)&&h.includes('KATEX[x^2]'));
chk('text outside maths still escaped',M.inline('<script>x</script> $a$').startsWith('&lt;script&gt;'));
// ---- C: late arrival upgrades what is already on screen
const inserted=[],removed=[];const parent={insertBefore(n){inserted.push(n);n.moved=true},removeChild(n){removed.push(n)}};
const el={getAttribute:k=>k==='data-tex'?encodeURIComponent('\\frac{1}{2}'):'0',parentNode:parent};
global.document={head:{appendChild(){}},getElementById:()=>null,querySelectorAll:()=>[el],createElement:()=>{const w={set innerHTML(v){w._v=v;w._n={v}},get innerHTML(){return w._v},get firstChild(){return w._n&&!w._n.moved?w._n:null}};return w}};
global.katex=undefined;delete require.cache[require.resolve(path)];M=require(path);global.katex={renderToString:(s)=>'<span class="katex">K['+s+']</span>'};
M.upgrade();
chk('when KaTeX loads late, existing maths is upgraded in place',inserted.length===1&&removed.length===1&&/K\[\\frac\{1\}\{2\}\]/.test(inserted[0].v));
console.log('\n'+pass+'/'+total+' passed');
