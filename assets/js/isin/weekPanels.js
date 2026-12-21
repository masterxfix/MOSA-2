"use strict";

const { node,button,words,pct,sign,width }=require("./weekCharts");
const { minutes }=require("./weekOpenings");
const { venueInfo }=require("./marketMetadata");

const unsigned=new Intl.NumberFormat("de-DE",{style:"percent",minimumFractionDigits:2,maximumFractionDigits:2});
const percent=n=>!Number.isFinite(n)?"—":n>0&&n<.00005?"<0,01 %":unsigned.format(n);
const points=n=>Number.isFinite(n)?pct(n).replace(/\s*%$/," Pp."):"—";
const label=(box,s)=>box.replaceChildren(node("h2","wk-label",s));
function item(parent,text,cls="",title=""){
  const n=node("span",cls,text);
  if(title)n.title=title;
  parent.append(n);return n;
}
function line(parent,cls){
  const n=node("div",cls);
  parent.append(n);return n;
}
function spread(box,s){
  label(box,"Kursverteilung");
  const values=[s.median,...s.trimmed],max=Math.max(.001,...values.map(x=>Math.abs(x??0)));
  const captions=["Median","Ø ohne Platz 1","Ø ohne Top 2","Ø ohne Top 3"];
  values.forEach((v,i)=>{
    const row=line(box,"wk-split");
    const omitted=s.leaders.slice(0,i).map(r=>r.name).join(", ");
    item(row,captions[i],"",i?"Ausgenommen · "+omitted:"Mittlerer Wert der sortierten Kursänderungen");
    const rail=item(row,"","wk-split-rail "+sign(v));
    if(v!=null){
      const bar=item(rail,"","wk-diode");
      bar.style.width=width(Math.abs(v)/max/2);
      bar.style.left=width(.5+Math.min(0,v/max)/2);
    }
    item(row,pct(v),sign(v));
  });
  const foot=line(box,"wk-mini-foot");
  if(s.volumeShare!==null){
    item(foot,"Stück · "+s.active.map(r=>r.alias).join(" + "),"wk-truncate",s.active.map(r=>r.name).join(" + "));
    item(foot,percent(s.volumeShare),"wk-tint","Anteil an der gemeldeten Stückzahl der Auswahl");
  }else item(foot,"Stückanteil · zu wenige Meldungen");
}
function leaders(box,s){
  label(box,"Spitzenfeld · Rang seit Montag");
  const head=line(box,"wk-track-row wk-track-head");
  for(const name of ["Top 5",...words,"Serie"])item(head,name);
  for(const r of s.leaders.slice(0,5)){
    const row=line(box,"wk-track-row");
    item(row,r.alias,"wk-truncate",r.name);
    words.forEach((day,i)=>{
      const rank=r.ranks[i];
      item(row,rank??(i>=r.ranks.length?"":"—"),rank&&rank<=5?"wk-top-rank r"+rank:"",day+" · "+pct(r.path[i]));
    });
    const text=r.streak?(r.streak>0?"↑ ":"↓ ")+Math.abs(r.streak):r.daily.at(-1)===0?"→":"—";
    item(row,text,sign(r.streak),"Aufeinanderfolgende Tagesgewinne oder Tagesverluste bis zum gewählten Tag");
  }
  if(!s.leaders.length)item(box,"Noch keine vergleichbaren Kurse","wk-note");
}
function exposure(box,s,m,scope){
  label(box,"US-Referenz · NYSE / Nasdaq");
  const weighted=scope==="depot"&&s.model?.covered>0&&Number.isFinite(s.model.weight);
  if(!s.known&&!weighted){
    item(box,"Referenzbörsen offen","wk-big");
    item(box,"Für diese Auswahl fehlen bestätigte Börsenzuordnungen. Der US-Anteil bleibt offen.","wk-note");
    item(box,"Der Zeitvergleich umfasst alle passenden Kurspaare.","wk-note");
    return;
  }
  const head=line(box,"wk-us-names");
  item(head,s.us.length+" / "+m.rows.length,"wk-big");
  const names=s.us.map(r=>r.name+" ("+venueInfo(r.reference).name+")").join(", ");
  item(head,s.us.length?s.us.map(r=>r.alias).join(" · "):"Keine Zuordnung","wk-truncate",names);
  const metric=(caption,number,cls="",tip="")=>{
    const row=line(box,"wk-us-metric");item(row,caption,"",tip);item(row,number,cls,tip);
  };
  if(weighted){
    const p=s.model;
    if(p.weight>0){
      metric("Depotanteil",percent(p.initial)+" → "+percent(p.weight),"wk-tint","Modell · letzter EUR-Kurs vor Montag bis zum gewählten Stand");
      const rail=line(box,"wk-share-rail");
      item(rail,"","wk-diode").style.width=width(p.weight);
      metric("US-Beitrag",points(p.contribution),sign(p.contribution),"Beitrag zur modellierten Kursänderung in Prozentpunkten");
    }else item(box,"Keine bewertbare Position mit US-Referenz","wk-note");
    const partial=p.covered<p.total;
    metric(partial?"Depotmodell · "+p.covered+"/"+p.total:"Depotmodell gesamt",pct(p.result),sign(p.result),
      partial?"Bewertbare Positionen teilen sich 100 % Gewicht":"Stückzahlen des Stichtags konstant gehalten");
  }else{
    metric("Ø mit US-Referenz",pct(s.usMean),sign(s.usMean));
    metric("Beitrag zum Ø",points(s.equalContribution),sign(s.equalContribution),"Gleich gewichtet · nur vergleichbare Titel");
    if(scope==="depot")metric("Modellabdeckung",(s.model?.covered??0)+" / "+m.rows.length);
    else item(box,"Gleich gewichtet","wk-note");
  }
  item(box,"Referenz bekannt · "+s.known+" von "+m.rows.length+" · ohne ETF-Inhalte","wk-note");
}

