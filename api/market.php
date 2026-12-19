<?php
declare(strict_types=1);
require_once __DIR__.'/read_model.php';
require_once __DIR__.'/observations_read.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
if(($_SERVER['REQUEST_METHOD']??'GET')!=='GET'){http_response_code(405);header('Allow: GET');echo '{"status":"error"}';exit;}
$view=$_GET['view']??'current';
if(!is_string($view)||!in_array($view,['current','observations','best','registered','detail','volume_rating','chart','week'],true)){http_response_code(400);echo '{"status":"error"}';exit;}
$back=$_GET['back']??'0';
if($view==='week'&&(!is_string($back)||!preg_match('/^(?:[0-9]|[1-4][0-9]|5[0-2])$/D',$back))){
    http_response_code(400);echo '{"status":"error"}';exit;
}
$isin=$_GET['isin']??null;
if(in_array($view,['detail','volume_rating','chart'],true)&&(!is_string($isin)||preg_match('/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/D',$isin)!==1)){
    http_response_code(400);echo '{"status":"error"}';exit;
}
try{
    // Fixed subscription-private location, outside every public document root.
    $path=dirname(__DIR__,2).'/mosa2-market-read-private/access.php';
    if(!is_file($path)||is_link($path)||(fileperms($path)&0077)!==0)throw new RuntimeException('private_config');
    $config=require $path;
    $pdo=new PDO($config['dsn'],$config['user'],$config['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,PDO::ATTR_TIMEOUT=>3]);
    unset($config['password']);
    $reader=$view!=='current'?'Mosa2\\ObservationRead\\read':'Mosa2\\MarketRead\\read';
    $now=(new DateTimeImmutable('now',new DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');
    $folder=dirname(__DIR__,2)."/private/mosa2-collector/periodic/state/market-evidence";
    $result=match($view){
        'week' => (static function()use($pdo,$now,$back){
            require_once __DIR__.'/market_week.php';
            return \Mosa2\MarketWeek\read($pdo,$now,(int)$back);
        })(),
        'chart' => \Mosa2\ObservationRead\chart($pdo,$isin,$now),
        'volume_rating' => (static function()use($pdo,$folder,$now,$isin){
            require_once __DIR__.'/market_day_volume.php';
            return ['status'=>'ok','isin'=>$isin,'rating'=>\Mosa2\DayVolume\rating($pdo,$folder,new DateTimeImmutable($now,new DateTimeZone('UTC')),$isin)];
        })(),
        'detail' => (static function()use($pdo,$folder,$now,$isin){
            require_once __DIR__.'/market_day_volume.php';
            return \Mosa2\DayVolume\detail($pdo,$folder,new DateTimeImmutable($now,new DateTimeZone('UTC')),$isin);
        })(),
        'best' => \Mosa2\ObservationRead\read($pdo,$config,$now,true),
        'registered' => \Mosa2\ObservationRead\read($pdo,$config,$now,true,true,
            ($_GET['portfolio_chart']??null)==='1',($_GET['portfolio_chart']??null)==='days'),
        default => $reader($pdo,$config,$now),
    };
    if($view==="registered"){
        require_once __DIR__."/market_source_engine.php";
        $venues=require __DIR__."/market_reference_venues.php";
        $unreviewed=[];
        require_once __DIR__.'/market_volume_batch.php';
        $seen=$_GET['volume_seen']??'';
        $result['volume']=\Mosa2\DayVolume\registeredRatings($pdo,$folder,new DateTimeImmutable($now,new DateTimeZone('UTC')),
            $result['registered'],is_string($seen)?$seen:'',true);
        foreach($result["registered"] as $i=>$asset){
            if($asset["asset_class"]==="equity" && isset($venues[$asset["isin"]]))
                $result["registered"][$i]["reference_venue"]=$venues[$asset["isin"]];
            elseif($asset["asset_class"]==="equity")$unreviewed[]=$asset["isin"];
            if($asset["asset_class"]!=="equity" || preg_match("/\\b(?:ADR|GDR|ADS|depositary|depository|Hinterlegungsschein)\\b/iu",$asset["name"]))continue;
            $country=fixlabMosaMarketIdentityCountryCode($asset["isin"]);
            if($country!==null)$result["registered"][$i]["isin_country"]=$country;
        }
        require_once __DIR__."/market_listing_hints.php";
        $result["listing_hints"]=\Mosa2\ListingHints\lookup($pdo,$folder,$unreviewed);
        // Historical display only. Do not mix it into the live reader or its calculations.
        try{
            require_once __DIR__.'/market_archive_price.php';
            \Mosa2\ArchivePrice\attach($pdo,$folder,new DateTimeImmutable($now,new DateTimeZone('UTC')),$result);
        }catch(Throwable){} // Always preserve the validated primary snapshot.
    }
    if($result===null){http_response_code(404);echo '{"status":"error"}';exit;}
    $pdo=null;echo json_encode($result,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
}catch(Throwable $error){http_response_code(503);echo '{"status":"error","message":"Marktdaten sind gerade nicht verfügbar."}';}
