<?php
declare(strict_types=1);
namespace Mosa2\MarketWeek;
use DateTimeImmutable;
use DateTimeZone;
use PDO;
use function Mosa2\MarketFocus\positionSnapshots;

/** Raw comparison boundaries. The shared M2 US calendar filters non-sessions in the view. */
function nyHours(array $week):array {
    $ny=new DateTimeZone('America/New_York');
    $berlin=new DateTimeZone('Europe/Berlin');
    $utc=new DateTimeZone('UTC');
    $hours=[];
    foreach($week['dates'] as $date){
        $open=(new DateTimeImmutable($date.' 09:30:00',$ny))->setTimezone($berlin);
        $hours[]=['time'=>$open->format('H:i'),'epoch'=>$open->getTimestamp(),
            'done'=>$open->modify('+1 hour')->setTimezone($utc)->format('Y-m-d H:i:s.u')<=$week['end']];
    }
    return $hours;
}

/** Last observation per provider strictly before each boundary, within five minutes.
 *  Exclude the opening print from the baseline. Never stitch providers across a pair. */
function boundary(array &$points,array $hour,int $stamp,float $price,string $provider):void {
    if(!$hour['done'] || $provider==='')return;
    $seconds=$stamp-$hour['epoch'];
    if($seconds< -3900 || $seconds>=3600)return;
    $slot=$seconds< -3600?0:($seconds<0?1:2);
    $lag=($slot-1)*3600-$seconds;
    if($lag<=300)$points[$provider][$slot]=[$price,$lag];
}

function hourPair(array $points):?array {
    $best=null;$min=PHP_INT_MAX;
    foreach($points as $series){
        if(count($series)!==3)continue;
        [[$a,$x],[$b,$y],[$c,$z]]=$series;
        $lag=$x+$y+$z;
        if($lag>=$min)continue;
        $best=['before'=>($b-$a)/$a,'after'=>($c-$b)/$b,'lag'=>[$x,$y,$z]];
        $min=$lag;
    }
    return $best;
}

/** Reuse the two EUR snapshots used in portfolioDay. Raw position data never leaves PHP. */
function positionUnits(array $snapshot):?float {
    $fields=[];
    foreach(['position_total_invested','position_average_purchase'] as $type){
        $value=json_decode((string)($snapshot[$type]['metadata_json']??''),true);
        if(($value['currency']??null)!=='EUR'||!is_numeric($value['value']??null)||$value['value']<=0)return null;
        $fields[]=(float)$value['value'];
    }
    $units=$fields[0]/$fields[1];
    return is_finite($units)&&$units>0?$units:null;
}

/** Revalue the selected day's fixed composition at Monday open and the selected close.
 *  This is a model, not an account statement. Ignore watchlist and never renormalize gaps. */
function attribution(array $items,array $ids,array $state,int $day):array {
    $start=$end=$usStart=$usEnd=0.0;$total=$covered=0;
    foreach($items as $item){
        if(($item['tracking']??null)==='watch')continue;
        ++$total;
        $id=$ids[$item['isin']]??null;
        $opening=$item['quotes'][0]??null;
        $latest=$item['quotes'][$day]??null;
        if($id===null || !$opening || !$latest || ($day===0 && $opening['count']<2))continue;
        $units=positionUnits($state[$id]??[]);
        if($units===null)continue;
        $a=$opening['first']*$units;$b=$latest['last']*$units;
        if(!is_finite($a)||!is_finite($b)||$a<=0||$b<=0)continue;
        ++$covered;
        $start+=$a;$end+=$b;
        if(in_array($item['reference'],['XNYS','XNAS'],true)){$usStart+=$a;$usEnd+=$b;}
    }
    $result=['covered'=>$covered,'total'=>$total];
    if($covered!==$total||!$total||!is_finite($start)||!is_finite($end))return $result;
    return $result+['weight'=>$usEnd/$end,'initial'=>$usStart/$start,
        'contribution'=>($usEnd-$usStart)/$start,'result'=>($end-$start)/$start];
}

function weekPositions(PDO $db,array $items,array $week):array {
    $held=array_filter($items,static fn($r)=>($r['tracking']??null)!=='watch');
    if(!$held)return [];
    $marks=implode(',',array_fill(0,count($held),'?'));
    $map=$db->prepare("SELECT i.normalized_value,i.asset_id FROM m2_asset_identifiers i
        JOIN m2_market_current c ON c.asset_id=i.asset_id AND c.currency='EUR'
            AND c.quote_unit_key='EUR' AND c.quote_unit_version=1
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
            AND i.normalized_value IN ($marks)");
    $map->execute(array_column($held,'isin'));
    $ids=$map->fetchAll(PDO::FETCH_KEY_PAIR);
    $state=positionSnapshots($db,array_values($ids),$week['start']);
    $changes=[];
    if($ids){
        $list=implode(',',array_fill(0,count($ids),'?'));
        $updates=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(500) */ entity_id,event_type,occurred_at,metadata_json
            FROM m2_events WHERE entity_id IN ($list)
            AND event_type IN ('position_average_purchase','position_total_invested')
            AND occurred_at>? AND occurred_at<=? ORDER BY occurred_at,id");
        $updates->execute([...array_values($ids),$week['start'],$week['end']]);
        $changes=$updates->fetchAll(PDO::FETCH_ASSOC);
    }
    $i=0;$results=[];
    $local=new DateTimeZone('Europe/Berlin');$utc=new DateTimeZone('UTC');
    foreach($week['dates'] as $d=>$date){
        if($d>$week['through'])break;
        $until=(new DateTimeImmutable($date,$local))->modify('+1 day')->setTimezone($utc)->format('Y-m-d H:i:s.u');
        while(isset($changes[$i]) && $changes[$i]['occurred_at']<$until){
            $event=$changes[$i++];
            $state[$event['entity_id']][$event['event_type']]=$event;
        }
        $results[]=attribution($items,$ids,$state,$d);
    }
    return $results;
}
