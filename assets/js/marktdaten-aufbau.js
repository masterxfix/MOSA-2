(() => {
  "use strict";
  // A separate key for each stage. Never read or write market data here.
  const key = "m2.ladetest.geruest.v1";
  const byId = id => document.getElementById(id);
  const number = ms => Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  const ms = value => value === null ? "–" : value + " ms";
  const navigation = performance.getEntriesByType("navigation")[0];
  const sample = {response: number(navigation?.responseStart), paint: null, ready: null};
  const valid = row => row && Number.isInteger(row.ready) && row.ready >= 0 &&
    [row.response, row.paint].every(value => value === null || (Number.isInteger(value) && value >= 0));
  let series = {initial:null, repeats:[]};
  let hidden = document.hidden;
  let stored = false;
  let observer;

  try {
    const prior = JSON.parse(sessionStorage.getItem(key));
    if (valid(prior?.initial) && Array.isArray(prior.repeats)) {
      series = {initial:prior.initial, repeats:prior.repeats.filter(valid).slice(-10)};
    }
  } catch { byId("storage-note").hidden = false; }

  function save() {
    try {
      if (series.initial) sessionStorage.setItem(key, JSON.stringify(series));
      else sessionStorage.removeItem(key);
    } catch { byId("storage-note").hidden = false; }
  }

  function showSeries() {
    const rows = byId("results");
    rows.replaceChildren();
    function add(label, value) {
      const row = rows.insertRow();
      for (const cell of [label, value.response, value.paint, value.ready]) {
        row.insertCell().textContent = cell === null ? "–" : String(cell);
      }
    }
    if (series.initial) add("Start", series.initial);
    series.repeats.forEach((value,i) => add(i+1, value));
    const sorted = series.repeats.map(row => row.ready).sort((a,b) => a-b);
    const n = sorted.length;
    const median = n ? Math.round((sorted[(n-1)>>1] + sorted[n>>1]) / 2) : null;
    byId("median").textContent = n ?
      "Gerüst · Median " + ms(median) + " aus " + n + (n===1 ? " Wiederholung" : " Wiederholungen") :
      "Noch keine Folgemessung";
    byId("clear").disabled = !series.initial;
  }

  function recordPaint(entries) {
    const paint = entries.find(entry => entry.name === "first-contentful-paint");
    if (!paint) return;
    sample.paint = number(paint.startTime);
    observer?.disconnect();
    if (sample.ready !== null) {
      byId("paint").textContent = ms(sample.paint);
      if (stored) { save(); showSeries(); }
    }
  }
  if (window.PerformanceObserver?.supportedEntryTypes?.includes("paint")) {
    observer = new PerformanceObserver(list => recordPaint(list.getEntries()));
    observer.observe({type:"paint", buffered:true});
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) hidden = true; });

  function complete() {
    const end = number(performance.now());
    recordPaint(performance.getEntriesByType("paint"));
    sample.ready = end;
    const dataReads = performance.getEntriesByType("resource").filter(entry =>
      ["fetch","xmlhttprequest","beacon"].includes(entry.initiatorType) ||
      new URL(entry.name).pathname.startsWith("/api/")).length;
    byId("response").textContent = ms(sample.response);
    byId("paint").textContent = ms(sample.paint);
    byId("ready").textContent = ms(sample.ready);
    byId("requests").textContent = String(dataReads);
    if (hidden || document.hidden || dataReads) {
      byId("state").dataset.invalid = "";
      byId("state").textContent = dataReads ? "Datenabruf · nicht gewertet" : "Tab inaktiv · nicht gewertet";
    } else {
      if (!series.initial) series.initial = sample;
      else series.repeats = [...series.repeats, sample].slice(-10);
      stored = true;
      save();
    }
    showSeries();
    byId("repeat").disabled = false;
  }

  // Same end point as navigation.js, without loading its business modules.
  window.addEventListener("load", () => {
    requestAnimationFrame(() => {
      if (typeof MessageChannel !== "function") return requestAnimationFrame(complete);
      const {port1,port2} = new MessageChannel();
      port1.onmessage = () => { port1.close(); port2.close(); complete(); };
      port2.postMessage(null);
    });
  }, {once:true});

  byId("repeat").addEventListener("click", () => location.reload());
  byId("clear").addEventListener("click", () => {
    series = {initial:null, repeats:[]};
    stored = false;
    save();
    showSeries();
  });
  const panel = byId("history");
  document.addEventListener("click", event => {
    if (!panel.contains(event.target)) panel.open = false;
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && panel.open) {
      panel.open = false;
      panel.querySelector("summary").focus();
    }
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) byId("state").textContent = "Zurückgekehrt · letzter Messwert";
  });
})();
