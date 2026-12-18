"use strict";


const { volumeScope } = require("./readState");
const { volumeFormat } = require("./format");

const intradayPieces=g=>g.reported-(g.dayOnly??0);

function groupVerdict(g) {
  if (!g?.count || g.expired || !g.mean || !g.total || g.count*2<g.total || !(intradayPieces(g)>0) || 5*g.covered<4*intradayPieces(g)) return null;
  const ratio=g.current/g.mean;
  const level=ratio<0.8?"low":ratio>1.2?"high":"normal";
  return {level,label:{high:"Erhöht",normal:"Normal",low:"Niedrig"}[level],
    percent:ratio.toLocaleString("de-DE",{style:"percent",maximumFractionDigits:1})};
}

const bands=[
  ["high","Erhöht","#ffad4d"],["normal","Normal","var(--accent)"],
  ["low","Niedrig","#79869d"],["unknown","Ohne Vergleich","var(--line)"]
];

const { instrumentInfo, venueInfo } = require("./marketMetadata");
function volumeAliases(levels,names) {
  const aliases=new Map(),used=new Set();
  for(const id of Object.keys(levels).sort()){
    const name=names.get(id)||id;
    const words=name.split(/\s+/);
    const base=instrumentInfo(id)?.alias||(name===id?id.slice(-6):
      name.length<=8?name:words[0].length<=8?words[0]:words[0].slice(0,7)+"…");
    let value=base,n=1;
    while(used.has(value.toUpperCase())){
      const suffix=String(++n);
      value=base.slice(0,8-suffix.length)+suffix;
    }
    used.add(value.toUpperCase());
    aliases.set(id,value);
  }
  return aliases;
}
// Single eligibility rule for table colour, ring, sorting and detail views.
function comparisonIssue(item) {
  if(item?.error)return "Abruf fehlgeschlagen";
  if(!item || item.noSession)return "Keine Tagesmeldung";
  if(item.pieces===0)return "Kein gemeldeter Umsatz";
  const basis=item.intradayPieces??item.pieces;
  if(basis===0)return item.closedMarkets?.length?"Handelsschluss bestätigt":"Nur Tagesstand";
  if(!item.rating){
    const reasons=Object.values(item.excluded??{});
    if(reasons.includes("profile"))return "Viertelstundenprofil fehlt";
    if(reasons.includes("history"))return "Keine passende Historie";
    if(reasons.includes("interval"))return "Kein vollständiges Intervall mit Umsatz";
    return "Kein belastbarer Zeitvergleich";
  }
  if(item.delayed)return "Stand mindestens 30 Minuten alt";
  if(item.rating.days<3)return "Weniger als drei Vergleichstage";
  if(item.pieces!=null && (!Number.isSafeInteger(item.pieces) || !Number.isSafeInteger(basis)
      || basis<=0 || basis>item.pieces || !Number.isSafeInteger(item.coveredPieces)
      || item.coveredPieces>basis || 2*item.coveredPieces<basis))
    return "Weniger als 50 % des laufenden Intraday-Volumens abgedeckt";
  return "";
}

function currentRating(item) {
  return comparisonIssue(item)?null:item.rating;
}

// Compare dimensionless percentages, never share counts from different cutoffs.
function titleMedian(values) {
  if (!values.length) return null;
  const sorted=[...values].sort((a,b)=>a-b);
  const mid=Math.floor(sorted.length/2);
  const value=sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
  const level=value<80?"low":value>120?"high":"normal";
  return {level,label:{high:"Erhöht",normal:"Normal",low:"Niedrig"}[level],
    percent:value.toLocaleString("de-DE",{maximumFractionDigits:1})+" %"};
}

function ringDistribution(group,ratings) {
  if(!group?.levels)return group;
  const levels={},counts={high:0,normal:0,low:0};
  const values=[],times=[],issues={};
  for(const id of Object.keys(group.levels)){
    const item=ratings.get(id);
    const rating=currentRating(item);
    if(!rating) {
      const reason=comparisonIssue(item);
      (issues[reason]??=[]).push(id);
    }
    const level=rating?.level??"unknown";
    levels[id]=level;
    if(rating){
      counts[level]++;
      values.push(rating.exactPercent??rating.percent);
      times.push(rating.until);
    }
  }
  times.sort();
  const range=times.length?[...new Set([times[0],times.at(-1)])].join("–"):"—";
  return {levels,counts,count:values.length,total:group.total,range,issues,median:titleMedian(values)};
}

// Neutral is meaningful for the comparison, but needs no visible arrow in the ring.
function visibleVolumeTrend(trend) {
  const arrow=trend?.arrow??"—";
  return arrow==="→"?"":arrow;
}

