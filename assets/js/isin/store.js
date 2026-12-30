"use strict";

const { localGap } = require("./hongKong");
const { restore } = require("./storage");
const { fmtPrice } = require("./format");
const { acceptRevision, displayable } = require("./readState");
const { valid, validQuote, compareTimestamp } = require("./quotes");

function createStore(busy = false) {
  return {
    entries: restore(),
    storedQuotes: new Map(),
    registeredAssets: new Map(),
    ratings: new Map(),
    ringTrends: new Map(),
    volumeStamp: null,
    volumeGroup: null,
    lastVolume: null,
    retainLast: false,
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

function applySnapshot(store, result, requireTime=false) {
  const next=acceptRevision(store,result.as_of,requireTime);
  if(requireTime && store.portfolioDay && (!result.portfolio_day || !result.portfolio_day.positions))
    throw Error("INCOMPLETE_PORTFOLIO");
  const { storedQuotes, registeredAssets, ratings } = store;
  const fresh=new Map();
  for(const item of result.items) {
    if(!item || !["stored","stale"].includes(item.status) || !valid(item.isin))continue;
    const utc=value=>typeof value==="string"?value.replace(" ","T"):"";
    const source=item.venue?.toLowerCase().startsWith(item.source?.toLowerCase())?item.venue:item.source+" · "+item.venue;
    const quote={...item,source,provider:"stored",captured_at:utc(item.observed_at),market_at:utc(item.market_at)};
    if (!validQuote(quote,item.isin)) {
      if(requireTime && storedQuotes.has(item.isin))throw Error("INVALID_QUOTE");
      continue;
    }
    const previous = storedQuotes.get(item.isin);
    quote.direction = "neutral";
    if (previous && previous.currency === quote.currency
        && (previous.unit || previous.currency) === (quote.unit || quote.currency)) {
      // Keep portfolio totals and quotes from the same response if a source regresses.
      if(next && previous.source===quote.source && previous.quote_type===quote.quote_type &&
         compareTimestamp(quote.market_at,previous.market_at)<0)throw Error("OLD_REVISION");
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
    const ref=asset.archive_price,at=Date.parse(ref?.market_at),end=Date.parse(result.as_of);
    const archive=!fresh.has(asset.isin) && ref?.mic==="XFRA" && ref.currency==="EUR" &&
        Number.isFinite(ref.price) && ref.price>0 && fmtPrice(ref.price)!=="0,00" &&
        at<=end && end-at<=7*86400000 ? ref : null;
    assets.set(asset.isin,{isin:asset.isin,name:asset.name,instrument_type,quotes:[],tracking:asset.tracking,
      ...(archive?{archive}:{}),
      ...(asset.quote_windows?{windows:asset.quote_windows}:{}),
      ...(asset.hk_profiles?{hkProfiles:asset.hk_profiles}:{}),
      ...(asset.hong_kong?{hongKong:{...asset.hong_kong,gap:localGap(asset.hong_kong,fresh.get(asset.isin)||archive)}}:{}),
      has_session_volume:asset.has_session_volume,isin_country:asset.isin_country,
      reference_venue:asset.reference_venue,listingHints:result.listing_hints?.[asset.isin]});
  }
  if(requireTime && assets.size!==result.registered.length)throw Error("INVALID_REGISTRY");
  // Publish only after validating the complete response. Keep shared Map references.
  store.tradegateNotice=next ? result.tradegate_notice??null : null;
  store.marketClock=next ? {...next,tick:clockTick()} : null;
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
  if (!displayable(store)) return null;
  const day = store.portfolioDay;
  const value = day?.positions?.[isin]?.daily_return ?? day?.watch_returns?.[isin];
  return Number.isFinite(value) ? value : null;
}

module.exports = { marketNow, createStore, applySnapshot, dailyReturn };
