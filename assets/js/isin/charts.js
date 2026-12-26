"use strict";

const { euroQuote }=require("./quoteDisplay");
const { marketNow }=require("./store");
const { referenceState,euroLabel,renderReference }=require("./marketClock");
const { displayable } = require("./readState");

const { paintVolumeGroup, currentRating } = require("./volume");
const { createChartReader } = require("./chartData");
const { logoUrls, typeLabel, paintInstrument, instrumentCountryFlag } = require("./instruments");
const { paintNumericText, daySegments } = require("./cells");
const { courseScale, openingMarkers } = require("./chartScale");
const { weeklyPilot, forecast, paintFan, forecastPanel, directionLabels } = require("./chartForecast");
const { instrumentPlot } = require("./chartInspect");
const { focusPercent, priceFormat, displayUnit, fmtPrice } = require("./format");

function createCharts({ store, root, scope, listeners, portfolio, paintFocusFacts, loadStoredQuotes }) {
  const { registeredAssets, storedQuotes, ratings } = store;
  const { paintPortfolioDays, portfolioRequestMode } = portfolio;
  const focus=root.querySelector("[data-market-focus]");
  let focusSignature="",priorSide,priorIsin;
  let chartPeriod = "day";
  const reader = createChartReader(scope.signal, paintFocus);
  function paintFocus(){
    if(!focus)return;
    const isin=store.openDetail?.isin;

    const country=registeredAssets.get(isin)?.isin_country;
    const quote=euroQuote(storedQuotes.get(isin));
    const itemForVolume=ratings.get(isin);
    const rating=currentRating(itemForVolume);
    const asset=registeredAssets.get(isin);
    const fullName=asset?.name||quote?.name||isin;
    const name=store.displayNames.get(isin)??fullName;
    const logos=asset?logoUrls(isin,typeLabel(asset),store.logoClientId):[];
    const useDay = chartPeriod==="day" && Array.isArray(quote?.history);
    const pilot=weeklyPilot(isin,chartPeriod,store.portfolioOpen);
    const chartRequest = useDay ? null : reader.select(isin, quote, pilot, store.marketClock?.asOf);
    if(pilot && chartRequest && !chartRequest.error && !chartRequest.ranges && focus.querySelector(".course-forecast")?.dataset.isin===isin)return;
    const range=chartRequest?.ranges?.[chartPeriod];
    const period=store.portfolioOpen?store.portfolioPeriod:chartPeriod;
    const multipleDays=store.portfolioOpen && period!=="day";
    const readStatus=displayable(store)?"ok":store.storedStatus;
    const now=marketNow(store);
    const side=isin&&!store.portfolioOpen?referenceState(asset,quote,now,store.storedStatus==="ok",
      priorIsin===isin?priorSide:null):null;
    priorSide=side;priorIsin=isin;
    const signature=JSON.stringify([side,asset?.tracking,store.portfolioDay?.positions?.[isin]?.market_weight,
      store.portfolioDay?.market_covered,store.portfolioDay?.total,asset?.hongKong,asset?.windows?.hk,asset?.archive,store.portfolioOpen,store.portfolioOpen && [store.portfolioDay,readStatus],period,range?.count,range?.forecast,chartRequest?.error,isin,name,fullName,logos,country,quote?.price,quote?.history,quote?.unit,quote?.currency,quote?.source,quote?.market_at,itemForVolume,!isin && !store.portfolioOpen && [store.volumeGroup,readStatus,[...store.displayNames],[...store.ringTrends]],store.openDetail?.fundamentals]);
    if(signature===focusSignature)return;
    focusSignature=signature;
    for (const panel of root.querySelectorAll("[data-hide-with-instrument]")) {
      if (panel.hidden !== Boolean(isin)) panel.hidden = Boolean(isin);
    }
    paintFocusFacts(store.openDetail,quote);
    const node=(tag,cls,text)=>{
      const item=document.createElement(tag);
      item.className=cls;
      if(text!=null)item.textContent=text;
      return item;
    };
    const body=focus.querySelector("[data-focus-body]");
    const oldDays=body.querySelector(".portfolio-days");
    const scrollFromEnd=oldDays?oldDays.scrollWidth-oldDays.clientWidth-oldDays.scrollLeft:0;
    const note=focus.querySelector("[data-focus-note]");
    note.hidden=Boolean(isin) || store.portfolioOpen;
    const heading=focus.querySelector("h1");
    heading.title=isin && name!==fullName?fullName:"";
    if(isin){
      paintInstrument(heading,name,logos);
    }else{
      delete heading.dataset.instrumentLogo;
      heading.textContent=multipleDays?"Depot im Tagesvergleich":store.portfolioOpen?"Depot heute":"Volumen im Vergleich";
    }
    const caption=focus.querySelector("[data-focus-caption]");
    const captionText=isin?"Kursverlauf · "+isin:multipleDays?"Tagesperformance · "+({"five":"5 Tage","week":"1 Woche","all":"Gesamt"})[period]:store.portfolioOpen?"Tagesperformance · 5 Minuten":"Handelsvolumen · Ohne Beobachtete · Pfeile: Kurs 5 Min.";
    const captionKey=JSON.stringify([captionText,country]);
    if(caption.dataset.captionKey!==captionKey){
      caption.dataset.captionKey=captionKey;
      caption.textContent=captionText;
      const flag=instrumentCountryFlag(country);
      if(flag)caption.append(flag);
    }
    const focusMode=isin ? "instrument:"+isin : !store.portfolioOpen ? "volume" : !multipleDays ? "portfolio-day" : "";
    if(!focusMode || body.dataset.focusMode!==focusMode) body.replaceChildren();
    body.dataset.focusMode=focusMode;
    let controls=focus.querySelector("[data-chart-periods]");
    if((isin || store.portfolioOpen) && !controls){
      controls=node("div","watch-filter");
      controls.style.marginBlockStart=".65rem";
      controls.dataset.chartPeriods="";
      controls.setAttribute("role","group");
      controls.setAttribute("aria-label","Chartzeitraum");
      for(const [key,label,title] of [["day","1 Tag","Letzter Tag mit Kursen"],["five","5 Tage","Letzte fünf Tage mit Kursen"],["week","1 Woche","Montag bis Freitag der letzten Kurswoche"],["all","Ges.","Gesamter gespeicherter Zeitraum"]]){
        const button=node("button","",label);
        button.type="button";
        button.title=title;
        button.dataset.period=key;
        button.addEventListener("click",()=>{
          if(store.portfolioOpen){
            store.portfolioPeriod=key;
            if (portfolioRequestMode() && (key !== "day" || !store.portfolioDay?.points)) loadStoredQuotes();
          }else{
            chartPeriod=key;
            reader.retryFailed();
          }
          paintFocus();
        },listeners);
        controls.append(button);
      }
      note.after(controls);
    }
    if(!isin && !store.portfolioOpen)controls?.remove();
    else for(const button of controls.children){
      button.setAttribute("aria-pressed",String(button.dataset.period===period));
      if(button.dataset.period==="five")button.title=store.portfolioOpen?"Letzte fünf Tage mit Kursen":
        "Fünf reguläre Tage mit Kursen · Wochenendkurse bleiben enthalten · Pausen verkürzt";
      if(button.dataset.period==="all")button.title="Gesamter gespeicherter Zeitraum"+(store.portfolioOpen?"":" · Pausen verkürzt");
    }
    const scaleNote=focus.querySelector(".course-scale");
    if(isin && !store.portfolioOpen && ["five","all"].includes(period) && range?.points?.length>1){
      const label=scaleNote || node("small","course-scale");
      const n=range.sessions?.length;
      label.textContent=(period==="five" && n<5?n+" von 5 Handelstagen · ":"")+"Pausen verkürzt";
      label.title="Gleicher Abstand je dargestelltem Kurs. Datum und Uhrzeit mit Maus, Finger oder Pfeiltasten ablesen.";
      if(!scaleNote)controls.after(label);
    }else scaleNote?.remove();
    if(multipleDays){
      paintPortfolioDays(body,note,node,scrollFromEnd);
      return;
    }
    if(!isin && !store.portfolioOpen){
      paintVolumeGroup(body,note,node,store.volumeGroup,readStatus,store.displayNames,store.ringTrends);
      return;
    }
    const unit=store.portfolioOpen?"%":quote?displayUnit(quote.unit||quote.currency):"";
    let stats=body.querySelector(".focus-stats");
    if(!stats){
      stats=node("div","focus-stats");
      body.append(stats);
    }
    let metricIndex=0;
    const metric=(label,value)=>{
      let pair=stats.children[metricIndex++];
      if(!pair){
        pair=node("div","focus-metric");
        stats.append(pair);
      }
      if(pair.firstElementChild?.textContent!==label){
        pair.replaceChildren(node("small","",label),node("strong",""));
        pair.removeAttribute("title");
        delete pair.dataset.direction;
      }
      paintNumericText(pair.lastElementChild,value,unit);
      return pair;
    };
    if(store.portfolioOpen)metric("Tagesperformance",displayable(store) && Number.isFinite(store.portfolioDay?.return)?focusPercent.format(store.portfolioDay.return):"—");
    else metric(side?euroLabel(quote,asset.archive,side.day):"Letzter Kurs",quote?fmtPrice(quote.price)+" "+unit:side&&asset.archive?fmtPrice(asset.archive.price)+" €":"—");
    const points=store.portfolioOpen?(displayable(store) && store.portfolioDay?.points || []):range?.points || (chartPeriod==="day" ? quote?.history || [] : []);
    const experiment=pilot && unit==="€" && range;
    const source=experiment?(range.forecast?.isin===isin?range.forecast:{status:"unavailable",isin}):null;
    if(points.length>=2){
      const prices=points.map(point=>Number(point[1]));
      const actualLow=Math.min(...prices),actualHigh=Math.max(...prices);
      const start=points[0][0],end=points.at(-1)[0];
      const {xs,compact,ticks,monday}=courseScale(points,period,range?.sessions);
      const fan=source?forecast(source,monday,end,isin):null;
      const low=fan?Math.min(actualLow,...fan.targets.map(t=>t.bands[0])):actualLow;
      const high=fan?Math.max(actualHigh,...fan.targets.map(t=>t.bands[3])):actualHigh;
      if(!store.portfolioOpen){
        const change=(prices.at(-1)-prices[0])/prices[0];
        const formattedChange=focusPercent.format(change);
        const performanceMetric=metric("Performance",formattedChange);
        if(formattedChange!==focusPercent.format(0))performanceMetric.dataset.direction=change>0?"up":"down";
        else delete performanceMetric.dataset.direction;
      }
      metric("Tief / Hoch",store.portfolioOpen?focusPercent.format(actualLow/100)+" / "+focusPercent.format(actualHigh/100):priceFormat.format(actualLow)+" / "+priceFormat.format(actualHigh)+" "+unit);
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 640 100");
      svg.setAttribute("preserveAspectRatio","none");
      svg.setAttribute("role","img");
      svg.setAttribute("aria-label",store.portfolioOpen?"Gewichtete Depot-Tagesperformance in Prozent, Berliner Zeit":"Verlauf aus "+points.length+" gespeicherten Kursen · "+unit+" · Zeit in Berlin");
      const previousChart=body.querySelector(".focus-chart");
      const chart=previousChart || node("div","focus-chart");
      const priceAxis=chart.querySelector(".focus-price-axis") || node("div","focus-price-axis");
      // Tick labels sit at the centres of five equal rows, or in the middle for a flat price.
      const levels=high===low?[0.5]:[0,0.25,0.5,0.75,1];
      const plotY=fraction=>10+80*fraction;
      const precision=high===low?null:Math.max(2,Math.min(12,1-Math.floor(Math.log10((high-low)/4))));
      const tickPrice=precision===null?priceFormat:new Intl.NumberFormat("de-DE",{
        minimumFractionDigits:precision,maximumFractionDigits:precision
      });
      if(priceAxis.children.length!==levels.length){
        priceAxis.replaceChildren(...levels.map(()=>node("span","")));
      }
      for(const [index,fraction] of levels.entries()){
        const price=high-(high-low)*fraction;
        paintNumericText(priceAxis.children[index],tickPrice.format(price),unit);
        const guide=document.createElementNS(svg.namespaceURI,"line");
        guide.setAttribute("x1","0");guide.setAttribute("x2","640");
        guide.setAttribute("y1",plotY(fraction));guide.setAttribute("y2",plotY(fraction));
        guide.setAttribute("vector-effect","non-scaling-stroke");
        svg.append(guide);
      }
      const reference=store.portfolioOpen?store.portfolioDay?.ny_reference:null;
      if(reference && reference>=start && reference<=end && end>start){
        const marker=document.createElementNS(svg.namespaceURI,"line");
        const x=String(640*(reference-start)/(end-start));
        marker.setAttribute("x1",x);marker.setAttribute("x2",x);
        marker.setAttribute("y1","0");marker.setAttribute("y2","100");
        marker.setAttribute("stroke-dasharray","3 3");
        marker.style.stroke="var(--accent)";
        svg.append(marker);
      }
      const weekly=!store.portfolioOpen && period==="week";
      const y=p=>plotY(high>low?(high-p)/(high-low):.5);
      const ys=prices.map(y);
      const coords=xs.map((x,i)=>(640*x).toFixed(2)+" "+ys[i].toFixed(2));
      if(weekly || (compact && period==="five")){
        const boundaries=weekly?ticks.slice(1).map(t=>t.x-.1):ticks.slice(1,-1).map(t=>t.x);
        for(const boundary of boundaries){
          const guide=document.createElementNS(svg.namespaceURI,"line");
          guide.setAttribute("x1",640*boundary);guide.setAttribute("x2",640*boundary);
          guide.setAttribute("y1","0");guide.setAttribute("y2","100");
          guide.setAttribute("stroke-dasharray","2 4");
          guide.setAttribute("vector-effect","non-scaling-stroke");
          svg.append(guide);
        }
      }
      if(fan)paintFan(svg,fan,monday,y);
      const paths=!store.portfolioOpen && chartPeriod==="day" ? daySegments(points,coords) : [coords];
      const line=document.createElementNS(svg.namespaceURI,"path");
      line.setAttribute("d",paths.map(path=>"M"+path.join(" L")+(path.length===1?" l0 0":"")).join(" "));
      line.setAttribute("stroke-linecap","round");
      line.setAttribute("vector-effect","non-scaling-stroke");
      const area=line.cloneNode();
      area.setAttribute("d",paths.filter(path=>path.length>1).map(path=>"M"+path.join(" L")+" L"+path.at(-1).split(" ")[0]+" 100 H"+path[0].split(" ")[0]+" Z").join(" "));
      area.setAttribute("class","focus-area");
      if(paths.length>1)svg.setAttribute("aria-label",svg.getAttribute("aria-label")+" · Datenlücken über 30 Minuten");
      svg.append(area,line);
      const axis=node("div","focus-axis");
      for(const {x,label,mobile} of ticks){
        const tick=node("span",mobile?"course-middle":"",label);
        tick.style.left=x*100+"%";
        if(weekly)tick.style.transform="translateX(-50%)";
        axis.append(tick);
      }
      let graph=svg;
      if(!store.portfolioOpen){
        const markers=period==="day"?openingMarkers(range?.chart_open??quote?.chart_open,start,end,window.MosaIndicators):[];
        graph=chart.querySelector(".course-plot") || node("div","course-plot");
        instrumentPlot(graph,svg,node,points,xs,ys,markers,period,compact,unit,Boolean(fan));
        if(fan)directionLabels(graph,node,fan,monday,y,end);
        chart.dataset.scale=compact?"points":period;
        priceAxis.dataset.extremes=String(!fan&&high>low);
        if(compact)axis.title="Berliner Datum · gleicher Abstand je Kurspunkt · Pausen verkürzt";
      }
      if(previousChart){
        if(chart.firstElementChild!==graph)chart.firstElementChild.replaceWith(graph);
        chart.lastElementChild.replaceWith(axis);
      }else{
        body.querySelector(".focus-note")?.remove();
        chart.append(graph,priceAxis,axis);
        body.append(chart);
      }
      forecastPanel(body,node,fan,source);
    }else{
      body.querySelector(".focus-chart")?.remove();
      const missing=store.portfolioOpen && store.storedStatus==="ok" && !store.portfolioDay?.points?"Depotverlauf wird geladen …":
        chartRequest?.error?"Kursverlauf konnte nicht geladen werden.":chartRequest&&!range?"Kursverlauf wird geladen …":"Für den Verlauf fehlen weitere Kurse.";
      const message=body.querySelector(".focus-note") || node("p","focus-note");
      message.textContent=missing;
      if(!message.parentNode)body.append(message);
      forecastPanel(body,node,null,source);
    }
    if(rating){
      const partial=rating.venues.length < itemForVolume.markets?.length;
      const relative=metric((partial?"Teilvolumen bis ":"Volumen bis ")+rating.until,rating.percent+" % des Ø"+(itemForVolume.delayed?" ⏱":""));
      relative.title="Vergleich mit "+rating.days+(rating.days===1?" Handelstag":" Handelstagen")+" bis zur gleichen Uhrzeit · "+rating.venues.join(", ");

    }
    while(stats.children.length>metricIndex)stats.lastElementChild.remove();
    if(side||body.querySelector(".market-pair"))renderReference(body,stats,asset,quote,now,side,node);
  }

  return { paintFocus };
}

module.exports = { createCharts };
