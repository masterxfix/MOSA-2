"""M02.7. Read the independent minute journal and publish only aggregate diagnostics."""
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
import base64
import hashlib
import json
import math
import os
import re
import shutil
import stat
import subprocess
import time
import zlib

from collector_watch import probe_web
from m027.consistency import crosscheck, diagnostics, snapshot
from m027.reconciliation import PREVIOUS, RECEIPTS, VENUES, check_receipts, closing, coverage as minute_coverage, daily_only, http_periods

BERLIN = ZoneInfo("Europe/Berlin")
NEW_YORK = ZoneInfo("America/New_York")
START = date(2026, 12, 21)
TOP = Path(__file__).resolve().parents[2]


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def percentile(values, p):
    if not values:
        return None
    data = sorted(values)
    return data[math.ceil(p * len(data) / 100) - 1]


def us_day(key):
    code = "const c=require('./assets/js/market_indicators.js'); console.log(JSON.stringify(c.session(process.argv[1])))"
    return json.loads(subprocess.check_output(["node", "-e", code, key], cwd=TOP))


def midnight(day):
    return int(datetime.combine(day, datetime.min.time(), BERLIN).timestamp())


def fault_counts(ticks):
    # Older minute records only contain a total. A new counter must reconcile
    # with that total before any breakdown is shown in the report.
    groups = Counter()
    legacy = detailed = 0
    for tick in ticks:
        if 'http_faults' not in tick:
            legacy += tick['http_failed']
            continue
        detailed += 1
        data = tick['http_faults']
        # A PHP array without entries encodes as [].
        if data == []:
            data = {}
        require(isinstance(data, dict) and all(
            re.fullmatch(r'(?:unknown|[a-z0-9_]{1,64}/[a-z0-9_]{1,64}):(?:no_status|[145][0-9]{2})', label)
            and type(n) is int and n>0 for label,n in data.items()), 'invalid HTTP detail')
        require(sum(data.values()) == tick['http_failed'], 'different HTTP totals')
        groups.update(data)
    return dict(http_faults=dict(groups), http_without_detail=legacy, detailed_ticks=detailed)


def volume_health(beats):
    """Count each observed collector completion once, even if two probes see it."""
    out = {}
    for key in ("storage_errors", "rating_errors"):
        known = [b for b in beats if key in b]
        failed = sorted(b["start"] for b in known if b[key])
        out[key] = dict(checked=len(known), runs=len(failed), titles=sum(b[key] for b in known),
                        first=datetime.fromtimestamp(failed[0], BERLIN).strftime("%H:%M") if failed else None,
                        last=datetime.fromtimestamp(failed[-1], BERLIN).strftime("%H:%M") if failed else None)
    return out


def volume_by_venue(rows, start, stop):
    # Journal keys are private. Only known exchange codes can leave this function.
    venues = {}
    snapshot_lags = []
    for row in rows:
        db = row.get("db") or {}
        for isin, book in (db.get("volumes") or {}).items():
            for mic, (coverage, market, received, _) in book.items():
                stats = venues.setdefault(mic if mic in VENUES else "other", dict(
                    pairs=set(), minutes=set(), ages=[], updates={}, daily=set(), invalid=0))
                stats["pairs"].add((isin, mic))
                stats["minutes"].add(row["time"])
                if not (market and received and 0 < market <= received <= row["time"]):
                    stats["invalid"] += 1
                    continue
                if daily_only(mic, coverage, market):
                    if start <= received < stop:
                        stats["daily"].add((isin, market, received))
                    continue
                # The age of the same snapshot changes every minute. Its lag does not.
                stats["ages"].append(row["time"] - market)
                snapshot_lags.append(received - market)
                if start <= received < stop:
                    stats["updates"][(isin, mic, market, received)] = received - market
    result = {}
    for mic, stats in sorted(venues.items()):
        lags = list(stats["updates"].values())
        result[mic] = dict(pairs=len(stats["pairs"]), minutes=len(stats["minutes"]),
                           samples=len(stats["ages"]), age_p95_s=percentile(stats["ages"], 95),
                           invalid=stats["invalid"], daily=len(stats["daily"]), updates=len(lags),
                           lag_p95_s=percentile(lags, 95),
                           lag_ge_30m=sum(v >= 1800 for v in lags))
    return result, percentile(snapshot_lags, 95)


