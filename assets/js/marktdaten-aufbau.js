(() => {
  "use strict";
  // Separate histories contain only timings. Preserve the original stage-zero series.
  const focus = new URLSearchParams(location.search).get("stufe") !== "0";
  const key = focus ? "m2.ladetest.blick.v1" : "m2.ladetest.geruest.v1";
  const byId = id => document.getElementById(id);
  document.body.dataset.stage = focus ? "1" : "0";
  byId(focus ? "one" : "zero").setAttribute("aria-current","page");
  byId("history-title").textContent = focus ? "Messreihe · Im Blick" : "Messreihe · Gerüst";
  const number = ms => Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  const ms = value => value === null ? "–" : value + " ms";
  const navigation = performance.getEntriesByType("navigation")[0];
  const sample = {response: number(navigation?.responseStart), paint: null, ready: null};
  const valid = row => row && Number.isInteger(row.ready) && row.ready >= 0 &&
    (!focus || [row.focus,row.total].every(value => Number.isInteger(value) && value >= 0)) &&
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
      for (const cell of [label, value.response, value.paint, value.ready, ...(focus ? [value.focus,value.total] : [])]) {
        row.insertCell().textContent = cell === null ? "–" : String(cell);
      }
    }
    if (series.initial) add("Start", series.initial);
    series.repeats.forEach((value,i) => add(i+1, value));
    const n = series.repeats.length;
    const median = field => {
      const sorted = series.repeats.map(row => row[field]).sort((a,b) => a-b);
      return ms(Math.round((sorted[(n-1)>>1] + sorted[n>>1]) / 2));
    };
    byId("median").textContent = n ?
      "Median aus " + n + (n===1 ? " Wiederholung" : " Wiederholungen") + " · Gerüst " + median("ready") +
      (focus ? " · Im Blick " + median("focus") + " · Gesamt " + median("total") : "") :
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

  // Same rendering checkpoint for the shell and each independent part.
  function afterFrame(done) {
    requestAnimationFrame(() => {
      if (typeof MessageChannel !== "function") return requestAnimationFrame(() => done(performance.now()));
      const {port1,port2} = new MessageChannel();
      port1.onmessage = () => { port1.close(); port2.close(); done(performance.now()); };
      port2.postMessage(null);
    });
  }

  function script(src) {
    return new Promise((resolve,reject) => {
      const tag = document.createElement("script");
      tag.async = false; // Download together, execute the model before session_chart.
      tag.onload = resolve;
      tag.onerror = reject;
      tag.src = src;
      document.head.append(tag);
    });
  }

  const parts = [
    {id:"day",name:"performance",url:"api/market_focus_day.php"},
    {id:"fear",name:"sentiment",index:"fearGreed",url:"api/market_sentiment.php?history=1"},
    {id:"vix",name:"vix",index:"vix",url:"api/market_vix.php?history=1"}
  ];
  const controller = new AbortController();
  const state = byId("state");
  const dataReads = () => performance.getEntriesByType("resource").filter(entry =>
    ["fetch","xmlhttprequest","beacon"].includes(entry.initiatorType) ||
    new URL(entry.name).pathname.startsWith("/api/"));

  async function measure(part, view, signal) {
    const row = byId("time-"+part.id);
    const start = performance.now();
    let received, failed = false;
    try {
      const request = fetch(part.url,{credentials:"same-origin",cache:"no-store",signal,redirect:"error"})
        .then(async response => {
          if (!response.ok) throw Error("HTTP");
          const text = await response.text();
          received = performance.now();
          return JSON.parse(text);
        });
      const [data,renderer] = await Promise.all([request,view]);
      if (part.index) renderer.indicator(part.index,data);
      else renderer.day(data);
    } catch {
      failed = true;
      const section = document.querySelector('[data-module="'+part.name+'"]');
      const target = section.querySelector(part.index ? ".ends" : "small");
      if (target) target.textContent = signal.reason?.name === "TimeoutError" ? "Zeitüberschreitung" : "Daten fehlen";
      row.dataset.invalid = "";
    }
    const end = await new Promise(afterFrame);
    row.cells[1].textContent = received === undefined ? "–" : number(received-start);
    row.cells[2].textContent = failed ? "–" : number(end-received);
    row.cells[3].textContent = failed ? "Fehler" : number(end-start);
    return {end,failed};
  }

  async function loadFocus() {
    const start = performance.now();
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(4000)]);
    const renderer = import("./marktdaten-blick.js?v=1");
    const indexes = Promise.all([renderer,script("assets/js/market_indicators.js?v=session-3"),
      script("assets/js/session_chart.js?v=8")]).then(([view]) => view);
    // Bound a stalled script download too, even if the data already arrived.
    const stopped = new Promise((_,reject) => signal.addEventListener("abort",() => reject(signal.reason),{once:true}));
    const results = await Promise.all(parts.map(part =>
      measure(part,Promise.race([part.index ? indexes : renderer,stopped]),signal)));
    const end = Math.max(...results.map(row => row.end));
    sample.focus = number(end-start);
    sample.total = number(end);
    byId("focus-time").textContent = ms(sample.focus);
    byId("total").textContent = ms(sample.total);
    return results.some(row => row.failed);
  }

  async function complete(end) {
    recordPaint(performance.getEntriesByType("paint"));
    sample.ready = number(end);
    byId("response").textContent = ms(sample.response);
    byId("paint").textContent = ms(sample.paint);
    byId("ready").textContent = ms(sample.ready);
    state.textContent = focus ? "Im Blick wird geladen …" : "Grundgerüst · Ohne Marktdaten";
    const failed = focus && await loadFocus();
    const reads = dataReads();
    const expected = focus ? parts : [];
    const unexpected = reads.length !== expected.length ||
      expected.some(part => !reads.some(entry => entry.name === new URL(part.url,location.href).href));
    byId("requests").textContent = String(reads.length);
    if (failed) byId("breakdown").dataset.invalid = "";
    if (hidden || document.hidden || failed || unexpected) {
      state.dataset.invalid = "";
      state.textContent = (failed ? "Modul unvollständig" : unexpected ? "Abrufzahl prüfen" : "Tab inaktiv") + " · nicht gewertet";
    } else {
      if (focus) state.textContent = "Im Blick · bereit";
      if (!series.initial) series.initial = sample;
      else series.repeats = [...series.repeats, sample].slice(-10);
      stored = true;
      save();
    }
    showSeries();
    byId("repeat").disabled = false;
  }

  window.addEventListener("load", () => afterFrame(complete), {once:true});
  window.addEventListener("pagehide", () => controller.abort(), {once:true});

  byId("repeat").addEventListener("click", () => location.reload());
  byId("clear").addEventListener("click", () => {
    series = {initial:null, repeats:[]};
    stored = false;
    save();
    showSeries();
  });
  const panels = [byId("history"),byId("breakdown")];
  document.addEventListener("click", event => {
    for (const panel of panels) if (!panel.contains(event.target)) panel.open = false;
  });
  document.addEventListener("keydown", event => {
    for (const panel of panels) if (event.key === "Escape" && panel.open) {
      panel.open = false;
      panel.querySelector("summary").focus();
    }
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) byId("state").textContent = "Zurückgekehrt · letzter Messwert";
  });
})();
