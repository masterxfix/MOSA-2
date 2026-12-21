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
$regulated=['instrumentIdentificationCode'=>$isin,'venueOfExecution'=>'XGRM',
    'transactionIdentificationCode'=>'trade-1','quantity'=>'7','quantityNotation'=>'UNIT',
    'tradingDateAndTime'=>'2026-07-01T22:00:00Z','flags'=>'ALGO'];
$parseGerman=static fn(array $row,string $feed)=>\Mosa2\DayVolume\execution($row,$isin,
    'deutsche_boerse_delayed','mifir_'.$feed.'-posttrade-2026-07-01T22_15',$observed);
foreach (['XGRM','XGAT','TGAT'] as $mic) {
    $matched=$parseGerman(['venueOfExecution'=>$mic]+$regulated,'DGAT');
    checkVolume($matched['mic']===$mic && $matched['pieces']===7);
}
checkVolume($parseGerman($regulated,'DETR')===null);
checkVolume($parseGerman(['venueOfExecution'=>'XFRA']+$regulated,'DGAT')===null);
$reports=[];
\Mosa2\DayVolume\includeExecution($reports,$item);
\Mosa2\DayVolume\includeExecution($reports,$item);
checkVolume(count($reports)===1&&$reports['example-1']['pieces']===150);
\Mosa2\DayVolume\includeExecution($reports,$execution(['MmtModificationIndicator'=>'CANC']+$trade));
checkVolume($reports['example-1']===null);
$base=['unit'=>'pieces','session_date'=>'2026-07-02','kind'=>'archived_trades_sum','coverage'=>'partial'];
$total=\Mosa2\DayVolume\totals([
    $isin=>[
        'XOSL'=>['mic'=>'XOSL','pieces'=>150]+$base,
        'XGAT'=>['mic'=>'XGAT','pieces'=>100]+$base,
        'XFRA'=>['mic'=>'XFRA','pieces'=>0,'kind'=>'cumulative_session_snapshot']+$base,
        'XETR'=>['mic'=>'XETR','pieces'=>500,'session_date'=>'2026-07-01']+$base,
    ],
    'zero'=>['XFRA'=>['mic'=>'XFRA','pieces'=>0]+$base],
    'missing'=>[],
],'2026-07-02');
checkVolume($total[$isin]['pieces']===250&&$total[$isin]['partial']
    &&array_keys($total[$isin]['venue_basis'])===['XFRA','XGAT','XOSL']);
checkVolume($total['zero']['pieces']===0&&!isset($total['missing']));
echo "PASS day, zero, cumulative snapshot, identity and missing quantity\n";

$intervals='Mosa2\DayVolume\intervalQuantities';
checkVolume($intervals(true,['2026-12-07 07:04:00'=>100,'2026-12-07 07:15:00'=>125],[],125)===[33=>25]);
checkVolume($intervals(true,['2026-12-07 07:04:00'=>100],[],100)===[]);
checkVolume($intervals(true,['2026-12-07 07:04:00'=>100,'2026-12-07 07:15:00'=>90],[],90)===null);
$batch=[['market_at'=>'2026-12-07T07:02:00Z','pieces'=>40],null,['market_at'=>'2026-12-07T07:14:59Z','pieces'=>10]];
checkVolume($intervals(false,[],$batch,50)===[32=>50]);
checkVolume($intervals(false,[],$batch,60)===null);
echo "PASS aligned Berlin intervals, snapshot baseline, corrections and volume reconciliation\n";

$rate='Mosa2\DayVolume\volumeRating';
checkVolume($rate(10,[])===null && $rate(10,[0])===null);
foreach ([0=>'low',79=>'low',80=>'normal',120=>'normal',121=>'high'] as $qty=>$level) {
    checkVolume($rate($qty,[50,150])['level']===$level);
}
checkVolume($intervals(true,['2026-12-07 07:04:00'=>100,'2026-12-07 07:15:00'=>125],[],125,true)===[32=>100,33=>25]);
echo "PASS reference mean, thresholds and opening snapshot for rating\n";

$pressure='Mosa2\DayVolume\pressureLevel';
foreach ([20=>'sell_strong',40=>'sell',50=>'balanced',60=>'buy',80=>'buy_strong'] as $buy=>$expected) {
    checkVolume($pressure(['buy'=>$buy,'sell'=>100-$buy,'count'=>5],200)['level']===$expected);
}
checkVolume($pressure(['buy'=>100,'sell'=>0,'count'=>4],100)===null);
checkVolume($pressure(['buy'=>100,'sell'=>0,'count'=>10],201)===null);
$top=['updateDateAndTime'=>'2026-12-08T08:07:01.123456789Z','price'=>5,'quantity'=>2];
$book=['instrumentIdentificationCode'=>$isin,'venue'=>'XGAT','priceNotation'=>'MONE','priceCurrency'=>'EUR',
    'side'=>['BUYI'=>[$top],'SELL'=>[['price'=>6]+$top]]];
