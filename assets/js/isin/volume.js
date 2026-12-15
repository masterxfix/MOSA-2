"use strict";


const { volumeFormat } = require("./format");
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
  if (!r || !item.markets) { target.textContent="Kein Zeitvergleich"; target.title=""; return; }
  const summary=volumeSummary(item);
  target.textContent=(item.delayed?"Älterer Stand · ":"")+r.venues.join(", ")+" bis "+r.until+" Uhr";
  const lines=[volumeFormat.format(r.current)+" Stk. / Ø "+volumeFormat.format(r.mean)+" Stk. · "+
    volumeFormat.format(r.percent)+" % · "+(r.days===1?"1 Tag":r.days+" Tage"),summary.coverage,...summary.newer];
  for (const line of lines) if (line) target.append(document.createElement("br"),line);
  target.title=summary.hint;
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
      const summary=volumeSummary(item);
      const amount=volumeFormat.format(item.pieces)+" Stk.";
      const comparison=summary.label+(arrow?" "+arrow[0]:"");
      const note=document.createElement("small");
      note.textContent=comparison;
      if (item.delayed) note.textContent+=" ⏱";
      if (summary.scope) note.append(document.createElement("br"),summary.scope);
      cell.textContent=amount;
      cell.append(document.createElement("br"),note);
      cell.dataset.volumeLevel=item.delayed || rating?.days<3 || item.coveredPieces<item.pieces/2
        ? "unknown" : rating?.level??"unknown";
      cell.title=summary.hint+(arrow?" · Geschätzt: "+arrow[1]:"");
      cell.setAttribute("aria-label",amount+" · "+comparison+" · "+cell.title);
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

module.exports = { createVolume, volumeSummary, paintComparison };
