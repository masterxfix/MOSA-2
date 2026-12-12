<?php
declare(strict_types=1);
namespace Mosa2\DayVolume;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

require_once __DIR__.'/market_day_volume.php';

const EMPTY_FLOW=['buy'=>0,'sell'=>0,'count'=>0];

function needsPressure(array $row,?string $before):bool {
    return $before!==null && $row['basis']==='executions' && $row['provider']==='deutsche_boerse_delayed';
}

function volumeCutoff(DateTimeImmutable $local,array $venues):?array {
    $berlin=$local->getTimezone();
    $today=$local->format('Y-m-d');
    $utc=new DateTimeZone('UTC');
    $cutoff=$local;
    foreach ($venues as $row) {
        $seen=(new DateTimeImmutable($row['observed_at'],$utc))->setTimezone($berlin);
        if ($seen<$cutoff) $cutoff=$seen;
    }
    if ($cutoff->format('Y-m-d')!==$today) return null;
    $slot=(int)$cutoff->format('G')*4+intdiv((int)$cutoff->format('i'),15);
    $before=$cutoff->setTime(intdiv($slot,4),($slot%4)*15)->setTimezone($utc)->format('Y-m-d\TH:i:s');
    return [$slot,$before];
}

/** Match the exact session revision. No partial result may become a cache hit. */
function ratingRevision(DateTimeImmutable $local,string $isin,array $venues):string {
    ksort($venues);
    return hash('sha256',json_encode(['v1',intdiv($local->getTimestamp(),900),$isin,
        array_map(static fn($r)=>[(string)$r['asset_id'],$r['provider'],profileVersion($r)],$venues)],JSON_THROW_ON_ERROR));
}

function publishRating(string $file,string $revision,?array $rating):void {
    $dir=dirname($file);
    if (!is_dir($dir) || !is_writable($dir)) throw new \RuntimeException('volume_profile_dir');
    $temp=tempnam($dir,'rating-');
    if ($temp===false) throw new \RuntimeException('volume_temp');
    try {
        $json=json_encode(['revision'=>$revision,'rating'=>$rating],JSON_THROW_ON_ERROR);
        if (file_put_contents($temp,$json)!==strlen($json) || !rename($temp,$file)) {
            throw new \RuntimeException('volume_cache');
        }
    } finally {
        if (is_file($temp)) unlink($temp);
    }
}

