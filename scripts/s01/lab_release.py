"""S01 test site only. Preserve unrelated live page content."""
import subprocess
import base64
import hashlib
import json
import re
import time
from pathlib import Path
import market_release_check as r

WEB=['api/s01/session.php','assets/css/s01-labor.css','assets/js/s01-labor.js',
     's01-labor.html','assets/main-doku.html','doku.html']

def require(value):
    if not value:
        raise ValueError('S01 lab release check failed')

def rollout(transport,config):
    files=r.testsite.selected_files(json.dumps(WEB))
    lib=Path('api/s01/lib')
    vendor=sorted(lib.rglob('*.php'))+[lib/'LICENSE.txt']
    require(len(vendor)==15 and all(p.is_file() and not p.is_symlink() for p in vendor))
    files=[(p.as_posix(),p.read_bytes()) for p in vendor]+files
    with r.paramiko.SFTPClient.from_transport(transport) as fs:
        hashes,contents=r.testsite.backup_files(fs,files)

        old={k:base64.b64decode(contents[k]) for k in contents}
        def merge(path,data):
            if path not in ('assets/main-doku.html','doku.html'):
                require(path not in old or old[path]==data)
                return data
            before=subprocess.check_output(['git','show','HEAD^:'+path])
            if old[path] in (before,data):
                return data
            # Apply only the reviewed edits on top of existing test-site variants.
            import difflib
            current=old[path]
            a,b=before.splitlines(True),data.splitlines(True)
            for op,i,j,k,l in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
                if op=='equal': continue
                if i==j:
                    j+=1
                    l+=1
                source,target=b''.join(a[i:j]),b''.join(b[k:l])
                if source and current.count(source)==1:
                    current=current.replace(source,target,1)
                elif target and current.count(target)==1:
                    continue
                else:
                    raise ValueError('Different live section: '+path)
            return current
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
