<?php
declare(strict_types=1);
namespace Mosa2\Phase2;
function check($ok,$msg){if(!$ok)throw new \RuntimeException($msg);}
require __DIR__.'/../scripts/market_collector/hong_kong_volume.php';
$folder=sys_get_temp_dir().'/hk'.bin2hex(random_bytes(6));
mkdir($folder,0700);
$file=$folder.'/xhkg-day-2026-12-21.json';
try{
    $entry=['symbol'=>'hkex:9880','asset'=>'23','daily'=>['session'=>'2026-12-18','price'=>'79']];
    foreach([1000,1040,1950] as $at){
        $entry['minute']=['session'=>'2026-12-21','observed'=>$at];
        \Mosa2\HongKongVolume\rememberReference($folder,'CNE100006CQ4',$entry,'minute');
    }
    $entry['daily']=['session'=>'2026-12-21','price'=>'80'];
    \Mosa2\HongKongVolume\rememberReference($folder,'CNE100006CQ4',$entry,'daily');
    $r=json_decode(file_get_contents($file),true)['CNE100006CQ4'];
    check(array_column($r['samples'],'observed')===[1000,1950]&&$r['minute']['observed']===1950
        &&$r['base']['price']==='79'&&$r['daily']['price']==='80','samples');
    echo "RESULT sample isolation OK\n";
}finally{if(is_file($file))unlink($file);rmdir($folder);}

use function Mosa2\HongKongVolume\mergeProfile;
$state=[];
mergeProfile($state,'2026-12-21',[571=>100,584=>30],false);
mergeProfile($state,'2026-12-21',[571=>100,584=>40,585=>60],false);
$p=$state['profiles']['2026-12-21'];
check($p['bins']===[10=>140,11=>60]&&$p['sum']===200&&$p['count']===3,'03:00 partial');
mergeProfile($state,'2026-12-21',[720=>70],false);
check($p===$state['profiles']['2026-12-21'],'lunch');
$state['daily']=['pieces'=>500];
mergeProfile($state,'2026-12-21',[719=>50,780=>30,959=>100],true);
check($state['profiles']['2026-12-21']['bins']===[10=>140,11=>60,19=>50,24=>30,35=>100]&&!isset($state['open_minutes']),'session');
mergeProfile($state,'2026-06-22',[570=>123],false);
check($state['profiles']['2026-06-22']['first']===14,'summer');
echo "RESULT HK profile overlap, revision, 03:00, lunch, close and DST OK\n";
