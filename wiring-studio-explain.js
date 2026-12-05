// End-to-end test of the BATCHED lesson flow + duplicate handling: real mod-studio.js -> real ai-content function -> fake Gemini
const fs=require('fs'),vm=require('vm');const SRC='/mnt/user-data/outputs/qorevia/', sc=process.argv[2]||'flow';
const words=n=>Array.from({length:n},(_,i)=>'word'+i).join(' ');
const card=(i)=>({kind:'text',title:'Section '+i,body:('The **term'+i+'** is explained here. '+words(40)+'\n\n').repeat(4)+'Common mistake: confusing it.'});
const Q=(n,t)=>({kind:'quiz',body:t||('Which statement about cell part number '+n+' is correct?'),options:['A'+n,'B'+n,'C'+n,'D'+n],correct_index:n%4,explanation:'Because '+n});
const plan={title:'Parts of a cell',summary:'The main parts of a cell.',sections:Array.from({length:6},(_,i)=>({title:'Section '+(i+1),focus:'Explains idea '+(i+1)}))};
let handler,calls=[];global.Deno={env:{get:k=>({GEMINI_API_KEY:'fake',SUPABASE_URL:'https://x.supabase.co',SUPABASE_ANON_KEY:'a'}[k])},serve:h=>{handler=h}};
const log={ins:[],upd:[],del:[],rpc:[]};
global.fetch=async(url,opts)=>{url=String(url);
 if(url.includes('rpc/is_academy_staff'))return new Response('true');
 if(url.includes('rpc/ai_use')){log.rpc.push('ai_use '+opts.body);return new Response('null')}
 if(url.includes('generativelanguage')&&url.includes('/models?'))return new Response(JSON.stringify({models:[]}));
 if(url.includes('generativelanguage')){const b=JSON.parse(opts.body),sys=b.systemInstruction.parts[0].text,u=b.contents[0].parts[0].text;calls.push(sys.slice(0,40));
   let out;
   if(sys.includes('planning a textbook-style lesson'))out=plan;
   else if(sys.includes('Write ONLY the sections'))out={pages:[...u.matchAll(/^(\d+)\. (.+?) — /gm)].map(m=>card(+m[1]))};
   else if(sys.includes('check understanding of a lesson')){ // first call returns 3 (one a duplicate of an existing bank question), top-up gives more
      const n=(global.__q=(global.__q||0)+1); out={pages: n===1?[Q(1),Q(2,'What is the powerhouse of the cell?'),Q(3)]:[Q(4),Q(5),Q(6),Q(7),Q(8)]}}
   else if(sys.includes('does not explain its idea well enough'))out={pages:[{kind:'text',title:'Explaining it more simply',body:'Think of it like a school. '+words(60)},{kind:'text',title:'A worked example',body:'Step 1. '+words(60)}]};
   else if(sys.includes('checking multiple-choice'))out={answers:['A','B']};
   else if(sys.includes('examiner')||sys.includes('ORIGINAL')) out={questions:[
      {question:'Which organelle makes ATP in the cell?',a:'Mitochondrion',b:'Ribosome',c:'Golgi body',d:'Lysosome',correct:'A',explanation:'x'},
      {question:'Which organelle makes ATP in a cell?',a:'Mitochondrion',b:'Ribosome',c:'Golgi',d:'Lysosome',correct:'A',explanation:'x'},   // near-duplicate of the first
      {question:'The cell wall of plants is made of?',a:'Chitin',b:'Cellulose',c:'Keratin',d:'Lipid',correct:'B',explanation:'x'},
      {question:'What is the powerhouse of the cell?',a:'Mitochondrion',b:'Nucleus',c:'Vacuole',d:'Wall',correct:'A',explanation:'x'}]};  // already in the bank
   else out={};
   return new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(out)}]}}]}));}
 if(url.includes('/functions/v1/ai-content')){ if(sc==='oldfn'){return new Response(JSON.stringify({error:'Unknown mode.'}),{status:400})} return handler(new Request(url,{method:opts.method,headers:opts.headers,body:opts.body}))}
 throw new Error('unexpected '+url)};