function volumeSlices(g,names,trends=new Map()) {
  const aliases=volumeAliases(g.levels??{},names);
  let start=0;
  return bands.map(([key,label,color],index)=>{
    const count=key==="unknown"?g.total-(g.count||0):g.counts?.[key]??0;
    const ids=Object.entries(g.levels??{}).filter(([,level])=>level===key)
      .map(([id])=>id).sort((a,b)=>(names.get(a)||a).localeCompare(names.get(b)||b,"de"));
    const members=ids.map(id=>names.get(id)||id);
    const length=count/g.total*100;
    // A lower group can use the vacant slot above it. Keep the arc order.
    let slot=index;
    if(key==="low" && g.total===g.count)slot=3;
    if(key==="normal" && !g.counts?.high)slot=0;
    const slice={label,color,count,start,length,slot,members,trends:ids.map(id=>trends.get(id)),aliases:ids.map(id=>aliases.get(id))};
    start+=length;
    return slice;
  });
}

// One common rotation for the whole ring. Work in the link SVG's normalized
// coordinates so the same layout works with desktop and compact labels.
const turn=x=>(x%100+100)%100;
const leaderRadius=92;
const polar=a=>({x:leaderRadius*Math.sin(a*Math.PI/50),y:-leaderRadius*Math.cos(a*Math.PI/50)});
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const angularDistance=(a,b)=>Math.abs(turn(a-b+50)-50);
const pointDistance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function crosses(a,b) {
  function orient(p,q,r){return (q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);}
  function meet(p,q,r,s){
    return orient(p,q,r)*orient(p,q,s)<-1e-8 && orient(r,s,p)*orient(r,s,q)<-1e-8;
  }
  return [[a.start,a.bend],[a.bend,a.end]].some(([p,q])=>
    [[b.start,b.bend],[b.bend,b.end]].some(([r,s])=>meet(p,q,r,s)));
}
function layoutVolumeRing(slices,markers,previous=0) {
  const targets=slices.map((s,i)=>{
    const marker=markers[i];
    if(!s.count || !marker || !Number.isFinite(marker.x) || !Number.isFinite(marker.y))return null;
    const side=s.slot<2?1:-1;
    const end={x:marker.x-side*6,y:marker.y};
    const bend={x:end.x-side*10,y:end.y};
    const distance=Math.hypot(bend.x,bend.y);
    if(side*bend.x<leaderRadius || distance<=leaderRadius)return null;
    const ideal=turn(Math.atan2(bend.x,-bend.y)*50/Math.PI);
    const half=Math.acos(leaderRadius/distance)*50/Math.PI;
    // Tangency limits keep the entire leader outside the ring, even if a
    // small sector sits just across the vertical axis from its label.
    const min=ideal-half+0.05;
    const max=ideal+half-0.05;
    const margin=Math.min(.3,s.length*.14);
    return min<=max?{s,end,bend,ideal,min,max,margin}:null;
  });
  const phases=new Set([turn(previous)]);
  for(let p=0;p<100;p+=.25)phases.add(p);
  // Add exact boundary alignments and interval midpoints: even tiny sectors
  // are not missed between samples.
  const cuts=[0,100];
  for(const t of targets.filter(Boolean)){
    const {s,min,max,ideal,margin}=t;
    for(const angle of [min,max,ideal]){
      for(const edge of [s.start+margin,s.start+s.length-margin,s.start+s.length/2]){
        const phase=turn(angle-edge);
        phases.add(phase);
        cuts.push(phase);
      }
    }
  }
  cuts.sort((a,b)=>a-b);
  for(let i=1;i<cuts.length;i++)phases.add((cuts[i-1]+cuts[i])/2);
  function candidate(t,phase) {
    if(!t)return null;
    const {s,ideal,min,max,margin,bend,end}=t;
    let best=null,lo=turn(s.start+phase)+margin,hi=lo+s.length-2*margin;
    for(const shift of [-100,0,100]){
      const a=Math.max(min,lo+shift),b=Math.min(max,hi+shift);
      if(a>b)continue;
      const angle=clamp(ideal,a,b);
      const start=polar(angle);
      const cost=pointDistance(start,bend)+pointDistance(bend,end)+
        (Math.sign(start.x)===Math.sign(end.x)?0:12);
      if(!best || cost<best.cost)best={angle,start,bend,end,cost};
    }
    return best;
  }
  let best={rotation:turn(previous),leaders:targets.map(()=>null),count:-1,cost:Infinity};
  for(const phase of phases){
    const options=targets.map(t=>candidate(t,phase));
    const valid=options.reduce((mask,p,i)=>p?mask|(1<<i):mask,0);
    // Compare every available subset (at most four labels), rejecting
    // crossings, then choose most correct links and shortest combined paths.
    for(let mask=valid;;mask=(mask-1)&valid){
      const leaders=options.map((p,i)=>mask&(1<<i)?p:null);
      const selected=leaders.filter(Boolean);
      const count=selected.length;
      const cost=selected.reduce((sum,p)=>sum+p.cost,0)+.12*angularDistance(phase,previous);
      if((count>best.count || count===best.count && cost<best.cost-1e-6) &&
        !selected.some((p,i)=>selected.slice(i+1).some(q=>crosses(p,q)))){
        best={rotation:phase,leaders,count,cost};
      }
      if(!mask)break;
    }
  }
  // Use the nearest equivalent angle, avoiding a gratuitous full turn.
  best.rotation=previous+turn(best.rotation-previous+50)-50;
  return best;
}

