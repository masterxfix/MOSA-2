<?php
/** Server-side collection and read-only store for the stock-market Fear & Greed laboratory. */
declare(strict_types=1);

namespace Mosa2\FearGreed;

use DateTimeImmutable;
use DateTimeInterface;
use DateTimeZone;
use Throwable;

const STORE_VERSION='m2_fear_greed_v1';
const SOURCE_URL='https://feargreedflow.com/api/fear-greed';
const STORE_FILE='m2_fear_greed.json';
const LOCK_FILE='m2_fear_greed.lock';
const FETCH_INTERVAL_SECONDS=3600;
const CACHE_STALE_SECONDS=7200;
const SOURCE_STALE_SECONDS=129600;
const HISTORY_LIMIT=720;
const MAX_RESPONSE_BYTES=1048576;

function indicatorDefinitions():array
{
    return [
        'market_momentum_sp500'=>'Marktdynamik S&P 500',
        'stock_price_strength'=>'Aktienstärke',
        'stock_price_breadth'=>'Marktbreite',
        'put_call_options'=>'Put-/Call-Optionen',
        'market_volatility_vix'=>'Marktvolatilität',
        'junk_bond_demand'=>'Nachfrage nach Hochzinsanleihen',
        'safe_haven_demand'=>'Nachfrage nach sicheren Häfen',
    ];
}

function rating(float $value):string
{
    if($value<25)return'Extreme Fear';
    if($value<45)return'Fear';
    if($value<56)return'Neutral';
    if($value<76)return'Greed';
    return'Extreme Greed';
}

function number(mixed $value):?float
{
    if(!is_int($value)&&!is_float($value))return null;
    $number=(float)$value;
    return is_finite($number)&&$number>=0&&$number<=100?$number:null;
}

function time(mixed $value,DateTimeImmutable $collectedAt):?string
{
    try{
        if(is_int($value)||is_float($value)){
            $milliseconds=(float)$value;
            if(!is_finite($milliseconds)||$milliseconds<946684800000||$milliseconds>4102444800000)return null;
            $seconds=(int)floor($milliseconds/1000);
            $time=(new DateTimeImmutable('@'.$seconds))->setTimezone(new DateTimeZone('UTC'));
        }elseif(is_string($value)&&preg_match('/^\d{4}-\d{2}-\d{2}T/',$value)&&strlen($value)<=80){
            $time=(new DateTimeImmutable($value))->setTimezone(new DateTimeZone('UTC'));
        }else return null;
    }catch(Throwable){return null;}
    if($time->getTimestamp()>$collectedAt->getTimestamp()+300)return null;
    return $time->format(DateTimeInterface::ATOM);
}

function sourceRating(mixed $value):?string
{
    if(!is_string($value))return null;
    return match(strtolower(trim($value))){
        'extreme fear'=>'Extreme Fear','fear'=>'Fear','neutral'=>'Neutral',
        'greed'=>'Greed','extreme greed'=>'Extreme Greed',default=>null,
    };
}

function parse(mixed $payload,DateTimeImmutable $collectedAt):array
{
    $invalid=['ok'=>false,'current'=>null,'error_code'=>'response_invalid'];
    $collectedAt=$collectedAt->setTimezone(new DateTimeZone('UTC'));
    if(!is_array($payload)||!is_array($payload['dates']??null)||!array_is_list($payload['dates'])||!is_array($payload['values']??null)||!array_is_list($payload['values'])||count($payload['dates'])<1||count($payload['dates'])!==count($payload['values'])||count($payload['values'])>5000||!is_array($payload['indicators']??null))return$invalid;
    $value=number($payload['values'][array_key_last($payload['values'])]);
    $sourceAsOf=time($payload['asOf']??null,$collectedAt);
    if($value===null||$sourceAsOf===null)return$invalid;
    $definitions=indicatorDefinitions();$indicators=[];
    foreach($definitions as$key=>$label){
        $source=$payload['indicators'][$key]??null;
        if(!is_array($source))return$invalid;
        $score=number($source['score']??null);
        $rating=sourceRating($source['rating']??null);
        $asOf=time($source['asOf']??null,$collectedAt);
        if($score===null||$rating===null||$asOf===null)return$invalid;
        $indicators[]=['key'=>$key,'label'=>$label,'score'=>$score,'rating'=>$rating,'source_as_of'=>$asOf];
    }
    $current=['value'=>$value,'rating'=>rating($value),'source_as_of'=>$sourceAsOf,'fetched_at'=>$collectedAt->format(DateTimeInterface::ATOM),'indicators'=>$indicators];
    return validateCurrent($current)?['ok'=>true,'current'=>$current,'error_code'=>null]:$invalid;
}

