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
  const gettex=root.querySelector("[data-gettex-link]");
  function gettexPanel(reports,isin,wkn){
    let showPrice;
    const grid=element("div","lab-grid");
    for(const [key,title] of [["stock","Aktienseite"],["pretrade","Vorhandel"],["posttrade","Nachhandel"]]){
      const row=reports[key], card=element("section","lab-tile"),list=element("dl");
      grid.append(card);
      card.append(element("h3",null,"gettex · "+title));
      if(!row){
        card.append(element("strong",null,"Ausgelassen"),element("small",null,"Vorherige Anfrage abgelehnt."));
        continue;
      }
      const stock=key==="stock", n=row.munc+row.mund;
      const result=!row.ok?"Abruf fehlgeschlagen":stock?"Seite erreichbar":!row.catalog?"Format unbekannt":
        n===0?"Keine Dateien":n+" "+(n===1?"Datei":"Dateien");
      const headline=element("strong",null,result),subtitle=element("small",null,(row.http?"HTTP "+row.http:"Keine HTTP-Antwort")+" · "+row.ms+" ms · "+number.format(row.bytes)+" Byte");
      card.append(headline,subtitle);
      if(stock){
        metric(list,"Kursformat im Text",row.ok?(row.price_format?"Erkannt":"Fehlt"):"—");
        metric(list,"Datum und Uhrzeit",row.ok?(row.timestamp?"Erkannt":"Fehlen"):"—");
        metric(list,"Kursvergleich","Manuell im Browser");
        showPrice=(price,stamp,id,match)=>{
          headline.textContent=price+" EUR";
          subtitle.textContent="Letzter Kurs · manuell aus gettex";
          list.replaceChildren();
          metric(list,"Kurszeit",stamp);
          metric(list,"WKN",id);
          metric(list,"Zuordnung",match);

        };
      }else{
        const known=row.ok&&row.catalog;
        metric(list,"MUNC · Reguliert",known?String(row.munc):"—");
        metric(list,"MUND · Freiverkehr",known?String(row.mund):"—");
        const t=row.latest;
        metric(list,"Neueste Datei · Berlin",t?local(t.slice(0,4)+"-"+t.slice(4,6)+"-"+t.slice(6,8)+"T"+t.slice(9,11)+":"+t.slice(12)+":00Z"):"—");
      }
      const link=element("a","text-link",stock?"Aktienseite öffnen ↗":"Dateikatalog öffnen ↗");
      link.href=row.url;link.target="_blank";link.rel="noopener noreferrer";
      card.append(list,link);
    }
    output.append(grid,element("p","lab-note","Die Kataloge gelten für den gesamten Markt. Keine Datei wird heruntergeladen. Die Aktienseite wird ohne JavaScript geprüft."));
    const more=element("details"), field=element("textarea"), feedback=element("p","lab-note");
    field.rows=2;field.maxLength=100000;
    field.setAttribute("aria-label","gettex-Seitentext");
    field.placeholder="gettex-Übersicht hier einfügen. Optional die Adresse der Aktienseite als erste Zeile mitkopieren.";
    more.append(element("summary",null,"gettex-Kurs aus der Browseransicht prüfen"),field,feedback);
    field.oninput=()=>{
      const text=field.value.replace(/\s+/g," ").trim();field.value="";
      const id=text.match(/\bWKN\s+([A-Z0-9]{6})\b/i)?.[1]?.toUpperCase();
      const quote=text.match(/Last Price\s+([\d.]+,\d+).*?(\d\d\.\d\d\.20\d\d \d\d:\d\d:\d\d)\s+WKN/i);
      const ref=text.match(/\bISIN\s*:?\s*([A-Z]{2}[A-Z0-9]{9}\d)\b/i)?.[1]?.toUpperCase();
      const source=text.match(/^https:\/\/www\.gettex\.de\/aktie\/([A-Z]{2}[A-Z0-9]{9}\d)\/?(?:\s|$)/i)?.[1]?.toUpperCase();
      if(!id||!quote||!showPrice||(wkn&&wkn!==id)||(ref&&ref!==isin)||(source&&source!==isin)
        ||(text.match(/Last Price\s+[\d.]+,\d+/gi)||[]).length!==1
        ||!/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,8}$/.test(quote[1])
        ||!(Number(quote[1].replaceAll(".","").replace(",","."))>0)){
        feedback.textContent="Keine Übernahme. Bisherige Anzeige unverändert. Kurs, Uhrzeit und Kennung prüfen.";return;
      }
      showPrice(quote[1],quote[2],id,ref?"ISIN stimmt überein":wkn?"WKN stimmt überein":source?"ISIN im Link stimmt überein":"WKN selbst abgleichen");
      const name=(ref||wkn||source)?"Kennung stimmt überein":"ISIN nicht bestätigt · WKN selbst abgleichen";
      feedback.textContent="Manuell · WKN "+id+" · "+quote[1]+" EUR · "+quote[2]+" · "+name;
      const prices=text.match(/(\d[\d.]*,\d+)\s+(\d[\d.]*,\d+)\s+(?:Sie betreten ein Daten-Grid\. Anleitung anschauen\. )?SIZE\s*([\d.]+)\s+SIZE\s*([\d.]+)/i);
      if(prices)feedback.textContent+=" · Geld "+prices[1]+" × "+prices[3]+" · Brief "+prices[2]+" × "+prices[4];
    };
    output.append(more);
  }

  function updateLink(){
    const isin=input.value.trim().toUpperCase();
    const valid=/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin);
    gettex.hidden=!valid||!selected().includes("gettex");
    if(valid)gettex.href="https://www.gettex.de/aktie/"+isin+"/";
    else gettex.removeAttribute("href");
  }
  input.addEventListener("input",()=>{updateLink();output.replaceChildren();status.textContent=button.disabled?"Für eine Kursabfrage mindestens einen Anbieter auswählen.":"Einmalige Abfrage ohne Speicherung.";});
  function render(data) {
    output.replaceChildren();
    const identity=data.identity||{};
    const candidate=data.providers?.find(p=>p.key==="lang_schwarz")?.raw_fields||[];
    const key=candidate.find(r=>r.field.endsWith(".isin")&&r.value===data.isin)?.field.slice(0,-5);
    const wkn=identity.wkn||candidate.find(r=>key&&r.field===key+".wkn"&&/^[A-Z0-9]{6}$/.test(r.value))?.value;
    if(identity.name||wkn)output.append(element("p","provider-lab-identity",[identity.name,wkn&&"WKN "+wkn].filter(Boolean).join(" · ")));
    if(data.gettex?.stock)gettex.hidden=true;
    const grid=element("div","lab-grid"), tech=element("details");
    tech.append(element("summary",null,"Abrufdetails und Originaldaten"));
    const cards=(data.providers||[]).map(tile);
    grid.append(...cards.map(c=>c.box));
    if(data.gettex)gettexPanel(data.gettex,data.isin,wkn);
    if(cards.length)output.append(grid);
    if(cards.length)output.append(element("p","lab-note","Zeiten in Deutschland · — bedeutet keine Angabe. Geld und Brief sind Angebote. Ein Mittelwert ist kein Abschluss. Volumen gilt je Handelsplatz."),tech);
    const count=cards.filter(c=>c.ok).length;
    status.textContent=local(data.requested_at)+" Uhr"+(data.gettex?" · gettex geprüft":"")+(cards.length?" · Kurse "+count+"/"+cards.length:"");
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
  updateLink();
  options.addEventListener("change",()=>{
    updateLink();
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
    const providers=selected();
    if(!providers.length)return;
    updateLink();
    options.disabled=true;
    input.readOnly=true;
    button.disabled=true;output.replaceChildren();
    status.textContent="Ausgewählte Anbieter werden geprüft …";
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),60000);
    try{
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
      render(data);
    }catch(error){
      status.textContent=error.name==="AbortError"?"Abfrage wegen Zeitüberschreitung abgebrochen.":error.message;
    }finally{clearTimeout(timeout);options.disabled=false;input.readOnly=false;button.disabled=false;}
  });
}());
