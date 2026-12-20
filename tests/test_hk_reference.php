<?php
declare(strict_types=1);
require __DIR__.'/../scripts/market_collector/hong_kong_volume.php';
use function Mosa2\HongKongVolume\quoteMode;
$prev=['daily'=>['session'=>'2026-12-18']];
foreach ([
 ['2026-12-20 02:31',[], 'daily'],
 ['2026-12-20 02:31',$prev,null],
 ['2026-12-21 02:29',$prev,null],
 ['2026-12-21 02:30',$prev,'minute'],
 ['2026-12-21 05:30',$prev,null],
 ['2026-12-21 06:00',$prev,'minute'],
 ['2026-12-21 09:24',$prev,'minute'],
 ['2026-12-21 09:25',$prev,'daily'],
 ['2026-12-21 09:25',['daily'=>['session'=>'2026-12-21']],null],
 ['2026-06-22 03:30',[],'minute'],
] as [$when,$state,$expected]){
    if(quoteMode(new DateTimeImmutable($when,new DateTimeZone('Europe/Berlin')),$state)!==$expected)
        throw new RuntimeException($when);
}
echo "RESULT HK clock OK\n";
