"""S01 test site only. Preserve unrelated live page content."""
import subprocess
import base64
import hashlib
import json
import re
import time
from pathlib import Path
import market_release_check as r

WEB=['assets/main-doku.html','doku.html']

def require(value):
    if not value:
        raise ValueError('S01 lab release check failed')

def rollout(transport,config):
    files=r.testsite.selected_files(json.dumps(WEB))
    with r.paramiko.SFTPClient.from_transport(transport) as fs:
        hashes,contents=r.testsite.backup_files(fs,files)

        old={k:base64.b64decode(contents[k]) for k in contents}
        def merge(path,data):
            anchor="    <p>Im isolierten S01-Test prüft PHP nach einer bestätigten Anmeldung zusätzlich eine signierte Meldung eines simulierten Lesers. S2 zeigt Testdepotdaten, S3 zusätzlich ein Testjournal. Entnahme, Wechsel oder Ausfall entziehen die Zusatzrechte. Eine Meldung gilt höchstens 850 ms ab der Serveranfrage. Das öffentliche Zugangslabor bleibt auf S1 begrenzt.</p>".encode('utf-8')
            current=old[path]
            require(data.count(anchor)==1)
            if current.count(anchor)==1: return current
            lines=current.splitlines(True)
            marks=[i for i,line in enumerate(lines) if b'href="s01-labor.html"' in line and b'S01-Zugangslabor' in line]
            require(len(marks)==1)
            lines.insert(marks[0]+1,anchor+b'\n')
            return b''.join(lines)
        files=[(k,merge(k,data)) for k,data in files]
        r.testsite.persist_backup(hashes,contents,config['password'])
        require(r.testsite.backup_files(fs,files)[0]==hashes)
        desired={k:hashlib.sha256(v).hexdigest() for k,v in files}
        try:
            r.web.upload(fs,r.web.TEST_ROOT,files,profile='test')
            require(r.testsite.backup_files(fs,files)[0]==desired)
            print('S01 verified',len(files),'testsite files',flush=True)
        except BaseException:
            current=r.testsite.backup_files(fs,files)[0]
            r.web.upload(fs,r.web.TEST_ROOT,[(k,v) for k,v in old.items() if current[k]==desired[k]],profile='test')
            for k in reversed(list(desired)):
                if k not in old and current[k]==desired[k]:
                    fs.remove(r.web.TEST_ROOT+'/'+k)
            require(r.testsite.backup_files(fs,files)[0]==hashes)
            raise

if __name__=='__main__':
    config=r.testsite.configuration()
    for attempt in range(3):
        connected=False
        try:
            with r.ssh.ssh_client(config,{},r.paramiko) as transport:
                connected=True
                rollout(transport,config)
            break
        except TimeoutError:
            if connected or attempt==2:
                raise
            time.sleep(5)
