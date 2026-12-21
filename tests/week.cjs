"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {summarize,ordered}=require("../assets/js/isin/weekModel");
const quote=(first,last,low=Math.min(first,last),high=Math.max(first,last))=>({first,last,low,high,count:2});
const vol=(x,y)=>({venues:{XGAT:x,XFRA:y},pieces:x+y,partial:y===0});
const a={isin:"AA0000000001",name:"Alpha AG",prior_close:100,asset_class:"equity",tracking:"depot",
  quotes:[quote(100,110,93,115),quote(114,121),quote(120,105),quote(101,108),quote(110,120)],
  volume:[vol(3,10),vol(7,30),null,vol(1,0),vol(0,0)]};
const b={...a,name:"Beta PLC",prior_close:10,isin:"BB0000000001",tracking:"watch",
  quotes:[quote(10,9),null,null,quote(9,8),quote(8,7)],volume:[null,null,null,null,vol(3,6)]};
const c={...a,name:"Gamma",prior_close:null,isin:"CC0000000001",quotes:[null,...b.quotes.slice(1)],volume:Array(5).fill(null)};
test("Pre-week close and Friday finish count for the whole week",()=>{
  const m=summarize([a,b,c],"all");
  assert.equal(m.rows[0].rate,.2);assert.equal(m.rows[1].rate,-.3);
  assert.equal(m.rows[2].rate,null);assert.equal(m.covered,2);
  assert.equal(m.up,1);assert.equal(m.down,1);
  assert.ok(Math.abs(m.mean+.05)<1e-10);
  assert.equal(m.scale,.3);
  assert.equal(m.rows[1].daily[3],null);
  assert.equal(m.rows[0].daily[1],.1);
  assert.equal(m.rows[0].low,-.07);assert.equal(m.rows[0].high,.21);
});
test("Missing data does not become zero, confirmed zero stays zero",()=>{
  const m=summarize([a,b,c],"depot");
  assert.deepEqual(m.days.map(d=>d.pieces),[13,37,null,1,0]);
  assert.equal(m.pieces,51);assert.equal(m.partial,2);
  assert.equal(m.reported,4);assert.equal(m.rows[1].pieces,null);
  assert.equal(summarize([c],"depot").pieces,null);
  assert.equal(summarize([b],"depot").mean,null);
});
test("Replay cuts off later observations, amounts, high and low",()=>{
  const m=summarize([a,b],"depot",0);
  assert.equal(m.rows[0].high,.15);assert.equal(m.pieces,13);
  assert.equal(m.rows[0].rate,.1);assert.equal(m.days.length,1);
  assert.equal(summarize([a,b],"watch",3).pieces,null);
  assert.equal(summarize([a,b],"all",3).pieces,51);
  assert.equal(summarize([a,b],"all").pieces,60);
});
test("The venue totals match the visible stocks and days",()=>{
  const m=summarize([a,b,c],"all");
  assert.equal(m.venues[0].name,"Frankfurt");assert.equal(m.venues[0].pieces,46);
  assert.equal(m.venues[1].pieces,14);
  assert.throws(()=>summarize([{...a,volume:[{pieces:42,venues:{XFRA:23}}]}],"all"),/mismatch/);
});
test("Both sort directions place missing comparisons last",()=>{
  const {rows}=summarize([b,c,a],"all");
  assert.deepEqual(ordered(rows,"rate",-1).map(r=>r.name),["Alpha","Beta","Gamma"]);
  assert.deepEqual(ordered(rows,"rate",1).map(r=>r.name),["Beta","Alpha","Gamma"]);
  assert.equal(ordered(rows,"pieces",-1)[0].isin,a.isin);
  assert.equal(ordered(rows,0,1)[0].isin,b.isin);
});
test("Display one venue for multiple market codes and keep the original coverage",()=>{
  const joint={...a,volume:[{venues:{XGAT:8,XGRM:12},pieces:20,partial:true,unconfirmed:["XGRM"]},null,null,null,null]};
  const m=summarize([joint],"all");
  assert.deepEqual(m.venues,[{name:"Tradegate",mic:"XGAT / XGRM",pieces:20,partial:1,reported:2}]);
  assert.deepEqual(m.rows[0].venues,["XGAT","XGRM"]);
});
test("A single Monday print captures the opening gap without becoming a synthetic prior",()=>{
  const item={...a,quotes:[{...quote(113,113),count:1},quote(113,114)]};
  const r=summarize([item],"depot",0).rows[0];
  assert.equal(r.rate,.13);assert.equal(r.daily[0],.13);
  assert.equal(r.low,.13);assert.equal(r.high,.13);
  const tuesday=summarize([item],"depot",1).rows[0];
  assert.equal(tuesday.daily[1],1/113);assert.equal(tuesday.rate,.14);
  const noMonday=summarize([{...item,quotes:[null,quote(112,114)]}],"depot",1).rows[0];
  assert.equal(noMonday.rate,.14);assert.deepEqual(noMonday.daily,[null,null]);
  assert.equal(summarize([{...a,prior_close:null}],"depot",0).covered,0);
});

test("Euro ranking uses daily cents, separates absent and zero, and suppresses unpriced subtotals",()=>{
  const x={...a,volume:[{...vol(3,10),turnover:{cents:1599}},null,
    {...vol(0,0),turnover:{cents:0}},{...vol(1,0),turnover:{cents:301}},vol(2,2)]};
  const y={...b,volume:[vol(0,0),null,null,null,null]};
  const rows=summarize([x,y,c],"all",3).rows;
  assert.equal(rows[0].turnover,1900);
  assert.equal(rows[0].incomplete,true);
  assert.equal(rows[1].turnover,0);
  assert.equal(rows[2].turnover,null);
  assert.equal(ordered(rows,"turnover",1).at(-1).turnover,null);
  assert.equal(ordered(rows,"turnover",-1).at(-1).turnover,null);
  assert.equal(summarize([x],"all",0).rows[0].turnover,1599);
  assert.equal(summarize([x],"all",4).rows[0].turnover,null);
});
