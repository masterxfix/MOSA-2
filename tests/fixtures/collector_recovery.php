<?php
declare(strict_types=1);
// Only the disposable service on this Actions runner. No hosting credentials.
if (PHP_SAPI!=='cli'||getenv('GITHUB_ACTIONS')!=='true')exit(2);
function isolatedConnection():PDO {
    $db=new PDO('mysql:host=127.0.0.1;port=33325;dbname=h29077_mosa2_test;charset=utf8mb4',
        'm025_isolated','ci-only-m025',[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_EMULATE_PREPARES=>false,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC]);
    if ($db->query("SELECT CURRENT_USER()='m025_isolated@%' AND VERSION()='8.0.46' AND @@port=3306")->fetchColumn()!=1)
        throw new RuntimeException('fixture identity');
    $db->exec("SET SESSION time_zone='+00:00'");
    return $db;
}
function stopPoint(string $where):void {
    if(getenv('INTERRUPT_AT')!==$where||($GLOBALS['active_isin']??'')!==getenv('PENDING_ISIN'))return;
    fwrite(STDOUT,"READY $where\n");
    fflush(STDOUT);
    sleep(45);
    exit(4);
}
function fixtureQuote(string $isin):array {
    $GLOBALS['active_isin']=$isin;
    stopPoint('acquisition');
    return ['fact'=>['provider'=>'lang_schwarz','currency'=>'EUR','quote_unit_key'=>'EUR',
        'market_at'=>getenv('MARKET_AT'),'observed_at'=>(new DateTimeImmutable('now',new DateTimeZone('UTC')))->format('Y-m-d H:i:s.u'),
        'price'=>getenv('PRICE'),'bid'=>null,'ask'=>null,'volume'=>null]];
}

if(realpath($_SERVER['SCRIPT_FILENAME'])!==__FILE__)return;
$db=isolatedConnection();
if($argv[1]==='seed'){
    require $argv[2].'/api/market_registry_model.php';
    $files=glob($argv[2].'/docs/database/migrations/000[1-9]_*.sql');
    if(count($files)!==9||$db->query('SHOW TABLES')->fetchAll())throw new RuntimeException('empty service required');
    foreach($files as $index=>$path){
        $sql=file_get_contents($path);
        $db->exec($sql);
        $db->prepare('INSERT INTO m2_schema_migrations VALUES(?,?,UNHEX(?),UTC_TIMESTAMP(6))')
            ->execute([$index+1,basename($path,'.sql'),hash('sha256',$sql)]);
    }
    $seed=json_decode(file_get_contents($argv[2].'/api/market_core/units.json'),true,32,JSON_THROW_ON_ERROR);
    foreach($seed['definitions'] as $row){
        unset($row['definition_reference']);
        $row['definition_sha256']=hex2bin($row['definition_sha256']);
        $db->prepare('INSERT INTO m2_units ('.implode(',',array_keys($row)).',created_at) VALUES('.
            str_repeat('?,',count($row)).'UTC_TIMESTAMP(6))')->execute(array_values($row));
    }
    foreach(array_slice($argv,3) as $isin)\Mosa2\MarketRegistry\register($db,$isin);
    exit;
}
if($argv[1]!=='check')exit(2);
echo json_encode([
    'busy'=>(int)$db->query("SELECT IS_USED_LOCK('m2-collector-scheduler') IS NOT NULL")->fetchColumn(),
    'history'=>$db->query("SELECT i.normalized_value,o.market_at,COUNT(*) n,MIN(o.id) id,MIN(o.price) price
        FROM m2_market_observations o JOIN m2_asset_identifiers i ON i.asset_id=o.asset_id
        GROUP BY i.normalized_value,o.market_at ORDER BY o.market_at,i.normalized_value")->fetchAll(),
    'current'=>$db->query("SELECT i.normalized_value,c.observation_id FROM m2_market_current c
        JOIN m2_market_observations o ON o.id=c.observation_id AND o.asset_id=c.asset_id AND o.source_id=c.source_id
        AND o.route_id=c.route_id AND o.dedupe_key=c.observation_dedupe_key AND o.price=c.price AND o.market_at=c.market_at
        AND o.observed_at=c.observed_at JOIN m2_asset_identifiers i ON i.asset_id=c.asset_id")->fetchAll(PDO::FETCH_KEY_PAIR)
],JSON_THROW_ON_ERROR);
