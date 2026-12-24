const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const code = fs.readFileSync("assets/js/reader_status.js", "utf8");
const symbol = { dataset:{}, setAttribute(k,v){this[k]=v}, addEventListener(){} };
let status = "no_card", refresh, timer, late;
const context = {
  window:{addEventListener(){}},
  document:{querySelector:()=>symbol,addEventListener:(_,fn)=>refresh=fn},
  performance,AbortSignal,AbortController,
  navigator:{permissions:{query: async()=>({state:"granted",addEventListener(){}})}},
  setTimeout:fn=>timer=fn, clearTimeout:()=>timer=null,
  fetch: async (url,opt)=>{
    assert.equal(opt.credentials,"omit");
    if (url.endsWith("/m2-reader-health")) return {ok:true,json:async()=>({contract_version:"mosa_m2_reader_health_v1",state:"ready"})};
    assert.equal(url,"http://127.0.0.1:18766/m2-card");
    if(status==="missing") throw Error();
    if(status==="late") return new Promise(r=>late=r);
    return {ok:true,json:async()=>({version:1,state:status})};
  }
};
const tick=()=>new Promise(r=>setImmediate(r));
(async()=>{
  vm.runInNewContext(code,vm.createContext(context));
  await tick();
  for(const [state,pattern] of [["no_card",/Keine Karte/],["fido2_nfc",/aufgelegt/],["fido2_contact",/eingesteckt/],["no_card",/Keine Karte/],["unavailable",/nicht verbunden/],["other_card",/nicht erkannt/],["missing",/Kartenstatus fehlt/],["bad",/Kartenstatus fehlt/]]){
    status=state; await timer();
    assert.match(symbol.title,pattern);
    assert.equal(symbol.title,symbol["aria-label"]);
    assert.equal(symbol.dataset.state,["missing","bad"].includes(state)?"unavailable":state);
  }
  // B06: lose the reader, then the helper. No previous card state may survive.
  for(const initial of ["fido2_nfc","fido2_contact"]){
    for(const failure of ["unavailable","missing"]){
      status=initial;await timer();assert.equal(symbol.dataset.state,initial);
      status=failure;await timer();assert.equal(symbol.dataset.state,"unavailable");
      assert.match(symbol.title,/nicht erreichbar|Kartenstatus fehlt/);
      status="no_card";await timer();assert.equal(symbol.dataset.state,"no_card");
    }
  }
  console.log("B06: four reader/helper loss and recovery cases OK");
  status="fido2_contact";await timer();
  context.document.hidden=true;refresh();
  status="late";context.document.hidden=false;refresh();
  console.log("B04 pending foreground read:", symbol.title);
  assert.equal(symbol.dataset.state,"checking");
  assert.doesNotMatch(symbol.title,/nicht erreichbar/);
  context.document.hidden=true;refresh();
  assert.equal(symbol.dataset.state,"checking");
  status="no_card";context.document.hidden=false;refresh();await tick();
  late({ok:true,json:async()=>({version:1,state:"fido2_contact"})});await tick();
  assert.equal(symbol.dataset.state,"no_card");
  console.log("S01 display OK");
})().catch(err=>{console.error(err);process.exitCode=1});
