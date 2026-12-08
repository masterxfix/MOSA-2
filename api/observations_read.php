<?php
declare(strict_types=1);
namespace Mosa2\ObservationRead;
use PDO;
use RuntimeException;
use function Mosa2\MarketRead\{present,timestamp};
require_once __DIR__.'/read_model.php';

require_once __DIR__.'/qualified_scope.php';
/** Bounded candidate set. The 101st row is a completeness sentinel, not displayed. */
function latest(array $rows,array $route,string $isin,string $now,int $stale,bool $withHistory=false): array {
    checked(count($rows)<=101);
    $base=['name'=>$route['display_name'],'isin'=>$isin,'source'=>$route['source_name'],]+sourceDetails($route['source_key']);
    $facts=[];
    foreach(array_slice($rows,0,100) as $raw){
        $r=strings($raw);
        if($r['observation_format_version']===null)continue;
        $r['dedupe_key']=$r['dedupe_hex'];$facts[]=$r;
    }
    $selection=\Mosa2\QuoteSelection\select($facts,$route+['id'=>$route['route_id']],$now);
    $r=$selection['fact'];
    if(count($rows)===101){
        // The sentinel must be strictly older; never hide an unexamined tie.
        checked($r!==null&&$rows[100]['market_at']<$r['market_at']);
    }
    if($r===null)return $base+['status'=>'missing'];
    $item=present($r+['display_name'=>$base['name'],'source_name'=>$route['source_name'],'venue'=>$base['venue'],'valid_binding'=>'1'],$now,$stale);
    if($withHistory && $r['price']!==null){
        // Reuse the bounded facts already validated by select(), on the winning route.
        $berlin=new \DateTimeZone('Europe/Berlin');
        $start=timestamp($r['market_at'])->setTimezone($berlin)->setTime(0,0)
            ->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.u');
        $byTime=[];
        foreach($facts as $fact){
            $time=$fact['market_at'];
            if($time<$start || (isset($byTime[$time]) && $byTime[$time]['observed_at']>=$fact['observed_at']))continue;
            $byTime[$time]=$fact;
        }
        ksort($byTime,SORT_STRING);
        $item['history']=[];
        foreach($byTime as $time=>$fact){
            if($fact['price']!==null)$item['history'][]=[timestamp($time)->getTimestamp(),$fact['price']];
        }
    }
    return $base+$item+['observation_id'=>$r['id'],'age_seconds'=>\Mosa2\QuoteSelection\age($r,$now)];
}

function registeredAssets(PDO $p): array {
    return $p->query("SELECT /*+ MAX_EXECUTION_TIME(1500) */ i.normalized_value AS isin, a.display_name AS name, a.asset_class,"
        .TRACKING_SQL." AS tracking
        FROM m2_asset_identifiers i
        JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
        JOIN m2_entities e ON e.id=a.entity_id AND e.entity_type='asset' AND e.status='active'
        WHERE i.identifier_type='isin' AND i.scope_key='' AND i.is_primary=1
          AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6)) AND i.valid_to IS NULL
        ORDER BY a.display_name,i.normalized_value")->fetchAll(PDO::FETCH_ASSOC);
}

function read(PDO $p,array $config,string $now,bool $preferCurrent=false,bool $includeRegistry=false): array {
    $stale=$config['stale_seconds']??null;checked(is_int($stale)&&$stale>=60&&$stale<=86400);timestamp($now);
    require_once __DIR__.'/current_read.php';
    $result=readTransaction($p,static function()use($p,$now,$stale,$preferCurrent,$includeRegistry){
        $published=\Mosa2\CurrentRead\published($p,$now,$stale);
        $facts=$p->prepare('SELECT /*+ MAX_EXECUTION_TIME(1500) */ id,'.implode(',',FIELDS).',observation_format_version,HEX(dedupe_key) AS dedupe_hex
            FROM m2_market_observations WHERE asset_id=? AND source_id=? AND route_id=? ORDER BY market_at DESC,id DESC LIMIT 101');
        $items=[];
        foreach($published as $entry){
            $r=$entry['route'];$facts->execute([$r['asset_id'],$r['source_id'],$r['route_id']]);
            $observation=latest($facts->fetchAll(PDO::FETCH_ASSOC),$r,$r['isin'],$now,$stale,$includeRegistry);
            if(!$preferCurrent){$items[]=$observation;continue;}
            $current=$entry['item']+['isin'=>$r['isin']]+sourceDetails($r['source_key']);
            $items[]=($observation['market_at']??'')>=($current['market_at']??'')?$observation:$current;
        }
        $result=['items'=>$items];
        if($includeRegistry)$result['registered']=registeredAssets($p);
        return $result;
    });
    return ['status'=>'ok','as_of'=>$now.'Z','stale_seconds'=>$stale]+$result;
}
