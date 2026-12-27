"use strict";

const { node,button,pct,sign,words }=require("./weekCharts");
const { weekDays }=require("./format");

const pointsFormat=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:"exceptZero"});
const formatPoints=n=>Math.abs(n)<.005?(n<0?"−":"+")+"<0,01":pointsFormat.format(n);

// Read the already cut series, independently of table sort, quote currency or holdings.
// Compare only complete paths. Missing days never count as quiet days.
function podium(rows,cut){
  const n=cut+1-(rows[0]?.closed?.filter(Boolean).length??0);
  const complete=rows.filter(r=>Number.isFinite(r.rate)&&r.daily.length===cut+1&&(r.sessions??r.daily).every(Number.isFinite));
  const result={total:rows.length,covered:complete.length,n,gold:[],silver:[],loser:[]};
  if(complete.length<2)return result;
  const scores=complete.filter(r=>r.rate!==0).map(r=>{
    const same=(r.sessions??r.daily).filter(v=>Math.sign(v)===Math.sign(r.rate)).length;
    const points=100*r.rate*(0.8+0.2*same/n);
    return {r,same,points};
  }).filter(x=>x.points!==0).sort((a,b)=>b.points-a.points||a.r.name.localeCompare(b.r.name,"de"));
  const gains=scores.filter(x=>x.points>0),losses=scores.filter(x=>x.points<0);
  const tie=(a,b)=>formatPoints(a.points)===formatPoints(b.points);
  result.gold=gains.filter(p=>tie(p,gains[0]));
  const second=gains[result.gold.length];
  if(second)result.silver=gains.filter(p=>tie(p,second));
  result.loser=losses.filter(p=>tie(p,losses.at(-1)));
  return result;
}

const steps=[["silver","Silber","2"],["gold","Gold","1"],["loser","Loser","↓"]];
function stand(key,name,mark,group,n,comparable){
  const tier=node("div","wk-tier wk-tier-"+key+(group.length?"":" wk-vacant"));
  const emblem=node("span","wk-emblem",group.length?mark:"–");
  emblem.setAttribute("aria-hidden","true");
  for(const side of ["left","right"]){
    const sprig=node("span","wk-sprig "+side);
    for(let i=0;i<6;i++)sprig.append(node("i"));
    emblem.append(sprig);
  }
  const cap=node("div","wk-cap");
  cap.append(emblem,node("span","wk-metal",name));
  tier.append(cap);
  if(!group.length){
    const reason=!comparable?"Offen":key==="loser"?"Kein Verlust":key==="silver"?"Kein weiterer Gewinn":"Kein Gewinn";
    tier.append(node("span","wk-no-prize",reason));
  }
  for(const {r,same} of group){
    const link=button("wk-athlete");
    link.dataset.podiumIsin=r.isin;
    const direction=r.rate>0?"Plus":"Minus";
    const detail=pct(r.rate)+" · "+same+" von "+n+(n===1?" Tag":" Tagen")+" im "+direction;
    link.title=r.name+" · "+detail+" · Zeile öffnen";
    link.setAttribute("aria-label",name+" · "+link.title);
    const title=node("span","wk-podium-name");
    title.append(node("span","wk-long-name",r.name),node("span","wk-tiny-name",r.alias));
    const facts=node("span","wk-podium-facts");
    const count=node("span","wk-count");
    count.append(node("span","wk-long-name",same+"/"+n+(n===1?" Tag":" Tage")+" im "+direction),
      node("span","wk-tiny-name",same+"/"+n+(r.rate>0?" ↑":" ↓")));
    facts.append(node("span",sign(r.rate),pct(r.rate)),count);
    link.append(title,facts);tier.append(link);
  }
  const step=node("div","wk-plinth");
  const score=node("span","wk-result",group.length?formatPoints(group[0].points):"—");
  if(group.length)score.append(node("span",""," Pkt."));
  step.append(score);tier.append(step);
  return tier;
}

function renderPodium(el,rows,cut){
  const target=el("podium"),status=el("podium-coverage");
  const model=podium(rows,cut),comparable=model.covered>=2;
  status.textContent=words[cut]+" · "+model.covered+"/"+model.total+(comparable?" gewertet":" vollständig · mind. 2 nötig");
  status.title="Vollständige Tagesänderungen bis "+weekDays[cut];
  const selection=steps.map(([k])=>model[k].map(p=>p.r.isin).join("/")).join("|");
  const before=target.dataset.awards;
  const focus=document.activeElement?.dataset?.podiumIsin;
  target.replaceChildren(...steps.map(([k,name,mark])=>stand(k,name,mark,model[k],model.n,comparable)));
  target.dataset.awards=selection;
  if(focus){
    const next=target.querySelector('[data-podium-isin="'+CSS.escape(focus)+'"]');
    (next||el("replay")).focus({preventScroll:true});
  }
  if(before!==undefined&&before!==selection&&target.animate&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
    target.animate([{opacity:.55,transform:"translateY(5px)"},{opacity:1,transform:"translateY(0)"}],{duration:280,easing:"ease-out"});
  }
}
module.exports={podium,renderPodium};
