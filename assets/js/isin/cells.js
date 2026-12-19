"use strict";

const { date, fmtPrice } = require("./format");
function courseTrend(quote) {
  const points = quote?.history;
  if (!Array.isArray(points) || points.length < 2) return null;
  const first = Number(points[0][1]), last = Number(points[points.length - 1][1]);
  return first > 0 && last > 0 ? Math.sign(last - first) : null;
}
function paintTrend(cell, quote) {
  const trend = courseTrend(quote);
  const label = trend === null ? "Zu wenige Kursdaten" : ["Bärisch","Neutral","Bullisch"][trend + 1];
  if (cell.dataset.trend === label) return;
  cell.dataset.trend = label;
  cell.title = "Angezeigter Kursverlauf · " + label;
  cell.setAttribute("aria-label", cell.title);
  cell.textContent = trend === null ? "—" : label;
  if (trend === null) return;
  const arrow = document.createElement("span");
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = ["↘", "→", "↗"][trend + 1];
  cell.append(arrow);
}
function paintNumericText(cell, label, unit) {
  const previous = cell.textContent;
  const sameUnit = cell.dataset.numericUnit === unit;
  if (!sameUnit) cell.dataset.numericUnit = unit;
  if (previous === label) return;
  // Keep numbers associated with their labels when a bid, ask or spread disappears.
  const token = /([+-]?[0-9][0-9.]*(?:,[0-9]+)?)/g;
  const parts = label.split(token), old = previous.split(token);
  if (!window.MosaRollingNumber || !sameUnit || parts.length !== old.length || parts.some((part, i) => i % 2 === 0 && part !== old[i])) {
    cell.textContent = label;
    return;
  }
  cell.replaceChildren();
  parts.forEach((part, i) => {
    if (i % 2) window.MosaRollingNumber.number(cell, part, old[i]);
    else if (part) cell.append(document.createTextNode(part));
  });
}
// Match the rounded minute shown in the table, including age-only refreshes.
function paintAge(cell, label) {
  let badge = cell.firstElementChild;
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "market-age";
    cell.replaceChildren(badge);
  }
  const minutes = Number.parseInt(label, 10);
  const level = minutes > 5 ? "late" : minutes > 4 ? "warning" : null;
  if (level && badge.dataset.ageLevel !== level) badge.dataset.ageLevel = level;
  if (!level && badge.dataset.ageLevel) delete badge.dataset.ageLevel;
  paintNumericText(badge, label, "Min.");
}
function paintPrice(cell, value, direction, archive=false) {
  if (cell.dataset.priceLabel === value && (cell.dataset.archive==="true")===archive) return;
  if(archive)cell.dataset.archive="true";
  else delete cell.dataset.archive;
  const previous = cell.dataset.priceLabel || "";
  const [oldAmount, oldUnit] = previous.split(" ");
  const [oldWhole, oldFraction = ""] = oldAmount.split(",");
  cell.dataset.priceLabel = value;
  if (value === "—") {
    cell.textContent = value;
    cell.setAttribute("aria-label", value);
    return;
  }
  const split = value.indexOf(" ");
  const [whole, fraction] = value.slice(0, split).split(",");
  const amount = document.createElement("span");
  amount.className = "market-amount";
  amount.setAttribute("aria-hidden", "true");
  const integer = document.createElement("span");
  const roll = oldUnit === value.slice(split + 1) && (direction === "up" || direction === "down") ? direction : "";
  const decimals = document.createElement("sup");
  if (roll && window.MosaRollingNumber && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    amount.dataset.priceLens = "";
    amount.addEventListener("animationend", event => {
      if (event.target === amount && event.animationName === "market-lens-close") {
        delete amount.dataset.priceLens;
      }
    });
    window.MosaRollingNumber.digits(integer, whole, oldWhole, roll, true);
    window.MosaRollingNumber.digits(decimals, fraction, oldFraction, roll, false);
  } else {
    integer.textContent = whole;
    decimals.textContent = fraction;
  }
  const unit = document.createElement("small");
  unit.textContent = value.slice(split + 1);
  amount.append(integer, decimals, unit);
  cell.setAttribute("aria-label", archive?value+" · Archivkurs":value);
  cell.replaceChildren(amount);
  if(archive){
    const flag=document.createElement("small");
    flag.textContent="Archiv";
    flag.setAttribute("style","display:block;color:var(--muted);font-size:.68rem;font-weight:400");
    cell.append(flag);
  }
}
// Do not interpolate across intraday outages beyond the 30-minute freshness window.
function daySegments(points, coords) {
  const segments = [];
  for (let i=0; i<points.length; i++) {
    if (!i || points[i][0]-points[i-1][0]>1800) segments.push([]);
    segments.at(-1).push(coords[i]);
  }
  return segments;
}
function paintHistory(cell, points) {
  const signature = JSON.stringify(points || []);
  if (cell.dataset.history === signature) return;
  cell.dataset.history = signature;
  if (!points || points.length < 2) {
    cell.textContent = "—";
    cell.title = "Zu wenige gespeicherte Kurse";
    return;
  }
  const prices = points.map(point => Number(point[1]));
  const low = Math.min(...prices), high = Math.max(...prices);
  const first = points[0][0], last = points[points.length - 1][0];
  const coords = points.map(([time], i) => [
    last === first ? 2 + 60 * i / (points.length - 1) : 2 + 60 * (time - first) / (last - first),
    high === low ? 12 : 22 - 20 * (prices[i] - low) / (high - low)
  ]);
  const element = name => document.createElementNS("http://www.w3.org/2000/svg", name);
  const svg = element("svg");
  svg.setAttribute("width", "64");
  svg.setAttribute("height", "24");
  svg.setAttribute("viewBox", "0 0 64 24");
  const segments = daySegments(points, coords);
  for (const segment of segments) {
    const line = element("polyline");
    const path = segment.length===1 ? [segment[0], segment[0]] : segment;
    line.setAttribute("points", path.map(pair => pair.map(value => value.toFixed(2)).join(",")).join(" "));
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", "currentColor");
    line.setAttribute("stroke-width", "1.25");
    line.setAttribute("stroke-linecap", "round");
    svg.append(line);
  }
  const dot = element("circle");
  dot.setAttribute("cx", "62");
  dot.setAttribute("cy", coords[coords.length - 1][1]);
  dot.setAttribute("r", "1.8");
  dot.setAttribute("fill", prices.at(-1) > prices[0] ? "#52d397" : prices.at(-1) < prices[0] ? "#ff858d" : "currentColor");
  cell.title = points.length + " gespeicherte Kurse · " + date(new Date(first * 1000).toISOString())
    + " – " + date(new Date(last * 1000).toISOString()) + " · " + fmtPrice(points[0][1]) + " → " + fmtPrice(points.at(-1)[1]);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", cell.title);
  svg.append(dot);
  cell.replaceChildren(svg);
}

module.exports = { daySegments, courseTrend, paintTrend, paintNumericText, paintAge, paintPrice, paintHistory };
