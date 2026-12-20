<?php
declare(strict_types=1);
require dirname(__DIR__).'/scripts/lab/yahoo_daily.php';
require dirname(__DIR__).'/api/market_sources.php';
use function Mosa2\Lab\YahooDaily\{missingFields, supplement};
use function Mosa2\MarketSources\{catalog, scheduled, providerOf};

$count = 0;
function checkDaily(bool $ok, string $test): void {
    global $count;
    if (!$ok) throw new RuntimeException($test);
    ++$count;
}
foreach ([catalog(), scheduled(true, true)] as $sources) {
    checkDaily(!preg_grep('/yahoo/i', array_keys($sources)), 'Yahoo in runtime');
}
checkDaily(providerOf('yahoo_finance_chart') === null, 'Yahoo request registered');
$t = ['isin'=>'US46222L1089','symbol'=>'IONQ','exchange'=>'NYQ','scope'=>'us_listing_daily',
    'session_date'=>'2026-12-18','closed'=>true,'values'=>[],
    'coverage'=>['volume'=>'unavailable','close'=>'unavailable']];
$m = ['request'=>['idType'=>'ID_ISIN','idValue'=>$t['isin']],
    'mapping'=>['data'=>[['marketSector'=>'Equity','exchCode'=>'US','ticker'=>'IONQ']]]];
$r = ['meta'=>['symbol'=>'IONQ','exchangeName'=>'NYQ','instrumentType'=>'EQUITY','currency'=>'USD',
    'exchangeTimezoneName'=>'America/New_York','dataGranularity'=>'1d'],
    'timestamp'=>[strtotime('2026-12-17 14:30 UTC'),strtotime('2026-12-18 14:30 UTC')],
    'indicators'=>['quote'=>[['volume'=>[111,222],'close'=>[10,12.5]]]]];
function chartFixture(array $r): array { return ['chart'=>['result'=>[$r],'error'=>null]]; }
$p = chartFixture($r);
$a = supplement($t,$m,$p);
checkDaily(($a['volume']['value']??null)===222 && ($a['close']['value']??null)===12.5
    && $a['close']['unit']==='USD' && $a['volume']['source']==='yahoo_finance_chart','daily fields');
foreach ([0,123] as $v) {
    checkDaily(array_keys(supplement(['values'=>['volume'=>$v]]+$t,$m,$p))===['close'],'protect volume');
}
checkDaily(missingFields(['values'=>['close'=>10,'volume'=>0]]+$t,$m)===[], 'complete');
foreach (['unknown','timeout','available','pending',null] as $status) {
    checkDaily(missingFields(['coverage'=>['close'=>$status]]+$t,$m)===[], 'no confirmed gap');
}
foreach (['XNAS','gettex','monthly','tradegate'] as $scope) {
    checkDaily(supplement(['scope'=>$scope]+$t,$m,$p)===[], 'wrong scope');
}
foreach ([['closed'=>false],['session_date'=>'2026-12-19'],['isin'=>'NL0012044747'],
          ['symbol'=>'OTHER'],['values'=>null]] as $change) {
    checkDaily(supplement($change+$t,$m,$p)===[], 'target mismatch');
}
$ambiguous=$m;
$ambiguous['mapping']['data'][]=['ticker'=>'OTHER']+$m['mapping']['data'][0];
checkDaily(supplement($t,$ambiguous,$p)===[], 'multiple symbols');
foreach (['symbol'=>'OTHER','exchangeName'=>'NMS','currency'=>'EUR','instrumentType'=>'ETF',
          'dataGranularity'=>'1mo','exchangeTimezoneName'=>'UTC'] as $k=>$v) {
    $b=$r;
    $b['meta'][$k]=$v;
    checkDaily(supplement($t,$m,chartFixture($b))===[], $k);
}
foreach ([null,-1,1.2,'222',0] as $v) {
    $b=$r;
    $b['indicators']['quote'][0]['volume'][1]=$v;
    $out=supplement($t,$m,chartFixture($b));
    checkDaily(isset($out['close']) && ($out['volume']['value']??null)===($v===0?0:null), 'volume type');
}
$b=$r;
$b['indicators']['quote'][0]['close']=[10];
checkDaily(array_keys(supplement($t,$m,chartFixture($b)))===['volume'], 'short series');
$b=$r;
$b['timestamp'][0]=$r['timestamp'][1];
checkDaily(supplement($t,$m,chartFixture($b))===[], 'duplicate session');
$b['timestamp'][0]=$r['timestamp'][0];
$b['timestamp'][1]=strtotime('2026-12-18 01:00 UTC');
checkDaily(supplement($t,$m,chartFixture($b))===[], 'previous date in New York');
$p['chart']['error']=['code'=>'failed'];
checkDaily(supplement($t,$m,$p)===[], 'error');
echo "PASS $count offline checks\n";