vm.runInThisContext(fs.readFileSync(SRC+'ai-content-function.ts','utf8').replace('// @ts-nocheck',''));
const els={};const mk=id=>({id,value:'',innerHTML:'',textContent:'',disabled:false,checked:false,files:[],style:{},dataset:{},classList:{add(){},remove(){},toggle(){}},closest(){return null},querySelectorAll(){return[]},appendChild(){},scrollIntoView(){},querySelector(){return{style:{},onclick:null}},addEventListener(){},remove(){},insertAdjacentHTML(){}});
global.window=global;const $=id=>els[id]||(els[id]=mk(id));global.document={getElementById:$,createElement:mk,head:{appendChild(){}},body:{appendChild(){}}};
const DB={subjects:[{id:1,name:'Biology'}],topics:[{id:10,name:'Cell Biology',subject_id:1}],lessons:[{id:100,title:'Parts of a cell',topic_id:10,parent_id:null,is_published:false}],lesson_plans:[],lesson_pages:[],questions:[{question_text:'What is the powerhouse of the cell?',topic_id:10,subject_id:1},{question_text:'Name the control centre of the cell.',topic_id:10,subject_id:1}]};
let nextId=500;
const db={auth:{getSession:async()=>({data:{session:{access_token:'t'}}})},
 from(t){const q={_t:t,select(){return q},order(){return q},eq(c,v){q._eq=[c,v];return q},in(c,v){q._in=[c,v];return q},range(a,b){q._range=[a,b];return q},limit(){return q},single(){q._single=1;return q},
  insert(r){const rows=Array.isArray(r)?r:[r];if(rows.length>1){const k=Object.keys(rows[0]).sort().join();if(rows.some(x=>Object.keys(x).sort().join()!==k)){q._err='All object keys must match';return q}}
     rows.forEach(x=>{x.id=x.id||nextId++;DB[t]=(DB[t]||[]);DB[t].push(Object.assign({},x))});log.ins.push([t,rows.length]);q._ret=rows[0];return q},
  update(r){log.upd.push([t,r]);q._w=r;return q},delete(){q._del=1;return q},
  then(res){ if(q._err)return res({data:null,error:{message:q._err}});
   if(q._del){const [c,v]=q._eq||[];if(c)DB[t]=(DB[t]||[]).filter(x=>x[c]!==v);log.del.push(t);return res({data:null,error:null})}
   if(q._w){const [c,v]=q._eq||[];(DB[t]||[]).forEach(x=>{if(x[c]===v)Object.assign(x,q._w)});return res({data:null,error:null})}
   if(q._ret)return res({data:{id:q._ret.id},error:null});
   let rows=(DB[t]||[]).slice();if(q._eq)rows=rows.filter(x=>x[q._eq[0]]===q._eq[1]);if(q._in)rows=rows.filter(x=>q._in[1].includes(x[q._in[0]]));if(q._range)rows=rows.slice(q._range[0],Math.min(q._range[1]+1,q._range[0]+1000));
   if(t==='lesson_pages')rows.sort((a,b)=>a.position-b.position);
   if(q._single)return res({data:rows[0]||null,error:null});return res({data:rows,count:rows.length,error:null})}};return q},
 rpc:async(n,a)=>{log.rpc.push(n);if(n==='import_questions'){global.__sent=a.p_rows.length;return{data:a.p_rows.length-1,error:null}}return{data:[],error:null}}};
