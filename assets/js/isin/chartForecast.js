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

// This later snapshot is independent of the width and centre of the original fan.
function directionFor(data){
  const d=data?.direction;
  if(!d||d.status!=="fixed"||d.model!=="eur-clock-replay-60-v1"||data.isin!=="DE000A0JBPG2"||
    d.isin!==data.isin||d.start!==data.start||d.middle!==data.price||d.fanIssued!==data.issued||
    !Number.isInteger(d.issued)||d.issued<data.issued||d.issued>=data.targets[0].time||
    !Array.isArray(d.quote)||!positive(d.quote[1])||!Number.isInteger(d.quote[0])||
    d.quote[0]<data.start||d.quote[0]>d.issued||d.quote[0]<d.issued-900||
    !Array.isArray(d.rows)||d.rows.length!==data.targets.length)return null;
  for(const [i,r] of d.rows.entries()){
    if(!r||r.time!==data.targets[i].time||![r.above,r.below,r.equal].every(n=>Number.isInteger(n)&&n>=0))return null;
    const n=r.above+r.below;
    if(n+r.equal>59-i||r.percentAbove!==(n<5?null:Math.round(100*(r.above+1)/(n+2))))return null;
  }
  return d;
}

function directionLabels(plot,node,data,monday,y,last){
  const d=directionFor(data);
  if(!d)return;
  const middle=y(data.price);
  if(middle<22||middle>78)return;
  for(const [i,row] of d.rows.entries()){
    // Keep quotes, cursor, and measured outcomes clear of the experiment.
    if(row.percentAbove===null||data.targets[i].actual!==undefined||row.time-last<.45*day)continue;
    for(const upper of [true,false]){
      const label=node("span","fan-side "+(upper?"fan-above":"fan-below"),
        (upper?"↑ "+row.percentAbove:"↓ "+(100-row.percentAbove))+" %");
      label.setAttribute("aria-hidden","true");
      label.style.left=((row.time-monday)/(5*day)*100)+"%";
      label.style.top=middle+"%";
      plot.append(label);
    }
  }
}

