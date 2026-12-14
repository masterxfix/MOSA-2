// Market sessions use exchange dates. Noon timestamps in the daily CSV are date keys only.
(function (m) {
  "use strict";
  const ny = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/New_York"});
  const clock = new Intl.DateTimeFormat("de-DE", {timeZone:"America/New_York",hour:"2-digit",minute:"2-digit"});
  const iso = seconds => new Date(seconds*1000).toISOString().slice(0,10);
  const full = key => key.slice(8)+"."+key.slice(5,7)+"."+key.slice(0,4);
  const exchangeTime = seconds => clock.format(seconds*1000);
  const berlinClock = new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
  const berlinDay = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Berlin"});
  const displayTime = seconds => berlinClock.format(seconds*1000);
  const displayDate = seconds => full(berlinDay.format(seconds*1000));
  const displayStamp = seconds => displayDate(seconds)+" · "+displayTime(seconds)+" Uhr (Berlin)";
  const endTime = key => m.earlyClose(key) ? "13:15" : "16:15";
  const sampled=series=>series?.source==="Feargreedflow";
  function sessionSeries(raw, now) {
    const {key,points,fetched}=raw??{};
    if(!/^\d{4}-\d\d-\d\d$/.test(key) || !Number.isFinite(Date.parse(key)) || !m.session(key)
      || !Number.isInteger(fetched) || fetched>now/1000 || !Array.isArray(points) || !points.length || points.length>406) return null;
    let last=0;
    for(const pair of points) {
      if(!Array.isArray(pair) || pair.length!==2) return null;
      const [t,v]=pair;
      if(!Number.isInteger(t) || t<=last || (!sampled(raw) && t%60) || t>fetched || !Number.isFinite(v) || v<=0 ||
        ny.format(t*1000)!==key || exchangeTime(t)<"09:30" || exchangeTime(t)>endTime(key)) return null;
      last=t;
    }
    return raw;
  }

  function view(period,history,raw,now=Date.now()) {
    const day=period==="day", today=ny.format(now);
    // Bound short closing-price views. A stale minute feed can refer to an older session.
    const rows=day || period==="all" ? history??[] : (history??[]).slice(-32);
    const daily=rows.filter(([t,v])=>v>0 && m.session(iso(t)));
    const recent=daily.at(-1), latest=recent && iso(recent[0]);
    const series=day && sessionSeries(raw,now);
    const key=series ? series.key : latest;
    if(!key) return null;
    const prior=m.preceding(key);
    const previous=daily.findLast(([t])=>iso(t)===prior)?.[1];
    const close=daily.findLast(([t])=>iso(t)===key)?.[1];
    let points=daily;
    let monday;
    if(day) points=series ? series.points : [];
    if(period==="five") points=daily.slice(-5);
    if(period==="week") {
      monday=Date.parse(key)/1000-(new Date(key).getUTCDay()-1)*86400;
      points=daily.filter(([t])=>t>=monday);
    }
    const warnings=[];
    const expected=m.session(today) && clock.format(now)>="09:30" ? today : m.preceding(today);
    if(day && !series) warnings.push("Keine Minutenwerte verfügbar. Angezeigt wird der letzte US-Schluss.");
    if(day && series) {
      if(key<expected || key<latest) warnings.push("Letzte verfügbare Sitzung · neuere Minutenwerte fehlen.");
      const last=points.at(-1)[0];
      if(sampled(series)){
        const age=Math.floor((now-last*1000)/60000);
        warnings.push("Zeitversetzte Messpunkte · letzter Quellenstand vor "+age+" Min.");
        if(points.some(([t],i)=>i && t-points[i-1][0]>snapshotGap))warnings.push("Lücken zwischen den Messpunkten.");
      } else if(exchangeTime(last)<endTime(key) && now-last*1000>1200000) warnings.push("Minutenstand veraltet.");
      if(!sampled(series) && (exchangeTime(points[0][0])>"09:31" || points.some(([t],i)=>i && t-points[i-1][0]>60))) warnings.push("Datenlücken im Verlauf.");
      if(!sampled(series) && close!=null && exchangeTime(last)===endTime(key) && Math.abs(close-points.at(-1)[1])>=.005)
        warnings.push("Letzter Minutenwert weicht vom offiziellen Schluss ab.");
      if(points.length===1) warnings.push("Erst ein Messpunkt.");
    }
    const value=close??points.at(-1)?.[1];
    return {key,prior,previous,value,points,monday,warnings,day,series,close,
      delta:previous>0 ? Math.round((value-previous)*100)/100 : null};
  }

  // Snapshot cadence is hourly at best. Do not bridge gaps or invent a closing print.
  const snapshotGap=90*60;
  function snapshotView(period,last) {
    if(!last)return null;
    const {days}=last.stats;
    const day=period==="day";
    const keys=[...days.keys()];
    const key=keys.at(-1)??last.key;
    const prior=m.preceding(key);
    const previous=days.get(prior)?.at(-1)?.[1];
    const [stamp,value]=days.get(key)?.at(-1)??[last.time/1000,last.value];
    let monday;
    let selected=keys;
    if(period==="five")selected=keys.slice(-5);
    if(period==="week"){
      monday=Date.parse(key)/1000-((new Date(key).getUTCDay()+6)%7)*86400;
      selected=keys.filter(k=>Date.parse(k)/1000>=monday);
    }
    const warnings=[];
    const points=day ? days.get(key)??[] : selected.map(k=>[Date.parse(k)/1000+43200,days.get(k).at(-1)[1]]);
    const times=day ? null : selected.map(k=>days.get(k).at(-1)[0]);
    if(!points.length)warnings.push("Noch kein Stand für einen US-Handelstag gespeichert.");
    else {
      if(key!==last.key)warnings.push("Letzter gespeicherter US-Handelstag. Neuerer Quellenstand außerhalb der Handelstage.");
      if(day && points.length===1)warnings.push("Nur ein Quellenstand für diesen Tag. Weitere Tage unter „5 Tage“.");
      if(points.some(([t],i)=>i && (day ? t-points[i-1][0]>snapshotGap : m.preceding(iso(t))!==iso(points[i-1][0]))))
        warnings.push("Lücken zwischen den gespeicherten Ständen.");
    }
    return {key,prior,previous,value,points,monday,warnings,day,times,stamp,
      delta:Number.isFinite(previous) ? value-previous : null};
  }

  const element=(tag,name,label)=>{
    const node=document.createElement(tag);
    node.className=name;
    if(label!=null) node.textContent=label;
    return node;
  };
  const svg=(tag,attrs)=>{
    const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
    return node;
  };
  function plot(body,config,state) {
    const {points,previous,day,monday}=state;
    const fmt=n=>m.decimal(n,config.digits);
    const first=points[0][0], last=points.at(-1)[0];
    const start=monday??first, end=monday ? monday+5*86400 : last;
    const x=t=>end===start ? 50 : 100*(t-start)/(end-start);
    const values=points.map(p=>p[1]);
    if(Number.isFinite(previous)) values.push(previous);
    const min=Math.min(...values),max=Math.max(...values);
    const pad=Math.max(config.sessionChart.snapshots?1:.04,(max-min)*.12);
    const low=Math.max(0,min-pad), high=config.openEnd ? max+pad : Math.min(config.max,max+pad);
    const y=v=>100*(high-v)/(high-low);
    const chart=element("div","session-plot");
    const graph=element("div","session-graph");
    const canvas=svg("svg",{viewBox:"0 0 100 100",preserveAspectRatio:"none","aria-hidden":"true"});
    const gradient=config.chartId+"-tint";
    const tint=svg("linearGradient",{id:gradient,x1:0,y1:0,x2:0,y2:1,gradientUnits:"objectBoundingBox"});
    for(const [offset,opacity] of [[0,.28],[1,.015]]) tint.append(svg("stop",{offset,"stop-color":"currentColor","stop-opacity":opacity}));
    canvas.append(tint);
    graph.append(canvas);
    for(let i=0;i<5;i++){
      const level=high-i*(high-low)/4;
      const tick=element("span","session-level",m.decimal(level,high-low>10?1:2));
      tick.style.top=i*25+"%";
      graph.append(tick);
    }
    if(Number.isFinite(previous)){
      const base=element("span","session-base");
      base.style.top=y(previous)+"%";
      const label=element("span","","Vortag "+fmt(previous));
      if(Math.abs(y(previous)-y(points.at(-1)[1]))<10) {
        base.classList.add("session-base-offset");
        // On a fixed week axis the last point can sit inside the plot.
        if(x(last)>=50 && x(last)<100) label.style.right="calc("+(100-x(last))+"% + 1rem)";
      }
      base.append(label);
      graph.append(base);
    }
    const groups=[];
    points.forEach(([t,v],i)=>{
      if(!i || (day ? t-points[i-1][0]>(config.sessionChart.snapshots || sampled(state.series)?snapshotGap:60) : m.preceding(iso(t))!==iso(points[i-1][0]))) groups.push([]);
      groups.at(-1).push([x(t),y(v)]);
    });
    function dot(a,b,name) {
      const node=element("i",name);
      node.style.left=a+"%";
      node.style.top=b+"%";
      graph.append(node);
      return node;
    }
    for(const group of groups){
      const d="M"+group.map(([a,b])=>a.toFixed(4)+" "+b.toFixed(4)).join(" L");
      if(group.length===1) dot(...group[0],"session-single");
      else {
        const fill=svg("path",{class:"session-fill",d:d+" V100 H"+group[0][0]+" Z"});
        fill.style.fill="url(#"+gradient+")";
        canvas.append(fill);
        canvas.append(svg("path",{class:"session-line",d,"vector-effect":"non-scaling-stroke"}));
      }
    }
    dot(x(last),y(points.at(-1)[1]),"session-end");
    const axis=element("div","session-times");
    const count=monday ? 5 : first===last ? 1 : Math.min(5,points.length);
    let lastTick=-Infinity;
    for(let i=0;i<count;i++){
      let t=monday ? monday+(i+.5)*86400 : first+(last-first)*i/Math.max(1,count-1);
      if(day && i>0 && i<count-1 && last-first>=14400) t=Math.round(t/1800)*1800;
      if(!day && !monday && points.length<=5)t=points[i][0];
      // A long holiday or missing sessions can compress several date labels.
      if(!monday && !day && i && i<count-1 && (x(t)-lastTick<17 || x(t)>83))continue;
      lastTick=x(t);
      const label=monday ? ["Mo","Di","Mi","Do","Fr"][i] : day ? displayTime(t) : m.date(iso(t));
      const tick=element("span","",label);
      tick.style.left=x(t)+"%";
      if(!monday && count>1) tick.style.transform="translateX("+(-x(t))+"%)";
      axis.append(tick);
    }
    const cursor=element("span","session-cursor");
    const mark=dot(0,0,"session-cursor-point");
    const info=element("output","session-readout");
    graph.append(cursor);
    chart.append(graph,axis,info);
    body.append(chart);
    graph.tabIndex=0;
    graph.setAttribute("role","slider");
    graph.setAttribute("aria-label",config.name+" · Messpunkt");
    graph.setAttribute("aria-valuemin","1");
    graph.setAttribute("aria-valuemax",points.length);
    let selected;
    function inspect(index,show=true) {
      selected=Math.min(points.length-1,Math.max(0,index));
      const [t,v]=points[selected];
      const at=state.times?.[selected];
      const when=day ? displayStamp(t) : at ? displayStamp(at) : full(iso(t));
      const band=config.sessionChart.snapshots ? " · "+config.labels[config.boundaries.filter(n=>v>=n).length] : "";
      const label=when+" · "+fmt(v)+" Pkt."+band;
      info.textContent=show ? label : "Letzter Punkt · "+label;
      graph.setAttribute("aria-valuenow",selected+1);
      graph.setAttribute("aria-valuetext",label);
      cursor.hidden=mark.hidden=!show;
      mark.style.left=cursor.style.left=x(t)+"%";
      mark.style.top=y(v)+"%";
    }
    const reset=()=>inspect(points.length-1,false);
    reset();
    function pick(e) {
      const rect=graph.getBoundingClientRect();
      const t=start+(end-start)*(e.clientX-rect.left)/rect.width;
      let a=0,b=points.length-1;
      while(a<b) {
        const i=(a+b)>>1;
        if(t>(points[i][0]+points[i+1][0])/2) a=i+1;
        else b=i;
      }
      inspect(a);
    }
    graph.onpointerdown=e=>{if(e.isPrimary){graph.setPointerCapture(e.pointerId);pick(e);}};
    graph.onpointermove=e=>{if(e.isPrimary && (e.pointerType==="mouse" || e.buttons))pick(e);};
    graph.onpointerleave=e=>{if(e.pointerType==="mouse")reset();};
    graph.onpointercancel=graph.onblur=reset;
    graph.onkeydown=e=>{
      const target={ArrowLeft:selected-1,ArrowRight:selected+1,ArrowUp:selected+1,ArrowDown:selected-1,Home:0,End:points.length-1};
      if(e.key==="Escape") reset();
      if(Object.hasOwn(target,e.key)){e.preventDefault();inspect(target[e.key]);}
    };
  }

  function missingDay(config,period,state,now=Date.now()) {
    if(config.sessionChart.snapshots || period!=="day")return false;
    if(!state?.series)return true;
    const today=ny.format(now);
    const expected=m.session(today) && clock.format(now)>="09:30" ? today : m.preceding(today);
    const last=state.points.at(-1)[0];
    return state.key<expected || (exchangeTime(last)<endTime(state.key) && now-last*1000>(sampled(state.series)?10800000:1200000));
  }

  function withReading(config,base,raw,now=Date.now()){
    if(!base || config.sessionChart.snapshots || !raw)return base;
    const day=view("day",base.history?.slice(-10),raw,now);
    if(!day?.series || day.key<=base.key || missingDay(config,"day",day,now))return base;
    const [t,value]=day.points.at(-1);
    const previous=day.previous>0 ? {key:day.prior,value:day.previous} : null;
    return {...base,value,key:day.key,time:t*1000,readingSource:day.series.source||config.sessionChart.source,
      band:config.boundaries.filter(n=>value>=n).length,previous,
      change:previous ? value/previous.value-1 : null,
      closingStatus:base.status,status:now-t*1000>1200000?"stale":base.status,
      stats:{...base.stats,range:value*Math.sqrt(30/365),rank:null}};
  }

  function mount(chart,body,config) {
    chart.classList.add("session-chart");
    const {source,url,snapshots}=config.sessionChart;
    const caption=chart.querySelector(".eyebrow");
    const summary=element("div","session-summary");
    body.before(summary,chart.querySelector(".sentiment-periods"));
    let raw,range;
    function draw(period,history,last,failed) {
      const state=snapshots ? snapshotView(period,last) : view(period,history,raw);
      const focused=body.querySelector(".session-graph:focus");
      summary.replaceChildren();
      body.replaceChildren();
      caption.textContent=snapshots ? (period==="day"?"Quellenstände":"Letzter Stand je Handelstag")+" · Berliner Zeit" :
        period==="day" ? "Tagesansicht · Berliner Zeit" : config.caption;
      if(!state) {
        body.append(element("p","session-note",failed ? "Abruf fehlgeschlagen." :
          history ? "Keine Indexwerte verfügbar." : "Indexverlauf wird geladen …"));
        return;
      }
      if(missingDay(config,period,state)){
        caption.textContent="Tagesverlauf · Berliner Zeit";
        chart.dataset.move="flat";
        const latest=history?.at(-1);
        if(latest)summary.append(element("div","session-meta",
          "Letzter US-Schluss · "+full(iso(latest[0]))+" · "+m.decimal(latest[1],config.digits)+" Pkt."));
        const link=element("a","session-source","Tageschart bei "+config.source+" öffnen ↗");
        link.href=url;
        link.target="_blank";
        link.rel="noopener noreferrer";
        body.append(element("p","session-note",failed ? "Abruf fehlgeschlagen." :
          "Für den Tagesverlauf fehlen aktuelle Minutenwerte. Unter „5 Tage“ findest du die letzten Schlusskurse."),link);
        return;
      }
      const {key,prior,value,previous,delta,series,points,warnings,close}=state;
      const fmt=n=>m.decimal(n,config.digits);
      chart.dataset.move=delta>0?"up":delta<0?"down":"flat";
      const quote=element("div","session-quote");
      quote.append(element("strong","",fmt(value)));
      if(Number.isFinite(previous)){
        if(previous>0)quote.append(element("b","",m.decimal(100*delta/previous,2,true)+" %"));
        quote.append(element("span","",m.decimal(delta,config.digits,true)+" Pkt."));
      }
      if(snapshots){
        const index=config.boundaries.filter(n=>value>=n).length;
        const rating=element("span","indicator-rating",config.labels[index]);
        rating.style.setProperty("--band-color",config.colors[index]);
        quote.append(rating);
      }
      const stamp=snapshots ? config.source+" · "+displayStamp(state.stamp) :
        close!=null ? full(key)+" · "+config.source+" · US-Schluss" :
        (series.source||source)+" · "+displayStamp(points.at(-1)[0]);
      const stand=series && close!=null ? " · Messungen bis "+displayTime(points.at(-1)[0])+" Uhr (Berlin)" : "";
      const basis=snapshots?"Vortag · letzter Stand":"Vortagesschluss";
      summary.append(quote,element("div","session-meta",stamp+stand),
        element("div","session-meta",Number.isFinite(previous) ? basis+" "+full(prior)+" · "+fmt(previous) : basis+" fehlt"));
      if(failed || last?.status==="fetch_failed") warnings.unshift("Aktualisierung fehlgeschlagen.");
      else if((last?.closingStatus??last?.status)==="stale") warnings.unshift(snapshots?"Quellenstand veraltet.":"Cboe-Schlussstände veraltet.");
      if(series) caption.textContent=sampled(series) ? series.source+" · Messpunkte · Berliner Zeit" : source+" · Minutenwerte · Berliner Zeit";
      if(points.length) plot(body,config,state);
      else if(range && Number.isFinite(range.low) && Number.isFinite(range.high) && range.low<=value && range.high>=value){
        const band=element("div","session-range");
        const track=element("div","session-track");
        const mark=element("i","");
        mark.style.left=(range.high===range.low ? 50 : 100*(value-range.low)/(range.high-range.low))+"%";
        track.append(mark);
        band.append(element("span","","Tief "+fmt(range.low)),element("span","","Hoch "+fmt(range.high)),track);
        body.append(band);
      }
      if(warnings.length) body.append(element("p","session-note",warnings.join(" ")));
      if(state.day && !snapshots && !series) {
        const link=element("a","session-source","Intraday-Chart bei "+config.source+" ↗");
        link.href=url;
        link.target="_blank";
        link.rel="noopener noreferrer";
        body.append(link);
      }
      if(focused) body.querySelector(".session-graph")?.focus({preventScroll:true});
    }
    return {draw,update(data){raw=data.intraday;range=data.range;},
      dayUnavailable(history){
        return !snapshots && missingDay(config,"day",view("day",history?.slice(-10),raw));
      }};
  }
  const api={displayStamp,mount,withReading,missingDay,view,sessionSeries,snapshotView};
  if(typeof module!=="undefined" && module.exports) module.exports=api;
  else window.MosaSessionChart=api;
})(typeof module!=="undefined" && module.exports ? require("./market_indicators.js") : window.MosaIndicators);