function validateIsoTime(mixed $value):bool
{
    if(!is_string($value)||strlen($value)>80)return false;
    try{$time=new DateTimeImmutable($value);}catch(Throwable){return false;}
    return $time->getOffset()===0&&$time->format(DateTimeInterface::ATOM)===$value;
}

function validateCurrent(mixed $current):bool
{
    if(!is_array($current)||array_keys($current)!==['value','rating','source_as_of','fetched_at','indicators'])return false;
    $value=number($current['value']);
    if($value===null||$current['rating']!==rating($value)||!validateIsoTime($current['source_as_of'])||!validateIsoTime($current['fetched_at'])||!is_array($current['indicators'])||!array_is_list($current['indicators'])||count($current['indicators'])!==7)return false;
    $definitions=indicatorDefinitions();$position=0;
    foreach($current['indicators']as$indicator){
        $expectedKey=array_keys($definitions)[$position++];
        if(!is_array($indicator)||array_keys($indicator)!==['key','label','score','rating','source_as_of']||$indicator['key']!==$expectedKey||$indicator['label']!==$definitions[$expectedKey]||number($indicator['score'])===null||!in_array($indicator['rating'],['Extreme Fear','Fear','Neutral','Greed','Extreme Greed'],true)||!validateIsoTime($indicator['source_as_of']))return false;
    }
    return true;
}

function validateHistoryPoint(mixed $point):bool
{
    if(!is_array($point)||array_keys($point)!==['fetched_at','source_as_of','value','rating'])return false;
    $value=number($point['value']);
    return $value!==null&&$point['rating']===rating($value)&&validateIsoTime($point['fetched_at'])&&validateIsoTime($point['source_as_of']);
}

function emptyStore():array
{
    return ['contract_version'=>STORE_VERSION,'last_attempt_at'=>null,'last_success_at'=>null,'last_error_code'=>null,'current'=>null,'history'=>[]];
}

function validateStore(mixed $store):bool
{
    if (is_array($store) && array_key_exists('transport_version', $store)) {
        if ($store['transport_version'] !== 1) return false;
        unset($store['transport_version']);
    }
    if(!is_array($store)||array_keys($store)!==['contract_version','last_attempt_at','last_success_at','last_error_code','current','history']||$store['contract_version']!==STORE_VERSION)return false;
    foreach(['last_attempt_at','last_success_at']as$key)if($store[$key]!==null&&!validateIsoTime($store[$key]))return false;
    if($store['last_error_code']!==null&&!in_array($store['last_error_code'],['transport_unavailable','source_unreachable','source_http_error','response_too_large','response_invalid','store_write_failed'],true))return false;
    if($store['current']!==null&&!validateCurrent($store['current']))return false;
    if(!is_array($store['history'])||!array_is_list($store['history'])||count($store['history'])>HISTORY_LIMIT)return false;
    $previous='';foreach($store['history']as$point){if(!validateHistoryPoint($point)||strcmp($point['fetched_at'],$previous)<0)return false;$previous=$point['fetched_at'];}
    return ($store['current']===null)===($store['last_success_at']===null);
}

function storePath(string $root):?string
{
    return realpath($root) === $root && is_dir($root) ? $root.DIRECTORY_SEPARATOR.STORE_FILE : null;
}

function readStore(string $root):array
{
    $path=storePath($root);
    if($path===null)return[];
    if(!file_exists($path))return emptyStore();
    if(!is_file($path)||is_link($path)||!is_readable($path)||filesize($path)===false||filesize($path)>1048576)return[];
    try{$decoded=json_decode((string)file_get_contents($path),true,32,JSON_THROW_ON_ERROR);}catch(Throwable){return[];}
    return validateStore($decoded)?$decoded:[];
}

function writeStore(string $root,array $store):bool
{
    $path=storePath($root);
    if($path===null||!validateStore($store)||is_link($path)||is_dir($path))return false;
    $temporary=$path.'.tmp';
    if(is_link($temporary)||is_dir($temporary))return false;
    try{$json=json_encode($store,JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR).PHP_EOL;}catch(Throwable){return false;}
    if(strlen($json)>1048576||file_put_contents($temporary,$json,LOCK_EX)===false)return false;
    try{$check=json_decode((string)file_get_contents($temporary),true,32,JSON_THROW_ON_ERROR);}catch(Throwable){@unlink($temporary);return false;}
    if(!validateStore($check)||!rename($temporary,$path)){@unlink($temporary);return false;}
    return true;
}

