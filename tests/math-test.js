const M=require('/mnt/user-data/outputs/qorevia/math.js');
const txt=h=>h.replace(/<[^>]+>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/&quot;/g,'"');
let pass=0,total=0;
function t(name,input,must,mustNot){total++;const h=M.inline(input).replace(/ data-tex="[^"]*"/g,''),p=txt(h);const okM=(must||[]).every(m=>typeof m==='string'?(h.includes(m)||p.includes(m)):m.test(h));const okN=(mustNot||[]).every(m=>typeof m==='string'?!h.includes(m)&&!p.includes(m):!m.test(h));const ok=okM&&okN;if(ok)pass++;console.log((ok?'PASS ':'FAIL ')+name.padEnd(38)+' -> '+p.replace(/\s+/g,' ').slice(0,110));if(!ok)console.log('       html:',h.slice(0,260))}
// your exact examples
t('your example 1 (carry sums)','Right column: $2 + 4 = 6$. Now $6 \\div 5 = 1$ remainder $1$. Write 1, carry 1.',['6 ÷ 5 = 1','2 + 4 = 6'],['$','\\div']);
t('your example 2 (carry text)','Middle column: $4 + 3 + 1\\text{ (carry)} = 8$.',['4 + 3 + 1 (carry) = 8'],['$','\\text']);
t('your example 3 (base subscript)','Final result: $1131_5$.',['<sub>5</sub>'],['$','_5']);
t('your example 4 (convert)','Example: Convert $1011_2$ to base 10.\nWorking: $(1 \\times 2^3) + (0 \\times 2^2) + (1 \\times 2^1) + (1 \\times 2^0)$\n$= 8 + 0 + 2 + 1 = 11_{10}$.',['(1 × 2<sup>3</sup>)','<sub>10</sub>','<sub>2</sub>'],['$','\\times']);
// physics / maths
t('fraction','$s = ut + \\frac{1}{2}at^2$',['class="qfr"','<sup>2</sup>'],['$','\\frac']);
t('gravitation','$F = \\frac{Gm_1m_2}{r^2}$',['m<sub>1</sub>m<sub>2</sub>','r<sup>2</sup>'],['$']);
t('quadratic formula','$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$',['±','√<span class="qov">b<sup>2</sup> − 4ac</span>'],['$','\\sqrt','\\pm']);
t('degrees','$\\theta = 30^\\circ$',['θ = 30°'],['<sup>°','\\circ']);
t('standard form + unit','$5 \\times 10^{-3}\\,\\text{m}$',['5 × 10<sup>−3</sup>'],['\\text','\\,']);
t('log base','$\\log_{10} 100 = 2$',['qfn">log','<sub>10</sub>'],['\\log']);
t('inequality (< > escaped)','$a \\leq b$ and $x < 5$ and $y > 2$',['a ≤ b','x &lt; 5','y &gt; 2'],['\\leq']);
t('delta, omega, pi','$\\Delta T = \\omega \\pi r$',['Δ','ω','π'],['\\Delta']);
t('vector','$\\vec{F} = m\\vec{a}$',['F⃗','a⃗'],['\\vec']);
t('sum with limits','$\\sum_{i=1}^{n} i$',['∑','<sub>i=1</sub>','<sup>n</sup>'],['\\sum']);
t('left right brackets','$\\left( \\frac{1}{2} \\right)^2$',['(','qfr','<sup>2</sup>'],['\\left','\\right']);
t('display maths','$$E = mc^2$$',['qmd','E = mc<sup>2</sup>'],['$$']);
t('\\( \\) style','Use \\(a^2 + b^2 = c^2\\) here.',['a<sup>2</sup> + b<sup>2</sup> = c<sup>2</sup>'],['\\(']);
t('nth root','$\\sqrt[3]{27} = 3$',['qrt">3','27'],['\\sqrt']);
t('percent + dollars stay','It costs $5 and then $10 more. Rate is 5\\%',['$5','$10'],[]);
t('bold outside maths kept','This is **important** and $x^2$.',['<b>important</b>','<sup>2</sup>'],[]);
// safety
t('script inside maths is escaped','$<script>alert(1)</script>$',['&lt;script&gt;'],[/<script/i]);
t('script in plain text escaped','<img src=x onerror=alert(1)> $x$',['&lt;img'],[/<img/i]);
t('unknown command is skipped','$\\unknowncmd{a} + b$',['a + b'],['unknowncmd','\\']);
t('no maths -> only escaped','Plain text <b> & more',['&lt;b&gt; &amp; more'],[]);
t('unbalanced $ left alone','Only one $ sign here',['one $ sign'],[]);
console.log('\n'+pass+'/'+total+' passed');
