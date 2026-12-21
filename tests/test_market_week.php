<?php
declare(strict_types=1);
use function Mosa2\MarketWeek\{window,summarize};
require_once __DIR__.'/../api/market_week.php';
function expectWeek(bool $ok):void {if(!$ok)throw new RuntimeException('Invalid weekly result');}
$w=window(new DateTimeImmutable('2026-12-18T23:00:00Z'),0);
expectWeek($w['kw']==='51' && $w['dates'][0]==='2026-12-14' && $w['dates'][4]==='2026-12-18');
expectWeek($w['start']==='2026-12-13 23:00:00.000000' && $w['end']==='2026-12-18 22:59:59.999999');
expectWeek(!$w['running'] && $w['through']===4);
$fri=window(new DateTimeImmutable('2026-12-18T22:59:59Z'),0);
expectWeek($fri['kw']==='51' && $fri['running'] && $fri['through']===4);
$sun=window(new DateTimeImmutable('2026-12-20T22:59:59Z'),0);
expectWeek($sun===$w);
$mon=window(new DateTimeImmutable('2026-12-20T23:00:00Z'),0);
expectWeek($mon['dates'][0]==='2026-12-21' && $mon['running'] && $mon['through']===0);
expectWeek($mon['start']===$mon['end'] && $sun['next_monday']===strtotime('2026-12-20T23:00:00Z'));
$past=window(new DateTimeImmutable('2026-12-21T11:00:00Z'),1);
expectWeek(!$past['running'] && $past['end']===$w['end'] && $past['dates']===$w['dates']);
for($i=0;$i<=4;$i++){
    $now=new DateTimeImmutable('2026-12-'.(14+$i).'T10:45:00.123456Z');
    $day=window($now,0);
    expectWeek($day['through']===$i && $day['running'] && $day['dates']===$w['dates']);
    expectWeek($day['end']===$now->format('Y-m-d H:i:s.u'));
}
expectWeek(window(new DateTimeImmutable('2027-01-03T23:00:00Z'),0)['kw']==='01');
expectWeek(window(new DateTimeImmutable('2026-03-29T04:00Z'),0)['next_monday']===strtotime('2026-03-29T22:00:00Z'));
expectWeek(window(new DateTimeImmutable('2026-10-25T04:00Z'),0)['next_monday']===strtotime('2026-10-25T23:00:00Z'));
expectWeek(window(new DateTimeImmutable('2027-01-03T11:00Z'),0)['dates'][0]==='2026-12-28');
expectWeek(window(new DateTimeImmutable('2026-03-29T04:00Z'),0)['end']==='2026-03-27 22:59:59.999999');
expectWeek(window(new DateTimeImmutable('2026-10-25T04:00Z'),0)['end']==='2026-10-23 21:59:59.999999');
$asset=['isin'=>'A'];
$q=fn($at,$price)=>$asset+['market_at'=>$at,'price'=>$price];
$v=fn($n,$date='2026-12-14',$venue='XFRA')=>$asset+['session_date'=>$date,'venue'=>$venue,
    'basis'=>'session_snapshot','pieces'=>$n,'coverage'=>$venue==='XFRA'?'complete':'partial'];
$rows=summarize($w,[$asset,['isin'=>'B']],[$q('2026-12-13 22:59:59.999999',9),$q($w['start'],10),
    $q('2026-12-14 08:04:00.000000',15),$q('2026-12-14 08:30:00.000000',12),$q($w['end'],11),
    $q('2026-12-18 23:00:00.000000',30)],[$v(5),$v(20),$v(4,'2026-12-14','XGAT'),
    $v(0,'2026-12-15'),$v(40,'2026-12-19')])['items'];
$x=$rows[0];$m=$x['quotes'][0];
expectWeek($m['first']==10 && $m['last']==12 && $m['high']==15 && $m['count']===3);
expectWeek($x['quotes'][4]['last']==11 && $x['quotes'][1]===null);
expectWeek($x['volume'][0]['pieces']===24 && $x['volume'][0]['partial'] && $x['volume'][1]['pieces']===0);
expectWeek($x['volume'][0]['unconfirmed']===['XGAT']);
expectWeek($x['volume'][2]===null && !array_filter($rows[1]['quotes']) && !array_filter($rows[1]['volume']));
$mid=window(new DateTimeImmutable('2026-12-16T13:00:00.001234Z'),0);
$live=summarize($mid,[$asset],[$q($mid['start'],15),$q($mid['end'],18),
    $q('2026-12-16 13:00:00.001235',22),$q($w['end'],99)],
    [$v(7,'2026-12-16'),$v(20,'2026-12-17')]);
expectWeek($live['running'] && $live['through']===2);
$inst=$live['items'][0];
expectWeek($inst['quotes'][2]['last']==18 && $inst['quotes'][4]===null);
expectWeek($inst['volume'][2]['pieces']===7 && $inst['volume'][3]===null);
echo "PASS weekly time bounds, aggregation and gaps\n";

expectWeek($x['volume'][0]['turnover']===['cents'=>29600,'basis'=>'day']);
expectWeek($x['volume'][1]['turnover']===['cents'=>0,'basis'=>'zero']);
$check=summarize($w,[$asset],[$q('2026-12-14 08:04:00.000000',795)],[$v(69519),$v(10,'2026-12-15')])['items'][0]['volume'];
expectWeek($check[0]['turnover']['cents']===5526760500);
expectWeek($check[1]['turnover']===['cents'=>null,'basis'=>'missing']);

// Match only complete, current profiles for the same session and venue.
$folder=sys_get_temp_dir().'/m2-week-'.bin2hex(random_bytes(6));
mkdir($folder.'/volume-profiles',0700,true);
$volume=$v(20)+['asset_id'=>'1','source_id'=>'2','observed_at'=>'2026-12-14 11:00:00'];
$path=\Mosa2\DayVolume\profileFile($folder,'1','XFRA','2026-12-14');
$quotes=[$q('2026-12-14 08:03:00.000000',9),$q('2026-12-14 08:10:00.000000',11),
    $q('2026-12-14 08:23:00.000000',22)];
$value=static fn($r)=>summarize($w,[$asset],$quotes,[$r],$folder)['items'][0]['volume'][0]['turnover'];
$save=static fn($bins)=>file_put_contents($path,json_encode(['version'=>\Mosa2\DayVolume\profileVersion($volume),'bins'=>$bins]));
try{
    $save([36=>5,37=>15]);
    expectWeek($value($volume)===['cents'=>38000,'basis'=>'quarter']);
    expectWeek($value(['source_id'=>'7']+$volume)===['cents'=>28000,'basis'=>'day']);
    $save([36=>5,39=>15]);
    expectWeek($value($volume)===['cents'=>26000,'basis'=>'mixed']);
    $save([36=>5,37=>14]);
    expectWeek($value($volume)===['cents'=>28000,'basis'=>'day']);
    $tiny=summarize($w,[$asset],[$q('2026-12-14 08:04:00.000000',0.004)],[$v(1),$v(1,'2026-12-14','XGAT')]);
    expectWeek($tiny['items'][0]['volume'][0]['turnover']['cents']===1);
}finally{
    unlink($path);rmdir($folder.'/volume-profiles');rmdir($folder);
}
echo "PASS weekly EUR aggregation, missing quotes, weighted quarters and stale profiles\n";
