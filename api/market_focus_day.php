<?php
declare(strict_types=1);

namespace Mosa2\FocusDay;

use PDO;
use function Mosa2\ObservationRead\{checked,latest,portfolioDay,readTransaction,registeredAssets,sourceDetails};
use const Mosa2\ObservationRead\FIELDS;

require_once __DIR__.'/observations_read.php';
require_once __DIR__.'/current_read.php';

/** Same daily valuation as the registered reader. Never send individual positions to the lab. */
function summary(PDO $db,array $holdings,array $published,array $items,string $now): array {
    $day=portfolioDay($db,$holdings,$published,$items,$now);
    return ['total'=>$day['total'],'covered'=>$day['covered'],'return'=>$day['return']];
}

function read(PDO $db,int $stale,string $now): array {
    checked($stale>=60 && $stale<=86400);
    return readTransaction($db,static function()use($db,$stale,$now){
        $holdings=array_filter(registeredAssets($db),static fn($asset)=>$asset['tracking']!=='watch');
        $wanted=array_flip(array_column($holdings,'isin'));
        $published=\Mosa2\CurrentRead\published($db,$now,$stale);
        $facts=$db->prepare('SELECT /*+ MAX_EXECUTION_TIME(1000) */ id,'.implode(',',FIELDS).',observation_format_version,HEX(dedupe_key) AS dedupe_hex
            FROM m2_market_observations WHERE asset_id=? AND source_id=? AND route_id=? ORDER BY market_at DESC,id DESC LIMIT 101');
        $items=[];
        foreach($published as $entry){
            $r=$entry['route'];
            if(!isset($wanted[$r['isin']]))continue;
            // Keep the registered reader's validation, tie rule and one-cycle Current fallback.
            $facts->execute([$r['asset_id'],$r['source_id'],$r['route_id']]);
            $observation=latest($facts->fetchAll(PDO::FETCH_ASSOC),$r,$r['isin'],$now,$stale);
            $current=$entry['item']+['isin'=>$r['isin']]+sourceDetails($r['source_key']);
            $items[]=($observation['market_at']??'')>=($current['market_at']??'')?$observation:$current;
        }
        return summary($db,$holdings,$published,$items,$now);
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
        echo json_encode(read($db,$config['stale_seconds'],$now),JSON_THROW_ON_ERROR);
    }catch(\Throwable){
        http_response_code(503);
        echo '{"status":"error"}';
    }
}
