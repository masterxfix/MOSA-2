import json
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from collector_watch import check, assess, MAX_BYTES


def exercise(raw):
    """Simulate by changing only the clock and a temporary copy."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "market-file-health.json"
        db = Path(folder) / "events.db"
        path.write_bytes(raw)
        start = datetime.fromisoformat(json.loads(raw)["utc"])
        def sample(seconds):
            state, _, event = check(path, db, start + timedelta(seconds=seconds))
            return state, event
        results = [sample(0), sample(180), sample(181), sample(240)]
        path.unlink()
        results.extend([sample(300), sample(360)])
        restored = json.loads(raw)
        restored["utc"] = (start + timedelta(seconds=420)).isoformat()
        path.write_text(json.dumps(restored))
        results.extend([sample(420), sample(480)])
        with sqlite3.connect(db) as con:
            events = con.execute("SELECT event,reason FROM events ORDER BY id").fetchall()
        con.close()
        if results != [("fresh", None), ("fresh", None), ("stale", "alarm"),
                       ("stale", None), ("missing", None), ("missing", None),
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
        self.assertEqual(len(exercise(self.raw)), 2)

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
