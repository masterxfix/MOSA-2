(function(){
  "use strict";
  const GB=1e9;
  const levels=[70,85,95];
  const states=["","Beobachten","Warnung","Kritisch","Erschöpft"];
  function gauge(used,limit){
    const percent=used*100/limit;
    return {used,limit,percent,free:Math.max(0,limit-used),level:[...levels,100].filter(n=>percent>=n).length};
  }
  // Hosting totals already include M2. Only add the difference since the linked reading.
  function model(r,liveBytes,delta,span){
    const sources=[["Plesk",r.pleskGB],["oneHome",r.oneHomeGB]];
    const baseline=r.m2Bytes/GB;
    const valid=Number.isSafeInteger(liveBytes) && liveBytes>0 && !r.fallback;
    const extra=valid?(liveBytes-r.m2Bytes)/GB:null;
    const daily=valid && Number.isFinite(delta)?delta/GB/span:null;
    const rows=sources.map(([name,used])=>{
      const actual=gauge(used,r.limitGB);
      const adjusted=valid && used>=baseline?gauge(used+extra,r.limitGB):null;
      const days=!adjusted?null:adjusted.free===0?0:daily>0?adjusted.free/daily:null;
      return {name,actual,adjusted,days};
    });
    return {rows,extra,daily,baseline,db:gauge(r.databases,r.slots),canModel:rows.every(r=>r.adjusted)};
  }
  function mount(el,options,{de,dayDE,shift,trend,bytes}){
    if(!el)return;
    const $=q=>el.querySelector(q);
    const body=$("[data-capacity-body]"), stamp=$("[data-capacity-date]"), note=$("[data-capacity-source]");
    const buttons=[...el.querySelectorAll("[data-estimate]")];
    const gb=n=>de(n,2)+" GB";
    const pct=n=>(n>0 && n<.01?"<0,01":de(n,2))+" %";
    const label=(g,f)=>g.level?states[g.level]:f;
    const meter=g=>`<div class="hc-meter" aria-hidden="true"><div><i style="width:${Math.min(g.percent,100)}%"></i></div>${
      levels.map(n=>`<b style="left:${n}%"></b>`).join("")}</div>`;
    function duration(days){
      if(days===null)return "–";
      if(days===0)return "Erschöpft";
      if(days<1)return "< 1 Tag";
      if(days<30.44)return Math.floor(days)+(days<2?" Tag":" Tage");
      if(days>3652.5)return "> 120 Monate";
      const n=Math.floor(days/30.4375);
      return n+(n===1?" Monat":" Monate");
    }
    function disk(r,m,showModel) {
      const part=showModel?m.baseline+m.extra:m.baseline;
      const rows=m.rows.map(row=>{
        const g=showModel?row.adjusted:row.actual;
        const share=g.used>=part && g.used>0?"≈ "+pct(part*100/g.used):"–";
        const warning=label(g,pct(g.percent));
        return `<div class="hc-row" data-level="${g.level}">
          <div class="hc-label"><b>${row.name}</b> <span>${warning}</span></div>
          ${meter(g)}
          <b>${gb(g.used)}</b><span>${share}</span><b>${gb(g.free)}</b></div>`;
      }).join("");
      return `<section class="hc-disk">
        <h3>Speicherplatz · Maximum</h3>
        <div class="hc-row hc-titles"><strong>${gb(r.limitGB)}</strong><span>Belegt</span><span>M2-Anteil</span><span>Frei</span></div>
        ${rows}
        <div class="hc-thresholds">${levels.map(n=>`<span>${n} %</span>`).join("")}</div>
      </section>`;
    }
    function slots(g){
      return `<section class="hc-db" data-level="${g.level}">
        <h3>Datenbanken <small>${label(g,pct(g.percent))}</small></h3>
        <strong>${de(g.used)} <small>von ${de(g.limit)}</small></strong>
        <div class="hc-slots" aria-hidden="true">${Array.from({length:Math.min(g.limit,50)},(_,i)=>
          `<i class="${i/Math.min(g.limit,50)<g.percent/100?"is-used":""}"></i>`).join("")}</div>
        <div class="hs-line"><span>Freie Plätze</span><b>${de(g.free)}</b></div></section>`;
    }
    function projection(r,m,t,span,live,why){
      const alert=m.rows.some(x=>x.adjusted && x.adjusted.level>x.actual.level);
      const msg=why || (!m.canModel?"Verbrauch prüfen":t.delta===null?
        "Frühestens "+dayDE(t.earliest)+" · 23:59 Uhr":m.daily<=0?"Kein Nettozuwachs":"Nur M2 wächst · übrige Nutzung konstant");
      return `<section class="hc-future">
        <h3>Restlaufzeit <small>Modell · ${span} Tage</small></h3>
        <div class="hc-live"><span>M2-Anteil am Limit</span><b>${live===null?"–":"≈ "+pct(live/GB*100/r.limitGB)}</b></div>
        ${m.rows.map(row=>`<div class="hs-line" data-level="${row.adjusted?.level||0}"><span>${row.name}</span>
          <b>${row.adjusted?.level?states[row.adjusted.level]+(row.days?" · "+duration(row.days):""):duration(row.days)}</b></div>`).join("")}
        <div class="hs-foot${alert?" hm-warn":""}">${alert?"Modell erreicht Warnschwelle":msg}</div>
      </section>`;
    }
    let estimate=false,last=null;
    function paint(r,report,today,span){
      buttons.forEach(b=>b.disabled=true);
      if(!r){
        stamp.textContent="";note.textContent="";
        body.innerHTML='<p class="hm-empty">Paketwerte nicht verfügbar</p>';
        return;
      }
      const why=r.fallback?"Neue Ablesung prüfen":!report?.current?"M2-Messung fehlt":report.stale?"M2-Messung veraltet":
        report.current.day<r.day?"Neuere M2-Messung nötig":bytes(report.current,"all")===null?"Archivwert fehlt":"";
      const live=why?null:bytes(report.current,"all");
      const t=live===null?null:trend(report,today,"all",span);
      const m=model(r,live,t?.delta,span);
      const old=r.day<shift(today,-7);
      const showModel=estimate && m.canModel;
      buttons.forEach(b=>{
        b.disabled=b.dataset.estimate==="1" && !m.canModel;
        b.setAttribute("aria-pressed",String((b.dataset.estimate==="1")===showModel));
      });
      stamp.textContent="WEB M 3.0 · manuell abgelesen "+dayDE(r.day);
      stamp.classList.toggle("hm-warn",old||!!r.fallback);
      note.textContent=[r.fallback?"Ersatzstand":old?"Ablesung älter als 7 Tage":"",
        showModel?"Schätzung · nur M2 verändert":r.pleskGB!==r.oneHomeGB?"Verbrauch weicht je Quelle ab":"Beide Quellen stimmen überein"].filter(Boolean).join(" · ");
      note.classList.toggle("hm-warn",r.pleskGB!==r.oneHomeGB||old||!!r.fallback);
      body.innerHTML=disk(r,m,showModel)+slots(m.db)+projection(r,m,t,span,live,why);
    }
    function update(...args){
      last=args;
      try{paint(...args);}catch{paint(null);}
    }
    buttons.forEach(b=>b.addEventListener("click",()=>{
      estimate=b.dataset.estimate==="1";
      if(last)update(...last);
    },options));
    return {update};
  }
  if(typeof module!=="undefined")module.exports={model,gauge};
  else window.MosaCapacity={mount};
}());
