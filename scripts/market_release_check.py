"""Qualify and activate a reviewed market-only release on the M2 test host."""
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import time
import tempfile

import paramiko

import collector_actions as ssh
import collector_db_locality as remote
import deploy_market_collector as releases
import deploy_sftp as web
import deploy_test_sftp as testsite


def run(transport, command, payload=b'', timeout=60):
    rc, out, err, _ = remote.remote_call(transport, command, payload, timeout=timeout)
    if rc or err:
        raise RuntimeError('market release command failed')
    return out


def php(transport, binary, code, **values):
    wire = json.dumps(dict(source=code, **values)).encode()
    return json.loads(run(transport, remote.command(binary, remote.BOOTSTRAP), wire))


DB = r"""
$base='/var/www/vhosts/web213.server10.configcenter.info';
$cfg=require $base.'/mosa2-market-read-private/access.php';
if ($cfg['user']!=='h29077_mosa2_read' || $cfg['dsn']!=='mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4') exit(2);
$db=new PDO($cfg['dsn'],$cfg['user'],$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,PDO::ATTR_EMULATE_PREPARES=>false]);
unset($cfg);
$db->exec('SET SESSION TRANSACTION READ ONLY');
$db->beginTransaction();
if ($db->query('SELECT @@session.transaction_read_only')->fetchColumn()!=1) exit(3);
"""
PREFLIGHT = DB + r"""
require $mosa_input['release'].'/scripts/market_collector/mosa_tick.php';
$current=$db->query("SELECT i.normalized_value AS isin,s.source_key,r.external_key,c.asset_id,c.market_at,c.observation_id
    FROM m2_market_current c JOIN m2_asset_identifiers i ON i.asset_id=c.asset_id AND i.identifier_type='isin'
    AND i.scope_key='' AND i.is_primary=1 AND i.valid_to IS NULL JOIN m2_sources s ON s.id=c.source_id
    JOIN m2_asset_source_routes r ON r.id=c.route_id ORDER BY c.asset_id LIMIT 20")->fetchAll();
$times=[];
foreach ($current as $row){
    $start=hrtime(true);
    $state=\Mosa2\MarketLive\scheduledFactState($db,$row);
    if (count($state['m2_market_current'])!==1 || $state['m2_market_current'][0]['observation_id']!==(string)$row['observation_id']
        || !in_array((string)$row['observation_id'],array_column($state['m2_market_observations'],'id'),true)) exit(4);
    $times[]=round((hrtime(true)-$start)/1000000,2);
}
if (!$times) exit(5);
$db->rollBack();
echo json_encode(['validated'=>count($times),'scope_ms'=>$times]);
"""
PROGRESS = DB + r"""
$res=$db->query("SELECT c.asset_id,c.observation_id FROM m2_market_current c JOIN m2_market_observations o
    ON o.id=c.observation_id AND o.asset_id=c.asset_id AND o.source_id=c.source_id AND o.route_id=c.route_id
    AND o.dedupe_key=c.observation_dedupe_key ORDER BY c.asset_id")->fetchAll(PDO::FETCH_KEY_PAIR);
$db->rollBack();echo json_encode((object)$res);
"""


def activate(transport, sha, release, previous, verify_index=None):
    binary, _ = remote.capability(transport)
    before = run(transport, '/usr/bin/crontab -l')
    lines = before.splitlines(keepends=True)
    suffix = b'/scripts/market_collector/mosa_tick.php'
    matches = [i for i,line in enumerate(lines) if suffix in line and not line.lstrip().startswith(b'#')]
    if len(matches) != 1:
        raise ValueError('single scheduled M2 job required')
    idx = matches[0]
    pattern = re.escape(releases.PERIODIC.encode()+b'/releases/') + rb'([a-f0-9]{40})' + re.escape(suffix)
    found = re.findall(pattern, lines[idx])
    if len(found) != 1 or found[0].decode() != previous:
        raise ValueError('active M2 release changed')
    print('M2 bounded read-only preflight', php(transport,binary,PREFLIGHT,release=release),flush=True)
    lines[idx] = re.sub(pattern, (release+'/scripts/market_collector/mosa_tick.php').encode(), lines[idx], count=1)
    after = b''.join(lines)
    if run(transport,'/usr/bin/crontab -l') != before:
        raise ValueError('cron changed before activation')
    run(transport,'/usr/bin/crontab -',after)
    try:
        if run(transport,'/usr/bin/crontab -l') != after:
            raise ValueError('cron readback failed')
        # A previous invocation may still be finishing. Start the comparison after it releases the scheduler.
        for _ in range(45):
            busy=php(transport,binary,DB+"echo json_encode($db->query(\"SELECT IS_USED_LOCK('m2-collector-scheduler')\")->fetchColumn()!==null);")
            if not busy:
                break
            time.sleep(3)
        else:
            raise ValueError('could not establish automatic-run baseline')
        baseline=php(transport,binary,PROGRESS)
        if verify_index is not None:
            verify_index(transport, binary, baseline)
        else:
            for _ in range(115):
                time.sleep(12)
                current=php(transport,binary,PROGRESS)
                if baseline and all(int(current.get(k, 0)) > int(v) for k,v in baseline.items()):
                    break
            else:
                raise ValueError('automatic observation and Current readback did not advance for all registered projections')
        if run(transport,'/usr/bin/crontab -l') != after:
            raise ValueError('cron changed during acceptance')
        print('Verified automatic M2 collector and active pin', sha, flush=True)
    except BaseException:
        if run(transport,'/usr/bin/crontab -l') == after:
            run(transport,'/usr/bin/crontab -',before)
            if run(transport,'/usr/bin/crontab -l') != before:
                raise RuntimeError('rollback readback failed')
        raise