// Keep the same four SVG arcs across polls, including zero-length segments.
const views=new WeakMap();
function createGroupView(body,node) {
  const main=node("div","volume-group"),metric=node("div","volume-total");
  const title=node("div","volume-verdict"),label=node("span",""),percent=node("strong","");
  title.append(label,percent);
  const pairs=node("div","");
  metric.append(title,pairs);
  const ring=node("div","volume-ring"),center=node("div","volume-center"),total=node("strong","");
  ring.setAttribute("aria-hidden","true");
  center.append(total,node("span","","Titel"));
  const svg=tag=>document.createElementNS("http://www.w3.org/2000/svg",tag);
  const chart=svg("svg");
  chart.setAttribute("viewBox","0 0 40 40");
  const arcGroup=svg("g");
  chart.append(arcGroup);
  ring.append(chart,center);
  const key=node("div","volume-key"),tip=node("div","volume-members");
  const distribution=node("div","volume-distribution");
  distribution.append(ring,key,tip);
  tip.hidden=true;
  const links=svg("svg");
  links.setAttribute("class","volume-links");
  links.setAttribute("viewBox","-100 -100 200 200");
  links.setAttribute("aria-hidden","true");
  ring.before(links);
  let rotation=0,geometry="";
  function placeRing() {
    if (!ring.clientWidth || entries.some(e=>!e.slice)) return;
    const rect=ring.getBoundingClientRect();
    const scale=200/rect.width;
    const markers=entries.map(({dot})=>{
      const r=dot.getBoundingClientRect();
      return {x:(r.left+r.width/2-rect.left-rect.width/2)*scale,
        y:(r.top+r.height/2-rect.top-rect.height/2)*scale};
    });
    const slices=entries.map(e=>e.slice);
    const next=JSON.stringify(slices.map((s,i)=>[s.start,s.length,s.slot,
      Math.round(markers[i].x*4),Math.round(markers[i].y*4)]));
    if(next===geometry)return;
    geometry=next;
    const layout=layoutVolumeRing(slices,markers,rotation);
    rotation=layout.rotation;
    // Rotate the complete SVG group, not the individual dash offsets:
    // offsets outside the original path would truncate a sector at 12 o'clock.
    arcGroup.setAttribute("transform","rotate("+rotation*3.6+" 20 20)");
    entries.forEach(({path},i)=>{
      const line=layout.leaders[i];
      if(!line){path.removeAttribute("d");return;}
      const {start,bend,end}=line;
      path.setAttribute("d","M"+start.x+","+start.y+" L"+bend.x+","+bend.y+" H"+end.x);
    });
  }
  main.append(metric,distribution);
  ring.title="Einstufung je Titel wie in der Liste. Der Median berücksichtigt die aktuellen Einzelvergleiche.";
  const entries=[];
  function paintNames(entry,s) {
    const names=s.members.length===s.count?s.members:[];
    const paired=entry.button.clientWidth>=126;
    const limit=paired?12:6;
    const signature=JSON.stringify([limit,names,s.aliases,s.trends]);
    if(entry.signature===signature)return;
    entry.signature=signature;
    const shown=names.slice(0,names.length>limit?limit-1:limit);
    const items=shown.map((name,j)=>{
      const trend=s.trends[j];
      const tag=node("span","volume-title");
      tag.append(node("span","",s.aliases[j]));
      const arrow=visibleVolumeTrend(trend);
      if(arrow)tag.append(node("b","",arrow));
      tag.dataset.trend=trend?.arrow??"—";
      tag.title=name+" · "+(trend?.label??"Kein Kursvergleich");
      return tag;
    });
    if(names.length>shown.length)items.push(node("span","volume-more","+"+(names.length-shown.length)+" weitere"));
    entry.list.replaceChildren(...items);
    entry.list.classList.toggle("two",paired && items.length>1);
    entry.list.style.setProperty("--rows",Math.ceil(items.length/2));
  }
  const observer=new ResizeObserver(()=>{
    for(const e of entries)if(e.slice)paintNames(e,e.slice);
    placeRing();
  });
  observer.observe(distribution);
  let active=-1,pinned=-1;
  function show(index) {
    active=index;
    tip.hidden=index<0;
    distribution.classList.toggle("inspecting",index>=0);
    entries.forEach(({arc,button},i)=>{
      arc.classList.toggle("selected",i===index);
      button.classList.toggle("selected",i===index);
      button.setAttribute("aria-pressed",String(i===pinned));
    });
    if (index>=0) {
      const {label,members,count,trends}=entries[index].slice;
      tip.replaceChildren(node("strong","",label+" · "+count),node("span","",members.map((name,j)=>[name,visibleVolumeTrend(trends[j])].filter(Boolean).join(" ")).join(" · ")));
    }
  }
  for(const [i,[,name,color]] of bands.entries()){
    const arc=svg("circle");
    for(const [attr,value] of Object.entries({cx:20,cy:20,r:16,pathLength:100,fill:"none",stroke:color,transform:"rotate(-90 20 20)"}))
      arc.setAttribute(attr,String(value));
    // Update arcs and leaders together, including during data refreshes.
    arc.style.transitionProperty="stroke-width, opacity, filter";
    arcGroup.append(arc);
    const button=node("button",""),dot=node("i",""),amount=node("strong","");
    button.type="button";
    dot.style.backgroundColor=color;
    button.append(dot,node("span","",name),amount);
    key.append(button);
    const list=node("span","volume-aliases"),path=svg("path");
    button.append(list);
    path.style.stroke=color;
    path.setAttribute("fill","none");
    path.style.transitionProperty="none";
    links.append(path);
    entries.push({arc,button,amount,list,path,dot});
    observer.observe(button);
    for (const control of [arc,button]) {
      control.addEventListener("pointerenter",e=>{if(e.pointerType!=="touch" && !button.disabled)show(i);});
      control.addEventListener("pointerleave",()=>show(pinned));
      control.addEventListener("click",()=>{
        if (button.disabled) return;
        button.focus({preventScroll:true});
        pinned=pinned===i?-1:i;
        show(pinned);
      });
    }
    button.addEventListener("focus",()=>show(i));
    button.addEventListener("blur",()=>{pinned=-1;show(-1);});
  }
  distribution.addEventListener("keydown",event=>{
    if(event.key==="Escape"){pinned=-1;show(-1);}
  });
  const update=(slices,verdict)=>{
    slices.forEach((s,i)=>{
      const entry=entries[i],{arc,button,amount}=entry;
      if (!entry.slice || entry.slice.length!==s.length || entry.slice.start!==s.start || entry.slice.slot!==s.slot) {
        button.classList.toggle("volume-raised",s.slot!==i);
        arc.style.strokeDasharray=s.length+" 100";
        arc.style.strokeDashoffset=String(-s.start);
      }
      paintNames(entry,s);
      entry.slice=s;
      amount.textContent=String(s.count);
      // Keep the grid slot measurable when a category becomes empty.
      button.style.visibility=s.count>0?"":"hidden";
      button.disabled=!s.count || s.members.length!==s.count;
      button.setAttribute("aria-label",[s.label,s.count,...s.members.map((name,j)=>name+" "+(s.trends[j]?.label??"Kein Kursvergleich"))].join(" · "));
    });
    placeRing();
    if (active>=0 && entries[active].button.disabled) active=pinned=-1;
    show(active);
    label.textContent=verdict?.label??"Kein aktueller Vergleich";
    title.dataset.level=verdict?.level??"unknown";
    const next=verdict?.percent.replace(/\s*%$/,"")??"";
    const prior=percent.dataset.value??"";
    if (prior!==next) {
      percent.dataset.value=next;
      percent.replaceChildren();
      if (next) {
        if (window.MosaRollingNumber) window.MosaRollingNumber.number(percent,next,prior);
        else percent.textContent=next;
        percent.append(" % · Median");
      }
    }
  };
  return {main,metric,pairs,total,update};
}

