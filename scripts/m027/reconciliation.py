"""Read-only checks for the M2 journal. Only publish counts, venue codes and times."""
from collections import Counter, defaultdict
from datetime import datetime
from zoneinfo import ZoneInfo

BERLIN = ZoneInfo("Europe/Berlin")
VENUES = {"XFRA", "XETR", "XETA", "XGAT", "TGAT", "XGRM", "XOSL", "XPAR", "XAMS", "XBRU", "XMIL", "XHKG"}


def clock(ts):
    # Include offset so both occurrences of a repeated autumn hour stay distinct.
    return datetime.fromtimestamp(ts, BERLIN).strftime("%H:%M %z")


def coverage(minutes, ticks, start, ceiling, day_closed=False):
    """Match by actual start, even when a run is first seen in a later minute."""
    tick_slots = Counter(s // 60 for s in ticks)
    beats = {b["start"] // 60 for r in minutes.values() if (b := r.get("heartbeat"))}
    missing, no_tick, blocked, details = [], [], set(), []
    awaiting = None
    for slot in range(start // 60, ceiling // 60):
        row = minutes.get(slot)
        if not row:
            missing.append(slot)
        # A run finishing after the probe at :25 is commonly recorded in
        # the following minute. Keep this edge out of the confirmed gaps.
        if (not day_closed and slot == ceiling//60-1 and not tick_slots[slot]
                and row and row.get("db") is not None and row.get("ticks") is not None):
            awaiting = clock(slot*60)
            continue
        if not tick_slots[slot]:
            no_tick.append(slot)
        if (row is None or row.get("db") is None or row.get("ticks") is None
                or tick_slots[slot] != 1):
            blocked.add(slot // 15 * 900)
        if row is not None and tick_slots[slot] == 1:
            continue
        if len(details) >= 32:
            continue
        before, after = minutes.get(slot-1), minutes.get(slot+1)
        def adjacent(sample):
            if not sample:
                return None
            b = sample.get("heartbeat") or {}
            return {"probe_s": sample["time"] % 60, "age_s": b.get("age_s"),
                    "runs": len(sample["ticks"]) if sample.get("ticks") is not None else None}
        details.append(dict(at=clock(slot*60), probe=row is not None, runs=tick_slots[slot],
                            completion_seen=slot in beats, before=adjacent(before), after=adjacent(after)))
    return dict(missing=len(missing), awaiting=awaiting, no_start=len(no_tick), both=len(set(missing) & set(no_tick)),
                extra_starts=sum(n-1 for n in tick_slots.values()),
                blocked_quarters=[clock(ts) for ts in sorted(blocked)], details=details,
                through=clock(ceiling-60) if ceiling>start else None)


def http_periods(ticks):
    """fault_counts validates labels and reconciles each run before this call."""
    periods = defaultdict(list)
    for t, tick in sorted(ticks.items()):
        for label in tick.get("http_faults") or {}:
            periods[label].append(t)
    return {key:dict(first=clock(times[0]), last=clock(times[-1]), runs=len(times))
            for key, times in sorted(periods.items())}


# Reuse the restricted account and prepared profile reader. Return only the
# previous Berlin session to the private report, never to its output.
PREVIOUS = r"""
$db->exec("SET SESSION MAX_EXECUTION_TIME=1800");
$db->exec("SET SESSION time_zone='+00:00'");
$day=$mosa_input['day'];
$today=(new DateTimeImmutable('@'.$mosa_input['now']))->setTimezone(new DateTimeZone('Europe/Berlin'));
if($today->modify('-1 day')->format('Y-m-d')!==$day)exit(4);
require_once $base.'/mosa2-test.scharwerk.de/api/market_volume_batch.php';
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
if(realpath($folder.'/volume-profiles')!==$folder.'/volume-profiles')exit(5);
$q=$db->prepare("SELECT i.normalized_value isin,a.created_at registered,v.asset_id,v.venue,v.session_date,v.source_id,
    v.coverage,v.market_at,v.observed_at,v.pieces,v.basis
    FROM m2_market_session_volumes v
    JOIN m2_asset_identifiers i ON i.asset_id=v.asset_id AND i.identifier_type='isin'
        AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6))
    JOIN m2_assets a ON a.entity_id=v.asset_id AND a.status='active'
    JOIN m2_entities e ON e.id=v.asset_id AND e.status='active'
    WHERE v.session_date=?");
$q->execute([$day]);
$out=[];
foreach($q as $r){
    $isin=$r['isin']; $mic=$r['venue'];
    if(isset($out[$isin][$mic]))exit(6);
    $market=strtotime($r['market_at'].' UTC');
    $seen=strtotime($r['observed_at'].' UTC');
    if($market===false || $seen===false)exit(7);
    $profile=\Mosa2\DayVolume\preparedBins($folder,$r);
    $registered=strtotime($r['registered'].' UTC');
    $out[$isin][$mic]=[$r['coverage'],$market,$seen,(int)$r['pieces'],$profile!==null,$registered];
}
$db->rollBack();
echo json_encode((object)$out,JSON_THROW_ON_ERROR);
"""


def daily_only(mic, coverage, market):
    return mic == "XHKG" and coverage == "complete" and market and market % 86400 == 0


def pairs(book):
    return {(isin, mic): value for isin, venues in (book or {}).items() for mic, value in venues.items()}


def closing(rows, start, stop, ceiling, stored=None):
    """One cumulative balance per day/title/venue. Never sum successive snapshots."""
    seen, confirmed = set(), {}
    counts = defaultdict(Counter)
    # Journal timestamps are persisted observations, not a count of HTTP calls.
    # A repeated row is never a second receipt. Reset on a changed balance.
    cutoff = int(datetime.fromtimestamp(start, BERLIN).replace(hour=22, minute=30).timestamp())
    frankfurt = {}
    partial = Counter()
    def group(pair):
        mic = pair[1]
        return counts[mic if mic in VENUES else "other"]
    def kind(pair, value, until):
        status, market, received, qty = value
        if (status not in ("complete","partial") or type(qty) is not int or qty < 0
                or not market or not received or not start <= market < stop
                or not market <= received <= until):
            return "invalid"
        if daily_only(pair[1],status,market):
            return "daily"
        return status
    for row in rows:
        book = pairs((row.get("db") or {}).get("volumes"))
        for pair, value in book.items():
            seen.add(pair)
            state = kind(pair,value,row["time"])
            if pair[1] == "XFRA" and row["time"] >= cutoff:
                if state == "invalid" or not value[3] or value[2] < cutoff:
                    frankfurt.pop(pair, None)
                else:
                    balance = (value[1], value[3])
                    old = frankfurt.get(pair)
                    if not old or old[0] != balance or value[2] < old[1]:
                        frankfurt[pair] = (balance, value[2])
            if state == "invalid":
                group(pair)["invalid_samples"] += 1
            if state == "complete":
                balance = (value[1],value[3])
                if pair in confirmed:
                    group(pair)["repeat" if balance == confirmed[pair] else "changed"] += 1
                confirmed[pair] = balance
            elif pair in confirmed and state == "partial":
                group(pair)["reopened"] += 1
                del confirmed[pair]
    # Do not silently use the previous minute if the terminal sample is absent.
    last = rows[-1] if rows and rows[-1]["time"]//60 == ceiling//60-1 else {}
    terminal = (last.get("db") or {}).get("volumes")
    latest = pairs(terminal)
    reference = pairs(stored)
    for pair in seen | reference.keys():
        c = group(pair)
        if pair not in latest:
            # A newly registered asset can import prior HK daily bars. Do not
            # mark a missing terminal sample, vanished position or unrelated
            # later correction as a registration. Never count backfills as closes.
            ref = reference.get(pair)
            if (terminal is not None and ceiling == stop and pair not in seen and ref
                    and len(ref) >= 6 and type(ref[5]) is int and stop <= ref[5] <= ref[2]
                    and daily_only(pair[1],ref[0],ref[1]) and start <= ref[1] < stop
                    and type(ref[3]) is int and ref[3] >= 0):
                c["daily_new_registration"] += 1
                continue
            c["absent_last"] += 1
            continue
        value = latest[pair]
        state = kind(pair,value,last["time"])
        c[state] += 1
        if pair[1] == "XFRA" and state == "partial" and ceiling > cutoff:
            if not value[3]:
                partial["zero"] += 1
            elif value[2] < cutoff:
                partial["before_cutoff"] += 1
            elif value[2] - frankfurt[pair][1] < 60:
                partial["no_second_60s"] += 1
            else:
                partial["two_seen_60s"] += 1
        if stored is None:
            continue
        ref = reference.get(pair)
        if ref is None:
            c["absent_db"] += 1
            continue
        if value != ref[:4]:
            c["different"] += 1
            for key, a, b in zip(("status","market","received","pieces"),value,ref):
                if a != b:
                    c["different_"+key] += 1
            continue
        if state == "complete":
            if ref[4] is True and pair[1] in VENUES:
                c["verified"] += 1
            else:
                c["unverified"] += 1
    review = terminal is None or any(
        v.get(key) for v in counts.values() for key in
        ("different","unverified","absent_db","absent_last","reopened","changed","invalid_samples"))
    return dict(closed=ceiling == stop, compared=stored is not None and terminal is not None, review_needed=review,
                last_present=terminal is not None, venues={k:dict(v) for k,v in sorted(counts.items())},
                xfra_partial=dict(partial))

# Compare up to six missing minutes per day with the independent receipt
# index. A payload is evidence of activity, not proof of a complete run.
RECEIPTS = r"""
$db->exec("SET SESSION MAX_EXECUTION_TIME=1800");
$db->exec("SET SESSION time_zone='+00:00'");
$ids=$db->query("SELECT id FROM m2_sources WHERE source_key LIKE 'provider:%'")->fetchAll(PDO::FETCH_COLUMN);
if(!$ids || count($ids)>512 || count($mosa_input['slots'])>12)exit(8);
$list=implode(',',array_fill(0,count($ids),'?'));
$q=$db->prepare("SELECT FLOOR(UNIX_TIMESTAMP(observed_at)/60) slot,COUNT(*) n
    FROM m2_provider_fetches FORCE INDEX (ix_fetch_source_time)
    WHERE source_id IN ($list) AND observed_at>=? AND observed_at<? GROUP BY slot");
$out=[];
foreach ($mosa_input['slots'] as $s) {
    if(!is_int($s) || $s%60 || $s>time() || $s<time()-3*86400)exit(9);
    $q->execute([...$ids,gmdate('Y-m-d H:i:s',$s-60),gmdate('Y-m-d H:i:s',$s+120)]);
    $counts=array_column($q->fetchAll(),'n','slot');
    $slot=intdiv($s,60);
    $out[]=[(int)($counts[$slot-1]??0),(int)($counts[$slot]??0),(int)($counts[$slot+1]??0)];
}
$db->rollBack();
echo json_encode($out,JSON_THROW_ON_ERROR);
"""


def check_receipts(reports, read):
    targets = []
    for report in reports:
        missing = [d for d in report["minute_check"]["details"] if not d["probe"]]
        for d in missing[:6]:
            t = datetime.strptime(report["day"]+" "+d["at"], "%Y-%m-%d %H:%M %z")
            targets.append((int(t.timestamp()), d))
    if not targets:
        return
    results = read([s for s,_ in targets])
    if len(results) != len(targets):
        raise ValueError("receipt count mismatch")
    for (_, detail), values in zip(targets,results):
        if len(values) != 3 or any(type(n) is not int or n < 0 for n in values):
            raise ValueError("invalid receipt totals")
        detail["receipts"] = values
