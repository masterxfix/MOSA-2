"use strict";

const { todayInBerlin } = require("./format");
const { compareTimestamp } = require("./quotes");

// Keep the exact server revision separate from the running display clock.
// Normalise the fractional part before comparing (MySQL supplies microseconds).
function revision(value) {
  if(typeof value!=="string")return null;
  const match=/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?Z$/.exec(value);
  if(!match)return null;
  const stamp=match[1]+"T"+match[2]+"."+(match[3]||"").padEnd(6,"0")+"Z";
  const ms=Date.parse(stamp);
  if(!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,23)!==stamp.slice(0,23))return null;
  return {stamp,asOf:ms};
}

function acceptRevision(store,value,required) {
  const next=revision(value);
  if(!next && (required || store.marketClock || value!=null))throw Error("INVALID_REVISION");
  if(store.marketClock && compareTimestamp(next.stamp,store.marketClock.stamp)<=0)
    throw Error("OLD_REVISION");
  return next;
}

// A failed read must never count as a successful registry verification.
function displayable(store) {
  return store.storedStatus==="ok" || Boolean(store.retainLast && store.marketClock);
}

const stampFormat=new Intl.DateTimeFormat("de-DE",{
  timeZone:"Europe/Berlin",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"
});
function readNotice(store,problem) {
  if(!problem)return "";
  if(problem==="access")return "Zugriff unterbrochen · Aktualisierung angehalten. Bitte Zugang prüfen und Ansicht neu öffnen.";
  const stamp=ms=>stampFormat.format(ms)+" Uhr";
  const volume=store.lastVolume?.asOf;
  if(problem==="volume")return volume ?
    "Volumen und Handelsdruck veraltet · Letzter vollständiger Abruf "+stamp(volume) :
    "Volumen und Handelsdruck unvollständig · Automatischer Neuversuch";
  const reason=problem==="old"?"Ältere oder doppelte Antwort verworfen":
    problem==="timeout"?"Zeitüberschreitung":"Abruf fehlgeschlagen";
  if(!store.marketClock)return reason+" · Noch kein bestätigter Datenstand";
  const last=store.marketClock.asOf;
  const extra=!volume ? " · Volumen unvollständig" :
    volume!==last ? " · Volumen und Handelsdruck "+stamp(volume) : "";
  const label=volume===last?"Kurse, Depot und Volumen veraltet":"Kurse und Depot veraltet";
  return label+" · Letzter erfolgreicher Abruf "+stamp(last)+extra+" · "+reason;
}

// A ring, its table cells and pressure readings belong to one coherent batch.
// Never reuse it across a Berlin day boundary, listing edit or watchlist change.
function volumeScope(store) {
  const ids=Array.from(store.registeredAssets,([isin,a])=>isin+"/"+(a.tracking||"")).sort();
  return todayInBerlin(store.marketClock.asOf)+"|"+ids.join("|");
}

module.exports={acceptRevision,displayable,readNotice,volumeScope};
