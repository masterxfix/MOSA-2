<?php
declare(strict_types=1);
namespace Mosa2\MarketForecast;
use DateTimeImmutable as Date;
use DateTimeZone as Zone;
use RuntimeException;
use function Mosa2\MarketClock\germanSession;
require_once __DIR__.'/market_clock.php';

const PILOTS=['DE000A0JBPG2','US67066G1040'];
const MODEL='eur-log-rms-10-v1';

function enabled(string $isin,array $server):bool {
    return in_array($isin,PILOTS,true) && ($server['HTTP_X_M2_FORECAST']??'')==='week'
        && ($server['HTTPS']??'')==='on' && ($server['SERVER_NAME']??'')==='mosa2-test.scharwerk.de'
        && in_array($server['HTTP_HOST']??'',['mosa2-test.scharwerk.de','mosa2-test.scharwerk.de:443'],true)
        && is_string($server['REMOTE_USER']??null) && $server['REMOTE_USER']!=='';
}

function berlin(int $time):Date {
    return (new Date('@'.$time))->setTimezone(new Zone('Europe/Berlin'));
}

// Exactly ten regular sessions BEFORE the week, never backfill a missing date.
function history(array $days,Date $monday):?array {
    $prices=[];$missing=[];
    $d=$monday;
    while(count($prices)+count($missing)<10){
        $d=$d->modify('-1 day');
        $key=$d->format('Y-m-d');
        $session=germanSession($key);
        if($session===null)return null;
        if(!$session)continue;
        $past=$days[$key]??[];
        if($past){
            [$time,$value]=$past[array_key_last($past)];
            $local=berlin($time);
            if($local->format('Y-m-d')===$key && $local->format('Hi')>='2100' && $value>0 && is_finite($value)){
                $prices[]=$value;
                continue;
            }
        }
        $missing[]=$key;
    }
    return ['prices'=>$prices,'missing'=>array_reverse($missing)];
}

// Earliest possible start, conditional on all still-open daily closes arriving.
// Only a calendar estimate. No synthetic price enters a training window.
function earliestStart(array $days,Date $now):?string {
    $today=$now->format('Y-m-d');
    $monday=$now->modify('monday next week');
    for($i=0;$i<5;$i++,$monday=$monday->modify('+7 days')){
        $basis=history($days,$monday);
        if($basis===null)return null;
        if($basis['missing'] && min($basis['missing'])<$today)continue;
        $sessions=[];
        for($n=0;$n<5;$n++){
            $key=$monday->modify("+$n days")->format('Y-m-d');
            $open=germanSession($key);
            if($open===null)return null;
            if($open)$sessions[]=$key;
        }
        if(count($sessions)>=2)return $sessions[0];
    }
    return null;
}

// All inputs are server-side, unthinned EUR observations, in ascending market time.
function project(string $isin,array $days,Date $now):array {
    $day=$now->format('Y-m-d');
    if(germanSession($day)===null)return ['status'=>'calendar'];
    if(!germanSession($day))return ['status'=>'closed'];
    if(!in_array($isin,PILOTS,true))return ['status'=>'unavailable'];
    $basis=history($days,$now->modify('monday this week'));
    if($basis===null)return ['status'=>'calendar'];
    if($basis['missing'])return ['status'=>'history','isin'=>$isin,'available'=>count($basis['prices']),
        'missing'=>$basis['missing'],'earliest'=>earliestStart($days,$now)];
    $history=$basis['prices'];

    $rows=$days[$day]??[];
    if(count($rows)<2)return ['status'=>'quote'];
    [$stamp,$price]=$rows[array_key_last($rows)];
    $origin=berlin($stamp);
    if($stamp>$now->getTimestamp() || $now->getTimestamp()-$stamp>1800 || $origin->format('Y-m-d')!==$day
        || $origin->format('Hi')<'0700' || $origin->format('Hi')>='2300' || $price<=0 || !is_finite($price))
        return ['status'=>'quote'];

    $times=[];
    for($d=$origin->modify('+1 day');(int)$d->format('N')<=5;$d=$d->modify('+1 day')){
        $session=germanSession($d->format('Y-m-d'));
        if($session===null)return ['status'=>'calendar'];
        if($session)$times[]=$d->getTimestamp();
    }
    if(!$times)return ['status'=>'closed'];

    $sum=0.0;
    for($i=1;$i<10;$i++)$sum+=log($history[$i-1]/$history[$i])**2;
    $sigma=sqrt($sum/9);
    if(!is_finite($sigma)||$sigma<=0)return ['status'=>'flat'];
    $targets=[];
    foreach($times as $i=>$time){
        $width=$sigma*sqrt($i+1);
        $bands=[];
        foreach([-2,-1,1,2] as $factor)$bands[]=$price*exp($factor*$width);
        if(!is_finite($bands[3])||$bands[0]<=0)return ['status'=>'history'];
        $targets[]=['time'=>$time,'bands'=>$bands];
    }
    return ['status'=>'fixed','model'=>MODEL,'isin'=>$isin,'issued'=>$now->getTimestamp(),
        'start'=>$stamp,'price'=>$price,'sigma'=>$sigma,'targets'=>$targets];
}

