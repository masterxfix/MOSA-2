<?php
declare(strict_types=1);
// Only via the existing pinned SSH channel, PHP CLI, no web route.
function m026_require(bool $ok, string $reason): void {
    if (!$ok) throw new RuntimeException($reason);
}

function m026_source(bool $owner=false): PDO {
    $base='/var/www/vhosts/web213.server10.configcenter.info/';
    $cfg=require $base.($owner?'mosa2-market-write-private':'mosa2-market-read-private').'/access.php';
    $user=$owner?'h29077_mosa2_test':'h29077_mosa2_read';
    $dsn='mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4';
    m026_require(PHP_SAPI==='cli' && ($cfg['user']??null)===$user && ($cfg['dsn']??null)===$dsn,'profile');
    $db=new PDO($dsn,$user,$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_EMULATE_PREPARES=>false, PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_NUM,
        PDO::ATTR_STRINGIFY_FETCHES=>true]);
    unset($cfg);
    $db->exec("SET SESSION time_zone='+00:00',lock_wait_timeout=3,max_execution_time=12000");
    $db->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    $db->exec('SET SESSION TRANSACTION READ ONLY');
    $db->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    $id=$db->query("SELECT DATABASE(),SUBSTRING_INDEX(CURRENT_USER(),'@',1),@@port,
        @@session.transaction_read_only,@@session.transaction_isolation")->fetch();
    m026_require($id===['h29077_mosa2_test',$user,'3307','1','REPEATABLE-READ'],'identity');
    return $db;
}

function m026_tables(PDO $db): array {
    return $db->query("SELECT TABLE_NAME FROM information_schema.TABLES
        WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME")->fetchAll(PDO::FETCH_COLUMN);
}

function m026_ledger(PDO $db): array {
    return $db->query("SELECT version,migration_key,LOWER(HEX(checksum))
        FROM m2_schema_migrations ORDER BY version")->fetchAll();
}

function m026_objects(PDO $db): array {
    $counts=[];
    foreach(['TRIGGERS'=>'TRIGGER_SCHEMA','ROUTINES'=>'ROUTINE_SCHEMA',
             'EVENTS'=>'EVENT_SCHEMA','VIEWS'=>'TABLE_SCHEMA'] as $obj=>$col) {
        $counts[$obj]=(int)$db->query("SELECT COUNT(*) FROM information_schema.$obj WHERE $col=DATABASE()")->fetchColumn();
    }
    return $counts;
}

function m026_info(array $plan): array {
    $db=m026_source(true);
    try {
        $names=m026_tables($db);
        $meta=$db->query("SELECT COUNT(*),SUM(ENGINE='InnoDB'),SUM(DATA_LENGTH+INDEX_LENGTH),
            SUM(TABLE_ROWS) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()")->fetch();
        $objects=m026_objects($db);
        $primary=(int)$db->query("SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
            WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_TYPE='PRIMARY KEY'")->fetchColumn();
        $types=$db->query("SELECT DISTINCT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
            ORDER BY DATA_TYPE")->fetchAll(PDO::FETCH_COLUMN);
        $version=$db->query('SELECT VERSION()')->fetchColumn();
        $report=['tables'=>(int)$meta[0],'innodb'=>(int)$meta[1],'estimated_bytes'=>(int)$meta[2],
            'estimated_rows'=>(int)$meta[3], 'primary'=>$primary,'types'=>$types,
            'objects'=>$objects,'owner_tables_match'=>$names===$plan['tables'],
            'owner_ledger_match'=>m026_ledger($db)===$plan['ledger'],'mysql8'=>str_starts_with($version,'8.0.'),
            'compression'=>function_exists('deflate_init')];
    } finally { $db->rollBack(); }
    $db=m026_source();
    try {
        $reader=m026_tables($db);
        $report['reader_tables']=count($reader);
        $report['reader_match']=$reader===$names;
        $report['reader_ledger']=in_array('m2_schema_migrations',$reader,true) && m026_ledger($db)===$plan['ledger'];
        $report['reader_full_access']=true;
        foreach ($reader as $name) {
            if (!in_array($name,$plan['tables'],true)) continue;
            try {
                $db->query("SELECT * FROM `$name` LIMIT 0")->fetchAll();
                $db->query("SHOW CREATE TABLE `$name`")->fetch();
            } catch (Throwable $e) { $report['reader_full_access']=false; }
        }
    } finally { $db->rollBack(); }
    return $report;
}
