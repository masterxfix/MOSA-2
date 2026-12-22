"""Expand the single private Nel job to five sources on the M2 test host."""
import shlex
import base64
import hashlib
import json
import re
import time
from pathlib import Path
import market_release_check as r

WEB=['api/health.php','assets/js/health.js','assets/css/health.css','assets/main-doku.html',
     'doku.html','gesundheitsmonitor.html','ai.html','home.html','index.html','marktdaten.html','wochenanalyse.html','assets/main-health.html']

def require(value):
    if not value:
        raise ValueError('press release check failed')

ROOT=r.releases.PERIODIC+'/availability'
CRON='/usr/bin/crontab -l'
KEYS=['nel','rhm','ionq','drone','max']
READ=r"""
$out=[];
foreach($mosa_input['keys'] as $id){
    $path=$mosa_input['root'].'/data/'.$id.'.json';
    if(!is_file($path))continue;
    $row=json_decode(file_get_contents($path),true,32,JSON_THROW_ON_ERROR);
    $out[$id]=[$row['at'],$row['kind'],$row['code'],$row['ms'],$row['next']];
}
echo json_encode((object)$out);
"""

def verify(transport,binary,started):
    seen={id:[] for id in KEYS}
    until=time.monotonic()+175
    while time.monotonic()<until:
        time.sleep(6)
        rows=r.php(transport,binary,READ,keys=KEYS,root=ROOT)
        for id,row in rows.items():
            at,kind,code,ms,pause=row
            if at<started or at in seen[id]:
                continue
            seen[id].append(at)
            print("PRESS_HEAD",id,at,kind,code,ms,flush=True)
        if all(len(seen[id])>=2 or (seen[id] and rows[id][4]>time.time()) for id in KEYS):
            for id,ts in seen.items():
                if len(ts)>=2:
                    require(any(26<=b-a<=34 for a,b in zip(ts,ts[1:])))
            return
    raise RuntimeError("Incomplete automatic press measurements")

def rollout(transport,config):
    files=r.testsite.selected_files(json.dumps(WEB))
    binary,_=r.remote.capability(transport)
    with r.paramiko.SFTPClient.from_transport(transport) as fs:
        oldscript=ROOT+'/monitor.php'
        with fs.open(oldscript,'rb') as f:
            require(hashlib.sha256(f.read(65536)).hexdigest()=='a67d088fb5f19ebc187415cd4c148cdd49f1409197ca30483b3ab944e2343272')
        data=Path('scripts/availability/monitor.php').read_bytes()
        script=ROOT+'/press-'+hashlib.sha256(data).hexdigest()[:16]+'.php'
        r.releases.write(fs,script,data)
        r.run(transport,shlex.join([binary,'-l',script]))
        def entry(source,limit):
            cmd=shlex.join(['/usr/bin/timeout','-k','2',limit,binary,*r.remote.PHP_FLAGS,source,'--run'])
            return ('* * * * * '+cmd+' >/dev/null 2>&1\n').encode()
        before=r.run(transport,CRON)
        require(before.count(ROOT.encode())==1 and entry(oldscript,'50') in before.splitlines(keepends=True))
        after=before.replace(entry(oldscript,'50'),entry(script,'59'))
        hashes,contents=r.testsite.backup_files(fs,files)
        require(all(hashes.values()))
        old={k:base64.b64decode(contents[k]) for k in WEB}
        def tags(raw):
            for path in WEB[1:3]:
                key=path.encode()+b'?v='
                raw,n=re.subn(re.escape(key)+b'[0-9a-f]{12}',key+hashlib.sha256(Path(path).read_bytes()).hexdigest()[:12].encode(),raw)
                require(n==1)
            return raw
        files=[(k,tags(old[k]) if k in WEB[6:11] else data) for k,data in files]
        r.testsite.persist_backup(hashes,contents,config['password'])
        require(r.testsite.backup_files(fs,files)[0]==hashes)
        desired={k:hashlib.sha256(v).hexdigest() for k,v in files}
        require(r.run(transport,CRON)==before)
        started=int(time.time())+1
        web_started=False
        try:
            r.run(transport,'/usr/bin/crontab -',after)
            require(r.run(transport,CRON)==after)
            verify(transport,binary,started)
            require(r.testsite.backup_files(fs,files)[0]==hashes)
            web_started=True
            r.web.upload(fs,r.web.TEST_ROOT,files,profile='test')
            require(r.testsite.backup_files(fs,files)[0]==desired)
            result=r.php(transport,binary,r"""
$file=$mosa_input['file'];
if(realpath($file)!==$file || hash_file('sha256',$file)!==$mosa_input['digest']) exit(12);
require $file;
$_SERVER['REQUEST_METHOD']='GET';
$_GET=['press'=>'1'];
ob_start();
$start=microtime(true);
\Mosa2\Health\serve();
$data=json_decode(ob_get_clean(),true,64,JSON_THROW_ON_ERROR);
echo json_encode(['status'=>$data['status'],'ms'=>round(1000*(microtime(true)-$start),2),
 'results'=>array_map(fn($v)=>[$v['code'],time()-$v['at'],$v['next']>time()],$data['press'])]);
""",file=r.web.TEST_ROOT+'/api/health.php',digest=desired['api/health.php'])
            print('PRESS_API',result,flush=True)
            require(result['status']=='ok' and list(result['results'])==KEYS and result['ms']<2000)
            require(all(-3<=v[1]<=75 or v[2] for v in result['results'].values()))
            require(r.run(transport,CRON)==after)
            print('PRESS_ACTIVE verified',len(files),'web hashes and single schedule')
        except BaseException:
            if r.run(transport,CRON)==after:
                r.run(transport,'/usr/bin/crontab -',before)
                require(r.run(transport,CRON)==before)
            if not web_started:
                raise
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
