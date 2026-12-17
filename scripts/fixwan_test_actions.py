"""One isolated Pi/Dogado test. Never touches the market DB or collector."""
import json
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

RUN = "m024a-d5230fea6a97"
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


def provision(sftp):
    parent = posixpath.dirname(DIR)
    if sftp.normalize(parent) != parent or shared.remote_kind(sftp, DIR) is not None:
        raise RuntimeError("isolated directory already exists or parent invalid")
    sftp.mkdir(DIR, 0o700)
    fixed_dir(sftp)
    now = int(time.time())
    session = {"run": RUN, "issued": now, "expires": now + 5400}
    initial = {"run": RUN, "events": []}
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
    if command not in ("provision", "observe", "expire"):
        raise ValueError("unknown command")
    with ssh.ssh_client(dep.configuration(), {}, paramiko) as transport:
        with paramiko.SFTPClient.from_transport(transport) as sftp:
            {"provision": provision, "observe": observe, "expire": expire}[command](sftp)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Never print remote error content, credential parameters, or private file values.
        if isinstance(exc, RuntimeError) and str(exc) in (
            "Pi test timeout; no final verification", "test gap was not independently observed",
            "protected endpoint not verified", "unexpected unauthenticated response",
            "duplicate or replacement altered receipt timestamp"):
            print("M024A_FAIL", str(exc), file=sys.stderr)
        else:
            print("M024A_FAIL", type(exc).__name__, file=sys.stderr)
        sys.exit(1)
