<?php
declare(strict_types=1);
namespace Mosa2\Availability;

// Private CLI worker. Never accept a target from the browser or command line.
const TARGETS=[
    'nel'=>'https://nelhydrogen.com/media-center/',
    'rhm'=>'https://www.rheinmetall.com/de/media/pressemitteilungen',
    'ionq'=>'https://www.ionq.com/news',
    'drone'=>'https://www.droneshield.com/media/press-releases/',
    'max'=>'https://www.maxpowermining.com/news/'
];
const AGENT='MOSA2-Availability/1.0';

function retryDelay(string $header,int $now): int {
    if(!preg_match('/^Retry-After:\\s*(.+)$/i',trim($header),$match))return 0;
    $value=trim($match[1]);
    return preg_match('/^[0-9]+$/D',$value)?min(2147483647,(int)$value):max(0,(int)strtotime($value)-$now);
}

function measure(string $id): array {
    $start=microtime(true);
    $code=$retry=0;
    $timeout=false;
    if(function_exists('curl_init')){
        $ch=curl_init(TARGETS[$id]);
        curl_setopt_array($ch,[
            CURLOPT_NOBODY=>true, CURLOPT_FOLLOWLOCATION=>false,
            CURLOPT_CONNECTTIMEOUT_MS=>4500, CURLOPT_TIMEOUT_MS=>5000,
            CURLOPT_USERAGENT=>AGENT, CURLOPT_RETURNTRANSFER=>true,
            CURLOPT_HEADERFUNCTION=>static function($ch,string $line)use(&$retry):int{
                $retry=max($retry,retryDelay($line,time()));
                return strlen($line);
            }
        ]);
        $ok=curl_exec($ch)!==false;
        $timeout=curl_errno($ch)===CURLE_OPERATION_TIMEDOUT;
        if($ok)$code=(int)curl_getinfo($ch,CURLINFO_RESPONSE_CODE);
    }else{
        $ctx=stream_context_create(['http'=>['method'=>'HEAD','timeout'=>5,
            'ignore_errors'=>true,'follow_location'=>0,'user_agent'=>AGENT,
            'header'=>"Connection: close\\r\\n"],'ssl'=>['verify_peer'=>true,'verify_peer_name'=>true]]);
        $stream=@fopen(TARGETS[$id],'rb',false,$ctx);
        if($stream){
            $headers=stream_get_meta_data($stream)['wrapper_data']??[];
            fclose($stream);
            foreach($headers as $line){
                if(preg_match('~^HTTP/\\S+ (\\d{3})~',$line,$m))$code=(int)$m[1];
                $retry=max($retry,retryDelay($line,time()));
            }
        }
        $ok=$code>0;
        $timeout=!$ok && microtime(true)-$start>=5;
    }
    $ms=(int)round((microtime(true)-$start)*1000);
    $kind=match(true){
        !$ok && $timeout=>'timeout',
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

function tick(string $dir, int $at, callable $probe, string $id='nel'): void {
    if(!isset(TARGETS[$id]))throw new \InvalidArgumentException();
    $file=$dir.'/'.$id.'.json';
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
    for($round=0;$round<2;$round++){
        foreach(array_keys(TARGETS) as $i=>$id){
            $due=$start+30*$round+6*$i;
            if($due>microtime(true))time_sleep_until($due);
            if(time()>$due+3)continue;
            try{
                tick($dir,time(),static fn()=>measure($id),$id);
            }catch(\Throwable){
                // A failed state write must not interrupt the other companies.
                error_log('M2 press monitor failed: '.$id);
            }
        }
    }
}
