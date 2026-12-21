<?php
declare(strict_types=1);
namespace Mosa2\MarketForecast;
use DateTimeImmutable as Date;
use DateTimeZone as Zone;
use RuntimeException;
use function Mosa2\MarketClock\germanSession;
require_once __DIR__.'/market_clock.php';

const PILOT='DE000A0JBPG2';
const MODEL='eur-log-rms-10-v1';

function enabled(string $isin,array $server):bool {
    return $isin===PILOT && ($server['HTTP_X_M2_FORECAST']??'')==='week'
        && ($server['HTTPS']??'')==='on' && ($server['SERVER_NAME']??'')==='mosa2-test.scharwerk.de'
        && in_array($server['HTTP_HOST']??'',['mosa2-test.scharwerk.de','mosa2-test.scharwerk.de:443'],true)
        && is_string($server['REMOTE_USER']??null) && $server['REMOTE_USER']!=='';
}

function berlin(int $time):Date {
    return (new Date('@'.$time))->setTimezone(new Zone('Europe/Berlin'));
}

// All inputs are server-side, unthinned EUR observations, in ascending market time.
function project(array $days,Date $now):array {
    $day=$now->format('Y-m-d');
    if(germanSession($day)===null)return ['status'=>'calendar'];
    if(!germanSession($day))return ['status'=>'closed'];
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

    $history=[];
    $d=$now->modify('monday this week');
    while(count($history)<10){
        $d=$d->modify('-1 day');
        $key=$d->format('Y-m-d');
        $session=germanSession($key);
        if($session===null)return ['status'=>'calendar'];
        if(!$session)continue;
        $past=$days[$key]??[];
        if(!$past)return ['status'=>'history'];
        [$time,$value]=$past[array_key_last($past)];
        // No bridging an absent session or using a morning quote as the end of day.
        if(berlin($time)->format('Hi')<'2100' || $value<=0 || !is_finite($value))return ['status'=>'history'];
        $history[]=$value;
    }
    $sum=0.0;
    for($i=1;$i<10;$i++)$sum+=log($history[$i-1]/$history[$i])**2;
    $sigma=sqrt($sum/9);
    if(!is_finite($sigma)||$sigma<=0)return ['status'=>'history'];
    $targets=[];
    foreach($times as $i=>$time){
        $width=$sigma*sqrt($i+1);
        $bands=[];
        foreach([-2,-1,1,2] as $factor)$bands[]=$price*exp($factor*$width);
        if(!is_finite($bands[3])||$bands[0]<=0)return ['status'=>'history'];
        $targets[]=['time'=>$time,'bands'=>$bands];
    }
    return ['status'=>'fixed','model'=>MODEL,'isin'=>PILOT,'issued'=>$now->getTimestamp(),
        'start'=>$stamp,'price'=>$price,'sigma'=>$sigma,'targets'=>$targets];
}

function valid(array $data,string $monday):bool {
    if(($data['status']??null)!=='fixed'||($data['isin']??null)!==PILOT||($data['model']??null)!==MODEL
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
function snapshot(string $dir,Date $now,array $days):array {
    $week=$now->modify('monday this week')->format('Y-m-d');
    $file=$dir.'/'.PILOT.'-'.$week.'.json';
    if(is_link($dir)||(!is_dir($dir)&&!@mkdir($dir,0700)&&!is_dir($dir))||(fileperms($dir)&0077)!==0)
        throw new RuntimeException('directory');
    if(!file_exists($file)&&!is_link($file)){
        $result=project($days,$now);
        if($result['status']!=='fixed')return $result;
        if(!valid($result,$week))throw new RuntimeException('invalid');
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
    if(is_link($file)||!is_file($file)||(fileperms($file)&0077)!==0||filesize($file)>4096)
        throw new RuntimeException('file');
    $data=json_decode(file_get_contents($file),true,12,JSON_THROW_ON_ERROR);
    if(!valid($data,$week)||$data['issued']>$now->getTimestamp())throw new RuntimeException('invalid');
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

function read(array $days,int $now,string $dir):array {
    try{
        return compare(snapshot($dir,berlin($now),$days),$days,$now);
    }catch(\Throwable){
        return ['status'=>'unavailable'];
    }
}
