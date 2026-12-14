"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const m=require("../assets/js/market_indicators.js");
const [fear,vix]=m.configs;
const now=Date.parse("2026-12-12T11:00:00Z");
const stamp="2026-12-11T17:00:00Z";
const point=(d,n)=>[Date.parse(d+"T17:00:00Z")/1000,n];
const base={value:23.25,status:"current",source_as_of:stamp,history:[point("2026-12-10",26.23),point("2026-12-11",23.25)]};
const score={status:"current",source_as_of:"2026-12-11T21:15:00Z",value:24.4,rating:"Extreme Fear"};
const data=m.model(vix,base,now);
const mood=m.model(fear,score,now);
for(const [config,pairs] of [
  [fear,[[0,0],[24.99,0],[25,1],[44.99,1],[45,2],[55.99,2],[56,3],[75.99,3],[76,4],[100,4]]],
  [vix,[[0,0],[14.99,0],[15,1],[19.99,1],[20,2],[24.99,2],[25,3],[29.99,3],[30,4],[40,4],[86.74,4]]]
]){
  for(const [value,index] of pairs)test(config.name+" boundary "+value,()=>{
    const result=m.model(config,{...base,value,history:[],rating:config.labels[index]},now);
    assert.equal(result.band,index);
    assert.equal(result.value,value);
  });
}
test("One configurable scale, two color directions and arbitrary bounds",()=>{
  assert.deepEqual(m.scale(vix).map(b=>b.to-b.from),[15,5,5,5,10]);
  assert.deepEqual(m.scale(fear).map(b=>b.color),m.scale(vix).map(b=>b.color).reverse());
  const c={min:-5,max:5,boundaries:[-2,1],colors:["red","gray","blue"],labels:["a","b","c"]};
  assert.equal(m.scale(c).length,3);
  assert.equal(m.position(c,0),50);
  assert.throws(()=>m.scale({...c,boundaries:[2,1]}));
  const html=fs.readFileSync(__dirname+"/../assets/main-market.html","utf8");
  assert.equal(html.match(/data-sentiment-meter/g).length,1);
  const render=fs.readFileSync(__dirname+"/../assets/js/market_sentiment.js","utf8");
  assert.doesNotMatch(render,/vix|fearGreed|Cboe/i);
});
test("Missing, invalid and future data cannot become quotes",()=>{
  for(const c of [vix,fear])assert.equal(m.model(c,{status:"unavailable"},now),null);
  for(const value of [-1,NaN,null,undefined,Infinity])assert.throws(()=>m.model(vix,{...base,value},now));
  assert.throws(()=>m.model(fear,{...score,value:101},now));
  assert.throws(()=>m.model(fear,{...score,rating:"Neutral"},now));
  assert.throws(()=>m.model(vix,base,now-2*86400000));
});
test("Proportional markers, near matches, both edges and upper clipping",()=>{
  const result=m.markers(vix,23.25,26.23,600);
  assert.ok(Math.abs(result.x-58.125)<1e-8 && Math.abs(result.prior-65.575)<1e-8);
  assert.equal(result.overlap,false);
  for(const [n,p] of [[15,15],[0,0],[25,25.01],[75,41],[40,39.99]])assert.equal(m.markers(vix,n,p,600).overlap,true);
  assert.deepEqual(m.markers(vix,89,null,600),{x:100,prior:null,overlap:false});
  assert.equal(m.markers(vix,0,45,300).prior,100);
});
test("Actual previous close, signed change and statistical range",()=>{
  assert.equal(data.previous.value,26.23);
  assert.equal(data.previous.key,"2026-12-10");
  assert.equal(m.decimal(data.change*100,2,true),"−11,36");
  assert.equal(m.decimal(data.value-data.previous.value,2,true),"−2,98");
  assert.equal(m.decimal(data.stats.range),"6,67");
  assert.equal(data.stats.average,null);assert.equal(data.stats.high,null);assert.equal(data.stats.rank,null);
  assert.equal(m.model(vix,{...base,history:[point("2026-12-09",28),point("2026-12-11",23.25)]},now).previous,null);
});
test("Contiguous sessions, separate calendar window, percentile ties and gaps",()=>{
  let day="2026-12-11";const history=[];
  for(let i=0;i<270;i++){history.unshift(point(day,i===0?10:i===269?500:i<=125?5:15));day=m.preceding(day);}
  const x=m.closeStats(history,"2026-12-11",10);
  assert.equal(x.high,15);assert.equal(x.low,5);assert.equal(x.rank,50);
  assert.equal(x.average,155/30);
  history.at(-2)[1]=10;
  assert.equal(m.closeStats(history,"2026-12-11",10).rank,50);
  history.splice(-12,1);
  const gap=m.closeStats(history,"2026-12-11",10);
  assert.equal(gap.average,null);assert.equal(gap.high,null);assert.equal(gap.rank,null);
});
test("US weekends, holidays, early closes, daylight saving and publication grace",()=>{
  for(const d of ["2026-01-01","2026-01-19","2026-02-16","2026-04-03","2026-05-25","2026-06-19","2026-07-03","2026-09-07","2026-11-26","2026-12-25","2026-12-12","2027-03-26","2025-01-09"])assert.equal(m.session(d),false,d);
  for(const [t,key] of [
    ["2026-12-12T19:00Z","2026-12-11"],["2026-12-14T22:29Z","2026-12-11"],["2026-12-14T22:30Z","2026-12-14"],
    ["2026-07-05T19:00Z","2026-07-02"],["2026-07-06T21:30Z","2026-07-06"],
    ["2026-12-24T19:30Z","2026-12-24"],["2026-11-27T19:29Z","2026-11-25"],["2026-11-27T19:30Z","2026-11-27"]
  ])assert.equal(m.expectedClose(Date.parse(t)),key,t);
  assert.equal(data.status,"current");
  assert.equal(m.model(vix,base,Date.parse("2026-12-14T23:00Z")).status,"stale");
});
test("Joint reading honors both clocks, data quality and configured thresholds",()=>{
  assert.match(m.interpret(mood,data),/Extreme Angst bei nachlassender Marktanspannung.*deutlich gesunken/);
  assert.match(m.interpret(mood,{...data,change:0}),/gleichbleibender/);
  assert.match(m.interpret(mood,{...data,change:.14}),/zugenommen|gestiegen/);
  assert.match(m.interpret(mood,{...data,change:null}),/fehlt/);
  for(const status of ["stale","fetch_failed"])assert.match(m.interpret({...mood,status},data),/Keine gemeinsame/);
  assert.match(m.interpret({...mood,time:mood.time-86400000},data),/verschiedenen/);
  assert.match(m.interpret(mood,null),/fehlen/);
});

