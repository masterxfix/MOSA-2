"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const gate = byId("gate"), panel = byId("protected"), output = byId("output");
  const button = byId("unlock"), feedback = byId("feedback");
  const denied = "Zugang nicht bestätigt.";
  let operation, poll, limit, watchdog, acquired;
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("m2-s01-lock") : null;
  function reset(message = "Bitte bestätige deine Identität.") {
    clearTimeout(poll);
    clearTimeout(limit);
    clearTimeout(watchdog);
    operation?.abort();
    operation = null;
    acquired = null;
    panel.hidden = true;
    output.replaceChildren();
    feedback.textContent = message;
    gate.hidden = false;
    button.disabled = false;
  }
  async function sample(signal, timeout) {
    const response = await fetch("http://127.0.0.1:18766/m2-card", {
      credentials:"omit", cache:"no-store", redirect:"error", referrerPolicy:"no-referrer",
      targetAddressSpace:"loopback", signal:AbortSignal.any([signal, AbortSignal.timeout(timeout)])
    });
    if (!response.ok) throw Error();
    const {state,version} = await response.json();
    if (version !== 1 || typeof state !== "string" || state.length > 32) throw Error();
    return {state,version};
  }
  async function post(signal,op,reader,credential) {
    const response = await fetch("api/s01/ai.php",{
      method:"POST", cache:"no-store", mode:"same-origin", redirect:"error",
      headers:{"Content-Type":"application/json","X-M2-AI":"1"},
      body:JSON.stringify({op,reader,credential}),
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
  button.addEventListener("click", async () => {
    if (operation || document.hidden) return;
    button.disabled = true;
    feedback.textContent = "Identität wird geprüft …";
    operation = new AbortController();
    const {signal} = operation;
    let pending = false;
    try {
      const first = await sample(signal,12000);
      const {options} = await post(signal,"begin",first);
      pending = true;
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options);
      if (publicKey.userVerification!=="required" || publicKey.allowCredentials?.length!==1) throw Error();
      for (const item of publicKey.allowCredentials) delete item.transports;
      publicKey.hints = ["security-key"];
      const cred = await navigator.credentials.get({publicKey,
        signal:AbortSignal.any([signal,AbortSignal.timeout(55000)])});
      if (!cred || signal.aborted || document.hidden) throw Error();
      const last = await sample(signal,1200);
      if (first.state !== last.state) throw Error();
      const result = await post(signal,"finish",last,cred.toJSON());
      pending = false;
      const final = await sample(signal,650);
      if (signal.aborted || document.hidden || first.state!==final.state ||
          !Number.isInteger(result.seconds) || result.seconds<=0 || !result.html) throw Error();
      const template = document.createElement("template");
      template.innerHTML = result.html;
      const main = template.content.firstElementChild;
      if (!main?.matches("main.m03") || main.querySelector("script")) throw Error();
      main.querySelectorAll("link").forEach(link=>link.remove());
      acquired = first.state;
      output.replaceChildren(main);
      gate.hidden = true;
      panel.hidden = false;
      secureWindow(signal);
      poll = setTimeout(()=>watch(signal),200);
      limit = setTimeout(()=>reset("AI ist gesperrt."),Math.min(300,result.seconds)*1000);
    } catch {
      if (signal.aborted) return;
      if (pending) await post(signal,"close").catch(()=>{});
      if (!signal.aborted) reset(denied);
    }
  });
  byId("close").onclick = () => reset("AI ist gesperrt.");
  if (channel) channel.onmessage = () => reset("AI ist gesperrt.");
  addEventListener("pagehide",()=>reset());
  document.addEventListener("visibilitychange",()=>{if (document.hidden) reset();});
  if (self===top || parent.location.origin===location.origin) reset();
})();
