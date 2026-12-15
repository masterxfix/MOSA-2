"use strict";


const { volumeFormat } = require("./format");

function groupVerdict(g) {
  if (!g?.count || !g.mean || !g.total || g.count*2<g.total || g.covered<g.reported*0.8) return null;
  const ratio=g.current/g.mean;
  const level=ratio<0.8?"low":ratio>1.2?"high":"normal";
  return {level,label:{high:"Erhöht",normal:"Normal",low:"Niedrig"}[level],
    percent:ratio.toLocaleString("de-DE",{style:"percent",maximumFractionDigits:1})};
}

function paintVolumeGroup(body,note,node,g,status) {
  if (status!=="ok" || !g || g.error || !g.total) {
    note.textContent=status==="loading"?"Volumen wird geladen …":g?.total===0?"Keine Titel ohne Beobachtung.":"Volumendaten derzeit nicht verfügbar.";
    return;
  }
  const main=node("div","volume-group");
  const metric=node("div","volume-total");
  const verdict=groupVerdict(g);
  const title=node("div","volume-verdict",verdict?.label??"Kein Gesamturteil");
  if (verdict) {
    title.dataset.level=verdict.level;
    title.append(node("strong","",verdict.percent+" des Ø"));
  }
  metric.append(title);
  const row=(name,value)=>{
    const line=node("div","volume-pair");
    line.append(node("span","",name),node("strong","",value));
    metric.append(line);
  };
  const pieces=n=>volumeFormat.format(n)+" Stk.";
  row("Heute gemeldet",g.known?pieces(g.reported):"—");
  if (g.count) {
    row("Vergleich bis "+g.until+(g.delayed?" ⏱":""),pieces(g.current));
    row("Üblich bis "+g.until,pieces(g.mean));
  }
  metric.title="Summe der vergleichbaren Stückzahlen geteilt durch die Summe der historischen Mittelwerte bis zur selben Uhrzeit (Berlin). Normal: 80–120 %. Mindestabdeckung: die Hälfte der Titel und 80 % der gemeldeten Stücke. ⏱ = mindestens 30 Minuten alt.";
  const ring=node("div","volume-ring");
  ring.setAttribute("aria-hidden","true");
  const center=node("div","volume-center");
  center.append(node("strong","",String(g.total)),node("span","","Titel"));
  ring.append(center);
  const key=node("div","volume-key");
  const slices=[];
  let start=0;
  for (const [label,color,count] of [
    ["Erhöht","#ffad4d",g.counts?.high??0],["Normal","var(--accent)",g.counts?.normal??0],
    ["Niedrig","#79869d",g.counts?.low??0],["Ohne Vergleich","var(--line)",g.total-(g.count||0)]]) {
    const end=start+count/g.total*360;
    if (count) slices.push(color+" "+start+"deg "+end+"deg");
    start=end;
    const entry=node("div",""),dot=node("i","");
    dot.style.backgroundColor=color;
    entry.append(dot,node("span","",label),node("strong","",String(count)));
    key.append(entry);
  }
  ring.style.background="conic-gradient("+slices.join(",")+")";
  const distribution=node("div","volume-distribution");
  distribution.append(ring,key);
  main.append(metric,distribution);
  body.append(main);
  const notes=[(g.count||0)+" von "+g.total+" Titeln im Vergleich"];
  if (g.partial) notes.push(g.partial+" mit Teilvergleich");
  if (g.short) notes.push(g.short+" mit weniger als 3 Tagen");
  if (g.known<g.total) notes.push("Stückzahlen für "+g.known+" Titel");
  if (!verdict) notes.push("Datenbasis zu klein");
  note.textContent=notes.join(" · ");
}


const exclusions = {profile:"kein passendes Viertelstundenprofil", interval:"noch kein vollständiges Intervall mit Umsatz", history:"kein gemeinsamer historischer Vergleich"};

function volumeSummary(item) {
  const r=item.rating;
  const partial=Boolean(r && r.venues.length<item.markets.length);
  const reason=Object.entries(item.excluded??{}).map(([mic,key])=>mic+": "+exclusions[key]).join(" · ");
  const days=r && (r.days===1?"1 Tag":r.days+" Tage");
  const scope=r ? (partial?"Teil ":"")+r.venues.length+"/"+item.markets.length+" Plätze · "+days : "";
  const coverage=partial && item.pieces>0 && Number.isSafeInteger(item.coveredPieces)
    ? volumeFormat.format(item.coveredPieces)+" von "+volumeFormat.format(item.pieces)+" heute gemeldeten Stk. an den Vergleichsplätzen"
    : "";
  const info=r ? (partial?"Teilvergleich":"Vergleich")+" bis "+r.until+" Uhr · "+r.venues.join(", ")+
    " · "+volumeFormat.format(r.current)+" Stk. gegenüber Ø "+volumeFormat.format(r.mean)+" Stk. aus "+r.days+(r.days===1?" Handelstag":" Handelstagen") :
    item.error?"Vergleichsfehler":item.pieces===0?"Kein Umsatz an den erfassten Plätzen":"Kein belastbarer Zeitvergleich";
  const label=r ? volumeFormat.format(r.percent)+" % bis "+r.until :
    item.error?"Fehler":item.pieces===0?"Kein Umsatz":"Ohne Vergleich";
  const newer=Object.entries(item.newer??{}).map(([mic,v])=>
    mic+" bis "+v.until+" · "+volumeFormat.format(v.percent)+" % des Ø · "+v.days+(v.days===1?" Tag":" Tage"));
  const delay=item.delayed?"Vergleich mindestens 30 Minuten alt":"";
  return {label,scope,coverage,newer,hint:["Heute erfasst: "+item.markets.join(", "),info,coverage,delay,...newer,reason].filter(Boolean).join(" · ")};
}

