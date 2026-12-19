"""Offline M02.4a fixtures. Only the explicit --report run emits Actions annotations."""
import io
import json
from contextlib import closing
from dataclasses import replace
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock
from urllib.error import HTTPError, URLError

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "scripts"))
from collector_watch import WEB_URL, probe_web
from fixwan_check import CONTACT, OK, UNKNOWN, Local, Sample, classify, reconcile, record


def probe(code):
    # No socket, redirects, accounts, host files or real authentication involved.
    client = Mock()
    if code == 0:
        client.open.side_effect = URLError("simulated offline")
    else:
        headers = {"WWW-Authenticate": 'Basic realm="simulation"'} if code == 401 else {}
        body = b'<main data-trend-balance></main>' if code == 200 else b""
        client.open.return_value = HTTPError(WEB_URL, code, "fixture", headers, io.BytesIO(body))
    state, status, _ = probe_web(client)
    return state, status


def market():
    return json.loads(subprocess.check_output(["node", str(HERE / "fixwan_market_sample.cjs")]))


def sample(at):
    return Sample(at, probe(401)[0], 200, 200, True, (at, at), Local(at, True, True, True))


def exercise(case, responses):
    # at is detection time in simulated seconds. The true onset between two probes is unknown.
    events, traces, queued, gaps = [], [], [], []
    mode = {"API": "error", "WEBZUGANG": "offline"}.get(case, "normal")
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "simulation.sqlite"
        for response in responses[mode]:
            at = response["at"]
            failure = case if at in (30, 60) else None
            https, challenge = probe(0 if failure == "WEBZUGANG" else 401)
            page_state, http = probe({"WEBSITE": 503, "WEBZUGANG": 0}.get(failure, 200))
            if http == 200 and page_state != "market_html_reachable":
                raise AssertionError("HTML marker missing")
            local = Local(at, True, True, True)
            if failure == "WAN":
                # The observer cannot see local tests in real time during a disconnection.
                queued.append(Local(at, True, False, False))
                local = None
            beat = (0, 0) if failure in ("WAN", "WEBZUGANG") else (at, at)
            tick = Sample(at, https, http or 0, response["http"], response["valid"], beat, local)
            status, event = record(path, tick)
            if status == CONTACT:
                gaps.append(at)
            if event:
                events.append((at, event, status))
            traces.append((at, challenge or 0, tick.page, tick.api, tick.valid, status, event,
                           local.link(at) if local else UNKNOWN, at - beat[0]))
        with closing(sqlite3.connect(path)) as db:
            journal = db.execute("SELECT started, reason, ended FROM incidents").fetchall()
    expected = CONTACT if case == "WAN" else case
    if len(journal) != 1:
        raise AssertionError(journal)
    diagnosis = reconcile(gaps, queued, journal[0][2]) if gaps else journal[0][1]
    if (events != [(30, "WARNUNG", expected), (90, "ENTWARNUNG", OK)]
            or journal != [(30, expected, 90)] or diagnosis != case
            or [t[5] for t in traces] != [OK, expected, expected, OK, OK]):
        raise AssertionError((case, events, journal, traces, diagnosis))
    return traces, journal[0], diagnosis, queued


