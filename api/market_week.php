<?php
declare(strict_types=1);
namespace Mosa2\MarketWeek;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use function Mosa2\ObservationRead\{courseRows,registeredAssets,readTransaction};
use function Mosa2\DayVolume\{totals,quarterSlot,preparedBins};

require_once __DIR__.'/observations_read.php';
require_once __DIR__.'/market_volume_batch.php';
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

/** EUR estimate per ISIN and Berlin session. Only use profiles matching the actual session row.
 * The reference quotes are not execution prices. Round once after all venues, including penny stocks. */
function estimateTurnover(array $venues,?array $quotes,?string $folder):array {
    $euros=0.0;$weighted=0;$fallback=0;
    foreach($venues as $row){
        $qty=(int)$row['pieces'];
        if(!$qty)continue;
        if(!$quotes)return ['cents'=>null,'basis'=>'missing'];
        $bins=$folder!==null?preparedBins($folder,$row):null;
        foreach($bins??[] as $slot=>$pieces){
            $part=$quotes['slots'][$slot]??null;
            if(!$part)continue;
            $euros+=$pieces*($part['sum']/$part['count']);
            $weighted+=$pieces;
            $qty-=$pieces;
        }
        $fallback+=$qty;
    }
    if($fallback)$euros+=$fallback*($quotes['sum']/$quotes['count']);
    $cents=round($euros*100);
    if(!is_finite($cents)||$cents>9007199254740991)return ['cents'=>null,'basis'=>'missing'];
    return ['cents'=>(int)$cents,'basis'=>$weighted?($fallback?'mixed':'quarter'):($fallback?'day':'zero')];
}

/** The chart reader yields comparable observations in chronological order, without chart sampling. */
function summarize(array $week,array $assets,iterable $prices,iterable $volumes,?string $folder=null):array {
    $out=[];$days=array_flip(array_slice($week['dates'],0,$week['through']+1));
    $hours=nyHours($week);$samples=[];$references=[];
    $venues=require __DIR__.'/market_reference_venues.php';
    foreach($assets as $asset){
        $asset['quotes']=$asset['volume']=array_fill(0,5,null);
        $asset['reference']=($asset['asset_class']??null)==='equity'?($venues[$asset['isin']]['mic']??null):null;
        $out[$asset['isin']]=$asset;
        $samples[$asset['isin']]=array_fill(0,5,['de'=>[],'us'=>[]]);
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
        $stamp=$date->getTimestamp();$source=$row['origin']??'';
        $de=$hours[$day]['de'];
        if($de['session'])boundary($samples[$isin][$day]['de'],$de,$stamp,$price,$source);
        boundary($samples[$isin][$day]['us'],$hours[$day],$stamp,$price,$source);
        $time=$date->format('H:i:s');
        $q=$out[$isin]['quotes'][$day]??['first'=>$price,'start'=>$time,'low'=>$price,'high'=>$price,'count'=>0];
        $q['last']=$price;$q['end']=$time;
        $q['low']=min($q['low'],$price);$q['high']=max($q['high'],$price);
        $q['count']++;
        $out[$isin]['quotes'][$day]=$q;
        $ref=&$references[$isin][$day];
        $ref['sum']=($ref['sum']??0)+$price;
        $ref['count']=$q['count'];
        $slot=quarterSlot($date);
        $ref['slots'][$slot]??=['sum'=>0.0,'count'=>0];
        $ref['slots'][$slot]['sum']+=$price;
        $ref['slots'][$slot]['count']++;
        unset($ref);
    }

    // One session value per security, venue and date. Never sum cumulative snapshots.
    $byDate=[];
    foreach($volumes as $row){
        $date=$row['session_date'];$isin=$row['isin'];$mic=$row['venue'];
        if(!isset($days[$date],$out[$isin]) || !preg_match('/^[A-Z0-9]{4}$/D',$mic))continue;
        if(!ctype_digit((string)$row['pieces']) || (float)$row['pieces']>9007199254740991)continue;
        $byDate[$date][$isin][$mic]=['mic'=>$mic,'unit'=>'pieces','pieces'=>(int)$row['pieces'],
            'kind'=>$row['basis'],'coverage'=>$row['coverage'],'session_date'=>$date]+$row;
    }
    foreach($byDate as $date=>$group){
        foreach(totals($group,$date) as $isin=>$sum){
            $out[$isin]['volume'][$days[$date]]=['pieces'=>$sum['pieces'],'partial'=>$sum['partial'],
                'turnover'=>estimateTurnover($group[$isin],$references[$isin][$days[$date]]??null,$folder),
                'unconfirmed'=>array_keys(array_filter($group[$isin],static fn($v)=>$v['coverage']==='partial')),
                'venues'=>array_column($group[$isin],'pieces','mic')];
        }
    }
    foreach($samples as $isin=>$series)foreach($series as $i=>$samplesByMarket){
        $de=openingPairs($samplesByMarket['de'],$hours[$i]['de']);
        $us=openingPairs($samplesByMarket['us'],$hours[$i]);
        $out[$isin]['starts'][$i]=['de'=>$de,'us'=>$us];
        // Preserve the original US 60-minute contract for existing clients.
        $pair=$us[60]??null;
        $out[$isin]['pairs'][$i]=isset($pair['before'])?$pair:null;
    }
    return ['status'=>'ok','kw'=>$week['kw'],'dates'=>$week['dates'],'running'=>$week['running'],'hours'=>$hours,
        'through'=>$week['through'],'next_monday'=>$week['next_monday'],'items'=>array_values($out)];
}

