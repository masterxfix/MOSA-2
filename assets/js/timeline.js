// The detail elements are the source of truth, including after a Main swap.
customElements.define("m2-timeline", class extends HTMLElement {
  connectedCallback() {
    const targets = [...this.parentElement.querySelectorAll("[data-event]")];
    const past = targets.filter(t => t.dataset.date)
      .sort((a, b) => a.dataset.date.localeCompare(b.dataset.date));
    const steps = [...past, ...targets.filter(t => !t.dataset.date)];
    const current = past.length;
    const track = document.createElement("div");
    track.className = "timeline-track";
    track.tabIndex = -1;
    const buttons = steps.map((target, i) => {
      const { date, event, note } = target.dataset;
      const button = document.createElement("button");
      button.type = "button";
      const label = document.createElement("span");
      const stamp = document.createElement(date ? "time" : "small");
      if (date) {
        button.className = "is-past";
        stamp.dateTime = date;
        stamp.textContent = date.split("-").reverse().join(".");
        button.title = [event, note].filter(Boolean).join(" · ");
        button.setAttribute("aria-label", [stamp.textContent, event, "Abgeschlossen", note].filter(Boolean).join(" · "));
      } else {
        const number = target.firstElementChild.textContent.trim().split(" · ")[0];
        const status = i === current ? "Jetzt" : target.lastElementChild.textContent;
        stamp.textContent = number + " · " + status;
      }
      if (i === current) button.setAttribute("aria-current", "step");
      if ((i - current) % 2) button.classList.add("below");
      button.tabIndex = i === current ? 0 : -1;
      const title = document.createElement("b");
      title.textContent = event;
      label.append(stamp, title);
      if (note && !date) label.append(document.createTextNode(note));
      button.append(label);
      track.append(button);
      return button;
    });
    this.replaceChildren(track);
    let selected = current;
    const center = () => {
      const button = buttons[selected];
      if (button) track.scrollLeft = button.offsetLeft + (button.offsetWidth - track.clientWidth) / 2;
    };
    // Keep off-screen neighbours from leaking half a word at the edges.
    this.visibility = new IntersectionObserver(entries => {
      for (const entry of entries) {
        entry.target.classList.toggle("clipped", entry.intersectionRatio < .99);
      }
    }, { root: track, threshold: .99 });
    for (const button of buttons) this.visibility.observe(button.firstElementChild);
    this.observer = new ResizeObserver(center);
    this.observer.observe(track);
    center();

    track.onkeydown = e => {
      const i = buttons.indexOf(e.target);
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: buttons.length - 1 }[e.key];
      if (!Number.isInteger(next)) return;
      e.preventDefault();
      buttons[next]?.focus({ preventScroll: true });
    };
    track.addEventListener("focusin", e => {
      const i = buttons.indexOf(e.target);
      if (i < 0) return;
      buttons[selected].tabIndex = -1;
      selected = i;
      buttons[i].tabIndex = 0;
      if (e.target.matches(":focus-visible")) center();
    });

    // Leave touch panning native. A mouse drag must not activate a step.
    let start, dragged = false;
    track.onpointerdown = e => {
      dragged = false;
      if (e.pointerType === "mouse" && e.button === 0) {
        start = { x: e.clientX, left: track.scrollLeft };
      }
    };
    track.onpointermove = e => {
      if (!start || !(e.buttons & 1)) return;
      const distance = start.x - e.clientX;
      if (Math.abs(distance) < 5 && !dragged) return;
      dragged = true;
      track.setPointerCapture(e.pointerId);
      track.scrollLeft = start.left + distance;
    };
    track.onpointerup = track.onpointercancel = () => { start = null; };
    track.onclick = e => {
      if (dragged && e.detail) return;
      const target = steps[buttons.indexOf(e.target.closest("button"))];
      if (!target) return;
      const details = target.closest("details");
      if (details) details.open = true;
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    };
  }

  disconnectedCallback() {
    this.observer.disconnect();
    this.visibility.disconnect();
  }
});
