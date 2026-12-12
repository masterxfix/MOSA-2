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
