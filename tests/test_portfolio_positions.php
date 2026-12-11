<?php
declare(strict_types=1);
require_once __DIR__.'/../api/observations_read.php';

use function Mosa2\ObservationRead\portfolioDay;

$db=new PDO('sqlite::memory:',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
$db->exec("CREATE TABLE m2_assets (entity_id INTEGER PRIMARY KEY);
    CREATE TABLE m2_events (id INTEGER PRIMARY KEY,entity_id INTEGER,event_type TEXT,occurred_at TEXT,metadata_json TEXT);
    CREATE TABLE m2_market_observations (id INTEGER PRIMARY KEY,asset_id INTEGER,source_id INTEGER,route_id INTEGER,
        market_at TEXT,observed_at TEXT,price INTEGER,observation_format_version INTEGER,
        quote_unit_key TEXT,quote_unit_version INTEGER,currency TEXT)");
$event=$db->prepare('INSERT INTO m2_events(entity_id,event_type,occurred_at,metadata_json) VALUES(?,?,?,?)');
$price=$db->prepare("INSERT INTO m2_market_observations(asset_id,source_id,route_id,market_at,observed_at,price,
    observation_format_version,quote_unit_key,quote_unit_version,currency) VALUES(?,1,?,?,?, ?,2,'EUR',1,'EUR')");
$now='2026-12-10 15:00:00.000000';
$prior='2026-12-09 15:00:00.000000';
$registered=$published=$items=[];
foreach([1=>[100,110,900],2=>[10,8,100],3=>[50,100,99999]] as $id=>[$old,$new,$capital]){
    $db->exec('INSERT INTO m2_assets VALUES('.$id.')');
    $isin='test-'.$id;
    $registered[]=['isin'=>$isin,'tracking'=>$id===3?'watch':'invested'];
    $published[]=['route'=>['asset_id'=>(string)$id,'source_id'=>'1','route_id'=>(string)$id,'isin'=>$isin]];
    $items[]=['isin'=>$isin,'unit'=>'EUR','unit_version'=>'1','currency'=>'EUR','price'=>$new,'market_at'=>$now.'Z'];
    foreach([['2026-12-08 15:00:00.000000',$old],[$prior,$old],[$now,$new]] as [$time,$value]){
        $price->execute([$id,$id,$time,$time,$value]);
    }
    // The later event id wins at the same timestamp. Future changes are excluded.
    foreach([['position_total_invested',1,$prior],['position_total_invested',$capital,$prior],
        ['position_average_purchase',$old,$prior],['position_average_purchase',999,'2027-01-01']] as [$type,$value,$time]){
        $event->execute([$id,$type,$time,json_encode(['currency'=>'EUR','value'=>$value])]);
    }
}
$result=portfolioDay($db,$registered,$published,$items,$now,true,true);
$changes=(array)$result['positions'];
if(array_keys($changes)!==['test-1','test-2']
    || abs($changes['test-1']['contribution']-0.09)>1e-10
    || abs($changes['test-2']['contribution']+0.02)>1e-10
    || abs(array_sum(array_column($changes,'contribution'))-$result['return'])>1e-10
    || abs($changes['test-2']['daily_return']+0.20)>1e-10){
    throw new RuntimeException('Each contribution must use the total prior depot value');
}
if((array)$result['watch_returns']!==['test-3'=>1.0] && (array)$result['watch_returns']!==['test-3'=>1]){
    throw new RuntimeException('Watch returns must use the previous price without portfolio weights');
}
if($result['covered']!==2 || $result['total']!==2 || abs($result['return']-0.07)>1e-10
    || count($result['points'])!==1 || abs($result['points'][0][1]-7.0)>1e-10
    || $result['days']->{'2026-12-09'}!==0.0){
    throw new RuntimeException('Weighted return, intraday or historical performance differs');
}
$event->execute([2,'position_total_invested',$now,'{}']);
$partial=portfolioDay($db,$registered,$published,$items,$now);
if($partial['covered']!==1 || $partial['total']!==2 || $partial['return']!==null){
    throw new RuntimeException('An incomplete position must not fall back to an older event');
}
if(count((array)$partial['positions'])!==2 || $partial['positions']->{'test-1'}['contribution']!==null
    || $partial['positions']->{'test-2'}!==['daily_return'=>null,'contribution'=>null]
    || abs($partial['positions']->{'test-1'}['daily_return']-0.1)>1e-10){
    throw new RuntimeException('Partial coverage must not substitute a smaller portfolio denominator');
}
echo "PASS weighted positions, historical cutoff, tied updates, watchlist, coverage and chart\n";
