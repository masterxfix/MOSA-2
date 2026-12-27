"""M2 test site only. Preserve unrelated live page content."""
import tempfile
from pathlib import Path
import subprocess
import base64
import hashlib
import json
import time
import market_release_check as r

WEB='api/health.php assets/js/health.js assets/css/health.css assets/main-doku.html aktivitaeten.html index.html gesundheitsmonitor.html marktdaten.html wochenanalyse.html ai.html home.html doku.html'.split()
BASE='74fb69d4f5d8a4886b3a33d8ed0d86f133044cbd'

def require(value):
    if not value:
        raise ValueError('M2 lab release check failed')

def rollout(transport,config):
    files=r.testsite.selected_files(json.dumps(WEB))
    with r.paramiko.SFTPClient.from_transport(transport) as fs:
        hashes,contents=r.testsite.backup_files(fs,files)

        old={k:base64.b64decode(contents[k]) for k in contents}
        def merge(path,data):
            current=old.get(path)
            before=subprocess.check_output(['git','show',BASE+':'+path])
            if current in (before,data):
                return data
            require(current is not None)
            if path.endswith(('.js','.css')):
                raise ValueError('Unexpected bundle revision')
            with tempfile.TemporaryDirectory() as tmp:
                paths=[Path(tmp)/name for name in ('live','base','new')]
                for file,body in zip(paths,(current,before,data)):
                    file.write_bytes(body)
                merged=subprocess.run(['git','merge-file','-p',*paths],capture_output=True)
                if merged.returncode:
                    raise ValueError('Conflicting changes: '+path)
                current=merged.stdout
            if path.endswith('.php'): require(subprocess.run(['php','-l'],input=current,capture_output=True).returncode==0)
            return current
        files=[(k,merge(k,data)) for k,data in files]
        r.testsite.persist_backup(hashes,contents,config['password'])
        require(r.testsite.backup_files(fs,files)[0]==hashes)
        desired={k:hashlib.sha256(v).hexdigest() for k,v in files}
        try:
            r.web.upload(fs,r.web.TEST_ROOT,files,profile='test')
            require(r.testsite.backup_files(fs,files)[0]==desired)
            print('Press indicator verified',len(files),'testsite files',flush=True)
        except BaseException:
            current=r.testsite.backup_files(fs,files)[0]
            r.web.upload(fs,r.web.TEST_ROOT,[(k,v) for k,v in reversed(list(old.items())) if current[k]==desired[k]],profile='test')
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
