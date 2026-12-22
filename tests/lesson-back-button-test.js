const fs=require('fs');const src=fs.readFileSync('/mnt/user-data/outputs/qorevia/index.html','utf8');
const a=src.indexOf('function drawLP(){'),b=src.indexOf('$("lcard").onclick=');
const code=src.slice(a,b);
const els={};const mk=id=>({id,innerHTML:'',textContent:'',disabled:false,style:{},onclick:null,classList:{_h:{},add(c){this._h[c]=1},remove(c){delete this._h[c]},toggle(c,f){f?this._h[c]=1:delete this._h[c]},contains(c){return !!this._h[c]}}});
const $=id=>els[id]||(els[id]=mk(id));
const calls=[];const db={from(){return{upsert:async r=>{calls.push(r);return{}}}}};
const ST={prog:{}},me={id:'u1'};
const stubs='const esc=x=>String(x),fmt=x=>String(x),rich=x=>String(x),https=x=>x,embed=x=>x;';
const factory=new Function('$','db','ST','me','go','scrollTo','alert',stubs+'let LP;'+code+'\nreturn {setLP:v=>LP=v,getLP:()=>LP,drawLP,finishLP};');
const api=factory($,db,ST,me,()=>{},()=>{},()=>{});
const pages=[{kind:'text',body:'intro'},{kind:'quiz',body:'Q1',options:['a','b','c'],correct_index:1},{kind:'text',body:'middle'},{kind:'quiz',body:'Q2',options:['a','b'],correct_index:0}];
api.setLP({l:{id:7,title:'T'},pages,i:0,right:0,quiz:0,checked:false,pick:-1,res:{}});api.drawLP();
let LPo=()=>api.getLP();
console.log('card 1: Back button hidden:',$('lprev').classList.contains('hid'));
// wire the handlers the same way the page does (copied from index.html)
const hs=src.slice(src.indexOf('const lpState='),src.indexOf('$("lcard").onclick='));
new Function('$','LP_get','finishLP','savePos','drawLP','scrollTo',hs.replace(/\bLP\b/g,'LP_get()')+';')($,LPo,api.finishLP,()=>{},api.drawLP,()=>{});
const next=()=>$('lnext').onclick(),prev=()=>$('lprev').onclick();
next();console.log('card 2 (quiz): Back shown:',!$('lprev').classList.contains('hid'),'| button says:',$('lnext').textContent);
LPo().pick=0;api.drawLP();next();                                   // answer wrong (pick a, correct is b) and check
console.log('after checking Q1 wrong -> quiz answered:',LPo().quiz,'right:',LPo().right,'| button:',$('lnext').textContent);
prev();console.log('Back to card 1  ->  card index:',LPo().i);
next();console.log('forward to Q1 again -> still shows the answer I gave: checked =',LPo().checked,', pick =',LPo().pick,'| score unchanged:',LPo().quiz===1&&LPo().right===0,'| button:',$('lnext').textContent);
next();console.log('on card 3 (text): index',LPo().i);
next();LPo().pick=0;api.drawLP();next();                            // Q2 correct (a)
console.log('after Q2 correct -> answered:',LPo().quiz,'right:',LPo().right);
prev();next();console.log('back and forward over Q2 does not double-count: answered',LPo().quiz,'right',LPo().right);
