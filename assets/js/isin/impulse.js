"use strict";

const { focusPercent, chartDate } = require("./format");
const clock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",timeStyle:"medium"});
const windows=[5,15,30];
const grades=["Unauffällig","Leicht","Auffällig","Stark","Sehr stark"];

// Use real observations from the displayed series. Never interpolate a jump across a gap.
function impulse(quote, now=Date.now()) {
  const end=Math.floor(Date.parse(quote?.market_at)/1000);
  const price=Number(quote?.price);
  const unavailable=reason=>({reason,values:[null,null,null],strength:null,grade:0});
  if (!Number.isFinite(end) || !Number.isFinite(price) || price<=0 || end>now/1000)
    return unavailable("Kein gültiger Kurs");
  if (quote.status==="stale" || now/1000-end>=480 || chartDate.format(now)!==chartDate.format(end*1000))
    return unavailable("Letzter Kurs zu alt");
  const values=windows.map(minutes=>{
    const target=end-minutes*60;
    let distance=minutes===5?120:150, best=null;
    for (const [t,p] of quote.history||[]) {
      const diff=Math.abs(t-target);
      if (!Number.isInteger(t) || diff>distance || t>=end || !(Number(p)>0) || !Number.isFinite(Number(p))) continue;
      if (chartDate.format(t*1000)!==chartDate.format(end*1000)) continue;
      if (best && diff===distance && t<best.time) continue;
      distance=diff;
      best={time:t,ratio:price/Number(p)-1};
    }
    return best;
  });
  const strength=values[0]?Math.abs(values[0].ratio):null;
  const grade=strength===null?0:[.003,.005,.01,.02].filter(x=>strength+1e-12>=x).length;
  return {end,values,strength,grade};
}

function lines(data,full=false) {
  if (data.reason) return data.reason;
  return data.values.map((v,i)=>windows[i]+" Min.  "+(v?focusPercent.format(v.ratio)+
    (full?"  ·  "+clock.format(v.time*1000)+" – "+clock.format(data.end*1000):""):"—")).join("\n");
}

function paintImpulse(cell,data,detail) {
  const {grade,values,end}=data;
  const first=values[0];
  const direction=grade?(first.ratio>0?"up":"down"):"neutral";
  const label=first?grades[grade]:"Kein passender Vergleichskurs";
  const title=data.reason||("5-Minuten-Impuls · "+label+"\n"+lines(data,true));
  if (detail && detail.title!==title) {
    detail.textContent=lines(data);
    detail.title=title;
  }
  if (cell.title===title) return;
  const prior=cell.dataset.direction;
  const fresh=prior && grade>=2 && end>Number(cell.dataset.end) &&
    (prior!==direction || grade>Number(cell.dataset.grade));
  cell.title=title;
  cell.dataset.end=String(end||0);
  cell.dataset.direction=direction;
  cell.dataset.grade=String(grade);
  const arrow=grade===1?(direction==="up"?"↗":"↘"):(direction==="up"?"↑":"↓").repeat(Math.max(0,grade-1));
  cell.textContent=grade?arrow+" "+focusPercent.format(first.ratio):first?"→":"—";
  cell.setAttribute("aria-label",title);
  cell.getAnimations?.().forEach(a=>a.cancel());
  if (fresh && cell.animate && !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    cell.animate([{transform:"scale(1)"},{transform:"scale(1.15)",filter:"brightness(1.3)",offset:.2},
      {transform:"scale(1)"}],{duration:2400,easing:"ease-out"});
}

function ringTrend(data) {
  const first=data.values[0];
  if(!first)return {arrow:"—",label:"Kurs · 5 Min. · "+(data.reason||"Kein Vergleichskurs")};
  const arrow=!data.grade?"→":first.ratio>0?"↑":"↓";
  return {arrow,label:"Kurs · "+lines(data,true).split("\n")[0]+(!data.grade?" · unter 0,3 % Bewegung":"")};
}

module.exports={impulse,lines,paintImpulse,ringTrend};
