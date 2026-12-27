"use strict";

const { focusPercent, volumeFormat, fmtPrice, weekDays }=require("./format");
const { venueInfo }=require("./marketMetadata");
const { ordered }=require("./weekModel");
const words=weekDays.map(s=>s.slice(0,2));
const amount=n=>n==null?"—":volumeFormat.format(n);
const pct=n=>!Number.isFinite(n)?"—":n!==0 && Math.abs(n)<.00005?(n<0?"−":"+")+"<0,01 %":n===0?"0,00 %":focusPercent.format(n);
const sign=n=>n>0?"gain":n<0?"loss":"flat";
const width=n=>Math.min(100,Math.max(0,100*n))+"%";
const share=new Intl.NumberFormat("de-DE",{style:"percent",maximumFractionDigits:1});
const small=new Intl.NumberFormat("de-DE",{notation:"compact",maximumFractionDigits:1});
const eur=new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"});
const scaled=new Intl.NumberFormat("de-DE",{maximumFractionDigits:2});
function shortEuro(cents){
  if(cents==null)return "—";
  const n=cents/100;
  for(const [scale,label] of [[1e9,"Mrd."],[1e6,"Mio."],[1e3,"Tsd."]]){
    if(n>=scale)return scaled.format(n/scale)+" "+label+" €";
  }
  return scaled.format(n)+" €";
}
function turnoverHint(r){
  if(r.pieces==null)return "Keine Volumendaten";
  if(r.turnover==null)return "Kein vollständiger Euro-Wert für die gemeldeten Stücke";
  if(!r.pieces)return eur.format(0);
  const methods=new Set(r.volumes.map(v=>v?.turnover?.basis));
  const interval=methods.has("mixed")||methods.has("quarter");
  const day=methods.has("mixed")||methods.has("day");
  return "≈ "+eur.format(r.turnover/100)+" · "+amount(r.pieces)+" Stück · Schätzung aus "+
    (interval&&day?"15-Minuten-Kursen und Tagesmitteln":interval?"15-Minuten-Kursen":"Tagesmitteln");
}
function node(tag,cls="",label){
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  if(label!=null)n.textContent=label;
  return n;
}
function button(cls,label,title) {
  const b=node("button",cls,label);b.type="button";
  if(title){b.title=title;b.setAttribute("aria-label",title);}
  return b;
}
function heading(target,caption,label,extra,cls=""){
  const top=node("div","wk-stat");
  top.append(node("strong",cls,label),node("span","",extra));
  target.replaceChildren(node("h2","wk-label",caption),top);
}
function breadth(target,m,cut){
  const extra=m.covered?[m.up+" ↑",m.down+" ↓",m.flat?m.flat+" →":""].filter(Boolean).join("   "):"Keine Vergleichskurse";
  heading(target,"Ø Kursänderung · gleich gewichtet",pct(m.mean),extra,sign(m.mean));
  const chart=node("div","wk-balance");
  const max=Math.max(1,...m.days.map(d=>d.n));
  for(let i=0;i<5;i++){
    const d=m.days[i],line=node("div","wk-breadth-row");
    line.append(node("span","",words[i]));
    const bar=node("div","wk-breadth-bar");
    if(d?.n){
      const label=weekDays[i]+" · "+d.up+" gestiegen, "+d.down+" gefallen, "+(d.n-d.up-d.down)+" unverändert";
      bar.title=label;bar.setAttribute("role","img");bar.setAttribute("aria-label",label);
      for(const [cls,n] of [["gain",d.up],["flat",d.n-d.up-d.down],["loss",d.down]]){
        if(!n)continue;
        const segment=node("span",cls,String(n));segment.style.width=width(n/max);
        bar.append(segment);
      }
    }else if(i<=cut)bar.textContent="—";
    line.append(bar);chart.append(line);
  }
  target.append(chart);
}
function volume(target,m,cut){
  heading(target,"Handelsvolumen · gemeldet",amount(m.pieces),m.partial?"Stück *":"Stück");
  const bars=node("div","wk-columns"),max=Math.max(0,...m.days.map(d=>d.pieces??0));
  for(let i=0;i<5;i++){
    const d=m.days[i],n=d?.pieces;
    const bar=node("div","wk-column"+(max && n===max?" peak":""));
    if(d){
      bar.title=weekDays[i]+" · "+amount(n)+" Stück · "+d.reported+" von "+m.rows.length+" Titeln · "+d.partial+" mit Teilmeldung";
      bar.setAttribute("aria-label",bar.title);bar.setAttribute("role","img");
    }
    const fill=node("span","wk-bar");
    fill.style.height=n>0?width(n/max):"0";
    fill.append(node("span","",i>cut?"":n==null?"—":small.format(n)));
    bar.append(fill,node("span","",words[i]));bars.append(bar);
  }
  target.append(bars);
}
const palette=["var(--wk-cyan)","#d6aa73","#938dc8","#7fb397","#ca8881","#8599ad","#c997bc"];
function venues(target,m){
  const box=node("div","wk-mix");
  target.replaceChildren(node("h2","wk-label","Anteil am Handelsvolumen"),box);
  if(!m.pieces){box.append(node("span","wk-empty","Keine Anteile verfügbar"));return;}
  const ring=node("div","wk-ring");
  ring.setAttribute("aria-hidden","true");
  const core=node("div","wk-core");
  core.append(node("strong","",String(m.venues.length)),node("span","",m.venues.length===1?"Platz":"Plätze"));
  ring.append(core);
  const items=node("div","wk-legend"),stops=[];
  const data=m.venues.length>7?[...m.venues.slice(0,6),{name:"Weitere",mic:m.venues.slice(6).map(v=>v.name).join(", "),
    pieces:m.venues.slice(6).reduce((s,v)=>s+v.pieces,0)}]:m.venues;
  let pos=0;
  data.forEach((v,i)=>{
    const part=v.pieces/m.pieces,end=pos+part*360, gap=Math.min(.75,(end-pos)/6);
    stops.push(palette[i]+" "+pos+"deg "+(end-gap)+"deg","var(--bg) "+(end-gap)+"deg "+end+"deg");
    pos=end;
    const row=node("div","wk-place");
    row.title=v.mic+" · "+amount(v.pieces)+" Stück"+(v.partial?" · "+v.partial+" von "+v.reported+" Meldungen ohne bestätigten Abschluss":"");
    const dot=node("span","wk-dot");dot.style.background=palette[i];
    row.append(dot,node("span","",v.name+(v.partial?" *":"")),node("strong","",part>0&&part<.0005?"<0,1 %":share.format(part)));
    items.append(row);
  });
  ring.style.background="conic-gradient("+stops.join(",")+")";box.append(ring,items);
}

