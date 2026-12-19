"""M02.4a: offline correlation of independent observations. No probes or senders."""
from dataclasses import dataclass
import sqlite3

# Compressed fixture time only, matching the isolated FixWAN test on 17 Dec.
TRIAL_SECONDS = 12
REACHABLE = {"protected_http_reachable", "market_html_reachable"}
UNKNOWN = "UNGEKLAERT"
CONTACT = "KONTAKTLUECKE"
OK = "OK"


@dataclass(frozen=True)
class Local:
    observed: int
    lan: bool | None
    outside_a: bool | None
    outside_b: bool | None

    def link(self, at):
        # The local sample must belong to this measurement, not an earlier tick.
        if self.observed != at or self.lan is not True:
            return UNKNOWN
        if self.outside_a is True and self.outside_b is True:
            return "UP"
        if self.outside_a is False and self.outside_b is False:
            return "DOWN"
        return UNKNOWN


@dataclass(frozen=True)
class Sample:
    at: int  # seconds from the start of this simulation
    https: str | None  # independent collector_watch.probe_web outcome
    page: int | None  # authenticated HTML probe, 200 requires page marker
    api: int | None  # authenticated market request as reported by refresh.js
    valid: bool | None  # dataSuccess for this request, not retained screen contents
    heartbeat: tuple[int, int] | None  # last accepted (observed, received)
    local: Local | None  # only evidence available to the observer at this tick


def classify(s, *, max_age=TRIAL_SECONDS):
    if s.heartbeat is None:
        return UNKNOWN
    observed, received = s.heartbeat
    if not 0 <= observed <= received <= s.at:
        return UNKNOWN
    link = s.local.link(s.at) if s.local else UNKNOWN
    # A newly delivered old sample is not a new sign of life.
    fresh = s.at - observed <= max_age
    if s.page in (401, 403) or s.api in (401, 403):
        return "ZUGANG"
    if s.https == "http_unreachable":
        # Neither an API diagnosis nor a statement about the host's internal cause.
        return "WEBZUGANG" if s.page == s.api == 0 and s.valid is False and link == "UP" else UNKNOWN
    if s.https not in REACHABLE:
        return UNKNOWN
    if s.page == 200 and s.api == 200 and s.valid is True:
        if not fresh:
            return CONTACT
        return OK if link == "UP" else UNKNOWN
    if not fresh or link != "UP":
        return UNKNOWN
    if s.page in (0, 500, 502, 503, 504) and s.api == 200 and s.valid is True:
        return "WEBSITE"
    if s.page == 200 and s.valid is False:
        if s.api == 200:
            return "DATENANTWORT"
        if s.api in (0, 500, 502, 503, 504):
            return "API"
    return UNKNOWN


def reconcile(gaps, backlog, received):
    """Retrospective only. Require local evidence for every affected measurement."""
    if not gaps or not backlog:
        return UNKNOWN
    samples = {p.observed: p for p in backlog}
    if len(samples) != len(backlog) or set(samples) != set(gaps):
        return UNKNOWN
    if any(t < 0 or t >= received or samples[t].link(t) != "DOWN" for t in gaps):
        return UNKNOWN
    return "WAN"


def record(path, sample, *, max_age=TRIAL_SECONDS):
    """One local journal per simulation, reopened each tick. No external delivery."""
    status = classify(sample, max_age=max_age)
    db = sqlite3.connect(path)
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS samples (at INTEGER PRIMARY KEY, status TEXT NOT NULL)")
            db.execute("""CREATE TABLE IF NOT EXISTS incidents (
                started INTEGER PRIMARY KEY, reason TEXT NOT NULL, ended INTEGER)""")
            previous = db.execute("SELECT max(at) FROM samples").fetchone()[0]
            if previous is not None and sample.at <= previous:
                return "IGNORIERT", None
            db.execute("INSERT INTO samples VALUES(?,?)", (sample.at, status))
            current = db.execute("SELECT started FROM incidents WHERE ended IS NULL").fetchone()
            if status == OK and current:
                db.execute("UPDATE incidents SET ended=? WHERE started=?", (sample.at, current[0]))
                return status, "ENTWARNUNG"
            if status not in (OK, UNKNOWN) and not current:
                db.execute("INSERT INTO incidents VALUES(?,?,NULL)", (sample.at, status))
                return status, "WARNUNG"
            return status, None
    finally:
        db.close()
