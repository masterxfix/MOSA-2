"""Private outbox, transient failures and strict receipts. No live probes."""
from contextlib import redirect_stdout
import io
from pathlib import Path
import shutil
import stat
import tempfile
from threading import Event
import time
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError

from fixwan_rehearsal import receiver, trial
from fixwan_delivery import Outbox, DeliveryError, Sender
import fixwan_pi as pi

UP = (True, True, True)
DOWN = (True, False, False)


def answer(sample, status='accepted', **changes):
    event = {k:v for k,v in sample.items() if k != 'run'}
    event['received_utc'] = sample['observed_utc'] + 1
    event.update(changes)
    return (201 if status == 'accepted' else 200), dict(status=status, event=event)


class Delivery(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.box = Outbox(self.root/'pi','fixture')

    def test_persistent_fifo_after_power_loss(self):
        self.box.append(100, UP)
        self.box.append(105, DOWN)
        self.assertFalse(self.box.drain(Mock(side_effect=TimeoutError())))
        self.assertEqual(self.box.pending(), 2)
        reopened = Outbox(self.root/'pi', 'fixture')
        self.assertEqual(stat.S_IMODE(reopened.path.stat().st_mode), 0o600)
        sent = Mock(side_effect=answer)
        self.assertTrue(reopened.drain(sent))
        self.assertEqual([x.args[0]['seq'] for x in sent.call_args_list], [1, 2])
        self.assertEqual([t for _, t in self.box.rows()], [101, 106])
        with self.assertRaises(DeliveryError):
            Outbox(self.root/'pi', 'another-run')
        with self.assertRaises(DeliveryError):
            Outbox(self.root/'pi', 'fixture', 'normal')

    def test_reject_unsafe_and_invalid_input(self):
        folder = self.root/'public'
        folder.mkdir()
        folder.chmod(0o755)
        with self.assertRaises(PermissionError):
            Outbox(folder,'fixture')
        with self.assertRaises(ValueError):
            self.box.append(99,(True,True,1))
        self.box.append(100,UP)
        with self.assertRaises(ValueError):
            self.box.append(100,DOWN)
        self.assertEqual(self.box.pending(),1)

    def test_upload_blocks_without_blocking_measurements(self):
        entered, release, sent = Event(), Event(), []
        def blocked(sample):
            if not sent:
                entered.set()
                if not release.wait(5):
                    raise TimeoutError
            sent.append(sample['seq'])
            return answer(sample)
        with Sender(self.box,blocked) as sender:
            sender.put(100,UP)
            self.assertTrue(entered.wait(2))
            try:
                for t in (105,110,115):
                    sender.put(t,DOWN)
                self.assertEqual(self.box.pending(),4)
            finally:
                release.set()
            until = time.monotonic()+3
            while self.box.pending() and time.monotonic()<until:
                time.sleep(.01)
            self.assertEqual(sent, [1,2,3,4])
            self.assertEqual(self.box.pending(),0)

    def test_only_exact_receipts_count(self):
        sample = self.box.append(100,UP)
        for changed in [dict(lan=1),dict(seq=2),dict(outside_b=False),dict(kind='normal'),
                        dict(received_utc=90),dict(observed_utc=101),dict(extra=True)]:
            with self.assertRaises(DeliveryError):
                self.box.drain(lambda x:answer(x,**changed))
        with self.assertRaises(DeliveryError):
            self.box.drain(lambda x:(200,answer(sample)[1]))
        self.assertEqual(self.box.pending(),1)

    def test_transient_and_permanent_failures(self):
        self.box.append(100,UP)
        for error in [URLError('offline'),ConnectionResetError(),TimeoutError(),
                      HTTPError('https://example.invalid/',503,'busy',{},None)]:
            self.assertFalse(self.box.drain(Mock(side_effect=error)))
        for code in (401,403,409,410):
            with self.assertRaises(DeliveryError):
                self.box.drain(Mock(side_effect=HTTPError('https://example.invalid/',code,'',{},None)))
        self.assertEqual(self.box.pending(),1)
        self.assertTrue(self.box.drain(answer))

    def test_background_retry_without_further_measurements(self):
        self.box.append(100,DOWN)
        sender = Mock(side_effect=[TimeoutError(),answer(self.box.rows()[0][0])])
        with Sender(self.box, sender, retry=.05):
            until = time.monotonic()+2
            while self.box.pending() and time.monotonic()<until:
                time.sleep(.01)
            self.assertEqual(sender.call_count,2)
            self.assertEqual(self.box.pending(),0)

    def test_disconnect_during_replay(self):
        for i in range(1,7):
            self.box.append(100+5*i, DOWN)
        delivered = []
        def flaky(x):
            delivered.append(x['seq'])
            if len(delivered) == 3:
                raise TimeoutError
            return answer(x)
        self.assertFalse(self.box.drain(flaky))
        self.assertEqual(self.box.pending(), 4)
        self.assertTrue(self.box.drain(flaky))
        self.assertEqual(delivered,[1,2,3,3,4,5,6])
        self.assertEqual(self.box.pending(),0)

    def test_client_resumes_with_last_unconfirmed_packet(self):
        box=Outbox(self.root/'normal',pi.RUN,'normal')
        for seq in range(6):
            row=box.append(100+seq*5,UP)
            if seq<5:
                box.drain(answer)
        _, duplicate=answer(row,'duplicate')
        status={'last':duplicate['event'],'count':6}
        request=Mock(return_value=(200,duplicate))
        with patch.object(pi,'collect') as capture, redirect_stdout(io.StringIO()) as out:
            pi.measure(box,request,status,Mock())
            capture.assert_not_called()
        self.assertIn('6 Quittungen',out.getvalue())
        self.assertEqual(box.pending(),0)
        request.assert_called_once_with(row)
        with self.assertRaises(DeliveryError):
            pi.measure(box,request,status,Mock())

    def test_reject_stale_server_state(self):
        self.box.append(100,UP)
        self.box.drain(answer)
        for state in [{'count':0},{'count':1,'last':None},{'count':2}]:
            with self.assertRaises(DeliveryError):
                pi.measure(self.box,Mock(),state,Mock())

    def test_historical_sample_cannot_clear_alarm(self):
        from fixwan_check import Sample, Local, record
        def step(at, measured, received, link):
            sample = Sample(at, 'protected_http_reachable', 200, 200, True,
                            (measured, received), Local(measured,*link))
            return record(self.root/'events.sqlite',sample,max_age=30)[1]
        self.assertIsNone(step(100,100,100,UP))
        self.assertEqual(step(135,100,100,UP),'WARNUNG')
        self.assertIsNone(step(400,105,400,DOWN))
        self.assertIsNone(step(405,400,405,DOWN))
        self.assertEqual(step(410,410,410,UP),'ENTWARNUNG')
        self.assertIsNone(step(415,415,415,UP))

    @unittest.skipUnless(shutil.which("php"), "PHP CLI required")
    def test_real_receiver_after_lost_reply(self):
        with receiver(self.root) as (run, now, post):
            box = Outbox(self.root/'separate', run)
            first = box.append(now,UP)
            def lost(x):
                self.assertEqual(post(x,now)[0],201)
                raise ConnectionResetError
            self.assertFalse(box.drain(lost))
            reopened = Outbox(self.root/'separate',run)
            self.assertTrue(reopened.drain(lambda x:post(x,now+15)))
            self.assertEqual(reopened.rows(),[(first,now)])
            self.assertEqual(post(dict(first,lan=False),now+20)[0],409)
            self.assertEqual(post(dict(first,seq=109),now+20)[0],400)
            self.assertEqual(post(dict(first,kind='normal'),now+20)[0],400)

    @unittest.skipUnless(shutil.which("php"), "PHP CLI required")
    def test_pasteable_client_recovers_through_php(self):
        # Use the generated Pi command, not a second implementation of its retry logic.
        program = (Path(__file__).resolve().parents[1]/'scripts/fixwan_normal_pi.sh').read_text()
        code = {"__name__":"test"}
        exec(compile("\n".join(program.splitlines()[1:-1]),"pi","exec"),code)
        with receiver(self.root) as (run, now, post):
            box = code["Outbox"](self.root/'device',run,'replay')
            failed_once = set()
            clock = [0]

            def transport(row):
                if 25 <= clock[0] <= 84:
                    raise TimeoutError
                result = post(row, now+5*clock[0])
                # Crash after committing number 40, before the Pi gets its receipt.
                if row["seq"] == 40 and not failed_once:
                    failed_once.add(40)
                    raise ConnectionResetError
                return result

            def ticks(sender, probe, count, on_sample):
                self.assertEqual(count,108)
                for i in range(1, count+1):
                    clock[0]=i
                    on_sample(sender.put(now+5*i, DOWN if 25 <= i <= 84 else UP))
                    if i in (24,108):
                        end = time.monotonic()+3
                        while box.pending() and time.monotonic()<end:
                            time.sleep(.01)
                        self.assertEqual(box.pending(),0)
                    if i == 84:
                        self.assertEqual(box.pending(),60)

            original = code["Sender"]
            code["Sender"] = lambda q,request:original(q,request,retry=.02)
            code["collect"] = ticks
            with redirect_stdout(io.StringIO()) as out:
                code["measure"](box,transport,{"count":0},Mock())
            self.assertIn('108 Quittungen geprüft',out.getvalue())
            self.assertEqual(failed_once,{40})
            import json
            state = json.loads((self.root/'server'/'state.json').read_text())
            self.assertEqual(state["duplicates"],1)
            self.assertEqual([x['seq'] for x in state['events']],list(range(1,109)))
            self.assertEqual([x['received_utc'] for x in state['events']],[t for _,t in box.rows()])

    @unittest.skipUnless(shutil.which("php"), "PHP CLI required")
    def test_accelerated_108(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            with receiver(folder) as php, redirect_stdout(io.StringIO()) as out:
                trial(folder,*php,live=False)
            self.assertIn('saved=108 received=108 confirmed=108 offline=60 pending=0 duplicates=0',out.getvalue())
            self.assertEqual(out.getvalue().count('::warning '),1)
            self.assertEqual(out.getvalue().count('::notice '),1)


if __name__ == "__main__":
    unittest.main()
