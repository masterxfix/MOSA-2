import json
import io
from unittest.mock import Mock
from urllib.error import HTTPError, URLError
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from collector_watch import check, assess, probe_web, MAX_BYTES, WEB_URL


def exercise(raw, observe=lambda *args: None):
    """Simulate by changing only the clock and a temporary copy."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "market-file-health.json"
        db = Path(folder) / "events.db"
        path.write_bytes(raw)
        start = datetime.fromisoformat(json.loads(raw)["utc"])
        def sample(seconds):
            state, age, event = check(path, db, start + timedelta(seconds=seconds))
            observe(seconds, state, age, event)
            return state, event
        results = [sample(0), sample(180), sample(181), sample(240)]
        path.unlink()
        results.extend([sample(300), sample(360)])
        path.write_bytes(b"{broken")
        results.append(sample(380))
        future = json.loads(raw)
        future["utc"] = (start + timedelta(seconds=410)).isoformat()
        path.write_text(json.dumps(future))
        results.append(sample(400))
        restored = json.loads(raw)
        restored["utc"] = (start + timedelta(seconds=420)).isoformat()
        path.write_text(json.dumps(restored))
        results.extend([sample(420), sample(480)])
        with sqlite3.connect(db) as con:
            events = con.execute("SELECT event,reason FROM events ORDER BY id").fetchall()
        con.close()
        if results != [("fresh", None), ("fresh", None), ("stale", "alarm"),
                       ("stale", None), ("missing", None), ("missing", None), ("invalid", None), ("future", None),
                       ("fresh", "recovered"), ("fresh", None)] or events != [
                           ("alarm", "stale"), ("recovered", "fresh")]:
            raise RuntimeError("Unexpected transition sequence")
        return events


class Watch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "report"
        self.db = Path(tmp.name) / "state"
        self.now = datetime(2026, 12, 16, 10, tzinfo=timezone.utc)
        self.report = dict(utc=self.now.isoformat(), started=self.now.isoformat(),
                           release="test", feeds={}, registered=2, due=1, stored=1,
                           ratings=1, errors=0)
        self.raw = json.dumps(self.report).encode()

    def test_copy(self):
        phases = []
        self.assertEqual(len(exercise(self.raw, lambda *args: phases.append(args))), 2)
        self.assertEqual([x[0] for x in phases], [0, 180, 181, 240, 300, 360, 380, 400, 420, 480])
        self.assertEqual([(x[0], x[3]) for x in phases if x[3]], [(181, "alarm"), (420, "recovered")])
        self.assertEqual(phases[2][2], 181)
        self.assertEqual(self.raw, json.dumps(self.report).encode())

    def test_web_probe_never_mistakes_auth_or_error_for_page_content(self):
        opener = Mock()
        opener.open.side_effect = HTTPError(WEB_URL, 401, "Unauthorized",
            {"WWW-Authenticate": 'Basic realm="test"'}, io.BytesIO(b""))
        self.assertEqual(probe_web(opener)[:2], ("protected_http_reachable", 401))
        req = opener.open.call_args.args[0]
        self.assertEqual(req.full_url, WEB_URL)
        self.assertIsNone(req.get_header("Authorization"))
        opener.open.side_effect = None
        response = Mock()
        response.code, response.headers = 200, {}
        response.read.return_value = b"<button data-trend-balance>"
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        opener.open.return_value = response
        self.assertEqual(probe_web(opener)[:2], ("market_html_reachable", 200))
        response.read.return_value = b"login page"
        self.assertEqual(probe_web(opener)[:2], ("unexpected_http_response", 200))
        response.code = 503
        self.assertEqual(probe_web(opener)[:2], ("unexpected_http_response", 503))
        response.code = 302
        self.assertEqual(probe_web(opener)[:2], ("unexpected_http_response", 302))
        opener.open.side_effect = URLError("unavailable")
        self.assertEqual(probe_web(opener)[:2], ("http_unreachable", None))

    def test_missing_first_and_new_incident(self):
        def sample():
            return check(self.path, self.db, self.now)[2]
        self.assertEqual(sample(), "alarm")
        self.assertIsNone(sample())
        self.path.write_bytes(self.raw)
        self.assertEqual(sample(), "recovered")
        self.assertIsNone(sample())
        self.path.unlink()
        self.assertEqual(sample(), "alarm")

    def test_december_gap_and_persistent_warning_boundary(self):
        # Replay the 22 December maximum heartbeat age, then an isolated
        # absence. The second probe after the boundary must not alert twice.
        self.path.write_bytes(self.raw)
        for age,event in [(105,None),(180,None),(181,"alarm"),(241,None)]:
            self.assertEqual(check(self.path,self.db,self.now+timedelta(seconds=age))[2],event)
        latest=self.now+timedelta(seconds=300)
        self.path.write_text(json.dumps(dict(self.report,utc=latest.isoformat())))
        self.assertEqual(check(self.path,self.db,latest)[2],"recovered")
        self.assertIsNone(check(self.path,self.db,latest)[2])

    def test_bad_report_cannot_clear_alarm(self):
        check(self.path, self.db, self.now)
        for raw in [b"{", b"[]", b"{}", b"x" * (MAX_BYTES+1)] + [
                json.dumps(dict(self.report, **change)).encode() for change in
                (dict(utc="invalid"), dict(utc=self.now.replace(tzinfo=None).isoformat()),
                 dict(started=(self.now+timedelta(seconds=1)).isoformat()),
                 dict(errors=True), dict(feeds=None))]:
            self.path.write_bytes(raw)
            self.assertEqual(check(self.path, self.db, self.now), ("invalid", None, None))
        self.path.write_bytes(self.raw)
        self.assertEqual(check(self.path, self.db, self.now-timedelta(seconds=5)),
                         ("future", -5, None))
        self.assertEqual(self.path.read_bytes(), self.raw)

    def test_unreadable(self):
        self.assertEqual(assess(self.path.parent, self.now), ("unreadable", None))

    def test_feed_errors_do_not_mean_stopped(self):
        self.path.write_text(json.dumps(dict(self.report, errors=1)))
        self.assertEqual(assess(self.path, self.now), ("fresh", 0))
