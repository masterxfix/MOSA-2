<?php
declare(strict_types=1);
use function Mosa2\MarketWeek\{window,nyHours,summarize,attribution,weekPositions};
require_once __DIR__.'/../api/market_week.php';
function ensureUS(bool $ok,string $description):void {if(!$ok)throw new RuntimeException($description);}
$week=window(new DateTimeImmutable('2026-12-19T07:00Z'),0);
ensureUS(nyHours($week)[0]['time']==='15:30','December Berlin');
foreach(['2026-03-16','2026-10-26'] as $date)
    ensureUS(nyHours(window(new DateTimeImmutable($date.'T18:00Z'),0))[0]['time']==='14:30','US/EU DST gap');
$a=['isin'=>'US46222L1089','asset_class'=>'equity','tracking'=>'invested'];
$b=['isin'=>'DE0007030009','asset_class'=>'equity','tracking'=>'invested'];
$t=['isin'=>'XX0000000001','asset_class'=>'fund','tracking'=>'watch'];
$price=fn($stamp,$value,$provider='a')=>['isin'=>$a['isin'],'market_at'=>'2026-12-14 '.$stamp.'.000000',
    'price'=>$value,'origin'=>$provider];
$q=[$price('13:25:00',100),$price('14:27:00',98),$price('14:29:00',99,'b'),
    $price('14:30:00',125),$price('15:29:59',110),$price('15:30:00',140)];
$report=fn($p,$w=null)=>summarize($w??$week,[$a,$b,$t],$p,[])['items'];
$items=$report($q);
$pair=$items[0]['pairs'][0];
ensureUS($pair['lag']===[300,180,1] && abs($pair['before']+.02)<1e-10
    && abs($pair['after']-12/98)<1e-10,'Same origin and strictly earlier prices');
