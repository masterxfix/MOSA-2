"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {E}=require("./fixtures/isin_dom.cjs");
const {createStore,applySnapshot,marketNow,dailyReturn}=require("../assets/js/isin/store");
const {createRefresh}=require("../assets/js/isin/refresh");
const {createVolume}=require("../assets/js/isin/volume");
const {createContributions}=require("../assets/js/isin/contributions");
const {createPortfolio}=require("../assets/js/isin/portfolio");
const {createCharts}=require("../assets/js/isin/charts");
const {age}=require("../assets/js/isin/format");

const id="DE0007030009", key="a".repeat(64);
function snapshot(as_of="2026-12-18 16:47:00.123456Z",price="100"){
  const item={isin:id,status:"stored",price,currency:"EUR",source:"Test",venue:"Test",
    market_at:"2026-12-18 16:43:00.000000Z",observed_at:"2026-12-18 16:44:00.000000Z"};
  const rating={level:"normal",days:5,percent:100,until:"17:30",venues:["XGAT"]};
  return {status:"ok",as_of,items:[item],registered:[{isin:id,name:"Alpha",tracking:"portfolio",has_session_volume:true}],
    portfolio_day:{return:.009,date:"2026-12-18",total:1,history_key:"one",
      positions:{[id]:{daily_return:.009,contribution:.009}}},
    volume:{status:"ok",errors:0,stamp:key,group:{total:1,known:1,reported:100,levels:{[id]:"normal"}},
      items:{[id]:{rating,pieces:100,coveredPieces:100,markets:["XGAT"]}}}};
}

function setup(t,read){
  const store=createStore(),scope=new AbortController();
  const node=(tag="div")=>{
    const el=new E(tag);
    el.before=child=>el.parentNode.insertBefore(child,el);
    el.removeAttribute=k=>delete el.attributes[k];
    el.style={setProperty(k,v){this[k]=v;}};
    el.classList={toggle(){}};
    if(tag==="button")el.map={small:node(),b:node()};
    return el;
  };
  const doc={hidden:false,createElement:node,createElementNS:(_,tag)=>node(tag)};
  const saved={};
  for(const [k,v] of Object.entries({document:doc,window:{matchMedia:()=>({matches:true})},
    requestAnimationFrame:cb=>cb(),ResizeObserver:class{observe(){}},fetch:read})){
    saved[k]=global[k];global[k]=v;
  }
  const append=E.prototype.append;
  t.mock.method(E.prototype,"append",function(...args){
    append.apply(this,args.map(a=>typeof a==="string"?Object.assign(node(),{textContent:a}):a));
  });
  const root=node(),focus=node(),body=node(),info=node(),notice=node(),panel=node(),plot=node();
  root.map={"[data-volume-rating]":body,"[data-observation-count]":info,"[data-market-read-notice]":notice,
    "[data-depot-contributions]":panel,"[data-market-focus]":focus};
  root.querySelectorAll=()=>[];
  focus.map={"[data-focus-body]":body,"[data-focus-note]":node(),"h1":node(),"[data-focus-caption]":node()};
  panel.map={".contributions-plot":plot,".contributions-detail":node(),"h2":node(),".contributions-heading span":node()};
  const button=node("button"),strong=node();
  button.map={".trend-balance-track":node(),".trend-balance-peak":node(),".trend-balance-motion":node(),
    ".trend-balance-delta":node(),strong,small:node()};
  store.displayNames.set(id,"Alpha");
  const shared={store,root,scope,listeners:{signal:scope.signal}};
  const con=createContributions(shared),portfolio=createPortfolio({...shared,trendBalance:button});
  const charts=createCharts({...shared,portfolio,paintFocusFacts(){}});
  const poll=createRefresh({...shared,marketView:true,applyRatings:createVolume({store}).applyRatings,
    portfolioRequestMode:portfolio.portfolioRequestMode,paint(){
      con.paintContributions(store.displayNames);portfolio.paintTrendBalance();charts.paintFocus();
    }});
  t.after(()=>{scope.abort();poll.dispose();Object.assign(global,saved);});
  return {store,poll,root,body,button,strong,plot,notice,info};
}
const response=data=>({ok:true,status:200,json:async()=>data});
for(const fault of ["timeout","network",503,"bad JSON","old","duplicate","no time","regressed quote","missing depot","bad price","bad registry"]){
  test("Rendered market keeps last valid values and recovers after "+fault,async t=>{
    t.mock.timers.enable({apis:["setTimeout","Date"],now:0});
    t.mock.method(performance,"now",()=>Date.now());
    let calls=0;
    const {store,poll,root,body,button,strong,plot,notice,info}=setup(t,async(url,{signal})=>{
      calls++;
      if(calls===1)return response(snapshot());
      if(calls>2)return response(snapshot("2026-12-18 16:48:00.000001Z"));
      if(fault==="timeout")return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason)));
      if(fault==="network")throw TypeError("offline");
      if(fault===503)return {ok:false,status:503};
      if(fault==="bad JSON")return {ok:true,status:200,json:async()=>{throw SyntaxError();}};
      const bad=snapshot("2026-12-18 16:47:30.000000Z","99");
      if(fault==="old")bad.as_of="2026-12-18 16:06:00.000000Z";
      if(fault==="duplicate")bad.as_of=snapshot().as_of;
      if(fault==="no time")delete bad.as_of;
      if(fault==="regressed quote")bad.items[0].market_at="2026-12-18 16:03:00.000000Z";
      if(fault==="bad price")bad.items[0].price="NaN";
      if(fault==="bad registry")bad.registered[0].name="";
      if(fault==="missing depot")delete bad.portfolio_day;
      return response(bad);
    });
    await poll.loadStoredQuotes();
    const clock=store.marketClock,ring=body.firstElementChild,bar=plot.firstElementChild;
    assert.equal(root.dataset.dataSuccess,"true");assert.equal(notice.hidden,true);
    assert.ok(bar);assert.match(body.textContent,/100 % · Median/);assert.match(strong.textContent,/0,9/);
    t.mock.timers.tick(30000);await Promise.resolve();
    if(fault==="timeout"){
      t.mock.timers.tick(7999);assert.equal(notice.hidden,true);t.mock.timers.tick(1);
    }
    await store.storedRead;
    assert.equal(root.dataset.dataSuccess,"false");assert.equal(store.storedStatus,"error");
    assert.equal(store.marketClock,clock);assert.equal(store.storedQuotes.get(id).price,"100");
    assert.equal(age(store.storedQuotes.get(id),marketNow(store)),"5 Min.");
    assert.equal(dailyReturn(store,id),.009);assert.equal(body.firstElementChild,ring);
    assert.equal(plot.firstElementChild,bar);assert.match(strong.textContent,/0,9/);
    assert.equal(notice.hidden,false);assert.equal(notice.dataset.level,"warning");
    assert.match(notice.textContent,/veraltet.*17:47:00/);assert.match(info.title,/Abruf unvollständig/);
    t.mock.timers.tick(60000-Date.now());await store.storedRead;
    assert.equal(calls,3);assert.equal(root.dataset.dataSuccess,"true");
    assert.equal(notice.hidden,true);assert.equal(button.dataset.movement,"none");
    assert.equal(store.storedQuotes.get(id).direction,"neutral");
  });
}

