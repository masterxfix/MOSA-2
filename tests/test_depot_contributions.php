<?php
declare(strict_types=1);

require_once __DIR__.'/../api/observations_read.php';
use function Mosa2\ObservationRead\portfolioDay;

function expectValue(mixed $actual,?float $expected,string $name): void {
    if($expected===null ? $actual!==null : (!is_numeric($actual) || abs($actual-$expected)>1e-10))
        throw new RuntimeException("Unexpected $name: ".var_export($actual,true));
}

// Exercise the reader, including the Berlin cutoff and the real position and prior-price queries.
$db=new PDO('sqlite::memory:');
$db->exec("CREATE TABLE m2_assets(entity_id INTEGER);
    CREATE TABLE m2_events(id INTEGER PRIMARY KEY,entity_id INTEGER,event_type TEXT,occurred_at TEXT,metadata_json TEXT);
    CREATE TABLE m2_sources(id INTEGER,enabled INTEGER,source_type TEXT);
    INSERT INTO m2_sources VALUES(1,1,'market_data');
    CREATE TABLE m2_asset_source_routes(id INTEGER,asset_id INTEGER,source_id INTEGER,route_type TEXT,
        quote_unit_key TEXT,quote_unit_version INTEGER);
    CREATE TABLE m2_market_observations(id INTEGER PRIMARY KEY,asset_id INTEGER,source_id INTEGER,route_id INTEGER,
        price REAL,market_at TEXT,observed_at TEXT,observation_format_version INTEGER,
        quote_unit_key TEXT,quote_unit_version INTEGER,currency TEXT)");
$now='2026-12-21 06:15:00.000000';
$prior='2026-12-18 20:00:00.000000';
$registered=$published=$items=[];
foreach(['A'=>100,'B'=>300,'C'=>100] as $isin=>$invested){
    $id=count($registered)+1;
    $registered[]=['isin'=>$isin,'tracking'=>'depot'];
    $published[]=['route'=>['isin'=>$isin,'asset_id'=>$id,'source_id'=>1,'route_id'=>$id]];
    $db->exec("INSERT INTO m2_assets VALUES($id);
        INSERT INTO m2_asset_source_routes VALUES($id,$id,1,'quote','EUR',1);
        INSERT INTO m2_market_observations VALUES(NULL,$id,1,$id,10,'$prior','$prior',2,'EUR',1,'EUR')");
    foreach(['position_total_invested'=>$invested,'position_average_purchase'=>10] as $type=>$value){
        $db->prepare('INSERT INTO m2_events VALUES(NULL,?,?,?,?)')->execute([$id,$type,$prior,
            json_encode(['currency'=>'EUR','value'=>$value])]);
    }
    $items[$isin]=['isin'=>$isin,'unit'=>'EUR','currency'=>'EUR','unit_version'=>1,'market_at'=>$prior.'Z','price'=>10];
}
$read=static function(array $quotes,int $count)use($db,$registered,$published,$now):array {
    $day=portfolioDay($db,$registered,$published,$quotes,$now,true);
    if($day['total']!==3 || $day['covered']!==$count)throw new RuntimeException('Unexpected coverage');
    if($count<3 && ($day['return']!==null || $day['points']!==[]))throw new RuntimeException('Incomplete portfolio');
    $positions=(array)$day['positions'];
    expectValue(array_sum(array_column($positions,'weight')),$count?1:0,'total weight');
    if($count===3)expectValue($day['return'],.008,'portfolio return');
    return $positions;
};
$p=$read($items,0);
expectValue($p['A']['contribution'],null,'sleeping');
$items['A']['market_at']=$now.'Z';
$items['A']['price']=11;
$items['B']['market_at']=$now.'Z';
$items['B']['unit']=$items['B']['currency']='HKD';
$p=$read($items,1);
expectValue($p['A']['weight'],1,'first weight');
expectValue($p['A']['contribution'],.10,'first contribution');
if(isset($p['A']['daily_eur']))throw new RuntimeException('Amount visible without login');
$_SERVER['HTTPS']='on';
if(isset($read($items,1)['A']['daily_eur']))throw new RuntimeException('HTTPS alone cannot show amounts');
$_SERVER['REMOTE_USER']='fixture';
$p=$read($items,1);
expectValue($p['A']['daily_eur'],10,'first euro contribution');
if(!$p['A']['estimated'] || isset($p['B']['daily_eur']))throw new RuntimeException('Estimate or FX boundary');
expectValue($p['B']['weight'],null,'foreign weight');
expectValue($p['B']['contribution'],null,'foreign contribution');
$items['B']['unit']=$items['B']['currency']='EUR';
$items['B']['price']=9.8;
$p=$read($items,2);
expectValue($p['A']['weight'],.25,'reweighted A');
expectValue($p['A']['contribution'],.025,'reweighted contribution');
expectValue($p['B']['contribution'],-.015,'loss');
expectValue($p['A']['daily_eur'],10,'euro contribution unchanged after reweighting');
expectValue($p['B']['daily_eur'],-6,'loss in euro');
expectValue($p['C']['contribution'],null,'outstanding');
$items['C']['market_at']=$now.'Z';
$p=$read($items,3);
expectValue($p['C']['contribution'],0,'unchanged quote');
expectValue($p['C']['daily_eur'],0,'flat in euro');
expectValue($p['C']['weight'],.2,'unchanged weight');
expectValue(array_sum(array_column($p,'contribution')),.008,'full contributions');
$db->exec('DELETE FROM m2_market_observations WHERE asset_id IN (1,2)');
$p=$read($items,1);
expectValue($p['C']['weight'],1,'only flat quote with prior');
expectValue($p['C']['contribution'],0,'flat contribution');
echo "PASS depot contributions: 0/3, 1/3, 2/3, 3/3, missing prior, EUR only\n";

// Use the same positions and market records for a Monday cross-check.
require_once __DIR__.'/../api/market_week.php';
$week=\Mosa2\MarketWeek\window(new DateTimeImmutable($now,new DateTimeZone('UTC')),0);
$db->exec("CREATE TABLE m2_asset_identifiers(normalized_value TEXT,asset_id INTEGER,identifier_type TEXT,
    is_primary INTEGER,scope_key TEXT,valid_to TEXT);
    INSERT INTO m2_asset_identifiers VALUES('A',1,'isin',1,'',NULL),('B',2,'isin',1,'',NULL),('C',3,'isin',1,'',NULL);
    CREATE TABLE m2_market_current(asset_id INTEGER,currency TEXT,quote_unit_key TEXT,quote_unit_version INTEGER,
        source_id INTEGER,route_id INTEGER);
    INSERT INTO m2_market_current VALUES(1,'EUR','EUR',1,1,1),(2,'EUR','EUR',1,1,2),(3,'EUR','EUR',1,1,3);
    INSERT INTO m2_asset_source_routes VALUES(4,1,1,'quote','EUR',1);
    INSERT INTO m2_market_observations VALUES
      (NULL,1,1,1,9,'$prior','$prior',2,'EUR',1,'EUR'),
      (NULL,1,1,4,10,'2026-12-20 18:00:00.000000','2026-12-20 18:01:00.000000',2,'EUR',1,'EUR'),
      (NULL,1,1,1,81,'2026-12-20 20:00:00.000000','2026-12-20 20:01:00.000000',2,'EUR',1,'HKD'),
      (NULL,1,1,1,12,'2026-12-20 22:00:00.000000','2026-12-22 07:00:00.000000',2,'EUR',1,'EUR'),
      (NULL,1,1,1,11,'2026-12-20 23:00:00.000000','2026-12-20 23:00:00.000000',2,'EUR',1,'EUR')");
$watch=\Mosa2\MarketWeek\weekBases($db,[['isin'=>'A','tracking'=>'watch']],$week);
expectValue($watch['A'],9,'watch route only');
foreach([1,2,3] as $n){
    if($n===3)$db->exec("INSERT INTO m2_market_observations VALUES(NULL,2,1,2,10,'$prior','$prior',2,'EUR',1,'EUR')");
    $bases=\Mosa2\MarketWeek\weekBases($db,$registered,$week);
    expectValue($bases['A'],10,'Sunday EUR across depot routes, strict Berlin cutoff');
    $quotes=$items;
    if($n===1)unset($quotes['C']);
    $report=$registered;
    foreach($report as $i=>$asset){
        $isin=$asset['isin'];
        $report[$i]['prior_close']=$bases[$isin]??null;
        $report[$i]['reference']=$i===0?'XNYS':null;
        $report[$i]['quotes']=[isset($quotes[$isin])?['count'=>1,'first'=>$quotes[$isin]['price'],'last'=>$quotes[$isin]['price']]:null];
    }
    $model=\Mosa2\MarketWeek\weekPositions($db,$report,$week)[0];
    $day=portfolioDay($db,$registered,$published,$quotes,$now);
    expectValue($model['covered'],$n,'week coverage');
    expectValue($day['covered'],$n,'day coverage');
    expectValue($model['result'],array_sum(array_column((array)$day['positions'],'contribution')),'Monday return');
    expectValue($model['initial'],$day['positions']->A['weight'],'Monday weight');
    expectValue($model['contribution'],$day['positions']->A['contribution'],'Monday US contribution');
}
echo "PASS Monday parity: Sunday close, watch route, Berlin cutoff, 1/3 through 3/3\n";

$db->prepare('INSERT INTO m2_events VALUES(NULL,?,?,?,?)')->execute([1,'position_quantity',$prior,
    json_encode(['unit'=>'pieces','value'=>'2.5'])]);
foreach(['10.002'=>.01,'9.998'=>-.01,'10.001'=>0,'11.1234'=>2.81] as $price=>$amount){
    $items['A']['price']=$price;
    $day=portfolioDay($db,$registered,$published,$items,$now);
    if(!$day['euro_available'] || $day['positions']->A['estimated'])throw new RuntimeException('Recorded holding');
    expectValue($day['positions']->A['daily_eur'],$amount,'fractional units, round signed half cents');
}
unset($_SERVER['HTTPS']);
$day=portfolioDay($db,$registered,$published,$items,$now);
if($day['euro_available'] || isset($day['positions']->A['daily_eur']))throw new RuntimeException('No HTTPS');
echo "PASS authenticated daily amounts, price precision, fractional holdings and coverage\n";

// The independent market-value weight works on weekends and requires recorded units.
$_SERVER['HTTPS']='on';
$positionDay=static fn(array $quotes)=>portfolioDay($db,[...$registered,['tracking'=>'watch','isin'=>'W']],$published,$quotes,$now);
$partial=$positionDay($items);
if($partial['market_covered']!==1 || isset($partial['positions']->A['market_weight']))throw new RuntimeException('Partial weights');
foreach([2,3] as $id){
    $db->prepare('INSERT INTO m2_events VALUES(NULL,?,?,?,?)')->execute([$id,'position_quantity',$prior,
        json_encode(['unit'=>'pieces','value'=>'5'])]);
}
$items['A']['price']='20';
foreach($items as $symbol=>$item){
    $items[$symbol]['market_at']=$prior.'Z';
    if($symbol!=='A')$items[$symbol]['price']='15';
}
$full=$positionDay($items);
if($full['market_covered']!==3 || $full['covered']!==0)throw new RuntimeException('Independent valuation coverage');
expectValue($full['positions']->A['market_weight'],.25,'Friday prices and fractional quantity');
expectValue(array_sum(array_column((array)$full['positions'],'market_weight')),1,'complete weight');
$invalid=$items;
$invalid['B']['currency']='HKD';
if(isset($positionDay($invalid)['positions']->A['market_weight']))throw new RuntimeException('Foreign currency weight');
unset($invalid['B']);
if(isset($positionDay($invalid)['positions']->A['market_weight']))throw new RuntimeException('Missing quote weight');
unset($_SERVER['REMOTE_USER']);
if(isset($positionDay($items)['market_covered']) || isset($positionDay($items)['positions']->A['market_weight']))throw new RuntimeException('Private weight');
echo "PASS market weights, authentication, watch exclusion, missing quantities, foreign and prior quotes\n";
