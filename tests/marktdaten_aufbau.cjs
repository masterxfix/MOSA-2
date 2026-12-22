"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = file => fs.readFileSync(__dirname + "/../" + file,"utf8");
const html = read("marktdaten-aufbau.html");
const js = read("assets/js/marktdaten-aufbau.js");
test("only intended test readers and on-demand details are allowed", () => {
  const endpoints = ["focus_day","sentiment","vix","focus_volume","focus_table"].map(name=>"https://mosa2-test.scharwerk.de/api/market_"+name+".php");
  endpoints.push("https://mosa2-test.scharwerk.de/api/market.php");
  assert.equal(html.match(/connect-src ([^;]+)/)[1],endpoints.join(" "));
  assert.doesNotMatch(read("api/market_focus_day.php"),/dailyCourses|registeredRatings|INSERT INTO|UPDATE |DELETE FROM/);
  assert.match(read("api/market_focus_day.php"),/canShowHoldings\(\)/);
  const resources = html.replace(/<nav\b[\s\S]*?<\/nav>/, "");
  assert.deepEqual([...resources.matchAll(/(?:src|href)="([^"]+)"/g)].map(m=>m[1].split("?v=")[0]),[
    "data:,","assets/css/main.css","assets/css/marktdaten-aufbau.css","assets/js/marktdaten-aufbau.js","#inhalt","?stufe=0","?stufe=1","?stufe=2","?stufe=3","marktdaten-aufbau.html"
  ]);
  assert.doesNotMatch(html,/<(?:form|iframe|img|object)\b|setInterval/i);
  assert.doesNotMatch(js,/\bnew (XMLHttpRequest|Worker|WebSocket)|\bsendBeacon\s*\(|setInterval|localStorage/);
  const original=read("assets/main-market.html").match(/<thead>[\s\S]+?<\/thead>/)[0];
  const labels=[...original.matchAll(/<th scope="col"><button[^>]*>([^<]+)/g)].map(m=>m[1]);
  assert.equal(labels.length,12);
  for (const label of labels) assert.ok(html.includes(">"+label+"</th>"),label);
  assert.equal((html.match(/data-module=/g)||[]).length,9);
});
test("all menus open the standalone test and the shell links back without loading modules",()=>{
  const shell="marktdaten-aufbau.html";
  const pages=["index.html","gesundheitsmonitor.html","marktdaten.html","wochenanalyse.html",
    shell,"ai.html","home.html","doku.html","anbieter-labor.html"];
  for (const page of pages) {
    const nav=read(page).match(/<nav\b[^>]*aria-label="Seitennavigation"[^>]*>([\s\S]*?)<\/nav>/)[1];
    const links=[...nav.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g)];
    const tests=links.filter(link=>link[1]===shell);
    assert.equal(tests.length,1,page);
    assert.equal(tests[0][2],"Ladetest");
    assert.doesNotMatch(tests[0][0],/data-page|target=|onclick/);
    assert.equal(tests[0][0].includes('aria-current="page"'),page===shell);
    assert.equal(links[links.indexOf(tests[0])-1][1],"wochenanalyse.html");
    if (page===shell) {
      assert.deepEqual(links.map(a=>a[1]),pages.map(p=>p==="index.html"?"./":p));
      assert.doesNotMatch(nav,/<(?:script|link|img|style)|\son\w+=|aria-hidden="true"[^>]*>\s*<a\b/);
    }
  }
});
function run(storage,time,{hidden=false,resources=[],channel=true,paint=52}={}) {
  const events={},nodes={},frames=[],messages=[];
  const on=(name,fn)=>{events[name]=fn;};
  for (const [,id] of html.matchAll(/ id="([^"]+)"/g)) {
    nodes[id]={setAttribute(){},dataset:{},addEventListener:(type,fn)=>{events[id+"-"+type]=fn;},
      replaceChildren(){this.rows=[];},insertRow(){this.rows.push([]);return {insertCell:()=>({})};}};
  }
  let reloads=0,paintCallback;
  const perf={navigation:[{responseStart:21.3}],paint:paint===null?[]:[{name:"first-contentful-paint",startTime:paint}],resource:resources};
  const context={window:null,addEventListener:on,document:{body:{dataset:{}},hidden,addEventListener:on,getElementById:id=>nodes[id]},
    location:{search:"?stufe=0",reload(){reloads++;}},sessionStorage:storage,URL,URLSearchParams,AbortController,
    performance:{getEntriesByType:type=>perf[type],now:()=>time},
    requestAnimationFrame:cb=>frames.push(cb),
    PerformanceObserver:class{static supportedEntryTypes=["paint"]; constructor(f){paintCallback=f;}observe(){}disconnect(){}}
  };
  context.window=context;
  if(channel)context.MessageChannel=class{
    port1={close(){}};
    port2={postMessage:()=>messages.push(()=>this.port1.onmessage()),close(){}};
  };
  vm.runInNewContext(js,context);
  events.load();
  assert.equal(nodes.ready.textContent,undefined);
  frames.shift()();
  assert.equal(nodes.ready.textContent,undefined);
  (channel?messages:frames).shift()();
  assert.equal(nodes.ready.textContent,Math.round(time)+" ms");
  assert.equal(nodes.response.textContent,"21 ms");
  events["repeat-click"]();
  assert.equal(reloads,1);
  return {nodes,events,late:()=>paintCallback({getEntries:()=>[{name:"first-contentful-paint",startTime:76}]})};
}
const memory=()=>({value:null,getItem(){return this.value;},setItem(k,v){this.value=v;},removeItem(){this.value=null;}});
test("first measurement separate, last ten repeats, median, reset",()=>{
  const storage=memory();
  run(storage,850);
  for(let i=1;i<=11;i++)run(storage,i*100);
  const {nodes,events}=run(storage,1200);
  assert.match(nodes.median.textContent,/aus 10 Wiederholungen · Gerüst 750 ms/);
  assert.equal(nodes.results.rows.length,11);
  assert.equal(JSON.parse(storage.value).initial.ready,850);
  events["clear-click"]();
  assert.equal(storage.value,null);
});
test("background tab and data reads excluded, no phantom zero for missing FCP",()=>{
  const storage=memory();
  run(storage,988,{hidden:true});
  assert.equal(storage.value,null);
  const other=run(storage,50,{resources:[{initiatorType:"fetch",name:"https://example.test/api/x"}]});
  assert.equal(other.nodes.requests.textContent,"1");
  assert.equal(storage.value,null);
  const trial=run(storage,100,{channel:false,paint:null});
  assert.equal(trial.nodes.paint.textContent,"–");
  trial.late();
  assert.equal(JSON.parse(storage.value).initial.paint,76);
  trial.events.pageshow({persisted:true});
  assert.match(trial.nodes.state.textContent,/letzter Messwert/);
});
test("metrics survive blocked storage",()=>{
  const {nodes}=run({getItem(){throw Error();},setItem(){throw Error();}},130);
  assert.equal(nodes["storage-note"].hidden,false);
  assert.equal(nodes.requests.textContent,"0");
});

