"""Replay DGAT archives under the deployed parser. Only insert missing, closed XGRM sessions."""
import hashlib
from pathlib import Path
import time

import market_release_check as release

MODULE = "api/market_day_volume.php"
DIGEST = hashlib.sha256(Path(MODULE).read_bytes()).hexdigest()
LOAD = r"""
$module=$base.'/mosa2-test.scharwerk.de/api/market_day_volume.php';
if (hash_file('sha256',$module)!==$mosa_input['digest']) throw new RuntimeException('Unexpected web parser');
require $module;
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
$berlin=new DateTimeZone('Europe/Berlin');
$utc=new DateTimeZone('UTC');
"""
INVENTORY = r"""
$sql="SELECT f.asset_id,i.normalized_value AS isin,DATE(f.observed_at) AS utc_day,
        MIN(f.observed_at) AS earliest,MAX(f.observed_at) AS latest
      FROM m2_sources s JOIN m2_provider_fetches f ON f.source_id=s.id
      JOIN m2_asset_identifiers i ON i.asset_id=f.asset_id AND i.identifier_type='isin'
        AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
      WHERE s.source_key='provider:deutsche_boerse_delayed' AND f.http_status=200
        AND f.parser_key LIKE 'mifir_DGAT-posttrade-%'
      GROUP BY f.asset_id,i.normalized_value,utc_day ORDER BY utc_day,f.asset_id";
$pairs=[];
foreach($db->query($sql) as $r)foreach(['earliest','latest'] as $k){
    $day=(new DateTimeImmutable($r[$k],$utc))->setTimezone($berlin)->format('Y-m-d');
    $pairs[$r['isin'].$day]=[(string)$r['asset_id'],$r['isin'],$day];
}
echo json_encode(['today'=>(new DateTimeImmutable('now',$berlin))->format('Y-m-d'),'pairs'=>array_values($pairs)]);
"""
REPLAY = r"""
$isin=$mosa_input['isin']; $id=$mosa_input['asset']; $day=$mosa_input['day'];
$cutoff=isset($mosa_input['until'])?new DateTimeImmutable($mosa_input['until'],$utc):
    min((new DateTimeImmutable($day,$berlin))->setTime(23,59,59,999999),new DateTimeImmutable('now',$utc));
$v=\Mosa2\DayVolume\reported($db,$folder,$cutoff,$id)[$isin]['XGRM']??null;
if($v===null){echo 'null';return;}
echo json_encode(['pieces'=>(int)$v['pieces'],'count'=>$v['trade_count'],
    'market_at'=>(new DateTimeImmutable($v['market_at']))->setTimezone($utc)->format('Y-m-d H:i:s.u'),
    'observed_at'=>(new DateTimeImmutable($v['observed_at']))->setTimezone($utc)->format('Y-m-d H:i:s.u')]);
"""
SAVED = r"""
$q=$db->prepare("SELECT v.pieces,v.market_at,v.observed_at,v.basis,v.coverage,s.source_key FROM m2_market_session_volumes v
    JOIN m2_sources s ON s.id=v.source_id WHERE v.asset_id=? AND v.session_date=? AND v.venue='XGRM'");
$q->execute([$mosa_input['asset'],$mosa_input['day']]);echo json_encode($q->fetch()?:null);
"""
APPLY = r"""
$base='/var/www/vhosts/web213.server10.configcenter.info';
$cfg=require $base.'/mosa2-market-write-private/access.php';
if($cfg['user']!=='h29077_mosa2_test'||$cfg['dsn']!=='mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4')exit(2);
$db=new PDO($cfg['dsn'],$cfg['user'],$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
unset($cfg);
$db->beginTransaction();
$total=0;
foreach($mosa_input['plan'] as $r){
    if($r['day']>=(new DateTimeImmutable('now',new DateTimeZone('Europe/Berlin')))->format('Y-m-d')
        || !is_int($r['pieces']) || $r['pieces']<1)throw new RuntimeException('Invalid closed session');
    $q=$db->prepare("INSERT INTO m2_market_session_volumes(asset_id,venue,session_date,source_id,pieces,basis,coverage,market_at,observed_at)
        SELECT i.asset_id,'XGRM',?,s.id,?,'executions','partial',?,? FROM m2_asset_identifiers i
        JOIN m2_sources s ON s.source_key='provider:deutsche_boerse_delayed'
        WHERE i.asset_id=? AND i.normalized_value=? AND i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL");
    $q->execute([$r['day'],$r['pieces'],$r['market_at'],$r['observed_at'],$r['asset'],$r['isin']]);
    if($q->rowCount()!==1)throw new RuntimeException('Unexpected identity');
    $total++;
}
$db->commit();echo json_encode($total);
"""

def matches(row, replay):
    return (row and replay and row['source_key']=='provider:deutsche_boerse_delayed'
            and row['basis']=='executions' and row['coverage']=='partial'
            and int(row['pieces'])==replay['pieces'] and row['market_at']==replay['market_at']
            and row['observed_at']==replay['observed_at'])

with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
    binary, _ = release.remote.capability(transport)
    def read(code, **args):
        return release.php(transport, binary, release.DB+LOAD+code, digest=DIGEST, **args)
    scope=read(INVENTORY)
    print('ARCHIVE_SCOPE',len(scope['pairs']),min(pair[2] for pair in scope['pairs']),scope['today'],flush=True)
    plan=[]; historical=[]; current=[]
    for asset,isin,day in scope['pairs']:
        key=dict(asset=asset,isin=isin,day=day)
        value=read(REPLAY,**key)
        if value is None:
            continue
        if day==scope['today']:
            current.append(key)
            continue
        old=read(SAVED,**key)
        if old is None:
            plan.append(key | value)
        elif not matches(old,value):
            raise RuntimeError('Conflicting existing XGRM session '+isin+' '+day)
        historical.append((key,value))
    if plan:
        count=release.php(transport,binary,APPLY,plan=plan)
        if count!=len(plan): raise RuntimeError('Insert count mismatch')
    for key,value in historical:
        if not matches(read(SAVED,**key),value): raise RuntimeError('Historical readback mismatch')
        print('VERIFIED_CLOSED',key['isin'],key['day'],value['pieces'],value['count'],flush=True)
    print('ARCHIVE_RESULT',len(plan),'inserted',len(historical),'verified',flush=True)
    if not current: raise RuntimeError('No matching current day for automatic readback')
    pending=current.copy()
    for attempt in range(60):
        for key in pending.copy():
            row=read(SAVED,**key)
            if row:
                replay=read(REPLAY,until=row['observed_at'],**key)
                if not matches(row,replay): raise RuntimeError('Current archive mismatch '+key['isin'])
                print('VERIFIED_CURRENT',key['isin'],key['day'],row['pieces'],replay['count'],row['observed_at'],flush=True)
                pending.remove(key)
        if not pending: break
        if attempt+1<60: time.sleep(8)
    if pending: raise RuntimeError('Automatic collector pending '+str(pending))
