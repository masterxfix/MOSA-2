"use strict";

// A quote object belongs to one validated snapshot. Keep only the most recent request.
function createChartReader(signal, onChange) {
  let current = null;
  let recent = null;

  async function load(request, isin) {
    try {
      const response = await fetch("api/market.php?view=chart&isin=" + encodeURIComponent(isin), {
        cache: "no-store", headers: request.weekly ? {"X-M2-Forecast":"week"} : {}, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
      });
      if (!response.ok) throw Error("CHART_READ");
      const data = await response.json();
      if (data.isin !== isin || !data.ranges) throw Error("CHART_DATA");
      request.ranges = data.ranges;
    } catch {
      request.error = true;
    }
    if (current === request && !signal.aborted) onChange();
  }

  function select(isin, quote, weekly=false, asOf=0) {
    if (!isin || !quote) {
      current = null;
      return null;
    }
    const key = JSON.stringify([isin, quote.market_at, quote.source, quote.unit, quote.currency, quote.price]);
    // A checkpoint can fall between quotes. Recheck it once on a later server snapshot.
    const saved=recent?.request.ranges?.week?.forecast;
    const trials=saved?.trials;
    const pending=Math.min(...[saved?.stats?.next,saved?.targets?.find(t=>t.actual===undefined)?.time,
      trials?.manual?.actual===undefined?trials?.manual?.time:null,
      trials?.rows?.find(r=>r.actual===undefined)?.time].filter(t=>t>0));
    const due=weekly && pending>0 && pending*1000<=asOf && recent.request.asOf<pending*1000;
    if (!due && current?.key === key && (!weekly || current.weekly)) return current;
    if (!due && recent?.quote === quote && recent.request.key === key && !recent.request.error && (!weekly || recent.request.weekly)) {
      current = recent.request;
    } else {
      current = {key, weekly, asOf, ranges:null, error:false};
      recent = {quote, request:current};
      void load(current, isin);
    }
    return current;
  }

  function retryFailed() {
    if (current?.error) current = null;
  }

  return { select, retryFailed };
}

module.exports = { createChartReader };
