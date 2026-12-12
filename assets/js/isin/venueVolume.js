"use strict";

const { volumeFormat } = require("./format");

function detailFact(container,label,value) {
  const item=document.createElement("div");
  const term=document.createElement("dt"), data=document.createElement("dd");
  term.textContent=label;
  data.textContent=value;
  item.append(term,data);
  container.append(item);
  return data;
}
// These official favicons have a flat backing colour. HKEX already supplies an alpha channel.
const venueBackings={
  "euronext.ico":[255,255,255], "xetra.ico":[255,255,255],
  "frankfurt.ico":[1,0,154], "tradegate.png":[0,158,227]
};
function showVenueMark(image,backing){
  const canvas=document.createElement("canvas");
  canvas.width=image.naturalWidth;
  canvas.height=image.naturalHeight;
  canvas.setAttribute("aria-hidden","true");
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  ctx.drawImage(image,0,0);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
  const data=pixels.data;
  for(let i=0;i<data.length;i+=4){
    if(!data[i+3])continue;
    const distance=Math.max(...backing.map((bg,c)=>Math.abs(data[i+c]-bg)));
    // Suppress compression noise, then unmix the backing colour at antialiased edges.
    const alpha=Math.min(1,Math.max(0,(distance-26)/128));
    if(alpha>0)for(let c=0;c<3;c++)data[i+c]=backing[c]+(data[i+c]-backing[c])/alpha;
    data[i+3]=Math.round(data[i+3]*alpha);
  }
  ctx.putImageData(pixels,0,0);
  image.replaceWith(canvas);
}

