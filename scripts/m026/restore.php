<?php
declare(strict_types=1);
// No configuration file, credentials or TCP destination accepted by this process.
if (PHP_SAPI!=='cli') exit(1);
require __DIR__.'/source.php';
require __DIR__.'/rows.php';
require_once __DIR__.'/../../api/current_read.php';

function m026_target(string $socket,string $host): PDO {
    m026_require(preg_match('#^/tmp/m026-[a-zA-Z0-9_]+/socket/mysql\.sock$#D',$socket)===1
        && filetype($socket)==='socket' && preg_match('/^m026-[0-9a-f]{16}$/D',$host)===1,'socket');
    $db=new PDO("mysql:unix_socket=$socket;dbname=mosa2_restore_isolated_a;charset=utf8mb4",'root','',[
        PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false,
        PDO::MYSQL_ATTR_MULTI_STATEMENTS=>false,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_NUM,
        PDO::ATTR_STRINGIFY_FETCHES=>true]);
    $id=$db->query('SELECT DATABASE(),@@hostname,@@event_scheduler,@@skip_networking,@@local_infile,VERSION()')->fetch();
    m026_require(array_slice($id,0,5)===['mosa2_restore_isolated_a',$host,'OFF','1','0']
        && str_starts_with($id[5],'8.0.46') && !m026_tables($db),'isolation');
    $db->exec("SET SESSION time_zone='+00:00',sql_mode='STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,NO_ENGINE_SUBSTITUTION'");
    return $db;
}

function m026_next(): ?array {
    $s=fgets(STDIN,16777216);
    m026_require($s!==false && str_ends_with($s,"\n"),'record');
    return json_decode($s,true,16,JSON_THROW_ON_ERROR);
}

function m026_load(PDO $db,string $name): void {
    $table=m026_id($name);
    $cols=$db->query("SELECT * FROM $table LIMIT 0")->columnCount();
    $marks='('.implode(',',array_fill(0,$cols,'?')).')';
    $stmt=null;
    do {
        $params=[];
        $bytes=0;
        $n=0;
        while ($n<200 && $bytes<2097152 && ($row=m026_next())!==null) {
            m026_require(count($row)===$cols,'columns');
            foreach ($row as $v) {
                $val=$v===null?null:base64_decode($v,true);
                m026_require($val!==false,'cell');
                $bytes+=strlen($val??'');
                $params[]=$val;
            }
            $n++;
        }
        if ($n) {
            if (!$stmt || $n!==200) {
                $stmt=$db->prepare("INSERT INTO $table VALUES ".implode(',',array_fill(0,$n,$marks)));
            }
            $stmt->execute($params);
            m026_require($stmt->rowCount()===$n,'insert');
            if ($n!==200) $stmt=null;
        }
    } while ($row!==null);
}

