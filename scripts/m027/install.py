"""Install one private M2 observer. Preserve all existing jobs, including the sole market collector."""
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import time

import market_release_check as r

ROOT = r.releases.PERIODIC + "/m027"
MARKET = b"/scripts/market_collector/mosa_tick.php"
CRON = "/usr/bin/crontab -l"
LABEL = b"/m027/"


def active(cron, part):
    return [l for l in cron.splitlines() if not l.lstrip().startswith(b"#") and part in l]


def switch(cron, line):
    market = active(cron, MARKET)
    if len(market) != 1 or market[0].split()[:5] != [b"*"] * 5 or not cron.endswith(b"\n"):
        raise ValueError("one active M2 minute job required")
    old = active(cron, LABEL)
    if len(old) > 1:
        raise ValueError("ambiguous schedule")
    if old:
        if not re.fullmatch(re.escape(line).replace(re.search(rb'/([0-9a-f]{40})/monitor\.php',line)[1],
                                                  rb'[0-9a-f]{40}'),old[0]):
            raise ValueError("unexpected existing schedule")
        return b"".join(line+b"\n" if l==old[0]+b"\n" else l for l in cron.splitlines(keepends=True))
    return cron+line+b"\n"


def verified_sample(fs,sha):
    from datetime import datetime
    from zoneinfo import ZoneInfo
    from m027.review import read_file, unzip
    last=json.loads(read_file(fs,ROOT+"/data/last.json"))
    if last.get("release")!=sha:
        return None
    ts=last["time"]
    key=datetime.fromtimestamp(ts,ZoneInfo("Europe/Berlin")).strftime("%Y-%m-%d-%H-%z.json.gz")
    row=unzip(read_file(fs,ROOT+"/data/"+key))[str(ts//60)]
    if row["time"]!=ts or row["ticks"] is None or not row["heartbeat"] or not row["db"]:
        raise ValueError("archive verification failed")
    if any("http_faults" not in t or sum((t["http_faults"] or {}).values())!=t["http_failed"] for t in row["ticks"]):
        raise ValueError("HTTP accounting")
    return dict(at=ts,release=sha,titles=row["db"]["count"],ticks=len(row["ticks"]),archive_verified=True)


def install():
    sha = os.environ["GITHUB_SHA"]
    if not re.fullmatch("[0-9a-f]{40}", sha) or os.environ["GITHUB_REF"]!="refs/heads/main":
        raise ValueError("main only")
    folder = ROOT + "/" + sha
    path = folder + "/monitor.php"
    data = Path("scripts/m027/monitor.php").read_bytes()
    with r.ssh.ssh_client(r.testsite.configuration(), {}, r.paramiko) as transport:
        binary, _ = r.remote.capability(transport)
        if not binary.startswith("/"):
            raise ValueError("absolute PHP path required")
        def run(cmd, payload=b""):
            return r.run(transport, cmd, payload)
        run("/usr/bin/test -x /usr/bin/timeout")
        cmd=shlex.join(["/usr/bin/timeout","-k","3","45",binary,*r.remote.PHP_FLAGS,path])
        line=("* * * * * "+cmd+" --run >/dev/null 2>&1").encode()
        before=run(CRON)
        after=switch(before,line)
        expected=os.environ.get("M027_PREVIOUS_SHA256")
        with r.paramiko.SFTPClient.from_transport(transport) as fs:
            if expected:
                from m027.review import read_file
                old,=active(before,LABEL)
                previous,=re.findall(re.escape(ROOT)+r"/[0-9a-f]{40}/monitor\.php",old.decode())
                if hashlib.sha256(read_file(fs,previous)).hexdigest()!=expected:
                    raise ValueError("unexpected previous revision")
                print("M027_PREVIOUS_VERIFIED",expected,flush=True)
            for dest in (ROOT,ROOT+"/data",folder):
                r.releases.directory(fs,dest)
            r.releases.write(fs,path,data)
        run(shlex.join([binary,"-l",path]))
        print("M027_HASH",hashlib.sha256(data).hexdigest(),flush=True)
        def healthy(probe):
            return (probe["start"]=="2026-12-21" and not probe["problems"] and probe["titles"]>0
                    and probe["titles"]==probe["matched"]+probe["advanced"] and probe["matched"]>0
                    and 0<=probe["age_s"]<=180 and probe["reader_ms"]>0)
        probe=json.loads(run(cmd+" --probe"))
        print("M027_PROBE",probe,flush=True)
        live=probe['active']
        if not healthy(probe) or live!=bool(expected):
            raise ValueError("unexpected phase or reader health")
        if run(CRON)!=before:
            raise ValueError("concurrent cron edit")
        run("/usr/bin/crontab -",after)
        try:
            if run(CRON)!=after:
                raise ValueError("schedule readback")
            print("M027_CRON 1 existing market job unchanged, 1 observer per minute",flush=True)
            deadline=time.monotonic()+210
            evidence={}
            while time.monotonic()<deadline:
                time.sleep(8)
                with r.paramiko.SFTPClient.from_transport(transport) as fs:
                    if live:
                        result=verified_sample(fs,sha)
                        if not result:
                            continue
                    else:
                        try:
                            with fs.open(ROOT+"/data/standby.json","rb") as f:
                                result=json.loads(f.read(8192))
                        except FileNotFoundError:
                            continue
                if result.get("release")!=sha or result["at"] in evidence:
                    continue
                print("M027_AUTOMATIC",result,flush=True)
                if (not live and not healthy(result)) or not result.get('archive_verified'):
                    raise ValueError("observer health")
                evidence[result["at"]]=result
                if len(evidence)>=2 and 45<=max(evidence)-min(evidence)<=90 and (not live or any(t['ticks'] for t in evidence.values())):
                    break
            else:
                raise ValueError("two automatic samples missing")
            if run(CRON)!=after:
                raise ValueError("schedule changed during verification")
            print("M027_READY samples",len(evidence),"gap_s",max(evidence)-min(evidence),"live" if live else "standby only")
        except BaseException:
            if run(CRON)==after:
                run("/usr/bin/crontab -",before)
                if run(CRON)!=before:
                    raise RuntimeError("rollback readback")
                print("M027_ROLLBACK verified")
            raise


if __name__=="__main__":
    install()
