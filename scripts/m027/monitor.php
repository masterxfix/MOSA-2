<?php
declare(strict_types=1);
namespace Mosa2\Operations;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use RuntimeException;
use Throwable;

// Private CLI only. Never fetch a provider, issue writes to MySQL or take the market lock.
const START = '2026-12-21';
const RETAIN_DAYS = 21;
const BASE = '/var/www/vhosts/web213.server10.configcenter.info';
const PERIODIC = BASE.'/private/mosa2-collector/periodic';
const ROOT = PERIODIC.'/m027';
const WEB = BASE.'/mosa2-test.scharwerk.de';
const DB = 'mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4';

function ensure(bool $condition):void {
    if (!$condition) throw new RuntimeException('check failed');
}
function clockInfo(int $epoch):array {
    $berlin=(new DateTimeImmutable('@'.$epoch))->setTimezone(new DateTimeZone('Europe/Berlin'));
    $ny=$berlin->setTimezone(new DateTimeZone('America/New_York'));
    $day=$berlin->format('Y-m-d');
    $weekday=(int)$berlin->format('N')<=5;
    $local=$berlin->format('Hi');
    $us=$ny->format('Hi');
    // These are observation windows. Neither a holiday nor a closed venue implies an outage.
    return ['day'=>$day,'live'=>$day>=START,'weekday'=>$weekday,
        'de_window'=>$weekday && $local>='0845' && $local<'0930',
        'us_window'=>$weekday && $us>='0830' && $us<='1030',
        'midnight'=>$berlin->setTime(0,0)->getTimestamp()];
}
function stamp(string $s):int {
    $date=DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:sP',$s);
    ensure($date!==false && $date->format('c')===$s && $date->getOffset()===0);
    return $date->getTimestamp();
}
function jsonFile(string $file,int $limit=1048576):array {
    ensure(is_file($file)&&!is_link($file));
    $s=file_get_contents($file,false,null,0,$limit+1);
    ensure(is_string($s) && strlen($s)<=$limit);
    return json_decode($s,true,64,JSON_THROW_ON_ERROR);
}
function replaceFile(string $file,string $data):void {
    $tmp=tempnam(dirname($file),'.measure-');
    ensure(is_string($tmp) && dirname($tmp)===dirname($file));
    try {
        ensure(!is_link($file) && file_put_contents($tmp,$data,LOCK_EX)===strlen($data));
        ensure(rename($tmp,$file));
    } finally { if(is_file($tmp))unlink($tmp); }
}
function heartbeat(array $h,int $now):array {
    $start=stamp($h['started']);
    $end=stamp($h['utc']);
    ensure($start<=$end && $end<=$now && is_array($h['feeds']));
    foreach (['registered','due','stored','errors','ratings'] as $name)
        ensure(is_int($h[$name]) && $h[$name]>=0);
    ensure($h['due']<=$h['registered'] && $h['stored']<=$h['due'] && $h['ratings']<=$h['due'] && $h['errors']<=$h['due']);
    return ['start'=>$start,'end'=>$end,'age_s'=>$now-$end,'due'=>$h['due'],
        'storage_errors'=>$h['due']-$h['stored'],'rating_errors'=>$h['errors']];
}
// Unknown keys never enter the journal. Keep the aggregate usable even if
// a provider has left the catalog or returned no usable HTTP status.
function failureKey(string $key,mixed $status):string {
    $source='unknown';
    try {
        if(!function_exists('Mosa2\\MarketSources\\providerOf') && is_file(WEB.'/api/market_sources.php'))
            require_once WEB.'/api/market_sources.php';
        $provider=\Mosa2\MarketSources\providerOf($key);
        if($provider!==null)$source=$provider.'/'.$key;
    } catch(Throwable){}
    return $source.':'.(is_int($status)&&$status>=100&&$status<=599?(string)$status:'no_status');
}
function audit(array $ticks,int $after,int $now):array {
    $rows=[];
    foreach ($ticks as $tick) {
        $at=stamp($tick['start']);
        if($at<=$after)continue;
        $end=stamp($tick['end']);
        ensure($end>=$at && $end<=$now && is_array($tick['items']) && !isset($rows[$at]));
        $row=['start'=>$at,'end'=>$end,'titles'=>count($tick['items']),'unavailable'=>0,
            'failed'=>0,'http'=>0,'http_failed'=>0,'http_faults'=>[],'written_or_replayed'=>0];
        foreach($tick['items'] as $item){
            $result=$item['result']??null;
            if($result==='UNAVAILABLE')$row['unavailable']++;
            elseif($result==='PASS')$row['written_or_replayed']++;
            elseif($result!=='UNCHANGED')$row['failed']++;
            foreach($item['http'] as $key=>$statuses)foreach($statuses as $status){
                $row['http']++;
                if(!is_int($status)||$status<200||$status>=400){
                    $row['http_failed']++;
                    $reason=failureKey((string)$key,$status);
                    $row['http_faults'][$reason]=($row['http_faults'][$reason]??0)+1;
                }
            }
        }
        $rows[$at]=$row;
    }
    ksort($rows);
    return array_values($rows);
}
function query(int $now,array $clock):array {
    $file=BASE.'/mosa2-market-read-private/access.php';
    ensure(realpath($file)===$file && (fileperms($file)&0077)===0);
    $cfg=require $file;
    ensure($cfg['dsn']===DB && $cfg['user']==='h29077_mosa2_read');
    $db=new PDO(DB,$cfg['user'],$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_EMULATE_PREPARES=>false,PDO::ATTR_TIMEOUT=>3,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC]);
    unset($cfg);
    $db->exec("SET SESSION TRANSACTION READ ONLY");
    $db->exec("SET SESSION time_zone='+00:00'");
    $db->exec("SET SESSION max_execution_time=1800");
    $db->beginTransaction();
    try {
        ensure((int)$db->query('SELECT @@session.transaction_read_only')->fetchColumn()===1);
        $scope=" FROM m2_asset_identifiers i
            JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
            JOIN m2_entities e ON e.id=i.asset_id AND e.status='active'
            WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
              AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6))";
        $active="SELECT i.asset_id,i.normalized_value isin".$scope;
        $rows=$db->query("SELECT x.isin,c.observation_id,c.market_at,c.observed_at,c.price,c.currency,
            c.quote_unit_key,o.id origin,o.created_at,s.source_key FROM ($active) x
            LEFT JOIN m2_market_current c ON c.asset_id=x.asset_id
            LEFT JOIN m2_sources s ON s.id=c.source_id
            LEFT JOIN m2_market_observations o ON o.id=c.observation_id AND o.asset_id=c.asset_id
              AND o.route_id=c.route_id AND o.source_id=c.source_id AND o.dedupe_key=c.observation_dedupe_key
              AND o.market_at=c.market_at AND o.observed_at=c.observed_at AND o.price <=> c.price
              AND o.currency=c.currency AND o.quote_unit_key=c.quote_unit_key ORDER BY x.isin")->fetchAll();
        ensure(count($rows)>0 && count(array_unique(array_column($rows,'isin')))===count($rows));
        $quotes=[];$missing=0;$bad=0;$fresh=0;
        foreach($rows as $r){
            $id=$r['isin'];
            if(!$r['observation_id']){$missing++;continue;}
            if(!$r['origin']){$bad++;continue;}
            $market=strtotime($r['market_at'].' UTC');
            $received=strtotime($r['observed_at'].' UTC');
            $created=strtotime($r['created_at'].' UTC');
            ensure($market!==false && $received!==false && $created!==false);
            if($market>$received || $received>time())$bad++;
            if($market>=$clock['midnight'] && $created>=$clock['midnight'])$fresh++;
            $quotes[$id]=[(int)$r['origin'],$r['source_key'],$market,$received,$created];
        }
        $q=$db->prepare("SELECT x.isin,v.venue,v.coverage,v.market_at,v.observed_at,v.pieces
            FROM ($active) x JOIN m2_market_session_volumes v ON v.asset_id=x.asset_id
            WHERE v.session_date=? ORDER BY x.isin,v.venue");
        $q->execute([$clock['day']]);
        $vol=[];
        foreach($q as $r)$vol[$r['isin']][$r['venue']]=[$r['coverage'],strtotime($r['market_at'].' UTC'),
            strtotime($r['observed_at'].' UTC'),(int)$r['pieces']];
        return [['count'=>count($rows),'missing'=>$missing,'invalid'=>$bad,'today'=>$fresh,
            'quotes'=>$quotes,'volumes'=>$vol],array_column($rows,null,'isin')];
    } finally { $db->rollBack(); }
}
function registered():array {
    $_SERVER['REQUEST_METHOD']='GET';
    $_GET=['view'=>'registered'];
    ob_start();
    try {
        (static function(){require WEB.'/api/market.php';})();
        $raw=ob_get_contents();
    } finally { ob_end_clean(); }
    $data=json_decode($raw,true,128,JSON_THROW_ON_ERROR);
    ensure(($data['status']??null)==='ok' && is_array($data['items']) && is_array($data['registered']));
    return $data;
}
function compareView(array $payload,array $rows,int $midnight):array {
    $registered=array_column($payload['registered'],'isin');
    $items=array_column($payload['items'],null,'isin');
    ensure(count($items)===count($payload['items']) && count($registered)===count(array_unique($registered)));
    $mismatch=count(array_diff($registered,array_keys($rows)))+count(array_diff(array_keys($rows),$registered));
    $matched=0;$today=0;$changed=0;$first=null;
    foreach($rows as $isin=>$row){
        $item=$items[$isin]??[];
        if(!$row['origin']||!isset($item['market_at'])){$mismatch++;continue;}
        // The real API runs in a later transaction. Distinguish progress from corruption.
        if($item['market_at']>$row['market_at'].'Z'){$changed++;continue;}
        if($item['market_at']!==$row['market_at'].'Z'||$item['observed_at']!==$row['observed_at'].'Z'
            ||$item['price']!==$row['price']||$item['currency']!==$row['currency']||$item['unit']!==$row['quote_unit_key']
            ||(isset($item['observation_id']) && (string)$item['observation_id']!==(string)$row['origin'])){
            $mismatch++;continue;
        }
        $matched++;
        $created=strtotime($row['created_at'].' UTC');
        if(strtotime($row['market_at'].' UTC')>=$midnight && $created>=$midnight){
            $today++;
            if($first===null||$created<$first['saved'])$first=['id'=>(int)$row['origin'],'saved'=>$created];
        }
    }
    $volume=$payload['volume']??[];
    return ['matched'=>$matched,'today'=>$today,'first'=>$first,'mismatch'=>$mismatch,'advanced'=>$changed,
        'volume_errors'=>max((int)($volume['errors']??0),($volume['status']??null)==='ok'?0:1)];
}
function fullRead(array $clock,int $ts,bool $pending,bool $recovering):bool {
    return $pending || $recovering || $clock['de_window'] || $clock['us_window'] || intdiv($ts,60)%5===0;
}
function offset(int $ts):int {
    // Keep probes away from the top-of-minute source and database burst.
    // A late invocation must stay in the same minute, never wait for the next one.
    return max(0,25-$ts%60);
}
function collect(int $ts,array $prev,bool $force=false):array {
    $clock=clockInfo($ts);
    $sameDay=($prev['day']??null)===$clock['day'];
    $confirmed=$sameDay?($prev['confirmed']??null):null;
    $result=['time'=>$ts,'day'=>$clock['day'],'heartbeat'=>null,'ticks'=>null,'db'=>null,'view'=>null];
    $problems=[];
    $folder=PERIODIC.'/state/';
    try {
        $h=jsonFile($folder.'market-file-health.json');
        $beat=$result['heartbeat']=heartbeat($h,time());
        if($beat['age_s']>180)$problems[]='trial_180s';
        if($beat['storage_errors']||$beat['rating_errors'])$problems[]='volume';
    } catch(Throwable){$problems[]='heartbeat';}
    $after=max($clock['midnight']-1,$prev['audit_until']??0);
    try {
        $ticks=$result['ticks']=audit(jsonFile($folder.'quote-audit.json',4194304),$after,time());
        if($ticks)$after=end($ticks)['start'];
    } catch(Throwable){$problems[]='audit';}
    $result['audit_until']=$after;
    $start=hrtime(true);
    try {
        [$result['db'],$rows]=query($ts,$clock);
        if($result['db']['invalid'])$problems[]='origin';
        if($result['db']['missing'])$problems[]='missing';
    } catch(Throwable){$problems[]='database';}
    $result['db_ms']=round((hrtime(true)-$start)/1e6,2);
    $pending=!$confirmed && ($result['db']['today']??0)>0;
    $wasBad=!empty($prev['problems']);
    if($force || fullRead($clock,$ts,$pending,$wasBad)){
        $start=hrtime(true);
        try {
            $data=registered();
            $result['reader_ms']=round((hrtime(true)-$start)/1e6,2);
            ensure(isset($rows));
            $v=$result['view']=compareView($data,$rows,$clock['midnight']);
            if($v['volume_errors'])$problems[]='rating';
            if($v['mismatch'])$problems[]='projection';
            if(!$confirmed&&$v['first'])$confirmed=$v['first']+['checked'=>$ts];
        }catch(Throwable){$problems[]='reader';}
    }
    $result['confirmed']=$confirmed;
    $result['problems']=$problems;
    $result['event']=($wasBad===!!$problems)?null:($problems?'warning':'recovery');
    return $result;
}
function persist(string $dir,array $row):void {
    $ts=$row['time'];
    $at=(new DateTimeImmutable('@'.$ts))->setTimezone(new DateTimeZone('Europe/Berlin'));
    $file=$dir.'/'.$at->format('Y-m-d-H-O').'.json.gz';
    ensure(!is_link($file));
    $hour=is_file($file)?json_decode(gzdecode(file_get_contents($file),16777216),true,64,JSON_THROW_ON_ERROR):[];
    $key=intdiv($ts,60);
    if(isset($hour[$key]))return;
    $hour[$key]=$row;
    ensure(count($hour)<=60);
    replaceFile($file,gzencode(json_encode($hour,JSON_THROW_ON_ERROR),3));
    $summary=array_intersect_key($row,array_flip(['time','day','audit_until','confirmed','problems','event']));
    $summary['release']=basename(__DIR__);
    replaceFile($dir.'/last.json',json_encode($summary,JSON_THROW_ON_ERROR));
    $cut=$at->modify('-'.(RETAIN_DAYS-1).' days')->format('Y-m-d');
    if($at->format('i')==='07')foreach(glob($dir.'/*.json.gz') as $path){
        $name=basename($path);
        if(preg_match('/^\d{4}-\d\d-\d\d-\d\d-[+-]\d{4}\.json\.gz$/D',$name)
            && substr($name,0,10)<$cut && !is_link($path))unlink($path);
    }
}
function status(array $r):array {
    return ['at'=>$r['time'],'day'=>$r['day'],'start'=>START,'active'=>clockInfo($r['time'])['live'],
        'problems'=>$r['problems'],'age_s'=>$r['heartbeat']['age_s']??null,
        'titles'=>$r['db']['count']??null,'matched'=>$r['view']['matched']??null,
        'advanced'=>$r['view']['advanced']??null,'reader_ms'=>$r['reader_ms']??null,'db_ms'=>$r['db_ms']];
}
function main(array $args):void {
    ensure(PHP_SAPI==='cli' && count($args)===2 && in_array($args[1],['--run','--probe','--render'],true));
    ensure(dirname(__DIR__)===ROOT && realpath(__DIR__)===__DIR__);
    $dir=ROOT.'/data';
    ensure(realpath($dir)===$dir && (fileperms($dir)&0777)===0700);
    $ts=time();
    if($args[1]==='--probe'){
        echo json_encode(status(collect($ts,[],true)),JSON_THROW_ON_ERROR);
        return;
    }
    if($args[1]==='--render'){
        // For the isolated Actions browser only. Do not send prices or holdings to logs.
        $before=hrtime(true);
        $data=registered();
        unset($data['portfolio_day']);
        $wire=json_encode(['ms'=>round((hrtime(true)-$before)/1e6,2),'data'=>$data],JSON_THROW_ON_ERROR);
        echo base64_encode(gzencode($wire,6));
        return;
    }
    ensure(!is_link($dir.'/run.lock'));
    $lock=fopen($dir.'/run.lock','c');
    ensure($lock!==false);
    if(!flock($lock,LOCK_EX|LOCK_NB))return;
    $last=$dir.'/last.json';
    if(!clockInfo($ts)['live']){
        // A separate, overwritten startup check. No test points in the series.
        $file=$dir.'/standby.json';
        $old=is_file($file)?jsonFile($file):[];
        if(($old['release']??null)===basename(__DIR__) && ($old['runs']??0)>=2
            && empty($old['problems']) && intdiv($ts,3600)===intdiv($old['at'],3600))return;
        sleep(offset($ts));
        $sample=collect(time(),[],true);
        $probe=status($sample);
        // Verify the live filesystem and real sample format without seeding the series.
        $trial=$dir.'/.trial-'.bin2hex(random_bytes(6));
        ensure(mkdir($trial,0700));
        try {
            persist($trial,$sample);
            $files=glob($trial.'/*.json.gz');
            ensure(count($files)===1);
            $check=json_decode(gzdecode(file_get_contents($files[0])),true,64,JSON_THROW_ON_ERROR);
            ensure(count($check)===1 && reset($check)['time']===$probe['at']
                && jsonFile($trial.'/last.json')['time']===$probe['at']);
            $probe['archive_verified']=true;
        } finally {
            foreach(glob($trial.'/*') as $path)unlink($path);
            rmdir($trial);
        }
        $probe['release']=basename(__DIR__);
        $probe['runs']=($old['release']??null)===$probe['release']?1+$old['runs']:1;
        replaceFile($file,json_encode($probe,JSON_THROW_ON_ERROR));
        return;
    }
    sleep(offset($ts));
    $ts=time();
    $prev=is_file($last)?jsonFile($last):[];
    if(intdiv($prev['time']??0,60)>=intdiv($ts,60))return;
    persist($dir,collect($ts,$prev));
}
if(realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__){
    umask(0077);
    ini_set('display_errors','0');
    ini_set('log_errors','0');
    try{main($argv);}catch(Throwable){fwrite(STDERR,"m027_probe_failed\n");exit(1);}
}
