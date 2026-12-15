"use strict";

const volumeFormat = new Intl.NumberFormat("de-DE", {maximumFractionDigits:8});
const priceFormat=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:10});
const dateFormat=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",dateStyle:"short",timeStyle:"medium"});
const clockFormat=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",timeStyle:"medium"});
const berlinDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit"});
const fmtPrice = p => {
  if (typeof p==="number") return Number.isFinite(p) && p>=0 ? priceFormat.format(p) : "—";
  const num=Number(p);
  return typeof p==="string" && /^\d+(?:\.\d{1,12})?$/.test(p) && Number.isFinite(num)
    ? priceFormat.format(num) : "—";
};
function todayInBerlin(now=Date.now()) {
  return berlinDay.format(now);
}
function date(value, today = todayInBerlin()) {
  const stamp=Date.parse(value);
  if(!Number.isFinite(stamp))return "—";
  // The same calendar day in Berlin needs only the clock time.
  // Previous-day data still gets its date even at age 0 min around midnight.
  const sameBerlinDay=berlinDay.format(stamp)===today;
  return (sameBerlinDay?clockFormat:dateFormat).format(stamp)+" Uhr";
}
function age(quote, now=Date.now()) {
  const stamp=Date.parse(quote.market_at);
  return Number.isFinite(stamp) ? String(Math.max(0,Math.round((now-stamp)/60000)))+" Min." : "—";
}
const displayUnit = unit => unit === "EUR" ? "€" : unit;
const spreadPercentFormat = new Intl.NumberFormat("de-DE",{maximumFractionDigits:2});
function quoteTerms(quote, fallback) {
  if (!quote) return fallback;
  const bid = fmtPrice(quote.bid), ask = fmtPrice(quote.ask);
  const hasBid = bid !== "—" && Number(quote.bid) > 0;
  const hasAsk = ask !== "—" && Number(quote.ask) > 0;
  if (!hasBid && !hasAsk) return fallback;
  const unit = displayUnit(quote.unit || quote.currency);
  const sides = [];
  if (hasBid) sides.push("Geld " + bid);
  if (hasAsk) sides.push("Brief " + ask);
  const firstLine = (unit === "€" ? "" : fallback.split(" · ")[0] + " · ") + sides.join(" / ");
  if (!hasBid || !hasAsk || Number(quote.ask) < Number(quote.bid)) return firstLine;
  const spread = Number(quote.ask) - Number(quote.bid);
  const mid = (Number(quote.ask) + Number(quote.bid)) / 2;
  const percent = spread / mid * 100;
  const relative = percent > 0 && percent < 0.005 ? "< 0,01" : spreadPercentFormat.format(percent);
  return firstLine + "\nSpread " + priceFormat.format(spread) + (unit === "€" ? "" : " " + unit) + " · " + relative + " %";
}
const chartDate=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",day:"2-digit",month:"2-digit",year:"2-digit"});
const focusPercent=new Intl.NumberFormat("de-DE",{style:"percent",maximumFractionDigits:2,signDisplay:"exceptZero"});
const axisClock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
const weekDays=["Montag","Dienstag","Mittwoch","Donnerstag","Freitag"];

module.exports = { todayInBerlin, volumeFormat, priceFormat, fmtPrice, date, age, displayUnit, quoteTerms, chartDate, focusPercent, axisClock, weekDays };