function groupCoverageHint(g) {
  const c=g.recentCoverage??g;
  const total=intradayPieces(g);
  if (!c.until || !(total>0) || !Number.isFinite(c.covered)) return "";
  const share=(c.covered/total).toLocaleString("de-DE",{style:"percent",maximumFractionDigits:2});
  const excluded=Object.entries(c.excludedPieces??{}).map(([mic,n])=>
    pressureVenue(mic)+" ("+mic+") "+volumeFormat.format(n)+" Stk.");
  const closed=Object.entries(g.finals??{}).map(([mic,n])=>
    pressureVenue(mic)+" ("+mic+") "+volumeFormat.format(n)+" Stk.");
  const refs=(g.venueReferences??[]).map(r=>
    pressureVenue(r.mic)+" ("+r.mic+") bis "+r.until+" · "+r.titles+" Titel · "+
    volumeFormat.format(r.current)+" / Ø "+volumeFormat.format(r.mean)+" Stk. · "+
    (r.current/r.mean).toLocaleString("de-DE",{style:"percent",maximumFractionDigits:1}));
  return [c.until+" Uhr · "+c.count+" von "+g.total+" Titeln · "+share+" Intraday-Abdeckung",
    volumeFormat.format(c.covered)+" von "+volumeFormat.format(total)+" gemeldeten Stk. an Plätzen mit Intraday-Daten",
    excluded.length?"Davon nicht einbezogen (Tagesmengen) · "+excluded.join(" · "):"",
    closed.length?"Im Vergleich bis "+g.until+" enthaltene bestätigte Schlussmengen · "+closed.join(" · "):"",
    refs.length?"Ältere Einzelvergleiche je Handelsplatz (Berlin, mindestens 3 Vergleichstage)\n"+refs.join("\n")+
      "\nDie Zeitstände gelten getrennt. Ein Teilstand bestätigt keinen Handelsschluss.":"",
    "Der Ring zeigt die Einzelbewertungen je Titel."].filter(Boolean).join("\n")+"\n\n";
}

