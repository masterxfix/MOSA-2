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
