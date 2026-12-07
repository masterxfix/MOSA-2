"""Single reviewed main release, using the existing M2 scheduler and private DB accounts."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

import market_release_check as release

SQL = Path("docs/database/migrations/0009_market_session_volumes.sql")
TABLES = ["m2_market_session_volumes"]
LEDGER = "SELECT version,migration_key,LOWER(HEX(checksum)) AS sha FROM m2_schema_migrations ORDER BY version"
SCHEMA = """
function ensure8($ok,$label){if(!$ok)throw new RuntimeException($label);}
$actual=$db->query($mosa_input['ledger_query'])->fetchAll(PDO::FETCH_ASSOC);
ensure8(count($actual)===count($mosa_input['expected']),'version_count');
foreach($actual as $i=>$row){
    ensure8((int)$row['version']===$i+1 && $row['migration_key']===$mosa_input['expected'][$i][0]
        && $row['sha']===$mosa_input['expected'][$i][1],'ledger_identity');
}
"""
APPLY = r"""
$base='/var/www/vhosts/web213.server10.configcenter.info';
$cfg=require $base.'/mosa2-market-write-private/access.php';
if($cfg['user']!=='h29077_mosa2_test'||$cfg['dsn']!=='mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4')exit(2);
$db=new PDO($cfg['dsn'],$cfg['user'],$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
unset($cfg);
$db->exec('SET SESSION lock_wait_timeout=5');
if((int)$db->query("SELECT GET_LOCK('m2-collector-scheduler',25)")->fetchColumn()!==1)exit(3);
""" + SCHEMA + r"""
require $mosa_input['release'].'/scripts/market_collector/mosa_tick.php';
require_once $mosa_input['release'].'/scripts/market_collector/schema_contract.php';
$sql=file_get_contents($mosa_input['release'].'/docs/database/migrations/0009_market_session_volumes.sql');
ensure8(hash('sha256',$sql)===$mosa_input['digest'],'artifact');
$tables=\Mosa2\Phase2\tables($db);
$expected=array_merge(\Mosa2\CollectorSchema5\envelope(6)['tables'],\Mosa2\CollectorSchema5\additiveNetworkTables7(),\Mosa2\CollectorSchema5\MARKET_DETAILS);
sort($expected);ensure8($tables===$expected,'baseline');
preg_match_all('/^CREATE TABLE (m2_[a-z_]+) \(.*?\) ENGINE=InnoDB[^;]*;/ms',$sql,$statements,PREG_SET_ORDER);
ensure8(array_column($statements,1)===['m2_market_session_volumes'],'ddl_scope');
foreach($statements as $statement)$db->exec($statement[0]);
$q=$db->prepare("INSERT INTO m2_schema_migrations(version,migration_key,checksum,applied_at)
 VALUES(9,'0009_market_session_volumes',UNHEX(?),UTC_TIMESTAMP(6))");
$q->execute([$mosa_input['digest']]);
$baseline=$db->query("SELECT asset_id,observation_id FROM m2_market_current")->fetchAll(PDO::FETCH_KEY_PAIR);
$db->query("SELECT RELEASE_LOCK('m2-collector-scheduler')");
echo json_encode((object)$baseline);
"""


def main():
    sha=os.environ["GITHUB_SHA"]
    if os.environ["GITHUB_REF"]!="refs/heads/main" or os.environ["GITHUB_REPOSITORY"]!="masterxfix/MOSA-2":
        raise RuntimeError("expected M2 main")
    ledger=[[p.stem, hashlib.sha256(p.read_bytes()).hexdigest()] for p in sorted(SQL.parent.glob("000[1-9]_*.sql"))]
    with release.ssh.ssh_client(release.testsite.configuration(),{},release.paramiko) as transport:
        binary,_=release.remote.capability(transport)
        def ledger_call(code,expected,**values):
            return release.php(transport,binary,code,ledger_query=LEDGER,expected=expected,**values)
        cron=release.run(transport,"/usr/bin/crontab -l")
        pins=re.findall(re.escape(release.releases.PERIODIC.encode())+rb"/releases/([a-f0-9]{40})/scripts/market_collector/mosa_tick\.php",cron)
        if len(pins)!=1: raise RuntimeError("unexpected scheduler")
        previous=pins[0].decode()
        subprocess.run(["git","merge-base","--is-ancestor",previous,sha],check=True)
        print("Previous pin and validated ledger",previous,ledger_call(release.DB+SCHEMA+"echo count($actual);",ledger[:8]),flush=True)
        with release.paramiko.SFTPClient.from_transport(transport) as sftp:
            release.releases.install(sftp,sha)
        path=release.releases.PERIODIC+"/releases/"+sha
        release.activate(transport,sha,path,previous)
        if path.encode()+b"/scripts/market_collector/mosa_tick.php" not in release.run(transport,"/usr/bin/crontab -l"):
            raise RuntimeError("release pin changed")
        baseline=ledger_call(APPLY,ledger[:8],release=path,digest=ledger[8][1])
        sizes=ledger_call(release.DB+SCHEMA+"""
            $out=[];foreach($mosa_input['tables'] as $name)$out[$name]=(int)$db->query("SELECT COUNT(*) FROM ".$name)->fetchColumn();
            echo json_encode($out);
        """,ledger,tables=TABLES)
        if set(sizes)!=set(TABLES): raise RuntimeError("volume table missing")
        print("Independent reader confirmed schema 9 and volume table",sizes,flush=True)
        for _ in range(115):
            time.sleep(12)
            current=release.php(transport,binary,release.PROGRESS)
            if baseline and all(int(current.get(k,0))>int(v) for k,v in baseline.items()):
                print("Verified new automatic observations and Current",len(current),sha,flush=True)
                volumes=release.php(transport,binary,release.DB+"echo json_encode($db->query('SELECT COUNT(*) FROM m2_market_session_volumes')->fetchColumn());")
                if not int(volumes): continue
                name="api/market_day_volume.php"
                previous_web=subprocess.check_output(["git","show",sha+"^:"+name])
                desired=subprocess.check_output(["git","show",sha+":"+name])
                with release.paramiko.SFTPClient.from_transport(transport) as sftp:
                    target=release.web.TEST_ROOT+"/"+name
                    with sftp.open(target,"rb") as f: existing=f.read(1024*1024)
                    release.web_revision(name,existing,previous_web,desired)
                    release.web.upload(sftp,release.web.TEST_ROOT,[(name,desired)],profile="test")
                    with sftp.open(target,"rb") as f:
                        if f.read()!=desired: raise RuntimeError("detail endpoint readback")
                print("Verified stored session volumes",volumes,flush=True)
                return
        raise RuntimeError("automatic observation/current acceptance pending")


if __name__=="__main__":
    main()
