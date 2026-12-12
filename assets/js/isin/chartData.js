"use strict";

// A quote object belongs to one validated snapshot. Keep only the most recent request.
function createChartReader(signal, onChange) {
  let current = null;
  let recent = null;

  async function load(request, isin) {
    try {
      const response = await fetch("api/market.php?view=chart&isin=" + encodeURIComponent(isin), {
        cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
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

  function select(isin, quote) {
    if (!isin || !quote) {
      current = null;
      return null;
    }
    const key = JSON.stringify([isin, quote.market_at, quote.source, quote.unit, quote.currency, quote.price]);
    if (current?.key === key) return current;
    if (recent?.quote === quote && recent.request.key === key && !recent.request.error) {
      current = recent.request;
    } else {
      current = {key, ranges:null, error:false};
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
