from datetime import date
import gzip
import json
import unittest
from unittest.mock import patch

from m027.review import midnight, summarize, percentile, unzip, us_day, review


class OperationsTest(unittest.TestCase):
    def row(self, ts):
        return dict(time=ts, day='2026-12-21', problems=[], heartbeat={'start':ts-10,'age_s':4},
                    reader_ms=110, confirmed={'checked':ts}, event=None,
                    db={'count':2,'missing':0,'invalid':0,'quotes':{'A':[1,'source',ts-15,ts-10,ts-8],
                        'B':[2,'source',ts-36000,ts-35000,ts-35000]}, 'volumes':{}},
                    ticks=[dict(start=ts-10,http=4,http_failed=1,titles=2,failed=0,unavailable=1)])

    def test_duplicates_gaps_and_unavailable(self):
        day=date(2026,12,21)
        ts=midnight(day)
        a,b=self.row(ts+60),self.row(ts+180)
        b['ticks'].insert(0,a['ticks'][0])
        b['event']='warning'
        b['problems']=['trial_180s']
        result=summarize(day,[a,b],ts+241)
        self.assertEqual((result['expected'],result['gaps'],result['ticks']),(4,2,2))
        self.assertEqual((result['http_error_pct'],result['failed'],result['unavailable']),(25,0,2))
        self.assertEqual(result['age_today_p95_s'],15)
        self.assertEqual(result['issues']['event_warning'],1)
        self.assertFalse(result['complete'])
        self.assertEqual(result['tick_gap_max_s'],120)
        with self.assertRaises(RuntimeError):
            summarize(day,[a,a],ts+241)

    def test_calendar_dst_and_empty(self):
        self.assertTrue(us_day('2026-12-21'))
        self.assertFalse(us_day('2026-12-25'))
        self.assertEqual(midnight(date(2027,3,29))-midnight(date(2027,3,28)),23*3600)
        self.assertEqual(midnight(date(2027,11,1))-midnight(date(2027,10,31)),25*3600)
        day=date(2026,12,21)
        r=summarize(day,[],midnight(day)+5)
        self.assertIsNone(r['http_error_pct'])
        self.assertFalse(r['complete'])
        self.assertEqual(percentile(list(range(1,101)),95),95)

    def test_archive(self):
        data=gzip.compress(json.dumps({'a':1}).encode())
        self.assertEqual(unzip(data),{'a':1})
        with self.assertRaises(RuntimeError):
            unzip(data[:-2])

    def test_new_tick_during_report_belongs_to_next_snapshot(self):
        start=midnight(date(2026,12,21))
        hour='2026-12-21-00-+0100.json.gz'
        class Fake:
            def listdir(self,folder):
                return ['standby.json',hour,'last.json']
        def file(fs,path):
            if path.endswith('/last.json'):
                return json.dumps({'time':start+85,'problems':[]}).encode()
            self.assertTrue(path.endswith(hour))
            samples={str((start+s)//60):self.row(start+s) for s in (25,85,145)}
            return gzip.compress(json.dumps(samples).encode())
        with patch("m027.review.read_file",file):
            r,=review(Fake(),'/test',start+125)
        self.assertEqual((r['expected'],r['minutes'],r['ticks'],r['gaps']),(2,2,2,0))

    def test_entire_monday_and_day_boundary(self):
        day=date(2026,12,21)
        start=midnight(day)
        rows=[]
        for i in range(1440):
            row=self.row(start+i*60+25)
            row['ticks'][0].update(http_failed=0,unavailable=0)
            row['reader_ms']=900 if 9*60<=i<9*60+30 else 350
            if 14*60+30<=i<=16*60+30:
                row['reader_ms']=1600
                row['db']['volumes']={'A':{'XFRA':['partial',row['time']-20,row['time']-7,112]}}
            rows.append(row)
        series=unzip(gzip.compress(json.dumps(rows).encode()))
        r=summarize(day,series,start+86410)
        self.assertEqual((r['expected'],r['minutes'],r['ticks'],r['gaps']),(1440,1440,1440,0))
        self.assertEqual((r['de_window_reader_p95_ms'],r['us_reader_p95_ms']),(900,1600))
        self.assertEqual((r['us_venue_pairs'],r['us_volume_lag_p95_s']),(1,13))
        self.assertTrue(r['complete'])
        del series[906]
        self.assertFalse(summarize(day,series,start+86410)['complete'])

    def test_compare_minute_positions_content_and_open_minute(self):
        import hashlib
        day=date(2026,12,21)
        ts=midnight(day)
        a,b,c=[self.row(ts+x) for x in (25,145,205)]
        a['ticks'][0]['http_failed']=0
        a['db']['quotes']['A']=[1,'source',ts+1,ts+3,ts+5]
        a['view']={'matched':2,'advanced':0,'first':{'id':1,'saved':ts+5}}
        a['confirmed']={'id':1,'saved':ts+5,'checked':ts+25}
        observed=dict(expected=3,seen=2,ok=1,reads=2,p95=110,first=ts+25,broken=0,
                      marks=hashlib.sha256(b'+-!').hexdigest())
        r=summarize(day,[b,a,c],ts+210,observed)
        self.assertEqual((r["health_differences"],r["flagged_minutes"],r["gaps"]),([],1,1))
        self.assertEqual(r["first_trace"],dict(market="00:00:01",received="00:00:03",saved="00:00:05",
                         checked="00:00:25",titles=2,matched=2,advanced=0))
        self.assertEqual([x["http"] for x in r["exceptions"]],[1])
        self.assertNotIn("source",json.dumps(r))
        observed["marks"]=hashlib.sha256(b'-+!').hexdigest()
        self.assertEqual(summarize(day,[a,b],ts+210,observed)["health_differences"],["marks"])
        observed.update(first=None,broken=1,p95=111)
        self.assertEqual(set(summarize(day,[a,b],ts+210,observed)["health_differences"]),
                         {"first","broken","marks","p95"})

    def test_missing_quote_is_not_a_gap_or_an_http_error(self):
        day=date(2026,12,21)
        start=midnight(day)
        row=self.row(start+25)
        row['ticks'][0]['http_failed']=0
        row['problems']=['missing','projection']
        row['db'].update(missing=1,count=3)
        row['view']={'mismatch':1}
        r=summarize(day,[row],start+60,{})
        self.assertEqual((r["flagged_minutes"],r["gaps"],r["http_failed"]),(1,0,0))
        self.assertEqual(r["exceptions"][0]["absent"],1)
        self.assertEqual(r["exceptions"][0]["mismatch"],1)
        self.assertTrue(r["health_differences"])

    def test_crosscheck_against_real_php_reader(self):
        from m027.consistency import HEALTH, snapshot
        import subprocess, shutil, tempfile
        from pathlib import Path
        if not shutil.which("php"):
            self.skipTest("PHP CLI required, covered by the operations workflow")
        day=date(2026,12,21)
        start=midnight(day)
        now=start+175
        class Local:
            class web:
                TEST_ROOT=str(Path(__file__).resolve().parents[1])
            @staticmethod
            def php(_transport,binary,code,**kw):
                assert code==HEALTH
                script='$mosa_input=json_decode(stream_get_contents(STDIN),true);'+code.replace('$now=time();',f'$now={now};')
                return json.loads(subprocess.check_output([binary,'-r',script],input=json.dumps(kw).encode()))
        with tempfile.TemporaryDirectory() as folder:
            rows=[self.row(start+25),self.row(start+145)]
            samples={r['time']//60:r for r in rows}
            file=Path(folder)/"2026-12-21-00-+0100.json.gz"
            file.write_bytes(gzip.compress(json.dumps(samples).encode()))
            h=snapshot(Local,None,'php',folder)
            self.assertEqual(h['now'],now)
            r=summarize(day,rows,now,h['days'][day.isoformat()])
            self.assertEqual((r['expected'],r['minutes'],r['health_differences']),(2,1,[]))

    def test_old_and_new_counters_only_count_each_tick_once(self):
        day=date(2026,12,21)
        ts=midnight(day)
        a,b,c,d=[self.row(ts+x) for x in (25,85,145,205)]
        b['ticks'][0].update(http_failed=2,http_faults={"feed/request:429":2})
        c['ticks'][0].update(http_failed=0,http_faults=[])
        d['ticks'][0].update(http_failed=2,http_faults={"feed/request:429":1,"unknown:no_status":1})
        d['ticks'].insert(0,b['ticks'][0])
        r=summarize(day,[a,b,c,d],ts+240)
        self.assertEqual((r["http_failed"],r["http_without_detail"],r["detailed_ticks"]),(5,1,3))
        self.assertEqual(r["http_faults"],{"feed/request:429":3,"unknown:no_status":1})
        self.assertEqual(sum(r["http_faults"].values())+r["http_without_detail"],r["http_failed"])

    def test_unreconciled_or_unsafe_http_detail_rejected(self):
        from m027.review import fault_counts
        for detail in ({"feed/request:500":2},{"feed/request:200":1},{"url?name=value":1},
                       {"feed/request:429":True},[],None,{"feed/request:503":-1}):
            with self.assertRaises(RuntimeError):
                fault_counts([dict(http_failed=1,http_faults=detail)])
