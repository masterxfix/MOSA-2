<?php
declare(strict_types=1);

namespace Mosa2\FocusVolume;

use PDO;
use function Mosa2\ObservationRead\{checked,courseRows,readTransaction,registeredAssets};
use function Mosa2\MarketRead\timestamp;

require_once __DIR__.'/observations_read.php';
require_once __DIR__.'/current_read.php';
require_once __DIR__.'/market_volume_batch.php';

// Only the data needed by comparisonIssue, validRating and ringDistribution.
// In particular, no pressure or individual execution records leave this reader.
function ringData(array $assets,array $batch): array {
    checked(($batch['status']??null)==='ok' && $batch['errors']===0);
    $group=$batch['group'];
    checked(empty($group['error']) && $group['total']===count($assets) && count($group['levels'])===count($assets));
    $members=$items=[];
    foreach ($assets as $asset) {
        $id=$asset['isin'];
        checked($asset['tracking']!=='watch' && isset($group['levels'][$id]));
        $members[]=array_intersect_key($asset,array_flip(['isin','name','asset_class','has_session_volume']));
        if (!$asset['has_session_volume']) continue;
        $item=$batch['items'][$id];
        checked(empty($item['error']) && array_key_exists('rating',$item));
        $items[$id]=array_intersect_key($item,array_flip(['pieces','intradayPieces','coveredPieces','closedMarkets','excluded','delayed']));
        $items[$id]['rating']=$item['rating']===null?null:array_intersect_key($item['rating'],
            array_flip(['days','until','level','percent','exactPercent','historyTotal','current','venues']));
    }
    return ['members'=>$members,'group'=>$group,'items'=>$items,'status'=>'ok','errors'=>0];
}

// The ring only uses the 5 min impulse. An eligible quote is <8 min old
// and its reference is 3–7 min earlier. Never read a full day's chart here.
function trends(PDO $db,array $members,string $now,int $stale): array {
    $wanted=array_fill_keys(array_column($members,'isin'),true);
    $quotes=$ids=$ends=[];
    foreach (\Mosa2\CurrentRead\published($db,$now,$stale) as $entry) {
        $route=$entry['route'];
        $id=$route['isin'];
        if (!isset($wanted[$id])) continue;
        $q=$entry['item'];
        if (($q['currency']??null)!=='EUR' || ($q['unit']??null)!=='EUR') continue;
        $quotes[$id]=['market_at'=>str_replace(' ','T',$q['market_at']),'price'=>$q['price'],'status'=>$q['status'],'history'=>[]];
        $ends[$id]=timestamp(rtrim($q['market_at'],'Z'))->getTimestamp();
        if ($q['status']!=='stale' && timestamp($now)->getTimestamp()-$ends[$id]<480) $ids[$id]=$route['asset_id'];
    }
    $from=timestamp($now)->modify('-15 minutes')->format('Y-m-d H:i:s.u');
    foreach (courseRows($db,array_keys($ids),$now,$from,[],$ids) as $row) {
        $id=$row['isin'];
        $t=timestamp($row['market_at'])->getTimestamp();
        if (abs($ends[$id]-300-$t)<=120) $quotes[$id]['history'][]=[$t,(float)$row['price']];
    }
    return $quotes;
}

function read(PDO $db,string $folder,string $now,int $stale): array {
    checked($stale>=60 && $stale<=86400);
    return readTransaction($db,static function()use($db,$folder,$now,$stale){
        $assets=array_values(array_filter(registeredAssets($db),static fn($asset)=>$asset['tracking']!=='watch'));
        $batch=\Mosa2\DayVolume\registeredRatings($db,$folder,timestamp($now),$assets,'',true);
        $ring=ringData($assets,$batch);
        return $ring+['as_of'=>timestamp($now)->getTimestamp(),'trends'=>trends($db,$assets,$now,$stale)];
    });
}

if(realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__){
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    if(($_SERVER['REQUEST_METHOD']??'')!=='GET'){
        http_response_code(405);
        header('Allow: GET');
        exit;
    }
    if(!\Mosa2\MarketFocus\canShowHoldings()){
        http_response_code(403);
        exit;
    }
    try{
        $path=dirname(__DIR__,2).'/mosa2-market-read-private/access.php';
        checked(is_file($path) && !is_link($path) && (fileperms($path)&0077)===0);
        $config=require $path;
        $db=new PDO($config['dsn'],$config['user'],$config['password'],[
            PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false,
            PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,PDO::ATTR_TIMEOUT=>2]);
        unset($config['password']);
        $now=(new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');
        $folder=dirname(__DIR__,2).'/private/mosa2-collector/periodic/state/market-evidence';
        echo json_encode(read($db,$folder,$now,$config['stale_seconds']),JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
    }catch(\Throwable){
        http_response_code(503);
        echo '{"status":"error"}';
    }
}
