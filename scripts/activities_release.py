"""NOVA test site only. Preserve unrelated live page content."""
import difflib
import subprocess
import base64
import hashlib
import json
import time
import market_release_check as r

WEB='api/activity_store.php api/nova_chat_store.php api/s01/ai.php api/activities.php assets/css/activities.css assets/js/activities.js assets/main-activity.html aktivitaeten.html assets/js/reader_status.js assets/main-doku.html index.html gesundheitsmonitor.html marktdaten.html wochenanalyse.html ai.html home.html doku.html anbieter-labor.html'.split()
NEW=set('api/activity_store.php api/activities.php assets/css/activities.css assets/js/activities.js assets/main-activity.html aktivitaeten.html'.split())
BASE='31c3aea18781798a9266a90e847e54ad0bc98610'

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
            if path in NEW:
                require(current in (None,data))
                return data
            before=subprocess.check_output(['git','show',BASE+':'+path])
            if current in (before,data):
                return data
            require(current is not None)
            if path.endswith('.html'):
                if path in ('doku.html','assets/main-doku.html'):
                    start=b'  <section id="aktivitaeten">'
                    end=b'  <section id="designstudie">'
                    require(current.count(end)==1 and data.count(start)==1 and start not in current)
                    current=current.replace(end,data[data.index(start):data.index(end)]+end,1)
                if path!='assets/main-doku.html':
                    old_tag=next(l for l in before.splitlines() if b'assets/js/reader_status.js?v=' in l)
                    new_tag=next(l for l in data.splitlines() if b'assets/js/reader_status.js?v=' in l)
                    require(current.count(old_tag)==1)
                    current=current.replace(old_tag,new_tag)
                return current
            require(path=='api/nova_chat_store.php')
            base, target = before.splitlines(True), data.splitlines(True)
            for op,i,j,a,b in difflib.SequenceMatcher(None,base,target,autojunk=False).get_opcodes():
                if op=='equal': continue
                left=1 if i==j else 0
                anchor=b''.join(base[i-left:j])
                replacement=b''.join(target[a-left:b])
                if not anchor.strip() or anchor.strip() in (b'{',b'}') or current.count(anchor)!=1:
                    raise ValueError('Ambiguous change in '+path+' at '+str(i+1))
                current=current.replace(anchor,replacement,1)
            require(subprocess.run(['php','-l'],input=current,capture_output=True).returncode==0)
            return current
        files=[(k,merge(k,data)) for k,data in files]
        r.testsite.persist_backup(hashes,contents,config['password'])
        require(r.testsite.backup_files(fs,files)[0]==hashes)
        desired={k:hashlib.sha256(v).hexdigest() for k,v in files}
        try:
            r.web.upload(fs,r.web.TEST_ROOT,files,profile='test')
            require(r.testsite.backup_files(fs,files)[0]==desired)
            print('Activities verified',len(files),'testsite files',flush=True)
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
