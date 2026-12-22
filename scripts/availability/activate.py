"""One-time rollout on the M2 test host. Never change existing cron jobs."""
import base64
import hashlib
import json
import os
import re
from pathlib import Path
import shlex
import time

import market_release_check as r

ROOT=r.releases.PERIODIC+'/availability'
SCRIPT=ROOT+'/monitor.php'
CRON='/usr/bin/crontab -l'
WEB=['api/health.php','assets/js/health.js','assets/main-health.html','assets/main-doku.html',
     'gesundheitsmonitor.html','doku.html','ai.html','home.html','index.html','marktdaten.html','wochenanalyse.html']
CHECK=r"""
$file=$mosa_input['file'];
if(realpath($file)!==$file || hash_file('sha256',$file)!==$mosa_input['digest']) exit(12);
require $file;
$_SERVER['REQUEST_METHOD']='GET';
$_GET=[];
ob_start();
$start=microtime(true);
\Mosa2\Health\serve();
$data=json_decode(ob_get_clean(),true,64,JSON_THROW_ON_ERROR);
echo json_encode(['status'=>$data['status'],'at'=>$data['nel']['at']??0,
 'code'=>$data['nel']['code']??0,'elapsed'=>round(1000*(microtime(true)-$start))]);
"""

def require(value,why):
    if not value:
        raise ValueError(why)

def main():
    require(os.environ['GITHUB_REF']=='refs/heads/main','main only')
    config=r.testsite.configuration()
    files=r.testsite.selected_files(json.dumps(WEB))
    script=Path('scripts/availability/monitor.php').read_bytes()
    with r.ssh.ssh_client(config,{},r.paramiko) as transport:
        binary,_=r.remote.capability(transport)
        require(binary.startswith('/'),'PHP path')
        def run(cmd,data=b''):
            return r.run(transport,cmd,data)
        require(r.php(transport,binary,'echo json_encode(function_exists("curl_init") || (ini_get("allow_url_fopen") && in_array("https",stream_get_wrappers(),true)));'),'PHP HTTPS support')
        before=run(CRON)
        require(before.endswith(b'\n') and ROOT.encode() not in before and before.count(b'/m027/')==1,'schedule preflight')
        cmd=shlex.join(['/usr/bin/timeout','-k','2','50',binary,*r.remote.PHP_FLAGS,SCRIPT,'--run'])
        after=before+('* * * * * '+cmd+' >/dev/null 2>&1\n').encode()
        with r.paramiko.SFTPClient.from_transport(transport) as fs:
            r.releases.directory(fs,ROOT)
            r.releases.directory(fs,ROOT+'/data')
            r.releases.write(fs,SCRIPT,script)
            run(shlex.join([binary,'-l',SCRIPT]))
            hashes,contents=r.testsite.backup_files(fs,files)
            require(all(hashes.values()),'existing web files required')
            old=[(name,base64.b64decode(contents[name])) for name in WEB]
            # Preserve the live project overview and other unrelated page contents.
            def update_tag(page):
                tag=re.search(rb'health\.js\?v=[0-9a-f]{12}',dict(files)['gesundheitsmonitor.html'])[0]
                updated,n=re.subn(rb'health\.js\?v=[0-9a-f]{12}',tag,page)
                require(n==1,'health script reference')
                return updated
            files=[(k,update_tag(dict(old)[k]) if k in WEB[6:] else v) for k,v in files]
            r.testsite.persist_backup(hashes,contents,config['password'])
            require(run(CRON)==before,'cron drift')
            run('/usr/bin/crontab -',after)
            deployed=False
            try:
                require(run(CRON)==after,'cron readback')
                samples=[]
                deadline=time.monotonic()+175
                while time.monotonic()<deadline:
                    time.sleep(4)
                    try:
                        with fs.open(ROOT+'/data/nel.json','rb') as f:
                            row=json.loads(f.read(32768))
                    except FileNotFoundError:
                        continue
                    if row['at'] in samples or abs(time.time()-row['at'])>22:
                        continue
                    print('NEL_HEAD',row['at'],row['kind'],row['code'],row['ms'],flush=True)
                    require(row['kind']=='ok' and row['code']==200,'HEAD baseline')
                    samples.append(row['at'])
                    if len(samples)==3:
                        break
                require(len(samples)==3 and all(26<=b-a<=34 for a,b in zip(samples,samples[1:])),'cadence')
                require(r.testsite.backup_files(fs,files)[0]==hashes,'web drift')
                deployed=True
                r.web.upload(fs,r.web.TEST_ROOT,files,profile='test')
                require(r.testsite.backup_files(fs,files)[0]=={k:hashlib.sha256(v).hexdigest() for k,v in files},'web hashes')
                result=r.php(transport,binary,CHECK,file=r.web.TEST_ROOT+'/api/health.php',
                             digest=hashlib.sha256(dict(files)['api/health.php']).hexdigest())
                print('NEL_HEALTH',result,flush=True)
                require(result['status']=='ok' and result['at']>=samples[-1] and result['code']==200 and result['elapsed']<2000,'health readback')
                require(run(CRON)==after,'schedule readback')
                print('NEL_ACTIVE',len(files),'web hashes verified, previous jobs unchanged')
            except BaseException:
                if run(CRON)==after:
                    run('/usr/bin/crontab -',before)
                    require(run(CRON)==before,'cron rollback')
                if deployed:
                    current=r.testsite.backup_files(fs,files)[0]
                    restore=[(k,v) for k,v in old if current[k]==hashlib.sha256(dict(files)[k]).hexdigest()]
                    r.web.upload(fs,r.web.TEST_ROOT,restore,profile='test')
                    require(r.testsite.backup_files(fs,files)[0]==hashes,'web rollback')
                raise

if __name__=='__main__':
    main()