function meter(r,scale){
  const track=node("span","wk-meter");
  if(r.rate==null){track.classList.add("off");return track;}
  const label="Tief "+pct(r.low)+" · Hoch "+pct(r.high);
  track.title=label;track.setAttribute("aria-label",label);track.setAttribute("role","img");
  const x=value=>.5+.5*value/scale;
  const band=node("span","wk-span"),level=node("span","wk-level "+sign(r.rate));
  band.style.left=width(x(r.low));band.style.width=width(x(r.high)-x(r.low));
  level.style.left=width(x(Math.min(0,r.rate)));level.style.width=width(Math.abs(r.rate)/(2*scale));
  track.append(band,level);
  for(const n of [r.low,r.high]){
    const mark=node("span","wk-mark "+sign(n));
    mark.style.left=width(x(n));track.append(mark);
  }
  return track;
}

function details(r){
  const box=node("div","wk-detail");box.id="weekly-"+r.isin;
  const chart=node("div","wk-detail-grid");
  const line=(name,values)=>{
    chart.append(node("span","",name));
    for(let i=0;i<5;i++)chart.append(node("span","",values[i]??""));
  };
  line("Kursdaten",words);
  const price=(q,key,time)=>q?fmtPrice(q[key])+" · "+q[time].slice(0,5):"—";
  line("Vor Montag", [r.base>0?fmtPrice(r.base)+" €":"—"]);
  line("Erster Kurs",(r.rawQuotes??r.quotes).map(q=>price(q,"first","start")));
  line("Letzter Kurs",(r.rawQuotes??r.quotes).map(q=>price(q,"last","end")));
  line("Tief / Hoch",(r.rawQuotes??r.quotes).map(q=>q?fmtPrice(q.low)+" / "+fmtPrice(q.high):"—"));
  line("Kursmeldungen",(r.rawQuotes??r.quotes).map(q=>amount(q?.count)));
  line("Umsatz €",r.volumes.map(v=>v?.turnover?.cents==null?"—":
    (v.pieces?"≈ ":"")+eur.format(v.turnover.cents/100)+(v.partial?" *":"")));
  if(r.ranks){
    line("Rang seit Montag",r.ranks.map(n=>n??"—"));
    const {market,n}=r.opening;
    const tag=market==="de"?"DE":"US";
    line((market==="both"?"Ab DE":"Vor "+tag)+"-Start · "+n+" Min.",r.moves.map(p=>pct(p?.before)));
    line("Ab "+tag+"-Start · "+n+" Min.",r.moves.map(p=>pct(p?.after)));
  }
  for(const mic of r.venues){
    const venue=venueInfo(mic).name;
    const distinguish=r.venues.some(other=>other!==mic && venueInfo(other).name===venue);
    line(venue+(distinguish?" "+mic:"")+" · Stk.",r.volumes.map(v=>amount(v?.venues[mic])+(v?.unconfirmed?.includes(mic)?" *":"")));
  }
  box.append(chart);
  const ref=r.reference?" · Referenz "+venueInfo(r.reference).name:"";
  const trend=r.streak?" · Serie "+Math.abs(r.streak)+(r.streak>0?" ↑":" ↓"):"";
  const note=node("div","wk-detail-note",r.full+" · "+r.isin+ref+" · Berliner Zeit"+trend);
  if(r.volumes.some(v=>v?.partial))note.append(" · * Abschluss noch unbestätigt");
  box.append(note);return box;
}

