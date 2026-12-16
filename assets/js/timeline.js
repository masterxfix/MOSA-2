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

// Rank by distance from the active step, independent of the milestone number.
function planRank(distance) {
  return ["current", "next", "following"][distance] || "later";
}

function wirePlan(track, plan, buttons, steps, signal) {
  let preview, touched;
  const show = button => {
    if (preview === button) return;
    preview?.classList.remove("is-preview");
    preview = button;
    preview?.classList.add("is-preview");
  };
  const reset = () => {
    touched = null;
    show(null);
  };
  for (const [i, button] of buttons.entries()) {
    if (!i) {
      button.onclick = () => openTimelineDetail(steps[i]);
      continue;
    }
    // Older touch browsers deliver a MouseEvent without pointerType on click.
    let pointer;
    button.onpointerdown = e => { pointer = e.pointerType; };
    button.onpointerenter = e => {
      if (e.pointerType === "mouse") {
        touched = null;
        show(button);
      }
    };
    button.onpointerleave = e => {
      if (e.pointerType === "mouse" && !plan.contains(e.relatedTarget)) reset();
    };
    button.onfocus = () => {
      if (button.matches(":focus-visible")) show(button);
    };
    button.onclick = e => {
      // First tap previews, second tap opens the existing roadmap detail.
      const input = e.pointerType || (e.detail ? pointer : "");
      pointer = null;
      if ((input === "touch" || input === "pen") && touched !== button) {
        touched = button;
        show(button);
        return;
      }
      reset();
      openTimelineDetail(steps[i]);
    };
  }
  plan.addEventListener("pointerleave", e => {
    if (e.pointerType === "mouse" && !plan.contains(e.relatedTarget)) reset();
  });
  plan.addEventListener("focusout", e => {
    if (!plan.contains(e.relatedTarget)) reset();
  });
  track.addEventListener("keydown", e => {
    if (e.key === "Escape") reset();
  });
  document.addEventListener("pointerdown", e => {
    if (!plan.contains(e.target)) reset();
  }, { signal });
}

function timelineTasks(track, focus) {
  const milestone = focus?.querySelector(".eyebrow")?.textContent.split(" · ")[0].trim();
  if (!milestone) return;
  const list = document.createElement("div");
  list.className = "timeline-tasks";
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", "Unteraufgaben " + milestone);
  const current = focus.querySelector("h3")?.textContent.split(" · ")[0].trim();
  for (const heading of focus.querySelectorAll("p > strong:first-child")) {
    const title = heading.textContent.trim();
    const id = title.split(" · ")[0];
    if (!id.startsWith(milestone + ".") || !/^M\d+\.\d+$/.test(id)) continue;
    const target = heading.parentElement;
    const done = target.classList.contains("task-done");
    const active = !done && id === current;
    const state = done ? "OK" : active ? "In Arbeit" : "Offen";
    const button = document.createElement("button");
    button.type = "button";
    button.className = done ? "is-done" : active ? "is-active" : "";
    button.title = title + " · " + state;
    button.setAttribute("aria-label", button.title);
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    if (done) icon.textContent = "✓";
    button.append(id, icon);
    button.onclick = () => openTimelineDetail(target);
    list.append(button);
  }
  if (list.childElementCount) track.append(list);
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
    timelineTasks(track, steps[0]);
    const plan = document.createElement("div");
    plan.className = "timeline-plan";
    const rest = document.createElement("div");
    rest.className = "plan-rest";
    const buttons = steps.map((target, i) => {
      const { event, note } = target.dataset;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "timeline-step " + planRank(i);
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
      if (i > 0) {
        button.setAttribute("aria-label", [number, status, event, note].filter(Boolean).join(" · "));
        const marker = document.createElement("i");
        marker.setAttribute("aria-hidden", "true");
        marker.textContent = number.replace(/^M/, "");
        button.append(marker);
      }
      if (i === 1 || i > 2) button.classList.add("below");
      button.tabIndex = i === 0 ? 0 : -1;
      const title = document.createElement("b");
      title.textContent = event;
      label.append(stamp, title);
      if (note) {
        const description = document.createElement("em");
        description.textContent = note;
        label.append(description);
      }
      if (i === 2) {
        stamp.textContent = number;
        const state = document.createElement("em");
        state.textContent = " · " + status;
        stamp.append(state);
      }
      button.prepend(label);
      (i === 0 ? track : i === 1 ? plan : rest).append(button);
      return button;
    });
    if (rest.childElementCount) plan.append(rest);
    track.append(plan);
    this.replaceChildren(track);
    let selected = 0;
    wirePlan(track, plan, buttons, steps, this.lifecycle.signal);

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
    });
  }

  disconnectedCallback() {
    this.lifecycle.abort();
  }
});