function transport():array
{
    if(!function_exists('curl_init'))return streamTransport();
    $body='';$tooLarge=false;$handle=curl_init(SOURCE_URL);
    $options=[CURLOPT_RETURNTRANSFER=>false,CURLOPT_FOLLOWLOCATION=>false,CURLOPT_CONNECTTIMEOUT=>5,CURLOPT_TIMEOUT=>15,CURLOPT_ENCODING=>'',CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,CURLOPT_HTTPHEADER=>['Accept: application/json','User-Agent: M2-Market-Sentiment/1.0'],CURLOPT_WRITEFUNCTION=>static function($unused,string$chunk)use(&$body,&$tooLarge):int{$length=strlen($chunk);if(strlen($body)+$length>MAX_RESPONSE_BYTES){$tooLarge=true;return 0;}$body.=$chunk;return$length;}];
    if(defined('CURLOPT_PROTOCOLS'))$options[CURLOPT_PROTOCOLS]=CURLPROTO_HTTPS;
    curl_setopt_array($handle,$options);$executed=curl_exec($handle);$status=(int)curl_getinfo($handle,CURLINFO_HTTP_CODE);$contentType=(string)curl_getinfo($handle,CURLINFO_CONTENT_TYPE);$errno=curl_errno($handle);curl_close($handle);
    if($tooLarge)return['ok'=>false,'payload'=>null,'error_code'=>'response_too_large'];
    if($executed!==true||$errno!==0)return['ok'=>false,'payload'=>null,'error_code'=>'source_unreachable'];
    if($status<200||$status>=300)return['ok'=>false,'payload'=>null,'error_code'=>'source_http_error'];
    if(!str_starts_with(strtolower($contentType),'application/json'))return['ok'=>false,'payload'=>null,'error_code'=>'response_invalid'];
    try{$payload=json_decode($body,true,64,JSON_THROW_ON_ERROR);}catch(Throwable){return['ok'=>false,'payload'=>null,'error_code'=>'response_invalid'];}
    return['ok'=>true,'payload'=>$payload,'error_code'=>null];
}

function streamTransport():array
{
    if(!filter_var(ini_get('allow_url_fopen'),FILTER_VALIDATE_BOOL)||!in_array('https',stream_get_wrappers(),true))return['ok'=>false,'payload'=>null,'error_code'=>'transport_unavailable'];
    $context=stream_context_create(['http'=>['method'=>'GET','header'=>"Accept: application/json\r\nUser-Agent: M2-Market-Sentiment/1.0\r\nConnection: close\r\n",'timeout'=>15,'follow_location'=>0,'max_redirects'=>0,'ignore_errors'=>true,'protocol_version'=>1.1],'ssl'=>['verify_peer'=>true,'verify_peer_name'=>true]]);
    $stream=@fopen(SOURCE_URL,'rb',false,$context);if($stream===false)return['ok'=>false,'payload'=>null,'error_code'=>'source_unreachable'];
    $body=stream_get_contents($stream,MAX_RESPONSE_BYTES+1);$metadata=stream_get_meta_data($stream);fclose($stream);
    if(!is_string($body))return['ok'=>false,'payload'=>null,'error_code'=>'source_unreachable'];
    if(strlen($body)>MAX_RESPONSE_BYTES)return['ok'=>false,'payload'=>null,'error_code'=>'response_too_large'];
    $status=0;$contentType='';foreach(is_array($metadata['wrapper_data']??null)?$metadata['wrapper_data']:[]as$header){if(preg_match('/^HTTP\/\S+\s+(\d{3})/i',$header,$match)===1)$status=(int)$match[1];elseif(str_starts_with(strtolower($header),'content-type:'))$contentType=trim(substr($header,13));}
    if($status<200||$status>=300)return['ok'=>false,'payload'=>null,'error_code'=>'source_http_error'];
    if(!str_starts_with(strtolower($contentType),'application/json'))return['ok'=>false,'payload'=>null,'error_code'=>'response_invalid'];
    try{$payload=json_decode($body,true,64,JSON_THROW_ON_ERROR);}catch(Throwable){return['ok'=>false,'payload'=>null,'error_code'=>'response_invalid'];}
    return['ok'=>true,'payload'=>$payload,'error_code'=>null];
}

