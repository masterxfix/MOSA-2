"use strict";

const { createChartReader } = require("./chartData");
const { logoUrls, typeLabel, paintInstrument, instrumentCountryFlag } = require("./instruments");
const { paintNumericText, daySegments } = require("./cells");
const { chartDate, axisClock, weekDays, focusPercent, priceFormat, displayUnit, fmtPrice } = require("./format");

function createCharts({ store, root, scope, listeners, portfolio, paintFocusFacts, loadStoredQuotes }) {
  const { registeredAssets, storedQuotes, ratings } = store;
  const { paintPortfolioDays, portfolioRequestMode } = portfolio;
  const focus=root.querySelector("[data-market-focus]");
  let focusSignature="";
  let chartPeriod = "day";
  const reader = createChartReader(scope.signal, paintFocus);
  const berlinWeekday=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"long"});
  function mondayStart(seconds){
    const stamp=seconds*1000;
    const dayIndex=weekDays.indexOf(berlinWeekday.format(stamp));
    const [hour,minute]=axisClock.format(stamp).split(":").map(Number);
    return Math.floor(seconds/60)*60-(dayIndex*1440+hour*60+minute)*60;
  }
  function paintFocus(){
    if(!focus)return;
    const isin=store.openDetail?.isin;

    const country=registeredAssets.get(isin)?.isin_country;
    const quote=storedQuotes.get(isin);
    const itemForVolume=ratings.get(isin);
    const rating=itemForVolume?.rating;
    const counts={high:0,normal:0,low:0,unknown:0,pending:0,error:0};
    if(!isin)for(const code of registeredAssets.keys()){
      const item=ratings.get(code);
      counts[item?.rating?.level??(item?.error?"error":item?"unknown":"pending")]++;
    }
    const asset=registeredAssets.get(isin);
    const fullName=asset?.name||quote?.name||isin;
    const name=store.displayNames.get(isin)??fullName;
    const logos=asset?logoUrls(isin,typeLabel(asset),store.logoClientId):[];
    const useDay = chartPeriod==="day" && Array.isArray(quote?.history);
    const chartRequest = useDay ? null : reader.select(isin, quote);
    const range=chartRequest?.ranges?.[chartPeriod];
    const period=store.portfolioOpen?store.portfolioPeriod:chartPeriod;
    const multipleDays=store.portfolioOpen && period!=="day";
    const signature=JSON.stringify([store.portfolioOpen,store.portfolioOpen && [store.portfolioDay,store.storedStatus],period,range?.count,chartRequest?.error,isin,name,fullName,logos,country,quote?.price,quote?.history,quote?.unit,quote?.currency,quote?.source,quote?.market_at,itemForVolume,counts,store.openDetail?.fundamentals]);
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
    const captionText=isin?"Kursverlauf · "+isin:multipleDays?"Tagesperformance · "+({"five":"5 Tage","week":"1 Woche","all":"Gesamt"})[period]:store.portfolioOpen?"Tagesperformance · 5 Minuten":"Handelsvolumen · Übersicht";
    const captionKey=JSON.stringify([captionText,country]);
    if(caption.dataset.captionKey!==captionKey){
      caption.dataset.captionKey=captionKey;
      caption.textContent=captionText;
      const flag=instrumentCountryFlag(country);
      if(flag)caption.append(flag);
    }
    const focusMode=isin ? "instrument:"+isin : store.portfolioOpen && !multipleDays ? "portfolio-day" : "";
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
    else for(const button of controls.children)button.setAttribute("aria-pressed",String(button.dataset.period===period));
    if(multipleDays){
      paintPortfolioDays(body,note,node,scrollFromEnd);
      return;
    }
    if(!isin && !store.portfolioOpen){
      const bar=node("div","focus-bar"),legend=node("div","focus-legend");
      for(const [key,label] of [["high","Erhöht"],["normal","Normal"],["low","Niedrig"],["unknown","Ohne Vergleich"],["pending","L\u00e4dt"],["error","Fehler"]]){
        const count=counts[key];
        if(!count && (key==="pending" || key==="error"))continue;
        if(count){
          const segment=node("i","focus-"+key);
          segment.style.flexGrow=String(count);
          bar.append(segment);
        }
        const item=node("span","");
        item.append(node("i","focus-"+key),node("strong","",String(count))," "+label);
        legend.append(item);
      }
      body.append(bar,legend);
      note.textContent="Öffne eine Wertpapierzeile für den Kursverlauf.";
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
    if(store.portfolioOpen)metric("Tagesperformance",Number.isFinite(store.portfolioDay?.return)?focusPercent.format(store.portfolioDay.return):"—");
    else metric("Letzter Kurs",quote?fmtPrice(quote.price)+" "+unit:"—");
    const points=store.portfolioOpen?(store.storedStatus==="ok" && store.portfolioDay?.points || []):range?.points || (chartPeriod==="day" ? quote?.history || [] : []);
    if(points.length>=2){
      const prices=points.map(point=>Number(point[1]));
      const low=Math.min(...prices),high=Math.max(...prices);
      const start=points[0][0],end=points.at(-1)[0];
      if(!store.portfolioOpen){
        const change=(prices.at(-1)-prices[0])/prices[0];
        const formattedChange=focusPercent.format(change);
        const performanceMetric=metric("Performance",formattedChange);
        if(formattedChange!==focusPercent.format(0))performanceMetric.dataset.direction=change>0?"up":"down";
        else delete performanceMetric.dataset.direction;
      }
      metric("Tief / Hoch",store.portfolioOpen?focusPercent.format(low/100)+" / "+focusPercent.format(high/100):priceFormat.format(low)+" / "+priceFormat.format(high)+" "+unit);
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
      const weekly=!store.portfolioOpen && chartPeriod==="week";
      const monday=weekly?mondayStart(start):0;
      const coords=points.map(([t],i)=>{
        const x=end>start?(t-start)/(end-start):i/(points.length-1);
        const y=high>low?(high-prices[i])/(high-low):0.5;
        return (640*x).toFixed(2)+" "+plotY(y).toFixed(2);
      });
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
      const intervals=Math.min(4,Math.max(1,Math.floor((end-start)/60)));
      const sameMinute=Math.floor(start/60)===Math.floor(end/60);
      if(weekly){
        for(const [index,day] of weekDays.entries()){
          const label=index===0 || index===weekDays.length-1
            ?day:chartDate.format((monday+(index+0.5)*86400)*1000);
          const tick=node("span","",label);
          tick.style.left=(10+20*index)+"%";
          tick.style.transform="translateX(-50%)";
          axis.append(tick);
        }
      }else for(let i=0;i<=(sameMinute?0:intervals);i++){
        const fraction=i/intervals;
        const tick=node("span","",(chartDate.format(start*1000)===chartDate.format(end*1000)?axisClock:chartDate).format((start+(end-start)*fraction)*1000));
        tick.style.left=(fraction*100)+"%";
        axis.append(tick);
      }
      if(previousChart){
        chart.firstElementChild.replaceWith(svg);
        chart.lastElementChild.replaceWith(axis);
      }else{
        body.querySelector(".focus-note")?.remove();
        chart.append(svg,priceAxis,axis);
        body.append(chart);
      }
    }else{
      body.querySelector(".focus-chart")?.remove();
      const missing=store.portfolioOpen && store.storedStatus==="ok" && !store.portfolioDay?.points?"Depotverlauf wird geladen …":"Für den Verlauf fehlen weitere Kurse.";
      if(!body.querySelector(".focus-note"))body.append(node("p","focus-note",missing));
    }
    if(rating){
      const partial=rating.venues.length < itemForVolume.markets?.length;
      const relative=metric((partial?"Teilvolumen bis ":"Volumen bis ")+rating.until,rating.percent+" % des Ø"+(itemForVolume.delayed?" ⏱":""));
      relative.title="Vergleich mit "+rating.days+(rating.days===1?" Handelstag":" Handelstagen")+" bis zur gleichen Uhrzeit · "+rating.venues.join(", ");

    }
    while(stats.children.length>metricIndex)stats.lastElementChild.remove();
  }

  return { paintFocus };
}

module.exports = { createCharts };