function paintVenueVolume(data, facts, volume) {
  const monthly=data.nasdaq_monthly;
  if (monthly?.mic==="XNAS" && monthly.basis==="matched" && Number.isFinite(monthly.pieces) &&
      /^20\d{2}(0[1-9]|1[0-2])$/.test(monthly.month)) {
    const period=monthly.month.slice(4)+"/"+monthly.month.slice(0,4);
    const item=detailFact(facts,"Nasdaq · "+period,volumeFormat.format(monthly.pieces)+" Stk.");
    const link=document.createElement("a");
    link.className="quiet-label";
    link.textContent="Monatsvolumen ↗";
    link.href=monthly.source;
    link.target="_blank";
    link.rel="noopener noreferrer";
    link.title="Auf Nasdaq ausgeführte Stücke · Copyright © 2021, The Nasdaq, Inc. All rights reserved. Persönliche, nichtkommerzielle Nutzung.";
    item.append(document.createElement("br"),link);
  }
  const venues={
    XFRA:["Frankfurt","frankfurt.ico"], XOSL:["Oslo","euronext.ico"], XPAR:["Paris","euronext.ico"],
    XAMS:["Amsterdam","euronext.ico"], XBRU:["Brüssel","euronext.ico"], XMIL:["Mailand","euronext.ico"],
    XGAT:["Tradegate","tradegate.png"], XGRM:["Tradegate","tradegate.png"], TGAT:["Tradegate","tradegate.png"],
    XETR:["Xetra","xetra.ico"], XETA:["Xetra","xetra.ico"], XHKG:["Hongkong","hkex.png"]
  };
  volume.textContent="";
  const sessions=data.sessions??[];
  if(!sessions.length){volume.textContent="⚪ —";volume.title="Keine Volumendaten";}
  if(sessions.length){
    const today=data.daily_volume;
    const days=[today,sessions.find(day=>day.session_date!==today?.session_date)];
    const el=(tag,cls,text)=>{
      const item=document.createElement(tag);
      item.className=cls;
      if(text!=null)item.textContent=text;
      return item;
    };
    function appendChange(amount, current, previous) {
      if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return;
      const percent = 100 * (current - previous) / previous;
      const formatted = percent.toLocaleString("de-DE", {maximumFractionDigits: 2, signDisplay: "exceptZero"});
      const change = el("span", "volume-change", formatted + " %");
      change.dataset.direction = current > previous ? "up" : current < previous ? "down" : "flat";
      change.title = "Gegenüber dem angezeigten Tagesvolumen am " + days[1].session_date.split("-").reverse().join(".");
      amount.append(change);
    }
    const frame=el("div","volume-comparison"),legend=el("div","volume-days");
    for(const [side,day] of days.entries()){
      const label=el("div",side?"volume-before":"volume-now");
      if(day){
        const dot=el("span","volume-dot"+(day.closed?" is-closed":""));
        dot.title=day.closed?"Handelstag beendet":"Laufender Handelstag";
        label.append(dot," ");
      }
      const amount=el("strong","",day?volumeFormat.format(day.pieces)+" Stk.":"—");
      if (!side && today && days[1]) {
        const venuesToday = Object.keys(today.venues);
        const sameVenues = venuesToday.length === Object.keys(days[1].venues).length &&
          venuesToday.every(mic => Object.hasOwn(days[1].venues, mic));
        if (sameVenues) appendChange(amount, today.pieces, days[1].pieces);
      }
      label.append(el("small","",(side?"↓ ":"↑ ")+(day?.session_date.split("-").reverse().join(".")??"—")),amount);
      legend.append(label);
    }
    frame.append(legend);
    for(const mic of new Set(days.flatMap(day=>Object.keys(day?.venues??{})))){
      const venue=el("div","volume-market");
      const [name,icon]=venues[mic]??[mic];
      const label=el("span","volume-market-name",name);
      if(icon){
        const image=document.createElement("img");
        image.alt="";
        image.width=16;
        image.height=16;
        image.addEventListener("error",()=>image.remove(),{once:true});
        if(venueBackings[icon])image.addEventListener("load",()=>showVenueMark(image,venueBackings[icon]),{once:true});
        image.src="assets/venues/"+icon;
        label.append(image);
      }
      venue.append(label);
      const svg=tag=>document.createElementNS("http://www.w3.org/2000/svg",tag);
      const chart=svg("svg");
      chart.setAttribute("preserveAspectRatio","none");
      chart.setAttribute("role","img");
      chart.setAttribute("aria-label","Gemeldetes Volumen je Viertelstunde, Berliner Zeit. Heute oben, Vortag unten.");
      const series=days.map(day=>day?.intervals?.[mic]);
      const slots=series.flatMap(bins=>Object.entries(bins??{})
        .filter(([,quantity])=>quantity>0).map(([slot])=>Number(slot)));
      const startHour=Math.floor(Math.min(...slots)/4);
      const endHour=Math.floor(Math.max(...slots)/4)+1;
      if(slots.length)chart.setAttribute("viewBox", [startHour*12,0,(endHour-startHour)*12,66].join(" "));
      const peak=Math.max(1,...series.flatMap(bins=>Object.values(bins??{})));
      for(const [side,bins] of series.entries()){
        const value=days[side]?.venues?.[mic];
        const amount=el("small",side?"volume-before":"volume-now",value==null?"—":volumeFormat.format(value));
        if (!side) appendChange(amount, value, days[1]?.venues?.[mic]);
        if(value>0 && !Object.keys(bins??{}).length)amount.append(" · nur Tagesstand");
        if(side && slots.length)venue.append(chart);
        venue.append(amount);
        for(const [slot,qty] of Object.entries(bins??{})){
          if(!qty)continue;
          const bar=svg("rect"),title=svg("title"),minutes=Number(slot)*15;
          title.textContent=days[side].session_date+" · "+String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0")+" · "+volumeFormat.format(qty)+" Stk.";
          const height=Math.max(1,31*qty/peak);
          bar.setAttribute("x",slot*3);bar.setAttribute("width","2.6");
          bar.setAttribute("y",side?33:33-height);bar.setAttribute("height",height);
          bar.setAttribute("class",side?"volume-before":"volume-now");
          bar.append(title);chart.append(bar);
        }
      }
      const hours=el("div","volume-hours");
      if(slots.length){
        const ticks=endHour-startHour>=2?[startHour,(startHour+endHour)/2,endHour]:[startHour,endHour];
        for(const h of ticks){
          const label=String(Math.floor(h)).padStart(2,"0")+(Number.isInteger(h)?":00":":30");
          hours.append(el("span","",label));
        }
        venue.append(hours);
      }
      frame.append(venue);
    }
    volume.append(frame);
  }
}

module.exports = { detailFact, paintVenueVolume };
