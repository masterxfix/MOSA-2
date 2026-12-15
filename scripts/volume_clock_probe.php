<?php
namespace Mosa2\DayVolume;
use DateTimeImmutable;
use DateTimeZone;
use PDO;

/** Compare the same venues and Berlin cutoff on both sides, using prepared profiles only. */
function groupForTime(DateTimeImmutable $cut,array $sessions,array $items,callable $read):array {
    $day=$cut->format('Y-m-d');
    $parts=[];
    $time=$cut->format('H:i');
    foreach ($sessions as $id=>$days) {
        $eligible=[];
        foreach ($days[$day] as $mic=>$row) {
            $end=volumeCutoff($cut,[$row]);
            if ($end && $end[0]===quarterSlot($cut)) $eligible[$mic]=$row;
        }
        if (!$eligible) continue;
        $days[$day]=$eligible;
        $rating=venueComparison($cut,$days,$read)['rating'];
        if (!$rating || $rating['until']!==$time) continue;
        $parts[$id]=$rating;
        $included=array_intersect_key($eligible,array_flip($rating['venues']));
        $items[$id]['coveredPieces']=array_sum(array_column($included,'pieces'));
    }
    return sumGroup($parts,$items);
}

function clockProbe(PDO $db,string $folder):array {
    if (PHP_SAPI!=='cli' || !$db->inTransaction()) throw new \RuntimeException('scope');
    $now=new DateTimeImmutable('now',new DateTimeZone('Europe/Berlin'));
    $day=$now->format('Y-m-d');
    $assets=\Mosa2\ObservationRead\registeredAssets($db);
    $members=volumeGroup($assets);
    $q=$db->prepare("SELECT i.normalized_value isin,v.asset_id,v.venue,v.source_id,v.session_date,v.pieces,
        v.observed_at,v.basis,SUBSTRING(s.source_key,10) provider FROM m2_asset_identifiers i
        JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id JOIN m2_sources s ON s.id=v.source_id
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        AND v.session_date BETWEEN ? AND ? ORDER BY v.session_date DESC,i.normalized_value,v.venue");
    $q->execute([$now->modify('-30 days')->format('Y-m-d'),$day]);
    $sessions=$items=[];$sum=0;
    foreach ($q as $r) {
        $id=$r['isin'];$mic=$r['venue'];$d=$r['session_date'];
        if (!in_array($id,$members,true)) continue;
        if ($d===$day) {
            $items[$id]['markets'][]=$mic;
            $sum+=(int)$r['pieces'];
        } elseif (!isset($sessions[$id][$day][$mic])) continue;
        $sessions[$id][$d][$mic]=$r;
    }
    $cache=[];
    $read=static function($r)use(&$cache,$folder){
        $key=$r['asset_id'].'/'.$r['venue'].'/'.$r['session_date'];
        return $cache[$key]??=preparedBins($folder,$r);
    };
    $out=['at'=>$now->format('c'),'reported'=>$sum,'members'=>count($members)];
    for ($i=54;$i<=max(57,quarterSlot($now));$i++) {
        $cut=$now->setTime(intdiv($i,4),15*($i%4));
        $g=groupForTime($cut,$sessions,$items,$read);
        unset($g['levels']);
        $out['focus'][$cut->format('H:i')]=$g;
    }
    return $out;
}
