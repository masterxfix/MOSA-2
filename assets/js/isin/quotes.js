"use strict";

// No client-side provider catalog: the MOSA core defines response scopes.
const sourceKey = value => typeof value==="string" && /^[a-z][a-z0-9_]{2,63}$/.test(value);
const confirmedTypes = new Set(["stock","etf","fund","other"]);
const valid = value => typeof value === "string" && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(value);
const validQuote = (quote, isin) => Boolean(quote && quote.isin===isin && (quote.provider==="stored" || sourceKey(quote.provider))
  && typeof quote.price === "string" && /^\d+(?:\.\d{1,12})?$/.test(quote.price)
  && Number(quote.price)>0 && /^[A-Z]{3}$/.test(quote.currency)
  && typeof quote.market_at === "string" && Number.isFinite(Date.parse(quote.market_at))
  && typeof quote.captured_at === "string" && Date.parse(quote.market_at)<=Date.parse(quote.captured_at));
function compareTimestamp(a,b) {
  const fraction=value=>Number((value.match(/\.(\d{4,6})Z$/)?.[1]||"").padEnd(6,"0").slice(3));
  return Date.parse(a)-Date.parse(b) || fraction(a)-fraction(b);
}
function updateQuote(previous, record) {
  if (!previous || compareTimestamp(record.market_at,previous.market_at)>0) return record;
  const {refresh_failed_at, ...retained}=previous;
  return {...retained, unchanged:true};
}

module.exports = { valid, sourceKey, confirmedTypes, validQuote, compareTimestamp, updateQuote };
