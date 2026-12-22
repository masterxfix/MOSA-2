<?php
declare(strict_types=1);
require_once __DIR__.'/../api/observations_read.php';

use function Mosa2\ObservationRead\portfolioDay;

$db=new PDO('sqlite::memory:',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
$db->exec("CREATE TABLE m2_assets (entity_id INTEGER PRIMARY KEY);
    CREATE TABLE m2_events (id INTEGER PRIMARY KEY,entity_id INTEGER,event_type TEXT,occurred_at TEXT,metadata_json TEXT);
    CREATE TABLE m2_sources (id INTEGER PRIMARY KEY,enabled INTEGER,source_type TEXT);
    INSERT INTO m2_sources VALUES(1,1,'market_data');
    CREATE TABLE m2_asset_source_routes (id INTEGER PRIMARY KEY,asset_id INTEGER,source_id INTEGER,route_type TEXT,
        quote_unit_key TEXT,quote_unit_version INTEGER);
    INSERT INTO m2_asset_source_routes VALUES(1,1,1,'quote','EUR',1),(2,2,1,'quote','EUR',1),(3,3,1,'quote','EUR',1);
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
// Same asset, different route and source on the preceding day. Input order is
// deliberately different from market order, including irrelevant later quotes.
$db->exec("INSERT INTO m2_sources VALUES(2,1,'market_data'),(3,0,'market_data');
    INSERT INTO m2_asset_source_routes VALUES(12,1,2,'quote','EUR',1),(13,1,3,'quote','EUR',1),
        (14,1,2,'quote','USD',1),(15,1,2,'quote','EUR',2);
    DELETE FROM m2_market_observations WHERE asset_id=1 AND market_at='2026-12-09 15:00:00.000000'");
$add=$db->prepare("INSERT INTO m2_market_observations(asset_id,source_id,route_id,market_at,observed_at,price,
    observation_format_version,quote_unit_key,quote_unit_version,currency) VALUES(1,?,?,?,?,?,?,?,?,?)");
foreach ([
    [2,12,'22:59:59',105,2,'EUR',1],
    [2,12,'17:00:00',85,2,'EUR',1],
    [2,12,'22:59:59',999,1,'EUR',1], // legacy
    [2,14,'22:59:59',999,2,'USD',1],
    [2,15,'22:59:59',999,2,'EUR',2],
    [3,13,'22:59:59',999,2,'EUR',1], // disabled provider
    [2,2,'22:59:59',999,2,'EUR',1], // wrong binding
    [2,12,'23:00:00',999,2,'EUR',1], // Berlin midnight belongs to the next day
] as [$source,$route,$time,$value,$format,$unit,$version]){
    $at="2026-12-09 $time.000000";
    $add->execute([$source,$route,$at,$at,$value,$format,$unit,$version,$unit]);
}
$add->execute([2,12,$prior,'2026-12-12 00:00:00.000000',999,2,'EUR',1,'EUR']);
$mixed=portfolioDay($db,$registered,$published,$items,$now,true,true);
$live=portfolioDay($db,$registered,$published,$items,$now);
if(abs(($mixed['days']->{'2026-12-09'}??-1)-0.045)>1e-10 || $mixed['day_coverage']->{'2026-12-09'}!==2
    || abs($mixed['return']-(1070/1045-1))>1e-10 || $mixed['return']!==$live['return']
    || abs($mixed['points'][0][1]/100-$live['return'])>1e-10){
    throw new RuntimeException('Last eligible EUR price across routes must drive history and the opening base');
}
$switched=$published;
$switched[0]['route']['source_id']='2';
$switched[0]['route']['route_id']='12';
$foreign=$items;
$foreign[0]['unit']=$foreign[0]['currency']='USD';
$after=portfolioDay($db,$registered,$switched,$foreign,$now,false,true);
if((array)$after['days']!==(array)$mixed['days'] || $after['return']!==null)
    throw new RuntimeException('Non-EUR live quotes must not erase completed EUR days or enter today');
$db->exec("DELETE FROM m2_market_observations WHERE asset_id=1 AND route_id=12 AND price=105");
$earlier=portfolioDay($db,$registered,$published,$items,$now,false,true);
if(abs($earlier['days']->{'2026-12-09'}+0.135)>1e-10)throw new RuntimeException('Use earlier eligible quote');
$db->exec("DELETE FROM m2_market_observations WHERE asset_id=1 AND price=85");
$gap=portfolioDay($db,$registered,$published,$items,$now,false,true);
if(isset($gap['days']->{'2026-12-09'}) || $gap['day_coverage']->{'2026-12-09'}!==1)
    throw new RuntimeException('Incomplete coverage must not be presented as a depot return');
$price->execute([1,1,$prior,$prior,100]);
echo "PASS historical source switch, EUR and binding checks, Berlin midnight and partial coverage\n";
$event->execute([2,'position_total_invested',$now,'{}']);
$partial=portfolioDay($db,$registered,$published,$items,$now,true);
if($partial['covered']!==1 || $partial['total']!==2 || $partial['return']!==null || $partial['points']!==[]){
    throw new RuntimeException('An incomplete position must not fall back to an older event');
}
$first=$partial['positions']->{'test-1'};
if(count((array)$partial['positions'])!==2 || $first['weight']!==1.0
    || $partial['positions']->{'test-2'}!==['daily_return'=>null,'contribution'=>null,'weight'=>null]
    || abs($first['contribution']-0.1)>1e-10 || abs($first['daily_return']-0.1)>1e-10){
    throw new RuntimeException('The sole covered holding must retain its daily contribution at full weight');
}
echo "PASS weighted positions, historical cutoff, tied updates, watchlist, coverage and chart\n";

require_once __DIR__.'/../api/market_focus_day.php';
$holdings=array_filter($registered,static fn($asset)=>$asset['tracking']!=='watch');
foreach([$now,$prior] as $at){
    $ref=portfolioDay($db,$registered,$published,$items,$at);
    $summary=\Mosa2\FocusDay\summary($db,$holdings,$published,$items,$at);
    if($summary!==['total'=>$ref['total'],'covered'=>$ref['covered'],'return'=>$ref['return']])
        throw new RuntimeException('Focus day must match the portfolio and omit individual positions');
}
echo "PASS isolated focus day, coverage and minimal response\n";

foreach($holdings as &$asset){
    $asset['name']='Position '.$asset['isin'];
    $asset['asset_class']='equity';
}
unset($asset);
unset($_SERVER['REMOTE_USER']);
if(isset(\Mosa2\FocusDay\summary($db,$holdings,$published,$items,$now,true)['positions']))
    throw new RuntimeException('An opt-in must not bypass authentication');
$_SERVER['HTTPS']='on';
$_SERVER['REMOTE_USER']='fixture';
$plain=\Mosa2\FocusDay\summary($db,$holdings,$published,$items,$now);
$both=\Mosa2\FocusDay\summary($db,$holdings,$published,$items,$now,true);
$reference=portfolioDay($db,$registered,$published,$items,$now);
if(isset($plain['positions']) || count($both['holdings'])!==2 || array_keys($both['holdings'][0])!==['isin','name','asset_class']
    || (array)$both['positions']!==(array)$reference['positions'] || $plain['covered']!==$both['covered']
    || $both['covered']!==1 || $both['return']!==null || !isset($both['positions']->{'test-1'}['daily_eur'])
    || isset($both['positions']->{'test-3'}) || isset($both['watch_returns']) || isset($both['history_key']))
    throw new RuntimeException('Contributions must use the same snapshot with no watchlist, costs or chart data');
echo "PASS shared day and depot contributions, minimal opt-in, no watchlist and authenticated euros\n";