// Run the actual timing controller with deterministic fetch, paint and script barriers.
async function focusRun({fail=false,hidden=false,depot=false,broken=false,dayError=false,volume=false,volumeError=false}={}) {
  const events={},nodes={},frames=[],messages=[],requests=[],resources=[],shown=[];
  const storage=memory(), origin="https://mosa2-test.scharwerk.de/";
  const on=(name,fn)=>{events[name]=fn;};
  for (const [,id] of html.matchAll(/ id="([^"]+)"/g)) {
    nodes[id]={setAttribute(){},dataset:{},addEventListener(){},cells:[{},{},{},{}],
      replaceChildren(){this.rows=[];},insertRow(){this.rows.push([]);return {insertCell:()=>({})};}};
  }
  let now=100, unpack, parses=0;
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  async function frame(t) {
    now=t;
    frames.splice(0).forEach(cb=>cb());
    messages.splice(0).forEach(cb=>cb());
    await flush();
  }
  const context={window:null,addEventListener:on,
    document:{body:{dataset:{}},hidden:false,addEventListener:on,getElementById:id=>nodes[id],
      createElement:()=>({}),head:{append:script=>script.onload()},
      querySelector:()=>({querySelector:()=>({})})},
    location:{search:volume?"?stufe=3":depot?"?stufe=2":"?stufe=1",href:origin+"marktdaten-aufbau.html"},sessionStorage:storage,
    URL,URLSearchParams,AbortController,AbortSignal,
    performance:{getEntriesByType:type=>type==="resource"?resources:[],now:()=>now},
    requestAnimationFrame:cb=>frames.push(cb),
    MessageChannel:class{port1={close(){}};port2={postMessage:()=>messages.push(()=>this.port1.onmessage()),close(){}};},
    mockVolume:Promise.resolve({volume:()=>shown.push("volume")}),
    mockDepot:new Promise(resolve=>{unpack=resolve;}),
    mockRenderer:Promise.resolve({day:()=>shown.push("day"),indicator:name=>shown.push(name)}),
    fetch:url=>new Promise(resolve=>requests.push({url,answer(ok=true){
      resources.push({name:new URL(url,origin).href,initiatorType:"fetch"});
      resolve({ok,text:async()=>{parses++;return "{}";}});
    }}))};
  context.window=context;
  vm.runInNewContext(js.replace('import("./marktdaten-blick.js?v=1")','mockRenderer')
    .replace('import("./marktdaten-volumen.js?v=2")','mockVolume')
    .replace('import("./marktdaten-depot.js?v=1")','mockDepot'),context);
  events.load();
  assert.equal(requests.length,0);
  await frame(100);
  assert.equal(nodes.ready.textContent,"100 ms");
  assert.deepEqual(requests.map(r=>r.url),["api/market_focus_day.php"+(depot?"?contributions=1":""),"api/market_sentiment.php?history=1","api/market_vix.php?history=1",...(volume?["api/market_focus_volume.php"]:[])]);
  if(hidden){
    context.document.hidden=true;events.visibilitychange();context.document.hidden=false;
  }
  now=140;requests[1].answer();await flush();
  assert.deepEqual(shown,["fearGreed"]);
  await frame(152);
  assert.deepEqual(nodes["time-fear"].cells.slice(1).map(c=>c.textContent),[40,12,52]);
  now=165;requests[2].answer(!fail);await flush();
  await frame(173);
  assert.equal(storage.value,null);
  now=210;requests[0].answer(!dayError);await flush();
  await frame(225);
  const known=["fearGreed",...(fail?[]:["vix"]),...(dayError?[]:["day"])];
  assert.deepEqual(shown,known);
  assert.equal(nodes["focus-time"].textContent,fail||dayError?"Fehler":"125 ms");
  if (depot && !dayError){
    assert.equal(nodes.total.textContent,undefined);
    assert.equal(parses,3);
    now=244;
    unpack({contributions(){if(broken)throw Error();shown.push("depot");}});
    await flush();
    await frame(250);
    assert.equal(nodes["depot-time"].textContent,broken?"Fehler":"150 ms");
    assert.equal(nodes["time-day"].cells[1].textContent,nodes["time-depot"].cells[1].textContent);
    if(!broken){
      assert.deepEqual(shown,[...known,"depot"]);
      assert.deepEqual(nodes["time-depot"].cells.slice(1).map(c=>c.textContent),[110,40,150]);
    }
  }
  if(volume) {
    assert.equal(nodes.total.textContent,undefined);
    assert.equal(nodes["depot-time"].textContent,"150 ms");
    now=300;requests[3].answer(!volumeError);await flush();
    await frame(320);
    assert.equal(nodes["volume-time"].textContent,volumeError?"Fehler":"220 ms");
    if (!volumeError) {
      assert.equal(shown.at(-1),"volume");
      assert.deepEqual(nodes["time-volume"].cells.slice(1).map(c=>c.textContent),[200,20,220]);
    }
  }
  assert.equal(nodes.total.textContent,volume?"320 ms":depot&&!dayError?"250 ms":"225 ms");
  assert.equal(nodes.requests.textContent,volume?"4":"3");
  assert.equal(nodes.repeat.disabled,false);
  return {nodes,storage};
}
test("only Im Blick after shell, independent display, elapsed wall time and no quotes in storage",async()=>{
  const {storage}=await focusRun();
  assert.deepEqual(JSON.parse(storage.value).initial,{response:null,paint:null,ready:100,focus:125,total:225});
});
test("partial failures and hidden tabs never enter the timing series",async()=>{
  const {nodes,storage}=await focusRun({fail:true});
  assert.equal(nodes["time-vix"].cells[3].textContent,"Fehler");
  assert.match(nodes.state.textContent,/nicht gewertet/);
  assert.equal(storage.value,null);
  assert.equal((await focusRun({hidden:true})).storage.value,null);
});
test("first view renders M2 labels, missing holdings and stale readings without interaction",()=>{
  function element(){
    return {dataset:{},children:[],style:{setProperty(name,value){this[name]=value;}},
      clientWidth:360,setAttribute(){},toggleAttribute(){},append(...nodes){this.children.push(...nodes);},
      querySelector(key){return this[key]??=element();},replaceChildren(...nodes){this.children=nodes;}};
  }
  const doc=element();
  doc.createElement=element;
  const context={window:{MosaIndicators:require("../assets/js/market_indicators.js"),
    MosaSessionChart:require("../assets/js/session_chart.js")},document:doc};
  vm.runInNewContext(read("assets/js/marktdaten-blick.js").replaceAll("export function","function"),context);
  context.day({total:3,covered:2,return:null});
  const depot=doc.querySelector('[data-module="performance"]');
  assert.equal(depot.small.textContent,"2 von 3 bewertbar");
  assert.throws(()=>context.day({total:3,covered:2,return:0}));
  context.day({total:3,covered:3,return:-.025});
  assert.equal(depot[".trend-balance-track"].style["--balance-down"],"50%");
  const base={source_as_of:"2026-01-05T17:00:00Z",value:50,status:"stale",history:[]};
  context.indicator("fearGreed",{...base,rating:"Neutral"});
  context.indicator("vix",{...base,value:19});
  for(const name of ["sentiment","vix"]){
    const block=doc.querySelector('[data-module="'+name+'"]');
    assert.equal(block.h3.children[0].children[0].dataset.state,"stale");
    assert.equal(block.children[1].children[0].children.length,6);
  }
  assert.throws(()=>context.indicator("vix",{status:"unavailable"}));
});

