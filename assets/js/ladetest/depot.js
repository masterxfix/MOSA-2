// The test always starts in euros. A unit change is local to this one measurement.
const window = {localStorage:{getItem:()=>null,setItem:()=>{}}};
const {createContributions} = require("./contributions");
const {listNames} = require("./instruments");
const {valid} = require("./quotes");

export function contributions(day, scope) {
  const {holdings,positions,total,covered} = day;
  if (!day.euro_available || !Array.isArray(holdings) || holdings.length !== total ||
      !positions || Array.isArray(positions) || Object.keys(positions).length !== total) throw Error("Depotdaten fehlen");
  const registeredAssets = new Map();
  let priced = 0;
  for (const {isin,name,asset_class} of holdings) {
    const position = positions[isin];
    if (!valid(isin) || typeof name !== "string" || !name.trim() || registeredAssets.has(isin) || !position)
      throw Error("Position fehlt");
    if (position.contribution !== null) {
      if (![position.contribution,position.weight,position.daily_return,position.daily_eur].every(Number.isFinite))
        throw Error("Bewertung fehlt");
      priced++;
    } else if (position.daily_eur != null) throw Error("Widersprüchliche Bewertung");
    const instrument_type = ({equity:"stock",etf:"etf",fund:"fund",other:"other"})[asset_class] || "unknown";
    registeredAssets.set(isin,{isin,name,instrument_type});
  }
  if (priced !== covered) throw Error("Abdeckung fehlt");
  const displayNames = listNames(registeredAssets.values());
  const store = {registeredAssets,displayNames,portfolioDay:day,storedStatus:"ok",watchFilter:"all"};
  const root = document.querySelector('[data-module="contributions"]');
  const view = createContributions({store,root:root.parentElement,scope,listeners:{signal:scope.signal}});
  view.paintContributions(displayNames);
}
