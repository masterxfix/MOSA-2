(function () {
  "use strict";

  function text(parent, value) {
    if (value) parent.append(document.createTextNode(value));
  }

  // Compare integer places from the right and decimal places from the left.
  function digits(parent, next, previous, direction, alignRight) {
    if (!direction || next === previous || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      parent.textContent = next;
      return;
    }
    const length = Math.max(next.length, previous.length);
    const align = value => alignRight ? value.padStart(length) : value.padEnd(length);
    const from = align(previous), to = align(next);
    for (let i = 0; i < length; i++) {
      const old = from[i].trim(), digit = to[i].trim();
      if (old === digit || old === "." || digit === ".") {
        text(parent, digit);
        continue;
      }
      const slot = document.createElement("span");
      slot.className = "rolling-digit";
      slot.dataset.roll = direction;
      const face = document.createElement("span");
      face.dataset.from = old;
      face.textContent = digit;
      slot.append(face);
      if (!digit) slot.dataset.leaving = "";
      const settle = () => {
        if (slot.parentNode !== parent) return;
        if (digit) parent.insertBefore(document.createTextNode(digit), slot);
        slot.remove();
      };
      face.addEventListener("animationend", settle, {once: true});
      face.addEventListener("animationcancel", settle, {once: true});
      parent.append(slot);
    }
  }

  function number(parent, next, previous) {
    const numeric = str => Number(str.replaceAll(".", "").replace(",", "."));
    const direction = previous && next !== previous ? (numeric(next) > numeric(previous) ? "up" : "down") : "";
    // Roll negative returns by their signed change; the sign itself is a static label.
    const sign = /^[+-]/;
    text(parent, next.match(sign)?.[0] || "");
    const [whole, fraction = ""] = next.replace(sign, "").split(",");
    const [oldWhole, oldFraction = ""] = previous.replace(sign, "").split(",");
    const integer = document.createElement("span");
    digits(integer, whole, oldWhole, direction, true);
    parent.append(integer);
    if (fraction) text(parent, ",");
    const decimals = document.createElement("span");
    digits(decimals, fraction, oldFraction, direction, false);
    parent.append(decimals);
  }

  window.MosaRollingNumber = {digits, number};
}());
