<?php
namespace Mosa2\DayVolume;
use DateTimeImmutable;
use DateTimeZone;
use PDO;

function cpuProbe():?float {
    if (!function_exists('getrusage')) return null;
    $s=getrusage();
    if (!$s) return null;
    return ($s['ru_utime.tv_sec']+$s['ru_stime.tv_sec'])*1000+($s['ru_utime.tv_usec']+$s['ru_stime.tv_usec'])/1000;
}

function inGroups(PDO $db,array $requests,int $limit):array {
    $out=[];
        $q=$db->prepare("SELECT f.parser_key,d.storage_key,LOWER(HEX(d.sha256)) AS sha,MAX(f.observed_at) AS seen
            FROM m2_provider_fetches f JOIN m2_files d ON d.id=f.file_id AND d.entity_id=f.asset_id AND d.source_id=f.source_id
            WHERE f.asset_id=? AND f.source_id=? AND f.parser_key REGEXP ? AND f.http_status=200
            AND f.observed_at BETWEEN ? AND ? AND d.storage_backend='dogado_private_market_ndjson_gzip_v1'
            AND d.byte_size BETWEEN 1 AND 65536 GROUP BY f.parser_key,d.storage_key,d.sha256 LIMIT 8193");
    foreach ($requests as $k=>[, $row]) {
        $pattern=str_replace('posttrade','(pretrade|posttrade)',EXECUTION_FORMATS[$row['provider']]['pattern']);
        $start=(new DateTimeImmutable($row['session_date'],new DateTimeZone('Europe/Berlin')))->setTimezone(new DateTimeZone('UTC'));
        $q->execute([$row['asset_id'],$row['source_id'],$pattern,$start->format('Y-m-d H:i:s'),$row['observed_at']]);
        $out[$k]=$q->fetchAll(PDO::FETCH_ASSOC);
    }
    return $out;
}

function limitsProbe(PDO $db,string $folder):array {
    if (PHP_SAPI!=='cli' || !$db->inTransaction()) throw new \RuntimeException('scope');
    $now=new DateTimeImmutable('now',new DateTimeZone('Europe/Berlin'));
    $day=$now->format('Y-m-d');
    $assets=\Mosa2\ObservationRead\registeredAssets($db);
    $members=volumeGroup($assets);
    $labels=[];
    foreach ($assets as $i=>$a) $labels[$a['isin']]=match($a['name']){
        'Rheinmetall'=>'RHM','Max Power Mining'=>'MAX','Rigetti Computing'=>'RGTI',default=>'S'.$i};
    $q=$db->prepare("SELECT i.normalized_value isin,v.asset_id,v.venue,v.source_id,v.session_date,v.pieces,
        v.observed_at,v.basis,SUBSTRING(s.source_key,10) provider FROM m2_asset_identifiers i
        JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id JOIN m2_sources s ON s.id=v.source_id
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        AND v.session_date BETWEEN ? AND ? ORDER BY v.session_date DESC,i.normalized_value,v.venue");
    $q->execute([$now->modify('-30 days')->format('Y-m-d'),$day]);
    $sessions=$prepared=$wanted=$prior=[];
    foreach ($q as $r) {
        $id=$r['isin'];$mic=$r['venue'];$d=$r['session_date'];
        if (!isset($labels[$id])) continue;
        if ($d!==$day && $labels[$id]==='RHM' && $r['basis']==='executions') $prior[$mic]??=$r;
        if ($d!==$day && !isset($sessions[$id][$day][$mic])) continue;
        if ($d===$day && !isset(EXECUTION_FORMATS[$r['provider']]) && $r['provider']!=='boerse_frankfurt_api') continue;
        $sessions[$id][$d][$mic]=$r;
        $prepared[$id][$d][$mic]=preparedBins($folder,$r);
        if ($d===$day && $r['pieces']>0 && needsPressure($r,'test')) $wanted[]=[$id,$r,volumeCutoff($now,[$r])[1]];
    }
    if (!$wanted || count($wanted)>100) throw new \RuntimeException('scope');
    $result=['time'=>$now->format('c'),'members'=>count($members),'all'=>count($assets),'profiles'=>count($wanted)];
    // Diagnostic subset only. Use ISIN because registered names may include legal suffixes.
    $focusIds=['DE0007030009'=>'RHM','CA57778R1001'=>'MAX','US76655K1034'=>'RGTI','US67066G1040'=>'NVDA'];
    $requests=[];$keys=[];
    foreach ($sessions as $id=>$days) {
        if (!isset($focusIds[$id])) continue;
        foreach (array_slice($days,0,2,true) as $date=>$rows) foreach ($rows as $mic=>$r) {
            if ($r['basis']!=='executions' || ($date!==$day && $focusIds[$id]!=='RHM')) continue;
            $requests[]=[$id,$r,'all'];
            $keys[]=$labels[$id];
        }
    }
    $all=inGroups($db,$requests,8193);
    foreach ($requests as $k=>[$id,$r]) {
        $files=$all[$k]??[];
        $post=array_values(array_filter($files,static fn($f)=>!str_contains($f['parser_key'],'-pretrade-')));
        $prefix=match($r['venue']){'XETA','XETR'=>'mifir_DETR-',default=>'mifir_DGAT-'};
        $own=count(array_filter($files,static fn($f)=>str_starts_with($f['parser_key'],$prefix)));
        $ownPost=count(array_filter($post,static fn($f)=>str_starts_with($f['parser_key'],$prefix)));
        $slot=$r['session_date']===$day?volumeCutoff($now,[$r])[0]:96;
        $entry=[$keys[$k],count($files),count($post),$own,$ownPost,$slot];
        if(count($files)>=8193)throw new \RuntimeException('count');
        foreach ([512,1024,2048,4096] as $cap) {
            $reports=count($files)>$cap?$post:$files;
            if (count($reports)>$cap) { $entry[]='limit'; continue; }
            $part=EMPTY_FLOW;$times=[];
            $bins=probeIntervals($db,$folder,(string)$r['asset_id'],$id,$r,true,$part,'probe',$reports,$times);
            if ($bins===null) { $entry[]='mismatch'; continue; }
            $total=array_sum(array_filter($bins,static fn($k)=>$k<$slot,ARRAY_FILTER_USE_KEY));
            $v=venueFlow($part,$slot,$total,$r['basis']);
            $entry[]=[$v['count'],$v['trades'],$v['covered'],$v['buy'],$v['sell'],$v['ticks'],$v['reason']];
        }
        $result['focus'][$focusIds[$id].'/'.$r['venue'].'/'.$r['session_date']]=$entry;
    }
    return $result;
}
