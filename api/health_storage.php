<?php
declare(strict_types=1);
namespace Mosa2\Health;

use Throwable;

// Reads one bounded private journal. Whitelist aggregates and never expose server paths or releases.
function storagePoint(string $day,array $row,int $now):array {
    $at=natural($row['at']);
    $date=berlin($at);
    check($at<=$now && $date->format('Y-m-d')===$day && is_bool($row['trade']) &&
        $row['closed']===($date->format('Hi')==='2359'));
    $archive=isset($row['archive'])?natural($row['archive']):null;
    $files=isset($row['files'])?natural($row['files']):null;
    check(($archive===null)===($files===null));
    return ['at'=>$at,'day'=>$day,'data'=>natural($row['data']),'indexes'=>natural($row['indexes']),
        'archive'=>$archive,'files'=>$files,'closed'=>$row['closed'],'trade'=>$row['trade']];
}
function storageReport(array $raw,int $now):array {
    check($raw['version']===1 && is_array($raw['days']) && count($raw['days'])<=400);
    $last=$raw['current'];
    $day=$last['day'];
    $current=storagePoint($day,$raw['days'][$day],$now);
    foreach(['at','data','indexes','archive','files'] as $k)check($last[$k]===$current[$k]);
    $count=natural($last['tables']);
    check($count>=5 && is_array($last['top']) && count($last['top'])===5 && $current['data']>0);
    $top=[];$total=0;
    foreach($last['top'] as $row){
        $name=$row['table'];
        check(preg_match('/^m2_[a-z0-9_]{1,61}$/D',$name)===1 && !isset($top[$name]));
        $d=natural($row['data']);$i=natural($row['indexes']);
        $total+=$d+$i;
        $top[$name]=['name'=>$name,'data'=>$d,'indexes'=>$i];
    }
    check($total<=$current['data']+$current['indexes']);
    $date=berlin($now);
    $cut=$date->modify('-31 days')->format('Y-m-d');
    $days=[];
    foreach($raw['days'] as $key=>$r){
        if($key<$cut)continue;
        check($key<=$day);
        $days[]=storagePoint($key,$r,$now);
    }
    $age=$now-$current['at'];
    return ['current'=>$current,'top'=>array_values($top),'tables'=>$count,'days'=>$days,'stale'=>$age>3900];
}
function storage(string $base):?array {
    try{
        $file=$base.'/storage/data/usage.json';
        check(is_file($file) && realpath($file)===$file && (fileperms($file)&0077)===0 && filesize($file)<262144);
        return storageReport(load($file),time());
    }catch(Throwable){return null;}
}
