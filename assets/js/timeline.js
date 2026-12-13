// Derive the date from the same project clock on every device, even across DST.
function milestoneTiming(start, now = new Date()) {
  const zone = "Europe/Berlin";
  const date = new Date(start);
  if (!Number.isFinite(date.getTime()) || date > now) return null;
  const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
  const day = value => Date.parse(calendar.format(value) + "T00:00:00Z");
  const elapsed = (day(now) - day(date)) / 86400000;
  const stamp = date.toLocaleDateString("de-DE", { timeZone: zone, dateStyle: "short" });
  const clock = date.toLocaleTimeString("de-DE", { timeZone: zone, timeStyle: "short" });
  return { stamp, clock, duration: elapsed + (elapsed === 1 ? " Tag" : " Tage") };
}

function showMilestoneTime(button, start, signal) {
  const info = document.createElement("time");
  info.className = "milestone-time";
  const days = document.createElement("strong");
  button.append(info);
  let timer;
  function refresh() {
    clearTimeout(timer);
    const now = new Date();
    const timing = milestoneTiming(start, now);
    if (!timing) {
      info.textContent = "Start offen";
      return;
    }
    if (!info.dateTime) {
      info.dateTime = start;
      info.title = "Start in Berliner Zeit";
      info.append("Start " + timing.stamp + " · " + timing.clock + " Uhr", days);
    }
    if (days.textContent !== timing.duration) days.textContent = timing.duration;
    // Berlin midnight always falls on a full UTC hour. Recheck on tab resume too.
    timer = setTimeout(refresh, 3600000 - now.getTime() % 3600000 + 50);
  }
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  document.addEventListener("visibilitychange", refresh, { signal });
  window.addEventListener("pageshow", refresh, { signal });
  refresh();
}

function openTimelineDetail(target) {
  const details = target.closest("details");
  if (details) details.open = true;
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
}

function timelineArchive(track, past) {
  if (!past.length) return null;
  const toggle = document.createElement("button");
  toggle.className = "archive-toggle";
  toggle.type = "button";
  const count = document.createElement("b");
  count.textContent = past.length;
  const label = document.createElement("span");
  label.textContent = "Abgeschlossen";
  toggle.append(label, count);
  toggle.setAttribute("aria-label", "Abgeschlossen · " + past.length);

  const panel = document.createElement("div");
  panel.className = "archive-panel";
  panel.id = track.id + "-archive";
  toggle.setAttribute("aria-controls", panel.id);
  const list = document.createElement("div");
  list.className = "archive-list";
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", "Abgeschlossene Schritte");
  for (const target of past) {
    const { date, event, note } = target.dataset;
    const item = document.createElement("button");
    item.type = "button";
    const stamp = document.createElement("time");
    stamp.dateTime = date;
    stamp.textContent = date.split("-").reverse().join(".");
    const title = document.createElement("b");
    title.textContent = event;
    item.append(stamp, title);
    if (note) item.append(document.createTextNode(note));
    item.onclick = () => openTimelineDetail(target);
    list.append(item);
  }
  panel.append(list);
  track.append(toggle, panel);
  function expand(open) {
    toggle.setAttribute("aria-expanded", String(open));
    panel.inert = !open;
    if (open) list.scrollTop = 0;
  }
  expand(false);
  toggle.onclick = () => expand(panel.inert);
  toggle.onkeydown = e => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (panel.inert) expand(true);
      list.firstElementChild.focus({ preventScroll: true });
    }
  };
  track.addEventListener("keydown", e => {
    if (e.key !== "Escape" || panel.inert) return;
    if (panel.contains(e.target)) toggle.focus({ preventScroll: true });
    expand(false);
  });
  return toggle;
}

