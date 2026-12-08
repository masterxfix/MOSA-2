import json
import market_release_check as release

SQL = r"""
function rows($db,$sql,$args=[]) {
    $q=$db->prepare($sql);
    $q->execute($args);
    return $q->fetchAll();
}
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
$out=[];$stage='load';
try {
require $base.'/mosa2-test.scharwerk.de/api/market_day_volume.php';
foreach(['DE0007030009','NO0010081235'] as $isin) {
    $start='2026-12-06 23:00:00'; $end='2026-12-08 23:00:00'; $stage='identity';
    $id=rows($db,"SELECT asset_id FROM m2_asset_identifiers WHERE identifier_type='isin' AND normalized_value=? AND is_primary=1 AND valid_to IS NULL LIMIT 1",[$isin])[0]['asset_id'];
    $stage='volumes';
    $out[$isin]['sessions']=rows($db,"SELECT session_date,venue,pieces,basis,coverage,s.source_key FROM m2_market_session_volumes v JOIN m2_sources s ON s.id=v.source_id WHERE v.asset_id=? AND session_date IN ('2026-12-07','2026-12-08') ORDER BY session_date,venue",[$id]);
    $stage='counts';
    $out[$isin]['saved']=rows($db,"SELECT DATE(f.observed_at + INTERVAL 1 HOUR) AS day,CASE WHEN f.parser_key LIKE 'mifir_DGAT-posttrade-%' THEN 'DGAT-post' WHEN f.parser_key LIKE 'mifir_DGAT-pretrade-%' THEN 'DGAT-pre' WHEN f.parser_key LIKE 'mifir_DETR-posttrade-%' THEN 'DETR-post' WHEN f.parser_key LIKE '%tradegate%' THEN 'direct Tradegate' ELSE 'other' END AS feed,COUNT(*) AS n,MAX(f.observed_at) AS latest_utc FROM m2_provider_fetches f WHERE f.asset_id=? AND f.observed_at>=? AND f.observed_at<? GROUP BY day,feed ORDER BY day,feed",[$id,$start,$end]);
    $files=rows($db,"SELECT f.parser_key,f.observed_at,d.storage_key,LOWER(HEX(d.sha256)) AS digest,d.byte_size FROM m2_provider_fetches f JOIN m2_files d ON d.id=f.file_id AND d.entity_id=f.asset_id JOIN m2_sources s ON s.id=f.source_id WHERE f.asset_id=? AND f.observed_at>='2026-12-07 23:00:00' AND f.observed_at<? AND s.source_key='provider:deutsche_boerse_delayed' AND f.parser_key LIKE 'mifir_DGAT-posttrade-%' AND f.http_status=200 ORDER BY f.observed_at DESC,f.id DESC LIMIT 50",[$id,$end]);
    $counts=[]; $samples=0; $stage='archive';
    foreach($files as $f) {
        $sha=$f['digest']; $key=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
        if($key!==$f['storage_key'] || $f['byte_size']>65536){$counts['storage_or_size']=1+($counts['storage_or_size']??0);continue;}
        $wire=file_get_contents($folder.'/'.$key,false,null,0,65537);
        if($wire===false||hash('sha256',$wire)!==$sha)throw new RuntimeException('sample readback');
        $raw=gzdecode($wire,262144);
        foreach(explode("\n",trim($raw)) as $line) {
            $r=json_decode($line,true,32);
            if(!is_array($r))continue;
            $accepted=function_exists('Mosa2\\DayVolume\\execution')?\Mosa2\DayVolume\execution($r,$isin,'deutsche_boerse_delayed',$f['parser_key'],new DateTimeImmutable($f['observed_at'],new DateTimeZone('UTC'))):null;
            $summary=json_encode([$r['instrumentIdentificationCode']===$isin,substr((string)($r['venueOfExecution']??''),0,8),substr((string)($r['quantityNotation']??''),0,12),substr((string)($r['flags']??''),0,28),gettype($r['transactionIdentificationCode']??null),$accepted===null?'rejected':'accepted']);
            $counts[$summary]=1+($counts[$summary]??0); $samples++;
        }
    }
    $out[$isin]['sample']=['files'=>count($files),'rows'=>$samples,'groups'=>$counts];
}
$stage='cursors';
$out['feed_position']=rows($db,"SELECT stream_key,cursor_value,c.updated_at FROM m2_sync_checkpoints c JOIN m2_sources s ON s.id=c.source_id WHERE s.source_key='provider:deutsche_boerse_delayed' AND stream_key IN ('mifir:DGAT-posttrade','mifir:DGAT-pretrade','mifir:DETR-posttrade')");
} catch(Throwable $e){$out['stage_failure']=[$stage,get_class($e),$e->getCode(),$e instanceof PDOException?($e->errorInfo[1]??null):null];}
$db->rollBack();echo json_encode($out,JSON_THROW_ON_ERROR);
"""
with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
    binary, _ = release.remote.capability(transport)
    result = release.php(transport, binary, release.DB + SQL)
    for name, row in result.items():
        print('VOLUME_READBACK', name, json.dumps(row,ensure_ascii=True), flush=True)
