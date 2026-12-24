"""NOVA test site only. Preserve unrelated live page content."""
import difflib
import re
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
            before=subprocess.check_output(['git','show','8515ffdcf5a73e11486d14663f42f480ae2a8cbf:'+path])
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
            require(path in ('api/nova_chat.php','api/nova_chat_store.php'))
            # Preserve live-only additions. Apply only unique, exact lines of our change.
            base, target = before.splitlines(True), data.splitlines(True)
            for op,i,j,a,b in difflib.SequenceMatcher(None,base,current.splitlines(True),autojunk=False).get_opcodes():
                if op!='equal':
                    part=b''.join(current.splitlines(True)[a:b])
                    funcs=re.findall(rb'function ([a-zA-Z_]+)\(',part)
                    print('Live variation',path,op,i+1,j,a+1,b,funcs,'market' if b'market' in part.lower() else '')
            for op,i,j,a,b in difflib.SequenceMatcher(None,base,target,autojunk=False).get_opcodes():
                if op=='equal':
                    continue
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
