"""M2 testsite only. Versioned private runner, one schedule, encrypted web backup."""
import base64
import hashlib
import json
from pathlib import Path
import shlex
import subprocess
import time
import market_release_check as r

WEB="""api/nova_press.php api/nova_chat.php api/activities.php api/health.php
assets/js/health.js assets/css/health.css assets/main-activity.html assets/main-doku.html
assets/main-overview.html aktivitaeten.html index.html gesundheitsmonitor.html
marktdaten.html wochenanalyse.html ai.html home.html doku.html""".split()
BASE='94bfea29e8895e844239e1f926853b275e33b415'
ROOT=r.releases.PERIODIC+'/nova-press'
CRON='/usr/bin/crontab -l'
LOAD=r"""
require $mosa_input['web'].'/api/health.php';
require $mosa_input['web'].'/api/nova_press.php';
require $mosa_input['release'].'/monitor.php';
require $mosa_input['release'].'/nova_sources.php';
require $mosa_input['release'].'/nova_run.php';
$dir=\Mosa2\NovaPress\folder();
$base=dirname($dir);
"""
INIT=LOAD+r"""
$start=time();
$last=[];
$pause=[];
$events=[];
$rows=\Mosa2\Health\pressSamples($base,$start);
foreach($rows as $id=>$row){
    if(!$row || $row['next']>$start)continue;
    $result=\Mosa2\NovaPress\source($id,0,time());
    if(isset($result['links']))$last[$id]=$result;
    $pause[$id]=$result['until'];
}
$info=\Mosa2\NovaPress\update($dir,static function(&$s)use($start,$rows,$base,$last,$pause){
    if($s)return ['existing'=>true];
    $s=['since'=>$start,'last'=>$last,'pause'=>$pause,'cases'=>[],'log'=>[],'tick'=>0];
    $events=$rows['rhm']['events']??[];
    foreach($events as $idx=>$e){
        $next=$events[$idx+1]??[];
        if($e[1]!=='timeout' || $e[3]!==4502 || \Mosa2\Health\berlin($e[0])->format('YmdHis')!=='20261225155837'
           || ($next[1]??'')!=='ok' || $next[0]-$e[0]!==30)continue;
        $c=\Mosa2\NovaPress\incident('rhm',$e,true);
        $c['back']=$next[0];
        $c['backMs']=$next[3];
        $at=time();
        \Mosa2\NovaPress\logStep($s,$c,$at,'M2','Wiederholung des gespeicherten Verlaufs');
        $obs=\Mosa2\NovaPress\evidence($rows,\Mosa2\Health\pulse($base,$at),'rhm',$at);
        \Mosa2\NovaPress\record($s,$c,0,$at,$obs,$last['rhm']??['reason'=>'Kein Vergleichsstand']);
        $s['cases'][$c['ref']]=$c;
        break;
    }
    return ['test'=>count($s['cases']),'links'=>array_map(fn($v)=>count($v['links']),$last)];
});
echo json_encode($info);
"""
READ=LOAD+r"""
$s=\Mosa2\NovaPress\state($dir);
$v=\Mosa2\NovaPress\reports(time());
$out=['alive'=>$v['alive'],'tick'=>$s['tick'],'test'=>'absent','logged'=>count($s['log'])];
foreach($s['cases'] as $c)if($c['test']){
    $out['test']=$c['steps'][0]['state'];
    $out['reply_bytes']=strlen($c['steps'][0]['answer']??'');
}
echo json_encode($out);
"""

def require(value,msg='NOVA press deployment mismatch'):
    if not value:
        raise ValueError(msg)

def merge(path,current,data,base=BASE):
    if current==data:
        return data
    if path=='api/nova_press.php' and base==BASE:
        require(current is None,path)
        return data
    before=subprocess.check_output(['git','show',base+':'+path])
    if before==current:
        return data
    require(current is not None,path)
    # Live HTML may contain unrelated changes. Apply only unique anchored hunks.
    import difflib
    src,dst=before.splitlines(True),data.splitlines(True)
    for op,i,j,a,b in difflib.SequenceMatcher(None,src,dst,autojunk=False).get_opcodes():
        if op=='equal':
            continue
        left=0 if i!=j else 1
        right=0 if i!=j else 1
        anchor=b''.join(src[i-left:j+right])
        replacement=b''.join(dst[a-left:b+right])
        require(anchor.strip() and current.count(anchor)==1,'Ambiguous '+path+' '+str(i))
        current=current.replace(anchor,replacement,1)
    if path.endswith('.php'):
        require(subprocess.run(['php','-l'],input=current,capture_output=True).returncode==0,path)
    if path.endswith('.js'):
        require(subprocess.run(['node','--check'],input=current,capture_output=True).returncode==0,path)
    return current

