"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {podium}=require("../assets/js/isin/weekPodium");
const {summarize}=require("../assets/js/isin/weekModel");
const row=(name,rate,daily)=>({name,rate:rate==null?null:rate/100,daily});
const names=group=>group.map(x=>x.r.name);
const up=[1,1,1,1,1];
const down=up.map(n=>-n);

test("Full 14-row example balances changes and consistency with no dependence on names or sort",()=>{
  const data=[
    [29.18,-1,1,-1,1,1],[27.18,-1,1,1,1,1],[19.24,-1,1,-1,1,1],[6.22,1,-1,1,-1,1],
    [1.75,-1,-1,1,1,1],[1.29,-1,-1,1,1,1],[-1.2,-1,1,0,-1,1],[-1.32,1,-1,1,-1,-1],
    [-2.67,-1,-1,1,-1,-1],[-3.12,-1,-1,-1,1,-1],[-3.32,-1,1,-1,-1,-1],[-4.47,1,-1,-1,1,1],
    [-5.32,-1,-1,1,1,-1],[-6.17,1,-1,-1,1,-1]];
  const rows=data.map(([rate,...signs],i)=>row("Title "+(i+1),rate,signs));
  const result=podium(rows,4);
  assert.deepEqual(names(result.gold),["Title 1"]);
  assert.deepEqual(names(result.silver),["Title 2"]);
  assert.deepEqual(names(result.loser),["Title 14"]);
  assert.deepEqual([result.gold,result.silver,result.loser].map(g=>g[0].points.toFixed(2)),["26.85","26.09","-5.68"]);
  assert.deepEqual(result,podium([...rows].reverse(),4));assert.equal(result.covered,14);
});
test("Empty stairs if one-sided or flat, no losing title wins gold",()=>{
  const pos=podium([row("A",5,up),row("B",6,up)],4);
  assert.equal(pos.loser.length,0);
  const neg=podium([row("C",-3,down),row("B",-6,down)],4);
  assert.equal(neg.gold.length+neg.silver.length,0);
  assert.deepEqual(names(neg.loser),["B"]);
  const flat=podium([row("A",0,[0]),row("B",0,[0])],0);
  assert.deepEqual([...flat.gold,...flat.silver,...flat.loser],[]);
});
test("An absent observation disqualifies, a flat day stays in the divisor",()=>{
  const s=podium([row("A",20,[1,null,1]),row("B",6,[1,0,1]),row("C",-6,[-1,0,-1]),
    row("D",null,[-1,-1,1]),row("E",15,[1,1,NaN])],2);
  assert.equal(s.covered,2);assert.equal(s.total,5);
  assert.equal(s.gold[0].same,2);assert.equal(s.gold[0].points.toFixed(2),"5.60");
  assert.equal(s.loser[0].points.toFixed(2),"-5.60");assert.deepEqual(s.silver,[]);
  assert.deepEqual(podium([row("A",3,[1])],0).gold,[]);
});
test("Tied scores share a step and the next distinct positive score is silver",()=>{
  const s=podium([row("Q",6,[1,-1]),row("P",5.4,[1,1]),row("R",2,[1,1]),
    row("Y",-2,[-1,-1]),row("X",-2,[-1,-1])],1);
  assert.deepEqual(names(s.gold),["P","Q"]);assert.deepEqual(names(s.silver),["R"]);
  assert.deepEqual(names(s.loser),["X","Y"]);
  const small=podium([row("A",.001,[1]),row("B",-.002,[-1])],0);
  assert.equal(small.gold.length,1);assert.equal(small.loser.length,1);
});
test("Replay and watchlist never leak later changes or out-of-scope titles into the scores",()=>{
  const stock=(name,prices,tracking="invested")=>({name,isin:name,tracking,
    prior_close:100,quotes:prices.map(last=>({first:100,last,high:130,low:70,count:4})),volume:[null,null,null,null,null]});
  const all=[stock("A",[110,80,90,120,125]),stock("B",[98,110,120,110,90]),stock("C",[120,130,140,150,160],"watch")];
  const pick=(cut,scope)=>podium(summarize(all,scope,cut).rows,cut);
  assert.deepEqual(names(pick(0,"depot").gold),["A"]);
  assert.deepEqual(names(pick(1,"depot").gold),["B"]);
  assert.deepEqual(names(pick(4,"all").gold),["C"]);
  assert.deepEqual(names(pick(4,"depot").loser),["B"]);
});

test("One small decline retains 90% of a two-day gain and the rule mirrors for losses",()=>{
  const s=podium([row("DRO",12.54,[8.32,3.89]),row("OHB",4.37,[4.62,-.23]),
    row("FRE",3.38,[.91,2.45]),row("Loss",-4.37,[-4.62,.23])],1);
  assert.deepEqual(names(s.gold),["DRO"]);
  assert.deepEqual(names(s.silver),["OHB"]);
  assert.equal(s.silver[0].points.toFixed(2),"3.93");
  assert.equal(s.loser[0].points.toFixed(2),"-3.93");
});
