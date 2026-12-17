"use strict";

const { venueInfo } = require("./marketMetadata");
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

// The plotted scale is a Berlin clock range inferred from the reported bins, not a venue schedule.
const volumeClock=new Intl.DateTimeFormat("en-CA",{
  timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"
});
function volumeTimeMarker(now,sessionDate,startHour,endHour,bins,peak) {
  if(!sessionDate || !Number.isFinite(now) || !(endHour>startHour))return null;
  const time=Object.fromEntries(volumeClock.formatToParts(now).map(({type,value})=>[type,value]));
  if(sessionDate!==[time.year,time.month,time.day].join("-"))return null;
  const minutes=Number(time.hour)*60+Number(time.minute)+Number(time.second)/60;
  const x=Math.max(startHour*12,Math.min(endHour*12,minutes/5));
  const slot=Math.min(endHour*4-1,Math.floor(x/3));
  const qty=bins?.[slot]??0;
  const height=qty>0?Math.max(1,31*qty/peak):0;
  const y2=33-height-4;
  const hhmm=m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(Math.floor(m%60)).padStart(2,"0");
  const displayedMinutes=Math.max(startHour*60,Math.min(endHour*60,minutes));
  return {x,y2,time:hhmm(displayedMinutes),actualTime:hhmm(minutes)};
}

function paintVenueVolume(data, facts, volume) {
  const markers=[];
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
    const frame=el("div","volume-comparison"),legend=el("div","volume-days");
    for(const [side,day] of days.entries()){
      const label=el("div",side?"volume-before":"volume-now");
      if(day){
        const dot=el("span","volume-dot"+(day.closed?" is-closed":""));
        dot.title=day.closed?"Handelstag beendet":"Laufender Handelstag";
        label.append(dot," ");
      }
      const amount=el("strong","",day?volumeFormat.format(day.pieces)+" Stk.":"—");
      label.append(el("small","",(side?"↓ ":"↑ ")+(day?.session_date.split("-").reverse().join(".")??"—")),amount);
      legend.append(label);
    }
    frame.append(legend);
    for(const mic of new Set(days.flatMap(day=>Object.keys(day?.venues??{})))){
      const venue=el("div","volume-market");
      const {name,icon}=venueInfo(mic);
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
      const heading=el("div","volume-market-heading");
      heading.append(label);
      venue.append(heading);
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
      const plot=el("div","volume-plot");
      plot.append(chart);
      for(const [side,bins] of series.entries()){
        const value=days[side]?.venues?.[mic];
        const amount=el("small",side?"volume-before":"volume-now",value==null?"—":volumeFormat.format(value));
        if(value>0 && !Object.keys(bins??{}).length)amount.append(" · nur Tagesstand");
        if(side){
          if(slots.length)venue.append(plot);
          venue.append(amount);
        }else heading.append(el("span","volume-market-dot","·"),amount);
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
      if(slots.length && today?.session_date){
        const marker=el("div","volume-time-marker");
        const timeLabel=el("span","volume-time-label");
        const pointer=el("span","volume-time-line");
        pointer.setAttribute("aria-hidden","true");
        marker.hidden=true;
        marker.append(timeLabel,pointer);
        plot.append(marker);
        chart.setAttribute("aria-label","Gemeldetes Volumen je Viertelstunde, Berliner Zeit. Heute oben, Vortag unten. Der Zeiger markiert die aktuelle Zeit auf der dargestellten Achse.");
        markers.push({marker,timeLabel,startHour,endHour,bins:series[0],peak,date:today.session_date});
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
  return now=>{
    for(const {marker,timeLabel,startHour,endHour,bins,peak,date} of markers){
      const position=volumeTimeMarker(now,date,startHour,endHour,bins,peak);
      marker.hidden=!position;
      if(!position)continue;
      const fraction=(position.x-startHour*12)/((endHour-startHour)*12);
      marker.style.setProperty("--volume-time-x",fraction*100+"%");
      marker.style.setProperty("--volume-time-bottom",(66-position.y2)/66);
      timeLabel.textContent=position.time;
      timeLabel.title=position.time===position.actualTime?"Aktuelle Berliner Zeit: "+position.time:
        "Aktuelle Berliner Zeit: "+position.actualTime+" · Begrenzung auf die dargestellte Zeitachse: "+position.time;
    }
  };
}

module.exports = { detailFact, paintVenueVolume, volumeTimeMarker };