function paintVolumeGroup(body,note,node,g,status,names,trends) {
  note.hidden=true;
  note.textContent="";
  if (status!=="ok" || !g || g.error || !g.total) {
    const message=status==="loading"?"Volumen wird geladen …":g?.total===0?"Keine Titel ohne Beobachtung.":"Volumendaten derzeit nicht verfügbar.";
    body.replaceChildren(node("em","focus-note",message));
    return;
  }
  let view=views.get(body);
  if (!view || view.main.parentNode!==body) {
    view=createGroupView(body,node);
    views.set(body,view);
  }
  const {main,metric,pairs,total,update}=view;
  const dist=g.distribution??{total:g.total,count:0,range:"—"};
  total.textContent=String(g.total);
  update(volumeSlices(dist,names,trends),dist.median);
  pairs.replaceChildren();
  const row=(name,value)=>{
    const line=node("div","volume-pair");
    line.append(node("span","",name),node("strong","",value));
    pairs.append(line);
    return line;
  };
  const pieces=n=>volumeFormat.format(n)+" Stk.";
  row("Heute gemeldet",g.known?pieces(g.reported):"—");
  if (g.dayOnly>0) row("Davon nur Tagesstand",pieces(g.dayOnly));
  const coverageRow=row("Aktuell vergleichbar",dist.count+" von "+g.total+" Titeln");
  const why=Object.entries(dist.issues??{}).map(([reason,ids])=>
    ids.length+" × "+reason+" · "+ids.map(id=>names.get(id)||id).join(", ")).join("\n");
  if (why) coverageRow.title=why;
  row("Vergleichszeiten",dist.count?dist.range+" Uhr":"—");
  const reference=groupCoverageHint(g);
  metric.title="Median der Prozentwerte im Ring. Jeder vergleichbare Titel zählt einmal, jeweils zur eigenen Vergleichszeit (Berlin). Normal: 80–120 %. Mindestens drei Vergleichstage, mindestens 50 % des laufenden Intraday-Volumens und weniger als 30 Minuten alt. Reine Tagesmeldungen und bestätigte Schlussmengen zählen nur zur Tagesmenge."+
    (reference?"\n\nSeparater Vergleich zum gemeinsamen Zeitpunkt (ohne Einfluss auf den Median)\n"+reference.trim():"");
  if (main.parentNode!==body) body.replaceChildren(main);
  const notes=[];
  if (g.known<g.total) notes.push("Stückzahlen für "+g.known+" Titel");
  if (dist.count && dist.count<g.total) notes.push("Median nur für vergleichbare Titel");
  if (!dist.count) notes.push("Keine aktuellen Einzelvergleiche verfügbar");
  if (notes.length) pairs.append(node("em","focus-note",notes.join(" · ")));
}


const exclusions = {profile:"kein passendes Viertelstundenprofil", interval:"noch kein vollständiges Intervall mit Umsatz", history:"kein gemeinsamer historischer Vergleich"};

