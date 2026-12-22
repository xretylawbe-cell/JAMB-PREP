const fs=require('fs');const src=fs.readFileSync('/mnt/user-data/outputs/qorevia/ai-content-function.ts','utf8');
const a=src.indexOf('const wordsOf'),b=src.indexOf('const ctx = (b) =>');
const enforceCardSize=new Function(src.slice(a,b)+'return enforceCardSize;')();
const W=n=>Array.from({length:n},(_,i)=>'word'+i).join(' ');
const para=(n,end='.')=>(W(n)+end);
const words=t=>t.trim().split(/\s+/).length;
const tbl='| Part | Job |\n|---|---|\n| Nucleus | Controls the cell |\n| Membrane | Lets things in and out |';
const show=(name,cards)=>{console.log(name+' -> '+cards.length+' card(s): '+cards.map(c=>(c.body.includes('|---')?'[TABLE+lead]':words(c.body)+'w')).join(', ')+' | titles: '+cards.map(c=>c.title).join(' / '))};
// 1. one long wall of text (about 250 words, 5 paragraphs)
let r=enforceCardSize({title:'🔬 The nucleus',body:[para(50),para(55),para(48),para(52),para(45)].join('\n\n')});show('long prose (250w)      ',r);
console.log('   every card <= 90 words:',r.every(c=>words(c.body)<=90));
// 2. one giant paragraph of many sentences
r=enforceCardSize({title:'Giant paragraph',body:Array.from({length:30},(_,i)=>'Sentence number '+i+' has a few words in it.').join(' ')});show('single huge paragraph ',r);console.log('   every card <= 110 words:',r.every(c=>words(c.body)<=110));
// 3. prose, a lead-in, a table, then more prose
r=enforceCardSize({title:'📐 Compare',body:[para(60),'Here is how the two parts compare.',tbl,para(50)].join('\n\n')});show('prose + table + prose  ',r);
const tc=r.filter(c=>c.body.includes('|---'));console.log('   table sits with its lead-in only:',tc.length===1&&/^Here is how/.test(tc[0].body)&&words(tc[0].body.replace(tbl,''))<=10,'| table not cut:',tc[0].body.includes(tbl));
// 4. two tables -> each its own card
r=enforceCardSize({title:'Two tables',body:['Table one:',tbl,'Table two:',tbl.replace('Part','Organelle')].join('\n\n')});show('two tables            ',r);console.log('   each table in its own card:',r.filter(c=>c.body.includes('|---')).length===2&&r.every(c=>(c.body.match(/^\|---/gm)||[]).length<=1));
// 5. call-out and list stay whole
r=enforceCardSize({title:'Worked',body:[para(60),'> Example: 2x + 3 = 7\n> so 2x = 4 and x = 2.','- first point\n- second point\n- third point'].join('\n\n')});show('callout + list         ',r);console.log('   callout kept whole:',r.some(c=>c.body.includes('> Example: 2x + 3 = 7\n> so 2x = 4')),'| list kept whole:',r.some(c=>c.body.includes('- first point\n- second point\n- third point')));
// 6. short card untouched
r=enforceCardSize({title:'Short',body:para(40)});show('short card            ',r);console.log('   unchanged:',r.length===1&&r[0].title==='Short');
// 7. total words preserved
const body=[para(50),para(55),para(48),para(52),para(45)].join('\n\n');r=enforceCardSize({title:'T',body});console.log('no words lost:',r.map(c=>words(c.body)).reduce((x,y)=>x+y,0)===words(body));
