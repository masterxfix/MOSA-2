"use strict";


const { volumeFormat } = require("./format");
const exclusions = {profile:"kein passendes Viertelstundenprofil", interval:"noch kein vollständiges Intervall mit Umsatz", history:"kein gemeinsamer historischer Vergleich"};

function volumeSummary(item) {
  const r=item.rating;
  const partial=Boolean(r && r.venues.length<item.markets.length);
  const reason=Object.entries(item.excluded??{}).map(([mic,key])=>mic+": "+exclusions[key]).join(" · ");
  const info=r ? (partial?"Teilvergleich":"Vergleich")+" bis "+r.until+" Uhr · "+r.venues.join(", ")+
    " · "+volumeFormat.format(r.current)+" Stk. gegenüber Ø "+volumeFormat.format(r.mean)+" Stk. aus "+r.days+" Handelstag(en)" :
    item.error?"Vergleichsfehler":item.pieces===0?"Kein Umsatz an den erfassten Plätzen":"Kein belastbarer Zeitvergleich";
  const label=r ? volumeFormat.format(r.percent)+" %"+(partial?" · Teil":"")+(r.days<3?" · "+r.days+" T.":"") :
    item.error?"Fehler":item.pieces===0?"Kein Umsatz":"Ohne Vergleich";
  return {label,hint:["Heute erfasst: "+item.markets.join(", "),info,reason].filter(Boolean).join(" · ")};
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
      cell.textContent=amount;
      cell.append(document.createElement("br"),note);
      cell.dataset.volumeLevel=rating?.level??"unknown";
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

module.exports = { createVolume, volumeSummary };
