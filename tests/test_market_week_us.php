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
$db->exec("UPDATE m2_market_current SET currency='USD' WHERE asset_id=2");
$partial=weekPositions($db,$items,$week)[0];
ensureUS($partial['covered']===1 && $partial['total']===2 && $partial['weight']==1 &&
    abs($partial['result']-.1)<1e-10 && $partial['result']===$partial['contribution'],'Only EUR position gets full weight');
$items[0]['prior_close']=null;
ensureUS(!isset(weekPositions($db,$items,$week)[0]['result']),'Never substitute first Monday price for missing prior');
echo "PASS weekly US time bounds, DST, lag, calendar inputs, source, weight and snapshot coverage\n";