ensureUS($items[0]['reference']==='XNYS' && $items[1]['reference']==='XETR' && $items[2]['reference']===null,'M2 reference');
ensureUS($report($q,window(new DateTimeImmutable('2026-12-14T15:29:59Z'),0))[0]['pairs'][0]===null,'No future window');
ensureUS($report([$price('13:24:59',100),...array_slice($q,1)])[0]['pairs'][0]===null,'Lag greater than five minutes');
unset($q[1]);
ensureUS($report($q)[0]['pairs'][0]===null,'No provider stitching');
$items[0]['prior_close']=100;
$items[1]['prior_close']=50;
$items[0]['quotes'][0]=['first'=>110,'last'=>110,'count'=>1];
$items[1]['quotes'][0]=['first'=>50,'last'=>45,'count'=>2];
$items[0]['quotes'][1]=['first'=>110,'last'=>120,'count'=>2];
$items[1]['quotes'][1]=['first'=>45,'last'=>45,'count'=>2];
$db=new PDO('sqlite::memory:',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC]);
$db->exec("CREATE TABLE m2_assets (entity_id INTEGER PRIMARY KEY);
    INSERT INTO m2_assets VALUES(1),(2);
    CREATE TABLE m2_events (id INTEGER PRIMARY KEY,entity_id INTEGER,event_type TEXT,occurred_at TEXT,metadata_json TEXT);
    CREATE TABLE m2_asset_identifiers(normalized_value TEXT,asset_id INTEGER,identifier_type TEXT,is_primary INTEGER,scope_key TEXT,valid_to TEXT);
    INSERT INTO m2_asset_identifiers VALUES('US46222L1089',1,'isin',1,'',NULL),('DE0007030009',2,'isin',1,'',NULL);
    CREATE TABLE m2_market_current(asset_id INTEGER,currency TEXT,quote_unit_key TEXT,quote_unit_version INTEGER);
    INSERT INTO m2_market_current VALUES(1,'EUR','EUR',1),(2,'EUR','EUR',1)");
$add=$db->prepare('INSERT INTO m2_events(entity_id,event_type,occurred_at,metadata_json) VALUES(?,?,?,?)');
$event=static function($id,$type,$value,$date)use($add){
    $add->execute([$id,'position_'.$type,$date,json_encode(['currency'=>'EUR','value'=>$value])]);
};
foreach([1,2] as $id){
    $event($id,'average_purchase',10,$week['start']);
    $event($id,'total_invested',10*$id,$week['start']);
}
$event(1,'total_invested',20,'2026-12-14 23:00:00.000000');
$result=weekPositions($db,$items,$week);
ensureUS($result[0]['total']===2 && $result[0]['covered']===2 && abs($result[0]['weight']-.55)<1e-9 &&
    abs($result[0]['contribution']-.05)<1e-9 && abs($result[0]['result'])<1e-9,'Fixed holding model and cancellation');
ensureUS(abs($result[1]['initial']-2/3)<1e-9 && abs($result[1]['result']-.1)<1e-9,'Midnight rebasing, no lookahead');
ensureUS(!isset($result[2]['weight'])&&!isset($result[2]['result']),'Missing close');
$pieces=static function($id,$qty,$date)use($add){
    $add->execute([$id,'position_quantity',$date,json_encode(['unit'=>'pieces','value'=>$qty])]);
};
$pieces(1,'3.5','2026-12-15 09:00:00.000000');
$event(1,'total_invested',800,'2026-12-15 09:05:00.000000');
$known=weekPositions($db,$items,$week);
ensureUS(abs($known[0]['result'])<1e-9,'Do not use a later quantity on Monday');
ensureUS(abs($known[1]['initial']-350/450)<1e-9,'Actual fractional shares win over fees and cost updates');
$pieces(1,'0','2026-12-15 11:00:00.000000');
ensureUS(weekPositions($db,$items,$week)[1]['covered']===1,'An explicit zero never revives older holdings');
ensureUS(\Mosa2\MarketFocus\heldUnits(['position_quantity'=>['metadata_json'=>'invalid']])===null,'Reject corrupt quantities');
$db->exec("UPDATE m2_market_current SET currency='USD' WHERE asset_id=2");
$partial=weekPositions($db,$items,$week)[0];
ensureUS($partial['covered']===1 && $partial['total']===2 && $partial['weight']==1 &&
    abs($partial['result']-.1)<1e-10 && $partial['result']===$partial['contribution'],'Only EUR position gets full weight');
$items[0]['prior_close']=null;
ensureUS(!isset(weekPositions($db,$items,$week)[0]['result']),'Never substitute first Monday price for missing prior');
echo "PASS weekly US time bounds, DST, lag, calendar inputs, source, weight and snapshot coverage\n";

// December CET. UTC 08:00 = Berlin 09:00, UTC 14:30 = New York 09:30.
$sample=[
    $price('06:59:59',80), $price('07:29:59',90), $price('07:44:00',95), $price('07:54:59',99),
    $price('07:59:59',100), $price('08:00:00',102), $price('08:04:59',103),
    $price('08:05:00',999), $price('08:14:59',104), $price('08:29:59',105), $price('08:59:59',106),
    $price('09:00:00',110), $price('14:24:59',112), $price('14:29:59',110), $price('14:34:59',99)
];
$nowAt=static fn($time)=>window(new DateTimeImmutable("2026-12-14T".$time."Z"),0);
$readAt=static fn($time)=>$report($sample,$nowAt($time))[0]['starts'][0];
ensureUS(!$readAt('08:04:59')['de'],'wait for full five minutes');
foreach([5,15,30,60] as $idx=>$n){
    $time=gmdate('H:i:s',strtotime("2026-12-14T08:00:00Z")+60*$n);
    $series=$readAt($time);
    $pair=$series['de'][$n];
    ensureUS(count($series['de'])===$idx+1 && !$series['us'],'only completed windows');
    ensureUS($pair['base']==100 && abs($pair['after']-(.03+.01*$idx))<1e-10,'Opening and endpoint exclusion');
    ensureUS(abs($pair['before']-(100/[99,95,90,80][$idx]-1))<1e-10,'Symmetric window');
}
ensureUS(abs($readAt('14:35:00')['us'][5]['after']+.10)<1e-10,'New York own clock');
$only=$report([$price('07:54:00',80),$price('07:59:00',100),$price('08:01:00',200,'b')]);
ensureUS(!isset($only[0]['starts'][0]['de'][5]),'No mixed provider');
$gap=$report([$price('07:49:59',50),$price('07:55:00',100),$price('08:00:00',100)]);
$flat=$gap[0]['starts'][0]['de'][5];
ensureUS($flat['before']===null && $flat['after']==0 && $flat['lag']===[null,300,300],'Gaps and zero');
$christmas=nyHours(window(new DateTimeImmutable('2026-12-26T17:00:00Z'),0));
ensureUS($christmas[2]['de']['session']&&!$christmas[3]['de']['session']&&!$christmas[4]['de']['session'],'Xetra holiday');
foreach(['2026-03-16','2026-10-26','2026-06-08'] as $date){
    $h=nyHours(window(new DateTimeImmutable($date.'T17:00Z'),0))[0];
    ensureUS($h['de']['time']==='09:00' && $h['de']['epoch']===strtotime($date.' 09:00 Europe/Berlin'),'Berlin independent of DST gap');
}
$db->exec("UPDATE m2_market_current SET currency='EUR' WHERE asset_id=2");
$hold=$report($sample);
$hold[1]['starts'][0]['de'][5]=['before'=>.01,'base'=>150,'after'=>-.01];
$hold[2]['starts'][0]['de'][5]=['before'=>.1,'base'=>1000,'after'=>.9];
$impact=weekPositions($db,$hold,$week)[0]['starts'][5];
ensureUS($impact['de']['covered']===2&&abs($impact['de']['de'])<1e-10,'Weighted cancellation, ignore watch');
ensureUS($impact['both']['covered']===1&&abs($impact['both']['de']-.03)<1e-10&&
    abs($impact['both']['us']+.10)<1e-10,'Common coverage for matched starts');
echo "PASS DE and US openings, four horizons, calendar, independent pairs and matching holdings\n";
