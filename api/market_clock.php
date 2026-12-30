<?php
declare(strict_types=1);
namespace Mosa2\MarketClock;
use DateTimeImmutable as Date;
use DateTimeZone as Zone;
use PDO;

// Calendar exceptions checked against ls-tc.de/de/handelszeiten, Tradegate BSX
// Handelskalender 2026/27 and HKEX SEHK CT 075/2025 + CT 077/2026.
// Indicative receipt windows only: never a trading permission or a price source.
const DE_OFF=['2026-01-01','2026-04-03','2026-04-06','2026-05-01','2026-12-24','2026-12-25',
 '2026-12-26','2026-12-27','2026-12-31','2027-01-01','2027-01-02','2027-01-03',
 '2027-03-26','2027-03-27','2027-03-28','2027-03-29','2027-05-01',
 '2027-12-24','2027-12-25','2027-12-26','2027-12-31'];
const HK_OFF=['2026-01-01','2026-02-17','2026-02-18','2026-02-19','2026-04-03','2026-04-06',
 '2026-04-07','2026-05-01','2026-05-25','2026-06-19','2026-07-01','2026-10-01','2026-10-19',
 '2026-12-25','2027-01-01','2027-02-08','2027-02-09','2027-03-26','2027-03-29','2027-04-05',
 '2027-05-13','2027-06-09','2027-07-01','2027-09-16','2027-10-01','2027-10-08','2027-12-27'];
const HK_HALF=['2026-02-16','2026-12-24','2026-12-31','2027-02-05','2027-12-24','2027-12-31'];

/** Berlin trading date. Null denotes a weekday outside the verified calendar. */
function germanSession(string $day):?bool {
    if((int)(new Date($day,new Zone('Europe/Berlin')))->format('N')>5)return false;
    if($day<'2025-12-01'||$day>='2028-01-01')return null;
    return !in_array($day,DE_OFF,true)
        && !in_array($day,['2025-12-24','2025-12-25','2025-12-26','2025-12-31'],true);
}

// Tradegate BSX Handelskalender 2026/27. Official venue times are independent
// of the estimated first quote and the longer, multi-venue receipt window.
const YEAR_END='12-30';
const TRADEGATE_EARLY=['2026-05-14','2026-05-25','2027-05-06','2027-05-17'];

function tradegateNotice(Date $now):?array {
    $local=$now->setTimezone(new Zone('Europe/Berlin'));
    $today=$local->setTime(0,0);
    $day=$today->format('Y-m-d');
    if($day<'2026-01-01'||$day>'2027-12-31')return null;

    // Include a shortened session from midnight, then keep the notice through
    // adjacent holidays and weekends until the next confirmed regular opening.
    $special=substr($day,5)===YEAR_END||in_array($day,TRADEGATE_EARLY,true);
    if(!$special&&germanSession($day)&&$local>=$today->setTime(7,30))return null;
    $last=$special?$today:$today->modify('-1 day');
    $holiday=$today->format('N')<=5&&germanSession($day)===false;
    for($i=0;$i<10;$i++){
        $key=$last->format('Y-m-d');
        if(germanSession($key))break;
        if($last->format('N')<=5)$holiday=true;
        $last=$last->modify('-1 day');
    }
    $yearEnd=substr($key,5)===YEAR_END;
    $early=$yearEnd||in_array($key,TRADEGATE_EARLY,true);
    if(!$early&&!$holiday)return null;

    $next=$last;
    for($i=0;$i<10;$i++){
        $next=$next->modify('+1 day');
        $session=germanSession($next->format('Y-m-d'));
        if($session!==false)break;
    }
    $open=$session===true?$next->setTime(7,30):null;
    return ['kind'=>$yearEnd?'year_end':($early?'short':'holiday'),
            'close'=>$early?$last->setTime($yearEnd?14:20,0)->getTimestamp():null,
            'open'=>$open?->getTimestamp(),
            'until'=>($open??$today->modify('+1 day'))->getTimestamp()];
}

/** Shared by the instrument chart and the opening study. US holidays are checked in MosaIndicators. */
function openingTimes(string $day):array {
    $berlin=new Zone('Europe/Berlin');
    return [new Date($day.' 09:00:00',$berlin),
        (new Date($day.' 09:30:00',new Zone('America/New_York')))->setTimezone($berlin)];
}

function median(array $values,int $fallback):int {
    if(!$values)return $fallback;
    sort($values,SORT_NUMERIC);
    $i=intdiv(count($values),2);
    return intdiv($values[$i]+$values[count($values)-1-$i],2);
}

