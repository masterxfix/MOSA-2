"use strict";


function createVolume({ store, root, scope, paint }) {
  const { registeredAssets, ratings } = store;
  const volumeLevels={low:"Niedrig",normal:"Normal",high:"Erhöht"};
  let assessingVolume=false;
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
  async function refreshVolumeRatings(){
    if(assessingVolume || !root.querySelector("[data-volume-rating]") || document.hidden)return;
    assessingVolume=true;
    let changed = false;
    try{
      for(const [isin,asset] of [...registeredAssets]){
        if(scope.signal.aborted || document.hidden)break;
        const period=Math.floor(Date.now()/900000);
        if(asset.has_session_volume===false)continue;
        const previous=ratings.get(isin);
        if(previous?.period===period && !previous.noSession && !previous.error)continue;
        try{
          const response=await fetch("api/market.php?view=volume_rating&isin="+encodeURIComponent(isin),{
            credentials:"same-origin",cache:"no-store",signal:AbortSignal.any([scope.signal,AbortSignal.timeout(8000)])});
          if(!response.ok)throw Error("volume_rating");
          const data=await response.json();
          if(data.status!=="ok" || data.isin!==isin)throw Error("volume_rating");
          if (scope.signal.aborted || !registeredAssets.has(isin) ||
              registeredAssets.get(isin).has_session_volume === false) continue;
          ratings.set(isin,{period,rating:data.rating});
        }catch{
          if(scope.signal.aborted)break;
          if (!registeredAssets.has(isin) || registeredAssets.get(isin).has_session_volume === false) continue;
          ratings.set(isin,{period,error:true});
        }
        changed = true;
      }
    } finally {
      assessingVolume = false;
      if (changed && !scope.signal.aborted) paint();
    }
  }

  return { volumeLevels, paintVolumeCell, refreshVolumeRatings };
}

module.exports = { createVolume };
