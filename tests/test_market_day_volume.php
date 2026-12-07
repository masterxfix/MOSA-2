<?php
require __DIR__.'/../api/market_day_volume.php';
use function Mosa2\DayVolume\pieces;
$isin='NO0010081235';
$today=new DateTimeImmutable('2026-07-02',new DateTimeZone('Europe/Berlin'));
$doc=['request'=>'boerse_frankfurt_trade','isin'=>$isin,'evidence'=>['isin'=>$isin,'mic'=>'XFRA',
    'turnoverInPieces'=>0,'timestampLastPrice'=>'2026-07-01T22:00:00Z']];
function checkVolume($ok){if(!$ok)throw new RuntimeException('Unexpected day volume');}
checkVolume(pieces($doc,$isin,$today)['pieces']===0);
$observed=new DateTimeImmutable('2026-07-01T22:01:00Z');
$snapshot=pieces($doc,$isin,$today,$observed);
checkVolume($snapshot['session_date']==='2026-07-02'&&$snapshot['unit']==='pieces'
    &&$snapshot['kind']==='cumulative_session_snapshot'&&$snapshot['source']==='boerse_frankfurt_api'
    &&$snapshot['observed_at']==='2026-07-01T22:01:00.000000+00:00');
checkVolume(pieces($doc,$isin,$today,$observed->modify('-2 minutes'))===null);
foreach([-1,1.5,'1e4',9007199254740992] as $invalid){
    $doc['evidence']['turnoverInPieces']=$invalid;
    checkVolume(pieces($doc,$isin,$today)===null);
}
$doc['evidence']['turnoverInPieces']='42.00';
checkVolume(pieces($doc,$isin,$today)['pieces']===42);
$doc['evidence']['turnoverInPieces']=92408;
for($i=0;$i<2;$i++)checkVolume(pieces($doc,$isin,$today)['pieces']===92408);
checkVolume(pieces($doc,$isin,$today->modify('+1 day'))===null);
checkVolume(pieces($doc,'DE0000000000',$today)===null);
unset($doc['evidence']['turnoverInPieces']);
checkVolume(pieces($doc,$isin,$today)===null);
$trade=['MifidInstrumentID'=>$isin,'Venue'=>'XOSL','MifidQuantity'=>'150.0',
    'TradeUniqueIdentifier'=>'example-1','TradingDateTime'=>'2026-07-01T22:00:00.123456789Z',
    'MmtModificationIndicator'=>'-'];
$observed=new DateTimeImmutable('2026-07-01T22:20:00Z');
$execution=static fn(array $row)=>\Mosa2\DayVolume\execution($row,$isin,'euronext_delayed','mifir_OSL-EQUITIES-2026-07-01T22_15',$observed);
$item=$execution($trade);
checkVolume($item['mic']==='XOSL'&&$item['pieces']===150&&$item['session_date']==='2026-07-02');
checkVolume($execution(['Venue'=>'XPAR']+$trade)===null);
checkVolume($execution(['MifidQuantityNotation'=>'NOML']+$trade)===null);
$reports=[];
\Mosa2\DayVolume\includeExecution($reports,$item);
\Mosa2\DayVolume\includeExecution($reports,$item);
checkVolume(count($reports)===1&&$reports['example-1']['pieces']===150);
\Mosa2\DayVolume\includeExecution($reports,$execution(['MmtModificationIndicator'=>'CANC']+$trade));
checkVolume($reports['example-1']===null);
echo "PASS day, zero, cumulative snapshot, identity and missing quantity\n";
