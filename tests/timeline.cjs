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