/** Enrich the registered response, retaining the existing has_session_volume contract. */
function registeredRatings(PDO $db,string $folder,DateTimeImmutable $now,array &$assets,string $seen=''):array {
    $local=$now->setTimezone(new DateTimeZone('Europe/Berlin'));
    $wanted=array_fill_keys(array_column($assets,'isin'),true);
    $active=[];
    try {
        $q=$db->prepare("SELECT i.normalized_value AS isin,v.asset_id,v.venue,v.source_id,v.session_date,
                v.pieces,v.observed_at,v.basis,SUBSTRING(s.source_key,10) AS provider
            FROM m2_asset_identifiers i JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id AND v.session_date=?
            JOIN m2_sources s ON s.id=v.source_id
            WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
            ORDER BY i.normalized_value,v.venue");
        $q->execute([$local->format('Y-m-d')]);
        foreach ($q as $r) if (isset($wanted[$r['isin']])) $active[$r['isin']][$r['venue']]=$r;
    } catch (\Throwable) {
        foreach ($assets as &$a) $a['has_session_volume']=null;
        return ['status'=>'error','items'=>[],'errors'=>count($assets)];
    }
    foreach ($assets as &$asset) $asset['has_session_volume']=isset($active[$asset['isin']]);
    // The browser keeps only complete quarters. A new session invalidates the shortcut immediately.
    $stamp=hash('sha256',json_encode([intdiv($now->getTimestamp(),900),array_keys($active)],JSON_THROW_ON_ERROR));
    if ($active && hash_equals($stamp,$seen)) return ['status'=>'unchanged','stamp'=>$stamp,'errors'=>0];
    $items=batchRatings($db,$folder,$local,$active);
    $errors=count(array_filter($items,static fn($entry)=>isset($entry['error'])));
    return ['status'=>$errors?'partial':'ok','items'=>$items,'errors'=>$errors,'stamp'=>$active && !$errors?$stamp:null];
}

function batchRatings(PDO $db,string $folder,DateTimeImmutable $local,array $active,bool $publish=false):array {
    $today=$local->format('Y-m-d');
    $items=$pending=$keys=$files=$ids=[];
    foreach ($active as $isin=>$venues) {
        try {
            $venues=array_filter($venues,static fn($r)=>isset(EXECUTION_FORMATS[$r['provider']]) || $r['provider']==='boerse_frankfurt_api');
            if (!$venues) { $items[$isin]=['rating'=>null]; continue; }
            $version=$keys[$isin]=ratingRevision($local,$isin,$venues);
            $file=$files[$isin]=$folder.'/volume-profiles/rating-'.hash('sha256',$isin).'.json';
            $cached=is_file($file)?json_decode((string)@file_get_contents($file),true):null;
            if (($cached['revision']??null)===$version && array_key_exists('rating',$cached)) {
                $items[$isin]=['rating'=>$cached['rating']];
                continue;
            }
            $asset=(string)reset($venues)['asset_id'];
            $ids[$asset]=$isin;
            $pending[$isin]=[$today=>$venues];
        } catch (\Throwable) { $items[$isin]=['error'=>true]; }
    }
    if (!$pending) return $items;
    try {
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $history=$db->prepare("SELECT asset_id,venue,source_id,session_date,pieces,observed_at,basis
            FROM m2_market_session_volumes WHERE asset_id IN ($marks) AND session_date>=? AND session_date<?
            ORDER BY session_date DESC");
        $history->execute([...array_keys($ids),$local->modify('-30 days')->format('Y-m-d'),$today]);
        foreach ($history as $row) {
            $isin=$ids[$row['asset_id']];
            $venue=$row['venue'];
            $basis=$pending[$isin][$today][$venue]??null;
            if (!$basis || $basis['source_id']!=$row['source_id'] || $basis['basis']!==$row['basis']) continue;
            $row['provider']=$basis['provider'];
            $pending[$isin][$row['session_date']][$venue]=$row;
        }
    } catch (\Throwable) {
        return $items+array_fill_keys(array_keys($pending),['error'=>true]);
    }
    $profiles=loadProfiles($db,$folder,$local,$pending);
    foreach ($pending as $isin=>$sessions) {
        try {
            $resolve=static function($r)use($profiles,$isin){
                $data=$profiles[$isin][$r['session_date']][$r['venue']]??null;
                if ($data===null) throw new \RuntimeException('volume_profile');
                return $data;
            };
            $rating=evaluateSessions($local,$sessions,$resolve);
            $items[$isin]=['rating'=>$rating];
            if ($publish) publishRating($files[$isin],$keys[$isin],$rating);
        } catch (\Throwable) { $items[$isin]=['error'=>true]; }
    }
    return $items;
}

/** Collector profiles survive an empty PHP/HTTP cache. Only missing evidence needs a grouped archive read. */
function loadProfiles(PDO $db,string $folder,DateTimeImmutable $local,array $pending):array {
    $out=$missing=[];
    $today=$local->format('Y-m-d');
    foreach ($pending as $isin=>$sessions) {
        try {
            $venues=$sessions[$today];
            $cutoff=volumeCutoff($local,$venues);
            if (!$cutoff) continue;
            [$slot,$before]=$cutoff;
            $complete=0;
            foreach ($sessions as $date=>$rows) {
                if (!comparableRows($rows,$venues,$date,$slot,$local->getTimezone())) continue;
                $comparable=true;
                foreach ($rows as $venue=>$row) {
                    $pressure=$today===$date && needsPressure($row,$before);
                    $file=profileFile($folder,(string)$row['asset_id'],$venue,$date);
                    $profile=is_file($file)?json_decode((string)@file_get_contents($file),true):null;
                    if (($profile['version']??null)!==profileVersion($row) || !is_array($profile['bins']??null)
                        || ($pressure && (($profile['before']??null)!==$before || !is_array($profile['flow']??null)))) {
                        if ((int)$row['pieces']===0) { $out[$isin][$date][$venue]=[[],null]; continue; }
                        $missing[]=[$isin,$row,$pressure?$before:null];
                        $comparable=false;
                        continue;
                    }
                    $bins=$profile['bins'];
                    $out[$isin][$date][$venue]=[$bins,$pressure?$profile['flow']:null];
                    if ((int)$row['pieces']>0 && (!$bins || min(array_keys($bins))>=$slot)) $comparable=false;
                }
                if ($comparable && ++$complete===11) break;
            }
        } catch (\Throwable) { unset($out[$isin]); }
    }
    foreach (array_chunk($missing,100) as $chunk) {
        try { $files=archiveBatch($db,$chunk); }
        catch (\Throwable) { continue; }
        foreach ($chunk as $k=>[$isin,$r,$before]) {
            try {
                $part=$before!==null?EMPTY_FLOW:null;
                $bins=intervals($db,$folder,(string)$r['asset_id'],$isin,$r,true,$part,$before,$files[$k]??[]);
                if ($bins!==null) $out[$isin][$r['session_date']][$r['venue']]=[$bins,$part];
            } catch (\Throwable) { /* Only this profile is unavailable. */ }
        }
    }
    return $out;
}

/** Preserve the 512-file limit per profile, including when a whole quarter is cold. */
function archiveBatch(PDO $db,array $chunk):array {
    $utc=new DateTimeZone('UTC');
    $zone=new DateTimeZone('Europe/Berlin');
    $parts=$params=$files=[];
    foreach ($chunk as $k=>[, $row,$before]) {
        $parts[]="SELECT $k AS idx, ? AS asset, ? AS src, ? AS first_seen, ? AS last_seen, ? AS pattern";
        $parser=$row['basis']==='session_snapshot'?'^market_response_boerse_frankfurt_trade$':EXECUTION_FORMATS[$row['provider']]['pattern'];
        if ($before!==null) $parser=str_replace('posttrade','(pretrade|posttrade)',$parser);
        $start=(new DateTimeImmutable($row['session_date'],$zone))->setTimezone($utc);
        array_push($params,$row['asset_id'],$row['source_id'],$start->format('Y-m-d H:i:s'),$row['observed_at'],$parser);
    }
    $sql=implode(' UNION ALL ',$parts);
    $query=$db->prepare("WITH wanted AS ($sql), ranked AS (
        SELECT w.idx,f.parser_key,d.storage_key,LOWER(HEX(d.sha256)) AS sha,MAX(f.observed_at) AS seen,
            ROW_NUMBER() OVER (PARTITION BY w.idx ORDER BY d.storage_key,f.parser_key) AS rn
        FROM wanted w JOIN m2_provider_fetches f ON f.asset_id=w.asset AND f.source_id=w.src
        JOIN m2_files d ON d.id=f.file_id AND d.entity_id=f.asset_id AND d.source_id=f.source_id
        WHERE f.parser_key REGEXP w.pattern AND f.http_status=200 AND f.observed_at BETWEEN w.first_seen AND w.last_seen
        AND d.storage_backend='dogado_private_market_ndjson_gzip_v1' AND d.byte_size BETWEEN 1 AND 65536
        GROUP BY w.idx,f.parser_key,d.storage_key,d.sha256)
        SELECT idx,parser_key,storage_key,sha,seen FROM ranked WHERE rn<=513");
    $query->execute($params);
    foreach ($query as $r) $files[$r['idx']][]=$r;
    return $files;
}