const chart=require("../assets/js/session_chart.js");
const series=(key,times,values)=>({key,fetched:now/1000,
  points:times.map((time,i)=>[Date.parse(key+"T"+time+"Z")/1000,values[i]])});
const friday=series("2026-12-11",["14:30","14:31","21:15"],[28,27,24]);
test("Session uses actual minutes, official close and exact previous trading date",()=>{
  assert.deepEqual(vix.periods,["day","five","week","all"]);
  const day=chart.view("day",base.history,friday,now);
  assert.deepEqual(day.points,friday.points);
  assert.equal(day.key,"2026-12-11");
  assert.equal(day.previous,26.23);
  assert.equal(day.delta,-2.98);
  assert.equal((day.delta/day.previous*100).toFixed(2),"-11.36");
  assert.match(day.warnings.join(" "),/Datenlücken/);
  const live=chart.view("day",base.history.slice(0,1),friday,now);
  assert.equal(live.value,24);
  assert.equal(live.delta,-2.23);
  assert.equal(chart.view("day",[point("2026-12-09",28)],friday,now).delta,null);
  assert.equal(chart.view("day",[],friday,now).previous,undefined);
});
test("Weekends, holidays, short sessions and US daylight saving boundaries",()=>{
  for(const [date,start] of [["2026-03-06","14:30"],["2026-03-09","13:30"],["2026-10-30","13:30"],["2026-11-02","14:30"]]){
    const raw=series(date,[start],[21]);
    assert.ok(chart.sessionSeries(raw,now));
    raw.points[0][0]-=60;
    assert.equal(chart.sessionSeries(raw,now),null);
  }
  for(const [date,time] of [["2026-12-12","14:30"],["2026-11-26","14:30"],["2026-11-27","18:16"],["2026-12-11","21:16"]])
    assert.equal(chart.sessionSeries(series(date,[time],[20]),now),null);
  const short=series("2026-11-27",["18:15"],[20]);
  assert.equal(chart.view("day",[],short,now).prior,"2026-11-25");
  assert.match(chart.view("day",[],short,now).warnings.join(" "),/neuere/);
});
test("Gaps never synthesize intraday samples or break the other periods",()=>{
  for(const raw of [null,{}, {...friday,fetched:now/1000+60}, {...friday,points:friday.points.slice().reverse()},
    {...friday,points:[friday.points[0],friday.points[0]]},series("2026-12-11",["15:00"],[null])]){
    const day=chart.view("day",base.history,raw,now);
    assert.deepEqual(day.points,[]);
    assert.match(day.warnings[0],/Keine Minuten/);
  }
  const history=[4,7,8,9,10,11].map(d=>point("2026-12-"+String(d).padStart(2,"0"),d));
  for(const [key,n] of [["five",5],["week",5],["all",6]])
    assert.equal(chart.view(key,history,friday,now).points.length,n);
  assert.equal(chart.view("day",[],null,now),null);
});

