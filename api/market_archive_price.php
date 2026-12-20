<?php
declare(strict_types=1);
namespace Mosa2\ArchivePrice;

use DateTimeImmutable as Date;
use DateTimeZone as Zone;
use PDO;
use Throwable;

// Read-only display reference. Never manufacture a market observation, a close, or a portfolio value.
function trade(array $doc,string $isin,Date $received,Date $now):?array {
    $data=$doc['evidence']??null;
    if(($doc['request']??null)!=='boerse_frankfurt_trade'||($doc['isin']??null)!==$isin
        || !\fixlabMosaFrankfurtSnapshotValid($data,$isin) || ($data['tradedInPercent']??null)!==false)return null;
    $raw=$data['lastPrice'];
    $price=(float)$raw;
    $stamp=$data['timestampLastPrice'];
    if(!is_finite($price)||$price<=0||$received>$now
        ||!preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/D',$stamp))return null;
    try{$at=new Date($stamp);}catch(Throwable){return null;}
    if(Date::getLastErrors()!==false||$at>$received||$at<$now->modify('-7 days'))return null;
    return ['price'=>$price,'currency'=>'EUR','mic'=>'XFRA',
        'market_at'=>$at->setTimezone(new Zone('UTC'))->format('Y-m-d\TH:i:s.u\Z')];
}

// At most one verified file per instrument. Fetch only if an actual coverage gap is present.
// A previous observation without Current is an integrity issue, never a new registration.
function gaps(PDO $db,string $folder,Date $now):array {
    $sql="SELECT /*+ MAX_EXECUTION_TIME(400) */ i.normalized_value isin,a.display_name name,
      EXISTS(SELECT 1 FROM m2_market_observations o WHERE o.asset_id=a.entity_id) AS had_quote,
      f.observed_at,d.storage_key,LOWER(HEX(d.sha256)) sha
      FROM m2_asset_identifiers i
      JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
      JOIN m2_entities e ON e.id=i.asset_id AND e.entity_type='asset' AND e.status='active'
      LEFT JOIN m2_market_current c ON c.asset_id=a.entity_id
      LEFT JOIN m2_provider_fetches f ON f.id=(
        SELECT pf.id FROM m2_provider_fetches pf JOIN m2_sources s ON s.id=pf.source_id
        WHERE pf.asset_id=a.entity_id AND s.source_key='provider:boerse_frankfurt_api' AND s.enabled=1
          AND pf.parser_key='market_response_boerse_frankfurt_trade' AND pf.http_status BETWEEN 200 AND 299
          AND pf.file_id IS NOT NULL AND pf.observed_at BETWEEN ? AND ?
        ORDER BY pf.observed_at DESC,pf.id DESC LIMIT 1)
      LEFT JOIN m2_files d ON d.id=f.file_id AND d.entity_id=a.entity_id AND d.source_id=f.source_id
        AND d.storage_backend='dogado_private_market_ndjson_gzip_v1' AND d.byte_size BETWEEN 1 AND 65536
      WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6)) AND c.observation_id IS NULL
      ORDER BY a.display_name,i.normalized_value LIMIT 50";
    $utc=new Zone('UTC');
    $now=$now->setTimezone($utc);
    $q=$db->prepare($sql);
    $q->execute([$now->modify('-7 days')->format('Y-m-d H:i:s.u'),$now->format('Y-m-d H:i:s.u')]);
    $out=[];
    foreach($q->fetchAll(PDO::FETCH_ASSOC) as $row){
        $isin=$row['isin'];
        $first=(int)$row['had_quote']===0;
        $ref=null;
        if($first && isset($row['storage_key'],$row['sha'],$row['observed_at'])){
            try{
                require_once __DIR__.'/market_source_engine.php';
                require_once __DIR__.'/market_day_volume.php';
                $doc=json_decode(\Mosa2\DayVolume\readVolumeArchive($folder,$row),true,32,JSON_THROW_ON_ERROR);
                $ref=trade($doc,$isin,new Date($row['observed_at'],$utc),$now);
            }catch(Throwable){} // An unreadable archive cannot suppress the diagnostic.
        }
        $out[$isin]=['name'=>$row['name'],'first'=>$first,'reference'=>$ref];
    }
    return $out;
}
// Separate native-currency reference. Never changes items, EUR analytics or the volume feed.
// Rates are HKD per EUR. A historical sample may only use a fixing already available then.
function fixings(PDO $db,Date $end):array {
    $q=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(400) */ x.market_at,x.rate FROM m2_market_fx_rates x
        JOIN m2_sources s ON s.id=x.source_id WHERE s.source_key='ecb_euro_reference'
        AND x.base_currency='EUR' AND x.quote_currency='HKD' AND x.rate_type='reference'
        AND x.market_at BETWEEN ? AND ? ORDER BY x.market_at DESC LIMIT 20");
    $end=$end->setTimezone(new Zone('UTC'));
    $q->execute([$end->modify('-15 days')->format('Y-m-d H:i:s'),$end->format('Y-m-d H:i:s')]);
    return $q->fetchAll(PDO::FETCH_ASSOC);
}

