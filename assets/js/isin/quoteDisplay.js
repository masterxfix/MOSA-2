"use strict";

const { todayInBerlin, fmtPrice, age, date } = require("./format");
const { domesticPhase, phase } = require("./marketClock");

// Daily summaries do not carry a comparable market timestamp. Receipt time is
// only a validation bound: delayed delivery must not displace a newer price.
function minuteStamp(hk,now) {
  if(hk?.kind!=="minute" || hk.mic!=="XHKG" || hk.currency!=="HKD" ||
     !Number.isFinite(hk.price) || hk.price<=0 || !Number.isInteger(hk.received))return NaN;
  const stamp=Date.parse(hk.market_at), received=hk.received*1000;
  return stamp<=received && received<=now && hk.session===todayInBerlin(stamp)
    && hk.session===todayInBerlin(now) ? stamp : NaN;
}

function euroQuote(quote) {
  return quote?.currency==="EUR" && (!quote.unit || quote.unit==="EUR") ? quote : null;
}

function newerReference(asset,quote,now) {
  const hk=asset?.hongKong;
  const stamp=minuteStamp(hk,now);
  const local=Date.parse((quote||asset?.archive)?.market_at);
  if(!Number.isFinite(stamp) || (local<=now && local>=stamp))return null;
  return {...hk,venue:"Hongkong · XHKG",quote_type:"Minutenkurs",
    captured_at:new Date(hk.received*1000).toISOString()};
}

// Keep the row model's analytics quote and every stored observation in place.
// Only the rendered amount, age, timestamp and status describe the other market.
function displayReference(row,hk,now,today,healthy) {
  const values=row[2];
  const stale=!healthy || now-Date.parse(hk.market_at)>1800000;
  row[1]=stale?"stale":"stored";
  values[2]=fmtPrice(hk.price)+" "+hk.currency;
  values[5]=date(hk.market_at,today);
  values[6]=date(hk.captured_at,today);
  values[7]=age(hk,now);
  values[9]=(stale?"Veraltet · ":"")+"Gespeichert";
  row[8]=hk;
}

// One clock per visible title. A live venue covers a pause or delayed opening
// elsewhere. An intraday gap is not another opening in the same session.
function listClock(asset,quote,now,healthy) {
  const {de,hk}=asset?.windows||{};
  const local={plan:de,state:domesticPhase(de,now,quote,healthy)};
  if(!healthy || local.state.mode==="active" || (!hk && !asset?.hongKong))return local;
  const other={plan:hk,state:phase(hk,now,minuteStamp(asset.hongKong,now),30,healthy)};
  if(other.state.mode==="active" || local.state.mode==="unknown")return other;
  if(other.state.mode==="unknown" || local.state.mode==="stale")return local;
  if(other.state.mode==="stale")return other;
  return hk.expected<de.expected?other:local;
}

module.exports={euroQuote,newerReference,displayReference,listClock};
