"""S01 test site only. Preserve unrelated live page content."""
import subprocess
import base64
import hashlib
import json
import re
import time
from pathlib import Path
import market_release_check as r

WEB=["api/s01/ai-content.php","api/ai-view.php","assets/main-ai.html","ai.html","assets/main-doku.html","doku.html"]

def require(value):
    if not value:
        raise ValueError('S01 lab release check failed')

def rollout(transport,config):
    files=r.testsite.selected_files(json.dumps(WEB))
    with r.paramiko.SFTPClient.from_transport(transport) as fs:
        hashes,contents=r.testsite.backup_files(fs,files)

        old={k:base64.b64decode(contents[k]) for k in contents}
        def merge(path,data):
            if path=='api/ai-view.php':
                require(old.get(path) in (None,data))
                return data
            before=subprocess.check_output(['git','show','2552ff99d58d90863a80c8932875413cc199ea72:'+path])
            current=old[path]
            if current in (before,data):
                return data
            if path in ('assets/main-doku.html','doku.html'):
                tag=b'<section id="s01">'
                end=b'</section>'
            elif path=='ai.html':
                tag=b'<main id="inhalt"'
                end=b'</main>'
            else:
                raise ValueError('Different live file: '+path)
            def section(content):
                require(content.count(tag)==1)
                i=content.index(tag)
                return content[i:content.index(end,i)+len(end)]
            source,target=section(before),section(data)
            if section(current) not in (source,target):
                raise ValueError('Different live content: '+path)
            result=current.replace(section(current),target,1)
            if path in ('assets/main-doku.html','doku.html'):
                stamp=rb'<p class="dw-date">.*?</p>'
                dates=[re.search(stamp,x)[0] for x in (before,current,data)]
                require(dates[1] in (dates[0],dates[2]))
                result=result.replace(dates[1],dates[2],1)
            return result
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
