"""NOVA test site only. Preserve unrelated live page content."""
import subprocess
import base64
import hashlib
import json
import time
import market_release_check as r

WEB=['api/nova_pages.php','api/health.php','api/nova_chat_store.php','api/nova_chat.php',
     'assets/main-doku.html','doku.html']

def require(value):
    if not value:
        raise ValueError('NOVA lab release check failed')

def rollout(transport,config):
    files=r.testsite.selected_files(json.dumps(WEB))
    with r.paramiko.SFTPClient.from_transport(transport) as fs:
        hashes,contents=r.testsite.backup_files(fs,files)

        old={k:base64.b64decode(contents[k]) for k in contents}
        def merge(path,data):
            current=old.get(path)
            if path=='api/nova_pages.php':
                require(current in (None,data))
                return data
            before=subprocess.check_output(['git','show','HEAD^:'+path])
            if current in (before,data):
                return data
            if path in ('assets/main-doku.html','doku.html'):
                tag=b'  <section id="designstudie">'
                marker=b'  <section id="nova-lesen">'
                require(current.count(tag)==1 and data.count(tag)==1 and data.count(marker)==1)
                section=data[data.index(marker):data.index(tag)]
                if marker in current:
                    require(section in current)
                    return current
                return current.replace(tag,section+tag,1)
            if path=='api/health.php':
                original=before.splitlines()[-1]
                target=data.splitlines()[-1]
                require(current.count(original)==1 and before.replace(original,target)==data)
                return current.replace(original,target)
            raise ValueError('Different live file: '+path)
        files=[(k,merge(k,data)) for k,data in files]
        r.testsite.persist_backup(hashes,contents,config['password'])
        require(r.testsite.backup_files(fs,files)[0]==hashes)
        desired={k:hashlib.sha256(v).hexdigest() for k,v in files}
        try:
            r.web.upload(fs,r.web.TEST_ROOT,files,profile='test')
            require(r.testsite.backup_files(fs,files)[0]==desired)
            print('NOVA verified',len(files),'testsite files',flush=True)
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