function convert(array $rates,float $price,int $at):array {
    foreach($rates as $row){
        $fx=(float)$row['rate'];
        $stamp=strtotime($row['market_at'].' UTC');
        if(!$stamp || $stamp>$at || $stamp<$at-604800 || !is_finite($fx)||$fx<=0)continue;
        return ['fx'=>$fx,'fixing'=>substr($row['market_at'],0,10),'eur'=>$price/$fx];
    }
    return [];
}

function comparison(array $row,string $kind,array $point,array $rates,int $until):array {
    $day=$point['session'];
    $price=(float)$point['price'];
    $minute=$kind==='minute';
    $at=$minute?$point['market_at']:min($until,strtotime($day.' 23:59:59 UTC'));
    $result=convert($rates,$price,$at);
    $prev=$minute?($row['base']??$row['daily']??null):($point['previous']??null);
    if(is_numeric($prev['price']??null)&&($base=(float)$prev['price'])>0 && is_finite($base)
        && is_string($prev['session']??null)&&$prev['session']<$day&&$prev['session']>=gmdate('Y-m-d',$at-7*86400)){
        $result+=['base'=>$base,'base_day'=>$prev['session'],'change'=>$price/$base-1];
    }
    $last=$point['previous']??null;
    if($minute&&($last['session']??null)===$day&&($last['market_at']??0)===$at-60
        &&is_numeric($last['price']??null)&&(float)$last['price']>0)
        $result['trend']=$price<=>(float)$last['price'];
    return $result;
}

// Expose validated quarter hours only. Raw overlap buffers stay private.
function volumeProfiles(array $row,Date $now):array {
    $out=[];
    $local=$now->setTimezone(new Zone('Europe/Berlin'));
    $today=$local->format('Y-m-d');
    if(!is_array($row['profiles']??null))return [];
    foreach(array_slice($row['profiles'],0,2,true) as $day=>$data){
        if(!is_string($day)||!preg_match('/^\d{4}-\d\d-\d\d$/D',$day)
            ||$day>$today||$day<$local->modify('-7 days')->format('Y-m-d')
            ||!is_array($data)||!is_array($data['bins']??null)||!$data['bins'])continue;
        $last=$data['last']??null;
        if(!is_int($last)||$last>$now->getTimestamp()||gmdate('Y-m-d',$last)!==$day)continue;
        $date=$local->setTimestamp($last);
        $first=10+((int)$date->format('I'))*4;
        if($first!==($data['first']??null)||!is_int($data['count']??null)||$data['count']>330
            ||$data['count']<count($data['bins'])||!is_bool($data['closed']??null))continue;
        $sum=0;
        foreach($data['bins'] as $slot=>$qty){
            $i=(int)$slot-$first;
            if(!is_int($slot)||$i<0||$i>=26||($i>=10&&$i<14)||!is_int($qty)||$qty<0
                ||$slot*15>(int)$date->format('H')*60+(int)$date->format('i'))continue 2;
            $sum+=$qty;
        }
        if($sum!==($data['sum']??null)||$sum>9007199254740991)continue;
        $out[$day]=['bins'=>$data['bins'],'first'=>$first,'count'=>$data['count'],
            'sum'=>$sum,'closed'=>$data['closed'],'last'=>$last];
    }
    return $out?['today'=>$today,'days'=>$out]:[];
}

