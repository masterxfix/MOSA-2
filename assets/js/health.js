(function () {
  "use strict";
  const esc = value => String(value).replace(/[&<>"']/g, ch =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
  const fmt = (n,dec=0) => Number.isFinite(n) ? n.toLocaleString("de-DE",{maximumFractionDigits:dec}) : "–";
  const clock = new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit",second:"2-digit"});
  const time = ts => ts == null ? "–" : clock.format(ts*1000);
  const hhmm = ts => time(ts).slice(0,5);
  const date = day => day.split("-").reverse().join(".");
  const percent = (a,b) => b ? fmt(100*a/b,2)+" %" : "–";
  const elapsed = n => n==null ? "–" : n<60 ? n+" s" : n<3600 ? fmt(n/60,1)+" min" : fmt(n/3600,1)+" h";
  const sum = (rows,key) => rows.reduce((acc,r)=>acc+r[key],0);

  // The face is a fixed scale. Only the pointer saturates. The readout retains the actual value.
  function meter(title,n,max,unit,foot,scale,tone) {
    const point = (fraction,r) => {
      const a=(fraction-.5)*Math.PI*.74;
      return [(115+Math.sin(a)*r).toFixed(2),(113-Math.cos(a)*r).toFixed(2)].join(",");
    };
    const f=n==null?0:Math.min(1,n/max);
    const marks=Array.from({length:61},(_,i)=>{
      const v=i/60,major=i%15===0;
      const color=n==null?"var(--line)":v>f?"var(--hm-faint)":"currentColor";
      const [x,y]=point(v,74).split(",");
      return `<path d="M${point(v,101)}L${point(v,major?85:i%3===0?89:92)}" stroke="${color}" stroke-width="2.1"/>`+
        (major?`<text x="${x}" y="${y}" dy=".36em">${fmt(max*v/scale,2)}</text>`:"");
    }).join("");
    const needle=n==null?"":`<path d="M111.8 113L${point(f,97)}L118.2 113Z" fill="currentColor"/>
      <circle cx="115" cy="113" r="7" fill="var(--bg)" stroke="currentColor" stroke-width="1.5"/>
      <circle cx="115" cy="113" r="2.5" fill="currentColor"/>`;
    return `<div class="hm-meter ${tone}">
      <svg viewBox="0 0 230 126" aria-hidden="true">
        <path d="M${point(0,107)} A107 107 0 0 1 ${point(1,107)}" fill="none" stroke="var(--line)"/>
        ${marks}<text x="115" y="75" class="hm-unit">${scale===1000?"s":unit}</text>${needle}
      </svg>
      <div><h2>${title}</h2><strong>${fmt(n, n<10?2:0)} <small>${unit}</small></strong><span>${foot}</span></div>
    </div>`;
  }
  const problems={
    heartbeat:"Lebenszeichen nicht lesbar",trial_180s:"Letztes Lebenszeichen älter als 180 s",
    audit:"Sammlerprotokoll nicht lesbar",volume:"Volumenmessung oder Speicherung fehlgeschlagen",
    rating:"Volumenvergleich unvollständig",origin:"Gespeicherter Kurs ohne passenden Ursprungsdatensatz",
    database:"Datenbankprüfung fehlgeschlagen",reader:"Marktdaten konnten nicht gelesen werden",
    projection:"Anzeige und Kursspeicher weichen ab",unknown:"Prüfprotokoll enthält einen unbekannten Fehler"
  };
  const berlinTrade=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",day:"2-digit",month:"2-digit",
    year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"});
  function status(d) {
    const {pulse:p,probe:v,history:h,live,now}=d;
    const tick=d.recent.at(-1),lines=[];
    const reasons=new Set([...(h?.last?.reasons||[]),...(v?.reasons||[])]);
    const absent=Array.isArray(d.missing)?d.missing:[];
    const gap=v?.matched==null?null:v.titles-v.matched-(v.advanced||0);
    const old=v && now-v.at>(live?370:3900);
    let primary=null;
    function add(level,label,detail){
      if(!primary || (primary[0]!=="bad"&&level==="bad"))primary=[level,label];
      if(detail)lines.push(detail);
    }
    if(!p||!tick)add("warn","Sammlerdaten fehlen",!p?"Kein lesbares Lebenszeichen":"Kein lesbarer Sammlerlauf");
    else if(p.age>180 || now-tick.end>180)add("bad","Sammlerdaten veraltet",
      "Letzte Meldung vor "+elapsed(p.age)+" · letzter Lauf vor "+elapsed(now-tick.end));
    if(p?.errors||p?.lost||tick?.bad||tick?.failed){
      const issues=[[p?.errors,"Fehler bei der Volumenbewertung"],[p?.lost,"fehlende Speicherbestätigungen"],
        [tick?.bad,"fehlgeschlagene HTTP-Abrufe"],[tick?.failed,"fehlgeschlagene Titelabrufe"]];
      add("bad","Sammler prüfen",issues.filter(([n])=>n).map(([n,t])=>fmt(n)+" "+t).join(" · "));
    }
    if(live && (!h?.last || now-h.last.at>120)){
      if(!h?.expected)add("wait","Erste Messung steht aus");
      else add("warn","Messlücke",h.last?"Letzte Messung um "+time(h.last.at)+" Uhr":"Heute fehlt die erste Messung");
    }
    if((h?.last?.warning||v?.warning)&&!reasons.size)reasons.add("unknown");
    if(reasons.has("missing")){
      const accounted=gap===absent.length&&gap>0;
      const first=accounted && absent.every(row=>row.first);
      const explained=first && !old && absent.every(row=>row.market_at);
      const label=first?"Erster Kurs ausstehend":"Kurs fehlt";
      add(explained?"warn":"bad",label,absent.length?null:
        (Array.isArray(d.missing)?"Beim letzten Abgleich fehlte ein Kurs · aktuell keine offene Zuordnung":"Kurs fehlt · Titel derzeit nicht ermittelbar"));
      for(const row of absent){
        const valid=Number.isFinite(Date.parse(row.market_at));
        const message=!row.first?"Kursverlauf vorhanden, aktueller Datenbankeintrag fehlt":
          valid?"Frankfurt · Archivkurs vom "+berlinTrade.format(Date.parse(row.market_at))+" Uhr · erster aktueller Kurs fehlt":
          "Noch kein gespeicherter Kurs und kein bestätigter Archivkurs";
        lines.push(row.name+" · "+message);
      }
      if(accounted)reasons.delete("projection");
    }
    for(const code of reasons)if(code!=="missing"){
      const detail=problems[code]||problems.unknown;
      add("bad",code==="projection"||code==="origin"?"Kursabweichung":"Messfehler",detail);
    }
    if(old)add("warn","Probe veraltet","Letzter Kursabgleich um "+time(v.at)+" Uhr");
    else if(!v || !v.titles || v.matched==null || v.db==null || v.reader==null){
      if(!reasons.size)add("warn",live?"Abgleich ausstehend":"Probe fehlt oder ist veraltet",
        !v?"Keine vollständige Prüfung verfügbar":"Unvollständige Kurs- oder Laufzeitmessung");
    }
    if(gap>0&&!reasons.has("missing")&&!reasons.has("projection"))
      add("warn","Kursabweichung",fmt(gap)+(gap===1?" Titel stimmt":" Titel stimmen")+" nicht mit dem Speicher überein");
    if(v?.reader>2000)add("warn","Marktdaten zu langsam","Serverabruf "+fmt(v.reader)+" ms · Grenze 2.000 ms");
    if(h?.broken)add("warn","Messarchiv unvollständig",fmt(h.broken)+" Stundenarchive nicht lesbar");
    if(!d.venues?.length)add("warn","Platzdaten fehlen","Keine Volumenmeldungen der letzten sieben Tage verfügbar");
    return primary?[...primary,lines]:live?["ok","Aktuelle Prüfung unauffällig"]:["ready","Bereitschaft"];
  }
  function pulseMeter(p,age) {
    return meter("Lebenszeichen",age,180,"s",p?"Sammler · "+time(p.at):"Keine Meldung",1,!p||age>180?"hm-bad":"hm-green");
  }
  function deck(d) {
    const {pulse:p,probe:v,live,now}=d;
    const old=!v||now-v.at>(live?370:3900);
    const label=v?(old?"Veraltet · ":"")+time(v.at):"Keine Messung";
    const db=live?d.history.last:v;
    const n=v?.titles, match=v?.matched;
    const progress=n&&match!=null?match/n*100:0;
    return pulseMeter(p,p?.age)+
      meter("Datenbank",db?.db,100,"ms",live?"Messung · "+time(db?.at):"Probe · "+label,1,!db||now-db.at>(live?120:3900)?"hm-warn":"hm-cyan")+
      meter("Marktdaten",v?.reader,2000,"ms","Server · "+label,1000,old||v?.reader>2000?"hm-warn":"hm-cyan")+
      `<div class="hm-match"><h2>Kursabgleich</h2>
      <strong>${fmt(match)} <small>/ ${fmt(n)} Titel</small></strong>
      <div class="hm-track" style="--pct:${progress}%;--steps:${Math.max(n||1,10)}"><i></i></div>
      <span>${!v?"Noch kein Abgleich":old?"Letzter Stand veraltet":v.advanced?fmt(v.advanced)+" inzwischen neuer":n && match===n?"Anzeige und Speicher stimmen überein":v.reasons?.includes("missing")?"Kurs fehlt · "+time(v.at)+" Uhr":"Zuordnung prüfen"}</span></div>`;
  }
  function heat(v) {
    return v==null?"hm-na":v===0?"hm-clear":v===1?"hm-low":v<=4?"hm-mid":"hm-high";
  }
  function band(label,values) {
    return `<div class="hm-row"><span>${label}</span>${values.map(v=>`<i class="${heat(v)}" title="${label} · ${fmt(v)}">${v?fmt(v):""}</i>`).join("")}</div>`;
  }
  function bars(items,empty) {
    const peak=Math.max(0,...items.map(i=>i.n??0));
    return `<div class="hm-bars">${items.map(({label,desc,n,tone},i)=>
      `<button type="button" class="${tone}" data-index="${i}" aria-label="${esc(desc)}" title="${esc(desc)}">
        <span style="height:${n==null?0:peak?Math.max(3,95*n/peak):3}%"></span>
        <small>${label}</small></button>`).join("")}</div><span class="hm-scale">${empty}</span>`;
  }
  const value = (a,i,mode) => mode==="http"?a[i].http:mode==="interval"?(i?a[i].at-a[i-1].at:null):a[i].end-a[i].at;
  function tickDetail(a,i) {
    const r=a[i];
    return `<b>${time(r.at)}</b> · ${fmt(r.end-r.at)} s · ${r.http-r.bad}/${r.http} HTTP erfolgreich · ${r.titles} Titel · ${r.none} ohne Kurs · ${r.failed} Fehler`;
  }
  function ticks(a,mode) {
    if(!a.length)return '<p class="hm-empty">Kein Laufprotokoll verfügbar</p>';
    const unit=mode==="http"?"":" s";
    const items=a.map((r,i)=>{
      const n=value(a,i,mode);
      return {label:hhmm(r.at),desc:time(r.at)+" · "+fmt(n)+unit+" · "+r.bad+" HTTP-Fehler · "+r.failed+" Kursfehler",
        n,tone:r.bad||r.failed?"hm-bad":i===a.length-1?"hm-green":"hm-cyan"};
    });
    const peak=Math.max(...items.map(i=>i.n??-1));
    return `<div class="hm-chart" style="--cols:${a.length}">
      <div class="hm-plot"><span>${peak<0?"–":fmt(peak)+unit}</span>${bars(items,"0")}</div>
      ${band("HTTP-Fehler",a.map(r=>r.http?r.bad:null))}
      ${band("Kursfehler",a.map(r=>r.titles?r.failed:null))}
      </div>`;
  }
  function places(rows) {
    if(!rows?.length)return `<p class="hm-empty">${rows?"Keine Meldungen in den letzten sieben Tagen":"Handelsplätze derzeit nicht abrufbar"}</p>`;
    return `<table><thead><tr><th>Platz</th><th>Stand</th><th>Titel</th><th>Schluss bestätigt</th><th>Abstand P95</th></tr></thead>
      <tbody>${rows.map(r=>`<tr><th scope="row">${esc(r.name)}</th><td>${date(r.day).slice(0,6)}</td>
      <td>${r.total}</td><td><div class="hm-ratio"><div class="hm-track" style="--pct:${100*r.complete/r.total}%;--steps:${r.total}"><i></i></div>
      <b>${r.complete}</b></div></td><td>${elapsed(r.p95)}</td></tr>`).join("")}</tbody></table>
      <div class="hm-key"><span class="hm-green">Abschluss bestätigt</span><span class="hm-open">Meldung ohne Schlussbestätigung</span></div>`;
  }
  function hourDetail(h) {
    const gap=h.expected-h.seen;
    return `<b>${hhmm(h.at)} Uhr</b> · ${h.broken?"Archiv nicht lesbar":!h.expected?"Noch keine abgeschlossene Minute":
      `${h.seen} gemessen · ${gap} fehlend · ${h.seen-h.ok} auffällig · ${fmt(h.http)} HTTP-Fehler · ${fmt(h.ticks)} Kursfehler · ${h.reads} Serverabrufe`}`;
  }
  function timeline(h) {
    const items=h.hours.map(r=>({n:r.p95,label:time(r.at).slice(0,2),
      desc:hhmm(r.at)+" Uhr · "+r.seen+"/"+r.expected+" Messungen · P95 "+fmt(r.p95)+" ms",
      tone:r.p95>2000?"hm-warn":"hm-cyan"}));
    const max=Math.max(0,...items.map(i=>i.n??0));
    const stripes=h.hours.map(r=>{
      const pieces=(r.marks+".".repeat(60-r.expected)).match(/(.)\1*/g);
      return `<div>${pieces.map(s=>`<i class="hm-${({"+":"clear","!":"high","-":"gap",".":"future"})[s[0]]}" style="flex:${s.length}"></i>`).join("")}</div>`;
    }).join("");
    return `<div class="hm-chart hm-history" style="--cols:${items.length}">
      <div class="hm-row hm-minutes"><span>Minuten</span>${stripes}</div>
      <div class="hm-plot"><span>P95<br>${max?fmt(max)+" ms":"–"}</span>${bars(items,"0")}</div>
      ${band("HTTP-Fehler",h.hours.map(x=>x.http))}
      ${band("Kursfehler",h.hours.map(x=>x.ticks))}
      ${band("Sammler",h.hours.map(x=>x.pulse))}
      ${band("Volumen",h.hours.map(x=>x.volume))}
      ${band("Daten / API",h.hours.map(x=>x.data))}
      </div>
      <div class="hm-key"><span class="hm-green">Unauffällig</span><span class="hm-bad">Auffällig</span>
      <span class="hm-warn">Messlücke</span><span class="hm-muted">Ohne Wert</span>
      <em>${h.first?"Erster neuer Kurs bestätigt · "+time(h.first):"Noch kein neuer Kurs bestätigt"}</em></div>`;
  }
  function planned(start,runs) {
    const schedule=Array.from({length:24},(_,i)=>`<div><i></i><small>${String(i).padStart(2,"0")}</small></div>`).join("");
    return `<div class="hm-plan"><div><b>Messbeginn · ${date(start)} · 00:00 Uhr</b>
      <span>${runs?fmt(runs)+" Probeläufe · letzter Archivtest bestanden":"Archivtest ausstehend"}</span></div>
      <div class="hm-hours">${schedule}</div></div>`;
  }

  const pressLabels={ok:"Erreichbar",server:"Serverfehler",connection:"Verbindungsfehler",
    timeout:"Zeitüberschreitung",limited:"Gedrosselt",blocked:"Zugriff gesperrt",
    unsupported:"HEAD nicht unterstützt",redirect:"Weiterleitung",unexpected:"Ungewöhnliche Antwort"};
  const pressDate=at=>new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",
    day:"2-digit",month:"2-digit"}).format(at*1000)+" "+time(at);
  function novaReports(panel,info,now){
    if(!panel || info===undefined)return;
    let box=panel.parentElement.querySelector(".hm-nova");
    if(!box){
      box=document.createElement("section");
      box.className="hm-nova";
      panel.after(box);
    }
    const open=new Set([...box.querySelectorAll("details[open]")].map(el=>el.dataset.case));
    const entries=Object.entries(info?.cases||{}).flatMap(([id,rows])=>rows.map(c=>({...c,id})))
      .sort((a,b)=>b.at-a.at);
    const line=(parent,tag,text)=>{
      const child=document.createElement(tag);
      child.textContent=text;
      parent.append(child);
      return child;
    };
    const frag=document.createDocumentFragment();
    const head=line(frag,"strong","NOVA · Presseanalyse");
    const state=!info?.alive?"Prüfdienst ohne aktuelles Signal":entries.length?"":"Bereit für die nächste Auffälligkeit";
    if(state)line(head,"small",state);
    for(const c of entries){
      const detail=line(frag,"details","");
      detail.dataset.case=c.ref;
      detail.open=open.has(c.ref);
      const newest=c.checks.at(-1);
      const pending=c.checks.some(r=>["queued","running"].includes(r.state));
      const next=[0,5,15,60].find(n=>!c.checks.some(r=>r.minute===n));
      const status=!newest?"Prüfung ausstehend":pending?"Bericht ausstehend":
        c.test?"Testlauf":next===undefined?"Prüffenster beendet":
        now>c.at+60*next+60?"Nachprüfung ausstehend":"Nächste Prüfung "+time(c.at+60*next);
      line(detail,"summary",[companies[c.id],pressDate(c.at),c.test?"Wiederholung · Test":status,
        newest?.finding, "#"+c.ref.slice(-6).toUpperCase()].filter(Boolean).join(" · "));
      line(detail,"p",[pressLabels[c.kind],c.code?"HTTP "+c.code:"",fmt(c.ms)+" ms",
        c.back?"Wieder erreichbar um "+pressDate(c.back)+" · "+fmt(c.backMs)+" ms":"Rückkehr offen"].filter(Boolean).join(" · "));
      if(c.summary?.answer){
        const summary=line(detail,"article","");
        line(summary,"b","NOVA · Abschlussmeldung · "+pressDate(c.summary.time));
        line(summary,"p",c.summary.answer);
      }else if(c.summary?.state==="error")line(detail,"p","Abschlussmeldung nicht verfügbar");
      for(const check of [...c.checks].reverse()){
        const entry=line(detail,"article","");
        line(entry,"b",(c.test?"Test":check.minute?"+"+check.minute+" min":"Erstprüfung")+" · "+pressDate(check.time));
        line(entry,"p",check.answer || ({queued:"Wartet auf NOVA",running:"NOVA prüft …",
          error:"Keine verwertbare Antwort von NOVA",missed:"Prüfzeit verpasst"})[check.state]);
        if(check.status)line(entry,"div",[check.status,"Vergleichsseiten "+check.peers,
          "Sammler · "+check.pulse,check.finding].join(" · "));
        for(const href of check.links||[]){
          const link=line(entry,"a",href.split("/").filter(Boolean).at(-1).replaceAll("-"," "));
          link.href=href;
          link.target="_blank";
          link.rel="noopener noreferrer";
        }
      }
    }
    box.replaceChildren(frag);
  }

  function pressStatus(n,now) {
    if(!n)return ["","Keine Messung"];
    const paused=n.next>now, stale=now-Math.max(n.at,n.next)>75;
    const label=pressLabels[n.kind]||"Unbekannt";
    const state=stale?"Messung veraltet":paused?"Pause bis "+pressDate(n.next):
      n.count>=2?"Störung seit "+pressDate(n.since):n.count===1?"Einzelabweichung":label;
    const tone=stale||paused?"hm-warn":n.count>=2?"hm-bad":n.kind==="ok"?"hm-green":"hm-warn";
    return [tone,[state,time(n.at),state===label?"":label,n.code?"HTTP "+n.code:"",fmt(n.ms)+" ms"].filter(Boolean).join(" · ")];
  }

  function pressSignal(n,now,seen) {
    const [tone,label]=pressStatus(n,now);
    const rows=(n?.events||[]).filter(r=>Array.isArray(r)&&Number.isSafeInteger(r[0]));
    const fault=rows.findLast(r=>r[1]!=="ok");
    const at=fault?.[0]||0;
    const restored=rows.find(r=>r[0]>at&&r[1]==="ok")?.[0];
    const unknown=!n||now-Math.max(n.at,n.next)>75;
    const active=!unknown&&tone!=="hm-green";
    const unread=at>seen&&(active||(!unknown&&restored!=null&&now-restored<86400));
    const state=unknown?"unknown":active?"active":unread?"alert":"ok";
    const detail=fault ? "Letzte Abweichung · "+pressDate(at)+" · "+(pressLabels[fault[1]]||"Unbekannt")+
      (fault[2]?" · HTTP "+fault[2]:"") : "";
    const recovery=rows.findLast(r=>r[1]==="ok"&&r[0]<at)?.[0]||0;
    return {state,label,at,detail,unread,recovery,restored};
  }

  const companies={nel:"Nel",rhm:"Rheinmetall",ionq:"IonQ",drone:"DroneShield",max:"Max Power Mining"};
  const pressIds=Object.keys(companies);
  function signals(samples,now,read){
    return pressIds.map(id=>({id,...pressSignal(samples?.[id],now,read(id))}));
  }
  function aggregate(rows){
    return ["active","unknown","alert"].find(state=>rows.some(r=>r.state===state))||"ok";
  }
  function installPressIndicator(dot) {
    const badge=document.createElement("button"), dialog=document.createElement("dialog");
    badge.type="button";
    badge.className="nel-indicator";
    badge.setAttribute("aria-haspopup","dialog");
    dot.replaceWith(badge);
    dialog.className="nel-dialog";
    dialog.setAttribute("aria-labelledby","nel-title");
    dialog.innerHTML=`<form method="dialog"><button aria-label="Schließen">×</button></form>
      <h2 id="nel-title">Pressemonitor</h2>
      <div class="press-list"></div>
      <hr><button type="button" data-alerts></button>
      <p data-note role="status"></p><a href="gesundheitsmonitor.html">Zum Gesundheitsmonitor</a>`;
    document.body.append(dialog);
    const $=q=>dialog.querySelector(q);
    const memory={};
    function get(key){
      try{return Number(localStorage.getItem("m2.nel."+key))||0;}catch{return memory[key]||0;}
    }
    function set(key,value){
      memory[key]=value;
      try{localStorage.setItem("m2.nel."+key,String(value));}catch{}
    }
    const supported=window.isSecureContext && "Notification" in window;
    const enabled=()=>supported && Notification.permission==="granted" && get("enabled")===1;
    // Desktop permissions and deduplication stay local. Receipts follow the M2 account.
    const seen={};
    let readError="";
    function mergeSeen(values){
      for(const id of pressIds)if(Number.isSafeInteger(values?.[id]))seen[id]=Math.max(seen[id]||0,values[id]);
    }
    const key=(id,field)=>id==="nel"?field:id+"."+field;
    let samples=null,now=0,last=0,timer,busy=false;
    const open=()=>{if(!dialog.open)dialog.showModal();};
    const items={};
    for(const id of pressIds){
      const item=document.createElement("section");
      item.innerHTML='<strong></strong><div></div><small></small><button type="button" data-seen hidden>Als gelesen markieren</button>';
      item.querySelector("strong").textContent=companies[id];
      const button=item.querySelector("button");
      button.onclick=async()=>{
        const at=Number(item.dataset.at);
        button.disabled=true;
        try{
          const response=await fetch("api/health.php?press=1",{method:"POST",credentials:"same-origin",
            headers:{"Content-Type":"application/json","X-M2-Press":"1"},redirect:"error",cache:"no-store",
            body:JSON.stringify({id,at}),signal:AbortSignal.timeout(6000)});
          if(!response.ok)throw Error();
          const d=await response.json();
          if(d.status!=="ok"||!Number.isSafeInteger(d.seen?.[id])||d.seen[id]<at)throw Error();
          mergeSeen(d.seen);
          readError="";
        }catch{readError="Lesestatus konnte nicht gespeichert werden. Bitte erneut versuchen.";}
        finally{button.disabled=false;draw();}
      };
      $(".press-list").append(item);
      items[id]=item;
    }
    function draw(){
      const rows=signals(samples,now+Math.floor((performance.now()-last)/1000),id=>seen[id]||0);
      const state=aggregate(rows);
      badge.dataset.signal=state;
      badge.textContent=state==="alert"||state==="active"?"!":state==="unknown"?"?":"";
      const names=rows.filter(s=>s.state!=="ok").map(s=>companies[s.id]);
      const titles={active:"Aktuelle Abweichung",alert:"Behoben · ungelesen",unknown:"Messstand offen"};
      badge.title="Pressemonitor · "+(names.length?titles[state]+" · "+rows.filter(r=>r.state===state).map(r=>companies[r.id]).join(", "):"Alle fünf erreichbar");
      badge.setAttribute("aria-label",badge.title);
      for(const s of rows){
        const item=items[s.id];
        item.dataset.at=s.at;
        item.dataset.signal=s.state;
        item.querySelector("div").textContent=s.label;
        item.querySelector("small").textContent=s.unread?s.detail+(s.state==="alert"?" · Behoben seit "+pressDate(s.restored):""):"";
        item.querySelector("button").hidden=!s.unread;
      }
      const toggle=$("[data-alerts]");
      toggle.disabled=!supported||Notification.permission==="denied";
      toggle.textContent=enabled()?"PC-Meldungen ausschalten":"PC-Meldungen einschalten";
      $("[data-note]").textContent=readError?readError:!supported?"Desktopmeldungen sind hier nicht verfügbar.":
        toggle.disabled?"Bitte Benachrichtigungen in den Website-Einstellungen erlauben.":
        "Bei der ersten Abweichung, solange ein M2-Tab läuft. Im Hintergrund sind Verzögerungen möglich.";
      return rows;
    }
    function notify(s,sample){
      const field=key(s.id,"sent"), sent=get(field);
      const normal=get(key(s.id,"normal"));
      if(!enabled()||!s.unread||sent>=s.at||s.at<=get("since"))return;
      // A continuing fault is one incident, even as the event list rolls over.
      if(sent && s.recovery<=sent && !(normal>sent && normal<s.at))return;
      try{
        const msg=new Notification("M2 · "+companies[s.id]+" · Pressemonitor",{body:s.detail+
          (sample.kind==="ok"?" · Wieder erreichbar":""),tag:"m2-"+s.id});
        msg.onclick=()=>{window.focus();open();msg.close();};
        set(field,s.at);
      }catch{$("[data-note]").textContent="Desktopmeldung konnte nicht angezeigt werden.";}
    }
    async function refresh(){
      if(busy)return;
      clearTimeout(timer);
      busy=true;
      try{
        const response=await fetch("api/health.php?press=1",{credentials:"same-origin",cache:"no-store",
          redirect:"error",signal:AbortSignal.timeout(6000)});
        if(!response.ok)throw Error();
        const d=await response.json();
        if(d.status!=="ok"||!Number.isInteger(d.now))throw Error();
        mergeSeen(d.seen);
        if(!d.seen)readError="Lesestatus derzeit nicht verfügbar.";
        else if(readError==="Lesestatus derzeit nicht verfügbar.")readError="";
        samples=d.press;now=d.now;last=performance.now();
      }catch{samples=null;}
      busy=false;
      const rows=draw();
      for(const s of rows){
        const sample=samples?.[s.id];
        if(!sample)continue;
        const field=key(s.id,"normal");
        if(sample.kind==="ok" && sample.at>get(field))set(field,sample.at);
        if(!s.unread||!enabled())continue;
        if(navigator.locks)navigator.locks.request("m2.nel.notify",()=>notify(s,sample));
        else notify(s,sample);
      }
      timer=setTimeout(refresh,samples?((40-now%30)%30||30)*1000:30000);
    }
    badge.onclick=()=>{draw();open();};
    $("a").onclick=()=>dialog.close();
    $("[data-alerts]").onclick=async()=>{
      if(enabled())set("enabled",0);
      else {
        try{
          if(await Notification.requestPermission()==="granted"){
            set("since",now||Math.floor(Date.now()/1000));
            for(const id of pressIds)set(key(id,"sent"),0);
            set("enabled",1);
            const test=new Notification("M2 · Pressemonitor",{body:"PC-Meldungen sind aktiv.",tag:"m2-nel-test"});
            test.onclick=()=>{window.focus();open();test.close();};
          }
        }catch{set("enabled",0);draw();$("[data-note]").textContent="PC-Meldungen konnten nicht aktiviert werden.";return;}
      }
      draw();
    };
    window.addEventListener("storage",e=>{if(e.key?.startsWith("m2.nel."))draw();});
    document.addEventListener("visibilitychange",()=>{if(!document.hidden){draw();refresh();}});
    window.addEventListener("pageshow",e=>{if(e.persisted)refresh();});
    draw();refresh();
  }
  if(typeof document!=="undefined"){
    const dot=document.querySelector(".project-label .dot");
    if(dot)installPressIndicator(dot);
  }

  function mount(main) {
    const $=q=>main.querySelector(q);
    const scope=new AbortController(), options={signal:scope.signal};
    const panel=$("[data-panel]"), sync=$("[data-refresh]"), notice=$(".hm-notice"), led=$(".hm-status");
    const graph=$("[data-ticks]"),log=$("[data-timeline]"),picker=$(".hm-picker");
    const storage=window.MosaStorage?.mount($("[data-storage]"),options,$("[data-capacity]"));
    window.MosaHealthLayout?.mount(main,options);
    let last=null,shown=null,mode="duration",timer=null,busy=false,selection=null,archive=null;
    let pinned=null,focusHour=null,ageTimer;
    const setStatus=(color,label,details=[])=>{
      led.dataset.state=color;led.textContent=label;
      const list=$("[data-health-reasons]");
      if(!list)return;
      list.hidden=!details.length;
      list.dataset.state=color;
      list.replaceChildren(...details.map(text=>{
        const item=document.createElement("li");item.textContent=text;return item;
      }));
    };
    function selectPoint(root,index) {
      const hour=root===log;
      const a=hour?shown?.hours:last?.recent;
      if(!a?.[index])return;
      root.querySelectorAll("button[data-index]").forEach(b=>b.setAttribute("aria-pressed",String(+b.dataset.index===index)));
      $(hour?"[data-hour]":"[data-readout]").innerHTML=hour?hourDetail(a[index]):tickDetail(a,index);
    }
    function bindChart(root) {
      for(const type of ["click","pointerover","focusin","keydown"]){
        root.addEventListener(type,e=>{
          let b=e.target.closest("[data-index]");
          if(!b && type==="pointerover"){
            const cell=e.target.closest(".hm-row > :not(span)");
            if(cell)b=root.querySelectorAll("button")[Array.from(cell.parentElement.children).indexOf(cell)-1];
          }
          if(!b)return;
          if(type==="keydown"){
            if(e.key==="ArrowLeft")b.previousElementSibling?.focus();
            if(e.key==="ArrowRight")b.nextElementSibling?.focus();
            return;
          }
          const i=+b.dataset.index;
          if(type==="click"){
            if(root===graph)pinned=pinned===last.recent[i].at?null:last.recent[i].at;
            else focusHour=focusHour===i?null:i;
          }
          selectPoint(root,i);
        },options);
      }
      root.addEventListener("pointerleave",()=>restore(root),options);
    }
    function restore(root) {
      if(root===graph) {
        const a=last.recent;
        const i=a.findIndex(r=>r.at===pinned);
        selectPoint(root,i<0?a.length-1:i);
      }else if(shown)selectPoint(root,focusHour??Math.max(0,shown.hours.findLastIndex(r=>r.expected)));
    }
    function chart(root,html) {
      const index=root.contains(document.activeElement)?document.activeElement.dataset.index:null;
      root.innerHTML=html;
      if(index!=null)root.querySelectorAll("button")[+index]?.focus({preventScroll:true});
      else restore(root);
    }
    function renderLog(h) {
      shown=h;
      $("[data-hour]").textContent="";
      picker.hidden=!h;
      const count=$("[data-count]");
      if(!h){
        $("[data-period]").textContent="Geplant · Berliner Zeit";
        count.textContent="Jede Minute · 21 Tage Archiv";
        log.innerHTML=planned(last.start,last.probe?.runs);
        return;
      }
      $("[data-date]").textContent=date(h.day);
      $("[data-period]").textContent="Stunden · Berlin";
      $("[data-step='-1']").disabled=h.day<=last.min;
      $("[data-step='1']").disabled=$("[data-today]").disabled=h.day>=last.today;
      count.textContent=[fmt(h.seen)+" / "+fmt(h.expected)+" Minuten",fmt(h.expected-h.seen)+" fehlend",
        h.seen?percent(h.ok,h.seen)+" unauffällig":null,h.p95!=null?"P95 "+fmt(h.p95)+" ms":null,
        h.broken?h.broken+" Archivfehler":null].filter(Boolean).join("  ·  ");
      chart(log,timeline(h));
    }
    function renderTicks() {
      const a=last.recent;
      const http=sum(a,"http");
      const old=a.length && last.now-a.at(-1).end>180;
      $("[data-runs]").textContent=old?"Läufe veraltet":a.length+" Läufe"+(http?" · "+percent(http-sum(a,"bad"),http)+" HTTP erfolgreich":"");
      $("[data-readout]").textContent="";
      chart(graph,ticks(a,mode));
    }
    function show(d) {
      if(last && d.now<last.now)return;
      last=d;
      setStatus(...status(d));
      $("[data-clock]").textContent="Stand · "+date(d.today)+" · "+time(d.now)+" Berlin";
      $(".hm-deck").innerHTML=deck(d);
      const panelPress=$("[data-press]");
      if(panelPress && !panelPress.childElementCount){
        for(const id of pressIds){
          const card=document.createElement("article");
          card.dataset.company=id;
          card.innerHTML='<strong></strong><span></span><details hidden><summary>Verlauf</summary><ol></ol></details>';
          card.querySelector("strong").textContent=companies[id];
          panelPress.append(card);
        }
      }
      novaReports(panelPress,d.novaPress,d.now);
      const cards=Array.from(panelPress?.children||[],card=>{
        const sample=d.press?.[card.dataset.company];
        const rows=(sample?.events||[]).filter(r=>Array.isArray(r)&&Number.isSafeInteger(r[0])&&Math.abs(r[0])<1e11);
        card.querySelector("details").hidden=!rows.length;
        card.querySelector("ol").replaceChildren(...rows.reverse().map(([at,kind,code,ms])=>{
          const li=document.createElement("li");
          li.textContent=[pressDate(at),pressLabels[kind]||"Unbekannt",code?"HTTP "+code:"",fmt(ms)+" ms"].filter(Boolean).join(" · ");
          return li;
        }));
        return {sample,el:card.querySelector("span")};
      });
      function updatePress(now){
        for(const {sample,el} of cards){
          const [tone,label]=pressStatus(sample,now);
          if(el.textContent!==label){el.className=tone;el.textContent=label;}
        }
      }
      updatePress(d.now);
      // Advance the last known age with monotonic time only. No extra requests.
      clearInterval(ageTimer);
      const received=performance.now();
      if(!document.hidden)ageTimer=setInterval(()=>{
        updatePress(d.now+Math.floor((performance.now()-received)/1000));
        if(!d.pulse)return;
        const age=d.pulse.age+Math.floor((performance.now()-received)/1000);
        $(".hm-meter").outerHTML=pulseMeter(d.pulse,age);
        if(age>180 && notice.hidden)setStatus(...status({...d,now:d.now+age-d.pulse.age,pulse:{...d.pulse,age}}));
      },1000);
      renderTicks();
      $("[data-venues]").innerHTML=places(d.venues);
      storage?.update(d.storage,d.today,d.capacity);
      if(!selection || selection<d.min || selection===d.today){
        selection=null;
        renderLog(d.history);
      }
      panel.hidden=false;
      notice.hidden=true;
    }
    async function read(day,signal) {
      const response=await fetch("api/health.php"+(day?"?day="+encodeURIComponent(day):""),
        {credentials:"same-origin",cache:"no-store",signal,redirect:"error"});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(data.status!=="ok" || !Number.isInteger(data.now) || (day && data.history?.day!==day))throw Error();
      return data;
    }
    async function browse(day) {
      archive?.abort();archive=null;
      if(day===last.today){
        selection=null;focusHour=null;renderLog(last.history);return;
      }
      if(day<last.min||day>last.today)return;
      const op=archive=new AbortController(),timeout=setTimeout(()=>op.abort(),5000);
      try{
        const data=await read(day,op.signal);
        if(archive!==op || scope.signal.aborted || day<last.min)return;
        selection=day;focusHour=null;renderLog(data.history);
      }catch{
        if(archive===op && !scope.signal.aborted)$("[data-hour]").textContent="Abruf für "+date(day)+" fehlgeschlagen. Vorige Ansicht bleibt erhalten.";
      }finally{clearTimeout(timeout);}
    }
    function schedule() {
      clearTimeout(timer);
      if(scope.signal.aborted||document.hidden)return;
      const period=last?.press?30:60;
      const offset=last?.press?9:36;
      const delay=last && notice.hidden ? (period+offset-last.now%period)%period||period : 30;
      timer=setTimeout(refresh,delay*1000);
    }
    let pending;
    async function refresh() {
      if(busy||scope.signal.aborted)return;
      busy=true;sync.disabled=true;clearTimeout(timer);
      const op=pending=new AbortController(),timeout=setTimeout(()=>op.abort(),5000);
      try{
        const d=await read(null,op.signal);
        if(!scope.signal.aborted)show(d);
      }catch{
        if(scope.signal.aborted)return;
        setStatus("bad","Abruf fehlgeschlagen");
        notice.textContent=(last?"Letzter Stand von "+time(last.now)+" Uhr. ":"Keine Messwerte verfügbar. ")+"M2 versucht es in 30 Sekunden erneut.";
        notice.hidden=false;
      }finally{
        clearTimeout(timeout);busy=false;sync.disabled=false;schedule();
      }
    }
    bindChart(graph);bindChart(log);
    sync.addEventListener("click",refresh,options);
    graph.closest("section").querySelector(".hm-switch").addEventListener("click",e=>{
      const b=e.target.closest("[data-mode]");
      if(!b || !last)return;
      mode=b.dataset.mode;
      main.querySelectorAll("[data-mode]").forEach(el=>el.setAttribute("aria-pressed",String(el===b)));
      renderTicks();
    },options);
    picker.addEventListener("click",e=>{
      const b=e.target.closest("button");
      if(!b||!shown)return;
      const day=new Date(shown.day+"T12:00:00Z");
      day.setUTCDate(day.getUTCDate()+Number(b.dataset.step||0));
      browse(b.hasAttribute("data-today")?last.today:day.toISOString().slice(0,10));
    },options);
    document.addEventListener("visibilitychange",()=>{if(document.hidden){clearTimeout(timer);clearInterval(ageTimer);}else refresh();},options);
    window.addEventListener("pageshow",e=>{if(e.persisted)refresh();},options);
    return {ready:refresh(),dispose(){scope.abort();pending?.abort();archive?.abort();clearTimeout(timer);clearInterval(ageTimer);}};
  }
  window.MosaHealth={mount};
}());
