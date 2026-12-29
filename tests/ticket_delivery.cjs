"use strict";
const vm=require("node:vm"),fs=require("node:fs"),assert=require("node:assert/strict");
const {test}=require("node:test");
const code=fs.readFileSync(__dirname+"/../assets/js/tickets.js","utf8");
const flush=()=>new Promise(r=>setImmediate(r));
function tab(memory,post){
  const badge={},icon={querySelector:()=>badge,toggleAttribute(){},setAttribute(){},removeAttribute(){}};
  const calls=[],events={};
  let current=response([]);
  const ctx={window:{},AbortSignal,crypto:require("node:crypto").webcrypto,
    sessionStorage:{setItem:(k,v)=>memory.set(k,v),getItem:k=>memory.get(k),removeItem:k=>memory.delete(k)},
    addEventListener:(k,fn)=>events[k]=fn,setInterval:()=>{},
    document:{addEventListener(){},querySelector:k=>k==="[data-ticket-icon]"?icon:null},
    fetch:async(url,params)=>{
      if(params.body){const body=JSON.parse(params.body);calls.push(body);current=await post(body);return current;}
      return current;
    }};
  vm.runInNewContext(code,ctx);
  return {calls,badge,sample:ctx.window.MosaTickets.sample,reconnect:()=>events.online()};
}
function response(signals){
  return {ok:true,json:async()=>({counts:{Offen:signals.length,Geschlossen:3},signals})};
}
test("Keep both failures through a connection loss and replay without holdings",async()=>{
  const storage=new Map();
  let first=tab(storage,()=>{throw Error("offline");});
  await flush();
  first.sample("read",0,121,Date.now()-40000);await flush();
  first.sample("timeout",0,8001,Date.now()-40000);await flush();
  assert.equal(first.badge.textContent,"?");
  const second=tab(storage,()=>response([{source:"market",bad:2}]));
  await flush();
  assert.deepEqual(second.calls[0].samples.map(e=>e.kind),["read","timeout"]);
  assert.deepEqual(Object.keys(second.calls[0].samples[0]).sort(),["at","http","kind","last","ms","stream"]);
  assert.equal(storage.size,0);
  assert.equal(second.badge.textContent,"1");
  second.sample("ok",200,80,Date.now());await flush();
  assert.equal(second.calls[1].samples.length,1);
});
test("A healthy page does not post on every refresh",async()=>{
  const page=tab(new Map(),()=>response([]));await flush();
  page.sample("ok",200,95,Date.now());await flush();
  page.sample("ok",200,87,Date.now());await flush();
  assert.equal(page.calls.length,1);
  assert.equal(page.badge.hidden,true);
});
