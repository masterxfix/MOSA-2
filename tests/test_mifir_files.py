import gzip
import json
from pathlib import Path
import tempfile
import subprocess
import sys
import unittest
from scripts.market_collector import mifir_files as feeds


class MarketFiles(unittest.TestCase):
    def test_large_market_files_require_an_explicit_request(self):
        self.assertNotIn('DETR-pretrade', feeds.SCHEDULED)
        self.assertIn('DETR-posttrade', feeds.SCHEDULED)
        self.assertEqual(set(feeds.FEEDS)-set(feeds.SCHEDULED),{'DETR-pretrade'})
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
        self.assertEqual(feeds.filenames('DGAT-posttrade',listing,names[0].replace('07_10','07_09')),names[:3])


class Euronext(unittest.TestCase):
    def test_native_csv_fields_and_adjacent_windows(self):
        import io
        from datetime import datetime, timezone, timedelta
        from zipfile import ZipFile
        from scripts.market_collector import euronext_files as en
        stream=io.BytesIO()
        with ZipFile(stream,'w') as archive:
            archive.writestr('Trades_Equities.csv','(c) Euronext\nMifidInstrumentID,PublicationDateTime,Venue,TradeUniqueIdentifier,Extra\n'
                'NO0010081235,2026-12-02T07:00:00.000000Z,XOSL,test,0003.000100\n'
                'DE0008404005,2026-12-02T07:00:00.000000Z,XOSL,test2,0\n')
        end=datetime(2026,12,2,7,tzinfo=timezone.utc)
        self.assertEqual(en.extract(stream.getvalue(),{'NO0010081235'},end-timedelta(minutes=1),end),{})
        result=en.extract(stream.getvalue(),{'NO0010081235'},end,end+timedelta(minutes=1))
        self.assertEqual(json.loads(result['NO0010081235'])['Extra'],'0003.000100')


class Nordic(unittest.TestCase):
    def test_etp_order_book_is_read_only_on_request(self):
        from scripts.market_collector import nordic_files
        self.assertIn('NordicETP-pretrade',nordic_files.ON_DEMAND)
        self.assertNotIn('NordicETP-pretrade',nordic_files.STREAMS)
        self.assertIn('NordicETP-posttrade',nordic_files.STREAMS)

    def test_exact_isin_all_columns_and_numeric_spelling(self):
        from scripts.market_collector.nordic_files import extract
        wire=b'"sep=;"\r\nInstrument identification code;Venue;Price;Unknown\r\nSE0000170375;XSTO;118.20000;reported\r\nIE00B1XNHC34;XSTO;8.10;second\r\n'
        r=extract(wire,{'SE0000170375'})
        self.assertEqual(set(r),{'SE0000170375'})
        self.assertEqual(json.loads(r['SE0000170375'])['Price'],'118.20000')
        self.assertEqual(json.loads(r['SE0000170375'])['Unknown'],'reported')


class London(unittest.TestCase):
    def test_registered_source_fields_and_manual_size_boundary(self):
        from scripts.market_collector import london_files as london
        from io import StringIO
        rows=london.extract(StringIO('instrumentIdentificationCode;mifidPrice;future\nGB0000000000;2.300;test\nGB1111111111;1.10;other\n'),{'GB0000000000'})
        self.assertEqual(list(rows),['GB0000000000'])
        self.assertEqual(json.loads(rows['GB0000000000'])['mifidPrice'],'2.300')
        name='XLON-post-2026-12-02T10_09.csv'
        index={london.STREAMS['XLON-post']:[{'fileName':name,'fileKey':'test/'+name}]}
        def fetch(url,limit):
            if url.startswith(london.BASE):
                return json.dumps({'result':{'preSignedUrl':'https://'+london.BUCKET+'/'+name}})
            raise ValueError('download_size')
        result=london.collect('XLON-post',None,set(),None,fetch,index)
        self.assertEqual(result['status'],'on_demand')
        self.assertEqual(result['files'][0]['assets'],{})
