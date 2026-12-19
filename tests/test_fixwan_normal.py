"""No remote connections. Exercise the exact Pi block with controlled inputs."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch, Mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import fixwan_test_actions as fx


def healthy():
    events = [dict(kind="normal", seq=i, observed_utc=100+5*i, received_utc=101+5*i,
                   lan=True, outside_a=True, outside_b=True) for i in range(1,7)]
    return dict(run=fx.RUN, events=events, duplicates=0)


class Tests(unittest.TestCase):
    def test_replay_observer_waits_for_current_healthy_receipt(self):
        events=[]
        for i in range(108):
            offline = 24 <= i < 84
            at = 100+5*i
            events.append(dict(kind="replay",seq=i+1,observed_utc=at,
                received_utc=520+(i-24)//3 if offline else (max(540,at) if i>=84 else at),
                lan=True,outside_a=not offline,outside_b=not offline))
        clock=[99]
        def read(_, name):
            if name=="session.json":
                return dict(mode="replay",run=fx.RUN,issued=98,expires=1778)
            return dict(run=fx.RUN,duplicates=int(clock[0]>=530),
                        events=[e for e in events if e["received_utc"] <= clock[0]])
        def tick(delay):
            clock[0]+=delay
        with patch.object(fx,"fixed_dir"),patch.object(fx,"read",read),patch.object(
                fx,"time",Mock(time=lambda:clock[0],sleep=tick)),redirect_stdout(io.StringIO()) as out:
            fx.observe_replay(None)
        log=out.getvalue()
        self.assertIn("WAN offline 60 received 108 retries 1 warnings 1 recoveries 1",log)
        self.assertEqual(log.count("::warning"),1)
        self.assertEqual(log.count("::notice"),1)
        self.assertLess(log.index("M024A_PROGRESS 24 "),log.index("::warning"))
        self.assertLess(log.index("M024A_PROGRESS 84 "),log.index("::notice"))
        # A partial series, a missing tick, multiple gaps, or failed LAN cannot prove WAN loss.
        self.assertEqual(fx.replay_evidence(events[:-1])[0],"UNGEKLAERT")
        for change in (dict(observed_utc=1),dict(lan=False),dict(outside_a=True),
                       dict(outside_a=True,outside_b=True),dict(received_utc=351)):
            altered=events.copy()
            altered[50]={**altered[50],**change}
            self.assertEqual(fx.replay_evidence(altered)[0],"UNGEKLAERT")

    def test_normal(self):
        rows = fx.normal_rows(healthy(), [], 99, 132)
        self.assertEqual(len(rows), 6)
        for i in range(1,7):
            self.assertEqual(fx.normal_issues(rows[:i], rows[i-1]["received_utc"]+5), set())
        self.assertEqual(fx.normal_issues([], 500), set())
        self.assertEqual(fx.normal_issues(rows, 500), set())

    def test_anomalies(self):
        rows = healthy()["events"]
        self.assertEqual(fx.normal_issues(rows[:1], 125), {"contact_gap"})
        for key in ["lan","outside_a","outside_b"]:
            self.assertEqual(fx.normal_issues([{**rows[0],key:False}],106), {"local_probe"})
        self.assertEqual(fx.normal_issues([rows[0],rows[4]],126), {"contact_gap"})

    def test_observer_from_empty_to_stable(self):
        clock = [102]
        def wait(seconds):
            clock[0] += seconds
        def read(_, name):
            if name == 'session.json':
                return dict(mode="normal",run=fx.RUN,issued=98,expires=1298)
            journal = healthy()
            journal['events'] = [r for r in journal['events'] if r['received_utc'] <= clock[0]]
            return journal
        out = io.StringIO()
        with patch.object(fx, 'read', read), patch.object(fx, 'fixed_dir'), patch.object(
                fx, 'time', Mock(sleep=wait, time=lambda:clock[0], monotonic=lambda:clock[0])), redirect_stdout(out):
            fx.observe_normal(None)
        self.assertIn('M024A_NORMAL_PASS rows 6 warnings 0 duplicates 0 span_s 25', out.getvalue())
        self.assertEqual(out.getvalue().count('M024A_ROW '),6)
        self.assertNotIn('::warning',out.getvalue())

    def test_bad_evidence(self):
        for bad in [{"duplicates":1},{"run":"old"},{"events":[]},{"duplicates":False}]:
            with self.assertRaises(RuntimeError):
                fx.normal_rows({**healthy(), **bad}, healthy()["events"][:1], 99, 132)
        for bad in [{"lan":1},{"outside_a":None},{"observed_utc":117},
                    {"observed_utc":105},{"seq":1},{"received_utc":300},{"extra":0}]:
            s=healthy()
            s["events"][1].update(bad)
            with self.assertRaises(RuntimeError):
                fx.normal_rows(s, [], 99, 132)

    def test_pi_script(self):
        block=(ROOT/"scripts/fixwan_normal_pi.sh").read_text().splitlines()
        self.assertEqual(block[-1], "M2_PI")
        code={"__name__":"test"}
        exec(compile("\n".join(block[1:-1]),"pi","exec"),code)
        self.assertEqual((code["RUN"],code["URL"],code["LIMITS"]["normal"]),(fx.RUN,fx.URL,fx.COUNT))
        self.assertEqual(code["LIMITS"]["replay"],108)
        self.assertIn(fx.RUN,(ROOT/"api/fixwan_test_heartbeat.php").read_text())
        opener=Mock()
        seen=[]
        def reply(req, timeout):
            self.assertEqual(req.full_url, fx.URL)
            data={"run":fx.RUN, "mode":"normal", "status":"test_active", "count":0}
            if req.data:
                item=json.loads(req.data)
                self.assertEqual(item.pop("run"), fx.RUN)
                item["received_utc"]=item["observed_utc"]+1
                seen.append(item)
                data={"status":"accepted","event":item}
            f=io.BytesIO(json.dumps(data).encode())
            f.status=201 if req.data else 200
            return f
        opener.open.side_effect=reply
        def ticks(sender, probe, count, on_sample):
            for i in range(count):
                on_sample(sender.put(105+5*i,probe()))
        with tempfile.TemporaryDirectory() as d, patch.dict(code,dict(
                build_opener=lambda *a:opener, gateway=lambda:"local", lan=lambda addr:True,
                outside=lambda addr:True, collect=ticks, state_dir=lambda mode:Path(d)/mode,
                getpass=Mock(getpass=lambda s:"dummy",GetPassWarning=Warning)
                )), patch.object(Path,"is_file",return_value=True), patch.object(Path,"read_bytes",
                return_value=b"Raspberry Pi 5 Model B Rev"), redirect_stdout(io.StringIO()) as out:
            code["run"]()
            box=code["Outbox"](Path(d)/"normal",fx.RUN,"normal")
            self.assertEqual(box.path.stat().st_mode & 0o777, 0o600)
            self.assertNotIn(b"dummy",box.path.read_bytes())
            self.assertEqual(len(box.rows()),6)
            self.assertEqual(box.pending(),0)
            self.assertIn('FERTIG · 6 Quittungen geprüft',out.getvalue())
            self.assertEqual(seen,healthy()["events"])

if __name__=="__main__":
    unittest.main()
