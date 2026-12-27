"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {E}=require("./fixtures/isin_dom.cjs");
const {mount}=require("../assets/js/isin/weekly");

function payload(through=0,opts={}){
  const n=opts.first||14;
  const dates=Array.from({length:5},(_,i)=>"2026-12-"+(i+n));
  const items=["depot","watch"].map((tracking,k)=>{
    const seen=i=>!opts.empty&&i<=through&&i!==(opts.gap??-1);
    const quotes=dates.map((d,i)=>seen(i)?{first:100,last:101+i+(opts.raise||0)+k,
      high:125,low:98,start:"07:15:00",end:"17:30:00",count:opts.count||10}:null);
    const volume=dates.map((d,i)=>seen(i)?{pieces:10+i+k,venues:{XFRA:10+i+k},partial:false}:null);
    return {isin:k?"BB0000000001":"AA0000000001",tracking,prior_close:100,name:k?"Beta":"Alpha",quotes,volume};
  });
  return {status:"ok",kw:n===14?"51":"52",dates,items,through,running:!opts.closed,
    next_monday:Date.parse(n===14?"2026-12-20T23:00Z":"2026-12-27T23:00Z")/1000,
    as_of:opts.at||dates[through]+"T09:00:00.000000Z"};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));

async function setup(t,initial,localStorage){
  const create=(tag="span")=>{
    const e=new E(tag);
    e.style={setProperty(k,v){this[k]=v;}};
    e.classList={add(k){e.className+=" "+k;},contains(k){return e.className.split(" ").includes(k);}};
    e.focus=()=>{};e.getBoundingClientRect=()=>({top:1});
    return e;
  };
  const doc=new EventTarget();
  Object.assign(doc,{hidden:false,createElement:create,createDocumentFragment:()=>create("fragment")});
  const events=new Map(),timers=new Map(),calls=[];
  let id=0;
  const add=(fn,ms,repeat=false)=>{timers.set(++id,{fn,ms,repeat});return id;};
  const globals={document:doc,window:{localStorage,MosaIndicators:require("../assets/js/market_indicators"),matchMedia:()=>({matches:true})},
    setTimeout:add,clearTimeout:i=>timers.delete(i),setInterval:(fn,ms)=>add(fn,ms,true),clearInterval:i=>timers.delete(i),
    fetch:(url,{signal})=>new Promise(resolve=>calls.push({url,signal,resolve}))};
  const saved={};
  for(const [key,value] of Object.entries(globals)){saved[key]=global[key];global[key]=value;}
  t.after(()=>{for(const key of Object.keys(globals))global[key]=saved[key];});
  const controls=(key,values)=>values.map(v=>{const b=create("button");b.dataset[key]=String(v);return b;});
  const shifts=controls("shift",[1,-1]),cuts=controls("cut",[0,1,2,3,4]),scopes=controls("scope",["depot","watch","all"]);
  const play=create("button"),rank=create(),fields={};
  for(const k of ["hk","phase","date","amount","list","breadth","status","content","venues","coverage","spread","leaders","exposure","hours","replay","podium","podium-coverage"])fields[k]=create();
  fields.hk.querySelectorAll=()=>[];
  const root={querySelector:s=>s==="[data-play]"?play:s==="#wk-rank"?rank:fields[s.slice(11,-1)],
    querySelectorAll:s=>({"[data-shift]":shifts,"[data-cut]":cuts,"[data-scope]":scopes,"[data-row]":[]})[s],
    addEventListener:(type,fn)=>events.set(type,fn)};
  const click=b=>events.get("click")({target:{closest:()=>b}});
  const send=async (value,code=200)=>{
    calls.at(-1).resolve({ok:code===200,status:code,json:async()=>value});await flush();
  };
  function tick(repeat=false){
    const next=[...timers].find(([,v])=>v.repeat===repeat);
    assert.ok(next,"Expected a scheduled call");
    if(!repeat)timers.delete(next[0]);
    next[1].fn();return next[1].ms;
  }
  function hide(hidden){doc.hidden=hidden;doc.dispatchEvent(new Event("visibilitychange"));}
  const session=mount(root);
  t.after(()=>session.dispose());
  await send(initial);await session.ready;
  return {click,send,tick,calls,timers,play,shifts,cuts,scopes,rank,hide,dispose:session.dispose,...fields};
}

