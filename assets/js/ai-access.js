"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const gate = byId("gate"), panel = byId("protected"), output = byId("output");
  const button = byId("unlock"), feedback = byId("feedback");
  const denied = "Zugang nicht bestätigt.";
  const reader = byId("reader"), revoke = byId("revoke");
  const hint = byId("actionHint"), next = byId("nextStep");
  const helper = "Kartenstatus fehlt. M2-Kartenhelfer starten und lokalen Zugriff in Chrome prüfen.";
  const labels = {
    no_card:"Leser bereit. Karte erst auf Aufforderung einstecken.",
    fido2_contact:"Karte eingesteckt. Wartet Windows, kurz herausziehen und wieder einstecken.",
    fido2_nfc:"Karte liegt auf. Für AI bitte einstecken.",
    other_card:"Unbekannte Karte. Bitte die registrierte FIDO-Karte verwenden.",
    unavailable:"Lesegerät nicht erreichbar. Anschluss prüfen."
  };
  let operation, poll, limit, watchdog, acquired, probe;
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("m2-s01-lock") : null;
  function reset(message = "Bitte bestätige deine Identität.") {
    clearTimeout(poll);
    clearTimeout(limit);
    clearTimeout(watchdog);
    probe?.abort();
    operation?.abort();
    operation = null;
    acquired = null;
    panel.hidden = true;
    output.replaceChildren();
    feedback.textContent = message;
    gate.hidden = false;
    button.disabled = revoke.disabled = false;
    reader.textContent = "";
    if (hint) hint.hidden = true;
  }
  async function sample(signal, timeout) {
    const response = await fetch("http://127.0.0.1:18766/m2-card", {
      credentials:"omit", cache:"no-store", redirect:"error", referrerPolicy:"no-referrer",
      targetAddressSpace:"loopback", signal:AbortSignal.any([signal, AbortSignal.timeout(timeout)])
    });
    if (!response.ok) throw Error();
    const {state,version} = await response.json();
    if (version !== 1 || typeof state !== "string" || !Object.hasOwn(labels,state)) throw Error();
    return {state,version};
  }
  async function post(signal,op,reader,credential,revoke=false) {
    const response = await fetch("api/s01/ai.php",{
      method:"POST", cache:"no-store", mode:"same-origin", redirect:"error",
      headers:{"Content-Type":"application/json","X-M2-AI":"1"},
      body:JSON.stringify({op,reader,credential,revoke}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  function secureWindow(signal) {
    clearTimeout(watchdog);
    watchdog = setTimeout(()=>{if (!signal.aborted) reset("AI ist gesperrt.");},850);
  }
  async function watch(signal) {
    try {
      const current = await sample(signal,500);
      if (signal.aborted) return;
      if (document.hidden || current.state !== acquired) return reset("AI ist gesperrt.");
      secureWindow(signal);
      poll = setTimeout(()=>watch(signal),200);
    } catch { if (!signal.aborted) reset("AI ist gesperrt."); }
  }
  async function check(signal,manual) {
    // The local PC/SC service and the server association can fail independently.
    const [remote,local] = await Promise.allSettled([
      post(signal,"check"), sample(signal,manual ? 12000 : 1500)
    ]);
    if (signal.aborted || document.hidden) return;
    const active = remote.value?.registered;
    revoke.hidden = active !== true;
    const state = local.value?.state;
    reader.textContent = labels[state] || helper;
    if (hint) hint.hidden = active !== false;
    if (active === false) {
      const stage = remote.value.setup;
      const link = stage === "link", login = stage === "login";
      feedback.textContent = "Keine aktive AI-Zuordnung. " + (link ?
        "Anmeldung bestätigt. Jetzt die Zuordnung für AI abschließen." : login ?
        "Die Karte ist registriert. Bitte die Anmeldung im Labor bestätigen." :
        "Bitte die Karte einmalig im Labor einrichten.");
      if (state && state !== "unavailable") reader.textContent =
        ({no_card:"Leser bereit.", fido2_contact:"Karte eingesteckt.", fido2_nfc:"Karte aufgelegt."})[state] || labels[state];
      if (next) {
        next.href = link ? "api/s01/ai-link.php" : "s01-labor.html";
        next.textContent = link ? "Zuordnung für AI abschließen" : login ? "Mit Karte anmelden" : "Karte einrichten";
      }
    } else if (active !== true) feedback.textContent =
      "AI-Zuordnung nicht prüfbar. Bitte Verbindung und M2-Anmeldung prüfen.";
    else if (!state || !["fido2_contact","no_card"].includes(state))
      feedback.textContent = "Windows wurde noch nicht aufgerufen.";
    else {
      feedback.textContent = "Bitte bestätige deine Identität.";
      button.textContent = "Zugang bestätigen";
      return local.value;
    }
    button.textContent = "Erneut prüfen";
  }
  async function inspect() {
    if (operation || document.hidden) return;
    probe?.abort();
    probe = new AbortController();
    await check(probe.signal,false);
  }
  async function unlock(removing) {
    if (operation || document.hidden) return;
    if (removing && !confirm("AI-Karte dauerhaft widerrufen? Danach ist eine neue, unabhängige Zuordnung erforderlich.")) return;
    probe?.abort();
    button.disabled = revoke.disabled = true;
    feedback.textContent = "Karte und Zuordnung werden geprüft …";
    operation = new AbortController();
    const {signal} = operation;
    let pending = false, reason = "Anfrage fehlgeschlagen. Bitte erneut prüfen.";
    try {
      const first = await check(signal,true);
      if (signal.aborted) return;
      if (!first) {
        operation = null;
        button.disabled = revoke.disabled = false;
        return;
      }
      const {options} = await post(signal,"start",first,undefined,removing);
      pending = true;
      reason = "WebAuthn nicht verfügbar. Bitte aktuelles Chrome verwenden.";
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options);
      if (publicKey.userVerification!=="required" || publicKey.allowCredentials?.length!==1) throw Error();
      for (const item of publicKey.allowCredentials) delete item.transports;
      publicKey.hints = ["security-key"];
      reason = "Windows-Bestätigung abgebrochen oder nicht möglich. Bitte erneut versuchen.";
      feedback.textContent = removing ? "Widerruf in Windows bestätigen." : "Bitte in Windows bestätigen.";
      const deadline = AbortSignal.any([signal,AbortSignal.timeout(55000)]);
      const cred = await Promise.race([
        navigator.credentials.get({publicKey,signal:deadline}),
        new Promise((_,reject)=>deadline.addEventListener("abort",()=>reject(deadline.reason),{once:true}))
      ]);
      if (!cred || signal.aborted || document.hidden) throw Error();
      reason = helper;
      const last = await sample(signal,1200);
      if (last.state!=="fido2_contact") {
        reason = "Kein Kartenkontakt. Bitte die Karte bis zum Ende eingesteckt lassen.";
        throw Error();
      }
      reason = denied;
      const result = await post(signal,"finish",last,cred.toJSON(),removing);
      pending = false;
      if (signal.aborted || document.hidden) return;
      if (removing) {
        if (result.revoked!==true) throw Error();
        channel?.postMessage("lock");
        revoke.hidden=true;
        return reset("AI-Zuordnung widerrufen.");
      }
      reason = "Kartenkontakt unterbrochen. AI bleibt gesperrt.";
      const final = await sample(signal,650);
      if (signal.aborted || document.hidden || last.state!==final.state ||
          !Number.isInteger(result.seconds) || result.seconds<=0 || !result.html) throw Error();
      reason = denied;
      const template = document.createElement("template");
      template.innerHTML = result.html;
      const main = template.content.firstElementChild;
      if (!main?.matches("main.m03") || main.querySelector("script")) throw Error();
      main.querySelectorAll("link").forEach(link=>link.remove());
      acquired = final.state;
      output.replaceChildren(main);
      gate.hidden = true;
      panel.hidden = false;
      secureWindow(signal);
      poll = setTimeout(()=>watch(signal),200);
      limit = setTimeout(()=>reset("AI ist gesperrt."),result.seconds*1000);
    } catch (error) {
      if (signal.aborted) return;
      if (pending) await post(signal,"close").catch(()=>{});
      if (!signal.aborted) reset(error?.name==="TimeoutError" ? "Zeit abgelaufen. Bitte erneut versuchen." : reason);
    }
  }
  button.onclick = () => unlock(false);
  revoke.onclick = () => unlock(true);
  byId("close").onclick = () => reset("AI ist gesperrt.");
  if (channel) channel.onmessage = () => reset("AI ist gesperrt.");
  addEventListener("pagehide",()=>reset());
  document.addEventListener("visibilitychange",()=>{if (document.hidden) reset(); else inspect();});
  if (self===top || parent.location.origin===location.origin) { reset(); inspect(); }
})();
