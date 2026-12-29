"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createStore, applySnapshot } = require("../assets/js/isin/store");
const { createPortfolio } = require("../assets/js/isin/portfolio");
const { createContributions } = require("../assets/js/isin/contributions");
const { createVolume } = require("../assets/js/isin/volume");
const { createChartReader } = require("../assets/js/isin/chartData");
const { E } = require("./fixtures/isin_dom.cjs");

test("A snapshot is scoped to one visit and removes orphaned ratings", () => {
  const store = createStore();
  const isin = "DE0007030009";
  const assets = store.registeredAssets;
  applySnapshot(store, {items: [], registered: [{isin, name: "Alpha", has_session_volume: false}]});
  assert.equal(assets.get(isin).name, "Alpha");
  assert.equal(store.ratings.get(isin).noSession, true);
  assert.equal(createStore().registeredAssets.size, 0);
  applySnapshot(store, {items: [], registered: []});
  assert.equal(assets.size, 0);
  assert.equal(store.ratings.size, 0);
});

test("Portfolio days use the history for the selected snapshot", () => {
  const store = createStore();
  store.storedStatus = "ok";
  store.portfolioOpen = true;
  store.portfolioPeriod = "five";
  const portfolio = createPortfolio({store});
  assert.equal(portfolio.portfolioRequestMode(), "days");
  applySnapshot(store, {items: [], portfolio_day: {
    date: "2026-12-11", return: 0.02, history_key: "a", days: {"2026-12-10": -0.01}
  }});
  assert.equal(portfolio.portfolioRequestMode(), "");
  const node = (tag, cls, text) => {
    const item = new E(tag);
    item.textContent = text || "";
    item.style = {};
    return item;
  };
  const body = new E();
  portfolio.paintPortfolioDays(body, {}, node, 0);
  assert.equal(body.firstElementChild.children.length, 2);
  store.portfolioPeriod = "week";
  applySnapshot(store, {items: [], portfolio_day: {date:"2026-12-12",total:14,history_key:"a",
    days:{"2026-12-08":-0.01},day_coverage:{"2026-12-08":14,"2026-12-09":12}}});
  applySnapshot(store, {items: [], portfolio_day:{date:"2026-12-12",total:14,history_key:"a"}});
  const week=new E(), note={};
  portfolio.paintPortfolioDays(week,note,node,0);
  assert.equal(week.firstElementChild.children.length,5);
  assert.equal(week.firstElementChild.children[2].firstElementChild.textContent,"12/14");
  assert.equal(week.firstElementChild.children[2].children[1].children.length,0);
  assert.match(note.textContent,/bewertbaren Positionen/);
  store.portfolioDay.history_key = "b";
  assert.equal(portfolio.portfolioRequestMode(), "days");
});

test("Depot meter expands small moves, compresses larger ones and stays monotone on both sides",()=>{
  const {clampBalance}=require("../assets/js/isin/balanceMeter");
  for(const [value,blocks] of [[0,0],[.000049,0],[.0015,6],[.002,8],[.0025,10],[.05,25],[.08,25]]){
    assert.ok(Math.abs(clampBalance(value)*25-blocks)<1e-8);
    assert.ok(Math.abs(clampBalance(-value)*25+blocks)<1e-8);
  }
  assert.equal(Math.round(clampBalance(.012)*25),18);
  let last=-2;
  for(let i=-500;i<=500;i++){
    const level=clampBalance(i/10000);
    assert.ok(level>last && Math.abs(level)<=1);
    last=level;
  }
});

test("Depot switch remembers the scale independently of the readings and portfolio button",()=>{
  const {createBalanceMeter,MEMORY_KEY,clampBalance}=require("../assets/js/isin/balanceMeter");
  const {focusPercent}=require("../assets/js/isin/format");
  const memory=new Map();
  const storage=()=>({getItem:key=>memory.get(key),setItem:(key,value)=>memory.set(key,value)});
  function mount(useStorage=storage){
    const scope=new AbortController(),button=new E("button"),aside=new E(),ruler=new E();
    const toggle=Object.assign(new EventTarget(),{dataset:{},hidden:true,attributes:{},
      setAttribute:E.prototype.setAttribute,getAttribute:E.prototype.getAttribute});
    aside.map={".depot-scale-switch":toggle};
    button.closest=s=>s===".focus-aside"?aside:null;
    button.setAttribute("aria-pressed","true");
    const track=new E(),delta=new E();
    track.style={setProperty(k,v){this[k]=v;}};
    ruler.ownerDocument={createElement:tag=>Object.assign(new E(tag),{style:{}})};
    button.map={".trend-balance-track":track,".trend-balance-ruler":ruler,".trend-balance-delta":delta,
      ".trend-balance-peak":new E(),".trend-balance-motion":new E()};
    const meter=createBalanceMeter(button,scope.signal,{storage:useStorage,visible:()=>false});
    const paint=balance=>meter.paint({key:"A",date:"2026-12-29",balance,value:focusPercent.format(balance)});
    return {scope,button,ruler,toggle,track,delta,paint,click:()=>toggle.dispatchEvent(new Event("click"))};
  }
  const page=mount();
  assert.equal(page.toggle.hidden,false);
  assert.equal(page.toggle.getAttribute("aria-pressed"),"false");
  assert.equal(page.button.dataset.scale,"line");
  assert.equal(memory.size,0);
  page.paint(.0023);page.paint(.0025);
  const previous=memory.get(MEMORY_KEY),view={...page.track.style};
  page.click();
  assert.equal(page.button.dataset.scale,"hifi");
  assert.equal(page.toggle.getAttribute("aria-pressed"),"true");
  assert.equal(page.toggle.dataset.hint,"Feine Grundlinie anzeigen");
  assert.equal(page.delta.textContent,"+0,02 Pp.");
  assert.equal(page.button.getAttribute("aria-pressed"),"true");
  assert.deepEqual(page.track.style,view);
  assert.equal(memory.get(MEMORY_KEY),previous);
  assert.equal(memory.size,2);
  const ticks=page.ruler.children;
  assert.equal(ticks.length,23);
  assert.deepEqual(ticks.filter(t=>t.textContent).map(t=>t.textContent),["−5 %","−1","0","+1","+5 %"]);
  const x=t=>parseFloat(t.style.left);
  assert.equal(x(ticks.find(t=>t.textContent==="+1")),(1+clampBalance(.01))*50);
  assert.ok(ticks.some(t=>x(t)===70));
  assert.ok(ticks.every((t,i)=>!i || x(t)>x(ticks[i-1])));
  page.scope.abort();page.click();
  const next=mount();
  assert.equal(next.button.dataset.scale,"hifi");
  next.click();assert.equal(mount().button.dataset.scale,"line");
  const blocked=mount(()=>{throw Error("storage disabled");});
  blocked.click();assert.equal(blocked.button.dataset.scale,"hifi");
  blocked.click();assert.equal(blocked.button.dataset.scale,"line");
  assert.equal(blocked.toggle.dataset.hint,"HiFi-Skala anzeigen");
});

test("Depot equalizer keeps the previous marker and a horizontal arrow to the measured endpoint",()=>{
  const {createBalanceMeter,BALANCE_MOVE_MS,BALANCE_RELEASE_MS}=require("../assets/js/isin/balanceMeter");
  const {focusPercent}=require("../assets/js/isin/format");
  const button=new E("button"),track=new E("span"),peak=new E("span"),arrow=new E("span"),delta=new E("span");
  button.map={".trend-balance-track":track,".trend-balance-peak":peak,".trend-balance-motion":arrow,".trend-balance-delta":delta};
  track.style={setProperty(key,value){this[key]=value;}};
  const scope=new AbortController(),frames=new Map();
  let serial=0,visible=true,reduced=false;
  const meter=createBalanceMeter(button,scope.signal,{
    frameRequest:fn=>{frames.set(++serial,fn);return serial;},frameCancel:id=>frames.delete(id),
    visible:()=>visible,reduced:()=>reduced
  });
  const step=ms=>{const queue=[...frames.values()];frames.clear();for(const fn of queue)fn(ms);};
  const paint=(balance,key="holdings",date="2026-12-17")=>meter.paint({balance,key,date,value:focusPercent.format(balance)});
  const up=()=>parseFloat(track.style["--balance-up"]),down=()=>parseFloat(track.style["--balance-down"]);
  const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,`${actual} != ${expected}`);
  const markers=(old,next,direction)=>{
    assert.equal(button.dataset.movement,direction);assert.equal(peak.hidden,false);assert.equal(arrow.hidden,false);
    assert.equal(delta.hidden,false);close(parseFloat(track.style["--balance-end"]),next);
    close(parseFloat(track.style["--balance-peak"]),old);
    close(parseFloat(track.style["--balance-arrow-left"]),Math.min(old,next));
    close(parseFloat(track.style["--balance-arrow-width"]),Math.abs(next-old));
    const tip=parseFloat(track.style["--balance-arrow-left"])+(direction==="up"?parseFloat(track.style["--balance-arrow-width"]):0);
    close(tip,next);
  };
  // Check a measured movement against the displayed numbers, including a sub-LED origin.
  paint(.0006);close(up(),9.6);close(down(),0);assert.equal(arrow.hidden,true);assert.equal(peak.hidden,true);assert.equal(delta.hidden,true);
  assert.match(paint(.0015),/\+0,09 Prozentpunkte/);markers(54.8,62,"up");assert.equal(delta.textContent,"+0,09 Pp.");close(up(),9.6);assert.equal(frames.size,1);
  step(0);step(BALANCE_MOVE_MS/2);close(up(),16.8);
  paint(.00150001);markers(54.8,62,"up");assert.equal(frames.size,1);
  step(BALANCE_MOVE_MS);close(up(),24);assert.equal(frames.size,0);
  step(60000);markers(54.8,62,"up");assert.equal(delta.textContent,"+0,09 Pp.");
  assert.match(paint(.0006),/-0,09 Prozentpunkte/);markers(62,54.8,"down");assert.equal(delta.textContent,"-0,09 Pp.");
  step(60000);step(60650);close(up(),16.8);
  // An update during the transition begins at the actual visible level and crosses zero once.
  paint(-.002);close(up(),16.8);assert.equal(frames.size,1);markers(54.8,34,"down");assert.equal(delta.textContent,"-0,26 Pp.");
  step(60650);step(61300);assert.ok(up()===0||down()===0);step(61950);close(up(),0);close(down(),32);
  paint(-.001);markers(34,42,"up");assert.equal(delta.textContent,"+0,10 Pp.");step(61950);step(63250);close(down(),16);
  paint(.08);step(63250);step(64550);close(up(),100);
  paint(.09);markers(100,100,"up");assert.equal(frames.size,0);close(up(),100);assert.equal(delta.textContent,"+1,00 Pp.");
  paint(.002);markers(100,66,"down");step(65000);step(65000+BALANCE_MOVE_MS);
  assert.ok(up()>32 && up()<100);assert.equal(frames.size,1);
  step(65000+BALANCE_RELEASE_MS);close(up(),32);assert.equal(frames.size,0);
  paint(.001,"new holdings");assert.equal(button.dataset.movement,"none");assert.equal(peak.hidden,true);assert.equal(arrow.hidden,true);close(up(),16);
  paint(.002,"new holdings","2026-12-18");assert.equal(arrow.hidden,true);close(up(),32);
  meter.paint(null);assert.equal(arrow.hidden,true);assert.equal(delta.hidden,true);assert.equal(delta.textContent,"");close(up(),0);close(down(),0);
  paint(-.0015);assert.equal(arrow.hidden,true);close(down(),24);
  reduced=true;paint(-.001);close(down(),16);assert.equal(frames.size,0);markers(38,42,"up");
  visible=false;reduced=false;paint(.001);close(up(),16);markers(42,58,"up");assert.equal(frames.size,0);
  visible=true;paint(.0015);assert.equal(frames.size,1);markers(58,62,"up");
  paint(0);step(70000);step(71300);close(up(),0);close(down(),0);markers(62,50,"down");
  // A raw change below 0.005 points still shows the difference between the two rounded visible numbers.
  paint(.005749,"new context");paint(.005751,"new context");assert.equal(delta.textContent,"+0,01 Pp.");
  scope.abort();assert.equal(frames.size,0);assert.equal(peak.hidden,true);assert.equal(arrow.hidden,true);assert.equal(delta.hidden,true);
});

