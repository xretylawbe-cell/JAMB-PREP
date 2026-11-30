const fs=require('fs'),vm=require('vm');
const els={};const mk=id=>({id,value:'',innerHTML:'',textContent:'',disabled:false,checked:false,style:{},dataset:{},classList:{add(){},remove(){},toggle(){}},
  querySelector(){return{style:{}}},appendChild(){},remove(){},click(){}});
global.window=global;const $=id=>els[id]||(els[id]=mk(id));
global.document={getElementById:$,createElement:t=>mk(t),head:{appendChild(){}},body:{appendChild(){}}};
global.URL={createObjectURL:()=>'blob:x'};global.Blob=class{constructor(p){global.__csv=p[0]}};
const toasts=[];global.toast=(t,k)=>toasts.push((k||'')+':'+t);
let sub=[];global.modal=o=>{const m={close(){},querySelector(){return{style:{},onclick:null}}};sub.push(o);return m};
const calls=[];
const detail={profile:{id:'s1',name:'Ada Obi',email:'ada@x.com',phone:'0803',joined:'2026-10-01',referral_code:'ADA1',suspended:false,referred_by:'Tunde'},
 courses:[{course_id:5,name:'Law',access_until:'2027-01-01',since:'2026-10-02'},{course_id:6,name:'Medicine',access_until:null,since:'2026-10-03'}],
 payments:[{reference:'JP123',naira:2500,months:1,status:'success',created_at:'2026-10-05',paid_at:'2026-10-05'}],paid_total:2500,free_days:7,
 free_log:[{days:7,reason:'signup bonus',at:'2026-10-01'}],tests:{count:3,avg_percent:62,recent:[{title:'JAMB mock',score:240,total:400,mode:'mock',at:'2026-11-01'}]},
 lessons_done:12,last_active:'2026-11-20',referrals:{made:2,reward_days:6},notes:[{id:1,note:'Paid by transfer',at:'2026-10-06',by:'Admin'}]};
const db={from(){const q={select(){return q},order(){return q},then(r){return r({data:[{id:5,name:'Law'},{id:6,name:'Medicine'}]})}};return q},
 rpc:async(n,a)=>{calls.push([n,a]);
  if(n==='student_summary')return{data:{total:214,active:90,expired:60,no_course:50,suspended:4,new_week:9}};
  if(n==='student_list')return{data:{total:2,rows:[{id:'s1',name:'Ada Obi',email:'ada@x.com',phone:'0803',joined:'2026-10-01',suspended:false,courses:['Law','Medicine','Pharmacy'],access_until:'2027-01-01',tests:3,lessons:12},
     {id:'s2',name:null,email:'bob@x.com',joined:'2026-10-02',suspended:true,courses:[],access_until:null,tests:0,lessons:0}]}};
  if(n==='student_detail')return{data:detail};
  if(n==='student_set_access')return{data:'2027-02-01T00:00:00Z'};
  return{data:null}}};
vm.runInThisContext(fs.readFileSync('/mnt/user-data/outputs/qorevia/mod-students.js','utf8'));
const tick=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 Mods.students.mount(db,{role:'admin'});await tick(30);
 const list=$('sm_list').innerHTML;
 console.log('list shows Ada + status:',list.includes('Ada Obi')&&list.includes('Active until'),'| suspended tag:',list.includes('Suspended'),'| no-name row:',list.includes('No name'),'| +1 extra course chip:',list.includes('+1'));
 console.log('KPIs:',$('sm_k').innerHTML.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());
 // open student
 $('sm_list').onclick({target:{closest:()=>({dataset:{id:'s1'}})}});await tick(30);
 for(const t of ['o','a','p','g','n']){
   $('sd_t').onclick({target:{closest:()=>({dataset:{t}})}});await tick(5);
   const h=$('sd_b').innerHTML;
   const must={o:'Ada Obi',a:'Medicine',p:'JP123',g:'JAMB mock',n:'Paid by transfer'}[t];
   console.log('tab',t,'renders:',h.includes(must)||(t==='o'&&$('sd_n').value!==undefined),'| len',h.length);
 }
 $('sd_t').onclick({target:{closest:()=>({dataset:{t:'a'}})}});await tick(5);
 $('sd_b').onclick({target:{closest:()=>({dataset:{add:'5',d:'30'}})}});await tick(30);
 console.log('give 30 days ->',JSON.stringify(calls.filter(c=>c[0]==='student_set_access')[0]),'| toast:',toasts.slice(-1)[0]);
 // actions on overview
 $('sd_t').onclick({target:{closest:()=>({dataset:{t:'o'}})}});await tick(5);
 $('sd_save').onclick();await tick(10);
 console.log('save details ->',calls.some(c=>c[0]==='student_update_profile'));
 $('sd_msg').onclick();console.log('message dialog opens:',sub.slice(-1)[0].title);
 $('sd_sus').onclick();console.log('suspend dialog opens:',sub.slice(-1)[0].title);
 $('sd_del').onclick();console.log('delete dialog (admin only):',sub.slice(-1)[0].title);
 // CSV
 await $('sm_csv').onclick();await tick(30);console.log('CSV header:',String(global.__csv).split('\n')[0].slice(0,60),'| rows:',String(global.__csv).split('\n').length-1);
 // non-admin must not see delete
 Mods.students.mount(db,{role:'teacher'});await tick(30);
 $('sm_list').onclick({target:{closest:()=>({dataset:{id:'s1'}})}});await tick(30);
 $('sd_t').onclick({target:{closest:()=>({dataset:{t:'o'}})}});await tick(5);
 console.log('teacher sees delete button:',$('sd_b').innerHTML.includes('sd_del'));
})().catch(e=>console.log('CRASH:',e.stack.split('\n').slice(0,3).join(' | ')));