test("The first Monday observation is valued against the pre-week close",async t=>{
  const w=await setup(t,payload(0,{empty:true}));
  assert.equal(w.content.hidden,true);assert.match(w.phase.textContent,/Laufend/);
  assert.ok(w.tick()>29000);
  await w.send(payload(0,{count:1,at:"2026-12-14T09:00:30Z"}));
  assert.equal(w.content.hidden,false);assert.equal(w.play.disabled,true);
  assert.equal(w.cuts[1].disabled,true);assert.match(w.coverage.textContent,/1 von 1/);
  assert.match(w.list.textContent,/\+1/);
  w.tick();await w.send(payload(0,{at:"2026-12-14T09:01:00Z"}));
  assert.match(w.coverage.textContent,/1 von 1/);
  assert.match(w.list.textContent,/\+1/);
  assert.equal(w.calls.length,3);
});
test("Five days accumulate without future bars, replay or repeated volumes",async t=>{
  const w=await setup(t,payload());
  for(let i=1;i<=4;i++){
    w.tick();await w.send(payload(i));
    assert.equal(w.cuts[i].getAttribute("aria-pressed"),"true");
    assert.ok(w.cuts.slice(i+1).every(b=>b.disabled));
    assert.equal(w.amount.children[1].children[0].textContent,String((i+1)*(20+i)/2));
  }
  w.tick();await w.send(payload(4,{closed:true,at:"2026-12-18T23:00:00Z"}));
  assert.equal(w.phase.textContent,"Wochenabschluss");
  assert.ok([...w.timers.values()][0].ms>170000000);
  assert.equal(w.amount.children[1].children[0].textContent,"60");
});
test("A visible weekend moves to a new empty Monday and discards the old report",async t=>{
  const w=await setup(t,payload(4,{closed:true,at:"2026-12-20T22:59:55Z"}));
  const ms=w.tick();assert.ok(ms>=4800&&ms<=5250);
  await w.send(payload(0,{first:21,empty:true,at:"2026-12-20T23:00:01Z"}));
  assert.match(w.date.textContent,/KW 52/);assert.equal(w.content.hidden,true);
  assert.equal(w.phase.textContent,"Laufend");assert.ok(w.cuts.every(b=>b.disabled));
});
test("Refresh preserves filter, open row, selected day and sort until the latest day is selected",async t=>{
  const w=await setup(t,payload(2));
  w.click(w.scopes[1]);w.click(w.cuts[0]);w.click({dataset:{unit:"pieces"}});w.click({dataset:{sort:"pieces"}});w.click({dataset:{expand:"BB0000000001"}});
  w.tick();await w.send(payload(3));
  assert.match(w.rank.textContent,/Montag/);assert.equal(w.phase.textContent,"Rückblick");
  assert.match(w.list.textContent,/Beta/);assert.match(w.list.textContent,/Stück ↓/);
  assert.match(w.list.textContent,/Kursmeldungen/);
  w.click(w.cuts[3]);w.tick();await w.send(payload(4));
  assert.match(w.rank.textContent,/Woche/);assert.equal(w.phase.textContent,"Laufend");
});
test("Replay stops at the last available day and skips empty sessions",async t=>{
  const w=await setup(t,payload(3,{gap:1}));
  assert.equal(w.cuts[1].disabled,true);
  w.click(w.play);assert.match(w.rank.textContent,/Montag/);
  w.tick(true);assert.match(w.rank.textContent,/Mi/);
  w.tick(true);assert.match(w.rank.textContent,/Do/);
  assert.equal(w.play.textContent,"▶ Wochenlauf");assert.equal(w.calls.length,1);
  w.tick();await w.send(payload(4,{gap:4}));
  assert.match(w.rank.textContent,/Do/);assert.equal(w.cuts[4].disabled,true);
});
test("Hidden tabs pause, visible tabs catch up once, dispose cancels late responses",async t=>{
  const w=await setup(t,payload(1));
  w.hide(true);assert.equal(w.timers.size,0);w.hide(false);w.hide(false);assert.equal(w.calls.length,2);
  await w.send(payload(2));assert.match(w.rank.textContent,/Mi/);
  w.tick();w.dispose();assert.equal(w.calls.at(-1).signal.aborted,true);
  await w.send(payload(4));assert.match(w.rank.textContent,/Mi/);assert.equal(w.timers.size,0);
});
test("No polling or forced jump from a selected archive, even on visibility change",async t=>{
  const w=await setup(t,payload(0,{first:21}));
  w.click(w.shifts[0]);assert.match(w.calls.at(-1).url,/back=1$/);
  await w.send({...payload(4,{closed:true,at:"2026-12-21T09:00:01Z"}),next_monday:Date.parse("2026-12-27T23:00Z")/1000});
  assert.equal(w.timers.size,0);w.hide(true);w.hide(false);
  assert.match(w.date.textContent,/KW 51/);assert.equal(w.calls.length,2);
  w.click(w.shifts[1]);await w.send(payload(0,{first:21,at:"2026-12-21T09:00:02Z"}));
  assert.match(w.date.textContent,/KW 52/);assert.equal(w.timers.size,1);
});
test("Bad requests keep the visible revision and recover, authentication errors stop polling",async t=>{
  const w=await setup(t,payload(2));
  const first=w.list.textContent;
  w.tick();await w.send(null,503);assert.equal(w.list.textContent,first);assert.equal(w.status.hidden,false);
  w.tick();await w.send(payload(1));assert.equal(w.list.textContent,first);assert.equal(w.status.hidden,false);
  w.tick();await w.send(payload(2,{raise:1,at:"2026-12-16T09:01:00Z"}));
  assert.notEqual(w.list.textContent,first);assert.equal(w.status.hidden,true);
  w.tick();await w.send(null,401);w.hide(true);w.hide(false);assert.equal(w.timers.size,0);
});