test("Depot equalizer restores the last movement on a fresh page and keeps the cache through loading",()=>{
  const {createBalanceMeter,MEMORY_KEY}=require("../assets/js/isin/balanceMeter");
  const {focusPercent}=require("../assets/js/isin/format");
  const values=new Map();
  let writes=0,stamp=1000;
  const storage={getItem:key=>values.get(key),setItem:(key,value)=>{writes++;values.set(key,value);}};
  const snapshot=(balance,key="holdings",date="2026-12-17")=>({balance,key,date,value:focusPercent.format(balance),asOf:++stamp});
  function mount(useStorage=()=>storage){
    const button=new E(),track=new E(),peak=new E(),arrow=new E(),delta=new E();
    button.map={".trend-balance-track":track,".trend-balance-peak":peak,".trend-balance-motion":arrow,".trend-balance-delta":delta};
    track.style={setProperty(key,value){this[key]=value;}};
    const scope=new AbortController();
    const meter=createBalanceMeter(button,scope.signal,{storage:useStorage,visible:()=>false});
    return {meter,button,track,peak,arrow,delta,scope};
  }
  let page=mount();
  page.meter.paint(null);
  page.meter.paint(snapshot(.0085));
  assert.equal(page.delta.hidden,true);
  page.meter.paint(snapshot(.0084));
  assert.equal(page.delta.textContent,"-0,01 Pp.");
  assert.equal(page.button.dataset.movement,"down");
  const positions={...page.track.style};
  const saved=values.get(MEMORY_KEY),count=writes;
  page.scope.abort();assert.equal(values.get(MEMORY_KEY),saved);
  page=mount();
  page.meter.paint(null);assert.equal(values.get(MEMORY_KEY),saved);
  assert.match(page.meter.paint(snapshot(.0084)),/Letzte Änderung:.*gefallen/);
  assert.equal(page.delta.hidden,false);assert.equal(page.delta.textContent,"-0,01 Pp.");
  for(const key of ["--balance-peak","--balance-arrow-left","--balance-arrow-width","--balance-end"])assert.equal(page.track.style[key],positions[key]);
  assert.equal(writes,count);
  page.meter.paint(snapshot(.0084));assert.equal(writes,count);
  // A transient read failure must not destroy the valid pair.
  page.meter.paint(null);assert.equal(page.delta.hidden,true);
  page.meter.paint(snapshot(.0084));assert.equal(page.delta.textContent,"-0,01 Pp.");
  page.scope.abort();page=mount();
  assert.match(page.meter.paint(snapshot(.0088)),/seit letzter gespeicherter Anzeige/);
  assert.equal(page.delta.textContent,"+0,04 Pp.");
  page.scope.abort();page=mount();
  assert.match(page.meter.paint(snapshot(.0088)),/seit letzter gespeicherter Anzeige/);
  page.meter.paint(snapshot(.0086));assert.equal(page.delta.textContent,"-0,02 Pp.");
  page.scope.abort();page=mount();
  page.meter.paint(snapshot(.0086,"holdings","2026-12-18"));assert.equal(page.delta.hidden,true);
  page.meter.paint(snapshot(.009,"holdings","2026-12-18"));assert.equal(page.delta.hidden,false);
  page.scope.abort();page=mount();
  page.meter.paint(snapshot(.009,"different holdings","2026-12-18"));assert.equal(page.delta.hidden,true);
  // Corrupt/disabled storage must be harmless.
  values.set(MEMORY_KEY,"{bad");
  page.scope.abort();page=mount();
  page.meter.paint(snapshot(.007));assert.equal(page.delta.hidden,true);
  page.scope.abort();page=mount(()=>{throw Error("blocked");});
  page.meter.paint(snapshot(.007));page.meter.paint(snapshot(.008));assert.equal(page.delta.textContent,"+0,10 Pp.");
  page.scope.abort();
});

test("Depot equalizer uses live portfolio data without modifying the value or requesting quotes",()=>{
  const store=createStore(),button=new E("button"),track=new E(),peak=new E(),arrow=new E(),delta=new E(),strong=new E(),small=new E();
  button.map={".trend-balance-track":track,".trend-balance-peak":peak,".trend-balance-motion":arrow,".trend-balance-delta":delta,strong,small};
  track.style={setProperty(key,value){this[key]=value;}};
  const savedDocument=global.document,savedWindow=global.window;
  global.document={hidden:true};global.window={matchMedia:()=>({matches:false})};
  const scope=new AbortController();let requests=0;
  try{
    const portfolio=createPortfolio({store,trendBalance:button,listeners:{signal:scope.signal},loadStoredQuotes:()=>requests++});
    store.storedStatus="ok";store.portfolioDay={return:.0057,date:"2026-12-17",history_key:"portfolio",total:14};
    portfolio.paintTrendBalance();assert.match(strong.textContent,/0,57/);assert.equal(small.textContent,"14 Positionen");
    store.portfolioDay.return=.0042;portfolio.paintTrendBalance();assert.match(strong.textContent,/0,42/);
    assert.equal(button.dataset.direction,"up");assert.equal(button.dataset.movement,"down");assert.match(button.title,/Letzte Änderung:.*gefallen/);assert.match(button.title,/Dynamische Skala/);
    assert.equal(requests,0);
    store.storedStatus="error";portfolio.paintTrendBalance();assert.equal(strong.textContent,"—");assert.equal(button.dataset.movement,"none");
  }finally{scope.abort();global.document=savedDocument;global.window=savedWindow;}
});

test("Euro first, stable preference, live amounts, no unit switch for watched instruments",t=>{
  const savedDocument=global.document,savedWindow=global.window;
  t.after(()=>{global.document=savedDocument;global.window=savedWindow;});
  const prefs=new Map();
  global.window={localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)},matchMedia:()=>({matches:false})};
  class Element extends E{
    append(...args){super.append(...args.map(x=>typeof x==="string"?Object.assign(new E(),{text:x}):x));}
  }
  global.document={createElement(tag){
    const node=new Element(tag);
    node.map={small:new E(),b:new E()};
    node.style={setProperty(k,v){this[k]=v;}};
    return node;
  }};
  const store=createStore(),panel=new E(),root=new E(),plot=new E(),chooser=new E(),unit=new E();
  const totals=new E(),loss=new E(),gain=new E();
  totals.map={'[data-total="loss"]':loss,'[data-total="gain"]':gain};
  const sums=()=>[loss.textContent,gain.textContent];
  const controls=["eur","points"].map(u=>{const el=new E();el.dataset.contributionUnit=u;return el;});
  chooser.querySelectorAll=()=>controls;
  root.map={"[data-depot-contributions]":panel};
  panel.map={".contributions-plot":plot,".contributions-detail":new E(),"h2":new E(),
    ".contributions-heading span":unit,".contributions-switch":chooser,".contributions-totals":totals};
  store.storedStatus="ok";
  store.registeredAssets.set("W",{isin:"W",tracking:"watch",name:"Watched"});
  const a={daily_return:.03,weight:1,contribution:.03,daily_eur:1234.56};
  store.portfolioDay={euro_available:true,total:3,covered:2,positions:{A:a,B:{contribution:null},C:{contribution:0,daily_eur:0}},watch_returns:{W:.01}};
  const mount=()=>createContributions({store,root,scope:new AbortController()});
  let view=mount();
  const render=()=>view.paintContributions(store.displayNames);
  const amount=(index=0)=>plot.children[index].querySelector("small").textContent;
  render();
  assert.equal(unit.textContent,"2/3 bewertet");
  assert.equal(controls[0].getAttribute("aria-pressed"),"true");
  assert.equal(amount(),"+1.234,56 €");
  assert.equal(amount(1),"—");
  assert.equal(amount(2),"0,00 €");
  assert.equal(totals.hidden,false);
  assert.deepEqual(sums(),["0,00 €","+1.234,56 €"]);
  assert.match(plot.children[0].title,/3,000 Pp/);
  const share=plot.children[0].style["--contribution-share"];
  controls[1].events.click();
  assert.equal(amount(),"+3,000");
  assert.deepEqual(sums(),["0,000 Pp.","+3,000 Pp."]);
  assert.equal(plot.children[0].style["--contribution-share"],share);
  assert.match(plot.children[0].title,/1.234,56 €/);
  view=mount();render();
  assert.equal(controls[1].getAttribute("aria-pressed"),"true");
  assert.equal(amount(),"+3,000");
  controls[0].events.click();
  window.MosaRollingNumber={number(el,value,old){assert.equal(old,"+1.234,56");assert.equal(value,"+1.234,57");el.textContent=value;}};
  a.daily_eur=1234.57;render();
  assert.equal(amount(),"+1.234,57 €");
  assert.deepEqual(sums(),["0,00 €","+1.234,57 €"]);
  a.daily_eur=-3;a.estimated=true;a.contribution=-.02;render();
  assert.equal(amount(),"≈ -3,00 €");
  assert.deepEqual(sums(),["≈ -3,00 €","0,00 €"]);
  assert.equal(plot.children[0].dataset.direction,"down");
  assert.match(plot.children[0].title,/geschätzt/);
  store.watchFilter="watch";render();
  assert.equal(totals.hidden,true);
  assert.equal(chooser.hidden,true);assert.match(amount(),/%/);assert.doesNotMatch(amount(),/€/);
  store.watchFilter="depot";render();
  assert.equal(totals.hidden,false);
  assert.equal(chooser.hidden,false);assert.equal(amount(),"≈ -3,00 €");
  store.portfolioDay.euro_available=false;delete a.daily_eur;render();
  assert.equal(chooser.hidden,true);assert.equal(amount(),"-2,000");
  assert.deepEqual(sums(),["≈ -2,000 Pp.","0,000 Pp."]);

  delete window.MosaRollingNumber;
  store.portfolioDay={euro_available:true,total:5,covered:4,positions:{
    A:{daily_eur:-1.25,contribution:-.004},B:{daily_eur:.1,contribution:.000004},
    C:{daily_eur:-.07,contribution:-.001,estimated:true},D:{daily_eur:.2,contribution:.000004},
    E:{daily_eur:null,contribution:null}
  }};
  render();
  assert.deepEqual(sums(),["≈ -1,32 €","+0,30 €"]);
  controls[1].events.click();
  assert.deepEqual(sums(),["≈ -0,500 Pp.","+0,001 Pp."]);
  store.portfolioDay={total:1,covered:0,positions:{A:{contribution:null}}};render();
  assert.deepEqual(sums(),["—","—"]);
  store.portfolioDay={total:1,covered:1,positions:{A:{contribution:0}}};render();
  assert.deepEqual(sums(),["0,000 Pp.","0,000 Pp."]);
  store.portfolioDay=null;render();
  assert.equal(totals.hidden,true);
});