// The detail elements are the source of truth, including after a Main swap.
customElements.define("m2-timeline", class extends HTMLElement {
  connectedCallback() {
    this.lifecycle = new AbortController();
    const targets = [...this.parentElement.querySelectorAll("[data-event]")];
    const past = targets.filter(t => t.dataset.date)
      .sort((a, b) => b.dataset.date.localeCompare(a.dataset.date));
    const steps = targets.filter(t => !t.dataset.date);
    const track = document.createElement("div");
    track.className = "timeline-track";
    track.id = "timeline-" + (this.parentElement.id || "overview");
    const archive = timelineArchive(track, past);
    const plan = document.createElement("div");
    plan.className = "timeline-side timeline-plan";
    plan.tabIndex = -1;
    const buttons = steps.map((target, i) => {
      const { event, note } = target.dataset;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "timeline-step";
      const label = document.createElement("span");
      const stamp = document.createElement("small");
      const number = target.firstElementChild.textContent.trim().split(" · ")[0];
      const status = i === 0 ? "Jetzt" : target.lastElementChild.textContent;
      stamp.textContent = number + " · " + status;
      if (i === 0) {
        button.setAttribute("aria-current", "step");
        const start = target.querySelector("time[id='start-" + number + "']")?.dateTime;
        showMilestoneTime(button, start, this.lifecycle.signal);
      }
      if (i % 2) button.classList.add("below");
      button.tabIndex = i === 0 ? 0 : -1;
      const title = document.createElement("b");
      title.textContent = event;
      label.append(stamp, title);
      if (note) label.append(document.createTextNode(note));
      button.prepend(label);
      (i === 0 ? track : plan).append(button);
      return button;
    });
    track.append(plan);
    this.replaceChildren(track);
    let selected = 0;
    const reveal = () => {
      const button = buttons[selected];
      if (selected === 0) plan.scrollLeft = 0;
      else if (button) plan.scrollLeft = button.offsetLeft + (button.offsetWidth - plan.clientWidth) / 2;
    };
    this.visibility = new IntersectionObserver(entries => {
      for (const entry of entries) {
        entry.target.classList.toggle("clipped", entry.intersectionRatio < .99);
      }
    }, { root: track, threshold: .99 });
    for (const button of buttons.slice(1)) this.visibility.observe(button.firstElementChild);
    this.observer = new ResizeObserver(reveal);
    this.observer.observe(track);
    reveal();

    track.onkeydown = e => {
      const i = buttons.indexOf(e.target);
      if (i < 0 && e.target !== archive) return;
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: archive ? -1 : 0, End: buttons.length - 1 }[e.key];
      if (!Number.isInteger(next)) return;
      e.preventDefault();
      (next === -1 ? archive : buttons[next])?.focus({ preventScroll: true });
    };
    track.addEventListener("focusin", e => {
      const i = buttons.indexOf(e.target);
      if (i < 0) return;
      buttons[selected].tabIndex = -1;
      selected = i;
      buttons[i].tabIndex = 0;
      if (e.target.matches(":focus-visible")) reveal();
    });

    let start, dragged = false;
    track.onpointerdown = e => {
      dragged = false;
      const rail = e.target.closest(".timeline-side");
      if (rail && e.pointerType === "mouse" && e.button === 0) {
        start = { rail, x: e.clientX, left: rail.scrollLeft };
      }
    };
    track.onpointermove = e => {
      if (!start || !(e.buttons & 1)) return;
      const distance = start.x - e.clientX;
      if (Math.abs(distance) < 5 && !dragged) return;
      dragged = true;
      start.rail.setPointerCapture(e.pointerId);
      start.rail.scrollLeft = start.left + distance;
    };
    track.onpointerup = track.onpointercancel = () => { start = null; };
    track.onclick = e => {
      if (dragged && e.detail) return;
      const target = steps[buttons.indexOf(e.target.closest(".timeline-step"))];
      if (target) openTimelineDetail(target);
    };
  }

  disconnectedCallback() {
    this.lifecycle.abort();
    this.observer.disconnect();
    this.visibility.disconnect();
  }
});
