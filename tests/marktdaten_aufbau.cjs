"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = file => fs.readFileSync(__dirname + "/../" + file,"utf8");
const html = read("marktdaten-aufbau.html");
const js = read("assets/js/marktdaten-aufbau.js");
test("no market modules or automatic data requests", () => {
  assert.match(html,/connect-src 'none'/);
  const resources = html.replace(/<nav\b[\s\S]*?<\/nav>/, "");
  assert.deepEqual([...resources.matchAll(/(?:src|href)="([^"]+)"/g)].map(m=>m[1].split("?")[0]),[
    "data:,","assets/css/main.css","assets/css/marktdaten-aufbau.css","assets/js/marktdaten-aufbau.js","#inhalt"
  ]);
  assert.doesNotMatch(html,/<(?:form|iframe|img|object)\b|\/api\/|setInterval/i);
  assert.doesNotMatch(js,/\bfetch\s*\(|\bnew (XMLHttpRequest|Worker|WebSocket)|\bsendBeacon\s*\(|setInterval|localStorage/);
  const original=read("assets/main-market.html").match(/<thead>[\s\S]+?<\/thead>/)[0];
  const labels=[...original.matchAll(/<th scope="col"><button[^>]*>([^<]+)/g)].map(m=>m[1]);
  assert.equal(labels.length,12);
  for (const label of labels) assert.ok(html.includes(">"+label+"</th>"),label);
  assert.equal((html.match(/data-module=/g)||[]).length,8);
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
    nodes[id]={dataset:{},addEventListener:(type,fn)=>{events[id+"-"+type]=fn;},
      replaceChildren(){this.rows=[];},insertRow(){this.rows.push([]);return {insertCell:()=>({})};}};
  }
  let reloads=0,paintCallback;
  const perf={navigation:[{responseStart:21.3}],paint:paint===null?[]:[{name:"first-contentful-paint",startTime:paint}],resource:resources};
  const context={window:null,addEventListener:on,document:{hidden,addEventListener:on,getElementById:id=>nodes[id]},
    location:{reload(){reloads++;}},sessionStorage:storage,URL,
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
  assert.match(nodes.median.textContent,/750 ms aus 10/);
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
