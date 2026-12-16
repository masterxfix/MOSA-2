"use strict";

const { compareTimestamp } = require("./quotes");
const { pressureShare, currentRating } = require("./volume");
const { dailyReturn } = require("./store");
const { courseTrend } = require("./cells");

function createFilters({ store, root, marketView, listeners, paint }) {
  const { registeredAssets } = store;
  const sortButtons = [...root.querySelectorAll("[data-isin-sort]")];
  const sortCollator = new Intl.Collator("de-DE", {numeric:true, sensitivity:"base"});
  let sortDirection = 1;
  function sortValue(values, quote, movement) {
    switch (store.sortColumn) {
      case 13: return movement?.strength ?? null;
      case 12: return pressureShare(store.ratings.get(values[8]));
      case 11: return dailyReturn(store, values[8]);
      case 10: {
        const rating=currentRating(store.ratings.get(values[8]));
        return rating?.exactPercent??rating?.percent??null;
      }
      case 2: return quote ? Number(quote.price) : null;
      case 3: {
        if (!marketView) return values[3]==="—" ? null : values[3];
        const bid=Number(quote?.bid), ask=Number(quote?.ask);
        const hasBid=Number.isFinite(bid) && bid>0, hasAsk=Number.isFinite(ask) && ask>0;
        return hasBid || hasAsk ? [hasBid?bid:null,hasAsk?ask:null] : null;
      }
      case 4: return marketView ? courseTrend(quote) : values[4];
      case 5: return quote?.market_at ?? null;
      case 6: {
        const points = quote?.history;
        return points?.length >= 2 && Number(points[0][1]) > 0
          ? Number(points[points.length - 1][1]) / Number(points[0][1]) - 1 : null;
      }
      case 7: return quote?.market_at ?? null;
      default: return values[store.sortColumn] === "—" ? null : values[store.sortColumn];
    }
  }
  function compareSortValues(a, b) {
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    if (marketView && store.sortColumn===3) {
      // Keep absent sides last in either direction, including ask-only prices.
      for (let i=0;i<2;i++) {
        if (a[i]===b[i]) continue;
        if (a[i]===null || b[i]===null) return a[i]===null?1:-1;
        return sortDirection*(a[i]-b[i]);
      }
      return 0;
    }
    if ((marketView && store.sortColumn === 4) || store.sortColumn === 2 || store.sortColumn === 6 || store.sortColumn === 10 || store.sortColumn === 11 || store.sortColumn === 12 || store.sortColumn === 13) return sortDirection * (a - b);
    if (store.sortColumn >= 5 && store.sortColumn <= 7)
      return sortDirection * (store.sortColumn === 7 ? compareTimestamp(b, a) : compareTimestamp(a, b));
    return sortDirection * sortCollator.compare(a, b);
  }
  function updateSortHeaders() {
    for (const headerButton of sortButtons) {
      const heading = headerButton.parentNode;
      if (Number(headerButton.dataset.isinSort) === store.sortColumn)
        heading.setAttribute("aria-sort", sortDirection === 1 ? "ascending" : "descending");
      else heading.removeAttribute("aria-sort");
    }
  }
  const filterButtons = [...root.querySelectorAll("[data-watch-filter]")];
  const filterKey = "m2-market-watch-filter";
  try {
    const saved = sessionStorage.getItem(filterKey);
    if (filterButtons.some(button => button.dataset.watchFilter === saved)) store.watchFilter = saved;
  } catch { /* The filter also works without session storage. */ }
  for (const button of filterButtons) button.addEventListener("click", () => {
    if (store.watchFilter === button.dataset.watchFilter) return;
    store.watchFilter = button.dataset.watchFilter;
    try { sessionStorage.setItem(filterKey, store.watchFilter); } catch { /* Keep the in-memory choice. */ }
    paint({refreshContributions:true});
  }, listeners);

  function filterTableRows(rows) {
    if (!filterButtons.length) return rows;
    const groups = {all: rows, watch: [], other: []};
    for (const row of rows) {
      const group = registeredAssets.get(row[4])?.tracking === "watch" ? "watch" : "other";
      groups[group].push(row);
    }
    for (const button of filterButtons) {
      const key = button.dataset.watchFilter;
      const active = String(key === store.watchFilter);
      if (button.getAttribute("aria-pressed") !== active) button.setAttribute("aria-pressed", active);
      const count = button.querySelector("small");
      const label = rows.length || store.storedStatus === "ok" ? String(groups[key].length)
        : store.storedStatus === "loading" ? "…" : "—";
      if (count.textContent !== label) count.textContent = label;
    }
    return groups[store.watchFilter];
  }
  const sortKey = "m2-market-table-sort";
  try {
    const saved = JSON.parse(sessionStorage.getItem(sortKey));
    if (saved && sortButtons.some(button => Number(button.dataset.isinSort) === saved.column)
        && [1, -1].includes(saved.direction)) {
      store.sortColumn = saved.column;
      sortDirection = saved.direction;
      updateSortHeaders();
    }
  } catch { /* Session storage may be unavailable. */ }
  for (const button of sortButtons) button.addEventListener("click", () => {
    const column = Number(button.dataset.isinSort);
    sortDirection = store.sortColumn === column ? -sortDirection : column===13 ? -1 : 1;
    store.sortColumn = column;
    updateSortHeaders();
    try { sessionStorage.setItem(sortKey, JSON.stringify({column, direction: sortDirection})); }
    catch { /* Sorting remains available without storage. */ }
    paint();
  }, listeners);

  return { sortValue, compareSortValues, filterTableRows };
}

module.exports = { createFilters };
