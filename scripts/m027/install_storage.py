"""Install only the independent M2 size sampler and verify its first scheduled result."""
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import time

import market_release_check as r
from m027.install import active, MARKET, LABEL, CRON, ROOT as OBSERVER

ROOT = r.releases.PERIODIC + "/storage"
TAG = b"/periodic/storage/"


def verify(ok, reason):
    if not ok:
        raise ValueError(reason)


def command(binary, path):
    return shlex.join(["/usr/bin/timeout", "-k", "2", "56", binary, *r.remote.PHP_FLAGS, path])


def revised(before, binary, target, minute):
    verify(before.endswith(b"\n") and 0 <= minute <= 58, "schedule")
    verify(len(active(before, MARKET)) == len(active(before, LABEL)) == 1, "market and observer required")
    old = active(before, TAG)
    verify(len(old) <= 1, "unique storage job")
    suffix = (" * * * * " + command(binary, target) + " --run >/dev/null 2>&1").encode()
    line = str(minute).encode()+b",59"+suffix
    if not old:
        return before+line+b"\n"
    pattern = re.escape(suffix).replace(target.split("/")[-2].encode(), rb"[0-9a-f]{40}")
    verify(re.fullmatch(rb"(?:[0-9]|[1-4][0-9]|5[0-8]),59"+pattern, old[0]), "unrecognized storage job")
    return b"".join(line+b"\n" if s==old[0]+b"\n" else s for s in before.splitlines(keepends=True))


def install():
    sha=os.environ["GITHUB_SHA"]
    verify(re.fullmatch("[0-9a-f]{40}",sha) and os.environ["GITHUB_REF"]=="refs/heads/main", "main only")
    folder=ROOT+"/"+sha
    path=folder+"/storage.php"
    data=Path("scripts/m027/storage.php").read_bytes()
    with r.ssh.ssh_client(r.testsite.configuration(), {}, r.paramiko) as transport:
        binary,_=r.remote.capability(transport)
        verify(binary.startswith("/"), "absolute PHP")
        def run(cmd, payload=b""):
            return r.run(transport,cmd,payload)
        before=run(CRON)
        monitor,=active(before,LABEL)
        script,=re.findall(re.escape(OBSERVER)+r"/[0-9a-f]{40}/monitor\.php",monitor.decode())
        verify(monitor.split()[:5]==[b"*"]*5 and active(before,MARKET)[0].split()[:5]==[b"*"]*5, "minute jobs")
        with r.paramiko.SFTPClient.from_transport(transport) as fs:
            with fs.open(script,"rb") as f:
                live=f.read(131072)
            verify(live==Path("scripts/m027/monitor.php").read_bytes(), "observer drift")
            print("PASS original observation schedule and SHA256",hashlib.sha256(live).hexdigest(),flush=True)
            for name in (ROOT,ROOT+"/data",folder):
                r.releases.directory(fs,name)
            r.releases.write(fs,path,data)
        run(shlex.join([binary,"-l",path]))
        print("PASS private storage script readback",hashlib.sha256(data).hexdigest(),flush=True)
        probe=json.loads(run(command(binary,path)+" --probe"))
        verify(probe["tables"]>=47 and probe["data"]>0 and probe["indexes"]>0, "inventory")
        print("PASS storage read-only probe",json.dumps(probe),flush=True)
        # Distribute sampling across hosts. Always keep a fixed second measurement at :59.
        now=int(run(shlex.join([binary,"-r","echo time();"])))
        first=(now+20)//60+1
        minute=first%60
        if minute==59:
            minute=29
        after=revised(before,binary,path,minute)
        verify(run(CRON)==before, "concurrent edit")
        run("/usr/bin/crontab -",after)
        try:
            verify(run(CRON)==after,"schedule readback")
            print("PASS original jobs preserved, storage minutes",minute,59,flush=True)
            deadline=time.monotonic()+175
            while time.monotonic()<deadline:
                time.sleep(6)
                with r.paramiko.SFTPClient.from_transport(transport) as fs:
                    try:
                        with fs.open(ROOT+"/data/usage.json","rb") as f:
                            saved=json.loads(f.read(262144))
                    except FileNotFoundError:
                        continue
                sample=saved["current"]
                if sample["release"]!=sha or sample["at"]//60<first:
                    continue
                verify(sample["tables"]==probe["tables"] and len(sample["top"])==5 and
                       saved["days"][sample["day"]]["at"]==sample["at"],"automatic inventory")
                verify(run(CRON)==after,"changed during verification")
                print("PASS automatic snapshot",sample["day"],sample["at"],sample["tables"],
                      sample["data"],sample["indexes"],sample["archive"],sample["files"],sample["ms"],flush=True)
                return
            raise TimeoutError("automatic snapshot absent")
        except BaseException:
            if run(CRON)==after:
                run("/usr/bin/crontab -",before)
                verify(run(CRON)==before,"rollback")
                print("Rollback verified")
            raise


if __name__=="__main__":
    install()
