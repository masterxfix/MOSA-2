import gzip
import json
from pathlib import Path
import tempfile
import subprocess
import sys
import unittest
from scripts.market_collector import mifir_files as feeds


class MarketFiles(unittest.TestCase):
    def test_asset_rows_preserve_exact_payload_and_share_processing(self):
        ids=['DE0008404005','IE00B1XNHC34','CNE100006CQ4']
        bodies=[('{"instrumentIdentificationCode":"'+i+'","price":3.00001000,"future":[7],"publicationDateAndTime":"2026-12-02T07:42:00.123456789Z"}\n').encode() for i in ids]
        wire=gzip.compress(b''.join(bodies+[bodies[0]]))
        result=feeds.matching_rows(wire,set(ids[:2]))
        self.assertEqual(result,{ids[0]:bodies[0]*2,ids[1]:bodies[1]})
        with tempfile.TemporaryDirectory() as root:
            a=feeds.save_evidence(Path(root),result[ids[0]])
            self.assertEqual(a,feeds.save_evidence(Path(root),result[ids[0]]))
            path=next(Path(root).rglob('*.gz'))
            self.assertEqual(gzip.decompress(path.read_bytes()),bodies[0]*2)
        with self.assertRaises((EOFError,OSError)):
            feeds.matching_rows(wire[:-5],set(ids))
    def test_private_cli_from_scheduler_working_directory(self):
        script=Path(feeds.__file__).resolve().parents[1]/'market_file_ingestion.py'
        with tempfile.TemporaryDirectory() as root:
            run=subprocess.run([sys.executable,'-I','-B',str(script)],cwd=root,
                input=json.dumps({'directory':root,'isins':[],'cursors':{}}),text=True,capture_output=True)
            self.assertNotEqual(run.returncode,0)
            self.assertIn('ValueError: registered_identities',run.stderr)
    def test_cursor_order_recovery_and_gap(self):
        names=['DGAT-posttrade-2026-12-02T07_%02d.json.gz'%i for i in range(10,16)]
        listing={'CurrentFiles':list(reversed(names))+['../unrelated']}
        self.assertEqual(feeds.filenames('DGAT-posttrade',listing,None),names[-1:])
        self.assertEqual(feeds.filenames('DGAT-posttrade',listing,names[0]),names[1:4])
        with self.assertRaisesRegex(ValueError,'cursor_outside'):
            feeds.filenames('DGAT-posttrade',listing,names[0].replace('07_10','07_09'))
