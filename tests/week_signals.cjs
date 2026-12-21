"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {summarize}=require("../assets/js/isin/weekModel");
const {signals,streak}=require("../assets/js/isin/weekSignals");
const calendar=require("../assets/js/market_indicators.js");
const dates=["14","15","16","17","18"].map(d=>"2026-12-"+d);
const hours=dates.map(()=>({time:"15:30",done:true}));
const src=(i,counts,reference=null,n=10)=>({name:"Asset "+i,isin:"AA000000000"+i,tracking:"depot",reference,
  prior_close:100,quotes:counts.map(v=>v==null?null:{first:100,last:100+v,count:2,low:80,high:130}),
  volume:dates.map(()=>({pieces:n,venues:{XGAT:n}})),
  pairs:dates.map(()=>({before:-.02,after:.03}))});
function read(items,cut=4,extra={},scope="depot",cal=calendar){
  const m=summarize(items,scope,cut);
  const out=signals(m,{items,dates,hours,...extra},scope,cut,cal);
  return {...out,m};
}
const close=(v,n)=>assert.ok(Math.abs(v-n)<1e-10,[v,n].join(" != "));
const all=[src(1,[2,5,4,8,29],"XNAS",100),src(2,[1,3,7,10,27],"XNYS",80),
  src(3,[3,8,9,16,19],"XHKG"),src(4,[2,2,2,2,6]),src(5,[4,-2,-3,-4,-7])];