checkVolume(\Mosa2\DayVolume\bookObservation($book,$isin,'XGAT')['bid']===5.0);
checkVolume(\Mosa2\DayVolume\bookObservation($book,$isin,'XETR')===null);
$book['side']['SELL'][0]['updateDateAndTime']='2026-12-08T08:07:02Z';
checkVolume(\Mosa2\DayVolume\bookObservation($book,$isin,'XGAT')===null);
echo "PASS five pressure bands, coverage, venue and book time\n";

$folder=sys_get_temp_dir().'/m2-volume-'.bin2hex(random_bytes(8));
$wire=gzencode("one\ntwo\n");
$sha=hash('sha256',$wire);
$directory=$folder.'/'.substr($sha,0,2);
mkdir($directory,0700,true);
$file=['sha'=>$sha,'storage_key'=>substr($sha,0,2).'/'.$sha.'.ndjson.gz'];
$path=$folder.'/'.$file['storage_key'];
try {
    file_put_contents($path,$wire);
    checkVolume(\Mosa2\DayVolume\readVolumeArchive($folder,$file)==="one\ntwo\n");
    foreach(['volume_archive_path','volume_archive_read'] as $error){
        $input=$file;
        if($error==='volume_archive_path')$input['storage_key']='invalid';
        else file_put_contents($path,'changed');
        try {
            \Mosa2\DayVolume\readVolumeArchive($folder,$input);
            throw new LogicException('Expected archive validation failure');
        } catch (RuntimeException $exception) {
            checkVolume($exception->getMessage()===$error);
        }
    }
} finally {
    unlink($path);
    rmdir($directory);
    rmdir($folder);
}
echo "PASS archive contents, path and checksum\n";

// Keep the original cap on individual snapshots. MiFIR batches can be much larger.
function volumeArchiveCase(string $wire,string $parser,?string $plain,?string $error):void {
    $root=sys_get_temp_dir().'/m2-volume-'.bin2hex(random_bytes(8));
    $hash=hash('sha256',$wire);
    $path=substr($hash,0,2).'/'.$hash.'.ndjson.gz';
    mkdir(dirname($root.'/'.$path),0700,true);
    try {
        file_put_contents($root.'/'.$path,$wire);
        $file=['sha'=>$hash,'storage_key'=>$path,'parser_key'=>$parser];
        try {
            $actual=\Mosa2\DayVolume\readVolumeArchive($root,$file);
        } catch (RuntimeException $exception) {
            checkVolume($error!==null && $exception->getMessage()===$error);
            return;
        }
        checkVolume($error===null && $actual===$plain);
    } finally {
        unlink($root.'/'.$path);
        rmdir(dirname($root.'/'.$path));
        rmdir($root);
    }
}
$parser='mifir_DETR-posttrade-2026-12-21T10_15';
$large=str_repeat("{\"quantity\":100}\n",20631);
checkVolume(strlen($large)===350727);
volumeArchiveCase(gzencode($large),$parser,$large,null);
volumeArchiveCase(gzencode($large),'market_response_boerse_frankfurt_trade',null,'volume_archive_decode');
volumeArchiveCase(gzencode(str_repeat('x',262144)),'',str_repeat('x',262144),null);
volumeArchiveCase(gzencode(str_repeat('x',262145)),'',null,'volume_archive_decode');
$limit=\Mosa2\DayVolume\VOLUME_MIFIR_BYTES;
volumeArchiveCase(gzencode(str_repeat('x',$limit)),$parser,str_repeat('x',$limit),null);
volumeArchiveCase(gzencode(str_repeat('x',$limit+1)),$parser,null,'volume_archive_decode');
volumeArchiveCase('invalid gzip',$parser,null,'volume_archive_decode');
volumeArchiveCase(gzencode(str_repeat('x',65537),0),$parser,null,'volume_archive_read');
echo "PASS bounded MiFIR decode, unchanged snapshots, corrupt and oversized archives\n";

// Reuse only conversions, never the validity of an earlier observation.
$times=[];
$parseTime=static function(string $time,string $seen)use(&$times,$trade,$isin){
    return \Mosa2\DayVolume\execution(['TradingDateTime'=>$time]+$trade,$isin,'euronext_delayed',
        'mifir_OSL-EQUITIES-2026-07-01T22_15',new DateTimeImmutable($seen),$times);
};
$stamp=$trade['TradingDateTime'];
checkVolume($parseTime($stamp,'2026-07-01T22:20:00Z')===($item+['slot'=>0]));
checkVolume($parseTime($stamp,'2026-07-01T22:00:00Z')===null);
checkVolume($parseTime('2026-03-29T00:59:59Z','2026-03-30Z')['slot']===7);
checkVolume($parseTime('2026-03-29T01:00:00Z','2026-03-30Z')['slot']===12);
foreach (['00','01'] as $hour) {
    checkVolume($parseTime("2026-10-25T{$hour}:15:00Z",'2026-10-26Z')['slot']===9);
}
for ($i=0;$i<520;$i++) {
    $time=gmdate('Y-m-d\TH:i:s\Z',1796983200+$i);
    checkVolume($parseTime($time,'2026-12-13Z')!==null && count($times)<=512);
}
echo "PASS bounded timestamp reuse, observation cutoff and Berlin DST\n";