function volumeSummary(item) {
  const r=item.rating;
  const partial=Boolean(r && r.venues.length<item.markets.length);
  const reason=Object.entries(item.excluded??{}).map(([mic,key])=>mic+": "+exclusions[key]).join(" · ");
  const days=r && (r.days===1?"1 Tag":r.days+" Tage");
  const scope=r ? (partial?"Teil ":"")+r.venues.length+"/"+item.markets.length+" Plätze · "+days : "";
  const basis=item.intradayPieces??item.pieces;
  const coverage=[
    partial && basis>0 && Number.isSafeInteger(item.coveredPieces)
      ? volumeFormat.format(item.coveredPieces)+" von "+volumeFormat.format(basis)+" Stk. im laufenden Intraday-Handel abgedeckt":"",
    item.dayOnly?"Nur Tagesstand · "+volumeFormat.format(item.dayOnly)+" Stk.":"",
    item.closedMarkets?.length?"Schluss bestätigt · "+item.closedMarkets.join(", "):"",
    item.quietMarkets?.length?"Lückenlose Meldungen ohne neuen Umsatz · "+item.quietMarkets.join(", "):""
  ].filter(Boolean).join(" · ");
  const info=r ? (partial?"Teilvergleich":"Vergleich")+" bis "+r.until+" Uhr · "+r.venues.join(", ")+
    " · "+volumeFormat.format(r.current)+" Stk. gegenüber Ø "+volumeFormat.format(r.mean)+" Stk. aus "+r.days+(r.days===1?" Handelstag":" Handelstagen") :
    item.error?"Vergleichsfehler":item.pieces===0?"Kein Umsatz an den erfassten Plätzen":comparisonIssue(item);
  const label=r ? volumeFormat.format(r.percent)+" % bis "+r.until :
    item.error?"Fehler":item.pieces===0?"Kein Umsatz":"Ohne Vergleich";
  const newer=Object.entries(item.newer??{}).map(([mic,v])=>
    mic+" bis "+v.until+" · "+volumeFormat.format(v.percent)+" % des Ø · "+v.days+(v.days===1?" Tag":" Tage"));
  const delay=item.delayed?"Vergleich mindestens 30 Minuten alt":"";
  return {label,scope,coverage,newer,hint:["Heute erfasst: "+item.markets.join(", "),info,coverage,delay,...newer,reason].filter(Boolean).join(" · ")};
}

const pressureLabels={
  buy_strong:["↑","Starker Kaufdruck","up"],buy:["↗","Kaufdruck","up"],
  balanced:["→","Ausgeglichen","neutral"],sell:["↘","Verkaufsdruck","down"],
  sell_strong:["↓","Starker Verkaufsdruck","down"]
};

function pressureVenue(mic) {
  return venueInfo(mic).name;
}

function pressureAudit(r) {
  const fmt=n=>volumeFormat.format(n);
  const reasons={empty:"kein Umsatz",snapshot:"nur Tagesstand",pending:"Profil ausstehend",
    invalid:"widersprüchliche Daten",count:"zu wenige Zuordnungen",coverage:"geringe Abdeckung"};
  return Object.entries(r?.pressureVenues??{}).map(([mic,v])=>{
    const parts=[pressureVenue(mic)+" ("+mic+")"+(v.until?" bis "+v.until:"")+" · "+fmt(v.total)+" Stk."];
    if (v.tradesKnown) parts.push(fmt(v.count)+" von "+fmt(v.trades)+" Abschlüssen zugeordnet");
    if (v.count) {
      parts.push("Kauf "+fmt(v.buy)+" · Verkauf "+fmt(v.sell)+" · "+v.covered.toLocaleString("de-DE")+" % abgedeckt");
      parts.push("Geld/Brief "+fmt(v.buy+v.sell-v.ticks)+" · Preisfolge "+fmt(v.ticks));
    }
    if (v.unknown) parts.push("Offen "+fmt(v.unknown)+" Stk.");
    if (v.noPrice) parts.push("ohne Preis "+fmt(v.noPrice));
    if (v.offQuote) parts.push("nicht am Geld-/Briefkurs "+fmt(v.offQuote));
    if (v.noTick) parts.push("ohne eindeutige Preisfolge "+fmt(v.noTick));
    if (v.reason) parts.push(reasons[v.reason]);
    return parts.join(" · ");
  });
}