test("A replay cannot change the clock, holdings, registry or quotes, even within a millisecond",()=>{
  const s=createStore();applySnapshot(s,snapshot());
  const clock=s.marketClock,day=s.portfolioDay;
  for(const at of ["2026-12-18T16:47:00.123455Z","2026-12-18T16:06:00Z","2026-02-30T16:48:00Z",null]){
    assert.throws(()=>applySnapshot(s,{...snapshot(at,"99"),registered:[]}),/REVISION/);
    assert.equal(s.marketClock,clock);assert.equal(s.portfolioDay,day);
    assert.ok(s.registeredAssets.has(id));assert.equal(s.storedQuotes.get(id).price,"100");
  }
  applySnapshot(s,snapshot("2026-12-18T16:47:00.123457Z","99"));
  assert.equal(s.storedQuotes.get(id).price,"99");
});

test("Volume errors retain one complete group, accept fresh depot, force retry and expire on day change",async t=>{
  let data=snapshot();const urls=[];
  const {store,poll,root,body,strong,notice}=setup(t,async url=>{urls.push(url);return response(data);});
  await poll.loadStoredQuotes();
  const old=store.volumeGroup;
  data=snapshot("2026-12-18 16:47:30Z");
  data.portfolio_day.return=.012;
  data.volume={status:"partial",errors:1,group:{error:true},items:{[id]:{error:true}}};
  await poll.loadStoredQuotes();
  assert.equal(store.storedStatus,"ok");assert.equal(root.dataset.dataSuccess,"false");
  assert.match(strong.textContent,/1,2/);assert.equal(store.volumeGroup,old);
  assert.match(body.textContent,/100 % · Median/);assert.equal(store.ratings.get(id).pieces,100);
  assert.match(notice.textContent,/Volumen und Handelsdruck veraltet.*17:47:00/);
  data=snapshot("2026-12-18 16:48:00Z");await poll.loadStoredQuotes();
  assert.ok(!urls[2].includes("volume_seen"));assert.equal(notice.hidden,true);
  data=snapshot("2026-12-18 23:01:00Z");data.volume={status:"error",errors:1,items:{}};
  await poll.loadStoredQuotes();
  assert.equal(store.volumeGroup,null);assert.equal(store.lastVolume,null);
  assert.doesNotMatch(body.textContent,/100 % · Median/);
});

test("No speculative first value, no old volume after a membership change, authentication remains stopped",async t=>{
  let data,status=503,calls=0;
  const {poll,notice,strong,store}=setup(t,async()=>{calls++;return status===200?response(data):{ok:false,status};});
  await poll.loadStoredQuotes();assert.match(notice.textContent,/Noch kein/);assert.equal(strong.textContent,"—");
  status=200;data=snapshot();await poll.loadStoredQuotes();assert.ok(store.lastVolume);
  data=snapshot("2026-12-18 16:47:30Z");data.registered[0].tracking="watch";delete data.volume;
  await poll.loadStoredQuotes();assert.equal(store.lastVolume,null);
  status=403;await poll.loadStoredQuotes();assert.match(notice.textContent,/Zugriff/);
  assert.equal(notice.dataset.level,"late");assert.equal(strong.textContent,"—");
  await poll.loadStoredQuotes();assert.equal(calls,4);
});

test("Two failed reads escalate once, then a confirmed cache hit clears the notice",async t=>{
  let data=snapshot();
  const {poll,notice,store,body}=setup(t,async()=>data?response(data):{ok:false,status:503});
  await poll.loadStoredQuotes();
  const ring=body.firstElementChild;
  data=null;
  await poll.loadStoredQuotes();assert.equal(notice.dataset.level,"warning");
  await poll.loadStoredQuotes();assert.equal(notice.dataset.level,"late");
  assert.equal(body.firstElementChild,ring);assert.equal(store.volumeStamp,key);
  data=snapshot("2026-12-18 16:49:00Z");
  data.volume={status:"unchanged",errors:0,stamp:key};
  await poll.loadStoredQuotes();assert.equal(notice.hidden,true);
  assert.equal(store.lastVolume.asOf,Date.parse("2026-12-18T16:49:00Z"));
  assert.equal(body.firstElementChild,ring);
});
