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
