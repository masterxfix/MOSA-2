<?php
declare(strict_types=1);
require __DIR__.'/../api/market_registry_model.php';
require __DIR__.'/../api/observations_read.php';
use Mosa2\MarketRegistry as Registry;
use Mosa2\ObservationRead as Read;

// Only the disposable database on the CI runner. No hosting credentials.
function fixture():PDO {
    return new PDO('mysql:host=127.0.0.1;dbname=m2_tracking_test;charset=utf8mb4','root','root',[
        PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false,
    ]);
}
function expect(bool $ok):void { if (!$ok) throw new RuntimeException('Unexpected tracking lifecycle'); }
$db=fixture();
$code='DE0007236101';
$apply=static function(string $action)use($db,$code):array {
    $result=Registry\changeTracking($db,$code,$action);
    expect(Registry\verify(fixture(),$action,$code,$result));
    return $result;
};
expect($apply('register')['tracking']==='watch');
$id=(int)Registry\identity($db,$code)['entity_id'];
$db->exec("INSERT INTO m2_sources(source_key,source_type,display_name,enabled,created_at,updated_at)
    VALUES('fixture','market_data','Fixture',1,NOW(),NOW())");
$source=(int)$db->lastInsertId();
$db->exec("INSERT INTO m2_asset_source_routes(asset_id,source_id,route_type,external_key,priority,enabled,created_at,updated_at)
    VALUES($id,$source,'quote','fixture',1,1,NOW(),NOW())");
$route=(int)$db->lastInsertId();
$db->exec("INSERT INTO m2_market_observations(asset_id,source_id,route_id,currency,price,market_at,observed_at,dedupe_key,created_at)
    VALUES($id,$source,$route,'EUR',123.45,NOW(),NOW(),UNHEX(SHA2('quote',256)),NOW())");
$observation=$db->lastInsertId();
$db->exec("INSERT INTO m2_market_current(asset_id,source_id,route_id,currency,price,market_at,observed_at,updated_at)
    VALUES($id,$source,$route,'EUR',123.45,NOW(),NOW(),NOW())");
$published=static fn()=>array_column($db->query(Read\publishedSql())->fetchAll(PDO::FETCH_ASSOC),'isin');
expect($apply('portfolio')['tracking']==='portfolio' && $apply('register')['tracking']==='portfolio');
expect($apply('archive')['status']==='archive' && $apply('archive')['status']==='archive');
expect(Read\registeredAssets($db)===[] && $published()===[]);
expect($apply('register')['status']==='reactivated');
expect((int)Registry\identity($db,$code)['entity_id']===$id && $published()===[$code]);
expect(Read\registeredAssets($db)[0]['tracking']==='watch');
expect((string)$db->query("SELECT id FROM m2_market_observations WHERE asset_id=$id AND price=123.45")->fetchColumn()===$observation);
expect((int)$db->query("SELECT COUNT(*) FROM m2_events WHERE entity_id=$id AND event_type='market_tracking'")->fetchColumn()===4);
echo "PASS watch, portfolio, archive, idempotency, hidden Current, restore same asset and price history\n";

// Chart columns were introduced after the tracking fixture schema. Use scoped v2 tables below.
$now='2026-12-14 22:00:00.000000';
$db->exec("UPDATE m2_sources SET source_key='provider:lang_schwarz' WHERE id=$source");
foreach (['tradegate_bsx','boerse_frankfurt_api'] as $name) {
    $db->exec("INSERT INTO m2_sources(source_key,source_type,display_name,enabled,created_at,updated_at)
      VALUES('provider:$name','market_data','$name',1,NOW(),NOW())");
    $sid=(int)$db->lastInsertId();
    $db->exec("INSERT INTO m2_asset_source_routes(asset_id,source_id,route_type,external_key,priority,enabled,created_at,updated_at)
      VALUES($id,$sid,'quote','$name',$sid,1,NOW(),NOW())");
    $routes[$name]=[$sid,(int)$db->lastInsertId()];
}
// Only the disposable connection sees these temporary tables.
$fields="asset_id INT, source_id INT, route_id INT, market_at DATETIME(6), currency CHAR(3), quote_unit_key VARCHAR(16) DEFAULT 'EUR',
 quote_unit_version INT DEFAULT 1, unit_contract_version INT DEFAULT 1, quantity_basis_unit_key INT, quantity_basis_unit_version INT, quantity_basis_amount INT DEFAULT 1";
$db->exec("CREATE TEMPORARY TABLE m2_market_observations ($fields, id INT PRIMARY KEY AUTO_INCREMENT,
 observed_at DATETIME(6), price DECIMAL(20,10), observation_format_version INT DEFAULT 2, KEY ix_market_observations_asset_time(asset_id,market_at,id))");
$db->exec("CREATE TEMPORARY TABLE m2_market_current ($fields, observation_id INT)");
$db->exec("INSERT INTO m2_market_current(asset_id,source_id,route_id,market_at,currency,observation_id)
    VALUES($id,$source,$route,'2026-12-14 21:00:00','EUR',6)");
$add=$db->prepare("INSERT INTO m2_market_observations(asset_id,source_id,route_id,market_at,observed_at,currency,price)
 VALUES($id,?,?,?,?,?,?)");
$ls=[$source,$route];
$tg=$routes['tradegate_bsx'];
foreach ([[$ls,'06',10],[$tg,'09',8],[$tg,'09',9],[$routes['boerse_frankfurt_api'],'10',1],[$tg,'11',99],[$ls,'21',12]] as $i=>[$pair,$hour,$price]) {
    $t="2026-12-14 $hour:00:00";
    $add->execute([...$pair,$t,$t,$i===4?'USD':'EUR',$price]);
}
$db->exec("INSERT INTO m2_market_observations(asset_id,source_id,route_id,market_at,observed_at,currency,price,observation_format_version)
 VALUES($id,$source,$route,'2026-12-14 08:00:00','2026-12-14 08:00:00','EUR',77,1)");
$day=Read\chart($db,$code,$now)['ranges']['day']['points'];
expect(array_column($day,1)===[10.0,9.0,12.0]);
$batch=[['isin'=>$code,'market_at'=>'2026-12-14 21:00:00.000000Z']];
Read\dailyCourses($db,$batch,$now);
expect($batch[0]['history']===$day);
echo "PASS chart and daily history across two providers, revision, trade and currency filters\n";

$indexed=[['isin'=>$code,'market_at'=>'2026-12-14 21:00:00.000000Z']];
Read\dailyCourses($db,$indexed,$now,[],[$code=>$id]);
expect($indexed===$batch);
$add->execute([...$ls,'2026-12-14 21:30:00','2026-12-14 21:30:00','EUR',13]);
$winner=$db->lastInsertId();
$after='2026-12-14 22:30:00.000000';
$regular=$fast=[['isin'=>$code,'market_at'=>$after.'Z']];
Read\dailyCourses($db,$regular,$after,[$winner]);
Read\dailyCourses($db,$fast,$after,[$winner],[$code=>$id]);
expect($regular===$fast && array_column($fast[0]['history'],1)===[10.0,9.0,12.0,13.0]);
// The original tracking fixture has a legacy route without unit metadata.
$db->exec("CREATE TEMPORARY TABLE m2_asset_source_routes(id INT PRIMARY KEY,asset_id INT,source_id INT,
    route_type VARCHAR(16),quote_unit_key VARCHAR(16),quote_unit_version INT)");
$db->exec("INSERT INTO m2_asset_source_routes VALUES($route,$id,$source,'quote','EUR',1)");
$prior=$db->prepare(Read\priorEuroSql());
$prior->execute([$id,'2026-12-14 21:30:00.000000',$after]);
expect((float)$prior->fetchColumn()===12.0);
echo "PASS indexed daily series, exact newer winner and prior price cutoff\n";
