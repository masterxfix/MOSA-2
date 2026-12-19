from datetime import date
import gzip
import json
import unittest

from m027.review import midnight, summarize, percentile, unzip, us_day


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
