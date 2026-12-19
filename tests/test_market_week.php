<?php
declare(strict_types=1);
use function Mosa2\MarketWeek\{window,summarize};
require_once __DIR__.'/../api/market_week.php';
function expectWeek(bool $ok):void {if(!$ok)throw new RuntimeException('Invalid weekly result');}
$w=window(new DateTimeImmutable('2026-12-18T23:00:00Z'),0);
expectWeek($w['kw']==='51' && $w['dates'][0]==='2026-12-14' && $w['dates'][4]==='2026-12-18');
expectWeek($w['start']==='2026-12-13 23:00:00.000000' && $w['end']==='2026-12-18 22:59:59.999999');
expectWeek(window(new DateTimeImmutable('2026-12-18T22:59:59Z'),0)['kw']==='50');
expectWeek(window(new DateTimeImmutable('2026-12-21T11:00:00Z'),0)===$w);
expectWeek(window(new DateTimeImmutable('2026-12-27T00:00:00Z'),1)===$w);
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
echo "PASS weekly time bounds, aggregation and gaps\n";