const moodAt=(history,overrides={})=>m.model(fear,{...score,history,history_basis:"source_as_of",...overrides},now);
test("Published readings use New York dates and the last real point of the prior session",()=>{
  const prior=Date.parse("2026-12-11T00:15Z")/1000; // Thursday evening in New York
  const at=Date.parse("2026-12-11T20:15Z")/1000;
  const snapshot=moodAt([[prior,26],[at,18],[at,23],[prior-1800,29]]);
  const x=chart.snapshotView("day",snapshot);
  assert.equal(x.previous,26);
  assert.equal(snapshot.previous.value,26);
  assert.equal(x.key,"2026-12-11");
  assert.deepEqual(x.points,[[at,23],[at+3600,24.4]]);
  assert.equal(x.warnings.length,0);
  assert.equal(chart.snapshotView("week",snapshot).times[0],prior);
  assert.equal(chart.snapshotView("all",snapshot).points.length,2);
});
test("A weekend refresh cannot turn Friday into Saturday or fill missing Thursday",()=>{
  const snap=moodAt([point("2026-12-09",28),point("2026-12-11",25)],{
    source_as_of:"2026-12-12T10:00:00Z"});
  const day=chart.snapshotView("day",snap);
  assert.equal(day.key,"2026-12-11");
  assert.equal(day.value,25);
  assert.equal(day.previous,undefined);
  assert.equal(day.delta,null);
  assert.equal(day.points.length,1);
  assert.match(day.warnings.join(" "),/Nur ein/);
  assert.match(chart.snapshotView("week",snap).warnings.join(" "),/Lücken/);
  assert.equal(chart.snapshotView("day",null),null);
});
test("Zero is valid and comparison skips weekends without dividing by zero",()=>{
  const snap=moodAt([point("2026-12-04",0),point("2026-12-07",12)],{source_as_of:"2026-12-07T21:15Z"});
  assert.equal(snap.change,null);
  const x=chart.snapshotView("day",snap);
  assert.equal(x.previous,0);
  assert.equal(x.delta,24.4);
  assert.match(x.warnings.join(" "),/Lücken/);
  assert.equal(chart.snapshotView("week",snap).points.length,1);
});
test("No synthetic curve from an older endpoint or from repeated fetches",()=>{
  const readings=[4,7,8,9,10,11].map(d=>point("2026-12-"+String(d).padStart(2,"0"),d));
  const snap=moodAt(readings);
  for(const [period,n] of [["day",2],["five",5],["week",5],["all",6]])
    assert.equal(chart.snapshotView(period,snap).points.length,n);
  const old=m.model(fear,{...score,history:readings},now);
  assert.equal(chart.snapshotView("day",old).points.length,1);
  assert.equal(old.previous,null);
});

