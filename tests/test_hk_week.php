<?php
declare(strict_types=1);
require_once __DIR__.'/../api/market_week.php';
require_once __DIR__.'/../api/market_archive_price.php';
use function Mosa2\MarketWeek\{window,morning};
use function Mosa2\ArchivePrice\convert;
function verifyMorning(bool $ok):void{if(!$ok)throw new RuntimeException('Invalid morning');}
$clock=new DateTimeImmutable('2026-12-21T01:45:00Z');
$week=window($clock,0);
verifyMorning($week['running']&&$week['through']===0&&$week['start']==='2026-12-20 23:00:00.000000');
$day='2026-12-21';
$at=strtotime('2026-12-21T01:31Z');
$fx=[['market_at'=>'2026-12-21 16:00:00','rate'=>'9'],['market_at'=>'2026-12-18 16:00:00','rate'=>'8']];
$minute=['price'=>'84','market_at'=>$at,'session'=>$day,'observed'=>$at+960,'previous'=>['session'=>$day,'price'=>'83','market_at'=>$at-60]];
$row=['minute'=>$minute,'base'=>['session'=>'2026-12-18','price'=>'80'],'samples'=>[$minute]];
verifyMorning(morning($row,$day,$fx,$clock->getTimestamp(),[])===null);
$open=[['price'=>11,'at'=>$at+930],['price'=>10.5,'at'=>$at+990],['price'=>12,'at'=>$at+3200]];
$r=morning($row,$day,$fx,$at+3500,$open);
verifyMorning($r['first']['seen']===$at+960&&$r['eur']===10.5&&abs($r['change']-0.05)<1e-8&&$r['trend']===1);
verifyMorning(!isset($r['open'][0]['gap'])&&$r['open'][1]['gap']===0.0&&$r['open'][1]['lag']===990&&!isset($r['open'][2]['gap']));
verifyMorning(convert($fx,84,$at+20*86400)===[]&&convert([],84,$at)===[]);
verifyMorning(!isset(morning($row,$day,[],$at+3500,$open)['eur']));
echo "RESULT HK time, no look-ahead, FX cutoff, opening lag and stale inputs OK\n";