test("Model, time comparison, scope and day changes stay in sync in the UI",async t=>{
  const data=payload(2);
  data.items[0].reference="XNYS";
  data.items[0].pairs=data.dates.map(()=>({before:-.02,after:.03}));
  data.hours=data.dates.map(()=>({time:"15:30",done:true}));
  data.model=[0,1,2].map(i=>({total:1,covered:1,weight:1,initial:1,contribution:.01*(i+1),result:.01*(i+1)}));
  const w=await setup(t,data);
  w.click({dataset:{market:"us"}});
  assert.match(w.hours.textContent,/3\/3 Paare/);
  w.click({dataset:{measure:"median"}});
  assert.equal(w.hours.children[0].children[1].children[1].getAttribute("aria-pressed"),"true");
  assert.match(w.exposure.textContent,/US-Beitrag\+3 Pp/);
  w.click(w.cuts[0]);assert.match(w.hours.textContent,/1\/1 Paare/);
  assert.match(w.exposure.textContent,/US-Beitrag\+1 Pp/);
  w.click(w.scopes[2]);assert.doesNotMatch(w.exposure.textContent,/Depotmodell/);
  assert.match(w.hours.textContent,/1\/2 Paare/);assert.match(w.exposure.textContent,/Beitrag zum Ø/);
  w.click(w.scopes[1]);assert.match(w.hours.textContent,/0\/1 Paare/);
  assert.match(w.exposure.textContent,/Referenzbörsen offen/);
});

test("Both replay controls share their timer and podium follows refreshes and selectors",async t=>{
  const w=await setup(t,payload(2));
  assert.match(w.podium.textContent,/Offen/);
  w.click(w.scopes[2]);
  assert.match(w.podium.textContent,/GoldBeta/);
  assert.match(w.podium.textContent,/SilberAlpha/);
  assert.match(w.podium.textContent,/Kein Verlust/);
  w.click(w.replay);
  assert.match(w["podium-coverage"].textContent,/Mo · 2\/2/);
  assert.equal(w.play.textContent,"Ⅱ Pause");assert.equal(w.replay.textContent,"Ⅱ");
  w.tick(true);w.click(w.play);
  assert.match(w["podium-coverage"].textContent,/Di · 2\/2/);
  assert.equal(w.replay.textContent,"▶");
  w.click(w.play); // Resuming advances to the last available day immediately.
  assert.match(w["podium-coverage"].textContent,/Mi · 2\/2/);
  const first=w.podium.textContent;
  w.tick();await w.send(payload(3,{raise:1}));
  assert.notEqual(w.podium.textContent,first);
  assert.match(w["podium-coverage"].textContent,/Do · 2\/2/);
  assert.equal(w.replay.textContent,"▶");
  assert.match(w.podium.textContent,/GoldBeta/);
});

