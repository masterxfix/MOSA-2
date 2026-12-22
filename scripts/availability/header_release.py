"""Publish the Nel header on the test site without touching the running worker."""
import base64
import hashlib
import json
import re
import time
from pathlib import Path
import market_release_check as r

WEB=['api/health.php','assets/js/health.js','assets/css/health.css','assets/main-doku.html',
     'doku.html','gesundheitsmonitor.html','ai.html','home.html','index.html','marktdaten.html','wochenanalyse.html']

def require(value):
    if not value:
        raise ValueError('header release check failed')

def rollout(transport,config):
    files=r.testsite.selected_files(json.dumps(WEB))
    binary,_=r.remote.capability(transport)
    with r.paramiko.SFTPClient.from_transport(transport) as fs:
        hashes,contents=r.testsite.backup_files(fs,files)
        require(all(hashes.values()))
        old={k:base64.b64decode(contents[k]) for k in WEB}
        def tags(raw):
            for path in WEB[1:3]:
                key=path.encode()+b'?v='
                raw,n=re.subn(re.escape(key)+b'[0-9a-f]{12}',key+hashlib.sha256(Path(path).read_bytes()).hexdigest()[:12].encode(),raw)
                require(n==1)
            return raw
        files=[(k,tags(old[k]) if k in WEB[5:] else data) for k,data in files]
        r.testsite.persist_backup(hashes,contents,config['password'])
        require(r.testsite.backup_files(fs,files)[0]==hashes)
        desired={k:hashlib.sha256(v).hexdigest() for k,v in files}
        try:
            r.web.upload(fs,r.web.TEST_ROOT,files,profile='test')
            require(r.testsite.backup_files(fs,files)[0]==desired)
            result=r.php(transport,binary,r"""
$file=$mosa_input['file'];
if(realpath($file)!==$file || hash_file('sha256',$file)!==$mosa_input['digest']) exit(12);
require $file;
$_SERVER['REQUEST_METHOD']='GET';
$_GET=['nel'=>'1'];
ob_start();
$start=microtime(true);
\Mosa2\Health\serve();
$data=json_decode(ob_get_clean(),true,64,JSON_THROW_ON_ERROR);
echo json_encode(['status'=>$data['status'],'age'=>time()-($data['nel']['at']??0),
 'code'=>$data['nel']['code']??0,'ms'=>round(1000*(microtime(true)-$start),2),'keys'=>array_keys($data)]);
""",file=r.web.TEST_ROOT+'/api/health.php',digest=desired['api/health.php'])
            print('NEL_HEADER',result,flush=True)
            require(result['status']=='ok' and result['keys']==['status','now','nel'] and result['ms']<2000)
        except BaseException:
            current=r.testsite.backup_files(fs,files)[0]
            r.web.upload(fs,r.web.TEST_ROOT,[(k,v) for k,v in old.items() if current[k]==desired[k]],profile='test')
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
