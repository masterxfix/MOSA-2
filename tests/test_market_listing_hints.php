<?php
require __DIR__.'/../api/market_listing_hints.php';
use function Mosa2\ListingHints\venues;
$isin='NO0010081235';
function listing($code,$figi,$sector='Equity'){
    return ['marketSector'=>$sector,'exchCode'=>$code,'figi'=>$figi];
}
$doc=['request'=>['idType'=>'ID_ISIN','idValue'=>$isin],'mapping'=>['data'=>[
    listing('NO','BBG000C33229'),listing('NO','BBG000C33229'),
    listing('GR','BBG000R3X523'),listing('GF','BBG000R3X5W0'),
    listing('UN','invalid'),listing('GY','BBG000R3X5W0','Corp'),
]]];
if(array_column(venues($doc,$isin),'name')!==['Frankfurt','Oslo Børs']
    ||venues($doc,'DE000A0JBPG2')!==[])throw new RuntimeException('Listing hints');
echo "PASS deduplication, composite, sector, FIGI and ISIN binding\n";
require_once __DIR__.'/../scripts/market_collector/openfigi.php';
foreach ([
    ['CNE100000296',['1211','81211'],'hkex:1211'],
    ['CNE100006CQ4',['09880'],'hkex:9880'],
    ['KYG875721634',['700','00700','80700'],'hkex:700'],
    ['TEST',['700','701'],null], ['TEST',['00000','80700','ABC'],null],
] as [$isin,$tickers,$expected]) {
    $rows=array_map(static fn($ticker)=>listing('HK','BBG000BJ35N5')+['ticker'=>$ticker],$tickers);
    $rows[]=listing('US','BBG000BJ35N5')+['ticker'=>'999'];
    $rows[]=listing('HK','BBG000BJ35N5','Corp')+['ticker'=>'998'];
    $doc=['request'=>['idType'=>'ID_ISIN','idValue'=>$isin],'mapping'=>['data'=>$rows]];
    if (\Mosa2\MarketFiles\hongKongSymbols($doc,$isin)!==($expected===null?[]:[$expected])
        || \Mosa2\MarketFiles\hongKongSymbols($doc,'OTHER')!==[]) throw new RuntimeException('HK counter or identity');
}
echo "PASS ISIN to unique HKD counter, with multiple currencies and leading zeros\n";