class DistinguishFailures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.responses = market()

    def test_api_unavailable_with_working_website(self):
        exercise("API", self.responses)

    def test_website_fails_while_api_is_usable(self):
        exercise("WEBSITE", self.responses)

    def test_web_access_lost_while_pi_has_external_connectivity(self):
        exercise("WEBZUGANG", self.responses)

    def test_offline_wan_confirmation_is_retrospective(self):
        traces, _, diagnosis, _ = exercise("WAN", self.responses)
        self.assertEqual(traces[1][5], CONTACT)
        self.assertEqual(diagnosis, "WAN")

    def test_challenge_is_not_a_page_or_a_successful_api_read(self):
        good = sample(30)
        self.assertEqual(classify(replace(good, page=None, api=None, valid=None)), UNKNOWN)
        for code in (401, 403):
            self.assertEqual(classify(replace(good, api=code, valid=False)), "ZUGANG")
            self.assertEqual(classify(replace(good, page=code)), "ZUGANG")
        self.assertEqual(classify(replace(good, https=probe(500)[0])), UNKNOWN)

    def test_http_200_with_stale_or_incomplete_snapshot_is_not_success(self):
        for fault in ("old", "incomplete"):
            event = self.responses[fault][1]
            self.assertEqual(event["http"], 200)
            self.assertEqual(classify(replace(sample(30), valid=event["valid"])), "DATENANTWORT")

    def test_ambiguous_evidence_is_never_a_wan_diagnosis(self):
        for local in (None, Local(30, False, False, False), Local(30, True, False, True),
                      Local(29, True, True, True), Local(30, True, None, False)):
            self.assertEqual(classify(replace(sample(30), local=local)), UNKNOWN)
            self.assertEqual(reconcile([30], [local] if local else [], 90), UNKNOWN)
        down = Local(30, True, False, False)
        for backlog in ([down], [down, down], [down, Local(60, True, True, True)]):
            self.assertEqual(reconcile([30, 60], backlog, 90), UNKNOWN)
        self.assertEqual(reconcile([30], [down], 29), UNKNOWN)
        self.assertEqual(classify(replace(sample(30), page=503, api=503, valid=False)), UNKNOWN)

    def test_threshold_future_receipt_and_backlog(self):
        self.assertEqual(classify(replace(sample(12), heartbeat=(0, 0))), OK)
        self.assertEqual(classify(replace(sample(13), heartbeat=(0, 0))), CONTACT)
        self.assertEqual(classify(replace(sample(30), heartbeat=(1, 30))), CONTACT)
        for beat in (None, (40, 40), (29, 25), (-1, 20)):
            self.assertEqual(classify(replace(sample(30), heartbeat=beat)), UNKNOWN)

    def test_restart_unknown_duplicate_no_early_recovery_and_second_incident(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "events.db"
            for tick, expected in [
                (sample(0), None),
                (replace(sample(15), local=None, heartbeat=(0, 0)), "WARNUNG"),
                (sample(15), None), (sample(12), None),
                (replace(sample(20), heartbeat=None), None),
                (replace(sample(25), heartbeat=(26, 26)), None),
                (replace(sample(30), heartbeat=(3, 30)), None),
                (replace(sample(31), valid=False), None),
                (sample(40), "ENTWARNUNG"), (sample(45), None),
                (replace(sample(55), api=503, valid=False), "WARNUNG"),
                (replace(sample(60), api=401, valid=False), None),
                (sample(85), "ENTWARNUNG")]:
                self.assertEqual(record(path, tick)[1], expected)
            with closing(sqlite3.connect(path)) as db:
                rows = db.execute("SELECT started,reason,ended FROM incidents ORDER BY started").fetchall()
            self.assertEqual(rows, [(15, CONTACT, 40), (55, "API", 85)])


def report():
    responses = market()
    for case in ("API", "WEBSITE", "WEBZUGANG", "WAN"):
        traces, (start, reason, end), diagnosis, queued = exercise(case, responses)
        for at, challenge, page, api, valid, status, event, link, age in traces:
            print(f"M024A_SAMPLE case={case} t={at}s HTTPS={challenge} page={page} api={api} valid={valid} "
                  f"pi_link={link} heartbeat_age={age}s status={status}")
            if event == "WARNUNG":
                print(f"::warning title=M02.4a SIMULATION::{reason} bei t={at}s")
            if event == "ENTWARNUNG":
                print(f"::notice title=M02.4a SIMULATION::Entwarnung bei t={at}s nach {end-start}s ({reason})")
        for p in queued:
            print(f"M024A_REPLAY observed={p.observed}s received={end}s LAN={p.lan} A={p.outside_a} B={p.outside_b}")
        print(f"M024A_PASS case={case} start={start}s fault={reason} end={end}s duration={end-start}s "
              f"after_replay={diagnosis} warnings=1 recoveries=1")
    print("M024A_PASS simulation_only cases=4 warnings=4 recoveries=4")


if __name__ == "__main__":
    if sys.argv[1:] == ["--report"]:
        report()
    else:
        unittest.main()
