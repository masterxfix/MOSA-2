"use strict";
// Replay only local responses through the same reader as the Marktdaten page.
const assert=require("node:assert/strict");
const {createRefresh}=require("../assets/js/isin/refresh");
const {createStore}=require("../assets/js/isin/store");

async function scenario(fault){
  const store=createStore(),root={dataset:{},querySelector:selector=>selector==="[data-volume-rating]"?{}:null};
  const saved=global.fetch;
  let now,mode;
  global.fetch=async (url,options)=>{
    assert.equal(url,"api/market.php?view=registered");
    assert.equal(options.credentials,"same-origin");
    if(mode==="offline")throw new TypeError("simulated unreachable");
    if(typeof mode==="number")return {status:mode,ok:false};
    const as_of=new Date(Date.UTC(2026,11,19,10,0,mode==="old"?0:now)).toISOString();
    const snapshot={status:"ok",as_of,registered:[],items:[],volume:{status:"ok"}};
    if(mode==="incomplete")delete snapshot.registered;
    return {status:200,ok:true,json:async()=>snapshot};
  };
  const reader=createRefresh({root,store,marketView:true,scope:new AbortController(),paint(){},
    portfolioRequestMode:()=>null,applyRatings:v=>({ok:v.status==="ok",errors:0})});
  const result=[];
  try{
    for(now of [0,30,60,90,120]){
      mode=now===30||now===60?fault:"ok";
      await reader.loadStoredQuotes();
      const http=Number(root.dataset.isinReadHttp),valid=root.dataset.dataSuccess==="true";
      assert.equal(valid,mode==="ok");
      if(!valid)assert.equal(store.retainLast,true);
      result.push({at:now,http,valid});
    }
    return result;
  }finally{reader.dispose();global.fetch=saved;}
}

async function main(){
  global.document={hidden:false};
  global.requestAnimationFrame=cb=>cb();
  const cases={};
  for(const [name,value] of Object.entries({normal:"ok",error:503,offline:"offline",incomplete:"incomplete",old:"old"})){
    cases[name]=await scenario(value);
  }
  process.stdout.write(JSON.stringify(cases));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
