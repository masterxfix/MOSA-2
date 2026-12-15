<?php
namespace Mosa2\DayVolume;
use DateTimeImmutable;
use DateTimeZone;
use PDO;

// CLI only. Reconstruct closed sessions without increasing the web or collector request budget.
function historicalBins(PDO $db,string $folder,array $r):?array {
    $day=new DateTimeImmutable($r['session_date'],new DateTimeZone('Europe/Berlin'));
    $utc=new DateTimeZone('UTC');
    $snapshot=$r['basis']==='session_snapshot';
    if ($snapshot) return intervals($db,$folder,(string)$r['asset_id'],$r['isin'],$r,true);
    $format=EXECUTION_FORMATS[$r['provider']]??null;
    if (!$format || $r['basis']!=='executions') return null;
    $q=$db->prepare("SELECT f.parser_key,d.storage_key,LOWER(HEX(d.sha256)) AS sha,MAX(f.observed_at) AS seen
        FROM m2_provider_fetches f JOIN m2_files d ON d.id=f.file_id AND d.entity_id=f.asset_id AND d.source_id=f.source_id
        WHERE f.asset_id=? AND f.source_id=? AND f.parser_key REGEXP ? AND f.http_status=200
        AND f.observed_at BETWEEN ? AND ? AND d.storage_backend='dogado_private_market_ndjson_gzip_v1'
        AND d.byte_size BETWEEN 1 AND 65536 GROUP BY f.parser_key,d.storage_key,d.sha256 LIMIT 4097");
    $q->execute([$r['asset_id'],$r['source_id'],$format['pattern'],$day->setTimezone($utc)->format('Y-m-d H:i:s'),$r['observed_at']]);
    $files=$q->fetchAll(PDO::FETCH_ASSOC);
    if (count($files)>4096) return null;
    $trades=$times=[];
    foreach ($files as $file) {
        $seen=new DateTimeImmutable($file['seen'],$utc);
        foreach (explode("\n",readVolumeArchive($folder,$file)) as $line) {
            $doc=json_decode($line,true);
            if (!is_array($doc)) continue;
            $item=execution($doc,$r['isin'],$r['provider'],$file['parser_key'],$seen,$times);
            if ($item && $item['mic']===$r['venue'] && $item['session_date']===$r['session_date']) includeExecution($trades,$item);
            if (count($trades)>40000) return null;
        }
    }
    return intervalQuantities(false,[],$trades,(int)$r['pieces']);
}

function restoreClosedProfiles(PDO $db,string $folder):array {
    if (PHP_SAPI!=='cli') throw new \RuntimeException('cli');
    $today=new DateTimeImmutable('today',new DateTimeZone('Europe/Berlin'));
    $query=$db->prepare("SELECT i.normalized_value AS isin,v.asset_id,v.venue,v.source_id,v.session_date,
            v.pieces,v.observed_at,v.basis,SUBSTRING(s.source_key,10) AS provider
        FROM m2_market_session_volumes v JOIN m2_sources s ON s.id=v.source_id
        JOIN m2_asset_identifiers i ON i.asset_id=v.asset_id AND i.identifier_type='isin'
        AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        JOIN m2_assets a ON a.entity_id=v.asset_id AND a.status='active'
        WHERE v.session_date>=? AND v.session_date<? AND v.pieces>0 ORDER BY v.session_date DESC");
    $query->execute([$today->modify('-30 days')->format('Y-m-d'),$today->format('Y-m-d')]);
    $stats=['checked'=>0,'existing'=>0,'limited'=>0,'restored'=>0,'unresolved'=>0,'errors'=>0,'venues'=>[]];
    foreach ($query->fetchAll(PDO::FETCH_ASSOC) as $r) {
        if (!isset(EXECUTION_FORMATS[$r['provider']]) && $r['provider']!=='boerse_frankfurt_api') continue;
        $stats['checked']++;
        if (preparedBins($folder,$r)!==null) { $stats['existing']++; continue; }
        $file=profileFile($folder,(string)$r['asset_id'],$r['venue'],$r['session_date']);
        $old=is_file($file)?json_decode(file_get_contents($file),true):null;
        if ($old['limit']??false) $stats['limited']++;
        try {
            $bins=historicalBins($db,$folder,$r);
            if (!$bins || array_sum($bins)!==(int)$r['pieces']) { $stats['unresolved']++; continue; }
            if (is_link($file)) throw new \RuntimeException('profile');
            publishVolume($file,['version'=>profileVersion($r),'bins'=>$bins,'limit'=>false,'before'=>null,'flow'=>null]);
            if (preparedBins($folder,$r)!==$bins) throw new \RuntimeException('readback');
            $stats['restored']++;
            $stats['venues'][$r['venue']]=1+($stats['venues'][$r['venue']]??0);
        } catch (\Throwable) { $stats['errors']++; }
    }
    return $stats;
}
