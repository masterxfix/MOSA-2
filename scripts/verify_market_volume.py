"""Read-only acceptance of the scheduled volume path, including non-trading days."""
import os
import time
import market_release_check as release

HISTORY = release.DB + r"""
require $mosa_input['module'];
$db->exec('SET SESSION MAX_EXECUTION_TIME=2500');
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
$rows=$db->query("SELECT i.normalized_value isin FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
    WHERE a.status='active' AND i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL")->fetchAll();
$r=$db->query("SELECT v.*,SUBSTRING(s.source_key,10) AS provider FROM m2_market_session_volumes v
    JOIN m2_sources s ON s.id=v.source_id WHERE s.source_key='provider:deutsche_boerse_delayed'
    ORDER BY v.session_date DESC,v.observed_at DESC LIMIT 1")->fetch();
$out=['registered'=>count($rows)];
if ($r) {
    $out['session']=$r['session_date'];
    $files=\Mosa2\DayVolume\archiveBatch($db,[[null,$r,$r['observed_at']]]);
    $out['archive_rows']=count($files[0]??[]);
    $t=hrtime(true);
    $now=new DateTimeImmutable($r['session_date'].' 23:59:00',new DateTimeZone('Europe/Berlin'));
    $result=\Mosa2\DayVolume\registeredRatings($db,$folder,$now,$rows);
    $out['ms']=round((hrtime(true)-$t)/1e6);
    $out['active']=count($result['items']);
    $out['errors']=$result['errors'];
    $out['rated']=count(array_filter($result['items'],static fn($e)=>isset($e['rating'])));
}
$db->rollBack();
echo json_encode($out);
"""

TICK = release.DB + r"""
$log=$base.'/private/mosa2-collector/periodic/state/mosa-cron.log';
if (!is_file($log) || realpath($log)!==$log) exit(4);
$f=fopen($log,'rb');
if (filesize($log)>2097152) fseek($f,-2097152,SEEK_END);
$out=[];
while (($line=fgets($f,524288))!==false) {
    $event=json_decode($line,true);
    if (($event['release']??null)!==$mosa_input['sha'] || empty($event['items'])) continue;
    $out=['utc'=>$event['checked_at'],'registered'=>$event['registered'],'due'=>$event['due'],
        'http'=>count($event['provider_requests']),'stored'=>0,'ratings'=>0,'errors'=>0];
    foreach ($event['items'] as $item) {
        if (($item['volume_status']??null)==='stored') $out['stored']++;
        if (isset($item['volume_rating'])) $out['ratings']++;
        if (($item['volume_rating']??null)==='error') $out['errors']++;
    }
}
fclose($f);
$db->rollBack();
echo json_encode($out);
"""


def verify(transport, binary, baseline):
    sha = os.environ['GITHUB_SHA']
    module = release.releases.PERIODIC + '/releases/' + sha + '/api/market_volume_batch.php'
    replay = release.php(transport, binary, HISTORY, module=module)
    print("M2 read-only session replay", replay, flush=True)
    if not replay["registered"] or (replay.get("errors") and replay["errors"] >= replay["active"]):
        raise RuntimeError("No usable registered volume response")
    deadline = time.monotonic() + 360
    while time.monotonic() < deadline:
        tick = release.php(transport, binary, TICK, sha=sha)
        if tick and tick["http"] and tick["stored"] == tick["due"] and not tick["errors"]:
            current = release.php(transport, binary, release.PROGRESS)
            if baseline and all(int(current.get(k, 0)) >= int(v) for k, v in baseline.items()):
                print("Verified scheduled M2 volume run", tick, "matched Current/Observation", len(current),
                      "advanced", sum(int(current[k]) > int(v) for k, v in baseline.items()), flush=True)
                return
        time.sleep(10)
    raise RuntimeError("No verified automatic volume run " + str(tick))


INVENTORY = release.DB + r"""
require $mosa_input['module'];
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
$q=$db->query("SELECT v.*,SUBSTRING(s.source_key,10) AS provider FROM m2_market_session_volumes v
    JOIN m2_sources s ON s.id=v.source_id WHERE v.session_date>=UTC_DATE()-INTERVAL 30 DAY
    ORDER BY v.session_date DESC LIMIT 10000");
$stats=[];
foreach ($q as $r) {
    $day=$r['session_date'];
    $file=\Mosa2\DayVolume\profileFile($folder,(string)$r['asset_id'],$r['venue'],$day);
    $p=is_file($file)?json_decode(file_get_contents($file),true):null;
    $key=($p['version']??null)===\Mosa2\DayVolume\profileVersion($r)?'profile':($p?'version':'missing');
    $tag=$r['provider'].'/'.$key;
    $stats[$day][$tag]=($stats[$day][$tag]??0)+1;
}
$db->rollBack();
echo json_encode($stats);
"""

if __name__ == '__main__':
    if os.environ['M2_EXPECTED_COMMIT'] != os.environ['GITHUB_SHA']:
        raise RuntimeError('Expected exact revision')
    with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
        binary, _ = release.remote.capability(transport)
        module = release.web.TEST_ROOT + '/api/market_volume_batch.php'
        print('M2 profiles', release.php(transport, binary, INVENTORY, module=module))
        print('M2 read-only session replay', release.php(transport, binary, HISTORY, module=module))
