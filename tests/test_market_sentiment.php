<?php
declare(strict_types=1);

require_once __DIR__.'/../scripts/market_collector/fear_greed.php';
require_once __DIR__.'/../api/market_sentiment.php';
use function Mosa2\FearGreed\{rating, collect, indicatorDefinitions};
use function Mosa2\MarketSentiment\snapshot;

function expect($ok) { if (!$ok) throw new RuntimeException('Unexpected index state'); }
foreach ([[0,'Extreme Fear'],[24.99,'Extreme Fear'],[25,'Fear'],[44.99,'Fear'],[45,'Neutral'],[55.99,'Neutral'],[56,'Greed'],[75.99,'Greed'],[76,'Extreme Greed'],[100,'Extreme Greed']] as [$score,$band]) {
    expect(rating($score) === $band);
}
$dir = sys_get_temp_dir().DIRECTORY_SEPARATOR.'m2-sentiment-'.bin2hex(random_bytes(6));
mkdir($dir,0700);
$dir = realpath($dir);
$file = $dir.DIRECTORY_SEPARATOR.\Mosa2\FearGreed\STORE_FILE;
$now = new DateTimeImmutable('2026-12-08T15:00:00Z');
$payload = ['dates'=>['2026-12-08'],'values'=>[32.4],'asOf'=>$now->format('c')];
foreach (indicatorDefinitions() as $key=>$name) $payload['indicators'][$key] = ['score'=>32.4,'rating'=>'fear','asOf'=>$payload['asOf']];
$fetch = static fn()=>['ok'=>true,'payload'=>$payload];
try {
    expect(snapshot($file,$now->getTimestamp())['status'] === 'unavailable');
    $legacy = \Mosa2\FearGreed\emptyStore();
    $legacy['last_attempt_at'] = $now->format('c');
    $legacy['last_error_code'] = 'source_unreachable';
    expect(\Mosa2\FearGreed\writeStore($dir,$legacy));
    expect(collect($dir,$fetch,$now)['outcome'] === 'stored');
    expect(collect($dir,static function(){ throw new LogicException(); },$now->modify('+59 minutes'))['outcome'] === 'skipped_fresh');
    $point = snapshot($file,$now->getTimestamp());
    expect($point['value'] === 32.4 && $point['rating'] === 'Fear' && $point['status'] === 'current');
    expect(snapshot($file,$now->modify('+121 minutes')->getTimestamp())['status'] === 'stale');
    unset($payload['indicators']['safe_haven_demand']);
    expect(collect($dir,static fn()=>['ok'=>true,'payload'=>$payload],$now->modify('+1 hour'))['outcome'] === 'fetch_failed');
    $point = snapshot($file,$now->modify('+1 hour')->getTimestamp());
    expect($point['value'] === 32.4 && $point['status'] === 'fetch_failed');
    // Simulate repeated fetches, a correction and a missing source timestamp.
    $stored = json_decode(file_get_contents($file), true);
    $prior = $now->modify('-1 day');
    $stored['history'] = [
        ['fetched_at'=>$now->format('c'), 'source_as_of'=>$prior->format('c'), 'value'=>41],
        ['fetched_at'=>$now->format('c'), 'source_as_of'=>$prior->format('c'), 'value'=>0],
        ['fetched_at'=>$now->format('c'), 'value'=>99],
        ['source_as_of'=>$now->modify('+1 day')->format('c'), 'value'=>15],
        ['source_as_of'=>$now->format('c'), 'value'=>33],
    ];
    file_put_contents($file, json_encode($stored));
    $result = snapshot($file,$now->getTimestamp(),true);
    expect($result['history_basis'] === 'source_as_of');
    expect($result['history'] === [[$prior->getTimestamp(),0],[$now->getTimestamp(),32.4]]);
    expect(!isset(snapshot($file,$now->getTimestamp())['history']));
} finally {
    foreach (glob($dir.DIRECTORY_SEPARATOR.'*') as $path) unlink($path);
    rmdir($dir);
}
echo "M2 index boundaries, timing, validation and readback passed\n";

require_once __DIR__.'/../scripts/market_collector/vix_daily.php';
mkdir($dir,0700);
try {
    $payload=['indicators'=>['market_volatility_vix'=>[
        'asOf'=>1797260866000,'dates'=>['2026-12-11','2026-12-14'],'values'=>[23.25,22.56],'score'=>50]]];
    $store=static fn($p)=>\Mosa2\VixCollector\storeReading($dir,$p,1797261800);
    expect($store($payload)==='stored');
    expect($store($payload)==='unchanged');
    $file=$dir.'/m2_vix_readings.json';
    expect(\Mosa2\MarketVix\minutes($file,1797261800,true)['points']===[[1797260866,22.56]]);
    $v=&$payload['indicators']['market_volatility_vix'];
    $v['values'][1]=22.61;
    expect($store($payload)==='conflict');
    $v['asOf']+=900000;
    expect($store($payload)==='stored');
    $v['asOf']+=900000;
    expect($store($payload)==='outside_session');
    expect(count(\Mosa2\MarketVix\minutes($file,1797261800,true)['points'])===2);
    echo "VIX source clock, raw value and deduplication passed\n";
} finally {
    foreach (glob($dir.'/*') as $path) unlink($path);
    rmdir($dir);
}