test("stage two shares the day response, keeps the two clocks and only stores times",async()=>{
  const {storage,nodes}=await focusRun({depot:true});
  assert.deepEqual(JSON.parse(storage.value).initial,{response:null,paint:null,ready:100,focus:125,depot:150,total:250});
  assert.match(nodes.state.textContent,/Beide Module bereit/);
  const partial=await focusRun({depot:true,broken:true});
  assert.equal(partial.storage.value,null);
  assert.equal(partial.nodes["depot-note"].textContent,"Daten fehlen");
  const unavailable=await focusRun({depot:true,dayError:true});
  assert.equal(unavailable.nodes["depot-time"].textContent,"Fehler");
  assert.equal(unavailable.storage.value,null);
  const view=await import("../assets/js/marktdaten-depot.js");
  assert.throws(()=>view.contributions({total:1,covered:1,holdings:[],positions:{},euro_available:true}),/Depotdaten fehlen/);
});

test("stage three keeps the previous modules independent and counts the volume batch once",async()=>{
  const {storage,nodes}=await focusRun({depot:true,volume:true});
  assert.deepEqual(JSON.parse(storage.value).initial,{response:null,paint:null,ready:100,focus:125,depot:150,volume:220,total:320});
  assert.match(nodes.state.textContent,/Drei Module bereit/);
  const failed=await focusRun({depot:true,volume:true,volumeError:true});
  assert.equal(failed.storage.value,null);
  assert.equal(failed.nodes["volume-note"].textContent,"Daten fehlen");
  assert.equal(failed.nodes["focus-time"].textContent,"125 ms");
  assert.equal(failed.nodes["depot-time"].textContent,"150 ms");
  const api=read("api/market_focus_volume.php");
  assert.match(api,/canShowHoldings\(\)/);
  assert.match(api,/readTransaction\(/);
  assert.match(api,/registeredRatings.*\$assets,'',true/);
  assert.doesNotMatch(api,/dailyCourses|portfolioDay|INSERT INTO|UPDATE |DELETE FROM/);
});
test("volume module applies M2 coverage rules, ring median and five-minute arrows",async()=>{
  const {volumeModel}=await import("../assets/js/marktdaten-volumen.js");
  const members=[0,1,2,3].map(i=>({isin:"DE000000000"+i,name:"Titel "+i,asset_class:"equity",has_session_volume:i!==3}));
  const time=Date.parse("2026-12-22T11:30:00Z")/1000;
  const items=Object.fromEntries(members.slice(0,3).map(({isin},i)=>[isin,{pieces:100,coveredPieces:100,delayed:i===2,
    rating:{days:4,until:"12:15",venues:["XETR"],level:["high","low","normal"][i],percent:[130,60,101][i]}}]));
  const batch={status:"ok",errors:0,as_of:time,members,items,
    group:{reported:300,total:4,known:3,levels:Object.fromEntries(members.map(m=>[m.isin,"unknown"]))},
    trends:{[members[0].isin]:{market_at:new Date(time*1000).toISOString(),price:105,history:[[time-300,100]]}}};
  const {group,arrows}=volumeModel(batch);
  assert.equal(group.distribution.count,2);
  assert.equal(group.distribution.median.percent,"95 %");
  assert.equal(arrows.get(members[0].isin).arrow,"↑");
  assert.equal(arrows.get(members[1].isin).arrow,"—");
  assert.throws(()=>volumeModel({...batch,errors:1}));
  assert.throws(()=>volumeModel({...batch,members:members.slice(0,2)}));
});

test("stage four checks day, group, session flags and complete register before merging",async()=>{
  const {snapshot}=await import("../assets/js/marktdaten-isin.js");
  const as_of="2026-12-22T11:30:00Z";
  const id="DE0000000001", watch="DE0000000002";
  const registered=[{isin:id,name:"Alpha",tracking:"depot"},{isin:watch,name:"Beta",tracking:"watch"}];
  const data={status:"ok",as_of,items:[],registered,portfolio_day:{positions:{},watch_returns:{}}};
  const batch={status:"ok",as_of:Date.parse(as_of)/1000,sessions:{[id]:true,[watch]:false},group:{levels:{[id]:"normal"}}};
  const {store,compatible}=snapshot(data,batch);
  assert.equal(compatible,true);
  assert.equal(store.ratings.get(watch).noSession,true);
  assert.equal(store.registeredAssets.size,2);
  assert.equal(snapshot(data,null).compatible,false);
  for(const patch of [{as_of:batch.as_of-86400},{sessions:{[id]:true}},{sessions:{[id]:null,[watch]:false}},
    {group:{levels:{[watch]:"high"}}},{status:"error"}])assert.equal(snapshot(data,{...batch,...patch}).compatible,false);
  assert.throws(()=>snapshot({...data,portfolio_day:null},batch));
  assert.doesNotMatch(read("api/market_focus_table.php"),/INSERT INTO|UPDATE |DELETE FROM/);
  assert.match(read("api/market_focus_table.php"),/canShowHoldings\(\)/);
});
