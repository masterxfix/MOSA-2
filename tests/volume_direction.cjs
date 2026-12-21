"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {E}=require("./fixtures/isin_dom.cjs");
const {directionProfile,volumeSwitch}=require("../assets/js/isin/volumeDirection");
const {paintVenueVolume}=require("../assets/js/isin/venueVolume");
const {createDetails}=require("../assets/js/isin/details");
const {createStore}=require("../assets/js/isin/store");
const day={session_date:"2026-12-21",pieces:510,venues:{XGAT:300,XFRA:120,XETR:90},
  intervals:{XGAT:{36:200,37:100},XFRA:{36:120},XETR:{36:90}},
  directions:{XGAT:{36:{buy:120,sell:60},37:{buy:30,sell:70}},XETR:{36:{buy:40,sell:0}}}};
const old={session_date:"2026-12-18",pieces:1500,venues:{XGAT:1200,XFRA:180,XETR:120},
  intervals:{XGAT:{36:1000,81:200},XFRA:{36:180},XETR:{36:120}}};
const data={daily_volume:day,sessions:[day,old]};
const find=(root,match)=>[...(match(root)?[root]:[]),...root.children.flatMap(n=>find(n,match))];
const side=(node,cls)=>find(node,n=>n.getAttribute("class")==="volume-"+cls);
const byClass=(node,cls)=>find(node,n=>n.className===cls);
const attr=(el,key)=>Number(el.getAttribute(key));
class Node extends E {
  constructor(tag){super(tag);this.props={};this.style={setProperty:(name,value)=>{this.props[name]=value;}};}
  append(...items){super.append(...items.map(item=>typeof item==="string"?Object.assign(new E("text"),{text:item}):item));}
  removeAttribute(name){delete this.attributes[name];}
  after(other){this.parentNode.insertBefore(other,this.nextElementSibling);}
}
function mount(t){
  const saved={document:global.document,window:global.window,localStorage:global.localStorage,fetch:global.fetch};
  const storage=new Map();
  global.document={hidden:false,createElement:tag=>new Node(tag),createElementNS:(_,tag)=>new Node(tag),addEventListener(){}};
  global.window={matchMedia:()=>({matches:true}),scrollTo(){}};
  global.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  t.after(()=>Object.assign(global,saved));
  return storage;
}

test("No allocation of unmatched pieces, snapshots or untimed partial HK amounts",()=>{
  const split=directionProfile(day,"XGAT");
  assert.deepEqual([split.buy,split.sell,split.unknown],[150,130,20]);
  assert.equal(directionProfile(day,"XFRA").unknown,120);
  const invalid={...day,directions:{XGAT:{36:{buy:201,sell:0},37:{buy:-1,sell:99}}}};
  assert.equal(directionProfile(invalid,"XGAT").unknown,300);
  const hk=directionProfile({venues:{XHKG:450},intervals:{XHKG:{22:120}}},"XHKG");
  assert.equal(hk.unknown,450);
  assert.equal(hk.timed,120);
  assert.equal(hk.series[2][22],120);
  assert.equal(directionProfile({venues:{XGAT:20}},"XGAT").timed,0);
  assert.equal(directionProfile(null,"XGAT").unknown,null);
});

test("Switch all MICs together, preserve axis, marker, daily percentages and session totals",t=>{
  mount(t);
  const host=new Node("dd"),facts=new Node("dl");
  const render=(flow,previous,source=data)=>{
    const view=paintVenueVolume(source,facts,host,previous,flow);
    view.updateTime(Date.parse("2026-12-21T08:18:00Z"));
    return view;
  };
  const geometry=()=>[...find(host,n=>n.tagName==="svg").map(n=>n.getAttribute("viewBox")),
    ...byClass(host,"volume-time-marker").map(n=>n.props["--volume-time-x"])];
  const original=render(false),axis=geometry(),text=host.textContent;
  assert.equal(byClass(host,"volume-change").length,4);
  const current=render(true,original);
  assert.deepEqual(geometry(),axis);
  assert.equal(side(host,"before").length,0);
  assert.equal(byClass(host,"volume-change").length,0);
  assert.equal(side(host,"buy").length,3);
  assert.equal(side(host,"sell").length,2);
  assert.equal(side(host,"unknown").length,3);
  const up=side(host,"buy")[0],down=side(host,"sell")[0];
  assert.equal(attr(up,"y")+attr(up,"height"),33);
  assert.equal(attr(down,"y"),33);
  assert.equal(attr(up,"height"),2*attr(down,"height"));
  assert.match(up.textContent,/09:00.*Kauf 120.*Verkauf 60.*Ohne Richtung 20/);
  assert.match(host.textContent,/Keine Richtung zugeordnet/);
  assert.doesNotMatch(host.textContent,/2026-12-18/);
  const restored=render(false,current);
  assert.equal(host.textContent,text);
  const quiet=render(true,restored,{daily_volume:null,sessions:[old]});
  assert.equal(find(host,n=>n.tagName==="rect").length,0);
  assert.equal(byClass(host,"volume-time-marker").length,3);
  render(true,quiet,{daily_volume:null,sessions:[]});
  assert.equal(host.title,"Keine Volumendaten");
});

