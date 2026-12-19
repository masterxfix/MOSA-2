<?php
declare(strict_types=1);
namespace Mosa2\Health;
require_once __DIR__.'/../api/health.php';

function verify(bool $ok,string $why):void {if(!$ok)throw new RuntimeException($why);}
function put(string $path,array $data):void {
    $raw=json_encode($data,JSON_THROW_ON_ERROR);
    file_put_contents($path,str_ends_with($path,'.gz')?gzencode($raw):$raw);
}
function tick(int $now):array {
    return ['start'=>gmdate('c',$now-4),'end'=>gmdate('c',$now),
        'items'=>['SECRET'=>['result'=>'UNAVAILABLE','http'=>['SECRET'=>[200,302]],'choice'=>'SECRET']]];
}
function dataAt(string $base,int $now):array {
    put($base.'/state/market-file-health.json',['utc'=>gmdate('c',$now-26),'started'=>gmdate('c',$now-30),
        'registered'=>25,'due'=>5,'stored'=>5,'errors'=>0,'release'=>'SECRET']);
    $a=[];
    for($i=23;$i>=0;$i--)$a[]=tick($now-26-$i*60);
    $a[2]['items']['SECRET']['http']['SECRET'][]=503;
    put($base.'/state/quote-audit.json',$a);
    $result=snapshot($base,$now,null);
    $result['venues']=quality([
        ['venue'=>'XETR','asset_id'=>1,'coverage'=>'complete','lag_s'=>12,'session_date'=>'2026-12-17'],
        ['venue'=>'XETR','asset_id'=>2,'coverage'=>'complete','lag_s'=>72,'session_date'=>'2026-12-18'],
        ['venue'=>'XETA','asset_id'=>2,'coverage'=>'partial','lag_s'=>15,'session_date'=>'2026-12-18'],
        ['venue'=>'XETR','asset_id'=>3,'coverage'=>'complete','lag_s'=>10,'session_date'=>'2026-12-18']
    ],require __DIR__.'/../api/health_venues.php');
    return $result+['status'=>'ok'];
}
umask(0077);
$base=sys_get_temp_dir().'/m2-'.bin2hex(random_bytes(6));
$dir=$base.'/m027/data';
mkdir($dir,0700,true);mkdir($base.'/state');
try{
    $sat=strtotime('2026-12-19 17:18:36 Europe/Berlin');
    put($dir.'/standby.json',['start'=>START,'active'=>false,'at'=>$sat-800,'problems'=>[],
        'runs'=>4,'titles'=>25,'matched'=>25,'advanced'=>0,'reader_ms'=>453,'db_ms'=>9.24,
        'archive_verified'=>true,'release'=>'SECRET']);
    $ready=dataAt($base,$sat);
    verify(!$ready['live'] && $ready['history']===null && $ready['probe']['runs']===4,'standby');
    verify($ready['pulse']['age']===26 && $ready['recent'][2]['bad']===1 && $ready['recent'][2]['none']===1,'collector');
    verify(count($ready['venues'])===1 && $ready['venues'][0]['total']===2 &&
        $ready['venues'][0]['p95']===15.0 && $ready['venues'][0]['complete']===1,'last unique volume');
    verify(pulse($base,$sat+200)['age']>180 && pulse($base,$sat-200)===null,'stale and future');
    $start=strtotime('2026-12-21 00:00:00 Europe/Berlin');
    $empty=snapshot($base,$start,null);
    verify($empty['live'] && $empty['history']['seen']===0 && !$empty['probe'],'midnight');
    foreach(['../','2026-12-20','2026-12-23','2026-13-01','2026-12-21 /'] as $date){
        try{snapshot($base,$start,$date);throw new RuntimeException('invalid day accepted');}
        catch(\InvalidArgumentException){}
    }
    $now=$start+86400+60*6+36;
    foreach([0,1] as $day){
        $rows=[];$first=$start+86400*$day;
        $date=berlin($first)->format('Y-m-d');
        foreach([0,2,3,4,5,6] as $i){
            $ts=$first+$i*60+25;
            $r=['time'=>$ts,'day'=>$date,'problems'=>$i===4?['volume']:[],'heartbeat'=>['age_s'=>15],
                'ticks'=>[['http'=>5,'http_failed'=>(int)($i===2),'failed'=>0]],
                'db'=>['count'=>25,'quotes'=>['SECRET'=>1]],'db_ms'=>8.15,'confirmed'=>['checked'=>$first+25]];
            if($i%5===0)$r+=['view'=>['matched'=>25,'advanced'=>0],'reader_ms'=>450+$i];
            $rows[intdiv($ts,60)]=$r;
        }
        put($dir.'/'.$date.'-00-+0100.json.gz',$rows);
    }
    $live=dataAt($base,$now);$h=$live['history'];
    verify($h['expected']===6 && $h['seen']===5 && $h['ok']===3 && $h['hours'][0]['marks']==='+-!+!+','coverage');
    verify($h['hours'][0]['http']===1 && $h['hours'][0]['volume']===1 && $h['p95']===455.0,'hour');
    verify($live['probe']['at']===$now-71 && $h['last']['at']===$now-11,'last read and open minute');
    $past=snapshot($base,$now,START)+['status'=>'ok'];
    verify($past['history']['expected']===1440 && !isset($past['pulse']),'past day');
    foreach(['2027-03-28'=>23,'2027-10-31'=>25] as $key=>$len){
        $date=new \DateTimeImmutable($key,new \DateTimeZone('Europe/Berlin'));
        $dst=history($dir,$date,$date->getTimestamp()+100000);
        verify(count($dst['hours'])===$len && $dst['expected']===$len*60,'DST');
    }
    put($dir.'/2026-12-21-02-+0100.json.gz',[22=>['time'=>0]]);
    verify(snapshot($base,$now,START)['history']['broken']===1,'archive damage');
    if(!in_array('--fixture',$argv,true)){
        // A complete, disjoint day. Keep a realistic payload in each hourly file.
        $full=$start+2*86400;
        $book=array_fill(0,25,array_fill_keys(['XETR','XFRA','XGAT','XPAR','XOSL','XHKG'],['partial',$full,$full,100]));
        for($hour=0;$hour<24;$hour++){
            $rows=[];
            for($m=0;$m<60;$m++){
                $ts=$full+3600*$hour+60*$m+25;
                $rows[intdiv($ts,60)]=['time'=>$ts,'day'=>'2026-12-23','problems'=>[],'heartbeat'=>['age_s'=>17],
                    'ticks'=>[['http'=>25,'http_failed'=>0,'failed'=>0]],'db'=>['count'=>25,'volumes'=>$book],
                    'db_ms'=>9,'reader_ms'=>410,'view'=>['matched'=>25,'advanced'=>0]];
            }
            put($dir.'/'.berlin($ts)->format('Y-m-d-H-O').'.json.gz',$rows);
        }
        $timer=hrtime(true);
        $all=snapshot($base,$full+86400,'2026-12-23')['history'];
        $ms=round((hrtime(true)-$timer)/1e6);
        verify($all['seen']===1440 && $all['ok']===1440 && $all['reads']===1440 && $ms<1500,'full archive');
        echo "PASS synthetic day with 1440 minutes and 216000 volume entries in $ms ms\n";
    }
    $fixture=json_encode(compact('ready','live','past'),JSON_THROW_ON_ERROR);
    verify(!str_contains($fixture,'SECRET'),'private data');
    if(in_array('--fixture',$argv,true))echo $fixture;
    else echo "PASS standby, rollover, archive, fault counts, DST, freshness and privacy\n";
}finally{
    foreach([$dir,$base.'/state'] as $folder){
        foreach(glob($folder.'/*') as $path)unlink($path);
        rmdir($folder);
    }
    rmdir($base.'/m027');rmdir($base);
}
