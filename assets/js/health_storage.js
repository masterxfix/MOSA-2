(function () {
  "use strict";
  const de=(n,p=0)=>n.toLocaleString("de-DE",{maximumFractionDigits:p});
  const dayDE=key=>key.split("-").reverse().join(".");
  const clock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
  // Calendar labels only. The server supplies the local date and closes the daily measurement.
  function shift(day,n) {
    const d=new Date(day+"T12:00:00Z");
    d.setUTCDate(d.getUTCDate()+n);
    return d.toISOString().slice(0,10);
  }
  function size(bytes,sign=false) {
    if(!Number.isFinite(bytes))return "–";
    const abs=Math.abs(bytes);
    const i=abs<1024?0:Math.min(4,Math.floor(Math.log2(abs)/10));
    const value=abs/1024**i;
    return (bytes<0?"−":sign&&bytes>0?"+":"")+de(value,i===0?0:value<10?2:1)+" "+["B","KiB","MiB","GiB","TiB"][i];
  }
  const percent=(num,base)=>base>0?de(100*num/base,1)+" %":"–";
  const db=r=>r.data+r.indexes;
  function bytes(r,kind) {
    if(!r)return null;
    if(kind==="db")return db(r);
    return r.archive==null?null:kind==="archive"?r.archive:db(r)+r.archive;
  }
  function fileCount(n,sign=false) {
    if(!Number.isFinite(n))return "–";
    const count=Math.round(Math.abs(n));
    return (count===0?"":n<0?"−":sign?"+":"")+de(count);
  }
  function measurement(r,kind) {
    return kind==="files" ? r?.files??null : bytes(r,kind);
  }
  function trend(report,today,kind,span) {
    const last=report.current;
    const days=new Map(report.days.filter(d=>d.closed).map(d=>[d.day,d]));
    const end=last.day===today && last.closed?today:shift(today,-1);
    const points=Array.from({length:span+1},(_,i)=>{
      const day=shift(end,i-span),entry=days.get(day);
      return {day,n:measurement(entry,kind),trade:!!entry?.trade};
    });
    const deltas=points.slice(1).map((p,i)=>({...p,
      change:p.n==null||points[i].n==null?null:p.n-points[i].n}));
    const trades=deltas.filter(p=>p.trade&&p.change!=null);
    const known=deltas.filter(p=>p.change!=null).length;
    const delta=known===span?points.at(-1).n-points[0].n:null;
    const mean=trades.length?trades.reduce((sum,t)=>sum+t.change,0)/trades.length:null;
    const forecast=delta===null||report.stale||measurement(last,kind)==null?null:points.at(-1).n+30*delta/span;
    const previous=measurement(days.get(shift(last.day,-1)),kind);
    const value=measurement(last,kind);
    let next=end;
    while(days.has(next) && measurement(days.get(next),kind)!=null)next=shift(next,-1);
    const earliest=shift(next,span+1);
    return {deltas,known,delta,base:points[0].n,mean,tradeCount:trades.length,earliest,end,
      forecast:forecast!=null && forecast>=0?forecast:null,
      change:previous!=null && value!=null?value-previous:null};
  }
  const titles={
    m2_files:"Dateiverzeichnis",m2_provider_fetches:"Quellenabrufe",m2_events:"Ereignisse",
    m2_market_observations:"Kursmeldungen",m2_market_trades:"Einzelumsätze",
    m2_market_session_volumes:"Tagesvolumen",m2_market_listings:"Notierungen",
    m2_market_quote_levels:"Geld- und Briefkurse",m2_market_bars:"Zeitintervalle",
    m2_market_fx_rates:"Wechselkurse",m2_collector_requests:"Sammleranfragen",
    m2_fundamental_observations:"Fundamentaldaten",m2_collector_cycles:"Sammlerläufe",
    m2_asset_source_routes:"Quellenzuordnung",m2_entities:"Objekte",m2_sources:"Datenquellen",
    m2_relationships:"Verknüpfungen",m2_jobs:"Aufträge",m2_job_runs:"Ausführungen",
    m2_assets:"Wertpapiere",m2_asset_identifiers:"Wertpapierkennungen",m2_schema_migrations:"Schemaänderungen",
    m2_sync_checkpoints:"Synchronisation",m2_module_state:"Modulstatus",m2_market_current:"Aktuelle Kurse",
    m2_units:"Einheiten",m2_collector_state:"Sammlerstatus",m2_collector_days:"Sammeltage",
    m2_fundamental_metrics:"Kennzahlen",m2_fundamental_units:"Kennzahleinheiten",
    m2_fundamental_current:"Aktuelle Kennzahlen",m2_network_sites:"Standorte",m2_network_domains:"Domänen",
    m2_network_segments:"Netzsegmente",m2_network_prefixes:"Netzpräfixe",m2_network_devices:"Geräte",
    m2_network_device_identifiers:"Gerätekennungen",m2_network_interfaces:"Schnittstellen",
    m2_network_interface_segments:"Netzzuordnung",m2_network_links:"Verbindungen",m2_network_ip_current:"IP-Adressen",
    m2_network_ip_observations:"IP-Verlauf",m2_network_services:"Dienste",m2_network_integrations:"Anbindungen",
    m2_network_metric_definitions:"Netzkennzahlen",m2_network_metric_observations:"Netzmessungen",
    m2_network_metric_current:"Aktuelle Netzwerte"
  };
  function level(data,indexes,archive,total) {
    const ratio=n=>total?100*n/total:0;
    return `<span class="hs-meter" aria-hidden="true"><i style="width:${ratio(data)}%"></i><i style="width:${ratio(indexes)}%"></i><i style="width:${ratio(archive)}%"></i></span>`;
  }
  function inventory(r) {
    const c=r.current,total=bytes(c,"all");
    return `<section class="hs-inventory">
      <h3>Erfasster M2-Speicher</h3>
      <strong>${size(total)}</strong>
      ${level(c.data,c.indexes,c.archive,total??db(c))}
      <div class="hs-line"><span>Datenbank <small>${r.tables} Tabellen</small></span><b>${size(db(c))}</b></div>
      <div class="hs-line"><span>Marktarchiv</span><b>${size(c.archive)}</b></div>
      <div class="hs-line hs-files"><span>Archivdateien${c.files>0 && c.archive!=null?` <small>Ø ${size(c.archive/c.files)}</small>`:""}</span><b>${fileCount(c.files)}</b></div>
      <div class="hs-legend"><span>Tabellendaten</span><span>Indizes</span><span>Archiv</span></div>
    </section>`;
  }
  function tableBreakdown(t) {
    return `Daten ${size(t.data)} · Indizes ${size(t.indexes)} · ${percent(t.indexes,db(t))} Indexanteil`;
  }
  function ranking(r,selected) {
    const c=r.current;
    return `<section class="hs-ranking">
      <h3>Größte Tabellen <small>${percent(r.top.reduce((a,t)=>a+db(t),0),db(c))} der Datenbank</small></h3>
      ${r.top.map(t=>{
        const name=t.name.replace(/[^a-z0-9_]/g,"");
        const label=titles[name]||name.slice(3).replaceAll("_"," ");
        return `<button type="button" class="hs-table" data-table="${name}" aria-pressed="${selected===name}" title="${name} · ${tableBreakdown(t)}">
          <span>${label}</span>${level(t.data,t.indexes,0,db(r.top[0]))}<b>${size(db(t))}</b></button>`;
      }).join("")}
      <div class="hs-foot" data-table-detail aria-live="polite">${tableBreakdown(r.top.find(t=>t.name===selected)??c)}</div>
    </section>`;
  }
  function description(d,kind) {
    const format=kind==="files"?fileCount:size;
    const unit=kind==="files"?(Math.abs(d.change)===1?" Datei":" Dateien"):"";
    return dayDE(d.day)+" · "+(d.change==null?"Kein vollständiger Vergleich":
      (d.trade?"Handelstag":"Kalendertag")+" · "+format(d.change,true)+unit+" · Stand "+format(d.n));
  }
  function columns(m,span,kind) {
    const peak=Math.max(1,...m.deltas.map(d=>Math.abs(d.change||0)));
    const neg=m.deltas.some(d=>d.change<0);
    return `<div class="hs-columns${neg?" hs-both":""}" style="--days:${span}">
      ${m.deltas.map((d,i)=>{
        const missing=d.change==null;
        const height=missing||d.change===0?0:Math.max(3,Math.abs(d.change)/peak*(neg?47:94));
        const label=i===0||i===span-1||span===7||i%5===4&&i<span-5?dayDE(d.day).slice(0,5):"";
        return `<button type="button" class="${missing?"hs-missing":d.change<0?"hs-minus":d.trade?"hs-trade":"hs-other"}" data-slot="${i}"
          aria-label="${description(d,kind)}" title="${description(d,kind)}"><i style="height:${height}%"></i><small>${label}</small></button>`;
      }).join("")}
    </div>`;
  }
  function growth(r,m,kind,span) {
    const c=r.current;
    const format=kind==="files"?fileCount:size;
    const rate=kind==="files" && m.delta!=null && m.base>0?100*m.delta/m.base:null;
    const relative=rate===null?"":`<small class="hs-percent">${rate>0?"+":rate<0?"−":""}${Math.abs(rate).toLocaleString("de-DE",{maximumSignificantDigits:3})} %</small>`;
    const label={files:"Archivdateien",db:"Datenbank",archive:"Marktarchiv",all:"Gesamt"}[kind];
    const missing=measurement(c,kind)==null;
    const caption=r.stale?"Messung veraltet":missing?"Archivwert fehlt":m.delta===null?
      "Vergleich frühestens am "+dayDE(m.earliest)+" · 23:59 Uhr":"Stand "+dayDE(m.end)+" · Hochrechnung bis "+dayDE(shift(m.end,30));
    const baseline=c.closed?"Erster Tagesstand":"Tagesabschluss um 23:59 Uhr";
    return `<section class="hs-growth">
      <h3>${label} · Zuwachs <small>${m.change!=null?(c.closed?"Letzter Tag ":"Seit gestern ")+format(m.change,true):"je Kalendertag"}</small></h3>
      ${m.known?columns(m,span,kind):`<div class="hs-pending">
        <b>${r.stale?"Letzter Stand":missing?"Messwert ausstehend":r.days.length===1?"Erste Messung · "+dayDE(c.day):"Vollständige Tagesstände fehlen"}</b>
        <div aria-hidden="true">${Array.from({length:span},()=>"<i></i>").join("")}</div>
        <span>${baseline}</span></div>`}
      <div class="hs-metrics">
        <div><small>${span} Tage</small><b>${format(m.delta,true)}</b>${relative}</div>
        <div title="${m.tradeCount} Handelstage mit vollständigem Vergleich"><small>Ø Handelstag${m.tradeCount?" · "+m.tradeCount:""}</small><b>${format(m.mean,true)}</b></div>
        <div><small>In 30 Tagen</small><b>${format(m.forecast)}</b></div>
      </div>
      <div class="hs-foot" data-growth-note aria-live="polite">${caption}</div>
    </section>`;
  }
  function mount(el,options,capacityPanel) {
    if(!el)return null;
    const body=el.querySelector("[data-storage-body]"), stamp=el.querySelector("[data-storage-date]");
    const capacity=window.MosaCapacity?.mount(capacityPanel,options,{de,dayDE,shift,trend,bytes});
    let reading=null;
    let report=null,today=null,kind="all",span=7,model=null,note="",selected=null;
    function render() {
      const current=report?.current;
      capacity?.update(reading,report,today,span);
      stamp.classList.toggle("hm-warn",!!report?.stale||!current||current.archive==null);
      stamp.textContent=!current?"Messung fehlt":(report.stale?"Veraltet · ":current.archive==null?"Archivwert fehlt · ":"Stand · ")+
        dayDE(current.day)+" · "+clock.format(current.at*1000);
      el.querySelectorAll("button[data-kind],button[data-range]").forEach(b=>{
        b.disabled=!current;
        b.setAttribute("aria-pressed",String(b.dataset.kind===kind || +b.dataset.range===span));
      });
      if(!current){
        body.innerHTML='<p class="hm-empty">Speichermessung zurzeit nicht verfügbar</p>';
        return;
      }
      model=trend(report,today,kind,span);
      if(!report.top.some(t=>t.name===selected))selected=null;
      body.innerHTML=inventory(report)+ranking(report,selected)+growth(report,model,kind,span);
      note=el.querySelector("[data-growth-note]").textContent;
    }
    function detail(e) {
      const b=e.target.closest("[data-slot]");
      if(b && model)el.querySelector("[data-growth-note]").textContent=description(model.deltas[+b.dataset.slot],kind);
    }
    el.addEventListener("click",e=>{
      const table=e.target.closest("[data-table]");
      if(table && report){
        selected=selected===table.dataset.table?null:table.dataset.table;
        const row=report.top.find(t=>t.name===selected);
        body.querySelectorAll("[data-table]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.table===selected)));
        body.querySelector("[data-table-detail]").textContent=tableBreakdown(row??report.current);
        return;
      }
      const b=e.target.closest("[data-kind],[data-range]");
      if(!b){detail(e);return;}
      if(b.dataset.kind)kind=b.dataset.kind;
      else span=+b.dataset.range;
      render();
    },options);
    for(const type of ["focusin","pointerover"])el.addEventListener(type,detail,options);
    for(const type of ["focusout","pointerleave"])body.addEventListener(type,()=>{
      const n=el.querySelector("[data-growth-note]");
      if(n)n.textContent=note;
    },options);
    return {update(r,day,quota){
      if(report && r && r.current.at===report.current.at && r.stale===report.stale && today===day &&
          JSON.stringify(reading)===JSON.stringify(quota))return;
      reading=quota;
      report=r;today=day;
      try{render();}catch{report=null;render();}
    }};
  }
  if(typeof module!=="undefined")module.exports={bytes,trend,shift,size,fileCount};
  else window.MosaStorage={mount};
}());
