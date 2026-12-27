"use strict";

const { listNames } = require("./instruments");
const { volumeAliases }=require("./volume");
const { venueInfo } = require("./marketMetadata");

function change(value, base) {
  return value>0 && base>0 ? (value-base)/base : null;
}
function sum(values) {
  const available=values.filter(Number.isSafeInteger);
  if(!available.length)return null;
  const total=available.reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(total))throw Error("volume range");
  return total;
}

function series(item, cut, closed) {
  const quotes=item.quotes.slice(0,cut+1).map((q,i)=>closed[i]?null:q), volumes=item.volume.slice(0,cut+1);
  const base=item.prior_close, close=quotes.findLast((q,i)=>!closed[i])?.last;
  const rate=change(close,base);
  // A holiday skips a comparison. An absent quote on an open day breaks the chain.
  let previous=base;
  const daily=quotes.map((q,i)=>{
    if(closed[i])return null;
    const value=change(q?.last,previous);
    previous=q?.last;
    return value;
  });
  const sessions=daily.filter((_,i)=>!closed[i]);
  const lows=quotes.filter(Boolean).map(q=>q.low), highs=quotes.filter(Boolean).map(q=>q.high);
  const venues=[...new Set(volumes.flatMap(v=>Object.keys(v?.venues||{})))];
  // Never rank a partial valuation as the value of all the reported pieces.
  const cents=volumes.filter(Boolean).map(v=>v.pieces===0?0:v.turnover?.cents);
  const turnover=cents.every(n=>Number.isSafeInteger(n)&&n>=0)?sum(cents):null;
  return {isin:item.isin, full:item.name, closed, sessions, rawQuotes:item.quotes.slice(0,cut+1), quotes, volumes, base, close, rate, daily, venues,
    low:lows.length?change(Math.min(...lows),base):null, high:highs.length?change(Math.max(...highs),base):null,
    pieces:sum(volumes.map(v=>v?.pieces)), turnover, incomplete:volumes.some((v,i)=>v?v.partial:!closed[i]),
    missing:quotes.some((q,i)=>!closed[i]&&!q)};
}

function summarize(items, scope, cut=4, hours=[]) {
  const closed=Array.from({length:cut+1},(_,i)=>hours?.[i]?.de?.session===false);
  const chosen=items.filter(i=>scope==="all" || (i.tracking==="watch")===(scope==="watch"));
  const names=listNames(chosen.map(i=>({...i,instrument_type:i.asset_class==="equity"?"stock":i.asset_class})));
  const aliases=volumeAliases(Object.fromEntries(names),names);
  const rows=chosen.map(item=>({...series(item,cut,closed),name:names.get(item.isin),alias:aliases.get(item.isin)}));
  const ranked=rows.filter(r=>r.rate!==null);
  const scale=Math.max(.001,...ranked.flatMap(r=>[r.high,-r.low]));
  const mean=ranked.length?ranked.reduce((n,r)=>n+r.rate,0)/ranked.length:null;
  const up=ranked.filter(r=>r.rate>0).length, down=ranked.filter(r=>r.rate<0).length;
  const days=Array.from({length:cut+1},(_,i)=>{
    const rates=rows.map(r=>r.daily[i]).filter(Number.isFinite);
    return {up:rates.filter(d=>d>0).length,down:rates.filter(d=>d<0).length,n:rates.length,
      pieces:sum(rows.map(r=>r.volumes[i]?.pieces)),
      reported:rows.filter(r=>r.volumes[i]).length, partial:rows.filter(r=>r.volumes[i]?.partial).length};
  });
  const pieces=sum(days.map(d=>d.pieces)), amounts=new Map();
  for(const row of rows)for(const v of row.volumes)for(const [mic,n] of Object.entries(v?.venues||{})){
    // Keep distinct session records. Roll up MICs sharing the same display name only for the legend.
    const name=venueInfo(mic).name;
    const entry=amounts.get(name)??{name,mics:new Set(),pieces:0,partial:0,reported:0};
    entry.mics.add(mic);
    entry.pieces+=n;
    entry.reported++;
    if(v.unconfirmed?.includes(mic))entry.partial++;
    amounts.set(name,entry);
  }
  const venues=[...amounts.values()].map(({mics,...v})=>({...v,mic:[...mics].sort().join(" / ")}))
    .sort((a,b)=>b.pieces-a.pieces||a.name.localeCompare(b.name,"de"));
  if(sum(venues.map(v=>v.pieces))!==pieces)throw Error("volume mismatch");
  return {closed,rows,mean,scale,days,pieces,venues,up,down,flat:ranked.length-up-down,covered:ranked.length,
    reported:days.reduce((a,d)=>a+d.reported,0),partial:days.reduce((a,d)=>a+d.partial,0)};
}

function ordered(rows, key, direction) {
  const value=r=>typeof key==="number"?r.daily[key]:r[key];
  return [...rows].sort((a,b)=>{
    const x=value(a),y=value(b);
    if((x==null)!==(y==null))return x==null?1:-1;
    const cmp=typeof x==="string"?x.localeCompare(y,"de"):x-y;
    return cmp*direction || a.name.localeCompare(b.name,"de");
  });
}

module.exports={summarize,ordered,change};
