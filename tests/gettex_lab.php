<?php
require __DIR__.'/../api/market_provider_lab.php';
use function Mosa2\ProviderLab\gettexReview;
use function Mosa2\ProviderLab\splitLabKeys;
foreach([['gettex'],['gettex','tradegate_bsx'],['lang_schwarz']] as $keys){
    [$quotes,$want]=splitLabKeys($keys);
    if($want!==in_array('gettex',$keys,true)||$quotes!==array_values(array_diff($keys,['gettex'])))throw new RuntimeException('selection');
}
foreach([[],['gettex','gettex'],['baader','gettex']] as $keys){
    try{splitLabKeys($keys);throw new RuntimeException('invalid selection');}catch(InvalidArgumentException){}
}
$fixture=['http'=>200,'complete'=>true,'ms'=>10,'bytes'=>40];
$calls=[];
$r=gettexReview('NL0012044747',static function($url)use(&$calls,$fixture){
    $calls[]=$url;
    $link='https://erdk.bayerische-boerse.de:8000/delayed-data/MUNC-MUND/posttrade/posttrade.20261218.22.00.mund.csv.gz';
    return $fixture+['body'=>str_contains($url,'posttrade')?$link.' '.$link:'Dateiname<script>62,50</script>'];
});
if(count($calls)!==3||$r['posttrade']['mund']!==1||$r['pretrade']['munc']!==0||$r['stock']['price_format']||isset($r['stock']['body']))throw new RuntimeException('catalog');
$r=gettexReview('NL0012044747',static fn($url)=>['http'=>429,'body'=>'blocked']+$fixture);
if(count($r)!==1||$r['stock']['ok'])throw new RuntimeException('stop');
