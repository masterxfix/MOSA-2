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
        self.assertEqual(result['first_transitions'],[dict(at="00:03 +0100",event="warning",reasons=["trial_180s"])])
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
        window = r["us_window"]
        self.assertEqual((window["minutes"], window["expected"], window["reads"]), (121,121,121))
        self.assertTrue(window["closed"])
        self.assertEqual(window["venues"]["XFRA"]["updates"],121)
        self.assertTrue(r['complete'])
        del series[906]
        self.assertFalse(summarize(day,series,start+86410)['complete'])

    def test_us_window_boundaries_late_tick_and_volume_health(self):
        day = date(2026,12,21)
        start = midnight(day) + 870*60
        before, first, last, after = [self.row(start+60*i+25) for i in (-1,0,120,121)]
        first["heartbeat"].update(storage_errors=2, rating_errors=0)
        last["heartbeat"].update(storage_errors=0, rating_errors=1)
        after["heartbeat"] = last["heartbeat"].copy()
        last["reader_ms"] = 2100
        # A late audit entry belongs to the minute the collector started.
        after["ticks"].extend(last.pop("ticks"))
        last["ticks"] = []
        after["ticks"][-1].update(http_faults={"feed/request:503":1})
        rows = [after,first,before,last]
        r = summarize(day,rows,start+122*60)
        w = r["us_window"]
        self.assertEqual((w["minutes"],w["gaps"],w["ticks"],w["reads_over_2s"]), (2,119,2,1))
        self.assertEqual((w["http"],w["http_failed"],w["http_without_detail"]),(8,2,1))
        self.assertEqual(w["http_faults"],{"feed/request:503":1})
        self.assertEqual(r["slow_reads"],["16:30"])
        self.assertEqual(w["storage_errors"]["titles"],2)
        self.assertEqual(r["volume_health"]["rating_errors"]["runs"],1)
        self.assertEqual(w["rating_errors"]["first"],"16:30")

    def test_us_venue_times_and_private_keys(self):
        from m027.review import publish_window
        from io import StringIO
        day = date(2026,12,21)
        start = midnight(day) + 870*60
        a,b,c = [self.row(start+60*i+25) for i in range(3)]
        for r in (a,b):
            r["db"]["volumes"] = {"private-title":{
                "XFRA":["partial",start-1790,start+10,100],
                "XETR":["partial",start-50,start-10,200],
                "private-feed":["partial",None,False,300]}}
        c["db"]["volumes"] = []
        b["db"]["quotes"] = []
        w = summarize(day,[a,b,c],start+145)["us_window"]
        self.assertEqual((w["expected"],w["minutes"],w["closed"],w["quotes"]), (2,2,False,2))
        v = w["venues"]["XFRA"]
        self.assertEqual((v["updates"],v["samples"],v["lag_p95_s"],v["lag_ge_30m"]), (1,2,1800,1))
        self.assertEqual(v["age_p95_s"],1875)
        self.assertIsNone(w["venues"]["XETR"]["lag_p95_s"])
        self.assertEqual(w["venues"]["other"]["invalid"],2)
        out = StringIO()
        publish_window(out,day,w)
        self.assertIn("Zwischenstand",out.getvalue())
        self.assertNotIn("private-",json.dumps(w)+out.getvalue())

    def test_us_session_calendar_and_transatlantic_dst(self):
        day = date(2027,3,16)
        r = summarize(day,[],midnight(day)+13*3600+30*60+59)
        self.assertEqual((r["us_window"]["start"],r["us_window"]["through"]),("13:30","15:30"))
        self.assertEqual(r["us_window"]["expected"],0)
        holiday = date(2026,12,25)
        self.assertIsNone(summarize(holiday,[],midnight(holiday)+80000)["us_window"])

    def test_daily_bar_has_no_intraday_lag_and_beats_follow_start_time(self):
        day = date(2026,12,21)
        start = midnight(day) + 870*60
        a,b,after = [self.row(start+60*i+25) for i in (0,1,121)]
        for r in (a,b):
            r["db"]["volumes"] = {"A":{"XHKG":["complete",start-start%86400,start+10,100]}}
        a["heartbeat"].update(start=start-58,storage_errors=2)
        after["heartbeat"].update(start=start+7202,storage_errors=1)
        r = summarize(day,[a,b,after],start+122*60)
        w = r["us_window"]
        v = w["venues"]["XHKG"]
        self.assertEqual((v["daily"],v["updates"],v["lag_ge_30m"]),(1,0,0))
        self.assertIsNone(v["age_p95_s"])
        self.assertIsNone(r["us_volume_lag_p95_s"])
        self.assertEqual(w["storage_errors"]["titles"],1)
        self.assertEqual(r["volume_health"]["storage_errors"]["titles"],3)

    def test_first_report_after_midnight_separates_closed_day_and_repeated_completion(self):
        monday = date(2026,12,21)
        tuesday = date(2026,12,22)
        start = midnight(monday)
        boundary = midnight(tuesday)
        archives = {}
        for hour in range(24):
            batch = {}
            for minute in range(60):
                ts = start + 3600*hour + 60*minute + 25
                row = self.row(ts)
                row["ticks"][0].update(http_failed=0,unavailable=0)
                batch[str(ts//60)] = row
            archives[f"2026-12-21-{hour:02d}-+0100.json.gz"] = batch
        last = row
        last["heartbeat"].update(storage_errors=1,rating_errors=0)
        last["problems"] = ["volume"]
        first = self.row(boundary+25)
        first.update(day=tuesday.isoformat(),heartbeat=last["heartbeat"],problems=["volume"])
        first["ticks"][0].update(http_faults={"feed/request:503":1})
        pending = self.row(boundary+85)
        pending["day"] = tuesday.isoformat()
        archives["2026-12-22-00-+0100.json.gz"] = {
            str(r["time"]//60):r for r in (first,pending)}
        class Fake:
            def listdir(self,folder):
                return list(archives)
        def file(fs,path):
            name = path.split("/")[-1]
            if name=="last.json":
                return json.dumps(pending).encode()
            return gzip.compress(json.dumps(archives[name]).encode())
        with patch("m027.review.read_file",file):
            old,new = review(Fake(),"/test",boundary+90)
        self.assertEqual((old["minutes"],old["expected"],old["gaps"]),(1440,1440,0))
        self.assertFalse(old["complete"])  # Full coverage can include a volume warning.
        self.assertEqual((new["minutes"],new["expected"],new["gaps"]),(1,1,0))
        self.assertEqual((old["http_failed"],new["http_failed"]),(0,1))
        self.assertEqual(new["http_faults"],{"feed/request:503":1})
        self.assertEqual((old["volume_health"]["storage_errors"]["runs"],
                          new["volume_health"]["storage_errors"]["runs"]),(1,0))
        self.assertEqual((old["issues"]["volume"],new["issues"]["volume"]),(1,1))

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

    def test_gap_distinguishes_late_audit_and_missing_run(self):
        from m027.reconciliation import check_receipts
        day=date(2026,12,21)
        ts=midnight(day)
        a,b,c,d,e=[self.row(ts+x*60+25) for x in range(5)]
        c["ticks"].insert(0,b["ticks"][0])
        c["heartbeat"]=b["heartbeat"]
        r=summarize(day,[e,a,c],ts+330)
        gaps=r["minute_check"]
        self.assertEqual((gaps["missing"],gaps["no_start"],gaps["both"]),(2,1,1))
        self.assertEqual(gaps["blocked_quarters"],["00:00 +0100"])
        self.assertEqual(gaps["through"],"00:04 +0100")
        first,second=gaps["details"]
        self.assertTrue(first["completion_seen"])
        self.assertEqual(first["runs"],1)
        self.assertEqual(first["after"]["runs"],2)
        self.assertEqual(second["runs"],0)
        def read(slots):
            self.assertEqual(slots,[ts+60,ts+180])
            return [[1,3,7],[7,0,9]]
        check_receipts([r],read)
        self.assertEqual(second["receipts"],[7,0,9])
        with self.assertRaises(ValueError):
            check_receipts([r],lambda slots:[])

    def test_repeated_autumn_hour_uses_two_distinct_slots(self):
        from m027.reconciliation import coverage
        start=midnight(date(2027,10,31))+7200
        m=coverage({}, {}, start,start+3660)
        self.assertEqual(m["blocked_quarters"][::4],["02:00 +0200","02:00 +0100"])
        self.assertEqual(len(m["details"]),32)

    def test_only_new_assets_can_backfill_missing_hk_day_bars(self):
        from m027.reconciliation import closing
        start=midnight(date(2026,12,22))
        end=start+86400
        row=self.row(end-35)
        value=["complete",start+3600,end+500,40,False,end+300]
        def result(rows, mic="XHKG"):
            return closing(rows,start,end,end,{"private-id":{mic:value}})
        ok=result([row])
        self.assertEqual(ok["venues"]["XHKG"],{"daily_new_registration":1})
        self.assertFalse(ok["review_needed"])
        self.assertTrue(result([])["review_needed"])
        self.assertTrue(result([row],"XFRA")["review_needed"])
        old=self.row(end-95)
        old["db"]["volumes"]={"private-id":{"XHKG":["complete",start+3600,end-200,40]}}
        self.assertTrue(result([old,row])["review_needed"])
        for value[5] in (end-10, end+501, False, None):
            self.assertTrue(result([row])["review_needed"])

    def test_frankfurt_partial_receipts(self):
        from m027.reconciliation import closing
        for day in [date(2026,12,22),date(2026,7,2)]:
            end=midnight(day)+86400
            cutoff=end-5400
            a,b=[self.row(end-60*i+25) for i in [3,1]]
            def at(offset, qty=80):
                return ["partial",cutoff-7200,cutoff+offset,qty]
            for i,row in enumerate([a,b]):
                row["db"]["volumes"]={str(k):{"XFRA":v} for k,v in enumerate(
                    [at(-1),at(0),at(i*60),at(i*59),at(i*120,80+i),at(0,0)])}
            result=closing([a,b],end-86400,end,end)
            self.assertEqual(result["xfra_partial"],dict(before_cutoff=1,no_second_60s=3,two_seen_60s=1,zero=1))
            self.assertEqual(result["venues"]["XFRA"],{"partial":6})
            self.assertFalse(closing([a],end-86400,end,end)["xfra_partial"])

    def test_close_repeated_balances_and_late_corrections(self):
        from m027.reconciliation import closing
        from m027.review import publish_checks
        from io import StringIO
        start=midnight(date(2026,12,21))
        end=start+86400
        a,b,c,d=[self.row(end-60*i+25) for i in [4,3,2,1]]
        def qty(n,received=100):
            return ["complete",end-500,end-received,n]
        for i,row in enumerate([a,b,c,d]):
            row["db"]["volumes"]={"private-id":{"XFRA":qty(111 if i<2 else 120,280-i*60),
                "XETR":["partial",end-800,end-600,80],"XHKG":["complete",start+3600,start+70000,2]}}
        ref={"private-id":{k:v+[True] for k,v in d["db"]["volumes"]["private-id"].items()}}
        x=closing([a,b,c,d],start,end,end,ref)
        self.assertTrue(x["compared"])
        self.assertEqual(x["venues"]["XFRA"],dict(complete=1,verified=1,repeat=2,changed=1))
        self.assertEqual(x["venues"]["XETR"],{"partial":1})
        self.assertEqual(x["venues"]["XHKG"],{"daily":1})
        out=StringIO()
        publish_checks(out,dict(closing=x,minute_check=dict(through=None,missing=0,no_start=0,both=0,
            extra_starts=0,details=[],blocked_quarters=[])))
        self.assertNotIn("private-id",json.dumps(x)+out.getvalue())
        self.assertFalse(closing([a,b,c],start,end,end,ref)["compared"])
        ref["private-id"]["XFRA"][3]+=1
        check=closing([d],start,end,end,ref)["venues"]["XFRA"]
        self.assertEqual(check,dict(complete=1,different=1,different_pieces=1))
        ref["private-id"]["XFRA"]=qty(120)+[False]
        self.assertEqual(closing([d],start,end,end,ref)["venues"]["XFRA"]["unverified"],1)

    def test_reopened_volume_future_time_and_undisclosed_sources(self):
        from m027.reconciliation import closing
        start=midnight(date(2026,12,21))
        end=start+86400
        a,b=self.row(end-90),self.row(end-30)
        a["db"]["volumes"]={"secret":{"XFRA":["complete",end-300,end-150,123]}}
        b["db"]["volumes"]={"secret":{"XFRA":["partial",end-300,end-120,123],
                                      "private-venue":["complete",end-1,end,84]}}
        result=closing([a,b],start,end,end)
        self.assertFalse(result["compared"])
        self.assertEqual(result["venues"]["XFRA"],dict(reopened=1,partial=1))
        self.assertEqual(result["venues"]["other"]["invalid"],1)
        self.assertNotIn("private-venue",json.dumps(result))
        self.assertNotIn("secret",json.dumps(result))

    def test_fault_intervals_use_start_once(self):
        day=date(2026,12,21)
        start=midnight(day)
        a,b=[self.row(start+i) for i in (25,85)]
        for row in (a,b):
            row["ticks"][0].update(http_failed=2,http_faults={"feed/request:403":2})
        b["ticks"].append(a["ticks"][0])
        r=summarize(day,[a,b],start+120)
        self.assertEqual(r["http_periods"]["feed/request:403"],dict(
            first="00:00 +0100",last="00:01 +0100",runs=2))
        self.assertEqual(r["http_failed"],4)

    def test_latest_tick_may_arrive_after_observer_without_masking_real_gaps(self):
        from m027.reconciliation import coverage
        start=midnight(date(2026,12,22))
        a,b=[self.row(start+i) for i in [25,85]]
        b["day"]=a["day"]="2026-12-22"
        b["ticks"].insert(0,a["ticks"].pop())
        first=summarize(date(2026,12,22),[a],start+60)["minute_check"]
        self.assertEqual((first["awaiting"],first["no_start"],first["blocked_quarters"]),("00:00 +0100",0,[]))
        next_report=summarize(date(2026,12,22),[a,b],start+120)["minute_check"]
        self.assertEqual((next_report["awaiting"],next_report["no_start"]),(None,0))
        slot=start//60
        self.assertEqual(coverage({slot:a},{},start,start+60,day_closed=True)["no_start"],1)
        self.assertEqual(coverage({},{},start,start+60)["both"],1)
        self.assertEqual(coverage({slot:a,slot+1:b},{},start,start+120)["no_start"],1)
        a["ticks"]=None
        self.assertEqual(coverage({slot:a},{},start,start+60)["blocked_quarters"],["00:00 +0100"])
