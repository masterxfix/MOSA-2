(function () {
  "use strict";
  const numbers = new Intl.NumberFormat("de-DE", {maximumFractionDigits: 1});
  const states = {
    loading: ["↻", "Index wird geladen"],
    current: ["✓", "Index ist aktuell"],
    stale: ["◷", "Letzter verfügbarer Index ist veraltet"],
    fetch_failed: ["!", "Letzter Abruf fehlgeschlagen"],
    unavailable: ["–", "Kein Index verfügbar"]
  };

  function mount(root) {
    const panel = root.querySelector("[data-sentiment]");
    if (!panel) return {dispose() {}};
    const value = panel.querySelector("[data-sentiment-value]");
    const status = panel.querySelector("[data-sentiment-status]");
    const meter = panel.querySelector("[data-sentiment-meter]");
    const bands = meter.querySelectorAll("[data-sentiment-band]");
    const marker = meter.querySelector("i");
    const controller = new AbortController();
    let pending = false;
    let last = null;
    let displayedScore = "";

    function showStatus(state) {
      const [symbol, description] = states[state];
      status.textContent = symbol;
      status.title = description;
      status.setAttribute("aria-label", description);
      status.dataset.state = state;
    }

    function display(readFailed) {
      showStatus(readFailed ? "fetch_failed" : last?.status ?? "unavailable");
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
      showStatus("loading");
      try {
        const response = await fetch("api/market_sentiment.php", {
          credentials: "same-origin", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)])
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (data.status === "unavailable") last = null;
        else {
          if (!["current", "stale", "fetch_failed"].includes(data.status) ||
              !Number.isFinite(data.value) || data.value < 0 || data.value > 100 ||
              !Number.isFinite(Date.parse(data.source_as_of)) || typeof data.rating !== "string") throw Error();
          last = data;
        }
        display(false);
      } catch {
        if (!controller.signal.aborted) display(true);
      } finally {
        pending = false;
      }
    }

    const whenVisible = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(whenVisible, 300000);
    document.addEventListener("visibilitychange", whenVisible, {signal: controller.signal});
    return {ready: refresh(), dispose() { clearInterval(timer); controller.abort(); }};
  }
  window.MosaMarketSentiment = {mount};
}());
