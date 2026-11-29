const fs=require('fs'),vm=require('vm');
const SRC='/mnt/user-data/outputs/qorevia/', sc=process.argv[2];
const lessonJson={title:"Parts of a cell",summary:"The main parts of a cell.",pages:[
 {kind:"text",title:"Cell",body:"A **cell** is the basic unit of life."},{kind:"text",title:"Nucleus",body:"The **nucleus** controls the cell."},
 {kind:"quiz",body:"Which part controls the cell?",options:["Nucleus","Wall","Vacuole"],correct_index:0,explanation:"DNA is in the nucleus."}]};
const qs={questions:[{question:"Which organelle makes ATP?",a:"Mitochondrion",b:"Ribosome",c:"Golgi body",d:"Lysosome",correct:"A",explanation:"Mitochondria release energy.",difficulty:"easy"},
 {question:"The cell wall is made of?",a:"Chitin",b:"Cellulose",c:"Keratin",d:"Lipid",correct:"B",explanation:"Plant walls are cellulose.",difficulty:"medium"}]};
let handler;global.Deno={env:{get:k=>({GEMINI_API_KEY:"fake",SUPABASE_URL:"https://x.supabase.co",SUPABASE_ANON_KEY:"anon"}[k])},serve:h=>{handler=h}};
const log={ins:[],upd:[],rpc:[]};
global.fetch=async(url,opts)=>{url=String(url);
 if(url.includes('rpc/is_academy_staff'))return new Response('true');
 if(url.includes('rpc/ai_use'))return new Response('null');
 if(url.includes('generativelanguage')){const b=JSON.parse(opts.body),sys=b.systemInstruction.parts[0].text;
   if(sc==='garbage')return new Response(JSON.stringify({candidates:[{content:{parts:[{text:"sorry I cannot"}]}}]}));
   const out=sys.includes('checking multiple-choice')?{answers:["A","B"]}:sys.includes('short mobile lesson')?lessonJson:qs;
   return new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(out)}]}}]}));}
 if(url.includes('/functions/v1/ai-content')){
   if(sc==='notdeployed')return new Response('{"message":"Function not found"}',{status:404});
   if(sc==='badshape')return new Response(JSON.stringify({ok:true}));
   if(sc==='oldshape')return new Response(JSON.stringify(lessonJson));
   if(sc==='offline')throw new TypeError('Failed to fetch');
   return handler(new Request(url,{method:opts.method,headers:opts.headers,body:opts.body}));}
 throw new Error('unexpected '+url)};
vm.runInThisContext(fs.readFileSync(SRC+'ai-content-function.ts','utf8').replace('// @ts-nocheck',''));
const els={};const mk=id=>({id,value:'',innerHTML:'',textContent:'',disabled:false,checked:false,files:[],style:{},dataset:{},classList:{add(){},remove(){},toggle(){}},closest(){return null},querySelectorAll(){return[]},appendChild(){},scrollIntoView(){}});
global.window=global;const $=id=>els[id]||(els[id]=mk(id));global.document={getElementById:$,createElement:mk,head:{appendChild(){}},body:{appendChild(){}}};
const T={subjects:[{id:1,name:"Biology"}],topics:[{id:10,name:"Cell Biology",subject_id:1}],lessons:[{id:100,title:"Parts of a cell",topic_id:10,parent_id:null,is_published:false}],questions:[]};
const db={auth:{getSession:async()=>({data:{session:{access_token:'tok'}}})},
 from(t){const q={select(){return q},order(){return q},eq(){return q},limit(){return q},single(){return q},
  insert(r){log.ins.push([t,r]);q._w=1;return q},update(r){log.upd.push([t,r]);q._w=1;return q},
  then(res){return res(q._w?{data:{id:555},error:null,count:0}:{data:T[t]||[],error:null,count:0})}};return q},
 rpc:async(n,a)=>{log.rpc.push([n,a]);return{data:[],error:null}}};
vm.runInThisContext(fs.readFileSync(SRC+'mod-studio.js','utf8'));
const tick=ms=>new Promise(r=>setTimeout(r,ms)),click=(root,id,ds)=>root.onclick({target:{closest:()=>({dataset:ds||{},id:id||''})}});
const txt=()=>$('stmsg').innerHTML.replace(/<[^>]+>/g,'').replace(/&#39;/g,"'");
(async()=>{Mods.studio.mount(db,{id:'u'});await tick(20);const root=$('stu');
 if(sc==='questions'){
   $('st_sub').value='1';$('st_top').value='10';$('st_n').value='5';$('st_d').value='mixed';$('st_v').checked=true;
   await click(root,'st_go');await tick(40);console.log('after generate:',txt());
   $('st_pub').value='0';await click(root,'st_save');await tick(40);console.log('after save    :',txt());
   const imp=log.rpc.find(r=>r[0]==='import_questions');console.log('import_questions rows:',imp?imp[1].p_rows.length+' (first correct='+imp[1].p_rows[0].correct+')':'NOT CALLED');return}
 await click(root,'',{tab:'l'});await tick(10);
 $('st_sub').value='1';$('st_top').value='10';$('st_s').value='Parts of a cell';$('st_pick').value=(sc==='typed')?'':'100';
 await click(root,'st_dl');await tick(40);console.log('after draft:',txt(),'| preview shown:',$('st_res').innerHTML.includes('Nucleus'));
 if($('st_res').innerHTML.includes('Nucleus')){$('ls_t').value='Parts of a cell';$('ls_s').value='Main parts.';await click(root,'ls_save');await tick(40);
   console.log('after save :',txt());console.log('writes     :',[...log.ins.map(x=>'insert '+x[0]+(Array.isArray(x[1])?' x'+x[1].length:'')),...log.upd.map(x=>'update '+x[0])].join(', '))}
})().catch(e=>console.log('CRASH:',e.message));process.on('unhandledRejection',e=>console.log('UNHANDLED:',e.message));