test("Contribution scaling follows the displayed set and skips identical writes", t => {
  const store = createStore(), plot = new E(), root = new E(), panel = new E();
  store.storedStatus = "ok";
  const isin = "DE0007030009";
  applySnapshot(store, {
    items: [],
    registered: [{isin, tracking:"watch", name:"Beta"}],
    portfolio_day: {positions:{A:{contribution: 0.03}}, watch_returns:{[isin]: -0.02}}
  });
  root.map = {"[data-depot-contributions]":panel};
  panel.map = {".contributions-plot":plot, ".contributions-detail":new E(),
    "h2":new E(), ".contributions-heading span":new E()};
  global.window = {};
  global.document = {createElement(tag) {
    const button = new E(tag);
    button.map = {small:new E(), b:new E()};
    button.style = {setProperty(key, value) { this[key] = value; }};
    return button;
  }};
  t.after(() => { delete global.document; delete global.window; });
  const view = createContributions({store, root, scope:new AbortController()});
  const names = new Map([["A","Alpha"],[isin,"Beta"]]);
  view.paintContributions(names);
  const unit=panel.map[".contributions-heading span"];
  Object.assign(store.portfolioDay,{total:2,covered:1,positions:{
    A:{contribution:0.03,daily_return:0.03,weight:1},
    B:{contribution:null,daily_return:null,weight:null}
  }});
  view.paintContributions(names);
  assert.equal(unit.textContent,"1/2 bewertet · in Prozentpunkten");
  assert.match(plot.firstElementChild.title,/Gewicht 100\s%/);
  assert.equal(plot.children[1].querySelector("small").textContent,"—");
  store.portfolioDay.covered=2;
  store.portfolioDay.positions.A={contribution:0.0075,daily_return:0.03,weight:0.25};
  store.portfolioDay.positions.B={contribution:0,daily_return:0,weight:0.75};
  view.paintContributions(names);
  assert.equal(unit.textContent,"in Prozentpunkten");
  assert.match(plot.firstElementChild.getAttribute("aria-label"),/Gewicht 25\s%/);
  assert.equal(plot.children[1].dataset.direction,"flat");
  assert.equal(plot.children[1].querySelector("small").textContent,"0,000");
  store.portfolioDay.positions={A:{contribution:0.03,daily_return:0.03,weight:1}};
  store.portfolioDay.covered=1;
  view.paintContributions(names);
  assert.equal(unit.textContent,"1/2 bewertet · in Prozentpunkten");
  const label = plot.firstElementChild.querySelector("b");
  assert.equal(plot.firstElementChild.style["--contribution-share"], "0.75");
  const writes = label.textWrites;
  view.paintContributions(names);
  assert.equal(label.textWrites, writes);
  const number=plot.firstElementChild.querySelector("small");
  assert.equal(number.firstElementChild,null);
  window.MosaRollingNumber={number(parent,value){parent.textContent=value;}};
  const change=value=>{
    store.portfolioDay.positions.A.contribution=value;
    view.paintContributions(names);
  };
  change(0.0300001);
  assert.equal(number.firstElementChild,null);
  change(-0.02);
  const lens=number.firstElementChild;
  assert.equal(lens.dataset.pointLens,"");
  assert.equal(lens.textContent,"-2,000");
  change(-0.0200001);
  assert.equal(number.firstElementChild,lens);
  lens.events.animationend({target:lens,animationName:"market-lens-close"});
  assert.equal(lens.dataset.pointLens,undefined);
  change(null);
  change(0.01);
  assert.equal(number.firstElementChild,null);
  window.matchMedia=()=>({matches:true});
  change(0.02);
  assert.equal(number.firstElementChild,null);
  store.watchFilter = "watch";
  view.paintContributions(names);
  assert.equal(plot.firstElementChild.style["--contribution-share"], "-1");
  assert.equal(panel.map.h2.textContent, "Beobachtet heute");
  assert.equal(unit.textContent,"in Prozent");
  assert.equal(unit.title,"");
  assert.doesNotMatch(plot.firstElementChild.title,/Gewicht/);
});

test("Chart requests are shared within a snapshot and renewed for new observations", async t => {
  const scope = new AbortController();
  const calls = [];
  let paints = 0;
  t.mock.method(global, "fetch", async url => {
    calls.push(url);
    return {ok:true, json:async () => ({isin:"A", ranges:{day:{count:2}}})};
  });
  const reader = createChartReader(scope.signal, () => { paints++; });
  const quote = {price:"12", market_at:"2026-12-11T12:00:00Z"};
  const pending = reader.select("A", quote);
  reader.select(null);
  assert.equal(reader.select("A", quote), pending);
  await new Promise(setImmediate);
  assert.equal(pending.ranges.day.count, 2);
  assert.equal(paints, 1);
  reader.select(null);
  assert.equal(reader.select("A", quote), pending);
  assert.equal(calls.length, 1);
  reader.select("A", {...quote, market_at:"2026-12-11T12:01:00Z"});
  scope.abort();
  await new Promise(setImmediate);
  assert.equal(calls.length, 2);
  assert.equal(paints, 1, "Late results cannot paint a disposed view");
});

test("Quarter reuse requires a complete batch and never hides a failed or newly active asset", () => {
  const store=createStore();
  const { applyRatings }=createVolume({store});
  const a="DE0000000001", b="DE0000000002";
  const stamp="f".repeat(64);
  const rating={level:"normal",days:5,percent:92,until:"12:15",venues:["XETR"]};
  applySnapshot(store,{items:[],registered:[a,b].map(isin=>({isin,name:isin,has_session_volume:true}))});
  const items={[a]:{rating},[b]:{error:true}};
  assert.deepEqual(applyRatings({status:"partial",items,errors:1}),{ok:false,errors:1});
  assert.equal(store.ratings.get(a).rating,rating);
  assert.equal(store.volumeStamp,null);
  items[b]={rating:{...rating,venues:null}};
  assert.equal(applyRatings({status:"ok",items,stamp,errors:0}).ok,false);
  items[b]={rating:null};
  assert.equal(applyRatings({status:"ok",items,stamp,errors:0}).ok,true);
  assert.equal(store.volumeStamp,stamp);
  assert.equal(applyRatings({status:"unchanged",stamp,errors:0}).ok,true);
  assert.equal(applyRatings({status:"unchanged",stamp:"e".repeat(64),errors:0}).errors,2);
  assert.equal(store.volumeStamp,null);
});

test("Intraday charts preserve endpoints, isolate outages and keep a 30-minute interval", () => {
  const {daySegments,courseTrend}=require("../assets/js/isin/cells");
  const history=[[0,10],[1800,8],[3601,11],[5402,9]];
  assert.deepEqual(daySegments(history,["a","b","c","d"]),[["a","b"],["c"],["d"]]);
  assert.equal(courseTrend({history}),-1);
  assert.deepEqual(daySegments([],[]),[]);
});

test("Observations use unweighted daily returns and preserve zero and missing values", () => {
  const { dailyReturn } = require("../assets/js/isin/store");
  const store = createStore();
  store.storedStatus = "ok";
  store.portfolioDay = {
    positions: { A: { daily_return: -0.02, contribution: -0.001 } },
    watch_returns: { B: 0.03, C: 0, D: null }
  };
  assert.deepEqual(["A","B","C","D","E"].map(id => dailyReturn(store,id)), [-0.02,0.03,0,null,null]);
  store.storedStatus = "error";
  assert.equal(dailyReturn(store,"A"), null);
});

test("Daily pieces survive a missing comparison and a partial ratio states its scope", () => {
  const {volumeSummary}=require("../assets/js/isin/volume");
  const item={pieces:300,markets:["XETR","XFRA"],rating:null};
  assert.equal(volumeSummary(item).label,"Ohne Vergleich");
  assert.equal(volumeSummary({...item,pieces:0}).label,"Kein Umsatz");
  const part=volumeSummary({...item,rating:{venues:["XETR"],until:"09:30",percent:150,days:2,current:150,mean:100}});
  assert.equal(part.label,"150 % bis 09:30");
  assert.equal(part.scope,"Teil 1/2 Plätze · 2 Tage");
  assert.match(part.hint,/09:30 Uhr · XETR · 150 Stk/);
});

