<?php
declare(strict_types=1);
require __DIR__.'/../api/market_clock.php';
use function Mosa2\MarketClock\{nextWindow,median};
$berlin=new DateTimeZone('Europe/Berlin');
$history=[0=>[432,426,435,429,513],7=>[998],'ls'=>true];
foreach ([
 ['2026-12-20 15:00',false,'2026-12-20 16:38'],
 ['2026-12-20 19:01',false,'2026-12-21 07:12'],
 ['2026-12-20 19:01',true,'2026-12-21 02:47'],
 ['2026-12-21 05:25',true,'2026-12-21 06:17'],
 ['2026-12-21 09:25',true,'2026-12-22 02:47'],
 ['2026-12-24 05:25',true,'2026-12-28 02:47'],
 ['2026-12-24 10:00',false,'2026-12-28 07:12'],
 ['2026-12-30 14:01',false,'2027-01-04 07:12'],
 ['2027-03-27 21:00',true,'2027-03-30 03:47'],
 ['2027-10-31 13:00',true,'2027-11-01 02:47']
] as [$when,$hk,$expect]){
    $at=new DateTimeImmutable($when,$berlin);
    $plan=nextWindow($at,$hk?[]:$history,$hk);
    if($at->setTimestamp($plan['expected'])->format('Y-m-d H:i')!==$expect)throw new RuntimeException($when);
}
if(median([16,17,48,21],0)!==19)throw new RuntimeException('median');
echo "RESULT calendar, weekends, half sessions, DST and median OK\n";

$dir=sys_get_temp_dir().'/m2-clock-'.bin2hex(random_bytes(6));
mkdir($dir,0700);
$file=$dir.'/xhkg-day-2026-12-21.json';
try{
    $open=strtotime('2026-12-21 01:30 UTC');
    $point=['session'=>'2026-12-21','market_at'=>$open+60,'price'=>79];
    file_put_contents($file,json_encode(['sample'=>['samples'=>[
        ['observed'=>$open+1450]+$point,['observed'=>$open+900,'price'=>0]+$point,
        ['observed'=>$open+1]+$point,['observed'=>$open+1100]+$point,
    ]]]));
    $historyHK=\Mosa2\MarketClock\hkHistory($dir,new DateTimeImmutable('2026-12-22 01:00 UTC'));
    if($historyHK!==['sample'=>[18]])throw new RuntimeException('missed first receipt');
}finally{unlink($file);rmdir($dir);}
echo "RESULT earliest valid HK receipt OK\n";
