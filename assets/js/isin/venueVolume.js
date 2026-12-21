"use strict";
const {directionProfile,barText,flowCaption,flowLegend}=require("./volumeDirection");
const {volumeDays,addCoverage}=require("./hkVolume");

const { venueInfo } = require("./marketMetadata");
const { volumeFormat } = require("./format");

// Compare the two printed quantities, independently of the intraday volume rating.
const signedVolumePercent=new Intl.NumberFormat("de-DE",{
  style:"percent",minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:"exceptZero"
});
const validPieces=value=>Number.isSafeInteger(value) && value>=0;
function comparableTotals(today,prior) {
  const mics=Object.keys(today.venues??{});
  return mics.length>0 && mics.length===Object.keys(prior.venues??{}).length &&
    [today,prior].every(day=>mics.every(mic=>validPieces(day.venues[mic])) &&
      mics.reduce((sum,mic)=>sum+day.venues[mic],0)===day.pieces);
}
function appendVolumeChange(amount,today,prior,mic) {
  if(!today || !prior || !(prior.session_date<today.session_date))return;
  if(!mic && !comparableTotals(today,prior)){
    amount.title="Kein Gesamtvergleich · Die gemeldeten Handelsplätze oder Stückzahlen sind nicht vergleichbar.";
    return;
  }
  const current=mic?today.venues?.[mic]:today.pieces;
  const base=mic?prior.venues?.[mic]:prior.pieces;
  if(!validPieces(current) || !validPieces(base) || base===0)return;
  const change=document.createElement("span");
  change.className="volume-change";
  change.textContent=signedVolumePercent.format((current-base)/base);
  change.dataset.direction=current>base?"up":current<base?"down":"flat";
  change.title=(today.closed?"Tagesvolumen":"Bisher gemeldetes Volumen")+
    " gegenüber dem Tagesstand vom "+prior.session_date.split("-").reverse().join(".")+
    " ("+volumeFormat.format(base)+" Stk.)";
  amount.append(change);
}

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

const VOLUME_ANIMATION_MS=2000;
const volumeHeight=(qty,peak)=>qty>0?Math.max(1,31*qty/peak):0;
const markerY=height=>33-height-4;
function setVolumeBar(bar,side,height) {
  bar.setAttribute("y",side===2?33-height/2:side?33:33-height);
  bar.setAttribute("height",height);
}
function animatedHeight(from,to,elapsed) {
  const progress=Math.max(0,Math.min(1,elapsed/VOLUME_ANIMATION_MS));
  const eased=progress*progress*(3-2*progress);
  return progress===1?to:from+(to-from)*eased;
}

// The plotted scale is a Berlin clock range inferred from the reported bins, not a venue schedule.
const volumeClock=new Intl.DateTimeFormat("en-CA",{
  timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"
});
function volumeTimeMarker(now,sessionDate,startHour,endHour,bins,peak) {
  if(!Number.isFinite(now) || !(endHour>startHour))return null;
  const time=Object.fromEntries(volumeClock.formatToParts(now).map(({type,value})=>[type,value]));
  const currentSession=sessionDate===[time.year,time.month,time.day].join("-");
  const minutes=Number(time.hour)*60+Number(time.minute)+Number(time.second)/60;
  const x=Math.max(startHour*12,Math.min(endHour*12,minutes/5));
  // The clock keeps moving without today’s volume; never align it with stale session bars.
  const slot=currentSession?Math.min(endHour*4-1,Math.floor(x/3)):null;
  const qty=slot===null?0:bins?.[slot]??0;
  const y2=markerY(volumeHeight(qty,peak));
  const hhmm=m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(Math.floor(m%60)).padStart(2,"0");
  const displayedMinutes=Math.max(startHour*60,Math.min(endHour*60,minutes));
  return {x,y2,slot,time:hhmm(displayedMinutes),actualTime:hhmm(minutes)};
}

