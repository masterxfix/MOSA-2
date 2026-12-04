(() => {
  "use strict";
  const key = "m2-display-mode";
  const modes = ["graphite", "warm", "night", "wallstreet"];
  function apply(value) {
    const mode = modes.includes(value) ? value : "graphite";
    document.documentElement.dataset.display = mode;
    const select = document.querySelector("[data-display-mode]");
    if (select) select.value = mode;
  }
  try { apply(localStorage.getItem(key)); } catch { apply("graphite"); }
  document.addEventListener("DOMContentLoaded", () => {
    const select = document.querySelector("[data-display-mode]");
    if (!select) return;
    select.value = document.documentElement.dataset.display;
    select.addEventListener("change", () => {
      apply(select.value);
      try { localStorage.setItem(key, select.value); } catch { /* Available for this visit. */ }
    });
  });
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
})();
