"""Read-only acceptance of the scheduled volume path, including non-trading days."""
import os
import re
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

# Rebuild only derived private files for completed, real sessions. The DB account is read-only.
PREPARE = release.DB + r"""
require $mosa_input['module'];
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
$dir=$folder.'/volume-profiles';
if (!is_dir($dir) && !mkdir($dir,0750)) exit(8);
if (realpath($dir)!==$dir || !is_writable($dir)) exit(9);
$tz=new DateTimeZone('Europe/Berlin');
$today=new DateTimeImmutable('today',$tz);
$q=$db->prepare("SELECT i.normalized_value isin,v.*,SUBSTRING(s.source_key,10) AS provider
    FROM m2_asset_identifiers i JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id
    JOIN m2_sources s ON s.id=v.source_id
    WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
    AND v.session_date>=? AND v.session_date<? ORDER BY v.session_date DESC,i.normalized_value,v.venue");
$q->execute([$today->modify('-30 days')->format('Y-m-d'),$today->format('Y-m-d')]);
$days=[];
foreach ($q as $r) {
    if (!isset(\Mosa2\DayVolume\EXECUTION_FORMATS[$r['provider']]) && $r['provider']!=='boerse_frankfurt_api') continue;
    // Historical comparisons only consume verified interval bins. Rebuilding
    // old pressure books duplicates the nightly job and can exceed the SSH timeout.
    if (\Mosa2\DayVolume\preparedBins($folder,$r)!==null) continue;
    $days[$r['session_date']][$r['isin']][$r['session_date']][$r['venue']]=$r;
}
$db->rollBack();
$db->exec('SET SESSION TRANSACTION READ ONLY');
$out=[];
foreach ($days as $date=>$session) {
    $counts=['profiles'=>0,'limit'=>0,'errors'=>0];
    foreach (array_chunk($session,6,true) as $group) {
        $missing=[];
        foreach ($group as $isin=>$data) foreach ($data[$date] as $row) $missing[]=[$isin,$row,null];
        $profiles=\Mosa2\DayVolume\rebuildProfiles($db,$folder,$missing,[],true);
        foreach ($group as $isin=>$data) foreach ($data[$date] as $venue=>$row) {
            $p=$profiles[$isin][$date][$venue]??null;
            $counts[$p===null?'errors':($p[0]===null?'limit':'profiles')]++;
        }
    }
    $out[$date]=$counts;
}
echo json_encode($out);
"""


def prepare(transport, sha):
    binary, _ = release.remote.capability(transport)
    module = release.releases.PERIODIC + '/releases/' + sha + '/api/market_volume_batch.php'
    print('M2 historical profile preparation', release.php(transport, binary, PREPARE, module=module), flush=True)
    replay = release.php(transport, binary, HISTORY, module=module)
    print('M2 prepared session replay', replay, flush=True)
    if replay.get('errors') or replay.get('ms', 0) > 1600:
        raise RuntimeError('Historical volume preparation needs inspection')


TICK = release.DB + r"""
$state=$base.'/private/mosa2-collector/periodic/state/';
$out=[];
$health=json_decode(file_get_contents($state.'market-file-health.json'),true);
$ticks=json_decode(file_get_contents($state.'quote-audit.json'),true);
if (($health['release']??null)===$mosa_input['sha']) {
    foreach (array_reverse($ticks) as $tick) {
        if ($tick['release']!==$health['release'] || $tick['start']!==$health['started']) continue;
        $out=array_intersect_key($health,array_flip(['utc','registered','due','stored','ratings','errors']));
        $out['http']=0;
        foreach ($tick['items'] as $item) foreach ($item['http']??[] as $codes) {
            $out['http']+=count(array_filter($codes,static fn($code)=>(int)$code===200));
        }
        break;
    }
}
$db->rollBack();
echo json_encode($out);
"""


