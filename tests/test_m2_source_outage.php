<?php
declare(strict_types=1);
// Only synthetic input. Never start the scheduler or open a real connection.
use function Mosa2\MarketSources\{choose,scheduled};
use function Mosa2\QuoteSelection\select;
function expectSame(mixed $expected,mixed $actual,string $case):void {
    if($expected!==$actual)throw new RuntimeException($case.' '.json_encode([$expected,$actual]));
}
if(PHP_SAPI!=='cli'||realpath($argv[1])!==dirname(__DIR__))exit(2);
$isin='SE0000115446';
if($argv[2]==='sources'){
    require_once $argv[1].'/scripts/market_collector/mosa_tick.php';
    $now=new DateTimeImmutable('2026-01-01T01:00:00Z');
    $stamp='2026-01-01T00:59:00Z';
    $capture=array_fill_keys(['lang_schwarz_page','tradegate_quote','boerse_frankfurt_trade'],'2026-01-01 00:59:01.000000');
    $quote=static fn($key,$provider,$bid,$ask)=>[
        'source_key'=>$key,'provider_key'=>$provider,'provider_label'=>$provider,'venue_label'=>$provider,
        'data_type'=>'quote','available'=>true,'isin'=>$isin,'currency'=>'EUR',
        'bid'=>$bid,'ask'=>$ask,'mid'=>($bid+$ask)/2,'quoted_at'=>$stamp,'freshness'=>'fresh','age_seconds'=>60];
    $ls=$quote('lang_schwarz_quote','lang_schwarz',5.40,5.60);
    $tg=$quote('tradegate_quote','tradegate_bsx',5.49,5.51);
    $fr=['source_key'=>'boerse_frankfurt_trade','provider_key'=>'boerse_frankfurt_api','data_type'=>'last_trade',
        'available'=>true,'isin'=>$isin,'currency'=>'EUR','price'=>5.52,'quoted_at'=>$stamp,'age_seconds'=>60];
    $down=['available'=>false]+$tg;
    $cases=[
        'baseline'=>[[$tg,$ls,$fr],'tradegate_bsx'],
        'primary_unavailable'=>[[$down,$ls,$fr],'lang_schwarz'],
        'both_quotes_missing'=>[[$fr],'boerse_frankfurt_api'],
        'invalid_isin'=>[[['isin'=>'NO0010081235']+$tg,$ls],'lang_schwarz'],
        'missing_capture'=>[[$tg,$ls],'lang_schwarz'],
        'expired'=>[[['quoted_at'=>'2026-01-01T00:54:59Z']+$fr],null],
        'no_reply'=>[[],null],
        'all_unavailable'=>[[$down,['available'=>false]+$ls,['available'=>false]+$fr],null],
        'return'=>[[$tg,$ls,$fr],'tradegate_bsx'],
    ];
    foreach(['stock','etf'] as $type)foreach($cases as $name=>[$inputs,$winner]){
        $received=$capture;
        if($name==='missing_capture')unset($received['tradegate_quote']);
        $fact=choose(['sources'=>array_column($inputs,null,'source_key')],$isin,$type,scheduled(),$received,$now);
        expectSame($winner,$fact['provider']??null,$name);
        if($winner===null)expectSame(null,$fact,$name);
        else {
            expectSame('2026-01-01 00:59:00.000000',$fact['market_at'],$name);
            expectSame('2026-01-01 00:59:01.000000',$fact['observed_at'],$name);
            expectSame($winner==='boerse_frankfurt_api'?'5.52':'5.5',$fact['price'],$name);
        }
        echo "M023 $type $name ".($winner??'NONE').PHP_EOL;
    }
    $trade=['instrumentIdentificationCode'=>$isin,'priceNotation'=>'MONE','priceCurrency'=>'EUR',
        'venueOfExecution'=>'XETA','quantity'=>10,'transactionIdentificationCode'=>'fixture','price'=>5.52];
    foreach([900,1801] as $seconds){
        $row=$trade+['tradingDateAndTime'=>$now->modify("-$seconds seconds")->format('Y-m-d\TH:i:s\Z')];
        $candidate=\Mosa2\MarketFiles\candidate($row,$isin);
        $key='mifir_xeta_trade_eur';
        expectSame($key,$candidate['provider_key']??null,'delayed route');
        $fact=\Mosa2\MarketSources\fact($candidate,$key,$isin,[$key=>true],[$key=>'2026-01-01 00:59:01.000000'],$now,1800);
        expectSame($seconds===900?$key:null,$fact['provider']??null,'delayed age');
        echo "M023 delayed $seconds ".($fact['provider']??'NONE').PHP_EOL;
    }
    exit;
}
require $argv[1].'/tests/fixtures/current_web.php';
$read=static fn($time)=>\Mosa2\MarketRead\read(new WebCurrentConnection('fresh'),['stale_seconds'=>1800],$time)['items'];
$initial=$read(NOW);
expectSame(5,count($initial),'seed');
$path=$argv[3].'/baseline.json';
if($argv[2]==='backup'){
    file_put_contents($path,json_encode($initial,JSON_THROW_ON_ERROR));
    expectSame($initial,json_decode(file_get_contents($path),true,32,JSON_THROW_ON_ERROR),'backup');
    echo "M023 synthetic snapshot readback OK\n";
    exit;
}
$baseline=json_decode(file_get_contents($path),true,32,JSON_THROW_ON_ERROR);
expectSame($baseline,$initial,'restore');
$route=routeRow($isin)+['id'=>'301'];
$previous=fact('9002','2026-01-01 00:59:00.000000','2026-01-01 00:59:01.000000');
$previous['dedupe_key']=$previous['dedupe_hex'];unset($previous['dedupe_hex']);
$late='2026-01-01 01:30:00.000000';
expectSame('MISSING',select([],$route,$late)['decision'],'cold start');
$result=select([],$route,$late,$previous);
expectSame('UNCHANGED',$result['decision'],'no new observation');
expectSame($previous,$result['fact'],'no fabricated quote');
$older=fact('9001');$older['dedupe_key']=$older['dedupe_hex'];unset($older['dedupe_hex']);
expectSame('UNCHANGED_OLDER',select([$older],$route,$late,$previous)['decision'],'late older fallback');
foreach(['2026-01-01 01:29:00.000000'=>'stored',$late=>'stale'] as $time=>$status){
    $items=$read($time);
    foreach($baseline as $i=>$item){
        expectSame('stored',$item['status'],'initial status');
        $item['status']=$status;
        expectSame($item,$items[$i],'price, source and timestamps unchanged');
    }
}
file_put_contents($argv[3].'/late.json',json_encode($items,JSON_THROW_ON_ERROR));
echo "M023 MISSING UNCHANGED UNCHANGED_OLDER stored@30min stale@31min OK\n";
