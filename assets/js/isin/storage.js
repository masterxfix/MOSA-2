"use strict";

const { valid, confirmedTypes, sourceKey, validQuote } = require("./quotes");

const KEY = "mosa2-isin-lookup-v1";
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
    if (!Array.isArray(saved)) return [];
    const seen = new Set();
    return saved.filter(entry => {
      if (!entry || !valid(entry.isin) || seen.has(entry.isin)) return false;
      seen.add(entry.isin);return true;
    }).slice(0,30).map(entry => ({isin:entry.isin,
      name:typeof entry.name === "string" && entry.name.length <= 160 ? entry.name : null,
      instrument_type:confirmedTypes.has(entry.instrument_type)?entry.instrument_type:"unknown",
      instrument_type_source:typeof entry.instrument_type_source === "string" && entry.instrument_type_source.length <= 80 ? entry.instrument_type_source : null,
      instrument_type_verified_at:typeof entry.instrument_type_verified_at === "string" && entry.instrument_type_verified_at.length <= 80 ? entry.instrument_type_verified_at : null,
      quotes:Array.isArray(entry.quotes)?entry.quotes.filter(q => validQuote(q,entry.isin)).slice(0,6):[],
      errors:Array.isArray(entry.errors)?entry.errors.filter(e=>e && (e.provider==="all" || sourceKey(e.provider)) && typeof e.code==="string")
        .slice(0,12).map(e=>({...e,source:typeof e.source==="string"&&e.source.length<=160?e.source:null})):[]}));
  } catch {return [];}
}
const save = entries => {try {
  if (entries.length) localStorage.setItem(KEY, JSON.stringify(entries));
  else localStorage.removeItem(KEY);
} catch { /* Browser storage is optional. */ }};

module.exports = { KEY, restore, save };
