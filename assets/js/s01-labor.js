"use strict";
(() => {
  if (self !== top) return;
  const el = id => document.getElementById(id);
  const reader = document.querySelector("[data-reader-status]");
  const label = () => { reader.textContent = reader.title; };
  new MutationObserver(label).observe(reader, {attributes:true, attributeFilter:["title"]});
  label();
  const ids = ["tapLogin","startTest","cancelTest","enroll","login","nativeLogin","lock","reset"];
  const messages = {
    status:"Sitzungsstatus vom Server bestätigt.",
    cancel:"Anfrage beendet. Der Server bestätigt S0.",
    enrolled:"Testschlüssel registriert. Die Sitzung bleibt gesperrt.",
    verified:"Signatur bestätigt. S1 gilt höchstens 60 Sekunden.",
    lock:"Sitzung gesperrt.", reset:"Testzuordnung auf dem Server gelöscht."
  };
  // Local display only. Never used as an input to a request or permission check.
  const key = "s01.lab.last.v1";
  const outcomes = {tap:"Benutzerverifikation bestätigt · S2 im Labor",uv:"Signatur und Benutzerverifikation bestätigt · S1",verified:"Signatur bestätigt · S1",cancel:"Beendet · S0",
    expired:"Zeit abgelaufen · keine Bestätigung",unknown:"Keine Bestätigung",pending:"Anfrage gestartet · Ergebnis offen"};
  const positions = {fido2_nfc:"NFC",fido2_contact:"Kontakt",no_card:"Keine Karte"};
  function show(entry) {
    if (!entry || !Object.hasOwn(outcomes,entry.event) || !Number.isFinite(entry.at)
        || Date.now()-entry.at >= 900000 || entry.at > Date.now()) return;
    const time = new Date(entry.at).toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin"});
    el("lastLogin").textContent = time+" Uhr · "+outcomes[entry.event];
    el("lastReader").textContent = "Leseranzeige zum Ereignis: "+
      (Object.hasOwn(positions,entry.position) ? positions[entry.position] : "Unbekannt")+
      " · Übertragungsweg nicht nachgewiesen";
  }
  function record(event) {
    const entry = {event,at:Date.now(),position:reader.dataset.state};
    show(entry);
    try { sessionStorage.setItem(key,JSON.stringify(entry)); } catch {}
  }
  function clearRecord() {
    el("lastLogin").textContent = "Noch kein Anmeldeversuch";
    el("lastReader").textContent = "";
    try { sessionStorage.removeItem(key); } catch {}
  }
  try {
    const last = JSON.parse(sessionStorage.getItem(key));
    if (last?.event === "pending") last.event = "unknown";
    show(last);
  } catch {}
  let busy = false, timer;
  async function post(op, credential, extra = {}) {
    const response = await fetch("./api/s01/session.php", {
      method:"POST", headers:{"Content-Type":"application/json","X-S01-Lab":"1"},
      body:JSON.stringify({op,credential,...extra}), signal:AbortSignal.timeout(7000), redirect:"error"
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  // Only test data. The local reader never authenticates the user.
  const sync = typeof BroadcastChannel === "function" ? new BroadcastChannel("m2-s01-lock") : null;
  let active = false, preview;
  const inserted = () => reader.dataset.state === "fido2_contact";
  function updateButton() {
    if (preview && !inserted()) return closePreview("Kontakt beendet. Testjournal geschlossen.");
    el("manage").disabled = !active || !inserted();
    el("manage").textContent = preview ? "Testjournal schließen" : "Testjournal öffnen";
  }
  function closePreview(reason) {
    const current = preview;
    preview = null;
    clearTimeout(current?.next);
    clearTimeout(current?.deadline);
    if (current?.ticket) post("previewStop",null,{ticket:current.ticket}).catch(()=>{});
    el("entry").textContent = "";
    el("journal").hidden = true;
    if (active) {
      el("summary").dataset.level = "S2";
      el("level").textContent = "S2 · Analysieren";
      if (reason) el("result").textContent = reason+" S2 bleibt aktiv.";
    }
    updateButton();
  }
  function conceal() {
    active = false;
    closePreview();
    el("summary").dataset.level = "S0";
    el("portfolio").hidden = true;
    el("holding").textContent = el("value").textContent = "";
    el("level").textContent = "Wird geprüft …";
    el("guide").textContent = "Sitzung wird geprüft …";
    el("result").textContent = "Status wird geprüft …";
  }
  async function refreshPreview(current) {
    if (current !== preview) return;
    const start = performance.now();
    const timeout = () => {
      if (preview === current) closePreview("Keine aktuelle Bestätigung.");
    };
    if (!current.ticket) current.deadline = setTimeout(timeout, 850);
    try {
      // Read directly before each renewal. A cached label cannot extend the preview.
      const res = await fetch("http://127.0.0.1:18766/m2-card", {
        credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",
        targetAddressSpace:"loopback",signal:AbortSignal.timeout(450)
      });
      const local = await res.json();
      if (current !== preview) return;
      if (!res.ok || local.version !== 1 || local.state !== "fido2_contact" || !inserted() || document.hidden)
        return closePreview("Kontakt beendet.");
      const result = await post(current.ticket ? "previewNext" : "previewStart",null,
        {contact:true,ticket:current.ticket});
      if (current !== preview) return;
      const left = 850 - (performance.now()-start);
      if (left<=0 || !result.ticket || !inserted() || document.hidden) return timeout();
      clearTimeout(current.deadline);
      current.ticket = result.ticket;
      current.deadline = setTimeout(timeout,left);
      el("entry").textContent = result.example;
      el("journal").hidden = false;
      el("summary").dataset.level = "S3";
      el("level").textContent = "S3 · Vorschau";
      el("result").textContent = "Karte eingesteckt. Herausziehen beendet die Vorschau.";
      current.next = setTimeout(()=>refreshPreview(current), 240);
    } catch {
      if (current !== preview) return;
      closePreview("Verbindung unterbrochen.");
      run("status");
    }
  }
  async function run(op, followLogin = "") {
    if (busy) return;
    busy = true;
    const signing = ["login","nativeLogin","tapLogin"].includes(op);
    const started = performance.now();
    conceal();
    if (op !== "status") sync?.postMessage("lock");
    clearTimeout(timer);
    if (signing) record("pending");
    const start = performance.now();
    ids.forEach(id => {el(id).disabled = true;});
    el("level").textContent = "Wird geprüft …";
    el("result").textContent = op === "enroll" ? "Registrierung in Windows bestätigen …" :
      signing ? "Anmeldung in Windows bestätigen …" : "Anfrage läuft …";
    try {
      let state = await post(op), cancelled = false, expired = false;
      if (state.options) {
        const create = op === "enroll";
        const publicKey = create ? PublicKeyCredential.parseCreationOptionsFromJSON(state.options)
          : PublicKeyCredential.parseRequestOptionsFromJSON(state.options);
        if (op === "nativeLogin" || op === "tapLogin") {
          if (publicKey.userVerification !== "required") throw Error();
          for (const item of publicKey.allowCredentials) delete item.transports;
        }
        // Reserve five seconds for finishing the 60 s server challenge.
        const abort = new AbortController();
        const remaining = () => Math.max(0, 55000 - (performance.now()-start));
        const tick = () => { el("elapsed").textContent = Math.ceil(remaining()/1000)+" s verbleiben"; };
        tick();
        const clock = setInterval(tick, 500);
        let cred, deadline;
        try {
          const limit = new Promise((resolve,reject) => {
            deadline = setTimeout(() => {
              expired = true;
              abort.abort();
              reject(new DOMException("Zeit abgelaufen", "AbortError"));
            }, remaining());
          });
          cred = await Promise.race([limit, navigator.credentials[create ? "create" : "get"]({
            publicKey, signal:abort.signal
          })]);
          if (remaining() === 0) expired = cancelled = true;
        } catch (e) {
          if (!expired && !["NotAllowedError","AbortError"].includes(e.name)) throw e;
          cancelled = true;
        } finally {
          clearTimeout(deadline);
          clearInterval(clock);
        }
        state = cancelled || op === "cancelTest" ? await post("cancel") : await post("finish",cred.toJSON());
        if (op === "cancelTest" && (!cancelled || state.level !== "S0")) throw Error();
      }
      if (op !== "status") sync?.postMessage("refresh");
      if (!messages[state.event] || !["S0","S1","S2"].includes(state.level)) throw Error();
      const open = state.level !== "S0";
      if (signing) record(state.event === "verified" && open ? (state.level === "S2" ? "tap" : op === "nativeLogin" ? "uv" : "verified") :
        state.event === "cancel" && !open ? (expired ? "expired" : "cancel") : "unknown");
      if (["reset","enrolled"].includes(state.event)) clearRecord();
      el("level").textContent = open ? "S1 · Bestätigt" : "S0 · Gesperrt";
      el("result").textContent = messages[state.event];
      el("elapsed").textContent = Math.round(performance.now()-start)+" ms inkl. Bedienung";
      el("cancelTest").disabled = false;
      el("association").textContent = state.registered
        ? "Testschlüssel registriert · gültig längstens bis " +
          new Date(state.registeredUntil*1000).toLocaleString("de-DE", {
            timeZone:"Europe/Berlin",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"
          }) + " Uhr · Berlin"
        : "Keine aktive Testzuordnung";
      el("startTest").disabled = el("enroll").disabled = state.registered;
      if (state.event === "cancel" && op === "enroll")
        el("result").textContent = "Registrierung nicht abgeschlossen. Die Sitzung bleibt gesperrt.";
      if (state.event === "cancel" && signing)
        el("result").textContent = (expired ? "Zeit abgelaufen. " : "Anmeldung beendet. ") +
          (state.registered ? "Zuordnung erhalten." : "Keine aktive Zuordnung.");
      if (followLogin && state.event === "enrolled" && state.registered) {
        busy = false;
        return await run(followLogin);
      }
      el("nativeLogin").disabled = el("login").disabled = !state.registered;
      el("lock").disabled = !open;
      el("reset").disabled = !state.registered;
      el("tapLogin").disabled = false;
      el("tapLogin").dataset.registered = String(state.registered);
      el("tapLogin").hidden = state.level === "S2";
      el("tapLogin").textContent = state.registered ? "Mit Karte anmelden" : "Karte registrieren und anmelden";
      el("guide").textContent = state.registered
        ? "Anmeldung starten und den Windows-Dialog bestätigen. Danach kannst du die Karte abnehmen."
        : "Beim ersten Mal dieselbe Karte in Windows registrieren und die Anmeldung bestätigen. Die Zuordnung gilt bis zu acht Stunden. Eine PIN nur in Windows eingeben.";
      el("summary").dataset.level = state.level;
      if (state.level === "S2") {
        const {name,units,cost,price} = state.example;
        if (!(state.remaining > 0) || ![units,cost,price].every(Number.isFinite)) throw Error();
        const euro = n => n.toLocaleString("de-DE",{style:"currency",currency:"EUR"});
        el("holding").textContent = name+" · "+units+" Stück";
        el("value").textContent = "Wert "+euro(units*price)+" · Einstand "+euro(units*cost)+" · Gewinn "+euro(units*(price-cost));
        el("portfolio").hidden = false;
        el("level").textContent = "S2 · Analysieren";
        el("guide").textContent = "Du kannst die Karte abnehmen. Das Testdepot bleibt bis zur Sperre oder zum Ablauf der Zuordnung geöffnet.";
        el("result").textContent = state.event==="verified" ? "Anmeldung bestätigt. Karte abnehmen." : "S2 vom Server bestätigt.";
        active = true;
        updateButton();
        timer = setTimeout(()=>run("status"),Math.max(500,state.remaining*1000-(performance.now()-started)));
      } else if (open) timer = setTimeout(()=>run("status"),1000);
      else if (state.registered) timer = setTimeout(()=>run("status"),
        Math.min(300000,Math.max(1000,state.registeredUntil*1000-Date.now()+500)));
    } catch {
      conceal();
      if (signing) record("unknown");
      el("level").textContent = "Unbestätigt";
      el("result").textContent = "Prüfung fehlgeschlagen. Bitte die Seite neu laden.";
      el("lock").disabled = false;
    } finally { busy = false; }
  }
  ids.forEach(id => el(id).onclick = () => run(id));
  el("startTest").onclick = () => run("enroll","nativeLogin");
  el("tapLogin").onclick = () => el("tapLogin").dataset.registered === "true" ? run("tapLogin") : run("enroll","tapLogin");
  el("manage").onclick = () => {
    if (preview) return closePreview("Testjournal geschlossen.");
    if (!active || document.hidden || !inserted()) return;
    const current = preview = {};
    updateButton();
    refreshPreview(current);
  };
  new MutationObserver(updateButton).observe(reader,{attributes:true,attributeFilter:["data-state"]});
  if (sync) sync.onmessage = ({data}) => {
    if (!busy) {
      conceal();
      clearTimeout(timer);
      timer=setTimeout(()=>run("status"),data==="refresh" ? 0 : 1500);
    }
  };
  addEventListener("pagehide",()=>{clearTimeout(timer);conceal();});
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden) { clearTimeout(timer); conceal(); }
    else if (!busy) run("status");
  });
  addEventListener("pageshow",()=>run("status"));
})();
