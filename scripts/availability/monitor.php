<?php
declare(strict_types=1);
namespace Mosa2\Availability;

// Private CLI worker. Never accept a target from the browser or command line.
function measure(): array {
    $ch=curl_init('https://nelhydrogen.com/media-center/');
    curl_setopt_array($ch,[
        CURLOPT_NOBODY=>true, CURLOPT_FOLLOWLOCATION=>false,
        CURLOPT_CONNECTTIMEOUT_MS=>6000, CURLOPT_TIMEOUT_MS=>8000,
        CURLOPT_USERAGENT=>'MOSA2-Availability/1.0', CURLOPT_RETURNTRANSFER=>true
    ]);
    $ok=curl_exec($ch)!==false;
    $code=$ok?(int)curl_getinfo($ch,CURLINFO_RESPONSE_CODE):0;
    $retry=max(0,(int)curl_getinfo($ch,CURLINFO_RETRY_AFTER));
    $ms=(int)round(curl_getinfo($ch,CURLINFO_TOTAL_TIME)*1000);
    $kind=match(true){
        !$ok && curl_errno($ch)===CURLE_OPERATION_TIMEDOUT=>'timeout',
        !$ok=>'connection',
        $code===200=>'ok',
        $code===429=>'limited',
        in_array($code,[401,403],true)=>'blocked',
        in_array($code,[405,501],true)=>'unsupported',
        $code>=500=>'server',
        $code>=300 && $code<400=>'redirect',
        default=>'unexpected'
    };
    return compact('code','kind','ms','retry');
}

function advance(array $old, array $m, int $at): array {
    $kind=$m['kind'];
    $failure=in_array($kind,['timeout','connection','server'],true);
    $continued=$failure && ($old['count']??0)>0 && $at-$old['at']<=45;
    $count=$failure?($continued?$old['count']+1:1):0;
    $since=$continued?$old['since']:$at;
    $pause=max($m['retry'],match($kind){
        'limited'=>300,'blocked','unsupported'=>3600,default=>0
    });
    $next=$pause>0?$at+$pause:0;
    $events=$old['events']??[];
    if($kind!=='ok' || (isset($old['kind']) && $old['kind']!=='ok')){
        $events[]=[$at,$kind,$m['code'],$m['ms']];
    }
    return compact('at','count','since','next')+['events'=>array_slice($events,-120),
        'kind'=>$kind,'code'=>$m['code'],'ms'=>$m['ms']];
}

function tick(string $dir, int $at, callable $probe): void {
    $file=$dir.'/nel.json';
    $old=is_file($file)?json_decode(file_get_contents($file),true,32,JSON_THROW_ON_ERROR):[];
    if($at<($old['next']??0) || $at-($old['at']??0)<28)return;
    $row=advance($old,$probe(),$at);
    $json=json_encode($row,JSON_THROW_ON_ERROR);
    if(file_put_contents($file.'.tmp',$json)!==strlen($json) || !rename($file.'.tmp',$file))
        throw new \RuntimeException('Cannot publish measurement');
}

if(PHP_SAPI==='cli' && realpath($_SERVER['SCRIPT_FILENAME'])===__FILE__){
    if($argc!==2 || $argv[1]!=='--run')exit(2);
    umask(0077);
    $dir=__DIR__.'/data';
    if(!is_dir($dir) && !mkdir($dir,0700) && !is_dir($dir))exit(1);
    $lock=fopen($dir.'/monitor.lock','c');
    if(!$lock)exit(1);
    if(!flock($lock,LOCK_EX|LOCK_NB))exit(0);
    $start=time();
    tick($dir,$start,__NAMESPACE__.'\\measure');
    time_sleep_until(max(microtime(true)+0.01,$start+30));
    tick($dir,time(),__NAMESPACE__.'\\measure');
}