test("One preference across details including watchlist, refresh and an instrument without volume",async t=>{
  const storage=mount(t),store=createStore();
  store.marketClock={asOf:Date.parse("2026-12-21T08:18Z"),tick:performance.now()};
  const noop=()=>{},table=new Node("tbody");
  const controller=createDetails({store,paintTracking:noop,paint:noop,paintFocus:noop,paintFocusFacts:noop,
    contributions:{clearCurrent:noop,markOpenContribution:noop},dbRegistry:true});
  t.after(()=>controller.closeDetail());
  let calls=0;
  global.fetch=async url=>{
    calls++;
    const isin=url.split("isin=")[1];
    return {ok:true,json:async()=>({status:"ok",isin,...(isin==="C"?{sessions:[]}:data)})};
  };
  const open=async isin=>{
    const row=new Node("tr");
    row.dataset.detailIsin=isin;
    store.registeredAssets.set(isin,{tracking:isin==="A"?"portfolio":"watch"});
    table.append(row);
    await controller.toggleDetail(row);
    return byClass(store.openDetail.row,"volume-switch")[0].children;
  };
  const a=await open("A");
  assert.equal(a[0].getAttribute("aria-pressed"),"true");
  assert.equal(storage.size,0);
  a[1].events.click();
  assert.equal(calls,1);
  assert.equal(side(store.openDetail.row,"buy").length,3);
  const b=await open("B");
  assert.equal(b[1].getAttribute("aria-pressed"),"true");
  assert.equal(side(store.openDetail.row,"sell").length,2);
  store.openDetail.refreshVolume({pieces:511});
  await new Promise(setImmediate);
  assert.equal(side(store.openDetail.row,"sell").length,2);
  assert.equal(byClass(store.openDetail.row,"volume-switch").length,1);
  store.marketClock.asOf+=86400000;
  b[0].events.click();b[1].events.click();
  assert.equal(side(store.openDetail.row,"buy").length,0);
  const c=await open("C");
  assert.equal(c[1].getAttribute("aria-pressed"),"true");
  assert.equal(calls,4);
  c[0].events.click();
  assert.equal(storage.size,1);
  assert.equal(calls,4);
});

test("The switch works with disabled browser storage",t=>{
  mount(t);
  global.localStorage={getItem(){throw Error();},setItem(){throw Error();}};
  const term=new Node("dt");
  const flow=volumeSwitch(term,new AbortController().signal,()=>{});
  term.children[0].children[1].events.click();
  assert.equal(flow(),true);
  assert.equal(volumeSwitch(new Node("dt"),new AbortController().signal,()=>{})(),true);
});

test("Prior-only axes and unconfirmed Hong Kong minutes never hide or inflate today's split",t=>{
  mount(t);
  const host=new Node("dd"),facts=new Node("dl");
  const current={session_date:day.session_date,venues:{XGAT:300},pieces:300,
    intervals:{XGAT:day.intervals.XGAT},directions:day.directions};
  const source={daily_volume:current,sessions:[current,old]};
  const check=()=>{
    const legend=byClass(host,"volume-days")[0];
    assert.match(legend.textContent,/Kauf150.*Verkauf130.*Ohne Richtung20/);
    assert.match(host.textContent,/Heute keine Meldung/);
  };
  const view=paintVenueVolume(source,facts,host,null,true);
  check();
  const hk={today:day.session_date,days:{[day.session_date]:{first:10,bins:{10:2000},sum:2000,count:1,last:1797816900}}};
  paintVenueVolume({...source,hk},facts,host,view,true);
  check();
  assert.match(host.textContent,/≥ 2.000 · separat/);
  assert.equal(side(host,"unknown").length,2);
});
