"use strict";

const { ordered, change }=require("./weekModel");
const mean=a=>a.length?a.reduce((s,n)=>s+n,0)/a.length:null;
const midpoint=a=>{
  if(!a.length)return null;
  const sorted=[...a].sort((x,y)=>x-y);
  return (sorted[Math.floor(a.length/2)]+sorted[Math.floor((a.length-1)/2)])/2;
};
const usMic=mic=>mic==="XNYS"||mic==="XNAS";

function streak(series){
  const direction=Math.sign(series.at(-1)??0);
  let length=0;
  if(direction)for(let i=series.length-1;i>=0&&Math.sign(series[i])===direction;i--)length++;
  return direction*length;
}

// Compare each day's LAST price with the same Monday baseline. Ties share a place.
function ranks(rows,cut){
  for(const row of rows){
    row.ranks=Array(cut+1).fill(null);
    row.streak=streak(row.daily);
    row.path=row.quotes.map((q,i)=>i===0&&q?.count<2?null:change(q?.last,row.base));
  }
  for(let d=0;d<=cut;d++){
    const sorted=rows.filter(r=>r.path[d]!=null).sort((a,b)=>b.path[d]-a.path[d]);
    let rank=0;
    sorted.forEach((r,i)=>{
      if(r.path[d]!==sorted[i-1]?.path[d])rank=i+1;
      r.ranks[d]=rank;
    });
  }
}

function movement(rows,hours,stat){
  const samples=rows.flatMap(r=>r.pairs.filter(Boolean));
  const days=hours.map((h,d)=>{
    const pairs=rows.map(r=>r.pairs[d]).filter(Boolean);
    return {n:pairs.length,before:stat(pairs.map(p=>Math.abs(p.before))),after:stat(pairs.map(p=>Math.abs(p.after)))};
  });
  return {days,n:samples.length,possible:hours.filter(h=>h.done&&h.session).length*rows.length,
    before:stat(samples.map(p=>Math.abs(p.before))),after:stat(samples.map(p=>Math.abs(p.after)))};
}

function signals(m,data,scope,cut,calendar,measure="mean"){
  const map=new Map(data.items.map(item=>[item.isin,item]));
  const hours=data.dates.slice(0,cut+1).map((date,i)=>({...data.hours?.[i],session:calendar?.session(date)??null}));
  for(const r of m.rows){
    const item=map.get(r.isin);
    r.reference=item.reference;
    r.us=usMic(r.reference);
    r.pairs=hours.map((h,i)=>{
      const p=item.pairs?.[i];
      return h.session&&h.done&&Number.isFinite(p?.before)&&Number.isFinite(p?.after)?p:null;
    });
  }
  ranks(m.rows,cut);
  const leaders=ordered(m.rows,"rate",-1).filter(r=>r.rate!=null);
  const rates=leaders.map(r=>r.rate),n=rates.length;
  const median=midpoint(rates);
  const trimmed=[1,2,3].map(k=>mean(rates.slice(k)));
  const active=ordered(m.rows,"pieces",-1).filter(r=>r.pieces!=null).slice(0,2);
  const volumeShare=active.length===2&&m.pieces?(active[0].pieces+active[1].pieces)/m.pieces:null;
  const us=m.rows.filter(r=>r.us),others=m.rows.filter(r=>!r.us);
  const known=m.rows.filter(r=>r.reference).length;
  const scored=us.filter(r=>r.rate!=null);
  const equalContribution=scored.length&&n?scored.reduce((s,r)=>s+r.rate,0)/n:null;
  const usMean=mean(scored.map(r=>r.rate));
  const groups=[m.rows,us,others].map(rows=>movement(rows,hours,measure==="median"?midpoint:mean));
  const model=scope==="depot"&&data.model?.[cut]?.total===m.rows.length?data.model[cut]:null;
  return {leaders,median,trimmed,active,volumeShare,us,known,groups,hours,measure,equalContribution,usMean,model};
}
module.exports={signals,streak};