test("Only a missing or stale VIX day is marked unavailable",()=>{
  const now=Date.parse("2026-12-14T15:40:00Z");
  const config=vix;
  const use=(s,p="day")=>chart.missingDay(config,p,s,now);
  assert.equal(use(null),true);
  for(const p of ["five","week","all"])assert.equal(use(null,p),false);
  assert.equal(chart.missingDay(fear,"day",null,now),false);
  const state={series:true,key:"2026-12-14",points:[[now/1000-60,22.65]]};
  assert.equal(use(state),false);
  assert.equal(use({...state,points:[[now/1000-1260,22.65]]}),true);
  assert.equal(use({...state,key:"2026-12-11",points:[[Date.parse("2026-12-11T21:15Z")/1000,23.25]]}),true);
});

test("Timed volatility readings keep the actual seconds, prior close and separate close history",()=>{
  const t=1797260866, at=(t+2400)*1000;
  const raw={source:"Feargreedflow",key:"2026-12-14",points:[[t,22.56]],fetched:t+2250};
  const friday=m.model(vix,base,at);
  const x=chart.withReading(vix,friday,raw,at);
  assert.equal(x.time,t*1000);
  assert.equal(x.value,22.56);
  assert.equal(x.previous.value,23.25);
  assert.equal(x.status,"stale");
  assert.equal(chart.view("five",x.history,raw,at).value,23.25);
  assert.equal(chart.withReading(vix,friday,raw,at+10800000),friday);
  assert.equal(chart.withReading(vix,friday,{...raw,key:"2026-12-11"},at),friday);
  assert.equal(chart.withReading(vix,friday,{...raw,points:[[t,50],[t,50]]},at),friday);
});

test("Two measured readings advance the card without rewriting the prior close",()=>{
  const t=1797261811, at=(t+1800)*1000;
  const raw={source:"Feargreedflow",key:"2026-12-14",points:[[1797260866,22.56],[t,22.32]],fetched:t+1790};
  const friday=m.model(vix,base,at);
  const x=chart.withReading(vix,friday,raw,at);
  const day=chart.view("day",friday.history,raw,at);
  assert.equal(day.points.length,2);
  assert.equal(day.delta,-0.93);
  assert.equal(x.closingStatus,"current");
  assert.equal(x.status,"stale");
  assert.equal(x.change.toFixed(2),"-0.04");
  assert.equal(x.value,day.value);
  assert.equal(chart.view("five",friday.history,raw,at).value,23.25);
});

test("Both index charts display Berlin civil time, including mismatched DST transitions",()=>{
  for(const [stamp,expected] of [
    ["2026-12-14T15:23:31Z","14.12.2026 · 16:23"],
    ["2026-12-14T15:39:00Z","14.12.2026 · 16:39"],
    ["2026-07-14T13:30:00Z","14.07.2026 · 15:30"],
    ["2026-03-16T13:30:00Z","16.03.2026 · 14:30"],
    ["2026-10-28T13:30:00Z","28.10.2026 · 14:30"],
    ["2026-12-10T23:15:00Z","11.12.2026 · 00:15"]
  ])assert.equal(chart.displayStamp(Date.parse(stamp)/1000),expected+" Uhr (Berlin)");
});