# The existing read-only release check also reports the effective database state.
# Include only per-venue counts and volumes, never payloads, private paths or identifiers.
CLOSE_REPORT = release.DB + r"""
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
$now=new DateTimeImmutable('now',new DateTimeZone('Europe/Berlin'));
$day=$now->format('Y-m-d');
$q=$db->prepare("SELECT venue,coverage,COUNT(*) AS n,SUM(pieces) AS amount
    FROM m2_market_session_volumes WHERE session_date=? GROUP BY venue,coverage ORDER BY venue,coverage");
$q->execute([$day]);
$out=['berlin'=>$now->format('Y-m-d H:i:s'),'venues'=>$q->fetchAll()];
if (is_file($mosa_input['release'].'/scripts/market_collector/session_close.php')) {
    require_once $mosa_input['release'].'/scripts/market_collector/session_close.php';
    $q=$db->prepare("SELECT i.normalized_value isin,v.* FROM m2_asset_identifiers i
        JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id WHERE v.session_date=?
        AND i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        AND v.venue IN ('XOSL','XAMS','XPAR','XBRU','XMIL')");
    $q->execute([$day]);
    foreach ($q as $r) {
        $mic=$r['venue'];
        $key=$r['isin'];
        $ledger=$folder.'/volume-profiles/executions-'.hash('sha256',$r['asset_id']).'.json';
        if (!is_file($ledger) || filesize($ledger)>8388608) continue;
        $data=json_decode(file_get_contents($ledger),true);
        if (($data['day']??null)!==$day) continue;
        $trades=$data['groups'][$key][$mic]['trades']??[];
        $v=['mic'=>$mic,'pieces'=>$r['pieces'],'session_date'=>$day,'source'=>'euronext_delayed',
            'kind'=>'archived_trades_sum','observed_at'=>$r['observed_at'].'Z'];
        $ok=\Mosa2\SessionClose\confirmed($folder,$now,(string)$r['asset_id'],$key,$v,$trades);
        $out['recheck'][$mic][]=[$r['coverage'],$ok,count($trades)];
    }
}

$db->rollBack();
foreach (['OSL','PAR','AMS','BRU','MIL'] as $market) foreach (['EQUITIES','ETFS_FUNDS'] as $type) {
    $stream=$market.'-'.$type;
    $name=$folder.'/session-'.hash('sha256',$stream).'.json';
    if (!is_file($name)) continue;
    $s=json_decode(file_get_contents($name),true);
    if (($s['attempt']??0)<$now->setTime(0,0)->getTimestamp()) continue;
    $out['proof'][$stream]=[substr($s['status']??'unknown',0,40),count($s['assets']??[]),
        ($s['through']??null)?gmdate('H:i',$s['through']):null];
}
foreach (['DGAT-posttrade','DETR-posttrade'] as $stream) {
    $name=$folder.'/session-'.hash('sha256',$stream).'.json';
    if (!is_file($name)) continue;
    $s=json_decode(file_get_contents($name),true);
    if (($s['day']??null)===$day && !empty($s['since']))
        $out['minutes_utc'][$stream]=[gmdate('H:i',min($s['since'])),gmdate('H:i',$s['last']),count($s['since'])];
}
echo json_encode($out);
"""


def close_report(transport, binary):
    root = release.releases.PERIODIC + "/releases/" + active_pin(transport)
    result = release.php(transport, binary, CLOSE_REPORT, release=root)
    print("M2 venue coverage", result, flush=True)
    return result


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
                close_report(transport, binary)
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

# Compare the active collector with the web reader at the same instant.
# The historical all-venue reader has no concept of partial benchmarks.
def active_pin(transport):
    jobs = release.run(transport, '/usr/bin/crontab -l')
    pattern = re.escape(release.releases.PERIODIC.encode()) + rb'/releases/([a-f0-9]{40})/scripts/market_collector/mosa_tick\.php'
    pins = [p.decode() for line in jobs.splitlines() if not line.lstrip().startswith(b'#') for p in re.findall(pattern, line)]
    if len(pins) != 1:
        raise RuntimeError('Expected one active M2 market collector')
    return pins[0]


