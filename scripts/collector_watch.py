"""M02.1: assess a private collector report without modifying it."""
import json
import sqlite3
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from datetime import datetime, timezone
from pathlib import Path

MAX_AGE = 180  # trial threshold in seconds, inclusive
MAX_BYTES = 1024 * 1024


def assess(path: Path, now: datetime):
    try:
        with path.open("rb") as stream:
            raw = stream.read(MAX_BYTES + 1)
    except FileNotFoundError:
        return "missing", None
    except OSError:
        return "unreadable", None
    try:
        if len(raw) > MAX_BYTES:
            return "invalid", None
        report = json.loads(raw)
        if not isinstance(report, dict) or not isinstance(report.get("feeds"), dict):
            return "invalid", None
        for key in ("registered", "due", "stored", "ratings", "errors"):
            if type(report.get(key)) is not int or report[key] < 0:
                return "invalid", None
        if not isinstance(report.get("release"), str) or not report["release"]:
            return "invalid", None
        started, end = [datetime.fromisoformat(report[k]) for k in ("started", "utc")]
        if any(t.utcoffset() != timezone.utc.utcoffset(t) for t in (started, end)) or started > end:
            return "invalid", None
    except (ValueError, KeyError, TypeError, RecursionError, OverflowError):
        return "invalid", None
    age = (now - end).total_seconds()
    return ("future" if age < 0 else "stale" if age > MAX_AGE else "fresh"), age


def check(path: Path, database: Path, now: datetime):
    """Persist one local event per transition, including across separate runs."""
    db = sqlite3.connect(database)
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY, observed TEXT NOT NULL,
                event TEXT NOT NULL, reason TEXT NOT NULL)""")
            status, age = assess(path, now)
            last = db.execute("SELECT event FROM events ORDER BY id DESC LIMIT 1").fetchone()
            event = "recovered" if status == "fresh" else "alarm"
            if event == (last[0] if last else "recovered"):
                event = None
            else:
                db.execute("INSERT INTO events(observed,event,reason) VALUES(?,?,?)",
                           (now.isoformat(), event, status))
            return status, age, event
    finally:
        db.close()


# Independent TLS/HTTP probe; credentials and redirects are deliberately not used.
# A Basic challenge proves reachability of the protected HTTP endpoint, not
# authenticated page content and not database or collector health.
WEB_URL = "https://mosa2-test.scharwerk.de/marktdaten.html"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def probe_web(opener=None, clock=time.monotonic):
    opener = opener or build_opener(NoRedirect())
    start = clock()
    request = Request(WEB_URL, headers={"Accept": "text/html", "User-Agent": "M2-read-only-monitor/1.0"})
    try:
        try:
            response = opener.open(request, timeout=8)
        except HTTPError as error:
            response = error
        with response:
            status = response.code
            if status == 401 and response.headers.get("WWW-Authenticate", "").lower().startswith("basic "):
                state = "protected_http_reachable"
            elif status == 200 and b"data-trend-balance" in response.read(MAX_BYTES + 1):
                state = "market_html_reachable"
            else:
                state = "unexpected_http_response"
    except (OSError, ValueError):
        state, status = "http_unreachable", None
    return state, status, round((clock() - start) * 1000)
