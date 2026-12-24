"""NOVA test site only. Preserve unrelated live page content."""
import difflib
import subprocess
import base64
import hashlib
import json
import time
import market_release_check as r

WEB='api/nova_ai_approval.php api/s01/ai.php api/nova_chat.php assets/css/nova_approval.css assets/js/nova_approval.js assets/main-doku.html index.html gesundheitsmonitor.html marktdaten.html wochenanalyse.html ai.html home.html doku.html anbieter-labor.html'.split()
NEW={'api/nova_ai_approval.php','assets/css/nova_approval.css','assets/js/nova_approval.js'}
BASE='981e1360e67798951db2bb9f568df3d92ea46a40'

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
                marker=b'  <section id="nova-lesen">'
                end=b'  <section id="designstudie">'
                def section(raw):
                    require(raw.count(marker)==1 and raw.count(end)==1)
                    return raw[raw.index(marker):raw.index(end)]
                if path in ('doku.html','assets/main-doku.html'):
                    require(section(current) in (section(before),section(data)))
                    current=current.replace(section(current),section(data),1)
                if path!='assets/main-doku.html':
                    line=b'  <script src="assets/js/nova_chat.js?v=m2-chat-1" defer></script>'
                    new=b'  <script src="assets/js/nova_approval.js?v=1" defer></script>'
                    require(current.count(line)==1 and current.count(new)<=1)
                    if new not in current: current=current.replace(line,line+b'\n'+new)
                return current
            require(path=='api/nova_chat.php')
            # Keep unrelated live-only Codex changes intact.
            base, target = before.splitlines(True), data.splitlines(True)
            for op,i,j,a,b in difflib.SequenceMatcher(None,base,target,autojunk=False).get_opcodes():
                if op=='equal': continue
                left=1 if i==j else 0
                if i==j and base[i-1].strip()==b'});':
                    left=0
                    j+=1
                    b+=1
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
