"use strict";

const { valid } = require("./quotes");
const typeLabels = Object.freeze({stock:"Aktie",etf:"ETF",fund:"Fonds",other:"Sonstiges",unknown:"Unbekannt"});
const typeIcons = new Map([
  ["Aktie", ["stock", [
    ["path", {d:"M14 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v8M8 7h6M8 11h6M8 15h3"}],
    ["circle", {cx:"17", cy:"17", r:"3"}],
    ["path", {d:"m15 19-1 4 3-1 3 1-1-4"}],
  ]]],
  ["ETF", ["etf", [
    ["path", {d:"m12 3 10 5-10 5L2 8l10-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"}],
  ]]],
]);
function paintInstrumentType(cell, label) {
  if (cell.textContent === label) return;
  const definition = typeIcons.get(label);
  if (!definition) {
    cell.textContent = label;
    return;
  }
  const [kind, shapes] = definition;
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  const iconAttributes = {
    viewBox:"0 0 24 24", fill:"none", stroke:"currentColor", "stroke-width":"1.7",
    "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true", focusable:"false",
  };
  for (const [name, value] of Object.entries(iconAttributes)) icon.setAttribute(name, value);
  for (const [tag, attributes] of shapes) {
    const shape = document.createElementNS(ns, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    icon.append(shape);
  }
  const badge = document.createElement("span");
  badge.className = "market-type-badge market-type-badge--" + kind;
  const text = document.createElement("span");
  text.textContent = label;
  badge.append(icon, text);
  cell.replaceChildren(badge);
}
// Reviewed MOSA variants, keyed by M2's canonical identifier rather than MOSA object IDs.
const logoVariants = new Map([
  ["NO0010081235", ["Aktie", "logo", "light"]],
  ["DE0005936124", ["Aktie", "logo", "light"]],
  ["DE000A0JBPG2", ["Aktie", "logo", "light"]],
  ["IE00BMYDM794", ["ETF", "symbol", ""]],
]);
function validLogoIsin(isin) {
  if (!valid(isin)) return false;
  const digits = isin.replace(/[A-Z]/g, letter => String(letter.charCodeAt(0) - 55));
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 + 1);
    return total + Math.floor(value / 10) + value % 10;
  }, 0);
  return sum % 10 === 0;
}
function logoUrls(isin, type, clientId) {
  if (!clientId || !validLogoIsin(isin) || !["Aktie", "ETF"].includes(type)) return [];
  const [expectedType, preferred, theme] = logoVariants.get(isin) || [type, "icon", ""];
  if (expectedType !== type) return [];
  const path = `https://cdn.brandfetch.io/isin/${isin}/w/80/h/80${theme ? "/theme/" + theme : ""}`;
  return [...new Set([preferred, "icon", "symbol", "logo"])].map(variant =>
    `${path}/fallback/404/type/${variant}?c=${encodeURIComponent(clientId)}`);
}
const countryNames = new Intl.DisplayNames(["de"], {type:"region"});
function instrumentCountryFlag(country) {
  if (country && /^[A-Z]{2}$/.test(country)) {
    const flag = document.createElement("img");
    const description = "Herkunftsland laut ISIN: " + countryNames.of(country);
    flag.width = 13;
    flag.height = 9;
    flag.className = "market-focus-country";
    flag.loading = "lazy";
    flag.decoding = "async";
    flag.alt = description;
    flag.title = description;
    flag.referrerPolicy = "no-referrer";
    flag.addEventListener("error", () => {
      const fallback = document.createElement("abbr");
      fallback.title = description;
      fallback.className = flag.className;
      fallback.textContent = country;
      flag.replaceWith(fallback);
    }, {once:true});
    flag.src = "https://flagcdn.com/w40/" + country.toLowerCase() + ".png";
    return flag;
  }
  return null;
}
function paintInstrument(cell, name, urls, watching=false) {
  const key = JSON.stringify([name, urls, watching]);
  if (cell.dataset.instrumentLogo === key) return;
  cell.dataset.instrumentLogo = key;
  const label = document.createElement("span");
  label.className = "market-instrument";
  const tile = document.createElement("span");
  tile.className = "market-instrument-logo";
  tile.setAttribute("aria-hidden", "true");
  const initial = document.createElement("span");
  initial.textContent = [...name][0]?.toLocaleUpperCase("de-DE") || "–";
  const title = document.createElement("span");
  title.textContent = name;
  tile.append(initial);
  label.append(tile, title);
  if(watching){
    const eye=document.createElement("span");
    eye.className="market-watch-eye";
    eye.title="Unter Beobachtung";
    eye.setAttribute("role","img");
    eye.setAttribute("aria-label",eye.title);
    label.append(eye);
  }
  cell.replaceChildren(label);
  if (!urls.length) return;
  const image = document.createElement("img");
  image.alt = "";
  image.width = image.height = 28;
  image.loading = "lazy";
  image.decoding = "async";
  image.referrerPolicy = "strict-origin";
  let attempt = 0;
  function fallback(index) {
    if (index !== attempt) return;
    attempt++;
    if (attempt < urls.length) image.src = urls[attempt];
    else image.remove();
  }
  image.addEventListener("error", () => fallback(attempt));
  image.addEventListener("load", async () => {
    const index = attempt;
    try {
      await image.decode();
      if (index === attempt && image.naturalWidth > 0) tile.classList.add("market-instrument-logo-ready");
    } catch {
      fallback(index);
    }
  });
  tile.append(image);
  image.src = urls[0];
}
function typeLabel(entry) {return typeLabels[entry.instrument_type] || typeLabels.unknown;}
// Display-only abbreviation. ISIN and the full provider name remain untouched.
function shortName(entry) {
  const full=typeof entry.name==="string" && entry.name.trim()?entry.name.trim():entry.isin;
  if(entry.instrument_type==="stock"){
    const company=full.replace(/\s+(?:(?:bearer|registered|reg\.)\s+shares?|(?:Inhaber|Namens)[-\s]?Aktien)\b.*$/iu,"")
      .replace(/\s+(?:Cl\.\s*|Class\s+)[A-Z]\d*\.?$/iu,"")
      .replace(/(?:[,\s]+(?:SE\s*&\s*Co\.?\s+KGaA|Co\.?,?\s+(?:Ltd\.?|Limited)|Corporation|Corp\.?|Incorporated|Inc\.?|Limited|Ltd\.?|PLC|PBC|AG|SE|ASA))+$/iu,"")
      .trim();
    return company || full;
  }
  if(entry.instrument_type!=="etf" && entry.instrument_type!=="fund")return full;
  const acc=/\b(?:acc|accumulating|accumulation|thesaurierend)\b/iu.test(full);
  const dist=/\b(?:dist|distributing|distribution|ausschüttend)\b/iu.test(full);
  const variant=acc?" (Acc)":dist?" (Dist)":"";
  const core=full.replace(/\s+(?:UCITS\s+)?ETF\b.*$/iu,"")
    .replace(/\s+UCITS\b.*$/iu,"")
    .replace(/\s*[\s(,-]*(?:Acc|Dist)\)?\s*$/iu,"")
    .replace(/[\s,\-–—]+$/u,"").trim();
  if(core.length<5 || core===entry.isin)return full;
  return core+variant;
}
function listNames(entries){
  const names=new Map(), seen=new Set(), duplicates=new Set();
  for(const entry of entries){
    const name=shortName(entry);
    names.set(entry.isin,name);
    const key=name.toLocaleLowerCase("de-DE");
    if(seen.has(key))duplicates.add(key);
    seen.add(key);
  }
  for(const [isin,name] of names){
    if(duplicates.has(name.toLocaleLowerCase("de-DE")))names.set(isin,name+" · "+isin);
  }
  return names;
}

async function loadInstrumentLogos(root, signal, onReady) {
  const tables = root.querySelectorAll("[data-isin-table]");
  if (![...tables].some(table => table.dataset.isinLogos !== undefined)) return;
  let id;
  try {
    const response = await fetch("api/instrument_logo_config.php", {signal});
    if (!response.ok) return;
    id = (await response.json())?.client_id;
  } catch { return; }
  if (!signal.aborted && typeof id === "string" && /^[A-Za-z0-9_-]{6,200}$/.test(id)) onReady(id);
}

module.exports = { loadInstrumentLogos, typeLabel, listNames, logoUrls, paintInstrument, paintInstrumentType, instrumentCountryFlag };
