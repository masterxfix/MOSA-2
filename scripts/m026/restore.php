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

// Pin inherited enum options to their effective values from the source.
function m026_charset(string $charset,string $collation): string {
    m026_require(in_array($charset,['utf8mb4','utf8mb3','ascii','latin1'],true)
        && preg_match('/^[a-z0-9_]+$/D',$collation)===1 && str_starts_with($collation,$charset.'_'),'charset');
    return " CHARACTER SET $charset COLLATE $collation";
}

function m026_explicit(array $definition): string {
    [$ddl,,$columns]=$definition;
    foreach ($columns as [$column,$type,$charset,$collation]) {
        if (!str_starts_with($type,'enum(')) continue;
        $prefix='  '.m026_id($column).' '.$type;
        $pattern='/^'.preg_quote($prefix,'/').'(?: CHARACTER SET [a-z0-9_]+)?(?: COLLATE [a-z0-9_]+)?(?= )/m';
        $ddl=preg_replace_callback($pattern,static fn()=>$prefix.m026_charset($charset,$collation),$ddl,-1,$n);
        m026_require($n===1,'enum');
    }
    return $ddl;
}

// An explicit charset before COLLATE can reappear when SHOW CREATE is
// replayed. First compare the effective SQL types, character sets and
// collations of every column. Keep all other DDL, including next IDs, exact.
function m026_compare(array $expected,array $actual,array &$report): void {
    [$from,$pk,$columns]=$expected;
    [$to,$targetPk,$targetColumns]=$actual;
    m026_require($pk===$targetPk,'pk');
    foreach ($columns as $i=>$column) {
        if ($column!==($targetColumns[$i]??null)) {
            $report['type_column']=$i+1;
            foreach (['name','type','charset','collation'] as $j=>$key) {
                $report['diff_'.$key]=(int)($column[$j]!==($targetColumns[$i][$j]??null));
            }
            throw new RuntimeException('column type');
        }
    }
    m026_require($columns===$targetColumns,'columns');
    if ($from===$to) return;
    $normalize=static function($ddl) {
        $ddl=preg_replace('/(CHARACTER SET |DEFAULT CHARSET=)utf8\b/','$1utf8mb3',$ddl);
        $ddl=preg_replace('/(COLLATE[ =])utf8_/','$1utf8mb3_',$ddl);
        return preg_replace(
            '/^(  `[a-z][a-z0-9_]*` (?:enum|char|varchar)\([^\n]*?\)) CHARACTER SET utf8mb4(?= COLLATE utf8mb4_)/m',
            '$1',$ddl);
    };
    if ($normalize(m026_explicit($expected))===$normalize(m026_explicit($actual))) {
        $report['explicit_charset']++;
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

$report=['explicit_charset'=>0];
$stage=1;
$idx=-1;
try {
    $db=m026_target($argv[1],$argv[2]);
    if ($argv[3]==='check') { echo "READY\n"; exit; }
    $plan=json_decode($argv[3],true,16,JSON_THROW_ON_ERROR);
    $names=$plan['tables'];
    $stage=2;
    m026_require((bool)stream_filter_append(STDIN,'zlib.inflate',STREAM_FILTER_READ,['window'=>31]),'gzip');
    [$now,$layout,$defaults]=m026_next();
    $stage=21;
    $db->exec('ALTER DATABASE mosa2_restore_isolated_a'.m026_charset(...$defaults));
    $stage=22;
    m026_require(m026_defaults($db)===$defaults,'defaults');
    $stage=23;
    m026_require(count($names)===47 && array_keys($layout)===$names,'scope');
    $db->exec('SET SESSION FOREIGN_KEY_CHECKS=0');
    $stage=3;
    foreach ($names as $idx=>$name) {
        $ddl=m026_explicit($layout[$name]);
        m026_require(str_starts_with($ddl,'CREATE TABLE '.m026_id($name).' (')
            && str_contains($ddl,' ENGINE=InnoDB') && !str_contains($ddl,';'),'ddl');
        $db->exec($ddl);
    }
    $stage=11;
    $empty=m026_structure($db,$names);
    foreach ($names as $idx=>$name) {
        if ($empty[$name][2]!==$layout[$name][2]) m026_compare($layout[$name],$empty[$name],$report);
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
        m026_compare($layout[$name],$restored[$name],$report);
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