function directionPanel(panel,node,data){
  if(!data.direction||data.isin!=="DE000A0JBPG2")return;
  const d=directionFor(data);
  if(!d){
    const reason={quote:"Wartet auf einen höchstens 15 Minuten alten Kurs.",
      history:"Weniger als fünf zeitlich passende Vergleiche.",
      expired:"Am Starttag wurde keine Schätzung festgehalten."};
    panel.append(node("div","fan-direction","Richtung · Test · "+(reason[data.direction.status]||"Schätzung nicht verfügbar.")));
    return;
  }
  const details=node("details","fan-direction"),summary=node("summary","");
  summary.append(node("strong","","Richtung · Test"),node("span","","Fixiert "+chartDate.format(d.issued*1000)+
    " · "+clock.format(d.issued*1000)),node("span","","Basis "+fmtPrice(d.quote[1])+" €"));
  const threshold=fmtPrice(data.price)+" €";
  details.append(summary,node("p","","Je Prüftag um "+clock.format(data.start*1000)+" Uhr · ↑ über und ↓ unter "+threshold+
    ". M2 überträgt frühere Kursänderungen von "+clock.format(d.quote[0]*1000)+
    " Uhr bis zur Prüfzeit auf den Basiskurs. Verglichen werden bis zu 60 Handelstage vor dieser Woche. Beide Kurse dürfen höchstens 15 Minuten alt sein."));
  for(const r of d.rows)details.append(node("div","",date.format(r.time*1000)+" · "+r.above+" darüber · "+r.below+
    " darunter · "+r.equal+" auf der Mitte"));
  details.append(node("p","","Ab fünf eindeutigen Fällen zählt M2 rechnerisch je einen Fall pro Seite hinzu. Gleichstände bleiben separat. Die Zeiträume können sich überschneiden. Experimentelle Schätzung ohne bestätigte Trefferquote."));
  panel.append(details);
  const rows=node("div","fan-list");
  for(const [i,r] of d.rows.entries()){
    const row=node("div","fan-call"),n=r.above+r.below;
    row.append(node("strong","",date.format(r.time*1000)));
    if(r.percentAbove===null){
      row.append(node("span","fan-few",n+" von 5 nötigen Vergleichen"));
    }else{
      row.append(node("span","fan-above","↑ "+r.percentAbove+" % darüber"),
        node("span","fan-below","↓ "+(100-r.percentAbove)+" % darunter"),node("span","fan-count",n+" Fälle"));
      const actual=data.targets[i].actual;
      if(actual!==undefined){
        const side=!actual?"kein zeitnaher Kurs":actual[1]===data.price?"auf der Mitte":actual[1]>data.price?"darüber":"darunter";
        row.append(node("span","fan-actual","Ist · "+side));
      }
    }
    rows.append(row);
  }
  panel.append(rows);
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

function trialPanel(node,trials){
  const box=node("details","fan-trials");
  if(!trials?.manual){
    box.append(node("summary","","PNE · Modellvergleich derzeit nicht verfügbar"));
    return box;
  }
  const {manual,rows}=trials;
  const scored=rows.filter(r=>r.actual);
  const euro=v=>amount.format(v)+" €";
  const stamp=t=>date.format(t*1000)+" · "+clock.format(t*1000).slice(0,5);
  const state=r=>r.actual?"Ist "+euro(r.actual[1])+" um "+clock.format(r.actual[0]*1000):
    r.actual===null?"Ohne zeitnahen Kurs":"offen";
  const current=rows.at(-1)||manual;
  const sum=node("summary","");
  sum.append(node("strong","","PNE · A/B/C"),node("span","",stamp(current.time)+" · "+(current===manual?"NOVA ":"C ")+euro(current.target)),
    node("span","",state(current)));
  box.append(sum);
  function table(title,lines){
    const t=node("table","fan-table");
    t.append(node("caption","",title));
    const body=node("tbody","");
    for(const line of [["Modell","A · Referenz","B · M2","C"],...lines]){
      const tr=node("tr","");
      line.forEach((v,i)=>tr.append(node(i?"td":"th","",v)));
      body.append(tr);
    }
    t.append(body);box.append(t);
  }
  function report(title,group,r){
    const n=group.length;
    const metric=(key,i)=>percent.format(group.reduce((s,x)=>s+Number(x[key][i]),0)/n);
    const lines=[];
    if(r){
      const range=i=>r.bands[i].map(v=>amount.format(v)).join("–");
      lines.push(["Ziel €",amount.format(r.base),amount.format(r.base),amount.format(r.target)],
        ["Band €","—",range(0),range(2)],["Außen €","—",range(1),"—"]);
    }
    if(n){
      for(const [label,key] of [["Ø abs. Fehler","errors"],["Richtung richtig","correct"]]){
        lines.push([label,metric(key,0),metric(key,0),metric(key,1)]);
      }
      lines.push(["Bandtreffer","—",metric("hits",0),metric("hits",2)],
        ["Ø Breite","—",metric("widths",0),metric("widths",2)],
        ["Außen getroffen","—",metric("hits",1),"—"],["Ø Außenbreite","—",metric("widths",1),"—"]);
    }
    table(title,lines);
  }
  const single=(r,name)=>{
    report(name+" · "+stamp(r.issued)+" → "+stamp(r.time),r.actual?[r]:[],r);
    box.append(node("p","",state(r)+" · Basis "+euro(r.base)+" · Richtung C "+
      (r.target>r.base?"↑":r.target<r.base?"↓":"→")));
  };
  if(rows.length)single(current,"C · Impuls v1");
  single(manual,"C · NOVA persönlich · B gerundet");
  const missing=rows.filter(r=>r.actual===null).length;
  box.append(node("p","","Impuls v1 · "+scored.length+" gewertet · "+missing+" ohne Kurs · "+
    (rows.length-scored.length-missing)+" offen. Erste Auswertungen nach 10, 30, 50 und 100 Fällen."));
  if(scored.length)report("Alle gewerteten Versuche",scored);
  for(const n of [10,30,50,100])if(scored.length>=n)report("Erste "+n+" Fälle",scored.slice(0,n));
  box.append(node("p","","A und B erwarten unveränderte Kurse. C nutzt ein Viertel des logarithmischen Stundenimpulses, begrenzt auf die halbe Tagesschwankung. NOVA bleibt separat. Prüfung am nächsten Handelstag zur Startzeit in Berlin mit höchstens 15 Minuten altem Kurs. Fehler relativ zum Istkurs, Breite relativ zur Basis."));
  return box;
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
  const directionOpen=same&&panel.querySelector("details.fan-direction")?.open;
  const trialOpen=same&&panel.querySelector(".fan-trials")?.open;
  const statsOpen=same&&panel.querySelector(".fan-stats")?.open;
  panel.dataset.key=key;
  panel.dataset.isin=source.isin;
  if(data)fixedPanel(panel,node,data);
  else preparing(panel,node,source);
  const method=panel.querySelector(".fan-method");
  if(method&&methodOpen)method.open=true;
  const direction=panel.querySelector("details.fan-direction");
  if(direction&&directionOpen)direction.open=true;
  if(source.trials!==undefined){
    const trial=trialPanel(node,source.trials);
    if(trialOpen)trial.open=true;
    panel.append(trial);
  }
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
  directionPanel(panel,node,data);
}

module.exports={weeklyPilot,forecast,paintFan,comparison,forecastPanel,directionLabels};
