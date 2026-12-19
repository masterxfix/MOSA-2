<?php
declare(strict_types=1);
namespace Mosa2\Storage;
require_once __DIR__.'/../scripts/m027/storage.php';

$tables=[];
foreach([10,5,50,5,9,40] as $i=>$v)$tables[]=['TABLE_NAME'=>'m2_t'.$i,'DATA_LENGTH'=>$v,'INDEX_LENGTH'=>$i];
$meta=inventory($tables);
ensure($meta['data']===119 && $meta['indexes']===15 && $meta['tables']===6);
ensure(array_column($meta['top'],'table')===['m2_t2','m2_t5','m2_t4','m2_t0','m2_t3']);
function sample(string $when,bool $trade=false):array {
    global $meta;
    $at=strtotime($when.' Europe/Berlin');
    return $meta+['day'=>local($at)->format('Y-m-d'),'at'=>$at,'archive'=>320,'files'=>3,'trade'=>$trade];
}
umask(0077);
$dir=sys_get_temp_dir().'/m2storage-'.bin2hex(random_bytes(6));
mkdir($dir,0700);
try{
    $a=record($dir,sample('2026-12-21 08:15:12',true));
    ensure(record($dir,sample('2026-12-21 08:15:55'))===$a);
    $a=record($dir,sample('2026-12-21 23:59:42'));
    ensure(count($a['days'])===1 && $a['days']['2026-12-21']['closed'] && $a['days']['2026-12-21']['trade']);
    $a=record($dir,sample('2026-12-22 00:01'));
    ensure(count($a['days'])===2 && !$a['days']['2026-12-22']['closed']);
    $a=record($dir,sample('2028-12-23 23:59'));
    ensure(count($a['days'])===1 && $a['current']['day']==='2028-12-23');
    file_put_contents($dir.'/usage.json','{');
    try{record($dir,sample('2028-12-24 23:59'));throw new RuntimeException('corruption');}
    catch(\JsonException){}
    ensure(file_get_contents($dir.'/usage.json')==='{');
}finally{unlink($dir.'/usage.json');rmdir($dir);}
echo "PASS inventory, top five, duplicate minute, daily cutoff, retention, damaged input\n";
