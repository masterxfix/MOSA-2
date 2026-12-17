"""Manually run on the Pi; test only, never change its network or store secrets."""
import base64
import getpass
import json
import os
import pathlib
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

RUN = "m024a-d5230fea6a97"
URL = "https://mosa2-test.scharwerk.de/api/fixwan_test_heartbeat.php"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def main():
    user = getpass.getpass("M2 Web-Benutzer (verdeckt): ")
    password = getpass.getpass("M2 Web-Passwort (verdeckt): ")
    authorization = "Basic " + base64.b64encode((user + ":" + password).encode()).decode()
    del user, password
    opener = build_opener(NoRedirect())
    directory = pathlib.Path(tempfile.mkdtemp(prefix="m2-fixwan-test-"))
    log = directory / "samples.jsonl"
    print("Lokales Testprotokoll:", log, flush=True)

    def sample(seq, kind):
        data = {"run": RUN, "seq": seq, "kind": kind, "observed_utc": int(time.time())}
        with log.open("a") as f:
            os.fchmod(f.fileno(), 0o600)
            f.write(json.dumps(data) + "\n")
            f.flush()
            os.fsync(f.fileno())
        return data

    def send(data, expected):
        req = Request(URL, data=json.dumps(data).encode(), method="POST",
                      headers={"Authorization": authorization, "Content-Type": "application/json"})
        try:
            with opener.open(req, timeout=10) as r:
                reply = json.loads(r.read(4096))
        except HTTPError as e:
            raise SystemExit("HTTP " + str(e.code) + " – Test beendet. Keine Zugangsdaten ausgegeben.")
        if reply.get("status") != expected:
            raise SystemExit("Unerwarteter Teststatus. Test beendet.")
        event = reply["event"]
        print("Dogado:", expected, "Seq", event["seq"], "Empfangen", event["received_utc"], flush=True)
        return event

    first = sample(1, "online")
    receipt = send(first, "accepted")
    if send(first, "duplicate") != receipt:
        raise SystemExit("Fehler: Duplikat hat die Empfangszeit verändert")
    print("Jetzt 30 Sekunden Sendeunterbrechung SIMULIERT; LAN/Internet bleiben unverändert.", flush=True)
    time.sleep(5)
    backlog = sample(2, "simulated_gap")
    print("Seq 2 lokal gespeichert, noch nicht gesendet.", flush=True)
    time.sleep(25)
    send(backlog, "accepted")
    send(sample(3, "recovered"), "accepted")
    print("FERTIG: lokale Testprotokolle vorhanden, alle drei Meldungen empfangen.", flush=True)


if __name__ == "__main__":
    main()
