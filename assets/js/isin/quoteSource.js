"use strict";

const {date,fmtPrice,displayUnit}=require("./format");

// The displayed main quote owns the marker. Never infer it from volume, the
// instrument's reference market, a secondary HK conversion or the newest bar.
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
    market:date(point.market_at,""),captured:quote?.captured_at?date(quote.captured_at,""):null};
}

function sourceMark(origin){
  const icon=document.createElement("span");
  icon.textContent="◉";
  icon.title=(origin.archive?"Quelle des Archivkurses":"Quelle des angezeigten Kurses")+" · "+origin.name+" · "+origin.price+" · "+origin.market;
  icon.setAttribute("role","img");
  icon.setAttribute("aria-label",icon.title);
  icon.setAttribute("style","color:var(--accent);font-size:1rem;font-weight:600;line-height:1;cursor:help;vertical-align:middle");
  return icon;
}

function paintSource(detail,origin,labels){
  const key=JSON.stringify(origin);
  if(detail.sourceKey===key&&detail.sourceLabels===labels)return;
  detail.sourceKey=key;
  detail.sourceLabels=labels;
  detail.venueMark?.remove();
  detail.venueMark=null;
  const bar=detail.sourceBar;
  bar.replaceChildren();
  if(!origin){bar.textContent="Kursquelle · Keine eindeutige Zuordnung";return;}
  const caption=document.createElement("span"),provider=document.createElement("strong");
  caption.textContent=origin.archive?"Archivquelle":"Kursquelle";
  provider.setAttribute("style","display:inline-flex;align-items:center;gap:.35rem;color:var(--text);font-weight:600");
  provider.textContent=origin.name;
  provider.append(sourceMark(origin));
  bar.append(caption,provider);
  for(const text of [origin.price+" · "+origin.kind,"Marktzeit "+origin.market,
    origin.captured?"Erfasst "+origin.captured:null]){
    if(!text)continue;
    const field=document.createElement("span");
    field.textContent=text;
    bar.append(field);
  }
  if(!labels)return;
  const matches=[...labels].filter(([mic])=>origin.mic?mic===origin.mic:
    origin.tradegate&&["XGAT","XGRM","TGAT"].includes(mic));
  if(matches.length===1){
    detail.venueMark=sourceMark(origin);
    matches[0][1].append(detail.venueMark);
  }
}
module.exports={quoteOrigin,paintSource};
