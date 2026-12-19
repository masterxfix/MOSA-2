"""One isolated Pi/Dogado test. Never touches the market DB or collector."""
import hashlib
import json
from pathlib import Path
import posixpath
import stat
import sys
import time
import uuid
from datetime import datetime, timezone
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

import collector_actions as ssh
import deploy_test_sftp as dep
import deploy_sftp as shared
from fixwan_check import Local, TRIAL_SECONDS, reconcile
from fixwan_delivery import COUNT as REPLAY_COUNT, PERIOD

RUN = "m024a-58639fa7a2d3"
DIR = posixpath.dirname(shared.TEST_ROOT) + "/mosa2-fixwan-test-" + RUN + "-private"
URL = "https://mosa2-test.scharwerk.de/api/fixwan_test_heartbeat.php"
THRESHOLD = 12  # compressed, explicitly simulated test interval
KINDS = ["online", "simulated_gap", "recovered"]


def utc(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat()


def fixed_dir(sftp):
    a = sftp.lstat(DIR)
    if not stat.S_ISDIR(a.st_mode) or stat.S_IMODE(a.st_mode) != 0o700 or sftp.normalize(DIR) != DIR:
        raise RuntimeError("private test directory invalid")


def read(sftp, name):
    if name not in ("session.json", "state.json"):
        raise ValueError("unexpected path")
    path = DIR + "/" + name
    a = sftp.lstat(path)
    if not stat.S_ISREG(a.st_mode) or stat.S_IMODE(a.st_mode) != 0o600 or a.st_size > 16384:
        raise RuntimeError("private file invalid")
    with sftp.open(path, "rb") as f:
        return json.loads(f.read(16385))


def write_new(sftp, path, value):
    with sftp.open(path, "wx") as f:
        sftp.chmod(path, 0o600)
        f.write(json.dumps(value, separators=(",", ":")).encode())
    if stat.S_IMODE(sftp.lstat(path).st_mode) != 0o600:
        raise RuntimeError("private file permissions")


def provision(sftp, normal=False, replay=False):
    if normal or replay:
        endpoint = "api/fixwan_test_heartbeat.php"
        shared.check_remote(sftp, shared.TEST_ROOT, endpoint, scoped=True)
        expected = (Path(__file__).resolve().parents[1] / endpoint).read_bytes()
        with sftp.open(shared.TEST_ROOT + "/" + endpoint, "rb") as f:
            if f.read(len(expected)+1) != expected:
                raise RuntimeError("normal endpoint changed")
        print("M024A_ENDPOINT_MATCH", hashlib.sha256(expected).hexdigest(), flush=True)
    parent = posixpath.dirname(DIR)
    if sftp.normalize(parent) != parent or shared.remote_kind(sftp, DIR) is not None:
        raise RuntimeError("isolated directory already exists or parent invalid")
    sftp.mkdir(DIR, 0o700)
    fixed_dir(sftp)
    now = int(time.time())
    session = {"run": RUN, "issued": now, "expires": now + 5400}
    initial = {"run": RUN, "events": []}
    if normal or replay:
        session.update(mode="replay" if replay else "normal", expires=now + (1680 if replay else 1200))
        initial["duplicates"] = 0
    write_new(sftp, DIR + "/session.json", session)
    write_new(sftp, DIR + "/state.json", initial)
    with sftp.open(DIR + "/state.lock", "wx") as f:
        sftp.chmod(DIR + "/state.lock", 0o600)
    if read(sftp, "session.json") != session or read(sftp, "state.json") != initial:
        raise RuntimeError("private test readback mismatch")
    print("M024A_PROVISION_PASS", RUN, "expires", utc(session["expires"]), flush=True)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def protected_probe():
    opener = build_opener(NoRedirect())
    for method in ("GET", "POST"):
        data = b'{}' if method == "POST" else None
        req = Request(URL, data=data, method=method, headers={"Content-Type": "application/json",
                                                           "User-Agent": "M2-FixWAN-Test/1.0"})
        try:
            with opener.open(req, timeout=8) as response:
                raise RuntimeError("unexpected unauthenticated response")
        except HTTPError as err:
            with err:
                if err.code != 401 or not err.headers.get("WWW-Authenticate", "").lower().startswith("basic "):
                    raise RuntimeError("protected endpoint not verified")
        print("M024A_PROTECTION_PASS", method, "HTTP 401 Basic", flush=True)


def validate_events(state):
    if state.get("run") != RUN or not isinstance(state.get("events"), list) or len(state["events"]) > 3:
        raise RuntimeError("test state invalid")
    events = state["events"]
    for i, e in enumerate(events):
        if (set(e) != {"seq", "kind", "observed_utc", "received_utc"} or e["seq"] != i + 1
            or e["kind"] != KINDS[i] or any(type(e[k]) is not int for k in ("observed_utc", "received_utc"))
            or (i and (e["observed_utc"] < events[i-1]["observed_utc"] or e["received_utc"] < events[i-1]["received_utc"]))):
            raise RuntimeError("test event invalid")
    return events


def observe(sftp):
    fixed_dir(sftp)
    print("M024A_WAIT_FOR_PI", RUN, "test_threshold_seconds", THRESHOLD, flush=True)
    end = time.monotonic() + 480
    first = None
    alarm = False
    while time.monotonic() < end:
        events = validate_events(read(sftp, "state.json"))
        if events:
            if first is None:
                first = dict(events[0])
                print("M024A_FIRST_CONTACT", utc(first["received_utc"]), flush=True)
            elif first != events[0]:
                raise RuntimeError("duplicate or replacement altered receipt timestamp")
            age = time.time() - first["received_utc"]
            if not alarm and len(events) == 1 and age > THRESHOLD:
                alarm = True
                print("::warning title=M02.4a SIMULATION::Test-Lebenszeichen ausgeblieben; Ursache unbekannt (kein realer Netzausfall)", flush=True)
                print("M024A_ALARM", "age_seconds", round(age, 2), flush=True)
            if len(events) == 3:
                second, third = events[1:]
                gap = third["received_utc"] - first["received_utc"]
                backlog_age = second["received_utc"] - second["observed_utc"]
                if not alarm or gap <= THRESHOLD or backlog_age < THRESHOLD:
                    raise RuntimeError("test gap was not independently observed")
                print("::notice title=M02.4a SIMULATION::Entwarnung - Test-Lebenszeichen wieder empfangen", flush=True)
                print("M024A_RECOVERED", "gap_seconds", gap, "backlog_age_seconds", backlog_age, flush=True)
                print("M024A_PASS", "received_sequences", "1,2,3", "warnings", 1, "recoveries", 1,
                      "last_contact", utc(third["received_utc"]), flush=True)
                return
        time.sleep(3)
    raise RuntimeError("Pi test timeout; no final verification")


COUNT = 6
NORMAL_KEYS = {"seq", "kind", "lan", "outside_a", "outside_b", "observed_utc", "received_utc"}


def normal_rows(state, previous, issued, now, *, replay=False):
    rows = state.get("events")
    if (state.get("run") != RUN or type(state.get("duplicates")) is not int or state["duplicates"] < 0
            or (not replay and state["duplicates"]) or not isinstance(rows, list)
            or len(rows) > (REPLAY_COUNT if replay else COUNT) or rows[:len(previous)] != previous):
        raise RuntimeError("normal journal changed or duplicate")
    for i, row in enumerate(rows):
        if (not isinstance(row, dict) or set(row) != NORMAL_KEYS or row["kind"] != ("replay" if replay else "normal")
                or any(type(row[k]) is not int for k in ("seq", "observed_utc", "received_utc"))
                or row["seq"] != i + 1
                or any(type(row[k]) is not bool for k in ("lan", "outside_a", "outside_b"))):
            raise RuntimeError("normal format")
        observed, received = row["observed_utc"], row["received_utc"]
        if (not issued-2 <= observed <= received <= now+2 or
                (i and (observed <= rows[i-1]["observed_utc"] or received < rows[i-1]["received_utc"]))):
            raise RuntimeError("normal clock")
    return rows


def normal_issues(rows, now):
    issues = set()
    last = None
    for row in rows:
        t, received = row["observed_utc"], row["received_utc"]
        link = Local(t, row["lan"], row["outside_a"], row["outside_b"])
        if link.link(t) != "UP":
            issues.add("local_probe")
        if received - t > TRIAL_SECONDS or (last is not None and received - last > TRIAL_SECONDS):
            issues.add("contact_gap")
        last = received
    # Waiting for the first manual start and the planned end are not contact losses.
    if 0 < len(rows) < COUNT and now - last > TRIAL_SECONDS:
        issues.add("contact_gap")
    return issues


def observe_normal(sftp):
    fixed_dir(sftp)
    session = read(sftp, "session.json")
    if session.get("mode") != "normal" or session.get("run") != RUN:
        raise RuntimeError("wrong test session")
    print("M024A_READY_NORMAL", RUN, "manual_start_until", utc(session["issued"]+900), flush=True)
    rows, seen = [], set()
    deadline = session["issued"] + 900
    confirmed_at = None
    while time.time() < deadline:
        state = read(sftp, "state.json")
        now = int(time.time())
        current = normal_rows(state, rows, session["issued"], now)
        if current and not rows:
            deadline = min(time.time()+100, session["expires"]-30)
        for r in current[len(rows):]:
            print("M024A_ROW", r["seq"], "pi", utc(r["observed_utc"]), "dogado", utc(r["received_utc"]),
                  "diff_s", r["received_utc"]-r["observed_utc"], "lan", r["lan"],
                  "a", r["outside_a"], "b", r["outside_b"], flush=True)
        rows = current
        issues = normal_issues(rows, now)
        if issues and not seen:
            print("::warning title=M02.4a Messreihe::Messung unvollständig oder auffällig, Ursache offen", flush=True)
        seen.update(issues)
        if len(rows) == COUNT:
            if confirmed_at is None:
                confirmed_at = time.monotonic()
            elif time.monotonic()-confirmed_at >= 5:
                if seen:
                    print("M024A_REVIEW", *sorted(seen), flush=True)
                    raise RuntimeError("normal probes not healthy")
                print("M024A_NORMAL_PASS", "rows", len(rows), "warnings", len(seen),
                      "duplicates", state["duplicates"], "span_s",
                      rows[-1]["observed_utc"]-rows[0]["observed_utc"], flush=True)
                return
        time.sleep(2 if rows else 4)
    print("M024A_INCOMPLETE", len(rows), "of", COUNT, flush=True)
    raise RuntimeError("Pi test timeout; no final verification")


def probe_at(row):
    return Local(row["observed_utc"], row["lan"], row["outside_a"], row["outside_b"])


def replay_evidence(rows):
    # One uninterrupted series. Measure the actual offline interval, never
    # assume a particular second for the manual disconnection or return.
    if len(rows) != REPLAY_COUNT or any(abs(b["observed_utc"]-a["observed_utc"]-PERIOD)>1
            for a,b in zip(rows, rows[1:])):
        return "UNGEKLAERT", 0
    times = [r["observed_utc"] for r in rows]
    links = [probe_at(r).link(r["observed_utc"]) for r in rows]
    down = [i for i,v in enumerate(links) if v == "DOWN"]
    if not down or not down[0] or down[-1] == len(rows)-1 or any(v not in ("UP","DOWN") for v in links):
        return "UNGEKLAERT", 0
    start, stop = down[0], down[-1]+1
    # Connectivity can return between consecutive samples. A receipt before
    # the last failed probe contradicts one continuous loss of contact.
    if any(r["received_utc"] < times[stop-1] for r in rows[start:stop]):
        return "UNGEKLAERT", 0
    diagnosis = reconcile(times[start:stop], [probe_at(r) for r in rows[start:stop]], rows[stop]["received_utc"])
    return diagnosis, len(down)


def observe_replay(sftp):
    fixed_dir(sftp)
    session = read(sftp, "session.json")
    if session.get("mode") != "replay" or session.get("run") != RUN:
        raise RuntimeError("wrong test session")
    deadline = session["issued"]+900
    print("M024A_READY_REPLAY", RUN, "manual_start_until", utc(deadline), flush=True)
    rows = []
    alerts = clears = duplicates = 0
    gap = closed = warning_at = recovery_sample = None
    while time.time() < deadline:
        state = read(sftp, "state.json")
        now = int(time.time())
        found = normal_rows(state, rows, session["issued"], now, replay=True)
        if state["duplicates"] < duplicates:
            raise RuntimeError("invalid repeat count")
        duplicates = state["duplicates"]
        if found and not rows:
            deadline = min(now+680, session["expires"]-10)
        if found:
            last = found[-1]
            age = now-last["observed_utc"]
            if gap is None and age > 30 and len(found) < REPLAY_COUNT:
                gap = now
                warning_at = now
                alerts += 1
                print("::warning title=M02.4a::Kontaktlücke zum Pi, Ursache offen", flush=True)
            elif (gap is not None and 0 <= age <= 10 and last["observed_utc"] > gap
                  and probe_at(last).link(last["observed_utc"]) == "UP"):
                gap = None
                recovery_sample = last["observed_utc"]
                clears += 1
                print("::notice title=M02.4a::Aktuelle Pi-Meldung und drei erfolgreiche Prüfungen", flush=True)
            if len(found) != len(rows):
                print("M024A_PROGRESS", len(found), "sample", utc(last["observed_utc"]),
                      "receipt", utc(last["received_utc"]), flush=True)
        rows = found
        if len(rows) == REPLAY_COUNT:
            if closed is None:
                closed = now
            elif now-closed >= 6:
                result, down = replay_evidence(rows)
                if result == "WAN":
                    offline = [r["observed_utc"] for r in rows
                               if probe_at(r).link(r["observed_utc"]) == "DOWN"]
                    if (warning_at is None or recovery_sample is None or
                            not offline[0] <= warning_at < offline[-1]+PERIOD+1 or recovery_sample <= offline[-1]):
                        result = "UNGEKLAERT"
                print("M024A_REPLAY_RESULT", result, "offline", down, "received", len(rows),
                      "retries", duplicates, "warnings", alerts, "recoveries", clears, flush=True)
                if result != "WAN" or (alerts,clears) != (1,1):
                    raise RuntimeError("evidence incomplete")
                return
        time.sleep(2 if rows else 4)
    raise RuntimeError("Pi test timeout; no final verification")


def expire(sftp):
    if shared.remote_kind(sftp, DIR) is None:
        print("M024A_NO_TEST_DIRECTORY", flush=True)
        return
    fixed_dir(sftp)
    session = read(sftp, "session.json")
    if session.get("run") != RUN:
        raise RuntimeError("wrong test session")
    session["expires"] = min(session["expires"], int(time.time()) - 1)
    tmp = DIR + "/.expire-" + uuid.uuid4().hex
    try:
        write_new(sftp, tmp, session)
        sftp.posix_rename(tmp, DIR + "/session.json")
        if read(sftp, "session.json") != session:
            raise RuntimeError("expiration readback mismatch")
    finally:
        if shared.remote_kind(sftp, tmp) is not None:
            sftp.remove(tmp)
    print("M024A_EXPIRED_PASS", RUN, flush=True)


def main():
    import paramiko
    command = sys.argv[1]
    if command == "probe":
        protected_probe()
        return
    handlers = {"provision": provision, "observe": observe, "expire": expire,
                "provision-replay": lambda s: provision(s, replay=True), "observe-replay": observe_replay,
                "provision-normal": lambda s: provision(s, normal=True), "observe-normal": observe_normal}
    if command not in handlers:
        raise ValueError("unknown command")
    with ssh.ssh_client(dep.configuration(), {}, paramiko) as transport:
        with paramiko.SFTPClient.from_transport(transport) as sftp:
            sftp.get_channel().settimeout(30)
            handlers[command](sftp)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Never print remote error content, credential parameters, or private file values.
        if isinstance(exc, RuntimeError) and str(exc) in (
            "Pi test timeout; no final verification", "test gap was not independently observed",
            "protected endpoint not verified", "unexpected unauthenticated response",
            "duplicate or replacement altered receipt timestamp", "normal journal changed or duplicate",
            "normal probes not healthy", "normal clock", "normal format"):
            print("M024A_FAIL", str(exc), file=sys.stderr)
        else:
            print("M024A_FAIL", type(exc).__name__, file=sys.stderr)
        sys.exit(1)
