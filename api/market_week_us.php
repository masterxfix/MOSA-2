<?php
declare(strict_types=1);
namespace Mosa2\MarketWeek;
use DateTimeImmutable;
use DateTimeZone;
use PDO;
use function Mosa2\MarketFocus\positionSnapshots;

require_once __DIR__.'/market_clock.php';

const WINDOWS=[5,15,30,60];

/** Times are Berlin display times, independent of the market time used for sampling. */
function openingWindow(DateTimeImmutable $open,int $until,?bool $session):array {
    $epoch=$open->getTimestamp();
    $ready=[];
    foreach(WINDOWS as $n)if($until>=$epoch+60*$n)$ready[]=$n;
    return ['time'=>$open->format('H:i'),'epoch'=>$epoch,'ready'=>$ready,
        'done'=>in_array(60,$ready,true),'session'=>$session];
}

/** US calendar is supplied by the existing MosaIndicators.session in the view.
 *  Xetra regular trading uses the weekday exceptions of the M2 German calendar
 *  for 2026/27, plus the December 2025 archive. No guesses for unknown years. */
function nyHours(array $week):array {
    $ny=new DateTimeZone('America/New_York');
    $berlin=new DateTimeZone('Europe/Berlin');
    $until=(new DateTimeImmutable($week['end'],new DateTimeZone('UTC')))->getTimestamp();
    $hours=[];
    foreach($week['dates'] as $date){
        $us=(new DateTimeImmutable($date.' 09:30:00',$ny))->setTimezone($berlin);
        $de=new DateTimeImmutable($date.' 09:00:00',$berlin);
        $known=$date>='2025-12-01' && $date<'2028-01-01';
        $session=$known?($de->format('N')<=5 && !in_array($date,\Mosa2\MarketClock\DE_OFF,true)
            && !in_array($date,['2025-12-24','2025-12-25','2025-12-26','2025-12-31'],true)):null;
        $hours[]=openingWindow($us,$until,null)+['de'=>openingWindow($de,$until,$session)];
    }
    return $hours;
}

/** One pass over ordered EUR quotes. Disjoint 5-minute slots ending strictly
 *  before each boundary keep the opening print out of the reference quote. */
function boundary(array &$points,array $hour,int $stamp,float $price,string $provider):void {
    $delta=$stamp-$hour['epoch'];
    if($delta< -3900 || $delta>=3600 || !$hour['ready'] || $provider==='')return;
    $minute=match(true){
        $delta< -3600=>-60, $delta< -1800=>-30, $delta< -900=>-15, $delta< -300=>-5,
        $delta<0=>0, $delta<300=>5, $delta<900=>15, $delta<1800=>30, default=>60
    };
    $lag=$minute*60-$delta;
    if($lag<=300)$points[$provider][$minute]=[$price,$lag];
}

/** Prefer a complete same-source triple, then the lowest combined age.
 *  Without a pre-window quote the signed move from the open remains useful. */
function openingPairs(array $points,array $hour):array {
    $result=[];
    foreach($hour['ready'] as $n){
        $best=PHP_INT_MAX;
        foreach($points as $series){
            if(!isset($series[0],$series[$n]))continue;
            [$start,$y]=$series[0];[$end,$z]=$series[$n];
            [$previous,$x]=$series[-$n]??[null,null];
            $lag=($x??1000)+$y+$z;
            if($lag>=$best)continue;
            $best=$lag;
            $result[$n]=['before'=>$previous===null?null:($start-$previous)/$previous,
                'after'=>($end-$start)/$start,'base'=>$start,'lag'=>[$x,$y,$z]];
        }
    }
    return $result;
}

/** Signed impact at each opening, valued at the selected day's fixed quantities.
 *  The comparison uses only identical holdings present at both starts. */
function openingPortfolio(array $items,array $ids,array $state,int $day):array {
    $sums=[];
    foreach($items as $item){
        if(($item['tracking']??null)==='watch')continue;
        $id=$ids[$item['isin']]??null;
        $starts=$item['starts'][$day]??[];
        if($id===null || !$starts)continue;
        $units=positionUnits($state[$id]??[]);
        if(!$units)continue;
        foreach(WINDOWS as $n){
            $both=isset($starts['de'][$n],$starts['us'][$n]);
            foreach(['de','us'] as $market){
                $pair=$starts[$market][$n]??null;
                if(!$pair)continue;
                $base=$units*$pair['base'];
                if(!is_finite($base)||$base<=0)continue;
                foreach($both?[$market,'both']:[$market] as $scope){
                    $sums[$n][$scope][$market]??=['base'=>0.0,'gain'=>0.0,'covered'=>0];
                    $sums[$n][$scope][$market]['base']+=$base;
                    $sums[$n][$scope][$market]['gain']+=$base*$pair['after'];
                    $sums[$n][$scope][$market]['covered']++;
                }
            }
        }
    }
    $result=[];
    foreach($sums as $n=>$scopes)foreach($scopes as $scope=>$markets)foreach($markets as $market=>$v){
        $result[$n][$scope][$market]=$v['gain']/$v['base'];
        $result[$n][$scope]['covered']=$v['covered'];
    }
    return $result;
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

/** Revalue the covered holdings at the pre-week EUR close and the selected close. */
function attribution(array $items,array $ids,array $state,int $day):array {
    $start=$end=$usStart=$usEnd=0.0;$total=$covered=0;
    foreach($items as $item){
        if(($item['tracking']??null)==='watch')continue;
        ++$total;
        $id=$ids[$item['isin']]??null;
        $opening=$item['prior_close']??null;
        $latest=$item['quotes'][$day]??null;
        if($id===null || !$opening || !$latest)continue;
        $units=positionUnits($state[$id]??[]);
        if($units===null)continue;
        $a=$opening*$units;$b=$latest['last']*$units;
        if(!is_finite($a)||!is_finite($b)||$a<=0||$b<=0)continue;
        ++$covered;
        $start+=$a;$end+=$b;
        if(in_array($item['reference'],['XNYS','XNAS'],true)){$usStart+=$a;$usEnd+=$b;}
    }
    $result=['covered'=>$covered,'total'=>$total];
    if(!$covered||!is_finite($start)||!is_finite($end))return $result;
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
        $results[]=attribution($items,$ids,$state,$d)+['starts'=>openingPortfolio($items,$ids,$state,$d)];
    }
    return $results;
}