console.log('real dashboard supplies:',JSON.stringify(require('./load-dashboard.js')()));
vm.runInThisContext(fs.readFileSync(SRC+'mod-studio.js','utf8'));
const tick=ms=>new Promise(r=>setTimeout(r,ms)),click=(root,id,ds)=>root.onclick({target:{closest:()=>({dataset:ds||{},id:id||''})}});
const txt=()=>$('stmsg').innerHTML.replace(/<[^>]+>/g,'').replace(/&#39;/g,"'").replace(/&quot;/g,'"');
const wc=s=>String(s).split(/\s+/).filter(Boolean).length;
(async()=>{Mods.studio.mount(db,{id:'u'});await tick(20);const root=$('stu');
 if(sc==='questions'){
   $('st_sub').value='1';$('st_top').value='10';$('st_n').value='4';$('st_d').value='mixed';$('st_v').checked=false;
   await click(root,'st_go');await tick(120);console.log('generate :',txt());
   const shown=$('st_res').innerHTML;
   console.log('  kept drafts:',(shown.match(/data-f="question"/g)||[]).length,'| exact bank duplicate shown?',/powerhouse/i.test(shown),'| near-duplicate shown?',(shown.match(/Which organelle makes ATP/g)||[]).length>1);
   $('st_pub').value='0';await click(root,'st_save');await tick(60);console.log('save     :',txt(),'| rows sent:',global.__sent);return}
 await click(root,'',{tab:'l'});await tick(10);
 $('st_sub').value='1';$('st_top').value='10';$('st_s').value='Parts of a cell';$('st_pick').value='100';
 if(sc==='oldfn'){await click(root,'st_dl');await tick(40);console.log('old function ->',txt());return}
 await click(root,'st_dl');await tick(60);console.log('1 outline    :',txt(),'| outline shown:',$('st_res').innerHTML.includes('Section 6'));
 await click(root,'ls_next');await tick(80);console.log('2 batch one  :',txt());
 // save partway ("approve what is available")
 $('ls_t').value='Parts of a cell';$('ls_s').value='Main parts.';await click(root,'ls_save');await tick(80);
 console.log('3 saved part :',txt());
 console.log('  DB pages:',DB.lesson_pages.length,'| plan saved: next_section =',DB.lesson_plans[0]&&DB.lesson_plans[0].next_section,'| lesson row reused (no new lesson):',DB.lessons.length===1);
 // continue in a "new session": remount
 Mods.studio.mount(db,{id:'u'});await tick(30);const root2=$('stu');await click(root2,'',{tab:'l'});await tick(10);
 $('st_sub').value='1';$('st_top').value='10';$('st_s').value='Parts of a cell';$('st_pick').value='100';
 $('st_l1').value='100';await root2.onchange({target:{id:'st_l1',value:'100'}});
 console.log('4 continue note:',$('st_cont').innerHTML.replace(/<[^>]+>/g,''),'| button:',$('st_dl').textContent);
 await click(root2,'st_dl');await tick(60);console.log('5 resumed    :',txt());
 await click(root2,'ls_all');await tick(250);console.log('6 write rest :',txt());
 // explain more on card 2
 await click(root2,'',{xp:'1'});global.__modal&&await $('ex_go').onclick&&0; 
 await $('ex_go').onclick&&$('ex_go').onclick();await tick(80);console.log('7 explain    :',txt());
 await click(root2,'ls_quiz');await tick(120);console.log('8 questions  :',txt());
 $('ls_t').value='Parts of a cell';$('ls_s').value='Main parts.';await click(root2,'ls_save');await tick(120);console.log('9 final save :',txt());
 const pages=DB.lesson_pages.filter(p=>p.lesson_id===100).sort((a,b)=>a.position-b.position);
 const text=pages.filter(p=>p.kind==='text'),qz=pages.filter(p=>p.kind==='quiz');
 console.log('  final lesson:',text.length,'text cards,',qz.length,'questions | avg words/card:',Math.round(text.reduce((a,p)=>a+wc(p.body),0)/text.length));
 console.log('  duplicate of bank question kept?',qz.some(p=>/powerhouse/i.test(p.body)),'| positions strictly increasing:',pages.every((p,i)=>!i||p.position>pages[i-1].position),'| expanded cards sit after card 2:',pages[2].title==='Explaining it more simply'&&pages[3].title==='A worked example');
 console.log('  AI charged:',log.rpc.filter(x=>x.startsWith('ai_use')).length,'time(s) for the whole lesson ->',log.rpc.filter(x=>x.startsWith('ai_use')).join(' '));
 console.log('  plan complete:',JSON.stringify(DB.lesson_plans.map(p=>({next:p.next_section,quiz:p.quiz_done}))));
})().catch(e=>console.log('CRASH:',e.stack.split('\n').slice(0,4).join(' | ')));process.on('unhandledRejection',e=>console.log('UNHANDLED:',e.message));
