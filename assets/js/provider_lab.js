(function () {
  "use strict";
  const root = document.querySelector("[data-provider-lab]");
  if (!root) return;
  const form = root.querySelector("[data-provider-lab-form]");
  const input = form.querySelector("input[name=isin]");
  const button = form.querySelector("button[type=submit]");
  const status = root.querySelector("[data-provider-lab-status]");
  const output = root.querySelector("[data-provider-lab-results]");
  const names = Object.freeze({
    bid:"Geldkurs", ask:"Briefkurs", mid:"Mittelwert", reported_mid:"Gemeldeter Mittelwert",
    bid_size:"Geld-Stückzahl", ask_size:"Brief-Stückzahl", trade_size:"Stückzahl letzter Handel",
    day_high:"Tageshoch", day_low:"Tagestief", previous_close:"Vortagesschluss",
    volume:"Handelsvolumen", quoted_at:"Marktzeit", currency:"Währung", price:"Kurs",
    spread:"Spread", spread_percent:"Spread (%)", age_seconds:"Datenalter (Sekunden)",
    wkn:"WKN", market_id:"Markt-ID", instrument_id:"Instrumenten-ID",
    instrument_type:"Wertpapiertyp", name:"Wertpapiername", available:"Verfügbar",
    venue_label:"Handelsplatz", provider_label:"Anbieter", freshness:"Aktualität",
    data_type:"Datentyp", symbol:"Börsensymbol", exchange_code:"Börsenkennung",
    unit_label:"Einheit", last_at:"Zeitpunkt letzter Handel",
    http_status:"HTTP-Status", error_code:"Fehlercode"
  });
  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };
  function listTable(rows, headers, columns) {
    const scroller = element("div","provider-lab-scroll");
    const table = element("table","provider-lab-table");
    const head = element("thead");
    const heading = element("tr");
    for (const label of headers) heading.append(element("th",null,label));
    head.append(heading);table.append(head);
    const body=element("tbody");
    for (const item of rows) {
      const tr=element("tr");
      for (const key of columns) {
        const value=item[key];
        const cell=element("td",key==="value"?"provider-lab-value":null,
          value===null||value===undefined?"—":value);
        tr.append(cell);
      }
      body.append(tr);
    }
    table.append(body);scroller.append(table);
    return scroller;
  }
  function details(title, rows, headers, columns, open=false) {
    const section = element("details","provider-lab-details");
    section.open = open;
    section.append(element("summary",null,title+" ("+rows.length+")"));
    if (rows.length) section.append(listTable(rows,headers,columns));
    else section.append(element("p","context-note","Keine Werte in der Anbieterantwort."));
    return section;
  }
  const extraLabels = {
    changeToPrevDayAbsolute: "Veränderung zum Vortag (Kurswährung)",
    changeToPrevDayInPercent: "Veränderung zum Vortag (%)",
    turnoverInEur: "Handelsumsatz (EUR)", priceFixings: "Anzahl Preisfeststellungen",
    minimumTradableUnit: "Kleinste handelbare Menge", weeks52High: "52-Wochen-Hoch",
    weeks52Low: "52-Wochen-Tief", tradingTimeStart: "Handelsbeginn (Börsenzeit)",
    tradingTimeEnd: "Handelsende (Börsenzeit)", mic: "Handelsplatzkennung (MIC)",
    tradedInPercent: "Notierung in Prozent", Change: "Kursänderung",
    Umsatz: "Handelsumsatz", "Ø-Preis": "Durchschnittlicher Handelspreis"
  };
  function extraRows(raw) {
    const rows = [];
    for (const entry of raw) {
      const field = entry.field.split(".").pop();
      if (!Object.hasOwn(extraLabels, field) || entry.value == null || entry.value === "(null)") continue;
      let value = entry.value;
      if (/^-?\d+(?:\.\d+)?$/.test(value)) value = Number(value).toLocaleString("de-DE", {maximumFractionDigits: 10});
      if (value === "false") value = "Nein";
      if (value === "true") value = "Ja";
      rows.push({field: extraLabels[field], value, storage: field === "mic" ? "Wenn der Collector den Handelsplatz zuordnet" : "Nur Anbieterantwort"});
    }
    const headers = raw.filter(entry => /^tradegate_quote\.table\.1\.column_/.test(entry.field));
    for (const header of headers) {
      if (header.value !== "Kürzel") continue;
      const symbol = raw.find(entry => entry.field === header.field.replace(".1.", ".2."));
      if (symbol) rows.push({field: "Börsenkürzel", value: symbol.value, storage: "Nur Anbieterantwort"});
    }
    return rows;
  }
  function render(data) {
    output.replaceChildren();
    const identity=data.identity||{};
    const label=identity.name||"Kein geprüfter Name verfügbar";
    const info=element("p","provider-lab-identity");
    info.textContent=label+" · "+data.isin+" · "+(identity.wkn||"WKN nicht geliefert")
      +" · Typ: "+(identity.instrument_type||"unknown");
    output.append(info);
    const summary=element("p","provider-lab-subnote",
      "Abfrage: "+(data.requested_at||"—")+" · "+data.request_count
      +" direkte Anbieterabrufe · keine Datenbankspeicherung.");
    output.append(summary);
    const currencies = new Set();
    for (const provider of data.providers || []) {
      const fields = provider.fields || [];
      for (const row of provider.archive?.rows || []) {
        const unit = row.MifidCurrency || row["Price currency"] || row.priceCurrency;
        if (/^[A-Z]{3}$/.test(unit || "")) currencies.add(unit);
      }
      for (const field of fields) {
        if (field.field === "currency" && /^[A-Z]{3}$/.test(field.value) &&
            fields.some(x => x.role === field.role && x.field === "available" && x.value === "true")) currencies.add(field.value);
      }
    }
    output.append(element("h2", null, "Handelswährungen aus Abruf und Archiv"));
    output.append(element("p", "context-note", currencies.size ? Array.from(currencies).join(", ") +
      ". Jede Währung gehört zum Kurs am jeweiligen Handelsplatz. " +
      (currencies.size === 1 ? "Ein Vergleich mit einem Kurs in einer zweiten Währung ist aus diesem Abruf nicht möglich." : "Für einen Vergleich benötigt NOVA zusätzlich einen Wechselkurs zum Kurszeitpunkt.") : "Kein Kurs mit bestätigter Währung."));
    for (const provider of data.providers||[]) {
      const box=element("section","provider-lab-provider");
      box.append(element("h2",null,provider.name));
      box.append(element("p","context-note","Handelsplatz: "+provider.venue));
      const fields = provider.fields || [];
      if (provider.archive) {
        box.append(element("p","context-note",provider.archive.status));
        const records = provider.archive.rows || [];
        const labels = {MifidPrice:"Kurs",price:"Kurs",mifidPrice:"Kurs",MifidCurrency:"Währung",priceCurrency:"Währung",MifidQuantity:"Stückzahl",quantity:"Menge",Venue:"Handelsplatz",venueOfExecution:"Handelsplatz",TradingDateTime:"Handelszeit",tradingDateAndTime:"Handelszeit",figi:"FIGI",ticker:"Kürzel",name:"Name",exchCode:"Börsenkennung",securityType:"Wertpapierart"};
        if (records.length) {
          const columns = [...new Set(records.flatMap(Object.keys))];
          const values = records.map(record => Object.fromEntries(Object.entries(record).map(([k,v]) => [k,typeof v === "object" && v !== null ? JSON.stringify(v) : v])));
          box.append(element("p","context-note","Originalfelder des jüngsten gespeicherten Abrufs für diese ISIN. Anzeige bis zu 150 Zeilen."));
          box.append(listTable(values,columns.map(k=>labels[k] || k),columns));
        }
        output.append(box);
        continue;
      }
      if (fields.length) {
        const rows = [];
        const stored = new Set(["price", "bid", "ask", "currency", "quoted_at"]);
        for (const field of ["price", "bid", "ask", "volume", "day_high", "day_low", "previous_close", "bid_size", "ask_size", "trade_size", "mid", "reported_mid", "spread", "spread_percent", "currency", "quoted_at"]) {
          const supplied = fields.filter(x => x.field === field && x.value != null && x.value !== "(null)" && x.value !== "");
          const values = supplied.map(x => {
            const role = x.role.endsWith("_trade") ? "Handel" : "Quote";
            const number = Number(x.value);
            const value = Number.isFinite(number) ? number.toLocaleString("de-DE", {maximumFractionDigits: 10}) : x.value;
            return value + " (" + role + ")";
          });
          rows.push({field: names[field], value: values.join(" · ") || "Kein Wert", storage: stored.has(field) ? "Bei gültiger Beobachtung" : "Kein separates DB-Feld befüllt"});
        }
        rows.push(...extraRows(provider.raw_fields || []));
        box.append(listTable(rows, ["Information", "Kostenloser Abruf", "Reguläre Kursspeicherung"], ["field", "value", "storage"]));
      } else {
        box.append(element("p", "context-note", provider.requests?.length ? "Keine Kursfelder im Abruf erkannt." : "Für diese Quelle wurde keine Anfrage ausgeführt."));
      }
      const requests=(provider.requests||[]).map(r=>({
        name:r.key,http:r.http_status===null?"—":String(r.http_status),
        latency:r.latency_ms===null?"—":r.latency_ms+" ms",
        bytes:r.response_bytes===null?"—":String(r.response_bytes),
        error:r.error_code||"—"
      }));
      box.append(details("Abrufstatus",requests,
        ["Abruf","HTTP","Dauer","Antwortbytes","Fehler"],
        ["name","http","latency","bytes","error"]));
      const values=(provider.fields||[]).map(x=>({
        field:(names[x.field]||x.field)+" · "+x.field,
        value:x.value,role:x.role
      }));
      box.append(details("Vom M2-Parser erkannte Felder",values,
        ["Feld","Wert","Quellenrolle"],["field","value","role"]));
      const raw=provider.raw_fields||[];
      if (raw.some(x => /lang_schwarz_page\.field\.tradeSize/.test(x.field))) {
        box.append(element("p", "context-note", "Die Originalseite enthält weitere Ausführungen mit Uhrzeit, Preis und Stückzahl. Die Zuordnung jeder Tabellenzeile zum gewählten Wertpapier ist ungeprüft."));
      }
      box.append(details("Weitere Rohfelder der Originalantwort",raw,
        ["Originalfeld / Pfad","Gelieferter Wert"],["field","value"]));
      if((provider.raw_fields_truncated||[]).length)
        box.append(element("p","provider-lab-warning",
          "Feldinventar begrenzt bei: "+provider.raw_fields_truncated.join(", ")+
          ". Das Rohdokument wird aus Sicherheitsgründen nicht veröffentlicht."));
      output.append(box);
    }
    status.textContent = "Abfrage abgeschlossen.";

  }
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(button.disabled)return;
    const isin=input.value.trim().toUpperCase();
    if(!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)){
      status.textContent="ISIN: zwölf Zeichen einschließlich Prüfziffer erforderlich.";
      return;
    }
    button.disabled=true;output.replaceChildren();
    status.textContent="Anbieter werden abgefragt und gespeicherte Treffer gelesen.";
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),60000);
    try{
      const reply=await fetch("api/market_provider_lab.php",{
        method:"POST",credentials:"same-origin",cache:"no-store",signal:controller.signal,
        headers:{"Accept":"application/json","Content-Type":"application/json",
          "X-Requested-With":"XMLHttpRequest","X-MOSA2-Quote-Intent":"manual"},
        body:JSON.stringify({isin})
      });
      const data=await reply.json();
      if(!reply.ok||data.status!=="ok"){
        if(reply.status===429)throw Error("Bitte vor dem erneuten Abruf zwölf Sekunden warten.");
        if(data.code==="INVALID_ISIN")throw Error("Ungültige ISIN-Prüfziffer.");
        throw Error("Abruf fehlgeschlagen (HTTP "+reply.status+", "+(data.code||"Fehler")+").");
      }
      render(data);
    }catch(error){
      status.textContent=error.name==="AbortError"?"Abfrage wegen Zeitüberschreitung abgebrochen.":error.message;
    }finally{clearTimeout(timeout);button.disabled=false;}
  });
}());
