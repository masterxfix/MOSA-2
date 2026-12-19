python3 -IB - <<'M2_PI'
"""M02.4a · Einmalige Messung am Pi 5. Keine Installation oder Konfigurationsänderung."""
import base64, concurrent.futures, getpass, ipaddress, json, os, pathlib, socket
import subprocess, tempfile, time, warnings
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPRedirectHandler, Request

RUN = "m024a-0072be4b04ca"
URL = "https://mosa2-test.scharwerk.de/api/fixwan_test_heartbeat.php"
COUNT = 6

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
    return subprocess.run(["ping", "-n", "-c", "1", "-W", "2", addr], timeout=3,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0

def outside(addr):
    try:
        with socket.create_connection((addr, 443), timeout=2):
            return True
    except OSError:
        return False

def run():
    model = pathlib.Path("/proc/device-tree/model")
    if not model.is_file() or not model.read_bytes().startswith(b"Raspberry Pi 5 "):
        raise SystemExit("Bitte auf dem Raspberry Pi 5 starten.")
    gw = gateway()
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
            if resp.status != (200 if sample is None else 201):
                raise SystemExit("Unerwartete Bestätigung. Test beendet.")
            return json.loads(resp.read(4096))
    status = request()
    if (status.get("run"), status.get("mode"), status.get("status"), status.get("count")) != (
            RUN, "normal", "test_active", 0):
        raise SystemExit("Kein freier aktueller Testlauf. Bitte nicht erneut starten.")
    path = pathlib.Path(tempfile.mkdtemp(prefix="m2-fixwan-normal-")) / "samples.jsonl"
    print("Privates Messprotokoll", path, flush=True)
    def log(item):
        out.write(json.dumps(item, sort_keys=True) + "\n")
        out.flush()
        os.fsync(out.fileno())
    with path.open("x") as out, concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        os.fchmod(out.fileno(), 0o600)
        start = time.monotonic()
        for seq in range(1, COUNT+1):
            time.sleep(max(0, start+(seq-1)*5-time.monotonic()))
            tasks = [pool.submit(lan, gw), pool.submit(outside, "1.1.1.1"),
                     pool.submit(outside, "8.8.8.8")]
            local, a, b = [task.result() for task in tasks]
            sample = dict(run=RUN, seq=seq, kind="normal", observed_utc=int(time.time()),
                          lan=local, outside_a=a, outside_b=b)
            log({"sample":sample})
            response = request(sample)
            e = response.get("event", {})
            fields = {k:v for k,v in sample.items() if k != "run"}
            received = e.get("received_utc")
            if response.get("status")!="accepted" or type(received)!=int or e!={**fields,"received_utc":received}:
                raise SystemExit("Quittung passt nicht zur Messung.")
            log({"receipt":e})
            print(f"{seq}/{COUNT}   LAN {int(local)}   A {int(a)}   B {int(b)}   Dogado bestätigt", flush=True)
    print("FERTIG · 6 Quittungen geprüft. GitHub vergleicht den Serverstand.")

if __name__ == "__main__":
    try:
        run()
    except HTTPError as e:
        print("HTTP", e.code, {401:"Anmeldung prüfen", 410:"Testfenster inaktiv",
              409:"Reihenfolge oder Messzeit prüfen"}.get(e.code,"Test beendet"))
        raise SystemExit(1)
    except Exception as e:
        print("Test beendet", type(e).__name__)
        raise SystemExit(1)
M2_PI
