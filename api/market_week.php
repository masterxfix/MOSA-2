<?php
declare(strict_types=1);
namespace Mosa2\MarketWeek;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use function Mosa2\ObservationRead\{courseRows,registeredAssets,readTransaction};
use function Mosa2\DayVolume\totals;

require_once __DIR__.'/observations_read.php';
require_once __DIR__.'/market_day_volume.php';
require_once __DIR__.'/market_week_us.php';

/** Current Berliner week or a past week. Never read future quotes or weekend sessions. */
function window(DateTimeImmutable $now,int $back):array {
    if($back<0 || $back>52)throw new \InvalidArgumentException('week');
    $local=$now->setTimezone(new DateTimeZone('Europe/Berlin'));
    $today=(int)$local->format('N');
    $running=$back===0 && $today<=5;
    $start=$local->modify('monday this week')->setTime(0,0);
    $monday=$start->modify("-$back weeks");
    $dates=[];
    for($i=0;$i<5;$i++)$dates[]=$monday->modify("+$i days")->format('Y-m-d');
    $utc=new DateTimeZone('UTC');
    $end=$running?$local:$monday->modify('+5 days')->modify('-1 microsecond');
    return ['kw'=>$monday->format('W'),'dates'=>$dates,'running'=>$running,
        'through'=>$running?$today-1:4,
        'next_monday'=>$start->modify('+1 week')->getTimestamp(),
        'start'=>$monday->setTimezone($utc)->format('Y-m-d H:i:s.u'),
        'end'=>$end->setTimezone($utc)->format('Y-m-d H:i:s.u')];
}

/** The chart reader yields comparable observations in chronological order, without chart sampling. */
function summarize(array $week,array $assets,iterable $prices,iterable $volumes):array {
    $out=[];$days=array_flip(array_slice($week['dates'],0,$week['through']+1));
    $hours=nyHours($week);$samples=[];
    $venues=require __DIR__.'/market_reference_venues.php';
    foreach($assets as $asset){
        $asset['quotes']=$asset['volume']=array_fill(0,5,null);
        $asset['reference']=($asset['asset_class']??null)==='equity'?($venues[$asset['isin']]['mic']??null):null;
        $out[$asset['isin']]=$asset;
        $samples[$asset['isin']]=array_fill(0,5,[]);
    }
    $berlin=new DateTimeZone('Europe/Berlin');
    $utc=new DateTimeZone('UTC');
    foreach($prices as $row){
        $isin=$row['isin'];
        if(!isset($out[$isin]) || $row['market_at']<$week['start'] || $row['market_at']>$week['end'])continue;
        $date=(new DateTimeImmutable($row['market_at'],$utc))->setTimezone($berlin);
        $day=$days[$date->format('Y-m-d')]??null;
        $price=(float)$row['price'];
        if($day===null || !is_finite($price) || $price<=0)continue;
        boundary($samples[$isin][$day],$hours[$day],$date->getTimestamp(),$price,$row['origin']??'');
        $time=$date->format('H:i:s');
        $q=$out[$isin]['quotes'][$day]??['first'=>$price,'start'=>$time,'low'=>$price,'high'=>$price,'count'=>0];
        $q['last']=$price;$q['end']=$time;
        $q['low']=min($q['low'],$price);$q['high']=max($q['high'],$price);
        $q['count']++;
        $out[$isin]['quotes'][$day]=$q;
    }

    // One session value per security, venue and date. Never sum cumulative snapshots.
    $byDate=[];
    foreach($volumes as $row){
        $date=$row['session_date'];$isin=$row['isin'];$mic=$row['venue'];
        if(!isset($days[$date],$out[$isin]) || !preg_match('/^[A-Z0-9]{4}$/D',$mic))continue;
        if(!ctype_digit((string)$row['pieces']) || (float)$row['pieces']>9007199254740991)continue;
        $byDate[$date][$isin][$mic]=['mic'=>$mic,'unit'=>'pieces','pieces'=>(int)$row['pieces'],
            'kind'=>$row['basis'],'coverage'=>$row['coverage'],'session_date'=>$date];
    }
    foreach($byDate as $date=>$group){
        foreach(totals($group,$date) as $isin=>$sum){
            $out[$isin]['volume'][$days[$date]]=['pieces'=>$sum['pieces'],'partial'=>$sum['partial'],
                'unconfirmed'=>array_keys(array_filter($group[$isin],static fn($v)=>$v['coverage']==='partial')),
                'venues'=>array_column($group[$isin],'pieces','mic')];
        }
    }
    foreach($samples as $isin=>$series)$out[$isin]['pairs']=array_map(__NAMESPACE__.'\\hourPair',$series);
    return ['status'=>'ok','kw'=>$week['kw'],'dates'=>$week['dates'],'running'=>$week['running'],'hours'=>$hours,
        'through'=>$week['through'],'next_monday'=>$week['next_monday'],'items'=>array_values($out)];
}

function read(PDO $db,string $now,int $back):array {
    $week=window(new DateTimeImmutable($now,new DateTimeZone('UTC')),$back);
    return ['as_of'=>$now.'Z']+readTransaction($db,static function()use($db,$week){
        $assets=registeredAssets($db);
        if(!$assets)return summarize($week,[],[],[]);
        $ids=array_column($assets,'isin');
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $query=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(1000) */ i.normalized_value isin,
            v.session_date,v.venue,v.pieces,v.basis,v.coverage
            FROM m2_asset_identifiers i JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id
            WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
              AND i.normalized_value IN ($marks) AND v.session_date BETWEEN ? AND ?
            ORDER BY v.session_date,v.venue,v.observed_at,v.source_id");
        $query->execute([...$ids,$week['dates'][0],$week['dates'][$week['through']]]);
        $volumes=$query->fetchAll(PDO::FETCH_ASSOC);
        $result=summarize($week,$assets,courseRows($db,$ids,$week['end'],$week['start']),$volumes);
        $result['model']=weekPositions($db,$result['items'],$week);
        return $result;
    });
}