function valid(array $data,string $monday,string $isin):bool {
    if(($data['status']??null)!=='fixed'||($data['isin']??null)!==$isin||($data['model']??null)!==MODEL
        ||!is_int($data['start']??null)||!is_int($data['issued']??null)
        ||$data['issued']<$data['start']||$data['issued']-$data['start']>1800
        ||!is_array($data['targets']??null)||!$data['targets']||count($data['targets'])>4)return false;
    foreach(['price','sigma'] as $key){
        $n=$data[$key]??null;
        if(!(is_float($n)||is_int($n))||!is_finite($n)||$n<=0)return false;
    }
    $origin=berlin($data['start']);
    if($origin->modify('monday this week')->format('Y-m-d')!==$monday||!germanSession($origin->format('Y-m-d')))return false;
    $last=$data['issued'];
    foreach($data['targets'] as $target){
        if(!is_int($target['time']??null)||$target['time']<=$last||!is_array($target['bands']??null)
            ||count($target['bands'])!==4)return false;
        $d=berlin($target['time']);
        if($d->modify('monday this week')->format('Y-m-d')!==$monday||$d->format('His')!==$origin->format('His')
            ||!germanSession($d->format('Y-m-d')))return false;
        $last=$target['time'];
        $previous=0;
        foreach($target['bands'] as $n){
            if(!(is_float($n)||is_int($n))||!is_finite($n)||$n<=$previous)return false;
            $previous=$n;
        }
    }
    return true;
}

// Private, write-once weekly snapshot. A concurrent reader sees a complete file or no file.
function snapshot(string $isin,string $dir,Date $now,array $days):array {
    if(!in_array($isin,PILOTS,true))throw new RuntimeException('instrument');
    $week=$now->modify('monday this week')->format('Y-m-d');
    $file=$dir.'/'.$isin.'-'.$week.'.json';
    if(is_link($dir)||(!is_dir($dir)&&!@mkdir($dir,0700)&&!is_dir($dir))||(fileperms($dir)&0077)!==0)
        throw new RuntimeException('directory');
    if(!file_exists($file)&&!is_link($file)){
        $result=project($isin,$days,$now);
        if($result['status']!=='fixed')return $result;
        if(!valid($result,$week,$isin))throw new RuntimeException('invalid');
        $json=json_encode($result,JSON_THROW_ON_ERROR);
        $tmp=$file.'.'.bin2hex(random_bytes(12));
        $stream=@fopen($tmp,'xb');
        if(!$stream)throw new RuntimeException('temp');
        try{
            if(!chmod($tmp,0600)||fwrite($stream,$json)!==strlen($json)||!fflush($stream))
                throw new RuntimeException('write');
            if(!@link($tmp,$file)&&!is_file($file))throw new RuntimeException('publish');
        }finally{
            fclose($stream);
            @unlink($tmp);
        }
    }
    return stored($file,$week,$isin,$now->getTimestamp());
}

function stored(string $file,string $week,string $isin,int $now):array {
    if(is_link($file)||!is_file($file)||(fileperms($file)&0077)!==0||filesize($file)>4096)
        throw new RuntimeException('file');
    $data=json_decode(file_get_contents($file),true,12,JSON_THROW_ON_ERROR);
    if(!valid($data,$week,$isin)||$data['issued']>$now)throw new RuntimeException('invalid');
    return $data;
}

