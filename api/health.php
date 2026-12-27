<?php
declare(strict_types=1);
namespace Mosa2\Health;

use DateTimeImmutable as Date;
use DateTimeZone as Zone;
use PDO;
use RuntimeException;
use Throwable;

const START='2026-12-21';
const RETENTION=21;

function check(bool $ok):void {
    if(!$ok)throw new RuntimeException('invalid measurement');
}
function berlin(int $ts):Date {
    return (new Date('@'.$ts))->setTimezone(new Zone('Europe/Berlin'));
}
function load(string $file,bool $gzip=false):array {
    check(is_file($file) && realpath($file)===$file);
    $raw=file_get_contents($file,false,null,0,4194305);
    check(is_string($raw) && strlen($raw)<=4194304);
    if($gzip)$raw=gzdecode($raw,16777216);
    return json_decode($raw,true,64,JSON_THROW_ON_ERROR);
}
function epoch(string $s,int $now):int {
    $dt=Date::createFromFormat('!Y-m-d\TH:i:sP',$s);
    check($dt && $dt->format('c')===$s && !$dt->getOffset() && $dt->getTimestamp()<=$now);
    return $dt->getTimestamp();
}
function natural(mixed $n):int {
    check(is_int($n) && $n>=0);
    return $n;
}
function duration(mixed $n):?float {
    return is_numeric($n) && is_finite((float)$n) && $n>=0 ? round((float)$n,2) : null;
}
function pulse(string $base,int $now):?array {
    try {
        $h=load($base.'/state/market-file-health.json');
        $end=epoch($h['utc'],$now);
        $start=epoch($h['started'],$now);
        $due=natural($h['due']);
        $lost=$due-natural($h['stored']);
        $errors=natural($h['errors']);
        check($start<=$end && $due<=natural($h['registered']) && $lost>=0 && $errors<=$due);
        return ['at'=>$end,'age'=>$now-$end,'lost'=>$lost,'errors'=>$errors];
    }catch(Throwable){return null;}
}
function recent(string $base,int $now):array {
    try{
        $list=load($base.'/state/quote-audit.json');
        $out=[];
        foreach($list as $tick){
            $at=epoch($tick['start'],$now);
            $end=epoch($tick['end'],$now);
            check($at<=$end && !isset($out[$at]) && is_array($tick['items']));
            $http=$bad=$failed=$none=$saved=0;
            foreach($tick['items'] as $entry){
                $result=$entry['result']??null;
                if($result==='UNAVAILABLE')$none++;
                elseif($result==='PASS')$saved++;
                elseif($result!=='UNCHANGED')$failed++;
                check(is_array($entry['http']));
                foreach($entry['http'] as $batch){
                    check(is_array($batch));
                    foreach($batch as $status){
                        $http++;
                        if(!is_int($status)||$status<200||$status>=400)$bad++;
                    }
                }
            }
            $out[$at]=['at'=>$at,'end'=>$end,'titles'=>count($tick['items']),
                'http'=>$http,'bad'=>$bad,'failed'=>$failed,'none'=>$none,'saved'=>$saved];
        }
        ksort($out);
        return array_values(array_slice($out,-24));
    }catch(Throwable){return [];}
}
function reasonCodes(array $problems):array {
    // Whitelist the monitor's categories. Raw logs and internals stay private.
    $allow=['trial_180s','heartbeat','audit','volume','rating','missing','origin','database','reader','projection'];
    $codes=[];
    foreach($problems as $problem)$codes[in_array($problem,$allow,true)?$problem:'unknown']=true;
    return array_keys($codes);
}
function sample(array $r,int $now):array {
    $at=natural($r['at']);
    check($at<=$now && is_array($r['problems']) && array_is_list($r['problems']));
    $n=isset($r['titles'])?natural($r['titles']):null;
    $ok=isset($r['matched'])?natural($r['matched']):null;
    $advanced=isset($r['advanced'])?natural($r['advanced']):null;
    check($ok===null || $ok+($advanced??0)<=$n);
    return ['at'=>$at,'db'=>duration($r['db_ms']??null),'reader'=>duration($r['reader_ms']??null),
        'titles'=>$n,'matched'=>$ok,'advanced'=>$advanced,'warning'=>(bool)$r['problems'],
        'reasons'=>reasonCodes($r['problems'])];
}
function standby(string $dir,int $now):?array {
    try{
        $r=load($dir.'/standby.json');
        check($r['start']===START && $r['active']===false && $r['archive_verified']===true);
        return sample($r,$now)+['runs'=>natural($r['runs'])];
    }catch(Throwable){return null;}
}
function p95(array $numbers):?float {
    if(!$numbers)return null;
    sort($numbers,SORT_NUMERIC);
    return $numbers[(int)ceil(.95*count($numbers))-1];
}
// One Berlin calendar day per request. Keep the UTC offset for the repeated hour in autumn.
function history(string $dir,Date $date,int $now):array {
    $day=$date->format('Y-m-d');
    $start=$date->getTimestamp();
    $stop=$date->modify('+1 day')->getTimestamp();
    $closed=min($stop,$now-$now%60);
    $hourly=[];$latest=$lastRead=$first=null;
    $good=$measured=$damaged=0;
    $readings=[];
    for($t=$start;$t<$stop;$t+=3600){
        $local=berlin($t);
        $file=$dir.'/'.$local->format('Y-m-d-H-O').'.json.gz';
        $expected=min(60,max(0,intdiv($closed-$t,60)));
        $h=['at'=>$t,'expected'=>$expected,'seen'=>0,'ok'=>0,'marks'=>str_repeat('-', $expected),
            'http'=>null,'ticks'=>null,'pulse'=>null,'volume'=>null,'data'=>null,'broken'=>false];
        $times=[];
        if($t<=$now && is_file($file)){
            $candidate=$latest;$view=$lastRead;$confirmed=$first;
            try{
                $rows=load($file,true);
                check(count($rows)<=60);
                ksort($rows,SORT_NUMERIC);
                foreach($rows as $slot=>$r){
                    $at=natural($r['time']);
                    check($at>=$t && $at<$t+3600 && $at<=$now && $r['day']===$day
                        && intdiv($at,60)===$slot && is_array($r['problems']) && array_is_list($r['problems']));
                    $problems=$r['problems'];
                    $candidate=['at'=>$at,'warning'=>(bool)$problems,'reasons'=>reasonCodes($problems),
                        'db'=>isset($r['db'])?duration($r['db_ms']??null):null];
                    if(isset($r['reader_ms']) || in_array('reader',$problems,true)){
                        $view=sample(['at'=>$at,'problems'=>$problems,'db_ms'=>$candidate['db'],
                            'reader_ms'=>$r['reader_ms']??null,'titles'=>$r['db']['count']??null,
                            'matched'=>$r['view']['matched']??null,'advanced'=>$r['view']['advanced']??null],$now);
                    }
                    if($at>=$closed)continue; // Same completed-minute boundary as the operations report.
                    if(isset($r['confirmed']['checked']))$confirmed??=natural($r['confirmed']['checked']);
                    $h['seen']++;
                    $failed=$bad=$http=0;
                    if(is_array($r['ticks']??null)){
                        foreach($r['ticks'] as $tick){
                            $bad+=natural($tick['http_failed']);
                            $http+=natural($tick['http']);
                            $failed+=natural($tick['failed']);
                        }
                        if($http)$h['http']+=$bad;
                        if($r['ticks'])$h['ticks']+=$failed;
                    }
                    foreach(['pulse'=>['trial_180s','heartbeat','audit'],'volume'=>['volume','rating'],
                        'data'=>['origin','missing','database','reader','projection']] as $group=>$keys){
                        $h[$group]+=(int)(bool)array_intersect($keys,$problems);
                    }
                    $beat=$r['heartbeat']??null;
                    $healthy=is_array($beat) && ($beat['age_s']??PHP_INT_MAX)<=180 && !$problems && !$bad && !$failed
                        && is_array($r['ticks']??null) && is_array($r['db']??null);
                    $h['marks'][intdiv($at-$t,60)]=$healthy?'+':'!';
                    $h['ok']+=(int)$healthy;
                    if(($ms=duration($r['reader_ms']??null))!==null)$times[]=$ms;
                }
                $latest=$candidate;$lastRead=$view;$first=$confirmed;
            }catch(Throwable){
                $damaged++;$times=[];
                $h=array_replace($h,['seen'=>0,'ok'=>0,'marks'=>str_repeat('-', $expected),
                    'http'=>null,'ticks'=>null,'pulse'=>null,'volume'=>null,'data'=>null,'broken'=>true]);
            }
        }
        $good+=$h['ok'];$measured+=$h['seen'];
        array_push($readings,...$times);
        $hourly[]=$h+['p95'=>p95($times),'reads'=>count($times)];
        unset($rows);
    }
    return ['day'=>$day,'hours'=>$hourly,'seen'=>$measured,'ok'=>$good,'expected'=>array_sum(array_column($hourly,'expected')),
        'broken'=>$damaged,'first'=>$first,'p95'=>p95($readings),'reads'=>count($readings),'last'=>$latest,'probe'=>$lastRead];
}

