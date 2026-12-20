<?php
declare(strict_types=1);
require __DIR__.'/../api/market_archive_price.php';
use function Mosa2\ArchivePrice\attachHongKong;

$file=tempnam(sys_get_temp_dir(),'hk-test-');
try{
    $id='CNE100006CQ4';
    $now=new DateTimeImmutable('2026-12-21T01:47:23Z');
    $point=['session'=>'2026-12-21','market_at'=>strtotime('2026-12-21T01:31Z'),'price'=>'76.55','observed'=>$now->getTimestamp()];
    $close=['session'=>'2026-12-18','price'=>'79','observed'=>strtotime('2026-12-18T09:00Z')];
    $read=static function($minute,$daily,$clock)use($file,$id){
        file_put_contents($file,json_encode([$id=>compact('daily','minute')+['symbol'=>'hkex:9880']]));
        $view=['registered'=>[['isin'=>$id],['isin'=>'NL0012044747']],'items'=>[['price'=>9]]];
        attachHongKong($file,$clock,$view);
        if(isset($view['registered'][1]['hong_kong'])||$view['items']!==[['price'=>9]])throw new Exception('isolation');
        return $view['registered'][0]['hong_kong']??[];
    };
    $quote=$read($point,$close,$now);
    if($quote['age']!==16||$quote['price']!==76.55||$quote['symbol']!=='9880')throw new Exception('minute');
    if($read($point,$close,$now->modify('-1 minute'))['price']!==79.0)throw new Exception('future');
    if($read($point,null,$now->modify('+1 day')))throw new Exception('stale minute');
    $end=new DateTimeImmutable('2026-12-21T08:30Z');
    $final=['session'=>'2026-12-21','price'=>'78','observed'=>$end->getTimestamp()];
    if($read($point,$final,$end)['kind']!=='daily')throw new Exception('closing preference');
    echo "RESULT HK display OK\n";
}finally{unlink($file);}
