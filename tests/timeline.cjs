const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const ctx = { customElements: { define() {} }, HTMLElement: class {} };
vm.runInNewContext(read("assets/js/timeline.js"), ctx);
const timing = (start, now) => ctx.milestoneTiming(start, new Date(now));

test("current milestone has its own timestamp with a UTC offset", () => {
  const overview = read("assets/main-overview.html");
  const focus = overview.match(/<section class="road-focus"[\s\S]*?<\/section>/)[0];
  const id = focus.match(/(M\d+) · In Arbeit/)[1];
  const stamp = focus.match(/<time id="start-(M\d+)" datetime="([^"]+)"/);
  assert.equal(stamp[1], id);
  assert.match(stamp[2], /(?:Z|[+-]\d\d:\d\d)$/);
  assert.ok(Number.isFinite(Date.parse(stamp[2])));
});

test("Berlin calendar days, including the first midnight in a tab left open", () => {
  const start = "2026-12-12T14:27:51Z";
  const first = timing(start, "2026-12-12T22:59:59Z");
  assert.equal(first.stamp, "12.12.26");
  assert.equal(first.clock, "15:27");
  assert.equal(first.duration, "0 Tage");
  assert.equal(timing(start, "2026-12-12T23:00:00Z").duration, "1 Tag");
  assert.equal(timing(start, "2026-12-13T23:00:00Z").duration, "2 Tage");
});

test("the 23-hour and 25-hour days each count once", () => {
  assert.equal(timing("2026-03-29T00:00:00+01:00", "2026-03-30T00:00:00+02:00").duration, "1 Tag");
  assert.equal(timing("2026-10-25T00:00:00+02:00", "2026-10-25T23:59:59+01:00").duration, "0 Tage");
  assert.equal(timing("2026-10-25T00:00:00+02:00", "2026-10-26T00:00:00+01:00").duration, "1 Tag");
});

test("next milestone uses its own start, no fabricated date for a planned step", () => {
  const now = "2027-01-03T11:00:00Z";
  assert.equal(timing("2026-12-31T23:30:00+01:00", now).duration, "3 Tage");
  assert.equal(timing("2027-01-03T09:00:00+01:00", now).duration, "0 Tage");
  for (const start of [undefined, "", "invalid", "2027-01-04T00:00:00Z"]) {
    assert.equal(timing(start, now), null);
  }
});

function archiveFixture(items) {
  function element(tag) {
    return {
      tag, children: [], attrs: {},
      append(...nodes) { this.children.push(...nodes); },
      setAttribute(key, value) { this.attrs[key] = value; },
      addEventListener(type, fn) { this["on" + type] = fn; },
      get firstElementChild() { return this.children[0]; },
      focus() { this.focused = true; },
      contains(node) { return this === node || this.children.some(c => c.contains?.(node)); },
    };
  }
  ctx.document = { createElement: element, createTextNode: text => text };
  const track = element("div");
  track.id = "timeline-main";
  const toggle = ctx.timelineArchive(track, items);
  return { track, toggle, panel: track.children[1] };
}

test("archive is collapsed, counts individual events and preserves same-day links", () => {
  const events = ["A", "B"].map(event => ({
    dataset: { date: "2026-12-12", event, note: "Info " + event },
    closest: () => null, focus() {}, scrollIntoView() { this.opened = true; }
  }));
  const { track, toggle, panel } = archiveFixture(events);
  assert.equal(toggle.attrs["aria-controls"], panel.id);
  assert.equal(toggle.attrs["aria-expanded"], "false");
  assert.equal(toggle.children[1].textContent, 2);
  assert.equal(panel.inert, true);
  toggle.onclick();
  assert.equal(panel.inert, false);
  assert.equal(toggle.attrs["aria-expanded"], "true");
  const rows = panel.firstElementChild.children;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children[0].textContent, "12.12.2026");
  assert.equal(rows[1].children[1].textContent, "B");
  assert.equal(rows[1].children[2], "Info B");
  rows[1].onclick();
  assert.equal(events[1].opened, true);
  assert.equal(events[0].opened, undefined);
  track.onkeydown({ key: "Escape", target: rows[1] });
  assert.equal(toggle.focused, true);
  assert.equal(panel.inert, true);
  toggle.onkeydown({ key: "ArrowDown", preventDefault() {} });
  assert.equal(rows[0].focused, true);
  toggle.onclick();
  assert.equal(panel.inert, true);
});

test("no empty archive control when there are no completed entries", () => {
  assert.equal(archiveFixture([]).track.children.length, 0);
});

test("the next two labels follow the active milestone when it advances", () => {
  const ids = ["M01", "M02", "M03", "M04", "M05"];
  const ranks = list => Object.fromEntries(list.map((id, i) => [id, ctx.planRank(i)]));
  assert.deepEqual(ranks(ids), { M01:"current", M02:"next", M03:"following", M04:"later", M05:"later" });
  assert.deepEqual(ranks(ids.slice(1)), { M02:"current", M03:"next", M04:"following", M05:"later" });
});

function planFixture() {
  const events = () => ({ addEventListener(type, fn) { this["on" + type] = fn; } });
  const track = events(), plan = events();
  const buttons = Array.from({length:11}, () => ({
    classList: new Set(), matches: () => true
  }));
  for (const b of buttons) b.classList.remove = b.classList.delete;
  plan.contains = el => buttons.slice(1).includes(el);
  const steps = buttons.map(() => ({
    closest: () => null, focus() {}, scrollIntoView() { this.opened = true; }
  }));
  ctx.document = events();
  ctx.wirePlan(track, plan, buttons, steps, new AbortController().signal);
  const visible = () => buttons.findIndex(b => b.classList.has("is-preview"));
  return { buttons, steps, visible, track };
}

test("all ten planned milestones can preview and reset without opening a detail", () => {
  const { buttons, steps, visible, track } = planFixture();
  buttons.slice(1).forEach((b, i) => {
    b.onpointerenter({pointerType:"mouse"});
    assert.equal(visible(), i+1);
    b.onpointerleave({pointerType:"mouse", relatedTarget:null});
    assert.equal(visible(), -1);
    b.onfocus();
    assert.equal(visible(), i+1);
    track.onkeydown({key:"Escape"});
    assert.equal(visible(), -1);
  });
  assert.equal(steps.some(s => s.opened), false);
  buttons[10].onclick({pointerType:"mouse"});
  assert.equal(steps[10].opened, true);
});

test("touch preview switches targets, second tap opens only the last one", () => {
  const { buttons, steps, visible } = planFixture();
  buttons[3].onclick({pointerType:"touch"});
  assert.equal(visible(), 3);
  buttons[10].onpointerdown({pointerType:"touch"});
  buttons[10].onclick({detail:1});
  assert.equal(visible(), 10);
  assert.equal(steps.some(s => s.opened), false);
  buttons[10].onclick({pointerType:"touch"});
  assert.equal(steps[10].opened, true);
  assert.equal(visible(), -1);
  buttons[4].onclick({pointerType:"touch"});
  ctx.document.onpointerdown({target:buttons[0]});
  assert.equal(visible(), -1);
  buttons[4].onclick({detail:0});
  assert.equal(steps[4].opened, true);
});