function pressureShare(item) {
  const r=item?.pressureView??item?.rating,p=r?.pressure??r?.venuePressure;
  const total=item?.pressureView?item.recentFlows?.[p?.mic]?.total:
    r?.pressure?r.current:r?.pressureVenues?.[p?.mic]?.total;
  if (!Number.isSafeInteger(total) || total<=0) return null;
  if (!p || !Object.hasOwn(pressureLabels,p.level) || !Number.isSafeInteger(p.buy) ||
      !Number.isSafeInteger(p.sell) || p.buy<0 || p.sell<0 || p.count<5 || p.covered<50 ||
      (p.buy+p.sell)*2<total || p.buy+p.sell>total || !Number.isInteger(p.count)) return null;
  return p.buy/(p.buy+p.sell);
}

function paintPressure(cell,item,detail=false) {
  const r=item?.pressureView??item?.rating,p=r?.pressure??r?.venuePressure,share=pressureShare(item);
  const delayed=item?.pressureView?.delayed??item?.delayed;
  let title=item?.error?"Auswertung nicht verfügbar":!r?"Kein vergleichbares Volumen":
    "Bis "+r.until+" Uhr nicht bestimmbar";
  let label="—",direction="unknown",summary=r && !item?.error?"Nicht bestimmbar":title;
  if (share!==null) {
    const [arrow,name,color]=pressureLabels[p.level];
    direction=color;
    const ratio=color==="neutral" ? share : Math.max(share,1-share);
    const percent=volumeFormat.format(Math.round(100*ratio))+" %";
    const side=color==="neutral"?" Kaufanteil":color==="up"?" Kauf":" Verkauf";
    label=arrow+" "+percent+(color==="neutral"?" Kauf":"")+(delayed?" ⏱":"");
    summary=(color==="neutral"?"Ausgeglichen":percent+side)+(delayed?" ⏱":"");
    const single=p.mic??(p.contributors?.length===1?p.contributors[0]:null);
    const limited=p.limited || (item.markets && r.venues.length<item.markets.length);
    if (single) {
      label+=" ◌ "+pressureVenue(single);
      summary+=" · "+pressureVenue(single);
    } else if (limited) label+=" ○";
    const method=p.ticks===0?"Geld/Brief":p.ticks===p.buy+p.sell?"Preisfolge":"Geld/Brief und Preisfolge";
    const scope=single?"Nur "+pressureVenue(single)+" ("+single+")":r.venues.join(", ");
    title=name+" · "+percent+side+" · geschätzt bis "+r.until+" Uhr · "+scope+
      " · "+method+" · Kauf "+volumeFormat.format(p.buy)+" Stk. · Verkauf "+volumeFormat.format(p.sell)+
      " Stk. · "+volumeFormat.format(p.count)+" Abschlüsse · "+p.covered.toLocaleString("de-DE")+(p.mic?" % am Einzelplatz zugeordnet":" % des Vergleichsvolumens zugeordnet")+
      (limited && !single?" · Eingeschränkte Abdeckung":"")+
      (delayed?" · Älterer Stand":"");
  }
  const audit=pressureAudit(item?.rating);
  if (item?.recentFlows) {
    if (audit.length) audit.unshift("Volumenvergleich bis "+item.rating.until);
    audit.push("Einzelplätze",...pressureAudit({pressureVenues:item.recentFlows}));
  }
  if (audit.length) title+="\n"+audit.join("\n");
  cell.dataset.pressure=direction;
  cell.textContent=detail?summary:label;
  cell.title=title;
  cell.setAttribute("aria-label",title);
}

function paintComparison(target,item) {
  if (!target) return;
  const r=item?.rating;
  if (!item?.markets) { target.textContent="Kein Zeitvergleich"; target.title=""; return; }
  const summary=volumeSummary(item);
  target.title=summary.hint;
  if (!r) { target.textContent=comparisonIssue(item); return; }
  const issue=comparisonIssue(item);
  const ratio=volumeFormat.format(r.percent)+" % · Ø";
  target.textContent=issue?"Ohne Vergleich · "+issue:volumeLevels[r.level]+" · "+ratio;
  if (issue) target.title="Letzter Vergleich: "+ratio+" · "+issue+" · "+summary.hint;
  const amount=volumeFormat.format(r.current)+" / Ø "+volumeFormat.format(r.mean)+" Stk.";
  const scope=r.venues.length<item.markets.length?"Teilvergleich "+r.venues.length+"/"+item.markets.length+" Plätze":"";
  if (!issue) {
    target.append(document.createElement("br"),amount);
    if(scope)target.append(document.createElement("br"),scope);
  }
}

const volumeLevels={low:"Niedrig",normal:"Normal",high:"Erhöht"};

