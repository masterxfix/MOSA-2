(() => {
  "use strict";
  // Separate histories contain only timings. Preserve the original stage-zero series.
  const requested = new URLSearchParams(location.search).get("stufe");
  const stage = requested === "0" ? 0 : requested === "1" ? 1 : requested === "2" ? 2 : 3;
  const focus = stage >= 1, depot = stage >= 2, volume = stage >= 3;
  const key = ["m2.ladetest.geruest.v1","m2.ladetest.blick.v1","m2.ladetest.beitraege.v1","m2.ladetest.volumen.v1"][stage];
  const byId = id => document.getElementById(id);
  document.body.dataset.stage = String(stage);
  byId(["zero","one","two","three"][stage]).setAttribute("aria-current","page");
  byId("history-title").textContent = "Messreihe · " + ["Gerüst","Im Blick","Im Blick + Depotbeiträge","Im Blick + Depotbeiträge + Volumen"][stage];
  if (depot) byId("depot-coverage").hidden = true;
  const number = ms => Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  const ms = value => value === null ? "–" : value + " ms";
  const navigation = performance.getEntriesByType("navigation")[0];
  const sample = {response: number(navigation?.responseStart), paint: null, ready: null};
  const valid = row => row && Number.isInteger(row.ready) && row.ready >= 0 &&
    (!volume || (Number.isInteger(row.volume) && row.volume >= 0)) &&
    (!depot || (Number.isInteger(row.depot) && row.depot >= 0)) &&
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
      for (const cell of [label, value.response, value.paint, value.ready, ...(focus ? [value.focus] : []), ...(depot ? [value.depot] : []), ...(volume ? [value.volume] : []), ...(focus ? [value.total] : [])]) {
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
      (focus ? " · Im Blick " + median("focus") : "") + (depot ? " · Beiträge " + median("depot") : "") +
      (volume ? " · Volumen " + median("volume") : "") +
      (focus ? " · Gesamt " + median("total") : "") :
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
    {id:"day",name:"performance",url:"api/market_focus_day.php" + (depot ? "?contributions=1" : "")},
    {id:"fear",name:"sentiment",index:"fearGreed",url:"api/market_sentiment.php?history=1"},
    {id:"vix",name:"vix",index:"vix",url:"api/market_vix.php?history=1"}
  ];
  const volumePart = {id:"volume",name:"volume",url:"api/market_focus_volume.php"};
  const expected = volume ? [...parts,volumePart] : focus ? parts : [];
  const controller = new AbortController();
  const state = byId("state");
  const dataReads = () => performance.getEntriesByType("resource").filter(entry =>
    ["fetch","xmlhttprequest","beacon"].includes(entry.initiatorType) ||
    new URL(entry.name).pathname.startsWith("/api/"));

  // One response and one JSON parse, even when two panels consume the depot.
  function read(url, signal) {
    const timing = {start:performance.now()};
    timing.data = fetch(url,{credentials:"same-origin",cache:"no-store",signal,redirect:"error"})
      .then(async response => {
        if (!response.ok) throw Error("HTTP");
        const text = await response.text();
        timing.received = performance.now();
        return JSON.parse(text);
      });
    return timing;
  }

  async function measure(part, request, view, signal) {
    const row = byId("time-"+part.id);
    let failed = false;
    try {
      const [data,renderer] = await Promise.all([request.data,view]);
      if (part.id === "depot") renderer.contributions(data,controller);
      else if (part.id === "volume") renderer.volume(data);
      else if (part.index) renderer.indicator(part.index,data);
      else renderer.day(data);
    } catch {
      failed = true;
      const section = document.querySelector('[data-module="'+part.name+'"]');
      const target = ["depot","volume"].includes(part.id) ? byId(part.id+"-note") : section.querySelector(part.index ? ".ends" : "small");
      if (target) {
        target.hidden = false;
        target.textContent = signal.reason?.name === "TimeoutError" ? "Zeitüberschreitung" : "Daten fehlen";
      }
      row.dataset.invalid = "";
    }
    const end = await new Promise(afterFrame);
    const {received,start} = request;
    row.cells[1].textContent = received === undefined ? "–" : number(received-start);
    row.cells[2].textContent = failed ? "–" : number(end-received);
    row.cells[3].textContent = failed ? "Fehler" : number(end-start);
    return {end,failed};
  }

  async function loadModules() {
    const start = performance.now();
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(4000)]);
    const stopped = new Promise((_,reject) => signal.addEventListener("abort",() => reject(signal.reason),{once:true}));
    const bounded = task => Promise.race([task,stopped]);
    const renderer = import("./marktdaten-blick.js?v=1");
    const indexes = Promise.all([renderer,script("assets/js/market_indicators.js?v=session-3"),
      script("assets/js/session_chart.js?v=8")]).then(([view]) => view);
    const requests = expected.map(part => read(part.url,signal));
    function finish(id,field,results) {
      const end = Math.max(...results.map(row => row.end));
      const failed = results.some(row => row.failed);
      sample[field] = number(end-start);
      byId(field+"-time").textContent = failed ? "Fehler" : ms(sample[field]);
      if (failed) byId(id).dataset.invalid = "";
      return {end,failed};
    }
    const modules = [Promise.all(parts.map((part,i) =>
      measure(part,requests[i],bounded(part.index ? indexes : renderer),signal)))
      .then(rows => finish("breakdown","focus",rows))];
    if (depot) {
      const view = bounded(import("./marktdaten-depot.js?v=1"));
      modules.push(measure({id:"depot",name:"contributions"},requests[0],view,signal)
        .then(row => finish("depot-breakdown","depot",[row])));
    }
    if (volume) {
      const view = bounded(import("./marktdaten-volumen.js?v=1"));
      modules.push(measure(volumePart,requests[parts.length],view,signal)
        .then(row => finish("volume-breakdown","volume",[row])));
    }
    const results = await Promise.all(modules);
    sample.total = number(Math.max(...results.map(row => row.end)));
    byId("total").textContent = ms(sample.total);
    return results.some(row => row.failed);
  }

  async function complete(end) {
    recordPaint(performance.getEntriesByType("paint"));
    sample.ready = number(end);
    byId("response").textContent = ms(sample.response);
    byId("paint").textContent = ms(sample.paint);
    byId("ready").textContent = ms(sample.ready);
    state.textContent = depot ? "Module werden geladen …" : focus ? "Im Blick wird geladen …" : "Grundgerüst · Ohne Marktdaten";
    const failed = focus && await loadModules();
    const reads = dataReads();
    const unexpected = reads.length !== expected.length ||
      expected.some(part => !reads.some(entry => entry.name === new URL(part.url,location.href).href));
    byId("requests").textContent = String(reads.length);
    if (hidden || document.hidden || failed || unexpected) {
      state.dataset.invalid = "";
      state.textContent = (failed ? "Modul unvollständig" : unexpected ? "Abrufzahl prüfen" : "Tab inaktiv") + " · nicht gewertet";
    } else {
      if (focus) state.textContent = volume ? "Drei Module bereit" : depot ? "Beide Module bereit" : "Im Blick · bereit";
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
  const panels = [byId("history"),byId("breakdown"),byId("depot-breakdown"),byId("volume-breakdown")];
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