function paintVenueVolume(data, facts, volume, previous=null, flow=false) {
  const priorProfiles=previous?.flow===flow?previous.profiles:null;
  previous?.dispose();
  const animate=!!priorProfiles && !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const markers=[],transitions=[],profiles=new Map(),labels=new Map();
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
  volume.title="";
  let comparison=null;
  const days=volumeDays(data),today=days[0];
  if(!days.some(Boolean)){volume.textContent="⚪ —";volume.title="Keine Volumendaten";}
  if(days.some(Boolean)){
    const el=(tag,cls,text)=>{
      const item=document.createElement(tag);
      item.className=cls;
      if(text!=null)item.textContent=text;
      return item;
    };
    const frame=el("div","volume-comparison"),legend=el("div","volume-days");
    const mics=new Set(days.flatMap(day=>[...Object.keys(day?.venues??{}),...(day?.hkProfile?["XHKG"]:[])]));
    const splits=new Map();
    frame.dataset.view=flow?"flow":"days";
    if(flow){
      for(const mic of mics)splits.set(mic,directionProfile(today,mic));
      flowLegend(legend,today,splits,el);
    }else for(const [side,day] of days.entries()){
      const label=el("div",side?"volume-before":"volume-now");
      if(day){
        const dot=el("span","volume-dot"+(day.closed?" is-closed":""));
        dot.title=day.closed?"Handelstag beendet":"Laufender Handelstag";
        label.append(dot," ");
      }
      const amount=el("strong","",validPieces(day?.pieces)?volumeFormat.format(day.pieces)+" Stk.":"—");
      if(!side)appendVolumeChange(amount,today,days[1]);
      label.append(el("small","",(side?"↓ ":"↑ ")+(day?.session_date.split("-").reverse().join(".")??"—")),amount);
      legend.append(label);
    }
    frame.append(legend);
    for(const mic of mics){
      const split=splits.get(mic);
      const venue=el("div","volume-market");
      const {name,icon}=venueInfo(mic);
      const label=el("span","volume-market-name",name);
      labels.set(mic,label);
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
      const description="Volumen je Viertelstunde, Berliner Zeit. "+(flow?
        "Heute geschätzt. Kauf oben, Verkauf unten, grau ohne Richtung.":"Heute oben, Vortag unten.");
      chart.setAttribute("aria-label",description);
      // The same axis and clock survive a switch, even before today's first trade.
      const daily=days.map(day=>day?.intervals?.[mic]);
      const series=flow?split.series:daily;
      const slots=daily.flatMap(bins=>Object.entries(bins??{})
        .filter(([,quantity])=>quantity>0).map(([slot])=>Number(slot)));
      const profilesHK=mic==="XHKG"?days.map(day=>day?.hkProfile).filter(Boolean):[];
      const startHour=profilesHK.length?Math.min(...profilesHK.map(p=>p.first))/4:Math.floor(Math.min(...slots)/4);
      const endHour=profilesHK.length?Math.max(...profilesHK.map(p=>p.first+26))/4:Math.floor(Math.max(...slots)/4)+1;
      if(profilesHK.length&&profilesHK.every(p=>p.first===profilesHK[0].first)){
        const pause=svg("rect"),note=svg("title");
        pause.setAttribute("x",String((profilesHK[0].first+10)*3));
        pause.setAttribute("width","12");pause.setAttribute("height","66");
        pause.setAttribute("fill","currentColor");pause.setAttribute("opacity",".07");
        note.textContent="Mittagspause Hongkong · 12:00–13:00 Uhr Ortszeit";
        pause.append(note);chart.append(pause);
      }
      if(slots.length)chart.setAttribute("viewBox", [startHour*12,0,(endHour-startHour)*12,66].join(" "));
      const peak=Math.max(1,...series.flatMap(bins=>Object.values(bins??{})));
      // Retain the actually drawn heights, including an animation interrupted by a refresh.
      const profile={dates:days.map(day=>day?.session_date),heights:series.map(()=>new Map())};
      const prior=priorProfiles?.get(mic);
      profiles.set(mic,profile);
      const plot=el("div","volume-plot");
      plot.append(chart);
      for(const [side,bins] of daily.entries()){
        if(flow && side){
          if(slots.length)venue.append(plot);
          venue.append(flowCaption(split));
          break;
        }
        const value=days[side]?.venues?.[mic];
        const hk=mic==="XHKG"?days[side]?.hkProfile:null;
        const amount=el("small",side?"volume-before":"volume-now",value!=null?volumeFormat.format(value):
          hk?"≥ "+volumeFormat.format(hk.sum):"—");
        if(hk)addCoverage(amount,hk,value);
        if(!side&&!flow)appendVolumeChange(amount,today,days[1],mic);
        if(flow){
          amount.className="volume-flow-total";
          if(hk && value==null)amount.append(" · separat");
        }
        if(!flow && value>0 && !Object.keys(bins??{}).length)amount.append(" · nur Tagesstand");
        if(side){
          if(slots.length)venue.append(plot);
          venue.append(amount);
        }else heading.append(el("span","volume-market-dot","·"),amount);
      }
      for(const [side,bins] of series.entries()){
        for(const [slot,qty] of Object.entries(bins??{})){
          if(!qty)continue;
          const bar=svg("rect"),title=svg("title"),minutes=Number(slot)*15;
          title.textContent=days[flow?0:side].session_date+" · "+String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0")+" · "+
            (flow?barText(split,slot):volumeFormat.format(qty)+" Stk.");
          const height=volumeHeight(qty,peak),key=Number(slot),heights=profile.heights[side];
          const priorHeight=prior && prior.dates[flow?0:side]===profile.dates[flow?0:side]?prior.heights[side].get(key):undefined;
          // New current-day bins rise from the baseline; prior-day bars only resize when already visible.
          const from=animate?(priorHeight??(!flow&&side?height:0)):height;
          heights.set(key,from);
          const mixed=flow && series[2][slot] && (series[0][slot]||series[1][slot]);
          bar.setAttribute("x",slot*3+(mixed&&side===2?1.95:0));
          bar.setAttribute("width",mixed?(side===2?".65":"1.8"):"2.6");
          setVolumeBar(bar,side,from);
          bar.setAttribute("class",flow?["volume-buy","volume-sell","volume-unknown"][side]:side?"volume-before":"volume-now");
          bar.append(title);chart.append(bar);
          if(from!==height)transitions.push({bar,side,key,heights,from,to:height});
        }
      }
      if(slots.length){
        const marker=el("div","volume-time-marker");
        const timeLabel=el("span","volume-time-label");
        const pointer=el("span","volume-time-line");
        pointer.setAttribute("aria-hidden","true");
        marker.hidden=true;
        marker.append(timeLabel,pointer);
        plot.append(marker);
        chart.setAttribute("aria-label",description+" Der Zeiger markiert die aktuelle Zeit auf der dargestellten Achse.");
        markers.push({marker,timeLabel,startHour,endHour,bins:series[0],peak,date:today?.session_date,heights:profile.heights[0],neutral:profile.heights[2],position:null});
      }
      const hours=el("div","volume-hours");
      if(slots.length){
        const ticks=profilesHK.length?[startHour,startHour+3,endHour]:endHour-startHour>=2?[startHour,(startHour+endHour)/2,endHour]:[startHour,endHour];
        for(const h of ticks){
          const label=String(Math.floor(h)).padStart(2,"0")+(Number.isInteger(h)?":00":":30");
          hours.append(el("span","",label));
        }
        venue.append(hours);
      }
      frame.append(venue);
    }
    comparison=frame;
    volume.append(frame);
  }
  function alignMarker({marker,position,heights,neutral}) {
    if(!position)return;
    const y2=markerY(Math.max(heights.get(position.slot)??0,(neutral?.get(position.slot)??0)/2));
    marker.style.setProperty("--volume-time-bottom",(66-y2)/66);
  }
  function updateTime(now) {
    for(const entry of markers){
      const {marker,timeLabel,startHour,endHour,bins,peak,date}=entry;
      const position=entry.position=volumeTimeMarker(now,date,startHour,endHour,bins,peak);
      marker.hidden=!position;
      if(!position)continue;
      const fraction=(position.x-startHour*12)/((endHour-startHour)*12);
      marker.style.setProperty("--volume-time-x",fraction*100+"%");
      alignMarker(entry);
      timeLabel.textContent=position.time;
      timeLabel.title=position.time===position.actualTime?"Aktuelle Berliner Zeit: "+position.time:
        "Aktuelle Berliner Zeit: "+position.actualTime+" · Begrenzung auf die dargestellte Zeitachse: "+position.time;
    }
  }
  let frame=null,start=null;
  function step(now) {
    frame=null;
    if(start===null)start=now;
    const elapsed=now-start;
    for(const {bar,side,key,heights,from,to} of transitions){
      const height=animatedHeight(from,to,elapsed);
      heights.set(key,height);
      setVolumeBar(bar,side,height);
    }
    // Read the same interpolated height as the bar, so the tip never crosses it.
    for(const entry of markers)alignMarker(entry);
    if(elapsed<VOLUME_ANIMATION_MS)frame=requestAnimationFrame(step);
  }
  if(transitions.length)frame=requestAnimationFrame(step);
  return {flow,profiles,labels,comparison,updateTime,dispose(){
    if(frame!==null)cancelAnimationFrame(frame);
    frame=null;
  }};
}

module.exports = { detailFact, paintVenueVolume, volumeTimeMarker, animatedHeight };
