"use strict";

const {volumeFormat}=require("./format");
const key="mosa2-volume-view-v1";
const fmt=n=>volumeFormat.format(n);
const valid=n=>Number.isSafeInteger(n)&&n>=0;
let memory=false;

// A single browser preference for every instrument. A blocked store is optional.
function volumeSwitch(term,signal,redraw) {
  try {memory=localStorage.getItem(key)==="flow";} catch {}
  const group=document.createElement("span");
  group.className="volume-switch";
  group.setAttribute("role","group");
  group.setAttribute("aria-label","Volumenansicht für alle Wertpapiere");
  let flow=memory;
  const buttons=["Heute / Vortag","Kauf / Verkauf"].map((label,index)=>{
    const button=document.createElement("button");
    button.type="button";
    button.textContent=label;
    button.title=index?"Heute · geschätzte Handelsrichtung je Viertelstunde":"Tagesvolumen mit dem vorigen Handelstag vergleichen";
    button.addEventListener("click",()=>{
      if(flow===Boolean(index))return;
      memory=flow=Boolean(index);
      try {localStorage.setItem(key,flow?"flow":"days");} catch {}
      mark();
      redraw();
    },{signal});
    group.append(button);
    return button;
  });
  function mark(){
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(flow===Boolean(i))));
  }
  mark();
  term.className="volume-caption";
  term.append(group);
  return ()=>flow;
}

// Only today's pieces may acquire a side. Untimed pieces stay in the totals.
function directionProfile(today,mic) {
  const hk=mic==="XHKG"?today?.hkProfile:null;
  const total=today?.venues?.[mic]??hk?.sum;
  const bins=today?.intervals?.[mic];
  const directions=today?.directions?.[mic];
  const series=[{},{},{}];
  let buy=0,sell=0,timed=0;
  if(valid(total)){
    for(const [slot,qty] of Object.entries(bins??{})){
      if(!valid(qty)||!qty)continue;
      timed+=qty;
      const side=directions?.[slot];
      const ok=valid(side?.buy)&&valid(side?.sell)&&side.buy+side.sell<=qty;
      const up=ok?side.buy:0,down=ok?side.sell:0;
      series[0][slot]=up;
      series[1][slot]=down;
      series[2][slot]=qty-up-down;
      buy+=up;sell+=down;
    }
  }
  if(timed>total)return {series:[{},{},{}],buy:0,sell:0,unknown:total,timed:0,total};
  return {series,buy,sell,unknown:valid(total)?total-buy-sell:null,timed,total};
}

function splitText(buy,sell,unknown) {
  if(!buy && !sell)return "Ohne Richtung "+fmt(unknown)+" Stk.";
  return "Kauf "+fmt(buy)+" · Verkauf "+fmt(sell)+" · Ohne Richtung "+fmt(unknown)+" Stk.";
}
function barText(profile,slot) {
  const [up,down,open]=profile.series;
  return splitText(up[slot],down[slot],open[slot])+" · geschätzt";
}
function flowCaption(profile) {
  const {buy,sell,unknown,total,timed}=profile;
  const info=document.createElement("small");
  info.className="volume-flow-caption";
  if(!valid(total))info.textContent="Heute keine Meldung";
  else if(!total)info.textContent="Kein Umsatz";
  else if(!timed)info.textContent="Nur Tagesstand · ohne Richtung";
  else if(!buy&&!sell)info.textContent="Keine Richtung zugeordnet";
  else {
    const coverage=((buy+sell)/total).toLocaleString("de-DE",{style:"percent",maximumFractionDigits:1});
    for(const [cls,text] of [["buy","↑ "+fmt(buy)],["sell","↓ "+fmt(sell)],["unknown","• "+fmt(unknown)]]){
      const amount=document.createElement("span");
      amount.className="volume-"+cls;
      amount.textContent=text;
      info.append(amount);
    }
    const label=document.createElement("span");
    label.textContent=coverage+" zugeordnet";
    info.append(label);
  }
  if(total>0){
    const missing=total-timed;
    info.title=splitText(buy,sell,unknown)+(missing?" · Davon "+fmt(missing)+" ohne Zeitzuordnung":"")+
      (buy+sell?" · Geschätzte Richtung aus Geld/Brief oder Preisfolge · Saldo "+(buy>sell?"+":"")+fmt(buy-sell)+" Stk.":"");
    info.setAttribute("aria-label",info.title);
  }
  return info;
}

function flowLegend(legend,today,profiles,el) {
  const label=el("div","volume-flow-day");
  label.append(el("small","",today?.session_date.split("-").reverse().join(".")??"Heute"),
    el("strong","",valid(today?.pieces)?fmt(today.pieces)+" Stk.":"—"));
  legend.append(label);
  legend.append(el("small","volume-estimate","Richtung geschätzt"));
  const names=["↑ Kauf","↓ Verkauf","• Ohne Richtung"];
  // Only venues that contributed to the reported total belong in this sum.
  // Yesterday-only axes and the separate HK minute overlay remain visible.
  const values=Object.keys(today?.venues??{}).map(mic=>profiles.get(mic));
  const complete=valid(today?.pieces)&&values.every(v=>valid(v?.total))&&
    values.reduce((n,v)=>n+v.total,0)===today.pieces;
  ["buy","sell","unknown"].forEach((side,i)=>{
    const line=el("div","volume-"+side,names[i]);
    if(complete){
      const sum=values.reduce((n,v)=>n+v[side],0);
      line.append(el("span","",i<2&&!values.some(v=>v.buy+v.sell)?"—":fmt(sum)));
    }
    legend.append(line);
  });
  legend.title="Geschätzte Richtung aus Geld/Brief oder Preisfolge. Graue Stücke sind keiner Seite zugeordnet.";
}
module.exports={volumeSwitch,directionProfile,barText,flowCaption,flowLegend};
