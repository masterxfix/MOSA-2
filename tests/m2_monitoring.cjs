"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createRefresh}=require("../assets/js/isin/refresh");

for(const fault of [401,403,"HTTP 503","invalid snapshot","timeout","volume"]) {
  test("M02.1 visible market read and retry policy: "+fault,async t=>{
    const previous={document:global.document,requestAnimationFrame:global.requestAnimationFrame};
    global.document={hidden:false};
    global.requestAnimationFrame=cb=>cb();
    t.after(()=>Object.assign(global,previous));
    t.mock.timers.enable({apis:["setTimeout","Date"],now:0});
    t.mock.method(performance,"now",()=>Date.now());
    let calls=0;
    t.mock.method(global,"fetch",async (url,{signal})=>{
      calls++;
      if(calls===2){
        if(typeof fault==="number")return {ok:false,status:fault};
        if(fault==="HTTP 503")return {ok:false,status:503};
        if(fault==="invalid snapshot")return {ok:true,status:200,json:async()=>({status:"ok"})};
        if(fault==="timeout")return new Promise((resolve,reject)=>
          signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
      }
      return {ok:true,status:200,json:async()=>({status:"ok",as_of:new Date(Date.now()).toISOString(),items:[],registered:[],
        volume:{status:calls===2 && fault==="volume"?"error":"ok"}})};
    });
    const store={storedQuotes:new Map(),registeredAssets:new Map(),ratings:new Map(),nextStoredAt:null};
    const info={},root={dataset:{},querySelector:s=>s==="[data-observation-count]"?info:s==="[data-volume-rating]"?{}:null};
    const refresh=createRefresh({root,scope:new AbortController(),store,marketView:true,
      paint(){},portfolioRequestMode:()=>null,applyRatings:v=>({ok:v.status==="ok",errors:Number(v.status!=="ok")})});
    try{
      await refresh.loadStoredQuotes();
      assert.equal(root.dataset.dataSuccess,"true");
      t.mock.timers.tick(29999);
      assert.equal(calls,1);
      t.mock.timers.tick(1);
      await Promise.resolve();
      assert.equal(calls,2);
      if(fault==="timeout"){
        t.mock.timers.tick(7999);
        assert.equal(store.storedStatus,"ok");
        t.mock.timers.tick(1);
      }
      await store.storedRead;
      assert.equal(Date.now(),fault==="timeout"?38000:30000);
      assert.equal(store.storedStatus,fault==="volume"?"ok":"error");
      assert.equal(root.dataset.dataSuccess,"false");
      assert.match(info.title,/Abruf unvollständig/);
      t.mock.timers.tick(60000-Date.now());
      if(typeof fault==="number"){
        await refresh.loadStoredQuotes();
        assert.equal(calls,2);
        assert.equal(store.storedStatus,"error");
        return;
      }
      await store.storedRead;
      assert.equal(calls,3);
      assert.equal(root.dataset.dataSuccess,"true");
      assert.equal(store.storedStatus,"ok");
      assert.doesNotMatch(info.title,/Abruf unvollständig/);
    }finally{refresh.dispose();}
  });
}