// Read the first stored quote at each domestic venue independently of the
// consolidated courseRows series. Keep mids and trades explicitly distinct.
function firstDomestic(PDO $db,array $ids,array $week):array {
    if(!$ids)return [];
    $marks=implode(',',array_fill(0,count($ids),'?'));
    $q=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(800) */ i.normalized_value isin,o.market_at,
        o.price,s.source_key FROM m2_asset_identifiers i
        JOIN m2_market_observations o ON i.asset_id=o.asset_id
        JOIN m2_sources s ON s.id=o.source_id AND s.source_type='market_data'
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
          AND i.normalized_value IN ($marks) AND o.market_at BETWEEN ? AND ?
          AND o.observation_format_version=2 AND o.currency='EUR' AND o.quote_unit_key='EUR' AND o.price>0
          AND s.source_key IN ('provider:tradegate_bsx','provider:tradegate_bsx_mid','provider:lang_schwarz',
          'provider:boerse_frankfurt_api','provider:gettex_mund_delayed','provider:mifir_xetr_trade_eur',
          'provider:mifir_xfra_trade_eur','provider:mifir_xetr_quote_eur','provider:mifir_xfra_quote_eur')
        ORDER BY o.market_at,o.observed_at,o.id LIMIT 20001");
    $q->execute([...$ids,$week['start'],$week['end']]);
    $berlin=new DateTimeZone('Europe/Berlin');$utc=new DateTimeZone('UTC');
    $open=[];
    while($row=$q->fetch(PDO::FETCH_ASSOC)){
        $date=(new DateTimeImmutable($row['market_at'],$utc))->setTimezone($berlin);
        $source=\Mosa2\ObservationRead\sourceDetails($row['source_key']);
        $venue=$source['venue'];
        if($venue==='—')continue;
        $open[$row['isin']][$date->format('Y-m-d')][$venue]??=[
            'venue'=>$venue,'type'=>$source['quote_type'],'price'=>(float)$row['price'],
            'at'=>$date->getTimestamp(),'time'=>$date->format('H:i:s')];
    }
    return $open;
}

function morning(array $row,string $day,array $rates,int $until,array $opens):?array {
    $kind=isset($row['daily'])?'daily':'minute';
    $point=$row[$kind]??null;
    if(($point['session']??null)!==$day||!is_numeric($point['price']??null)||(float)$point['price']<=0
        ||!is_finite((float)$point['price'])||!is_int($point['observed']??null)
        ||($kind==='minute'&&($point['observed']>$until||!is_int($point['market_at']??null)
            ||$point['market_at']>$point['observed']||gmdate('Y-m-d',$point['market_at'])!==$day)))return null;
    $result=['kind'=>$kind,'price'=>(float)$point['price'],'session'=>$day,'market_at'=>$point['market_at']??null]
        +\Mosa2\ArchivePrice\comparison($row,$kind,$point,$rates,$until);
    $samples=[];
    foreach($row['samples']??[] as $sample){
        $receipt=$sample['observed']??null;$stamp=$sample['market_at']??null;
        if(!is_int($receipt)||!is_int($stamp)||$receipt>$until||$receipt<$stamp
            ||($sample['session']??null)!==$day||gmdate('Y-m-d',$stamp)!==$day
            ||!is_numeric($sample['price']??null)||($price=(float)$sample['price'])<=0||!is_finite($price))continue;
        $samples[$receipt]=['at'=>$stamp,'seen'=>$receipt,'price'=>$price]
            +\Mosa2\ArchivePrice\convert($rates,$price,$stamp);
    }
    ksort($samples);
    if($samples)$result['first']=reset($samples);
    foreach($opens as $open){
        $prior=null;
        foreach($samples as $snap){
            if($snap['seen']>=$open['at'])break;
            $prior=$snap;
        }
        // Never compare an opening quote with a later receipt or a stale reference.
        if(isset($prior['eur']) && $open['at']-$prior['at']<=2700){
            $open['sample']=$prior;
            $open['gap']=$open['price']/$prior['eur']-1;
            $open['lag']=$open['at']-$prior['at'];
        }
        $result['open'][]=$open;
    }
    return $result;
}

