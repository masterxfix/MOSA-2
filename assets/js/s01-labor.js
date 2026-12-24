"use strict";
(() => {
  if (self !== top) return;
  const el = id => document.getElementById(id);
  const reader = document.querySelector("[data-reader-status]");
  const label = () => { reader.textContent = reader.title; };
  new MutationObserver(label).observe(reader, {attributes:true, attributeFilter:["title"]});
  label();
  const ids = ["startTest","cancelTest","enroll","login","nativeLogin","lock","reset"];
  const messages = {
    status:"Sitzungsstatus vom Server bestätigt.",
    cancel:"Anfrage beendet. Der Server bestätigt S0.",
    enrolled:"Testschlüssel registriert. Die Sitzung bleibt gesperrt.",
    verified:"Signatur bestätigt. S1 gilt höchstens 60 Sekunden.",
    lock:"Sitzung gesperrt.", reset:"Testzuordnung auf dem Server gelöscht."
  };
  // Local display only. Never used as an input to a request or permission check.
  const key = "s01.lab.last.v1";
  const outcomes = {uv:"Signatur und Benutzerverifikation bestätigt · S1",verified:"Signatur bestätigt · S1",cancel:"Beendet · S0",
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
  async function post(op, credential) {
    const response = await fetch("./api/s01/session.php", {
      method:"POST", headers:{"Content-Type":"application/json","X-S01-Lab":"1"},
      body:JSON.stringify({op,credential}), signal:AbortSignal.timeout(7000), redirect:"error"
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  async function run(op, followLogin = false) {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    if (op === "login" || op === "nativeLogin") record("pending");
    const start = performance.now();
    ids.forEach(id => {el(id).disabled = true;});
    el("level").textContent = "Wird geprüft …";
    el("result").textContent = op === "enroll" ? "Registrierung in Windows bestätigen …" :
      op === "nativeLogin" ? "Anmeldung in Windows bestätigen …" : "Anfrage läuft …";
    try {
      let state = await post(op), cancelled = false, expired = false;
      if (state.options) {
        const create = op === "enroll";
        const publicKey = create ? PublicKeyCredential.parseCreationOptionsFromJSON(state.options)
          : PublicKeyCredential.parseRequestOptionsFromJSON(state.options);
        if (op === "nativeLogin") {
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
      if (!messages[state.event] || !["S0","S1"].includes(state.level)) throw Error();
      const open = state.level === "S1";
      if (op === "login" || op === "nativeLogin") record(state.event === "verified" && open ? (op === "nativeLogin" ? "uv" : "verified") :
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
      if (state.event === "cancel" && (op === "login" || op === "nativeLogin"))
        el("result").textContent = (expired ? "Zeit abgelaufen. " : "Anmeldung beendet. ") +
          (state.registered ? "Zuordnung erhalten. Mit Benutzerverifikation prüfen." : "Keine aktive Zuordnung.");
      if (followLogin && state.event === "enrolled" && state.registered) {
        busy = false;
        return await run("nativeLogin");
      }
      el("nativeLogin").disabled = el("login").disabled = !state.registered;
      el("lock").disabled = !open;
      el("reset").disabled = !state.registered;
      if (open) timer = setTimeout(()=>run("status"),1000);
      else if (state.registered) timer = setTimeout(()=>run("status"),
        Math.min(300000,Math.max(1000,state.registeredUntil*1000-Date.now()+500)));
    } catch {
      if (op === "login" || op === "nativeLogin") record("unknown");
      el("level").textContent = "Unbestätigt";
      el("result").textContent = "Prüfung fehlgeschlagen. Bitte die Seite neu laden.";
      el("lock").disabled = false;
    } finally { busy = false; }
  }
  ids.forEach(id => el(id).onclick = () => run(id));
  el("startTest").onclick = () => run("enroll",true);
  addEventListener("pageshow",()=>run("status"));
})();
