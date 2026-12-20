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
  const number=new Intl.NumberFormat("de-DE",{maximumFractionDigits:8});
  const time=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"});
  function local(value){
    const date=new Date(value);
    return value&&Number.isFinite(date.getTime())?time.format(date):"Zeit unbekannt";
  }
  function metric(list,label,value){
    const line=element("div");
    line.append(element("dt",null,label),element("dd",null,value));
    list.append(line);
  }
  function tile(provider){
    const box=element("section","lab-tile");
    const roles=new Map();
    for(const f of provider.fields||[]){
      if(!roles.has(f.role))roles.set(f.role,Object.create(null));
      if(f.value!=null&&!["","(null)","null"].includes(f.value))roles.get(f.role)[f.field]=f.value;
    }
    const rows=[...roles.values()].filter(r=>r.available!=="false");
    const valid=v=>v!=null&&Number.isFinite(Number(v));
    const fmt=v=>valid(v)?number.format(Number(v)):"—";
    const trade=rows.find(r=>r.data_type==="last_trade"&&Number(r.price)>0);
    const quote=rows.find(r=>r.data_type==="quote");
    const preferQuote=trade&&Number(quote?.price)>0&&Number(trade.age_seconds)>240&&
      Date.parse(quote.quoted_at)>Date.parse(trade.quoted_at);
    const main=preferQuote?quote:trade||quote;
    const ok=Number(main?.price)>0;
    const failed=provider.requests?.some(r=>r.error_code||!(r.http_status>=200&&r.http_status<300));
    const age=main?.age_seconds;
    const kind=trade&&main===trade?"Letzter Handel":quote?.mid!=null&&Number(quote.price)===Number(quote.mid)?"Mittelwert":"Kursangabe";
    box.append(element("h3",null,provider.name),element("strong",null,ok?fmt(main.price)+" "+(main.currency||""):"—"),
      element("small",null,ok?kind:failed?"Abruf fehlgeschlagen":"Kein Kurs geliefert"),
      element("small",null,ok?local(main.quoted_at):"Keine Marktzeit"));
    if(ok&&Number(age)>240){
      box.classList.add("lab-old");
      box.append(element("small",null,"Bei Abruf "+(age>=3600?Math.floor(age/3600)+" Std. "+Math.floor(age%3600/60):Math.floor(age/60))+" Min. alt"));
    }
    if(failed&&ok)box.append(element("small",null,"Teilabruf fehlgeschlagen"));
    const list=element("dl");
    metric(list,"Geld",fmt(quote?.bid));
    metric(list,"Brief",fmt(quote?.ask));
    metric(list,"Volumen",fmt(quote?.volume??trade?.volume));
    metric(list,"Letzter Handel (Stück)",fmt(trade?.trade_size));
    box.append(list);
    if(preferQuote)box.append(element("small",null,"Letzter Handel · "+fmt(trade.price)+" "+(trade.currency||"")+" · "+local(trade.quoted_at)));
    else if(quote&&trade)box.append(element("small",null,"Geld / Brief · "+local(quote.quoted_at)));
    return {box,ok};
  }
  function showDiagnostics(panel,steps,localStatus){
    panel.replaceChildren(element("summary",null,"HTTP-Diagnose"));
    if(!steps?.length){
      panel.append(element("p","lab-note",localStatus===429
        ?"M2 · HTTP 429 · Wartefrist aktiv. Keine Anfrage an Baader gesendet."
        :"Keine Anbieterdaten zur Diagnose verfügbar."));
      return;
    }
    for(const step of steps){
      const h=step.headers||{};
      const limits=Object.entries(h).filter(([key])=>/rate-?limit/i.test(key));
      const title=step.step==="search"?"ISIN-Suche":"Kursseite";
      panel.append(element("h4",null,title+" · "+(step.http?"HTTP "+step.http:"Keine HTTP-Antwort")));
      const list=element("dl");
      metric(list,"Dauer",step.duration_ms+" ms");
      metric(list,"Antworttext (entpackt)",step.bytes.toLocaleString("de-DE")+" Byte"+(step.complete?"":" · unvollständig"));
      for(const field of ["Retry-After","Server","Content-Type"])metric(list,field,h[field.toLowerCase()]||"—");
      if(!limits.length)metric(list,"RateLimit","—");
      for(const [key,val] of limits)metric(list,key,val);
      if(step.curl_error)metric(list,"cURL-Fehler",String(step.curl_error));
      panel.append(list);
      if(step.http>=400)panel.append(element("small",null,"Fehlertext (Auszug)"),element("p",null,step.excerpt||"Kein lesbarer Fehlertext."));
    }
    panel.append(element("small",null,"— bedeutet, dass der Header fehlt oder leer ist."));
  }
  async function baader(isin,box,sources,wkn){
    const host="https://www.baadertrading.de";
    const link=element("a","text-link","ISIN bei Baader öffnen ↗");
    link.href=host+"/?search=true&query="+encodeURIComponent(isin);
    link.target="_blank";link.rel="noopener noreferrer";
    const value=element("strong",null,"…"), note=element("p","lab-note","Suche läuft …");
    const more=element("details"),url=element("input"),check=element("button",null,"Kursseite prüfen");
    url.type="url";url.placeholder="https://www.baadertrading.de/…";url.setAttribute("aria-label","Baader-Kurslink");
    check.type="button";
    more.append(element("summary",null,"Kurslink prüfen"),element("small",null,"Treffer bei Baader öffnen und die Adresse hier einfügen. M2 prüft die ISIN."),url,check);
    const diagnostics=element("details");
    box.append(element("h3",null,"Baader Bank · Test"),value,note,diagnostics,link,more);
    async function run(path){
      diagnostics.replaceChildren();
      diagnostics.hidden=true;
      check.disabled=true;value.textContent="…";note.textContent="Baader wird geprüft …";
      try{
        const reply=await fetch("api/baader_lab.php",{method:"POST",cache:"no-store",signal:AbortSignal.timeout(9000),
          headers:{"Content-Type":"application/json","X-Requested-With":"XMLHttpRequest","X-MOSA2-Quote-Intent":"manual"},
          body:JSON.stringify({isin,path})});
        const data=await reply.json();
        showDiagnostics(diagnostics,data.diagnostics,reply.status);
        diagnostics.hidden=false;
        if(data.other?.length)sources.replaceChildren(element("summary",null,"Weitere M2-Quellen ohne direkte Kursabfrage"),element("p","lab-note",data.other.join(" · ")));
        if(data.code==="INVALID_ISIN")throw Error("INVALID_ISIN");
        value.textContent=data.state==="ok"?data.price:"—";
        note.textContent=data.state==="ok"?(data.path.endsWith("-GTX")?"gettex":"Baader-Kursseite")+" · "+data.time:
          reply.status===429?"Bitte zwölf Sekunden warten.":data.state==="unverified"?"ISIN auf der Kursseite nicht bestätigt.":
          data.state==="browser"?"Kurs nur im Browser sichtbar. Öffne die Suche für diese ISIN.":
          [403,429].includes(data.http)?"Baader-Abruf fehlgeschlagen (HTTP "+data.http+"). Bitte direkt vergleichen.":
          "Kein automatischer Kurs verfügbar. Bitte direkt vergleichen.";
      }catch(error){value.textContent="—";note.textContent=error.message==="INVALID_ISIN"?"Ungültige ISIN-Prüfziffer.":"Abruf nicht möglich. Die Suche bleibt verfügbar.";}
      finally{check.disabled=false;}
    }
    check.onclick=()=>{
      try{
        const target=new URL(url.value);
        if(target.origin!==host||!/^\/(aktien|fonds|etfs)\/[A-Za-z0-9._-]{1,48}-(GTX|DE)$/.test(target.pathname))throw Error();
        run(target.pathname);
      }catch{value.textContent="—";note.textContent="Bitte einen Baader-Kurslink mit -GTX oder -DE einfügen.";}
    };
    {
      const manual=element("details"), field=element("textarea");
      field.setAttribute("aria-label","Baader-Kurstext");
      field.placeholder="Text der Kursseite hier einfügen";
      const hint=element("small",null,"Bei Baader den Treffer öffnen, die Seite mit Strg+A und Strg+C kopieren und hier einfügen. Nur lokal für diese Abfrage.");
      manual.append(element("summary",null,"Kurs aus Baader übernehmen"),hint,field);
      box.insertBefore(manual,more);
      field.oninput=()=>{
        const text=field.value.replace(/[\u200b\u200e\u200f]/g,"").replace(/\s+/g," ");
        field.value="";
        const id=text.match(/\bWKN\s*([A-Z0-9]{6})\b/i);
        const price=text.match(/\bMAX\s*([\d.]+,\d{2,6})\s*€\s*[+−-]?\s*[\d.,]+\s*€\s*[+−-]?\s*[\d.,]+\s*%\s*(\d{2}\.\d{2}\.\d{4} \d{2}:\d{2})/i);
        const match=text.match(/\bISIN\s*:?\s*([A-Z]{2}[A-Z0-9]{9}\d)\b/i);
        const verified=match?match[1].toUpperCase()===isin:!!(wkn&&id&&id[1].toUpperCase()===wkn);
        if(!verified||!price||!(Number(price[1].replaceAll(".","").replace(",","."))>0)){
          hint.textContent="Bitte die Kursseite mit ISIN "+isin+", Kurs und Uhrzeit kopieren.";
          return;
        }
        value.textContent=price[1]+" EUR";
        note.textContent="Manuell · "+isin+" · "+price[2]+" · Handelsplatz auf der Kursseite prüfen";
        manual.open=false;
      };
      field.disabled=true;
      await run();
      field.disabled=false;
    }
  }
  async function render(data,withBaader) {
    output.replaceChildren();
    const identity=data.identity||{};
    const candidate=data.providers?.find(p=>p.key==="lang_schwarz")?.raw_fields||[];
    const key=candidate.find(r=>r.field.endsWith(".isin")&&r.value===data.isin)?.field.slice(0,-5);
    const wkn=identity.wkn||candidate.find(r=>key&&r.field===key+".wkn"&&/^[A-Z0-9]{6}$/.test(r.value))?.value;
    output.append(element("p","provider-lab-identity",[identity.name,data.isin,wkn&&"WKN "+wkn].filter(Boolean).join(" · ")));
    const grid=element("div","lab-grid"), sources=element("details"),tech=element("details");
    tech.append(element("summary",null,"Abrufdetails und Originaldaten"));
    const cards=(data.providers||[]).map(tile);
    const extra=element("section","lab-tile");
    grid.append(...cards.map(c=>c.box));
    if(withBaader)grid.append(extra);
    output.append(grid);
    if(cards.length)output.append(element("p","lab-note","Zeiten in Deutschland · — bedeutet keine Angabe. Geld und Brief sind Angebote. Ein Mittelwert ist kein Abschluss. Volumen gilt je Handelsplatz."),tech);
    if(withBaader){
      sources.hidden=true;
      output.append(sources);
      await baader(data.isin,extra,sources,wkn);
      sources.hidden=!sources.childElementCount;
    }
    const count=cards.filter(c=>c.ok).length;
    status.textContent=local(data.requested_at)+" Uhr · "+(cards.length
      ? count+" von "+cards.length+(cards.length===1?" Quelle liefert einen Kurs":" Quellen liefern Kurse")+(withBaader?" · Baader separat":"")
      : "Nur Baader Bank");
    for (const provider of data.providers||[]) {
      const box=element("section","provider-lab-provider");
      box.append(element("h2",null,provider.name));
      box.append(element("p","context-note","Handelsplatz: "+provider.venue));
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
      box.append(details("Weitere Rohfelder der Originalantwort",raw,
        ["Originalfeld / Pfad","Gelieferter Wert"],["field","value"]));
      if((provider.raw_fields_truncated||[]).length)
        box.append(element("p","provider-lab-warning",
          "Feldinventar begrenzt bei: "+provider.raw_fields_truncated.join(", ")+
          ". Das Rohdokument wird aus Sicherheitsgründen nicht veröffentlicht."));
      tech.append(box);
    }
  }
  const options=form.querySelector(".lab-options");
  const selected=()=>Array.from(options.querySelectorAll("input:checked"),item=>item.value);
  options.addEventListener("change",()=>{
    output.replaceChildren();
    button.disabled=!selected().length;
    status.textContent=button.disabled?"Bitte mindestens einen Anbieter auswählen.":"Nur ausgewählte Anbieter werden beim Klick auf Abfragen kontaktiert.";
  });
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(button.disabled)return;
    const isin=input.value.trim().toUpperCase();
    if(!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)){
      status.textContent="ISIN: zwölf Zeichen einschließlich Prüfziffer erforderlich.";
      return;
    }
    const keys=selected();
    if(!keys.length)return;
    const providers=keys.filter(key=>key!=="baader");
    const withBaader=keys.includes("baader");
    options.disabled=true;
    input.readOnly=true;
    button.disabled=true;output.replaceChildren();
    status.textContent="Kursdaten werden abgerufen …";
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),60000);
    try{
      if(!providers.length){
        await render({isin,providers:[],requested_at:new Date().toISOString()},true);
        return;
      }
      const reply=await fetch("api/market_provider_lab.php",{
        method:"POST",credentials:"same-origin",cache:"no-store",signal:controller.signal,
        headers:{"Accept":"application/json","Content-Type":"application/json",
          "X-Requested-With":"XMLHttpRequest","X-MOSA2-Quote-Intent":"manual"},
        body:JSON.stringify({isin,providers})
      });
      const data=await reply.json();
      if(!reply.ok||data.status!=="ok"){
        if(reply.status===429)throw Error("Bitte vor dem erneuten Abruf zwölf Sekunden warten.");
        if(data.code==="INVALID_ISIN")throw Error("Ungültige ISIN-Prüfziffer.");
        throw Error("Abruf fehlgeschlagen (HTTP "+reply.status+", "+(data.code||"Fehler")+").");
      }
      await render(data,withBaader);
    }catch(error){
      status.textContent=error.name==="AbortError"?"Abfrage wegen Zeitüberschreitung abgebrochen.":error.message;
    }finally{clearTimeout(timeout);options.disabled=false;input.readOnly=false;button.disabled=false;}
  });
}());
