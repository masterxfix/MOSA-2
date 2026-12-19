<?php
declare(strict_types=1);
// A cell is null or base64. Neither binary columns nor strings become SQL text.
function m026_id(string $s): string {
    m026_require(preg_match('/^[a-z][a-z0-9_]*$/D',$s)===1,'column');
    return '`'.$s.'`';
}

// Older MySQL 8 servers expose the three-byte character set as "utf8".
// Verify its width on that server before translating metadata spellings.
function m026_defaults(PDO $db): array {
    $width=$db->query("SELECT MAXLEN FROM information_schema.CHARACTER_SETS
        WHERE CHARACTER_SET_NAME='utf8'")->fetchColumn();
    m026_require($width===false || $width==='3','unsupported utf8 alias');
    [$charset,$collation]=$db->query("SELECT DEFAULT_CHARACTER_SET_NAME,DEFAULT_COLLATION_NAME
        FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=DATABASE()")->fetch();
    return m026_names($charset,$collation);
}

function m026_names(?string $charset,?string $collation): array {
    if ($charset==='utf8') {
        m026_require(str_starts_with($collation,'utf8_'),'alias');
        return ['utf8mb3','utf8mb3_'.substr($collation,5)];
    }
    return [$charset,$collation];
}

function m026_structure(PDO $db,array $names): array {
    m026_require(m026_tables($db)===$names,'tables');
    $pk=[];
    foreach ($db->query("SELECT TABLE_NAME,COLUMN_NAME FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA=DATABASE() AND INDEX_NAME='PRIMARY' ORDER BY TABLE_NAME,SEQ_IN_INDEX") as [$name,$col]) {
        $pk[$name][]=m026_id($col);
    }
    $columns=[];
    foreach ($db->query("SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,CHARACTER_SET_NAME,COLLATION_NAME
        FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION")
        as [$t,$column,$type,$charset,$collation]) {
        $columns[$t][]=[$column,$type,...m026_names($charset,$collation)];
    }
    $layout=[];
    foreach ($names as $name) {
        $table=m026_id($name);
        $ddl=$db->query('SHOW CREATE TABLE '.$table)->fetch()[1];
        m026_require(str_starts_with($ddl,"CREATE TABLE $table (") && str_contains($ddl,' ENGINE=InnoDB')
            && !empty($pk[$name]),'ddl');
        $layout[$name]=[$ddl,implode(',',$pk[$name]),$columns[$name]];
    }
    return $layout;
}

function m026_rows(PDO $db,string $name,string $order,?callable $emit): array {
    $q=$db->query('SELECT * FROM '.m026_id($name).' ORDER BY '.$order);
    $hash=hash_init('sha256');
    $count=0;
    while (($row=$q->fetch())!==false) {
        foreach ($row as $i=>$v) {
            if ($v!==null) $row[$i]=base64_encode($v);
        }
        $line=json_encode($row, JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR)."\n";
        hash_update($hash,$line);
        if ($emit!==null) $emit($line);
        $count++;
    }
    $q->closeCursor();
    return [$count,hash_final($hash)];
}

function m026_capture(array $plan): void {
    $db=m026_source();
    $z=deflate_init(ZLIB_ENCODING_GZIP,['level'=>2]);
    $emit=static function(string $line,bool $finish=false) use($z): void {
        static $buf='';
        $buf.=$line;
        if (!$finish && strlen($buf)<262144) return;
        $block=deflate_add($z,$buf,$finish?ZLIB_FINISH:ZLIB_NO_FLUSH);
        $buf='';
        m026_require($block!==false,'compress');
        for ($offset=0;$offset<strlen($block);$offset+=$written) {
            $written=fwrite(STDOUT,substr($block,$offset));
            m026_require($written>0,'write');
        }
    };
    $stats=[];
    try {
        $db->exec("SET SESSION max_execution_time=60000");
        $now=$db->query('SELECT UTC_TIMESTAMP(6)')->fetchColumn();
        m026_require(m026_ledger($db)===$plan['ledger'],'migrations');
        $defaults=m026_defaults($db);
        $layout=m026_structure($db,$plan['tables']);
        $emit(json_encode([$now,$layout,$defaults],JSON_THROW_ON_ERROR)."\n");
        $db->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY,false);
        foreach ($layout as $name=>[$ddl,$order]) {
            $stats[$name]=m026_rows($db,$name,$order,$emit);
            $emit("null\n");
        }
        $db->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY,true);
        $end=m026_structure($db,$plan['tables']);
        m026_require($defaults===m026_defaults($db),'defaults changed');
        foreach ($layout as $name=>[$ddl,$order]) {
            // Inserts may advance the next ID after the consistent read began.
            $normalize=static fn($s)=>preg_replace('/ AUTO_INCREMENT=[0-9]+ /',' ',$s);
            m026_require($normalize($ddl)===$normalize($end[$name][0]) && $order===$end[$name][1]
                && $layout[$name][2]===$end[$name][2],'drift');
        }
    } finally { $db->rollBack(); }
    $emit(json_encode($stats,JSON_THROW_ON_ERROR)."\n",true);
}
