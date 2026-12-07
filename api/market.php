<?php
declare(strict_types=1);
require_once __DIR__.'/read_model.php';
require_once __DIR__.'/observations_read.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
if(($_SERVER['REQUEST_METHOD']??'GET')!=='GET'){http_response_code(405);header('Allow: GET');echo '{"status":"error"}';exit;}
$view=$_GET['view']??'current';
if(!is_string($view)||!in_array($view,['current','observations','best','registered'],true)){http_response_code(400);echo '{"status":"error"}';exit;}
try{
    // Fixed subscription-private location, outside every public document root.
    $path=dirname(__DIR__,2).'/mosa2-market-read-private/access.php';
    if(!is_file($path)||is_link($path)||(fileperms($path)&0077)!==0)throw new RuntimeException('private_config');
    $config=require $path;
    $pdo=new PDO($config['dsn'],$config['user'],$config['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,PDO::ATTR_TIMEOUT=>3]);
    unset($config['password']);
    $reader=$view!=='current'?'Mosa2\\ObservationRead\\read':'Mosa2\\MarketRead\\read';
    $now=(new DateTimeImmutable('now',new DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');
    $result=match($view){
        'best' => \Mosa2\ObservationRead\read($pdo,$config,$now,true),
        'registered' => \Mosa2\ObservationRead\read($pdo,$config,$now,true,true),
        default => $reader($pdo,$config,$now),
    };
    if($view==="registered"){
        require_once __DIR__."/market_day_volume.php";
        require_once __DIR__."/market_source_engine.php";
        $venues=require __DIR__."/market_reference_venues.php";
        $unreviewed=[];
        foreach($result["registered"] as $i=>$asset){
            if($asset["asset_class"]==="equity" && isset($venues[$asset["isin"]]))
                $result["registered"][$i]["reference_venue"]=$venues[$asset["isin"]];
            elseif($asset["asset_class"]==="equity")$unreviewed[]=$asset["isin"];
            if($asset["asset_class"]!=="equity" || preg_match("/\\b(?:ADR|GDR|ADS|depositary|depository|Hinterlegungsschein)\\b/iu",$asset["name"]))continue;
            $country=fixlabMosaMarketIdentityCountryCode($asset["isin"]);
            if($country!==null)$result["registered"][$i]["isin_country"]=$country;
        }
        $folder=dirname(__DIR__,2)."/private/mosa2-collector/periodic/state/market-evidence";
        require_once __DIR__."/market_listing_hints.php";
        $result["listing_hints"]=\Mosa2\ListingHints\lookup($pdo,$folder,$unreviewed);
        $time=new DateTimeImmutable($now,new DateTimeZone("UTC"));
        $result["volumes"]=\Mosa2\DayVolume\registered($pdo,$folder,$time);
        $result["venue_volumes"]=\Mosa2\DayVolume\reported($pdo,$folder,$time,array_column($result["registered"],"isin"));
        foreach($result["volumes"] as $isin=>$volume)$result["venue_volumes"][$isin][$volume["mic"]]=$volume;
        $result["daily_volumes"]=\Mosa2\DayVolume\totals($result["venue_volumes"],$time->setTimezone(new DateTimeZone("Europe/Berlin"))->format("Y-m-d"));
    }
    $pdo=null;echo json_encode($result,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
}catch(Throwable $error){http_response_code(503);echo '{"status":"error","message":"Marktdaten sind gerade nicht verfügbar."}';}
