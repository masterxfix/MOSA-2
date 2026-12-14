"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createRefresh}=require("../assets/js/isin/refresh");
test("Recheck volume at the server quarter even if the client clock differs",async t=>{
  const original=global.document;
  global.document={hidden:false};
  t.after(()=>{global.document=original;});
  let elapsed=0;
  t.mock.method(performance,"now",()=>elapsed);
  const frame=global.requestAnimationFrame;
  global.requestAnimationFrame=cb=>cb();
  t.after(()=>{global.requestAnimationFrame=frame;});
  const urls=[],stamp="a".repeat(64),times=["16:44:20","16:44:50","16:45:20"];
  t.mock.method(global,"fetch",async url=>{
    const time=times[urls.length];
    urls.push(url);
    return {ok:true,status:200,json:async()=>({as_of:"2026-12-14 "+time+".123456Z",status:"ok",items:[],registered:[],volume:{status:"ok"}})};
  });
  const store={storedQuotes:new Map(),registeredAssets:new Map(),ratings:new Map(),nextStoredAt:null};
  const info={},root={dataset:{},querySelector:s=>s==="[data-observation-count]"?info:s==="[data-volume-rating]"?{}:null};
  const refresh=createRefresh({root,scope:new AbortController(),store,marketView:true,paint(){},portfolioRequestMode:()=>null,
    applyRatings(){store.volumeStamp=stamp;return {ok:true,errors:0};}});
  try {
    for(elapsed of [0,30000,60000])await refresh.loadStoredQuotes();
    assert.deepEqual(urls.map(url=>url.includes("volume_seen=")),[false,true,false]);
    assert.match(info.title,/Server 17:45:20/);
  }finally{refresh.dispose();}
});
