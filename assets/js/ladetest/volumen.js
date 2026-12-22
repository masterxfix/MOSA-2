const { createVolume, paintVolumeGroup } = require("./volume");
const { listNames } = require("./instruments");
const { valid } = require("./quotes");
const { impulse, ringTrend } = require("./impulse");

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function volumeModel(batch) {
  const {members, group, trends, as_of} = batch;
  if (!Array.isArray(members) || !Number.isSafeInteger(as_of) || !trends ||
      !group?.levels || group.error || group.total !== members.length ||
      Object.keys(group.levels).length !== group.total || !Number.isSafeInteger(group.reported) ||
      group.reported < 0 || !Number.isInteger(group.known) || group.known < 0 || group.known > group.total)
    throw Error("Volumengruppe fehlt");
  const registeredAssets = new Map(), arrows = new Map();
  for (const {isin,name,asset_class,has_session_volume} of members) {
    if (!valid(isin) || registeredAssets.has(isin) || !Object.hasOwn(group.levels,isin) ||
        typeof name !== "string" || !name.trim() || typeof has_session_volume !== "boolean")
      throw Error("Ungültige Gruppe");
    const instrument_type = ({equity:"stock",etf:"etf",fund:"fund",other:"other"})[asset_class] || "unknown";
    registeredAssets.set(isin,{isin,name,instrument_type,has_session_volume});
    arrows.set(isin,ringTrend(impulse(trends[isin],as_of*1000)));
  }
  const store = {registeredAssets,ratings:new Map()};
  if (!createVolume({store}).applyRatings(batch).ok) throw Error("Unvollständige Volumendaten");
  return {group:store.volumeGroup,names:listNames(registeredAssets.values()),arrows};
}

export function volume(batch) {
  const {group,names,arrows} = volumeModel(batch);
  const target = document.getElementById("volume-body");
  paintVolumeGroup(target,document.getElementById("volume-note"),node,group,"ok",names,arrows);
}

// The stage-four table instantiates the same sources in its isolated measurement scope.
export { factories as volumeFactories };