// Enabling FOREIGN_KEY_CHECKS alone does not validate previous inserts.
function m026_links(PDO $db,array $names): int {
    $keys=[];
    foreach ($db->query("SELECT TABLE_NAME,CONSTRAINT_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,
        REFERENCED_COLUMN_NAME,REFERENCED_TABLE_SCHEMA=DATABASE() FROM information_schema.KEY_COLUMN_USAGE
        WHERE CONSTRAINT_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION")
        as [$t,$key,$c,$r,$v,$local]) {
        m026_require($local==='1' && in_array($r,$names,true),'scope');
        $keys[$t.'.'.$key][]=[$t,$c,$r,$v];
    }
    foreach ($keys as $parts) {
        $join=$present=[];
        foreach ($parts as [$t,$c,$r,$v]) {
            $join[]='p.'.m026_id($v).'=c.'.m026_id($c);
            $present[]='c.'.m026_id($c).' IS NOT NULL';
        }
        $sql='SELECT 1 FROM '.m026_id($t).' c WHERE '.implode(' AND ',$present)
            .' AND NOT EXISTS (SELECT 1 FROM '.m026_id($r).' p WHERE '.implode(' AND ',$join).') LIMIT 1';
        m026_require($db->query($sql)->fetchColumn()===false,'orphan');
    }
    m026_require(count($keys)>0,'foreign keys');
    return count($keys);
}

function m026_published(PDO $db,string $now): int {
    $q=$db->prepare("SELECT a.entity_id,i.normalized_value FROM m2_asset_identifiers i
        JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
        JOIN m2_entities e ON e.id=a.entity_id AND e.status='active' AND e.entity_type='asset'
        WHERE i.identifier_type='isin' AND i.scope_key='' AND i.is_primary=1
        AND i.valid_to IS NULL AND (i.valid_from IS NULL OR i.valid_from<=?)");
    $q->execute([$now]);
    $expected=$q->fetchAll(PDO::FETCH_KEY_PAIR);
    $actual=[];
    foreach (\Mosa2\CurrentRead\published($db,$now,300) as $record) {
        $route=$record['route'];
        $actual[$route['asset_id']]=$route['isin'];
    }
    m026_require($actual && count($expected)===count(array_unique($expected))
        && !array_diff_assoc($expected,$actual) && !array_diff_assoc($actual,$expected),'publication');
    return count($actual);
}

// InnoDB can report a different next ID after loading explicit keys. Restore
// the saved value on the isolated copy and insist on reading it back exactly.
function m026_compare(PDO $db,string $name,array $expected,array $actual,array &$report): void {
    [$from,$pk]=$expected;
    [$to,$targetPk]=$actual;
    m026_require($pk===$targetPk,'pk');
    if ($from===$to) return;
    $pattern='/ AUTO_INCREMENT=([0-9]{1,20}) /';
    preg_match($pattern,$from,$a);
    preg_match($pattern,$to,$b);
    if (($a[1]??'1')!==($b[1]??'1')) {
        $table=m026_id($name);
        $db->exec("ALTER TABLE $table AUTO_INCREMENT=".($a[1]??'1'));
        $to=$db->query("SHOW CREATE TABLE $table")->fetch()[1];
        $report['reset_ids']++;
    }
    if ($from===$to) return;
    // A server can list named constraints in another order. Match their full
    // text, including names and definitions. Keep exact column and index order.
    $split=static function(string $ddl): array {
        $fixed=$constraints=[];
        foreach (explode("\n",$ddl) as $line) {
            if (str_starts_with($line,'  CONSTRAINT ')) $constraints[]=rtrim($line,',');
            else $fixed[]=$line;
        }
        sort($constraints,SORT_STRING);
        return [$fixed,$constraints];
    };
    if ($split($from)===$split($to)) {
        $report['reordered']++;
        return;
    }
    $lines=explode("\n",$to);
    foreach (explode("\n",$from) as $i=>$line) {
        if ($line!==($lines[$i]??null)) {
            $report['ddl_line']=$i+1;
            $report['ddl_column']=strspn(($line ^ ($lines[$i]??'')),"\0")+1;
            break;
        }
    }
    throw new RuntimeException('ddl difference');
}

$report=['reset_ids'=>0,'reordered'=>0];
$stage=1;
$idx=-1;
try {
    $db=m026_target($argv[1],$argv[2]);
    if ($argv[3]==='check') { echo "READY\n"; exit; }
    $plan=json_decode($argv[3],true,16,JSON_THROW_ON_ERROR);
    $names=$plan['tables'];
    $stage=2;
    m026_require((bool)stream_filter_append(STDIN,'zlib.inflate',STREAM_FILTER_READ,['window'=>31]),'gzip');
    [$now,$layout]=m026_next();
    m026_require(count($names)===47 && array_keys($layout)===$names,'scope');
    $db->exec('SET SESSION FOREIGN_KEY_CHECKS=0');
    $stage=3;
    foreach ($names as $idx=>$name) {
        $ddl=$layout[$name][0];
        m026_require(str_starts_with($ddl,'CREATE TABLE '.m026_id($name).' (')
            && str_contains($ddl,' ENGINE=InnoDB') && !str_contains($ddl,';'),'ddl');
        $db->exec($ddl);
    }
    $stage=4;
    foreach ($names as $idx=>$name) m026_load($db,$name);
    $db->exec('SET SESSION FOREIGN_KEY_CHECKS=1');
    $stats=m026_next();
    m026_require(array_keys($stats)===$names && fgets(STDIN)===false && feof(STDIN),'footer');
    $stage=5;
    $restored=m026_structure($db,$names);
    m026_require(!array_sum(m026_objects($db)) && m026_ledger($db)===$plan['ledger'],'contract');
    foreach ($names as $idx=>$name) {
        $stage=6;
        m026_compare($db,$name,$layout[$name],$restored[$name],$report);
        $stage=7;
        $checked=$db->query('CHECK TABLE '.m026_id($name))->fetchAll();
        m026_require(count($checked)===1 && array_slice($checked[0],2)===['status','OK'],'check');
        $stage=8;
        $db->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY,false);
        $measured=m026_rows($db,$name,$restored[$name][1],null);
        $db->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY,true);
        m026_require($measured===$stats[$name],'data');
    }
    $stage=9;
    $links=m026_links($db,$names);
    $stage=10;
    $active=m026_published($db,$now);
    echo json_encode(['tables'=>count($names),'rows'=>array_sum(array_column($stats,0)),
        'foreign_keys'=>$links,'migrations'=>count($plan['ledger']),'published'=>$active,
        'observations'=>$stats['m2_market_observations'][0],'current'=>$stats['m2_market_current'][0],
        'utc'=>$now]+$report,JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    // No DB exceptions, server details or cell content in the job log.
    echo json_encode(['stage'=>$stage,'index'=>$idx,'errno'=>$e instanceof PDOException?(int)($e->errorInfo[1]??0):0,
        'line'=>$e->getLine()]+$report);
    exit(1);
}
