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
expectValue($p['B']['weight'],null,'foreign weight');
expectValue($p['B']['contribution'],null,'foreign contribution');
$items['B']['unit']=$items['B']['currency']='EUR';
$items['B']['price']=9.8;
$p=$read($items,2);
expectValue($p['A']['weight'],.25,'reweighted A');
expectValue($p['A']['contribution'],.025,'reweighted contribution');
expectValue($p['B']['contribution'],-.015,'loss');
expectValue($p['C']['contribution'],null,'outstanding');
$items['C']['market_at']=$now.'Z';
$p=$read($items,3);
expectValue($p['C']['contribution'],0,'unchanged quote');
expectValue($p['C']['weight'],.2,'unchanged weight');
expectValue(array_sum(array_column($p,'contribution')),.008,'full contributions');
$db->exec('DELETE FROM m2_market_observations WHERE asset_id IN (1,2)');
$p=$read($items,1);
expectValue($p['C']['weight'],1,'only flat quote with prior');
expectValue($p['C']['contribution'],0,'flat contribution');
echo "PASS depot contributions: 0/3, 1/3, 2/3, 3/3, missing prior, EUR only\n";