// Retain the last session and latest observation per instrument and venue, never sum repeated reports.
function quality(iterable $rows,array $labels):array {
    $groups=[];
    foreach($rows as $r){
        $mic=$r['venue'];
        if(!preg_match('/^[A-Z0-9]{4}$/D',$mic))continue;
        $name=$labels[$mic]??$mic;
        $day=$r['session_date'];
        if(!isset($groups[$name])||$groups[$name]['day']<$day)$groups[$name]=['day'=>$day,'entries'=>[]];
        if($day===$groups[$name]['day'])$groups[$name]['entries'][$r['asset_id']]=$r;
    }
    $out=[];
    foreach($groups as $name=>$g){
        $lags=[];$complete=0;
        foreach($g['entries'] as $r){
            $complete+=(int)($r['coverage']==='complete');
            if(is_numeric($r['lag_s']) && $r['lag_s']>=0)$lags[]=(int)$r['lag_s'];
        }
        $out[]=['name'=>$name,'day'=>$g['day'],'total'=>count($g['entries']),'complete'=>$complete,'p95'=>p95($lags)];
    }
    usort($out,static fn($a,$b)=>($b['total']<=>$a['total'])?:strcmp($a['name'],$b['name']));
    return $out;
}
function venues(string $today,?array &$gaps=null):?array {
    try {
        require_once __DIR__.'/qualified_scope.php';
        $path=dirname(__DIR__,2).'/mosa2-market-read-private/access.php';
        check(realpath($path)===$path && (fileperms($path)&0077)===0);
        $cfg=require $path;
        check($cfg['user']==='h29077_mosa2_read');
        $db=new PDO($cfg['dsn'],$cfg['user'],$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_EMULATE_PREPARES=>false,PDO::ATTR_TIMEOUT=>2,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC]);
        unset($cfg);
        return \Mosa2\ObservationRead\readTransaction($db,static function()use($db,$today,&$gaps){
            if($gaps!==null){
                try{
                    require_once __DIR__.'/market_archive_price.php';
                    $folder=dirname(__DIR__,2).'/private/mosa2-collector/periodic/state/market-evidence';
                    $missing=\Mosa2\ArchivePrice\gaps($db,$folder,new Date('now',new Zone('UTC')));
                    $gaps=array_values(array_map(static fn($v)=>['name'=>$v['name'],'first'=>$v['first'],
                        'market_at'=>$v['reference']['market_at']??null],$missing));
                }catch(Throwable){$gaps=null;}
            }
            $q=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(650) */ v.asset_id,v.venue,v.session_date,v.coverage,
                TIMESTAMPDIFF(SECOND,v.market_at,v.observed_at) lag_s
                FROM m2_market_session_volumes v
                JOIN m2_assets a ON a.entity_id=v.asset_id AND a.status='active'
                JOIN m2_entities e ON e.id=v.asset_id AND e.status='active'
                WHERE v.session_date BETWEEN DATE_SUB(?,INTERVAL 6 DAY) AND ?
                  AND EXISTS (SELECT 1 FROM m2_asset_identifiers i WHERE i.asset_id=v.asset_id AND i.identifier_type='isin'
                    AND i.scope_key='' AND i.is_primary=1 AND i.valid_to IS NULL
                    AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6)))
                ORDER BY v.session_date,v.observed_at,v.source_id");
            $q->execute([$today,$today]);
            return quality($q,require __DIR__.'/health_venues.php');
        });
    }catch(Throwable){return null;}
}
const PRESS_IDS=['nel','rhm','ionq','drone','max'];
function pressSamples(string $base,int $now):array {
    $out=[];
    foreach(PRESS_IDS as $id)$out[$id]=pressSample($base,$now,$id);
    return $out;
}
function pressSample(string $base,int $now,string $id):?array {
    if(!in_array($id,PRESS_IDS,true))return null;
    $nel=null;
    try{
        $file=$base.'/availability/data/'.$id.'.json';
        if(is_file($file) && filesize($file)<32768){
            $sample=load($file);
            foreach(['at','count','since','next','ms','code'] as $key)
                check(is_int($sample[$key]??null) && $sample[$key]>=0);
            check($sample['at']<=$now+2 && is_string($sample['kind']??null) && is_array($sample['events']??null));
            $nel=array_intersect_key($sample,array_flip(['at','count','since','next','kind','ms','code']));
            $nel['events']=array_slice($sample['events'],-10);
        }
    }catch(Throwable){$nel=null;}
    return $nel;
}
function snapshot(string $base,int $now,?string $selection):array {
    $local=berlin($now)->setTime(0,0);
    $today=$local->format('Y-m-d');
    $earliest=max(START,$local->modify('-'.(RETENTION-1).' days')->format('Y-m-d'));
    $live=$today>=START;
    $dir=$base.'/m027/data';
    $out=['now'=>$now,'today'=>$today,'min'=>$earliest,'start'=>START,'live'=>$live];
    if($selection!==null){
        $date=Date::createFromFormat('!Y-m-d',$selection,$local->getTimezone());
        if(!$date || $date->format('Y-m-d')!==$selection || $selection<$earliest || $selection>$today)
            throw new \InvalidArgumentException();
        return $out+['history'=>history($dir,$date,$now)];
    }
    $out['press']=pressSamples($base,$now);
    $out['nel']=$out['press']['nel'];
    $out['pulse']=pulse($base,$now);
    $out['recent']=recent($base,$now);
    $out['history']=$live?history($dir,$local,$now):null;
    $out['probe']=$live?$out['history']['probe']:standby($dir,$now);
    return $out;
}
// Separate from the availability history. Only one timestamp per company and account.
function pressReceipts(string $dir,string $account,array $samples,?array $change=null):array {
    check($account!=='' && realpath($dir)===$dir && (fileperms($dir)&0777)===0700);
    $file=$dir.'/press-read-'.hash('sha256',$account).'.json';
    $read=static function()use($file):array {
        check(!is_link($file));
        return is_file($file)?array_intersect_key(load($file),array_flip(PRESS_IDS)):[];
    };
    if($change===null)return $read();
    $id=$change['id']??null;$at=$change['at']??null;
    if(!in_array($id,PRESS_IDS,true)||!is_int($at)||$at<=0)throw new \InvalidArgumentException();
    $event=null;
    foreach($samples[$id]['events']??[] as $row)if($row[1]!=='ok')$event=$row[0];
    if($event!==$at)throw new \InvalidArgumentException();
    $mask=umask(0077);
    try{
        $path=$dir.'/press-read.lock';
        check(!is_link($path));
        $lock=fopen($path,'c');
        check($lock && flock($lock,LOCK_EX));
        $seen=$read();
        $seen[$id]=max($at,$seen[$id]??0);
        $tmp=tempnam($dir,'.receipt-');
        check($tmp!==false && dirname($tmp)===$dir);
        $raw=json_encode($seen,JSON_THROW_ON_ERROR);
        check(file_put_contents($tmp,$raw)===strlen($raw) && rename($tmp,$file));
        return $seen;
    }finally{
        if(!empty($tmp)&&is_file($tmp))unlink($tmp);
        if(isset($lock)&&is_resource($lock))fclose($lock);
        umask($mask);
    }
}
function pressResponse(string $base,bool $write):array {
    require_once __DIR__.'/nova_chat_store.php';
    $now=time();
    $samples=pressSamples($base,$now);
    $result=['status'=>'ok','now'=>$now,'press'=>$samples];
    $trusted=\Mosa2\NovaChat\trustedChatRoute($_SERVER,false);
    $dir=\Mosa2\NovaChat\privateDirectory();
    if(!$write){
        try{
            if($trusted)$result['seen']=pressReceipts($dir,$_SERVER['REMOTE_USER'],$samples);
        }catch(Throwable){error_log('M2 press receipts unavailable');}
        return $result;
    }
    if(!$trusted || ($_SERVER['HTTP_ORIGIN']??'')!==\Mosa2\NovaChat\ORIGIN ||
        ($_SERVER['HTTP_X_M2_PRESS']??'')!=='1' || ($_SERVER['CONTENT_TYPE']??'')!=='application/json'
        || ($_SERVER['HTTP_SEC_FETCH_SITE']??'same-origin')!=='same-origin'){
        http_response_code(403);return ['status'=>'error'];
    }
    $raw=file_get_contents('php://input',false,null,0,257);
    $change=json_decode($raw,true,4);
    if(strlen($raw)>256||!is_array($change))throw new \InvalidArgumentException();
    return ['status'=>'ok','seen'=>pressReceipts($dir,$_SERVER['REMOTE_USER'],$samples,$change)];
}
function serve():void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    ini_set('display_errors','0');
    try{
        $method=$_SERVER['REQUEST_METHOD']??'';
        $base=dirname(__DIR__,2).'/private/mosa2-collector/periodic';
        if($_GET===['press'=>'1'] && in_array($method,['GET','POST'],true)){
            echo json_encode(pressResponse($base,$method==='POST'),JSON_THROW_ON_ERROR);
            return;
        }
        if($method!=='GET'){
            http_response_code(405);header('Allow: GET');echo '{"status":"error"}';return;
        }
        if($_GET===['nel'=>'1']){
            $now=time();
            echo json_encode(['status'=>'ok','now'=>$now,'nel'=>pressSample($base,$now,'nel')],JSON_THROW_ON_ERROR);
            return;
        }
        if(array_diff(array_keys($_GET),['day']) || (isset($_GET['day']) && !is_string($_GET['day'])))
            throw new \InvalidArgumentException();
        $result=snapshot($base,time(),$_GET['day']??null);
        if(!isset($_GET['day'])){
            $codes=array_merge($result['probe']['reasons']??[],$result['history']['last']['reasons']??[]);
            $gaps=in_array('missing',$codes,true)?[]:null;
            $result['venues']=venues($result['today'],$gaps);
            $result['missing']=$result['venues']===null?null:$gaps;
            $result['novaPress']=null;
            try{
                require_once __DIR__.'/nova_press.php';
                $result['novaPress']=\Mosa2\NovaPress\reports($result['now']);
            }catch(Throwable){}
            $result['storage']=null;
            try{
                require_once __DIR__.'/health_storage.php';
                $result['storage']=storage($base);
            }catch(Throwable){} // The rest of the monitor remains available.
            $result['capacity']=null;
            try{
                require_once __DIR__.'/health_capacity.php';
                $result['capacity']=capacity($base,$result['today']);
            }catch(Throwable){}
        }
        echo json_encode(['status'=>'ok']+$result,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
    }catch(Throwable $e){
        http_response_code($e instanceof \InvalidArgumentException?400:503);
        echo '{"status":"error"}';
    }
}
if(PHP_SAPI!=='cli' && realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__)serve();
