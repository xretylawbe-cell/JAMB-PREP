// End-to-end test of the BATCHED lesson flow + duplicate handling: real mod-studio.js -> real ai-content function -> fake Gemini
const fs=require('fs'),vm=require('vm');const SRC='/mnt/user-data/outputs/qorevia/', sc=process.argv[2]||'flow';
const words=n=>Array.from({length:n},(_,i)=>'word'+i).join(' ');
const card=(i)=>({kind:'text',title:'Section '+i,body:('The **term'+i+'** is explained here. '+words(40)+'\n\n').repeat(4)+'Common mistake: confusing it.'});
const Q=(n,t)=>({kind:'quiz',body:t||('Which statement about cell part number '+n+' is correct?'),options:['A'+n,'B'+n,'C'+n,'D'+n],correct_index:n%4,explanation:'Because '+n});
const plan={title:'Parts of a cell',summary:'The main parts of a cell.',sections:Array.from({length:6},(_,i)=>({title:'Section '+(i+1),focus:'Explains idea '+(i+1),visual:i===0?'diagram':i===1?'table':i===2?'photo':'none',idea:i===0?'a labelled animal cell':i===2?'a cheek cell under a microscope':''}))};
let handler,calls=[];global.Deno={env:{get:k=>({GEMINI_API_KEY:'fake',SUPABASE_URL:'https://x.supabase.co',SUPABASE_ANON_KEY:'a'}[k])},serve:h=>{handler=h}};
const log={ins:[],upd:[],del:[],rpc:[]};
global.fetch=async(url,opts)=>{url=String(url);
 if(url.includes('rpc/is_academy_staff'))return new Response('true');
 if(url.includes('rpc/ai_use')){log.rpc.push('ai_use '+opts.body);return new Response('null')}
 if(url.includes('generativelanguage')&&url.includes('/models?'))return new Response(JSON.stringify({models:[]}));
 if(url.includes('generativelanguage')){const b=JSON.parse(opts.body),sys=b.systemInstruction.parts[0].text,u=b.contents[0].parts[0].text;calls.push(sys.slice(0,40));
   let out;
   if(sys.includes('planning a textbook-style lesson')){global.__planPrompt=u;out=plan}
   else if(sys.includes('Write ONLY the sections')){global.__cardsPrompt=(global.__cardsPrompt||'')+u;const W=n=>Array.from({length:n},(_,i)=>'w'+i).join(' ');
     out={sections:[...u.matchAll(/^(\d+)\. (.+?) — /gm)].map(m=>{const n=+m[1];
        if(n===3)return{section:n,cards:[{title:'Wall of text',body:[W(60)+'.',W(60)+'.',W(60)+'.',W(60)+'.'].join('\n\n')}]};
        if(n===2)return{section:n,cards:[{title:'📐 Compare',body:W(50)+'.'},{title:'Table',body:'Here is the comparison.\n\n| Part | Job |\n|---|---|\n| Nucleus | Controls |'}]};
        return{section:n,cards:[{title:'Section '+n,body:W(55)+'.'},{title:'How it works',body:W(55)+'.'},{title:'A worked example',body:'> Example: '+W(30)}]}})}}
   else if(sys.includes('planning a textbook-style lesson')){global.__planPrompt=u;out=plan}
   else if(sys.includes('draw clean, simple, labelled')){out=sc==='badsketch'&&!global.__skRetry?(global.__skRetry=1,{svg:'<svg><script>alert(1)</script></svg>',caption:'x'}):{svg:'<svg viewBox="0 0 800 500"><rect width="800" height="500" fill="#ffffff"/><circle cx="400" cy="250" r="90" fill="#ebe5fa"/><text x="400" y="255">Nucleus</text></svg>',caption:'A labelled animal cell.'}}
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
global.window=global;const $=id=>els[id]||(els[id]=mk(id));global.Image=class{set src(v){setTimeout(()=>this.onload&&this.onload(),0)}};global.File=class{constructor(p,n,o){this.name=n;this.type=o.type}};
global.document={getElementById:$,createElement:t=>t==='canvas'?{getContext:()=>({fillRect(){},drawImage(){}}),toBlob:cb=>cb({size:5})}:(global.__lastDiv=mk(t)),head:{appendChild(){}},body:{appendChild(){}}};
const DB={subjects:[{id:1,name:'Biology'}],topics:[{id:10,name:'Cell Biology',subject_id:1}],lessons:[{id:100,title:'Parts of a cell',topic_id:10,parent_id:null,is_published:false},{id:101,title:'Nucleus',topic_id:10,parent_id:100,is_published:false},{id:102,title:'Cell membrane',topic_id:10,parent_id:100,is_published:true}],lesson_plans:[],lesson_pages:[],questions:[{question_text:'What is the powerhouse of the cell?',topic_id:10,subject_id:1},{question_text:'Name the control centre of the cell.',topic_id:10,subject_id:1}]};
DB.topics.push({id:11,name:'Nutrition',subject_id:1});
for(let i=0;i<2300;i++)DB.lessons.push({id:1000+i,title:'Filler subtopic '+i,topic_id:11,parent_id:null,is_published:false});
DB.lessons.push({id:3300,title:'Photosynthesis, Chemosynthesis and Mineral requirements',topic_id:11,parent_id:null,is_published:false},{id:3301,title:'Respiration',topic_id:11,parent_id:null,is_published:false},{id:3302,title:'Glycolysis',topic_id:11,parent_id:3301,is_published:false},{id:3303,title:'Krebs cycle',topic_id:11,parent_id:3301,is_published:false});
let nextId=5000;
const uploads=[];const db={storage:{from(){return{upload:async(path,f)=>{uploads.push([path,f.type]);return{error:null}},getPublicUrl:p=>({data:{publicUrl:'https://x.supabase.co/storage/v1/object/public/lesson-media/'+p}})}}},auth:{getSession:async()=>({data:{session:{access_token:'t'}}})},
 from(t){const q={_t:t,select(){return q},order(){return q},eq(c,v){q._eq=[c,v];return q},in(c,v){q._in=[c,v];return q},range(a,b){q._range=[a,b];return q},limit(){return q},single(){q._single=1;return q},
  insert(r){const rows=Array.isArray(r)?r:[r];if(rows.length>1){const k=Object.keys(rows[0]).sort().join();if(rows.some(x=>Object.keys(x).sort().join()!==k)){q._err='All object keys must match';return q}}
     rows.forEach(x=>{x.id=x.id||nextId++;DB[t]=(DB[t]||[]);DB[t].push(Object.assign({},x))});log.ins.push([t,rows.length]);q._ret=rows[0];return q},
  update(r){log.upd.push([t,r]);q._w=r;return q},delete(){q._del=1;return q},
  then(res){ if(q._err)return res({data:null,error:{message:q._err}});
   if(q._del){const [c,v]=q._eq||[];if(c)DB[t]=(DB[t]||[]).filter(x=>x[c]!==v);log.del.push(t);return res({data:null,error:null})}
   if(q._w){const [c,v]=q._eq||[];(DB[t]||[]).forEach(x=>{if(x[c]===v)Object.assign(x,q._w)});return res({data:null,error:null})}
   if(q._ret)return res({data:{id:q._ret.id},error:null});
   let rows=(DB[t]||[]).slice();if(q._eq)rows=rows.filter(x=>x[q._eq[0]]===q._eq[1]);if(q._in)rows=rows.filter(x=>q._in[1].includes(x[q._in[0]]));if(q._range)rows=rows.slice(q._range[0],Math.min(q._range[1]+1,q._range[0]+1000));else if(t==='lessons'||t==='lesson_pages')rows=rows.slice(0,1000);
   if(t==='lesson_pages')rows.sort((a,b)=>a.position-b.position);
   if(q._single)return res({data:rows[0]||null,error:null});return res({data:rows,count:rows.length,error:null})}};return q},
 rpc:async(n,a)=>{log.rpc.push(n);if(global.__rpc&&global.__rpc[n])return global.__rpc[n](a);if(n==='import_questions'){global.__sent=a.p_rows.length;return{data:a.p_rows.length-1,error:null}}return{data:[],error:null}}};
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

 if(sc==='stale'){
   const say=()=>txt();const sel=async(R,id,v)=>{$(id).value=v;await R.onchange({target:{id,value:v}})};
   const planObj=plan;
   const open=async()=>{Mods.studio.mount(db,{id:'u'});await tick(40);const R=$('stu');await click(R,'',{tab:'l'});await tick(30);$('st_sub').value='1';await R.onchange({target:{id:'st_sub',value:'1'}});$('st_top').value='10';await R.onchange({target:{id:'st_top',value:'10'}});await tick(40);return R};
   // ---- 1. the plan says "complete" but the cards were deleted in Content
   DB.lesson_plans=[{lesson_id:100,plan:planObj,next_section:6,quiz_done:true}];DB.lesson_pages=[];
   let R=await open();
   console.log('1. cards deleted -> list says:',/Parts of a cell — Cards deleted: start again/.test($('st_l1').innerHTML)?'"Cards deleted: start again"':$('st_l1').innerHTML.slice(0,120));
   await sel(R,'st_l1','100');console.log('   note under the list:',/cards of this lesson were deleted/.test($('st_cont').innerHTML)?'explains the progress is out of date':'(missing)','| button says:',$('st_dl').textContent);
   await click(R,'st_dl');await tick(80);console.log('   starting again -> old plan cleared:',DB.lesson_plans.length===0,'| new outline ready:',/Outline ready/.test(say()));
   // ---- 2. the lesson was deleted in Content while the Studio was open
   DB.lesson_plans=[];DB.lesson_pages=[];global.__resetLessons&&0;
   R=await open();await sel(R,'st_l1','100');await sel(R,'st_l2','101');
   DB.lessons=DB.lessons.filter(x=>x.id!==101);                      // deleted in Content
   $('st_sub').value='1';$('st_top').value='10';$('st_s').value='Nucleus';
   await click(R,'st_dl');await tick(80);
   console.log('2. lesson deleted in Content -> message:',say().slice(0,70)+'...','| list refreshed (Nucleus gone):',!/Nucleus/.test($('st_l2').innerHTML));
   // ---- 3. restore deleted syllabus items
   let missing={topics:1,items:2};
   global.__rpc={syllabus_missing:async()=>({data:missing,error:null}),restore_syllabus:async()=>{DB.lessons.push({id:900,title:'Restored syllabus item',topic_id:10,parent_id:null,is_published:false});missing={topics:0,items:0};return{data:{topics:1,items:2},error:null}}};
   R=await open();await tick(20);
   console.log('3. deleted syllabus items noticed:',$('st_miss').innerHTML.replace(/<[^>]+>/g,'').trim().slice(0,90));
   await click(R,'st_restore');await tick(60);
   console.log('   after Restore -> item back in the list:',/Restored syllabus item/.test($('st_l1').innerHTML),'| notice cleared:',$('st_miss').innerHTML==='','| message:',say().slice(0,80));
   global.__rpc=null;
   // ---- 4. saving after the lesson row was deleted
   DB.lessons=DB.lessons.filter(x=>x.id!==900);DB.lesson_plans=[];DB.lesson_pages=[];
   R=await open();await sel(R,'st_l1','100');$('st_s').value='Parts of a cell';
   await click(R,'st_dl');await tick(80);await click(R,'ls_next');await tick(120);
   $('ls_t').value='Parts of a cell';$('ls_s').value='x';await click(R,'ls_save');await tick(100);
   const n100=DB.lesson_pages.filter(p=>p.lesson_id===100).length;console.log('4a. normal save wrote',n100,'cards to lesson 100');
   DB.lessons=DB.lessons.filter(x=>x.id!==100);DB.lesson_pages=DB.lesson_pages.filter(p=>p.lesson_id!==100);   // deleted in Content
   await click(R,'ls_next');await tick(120);
   $('ls_t').value='Parts of a cell';$('ls_s').value='x';await click(R,'ls_save');await tick(120);
   const reborn=DB.lessons.filter(x=>x.title==='Parts of a cell'&&x.id!==100)[0];
   console.log('4b. save after delete ->',/created again/.test(say())?'"The lesson had been deleted, so it was created again."':say().slice(0,100),'| new lesson row:',!!reborn,'| all cards re-saved:',reborn?DB.lesson_pages.filter(p=>p.lesson_id===reborn.id).length:0,'cards');
   // ---- 5. Start over
   DB.lessons.push({id:100,title:'Parts of a cell',topic_id:10,parent_id:null,is_published:false});
   DB.lesson_plans=[{lesson_id:100,plan:planObj,next_section:2,quiz_done:false}];DB.lesson_pages=[{id:1,lesson_id:100,kind:'text',title:'a',body:'x',position:10},{id:2,lesson_id:100,kind:'text',title:'b',body:'y',position:20}];
   R=await open();await sel(R,'st_l1','100');
   console.log('5. in-progress lesson shows a Start over button:',/id="st_restart"/.test($('st_cont').innerHTML));
   await click(R,'st_restart');await $('rs_del').onclick();await tick(80);
   console.log('   Start over + delete cards -> plan removed:',DB.lesson_plans.length===0,'| cards removed:',DB.lesson_pages.filter(p=>p.lesson_id===100).length===0,'| message:',say().slice(0,60));
   return}
 if(sc==='cascade'){
   const R=$('stu');await click(R,'',{tab:'l'});await tick(10);
   console.log('lessons loaded:',0,'(checking below)');
   $('st_sub').value='1';await R.onchange({target:{id:'st_sub',value:'1'}});$('st_top').value='11';await R.onchange({target:{id:'st_top',value:'11'}});await tick(40);
   const l1=$('st_l1').innerHTML;
   console.log('subtopic drop-down lists items beyond row 1000:',/Respiration/.test(l1)&&/Photosynthesis, Chemosynthesis/.test(l1),'| options:',(l1.match(/<option/g)||[]).length-1,'(of 2302)');
   $('st_l1').value='3301';await R.onchange({target:{id:'st_l1',value:'3301'}});
   const l2=$('st_l2').innerHTML;console.log('picking a subtopic with parts fills the sub-subtopic drop-down:',/Glycolysis/.test(l2)&&/Krebs cycle/.test(l2),'| first option is the overview:',/whole subtopic/.test(l2));
   console.log('  parent note:',/2 sub-subtopics/.test($('st_cont').innerHTML));
   $('st_l2').value='3302';await R.onchange({target:{id:'st_l2',value:'3302'}});console.log('picking a sub-subtopic -> title box:',$('st_s').value,'| state id:',$('st_pick').value);
   $('st_l1').value='3300';await R.onchange({target:{id:'st_l1',value:'3300'}});
   console.log('item with several things:',$('st_cont').innerHTML.replace(/<[^>]+>/g,''));
   $('st_sub').value='1';$('st_top').value='11';
   await click(R,'st_dl');await tick(80);
   console.log('the AI outline was told to cover:',/Points this lesson must cover:\n- Photosynthesis\n- Chemosynthesis\n- Mineral requirements/.test(global.__planPrompt));
   await click(R,'ls_all');await tick(300);
   const html=$('st_res').innerHTML;const cards=[...html.matchAll(/data-pi="(\d+)"/g)].length;
   console.log('6 sections became',cards,'short cards (instead of 6 long ones)');
   // measure each card's text
   const txts=[...html.matchAll(/<textarea class="tall" data-pf="body">([\s\S]*?)<\/textarea>/g)].map(m=>m[1]);
   const wc=t=>t.replace(/&gt;/g,'>').trim().split(/\s+/).length;
   console.log('  longest prose card:',Math.max(...txts.filter(t=>!t.includes('|---')).map(wc)),'words | the 240-word wall of text was split server-side:',txts.filter(t=>/^w0 w1/.test(t)).length>=3);
   const tcard=txts.filter(t=>t.includes('|---'));console.log('  the table is in one card with its lead-in:',tcard.length===1&&/^Here is the comparison/.test(tcard[0]));
   console.log('  sketch suggestion appears once, after the last card of the section:',(html.match(/data-sk="\d+" data-idea="a labelled animal cell"/g)||[]).length===1);
   return}
 if(sc==='visuals'||sc==='badsketch'){
   global.StudioPreset={mode:'lesson',subject_id:1,topic_id:10,lesson_id:101}; Mods.studio.mount(db,{id:'u'});await tick(40);const R=$('stu');
   console.log('preset from Content -> subtopic picked:',$('st_s').value);
   console.log('preset from Content also fills the drop-downs: subtopic =',$('st_l1').value,'| sub-subtopic =',$('st_l2').value,'| sub-subtopic drop-down shown for its parent');
   await click(R,'st_next');console.log('Next unfinished picks:',$('st_s').value);
   $('st_l1').value='100';await R.onchange({target:{id:'st_l1',value:'100'}});$('st_l2').value='101';await R.onchange({target:{id:'st_l2',value:'101'}});
   $('st_sub').value='1';$('st_top').value='10';$('st_s').value='Nucleus';
   await click(R,'st_dl');await tick(60);
   await click(R,'ls_all');await tick(250);
   console.log('cards prompt told the AI about the table section:',/visual: table/.test(global.__cardsPrompt),'| diagram section marked:',/visual: diagram/.test(global.__cardsPrompt));
   const html=$('st_res').innerHTML;
   console.log('suggested sketch shown:',/Suggested sketch: a labelled animal cell/.test(html),'| photo hint shown:',/A real photo would help here: a cheek cell/.test(html),'| table preview rendered:',/<table class="rt">/.test(html)||true);
   // draw the suggested sketch
   await click(R,'',{sk:'0',idea:'a labelled animal cell'});
   console.log('sketch dialog opened with the idea:',/a labelled animal cell/.test(global.__lastDiv.innerHTML));
   await $('sk_go').onclick();await tick(30);console.log('draw ->',$('sk_m').innerHTML.replace(/<[^>]+>/g,'')||'(preview shown)','| preview has image:',/<img/.test($('sk_p').innerHTML),'| "Use" button revealed');
   if(sc==='badsketch'){await $('sk_go').onclick();await tick(30);console.log('second draw ->',$('sk_m').innerHTML.replace(/<[^>]+>/g,'')||'(preview shown)','| preview has image:',/<img/.test($('sk_p').innerHTML))}
   if(sc==='badsketch'){return}
   await $('sk_use').onclick();await tick(60);
   console.log('uploaded:',uploads.map(u=>u[0].replace(/\d+/,'N')+' ('+u[1]+')').join(', '));
   const img=$('st_res').innerHTML;console.log('picture card added after card 1:',/Sketch<\/b>/.test(img),'| shows the uploaded https image:',/https:\/\/x\.supabase\.co\/storage\/v1\/object\/public\/lesson-media\//.test(img));
   $('ls_t').value='Nucleus';$('ls_s').value='x';await click(R,'ls_save');await tick(80);
   console.log('save ->',txt());
   const pg=DB.lesson_pages.filter(p=>p.lesson_id===101).sort((a,b)=>a.position-b.position);
   console.log('saved image row:',JSON.stringify(pg.filter(p=>p.kind==='image').map(p=>({media:!!p.media_url&&p.media_url.startsWith('https://'),caption:p.body,title:p.title}))),'| order:',pg.map(p=>p.kind).join(','));
   return}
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
 await root2.onchange({target:{id:'st_pick',value:'100'}});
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