COMPARE = release.DB + r"""
require $mosa_input['module'];
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
$rows=$db->query("SELECT i.normalized_value isin FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
    WHERE a.status='active' AND i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
    ORDER BY i.normalized_value LIMIT 100")->fetchAll();
$now=new DateTimeImmutable($mosa_input['at'],new DateTimeZone('Europe/Berlin'));
$ratings=[];
$t=hrtime(true);
if (function_exists('Mosa2\\DayVolume\\registeredRatings')) {
    $result=\Mosa2\DayVolume\registeredRatings($db,$folder,$now,$rows);
    if ($result['errors']) exit(5);
    foreach ($rows as $r) $ratings[]=$result['items'][$r['isin']]['rating']??null;
} else {
    foreach ($rows as $r) $ratings[]=\Mosa2\DayVolume\rating($db,$folder,$now,$r['isin']);
}
$elapsed=round((hrtime(true)-$t)/1e6,1);
$digests=$scopes=$values=[];
foreach ($ratings as $rating) {
    if ($rating!==null) sort($rating['venues']);
    $digests[]=hash('sha256',json_encode($rating,JSON_THROW_ON_ERROR));
    $scopes[]=$rating===null ? null : [$rating['until'],$rating['venues']];
    $values[]=$rating===null ? null : [$rating['current'],$rating['days'],$rating['mean'],$rating['percent'],$rating['level']];
}
$db->rollBack();
echo json_encode(['ms'=>$elapsed,'rated'=>count(array_filter($ratings)),'digests'=>$digests,'scopes'=>$scopes,'values'=>$values,
    'group'=>hash('sha256',json_encode($result['group']??null,JSON_THROW_ON_ERROR))]);
"""

if __name__ == '__main__':
    if os.environ['M2_EXPECTED_COMMIT'] != os.environ['GITHUB_SHA']:
        raise RuntimeError('Expected exact revision')
    with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
        binary, _ = release.remote.capability(transport)
        module = release.web.TEST_ROOT + '/api/market_volume_batch.php'
        pin = active_pin(transport)
        status = close_report(transport, binary)
        print('M2 profiles', release.php(transport, binary, INVENTORY, module=module))
        results = release.php(transport, binary, HISTORY, module=module)
        print('M2 read-only session replay', results, flush=True)
        if 'session' in results:
            previous = release.releases.PERIODIC + '/releases/9465374a3f67a3cd4562687557ea27708f429582/api/market_day_volume.php'
            active = release.releases.PERIODIC + '/releases/' + pin + '/api/market_volume_batch.php'
            at = status['berlin'] if status['berlin'][:10] == results['session'] else results['session'] + ' 23:59:00'
            old = release.php(transport, binary, COMPARE, module=previous, at=at)
            private = release.php(transport, binary, COMPARE, module=active, at=at)
            new = release.php(transport, binary, COMPARE, module=module, at=at)
            if pin != active_pin(transport):
                raise RuntimeError('Schedule changed during comparison')
            exact = private['digests'] == new['digests'] and private['group'] == new['group']
            print("M2 active reader parity", pin, len(new['digests']), "ratings", private['rated'], new['rated'],
                  "ms", private['ms'], new['ms'], "equal", exact, flush=True)
            if not exact:
                raise RuntimeError('Collector and web volume results differ')
            if len(old['digests']) != len(new['digests']):
                raise RuntimeError('Different asset universe')
            same = added = changed = 0
            for i, scope in enumerate(old['scopes']):
                current = new['scopes'][i]
                if scope is None:
                    added += int(current is not None)
                elif current is None:
                    raise RuntimeError('Previously available volume lost')
                elif current != scope:
                    changed += 1
                else:
                    same += 1
                    if old['values'][i] != new['values'][i]:
                        raise RuntimeError('Different volume on identical venues and clock')
            print("M2 historical reader comparison", old['rated'], new['rated'], "same scope", same,
                  "added", added, "changed venues or time", changed, "full parity", old['digests'] == new['digests'])
