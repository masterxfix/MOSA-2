"use strict";

const { loadInstrumentLogos } = require("./isin/instruments");
const { valid } = require("./isin/quotes");
const { KEY, restore } = require("./isin/storage");
const { createStore } = require("./isin/store");
const { createRefresh, prepareRegistered } = require("./isin/refresh");
const { createVolume } = require("./isin/volume");
const { createFilters } = require("./isin/filters");
const { createContributions } = require("./isin/contributions");
const { createPortfolio } = require("./isin/portfolio");
const { createFacts } = require("./isin/facts");
const { createCharts } = require("./isin/charts");
const { createDetails } = require("./isin/details");
const { createWatchlist } = require("./isin/watchlist");
const { createTable } = require("./isin/table");
const { createRows } = require("./isin/rows");
const { createRegistry } = require("./isin/registry");
const { createRequests } = require("./isin/requests");

// A manual request can finish after the user has left and re-entered the page.
const lifecycle = { manualOwner: null, currentView: null };

function prepare(signal){
  return lifecycle.manualOwner?null:prepareRegistered(signal);
}

function mount(root,initial=null) {
  const forms = [...root.querySelectorAll("[data-isin-form]")];
  if (!forms.length){initial?.cancel();return {dispose() {}};}
  const scope = new AbortController();
  const listeners = {signal:scope.signal};
  const marketView=root.querySelector("[data-isin-market-view]");
  const dbRegistry=marketView?.dataset.marketRegistry!==undefined;
  const trendBalance=root.querySelector("[data-trend-balance]");
  const store = createStore(Boolean(lifecycle.manualOwner));
  const context = { store, root, scope, listeners, marketView, dbRegistry };
  function paint(options) { table.paint(options); }
  function paintFocus() { charts.paintFocus(); }
  function loadStoredQuotes() { return refresh.loadStoredQuotes(); }
  function showError(...args) { requests.showError(...args); }
  const filters = createFilters({ ...context, paint });
  const volume = createVolume({ store });
  const portfolio = createPortfolio({ store, trendBalance, listeners, paintFocus, loadStoredQuotes });
  const refresh = createRefresh({ ...context, paint, applyRatings: volume.applyRatings,
    portfolioRequestMode: portfolio.portfolioRequestMode });
  const contributions = createContributions(context);
  const { paintFocusFacts } = createFacts({ store, root, trendBalance });
  const charts = createCharts({ ...context, portfolio, paintFocusFacts, loadStoredQuotes });
  const { paintTracking } = createWatchlist({ store });
  const { closeDetail, toggleDetail } = createDetails({
    store, dbRegistry, trendBalance, contributions, paint, paintFocus, paintFocusFacts, paintTracking
  });
  const rowsView = createRows({ ...context, closeDetail, paintTracking, paintVolumeCell: volume.paintVolumeCell });
  const table = createTable({ ...context, filters, rowsView, paintFocus, volumeLevels: volume.volumeLevels,
    paintTrendBalance: portfolio.paintTrendBalance, paintContributions: contributions.paintContributions });
  const registry = createRegistry({ ...context, forms, setBusy, paint, showError, reloadDatabase: refresh.reloadDatabase });
  const { changeRegistry, removeEntry, deleteFromDatabase, clearDatabaseMarketData } = registry;
  const requests = createRequests({ ...context, forms, lifecycle, setBusy, paint, refresh, changeRegistry });
  const { submit, refreshAll, view } = requests;
  const { scheduleStoredRead } = refresh;

  loadInstrumentLogos(root, scope.signal, clientId => {
    store.logoClientId = clientId;
    if (store.registeredAssets.size || store.entries.length || store.storedQuotes.size) paint();
  });

  function setBusy(value) {
    store.busy=value;
    for(const form of forms){const button=form.querySelector("button[type=submit]");if(button)button.disabled=value;}
    for(const button of root.querySelectorAll("[data-isin-refresh]"))button.disabled=value;
    table.syncDeleteButtons();
    scheduleStoredRead();
  }
  for(const form of forms) form.addEventListener("submit",event=>{event.preventDefault();submit(form);},listeners);
  for(const button of root.querySelectorAll("[data-isin-refresh]"))button.addEventListener("click",refreshAll,listeners);
  for(const table of root.querySelectorAll("[data-isin-table]")) table.addEventListener("click",event=>{
    const tracking=event.target.closest("[data-tracking-action]");
    if(tracking && store.openDetail?.actions?.contains(tracking)){
      changeRegistry(forms[0],tracking.dataset.trackingAction,store.openDetail.isin);
      return;
    }
    const button=event.target.closest("[data-isin-remove]");
    if(button) removeEntry(button.dataset.isinRemove);
    const remote=event.target.closest("[data-isin-db-delete]");
    if(remote)deleteFromDatabase(remote.dataset.isinDbDelete);
    const owner=event.target.closest("tr[data-detail-isin]");
    if(owner&&(event.target.closest("[data-isin-details-toggle]")||
        !event.target.closest("button,a,summary,input,select,textarea,details")))toggleDetail(owner);
  },listeners);
  for(const button of root.querySelectorAll("[data-isin-db-clear]")) button.addEventListener("click",clearDatabaseMarketData,listeners);
  if(marketView){
    document.addEventListener("visibilitychange",scheduleStoredRead,listeners);
    window.addEventListener("pageshow",scheduleStoredRead,listeners);
    window.addEventListener("storage",event=>{
      if(store.busy || (event.key!==KEY && event.key!==null))return;
      store.entries=restore();paint();scheduleStoredRead();
    },listeners);
  }
  lifecycle.currentView=view;
  if(store.busy)setBusy(true);
  paint();
  const ready=refresh.loadStoredQuotes(initial);
  return {ready,dispose(){
    scope.abort();
    rowsView.cancelRankAnimations();
    store.openDetail?.request.abort();
    refresh.dispose();
    if (lifecycle.currentView === view) lifecycle.currentView = null;
  }};
}

globalThis.MosaWeek=Object.freeze(require("./isin/weekly"));
globalThis.MosaIsinLookup=Object.freeze({valid,mount,prepare});
if (!document.querySelector("[data-site-shell]")) mount(document);