test("Berlin Monday waits at 02:45 and shows the first HK receipt without changing EUR returns",async t=>{
  const w=await setup(t,payload(0,{empty:true,first:21,at:"2026-12-21T01:45:00Z"}));
  assert.equal(w.content.hidden,true);
  const next=payload(0,{empty:true,first:21,at:"2026-12-21T01:47:23Z"});
  next.items[0].hk=[{kind:"minute",session:"2026-12-21",market_at:1797816660,price:79,eur:9.42,change:0.03,
    first:{at:1797816660,seen:1797817643,price:79,eur:9.42}}];
  w.tick();await w.send(next);
  assert.equal(w.hk.hidden,false);
  assert.match(w.hk.textContent,/9,42/);
  assert.match(w.hk.textContent,/02:31/);
  assert.match(w.hk.textContent,/02:47/);
  assert.match(w.coverage.textContent,/0 von 1/);
  assert.equal(w.cuts[0].disabled,false);
  w.click(w.scopes[1]);assert.equal(w.hk.hidden,true);
});
test("Partial model stays weighted, even before a US quote or a volume report arrives",async t=>{
  const data=payload(0,{count:1});
  data.items[0].volume[0]=null;
  data.items[1].tracking="depot";
  data.items[1].reference="XNYS";
  data.items[1].quotes[0]=null;
  data.items[1].volume[0]={pieces:0,venues:{XFRA:0},partial:false};
  data.model=[{total:2,covered:1,weight:0,initial:0,contribution:0,result:.01}];
  const w=await setup(t,data);
  assert.match(w.exposure.textContent,/Depotmodell · 1\/2\+1/);
  assert.doesNotMatch(w.exposure.textContent,/US-Beitrag|Beitrag zum Ø/);
  assert.match(w.coverage.textContent,/1 von 2 Titeln im Kursvergleich · Fehlende Volumendaten \(1\/2\)/);
});
test("Openings advance without navigation, support pinned windows and show only current signed depot coverage",async t=>{
  const data=payload(0,{at:"2026-12-14T08:04:59Z"});
  const de={time:"09:00",session:true,ready:[]};
  const us={time:"15:30",ready:[],de};
  data.hours=[us];
  const starts={de:{5:{before:.02,after:-.01},15:{before:.03,after:.01}},us:{5:{before:.01,after:.02}}};
  data.items[0].starts=[starts];
  data.model=[{total:1,covered:1,starts:{5:{de:{covered:1,de:-.01},both:{covered:1,de:-.01,us:.02}}}}];
  const w=await setup(t,structuredClone(data));
  assert.match(w.hours.textContent,/09:00.*ab 09:05/);
  assert.doesNotMatch(w.hours.textContent,/Depot ·/);
  async function update(at){
    data.as_of="2026-12-14T"+at+"Z";
    w.tick();await w.send(structuredClone(data));
  }
  de.ready=[5];await update("08:05:00");
  assert.match(w.hours.textContent,/5 Min. davor.*1\/1 Paare.*Depot · Mo · 1\/1-1/);
  w.click({dataset:{expand:data.items[0].isin}});
  assert.match(w.list.textContent,/Ab DE-Start · 5 Min\.-1/);
  de.ready.push(15);await update("08:15:00");
  assert.match(w.hours.textContent,/15 Min. davor/);
  w.click({dataset:{minutes:"5"}});
  w.click({dataset:{market:"both"}});
  assert.match(w.hours.textContent,/ab 15:35/);
  assert.doesNotMatch(w.hours.textContent,/Depot ·/);
  us.ready=[5,15];await update("15:01:00");
  assert.match(w.hours.textContent,/Gegenläufig 1.*1\/1 Paare.*DE -1.*US \+2/);
  assert.match(w.list.textContent,/Ab DE-Start · 5 Min\.-1.*Ab US-Start · 5 Min\.\+2/);
  w.click({dataset:{scope:"all"}});
  assert.doesNotMatch(w.hours.textContent,/Depot ·/);
  w.click({dataset:{minutes:"5"}});
  assert.match(w.hours.textContent,/Auto.*Keine gemeinsamen Kurspaare/);
});

