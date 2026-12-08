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