test("Venue coverage uses reported totals, separate from the comparison cutoff", () => {
  const {volumeSummary}=require("../assets/js/isin/volume");
  const r={venues:["XFRA"],days:1,percent:120,current:60,mean:50,until:"09:30"};
  const s=volumeSummary({pieces:500,coveredPieces:200,markets:["XGAT","XFRA"],rating:r,delayed:true,
    newer:{XGAT:{...r,venues:["XGAT"],days:4,until:"10:00",percent:80}}});
  assert.match(s.coverage,/200 von 500/);
  assert.match(s.hint,/60 Stk\. gegenüber Ø 50 Stk/);
  assert.match(s.hint,/mindestens 30 Minuten/);
  assert.equal(s.newer[0],"XGAT bis 10:00 · 80 % des Ø · 4 Tage");
});

test("Expanded volume comparison shows the core message and keeps audit data in the tooltip", () => {
  const {paintComparison}=require("../assets/js/isin/volume");
  const item={pieces:2300,coveredPieces:2300,markets:["XETA","XGAT"],rating:{level:"high",percent:1016,until:"10:15",
    current:2032,mean:200,venues:["XETA","XGAT"],days:6}};
  const cell=new E();
  createVolume({store:{ratings:new Map([["A",item]])}}).paintVolumeCell(cell,"A");
  assert.equal(cell.textContent,"2.300 Stk.");
  assert.match(cell.title,/Erhöht.*10:15/);
  const detail={append(...nodes){this.textContent+=nodes.map(n=>typeof n==="string"?n:"\n").join("")}};
  const old=global.document;
  try {
    global.document={createElement:tag=>new E(tag)};
    paintComparison(detail,item);
    assert.equal(detail.textContent,"Erhöht · 1.016 % · Ø\n2.032 / Ø 200 Stk.");
    assert.match(detail.title,/10:15 Uhr/);
    assert.match(detail.title,/6 Handelstagen/);
    paintComparison(detail,{...item,markets:["XETA","XGAT","XFRA"]});
    assert.match(detail.textContent,/Stk\.\nTeilvergleich 2\/3 Plätze$/);
    assert.doesNotMatch(detail.textContent,/bis 10:15/);
    paintComparison(detail,{...item,delayed:true});
    assert.equal(detail.textContent,"Ohne Vergleich · Stand mindestens 30 Minuten alt");
  } finally { global.document=old; }
});

test("Group volume uses summed pieces with inclusive 80–120 percent and sufficient coverage", () => {
  const {groupVerdict}=require("../assets/js/isin/volume");
  const g={total:4,count:2,mean:1000,reported:2000,covered:1600,current:800};
  for (const [current,key] of [[799,"low"],[800,"normal"],[1200,"normal"],[1201,"high"]])
    assert.equal(groupVerdict({...g,current}).level,key);
  assert.equal(groupVerdict({...g,reported:51452974,dayOnly:51450974}).level,"normal");
  assert.equal(groupVerdict({...g,reported:51452974,dayOnly:51450974,covered:1599}),null);
  assert.equal(groupVerdict({...g,dayOnly:2000,covered:0}),null);
  assert.equal(groupVerdict({...g,delayed:true}).level,"normal");
  for (const change of [{mean:0},{count:1},{covered:1599},{expired:true}]) assert.equal(groupVerdict({...g,...change}),null);
  const store=createStore();
  const {applyRatings}=createVolume({store});
  const stamp="f".repeat(64);
  applyRatings({group:g,items:{},errors:0,status:"ok",stamp});
  applyRatings({status:"unchanged",errors:0,stamp});
  assert.equal(store.volumeGroup,g);
  applyRatings({status:"error",errors:1});
  assert.equal(store.volumeGroup,null);
});

test("Volume arcs use common-cutoff membership, including empty and unknown bands",()=>{
  const {volumeSlices}=require("../assets/js/isin/volume");
  const names=new Map([["a","Beta"],["b","Alpha"],["c","Gamma"],["d","Delta"]]);
  const s=volumeSlices({levels:{a:"high",b:"high",c:"low",d:"unknown"},total:4,count:3,
    counts:{high:2,normal:0,low:1}},names);
  assert.deepEqual(s.map(x=>[x.start,x.length]),[[0,50],[50,0],[50,25],[75,25]]);
  assert.deepEqual(s[0].members,["Alpha","Beta"]);
  assert.deepEqual(s[3].members,["Delta"]);
});

test("Pressure is a separate estimate, sorted by buy share, with explicit missing data",()=>{
  const {paintPressure,pressureShare}=require("../assets/js/isin/volume");
  const cell=new E();
  for(const [level,buy,label] of [["sell_strong",20,"↓ 80 %"],["sell",40,"↘ 60 %"],["balanced",50,"→ 50 % Kauf"],["buy",55,"↗ 55 %"],["buy_strong",70,"↑ 70 %"]]){
    const item={rating:{until:"10:15",venues:["XETR"],current:200,pressure:{level,buy,sell:100-buy,count:5,covered:50,ticks:100}}};
    paintPressure(cell,item);
    assert.equal(cell.textContent,label);
    assert.equal(pressureShare(item),buy/100);
    paintPressure(cell,item,true);
    assert.equal(cell.textContent,level==="balanced"?"Ausgeglichen":Math.max(buy,100-buy)+" % "+(buy>50?"Kauf":"Verkauf"));
    assert.ok(cell.textContent.length<30);
    assert.match(cell.title,/10:15 Uhr · XETR · Preisfolge/);
    paintPressure(cell,{rating:{until:"10:15"}},true);
    assert.equal(cell.textContent,"Nicht bestimmbar");
    assert.equal(cell.title,"Bis 10:15 Uhr nicht bestimmbar");
    item.rating.pressure.count=4;
    assert.equal(pressureShare(item),null);
    paintPressure(cell,item);
    assert.equal(cell.textContent,"—");
  }
});

test("Venue pressure is labelled, sortable and never uses the full-market denominator",()=>{
  const {paintPressure,pressureShare}=require("../assets/js/isin/volume");
  const cell=new E();
  const v={level:"buy_strong",mic:"XGAT",total:19919,buy:12000,sell:5000,count:7,ticks:9000,covered:85.3,unknown:2919};
  const item={rating:{pressure:null,venuePressure:v,venues:["XFRA","XGAT"],current:37492,until:"11:45",
    pressureVenues:{XGAT:v,XFRA:{reason:"snapshot",total:17573,unknown:17573}}}};
  paintPressure(cell,item);
  assert.equal(cell.textContent,"↑ 71 % ◌ Tradegate");
  assert.match(cell.title,/Frankfurt .*nur Tagesstand/);
  assert.match(cell.title,/Offen 2.919 Stk/);
  assert.equal(pressureShare(item),12/17);
  item.rating.venuePressure=null;
  paintPressure(cell,item);
  assert.equal(cell.textContent,"—");
  assert.match(cell.title,/Tradegate/);
});

test("New venue pressure has an independent timestamp, delay flag, coverage and sort value",()=>{
  const {paintPressure,pressureShare}=require("../assets/js/isin/volume");
  const p={mic:"XGAT",buy:80,sell:20,covered:50,count:6,level:"buy_strong",ticks:100};
  const item={rating:{until:"11:45",current:2000,venues:["XFRA","XGAT"]},delayed:true,
    pressureView:{until:"12:15",delayed:false,venuePressure:p,venues:["XGAT"]},
    recentFlows:{XGAT:{...p,until:"12:15",total:200,unknown:100}}};
  const cell=new E();
  paintPressure(cell,item,true);
  assert.equal(cell.textContent,"80 % Kauf · Tradegate");
  item.pressureView.delayed=true;
  paintPressure(cell,item,true);
  assert.equal(cell.textContent,"80 % Kauf ⏱ · Tradegate");
  item.pressureView.delayed=false;
  paintPressure(cell,item,true);
  assert.match(cell.title,/Tradegate \(XGAT\) bis 12:15/);
  assert.equal(pressureShare(item),0.8);
  assert.equal(item.rating.until,"11:45");
  item.rating=null;
  assert.equal(pressureShare(item),0.8);
  item.recentFlows.XGAT.total=201;
  assert.equal(pressureShare(item),null);
});