def rollout(transport,config):
    import sys
    patch=sys.argv[1:]==['--report-text']
    require(patch or not sys.argv[1:])
    base='cba02ade24c0bf6b50e274813c081fa722598c8e' if patch else BASE
    paths=['api/nova_press.php','assets/main-overview.html','index.html'] if patch else WEB
    files=r.testsite.selected_files(json.dumps(paths))
    binary,_=r.remote.capability(transport)
    private={p:Path('scripts/availability',p).read_bytes() for p in ('monitor.php','nova_sources.php','nova_run.php')}
    release=ROOT+'/'+hashlib.sha256(b''.join(private.values())).hexdigest()[:16]
    args=dict(web=r.web.TEST_ROOT,release=release)
    with r.paramiko.SFTPClient.from_transport(transport) as fs:
        hashes,contents=r.testsite.backup_files(fs,files)
        old={k:base64.b64decode(contents[k]) for k in contents}
        files=[(k,merge(k,old.get(k),v,base)) for k,v in files]
        desired={k:hashlib.sha256(v).hexdigest() for k,v in files}
        r.testsite.persist_backup(hashes,contents,config['password'])
        r.releases.directory(fs,ROOT)
        r.releases.directory(fs,release)
        for k,v in private.items():
            r.releases.write(fs,release+'/'+k,v)
            r.run(transport,shlex.join([binary,'-l',release+'/'+k]))
        cron=r.run(transport,CRON)
        monitor='/availability/press-'+hashlib.sha256(private['monitor.php']).hexdigest()[:16]+'.php'
        require(cron.count(monitor.encode())==1,'Parent monitor version changed')
        cmd=shlex.join(['/usr/bin/timeout','-k','2','84',binary,*r.remote.PHP_FLAGS,release+'/nova_run.php','--run'])
        line=('* * * * * '+cmd+' >/dev/null 2>&1\n').encode()
        require(cron.endswith(b'\n') and (ROOT.encode() not in cron or line in cron.splitlines(True)))
        if patch:
            require(cron.count(ROOT.encode())==1 and line in cron.splitlines(True))
        new=cron if line in cron.splitlines(True) else cron+line
        require(r.testsite.backup_files(fs,files)[0]==hashes)
        try:
            r.web.upload(fs,r.web.TEST_ROOT,files,profile='test')
            require(r.testsite.backup_files(fs,files)[0]==desired)
            print('PRESS_WEB verified',len(files),flush=True)
            require(r.run(transport,CRON)==cron)
            if new!=cron:
                r.run(transport,'/usr/bin/crontab -',new)
            require(r.run(transport,CRON)==new)
            status=r.php(transport,binary,READ if patch else INIT,**args)
            print('PRESS_BASELINE',status,flush=True)
            until=time.monotonic()+145
            while time.monotonic()<until:
                time.sleep(6)
                check=r.php(transport,binary,READ,**args)
                print('PRESS_RECEIPT',check,flush=True)
                if check['alive'] and check['test'] in ('done','absent','error'):
                    break
            require(check['alive'] and r.run(transport,CRON)==new,'No automatic tick')
            require(r.testsite.backup_files(fs,files)[0]==desired)
            print('PRESS_ACTIVE',release.rsplit('/',1)[1],flush=True)
        except BaseException:
            if new!=cron and r.run(transport,CRON)==new:
                r.run(transport,'/usr/bin/crontab -',cron)
                require(r.run(transport,CRON)==cron)
            current=r.testsite.backup_files(fs,files)[0]
            r.web.upload(fs,r.web.TEST_ROOT,[(k,v) for k,v in old.items() if current[k]==desired[k]],profile='test')
            for k in desired:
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