function attachHongKong(string $path,Date $now,array &$view,array $rates=[]):void {
    if(is_link($path)||!is_file($path))return;
    $raw=file_get_contents($path,false,null,0,524289);
    if($raw===false||strlen($raw)>524288)return;
    $map=json_decode($raw,true,12,JSON_THROW_ON_ERROR);
    if(!is_array($map))return;
    $hk=$now->setTimezone(new Zone('Asia/Hong_Kong'));
    $today=$hk->format('Y-m-d');
    foreach($view['registered'] as $i=>$entry){
        $row=$map[$entry['isin']]??null;
        if(!is_array($row)||!is_string($row['symbol']??null)||!preg_match('/^hkex:[1-9]\d{0,3}$/D',$row['symbol']))continue;
        $view['registered'][$i]['hk_listing']=true;
        $profiles=volumeProfiles($row,$now);
        if($profiles)$view['registered'][$i]['hk_profiles']=$profiles;
        foreach(['daily','minute'] as $kind){
            $point=$row[$kind]??null;
            if(!is_array($point)||!is_numeric($point['price']??null))continue;
            $price=(float)$point['price'];
            $day=$point['session']??null;
            $seen=$point['observed']??null;
            if(!is_finite($price)||$price<=0||!is_int($seen)||$seen>$now->getTimestamp()
                ||!is_string($day)||!preg_match('/^\d{4}-\d\d-\d\d$/D',$day)
                ||$day<$hk->modify('-7 days')->format('Y-m-d')||$day>$today)continue;
            $date=Date::createFromFormat('!Y-m-d',$day,$hk->getTimezone());
            if(!$date||$date->format('Y-m-d')!==$day||$date->format('N')>5)continue;
            $at=null;
            if($kind==='daily'){
                if($seen<$date->setTime(16,10)->getTimestamp())continue;
            }else{
                $at=$point['market_at']??null;
                if(!is_int($at)||$at>$seen||$day!==$today||$hk->setTimestamp($at)->format('Y-m-d')!==$day)continue;
            }
            $previous=$view['registered'][$i]['hong_kong']??null;
            if($previous && $previous['session']>=$day)continue;
            $pieces=$point['pieces']??null;
            $view['registered'][$i]['hong_kong']=[
                'mic'=>'XHKG','symbol'=>substr($row['symbol'],5),'currency'=>'HKD','kind'=>$kind,
                'price'=>$price,'session'=>$day,'received'=>$seen,'market_at'=>$at===null?null:gmdate('Y-m-d\TH:i:s\Z',$at),
                'age'=>$at===null?null:intdiv($now->getTimestamp()-$at,60),
                'pieces'=>is_int($pieces)&&$pieces>=0?$pieces:null
            ]+comparison($row,$kind,$point,$rates,$now->getTimestamp());
        }
    }
}
function attach(PDO $db,string $folder,Date $now,array &$view):void {
    try{$rates=fixings($db,$now);}catch(Throwable){$rates=[];}
    try{attachHongKong(dirname($folder).'/xhkg-latest.json',$now,$view,$rates);}catch(Throwable){}
    try{
        require_once __DIR__.'/market_clock.php';
        \Mosa2\MarketClock\attach($db,dirname($folder),$now,$view);
    }catch(Throwable){} // The estimate cannot suppress any actual prices.
    $published=array_fill_keys(array_column($view['items'],'isin'),true);
    if(!array_diff(array_column($view['registered'],'isin'),array_keys($published)))return;
    $missing=\Mosa2\ObservationRead\readTransaction($db,static fn()=>gaps($db,$folder,$now));
    foreach($view['registered'] as $i=>$entry){
        $isin=$entry['isin'];
        if(!isset($published[$isin]) && isset($missing[$isin]['reference']))
            $view['registered'][$i]['archive_price']=$missing[$isin]['reference'];
    }
}