const { impulse, paintImpulse, lines }=require("../assets/js/isin/impulse");
const endImpulse=Date.parse("2026-12-15T14:35:00Z");
function sampleImpulse(price,seconds=0) {
  const end=endImpulse+seconds*1000;
  const quote={market_at:new Date(end).toISOString(),price,
    history:[[end/1000-3600,96],[end/1000-1800,102],[end/1000-900,98],[end/1000-315,100],[end/1000,price]]};
  return impulse(quote,end);
}
test("Impulse uses actual Berlin timestamps, nearest prices and symmetric grades",()=>{
  for (const [move,expected] of [[0,0],[.299,0],[.3,1],[.5,2],[1,3],[2,4]])
    for (const sign of [-1,1]) assert.equal(sampleImpulse(100+sign*move).grade,expected);
  const x=sampleImpulse(101);
  assert.deepEqual(x.values.map(v=>Math.sign(v.ratio)),[1,1,-1,1]);
  assert.match(lines(x,true),/15:29:45 – 15:35:00/);
});
test("Impulse does not bridge overnight, stale, future or missing short intervals",()=>{
  const q={market_at:new Date(endImpulse).toISOString(),price:105,history:[[endImpulse/1000-900,100]]};
  assert.equal(impulse(q,endImpulse).strength,null);
  assert.ok(impulse(q,endImpulse).values[1]);
  q.history.push([endImpulse/1000-300,100]);
  for(const now of [endImpulse-1000,endImpulse+480000])assert.equal(impulse(q,now).strength,null);
  const midnight=Date.parse("2026-12-15T23:02:00Z");
  assert.equal(impulse({...q,market_at:new Date(midnight).toISOString(),history:[[midnight/1000-300,100]]},midnight).strength,null);
});
test("Sixty-minute impulse reuses actual observations and updates only the detail display",()=>{
  const q={market_at:new Date(endImpulse).toISOString(),price:105,history:[
    [endImpulse/1000-3751,90],[endImpulse/1000-3730,100],[endImpulse/1000-3470,102],
    [endImpulse/1000-300,105]]};
  const cell={dataset:{},setAttribute(){}},detail={};
  const data=impulse(q,endImpulse);
  assert.equal(data.values.length,4);
  assert.equal(data.values[3].time,endImpulse/1000-3470);
  assert.ok(Math.abs(data.values[3].ratio-(105/102-1))<1e-12);
  paintImpulse(cell,data,detail);
  assert.equal(cell.textContent,"→");
  assert.doesNotMatch(cell.title,/60 Min\./);
  assert.match(detail.textContent,/60 Min\.  \+/);
  const old=cell.title;
  q.history=q.history.filter(([t])=>t!==endImpulse/1000-3470&&t!==endImpulse/1000-3730);
  paintImpulse(cell,impulse(q,endImpulse),detail);
  assert.equal(cell.title,old);
  assert.match(detail.textContent,/60 Min\.  —/);
  const midnight=Date.parse("2026-12-15T23:30:00Z");
  assert.equal(impulse({...q,market_at:new Date(midnight).toISOString(),history:[[midnight/1000-3600,100]]},midnight).values[3],null);
  assert.deepEqual(impulse(null).values,[null,null,null,null]);
});
test("Impulse highlights a new signal only once, then clears on expiry",()=>{
  const cell={dataset:{},setAttribute(){},animate(){calls++;}};
  let calls=0;
  const doc=global.document,win=global.window;
  try {
    global.document={hidden:false};global.window={matchMedia:()=>({matches:false})};
    paintImpulse(cell,sampleImpulse(100));
    paintImpulse(cell,sampleImpulse(99,300));
    assert.match(cell.textContent,/↓↓/);
    paintImpulse(cell,sampleImpulse(99,300));
    paintImpulse(cell,sampleImpulse(99,600));
    assert.equal(calls,1);
    paintImpulse(cell,sampleImpulse(102,900));
    assert.equal(calls,2);
    paintImpulse(cell,impulse(null));
    assert.equal(cell.textContent,"—");
  } finally {global.document=doc;global.window=win;}
});

test("Volume labels stay unique across bands and retain complete names",()=>{
  const {volumeSlices}=require("../assets/js/isin/volume");
  const names=new Map([["DE0007030009","Rheinmetall"],["b","Alpha Solar"],["c","Alpha Wind"]]);
  const group={levels:{DE0007030009:"low",b:"high",c:"normal",d:"unknown"},
    total:4,count:3,counts:{low:1,normal:1,high:1}};
  const slices=volumeSlices(group,names);
  assert.deepEqual(slices[2].aliases,["RHM"]);
  assert.deepEqual(slices[2].members,["Rheinmetall"]);
  assert.equal(new Set(slices.flatMap(s=>s.aliases)).size,4);
  assert.deepEqual(slices[3].members,["d"]);
  const changed=volumeSlices({...group,levels:{...group.levels,b:"normal",c:"high"}},names);
  assert.deepEqual(changed[1].aliases,slices[0].aliases);
});

test("Volume labels move up on their own side only when the upper slot is empty",()=>{
  const {volumeSlices}=require("../assets/js/isin/volume");
  const places=(high,normal,low,unknown)=>volumeSlices({
    total:high+normal+low+unknown,count:high+normal+low,counts:{high,normal,low}
  },new Map()).filter(s=>s.count).map(s=>s.slot);
  assert.deepEqual(places(5,2,7,0),[0,1,3]);
  assert.deepEqual(places(0,2,7,0),[0,3]);
  assert.deepEqual(places(0,2,7,1),[0,2,3]);
  assert.deepEqual(places(1,8,7,1),[0,1,2,3]);
});

test("The ring rotates as one: all connectors point outward to the correct unchanged sector",()=>{
  const {volumeSlices,layoutVolumeRing}=require("../assets/js/isin/volume");
  const marker=[{x:151,y:-140},{x:151,y:39},{x:-151,y:39},{x:-151,y:-140}];
  const turn=v=>(v%100+100)%100;
  const make=([high,normal,low,unknown])=>volumeSlices({
    total:high+normal+low+unknown,count:high+normal+low,counts:{high,normal,low}
  },new Map());
  const check=(slices,layout)=>{
    assert.equal(layout.leaders.length,slices.length);
    assert.equal(layout.count,layout.leaders.filter(Boolean).length);
    for(const [i,p] of layout.leaders.entries()){
      if(!p)continue;
      const s=slices[i],relative=turn(p.angle-s.start-layout.rotation);
      assert.ok(relative>0 && relative<s.length,"leader must originate inside its own sector");
      assert.ok(p.start.x*(p.bend.x-p.start.x)+p.start.y*(p.bend.y-p.start.y)>=0,"leader must not enter the ring");
      assert.equal(Math.sign(p.end.x),s.slot<2?1:-1);
    }
    const selected=layout.leaders.filter(Boolean);
    const cross=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
    for(const [i,a] of selected.entries()) for(const b of selected.slice(i+1))
      for(const [p,q] of [[a.start,a.bend],[a.bend,a.end]]) for(const [r,s] of [[b.start,b.bend],[b.bend,b.end]])
        assert.ok(!(cross(p,q,r)*cross(p,q,s)<-1e-8 && cross(r,s,p)*cross(r,s,q)<-1e-8),"leaders must not cross");
  };
  const slices=make([5,2,7,0]),before=JSON.stringify(slices);
  const a=layoutVolumeRing(slices,slices.map(s=>marker[s.slot]));
  assert.equal(a.count,3);
  assert.notEqual(a.rotation,0);
  assert.equal(JSON.stringify(slices),before);
  check(slices,a);
  // All 680 distributions of 14 titles, including empty and dominant sectors.
  for(let h=0;h<=14;h++)for(let n=0;n<=14-h;n++)for(let l=0;l<=14-h-n;l++){
    const s=make([h,n,l,14-h-n-l]);
    const layout=layoutVolumeRing(s,s.map(q=>marker[q.slot]),a.rotation);
    check(s,layout);
    assert.ok(layout.count>=Math.min(2,s.filter(q=>q.count).length));
  }
  const compact=marker.map(p=>({x:p.x,y:p.y/2}));
  const narrow=layoutVolumeRing(slices,slices.map(s=>compact[s.slot]),a.rotation);
  check(slices,narrow);
  assert.equal(narrow.count,3);
});

test("SVG ring rotates as a group without truncating any dash at 12 o'clock and only shows non-neutral arrows",t=>{
  const {paintVolumeGroup}=require("../assets/js/isin/volume");
  const {E}=require("./fixtures/isin_dom.cjs");
  const dots=[{left:275.5,top:130},{left:275.5,top:219.5},{left:124.5,top:130},{left:124.5,top:130}];
  let dot=0;
  const node=(tag,className,text="")=>{
    const el=new E(tag);
    el.className=className;
    el.textContent=text;
    el.before=child=>el.parentNode.insertBefore(child,el);
    el.removeAttribute=name=>delete el.attributes[name];
    el.style={setProperty(){}};
    el.classList={toggle(){}};
    if(className==="volume-ring"){
      el.clientWidth=100;
      el.getBoundingClientRect=()=>({left:150,top:150,width:100,height:100});
    }
    if(tag==="i"){
      const p=dots[dot++];
      el.getBoundingClientRect=()=>({...p,width:0,height:0});
    }
    return el;
  };
  const doc=global.document,observer=global.ResizeObserver;
  global.ResizeObserver=class {observe(){}};
  global.document={createElementNS:(_,tag)=>node(tag)};
  t.after(()=>{global.document=doc;global.ResizeObserver=observer;});
  const body=node("div"),note=node("p");
  const levels=Object.fromEntries(Array.from({length:14},(_,i)=>[String(i),i<5?"high":i<7?"normal":"low"]));
  paintVolumeGroup(body,note,node,{total:14,known:14,reported:100,
    distribution:{total:14,count:14,counts:{high:5,normal:2,low:7},levels}}, "ok",new Map(),
    new Map([["0",{arrow:"→",label:"Neutral"}],["1",{arrow:"↑",label:"Steigend"}],["2",{arrow:"↓",label:"Fallend"}]]));
  const distribution=body.firstElementChild.children[1];
  const high=distribution.children.find(c=>c.className==="volume-key").children[0];
  const titles=high.children.find(c=>c.className==="volume-aliases").children;
  const byTrend=arrow=>titles.find(title=>title.dataset.trend===arrow);
  assert.equal(byTrend("→").children.length,1);
  assert.equal(byTrend("↑").children[1].textContent,"↑");
  assert.equal(byTrend("↓").children[1].textContent,"↓");
  assert.equal(byTrend("—").children[1].textContent,"—");
  assert.match(high.getAttribute("aria-label"),/Neutral/);
  high.events.pointerenter({pointerType:"mouse"});
  const tip=distribution.children.find(c=>c.className==="volume-members");
  assert.doesNotMatch(tip.textContent,/→/);
  assert.match(tip.textContent,/↑/);
  assert.match(tip.textContent,/↓/);
  const chart=distribution.children.find(c=>c.className==="volume-ring").children[0];
  const arcGroup=chart.children[0];
  assert.equal(arcGroup.tagName,"g");
  assert.notEqual(arcGroup.attributes.transform,"rotate(0 20 20)");
  let start=0;
  for(const [i,count] of [5,2,7,0].entries()){
    const arc=arcGroup.children[i];
    assert.equal(arc.style.strokeDashoffset,String(-start));
    assert.equal(arc.style.strokeDasharray,count/14*100+" 100");
    start+=count/14*100;
  }
});

