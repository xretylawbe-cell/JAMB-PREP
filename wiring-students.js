const fs=require('fs'),vm=require('vm');
const els={};const mk=id=>({id,value:'',innerHTML:'',textContent:'',className:'',disabled:false,checked:false,style:{},dataset:{},children:[],
  classList:{add(){},remove(){},toggle(){},contains(){return false}},appendChild(c){this.children.push(c)},remove(){},click(){},
  querySelector(){return{style:{},onclick:null,classList:{add(){},remove(){}}}},querySelectorAll(){return[]},addEventListener(){},insertAdjacentHTML(){}});
global.window=global;const $=id=>els[id]||(els[id]=mk(id));
global.document={getElementById:$,createElement:t=>mk(t),head:{appendChild(){}},body:{appendChild(){},insertAdjacentHTML(){}}};
global.URL={createObjectURL:()=>'blob:x'};global.Blob=class{constructor(p){global.__csv=p[0]}};
const toasts=[];const loaded=require('./load-dashboard.js')();const _t=global.toast;global.toast=(t,k)=>{toasts.push((k||'')+':'+t);_t(t,k)};
console.log('dashboard exposes to the other screens ->',JSON.stringify(loaded));
// NOTE: no stand-in modal/toast here. The Students screen must use the dashboard's own.
const detail={profile:{id:'s1',name:'Ada Obi',email:'ada@x.com',phone:'0803',joined:'2026-10-01',referral_code:'ADA1',suspended:false,hide_leaderboard:false},courses:[{course_id:5,name:'Law',access_until:'2027-01-01',since:'2026-10-02'}],payments:[],paid_total:0,free_days:0,free_log:[],tests:{count:0,avg_percent:null,recent:[]},lessons_done:0,last_active:null,referrals:{made:0,reward_days:0},notes:[]};
const calls=[];const db={from(){const q={select(){return q},order(){return q},then(r){return r({data:[{id:5,name:'Law'},{id:6,name:'Medicine'}]})}};return q},
 rpc:async(n,a)=>{calls.push([n,a]);if(n==='student_set_expiry')return{data:'2027-06-30T22:59:00Z'};if(n==='student_summary')return{data:{total:2,active:1,expired:0,no_course:1,suspended:0,new_week:1}};
  if(n==='student_list')return{data:{total:1,rows:[{id:'s1',name:'Ada Obi',email:'ada@x.com',phone:'0803',joined:'2026-10-01',suspended:false,courses:['Law'],access_until:'2027-01-01',tests:0,lessons:0}]}};
  if(n==='student_detail')return{data:detail};return{data:null}}};
vm.runInThisContext(fs.readFileSync('/mnt/user-data/outputs/qorevia/mod-students.js','utf8'));
const tick=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{Mods.students.mount(db,{role:'admin'});await tick(30);
 console.log('list rendered:',$('sm_list').innerHTML.includes('Ada Obi'));
 $('sm_list').onclick({target:{closest:()=>({dataset:{id:'s1'}})}});await tick(40);
 console.log('click on a student opens the profile:',$('sd')&&$('sd').innerHTML.includes('Overview'),'| shows details:',$('sd_b').innerHTML.includes('Ada Obi')||$('sd_n').value==='Ada Obi'||$('sd_b').innerHTML.includes('ada@x.com'));

 const last=n=>JSON.stringify((calls.filter(c=>c[0]===n).pop()||[])[1]);
 // ---- Overview edits
 $('sd_lb').checked=false;await $('sd_lb').onchange();console.log('leaderboard switch ->',last('student_set_leaderboard'));
 $('sd_n').value='Ada Okoro';$('sd_ph').value='0809';await $('sd_save').onclick();await tick(20);console.log('name + phone     ->',last('student_update_profile'));
 console.log('admin sees login-account tools:',!!$('sd_b').innerHTML.includes('sd_em')&&$('sd_b').innerHTML.includes('sd_pw'));
 $('sd_em').onclick();$('ce_e').value='ada.new@x.com';await $('ce_go').onclick();await tick(20);console.log('change login email ->',last('student_set_email'));
 $('sd_pw').onclick();$('pw_mk').onclick();const pw=$('pw_p').value;console.log('temporary password made:',pw.length,'characters');await $('pw_go').onclick();await tick(20);console.log('set password     ->',JSON.stringify(Object.assign({},(calls.filter(c=>c[0]==='student_set_password').pop()||[])[1],{p_password:'(hidden) '+pw.length+' chars'})));
 // ---- Access edits
 $('sd_t').onclick({target:{closest:()=>({dataset:{t:'a'}})}});await tick(10);
 console.log('access tab has end-date box + change-course button:',$('sd_b').innerHTML.includes('exp_5')&&$('sd_b').innerHTML.includes('data-chg="5"'));
 $('exp_5').value='2027-06-30';await $('sd_b').onclick({target:{closest:()=>({dataset:{setexp:'5'}})}});await tick(20);console.log('set exact end date ->',last('student_set_expiry'),'| toast:',toasts.slice(-1)[0]);
 await $('sd_b').onclick({target:{closest:()=>({dataset:{chg:'5'}})}});$('cc_c').value='6';await $('cc_go').onclick();await tick(20);console.log('change course    ->',last('student_change_course'));
 // ---- a teacher with student access is not an admin
 Mods.students.mount(db,{role:'teacher'});await tick(30);$('sm_list').onclick({target:{closest:()=>({dataset:{id:'s1'}})}});await tick(40);
 console.log('teacher sees email/password tools:',$('sd_b').innerHTML.includes('sd_em')||$('sd_b').innerHTML.includes('sd_pw'),'| teacher still sees leaderboard switch:',$('sd_b').innerHTML.includes('sd_lb'));
})().catch(e=>console.log('CRASH:',e.message));process.on('unhandledRejection',e=>console.log('UNHANDLED:',e.message));
