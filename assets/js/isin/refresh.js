"use strict";

const { applySnapshot } = require("./store");
const { readNotice } = require("./readState");

const REGISTERED="api/market.php?view=registered";
function request(url,signal){
  return fetch(url,{credentials:"same-origin",cache:"no-store",signal,headers:{Accept:"application/json"}});
}

// Only after a real menu selection. The destination consumes this read once, with
// its original start time and deadline, even when the fragment arrives later.
function prepareRegistered(signal){
  if(document.hidden||signal.aborted)return null;
  const controller=new AbortController();
  const started=performance.now(),timer=setTimeout(()=>controller.abort(),8000);
  const cancel=()=>{clearTimeout(timer);controller.abort();};
  signal.addEventListener("abort",cancel,{once:true});
  const response=request(REGISTERED,controller.signal);
  response.catch(()=>{}); // Mount handles the original rejection, unless navigation was cancelled.
  return {started,controller,timer,response,cancel};
}

function createRefresh({ store, root, scope, marketView, paint, applyRatings, portfolioRequestMode }) {
  const withVolume=Boolean(marketView && root.querySelector("[data-volume-rating]"));
  const storedRoot=root===document ? document.querySelector("[data-isin-stored-quotes]") : root;
  const countdownLabel=root.querySelector("[data-isin-next-check]");
  const notice=marketView && root.querySelector("[data-market-read-notice]");
  let failures=0;
  const readInfo=marketView && root.querySelector("[data-observation-count]");
  const localClock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",timeStyle:"medium"});
  const READ_INTERVAL=30000;
  const STORED_URL=marketView?REGISTERED:"api/market.php?view=best";
  // Server as_of is also the time passed to registeredRatings. Do not send a
  // previous quarter's stamp when the next request crosses a Berlin quarter.
  let stampDeadline=Infinity;
  let storedTimer = null, storedStopped = false, readCount = 0;
  let countdownTimer=null;
  let cancelRead = null;
  const tabVisible=()=>!document.hidden;
  // One lightweight display clock. It reads the scheduler's exact monotonic
  // deadline; it never starts an additional network request.
  function showCountdown() {
    if(!countdownLabel || scope.signal.aborted)return;
    let label;
    if(storedStopped)label="Automatische Aktualisierung angehalten";
    else if(store.storedRead)label="Daten werden aktualisiert …";
    else if(!tabVisible())label="Automatische Aktualisierung pausiert (Tab inaktiv)";
    else if(store.busy)label="Automatische Aktualisierung pausiert";
    else if(store.nextStoredAt===null)label="Automatische Aktualisierung startet …";
    else {
      const remaining=Math.max(0,Math.ceil((store.nextStoredAt-performance.now())/1000));
      label=remaining>0?"Nächste automatische Aktualisierung in "+remaining+" s"
        :"Automatische Aktualisierung startet …";
    }
    if(countdownLabel.textContent!==label)countdownLabel.textContent=label;
  }
  function tickCountdown() {
    if(countdownTimer!==null){clearTimeout(countdownTimer);countdownTimer=null;}
    if(scope.signal.aborted || !marketView || !countdownLabel)return;
    showCountdown();
    if(!storedStopped && tabVisible() && !store.busy){
      countdownTimer=setTimeout(()=>{countdownTimer=null;tickCountdown();},1000);
    }
  }
  function scheduleStoredRead() {
    if(storedTimer!==null){clearTimeout(storedTimer);storedTimer=null;}
    if(scope.signal.aborted || !marketView || !storedRoot)return;
    const active=tabVisible();
    if(storedRoot.dataset.isinTabActive!==String(active))storedRoot.dataset.isinTabActive=String(active);
    tickCountdown();
    if(storedStopped || !active || store.busy || store.storedRead)return;
    storedTimer=setTimeout(()=>{
      storedTimer=null;
      loadStoredQuotes();
    },store.nextStoredAt===null?0:Math.max(0,store.nextStoredAt-performance.now()));
  }
  function loadStoredQuotes(initial=null) {
    if (store.storedRead) return store.storedRead;
    if(scope.signal.aborted || !storedRoot || storedStopped || store.busy
      || (marketView && !tabVisible())){initial?.cancel();return;}
    const firstRead=store.nextStoredAt===null;
    const started=initial?.started??performance.now();
    store.nextStoredAt=started+READ_INTERVAL;
    // MOSA's chart pattern: one same-origin read at a time, separate from provider lookups.
    const controller=initial?.controller??new AbortController();
    const timer=initial?.timer??setTimeout(()=>controller.abort(),8000);
    cancelRead=()=>{clearTimeout(timer);controller.abort();};
    store.storedRead=Promise.resolve().then(async()=>{
      let reused=false,asOf=NaN,problem="";
      let httpStatus=0, volume={ok:!withVolume,errors:0};
      const mode=portfolioRequestMode();
      try {
        const url=STORED_URL+(mode?"&portfolio_chart="+mode:"")
          +(withVolume && store.volumeStamp && started<stampDeadline?"&volume_seen="+store.volumeStamp:"");
        const prepared=initial && url===REGISTERED;
        if(initial&&!prepared)throw Error("UNEXPECTED_INITIAL_VIEW");
        const response=await (prepared?initial.response:request(url,controller.signal));
        httpStatus=response.status;
        if(httpStatus===401 || httpStatus===403)storedStopped=true;
        if(!response.ok)throw Error("MARKET_READ");
        const result=await response.json();
        if(result.status!=="ok" || !Array.isArray(result.items) || (marketView && !Array.isArray(result.registered)))throw Error("MARKET_READ");
        if (scope.signal.aborted) return;
        if(controller.signal.aborted)throw Error("READ_TIMEOUT");
        applySnapshot(store, result, Boolean(marketView));
        store.retainLast=false;
        if (withVolume) {
          asOf=store.marketClock?.asOf??NaN;
          volume=applyRatings(result.volume);
          if(!volume.ok)problem="volume";
          stampDeadline=Number.isFinite(asOf) ? started+(900000-asOf%900000) : Infinity;
          reused=result.volume?.status==="unchanged";
        }
        store.storedStatus="ok";
      } catch(error) {
        store.storedStatus="error";
        store.retainLast=Boolean(store.marketClock && !storedStopped);
        problem=storedStopped?"access":error?.message==="OLD_REVISION"?"old":
          controller.signal.aborted?"timeout":"read";
      }
      finally {
        clearTimeout(timer);
        cancelRead=null;
        store.storedRead=null;
        if(scope.signal.aborted)return;
        if(marketView){
          // Local timings distinguish background requests from initial page readiness.
          storedRoot.dataset.isinReadCount=String(++readCount);
          storedRoot.dataset.isinReadStartedMs=String(Math.round(started));
          storedRoot.dataset.isinReadDurationMs=String(Math.round(performance.now()-started));
          storedRoot.dataset.isinReadHttp=String(httpStatus);
          storedRoot.dataset.volumeErrors=String(volume.errors);
        }
        if(notice){
          failures=problem?failures+1:0;
          // Independent of rendering and provider requests. Never block the next refresh.
          try {
            globalThis.MosaTickets?.sample(problem || "ok",httpStatus,
              Math.round(performance.now()-started),store.marketClock?.asOf);
          } catch { /* An unavailable journal must not hide the warning. */ }
          const message=readNotice(store,problem);
          if(notice.textContent!==message)notice.textContent=message;
          notice.hidden=!message;
          notice.dataset.level=storedStopped || failures>1?"late":"warning";
        }
        paint({refreshContributions:true});
        if(marketView)storedRoot.dataset.dataSuccess=String(store.storedStatus==="ok" && volume.ok);
        if(readInfo && withVolume){
          const ok=store.storedStatus==="ok" && volume.ok;
          const state=!ok ? "Abruf unvollständig · "+readNotice(store,problem) : !store.volumeStamp ? "Volumen ohne Cache-Freigabe" :
            "Volumen "+(reused?"wiederverwendet":"geladen")+" · Cache "+store.volumeStamp.slice(0,12);
          const when=Number.isFinite(asOf) ? "Server "+localClock.format(asOf) : "Browser "+localClock.format(Date.now());
          readInfo.title="Abruf "+readCount+" · "+when+" Uhr (Berlin) · "+
            Math.round(performance.now()-started)+" ms · "+state;
        }
        if(firstRead && marketView)storedRoot.dataset.isinFirstRenderMs=String(Math.round(performance.now()));
        scheduleStoredRead();
        const wanted=portfolioRequestMode();
        if(store.storedStatus==="ok" && wanted && wanted!==mode)loadStoredQuotes();
        if(firstRead)requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if(scope.signal.aborted)return;
          storedRoot.dataset.dataReadyMs=String(Math.round(performance.now()));
        }));
      }
    });
    tickCountdown();
    return store.storedRead;
  }
  async function reloadDatabase() {
    store.nextStoredAt=null;
    await loadStoredQuotes();
  }
  function dispose() {
    if(storedTimer!==null)clearTimeout(storedTimer);
    if(countdownTimer!==null)clearTimeout(countdownTimer);
    cancelRead?.();
  }

  return { loadStoredQuotes, scheduleStoredRead, reloadDatabase, dispose };
}

module.exports = { createRefresh, prepareRegistered };