test("Ring and list share individual ratings, aggregate and cache retain their own cutoff",()=>{
  const {volumeSlices,currentRating}=require("../assets/js/isin/volume");
  const store=createStore();
  const ids=["A","B","C","D","E","F"];
  for(const id of ids)store.registeredAssets.set(id,{has_session_volume:true});
  const {applyRatings,paintVolumeCell}=createVolume({store});
  const base={pieces:200,coveredPieces:100,markets:["X","Y"],delayed:false,
    rating:{current:150,mean:100,until:"17:30",percent:150,days:3,venues:["X"],level:"high"}};
  const items={A:base,B:{...base,delayed:true},C:{...base,coveredPieces:99},
    D:{...base,rating:{...base.rating,days:2}},E:{...base,rating:null},F:{...base,rating:{...base.rating,level:"low",percent:55}}};
  const group={until:"16:45",total:6,count:6,expired:true,levels:Object.fromEntries(ids.map(id=>[id,"normal"])),counts:{normal:6}};
  const stamp="a".repeat(64);
  assert.ok(applyRatings({items,group,stamp,status:"ok",errors:0}).ok);
  for(const batch of [null,{status:"unchanged",stamp,errors:0}]){
    if(batch)applyRatings(batch);
    assert.equal(store.volumeGroup.until,"16:45");
    assert.equal(store.volumeGroup.count,6);
    const dist=store.volumeGroup.distribution;
    assert.equal(dist.median.percent,"102,5 %");
    assert.equal(dist.range,"17:30");
    assert.deepEqual(volumeSlices(dist,new Map()).map(s=>s.count),[1,0,1,4]);
    for(const id of ids){
      const cell=new E();
      paintVolumeCell(cell,id);
      assert.equal(cell.dataset.volumeLevel,dist.levels[id]);
      assert.equal(currentRating(items[id])?.level??"unknown",dist.levels[id]);
    }
  }
});

test("History titles show numeric endpoints and keep missing values distinct from zero", t=>{
  const {paintHistory}=require("../assets/js/isin/cells");
  const {fmtPrice}=require("../assets/js/isin/format");
  const prior=global.document;
  t.after(()=>{global.document=prior;});
  global.document={createElementNS:(_,tag)=>new E(tag)};
  const cell=new E();
  paintHistory(cell,[[1700000000,0.1734],[1700000300,1.2]]);
  assert.match(cell.title,/0,1734 → 1,20$/);
  assert.equal(cell.firstElementChild.getAttribute("aria-label"),cell.title);
  for(const p of [null,undefined,NaN,Infinity,-1,"",false,"4x"])assert.equal(fmtPrice(p),"—");
  assert.equal(fmtPrice("1.2345"),"1,2345");
});

test("Coverage hint separates recent reported amounts from stale comparison and daily-only venues",()=>{
  const {groupCoverageHint}=require("../assets/js/isin/volume");
  const g={until:"16:45",reported:11000,dayOnly:10000,total:14,covered:1000,count:14,
    recentCoverage:{until:"18:00",covered:750,count:10,excludedPieces:{XOSL:250}}};
  assert.match(groupCoverageHint(g),/18:00 Uhr · 10 von 14 Titeln · 75\s%/);
  assert.match(groupCoverageHint(g),/750 von 1.000 .*\n.*Oslo \(XOSL\) 250 Stk./);
  assert.equal(groupCoverageHint({reported:0}),"");
});

test("Bid and ask sort numerically in both directions, missing quotes remain last",()=>{
  const {createFilters}=require("../assets/js/isin/filters");
  const button=new E("button");
  button.dataset.isinSort="3";
  new E("th").append(button);
  const root={querySelectorAll:s=>s==="[data-isin-sort]"?[button]:[]};
  const store={sortColumn:null};
  const {sortValue,compareSortValues}=createFilters({store,root,marketView:true,paint:()=>{}});
  button.events.click();
  const prices=[{}, {ask:"10"}, {bid:"2",ask:"2.3"}, {bid:"12",ask:"13"}, {bid:"2",ask:"2.1"}];
  const order=()=>prices.map((q,i)=>[i,sortValue([],q)]).sort((a,b)=>compareSortValues(a[1],b[1])).map(a=>a[0]);
  assert.deepEqual(order(),[4,2,3,1,0]);
  button.events.click();
  assert.deepEqual(order(),[3,2,4,1,0]);
});

test("Table and details use the server clock across local drift, expiry and future timestamps",()=>{
  const {marketNow}=require("../assets/js/isin/store");
  const {impulse}=require("../assets/js/isin/impulse");
  const {age}=require("../assets/js/isin/format");
  const store=createStore();
  applySnapshot(store,{items:[],as_of:"2026-12-15 17:10:11.123456Z"});
  const tick=store.marketClock.tick;
  const quote={market_at:"2026-12-15T17:10:03Z",price:"101",history:[[Date.parse("2026-12-15T17:05:11Z")/1000,100]]};
  assert.equal(marketNow(store,tick),Date.parse("2026-12-15T17:10:11.123Z"));
  assert.equal(impulse(quote,marketNow(store,tick)).grade,3);
  assert.equal(age(quote,marketNow(store,tick+60000)),"1 Min.");
  assert.equal(impulse(quote,marketNow(store,tick+471877)).reason,"Letzter Kurs zu alt");
  assert.equal(impulse({...quote,market_at:"2026-12-15T17:10:12Z"},marketNow(store,tick)).reason,"Kein gültiger Kurs");
});

test("Confirmed finals and dated venue references stay separate from the current verdict",()=>{
  const {groupCoverageHint,groupVerdict}=require("../assets/js/isin/volume");
  const g={until:"18:00",count:10,total:14,reported:1000,covered:700,current:700,mean:600,
    finals:{XOSL:250},venueReferences:[{mic:"XETA",until:"17:45",titles:2,current:180,mean:200}]};
  const text=groupCoverageHint(g);
  assert.match(text,/bestätigte Schlussmengen · Oslo \(XOSL\) 250 Stk/);
  assert.match(text,/Xetra \(XETA\) bis 17:45 · 2 Titel · 180 \/ Ø 200 Stk. · 90\s%/);
  assert.equal(groupVerdict(g),null);
});

test("Metadata is optional for 500 new instruments, including colliding labels", () => {
  const {instrumentInfo, venueInfo}=require("../assets/js/isin/marketMetadata");
  const {volumeAliases}=require("../assets/js/isin/volume");
  const names=new Map();
  for(let i=0;i<500;i++) names.set("ZZ"+String(i).padStart(10,"0"),"Beispiel Titel "+i);
  const levels=Object.fromEntries([...names.keys()].map(id=>[id,"normal"]));
  const result=volumeAliases(levels,names);
  assert.equal(result.size,500);
  assert.equal(new Set([...result.values()].map(s=>s.toUpperCase())).size,500);
  for(const [id,label] of result) {
    assert.equal(instrumentInfo(id),undefined);
    assert.ok(label.length<=8);
  }
  assert.deepEqual(venueInfo("ZZZZ"),{name:"ZZZZ"});
  assert.equal(venueInfo("XHKG").name,"Hongkong");
  assert.equal(venueInfo("XGRM").name,venueInfo("XGAT").name);
  assert.equal(instrumentInfo("DE0007030009").alias,"RHM");
  assert.equal(instrumentInfo("DE0007030009").reference,undefined);
});

test("Expanded owner stays first without changing the filter, ranks or tie order", () => {
  const {orderRows}=require("../assets/js/isin/table");
  const all=["A","B","C"].map((id,i)=>[id+":main",null,[],null,id,i]);
  const ids=result=>result.rows.map(row=>row[4]).join("");
  const first=orderRows(all,all.slice(),"C",null,new Map());
  assert.equal(ids(first),"CAB");
  const tied=orderRows(all,all.slice(),"C",()=>0,first.ranks);
  assert.equal(ids(orderRows(all,all.slice(),null,()=>0,tied.ranks)),"ABC");
  const desc=(a,b)=>b-a;
  const filtered=orderRows(all,all.slice(1),"A",desc,first.ranks);
  assert.equal(ids(filtered),"ACB");
  assert.equal(filtered.ranks.size,2);
  assert.equal(ids(orderRows(all,all.slice(1),null,desc,filtered.ranks)),"CB");
  assert.equal(ids(orderRows(all,[],"B",desc,filtered.ranks)),"B");
  assert.equal(ids(orderRows(all.slice(1),all.slice(1),"A",desc,filtered.ranks)),"CB");
  all[2][5]=.5;
  assert.equal(ids(orderRows(all,all.slice(),null,desc,tied.ranks)),"BCA");
});

test("Volume labels follow the same five-minute impulse by ISIN across sorts and refreshes",()=>{
  const {impulse,ringTrend}=require("../assets/js/isin/impulse");
  const {volumeSlices}=require("../assets/js/isin/volume");
  const now=Date.parse("2026-12-16T13:00:00Z");
  const trend=(price,time=now)=>ringTrend(impulse({price,market_at:new Date(now).toISOString(),
    history:[[now/1000-300,100]]},time));
  const map=new Map([["a",trend(99)],["b",trend(100.3)],["c",trend(100.2)],["d",trend(102,now+480000)]]);
  const group={levels:{a:"high",b:"high",c:"normal",d:"unknown"},counts:{high:2,normal:1,low:0},total:4,count:3};
  const arrows=()=>volumeSlices(group,new Map([["a","Zulu"],["b","Alpha"]]),map).flatMap(s=>s.trends.map(t=>t.arrow));
  assert.deepEqual(arrows(),["↑","↓","→","—"]);
  assert.match(map.get("b").label,/0,3/);
  map.set("a",trend(101));
  assert.deepEqual(arrows(),["↑","↑","→","—"]);
  assert.equal(ringTrend(impulse(null,now)).arrow,"—");
});

test("Volume notices stay italic below the figures across refreshes", t=>{
  const {paintVolumeGroup}=require("../assets/js/isin/volume");
  const {E}=require("./fixtures/isin_dom.cjs");
  const node=(tag,className,text="")=>{
    const el=new E(tag);
    el.className=className;
    el.textContent=text;
    el.before=child=>el.parentNode.insertBefore(child,el);
    el.removeAttribute=name=>delete el.attributes[name];
    el.style={setProperty(){}};
    el.classList={toggle(){}};
    return el;
  };
  const doc=global.document;
  const observer=global.ResizeObserver;
  global.ResizeObserver=class {observe(){}};
  t.after(()=>{global.ResizeObserver=observer;});
  t.after(()=>{global.document=doc;});
  global.document={createElementNS:(_,tag)=>node(tag)};
  const body=node("div"),note=node("p","","old");
  const draw=(g,status="ok")=>{
    paintVolumeGroup(body,note,node,g,status,new Map());
    assert.equal(note.hidden,true);
    assert.equal(note.textContent,"");
  };
  draw(null,"loading");
  assert.equal(body.firstElementChild.tagName,"em");
  draw({total:3,known:2,count:1,short:1,expired:true,until:"17:30"});
  const pairs=body.firstElementChild.firstElementChild.children[1];
  assert.equal(pairs.children.at(-1).tagName,"em");
  assert.equal(pairs.children.at(-1).textContent,"Stückzahlen für 2 Titel · Keine aktuellen Einzelvergleiche verfügbar");
  draw({total:3,known:3,count:0});
  assert.equal(pairs.children.at(-1).textContent,"Keine aktuellen Einzelvergleiche verfügbar");
  assert.doesNotMatch(body.textContent,/60 Min/);
});