test("Tied ranks use the Monday baseline, independently of daily moves and sorting",()=>{
  const s=read(all);
  assert.deepEqual(s.leaders[0].ranks,[3,2,3,3,1]);
  assert.deepEqual(s.leaders[1].ranks,[5,3,2,2,2]);
  assert.equal(s.leaders[1].streak,5);
  assert.equal(s.leaders[4].streak,-4);
  assert.equal(streak([.1,null,.05,.22]),2);assert.equal(streak([-.2,-.1,0]),0);
  assert.equal(streak([.4,null]),0);
});
test("Median, excluded leaders and volume use separate ranking criteria",()=>{
  const s=read(all);close(s.median,.19);close(s.trimmed[2],-.005);
  close(s.volumeShare,180/210);close(s.equalContribution,.112);close(s.usMean,.28);
  assert.equal(s.known,3);
  const even=read(all.slice(0,4));close(even.median,.23);
  const tiny=read([all[0]]);assert.equal(tiny.trimmed[0],null);assert.equal(tiny.volumeShare,null);
});
test("Replay uses only the requested day's position model, ranks and pairs",()=>{
  const model=dates.map((d,i)=>({total:5,covered:5,weight:.1*i}));
  const s=read(all,1,{model});
  assert.equal(s.leaders[0].reference,"XHKG");assert.equal(s.leaders[0].ranks.length,2);
  assert.equal(s.groups[0].n,10);assert.equal(s.groups[1].n,4);assert.equal(s.model.weight,.1);
  assert.equal(read(all,4,{model},"all").model,null);
  assert.equal(read(all,4,{model:[{total:4}]}).model,null);
});
test("Absolute pre/post movement counts only matched observations and leaves missing data blank",()=>{
  const items=structuredClone(all);
  items[0].pairs[1].after=null;items[1].pairs[2]=null;items[0].pairs[2]=null;
  items[0].pairs[0].before=.02;items[1].pairs[0].after=-.03;
  const s=read(items,2);assert.equal(s.groups[1].n,3);
  assert.equal(s.groups[0].n,12);assert.equal(s.groups[1].possible,6);
  close(s.groups[1].before,.02);close(s.groups[1].after,.03);assert.equal(s.groups[1].days[2].after,null);
  assert.equal(s.groups[2].n,9);
});
test("Exclude Christmas, unfinished windows and absent exchange calendars",()=>{
  const days=["21","22","23","24","25"].map(d=>"2026-12-"+d);
  const s=read(all,4,{dates:days});assert.equal(s.groups[0].n,20);
  assert.equal(s.leaders[0].pairs[4],null);
  const incomplete=read(all,1,{hours:[hours[0],{done:false}]});
  assert.equal(incomplete.groups[0].n,5);assert.equal(incomplete.groups[0].possible,5);
  assert.equal(read(all,4,{},"depot",null).groups[0].n,0);
});
test("No inference from US prefixes or ETF holdings, no inventing quotes",()=>{
  const a=src(8,[null,2,3,4,5]);a.isin="US0000000008";a.prior_close=null;a.volume=Array(5).fill(null);
  const s=read([a]);assert.equal(s.us.length,0);assert.equal(s.leaders.length,0);
  assert.equal(s.equalContribution,null);assert.equal(s.median,null);
  assert.deepEqual(s.m.rows[0].ranks,[null,null,null,null,null]);
});
test("Median of absolute moves resists outliers and also switches the daily comparison",()=>{
  const items=structuredClone(all).slice(0,3);
  items[0].pairs[0].after=-.6;
  items[1].pairs[0].after=.01;
  items[2].pairs[0].after=-.01;
  const m=summarize(items,"depot",0);
  const a=signals(m,{items,dates,hours},"depot",0,calendar,"median");
  close(a.groups[0].after,.01);close(a.groups[0].days[0].after,.01);
  close(a.groups[1].after,.305);
  assert.ok(a.groups[0].after<a.groups[0].before);
  const b=signals(m,{items,dates,hours},"depot",0,calendar);
  assert.ok(b.groups[0].after>b.groups[0].before);assert.equal(a.groups[0].n,b.groups[0].n);
});
test("First quote on Tuesday makes a weekly rank but cannot fill Monday's gap",()=>{
  const item=src(8,[null,2,3,4,5]);
  const s=read([item]);
  assert.deepEqual(s.m.rows[0].ranks,[null,1,1,1,1]);
  assert.deepEqual(s.m.rows[0].daily.slice(0,2),[null,null]);
  close(s.m.rows[0].rate,.05);
});
test("Direct comparison matches instrument and day, protects gaps, holidays and partial sessions",()=>{
  const data=structuredClone(all.slice(0,3));
  const pair=after=>({after,before:null});
  const dates=["2026-12-21","2026-12-22","2026-12-23","2026-12-24","2026-12-25"];
  const hours=dates.map((d,i)=>({ready:[5],de:{session:i!==3,ready:[5]}}));
  for(const item of data)item.starts=dates.map(()=>({de:{5:pair(.05)},us:{5:pair(-.02)}}));
  data[0].starts[0].de={};
  data[0].starts[1].us={};
  data[1].starts[0].de[5]=pair(0);
  data[1].starts[1].us[5]=pair(.1);
  const read=(market,cut=4)=>signals(summarize(data,"depot",cut),{dates,hours,items:data},"depot",cut,calendar,"mean",{minutes:5,market});
  const both=read("both"),a=both.groups[0];
  assert.equal(a.possible,9);assert.equal(a.n,7);
  assert.equal(a.same,1);assert.equal(a.opposite,5);
  close(a.before,.30/7);close(a.after,.22/7);
  assert.equal(read("both",0).groups[0].n,2);
  assert.equal(read("de").groups[0].n,0);
  assert.equal(read("de").opening.strongest.name,data[0].name);
  assert.equal(read("us").opening.strongest,null);
  assert.equal(both.opening.impact,null);
});
test("A German holiday leaves US evaluation intact and the Xetra group is independent of US references",()=>{
  const items=structuredClone(all);
  const hours=dates.map((date,i)=>({time:"14:30",ready:[30],de:{session:i!==1,time:"09:00",ready:[30]}}));
  for(const item of items)item.starts=dates.map(()=>({de:{30:{before:-.02,after:.01}},us:{30:{before:.015,after:.04}}}));
  const read=market=>signals(summarize(items,"depot",4),{dates,hours,items},"depot",4,calendar,"mean",{market,minutes:30});
  items[4].reference="XETR";
  assert.equal(read("de").groups[1].n,4);
  assert.equal(read("us").groups[1].n,10);
  assert.equal(read("both").groups[0].n,20);
  assert.equal(read("de").groups[0].n,20);
  assert.equal(read("us").groups[0].n,25);
});