// The first observed quote often precedes the published trading hours.
// Only completed days, bounded time to receipt, and like weekdays/weekends.
function openings(PDO $db,Date $now):array {
    $berlin=new Zone('Europe/Berlin');
    $utc=new Zone('UTC');
    $midnight=$now->setTimezone($berlin)->setTime(0,0);
    $args=[];$ranges=[];
    for($i=1;$i<=14;$i++){
        $d=$midnight->modify("-$i days");
        $hour=match($d->format('N')){'6'=>9,'7'=>16,default=>6};
        $start=$d->setTime($hour,0)->setTimezone($utc);
        $ranges[]='(o.market_at>=? AND o.market_at<?)';
        $args[]=$start->format('Y-m-d H:i:s');
        $args[]=$start->modify('+3 hours')->format('Y-m-d H:i:s');
    }
    $q=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(220) */ i.normalized_value isin,
        DATE(o.market_at) session_day,MIN(o.observed_at) first_seen,
        MAX(s.source_key='provider:lang_schwarz') weekend_source
        FROM m2_asset_identifiers i JOIN m2_market_observations o ON o.asset_id=i.asset_id
        JOIN m2_sources s ON s.id=o.source_id AND s.source_type='market_data'
        JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
          AND s.source_key IN ('provider:tradegate_bsx','provider:tradegate_bsx_mid','provider:lang_schwarz',
          'provider:boerse_frankfurt_api','provider:gettex_mund_delayed','provider:mifir_xetr_trade_eur',
          'provider:mifir_xfra_trade_eur','provider:mifir_xetr_quote_eur','provider:mifir_xfra_quote_eur')
          AND o.observation_format_version=2 AND o.price>0 AND o.currency='EUR' AND o.quote_unit_key='EUR'
          AND o.observed_at BETWEEN o.market_at AND TIMESTAMPADD(MINUTE,30,o.market_at)
          AND (".implode(' OR ',$ranges).")
        GROUP BY i.normalized_value,DATE(o.market_at)");
    $q->execute($args);
    $out=[];
    foreach($q as $r){
        $local=(new Date($r['first_seen'],$utc))->setTimezone($berlin);
        $type=(int)$local->format('N')>=6?(int)$local->format('N'):0;
        $m=(int)$local->format('G')*60+(int)$local->format('i');
        $id=$r['isin'];
        if($r['weekend_source'])$out[$id]['ls']=true;
        if(!in_array($r['session_day'],DE_OFF,true))$out[$id][$type][]=$m;
    }
    return $out;
}

function hkHistory(string $folder,Date $now):array {
    $out=[];$zone=new Zone('Asia/Hong_Kong');
    for($i=1;$i<=10;$i++){
        $date=$now->setTimezone($zone)->modify("-$i days");
        if($date->format('N')>5)continue;
        $day=$date->format('Y-m-d');
        $file=$folder.'/xhkg-day-'.$day.'.json';
        if(!is_file($file)||is_link($file))continue;
        $raw=file_get_contents($file,false,null,0,524289);
        if(!$raw||strlen($raw)>524288)continue;
        $rows=json_decode($raw,true,20);
        if(!is_array($rows))continue;
        $open=$date->setTime(9,30)->getTimestamp();
        foreach($rows as $id=>$row){
            $samples=$row['samples']??[];
            if(!is_array($samples)||!$samples)continue;
            $first=null;
            foreach($samples as $sample){
                $seen=$sample['observed']??null;
                $at=$sample['market_at']??null;
                if(($sample['session']??null)!==$day||!is_int($seen)||!is_int($at)
                    ||$at<$open||$seen<$at||$seen>$open+3600||$seen-$at>1800
                    ||!is_numeric($sample['price']??null)||!is_finite((float)$sample['price'])||(float)$sample['price']<=0)continue;
                $first=min($seen,$first??$seen);
            }
            if($first!==null)$out[$id][]=intdiv($first-$open,60);
        }
    }
    return $out;
}

function nextWindow(Date $now,array $history,bool $hk):array {
    $midnight=$now->setTimezone(new Zone($hk?'Asia/Hong_Kong':'Europe/Berlin'))->setTime(0,0);
    for($i=0;$i<=10;$i++){
        $d=$midnight->modify("+$i days");
        $day=$d->format('Y-m-d');
        $n=(int)$d->format('N');
        if(in_array($day,$hk?HK_OFF:DE_OFF,true))continue;
        if($hk){
            if($n>5)continue;
            $half=in_array($day,HK_HALF,true);
            $lag=median($history,17);
            $start=$d->setTime(9,30);
            $end=$d->setTime($half?12:16,25);
            $afternoon=$now>=$d->setTime(12,25);
            if($afternoon&&!$half)$start=$d->setTime(13,0);
            elseif(!$afternoon)$end=$d->setTime(12,25);
            $samples=$history;
            $from=$start->modify("+$lag minutes");
        }else{
            if($n>5&&empty($history['ls'])&&empty($history[$n]))continue;
            $samples=$history[$n>5?$n:0]??[];
            $typical=match($n){6=>575,7=>995,default=>430};
            $minute=median($samples,$typical);
            $from=$d->setTime(intdiv($minute,60),$minute%60);
            $end=$d->setTime(match($n){6=>13,7=>19,default=>substr($day,5)===YEAR_END?14:23},0);
            $start=$d->setTime(match($n){6=>9,7=>16,default=>6},0);
        }
        if($now>=$end)continue;
        return ['day'=>$day,'start'=>$start->getTimestamp(),'expected'=>$from->getTimestamp(),
            'end'=>$end->getTimestamp(),'samples'=>count($samples)];
    }
    return [];
}

function attach(PDO $db,string $folder,Date $now,array &$view):void {
    $notice=tradegateNotice($now);
    if($notice!==null)$view['tradegate_notice']=$notice;
    try{$history=openings($db,$now);}catch(\Throwable){$history=[];}
    try{$early=hkHistory($folder,$now);}catch(\Throwable){$early=[];}
    foreach($view['registered'] as $i=>$entry){
        $isin=$entry['isin'];
        $plan=['de'=>nextWindow($now,$history[$isin]??[],false)];
        if(isset($entry['hong_kong'])||!empty($entry['hk_listing']))
            $plan['hk']=nextWindow($now,$early[$isin]??[],true);
        $view['registered'][$i]['quote_windows']=$plan;
    }
}