function list(target,m,state){
  const {key,dir,cut,expanded,unit}=state;
  const header=node("div","wk-grid wk-head");
  const sort=(name,k,cls="",hint=name)=>{
    const active=k===key;
    const b=button(cls,name+(active?(dir===1?" ↑":" ↓"):""),hint+" sortieren");
    b.dataset.sort=String(k);b.setAttribute("aria-pressed",String(active));
    if(typeof k==="number"&&(k>cut||cut===0||m.closed?.[k]))b.disabled=true;
    return b;
  };
  header.append(node("span","","#"),sort("Titel","name"),node("span","wk-axis","−    ·    0    ·    +"),
    sort(cut===4?"Woche":"Bis "+words[cut],"rate","wk-right"));
  words.forEach((word,i)=>header.append(sort(word,i,"wk-day",weekDays[i])));
  const toggle=node("div","wk-unit");
  toggle.setAttribute("role","group");toggle.setAttribute("aria-label","Handelsvolumen der Rangliste");
  for(const [k,label] of [["pieces","Stück"],["turnover","Umsatz €"]]){
    const selected=k===unit;
    const b=selected?sort(label+(key!==k?" ↕":""),k,"",label):button("",label,label+" anzeigen");
    b.dataset.unit=k;
    b.setAttribute("aria-pressed",String(selected));
    toggle.append(b);
  }
  header.append(toggle);
  const body=document.createDocumentFragment(), sorted=ordered(m.rows,key,dir);
  const max=Math.max(0,...sorted.map(r=>r[unit]??0));
  let rank=0,previous=null;
  for(const [index,r] of sorted.entries()){
    const item=node("div","wk-item");
    item.dataset.row=r.isin;
    const b=button("wk-grid wk-row");
    b.dataset.expand=r.isin;
    const opened=expanded===r.isin;
    b.setAttribute("aria-expanded",String(opened));
    const metric=typeof key==="number"?r.daily[key]:r[key];
    if(metric!==previous)rank=index+1;
    previous=metric;
    const name=node("span","wk-name");name.title=r.full;
    name.append(node("span","wk-wide",r.name),node("span","wk-short",r.alias));
    const rankCell=node("span","wk-rank",metric==null?"—":String(rank).padStart(2,"0"));
    if(key==="rate"&&metric!=null && m.covered>1 && sorted[0].rate!==sorted[m.covered-1].rate){
      if(rank===1 || metric===sorted[m.covered-1].rate){
        rankCell.classList.add((rank===1)===(dir===-1)?"wk-best":"wk-worst");
        rankCell.title=rankCell.classList.contains("wk-best")?"Beste Performance":"Schwächste Performance";
      }
    }
    const rate=node("strong","wk-right "+sign(r.rate),pct(r.rate));
    rate.title=r.rate==null?"Kein durchgehender Vergleich":fmtPrice(r.base)+" → "+fmtPrice(r.close);
    b.append(rankCell,name,meter(r,m.scale),rate);
    for(let i=0;i<5;i++){
      const n=r.daily[i],cell=node("span","wk-heat "+sign(n),i>cut?"":pct(n));
      if(n!=null)cell.style.setProperty("--heat",Math.min(46,8+Math.abs(n)*520)+"%");
      cell.title=weekDays[i]+" · "+(i>cut?"ausstehend":m.closed?.[i]?"Kein deutscher Handelstag":n==null?"Kein Vergleich":pct(n));b.append(cell);
    }
    const value=r[unit],money=unit==="turnover";
    const label=money?(value!=null&&r.pieces?"≈ ":"")+shortEuro(value):amount(value);
    const v=node("span","wk-qty wk-right",label);
    v.title=money?turnoverHint(r):value==null?"Keine Volumendaten":amount(value)+" Stück";
    if(value!=null){
      v.style.setProperty("--share",width(max?value/max:0));
      if(max)v.title+=" · "+share.format(value/max)+" des Höchstwerts";
      if(r.incomplete)v.title+=" · Unvollständige Volumendaten";
    }
    b.append(v);item.append(b);
    if(opened){b.setAttribute("aria-controls","weekly-"+r.isin);item.append(details(r));}
    body.append(item);
  }
  if(!sorted.length)body.append(node("div","wk-empty","Keine Titel in dieser Auswahl."));
  target.replaceChildren(header,body);
}

module.exports={breadth,volume,venues,list,button,words,node,pct,sign,width};