def us_window(day, rows, ticks, ceiling):
    start = int(datetime(day.year, day.month, day.day, 8, 30, tzinfo=NEW_YORK).timestamp())
    end = start + 121 * 60  # Include the 10:30 minute in New York.
    stop = min(ceiling, end)
    expected = max(0, (stop - start) // 60)
    samples = [r for r in rows if start <= r["time"] < stop]
    reads = [r["reader_ms"] for r in samples if "reader_ms" in r]
    runs = [ticks[t] for t in sorted(ticks) if start <= t < stop]
    gaps = [b["start"] - a["start"] for a, b in zip(runs, runs[1:])]
    beats = {r["heartbeat"]["start"]: r["heartbeat"] for r in rows
             if r.get("heartbeat") and start <= r["heartbeat"]["start"] < stop}
    problems = Counter(p for r in samples for p in r["problems"])
    venues, snapshot_lag = volume_by_venue(samples, start, stop)
    quotes = []
    today = midnight(day)
    for r in samples:
        db = r.get("db") or {}
        quotes.extend(r["time"] - q[2] for q in (db.get("quotes") or {}).values()
                      if today <= q[2] <= r["time"])
    return dict(start=datetime.fromtimestamp(start, BERLIN).strftime("%H:%M"),
                through=datetime.fromtimestamp(end - 60, BERLIN).strftime("%H:%M"),
                closed=ceiling >= end, expected=expected, minutes=len(samples), gaps=expected-len(samples),
                reads=len(reads), reader_p95_ms=percentile(reads, 95), reader_max_ms=max(reads, default=None),
                reads_over_2s=sum(v > 2000 for v in reads), issues=dict(problems),
                positions=sum((r.get("db") or {}).get("count", 0) for r in samples),
                quotes=len(quotes), age_today_p95_s=percentile(quotes, 95),
                ticks=len(runs), tick_gap_max_s=max(gaps, default=None),
                http=sum(t["http"] for t in runs), http_failed=sum(t["http_failed"] for t in runs),
                failed=sum(t["failed"] for t in runs), unavailable=sum(t["unavailable"] for t in runs),
                **fault_counts(runs), **volume_health(beats.values()),
                venue_pairs=sum(v["pairs"] for v in venues.values()),
                snapshot_lag_p95_s=snapshot_lag, venues=venues)


def summarize(day, samples, now, observed=None, stored=None):
    start, stop = midnight(day), midnight(day + timedelta(days=1))
    # Exclude the open minute. Absence and failures must never improve coverage.
    ceiling = min(stop, now // 60 * 60)
    minutes = {}
    for row in samples:
        stamp = row["time"]
        require(start <= stamp < stop and row["day"] == day.isoformat() and stamp <= now + 5, "invalid day")
        if stamp < ceiling:
            slot = stamp // 60
            require(slot not in minutes, "duplicate minute")
            minutes[slot] = row
    expected = max(0, (ceiling-start)//60)
    rows = [minutes[k] for k in sorted(minutes)]
    reports, ticks, issues = {}, {}, Counter()
    transitions = []
    readers, ages = [], []
    opening, all_ages, feed_lags = [], [], []
    us = us_day(day.isoformat())
    coverage = Counter()
    first = None
    audit_errors = 0
    for row in rows:
        issues.update(row['problems'])
        if row.get('event'):
            issues['event_'+row['event']] += 1
            if len(transitions)<12 and row["event"] in ("warning","recovery"):
                transitions.append(dict(at=datetime.fromtimestamp(row['time'],BERLIN).strftime('%H:%M %z'),
                                        event=row['event'], reasons=row['problems']))
        beat = row.get("heartbeat")
        if beat:
            reports[beat['start']] = beat
        if row.get("ticks") is None:
            audit_errors += 1
        for tick in row.get("ticks") or []:
            if start <= tick["start"] < ceiling:
                ticks[tick["start"]] = tick
        if row.get("confirmed") and first is None:
            first = row['confirmed']['checked']
        if 'reader_ms' in row:
            readers.append(row['reader_ms'])
        local = datetime.fromtimestamp(row['time'], BERLIN)
        if day.weekday()<5 and '0845'<=local.strftime('%H%M')<'0930' and 'reader_ms' in row:
            opening.append(row['reader_ms'])
        db = row.get("db")
        if db:
            coverage["positions"] += db['count']
            coverage["missing"] += db['missing']
            coverage["invalid"] += db['invalid']
            for quote in (db["quotes"] or {}).values():
                # Age of the current quote and delay of the original feed are separate.
                all_ages.append(max(0,row['time']-quote[2]))
                if quote[2] >= start:
                    ages.append(max(0,row['time']-quote[2]))
                    feed_lags.append(quote[3]-quote[2])
    window = us_window(day, rows, ticks, ceiling) if us else {}
    if window.get("quotes"):
        coverage["us_quotes"] = window["quotes"]
    counts = Counter()
    for tick in ticks.values():
        for key in ("http", "http_failed", "titles", "failed", "unavailable"):
            counts[key] += tick[key]
    starts = sorted(ticks)
    gaps = [b-a for a,b in zip(starts, starts[1:])]
    valid = len(rows)==expected and audit_errors==0 and bool(ticks) and bool(readers)
    report = dict(day=day.isoformat(), minutes=len(rows), expected=expected, gaps=expected-len(rows),
                ticks=len(ticks), reports=len(reports), tick_gap_p95_s=percentile(gaps,95),
                tick_gap_max_s=max(gaps,default=None), audit_errors=audit_errors,
                heartbeat_age_max_s=max((r['heartbeat']['age_s'] for r in rows if r.get('heartbeat')),default=None),
                http=counts['http'], http_failed=counts['http_failed'],
                http_error_pct=round(100*counts['http_failed']/counts['http'],2) if counts['http'] else None,
                attempts=counts['titles'], failed=counts['failed'], unavailable=counts['unavailable'],
                reads=len(readers), reader_p95_ms=percentile(readers,95), reader_max_ms=max(readers,default=None),
                reads_over_2s=sum(v>2000 for v in readers), age_today_p95_s=percentile(ages,95),
                age_all_p95_s=percentile(all_ages,95), feed_lag_today_p95_s=percentile(feed_lags,95),
                de_window_reader_p95_ms=percentile(opening,95), de_reads=len(opening), us_reads=window.get("reads", 0),
                volume_health=volume_health([b for t,b in reports.items() if start <= t < ceiling]),
                us_window=window or None,
                slow_reads=[datetime.fromtimestamp(r['time'],BERLIN).strftime("%H:%M")
                            for r in rows if r.get('reader_ms',0)>2000][:10],
                matched_today_at=datetime.fromtimestamp(first,BERLIN).strftime('%H:%M:%S') if first else None,
                us_session=us, us_reader_p95_ms=window.get("reader_p95_ms"), us_venue_pairs=window.get("venue_pairs",0),
                us_volume_lag_p95_s=window.get("snapshot_lag_p95_s"), coverage=dict(coverage), issues=dict(issues),
                complete=bool(valid and stop<=ceiling and rows and not any(issues.values())))
    report["first_transitions"]=transitions
    report.update(diagnostics(rows))
    report.update(fault_counts(ticks.values()))
    report["http_periods"] = http_periods(ticks)
    slots = report["minute_check"] = minute_coverage(minutes,ticks,start,ceiling,day_closed=ceiling==stop)
    report["closing"] = closing(rows,start,stop,ceiling,stored)
    if slots["blocked_quarters"]:
        report["complete"] = False
    if observed is not None:
        crosscheck(report,rows,start,observed)
    return report


def read_file(fs, path, limit=2097152):
    info=fs.lstat(path)
    require(stat.S_ISREG(info.st_mode) and info.st_size<=limit and not info.st_mode & 0o077, "private file")
    with fs.open(path, "rb") as f:
        data=f.read(limit+1)
    require(len(data)<=limit, "private file size")
    return data


def unzip(raw):
    inflater=zlib.decompressobj(31)
    out=inflater.decompress(raw,16777216)
    require(inflater.eof and not inflater.unused_data, "incomplete or oversized archive")
    return json.loads(out)


def review(fs, folder, now, health=None, previous=None):
    today=datetime.fromtimestamp(now,BERLIN).date()
    if today<START:
        probe=json.loads(read_file(fs,folder+"/standby.json"))
        require(probe['active'] is False and probe['runs']>=2 and not probe['problems']
                and probe['start']==START.isoformat() and -5<=now-probe['at']<3900, "standby not confirmed")
        print("M027_STANDBY",probe['runs'],probe['titles'],probe['matched'],probe['reader_ms'])
        return []
    last=json.loads(read_file(fs,folder+"/last.json"))
    require(-5<=(int(time.time()) if health is not None else now)-last["time"]<155, "minute journal stale")
    # Freeze the cut before transfer. The host can replace an hourly file while
    # the previous day is being read, especially when the runner is far away.
    keys=sorted(fs.listdir(folder), reverse=True)
    result=[]
    for day in (today, today-timedelta(days=1)):
        if day<START:
            continue
        samples=[]
        for name in keys:
            if re.fullmatch(day.isoformat()+r'-\d\d-[+-]\d{4}\.json\.gz',name):
                rows=unzip(read_file(fs,folder+'/'+name))
                require(len(rows)<=60, "invalid hour")
                for minute,row in rows.items():
                    require(int(minute)==row["time"]//60 and
                            datetime.fromtimestamp(row['time'],BERLIN).strftime('%Y-%m-%d-%H-%z.json.gz')==name,
                            "archive time mismatch")
                    if row["time"]//60<now//60:
                        samples.append(row)
        observed=health.get(day.isoformat(),{}) if health is not None else None
        result.append(summarize(day,samples,now,observed,previous if day < today else None))
    print("M027_LAST",now-last["time"],"seconds",json.dumps(last["problems"]))
    return result[::-1]

def benchmark(raw):
    """Render the checked out shell with an in-memory read from the M2 test host. No outbound browser traffic."""
    from playwright.sync_api import sync_playwright
    from urllib.parse import urlparse
    payload=unzip(base64.b64decode(raw,validate=True))
    ms=payload['ms']
    require(0<ms<30000 and payload['data']['registered'], "empty render input")
    seen=[]
    def serve(route):
        path=urlparse(route.request.url)
        name=path.path.lstrip('/')
        if path.hostname!="m2.test":
            route.abort()
        elif name=="api/market.php" and path.query.startswith("view=registered"):
            seen.append(True)
            time.sleep(ms/1000)
            route.fulfill(json=payload['data'])
        elif (name=="marktdaten.html" or name.startswith("assets/")) and (TOP/name).resolve().is_relative_to(TOP) and (TOP/name).is_file():
            route.fulfill(path=TOP/name)
        else:
            route.fulfill(status=404,json={})
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=shutil.which("google-chrome"),headless=True)
        page=browser.new_page(viewport={'width':1920,'height':1080},timezone_id="Europe/Berlin",service_workers="block")
        page.route("**/*",serve)
        page.goto("http://m2.test/marktdaten.html",wait_until='domcontentloaded',timeout=20000)
        try:
            page.wait_for_function("""() => !!document.querySelector('[data-data-success="true"]')
                && !!document.querySelector('[data-page-load-time]')?.title
                && document.querySelectorAll('[data-isin-table] tr').length>0""",timeout=12000)
        except Exception:
            print('M027_RENDER_CHECK',len(seen),page.evaluate("""() => [
                !!window.MosaIsinLookup,document.querySelectorAll('[data-isin-table] tr').length,
                !!document.querySelector('[data-page-load-time]')?.title,
                !!document.querySelector('[data-data-success]'),
                !!document.querySelector('[data-data-success="true"]')]"""))
            raise
        title=page.locator("[data-page-load-time]").inner_text()
        count=page.locator("[data-isin-table] tr").count()
        require(seen and count>=len(payload['data']['registered']),"incomplete render")
        browser.close()
    value,unit=title.split()
    require(unit in ('ms','s'),"browser metric")
    return dict(reader_ms=ms,synthetic_ms=round(float(value.replace(',','.'))*(1000 if unit=='s' else 1)),rows=count)


def publish_window(f, day, window):
    if not window:
        return
    w = window
    print(f'\n### US-Start am {day} · {w["start"]}–{w["through"]} Uhr Berlin\n', file=f)
    if not w["expected"]:
        print("Noch keine volle Minute im Zeitfenster.", file=f)
        return
    def value(v, unit):
        return "–" if v is None else f"{v} {unit}"
    state = "Fenster beendet" if w["closed"] else "Zwischenstand"
    print(f'{state} · {w["minutes"]}/{w["expected"]} Minuten · {w["reads"]} Serverabrufe · '
          f'{w["reads_over_2s"]} über 2 s · Maximum {value(w["reader_max_ms"], "ms")} · '
          f'{w["quotes"]}/{w["positions"]} Tageskurse · Kursalter P95 {value(w["age_today_p95_s"], "s")}\n', file=f)
    print(f'{w["ticks"]} Sammlerläufe · {w["http_failed"]}/{w["http"]} HTTP-Fehler · '
          f'{w["failed"]} fehlgeschlagene Titelabrufe · {w["issues"].get("volume",0)} Minuten mit Volumenwarnung · '
          f'{w["storage_errors"]["runs"]} Abschlüsse mit Speicherfehlern · '
          f'{w["rating_errors"]["runs"]} mit Bewertungsfehlern\n', file=f)
    if not w["venues"]:
        print("Keine Volumenstände erfasst.", file=f)
        return
    print("| Platz | Titel/Platz-Paare | Minuten mit Stand | Alter P95 | Neue Stände | Verzögerung P95 | Ab 30 min | Tageswerte ohne Uhrzeit | Ungültige Zeitpaare |", file=f)
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|", file=f)
    for mic, v in w["venues"].items():
        print(f'| {mic} | {v["pairs"]} | {v["minutes"]} | {value(v["age_p95_s"],"s")} | '
              f'{v["updates"]} | {value(v["lag_p95_s"],"s")} | {v["lag_ge_30m"]} | {v["daily"]} | {v["invalid"]} |', file=f)
    print("\nAlter ab Marktzeit je Messung. Verzögerung bis zur Erfassung je neuem Stand im Fenster. "
          "Bei ruhigem Handel können beide Werte auch ohne Störung steigen.", file=f)


def publish_checks(f,r):
    m = r["minute_check"]
    print(f'\n#### Minuten bis {m["through"] or "Tagesbeginn"}\n',file=f)
    for event in r.get("first_transitions",[]):
        label = "Warnung" if event["event"]=="warning" else "Entwarnung"
        print(f'- {event["at"]} · {label} {", ".join(event["reasons"])}',file=f)
    print(f'{m["missing"]} fehlende Messungen · {m["no_start"]} Minuten ohne protokollierten Start · '
          f'{m["both"]} Minuten ohne beides · {m["extra_starts"]} zusätzliche Starts',file=f)
    if m.get("awaiting"):
        print(f'- {m["awaiting"]} · jüngste Messung vorhanden, Startprotokoll noch offen. '
              'Vergleich bis zum nächsten Bericht zurückstellen.',file=f)
    for d in m["details"]:
        print(f'- {d["at"]} · Messung {"ja" if d["probe"] else "nein"} · Starts {d["runs"]} · '
              f'Abschluss beobachtet {"ja" if d["completion_seen"] else "nein"}',file=f)
        if "receipts" in d:
            print("  - Archivierte Anbieterantworten davor / in der Minute / danach · "+
                  " / ".join(map(str,d["receipts"])),file=f)
    if m["blocked_quarters"]:
        print('Zeitvergleich offen ab Viertelstundenbeginn (Berlin) · '+', '.join(m["blocked_quarters"]),file=f)
    c = r["closing"]
    if c.get("xfra_partial"):
        x = c["xfra_partial"]
        print(f'\nFrankfurt · Teilstände nach Erfassungszeit im Journal. Vor 22:30 zuletzt erfasst '
              f'{x.get("before_cutoff",0)} · ab 22:30 ohne zweiten Zeitstempel im Abstand von mindestens '
              f'60 s {x.get("no_second_60s",0)} · mit zweitem Zeitstempel {x.get("two_seen_60s",0)} · '
              f'ohne Umsatz {x.get("zero",0)}. Abrufe mit identischem Inhalt sind im Archiv nicht einzeln zählbar.',file=f)
    label = "Abgleich mit dem Vortagsbestand" if c["compared"] else "Kein Schlussabgleich"
    print(f'\n#### {label}\n',file=f)
    if not c["last_present"]:
        print("Letzte Messminute ohne Datenbankstand. Kein Ersatz durch ältere Werte.",file=f)
    if c["venues"]:
        print("| Platz | Bestätigt | Davon geprüft | Teilstände | Nur Tageswert | Wiederholungen | Geändert | Abweichend | Fehlend |", file=f)
        print("|---|---:|---:|---:|---:|---:|---:|---:|---:|",file=f)
        for mic,v in c["venues"].items():
            checked = v.get("verified",0) if c["compared"] else "–"
            print(f'| {mic} | {v.get("complete",0)} | {checked} | {v.get("partial",0)} | '
                  f'{v.get("daily",0)} | {v.get("repeat",0)} | {v.get("changed",0)} | '
                  f'{v.get("different",0)} | {v.get("absent_last",0)+v.get("absent_db",0)} |',file=f)
        for mic,v in c["venues"].items():
            if v.get("daily_new_registration"):
                print(f'\n{mic} · {v["daily_new_registration"]} Tageswerte erst nach dem Tageswechsel '
                      'für neu registrierte Titel geladen. Im Abschluss des Vortags nicht enthalten.',file=f)
            if v.get("invalid_samples") or v.get("reopened") or v.get("unverified"):
                print(f'\n{mic} · Ungültige Stichproben {v.get("invalid_samples",0)} · '
                      f'Wieder offen {v.get("reopened",0)} · Unbestätigter Profilabgleich {v.get("unverified",0)}',file=f)
        print("\nJe Titel und Platz zählt nur der letzte Stand. Die Prüfung umfasst Status, Marktzeit, "
              "Erfassung, Stückzahl und passende Profilsumme. Tageswerte ohne Uhrzeit zählen separat.",file=f)


def publish(rows):
    for row in rows:
        print("M027_DAY",json.dumps({k:v for k,v in row.items() if k != "us_window"},sort_keys=True))
        if row["us_window"]:
            print("M027_US",json.dumps(dict(day=row["day"], **row["us_window"]),sort_keys=True))
    summary=os.environ.get('GITHUB_STEP_SUMMARY')
    if not summary:
        return
    with open(summary,'a',encoding='utf-8') as f:
        print('## M02.7 · Dauerbetrieb\n',file=f)
        print('Erfasst werden geschlossene Minuten in Berliner Zeit. Kursalter bezieht sich auf heutige Kurse. Die Warngrenze von 180 Sekunden ist vorläufig.\n',file=f)
        if not rows:
            print('Bereitschaft geprüft. Die Messreihe beginnt am 21.12.2026 um 00:00 Uhr MEZ.',file=f)
            return
        print('| Datum | Minuten | Lücken | Läufe | Abstand P95 | Datenabruf P95 | HTTP-Fehler | Ohne Kurs | Kursalter P95 | Erste Zuordnung heute |',file=f)
        print('|---|---:|---:|---:|---:|---:|---:|---:|---:|---|',file=f)
        def unit(v,s):return '–' if v is None else str(v)+' '+s
        for r in rows:
            print('|',r["day"],'|',str(r["minutes"])+'/'+str(r["expected"]),'|',r['gaps'],'|',r['ticks'],'|',
                  unit(r['tick_gap_p95_s'],'s'),'|',unit(r['reader_p95_ms'],'ms'),'|',
                  unit(r['http_error_pct'],'%'),'|',r['unavailable'],'|',unit(r['age_today_p95_s'],'s'),'|',
                  r['matched_today_at'] or '–','|',file=f)
        print('\n| Datum | 08:45–09:30 MEZ/MESZ | US-Start ±60 min | Über 2 s | Fehler pro Titelabruf | Warnungen | Entwarnungen |',file=f)
        print('|---|---:|---:|---:|---:|---:|---:|',file=f)
        for r in rows:
            print('|',r["day"],'|',unit(r["de_window_reader_p95_ms"],"ms"),'|',unit(r["us_reader_p95_ms"],"ms"),'|',
                  r["reads_over_2s"],'|',str(r["failed"])+'/'+str(r["attempts"]),'|',
                  r["issues"].get("event_warning",0),'|',r["issues"].get("event_recovery",0),'|',file=f)
        print('\n### Abgleich mit dem Gesundheitsmonitor\n',file=f)
        for r in rows:
            if "health_differences" not in r:
                continue
            status="Abweichung bei "+", ".join(r["health_differences"]) if r["health_differences"] else "stimmt überein"
            print(f'- {r["day"]} · Minutenverlauf {status} · {r["flagged_minutes"]} auffällige Minuten · '
                  f'{r["http_failed"]} von {r["http"]} HTTP-Anfragen fehlerhaft · '
                  f'{r["de_reads"]} Abrufe im DE-Fenster · {r["us_reads"]} im US-Fenster',file=f)
            if r["http_without_detail"]:
                print(f'  - Ältere HTTP-Fehler ohne Aufschlüsselung · {r["http_without_detail"]}',file=f)
            for label,n in sorted(r["http_faults"].items()):
                source,status=label.split(":")
                source=source.replace("/", " · ") if source!="unknown" else "Quelle unbekannt"
                status="ohne Statuscode" if status=="no_status" else "HTTP "+status
                span=r["http_periods"][label]
                print(f'  - {source} · {status} · {n} Fehler in {span["runs"]} Läufen · '
                      f'{span["first"]} bis {span["last"]}',file=f)
            first=r.get("first_trace")
            if first:
                print(f'  - Erster bestätigter Tageskurs · Markt {first["market"]} · erfasst {first["received"]} · '
                      f'gespeichert {first["saved"]} · Anzeige geprüft {first["checked"]} (Berlin)',file=f)
        for r in rows:
            print(f'\n### Volumen am {r["day"]} · beobachtete Abschlussmeldungen\n', file=f)
            for key, label in (("storage_errors","Speicherung"), ("rating_errors","Bewertung")):
                v = r["volume_health"][key]
                span = f' · erster und letzter betroffener Lauf {v["first"]}–{v["last"]} Uhr' if v["runs"] else ""
                print(f'- {label} · {v["runs"]}/{v["checked"]} Läufe mit Fehler · {v["titles"]} Titelfehler{span}', file=f)
            if r["slow_reads"]:
                print('- Abrufe über 2 s, erste zehn Uhrzeiten · '+', '.join(r["slow_reads"]), file=f)
            publish_checks(f,r)
            publish_window(f, r["day"], r["us_window"])
        print('\nP95 bezeichnet den Wert, den 95 % der Messungen höchstens erreichen. Der Bericht misst den serverseitigen Abruf. Browser und HTTPS werden separat geprüft.',file=f)


def main():
    import market_release_check as r
    from m027.install import ROOT, active, CRON, MARKET, LABEL
    web,code,elapsed=probe_web()
    print("M027_HTTPS",web,code,elapsed)
    summary=os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary,"a",encoding="utf-8") as f:
            print(f'HTTPS · {code} · {elapsed} ms. Eine Anmeldeaufforderung belegt nur die Erreichbarkeit.\n',file=f)
    rows = None
    for attempt in range(2):
        stage="ssh"
        try:
            with r.ssh.ssh_client(r.testsite.configuration(),{},r.paramiko) as transport:
                stage="schedule"
                cron=r.run(transport,CRON)
                observers=active(cron,LABEL)
                market,=active(cron,MARKET)
                require(market.split()[:5]==[b'*']*5 and len(observers)==1 and observers[0].split()[:5]==[b'*']*5,
                        "unexpected schedule")
                script,=re.findall(re.escape(ROOT)+r"/[0-9a-f]{40}/monitor\.php",observers[0].decode())
                stage="php"
                binary,_=r.remote.capability(transport)
                stage="observer"
                with r.paramiko.SFTPClient.from_transport(transport) as fs:
                    live=read_file(fs,script)
                    require(live==(TOP/'scripts/m027/monitor.php').read_bytes(),"observer revision mismatch")
                    print("M027_SCHEDULE minute collector=1 observer=1 observer_sha256",hashlib.sha256(live).hexdigest())
                    if rows is None:
                        stage="health"
                        h=snapshot(r,transport,binary,ROOT+"/data")
                        require(abs(int(time.time())-h["now"])<=30, "health clock")
                        stage="previous_session"
                        yesterday=datetime.fromtimestamp(h["now"],BERLIN).date()-timedelta(days=1)
                        previous = None
                        if yesterday >= START:
                            previous=r.php(transport,binary,r.DB+PREVIOUS,day=yesterday.isoformat(),now=h["now"])
                            require(isinstance(previous,dict),"invalid session check")
                        stage="archive"
                        pending=review(fs,ROOT+"/data",h["now"],h["days"],previous)
                        stage="gap_receipts"
                        check_receipts(pending,lambda slots:r.php(transport,binary,r.DB+RECEIPTS,slots=slots))
                        rows=pending
                        publish(rows)
                        stage="consistency"
                        require(not any(row["health_differences"] for row in rows),"different minute reports")
                stage="reader"
                probe=json.loads(r.run(transport,binary+" "+script+" --probe"))
                print("M027_READER",probe)
                stage="render_input"
                raw=r.run(transport,binary+" "+script+" --render")
            break
        except Exception as exc:
            # Do not expose user data, server paths, remote output or arbitrary error text.
            reason=type(exc).__name__
            if isinstance(exc,r.remote.ProbeError) and str(exc) in {"SSH_COMMAND_TIMEOUT","SSH_OUTPUT_LIMIT",
                    "SSH_SESSION_CHANNEL_REJECTED","SSH_EXEC_REQUEST_REJECTED","SSH_STDERR_LIMIT"}:
                reason=str(exc)
            print("M027_STAGE_FAILED",stage,reason,attempt+1)
            transient=isinstance(exc,(OSError,r.paramiko.SSHException,r.remote.ProbeError)) or (
                type(exc) is RuntimeError and str(exc)=="market release command failed")
            if attempt or not transient or reason in {"SSH_OUTPUT_LIMIT","SSH_STDERR_LIMIT"}:
                raise
            time.sleep(8)
    render=benchmark(raw)
    print("M027_ISOLATED_CHROME",render)
    if summary:
        with open(summary,'a',encoding='utf-8') as f:
            print(f"\nChrome im Prüfsystem · {render['synthetic_ms']} ms mit {render['reader_ms']} ms Serverzeit. "
                  "Lokale Seitenkopie mit aktuellen Marktdaten, ohne Webübertragung und Zusatzindizes.",file=f)
    if any(row["minute_check"]["blocked_quarters"] or row["closing"]["review_needed"] or row.get('flagged_minutes') or row['issues'] or row['failed'] or row['audit_errors'] or row['reads_over_2s'] for row in rows):
        print('M027_REVIEW Zeitreihe mit Auffälligkeiten. Einzelheiten im Tagesprotokoll.')
    require(web in ("protected_http_reachable","market_html_reachable"), "HTTPS check")
    require(not probe['problems'] and probe['titles'] and probe['matched']+probe['advanced']==probe['titles'],
            "live probe unhealthy")


if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        # Never disclose provider payloads, account names or output of a failed remote command.
        print("M027_REVIEW_FAILED",type(exc).__name__)
        raise SystemExit(1)
