"use strict";

const clock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
const price=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:3});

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
  return {amount,short,info,full:"Hongkong · "+ref.symbol+" · "+amount+" · "+info+volume+" · DataCedar"};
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
  native.textContent=label.amount;
  when.setAttribute("style","display:block;color:var(--muted);font-size:.68rem;font-weight:400");
  when.textContent=label.short;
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
module.exports={hongKongLabel,paintHongKong,paintHongKongDetail};
