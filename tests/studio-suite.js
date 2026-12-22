const fs=require('fs'),vm=require('vm');
const SRC='/mnt/user-data/outputs/qorevia/', sc=process.argv[2];
const Q=(n)=>({kind:"quiz",body:"Question "+n+" about cells?",options:["A1","B1","C1","D1"],correct_index:n%4,explanation:"Because "+n+"."});
const lessonJson={title:"Parts of a cell",summary:"The main parts of a cell.",pages:[
 {kind:"text",title:"What you will learn",body:"You will learn the main parts of a cell."},
 {kind:"text",title:"Cell",body:"A **cell** is the basic unit of life. ".repeat(6)},{kind:"text",title:"Nucleus",body:"The **nucleus** controls the cell. ".repeat(6)},
 {kind:"text",title:"Membrane",body:"The **membrane** controls entry. ".repeat(6)},{kind:"text",title:"Key points",body:"Cell, nucleus, membrane."},Q(1),Q(2),Q(3)]};
const moreJson={pages:[Q(4),Q(5),Q(6)]};
const qs={questions:[{question:"Which organelle makes ATP?",a:"Mitochondrion",b:"Ribosome",c:"Golgi body",d:"Lysosome",correct:"A",explanation:"Mitochondria release energy.",difficulty:"easy"},
 {question:"The cell wall is made of?",a:"Chitin",b:"Cellulose",c:"Keratin",d:"Lipid",correct:"B",explanation:"Plant walls are cellulose.",difficulty:"medium"}]};
let handler;global.Deno={env:{get:k=>({GEMINI_API_KEY:(process.argv[2]==='nokey'?'':'fake'),SUPABASE_URL:"https://x.supabase.co",SUPABASE_ANON_KEY:"anon"}[k])},serve:h=>{handler=h}};
const log={ins:[],upd:[],rpc:[]};
global.fetch=async(url,opts)=>{url=String(url);
 if(url.includes('rpc/is_academy_staff'))return new Response('true');
 if(url.includes('rpc/ai_use'))return new Response('null');
 if(url.includes('generativelanguage')&&url.includes('/models?')){return new Response(JSON.stringify({models:[{name:'models/gemini-3-flash',supportedGenerationMethods:['generateContent']},{name:'models/gemini-2.5-flash',supportedGenerationMethods:['generateContent']},{name:'models/gemini-2.5-flash-lite',supportedGenerationMethods:['generateContent']},{name:'models/text-embedding',supportedGenerationMethods:['embedContent']}]}))}
 if(url.includes('generativelanguage')&&url.includes('models/gemini-flash-latest:')&&(sc==='alias503'||sc==='all503'))return new Response(JSON.stringify({error:{message:'The model is overloaded. Please try again later.'}}),{status:503});
 if(url.includes('generativelanguage')&&sc==='all503')return new Response(JSON.stringify({error:{message:'The model is overloaded. Please try again later.'}}),{status:503});
 if(url.includes('generativelanguage')){const b=JSON.parse(opts.body),sys=b.systemInstruction.parts[0].text;global.__cfg=b.generationConfig;global.__calls=(global.__calls||0)+1;
   if(sc==='nothinkmodel'&&b.generationConfig.thinkingConfig)return new Response(JSON.stringify({error:{message:'Thinking budget is not supported for this model'}}),{status:400});
   if(sc==='slowok'||sc==='ping')global.__slow=1;
   if(sc==='garbage')return new Response(JSON.stringify({candidates:[{content:{parts:[{text:"sorry I cannot"}]}}]}));
   const out=sys.includes('checking multiple-choice')?{answers:["A","B"]}:sys.includes('extra multiple-choice')?moreJson:sys.includes('mobile lesson')?lessonJson:qs;
   return new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(out)}]}}]}));}
 if(url.includes('/functions/v1/ai-content')){
   if(sc==='nokeyping'){}
   if(sc==='notdeployed')return new Response('{"message":"Function not found"}',{status:404});
   if(sc==='hello')return new Response(JSON.stringify({message:'Hello Functions!'}));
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
 from(t){const q={select(){return q},order(){return q},eq(){return q},in(){return q},range(){return q},limit(){return q},single(){return q},
  insert(r){log.ins.push([t,r]);q._w=1;if(Array.isArray(r)){const k0=Object.keys(r[0]).sort().join();if(r.some(x=>Object.keys(x).sort().join()!==k0))q._err='All object keys must match'}return q},update(r){log.upd.push([t,r]);q._w=1;return q},
  then(res){if(q._err)return res({data:null,error:{message:q._err}});return res(q._w?{data:{id:555},error:null,count:0}:{data:T[t]||[],error:null,count:0})}};return q},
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
 if(sc==='ping'||sc==='nokey'||sc==='alias503'||sc==='all503'){await click(root,'st_ping');await tick(60);console.log('after ping:',txt());return}
 await click(root,'',{tab:'l'});await tick(10);
 $('st_sub').value='1';$('st_top').value='10';$('st_s').value='Parts of a cell';$('st_pick').value=(sc==='typed')?'':'100';
 await click(root,'st_dl');await tick(40);console.log('after draft:',txt(),'| preview shown:',$('st_res').innerHTML.includes('Nucleus'));
 if($('st_res').innerHTML.includes('Nucleus')){$('ls_t').value='Parts of a cell';$('ls_s').value='Main parts.';await click(root,'ls_save');await tick(40);
   console.log('after save :',txt());const pg=(log.ins.find(x=>x[0]==='lesson_pages')||[0,[]])[1];console.log('pages saved:',pg.filter(x=>x.kind==='text').length+' text + '+pg.filter(x=>x.kind==='quiz').length+' quiz');console.log('writes     :',[...log.ins.map(x=>'insert '+x[0]+(Array.isArray(x[1])?' x'+x[1].length:'')),...log.upd.map(x=>'update '+x[0])].join(', '))}
})().catch(e=>console.log('CRASH:',e.message));process.on('unhandledRejection',e=>console.log('UNHANDLED:',e.message));
