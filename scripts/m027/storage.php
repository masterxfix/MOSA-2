<?php
declare(strict_types=1);
namespace Mosa2\Storage;

use DateTimeImmutable as Date;
use DateTimeZone as Zone;
use PDO;
use RuntimeException;
use Throwable;

// Private CLI. Only measurements go to disk. The application database stays read-only.
const BASE='/var/www/vhosts/web213.server10.configcenter.info';
const ROOT=BASE.'/private/mosa2-collector/periodic/storage';
const ACCOUNT=BASE.'/mosa2-market-read-private/access.php';
const DSN='mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4';
const LIMIT=400;

function ensure(bool $condition):void {
    if(!$condition)throw new RuntimeException('storage check');
}
function local(int $at):Date {
    return (new Date('@'.$at))->setTimezone(new Zone('Europe/Berlin'));
}
function amount(mixed $value):int {
    ensure(is_string($value)||is_int($value));
    ensure(ctype_digit((string)$value) && (int)$value<9007199254740991);
    return (int)$value;
}
function inventory(iterable $tables):array {
    $data=$indexes=0;$sizes=[];
    foreach($tables as $t){
        $name=$t['TABLE_NAME'];
        ensure(preg_match('/^m2_[a-z0-9_]{1,61}$/D',$name)===1 && !isset($sizes[$name]));
        $d=amount($t['DATA_LENGTH']);$i=amount($t['INDEX_LENGTH']);
        $data+=$d;$indexes+=$i;
        $sizes[$name]=['table'=>$name,'data'=>$d,'indexes'=>$i];
    }
    ensure($data>0 && count($sizes)>=5);
    usort($sizes,static fn($a,$b)=>($b['data']+$b['indexes']<=>$a['data']+$a['indexes'])?:strcmp($a['table'],$b['table']));
    return ['data'=>$data,'indexes'=>$indexes,'tables'=>count($sizes),'top'=>array_slice($sizes,0,5)];
}
function measure(int $ts):array {
    ensure(realpath(ACCOUNT)===ACCOUNT && (fileperms(ACCOUNT)&0077)===0);
    $cfg=require ACCOUNT;
    ensure($cfg['dsn']===DSN && $cfg['user']==='h29077_mosa2_read');
    $db=new PDO(DSN,$cfg['user'],$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_EMULATE_PREPARES=>false,PDO::ATTR_TIMEOUT=>3,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC]);
    unset($cfg);
    $db->exec("SET SESSION time_zone='+00:00',lock_wait_timeout=2,max_execution_time=3500,information_schema_stats_expiry=0");
    $db->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    $db->exec('SET SESSION TRANSACTION READ ONLY');
    $db->beginTransaction();
    try{
        ensure((int)$db->query('SELECT @@session.transaction_read_only')->fetchColumn()===1);
        $row=inventory($db->query("SELECT TABLE_NAME,DATA_LENGTH,INDEX_LENGTH FROM information_schema.TABLES
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME"));
        $local=local($ts);$midnight=$local->setTime(0,0);
        $start=gmdate('Y-m-d H:i:s',$midnight->getTimestamp());
        $until=gmdate('Y-m-d H:i:s',$ts+1);
        // A measured trading day requires a fresh quote both dated and saved today.
        $trade=$db->prepare("SELECT EXISTS(SELECT 1 FROM m2_assets a WHERE EXISTS(
          SELECT 1 FROM m2_market_observations o WHERE o.asset_id=a.entity_id
          AND o.market_at>=? AND o.market_at<? AND o.created_at>=? AND o.created_at<?))");
        $trade->execute([$start,$until,$start,$until]);
        $row['trade']=(int)$local->format('N')<=5 && (int)$trade->fetchColumn()===1;
        $trade->closeCursor();
        $row['archive']=$row['files']=null;
        try{
            // References may recur. Count the bytes of each distinct archive key just once.
            $a=$db->query("SELECT COUNT(*) AS n,COALESCE(SUM(bytes),0) AS bytes FROM (
                SELECT storage_key,MAX(byte_size) AS bytes FROM m2_files
                WHERE storage_backend='dogado_private_market_ndjson_gzip_v1' GROUP BY storage_key
            ) unique_files")->fetch();
            $row['archive']=amount($a['bytes']);$row['files']=amount($a['n']);
        }catch(Throwable){$row['archive']=$row['files']=null;}
        return ['at'=>$ts,'day'=>$local->format('Y-m-d')]+$row;
    }finally{if($db->inTransaction())$db->rollBack();}
}
function merge(array $old,array $row):array {
    $ts=$row['at'];$local=local($ts);$day=$row['day'];
    ensure($day===$local->format('Y-m-d') && ($old===[] || ($old['version']===1 && is_array($old['days']))));
    $days=$old['days']??[];
    if($old && $old['current']['at']>=$ts-$ts%60)return $old;
    $cut=$local->modify('-'.(LIMIT-1).' days')->format('Y-m-d');
    foreach($days as $key=>$v){
        ensure($key===local($v['at'])->format('Y-m-d') && $key<=$day);
        if($key<$cut)unset($days[$key]);
    }
    $entry=array_intersect_key($row,array_flip(['at','data','indexes','archive','files','trade']));
    $entry['trade']=$entry['trade']||($days[$day]['trade']??false);
    $entry['closed']=$local->format('Hi')==='2359';
    $days[$day]=$entry;
    ksort($days);
    ensure(count($days)<=LIMIT);
    return ['version'=>1,'current'=>$row,'days'=>$days];
}
function journal(string $file):array {
    ensure(!is_link($file));
    if(!is_file($file))return [];
    ensure(realpath($file)===$file && (fileperms($file)&0077)===0 && filesize($file)<262144);
    $report=json_decode(file_get_contents($file),true,32,JSON_THROW_ON_ERROR);
    ensure(is_array($report)&&isset($report['current']['at'],$report['days']));
    return $report;
}
function record(string $dir,array $row):array {
    $file=$dir.'/usage.json';
    $next=merge(journal($file),$row);
    $json=json_encode($next,JSON_THROW_ON_ERROR);
    $tmp=tempnam($dir,'.storage-');
    ensure($tmp!==false && dirname($tmp)===$dir);
    try{
        ensure(strlen($json)<262144 && file_put_contents($tmp,$json,LOCK_EX)===strlen($json));
        ensure(rename($tmp,$file));
        clearstatcache(true,$file);
        ensure(journal($file)===$next);
    }finally{if(is_file($tmp))unlink($tmp);}
    return $next;
}
function main(array $args):void {
    ensure(PHP_SAPI==='cli' && count($args)===2 && in_array($args[1],['--probe','--run'],true));
    ensure(dirname(__DIR__)===ROOT && realpath(__DIR__)===__DIR__);
    $dir=ROOT.'/data';
    ensure(realpath($dir)===$dir && (fileperms($dir)&0777)===0700);
    $live=$args[1]==='--run';
    if($live){
        ensure(!is_link($dir.'/run.lock'));
        $lock=fopen($dir.'/run.lock','c');
        ensure($lock!==false);
        if(!flock($lock,LOCK_EX|LOCK_NB))return;
        sleep(max(0,42-time()%60));
    }
    $t=hrtime(true);
    $row=measure(time());
    $row['ms']=(int)round((hrtime(true)-$t)/1e6);
    $row['release']=basename(__DIR__);
    if($live){record($dir,$row);return;}
    unset($row['release'],$row['top']);
    echo json_encode($row,JSON_THROW_ON_ERROR);
}
if(realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__){
    umask(0077);ini_set('display_errors','0');ini_set('log_errors','0');
    try{main($argv);}catch(Throwable){fwrite(STDERR,"storage_measurement_failed\n");exit(1);}
}