function createVolume({ store }) {
  const { registeredAssets, ratings } = store;

  function paintVolumeCell(cell,isin){
    const item=ratings.get(isin),rating=currentRating(item);
    const value=volumeLevels[rating?.level]??(item?.error?"Fehler":item?"\u2014":"L\u00e4dt ...");
    const hint=rating ? rating.percent+" % des Durchschnitts · "+rating.days+" Vergleichstag(e) bis "+rating.until+
      " Uhr · "+rating.venues.join(", ")+" · Normal: 80–120 %" :
      item?.error?"Volumenvergleich derzeit nicht verfügbar":item?"Keine vergleichbaren Volumendaten":"Volumenvergleich wird geladen";
    if (Number.isSafeInteger(item?.pieces) && Array.isArray(item.markets)) {
      const amount=volumeFormat.format(item.pieces)+" Stk.";
      cell.textContent=amount;
      cell.dataset.volumeLevel=rating?.level??"unknown";
      cell.title=rating ? value+" · "+hint : "Ohne Vergleich · "+comparisonIssue(item);
      cell.setAttribute("aria-label",amount);
      return;
    }
    if(cell.textContent!==value)cell.textContent=value;
    cell.dataset.volumeLevel=rating?.level??"unknown";
    cell.title=hint;
    cell.setAttribute("aria-label",value);
  }
  function applyRatings(batch) {
    let errors=0;
    const scope=store.marketClock && volumeScope(store);
    const reuse=batch?.status==="unchanged" && store.volumeStamp && batch.stamp===store.volumeStamp &&
      (!scope || scope===store.lastVolume?.scope);
    if (!reuse) store.volumeGroup=batch?.group??null;
    for (const [isin,asset] of registeredAssets) {
      if (asset.has_session_volume===false) continue;
      const item=reuse ? ratings.get(isin) : batch?.items?.[isin];
      if (item && !item.error && !item.noSession && validRating(item.rating)) {
        ratings.set(isin,item);
      } else {
        ratings.set(isin,{pieces:item?.pieces,markets:item?.markets,error:true});
        errors++;
      }
    }
    if(!reuse && store.volumeGroup?.levels){
      const g=store.volumeGroup;
      store.volumeGroup={...g,distribution:ringDistribution(g,ratings)};
    }
    const group=store.volumeGroup;
    const validGroup=!scope || (group?.levels && !group.error && Number.isSafeInteger(group.total)
      && Object.keys(group.levels).length===group.total);
    const complete=!errors && batch?.errors===0 && (reuse || (batch?.status==="ok" && validGroup));
    if(scope){
      if(complete){
        store.lastVolume={scope,asOf:store.marketClock.asOf,group:store.volumeGroup,ratings:new Map(ratings)};
      }else if(store.lastVolume?.scope===scope){
        store.volumeGroup=store.lastVolume.group;
        ratings.clear();
        for(const [id,value] of store.lastVolume.ratings)ratings.set(id,value);
      }else{
        store.lastVolume=null;
      }
    }
    const detail=store.openDetail;
    detail?.refreshVolume?.(ratings.get(detail.isin));
    if (detail?.pressure) paintPressure(detail.pressure,ratings.get(detail.isin),true);
    if (detail?.comparison) paintComparison(detail.comparison,ratings.get(detail.isin));
    const ok=Boolean(complete);
    store.volumeStamp=ok && /^[a-f0-9]{64}$/.test(batch.stamp) ? batch.stamp : null;
    return {ok,errors};
  }

  return { volumeLevels, paintVolumeCell, applyRatings };
}

function validRating(r) {
  if (r===null) return true;
  if(r?.exactPercent!=null && (!Number.isFinite(r.exactPercent) || r.exactPercent<0
      || !Number.isSafeInteger(r.historyTotal) || r.historyTotal<=0 || !Number.isSafeInteger(r.current)
      || Math.abs(100*r.current*r.days/r.historyTotal-r.exactPercent)>1e-6))return false;
  if (!r || !["low","normal","high"].includes(r.level) || !Number.isFinite(r.percent) || r.percent<0
      || !Number.isInteger(r.days) || r.days<1 || r.days>10 || !Array.isArray(r.venues)
      || !r.venues.length || !r.venues.every(v=>typeof v==="string")
      || !/^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/.test(r.until)) return false;
  const p=r.pressure;
  return p==null || (["buy_strong","buy","balanced","sell","sell_strong"].includes(p.level)
    && Number.isInteger(p.count) && p.count>=5 && Number.isFinite(p.covered));
}

module.exports = { groupCoverageHint, currentRating, comparisonIssue, ringDistribution, volumeAliases, layoutVolumeRing, paintPressure, pressureShare, volumeSlices, groupVerdict, paintVolumeGroup, createVolume, volumeSummary, paintComparison };