test("Ranking defaults to euros, switches amount, order and bars together and remembers the selection",async t=>{
  const data=payload(1);
  const values=[[5526760500,10900],[10000000,3300]];
  data.items.forEach((row,i)=>row.volume.slice(0,2).forEach((v,j)=>{
    v.turnover={cents:values[i][j],basis:i?"day":"quarter"};
  }));
  const saved=new Map(),storage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)};
  const w=await setup(t,data,storage);
  const buttons=()=>w.list.children[0].children.at(-1).children;
  const cell=i=>w.list.children[i].children[0].children.at(-1);
  assert.equal(buttons()[1].getAttribute("aria-pressed"),"true");
  assert.equal(cell(1).textContent,"≈ 55,27 Mio. €");
  assert.match(cell(1).title,/55\.267\.714,00/);
  w.click(w.scopes[2]);w.click(w.cuts[0]);w.click(buttons()[1]);
  assert.match(w.list.children[1].textContent,/Alpha/);
  assert.equal(cell(1).style["--share"],"100%");
  assert.match(cell(1).title,/55\.267\.605,00.*15-Minuten/);
  assert.match(cell(2).title,/Tagesmitteln/);
  assert.ok(parseFloat(cell(2).style["--share"])<1);
  w.click(buttons()[0]);
  assert.equal(cell(1).textContent,"11");
  assert.match(w.list.children[1].textContent,/Beta/);
  assert.equal(cell(1).style["--share"],"100%");
  assert.ok(parseFloat(cell(2).style["--share"])>90);
  w.click(buttons()[0]);
  assert.match(w.list.children[1].textContent,/Alpha/);
  assert.equal(w.calls.length,1);
  w.dispose();
  const next=await setup(t,data,storage);
  assert.equal(next.list.children[1].children[0].children.at(-1).textContent,"21");
});

test("Closed Thursday and Friday end the display but do not break Wednesday's result",async t=>{
  const data=payload(4,{closed:true,first:21,at:"2026-12-26T09:00:00Z"});
  data.hours=data.dates.map((_,i)=>({de:{session:i<3}}));
  for(const item of data.items){
    item.quotes[3]=item.quotes[4]=item.volume[4]=null;
    item.volume[3]=item.tracking==="watch"?null:{pieces:7,venues:{XHKG:7},partial:false};
  }
  const w=await setup(t,data);
  w.click(w.scopes[2]);
  assert.match(w.coverage.textContent,/2 von 2/);
  assert.doesNotMatch(w.coverage.textContent,/Fehlende Volumendaten/);
  assert.match(w.list.textContent,/——/);
  assert.equal(w.cuts[4].disabled,true);
  assert.match(w.amount.textContent,/76/);
  const {summarize}=require("../assets/js/isin/weekModel");
  const {podium}=require("../assets/js/isin/weekPodium");
  const m=summarize(data.items,"all",4,data.hours);
  assert.equal(m.pieces,76);
  assert.equal(m.rows[0].close,103);
  assert.equal(podium(m.rows,4).covered,2);
  assert.equal(podium(m.rows,4).n,3);
  w.click(w.cuts[1]);
  assert.match(w.rank.textContent,/Di/);
});
test("A holiday bridges prices, a missing session does not",()=>{
  const {summarize}=require("../assets/js/isin/weekModel");
  const {pct}=require("../assets/js/isin/weekCharts");
  const data=payload(3,{gap:1});
  data.items[0].quotes[2].last=101;
  const hours=[{}, {de:{session:false}}, {}, {}];
  const m=summarize(data.items,"all",3,hours);
  assert.equal(m.rows[0].daily[1],null);
  assert.equal(pct(m.rows[0].daily[2]),"0,00 %");
  assert.equal(m.rows[0].sessions.length,3);
  assert.equal(summarize(data.items,"all",3).rows[0].daily[2],null);
});