function paintComparison(target,item) {
  if (!target) return;
  const r=item?.rating;
  if (!item?.markets) { target.textContent="Kein Zeitvergleich"; target.title=""; return; }
  const summary=volumeSummary(item);
  target.title=summary.hint;
  if (!r) { target.textContent=summary.hint; return; }
  target.textContent=(item.delayed?"Älterer Stand · ":"")+summary.label;
  const lines=[summary.scope+" · "+r.venues.join(", "),
    volumeFormat.format(r.current)+" Stk. / Ø "+volumeFormat.format(r.mean)+" Stk.",summary.coverage,...summary.newer];
  for (const line of lines) if (line) target.append(document.createElement("br"),line);
}

function createVolume({ store }) {
  const { registeredAssets, ratings } = store;
  const volumeLevels={low:"Niedrig",normal:"Normal",high:"Erhöht"};
  function paintVolumeCell(cell,isin){
    const item=ratings.get(isin),rating=item?.rating;
    const value=volumeLevels[rating?.level]??(item?.error?"Fehler":item?"\u2014":"L\u00e4dt ...");
    const hint=rating ? rating.percent+" % des Durchschnitts · "+rating.days+" Vergleichstag(e) bis "+rating.until+
      " Uhr · "+rating.venues.join(", ")+" · Normal: 80–120 %" :
      item?.error?"Volumenvergleich derzeit nicht verfügbar":item?"Keine vergleichbaren Volumendaten":"Volumenvergleich wird geladen";
    const arrows={buy_strong:["↑","starker Kaufdruck"],buy:["↗","Kaufdruck"],balanced:["→","ausgeglichen"],
      sell:["↘","Verkaufsdruck"],sell_strong:["↓","starker Verkaufsdruck"]};
    const pressure=rating?.pressure,arrow=arrows[pressure?.level];
    const display=arrow?value+" "+arrow[0]:value;
    if (Number.isSafeInteger(item?.pieces) && Array.isArray(item.markets)) {
      const amount=volumeFormat.format(item.pieces)+" Stk.";
      cell.textContent=amount+(arrow?" "+arrow[0]:"");
      cell.dataset.volumeLevel=item.delayed || rating?.days<3 || item.coveredPieces<item.pieces/2
        ? "unknown" : rating?.level??"unknown";
      cell.title=arrow?"Geschätzt: "+arrow[1]:"";
      cell.setAttribute("aria-label",arrow?amount+" · "+cell.title:amount);
      return;
    }
    if(cell.textContent!==display)cell.textContent=display;
    cell.dataset.volumeLevel=rating?.level??"unknown";
    cell.title=hint+(arrow?" · Geschätzt: "+arrow[1]+" · "+pressure.count+" Abschlüsse, "+pressure.covered+" % des Volumens":
      rating?" · Handelsrichtung: zu wenige zuordenbare Abschlüsse":"");
    cell.setAttribute("aria-label",arrow?value+" · Geschätzte Handelsrichtung: "+arrow[1]:value);
  }
  function applyRatings(batch) {
    let errors=0;
    const reuse=batch?.status==="unchanged" && store.volumeStamp && batch.stamp===store.volumeStamp;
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
    const detail=store.openDetail;
    if (detail?.comparison) paintComparison(detail.comparison,ratings.get(detail.isin));
    const ok=!errors && (reuse || batch?.status==="ok") && batch?.errors===0;
    store.volumeStamp=ok && /^[a-f0-9]{64}$/.test(batch.stamp) ? batch.stamp : null;
    return {ok:Boolean(ok),errors};
  }

  return { volumeLevels, paintVolumeCell, applyRatings };
}

function validRating(r) {
  if (r===null) return true;
  if (!r || !["low","normal","high"].includes(r.level) || !Number.isFinite(r.percent)
      || !Number.isInteger(r.days) || r.days<1 || r.days>10 || !Array.isArray(r.venues)
      || !r.venues.length || !r.venues.every(v=>typeof v==="string")
      || !/^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/.test(r.until)) return false;
  const p=r.pressure;
  return p==null || (["buy_strong","buy","balanced","sell","sell_strong"].includes(p.level)
    && Number.isInteger(p.count) && p.count>=5 && Number.isFinite(p.covered));
}

module.exports = { groupVerdict, paintVolumeGroup, createVolume, volumeSummary, paintComparison };
