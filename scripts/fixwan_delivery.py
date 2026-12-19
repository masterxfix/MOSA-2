"""Private, restartable Pi outbox. The sampling loop never performs an upload."""
from contextlib import closing
from http.client import HTTPException
import json
import os
from pathlib import Path
import sqlite3
import stat
from threading import Event, Thread
import time
from urllib.error import HTTPError

PERIOD = 5
COUNT = 108
PROBES = ("lan", "outside_a", "outside_b")


class DeliveryError(Exception):
    """Stop delivery on permanent errors. The local measurements remain intact."""


class Outbox:
    def __init__(self, directory, run, mode="replay"):
        root = Path(directory)
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        meta = root.lstat()
        if not stat.S_ISDIR(meta.st_mode) or meta.st_uid != os.getuid() or meta.st_mode & 0o077:
            raise PermissionError("private Pi directory required")
        self.path = root / "measurements.sqlite"
        self.run, self.mode = run, mode
        fd = os.open(self.path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        try:
            meta = os.fstat(fd)
            if (not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.getuid()
                    or meta.st_nlink != 1 or meta.st_mode & 0o077):
                raise PermissionError("private Pi database required")
        finally:
            os.close(fd)
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS session(id INTEGER PRIMARY KEY, run TEXT, mode TEXT)")
            db.execute("INSERT OR IGNORE INTO session VALUES(1,?,?)", (run, mode))
            if db.execute("SELECT run,mode FROM session WHERE id=1").fetchone() != (run, mode):
                raise DeliveryError("wrong session")
            db.execute("""CREATE TABLE IF NOT EXISTS queue(seq INTEGER PRIMARY KEY,
                       observed INTEGER UNIQUE NOT NULL, payload TEXT NOT NULL, received INTEGER)""")

    def connect(self):
        db = sqlite3.connect(self.path, timeout=3)
        db.execute("PRAGMA synchronous=FULL")
        return db

    def append(self, observed, probes):
        if type(observed) is not int or len(probes) != 3 or any(type(x) is not bool for x in probes):
            raise ValueError("invalid measurement")
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            seq, last = db.execute("SELECT count(*), max(observed) FROM queue").fetchone()
            if last is not None and observed <= last:
                raise ValueError("clock did not advance")
            sample = dict(run=self.run, kind=self.mode, seq=seq+1, observed_utc=observed,
                          **dict(zip(PROBES, probes)))
            db.execute("INSERT INTO queue VALUES(?,?,?,NULL)", (seq+1, observed, json.dumps(sample)))
        return sample

    def rows(self):
        with closing(self.connect()) as db:
            return [(json.loads(p), t) for p,t in db.execute(
                "SELECT payload,received FROM queue ORDER BY seq")]

    def pending(self):
        with closing(self.connect()) as db:
            return db.execute("SELECT count(*) FROM queue WHERE received IS NULL").fetchone()[0]

    def drain(self, post, stopping=None):
        """One sender, FIFO. Commit a receipt only after an exact match, including types."""
        while not stopping or not stopping.is_set():
            with closing(self.connect()) as db:
                row = db.execute("SELECT seq,payload FROM queue WHERE received IS NULL ORDER BY seq LIMIT 1").fetchone()
            if row is None:
                return True
            seq, payload = row
            sample = json.loads(payload)
            try:
                code, response = post(sample.copy())
            except HTTPError as exc:
                exc.close()
                if exc.code in (408, 429, 500, 502, 503, 504):
                    return False
                raise DeliveryError("HTTP " + str(exc.code)) from None
            except (OSError, HTTPException, TimeoutError):
                return False
            if not isinstance(response, dict) or (code, response.get("status")) not in (
                    (201, "accepted"), (200, "duplicate")):
                raise DeliveryError("invalid response")
            event = response.get("event")
            expected = {k:v for k,v in sample.items() if k != "run"}
            if (not isinstance(event, dict) or set(event) != set(expected) | {"received_utc"}
                    or any(type(event[k]) is not type(v) or event[k] != v for k,v in expected.items())
                    or type(event["received_utc"]) is not int or event["received_utc"] < sample["observed_utc"]):
                raise DeliveryError("receipt mismatch")
            with closing(self.connect()) as db, db:
                db.execute("UPDATE queue SET received=? WHERE seq=? AND received IS NULL",
                           (event["received_utc"], seq))
        return False


class Sender:
    """A slow request cannot block the next five-second sample."""
    def __init__(self, box, post, retry=PERIOD):
        self.box, self.post, self.retry = box, post, retry
        self.wake, self.stop = Event(), Event()
        self.error = None
        self.worker = Thread(target=self._send, daemon=True)

    def _send(self):
        try:
            while not self.stop.is_set():
                self.wake.clear()
                empty = self.box.drain(self.post, self.stop)
                if self.stop.is_set():
                    break
                self.wake.wait(None if empty else self.retry)
        except Exception as exc:
            self.error = exc

    def __enter__(self):
        self.worker.start()
        return self

    def put(self, observed, probes):
        sample = self.box.append(observed, probes)
        self.wake.set()
        return sample

    def __exit__(self, *args):
        self.stop.set()
        self.wake.set()
        self.worker.join(timeout=10)
        if args[0] is None:
            if self.error:
                raise self.error
            if self.worker.is_alive():
                raise DeliveryError("upload still pending")


def collect(sender, probe, count=COUNT, *, period=PERIOD, on_sample=None):
    """Run on a monotonic schedule. Keep the UTC measurement time for every retry."""
    started = time.monotonic()
    for i in range(count):
        time.sleep(max(0, started + period*i - time.monotonic()))
        at = int(time.time())
        values = probe()
        sample = sender.put(at, values)
        if on_sample:
            on_sample(sample)
    time.sleep(max(0, started + period*count - time.monotonic()))
