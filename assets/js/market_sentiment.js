(function () {
  "use strict";
  const numbers = new Intl.NumberFormat("de-DE", {maximumFractionDigits: 1});
  const berlin = {timeZone: "Europe/Berlin"};
  const dayKey = new Intl.DateTimeFormat("sv-SE", berlin);
  const dateLabel = new Intl.DateTimeFormat("de-DE", {...berlin, day:"2-digit", month:"2-digit", year:"2-digit"});
  const clockLabel = new Intl.DateTimeFormat("de-DE", {...berlin, hour:"2-digit", minute:"2-digit"});
  const states = {
    loading: ["↻", "Index wird geladen"],
    current: ["✓", "Index ist aktuell"],
    stale: ["◷", "Letzter verfügbarer Index ist veraltet"],
    fetch_failed: ["!", "Letzter Abruf fehlgeschlagen"],
    unavailable: ["–", "Kein Index verfügbar"]
  };

  const {configs,combined,model,scale,markers,position,date,decimal,localStamp}=window.MosaIndicators;
  const periodsText={day:"1 Tag",five:"5 Tage",week:"1 Woche",all:"Ges."};
  const text=(tag,content)=>{
    const node=document.createElement(tag);
    node.textContent=content;
    return node;
  };
  const percent=change=>decimal(change*100,2,true)+" %";

  function mountIndex(root, config, shared) {
    const fragment=root.querySelector("[data-indicator-template]").content.cloneNode(true);
    const panel=fragment.querySelector("[data-sentiment]");
    const chart=fragment.querySelector("[data-indicator-chart]");
    const focus=root.querySelector("[data-market-focus]");
    const title=panel.querySelector("[data-sentiment-toggle]");
    const status=panel.querySelector("[data-sentiment-status]");
    const value=panel.querySelector("[data-sentiment-value]");
    const meter=panel.querySelector("[data-sentiment-meter]");
    const marker=meter.querySelector("i");
    const prior=meter.querySelector("b");
    const foot=panel.querySelector(".indicator-foot");
    const trigger=panel.querySelector(".indicator-info");
    const detail=panel.querySelector(".indicator-detail");
    const link=panel.querySelector("a");
    const controller=new AbortController();
    const listeners={signal:controller.signal};
    panel.dataset.sentiment=config.id;
    panel.toggleAttribute("data-hide-with-instrument",Boolean(config.hideWithInstrument));
    panel.setAttribute("aria-label",config.name);
    chart.id=config.chartId;
    chart.querySelector(".eyebrow").textContent=config.caption;
    chart.querySelector("h1").textContent=title.textContent=config.name;
    title.setAttribute("aria-controls",chart.id);
    title.title="Kursverlauf ein- oder ausblenden";
    link.href=config.url;
    link.setAttribute("aria-label","Datenquelle für "+config.name+" öffnen");
    detail.id=config.chartId+"-details";
    detail.setAttribute("aria-label",config.name+" · Kennzahlen und Einordnung");
    trigger.setAttribute("aria-controls",detail.id);
    const body=chart.querySelector("[data-sentiment-chart-body]");
    const periods=config.periods.map((key,i)=>{
      const button=text("button",periodsText[key]);
      button.type="button";
      button.dataset.sentimentPeriod=key;
      button.setAttribute("aria-pressed",String(i===0));
      chart.querySelector(".sentiment-periods").append(button);
      return button;
    });
    const series=config.sessionChart ? window.MosaSessionChart.mount(chart,body,config) : null;
    const ranges=scale(config);
    meter.style.gridTemplateColumns=ranges.map(b=>(b.to-b.from)+"fr").join(" ");
    const bands=ranges.map(b=>{
      const band=text("span","");
      band.dataset.sentimentBand=b.label;
      band.style.setProperty("--band-color",b.color);
      meter.insertBefore(band,marker);
      return band;
    });
    const ticks=panel.querySelector(".sentiment-scale");
    ticks.toggleAttribute("data-captioned",config.ticks.length===3 &&
      config.ticks.every(([n],i)=>position(config,n)===i*50));
    for(const [n,label] of config.ticks) {
      const tick=text("span",label);
      tick.style.left=position(config,n)+"%";
      ticks.append(tick);
    }
    focus.before(chart);
    root.querySelector("[data-indicator-list]").append(panel);
    let period=config.periods[0],history=null,historyFailed=false,pending=false,last=null;
    let displayedScore="",hideTimer=null,pinned=false;
    const fmt=n=>decimal(n,config.digits)+(config.unit?" "+config.unit:"");

    function paintChart() {
      if(series) return series.draw(period,history,last,historyFailed);
      body.replaceChildren();
      const days = new Map();
      for (const [time, score] of history ?? []) {
        const key = dayKey.format(time * 1000);
        if (!days.has(key)) days.set(key, []);
        days.get(key).push([time, score]);
      }
      let dates = [...days.keys()];
      if (period === "day") dates = dates.slice(-1);
      if (period === "five") dates = dates.slice(-5);
      if (period === "week" && dates.length) {
        const monday = new Date(dates.at(-1) + "T12:00:00Z");
        monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
        dates = Array.from({length:5}, (_, i) => new Date(+monday + i * 86400000).toISOString().slice(0, 10));
      }
      const points = dates.flatMap(date => days.get(date) ?? []);
      if (!points.length) {
        const message = document.createElement("p");
        message.className = "focus-note";
        message.textContent = historyFailed ? "Indexverlauf konnte nicht geladen werden." :
          history ? "Für diesen Zeitraum liegen keine gespeicherten Indexwerte vor." : "Indexverlauf wird geladen …";
        body.append(message);
        return;
      }
      const graph = document.createElement("div");
      graph.className = "focus-chart";
      const svgElement = (name, attributes) => {
        const element = document.createElementNS("http://www.w3.org/2000/svg", name);
        for (const [key, val] of Object.entries(attributes)) element.setAttribute(key, val);
        return element;
      };
      const scores = points.map(([, score]) => score);
      const low = config.autoRange ? Math.max(config.min, Math.floor(Math.min(...scores)) - 1) : config.min;
      const high = config.autoRange ? Math.ceil(Math.max(...scores)) + 1 : config.max;
      const svg = svgElement("svg", {viewBox:"0 0 640 100", preserveAspectRatio:"none", role:"img",
        "aria-label":config.name+" · "+config.caption});
      const y = score => 10 + (high - score) * 80 / (high - low);
      const levels = document.createElement("div");
      levels.className = "focus-price-axis";
      for (let index = 0; index <= 4; index++) {
        const score = high - index * (high - low) / 4;
        svg.append(svgElement("line", {x1:0, x2:640, y1:y(score), y2:y(score), "vector-effect":"non-scaling-stroke"}));
        const level = document.createElement("span");
        level.textContent = numbers.format(score);
        levels.append(level);
      }
      const start = points[0][0], end = points.at(-1)[0];
      const x = t => period === "week"
        ? (dates.indexOf(dayKey.format(t * 1000)) + .5) * 128
        : start === end ? 320 : 640 * (t - start) / (end - start);
      const plotted = period === "week" ? dates.flatMap(date => days.has(date) ? [days.get(date).at(-1)] : []) : points;
      svg.append(svgElement("path", {d:plotted.map(([t,s],i) => (i ? "L" : "M") + x(t) + " " + y(s)).join(" "),
        "vector-effect":"non-scaling-stroke"}));
      if (plotted.length === 1 || period === "week") {
        for (const [t,s] of plotted) svg.append(svgElement("circle",{cx:x(t), cy:y(s), r:2.5, fill:"currentColor"}));
      }
      const axis = document.createElement("div");
      axis.className = "focus-axis";
      const tickCount = start === end && period !== "week" ? 1 : 5;
      for (let i=0; i<tickCount; i++) {
        const tick = document.createElement("span");
        const at = (start + (end - start) * i / 4) * 1000;
        tick.textContent = period === "week"
          ? i === 0 ? "Montag" : i === 4 ? "Freitag" : dateLabel.format(new Date(dates[i] + "T12:00:00Z"))
          : (config.intraday && dates.length === 1 ? clockLabel : dateLabel).format(at);
        tick.style.left = (period === "week" ? 10 + i * 20 : tickCount === 1 ? 50 : i * 25) + "%";
        if (period === "week" || tickCount === 1) tick.style.transform = "translateX(-50%)";
        axis.append(tick);
      }
      graph.append(svg, levels, axis);
      body.append(graph);
    }

    function setChart(open) {
      chart.hidden=!open;
      focus.hidden=[...root.querySelectorAll("[data-indicator-chart]")].some(view=>!view.hidden);
      title.setAttribute("aria-expanded",String(open));
      if(open){
        paintChart();
        if(!history || historyFailed) void refresh();
      }
    }
    title.addEventListener("click",()=>setChart(chart.hidden),listeners);
    root.addEventListener("click",event=>{
      const clicked=event.target.closest("[data-trend-balance], tr[data-detail-isin], [data-depot-contributions], [data-sentiment-toggle]");
      if(!chart.hidden && clicked && clicked!==title)setChart(false);
    },listeners);
    for(const button of periods)button.addEventListener("click",()=>{
      period=button.dataset.sentimentPeriod;
      for(const item of periods)item.setAttribute("aria-pressed",String(item===button));
      paintChart();
    },listeners);

    function showStatus(state) {
      const [symbol, description] = states[state];
      status.textContent = symbol;
      status.title = description;
      status.setAttribute("aria-label", description);
      status.dataset.state = state;
    }

    function placeMarkers() {
      if(!last)return;
      const {x,prior:old,overlap}=markers(config,last.value,last.previous?.value,meter.clientWidth);
      marker.style.left=x+"%";
      marker.hidden=false;
      prior.hidden=old===null;
      if(old!==null)prior.style.left=old+"%";
      meter.toggleAttribute("data-overlap",overlap);
    }
    const observer=new ResizeObserver(placeMarkers);
    observer.observe(meter);

    function display(readFailed) {
      const state=readFailed?"fetch_failed":last?.status??"unavailable";
      showStatus(state);
      shared.values.set(config.id,last && {...last,status:state});
      bands.forEach((b,i)=>b.toggleAttribute("data-active",last?.band===i));
      foot.hidden=!config.stamp && !config.comparison;
      foot.firstElementChild.textContent=config.stamp ?
        (last?config.stamp+" · "+date(last.key):"Schlussstand nicht verfügbar"):"";
      const prev=foot.lastElementChild;
      prev.hidden=!config.comparison || !last;
      prev.textContent=last?.previous?config.comparison+" "+fmt(last.previous.value):"Vortag fehlt";
      prev.toggleAttribute("data-present",!!last?.previous);
      let label="—";
      if(!last) {
        marker.hidden=prior.hidden=true;
        value.textContent=label;
        displayedScore="";
      } else {
        const rating=ranges[last.band];
        const formatted=decimal(last.value,config.digits);
        const change=Number.isFinite(last.change)?" · "+percent(last.change):"";
        const unit=config.unit?" "+config.unit:"";
        label=(config.labelFirst?rating.label+" · ":"")+formatted+unit+
          (config.labelFirst?"":" · "+rating.label)+change;
        if(value.textContent!==label) {
          value.replaceChildren();
          const name=text("span",rating.label);
          if(config.tint) {
            name.className="indicator-rating";
            name.style.setProperty("--band-color",rating.color);
          }
          if(config.labelFirst)value.append(name," · ");
          if(config.rolling && window.MosaRollingNumber)
            window.MosaRollingNumber.number(value,formatted,displayedScore);
          else value.append(formatted);
          value.append(unit);
          if(!config.labelFirst)value.append(" · ",name);
          if(change)value.append(change);
          displayedScore=formatted;
        }
        placeMarkers();
      }
      trigger.setAttribute("aria-label",config.name+" · "+label+" · "+states[state][1]+
        (last?.previous?" · "+prev.textContent:"")+" · Kennzahlen und Einordnung");
      shared.update?.();
    }

    function describe() {
      detail.replaceChildren(text("strong",config.name+" · "+states[status.dataset.state][1]));
      if(last) {
        const rows=[[config.name,fmt(last.value)],["Bewertung",ranges[last.band].label]];
        if(config.comparison) {
          const prev=last.previous;
          rows.push([prev?.key?"Vortag · "+date(prev.key):"Vorheriger Handelstag",prev?fmt(prev.value):"Fehlt"]);
          rows.push(["Veränderung",prev?decimal(last.value-prev.value,config.digits,true)+" "+config.unit+
            (last.change===null?"":" · "+percent(last.change)):"Kein Vergleich"]);
        }
        rows.push(...(config.extra?.(last)??[]));
        const list=document.createElement("dl");
        for(const [key,val] of rows)list.append(text("dt",key),text("dd",val));
        detail.append(list);
        if(config.note)detail.append(text("small",config.note));
      }
      if(combined.inputs.includes(config.id)) {
        const pair=combined.inputs.map(id=>shared.values.get(id));
        detail.append(text("strong",combined.name),text("p",combined.evaluate(...pair)));
        for(const c of configs.filter(c=>combined.inputs.includes(c.id))) {
          const data=shared.values.get(c.id);
          const stamp=data ? c.stamp?c.stamp+" · "+date(data.key):localStamp.format(data.time)+" Uhr (Berlin)" : "Stand fehlt";
          detail.append(text("small",c.source+" · "+stamp+(data && data.status!=="current"?" · "+states[data.status][1]:"")));
        }
      } else if(last)detail.append(text("small",config.source+" · "+localStamp.format(last.time)+" (Berlin)"));
    }
    function positionDetail() {
      if(detail.hidden)return;
      if(!trigger.getClientRects().length){hide();return;}
      const rect=trigger.getBoundingClientRect();
      const w=detail.offsetWidth,h=detail.offsetHeight;
      const clamp=(n,max)=>Math.max(10,Math.min(n,max-10));
      const width=document.documentElement.clientWidth;
      const beside=rect.left>w+20 || width-rect.right>w+20;
      const left=beside?(rect.left>w+20?rect.left-w-10:rect.right+10):rect.left;
      const top=beside ? rect.top+(rect.height-h)/2 :
        rect.top>=h+12?rect.top-h-8:rect.bottom+8;
      detail.style.left=clamp(left,width-w)+"px";
      detail.style.top=clamp(top,innerHeight-h)+"px";
    }
    function hide() {
      clearTimeout(hideTimer);
      pinned=false;
      detail.hidden=true;
      trigger.setAttribute("aria-expanded","false");
      if(shared.open===hide)shared.open=shared.update=null;
    }
    function show() {
      clearTimeout(hideTimer);
      if(!detail.hidden)return;
      shared.open?.();
      shared.open=hide;
      detail.hidden=false;
      trigger.setAttribute("aria-expanded","true");
      shared.update=()=>{describe();positionDetail();};
      shared.update();
    }
    function leave() {
      if(!pinned)hideTimer=setTimeout(hide,180);
    }
    for(const area of [trigger,value]){
      area.addEventListener("pointerenter",e=>{if(e.pointerType==="mouse")show();},listeners);
      area.addEventListener("pointerleave",leave,listeners);
    }
    detail.addEventListener("pointerenter",()=>clearTimeout(hideTimer),listeners);
    detail.addEventListener("pointerleave",leave,listeners);
    trigger.addEventListener("focus",()=>{if(trigger.matches(":focus-visible"))show();},listeners);
    trigger.addEventListener("click",()=>{
      if(pinned)hide();
      else {show();pinned=true;}
    },listeners);
    panel.addEventListener("focusout",e=>{
      if(!trigger.contains(e.relatedTarget) && !detail.contains(e.relatedTarget))hide();
    },listeners);
    document.addEventListener("pointerdown",e=>{
      if(!detail.hidden && !trigger.contains(e.target) && !detail.contains(e.target))hide();
    },listeners);
    document.addEventListener("keydown",e=>{
      if(e.key==="Escape" && !detail.hidden) {
        if(detail.contains(document.activeElement))trigger.focus({preventScroll:true});
        hide();
      }
    },listeners);
    window.addEventListener("resize",positionDetail,listeners);
    window.addEventListener("scroll",positionDetail,{...listeners,passive:true});

    let readAt=-Infinity;
    async function refresh() {
      if(pending || controller.signal.aborted)return;
      pending=true;
      // Use the same response for statistics and the chart. Opening it makes no second read.
      const withHistory=Boolean(config.stats) || !chart.hidden;
      if(!last)showStatus("loading");
      try {
        const response=await fetch(config.endpoint+(withHistory?"?history=1":""),{
          credentials:"same-origin",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(4000)])
        });
        if(!response.ok)throw Error("Index read failed");
        const data=await response.json();
        if(controller.signal.aborted)return;
        const next=model(config,data);
        if(withHistory) {
          series?.update(data);
          history=next?.history??[];
          historyFailed=false;
        } else if(next?.time!==last?.time || next?.value!==last?.value) history=null;
        last=next;
        readAt=performance.now();
        display(false);
        if(!chart.hidden)paintChart();
      } catch {
        if(!controller.signal.aborted){
          display(true);
          if(withHistory)historyFailed=true;
          if(!chart.hidden)paintChart();
        }
      } finally {
        pending=false;
        if(!withHistory && !chart.hidden && !controller.signal.aborted)void refresh();
      }
    }
    const whenVisible=()=>{if(!document.hidden)void refresh();};
    const timer=setInterval(whenVisible,300000);
    document.addEventListener("visibilitychange",()=>{
      if(performance.now()-readAt>=300000)whenVisible();
    },listeners);
    const ready=refresh();
    if(series && window.location.hash==="#"+chart.id) setChart(true);
    return {ready,dispose(){hide();observer.disconnect();clearInterval(timer);controller.abort();}};
  }
  function mount(root) {
    if(!root.querySelector("[data-indicator-template]"))return {dispose(){}};
    const shared={values:new Map()};
    const indexes=configs.map(config=>mountIndex(root,config,shared));
    return {
      ready:Promise.all(indexes.map(index=>index.ready)),
      dispose(){for(const index of indexes)index.dispose();}
    };
  }
  window.MosaMarketSentiment={mount};
}());
