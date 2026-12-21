"use strict";

const {fmtPrice,chartDate}=require("./format");
const pilots=new Map([["DE000A0JBPG2","PNE"],["US67066G1040","Nvidia"]]);
const model="eur-log-rms-10-v1";
const date=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"short",day:"2-digit",month:"2-digit"});
const clock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",timeStyle:"medium"});
const amount=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:4});
const percent=new Intl.NumberFormat("de-DE",{style:"percent",maximumFractionDigits:2});
const positive=v=>Number.isFinite(v)&&v>0;
const day=86400;
const messages={
  history:"Für zehn vollständige Handelstage fehlen noch verwertbare Kurse.",
  quote:"Wartet auf aktuelle Kurse im regulären Handel.",
  flat:"Die Tagesendstände liefern noch keine messbare Schwankung.",
  closed:"Kein weiterer Handelstag für einen neuen Wochenvergleich.",
  calendar:"Handelskalender noch offen.",
  unavailable:"Wochenstand derzeit nicht verfügbar."
};

function weeklyPilot(isin,period,portfolio){
  return !portfolio&&pilots.has(isin)&&period==="week";
}

function forecast(data,monday,end,isin){
  if(data?.status!=="fixed"||data.model!==model||!pilots.has(isin)||data.isin!==isin||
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
  svg.setAttribute("aria-label",svg.getAttribute("aria-label")+" · Prognose für "+pilots.get(data.isin)+" bis "+date.format(data.targets.at(-1).time*1000)+" mit zwei Modellbändern");
}

function comparison(target){
  if(target.actual===undefined)return "ausstehend";
  if(target.actual===null)return "kein zeitnaher Kurs";
  const [stamp,value]=target.actual,[a,b,c,d]=target.bands;
  const result=value<b||value>c?value<a||value>d?"außerhalb":"im Außenband":"im Innenband";
  return fmtPrice(value)+" € · "+clock.format(stamp*1000)+" · "+result;
}

const calendarDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))?
  chartDate.format(Date.parse(s+"T12:00:00Z")):"";

function preparing(panel,node,source){
  const {status,available,missing,earliest}=source;
  if(status!=="history"||!Number.isInteger(available)||available<0||available>=10||
      !Array.isArray(missing)||missing.length!==10-available||!missing.every(calendarDate)){
    panel.replaceChildren(node("span","","Prognose · "+(messages[status]||messages.unavailable)));
    return;
  }
  const details=node("details","fan-method"),summary=node("summary","");
  const progress=node("span","fan-progress",available+" von 10 Tagesendständen");
  summary.append(node("strong","","Prognose · Vorbereitung"),progress);
  if(calendarDate(earliest))summary.append(node("span","","Frühestens "+calendarDate(earliest)));
  const dates=missing.map(calendarDate);
  const note=node("p","","Für diese Woche "+(dates.length===1?"fehlt der Tagesendstand":"fehlen die Tagesendstände")+
    " vom "+(dates.length===1?dates[0]:dates.slice(0,-1).join(", ")+" und "+dates.at(-1))+
    ". M2 prüft beim Öffnen einer der beiden Wochenansichten die letzten zehn Handelstage vor Wochenbeginn. "+
    "Der Start setzt vollständige Endstände ab 21 Uhr und einen aktuellen Kurs voraus.");
  details.append(summary,note);
  panel.replaceChildren(details);
}

function statsTable(node,group,title,totals){
  const table=node("table","fan-table");
  table.append(node("caption","",title));
  const names=node("tr","");
  names.append(node("th","","Messgröße"),...Array.from(pilots.values(),n=>node("th","",n)));
  const head=node("thead",""),body=node("tbody","");
  head.append(names);
  const fields=[["Gewertet","n"],["Innenband","inner"],["Nur Außenband","outer"],["Außerhalb","outside"],
    ["Ø Abweichung","error"],["Ø Fächerbreite","width"]];
  if(totals)fields.push(["Ohne Kurs","missing"],["Ausstehend","pending"]);
  for(const [label,key] of fields){
    const tr=node("tr","");
    tr.append(node("th","",label));
    for(const isin of pilots.keys()){
      const r=group[isin],v=r[key],ratio=key==="error"||key==="width";
      const value=ratio?(r.n&&Number.isFinite(v)?percent.format(v):"—"):String(v);
      tr.append(node("td","",value));
    }
    body.append(tr);
  }
  table.append(head,body);
  return table;
}

function statsPanel(node,stats){
  if(!stats||stats.model!==model||![...pilots.keys()].every(id=>stats.rows?.[id]&&stats.paired?.[id]))return null;
  const details=node("details","fan-stats");
  const sum=node("summary","");
  const n=stats.paired[pilots.keys().next().value].n;
  const label=n===0?"Noch keine gemeinsamen Prüftage":n+(n===1?" gemeinsamer Prüftag":" gemeinsame Prüftage");
  sum.append(node("strong","","PNE und Nvidia"),node("span","",label));
  details.append(sum);
  if(n>0)details.append(statsTable(node,stats.paired,"Direktvergleich",false));
  details.append(statsTable(node,stats.rows,"Alle Prüftage je Titel",true));
  details.append(node("p","","Modell 1 · Bis zu 52 Wochen. Für den Direktvergleich müssen Start, Prüfzeit und beobachtete Kurszeit "+
    "bei gleicher Zahl an Handelstagen jeweils höchstens 15 Minuten auseinanderliegen. "+
    "Abweichung ist der absolute Abstand zur Mitte, Fächerbreite der Abstand zwischen den äußeren Grenzen. "+
    "Beide Mittelwerte beziehen sich auf den jeweiligen Startkurs. Fehlende und ausstehende Kurse zählen nicht."));
  if(stats.partial)details.append(node("p","","Ein Wochenstand ist nicht verfügbar. Die Auswertung ist unvollständig."));
  return details;
}

function forecastPanel(body,node,data,source){
  const old=body.querySelector(".course-forecast");
  if(!source){old?.remove();return;}
  const panel=old||node("div","course-forecast");
  if(!old)body.append(panel);
  const key=JSON.stringify([source,Boolean(data)]);
  if(panel.dataset.key===key&&panel.firstElementChild)return;
  const same=panel.dataset.isin===source.isin;
  const methodOpen=same&&panel.querySelector(".fan-method")?.open;
  const statsOpen=same&&panel.querySelector(".fan-stats")?.open;
  panel.dataset.key=key;
  panel.dataset.isin=source.isin;
  if(data)fixedPanel(panel,node,data);
  else preparing(panel,node,source);
  const method=panel.querySelector(".fan-method");
  if(method&&methodOpen)method.open=true;
  const stats=statsPanel(node,source.stats);
  if(stats){
    if(statsOpen)stats.open=true;
    panel.append(stats);
  }
}

function fixedPanel(panel,node,data){
  const details=node("details","fan-method");
  const summary=node("summary","");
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