function collect(string $root,?callable $transport=null,?DateTimeImmutable $now=null,?callable $onPayload=null):array
{
    $now=($now??new DateTimeImmutable('now',new DateTimeZone('UTC')))->setTimezone(new DateTimeZone('UTC'));
    $base=['ok'=>false,'safe'=>false,'exit_code'=>1,'outcome'=>'failed','external_fetch_executed'=>false,'external_request_count'=>0,'state_written'=>false,'value'=>null,'rating'=>null,'source_as_of'=>null,'collected_at'=>$now->format(DateTimeInterface::ATOM),'error_code'=>null];
    $path=storePath($root);if($path===null)return array_replace($base,['error_code'=>'store_write_failed']);
    $lockPath=dirname($path).DIRECTORY_SEPARATOR.LOCK_FILE;
    if(is_link($lockPath)||is_dir($lockPath))return array_replace($base,['error_code'=>'store_write_failed']);
    $lock=@fopen($lockPath,'c');if(!is_resource($lock)||!flock($lock,LOCK_EX|LOCK_NB)){if(is_resource($lock))fclose($lock);return array_replace($base,['outcome'=>'skipped_locked','safe'=>true,'ok'=>true,'exit_code'=>0]);}
    try{
        $store=readStore($root);if(!validateStore($store))return array_replace($base,['error_code'=>'store_write_failed']);
        // The first release failed before making an HTTP request. Preserve its diagnostic
        // until the corrected transport has recorded its first real attempt.
        $neverRequested = !isset($store['transport_version']) && $store['current'] === null
            && $store['last_error_code'] === 'source_unreachable';
        $ny=$now->setTimezone(new DateTimeZone('America/New_York'));
        $interval=$onPayload && $ny->format('N')<=5 && $ny->format('H:i')>='09:30' && $ny->format('H:i')<='18:00' ? 900 : FETCH_INTERVAL_SECONDS;
        $attempt=$root.'/m2_vix_readings.attempt';
        $release=basename(dirname(__DIR__,2));
        $first=$onPayload && (!is_file($attempt) || file_get_contents($attempt)!==$release);
        if(!$neverRequested && !$first && $store['last_attempt_at']!==null) {
            $last=new DateTimeImmutable($store['last_attempt_at']);
            if($now->getTimestamp()-$last->getTimestamp()<$interval)
                return array_replace($base,['ok'=>true,'safe'=>true,'exit_code'=>0,'outcome'=>'skipped_fresh','error_code'=>null]);
        }
        if($first)file_put_contents($attempt,$release,LOCK_EX);
        $base['external_fetch_executed']=true;$base['external_request_count']=1;
        try{$response=$transport === null ? transport() : $transport();}catch(Throwable){$response=['ok'=>false,'payload'=>null,'error_code'=>'source_unreachable'];}
        $store['transport_version']=1;
        $store['last_attempt_at']=$now->format(DateTimeInterface::ATOM);
        if(($response['ok']??false)===true){
            if($onPayload) {
                try { $onPayload($response['payload'],$now->getTimestamp()); } catch(Throwable) { /* isolate the companion feed */ }
            }
            $parsed=parse($response['payload']??null,$now);
            if($parsed['ok']){
                $current=$parsed['current'];$point=['fetched_at'=>$current['fetched_at'],'source_as_of'=>$current['source_as_of'],'value'=>$current['value'],'rating'=>$current['rating']];
                $history=[];foreach($store['history']as$existing)if($existing['fetched_at']!==$point['fetched_at'])$history[]=$existing;$history[]=$point;usort($history,static fn(array$a,array$b):int=>strcmp($a['fetched_at'],$b['fetched_at']));
                $store['last_success_at']=$current['fetched_at'];$store['last_error_code']=null;$store['current']=$current;$store['history']=array_slice($history,-HISTORY_LIMIT);
                if(!writeStore($root,$store))return array_replace($base,['error_code'=>'store_write_failed']);
                return array_replace($base,['ok'=>true,'safe'=>true,'exit_code'=>0,'outcome'=>'stored','state_written'=>true,'value'=>$current['value'],'rating'=>$current['rating'],'source_as_of'=>$current['source_as_of'],'error_code'=>null]);
            }
            $response=$parsed;
        }
        $error=is_string($response['error_code']??null)&&in_array($response['error_code'],['transport_unavailable','source_unreachable','source_http_error','response_too_large','response_invalid'],true)?$response['error_code']:'response_invalid';
        $store['last_error_code']=$error;
        if(!writeStore($root,$store))return array_replace($base,['error_code'=>'store_write_failed']);
        return array_replace($base,['outcome'=>'fetch_failed','safe'=>true,'state_written'=>true,'error_code'=>$error]);
    }finally{flock($lock,LOCK_UN);fclose($lock);}
}
