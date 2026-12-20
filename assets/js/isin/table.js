"use strict";
const { euroQuote, newerReference, displayReference } = require("./quoteDisplay");
const { marketNow } = require("./store");
const { currentRating } = require("./volume");
const { impulse, ringTrend } = require("./impulse");

const { todayInBerlin, age, date, displayUnit, fmtPrice } = require("./format");
const { validQuote, compareTimestamp } = require("./quotes");
const { listNames, typeLabel } = require("./instruments");

// Keep the normal order for ties even while the open row is displayed first.
function orderRows(all, visible, pinned, compare, prior) {
  if (compare) {
    const rank = row => prior.get(row[0]) ?? prior.size;
    visible.sort((a,b) => compare(a[5],b[5]) || rank(a)-rank(b));
  }
  const ranks = new Map(visible.map((row,index) => [row[0],index]));
  const owner = pinned && all.find(row => row[4]===pinned);
  const rows = owner ? [owner,...visible.filter(row => row!==owner)] : visible;
  return {rows,ranks};
}

function createTable({ store, root, scope, marketView, dbRegistry, filters, rowsView, volumeLevels, paintTrendBalance, paintFocus, paintContributions }) {
  const { registeredAssets, storedQuotes, ratings } = store;
  const { sortValue, compareSortValues, filterTableRows } = filters;
  const { reconcileRows, cancelRankAnimations, animateRanks } = rowsView;
  const observationCount=root.querySelector("[data-observation-count]");
  function old(quote,now) {
    const stamp=Date.parse(quote.market_at);
    return Boolean(quote.refresh_failed_at) || (quote.provider==="stored" && store.storedStatus==="error")
      || !Number.isFinite(stamp) || now-stamp>1800000;
  }
  function availableQuotes(entry) {
    return [...entry.quotes, storedQuotes.get(entry.isin)].filter(quote=>validQuote(quote,entry.isin));
  }
  function best(entry) {
    return availableQuotes(entry).sort((a,b)=>compareTimestamp(b.market_at,a.market_at)
      || compareTimestamp(b.captured_at,a.captured_at))[0] || null;
  }
  function syncDeleteButtons() {
    for (const selector of ["[data-isin-remove]", "[data-isin-db-delete]", "[data-tracking-action]"]) {
      for (const button of root.querySelectorAll(selector)) if (button.disabled !== store.busy) button.disabled = store.busy;
    }
    for (const button of root.querySelectorAll("[data-isin-db-clear]")) button.disabled = store.busy || store.storedStatus!=="ok";
  }
  const normalRanks = new WeakMap();
  let previousNames, fullNames;
  function paint({refreshContributions=false}={}) {
    if(scope.signal.aborted)return;
    const ownIsins=new Set(store.entries.map(entry=>entry.isin));
    const count = dbRegistry ? registeredAssets.size : marketView
      ? new Set([...ownIsins, ...registeredAssets.keys(), ...storedQuotes.keys()]).size
      : store.entries.length;
    if(observationCount){
      const label=count || store.storedStatus==="ok" ? String(count) : store.storedStatus==="loading" ? "…" : "—";
      if(observationCount.textContent!==label)observationCount.textContent=label;
    }
    const displayed=dbRegistry?[...registeredAssets.values()]:[...store.entries.map(entry=>{
      const registered=registeredAssets.get(entry.isin);
      return registered?{...entry,name:registered.name,instrument_type:registered.instrument_type}:entry;
    }),...[...registeredAssets.values()].filter(asset=>!ownIsins.has(asset.isin)),...[...storedQuotes.values()]
      .filter(quote=>!ownIsins.has(quote.isin) && !registeredAssets.has(quote.isin))
      .map(quote=>({isin:quote.isin,name:quote.name,quotes:[]}))];
    const namesKey = JSON.stringify(displayed.map(entry => [entry.isin, entry.name, entry.instrument_type]));
    if (namesKey !== previousNames) {
      store.displayNames = listNames(displayed);
      fullNames = new Map(displayed.map(entry => [entry.isin, entry.name || entry.isin]));
      previousNames = namesKey;
    }
    if(refreshContributions)paintContributions(store.displayNames);
    paintTrendBalance();
    const now=marketNow(store);
    const today = todayInBerlin(now);
    store.ringTrends.clear();
    for (const tbody of root.querySelectorAll("[data-isin-table]")) {
      const allRows=[];
      for(const entry of displayed){
        const main=entry.isin+":main";
        const latest=(marketView?storedQuotes.get(entry.isin):null) || best(entry);
        const analytical=dbRegistry?euroQuote(latest):latest;
        const name=store.displayNames.get(entry.isin);
        const row=latest?quoteRow(main,entry,latest,name,today,now):missingRow(main,entry,name,today,now);
        const foreign=marketView && newerReference(registeredAssets.get(entry.isin),latest,now);
        if(latest && !analytical)row[2][3]="—";
        if(foreign)displayReference(row,foreign,now,today,store.storedStatus==="ok");
        if(tbody.dataset.volumeRating!==undefined)row[2].push(volumeLevels[currentRating(ratings.get(entry.isin))?.level]??"—");
        if(ownIsins.has(entry.isin))row[3]=entry.isin;
        if(dbRegistry && registeredAssets.has(entry.isin))row[4]=entry.isin;
        if(tbody.dataset.impulse!==undefined){
          row[7]=impulse(analytical,now);
          store.ringTrends.set(entry.isin,ringTrend(row[7]));
        }
        if(store.sortColumn!==null){
          const timeSort=store.sortColumn===5||store.sortColumn===7;
          row[5]=sortValue(row[2],timeSort?(foreign||latest):analytical,row[7]);
        }
        row[6]=analytical;
        allRows.push(row);
      }
      const pinned = store.openDetail?.owner.parentElement===tbody ? store.openDetail.isin : null;
      const {rows,ranks:normal} = orderRows(allRows,filterTableRows(allRows),pinned,
        store.sortColumn===null ? null : compareSortValues,normalRanks.get(tbody) ?? new Map());
      normalRanks.set(tbody,normal);
      let before;
      if (marketView) {
        const previous = Array.from(tbody.children).filter(row => row.dataset.isinRow && row.dataset.isinRow !== "empty");
        const ranks = new Map(previous.map((row, index) => [row.dataset.isinRow, index]));
        if (previous.length && typeof tbody.animate === "function" &&
            !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
            rows.some((row, index) => ranks.has(row[0]) && ranks.get(row[0]) !== index)) {
          const top = tbody.getBoundingClientRect().top;
          before = new Map(previous.map(row => [row, row.getBoundingClientRect().top - top]));
          cancelRankAnimations();
        }
      }
      if(!rows.length){
        let message="Noch keine ISIN eingegeben.";
        if(marketView && store.storedStatus==="loading")message="Wertpapiere werden geladen …";
        else if(marketView && store.storedStatus==="error")message="Wertpapiere derzeit nicht verfügbar.";
        else if(store.watchFilter!=="all"){
          if(store.watchFilter==="watch")message="Keine beobachteten Wertpapiere.";
          else if(allRows.length)message="Alle Wertpapiere werden beobachtet.";
        }
        rows.push(["empty",null,[message]]);
      }
      reconcileRows(tbody,rows,fullNames);
      if (before) animateRanks(tbody, before);
    }
    const summary=count+" ISIN"+(count===1?"":"s")+
      (store.storedStatus==="loading"?" · Gespeicherte Kurse werden geladen":store.storedStatus==="error"
        ?" · Gespeicherte Kurse derzeit nicht verfügbar":" · Abgefragte und gespeicherte Kurse");
    for(const label of root.querySelectorAll("[data-isin-summary]")){
      if(label.textContent!==summary)label.textContent=summary;
    }
    paintFocus();
    syncDeleteButtons();
  }
  function quoteRow(key,entry,quote,name,today,now) {
    const stale=old(quote,now);
    const unit=displayUnit(quote.unit||quote.currency);
    const denomination=quote.unit && quote.unit!==quote.currency ? displayUnit(quote.currency)+" / "+unit : unit;
    let status=quote.provider==="stored"?"Gespeichert":quote.unchanged?"Unverändert":"Kurs abgerufen";
    if(marketView && quote.provider!=="stored" && store.storedStatus!=="loading")
      status+=store.storedStatus==="ok"?" · Kein neuer gespeicherter Kurs":" · Hintergrundabruf fehlgeschlagen";
    return [key,stale?"stale":"stored",[
      name,typeLabel(entry),fmtPrice(quote.price)+" "+unit,
      marketView && denomination==="€" ? quote.quote_type : denomination+" · "+quote.quote_type,
      quote.source,date(quote.market_at,today),date(quote.captured_at,today),age(quote,now),entry.isin,(stale?"Veraltet · ":"")+status
    ]];
  }
  function missingRow(key,entry,name,today,now) {
    const ref=marketView && registeredAssets.get(entry.isin)?.archive;
    if(ref && now-Date.parse(ref.market_at)<=7*86400000){
      const stamp=date(ref.market_at,today);
      return [key,"reference",[name,typeLabel(entry),fmtPrice(ref.price)+" €","—","—",stamp,"—",
        age(ref,now),entry.isin,"Frankfurt · "+stamp]];
    }
    const status=registeredAssets.has(entry.isin)?"In DB registriert · Kein gespeicherter Kurs":"Kein erfolgreicher Kurs vorhanden";
    return [key,"missing",[name,typeLabel(entry),"—","—","—","—","—","—",entry.isin,status]];
  }

  return { paint, syncDeleteButtons };
}

module.exports = { orderRows, createTable };
