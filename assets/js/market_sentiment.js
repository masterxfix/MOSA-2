(function () {
  "use strict";
  const numbers = new Intl.NumberFormat("de-DE", {maximumFractionDigits: 1});
  const vixNumbers = new Intl.NumberFormat("de-DE", {minimumFractionDigits:2, maximumFractionDigits:2});
  const changes = new Intl.NumberFormat("de-DE", {style:"percent", signDisplay:"exceptZero", maximumFractionDigits:2});
  const berlin = {timeZone: "Europe/Berlin"};
  const dayKey = new Intl.DateTimeFormat("sv-SE", berlin);
  const dateLabel = new Intl.DateTimeFormat("de-DE", {...berlin, day:"2-digit", month:"2-digit", year:"2-digit"});
  const clockLabel = new Intl.DateTimeFormat("de-DE", {...berlin, hour:"2-digit", minute:"2-digit"});
  const states = {
    loading: ["↻", "Index wird geladen"],
    current: ["✓", "Index ist aktuell"],
    stale: ["◷", "Letzter verfügbarer Index ist veraltet"],
    fetch_failed: ["!", "Letzter Abruf fehlgeschlagen"],
    unavailable: ["–", "Kein Index verfügbar"]
  };

  function mountIndex(root, panel) {
    const vix = panel.dataset.sentiment === "vix";
    const value = panel.querySelector("[data-sentiment-value]");
    const status = panel.querySelector("[data-sentiment-status]");
    const meter = panel.querySelector("[data-sentiment-meter]");
    const bands = meter?.querySelectorAll("[data-sentiment-band]") ?? [];
    const marker = meter?.querySelector("i");
    const controller = new AbortController();
    const listeners = {signal: controller.signal};
    const toggle = panel.querySelector("[data-sentiment-toggle]");
    const chart = root.querySelector("#" + toggle.getAttribute("aria-controls"));
    const focus = root.querySelector("[data-market-focus]");
    const body = chart.querySelector("[data-sentiment-chart-body]");
    const periods = [...chart.querySelectorAll("[data-sentiment-period]")];
    let period = periods[0].dataset.sentimentPeriod, history = null, historyFailed = false;
    let pending = false;
    let last = null;
    let displayedScore = "";

    function paintChart() {
      body.replaceChildren();
      const days = new Map();
      for (const [time, score] of history ?? []) {
        const key = dayKey.format(time * 1000);
        if (!days.has(key)) days.set(key, []);
        days.get(key).push([time, score]);
      }
      let dates = [...days.keys()];
      if (period === "day") dates = dates.slice(-1);
      if (period === "five") dates = dates.slice(-5);
      if (period === "week" && dates.length) {
        const monday = new Date(dates.at(-1) + "T12:00:00Z");
        monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
        dates = Array.from({length:5}, (_, i) => new Date(+monday + i * 86400000).toISOString().slice(0, 10));
      }
      const points = dates.flatMap(date => days.get(date) ?? []);
      if (!points.length) {
        const message = document.createElement("p");
        message.className = "focus-note";
        message.textContent = historyFailed ? "Indexverlauf konnte nicht geladen werden." :
          history ? "Für diesen Zeitraum liegen keine gespeicherten Indexwerte vor." : "Indexverlauf wird geladen …";
        body.append(message);
        return;
      }
      const graph = document.createElement("div");
      graph.className = "focus-chart";
      const svgElement = (name, attributes) => {
        const element = document.createElementNS("http://www.w3.org/2000/svg", name);
        for (const [key, val] of Object.entries(attributes)) element.setAttribute(key, val);
        return element;
      };
      const scores = points.map(([, score]) => score);
      const low = vix ? Math.max(0, Math.floor(Math.min(...scores)) - 1) : 0;
      const high = vix ? Math.ceil(Math.max(...scores)) + 1 : 100;
      const svg = svgElement("svg", {viewBox:"0 0 640 100", preserveAspectRatio:"none", role:"img",
        "aria-label":vix ? "Cboe VIX Schlussstände in Punkten" : "Gespeicherte Fear-&-Greed-Indexwerte auf einer Skala von 0 bis 100"});
      const y = score => 10 + (high - score) * 80 / (high - low);
      const levels = document.createElement("div");
      levels.className = "focus-price-axis";
      for (let index = 0; index <= 4; index++) {
        const score = high - index * (high - low) / 4;
        svg.append(svgElement("line", {x1:0, x2:640, y1:y(score), y2:y(score), "vector-effect":"non-scaling-stroke"}));
        const level = document.createElement("span");
        level.textContent = numbers.format(score);
        levels.append(level);
      }
      const start = points[0][0], end = points.at(-1)[0];
      const x = t => period === "week"
        ? (dates.indexOf(dayKey.format(t * 1000)) + .5) * 128
        : start === end ? 320 : 640 * (t - start) / (end - start);
      const plotted = period === "week" ? dates.flatMap(date => days.has(date) ? [days.get(date).at(-1)] : []) : points;
      svg.append(svgElement("path", {d:plotted.map(([t,s],i) => (i ? "L" : "M") + x(t) + " " + y(s)).join(" "),
        "vector-effect":"non-scaling-stroke"}));
      if (plotted.length === 1 || period === "week") {
        for (const [t,s] of plotted) svg.append(svgElement("circle",{cx:x(t), cy:y(s), r:2.5, fill:"currentColor"}));
      }
      const axis = document.createElement("div");
      axis.className = "focus-axis";
      const tickCount = start === end && period !== "week" ? 1 : 5;
      for (let i=0; i<tickCount; i++) {
        const tick = document.createElement("span");
        const at = (start + (end - start) * i / 4) * 1000;
        tick.textContent = period === "week"
          ? i === 0 ? "Montag" : i === 4 ? "Freitag" : dateLabel.format(new Date(dates[i] + "T12:00:00Z"))
          : (!vix && dates.length === 1 ? clockLabel : dateLabel).format(at);
        tick.style.left = (period === "week" ? 10 + i * 20 : tickCount === 1 ? 50 : i * 25) + "%";
        if (period === "week" || tickCount === 1) tick.style.transform = "translateX(-50%)";
        axis.append(tick);
      }
      graph.append(svg, levels, axis);
      body.append(graph);
    }

    function setChart(open) {
      chart.hidden = !open;
      focus.hidden = [...root.querySelectorAll("#sentiment-chart, #vix-chart")].some(view => !view.hidden);
      toggle.setAttribute("aria-expanded", String(open));
      if (open) {
        paintChart();
        void refresh();
      }
    }
    toggle.addEventListener("click", () => setChart(chart.hidden), listeners);
    root.addEventListener("click", event => {
      const clicked = event.target.closest("[data-trend-balance], tr[data-detail-isin], [data-depot-contributions], [data-sentiment-toggle]");
      if (!chart.hidden && clicked && clicked !== toggle) setChart(false);
    }, listeners);
    for (const button of periods) button.addEventListener("click", () => {
      period = button.dataset.sentimentPeriod;
      for (const item of periods) item.setAttribute("aria-pressed", String(item === button));
      paintChart();
    }, listeners);

    function showStatus(state) {
      const [symbol, description] = states[state];
      status.textContent = symbol;
      status.title = description;
      status.setAttribute("aria-label", description);
      status.dataset.state = state;
    }

    function display(readFailed) {
      showStatus(readFailed ? "fetch_failed" : last?.status ?? "unavailable");
      if (vix) {
        const date = panel.querySelector("[data-vix-date]");
        value.textContent = last ? vixNumbers.format(last.value) + " Pkt." : "—";
        if (last && Number.isFinite(last.change)) {
          value.textContent += " · " + changes.format(last.change);
        }
        date.textContent = last ? "US-Schluss · " + dateLabel.format(Date.parse(last.source_as_of)) : "Schlussstand nicht verfügbar";
        return;
      }
      for (const band of bands) {
        band.toggleAttribute("data-active", band.dataset.sentimentBand === last?.rating);
      }
      if (!last) {
        marker.hidden = true;
        meter.removeAttribute("role");
        meter.removeAttribute("aria-valuenow");
        meter.removeAttribute("aria-valuetext");
        value.textContent = "—";
        displayedScore = "";
        return;
      }
      const {rating, value: score} = last;
      const formatted = numbers.format(score);
      const label = formatted + " · " + rating;
      if (!window.MosaRollingNumber) value.textContent = label;
      else if (value.textContent !== label) {
        value.replaceChildren();
        window.MosaRollingNumber.number(value, formatted, displayedScore);
        value.append(document.createTextNode(" · " + rating));
        displayedScore = formatted;
      }
      marker.style.left = score + "%";
      marker.hidden = false;
      meter.setAttribute("role", "meter");
      meter.setAttribute("aria-valuenow", String(score));
      meter.setAttribute("aria-valuetext", label);
    }

    async function refresh() {
      if (pending || controller.signal.aborted) return;
      pending = true;
      const withHistory = !chart.hidden;
      showStatus("loading");
      try {
        const response = await fetch((vix ? "api/market_vix.php" : "api/market_sentiment.php") + (withHistory ? "?history=1" : ""), {
          credentials: "same-origin", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)])
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (data.status === "unavailable") last = null;
        else {
          if (!["current", "stale", "fetch_failed"].includes(data.status) ||
              !Number.isFinite(data.value) || data.value < 0 || (!vix && data.value > 100) ||
              !Number.isFinite(Date.parse(data.source_as_of)) || (!vix && typeof data.rating !== "string")) throw Error();
          last = data;
        }
        display(false);
        if (withHistory) {
          history = Array.isArray(data.history) ? data.history.sort(([a],[b]) => a - b) : [];
          historyFailed = false;
          paintChart();
        }
      } catch {
        if (!controller.signal.aborted) {
          display(true);
          if (withHistory && !history) {
            historyFailed = true;
            paintChart();
          }
        }
      } finally {
        pending = false;
        if (!withHistory && !chart.hidden && !controller.signal.aborted) void refresh();
      }
    }

    const whenVisible = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(whenVisible, 300000);
    document.addEventListener("visibilitychange", whenVisible, {signal: controller.signal});
    return {deferred: vix, ready: refresh(), dispose() { clearInterval(timer); controller.abort(); }};
  }
  function mount(root) {
    const indexes = [...root.querySelectorAll("[data-sentiment]")].map(panel => mountIndex(root, panel));
    return {
      ready: Promise.all(indexes.filter(index => !index.deferred).map(index => index.ready)),
      dispose() { for (const index of indexes) index.dispose(); }
    };
  }
  window.MosaMarketSentiment = {mount};
}());
