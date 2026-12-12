"use strict";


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
        ratings.set(isin,{error:true});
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

module.exports = { createVolume };
