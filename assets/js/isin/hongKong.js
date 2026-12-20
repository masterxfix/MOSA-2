"use strict";

const clock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
const price=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:3});

const percent=new Intl.NumberFormat("de-DE",{style:"percent",signDisplay:"exceptZero",minimumFractionDigits:2,maximumFractionDigits:2});
const euros=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:4});
const dayLabel=day=>day.slice(8)+"."+day.slice(5,7)+".";
const money=value=>euros.format(value)+" €";
const pct=value=>Number.isFinite(value)?percent.format(value):"—";
function localGap(ref,quote){
  if(!(ref?.eur>0)||!Number.isFinite(ref.eur)||!(quote?.price>0)||quote.currency!=="EUR"||
     (quote.unit&&quote.unit!=="EUR")||!/(Tradegate|Lang & Schwarz|Frankfurt|gettex|XETR|XFRA)/i.test(quote.venue||quote.mic||""))return null;
  return ref.eur/Number(quote.price)-1;
}
function hongKongLabel(ref) {
  if(ref?.mic!=="XHKG" || ref.currency!=="HKD" || !(ref.price>0) || !Number.isFinite(ref.price))return null;
  const minute=ref.kind==="minute",stamp=Date.parse(ref.market_at);
  if(minute ? !Number.isFinite(stamp)||!Number.isInteger(ref.age)||ref.age<0 : ref.kind!=="daily")return null;
  const amount=price.format(ref.price)+" HKD";
  const date=ref.session.slice(8)+"."+ref.session.slice(5,7)+".";
  const time=minute?clock.format(stamp):"";
  const short=minute?time+" · "+ref.age+" Min.":date+" Schluss";
  const info=minute?"Minutenkurs · "+date+" "+time+" Uhr (Berlin) · "+ref.age+" Min. alt":"Schlusskurs · "+date;
  const volume=Number.isSafeInteger(ref.pieces)?" · "+(minute?"Minute":"Tag")+" "+ref.pieces.toLocaleString("de-DE")+" Stück":"";
  const arrow=({1:"↗","-1":"↘",0:"→"})[ref.trend]||"";
  const converted=ref.eur>0?"≈ "+money(ref.eur):amount;
  const move=Number.isFinite(ref.change)?pct(ref.change):"";
  const prior=ref.base>0?" · Schluss "+dayLabel(ref.base_day)+" "+price.format(ref.base)+" HKD · "+move:"";
  const fx=ref.eur>0?" · "+converted+" · EZB "+dayLabel(ref.fixing)+" 1 € = "+euros.format(ref.fx)+" HKD":" · Kein aktueller EZB-Kurs";
  const gap=Number.isFinite(ref.gap)?" · Abstand zum angezeigten EUR-Kurs "+pct(ref.gap):"";
  const trend=arrow?" · zur Vorminute "+arrow:"";
  return {amount,short,info,converted,move,arrow,full:"Hongkong · "+ref.symbol+" · "+amount+" · "+info+trend+prior+volume+fx+gap+" · DataCedar"};
}

function paintHongKong(cell,ref) {
  const prior=cell.querySelector("[data-hk-price]");
  if(!ref&&!prior)return;
  prior?.remove();
  const base=cell.dataset.priceLabel+(cell.dataset.archive==="true"?" · Archivkurs":"");
  const label=hongKongLabel(ref);
  cell.setAttribute("aria-label",base+(label?" · "+label.full:""));
  if(!label)return;
  const native=document.createElement("span"), when=document.createElement("span");
  native.dataset.hkPrice="";
  native.title=label.full;
  native.setAttribute("style","display:block;margin-top:3px;font-size:.76rem;line-height:1.3;color:var(--accent);font-weight:500");
  native.textContent="HK "+label.converted;
  const change=document.createElement("span");
  change.setAttribute("style","display:block;font-size:.72rem;font-weight:500");
  change.textContent=[label.move,label.arrow].filter(Boolean).join(" ");
  if(change.textContent)native.append(change);
  when.setAttribute("style","display:block;color:var(--muted);font-size:.68rem;font-weight:400");
  when.textContent=label.short;
  if(Number.isFinite(ref.gap)){
    const gap=document.createElement("span");
    gap.setAttribute("style","display:block;font-size:.68rem;color:var(--muted);font-weight:400");
    gap.textContent="Abst. "+pct(ref.gap);
    native.append(gap);
  }
  native.append(when);
  cell.append(native);
}

function paintHongKongDetail(detail,ref) {
  const label=hongKongLabel(ref);
  if(!label){detail.hk?.remove();delete detail.hk;return;}
  if(!detail.hk){
    detail.hk=document.createElement("div");
    detail.hk.setAttribute("style","flex-basis:100%;font-size:.78rem;line-height:1.5;font-weight:400");
    detail.panel.querySelector(".market-detail-facts").append(detail.hk);
  }
  detail.hk.textContent=label.full;
}
module.exports={money,pct,clock,dayLabel,localGap,hongKongLabel,paintHongKong,paintHongKongDetail};
