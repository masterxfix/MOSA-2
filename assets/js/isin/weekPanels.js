"use strict";

const { node,button,words,pct,sign,width }=require("./weekCharts");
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

function hours(box,s,total){
  const time=s.hours.find(h=>h.session&&h.time)?.time;
  const title=node("div","wk-hour-title");
  title.append(node("h2","wk-label","US-Start"+(time?" · "+time+" Berlin":"")));
  const tools=line(title,"wk-measure");
  for(const [key,text,hint] of [["mean","Ø","Durchschnitt"],["median","Median","Median"]]){
    const b=button("",text,hint+" der absoluten Kursänderung");
    b.dataset.measure=key;b.setAttribute("aria-pressed",String(key===s.measure));
    tools.append(b);
  }
  box.replaceChildren(title);
  const head=line(box,"wk-hour-row wk-hour-head");
  for(const h of ["Bewegung","60 Min. davor","60 Min. danach"])item(head,h);
  const max=Math.max(.0001,...s.groups.flatMap(g=>[g.before??0,g.after??0]));
  const names=["Auswahl","US-Ref.","Übrige"];
  s.groups.forEach((g,i)=>{
    if(i&&(!s.us.length||s.us.length===total))return;
    const row=line(box,"wk-hour-row");
    const group=item(row,names[i],"",g.n+" von "+g.possible+" Titel-Tagen mit vollständigem Kurspaar");
    if(i&&g.possible)item(group," "+g.n+"/"+g.possible,"wk-small");
    for(const [k,n] of [g.before,g.after].entries()){
      const cell=item(row,percent(n),"wk-hour-cell"+(k?" wk-tint":""));
      if(n!=null)item(cell,"","wk-diode").style.width=width(n/max);
    }
  });
  const a=s.groups[0],days=a.days.filter(d=>d.n);
  const foot=line(box,"wk-mini-foot");
  if(days.length){
    item(foot,"Danach stärker · "+days.filter(d=>d.after>d.before).length+"/"+days.length+" Tage");
    item(foot,a.n+"/"+a.possible+" Paare");
  }else item(foot,!s.hours.some(h=>h.session!==null)?"Handelskalender fehlt":
    !s.hours.some(h=>h.session)?"Kein US-Handelstag":a.possible?"Keine passenden Kurspaare":"Zeitfenster noch offen");
}
function panels(el,s,m,scope){
  spread(el("spread"),s);leaders(el("leaders"),s);exposure(el("exposure"),s,m,scope);hours(el("hours"),s,m.rows.length);
}
module.exports={panels};
