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

foreach ([
    ['2026-12-29 10:00',null,null,null],
    ['2026-12-30 13:59','year_end','2026-12-30 14:00','2027-01-04 07:30'],
    ['2026-12-30 14:00','year_end','2026-12-30 14:00','2027-01-04 07:30'],
    ['2026-12-31 16:00','year_end','2026-12-30 14:00','2027-01-04 07:30'],
    ['2027-01-03 15:00','year_end','2026-12-30 14:00','2027-01-04 07:30'],
    ['2027-01-04 07:29','year_end','2026-12-30 14:00','2027-01-04 07:30'],
    ['2027-01-04 07:30',null,null,null],
    ['2027-01-09 16:00',null,null,null],
    ['2027-01-11 07:29',null,null,null],
    ['2027-03-26 12:00','holiday',null,'2027-03-30 07:30'],
    ['2027-03-29 12:00','holiday',null,'2027-03-30 07:30'],
    ['2027-05-06 20:00','short','2027-05-06 20:00','2027-05-07 07:30'],
    ['2027-12-30 15:00','year_end','2027-12-30 14:00',null],
    ['2028-01-03 07:00',null,null,null]
] as [$when,$kind,$close,$open]){
    $at=new DateTimeImmutable($when,$berlin);
    $notice=\Mosa2\MarketClock\tradegateNotice($at->setTimezone(new DateTimeZone('UTC')));
    $epoch=fn($v)=>$v===null?null:(new DateTimeImmutable($v,$berlin))->getTimestamp();
    if(($notice['kind']??null)!==$kind||($notice['close']??null)!==$epoch($close)
        ||($notice['open']??null)!==$epoch($open)||($notice&&$notice['until']<=$at->getTimestamp()))
        throw new RuntimeException('Tradegate notice '.$when);
}
echo "RESULT Tradegate special hours, holidays, weekend, reopening and calendar limits OK\n";
