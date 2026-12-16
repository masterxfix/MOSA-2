"use strict";

const { restore } = require("./storage");
const { fmtPrice } = require("./format");
const { valid, validQuote } = require("./quotes");

function createStore(busy = false) {
  return {
    entries: restore(),
    storedQuotes: new Map(),
    registeredAssets: new Map(),
    ratings: new Map(),
    ringTrends: new Map(),
    volumeStamp: null,
    volumeGroup: null,
    displayNames: new Map(),
    storedStatus: "loading",
    storedRead: null,
    nextStoredAt: null,
    busy,
    portfolioDay: null,
    portfolioHistory: null,
    portfolioOpen: false,
    portfolioPeriod: "day",
    watchFilter: "all",
    sortColumn: null,
    logoClientId: null,
    openDetail: null
  };
}

// Advance the server's UTC snapshot monotonically between reads, even if the device clock differs.
const clockTick=()=>globalThis.performance?.now?.()??Date.now();
function marketNow(store, tick=clockTick()) {
  const clock=store.marketClock;
  return clock ? clock.asOf+Math.max(0,tick-clock.tick) : Date.now();
}

function applySnapshot(store, result) {
  const { storedQuotes, registeredAssets, ratings } = store;
  const fresh=new Map();
  for(const item of result.items) {
    if(!item || !["stored","stale"].includes(item.status) || !valid(item.isin))continue;
    const utc=value=>typeof value==="string"?value.replace(" ","T"):"";
    const source=item.venue?.toLowerCase().startsWith(item.source?.toLowerCase())?item.venue:item.source+" · "+item.venue;
    const quote={...item,source,provider:"stored",captured_at:utc(item.observed_at),market_at:utc(item.market_at)};
    if (!validQuote(quote,item.isin)) continue;
    const previous = storedQuotes.get(item.isin);
    quote.direction = "neutral";
    if (previous && previous.currency === quote.currency
        && (previous.unit || previous.currency) === (quote.unit || quote.currency)) {
      if (previous.price !== quote.price && fmtPrice(previous.price) !== fmtPrice(quote.price)) {
        quote.direction = Number(quote.price) > Number(previous.price) ? "up" : "down";
      } else if (previous.market_at === quote.market_at && previous.captured_at === quote.captured_at
          && previous.source === quote.source && previous.quote_type === quote.quote_type) {
        quote.direction = previous.direction;
      }
    }
    fresh.set(item.isin,quote);
  }
  const assets = new Map();
  for(const asset of result.registered || []) {
    if(!asset || !valid(asset.isin) || typeof asset.name!=="string" || !asset.name.trim())continue;
    const instrument_type=({equity:"stock",etf:"etf",fund:"fund",other:"other"})[asset.asset_class] || "unknown";
    assets.set(asset.isin,{isin:asset.isin,name:asset.name,instrument_type,quotes:[],tracking:asset.tracking,
      has_session_volume:asset.has_session_volume,isin_country:asset.isin_country,
      reference_venue:asset.reference_venue,listingHints:result.listing_hints?.[asset.isin]});
  }
  // Publish only after validating the complete response. Keep shared Map references.
  const asOf=typeof result.as_of==="string" ? Date.parse(result.as_of.replace(" ","T").replace(/(\.\d{3})\d+Z$/,"$1Z")) : NaN;
  store.marketClock=Number.isFinite(asOf) ? {asOf,tick:clockTick()} : null;
  registeredAssets.clear();
  for (const isin of ratings.keys()) if (!assets.has(isin)) ratings.delete(isin);
  for (const [isin, asset] of assets) {
    registeredAssets.set(isin, asset);
    if(asset.has_session_volume===false)ratings.set(asset.isin,{rating:null,noSession:true});
    else if(ratings.get(asset.isin)?.noSession)ratings.delete(asset.isin);
  }
  storedQuotes.clear();
  for(const [isin,quote] of fresh)storedQuotes.set(isin,quote);
  store.portfolioDay=result.portfolio_day;
  if(store.portfolioDay?.days)store.portfolioHistory={key:store.portfolioDay.history_key,days:store.portfolioDay.days,coverage:store.portfolioDay.day_coverage};
}

// Use the instrument return, never the weighted contribution to the portfolio.
function dailyReturn(store, isin) {
  if (store.storedStatus !== "ok") return null;
  const day = store.portfolioDay;
  const value = day?.positions?.[isin]?.daily_return ?? day?.watch_returns?.[isin];
  return Number.isFinite(value) ? value : null;
}

module.exports = { marketNow, createStore, applySnapshot, dailyReturn };
