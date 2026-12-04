<?php
require __DIR__.'/../api/market_day_volume.php';
use function Mosa2\DayVolume\pieces;
$isin='NO0010081235';
$today=new DateTimeImmutable('2026-07-02',new DateTimeZone('Europe/Berlin'));
$doc=['request'=>'boerse_frankfurt_trade','isin'=>$isin,'evidence'=>['isin'=>$isin,'mic'=>'XFRA',
    'turnoverInPieces'=>0,'timestampLastPrice'=>'2026-07-01T22:00:00Z']];
function checkVolume($ok){if(!$ok)throw new RuntimeException('Unexpected day volume');}
checkVolume(pieces($doc,$isin,$today)['pieces']===0);
$doc['evidence']['turnoverInPieces']=92408;
for($i=0;$i<2;$i++)checkVolume(pieces($doc,$isin,$today)['pieces']===92408);
checkVolume(pieces($doc,$isin,$today->modify('+1 day'))===null);
checkVolume(pieces($doc,'DE0000000000',$today)===null);
unset($doc['evidence']['turnoverInPieces']);
checkVolume(pieces($doc,$isin,$today)===null);
echo "PASS day, zero, cumulative snapshot, identity and missing quantity\n";
