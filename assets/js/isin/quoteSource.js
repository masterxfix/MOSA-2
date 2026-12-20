"use strict";

const {date,fmtPrice,displayUnit}=require("./format");

// The displayed main quote owns the marker. Never infer it from volume, the
// instrument's reference market, a secondary HK conversion or the newest bar.
const berlin=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"short",day:"2-digit",
  hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function compactTime(value){
  const parts=Object.fromEntries(berlin.formatToParts(Date.parse(value)).map(p=>[p.type,p.value]));
  return parts.weekday.replace(/\.$/,"")+". "+parts.day+". · "+parts.hour+":"+parts.minute;
}

function quoteOrigin(quote,archive){
  if(!quote&&!archive)return null;
  const point=quote||archive;
  const venue=quote?.venue;
  const name=quote?(venue&&venue!=="—"?venue:quote.source?.replace(/ · —$/,"")):"Börse Frankfurt · XFRA";
  if(!name||name==="—"||!Number.isFinite(Date.parse(point.market_at)))return null;
  const mic=quote?venue?.match(/ · ([A-Z0-9]{4})$/)?.[1]:archive.mic;
  const kind=quote?(quote.quote_type||"Gespeicherter Kurs").replace(/^Mid \(Geld\/Brief/,"Mittelwert (Geld/Brief"):"Archiv · Letzter Handel";
  const price=fmtPrice(point.price)+" "+displayUnit(point.unit||point.currency);
  return {name,mic,tradegate:venue==="Tradegate BSX",price,kind,archive:!quote,
    market:date(point.market_at,""),captured:Number.isFinite(Date.parse(quote?.captured_at))?quote.captured_at:null};
}

function sourceMark(origin){
  const mark=document.createElement("span");
  mark.setAttribute("style","display:inline-flex;align-items:center;gap:.32rem;color:var(--accent);cursor:help;line-height:1");
  mark.title=(origin.archive?"Archivkurs":"Angezeigter Kurs")+" · "+origin.name+" · "+origin.price+" · "+origin.kind+" · "+origin.market;
  mark.setAttribute("role","img");
  mark.setAttribute("aria-label",mark.title);
  const dot=document.createElement("span");
  dot.className="volume-market-dot";
  dot.textContent="·";
  const svg=tag=>document.createElementNS("http://www.w3.org/2000/svg",tag);
  const icon=svg("svg");
  icon.setAttribute("viewBox","0 0 24 18");
  icon.setAttribute("width","22");
  icon.setAttribute("height","17");
  icon.setAttribute("aria-hidden","true");
  // A small price trace ending at a highlighted point. No directional arrow.
  const trace=svg("path");
  trace.setAttribute("d","M1 9h3l3-5 4 10 3-5h4");
  trace.setAttribute("stroke","currentColor");
  trace.setAttribute("stroke-width","1.8");
  trace.setAttribute("stroke-linejoin","round");
  trace.setAttribute("stroke-linecap","round");
  trace.setAttribute("fill","none");
  icon.append(trace);
  for(const [radius,opacity] of [[5,.24],[2.65,1]]){
    const point=svg("circle");
    for(const [k,v] of Object.entries({cx:18.5,cy:9,r:radius,opacity,fill:"currentColor"}))point.setAttribute(k,String(v));
    icon.append(point);
  }
  mark.append(dot,icon);
  return mark;
}

function paintSource(detail,origin,view){
  const key=JSON.stringify(origin);
  if(detail.sourceKey===key&&detail.sourceView===view)return;
  detail.sourceKey=key;
  detail.sourceView=view;
  detail.venueMark?.remove();
  detail.sourceOnly?.remove();
  detail.venueMark=detail.sourceOnly=null;
  if(detail.captured){
    detail.captured.parentNode.hidden=!origin?.captured;
    detail.captured.replaceChildren();
    detail.captured.setAttribute("style","display:flex;align-items:center;gap:.35rem;white-space:nowrap");
  }
  if(!origin)return;
  const matches=[...(view?.labels||[])].filter(([mic])=>origin.mic?mic===origin.mic:
    origin.tradegate&&["XGAT","XGRM","TGAT"].includes(mic));
  let label=matches.length===1?matches[0][1]:null;
  if(!label){
    // Quote-only source. Do not assign volume or invent a chart for this venue.
    const extra=document.createElement("span");
    extra.className=!origin.captured&&view?.comparison?"volume-market":"";
    extra.setAttribute("style","flex:0 0 auto;align-self:flex-start");
    label=document.createElement("span");
    label.className="volume-market-name";
    if(origin.name==="Lang & Schwarz · TradeCenter"){
      // Official ls-tc.de favicon, embedded to keep the market page independent of third-party requests.
      const logo=document.createElement("img");
      logo.width=logo.height=16;
      logo.setAttribute("style","border-radius:3px");
      logo.alt="Lang & Schwarz";
      logo.title=origin.name;
      logo.addEventListener("error",()=>{
        const short=document.createElement("span");
        short.textContent="L&S";
        short.title=origin.name;
        logo.replaceWith(short);
      },{once:true});
      logo.src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAACUUlEQVR4nI2TXWiPURzHP+ec59mLveCfYVutydQ2L4spopCXvOatvBS5U+KGC4kyZbmRO+VCcUG5WLkQpSY1RXm7ME1tScpL3Kxo2//P8zznfF38bZoJvzpXv36f3znf8/0aSeIfJQnvA5Kw1uKcHesZSRptGgPOuXHDIQSstROAAMaYIuBvm40xBC96X/YzMjxCbe10Zjc1/AKFEHT5UpcOHjypM6cuKkkShRCUZZkk6fnTPi1q266YuYJGlTBPq1cd0MveAXnvhSRtWXtIMFn1U1eoUPim0cqPFNQ6a7OgUVVRu5a07VFT/XpBnZ496ZMkRZKoqq4ginJMzVUjaeyNA/1vefP2PZEtZ+myNrofXGF4OM+dWz3Mb5tTFDWEgPeeLPN47wkhjJ3ctCmUuAgrS9+rAS6cv4pzlr37NhFFjqCANcaME84YUxQuiIaGmXR0HiFRgU+Dnzl+4hwL5m7lZlc3zjmCD+C91+5tRwUNam7cqKGhYaVpqiRJlCSJJKn77iOtXL5fjhZZWgRNun/vsbIsk/31i8IaQ2VlBVEUEccxcRwDsG7DMnoeXqfj9GGsBQzcuHYbgMg5RxyXAI40Fb0vXlNWWkIIRWMBpGmGc46hr9+RLMhSWzcD5xxRlmXk8yOA592HjyxeuGOCoQwQEJ5vgChzlezctYY0TYs3mFRRTllZFVVRBVnmQT+nfqOUludontdI59ljLGxvJct80cqDg1/I5wtYYydsH7M1UFoaU1OTAyAEYe0/svBH0E+jjQYsKtIC/8cxWGvGpfMHlXFSkZilxF8AAAAASUVORK5CYII=";
      label.append(logo);
    }else label.textContent=origin.name.split(" · ")[0];
    extra.append(label);
    (origin.captured?detail.captured:view?.comparison||detail.sourceHost).append(extra);
    detail.sourceOnly=extra;
  }
  detail.venueMark=sourceMark(origin);
  label.append(detail.venueMark);
  if(origin.captured){
    const stamp=document.createElement("time");
    stamp.dateTime=origin.captured;
    stamp.title=date(origin.captured,"");
    stamp.setAttribute("aria-label",stamp.title);
    stamp.textContent=(detail.sourceOnly?"· ":"")+compactTime(origin.captured);
    detail.captured.append(stamp);
  }
}
module.exports={quoteOrigin,paintSource};
