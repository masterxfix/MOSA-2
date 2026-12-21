"use strict";

// Only compare like-for-like observations: one instrument, date and horizon.
const minutes=[5,15,30,60];
function ready(h,n){
  return h?.ready?.includes(n)??(n===60&&h?.done===true);
}
function series(item,i,side,n){
  const p=item.starts?.[i]?.[side]?.[n]??(side==="us"&&n===60?item.pairs?.[i]:null);
  return Number.isFinite(p?.after)?p:null;
}
function movement(rows,hours,stat){
  const samples=rows.flatMap(r=>r.pairs.filter(Boolean));
  const stats=pairs=>({n:pairs.length,before:stat(pairs.map(p=>Math.abs(p.before))),after:stat(pairs.map(p=>Math.abs(p.after)))});
  const days=hours.map((h,d)=>stats(rows.map(r=>r.pairs[d]).filter(Boolean)));
  const possible=hours.filter(h=>h.done&&h.session).length*rows.length;
  const same=samples.filter(p=>p.before*p.after>0).length;
  const opposite=samples.filter(p=>p.before*p.after<0).length;
  return {days,possible,same,opposite,...stats(samples)};
}

function openingStudy(rows,data,scope,cut,calendar,stat,options={}){
  const market=options.market??"us",both=market==="both";
  const days=data.dates.slice(0,cut+1).map((date,i)=>{
    const us=data.hours?.[i],de=us?.de;
    const usOpen=calendar?.session(date)??null;
    const session=market==="us"?usOpen:market==="de"?de?.session??null:
      de?.session===false||usOpen===false?false:de?.session&&usOpen?true:null;
    return {de,us,session,clock:market==="de"?de:us};
  });
  const last=days[cut],clock=last.clock;
  // Follow the latest completed horizon until a duration is pinned by the user.
  const n=options.minutes??(data.running&&cut===data.through&&last.session?
    minutes.filter(t=>ready(clock,t)).at(-1)??5:60);
  const hours=days.map(h=>({time:h.clock?.time,session:h.session,done:ready(h.clock,n)&&(!both||ready(h.de,n))}));
  const map=new Map(data.items.map(item=>[item.isin,item]));
  for(const r of rows){
    const item=map.get(r.isin);
    r.opening={market,n};
    r.moves=hours.map((h,i)=>{
      if(!h.session||!h.done)return null;
      if(!both)return series(item,i,market,n);
      const de=series(item,i,"de",n),us=series(item,i,"us",n);
      return de&&us?{before:de.after,after:us.after}:null;
    });
    r.pairs=r.moves.map(p=>Number.isFinite(p?.before)?p:null);
  }
  const ref=r=>market==="de"?r.reference==="XETR":r.us;
  const groups=[rows,rows.filter(ref),rows.filter(r=>!ref(r))].map(group=>movement(group,hours,stat));
  const today=hours[cut],model=data.model?.[cut];
  const impact=scope==="depot"&&today.session&&today.done&&model?.total===rows.length?
    model.starts?.[n]?.[market]??null:null;
  const strongest=both?null:rows.reduce((best,row)=>{
    const score=Math.abs(row.moves[cut]?.after);
    return score>Math.abs(best?.moves[cut]?.after??0)?row:best;
  },null);
  return {hours,groups,opening:{market,n,cut,impact,strongest,usTime:last.us?.time,deTime:last.de?.time,
    time:today.time,auto:options.minutes==null}};
}
module.exports={openingStudy,minutes};