test("Only current ring members determine the median, regardless of venue size and common cutoff",()=>{
  const {ringDistribution}=require("../assets/js/isin/volume");
  const item=(percent,until,pieces=100)=>({pieces,coveredPieces:pieces,delayed:false,
    rating:{percent,until,days:3,level:percent<80?"low":percent>120?"high":"normal"}});
  const ratings=new Map([["A",item(68,"20:00")],["B",item(80,"19:45")],
    ["C",item(900,"20:00",5000000)],["D",{...item(10,"18:45",10000000),delayed:true}],
    ["watch",item(123,"20:00")]]);
  const group={levels:{A:"unknown",B:"unknown",C:"unknown",D:"normal"},total:4,expired:true};
  const get=()=>ringDistribution(group,ratings);
  assert.equal(get().count,3);
  assert.equal(get().range,"19:45–20:00");
  assert.deepEqual(get().median,{percent:"80 %",level:"normal",label:"Normal"});
  ratings.set("B",item(120,"20:00"));
  assert.equal(get().median.level,"normal");
  ratings.delete("A");
  assert.equal(get().median.percent,"510 %");
  ratings.delete("C");
  assert.equal(get().median.percent,"120 %");
  ratings.delete("B");
  assert.equal(get().median,null);
  assert.equal(get().count,0);
});

test("Only active intraday venues set coverage; reasons match ring and detail",()=>{
  const {currentRating,comparisonIssue,ringDistribution,volumeSummary}=require("../assets/js/isin/volume");
  const item={pieces:30001000,intradayPieces:1000,dayOnly:30000000,markets:["DAILY","A","B"],
    quietMarkets:["A"],coveredPieces:500,delayed:false,
    rating:{current:500,mean:625,level:"normal",days:3,venues:["A"],percent:80,until:"20:15"}};
  assert.equal(currentRating(item),item.rating);
  assert.match(volumeSummary(item).coverage,/500 von 1.000.*30.000.000.*ohne neuen Umsatz/);
  const items=new Map([["a",item],["b",{...item,coveredPieces:499}],["c",{...item,delayed:true}],
    ["d",{...item,intradayPieces:0,closedMarkets:["A"]}],["e",{...item,intradayPieces:0}],
    ["f",{...item,rating:{...item.rating,days:2}}]]);
  const d=ringDistribution({total:6,levels:Object.fromEntries(items)},items);
  assert.equal(d.count,1);
  assert.equal(d.median.percent,"80 %");
  for(const [id,value] of items)if(id!=="a")assert.deepEqual(d.issues[comparisonIssue(value)],[id]);
});

test("Median uses unrounded ratios on both sides of a classification boundary",()=>{
  const {ringDistribution}=require("../assets/js/isin/volume");
  const items=new Map([["a",79.6],["b",80.2]].map(([id,p])=>[id,{pieces:1000,coveredPieces:1000,
    rating:{current:Math.round(p*10),historyTotal:3000,days:3,until:"20:15",percent:80,exactPercent:p,level:p<80?"low":"normal"}}]));
  const dist=ringDistribution({total:2,levels:{a:"unknown",b:"unknown"}},items);
  assert.equal(dist.median.percent,"79,9 %");
  assert.equal(dist.median.level,"low");
});

test("Venue volume time marker follows Berlin time and stays above the current bar",()=>{
  const {volumeTimeMarker}=require("../assets/js/isin/venueVolume");
  const now=Date.parse("2026-12-17T15:15:00Z");
  const date="2026-12-17";
  const bins={65:100,66:50};
  assert.deepEqual(volumeTimeMarker(now,date,7,22,bins,100),{x:195,y2:-2,slot:65,time:"16:15",actualTime:"16:15"});
  assert.deepEqual(volumeTimeMarker(now+15*60000,date,7,22,bins,100),{x:198,y2:13.5,slot:66,time:"16:30",actualTime:"16:30"});
  const empty=volumeTimeMarker(now+30*60000,date,7,22,bins,100);
  assert.deepEqual(empty,{x:201,y2:29,slot:67,time:"16:45",actualTime:"16:45"});
  assert.equal(volumeTimeMarker(now+60000,date,7,22,bins,100).x,195.2);
  assert.equal(volumeTimeMarker(now,date,9,17,bins,100).x,195);
  // A plotted endpoint is not a verified closing time.
  const endpoint=volumeTimeMarker(now,date,9,16,bins,100);
  assert.equal(endpoint.x,192);
  assert.equal(endpoint.time,"16:00");
  assert.equal(endpoint.actualTime,"16:15");
  const withoutToday={x:195,y2:29,slot:null,time:"16:15",actualTime:"16:15"};
  assert.deepEqual(volumeTimeMarker(now,"2026-12-16",7,22,bins,100),withoutToday);
  assert.deepEqual(volumeTimeMarker(now,null,7,22,undefined,100),withoutToday);
  assert.equal(volumeTimeMarker(now,date,17,17,bins,100),null);
  assert.equal(volumeTimeMarker(Date.parse("2026-07-17T14:15:00Z"),"2026-07-17",7,22,bins,100).x,195);
});

function volumeDetail(t){
  const {paintVenueVolume}=require("../assets/js/isin/venueVolume");
  const saved=global.document;
  class Node extends E {
    append(...items){super.append(...items.map(item=>typeof item==="string"?Object.assign(new E("text"),{text:item}):item));}
  }
  global.document={hidden:true,createElement:tag=>new Node(tag),createElementNS:(_,tag)=>new Node(tag)};
  const volume=new Node("dd"),facts=new Node("dl");
  const changes=node=>node.className==="volume-change"?[node]:node.children.flatMap(changes);
  let view;
  t.after(()=>{view?.dispose();global.document=saved;});
  return (now,before,total)=>{
    const day=(date,venues)=>venues && {session_date:date,venues,pieces:Object.values(venues).reduce((a,b)=>a+b,0)};
    const today=day("2026-12-18",now),prior=day("2026-12-17",before);
    if(total!==undefined)today.pieces=total;
    view=paintVenueVolume({daily_volume:today,sessions:[today,prior].filter(Boolean)},facts,volume,view);
    return changes(volume);
  };
}

test("Daily volume compares the two printed totals and matches each venue by MIC on refresh",t=>{
  const render=volumeDetail(t);
  const prior={XOSL:1375539,XFRA:104448,XGAT:1308696};
  const labels=render({XFRA:113565,XGAT:1601835,XOSL:2599213},prior);
  assert.deepEqual(labels.map(n=>n.textContent),["+54,72 %","+8,73 %","+22,40 %","+88,96 %"]);
  assert.equal(labels[0].parentNode.tagName,"strong");
  assert.match(labels[0].title,/17\.12\.2026 \(2\.788\.683 Stk\.\)/);
  assert.match(labels[1].parentNode.textContent,/113\.565\+8,73 % · nur Tagesstand/);
  assert.ok(labels.every(n=>n.dataset.direction==="up" && n.parentNode.parentNode.className!=="volume-before"));
  const updated=render({XFRA:52224,XGAT:1308696,XOSL:0},prior);
  assert.deepEqual(updated.slice(1).map(n=>[n.textContent,n.dataset.direction]),
    [["-50,00 %","down"],["0,00 %","flat"],["-100,00 %","down"]]);
  assert.equal(updated.length,4);
});

test("Missing volumes, unlike venue sets and a zero base cannot manufacture a daily percentage",t=>{
  const render=volumeDetail(t);
  assert.equal(render(null,{XFRA:10}).length,0);
  assert.equal(render({XFRA:50},null).length,0);
  assert.equal(render({XFRA:50},{XFRA:0}).length,0);
  assert.equal(render({XFRA:null},{XFRA:12}).length,0);
  assert.equal(render({XFRA:-1},{XFRA:12}).length,0);
  for(const labels of [
    render({XFRA:20,XGAT:7},{XFRA:10,XOSL:12}),
    render({XFRA:20},{XFRA:10,XGAT:12}),
    render({XFRA:20},{XFRA:10},99)
  ]){
    assert.equal(labels.length,1);
    assert.equal(labels[0].parentNode.tagName,"small");
    assert.equal(labels[0].textContent,"+100,00 %");
  }
});

