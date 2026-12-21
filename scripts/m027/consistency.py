"""Cross-check the deployed health reader against a separate pass over closed minutes."""
from datetime import datetime
import hashlib
from pathlib import Path
from zoneinfo import ZoneInfo

BERLIN = ZoneInfo("Europe/Berlin")
# The report uses the private, read-only CLI path. Only counters and a digest leave PHP.
HEALTH = r"""
$file=$mosa_input['file'];
if(realpath($file)!==$file || hash_file('sha256',$file)!==$mosa_input['digest']) exit(12);
require $file;
$now=time();
$today=\Mosa2\Health\berlin($now)->setTime(0,0);
$out=['now'=>$now,'days'=>[]];
foreach([$today,$today->modify('-1 day')] as $date){
    $day=$date->format('Y-m-d');
    if($day<\Mosa2\Health\START)continue;
    $h=\Mosa2\Health\history($mosa_input['dir'],$date,$now);
    $counts=array_intersect_key($h,array_flip(['expected','seen','ok','reads','p95','first','broken']));
    $counts['marks']=hash('sha256',implode('',array_column($h['hours'],'marks')));
    $out['days'][$day]=$counts;
}
echo json_encode($out,JSON_THROW_ON_ERROR);
"""


def snapshot(r, transport, binary, directory):
    code = Path(__file__).resolve().parents[2] / "api/health.php"
    return r.php(transport, binary, HEALTH, file=r.web.TEST_ROOT+"/api/health.php",
                 digest=hashlib.sha256(code.read_bytes()).hexdigest(), dir=directory)


def healthy(row):
    beat = row.get("heartbeat") or {}
    return (beat.get("age_s", 181) <= 180 and not row["problems"]
            and row.get("db") is not None and row.get("ticks") is not None
            and not any(t["http_failed"] or t["failed"] for t in row["ticks"]))


def crosscheck(report, rows, start, observed):
    marks = bytearray(b"-"*report["expected"])
    first = None
    for row in rows:
        marks[(row["time"]-start)//60] = ord("+") if healthy(row) else ord("!")
        if first is None and row.get("confirmed"):
            first = row["confirmed"]["checked"]
    expected = dict(expected=report["expected"], seen=len(rows), ok=marks.count(b"+"),
                    reads=report["reads"], p95=report["reader_p95_ms"], first=first,
                    broken=0, marks=hashlib.sha256(marks).hexdigest())
    differences = [k for k in expected if observed.get(k) != expected[k]]
    report.update(health_differences=differences, health_ok=expected["ok"],
                  flagged_minutes=marks.count(b"!"))
    if differences:
        report["complete"] = False


def berlin(ts):
    return datetime.fromtimestamp(ts, BERLIN).strftime("%H:%M:%S")


def diagnostics(rows):
    # No identifiers, prices or holdings in Actions. Keep unlike failures separate.
    events = []
    first = None
    for row in rows:
        db = row.get("db") or {}
        v = row.get("view") or {}
        confirmed = row.get("confirmed")
        if confirmed and confirmed["checked"] == row["time"] and first is None:
            for quote in (db.get("quotes") or {}).values():
                if (len(quote) == 5 and quote[0] == confirmed.get("id")
                        and quote[4] == confirmed.get("saved") and (v.get("first") or {}).get("id") == quote[0]):
                    first = dict(market=berlin(quote[2]), received=berlin(quote[3]),
                                 saved=berlin(quote[4]), checked=berlin(row["time"]),
                                 matched=v["matched"], advanced=v["advanced"], titles=db["count"])
                    break
        if healthy(row):
            continue
        bad = sum(t["http_failed"] for t in row.get("ticks") or [])
        failed = sum(t["failed"] for t in row.get("ticks") or [])
        if len(events)<32:
            events.append(dict(at=berlin(row["time"]), problems=row["problems"], http=bad,
                               failed=failed, titles=db.get("count"), absent=db.get("missing"),
                               invalid=db.get("invalid"), mismatch=v.get("mismatch")))
    return dict(first_trace=first, exceptions=events)
