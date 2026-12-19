"""One bounded Pi run. Start only with an active M2 test session."""
import base64
import concurrent.futures
import fcntl
import getpass
import ipaddress
import json
import os
from pathlib import Path
import socket
import subprocess
import time
import warnings
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPRedirectHandler, Request

from fixwan_delivery import COUNT, DeliveryError, Outbox, Sender, collect

RUN = "m024a-35a0290ba3c5"
URL = "https://mosa2-test.scharwerk.de/api/fixwan_test_heartbeat.php"
LIMITS = {"normal": 6, "replay": COUNT}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def gateway():
    route = subprocess.check_output(["ip", "-j", "-4", "route", "get", "1.1.1.1"],
                                    timeout=3, text=True)
    addr = ipaddress.IPv4Address(json.loads(route)[0]["gateway"])
    if not any(addr in ipaddress.ip_network(net) for net in
               ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise SystemExit("Kein privates IPv4-Gateway erkannt. Test beendet.")
    return str(addr)


def lan(addr):
    try:
        code = subprocess.run(["ping", "-n", "-c", "1", "-W", "2", addr], timeout=3,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode
    except subprocess.TimeoutExpired:
        return False
    if code not in (0, 1):
        raise DeliveryError("Lokale Prüfung fehlgeschlagen.")
    return code == 0


def outside(addr):
    try:
        with socket.create_connection((addr, 443), timeout=2):
            return True
    except OSError:
        return False


def transport():
    warnings.simplefilter("error", getpass.GetPassWarning)
    user = getpass.getpass("M2 Web-Benutzer (verdeckt) ")
    pwd = getpass.getpass("M2 Web-Passwort (verdeckt) ")
    auth = "Basic " + base64.b64encode((user + ":" + pwd).encode()).decode()
    del user, pwd
    opener = build_opener(NoRedirect())

    def request(sample=None):
        data = None if sample is None else json.dumps(sample).encode()
        req = Request(URL, data=data, headers={"Authorization":auth,
                      "Content-Type":"application/json", "User-Agent":"M2-FixWAN-Test/1.0"})
        with opener.open(req, timeout=8) as resp:
            return resp.status, json.loads(resp.read(4096))
    return request


def state_dir(mode):
    return Path.home()/".local"/"state"/"mosa2"/"fixwan"/(RUN + "-" + mode)


def measure(box, request, status, probe):
    limit = LIMITS[box.mode]
    previous = box.rows()
    accepted = status.get("count")
    done = len(previous) - box.pending()
    # The server may be one receipt ahead when a process stopped after delivery.
    if (type(accepted) is not int or accepted not in (done, done+1)
            or not 0 <= accepted <= len(previous) <= limit):
        raise DeliveryError("Serverstand passt nicht zum lokalen Protokoll.")
    if accepted:
        item, when = previous[accepted-1]
        fields = {k:v for k,v in item.items() if k != "run"}
        last = status.get("last")
        if (not isinstance(last, dict) or type(last.get("received_utc")) is not int
                or (when is not None and when != last["received_utc"])
                or last != dict(fields, received_utc=last["received_utc"])):
            raise DeliveryError("Letzte Quittung stimmt nicht überein.")
    if done == limit:
        raise DeliveryError("Diese Messreihe wurde bereits bestätigt.")

    def progress(item):
        print(f"Messung {item['seq']}/{limit} gespeichert", flush=True)

    with Sender(box, request) as sender:
        if len(previous) < limit:
            collect(sender, probe, limit-len(previous), on_sample=progress)
        # Keep retrying for a bounded final drain. Never clear outstanding rows.
        end = time.monotonic()+60
        while box.pending() and sender.error is None and time.monotonic()<end:
            time.sleep(.2)
    if box.pending() or len(box.rows()) != limit:
        raise DeliveryError("Offene Messungen bleiben auf dem Pi gespeichert.")
    print(f"FERTIG · {limit} Quittungen geprüft.", flush=True)


def run():
    model = Path("/proc/device-tree/model")
    if not model.is_file() or not model.read_bytes().startswith(b"Raspberry Pi 5 "):
        raise SystemExit("Bitte auf dem Raspberry Pi 5 starten.")
    gw = gateway()
    request = transport()
    code, status = request()
    if (code != 200 or status.get("run") != RUN or status.get("status") != "test_active"
            or status.get("mode") not in LIMITS):
        raise SystemExit("Kein passender aktiver Testlauf.")
    mode = status["mode"]
    box = Outbox(state_dir(mode), RUN, mode)
    print("Privater Messspeicher", box.path, flush=True)
    with box.path.open("rb") as lock, concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)

        def probe():
            tasks = [pool.submit(lan, gw), pool.submit(outside, "1.1.1.1"),
                     pool.submit(outside, "8.8.8.8")]
            return tuple(task.result() for task in tasks)

        measure(box, request, status, probe)


if __name__ == "__main__":
    try:
        run()
    except HTTPError as e:
        print("HTTP", e.code, {401:"Anmeldung prüfen", 410:"Testfenster inaktiv",
              409:"Reihenfolge oder Messzeit prüfen"}.get(e.code,"Test beendet"))
        raise SystemExit(1)
    except DeliveryError as e:
        print(str(e))
        raise SystemExit(1)
    except Exception as e:
        print("Test beendet", type(e).__name__)
        raise SystemExit(1)
