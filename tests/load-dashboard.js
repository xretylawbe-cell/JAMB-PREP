// Loads the REAL dashboard.html script into the current global context, with just enough browser stubs to start up.
const fs=require('fs'),vm=require('vm');
module.exports=function loadDashboard(){
  const html=fs.readFileSync(process.env.DASH||'/mnt/user-data/outputs/qorevia/dashboard.html','utf8');
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length);
  const main=scripts[0];
  global.location=global.location||{hash:'',reload(){}};global.history={replaceState(){}};
  global.localStorage={getItem(){return null},setItem(){},removeItem(){}};
  global.addEventListener=()=>{};global.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange(){}},from:()=>({}),rpc:async()=>({})})};
  const dbg=global.document;dbg.addEventListener=dbg.addEventListener||(()=>{});dbg.removeEventListener=dbg.removeEventListener||(()=>{});dbg.title='';
  vm.runInThisContext(main,{filename:'dashboard.html(main script)'});
  return {modal:typeof global.modal,toast:typeof global.toast,dashGo:typeof global.dashGo};
};
