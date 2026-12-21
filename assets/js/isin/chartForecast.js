"use strict";

const {fmtPrice,chartDate}=require("./format");
const pilot="DE000A0JBPG2";
const date=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"short",day:"2-digit",month:"2-digit"});
const clock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",timeStyle:"medium"});
const amount=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:4});
const percent=new Intl.NumberFormat("de-DE",{style:"percent",maximumFractionDigits:2});
const positive=v=>Number.isFinite(v)&&v>0;
const day=86400;
const messages={
  history:"Für zehn vollständige Handelstage fehlen noch verwertbare Kurse.",
  quote:"Wartet auf aktuelle PNE-Kurse im regulären Handel.",
  closed:"Kein weiterer Handelstag für einen neuen Wochenvergleich.",
  calendar:"Handelskalender noch offen.",
  unavailable:"Wochenstand derzeit nicht verfügbar."
};

function weeklyPilot(isin,period,portfolio){
  return !portfolio&&isin===pilot&&period==="week";
}

function forecast(data,monday,end){
  if(data?.status!=="fixed"||data.model!=="eur-log-rms-10-v1"||data.isin!==pilot||
     !positive(data.price)||!positive(data.sigma)||!Number.isInteger(data.start)||data.start<monday||data.start>end||
     !Number.isInteger(data.issued)||data.issued<data.start||data.issued-data.start>1800||
     !Array.isArray(data.targets)||!data.targets.length||data.targets.length>4)return null;
  let previous=data.start;
  for(const t of data.targets){
    if(!Number.isInteger(t?.time)||t.time<=previous||t.time>=monday+5*day||(t.time-previous)%day!==0||
       !Array.isArray(t.bands)||t.bands.length!==4||!t.bands.every(positive))return null;
    const [a,b,c,d]=t.bands;
    if(!(a<b&&b<data.price&&data.price<c&&c<d))return null;
    if(t.actual!=null&&(!Array.isArray(t.actual)||!positive(t.actual[1])||!Number.isInteger(t.actual[0])||
        t.actual[0]>t.time||t.actual[0]<t.time-900))return null;
    previous=t.time;
  }
  return data;
}

// Interpolate only the model envelope. Each displayed checkpoint uses the saved limits.
function paintFan(svg,data,monday,y){
  const x=t=>640*(t-monday)/(5*day);
  const position=(t,p)=>x(t).toFixed(2)+","+y(p).toFixed(2);
  const shape=(type,cls,points)=>{
    const el=document.createElementNS(svg.namespaceURI,type);
    el.setAttribute("class",cls);
    el.setAttribute("points",points.join(" "));
    el.setAttribute("vector-effect","non-scaling-stroke");
    svg.append(el);
  };
  for(const [i,target] of data.targets.entries()){
    const segment=target.time-day;
    const samples=[];
    for(let j=0;j<=20;j++){
      const u=j/20;
      const t=segment+day*u*u;
      const spread=data.sigma*Math.sqrt(i+u*u);
      const levels=j===20?target.bands:j===0&&i?data.targets[i-1].bands:
        [-2,-1,1,2].map(n=>data.price*Math.exp(n*spread));
      samples.push(levels.map(v=>position(t,v)));
    }
    for(const k of [0,1]){
      shape("polygon",k?"fan-inner":"fan-outer",samples.map(s=>s[k]).concat(samples.map(s=>s[3-k]).reverse()));
    }
    shape("polyline","fan-center",[position(segment,data.price),position(target.time,data.price)]);
  }
  svg.setAttribute("aria-label",svg.getAttribute("aria-label")+" · Prognose für PNE bis "+date.format(data.targets.at(-1).time*1000)+" mit zwei Modellbändern");
}

function comparison(target){
  if(target.actual===undefined)return "ausstehend";
  if(target.actual===null)return "kein zeitnaher Kurs";
  const [stamp,value]=target.actual,[a,b,c,d]=target.bands;
  const result=value<b||value>c?value<a||value>d?"außerhalb":"im Außenband":"im Innenband";
  return fmtPrice(value)+" € · "+clock.format(stamp*1000)+" · "+result;
}

function forecastPanel(body,node,data,status){
  const old=body.querySelector(".course-forecast");
  if(!status){old?.remove();return;}
  const panel=old||node("div","course-forecast");
  if(!old)body.append(panel);
  if(!data){
    panel.textContent="Prognose · "+(messages[status]||messages.unavailable);
    return;
  }
  const key=JSON.stringify(data);
  if(panel.dataset.key===key&&panel.firstElementChild)return;
  panel.dataset.key=key;
  const details=panel.querySelector("details")||node("details","");
  const summary=details.querySelector("summary")||node("summary","");
  const lead=node("strong","","Prognose · Experiment");
  const price=node("span","fan-key","Mitte "+fmtPrice(data.price)+" €");
  summary.replaceChildren(lead,price,node("span","","Fixiert "+chartDate.format(data.issued*1000)+" · "+clock.format(data.issued*1000)));
  const rows=node("div","fan-list");
  for(const t of data.targets){
    const row=node("div","fan-row");
    const [a,b,c,d]=t.bands;
    const pair=(lo,hi)=>amount.format(lo)+"–"+amount.format(hi)+" €";
    row.append(node("strong","",date.format(t.time*1000)),node("span","fan-range",pair(b,c)),
      node("span","fan-range fan-wide",pair(a,d)),node("span","fan-result",comparison(t)));
    rows.append(row);
  }
  const note=node("p","","Vergleich jeweils um "+clock.format(data.start*1000)+" Uhr (Berlin) mit dem letzten Kurs der vorigen 15 Minuten. "+
    "Durchgezogen ist der echte Kurs, gestrichelt der unveränderte Startkurs. "+
    "Zehn Tagesendstände vor Wochenbeginn ergeben "+percent.format(data.sigma)+" tägliche Schwankung. "+
    "Dunkel und hell zeigen die einfache und doppelte Schwankung, jeweils mit der Wurzel der Handelstage skaliert. Keine Trefferwahrscheinlichkeit.");
  details.replaceChildren(summary,note);
  panel.replaceChildren(details,rows);
}

module.exports={weeklyPilot,forecast,paintFan,comparison,forecastPanel};
