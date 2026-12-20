const {test}=require("node:test");
const assert=require("node:assert/strict");
const {phase,domesticPhase,referenceState}=require("../assets/js/isin/marketClock");
const at=time=>Date.parse("2026-12-21T"+time+":00+01:00");
const de={start:at("06:00")/1000,expected:at("07:09")/1000,end:at("23:00")/1000};
const hk={start:at("02:30")/1000,expected:at("02:47")/1000,end:at("05:25")/1000};
const q={currency:"EUR",price:"9.3755",venue:"Lang & Schwarz · TradeCenter",market_at:"2026-12-19T11:58:21Z",captured_at:"2026-12-19T12:02:03Z"};
const h={mic:"XHKG",currency:"HKD",kind:"minute",session:"2026-12-21",price:79,market_at:"2026-12-21T01:31:00Z",received:at("02:47")/1000};
const asset={windows:{de,hk},hongKong:h};
test("clock never promotes the last EUR price before a new observation",()=>{
 const mode=t=>domesticPhase(de,at(t),q,true);
 assert.equal(mode("02:47").mode,"sleep");
 assert.deepEqual(mode("06:54"),{mode:"wake",progress:0});
 assert.ok(mode("07:07").progress>mode("06:57").progress);
 assert.equal(mode("07:09").mode,"waiting");
 assert.equal(mode("07:15").mode,"late");
 assert.equal(domesticPhase(de,at("06:55"),q,false).mode,"offline");
 assert.equal(phase(hk,at("02:32"),NaN,30).mode,"wake");
 assert.equal(phase(hk,at("02:47"),at("02:31"),30).mode,"active");
});
test("wait for a real receipt, switch once and keep the first domestic lead",()=>{
 for(const t of ["02:31","02:45","02:46"])assert.equal(referenceState(asset,q,at(t),true).lead,false);
 const first=referenceState(asset,q,at("02:47"),true);
 assert.equal(first.lead,true);
 assert.equal(referenceState(asset,q,at("02:47"),false).lead,false);
 assert.equal(referenceState(asset,q,at("03:45"),true).lead,false);
 assert.equal(referenceState(asset,q,at("05:55"),true,first).lead,true);
 const next={...q,market_at:"2026-12-21T06:08:00Z",captured_at:"2026-12-21T06:09:00Z"};
 assert.equal(domesticPhase(de,at("07:09"),next,true).mode,"active");
 const germany=referenceState(asset,next,at("07:09"),true,first);
 assert.equal(germany.lead,false);
 const later={...asset,hongKong:{...h,market_at:"2026-12-21T06:10:00Z",received:at("07:26")/1000}};
 assert.equal(referenceState(later,q,at("07:26"),true,germany).lead,false);
 assert.equal(referenceState({...asset,hongKong:{...h,kind:"daily"}},q,at("02:47"),true).lead,false);
 assert.equal(referenceState(asset,{...q,currency:"USD"},at("02:47"),true),null);
 assert.equal(referenceState({},q,at("02:47"),true),null);
});

test("a gap inside the session is distinct from a missing opening",()=>{
 const {paintPhase}=require("../assets/js/isin/marketClock");
 const element={dataset:{}};
 const plan={...de,samples:1};
 paintPhase(element,phase(plan,at("06:59"),NaN,15),plan);
 assert.match(element.title,/1 Vergleichstag$/);
 const state=phase(plan,at("12:09"),at("11:45"),15);
 assert.equal(state.mode,"stale");
 paintPhase(element,state,plan);
 assert.equal(element.title,"Letzter Kurs vor 24 Min.");
 paintPhase(element,phase(plan,at("12:10"),at("12:09"),15),plan);
 assert.equal(element.title,"");
});
test("render the same header through HK opening, identical EUR return and reduced motion",t=>{
 const {E}=require("./fixtures/isin_dom.cjs");
 const {renderReference,euroLabel}=require("../assets/js/isin/marketClock");
 const saved=global.window;
 t.after(()=>{global.window=saved});
 let animations=0,reduced=false;
 global.window={matchMedia:()=>({matches:reduced})};
 const node=(tag,cls,label)=>{
   const el=new E(tag);
   el.className=cls;
   if(label)el.textContent=label;
   el.before=other=>el.parentNode.insertBefore(other,el);
   el.querySelector=sel=>el.children.find(c=>"."+c.className===sel);
   el.getBoundingClientRect=()=>({top:0,left:el.parentNode.dataset.lead==="hk"=== (cls==="market-hk")?0:280});
   el.animate=(frames,options)=>{assert.match(frames[0].transform,/280px/);assert.equal(options.duration,800);animations++};
   return el;
 };
 const body=node("div","body"),stats=node("div","focus-stats"),chart=node("div","focus-chart");
 body.append(stats,chart);
 const m={...asset,hongKong:{...h,symbol:"9880",age:16}};
 let prior;
 function show(time,domestic){
   prior=referenceState(m,domestic,at(time),true,prior);
   renderReference(body,stats,m,domestic,at(time),prior,node);
   assert.equal(body.children.length,2);
   assert.equal(chart.dataset.currency,"EUR");
   assert.equal(body.firstElementChild.firstElementChild,stats);
   return body.firstElementChild.dataset.lead;
 }
 assert.equal(show("02:46",q),"de");
 assert.equal(show("02:47",q),"hk");
 assert.equal(animations,2);
 assert.match(body.firstElementChild.textContent,/79,00 HKD/);
 const reference=body.firstElementChild.querySelector(".market-hk");
 assert.equal(reference.children.length,3);
 assert.doesNotMatch(reference.textContent,/≈|[()]/);
 Object.assign(m.hongKong,{change:.0464,eur:9.4196,fx:8.3868,fixing:"2026-12-18"});
 assert.equal(show("02:48",q),"hk");
 const comparison=reference.children[2];
 assert.equal(comparison.textContent.replaceAll("\u00a0"," "),"+4,64 % (≈ 9,4196 €)");
 assert.equal(comparison.firstElementChild.dataset.direction,"up");
 assert.equal(comparison.children[1].dataset.direction,undefined);
 assert.equal(animations,2);
 const same={...q,market_at:"2026-12-21T06:08:00Z",captured_at:"2026-12-21T06:09:00Z"};
 assert.equal(euroLabel(same,null,"2026-12-21"),"EUR · 07:08");
 assert.equal(show("07:09",same),"de");
 assert.equal(reference.children[2].textContent,comparison.textContent);
 assert.equal(animations,4);
 reduced=true;prior=null;
 assert.equal(show("02:47",q),"hk");
 assert.equal(animations,4);
 renderReference(body,stats,{},q,at("07:09"),null,node);
 assert.equal(body.firstElementChild,stats);
 assert.equal(body.children[1],chart);
});

