<?php
require __DIR__.'/../api/market_provider_lab.php';
use function Mosa2\ProviderLab\inspect;
$map=['tradegate_bsx'=>['tradegate_quote','tradegate_trade'],'lang_schwarz'=>['lang_schwarz_search'],'boerse_frankfurt_api'=>['boerse_frankfurt_trade']];
foreach(range(1,7) as $mask){
    $keys=[];$expected=[];$sent=[];
    foreach(array_keys($map) as $i=>$key)if($mask&(1<<$i)){
        $keys[]=$key;array_push($expected,...$map[$key]);
    }
    $result=inspect('NL0012044747',static function($request)use(&$sent){
        $sent[]=$request['request_key'];
        return ['http_status'=>503,'body'=>''];
    },null,$keys);
    sort($expected);sort($sent);
    if($expected!==$sent||array_column($result['providers'],'key')!==$keys)throw new RuntimeException(json_encode([$keys,$sent]));
}
foreach([[],['unknown'],['tradegate_bsx','tradegate_bsx'],['baader'],['twelve_data'],[null]] as $bad){
    try{Mosa2\ProviderLab\selectedSources($bad);throw new RuntimeException('invalid selection accepted');}
    catch(InvalidArgumentException){}
}
echo "Provider isolation OK\n";