function addMorning(PDO $db,array $week,array &$result):void {
    $folder=dirname(__DIR__,2).'/private/mosa2-collector/periodic/state/';
    $index=array_flip(array_column($result['items'],'isin'));
    $series=[];
    foreach(array_slice($week['dates'],0,$week['through']+1) as $i=>$day){
        $path=$folder.'xhkg-day-'.$day.'.json';
        if(!is_file($path)||is_link($path))continue;
        $raw=file_get_contents($path,false,null,0,524289);
        if(!$raw||strlen($raw)>524288)continue;
        $entries=json_decode($raw,true,20);
        if(!is_array($entries))continue;
        foreach(array_intersect_key($entries,$index) as $isin=>$row){
            if(is_array($row)&&preg_match('/^hkex:[1-9]\d{0,3}$/D',$row['symbol']??''))$series[$isin][$i]=$row;
        }
    }
    if(!$series)return;
    require_once __DIR__.'/market_archive_price.php';
    $end=new DateTimeImmutable($week['end'],new DateTimeZone('UTC'));
    try{$rates=\Mosa2\ArchivePrice\fixings($db,$end);}catch(\Throwable){$rates=[];}
    try{$open=firstDomestic($db,array_keys($series),$week);}catch(\Throwable){$open=[];}
    foreach($series as $isin=>$days)foreach($days as $i=>$row){
        $day=$week['dates'][$i];
        $hk=morning($row,$day,$rates,$end->getTimestamp(),$open[$isin][$day]??[]);
        if($hk)$result['items'][$index[$isin]]['hk'][$i]=$hk;
    }
}

/** One batched lookup per scope. The pre-week price is never a Monday observation. */
function weekBases(PDO $db,array $assets,array $week):array {
    $prices=[];
    foreach([false,true] as $watch){
        $ids=array_column(array_filter($assets,static fn($a)=>($a['tracking']==='watch')===$watch),'isin');
        if(!$ids)continue;
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $prior=\Mosa2\ObservationRead\priorEuroSql(true,$watch);
        $query=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(1000) */ i.normalized_value,($prior) AS prior_price
            FROM m2_asset_identifiers i
            JOIN m2_market_current c ON c.asset_id=i.asset_id AND c.currency='EUR'
                AND c.quote_unit_key='EUR' AND c.quote_unit_version=1
            WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
                AND i.normalized_value IN ($marks)");
        $query->execute([$week['start'],$week['end'],...$ids]);
        foreach($query->fetchAll(PDO::FETCH_KEY_PAIR) as $isin=>$price){
            if($price!==null)$prices[$isin]=(float)$price;
        }
    }
    return $prices;
}

function read(PDO $db,string $now,int $back):array {
    $week=window(new DateTimeImmutable($now,new DateTimeZone('UTC')),$back);
    return ['as_of'=>$now.'Z']+readTransaction($db,static function()use($db,$week){
        $assets=registeredAssets($db);
        if(!$assets)return summarize($week,[],[],[]);
        $bases=weekBases($db,$assets,$week);
        foreach($assets as $k=>$asset)$assets[$k]['prior_close']=$bases[$asset['isin']]??null;
        $ids=array_column($assets,'isin');
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $query=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(1000) */ i.normalized_value isin,
            v.session_date,v.venue,v.pieces,v.basis,v.coverage,v.asset_id,v.observed_at,v.source_id
            FROM m2_asset_identifiers i JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id
            WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
              AND i.normalized_value IN ($marks) AND v.session_date BETWEEN ? AND ?
            ORDER BY v.session_date,v.venue,v.observed_at,v.source_id");
        $query->execute([...$ids,$week['dates'][0],$week['dates'][$week['through']]]);
        $volumes=$query->fetchAll(PDO::FETCH_ASSOC);
        $folder=dirname(__DIR__,2).'/private/mosa2-collector/periodic/state/market-evidence';
        $result=summarize($week,$assets,courseRows($db,$ids,$week['end'],$week['start']),$volumes,$folder);
        $result['model']=weekPositions($db,$result['items'],$week);
        try{addMorning($db,$week,$result);}catch(\Throwable){} // Independent of ranking and volumes.
        return $result;
    });
}