test("EUR countdown changes units at 60 and 5 minutes, then waits for a receipt",()=>{
 const {countdown}=require("../assets/js/isin/quoteCountdown");
 for(const [seconds,expected] of [[43200,"≈ 12 h"],[3601,"≈ 1 h"],[3600,"60 min"],[301,"6 min"],
    [300,"300 s"],[299,"299 s"],[1,"1 s"],[0,"Warte …"],[-300,"Warte …"],[-301,"Überfällig"]]){
   const now=de.expected*1000-seconds*1000;
   const state=domesticPhase(de,now,q,true);
   const result=countdown(state.mode,seconds*1000);
   assert.equal(result.text,expected);
   assert.ok(result.delay>0);
 }
 for(const mode of ["unknown","offline","active","stale"])assert.equal(countdown(mode,1000).text,"");
});

const {listClock,newerReference,euroQuote}=require("../assets/js/isin/quoteDisplay");
test("one countdown for overnight, lunch break, overlapping markets and holidays",()=>{
 const atPhase=(a,t,local=q,online=true)=>listClock(a,local,at(t),online);
 assert.equal(atPhase(asset,"01:00").plan,hk);
 assert.equal(atPhase(asset,"02:46").state.mode,"wake");
 assert.equal(atPhase(asset,"02:47").state.mode,"active");
 assert.equal(atPhase(asset,"02:47",q,false).state.mode,"offline");
 const pm={start:at("06:00")/1000,expected:at("06:17")/1000,end:at("09:25")/1000};
 const lunch={windows:{de,hk:pm},hongKong:{...h,market_at:"2026-12-21T03:59:00Z",received:at("05:16")/1000}};
 assert.equal(atPhase(lunch,"05:25").state.mode,"active");
 assert.equal(atPhase(lunch,"05:32").plan,pm);
 assert.equal(atPhase(lunch,"06:14").state.mode,"wake");
 assert.equal(atPhase(lunch,"06:17").state.mode,"waiting");
 assert.equal(atPhase(lunch,"06:23").state.mode,"late");
 const afternoon={...lunch,hongKong:{...h,market_at:"2026-12-21T05:01:00Z",received:at("06:17")/1000}};
 assert.equal(atPhase(afternoon,"06:17").state.mode,"active");
 const local={...q,market_at:"2026-12-21T06:08:00Z"};
 assert.equal(atPhase(afternoon,"07:09",local).state.mode,"active");
 assert.equal(atPhase({windows:{de,hk:{...pm,expected:pm.end}}},"01:00").plan,de);
 const tomorrow=Object.fromEntries(Object.entries(hk).map(([k,v])=>[k,v+86400]));
 assert.equal(atPhase({windows:{de,hk:tomorrow}},"01:00").plan,de);
 assert.equal(atPhase({windows:{de,hk:tomorrow}},"09:30",local).state.mode,"stale");
 assert.equal(atPhase({windows:{hk}},"01:00",null).plan,hk);
});

test("only newer, valid market times change the list currency, never the EUR input",()=>{
 const now=at("07:15");
 const euro={...q,market_at:"2026-12-21T06:08:00Z"};
 const fresh={...h,market_at:"2026-12-21T06:09:00Z",received:at("07:15")/1000};
 const display=override=>newerReference({hongKong:{...fresh,...override}},euro,now);
 assert.equal(display({}).price,79);
 assert.equal(display({market_at:euro.market_at}),null);
 assert.equal(display({market_at:"2026-12-21T06:07:00Z"}),null);
 for(const invalid of [{mic:"XFRA"},{kind:"daily"},{price:0},{price:Infinity},{currency:"USD"},
   {received:now/1000+1},{received:at("07:00")/1000},{session:"2026-12-20"},{market_at:null}])
   assert.equal(display(invalid),null);
 assert.equal(newerReference({hongKong:fresh,archive:euro},null,now).currency,"HKD");
 assert.equal(euroQuote(euro),euro);
 assert.equal(euroQuote(fresh),null);
 assert.equal(euroQuote({...euro,unit:"GBX"}),null);
 assert.equal(euro.price,"9.3755");
 const {quoteOrigin}=require("../assets/js/isin/quoteSource");
 const source=quoteOrigin(display({}));
 assert.equal(source.mic,"XHKG");
 assert.equal(source.price,"79,00 HKD");
 assert.equal(source.captured,"2026-12-21T06:15:00.000Z");
});