function compare(array $data,array $days,int $now):array {
    if($data['status']!=='fixed')return $data;
    foreach($data['targets'] as &$target){
        $time=$target['time'];
        if($time>$now)continue;
        $target['actual']=null;
        foreach($days[berlin($time)->format('Y-m-d')]??[] as $point){
            if($point[0]>$time)break;
            if($point[0]>=$time-900)$target['actual']=$point;
        }
    }
    return $data;
}

// The three-argument PNE reader can still be active while the web package is being updated.
function read(array $days,int $now,string $dir,string $isin=''):array {
    if($isin===''&&($_GET['isin']??null)===PILOTS[0]&&enabled(PILOTS[0],$_SERVER))$isin=PILOTS[0];
    try{
        return compare(snapshot($isin,$dir,berlin($now),$days),$days,$now);
    }catch(\Throwable){
        return ['status'=>'unavailable'];
    }
}

// Relative measures keep different price levels comparable. Each quote belongs to one band.
function score(array &$row,array $forecast,array $target):void {
    [, $value]=$target['actual'];
    [$a,$b,$c,$d]=$target['bands'];
    $price=$forecast['price'];
    $zone=$value<$a||$value>$d?'outside':($value<$b||$value>$c?'outer':'inner');
    $row[$zone]++;
    $row['n']++;
    $row['error']+=abs($value-$price)/$price;
    $row['width']+=($d-$a)/$price;
}

function statistics(array $current,array $series,int $now,string $dir):array {
    if(is_link($dir)||!is_dir($dir)||(fileperms($dir)&0077)!==0)throw new RuntimeException('directory');
    $monday=berlin($now)->modify('monday this week');
    $empty=['n'=>0,'inner'=>0,'outer'=>0,'outside'=>0,'error'=>0.0,'width'=>0.0];
    $single=$empty+['missing'=>0,'pending'=>0];
    $rows=array_fill_keys(PILOTS,$single);
    $paired=array_fill_keys(PILOTS,$empty);
    $next=null;$partial=false;
    for($i=0;$i<52;$i++){
        $week=$monday->modify("-$i weeks")->format('Y-m-d');
        if($week<'2026-12-21')break; // First published experiment.
        $pairs=[];
        foreach(PILOTS as $isin){
            if($i===0){
                $data=$current[$isin];
                if($data['status']==='unavailable')$partial=true;
                if($data['status']!=='fixed')continue;
            }else{
                $file=$dir.'/'.$isin.'-'.$week.'.json';
                if(!is_file($file))continue;
                try{
                    $data=compare(stored($file,$week,$isin,$now),$series[$isin]??[],$now);
                }catch(\Throwable){
                    $partial=true;
                    continue;
                }
            }
            foreach($data['targets'] as $h=>$target){
                if($target['time']>$now){
                    $rows[$isin]['pending']++;
                    $next=min($next??PHP_INT_MAX,$target['time']);
                }elseif($target['actual']===null){
                    $rows[$isin]['missing']++;
                }else{
                    score($rows[$isin],$data,$target);
                    $pairs[$h][$isin]=[$data,$target];
                }
            }
        }
        // Same start date, horizon, date and comparable market times. Never invent a partner.
        foreach($pairs as $pair){
            if(count($pair)!==count(PILOTS))continue;
            [[$left,$a],[$right,$b]]=array_values($pair);
            if(abs($left['start']-$right['start'])>900 || abs($a['time']-$b['time'])>900
                ||abs($a['actual'][0]-$b['actual'][0])>900)continue;
            foreach($pair as $isin=>[$data,$target])score($paired[$isin],$data,$target);
        }
    }
    $means=static function(array $row):array {
        foreach(['error','width'] as $key)$row[$key]=$row['n']?$row[$key]/$row['n']:null;
        return $row;
    };
    return ['model'=>MODEL,'rows'=>array_map($means,$rows),'paired'=>array_map($means,$paired),
        'partial'=>$partial,'next'=>$next];
}

// Opening either pilot's week evaluates both independently, without a new provider call.
function experiment(string $isin,array $series,int $now,string $dir):array {
    if(!in_array($isin,PILOTS,true))return ['status'=>'unavailable'];
    $current=[];
    foreach(PILOTS as $id)$current[$id]=read($series[$id]??[],$now,$dir,$id);
    $result=$current[$isin]+['isin'=>$isin];
    try{
        $result['stats']=statistics($current,$series,$now,$dir);
    }catch(\Throwable){
        $result['stats']=null;
    }
    return $result;
}
