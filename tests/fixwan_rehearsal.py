"""Nine minute M02.4a trial, isolated PHP handler and Pi sender. No network."""
from contextlib import contextmanager
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from fixwan_check import Local, Sample, CONTACT, OK, record, reconcile
from fixwan_delivery import COUNT, PERIOD, PROBES, Outbox, Sender, collect

LOST = range(25, 85)
AGE = 30


def check(ok, msg):
    if not ok:
        raise AssertionError(msg)


@contextmanager
def receiver(folder):
    with subprocess.Popen(['php', str(ROOT/'tests/fixwan_rehearsal.php'), str(folder/'server')],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as php:
        def post(data, now=None):
            php.stdin.write(json.dumps([now, data])+'\n')
            php.stdin.flush()
            return json.loads(php.stdout.readline())
        try:
            run, issued = json.loads(php.stdout.readline())
            yield run, issued, post
        finally:
            php.stdin.close()


def local(e):
    return Local(e['observed_utc'], *(e[k] for k in PROBES))


def trial(folder, run, issued, post, live):
    box = Outbox(folder/'pi', run)
    journal = folder/'incidents.sqlite'
    if live:
        # Avoid starting a measurement just before the UTC second rolls over.
        time.sleep((0.20-time.time()) % 1)
    started = time.monotonic()
    simulated = issued
    events, offsets = [], []
    seq, failures = 0, 0
    peak = 0

    def now():
        return int(time.time()) if live else simulated

    def server():
        return json.loads((folder/'server'/'state.json').read_text())

    def send(data):
        nonlocal failures
        if seq in LOST:
            failures += 1
            raise TimeoutError("simulated WAN gap")
        return post(data, None if live else now())

    def probe():
        nonlocal seq
        seq += 1
        offsets.append(time.monotonic() - started)
        return True, seq not in LOST, seq not in LOST

    def observe(sample):
        nonlocal peak
        # The observer reads only the server journal. The Pi copy is used for assertions.
        if seq not in LOST:
            limit = time.monotonic()+3
            while box.pending() and time.monotonic() < limit:
                time.sleep(.01)
        pending = box.pending()
        peak = max(peak, pending)
        state = server()
        rows = state['events']
        received_count = len(rows)
        expected = 24 if seq in LOST else seq
        check(received_count == expected and pending == seq - expected, ('progress', seq, received_count, pending))
        row = rows[-1]
        at = now()
        # A healthy web page and data API are independent fixtures during this trial.
        point = Sample(at, "protected_http_reachable", 200, 200, True,
                       (row['observed_utc'], row['received_utc']), local(row) if row['observed_utc']==at else None)
        status, event = record(journal, point, max_age=AGE)
        if event:
            events.append((seq, event, status))
            kind = "warning" if event == "WARNUNG" else "notice"
            print(f"::{kind} title=M02.4a SIMULATION::{event} bei Messung {seq} ({status})", flush=True)
        if seq in (1,24,25,31,36,48,60,72,84,85,96,108):
            print(f"M024A_STEP t={(seq-1)*PERIOD} seq={seq} queued={pending} server={received_count}", flush=True)

    print('M024A_BEGIN', 'realtime' if live else 'accelerated', flush=True)
    if live:
        with Sender(box, send) as sender:
            collect(sender, probe, on_sample=observe)
    else:
        for i in range(COUNT):
            simulated = issued + i * PERIOD
            sample = box.append(simulated, probe())
            box.drain(send)
            observe(sample)
    elapsed = time.monotonic()-started
    if live:
        check(540 <= elapsed < 545 and max(abs(i*PERIOD-dt) for i,dt in enumerate(offsets))<1,
              ('clock or schedule drift',elapsed))
    # Reopen the private queue and compare all stored time pairs and probe values.
    saved = Outbox(folder/'pi', run).rows()
    state = server()
    check(len(saved)==len(state['events'])==108 and state['duplicates']==0, "server count")
    for n, ((item, receipt), remote) in enumerate(zip(saved, state['events']), 1):
        check(item.pop('run')==run and item['seq']==n and receipt is not None, 'incomplete')
        check(dict(item,received_utc=receipt)==remote, 'historical event changed')
        if n in LOST:
            check(receipt >= saved[84][0]['observed_utc'], 'delivery during outage')
    first_back = state['events'][84]
    missing = [sample['observed_utc'] for sample,_ in saved[24:84]]
    history = [local(item) for item in state['events'][24:84]]
    diagnosis = reconcile(missing, history, first_back['received_utc'])
    check(diagnosis=='WAN' and peak==60 and failures>0, 'unverified replay')
    check(len(events)==2 and events[0][1:]==('WARNUNG',CONTACT) and events[0][0] in (30,31)
          and events[1]==(85,'ENTWARNUNG',OK), ('alarm sequence',events))
    print(f'M024A_REPLAY_PASS wall_s={elapsed:.2f} saved={len(saved)} received={len(state["events"])} '
          f'confirmed={len(saved)} offline={peak} pending={box.pending()} duplicates={state["duplicates"]} '
          f'warning_seq={events[0][0]} recovery_seq={events[1][0]} warnings=1 recoveries=1 diagnosis={diagnosis}',
          flush=True)


if __name__ == '__main__':
    check(sys.argv[1:] in ([], ['--realtime']), 'arguments')
    with tempfile.TemporaryDirectory() as name:
        work = Path(name)
        with receiver(work) as php:
            trial(work, *php, live=bool(sys.argv[1:]))
