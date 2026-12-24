(() => {
  "use strict";
  const icon = document.querySelector("[data-nova-status]");
  if (!icon || window !== top || document.querySelector("#nova-review")) return;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/assets/css/nova_approval.css?v=1";
  document.head.append(css);
  const review = document.createElement("dialog");
  review.id = "nova-review";
  review.setAttribute("aria-labelledby","nova-review-title");
  review.innerHTML = `
    <div class="nr-top"><span>MOSA²　/　NOVA</span><button aria-label="Schließen" data-close autofocus>×</button></div>
    <h2 id="nova-review-title">AI einmalig lesen</h2>
    <p>Der M2-Chat hat einen Lesetest für NOVA angefordert. NOVA erhält genau drei Angaben aus der AI-Laboransicht.</p>
    <ul><li>Verbleibendes Wochenkontingent</li><li>Ablauf des Reset-Guthabens</li><li>Nachrichten der letzten sieben Tage</li></ul>
    <p class="nr-note">Historischer Stand · Keine Live-Abfrage. M2 zeigt nur den Prüfstatus im Chat. Bereits übermittelte Daten lassen sich nicht zurückholen.</p>
    <p data-meta></p><p class="nr-note" data-audit></p><p data-result role="status"></p>
    <div class="nr-actions"><button data-reject>Ablehnen</button><button data-allow>Einmal freigeben</button></div>`;
  const chip = document.createElement("button");
  chip.type = "button";
  chip.id = "nova-review-open";
  chip.hidden = true;
  chip.setAttribute("aria-haspopup","dialog");
  chip.setAttribute("aria-controls",review.id);
  document.body.append(chip,review);
  const el = key => review.querySelector("[data-"+key+"]");
  const allow = el("allow"), reject = el("reject"), result = el("result");
  let current, csrf, expires = 0, timer, tick, sending, reading, alert, last, error = "";
  const endpoint = "/api/nova_chat.php?approval=1";
  const pcOn = () => {
    try { return Notification.permission==="granted" && localStorage.getItem("m2.nel.enabled")==="1"; }
    catch { return false; }
  };
  const time = stamp => new Date(stamp*1000).toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin"});
  function show() {
    if (!current) return;
    if (!review.open) review.showModal();
    render();
    refresh();
  }
  const historyButton=document.createElement("button");
  historyButton.type="button";
  historyButton.textContent="AI-Status";
  historyButton.hidden=true;
  historyButton.onclick=show;
  document.querySelector("#nova-chat [data-nova-chat-close]")?.before(historyButton);
  chip.onclick = show;
  icon.addEventListener("click", event => {
    if (current?.phase!=="waiting") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    show();
  },true);
  function closeAlert() {
    alert?.close();
    alert = null;
  }
  function notify(id) {
    if (!pcOn() || current?.id!==id || current.phase!=="waiting" || performance.now()>=expires || last===id) return;
    try {
      if (localStorage.getItem("m2.nova.notice")===id) return;
      const note = new Notification("M2 · Freigabe erforderlich",{
        body:"NOVA möchte eine Anfrage ausführen. In M2 prüfen.",tag:"m2-nova-review"
      });
      note.onclick = () => {
        note.close();
        window.focus();
        if (current?.id===id) show();
      };
      last=id;
      alert=note;
      localStorage.setItem("m2.nova.notice",id);
    } catch { /* The in-page prompt remains usable without desktop notifications. */ }
  }
  function render() {
    clearTimeout(tick);
    const left = Math.max(0, Math.ceil((expires-performance.now())/1000));
    const waiting = current?.phase==="waiting" && left>0;
    const processing = ["approved","sent"].includes(current?.phase);
    historyButton.hidden=!current;
    chip.hidden = !(waiting || processing);
    icon.classList.toggle("nr-pending", waiting);
    if (!waiting || !pcOn()) closeAlert();
    if (!current) {
      if (review.open) review.close();
      return;
    }
    chip.textContent = waiting ? "NOVA · Anfrage prüfen" : "NOVA · Prüfstatus";
    if (waiting) {
      el("meta").textContent = "Anfrage "+time(current.at)+" Uhr · noch "+left+" s";
      tick=setTimeout(render,1000);
    } else {
      el("meta").textContent = "Anfrage "+time(current.at)+" Uhr";
    }
    const labels={approved:"Bestätigt",sent:"Übergeben",confirmed:"Geprüft",rejected:"Abgelehnt",
      unavailable:"Beendet",failed:"Fehlgeschlagen",expired:"Abgelaufen"};
    el("audit").textContent=Object.entries(current.audit||{}).filter(([k])=>labels[k])
      .map(([k,t])=>labels[k]+" "+time(t)).join(" · ");
    allow.hidden=reject.hidden=!waiting;
    allow.disabled=reject.disabled=!!sending;
    result.textContent = waiting ? (sending ? "Bestätigung läuft …" : error ||
      (pcOn() ? "Entscheidung ausstehend" : "PC-Meldungen sind in diesem Browser aus.")) :
      current.phase==="waiting" ? "Zeit abgelaufen." : current.message;
  }
  async function fetchJson(url,options={}) {
    const response=await fetch(url,{cache:"no-store",redirect:"error",credentials:"same-origin",
      signal:AbortSignal.timeout(6000),...options});
    if(!response.ok) throw Error();
    return response.json();
  }
  async function refresh() {
    if (reading) return;
    clearTimeout(timer);
    reading=true;
    try {
      const data=await fetchJson(endpoint);
      if (data.contract_version!=="mosa2_nova_chat_v1" || !data.csrf) throw Error();
      csrf=data.csrf;
      const next=data.approval;
      if (next?.id!==current?.id) {
        closeAlert();
        sending?.abort();
        if (review.open) review.close();
        error="";
      }
      current=next;
      expires=performance.now()+((current?.until||0)-data.now)*1000;
      render();
      if (current?.phase==="waiting" && pcOn()) {
        const id=current.id;
        if(navigator.locks) navigator.locks.request("m2.nova.notice",()=>notify(id)).catch(()=>notify(id));
        else notify(id);
      }
    } catch {
      if (review.open && !sending) result.textContent="Verbindung unterbrochen. M2 prüft erneut.";
    } finally {
      reading=false;
      timer=setTimeout(refresh,review.open ? 2500 : pcOn() ? 6000 : 12000);
    }
  }
  async function sample(signal) {
    const {state,version}=await fetchJson("http://127.0.0.1:18766/m2-card",{
      credentials:"omit",referrerPolicy:"no-referrer",targetAddressSpace:"loopback",
      signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])
    });
    if (version!==1 || typeof state!=="string") throw Error();
    return {state,version};
  }
  async function decide(yes) {
    if (sending || current?.phase!=="waiting" || document.hidden || performance.now()>=expires) return;
    const id=current.id;
    const ctrl=new AbortController();
    sending=ctrl;
    const signal=ctrl.signal;
    render();
    function post(url,body) {
      return fetchJson(url,{method:"POST",mode:"same-origin",
        headers:{"Content-Type":"application/json","X-M2-AI":"1"},
        body:JSON.stringify(body),signal:AbortSignal.any([signal,AbortSignal.timeout(6500)])});
    }
    let failure="Entscheidung nicht bestätigt. Bitte Status prüfen.";
    async function readCard() {
      failure="Kartenstatus fehlt. Bitte m2_reader.py und den lokalen Browserzugriff prüfen. Danach erneut versuchen.";
      const value=await sample(signal);
      if (value.state==="unavailable") throw Error();
      failure="Sicherheitsprüfung nicht bestätigt. Bitte erneut versuchen.";
      return value;
    }
    try {
      if (!yes) {
        await post(endpoint,{reject:id,csrf});
      } else {
        const path="/api/s01/ai.php";
        const {options}=await post(path,{op:"start",approval:id,reader:await readCard()});
        const publicKey=PublicKeyCredential.parseRequestOptionsFromJSON(options);
        if (publicKey.userVerification!=="required" || publicKey.allowCredentials?.length!==1) throw Error();
        for(const item of publicKey.allowCredentials) delete item.transports;
        publicKey.hints=["security-key"];
        failure="Windows-Sicherheitsabfrage nicht abgeschlossen. Bitte erneut versuchen.";
        const credential=await navigator.credentials.get({publicKey,
          signal:AbortSignal.any([signal,AbortSignal.timeout(55000)])});
        const reader=await readCard();
        if (!credential || signal.aborted || document.hidden || !review.open || reader.state!=="fido2_contact" ||
            current?.id!==id || current.phase!=="waiting" || performance.now()>=expires) throw Error();
        failure="Bestätigung noch offen. M2 prüft den Status …";
        const response=await post(path,{op:"finish",approval:id,reader,credential:credential.toJSON()});
        if (!response.approved) throw Error();
      }
      error="M2 prüft den Status …";
    } catch {
      error=failure;
    } finally {
      sending=null;
      render();
      await refresh();
    }
  }
  reject.onclick=()=>decide(false);
  allow.onclick=()=>decide(true);
  el("close").onclick=()=>review.close();
  review.onclose=()=>sending?.abort();
  addEventListener("pagehide",()=>{sending?.abort();closeAlert();clearTimeout(timer);});
  addEventListener("pageshow",()=>refresh());
  document.addEventListener("visibilitychange",()=>{if(document.hidden)sending?.abort();else refresh();});
  document.querySelector("#nova-chat form")?.addEventListener("submit",()=>setTimeout(refresh,800));
  refresh();
})();
