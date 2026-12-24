(function () {
  "use strict";
  // S01 display only. Never use a reader signal to grant access.
  const symbol = document.querySelector("[data-reader-status]");
  if (!symbol) return;
  const activityIcon=symbol.matches(".reader-status-symbol");
  const check=document.querySelector("[data-reader-check]");
  const labels = new Map([
    ["no_card", "Lesegerät einsatzbereit · Keine Karte"],
    ["fido2_nfc", "FIDO-Karte aufgelegt · NFC"],
    ["fido2_contact", "FIDO-Karte eingesteckt · Kontakt"],
    ["other_card", "Karte nicht erkannt · Keine Positionsangabe"],
    ["unavailable", "Lesegerät nicht verbunden oder nicht erreichbar"]
  ]);
  const allow = "Lesegerät prüfen und lokalen Zugriff erlauben";
  const blocked = "Lesegerät nicht erreichbar. Lokalen Zugriff in den Website-Einstellungen erlauben.";
  let permission, timer, request;
  let connected = false;

  function display(state, label = labels.get(state)) {
    if (check) {
      check.title=label;
      const feedback=document.querySelector("[data-reader-feedback]");
      if (feedback && !feedback.hidden) feedback.textContent=label;
    }
    if (activityIcon) label="Aktivitäten · "+label;
    if (symbol.dataset.state === state && symbol.title === label) return;
    symbol.dataset.state = state;
    symbol.setAttribute("aria-label", label);
    symbol.title = label;
  }

  function stop() {
    clearTimeout(timer);
    request?.abort();
    request = null;
    display("checking", "Kartenstatus wird geprüft …");
  }

  async function local(path, controller, timeout) {
    const response = await fetch("http://127.0.0.1:" + path, {
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
      targetAddressSpace: "loopback",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)])
    });
    if (!response.ok) throw Error("Reader unavailable");
    return response.json();
  }

  async function poll(onClick = false) {
    if (document.hidden || request) return;
    clearTimeout(timer);
    if (permission?.state === "denied") return display("unavailable", blocked);
    const ask = !connected && permission?.state !== "granted";
    if (ask && !onClick) return display("unavailable", allow);
    const active = request = new AbortController();
    let next = 5000;
    try {
      const result = await local("18766/m2-card", active, ask ? 30000 : 1200);
      if (request !== active) return;
      if (result?.version !== 1 || !labels.has(result.state)) throw Error("Unknown state");
      connected = true;
      display(result.state);
      next = 750;
    } catch {
      if (request !== active) return;
      display("unavailable");
      // A legacy health response cannot establish whether a card is present.
      try {
        const health = await local("8765/m2-reader-health", active, 1500);
        if (request !== active) return;
        if (health?.contract_version === "mosa_m2_reader_health_v1" && health.state === "ready") {
          connected = true;
          display("unavailable", "Lesegerät einsatzbereit · Kartenstatus fehlt. m2_reader.py starten.");
        }
      } catch {
        if (request === active && ask) display("unavailable", allow);
      }
    } finally {
      if (request === active) {
        request = null;
        symbol.dataset.readyMs ??= String(Math.round(performance.now()));
        if (!document.hidden && (connected || permission?.state === "granted")) {
          timer = setTimeout(poll, next);
        }
      }
    }
  }

  function refresh() {
    stop();
    if (!document.hidden) poll();
  }
  symbol.addEventListener("click", () => {
    if (!activityIcon) return poll(true);
    if (check) return check.click();
    location.assign("aktivitaeten.html");
  });
  check?.addEventListener("click",()=>{
    const feedback=document.querySelector("[data-reader-feedback]");
    feedback.hidden=false;
    feedback.textContent=check.title || "Prüfung läuft …";
    poll(true);
  });
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", e => { if (e.persisted) refresh(); });
  (async () => {
    try {
      permission = await navigator.permissions.query({name: "loopback-network"});
      permission.addEventListener("change", () => {
        connected = false;
        refresh();
      });
    } catch {
      // Manual check for browsers without the loopback permission query.
    }
    poll();
  })();
}());