test("New volume bars grow for two seconds and the time pointer follows their actual height",()=>{
  const {paintVenueVolume,animatedHeight}=require("../assets/js/isin/venueVolume");
  const saved={document:global.document,window:global.window,requestAnimationFrame:global.requestAnimationFrame,cancelAnimationFrame:global.cancelAnimationFrame};
  const frames=new Map();
  let next=0,reduced=false;
  class VolumeNode extends E {
    constructor(tag){super(tag);this.props={};this.style={setProperty:(name,value)=>{this.props[name]=Number.isFinite(value)?value:String(value);}};}
    append(...items){super.append(...items.map(item=>typeof item==="string"?Object.assign(new E("text"),{text:item}):item));}
  }
  global.document={hidden:false,createElement:tag=>new VolumeNode(tag),createElementNS:(_,tag)=>new VolumeNode(tag)};
  global.window={matchMedia:()=>({matches:reduced})};
  global.requestAnimationFrame=callback=>{frames.set(++next,callback);return next;};
  global.cancelAnimationFrame=id=>frames.delete(id);
  const step=now=>{const queued=[...frames.values()];frames.clear();for(const callback of queued)callback(now);};
  const search=(root,predicate)=>predicate(root)?root:root.children.map(n=>search(n,predicate)).find(Boolean);
  const facts=new VolumeNode("dl"),volume=new VolumeNode("dd");
  const now=Date.parse("2026-12-17T15:15:00Z");
  const data=(a,b)=>{
    const day={session_date:"2026-12-17",pieces:a+b,venues:{XFRA:a+b},intervals:{XFRA:{64:a,65:b}}};
    const before={session_date:"2026-12-16",pieces:45,venues:{XFRA:45},intervals:{XFRA:{64:20,65:25}}};
    return {daily_volume:day,sessions:[day,before]};
  };
  const rect=slot=>search(volume,n=>n.tagName==="rect"&&n.getAttribute("x")===String(slot*3)&&n.getAttribute("class")==="volume-now");
  const height=slot=>Number(rect(slot).getAttribute("height"));
  const marker=()=>search(volume,n=>n.className==="volume-time-marker");
  const markerBottom=()=>Number(marker().props["--volume-time-bottom"]);
  const aligned=()=>assert.ok(Math.abs(markerBottom()-(66-(33-height(65)-4))/66)<1e-10);
  let view=null;
  try {
    assert.equal(animatedHeight(0,30,0),0);
    assert.equal(animatedHeight(0,30,1000),15);
    assert.equal(animatedHeight(0,30,2000),30);
    assert.equal(animatedHeight(0,30,3000),30);
    view=paintVenueVolume(data(50,0),facts,volume);
    view.updateTime(now);
    assert.equal(height(64),31);
    assert.equal(rect(65),undefined);
    assert.equal(frames.size,0);
    view=paintVenueVolume(data(50,100),facts,volume,view);
    view.updateTime(now);
    assert.equal(height(64),31);
    assert.equal(height(65),0);
    aligned();
    assert.equal(frames.size,1);
    step(1000);
    step(2000);
    assert.equal(height(64),23.25);
    assert.equal(height(65),15.5);
    aligned();
    // Refresh during the transition: the new drawing starts at the *visible* height.
    view=paintVenueVolume(data(50,150),facts,volume,view);
    view.updateTime(now);
    assert.equal(height(65),15.5);
    assert.equal(frames.size,1);
    aligned();
    step(3000);
    step(4000);
    assert.equal(height(65),23.25);
    aligned();
    step(5000);
    assert.equal(height(65),31);
    aligned();
    assert.equal(frames.size,0);
    view=paintVenueVolume(data(50,150),facts,volume,view);
    view.updateTime(now);
    assert.equal(frames.size,0);
    reduced=true;
    view=paintVenueVolume(data(100,200),facts,volume,view);
    view.updateTime(now);
    assert.equal(height(64),15.5);
    assert.equal(height(65),31);
    aligned();
    assert.equal(frames.size,0);
    reduced=false;
    view=paintVenueVolume(data(50,300),facts,volume,view);
    assert.equal(frames.size,1);
    view.dispose();
    assert.equal(frames.size,0);
  } finally {
    view?.dispose();
    Object.assign(global,saved);
  }
});

test("Volume clock remains visible across Berlin day rollover before today's first volume",()=>{
  const {paintVenueVolume}=require("../assets/js/isin/venueVolume");
  const saved=global.document;
  class VolumeNode extends E {
    constructor(tag){super(tag);this.props={};this.style={setProperty:(name,value)=>{this.props[name]=value;}};}
    append(...items){super.append(...items.map(item=>typeof item==="string"?Object.assign(new E("text"),{text:item}):item));}
  }
  global.document={hidden:false,createElement:tag=>new VolumeNode(tag),createElementNS:(_,tag)=>new VolumeNode(tag)};
  const facts=new VolumeNode("dl"),volume=new VolumeNode("dd");
  const search=(root,predicate)=>predicate(root)?root:root.children.map(n=>search(n,predicate)).find(Boolean);
  const marker=()=>search(volume,n=>n.className==="volume-time-marker");
  const previous={session_date:"2026-12-17",pieces:100,venues:{XETR:100},intervals:{XETR:{36:60,69:40}}};
  const now=Date.parse("2026-12-18T06:38:00Z");
  const base=(66-29)/66;
  let view;
  try {
    view=paintVenueVolume({daily_volume:null,sessions:[previous]},facts,volume);
    view.updateTime(now);
    assert.ok(marker(),"Existing historical plot must have a time marker");
    assert.equal(marker().hidden,false);
    assert.equal(marker().props["--volume-time-x"],"0%");
    assert.equal(marker().props["--volume-time-bottom"],base);
    assert.equal(marker().children[0].textContent,"09:00");
    assert.match(marker().children[0].title,/07:38/);
    assert.equal(search(volume,n=>n.tagName==="rect"&&n.getAttribute("class")==="volume-now"),undefined);
    view.updateTime(Date.parse("2026-12-18T09:30:00Z"));
    assert.equal(marker().children[0].textContent,"10:30");
    assert.equal(marker().hidden,false);
    view.updateTime(Date.parse("2026-12-18T21:05:00Z"));
    assert.equal(marker().props["--volume-time-x"],"100%");
    assert.equal(marker().children[0].textContent,"18:00");
    view.dispose();
    // If the previous drawing spans midnight before the next refresh, do not align with yesterday's bars.
    view=paintVenueVolume({daily_volume:previous,sessions:[previous]},facts,volume);
    view.updateTime(Date.parse("2026-12-17T08:00:00Z"));
    assert.ok(marker().props["--volume-time-bottom"]>base);
    view.updateTime(Date.parse("2026-12-18T08:00:00Z"));
    assert.equal(marker().hidden,false);
    assert.equal(marker().props["--volume-time-bottom"],base);
    view.dispose();
    const today={...previous,session_date:"2026-12-18"};
    view=paintVenueVolume({daily_volume:today,sessions:[today,previous]},facts,volume);
    view.updateTime(Date.parse("2026-12-18T08:00:00Z"));
    assert.ok(marker().props["--volume-time-bottom"]>base);
    assert.equal(marker().hidden,false);
  } finally {view?.dispose();global.document=saved;}
});

const {courseScale,nearestPoint,openingMarkers}=require("../assets/js/isin/chartScale");
const {instrumentPlot}=require("../assets/js/isin/chartInspect");
test("Compressed axes place weekend observations next to Friday and Monday and use real dates",()=>{
  const points=[],sessions=[];
  for(const d of [15,16,17,18,19,20,21]){
    const weekend=d===19||d===20;
    if(!weekend)sessions.push("2026-12-"+d);
    for(let i=0;i<(weekend?1:120);i++)points.push([Date.UTC(2026,11,d,8,i)/1000,100+i]);
  }
  for(const period of ["five","all"]){
    const {xs,ticks}=courseScale(points,period,period==="five"?sessions:null);
    assert.equal(xs.at(-1),1);
    assert.ok(xs[482]-xs[479]<.006);
    xs.forEach((x,i)=>assert.equal(nearestPoint(xs,x),i));
    if(period==="five")assert.deepEqual(ticks.map(t=>t.label),["15.12.26","16.12.26","17.12.26","18.12.26","21.12.26"]);
    assert.ok(ticks.every(t=>xs.includes(t.x)));
    assert.equal(nearestPoint(xs,-1),0);
    assert.equal(nearestPoint(xs,1.1),xs.length-1);
  }
  const short=[[100,2],[160,3],[700,4]];
  assert.deepEqual(courseScale(short,"day").xs,[0,.1,1]);
  const week=courseScale(points.slice(-120),"week");
  assert.ok(week.xs.every(x=>x>=0 && x<.2));
  assert.deepEqual(week.ticks.map(t=>t.label),["Montag","22.12.26","23.12.26","24.12.26","Freitag"]);
  const friday=courseScale([[Date.UTC(2026,11,15,11)/1000,1],[Date.UTC(2026,11,18,11)/1000,2]],"week");
  assert.deepEqual(friday.xs,[.3,.9]);
  assert.equal(courseScale(points,"five",sessions).ticks.find(t=>t.mobile).label,"17.12.26");
  assert.deepEqual(courseScale(short,"five").xs,[0,.5,1]);
  assert.equal(courseScale([[100,4],[100,4]],"all").ticks.length,1);
});

test("Trading markers stay inside the day and respect the US calendar",()=>{
  const calendar=require("../assets/js/market_indicators.js");
  const open={date:"2026-03-16",de:Date.UTC(2026,2,16,8)/1000,us:Date.UTC(2026,2,16,13,30)/1000};
  assert.deepEqual(openingMarkers(open,open.de-60,open.us+60,calendar).map(m=>m.label),["DE · 09:00 Uhr","US · 14:30 Uhr"]);
  assert.deepEqual(openingMarkers(open,open.de+1,open.us-1,calendar),[]);
  assert.deepEqual(openingMarkers({...open,date:"2026-12-25",de:null},open.de,open.us,calendar),[]);
  assert.deepEqual(openingMarkers(undefined,0,1,calendar),[]);
});

test("Inspect real timestamps with touch and keys, retain selection on repaint, clear it on exit",()=>{
  const node=(tag,cls="",value="")=>Object.assign(new E(tag),{style:{},className:cls,textContent:value});
  const plot=node("div"),svg=node("svg");
  const rows=[18,20,21].map((d,i)=>[Date.UTC(2026,11,d,15,30)/1000,100+i]);
  plot.getBoundingClientRect=()=>({left:60,width:800});
  plot.setPointerCapture=()=>{};
  const draw=(ys=[90,50,10],period="five")=>instrumentPlot(plot,svg,node,rows,[0,.5,1],ys,[],period,true,"€");
  draw();
  const key=key=>plot.onkeydown({key,preventDefault(){}});
  assert.equal(plot.getAttribute("aria-valuenow"),"3");
  plot.onpointerdown({isPrimary:true,button:0,clientX:458});
  assert.match(plot.getAttribute("aria-valuetext"),/20.12.26 · 16:30:00 · 101,00 € · \+1/);
  draw();
  assert.equal(plot.getAttribute("aria-valuenow"),"2");
  key("ArrowLeft");
  assert.match(plot.getAttribute("aria-valuetext"),/Tief/);
  key("End");
  assert.match(plot.getAttribute("aria-valuetext"),/Hoch/);
  key("Home");key("ArrowRight");key("Escape");
  assert.equal(plot.getAttribute("aria-valuenow"),"3");
  assert.ok(plot.children.at(-1).hidden);
  draw([50,50,50],"all");
  assert.equal(plot.children.filter(el=>/course-(high|low)/.test(el.className)).length,0);
  plot.onpointermove({isPrimary:true,pointerType:"mouse",clientX:60});
  assert.equal(plot.getAttribute("aria-valuenow"),"1");
  plot.onpointerleave({pointerType:"mouse"});
  assert.ok(plot.children.at(-1).hidden);
});