def web_revision(name, before, previous, target):
    if before in (previous,target):
        return target
    if not name.endswith(('.html','.js')):
        raise ValueError('web baseline differs: '+name)
    # Keep deployed page features that were developed separately from the market release.
    # A three-way merge accepts disjoint edits only and fails closed on conflicts.
    with tempfile.TemporaryDirectory() as work:
        paths=[Path(work)/label for label in ('live','baseline','requested')]
        for path, data in zip(paths,(before,previous,target)):
            path.write_bytes(data)
        merged=subprocess.run(['git','merge-file','-p',*map(str,paths)],capture_output=True)
        if merged.returncode:
            raise ValueError('conflicting deployed page change: '+name)
        return merged.stdout


def main():
    sha=os.environ['GITHUB_SHA']
    if not re.fullmatch('[a-f0-9]{40}',sha) or os.environ['GITHUB_REF']!='refs/heads/main':
        raise ValueError('reviewed main revision required')
    files=testsite.selected_files(json.dumps(sorted(testsite.CURRENT_WEB_PACKAGE | {'api/market_sources.php','assets/js/isin_quotes.js','index.html','home.html','marktdaten.html'})))
    with ssh.ssh_client(testsite.configuration(),{},paramiko) as transport:
        before=run(transport,'/usr/bin/crontab -l')
        active=[line for line in before.splitlines() if not line.lstrip().startswith(b'#') and b'/scripts/market_collector/mosa_tick.php' in line]
        if len(active)!=1:
            raise ValueError('single scheduled M2 job required')
        pattern=re.escape(releases.PERIODIC.encode()+b'/releases/')+rb'([a-f0-9]{40})/scripts/market_collector/mosa_tick\.php'
        match=re.search(pattern,active[0])
        if not match:
            raise ValueError('active M2 release identity')
        previous=match[1].decode()
        subprocess.run(['git','merge-base','--is-ancestor',previous,sha],check=True)
        with paramiko.SFTPClient.from_transport(transport) as sftp:
            changes=[]
            for name,new in files:
                old=subprocess.check_output(['git','cat-file','blob',previous+':'+name])
                with sftp.open(web.TEST_ROOT+'/'+name,'rb') as f:
                    before_file=f.read(1024*1024+1)
                if len(before_file)>1024*1024:
                    raise ValueError('unexpected web file size: '+name)
                desired=web_revision(name,before_file,old,new)
                if desired!=before_file:
                    changes.append((name,before_file,desired))
            releases.install(sftp,sha)
        activate(transport,sha,releases.PERIODIC+'/releases/'+sha,previous)
        with paramiko.SFTPClient.from_transport(transport) as sftp:
            for name,before_file,_ in changes:
                with sftp.open(web.TEST_ROOT+'/'+name,'rb') as f:
                    if f.read(len(before_file)+1)!=before_file:
                        raise ValueError('web file changed during qualification: '+name)
            if changes:
                web.upload(sftp,web.TEST_ROOT,[(n,data) for n,_,data in changes],profile='test')
            for name,_,new in changes:
                with sftp.open(web.TEST_ROOT+'/'+name,'rb') as f:
                    if f.read(len(new)+1)!=new:
                        raise ValueError('web readback failed: '+name)


if __name__=='__main__':
    main()