function control(group,key,value,text,active,hint){
  const b=button("",text,hint);
  b.dataset[key]=String(value);
  b.setAttribute("aria-pressed",String(active));
  group.append(b);
}
function deadline(time,n){
  if(!time)return "Zeitfenster offen";
  const [h,m]=time.split(":").map(Number),end=h*60+m+n;
  return "ab "+[Math.floor(end/60),end%60].map(x=>String(x).padStart(2,"0")).join(":");
}

function hours(box,s,total){
  const {market,n,cut,time,impact,strongest,auto,usTime,deTime}=s.opening;
  const both=market==="both",today=s.hours[cut],day=words[cut];
  const title=node("div","wk-hour-title");
  title.append(node("h2","wk-label","Handelsstart"+(!both&&time?" · "+time:"")));
  const tools=line(title,"wk-measure");
  for(const [key,text,hint] of [["mean","Ø","Durchschnitt"],["median","Median","Median"]]){
    control(tools,"measure",key,text,key===s.measure,hint+" der absoluten Kursänderung");
  }
  box.replaceChildren(title);
  const switches=line(box,"wk-open-options");
  const markets=line(switches,"wk-measure"),windows=line(switches,"wk-measure");
  for(const [key,text] of [["de","DE"],["us","US"],["both","Vergleich"]]){
    control(markets,"market",key,text,key===market);
  }
  for(const t of minutes){
    control(windows,"minutes",t,t,t===n,t+" Minuten · erneut wählen für Automatik");
  }
  item(windows,auto?"Min. · Auto":"Min.","wk-scale",auto?"Folgt dem letzten abgeschlossenen Zeitfenster":"Aktives Zeitfenster erneut wählen für Automatik");
  const head=line(box,"wk-hour-row wk-hour-head");
  const captions=both?["Bewegung","DE · "+deTime,"US · "+usTime]:["Bewegung",n+" Min. davor",n+" Min. danach"];
  for(const h of captions)item(head,h);
  const max=Math.max(.0001,...s.groups.flatMap(g=>[g.before??0,g.after??0]));
  const names=["Auswahl",market==="de"?"Xetra-Ref.":"US-Ref.","Übrige"];
  s.groups.forEach((g,i)=>{
    if(i&&(!s.groups[1].possible||!s.groups[2].possible))return;
    const row=line(box,"wk-hour-row");
    const group=item(row,names[i],"",g.n+" von "+g.possible+" Titel-Tagen mit vollständigem Kurspaar");
    if(i&&g.possible)item(group," "+g.n+"/"+g.possible,"wk-small");
    for(const [k,v] of [g.before,g.after].entries()){
      const cell=item(row,percent(v),"wk-hour-cell"+(k?" wk-tint":""));
      if(v!=null)item(cell,"","wk-diode").style.width=width(v/max);
    }
  });
  const a=s.groups[0],days=a.days.filter(d=>d.n);
  const foot=line(box,"wk-mini-foot");
  if(days.length){
    item(foot,both?"Gleichgerichtet "+a.same+" · Gegenläufig "+a.opposite:
      "Danach stärker · "+days.filter(d=>d.after>d.before).length+"/"+days.length+" Tage");
    item(foot,a.n+"/"+a.possible+" Paare");
  }else if(a.possible)item(foot,(both?"Keine gemeinsamen Kurspaare":"Vorher/nachher")+" · 0/"+a.possible+" Paare");
  const note=!today.session?(today.session===null?"Kalender offen":both?"Kein gemeinsamer Handelstag":"Kein Handelstag"):
    !today.done?deadline(time,n):null;
  if(note){
    item(box,day+" · "+note,"wk-open-wait");
    return;
  }
  if(impact?.covered){
    const net=line(box,"wk-open-net");
    item(net,"Depot · "+day+" · "+impact.covered+"/"+total,"","Gewichtete Änderung seit Handelsstart am ausgewählten Tag");
    for(const side of both?["de","us"]:[market]){
      item(net,(both?side.toUpperCase()+" ":"")+pct(impact[side]),sign(impact[side]));
    }
  }
  if(strongest){
    const move=strongest.moves[cut].after;
    const pick=button("wk-open-leader","","Größte absolute Bewegung ab Start · "+strongest.name+" · "+pct(move)+" · Zeile öffnen");
    pick.dataset.focusIsin=strongest.isin;
    item(pick,"Stärkste Bewegung · "+day+" · "+strongest.name,"wk-truncate");
    item(pick,pct(move),sign(move));box.append(pick);
  }
}
function panels(el,s,m,scope){
  spread(el("spread"),s);leaders(el("leaders"),s);exposure(el("exposure"),s,m,scope);hours(el("hours"),s,m.rows.length);
}
module.exports={panels};
